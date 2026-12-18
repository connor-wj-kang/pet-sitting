import { ConvexError } from "convex/values";

export type SemanticBadgeVariant =
  "default" | "destructive" | "outline" | "secondary";

const dateTimeFormatter = new Intl.DateTimeFormat("zh-CN", {
  day: "2-digit",
  hour: "2-digit",
  hour12: false,
  minute: "2-digit",
  month: "2-digit",
  timeZone: "Asia/Shanghai",
  year: "numeric",
});

const dateFormatter = new Intl.DateTimeFormat("zh-CN", {
  day: "2-digit",
  month: "2-digit",
  timeZone: "Asia/Shanghai",
  year: "numeric",
});

export const formatDateTime = (timestamp: null | number): string => {
  if (timestamp === null) {
    return "—";
  }

  return dateTimeFormatter.format(new Date(timestamp));
};

export const formatDate = (timestamp: null | number): string => {
  if (timestamp === null) {
    return "—";
  }

  return dateFormatter.format(new Date(timestamp));
};

export const formatFen = (fen: number): string => {
  return `¥${(fen / 100).toFixed(2)}`;
};

export const formatBps = (bps: number): string => {
  return `${(bps / 100).toFixed(2)}%`;
};

export const getTodayStartMs = (referenceMs: number = Date.now()): number => {
  const offsetMs = 8 * 60 * 60 * 1000;
  const shanghaiDayMs = 24 * 60 * 60 * 1000;
  const shifted = referenceMs + offsetMs;
  const startShifted = Math.floor(shifted / shanghaiDayMs) * shanghaiDayMs;

  return startShifted - offsetMs;
};

export const getDefaultValidUntilDate = (
  referenceMs: number = Date.now(),
): string => {
  const nextYear = new Date(referenceMs + 365 * 24 * 60 * 60 * 1000);
  const year = nextYear.getFullYear();
  const month = String(nextYear.getMonth() + 1).padStart(2, "0");
  const day = String(nextYear.getDate()).padStart(2, "0");

  return `${String(year)}-${month}-${day}`;
};

