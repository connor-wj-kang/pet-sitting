import { afterEach, describe, expect, test, vi } from "vitest";

import type { Id } from "../_generated/dataModel";
import type { AppErrorCode } from "../lib/errors";
import type { TestConvexInstance } from "../test.setup";

import { api, internal } from "../_generated/api";
import {
  AGREEMENT_VERSION,
  OWNER_REQUIRED_ITEMS,
  SITTER_REQUIRED_ITEMS,
} from "../legal/model";
import { encodeGeohash } from "../lib/geo";
import { getShanghaiDateString, parseShanghaiDateTimeMs } from "../lib/time";
import { triggers } from "../lib/triggers";
import { createFrozenSettlementTx } from "../marketplace/model";
import { DEFAULT_SUBSCRIBE_TEMPLATES } from "../notifications/model";
import {
  createTestConvex,
  createTestHttpClient,
  createTestUserSession,
  expectConvexError,
  makeOrderDoc,
  makeTaskDoc,
  seedUser,
  signUpTestAdmin,
} from "../test.setup";
import { clampAdminPaginationOpts } from "./model";

const DAY_MS = 24 * 60 * 60 * 1000;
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

const createPet = async (
  t: TestConvexInstance,
  ownerId: Id<"users">,
  name: string,
): Promise<Id<"pets">> => {
  return await t.run(async (ctx) => {
    return await ctx.db.insert("pets", {
      age: "2岁",
      breed: "英短",
      flags: ["亲人"],
      imageStorageId: null,
      imageUrl: "",
      name,
      note: "温顺",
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

const grantOrderNotifications = async (
  t: TestConvexInstance,
  userId: Id<"users">,
  now: number,
  times: number,
): Promise<void> => {
  for (let i = 0; i < times; i += 1) {
    await t.mutation(internal.notifications.ops.recordSubscriptions, {
      now,
      results: {
        [DEFAULT_SUBSCRIBE_TEMPLATES.ORDER_STATUS]: "accept",
        [DEFAULT_SUBSCRIBE_TEMPLATES.UNREAD_MESSAGE]: "accept",
      },
      userId,
    });
  }
};

const countNotificationDeliveries = async (
  t: TestConvexInstance,
  eventType?: string,
): Promise<number> => {
  return await t.run(async (ctx) => {
    let count = 0;

    for await (const doc of ctx.db.query("notificationDeliveries")) {
      if (eventType === undefined || doc.eventType === eventType) {
        count += 1;
      }
    }

    return count;
  });
};

describe("orders Wave 2 scaling, pagination, and reliability", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  test("caps available/student task lists, scopes direct bookings via compound index, and batch-hydrates owner/student views without detail explosion", async () => {
    const now = Date.now();
    const serviceDate = getShanghaiDateString(now + 2 * DAY_MS);
    const baseStartAt =
      parseShanghaiDateTimeMs(serviceDate, "09:00-10:00") ?? now + 2 * DAY_MS;

    const t = createTestConvex();
    const owner = await createTestUserSession(t, {
      now,
      user: { name: "规模宠主", ownerVerified: true },
    });
    const sitter = await createTestUserSession(t, {
      now,
      user: {
        acceptedCategories: ["FEEDING"],
        name: "规模宠护",
        ownerVerified: true,
        rating: 4.9,
        serviceLatitude: 39.9998,
        serviceLongitude: 116.3269,
        serviceRadiusKm: 1,
        studentStatus: "VERIFIED",
        studentVerified: true,
      },
    });
    const petId = await createPet(t, owner.userId, "大福");

    const seeded = await t.run(async (rawCtx) => {
      const ctx = triggers.wrapDB(rawCtx);
      const lat = 39.9998;
      const lng = 116.3269;
      const geohash4 = encodeGeohash(lat, lng, 4);
      const geohash5 = encodeGeohash(lat, lng, 5);

      const directBiddingId = await ctx.db.insert(
        "tasks",
        makeTaskDoc(owner.userId, {
          bidDeadlineAt: now + 3_600_000,
          budgetFen: 6000,
          community: "朗润园直约",
          geohash4,
          geohash5,
          latitude: lat,
          longitude: lng,
          mode: "direct",
          petId,
          petSnapshot: "大福",
          serviceDate,
          startAt: baseStartAt + 10_000,
          status: "BIDDING",
          targetSitterId: sitter.userId,
          timeWindow: "09:00-10:00",
        }),
      );

      for (let i = 0; i < 3; i += 1) {
        await ctx.db.insert(
          "tasks",
          makeTaskDoc(owner.userId, {
            bidDeadlineAt: now + 3_600_000,
            budgetFen: 6000,
            community: `历史直约${String(i)}`,
            geohash4,
            geohash5,
            latitude: lat,
            longitude: lng,
            mode: "direct",
            petId,
            petSnapshot: "大福",
            serviceDate,
            startAt: baseStartAt,
            status: "COMPLETED",
            targetSitterId: sitter.userId,
            timeWindow: "09:00-10:00",
          }),
        );
      }

      const outOfRadiusLat = 40.015;
      const outOfRadiusTaskId = await ctx.db.insert(
        "tasks",
        makeTaskDoc(owner.userId, {
          bidDeadlineAt: now + 3_600_000,
          budgetFen: 6000,
          community: "超半径同格",
          geohash4,
          geohash5,
          latitude: outOfRadiusLat,
          longitude: lng,
          mode: "bid",
          petId,
          petSnapshot: "大福",
          serviceDate,
          startAt: baseStartAt,
          status: "BIDDING",
          timeWindow: "09:00-10:00",
        }),
      );

      const bidTaskIds: Id<"tasks">[] = [];

      for (let i = 0; i < 55; i += 1) {
        const taskId = await ctx.db.insert(
          "tasks",
          makeTaskDoc(owner.userId, {
            bidDeadlineAt: now + 3_600_000,
            budgetFen: 5000 + i,
            community: `周边任务${String(i)}`,
            ...(i < 30 ? { geohash4, geohash5 } : {}),
            latitude: lat,
            longitude: lng,
            mode: "bid",
            petId,
            petSnapshot: "大福",
            serviceDate,
            startAt: baseStartAt + i * 1000,
            status: "BIDDING",
            timeWindow: "09:00-10:00",
          }),
        );

        bidTaskIds.push(taskId);
        await ctx.db.insert("bids", {
          message: `报价${String(i)}`,
          priceFen: 4500,
          revision: 0,
          status: "ACTIVE",
          studentId: sitter.userId,
          taskId,
          updatedAt: now,
        });
      }

      const firstBidTaskId = bidTaskIds[0];

      if (firstBidTaskId === undefined) {
        throw new Error("missing seeded bid task");
      }

      const wonBidId = await ctx.db.insert("bids", {
        message: "中选报价",
        priceFen: 5000,
        revision: 0,
        status: "WON",
        studentId: sitter.userId,
        taskId: firstBidTaskId,
        updatedAt: now,
      });
      const wonOrderId = await ctx.db.insert(
        "orders",
        makeOrderDoc(firstBidTaskId, owner.userId, sitter.userId, {
          bidId: wonBidId,
          ownerName: "规模宠主",
          petId,
          petName: "大福",
          serviceDate,
          status: "PAID",
          studentName: "规模宠护",
        }),
      );

      await ctx.db.patch("tasks", firstBidTaskId, {
        orderId: wonOrderId,
        priceFen: 5000,
        status: "BOOKED",
        winnerBidId: wonBidId,
      });

      const orphanWinnerTaskId = await ctx.db.insert(
        "tasks",
        makeTaskDoc(owner.userId, {
          bidDeadlineAt: now + 3_600_000,
          budgetFen: 5500,
          community: "无单中标测试",
          mode: "bid",
          orderId: null,
          petId,
          petSnapshot: "大福",
          serviceDate,
          startAt: baseStartAt,
          status: "BOOKED",
          timeWindow: "09:00-10:00",
        }),
      );
      const orphanWinnerBidId = await ctx.db.insert("bids", {
        message: "仅bid无order",
        priceFen: 5200,
        revision: 0,
        status: "WON",
        studentId: sitter.userId,
        taskId: orphanWinnerTaskId,
        updatedAt: now,
      });

      await ctx.db.patch("tasks", orphanWinnerTaskId, {
        winnerBidId: orphanWinnerBidId,
      });

      return {
        directBiddingId,
        firstBidTaskId,
        orphanWinnerBidId,
        orphanWinnerTaskId,
        outOfRadiusTaskId,
      };
    });

    const available = await t.query(internal.orders.ops.listAvailableTasks, {
      now,
      studentId: sitter.userId,
    });

    expect(available).toHaveLength(50);
    expect(available[0]?.id).toBe(seeded.directBiddingId);
    expect(available.map((item) => item.id)).not.toContain(
      seeded.outOfRadiusTaskId,
    );
    expect(available[0]?.pricing).toBeDefined();

    const studentTasks = await t.query(internal.orders.ops.listStudentTasks, {
      now,
      studentId: sitter.userId,
    });

    expect(studentTasks).toHaveLength(50);
    expect(studentTasks[0]?.id).toBe(seeded.directBiddingId);
    expect(studentTasks[0]?.visits).toBeUndefined();
    expect(studentTasks[0]?.fulfillment).toBeUndefined();
    expect(studentTasks[0]?.pricing).toBeUndefined();
    const wonTaskItem = studentTasks.find(
      (item) => item.id === seeded.firstBidTaskId,
    );

    expect(wonTaskItem?.order?.status).toBe("PAID");
    expect(wonTaskItem?.myBid?.pricing).toBeUndefined();
    expect(wonTaskItem?.winner?.id).toBe(sitter.userId);
    expect(wonTaskItem?.winner?.rating).toBe(0);

    const ownerTasks = await t.query(internal.orders.ops.listOwnerTasks, {
      filter: "all",
      now,
      ownerId: owner.userId,
    });

    const ownerDirect = ownerTasks.find(
      (item) => item.id === seeded.directBiddingId,
    );
    const ownerWon = ownerTasks.find(
      (item) => item.id === seeded.firstBidTaskId,
    );
    const ownerOrphanWinner = ownerTasks.find(
      (item) => item.id === seeded.orphanWinnerTaskId,
    );

    expect(ownerDirect?.targetSitter?.id).toBe(sitter.userId);
    expect(ownerWon?.winner?.id).toBe(sitter.userId);
    expect(ownerWon?.winner?.rating).toBe(4.9);
    expect(ownerOrphanWinner?.winner?.id).toBe(sitter.userId);

    await t.run(async (ctx) => {
      await ctx.db.delete("bids", seeded.orphanWinnerBidId);
    });
    const ownerAfterDeletedBid = await t.query(
      internal.orders.ops.listOwnerTasks,
      {
        filter: "all",
        now,
        ownerId: owner.userId,
      },
    );
    const missingWinnerTask = ownerAfterDeletedBid.find(
      (item) => item.id === seeded.orphanWinnerTaskId,
    );

    expect(missingWinnerTask?.winner).toBeUndefined();
  });

  test("populates denormalized order search fields, falls back for legacy orders, clamps admin pagination, and batch-hydrates refunds", async () => {
    const now = Date.now();
    const serviceDate = getShanghaiDateString(now + 2 * DAY_MS);

    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t);
    const owner = await createTestUserSession(t, {
      now,
      user: { name: "赵星河", ownerVerified: true },
    });
    const sitter = await createTestUserSession(t, {
      now,
      user: {
        acceptedCategories: ["FEEDING"],
        name: "孙明月",
        ownerVerified: true,
        serviceLatitude: 39.9999,
        serviceLongitude: 116.327,
        serviceRadiusKm: 5,
        studentStatus: "VERIFIED",
        studentVerified: true,
      },
    });
    const petId = await createPet(t, owner.userId, "小年糕");

    expect(
      clampAdminPaginationOpts({ cursor: null, numItems: 500 }),
    ).toMatchObject({
      maximumRowsRead: 1000,
      numItems: 100,
    });
    expect(
      clampAdminPaginationOpts({
        cursor: null,
        maximumRowsRead: 50,
        numItems: Number.NaN,
      }),
    ).toMatchObject({
      maximumRowsRead: 50,
      numItems: 20,
    });
    expect(
      clampAdminPaginationOpts({
        cursor: null,
        maximumRowsRead: 5000,
        numItems: 0,
      }),
    ).toMatchObject({
      maximumRowsRead: 1000,
      numItems: 1,
    });
    expect(
      clampAdminPaginationOpts({
        cursor: null,
        maximumRowsRead: -5,
        numItems: 10,
      }),
    ).toMatchObject({
      maximumRowsRead: 1000,
      numItems: 10,
    });

    const emptyRefunds = await asAdmin.query(api.orders.admin.listRefunds, {
      paginationOpts: { cursor: null, numItems: 500 },
    });

    expect(emptyRefunds.page).toEqual([]);

    const published = await t.mutation(internal.orders.ops.publishTask, {
      addressDetail: "5号楼101",
      agreementAccepted: true,
      agreementItems: OWNER_ITEMS,
      agreementVersion: AGREEMENT_VERSION,
      bidDurationMinutes: 60,
      budgetFen: 8000,
      clientIp: "127.0.0.1",
      community: "朗润园南门",
      latitude: 39.9998,
      locationName: "朗润园南门",
      longitude: 116.3269,
      mode: "bid",
      note: "准时喂食",
      now,
      ownerId: owner.userId,
      petId,
      safetyConfirmed: true,
      serviceCategory: "FEEDING",
      serviceDate,
      services: ["喂食", "换水"],
      timeWindow: "09:00-10:00",
      userAgent: "TestAgent",
    });
    const bidView = await t.mutation(internal.orders.ops.submitBid, {
      agreementAccepted: true,
      agreementItems: SITTER_ITEMS,
      agreementVersion: AGREEMENT_VERSION,
      clientIp: "127.0.0.1",
      now: now + 1000,
      priceFen: 7500,
      studentId: sitter.userId,
      taskId: published.id,
      userAgent: "TestAgent",
    });
    const bidId = bidView.myBid?.id ?? "";
    const awarded = await t.mutation(internal.orders.ops.awardTask, {
      bidId,
      now: now + 2000,
      ownerId: owner.userId,
      taskId: published.id,
    });
    const newOrderId = awarded.order?.id;

    expect(newOrderId).toBeDefined();

    if (newOrderId === undefined) {
      throw new Error("missing awarded order id");
    }

    const storedOrder = await t.run(async (ctx) => {
      return await ctx.db.get("orders", newOrderId);
    });

    expect(storedOrder?.ownerName).toBe("赵星河");
    expect(storedOrder?.studentName).toBe("孙明月");
    expect(storedOrder?.petName).toBe("小年糕");

    const legacyOwnerId = await seedUser(
      t,
      {
        name: "历史老宠主",
        openId: "wx_legacy_owner",
        ownerVerified: true,
      },
      { useTriggers: false },
    );
    const legacySitterId = await seedUser(
      t,
      {
        name: "历史老宠护",
        openId: "wx_legacy_sitter",
        ownerVerified: true,
        studentStatus: "VERIFIED",
        studentVerified: true,
      },
      { useTriggers: false },
    );

    const legacy = await t.run(async (ctx) => {
      const legacyTaskId = await ctx.db.insert(
        "tasks",
        makeTaskDoc(legacyOwnerId, {
          community: "历史小区",
          petId: null,
          petSnapshot: "旧快照狸花",
          serviceDate,
          status: "BOOKED",
        }),
      );
      const legacyOrderId = await ctx.db.insert(
        "orders",
        makeOrderDoc(legacyTaskId, legacyOwnerId, legacySitterId, {
          community: "历史小区",
          petId: null,
          serviceDate,
          status: "PAID",
        }),
      );
      const orphanPaymentId = await ctx.db.insert("payments", {
        amountFen: 5000,
        lastError: "",
        orderId: legacyOrderId,
        outTradeNo: `trade_${legacyOrderId}`,
        paidAt: now,
        status: "PAID",
        updatedAt: now,
        wechatTransactionId: "wx_legacy",
      });
      const validRefundId = await ctx.db.insert("refunds", {
        amountFen: 5000,
        lastError: "",
        orderId: legacyOrderId,
        outRefundNo: `ref_valid_${legacyOrderId}`,
        paymentId: orphanPaymentId,
        reason: "运营取消",
        requestedBy: legacyOwnerId,
        reviewedBy: "",
        source: "ADMIN_CANCEL",
        status: "REQUESTED",
        succeededAt: null,
        totalFen: 5000,
        updatedAt: now,
      });
      const orphanRefundId = await ctx.db.insert("refunds", {
        amountFen: 5000,
        lastError: "",
        orderId: legacyOrderId,
        outRefundNo: `ref_orphan_${legacyOrderId}`,
        paymentId: orphanPaymentId,
        reason: "孤立测试",
        requestedBy: legacySitterId,
        reviewedBy: "",
        status: "FAILED",
        succeededAt: null,
        totalFen: 5000,
        updatedAt: now,
      });

      return { legacyOrderId, orphanPaymentId, orphanRefundId, validRefundId };
    });

    const searchByNewOwner = await asAdmin.query(api.orders.admin.listOrders, {
      paginationOpts: { cursor: null, numItems: 200 },
      search: "赵星河",
    });

    expect(searchByNewOwner.page.map((item) => item._id)).toEqual([newOrderId]);

    const searchByNewPet = await asAdmin.query(api.orders.admin.listOrders, {
      paginationOpts: { cursor: null, numItems: 10 },
      search: "小年糕",
    });

    expect(searchByNewPet.page.map((item) => item._id)).toEqual([newOrderId]);

    const searchByLegacyFallback = await asAdmin.query(
      api.orders.admin.listOrders,
      {
        paginationOpts: { cursor: null, numItems: 10 },
        search: "旧快照狸花",
      },
    );

    expect(searchByLegacyFallback.page.map((item) => item._id)).toEqual([
      legacy.legacyOrderId,
    ]);

    const searchNoMatch = await asAdmin.query(api.orders.admin.listOrders, {
      paginationOpts: { cursor: null, numItems: 10 },
      search: "完全不存在的关键字XYZ",
    });

    expect(searchNoMatch.page).toEqual([]);

    const refundsList = await asAdmin.query(api.orders.admin.listRefunds, {
      paginationOpts: { cursor: null, maximumRowsRead: 50, numItems: 200 },
    });

    expect(refundsList.page).toHaveLength(2);
    expect(refundsList.page[0]).toMatchObject({
      _id: legacy.validRefundId,
      orderStatus: "PAID",
      paymentStatus: "PAID",
      requesterName: "历史老宠主",
      source: "ADMIN_CANCEL",
    });

    await t.run(async (ctx) => {
      await ctx.db.delete("orders", legacy.legacyOrderId);
      await ctx.db.delete("payments", legacy.orphanPaymentId);
    });

    const orphanedRefunds = await asAdmin.query(api.orders.admin.listRefunds, {
      paginationOpts: { cursor: null, numItems: 10 },
      status: "FAILED",
    });

    expect(orphanedRefunds.page[0]).toMatchObject({
      _id: legacy.orphanRefundId,
      orderStatus: null,
      paymentStatus: null,
    });
  });

  test("enforces active bid cap, clamps cron batchSize <= 0, fixes >200 message visibility, and blocks messaging on closed/unpaid orders", async () => {
    vi.stubEnv("WECHAT_APP_ID", "wx_test_app");
    vi.stubEnv("WECHAT_APP_SECRET", "wx_test_secret");
    const now = Date.now();
    const serviceDate = getShanghaiDateString(now + 2 * DAY_MS);

    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t);
    const owner = await createTestUserSession(t, {
      now,
      user: {
        name: "消息宠主",
        openId: "wx_msg_owner",
        ownerVerified: true,
      },
    });
    const sitter = await createTestUserSession(t, {
      now,
      user: {
        acceptedCategories: ["FEEDING"],
        name: "消息宠护",
        openId: "wx_msg_sitter",
        ownerVerified: true,
        serviceLatitude: 39.9999,
        serviceLongitude: 116.327,
        serviceRadiusKm: 5,
        studentStatus: "VERIFIED",
        studentVerified: true,
      },
    });
    const extraSitter = await createTestUserSession(t, {
      now,
      user: {
        acceptedCategories: ["FEEDING"],
        name: "第51号宠护",
        openId: "wx_bidder_51",
        ownerVerified: true,
        serviceLatitude: 39.9999,
        serviceLongitude: 116.327,
        serviceRadiusKm: 5,
        studentStatus: "VERIFIED",
        studentVerified: true,
      },
    });
    const petId = await createPet(t, owner.userId, "年糕");

    await grantOrderNotifications(t, owner.userId, now, 10);
    await grantOrderNotifications(t, sitter.userId, now, 10);

    const task = await t.mutation(internal.orders.ops.publishTask, {
      addressDetail: "1号楼202",
      agreementAccepted: true,
      agreementItems: OWNER_ITEMS,
      agreementVersion: AGREEMENT_VERSION,
      bidDurationMinutes: 60,
      budgetFen: 8000,
      clientIp: "127.0.0.1",
      community: "燕园测试小区",
      latitude: 39.9998,
      locationName: "燕园北门",
      longitude: 116.3269,
      mode: "bid",
      note: "测试竞价上限",
      now,
      ownerId: owner.userId,
      petId,
      safetyConfirmed: true,
      serviceCategory: "FEEDING",
      serviceDate,
      services: ["喂食", "换水"],
      timeWindow: "09:00-10:00",
      userAgent: "TestAgent",
    });

    await t.mutation(internal.orders.ops.submitBid, {
      agreementAccepted: true,
      agreementItems: SITTER_ITEMS,
      agreementVersion: AGREEMENT_VERSION,
      clientIp: "127.0.0.1",
      message: "首报",
      now: now + 1000,
      priceFen: 7500,
      studentId: sitter.userId,
      taskId: task.id,
      userAgent: "TestAgent",
    });

    const extraBidderIds: Id<"users">[] = [];

    for (let i = 0; i < 49; i += 1) {
      extraBidderIds.push(
        await seedUser(
          t,
          {
            name: `并发报价员${String(i)}`,
            openId: `wx_bidder_${String(i)}`,
            ownerVerified: true,
            serviceLatitude: 39.9999,
            serviceLongitude: 116.327,
            serviceRadiusKm: 5,
            studentStatus: "VERIFIED",
            studentVerified: true,
          },
          { useTriggers: false },
        ),
      );
    }

    await t.run(async (rawCtx) => {
      const ctx = triggers.wrapDB(rawCtx);

      for (const [i, bidderId] of extraBidderIds.entries()) {
        await ctx.db.insert("bids", {
          message: `报价${String(i)}`,
          priceFen: 7600,
          revision: 0,
          status: "ACTIVE",
          studentId: bidderId,
          taskId: task.id,
          updatedAt: now,
        });
      }
    });

    await expectAppError(
      t.mutation(internal.orders.ops.submitBid, {
        agreementAccepted: true,
        agreementItems: SITTER_ITEMS,
        agreementVersion: AGREEMENT_VERSION,
        clientIp: "127.0.0.1",
        message: "挤不进去",
        now: now + 2000,
        priceFen: 7000,
        studentId: extraSitter.userId,
        taskId: task.id,
        userAgent: "TestAgent",
      }),
      "CONFLICT",
      "报价人数已满",
    );

    const revised = await t.mutation(internal.orders.ops.submitBid, {
      agreementAccepted: true,
      agreementItems: SITTER_ITEMS,
      agreementVersion: AGREEMENT_VERSION,
      clientIp: "127.0.0.1",
      message: "已有报价可修改",
      now: now + 3000,
      priceFen: 7200,
      studentId: sitter.userId,
      taskId: task.id,
      userAgent: "TestAgent",
    });

    expect(revised.myBid?.priceFen).toBe(7200);
    expect(revised.myBid?.revision).toBe(1);

    const awarded = await t.mutation(internal.orders.ops.awardTask, {
      bidId: revised.myBid?.id ?? "",
      now: now + 4000,
      ownerId: owner.userId,
      taskId: task.id,
    });
    const orderId = awarded.order?.id;

    if (orderId === undefined) {
      throw new Error("missing order id");
    }

    await expectAppError(
      t.mutation(internal.orders.ops.sendOrderMessage, {
        content: "未支付不能聊",
        now,
        orderId,
        senderId: owner.userId,
      }),
      "CONFLICT",
      "暂不支持发送消息",
    );

    for (const blockedStatus of ["CANCELLED", "REFUNDED"] as const) {
      await t.run(async (ctx) => {
        await ctx.db.patch("orders", orderId, { status: blockedStatus });
      });
      await expectAppError(
        t.mutation(internal.orders.ops.sendOrderMessage, {
          content: "关闭订单不能聊",
          now,
          orderId,
          senderId: sitter.userId,
        }),
        "CONFLICT",
        "暂不支持发送消息",
      );
    }

    await t.run(async (ctx) => {
      await ctx.db.patch("orders", orderId, {
        paidAt: now + 5000,
        status: "PAID",
      });
    });

    const ownerSent = await t.mutation(internal.orders.ops.sendOrderMessage, {
      content: "门禁密码是1234",
      now,
      orderId,
      senderId: owner.userId,
    });

    expect(ownerSent.senderRole).toBe("OWNER");
    expect(await countNotificationDeliveries(t, "ORDER_MESSAGE")).toBe(1);

    await t.run(async (ctx) => {
      for (let i = 2; i <= 204; i += 1) {
        await ctx.db.insert("orderMessages", {
          content: `msg-${String(i)}`,
          imageStorageId: null,
          imageUrl: "",
          orderId,
          senderId: i % 2 === 0 ? sitter.userId : owner.userId,
          senderRole: i % 2 === 0 ? "SITTER" : "OWNER",
          taskId: task.id,
        });
      }
    });

    const sitterSent = await t.mutation(internal.orders.ops.sendOrderMessage, {
      content: "msg-205",
      now,
      orderId,
      senderId: sitter.userId,
    });

    expect(sitterSent.senderRole).toBe("SITTER");
    expect(await countNotificationDeliveries(t, "ORDER_MESSAGE")).toBe(2);

    const clampedMaxMessages = await t.query(
      internal.orders.ops.listOrderMessages,
      {
        limit: 500,
        orderId,
        viewerId: owner.userId,
      },
    );

    expect(clampedMaxMessages).toHaveLength(200);
    expect(clampedMaxMessages[0]?.content).toBe("msg-6");
    expect(clampedMaxMessages.at(-1)?.content).toBe("msg-205");

    const defaultMessages = await t.query(
      internal.orders.ops.listOrderMessages,
      {
        limit: 0,
        orderId,
        viewerId: sitter.userId,
      },
    );

    expect(defaultMessages).toHaveLength(100);
    expect(defaultMessages[0]?.content).toBe("msg-106");
    expect(defaultMessages.at(-1)?.content).toBe("msg-205");

    const nanLimitMessages = await t.query(
      internal.orders.ops.listOrderMessages,
      {
        limit: Number.NaN,
        orderId,
        viewerId: owner.userId,
      },
    );

    expect(nanLimitMessages).toHaveLength(100);

    const adminDetail = await asAdmin.query(api.orders.admin.getOrder, {
      id: orderId,
    });

    expect(adminDetail?.messages).toHaveLength(200);
    expect(adminDetail?.messages[0]?.content).toBe("msg-6");
    expect(adminDetail?.messages.at(-1)?.content).toBe("msg-205");

    await t.run(async (ctx) => {
      await ctx.db.patch("orders", orderId, { status: "COMPLETED" });
      await ctx.db.insert("orderMessages", {
        content: "系统消息",
        imageStorageId: null,
        imageUrl: "",
        orderId,
        senderId: extraSitter.userId,
        senderRole: "OWNER",
        taskId: task.id,
      });
    });

    const withFallbackSender = await t.query(
      internal.orders.ops.listOrderMessages,
      {
        limit: 1,
        orderId,
        viewerId: owner.userId,
      },
    );

    expect(withFallbackSender[0]?.senderName).toBe("");

    const postCompletionMsg = await t.mutation(
      internal.orders.ops.sendOrderMessage,
      {
        content: "感谢照顾",
        now,
        orderId,
        senderId: owner.userId,
      },
    );

    expect(postCompletionMsg.content).toBe("感谢照顾");

    const cronSeedTime = now + 10_000;

    await t.run(async (rawCtx) => {
      const ctx = triggers.wrapDB(rawCtx);

      for (let i = 0; i < 2; i += 1) {
        await ctx.db.insert(
          "tasks",
          makeTaskDoc(owner.userId, {
            bidDeadlineAt: cronSeedTime - 1000,
            community: `过期竞价${String(i)}`,
            serviceDate,
            status: "BIDDING",
          }),
        );

        const autoTaskId = await ctx.db.insert(
          "tasks",
          makeTaskDoc(owner.userId, {
            community: `自动确认${String(i)}`,
            serviceDate,
            status: "PENDING_CONFIRM",
          }),
        );
        const autoOrderId = await ctx.db.insert(
          "orders",
          makeOrderDoc(autoTaskId, owner.userId, sitter.userId, {
            autoConfirmAt: cronSeedTime - 1000,
            community: `自动确认${String(i)}`,
            serviceDate,
            status: "PENDING_CONFIRM",
          }),
        );

        await ctx.db.patch("tasks", autoTaskId, { orderId: autoOrderId });
        if (i === 0) {
          await ctx.db.insert("taskVisits", {
            arriveDistanceM: 0,
            arrivePhotoStorageId: null,
            arrivePhotoUrl: "",
            checkInAt: cronSeedTime - 100_000,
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
            orderId: autoOrderId,
            photoStorageIds: [],
            photoUrls: [],
            status: "IN_SERVICE",
            taskId: autoTaskId,
            timeWindow: "09:00-10:00",
            visitDate: serviceDate,
          });
        }

        await createFrozenSettlementTx(ctx, {
          now: cronSeedTime - 5000,
          orderId: autoOrderId,
        });
      }
    });

    vi.setSystemTime(cronSeedTime);

    const expireZero = await t.mutation(
      internal.orders.ops.expireBiddingTasks,
      { batchSize: 0 },
    );

    expect(expireZero).toEqual({ expired: 1, hasMore: true });

    const expireNegative = await t.mutation(
      internal.orders.ops.expireBiddingTasks,
      { batchSize: -10 },
    );

    expect(expireNegative).toEqual({ expired: 1, hasMore: false });

    const autoZero = await t.mutation(internal.orders.ops.autoConfirmOrders, {
      batchSize: 0,
    });

    expect(autoZero).toEqual({ confirmed: 1, hasMore: true, skipped: 0 });

    const autoNegative = await t.mutation(
      internal.orders.ops.autoConfirmOrders,
      { batchSize: -5 },
    );

    expect(autoNegative).toEqual({ confirmed: 1, hasMore: false, skipped: 0 });
  });

  test("suppresses duplicate notifications on idempotent checkIn/complete/confirm, short-circuits no-op patches, and serves GET /v1/meta directly", async () => {
    vi.stubEnv("STRICT_FULFILLMENT", "false");
    vi.stubEnv("WECHAT_APP_ID", "wx_test_app");
    vi.stubEnv("WECHAT_APP_SECRET", "wx_test_secret");

    const now = Date.now();
    const serviceDate = getShanghaiDateString(now + 2 * DAY_MS);
    const day1Start =
      parseShanghaiDateTimeMs(serviceDate, "09:00-10:00") ?? now + 2 * DAY_MS;
    const day2Start = day1Start + DAY_MS;

    const t = createTestConvex();
    const owner = await createTestUserSession(t, {
      now,
      user: {
        name: "幂等宠主",
        openId: "wx_idem_owner",
        ownerVerified: true,
      },
    });
    const sitter = await createTestUserSession(t, {
      now,
      user: {
        acceptedCategories: ["FEEDING"],
        name: "幂等宠护",
        openId: "wx_idem_sitter",
        ownerVerified: true,
        serviceLatitude: 39.9999,
        serviceLongitude: 116.327,
        serviceRadiusKm: 5,
        studentStatus: "VERIFIED",
        studentVerified: true,
      },
    });
    const petId = await createPet(t, owner.userId, "麻薯");

    await grantOrderNotifications(t, owner.userId, now, 10);
    await grantOrderNotifications(t, sitter.userId, now, 10);

    const http = createTestHttpClient(t);
    const metaRes = await http.get("/v1/meta", { token: owner.token });

    expect(metaRes.status).toBe(200);
    expect(metaRes.json).toMatchObject({
      data: {
        budgetMaxFen: 200_000,
        budgetMinFen: 3000,
        communities: [],
        feeRateBasisPoints: 1500,
        paymentTimeoutMinutes: 10,
      },
    });

    const task = await t.mutation(internal.orders.ops.publishTask, {
      addressDetail: "2号楼302",
      agreementAccepted: true,
      agreementItems: OWNER_ITEMS,
      agreementVersion: AGREEMENT_VERSION,
      bidDurationMinutes: 60,
      budgetFen: 8000,
      clientIp: "127.0.0.1",
      community: "朗润园二期",
      latitude: 39.9998,
      locationName: "朗润园西门",
      longitude: 116.3269,
      mode: "bid",
      note: "两日照护",
      now,
      ownerId: owner.userId,
      petId,
      safetyConfirmed: true,
      serviceCategory: "FEEDING",
      serviceDate,
      services: ["喂食", "换水", "拍照反馈"],
      timeWindow: "09:00-10:00",
      userAgent: "TestAgent",
      visitDays: 2,
    });
    const bidView = await t.mutation(internal.orders.ops.submitBid, {
      agreementAccepted: true,
      agreementItems: SITTER_ITEMS,
      agreementVersion: AGREEMENT_VERSION,
      clientIp: "127.0.0.1",
      now: now + 1000,
      priceFen: 7000,
      studentId: sitter.userId,
      taskId: task.id,
      userAgent: "TestAgent",
    });
    const awarded = await t.mutation(internal.orders.ops.awardTask, {
      bidId: bidView.myBid?.id ?? "",
      now: now + 2000,
      ownerId: owner.userId,
      taskId: task.id,
    });
    const orderId = awarded.order?.id;

    if (orderId === undefined) {
      throw new Error("missing order id");
    }

    await t.run(async (ctx) => {
      await ctx.db.patch("orders", orderId, {
        paidAt: now + 3000,
        status: "PAID",
      });
      await ctx.db.patch("tasks", task.id, { status: "BOOKED" });
      await createFrozenSettlementTx(ctx, { now: now + 3000, orderId });
    });

    const photo1 = await createUpload(t, sitter.userId, "p1.jpg");
    const photo2 = await createUpload(t, sitter.userId, "p2.jpg");

    await t.mutation(internal.orders.ops.checkIn, {
      dayIndex: 1,
      now: day1Start,
      orderId,
      studentId: sitter.userId,
    });
    await t.mutation(internal.orders.ops.checkIn, {
      dayIndex: 1,
      now: day1Start + 1000,
      orderId,
      studentId: sitter.userId,
    });

    expect(await countNotificationDeliveries(t, "ORDER_CHECKED_IN")).toBe(1);

    await t.mutation(internal.orders.ops.updateVisitChecklist, {
      checklistDone: ["喂食", "换水"],
      dayIndex: 1,
      now: day1Start + 2000,
      orderId,
      studentId: sitter.userId,
    });
    const unchangedChecklist = await t.mutation(
      internal.orders.ops.updateVisitChecklist,
      {
        checklistDone: ["喂食", "换水"],
        dayIndex: 1,
        now: day1Start + 3000,
        orderId,
        studentId: sitter.userId,
      },
    );

    expect(unchangedChecklist.visits?.[0]?.checklistDone).toEqual([
      "喂食",
      "换水",
    ]);

    const modifiedSameLen = await t.mutation(
      internal.orders.ops.updateVisitChecklist,
      {
        checklistDone: ["喂食", "拍照反馈"],
        dayIndex: 1,
        now: day1Start + 4000,
        orderId,
        studentId: sitter.userId,
      },
    );

    expect(modifiedSameLen.visits?.[0]?.checklistDone).toEqual([
      "喂食",
      "拍照反馈",
    ]);

    await t.mutation(internal.orders.ops.completeOrder, {
      dayIndex: 1,
      now: day1Start + 25 * 60 * 1000,
      orderId,
      photos: [photo1, photo2],
      studentId: sitter.userId,
    });
    await t.mutation(internal.orders.ops.completeOrder, {
      dayIndex: 1,
      now: day1Start + 26 * 60 * 1000,
      orderId,
      photos: [photo1, photo2],
      studentId: sitter.userId,
    });

    expect(await countNotificationDeliveries(t, "VISIT_COMPLETED")).toBe(1);

    await t.mutation(internal.orders.ops.checkIn, {
      dayIndex: 2,
      now: day2Start,
      orderId,
      studentId: sitter.userId,
    });

    expect(await countNotificationDeliveries(t, "ORDER_CHECKED_IN")).toBe(2);

    await t.mutation(internal.orders.ops.completeOrder, {
      dayIndex: 2,
      now: day2Start + 25 * 60 * 1000,
      orderId,
      photos: [photo1, photo2],
      studentId: sitter.userId,
    });
    await t.mutation(internal.orders.ops.completeOrder, {
      dayIndex: 2,
      now: day2Start + 26 * 60 * 1000,
      orderId,
      photos: [photo1, photo2],
      studentId: sitter.userId,
    });

    expect(await countNotificationDeliveries(t, "ORDER_COMPLETED")).toBe(1);

    await t.mutation(internal.orders.ops.checkIn, {
      dayIndex: 2,
      now: day2Start + 27 * 60 * 1000,
      orderId,
      studentId: sitter.userId,
    });

    expect(await countNotificationDeliveries(t, "ORDER_CHECKED_IN")).toBe(2);

    await t.mutation(internal.orders.ops.confirmOrder, {
      now: day2Start + 30 * 60 * 1000,
      orderId,
      ownerId: owner.userId,
    });
    await t.mutation(internal.orders.ops.confirmOrder, {
      now: day2Start + 31 * 60 * 1000,
      orderId,
      ownerId: owner.userId,
    });

    expect(await countNotificationDeliveries(t, "ORDER_CONFIRMED")).toBe(1);

    const noOpTask = await t.mutation(internal.orders.ops.publishTask, {
      addressDetail: "3号楼102",
      agreementAccepted: true,
      agreementItems: OWNER_ITEMS,
      agreementVersion: AGREEMENT_VERSION,
      bidDurationMinutes: 60,
      budgetFen: 6000,
      clientIp: "127.0.0.1",
      community: "朗润园三期",
      latitude: 39.9998,
      locationName: "朗润园北门",
      longitude: 116.3269,
      mode: "bid",
      note: "测试幂等取消",
      now,
      ownerId: owner.userId,
      petId,
      safetyConfirmed: true,
      serviceCategory: "FEEDING",
      serviceDate,
      services: ["喂食", "换水"],
      timeWindow: "12:00-13:00",
      userAgent: "TestAgent",
    });
    const noOpBid = await t.mutation(internal.orders.ops.submitBid, {
      agreementAccepted: true,
      agreementItems: SITTER_ITEMS,
      agreementVersion: AGREEMENT_VERSION,
      clientIp: "127.0.0.1",
      now: now + 1000,
      priceFen: 5500,
      studentId: sitter.userId,
      taskId: noOpTask.id,
      userAgent: "TestAgent",
    });
    const noOpAwarded = await t.mutation(internal.orders.ops.awardTask, {
      bidId: noOpBid.myBid?.id ?? "",
      now: now + 2000,
      ownerId: owner.userId,
      taskId: noOpTask.id,
    });
    const noOpOrderId = noOpAwarded.order?.id;

    if (noOpOrderId === undefined) {
      throw new Error("missing no-op order id");
    }

    await t.run(async (ctx) => {
      await ctx.db.patch("orders", noOpOrderId, {
        autoConfirmAt: null,
        status: "CANCELLED",
      });
      for await (const visit of ctx.db
        .query("taskVisits")
        .withIndex("by_task_id_and_day_index", (q) =>
          q.eq("taskId", noOpTask.id),
        )) {
        await ctx.db.patch("taskVisits", visit._id, { orderId: null });
      }
    });

    const reopenedAlreadyCancelled = await t.mutation(
      internal.orders.ops.reopenTask,
      {
        now: now + 5000,
        ownerId: owner.userId,
        taskId: noOpTask.id,
      },
    );

    expect(reopenedAlreadyCancelled.task.status).toBe("BIDDING");

    await t.run(async (ctx) => {
      await ctx.db.delete("orders", noOpOrderId);
      await ctx.db.patch("tasks", noOpTask.id, {
        orderId: noOpOrderId,
        status: "PENDING_PAYMENT",
      });
    });

    const cancelledDeletedOrder = await t.mutation(
      internal.orders.ops.cancelTask,
      {
        now: now + 6000,
        ownerId: owner.userId,
        taskId: noOpTask.id,
      },
    );

    expect(cancelledDeletedOrder.task.status).toBe("CANCELLED");
  });
});
