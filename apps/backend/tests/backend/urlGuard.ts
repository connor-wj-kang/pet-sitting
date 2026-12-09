const DEFAULT_TEST_BACKEND_URL = "http://127.0.0.1:3220";
const DEFAULT_TEST_SITE_URL = "http://127.0.0.1:3221";

const LOOPBACK_HOSTNAMES = new Set(["127.0.0.1", "::1", "[::1]", "localhost"]);

export const assertLocalTestBackendUrl = (rawUrl: string): string => {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(
      `Invalid CONVEX_SELF_HOSTED_URL for backend integration tests: "${rawUrl}".`,
    );
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(
      `Refusing to run backend integration tests against unsupported protocol "${parsed.protocol}".`,
    );
  }

  if (!LOOPBACK_HOSTNAMES.has(parsed.hostname.toLowerCase())) {
    throw new Error(
      `Refusing to run backend integration tests against non-local host "${parsed.hostname}". Only loopback hosts (127.0.0.1, localhost, ::1) are allowed.`,
    );
  }

  return parsed.origin;
};

export const getLocalTestBackendUrl = (): string => {
  const rawUrl = process.env.CONVEX_SELF_HOSTED_URL ?? DEFAULT_TEST_BACKEND_URL;
  return assertLocalTestBackendUrl(rawUrl);
};

export const getLocalTestSiteUrl = (): string => {
  const rawUrl =
    process.env.CONVEX_SELF_HOSTED_SITE_URL ?? DEFAULT_TEST_SITE_URL;
  return assertLocalTestBackendUrl(rawUrl);
};
