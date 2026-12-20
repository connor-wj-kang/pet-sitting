import type { AuthProfile } from "./api.js";

export type OnboardingRole = "OWNER" | "SITTER";

export const OWNER_HOME_URL = "/pages/owner/home/index";
export const SITTER_WORKBENCH_URL = "/pages/student/workbench/index";
export const WELCOME_PAGE_URL = "/pages/welcome/index";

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