export const getAdminErrorMessage = (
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

const STATUS_LABELS: Record<string, string> = {
  ACTIVE: "正常",
  AMAP: "高德 POI",
  APPROVED: "已通过",
  BEIJING_OPEN_DATA: "北京公共数据",
  BIDDING: "竞价中",
  BOOKED: "已预约",
  CANCELLED: "已取消",
  CLOSED: "已关闭",
  COMPLETED: "已完成",
  CONTACTED: "已联系",
  DISABLED: "已停用",
  DISPUTED: "争议中",
  ELIGIBLE: "可结算",
  EXPIRED: "已过期",
  FAILED: "失败",
  FEEDING: "上门喂养",
  FORBIDDEN: "禁止携宠",
  FRIENDLY: "宠物友好",
  GROOMING: "猫狗洗浴/美容",
  HIGH: "高风险",
  IN_SERVICE: "服务中",
  LEASH_ONLY: "牵绳可入",
  LOW: "低风险",
  MACHINE_REVIEWING: "机审中",
  MANUAL: "人工录入",
  MANUAL_REVIEW: "人工核验",
  MEDIUM: "中风险",
  NEW: "待跟进",
  NONE: "暂不合作",
  NOT_READY: "未到结算期",
  ON_HOLD: "冻结中",
  OPEN: "待处理",
  OPERATOR: "运营专员",
  OUTER_ONLY: "外围绿道",
  OWNER: "宠主",
  PAID: "已支付",
  PAID_LATE: "超时支付",
  PARK: "公园/绿地",
  PARTNERED: "已合作",
  PENDING: "待审核",
  PENDING_CONFIRM: "待确认",
  PENDING_PAYMENT: "待支付",
  PREPARED: "待拉起支付",
  PREPARING: "创建中",
  PRIVATE: "仅自己可见",
  PROCESSING: "处理中",
  PUBLIC: "公开",
  REFUNDED: "已退款",
  REFUNDING: "退款中",
  REJECTED: "已驳回",
  REQUESTED: "待审核",
  RESOLVED_REFUND: "裁决退款",
  RESOLVED_RELEASE: "裁决放款",
  SETTLED: "已结算",
  SITTER: "宠托师",
  SUCCESS: "退款成功",
  SUPER_ADMIN: "超级管理员",
  TARGET: "重点 BD",
  TENCENT_FACEID: "腾讯人脸核验",
  UNDER_REVIEW: "核查中",
  UNKNOWN: "待核实",
  UNPAID: "待支付",
  UNVERIFIED: "未认证",
  VERIFIED: "已认证",
  VET: "宠物医院",
  WAIT_USER_CONFIRM: "待确认收款",
  WALKING: "上门遛狗",
  WECHAT_CHANGE: "微信零钱",
};

const STATUS_BADGE_VARIANTS: Record<string, SemanticBadgeVariant> = {
  ACTIVE: "default",
  AMAP: "secondary",
  APPROVED: "default",
  BEIJING_OPEN_DATA: "default",
  BIDDING: "secondary",
  BOOKED: "secondary",
  CANCELLED: "outline",
  CLOSED: "outline",
  COMPLETED: "default",
  CONTACTED: "secondary",
  DISABLED: "destructive",
  DISPUTED: "destructive",
  ELIGIBLE: "default",
  EXPIRED: "outline",
  FAILED: "destructive",
  FORBIDDEN: "destructive",
  FRIENDLY: "default",
  GROOMING: "secondary",
  HIGH: "destructive",
  IN_SERVICE: "default",
  LEASH_ONLY: "secondary",
  LOW: "outline",
  MACHINE_REVIEWING: "secondary",
  MANUAL: "outline",
  MEDIUM: "secondary",
  NEW: "default",
  NONE: "outline",
  NOT_READY: "outline",
  ON_HOLD: "destructive",
  OPEN: "destructive",
  OUTER_ONLY: "outline",
  PAID: "default",
  PAID_LATE: "destructive",
  PARK: "default",
  PARTNERED: "default",
  PENDING: "default",
  PENDING_CONFIRM: "secondary",
  PENDING_PAYMENT: "secondary",
  PROCESSING: "secondary",
  REFUNDED: "outline",
  REFUNDING: "secondary",
  REJECTED: "destructive",
  REQUESTED: "default",
  RESOLVED_REFUND: "secondary",
  RESOLVED_RELEASE: "default",
  SETTLED: "outline",
  SUCCESS: "default",
  TARGET: "secondary",
  UNDER_REVIEW: "secondary",
  UNKNOWN: "outline",
  UNPAID: "outline",
  UNVERIFIED: "outline",
  VERIFIED: "default",
  VET: "outline",
  WAIT_USER_CONFIRM: "secondary",
};

const AUDIT_ACTION_LABELS: Record<string, string> = {
  ADMIN_ACCOUNT_CREATED: "创建管理员账号",
  ADMIN_ACCOUNT_STATUS_UPDATED: "管理员账号变更",
  COMMUNITY_POST_APPROVED: "动态审核通过",
  COMMUNITY_POST_REJECTED: "动态审核驳回",
  DISPUTE_RESOLVED: "争议裁决完成",
  FEE_RULE_UPDATED: "更新费率配置",
  IDENTITY_PII_VIEWED: "查看实名证件号",
  IDENTITY_VERIFICATION_APPROVED: "实名核验通过",
  IDENTITY_VERIFICATION_REJECTED: "实名核验驳回",
  LEAD_CREATED: "新建试点线索",
  LEAD_REMOVED: "删除试点线索",
  LEAD_UPDATED: "更新试点线索",
  LEGAL_DOCUMENT_UPDATED: "更新用户协议",
  ORDER_CANCELLED_BY_ADMIN: "运营取消订单",
  PET_PLACE_CREATED: "新增宠物点位",
  PET_PLACE_DELETED: "删除宠物点位",
  PET_PLACE_UPDATED: "更新宠物点位标注",
  PET_PLACES_AMAP_SYNCED: "同步高德宠物 POI",
  PET_PLACES_OPEN_DATA_IMPORTED: "导入北京公共数据",
  REFUND_APPROVED: "退款审核通过",
  REFUND_COMPLETED: "退款人工完成",
  REFUND_FAILED: "退款标记失败",
  REFUND_REJECTED: "退款审核驳回",
  SETTLEMENT_COMPLETED: "托管结算放款",
  SITE_SELECTION_CSV_IMPORTED: "导入选址调研 CSV",
  SITE_SELECTION_OVERRIDE_UPDATED: "更新板块调研数据",
  SITE_SELECTION_SYNCED: "同步高德选址 POI",
  SITTER_EARLY_BIRD_UPDATED: "调整早鸟资格",
  STUDENT_PII_VIEWED: "查看学籍敏感信息",
  STUDENT_VERIFICATION_APPROVED: "学籍审核通过",
  STUDENT_VERIFICATION_REJECTED: "学籍审核驳回",
  USER_DISABLED: "停用用户账号",
  USER_ENABLED: "恢复用户账号",
  USER_ROLE_UPDATED: "调整用户端角色",
  WITHDRAWAL_APPROVE: "提现审核打款",
  WITHDRAWAL_CANCEL: "撤销微信转账",
  WITHDRAWAL_REJECT: "提现审核驳回",
};

export const getStatusLabel = (status: string): string => {
  return STATUS_LABELS[status] ?? status;
};

export const getStatusBadgeVariant = (status: string): SemanticBadgeVariant => {
  return STATUS_BADGE_VARIANTS[status] ?? "outline";
};

export const getAuditActionLabel = (action: string): string => {
  return AUDIT_ACTION_LABELS[action] ?? action;
};
