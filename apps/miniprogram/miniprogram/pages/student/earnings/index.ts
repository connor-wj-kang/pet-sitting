import type {
  SkylineShellBinding,
  SkylineShellState,
} from "../../../utils/skyline.js";

import {
  createApiError,
  getErrorMessage,
  isRecord,
  request,
  requestData,
} from "../../../utils/api.js";
import {
  money,
  relativeTime,
  STATUS_META,
  tapFeedback,
} from "../../../utils/format.js";
import {
  bindSkylineShell,
  createSkylineShellDefaults,
} from "../../../utils/skyline.js";
import { requestSubscribe } from "../../../utils/subscribe.js";
import {
  getModalConfirmColor,
  requestMerchantTransfer,
} from "../../../utils/wx-compat.js";

type DecoratedEarningRecord = EarningRecordInput & {
  amountText: string;
  feeText: string;
  statusText: string;
  studentText: string;
};

type DecoratedWithdrawal = WithdrawalInput & {
  amountText: string;
  canClaim: boolean;
  canSync: boolean;
  failReason: string;
  orderCount: number;
  statusClass: string;
  statusText: string;
  timeText: string;
};

type EarningRecordInput = {
  amountFen?: number;
  createdAt?: number | string;
  feeFen?: number;
  id?: string;
  orderId?: string;
  petName?: string;
  serviceDateText?: string;
  status: string;
  studentFen?: number;
};

type EarningsPageCustom = {
  confirmReceipt: (event: WechatMiniprogram.BaseEvent) => Promise<void>;
  contactFinance: () => void;
  executeWithdraw: () => Promise<void>;
  goTasks: () => void;
  loadEarnings: () => Promise<void>;
  onRefresh: () => Promise<void>;
  requestWithdraw: () => void;
  retry: () => void;
  syncWithdrawalStatus: (event: WechatMiniprogram.BaseEvent) => Promise<void>;
};

type EarningsPageData = {
  availableFen: number;
  availableText: string;
  busyWithdrawalId: string;
  canWithdraw: boolean;
  completedOrders: number;
  coolingText: string;
  error: string;
  loading: boolean;
  pendingText: string;
  policy: EarningsPolicyView;
  records: DecoratedEarningRecord[];
  refreshing: boolean;
  skyline: SkylineShellState;
  submitting: boolean;
  totalText: string;
  withdrawals: DecoratedWithdrawal[];
  withdrawHint: string;
  withdrawingText: string;
  withdrawnText: string;
};

type EarningsPolicyInput = {
  arrivalText?: string;
  coolingHours?: number;
  maxDailyFen?: number;
  minAmountFen?: number;
  scheduleText?: string;
  weeklyFreeLimit?: number;
  weeklyUsed?: number;
};

type EarningsPolicyView = {
  arrivalText: string;
  coolingHours: number;
  maxDailyText: string;
  minAmountFen: number;
  minAmountText: string;
  scheduleText: string;
  weeklyFreeLimit: number;
  weeklyLeft: number;
  weeklyUsed: number;
};

type EarningsResponse = {
  availableFen?: number;
  completedOrders?: number;
  coolingFen?: number;
  pendingFen?: number;
  policy?: EarningsPolicyInput;
  records?: EarningRecordInput[];
  totalFen?: number;
  withdrawals?: WithdrawalInput[];
  withdrawingFen?: number;
  withdrawnFen?: number;
};

type WithdrawalClaimParams = {
  appId: string;
  mchId: string;
  packageInfo: string;
};

type WithdrawalInput = {
  amountFen?: number;
  channelOrderId?: string;
  claimParams?: WithdrawalClaimParams;
  createdAt?: number | string;
  id?: string;
  netAmountFen?: number;
  note?: string;
  outBillNo?: string;
  settlementIds?: string[];
  status: string;
  transferFailReason?: string;
  transferState?: string;
};

const WITHDRAWAL_STATUS_META: Record<string, { cls: string; text: string }> = {
  CANCELLED: { cls: "status-neutral", text: "已撤销退回" },
  FAILED: { cls: "status-danger", text: "打款失败已退回" },
  PAID: { cls: "status-secondary", text: "已到账零钱" },
  PENDING: { cls: "status-accent", text: "待平台审核" },
  PROCESSING: { cls: "status-accent", text: "转账处理中" },
  REJECTED: { cls: "status-neutral", text: "已驳回退回" },
  WAIT_USER_CONFIRM: { cls: "status-primary", text: "待确认收款" },
};

