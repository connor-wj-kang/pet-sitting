import type { QueryStream } from "convex-helpers/server/stream";
import type { Infer } from "convex/values";

import { mergedStream, stream } from "convex-helpers/server/stream";

import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type {
  adminWithdrawalItemValidator,
  EarningRecordView,
  SettlementStatus,
  StudentEarningsView,
  WithdrawalAction,
  WithdrawalPolicyLimits,
  WithdrawalRecordView,
  WithdrawalStatus,
} from "./validators";

import { env } from "../../_generated/server";
import { recordAuditLog } from "../../lib/audit";
import { createAppError } from "../../lib/errors";
import { normalizeTrimmed, truncateChars } from "../../lib/text";
import { toIsoString, toNullableIsoString } from "../../lib/time";
import {
  ordersByStudentStatusAggregate,
  settlementsBySitterStatusAggregate,
} from "../../lib/triggers";
import schema from "../../schema";
import { hasOpenDisputeForOrder } from "./disputes";
import {
  assertSettlementAccountingInvariants,
  MAX_NOTE_CHARS,
  validateOptionalNote,
} from "./validators";

const COOLING_SETTLEMENT_STATUSES = [
  "ELIGIBLE",
  "FAILED",
  "NOT_READY",
] as const satisfies readonly SettlementStatus[];
const DEFAULT_WITHDRAWAL_COOLING_HOURS = 24;
const DEFAULT_WITHDRAWAL_MAX_DAILY_FEN = 500_000;
const DEFAULT_WITHDRAWAL_MIN_FEN = 5000;
const DEFAULT_WITHDRAWAL_WEEKLY_LIMIT = 2;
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
const HOUR_MS = 60 * 60 * 1000;
const MAX_COOLING_SETTLEMENTS_SCAN = 200;
const MAX_EARNING_RECORDS = 100;
const MAX_ON_HOLD_SETTLEMENTS_SCAN = 100;
const MAX_RECENT_WITHDRAWALS_SCAN = 100;
const ONE_DAY_MS = 24 * HOUR_MS;
const SEVEN_DAYS_MS = 7 * ONE_DAY_MS;
const WITHDRAWAL_ARRIVAL_TEXT = "T+1 工作日到账微信零钱（0 手续费）";

const parseEnvInt = (raw: string | undefined, fallback: number): number => {
  const trimmed = (raw ?? "").trim();

  if (trimmed.length === 0 || !/^-?\d+$/.test(trimmed)) {
    return fallback;
  }

  const parsed = Number.parseInt(trimmed, 10);

  return Number.isSafeInteger(parsed) ? parsed : fallback;
};

export const getWithdrawalPolicyLimits = (): WithdrawalPolicyLimits => {
  const rawCoolingHours = parseEnvInt(
    env.WITHDRAWAL_COOLING_HOURS,
    DEFAULT_WITHDRAWAL_COOLING_HOURS,
  );
  const coolingHours = rawCoolingHours < 0 ? 0 : rawCoolingHours;
  const rawMinFen = parseEnvInt(
    env.WITHDRAWAL_MIN_FEN,
    DEFAULT_WITHDRAWAL_MIN_FEN,
  );
  const minFen = rawMinFen > 0 ? rawMinFen : DEFAULT_WITHDRAWAL_MIN_FEN;
  const rawMaxDailyFen = parseEnvInt(
    env.WITHDRAWAL_MAX_DAILY_FEN,
    DEFAULT_WITHDRAWAL_MAX_DAILY_FEN,
  );
  const maxDailyFen =
    rawMaxDailyFen > 0 ? rawMaxDailyFen : DEFAULT_WITHDRAWAL_MAX_DAILY_FEN;
  const rawWeeklyLimit = parseEnvInt(
    env.WITHDRAWAL_WEEKLY_LIMIT,
    DEFAULT_WITHDRAWAL_WEEKLY_LIMIT,
  );
  const weeklyLimit =
    rawWeeklyLimit > 0 ? rawWeeklyLimit : DEFAULT_WITHDRAWAL_WEEKLY_LIMIT;

  return {
    coolingHours,
    coolingMs: coolingHours * HOUR_MS,
    maxDailyFen,
    minFen,
    weeklyLimit,
  };
};

