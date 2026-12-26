import { mergedStream, stream } from "convex-helpers/server/stream";

import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import type {
  EarningRecordView,
  StudentEarningsView,
  WithdrawalRecordView,
} from "./validators";

import { batchGetById } from "../../lib/db";
import { createAppError } from "../../lib/errors";
import { toNullableIsoString } from "../../lib/time";
import {
  ordersByStudentStatusAggregate,
  settlementsBySitterStatusAggregate,
} from "../../lib/triggers";
import { extractPetName } from "../../orders/model/constants";
import schema from "../../schema";
import {
  formatWithdrawalRecordView,
  formatYuanThreshold,
  getWithdrawalPolicyLimits,
  QUOTA_COUNTED_WITHDRAWAL_STATUSES,
  SEVEN_DAYS_MS,
  WITHDRAWAL_ARRIVAL_TEXT,
} from "./withdrawalRequests";

const EARNING_PENDING_STATUSES = [
  "DISPUTED",
  "IN_SERVICE",
  "PAID",
  "PENDING_CONFIRM",
] as const satisfies readonly Doc<"orders">["status"][];
const EARNING_RECORD_STATUSES = [
  "COMPLETED",
  "DISPUTED",
  "IN_SERVICE",
  "PAID",
  "PENDING_CONFIRM",
  "SETTLED",
] as const satisfies readonly Doc<"orders">["status"][];
const MAX_EARNING_RECORDS = 100;
const MAX_RECENT_WITHDRAWALS_VIEW = 20;

