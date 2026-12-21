import type { AppInstance } from "../../../miniprogram/utils/api.js";
import type {
  SkylineShellBinding,
  SkylineShellState,
} from "../../../miniprogram/utils/skyline.js";

import {
  bindSkylineShell,
  createSkylineShellDefaults,
} from "../../../miniprogram/utils/skyline.js";
import { requestSubscribe } from "../../../miniprogram/utils/subscribe.js";
import {
  openPrivacyContract,
  openPrivacyManagement,
} from "../../../miniprogram/utils/wx-compat.js";
import { tapFeedback } from "../../utils/format.js";

type GuideAction = {
  action: GuideActionKey;
  label: string;
  primary?: boolean;
};

type GuideActionKey =
  | "identity"
  | "owner_address"
  | "owner_orders"
  | "owner_pet"
  | "owner_publish"
  | "privacy_contract"
  | "privacy_settings"
  | "service_agreement"
  | "sitter_earnings"
  | "sitter_hall"
  | "sitter_verify"
  | "subscribe"
  | "user_agreement";

type GuideFaq = {
  answer: string;
  question: string;
};

type GuidePageCustom = {
  onGuideAction: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { action?: string }
    >,
  ) => void;
  toggleFaq: (
    event: WechatMiniprogram.TouchEvent<
      Record<string, never>,
      Record<string, never>,
      { index?: number | string }
    >,
  ) => void;
};

type GuidePageData = {
  fallbackUrl: string;
  faqs: GuideFaq[];
  heroBadge: string;
  heroDesc: string;
  heroTitle: string;
  isSitter: boolean;
  openFaqIndex: number;
  pageTitle: string;
  quickLinks: GuideAction[];
  role: GuideRole;
  skyline: SkylineShellState;
  steps: GuideStep[];
};

type GuidePoint = {
  desc: string;
  title: string;
};

type GuideRole = "owner" | "student";

type GuideStep = {
  actions: GuideAction[];
  badge: string;
  points: GuidePoint[];
  stepNo: string;
  title: string;
};

const OWNER_QUICK_LINKS: GuideAction[] = [
  { action: "owner_address", label: "设置服务地址", primary: true },
  { action: "privacy_settings", label: "服务与定位授权" },
  { action: "subscribe", label: "开启消息提醒" },
  { action: "owner_publish", label: "直接发布预约" },
];

const SITTER_QUICK_LINKS: GuideAction[] = [
  { action: "identity", label: "完成 18+ 实名", primary: true },
  { action: "sitter_hall", label: "设置接单定位" },
  { action: "privacy_settings", label: "定位与相册授权" },
  { action: "subscribe", label: "开启派单提醒" },
];

const OWNER_STEPS: GuideStep[] = [
  {
    actions: [
      { action: "owner_address", label: "前往设置服务地址 ›", primary: true },
    ],
    badge: "第 1 步 · 定位设置",
    points: [
      {
        desc: "进入底部「我的」→「地址管理」→ 点「去设置 / 修改地址」，在地图上选点或点「使用当前手机定位」获取坐标。",
        title: "怎么设置服务位置",
      },
      {
        desc: "填写所在小区与详细门牌。匹配宠护师阶段仅按坐标算距离（先查 5km 内，不足自动扩至 10km），门牌仅在付款确认后向中选宠护师短期开放。",
        title: "门牌隐私怎么保护",
      },
    ],
    stepNo: "01",
    title: "先设服务地址，按距离匹配附近宠护师",
  },
  {
    actions: [
      { action: "identity", label: "去实名认证" },
      { action: "subscribe", label: "授权消息提醒" },
      { action: "privacy_settings", label: "定位与隐私授权 ›" },
    ],
    badge: "第 2 步 · 服务授权",
    points: [
      {
        desc: "在「我的 → 实名认证」完成 18+ 实名核验，保障入户安全，发布预约前需完成一次。",
        title: "18+ 实名认证",
      },
      {
        desc: "在「我的 → 订阅消息授权」勾选订单状态与消息提醒，宠护师报价、到门签到、上传照片时微信会第一时间通知你。",
        title: "微信订阅消息授权",
      },
      {
        desc: "若定位选点或上传宠物照片时曾误点拒绝，进入「我的 → 隐私与授权管理 → 管理定位、相册等系统授权」重新打开即可。",
        title: "定位 / 相册 / 隐私授权在哪改",
      },
    ],
    stepNo: "02",
    title: "服务授权与实名核验在哪里操作",
  },
  {
    actions: [
      { action: "owner_pet", label: "添加毛孩子名片" },
      { action: "owner_publish", label: "去预约下单 ›", primary: true },
    ],
    badge: "第 3 步 · 建卡下单",
    points: [
      {
        desc: "在「我的 → 我的毛孩子」添加猫猫或狗狗名片，标好品种、性格标签和喂养/遛狗叮嘱，下单时一键勾选。",
        title: "先建毛孩子名片",
      },
      {
        desc: "在「首页」选「上门喂养」或「上门遛狗」，可以先看附近 5 位宠护师评分评价后选人直约，也可以直接发布一口价或保密竞价预约（支持连续多日照护）。",
        title: "两种预约下单方式",
      },
      {
        desc: "确认宠护师后使用微信支付，费用进入平台托管账户，费用明细含基础费与安心保障费，公开透明无隐藏扣费。",
        title: "微信资金托管支付",
      },
    ],
    stepNo: "03",
    title: "建毛孩子名片，一键发起上门预约",
  },
  {
    actions: [{ action: "owner_orders", label: "查看我的订单 ›" }],
    badge: "第 4 步 · 验收保障",
    points: [
      {
        desc: "宠护师上门后会按「到门 GPS 签到 → 照护清单与过程实拍 → 离场关门反锁确认」三步打卡，你在「首页」和「订单详情」可实时查看。",
        title: "全程三步打卡留痕",
      },
      {
        desc: "确认毛孩子状态与现场照片没问题后点击「确认验收」；如遇异常可立即点「上报异常并冻结结算」，平台客服会第一时间介入处理。",
        title: "满意再验收，异常可冻结",
      },
    ],
    stepNo: "04",
    title: "查收现场凭证，确认验收更安心",
  },
];

