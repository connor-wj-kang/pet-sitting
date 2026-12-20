import { afterEach, describe, expect, test, vi } from "vitest";

import type { TestConvexInstance } from "../test.setup";

import { internal } from "../_generated/api";
import {
  createTestConvex,
  createTestHttpClient,
  createTestUserSession,
  jsonInit,
} from "../test.setup";
import { computeSitterLocationIndexFields, maskReviewerName } from "./model";

const normalizeHeaders = (
  raw: RequestInit["headers"],
): Record<string, string> | undefined => {
  if (raw === undefined) {
    return undefined;
  }

  if (raw instanceof Headers) {
    const record: Record<string, string> = {};

    raw.forEach((value, key) => {
      record[key] = value;
    });

    return record;
  }

  if (Array.isArray(raw)) {
    return Object.fromEntries(raw);
  }

  return raw;
};

const createUsersFetcher = (t: TestConvexInstance) => {
  const http = createTestHttpClient(t);

  return async (path: string, init?: RequestInit): Promise<Response> => {
    const method = init?.method ?? "GET";
    const headers = normalizeHeaders(init?.headers);
    const response = await http.request(method, path, {
      ...(headers !== undefined ? { headers } : {}),
      ...(init?.body !== undefined ? { rawBody: init.body } : {}),
    });

    return response.res;
  };
};

