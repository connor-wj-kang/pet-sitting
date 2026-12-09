import type { QueryStream } from "convex-helpers/server/stream";

import { mergedStream, stream } from "convex-helpers/server/stream";
import { ConvexError, v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

import { leadsAggregate } from "../functions";
import schema from "../schema";

type CreateLeadArgs = {
  community?: string;
  name: string;
  note?: string;
  phone: string;
  role: LeadRole;
  source?: string;
};

type LeadErrorCode = "NOT_FOUND" | "RATE_LIMITED" | "VALIDATION_ERROR";

type LeadListFilters = {
  role?: LeadRole;
  search?: string;
  status?: LeadStatus;
};

type LeadRole = Doc<"leads">["role"];

type LeadStatus = Doc<"leads">["status"];

type NormalizedCreateLeadInput = {
  community: string;
  name: string;
  note: string;
  phone: string;
  role: LeadRole;
  source: string;
};

export const BACKFILL_BATCH_SIZE = 100;
export const LEAD_RESUBMIT_WINDOW_MS = 24 * 60 * 60 * 1000;

const CHINA_MOBILE_REGEX = /^1[3-9]\d{9}$/;
const EXACT_PHONE_QUERY_REGEX = /^[\d\s-]+$/;
const LEAD_ROLES = ["owner", "student"] as const satisfies readonly LeadRole[];
const MAX_ADMIN_NOTE_LENGTH = 1000;
const MAX_COMMUNITY_LENGTH = 80;
const MAX_NAME_LENGTH = 40;
const MAX_NOTE_LENGTH = 500;
const MAX_SOURCE_LENGTH = 40;

export const leadDocValidator = schema.doc("leads");

export const leadStatsValidator = v.object({
  closed: v.number(),
  contacted: v.number(),
  new: v.number(),
  owner: v.number(),
  student: v.number(),
  total: v.number(),
});

const charLength = (value: string): number => [...value].length;

const normalizePhone = (raw: string): string => raw.replace(/\D/g, "");

const isExactPhoneQuery = (trimmed: string): boolean => {
  return (
    EXACT_PHONE_QUERY_REGEX.test(trimmed) &&
    CHINA_MOBILE_REGEX.test(normalizePhone(trimmed))
  );
};

export const createLeadError = (
  code: LeadErrorCode,
  message: string,
): ConvexError<{ code: LeadErrorCode; message: string }> => {
  return new ConvexError({ code, message });
};

export const validateCreateLeadInput = (
  args: CreateLeadArgs,
): NormalizedCreateLeadInput => {
  const name = args.name.trim();

  if (name.length === 0 || charLength(name) > MAX_NAME_LENGTH) {
    throw createLeadError("VALIDATION_ERROR", "请填写姓名（40字以内）");
  }

  const phone = normalizePhone(args.phone);

  if (!CHINA_MOBILE_REGEX.test(phone)) {
    throw createLeadError("VALIDATION_ERROR", "请填写有效的中国大陆手机号");
  }

  const community = (args.community ?? "").trim();

  if (charLength(community) > MAX_COMMUNITY_LENGTH) {
    throw createLeadError("VALIDATION_ERROR", "小区或学校名称过长");
  }

  const note = (args.note ?? "").trim();

  if (charLength(note) > MAX_NOTE_LENGTH) {
    throw createLeadError("VALIDATION_ERROR", "备注请控制在 500 字以内");
  }

  const rawSource = (args.source ?? "").trim();
  const source = rawSource.length > 0 ? rawSource : "website";

  if (charLength(source) > MAX_SOURCE_LENGTH) {
    throw createLeadError("VALIDATION_ERROR", "来源标识无效");
  }

  return {
    community,
    name,
    note,
    phone,
    role: args.role,
    source,
  };
};

export const validateAdminNote = (raw: string): string => {
  const trimmed = raw.trim();

  if (charLength(trimmed) > MAX_ADMIN_NOTE_LENGTH) {
    throw createLeadError("VALIDATION_ERROR", "跟进备注请控制在 1000 字以内");
  }

  return trimmed;
};

export const getLeadOrThrow = async (
  ctx: MutationCtx | QueryCtx,
  id: Id<"leads">,
): Promise<Doc<"leads">> => {
  const existing = await ctx.db.get("leads", id);

  if (!existing) {
    throw createLeadError("NOT_FOUND", "线索不存在或已被删除");
  }

  return existing;
};

const matchesSearch = (lead: Doc<"leads">, needle: string): boolean => {
  return (
    lead.name.toLowerCase().includes(needle) ||
    lead.phone.toLowerCase().includes(needle) ||
    lead.community.toLowerCase().includes(needle) ||
    lead.note.toLowerCase().includes(needle) ||
    lead.adminNote.toLowerCase().includes(needle) ||
    lead.source.toLowerCase().includes(needle)
  );
};

export const buildLeadsStream = (
  ctx: QueryCtx,
  filters: LeadListFilters,
): QueryStream<Doc<"leads">> => {
  const db = stream(ctx.db, schema);
  const { role, status } = filters;
  const trimmedSearch = (filters.search ?? "").trim();

  if (trimmedSearch.length > 0 && isExactPhoneQuery(trimmedSearch)) {
    const phone = normalizePhone(trimmedSearch);
    const phoneStream = db
      .query("leads")
      .withIndex("by_phone", (q) => q.eq("phone", phone))
      .order("desc");

    if (status === undefined && role === undefined) {
      return phoneStream;
    }

    return phoneStream.filterWith(async (lead) => {
      return (
        (status === undefined || lead.status === status) &&
        (role === undefined || lead.role === role)
      );
    });
  }

  const resolveBaseStream = () => {
    if (status !== undefined && role !== undefined) {
      return db
        .query("leads")
        .withIndex("by_status_and_role", (q) =>
          q.eq("status", status).eq("role", role),
        )
        .order("desc");
    }

    if (status !== undefined) {
      return mergedStream(
        LEAD_ROLES.map((leadRole) =>
          db
            .query("leads")
            .withIndex("by_status_and_role", (q) =>
              q.eq("status", status).eq("role", leadRole),
            )
            .order("desc"),
        ),
        ["_creationTime"],
      );
    }

    if (role !== undefined) {
      return db
        .query("leads")
        .withIndex("by_role", (q) => q.eq("role", role))
        .order("desc");
    }

    return db.query("leads").order("desc");
  };

  const baseStream = resolveBaseStream();

  if (trimmedSearch.length === 0) {
    return baseStream;
  }

  const needle = trimmedSearch.toLowerCase();

  return baseStream.filterWith(async (lead) => matchesSearch(lead, needle));
};

export const getLeadStats = async (ctx: QueryCtx) => {
  const [
    newOwner = 0,
    newStudent = 0,
    contactedOwner = 0,
    contactedStudent = 0,
    closedOwner = 0,
    closedStudent = 0,
  ] = await leadsAggregate.countBatch(ctx, [
    { namespace: "NEW:owner" },
    { namespace: "NEW:student" },
    { namespace: "CONTACTED:owner" },
    { namespace: "CONTACTED:student" },
    { namespace: "CLOSED:owner" },
    { namespace: "CLOSED:student" },
  ]);

  const newCount = newOwner + newStudent;
  const contacted = contactedOwner + contactedStudent;
  const closed = closedOwner + closedStudent;
  const owner = newOwner + contactedOwner + closedOwner;
  const student = newStudent + contactedStudent + closedStudent;

  return {
    closed,
    contacted,
    new: newCount,
    owner,
    student,
    total: newCount + contacted + closed,
  };
};
