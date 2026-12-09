import { api } from "@pet-sitting/backend/api-spec";
import { ConvexError } from "convex/values";

import type { LeadDocument, LeadId, LeadStats } from "@/lib/leads";

import { createMockConvexClient } from "@/lib/convex-mock";

const CHINA_MOBILE_REGEX = /^1[3-9]\d{9}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const BASE_TIMESTAMP = Date.UTC(2026, 11, 7, 7, 0, 0);

const createInitialMockLeads = (): LeadDocument[] => [
  {
    _creationTime: BASE_TIMESTAMP - HOUR_MS,
    _id: "lead_mock_001" as LeadId,
    adminNote: "",
    community: "海淀区朗润园",
    contactedAt: null,
    name: "张女士",
    note: "元旦出行三天，家里有两只英短猫需要上门喂粮换水。",
    phone: "13800138001",
    role: "owner",
    source: "website",
    status: "NEW",
    updatedAt: BASE_TIMESTAMP - HOUR_MS,
  },
  {
    _creationTime: BASE_TIMESTAMP - 3 * HOUR_MS,
    _id: "lead_mock_002" as LeadId,
    adminNote: "",
    community: "朝阳区望京",
    contactedAt: null,
    name: "陈同学",
    note: "有三年养猫经验，周末和寒假都可接单。",
    phone: "13900139002",
    role: "student",
    source: "website",
    status: "NEW",
    updatedAt: BASE_TIMESTAMP - 3 * HOUR_MS,
  },
  {
    _creationTime: BASE_TIMESTAMP - DAY_MS,
    _id: "lead_mock_003" as LeadId,
    adminNote: "已添加微信，已发送小程序实名核验指引。",
    community: "西城区金融街",
    contactedAt: BASE_TIMESTAMP - 20 * HOUR_MS,
    name: "王先生",
    note: "希望预约春节期间每日一次上门喂猫。",
    phone: "13700137003",
    role: "owner",
    source: "website",
    status: "CONTACTED",
    updatedAt: BASE_TIMESTAMP - 20 * HOUR_MS,
  },
  {
    _creationTime: BASE_TIMESTAMP - 2 * DAY_MS,
    _id: "lead_mock_004" as LeadId,
    adminNote: "已完成试点开通并加入社区运营群。",
    community: "海淀区中关村",
    contactedAt: BASE_TIMESTAMP - 40 * HOUR_MS,
    name: "林同学",
    note: "熟悉猫狗喂养与清理。",
    phone: "13600136004",
    role: "student",
    source: "referral",
    status: "CLOSED",
    updatedAt: BASE_TIMESTAMP - 36 * HOUR_MS,
  },
];

const normalizePhone = (raw: string): string => {
  return raw.trim().replaceAll(/\D/g, "");
};

const computeStats = (leads: readonly LeadDocument[]): LeadStats => {
  return leads.reduce<LeadStats>(
    (acc, lead) => {
      acc.total += 1;

      if (lead.role === "owner") {
        acc.owner += 1;
      } else {
        acc.student += 1;
      }

      switch (lead.status) {
        case "CLOSED": {
          acc.closed += 1;
          break;
        }
        case "CONTACTED": {
          acc.contacted += 1;
          break;
        }
        case "NEW": {
          acc.new += 1;
          break;
        }
      }

      return acc;
    },
    {
      closed: 0,
      contacted: 0,
      new: 0,
      owner: 0,
      student: 0,
      total: 0,
    },
  );
};

const filterMockLeads = (
  leads: LeadDocument[],
  args: {
    role?: LeadDocument["role"];
    search?: string;
    status?: LeadDocument["status"];
  },
): LeadDocument[] => {
  const needle = (args.search ?? "").trim().toLowerCase();

  return leads.filter((lead) => {
    if (args.status !== undefined && lead.status !== args.status) {
      return false;
    }

    if (args.role !== undefined && lead.role !== args.role) {
      return false;
    }

    if (needle.length === 0) {
      return true;
    }

    return [
      lead.name,
      lead.phone,
      lead.community,
      lead.note,
      lead.adminNote,
      lead.source,
    ].some((field) => field.toLowerCase().includes(needle));
  });
};

export const createDefaultMockConvexClient = () => {
  let leads = createInitialMockLeads();
  let nextSequence = 5;

  const client = createMockConvexClient({
    strict: false,
  });

  client.setQuery(api.health.check, { status: "ok" });

  client.setQueryResolver(api.leads.stats, () => computeStats(leads));

  client.setQueryResolver(api.leads.get, ({ id }) => {
    return leads.find((lead) => lead._id === id) ?? null;
  });

  client.setQueryResolver(api.leads.list, (args) => {
    return {
      continueCursor: "",
      isDone: true,
      page: filterMockLeads(leads, args),
    };
  });

  client.setMutation(api.leads.create, (args) => {
    const phone = normalizePhone(args.phone);

    if (!CHINA_MOBILE_REGEX.test(phone)) {
      throw new ConvexError({
        code: "VALIDATION_ERROR",
        message: "请填写有效的中国大陆手机号",
      });
    }

    const now = Date.now();
    const id = `lead_mock_${String(nextSequence).padStart(3, "0")}` as LeadId;
    nextSequence += 1;

    const created: LeadDocument = {
      _creationTime: now,
      _id: id,
      adminNote: "",
      community: (args.community ?? "").trim(),
      contactedAt: null,
      name: args.name.trim(),
      note: (args.note ?? "").trim(),
      phone,
      role: args.role,
      source: (args.source ?? "").trim() || "website",
      status: "NEW",
      updatedAt: now,
    };

    leads = [created, ...leads];
    client.invalidateQueries();

    return {
      id,
      message: "已收到申请，运营将尽快与您联系",
      status: "NEW" as const,
    };
  });

  client.setMutation(api.leads.update, (args) => {
    const existing = leads.find((lead) => lead._id === args.id);

    if (!existing) {
      throw new ConvexError({
        code: "NOT_FOUND",
        message: "线索不存在或已被删除",
      });
    }

    const now = Date.now();
    const nextStatus = args.status ?? existing.status;
    const updated: LeadDocument = {
      ...existing,
      adminNote:
        args.adminNote !== undefined
          ? args.adminNote.trim()
          : existing.adminNote,
      contactedAt:
        nextStatus === "CONTACTED" && existing.contactedAt === null
          ? now
          : existing.contactedAt,
      status: nextStatus,
      updatedAt: now,
    };

    leads = leads.map((lead) => (lead._id === args.id ? updated : lead));
    client.invalidateQueries();

    return updated;
  });

  client.setMutation(api.leads.remove, (args) => {
    leads = leads.filter((lead) => lead._id !== args.id);
    client.invalidateQueries();

    return {
      deleted: true as const,
      id: args.id,
    };
  });

  return client;
};
