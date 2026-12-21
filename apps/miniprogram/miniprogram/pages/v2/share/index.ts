import type { AppInstance } from "../../../utils/api.js";
import type { BillingItem } from "../../../utils/v2/types.js";

import { getErrorMessage } from "../../../utils/api.js";
import {
  createIntakeInvite,
  createVisitReport,
} from "../../../utils/v2/api.js";
import { formatCnDate } from "../../../utils/v2/calendar.js";
import {
  applyVisitReportShared,
  bindModalShell,
  createModalPageData,
  ensureScheduleLoaded,
  getBillingItemById,
  getScheduleSnapshot,
  getVisitById,
  navigateBackModal,
  safeDecodeParam,
} from "../../../utils/v2/modal-route.js";
import { tapFeedback } from "../../../utils/wx-compat.js";

type BillKind = "" | "trip" | "visit";
type Rt = {
  billKind: BillKind;
  id: string;
  kind: ShareKind;
  req: number;
  sh: null | ReturnType<typeof bindModalShell>;
  shPay: null | SharePayload;
};
type ShareData = ReturnType<typeof createModalPageData> & {
  checklistLines: string[];
  ctaLabel: string;
  description: string;
  errFatal: boolean;
  headline: string;
  kicker: string;
  pics: string[];
  previewPath: string;
  rows: ShareRow[];
  title: string;
};
type ShareInst = {
  data: ShareData;
  setData: (p: Partial<ShareData>) => void;
};
type ShareKind = "" | "intake" | "invoice" | "report";
type SharePayload = {
  imageUrl: string;
  path: string;
  title: string;
};
type ShareRow = {
  accent?: boolean;
  label: string;
  value: string;
};
type Tap = WechatMiniprogram.TouchEvent<object, object, { url?: string }>;

const emptyCard = (): {
  checklistLines: string[];
  ctaLabel: string;
  description: string;
  errFatal: boolean;
  headline: string;
  kicker: string;
  pics: string[];
  previewPath: string;
  rows: ShareRow[];
} => ({
  checklistLines: [],
  ctaLabel: "转发到微信",
  description: "",
  errFatal: false,
  headline: "",
  kicker: "",
  pics: [],
  previewPath: "",
  rows: [],
});
const FALLBACK_SHARE = {
  path: "/pages/v2/schedule/index",
  title: "宠托师日程 · 专业上门喂宠排单助手",
};
const rts = new WeakMap<object, Rt>();

const getRt = (o: object): Rt => {
  const hit = rts.get(o);

  if (hit) {
    return hit;
  }

  const nx: Rt = {
    billKind: "",
    id: "",
    kind: "",
    req: 0,
    sh: null,
    shPay: null,
  };
  rts.set(o, nx);

  return nx;
};

const parseKind = (raw?: string): ShareKind => {
  const val = safeDecodeParam(raw);

  return val === "intake" || val === "invoice" || val === "report" ? val : "";
};

const parseBillKind = (raw?: string): BillKind => {
  const val = safeDecodeParam(raw);

  return val === "trip" || val === "visit" ? val : "";
};

const applyInvoiceCard = (
  p: ShareInst,
  rt: Rt,
  item: BillingItem | null,
): void => {
  if (!item?.invoiceShareCode) {
    p.setData({
      ...emptyCard(),
      err: "该账单暂不可转发",
      loading: false,
      title: "转发账单",
    });
    return;
  }

  const path = `/pages/v2/invoice/index?code=${encodeURIComponent(item.invoiceShareCode)}`;
  rt.shPay = {
    imageUrl: "",
    path,
    title: `${item.owner} · ${item.pet} 的上门服务账单 ¥${item.totalYuanText}`,
  };
  p.setData({
    ...emptyCard(),
    ctaLabel: `转发账单卡片给 ${item.owner}`,
    err: "",
    headline: `${item.owner} · ${item.pet}（${item.dateSpan}）`,
    kicker: "账单明细 · 微信小程序",
    loading: false,
    previewPath: path,
    rows: [
      {
        label: "服务项目",
        value: `${item.service} × ${String(item.totalCount)}次`,
      },
      { accent: true, label: "合计金额", value: `¥${item.totalYuanText}` },
      { label: "当前状态", value: item.paid ? "已收款" : "待微信转账" },
    ],
    title: item.kind === "trip" ? "转发行程账单" : "转发上门账单",
  });
};

