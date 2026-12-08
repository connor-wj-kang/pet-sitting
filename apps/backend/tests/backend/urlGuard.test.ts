import { describe, expect, test } from "vitest";

import { assertLocalTestBackendUrl } from "./urlGuard";

describe("assertLocalTestBackendUrl", () => {
  test("allows loopback addresses and normalizes origin", () => {
    expect(assertLocalTestBackendUrl("http://127.0.0.1:3220")).toBe(
      "http://127.0.0.1:3220",
    );
    expect(assertLocalTestBackendUrl("http://localhost:3220/")).toBe(
      "http://localhost:3220",
    );
    expect(assertLocalTestBackendUrl("http://[::1]:3220")).toBe(
      "http://[::1]:3220",
    );
  });

  test("rejects remote production and non-loopback URLs", () => {
    expect(() => assertLocalTestBackendUrl("https://api.example.com")).toThrow(
      "Refusing to run backend integration tests against non-local host",
    );
    expect(() => assertLocalTestBackendUrl("http://192.168.1.10:3210")).toThrow(
      "Refusing to run backend integration tests against non-local host",
    );
  });

  test("rejects invalid URLs and unsupported protocols", () => {
    expect(() => assertLocalTestBackendUrl("not-a-url")).toThrow(
      "Invalid CONVEX_SELF_HOSTED_URL",
    );
    expect(() => assertLocalTestBackendUrl("ftp://127.0.0.1:3220")).toThrow(
      "unsupported protocol",
    );
  });
});
