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
  createModalPageRuntime,
  ensureScheduleLoaded,
  getBillingItemById,
  getScheduleSnapshot,
  getVisitById,
  navigateBackModal,
  safeDecodeParam,
} from "../../../utils/v2/modal-route.js";
import { tapFeedback } from "../../../utils/wx-compat.js";

type BillKind = "" | "offline" | "trip" | "visit";
type PhotoTapEvent = WechatMiniprogram.TouchEvent<
  object,
  object,
  { url?: string }
>;
type ShareKind = "" | "intake" | "invoice" | "report";
type SharePageData = ReturnType<typeof createModalPageData> & {
  checklistLines: string[];
  ctaLabel: string;
  description: string;
  headline: string;
  isFatalError: boolean;
  kicker: string;
  photoUrls: string[];
  previewPath: string;
  rows: ShareRow[];
  title: string;
};
type SharePageInstance = {
  data: SharePageData;
  setData: (patch: Partial<SharePageData>) => void;
};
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
type ShareRuntime = {
  billKind: BillKind;
  id: string;
  kind: ShareKind;
  requestId: number;
  sharePayload: null | SharePayload;
  shell: null | ReturnType<typeof bindModalShell>;
};

const createEmptyCardState = (): {
  checklistLines: string[];
  ctaLabel: string;
  description: string;
  headline: string;
  isFatalError: boolean;
  kicker: string;
  photoUrls: string[];
  previewPath: string;
  rows: ShareRow[];
} => ({
  checklistLines: [],
  ctaLabel: "转发到微信",
  description: "",
  headline: "",
  isFatalError: false,
  kicker: "",
  photoUrls: [],
  previewPath: "",
  rows: [],
});

const FALLBACK_SHARE = {
  path: "/pages/v2/schedule/index",
  title: "宠托师日程 · 专业上门喂宠排单助手",
};

const runtime = createModalPageRuntime<ShareRuntime>(() => ({
  billKind: "",
  id: "",
  kind: "",
  requestId: 0,
  sharePayload: null,
  shell: null,
}));

const isActiveRequest = (page: object, requestId: number): boolean => {
  const currentRuntime = runtime.peek(page);

  return currentRuntime !== undefined && currentRuntime.requestId === requestId;
};

const parseShareKind = (raw?: string): ShareKind => {
  const value = safeDecodeParam(raw);

  return value === "intake" || value === "invoice" || value === "report"
    ? value
    : "";
};

const parseBillKind = (raw?: string): BillKind => {
  const value = safeDecodeParam(raw);

  return value === "offline" || value === "trip" || value === "visit"
    ? value
    : "";
};

const applyInvoiceCard = (
  page: SharePageInstance,
  pageRuntime: ShareRuntime,
  item: BillingItem | null,
): void => {
  if (!item?.invoiceShareCode) {
    page.setData({
      ...createEmptyCardState(),
      loadError: "该账单暂不可转发",
      loading: false,
      title: "转发账单",
    });
    return;
  }

  const isOffline = item.kind === "offline";
  const path = `/pages/v2/invoice/index?code=${encodeURIComponent(item.invoiceShareCode)}`;
  pageRuntime.sharePayload = {
    imageUrl: "",
    path,
    title: `${item.owner} · ${item.pet} 的${isOffline ? "线下" : "上门"}服务账单 ¥${item.totalYuanText}`,
  };
  page.setData({
    ...createEmptyCardState(),
    ctaLabel: `转发账单卡片给 ${item.owner}`,
    headline: `${item.owner} · ${item.pet}（${item.dateSpan}）`,
    kicker: isOffline ? "线下账单明细 · 微信小程序" : "账单明细 · 微信小程序",
    loadError: "",
    loading: false,
    previewPath: path,
    rows: isOffline
      ? [
          {
            label: "服务项目",
            value: item.service,
          },
          {
            label: "服务日期",
            value: item.dateSpan,
          },
          { accent: true, label: "合计金额", value: `¥${item.totalYuanText}` },
          { label: "当前状态", value: item.paid ? "已收款" : "待微信转账" },
        ]
      : [
          {
            label: "服务项目",
            value: `${item.service} × ${String(item.totalCount)}次`,
          },
          { accent: true, label: "合计金额", value: `¥${item.totalYuanText}` },
          { label: "当前状态", value: item.paid ? "已收款" : "待微信转账" },
        ],
    title: isOffline
      ? "转发线下账单"
      : item.kind === "trip"
        ? "转发行程账单"
        : "转发上门账单",
  });
};

