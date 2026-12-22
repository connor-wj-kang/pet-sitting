import {
  createApiError,
  errorFromResponse,
  expectArray,
  getErrorCode,
  getErrorMessage,
  getErrorStatusCode,
  isRecord,
  mediaUrl,
  parseAuthProfile,
  q,
  request,
  requestData,
  upload,
  uploadVideo,
} from "@miniprogram/utils/api.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type MockApp = {
  clearSession: ReturnType<typeof vi.fn>;
  ensureAuth: ReturnType<typeof vi.fn>;
  globalData: { apiBase: string };
};

type MockWx = {
  request: ReturnType<typeof vi.fn<(options: MockWxRequestOptions) => void>>;
  uploadFile: ReturnType<typeof vi.fn<(options: MockWxUploadOptions) => void>>;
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

type MockWxUploadOptions = {
  fail?: (error: { errMsg?: string }) => void;
  filePath: string;
  header?: Record<string, string>;
  name: string;
  success?: (response: { data?: unknown; statusCode: number }) => void;
  timeout?: number;
  url: string;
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

describe("miniprogram utils/api", () => {
  let app: MockApp;
  let wxMock: MockWx;

  beforeEach(() => {
    app = {
      clearSession: vi.fn(),
      ensureAuth: vi.fn().mockResolvedValue("token-1"),
      globalData: { apiBase: "https://site.homepet.cn/" },
    };
    wxMock = {
      request: vi.fn<(options: MockWxRequestOptions) => void>(),
      uploadFile: vi.fn<(options: MockWxUploadOptions) => void>(),
    };
    installGlobals(app, wxMock);
  });

  afterEach(() => {
    clearGlobals();
    vi.restoreAllMocks();
  });

  it("formats query strings skipping nullish and empty values", () => {
    expect(
      q({
        category: "FEEDING",
        empty: "",
        lat: 39.9,
        none: null,
        omit: undefined,
        role: "owner",
      }),
    ).toBe("category=FEEDING&lat=39.9&role=owner");
  });

  it("normalizes media URLs", () => {
    expect(mediaUrl("")).toBe("");
    expect(mediaUrl(null)).toBe("");
    expect(mediaUrl("https://api.homepet.cn/api/storage/abc")).toBe(
      "https://api.homepet.cn/api/storage/abc",
    );
    expect(mediaUrl("http://127.0.0.1:3210/api/storage/abc")).toBe(
      "http://127.0.0.1:3210/api/storage/abc",
    );
    expect(mediaUrl("wxfile://tmp_123.jpg")).toBe("wxfile://tmp_123.jpg");
    expect(mediaUrl("/uploads/legacy.jpg?exp=1")).toBe(
      "https://site.homepet.cn/uploads/legacy.jpg?exp=1",
    );
    expect(mediaUrl("/assets/pets/cat.jpg")).toBe("/assets/pets/cat.jpg");
  });

  it("unwraps data envelope and sends bearer token", async () => {
    wxMock.request.mockImplementation((options) => {
      options.success?.({
        data: { data: { ok: true } },
        statusCode: 200,
      });
    });

    const result = await request("/v1/owner/home", {
      header: { "x-trace": "1" },
    });

    expect(result).toEqual({ ok: true });
    expect(wxMock.request).toHaveBeenCalledWith(
      expect.objectContaining({
        header: {
          Authorization: "Bearer token-1",
          "content-type": "application/json",
          "x-trace": "1",
        },
        method: "GET",
        timeout: 15000,
        url: "https://site.homepet.cn/v1/owner/home",
      }),
    );
  });

  it("returns raw body when data envelope is absent and omits auth when disabled", async () => {
    wxMock.request.mockImplementation((options) => {
      options.success?.({
        data: { status: "ok" },
        statusCode: 200,
      });
    });

    const result = await request("/v1/health", {
      auth: false,
      method: "GET",
    });

    expect(result).toEqual({ status: "ok" });
    expect(app.ensureAuth).not.toHaveBeenCalled();
    expect(wxMock.request).toHaveBeenCalledWith(
      expect.objectContaining({
        header: {
          "content-type": "application/json",
        },
      }),
    );
  });

  it("parses nested, flat, and fallback error responses", async () => {
    wxMock.request.mockImplementationOnce((options) => {
      options.success?.({
        data: { error: { code: "ADDRESS_REQUIRED", message: "请先设置地址" } },
        statusCode: 400,
      });
    });

    await expect(request("/v1/sitters/match")).rejects.toMatchObject({
      code: "ADDRESS_REQUIRED",
      message: "请先设置地址",
      statusCode: 400,
    });

    wxMock.request.mockImplementationOnce((options) => {
      options.success?.({
        data: { code: "VALIDATION_ERROR", message: "参数无效" },
        statusCode: 400,
      });
    });

    await expect(request("/v1/tasks")).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
      message: "参数无效",
      statusCode: 400,
    });

    wxMock.request.mockImplementationOnce((options) => {
      options.success?.({
        data: "bad gateway",
        statusCode: 502,
      });
    });

    await expect(request("/v1/tasks")).rejects.toMatchObject({
      message: "请求失败（502）",
      statusCode: 502,
    });
  });

  it("retries once on 401 after clearing session and stops if retry fails", async () => {
    app.ensureAuth
      .mockResolvedValueOnce("expired-token")
      .mockResolvedValueOnce("fresh-token");
    wxMock.request
      .mockImplementationOnce((options) => {
        options.success?.({
          data: { error: { code: "UNAUTHORIZED", message: "未登录" } },
          statusCode: 401,
        });
      })
      .mockImplementationOnce((options) => {
        options.success?.({
          data: { data: { id: "u1" } },
          statusCode: 200,
        });
      });

    const result = await request("/v1/auth/me");

    expect(result).toEqual({ id: "u1" });
    expect(app.clearSession).toHaveBeenCalledTimes(1);
    expect(app.ensureAuth).toHaveBeenNthCalledWith(2, true);
    expect(wxMock.request).toHaveBeenLastCalledWith(
      expect.objectContaining({
        header: {
          Authorization: "Bearer fresh-token",
          "content-type": "application/json",
        },
      }),
    );
  });

  it("does not retry 401 when auth is disabled and surfaces network errors", async () => {
    wxMock.request.mockImplementationOnce((options) => {
      options.success?.({
        data: { error: { code: "UNAUTHORIZED", message: "拒绝访问" } },
        statusCode: 401,
      });
    });

    await expect(request("/v1/public", { auth: false })).rejects.toMatchObject({
      statusCode: 401,
    });
    expect(app.clearSession).not.toHaveBeenCalled();

    wxMock.request.mockImplementationOnce((options) => {
      options.fail?.({ errMsg: "" });
    });

    await expect(request("/v1/auth/me")).rejects.toThrow(
      "无法连接后端服务，请稍后重试",
    );
  });

  it("uploads files, parses JSON response, and retries once on 401", async () => {
    app.ensureAuth
      .mockResolvedValueOnce("stale-token")
      .mockResolvedValueOnce("fresh-token");
    wxMock.uploadFile
      .mockImplementationOnce((options) => {
        options.success?.({
          data: JSON.stringify({
            error: { code: "UNAUTHORIZED", message: "会话已过期" },
          }),
          statusCode: 401,
        });
      })
      .mockImplementationOnce((options) => {
        options.success?.({
          data: JSON.stringify({
            data: {
              path: "storage:kg2abc",
              storageId: "kg2abc",
              url: "https://api.homepet.cn/api/storage/kg2abc",
            },
          }),
          statusCode: 200,
        });
      });

    const uploaded = await upload("wxfile://photo.jpg");

    expect(uploaded).toEqual({
      path: "storage:kg2abc",
      storageId: "kg2abc",
      url: "https://api.homepet.cn/api/storage/kg2abc",
    });
    expect(app.clearSession).toHaveBeenCalledTimes(1);
    expect(wxMock.uploadFile).toHaveBeenLastCalledWith(
      expect.objectContaining({
        filePath: "wxfile://photo.jpg",
        header: { Authorization: "Bearer fresh-token" },
        name: "file",
        url: "https://site.homepet.cn/v1/uploads",
      }),
    );
  });

  it("handles invalid JSON, non-401 upload errors, and upload network failures", async () => {
    wxMock.uploadFile.mockImplementationOnce((options) => {
      options.success?.({
        data: "{not-json",
        statusCode: 200,
      });
    });

    await expect(upload("wxfile://broken.jpg")).rejects.toThrow(
      "上传响应格式不正确",
    );

    wxMock.uploadFile.mockImplementationOnce((options) => {
      options.success?.({
        data: { error: { code: "UPLOAD_ERROR", message: "图片不能超过 8MB" } },
        statusCode: 400,
      });
    });

    await expect(upload("wxfile://big.jpg")).rejects.toMatchObject({
      code: "UPLOAD_ERROR",
      message: "图片不能超过 8MB",
      statusCode: 400,
    });

    wxMock.uploadFile.mockImplementationOnce((options) => {
      options.fail?.({});
    });

    await expect(upload("wxfile://offline.jpg")).rejects.toThrow(
      "图片上传失败",
    );
  });

  it("extracts typed error codes, status codes, and fallback messages safely", () => {
    const apiErr = createApiError("失败原因", 422, "INVALID_INPUT");
    expect(apiErr.message).toBe("失败原因");
    expect(getErrorCode(apiErr)).toBe("INVALID_INPUT");
    expect(getErrorStatusCode(apiErr)).toBe(422);
    expect(getErrorMessage(apiErr)).toBe("失败原因");

    expect(getErrorCode({ code: "RATE_LIMITED" })).toBe("RATE_LIMITED");
    expect(getErrorCode(null)).toBeUndefined();
    expect(getErrorStatusCode({ statusCode: 503 })).toBe(503);
    expect(getErrorStatusCode("boom")).toBeUndefined();
    expect(getErrorMessage({ message: "自定义消息" })).toBe("自定义消息");
    expect(getErrorMessage(null, "默认兜底")).toBe("默认兜底");
    expect(getErrorMessage({})).toBe("操作失败");

    expect(
      errorFromResponse({ data: "oops", statusCode: 500 }, "登录失败"),
    ).toMatchObject({
      message: "登录失败（500）",
      statusCode: 500,
    });
  });

  it("validates records, arrays, auth profiles, requestData, and upload payloads", async () => {
    expect(isRecord({ ok: true })).toBe(true);
    expect(isRecord(null)).toBe(false);
    expect(isRecord([])).toBe(false);

    expect(expectArray([1, 2])).toEqual([1, 2]);
    expect(() => expectArray("not-array")).toThrow("响应格式不正确");
    expect(() => expectArray({}, "自定义数组错误")).toThrow("自定义数组错误");

    expect(
      parseAuthProfile({ avatar: "https://a.test/1.png", name: "小橘" }),
    ).toEqual({
      avatar: "https://a.test/1.png",
      name: "小橘",
    });
    expect(parseAuthProfile({ avatar: null, name: null })).toEqual({
      avatar: null,
      name: null,
    });
    expect(() => parseAuthProfile(null)).toThrow("用户资料格式不正确");
    expect(() => parseAuthProfile({ avatar: 123 })).toThrow(
      "用户资料格式不正确",
    );
    expect(() => parseAuthProfile({ name: 123 })).toThrow("用户资料格式不正确");

    wxMock.request.mockImplementationOnce((options) => {
      options.success?.({
        data: { data: { id: "u1", name: "小橘" } },
        statusCode: 200,
      });
    });

    const profile = await requestData("/v1/auth/me", parseAuthProfile);
    expect(profile).toEqual({ id: "u1", name: "小橘" });

    wxMock.uploadFile.mockImplementationOnce((options) => {
      options.success?.({
        data: JSON.stringify({
          data: {
            filename: "cat.jpg",
            mimeType: "image/jpeg",
            path: "storage:kg2full",
            size: 1024,
            storageId: "kg2full",
            url: "https://api.homepet.cn/api/storage/kg2full",
          },
        }),
        statusCode: 200,
      });
    });

    await expect(upload("wxfile://cat.jpg")).resolves.toEqual({
      filename: "cat.jpg",
      mimeType: "image/jpeg",
      path: "storage:kg2full",
      size: 1024,
      storageId: "kg2full",
      url: "https://api.homepet.cn/api/storage/kg2full",
    });

    wxMock.uploadFile.mockImplementationOnce((options) => {
      options.success?.({
        data: JSON.stringify({
          data: {
            path: "storage:kg2min",
            url: "https://api.homepet.cn/api/storage/kg2min",
          },
        }),
        statusCode: 200,
      });
    });

    await expect(upload("wxfile://min.jpg")).resolves.toEqual({
      path: "storage:kg2min",
      url: "https://api.homepet.cn/api/storage/kg2min",
    });

    wxMock.uploadFile.mockImplementationOnce((options) => {
      options.success?.({
        data: JSON.stringify({ data: { path: "only-path" } }),
        statusCode: 200,
      });
    });

    await expect(upload("wxfile://invalid-shape.jpg")).rejects.toThrow(
      "上传响应格式不正确",
    );

    wxMock.uploadFile.mockImplementationOnce((options) => {
      options.success?.({
        data: JSON.stringify({
          data: {
            mimeType: "video/mp4",
            path: "storage:vid01",
            url: "https://api.homepet.cn/api/storage/vid01",
          },
        }),
        statusCode: 200,
      });
    });

    await expect(uploadVideo("wxfile://intro.mp4")).resolves.toEqual({
      mimeType: "video/mp4",
      path: "storage:vid01",
      url: "https://api.homepet.cn/api/storage/vid01",
    });
    expect(wxMock.uploadFile).toHaveBeenLastCalledWith(
      expect.objectContaining({
        timeout: 60000,
        url: "https://site.homepet.cn/v1/uploads/video",
      }),
    );

    wxMock.uploadFile.mockImplementationOnce((options) => {
      options.fail?.({});
    });
    await expect(uploadVideo("wxfile://broken.mp4")).rejects.toThrow(
      "视频上传失败",
    );
  });
});
