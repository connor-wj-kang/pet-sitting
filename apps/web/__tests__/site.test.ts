import { afterEach, describe, expect, it, vi } from "vitest";

describe("getSiteUrl", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("prefers NEXT_PUBLIC_SITE_URL when configured", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://www.homepet.app/");
    vi.stubEnv("VERCEL_URL", "preview.vercel.app");

    const { getSiteUrl } = await import("@/lib/site");

    expect(getSiteUrl()).toBe("https://www.homepet.app");
  });

  it("falls back to VERCEL_URL with https prefix", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");
    vi.stubEnv("VERCEL_URL", "pet-feeding-web.vercel.app/");

    const { getSiteUrl } = await import("@/lib/site");

    expect(getSiteUrl()).toBe("https://pet-feeding-web.vercel.app");
  });

  it("falls back to localhost when neither variable is set", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");
    vi.stubEnv("VERCEL_URL", "");

    const { getSiteUrl } = await import("@/lib/site");

    expect(getSiteUrl()).toBe("http://localhost:3000");
  });
});
