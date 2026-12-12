import type { Triggers } from "convex-helpers/server/triggers";

import { TableAggregate } from "@convex-dev/aggregate";

import type { DataModel, Doc } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";

import { components } from "../../_generated/api";

type LeadRole = Doc<"leads">["role"];
type LeadStatsNamespace = `${LeadStatus}:${LeadRole}`;
type LeadStatus = Doc<"leads">["status"];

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

const leadsAggregateTrigger = leadsAggregate.idempotentTrigger();

export const registerLeadsTriggers = (triggers: Triggers<DataModel>): void => {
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
};

export const clearLeadsAggregates = async (ctx: MutationCtx): Promise<void> => {
  await leadsAggregate.clearAll(ctx);
};