const skylineBindings = new WeakMap<object, SkylineShellBinding>();

const isWithdrawalClaimParams = (
  value: unknown,
): value is WithdrawalClaimParams =>
  isRecord(value) &&
  typeof value.appId === "string" &&
  typeof value.mchId === "string" &&
  typeof value.packageInfo === "string";

const isEarningRecordInput = (value: unknown): value is EarningRecordInput =>
  isRecord(value) && typeof value.status === "string";

const isWithdrawalInput = (value: unknown): value is WithdrawalInput =>
  isRecord(value) &&
  typeof value.status === "string" &&
  (value.claimParams === undefined ||
    isWithdrawalClaimParams(value.claimParams));

const parseWithdrawalInput = (value: unknown): WithdrawalInput => {
  if (!isWithdrawalInput(value)) {
    throw createApiError("提现状态数据格式不正确");
  }

  return value;
};

const isEarningsResponse = (value: unknown): value is EarningsResponse =>
  isRecord(value) &&
  (value.records === undefined ||
    (Array.isArray(value.records) &&
      value.records.every(isEarningRecordInput))) &&
  (value.withdrawals === undefined ||
    (Array.isArray(value.withdrawals) &&
      value.withdrawals.every(isWithdrawalInput)));

const parseEarningsResponse = (value: unknown): EarningsResponse => {
  if (!isEarningsResponse(value)) {
    throw createApiError("收益数据格式不正确");
  }

  return value;
};

