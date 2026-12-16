import { afterEach, describe, expect, test, vi } from "vitest";

import type { Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import type { FetchLike } from "../wechat/client";

import { internal } from "../_generated/api";
import { clearAllWorkflows, workflow } from "../lib/workflow";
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

  test("builds moderation prompt with petBreed and runs text/vision moderation via ZhipuAI", async () => {
    const emptyModPrompt = buildMomentModerationUserPrompt({
      content: "   ",
      imageCount: 1,
      milestoneText: "",
      mood: "DAILY",
      petName: "",
    });

    expect(emptyModPrompt).toContain("（无文字，纯图片分享）");
    expect(emptyModPrompt).toContain("未填写");
    expect(emptyModPrompt).not.toContain("宠物品种：");

    const breedPrompt = buildMomentModerationUserPrompt({
      content: "年糕过生日",
      imageCount: 0,
      milestoneText: "2岁",
      mood: "BIRTHDAY",
      petBreed: "英短蓝猫",
      petName: "年糕",
    });

    expect(breedPrompt).toContain("宠物品种：英短蓝猫");

    const zhipuConfig = {
      apiKey: "k",
      endpoint: "https://zhipu.test/chat",
      textModel: "glm-4-flash",
      visionModel: "glm-4v-flash",
    };

    const capturedVisionContentLengths: number[] = [];
    const visionOut = await moderateMomentWithZhipu(
      zhipuConfig,
      {
        content: "年糕过生日啦",
        imageCount: 5,
        milestoneText: "2岁",
        mood: "BIRTHDAY",
        petBreed: "英短",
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

        capturedVisionContentLengths.push(
          Array.isArray(userContent) ? userContent.length : 0,
        );

        return Response.json({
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
    expect(capturedVisionContentLengths).toEqual([5, 2]);

    const nineImages = Array.from(
      { length: 9 },
      (_, idx) => `https://img.test/nine-${String(idx + 1)}.jpg`,
    );
    const nineChunkLengths: number[] = [];
    const nineReviewOut = await moderateMomentWithZhipu(
      zhipuConfig,
      {
        content: "九宫格记录",
        imageCount: 9,
        milestoneText: "",
        mood: "DAILY",
        petName: "年糕",
      },
      nineImages,
      async (_url, init) => {
        const body = JSON.parse(readRequestBody(init)) as {
          messages: { content: unknown }[];
        };
        const batchIndex = nineChunkLengths.length;

        nineChunkLengths.push(
          Array.isArray(body.messages[1]?.content)
            ? body.messages[1].content.length
            : 0,
        );

        return Response.json({
          choices: [
            {
              message: {
                content:
                  batchIndex === 1
                    ? '{"decision":"MANUAL_REVIEW","riskLevel":"MEDIUM","reason":"第2批画面模糊","userFacingNote":""}'
                    : '{"decision":"APPROVE","riskLevel":"LOW","reason":"正常宠物照","userFacingNote":""}',
              },
            },
          ],
        });
      },
    );

    expect(nineChunkLengths).toEqual([5, 5, 2]);
    expect(nineReviewOut).toEqual({
      decision: "MANUAL_REVIEW",
      model: "glm-4v-flash",
      reason: "第2批画面模糊",
      riskLevel: "MEDIUM",
      userFacingNote: "",
    });

    let rejectCalls = 0;
    const rejectShortCircuit = await moderateMomentWithZhipu(
      zhipuConfig,
      {
        content: "九宫格违规",
        imageCount: 9,
        milestoneText: "",
        mood: "DAILY",
        petName: "年糕",
      },
      nineImages,
      async () => {
        rejectCalls += 1;

        return Response.json({
          choices: [
            {
              message: {
                content:
                  rejectCalls === 2
                    ? '{"decision":"REJECT","riskLevel":"HIGH","reason":"第2批含违规图","userFacingNote":"请更换图片"}'
                    : '{"decision":"APPROVE","riskLevel":"LOW","reason":"正常","userFacingNote":""}',
              },
            },
          ],
        });
      },
    );

    expect(rejectCalls).toBe(2);
    expect(rejectShortCircuit).toEqual({
      decision: "REJECT",
      model: "glm-4v-flash",
      reason: "第2批含违规图",
      riskLevel: "HIGH",
      userFacingNote: "请更换图片",
    });

    const tenImages = [...nineImages, "https://img.test/extra-10.jpg"];
    let tenCalls = 0;
    const uncheckedEscalation = await moderateMomentWithZhipu(
      zhipuConfig,
      {
        content: "超额图片",
        imageCount: 10,
        milestoneText: "",
        mood: "DAILY",
        petName: "年糕",
      },
      tenImages,
      async () => {
        tenCalls += 1;

        return Response.json({
          choices: [
            {
              message: {
                content:
                  '{"decision":"APPROVE","riskLevel":"LOW","reason":"前9张正常","userFacingNote":""}',
              },
            },
          ],
        });
      },
    );

    expect(tenCalls).toBe(3);
    expect(uncheckedEscalation.decision).toBe("MANUAL_REVIEW");
    expect(uncheckedEscalation.riskLevel).toBe("MEDIUM");
    expect(uncheckedEscalation.reason).toContain("未完成AI视觉审核");

    const uncheckedEmptyReason = await moderateMomentWithZhipu(
      zhipuConfig,
      {
        content: "超额图片无理由",
        imageCount: 10,
        milestoneText: "",
        mood: "DAILY",
        petName: "年糕",
      },
      tenImages,
      async () =>
        Response.json({
          choices: [
            {
              message: {
                content:
                  '{"decision":"APPROVE","riskLevel":"LOW","reason":"","userFacingNote":""}',
              },
            },
          ],
        }),
    );

    expect(uncheckedEmptyReason.decision).toBe("MANUAL_REVIEW");
    expect(uncheckedEmptyReason.reason).toContain("超出AI单次审核上限");

    const singleChunkOut = await moderateMomentWithZhipu(
      zhipuConfig,
      {
        content: "单图记录",
        imageCount: 1,
        milestoneText: "",
        mood: "DAILY",
        petName: "年糕",
      },
      ["https://img.test/single.jpg"],
      async () =>
        Response.json({
          choices: [
            {
              message: {
                content:
                  '{"decision":"APPROVE","riskLevel":"LOW","reason":"单图正常","userFacingNote":""}',
              },
            },
          ],
        }),
    );

    expect(singleChunkOut).toEqual({
      decision: "APPROVE",
      model: "glm-4v-flash",
      reason: "单图正常",
      riskLevel: "LOW",
      userFacingNote: "",
    });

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
        Response.json({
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
    const now = Date.UTC(2030, 5, 15, 10, 0, 0);
    let tokenCalls = 0;
    let msgCalls = 0;

    const retryFetch: FetchLike = async (url) => {
      const target = String(url);

      if (target.includes("/cgi-bin/stable_token")) {
        tokenCalls += 1;

        return Response.json({
          access_token: `tok-${String(tokenCalls)}`,
          expires_in: tokenCalls === 1 ? 0 : 7200,
        });
      }

      if (target.includes("/wxa/msg_sec_check")) {
        msgCalls += 1;

        if (msgCalls === 1) {
          return Response.json({ errcode: 40001, errmsg: "expired token" });
        }

        return Response.json({
          errcode: 87014,
          errmsg: "risky",
          trace_id: "trace-87014",
        });
      }

      return Response.json({ errcode: 0, trace_id: "trace-img-1" });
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
        async () => Response.json({ errcode: 99, errmsg: "bad media" }),
      ),
    ).rejects.toThrow(/media_check_async: 99/);

    await expect(
      submitWeChatImages(
        mockCtx,
        config,
        "openid-1",
        ["https://cdn.test/empty.jpg"],
        now,
        async () => Response.json({ errcode: 0, trace_id: "" }),
      ),
    ).rejects.toThrow(/empty trace id/);

    await expect(
      checkWeChatText(mockCtx, config, "openid-1", "err", now, async () =>
        Response.json({ errcode: 50000, errmsg: "boom" }),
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

describe("community/workflows & actions durable machine review and AI moderation", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  test("executes communityMachineReviewWorkflow across missing post, missing creds, retries, early callbacks, and fallbacks", async () => {
    vi.useFakeTimers();
    const nowMs = Date.UTC(2030, 5, 15, 10, 0, 0);

    vi.setSystemTime(nowMs - 10 * 24 * 60 * 60 * 1000);
    const t = createTestConvex();
    const olderUser = await createTestUserSession(t, {
      now: nowMs - 10 * 24 * 60 * 60 * 1000,
    });

    vi.setSystemTime(nowMs);
    const { openId, userId } = await createTestUserSession(t, { now: nowMs });

    const { deletedPostId, olderStorageId1, olderStorageId2 } = await t.run(
      async (ctx) => {
        const s1 = await ctx.storage.store(
          new Blob(["img1"], { type: "image/jpeg" }),
        );
        const s2 = await ctx.storage.store(
          new Blob(["img2"], { type: "image/jpeg" }),
        );

        await ctx.db.insert("uploads", {
          mimeType: "image/jpeg",
          originalName: "p1.jpg",
          ownerId: olderUser.userId,
          sizeBytes: 4,
          storageId: s1,
        });
        await ctx.db.insert("uploads", {
          mimeType: "image/jpeg",
          originalName: "p2.jpg",
          ownerId: olderUser.userId,
          sizeBytes: 4,
          storageId: s2,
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

        return {
          deletedPostId: tempPost,
          olderStorageId1: s1,
          olderStorageId2: s2,
        };
      },
    );

    const runWorkflow = async (
      targetPostId: Id<"communityPosts">,
      targetOpenId: string,
    ) => {
      const workflowId = await t.run(async (ctx) => {
        return await workflow.start(
          ctx,
          internal.community.workflows.communityMachineReviewWorkflow,
          {
            openId: targetOpenId,
            postId: targetPostId,
          },
        );
      });

      await t.finishAllScheduledFunctions(() => {
        vi.advanceTimersToNextTimer();
      });

      return await t.run(async (ctx) => {
        return {
          post: await ctx.db.get("communityPosts", targetPostId),
          status: await workflow.status(ctx, workflowId),
        };
      });
    };

    const insertPending = async (fields: {
      content: string;
      imageStorageIds?: Id<"_storage">[];
      imageUrls?: string[];
    }): Promise<Id<"communityPosts">> => {
      return await t.run(async (ctx) => {
        return await ctx.db.insert("communityPosts", {
          aiReviewStatus: "SKIPPED",
          authorId: olderUser.userId,
          content: fields.content,
          hugCount: 0,
          imageStorageIds: fields.imageStorageIds ?? [],
          imageUrls: fields.imageUrls ?? [],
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
    };

    const missingResult = await runWorkflow(deletedPostId, openId);

    expect(missingResult.status).toEqual({
      result: { moderationStatus: null, submittedImages: 0 },
      type: "completed",
    });

    vi.stubEnv("WECHAT_APP_ID", "");
    vi.stubEnv("WECHAT_APP_SECRET", "");
    const noCredsPostId = await insertPending({ content: "无凭据测试" });
    const noCredsOut = await runWorkflow(noCredsPostId, olderUser.openId);

    expect(noCredsOut.post?.moderationStatus).toBe("PENDING");
    expect(noCredsOut.post?.moderationReason).toContain("配置不完整");

    await expect(
      t.action(internal.community.actions.submitSingleMachineImage, {
        expiresAt: nowMs + 60_000,
        imagePath: `storage:${olderStorageId1}`,
        openId: olderUser.openId,
        postId: noCredsPostId,
        storageId: olderStorageId1,
        url: "https://cdn.test/1.jpg",
      }),
    ).rejects.toThrow(/config missing/);

    vi.stubEnv("WECHAT_APP_ID", "wx-app");
    vi.stubEnv("WECHAT_APP_SECRET", "wx-secret");
    vi.stubEnv("WECHAT_CONTENT_SECURITY_API_BASE_URL", "https://wx.mock");
    vi.stubEnv("UGC_MACHINE_REVIEW_ENABLED", "true");
    vi.stubEnv("UGC_AUTO_APPROVE_TEXT", "true");

    let textFailAttempts = 0;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL) => {
        if (String(url).includes("/cgi-bin/stable_token")) {
          return Response.json({ access_token: "tok-run", expires_in: 7200 });
        }

        textFailAttempts += 1;

        return new Response("error", { status: 500 });
      }),
    );

    const failTextPostId = await insertPending({ content: "接口失败" });
    const failTextOut = await runWorkflow(failTextPostId, olderUser.openId);

    expect(textFailAttempts).toBe(3);
    expect(failTextOut.post?.moderationStatus).toBe("PENDING");
    expect(failTextOut.post?.moderationReason).toContain("暂时不可用");

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL) => {
        const target = String(url);

        if (target.includes("/cgi-bin/stable_token")) {
          return Response.json({ access_token: "tok-run", expires_in: 7200 });
        }

        if (target.includes("/wxa/msg_sec_check")) {
          return Response.json({
            errcode: 0,
            result: { label: 100, suggest: "pass" },
            trace_id: "txt-1",
          });
        }

        return Response.json({ errcode: 0, trace_id: "media-trace-unused" });
      }),
    );

    vi.stubEnv("WECHAT_CONTENT_SECURITY_TOKEN", "");
    const noCallbackPostId = await insertPending({
      content: "有图无回调配置",
      imageStorageIds: [olderStorageId1],
    });
    const noCallbackOut = await runWorkflow(noCallbackPostId, olderUser.openId);

    expect(noCallbackOut.post?.moderationStatus).toBe("PENDING");
    expect(noCallbackOut.post?.moderationReason).toContain("回调验签");

    vi.stubEnv("WECHAT_CONTENT_SECURITY_TOKEN", "cb-token");
    vi.stubEnv("WECHAT_CONTENT_SECURITY_AES_KEY", "");

    const badUrlPostId = await insertPending({
      content: "",
      imageUrls: ["/relative/not-public.jpg"],
    });
    const badUrlOut = await runWorkflow(badUrlPostId, olderUser.openId);

    expect(badUrlOut.post?.moderationStatus).toBe("PENDING");
    expect(badUrlOut.post?.moderationReason).toContain("公网访问地址");

    const textOnlyPostId = await insertPending({ content: "纯文本自动通过" });
    const textOnlyOut = await runWorkflow(textOnlyPostId, olderUser.openId);

    expect(textOnlyOut.post?.moderationStatus).toBe("APPROVED");
    expect(textOnlyOut.post?.reviewedBy).toBe("machine");
    expect(textOnlyOut.post?.reviewedAt).toBeTruthy();

    vi.stubEnv("UGC_REQUIRE_IMAGE_REVIEW", "false");
    let mediaCallCount = 0;
    let secondImageAttempts = 0;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL) => {
        const target = String(url);

        if (target.includes("/cgi-bin/stable_token")) {
          return Response.json({ access_token: "tok-run", expires_in: 7200 });
        }

        if (target.includes("/wxa/msg_sec_check")) {
          return Response.json({
            errcode: 0,
            result: { label: 100, suggest: "pass" },
            trace_id: "txt-multi",
          });
        }

        mediaCallCount += 1;

        if (mediaCallCount === 1) {
          return Response.json({ errcode: 0, trace_id: "wf-img-trace-1" });
        }

        secondImageAttempts += 1;

        if (secondImageAttempts === 1) {
          return new Response("temporary 503", { status: 503 });
        }

        return Response.json({ errcode: 0, trace_id: "wf-img-trace-2" });
      }),
    );

    const createdMulti = await t.mutation(internal.community.ops.createPost, {
      authorId: olderUser.userId,
      content: "双图工作流机审",
      images: [`storage:${olderStorageId1}`, `storage:${olderStorageId2}`],
      now: Date.now(),
    });

    expect(createdMulti.needsMachineReview).toBe(true);

    await t.finishAllScheduledFunctions(() => {
      vi.advanceTimersToNextTimer();
    });

    expect(secondImageAttempts).toBe(2);

    const reviewsAfterSubmit = await t.run(async (ctx) => {
      return await ctx.db
        .query("communityMediaReviews")
        .withIndex("by_post_id_and_status", (q) =>
          q.eq("postId", createdMulti.post.id),
        )
        .take(5);
    });

    expect(reviewsAfterSubmit.map((r) => r.traceId).sort()).toEqual([
      "wf-img-trace-1",
      "wf-img-trace-2",
    ]);

    const postReviewing = await t.run(async (ctx) => {
      return await ctx.db.get("communityPosts", createdMulti.post.id);
    });

    expect(postReviewing?.moderationStatus).toBe("MACHINE_REVIEWING");

    const callbackNow = (reviewsAfterSubmit[0]?.expiresAt ?? Date.now()) - 1000;
    const firstCb = await t.mutation(
      internal.community.ops.handleMachineMediaResult,
      {
        errcode: 0,
        errmsg: "ok",
        label: 100,
        now: callbackNow,
        traceId: "wf-img-trace-1",
        verdict: "PASS",
      },
    );

    expect(firstCb.postStatus).toBe("MACHINE_REVIEWING");

    const secondCb = await t.mutation(
      internal.community.ops.handleMachineMediaResult,
      {
        errcode: 0,
        errmsg: "ok",
        label: 100,
        now: callbackNow + 500,
        traceId: "wf-img-trace-2",
        verdict: "PASS",
      },
    );

    expect(secondCb.postStatus).toBe("APPROVED");

    const earlyRacePostId = await insertPending({
      content: "首图回调早于次图提交",
      imageStorageIds: [olderStorageId1, olderStorageId2],
    });

    await t.mutation(internal.community.ops.beginMachineImageReview, {
      postId: earlyRacePostId,
    });
    await t.mutation(internal.community.ops.recordMachineMediaSubmission, {
      expiresAt: Date.now() + 60_000,
      imagePath: `storage:${olderStorageId1}`,
      now: Date.now(),
      postId: earlyRacePostId,
      storageId: olderStorageId1,
      traceId: "early-cb-1",
    });

    const dupRecord = await t.mutation(
      internal.community.ops.recordMachineMediaSubmission,
      {
        expiresAt: Date.now() + 60_000,
        imagePath: `storage:${olderStorageId1}`,
        now: Date.now(),
        postId: earlyRacePostId,
        storageId: olderStorageId1,
        traceId: "early-cb-1",
      },
    );

    expect(dupRecord.recorded).toBe(false);

    const earlyCbResult = await t.mutation(
      internal.community.ops.handleMachineMediaResult,
      {
        errcode: 0,
        errmsg: "ok",
        label: 100,
        now: Date.now(),
        traceId: "early-cb-1",
        verdict: "PASS",
      },
    );

    expect(earlyCbResult.postStatus).toBe("MACHINE_REVIEWING");

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL) => {
        const target = String(url);

        if (target.includes("/cgi-bin/stable_token")) {
          return Response.json({ access_token: "tok-run", expires_in: 7200 });
        }

        if (target.includes("/wxa/msg_sec_check")) {
          return Response.json({
            errcode: 0,
            result: { label: 100, suggest: "pass" },
            trace_id: "txt-img-fail",
          });
        }

        return new Response("fail", { status: 500 });
      }),
    );

    const imgSubmitFailPostId = await insertPending({
      content: "图片提交失败",
      imageStorageIds: [olderStorageId1],
    });
    const imgSubmitFailOut = await runWorkflow(
      imgSubmitFailPostId,
      olderUser.openId,
    );

    expect(imgSubmitFailOut.post?.moderationStatus).toBe("PENDING");
    expect(imgSubmitFailOut.post?.moderationReason).toContain("提交失败");

    await t.run(async (ctx) => {
      await clearAllWorkflows(ctx);
    });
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
        Response.json({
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
