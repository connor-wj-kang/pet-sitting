import { describe, expect, test, vi } from "vitest";

import type { Id } from "../_generated/dataModel";
import type { TestConvexInstance } from "../test.setup";
import type { TaskView } from "./model";

import { internal } from "../_generated/api";
import {
  AGREEMENT_VERSION,
  OWNER_REQUIRED_ITEMS,
  SITTER_REQUIRED_ITEMS,
} from "../legal/model";
import { encodeGeohash } from "../lib/geo";
import { getShanghaiDateString, parseShanghaiDateTimeMs } from "../lib/time";
import { createFrozenSettlementTx } from "../marketplace/model";
import {
  createTestConvex,
  createTestHttpClient,
  createTestUserSession,
  makeOrderDoc,
  makeTaskDoc,
} from "../test.setup";

const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const OWNER_ITEMS = OWNER_REQUIRED_ITEMS.map((item) => item.code);
const SITTER_ITEMS = SITTER_REQUIRED_ITEMS.map((item) => item.code);
const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const TASK_LAT = 39.9998;
const TASK_LNG = 116.3269;

const expectOkData = <T>(response: { json: unknown; status: number }): T => {
  expect(response.status).toBe(200);
  const body = response.json as { data: T };

  return body.data;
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
      flags: ["亲人", "需喂药"],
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

const setupUsersAndTask = async (
  t: TestConvexInstance,
  now: number,
  options: {
    mode?: "bid" | "direct";
    serviceDate: string;
    visitDays: number;
  },
) => {
  const owner = await createTestUserSession(t, {
    now,
    user: { name: "日程宠主", ownerVerified: true },
  });
  const winner = await createTestUserSession(t, {
    now,
    user: {
      acceptedCategories: ["FEEDING"],
      name: "中选宠护",
      ownerVerified: true,
      serviceLatitude: 39.9999,
      serviceLongitude: 116.327,
      serviceRadiusKm: 5,
      studentStatus: "VERIFIED",
      studentVerified: true,
    },
  });
  const otherSitter = await createTestUserSession(t, {
    now,
    user: {
      acceptedCategories: ["FEEDING"],
      name: "未中选宠护",
      ownerVerified: true,
      serviceLatitude: 39.9999,
      serviceLongitude: 116.327,
      serviceRadiusKm: 5,
      studentStatus: "VERIFIED",
      studentVerified: true,
    },
  });
  const petId = await createPet(t, owner.userId, "奶糖");
  const task = await t.mutation(internal.orders.ops.publishTask, {
    addressDetail: "8号楼3单元1202",
    agreementAccepted: true,
    agreementItems: OWNER_ITEMS,
    agreementVersion: AGREEMENT_VERSION,
    bidDurationMinutes: 60,
    budgetFen: 9000,
    clientIp: "127.0.0.1",
    community: "海淀·朗润园",
    latitude: TASK_LAT,
    locationName: "朗润园西门",
    longitude: TASK_LNG,
    mode: options.mode ?? "bid",
    note: "请按清单照护",
    now,
    ownerId: owner.userId,
    petId,
    petIds: [petId],
    safetyConfirmed: true,
    serviceCategory: "FEEDING",
    serviceDate: options.serviceDate,
    services: ["喂食", "换水", "拍照反馈"],
    ...(options.mode === "direct" ? { targetSitterId: winner.userId } : {}),
    timeWindow: "09:00-10:00",
    userAgent: "TestAgent",
    visitDays: options.visitDays,
  });

  return { otherSitter, owner, petId, task, winner };
};

describe("student tasks schedule visits, navigation coordinates, and order coverage", () => {
  test("hydrates per-day visits on GET /v1/student/tasks across BOOKED, IN_SERVICE, PENDING_CONFIRM, COMPLETED, SETTLED, DISPUTED, and REFUNDING with detail-view parity", async () => {
    vi.stubEnv("STRICT_FULFILLMENT", "true");
    const baseNow = Date.now();
    const day1Date = getShanghaiDateString(baseNow + 2 * DAY_MS);
    const day2Date = getShanghaiDateString(baseNow + 3 * DAY_MS);
    const day3Date = getShanghaiDateString(baseNow + 4 * DAY_MS);
    const day1Start = parseShanghaiDateTimeMs(day1Date, "09:00-10:00");
    const day2Start = parseShanghaiDateTimeMs(day2Date, "09:00-10:00");
    const day3Start = parseShanghaiDateTimeMs(day3Date, "09:00-10:00");

    if (day1Start === null || day2Start === null || day3Start === null) {
      throw new Error("failed to parse Shanghai visit timestamps");
    }

    const t = createTestConvex();
    const http = createTestHttpClient(t);
    const { owner, task, winner } = await setupUsersAndTask(t, baseNow, {
      serviceDate: day1Date,
      visitDays: 3,
    });

    const bid = await t.mutation(internal.orders.ops.submitBid, {
      agreementAccepted: true,
      agreementItems: SITTER_ITEMS,
      agreementVersion: AGREEMENT_VERSION,
      clientIp: "127.0.0.1",
      now: baseNow + 1000,
      priceFen: 8500,
      studentId: winner.userId,
      taskId: task.id,
      userAgent: "TestAgent",
    });
    const bidId = bid.myBid?.id ?? "";
    const awarded = await t.mutation(internal.orders.ops.awardTask, {
      bidId,
      now: baseNow + 2000,
      ownerId: owner.userId,
      taskId: task.id,
    });
    const orderId = awarded.orderId as Id<"orders">;

    await markPaid(t, orderId, baseNow + 3000);

    vi.setSystemTime(baseNow + 4000);
    const bookedList = expectOkData<TaskView[]>(
      await http.get("/v1/student/tasks", { token: winner.token }),
    );
    const bookedItem = bookedList.find((item) => item.id === task.id);

    expect(bookedItem?.status).toBe("BOOKED");
    expect(bookedItem?.latitude).toBe(TASK_LAT);
    expect(bookedItem?.longitude).toBe(TASK_LNG);
    expect(bookedItem?.addressDetail).toBe("8号楼3单元1202");
    expect(bookedItem?.locationName).toBe("朗润园西门");
    expect(bookedItem?.fulfillment).toBeUndefined();
    expect(bookedItem?.visits).toHaveLength(3);
    expect(bookedItem?.visits?.map((visit) => visit.dayIndex)).toEqual([
      1, 2, 3,
    ]);
    expect(bookedItem?.visits?.map((visit) => visit.visitDate)).toEqual([
      day1Date,
      day2Date,
      day3Date,
    ]);
    expect(bookedItem?.visits?.map((visit) => visit.timeWindow)).toEqual([
      "09:00-10:00",
      "09:00-10:00",
      "09:00-10:00",
    ]);
    expect(bookedItem?.visits?.map((visit) => visit.status)).toEqual([
      "PENDING",
      "PENDING",
      "PENDING",
    ]);
    expect(
      bookedItem?.visits?.every((visit) => visit.orderId === orderId),
    ).toBe(true);

    const arrivePhoto = await createUpload(t, winner.userId, "door.jpg");
    const leavePhoto = await createUpload(t, winner.userId, "lock.jpg");
    const photo1 = await createUpload(t, winner.userId, "feed1.jpg");
    const photo2 = await createUpload(t, winner.userId, "feed2.jpg");

    vi.setSystemTime(day1Start);
    await t.mutation(internal.orders.ops.checkIn, {
      arrivePhoto,
      dayIndex: 1,
      latitude: 39.9999,
      longitude: 116.327,
      now: day1Start,
      orderId,
      studentId: winner.userId,
    });

    vi.setSystemTime(day1Start + 25 * MINUTE_MS);
    await t.mutation(internal.orders.ops.completeOrder, {
      checklistDone: ["喂食", "换水"],
      dayIndex: 1,
      leaveLatitude: 39.9999,
      leaveLongitude: 116.327,
      leavePhoto,
      now: day1Start + 25 * MINUTE_MS,
      orderId,
      photos: [photo1, photo2],
      studentId: winner.userId,
    });

    vi.setSystemTime(day2Start);
    await t.mutation(internal.orders.ops.checkIn, {
      arrivePhoto,
      dayIndex: 2,
      latitude: 39.9999,
      longitude: 116.327,
      now: day2Start,
      orderId,
      studentId: winner.userId,
    });

    const inServiceNow = day2Start + 5 * MINUTE_MS;
    vi.setSystemTime(inServiceNow);
    const inServiceList = expectOkData<TaskView[]>(
      await http.get("/v1/student/tasks", { token: winner.token }),
    );
    const inServiceItem = inServiceList.find((item) => item.id === task.id);
    const inServiceDetail = await t.query(internal.orders.ops.getOrder, {
      now: inServiceNow,
      orderId,
      role: "student",
      viewerId: winner.userId,
    });

    expect(inServiceItem?.status).toBe("IN_SERVICE");
    expect(inServiceItem?.latitude).toBe(TASK_LAT);
    expect(inServiceItem?.longitude).toBe(TASK_LNG);
    expect(inServiceItem?.fulfillment).toBeUndefined();
    expect(inServiceItem?.visits).toEqual(inServiceDetail.visits);
    expect(inServiceItem?.visits?.[0]?.status).toBe("COMPLETED");
    expect(inServiceItem?.visits?.[0]?.checkInAt).toBe(
      new Date(day1Start).toISOString(),
    );
    expect(inServiceItem?.visits?.[0]?.completedAt).toBe(
      new Date(day1Start + 25 * MINUTE_MS).toISOString(),
    );
    expect(inServiceItem?.visits?.[0]?.durationSeconds).toBe(25 * 60);
    expect(inServiceItem?.visits?.[0]?.arrivePhoto).toBeTruthy();
    expect(inServiceItem?.visits?.[0]?.leavePhoto).toBeTruthy();
    expect(inServiceItem?.visits?.[0]?.photos).toHaveLength(2);
    expect(inServiceItem?.visits?.[0]?.checklistDone).toEqual(["喂食", "换水"]);
    expect(inServiceItem?.visits?.[1]?.status).toBe("IN_SERVICE");
    expect(inServiceItem?.visits?.[1]?.checkInAt).toBe(
      new Date(day2Start).toISOString(),
    );
    expect(inServiceItem?.visits?.[1]?.durationSeconds).toBe(5 * 60);
    expect(inServiceItem?.visits?.[2]?.status).toBe("PENDING");

    vi.setSystemTime(day2Start + 25 * MINUTE_MS);
    await t.mutation(internal.orders.ops.completeOrder, {
      checklistDone: ["喂食", "换水", "拍照反馈"],
      dayIndex: 2,
      leaveLatitude: 39.9999,
      leaveLongitude: 116.327,
      leavePhoto,
      now: day2Start + 25 * MINUTE_MS,
      orderId,
      photos: [photo1, photo2],
      studentId: winner.userId,
    });

    vi.setSystemTime(day3Start);
    await t.mutation(internal.orders.ops.checkIn, {
      arrivePhoto,
      dayIndex: 3,
      latitude: 39.9999,
      longitude: 116.327,
      now: day3Start,
      orderId,
      studentId: winner.userId,
    });

    const day3DoneAt = day3Start + 25 * MINUTE_MS;
    vi.setSystemTime(day3DoneAt);
    await t.mutation(internal.orders.ops.completeOrder, {
      checklistDone: ["喂食", "换水", "拍照反馈"],
      dayIndex: 3,
      leaveLatitude: 39.9999,
      leaveLongitude: 116.327,
      leavePhoto,
      now: day3DoneAt,
      orderId,
      photos: [photo1, photo2],
      studentId: winner.userId,
    });

    const pendingConfirmList = expectOkData<TaskView[]>(
      await http.get("/v1/student/tasks", { token: winner.token }),
    );
    const pendingConfirmItem = pendingConfirmList.find(
      (item) => item.id === task.id,
    );

    expect(pendingConfirmItem?.status).toBe("PENDING_CONFIRM");
    expect(pendingConfirmItem?.latitude).toBe(TASK_LAT);
    expect(pendingConfirmItem?.longitude).toBe(TASK_LNG);
    expect(pendingConfirmItem?.visits?.map((visit) => visit.status)).toEqual([
      "COMPLETED",
      "COMPLETED",
      "COMPLETED",
    ]);

    const confirmedAt = day3DoneAt + 5 * MINUTE_MS;
    vi.setSystemTime(confirmedAt);
    await t.mutation(internal.orders.ops.confirmOrder, {
      now: confirmedAt,
      orderId,
      ownerId: owner.userId,
    });

    const completedList = expectOkData<TaskView[]>(
      await http.get("/v1/student/tasks", { token: winner.token }),
    );
    const completedItem = completedList.find((item) => item.id === task.id);

    expect(completedItem?.status).toBe("COMPLETED");
    expect(completedItem?.latitude).toBe(TASK_LAT);
    expect(completedItem?.longitude).toBe(TASK_LNG);
    expect(completedItem?.visits).toHaveLength(3);

    await t.run(async (ctx) => {
      await ctx.db.patch("orders", orderId, { status: "SETTLED" });
      await ctx.db.patch("tasks", task.id, { status: "SETTLED" });
    });
    const settledList = expectOkData<TaskView[]>(
      await http.get("/v1/student/tasks", { token: winner.token }),
    );
    const settledItem = settledList.find((item) => item.id === task.id);

    expect(settledItem?.status).toBe("SETTLED");
    expect(settledItem?.latitude).toBe(TASK_LAT);
    expect(settledItem?.longitude).toBe(TASK_LNG);
    expect(settledItem?.visits).toHaveLength(3);

    await t.run(async (ctx) => {
      await ctx.db.patch("orders", orderId, { status: "DISPUTED" });
      await ctx.db.patch("tasks", task.id, { status: "DISPUTED" });
    });
    const disputedList = expectOkData<TaskView[]>(
      await http.get("/v1/student/tasks", { token: winner.token }),
    );
    const disputedItem = disputedList.find((item) => item.id === task.id);

    expect(disputedItem?.status).toBe("DISPUTED");
    expect(disputedItem?.latitude).toBe(TASK_LAT);
    expect(disputedItem?.longitude).toBe(TASK_LNG);
    expect(disputedItem?.visits).toHaveLength(3);

    await t.run(async (ctx) => {
      await ctx.db.patch("orders", orderId, { status: "REFUNDING" });
      await ctx.db.patch("tasks", task.id, { status: "REFUNDING" });
    });
    const refundingList = expectOkData<TaskView[]>(
      await http.get("/v1/student/tasks", { token: winner.token }),
    );
    const refundingItem = refundingList.find((item) => item.id === task.id);

    expect(refundingItem?.status).toBe("REFUNDING");
    expect(refundingItem?.visits).toHaveLength(3);
    expect(refundingItem?.visits?.map((visit) => visit.dayIndex)).toEqual([
      1, 2, 3,
    ]);
    expect(refundingItem?.latitude).toBeNull();
    expect(refundingItem?.longitude).toBeNull();
    expect(refundingItem?.addressDetail).toBeUndefined();
    expect(refundingItem?.locationName).toBeUndefined();
    expect(refundingItem?.photos).toEqual([]);
    expect(refundingItem?.fulfillment).toBeUndefined();

    const refundingDetail = expectOkData<TaskView>(
      await http.get(`/v1/orders/${orderId}?role=student`, {
        token: winner.token,
      }),
    );

    expect(refundingDetail.visits).toHaveLength(3);
    expect(refundingDetail.latitude).toBeNull();
    expect(refundingDetail.longitude).toBeNull();
    expect(refundingDetail.addressDetail).toBeUndefined();
    expect(refundingDetail.fulfillment).toBeUndefined();

    await t.run(async (ctx) => {
      await ctx.db.patch("orders", orderId, { status: "REFUNDED" });
      await ctx.db.patch("tasks", task.id, { status: "CANCELLED" });
    });
    const refundedList = expectOkData<TaskView[]>(
      await http.get("/v1/student/tasks", { token: winner.token }),
    );
    const refundedItem = refundedList.find((item) => item.id === task.id);

    expect(refundedItem?.visits).toBeUndefined();
    expect(refundedItem?.latitude).toBeNull();
    expect(refundedItem?.longitude).toBeNull();
    expect(refundedItem?.addressDetail).toBeUndefined();
    expect(refundedItem?.fulfillment).toBeUndefined();
  });

  test("gates latitude and longitude strictly on canSeeAddress across public hall, bidding, unpaid, non-winner, historical, owner, and invalid coords", async () => {
    const baseNow = Date.now();
    const serviceDate = getShanghaiDateString(baseNow + 2 * DAY_MS);

    const t = createTestConvex();
    const http = createTestHttpClient(t);
    const { otherSitter, owner, task, winner } = await setupUsersAndTask(
      t,
      baseNow,
      {
        serviceDate,
        visitDays: 2,
      },
    );

    const ownerList = expectOkData<TaskView[]>(
      await http.get("/v1/owner/tasks?filter=all", { token: owner.token }),
    );
    const ownerItem = ownerList.find((item) => item.id === task.id);

    expect(ownerItem?.latitude).toBe(TASK_LAT);
    expect(ownerItem?.longitude).toBe(TASK_LNG);
    expect(ownerItem?.addressDetail).toBe("8号楼3单元1202");

    const availableList = expectOkData<TaskView[]>(
      await http.get("/v1/student/tasks/available", { token: winner.token }),
    );
    const hallItem = availableList.find((item) => item.id === task.id);

    expect(hallItem).toBeDefined();
    expect(hallItem?.latitude).toBeNull();
    expect(hallItem?.longitude).toBeNull();
    expect(hallItem?.addressDetail).toBeUndefined();
    expect(hallItem?.visits).toBeUndefined();

    const biddingDetail = expectOkData<TaskView>(
      await http.get(`/v1/tasks/${task.id}?role=student`, {
        token: winner.token,
      }),
    );

    expect(biddingDetail.latitude).toBeNull();
    expect(biddingDetail.longitude).toBeNull();
    expect(biddingDetail.addressDetail).toBeUndefined();
    expect(biddingDetail.visits).toBeUndefined();

    const winnerBid = await t.mutation(internal.orders.ops.submitBid, {
      agreementAccepted: true,
      agreementItems: SITTER_ITEMS,
      agreementVersion: AGREEMENT_VERSION,
      clientIp: "127.0.0.1",
      now: baseNow + 1000,
      priceFen: 8200,
      studentId: winner.userId,
      taskId: task.id,
      userAgent: "TestAgent",
    });

    await t.mutation(internal.orders.ops.submitBid, {
      agreementAccepted: true,
      agreementItems: SITTER_ITEMS,
      agreementVersion: AGREEMENT_VERSION,
      clientIp: "127.0.0.1",
      now: baseNow + 1500,
      priceFen: 8400,
      studentId: otherSitter.userId,
      taskId: task.id,
      userAgent: "TestAgent",
    });

    vi.setSystemTime(baseNow + 2000);
    const biddingStudentList = expectOkData<TaskView[]>(
      await http.get("/v1/student/tasks", { token: winner.token }),
    );
    const biddingStudentItem = biddingStudentList.find(
      (item) => item.id === task.id,
    );

    expect(biddingStudentItem?.status).toBe("BIDDING");
    expect(biddingStudentItem?.latitude).toBeNull();
    expect(biddingStudentItem?.longitude).toBeNull();
    expect(biddingStudentItem?.visits).toBeUndefined();
    expect(biddingStudentItem?.fulfillment).toBeUndefined();

    const awarded = await t.mutation(internal.orders.ops.awardTask, {
      bidId: winnerBid.myBid?.id ?? "",
      now: baseNow + 2500,
      ownerId: owner.userId,
      taskId: task.id,
    });
    const orderId = awarded.orderId as Id<"orders">;

    vi.setSystemTime(baseNow + 3000);
    const unpaidWinnerList = expectOkData<TaskView[]>(
      await http.get("/v1/student/tasks", { token: winner.token }),
    );
    const unpaidWinnerItem = unpaidWinnerList.find(
      (item) => item.id === task.id,
    );

    expect(unpaidWinnerItem?.status).toBe("PENDING_PAYMENT");
    expect(unpaidWinnerItem?.latitude).toBeNull();
    expect(unpaidWinnerItem?.longitude).toBeNull();
    expect(unpaidWinnerItem?.addressDetail).toBeUndefined();
    expect(unpaidWinnerItem?.visits).toBeUndefined();

    await markPaid(t, orderId, baseNow + 3500);
    vi.setSystemTime(baseNow + 4000);

    const paidWinnerList = expectOkData<TaskView[]>(
      await http.get("/v1/student/tasks", { token: winner.token }),
    );
    const paidWinnerItem = paidWinnerList.find((item) => item.id === task.id);

    expect(paidWinnerItem?.status).toBe("BOOKED");
    expect(paidWinnerItem?.latitude).toBe(TASK_LAT);
    expect(paidWinnerItem?.longitude).toBe(TASK_LNG);
    expect(paidWinnerItem?.visits).toHaveLength(2);

    const loserList = expectOkData<TaskView[]>(
      await http.get("/v1/student/tasks", { token: otherSitter.token }),
    );
    const loserItem = loserList.find((item) => item.id === task.id);

    expect(loserItem).toBeDefined();
    expect(loserItem?.latitude).toBeNull();
    expect(loserItem?.longitude).toBeNull();
    expect(loserItem?.addressDetail).toBeUndefined();
    expect(loserItem?.visits).toBeUndefined();
    expect(loserItem?.fulfillment).toBeUndefined();

    const loserDetail = expectOkData<TaskView>(
      await http.get(`/v1/tasks/${task.id}?role=student`, {
        token: otherSitter.token,
      }),
    );

    expect(loserDetail.latitude).toBeNull();
    expect(loserDetail.longitude).toBeNull();
    expect(loserDetail.addressDetail).toBeUndefined();
    expect(loserDetail.visits).toBeUndefined();

    await t.run(async (ctx) => {
      await ctx.db.patch("tasks", task.id, { latitude: 0, longitude: 0 });
    });
    const invalidCoordList = expectOkData<TaskView[]>(
      await http.get("/v1/student/tasks", { token: winner.token }),
    );
    const invalidCoordItem = invalidCoordList.find(
      (item) => item.id === task.id,
    );

    expect(invalidCoordItem?.latitude).toBeNull();
    expect(invalidCoordItem?.longitude).toBeNull();

    const directSetup = await setupUsersAndTask(t, baseNow + 4500, {
      mode: "direct",
      serviceDate,
      visitDays: 1,
    });
    const directSitterList = expectOkData<TaskView[]>(
      await http.get("/v1/student/tasks", { token: directSetup.winner.token }),
    );
    const directItem = directSitterList.find(
      (item) => item.id === directSetup.task.id,
    );

    expect(directItem?.mode).toBe("direct");
    expect(directItem?.status).toBe("BIDDING");
    expect(directItem?.latitude).toBeNull();
    expect(directItem?.longitude).toBeNull();
    expect(directItem?.visits).toBeUndefined();

    const reopenSetup = await setupUsersAndTask(t, baseNow + 5000, {
      serviceDate,
      visitDays: 2,
    });
    const oldBid = await t.mutation(internal.orders.ops.submitBid, {
      agreementAccepted: true,
      agreementItems: SITTER_ITEMS,
      agreementVersion: AGREEMENT_VERSION,
      clientIp: "127.0.0.1",
      now: baseNow + 5500,
      priceFen: 7500,
      studentId: reopenSetup.otherSitter.userId,
      taskId: reopenSetup.task.id,
      userAgent: "TestAgent",
    });
    const oldAward = await t.mutation(internal.orders.ops.awardTask, {
      bidId: oldBid.myBid?.id ?? "",
      now: baseNow + 6000,
      ownerId: reopenSetup.owner.userId,
      taskId: reopenSetup.task.id,
    });
    const oldOrderId = oldAward.orderId as Id<"orders">;

    await t.mutation(internal.orders.ops.reopenTask, {
      now: baseNow + 6500,
      ownerId: reopenSetup.owner.userId,
      taskId: reopenSetup.task.id,
    });

    const newBid = await t.mutation(internal.orders.ops.submitBid, {
      agreementAccepted: true,
      agreementItems: SITTER_ITEMS,
      agreementVersion: AGREEMENT_VERSION,
      clientIp: "127.0.0.1",
      now: baseNow + 7000,
      priceFen: 7600,
      studentId: reopenSetup.winner.userId,
      taskId: reopenSetup.task.id,
      userAgent: "TestAgent",
    });
    const newAward = await t.mutation(internal.orders.ops.awardTask, {
      bidId: newBid.myBid?.id ?? "",
      now: baseNow + 7500,
      ownerId: reopenSetup.owner.userId,
      taskId: reopenSetup.task.id,
    });
    const newOrderId = newAward.orderId as Id<"orders">;

    await markPaid(t, newOrderId, baseNow + 8000);
    await t.run(async (ctx) => {
      await ctx.db.patch("orders", oldOrderId, { status: "REFUNDING" });
    });

    vi.setSystemTime(baseNow + 8500);
    const historicalOrderView = expectOkData<TaskView>(
      await http.get(`/v1/orders/${oldOrderId}?role=student`, {
        token: reopenSetup.otherSitter.token,
      }),
    );

    expect(historicalOrderView.latitude).toBeNull();
    expect(historicalOrderView.longitude).toBeNull();
    expect(historicalOrderView.addressDetail).toBeUndefined();
    expect(historicalOrderView.visits).toBeUndefined();
    expect(historicalOrderView.fulfillment).toBeUndefined();

    const historicalList = expectOkData<TaskView[]>(
      await http.get("/v1/student/tasks", {
        token: reopenSetup.otherSitter.token,
      }),
    );
    const historicalListItem = historicalList.find(
      (item) => item.id === reopenSetup.task.id,
    );

    expect(historicalListItem?.latitude).toBeNull();
    expect(historicalListItem?.longitude).toBeNull();
    expect(historicalListItem?.visits).toBeUndefined();
    expect(historicalListItem?.order).toBeUndefined();
  });

  test("preserves all won orders on GET /v1/student/tasks even when sitter has more than 100 newer non-winning bids with earlier startAt", async () => {
    const baseNow = Date.now();
    const bidServiceDate = getShanghaiDateString(baseNow + DAY_MS);
    const wonServiceDate = getShanghaiDateString(baseNow + 7 * DAY_MS);
    const bidStartAt =
      parseShanghaiDateTimeMs(bidServiceDate, "09:00-10:00") ??
      baseNow + DAY_MS;
    const wonStartAt =
      parseShanghaiDateTimeMs(wonServiceDate, "09:00-10:00") ??
      baseNow + 7 * DAY_MS;

    const t = createTestConvex();
    const http = createTestHttpClient(t);
    const owner = await createTestUserSession(t, {
      now: baseNow,
      user: { name: "高频宠主", ownerVerified: true },
    });
    const sitter = await createTestUserSession(t, {
      now: baseNow,
      user: {
        acceptedCategories: ["FEEDING"],
        name: "高频报价宠护",
        ownerVerified: true,
        serviceLatitude: 39.9999,
        serviceLongitude: 116.327,
        serviceRadiusKm: 5,
        studentStatus: "VERIFIED",
        studentVerified: true,
      },
    });
    const petId = await createPet(t, owner.userId, "年糕");
    const geohash4 = encodeGeohash(TASK_LAT, TASK_LNG, 4);
    const geohash5 = encodeGeohash(TASK_LAT, TASK_LNG, 5);

    const seeded = await t.run(async (ctx) => {
      const createWonOrderTask = async (params: {
        label: string;
        orderStatus:
          | "COMPLETED"
          | "DISPUTED"
          | "IN_SERVICE"
          | "PAID"
          | "REFUNDING"
          | "SETTLED"
          | "UNPAID";
        startAtOffsetMs: number;
        taskStatus:
          | "BOOKED"
          | "COMPLETED"
          | "DISPUTED"
          | "IN_SERVICE"
          | "PENDING_PAYMENT"
          | "REFUNDING"
          | "SETTLED";
        visitDays: number;
      }) => {
        const taskId = await ctx.db.insert(
          "tasks",
          makeTaskDoc(owner.userId, {
            addressDetail: `${params.label}门牌`,
            bidDeadlineAt: baseNow + 3_600_000,
            budgetFen: 7000,
            community: `${params.label}社区`,
            geohash4,
            geohash5,
            latitude: TASK_LAT,
            locationName: `${params.label}入口`,
            longitude: TASK_LNG,
            mode: "bid",
            petId,
            petSnapshot: "年糕",
            serviceDate: wonServiceDate,
            startAt: wonStartAt + params.startAtOffsetMs,
            status: params.taskStatus,
            timeWindow: "09:00-10:00",
            visitDays: params.visitDays,
          }),
        );
        const bidId = await ctx.db.insert("bids", {
          message: `${params.label}报价`,
          priceFen: 6800,
          revision: 0,
          status: "WON",
          studentId: sitter.userId,
          taskId,
          updatedAt: baseNow,
        });
        const orderId = await ctx.db.insert(
          "orders",
          makeOrderDoc(taskId, owner.userId, sitter.userId, {
            bidId,
            petId,
            petName: "年糕",
            serviceDate: wonServiceDate,
            status: params.orderStatus,
            timeWindow: "09:00-10:00",
          }),
        );

        await ctx.db.patch("tasks", taskId, {
          orderId,
          priceFen: 6800,
          winnerBidId: bidId,
        });

        for (let dayIndex = 1; dayIndex <= params.visitDays; dayIndex += 1) {
          await ctx.db.insert("taskVisits", {
            arriveDistanceM: 0,
            arrivePhotoStorageId: null,
            arrivePhotoUrl: "",
            checkInAt: null,
            checkInLat: 0,
            checkInLng: 0,
            checklistDone: [],
            completedAt: null,
            dayIndex,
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
            status:
              params.orderStatus === "COMPLETED" ||
              params.orderStatus === "SETTLED"
                ? "COMPLETED"
                : "PENDING",
            taskId,
            timeWindow: "09:00-10:00",
            visitDate: getShanghaiDateString(baseNow + (6 + dayIndex) * DAY_MS),
          });
        }

        return { orderId, taskId };
      };

      const booked = await createWonOrderTask({
        label: "已预订",
        orderStatus: "PAID",
        startAtOffsetMs: 0,
        taskStatus: "BOOKED",
        visitDays: 2,
      });
      const inService = await createWonOrderTask({
        label: "服务中",
        orderStatus: "IN_SERVICE",
        startAtOffsetMs: 1000,
        taskStatus: "IN_SERVICE",
        visitDays: 2,
      });
      const disputed = await createWonOrderTask({
        label: "申诉中",
        orderStatus: "DISPUTED",
        startAtOffsetMs: 2000,
        taskStatus: "DISPUTED",
        visitDays: 1,
      });
      const refunding = await createWonOrderTask({
        label: "退款中",
        orderStatus: "REFUNDING",
        startAtOffsetMs: 3000,
        taskStatus: "REFUNDING",
        visitDays: 1,
      });
      const unpaid = await createWonOrderTask({
        label: "待付款",
        orderStatus: "UNPAID",
        startAtOffsetMs: 4000,
        taskStatus: "PENDING_PAYMENT",
        visitDays: 1,
      });
      const completed = await createWonOrderTask({
        label: "已完成",
        orderStatus: "COMPLETED",
        startAtOffsetMs: 5000,
        taskStatus: "COMPLETED",
        visitDays: 2,
      });
      const settled = await createWonOrderTask({
        label: "已结算",
        orderStatus: "SETTLED",
        startAtOffsetMs: 6000,
        taskStatus: "SETTLED",
        visitDays: 1,
      });

      const directInviteTaskId = await ctx.db.insert(
        "tasks",
        makeTaskDoc(owner.userId, {
          bidDeadlineAt: baseNow + 3_600_000,
          budgetFen: 7200,
          community: "指定直约社区",
          latitude: TASK_LAT,
          longitude: TASK_LNG,
          mode: "direct",
          petId,
          petSnapshot: "年糕",
          serviceDate: wonServiceDate,
          startAt: wonStartAt + 10_000,
          status: "BIDDING",
          targetSitterId: sitter.userId,
          timeWindow: "09:00-10:00",
        }),
      );

      for (let i = 0; i < 110; i += 1) {
        const isExpired = i % 2 === 0;
        const bidTaskId = await ctx.db.insert(
          "tasks",
          makeTaskDoc(owner.userId, {
            bidDeadlineAt: baseNow + 3_600_000,
            budgetFen: 5000 + i,
            community: `普通报价${String(i)}`,
            latitude: TASK_LAT,
            longitude: TASK_LNG,
            mode: "bid",
            petId,
            petSnapshot: "年糕",
            serviceDate: bidServiceDate,
            startAt: bidStartAt + i * 1000,
            status: isExpired ? "EXPIRED" : "BIDDING",
            timeWindow: "09:00-10:00",
          }),
        );

        await ctx.db.insert("bids", {
          message: `非中选报价${String(i)}`,
          priceFen: 4800,
          revision: 0,
          status: isExpired ? "EXPIRED" : "ACTIVE",
          studentId: sitter.userId,
          taskId: bidTaskId,
          updatedAt: baseNow + i + 1,
        });
      }

      return {
        booked,
        completed,
        directInviteTaskId,
        disputed,
        inService,
        refunding,
        settled,
        unpaid,
      };
    });

    const studentTasks = expectOkData<TaskView[]>(
      await http.get("/v1/student/tasks", { token: sitter.token }),
    );
    const ids = studentTasks.map((item) => item.id);

    expect(studentTasks).toHaveLength(50);
    expect(new Set(ids).size).toBe(50);
    expect(studentTasks[0]?.id).toBe(seeded.directInviteTaskId);
    expect(studentTasks[0]?.visits).toBeUndefined();
    expect(studentTasks[0]?.latitude).toBeNull();
    expect(studentTasks[0]?.longitude).toBeNull();

    const byId = new Map(studentTasks.map((item) => [item.id, item]));
    const bookedView = byId.get(seeded.booked.taskId);
    const inServiceView = byId.get(seeded.inService.taskId);
    const disputedView = byId.get(seeded.disputed.taskId);
    const refundingView = byId.get(seeded.refunding.taskId);
    const unpaidView = byId.get(seeded.unpaid.taskId);
    const completedView = byId.get(seeded.completed.taskId);
    const settledView = byId.get(seeded.settled.taskId);

    expect(bookedView?.visits).toHaveLength(2);
    expect(bookedView?.latitude).toBe(TASK_LAT);
    expect(bookedView?.longitude).toBe(TASK_LNG);
    expect(bookedView?.myBid?.status).toBe("WON");

    expect(inServiceView?.visits).toHaveLength(2);
    expect(inServiceView?.latitude).toBe(TASK_LAT);
    expect(inServiceView?.longitude).toBe(TASK_LNG);

    expect(disputedView?.visits).toHaveLength(1);
    expect(disputedView?.latitude).toBe(TASK_LAT);
    expect(disputedView?.longitude).toBe(TASK_LNG);

    expect(refundingView?.visits).toHaveLength(1);
    expect(refundingView?.latitude).toBeNull();
    expect(refundingView?.longitude).toBeNull();

    expect(unpaidView?.status).toBe("PENDING_PAYMENT");
    expect(unpaidView?.myBid?.status).toBe("WON");
    expect(unpaidView?.visits).toBeUndefined();
    expect(unpaidView?.latitude).toBeNull();
    expect(unpaidView?.longitude).toBeNull();

    expect(completedView?.visits).toHaveLength(2);
    expect(completedView?.latitude).toBe(TASK_LAT);
    expect(completedView?.longitude).toBe(TASK_LNG);

    expect(settledView?.visits).toHaveLength(1);
    expect(settledView?.latitude).toBe(TASK_LAT);
    expect(settledView?.longitude).toBe(TASK_LNG);
    expect(ids.indexOf(seeded.settled.taskId)).toBeLessThan(
      ids.indexOf(seeded.completed.taskId),
    );
  });
});
