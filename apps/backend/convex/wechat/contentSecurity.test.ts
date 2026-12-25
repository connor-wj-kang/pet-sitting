import { afterEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";

import type { Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import type { FetchLike } from "./client";

import { computeWeChatSignature } from "../community/actions";
import {
  assertTextContentSafe,
  CONTENT_VIOLATION_MESSAGE,
  findLocalBlockedTerms,
  isDeliverableWeChatOpenId,
  isWeChatContentSecurityEnabled,
  joinContentFields,
  parseContentScene,
  WECHAT_CONTENT_SCENE,
} from "../lib/contentSecurity";
import {
  createTestConvex,
  createTestUserSession,
  expectConvexError,
} from "../test.setup";
import { resolveOwnedStorageId } from "../uploads/model";
import {
  checkWeChatImageSync,
  checkWeChatTextContent,
  mapSuggestToTextVerdict,
  MAX_IMG_SEC_CHECK_BYTES,
  submitWeChatMediaAsync,
} from "./actions";

const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

const BASE_CONFIG = {
  apiBaseUrl: "https://wx.test",
  appId: "wx-sec-app",
  appSecret: "wx-sec-secret",
};

const apiErrorBodySchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
  }),
});

const uploadSuccessBodySchema = z.object({
  data: z.object({
    path: z.string(),
    storageId: z.string(),
    url: z.string(),
  }),
});

const jsonResponse = (payload: unknown, status = 200): Response =>
  new Response(JSON.stringify(payload), {
    headers: { "Content-Type": "application/json" },
    status,
  });

const createUploadInit = (
  token: string,
  file: Blob,
  filename: string,
  scene?: string,
): RequestInit => {
  const form = new FormData();
  form.append("file", file, filename);

  if (scene !== undefined) {
    form.append("scene", scene);
  }

  return {
    body: form,
    headers: {
      Authorization: `Bearer ${token}`,
    },
    method: "POST",
  };
};