export const buildWithdrawalsStream = (
  ctx: QueryCtx,
  filters: { status?: WithdrawalStatus },
): QueryStream<Doc<"withdrawalRequests">> => {
  const db = stream(ctx.db, schema);

  if (filters.status !== undefined) {
    const { status } = filters;

    return db
      .query("withdrawalRequests")
      .withIndex("by_status", (q) => q.eq("status", status))
      .order("desc");
  }

  return db.query("withdrawalRequests").order("desc");
};

export const hydrateWithdrawal = async (
  ctx: MutationCtx | QueryCtx,
  withdrawal: Doc<"withdrawalRequests">,
): Promise<Infer<typeof adminWithdrawalItemValidator>> => {
  const sitter = await ctx.db.get("users", withdrawal.sitterId);

  return {
    ...withdrawal,
    settlementCount: withdrawal.settlementIds.length,
    sitterName: sitter?.name ?? "",
  };
};

export const processWithdrawalTx = async (
  ctx: MutationCtx,
  params: {
    action: WithdrawalAction;
    actor: string;
    channelOrderId?: string;
    note?: string;
    now: number;
    withdrawalId: Id<"withdrawalRequests">;
  },
): Promise<Doc<"withdrawalRequests">> => {
  const trimmedNote = validateOptionalNote(params.note);
  const withdrawal = await ctx.db.get(
    "withdrawalRequests",
    params.withdrawalId,
  );

  if (!withdrawal) {
    throw createAppError("NOT_FOUND", "提现申请不存在");
  }

  if (withdrawal.status !== "PENDING") {
    throw createAppError("CONFLICT", `该提现申请已处理：${withdrawal.status}`);
  }

  if (params.action === "APPROVE") {
    const trimmedChannelOrderId = normalizeTrimmed(params.channelOrderId);
    const resolvedChannelOrderId =
      trimmedChannelOrderId.length > 0
        ? trimmedChannelOrderId
        : `wx_change_${withdrawal._id}`;
    const nextNote = trimmedNote.length > 0 ? trimmedNote : withdrawal.note;
    const patch = {
      channelOrderId: resolvedChannelOrderId,
      note: nextNote,
      processedAt: params.now,
      status: "PAID" as const,
      updatedAt: params.now,
    };

    await ctx.db.patch("withdrawalRequests", withdrawal._id, patch);

    const uniqueSettlementIds = [...new Set(withdrawal.settlementIds)];

    for (const settlementId of uniqueSettlementIds) {
      const settlement = await ctx.db.get("settlementRecords", settlementId);

      if (settlement && settlement.withdrawalId === withdrawal._id) {
        if (
          settlement.status !== "PROCESSING" ||
          settlement.sitterId !== withdrawal.sitterId
        ) {
          throw createAppError("CONFLICT", "关联结算单状态异常，无法通过提现");
        }

        if (await hasOpenDisputeForOrder(ctx, settlement.orderId)) {
          throw createAppError("CONFLICT", "关联订单存在未结案争议，无法放款");
        }

        assertSettlementAccountingInvariants(settlement);

        await ctx.db.patch("settlementRecords", settlement._id, {
          channelOrderId: resolvedChannelOrderId,
          settledAt: params.now,
          status: "SETTLED",
          updatedAt: params.now,
        });

        const [order, task] = await Promise.all([
          ctx.db.get("orders", settlement.orderId),
          ctx.db.get("tasks", settlement.taskId),
        ]);

        if (order && order.status === "COMPLETED") {
          await ctx.db.patch("orders", order._id, { status: "SETTLED" });
        }

        if (task && task.status === "COMPLETED") {
          await ctx.db.patch("tasks", task._id, { status: "SETTLED" });
        }
      }
    }

    await recordAuditLog(ctx, {
      action: "WITHDRAWAL_APPROVE",
      actor: params.actor,
      detail: nextNote,
      resourceId: withdrawal._id,
      resourceType: "withdrawal",
    });

    return {
      ...withdrawal,
      ...patch,
    };
  }

  const nextNote =
    trimmedNote.length > 0 ? trimmedNote : "审核未通过，金额已退回可提现余额";
  const patch = {
    note: nextNote,
    processedAt: params.now,
    status: "REJECTED" as const,
    updatedAt: params.now,
  };

  await ctx.db.patch("withdrawalRequests", withdrawal._id, patch);

  for await (const settlement of ctx.db
    .query("settlementRecords")
    .withIndex("by_withdrawal_id", (q) =>
      q.eq("withdrawalId", withdrawal._id),
    )) {
    if (settlement.status === "PROCESSING") {
      await ctx.db.patch("settlementRecords", settlement._id, {
        status: "ELIGIBLE",
        updatedAt: params.now,
        withdrawalId: null,
      });
    }
  }

  await recordAuditLog(ctx, {
    action: "WITHDRAWAL_REJECT",
    actor: params.actor,
    detail: nextNote,
    resourceId: withdrawal._id,
    resourceType: "withdrawal",
  });

  return {
    ...withdrawal,
    ...patch,
  };
};

