import { TableAggregate } from "@convex-dev/aggregate";
import { Triggers } from "convex-helpers/server/triggers";

import type { DataModel, Doc, TableNames } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";

import { components } from "../../_generated/api";

type TrackedAggregateEntry = {
  clearAll: (ctx: MutationCtx) => Promise<void>;
};

const trackedAggregates: TrackedAggregateEntry[] = [];

export const triggers = new Triggers<DataModel>();

export const defineTrackedAggregate = <
  TableName extends TableNames,
  Namespace extends string,
>(config: {
  immutableNamespace?: boolean;
  name: string;
  namespace: (doc: Doc<TableName>) => Namespace;
  sumValue?: (doc: Doc<TableName>) => number;
  table: TableName;
}): TableAggregate<{
  DataModel: DataModel;
  Key: null;
  Namespace: Namespace;
  TableName: TableName;
}> => {
  const aggregate = new TableAggregate<{
    DataModel: DataModel;
    Key: null;
    Namespace: Namespace;
    TableName: TableName;
  }>(components.aggregate, {
    name: config.name,
    namespace: config.namespace,
    sortKey: () => null,
    ...(config.sumValue ? { sumValue: config.sumValue } : {}),
  });

  const trigger = aggregate.idempotentTrigger();

  triggers.register(config.table, async (ctx, change) => {
    if (change.operation === "update") {
      const namespaceUnchanged =
        config.immutableNamespace === true ||
        config.namespace(change.oldDoc) === config.namespace(change.newDoc);
      const sumUnchanged =
        config.sumValue === undefined ||
        config.sumValue(change.oldDoc) === config.sumValue(change.newDoc);

      if (namespaceUnchanged && sumUnchanged) {
        return;
      }
    }

    await trigger(ctx, change);
  });

  trackedAggregates.push({
    clearAll: async (ctx) => {
      await aggregate.clearAll(ctx);
    },
  });

  return aggregate;
};

export const clearAllAggregates = async (ctx: MutationCtx): Promise<void> => {
  await Promise.all(
    trackedAggregates.map(async (entry) => {
      await entry.clearAll(ctx);
    }),
  );
};