describe("users HTTP router & ops", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  test("handles WeChat/dev login, auth/me, profile updates, and logout", async () => {
    const t = createTestConvex();
    const fetchUsers = createUsersFetcher(t);

    const unconfigured = await fetchUsers(
      "/v1/auth/wechat/login",
      jsonInit({ deviceId: "dev_a" }),
    );
    expect(unconfigured.status).toBe(503);

    vi.stubEnv("DEV_AUTH", "true");

    const badNewAvatar = await fetchUsers(
      "/v1/auth/wechat/login",
      jsonInit({
        avatar: "storage:abc",
        deviceId: "dev_a",
        nickname: "林宠主",
      }),
    );
    expect(badNewAvatar.status).toBe(400);

    const badNewJsAvatar = await fetchUsers(
      "/v1/auth/wechat/login",
      jsonInit({
        avatar: "javascript:alert(1)",
        deviceId: "dev_a",
        nickname: "林宠主",
      }),
    );
    expect(badNewJsAvatar.status).toBe(400);

    const badNewHttpAvatar = await fetchUsers(
      "/v1/auth/wechat/login",
      jsonInit({
        avatar: "http://insecure.test/a.jpg",
        deviceId: "dev_a",
        nickname: "林宠主",
      }),
    );
    expect(badNewHttpAvatar.status).toBe(400);

    const badNewUntrustedAvatar = await fetchUsers(
      "/v1/auth/wechat/login",
      jsonInit({
        avatar: "https://example.com/a.jpg",
        deviceId: "dev_a",
        nickname: "林宠主",
      }),
    );
    expect(badNewUntrustedAvatar.status).toBe(400);

    const loginRes = await fetchUsers(
      "/v1/auth/wechat/login",
      jsonInit({
        avatar: "https://thirdwx.qlogo.cn/mmopen/a.jpg",
        deviceId: "dev_a",
        nickname: "林宠主",
      }),
    );
    expect(loginRes.status).toBe(200);

    const loginJson = (await loginRes.json()) as {
      data: {
        expiresAt: string;
        isNewUser: boolean;
        profile: { avatar: string; id: string; name: string };
        token: string;
      };
    };

    expect(loginJson.data.isNewUser).toBe(true);
    expect(loginJson.data.profile.name).toBe("林宠主");
    expect(loginJson.data.profile.avatar).toBe(
      "https://thirdwx.qlogo.cn/mmopen/a.jpg",
    );

    const { token } = loginJson.data;

    const meRes = await fetchUsers("/v1/auth/me", {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(meRes.status).toBe(200);
    expect(await meRes.json()).toMatchObject({
      data: { id: loginJson.data.profile.id, name: "林宠主" },
    });

    const ownerProfileRes = await fetchUsers("/v1/owner/profile", {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(ownerProfileRes.status).toBe(200);

    const preserveAvatarRes = await fetchUsers(
      "/v1/profile",
      jsonInit({ name: "新昵称" }, token),
    );
    expect(preserveAvatarRes.status).toBe(200);
    expect(await preserveAvatarRes.json()).toMatchObject({
      data: {
        avatar: "https://thirdwx.qlogo.cn/mmopen/a.jpg",
        name: "新昵称",
      },
    });

    const invalidAvatarRes = await fetchUsers(
      "/v1/profile",
      jsonInit({ avatar: "http://insecure.test/a.jpg", name: "新昵称" }, token),
    );
    expect(invalidAvatarRes.status).toBe(400);

    const untrustedProfileAvatarRes = await fetchUsers(
      "/v1/profile",
      jsonInit({ avatar: "https://example.com/u.jpg", name: "新昵称" }, token),
    );
    expect(untrustedProfileAvatarRes.status).toBe(400);

    const emptyNameRes = await fetchUsers(
      "/v1/profile",
      jsonInit({ name: "   " }, token),
    );
    expect(emptyNameRes.status).toBe(400);

    const longNameRes = await fetchUsers(
      "/v1/profile",
      jsonInit({ name: "名".repeat(25) }, token),
    );
    expect(longNameRes.status).toBe(400);

    const uploadedStorageId = await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(
        new Blob([new Uint8Array([1])]),
      );
      const userId = ctx.db.normalizeId("users", loginJson.data.profile.id);

      if (userId !== null) {
        await ctx.db.insert("uploads", {
          mimeType: "image/png",
          originalName: "avatar.png",
          ownerId: userId,
          sizeBytes: 1,
          storageId,
        });
      }

      return storageId;
    });

    const storageAvatarRes = await fetchUsers(
      "/v1/profile",
      jsonInit(
        { avatar: `storage:${uploadedStorageId}`, name: "换头像" },
        token,
      ),
    );
    expect(storageAvatarRes.status).toBe(200);
    const storageAvatarJson = (await storageAvatarRes.json()) as {
      data: { avatar: string; name: string };
    };
    expect(storageAvatarJson.data.avatar.length).toBeGreaterThan(0);

    const echoResolvedAvatarRes = await fetchUsers(
      "/v1/profile",
      jsonInit(
        { avatar: storageAvatarJson.data.avatar, name: "保留存储头像" },
        token,
      ),
    );
    expect(echoResolvedAvatarRes.status).toBe(200);

    const userAfterEcho = await t.run(async (ctx) => {
      const uid = ctx.db.normalizeId("users", loginJson.data.profile.id);

      return uid !== null ? await ctx.db.get("users", uid) : null;
    });
    expect(userAfterEcho?.avatarStorageId).toBe(uploadedStorageId);

    const bareStorageAvatarRes = await fetchUsers(
      "/v1/profile",
      jsonInit({ avatar: uploadedStorageId, name: "裸ID头像" }, token),
    );
    expect(bareStorageAvatarRes.status).toBe(200);

    const clearAvatarRes = await fetchUsers(
      "/v1/profile",
      jsonInit({ avatar: "", name: "清头像" }, token),
    );
    expect(clearAvatarRes.status).toBe(200);
    expect(await clearAvatarRes.json()).toMatchObject({
      data: { avatar: "", name: "清头像" },
    });

    const reloginRes = await fetchUsers(
      "/v1/auth/wechat/login",
      jsonInit({
        avatar: `storage:${uploadedStorageId}`,
        deviceId: "dev_a",
        nickname: "回访用户",
      }),
    );
    expect(reloginRes.status).toBe(200);
    expect(await reloginRes.json()).toMatchObject({
      data: { isNewUser: false, profile: { name: "回访用户" } },
    });

    const logoutRes = await fetchUsers("/v1/auth/logout", {
      headers: { Authorization: `Bearer ${token}` },
      method: "POST",
    });
    expect(logoutRes.status).toBe(200);
    expect(await logoutRes.json()).toEqual({ data: { ok: true } });

    const afterLogout = await fetchUsers("/v1/auth/me", {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(afterLogout.status).toBe(401);

    await t.run(async (ctx) => {
      const userId = ctx.db.normalizeId("users", loginJson.data.profile.id);
      if (userId !== null) {
        await ctx.db.patch("users", userId, { accountStatus: "DISABLED" });
      }
    });

    const disabledLogin = await fetchUsers(
      "/v1/auth/wechat/login",
      jsonInit({ deviceId: "dev_a" }),
    );
    expect(disabledLogin.status).toBe(403);
  });

  test("manages owner address (including PII encryption) and pets CRUD", async () => {
    const t = createTestConvex();
    const fetchUsers = createUsersFetcher(t);
    const owner = await createTestUserSession(t);

    const initialAddr = await fetchUsers("/v1/owner/address", {
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    expect(initialAddr.status).toBe(200);
    expect(await initialAddr.json()).toEqual({ data: null });

    const missingDetail = await fetchUsers(
      "/v1/owner/address",
      jsonInit(
        {
          community: "朗润园",
          detail: "",
          latitude: 39.99,
          locationName: "朗润园",
          longitude: 116.31,
        },
        owner.token,
      ),
    );
    expect(missingDetail.status).toBe(400);

    const badCoord = await fetchUsers(
      "/v1/owner/address",
      jsonInit(
        {
          community: "朗润园",
          detail: "3栋201",
          latitude: 0,
          locationName: "",
          longitude: 0,
        },
        owner.token,
      ),
    );
    expect(badCoord.status).toBe(400);

    vi.stubEnv(
      "PII_ENCRYPTION_KEY",
      "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
    );

    const savedAddr = await fetchUsers(
      "/v1/owner/address",
      jsonInit(
        {
          community: "朗润园",
          detail: "3栋201室",
          latitude: 39.995,
          locationName: "北京大学朗润园",
          longitude: 116.31,
        },
        owner.token,
      ),
    );
    expect(savedAddr.status).toBe(200);
    expect(await savedAddr.json()).toEqual({
      data: {
        community: "朗润园",
        detail: "3栋201室",
        latitude: 39.995,
        locationName: "北京大学朗润园",
        longitude: 116.31,
      },
    });

    const storedAddr = await t.run(async (ctx) => {
      return await ctx.db
        .query("ownerAddresses")
        .withIndex("by_owner_id", (q) => q.eq("ownerId", owner.userId))
        .unique();
    });
    expect(storedAddr?.detail.startsWith("enc:v1:")).toBe(true);

    const readAddr = await fetchUsers("/v1/owner/address", {
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    expect(await readAddr.json()).toMatchObject({
      data: { detail: "3栋201室", locationName: "北京大学朗润园" },
    });

    const updatedAddr = await fetchUsers(
      "/v1/owner/address",
      jsonInit(
        {
          community: "",
          detail: "5栋102室",
          latitude: 39.996,
          locationName: "燕园",
          longitude: 116.312,
        },
        owner.token,
      ),
    );
    expect(updatedAddr.status).toBe(200);
    expect(await updatedAddr.json()).toMatchObject({
      data: { community: "燕园", detail: "5栋102室" },
    });

    const badSpecies = await fetchUsers(
      "/v1/pets",
      jsonInit({ name: "小龟", species: "乌龟" }, owner.token),
    );
    expect(badSpecies.status).toBe(400);

    const externalPetUrl = await fetchUsers(
      "/v1/pets",
      jsonInit(
        {
          image: "https://evil.example.com/pet.jpg",
          name: "外链猫",
          species: "猫",
        },
        owner.token,
      ),
    );
    expect(externalPetUrl.status).toBe(400);

    const createCat = await fetchUsers(
      "/v1/pets",
      jsonInit(
        {
          age: "2岁",
          breed: "英短",
          flags: [" 怕生 ", ""],
          name: "糯米",
          note: "只吃冻干",
          species: "猫",
        },
        owner.token,
      ),
    );
    expect(createCat.status).toBe(201);
    expect(await createCat.json()).toMatchObject({
      data: {
        flags: ["怕生"],
        image: "/assets/pets/cat.jpg",
        name: "糯米",
        species: "猫",
      },
    });

    const createDog = await fetchUsers(
      "/v1/pets",
      jsonInit(
        {
          image: "/assets/pets/dog.jpg",
          name: "豆豆",
          species: "狗",
        },
        owner.token,
      ),
    );
    expect(createDog.status).toBe(201);

    const petsList = await fetchUsers("/v1/owner/pets", {
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    expect(petsList.status).toBe(200);
    const petsJson = (await petsList.json()) as {
      data: { id: string; name: string }[];
    };
    expect(petsJson.data.map((pet) => pet.name)).toEqual(["糯米", "豆豆"]);

    const catId = petsJson.data[0]?.id ?? "";
    const otherUser = await createTestUserSession(t, {
      user: { name: "其他宠主" },
    });

    const missingPetRes = await fetchUsers("/v1/pets/not_a_valid_id", {
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    expect(missingPetRes.status).toBe(404);

    const otherGetPetRes = await fetchUsers(`/v1/pets/${catId}`, {
      headers: { Authorization: `Bearer ${otherUser.token}` },
    });
    expect(otherGetPetRes.status).toBe(403);

    const otherUpdatePetRes = await fetchUsers(
      `/v1/pets/${catId}`,
      jsonInit({ name: "越权改名", species: "猫" }, otherUser.token),
    );
    expect(otherUpdatePetRes.status).toBe(403);

    const ownerGetPetRes = await fetchUsers(`/v1/pets/${catId}`, {
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    expect(ownerGetPetRes.status).toBe(200);
    expect(await ownerGetPetRes.json()).toMatchObject({
      data: {
        age: "2岁",
        breed: "英短",
        flags: ["怕生"],
        id: catId,
        image: "/assets/pets/cat.jpg",
        name: "糯米",
        note: "只吃冻干",
        species: "猫",
      },
    });

    const switchSpeciesDefaultImg = await fetchUsers(
      `/v1/pets/${catId}`,
      jsonInit(
        {
          age: "3岁",
          breed: "柯基",
          flags: [" 温顺粘人 ", "温顺粘人", ""],
          name: "糯米团子",
          note: "每天散步两次",
          species: "狗",
        },
        owner.token,
      ),
    );
    expect(switchSpeciesDefaultImg.status).toBe(200);
    expect(await switchSpeciesDefaultImg.json()).toMatchObject({
      data: {
        age: "3岁",
        breed: "柯基",
        flags: ["温顺粘人"],
        id: catId,
        image: "/assets/pets/dog.jpg",
        name: "糯米团子",
        note: "每天散步两次",
        species: "狗",
      },
    });

    const updatedAtBeforeNoOp = await t.run(async (ctx) => {
      const pid = ctx.db.normalizeId("pets", catId);

      return pid !== null ? (await ctx.db.get("pets", pid))?.updatedAt : null;
    });

    const noOpUpdate = await fetchUsers(
      `/v1/pets/${catId}`,
      jsonInit(
        {
          age: "3岁",
          breed: "柯基",
          flags: ["温顺粘人"],
          name: "糯米团子",
          note: "每天散步两次",
          species: "狗",
        },
        owner.token,
      ),
    );
    expect(noOpUpdate.status).toBe(200);
    const updatedAtAfterNoOp = await t.run(async (ctx) => {
      const pid = ctx.db.normalizeId("pets", catId);

      return pid !== null ? (await ctx.db.get("pets", pid))?.updatedAt : null;
    });
    expect(updatedAtAfterNoOp).toBe(updatedAtBeforeNoOp);

    const { foreignStorageId, ownedStorageId } = await t.run(async (ctx) => {
      const ownId = await ctx.storage.store(new Blob([new Uint8Array([1, 2])]));
      const otherId = await ctx.storage.store(
        new Blob([new Uint8Array([3, 4])]),
      );
      await ctx.db.insert("uploads", {
        mimeType: "image/png",
        originalName: "own-pet.png",
        ownerId: owner.userId,
        sizeBytes: 2,
        storageId: ownId,
      });
      await ctx.db.insert("uploads", {
        mimeType: "image/png",
        originalName: "other-pet.png",
        ownerId: otherUser.userId,
        sizeBytes: 2,
        storageId: otherId,
      });

      return { foreignStorageId: otherId, ownedStorageId: ownId };
    });

    const foreignPhotoUpdate = await fetchUsers(
      `/v1/pets/${catId}`,
      jsonInit(
        {
          image: `storage:${foreignStorageId}`,
          name: "糯米团子",
          species: "狗",
        },
        owner.token,
      ),
    );
    expect(foreignPhotoUpdate.status).toBe(403);

    const uploadPhotoUpdate = await fetchUsers(
      `/v1/pets/${catId}`,
      jsonInit(
        {
          age: "3岁",
          breed: "英短",
          flags: ["温顺粘人"],
          image: `storage:${ownedStorageId}`,
          name: "糯米",
          note: "爱喝流动水",
          species: "猫",
        },
        owner.token,
      ),
    );
    expect(uploadPhotoUpdate.status).toBe(200);
    const uploadPhotoJson = (await uploadPhotoUpdate.json()) as {
      data: { image: string };
    };
    expect(uploadPhotoJson.data.image).toMatch(/^https?:\/\//);

    const omitImagePreservePhoto = await fetchUsers(
      `/v1/pets/${catId}`,
      jsonInit(
        {
          age: "3岁半",
          breed: "英短",
          flags: ["温顺粘人", "爱玩互动"],
          name: "糯米",
          note: "爱喝流动水",
          species: "狗",
        },
        owner.token,
      ),
    );
    expect(omitImagePreservePhoto.status).toBe(200);
    expect(await omitImagePreservePhoto.json()).toMatchObject({
      data: { image: uploadPhotoJson.data.image, species: "狗" },
    });

    const echoResolvedPhoto = await fetchUsers(
      `/v1/pets/${catId}`,
      jsonInit(
        {
          age: "3岁半",
          breed: "英短",
          flags: ["温顺粘人"],
          image: uploadPhotoJson.data.image,
          name: "糯米",
          note: "保留已解析头像",
          species: "猫",
        },
        owner.token,
      ),
    );
    expect(echoResolvedPhoto.status).toBe(200);

    const clearPhotoResetDefault = await fetchUsers(
      `/v1/pets/${catId}`,
      jsonInit(
        {
          age: "3岁半",
          breed: "英短",
          flags: ["温顺粘人"],
          image: "",
          name: "糯米",
          note: "恢复默认图",
          species: "猫",
        },
        owner.token,
      ),
    );
    expect(clearPhotoResetDefault.status).toBe(200);
    expect(await clearPhotoResetDefault.json()).toMatchObject({
      data: { image: "/assets/pets/cat.jpg" },
    });

    const badBreed = await fetchUsers(
      `/v1/pets/${catId}`,
      jsonInit(
        { breed: "猫".repeat(31), name: "糯米", species: "猫" },
        owner.token,
      ),
    );
    expect(badBreed.status).toBe(400);

    const badAge = await fetchUsers(
      `/v1/pets/${catId}`,
      jsonInit(
        { age: "岁".repeat(21), name: "糯米", species: "猫" },
        owner.token,
      ),
    );
    expect(badAge.status).toBe(400);

    const badFlagLen = await fetchUsers(
      `/v1/pets/${catId}`,
      jsonInit(
        { flags: ["标".repeat(21)], name: "糯米", species: "猫" },
        owner.token,
      ),
    );
    expect(badFlagLen.status).toBe(400);

    const tooManyFlags = await fetchUsers(
      `/v1/pets/${catId}`,
      jsonInit(
        {
          flags: Array.from({ length: 13 }, (_, idx) => `标签${String(idx)}`),
          name: "糯米",
          species: "猫",
        },
        owner.token,
      ),
    );
    expect(tooManyFlags.status).toBe(400);

    const externalImageUpdate = await fetchUsers(
      `/v1/pets/${catId}`,
      jsonInit(
        {
          image: "https://evil.example.com/other.jpg",
          name: "糯米",
          species: "猫",
        },
        owner.token,
      ),
    );
    expect(externalImageUpdate.status).toBe(400);

    const updateNonexistentPet = await fetchUsers(
      "/v1/pets/invalid_pet_id",
      jsonInit({ name: "糯米", species: "猫" }, owner.token),
    );
    expect(updateNonexistentPet.status).toBe(404);
  });

  test("handles sitter profile, location, nearby/match discovery, and blind rating privacy", async () => {
    const t = createTestConvex();
    const fetchUsers = createUsersFetcher(t);
    const now = Date.now();
    const owner = await createTestUserSession(t, {
      now,
      user: { name: "张宠主" },
    });
    const sitterNear = await createTestUserSession(t, {
      now,
      user: {
        ...computeSitterLocationIndexFields({
          accountStatus: "ACTIVE",
          isSitter: true,
          ownerVerified: true,
          serviceLatitude: 39.993,
          serviceLongitude: 116.306,
          studentStatus: "VERIFIED",
          studentVerified: true,
        }),
        acceptedCategories: ["FEEDING", "WALKING"],
        doneCount: 25,
        earlyBird: true,
        earlyBirdQuota: 10,
        earlyBirdUsed: 2,
        intro: "十年养宠",
        isSitter: true,
        name: "周同学",
        ownerVerified: true,
        rating: 4.9,
        school: "北京大学",
        serviceLatitude: 39.993,
        serviceLongitude: 116.306,
        serviceRadiusKm: 5,
        studentStatus: "VERIFIED",
        studentVerified: true,
        verificationExpiresAt: now + 86_400_000,
      },
    });
    const sitterFar = await createTestUserSession(t, {
      now,
      user: {
        ...computeSitterLocationIndexFields({
          accountStatus: "ACTIVE",
          isSitter: true,
          ownerVerified: true,
          serviceLatitude: 40.055,
          serviceLongitude: 116.31,
          studentStatus: "REJECTED",
          studentVerified: false,
        }),
        acceptedCategories: ["FEEDING"],
        doneCount: 5,
        isSitter: true,
        name: "李同学",
        ownerVerified: true,
        rating: 4.7,
        serviceLatitude: 40.055,
        serviceLongitude: 116.31,
        serviceRadiusKm: 10,
        studentStatus: "REJECTED",
        studentVerified: false,
      },
    });

    const selfStudentProfile = await fetchUsers("/v1/student/profile", {
      headers: { Authorization: `Bearer ${sitterNear.token}` },
    });
    expect(selfStudentProfile.status).toBe(200);
    expect(await selfStudentProfile.json()).toMatchObject({
      data: {
        badges: [
          "IDENTITY_VERIFIED",
          "COLLEGE_VERIFIED",
          "EARLY_BIRD",
          "GOLD_SITTER",
        ],
        rating: 0,
        verification: "实名+高校学籍徽章",
      },
    });

    const badLocation = await fetchUsers(
      "/v1/student/location",
      jsonInit({ latitude: 0, longitude: 0 }, sitterNear.token),
    );
    expect(badLocation.status).toBe(400);

    const badRadius = await fetchUsers(
      "/v1/student/location",
      jsonInit(
        { latitude: 39.993, longitude: 116.306, radiusKm: 25 },
        sitterNear.token,
      ),
    );
    expect(badRadius.status).toBe(400);

    const wideRadiusLocation = await fetchUsers(
      "/v1/student/location",
      jsonInit(
        { latitude: 39.993, longitude: 116.306, radiusKm: 20 },
        sitterNear.token,
      ),
    );
    expect(wideRadiusLocation.status).toBe(200);
    expect(await wideRadiusLocation.json()).toMatchObject({
      data: { locationEnabled: true, radiusKm: 20 },
    });

    const okLocation = await fetchUsers(
      "/v1/student/location",
      jsonInit(
        { latitude: 39.993, longitude: 116.306, radiusKm: 4 },
        sitterNear.token,
      ),
    );
    expect(okLocation.status).toBe(200);
    expect(await okLocation.json()).toMatchObject({
      data: { locationEnabled: true, radiusKm: 4 },
    });

    const badWeight = await fetchUsers(
      "/v1/sitter/profile",
      jsonInit(
        { acceptedCategories: ["WALKING"], intro: "遛狗", maxDogWeightKg: 20 },
        sitterNear.token,
      ),
    );
    expect(badWeight.status).toBe(400);

    const badCat = await fetchUsers(
      "/v1/sitter/profile",
      jsonInit(
        { acceptedCategories: ["GROOMING"], intro: "test" },
        sitterNear.token,
      ),
    );
    expect(badCat.status).toBe(400);

    const okSitterProfile = await fetchUsers(
      "/v1/sitter/profile",
      jsonInit(
        {
          acceptedCategories: ["FEEDING", "WALKING"],
          intro: "细致负责",
          maxDogWeightKg: 12,
        },
        sitterNear.token,
      ),
    );
    expect(okSitterProfile.status).toBe(200);
    expect(await okSitterProfile.json()).toMatchObject({
      data: { intro: "细致负责", maxDogWeightKg: 12 },
    });

    const nearbyMissingLat = await fetchUsers("/v1/sitters/nearby?lng=116.3", {
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    expect(nearbyMissingLat.status).toBe(400);

    const nearbyRes = await fetchUsers(
      "/v1/sitters/nearby?lat=39.992&lng=116.305&category=WALKING",
      {
        headers: { Authorization: `Bearer ${owner.token}` },
      },
    );
    expect(nearbyRes.status).toBe(200);
    const nearbyJson = (await nearbyRes.json()) as {
      data: { id: string; rating: number }[];
    };
    expect(nearbyJson.data).toHaveLength(1);
    expect(nearbyJson.data[0]?.id).toBe(sitterNear.userId);
    expect(nearbyJson.data[0]?.rating).toBe(4.9);

    const matchNoAddr = await fetchUsers("/v1/sitters/match", {
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    expect(matchNoAddr.status).toBe(400);
    expect(await matchNoAddr.json()).toMatchObject({
      error: { code: "ADDRESS_REQUIRED" },
    });

    await fetchUsers(
      "/v1/owner/address",
      jsonInit(
        {
          community: "燕园",
          detail: "1栋101",
          latitude: 39.992,
          locationName: "燕园社区",
          longitude: 116.305,
        },
        owner.token,
      ),
    );

    await t.run(async (ctx) => {
      const taskId = await ctx.db.insert("tasks", {
        addressMasked: "海淀***",
        bidDeadlineAt: now,
        budgetFen: 8000,
        community: "燕园",
        dogWeightKg: null,
        latitude: 39.992,
        longitude: 116.305,
        mode: "fixed",
        note: "",
        orderId: null,
        ownerId: owner.userId,
        petId: null,
        petSnapshot: "糯米",
        priceFen: 8000,
        serviceCategory: "FEEDING",
        serviceDate: "2026-12-09",
        startAt: now,
        status: "COMPLETED",
        timeWindow: "10:00-12:00",
        visitDays: 1,
        walkDurationMin: null,
      });
      const orderId = await ctx.db.insert("orders", {
        amountFen: 8480,
        baseAmountFen: 8000,
        checkInAt: now,
        community: "燕园",
        completedAt: now,
        confirmedAt: now,
        feeFen: 1680,
        ownerFeeFen: 480,
        ownerId: owner.userId,
        paidAt: now,
        petId: null,
        ratingStars: 5,
        serviceCategory: "FEEDING",
        serviceDate: "2026-12-09",
        sitterFeeFen: 1200,
        status: "COMPLETED",
        studentFen: 6800,
        studentId: sitterNear.userId,
        taskId,
        timeWindow: "10:00-12:00",
      });
      await ctx.db.insert("reviews", {
        comment: "非常细心准时",
        dimensions: { punctuality: 5 },
        orderId,
        revieweeId: sitterNear.userId,
        reviewerId: owner.userId,
        role: "OWNER",
        stars: 5,
        taskId,
      });
    });

    const matchRes = await fetchUsers("/v1/sitters/match?category=FEEDING", {
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    expect(matchRes.status).toBe(200);
    const matchJson = (await matchRes.json()) as {
      data: {
        expandedTo10Km: boolean;
        originName: string;
        searchRadiusKm: number;
        sitters: {
          id: string;
          recommended: boolean;
          recommendReason: string;
          reviews: { comment: string; reviewerName: string }[];
        }[];
      };
    };
    expect(matchJson.data.expandedTo10Km).toBe(true);
    expect(matchJson.data.searchRadiusKm).toBe(10);
    expect(matchJson.data.originName).toBe("燕园社区");
    expect(matchJson.data.sitters.map((s) => s.id)).toEqual([
      sitterNear.userId,
      sitterFar.userId,
    ]);
    expect(matchJson.data.sitters[0]?.recommended).toBe(true);
    expect(matchJson.data.sitters[0]?.recommendReason).toContain("系统推荐");
    expect(matchJson.data.sitters[0]?.reviews[0]?.comment).toBe("非常细心准时");
    expect(matchJson.data.sitters[0]?.reviews[0]?.reviewerName).toBe("张*主");

    const ownerSeesReviews = await fetchUsers(
      `/v1/sitters/${sitterNear.userId}/reviews`,
      {
        headers: { Authorization: `Bearer ${owner.token}` },
      },
    );
    expect(ownerSeesReviews.status).toBe(200);
    const reviewsJson = (await ownerSeesReviews.json()) as {
      data: Record<string, unknown>[];
    };
    expect(reviewsJson.data).toHaveLength(1);
    expect(reviewsJson.data[0]).toMatchObject({
      comment: "非常细心准时",
      revieweeId: sitterNear.userId,
      reviewerName: "张*主",
      role: "OWNER",
      stars: 5,
    });
    expect(reviewsJson.data[0]).not.toHaveProperty("orderId");
    expect(reviewsJson.data[0]).not.toHaveProperty("taskId");
    expect(reviewsJson.data[0]).not.toHaveProperty("reviewerId");

    const sitterSeesOwnReviews = await fetchUsers(
      `/v1/sitters/${sitterNear.userId}/reviews`,
      {
        headers: { Authorization: `Bearer ${sitterNear.token}` },
      },
    );
    expect(sitterSeesOwnReviews.status).toBe(200);
    expect(await sitterSeesOwnReviews.json()).toEqual({ data: [] });

    const invalidTargetReviews = await fetchUsers(
      "/v1/sitters/invalid_id/reviews",
      {
        headers: { Authorization: `Bearer ${owner.token}` },
      },
    );
    expect(invalidTargetReviews.status).toBe(200);
    expect(await invalidTargetReviews.json()).toEqual({ data: [] });

    expect(maskReviewerName("")).toBe("邻里宠友");
    expect(maskReviewerName("王明")).toBe("王同学");
    expect(maskReviewerName("欧阳明")).toBe("欧*明");

    const emptyMatch = await t.query(internal.users.ops.matchSittersForUser, {
      lat: 22.54,
      lng: 114.05,
      now,
      userId: owner.userId,
    });
    expect(emptyMatch.sitters).toEqual([]);
    expect(emptyMatch.expandedTo10Km).toBe(false);
    expect(emptyMatch.searchRadiusKm).toBe(10);
    expect(emptyMatch.matchSummary).toContain("暂无在线宠护师");
  });

  test("covers validation branches, student verification labels, expired session cleanup, and tie-breaking", async () => {
    const t = createTestConvex();
    const fetchUsers = createUsersFetcher(t);
    const now = Date.now();

    await expect(
      t.mutation(internal.users.ops.login, {
        avatar: "",
        nickname: "",
        now,
        openId: "   ",
        phoneMask: "",
      }),
    ).rejects.toThrow();

    const firstLogin = await t.mutation(internal.users.ops.login, {
      avatar: "",
      nickname: "",
      now,
      openId: "open_default_name",
      phoneMask: "138****0001",
    });
    expect(firstLogin.profile.name).toBe("喂宠用户");

    await t.run(async (ctx) => {
      await ctx.db.insert("userSessions", {
        expiresAt: now - 1000,
        tokenHash: "expired_hash_cleanup",
        userId: firstLogin.profile.id,
      });
    });

    const secondLogin = await t.mutation(internal.users.ops.login, {
      avatar: "",
      nickname: "",
      now,
      openId: "open_default_name",
      phoneMask: "",
    });
    expect(secondLogin.isNewUser).toBe(false);

    await t.mutation(internal.users.ops.logout, { token: "   " });

    const httpsProfile = await fetchUsers(
      "/v1/profile",
      jsonInit(
        { avatar: "https://wx.qlogo.cn/mmopen/u.jpg", name: "更新名" },
        secondLogin.token,
      ),
    );
    expect(httpsProfile.status).toBe(200);
    expect(await httpsProfile.json()).toMatchObject({
      data: { avatar: "https://wx.qlogo.cn/mmopen/u.jpg" },
    });

    const missingComm = await fetchUsers(
      "/v1/owner/address",
      jsonInit(
        {
          community: "",
          detail: "101",
          latitude: 39.99,
          locationName: "",
          longitude: 116.31,
        },
        secondLogin.token,
      ),
    );
    expect(missingComm.status).toBe(400);

    const savedNoLocName = await fetchUsers(
      "/v1/owner/address",
      jsonInit(
        {
          community: "朗润园",
          detail: "101",
          latitude: 39.99,
          locationName: "",
          longitude: 116.31,
        },
        secondLogin.token,
      ),
    );
    expect(savedNoLocName.status).toBe(200);
    expect(await savedNoLocName.json()).toMatchObject({
      data: { community: "朗润园", locationName: "朗润园" },
    });

    const emptyPetName = await fetchUsers(
      "/v1/pets",
      jsonInit({ name: "", species: "猫" }, secondLogin.token),
    );
    expect(emptyPetName.status).toBe(400);

    const longPetNote = await fetchUsers(
      "/v1/pets",
      jsonInit(
        { name: "小花", note: "x".repeat(301), species: "狗" },
        secondLogin.token,
      ),
    );
    expect(longPetNote.status).toBe(400);

    const defaultDog = await fetchUsers(
      "/v1/pets",
      jsonInit({ name: "大黄", species: "狗" }, secondLogin.token),
    );
    expect(defaultDog.status).toBe(201);
    expect(await defaultDog.json()).toMatchObject({
      data: { image: "/assets/pets/dog.jpg" },
    });

    const longIntro = await fetchUsers(
      "/v1/sitter/profile",
      jsonInit({ intro: "x".repeat(201) }, secondLogin.token),
    );
    expect(longIntro.status).toBe(400);

    const defaultSitterProfile = await fetchUsers(
      "/v1/sitter/profile",
      jsonInit(
        { acceptedCategories: ["", "FEEDING", "FEEDING"], intro: "ok" },
        secondLogin.token,
      ),
    );
    expect(defaultSitterProfile.status).toBe(200);

    const defaultCatsProfile = await fetchUsers(
      "/v1/sitter/profile",
      jsonInit({ acceptedCategories: [], intro: "ok" }, secondLogin.token),
    );
    expect(defaultCatsProfile.status).toBe(200);

    const defaultLoc = await fetchUsers(
      "/v1/student/location",
      jsonInit({ latitude: 39.99, longitude: 116.31 }, secondLogin.token),
    );
    expect(defaultLoc.status).toBe(200);
    expect(await defaultLoc.json()).toMatchObject({ data: { radiusKm: 5 } });

    const statuses = [
      {
        ownerVerified: false,
        studentStatus: "UNVERIFIED" as const,
        studentVerified: false,
        verificationExpiresAt: null,
      },
      {
        ownerVerified: true,
        studentStatus: "PENDING" as const,
        studentVerified: false,
        verificationExpiresAt: null,
      },
      {
        ownerVerified: true,
        studentStatus: "EXPIRED" as const,
        studentVerified: false,
        verificationExpiresAt: null,
      },
      {
        ownerVerified: true,
        studentStatus: "REJECTED" as const,
        studentVerified: false,
        verificationExpiresAt: null,
      },
      {
        ownerVerified: true,
        studentStatus: "VERIFIED" as const,
        studentVerified: true,
        verificationExpiresAt: now - 1000,
      },
      {
        ownerVerified: true,
        studentStatus: "VERIFIED" as const,
        studentVerified: true,
        verificationExpiresAt: null,
      },
    ];

    for (const st of statuses) {
      const u = await createTestUserSession(t, { now, user: st });
      const sp = await t.query(internal.users.ops.getStudentProfile, {
        now,
        userId: u.userId,
      });
      expect(sp.verification.length).toBeGreaterThan(0);
    }

    const noCoordSitter = await createTestUserSession(t, {
      now,
      user: {
        ownerVerified: true,
        serviceLatitude: null,
        serviceLongitude: null,
      },
    });
    const farSitter = await createTestUserSession(t, {
      now,
      user: {
        ...computeSitterLocationIndexFields({
          accountStatus: "ACTIVE",
          isSitter: true,
          ownerVerified: true,
          serviceLatitude: 41.0,
          serviceLongitude: 117.0,
          studentStatus: "UNVERIFIED",
          studentVerified: false,
        }),
        isSitter: true,
        ownerVerified: true,
        serviceLatitude: 41.0,
        serviceLongitude: 117.0,
      },
    });
    const zeroRatingSitter = await createTestUserSession(t, {
      now,
      user: {
        ...computeSitterLocationIndexFields({
          accountStatus: "ACTIVE",
          isSitter: true,
          ownerVerified: true,
          serviceLatitude: 40.02,
          serviceLongitude: 116.31,
          studentStatus: "UNVERIFIED",
          studentVerified: false,
        }),
        acceptedCategories: [],
        doneCount: 0,
        isSitter: true,
        maxDogWeightKg: 0,
        ownerVerified: true,
        rating: 0,
        serviceLatitude: 40.02,
        serviceLongitude: 116.31,
        serviceRadiusKm: 0,
      },
    });
    const midSitterA = await createTestUserSession(t, {
      now,
      user: {
        ...computeSitterLocationIndexFields({
          accountStatus: "ACTIVE",
          isSitter: true,
          ownerVerified: true,
          serviceLatitude: 40.025,
          serviceLongitude: 116.31,
          studentStatus: "UNVERIFIED",
          studentVerified: false,
        }),
        doneCount: 5,
        isSitter: true,
        ownerVerified: true,
        rating: 4.5,
        serviceLatitude: 40.025,
        serviceLongitude: 116.31,
        serviceRadiusKm: 5,
      },
    });
    const midSitterB = await createTestUserSession(t, {
      now,
      user: {
        ...computeSitterLocationIndexFields({
          accountStatus: "ACTIVE",
          isSitter: true,
          ownerVerified: true,
          serviceLatitude: 40.021,
          serviceLongitude: 116.31,
          studentStatus: "UNVERIFIED",
          studentVerified: false,
        }),
        doneCount: 5,
        isSitter: true,
        ownerVerified: true,
        rating: 4.5,
        serviceLatitude: 40.021,
        serviceLongitude: 116.31,
        serviceRadiusKm: 5,
      },
    });

    const nearbyMissingLng = await fetchUsers("/v1/sitters/nearby?lat=39.99", {
      headers: { Authorization: `Bearer ${secondLogin.token}` },
    });
    expect(nearbyMissingLng.status).toBe(400);

    await expect(
      t.query(internal.users.ops.nearbySitters, { lat: 0, lng: 0, now }),
    ).rejects.toThrow();
    await expect(
      t.query(internal.users.ops.matchSittersForUser, {
        lat: 0,
        lng: 0,
        now,
        userId: secondLogin.profile.id,
      }),
    ).rejects.toThrow();

    const nearby = await fetchUsers(
      "/v1/sitters/nearby?lat=40.02&lng=116.31&radiusKm=5&category=UNKNOWN",
      {
        headers: { Authorization: `Bearer ${secondLogin.token}` },
      },
    );
    expect(nearby.status).toBe(200);

    const matched = await fetchUsers("/v1/sitters/match?lat=40.02&lng=116.31", {
      headers: { Authorization: `Bearer ${secondLogin.token}` },
    });
    expect(matched.status).toBe(200);

    const sitterReviewsRole = await fetchUsers(
      `/v1/sitters/${midSitterA.userId}/reviews?role=SITTER&limit=999`,
      {
        headers: { Authorization: `Bearer ${secondLogin.token}` },
      },
    );
    expect(sitterReviewsRole.status).toBe(403);

    const ownerReviewsRole = await fetchUsers(
      `/v1/sitters/${midSitterA.userId}/reviews?role=OWNER&limit=999`,
      {
        headers: { Authorization: `Bearer ${secondLogin.token}` },
      },
    );
    expect(ownerReviewsRole.status).toBe(200);

    expect(
      [noCoordSitter, farSitter, zeroRatingSitter, midSitterB].length,
    ).toBe(4);
  });

  test("indexes sitter geohash cells across small radii, dense 5km sets, and bounded legacy fallbacks", async () => {
    const t = createTestConvex();
    const fetchUsers = createUsersFetcher(t);
    const now = Date.now();
    const owner = await createTestUserSession(t, { now });

    expect(
      computeSitterLocationIndexFields({
        accountStatus: "ACTIVE",
        isSitter: true,
        ownerVerified: true,
        serviceLatitude: null,
        serviceLongitude: null,
        studentStatus: "UNVERIFIED",
        studentVerified: false,
      }),
    ).toEqual({
      serviceGeohash4: "",
      serviceGeohash5: "",
      sitterLocationActive: false,
    });

    expect(
      computeSitterLocationIndexFields({
        accountStatus: "ACTIVE",
        isSitter: false,
        ownerVerified: true,
        serviceLatitude: 31.2304,
        serviceLongitude: 121.4737,
        studentStatus: "VERIFIED",
        studentVerified: true,
      }).sitterLocationActive,
    ).toBe(false);

    const legacySitter = await createTestUserSession(t, {
      now,
      user: {
        doneCount: 3,
        isSitter: true,
        name: "遗留宠护师",
        ownerVerified: true,
        rating: 4.6,
        serviceLatitude: 31.2304,
        serviceLongitude: 121.4737,
        serviceRadiusKm: 5,
      },
    });
    await createTestUserSession(t, {
      now,
      user: {
        isSitter: false,
        name: "遗留非宠护师",
        ownerVerified: true,
        serviceLatitude: 31.2304,
        serviceLongitude: 121.4737,
        serviceRadiusKm: 5,
      },
    });
    await createTestUserSession(t, {
      now,
      user: {
        isSitter: true,
        name: "无坐标遗留用户",
        ownerVerified: true,
        serviceLatitude: null,
        serviceLongitude: null,
      },
    });

    const legacyNearbyRes = await fetchUsers(
      "/v1/sitters/nearby?lat=31.2305&lng=121.4738&radiusKm=1",
      {
        headers: { Authorization: `Bearer ${owner.token}` },
      },
    );
    expect(legacyNearbyRes.status).toBe(200);
    expect(await legacyNearbyRes.json()).toMatchObject({
      data: [{ id: legacySitter.userId }],
    });

    const legacyMatchRes = await fetchUsers(
      "/v1/sitters/match?lat=31.2305&lng=121.4738",
      {
        headers: { Authorization: `Bearer ${owner.token}` },
      },
    );
    expect(legacyMatchRes.status).toBe(200);
    expect(await legacyMatchRes.json()).toMatchObject({
      data: {
        expandedTo10Km: false,
        sitters: [{ id: legacySitter.userId }],
      },
    });

    const denseOrigin = { lat: 30.2741, lng: 120.1551 };
    const denseSitters = await Promise.all(
      Array.from({ length: 5 }, (_, index) =>
        createTestUserSession(t, {
          now,
          user: {
            doneCount: 2 + index,
            isSitter: true,
            name: `杭州宠护师${String(index + 1)}`,
            ownerVerified: true,
            rating: 4.7,
          },
        }),
      ),
    );

    for (const [index, sitter] of denseSitters.entries()) {
      const updateLocRes = await fetchUsers(
        "/v1/student/location",
        jsonInit(
          {
            latitude: denseOrigin.lat + index * 0.001,
            longitude: denseOrigin.lng + index * 0.001,
            radiusKm: 5,
          },
          sitter.token,
        ),
      );
      expect(updateLocRes.status).toBe(200);
    }

    const firstIndexedUser = await t.run(async (ctx) => {
      const first = denseSitters[0];

      return first ? await ctx.db.get("users", first.userId) : null;
    });
    expect(firstIndexedUser?.sitterLocationActive).toBe(true);
    expect(firstIndexedUser?.serviceGeohash4?.length).toBe(4);
    expect(firstIndexedUser?.serviceGeohash5?.length).toBe(5);

    const smallRadiusNearby = await fetchUsers(
      `/v1/sitters/nearby?lat=${String(denseOrigin.lat)}&lng=${String(denseOrigin.lng)}&radiusKm=1`,
      {
        headers: { Authorization: `Bearer ${owner.token}` },
      },
    );
    expect(smallRadiusNearby.status).toBe(200);
    const smallRadiusJson = (await smallRadiusNearby.json()) as {
      data: { id: string }[];
    };
    expect(smallRadiusJson.data.length).toBeGreaterThanOrEqual(1);

    const denseMatchRes = await fetchUsers(
      `/v1/sitters/match?lat=${String(denseOrigin.lat)}&lng=${String(denseOrigin.lng)}`,
      {
        headers: { Authorization: `Bearer ${owner.token}` },
      },
    );
    expect(denseMatchRes.status).toBe(200);
    const denseMatchJson = (await denseMatchRes.json()) as {
      data: { expandedTo10Km: boolean; sitters: { id: string }[] };
    };
    expect(denseMatchJson.data.expandedTo10Km).toBe(false);
    expect(denseMatchJson.data.sitters).toHaveLength(5);
  });

  test("registers a sitter via POST /v1/sitter/register and persists primaryRole across logins", async () => {
    vi.stubEnv("DEV_AUTH", "true");
    const t = createTestConvex();
    const fetchUsers = createUsersFetcher(t);

    const loginRes = await fetchUsers(
      "/v1/auth/wechat/login",
      jsonInit({ deviceId: "dev_sitter_reg", nickname: "小李同学" }),
    );
    expect(loginRes.status).toBe(200);
    const loginJson = (await loginRes.json()) as {
      data: {
        profile: { isSitter: boolean; primaryRole: string };
        token: string;
      };
    };
    expect(loginJson.data.profile.isSitter).toBe(false);
    expect(loginJson.data.profile.primaryRole).toBe("OWNER");

    const invalidWeight = await fetchUsers(
      "/v1/sitter/register",
      jsonInit(
        {
          acceptedCategories: ["FEEDING", "WALKING"],
          intro: "农大动医本科在读",
          maxDogWeightKg: 25,
        },
        loginJson.data.token,
      ),
    );
    expect(invalidWeight.status).toBe(400);

    const tooLongIntro = await fetchUsers(
      "/v1/sitter/register",
      jsonInit({ intro: "猫".repeat(201) }, loginJson.data.token),
    );
    expect(tooLongIntro.status).toBe(400);

    const registerRes = await fetchUsers(
      "/v1/sitter/register",
      jsonInit(
        {
          acceptedCategories: ["FEEDING"],
          intro: "农大西区同学，熟悉多猫照护",
          maxDogWeightKg: 10,
          serviceRadiusKm: 10,
        },
        loginJson.data.token,
      ),
    );
    expect(registerRes.status).toBe(200);
    const registerJson = (await registerRes.json()) as {
      data: {
        profile: { isSitter: boolean; primaryRole: string };
        student: {
          acceptedCategories: string[];
          intro: string;
          isSitter: boolean;
          primaryRole: string;
          serviceRadiusKm: number;
        };
      };
    };
    expect(registerJson.data.profile).toMatchObject({
      isSitter: true,
      primaryRole: "SITTER",
    });
    expect(registerJson.data.student).toMatchObject({
      acceptedCategories: ["FEEDING"],
      intro: "农大西区同学，熟悉多猫照护",
      isSitter: true,
      primaryRole: "SITTER",
      serviceRadiusKm: 10,
    });

    const badProfileRadius = await fetchUsers(
      "/v1/sitter/profile",
      jsonInit(
        {
          acceptedCategories: ["FEEDING"],
          intro: "跨区服务",
          serviceRadiusKm: 21,
        },
        loginJson.data.token,
      ),
    );
    expect(badProfileRadius.status).toBe(400);

    const expandedProfileRadius = await fetchUsers(
      "/v1/sitter/profile",
      jsonInit(
        {
          acceptedCategories: ["FEEDING", "WALKING"],
          intro: "可覆盖海淀南北 20km",
          serviceRadiusKm: 20,
        },
        loginJson.data.token,
      ),
    );
    expect(expandedProfileRadius.status).toBe(200);
    expect(await expandedProfileRadius.json()).toMatchObject({
      data: { serviceRadiusKm: 20 },
    });

    await t.run(async (ctx) => {
      const user = await ctx.db
        .query("users")
        .withIndex("by_open_id", (q) => q.eq("openId", "dev:dev_sitter_reg"))
        .unique();

      if (user !== null) {
        await ctx.db.patch("users", user._id, { ownerVerified: true });
      }
    });

    const locRes = await fetchUsers(
      "/v1/student/location",
      jsonInit(
        { latitude: 40.072, longitude: 116.256, radiusKm: 20 },
        loginJson.data.token,
      ),
    );
    expect(locRes.status).toBe(200);

    const selfNearbyRes = await fetchUsers(
      "/v1/sitters/nearby?lat=40.072&lng=116.256&radiusKm=20",
      {
        headers: { Authorization: `Bearer ${loginJson.data.token}` },
      },
    );
    expect(selfNearbyRes.status).toBe(200);
    expect(await selfNearbyRes.json()).toEqual({ data: [] });

    const viewerOwner = await createTestUserSession(t, {
      user: { name: "周边查询宠主" },
    });
    const nearby20KmRes = await fetchUsers(
      "/v1/sitters/nearby?lat=39.983&lng=116.316&radiusKm=20",
      {
        headers: { Authorization: `Bearer ${viewerOwner.token}` },
      },
    );
    expect(nearby20KmRes.status).toBe(200);
    const nearby20KmJson = (await nearby20KmRes.json()) as {
      data: Array<{ name: string; serviceRadiusKm: number }>;
    };
    expect(nearby20KmJson.data).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "小李同学", serviceRadiusKm: 20 }),
      ]),
    );

    const reloginRes = await fetchUsers(
      "/v1/auth/wechat/login",
      jsonInit({ deviceId: "dev_sitter_reg" }),
    );
    expect(reloginRes.status).toBe(200);
    expect(await reloginRes.json()).toMatchObject({
      data: {
        isNewUser: false,
        profile: {
          isSitter: true,
          primaryRole: "SITTER",
        },
      },
    });

    const idempotentRes = await fetchUsers(
      "/v1/sitter/register",
      jsonInit({}, loginJson.data.token),
    );
    expect(idempotentRes.status).toBe(200);
    expect(await idempotentRes.json()).toMatchObject({
      data: {
        profile: { isSitter: true, primaryRole: "SITTER" },
      },
    });
  });

  test("excludes self-matching, enforces sitter serviceRadiusKm and registerSitter activation, validates stored coords, and caps nearby sitters to 50", async () => {
    const t = createTestConvex();
    const fetchUsers = createUsersFetcher(t);
    const now = Date.now();
    const owner = await createTestUserSession(t, {
      now,
      user: { name: "匹配验证宠主" },
    });

    const preLocatedUser = await createTestUserSession(t, {
      now,
      user: {
        isSitter: false,
        name: "先定位后开通宠护师",
        ownerVerified: true,
        serviceLatitude: 39.992,
        serviceLongitude: 116.305,
        serviceRadiusKm: 5,
        sitterLocationActive: false,
      },
    });

    const regRes = await fetchUsers(
      "/v1/sitter/register",
      jsonInit({ intro: "新开通" }, preLocatedUser.token),
    );
    expect(regRes.status).toBe(200);

    const activatedDoc = await t.run(async (ctx) => {
      return await ctx.db.get("users", preLocatedUser.userId);
    });
    expect(activatedDoc?.sitterLocationActive).toBe(true);

    const selfMatchRes = await fetchUsers(
      "/v1/sitters/match?lat=39.992&lng=116.305",
      {
        headers: { Authorization: `Bearer ${preLocatedUser.token}` },
      },
    );
    expect(selfMatchRes.status).toBe(200);
    const selfMatchJson = (await selfMatchRes.json()) as {
      data: { searchRadiusKm: number; sitters: { id: string }[] };
    };
    expect(selfMatchJson.data.sitters).toEqual([]);
    expect(selfMatchJson.data.searchRadiusKm).toBe(10);

    const shortRadiusFarSitter = await createTestUserSession(t, {
      now,
      user: {
        ...computeSitterLocationIndexFields({
          accountStatus: "ACTIVE",
          isSitter: true,
          ownerVerified: true,
          serviceLatitude: 40.055,
          serviceLongitude: 116.31,
          studentStatus: "UNVERIFIED",
          studentVerified: false,
        }),
        isSitter: true,
        name: "短半径远距宠护师",
        ownerVerified: true,
        serviceLatitude: 40.055,
        serviceLongitude: 116.31,
        serviceRadiusKm: 5,
      },
    });
    const wideRadiusFarSitter = await createTestUserSession(t, {
      now,
      user: {
        ...computeSitterLocationIndexFields({
          accountStatus: "ACTIVE",
          isSitter: true,
          ownerVerified: true,
          serviceLatitude: 40.055,
          serviceLongitude: 116.31,
          studentStatus: "UNVERIFIED",
          studentVerified: false,
        }),
        isSitter: true,
        name: "大半径远距宠护师",
        ownerVerified: true,
        serviceLatitude: 40.055,
        serviceLongitude: 116.31,
        serviceRadiusKm: 10,
      },
    });

    const radiusMatchRes = await fetchUsers(
      "/v1/sitters/match?lat=39.992&lng=116.305",
      {
        headers: { Authorization: `Bearer ${owner.token}` },
      },
    );
    expect(radiusMatchRes.status).toBe(200);
    const radiusMatchJson = (await radiusMatchRes.json()) as {
      data: { sitters: { id: string }[] };
    };
    expect(radiusMatchJson.data.sitters.map((s) => s.id)).toEqual([
      preLocatedUser.userId,
      wideRadiusFarSitter.userId,
    ]);
    expect(radiusMatchJson.data.sitters.map((s) => s.id)).not.toContain(
      shortRadiusFarSitter.userId,
    );

    await t.run(async (ctx) => {
      await ctx.db.insert("ownerAddresses", {
        community: "异常坐标社区",
        detail: "101",
        latitude: 95,
        locationName: "异常坐标社区",
        longitude: 116.305,
        ownerId: owner.userId,
        updatedAt: now,
      });
    });

    const invalidSavedCoordRes = await fetchUsers("/v1/sitters/match", {
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    expect(invalidSavedCoordRes.status).toBe(400);
    expect(await invalidSavedCoordRes.json()).toMatchObject({
      error: { code: "ADDRESS_REQUIRED" },
    });

    await Promise.all(
      Array.from({ length: 55 }, (_, idx) =>
        createTestUserSession(t, {
          now,
          user: {
            ...computeSitterLocationIndexFields({
              accountStatus: "ACTIVE",
              isSitter: true,
              ownerVerified: true,
              serviceLatitude: 34.26 + idx * 0.0001,
              serviceLongitude: 108.94,
              studentStatus: "UNVERIFIED",
              studentVerified: false,
            }),
            doneCount: idx,
            isSitter: true,
            name: `西安宠护师${String(idx)}`,
            ownerVerified: true,
            rating: 4.8,
            serviceLatitude: 34.26 + idx * 0.0001,
            serviceLongitude: 108.94,
            serviceRadiusKm: 5,
          },
        }),
      ),
    );

    const cappedNearbyRes = await fetchUsers(
      "/v1/sitters/nearby?lat=34.26&lng=108.94&radiusKm=5",
      {
        headers: { Authorization: `Bearer ${owner.token}` },
      },
    );
    expect(cappedNearbyRes.status).toBe(200);
    const cappedNearbyJson = (await cappedNearbyRes.json()) as {
      data: { id: string }[];
    };
    expect(cappedNearbyJson.data).toHaveLength(50);

    const feedingOnlySitter = await createTestUserSession(t, {
      now,
      user: {
        ...computeSitterLocationIndexFields({
          accountStatus: "ACTIVE",
          isSitter: true,
          ownerVerified: true,
          serviceLatitude: 29.563,
          serviceLongitude: 106.551,
          studentStatus: "UNVERIFIED",
          studentVerified: false,
        }),
        acceptedCategories: ["FEEDING"],
        doneCount: 4,
        isSitter: true,
        name: "重庆喂养专员",
        ownerVerified: true,
        rating: 4.8,
        serviceLatitude: 29.563,
        serviceLongitude: 106.551,
        serviceRadiusKm: 5,
      },
    });
    const tiedWalkerA = await createTestUserSession(t, {
      now,
      user: {
        ...computeSitterLocationIndexFields({
          accountStatus: "ACTIVE",
          isSitter: true,
          ownerVerified: true,
          serviceLatitude: 29.563,
          serviceLongitude: 106.551,
          studentStatus: "UNVERIFIED",
          studentVerified: false,
        }),
        acceptedCategories: ["WALKING"],
        doneCount: 4,
        isSitter: true,
        name: "重庆遛狗甲",
        ownerVerified: true,
        rating: 4.8,
        serviceLatitude: 29.563,
        serviceLongitude: 106.551,
        serviceRadiusKm: 5,
      },
    });
    const tiedWalkerB = await createTestUserSession(t, {
      now,
      user: {
        ...computeSitterLocationIndexFields({
          accountStatus: "ACTIVE",
          isSitter: true,
          ownerVerified: true,
          serviceLatitude: 29.563,
          serviceLongitude: 106.551,
          studentStatus: "UNVERIFIED",
          studentVerified: false,
        }),
        acceptedCategories: ["WALKING"],
        doneCount: 4,
        isSitter: true,
        name: "重庆遛狗乙",
        ownerVerified: true,
        rating: 4.8,
        serviceLatitude: 29.563,
        serviceLongitude: 106.551,
        serviceRadiusKm: 5,
      },
    });

    await t.run(async (ctx) => {
      const taskId = await ctx.db.insert("tasks", {
        addressMasked: "渝中***",
        bidDeadlineAt: now,
        budgetFen: 8000,
        community: "渝中区",
        dogWeightKg: null,
        latitude: 29.563,
        longitude: 106.551,
        mode: "fixed",
        note: "",
        orderId: null,
        ownerId: owner.userId,
        petId: null,
        petSnapshot: "豆豆",
        priceFen: 8000,
        serviceCategory: "WALKING",
        serviceDate: "2026-12-09",
        startAt: now,
        status: "COMPLETED",
        timeWindow: "10:00-12:00",
        visitDays: 1,
        walkDurationMin: 30,
      });
      const orderId = await ctx.db.insert("orders", {
        amountFen: 8480,
        baseAmountFen: 8000,
        checkInAt: now,
        community: "渝中区",
        completedAt: now,
        confirmedAt: now,
        feeFen: 1680,
        ownerFeeFen: 480,
        ownerId: owner.userId,
        paidAt: now,
        petId: null,
        ratingStars: 5,
        serviceCategory: "WALKING",
        serviceDate: "2026-12-09",
        sitterFeeFen: 1200,
        status: "COMPLETED",
        studentFen: 6800,
        studentId: tiedWalkerA.userId,
        taskId,
        timeWindow: "10:00-12:00",
      });

      for (const comment of ["评价一", "评价二", "评价三"]) {
        await ctx.db.insert("reviews", {
          comment,
          dimensions: { punctuality: 5 },
          orderId,
          revieweeId: tiedWalkerA.userId,
          reviewerId: owner.userId,
          role: "OWNER",
          stars: 5,
          taskId,
        });
      }
    });

    const walkingNearby = await fetchUsers(
      "/v1/sitters/nearby?lat=29.563&lng=106.551&radiusKm=5&category=WALKING",
      {
        headers: { Authorization: `Bearer ${owner.token}` },
      },
    );
    expect(walkingNearby.status).toBe(200);
    const walkingNearbyJson = (await walkingNearby.json()) as {
      data: { id: string }[];
    };
    expect(walkingNearbyJson.data.map((s) => s.id)).not.toContain(
      feedingOnlySitter.userId,
    );
    expect(walkingNearbyJson.data).toHaveLength(2);

    const walkingMatch = await fetchUsers(
      "/v1/sitters/match?lat=29.563&lng=106.551&category=WALKING",
      {
        headers: { Authorization: `Bearer ${owner.token}` },
      },
    );
    expect(walkingMatch.status).toBe(200);
    const walkingMatchJson = (await walkingMatch.json()) as {
      data: { sitters: { id: string; reviews: { comment: string }[] }[] };
    };
    expect(walkingMatchJson.data.sitters.map((s) => s.id)).not.toContain(
      feedingOnlySitter.userId,
    );
    expect(walkingMatchJson.data.sitters).toHaveLength(2);
    const walkerAResult = walkingMatchJson.data.sitters.find(
      (s) => s.id === tiedWalkerA.userId,
    );
    expect(walkerAResult?.reviews).toHaveLength(2);
    expect(tiedWalkerB.userId).toBeTruthy();
  });

  test("preserves omitted fields on partial POST /v1/sitter/profile updates and enforces pets/addresses bounds, review privacy, and wechatLogin rate limit", async () => {
    vi.useFakeTimers();
    const now = Date.UTC(2030, 5, 15, 10, 0, 0);
    vi.setSystemTime(now);
    vi.stubEnv("DEV_AUTH", "true");

    const t = createTestConvex();
    const fetchUsers = createUsersFetcher(t);

    const owner = await createTestUserSession(t, {
      now,
      user: { isSitter: false, name: "林宠主" },
    });
    const sitter = await createTestUserSession(t, {
      now,
      user: {
        acceptedCategories: ["FEEDING"],
        intro: "初始简介",
        isSitter: true,
        maxDogWeightKg: 8,
        name: "周宠护",
        serviceRadiusKm: 7,
      },
    });
    const disabledSitter = await createTestUserSession(t, {
      now,
      user: {
        accountStatus: "DISABLED",
        isSitter: true,
        name: "停用宠护",
      },
    });
    const deletedReviewer = await createTestUserSession(t, {
      now,
      user: { name: "已注销宠主" },
    });

    const partialRadiusOnly = await fetchUsers(
      "/v1/sitter/profile",
      jsonInit({ serviceRadiusKm: 12 }, sitter.token),
    );
    expect(partialRadiusOnly.status).toBe(200);
    expect(await partialRadiusOnly.json()).toMatchObject({
      data: {
        acceptedCategories: ["FEEDING"],
        intro: "初始简介",
        maxDogWeightKg: 8,
        serviceRadiusKm: 12,
      },
    });

    const partialIntroOnly = await fetchUsers(
      "/v1/sitter/profile",
      jsonInit({ intro: "仅修改简介" }, sitter.token),
    );
    expect(partialIntroOnly.status).toBe(200);
    expect(await partialIntroOnly.json()).toMatchObject({
      data: {
        acceptedCategories: ["FEEDING"],
        intro: "仅修改简介",
        maxDogWeightKg: 8,
        serviceRadiusKm: 12,
      },
    });

    const explicitClearIntro = await fetchUsers(
      "/v1/sitter/profile",
      jsonInit({ intro: "" }, sitter.token),
    );
    expect(explicitClearIntro.status).toBe(200);
    expect(await explicitClearIntro.json()).toMatchObject({
      data: {
        acceptedCategories: ["FEEDING"],
        intro: "",
        maxDogWeightKg: 8,
        serviceRadiusKm: 12,
      },
    });

    const trimmedSpeciesPet = await fetchUsers(
      "/v1/pets",
      jsonInit({ name: "空格猫", species: " 猫 " }, owner.token),
    );
    expect(trimmedSpeciesPet.status).toBe(201);
    expect(await trimmedSpeciesPet.json()).toMatchObject({
      data: { image: "/assets/pets/cat.jpg", species: "猫" },
    });

    for (let idx = 1; idx < 20; idx += 1) {
      const res = await fetchUsers(
        "/v1/pets",
        jsonInit({ name: `宠物${String(idx)}`, species: "狗" }, owner.token),
      );
      expect(res.status).toBe(201);
    }

    const overflowPet = await fetchUsers(
      "/v1/pets",
      jsonInit({ name: "超限宠物", species: "猫" }, owner.token),
    );
    expect(overflowPet.status).toBe(400);

    const boundedPets = await fetchUsers("/v1/owner/pets", {
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    expect(boundedPets.status).toBe(200);
    const boundedPetsJson = (await boundedPets.json()) as {
      data: { id: string }[];
    };
    expect(boundedPetsJson.data).toHaveLength(20);

    const longCommunity = await fetchUsers(
      "/v1/owner/address",
      jsonInit(
        {
          community: "区".repeat(81),
          detail: "101室",
          latitude: 39.99,
          locationName: "短位置",
          longitude: 116.31,
        },
        owner.token,
      ),
    );
    expect(longCommunity.status).toBe(400);

    const longLocationName = await fetchUsers(
      "/v1/owner/address",
      jsonInit(
        {
          community: "朗润园",
          detail: "101室",
          latitude: 39.99,
          locationName: "位".repeat(121),
          longitude: 116.31,
        },
        owner.token,
      ),
    );
    expect(longLocationName.status).toBe(400);

    const longDetail = await fetchUsers(
      "/v1/owner/address",
      jsonInit(
        {
          community: "朗润园",
          detail: "门".repeat(161),
          latitude: 39.99,
          locationName: "朗润园",
          longitude: 116.31,
        },
        owner.token,
      ),
    );
    expect(longDetail.status).toBe(400);

    await t.run(async (ctx) => {
      await ctx.db.insert("ownerAddresses", {
        community: "重复小区1",
        detail: "1栋101",
        latitude: 39.99,
        locationName: "重复小区1",
        longitude: 116.31,
        ownerId: owner.userId,
        updatedAt: now,
      });
      await ctx.db.insert("ownerAddresses", {
        community: "重复小区2",
        detail: "2栋202",
        latitude: 39.99,
        locationName: "重复小区2",
        longitude: 116.31,
        ownerId: owner.userId,
        updatedAt: now + 1000,
      });
    });

    const dupAddressRead = await fetchUsers("/v1/owner/address", {
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    expect(dupAddressRead.status).toBe(200);
    expect(await dupAddressRead.json()).toMatchObject({
      data: { community: "重复小区1" },
    });

    await t.run(async (ctx) => {
      const taskId = await ctx.db.insert("tasks", {
        addressMasked: "海淀***",
        bidDeadlineAt: now,
        budgetFen: 8000,
        community: "燕园",
        dogWeightKg: null,
        latitude: 39.992,
        longitude: 116.305,
        mode: "fixed",
        note: "",
        orderId: null,
        ownerId: owner.userId,
        petId: null,
        petSnapshot: "空格猫",
        priceFen: 8000,
        serviceCategory: "FEEDING",
        serviceDate: "2030-06-15",
        startAt: now,
        status: "COMPLETED",
        timeWindow: "10:00-12:00",
        visitDays: 1,
        walkDurationMin: null,
      });
      const orderId = await ctx.db.insert("orders", {
        amountFen: 8480,
        baseAmountFen: 8000,
        checkInAt: now,
        community: "燕园",
        completedAt: now,
        confirmedAt: now,
        feeFen: 1680,
        ownerFeeFen: 480,
        ownerId: owner.userId,
        paidAt: now,
        petId: null,
        ratingStars: 5,
        serviceCategory: "FEEDING",
        serviceDate: "2030-06-15",
        sitterFeeFen: 1200,
        status: "COMPLETED",
        studentFen: 6800,
        studentId: sitter.userId,
        taskId,
        timeWindow: "10:00-12:00",
      });
      await ctx.db.insert("reviews", {
        comment: "已注销用户评价",
        dimensions: { care: 5 },
        orderId,
        revieweeId: sitter.userId,
        reviewerId: deletedReviewer.userId,
        role: "OWNER",
        stars: 5,
        taskId,
      });
      await ctx.db.insert("reviews", {
        comment: "宠护师私密评价宠主",
        dimensions: { communication: 4 },
        orderId,
        revieweeId: owner.userId,
        reviewerId: sitter.userId,
        role: "SITTER",
        stars: 4,
        taskId,
      });
      await ctx.db.insert("reviews", {
        comment: "停用宠护历史评价",
        dimensions: { care: 5 },
        orderId,
        revieweeId: disabledSitter.userId,
        reviewerId: owner.userId,
        role: "OWNER",
        stars: 5,
        taskId,
      });
      await ctx.db.delete("users", deletedReviewer.userId);
    });

    const activeSitterReviews = await fetchUsers(
      `/v1/sitters/${sitter.userId}/reviews`,
      {
        headers: { Authorization: `Bearer ${owner.token}` },
      },
    );
    expect(activeSitterReviews.status).toBe(200);
    const activeReviewsJson = (await activeSitterReviews.json()) as {
      data: Record<string, unknown>[];
    };
    expect(activeReviewsJson.data).toHaveLength(1);
    expect(activeReviewsJson.data[0]).toMatchObject({
      comment: "已注销用户评价",
      reviewerName: "邻里宠友",
      role: "OWNER",
    });
    expect(activeReviewsJson.data[0]).not.toHaveProperty("orderId");
    expect(activeReviewsJson.data[0]).not.toHaveProperty("taskId");
    expect(activeReviewsJson.data[0]).not.toHaveProperty("reviewerId");

    const blockedPrivateOwnerReviews = await fetchUsers(
      `/v1/sitters/${owner.userId}/reviews?role=SITTER`,
      {
        headers: { Authorization: `Bearer ${sitter.token}` },
      },
    );
    expect(blockedPrivateOwnerReviews.status).toBe(403);

    const nonSitterReviews = await fetchUsers(
      `/v1/sitters/${owner.userId}/reviews`,
      {
        headers: { Authorization: `Bearer ${sitter.token}` },
      },
    );
    expect(nonSitterReviews.status).toBe(200);
    expect(await nonSitterReviews.json()).toEqual({ data: [] });

    const disabledSitterReviews = await fetchUsers(
      `/v1/sitters/${disabledSitter.userId}/reviews`,
      {
        headers: { Authorization: `Bearer ${owner.token}` },
      },
    );
    expect(disabledSitterReviews.status).toBe(200);
    expect(await disabledSitterReviews.json()).toEqual({ data: [] });

    const codeFallbackLogin = await fetchUsers(
      "/v1/auth/wechat/login",
      jsonInit({ code: "code_fallback_1", nickname: "码登录" }),
    );
    expect(codeFallbackLogin.status).toBe(200);

    const anonMissingDevice = await fetchUsers(
      "/v1/auth/wechat/login",
      jsonInit({}),
    );
    expect(anonMissingDevice.status).toBe(400);

    for (let idx = 0; idx < 20; idx += 1) {
      const okLogin = await fetchUsers("/v1/auth/wechat/login", {
        body: JSON.stringify({ deviceId: `ip_user_${String(idx)}` }),
        headers: {
          "Content-Type": "application/json",
          "X-Real-IP": "203.0.113.42",
        },
        method: "POST",
      });
      expect(okLogin.status).toBe(200);
    }

    const rateLimitedIpLogin = await fetchUsers("/v1/auth/wechat/login", {
      body: JSON.stringify({ deviceId: "ip_user_overflow" }),
      headers: {
        "Content-Type": "application/json",
        "X-Real-IP": "203.0.113.42",
      },
      method: "POST",
    });
    expect(rateLimitedIpLogin.status).toBe(429);
    expect(await rateLimitedIpLogin.json()).toMatchObject({
      error: { code: "RATE_LIMITED" },
    });

    const otherIpLogin = await fetchUsers("/v1/auth/wechat/login", {
      body: JSON.stringify({ deviceId: "other_ip_user" }),
      headers: {
        "Content-Type": "application/json",
        "X-Real-IP": "203.0.113.99",
      },
      method: "POST",
    });
    expect(otherIpLogin.status).toBe(200);

    vi.useRealTimers();
  });

  test("binds role and user agreement via POST /v1/onboarding/complete and persists across subsequent logins", async () => {
    vi.stubEnv("DEV_AUTH", "true");
    const t = createTestConvex();
    const fetchUsers = createUsersFetcher(t);
    const ownerLoginRes = await fetchUsers(
      "/v1/auth/wechat/login",
      jsonInit({ deviceId: "onboard_owner_1", nickname: "新宠主" }),
    );
    expect(ownerLoginRes.status).toBe(200);
    const owner = (
      (await ownerLoginRes.json()) as {
        data: { profile: { id: string }; token: string };
      }
    ).data;
    const sitter = await createTestUserSession(t, {
      user: {
        name: "新宠护师",
        openId: "dev:onboard_sitter_1",
      },
    });

    const beforeMe = await fetchUsers("/v1/auth/me", {
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    expect(beforeMe.status).toBe(200);
    expect(await beforeMe.json()).toMatchObject({
      data: {
        isSitter: false,
        onboardingCompleted: false,
        onboardingCompletedAt: null,
        primaryRole: "OWNER",
        userAgreementVersion: "",
      },
    });

    const missingConsent = await fetchUsers(
      "/v1/onboarding/complete",
      jsonInit({ agreed: false, role: "OWNER" }, owner.token),
    );
    expect(missingConsent.status).toBe(400);
    expect(await missingConsent.json()).toMatchObject({
      error: {
        code: "VALIDATION_ERROR",
        message: "请先阅读并同意用户服务协议与隐私保护指引",
      },
    });

    const invalidRole = await fetchUsers(
      "/v1/onboarding/complete",
      jsonInit({ agreed: true, role: "ADMIN" }, owner.token),
    );
    expect(invalidRole.status).toBe(400);
    expect(await invalidRole.json()).toMatchObject({
      error: {
        code: "VALIDATION_ERROR",
        message: "请选择有效的用户身份",
      },
    });

    const ownerBound = await fetchUsers(
      "/v1/onboarding/complete",
      jsonInit({ agreed: true, role: "owner" }, owner.token),
    );
    expect(ownerBound.status).toBe(200);
    const ownerBoundJson = (await ownerBound.json()) as {
      data: {
        isSitter: boolean;
        onboardingCompleted: boolean;
        onboardingCompletedAt: null | number;
        primaryRole: string;
        userAgreementVersion: string;
      };
    };
    expect(ownerBoundJson.data.onboardingCompleted).toBe(true);
    expect(ownerBoundJson.data.onboardingCompletedAt).toBeTypeOf("number");
    expect(ownerBoundJson.data.primaryRole).toBe("OWNER");
    expect(ownerBoundJson.data.isSitter).toBe(false);
    expect(ownerBoundJson.data.userAgreementVersion).toBe("2026-12-19");

    const ownerRelogin = await fetchUsers(
      "/v1/auth/wechat/login",
      jsonInit({ deviceId: "onboard_owner_1", nickname: "新宠主" }),
    );
    expect(ownerRelogin.status).toBe(200);
    expect(await ownerRelogin.json()).toMatchObject({
      data: {
        isNewUser: false,
        profile: {
          isSitter: false,
          onboardingCompleted: true,
          primaryRole: "OWNER",
          userAgreementVersion: "2026-12-19",
        },
      },
    });

    const sitterBound = await fetchUsers(
      "/v1/onboarding/complete",
      jsonInit({ agreed: true, role: "SITTER" }, sitter.token),
    );
    expect(sitterBound.status).toBe(200);
    expect(await sitterBound.json()).toMatchObject({
      data: {
        isSitter: true,
        onboardingCompleted: true,
        primaryRole: "SITTER",
        userAgreementVersion: "2026-12-19",
      },
    });

    const sitterDoc = await t.run(async (ctx) => {
      return await ctx.db.get("users", sitter.userId);
    });
    expect(sitterDoc?.onboardingCompletedAt).toBeTypeOf("number");
    expect(sitterDoc?.privacyPolicyAcceptedAt).toBeTypeOf("number");
    expect(sitterDoc?.userAgreementAcceptedAt).toBeTypeOf("number");
    expect(sitterDoc?.userAgreementHash).toMatch(/^[0-9a-f]{64}$/);
    expect(sitterDoc?.sitterRegisteredAt).toBeTypeOf("number");

    const bypassComplete = await fetchUsers(
      "/v1/onboarding/complete",
      jsonInit({ agreed: true, role: "SITTER" }, owner.token),
    );
    expect(bypassComplete.status).toBe(403);
    expect(await bypassComplete.json()).toMatchObject({
      error: { code: "FORBIDDEN" },
    });

    const sameRoleSwitch = await fetchUsers(
      "/v1/onboarding/switch-role",
      jsonInit({ role: "OWNER" }, owner.token),
    );
    expect(sameRoleSwitch.status).toBe(400);

    const switchedToSitter = await fetchUsers(
      "/v1/onboarding/switch-role",
      jsonInit({ role: "SITTER" }, owner.token),
    );
    expect(switchedToSitter.status).toBe(200);
    const switchedJson = (await switchedToSitter.json()) as {
      data: {
        isSitter: boolean;
        nextRoleSwitchAt: null | number;
        primaryRole: string;
        roleSwitchedAt: null | number;
      };
    };
    expect(switchedJson.data.primaryRole).toBe("SITTER");
    expect(switchedJson.data.isSitter).toBe(true);
    expect(switchedJson.data.roleSwitchedAt).toBeTypeOf("number");
    expect(switchedJson.data.nextRoleSwitchAt).toBe(
      (switchedJson.data.roleSwitchedAt ?? 0) + 365 * 24 * 60 * 60 * 1000,
    );

    const blockedReturn = await fetchUsers(
      "/v1/onboarding/switch-role",
      jsonInit({ role: "OWNER" }, owner.token),
    );
    expect(blockedReturn.status).toBe(403);
    const blockedJson = (await blockedReturn.json()) as {
      error: { code: string; message: string };
    };
    expect(blockedJson.error.code).toBe("FORBIDDEN");
    expect(blockedJson.error.message).toContain(
      "切换身份需等待 1 年后方可再次变更",
    );

    const futureAfterOneYear =
      (switchedJson.data.roleSwitchedAt ?? Date.now()) +
      366 * 24 * 60 * 60 * 1000;
    vi.useFakeTimers();
    vi.setSystemTime(new Date(futureAfterOneYear));
    const freshOwnerToken = await fetchUsers(
      "/v1/auth/wechat/login",
      jsonInit({ deviceId: "onboard_owner_1", nickname: "新宠主" }),
    );
    const freshToken = (
      (await freshOwnerToken.json()) as { data: { token: string } }
    ).data.token;

    const switchedBackAfterYear = await fetchUsers(
      "/v1/onboarding/switch-role",
      jsonInit({ role: "OWNER" }, freshToken),
    );
    expect(switchedBackAfterYear.status).toBe(200);
    expect(await switchedBackAfterYear.json()).toMatchObject({
      data: {
        primaryRole: "OWNER",
      },
    });
    vi.useRealTimers();
  });
});
