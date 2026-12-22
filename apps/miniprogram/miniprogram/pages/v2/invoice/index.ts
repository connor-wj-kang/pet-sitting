import type {
  SkylineShellBinding,
  SkylineShellState,
} from "../../../utils/skyline.js";
import type { PublicInvoice, VisitStatus } from "../../../utils/v2/types.js";

import { getErrorMessage } from "../../../utils/api.js";
import {
  bindSkylineShell,
  createSkylineShellDefaults,
} from "../../../utils/skyline.js";
import { fetchPublicInvoice } from "../../../utils/v2/api.js";
import { formatCnDate, formatDateSpan } from "../../../utils/v2/calendar.js";
import {
  createModalPageRuntime,
  safeDecodeParam,
} from "../../../utils/v2/modal-route.js";
import {
  formatYuan,
  getSitterMonogram,
} from "../../../utils/v2/schedule-helpers.js";
import { tapFeedback } from "../../../utils/wx-compat.js";

type InvoicePageCustom = {
  loadInvoice: () => Promise<void>;
  onCopy: () => void;
  onRetry: () => void;
  onSitterAvatarError: () => void;
};

type InvoicePageData = {
  canGoBack: boolean;
  code: string;
  dateSpanLabel: string;
  invoice: null | PublicInvoice;
  isOffline: boolean;
  lineRows: OfflineInvoiceLineRow[];
  loadError: string;
  loading: boolean;
  noteText: string;
  rows: InvoiceVisitRow[];
  sitterAvatarError: boolean;
  sitterMonogram: string;
  skyline: SkylineShellState;
  totalYuanText: string;
  visitCountLabel: string;
};

type InvoiceRuntime = {
  requestId: number;
  unbindSkyline: null | SkylineShellBinding;
};

type InvoiceVisitRow = {
  dateLabel: string;
  durationLabel: string;
  id: string;
  rateYuanText: string;
  startTime: string;
  status: VisitStatus;
  statusLabel: string;
};

type OfflineInvoiceLineRow = {
  amountYuanText: string;
  id: string;
  metaLabel: string;
  name: string;
};

const runtime = createModalPageRuntime<InvoiceRuntime>(() => ({
  requestId: 0,
  unbindSkyline: null,
}));

const formatVisitStatusLabel = (status: VisitStatus): string =>
  status === "done" ? "已完成" : status === "live" ? "服务中" : "待上门";

