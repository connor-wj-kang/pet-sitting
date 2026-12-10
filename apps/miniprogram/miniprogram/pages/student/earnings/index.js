import { request } from "../../../utils/api.js";
import {
  money,
  relativeTime,
  STATUS_META,
  tapFeedback,
} from "../../../utils/format.js";

const WITHDRAWAL_STATUS_META = {
  PAID: { cls: "status-secondary", text: "已到账零钱" },
  PENDING: { cls: "status-accent", text: "打款处理中" },
  REJECTED: { cls: "status-neutral", text: "已退回余额" },
};

Page({
  contactFinance() {
    wx.showModal({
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

  goTasks() {
    wx.reLaunch({ url: "/pages/student/tasks/index" });
  },

  async loadEarnings() {
    try {
      const earnings = await request("/v1/student/earnings");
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

      const withdrawals = (earnings.withdrawals || []).map((item) => {
        const st = WITHDRAWAL_STATUS_META[item.status] || {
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

      const records = (earnings.records || []).map((item) => ({
        ...item,
        amountText: money(item.amountFen),
        feeText: money(item.feeFen),
        statusText: (STATUS_META[item.status] || { text: item.status }).text,
        studentText: money(item.studentFen),
      }));

      this.setData({
        availableFen,
        availableText: money(availableFen),
        canWithdraw,
        completedOrders: earnings.completedOrders,
        coolingText: money(earnings.coolingFen),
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
      this.setData({ loading: false });
      wx.showToast({ icon: "none", title: error.message });
    }
  },

  onPullDownRefresh() {
    this.loadEarnings().finally(() => wx.stopPullDownRefresh());
  },

  onShow() {
    this.loadEarnings();
  },

  requestWithdraw() {
    if (this.data.submitting) {
      return;
    }
    if (!this.data.canWithdraw) {
      wx.showToast({
        icon: "none",
        title: this.data.withdrawHint || "暂不满足提现条件",
      });
      return;
    }
    tapFeedback();
    wx.showModal({
      confirmColor: "#4E8A6E",
      confirmText: "确认提现",
      content: `确认提现可提余额 ¥${this.data.availableText}？免手续费，预计 T+1 工作日打款至你绑定的微信零钱账户。`,
      success: async (res) => {
        if (!res.confirm) {
          return;
        }
        this.setData({ submitting: true });
        try {
          await request("/v1/student/withdrawals", {
            data: {},
            method: "POST",
          });
          wx.showToast({
            icon: "none",
            title: "提现申请已提交，预计 T+1 到账",
          });
          await this.loadEarnings();
        } catch (error) {
          wx.showToast({ icon: "none", title: error.message });
        } finally {
          this.setData({ submitting: false });
        }
      },
      title: "申请提现到微信零钱",
    });
  },
});