const loadShare = async (p: ShareInst): Promise<void> => {
  const rt = getRt(p);
  const req = rt.req + 1;
  rt.req = req;
  rt.shPay = null;

  if (!rt.kind) {
    p.setData({
      ...emptyCard(),
      err: "缺少分享参数，请返回重试",
      errFatal: true,
      loading: false,
      title: "转发到微信",
    });
    return;
  }

  if (rt.kind === "invoice") {
    if (!rt.id) {
      p.setData({
        ...emptyCard(),
        err: "未指定账单记录，请返回重试",
        errFatal: true,
        loading: false,
        title: "转发账单",
      });
      return;
    }

    const cached = getScheduleSnapshot().loaded
      ? getBillingItemById(rt.id, rt.billKind)
      : null;

    if (cached?.invoiceShareCode) {
      applyInvoiceCard(p, rt, cached);
      return;
    }

    p.setData({
      ...emptyCard(),
      err: "",
      loading: true,
      title: "转发账单",
    });

    try {
      await ensureScheduleLoaded();

      if (rt.req !== req) {
        return;
      }

      applyInvoiceCard(p, rt, getBillingItemById(rt.id, rt.billKind));
    } catch (error) {
      if (rt.req === req) {
        p.setData({
          ...emptyCard(),
          err: getErrorMessage(error, "加载账单数据失败，请重试"),
          loading: false,
          title: "转发账单",
        });
      }
    }

    return;
  }

  if (rt.kind === "intake") {
    p.setData({
      ...emptyCard(),
      err: "",
      loading: true,
      title: "转发建档卡片",
    });

    try {
      await getApp<AppInstance>().ensureAuth();

      if (rt.req !== req) {
        return;
      }

      const inv = await createIntakeInvite();

      if (rt.req !== req) {
        return;
      }

      const path = `/pages/v2/intake/index?code=${encodeURIComponent(inv.code)}`;
      const sitterName =
        inv.sitterName || getScheduleSnapshot().sitter?.name || "宠托师";
      rt.shPay = {
        imageUrl: "",
        path,
        title: `${sitterName} 邀请你填写宠物档案`,
      };
      p.setData({
        ...emptyCard(),
        ctaLabel: "转发建档卡片给家长",
        description:
          "转发给微信聊天中的家长，约 30 秒完成填写，提交后自动同步至客户档案（7 天内有效，仅限提交一次）。",
        err: "",
        headline: "请填写毛孩子与门禁信息",
        kicker: "宠托师日程 · 微信小程序卡片",
        loading: false,
        previewPath: path,
        title: "转发建档卡片",
      });
    } catch (error) {
      if (rt.req === req) {
        p.setData({
          ...emptyCard(),
          err: getErrorMessage(error, "生成建档链接失败，请重试"),
          loading: false,
          title: "转发建档卡片",
        });
      }
    }

    return;
  }

  if (!rt.id) {
    p.setData({
      ...emptyCard(),
      err: "未指定上门记录，请返回重试",
      errFatal: true,
      loading: false,
      title: "转发喂养报告",
    });
    return;
  }

  p.setData({
    ...emptyCard(),
    err: "",
    loading: true,
    title: "转发喂养报告",
  });

  try {
    if (!getScheduleSnapshot().loaded || !getVisitById(rt.id)) {
      await ensureScheduleLoaded();

      if (rt.req !== req) {
        return;
      }
    }

    const v = getVisitById(rt.id);

    if (!v) {
      p.setData({
        ...emptyCard(),
        err: "未找到对应的上门记录，可能已被删除",
        loading: false,
        title: "转发喂养报告",
      });
      return;
    }

    const rep = await createVisitReport(rt.id);

    if (rt.req !== req) {
      return;
    }

    applyVisitReportShared(rt.id, rep.shareCode);
    const path = `/pages/report/index?code=${encodeURIComponent(rep.shareCode)}`;
    const cleanPhotos = v.photoUrls.filter(Boolean).slice(0, 3);
    const pics =
      cleanPhotos.length > 0 ? cleanPhotos : v.photoUrl ? [v.photoUrl] : [];
    const done = v.checklist.filter((c) => c.done).length;
    rt.shPay = {
      imageUrl: pics[0] ?? "",
      path,
      title: `${v.pet} 的上门喂养报告 · ${formatCnDate(v.date)}`,
    };
    p.setData({
      ...emptyCard(),
      checklistLines: v.checklist.map((c) => `${c.done ? "✓" : "○"} ${c.text}`),
      ctaLabel: `发送给 ${v.owner} 的微信聊天`,
      description: v.note || "",
      err: "",
      headline:
        v.checklist.length > 0
          ? `${v.pet} 状态良好（已完成 ${String(done)}/${String(v.checklist.length)} 项）`
          : `${v.pet} 今日上门照护反馈`,
      kicker: `今日上门反馈 · ${formatCnDate(v.date)} ${v.start}`,
      loading: false,
      pics,
      previewPath: path,
      title: "转发喂养报告",
    });
  } catch (error) {
    if (rt.req === req) {
      p.setData({
        ...emptyCard(),
        err: getErrorMessage(error, "生成喂养报告失败，请重试"),
        loading: false,
        title: "转发喂养报告",
      });
    }
  }
};

const shData: ShareData = {
  ...createModalPageData(),
  ...emptyCard(),
  title: "转发到微信",
};

Page({
  data: shData,

  onClose() {
    tapFeedback();
    navigateBackModal(1);
  },

  onErrAction() {
    tapFeedback();

    if (this.data.errFatal) {
      navigateBackModal(1);
    } else {
      void loadShare(this);
    }
  },

  onLoad(opts) {
    const rt = getRt(this);
    rt.kind = parseKind(opts.kind);
    rt.id = safeDecodeParam(opts.id);
    rt.billKind = parseBillKind(opts.billKind);
    rt.sh?.unbind();
    rt.sh = bindModalShell(this);
    void loadShare(this);
  },

  onPhoto(e: Tap) {
    const current = e.currentTarget.dataset.url;

    if (current && this.data.pics.length > 0) {
      void wx.previewImage({ current, urls: this.data.pics });
    }
  },

  onPreview() {
    const path = this.data.previewPath.trim();

    if (path) {
      tapFeedback();
      void wx.navigateTo({ url: path });
    }
  },

  onReady() {
    getRt(this).sh?.sync();
  },

  onShareAppMessage() {
    const pay = getRt(this).shPay;

    if (!this.data.loading && !this.data.err && pay) {
      return {
        ...(pay.imageUrl ? { imageUrl: pay.imageUrl } : {}),
        path: pay.path,
        title: pay.title,
      };
    }

    return FALLBACK_SHARE;
  },

  onShow() {
    getRt(this).sh?.onShow();
  },

  onUnload() {
    const rt = rts.get(this);

    if (rt) {
      rt.req += 1;
      rt.sh?.unbind();
      rts.delete(this);
    }
  },
});
