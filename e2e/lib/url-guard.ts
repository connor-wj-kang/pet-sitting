const DEFAULT_E2E_BACKEND_URL = "http://127.0.0.1:3220";

const LOOPBACK_HOSTNAMES = new Set(["127.0.0.1", "::1", "[::1]", "localhost"]);

export const assertLocalBackendUrl = (rawUrl: string): string => {
  let parsed: URL;

  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(
      `Invalid CONVEX_SELF_HOSTED_URL for full-stack E2E tests: "${rawUrl}".`,
    );
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(
      `Refusing to run full-stack E2E tests against unsupported protocol "${parsed.protocol}".`,
    );
  }

  if (!LOOPBACK_HOSTNAMES.has(parsed.hostname.toLowerCase())) {
    throw new Error(
      `Refusing to run full-stack E2E tests against non-local host "${parsed.hostname}". Only loopback hosts (127.0.0.1, localhost, ::1) are allowed.`,
    );
  }

  return parsed.origin;
};

export const getLocalBackendUrl = (
  rawUrl = process.env.CONVEX_SELF_HOSTED_URL,
): string => {
  return assertLocalBackendUrl(rawUrl ?? DEFAULT_E2E_BACKEND_URL);
};
