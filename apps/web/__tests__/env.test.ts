import { describe, expect, it } from "vitest";

import { parsePublicEnv } from "@/lib/env";

describe("parsePublicEnv", () => {
  it("returns undefined values when env vars are unset or blank", () => {
    expect(parsePublicEnv({})).toEqual({
      convexUrl: undefined,
      siteUrl: undefined,
    });

    expect(
      parsePublicEnv({
        NEXT_PUBLIC_CONVEX_URL: "   ",
        NEXT_PUBLIC_SITE_URL: "",
      }),
    ).toEqual({
      convexUrl: undefined,
      siteUrl: undefined,
    });
  });

  it("normalizes valid http(s) URLs by trimming whitespace and trailing slashes", () => {
    expect(
      parsePublicEnv({
        NEXT_PUBLIC_CONVEX_URL: "  https://api.homepet.cn///  ",
        NEXT_PUBLIC_SITE_URL: " https://www.homepet.app/ ",
      }),
    ).toEqual({
      convexUrl: "https://api.homepet.cn",
      siteUrl: "https://www.homepet.app",
    });
  });

  it("rejects malformed or non-http(s) URLs", () => {
    expect(() =>
      parsePublicEnv({ NEXT_PUBLIC_CONVEX_URL: "not-a-url" }),
    ).toThrow("Invalid NEXT_PUBLIC_CONVEX_URL");

    expect(() =>
      parsePublicEnv({ NEXT_PUBLIC_SITE_URL: "ftp://www.homepet.app" }),
    ).toThrow("Invalid NEXT_PUBLIC_SITE_URL");
  });
});
