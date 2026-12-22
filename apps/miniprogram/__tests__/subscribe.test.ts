import {
  DEFAULT_SUBSCRIBE_TEMPLATES,
  getActiveSubscribeTemplates,
  requestSubscribe,
  resetSubscribeState,
  syncSubscribeTemplates,
} from "@miniprogram-legacy/utils/subscribe.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type MockApp = {
  clearSession: ReturnType<typeof vi.fn>;
  ensureAuth: ReturnType<typeof vi.fn>;
  globalData: { apiBase: string };
};

type MockWx = {
  request: ReturnType<typeof vi.fn<(options: MockWxRequestOptions) => void>>;
  requestSubscribeMessage?: ReturnType<
    typeof vi.fn<(options: MockWxSubscribeOptions) => void>
  >;
};

type MockWxRequestOptions = {
  data?: unknown;
  fail?: (error: { errMsg?: string }) => void;
  header?: Record<string, string>;
  method?: string;
  success?: (response: { data?: unknown; statusCode: number }) => void;
  timeout?: number;
  url: string;
};

type MockWxSubscribeOptions = {
  fail?: (error: { errMsg?: string }) => void;
  success?: (response: Record<string, unknown>) => void;
  tmplIds: string[];
};

const installGlobals = (app: MockApp, wxMock: MockWx) => {
  Object.assign(globalThis, {
    getApp: () => app,
    wx: wxMock,
  });
};

const clearGlobals = () => {
  Reflect.deleteProperty(globalThis, "getApp");
  Reflect.deleteProperty(globalThis, "wx");
};

