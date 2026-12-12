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
import { requestSubscribe } from "../../../utils/subscribe.js";

type DecoratedEarningRecord = EarningRecordInput & {
  amountText: string;
  feeText: string;
  statusText: string;
  studentText: string;
};

type DecoratedWithdrawal = WithdrawalInput & {
  amountText: string;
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
  contactFinance: () => void;
  executeWithdraw: () => Promise<void>;
  goTasks: () => void;
  loadEarnings: () => Promise<void>;
  requestWithdraw: () => void;
  retry: () => void;
};

type EarningsPageData = {
  availableFen: number;
  availableText: string;
  canWithdraw: boolean;
  completedOrders: number;
  coolingText: string;
  error: string;
  loading: boolean;
  pendingText: string;
  policy: EarningsPolicyView;
  records: DecoratedEarningRecord[];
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

type WithdrawalInput = {
  amountFen?: number;
  createdAt?: number | string;
  id?: string;
  netAmountFen?: number;
  note?: string;
  settlementIds?: string[];
  status: string;
};

const WITHDRAWAL_STATUS_META: Record<string, { cls: string; text: string }> = {
  PAID: { cls: "status-secondary", text: "已到账零钱" },
  PENDING: { cls: "status-accent", text: "打款处理中" },
  REJECTED: { cls: "status-neutral", text: "已退回余额" },
};

const isEarningRecordInput = (value: unknown): value is EarningRecordInput =>
  isRecord(value) && typeof value.status === "string";

const isWithdrawalInput = (value: unknown): value is WithdrawalInput =>
  isRecord(value) && typeof value.status === "string";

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
  contactFinance() {
    void wx.showModal({
      confirmColor: "#437D62",
      content:
        "验收后经 24 小时冷静期无争议自动解冻，满 ¥50 即可申请免费提现（每周限 2 次，T+1 工作日到账微信零钱）；每周二 10:00 也会统一处理已达门槛的打款。如有疑问可联系客服核对订单号。",
      showCancel: false,
      title: "提现与对账说明",
    });
  },

  data: {
    availableFen: 0,
    availableText: "0",
    canWithdraw: false,
    completedOrders: 0,
    coolingText: "0",
    error: "",
    loading: true,
    pendingText: "0",
    policy: {
      arrivalText: "T+1 工作日到账微信零钱（0 手续费）",
      coolingHours: 24,
      maxDailyText: "5000",
      minAmountFen: 5000,
      minAmountText: "50",
      scheduleText:
        "验收后 24 小时冷静期自动解冻 · 每周二统一批结，满 ¥50 也可随时申请提现（每周限 2 次）",
      weeklyFreeLimit: 2,
      weeklyLeft: 2,
      weeklyUsed: 0,
    },
    records: [],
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
        title: "提现申请已提交，预计 T+1 到账",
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
      const minAmountFen = Number(rawPolicy.minAmountFen || 5000);
      const maxDailyFen = Number(rawPolicy.maxDailyFen || 500000);
      const weeklyFreeLimit = Number(rawPolicy.weeklyFreeLimit || 2);
      const weeklyUsed = Number(rawPolicy.weeklyUsed || 0);
      const weeklyLeft = Math.max(0, weeklyFreeLimit - weeklyUsed);
      const availableFen = Number(earnings.availableFen || 0);
      const coolingHours = Number(
        rawPolicy.coolingHours !== undefined ? rawPolicy.coolingHours : 24,
      );

      let canWithdraw = false;
      let withdrawHint = "";

      if (weeklyLeft <= 0) {
        withdrawHint = `本周 ${weeklyFreeLimit} 次免费提现额度已用完，下周恢复`;
      } else if (availableFen < minAmountFen) {
        withdrawHint = `满 ¥${money(minAmountFen)} 可申请提现（当前可提 ¥${money(availableFen)}）`;
      } else {
        canWithdraw = true;
        withdrawHint = `本次可全额提现 ¥${money(availableFen)} · 预计 T+1 工作日到账微信零钱`;
      }

      const withdrawals: DecoratedWithdrawal[] = (
        earnings.withdrawals || []
      ).map((item) => {
        const st = WITHDRAWAL_STATUS_META[item.status] ?? {
          cls: "status-neutral",
          text: item.status,
        };

        return {
          ...item,
          amountText: money(item.netAmountFen || item.amountFen),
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
            rawPolicy.arrivalText || "T+1 工作日到账微信零钱（0 手续费）",
          coolingHours,
          maxDailyText: money(maxDailyFen),
          minAmountFen,
          minAmountText: money(minAmountFen),
          scheduleText:
            rawPolicy.scheduleText ||
            "验收后 24 小时冷静期自动解冻 · 每周二统一批结，满 ¥50 也可随时申请提现（每周限 2 次）",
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

  onPullDownRefresh() {
    void this.loadEarnings().finally(() => {
      void wx.stopPullDownRefresh();
    });
  },

  onShow() {
    void this.loadEarnings();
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
        confirmColor: "#437D62",
        confirmText: "确认提现",
        content: `确认提现可提余额 ¥${availableText}？免手续费，预计 T+1 工作日打款至你绑定的微信零钱账户。`,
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
});
