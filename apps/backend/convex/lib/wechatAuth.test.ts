import { afterEach, describe, expect, test, vi } from "vitest";

import { parseAppError } from "./errors";
import { getEnvWeChatAuthConfig, resolveWeChatLoginOpenId } from "./wechatAuth";

describe("lib/wechatAuth", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  test("reads WeChat auth config from environment variables", () => {
    expect(getEnvWeChatAuthConfig()).toEqual({
      allowDevAuth: false,
      appId: "",
      appSecret: "",
    });

    vi.stubEnv("DEV_AUTH", " TRUE ");
    vi.stubEnv("WECHAT_APP_ID", "wx_env_app");
    vi.stubEnv("WECHAT_APP_SECRET", "wx_env_secret");

    expect(getEnvWeChatAuthConfig()).toEqual({
      allowDevAuth: true,
      appId: "wx_env_app",
      appSecret: "wx_env_secret",
    });
  });

  test("exchanges WeChat js_code for openid and handles upstream errors", async () => {
    const fetchOk = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ openid: "wx_open_123" }), {
        status: 200,
      }),
    );

    const openId = await resolveWeChatLoginOpenId({
      code: "code_abc",
      config: {
        allowDevAuth: false,
        appId: "wx_app_1",
        appSecret: "wx_sec_1",
      },
      deviceId: "",
      fetchFn: fetchOk,
    });
    expect(openId).toBe("wx_open_123");
    expect(fetchOk).toHaveBeenCalledTimes(1);

    const globalFetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ openid: "wx_open_global" }), {
        status: 200,
      }),
    );
    expect(
      await resolveWeChatLoginOpenId({
        code: "code_global",
        config: {
          allowDevAuth: false,
          appId: "wx_app_1",
          appSecret: "wx_sec_1",
        },
        deviceId: "",
      }),
    ).toBe("wx_open_global");
    expect(globalFetchSpy).toHaveBeenCalledTimes(1);

    await expect(
      resolveWeChatLoginOpenId({
        code: "   ",
        config: {
          allowDevAuth: false,
          appId: "wx_app_1",
          appSecret: "wx_sec_1",
        },
        deviceId: "",
        fetchFn: fetchOk,
      }),
    ).rejects.toSatisfy((error: unknown) => {
      return parseAppError(error)?.code === "WECHAT_CODE_REQUIRED";
    });

    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);

    const fetchNetworkErr = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new Error("timeout"));
    await expect(
      resolveWeChatLoginOpenId({
        code: "code_abc",
        config: {
          allowDevAuth: false,
          appId: "wx_app_1",
          appSecret: "wx_sec_1",
        },
        deviceId: "",
        fetchFn: fetchNetworkErr,
      }),
    ).rejects.toSatisfy((error: unknown) => {
      return parseAppError(error)?.code === "WECHAT_LOGIN_FAILED";
    });
    expect(consoleErrorSpy).toHaveBeenCalledTimes(1);

    const fetchBadJson = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response("not json", { status: 200 }));
    await expect(
      resolveWeChatLoginOpenId({
        code: "code_abc",
        config: {
          allowDevAuth: false,
          appId: "wx_app_1",
          appSecret: "wx_sec_1",
        },
        deviceId: "",
        fetchFn: fetchBadJson,
      }),
    ).rejects.toSatisfy((error: unknown) => {
      return parseAppError(error)?.code === "WECHAT_LOGIN_FAILED";
    });
    expect(consoleErrorSpy).toHaveBeenCalledTimes(2);

    const fetchInvalidSchema = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response(JSON.stringify({ openid: 123 }), { status: 200 }),
      );
    await expect(
      resolveWeChatLoginOpenId({
        code: "code_abc",
        config: {
          allowDevAuth: false,
          appId: "wx_app_1",
          appSecret: "wx_sec_1",
        },
        deviceId: "",
        fetchFn: fetchInvalidSchema,
      }),
    ).rejects.toSatisfy((error: unknown) => {
      return parseAppError(error)?.code === "WECHAT_LOGIN_FAILED";
    });

    const fetchWeChatErr = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ errcode: 40029, errmsg: "invalid code" }), {
        status: 200,
      }),
    );
    await expect(
      resolveWeChatLoginOpenId({
        code: "code_abc",
        config: {
          allowDevAuth: false,
          appId: "wx_app_1",
          appSecret: "wx_sec_1",
        },
        deviceId: "",
        fetchFn: fetchWeChatErr,
      }),
    ).rejects.toSatisfy((error: unknown) => {
      const parsed = parseAppError(error);

      return (
        parsed?.code === "WECHAT_LOGIN_FAILED" &&
        parsed.message.includes("invalid code")
      );
    });

    const fetchWeChatUnknownErr = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(JSON.stringify({}), { status: 200 }));
    await expect(
      resolveWeChatLoginOpenId({
        code: "code_abc",
        config: {
          allowDevAuth: false,
          appId: "wx_app_1",
          appSecret: "wx_sec_1",
        },
        deviceId: "",
        fetchFn: fetchWeChatUnknownErr,
      }),
    ).rejects.toSatisfy((error: unknown) => {
      const parsed = parseAppError(error);

      return (
        parsed?.code === "WECHAT_LOGIN_FAILED" &&
        parsed.message.includes("未知错误")
      );
    });
  });

  test("fails closed on partial WeChat credentials even when allowDevAuth is enabled", async () => {
    await expect(
      resolveWeChatLoginOpenId({
        code: "code_abc",
        config: { allowDevAuth: true, appId: "wx_only_app", appSecret: "" },
        deviceId: "iphone_15",
      }),
    ).rejects.toSatisfy((error: unknown) => {
      const parsed = parseAppError(error);

      return (
        parsed?.code === "AUTH_NOT_CONFIGURED" &&
        parsed.message === "微信登录配置不完整"
      );
    });

    await expect(
      resolveWeChatLoginOpenId({
        code: "code_abc",
        config: { allowDevAuth: true, appId: "   ", appSecret: "wx_only_sec" },
        deviceId: "iphone_15",
      }),
    ).rejects.toSatisfy((error: unknown) => {
      const parsed = parseAppError(error);

      return (
        parsed?.code === "AUTH_NOT_CONFIGURED" &&
        parsed.message === "微信登录配置不完整"
      );
    });
  });

  test("supports dev auth when enabled and rejects when auth is unconfigured", async () => {
    expect(
      await resolveWeChatLoginOpenId({
        code: "",
        config: { allowDevAuth: true, appId: "", appSecret: "" },
        deviceId: "iphone_15",
      }),
    ).toBe("dev:iphone_15");

    expect(
      await resolveWeChatLoginOpenId({
        code: "dev_code_1",
        config: { allowDevAuth: true, appId: "", appSecret: "" },
        deviceId: "",
      }),
    ).toBe("dev:dev_code_1");

    await expect(
      resolveWeChatLoginOpenId({
        code: "",
        config: { allowDevAuth: true, appId: "", appSecret: "" },
        deviceId: "",
      }),
    ).rejects.toSatisfy((error: unknown) => {
      return parseAppError(error)?.code === "DEVICE_ID_REQUIRED";
    });

    await expect(
      resolveWeChatLoginOpenId({
        code: "abc",
        config: { allowDevAuth: false, appId: "", appSecret: "" },
        deviceId: "dev1",
      }),
    ).rejects.toSatisfy((error: unknown) => {
      return parseAppError(error)?.code === "AUTH_NOT_CONFIGURED";
    });
  });
});