const loadShare = async (page: SharePageInstance): Promise<void> => {
  const pageRuntime = runtime.get(page);
  const requestId = pageRuntime.requestId + 1;
  pageRuntime.requestId = requestId;
  pageRuntime.sharePayload = null;

  if (!pageRuntime.kind) {
    page.setData({
      ...createEmptyCardState(),
      isFatalError: true,
      loadError: "缺少分享参数，请返回重试",
      loading: false,
      title: "转发到微信",
    });
    return;
  }

  if (pageRuntime.kind === "invoice") {
    if (!pageRuntime.id) {
      page.setData({
        ...createEmptyCardState(),
        isFatalError: true,
        loadError: "未指定账单记录，请返回重试",
        loading: false,
        title: "转发账单",
      });
      return;
    }

    const cached = getScheduleSnapshot().loaded
      ? getBillingItemById(pageRuntime.id, pageRuntime.billKind)
      : null;

    if (cached?.invoiceShareCode) {
      applyInvoiceCard(page, pageRuntime, cached);
      return;
    }

    page.setData({
      ...createEmptyCardState(),
      loadError: "",
      loading: true,
      title: "转发账单",
    });

    try {
      await ensureScheduleLoaded();

      if (!isActiveRequest(page, requestId)) {
        return;
      }

      applyInvoiceCard(
        page,
        pageRuntime,
        getBillingItemById(pageRuntime.id, pageRuntime.billKind),
      );
    } catch (error) {
      if (isActiveRequest(page, requestId)) {
        page.setData({
          ...createEmptyCardState(),
          loadError: getErrorMessage(error, "加载账单数据失败，请重试"),
          loading: false,
          title: "转发账单",
        });
      }
    }

    return;
  }

  if (pageRuntime.kind === "intake") {
    page.setData({
      ...createEmptyCardState(),
      loadError: "",
      loading: true,
      title: "转发建档卡片",
    });

    try {
      await getApp<AppInstance>().ensureAuth();

      if (!isActiveRequest(page, requestId)) {
        return;
      }

      const invite = await createIntakeInvite();

      if (!isActiveRequest(page, requestId)) {
        return;
      }

      const path = `/pages/v2/intake/index?code=${encodeURIComponent(invite.code)}`;
      const sitterName =
        invite.sitterName || getScheduleSnapshot().sitter?.name || "宠托师";
      pageRuntime.sharePayload = {
        imageUrl: "",
        path,
        title: `${sitterName} 邀请你填写宠物档案`,
      };
      page.setData({
        ...createEmptyCardState(),
        ctaLabel: "转发建档卡片给家长",
        description:
          "转发给微信聊天中的家长，约 30 秒完成填写，提交后自动同步至客户档案（7 天内有效，仅限提交一次）。",
        headline: "请填写毛孩子与门禁信息",
        kicker: "宠托师日程 · 微信小程序卡片",
        loadError: "",
        loading: false,
        previewPath: path,
        title: "转发建档卡片",
      });
    } catch (error) {
      if (isActiveRequest(page, requestId)) {
        page.setData({
          ...createEmptyCardState(),
          loadError: getErrorMessage(error, "生成建档链接失败，请重试"),
          loading: false,
          title: "转发建档卡片",
        });
      }
    }

    return;
  }

  if (!pageRuntime.id) {
    page.setData({
      ...createEmptyCardState(),
      isFatalError: true,
      loadError: "未指定上门记录，请返回重试",
      loading: false,
      title: "转发喂养报告",
    });
    return;
  }

  page.setData({
    ...createEmptyCardState(),
    loadError: "",
    loading: true,
    title: "转发喂养报告",
  });

  try {
    if (!getScheduleSnapshot().loaded || !getVisitById(pageRuntime.id)) {
      await ensureScheduleLoaded();

      if (!isActiveRequest(page, requestId)) {
        return;
      }
    }

    const visit = getVisitById(pageRuntime.id);

    if (!visit) {
      page.setData({
        ...createEmptyCardState(),
        loadError: "未找到对应的上门记录，可能已被删除",
        loading: false,
        title: "转发喂养报告",
      });
      return;
    }

    const report = await createVisitReport(pageRuntime.id);

    if (!isActiveRequest(page, requestId)) {
      return;
    }

    applyVisitReportShared(pageRuntime.id, report.shareCode);
    const path = `/pages/report/index?code=${encodeURIComponent(report.shareCode)}`;
    const cleanPhotos = visit.photoUrls.filter(Boolean).slice(0, 3);
    const photoUrls =
      cleanPhotos.length > 0
        ? cleanPhotos
        : visit.photoUrl
          ? [visit.photoUrl]
          : [];
    const doneCount = visit.checklist.filter((item) => item.done).length;
    pageRuntime.sharePayload = {
      imageUrl: photoUrls[0] ?? "",
      path,
      title: `${visit.pet} 的上门喂养报告 · ${formatCnDate(visit.date)}`,
    };
    page.setData({
      ...createEmptyCardState(),
      checklistLines: visit.checklist.map(
        (item) => `${item.done ? "✓" : "○"} ${item.text}`,
      ),
      ctaLabel: `发送给 ${visit.owner} 的微信聊天`,
      description: visit.note || "",
      headline:
        visit.checklist.length > 0
          ? `${visit.pet} 状态良好（已完成 ${String(doneCount)}/${String(visit.checklist.length)} 项）`
          : `${visit.pet} 今日上门照护反馈`,
      kicker: `今日上门反馈 · ${formatCnDate(visit.date)} ${visit.start}`,
      loadError: "",
      loading: false,
      photoUrls,
      previewPath: path,
      title: "转发喂养报告",
    });
  } catch (error) {
    if (isActiveRequest(page, requestId)) {
      page.setData({
        ...createEmptyCardState(),
        loadError: getErrorMessage(error, "生成喂养报告失败，请重试"),
        loading: false,
        title: "转发喂养报告",
      });
    }
  }
};