Page<InvoicePageData, InvoicePageCustom>({
  data: {
    canGoBack: false,
    code: "",
    dateSpanLabel: "",
    invoice: null,
    isOffline: false,
    lineRows: [],
    loadError: "",
    loading: true,
    noteText: "",
    rows: [],
    sitterAvatarError: false,
    sitterMonogram: "宠",
    skyline: createSkylineShellDefaults(),
    totalYuanText: "0",
    visitCountLabel: "",
  },

  async loadInvoice() {
    if (!this.data.code) {
      this.setData({
        loadError: "账单链接无效，请联系宠托师重新发送",
        loading: false,
      });
      return;
    }

    const pageRuntime = runtime.get(this);
    const requestId = pageRuntime.requestId + 1;
    pageRuntime.requestId = requestId;
    this.setData({ loadError: "", loading: true });

    try {
      const invoice = await fetchPublicInvoice(this.data.code);
      const currentRuntime = runtime.peek(this);

      if (!currentRuntime || currentRuntime.requestId !== requestId) {
        return;
      }

      const isOffline = invoice.kind === "offline";
      const lineRows: OfflineInvoiceLineRow[] = isOffline
        ? (invoice.lineItems ?? []).map((item, index) => ({
            amountYuanText: formatYuan(item.amountFen),
            id: `${item.name}_${String(index)}`,
            metaLabel: `¥${formatYuan(item.unitRateFen)} × ${String(item.quantity)}`,
            name: item.name,
          }))
        : [];
      const offlineDates = isOffline
        ? [
            ...(invoice.serviceDate ? [invoice.serviceDate] : []),
            ...(invoice.endDate && invoice.endDate !== invoice.serviceDate
              ? [invoice.endDate]
              : []),
          ]
        : [];

      this.setData({
        dateSpanLabel: isOffline
          ? formatDateSpan(offlineDates)
          : formatDateSpan(invoice.items.map((item) => item.date)),
        invoice,
        isOffline,
        lineRows,
        loadError: "",
        loading: false,
        noteText: isOffline ? (invoice.note ?? "").trim() : "",
        rows: isOffline
          ? []
          : invoice.items.map((item, index) => ({
              dateLabel: formatCnDate(item.date),
              durationLabel: `${String(item.durationMinutes)}分钟`,
              id: `${item.date}_${item.start}_${String(index)}`,
              rateYuanText: formatYuan(item.rateFen),
              startTime: item.start,
              status: item.status,
              statusLabel: formatVisitStatusLabel(item.status),
            })),
        sitterAvatarError: false,
        sitterMonogram: getSitterMonogram(invoice.sitterName),
        totalYuanText: formatYuan(invoice.totalFen),
        visitCountLabel: isOffline
          ? `共 ${String(lineRows.length)} 项`
          : invoice.items.length > 1
            ? `共 ${String(invoice.items.length)} 次上门`
            : "单次上门",
      });
    } catch (error) {
      const currentRuntime = runtime.peek(this);

      if (!currentRuntime || currentRuntime.requestId !== requestId) {
        return;
      }

      this.setData({
        invoice: null,
        loadError: getErrorMessage(error, "该账单不存在或已被移除"),
        loading: false,
      });
    }
  },

  onCopy() {
    const invoice = this.data.invoice;

    if (!invoice) {
      return;
    }

    tapFeedback();
    const lines = this.data.isOffline
      ? [
          `【线下服务账单】${invoice.ownerName} · ${invoice.petNames}`,
          `宠托师：${invoice.sitterName || "宠托师"}`,
          ...(this.data.dateSpanLabel
            ? [`服务日期：${this.data.dateSpanLabel}`]
            : []),
          `服务项目：${invoice.service}（${this.data.visitCountLabel}）`,
          ...this.data.lineRows.map(
            (row) => `- ${row.name}（${row.metaLabel}）¥${row.amountYuanText}`,
          ),
          ...(this.data.noteText ? [`备注：${this.data.noteText}`] : []),
          `合计金额：¥${this.data.totalYuanText}（${invoice.paid ? "已收款" : "待收款"}）`,
        ]
      : [
          `【上门服务账单】${invoice.ownerName} · ${invoice.petNames}`,
          `宠托师：${invoice.sitterName || "宠托师"}`,
          `服务项目：${invoice.service}（${this.data.visitCountLabel}）`,
          ...this.data.rows.map(
            (row) =>
              `- ${row.dateLabel} ${row.startTime}（${row.durationLabel} · ${row.statusLabel}）¥${row.rateYuanText}`,
          ),
          `合计金额：¥${this.data.totalYuanText}（${invoice.paid ? "已收款" : "待收款"}）`,
        ];

    wx.setClipboardData({
      data: lines.join("\n"),
      success: () => {
        void wx.showToast({ icon: "success", title: "已复制账单明细" });
      },
    });
  },

  onLoad(options) {
    const pageRuntime = runtime.get(this);
    pageRuntime.unbindSkyline?.();
    pageRuntime.unbindSkyline = bindSkylineShell(this);
    this.setData({
      canGoBack: getCurrentPages().length > 1,
      code: safeDecodeParam(options.code),
    });
    void this.loadInvoice();
  },

  onRetry() {
    tapFeedback();
    void this.loadInvoice();
  },

  onShareAppMessage() {
    const invoice = this.data.invoice;

    return {
      path: `/pages/v2/invoice/index?code=${encodeURIComponent(invoice?.shareCode || this.data.code)}`,
      title: invoice
        ? `${invoice.ownerName} · ${invoice.petNames} 的${invoice.kind === "offline" ? "线下" : "上门"}服务账单 ¥${this.data.totalYuanText}`
        : "上门宠物照护服务账单",
    };
  },

  onSitterAvatarError() {
    if (!this.data.sitterAvatarError) {
      this.setData({ sitterAvatarError: true });
    }
  },

  onUnload() {
    const pageRuntime = runtime.peek(this);

    if (!pageRuntime) {
      return;
    }

    pageRuntime.requestId += 1;
    pageRuntime.unbindSkyline?.();
    runtime.delete(this);
  },
});
