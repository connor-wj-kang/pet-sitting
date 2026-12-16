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
import {
  createTestConvex,
  createTestHttpClient,
  createTestUserSession,
  expectConvexError,
  makeOrderDoc,
  makeTaskDoc,
} from "../test.setup";

const OWNER_ITEMS = OWNER_REQUIRED_ITEMS.map((item) => item.code);
const SITTER_ITEMS = SITTER_REQUIRED_ITEMS.map((item) => item.code);
const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const TEST_PII_KEY =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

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

const createPet = async (
  t: TestConvexInstance,
  ownerId: Id<"users">,
  name: string,
): Promise<Id<"pets">> => {
  return await t.run(async (ctx) => {
    return await ctx.db.insert("pets", {
      age: "2岁",
      breed: "布偶猫",
      flags: ["亲人"],
      imageStorageId: null,
      imageUrl: "/assets/pets/cat.jpg",
      name,
      note: "健康",
      ownerId,
      species: "猫",
      updatedAt: Date.now(),
    });
  });
};

const createUpload = async (
  t: TestConvexInstance,
  ownerId: Id<"users">,
  name: string,
): Promise<string> => {
  const payload = new Uint8Array([
    ...JPEG_BYTES,
    ...Array.from(name, (ch) => ch.charCodeAt(0) & 0xff),
  ]);

  return await t.run(async (ctx) => {
    const storageId = await ctx.storage.store(new Blob([payload]));

    await ctx.db.insert("uploads", {
      mimeType: "image/jpeg",
      originalName: name,
      ownerId,
      sizeBytes: payload.byteLength,
      storageId,
    });

    return `storage:${storageId}`;
  });
};

const markPaid = async (
  t: TestConvexInstance,
  orderId: Id<"orders">,
  now: number,
): Promise<void> => {
  await t.run(async (ctx) => {
    const order = await ctx.db.get("orders", orderId);

    if (order === null) {
      throw new Error("missing order");
    }

    await ctx.db.patch("orders", orderId, {
      paidAt: now,
      paymentKey: `pay_${orderId}`,
      status: "PAID",
    });
    await ctx.db.patch("tasks", order.taskId, { status: "BOOKED" });
    await createFrozenSettlementTx(ctx, { now, orderId });
  });
};

const setupPublishedMultiDayTask = async (
  t: TestConvexInstance,
  now: number,
  visitDays: number,
) => {
  const owner = await createTestUserSession(t, {
    now,
    user: { name: "林宠主", ownerVerified: true },
  });
  const sitterA = await createTestUserSession(t, {
    now,
    user: {
      acceptedCategories: ["FEEDING"],
      name: "取消宠护A",
      ownerVerified: true,
      serviceLatitude: 39.9999,
      serviceLongitude: 116.327,
      serviceRadiusKm: 5,
      studentStatus: "VERIFIED",
      studentVerified: true,
    },
  });
  const sitterB = await createTestUserSession(t, {
    now,
    user: {
      acceptedCategories: ["FEEDING"],
      name: "履约宠护B",
      ownerVerified: true,
      serviceLatitude: 39.9999,
      serviceLongitude: 116.327,
      serviceRadiusKm: 5,
      studentStatus: "VERIFIED",
      studentVerified: true,
    },
  });
  const petId = await createPet(t, owner.userId, "团子");
  const task = await t.mutation(internal.orders.ops.publishTask, {
    addressDetail: "3号楼2单元401",
    agreementAccepted: true,
    agreementItems: OWNER_ITEMS,
    agreementVersion: AGREEMENT_VERSION,
    bidDurationMinutes: 60,
    budgetFen: 8000,
    clientIp: "127.0.0.1",
    community: "马连洼·朗润园附近",
    latitude: 39.9998,
    locationName: "朗润园东门",
    longitude: 116.3269,
    mode: "bid",
    note: "请按清单照护",
    now,
    ownerId: owner.userId,
    petId,
    petIds: [petId],
    safetyConfirmed: true,
    serviceCategory: "FEEDING",
    serviceDate: "2026-12-12",
    services: ["喂食", "换水", "拍照反馈"],
    timeWindow: "09:00-10:00",
    userAgent: "TestAgent",
    visitDays,
  });

  return { owner, petId, sitterA, sitterB, task };
};