const initialShareData: SharePageData = {
  ...createModalPageData(),
  ...createEmptyCardState(),
  title: "转发到微信",
};

Page({
  data: initialShareData,

  onClose() {
    tapFeedback();
    navigateBackModal(1);
  },

  onErrorAction() {
    tapFeedback();

    if (this.data.isFatalError) {
      navigateBackModal(1);
    } else {
      void loadShare(this);
    }
  },

  onLoad(options) {
    const pageRuntime = runtime.get(this);
    pageRuntime.kind = parseShareKind(options.kind);
    pageRuntime.id = safeDecodeParam(options.id);
    pageRuntime.billKind = parseBillKind(options.billKind);
    pageRuntime.shell?.unbind();
    pageRuntime.shell = bindModalShell(this);
    void loadShare(this);
  },

  onPreview() {
    const path = this.data.previewPath.trim();

    if (path) {
      tapFeedback();
      void wx.navigateTo({ url: path });
    }
  },

  onPreviewPhoto(event: PhotoTapEvent) {
    const current = event.currentTarget.dataset.url;

    if (current && this.data.photoUrls.length > 0) {
      void wx.previewImage({ current, urls: this.data.photoUrls });
    }
  },

  onReady() {
    runtime.peek(this)?.shell?.sync();
  },

  onShareAppMessage() {
    const sharePayload = runtime.peek(this)?.sharePayload ?? null;

    if (!this.data.loading && !this.data.loadError && sharePayload) {
      return {
        ...(sharePayload.imageUrl ? { imageUrl: sharePayload.imageUrl } : {}),
        path: sharePayload.path,
        title: sharePayload.title,
      };
    }

    return FALLBACK_SHARE;
  },

  onShow() {
    runtime.peek(this)?.shell?.onShow();
  },

  onUnload() {
    const pageRuntime = runtime.peek(this);

    if (pageRuntime) {
      pageRuntime.requestId += 1;
      pageRuntime.shell?.unbind();
      runtime.delete(this);
    }
  },
});
