import { ConvexError } from "convex/values";
import { afterEach, describe, expect, test, vi } from "vitest";

import type { Id } from "../_generated/dataModel";
import type { AppErrorCode } from "../lib/errors";
import type { TestConvexInstance } from "../test.setup";

import { internal } from "../_generated/api";
import {
  AGREEMENT_VERSION,
  OWNER_REQUIRED_ITEMS,
  SITTER_REQUIRED_ITEMS,
} from "../legal/model";
import { createFrozenSettlementTx } from "../marketplace/model";
import { listExpiredPendingPaymentsForReconcileQuery } from "../payments/model";
import {
  createTestConvex,
  createTestUserSession,
  expectConvexError,
} from "../test.setup";
import {
  computeReservationSlots,
  extractPetName,
  getMinServiceDurationSeconds,
  isStrictFulfillment,
  queryAvailableTaskCandidates,
  upsertAgreementAcceptanceTx,
} from "./model";
import { encryptField } from "./model/constants";

const OWNER_ITEMS = OWNER_REQUIRED_ITEMS.map((item) => item.code);
const SITTER_ITEMS = SITTER_REQUIRED_ITEMS.map((item) => item.code);
const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);

const expectAppError = async (
  promise: Promise<unknown>,
  code: AppErrorCode,
  messageSubstring?: string,
): Promise<void> => {
  const data = await expectConvexError(promise, code);

  if (messageSubstring !== undefined) {
    expect(data.message).toContain(messageSubstring);
  }
};

const createPetDoc = async (
  t: TestConvexInstance,
  ownerId: Id<"users">,
  species: "狗" | "猫",
  name: string,
): Promise<Id<"pets">> => {
  return await t.run(async (ctx) => {
    return await ctx.db.insert("pets", {
      age: "3岁",
      breed: species === "狗" ? "柯基" : "美短",
      flags: ["亲人"],
      imageStorageId: null,
      imageUrl:
        species === "狗" ? "/assets/pets/dog.jpg" : "/assets/pets/cat.jpg",
      name,
      note: "健康",
      ownerId,
      species,
      updatedAt: Date.now(),
    });
  });
};

const createUploadForUser = async (
  t: TestConvexInstance,
  ownerId: Id<"users">,
  name: string,
): Promise<string> => {
  return await t.run(async (ctx) => {
    const storageId = await ctx.storage.store(new Blob([JPEG_BYTES]));

    await ctx.db.insert("uploads", {
      mimeType: "image/jpeg",
      originalName: name,
      ownerId,
      sizeBytes: JPEG_BYTES.byteLength,
      storageId,
    });

    return `storage:${storageId}`;
  });
};

const basePublishArgs = (
  ownerId: Id<"users">,
  petId: Id<"pets">,
  now: number,
) => {
  return {
    addressDetail: "1号楼101",
    agreementAccepted: true,
    agreementItems: OWNER_ITEMS,
    agreementVersion: AGREEMENT_VERSION,
    bidDurationMinutes: 60,
    budgetFen: 6000,
    clientIp: "127.0.0.1",
    community: "马连洼·朗润园附近",
    latitude: 39.9998,
    locationName: "朗润园",
    longitude: 116.3269,
    mode: "bid",
    note: "请照看好",
    now,
    ownerId,
    petId,
    petIds: [petId],
    safetyConfirmed: true,
    serviceCategory: "FEEDING",
    serviceDate: "2026-12-12",
    services: ["喂食", "换水"],
    timeWindow: "09:00-10:00",
    userAgent: "TestAgent",
    visitDays: 1,
  };
};