describe("wechat content security primitives", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  test("evaluates env defaults, scenes, openId deliverability, and local blocked terms", () => {
    vi.stubEnv("WECHAT_APP_ID", "");
    vi.stubEnv("WECHAT_APP_SECRET", "");
    vi.stubEnv("UGC_MACHINE_REVIEW_ENABLED", "");
    expect(isWeChatContentSecurityEnabled()).toBe(false);

    vi.stubEnv("WECHAT_APP_ID", "wx-app");
    vi.stubEnv("WECHAT_APP_SECRET", "wx-sec");
    expect(isWeChatContentSecurityEnabled()).toBe(true);

    vi.stubEnv("UGC_MACHINE_REVIEW_ENABLED", "false");
    expect(isWeChatContentSecurityEnabled()).toBe(false);

    expect(isDeliverableWeChatOpenId("wx_real_openid")).toBe(true);
    expect(isDeliverableWeChatOpenId("dev:local_user")).toBe(false);
    expect(isDeliverableWeChatOpenId("   ")).toBe(false);

    expect(parseContentScene("1")).toBe(WECHAT_CONTENT_SCENE.PROFILE);
    expect(parseContentScene("2")).toBe(WECHAT_CONTENT_SCENE.COMMENT);
    expect(parseContentScene("3")).toBe(WECHAT_CONTENT_SCENE.FORUM);
    expect(parseContentScene("4")).toBe(WECHAT_CONTENT_SCENE.SOCIAL_LOG);
    expect(parseContentScene("99")).toBe(WECHAT_CONTENT_SCENE.FORUM);
    expect(parseContentScene(undefined, WECHAT_CONTENT_SCENE.PROFILE)).toBe(
      WECHAT_CONTENT_SCENE.PROFILE,
    );

    expect(joinContentFields(["  hello ", undefined, null, " ", "world"])).toBe(
      "hello\nworld",
    );
    expect(findLocalBlockedTerms("包含赌博字样")).toContain("赌博");
    expect(findLocalBlockedTerms("包含自定义词", ["自定义词"])).toContain(
      "自定义词",
    );
    expect(findLocalBlockedTerms("   ")).toEqual([]);
    expect(mapSuggestToTextVerdict("pass")).toBe("PASS");
    expect(mapSuggestToTextVerdict("review")).toBe("REVIEW");
    expect(mapSuggestToTextVerdict("risky")).toBe("RISKY");
    expect(mapSuggestToTextVerdict("other")).toBe("UNKNOWN");
  });

  test("runs checkWeChatTextContent, checkWeChatImageSync with token retry, and submitWeChatMediaAsync", async () => {
    const t = createTestConvex();
    const now = Date.now();
    const ctx: Pick<ActionCtx, "runMutation" | "runQuery"> = {
      runMutation: t.mutation.bind(t) as ActionCtx["runMutation"],
      runQuery: t.query.bind(t) as ActionCtx["runQuery"],
    };

    const textFetch = vi.fn<FetchLike>(async (input) => {
      const url = typeof input === "string" ? input : input.toString();

      if (url.includes("/cgi-bin/stable_token")) {
        return jsonResponse({ access_token: "tok-text", expires_in: 7200 });
      }

      return jsonResponse({
        errcode: 0,
        errmsg: "ok",
        result: { label: 20001, suggest: "risky" },
        trace_id: "t-text-1",
      });
    });

    expect(
      await checkWeChatTextContent(
        ctx,
        BASE_CONFIG,
        { content: "测试敏感文本", openId: "wx_u1", scene: 2 },
        now,
        textFetch,
      ),
    ).toEqual({ verdict: "RISKY" });

    const err87014Fetch = vi.fn<FetchLike>(async () =>
      jsonResponse({ errcode: 87014, errmsg: "risky content" }),
    );
    expect(
      await checkWeChatTextContent(
        ctx,
        BASE_CONFIG,
        { content: "违规", openId: "wx_u1", scene: 99 },
        now,
        err87014Fetch,
      ),
    ).toEqual({ verdict: "RISKY" });

    const failedTextFetch = vi.fn<FetchLike>(async () =>
      jsonResponse({ errcode: 61010, errmsg: "expired openid" }),
    );
    await expect(
      checkWeChatTextContent(
        ctx,
        BASE_CONFIG,
        { content: "正常", openId: "wx_u1", scene: 1 },
        now,
        failedTextFetch,
      ),
    ).rejects.toThrow(/61010/);

    let imgAttempts = 0;
    const imgRetryFetch = vi.fn<FetchLike>(async (input) => {
      const url = typeof input === "string" ? input : input.toString();

      if (url.includes("/cgi-bin/stable_token")) {
        return jsonResponse({
          access_token: "tok-refreshed",
          expires_in: 7200,
        });
      }

      imgAttempts += 1;

      if (imgAttempts === 1) {
        return jsonResponse({ errcode: 42001, errmsg: "expired token" });
      }

      return jsonResponse({ errcode: 87014, errmsg: "risky image" });
    });

    expect(
      await checkWeChatImageSync(
        ctx,
        BASE_CONFIG,
        {
          blob: new Blob([PNG_BYTES], { type: "image/png" }),
          filename: "test.png",
          mimeType: "image/png",
        },
        now,
        imgRetryFetch,
      ),
    ).toEqual({ verdict: "RISKY" });
    expect(imgAttempts).toBe(2);

    expect(
      await checkWeChatImageSync(
        ctx,
        BASE_CONFIG,
        {
          blob: new Blob([new Uint8Array(MAX_IMG_SEC_CHECK_BYTES + 1)], {
            type: "image/png",
          }),
          filename: "large.png",
          mimeType: "image/png",
        },
        now,
        imgRetryFetch,
      ),
    ).toEqual({ verdict: "SKIPPED" });

    expect(
      await checkWeChatImageSync(
        ctx,
        BASE_CONFIG,
        {
          blob: new Blob([PNG_BYTES], { type: "image/webp" }),
          filename: "pic.webp",
          mimeType: "image/webp",
        },
        now,
        imgRetryFetch,
      ),
    ).toEqual({ verdict: "SKIPPED" });

    const mediaFetch = vi.fn<FetchLike>(async () =>
      jsonResponse({ errcode: 0, errmsg: "ok", trace_id: "media-trace-1" }),
    );
    expect(
      await submitWeChatMediaAsync(
        ctx,
        BASE_CONFIG,
        {
          mediaUrl: "https://api.homepet.cn/storage/pic.png",
          openId: "wx_u1",
          scene: 3,
        },
        now,
        mediaFetch,
      ),
    ).toEqual({ ok: true, traceId: "media-trace-1" });
  });

  test("assertTextContentSafe blocks risky/review text and skips gracefully when unconfigured", async () => {
    vi.stubEnv("WECHAT_APP_ID", "");
    vi.stubEnv("WECHAT_APP_SECRET", "");

    const noopRunAction = vi.fn();

    expect(
      await assertTextContentSafe(
        { runAction: noopRunAction },
        { fields: ["  "], openId: "wx_1", scene: WECHAT_CONTENT_SCENE.PROFILE },
      ),
    ).toEqual({ verdict: "PASS" });

    await expectConvexError(
      assertTextContentSafe(
        { runAction: noopRunAction },
        {
          fields: ["包含色情内容"],
          openId: "wx_1",
          scene: WECHAT_CONTENT_SCENE.PROFILE,
        },
      ),
      { code: "VALIDATION_ERROR", message: CONTENT_VIOLATION_MESSAGE },
    );

    expect(
      await assertTextContentSafe(
        { runAction: noopRunAction },
        {
          fields: ["正常文本"],
          openId: "wx_1",
          scene: WECHAT_CONTENT_SCENE.PROFILE,
        },
      ),
    ).toEqual({ verdict: "SKIPPED" });
    expect(noopRunAction).not.toHaveBeenCalled();

    vi.stubEnv("WECHAT_APP_ID", "wx-app");
    vi.stubEnv("WECHAT_APP_SECRET", "wx-sec");

    const reviewRunAction = vi
      .fn()
      .mockResolvedValue({ verdict: "REVIEW" as const });

    expect(
      await assertTextContentSafe(
        { runAction: reviewRunAction },
        {
          fields: ["待人工复核"],
          openId: "wx_1",
          scene: WECHAT_CONTENT_SCENE.FORUM,
          throwOnReview: false,
        },
      ),
    ).toEqual({ verdict: "REVIEW" });

    await expectConvexError(
      assertTextContentSafe(
        { runAction: reviewRunAction },
        {
          fields: ["待复核立即拦截"],
          openId: "wx_1",
          scene: WECHAT_CONTENT_SCENE.PROFILE,
          throwOnReview: true,
        },
      ),
      { code: "VALIDATION_ERROR", message: CONTENT_VIOLATION_MESSAGE },
    );
  });
});

