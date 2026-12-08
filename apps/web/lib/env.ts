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
  NEXT_PUBLIC_CONVEX_URL?: string;
  NEXT_PUBLIC_SITE_URL?: string;
}) => {
  return {
    convexUrl: parseOptionalHttpUrl(
      env.NEXT_PUBLIC_CONVEX_URL,
      "NEXT_PUBLIC_CONVEX_URL",
    ),
    siteUrl: parseOptionalHttpUrl(
      env.NEXT_PUBLIC_SITE_URL,
      "NEXT_PUBLIC_SITE_URL",
    ),
  };
};

export const publicEnv = parsePublicEnv({
  NEXT_PUBLIC_CONVEX_URL: process.env.NEXT_PUBLIC_CONVEX_URL,
  NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
});
