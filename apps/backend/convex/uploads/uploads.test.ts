import { afterEach, describe, expect, test, vi } from "vitest";

import type { Id } from "../_generated/dataModel";
import type { ActionCtx, QueryCtx } from "../_generated/server";

import { internal } from "../_generated/api";
import { createAppError } from "../lib/errors";
import { createApiRouter } from "../lib/http";
import { MAX_UPLOAD_BYTES } from "../lib/media";
import {
  createTestConvex,
  createTestUserSession,
  expectConvexError,
} from "../test.setup";
import { MAX_UPLOAD_REQUEST_BYTES, uploadsHttp } from "./http";
import {
  isAllowedWeChatAvatarUrl,
  ORPHAN_UPLOAD_TTL_MS,
  pruneOrphanUploadsBatchTx,
  resolveMediaUrl,
  resolveMediaUrls,
  resolveOwnedStorageId,
  resolveOwnedStorageIds,
} from "./model";

const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const MP4_BYTES = new Uint8Array([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00,
  0x00, 0x02, 0x00,
]);

const createUploadRequest = (
  token: string,
  file?: Blob | null,
  filename = "cat.png",
): RequestInit => {
  const form = new FormData();

  if (file !== undefined && file !== null) {
    form.append("file", file, filename);
  }

  return {
    body: form,
    headers: {
      Authorization: `Bearer ${token}`,
    },
    method: "POST",
  };
};

