import { z } from "zod";

import { internal } from "../_generated/api";
import {
  createDomainRouter,
  getCurrentUser,
  okData,
  parseJsonBody,
  parseLimitQuery,
  requireUserMiddleware,
} from "../lib/http";

const DEFAULT_FEED_LIMIT = 20;
const MAX_FEED_LIMIT = 50;
const MAX_CALLBACK_BODY_BYTES = 1024 * 1024;
const TEXT_ENCODER = new TextEncoder();

const createPostBodySchema = z
  .object({
    content: z.string().nullish(),
    images: z.array(z.string()).nullish(),
    milestoneText: z.string().nullish(),
    mood: z.string().nullish(),
    petBreed: z.string().nullish(),
    petId: z.string().nullish(),
    petName: z.string().nullish(),
    visibility: z.string().nullish(),
  })
  .strict();

const parseTruthyQuery = (raw: string | undefined): boolean => {
  const normalized = (raw ?? "").trim().toLowerCase();

  return normalized === "1" || normalized === "true";
};

export const communityHttp = createDomainRouter();

communityHttp.get("/community/posts", requireUserMiddleware, async (c) => {
  const user = getCurrentUser(c);
  const numItems = parseLimitQuery(c.req.query("limit"), DEFAULT_FEED_LIMIT, {
    max: MAX_FEED_LIMIT,
  });
  const rawCursor = (c.req.query("cursor") ?? "").trim();
  const rawMood = (c.req.query("mood") ?? "").trim();
  const mineOnly = parseTruthyQuery(c.req.query("mine"));

  const result = await c.env.runQuery(internal.community.ops.listPosts, {
    mineOnly: mineOnly ? true : undefined,
    mood: rawMood.length > 0 ? rawMood : undefined,
    paginationOpts: {
      cursor: rawCursor.length > 0 ? rawCursor : null,
      numItems,
    },
    viewerId: user._id,
  });

  return okData(
    c,
    result.isDone
      ? {
          hasMore: false,
          items: result.page,
        }
      : {
          hasMore: true,
          items: result.page,
          nextCursor: result.continueCursor,
        },
  );
});

communityHttp.get("/community/posts/:id", requireUserMiddleware, async (c) => {
  const user = getCurrentUser(c);
  const post = await c.env.runQuery(internal.community.ops.getPostDetail, {
    id: c.req.param("id"),
    viewerId: user._id,
  });

  return okData(c, post);
});

communityHttp.post(
  "/community/posts/:id/hug",
  requireUserMiddleware,
  async (c) => {
    const user = getCurrentUser(c);
    const toggled = await c.env.runMutation(internal.community.ops.toggleHug, {
      id: c.req.param("id"),
      userId: user._id,
    });
    const hugCount = await c.env.runQuery(
      internal.community.ops.getPostHugCount,
      {
        postId: toggled.postId,
      },
    );

    return okData(c, {
      hugCount,
      huggedByMe: toggled.huggedByMe,
    });
  },
);

communityHttp.post("/community/posts", requireUserMiddleware, async (c) => {
  const user = getCurrentUser(c);
  const body = await parseJsonBody(c, createPostBodySchema);
  const created = await c.env.runMutation(internal.community.ops.createPost, {
    authorId: user._id,
    content: body.content ?? "",
    images: body.images ?? [],
    milestoneText: body.milestoneText ?? undefined,
    mood: body.mood ?? undefined,
    now: Date.now(),
    petBreed: body.petBreed ?? undefined,
    petId: body.petId ?? undefined,
    petName: body.petName ?? undefined,
    visibility: body.visibility ?? undefined,
  });

  if (created.needsMachineReview) {
    try {
      const reviewed = await c.env.runAction(
        internal.community.actions.runMachineReview,
        {
          openId: user.openId,
          postId: created.post.id,
        },
      );

      return okData(c, reviewed ?? created.post, 201);
    } catch (error) {
      console.error("Run WeChat machine review failed:", error);

      return okData(c, created.post, 201);
    }
  }

  return okData(c, created.post, 201);
});

communityHttp.get("/wechat/content-security/notify", async (c) => {
  const result = await c.env.runAction(
    internal.community.node.verifyContentSecurityUrl,
    {
      echostr: c.req.query("echostr") ?? "",
      nonce: c.req.query("nonce") ?? "",
      signature: c.req.query("signature") ?? "",
      timestamp: c.req.query("timestamp") ?? "",
    },
  );

  return c.text(result.body, result.status);
});

communityHttp.post("/wechat/content-security/notify", async (c) => {
  const rawBody = await c.req.text();

  if (TEXT_ENCODER.encode(rawBody).byteLength > MAX_CALLBACK_BODY_BYTES) {
    return c.text("fail", 400);
  }

  const result = await c.env.runAction(
    internal.community.node.handleContentSecurityCallback,
    {
      body: rawBody,
      encryptType: c.req.query("encrypt_type") ?? "",
      msgSignature: c.req.query("msg_signature") ?? "",
      nonce: c.req.query("nonce") ?? "",
      signature: c.req.query("signature") ?? "",
      timestamp: c.req.query("timestamp") ?? "",
    },
  );

  return c.text(result.body, result.status);
});
