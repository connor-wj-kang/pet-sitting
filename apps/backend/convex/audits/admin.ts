import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { v } from "convex/values";

import { query } from "../_generated/server";
import { requireAdmin } from "../lib/auth";
import { auditActionValidator } from "../lib/validators";
import { auditLogDocValidator, buildAuditsStream } from "./model";

export const list = query({
  args: {
    action: v.optional(auditActionValidator),
    paginationOpts: paginationOptsValidator,
    resourceType: v.optional(v.string()),
    search: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);

    return await buildAuditsStream(ctx, {
      action: args.action,
      resourceType: args.resourceType,
      search: args.search,
    }).paginate(args.paginationOpts);
  },
  returns: paginationResultValidator(auditLogDocValidator),
});
