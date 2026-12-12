import type { Triggers } from "convex-helpers/server/triggers";

import { TableAggregate } from "@convex-dev/aggregate";

import type { DataModel, Doc } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";

import { components } from "../../_generated/api";

type IdentityStatus = Doc<"identityVerifications">["status"];
type StudentVerificationStatus = Doc<"studentVerifications">["status"];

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

const studentVerificationsTrigger =
  studentVerificationsAggregate.idempotentTrigger();
const identityVerificationsTrigger =
  identityVerificationsAggregate.idempotentTrigger();

export const registerVerificationsTriggers = (
  triggers: Triggers<DataModel>,
): void => {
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
};

export const clearVerificationsAggregates = async (
  ctx: MutationCtx,
): Promise<void> => {
  await Promise.all([
    studentVerificationsAggregate.clearAll(ctx),
    identityVerificationsAggregate.clearAll(ctx),
  ]);
};
