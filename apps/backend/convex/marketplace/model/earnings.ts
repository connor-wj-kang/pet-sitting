import { mergedStream, stream } from "convex-helpers/server/stream";

import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import type {
  EarningRecordView,
  SettlementStatus,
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
  getWithdrawalPolicyLimits,
  QUOTA_COUNTED_WITHDRAWAL_STATUSES,
  SEVEN_DAYS_MS,
  WITHDRAWAL_ARRIVAL_TEXT,
} from "./withdrawalRequests";

const COOLING_SETTLEMENT_STATUSES = [
  "ELIGIBLE",
  "FAILED",
  "NOT_READY",
] as const satisfies readonly SettlementStatus[];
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
const MAX_COOLING_SETTLEMENTS_SCAN = 200;
const MAX_EARNING_RECORDS = 100;
const MAX_ON_HOLD_SETTLEMENTS_SCAN = 100;
const MAX_RECENT_WITHDRAWALS_SCAN = 100;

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
  const coolingCutoff = Math.max(0, params.now - limits.coolingMs);

  const [
    pendingSums,
    completedOrderCount,
    completedOrderFen,
    settledOrderCount,
    settledOrderFen,
    processingSettlementFen,
    settledSettlementFen,
    onHoldSettlements,
    coolingBatches,
    recentOrders,
    withdrawalDocs,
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
      namespace: `${params.studentId}:PROCESSING`,
    }),
    settlementsBySitterStatusAggregate.sum(ctx, {
      namespace: `${params.studentId}:SETTLED`,
    }),
    ctx.db
      .query("settlementRecords")
      .withIndex("by_sitter_id_and_status_and_eligible_at", (q) =>
        q.eq("sitterId", params.studentId).eq("status", "ON_HOLD"),
      )
      .take(MAX_ON_HOLD_SETTLEMENTS_SCAN),
    limits.coolingMs > 0
      ? Promise.all(
          COOLING_SETTLEMENT_STATUSES.map(
            async (status) =>
              await ctx.db
                .query("settlementRecords")
                .withIndex("by_sitter_id_and_status_and_eligible_at", (q) =>
                  q
                    .eq("sitterId", params.studentId)
                    .eq("status", status)
                    .gt("eligibleAt", coolingCutoff),
                )
                .take(MAX_COOLING_SETTLEMENTS_SCAN),
          ),
        )
      : Promise.resolve([] as Doc<"settlementRecords">[][]),
    recentOrdersStream.take(MAX_EARNING_RECORDS),
    ctx.db
      .query("withdrawalRequests")
      .withIndex("by_sitter_id", (q) => q.eq("sitterId", params.studentId))
      .order("desc")
      .take(MAX_RECENT_WITHDRAWALS_SCAN),
  ]);

  const [onHoldOrdersById, tasksById] = await Promise.all([
    batchGetById(
      ctx.db,
      "orders",
      onHoldSettlements.map((settlement) => settlement.orderId),
    ),
    batchGetById(
      ctx.db,
      "tasks",
      recentOrders.map((order) => order.taskId),
    ),
  ]);

  let completedOnHoldFen = 0;

  for (const settlement of onHoldSettlements) {
    const order = onHoldOrdersById.get(settlement.orderId);

    if (order !== undefined && order.status === "COMPLETED") {
      completedOnHoldFen += order.studentFen;
    }
  }

  let coolingFen = 0;

  for (const batch of coolingBatches) {
    for (const settlement of batch) {
      if (
        settlement.withdrawalId === null &&
        settlement.eligibleAt !== null &&
        params.now < settlement.eligibleAt + limits.coolingMs
      ) {
        coolingFen += settlement.sitterPayoutFen;
      }
    }
  }

  const pendingOrderFen = pendingSums.reduce((acc, value) => acc + value, 0);
  const completedOrders = completedOrderCount + settledOrderCount;
  const totalFen = pendingOrderFen + completedOrderFen + settledOrderFen;
  const pendingFen = pendingOrderFen + completedOnHoldFen;
  const withdrawingFen = processingSettlementFen;
  const settledCompletedFen = Math.max(
    0,
    settledSettlementFen - settledOrderFen,
  );
  const withdrawnFen = settledOrderFen + settledCompletedFen;
  const availableFen = Math.max(
    0,
    completedOrderFen -
      completedOnHoldFen -
      withdrawingFen -
      settledCompletedFen -
      coolingFen,
  );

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

  for (const withdrawal of withdrawalDocs) {
    if (recentWithdrawals.length < 20) {
      recentWithdrawals.push(formatWithdrawalRecordView(withdrawal));
    }

    if (
      withdrawal._creationTime >= weekAgo &&
      QUOTA_COUNTED_WITHDRAWAL_STATUSES.has(withdrawal.status)
    ) {
      weeklyUsed += 1;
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
      scheduleText: `验收后 ${String(Math.max(limits.coolingHours, 24))} 小时冷静期自动解冻 · 满 ¥${String(Math.floor(limits.minFen / 100))} 即可申请提现（每周限 ${String(limits.weeklyLimit)} 次），审核通过后在微信内确认收款实时到账`,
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