export const getStudentEarningsQuery = async (
  ctx: QueryCtx,
  params: {
    now: number;
    studentId: Id<"users">;
  },
): Promise<StudentEarningsView> => {
  const user = await ctx.db.get("users", params.studentId);

  if (user === null) {
    throw createAppError("NOT_FOUND", "用户不存在");
  }

  const limits = getWithdrawalPolicyLimits();
  const db = stream(ctx.db, schema);
  const recentOrdersStream = mergedStream(
    EARNING_RECORD_STATUSES.map((status) =>
      db
        .query("orders")
        .withIndex("by_student_id_and_status", (q) =>
          q.eq("studentId", params.studentId).eq("status", status),
        )
        .order("desc"),
    ),
    ["_creationTime"],
  );

  const [
    pendingSums,
    completedOrderCount,
    completedOrderFen,
    settledOrderCount,
    settledOrderFen,
    eligibleSettlementFen,
    processingSettlementFen,
    settledSettlementFen,
    recentOrders,
  ] = await Promise.all([
    Promise.all(
      EARNING_PENDING_STATUSES.map(
        async (status) =>
          await ordersByStudentStatusAggregate.sum(ctx, {
            namespace: `${params.studentId}:${status}`,
          }),
      ),
    ),
    ordersByStudentStatusAggregate.count(ctx, {
      namespace: `${params.studentId}:COMPLETED`,
    }),
    ordersByStudentStatusAggregate.sum(ctx, {
      namespace: `${params.studentId}:COMPLETED`,
    }),
    ordersByStudentStatusAggregate.count(ctx, {
      namespace: `${params.studentId}:SETTLED`,
    }),
    ordersByStudentStatusAggregate.sum(ctx, {
      namespace: `${params.studentId}:SETTLED`,
    }),
    settlementsBySitterStatusAggregate.sum(ctx, {
      namespace: `${params.studentId}:ELIGIBLE`,
    }),
    settlementsBySitterStatusAggregate.sum(ctx, {
      namespace: `${params.studentId}:PROCESSING`,
    }),
    settlementsBySitterStatusAggregate.sum(ctx, {
      namespace: `${params.studentId}:SETTLED`,
    }),
    recentOrdersStream.take(MAX_EARNING_RECORDS),
  ]);

  let coolingFen = 0;

  if (limits.coolingMs > 0) {
    const coolingCutoff = Math.max(-1, params.now - limits.coolingMs);

    for await (const settlement of ctx.db
      .query("settlementRecords")
      .withIndex("by_sitter_id_and_status_and_eligible_at", (q) =>
        q
          .eq("sitterId", params.studentId)
          .eq("status", "ELIGIBLE")
          .gt("eligibleAt", coolingCutoff),
      )) {
      if (
        settlement.withdrawalId === null &&
        settlement.eligibleAt !== null &&
        params.now < settlement.eligibleAt + limits.coolingMs
      ) {
        coolingFen += settlement.sitterPayoutFen;
      }
    }
  }

  const tasksById = await batchGetById(
    ctx.db,
    "tasks",
    recentOrders.map((order) => order.taskId),
  );

  const pendingOrderFen = pendingSums.reduce((acc, value) => acc + value, 0);
  const completedOrders = completedOrderCount + settledOrderCount;
  const totalFen = pendingOrderFen + completedOrderFen + settledOrderFen;
  const withdrawingFen = processingSettlementFen;
  const settledCompletedFen = Math.max(
    0,
    settledSettlementFen - settledOrderFen,
  );
  const withdrawnFen = settledOrderFen + settledCompletedFen;
  const unreleasedCompletedFen = Math.max(
    0,
    completedOrderFen -
      eligibleSettlementFen -
      withdrawingFen -
      settledCompletedFen,
  );
  const pendingFen = pendingOrderFen + unreleasedCompletedFen;
  const availableFen = Math.max(0, eligibleSettlementFen - coolingFen);

  const records: EarningRecordView[] = recentOrders.map((order) => {
    const task = tasksById.get(order.taskId);
    const completedAt = toNullableIsoString(order.completedAt);

    return {
      amountFen: order.amountFen,
      ...(completedAt !== null ? { completedAt } : {}),
      feeFen: order.feeFen,
      orderId: order._id,
      petName: extractPetName(task),
      serviceDate: (task?.serviceDateText ?? "").trim() || order.serviceDate,
      status: order.status,
      studentFen: order.studentFen,
      taskId: order.taskId,
      timeWindow: task?.timeWindow ?? order.timeWindow,
    };
  });

  const weekAgo = params.now - SEVEN_DAYS_MS;
  let weeklyUsed = 0;
  const recentWithdrawals: WithdrawalRecordView[] = [];

  for await (const withdrawal of ctx.db
    .query("withdrawalRequests")
    .withIndex("by_sitter_id", (q) => q.eq("sitterId", params.studentId))
    .order("desc")) {
    const withinWeek = withdrawal._creationTime >= weekAgo;

    if (recentWithdrawals.length < MAX_RECENT_WITHDRAWALS_VIEW) {
      recentWithdrawals.push(formatWithdrawalRecordView(withdrawal));
    }

    if (
      withinWeek &&
      QUOTA_COUNTED_WITHDRAWAL_STATUSES.has(withdrawal.status)
    ) {
      weeklyUsed += 1;
    }

    if (
      recentWithdrawals.length >= MAX_RECENT_WITHDRAWALS_VIEW &&
      !withinWeek
    ) {
      break;
    }
  }

  return {
    availableFen,
    completedOrders,
    coolingFen,
    pendingFen,
    policy: {
      arrivalText: WITHDRAWAL_ARRIVAL_TEXT,
      coolingHours: limits.coolingHours,
      maxDailyFen: limits.maxDailyFen,
      minAmountFen: limits.minFen,
      scheduleText: `验收后 ${String(limits.coolingHours)} 小时冷静期无争议自动解冻 · 无平台额外门槛，满 ¥${formatYuanThreshold(limits.minFen)}（微信零钱通道最低限额）即可申请提现，每周最多 ${String(limits.weeklyLimit)} 次，单日上限 ¥${formatYuanThreshold(limits.maxDailyFen)}，0 手续费`,
      weeklyFreeLimit: limits.weeklyLimit,
      weeklyUsed,
    },
    records,
    studentId: params.studentId,
    totalFen,
    withdrawals: recentWithdrawals,
    withdrawingFen,
    withdrawnFen,
  };
};