const SITTER_STEPS: GuideStep[] = [
  {
    actions: [
      { action: "identity", label: "去完成 18+ 实名 ›", primary: true },
      { action: "sitter_verify", label: "点亮高校徽章" },
    ],
    badge: "第 1 步 · 实名与徽章",
    points: [
      {
        desc: "同小区邻居、宝妈、专业宠护师与高校同学均可 0 押金加入并免费使用工作台工具；参与平台报价接单或微信零钱提现前，进入「我的 → 18+ 实名核验」完成一次实名认证即可。",
        title: "18+ 实名核验（平台接单与提现必做）",
      },
      {
        desc: "在校大学生可在「我的 → 高校学籍徽章」选填学信网在线验证码，点亮校友背书徽章；社区邻居/宝妈无需填写。",
        title: "高校学籍徽章（在校生选填加分）",
      },
    ],
    stepNo: "01",
    title: "完成实名认证，提升宠主信任度",
  },
  {
    actions: [
      { action: "sitter_hall", label: "去大厅设接单定位 ›", primary: true },
      { action: "subscribe", label: "开启派单提醒" },
      { action: "privacy_settings", label: "定位与相机授权" },
    ],
    badge: "第 2 步 · 定位与授权",
    points: [
      {
        desc: "打开底部「大厅」会自动请求当前位置以匹配周边订单；在「我的 → 接单偏好与服务范围」可自由调整 1–20km 服务半径与可接品类。",
        title: "怎么设置接单位置与范围",
      },
      {
        desc: "在「我的 → 订阅消息授权」勾选提醒，中选通知、宠主留言、审核结果与打款确认都会实时推送。",
        title: "开启微信订阅消息",
      },
      {
        desc: "上门打卡需要 GPS 定位与现场拍照权限；如之前误拒绝授权，在「我的 → 隐私与授权管理 → 管理定位、相册等系统授权」重新开启即可。",
        title: "定位 / 相机权限在哪重新开",
      },
    ],
    stepNo: "02",
    title: "设置接单位置，开齐定位与消息授权",
  },
  {
    actions: [{ action: "sitter_hall", label: "去大厅看附近需求 ›" }],
    badge: "第 3 步 · 报价与打卡",
    points: [
      {
        desc: "在「大厅」查看附近喂养/遛狗需求，成交前仅展示小区和距离；填写合理报价与自我介绍等待宠主选定，或确认熟客直约。",
        title: "透明报价，选定后见门牌",
      },
      {
        desc: "宠主付款后进入「工作台 → 平台接单记录」，上门严格完成「① 到门 GPS 签到 + 现拍门口照 → ② 勾选照护清单与过程实拍（满最低停留时长）→ ③ 离场关门反锁确认照」。",
        title: "上门三步履约打卡",
      },
      {
        desc: "多日连续预约单按天逐日打卡，全部天数完成打卡后统一提交宠主验收。",
        title: "多日订单按天履约",
      },
    ],
    stepNo: "03",
    title: "大厅接单，规范完成上门三步打卡",
  },
  {
    actions: [{ action: "sitter_earnings", label: "查看我的收益 ›" }],
    badge: "第 4 步 · 结算提现",
    points: [
      {
        desc: "宠主确认验收（或完工满 24 小时无争议自动确认）后进入冷静期，满期即可结算到「可提现余额」。早鸟宠护师享前 10 单平台免抽佣。",
        title: "自动结算与早鸟免佣",
      },
      {
        desc: "在底部「收益」发起提现申请，审核通过后点击提现单上的「确认收款」，通过微信商家转账直接秒入本人微信零钱。",
        title: "一键确认收款秒到零钱",
      },
    ],
    stepNo: "04",
    title: "验收自动结算，一键收款进微信零钱",
  },
];

