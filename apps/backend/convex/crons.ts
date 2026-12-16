import { cronJobs } from "convex/server";

import { internal } from "./_generated/api";

const crons = cronJobs();

crons.interval(
  "expire overdue student verifications",
  { minutes: 15 },
  internal.verifications.ops.expireOverdue,
  {},
);

crons.interval(
  "expire bidding tasks",
  { minutes: 2 },
  internal.orders.ops.expireBiddingTasks,
  {},
);

crons.interval(
  "auto-confirm completed orders",
  { minutes: 10 },
  internal.orders.ops.autoConfirmOrders,
  {},
);

crons.interval(
  "reconcile overdue payments and refunds",
  { minutes: 2 },
  internal.payments.ops.enqueueReconcileMaintenance,
  {},
);

crons.interval(
  "release eligible settlements safety sweep",
  { minutes: 15 },
  internal.marketplace.ops.releaseEligibleSettlements,
  {},
);

crons.interval(
  "expire overdue machine media reviews",
  { minutes: 5 },
  internal.community.ops.expireMachineReviews,
  {},
);

crons.cron(
  "generate daily pet care tips",
  "17 22 * * *",
  internal.dailyTips.ops.enqueueDailyPetTips,
  {},
);

crons.interval(
  "enqueue pending moments for AI review",
  { minutes: 15 },
  internal.community.ops.enqueuePendingMomentsForAi,
  {},
);

crons.cron(
  "prune expired user sessions",
  "13 * * * *",
  internal.users.ops.pruneExpiredSessions,
  { batchSize: 100 },
);

crons.cron(
  "prune orphan uploads",
  "37 */6 * * *",
  internal.uploads.ops.pruneOrphanUploads,
  { batchSize: 50 },
);

crons.cron(
  "prune expired daily pet tips",
  "43 19 * * *",
  internal.dailyTips.ops.pruneExpiredDailyTips,
  { batchSize: 100 },
);

export default crons;
