import type { Triggers } from "convex-helpers/server/triggers";

import { TableAggregate } from "@convex-dev/aggregate";

import type { DataModel, Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";

import { components } from "../../_generated/api";

type AgreementRole = Doc<"reviews">["role"];
type DisputeStatus = Doc<"disputes">["status"];
type ReviewsByRevieweeNamespace = `${Id<"users">}:${AgreementRole}`;
type SettlementsBySitterStatusNamespace = `${Id<"users">}:${SettlementStatus}`;
type SettlementStatus = Doc<"settlementRecords">["status"];
type WithdrawalStatus = Doc<"withdrawalRequests">["status"];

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

export const settlementsBySitterStatusAggregate = new TableAggregate<{
  DataModel: DataModel;
  Key: null;
  Namespace: SettlementsBySitterStatusNamespace;
  TableName: "settlementRecords";
}>(components.aggregate, {
  name: "settlementsBySitterStatus",
  namespace: (doc) => `${doc.sitterId}:${doc.status}`,
  sortKey: () => null,
  sumValue: (doc) => doc.sitterPayoutFen,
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

const disputesTrigger = disputesAggregate.idempotentTrigger();
const settlementsTrigger = settlementsAggregate.idempotentTrigger();
const settlementsBySitterStatusTrigger =
  settlementsBySitterStatusAggregate.idempotentTrigger();
const withdrawalsTrigger = withdrawalsAggregate.idempotentTrigger();
const reviewsByRevieweeTrigger = reviewsByRevieweeAggregate.idempotentTrigger();

export const registerMarketplaceTriggers = (
  triggers: Triggers<DataModel>,
): void => {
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
    const statusOrOwnerPayChanged =
      change.operation !== "update" ||
      change.oldDoc.status !== change.newDoc.status ||
      change.oldDoc.ownerPayFen !== change.newDoc.ownerPayFen;

    if (statusOrOwnerPayChanged) {
      await settlementsTrigger(ctx, change);
    }

    const sitterStatusOrPayoutChanged =
      change.operation !== "update" ||
      change.oldDoc.sitterId !== change.newDoc.sitterId ||
      change.oldDoc.status !== change.newDoc.status ||
      change.oldDoc.sitterPayoutFen !== change.newDoc.sitterPayoutFen;

    if (sitterStatusOrPayoutChanged) {
      await settlementsBySitterStatusTrigger(ctx, change);
    }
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
};

export const clearMarketplaceAggregates = async (
  ctx: MutationCtx,
): Promise<void> => {
  await Promise.all([
    disputesAggregate.clearAll(ctx),
    settlementsAggregate.clearAll(ctx),
    settlementsBySitterStatusAggregate.clearAll(ctx),
    withdrawalsAggregate.clearAll(ctx),
    reviewsByRevieweeAggregate.clearAll(ctx),
  ]);
};