Page<EarningsPageData, EarningsPageCustom>({
  async confirmReceipt(event) {
    const rawId: unknown = event.currentTarget.dataset.id;
    const withdrawalId = typeof rawId === "string" ? rawId.trim() : "";

    if (!withdrawalId || this.data.busyWithdrawalId) {
      return;
    }

    const target = this.data.withdrawals.find(
      (item) => item.id === withdrawalId,
    );

    if (!target?.claimParams) {
      void wx.showToast({
        icon: "none",
        title: "收款凭证已失效，请刷新提现状态",
      });
      await this.loadEarnings();
      return;
    }

    tapFeedback();
    this.setData({ busyWithdrawalId: withdrawalId });

    try {
      const claimResult = await requestMerchantTransfer(target.claimParams);

      if (!claimResult.ok) {
        void wx.showToast({ icon: "none", title: claimResult.message });
        await this.loadEarnings();
        return;
      }

      let syncedStatus = "";

      try {
        const synced = await requestData(
          `/v1/student/withdrawals/${encodeURIComponent(withdrawalId)}/sync`,
          parseWithdrawalInput,
          {
            data: {},
            method: "POST",
          },
        );
        syncedStatus = synced.status;
      } catch {
        // WHY: Even if immediate sync fails due to transient network error, WeChat webhook and background reconciliation will finalize payout.
      }

      await this.loadEarnings();
      void wx.showToast({
        icon: syncedStatus === "PAID" ? "success" : "none",
        title:
          syncedStatus === "PAID"
            ? "已到账微信零钱"
            : "已确认收款，微信处理中，稍后自动更新",
      });
    } finally {
      this.setData({ busyWithdrawalId: "" });
    }
  },

  contactFinance() {
    const { coolingHours, maxDailyText, minAmountText, weeklyFreeLimit } =
      this.data.policy;
    void wx.showModal({
      confirmColor: getModalConfirmColor("sage"),
      content: `1. 起提与限额：无平台额外门槛，遵循微信商家转账最低 ¥${minAmountText} 起提，单日上限 ¥${maxDailyText}，0 手续费。\n2. 结算条件：实名认证后，订单验收并过 ${String(coolingHours || 24)} 小时无争议冷静期自动转入可提现余额，每周最多申请 ${String(weeklyFreeLimit)} 次。\n3. 审核与到账：提交后预计 1 个工作日内审核并发起微信商家转账，在本页点击「确认收款」即可实时入账微信零钱。\n4. 退回保障：审核驳回、转账失败或超 24 小时未领取，资金全额自动退回可提现余额，可随时重提或联系在线客服。`,
      showCancel: false,
      title: "提现与结算规则说明",
    });
  },

  data: {
    availableFen: 0,
    availableText: "0",
    busyWithdrawalId: "",
    canWithdraw: false,
    completedOrders: 0,
    coolingText: "0",
    error: "",
    loading: true,
    pendingText: "0",
    policy: {
      arrivalText:
        "提交申请后预计 1 个工作日内审核并发起微信商家转账，在本页点击「确认收款」后实时到账微信零钱（0 手续费）",
      coolingHours: 24,
      maxDailyText: "5000",
      minAmountFen: 30,
      minAmountText: "0.30",
      scheduleText:
        "验收后 24 小时冷静期无争议自动解冻 · 无平台额外门槛，满 ¥0.30（微信零钱通道最低限额）即可申请提现，每周最多 7 次，单日上限 ¥5000，0 手续费",
      weeklyFreeLimit: 7,
      weeklyLeft: 7,
      weeklyUsed: 0,
    },
    records: [],
    refreshing: false,
    skyline: createSkylineShellDefaults(),
    submitting: false,
    totalText: "0",
    withdrawals: [],
    withdrawHint: "",
    withdrawingText: "0",
    withdrawnText: "0",
  },

  async executeWithdraw() {
    this.setData({ submitting: true });

    try {
      await request("/v1/student/withdrawals", {
        data: {},
        method: "POST",
      });
      void wx.showToast({
        icon: "none",
        title: "提现申请已提交，审核后可在当前页确认收款",
      });
      await this.loadEarnings();
    } catch (error) {
      void wx.showToast({ icon: "none", title: getErrorMessage(error) });
    } finally {
      this.setData({ submitting: false });
    }
  },

  goTasks() {
    void wx.reLaunch({ url: "/pages/student/tasks/index" });
  },

  async loadEarnings() {
    try {
      const earnings = await requestData(
        "/v1/student/earnings",
        parseEarningsResponse,
      );
      const rawPolicy = earnings.policy || {};
      const minAmountFen = Number(rawPolicy.minAmountFen || 30);
      const maxDailyFen = Number(rawPolicy.maxDailyFen || 500000);
      const weeklyFreeLimit = Number(rawPolicy.weeklyFreeLimit || 7);
      const weeklyUsed = Number(rawPolicy.weeklyUsed || 0);
      const weeklyLeft = Math.max(0, weeklyFreeLimit - weeklyUsed);
      const availableFen = Number(earnings.availableFen || 0);
      const coolingHours = Number(
        rawPolicy.coolingHours !== undefined ? rawPolicy.coolingHours : 24,
      );

      let canWithdraw = false;
      let withdrawHint = "";

      if (weeklyLeft <= 0) {
        withdrawHint = `本周 ${weeklyFreeLimit} 次免费提现额度已用完，下周自动恢复`;
      } else if (availableFen <= 0) {
        withdrawHint = `无平台凑单门槛，可提现余额满 ¥${money(minAmountFen)}（微信零钱通道最低限额）即可随时申请`;
      } else if (availableFen < minAmountFen) {
        withdrawHint = `遵循微信商家转账最低 ¥${money(minAmountFen)} 起提（当前可提 ¥${money(availableFen)}）`;
      } else {
        canWithdraw = true;
        withdrawHint = `本次可全额提现 ¥${money(availableFen)} · 0 手续费，预计 1 个工作日内审核打款`;
      }

      const withdrawals: DecoratedWithdrawal[] = (
        earnings.withdrawals || []
      ).map((item) => {
        const st = WITHDRAWAL_STATUS_META[item.status] ?? {
          cls: "status-neutral",
          text: item.status,
        };
        const canClaim =
          item.status === "WAIT_USER_CONFIRM" && item.claimParams !== undefined;
        const canSync =
          item.status === "WAIT_USER_CONFIRM" || item.status === "PROCESSING";
        const failReason = (item.transferFailReason || "").trim();

        return {
          ...item,
          amountText: money(item.netAmountFen || item.amountFen),
          canClaim,
          canSync,
          failReason,
          orderCount: (item.settlementIds || []).length,
          statusClass: st.cls,
          statusText: st.text,
          timeText: relativeTime(item.createdAt),
        };
      });

      const records: DecoratedEarningRecord[] = (earnings.records || []).map(
        (item) => ({
          ...item,
          amountText: money(item.amountFen),
          feeText: money(item.feeFen),
          statusText: (STATUS_META[item.status] ?? { text: item.status }).text,
          studentText: money(item.studentFen),
        }),
      );

      this.setData({
        availableFen,
        availableText: money(availableFen),
        canWithdraw,
        completedOrders: earnings.completedOrders ?? 0,
        coolingText: money(earnings.coolingFen),
        error: "",
        loading: false,
        pendingText: money(earnings.pendingFen),
        policy: {
          arrivalText:
            rawPolicy.arrivalText ||
            "提交申请后预计 1 个工作日内审核并发起微信商家转账，在本页点击「确认收款」后实时到账微信零钱（0 手续费）",
          coolingHours,
          maxDailyText: money(maxDailyFen),
          minAmountFen,
          minAmountText: money(minAmountFen),
          scheduleText:
            rawPolicy.scheduleText ||
            `验收后 ${String(coolingHours)} 小时冷静期无争议自动解冻 · 无平台额外门槛，满 ¥${money(minAmountFen)}（微信零钱通道最低限额）即可申请提现，每周最多 ${String(weeklyFreeLimit)} 次，单日上限 ¥${money(maxDailyFen)}，0 手续费`,
          weeklyFreeLimit,
          weeklyLeft,
          weeklyUsed,
        },
        records,
        totalText: money(earnings.totalFen),
        withdrawals,
        withdrawHint,
        withdrawingText: money(earnings.withdrawingFen),
        withdrawnText: money(earnings.withdrawnFen),
      });
    } catch (error) {
      const message = getErrorMessage(error);
      this.setData({ error: message, loading: false });
      void wx.showToast({ icon: "none", title: message });
    }
  },

  onLoad() {
    skylineBindings.get(this)?.();
    skylineBindings.set(this, bindSkylineShell(this));
  },

  async onRefresh() {
    if (this.data.refreshing) {
      return;
    }

    this.setData({ refreshing: true });

    try {
      await this.loadEarnings();
    } finally {
      this.setData({ refreshing: false });
    }
  },

  onShow() {
    void this.loadEarnings();
  },

  onUnload() {
    skylineBindings.get(this)?.();
    skylineBindings.delete(this);
  },

  requestWithdraw() {
    if (this.data.submitting) {
      return;
    }

    if (!this.data.canWithdraw) {
      void wx.showToast({
        icon: "none",
        title: this.data.withdrawHint || "暂不满足提现条件",
      });
      return;
    }

    tapFeedback();
    const availableText = this.data.availableText;

    void requestSubscribe(["AUDIT_RESULT"]).then(() => {
      wx.showModal({
        confirmColor: getModalConfirmColor("sage"),
        confirmText: "确认提现",
        content: `确认申请全额提现 ¥${availableText}（0 手续费）？预计 1 个工作日内审核并发起微信商家转账，审核通过后在本页点击「确认收款」即可实时入账微信零钱。`,
        success: (res) => {
          if (!res.confirm) {
            return;
          }

          void this.executeWithdraw();
        },
        title: "申请提现到微信零钱",
      });
    });
  },

  retry() {
    this.setData({ error: "", loading: true });
    void this.loadEarnings();
  },

  async syncWithdrawalStatus(event) {
    const rawId: unknown = event.currentTarget.dataset.id;
    const withdrawalId = typeof rawId === "string" ? rawId.trim() : "";

    if (!withdrawalId || this.data.busyWithdrawalId) {
      return;
    }

    tapFeedback();
    this.setData({ busyWithdrawalId: withdrawalId });

    try {
      const synced = await requestData(
        `/v1/student/withdrawals/${encodeURIComponent(withdrawalId)}/sync`,
        parseWithdrawalInput,
        {
          data: {},
          method: "POST",
        },
      );
      await this.loadEarnings();
      void wx.showToast({
        icon: synced.status === "PAID" ? "success" : "none",
        title: synced.status === "PAID" ? "已到账微信零钱" : "提现状态已更新",
      });
    } catch (error) {
      void wx.showToast({ icon: "none", title: getErrorMessage(error) });
    } finally {
      this.setData({ busyWithdrawalId: "" });
    }
  },
});
