import type { Doc, Id } from "../../_generated/dataModel";

import { defineTrackedAggregate } from "./helpers";

type AgreementRole = Doc<"reviews">["role"];
type DisputeStatus = Doc<"disputes">["status"];
type ReviewsByRevieweeNamespace = `${Id<"users">}:${AgreementRole}`;
type SettlementsBySitterStatusNamespace = `${Id<"users">}:${SettlementStatus}`;
type SettlementStatus = Doc<"settlementRecords">["status"];
type WithdrawalStatus = Doc<"withdrawalRequests">["status"];

export const disputesAggregate = defineTrackedAggregate<
  "disputes",
  DisputeStatus
>({
  name: "disputesByStatus",
  namespace: (doc) => doc.status,
  table: "disputes",
});

export const settlementsAggregate = defineTrackedAggregate<
  "settlementRecords",
  SettlementStatus
>({
  name: "settlementsByStatus",
  namespace: (doc) => doc.status,
  sumValue: (doc) => doc.ownerPayFen,
  table: "settlementRecords",
});

export const settlementsBySitterStatusAggregate = defineTrackedAggregate<
  "settlementRecords",
  SettlementsBySitterStatusNamespace
>({
  name: "settlementsBySitterStatus",
  namespace: (doc) => `${doc.sitterId}:${doc.status}`,
  sumValue: (doc) => doc.sitterPayoutFen,
  table: "settlementRecords",
});

export const withdrawalsAggregate = defineTrackedAggregate<
  "withdrawalRequests",
  WithdrawalStatus
>({
  name: "withdrawalsByStatus",
  namespace: (doc) => doc.status,
  sumValue: (doc) => doc.amountFen,
  table: "withdrawalRequests",
});

export const reviewsByRevieweeAggregate = defineTrackedAggregate<
  "reviews",
  ReviewsByRevieweeNamespace
>({
  name: "reviewsByReviewee",
  namespace: (doc) => `${doc.revieweeId}:${doc.role}`,
  sumValue: (doc) => doc.stars,
  table: "reviews",
});