describe("HTTP upload and publish endpoints content security enforcement", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  test("POST /v1/uploads blocks risky images synchronously via img_sec_check and purges storage via async media_check_async callback", async () => {
    vi.stubEnv("WECHAT_APP_ID", "wx-live");
    vi.stubEnv("WECHAT_APP_SECRET", "wx-secret");
    vi.stubEnv("WECHAT_CONTENT_SECURITY_API_BASE_URL", "https://wx.mock");
    vi.stubEnv("WECHAT_CONTENT_SECURITY_TOKEN", "cb-token");
    vi.stubEnv("WECHAT_CONTENT_SECURITY_AES_KEY", "");

    const t = createTestConvex();
    const { token, userId } = await createTestUserSession(t, {
      user: { openId: "wx_reviewer_openid" },
    });

    let imgRisky = true;
    const fetchMock = vi.fn<FetchLike>(async (input) => {
      const url = typeof input === "string" ? input : input.toString();

      if (url.includes("/cgi-bin/stable_token")) {
        return jsonResponse({ access_token: "tok-live", expires_in: 7200 });
      }

      if (url.includes("/wxa/img_sec_check")) {
        return jsonResponse(
          imgRisky
            ? { errcode: 87014, errmsg: "risky" }
            : { errcode: 0, errmsg: "ok" },
        );
      }

      if (url.includes("/wxa/media_check_async")) {
        return jsonResponse({
          errcode: 0,
          errmsg: "ok",
          trace_id: "upload-trace-001",
        });
      }

      throw new Error(`Unexpected fetch URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const rejectedRes = await t.fetch(
      "/v1/uploads",
      createUploadInit(token, new Blob([PNG_BYTES]), "bad.png", "1"),
    );
    expect(rejectedRes.status).toBe(400);
    const rejectedBody = apiErrorBodySchema.parse(await rejectedRes.json());
    expect(rejectedBody.error.code).toBe("VALIDATION_ERROR");
    expect(rejectedBody.error.message).toBe(CONTENT_VIOLATION_MESSAGE);

    const uploadsAfterReject = await t.run(async (ctx) => {
      return await ctx.db.query("uploads").take(10);
    });
    expect(uploadsAfterReject).toHaveLength(0);

    imgRisky = false;
    const acceptedRes = await t.fetch(
      "/v1/uploads",
      createUploadInit(token, new Blob([PNG_BYTES]), "ok.png", "3"),
    );
    expect(acceptedRes.status).toBe(200);
    const acceptedBody = uploadSuccessBodySchema.parse(
      await acceptedRes.json(),
    );
    const storageId = acceptedBody.data.storageId as Id<"_storage">;

    const storedUpload = await t.run(async (ctx) => {
      return await ctx.db
        .query("uploads")
        .withIndex("by_security_trace_id", (q) =>
          q.eq("securityTraceId", "upload-trace-001"),
        )
        .unique();
    });
    expect(storedUpload?.securityStatus).toBe("PENDING");

    const nowSec = Math.floor(Date.now() / 1000);
    const timestamp = String(nowSec);
    const nonce = "nonce-upload-1";
    const signature = await computeWeChatSignature(
      "cb-token",
      timestamp,
      nonce,
    );
    const callbackRes = await t.fetch(
      `/v1/wechat/content-security/notify?signature=${signature}&timestamp=${timestamp}&nonce=${nonce}`,
      {
        body: JSON.stringify({
          appid: "wx-live",
          errcode: 0,
          errmsg: "ok",
          Event: "wxa_media_check",
          MsgType: "event",
          result: { label: 20002, suggest: "risky" },
          trace_id: "upload-trace-001",
        }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      },
    );
    expect(callbackRes.status).toBe(200);
    expect(await callbackRes.text()).toBe("success");

    await t.run(async (ctx) => {
      const updated = await ctx.db
        .query("uploads")
        .withIndex("by_storage_id", (q) => q.eq("storageId", storageId))
        .unique();
      expect(updated?.securityStatus).toBe("RISKY");
      expect(await ctx.db.system.get("_storage", storageId)).toBeNull();

      await expectConvexError(
        resolveOwnedStorageId(ctx, acceptedBody.data.path, userId),
        { code: "VALIDATION_ERROR", message: CONTENT_VIOLATION_MESSAGE },
      );
    });
  });

  test("enforces synchronous msg_sec_check across community (public + private), profile, pets, address, sitter card/reports, tasks, and verification", async () => {
    vi.stubEnv("WECHAT_APP_ID", "wx-live");
    vi.stubEnv("WECHAT_APP_SECRET", "wx-secret");
    vi.stubEnv("WECHAT_CONTENT_SECURITY_API_BASE_URL", "https://wx.mock");

    const t = createTestConvex();
    const { token } = await createTestUserSession(t, {
      user: {
        isSitter: true,
        openId: "wx_reviewer_text_openid",
        ownerVerified: true,
        studentStatus: "VERIFIED",
        studentVerified: true,
      },
    });

    const calledScenes: number[] = [];
    const fetchMock = vi.fn<FetchLike>(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();

      if (url.includes("/cgi-bin/stable_token")) {
        return jsonResponse({ access_token: "tok-msg", expires_in: 7200 });
      }

      if (url.includes("/wxa/msg_sec_check")) {
        const rawBody = typeof init?.body === "string" ? init.body : "{}";
        const parsed = z
          .object({ content: z.string(), scene: z.number() })
          .parse(JSON.parse(rawBody));
        calledScenes.push(parsed.scene);

        return jsonResponse({
          errcode: 0,
          errmsg: "ok",
          result: { label: 20001, suggest: "risky" },
          trace_id: "msg-trace",
        });
      }

      throw new Error(`Unexpected fetch URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const postJson = async (path: string, body: Record<string, unknown>) =>
      await t.fetch(path, {
        body: JSON.stringify(body),
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        method: "POST",
      });

    const cases: Array<{
      body: Record<string, unknown>;
      expectedScene: number;
      path: string;
    }> = [
      {
        body: { content: "特3456书违规公开测试", visibility: "PUBLIC" },
        expectedScene: WECHAT_CONTENT_SCENE.FORUM,
        path: "/v1/community/posts",
      },
      {
        body: { content: "特3456书违规私密测试", visibility: "PRIVATE" },
        expectedScene: WECHAT_CONTENT_SCENE.SOCIAL_LOG,
        path: "/v1/community/posts",
      },
      {
        body: { name: "违规昵称测试" },
        expectedScene: WECHAT_CONTENT_SCENE.PROFILE,
        path: "/v1/profile",
      },
      {
        body: {
          community: "违规小区",
          detail: "1号楼",
          latitude: 40.05,
          longitude: 116.28,
        },
        expectedScene: WECHAT_CONTENT_SCENE.PROFILE,
        path: "/v1/owner/address",
      },
      {
        body: { breed: "英短", name: "违规宠物名", species: "CAT" },
        expectedScene: WECHAT_CONTENT_SCENE.PROFILE,
        path: "/v1/pets",
      },
      {
        body: { intro: "违规宠护师简介" },
        expectedScene: WECHAT_CONTENT_SCENE.PROFILE,
        path: "/v1/sitter/profile",
      },
      {
        body: { intro: "违规公开名片简介", sitterTags: ["违规标签"] },
        expectedScene: WECHAT_CONTENT_SCENE.PROFILE,
        path: "/v1/sitter/card",
      },
      {
        body: {
          checkItems: ["已喂食"],
          note: "违规照护留言",
          petName: "布丁",
        },
        expectedScene: WECHAT_CONTENT_SCENE.FORUM,
        path: "/v1/sitter/reports",
      },
      {
        body: {
          budgetFen: 6000,
          community: "测试小区",
          latitude: 40.05,
          longitude: 116.28,
          mode: "BIDDING",
          note: "违规任务备注",
          serviceDate: "2030-06-16",
          services: ["添粮换水"],
          timeWindow: "10:00-11:00",
        },
        expectedScene: WECHAT_CONTENT_SCENE.FORUM,
        path: "/v1/tasks",
      },
      {
        body: { message: "违规应标留言" },
        expectedScene: WECHAT_CONTENT_SCENE.COMMENT,
        path: "/v1/tasks/fake_id/bids",
      },
      {
        body: { content: "违规订单聊天" },
        expectedScene: WECHAT_CONTENT_SCENE.COMMENT,
        path: "/v1/orders/fake_id/messages",
      },
      {
        body: { comment: "违规评价内容", stars: 5 },
        expectedScene: WECHAT_CONTENT_SCENE.COMMENT,
        path: "/v1/orders/fake_id/rate",
      },
      {
        body: { description: "违规申诉内容" },
        expectedScene: WECHAT_CONTENT_SCENE.COMMENT,
        path: "/v1/orders/fake_id/disputes",
      },
      {
        body: {
          enrollmentYear: 2024,
          major: "违规专业",
          realName: "张三",
          school: "测试大学",
        },
        expectedScene: WECHAT_CONTENT_SCENE.PROFILE,
        path: "/v1/student/verification",
      },
    ];

    for (const item of cases) {
      const res = await postJson(item.path, item.body);
      expect(res.status).toBe(400);
      const parsed = apiErrorBodySchema.parse(await res.json());
      expect(parsed.error.code).toBe("VALIDATION_ERROR");
      expect(parsed.error.message).toBe(CONTENT_VIOLATION_MESSAGE);
    }

    expect(calledScenes).toEqual(cases.map((item) => item.expectedScene));
  });
});
