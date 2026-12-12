import { defineTable } from "convex/server";
import { v } from "convex/values";

export const legalDocumentKeyValidator = v.literal("USER_AGREEMENT");

export const legalDocumentsTable = defineTable({
  content: v.string(),
  contentHash: v.string(),
  docKey: legalDocumentKeyValidator,
  effectiveDate: v.string(),
  operatorName: v.string(),
  serviceContact: v.string(),
  summary: v.string(),
  title: v.string(),
  updatedAt: v.number(),
  updatedBy: v.string(),
  version: v.string(),
}).index("by_doc_key", ["docKey"]);
