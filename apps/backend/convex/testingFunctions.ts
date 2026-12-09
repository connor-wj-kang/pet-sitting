import { customMutation } from "convex-helpers/server/customFunctions";
import { v } from "convex/values";

import type { TableNames } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";

import { env, mutation } from "./_generated/server";
import { clearAllRateLimits } from "./lib/rateLimit";
import { leadsAggregate } from "./lib/triggers";
import schema from "./schema";

export const isTestEnvironment = (): boolean => env.IS_TEST === "true";

export const testingMutation = customMutation(mutation, {
  args: {},
  input: async () => {
    if (!isTestEnvironment()) {
      throw new Error(
        "Calling a test-only function outside of a test environment",
      );
    }
    return { args: {}, ctx: {} };
  },
});

const clearTable = async <TableName extends TableNames>(
  ctx: MutationCtx,
  table: TableName,
): Promise<void> => {
  for await (const doc of ctx.db.query(table)) {
    await ctx.db.delete(table, doc._id);
  }
};

export const clearAll = testingMutation({
  args: {},
  handler: async (ctx) => {
    const tables = Object.keys(schema.tables) as TableNames[];

    for (const table of tables) {
      await clearTable(ctx, table);
    }

    await leadsAggregate.clearAll(ctx);
    await clearAllRateLimits(ctx);

    for await (const job of ctx.db.system.query("_scheduled_functions")) {
      if (job.state.kind === "pending" || job.state.kind === "inProgress") {
        await ctx.scheduler.cancel(job._id);
      }
    }

    for await (const file of ctx.db.system.query("_storage")) {
      await ctx.storage.delete(file._id);
    }

    return null;
  },
  returns: v.null(),
});
