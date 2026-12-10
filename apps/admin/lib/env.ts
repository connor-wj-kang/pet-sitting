const parseOptionalBoolean = (
  value: string | undefined,
  name: string,
): boolean => {
  const trimmed = value?.trim().toLowerCase();

  if (!trimmed || trimmed === "false" || trimmed === "0") {
    return false;
  }

  if (trimmed === "true" || trimmed === "1") {
    return true;
  }

  throw new Error(
    `Invalid ${name}: expected "true", "false", "1", or "0" (received "${value ?? ""}")`,
  );
};

const parseOptionalHttpUrl = (
  value: string | undefined,
  name: string,
): string | undefined => {
  const trimmed = value?.trim();

  if (!trimmed) {
    return undefined;
  }

  let parsed: URL;

  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid ${name}: expected a valid http(s) URL`);
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Invalid ${name}: expected an http(s) URL`);
  }

  return trimmed.replace(/\/+$/, "");
};

export const parsePublicEnv = (env: {
  NEXT_PUBLIC_CONVEX_MOCK?: string;
  NEXT_PUBLIC_CONVEX_URL?: string;
}) => {
  return {
    convexMockMode: parseOptionalBoolean(
      env.NEXT_PUBLIC_CONVEX_MOCK,
      "NEXT_PUBLIC_CONVEX_MOCK",
    ),
    convexUrl: parseOptionalHttpUrl(
      env.NEXT_PUBLIC_CONVEX_URL,
      "NEXT_PUBLIC_CONVEX_URL",
    ),
  };
};

export const isSecureCookieEnv = (
  convexUrl: string | undefined,
  nodeEnv: string | undefined,
): boolean => {
  if (convexUrl) {
    return convexUrl.startsWith("https://");
  }

  return nodeEnv === "production";
};

export const publicEnv = parsePublicEnv({
  NEXT_PUBLIC_CONVEX_MOCK: process.env.NEXT_PUBLIC_CONVEX_MOCK,
  NEXT_PUBLIC_CONVEX_URL: process.env.NEXT_PUBLIC_CONVEX_URL,
});
