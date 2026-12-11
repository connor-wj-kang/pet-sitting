import { TableAggregate } from "@convex-dev/aggregate";
import { Triggers } from "convex-helpers/server/triggers";

import type { DataModel, Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

import { components } from "../_generated/api";

type AgreementRole = Doc<"reviews">["role"];
type BidsByTaskNamespace = `${Id<"tasks">}:${BidStatus}`;
type BidStatus = Doc<"bids">["status"];
type CommunityStatus = Doc<"communityPosts">["moderationStatus"];
type CommunityVisibility = Doc<"communityPosts">["visibility"];
type DisputeStatus = Doc<"disputes">["status"];
type IdentityStatus = Doc<"identityVerifications">["status"];
type LeadRole = Doc<"leads">["role"];
type LeadStatsNamespace = `${LeadStatus}:${LeadRole}`;
type LeadStatus = Doc<"leads">["status"];
type OrderStatus = Doc<"orders">["status"];
type OwnerTasksNamespace = `${Id<"users">}:${TaskStatus}`;
type PublicCommunityNamespace = `${CommunityVisibility}:${CommunityStatus}`;
type RefundStatus = Doc<"refunds">["status"];
type ReviewsByRevieweeNamespace = `${Id<"users">}:${AgreementRole}`;
type SettlementStatus = Doc<"settlementRecords">["status"];
type StudentVerificationStatus = Doc<"studentVerifications">["status"];
type TaskStatus = Doc<"tasks">["status"];
type UserAccountStatus = Doc<"users">["accountStatus"];
type UserStatsNamespace = `${UserAccountStatus}:${"OTHER" | "VERIFIED"}`;
type WithdrawalStatus = Doc<"withdrawalRequests">["status"];

const userStatsNamespace = (doc: Doc<"users">): UserStatsNamespace => {
  const studentTag =
    doc.studentVerified && doc.studentStatus === "VERIFIED"
      ? "VERIFIED"
      : "OTHER";

  return `${doc.accountStatus}:${studentTag}`;
};

export const leadsAggregate = new TableAggregate<{
  DataModel: DataModel;
  Key: null;
  Namespace: LeadStatsNamespace;
  TableName: "leads";
}>(components.aggregate, {
  name: "leadsByStatusAndRole",
  namespace: (doc) => `${doc.status}:${doc.role}`,
  sortKey: () => null,
});

export const usersAggregate = new TableAggregate<{
  DataModel: DataModel;
  Key: null;
  Namespace: UserStatsNamespace;
  TableName: "users";
}>(components.aggregate, {
  name: "usersByAccountAndStudent",
  namespace: userStatsNamespace,
  sortKey: () => null,
});

export const studentVerificationsAggregate = new TableAggregate<{
  DataModel: DataModel;
  Key: null;
  Namespace: StudentVerificationStatus;
  TableName: "studentVerifications";
}>(components.aggregate, {
  name: "studentVerificationsByStatus",
  namespace: (doc) => doc.status,
  sortKey: () => null,
});

export const identityVerificationsAggregate = new TableAggregate<{
  DataModel: DataModel;
  Key: null;
  Namespace: IdentityStatus;
  TableName: "identityVerifications";
}>(components.aggregate, {
  name: "identityVerificationsByStatus",
  namespace: (doc) => doc.status,
  sortKey: () => null,
});

export const ordersByStatusAggregate = new TableAggregate<{
  DataModel: DataModel;
  Key: null;
  Namespace: OrderStatus;
  TableName: "orders";
}>(components.aggregate, {
  name: "ordersByStatus",
  namespace: (doc) => doc.status,
  sortKey: () => null,
  sumValue: (doc) => doc.amountFen,
});

export const ordersRevenueAggregate = new TableAggregate<{
  DataModel: DataModel;
  Key: null;
  Namespace: OrderStatus;
  TableName: "orders";
}>(components.aggregate, {
  name: "ordersRevenueByStatus",
  namespace: (doc) => doc.status,
  sortKey: () => null,
  sumValue: (doc) => doc.feeFen,
});

export const ordersByCreationTimeAggregate = new TableAggregate<{
  DataModel: DataModel;
  Key: number;
  TableName: "orders";
}>(components.aggregate, {
  name: "ordersByCreationTime",
  sortKey: (doc) => doc._creationTime,
});

export const refundsAggregate = new TableAggregate<{
  DataModel: DataModel;
  Key: null;
  Namespace: RefundStatus;
  TableName: "refunds";
}>(components.aggregate, {
  name: "refundsByStatus",
  namespace: (doc) => doc.status,
  sortKey: () => null,
});

export const communityPostsAggregate = new TableAggregate<{
  DataModel: DataModel;
  Key: null;
  Namespace: CommunityStatus;
  TableName: "communityPosts";
}>(components.aggregate, {
  name: "communityPostsByStatus",
  namespace: (doc) => doc.moderationStatus,
  sortKey: () => null,
});

export const publicCommunityPostsAggregate = new TableAggregate<{
  DataModel: DataModel;
  Key: null;
  Namespace: PublicCommunityNamespace;
  TableName: "communityPosts";
}>(components.aggregate, {
  name: "publicCommunityPosts",
  namespace: (doc) => `${doc.visibility}:${doc.moderationStatus}`,
  sortKey: () => null,
});

export const disputesAggregate = new TableAggregate<{
  DataModel: DataModel;
  Key: null;
  Namespace: DisputeStatus;
  TableName: "disputes";
}>(components.aggregate, {
  name: "disputesByStatus",
  namespace: (doc) => doc.status,
  sortKey: () => null,
});

export const settlementsAggregate = new TableAggregate<{
  DataModel: DataModel;
  Key: null;
  Namespace: SettlementStatus;
  TableName: "settlementRecords";
}>(components.aggregate, {
  name: "settlementsByStatus",
  namespace: (doc) => doc.status,
  sortKey: () => null,
  sumValue: (doc) => doc.ownerPayFen,
});

export const withdrawalsAggregate = new TableAggregate<{
  DataModel: DataModel;
  Key: null;
  Namespace: WithdrawalStatus;
  TableName: "withdrawalRequests";
}>(components.aggregate, {
  name: "withdrawalsByStatus",
  namespace: (doc) => doc.status,
  sortKey: () => null,
  sumValue: (doc) => doc.amountFen,
});

export const reviewsByRevieweeAggregate = new TableAggregate<{
  DataModel: DataModel;
  Key: null;
  Namespace: ReviewsByRevieweeNamespace;
  TableName: "reviews";
}>(components.aggregate, {
  name: "reviewsByReviewee",
  namespace: (doc) => `${doc.revieweeId}:${doc.role}`,
  sortKey: () => null,
  sumValue: (doc) => doc.stars,
});

export const ownerTasksByStatusAggregate = new TableAggregate<{
  DataModel: DataModel;
  Key: null;
  Namespace: OwnerTasksNamespace;
  TableName: "tasks";
}>(components.aggregate, {
  name: "ownerTasksByStatus",
  namespace: (doc) => `${doc.ownerId}:${doc.status}`,
  sortKey: () => null,
});

export const bidsByTaskAggregate = new TableAggregate<{
  DataModel: DataModel;
  Key: null;
  Namespace: BidsByTaskNamespace;
  TableName: "bids";
}>(components.aggregate, {
  name: "bidsByTask",
  namespace: (doc) => `${doc.taskId}:${doc.status}`,
  sortKey: () => null,
});

const leadsAggregateTrigger = leadsAggregate.idempotentTrigger();
const usersAggregateTrigger = usersAggregate.idempotentTrigger();
const studentVerificationsTrigger =
  studentVerificationsAggregate.idempotentTrigger();
const identityVerificationsTrigger =
  identityVerificationsAggregate.idempotentTrigger();
const ordersByStatusTrigger = ordersByStatusAggregate.idempotentTrigger();
const ordersRevenueTrigger = ordersRevenueAggregate.idempotentTrigger();
const ordersByCreationTimeTrigger =
  ordersByCreationTimeAggregate.idempotentTrigger();
const refundsTrigger = refundsAggregate.idempotentTrigger();
const communityPostsTrigger = communityPostsAggregate.idempotentTrigger();
const publicCommunityPostsTrigger =
  publicCommunityPostsAggregate.idempotentTrigger();
const disputesTrigger = disputesAggregate.idempotentTrigger();
const settlementsTrigger = settlementsAggregate.idempotentTrigger();
const withdrawalsTrigger = withdrawalsAggregate.idempotentTrigger();
const reviewsByRevieweeTrigger = reviewsByRevieweeAggregate.idempotentTrigger();
const ownerTasksByStatusTrigger =
  ownerTasksByStatusAggregate.idempotentTrigger();
const bidsByTaskTrigger = bidsByTaskAggregate.idempotentTrigger();

export const triggers = new Triggers<DataModel>();

triggers.register("leads", async (ctx, change) => {
  if (
    change.operation === "update" &&
    change.oldDoc.status === change.newDoc.status &&
    change.oldDoc.role === change.newDoc.role
  ) {
    return;
  }

  await leadsAggregateTrigger(ctx, change);
});

triggers.register("users", async (ctx, change) => {
  if (
    change.operation === "update" &&
    userStatsNamespace(change.oldDoc) === userStatsNamespace(change.newDoc)
  ) {
    return;
  }

  await usersAggregateTrigger(ctx, change);
});

triggers.register("studentVerifications", async (ctx, change) => {
  if (
    change.operation === "update" &&
    change.oldDoc.status === change.newDoc.status
  ) {
    return;
  }

  await studentVerificationsTrigger(ctx, change);
});

triggers.register("identityVerifications", async (ctx, change) => {
  if (
    change.operation === "update" &&
    change.oldDoc.status === change.newDoc.status
  ) {
    return;
  }

  await identityVerificationsTrigger(ctx, change);
});

triggers.register("orders", async (ctx, change) => {
  const statusOrAmountChanged =
    change.operation !== "update" ||
    change.oldDoc.status !== change.newDoc.status ||
    change.oldDoc.amountFen !== change.newDoc.amountFen;

  if (statusOrAmountChanged) {
    await ordersByStatusTrigger(ctx, change);
  }

  const statusOrFeeChanged =
    change.operation !== "update" ||
    change.oldDoc.status !== change.newDoc.status ||
    change.oldDoc.feeFen !== change.newDoc.feeFen;

  if (statusOrFeeChanged) {
    await ordersRevenueTrigger(ctx, change);
  }

  if (change.operation !== "update") {
    await ordersByCreationTimeTrigger(ctx, change);
  }
});

triggers.register("refunds", async (ctx, change) => {
  if (
    change.operation === "update" &&
    change.oldDoc.status === change.newDoc.status
  ) {
    return;
  }

  await refundsTrigger(ctx, change);
});

triggers.register("communityPosts", async (ctx, change) => {
  if (change.operation !== "update") {
    await communityPostsTrigger(ctx, change);
    await publicCommunityPostsTrigger(ctx, change);
    return;
  }

  const statusChanged =
    change.oldDoc.moderationStatus !== change.newDoc.moderationStatus;

  if (statusChanged) {
    await communityPostsTrigger(ctx, change);
  }

  if (statusChanged || change.oldDoc.visibility !== change.newDoc.visibility) {
    await publicCommunityPostsTrigger(ctx, change);
  }
});

triggers.register("disputes", async (ctx, change) => {
  if (
    change.operation === "update" &&
    change.oldDoc.status === change.newDoc.status
  ) {
    return;
  }

  await disputesTrigger(ctx, change);
});

triggers.register("settlementRecords", async (ctx, change) => {
  if (
    change.operation === "update" &&
    change.oldDoc.status === change.newDoc.status &&
    change.oldDoc.ownerPayFen === change.newDoc.ownerPayFen
  ) {
    return;
  }

  await settlementsTrigger(ctx, change);
});

triggers.register("withdrawalRequests", async (ctx, change) => {
  if (
    change.operation === "update" &&
    change.oldDoc.status === change.newDoc.status &&
    change.oldDoc.amountFen === change.newDoc.amountFen
  ) {
    return;
  }

  await withdrawalsTrigger(ctx, change);
});

triggers.register("reviews", async (ctx, change) => {
  if (
    change.operation === "update" &&
    change.oldDoc.revieweeId === change.newDoc.revieweeId &&
    change.oldDoc.role === change.newDoc.role &&
    change.oldDoc.stars === change.newDoc.stars
  ) {
    return;
  }

  await reviewsByRevieweeTrigger(ctx, change);
});

triggers.register("tasks", async (ctx, change) => {
  if (
    change.operation === "update" &&
    change.oldDoc.ownerId === change.newDoc.ownerId &&
    change.oldDoc.status === change.newDoc.status
  ) {
    return;
  }

  await ownerTasksByStatusTrigger(ctx, change);
});

triggers.register("bids", async (ctx, change) => {
  if (
    change.operation === "update" &&
    change.oldDoc.taskId === change.newDoc.taskId &&
    change.oldDoc.status === change.newDoc.status
  ) {
    return;
  }

  await bidsByTaskTrigger(ctx, change);
});

export const clearAllAggregates = async (ctx: MutationCtx): Promise<void> => {
  await Promise.all([
    leadsAggregate.clearAll(ctx),
    usersAggregate.clearAll(ctx),
    studentVerificationsAggregate.clearAll(ctx),
    identityVerificationsAggregate.clearAll(ctx),
    ordersByStatusAggregate.clearAll(ctx),
    ordersRevenueAggregate.clearAll(ctx),
    ordersByCreationTimeAggregate.clearAll(ctx),
    refundsAggregate.clearAll(ctx),
    communityPostsAggregate.clearAll(ctx),
    publicCommunityPostsAggregate.clearAll(ctx),
    disputesAggregate.clearAll(ctx),
    settlementsAggregate.clearAll(ctx),
    withdrawalsAggregate.clearAll(ctx),
    reviewsByRevieweeAggregate.clearAll(ctx),
    ownerTasksByStatusAggregate.clearAll(ctx),
    bidsByTaskAggregate.clearAll(ctx),
  ]);
};
