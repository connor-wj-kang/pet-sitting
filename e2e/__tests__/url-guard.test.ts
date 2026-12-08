import { describe, expect, test } from "vitest";

import { assertLocalBackendUrl, getLocalBackendUrl } from "@/lib/url-guard";

describe("url-guard", () => {
  test("accepts loopback URLs and normalizes origin", () => {
    expect(assertLocalBackendUrl("http://127.0.0.1:3220/")).toBe(
      "http://127.0.0.1:3220",
    );
    expect(assertLocalBackendUrl("http://localhost:3220/api")).toBe(
      "http://localhost:3220",
    );
    expect(assertLocalBackendUrl("http://[::1]:3220")).toBe(
      "http://[::1]:3220",
    );
  });

  test("rejects remote hosts and unsupported protocols", () => {
    expect(() =>
      assertLocalBackendUrl("https://prod.pet-sitting.example.com"),
    ).toThrow(/non-local host/i);
    expect(() => assertLocalBackendUrl("ftp://127.0.0.1:3220")).toThrow(
      /unsupported protocol/i,
    );
    expect(() => assertLocalBackendUrl("not-a-url")).toThrow(/invalid/i);
  });

  test("defaults to local ephemeral backend port when unset", () => {
    expect(getLocalBackendUrl(undefined)).toBe("http://127.0.0.1:3220");
  });
});
