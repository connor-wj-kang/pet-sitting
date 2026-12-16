import { describe, expect, test, vi } from "vitest";

import type { Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";

import { internal } from "../_generated/api";
import { createAppError } from "../lib/errors";
import { createApiRouter } from "../lib/http";
import { MAX_UPLOAD_BYTES } from "../lib/media";
import {
  createTestConvex,
  createTestUserSession,
  expectConvexError,
} from "../test.setup";
import { uploadsHttp } from "./http";
import {
  resolveMediaUrl,
  resolveMediaUrls,
  resolveOwnedStorageId,
  resolveOwnedStorageIds,
} from "./model";

const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);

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
  test("uploads image via POST /v1/uploads, enforces auth, MIME, size, and strict ownership", async () => {
    const t = createTestConvex();
    const { token, userId } = await createTestUserSession(t);
    const other = await createTestUserSession(t, {
      user: { name: "其他用户" },
    });

    const unauth = await t.fetch("/v1/uploads", { method: "POST" });
    expect(unauth.status).toBe(401);

    const badForm = await t.fetch("/v1/uploads", {
      body: "not multipart",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "text/plain",
      },
      method: "POST",
    });
    expect(badForm.status).toBe(400);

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
        storageId: string;
        url: string;
      };
    };

    expect(okPayload.data.mimeType).toBe("image/png");
    expect(okPayload.data.size).toBe(PNG_BYTES.byteLength);
    expect(okPayload.data.path).toBe(`storage:${okPayload.data.storageId}`);
    expect(okPayload.data.filename).toBe(`${okPayload.data.storageId}.png`);
    expect(okPayload.data.url.length).toBeGreaterThan(0);

    await t.run(async (ctx) => {
      const owned = await resolveOwnedStorageId(
        ctx,
        okPayload.data.path,
        userId,
      );
      expect(owned.storageId).toBe(okPayload.data.storageId);
      expect(owned.fallbackUrl).toBe("");

      const ownedBare = await resolveOwnedStorageId(
        ctx,
        okPayload.data.storageId,
        userId,
      );
      expect(ownedBare.storageId).toBe(okPayload.data.storageId);

      const emptyRef = await resolveOwnedStorageId(ctx, "   ", userId);
      expect(emptyRef).toEqual({ fallbackUrl: "", storageId: null });

      await expectConvexError(
        resolveOwnedStorageId(ctx, "https://example.com/avatar.jpg", userId),
        "VALIDATION_ERROR",
      );
      await expectConvexError(
        resolveOwnedStorageId(ctx, "http://example.com/avatar.jpg", userId, {
          allowHttpsUrls: true,
        }),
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

      const allowedHttps = await resolveOwnedStorageId(
        ctx,
        "https://example.com/avatar.jpg",
        userId,
        { allowHttpsUrls: true },
      );
      expect(allowedHttps).toEqual({
        fallbackUrl: "https://example.com/avatar.jpg",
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
          "https://example.com/a.jpg",
          "https://example.com/a.jpg",
          "/assets/pets/cat.jpg",
        ],
        userId,
        { allowAssetPaths: true, allowHttpsUrls: true },
      );
      expect(optInBatch.imageStorageIds).toEqual([okPayload.data.storageId]);
      expect(optInBatch.imageUrls).toEqual([
        "https://example.com/a.jpg",
        "/assets/pets/cat.jpg",
      ]);

      const singleUrl = await resolveMediaUrl(
        ctx,
        owned.storageId,
        "https://fallback.test/x.png",
      );
      expect(singleUrl).toBe(okPayload.data.url);
      expect(
        await resolveMediaUrl(ctx, null, "  https://fallback.test/x.png "),
      ).toBe("https://fallback.test/x.png");
      expect(await resolveMediaUrl(ctx, undefined)).toBe("");

      const listUrls = await resolveMediaUrls(
        ctx,
        strictBatch.imageStorageIds,
        [
          okPayload.data.url,
          "https://example.com/b.jpg",
          "https://example.com/b.jpg",
          "   ",
        ],
      );
      expect(listUrls).toEqual([
        okPayload.data.url,
        "https://example.com/b.jpg",
      ]);
    });
  });

  test("cleans up orphaned storage blob when recordUpload fails", async () => {
    const app = createApiRouter();
    app.route("/v1/uploads", uploadsHttp);

    const deleteSpy = vi.fn().mockResolvedValue(undefined);
    const storeSpy = vi.fn().mockResolvedValue("storage_orphan_1");
    let queryCount = 0;
    const mockStorage = Object.assign({} as ActionCtx["storage"], {
      delete: deleteSpy,
      getUrl: vi.fn().mockResolvedValue("https://storage.test/blob"),
      store: storeSpy,
    });
    const mockCtx = Object.assign({} as ActionCtx, {
      runMutation: vi
        .fn()
        .mockRejectedValue(
          createAppError(
            "RATE_LIMITED",
            "今日图片上传次数已达上限，请明天再试",
          ),
        ),
      runQuery: vi.fn().mockImplementation(async () => {
        queryCount += 1;

        if (queryCount === 1) {
          return {
            _id: "user_1" as Id<"users">,
            accountStatus: "ACTIVE",
            name: "测试用户",
            openId: "openid_1",
            ownerVerified: false,
            studentStatus: "UNVERIFIED",
            studentVerified: false,
          };
        }

        return { ok: true };
      }),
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

    expect(response.status).toBe(429);
    expect(storeSpy).toHaveBeenCalledTimes(1);
    expect(deleteSpy).toHaveBeenCalledWith("storage_orphan_1");
  });

  test("rejects disabled user and enforces 30/day rate limit with recordUpload checks", async () => {
    const t = createTestConvex();
    const disabled = await createTestUserSession(t, {
      user: { accountStatus: "DISABLED" },
    });

    const forbiddenResp = await t.fetch(
      "/v1/uploads",
      createUploadRequest(disabled.token, new Blob([JPEG_BYTES]), "a.jpg"),
    );
    expect(forbiddenResp.status).toBe(403);

    const { token, userId } = await createTestUserSession(t);
    const fakeStorageId = await t.run(async (ctx) => {
      return await ctx.storage.store(new Blob([JPEG_BYTES]));
    });

    await expectConvexError(
      t.mutation(internal.uploads.ops.recordUpload, {
        mimeType: "image/jpeg",
        now: Date.now(),
        originalName: "disabled.jpg",
        ownerId: disabled.userId,
        sizeBytes: JPEG_BYTES.byteLength,
        storageId: fakeStorageId,
      }),
      "FORBIDDEN",
    );

    const now = Date.UTC(2026, 11, 10, 4, 0, 0);

    for (let index = 0; index < 30; index += 1) {
      await t.mutation(internal.uploads.ops.recordUpload, {
        mimeType: "image/jpeg",
        now,
        originalName: `img_${String(index)}.jpg`,
        ownerId: userId,
        sizeBytes: JPEG_BYTES.byteLength,
        storageId: fakeStorageId,
      });
    }

    const quotaAfter = await t.query(internal.uploads.ops.checkUploadQuota, {
      now,
      ownerId: userId,
    });
    expect(quotaAfter.ok).toBe(false);

    await expectConvexError(
      t.mutation(internal.uploads.ops.recordUpload, {
        mimeType: "image/jpeg",
        now,
        originalName: "over.jpg",
        ownerId: userId,
        sizeBytes: JPEG_BYTES.byteLength,
        storageId: fakeStorageId,
      }),
      "RATE_LIMITED",
    );

    const todayNow = Date.now();
    const todayUser = await createTestUserSession(t);
    for (let index = 0; index < 30; index += 1) {
      await t.mutation(internal.uploads.ops.recordUpload, {
        mimeType: "image/jpeg",
        now: todayNow,
        originalName: `today_${String(index)}.jpg`,
        ownerId: todayUser.userId,
        sizeBytes: JPEG_BYTES.byteLength,
        storageId: fakeStorageId,
      });
    }

    const rateLimitedHttp = await t.fetch(
      "/v1/uploads",
      createUploadRequest(todayUser.token, new Blob([JPEG_BYTES]), "31.jpg"),
    );
    expect(rateLimitedHttp.status).toBe(429);

    expect(token.length).toBeGreaterThan(0);
  });
});
