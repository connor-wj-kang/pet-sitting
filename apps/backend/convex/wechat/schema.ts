import { defineTable } from "convex/server";
import { v } from "convex/values";

export const wechatTokensTable = defineTable({
  accessToken: v.string(),
  expiresAt: v.number(),
  key: v.string(),
  updatedAt: v.number(),
}).index("by_key", ["key"]);
