import { afterEach, describe, expect, test, vi } from "vitest";

import type { Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import type { FetchLike } from "../wechat/client";

import { internal } from "../_generated/api";
import { createTestConvex, createTestUserSession } from "../test.setup";
import {
  buildMomentModerationUserPrompt,
  callWeChatSecurityApi,
  checkWeChatText,
  getWeChatSecurityClientConfigFromEnv,
  hasWeChatCallbackConfigFromEnv,
  moderateMomentWithZhipu,
  submitWeChatImages,
} from "./actions";

const VALID_ENCODING_AES_KEY = "MTIzNDU2Nzg5MDEyMzQ1Njc4OTAxMjM0NTY3ODkwMTI";

const jsonResponse = (body: unknown, status = 200): Response => {
  return new Response(JSON.stringify(body), {
    headers: { "Content-Type": "application/json" },
    status,
  });
};

const readRequestBody = (init?: RequestInit): string => {
  if (typeof init?.body !== "string") {
    throw new Error("Expected string request body");
  }

  return init.body;
};

describe("community/actions V8 WeChat security & ZhipuAI helpers", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  test("reads security client and callback config flags from env", () => {
    vi.stubEnv("WECHAT_APP_ID", "");
    vi.stubEnv("WECHAT_APP_SECRET", "");
    vi.stubEnv("WECHAT_CONTENT_SECURITY_TOKEN", "");
    vi.stubEnv("WECHAT_CONTENT_SECURITY_AES_KEY", "");

    expect(getWeChatSecurityClientConfigFromEnv()).toBeNull();
    expect(hasWeChatCallbackConfigFromEnv()).toBe(false);

    vi.stubEnv("WECHAT_APP_ID", "wx-app");
    vi.stubEnv("WECHAT_APP_SECRET", "wx-secret");
    vi.stubEnv(
      "WECHAT_CONTENT_SECURITY_API_BASE_URL",
      "https://mock.wechat.test///",
    );
    vi.stubEnv("WECHAT_CONTENT_SECURITY_TOKEN", "cb-token");

    expect(getWeChatSecurityClientConfigFromEnv()).toEqual({
      apiBaseUrl: "https://mock.wechat.test",
      appId: "wx-app",
      appSecret: "wx-secret",
      scene: 3,
    });
    expect(hasWeChatCallbackConfigFromEnv()).toBe(true);

    vi.stubEnv("WECHAT_CONTENT_SECURITY_AES_KEY", "bad-key");
    expect(hasWeChatCallbackConfigFromEnv()).toBe(false);

    vi.stubEnv("WECHAT_CONTENT_SECURITY_AES_KEY", VALID_ENCODING_AES_KEY);
    expect(hasWeChatCallbackConfigFromEnv()).toBe(true);
  });

  test("builds moderation prompt and runs text/vision moderation via ZhipuAI", async () => {
    const emptyModPrompt = buildMomentModerationUserPrompt({
      content: "   ",
      imageCount: 1,
      milestoneText: "",
      mood: "DAILY",
      petName: "",
    });

    expect(emptyModPrompt).toContain("（无文字，纯图片分享）");
    expect(emptyModPrompt).toContain("未填写");

    const zhipuConfig = {
      apiKey: "k",
      endpoint: "https://zhipu.test/chat",
      textModel: "glm-4-flash",
      visionModel: "glm-4v-flash",
    };

    let capturedVisionContentLength = 0;
    const visionOut = await moderateMomentWithZhipu(
      zhipuConfig,
      {
        content: "年糕过生日啦",
        imageCount: 5,
        milestoneText: "2岁",
        mood: "BIRTHDAY",
        petName: "年糕",
      },
      [
        "https://img.test/1.jpg",
        "https://img.test/2.jpg",
        "https://img.test/3.jpg",
        "data:image/jpeg;base64,AAAA",
        "https://img.test/5.jpg",
        "/local/ignored.jpg",
      ],
      async (_url, init) => {
        const body = JSON.parse(readRequestBody(init)) as {
          messages: { content: unknown }[];
          model: string;
        };
        const userContent = body.messages[1]?.content;

        capturedVisionContentLength = Array.isArray(userContent)
          ? userContent.length
          : 0;

        return jsonResponse({
          choices: [
            {
              message: {
                content:
                  '{"decision":"APPROVE","riskLevel":"LOW","reason":"正常生日记录","userFacingNote":""}',
              },
            },
          ],
        });
      },
    );

    expect(visionOut).toEqual({
      decision: "APPROVE",
      model: "glm-4v-flash",
      reason: "正常生日记录",
      riskLevel: "LOW",
      userFacingNote: "",
    });
    expect(capturedVisionContentLength).toBe(5);

    const textOnlyMod = await moderateMomentWithZhipu(
      zhipuConfig,
      {
        content: "可疑内容",
        imageCount: 0,
        milestoneText: "",
        mood: "DAILY",
        petName: "",
      },
      [],
      async () =>
        jsonResponse({
          choices: [
            {
              message: {
                content:
                  '{"decision":"UNKNOWN_VAL","riskLevel":"WEIRD","reason":"拿不准","userFacingNote":""}',
              },
            },
          ],
        }),
    );

    expect(textOnlyMod).toEqual({
      decision: "MANUAL_REVIEW",
      model: "glm-4-flash",
      reason: "拿不准",
      riskLevel: "MEDIUM",
      userFacingNote: "",
    });
  });

  test("handles msg_sec_check and media_check_async via shared wechat/client", async () => {
    let cachedToken: null | { accessToken: string; expiresAt: number } = null;
    const mockCtx: Pick<ActionCtx, "runMutation" | "runQuery"> = {
      runMutation: vi.fn(async (_ref, rawArgs) => {
        const args = rawArgs as Record<string, unknown>;

        if ("expiresAt" in args) {
          cachedToken = {
            accessToken: String(args.accessToken),
            expiresAt: Number(args.expiresAt),
          };
        } else if (
          cachedToken !== null &&
          cachedToken.accessToken === String(args.accessToken)
        ) {
          cachedToken = null;
        }

        return null;
      }) as ActionCtx["runMutation"],
      runQuery: vi.fn(async () => cachedToken),
    };
    const config = {
      apiBaseUrl: "https://wx.test",
      appId: "wx-id",
      appSecret: "wx-sec",
      scene: 3,
    };
    const now = 1_800_000_000_000;
    let tokenCalls = 0;
    let msgCalls = 0;

    const retryFetch: FetchLike = async (url) => {
      const target = String(url);

      if (target.includes("/cgi-bin/token")) {
        tokenCalls += 1;

        return jsonResponse({
          access_token: `tok-${String(tokenCalls)}`,
          expires_in: tokenCalls === 1 ? 0 : 7200,
        });
      }

      if (target.includes("/wxa/msg_sec_check")) {
        msgCalls += 1;

        if (msgCalls === 1) {
          return jsonResponse({ errcode: 40001, errmsg: "expired token" });
        }

        return jsonResponse({
          errcode: 87014,
          errmsg: "risky",
          trace_id: "trace-87014",
        });
      }

      return jsonResponse({ errcode: 0, trace_id: "trace-img-1" });
    };

    const textResult = await checkWeChatText(
      mockCtx,
      config,
      "openid-1",
      "测试内容",
      now,
      retryFetch,
    );

    expect(textResult).toEqual({
      label: 0,
      suggest: "risky",
      traceId: "trace-87014",
    });
    expect(tokenCalls).toBe(2);

    const imagesResult = await submitWeChatImages(
      mockCtx,
      config,
      "openid-1",
      ["https://cdn.test/a.jpg"],
      now,
      retryFetch,
    );

    expect(imagesResult).toEqual([
      { traceId: "trace-img-1", url: "https://cdn.test/a.jpg" },
    ]);
    expect(tokenCalls).toBe(2);

    await expect(
      submitWeChatImages(
        mockCtx,
        config,
        "openid-1",
        ["https://cdn.test/bad.jpg"],
        now,
        async () => jsonResponse({ errcode: 99, errmsg: "bad media" }),
      ),
    ).rejects.toThrow(/media_check_async: 99/);

    await expect(
      submitWeChatImages(
        mockCtx,
        config,
        "openid-1",
        ["https://cdn.test/empty.jpg"],
        now,
        async () => jsonResponse({ errcode: 0, trace_id: "" }),
      ),
    ).rejects.toThrow(/empty trace id/);

    await expect(
      checkWeChatText(mockCtx, config, "openid-1", "err", now, async () =>
        jsonResponse({ errcode: 50000, errmsg: "boom" }),
      ),
    ).rejects.toThrow(/msg_sec_check: 50000/);

    cachedToken = { accessToken: "live", expiresAt: now + 3_600_000 };
    await expect(
      callWeChatSecurityApi(
        mockCtx,
        config,
        "/wxa/msg_sec_check",
        {},
        now,
        async () => new Response("bad", { status: 503 }),
      ),
    ).rejects.toThrow(/HTTP 503/);
  });
});