describe("orders domain ops, crons, and edge cases", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  test("validates pure helpers for fulfillment policy, pet name extraction, and reservation slots", async () => {
    expect(extractPetName(null)).toBe("");
    expect(extractPetName(undefined)).toBe("");
    expect(extractPetName({ petSnapshot: "  糯米  " })).toBe("糯米");
    expect(
      extractPetName({
        petSnapshot: '{"name":" 团子 "}',
      }),
    ).toBe("团子");
    expect(
      extractPetName({
        petSnapshot: "{not-json",
      }),
    ).toBe("{not-json");
    expect(
      extractPetName({
        petSnapshot: '{"name":""}',
      }),
    ).toBe('{"name":""}');
    expect(
      extractPetName({
        petSnapshot: "旧名",
        petSnapshotObj: {
          age: "2岁",
          breed: "布偶猫",
          flags: [],
          id: "pet_1" as Id<"pets">,
          imageStorageId: null,
          imageUrl: "",
          name: " 新名字 ",
          note: "",
          species: "猫",
        },
      }),
    ).toBe("新名字");

    vi.stubEnv("STRICT_FULFILLMENT", "");
    expect(isStrictFulfillment()).toBe(true);
    vi.stubEnv("STRICT_FULFILLMENT", "false");
    expect(isStrictFulfillment()).toBe(false);
    vi.stubEnv("STRICT_FULFILLMENT", "1");
    expect(isStrictFulfillment()).toBe(true);
    vi.stubEnv("STRICT_FULFILLMENT", "yes");
    expect(isStrictFulfillment()).toBe(true);

    vi.stubEnv("MIN_FEEDING_SERVICE_MINUTES", "");
    expect(getMinServiceDurationSeconds("FEEDING", 0)).toBe(1200);
    expect(getMinServiceDurationSeconds("WALKING", 30)).toBe(1440);
    expect(getMinServiceDurationSeconds("WALKING", 45)).toBe(2160);
    expect(getMinServiceDurationSeconds("WALKING", 60)).toBe(2880);

    vi.stubEnv("MIN_FEEDING_SERVICE_MINUTES", "15");
    expect(getMinServiceDurationSeconds("FEEDING", 0)).toBe(900);
    vi.stubEnv("MIN_FEEDING_SERVICE_MINUTES", "0");
    expect(getMinServiceDurationSeconds("FEEDING", 0)).toBe(1200);

    const start = Date.UTC(2026, 11, 12, 1, 0, 0);
    expect(computeReservationSlots(start, "09:00-10:00", 2)).toHaveLength(4);
    expect(computeReservationSlots(start, "09:00-10:00", 0)).toHaveLength(2);
    expect(computeReservationSlots(start, "23:30-00:30", 1)).toHaveLength(2);
    expect(() => computeReservationSlots(start, "bad-window", 1)).toThrow(
      ConvexError,
    );
    expect(() => computeReservationSlots(start, "25:00-26:00", 1)).toThrow(
      ConvexError,
    );

    expect(await encryptField("scope", "", null)).toBe("");
    vi.stubEnv("IS_TEST", "");
    await expectAppError(
      encryptField("scope", "plain", null),
      "INTERNAL_ERROR",
      "PII 加密密钥未配置",
    );
    vi.stubEnv("IS_TEST", "true");
    expect(await encryptField("scope", "plain", null)).toBe("plain");
  });

  test("covers publishTask validation matrix including walking, direct mode, pets, address fallback, and dates", async () => {
    const now = Date.UTC(2026, 11, 10, 2, 0, 0);
    vi.setSystemTime(now);
    const t = createTestConvex();
    const unverifiedOwner = await createTestUserSession(t, {
      user: { name: "未实名主人", ownerVerified: false },
    });
    const owner = await createTestUserSession(t, {
      user: { name: "已实名主人", ownerVerified: true },
    });
    const unverifiedSitter = await createTestUserSession(t, {
      user: { name: "未实名宠护", ownerVerified: false },
    });
    const feedingOnlySitter = await createTestUserSession(t, {
      user: {
        acceptedCategories: ["FEEDING"],
        name: "仅喂养宠护",
        ownerVerified: true,
      },
    });
    const walkingSitter = await createTestUserSession(t, {
      user: {
        acceptedCategories: ["FEEDING", "WALKING"],
        name: "全能宠护",
        ownerVerified: true,
        serviceLatitude: 39.9999,
        serviceLongitude: 116.327,
        serviceRadiusKm: 5,
      },
    });

    const cat1 = await createPetDoc(t, owner.userId, "猫", "猫1");
    const cat2 = await createPetDoc(t, owner.userId, "猫", "猫2");
    const cat3 = await createPetDoc(t, owner.userId, "猫", "猫3");
    const dog1 = await createPetDoc(t, owner.userId, "狗", "豆豆");
    const otherCat = await createPetDoc(
      t,
      walkingSitter.userId,
      "猫",
      "他人猫",
    );

    await expectAppError(
      t.mutation(
        internal.orders.ops.publishTask,
        basePublishArgs(unverifiedOwner.userId, cat1, now),
      ),
      "FORBIDDEN",
      "18+ 实名认证",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.publishTask, {
        ...basePublishArgs(owner.userId, cat1, now),
        serviceCategory: "GROOMING",
      }),
      "VALIDATION_ERROR",
      "不支持的服务品类",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.publishTask, {
        ...basePublishArgs(owner.userId, cat1, now),
        petId: "",
        petIds: [],
      }),
      "VALIDATION_ERROR",
      "请选择有效的宠物",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.publishTask, {
        ...basePublishArgs(owner.userId, cat1, now),
        petIds: [cat1, cat2, cat3, dog1],
      }),
      "VALIDATION_ERROR",
      "最多选择 3 只宠物",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.publishTask, {
        ...basePublishArgs(owner.userId, cat1, now),
        petIds: ["not_a_pet_id"],
      }),
      "VALIDATION_ERROR",
      "请选择有效的宠物",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.publishTask, {
        ...basePublishArgs(owner.userId, cat1, now),
        petIds: [otherCat],
      }),
      "VALIDATION_ERROR",
      "请选择有效的宠物",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.publishTask, {
        ...basePublishArgs(owner.userId, cat1, now),
        serviceCategory: "WALKING",
        services: ["牵绳遛狗"],
      }),
      "VALIDATION_ERROR",
      "需选择狗狗宠物档案",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.publishTask, {
        ...basePublishArgs(owner.userId, dog1, now),
        dogWeightKg: 20,
        serviceCategory: "WALKING",
        services: ["牵绳遛狗"],
      }),
      "VALIDATION_ERROR",
      "15kg",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.publishTask, {
        ...basePublishArgs(owner.userId, dog1, now),
        dogWeightKg: 8,
        serviceCategory: "WALKING",
        services: ["牵绳遛狗"],
        walkDurationMinutes: 90,
      }),
      "VALIDATION_ERROR",
      "30 / 45 / 60",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.publishTask, {
        ...basePublishArgs(owner.userId, dog1, now),
        services: [],
      }),
      "VALIDATION_ERROR",
      "请至少选择一项服务",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.publishTask, {
        ...basePublishArgs(owner.userId, dog1, now),
        services: ["非法项目"],
      }),
      "VALIDATION_ERROR",
      "不支持的服务项目",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.publishTask, {
        ...basePublishArgs(owner.userId, dog1, now),
        timeWindow: "07:00-08:00",
      }),
      "VALIDATION_ERROR",
      "有效的服务时段",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.publishTask, {
        ...basePublishArgs(owner.userId, dog1, now),
        mode: "auction",
      }),
      "VALIDATION_ERROR",
      "竞价、一口价或指定直约",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.publishTask, {
        ...basePublishArgs(owner.userId, dog1, now),
        visitDays: 8,
      }),
      "VALIDATION_ERROR",
      "1–7 天",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.publishTask, {
        ...basePublishArgs(owner.userId, dog1, now),
        mode: "direct",
        targetSitterId: "",
      }),
      "VALIDATION_ERROR",
      "必须选择宠护师",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.publishTask, {
        ...basePublishArgs(owner.userId, dog1, now),
        mode: "direct",
        targetSitterId: owner.userId,
      }),
      "VALIDATION_ERROR",
      "不能指定自己",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.publishTask, {
        ...basePublishArgs(owner.userId, dog1, now),
        mode: "direct",
        targetSitterId: "bad_user",
      }),
      "VALIDATION_ERROR",
      "指定的宠护师不存在",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.publishTask, {
        ...basePublishArgs(owner.userId, dog1, now),
        mode: "direct",
        targetSitterId: unverifiedSitter.userId,
      }),
      "CONFLICT",
      "尚未完成实名认证",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.publishTask, {
        ...basePublishArgs(owner.userId, dog1, now),
        dogWeightKg: 8,
        mode: "direct",
        serviceCategory: "WALKING",
        services: ["牵绳遛狗"],
        targetSitterId: feedingOnlySitter.userId,
      }),
      "CONFLICT",
      "暂未开启该服务品类",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.publishTask, {
        ...basePublishArgs(owner.userId, dog1, now),
        budgetFen: 1000,
      }),
      "VALIDATION_ERROR",
      "预算需在",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.publishTask, {
        ...basePublishArgs(owner.userId, dog1, now),
        safetyConfirmed: false,
      }),
      "VALIDATION_ERROR",
      "请确认宠物安全情况",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.publishTask, {
        ...basePublishArgs(owner.userId, dog1, now),
        community: "   ",
        locationName: "   ",
      }),
      "VALIDATION_ERROR",
      "所在小区或地图位置",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.publishTask, {
        ...basePublishArgs(owner.userId, dog1, now),
        community: "区".repeat(121),
      }),
      "VALIDATION_ERROR",
      "120 字",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.publishTask, {
        ...basePublishArgs(owner.userId, dog1, now),
        latitude: 0,
        longitude: 0,
      }),
      "VALIDATION_ERROR",
      "地图中选择服务地址位置",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.publishTask, {
        ...basePublishArgs(owner.userId, dog1, now),
        locationName: "地".repeat(121),
      }),
      "VALIDATION_ERROR",
      "120 字",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.publishTask, {
        ...basePublishArgs(owner.userId, dog1, now),
        addressDetail: "",
      }),
      "VALIDATION_ERROR",
      "有效门牌地址",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.publishTask, {
        ...basePublishArgs(owner.userId, dog1, now),
        serviceDate: "invalid",
      }),
      "VALIDATION_ERROR",
      "服务日期格式不正确",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.publishTask, {
        ...basePublishArgs(owner.userId, dog1, now),
        serviceDate: "2026-12-10",
        timeWindow: "12:00-13:00",
      }),
      "VALIDATION_ERROR",
      "至少提前 6 小时",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.publishTask, {
        ...basePublishArgs(owner.userId, dog1, now),
        bidDurationMinutes: 45,
      }),
      "VALIDATION_ERROR",
      "竞价时长无效",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.publishTask, {
        ...basePublishArgs(owner.userId, dog1, now),
        bidDurationMinutes: 720,
        serviceDate: "2026-12-10",
        timeWindow: "18:00-19:00",
      }),
      "VALIDATION_ERROR",
      "竞价截止时间必须早于服务开始时间",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.publishTask, {
        ...basePublishArgs(owner.userId, dog1, now),
        note: "备".repeat(301),
      }),
      "VALIDATION_ERROR",
      "备注不能超过 300 字",
    );

    const walkingTask = await t.mutation(internal.orders.ops.publishTask, {
      ...basePublishArgs(owner.userId, dog1, now),
      community: "上海静安·静安嘉里中心",
      dogWeightKg: 8,
      locationName: "",
      mode: "direct",
      note: "",
      serviceCategory: "WALKING",
      services: ["牵绳遛狗", "拍照反馈"],
      targetSitterId: walkingSitter.userId,
      walkDurationMinutes: 0,
    });
    expect(walkingTask.community).toBe("上海静安·静安嘉里中心");
    expect(walkingTask.serviceCategory).toBe("WALKING");
    expect(walkingTask.walkDurationMinutes).toBe(30);
    expect(walkingTask.dogWeightKg).toBe(8);
    expect(walkingTask.targetSitterId).toBe(walkingSitter.userId);

    const fallbackAddressTask = await t.mutation(
      internal.orders.ops.publishTask,
      {
        ...basePublishArgs(owner.userId, cat1, now),
        addressDetail: "",
        bidDurationMinutes: 0,
        petId: cat1,
        petIds: undefined,
        timeWindow: "12:00-13:00",
        visitDays: 0,
      },
    );
    expect(fallbackAddressTask.addressDetail).toBe("1号楼101");
  });

  test("enforces bid/award multi-day studentSlots conflict, revision cap, discovery filters, and error branches", async () => {
    const now = Date.UTC(2026, 11, 10, 2, 0, 0);
    vi.setSystemTime(now);
    const t = createTestConvex();
    const owner = await createTestUserSession(t, {
      user: { name: "吴主人", ownerVerified: true },
    });
    const sitter = await createTestUserSession(t, {
      user: {
        acceptedCategories: ["FEEDING", "WALKING"],
        maxDogWeightKg: 10,
        name: "郑宠护",
        ownerVerified: true,
        serviceLatitude: 39.9999,
        serviceLongitude: 116.327,
        serviceRadiusKm: 5,
      },
    });
    const unlocatedSitter = await createTestUserSession(t, {
      user: { name: "无定位宠护", ownerVerified: true },
    });
    const farSitter = await createTestUserSession(t, {
      user: {
        name: "远距离宠护",
        ownerVerified: true,
        serviceLatitude: 40.2,
        serviceLongitude: 116.5,
        serviceRadiusKm: 5,
      },
    });
    const unverifiedSitter = await createTestUserSession(t, {
      user: {
        name: "未实名宠护",
        ownerVerified: false,
        serviceLatitude: 39.9999,
        serviceLongitude: 116.327,
        serviceRadiusKm: 5,
      },
    });

    const dog = await createPetDoc(t, owner.userId, "狗", "旺财");

    const task1 = await t.mutation(internal.orders.ops.publishTask, {
      ...basePublishArgs(owner.userId, dog, now),
      visitDays: 2,
    });
    const task2 = await t.mutation(internal.orders.ops.publishTask, {
      ...basePublishArgs(owner.userId, dog, now),
      serviceDate: "2026-12-13",
      visitDays: 1,
    });
    const heavyDogTask = await t.mutation(internal.orders.ops.publishTask, {
      ...basePublishArgs(owner.userId, dog, now),
      dogWeightKg: 14,
      serviceCategory: "WALKING",
      services: ["牵绳遛狗"],
      timeWindow: "15:00-16:00",
    });
    const directOtherTask = await t.mutation(internal.orders.ops.publishTask, {
      ...basePublishArgs(owner.userId, dog, now),
      mode: "direct",
      targetSitterId: farSitter.userId,
      timeWindow: "18:00-19:00",
    });

    await expectAppError(
      t.query(internal.orders.ops.listAvailableTasks, {
        now,
        studentId: unlocatedSitter.userId,
      }),
      "LOCATION_REQUIRED",
    );

    const available = await t.query(internal.orders.ops.listAvailableTasks, {
      now,
      studentId: sitter.userId,
    });
    expect(available.map((item) => item.id)).toEqual([task1.id, task2.id]);

    await expectAppError(
      t.query(internal.orders.ops.getTask, {
        now,
        role: "student",
        taskId: task1.id,
        viewerId: unlocatedSitter.userId,
      }),
      "LOCATION_REQUIRED",
    );

    await expectAppError(
      t.query(internal.orders.ops.getTask, {
        now,
        role: "student",
        taskId: task1.id,
        viewerId: farSitter.userId,
      }),
      "FORBIDDEN",
    );

    await expectAppError(
      t.query(internal.orders.ops.getTask, {
        now,
        role: "owner",
        taskId: task1.id,
        viewerId: sitter.userId,
      }),
      "FORBIDDEN",
    );

    await expectAppError(
      t.query(internal.orders.ops.getTask, {
        now,
        role: "owner",
        taskId: "bad_id",
        viewerId: owner.userId,
      }),
      "NOT_FOUND",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.submitBid, {
        agreementAccepted: false,
        agreementItems: SITTER_ITEMS,
        agreementVersion: AGREEMENT_VERSION,
        clientIp: "",
        now,
        priceFen: 5000,
        studentId: sitter.userId,
        taskId: task1.id,
        userAgent: "",
      }),
      "VALIDATION_ERROR",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.submitBid, {
        agreementAccepted: true,
        agreementItems: SITTER_ITEMS,
        agreementVersion: AGREEMENT_VERSION,
        clientIp: "",
        now,
        priceFen: 5000,
        studentId: unverifiedSitter.userId,
        taskId: task1.id,
        userAgent: "",
      }),
      "FORBIDDEN",
      "18+ 实名认证",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.submitBid, {
        agreementAccepted: true,
        agreementItems: SITTER_ITEMS,
        agreementVersion: AGREEMENT_VERSION,
        clientIp: "",
        now,
        priceFen: 5000,
        studentId: owner.userId,
        taskId: task1.id,
        userAgent: "",
      }),
      "FORBIDDEN",
      "不能给自己的任务报价",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.submitBid, {
        agreementAccepted: true,
        agreementItems: SITTER_ITEMS,
        agreementVersion: AGREEMENT_VERSION,
        clientIp: "",
        now,
        priceFen: 5000,
        studentId: sitter.userId,
        taskId: directOtherTask.id,
        userAgent: "",
      }),
      "FORBIDDEN",
      "指定直约单",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.submitBid, {
        agreementAccepted: true,
        agreementItems: SITTER_ITEMS,
        agreementVersion: AGREEMENT_VERSION,
        clientIp: "",
        now,
        priceFen: 5000,
        studentId: sitter.userId,
        taskId: heavyDogTask.id,
        userAgent: "",
      }),
      "FORBIDDEN",
      "狗狗体重超出",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.submitBid, {
        agreementAccepted: true,
        agreementItems: SITTER_ITEMS,
        agreementVersion: AGREEMENT_VERSION,
        clientIp: "",
        now,
        priceFen: 5000,
        studentId: unlocatedSitter.userId,
        taskId: task1.id,
        userAgent: "",
      }),
      "LOCATION_REQUIRED",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.submitBid, {
        agreementAccepted: true,
        agreementItems: SITTER_ITEMS,
        agreementVersion: AGREEMENT_VERSION,
        clientIp: "",
        now,
        priceFen: 5000,
        studentId: farSitter.userId,
        taskId: task1.id,
        userAgent: "",
      }),
      "FORBIDDEN",
      "超过接单范围",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.submitBid, {
        agreementAccepted: true,
        agreementItems: SITTER_ITEMS,
        agreementVersion: AGREEMENT_VERSION,
        clientIp: "",
        now,
        priceFen: 1500,
        studentId: sitter.userId,
        taskId: task1.id,
        userAgent: "",
      }),
      "VALIDATION_ERROR",
      "底价",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.submitBid, {
        agreementAccepted: true,
        agreementItems: SITTER_ITEMS,
        agreementVersion: AGREEMENT_VERSION,
        clientIp: "",
        now,
        priceFen: 9000,
        studentId: sitter.userId,
        taskId: task1.id,
        userAgent: "",
      }),
      "VALIDATION_ERROR",
      "不能超过主人预算",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.submitBid, {
        agreementAccepted: true,
        agreementItems: SITTER_ITEMS,
        agreementVersion: AGREEMENT_VERSION,
        clientIp: "",
        message: "长".repeat(201),
        now,
        priceFen: 5000,
        studentId: sitter.userId,
        taskId: task1.id,
        userAgent: "",
      }),
      "VALIDATION_ERROR",
      "200 字",
    );

    const b0 = await t.mutation(internal.orders.ops.submitBid, {
      agreementAccepted: true,
      agreementItems: SITTER_ITEMS,
      agreementVersion: AGREEMENT_VERSION,
      clientIp: "",
      now,
      priceFen: 5000,
      studentId: sitter.userId,
      taskId: task1.id,
      userAgent: "",
    });
    const bid1Id = b0.myBid?.id ?? "";
    expect(bid1Id.length).toBeGreaterThan(0);

    await t.mutation(internal.orders.ops.submitBid, {
      agreementAccepted: true,
      agreementItems: SITTER_ITEMS,
      agreementVersion: AGREEMENT_VERSION,
      clientIp: "",
      now,
      priceFen: 4800,
      studentId: sitter.userId,
      taskId: task1.id,
      userAgent: "",
    });
    await t.mutation(internal.orders.ops.submitBid, {
      agreementAccepted: true,
      agreementItems: SITTER_ITEMS,
      agreementVersion: AGREEMENT_VERSION,
      clientIp: "",
      now,
      priceFen: 4700,
      studentId: sitter.userId,
      taskId: task1.id,
      userAgent: "",
    });
    await expectAppError(
      t.mutation(internal.orders.ops.submitBid, {
        agreementAccepted: true,
        agreementItems: SITTER_ITEMS,
        agreementVersion: AGREEMENT_VERSION,
        clientIp: "",
        now,
        priceFen: 4600,
        studentId: sitter.userId,
        taskId: task1.id,
        userAgent: "",
      }),
      "CONFLICT",
      "最多修改 2 次",
    );

    const task2Bid = await t.mutation(internal.orders.ops.submitBid, {
      agreementAccepted: true,
      agreementItems: SITTER_ITEMS,
      agreementVersion: AGREEMENT_VERSION,
      clientIp: "",
      now,
      priceFen: 4500,
      studentId: sitter.userId,
      taskId: task2.id,
      userAgent: "",
    });
    const bid2Id = task2Bid.myBid?.id ?? "";

    await expectAppError(
      t.mutation(internal.orders.ops.awardTask, {
        bidId: bid1Id,
        now,
        ownerId: sitter.userId,
        taskId: task1.id,
      }),
      "FORBIDDEN",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.awardTask, {
        bidId: "bad_bid",
        now,
        ownerId: owner.userId,
        taskId: task1.id,
      }),
      "CONFLICT",
      "报价已失效",
    );

    await t.mutation(internal.orders.ops.awardTask, {
      bidId: bid1Id,
      now,
      ownerId: owner.userId,
      taskId: task1.id,
    });

    await expectAppError(
      t.mutation(internal.orders.ops.awardTask, {
        bidId: bid2Id,
        now,
        ownerId: owner.userId,
        taskId: task2.id,
      }),
      "CONFLICT",
      "已有其他有效订单",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.submitBid, {
        agreementAccepted: true,
        agreementItems: SITTER_ITEMS,
        agreementVersion: AGREEMENT_VERSION,
        clientIp: "",
        now,
        priceFen: 4400,
        studentId: sitter.userId,
        taskId: task2.id,
        userAgent: "",
      }),
      "CONFLICT",
      "冲突订单",
    );
  });

  test("executes cron ops: expireBiddingTasks, autoConfirmOrders (with dispute skip), and pay deadline expiration (reopen vs expire)", async () => {
    vi.stubEnv("STRICT_FULFILLMENT", "false");
    const now = Date.UTC(2026, 11, 10, 2, 0, 0);
    vi.setSystemTime(now);
    const t = createTestConvex();
    const owner = await createTestUserSession(t, {
      user: { name: "冯主人", ownerVerified: true },
    });
    const sitter = await createTestUserSession(t, {
      user: {
        name: "陈宠护",
        ownerVerified: true,
        serviceLatitude: 39.9999,
        serviceLongitude: 116.327,
        serviceRadiusKm: 5,
      },
    });
    const pet = await createPetDoc(t, owner.userId, "猫", "雪球");

    const expTask1 = await t.mutation(internal.orders.ops.publishTask, {
      ...basePublishArgs(owner.userId, pet, now),
      bidDurationMinutes: 15,
    });
    const expTask2 = await t.mutation(internal.orders.ops.publishTask, {
      ...basePublishArgs(owner.userId, pet, now),
      bidDurationMinutes: 15,
      timeWindow: "12:00-13:00",
    });
    await t.mutation(internal.orders.ops.submitBid, {
      agreementAccepted: true,
      agreementItems: SITTER_ITEMS,
      agreementVersion: AGREEMENT_VERSION,
      clientIp: "",
      now,
      priceFen: 4000,
      studentId: sitter.userId,
      taskId: expTask1.id,
      userAgent: "",
    });

    const afterBidExpire = now + 20 * 60 * 1000;
    vi.setSystemTime(afterBidExpire);
    const expiredBatch = await t.mutation(
      internal.orders.ops.expireBiddingTasks,
      {
        batchSize: 1,
      },
    );
    expect(expiredBatch).toEqual({ expired: 1, hasMore: true });

    const expiredBatch2 = await t.mutation(
      internal.orders.ops.expireBiddingTasks,
      {
        batchSize: 10,
      },
    );
    expect(expiredBatch2).toEqual({ expired: 1, hasMore: false });

    const expStates = await t.run(async (ctx) => {
      const t1 = await ctx.db.get("tasks", expTask1.id);
      const t2 = await ctx.db.get("tasks", expTask2.id);
      const b1 = await ctx.db
        .query("bids")
        .withIndex("by_task_id_and_student_id", (q) =>
          q.eq("taskId", expTask1.id).eq("studentId", sitter.userId),
        )
        .first();

      return { b1, t1, t2 };
    });
    expect(expStates.t1?.status).toBe("EXPIRED");
    expect(expStates.t2?.status).toBe("EXPIRED");
    expect(expStates.b1?.status).toBe("EXPIRED");

    const payTaskReopen = await t.mutation(internal.orders.ops.publishTask, {
      ...basePublishArgs(owner.userId, pet, afterBidExpire),
      timeWindow: "15:00-16:00",
    });
    const payBidReopen = await t.mutation(internal.orders.ops.submitBid, {
      agreementAccepted: true,
      agreementItems: SITTER_ITEMS,
      agreementVersion: AGREEMENT_VERSION,
      clientIp: "",
      now: afterBidExpire,
      priceFen: 4500,
      studentId: sitter.userId,
      taskId: payTaskReopen.id,
      userAgent: "",
    });
    const payAwardReopen = await t.mutation(internal.orders.ops.awardTask, {
      bidId: payBidReopen.myBid?.id ?? "",
      now: afterBidExpire,
      ownerId: owner.userId,
      taskId: payTaskReopen.id,
    });
    const reopenOrderId = payAwardReopen.orderId as Id<"orders">;

    await t.run(async (ctx) => {
      await ctx.db.insert("payments", {
        amountFen: 4770,
        lastError: "",
        orderId: reopenOrderId,
        outTradeNo: "zp_pay_reopen",
        paidAt: null,
        status: "PREPARED",
        updatedAt: afterBidExpire,
        wechatTransactionId: "",
      });
    });

    const afterPayExpire = afterBidExpire + 15 * 60 * 1000;
    const overdueList = await t.run(async (ctx) => {
      const entries = await listExpiredPendingPaymentsForReconcileQuery(ctx, {
        limit: 10,
        now: afterPayExpire,
      });

      return entries.map((entry) => entry.candidate);
    });
    expect(overdueList).toEqual([
      {
        orderId: reopenOrderId,
        outTradeNo: "zp_pay_reopen",
        taskId: payTaskReopen.id,
      },
    ]);

    const notYetDue = await t.mutation(
      internal.payments.ops.expirePendingPayment,
      {
        now: afterBidExpire + 5 * 60 * 1000,
        orderId: reopenOrderId,
      },
    );
    expect(notYetDue).toBe(false);

    vi.setSystemTime(afterPayExpire);
    const expiredReopen = await t.mutation(
      internal.payments.ops.expirePendingPayment,
      {
        now: afterPayExpire,
        orderId: reopenOrderId,
      },
    );
    expect(expiredReopen).toBe(true);

    const reopenedTaskDoc = await t.run(async (ctx) => {
      return await ctx.db.get("tasks", payTaskReopen.id);
    });
    expect(reopenedTaskDoc?.status).toBe("BIDDING");

    const reAwardNearStart = await t.mutation(internal.orders.ops.awardTask, {
      bidId: payBidReopen.myBid?.id ?? "",
      now: afterPayExpire + 60 * 1000,
      ownerId: owner.userId,
      taskId: payTaskReopen.id,
    });
    const nearStartOrderId = reAwardNearStart.orderId as Id<"orders">;
    const nearStartAt = Date.parse(payTaskReopen.startAt);

    const expireCloseToStart = await t.mutation(
      internal.payments.ops.expirePendingPayment,
      {
        now: nearStartAt - 30 * 60 * 1000,
        orderId: nearStartOrderId,
      },
    );
    expect(expireCloseToStart).toBe(true);

    const expiredTaskFinal = await t.run(async (ctx) => {
      return await ctx.db.get("tasks", payTaskReopen.id);
    });
    expect(expiredTaskFinal?.status).toBe("EXPIRED");

    const autoNow = afterPayExpire + 2 * 60 * 1000;
    vi.setSystemTime(autoNow);
    const autoTask1 = await t.mutation(internal.orders.ops.publishTask, {
      ...basePublishArgs(owner.userId, pet, autoNow),
      timeWindow: "18:00-19:00",
    });
    const autoTask2 = await t.mutation(internal.orders.ops.publishTask, {
      ...basePublishArgs(owner.userId, pet, autoNow),
      timeWindow: "20:00-21:00",
    });
    const autoBid1 = await t.mutation(internal.orders.ops.submitBid, {
      agreementAccepted: true,
      agreementItems: SITTER_ITEMS,
      agreementVersion: AGREEMENT_VERSION,
      clientIp: "",
      now: autoNow,
      priceFen: 5000,
      studentId: sitter.userId,
      taskId: autoTask1.id,
      userAgent: "",
    });
    const autoBid2 = await t.mutation(internal.orders.ops.submitBid, {
      agreementAccepted: true,
      agreementItems: SITTER_ITEMS,
      agreementVersion: AGREEMENT_VERSION,
      clientIp: "",
      now: autoNow,
      priceFen: 5000,
      studentId: sitter.userId,
      taskId: autoTask2.id,
      userAgent: "",
    });
    const autoAward1 = await t.mutation(internal.orders.ops.awardTask, {
      bidId: autoBid1.myBid?.id ?? "",
      now: autoNow,
      ownerId: owner.userId,
      taskId: autoTask1.id,
    });
    const autoAward2 = await t.mutation(internal.orders.ops.awardTask, {
      bidId: autoBid2.myBid?.id ?? "",
      now: autoNow,
      ownerId: owner.userId,
      taskId: autoTask2.id,
    });
    const orderAuto1 = autoAward1.orderId as Id<"orders">;
    const orderAuto2 = autoAward2.orderId as Id<"orders">;

    await t.run(async (ctx) => {
      for (const ordId of [orderAuto1, orderAuto2]) {
        const ord = await ctx.db.get("orders", ordId);

        if (ord !== null) {
          await ctx.db.patch("orders", ordId, {
            paidAt: autoNow,
            status: "PAID",
          });
          await ctx.db.patch("tasks", ord.taskId, { status: "BOOKED" });
          await createFrozenSettlementTx(ctx, { now: autoNow, orderId: ordId });
        }
      }
    });

    const p1 = await createUploadForUser(t, sitter.userId, "a1.jpg");
    const p2 = await createUploadForUser(t, sitter.userId, "a2.jpg");

    const autoServiceNow = Date.UTC(2026, 11, 12, 12, 0, 0);

    for (const ordId of [orderAuto1, orderAuto2]) {
      await t.mutation(internal.orders.ops.checkIn, {
        now: autoServiceNow,
        orderId: ordId,
        studentId: sitter.userId,
      });
      await t.mutation(internal.orders.ops.completeOrder, {
        now: autoServiceNow + 30 * 60 * 1000,
        orderId: ordId,
        photos: [p1, p2],
        studentId: sitter.userId,
      });
    }

    await t.run(async (ctx) => {
      await ctx.db.insert("disputes", {
        category: "SERVICE_ISSUE",
        description: "有争议暂停自动验收",
        evidenceStorageIds: [],
        evidenceUrls: [],
        openedBy: owner.userId,
        openedRole: "OWNER",
        orderId: orderAuto2,
        resolution: "",
        resolvedAt: null,
        resolvedBy: "",
        status: "OPEN",
        taskId: autoTask2.id,
      });
    });

    await expectAppError(
      t.mutation(internal.orders.ops.confirmOrder, {
        now: autoServiceNow + 35 * 60 * 1000,
        orderId: orderAuto2,
        ownerId: owner.userId,
      }),
      "CONFLICT",
      "争议处理中",
    );

    vi.setSystemTime(autoServiceNow + 25 * 60 * 60 * 1000);
    const autoConfirmBatch1 = await t.mutation(
      internal.orders.ops.autoConfirmOrders,
      {
        batchSize: 1,
      },
    );
    expect(autoConfirmBatch1.hasMore).toBe(true);
    expect(autoConfirmBatch1.confirmed + autoConfirmBatch1.skipped).toBe(1);

    const autoConfirmBatch2 = await t.mutation(
      internal.orders.ops.autoConfirmOrders,
      {
        batchSize: 10,
      },
    );
    expect(autoConfirmBatch2.hasMore).toBe(false);

    const postAuto = await t.run(async (ctx) => {
      const o1 = await ctx.db.get("orders", orderAuto1);
      const o2 = await ctx.db.get("orders", orderAuto2);

      return { o1, o2 };
    });
    expect(postAuto.o1?.status).toBe("COMPLETED");
    expect(postAuto.o1?.autoConfirmAt).toBeNull();
    expect(postAuto.o2?.status).toBe("PENDING_CONFIRM");
    expect(postAuto.o2?.autoConfirmAt).toBeNull();
  });

  test("covers superseded order views, hydration details, rating averages, and chat/agreement error branches", async () => {
    vi.stubEnv("STRICT_FULFILLMENT", "false");
    const now = Date.UTC(2026, 11, 10, 2, 0, 0);
    vi.setSystemTime(now);
    const t = createTestConvex();
    const owner = await createTestUserSession(t, {
      user: { name: "卫主人", ownerVerified: true },
    });
    const sitter = await createTestUserSession(t, {
      user: {
        doneCount: 20,
        earlyBird: true,
        earlyBirdQuota: 5,
        earlyBirdUsed: 0,
        name: "蒋宠护",
        ownerVerified: true,
        rating: 4.9,
        serviceLatitude: 39.9999,
        serviceLongitude: 116.327,
        serviceRadiusKm: 5,
        studentStatus: "VERIFIED",
        studentVerified: true,
        verificationExpiresAt: now - 1000,
      },
    });
    const stranger = await createTestUserSession(t, {
      user: { name: "路人", ownerVerified: true },
    });
    const pet = await createPetDoc(t, owner.userId, "猫", "麻薯");

    const task = await t.mutation(internal.orders.ops.publishTask, {
      ...basePublishArgs(owner.userId, pet, now),
    });
    const bid = await t.mutation(internal.orders.ops.submitBid, {
      agreementAccepted: true,
      agreementItems: SITTER_ITEMS,
      agreementVersion: AGREEMENT_VERSION,
      clientIp: "",
      now,
      priceFen: 5000,
      studentId: sitter.userId,
      taskId: task.id,
      userAgent: "",
    });
    const firstAward = await t.mutation(internal.orders.ops.awardTask, {
      bidId: bid.myBid?.id ?? "",
      now,
      ownerId: owner.userId,
      taskId: task.id,
    });
    const oldOrderId = firstAward.orderId as Id<"orders">;

    await t.mutation(internal.orders.ops.reopenTask, {
      now: now + 60_000,
      ownerId: owner.userId,
      taskId: task.id,
    });

    const secondAward = await t.mutation(internal.orders.ops.awardTask, {
      bidId: bid.myBid?.id ?? "",
      now: now + 120_000,
      ownerId: owner.userId,
      taskId: task.id,
    });
    const liveOrderId = secondAward.orderId as Id<"orders">;

    const historicalView = await t.query(internal.orders.ops.getOrder, {
      now: now + 120_000,
      orderId: oldOrderId,
      role: "owner",
      viewerId: owner.userId,
    });
    expect(historicalView.orderId).toBe(oldOrderId);
    expect(historicalView.status).toBe("CANCELLED");

    await expectAppError(
      t.query(internal.orders.ops.getOrder, {
        now,
        orderId: "bad_order",
        role: "owner",
        viewerId: owner.userId,
      }),
      "NOT_FOUND",
    );

    await expectAppError(
      t.query(internal.orders.ops.getOrder, {
        now,
        orderId: liveOrderId,
        role: "owner",
        viewerId: stranger.userId,
      }),
      "FORBIDDEN",
    );

    await expectAppError(
      t.query(internal.orders.ops.getOrder, {
        now,
        orderId: liveOrderId,
        role: "student",
        viewerId: stranger.userId,
      }),
      "FORBIDDEN",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.checkIn, {
        now,
        orderId: liveOrderId,
        studentId: sitter.userId,
      }),
      "CONFLICT",
      "仅已支付订单可签到",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.updateVisitChecklist, {
        checklistDone: ["喂食"],
        now,
        orderId: liveOrderId,
        studentId: sitter.userId,
      }),
      "CONFLICT",
      "仅服务进行中",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.completeOrder, {
        now,
        orderId: liveOrderId,
        photos: [],
        studentId: sitter.userId,
      }),
      "CONFLICT",
      "请先到场签到",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.confirmOrder, {
        now,
        orderId: liveOrderId,
        ownerId: owner.userId,
      }),
      "CONFLICT",
      "订单尚未提交验收",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.rateOrder, {
        now,
        orderId: liveOrderId,
        reviewerId: owner.userId,
        stars: 6,
      }),
      "VALIDATION_ERROR",
      "1–5 星",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.rateOrder, {
        comment: "评".repeat(501),
        now,
        orderId: liveOrderId,
        reviewerId: owner.userId,
        stars: 5,
      }),
      "VALIDATION_ERROR",
      "500 字",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.rateOrder, {
        dimensions: { bad: 0 },
        now,
        orderId: liveOrderId,
        reviewerId: owner.userId,
        stars: 5,
      }),
      "VALIDATION_ERROR",
      "细分维度",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.rateOrder, {
        now,
        orderId: liveOrderId,
        reviewerId: owner.userId,
        role: "ADMIN",
        stars: 5,
      }),
      "VALIDATION_ERROR",
      "评价角色无效",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.rateOrder, {
        now,
        orderId: liveOrderId,
        reviewerId: stranger.userId,
        role: "OWNER",
        stars: 5,
      }),
      "FORBIDDEN",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.rateOrder, {
        now,
        orderId: liveOrderId,
        reviewerId: owner.userId,
        role: "OWNER",
        stars: 5,
      }),
      "CONFLICT",
      "仅已完成订单可评价",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.sendOrderMessage, {
        content: "   ",
        now,
        orderId: liveOrderId,
        senderId: owner.userId,
      }),
      "VALIDATION_ERROR",
      "不能同时为空",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.sendOrderMessage, {
        content: "话".repeat(501),
        now,
        orderId: liveOrderId,
        senderId: owner.userId,
      }),
      "VALIDATION_ERROR",
      "500 字",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.sendOrderMessage, {
        content: "你好",
        now,
        orderId: liveOrderId,
        senderId: stranger.userId,
      }),
      "FORBIDDEN",
    );

    await expectAppError(
      t.query(internal.orders.ops.listOrderMessages, {
        limit: 50,
        orderId: liveOrderId,
        viewerId: stranger.userId,
      }),
      "FORBIDDEN",
    );

    await t.run(async (ctx) => {
      const snap = await ctx.db
        .query("orderAgreementSnapshots")
        .withIndex("by_order_id", (q) => q.eq("orderId", oldOrderId))
        .first();

      if (snap !== null) {
        await ctx.db.delete("orderAgreementSnapshots", snap._id);
      }
    });

    await expectAppError(
      t.query(internal.orders.ops.getOrderAgreement, {
        orderId: oldOrderId,
        viewerId: owner.userId,
      }),
      "CONFLICT",
      "缺少协议签署快照",
    );
  });

  test("hydrates rich views: multi-pet, legacy snapshots, verification labels, refunds, disputes, live duration, activeTrack fallbacks, and discovery sorting", async () => {
    vi.stubEnv("STRICT_FULFILLMENT", "false");
    const now = Date.UTC(2026, 11, 10, 2, 0, 0);
    vi.setSystemTime(now);
    const t = createTestConvex();

    const emptyOwner = await createTestUserSession(t, {
      user: {
        earlyBird: true,
        earlyBirdQuota: 5,
        earlyBirdUsed: 2,
        intro: "爱宠人士",
        name: "空档案主人",
        ownerVerified: true,
      },
    });
    const owner = await createTestUserSession(t, {
      user: { name: "严主人", ownerVerified: true },
    });
    const pendingSitter = await createTestUserSession(t, {
      user: {
        name: "待审核学籍宠护",
        ownerVerified: true,
        serviceLatitude: 39.9999,
        serviceLongitude: 116.327,
        serviceRadiusKm: 5,
        studentStatus: "PENDING",
      },
    });
    const rejectedSitter = await createTestUserSession(t, {
      user: {
        name: "被拒学籍宠护",
        ownerVerified: true,
        serviceLatitude: 39.9999,
        serviceLongitude: 116.327,
        serviceRadiusKm: 5,
        studentStatus: "REJECTED",
      },
    });
    const expiredSitter = await createTestUserSession(t, {
      user: {
        name: "过期学籍宠护",
        ownerVerified: true,
        serviceLatitude: 39.9999,
        serviceLongitude: 116.327,
        serviceRadiusKm: 5,
        studentStatus: "EXPIRED",
      },
    });
    const unverifiedSitter = await createTestUserSession(t, {
      user: {
        name: "未实名宠护",
        ownerVerified: false,
        serviceLatitude: 39.9999,
        serviceLongitude: 116.327,
        serviceRadiusKm: 5,
        studentStatus: "UNVERIFIED",
      },
    });
    const deletedSitter = await createTestUserSession(t, {
      user: {
        name: "已注销宠护",
        ownerVerified: true,
        serviceLatitude: 39.9999,
        serviceLongitude: 116.327,
        serviceRadiusKm: 5,
      },
    });
    const feedingOnlySitter = await createTestUserSession(t, {
      user: {
        acceptedCategories: ["FEEDING"],
        name: "只接喂养",
        ownerVerified: true,
        serviceLatitude: 39.9998,
        serviceLongitude: 116.3269,
        serviceRadiusKm: 5,
      },
    });

    await t.run(async (ctx) => {
      await ctx.db.insert("identityVerifications", {
        bizToken: "",
        consentHash: "hash1",
        consentVersion: AGREEMENT_VERSION,
        faceVerifyUrl: "",
        idNumber: "110101199001011234",
        idNumberHash: "hash_empty_owner",
        idNumberMask: "1101**********1234",
        provider: "MANUAL_REVIEW",
        realName: "空档案主人",
        reviewedAt: now,
        reviewedBy: "admin",
        reviewNote: "",
        status: "VERIFIED",
        submittedAt: now,
        updatedAt: now,
        userId: emptyOwner.userId,
        verifiedAt: now,
      });
    });

    const emptyHome = await t.query(internal.home.ops.getOwnerHome, {
      now,
      ownerId: emptyOwner.userId,
    });
    expect(emptyHome.address).toBeUndefined();
    expect(emptyHome.area.name).toBe("");
    expect(emptyHome.pets).toHaveLength(0);
    expect(emptyHome.dailyTips).toHaveLength(1);
    expect(emptyHome.profile.identityMasked).toBe("1101**********1234");
    expect(emptyHome.profile.intro).toBe("爱宠人士");
    expect(emptyHome.profile.earlyBirdQuota).toBe(5);
    expect(emptyHome.profile.earlyBirdUsed).toBe(2);

    const cat1 = await createPetDoc(t, owner.userId, "猫", "团子");
    const dog1 = await createPetDoc(t, owner.userId, "狗", "乐乐");

    const multiPetTask = await t.mutation(internal.orders.ops.publishTask, {
      ...basePublishArgs(owner.userId, dog1, now),
      dogWeightKg: 8,
      petIds: [dog1, cat1],
      serviceCategory: "WALKING",
      services: ["牵绳遛狗", "拍照反馈"],
      walkDurationMinutes: 30,
    });
    expect(multiPetTask.pets).toHaveLength(2);
    expect(multiPetTask.pet.name).toBe("乐乐");

    await t.mutation(internal.orders.ops.submitBid, {
      agreementAccepted: true,
      agreementItems: SITTER_ITEMS,
      agreementVersion: AGREEMENT_VERSION,
      clientIp: "",
      now,
      priceFen: 4200,
      studentId: pendingSitter.userId,
      taskId: multiPetTask.id,
      userAgent: "",
    });
    await t.mutation(internal.orders.ops.submitBid, {
      agreementAccepted: true,
      agreementItems: SITTER_ITEMS,
      agreementVersion: AGREEMENT_VERSION,
      clientIp: "",
      now,
      priceFen: 4300,
      studentId: rejectedSitter.userId,
      taskId: multiPetTask.id,
      userAgent: "",
    });
    await t.mutation(internal.orders.ops.submitBid, {
      agreementAccepted: true,
      agreementItems: SITTER_ITEMS,
      agreementVersion: AGREEMENT_VERSION,
      clientIp: "",
      now,
      priceFen: 4400,
      studentId: expiredSitter.userId,
      taskId: multiPetTask.id,
      userAgent: "",
    });

    await t.run(async (ctx) => {
      await ctx.db.insert("bids", {
        message: "未实名历史报价",
        priceFen: 4500,
        revision: 0,
        status: "ACTIVE",
        studentId: unverifiedSitter.userId,
        taskId: multiPetTask.id,
        updatedAt: now,
      });
      await ctx.db.insert("bids", {
        message: "已注销账号报价",
        priceFen: 4600,
        revision: 0,
        status: "ACTIVE",
        studentId: deletedSitter.userId,
        taskId: multiPetTask.id,
        updatedAt: now,
      });
      await ctx.db.delete("users", deletedSitter.userId);
    });

    const ownerTaskWithLabels = await t.query(internal.orders.ops.getTask, {
      now,
      role: "owner",
      taskId: multiPetTask.id,
      viewerId: owner.userId,
    });
    const labels = (ownerTaskWithLabels.bids ?? []).map(
      (b) => b.student.verification,
    );
    expect(labels).toEqual([
      "高校徽章审核中",
      "实名核验（高校徽章未通过）",
      "实名核验（高校徽章已过期）",
      "待实名认证",
    ]);

    const winnerBidId = ownerTaskWithLabels.bids?.[0]?.id ?? "";
    const awarded = await t.mutation(internal.orders.ops.awardTask, {
      bidId: winnerBidId,
      now,
      ownerId: owner.userId,
      taskId: multiPetTask.id,
    });
    const orderId = awarded.orderId as Id<"orders">;

    await t.run(async (ctx) => {
      await ctx.db.patch("orders", orderId, {
        paidAt: now,
        paymentKey: "pk_test_1",
        status: "PAID",
      });
      await ctx.db.patch("tasks", multiPetTask.id, { status: "BOOKED" });
      const paymentId = await ctx.db.insert("payments", {
        amountFen: awarded.priceFen,
        lastError: "",
        orderId,
        outTradeNo: "zp_rich_1",
        paidAt: now,
        status: "PAID",
        updatedAt: now,
        wechatTransactionId: "wx_rich_1",
      });
      await createFrozenSettlementTx(ctx, { now, orderId });
      await ctx.db.insert("refunds", {
        amountFen: awarded.priceFen,
        lastError: "",
        orderId,
        outRefundNo: "rf_rich_1",
        paymentId,
        reason: "测试退款展示",
        requestedBy: owner.userId,
        reviewedBy: "admin",
        status: "SUCCESS",
        succeededAt: now + 1000,
        totalFen: awarded.priceFen,
        updatedAt: now + 1000,
        wechatRefundId: "wx_rf_1",
      });
      await ctx.db.insert("disputes", {
        category: "SERVICE_ISSUE",
        description: "测试争议展示",
        evidenceStorageIds: [],
        evidenceUrls: ["https://cdn.example/ev1.jpg"],
        openedBy: owner.userId,
        openedRole: "OWNER",
        orderId,
        resolution: "协商解决",
        resolvedAt: now + 2000,
        resolvedBy: "admin",
        status: "RESOLVED_RELEASE",
        taskId: multiPetTask.id,
      });
    });

    const visitNow = Date.UTC(2026, 11, 12, 1, 0, 0);

    await t.mutation(internal.orders.ops.checkIn, {
      now: visitNow,
      orderId,
      studentId: pendingSitter.userId,
    });

    const liveDurationView = await t.query(internal.orders.ops.getOrder, {
      now: visitNow + 90_000,
      orderId,
      role: "owner",
      viewerId: owner.userId,
    });
    expect(liveDurationView.fulfillment?.durationSeconds).toBe(90);
    expect(liveDurationView.refund?.wechatRefundId).toBe("wx_rf_1");
    expect(liveDurationView.dispute?.resolution).toBe("协商解决");
    expect(liveDurationView.settlement?.orderId).toBe(orderId);

    const idleTask = await t.mutation(internal.orders.ops.publishTask, {
      ...basePublishArgs(owner.userId, cat1, now),
      timeWindow: "12:00-13:00",
    });

    await t.run(async (ctx) => {
      await ctx.db.patch("tasks", multiPetTask.id, {
        latitude: 0,
        longitude: 0,
      });
      await ctx.db.patch("users", pendingSitter.userId, {
        serviceLatitude: 0,
        serviceLongitude: 0,
      });
      const addr = await ctx.db
        .query("ownerAddresses")
        .withIndex("by_owner_id", (q) => q.eq("ownerId", owner.userId))
        .first();

      if (addr !== null) {
        await ctx.db.patch("ownerAddresses", addr._id, {
          latitude: 0,
          longitude: 0,
        });
      }

      const visit1 = await ctx.db
        .query("taskVisits")
        .withIndex("by_task_id_and_day_index", (q) =>
          q.eq("taskId", multiPetTask.id).eq("dayIndex", 1),
        )
        .first();

      if (visit1 !== null) {
        await ctx.db.patch("taskVisits", visit1._id, {
          checkInLat: 0,
          checkInLng: 0,
          notes: "狗狗很开心",
        });
      }
    });

    const homeFallbackCoords = await t.query(internal.home.ops.getOwnerHome, {
      now,
      ownerId: owner.userId,
    });
    expect(homeFallbackCoords.activeTrack).toBeUndefined();

    const legacyTaskId = await t.run(async (ctx) => {
      const tid = await ctx.db.insert("tasks", {
        addressMasked: "马连洼·朗润园附近",
        bidDeadlineAt: now + 3_600_000,
        budgetFen: 5000,
        community: "马连洼·朗润园附近",
        dogWeightKg: null,
        latitude: 39.9998,
        longitude: 116.3269,
        mode: "bid",
        note: "旧数据",
        orderId: null,
        ownerId: owner.userId,
        petId: cat1,
        petSnapshot: "老团子",
        priceFen: 5000,
        serviceCategory: "FEEDING",
        serviceDate: "2026-12-12",
        startAt: Date.UTC(2026, 11, 12, 4, 0, 0),
        status: "PENDING_CONFIRM",
        timeWindow: "12:00-13:00",
        visitDays: 1,
        walkDurationMin: null,
      });
      const oid = await ctx.db.insert("orders", {
        amountFen: 5000,
        autoConfirmAt: null,
        baseAmountFen: 5000,
        checkInAt: now,
        community: "马连洼·朗润园附近",
        completedAt: now + 1800 * 1000,
        confirmedAt: null,
        feeFen: 0,
        ownerFeeFen: 0,
        ownerId: owner.userId,
        paidAt: now,
        petId: cat1,
        ratingStars: null,
        serviceCategory: "FEEDING",
        serviceDate: "2026-12-12",
        sitterFeeFen: 0,
        status: "PENDING_CONFIRM",
        studentFen: 5000,
        studentId: rejectedSitter.userId,
        taskId: tid,
        timeWindow: "12:00-13:00",
      });

      await ctx.db.patch("tasks", tid, { orderId: oid });

      return tid;
    });

    const legacyView = await t.query(internal.orders.ops.getTask, {
      now: now + 2000 * 1000,
      role: "owner",
      taskId: legacyTaskId,
      viewerId: owner.userId,
    });
    expect(legacyView.pet.name).toBe("老团子");
    expect(legacyView.serviceDateText.length).toBeGreaterThan(0);
    expect(legacyView.fulfillment?.durationSeconds).toBe(1800);

    await t.mutation(internal.orders.ops.cancelTask, {
      now,
      ownerId: owner.userId,
      taskId: idleTask.id,
    });
    await expectAppError(
      t.query(internal.orders.ops.getTask, {
        now,
        role: "student",
        taskId: idleTask.id,
        viewerId: feedingOnlySitter.userId,
      }),
      "FORBIDDEN",
    );

    const nearLater = await t.mutation(internal.orders.ops.publishTask, {
      ...basePublishArgs(owner.userId, cat1, now),
      latitude: 39.9998,
      longitude: 116.3269,
      serviceDate: "2026-12-14",
      timeWindow: "12:00-13:00",
    });
    const nearEarlier1 = await t.mutation(internal.orders.ops.publishTask, {
      ...basePublishArgs(owner.userId, cat1, now),
      latitude: 39.9998,
      longitude: 116.3269,
      serviceDate: "2026-12-12",
      timeWindow: "15:00-16:00",
    });
    const nearEarlier2 = await t.mutation(internal.orders.ops.publishTask, {
      ...basePublishArgs(owner.userId, cat1, now),
      latitude: 39.9998,
      longitude: 116.3269,
      serviceDate: "2026-12-12",
      timeWindow: "15:00-16:00",
    });
    const fartherTask = await t.mutation(internal.orders.ops.publishTask, {
      ...basePublishArgs(owner.userId, cat1, now),
      latitude: 40.015,
      longitude: 116.335,
      serviceDate: "2026-12-12",
      timeWindow: "18:00-19:00",
    });
    const outOfRangeTask = await t.mutation(internal.orders.ops.publishTask, {
      ...basePublishArgs(owner.userId, cat1, now),
      latitude: 40.2,
      longitude: 116.5,
      serviceDate: "2026-12-12",
      timeWindow: "20:00-21:00",
    });
    const walkSkipTask = await t.mutation(internal.orders.ops.publishTask, {
      ...basePublishArgs(owner.userId, dog1, now),
      dogWeightKg: 5,
      serviceCategory: "WALKING",
      services: ["牵绳遛狗"],
      timeWindow: "20:00-21:00",
    });
    const invalidCoordTask = await t.mutation(internal.orders.ops.publishTask, {
      ...basePublishArgs(owner.userId, cat1, now),
      timeWindow: "18:00-19:00",
    });
    await t.run(async (ctx) => {
      await ctx.db.patch("tasks", invalidCoordTask.id, {
        latitude: 0,
        longitude: 0,
      });
    });

    const ownerOwnAvailable = await t.query(
      internal.orders.ops.listAvailableTasks,
      {
        now,
        studentId: feedingOnlySitter.userId,
      },
    );
    const ids = ownerOwnAvailable.map((item) => item.id);
    expect(ids).not.toContain(outOfRangeTask.id);
    expect(ids).not.toContain(walkSkipTask.id);
    expect(ids).not.toContain(invalidCoordTask.id);
    expect(ids).toEqual([
      nearEarlier2.id,
      nearEarlier1.id,
      nearLater.id,
      fartherTask.id,
    ]);

    await t.run(async (ctx) => {
      await ctx.db.patch("users", owner.userId, {
        serviceLatitude: 39.9998,
        serviceLongitude: 116.3269,
        serviceRadiusKm: 5,
      });
    });
    const ownerSelfList = await t.query(
      internal.orders.ops.listAvailableTasks,
      {
        now,
        studentId: owner.userId,
      },
    );
    expect(ownerSelfList).toHaveLength(0);

    await t.mutation(internal.orders.ops.submitBid, {
      agreementAccepted: true,
      agreementItems: SITTER_ITEMS,
      agreementVersion: AGREEMENT_VERSION,
      clientIp: "",
      now,
      priceFen: 4000,
      studentId: feedingOnlySitter.userId,
      taskId: nearLater.id,
      userAgent: "",
    });
    await t.mutation(internal.orders.ops.submitBid, {
      agreementAccepted: true,
      agreementItems: SITTER_ITEMS,
      agreementVersion: AGREEMENT_VERSION,
      clientIp: "",
      now,
      priceFen: 4000,
      studentId: feedingOnlySitter.userId,
      taskId: nearEarlier1.id,
      userAgent: "",
    });
    const studentTaskList = await t.query(
      internal.orders.ops.listStudentTasks,
      {
        now,
        studentId: feedingOnlySitter.userId,
      },
    );
    expect(studentTaskList.map((item) => item.id)).toEqual([
      nearEarlier1.id,
      nearLater.id,
    ]);
  });

  test("enforces guardrails across bid/award/reopen/cancel/fulfillment/rate/cron edge cases and default timestamps", async () => {
    vi.stubEnv("STRICT_FULFILLMENT", "false");
    const now = Date.UTC(2026, 11, 10, 2, 0, 0);
    vi.setSystemTime(now);
    const t = createTestConvex();

    const owner = await createTestUserSession(t, {
      user: { name: "华主人", ownerVerified: true },
    });
    const sitter = await createTestUserSession(t, {
      user: {
        acceptedCategories: ["FEEDING"],
        name: "金宠护",
        ownerVerified: true,
        serviceLatitude: 39.9999,
        serviceLongitude: 116.327,
        serviceRadiusKm: 5,
      },
    });
    const stranger = await createTestUserSession(t, {
      user: { name: "魏路人", ownerVerified: true },
    });
    const ghostUser = await createTestUserSession(t, {
      user: { name: "将被删除", ownerVerified: true },
    });
    const pet = await createPetDoc(t, owner.userId, "猫", "布丁");
    const dog = await createPetDoc(t, owner.userId, "狗", "来福");

    await t.run(async (ctx) => {
      await ctx.db.delete("users", ghostUser.userId);
    });

    await expectAppError(
      t.query(internal.home.ops.getOwnerHome, {
        now,
        ownerId: ghostUser.userId,
      }),
      "NOT_FOUND",
      "用户不存在",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.publishTask, {
        ...basePublishArgs(owner.userId, pet, now),
        mode: "direct",
        targetSitterId: ghostUser.userId,
      }),
      "VALIDATION_ERROR",
      "指定的宠护师不存在",
    );

    const walkTask = await t.mutation(internal.orders.ops.publishTask, {
      ...basePublishArgs(owner.userId, dog, now),
      dogWeightKg: 5,
      serviceCategory: "WALKING",
      services: ["牵绳遛狗"],
      timeWindow: "09:00-10:00",
    });

    await expectAppError(
      t.mutation(internal.orders.ops.submitBid, {
        agreementAccepted: true,
        agreementItems: SITTER_ITEMS,
        agreementVersion: AGREEMENT_VERSION,
        clientIp: "",
        now,
        priceFen: 4000,
        studentId: sitter.userId,
        taskId: walkTask.id,
        userAgent: "",
      }),
      "FORBIDDEN",
      "未开启该品类",
    );

    const fixedTask = await t.mutation(internal.orders.ops.publishTask, {
      ...basePublishArgs(owner.userId, pet, now),
      mode: "fixed",
      timeWindow: "12:00-13:00",
    });

    await expectAppError(
      t.mutation(internal.orders.ops.submitBid, {
        agreementAccepted: true,
        agreementItems: SITTER_ITEMS,
        agreementVersion: AGREEMENT_VERSION,
        clientIp: "",
        now: now + 2 * 60 * 60 * 1000,
        priceFen: 6000,
        studentId: sitter.userId,
        taskId: fixedTask.id,
        userAgent: "",
      }),
      "CONFLICT",
      "报价已截止",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.submitBid, {
        agreementAccepted: true,
        agreementItems: SITTER_ITEMS,
        agreementVersion: AGREEMENT_VERSION,
        clientIp: "",
        now,
        priceFen: 5000,
        studentId: sitter.userId,
        taskId: fixedTask.id,
        userAgent: "",
      }),
      "VALIDATION_ERROR",
      "一口价任务需按固定价格响应",
    );

    await t.run(async (ctx) => {
      await ctx.db.patch("tasks", fixedTask.id, { latitude: 0, longitude: 0 });
    });
    await expectAppError(
      t.mutation(internal.orders.ops.submitBid, {
        agreementAccepted: true,
        agreementItems: SITTER_ITEMS,
        agreementVersion: AGREEMENT_VERSION,
        clientIp: "",
        now,
        priceFen: 6000,
        studentId: sitter.userId,
        taskId: fixedTask.id,
        userAgent: "",
      }),
      "CONFLICT",
      "缺少有效服务位置",
    );
    await t.run(async (ctx) => {
      await ctx.db.patch("tasks", fixedTask.id, {
        latitude: 39.9998,
        longitude: 116.3269,
      });
    });

    const fixedBid = await t.mutation(internal.orders.ops.submitBid, {
      agreementAccepted: true,
      agreementItems: SITTER_ITEMS,
      agreementVersion: AGREEMENT_VERSION,
      clientIp: "",
      now,
      priceFen: 6000,
      studentId: sitter.userId,
      taskId: fixedTask.id,
      userAgent: "",
    });
    const fixedBidId = fixedBid.myBid?.id as Id<"bids">;

    await t.run(async (ctx) => {
      await ctx.db.patch("bids", fixedBidId, { status: "WITHDRAWN" });
    });
    await expectAppError(
      t.mutation(internal.orders.ops.submitBid, {
        agreementAccepted: true,
        agreementItems: SITTER_ITEMS,
        agreementVersion: AGREEMENT_VERSION,
        clientIp: "",
        now,
        priceFen: 6000,
        studentId: sitter.userId,
        taskId: fixedTask.id,
        userAgent: "",
      }),
      "CONFLICT",
      "请刷新后修改",
    );
    await expectAppError(
      t.mutation(internal.orders.ops.awardTask, {
        bidId: fixedBidId,
        now,
        ownerId: owner.userId,
        taskId: fixedTask.id,
      }),
      "CONFLICT",
      "报价已失效",
    );
    await t.run(async (ctx) => {
      await ctx.db.patch("bids", fixedBidId, { status: "ACTIVE" });
    });

    await expectAppError(
      t.mutation(internal.orders.ops.awardTask, {
        bidId: fixedBidId,
        now: now + 2 * 60 * 60 * 1000,
        ownerId: owner.userId,
        taskId: fixedTask.id,
      }),
      "CONFLICT",
      "报价已截止",
    );

    await t.run(async (ctx) => {
      await ctx.db.patch("users", sitter.userId, { accountStatus: "DISABLED" });
    });
    await expectAppError(
      t.mutation(internal.orders.ops.awardTask, {
        bidId: fixedBidId,
        now,
        ownerId: owner.userId,
        taskId: fixedTask.id,
      }),
      "CONFLICT",
      "实名或账号状态异常",
    );
    await t.run(async (ctx) => {
      await ctx.db.patch("users", sitter.userId, { accountStatus: "ACTIVE" });
    });

    const ownerAcceptanceId = await t.run(async (ctx) => {
      const acc = await ctx.db
        .query("agreementAcceptances")
        .withIndex("by_task_id_and_role_and_user_id", (q) =>
          q
            .eq("taskId", fixedTask.id)
            .eq("role", "OWNER")
            .eq("userId", owner.userId),
        )
        .first();

      if (acc !== null) {
        await ctx.db.patch("agreementAcceptances", acc._id, {
          agreementVersion: "outdated",
        });
      }

      return acc?._id ?? null;
    });
    await expectAppError(
      t.mutation(internal.orders.ops.awardTask, {
        bidId: fixedBidId,
        now,
        ownerId: owner.userId,
        taskId: fixedTask.id,
      }),
      "CONFLICT",
      "尚未确认当前版本的服务协议",
    );
    await t.run(async (ctx) => {
      if (ownerAcceptanceId !== null) {
        await ctx.db.patch("agreementAcceptances", ownerAcceptanceId, {
          agreementVersion: AGREEMENT_VERSION,
        });
      }
    });

    const strayActiveOrderId = await t.run(async (ctx) => {
      return await ctx.db.insert("orders", {
        amountFen: 6000,
        autoConfirmAt: null,
        baseAmountFen: 6000,
        checkInAt: null,
        community: "马连洼·朗润园附近",
        completedAt: null,
        confirmedAt: null,
        feeFen: 0,
        ownerFeeFen: 0,
        ownerId: owner.userId,
        paidAt: null,
        petId: pet,
        ratingStars: null,
        serviceCategory: "FEEDING",
        serviceDate: "2026-12-12",
        sitterFeeFen: 0,
        status: "UNPAID",
        studentFen: 6000,
        studentId: sitter.userId,
        taskId: fixedTask.id,
        timeWindow: "12:00-13:00",
      });
    });
    await expectAppError(
      t.mutation(internal.orders.ops.awardTask, {
        bidId: fixedBidId,
        now,
        ownerId: owner.userId,
        taskId: fixedTask.id,
      }),
      "CONFLICT",
      "任务已经成交",
    );
    await t.run(async (ctx) => {
      await ctx.db.delete("orders", strayActiveOrderId);
    });

    await expectAppError(
      t.mutation(internal.orders.ops.reopenTask, {
        now,
        ownerId: stranger.userId,
        taskId: fixedTask.id,
      }),
      "FORBIDDEN",
    );
    await expectAppError(
      t.mutation(internal.orders.ops.reopenTask, {
        now,
        ownerId: owner.userId,
        taskId: fixedTask.id,
      }),
      "CONFLICT",
      "仅待付款任务可重新竞价",
    );
    await expectAppError(
      t.mutation(internal.orders.ops.cancelTask, {
        now,
        ownerId: stranger.userId,
        taskId: fixedTask.id,
      }),
      "FORBIDDEN",
    );

    const awarded = await t.mutation(internal.orders.ops.awardTask, {
      bidId: fixedBidId,
      now,
      ownerId: owner.userId,
      taskId: fixedTask.id,
    });
    const orderId = awarded.orderId as Id<"orders">;

    await expectAppError(
      t.mutation(internal.orders.ops.submitBid, {
        agreementAccepted: true,
        agreementItems: SITTER_ITEMS,
        agreementVersion: AGREEMENT_VERSION,
        clientIp: "",
        now,
        priceFen: 6000,
        studentId: sitter.userId,
        taskId: fixedTask.id,
        userAgent: "",
      }),
      "CONFLICT",
      "任务已停止竞价",
    );
    await expectAppError(
      t.mutation(internal.orders.ops.awardTask, {
        bidId: fixedBidId,
        now,
        ownerId: owner.userId,
        taskId: fixedTask.id,
      }),
      "CONFLICT",
      "已停止竞价",
    );

    await t.run(async (ctx) => {
      await ctx.db.patch("orders", orderId, { paidAt: now, status: "PAID" });
    });
    await expectAppError(
      t.mutation(internal.orders.ops.reopenTask, {
        now,
        ownerId: owner.userId,
        taskId: fixedTask.id,
      }),
      "CONFLICT",
      "订单已支付",
    );
    await expectAppError(
      t.mutation(internal.orders.ops.cancelTask, {
        now,
        ownerId: owner.userId,
        taskId: fixedTask.id,
      }),
      "CONFLICT",
      "订单已支付",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.checkIn, {
        now,
        orderId,
        studentId: stranger.userId,
      }),
      "FORBIDDEN",
    );
    await expectAppError(
      t.mutation(internal.orders.ops.checkIn, {
        latitude: 999,
        longitude: 999,
        now,
        orderId,
        studentId: sitter.userId,
      }),
      "VALIDATION_ERROR",
      "签到定位坐标无效",
    );
    await expectAppError(
      t.mutation(internal.orders.ops.checkIn, {
        now,
        orderId,
        studentId: sitter.userId,
      }),
      "CONFLICT",
      "订单状态已变化",
    );

    await t.run(async (ctx) => {
      await ctx.db.patch("tasks", fixedTask.id, { status: "BOOKED" });
      await createFrozenSettlementTx(ctx, { now, orderId });
    });

    const day1Now = Date.UTC(2026, 11, 12, 4, 0, 0);

    await t.mutation(internal.orders.ops.checkIn, {
      now: day1Now,
      orderId,
      studentId: sitter.userId,
    });

    await expectAppError(
      t.mutation(internal.orders.ops.updateVisitChecklist, {
        checklistDone: ["喂食"],
        now: day1Now,
        orderId,
        studentId: stranger.userId,
      }),
      "FORBIDDEN",
    );
    await expectAppError(
      t.mutation(internal.orders.ops.completeOrder, {
        now: day1Now,
        orderId,
        photos: [],
        studentId: stranger.userId,
      }),
      "FORBIDDEN",
    );

    await t.run(async (ctx) => {
      await ctx.db.patch("tasks", fixedTask.id, { status: "BOOKED" });
    });
    await expectAppError(
      t.mutation(internal.orders.ops.completeOrder, {
        now: day1Now + 1800 * 1000,
        orderId,
        photos: [],
        studentId: sitter.userId,
      }),
      "CONFLICT",
      "订单状态已变化",
    );
    await t.run(async (ctx) => {
      await ctx.db.patch("tasks", fixedTask.id, { status: "IN_SERVICE" });
    });

    await expectAppError(
      t.mutation(internal.orders.ops.completeOrder, {
        leaveLatitude: 999,
        leaveLongitude: 999,
        now: day1Now + 1800 * 1000,
        orderId,
        photos: [],
        studentId: sitter.userId,
      }),
      "VALIDATION_ERROR",
      "离场定位坐标无效",
    );

    const tenPhotos = await Promise.all(
      Array.from(
        { length: 10 },
        async (_, idx) =>
          await createUploadForUser(t, sitter.userId, `p${String(idx)}.jpg`),
      ),
    );
    await expectAppError(
      t.mutation(internal.orders.ops.completeOrder, {
        now: day1Now + 1800 * 1000,
        orderId,
        photos: tenPhotos,
        studentId: sitter.userId,
      }),
      "VALIDATION_ERROR",
      "最多 9 张",
    );

    await t.mutation(internal.orders.ops.completeOrder, {
      now: day1Now + 1800 * 1000,
      orderId,
      photos: tenPhotos.slice(0, 2),
      studentId: sitter.userId,
    });

    await expectAppError(
      t.mutation(internal.orders.ops.confirmOrder, {
        now: day1Now + 2000 * 1000,
        orderId,
        ownerId: stranger.userId,
      }),
      "FORBIDDEN",
    );

    await t.run(async (ctx) => {
      await ctx.db.patch("tasks", fixedTask.id, { status: "IN_SERVICE" });
    });
    await expectAppError(
      t.mutation(internal.orders.ops.confirmOrder, {
        now: day1Now + 2000 * 1000,
        orderId,
        ownerId: owner.userId,
      }),
      "CONFLICT",
      "订单状态已变化",
    );
    await t.run(async (ctx) => {
      await ctx.db.patch("tasks", fixedTask.id, { status: "PENDING_CONFIRM" });
    });

    await t.mutation(internal.orders.ops.confirmOrder, {
      now: day1Now + 2000 * 1000,
      orderId,
      ownerId: owner.userId,
    });

    await expectAppError(
      t.mutation(internal.orders.ops.rateOrder, {
        now: day1Now + 2100 * 1000,
        orderId,
        reviewerId: stranger.userId,
        role: "SITTER",
        stars: 5,
      }),
      "FORBIDDEN",
    );

    await t.mutation(internal.orders.ops.rateOrder, {
      now: day1Now + 2100 * 1000,
      orderId,
      reviewerId: owner.userId,
      role: "OWNER",
      stars: 5,
    });
    await t.mutation(internal.orders.ops.rateOrder, {
      now: day1Now + 2200 * 1000,
      orderId,
      reviewerId: owner.userId,
      role: "OWNER",
      stars: 3,
    });

    const taskSecond = await t.mutation(internal.orders.ops.publishTask, {
      ...basePublishArgs(owner.userId, pet, now),
      mode: "fixed",
      timeWindow: "15:00-16:00",
    });
    const bidSecond = await t.mutation(internal.orders.ops.submitBid, {
      agreementAccepted: true,
      agreementItems: SITTER_ITEMS,
      agreementVersion: AGREEMENT_VERSION,
      clientIp: "",
      now,
      priceFen: 6000,
      studentId: sitter.userId,
      taskId: taskSecond.id,
      userAgent: "",
    });
    const awardSecond = await t.mutation(internal.orders.ops.awardTask, {
      bidId: bidSecond.myBid?.id ?? "",
      now,
      ownerId: owner.userId,
      taskId: taskSecond.id,
    });
    const order2Id = awardSecond.orderId as Id<"orders">;
    await t.run(async (ctx) => {
      await ctx.db.patch("orders", order2Id, { paidAt: now, status: "PAID" });
      await ctx.db.patch("tasks", taskSecond.id, { status: "BOOKED" });
      await createFrozenSettlementTx(ctx, { now, orderId: order2Id });
    });
    const taskSecondVisitNow = Date.UTC(2026, 11, 12, 7, 0, 0);

    await t.mutation(internal.orders.ops.checkIn, {
      now: taskSecondVisitNow,
      orderId: order2Id,
      studentId: sitter.userId,
    });
    await t.mutation(internal.orders.ops.completeOrder, {
      now: taskSecondVisitNow + 1800 * 1000,
      orderId: order2Id,
      photos: tenPhotos.slice(0, 2),
      studentId: sitter.userId,
    });
    await t.mutation(internal.orders.ops.confirmOrder, {
      now: taskSecondVisitNow + 2000 * 1000,
      orderId: order2Id,
      ownerId: owner.userId,
    });
    const ratedSecond = await t.mutation(internal.orders.ops.rateOrder, {
      now: taskSecondVisitNow + 2300 * 1000,
      orderId: order2Id,
      reviewerId: owner.userId,
      role: "OWNER",
      stars: 4,
    });
    expect(ratedSecond.winner?.rating).toBe(4.5);

    const orphanTaskId = await t.run(async (ctx) => {
      await ctx.db.delete("tasks", taskSecond.id);

      return taskSecond.id;
    });
    await expectAppError(
      t.query(internal.orders.ops.getTask, {
        now,
        role: "owner",
        taskId: orphanTaskId,
        viewerId: owner.userId,
      }),
      "NOT_FOUND",
    );
    await expectAppError(
      t.query(internal.orders.ops.getOrder, {
        now,
        orderId: order2Id,
        role: "owner",
        viewerId: owner.userId,
      }),
      "NOT_FOUND",
    );
    await expectAppError(
      t.mutation(internal.orders.ops.checkIn, {
        now,
        orderId: order2Id,
        studentId: sitter.userId,
      }),
      "NOT_FOUND",
    );
    await expectAppError(
      t.mutation(internal.orders.ops.updateVisitChecklist, {
        checklistDone: ["喂食"],
        now,
        orderId: order2Id,
        studentId: sitter.userId,
      }),
      "CONFLICT",
    );
    await expectAppError(
      t.mutation(internal.orders.ops.completeOrder, {
        now,
        orderId: order2Id,
        photos: [],
        studentId: sitter.userId,
      }),
      "NOT_FOUND",
    );
    await expectAppError(
      t.mutation(internal.orders.ops.confirmOrder, {
        now,
        orderId: order2Id,
        ownerId: owner.userId,
      }),
      "NOT_FOUND",
    );
    await expectAppError(
      t.mutation(internal.orders.ops.rateOrder, {
        now,
        orderId: order2Id,
        reviewerId: owner.userId,
        stars: 5,
      }),
      "NOT_FOUND",
    );
    await t.run(async (ctx) => {
      await ctx.db.patch("orders", order2Id, { status: "IN_SERVICE" });
    });
    await expectAppError(
      t.mutation(internal.orders.ops.updateVisitChecklist, {
        checklistDone: ["喂食"],
        now,
        orderId: order2Id,
        studentId: sitter.userId,
      }),
      "NOT_FOUND",
    );
    await t.run(async (ctx) => {
      await ctx.db.delete("orders", order2Id);
    });
    await expectAppError(
      t.query(internal.orders.ops.getOrder, {
        now,
        orderId: order2Id,
        role: "owner",
        viewerId: owner.userId,
      }),
      "NOT_FOUND",
    );

    const staleAutoConfirm = await t.run(async (ctx) => {
      await ctx.db.patch("orders", orderId, { autoConfirmAt: now - 1000 });
      const nullOrderTaskId = await ctx.db.insert("tasks", {
        addressMasked: "马连洼·朗润园附近",
        bidDeadlineAt: now - 5000,
        budgetFen: 5000,
        community: "马连洼·朗润园附近",
        dogWeightKg: null,
        latitude: 39.9998,
        longitude: 116.3269,
        mode: "bid",
        note: "",
        orderId: null,
        ownerId: owner.userId,
        payDeadlineAt: now - 1000,
        petId: pet,
        petSnapshot: "布丁",
        priceFen: 5000,
        serviceCategory: "FEEDING",
        serviceDate: "2026-12-12",
        startAt: Date.UTC(2026, 11, 12, 4, 0, 0),
        status: "PENDING_PAYMENT",
        timeWindow: "12:00-13:00",
        visitDays: 1,
        walkDurationMin: null,
      });
      const paidPayTaskId = await ctx.db.insert("tasks", {
        addressMasked: "马连洼·朗润园附近",
        bidDeadlineAt: now - 5000,
        budgetFen: 5000,
        community: "马连洼·朗润园附近",
        dogWeightKg: null,
        latitude: 39.9998,
        longitude: 116.3269,
        mode: "bid",
        note: "",
        orderId,
        ownerId: owner.userId,
        payDeadlineAt: now - 500,
        petId: pet,
        petSnapshot: "布丁",
        priceFen: 5000,
        serviceCategory: "FEEDING",
        serviceDate: "2026-12-12",
        startAt: Date.UTC(2026, 11, 12, 4, 0, 0),
        status: "PENDING_PAYMENT",
        timeWindow: "12:00-13:00",
        visitDays: 1,
        walkDurationMin: null,
      });

      return { nullOrderTaskId, paidPayTaskId };
    });

    vi.setSystemTime(now);
    const staleAutoResult = await t.mutation(
      internal.orders.ops.autoConfirmOrders,
      {},
    );
    expect(staleAutoResult.skipped).toBe(1);

    const skippedPending = await t.run(async (ctx) => {
      const entries = await listExpiredPendingPaymentsForReconcileQuery(ctx, {
        limit: 0,
        now,
      });

      return entries.map((entry) => entry.candidate);
    });
    expect(skippedPending).toHaveLength(0);

    const nonUnpaidExpire = await t.mutation(
      internal.payments.ops.expirePendingPayment,
      { now, orderId },
    );
    expect(nonUnpaidExpire).toBe(false);

    await t.run(async (ctx) => {
      await ctx.db.patch("tasks", staleAutoConfirm.paidPayTaskId, {
        status: "COMPLETED",
      });
    });

    const defaultNowExpireBidding = await t.mutation(
      internal.orders.ops.expireBiddingTasks,
      {},
    );
    expect(defaultNowExpireBidding.hasMore).toBe(false);

    const defaultNowAutoConfirm = await t.mutation(
      internal.orders.ops.autoConfirmOrders,
      {},
    );
    expect(defaultNowAutoConfirm.hasMore).toBe(false);
  });

  test("handles poison-pill autoConfirm, stuck overdue pending payments, and expired student verification fields", async () => {
    vi.stubEnv("STRICT_FULFILLMENT", "false");
    const now = Date.UTC(2026, 11, 10, 2, 0, 0);
    vi.setSystemTime(now);
    const t = createTestConvex();

    const owner = await createTestUserSession(t, {
      user: { name: "唐主人", ownerVerified: true },
    });
    const expiredBadgeSitter = await createTestUserSession(t, {
      user: {
        name: "过期学籍未同步宠护",
        ownerVerified: true,
        school: "中国农业大学",
        serviceLatitude: 39.9999,
        serviceLongitude: 116.327,
        serviceRadiusKm: 5,
        studentStatus: "VERIFIED",
        studentVerified: true,
        verificationExpiresAt: now - 1000,
      },
    });
    const pet = await createPetDoc(t, owner.userId, "猫", "芋圆");

    const expiredProfileHome = await t.query(internal.home.ops.getOwnerHome, {
      now,
      ownerId: expiredBadgeSitter.userId,
    });
    expect(expiredProfileHome.profile.studentStatus).toBe("EXPIRED");
    expect(expiredProfileHome.profile.studentVerified).toBe(false);
    expect(expiredProfileHome.profile.badges).not.toContain("COLLEGE_VERIFIED");

    const taskPoison = await t.mutation(internal.orders.ops.publishTask, {
      ...basePublishArgs(owner.userId, pet, now),
      timeWindow: "09:00-10:00",
    });
    const taskHealthy = await t.mutation(internal.orders.ops.publishTask, {
      ...basePublishArgs(owner.userId, pet, now),
      timeWindow: "12:00-13:00",
    });

    const bidPoison = await t.mutation(internal.orders.ops.submitBid, {
      agreementAccepted: true,
      agreementItems: SITTER_ITEMS,
      agreementVersion: AGREEMENT_VERSION,
      clientIp: "",
      now,
      priceFen: 4500,
      studentId: expiredBadgeSitter.userId,
      taskId: taskPoison.id,
      userAgent: "",
    });
    const bidHealthy = await t.mutation(internal.orders.ops.submitBid, {
      agreementAccepted: true,
      agreementItems: SITTER_ITEMS,
      agreementVersion: AGREEMENT_VERSION,
      clientIp: "",
      now,
      priceFen: 4500,
      studentId: expiredBadgeSitter.userId,
      taskId: taskHealthy.id,
      userAgent: "",
    });

    const ownerViewExpiredSitter = await t.query(internal.orders.ops.getTask, {
      now,
      role: "owner",
      taskId: taskPoison.id,
      viewerId: owner.userId,
    });
    expect(ownerViewExpiredSitter.bids?.[0]?.student).toMatchObject({
      verification: "实名核验（高校徽章已过期）",
      verificationStatus: "EXPIRED",
      verified: false,
    });

    const awardPoison = await t.mutation(internal.orders.ops.awardTask, {
      bidId: bidPoison.myBid?.id ?? "",
      now,
      ownerId: owner.userId,
      taskId: taskPoison.id,
    });
    const awardHealthy = await t.mutation(internal.orders.ops.awardTask, {
      bidId: bidHealthy.myBid?.id ?? "",
      now,
      ownerId: owner.userId,
      taskId: taskHealthy.id,
    });
    const poisonOrderId = awardPoison.orderId as Id<"orders">;
    const healthyOrderId = awardHealthy.orderId as Id<"orders">;

    await t.run(async (ctx) => {
      for (const ordId of [poisonOrderId, healthyOrderId]) {
        const ord = await ctx.db.get("orders", ordId);

        if (ord !== null) {
          await ctx.db.patch("orders", ordId, { paidAt: now, status: "PAID" });
          await ctx.db.patch("tasks", ord.taskId, { status: "BOOKED" });
          await createFrozenSettlementTx(ctx, { now, orderId: ordId });
        }
      }
    });

    const p1 = await createUploadForUser(
      t,
      expiredBadgeSitter.userId,
      "pp1.jpg",
    );
    const p2 = await createUploadForUser(
      t,
      expiredBadgeSitter.userId,
      "pp2.jpg",
    );

    const serviceNow = Date.UTC(2026, 11, 12, 4, 0, 0);

    await t.mutation(internal.orders.ops.checkIn, {
      now: serviceNow,
      orderId: poisonOrderId,
      studentId: expiredBadgeSitter.userId,
    });
    await t.mutation(internal.orders.ops.completeOrder, {
      now: serviceNow + 1000,
      orderId: poisonOrderId,
      photos: [p1, p2],
      studentId: expiredBadgeSitter.userId,
    });

    await t.mutation(internal.orders.ops.checkIn, {
      now: serviceNow,
      orderId: healthyOrderId,
      studentId: expiredBadgeSitter.userId,
    });
    await t.mutation(internal.orders.ops.completeOrder, {
      now: serviceNow + 2000,
      orderId: healthyOrderId,
      photos: [p1, p2],
      studentId: expiredBadgeSitter.userId,
    });

    await t.run(async (ctx) => {
      await ctx.db.patch("tasks", taskPoison.id, { status: "BOOKED" });
    });

    const afterAutoConfirm = serviceNow + 25 * 60 * 60 * 1000;
    vi.setSystemTime(afterAutoConfirm);
    const autoResult = await t.mutation(internal.orders.ops.autoConfirmOrders, {
      batchSize: 10,
    });
    expect(autoResult).toEqual({ confirmed: 1, hasMore: false, skipped: 1 });

    const afterAuto = await t.run(async (ctx) => {
      const poisonOrd = await ctx.db.get("orders", poisonOrderId);
      const healthyOrd = await ctx.db.get("orders", healthyOrderId);

      return { healthyOrd, poisonOrd };
    });
    expect(afterAuto.poisonOrd?.status).toBe("PENDING_CONFIRM");
    expect(afterAuto.poisonOrd?.autoConfirmAt).toBeNull();
    expect(afterAuto.healthyOrd?.status).toBe("COMPLETED");
    expect(afterAuto.healthyOrd?.autoConfirmAt).toBeNull();

    const stuckPaidTask = await t.mutation(internal.orders.ops.publishTask, {
      ...basePublishArgs(owner.userId, pet, afterAutoConfirm),
      serviceDate: "2026-12-15",
      timeWindow: "15:00-16:00",
    });
    const stuckDeletedOrderTask = await t.mutation(
      internal.orders.ops.publishTask,
      {
        ...basePublishArgs(owner.userId, pet, afterAutoConfirm),
        serviceDate: "2026-12-15",
        timeWindow: "18:00-19:00",
      },
    );
    const validOverdueTask = await t.mutation(internal.orders.ops.publishTask, {
      ...basePublishArgs(owner.userId, pet, afterAutoConfirm),
      serviceDate: "2026-12-15",
      timeWindow: "20:00-21:00",
    });

    const stuckBid1 = await t.mutation(internal.orders.ops.submitBid, {
      agreementAccepted: true,
      agreementItems: SITTER_ITEMS,
      agreementVersion: AGREEMENT_VERSION,
      clientIp: "",
      now: afterAutoConfirm,
      priceFen: 4500,
      studentId: expiredBadgeSitter.userId,
      taskId: stuckPaidTask.id,
      userAgent: "",
    });
    const stuckBid2 = await t.mutation(internal.orders.ops.submitBid, {
      agreementAccepted: true,
      agreementItems: SITTER_ITEMS,
      agreementVersion: AGREEMENT_VERSION,
      clientIp: "",
      now: afterAutoConfirm,
      priceFen: 4500,
      studentId: expiredBadgeSitter.userId,
      taskId: stuckDeletedOrderTask.id,
      userAgent: "",
    });
    const validOverdueBid = await t.mutation(internal.orders.ops.submitBid, {
      agreementAccepted: true,
      agreementItems: SITTER_ITEMS,
      agreementVersion: AGREEMENT_VERSION,
      clientIp: "",
      now: afterAutoConfirm,
      priceFen: 4500,
      studentId: expiredBadgeSitter.userId,
      taskId: validOverdueTask.id,
      userAgent: "",
    });

    const awardStuck1 = await t.mutation(internal.orders.ops.awardTask, {
      bidId: stuckBid1.myBid?.id ?? "",
      now: afterAutoConfirm,
      ownerId: owner.userId,
      taskId: stuckPaidTask.id,
    });
    const awardStuck2 = await t.mutation(internal.orders.ops.awardTask, {
      bidId: stuckBid2.myBid?.id ?? "",
      now: afterAutoConfirm + 1000,
      ownerId: owner.userId,
      taskId: stuckDeletedOrderTask.id,
    });
    await t.mutation(internal.orders.ops.awardTask, {
      bidId: validOverdueBid.myBid?.id ?? "",
      now: afterAutoConfirm + 2000,
      ownerId: owner.userId,
      taskId: validOverdueTask.id,
    });

    await t.run(async (ctx) => {
      await ctx.db.patch("orders", awardStuck1.orderId as Id<"orders">, {
        status: "PAID",
      });
      await ctx.db.delete("orders", awardStuck2.orderId as Id<"orders">);
    });

    const dueNow = afterAutoConfirm + 15 * 60 * 1000;
    vi.setSystemTime(dueNow);
    const expiredCandidates = await t.run(async (ctx) => {
      const entries = await listExpiredPendingPaymentsForReconcileQuery(ctx, {
        limit: 10,
        now: dueNow,
      });

      return entries.map((entry) => entry.candidate);
    });

    expect(expiredCandidates.map((item) => item.taskId)).toEqual([
      validOverdueTask.id,
    ]);

    const firstCandidate = expiredCandidates[0];
    expect(firstCandidate).toBeDefined();

    if (firstCandidate !== undefined) {
      const expiredOk = await t.mutation(
        internal.payments.ops.expirePendingPayment,
        {
          now: dueNow,
          orderId: firstCandidate.orderId,
        },
      );
      expect(expiredOk).toBe(true);
    }

    const postOverdue = await t.run(async (ctx) => {
      const t1 = await ctx.db.get("tasks", stuckPaidTask.id);
      const t2 = await ctx.db.get("tasks", stuckDeletedOrderTask.id);
      const t3 = await ctx.db.get("tasks", validOverdueTask.id);

      return { t1, t2, t3 };
    });
    expect(postOverdue.t1?.status).toBe("PENDING_PAYMENT");
    expect(postOverdue.t2?.status).toBe("PENDING_PAYMENT");
    expect(postOverdue.t3?.status).toBe("BIDDING");
  });

  test("queries available tasks by geohash without multi-city starvation and supports legacy and geohash4 lookups", async () => {
    const now = Date.UTC(2026, 11, 10, 2, 0, 0);
    vi.setSystemTime(now);
    const t = createTestConvex();

    const shanghaiOwner = await createTestUserSession(t, {
      user: { name: "上海宠主", ownerVerified: true },
    });
    const beijingOwner = await createTestUserSession(t, {
      user: { name: "北京宠主", ownerVerified: true },
    });
    const beijingSitter = await createTestUserSession(t, {
      user: {
        name: "北京宠护师",
        ownerVerified: true,
        serviceLatitude: 39.9999,
        serviceLongitude: 116.327,
        serviceRadiusKm: 5,
      },
    });
    const pet = await createPetDoc(t, beijingOwner.userId, "猫", "豆沙");

    await t.run(async (ctx) => {
      for (let i = 0; i < 210; i += 1) {
        await ctx.db.insert("tasks", {
          addressMasked: "上海浦东***",
          bidDeadlineAt: now + 3_600_000 + i,
          budgetFen: 5000,
          community: "马连洼·朗润园附近",
          dogWeightKg: null,
          geohash4: "wtw3",
          geohash5: "wtw3s",
          latitude: 31.2304,
          longitude: 121.4737,
          mode: "bid",
          note: "上海任务",
          orderId: null,
          ownerId: shanghaiOwner.userId,
          petId: null,
          petSnapshot: "上海猫",
          priceFen: 0,
          serviceCategory: "FEEDING",
          serviceDate: "2026-12-12",
          startAt: now + 24 * 60 * 60 * 1000,
          status: "BIDDING",
          timeWindow: "09:00-10:00",
          visitDays: 1,
          walkDurationMin: null,
        });
      }

      await ctx.db.insert("tasks", {
        addressMasked: "北京旧任务***",
        bidDeadlineAt: now + 7_200_000,
        budgetFen: 5000,
        community: "马连洼·朗润园附近",
        dogWeightKg: null,
        latitude: 39.9998,
        longitude: 116.3269,
        mode: "bid",
        note: "无geohash旧任务",
        orderId: null,
        ownerId: beijingOwner.userId,
        petId: pet,
        petSnapshot: "旧豆沙",
        priceFen: 0,
        serviceCategory: "FEEDING",
        serviceDate: "2026-12-12",
        startAt: now + 24 * 60 * 60 * 1000,
        status: "BIDDING",
        timeWindow: "12:00-13:00",
        visitDays: 1,
        walkDurationMin: null,
      });
    });

    const localTask = await t.mutation(internal.orders.ops.publishTask, {
      ...basePublishArgs(beijingOwner.userId, pet, now),
      latitude: 39.9998,
      longitude: 116.3269,
    });

    const storedLocalTask = await t.run(async (ctx) => {
      return await ctx.db.get("tasks", localTask.id);
    });
    expect(storedLocalTask?.geohash4).toHaveLength(4);
    expect(storedLocalTask?.geohash5).toHaveLength(5);

    const available = await t.query(internal.orders.ops.listAvailableTasks, {
      now,
      studentId: beijingSitter.userId,
    });
    const availableIds = available.map((item) => item.id);
    expect(availableIds).toContain(localTask.id);
    expect(available).toHaveLength(2);

    const wideCandidates = await t.run(async (ctx) => {
      return await queryAvailableTaskCandidates(ctx, {
        lat: 39.9999,
        lng: 116.327,
        now,
        radiusKm: 10,
      });
    });
    expect(wideCandidates.map((item) => item._id)).toContain(localTask.id);
    expect(wideCandidates).toHaveLength(2);
  });

  test("enforces sequential multi-day visit check-in, checklist, and per-day completion lifecycle", async () => {
    const now = Date.UTC(2026, 11, 10, 2, 0, 0);
    vi.setSystemTime(now);
    vi.stubEnv("STRICT_FULFILLMENT", "false");

    const t = createTestConvex();
    const owner = await createTestUserSession(t, {
      now,
      user: { name: "多日宠主", ownerVerified: true },
    });
    const sitter = await createTestUserSession(t, {
      now,
      user: {
        acceptedCategories: ["FEEDING"],
        name: "多日宠护师",
        ownerVerified: true,
        serviceLatitude: 39.9999,
        serviceLongitude: 116.327,
        serviceRadiusKm: 5,
        studentStatus: "VERIFIED",
        studentVerified: true,
      },
    });
    const petId = await createPetDoc(t, owner.userId, "猫", "年糕");
    const task = await t.mutation(internal.orders.ops.publishTask, {
      ...basePublishArgs(owner.userId, petId, now),
      mode: "fixed",
      visitDays: 3,
    });
    const bidded = await t.mutation(internal.orders.ops.submitBid, {
      agreementAccepted: true,
      agreementItems: SITTER_ITEMS,
      agreementVersion: AGREEMENT_VERSION,
      clientIp: "127.0.0.1",
      now: now + 1000,
      priceFen: task.budgetFen,
      studentId: sitter.userId,
      taskId: task.id,
      userAgent: "test-agent",
    });
    const awarded = await t.mutation(internal.orders.ops.awardTask, {
      bidId: bidded.myBid?.id ?? "",
      now: now + 1500,
      ownerId: owner.userId,
      taskId: task.id,
    });
    const orderId = awarded.orderId as Id<"orders">;

    await t.run(async (ctx) => {
      await ctx.db.patch("orders", orderId, {
        paidAt: now + 2000,
        status: "PAID",
      });
      await ctx.db.patch("tasks", task.id, { status: "BOOKED" });
    });

    const p1 = await createUploadForUser(t, sitter.userId, "day-p1.jpg");
    const p2 = await createUploadForUser(t, sitter.userId, "day-p2.jpg");

    await expectAppError(
      t.mutation(internal.orders.ops.checkIn, {
        dayIndex: 9,
        now: now + 3000,
        orderId,
        studentId: sitter.userId,
      }),
      "VALIDATION_ERROR",
      "服务天数序号无效",
    );
    await expectAppError(
      t.mutation(internal.orders.ops.checkIn, {
        dayIndex: 2,
        now: now + 3000,
        orderId,
        studentId: sitter.userId,
      }),
      "CONFLICT",
      "请按顺序先完成第 1 天上门签到",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.checkIn, {
        now: now + 4000,
        orderId,
        studentId: sitter.userId,
      }),
      "CONFLICT",
      "尚未到达第 1 天（2026-12-12）预约服务签到时间",
    );

    const day1Now = Date.UTC(2026, 11, 12, 1, 0, 0);
    const day2Now = Date.UTC(2026, 11, 13, 1, 0, 0);
    const day3Now = Date.UTC(2026, 11, 14, 1, 0, 0);

    const day1CheckIn = await t.mutation(internal.orders.ops.checkIn, {
      now: day1Now,
      orderId,
      studentId: sitter.userId,
    });

    expect(day1CheckIn.status).toBe("IN_SERVICE");
    expect(day1CheckIn.visits?.map((v) => v.status)).toEqual([
      "IN_SERVICE",
      "PENDING",
      "PENDING",
    ]);

    const day1CheckInIdempotent = await t.mutation(
      internal.orders.ops.checkIn,
      {
        dayIndex: 1,
        now: day1Now + 500,
        orderId,
        studentId: sitter.userId,
      },
    );

    expect(day1CheckInIdempotent.visits?.[0]?.status).toBe("IN_SERVICE");

    await expectAppError(
      t.mutation(internal.orders.ops.updateVisitChecklist, {
        checklistDone: ["喂食"],
        dayIndex: 2,
        now: day1Now + 1000,
        orderId,
        studentId: sitter.userId,
      }),
      "CONFLICT",
      "请先完成第 2 天到门签到",
    );

    const day1Done = await t.mutation(internal.orders.ops.completeOrder, {
      checklistDone: ["喂食", "换水"],
      now: day1Now + 20_000,
      orderId,
      photos: [p1, p2],
      studentId: sitter.userId,
    });

    expect(day1Done.status).toBe("IN_SERVICE");
    expect(day1Done.visits?.map((v) => v.status)).toEqual([
      "COMPLETED",
      "PENDING",
      "PENDING",
    ]);

    const day1DoneIdempotent = await t.mutation(
      internal.orders.ops.completeOrder,
      {
        dayIndex: 1,
        now: day1Now + 21_000,
        orderId,
        photos: [p1, p2],
        studentId: sitter.userId,
      },
    );

    expect(day1DoneIdempotent.status).toBe("IN_SERVICE");

    await expectAppError(
      t.mutation(internal.orders.ops.checkIn, {
        dayIndex: 1,
        now: day1Now + 22_000,
        orderId,
        studentId: sitter.userId,
      }),
      "CONFLICT",
      "第 1 天服务已完成",
    );
    await expectAppError(
      t.mutation(internal.orders.ops.checkIn, {
        dayIndex: 3,
        now: day1Now + 22_000,
        orderId,
        studentId: sitter.userId,
      }),
      "CONFLICT",
      "请按顺序先完成第 2 天上门签到",
    );
    await expectAppError(
      t.mutation(internal.orders.ops.updateVisitChecklist, {
        checklistDone: ["喂食"],
        dayIndex: 1,
        now: day1Now + 22_000,
        orderId,
        studentId: sitter.userId,
      }),
      "CONFLICT",
      "当日服务已完成",
    );

    await expectAppError(
      t.mutation(internal.orders.ops.checkIn, {
        now: day1Now + 30_000,
        orderId,
        studentId: sitter.userId,
      }),
      "CONFLICT",
      "尚未到达第 2 天（2026-12-13）预约服务签到时间",
    );

    const day2CheckIn = await t.mutation(internal.orders.ops.checkIn, {
      now: day2Now,
      orderId,
      studentId: sitter.userId,
    });

    expect(day2CheckIn.visits?.map((v) => v.status)).toEqual([
      "COMPLETED",
      "IN_SERVICE",
      "PENDING",
    ]);

    const day2Done = await t.mutation(internal.orders.ops.completeOrder, {
      now: day2Now + 20_000,
      orderId,
      photos: [p1, p2],
      studentId: sitter.userId,
    });

    expect(day2Done.status).toBe("IN_SERVICE");
    expect(day2Done.visits?.map((v) => v.status)).toEqual([
      "COMPLETED",
      "COMPLETED",
      "PENDING",
    ]);

    await t.mutation(internal.orders.ops.checkIn, {
      dayIndex: 3,
      now: day3Now,
      orderId,
      studentId: sitter.userId,
    });

    const day3Done = await t.mutation(internal.orders.ops.completeOrder, {
      dayIndex: 3,
      now: day3Now + 20_000,
      orderId,
      photos: [p1, p2],
      studentId: sitter.userId,
    });

    expect(day3Done.status).toBe("PENDING_CONFIRM");
    expect(day3Done.visits?.map((v) => v.status)).toEqual([
      "COMPLETED",
      "COMPLETED",
      "COMPLETED",
    ]);
  });

  test("surfaces direct-booking invitations to target sitter and locks directly into PENDING_PAYMENT on acceptance or cancels on decline", async () => {
    const now = Date.UTC(2026, 11, 10, 2, 0, 0);
    vi.setSystemTime(now);
    const t = createTestConvex();
    const owner = await createTestUserSession(t, {
      user: { name: "直约宠主", ownerVerified: true },
    });
    const targetSitter = await createTestUserSession(t, {
      user: {
        acceptedCategories: ["FEEDING", "WALKING"],
        name: "指定宠护师",
        ownerVerified: true,
        serviceLatitude: 40.25,
        serviceLongitude: 116.55,
        serviceRadiusKm: 5,
      },
    });
    const otherSitter = await createTestUserSession(t, {
      user: {
        acceptedCategories: ["FEEDING", "WALKING"],
        name: "其他宠护师",
        ownerVerified: true,
        serviceLatitude: 39.9998,
        serviceLongitude: 116.3269,
        serviceRadiusKm: 20,
      },
    });
    const pet = await createPetDoc(t, owner.userId, "猫", "奶糖");

    const directTask = await t.mutation(internal.orders.ops.publishTask, {
      ...basePublishArgs(owner.userId, pet, now),
      mode: "direct",
      targetSitterId: targetSitter.userId,
    });

    expect(directTask.mode).toBe("direct");
    expect(directTask.status).toBe("BIDDING");
    expect(directTask.targetSitter?.id).toBe(targetSitter.userId);
    expect(directTask.targetSitter?.name).toBe("指定宠护师");
    expect(directTask.pricing?.baseAmountFen).toBe(6000);

    await expectAppError(
      t.query(internal.orders.ops.getTask, {
        now,
        role: "student",
        taskId: directTask.id,
        viewerId: otherSitter.userId,
      }),
      "FORBIDDEN",
      "仅被指定宠护师可查看",
    );

    const otherHall = await t.query(internal.orders.ops.listAvailableTasks, {
      now,
      studentId: otherSitter.userId,
    });
    expect(otherHall).toHaveLength(0);

    const targetHall = await t.query(internal.orders.ops.listAvailableTasks, {
      now,
      studentId: targetSitter.userId,
    });
    expect(targetHall.map((item) => item.id)).toEqual([directTask.id]);

    const targetTaskTab = await t.query(internal.orders.ops.listStudentTasks, {
      now,
      studentId: targetSitter.userId,
    });
    expect(targetTaskTab.map((item) => item.id)).toEqual([directTask.id]);

    const targetDetail = await t.query(internal.orders.ops.getTask, {
      now,
      role: "student",
      taskId: directTask.id,
      viewerId: targetSitter.userId,
    });
    expect(targetDetail.id).toBe(directTask.id);

    await expectAppError(
      t.mutation(internal.orders.ops.submitBid, {
        agreementAccepted: true,
        agreementItems: SITTER_ITEMS,
        agreementVersion: AGREEMENT_VERSION,
        clientIp: "127.0.0.1",
        now: now + 1000,
        priceFen: 5000,
        studentId: targetSitter.userId,
        taskId: directTask.id,
        userAgent: "TestAgent",
      }),
      "VALIDATION_ERROR",
      "按约定服务费确认接单",
    );

    const accepted = await t.mutation(internal.orders.ops.submitBid, {
      agreementAccepted: true,
      agreementItems: SITTER_ITEMS,
      agreementVersion: AGREEMENT_VERSION,
      clientIp: "127.0.0.1",
      message: "已收到，准时上门",
      now: now + 2000,
      priceFen: 6000,
      studentId: targetSitter.userId,
      taskId: directTask.id,
      userAgent: "TestAgent",
    });

    expect(accepted.status).toBe("PENDING_PAYMENT");
    expect(accepted.orderId).toBeTruthy();
    expect(accepted.myBid?.status).toBe("WON");
    expect(accepted.order?.status).toBe("UNPAID");

    const ownerAfterAccept = await t.query(internal.orders.ops.getTask, {
      now: now + 3000,
      role: "owner",
      taskId: directTask.id,
      viewerId: owner.userId,
    });
    expect(ownerAfterAccept.status).toBe("PENDING_PAYMENT");
    expect(ownerAfterAccept.winner?.id).toBe(targetSitter.userId);

    const reopened = await t.mutation(internal.orders.ops.reopenTask, {
      now: now + 4000,
      ownerId: owner.userId,
      taskId: directTask.id,
    });
    expect(reopened.task.status).toBe("BIDDING");
    expect(reopened.task.mode).toBe("fixed");
    expect(reopened.task.targetSitterId).toBeUndefined();

    const declineCandidate = await t.mutation(internal.orders.ops.publishTask, {
      ...basePublishArgs(owner.userId, pet, now + 5000),
      mode: "direct",
      targetSitterId: targetSitter.userId,
      timeWindow: "12:00-13:00",
    });

    await expectAppError(
      t.mutation(internal.orders.ops.declineDirectTask, {
        now: now + 6000,
        studentId: otherSitter.userId,
        taskId: declineCandidate.id,
      }),
      "FORBIDDEN",
      "无权操作",
    );

    const declined = await t.mutation(internal.orders.ops.declineDirectTask, {
      now: now + 7000,
      studentId: targetSitter.userId,
      taskId: declineCandidate.id,
    });
    expect(declined.status).toBe("CANCELLED");
  });

  test("enforces Wave 3 orders privacy, state guards, validation caps, message rate limits, and DISABLED user checks", async () => {
    vi.stubEnv("STRICT_FULFILLMENT", "false");
    const now = Date.UTC(2026, 11, 10, 2, 0, 0);

    vi.useFakeTimers();

    try {
      vi.setSystemTime(now);
      const t = createTestConvex();

      const owner = await createTestUserSession(t, {
        now,
        user: { name: "Wave3宠主", ownerVerified: true },
      });
      const sitter = await createTestUserSession(t, {
        now,
        user: {
          acceptedCategories: ["FEEDING", "WALKING"],
          maxDogWeightKg: 10,
          name: "Wave3宠护师",
          ownerVerified: true,
          serviceLatitude: 39.9999,
          serviceLongitude: 116.327,
          serviceRadiusKm: 5,
        },
      });
      const disabledSitter = await createTestUserSession(t, {
        now,
        user: {
          acceptedCategories: ["FEEDING", "WALKING"],
          accountStatus: "DISABLED",
          maxDogWeightKg: 15,
          name: "停用宠护师",
          ownerVerified: true,
          serviceLatitude: 39.9999,
          serviceLongitude: 116.327,
          serviceRadiusKm: 5,
        },
      });
      const dogId = await createPetDoc(t, owner.userId, "狗", "豆豆");
      const catId = await createPetDoc(t, owner.userId, "猫", "年糕");

      for (const badWeight of [
        undefined,
        0,
        -2,
        Number.NaN,
        Number.POSITIVE_INFINITY,
      ]) {
        await expectAppError(
          t.mutation(internal.orders.ops.publishTask, {
            ...basePublishArgs(owner.userId, dogId, now),
            ...(badWeight !== undefined ? { dogWeightKg: badWeight } : {}),
            serviceCategory: "WALKING",
            services: ["牵绳遛狗"],
          }),
          "VALIDATION_ERROR",
          "狗狗体重",
        );
      }

      await expectAppError(
        t.mutation(internal.orders.ops.publishTask, {
          ...basePublishArgs(owner.userId, catId, now),
          serviceDateText: "甲".repeat(41),
        }),
        "VALIDATION_ERROR",
        "40 字",
      );

      await expectAppError(
        t.mutation(internal.orders.ops.publishTask, {
          ...basePublishArgs(owner.userId, dogId, now),
          dogWeightKg: 8,
          mode: "direct",
          serviceCategory: "WALKING",
          services: ["牵绳遛狗"],
          targetSitterId: disabledSitter.userId,
        }),
        "CONFLICT",
        "账号状态异常",
      );

      await expectAppError(
        t.mutation(internal.orders.ops.publishTask, {
          ...basePublishArgs(owner.userId, dogId, now),
          dogWeightKg: 12,
          mode: "direct",
          serviceCategory: "WALKING",
          services: ["牵绳遛狗"],
          targetSitterId: sitter.userId,
        }),
        "CONFLICT",
        "可接上限",
      );

      const dedupTask = await t.mutation(internal.orders.ops.publishTask, {
        ...basePublishArgs(owner.userId, catId, now),
        clientIp: "10.0.0.1",
        services: ["喂食", "喂食", "换水", "换水"],
        userAgent: "OwnerUA/2.0",
      });

      expect(dedupTask.services).toEqual(["喂食", "换水"]);
      expect(dedupTask.checklist).toEqual(["喂食", "换水"]);

      const directTaskForDisabledOwner = await t.mutation(
        internal.orders.ops.publishTask,
        {
          ...basePublishArgs(owner.userId, dogId, now),
          dogWeightKg: 8,
          mode: "direct",
          serviceCategory: "WALKING",
          services: ["牵绳遛狗"],
          targetSitterId: sitter.userId,
          timeWindow: "12:00-13:00",
        },
      );

      await t.run(async (ctx) => {
        await ctx.db.patch("users", owner.userId, {
          accountStatus: "DISABLED",
        });
      });

      await expectAppError(
        t.mutation(internal.orders.ops.publishTask, {
          ...basePublishArgs(owner.userId, catId, now),
        }),
        "FORBIDDEN",
        "停用",
      );
      await expectAppError(
        t.mutation(internal.orders.ops.cancelTask, {
          now,
          ownerId: owner.userId,
          taskId: dedupTask.id,
        }),
        "FORBIDDEN",
        "停用",
      );
      await expectAppError(
        t.mutation(internal.orders.ops.submitBid, {
          agreementAccepted: true,
          agreementItems: SITTER_ITEMS,
          agreementVersion: AGREEMENT_VERSION,
          clientIp: "10.0.0.2",
          now: now + 1000,
          priceFen: 6000,
          studentId: sitter.userId,
          taskId: directTaskForDisabledOwner.id,
          userAgent: "SitterUA/2.0",
        }),
        "CONFLICT",
        "该宠主账号状态异常",
      );
      await expectAppError(
        t.run(async (ctx) => {
          await upsertAgreementAcceptanceTx(ctx, {
            accepted: OWNER_ITEMS,
            bidId: null,
            clientIp: "10.0.0.1",
            now,
            role: "OWNER",
            taskId: dedupTask.id,
            userAgent: "OwnerUA/2.0",
            userId: owner.userId,
            version: AGREEMENT_VERSION,
          });
        }),
        "FORBIDDEN",
        "停用",
      );

      await t.run(async (ctx) => {
        await ctx.db.patch("users", owner.userId, { accountStatus: "ACTIVE" });
      });

      await expectAppError(
        t.mutation(internal.orders.ops.submitBid, {
          agreementAccepted: true,
          agreementItems: SITTER_ITEMS,
          agreementVersion: AGREEMENT_VERSION,
          clientIp: "10.0.0.9",
          now: now + 1000,
          priceFen: 5000,
          studentId: disabledSitter.userId,
          taskId: dedupTask.id,
          userAgent: "DisabledUA",
        }),
        "FORBIDDEN",
        "停用",
      );
      await expectAppError(
        t.mutation(internal.orders.ops.declineDirectTask, {
          now: now + 1000,
          studentId: disabledSitter.userId,
          taskId: directTaskForDisabledOwner.id,
        }),
        "FORBIDDEN",
        "停用",
      );

      const bidView = await t.mutation(internal.orders.ops.submitBid, {
        agreementAccepted: true,
        agreementItems: SITTER_ITEMS,
        agreementVersion: AGREEMENT_VERSION,
        clientIp: "10.0.0.2",
        now: now + 1000,
        priceFen: 5000,
        studentId: sitter.userId,
        taskId: dedupTask.id,
        userAgent: "SitterUA/2.0",
      });
      const bidId = bidView.myBid?.id ?? "";

      await t.run(async (ctx) => {
        await ctx.db.patch("users", owner.userId, {
          accountStatus: "DISABLED",
        });
      });
      await expectAppError(
        t.mutation(internal.orders.ops.awardTask, {
          bidId,
          now: now + 2000,
          ownerId: owner.userId,
          taskId: dedupTask.id,
        }),
        "FORBIDDEN",
        "停用",
      );
      await t.run(async (ctx) => {
        await ctx.db.patch("users", owner.userId, { accountStatus: "ACTIVE" });
      });

      const awarded = await t.mutation(internal.orders.ops.awardTask, {
        bidId,
        now: now + 2000,
        ownerId: owner.userId,
        taskId: dedupTask.id,
      });
      const orderId = awarded.orderId as Id<"orders">;

      const ownerAgreement = await t.query(
        internal.orders.ops.getOrderAgreement,
        {
          orderId,
          viewerId: owner.userId,
        },
      );
      expect(ownerAgreement.owner.clientIp).toBe("10.0.0.1");
      expect(ownerAgreement.owner.userAgent).toBe("OwnerUA/2.0");
      expect(ownerAgreement.sitter.clientIp).toBeUndefined();
      expect(ownerAgreement.sitter.userAgent).toBeUndefined();

      const sitterAgreement = await t.query(
        internal.orders.ops.getOrderAgreement,
        {
          orderId,
          viewerId: sitter.userId,
        },
      );
      expect(sitterAgreement.sitter.clientIp).toBe("10.0.0.2");
      expect(sitterAgreement.sitter.userAgent).toBe("SitterUA/2.0");
      expect(sitterAgreement.owner.clientIp).toBeUndefined();
      expect(sitterAgreement.owner.userAgent).toBeUndefined();

      const startAtMs = await t.run(async (ctx) => {
        const taskDoc = await ctx.db.get("tasks", dedupTask.id);

        return taskDoc?.startAt ?? 0;
      });

      await expectAppError(
        t.mutation(internal.orders.ops.reopenTask, {
          now: startAtMs - 30 * 60 * 1000,
          ownerId: owner.userId,
          taskId: dedupTask.id,
        }),
        "CONFLICT",
        "不足 1 小时",
      );

      await t.run(async (ctx) => {
        await ctx.db.patch("orders", orderId, { status: "REFUNDED" });
      });
      await expectAppError(
        t.mutation(internal.orders.ops.reopenTask, {
          now: now + 3000,
          ownerId: owner.userId,
          taskId: dedupTask.id,
        }),
        "CONFLICT",
        "订单已支付",
      );
      await expectAppError(
        t.mutation(internal.orders.ops.cancelTask, {
          now: now + 3000,
          ownerId: owner.userId,
          taskId: dedupTask.id,
        }),
        "CONFLICT",
        "订单已支付",
      );
      const refundedOrderAfterGuard = await t.run(
        async (ctx) => await ctx.db.get("orders", orderId),
      );
      expect(refundedOrderAfterGuard?.status).toBe("REFUNDED");

      await t.run(async (ctx) => {
        await ctx.db.patch("orders", orderId, {
          autoConfirmAt: now + 100_000,
          status: "CANCELLED",
        });
      });
      await t.mutation(internal.orders.ops.reopenTask, {
        now: now + 4000,
        ownerId: owner.userId,
        taskId: dedupTask.id,
      });
      const cancelledCleared = await t.run(
        async (ctx) => await ctx.db.get("orders", orderId),
      );
      expect(cancelledCleared?.status).toBe("CANCELLED");
      expect(cancelledCleared?.autoConfirmAt).toBeNull();

      const reawarded = await t.mutation(internal.orders.ops.awardTask, {
        bidId,
        now: now + 5000,
        ownerId: owner.userId,
        taskId: dedupTask.id,
      });
      const liveOrderId = reawarded.orderId as Id<"orders">;

      await t.run(async (ctx) => {
        await ctx.db.patch("users", owner.userId, {
          accountStatus: "DISABLED",
        });
      });
      await expectAppError(
        t.mutation(internal.orders.ops.reopenTask, {
          now: now + 6000,
          ownerId: owner.userId,
          taskId: dedupTask.id,
        }),
        "FORBIDDEN",
        "停用",
      );
      await t.run(async (ctx) => {
        await ctx.db.patch("users", owner.userId, { accountStatus: "ACTIVE" });
        await ctx.db.patch("orders", liveOrderId, {
          paidAt: now + 6000,
          status: "PAID",
        });
        await ctx.db.patch("tasks", dedupTask.id, { status: "BOOKED" });
      });

      await t.run(async (ctx) => {
        await ctx.db.patch("users", sitter.userId, {
          accountStatus: "DISABLED",
        });
      });
      await expectAppError(
        t.mutation(internal.orders.ops.checkIn, {
          now: startAtMs,
          orderId: liveOrderId,
          studentId: sitter.userId,
        }),
        "FORBIDDEN",
        "停用",
      );
      await expectAppError(
        t.mutation(internal.orders.ops.sendOrderMessage, {
          content: "停用测试",
          now: startAtMs,
          orderId: liveOrderId,
          senderId: sitter.userId,
        }),
        "FORBIDDEN",
        "停用",
      );
      await t.run(async (ctx) => {
        await ctx.db.patch("users", sitter.userId, { accountStatus: "ACTIVE" });
      });

      for (let index = 0; index < 30; index += 1) {
        await t.mutation(internal.orders.ops.sendOrderMessage, {
          content: `消息 ${String(index + 1)}`,
          now: startAtMs,
          orderId: liveOrderId,
          senderId: owner.userId,
        });
      }
      await expectAppError(
        t.mutation(internal.orders.ops.sendOrderMessage, {
          content: "第 31 条被限流",
          now: startAtMs,
          orderId: liveOrderId,
          senderId: owner.userId,
        }),
        "RATE_LIMITED",
        "过于频繁",
      );
      const sitterReply = await t.mutation(
        internal.orders.ops.sendOrderMessage,
        {
          content: "对手方不受影响",
          now: startAtMs,
          orderId: liveOrderId,
          senderId: sitter.userId,
        },
      );
      expect(sitterReply.content).toBe("对手方不受影响");

      await t.mutation(internal.orders.ops.checkIn, {
        now: startAtMs,
        orderId: liveOrderId,
        studentId: sitter.userId,
      });

      await expectAppError(
        t.mutation(internal.orders.ops.updateVisitChecklist, {
          checklistDone: Array.from(
            { length: 21 },
            (_, idx) => `项${String(idx)}`,
          ),
          now: startAtMs + 60_000,
          orderId: liveOrderId,
          studentId: sitter.userId,
        }),
        "VALIDATION_ERROR",
        "最多 20 项",
      );
      await expectAppError(
        t.mutation(internal.orders.ops.updateVisitChecklist, {
          checklistDone: ["字".repeat(65)],
          now: startAtMs + 60_000,
          orderId: liveOrderId,
          studentId: sitter.userId,
        }),
        "VALIDATION_ERROR",
        "64 字",
      );

      const updatedChecklist = await t.mutation(
        internal.orders.ops.updateVisitChecklist,
        {
          checklistDone: ["喂食", "喂食", "换水"],
          now: startAtMs + 60_000,
          orderId: liveOrderId,
          studentId: sitter.userId,
        },
      );
      expect(updatedChecklist.visits?.[0]?.checklistDone).toEqual([
        "喂食",
        "换水",
      ]);

      await t.run(async (ctx) => {
        await ctx.db.patch("users", sitter.userId, {
          accountStatus: "DISABLED",
        });
      });
      await expectAppError(
        t.mutation(internal.orders.ops.updateVisitChecklist, {
          checklistDone: ["喂食"],
          now: startAtMs + 60_000,
          orderId: liveOrderId,
          studentId: sitter.userId,
        }),
        "FORBIDDEN",
        "停用",
      );
      await expectAppError(
        t.mutation(internal.orders.ops.completeOrder, {
          now: startAtMs + 30 * 60 * 1000,
          orderId: liveOrderId,
          photos: [],
          studentId: sitter.userId,
        }),
        "FORBIDDEN",
        "停用",
      );
      await t.run(async (ctx) => {
        await ctx.db.patch("users", sitter.userId, { accountStatus: "ACTIVE" });
      });

      await expectAppError(
        t.mutation(internal.orders.ops.completeOrder, {
          now: startAtMs + 30 * 60 * 1000,
          orderId: liveOrderId,
          photos: Array.from(
            { length: 10 },
            (_, idx) => `not_an_upload_${String(idx)}`,
          ),
          studentId: sitter.userId,
        }),
        "VALIDATION_ERROR",
        "最多 9 张",
      );

      const p1 = await createUploadForUser(t, sitter.userId, "w3-1.jpg");
      const p2 = await createUploadForUser(t, sitter.userId, "w3-2.jpg");

      await expectAppError(
        t.mutation(internal.orders.ops.completeOrder, {
          checklistDone: Array.from(
            { length: 21 },
            (_, idx) => `c${String(idx)}`,
          ),
          now: startAtMs + 30 * 60 * 1000,
          orderId: liveOrderId,
          photos: [p1, p2],
          studentId: sitter.userId,
        }),
        "VALIDATION_ERROR",
        "最多 20 项",
      );

      await t.mutation(internal.orders.ops.completeOrder, {
        checklistDone: ["喂食", "换水"],
        now: startAtMs + 30 * 60 * 1000,
        orderId: liveOrderId,
        photos: [p1, p2],
        studentId: sitter.userId,
      });

      await t.run(async (ctx) => {
        await ctx.db.patch("users", owner.userId, {
          accountStatus: "DISABLED",
        });
      });
      await expectAppError(
        t.mutation(internal.orders.ops.confirmOrder, {
          now: startAtMs + 40 * 60 * 1000,
          orderId: liveOrderId,
          ownerId: owner.userId,
        }),
        "FORBIDDEN",
        "停用",
      );
      await t.run(async (ctx) => {
        await ctx.db.patch("users", owner.userId, { accountStatus: "ACTIVE" });
      });

      await t.mutation(internal.orders.ops.confirmOrder, {
        now: startAtMs + 40 * 60 * 1000,
        orderId: liveOrderId,
        ownerId: owner.userId,
      });

      await t.run(async (ctx) => {
        await ctx.db.patch("users", owner.userId, {
          accountStatus: "DISABLED",
        });
      });
      await expectAppError(
        t.mutation(internal.orders.ops.rateOrder, {
          now: startAtMs + 45 * 60 * 1000,
          orderId: liveOrderId,
          reviewerId: owner.userId,
          stars: 5,
        }),
        "FORBIDDEN",
        "停用",
      );
      await t.run(async (ctx) => {
        await ctx.db.patch("users", owner.userId, { accountStatus: "ACTIVE" });
      });

      const tooManyDimensions = Object.fromEntries(
        Array.from({ length: 11 }, (_, idx) => [`dim_${String(idx)}`, 5]),
      );

      await expectAppError(
        t.mutation(internal.orders.ops.rateOrder, {
          dimensions: tooManyDimensions,
          now: startAtMs + 45 * 60 * 1000,
          orderId: liveOrderId,
          reviewerId: owner.userId,
          stars: 5,
        }),
        "VALIDATION_ERROR",
        "最多 10 项",
      );
      await expectAppError(
        t.mutation(internal.orders.ops.rateOrder, {
          dimensions: { ["d".repeat(33)]: 5 },
          now: startAtMs + 45 * 60 * 1000,
          orderId: liveOrderId,
          reviewerId: owner.userId,
          stars: 5,
        }),
        "VALIDATION_ERROR",
        "32 字",
      );

      await t.mutation(internal.orders.ops.rateOrder, {
        comment: "非常好",
        dimensions: { punctuality: 5 },
        now: startAtMs + 45 * 60 * 1000,
        orderId: liveOrderId,
        reviewerId: owner.userId,
        stars: 5,
      });

      await t.run(async (ctx) => {
        await ctx.db.patch("tasks", dedupTask.id, { rated: false });
        await ctx.db.patch("orders", liveOrderId, { ratingStars: null });
      });

      await t.mutation(internal.orders.ops.rateOrder, {
        comment: "重复提交企图改分",
        now: startAtMs + 46 * 60 * 1000,
        orderId: liveOrderId,
        reviewerId: owner.userId,
        stars: 1,
      });

      const orderAfterDupRate = await t.run(
        async (ctx) => await ctx.db.get("orders", liveOrderId),
      );
      expect(orderAfterDupRate?.ratingStars).toBe(5);

      vi.stubEnv("PII_ENCRYPTION_KEY", "");
      vi.stubEnv("IS_TEST", "");
      await expectAppError(
        t.mutation(internal.orders.ops.publishTask, {
          ...basePublishArgs(owner.userId, catId, now),
        }),
        "INTERNAL_ERROR",
        "PII 加密密钥未配置",
      );
    } finally {
      vi.useRealTimers();
    }
  });
});
