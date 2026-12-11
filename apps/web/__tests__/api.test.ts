import { afterEach, describe, expect, it, vi } from "vitest";

describe("createPilotLead", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("invokes Convex leads/public:create mutation with trimmed fields on configured URL", async () => {
    vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://api.homepet.cn/");
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          status: "success",
          value: {
            id: "lead_1",
            message: "已收到申请，运营将尽快与您联系",
            status: "NEW",
          },
        }),
        { headers: { "Content-Type": "application/json" }, status: 200 },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { createPilotLead } = await import("@/lib/api");
    const result = await createPilotLead({
      community: " 朗润园 ",
      name: " 张三 ",
      note: " 两只猫 ",
      phone: " 13800138000 ",
      role: "owner",
    });

    expect(result).toEqual({
      id: "lead_1",
      message: "已收到申请，运营将尽快与您联系",
      status: "NEW",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.homepet.cn/api/mutation");
    expect(init.method).toBe("POST");
    expect(typeof init.body).toBe("string");
    expect(JSON.parse(typeof init.body === "string" ? init.body : "")).toEqual({
      args: [
        {
          community: "朗润园",
          name: "张三",
          note: "两只猫",
          phone: "13800138000",
          role: "owner",
          source: "website",
        },
      ],
      format: "convex_encoded_json",
      path: "leads/public:create",
    });
  });

  it("defaults to local self-hosted Convex URL when NEXT_PUBLIC_CONVEX_URL is unset", async () => {
    vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "");
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          status: "success",
          value: {
            id: "lead_2",
            message: "已收到申请，运营将尽快与您联系",
            status: "NEW",
          },
        }),
        { headers: { "Content-Type": "application/json" }, status: 200 },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { createPilotLead } = await import("@/lib/api");
    await createPilotLead({
      name: "李四",
      phone: "13900139000",
      role: "student",
    });

    const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://127.0.0.1:3210/api/mutation");
  });

  it("surfaces localized ConvexError message when validation or rate limit fails", async () => {
    vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://api.homepet.cn");
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          errorData: {
            code: "RATE_LIMITED",
            message: "该手机号近期已提交过申请，请等待运营联系",
          },
          errorMessage: "Uncaught ConvexError",
          status: "error",
        }),
        { headers: { "Content-Type": "application/json" }, status: 200 },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { createPilotLead } = await import("@/lib/api");

    await expect(
      createPilotLead({
        name: "张三",
        phone: "13800138000",
        role: "owner",
      }),
    ).rejects.toThrow("该手机号近期已提交过申请，请等待运营联系");
  });

  it("falls back to generic message on unexpected server errors", async () => {
    vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://api.homepet.cn");
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          errorMessage: "Server Error",
          status: "error",
        }),
        { headers: { "Content-Type": "application/json" }, status: 200 },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { createPilotLead } = await import("@/lib/api");

    await expect(
      createPilotLead({
        name: "张三",
        phone: "13800138000",
        role: "owner",
      }),
    ).rejects.toThrow("提交失败，请稍后重试");
  });
});