describe("miniprogram utils/subscribe", () => {
  let app: MockApp;
  let wxMock: MockWx;

  beforeEach(() => {
    resetSubscribeState();
    app = {
      clearSession: vi.fn(),
      ensureAuth: vi.fn().mockResolvedValue("token-sub-1"),
      globalData: { apiBase: "https://site.homepet.cn" },
    };
    wxMock = {
      request: vi.fn<(options: MockWxRequestOptions) => void>(),
      requestSubscribeMessage:
        vi.fn<(options: MockWxSubscribeOptions) => void>(),
    };
    installGlobals(app, wxMock);
  });

  afterEach(() => {
    clearGlobals();
    resetSubscribeState();
    vi.restoreAllMocks();
  });

  it("exposes default template IDs and syncs overrides from backend", async () => {
    expect(getActiveSubscribeTemplates()).toEqual(DEFAULT_SUBSCRIBE_TEMPLATES);

    wxMock.request.mockImplementationOnce((options) => {
      expect(options.url).toBe(
        "https://site.homepet.cn/v1/notifications/subscribe/templates",
      );
      options.success?.({
        data: {
          data: {
            templates: {
              AUDIT_RESULT: "  override_audit  ",
              ORDER_STATUS: "override_order",
              UNREAD_MESSAGE: "override_msg",
            },
          },
        },
        statusCode: 200,
      });
    });

    const synced = await syncSubscribeTemplates();

    expect(synced).toEqual({
      AUDIT_RESULT: "override_audit",
      ORDER_STATUS: "override_order",
      UNREAD_MESSAGE: "override_msg",
    });

    wxMock.request.mockImplementationOnce((options) => {
      options.fail?.({ errMsg: "request:fail timeout" });
    });

    const afterError = await syncSubscribeTemplates();

    expect(afterError).toEqual(synced);
  });

  it("prompts wx.requestSubscribeMessage, deduplicates up to 3 IDs, and reports results", async () => {
    wxMock.requestSubscribeMessage?.mockImplementationOnce((options) => {
      expect(options.tmplIds).toEqual([
        DEFAULT_SUBSCRIBE_TEMPLATES.ORDER_STATUS,
        DEFAULT_SUBSCRIBE_TEMPLATES.UNREAD_MESSAGE,
        DEFAULT_SUBSCRIBE_TEMPLATES.AUDIT_RESULT,
      ]);
      options.success?.({
        [DEFAULT_SUBSCRIBE_TEMPLATES.AUDIT_RESULT]: "acceptWithAudio",
        [DEFAULT_SUBSCRIBE_TEMPLATES.ORDER_STATUS]: "accept",
        [DEFAULT_SUBSCRIBE_TEMPLATES.UNREAD_MESSAGE]: "reject",
        errMsg: "requestSubscribeMessage:ok",
      });
    });

    const reportPosted = new Promise<MockWxRequestOptions>((resolve) => {
      wxMock.request.mockImplementationOnce((options) => {
        resolve(options);
        options.success?.({ data: { data: {} }, statusCode: 200 });
      });
    });

    const result = await requestSubscribe([
      "ORDER_STATUS",
      "ORDER_STATUS",
      "UNREAD_MESSAGE",
      "AUDIT_RESULT",
      "ORDER_STATUS",
    ]);

    expect(result).toEqual({
      acceptedCount: 2,
      failed: false,
      results: {
        [DEFAULT_SUBSCRIBE_TEMPLATES.AUDIT_RESULT]: "acceptWithAudio",
        [DEFAULT_SUBSCRIBE_TEMPLATES.ORDER_STATUS]: "accept",
        [DEFAULT_SUBSCRIBE_TEMPLATES.UNREAD_MESSAGE]: "reject",
      },
      skipped: false,
    });

    const postOptions = await reportPosted;

    expect(postOptions.url).toBe(
      "https://site.homepet.cn/v1/notifications/subscribe",
    );
    expect(postOptions.method).toBe("POST");
    expect(postOptions.data).toEqual({
      results: {
        [DEFAULT_SUBSCRIBE_TEMPLATES.AUDIT_RESULT]: "acceptWithAudio",
        [DEFAULT_SUBSCRIBE_TEMPLATES.ORDER_STATUS]: "accept",
        [DEFAULT_SUBSCRIBE_TEMPLATES.UNREAD_MESSAGE]: "reject",
      },
    });
  });

  it("supports onceKey deduplication and degrades safely on API/network failure", async () => {
    wxMock.requestSubscribeMessage?.mockImplementationOnce((options) => {
      options.success?.({
        [DEFAULT_SUBSCRIBE_TEMPLATES.UNREAD_MESSAGE]: "acceptWithAlert",
      });
    });
    wxMock.request.mockImplementationOnce((options) => {
      options.fail?.({ errMsg: "network error" });
    });

    const first = await requestSubscribe(["UNREAD_MESSAGE"], {
      onceKey: "owner_chat",
    });

    expect(first.acceptedCount).toBe(1);
    expect(first.skipped).toBe(false);

    const second = await requestSubscribe(["UNREAD_MESSAGE"], {
      onceKey: "owner_chat",
    });

    expect(second).toEqual({
      acceptedCount: 0,
      failed: false,
      results: {},
      skipped: true,
    });
    expect(wxMock.requestSubscribeMessage).toHaveBeenCalledTimes(1);

    wxMock.requestSubscribeMessage?.mockImplementationOnce((options) => {
      options.fail?.({ errMsg: "requestSubscribeMessage:fail" });
    });

    const failed = await requestSubscribe(["ORDER_STATUS"]);

    expect(failed).toEqual({
      acceptedCount: 0,
      failed: true,
      results: {},
      skipped: false,
    });

    wxMock.requestSubscribeMessage?.mockImplementationOnce((options) => {
      options.success?.({});
    });

    const emptyResult = await requestSubscribe(["ORDER_STATUS"]);

    expect(emptyResult.acceptedCount).toBe(0);
    expect(emptyResult.results).toEqual({});

    delete wxMock.requestSubscribeMessage;
    const unsupported = await requestSubscribe(["ORDER_STATUS"]);

    expect(unsupported.failed).toBe(true);

    const emptyKeys = await requestSubscribe([]);

    expect(emptyKeys.failed).toBe(true);
  });
});
