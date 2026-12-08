import { TableAggregate } from "@convex-dev/aggregate";
import {
  customCtx,
  customMutation,
} from "convex-helpers/server/customFunctions";
import { Triggers } from "convex-helpers/server/triggers";

import type { DataModel, Doc } from "./_generated/dataModel";

import { components } from "./_generated/api";
import { mutation as rawMutation } from "./_generated/server";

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
const triggers = new Triggers<DataModel>();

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

export const mutation = customMutation(rawMutation, customCtx(triggers.wrapDB));
