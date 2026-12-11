import type { api } from "@pet-sitting/backend/api-spec";
import type { FunctionReturnType } from "convex/server";

import { ConvexError } from "convex/values";

export type LeadDocument = FunctionReturnType<
  typeof api.leads.admin.list
>["page"][number];

export type LeadId = LeadDocument["_id"];

export type LeadRole = LeadDocument["role"];

export type LeadRoleFilter = "ALL" | LeadRole;

export type LeadStats = FunctionReturnType<typeof api.leads.admin.stats>;

export type LeadStatus = LeadDocument["status"];

export type LeadStatusFilter = "ALL" | LeadStatus;

export const LEAD_ROLE_LABELS: Record<LeadRole, string> = {
  owner: "宠物主人",
  student: "宠护师",
};

export const LEAD_STATUS_LABELS: Record<LeadStatus, string> = {
  CLOSED: "已关闭",
  CONTACTED: "已联系",
  NEW: "待跟进",
};

export const LEAD_STATUS_BADGE_VARIANTS: Record<
  LeadStatus,
  "default" | "outline" | "secondary"
> = {
  CLOSED: "outline",
  CONTACTED: "secondary",
  NEW: "default",
};

export const LEAD_ROLE_FILTER_ITEMS: readonly {
  label: string;
  value: LeadRoleFilter;
}[] = [
  { label: "全部身份", value: "ALL" },
  { label: "宠物主人", value: "owner" },
  { label: "宠护师", value: "student" },
];

export const LEAD_ROLE_ITEMS: readonly {
  label: string;
  value: LeadRole;
}[] = [
  { label: "宠物主人", value: "owner" },
  { label: "宠护师", value: "student" },
];

export const LEAD_STATUS_ITEMS: readonly {
  label: string;
  value: LeadStatus;
}[] = [
  { label: "待跟进", value: "NEW" },
  { label: "已联系", value: "CONTACTED" },
  { label: "已关闭", value: "CLOSED" },
];

const dateTimeFormatter = new Intl.DateTimeFormat("zh-CN", {
  day: "2-digit",
  hour: "2-digit",
  hour12: false,
  minute: "2-digit",
  month: "2-digit",
  timeZone: "Asia/Shanghai",
  year: "numeric",
});

export const formatLeadDateTime = (timestamp: null | number): string => {
  if (timestamp === null) {
    return "—";
  }

  return dateTimeFormatter.format(new Date(timestamp));
};

export const getConvexErrorMessage = (
  error: unknown,
  fallback: string,
): string => {
  if (error instanceof ConvexError) {
    const data: unknown = error.data;

    if (typeof data === "string" && data.trim().length > 0) {
      return data;
    }

    if (
      typeof data === "object" &&
      data !== null &&
      "message" in data &&
      typeof data.message === "string" &&
      data.message.trim().length > 0
    ) {
      return data.message;
    }
  }

  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }

  return fallback;
};

const escapeCsvCell = (value: string): string => {
  const escaped = value.replaceAll('"', '""');

  return `"${escaped}"`;
};

export const buildLeadsCsv = (leads: readonly LeadDocument[]): string => {
  const headers = [
    "联系人",
    "身份",
    "手机号",
    "小区 / 区域",
    "状态",
    "用户备注",
    "跟进备注",
    "来源",
    "提交时间",
    "首次联系时间",
  ];

  const rows = leads.map((lead) =>
    [
      lead.name,
      LEAD_ROLE_LABELS[lead.role],
      lead.phone,
      lead.community,
      LEAD_STATUS_LABELS[lead.status],
      lead.note,
      lead.adminNote,
      lead.source,
      formatLeadDateTime(lead._creationTime),
      formatLeadDateTime(lead.contactedAt),
    ]
      .map(escapeCsvCell)
      .join(","),
  );

  return `\uFEFF${[headers.map(escapeCsvCell).join(","), ...rows].join("\r\n")}`;
};

export const downloadLeadsCsv = (leads: readonly LeadDocument[]): void => {
  const csv = buildLeadsCsv(leads);
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  const dateStamp = new Date().toISOString().slice(0, 10);

  anchor.href = url;
  anchor.download = `pilot-leads-${dateStamp}.csv`;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
};
