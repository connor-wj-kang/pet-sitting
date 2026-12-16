import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { v } from "convex/values";

import { adminQuery } from "../lib/functions";
import { auditActionValidator } from "../lib/validators";
import {
  auditLogDocValidator,
  boundAuditsPaginationOpts,
  buildAuditsStream,
} from "./model";

export const list = adminQuery({
  args: {
    action: v.optional(auditActionValidator),
    paginationOpts: paginationOptsValidator,
    resourceType: v.optional(v.string()),
    search: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    return await buildAuditsStream(ctx, {
      action: args.action,
      resourceType: args.resourceType,
      search: args.search,
    }).paginate(boundAuditsPaginationOpts(args.paginationOpts));
  },
  returns: paginationResultValidator(auditLogDocValidator),
});
