import type { Triggers } from "convex-helpers/server/triggers";

import { TableAggregate } from "@convex-dev/aggregate";

import type { DataModel, Doc } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";

import { components } from "../../_generated/api";

type UserAccountStatus = Doc<"users">["accountStatus"];
type UserStatsNamespace = `${UserAccountStatus}:${"OTHER" | "VERIFIED"}`;

const userStatsNamespace = (doc: Doc<"users">): UserStatsNamespace => {
  const studentTag =
    doc.studentVerified && doc.studentStatus === "VERIFIED"
      ? "VERIFIED"
      : "OTHER";

  return `${doc.accountStatus}:${studentTag}`;
};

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

const usersAggregateTrigger = usersAggregate.idempotentTrigger();

export const registerUsersTriggers = (triggers: Triggers<DataModel>): void => {
  triggers.register("users", async (ctx, change) => {
    if (
      change.operation === "update" &&
      userStatsNamespace(change.oldDoc) === userStatsNamespace(change.newDoc)
    ) {
      return;
    }

    await usersAggregateTrigger(ctx, change);
  });
};

export const clearUsersAggregates = async (ctx: MutationCtx): Promise<void> => {
  await usersAggregate.clearAll(ctx);
};
