import type { AuthProfile } from "../../miniprogram/utils/api.js";

export type OnboardingRole = "OWNER" | "SITTER";

export const OWNER_HOME_URL = "/pages/owner/home/index";
export const SITTER_WORKBENCH_URL = "/pages/student/workbench/index";
export const WELCOME_PAGE_URL = "/pages/welcome/index";

const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;

export const normalizeOnboardingRole = (
  value: unknown,
): null | OnboardingRole => {
  if (typeof value !== "string") {
    return null;
  }

  const normalized = value.trim().toUpperCase();

  if (normalized === "OWNER") {
    return "OWNER";
  }

  if (normalized === "SITTER") {
    return "SITTER";
  }

  return null;
};

export const resolveRoleLandingUrl = (role: OnboardingRole): string =>
  role === "SITTER" ? SITTER_WORKBENCH_URL : OWNER_HOME_URL;

export const resolveBoundLandingUrl = (
  profile?: AuthProfile | null,
): null | string => {
  if (!profile || profile.onboardingCompleted !== true) {
    return null;
  }

  return profile.primaryRole === "SITTER"
    ? SITTER_WORKBENCH_URL
    : OWNER_HOME_URL;
};

export const formatShanghaiDate = (timestampMs?: null | number): string => {
  if (
    timestampMs === undefined ||
    timestampMs === null ||
    !Number.isFinite(timestampMs)
  ) {
    return "";
  }

  const shanghaiDate = new Date(timestampMs + SHANGHAI_OFFSET_MS);

  if (!Number.isFinite(shanghaiDate.getTime())) {
    return "";
  }

  const year = shanghaiDate.getUTCFullYear();
  const month = String(shanghaiDate.getUTCMonth() + 1).padStart(2, "0");
  const day = String(shanghaiDate.getUTCDate()).padStart(2, "0");

  return `${String(year)}-${month}-${day}`;
};

export const getRoleSwitchCooldownDate = (
  profile?: AuthProfile | null,
  nowMs: number = Date.now(),
): null | string => {
  const nextAt = profile?.nextRoleSwitchAt;

  if (typeof nextAt !== "number" || !Number.isFinite(nextAt)) {
    return null;
  }

  if (nowMs >= nextAt) {
    return null;
  }

  return formatShanghaiDate(nextAt) || null;
};

export const buildRoleSwitchConfirmContent = (
  targetRole: OnboardingRole,
): string => {
  const targetLabel = targetRole === "SITTER" ? "宠护师端" : "宠物主端";
  const currentLabel = targetRole === "SITTER" ? "宠物主端" : "宠护师端";

  return `确认将默认身份切换为「${targetLabel}」吗？如果不使用当前「${currentLabel}」身份并完成切换，再次变回原身份需要等待 1 年（365 天）后才可重新修改。你已有的宠物档案、实名、订单与收益记录均会完整保留。`;
};

export const buildRoleSwitchBlockedContent = (
  profile: AuthProfile | null | undefined,
  nextDate: string,
): string => {
  const switchedDate = formatShanghaiDate(profile?.roleSwitchedAt);
  const switchedPrefix = switchedDate
    ? `你已于 ${switchedDate} 重新选择过使用身份。`
    : "你近期已重新选择过使用身份。";

  return `${switchedPrefix}根据平台规则，切换后若要再变回原身份需等待 1 年后（${nextDate} 起可再次修改）。如确有特殊情况，请联系在线客服协助处理。`;
};
