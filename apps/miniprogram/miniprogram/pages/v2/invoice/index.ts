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
  formatYuan,
  getSitterMonogram,
} from "../../../utils/v2/schedule-helpers.js";
import { tapFeedback } from "../../../utils/wx-compat.js";

type InvCustom = {
  loadInv: () => Promise<void>;
  onCopy: () => void;
  onRetry: () => void;
  onSitterErr: () => void;
};

type InvData = {
  avErr: boolean;
  back: boolean;
  cnt: string;
  code: string;
  err: string;
  inv: null | PublicInvoice;
  loading: boolean;
  mono: string;
  rows: InvRow[];
  skyline: SkylineShellState;
  span: string;
  tot: string;
};

type InvRow = {
  d: string;
  dur: string;
  id: string;
  p: string;
  s: string;
  st: string;
  t: VisitStatus;
};

const skyMap = new WeakMap<object, SkylineShellBinding>();
const stLbl = (s: VisitStatus) =>
  s === "done" ? "已完成" : s === "live" ? "服务中" : "待上门";

Page<InvData, InvCustom>({
  data: {
    avErr: false,
    back: false,
    cnt: "",
    code: "",
    err: "",
    inv: null,
    loading: true,
    mono: "宠",
    rows: [],
    skyline: createSkylineShellDefaults(),
    span: "",
    tot: "0",
  },

  async loadInv() {
    if (!this.data.code) {
      this.setData({
        err: "账单链接无效，请联系宠托师重新发送",
        loading: false,
      });
      return;
    }

    this.setData({ err: "", loading: true });

    try {
      const inv = await fetchPublicInvoice(this.data.code);
      this.setData({
        avErr: false,
        cnt:
          inv.items.length > 1
            ? `共 ${String(inv.items.length)} 次上门`
            : "单次上门",
        err: "",
        inv,
        loading: false,
        mono: getSitterMonogram(inv.sitterName),
        rows: inv.items.map((x, i) => ({
          d: formatCnDate(x.date),
          dur: `${String(x.durationMinutes)}分钟`,
          id: `${x.date}_${x.start}_${String(i)}`,
          p: formatYuan(x.rateFen),
          s: x.start,
          st: stLbl(x.status),
          t: x.status,
        })),
        span: formatDateSpan(inv.items.map((x) => x.date)),
        tot: formatYuan(inv.totalFen),
      });
    } catch (error) {
      this.setData({
        err: getErrorMessage(error, "该账单不存在或已被移除"),
        inv: null,
        loading: false,
      });
    }
  },

  onCopy() {
    const inv = this.data.inv;

    if (!inv) {
      return;
    }

    tapFeedback();
    wx.setClipboardData({
      data: [
        `【上门服务账单】${inv.ownerName} · ${inv.petNames}`,
        `宠托师：${inv.sitterName || "宠托师"}`,
        `服务项目：${inv.service}（${this.data.cnt}）`,
        ...this.data.rows.map(
          (r) => `- ${r.d} ${r.s}（${r.dur} · ${r.st}）¥${r.p}`,
        ),
        `合计金额：¥${this.data.tot}（${inv.paid ? "已收款" : "待收款"}）`,
      ].join("\n"),
      success: () => {
        void wx.showToast({ icon: "success", title: "已复制账单明细" });
      },
    });
  },

  onLoad(options) {
    skyMap.get(this)?.();
    skyMap.set(this, bindSkylineShell(this));
    this.setData({
      back: getCurrentPages().length > 1,
      code: options.code ? decodeURIComponent(options.code).trim() : "",
    });
    void this.loadInv();
  },

  onRetry() {
    tapFeedback();
    void this.loadInv();
  },

  onShareAppMessage() {
    const inv = this.data.inv;

    return {
      path: `/pages/v2/invoice/index?code=${encodeURIComponent(inv?.shareCode || this.data.code)}`,
      title: inv
        ? `${inv.ownerName} · ${inv.petNames} 的上门服务账单 ¥${this.data.tot}`
        : "上门宠物照护服务账单",
    };
  },

  onSitterErr() {
    if (!this.data.avErr) {
      this.setData({ avErr: true });
    }
  },

  onUnload() {
    skyMap.get(this)?.();
    skyMap.delete(this);
  },
});