export const formatWithdrawalRecordView = (
  withdrawal: Doc<"withdrawalRequests">,
): WithdrawalRecordView => {
  const channelOrderId = withdrawal.channelOrderId.trim();
  const note = withdrawal.note.trim();
  const processedAt = toNullableIsoString(withdrawal.processedAt);

  return {
    amountFen: withdrawal.amountFen,
    channel: withdrawal.channel,
    ...(channelOrderId.length > 0 ? { channelOrderId } : {}),
    createdAt: toIsoString(withdrawal._creationTime),
    feeFen: withdrawal.feeFen,
    id: withdrawal._id,
    netAmountFen: withdrawal.netAmountFen,
    ...(note.length > 0 ? { note } : {}),
    ...(processedAt !== null ? { processedAt } : {}),
    settlementIds: withdrawal.settlementIds,
    sitterId: withdrawal.sitterId,
    status: withdrawal.status,
  };
};

const extractPetName = (task: Doc<"tasks"> | null): string => {
  if (task === null) {
    return "";
  }

  const objName = (task.petSnapshotObj?.name ?? "").trim();

  if (objName.length > 0) {
    return objName;
  }

  const raw = task.petSnapshot.trim();

  if (raw.startsWith("{")) {
    try {
      const parsed: unknown = JSON.parse(raw);

      if (
        typeof parsed === "object" &&
        parsed !== null &&
        "name" in parsed &&
        typeof parsed.name === "string"
      ) {
        return parsed.name.trim();
      }
    } catch {
      return raw;
    }
  }

  return raw;
};