const OWNER_FAQS: GuideFaq[] = [
  {
    answer:
      "在「我的 → 隐私与授权管理 → 管理定位、相册等系统授权」中，将「位置信息」开关打开，再回到「我的 → 地址管理」重新选点即可。",
    question: "点地图选址或当前定位没反应怎么办？",
  },
  {
    answer:
      "不会。竞价和匹配阶段宠护师只能看到大概小区与距离；只有你选定宠护师并完成支付后，详细门牌才会向中选宠护师短期展示，且全程留痕。",
    question: "填了详细门牌，陌生人能看到吗？",
  },
  {
    answer:
      "多日预约会锁定同一位宠护师按天上门，每天都有独立的到门签到、照护清单与离场关门凭证，全部天数完工后统一确认验收。",
    question: "连续多日上门喂宠是怎么打卡和结算的？",
  },
  {
    answer:
      "在服务开始前可直接在订单页取消或申请退款；服务中若发现异常，点击「上报异常并冻结结算」，平台会立即冻结托管资金并由人工客服协助处理。",
    question: "临时行程有变或服务出现异常怎么办？",
  },
];

const SITTER_FAQS: GuideFaq[] = [
  {
    answer:
      "完全可以且永久 0 抽成！在底部「工作台」直接使用「上门服务报告卡」生成带时间/定位水印的精装长图，或用「公开名片 & 价目海报」上传 30 秒自我介绍视频并导出小红书海报，客户免登录即可预览。",
    question: "在小红书或闲鱼接的私单，也能用这里的报告卡和名片海报吗？",
  },
  {
    answer:
      "浏览「大厅」无需先实名，点击抢单/报价时才需要完成 18+ 实名核验；同时建议在「我的 → 接单偏好与服务范围」开启喂养与遛狗并按需调整 1–20km 半径。",
    question: "为什么大厅看不到附近订单或不能报价？",
  },
  {
    answer:
      "到门签到和离场打卡都会校验手机 GPS 与现场实拍。如果误拒了定位或相机权限，前往「我的 → 隐私与授权管理 → 管理定位、相册等系统授权」重新开启即可。",
    question: "上门打卡提示无法获取定位或拍照失败怎么办？",
  },
  {
    answer:
      "在「收益」提交提现且运营审核通过后，提现记录会出现「确认收款」按钮，点击后在微信原生收款页确认即可实时入账零钱；超过 24 小时未领会自动退回可提现余额，不会丢钱。",
    question: "提现审核通过后怎么收款？超时没领会丢吗？",
  },
  {
    answer:
      "如遇门锁打不开、宠物应激或疑似生病，请第一时间停止高风险操作，通过订单「站内沟通」联系宠主留痕，并点击「上报异常」联系平台客服协助处理。",
    question: "上门时遇到门锁异常或宠物突发状况怎么办？",
  },
];

const isGuideActionKey = (value: unknown): value is GuideActionKey =>
  value === "identity" ||
  value === "owner_address" ||
  value === "owner_orders" ||
  value === "owner_pet" ||
  value === "owner_publish" ||
  value === "privacy_contract" ||
  value === "privacy_settings" ||
  value === "service_agreement" ||
  value === "sitter_earnings" ||
  value === "sitter_hall" ||
  value === "sitter_verify" ||
  value === "subscribe" ||
  value === "user_agreement";

const resolveRole = (rawRole?: string): GuideRole => {
  if (rawRole === "student") {
    return "student";
  }

  if (rawRole === "owner") {
    return "owner";
  }

  return getApp<AppInstance>().globalData.profile?.primaryRole === "SITTER"
    ? "student"
    : "owner";
};

const skylineBindings = new WeakMap<object, SkylineShellBinding>();

