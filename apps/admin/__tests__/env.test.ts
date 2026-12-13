import { describe, expect, test } from "vitest";

import { isLiveAuthEnabled, resolveLiveAuthEnabled } from "@/lib/convex-auth";
import { parsePublicEnv } from "@/lib/env";

describe("parsePublicEnv", () => {
  test("returns defaults when env variables are unset or blank", () => {
    expect(parsePublicEnv({})).toEqual({
      convexMockMode: false,
      convexUrl: undefined,
    });
    expect(
      parsePublicEnv({
        NEXT_PUBLIC_CONVEX_MOCK: "   ",
        NEXT_PUBLIC_CONVEX_URL: "   ",
      }),
    ).toEqual({
      convexMockMode: false,
      convexUrl: undefined,
    });
  });

  test("normalizes valid http(s) URLs by stripping trailing slashes", () => {
    expect(
      parsePublicEnv({ NEXT_PUBLIC_CONVEX_URL: "http://127.0.0.1:3210/" }),
    ).toEqual({
      convexMockMode: false,
      convexUrl: "http://127.0.0.1:3210",
    });

    expect(
      parsePublicEnv({
        NEXT_PUBLIC_CONVEX_MOCK: "true",
        NEXT_PUBLIC_CONVEX_URL: "  https://convex.example.com///  ",
      }),
    ).toEqual({
      convexMockMode: true,
      convexUrl: "https://convex.example.com",
    });
  });

  test("parses boolean mock flags and rejects invalid values", () => {
    expect(
      parsePublicEnv({ NEXT_PUBLIC_CONVEX_MOCK: "1" }).convexMockMode,
    ).toBe(true);
    expect(
      parsePublicEnv({ NEXT_PUBLIC_CONVEX_MOCK: "FALSE" }).convexMockMode,
    ).toBe(false);
    expect(() => parsePublicEnv({ NEXT_PUBLIC_CONVEX_MOCK: "maybe" })).toThrow(
      'Invalid NEXT_PUBLIC_CONVEX_MOCK: expected "true", "false", "1", or "0" (received "maybe")',
    );
  });

  test("throws on malformed or non-http(s) URLs", () => {
    expect(() =>
      parsePublicEnv({ NEXT_PUBLIC_CONVEX_URL: "not-a-url" }),
    ).toThrow("Invalid NEXT_PUBLIC_CONVEX_URL: expected a valid http(s) URL");

    expect(() =>
      parsePublicEnv({ NEXT_PUBLIC_CONVEX_URL: "ftp://convex.example.com" }),
    ).toThrow("Invalid NEXT_PUBLIC_CONVEX_URL: expected an http(s) URL");
  });
});

describe("resolveLiveAuthEnabled", () => {
  test("enables live auth only when mock mode is off and a Convex URL is set", () => {
    expect(
      resolveLiveAuthEnabled({
        convexMockMode: false,
        convexUrl: "https://api.homepet.cn",
      }),
    ).toBe(true);
    expect(
      resolveLiveAuthEnabled({
        convexMockMode: true,
        convexUrl: "https://api.homepet.cn",
      }),
    ).toBe(false);
    expect(
      resolveLiveAuthEnabled({
        convexMockMode: false,
        convexUrl: undefined,
      }),
    ).toBe(false);
    expect(typeof isLiveAuthEnabled()).toBe("boolean");
  });
});