describe("community/actions V8 internalActions end-to-end with convex-test", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  test("executes runMachineReview across missing post, missing creds, text failure, image submission, and fallbacks", async () => {
    const nowMs = 1_800_000_000_000;

    vi.setSystemTime(nowMs - 10 * 24 * 60 * 60 * 1000);
    const t = createTestConvex();
    const olderUser = await createTestUserSession(t, {
      now: nowMs - 10 * 24 * 60 * 60 * 1000,
    });

    vi.setSystemTime(nowMs);
    const { openId, userId } = await createTestUserSession(t, { now: nowMs });
    const warnSpy = vi
      .spyOn(console, "warn")
      .mockImplementation(() => undefined);

    const { deletedPostId, storageId } = await t.run(async (ctx) => {
      const id = await ctx.storage.store(
        new Blob(["img"], { type: "image/jpeg" }),
      );

      await ctx.db.insert("uploads", {
        mimeType: "image/jpeg",
        originalName: "dog.jpg",
        ownerId: userId,
        sizeBytes: 3,
        storageId: id,
      });

      const tempPost = await ctx.db.insert("communityPosts", {
        authorId: userId,
        content: "temp",
        hugCount: 0,
        imageStorageIds: [],
        imageUrls: [],
        milestoneText: "",
        moderationReason: "",
        moderationRisk: "LOW",
        moderationStatus: "PENDING",
        mood: "DAILY",
        petBreed: "",
        petName: "",
        reviewedAt: null,
        reviewedBy: "",
        reviewNote: "",
        riskPriority: 2,
        visibility: "PUBLIC",
      });

      await ctx.db.delete("communityPosts", tempPost);

      return { deletedPostId: tempPost, storageId: id };
    });

    expect(
      await t.action(internal.community.actions.runMachineReview, {
        openId,
        postId: deletedPostId,
      }),
    ).toBeNull();

    const createPending = async (
      content: string,
      images: string[] = [],
    ): Promise<Id<"communityPosts">> => {
      const created = await t.mutation(internal.community.ops.createPost, {
        authorId: userId,
        content,
        images,
        now: nowMs - 8 * 24 * 60 * 60 * 1000,
      });

      return created.post.id;
    };

    const olderStorageId = await t.run(async (ctx) => {
      const id = await ctx.storage.store(
        new Blob(["pic"], { type: "image/jpeg" }),
      );

      await ctx.db.insert("uploads", {
        mimeType: "image/jpeg",
        originalName: "p.jpg",
        ownerId: olderUser.userId,
        sizeBytes: 3,
        storageId: id,
      });

      return id;
    });

    const createOlderPost = async (
      content: string,
      images: string[] = [],
    ): Promise<Id<"communityPosts">> => {
      const created = await t.mutation(internal.community.ops.createPost, {
        authorId: olderUser.userId,
        content,
        images,
        now: nowMs,
      });

      return created.post.id;
    };

    vi.stubEnv("WECHAT_APP_ID", "");
    vi.stubEnv("WECHAT_APP_SECRET", "");
    const noCredsPostId = await createPending("无凭据测试");
    const noCredsResult = await t.action(
      internal.community.actions.runMachineReview,
      {
        openId,
        postId: noCredsPostId,
      },
    );

    expect(noCredsResult?.moderationStatus).toBe("PENDING");
    expect(noCredsResult?.moderationReason).toContain("配置不完整");

    vi.stubEnv("WECHAT_APP_ID", "wx-app");
    vi.stubEnv("WECHAT_APP_SECRET", "wx-secret");
    vi.stubEnv("WECHAT_CONTENT_SECURITY_API_BASE_URL", "https://wx.mock");
    vi.stubEnv("UGC_MACHINE_REVIEW_ENABLED", "true");
    vi.stubEnv("UGC_AUTO_APPROVE_TEXT", "true");

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("error", { status: 500 })),
    );
    const failTextPostId = await createOlderPost("接口失败");
    const failTextResult = await t.action(
      internal.community.actions.runMachineReview,
      {
        openId: olderUser.openId,
        postId: failTextPostId,
      },
    );

    expect(failTextResult?.moderationStatus).toBe("PENDING");
    expect(failTextResult?.moderationReason).toContain("暂时不可用");

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL) => {
        const target = String(url);

        if (target.includes("/cgi-bin/token")) {
          return jsonResponse({ access_token: "tok-run", expires_in: 7200 });
        }

        if (target.includes("/wxa/msg_sec_check")) {
          return jsonResponse({
            errcode: 0,
            result: { label: 100, suggest: "pass" },
            trace_id: "txt-1",
          });
        }

        return jsonResponse({ errcode: 0, trace_id: "media-trace-1" });
      }),
    );

    vi.stubEnv("WECHAT_CONTENT_SECURITY_TOKEN", "");
    const noCallbackPostId = await createOlderPost("有图无回调配置", [
      `storage:${olderStorageId}`,
    ]);
    const noCallbackResult = await t.action(
      internal.community.actions.runMachineReview,
      {
        openId: olderUser.openId,
        postId: noCallbackPostId,
      },
    );

    expect(noCallbackResult?.moderationStatus).toBe("PENDING");
    expect(noCallbackResult?.moderationReason).toContain("回调验签");

    vi.stubEnv("WECHAT_CONTENT_SECURITY_TOKEN", "cb-token");
    vi.stubEnv("WECHAT_CONTENT_SECURITY_AES_KEY", "");
    const fullImgPostId = await createOlderPost("带图机审成功", [
      `storage:${olderStorageId}`,
    ]);
    const fullImgResult = await t.action(
      internal.community.actions.runMachineReview,
      {
        openId: olderUser.openId,
        postId: fullImgPostId,
      },
    );

    expect(fullImgResult?.moderationStatus).toBe("MACHINE_REVIEWING");

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL) => {
        const target = String(url);

        if (target.includes("/cgi-bin/token")) {
          return jsonResponse({ access_token: "tok-run", expires_in: 7200 });
        }

        if (target.includes("/wxa/msg_sec_check")) {
          return jsonResponse({
            errcode: 0,
            result: { label: 100, suggest: "pass" },
            trace_id: "txt-2",
          });
        }

        return new Response("fail", { status: 500 });
      }),
    );

    const imgSubmitFailPostId = await createOlderPost("图片提交失败", [
      `storage:${olderStorageId}`,
    ]);
    const imgSubmitFailRes = await t.action(
      internal.community.actions.runMachineReview,
      {
        openId: olderUser.openId,
        postId: imgSubmitFailPostId,
      },
    );

    expect(imgSubmitFailRes?.moderationStatus).toBe("PENDING");
    expect(imgSubmitFailRes?.moderationReason).toContain("提交失败");

    const textOnlyPostId = await t.run(async (ctx) => {
      return await ctx.db.insert("communityPosts", {
        authorId: olderUser.userId,
        content: "纯文本自动通过",
        hugCount: 0,
        imageStorageIds: [],
        imageUrls: [],
        milestoneText: "",
        moderationReason: "等待机器审核",
        moderationRisk: "MEDIUM",
        moderationStatus: "PENDING",
        mood: "HAPPY",
        petBreed: "",
        petName: "",
        reviewedAt: null,
        reviewedBy: "",
        reviewNote: "",
        riskPriority: 1,
        visibility: "PUBLIC",
      });
    });

    const textApproved = await t.action(
      internal.community.actions.runMachineReview,
      {
        openId: olderUser.openId,
        postId: textOnlyPostId,
      },
    );

    expect(textApproved?.moderationStatus).toBe("APPROVED");

    const badUrlPostId = await t.run(async (ctx) => {
      return await ctx.db.insert("communityPosts", {
        authorId: olderUser.userId,
        content: "",
        hugCount: 0,
        imageStorageIds: [],
        imageUrls: ["/relative/not-public.jpg"],
        milestoneText: "",
        moderationReason: "等待机器审核",
        moderationRisk: "MEDIUM",
        moderationStatus: "PENDING",
        mood: "DAILY",
        petBreed: "",
        petName: "",
        reviewedAt: null,
        reviewedBy: "",
        reviewNote: "",
        riskPriority: 1,
        visibility: "PUBLIC",
      });
    });

    const badUrlRes = await t.action(
      internal.community.actions.runMachineReview,
      {
        openId: olderUser.openId,
        postId: badUrlPostId,
      },
    );

    expect(badUrlRes?.moderationReason).toContain("公网访问地址");
    expect(storageId).toBeTruthy();
    expect(warnSpy).toHaveBeenCalled();
  });

  test("executes moderateMomentWithAi end-to-end and marks aiReviewStatus REVIEWED", async () => {
    const nowMs = Date.UTC(2026, 11, 10, 4, 0, 0);

    vi.setSystemTime(nowMs);
    const t = createTestConvex();
    const { userId } = await createTestUserSession(t);

    const postId = await t.run(async (ctx) => {
      return await ctx.db.insert("communityPosts", {
        aiReviewStatus: "PENDING",
        authorId: userId,
        content: "年糕今天很乖，按时吃药精神好多了。",
        hugCount: 0,
        imageStorageIds: [],
        imageUrls: [],
        milestoneText: "",
        moderationReason: "新动态需人工审核",
        moderationRisk: "MEDIUM",
        moderationStatus: "PENDING",
        mood: "SICK",
        petBreed: "英短",
        petName: "年糕",
        reviewedAt: null,
        reviewedBy: "",
        reviewNote: "",
        riskPriority: 1,
        visibility: "PUBLIC",
      });
    });

    vi.stubEnv("ZHIPU_API_KEY", "");
    expect(
      await t.action(internal.community.actions.moderateMomentWithAi, {
        postId,
      }),
    ).toMatchObject({ applied: false, decision: null });

    vi.stubEnv("ZHIPU_API_KEY", "test-zhipu-key");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({
          choices: [
            {
              message: {
                content:
                  '{"decision":"APPROVE","riskLevel":"LOW","reason":"正常养病护理记录","userFacingNote":""}',
              },
            },
          ],
        }),
      ),
    );

    const modRes = await t.action(
      internal.community.actions.moderateMomentWithAi,
      {
        postId,
      },
    );

    expect(modRes).toEqual({
      applied: true,
      decision: "APPROVE",
      reason: "正常养病护理记录",
    });

    const repeatModRes = await t.action(
      internal.community.actions.moderateMomentWithAi,
      {
        postId,
      },
    );

    expect(repeatModRes).toMatchObject({ applied: false, decision: null });

    const stored = await t.run(async (ctx) => {
      return await ctx.db.get("communityPosts", postId);
    });

    expect(stored?.aiReviewStatus).toBe("REVIEWED");
    expect(stored?.moderationStatus).toBe("PENDING");
    expect(stored?.moderationRisk).toBe("LOW");
    expect(stored?.moderationReason).toBe(
      "AI初审建议通过（待人工复核）：正常养病护理记录",
    );
  });
});