describe("uploads domain", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  test("uploads image via POST /v1/uploads, enforces auth, MIME, size, linkedAt tracking, and strict ownership", async () => {
    const t = createTestConvex();
    const { token, userId } = await createTestUserSession(t);
    const other = await createTestUserSession(t, {
      user: { name: "其他用户" },
    });

    const unauth = await t.fetch("/v1/uploads", { method: "POST" });
    expect(unauth.status).toBe(401);

    const errorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const badForm = await t.fetch("/v1/uploads", {
      body: "not multipart",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "text/plain",
      },
      method: "POST",
    });
    expect(badForm.status).toBe(400);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    errorSpy.mockRestore();

    const missingFile = await t.fetch(
      "/v1/uploads",
      createUploadRequest(token, null),
    );
    expect(missingFile.status).toBe(400);

    const emptyFile = await t.fetch(
      "/v1/uploads",
      createUploadRequest(token, new Blob([]), "empty.png"),
    );
    expect(emptyFile.status).toBe(400);

    const badMime = await t.fetch(
      "/v1/uploads",
      createUploadRequest(token, new Blob(["plain text"]), "note.txt"),
    );
    expect(badMime.status).toBe(400);

    const oversized = await t.fetch(
      "/v1/uploads",
      createUploadRequest(
        token,
        new Blob([new Uint8Array(MAX_UPLOAD_BYTES + 1)]),
        "huge.png",
      ),
    );
    expect(oversized.status).toBe(400);

    const okResponse = await t.fetch(
      "/v1/uploads",
      createUploadRequest(token, new Blob([PNG_BYTES]), "cat.png"),
    );
    expect(okResponse.status).toBe(200);

    const okPayload = (await okResponse.json()) as {
      data: {
        filename: string;
        mimeType: string;
        path: string;
        size: number;
        storageId: Id<"_storage">;
        url: string;
      };
    };

    expect(okPayload.data.mimeType).toBe("image/png");
    expect(okPayload.data.size).toBe(PNG_BYTES.byteLength);
    expect(okPayload.data.path).toBe(`storage:${okPayload.data.storageId}`);
    expect(okPayload.data.filename).toBe(`${okPayload.data.storageId}.png`);
    expect(okPayload.data.url.length).toBeGreaterThan(0);

    const typedResponse = await t.fetch(
      "/v1/uploads",
      createUploadRequest(
        token,
        new Blob([PNG_BYTES], { type: "image/png" }),
        "typed.png",
      ),
    );
    expect(typedResponse.status).toBe(200);
    const typedPayload = (await typedResponse.json()) as {
      data: { storageId: Id<"_storage"> };
    };

    const linkTimestamp = Date.now() + 5_000;

    await t.run(async (ctx) => {
      const beforeLink = await ctx.db
        .query("uploads")
        .withIndex("by_storage_id", (q) =>
          q.eq("storageId", okPayload.data.storageId),
        )
        .unique();
      expect(beforeLink?.linkedAt).toBeNull();

      const readOnlyCtx: Pick<QueryCtx, "db"> = {
        db: {
          get: ctx.db.get.bind(ctx.db),
          normalizeId: ctx.db.normalizeId.bind(ctx.db),
          query: ctx.db.query.bind(ctx.db),
          system: ctx.db.system,
        },
      };
      const readOnlyOwned = await resolveOwnedStorageId(
        readOnlyCtx,
        okPayload.data.path,
        userId,
      );
      expect(readOnlyOwned.storageId).toBe(okPayload.data.storageId);

      const stillUnlinked = await ctx.db
        .query("uploads")
        .withIndex("by_storage_id", (q) =>
          q.eq("storageId", okPayload.data.storageId),
        )
        .unique();
      expect(stillUnlinked?.linkedAt).toBeNull();

      const owned = await resolveOwnedStorageId(
        ctx,
        okPayload.data.path,
        userId,
        { now: linkTimestamp },
      );
      expect(owned.storageId).toBe(okPayload.data.storageId);
      expect(owned.fallbackUrl).toBe("");

      const afterLink = await ctx.db
        .query("uploads")
        .withIndex("by_storage_id", (q) =>
          q.eq("storageId", okPayload.data.storageId),
        )
        .unique();
      expect(afterLink?.linkedAt).toBe(linkTimestamp);

      const ownedBare = await resolveOwnedStorageId(
        ctx,
        typedPayload.data.storageId,
        userId,
      );
      expect(ownedBare.storageId).toBe(typedPayload.data.storageId);

      const typedUploadRow = await ctx.db
        .query("uploads")
        .withIndex("by_storage_id", (q) =>
          q.eq("storageId", typedPayload.data.storageId),
        )
        .unique();
      expect(typedUploadRow?.linkedAt).toBe(typedUploadRow?._creationTime);

      const emptyRef = await resolveOwnedStorageId(ctx, "   ", userId);
      expect(emptyRef).toEqual({ fallbackUrl: "", storageId: null });

      expect(isAllowedWeChatAvatarUrl("")).toBe(false);
      expect(isAllowedWeChatAvatarUrl("not-a-url")).toBe(false);
      expect(
        isAllowedWeChatAvatarUrl("https://thirdwx.qlogo.cn/mmopen/a.jpg"),
      ).toBe(true);
      expect(isAllowedWeChatAvatarUrl("https://WX.QLOGO.CN/mmopen/a.jpg")).toBe(
        true,
      );
      expect(isAllowedWeChatAvatarUrl("https://example.com/avatar.jpg")).toBe(
        false,
      );
      expect(
        isAllowedWeChatAvatarUrl("https://thirdwx.qlogo.cn.evil.com/a.jpg"),
      ).toBe(false);
      expect(
        isAllowedWeChatAvatarUrl("https://user:pass@thirdwx.qlogo.cn/a.jpg"),
      ).toBe(false);
      expect(
        isAllowedWeChatAvatarUrl("https://thirdwx.qlogo.cn:8443/a.jpg"),
      ).toBe(false);
      expect(isAllowedWeChatAvatarUrl("https://thirdwx.qlogo.cn/")).toBe(false);
      expect(isAllowedWeChatAvatarUrl("https://thirdwx.qlogo.cn/a b.jpg")).toBe(
        false,
      );
      expect(isAllowedWeChatAvatarUrl("https://thirdwx.qlogo.cn\\a.jpg")).toBe(
        false,
      );
      expect(
        isAllowedWeChatAvatarUrl(
          `https://thirdwx.qlogo.cn/${"a".repeat(2040)}`,
        ),
      ).toBe(false);

      await expectConvexError(
        resolveOwnedStorageId(
          ctx,
          "https://thirdwx.qlogo.cn/mmopen/avatar.jpg",
          userId,
        ),
        "VALIDATION_ERROR",
      );
      await expectConvexError(
        resolveOwnedStorageId(ctx, "https://example.com/avatar.jpg", userId, {
          allowWeChatAvatarUrls: true,
        }),
        "VALIDATION_ERROR",
      );
      await expectConvexError(
        resolveOwnedStorageId(
          ctx,
          "http://thirdwx.qlogo.cn/mmopen/avatar.jpg",
          userId,
          {
            allowWeChatAvatarUrls: true,
          },
        ),
        "VALIDATION_ERROR",
      );
      await expectConvexError(
        resolveOwnedStorageId(ctx, "/assets/pets/cat.jpg", userId),
        "VALIDATION_ERROR",
      );
      await expectConvexError(
        resolveOwnedStorageId(ctx, "/assets/../secret.jpg", userId, {
          allowAssetPaths: true,
        }),
        "VALIDATION_ERROR",
      );
      await expectConvexError(
        resolveOwnedStorageId(ctx, "/assets/pets\\cat.jpg", userId, {
          allowAssetPaths: true,
        }),
        "VALIDATION_ERROR",
      );

      const allowedWeChatAvatar = await resolveOwnedStorageId(
        ctx,
        "https://thirdwx.qlogo.cn/mmopen/avatar.jpg",
        userId,
        { allowWeChatAvatarUrls: true },
      );
      expect(allowedWeChatAvatar).toEqual({
        fallbackUrl: "https://thirdwx.qlogo.cn/mmopen/avatar.jpg",
        storageId: null,
      });

      const allowedAsset = await resolveOwnedStorageId(
        ctx,
        "/assets/pets/cat.jpg",
        userId,
        { allowAssetPaths: true },
      );
      expect(allowedAsset).toEqual({
        fallbackUrl: "/assets/pets/cat.jpg",
        storageId: null,
      });

      await expectConvexError(
        resolveOwnedStorageId(ctx, okPayload.data.path, other.userId),
        "FORBIDDEN",
      );
      await expectConvexError(
        resolveOwnedStorageId(ctx, okPayload.data.storageId, other.userId),
        "FORBIDDEN",
      );
      await expectConvexError(
        resolveOwnedStorageId(ctx, "storage:invalid_id", userId),
        "VALIDATION_ERROR",
      );
      await expectConvexError(
        resolveOwnedStorageId(ctx, "javascript:alert(1)", userId),
        "VALIDATION_ERROR",
      );

      const strictBatch = await resolveOwnedStorageIds(
        ctx,
        [okPayload.data.path, okPayload.data.storageId, ""],
        userId,
      );
      expect(strictBatch.imageStorageIds).toEqual([okPayload.data.storageId]);
      expect(strictBatch.imageUrls).toEqual([]);

      const optInBatch = await resolveOwnedStorageIds(
        ctx,
        [
          okPayload.data.path,
          "https://wx.qlogo.cn/mmopen/a.jpg",
          "https://wx.qlogo.cn/mmopen/a.jpg",
          "/assets/pets/cat.jpg",
        ],
        userId,
        { allowAssetPaths: true, allowWeChatAvatarUrls: true },
      );
      expect(optInBatch.imageStorageIds).toEqual([okPayload.data.storageId]);
      expect(optInBatch.imageUrls).toEqual([
        "https://wx.qlogo.cn/mmopen/a.jpg",
        "/assets/pets/cat.jpg",
      ]);

      const singleUrl = await resolveMediaUrl(
        ctx,
        owned.storageId,
        "https://thirdwx.qlogo.cn/mmopen/x.png",
      );
      expect(singleUrl).toBe(okPayload.data.url);
      expect(
        await resolveMediaUrl(
          ctx,
          null,
          "  https://thirdwx.qlogo.cn/mmopen/x.png ",
        ),
      ).toBe("https://thirdwx.qlogo.cn/mmopen/x.png");
      expect(await resolveMediaUrl(ctx, undefined)).toBe("");

      const listUrls = await resolveMediaUrls(
        ctx,
        strictBatch.imageStorageIds,
        [
          okPayload.data.url,
          "https://wx.qlogo.cn/mmopen/b.jpg",
          "https://wx.qlogo.cn/mmopen/b.jpg",
          "   ",
        ],
      );
      expect(listUrls).toEqual([
        okPayload.data.url,
        "https://wx.qlogo.cn/mmopen/b.jpg",
      ]);

      await ctx.storage.delete(typedPayload.data.storageId);
      await expectConvexError(
        resolveOwnedStorageId(ctx, typedPayload.data.storageId, userId),
        "VALIDATION_ERROR",
      );
    });
  });

  test("rejects oversized Content-Length before parsing formData, blocks rate-limited requests before storage.store, and cleans up orphaned blob if recordUpload fails", async () => {
    const app = createApiRouter();
    app.route("/v1/uploads", uploadsHttp);

    const activeUser = {
      _id: "user_1" as Id<"users">,
      accountStatus: "ACTIVE",
      name: "测试用户",
      openId: "openid_1",
      ownerVerified: false,
      studentStatus: "UNVERIFIED",
      studentVerified: false,
    };

    const formDataSpy = vi.spyOn(Request.prototype, "formData");
    const storeOnHeaderReject = vi.fn().mockResolvedValue("storage_never");
    const headerRejectCtx = Object.assign({} as ActionCtx, {
      runMutation: vi.fn(),
      runQuery: vi.fn().mockResolvedValue(activeUser),
      storage: Object.assign({} as ActionCtx["storage"], {
        delete: vi.fn(),
        getUrl: vi.fn(),
        store: storeOnHeaderReject,
      }),
    });

    const headerOversizedRes = await app.fetch(
      new Request("https://example.test/v1/uploads", {
        body: "placeholder",
        headers: {
          Authorization: "Bearer tok_1",
          "Content-Length": String(MAX_UPLOAD_REQUEST_BYTES + 1),
          "Content-Type": "multipart/form-data; boundary=test",
        },
        method: "POST",
      }),
      headerRejectCtx,
    );
    expect(headerOversizedRes.status).toBe(400);
    expect(formDataSpy).not.toHaveBeenCalled();
    expect(storeOnHeaderReject).not.toHaveBeenCalled();
    formDataSpy.mockRestore();

    const storeOnRateLimit = vi.fn().mockResolvedValue("storage_never");
    const rateLimitCtx = Object.assign({} as ActionCtx, {
      runMutation: vi
        .fn()
        .mockRejectedValueOnce(
          createAppError(
            "RATE_LIMITED",
            "今日图片上传次数已达上限，请明天再试",
          ),
        ),
      runQuery: vi.fn().mockResolvedValue(activeUser),
      storage: Object.assign({} as ActionCtx["storage"], {
        delete: vi.fn(),
        getUrl: vi.fn(),
        store: storeOnRateLimit,
      }),
    });

    const rateLimitForm = new FormData();
    rateLimitForm.append("file", new Blob([PNG_BYTES]), "cat.png");
    const rateLimitedRes = await app.fetch(
      new Request("https://example.test/v1/uploads", {
        body: rateLimitForm,
        headers: { Authorization: "Bearer tok_1" },
        method: "POST",
      }),
      rateLimitCtx,
    );
    expect(rateLimitedRes.status).toBe(429);
    expect(storeOnRateLimit).not.toHaveBeenCalled();

    const deleteSpy = vi.fn().mockResolvedValue(undefined);
    const storeSpy = vi.fn().mockResolvedValue("storage_orphan_1");
    const mockStorage = Object.assign({} as ActionCtx["storage"], {
      delete: deleteSpy,
      getUrl: vi.fn().mockResolvedValue("https://storage.test/blob"),
      store: storeSpy,
    });
    const mockCtx = Object.assign({} as ActionCtx, {
      runMutation: vi
        .fn()
        .mockResolvedValueOnce(null)
        .mockRejectedValueOnce(createAppError("INTERNAL_ERROR", "写入失败")),
      runQuery: vi.fn().mockResolvedValue(activeUser),
      storage: mockStorage,
    });

    const form = new FormData();
    form.append("file", new Blob([PNG_BYTES]), "cat.png");

    const response = await app.fetch(
      new Request("https://example.test/v1/uploads", {
        body: form,
        headers: { Authorization: "Bearer tok_1" },
        method: "POST",
      }),
      mockCtx,
    );

    expect(response.status).toBe(500);
    expect(storeSpy).toHaveBeenCalledTimes(1);
    expect(deleteSpy).toHaveBeenCalledWith("storage_orphan_1");
  });

  test("rejects missing/disabled users and enforces 30/day fixed-window rate limit per ownerId", async () => {
    vi.useFakeTimers();
    const startMs = Date.UTC(2030, 5, 15, 10, 0, 0);
    vi.setSystemTime(startMs);

    const t = createTestConvex();
    const disabled = await createTestUserSession(t, {
      now: startMs,
      user: { accountStatus: "DISABLED" },
    });

    const forbiddenResp = await t.fetch(
      "/v1/uploads",
      createUploadRequest(disabled.token, new Blob([JPEG_BYTES]), "a.jpg"),
    );
    expect(forbiddenResp.status).toBe(403);

    const { token, userId } = await createTestUserSession(t, { now: startMs });
    const fakeStorageId = await t.run(async (ctx) => {
      return await ctx.storage.store(new Blob([JPEG_BYTES]));
    });
    const deletedSession = await createTestUserSession(t, {
      now: startMs,
      user: { name: "已删除" },
    });
    const deletedUserId = deletedSession.userId;
    await t.run(async (ctx) => {
      await ctx.db.delete("users", deletedUserId);
    });

    await expectConvexError(
      t.mutation(internal.uploads.ops.reserveUploadQuota, {
        ownerId: deletedUserId,
      }),
      "UNAUTHORIZED",
    );
    await expectConvexError(
      t.mutation(internal.uploads.ops.reserveUploadQuota, {
        ownerId: disabled.userId,
      }),
      "FORBIDDEN",
    );
    await expectConvexError(
      t.mutation(internal.uploads.ops.recordUpload, {
        mimeType: "image/jpeg",
        originalName: "deleted.jpg",
        ownerId: deletedUserId,
        sizeBytes: JPEG_BYTES.byteLength,
        storageId: fakeStorageId,
      }),
      "UNAUTHORIZED",
    );
    await expectConvexError(
      t.mutation(internal.uploads.ops.recordUpload, {
        mimeType: "image/jpeg",
        originalName: "disabled.jpg",
        ownerId: disabled.userId,
        sizeBytes: JPEG_BYTES.byteLength,
        storageId: fakeStorageId,
      }),
      "FORBIDDEN",
    );

    for (let index = 0; index < 30; index += 1) {
      await t.mutation(internal.uploads.ops.reserveUploadQuota, {
        ownerId: userId,
      });
    }

    const quotaAfter = await t.query(internal.uploads.ops.checkUploadQuota, {
      ownerId: userId,
    });
    expect(quotaAfter.ok).toBe(false);

    await expectConvexError(
      t.mutation(internal.uploads.ops.reserveUploadQuota, {
        ownerId: userId,
      }),
      "RATE_LIMITED",
    );

    const rateLimitedHttp = await t.fetch(
      "/v1/uploads",
      createUploadRequest(token, new Blob([JPEG_BYTES]), "31.jpg"),
    );
    expect(rateLimitedHttp.status).toBe(429);

    vi.setSystemTime(startMs + 24 * 60 * 60 * 1000);

    const quotaNextWindow = await t.query(
      internal.uploads.ops.checkUploadQuota,
      {
        ownerId: userId,
      },
    );
    expect(quotaNextWindow.ok).toBe(true);

    const nextDayHttp = await t.fetch(
      "/v1/uploads",
      createUploadRequest(token, new Blob([JPEG_BYTES]), "next-day.jpg"),
    );
    expect(nextDayHttp.status).toBe(200);
  });

  test("prunes only >24h unlinked orphan uploads while preserving legacy, linked, and recent uploads", async () => {
    vi.useFakeTimers();
    const startMs = Date.UTC(2030, 5, 15, 10, 0, 0);
    vi.setSystemTime(startMs);

    const t = createTestConvex();
    const { userId } = await createTestUserSession(t, { now: startMs });

    const seeded = await t.run(async (ctx) => {
      const legacyStorageId = await ctx.storage.store(new Blob([PNG_BYTES]));
      const legacyUploadId = await ctx.db.insert("uploads", {
        mimeType: "image/png",
        originalName: "legacy.png",
        ownerId: userId,
        sizeBytes: PNG_BYTES.byteLength,
        storageId: legacyStorageId,
      });

      const linkedStorageId = await ctx.storage.store(new Blob([PNG_BYTES]));
      const linkedUploadId = await ctx.db.insert("uploads", {
        linkedAt: null,
        mimeType: "image/png",
        originalName: "linked.png",
        ownerId: userId,
        sizeBytes: PNG_BYTES.byteLength,
        storageId: linkedStorageId,
      });
      await resolveOwnedStorageId(ctx, linkedStorageId, userId, {
        now: startMs + 1000,
      });

      const orphanStorage1 = await ctx.storage.store(new Blob([PNG_BYTES]));
      const orphanUpload1 = await ctx.db.insert("uploads", {
        linkedAt: null,
        mimeType: "image/png",
        originalName: "orphan1.png",
        ownerId: userId,
        sizeBytes: PNG_BYTES.byteLength,
        storageId: orphanStorage1,
      });

      const orphanStorage2 = await ctx.storage.store(new Blob([PNG_BYTES]));
      const orphanUpload2 = await ctx.db.insert("uploads", {
        linkedAt: null,
        mimeType: "image/png",
        originalName: "orphan2.png",
        ownerId: userId,
        sizeBytes: PNG_BYTES.byteLength,
        storageId: orphanStorage2,
      });

      const missingBlobStorageId = await ctx.storage.store(
        new Blob([PNG_BYTES]),
      );
      await ctx.storage.delete(missingBlobStorageId);
      const orphanMissingBlobUpload = await ctx.db.insert("uploads", {
        linkedAt: null,
        mimeType: "image/png",
        originalName: "orphan3.png",
        ownerId: userId,
        sizeBytes: PNG_BYTES.byteLength,
        storageId: missingBlobStorageId,
      });

      return {
        legacyStorageId,
        legacyUploadId,
        linkedStorageId,
        linkedUploadId,
        orphanMissingBlobUpload,
        orphanStorage1,
        orphanStorage2,
        orphanUpload1,
        orphanUpload2,
      };
    });

    const afterExpiryMs = startMs + ORPHAN_UPLOAD_TTL_MS + 60_000;
    vi.setSystemTime(afterExpiryMs);

    const recent = await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob([PNG_BYTES]));
      const uploadId = await ctx.db.insert("uploads", {
        linkedAt: null,
        mimeType: "image/png",
        originalName: "recent.png",
        ownerId: userId,
        sizeBytes: PNG_BYTES.byteLength,
        storageId,
      });

      return { storageId, uploadId };
    });

    const batch1 = await t.run(async (ctx) => {
      return await pruneOrphanUploadsBatchTx(ctx, {
        batchSize: 2,
        now: afterExpiryMs,
      });
    });
    expect(batch1).toEqual({
      batchSize: 2,
      deleted: 2,
      hasMore: true,
    });

    const batch2 = await t.mutation(internal.uploads.ops.pruneOrphanUploads, {
      batchSize: 2,
    });
    expect(batch2).toEqual({
      deleted: 1,
      hasMore: false,
    });

    const batch3 = await t.mutation(
      internal.uploads.ops.pruneOrphanUploads,
      {},
    );
    expect(batch3).toEqual({
      deleted: 0,
      hasMore: false,
    });

    await t.run(async (ctx) => {
      expect(await ctx.db.get("uploads", seeded.orphanUpload1)).toBeNull();
      expect(await ctx.db.get("uploads", seeded.orphanUpload2)).toBeNull();
      expect(
        await ctx.db.get("uploads", seeded.orphanMissingBlobUpload),
      ).toBeNull();
      expect(
        await ctx.db.system.get("_storage", seeded.orphanStorage1),
      ).toBeNull();
      expect(
        await ctx.db.system.get("_storage", seeded.orphanStorage2),
      ).toBeNull();

      expect(await ctx.db.get("uploads", seeded.legacyUploadId)).not.toBeNull();
      expect(
        await ctx.db.system.get("_storage", seeded.legacyStorageId),
      ).not.toBeNull();

      expect(await ctx.db.get("uploads", seeded.linkedUploadId)).not.toBeNull();
      expect(
        await ctx.db.system.get("_storage", seeded.linkedStorageId),
      ).not.toBeNull();

      expect(await ctx.db.get("uploads", recent.uploadId)).not.toBeNull();
      expect(
        await ctx.db.system.get("_storage", recent.storageId),
      ).not.toBeNull();
    });

    const multiSeed = await t.run(async (ctx) => {
      const storageA = await ctx.storage.store(new Blob([PNG_BYTES]));
      const storageB = await ctx.storage.store(new Blob([PNG_BYTES]));
      await ctx.db.insert("uploads", {
        linkedAt: null,
        mimeType: "image/png",
        originalName: "chain-a.png",
        ownerId: userId,
        sizeBytes: PNG_BYTES.byteLength,
        storageId: storageA,
      });
      await ctx.db.insert("uploads", {
        linkedAt: null,
        mimeType: "image/png",
        originalName: "chain-b.png",
        ownerId: userId,
        sizeBytes: PNG_BYTES.byteLength,
        storageId: storageB,
      });

      return { storageA, storageB };
    });

    vi.setSystemTime(afterExpiryMs + ORPHAN_UPLOAD_TTL_MS + 60_000);

    const chainedFirst = await t.mutation(
      internal.uploads.ops.pruneOrphanUploads,
      { batchSize: 1 },
    );
    expect(chainedFirst).toEqual({
      deleted: 1,
      hasMore: true,
    });

    await t.finishAllScheduledFunctions(vi.runAllTimers);

    await t.run(async (ctx) => {
      expect(await ctx.db.system.get("_storage", recent.storageId)).toBeNull();
      expect(
        await ctx.db.system.get("_storage", multiSeed.storageA),
      ).toBeNull();
      expect(
        await ctx.db.system.get("_storage", multiSeed.storageB),
      ).toBeNull();
    });
  });

  test("uploads short intro video via POST /v1/uploads/video and rejects invalid video files", async () => {
    const t = createTestConvex();
    const { token } = await createTestUserSession(t);

    const invalidResp = await t.fetch(
      "/v1/uploads/video",
      createUploadRequest(token, new Blob([PNG_BYTES]), "not-video.png"),
    );
    expect(invalidResp.status).toBe(400);

    const okResp = await t.fetch(
      "/v1/uploads/video",
      createUploadRequest(token, new Blob([MP4_BYTES]), "intro.mp4"),
    );
    expect(okResp.status).toBe(200);

    const payload = (await okResp.json()) as {
      data: {
        filename: string;
        mimeType: string;
        path: string;
        size: number;
        storageId: string;
        url: string;
      };
    };

    expect(payload.data.mimeType).toBe("video/mp4");
    expect(payload.data.filename).toBe(`${payload.data.storageId}.mp4`);
    expect(payload.data.size).toBe(MP4_BYTES.byteLength);
    expect(payload.data.path).toBe(`storage:${payload.data.storageId}`);
    expect(payload.data.url.length).toBeGreaterThan(0);
  });
});