export const listSitterWithdrawalsQuery = async (
  ctx: QueryCtx,
  params: {
    limit: number;
    sitterId: Id<"users">;
  },
): Promise<WithdrawalRecordView[]> => {
  const clampedLimit = Math.max(1, Math.min(params.limit, 100));
  const withdrawals = await ctx.db
    .query("withdrawalRequests")
    .withIndex("by_sitter_id", (q) => q.eq("sitterId", params.sitterId))
    .order("desc")
    .take(clampedLimit);

  return withdrawals.map(formatWithdrawalRecordView);
};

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

  const onHoldOrders = await Promise.all(
    onHoldSettlements.map(
      async (settlement) => await ctx.db.get("orders", settlement.orderId),
    ),
  );
  let completedOnHoldFen = 0;

  for (const order of onHoldOrders) {
    if (order !== null && order.status === "COMPLETED") {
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

  const records: EarningRecordView[] = await Promise.all(
    recentOrders.map(async (order): Promise<EarningRecordView> => {
      const task = await ctx.db.get("tasks", order.taskId);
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
    }),
  );

  const weekAgo = params.now - SEVEN_DAYS_MS;
  let weeklyUsed = 0;
  const recentWithdrawals: WithdrawalRecordView[] = [];

  for (const withdrawal of withdrawalDocs) {
    if (recentWithdrawals.length < 20) {
      recentWithdrawals.push(formatWithdrawalRecordView(withdrawal));
    }

    if (
      withdrawal._creationTime >= weekAgo &&
      (withdrawal.status === "PENDING" || withdrawal.status === "PAID")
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
      scheduleText: `验收后 ${String(Math.max(limits.coolingHours, 24))} 小时冷静期自动解冻 · 每周二统一批结，满 ¥${String(Math.floor(limits.minFen / 100))} 也可随时申请提现（每周限 ${String(limits.weeklyLimit)} 次）`,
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

export const requestWithdrawalTx = async (
  ctx: MutationCtx,
  params: {
    note?: string;
    now: number;
    sitterId: Id<"users">;
  },
): Promise<WithdrawalRecordView> => {
  const user = await ctx.db.get("users", params.sitterId);

  if (user === null) {
    throw createAppError("NOT_FOUND", "用户不存在");
  }

  if (!user.ownerVerified) {
    throw createAppError("FORBIDDEN", "请先完成实名认证后再申请提现");
  }

  const limits = getWithdrawalPolicyLimits();
  const weekAgo = params.now - SEVEN_DAYS_MS;
  const dayAgo = params.now - ONE_DAY_MS;
  let weeklyUsed = 0;
  let dailyWithdrawn = 0;

  for await (const existing of ctx.db
    .query("withdrawalRequests")
    .withIndex("by_sitter_id", (q) => q.eq("sitterId", params.sitterId))
    .order("desc")) {
    if (existing._creationTime < weekAgo) {
      break;
    }

    if (existing.status === "PENDING" || existing.status === "PAID") {
      weeklyUsed += 1;

      if (existing._creationTime >= dayAgo) {
        dailyWithdrawn += existing.amountFen;
      }
    }
  }

  if (weeklyUsed >= limits.weeklyLimit) {
    throw createAppError(
      "CONFLICT",
      `近 7 天免费提现次数已达上限（${String(limits.weeklyLimit)} 次），请下周再试`,
    );
  }

  const cutoff = params.now - limits.coolingMs;
  const claimable: Doc<"settlementRecords">[] = [];

  for await (const record of ctx.db
    .query("settlementRecords")
    .withIndex("by_sitter_id_and_status_and_eligible_at", (q) =>
      q
        .eq("sitterId", params.sitterId)
        .eq("status", "ELIGIBLE")
        .gte("eligibleAt", 0)
        .lte("eligibleAt", cutoff),
    )
    .order("asc")) {
    if (record.withdrawalId !== null) {
      continue;
    }

    if (await hasOpenDisputeForOrder(ctx, record.orderId)) {
      continue;
    }

    claimable.push(record);
  }

  let totalFen = 0;
  const selected: Doc<"settlementRecords">[] = [];

  for (const item of claimable) {
    if (
      dailyWithdrawn + totalFen + item.sitterPayoutFen > limits.maxDailyFen &&
      selected.length > 0
    ) {
      break;
    }

    totalFen += item.sitterPayoutFen;
    selected.push(item);
  }

  if (totalFen <= 0) {
    if (limits.coolingMs > 0) {
      throw createAppError(
        "CONFLICT",
        `暂无已过 ${String(limits.coolingHours)} 小时冷静期的可提现余额`,
      );
    }

    throw createAppError("CONFLICT", "当前暂无可提现余额");
  }

  if (totalFen < limits.minFen) {
    throw createAppError(
      "VALIDATION_ERROR",
      `可提现余额需满 ¥${String(Math.floor(limits.minFen / 100))} 方可提现（当前可提 ¥${(totalFen / 100).toFixed(2)}）`,
    );
  }

  if (dailyWithdrawn + totalFen > limits.maxDailyFen) {
    throw createAppError(
      "CONFLICT",
      `超出单日提现上限 ¥${String(Math.floor(limits.maxDailyFen / 100))}`,
    );
  }

  const trimmedNote = truncateChars(
    normalizeTrimmed(params.note),
    MAX_NOTE_CHARS,
  );
  const selectedIds = selected.map((item) => item._id);
  const withdrawalId = await ctx.db.insert("withdrawalRequests", {
    amountFen: totalFen,
    channel: "WECHAT_CHANGE",
    channelOrderId: "",
    feeFen: 0,
    netAmountFen: totalFen,
    note: trimmedNote,
    processedAt: null,
    settlementIds: selectedIds,
    sitterId: params.sitterId,
    status: "PENDING",
    updatedAt: params.now,
  });

  for (const settlement of selected) {
    assertSettlementAccountingInvariants(settlement);
    await ctx.db.patch("settlementRecords", settlement._id, {
      channel: "WECHAT_CHANGE",
      status: "PROCESSING",
      updatedAt: params.now,
      withdrawalId,
    });
  }

  const created = await ctx.db.get("withdrawalRequests", withdrawalId);

  if (created === null) {
    throw createAppError("INTERNAL_ERROR", "创建提现申请失败");
  }

  return formatWithdrawalRecordView(created);
};