Page<GuidePageData, GuidePageCustom>({
  data: {
    fallbackUrl: "/pages/owner/me/index",
    faqs: OWNER_FAQS,
    heroBadge: "宠物主使用指南",
    heroDesc:
      "从设置地址、开启服务授权到预约下单与现场验收，每一步都可以直接点按钮跳转操作。",
    heroTitle: "4 步轻松上手上门喂宠",
    isSitter: false,
    openFaqIndex: 0,
    pageTitle: "使用教程",
    quickLinks: OWNER_QUICK_LINKS,
    role: "owner",
    skyline: createSkylineShellDefaults(),
    steps: OWNER_STEPS,
  },

  onGuideAction(event) {
    const action = event.currentTarget.dataset.action;

    if (!isGuideActionKey(action)) {
      return;
    }

    tapFeedback();

    switch (action) {
      case "identity": {
        void wx.navigateTo({ url: "/pages/identity/index" });
        return;
      }

      case "owner_address": {
        void wx.reLaunch({ url: "/pages/owner/me/index?openAddress=1" });
        return;
      }

      case "owner_orders": {
        void wx.reLaunch({ url: "/pages/owner/orders/index" });
        return;
      }

      case "owner_pet": {
        void wx.navigateTo({ url: "/pages/owner/pet-edit/index" });
        return;
      }

      case "owner_publish": {
        void wx.navigateTo({ url: "/pages/owner/publish/index" });
        return;
      }

      case "privacy_contract": {
        openPrivacyContract();
        return;
      }

      case "privacy_settings": {
        openPrivacyManagement();
        return;
      }

      case "service_agreement": {
        void wx.navigateTo({
          url: `/pages/agreement/index?role=${this.data.isSitter ? "sitter" : "owner"}`,
        });
        return;
      }

      case "sitter_earnings": {
        void wx.reLaunch({ url: "/pages/student/earnings/index" });
        return;
      }

      case "sitter_hall": {
        void wx.reLaunch({ url: "/pages/student/hall/index" });
        return;
      }

      case "sitter_verify": {
        void wx.reLaunch({ url: "/pages/student/verify/index" });
        return;
      }

      case "subscribe": {
        void requestSubscribe([
          "ORDER_STATUS",
          "UNREAD_MESSAGE",
          "AUDIT_RESULT",
        ]).then((res) => {
          if (res.acceptedCount > 0) {
            void wx.showToast({
              icon: "success",
              title: `已开启 ${String(res.acceptedCount)} 项提醒`,
            });
            return;
          }

          void wx.showToast({
            icon: "none",
            title: res.failed
              ? "当前环境暂不支持订阅消息"
              : "未开启提醒，可随时再授权",
          });
        });
        return;
      }

      case "user_agreement": {
        void wx.navigateTo({
          url: `/pages/user-agreement/index?role=${this.data.isSitter ? "sitter" : "owner"}`,
        });
      }
    }
  },

  onLoad(options: Record<string, string | undefined>) {
    skylineBindings.get(this)?.();
    skylineBindings.set(this, bindSkylineShell(this));
    const role = resolveRole(options.role);
    const isSitter = role === "student";

    this.setData({
      fallbackUrl: isSitter
        ? "/pages/student/verify/index"
        : "/pages/owner/me/index",
      faqs: isSitter ? SITTER_FAQS : OWNER_FAQS,
      heroBadge: isSitter ? "宠护师接单指南" : "宠物主使用指南",
      heroDesc: isSitter
        ? "从 18+ 实名核验、接单定位与权限开启，到上门三步打卡与微信零钱提现，一站看懂。"
        : "从设置服务地址、开启实名与消息/定位授权，到预约下单与现场验收，一步步带你完成。",
      heroTitle: isSitter ? "4 步开启邻里上门照护" : "4 步轻松上手上门喂宠",
      isSitter,
      openFaqIndex: 0,
      pageTitle: isSitter ? "宠护师接单教程" : "宠物主使用教程",
      quickLinks: isSitter ? SITTER_QUICK_LINKS : OWNER_QUICK_LINKS,
      role,
      steps: isSitter ? SITTER_STEPS : OWNER_STEPS,
    });
  },

  onUnload() {
    skylineBindings.get(this)?.();
    skylineBindings.delete(this);
  },

  toggleFaq(event) {
    tapFeedback();
    const index = Number(event.currentTarget.dataset.index);

    if (!Number.isFinite(index)) {
      return;
    }

    this.setData({
      openFaqIndex: this.data.openFaqIndex === index ? -1 : index,
    });
  },
});
