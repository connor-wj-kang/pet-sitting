import type { QueryStream } from "convex-helpers/server/stream";

import { mergedStream, stream } from "convex-helpers/server/stream";
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

import { recordAuditLog } from "../lib/audit";
import { createAppError } from "../lib/errors";
import { charLength } from "../lib/text";
import { leadsAggregate } from "../lib/triggers";
import schema from "../schema";

type CreateLeadArgs = {
  community?: string;
  name: string;
  note?: string;
  phone: string;
  role: LeadRole;
  source?: string;
};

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

const normalizePhone = (raw: string): string => raw.replace(/\D/g, "");

const isExactPhoneQuery = (trimmed: string): boolean => {
  return (
    EXACT_PHONE_QUERY_REGEX.test(trimmed) &&
    CHINA_MOBILE_REGEX.test(normalizePhone(trimmed))
  );
};

export const validateCreateLeadInput = (
  args: CreateLeadArgs,
): NormalizedCreateLeadInput => {
  const name = args.name.trim();

  if (name.length === 0 || charLength(name) > MAX_NAME_LENGTH) {
    throw createAppError("VALIDATION_ERROR", "请填写姓名（40字以内）");
  }

  const phone = normalizePhone(args.phone);

  if (!CHINA_MOBILE_REGEX.test(phone)) {
    throw createAppError("VALIDATION_ERROR", "请填写有效的中国大陆手机号");
  }

  const community = (args.community ?? "").trim();

  if (charLength(community) > MAX_COMMUNITY_LENGTH) {
    throw createAppError("VALIDATION_ERROR", "小区或学校名称过长");
  }

  const note = (args.note ?? "").trim();

  if (charLength(note) > MAX_NOTE_LENGTH) {
    throw createAppError("VALIDATION_ERROR", "备注请控制在 500 字以内");
  }

  const rawSource = (args.source ?? "").trim();
  const source = rawSource.length > 0 ? rawSource : "website";

  if (charLength(source) > MAX_SOURCE_LENGTH) {
    throw createAppError("VALIDATION_ERROR", "来源标识无效");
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
    throw createAppError("VALIDATION_ERROR", "跟进备注请控制在 1000 字以内");
  }

  return trimmed;
};

export const getLeadOrThrow = async (
  ctx: MutationCtx | QueryCtx,
  id: Id<"leads">,
): Promise<Doc<"leads">> => {
  const existing = await ctx.db.get("leads", id);

  if (!existing) {
    throw createAppError("NOT_FOUND", "线索不存在或已被删除");
  }

  return existing;
};

export const updateLeadAdminTx = async (
  ctx: MutationCtx,
  params: {
    actor: string;
    adminNote?: string;
    id: Id<"leads">;
    now: number;
    status?: LeadStatus;
  },
): Promise<Doc<"leads">> => {
  const existing = await getLeadOrThrow(ctx, params.id);
  const nextAdminNote =
    params.adminNote !== undefined
      ? validateAdminNote(params.adminNote)
      : existing.adminNote;
  const nextStatus = params.status ?? existing.status;

  if (nextAdminNote === existing.adminNote && nextStatus === existing.status) {
    return existing;
  }

  const patch = {
    adminNote: nextAdminNote,
    contactedAt:
      nextStatus === "CONTACTED" && existing.contactedAt === null
        ? params.now
        : existing.contactedAt,
    status: nextStatus,
    updatedAt: params.now,
  };

  await ctx.db.patch("leads", existing._id, patch);

  const detail =
    nextAdminNote.length > 0
      ? `状态 ${existing.status} -> ${nextStatus}；备注：${nextAdminNote}`
      : `状态 ${existing.status} -> ${nextStatus}`;

  await recordAuditLog(ctx, {
    action: "LEAD_UPDATED",
    actor: params.actor,
    detail,
    resourceId: existing._id,
    resourceType: "lead",
  });

  return {
    ...existing,
    ...patch,
  };
};

export const removeLeadAdminTx = async (
  ctx: MutationCtx,
  params: {
    actor: string;
    id: Id<"leads">;
  },
): Promise<{
  deleted: true;
  id: Id<"leads">;
}> => {
  const existing = await getLeadOrThrow(ctx, params.id);

  await ctx.db.delete("leads", existing._id);

  await recordAuditLog(ctx, {
    action: "LEAD_REMOVED",
    actor: params.actor,
    detail: `删除线索 ${existing.name}（${existing.role}）`,
    resourceId: existing._id,
    resourceType: "lead",
  });

  return {
    deleted: true,
    id: existing._id,
  };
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

  const baseStream =
    status !== undefined && role !== undefined
      ? db
          .query("leads")
          .withIndex("by_status_and_role", (q) =>
            q.eq("status", status).eq("role", role),
          )
          .order("desc")
      : status !== undefined
        ? mergedStream(
            LEAD_ROLES.map((leadRole) =>
              db
                .query("leads")
                .withIndex("by_status_and_role", (q) =>
                  q.eq("status", status).eq("role", leadRole),
                )
                .order("desc"),
            ),
            ["_creationTime"],
          )
        : role !== undefined
          ? db
              .query("leads")
              .withIndex("by_role", (q) => q.eq("role", role))
              .order("desc")
          : db.query("leads").order("desc");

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