describe("orders cross-order IDOR protection and visit schedule validation", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  test("blocks cross-order IDOR leaking winning sitter photos, door photos, and GPS to historical or inactive sitters while preserving legitimate completed/settled access", async () => {
    const now = Date.UTC(2026, 11, 10, 2, 0, 0);
    vi.setSystemTime(now);
    vi.stubEnv("PII_ENCRYPTION_KEY", TEST_PII_KEY);
    vi.stubEnv("STRICT_FULFILLMENT", "true");

    const t = createTestConvex();
    const { owner, sitterA, sitterB, task } = await setupPublishedMultiDayTask(
      t,
      now,
      2,
    );

    const bidA = await t.mutation(internal.orders.ops.submitBid, {
      agreementAccepted: true,
      agreementItems: SITTER_ITEMS,
      agreementVersion: AGREEMENT_VERSION,
      clientIp: "127.0.0.1",
      now: now + 1000,
      priceFen: 7000,
      studentId: sitterA.userId,
      taskId: task.id,
      userAgent: "TestAgent",
    });
    const bidAId = bidA.myBid?.id ?? "";

    const award1 = await t.mutation(internal.orders.ops.awardTask, {
      bidId: bidAId,
      now: now + 2000,
      ownerId: owner.userId,
      taskId: task.id,
    });
    const order1Id = award1.orderId as Id<"orders">;

    const unpaidSitterAView = await t.query(internal.orders.ops.getOrder, {
      now: now + 2500,
      orderId: order1Id,
      role: "student",
      viewerId: sitterA.userId,
    });
    expect(unpaidSitterAView.addressDetail).toBeUndefined();
    expect(unpaidSitterAView.locationName).toBeUndefined();
    expect(unpaidSitterAView.photos).toEqual([]);
    expect(unpaidSitterAView.visits).toBeUndefined();
    expect(unpaidSitterAView.fulfillment).toBeUndefined();

    await t.mutation(internal.orders.ops.reopenTask, {
      now: now + 3000,
      ownerId: owner.userId,
      taskId: task.id,
    });

    const bidB = await t.mutation(internal.orders.ops.submitBid, {
      agreementAccepted: true,
      agreementItems: SITTER_ITEMS,
      agreementVersion: AGREEMENT_VERSION,
      clientIp: "127.0.0.1",
      now: now + 4000,
      priceFen: 6800,
      studentId: sitterB.userId,
      taskId: task.id,
      userAgent: "TestAgent",
    });
    const bidBId = bidB.myBid?.id ?? "";

    const award2 = await t.mutation(internal.orders.ops.awardTask, {
      bidId: bidBId,
      now: now + 5000,
      ownerId: owner.userId,
      taskId: task.id,
    });
    const order2Id = award2.orderId as Id<"orders">;
    await markPaid(t, order2Id, now + 6000);

    const arrivePhoto = await createUpload(t, sitterB.userId, "door.jpg");
    const leavePhoto = await createUpload(t, sitterB.userId, "lock.jpg");
    const proc1 = await createUpload(t, sitterB.userId, "home1.jpg");
    const proc2 = await createUpload(t, sitterB.userId, "home2.jpg");

    const day1Start = Date.UTC(2026, 11, 12, 1, 0, 0);
    const day2Start = Date.UTC(2026, 11, 13, 1, 0, 0);

    await t.mutation(internal.orders.ops.checkIn, {
      arrivePhoto,
      dayIndex: 1,
      latitude: 39.9999,
      longitude: 116.327,
      now: day1Start,
      orderId: order2Id,
      studentId: sitterB.userId,
    });
    await t.mutation(internal.orders.ops.completeOrder, {
      checklistDone: ["喂食", "换水"],
      dayIndex: 1,
      leaveLatitude: 39.9999,
      leaveLongitude: 116.327,
      leavePhoto,
      now: day1Start + 25 * 60 * 1000,
      orderId: order2Id,
      photos: [proc1, proc2],
      studentId: sitterB.userId,
    });

    await t.mutation(internal.orders.ops.checkIn, {
      arrivePhoto,
      dayIndex: 2,
      latitude: 39.9999,
      longitude: 116.327,
      now: day2Start,
      orderId: order2Id,
      studentId: sitterB.userId,
    });
    await t.mutation(internal.orders.ops.completeOrder, {
      checklistDone: ["喂食", "换水", "拍照反馈"],
      dayIndex: 2,
      leaveLatitude: 39.9999,
      leaveLongitude: 116.327,
      leavePhoto,
      now: day2Start + 25 * 60 * 1000,
      orderId: order2Id,
      photos: [proc1, proc2],
      studentId: sitterB.userId,
    });
    await t.mutation(internal.orders.ops.confirmOrder, {
      now: day2Start + 30 * 60 * 1000,
      orderId: order2Id,
      ownerId: owner.userId,
    });

    const http = createTestHttpClient(t);
    const historicalHttpRes = await http.get(
      `/v1/orders/${order1Id}?role=student`,
      { token: sitterA.token },
    );
    expect(historicalHttpRes.status).toBe(200);
    const historicalSitterA = (
      historicalHttpRes.json as { data: Record<string, unknown> }
    ).data;
    expect(historicalSitterA.orderId).toBe(order1Id);
    expect(historicalSitterA.status).toBe("CANCELLED");
    expect(historicalSitterA.addressDetail).toBeUndefined();
    expect(historicalSitterA.locationName).toBeUndefined();
    expect(historicalSitterA.photos).toEqual([]);
    expect(historicalSitterA.visits).toBeUndefined();
    expect(historicalSitterA.fulfillment).toBeUndefined();
    expect(historicalSitterA.winnerBidId).toBe(bidAId);
    expect((historicalSitterA.winner as { id: string }).id).toBe(
      sitterA.userId,
    );

    const historicalTaskViewSitterA = await t.query(
      internal.orders.ops.getTask,
      {
        now: day2Start + 31 * 60 * 1000,
        role: "student",
        taskId: task.id,
        viewerId: sitterA.userId,
      },
    );
    expect(historicalTaskViewSitterA.addressDetail).toBeUndefined();
    expect(historicalTaskViewSitterA.photos).toEqual([]);
    expect(historicalTaskViewSitterA.visits).toBeUndefined();
    expect(historicalTaskViewSitterA.fulfillment).toBeUndefined();
    expect(historicalTaskViewSitterA.order).toBeUndefined();
    expect(historicalTaskViewSitterA.winner).toBeUndefined();

    const historicalOwnerView = await t.query(internal.orders.ops.getOrder, {
      now: day2Start + 31 * 60 * 1000,
      orderId: order1Id,
      role: "owner",
      viewerId: owner.userId,
    });
    expect(historicalOwnerView.orderId).toBe(order1Id);
    expect(historicalOwnerView.status).toBe("CANCELLED");
    expect(historicalOwnerView.photos).toEqual([]);
    expect(historicalOwnerView.visits).toBeUndefined();
    expect(historicalOwnerView.fulfillment).toBeUndefined();
    expect(historicalOwnerView.winner?.id).toBe(sitterA.userId);
    expect(historicalOwnerView.winnerBidId).toBe(bidAId);

    await t.run(async (ctx) => {
      await ctx.db.patch("orders", order1Id, { status: "REFUNDING" });
    });
    const historicalRefundingSitterA = await t.query(
      internal.orders.ops.getOrder,
      {
        now: day2Start + 31 * 60 * 1000,
        orderId: order1Id,
        role: "student",
        viewerId: sitterA.userId,
      },
    );
    expect(historicalRefundingSitterA.addressDetail).toBeUndefined();
    expect(historicalRefundingSitterA.photos).toEqual([]);
    expect(historicalRefundingSitterA.visits).toBeUndefined();
    expect(historicalRefundingSitterA.fulfillment).toBeUndefined();

    const completedSitterB = await t.query(internal.orders.ops.getOrder, {
      now: day2Start + 32 * 60 * 1000,
      orderId: order2Id,
      role: "student",
      viewerId: sitterB.userId,
    });
    expect(completedSitterB.addressDetail).toBe("3号楼2单元401");
    expect(completedSitterB.photos).toHaveLength(2);
    expect(completedSitterB.visits).toHaveLength(2);
    expect(completedSitterB.visits?.[0]?.arrivePhoto).toBeTruthy();
    expect(completedSitterB.visits?.[0]?.leavePhoto).toBeTruthy();
    expect(completedSitterB.fulfillment?.processPhotos).toHaveLength(2);

    await t.run(async (ctx) => {
      await ctx.db.patch("orders", order2Id, { status: "SETTLED" });
      await ctx.db.patch("tasks", task.id, { status: "SETTLED" });
    });
    const settledSitterB = await t.query(internal.orders.ops.getOrder, {
      now: day2Start + 33 * 60 * 1000,
      orderId: order2Id,
      role: "student",
      viewerId: sitterB.userId,
    });
    expect(settledSitterB.addressDetail).toBe("3号楼2单元401");
    expect(settledSitterB.photos).toHaveLength(2);
    expect(settledSitterB.visits).toHaveLength(2);
    expect(settledSitterB.fulfillment?.processPhotos).toHaveLength(2);

    await t.run(async (ctx) => {
      await ctx.db.patch("orders", order2Id, { status: "REFUNDED" });
    });
    const refundedSitterB = await t.query(internal.orders.ops.getOrder, {
      now: day2Start + 34 * 60 * 1000,
      orderId: order2Id,
      role: "student",
      viewerId: sitterB.userId,
    });
    expect(refundedSitterB.addressDetail).toBeUndefined();
    expect(refundedSitterB.photos).toEqual([]);
    expect(refundedSitterB.visits).toBeUndefined();
    expect(refundedSitterB.fulfillment).toBeUndefined();
  });

  test("rejects Day-0 premature check-in and multi-day fast-forward while allowing check-in inside the 2-hour early window", async () => {
    const now = Date.UTC(2026, 11, 10, 2, 0, 0);
    vi.setSystemTime(now);
    vi.stubEnv("STRICT_FULFILLMENT", "true");

    const t = createTestConvex();
    const { owner, sitterA, task } = await setupPublishedMultiDayTask(
      t,
      now,
      3,
    );

    const bid = await t.mutation(internal.orders.ops.submitBid, {
      agreementAccepted: true,
      agreementItems: SITTER_ITEMS,
      agreementVersion: AGREEMENT_VERSION,
      clientIp: "127.0.0.1",
      now: now + 1000,
      priceFen: 7500,
      studentId: sitterA.userId,
      taskId: task.id,
      userAgent: "TestAgent",
    });
    const award = await t.mutation(internal.orders.ops.awardTask, {
      bidId: bid.myBid?.id ?? "",
      now: now + 2000,
      ownerId: owner.userId,
      taskId: task.id,
    });
    const orderId = award.orderId as Id<"orders">;
    await markPaid(t, orderId, now + 3000);

    const arrive = await createUpload(t, sitterA.userId, "arrive.jpg");
    const leave = await createUpload(t, sitterA.userId, "leave.jpg");
    const p1 = await createUpload(t, sitterA.userId, "p1.jpg");
    const p2 = await createUpload(t, sitterA.userId, "p2.jpg");

    await expectAppError(
      t.mutation(internal.orders.ops.checkIn, {
        arrivePhoto: arrive,
        dayIndex: 1,
        latitude: 39.9999,
        longitude: 116.327,
        now: now + 4000,
        orderId,
        studentId: sitterA.userId,
      }),
      "CONFLICT",
      "尚未到达第 1 天（2026-12-12）预约服务签到时间",
    );

    const day1BoundaryMs = Date.UTC(2026, 11, 11, 23, 0, 0);

    await expectAppError(
      t.mutation(internal.orders.ops.checkIn, {
        arrivePhoto: arrive,
        dayIndex: 1,
        latitude: 39.9999,
        longitude: 116.327,
        now: day1BoundaryMs - 1000,
        orderId,
        studentId: sitterA.userId,
      }),
      "CONFLICT",
      "尚未到达第 1 天（2026-12-12）预约服务签到时间",
    );

    const day1CheckedIn = await t.mutation(internal.orders.ops.checkIn, {
      arrivePhoto: arrive,
      dayIndex: 1,
      latitude: 39.9999,
      longitude: 116.327,
      now: day1BoundaryMs,
      orderId,
      studentId: sitterA.userId,
    });
    expect(day1CheckedIn.status).toBe("IN_SERVICE");
    expect(day1CheckedIn.visits?.[0]?.status).toBe("IN_SERVICE");

    await expectAppError(
      t.mutation(internal.orders.ops.completeOrder, {
        dayIndex: 1,
        leaveLatitude: 39.9999,
        leaveLongitude: 116.327,
        leavePhoto: leave,
        now: day1BoundaryMs - 1000,
        orderId,
        photos: [p1, p2],
        studentId: sitterA.userId,
      }),
      "CONFLICT",
      "完工时间不能早于签到时间",
    );

    const day1Completed = await t.mutation(internal.orders.ops.completeOrder, {
      checklistDone: ["喂食"],
      dayIndex: 1,
      leaveLatitude: 39.9999,
      leaveLongitude: 116.327,
      leavePhoto: leave,
      now: day1BoundaryMs + 25 * 60 * 1000,
      orderId,
      photos: [p1, p2],
      studentId: sitterA.userId,
    });
    expect(day1Completed.status).toBe("IN_SERVICE");
    expect(day1Completed.visits?.[0]?.status).toBe("COMPLETED");

    await expectAppError(
      t.mutation(internal.orders.ops.checkIn, {
        arrivePhoto: arrive,
        dayIndex: 2,
        latitude: 39.9999,
        longitude: 116.327,
        now: day1BoundaryMs + 30 * 60 * 1000,
        orderId,
        studentId: sitterA.userId,
      }),
      "CONFLICT",
      "尚未到达第 2 天（2026-12-13）预约服务签到时间",
    );

    const day2BoundaryMs = Date.UTC(2026, 11, 12, 23, 0, 0);
    await expectAppError(
      t.mutation(internal.orders.ops.checkIn, {
        arrivePhoto: arrive,
        dayIndex: 2,
        latitude: 39.9999,
        longitude: 116.327,
        now: day2BoundaryMs - 1000,
        orderId,
        studentId: sitterA.userId,
      }),
      "CONFLICT",
      "尚未到达第 2 天（2026-12-13）预约服务签到时间",
    );

    const day2CheckedIn = await t.mutation(internal.orders.ops.checkIn, {
      arrivePhoto: arrive,
      dayIndex: 2,
      latitude: 39.9999,
      longitude: 116.327,
      now: day2BoundaryMs,
      orderId,
      studentId: sitterA.userId,
    });
    expect(day2CheckedIn.visits?.[1]?.status).toBe("IN_SERVICE");
  });

  test("enforces calendar-date clamping, schedule fallbacks, defense-in-depth completion checks, and checklist task-status guards", async () => {
    const now = Date.UTC(2026, 11, 10, 2, 0, 0);
    vi.setSystemTime(now);
    vi.stubEnv("STRICT_FULFILLMENT", "false");

    const t = createTestConvex();
    const owner = await createTestUserSession(t, {
      now,
      user: { name: "兜底宠主", ownerVerified: true },
    });
    const sitter = await createTestUserSession(t, {
      now,
      user: { name: "兜底宠护", ownerVerified: true },
    });
    const p1 = await createUpload(t, sitter.userId, "l1.jpg");
    const p2 = await createUpload(t, sitter.userId, "l2.jpg");

    const midnightStart = Date.UTC(2026, 11, 11, 16, 30, 0);
    const midnightDayStart = Date.UTC(2026, 11, 11, 16, 0, 0);

    const midnightSeed = await t.run(async (ctx) => {
      const taskId = await ctx.db.insert(
        "tasks",
        makeTaskDoc(owner.userId, {
          serviceDate: "2026-12-12",
          startAt: midnightStart,
          status: "BOOKED",
          timeWindow: "00:30-01:30",
          visitDays: 2,
        }),
      );
      const orderId = await ctx.db.insert(
        "orders",
        makeOrderDoc(taskId, owner.userId, sitter.userId, {
          serviceDate: "2026-12-12",
          status: "PAID",
          timeWindow: "00:30-01:30",
        }),
      );
      await ctx.db.patch("tasks", taskId, { orderId });
      const visit1Id = await ctx.db.insert("taskVisits", {
        arriveDistanceM: 0,
        arrivePhotoStorageId: null,
        arrivePhotoUrl: "",
        checkInAt: null,
        checkInLat: 0,
        checkInLng: 0,
        checklistDone: [],
        completedAt: null,
        dayIndex: 1,
        durationSeconds: 0,
        leaveDistanceM: 0,
        leaveLat: 0,
        leaveLng: 0,
        leavePhotoStorageId: null,
        leavePhotoUrl: "",
        notes: "",
        orderId,
        photoStorageIds: [],
        photoUrls: [],
        status: "PENDING",
        taskId,
        timeWindow: "00:30-01:30",
        visitDate: "2026-12-12",
      });
      const visit2Id = await ctx.db.insert("taskVisits", {
        arriveDistanceM: 0,
        arrivePhotoStorageId: null,
        arrivePhotoUrl: "",
        checkInAt: null,
        checkInLat: 0,
        checkInLng: 0,
        checklistDone: [],
        completedAt: null,
        dayIndex: 2,
        durationSeconds: 0,
        leaveDistanceM: 0,
        leaveLat: 0,
        leaveLng: 0,
        leavePhotoStorageId: null,
        leavePhotoUrl: "",
        notes: "",
        orderId,
        photoStorageIds: [],
        photoUrls: [],
        status: "PENDING",
        taskId,
        timeWindow: "bad-window",
        visitDate: "2026-12-13",
      });

      return { orderId, taskId, visit1Id, visit2Id };
    });

    await expectAppError(
      t.mutation(internal.orders.ops.checkIn, {
        dayIndex: 1,
        now: midnightDayStart - 1000,
        orderId: midnightSeed.orderId,
        studentId: sitter.userId,
      }),
      "CONFLICT",
      "尚未到达第 1 天（2026-12-12）预约服务签到时间",
    );

    await t.mutation(internal.orders.ops.checkIn, {
      dayIndex: 1,
      now: midnightDayStart,
      orderId: midnightSeed.orderId,
      studentId: sitter.userId,
    });

    await t.run(async (ctx) => {
      await ctx.db.patch("tasks", midnightSeed.taskId, { status: "BOOKED" });
    });
    await expectAppError(
      t.mutation(internal.orders.ops.updateVisitChecklist, {
        checklistDone: ["喂食"],
        dayIndex: 1,
        now: midnightDayStart + 1000,
        orderId: midnightSeed.orderId,
        studentId: sitter.userId,
      }),
      "CONFLICT",
      "订单状态已变化",
    );
    await t.run(async (ctx) => {
      await ctx.db.patch("tasks", midnightSeed.taskId, {
        status: "IN_SERVICE",
      });
    });

    await t.mutation(internal.orders.ops.completeOrder, {
      dayIndex: 1,
      now: midnightDayStart + 10_000,
      orderId: midnightSeed.orderId,
      photos: [p1, p2],
      studentId: sitter.userId,
    });

    const day2Midnight = Date.UTC(2026, 11, 12, 16, 0, 0);
    await expectAppError(
      t.mutation(internal.orders.ops.checkIn, {
        dayIndex: 2,
        now: day2Midnight - 1000,
        orderId: midnightSeed.orderId,
        studentId: sitter.userId,
      }),
      "CONFLICT",
      "尚未到达第 2 天（2026-12-13）预约服务签到时间",
    );

    await t.run(async (ctx) => {
      await ctx.db.patch("taskVisits", midnightSeed.visit2Id, {
        checkInAt: day2Midnight - 3_600_000,
        status: "IN_SERVICE",
      });
    });
    await expectAppError(
      t.mutation(internal.orders.ops.completeOrder, {
        dayIndex: 2,
        now: day2Midnight - 1000,
        orderId: midnightSeed.orderId,
        photos: [p1, p2],
        studentId: sitter.userId,
      }),
      "CONFLICT",
      "尚未到达第 2 天（2026-12-13）预约服务时间，无法提交完工",
    );

    await t.run(async (ctx) => {
      await ctx.db.patch("taskVisits", midnightSeed.visit2Id, {
        checkInAt: null,
      });
      await ctx.db.patch("orders", midnightSeed.orderId, {
        checkInAt: null,
      });
    });
    await expectAppError(
      t.mutation(internal.orders.ops.completeOrder, {
        dayIndex: 2,
        now: day2Midnight + 1000,
        orderId: midnightSeed.orderId,
        photos: [p1, p2],
        studentId: sitter.userId,
      }),
      "CONFLICT",
      "请先到场签到",
    );

    const legacyStart = Date.UTC(2026, 11, 12, 1, 0, 0);
    const legacySeed = await t.run(async (ctx) => {
      const taskId = await ctx.db.insert(
        "tasks",
        makeTaskDoc(owner.userId, {
          serviceDate: "2026-12-12",
          startAt: legacyStart,
          status: "BOOKED",
          timeWindow: "09:00-10:00",
          visitDays: 1,
        }),
      );
      const orderId = await ctx.db.insert(
        "orders",
        makeOrderDoc(taskId, owner.userId, sitter.userId, {
          serviceDate: "2026-12-12",
          status: "PAID",
          timeWindow: "09:00-10:00",
        }),
      );
      await ctx.db.patch("tasks", taskId, { orderId });

      return { orderId, taskId };
    });

    const legacyBoundary = legacyStart - 2 * 60 * 60 * 1000;
    await expectAppError(
      t.mutation(internal.orders.ops.checkIn, {
        now: legacyBoundary - 1000,
        orderId: legacySeed.orderId,
        studentId: sitter.userId,
      }),
      "CONFLICT",
      "尚未到达2026-12-12预约服务签到时间",
    );

    await t.mutation(internal.orders.ops.checkIn, {
      now: legacyBoundary,
      orderId: legacySeed.orderId,
      studentId: sitter.userId,
    });

    await t.run(async (ctx) => {
      await ctx.db.patch("orders", legacySeed.orderId, {
        checkInAt: legacyBoundary - 60_000,
      });
    });
    await expectAppError(
      t.mutation(internal.orders.ops.completeOrder, {
        now: legacyBoundary - 1000,
        orderId: legacySeed.orderId,
        photos: [p1, p2],
        studentId: sitter.userId,
      }),
      "CONFLICT",
      "尚未到达2026-12-12预约服务时间，无法提交完工",
    );

    const legacyCompleted = await t.mutation(
      internal.orders.ops.completeOrder,
      {
        now: legacyStart,
        orderId: legacySeed.orderId,
        photos: [p1, p2],
        studentId: sitter.userId,
      },
    );
    expect(legacyCompleted.status).toBe("PENDING_CONFIRM");
  });
});
