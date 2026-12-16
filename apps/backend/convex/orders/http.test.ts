import { afterEach, describe, expect, test, vi } from "vitest";

import type { Id } from "../_generated/dataModel";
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
} from "../test.setup";

const TEST_PII_KEY =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const OWNER_AGREEMENT_ITEMS = OWNER_REQUIRED_ITEMS.map((item) => item.code);
const SITTER_AGREEMENT_ITEMS = SITTER_REQUIRED_ITEMS.map((item) => item.code);

type HttpCallResult = {
  body: Record<string, unknown>;
  headers: Record<string, string>;
  status: number;
};

const callOrdersHttp = async (
  t: TestConvexInstance,
  options: {
    body?: unknown;
    headers?: Record<string, string>;
    method?: string;
    path: string;
    rawBody?: string;
    token?: string;
  },
): Promise<HttpCallResult> => {
  const http = createTestHttpClient(t);
  const headers =
    options.rawBody !== undefined
      ? { "Content-Type": "application/json", ...options.headers }
      : options.headers;
  const response = await http.request(options.method ?? "GET", options.path, {
    ...(options.body !== undefined ? { body: options.body } : {}),
    ...(headers !== undefined ? { headers } : {}),
    ...(options.rawBody !== undefined ? { rawBody: options.rawBody } : {}),
    ...(options.token !== undefined ? { token: options.token } : {}),
  });

  return {
    body:
      typeof response.json === "object" && response.json !== null
        ? (response.json as Record<string, unknown>)
        : {},
    headers: response.headers,
    status: response.status,
  };
};

const createOwnedUpload = async (
  t: TestConvexInstance,
  ownerId: Id<"users">,
  name: string,
): Promise<{ path: string; storageId: Id<"_storage"> }> => {
  const storageId = await t.run(async (ctx) => {
    const id = await ctx.storage.store(new Blob([JPEG_BYTES]));

    await ctx.db.insert("uploads", {
      mimeType: "image/jpeg",
      originalName: name,
      ownerId,
      sizeBytes: JPEG_BYTES.byteLength,
      storageId: id,
    });

    return id;
  });

  return {
    path: `storage:${storageId}`,
    storageId,
  };
};

const createPet = async (
  t: TestConvexInstance,
  ownerId: Id<"users">,
  overrides: {
    breed?: string;
    name?: string;
    species?: string;
  } = {},
): Promise<Id<"pets">> => {
  return await t.run(async (ctx) => {
    return await ctx.db.insert("pets", {
      age: "2岁",
      breed: overrides.breed ?? "布偶猫",
      flags: ["温顺"],
      imageStorageId: null,
      imageUrl: "/assets/pets/cat.jpg",
      name: overrides.name ?? "糯米",
      note: "怕生",
      ownerId,
      species: overrides.species ?? "猫",
      updatedAt: Date.now(),
    });
  });
};

const markOrderPaid = async (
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
    await ctx.db.patch("tasks", order.taskId, {
      status: "BOOKED",
    });
    await ctx.db.insert("payments", {
      amountFen: order.amountFen,
      lastError: "",
      orderId,
      outTradeNo: `zp_${orderId.slice(0, 12)}`,
      paidAt: now,
      status: "PAID",
      updatedAt: now,
      wechatTransactionId: `wx_${orderId}`,
    });
    await createFrozenSettlementTx(ctx, { now, orderId });
  });
};

const buildValidTaskBody = (
  petId: Id<"pets">,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> => {
  return {
    addressDetail: "3号楼2单元401",
    agreementAccepted: true,
    agreementItems: OWNER_AGREEMENT_ITEMS,
    agreementVersion: AGREEMENT_VERSION,
    bidDurationMinutes: 60,
    budgetFen: 8000,
    community: "马连洼·朗润园附近",
    latitude: 39.9998,
    locationName: "朗润园东门",
    longitude: 116.3269,
    mode: "bid",
    note: "请按清单照护",
    petId,
    petIds: [petId],
    safetyConfirmed: true,
    serviceCategory: "FEEDING",
    serviceDate: "2026-12-12",
    services: ["喂食", "换水", "拍照反馈"],
    timeWindow: "09:00-10:00",
    visitDays: 1,
    ...overrides,
  };
};

describe("orders HTTP router", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  test("enforces auth, validates meta and current agreements endpoints", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-10T02:00:00.000Z"));
    const t = createTestConvex();
    const user = await createTestUserSession(t, {
      user: { name: "主人A", ownerVerified: true },
    });
    const disabled = await createTestUserSession(t, {
      user: { accountStatus: "DISABLED" },
    });

    const unauth = await callOrdersHttp(t, { path: "/v1/meta" });
    expect(unauth.status).toBe(401);

    const disabledResp = await callOrdersHttp(t, {
      path: "/v1/meta",
      token: disabled.token,
    });
    expect(disabledResp.status).toBe(403);

    const metaResp = await callOrdersHttp(t, {
      path: "/v1/meta",
      token: user.token,
    });
    expect(metaResp.status).toBe(200);
    expect(metaResp.body.data).toMatchObject({
      budgetMaxFen: 200_000,
      budgetMinFen: 3000,
      feeRateBasisPoints: 1500,
      paymentTimeoutMinutes: 10,
    });
    const metaData = metaResp.body.data as {
      communities: string[];
      days: { label: string; value: string }[];
      deadlines: { label: string; minutes: number }[];
      serviceTypes: string[];
      timeWindows: string[];
      walkingServiceTypes: string[];
    };
    expect(metaData.days).toHaveLength(5);
    expect(metaData.days[0]?.value).toBe("2026-12-11");
    expect(metaData.communities).toEqual([]);
    expect(metaData.deadlines.map((item) => item.minutes)).toEqual([
      15, 30, 60, 120, 720,
    ]);
    expect(metaData.walkingServiceTypes).toEqual([
      "牵绳遛狗",
      "饮水补给",
      "排便清理",
      "拍照反馈",
    ]);

    const ownerAgree = await callOrdersHttp(t, {
      path: "/v1/agreements/current",
      token: user.token,
    });
    expect(ownerAgree.status).toBe(200);
    expect(ownerAgree.body.data).toMatchObject({
      version: AGREEMENT_VERSION,
    });

    const sitterAgree = await callOrdersHttp(t, {
      path: "/v1/agreements/current?role=sitter",
      token: user.token,
    });
    expect(sitterAgree.status).toBe(200);

    const studentAgree = await callOrdersHttp(t, {
      path: "/v1/agreements/current?role=student",
      token: user.token,
    });
    expect(studentAgree.status).toBe(200);

    const badAgree = await callOrdersHttp(t, {
      path: "/v1/agreements/current?role=invalid",
      token: user.token,
    });
    expect(badAgree.status).toBe(400);
    expect(badAgree.body.error).toMatchObject({
      code: "VALIDATION_ERROR",
      message: "协议角色无效",
    });
  });

  test("runs full lifecycle: publish, discover, bid, award, agreement, strict fulfillment, confirm, rate, chat, and blind rating", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-10T02:00:00.000Z"));
    vi.stubEnv("PII_ENCRYPTION_KEY", TEST_PII_KEY);
    vi.stubEnv("STRICT_FULFILLMENT", "true");

    const t = createTestConvex();
    const owner = await createTestUserSession(t, {
      user: { name: "王主人", ownerVerified: true },
    });
    const winner = await createTestUserSession(t, {
      user: {
        acceptedCategories: ["FEEDING", "WALKING"],
        earlyBird: true,
        earlyBirdQuota: 5,
        earlyBirdUsed: 0,
        name: "李宠护",
        ownerVerified: true,
        rating: 4.8,
        school: "中国农业大学",
        serviceLatitude: 39.9999,
        serviceLongitude: 116.327,
        serviceRadiusKm: 5,
        studentStatus: "VERIFIED",
        studentVerified: true,
      },
    });
    const loser = await createTestUserSession(t, {
      user: {
        name: "赵落选",
        ownerVerified: true,
        serviceLatitude: 40.001,
        serviceLongitude: 116.328,
        serviceRadiusKm: 5,
      },
    });
    const stranger = await createTestUserSession(t, {
      user: {
        name: "孙路人",
        ownerVerified: true,
        serviceLatitude: 39.9999,
        serviceLongitude: 116.327,
        serviceRadiusKm: 5,
      },
    });

    const petId = await createPet(t, owner.userId, { name: "橘宝" });

    const publishResp = await callOrdersHttp(t, {
      body: buildValidTaskBody(petId, { visitDays: 2 }),
      headers: {
        "user-agent": "WeChatTest/1.0",
        "x-forwarded-for": "1.2.3.4",
      },
      method: "POST",
      path: "/v1/tasks",
      token: owner.token,
    });
    expect(publishResp.status).toBe(201);
    const createdTask = publishResp.body.data as {
      addressDetail: string;
      id: Id<"tasks">;
      locationName: string;
      status: string;
      visits: { dayIndex: number }[];
    };
    expect(createdTask.status).toBe("BIDDING");
    expect(createdTask.addressDetail).toBe("3号楼2单元401");
    expect(createdTask.locationName).toBe("朗润园东门");
    expect(createdTask.visits).toHaveLength(2);

    const storedTask = await t.run(async (ctx) => {
      return await ctx.db.get("tasks", createdTask.id);
    });
    expect(storedTask?.addressDetail?.startsWith("enc:v1:")).toBe(true);
    expect(storedTask?.locationName?.startsWith("enc:v1:")).toBe(true);

    const availableResp = await callOrdersHttp(t, {
      path: "/v1/student/tasks/available",
      token: winner.token,
    });
    expect(availableResp.status).toBe(200);
    const availableList = availableResp.body.data as {
      addressDetail?: string;
      id: string;
    }[];
    expect(availableList).toHaveLength(1);
    expect(availableList[0]?.id).toBe(createdTask.id);
    expect(availableList[0]?.addressDetail).toBeUndefined();

    const winnerBidResp = await callOrdersHttp(t, {
      body: {
        agreementAccepted: true,
        agreementItems: SITTER_AGREEMENT_ITEMS,
        agreementVersion: AGREEMENT_VERSION,
        message: "准时上门",
        priceFen: 6000,
      },
      method: "POST",
      path: `/v1/tasks/${createdTask.id}/bids`,
      token: winner.token,
    });
    expect(winnerBidResp.status).toBe(200);
    expect(winnerBidResp.body.data).toMatchObject({
      myBid: { student: { rating: 0 } },
      rated: false,
    });
    const winnerBidId = (
      winnerBidResp.body.data as { myBid: { id: Id<"bids"> } }
    ).myBid.id;

    const availableAfterBid = await callOrdersHttp(t, {
      path: "/v1/student/tasks/available",
      token: winner.token,
    });
    expect(availableAfterBid.status).toBe(200);
    expect(
      (
        availableAfterBid.body.data as {
          myBid?: { student: { rating: number } };
        }[]
      )[0]?.myBid?.student.rating,
    ).toBe(0);

    const winnerBidRev1 = await callOrdersHttp(t, {
      body: {
        agreementAccepted: true,
        agreementItems: SITTER_AGREEMENT_ITEMS,
        agreementVersion: AGREEMENT_VERSION,
        message: "可以多陪玩",
        priceFen: 5800,
      },
      headers: {
        "user-agent": "SitterUA/1.0",
        "x-real-ip": "5.6.7.8",
      },
      method: "POST",
      path: `/v1/tasks/${createdTask.id}/bids`,
      token: winner.token,
    });
    expect(winnerBidRev1.status).toBe(200);
    expect(
      (winnerBidRev1.body.data as { myBid: { revision: number } }).myBid
        .revision,
    ).toBe(1);

    const loserBidResp = await callOrdersHttp(t, {
      body: {
        agreementAccepted: true,
        agreementItems: SITTER_AGREEMENT_ITEMS,
        agreementVersion: AGREEMENT_VERSION,
        message: "经验丰富",
        priceFen: 5500,
      },
      method: "POST",
      path: `/v1/tasks/${createdTask.id}/bids`,
      token: loser.token,
    });
    expect(loserBidResp.status).toBe(200);

    const ownerTaskView = await callOrdersHttp(t, {
      path: `/v1/tasks/${createdTask.id}?role=OWNER`,
      token: owner.token,
    });
    expect(ownerTaskView.status).toBe(200);
    expect(
      (ownerTaskView.body.data as { bids: { priceFen: number }[] }).bids.map(
        (b) => b.priceFen,
      ),
    ).toEqual([5500, 5800]);

    const awardResp = await callOrdersHttp(t, {
      body: { bidId: winnerBidId },
      method: "POST",
      path: `/v1/tasks/${createdTask.id}/award`,
      token: owner.token,
    });
    expect(awardResp.status).toBe(200);
    const awarded = awardResp.body.data as {
      order: { id: Id<"orders">; status: string };
      orderId: Id<"orders">;
      priceFen: number;
      status: string;
    };
    expect(awarded.status).toBe("PENDING_PAYMENT");
    expect(awarded.order.status).toBe("UNPAID");

    const orderAgreementOwner = await callOrdersHttp(t, {
      path: `/v1/orders/${awarded.orderId}/agreement`,
      token: owner.token,
    });
    expect(orderAgreementOwner.status).toBe(200);
    expect(orderAgreementOwner.headers["cache-control"]).toBe("no-store");
    const ownerAgreementData = orderAgreementOwner.body.data as {
      owner: {
        clientIp?: string;
        role: string;
        userAgent?: string;
        userId: string;
      };
      sitter: {
        clientIp?: string;
        role: string;
        userAgent?: string;
        userId: string;
      };
      version: string;
    };
    expect(ownerAgreementData).toMatchObject({
      owner: { clientIp: "1.2.3.4", role: "OWNER", userId: owner.userId },
      sitter: { role: "SITTER", userId: winner.userId },
      version: AGREEMENT_VERSION,
    });
    expect(ownerAgreementData.sitter.clientIp).toBeUndefined();
    expect(ownerAgreementData.sitter.userAgent).toBeUndefined();

    const orderAgreementSitter = await callOrdersHttp(t, {
      path: `/v1/orders/${awarded.orderId}/agreement`,
      token: winner.token,
    });
    expect(orderAgreementSitter.status).toBe(200);
    const sitterAgreementData = orderAgreementSitter.body.data as {
      owner: {
        clientIp?: string;
        role: string;
        userAgent?: string;
        userId: string;
      };
      sitter: {
        clientIp?: string;
        role: string;
        userAgent?: string;
        userId: string;
      };
      version: string;
    };
    expect(sitterAgreementData).toMatchObject({
      owner: { role: "OWNER", userId: owner.userId },
      sitter: {
        clientIp: "5.6.7.8",
        role: "SITTER",
        userAgent: "SitterUA/1.0",
        userId: winner.userId,
      },
      version: AGREEMENT_VERSION,
    });
    expect(sitterAgreementData.owner.clientIp).toBeUndefined();
    expect(sitterAgreementData.owner.userAgent).toBeUndefined();

    const agreementForbidden = await callOrdersHttp(t, {
      path: `/v1/orders/${awarded.orderId}/agreement`,
      token: stranger.token,
    });
    expect(agreementForbidden.status).toBe(403);

    const strangerClosed = await callOrdersHttp(t, {
      path: `/v1/tasks/${createdTask.id}?role=student`,
      token: stranger.token,
    });
    expect(strangerClosed.status).toBe(403);

    const loserClosed = await callOrdersHttp(t, {
      path: `/v1/tasks/${createdTask.id}?role=student`,
      token: loser.token,
    });
    expect(loserClosed.status).toBe(200);
    const loserData = loserClosed.body.data as Record<string, unknown>;
    expect(loserData.order).toBeUndefined();
    expect(loserData.winner).toBeUndefined();
    expect(loserData.orderId).toBeUndefined();
    expect(loserData.winnerBidId).toBeUndefined();
    expect(loserData.addressDetail).toBeUndefined();
    expect(loserData.locationName).toBeUndefined();
    expect(loserData.bids).toBeUndefined();
    expect(loserData.priceFen).toBe(0);
    expect(loserData.photos).toEqual([]);
    expect((loserData.myBid as { status: string }).status).toBe("INVALIDATED");

    const winnerBeforePay = await callOrdersHttp(t, {
      path: `/v1/tasks/${createdTask.id}?role=%20Student%20`,
      token: winner.token,
    });
    expect(winnerBeforePay.status).toBe(200);
    expect(
      (winnerBeforePay.body.data as Record<string, unknown>).addressDetail,
    ).toBeUndefined();
    expect(
      (winnerBeforePay.body.data as Record<string, unknown>).locationName,
    ).toBeUndefined();

    const ownerPreviewAsStudent = await callOrdersHttp(t, {
      path: `/v1/tasks/${createdTask.id}?role=student`,
      token: owner.token,
    });
    expect(ownerPreviewAsStudent.status).toBe(200);
    expect(
      (ownerPreviewAsStudent.body.data as Record<string, unknown>).bids,
    ).toBeUndefined();

    const badRole = await callOrdersHttp(t, {
      path: `/v1/tasks/${createdTask.id}?role=garbage`,
      token: owner.token,
    });
    expect(badRole.status).toBe(400);

    await markOrderPaid(t, awarded.orderId, Date.now());

    const winnerAfterPay = await callOrdersHttp(t, {
      path: `/v1/tasks/${createdTask.id}?role=student`,
      token: winner.token,
    });
    expect(winnerAfterPay.status).toBe(200);
    expect(
      (
        winnerAfterPay.body.data as {
          addressDetail: string;
          locationName: string;
        }
      ).addressDetail,
    ).toBe("3号楼2单元401");
    expect(
      (
        winnerAfterPay.body.data as {
          addressDetail: string;
          locationName: string;
        }
      ).locationName,
    ).toBe("朗润园东门");

    const arriveUpload = await createOwnedUpload(
      t,
      winner.userId,
      "arrive.jpg",
    );
    const proc1Upload = await createOwnedUpload(t, winner.userId, "proc1.jpg");
    const proc2Upload = await createOwnedUpload(t, winner.userId, "proc2.jpg");
    const leaveUpload = await createOwnedUpload(t, winner.userId, "leave.jpg");
    const strangerUpload = await createOwnedUpload(
      t,
      stranger.userId,
      "stolen.jpg",
    );

    const noGpsCheckIn = await callOrdersHttp(t, {
      body: { arrivePhoto: arriveUpload.path },
      method: "POST",
      path: `/v1/orders/${awarded.orderId}/checkin`,
      token: winner.token,
    });
    expect(noGpsCheckIn.status).toBe(400);

    const farCheckIn = await callOrdersHttp(t, {
      body: {
        arrivePhoto: arriveUpload.path,
        latitude: 40.02,
        longitude: 116.3269,
      },
      method: "POST",
      path: `/v1/orders/${awarded.orderId}/checkin`,
      token: winner.token,
    });
    expect(farCheckIn.status).toBe(403);

    const noPhotoCheckIn = await callOrdersHttp(t, {
      body: { latitude: 39.9999, longitude: 116.327 },
      method: "POST",
      path: `/v1/orders/${awarded.orderId}/checkin`,
      token: winner.token,
    });
    expect(noPhotoCheckIn.status).toBe(400);

    const idorPhotoCheckIn = await callOrdersHttp(t, {
      body: {
        arrivePhoto: strangerUpload.path,
        latitude: 39.9999,
        longitude: 116.327,
      },
      method: "POST",
      path: `/v1/orders/${awarded.orderId}/checkin`,
      token: winner.token,
    });
    expect(idorPhotoCheckIn.status).toBe(403);

    const externalPhotoCheckIn = await callOrdersHttp(t, {
      body: {
        arrivePhoto: "https://evil.example/fake.jpg",
        latitude: 39.9999,
        longitude: 116.327,
      },
      method: "POST",
      path: `/v1/orders/${awarded.orderId}/checkin`,
      token: winner.token,
    });
    expect(externalPhotoCheckIn.status).toBe(400);

    const prematureDay1CheckIn = await callOrdersHttp(t, {
      body: {
        arrivePhoto: arriveUpload.path,
        dayIndex: 1,
        latitude: 39.9999,
        longitude: 116.327,
      },
      method: "POST",
      path: `/v1/orders/${awarded.orderId}/checkin`,
      token: winner.token,
    });
    expect(prematureDay1CheckIn.status).toBe(409);

    vi.setSystemTime(new Date("2026-12-12T01:00:00.000Z"));

    const checkInOk = await callOrdersHttp(t, {
      body: {
        arrivePhoto: arriveUpload.path,
        dayIndex: 1,
        latitude: 39.9999,
        longitude: 116.327,
      },
      method: "POST",
      path: `/v1/orders/${awarded.orderId}/checkin`,
      token: winner.token,
    });
    expect(checkInOk.status).toBe(200);
    expect(
      (
        checkInOk.body.data as {
          fulfillment: { minDurationSeconds: number; strictVerified: boolean };
        }
      ).fulfillment,
    ).toMatchObject({
      minDurationSeconds: 1200,
      strictVerified: true,
    });

    const day2TooEarlyCheckIn = await callOrdersHttp(t, {
      body: {
        arrivePhoto: arriveUpload.path,
        dayIndex: 2,
        latitude: 39.9999,
        longitude: 116.327,
      },
      method: "POST",
      path: `/v1/orders/${awarded.orderId}/checkin`,
      token: winner.token,
    });
    expect(day2TooEarlyCheckIn.status).toBe(409);
    expect(
      (day2TooEarlyCheckIn.body.error as { message: string }).message,
    ).toContain("第 1 天离场完工");

    const checklistResp = await callOrdersHttp(t, {
      body: { checklistDone: ["喂食", "换水"], dayIndex: 1 },
      method: "POST",
      path: `/v1/orders/${awarded.orderId}/checklist`,
      token: winner.token,
    });
    expect(checklistResp.status).toBe(200);
    expect(
      (checklistResp.body.data as { fulfillment: { checklistDone: string[] } })
        .fulfillment.checklistDone,
    ).toEqual(["喂食", "换水"]);

    const chatImage = await createOwnedUpload(t, owner.userId, "chat.jpg");
    const msg1 = await callOrdersHttp(t, {
      body: { content: "猫咪水碗在阳台", image: chatImage.path },
      method: "POST",
      path: `/v1/orders/${awarded.orderId}/messages`,
      token: owner.token,
    });
    expect(msg1.status).toBe(201);
    expect(msg1.body.data).toMatchObject({
      content: "猫咪水碗在阳台",
      senderName: "王主人",
      senderRole: "OWNER",
    });

    const msg2 = await callOrdersHttp(t, {
      body: { content: "收到，已经添好水了" },
      method: "POST",
      path: `/v1/orders/${awarded.orderId}/messages`,
      token: winner.token,
    });
    expect(msg2.status).toBe(201);
    expect(msg2.body.data).toMatchObject({ senderRole: "SITTER" });

    const messagesList = await callOrdersHttp(t, {
      path: `/v1/orders/${awarded.orderId}/messages?limit=10`,
      token: owner.token,
    });
    expect(messagesList.status).toBe(200);
    expect(messagesList.body.data as unknown[]).toHaveLength(2);

    const messagesDefaultLimit = await callOrdersHttp(t, {
      path: `/v1/orders/${awarded.orderId}/messages`,
      token: owner.token,
    });
    expect(messagesDefaultLimit.status).toBe(200);
    expect(messagesDefaultLimit.body.data as unknown[]).toHaveLength(2);

    const messagesInvalidLimit = await callOrdersHttp(t, {
      path: `/v1/orders/${awarded.orderId}/messages?limit=invalid`,
      token: owner.token,
    });
    expect(messagesInvalidLimit.status).toBe(200);
    expect(messagesInvalidLimit.body.data as unknown[]).toHaveLength(2);

    const homeInService = await callOrdersHttp(t, {
      path: "/v1/owner/home",
      token: owner.token,
    });
    expect(homeInService.status).toBe(200);
    expect(
      (
        homeInService.body.data as {
          activeTrack: { progressPercent: number; status: string };
        }
      ).activeTrack,
    ).toMatchObject({
      progressPercent: 65,
      status: "IN_SERVICE",
    });

    vi.advanceTimersByTime(19 * 60 * 1000 + 59 * 1000);
    const tooEarlyComplete = await callOrdersHttp(t, {
      body: {
        leaveLatitude: 39.9999,
        leaveLongitude: 116.327,
        leavePhoto: leaveUpload.path,
        photos: [proc1Upload.path, proc2Upload.path],
      },
      method: "POST",
      path: `/v1/orders/${awarded.orderId}/complete`,
      token: winner.token,
    });
    expect(tooEarlyComplete.status).toBe(400);
    expect(
      (tooEarlyComplete.body.error as { message: string }).message,
    ).toContain("20 分钟");

    vi.advanceTimersByTime(2000);

    const noLeaveGps = await callOrdersHttp(t, {
      body: {
        leavePhoto: leaveUpload.path,
        photos: [proc1Upload.path, proc2Upload.path],
      },
      method: "POST",
      path: `/v1/orders/${awarded.orderId}/complete`,
      token: winner.token,
    });
    expect(noLeaveGps.status).toBe(400);

    const farLeaveGps = await callOrdersHttp(t, {
      body: {
        leaveLatitude: 40.02,
        leaveLongitude: 116.327,
        leavePhoto: leaveUpload.path,
        photos: [proc1Upload.path, proc2Upload.path],
      },
      method: "POST",
      path: `/v1/orders/${awarded.orderId}/complete`,
      token: winner.token,
    });
    expect(farLeaveGps.status).toBe(403);

    const noLeavePhoto = await callOrdersHttp(t, {
      body: {
        leaveLatitude: 39.9999,
        leaveLongitude: 116.327,
        photos: [proc1Upload.path, proc2Upload.path],
      },
      method: "POST",
      path: `/v1/orders/${awarded.orderId}/complete`,
      token: winner.token,
    });
    expect(noLeavePhoto.status).toBe(400);

    const dupPhotos = await callOrdersHttp(t, {
      body: {
        leaveLatitude: 39.9999,
        leaveLongitude: 116.327,
        leavePhoto: leaveUpload.path,
        photos: [proc1Upload.path, proc1Upload.path],
      },
      method: "POST",
      path: `/v1/orders/${awarded.orderId}/complete`,
      token: winner.token,
    });
    expect(dupPhotos.status).toBe(400);

    const completeDay1 = await callOrdersHttp(t, {
      body: {
        checklistDone: ["喂食", "换水", "拍照反馈"],
        dayIndex: 1,
        leaveLatitude: 39.9999,
        leaveLongitude: 116.327,
        leavePhoto: leaveUpload.path,
        photos: [proc1Upload.path, proc2Upload.path],
      },
      method: "POST",
      path: `/v1/orders/${awarded.orderId}/complete`,
      token: winner.token,
    });
    expect(completeDay1.status).toBe(200);
    expect(
      completeDay1.body.data as {
        status: string;
        visits: {
          arrivePhoto?: string;
          durationSeconds?: number;
          leavePhoto?: string;
          status: string;
        }[];
      },
    ).toMatchObject({
      status: "IN_SERVICE",
      visits: [{ status: "COMPLETED" }, { status: "PENDING" }],
    });
    const day1Visit = (
      completeDay1.body.data as {
        visits: {
          arrivePhoto?: string;
          durationSeconds?: number;
          leavePhoto?: string;
        }[];
      }
    ).visits[0];
    expect(typeof day1Visit?.arrivePhoto).toBe("string");
    expect((day1Visit?.arrivePhoto ?? "").length).toBeGreaterThan(0);
    expect(typeof day1Visit?.leavePhoto).toBe("string");
    expect((day1Visit?.leavePhoto ?? "").length).toBeGreaterThan(0);
    expect(day1Visit?.durationSeconds).toBeGreaterThanOrEqual(1200);

    const day2CompleteBeforeCheckIn = await callOrdersHttp(t, {
      body: {
        dayIndex: 2,
        leaveLatitude: 39.9999,
        leaveLongitude: 116.327,
        leavePhoto: leaveUpload.path,
        photos: [proc1Upload.path, proc2Upload.path],
      },
      method: "POST",
      path: `/v1/orders/${awarded.orderId}/complete`,
      token: winner.token,
    });
    expect(day2CompleteBeforeCheckIn.status).toBe(409);

    const prematureDay2CheckIn = await callOrdersHttp(t, {
      body: {
        arrivePhoto: arriveUpload.path,
        dayIndex: 2,
        latitude: 39.9999,
        longitude: 116.327,
      },
      method: "POST",
      path: `/v1/orders/${awarded.orderId}/checkin`,
      token: winner.token,
    });
    expect(prematureDay2CheckIn.status).toBe(409);

    vi.setSystemTime(new Date("2026-12-13T01:00:00.000Z"));

    const day2CheckIn = await callOrdersHttp(t, {
      body: {
        arrivePhoto: arriveUpload.path,
        dayIndex: 2,
        latitude: 39.9999,
        longitude: 116.327,
      },
      method: "POST",
      path: `/v1/orders/${awarded.orderId}/checkin`,
      token: winner.token,
    });
    expect(day2CheckIn.status).toBe(200);
    expect(
      (day2CheckIn.body.data as { visits: { status: string }[] }).visits[1]
        ?.status,
    ).toBe("IN_SERVICE");

    const day2TooEarlyComplete = await callOrdersHttp(t, {
      body: {
        dayIndex: 2,
        leaveLatitude: 39.9999,
        leaveLongitude: 116.327,
        leavePhoto: leaveUpload.path,
        photos: [proc1Upload.path, proc2Upload.path],
      },
      method: "POST",
      path: `/v1/orders/${awarded.orderId}/complete`,
      token: winner.token,
    });
    expect(day2TooEarlyComplete.status).toBe(400);
    expect(
      (day2TooEarlyComplete.body.error as { message: string }).message,
    ).toContain("20 分钟");

    vi.advanceTimersByTime(20 * 60 * 1000 + 2000);

    const completeOk = await callOrdersHttp(t, {
      body: {
        checklistDone: ["喂食", "换水", "拍照反馈"],
        dayIndex: 2,
        leaveLatitude: 39.9999,
        leaveLongitude: 116.327,
        leavePhoto: leaveUpload.path,
        photos: [proc1Upload.path, proc2Upload.path],
      },
      method: "POST",
      path: `/v1/orders/${awarded.orderId}/complete`,
      token: winner.token,
    });
    expect(completeOk.status).toBe(200);
    expect((completeOk.body.data as { status: string }).status).toBe(
      "PENDING_CONFIRM",
    );

    const completeIdempotent = await callOrdersHttp(t, {
      body: { photos: [] },
      method: "POST",
      path: `/v1/orders/${awarded.orderId}/complete`,
      token: winner.token,
    });
    expect(completeIdempotent.status).toBe(200);

    const orderAfterComplete = await t.run(async (ctx) => {
      return await ctx.db.get("orders", awarded.orderId);
    });
    expect(orderAfterComplete?.autoConfirmAt).toBe(
      (orderAfterComplete?.completedAt ?? 0) + 24 * 60 * 60 * 1000,
    );

    const homePendingConfirm = await callOrdersHttp(t, {
      path: "/v1/owner/home",
      token: owner.token,
    });
    expect(homePendingConfirm.status).toBe(200);
    expect(
      (
        homePendingConfirm.body.data as {
          activeTrack: { progressPercent: number; status: string };
        }
      ).activeTrack,
    ).toMatchObject({
      progressPercent: 90,
      status: "PENDING_CONFIRM",
    });

    const confirmResp = await callOrdersHttp(t, {
      method: "POST",
      path: `/v1/orders/${awarded.orderId}/confirm`,
      token: owner.token,
    });
    expect(confirmResp.status).toBe(200);
    expect((confirmResp.body.data as { status: string }).status).toBe(
      "COMPLETED",
    );

    const confirmIdempotent = await callOrdersHttp(t, {
      method: "POST",
      path: `/v1/orders/${awarded.orderId}/confirm`,
      token: owner.token,
    });
    expect(confirmIdempotent.status).toBe(200);

    const postConfirm = await t.run(async (ctx) => {
      const ord = await ctx.db.get("orders", awarded.orderId);
      const sit = await ctx.db.get("users", winner.userId);
      const slots = await ctx.db
        .query("studentSlots")
        .withIndex("by_order_id", (q) => q.eq("orderId", awarded.orderId))
        .take(20);
      const settlement = await ctx.db
        .query("settlementRecords")
        .withIndex("by_order_id", (q) => q.eq("orderId", awarded.orderId))
        .first();

      return { ord, settlement, sit, slots };
    });
    expect(postConfirm.ord?.autoConfirmAt).toBeNull();
    expect(postConfirm.sit?.doneCount).toBe(1);
    expect(postConfirm.sit?.earlyBirdUsed).toBe(1);
    expect(postConfirm.slots).toHaveLength(0);
    expect(postConfirm.settlement?.status).toBe("ELIGIBLE");

    const ownerRate = await callOrdersHttp(t, {
      body: {
        comment: "非常细心专业",
        dimensions: { attitude: 5, punctuality: 5 },
        role: "OWNER",
        stars: 5,
      },
      method: "POST",
      path: `/v1/orders/${awarded.orderId}/rate`,
      token: owner.token,
    });
    expect(ownerRate.status).toBe(200);
    expect(
      (
        ownerRate.body.data as {
          order: { ratingStars: number };
          rated: boolean;
        }
      ).rated,
    ).toBe(true);
    expect(
      (ownerRate.body.data as { order: { ratingStars: number } }).order
        .ratingStars,
    ).toBe(5);

    const sitterRate = await callOrdersHttp(t, {
      body: { comment: "宠物主配合度高", role: "SITTER", stars: 5 },
      method: "POST",
      path: `/v1/orders/${awarded.orderId}/rate`,
      token: winner.token,
    });
    expect(sitterRate.status).toBe(200);
    expect((sitterRate.body.data as { rated: boolean }).rated).toBe(false);

    const sitterOrderView = await callOrdersHttp(t, {
      path: `/v1/orders/${awarded.orderId}?role=student`,
      token: winner.token,
    });
    expect(sitterOrderView.status).toBe(200);
    expect(sitterOrderView.body.data).toMatchObject({
      myBid: { student: { rating: 0 } },
      order: { ratingStars: 0 },
      rated: false,
      winner: { rating: 0 },
    });

    const sitterTaskViewAfterRate = await callOrdersHttp(t, {
      path: `/v1/tasks/${createdTask.id}?role=student`,
      token: winner.token,
    });
    expect(sitterTaskViewAfterRate.status).toBe(200);
    expect(sitterTaskViewAfterRate.body.data).toMatchObject({
      myBid: { student: { rating: 0 } },
      order: { ratingStars: 0 },
      rated: false,
      winner: { rating: 0 },
    });

    const ownerOrderView = await callOrdersHttp(t, {
      path: `/v1/orders/${awarded.orderId}?role=owner`,
      token: owner.token,
    });
    expect(ownerOrderView.status).toBe(200);
    expect(ownerOrderView.body.data).toMatchObject({
      order: { ratingStars: 5 },
      rated: true,
      winner: { rating: 5 },
    });

    const ownerOrderDefaultRole = await callOrdersHttp(t, {
      path: `/v1/orders/${awarded.orderId}`,
      token: owner.token,
    });
    expect(ownerOrderDefaultRole.status).toBe(200);
    expect(ownerOrderDefaultRole.body.data).toMatchObject({
      order: { ratingStars: 5 },
      rated: true,
    });

    const ownerTaskDefaultRole = await callOrdersHttp(t, {
      path: `/v1/tasks/${createdTask.id}`,
      token: owner.token,
    });
    expect(ownerTaskDefaultRole.status).toBe(200);
    expect(
      (ownerTaskDefaultRole.body.data as { bids: unknown[] }).bids,
    ).toHaveLength(2);

    const nonOwnerTaskDefaultRole = await callOrdersHttp(t, {
      path: `/v1/tasks/${createdTask.id}`,
      token: winner.token,
    });
    expect(nonOwnerTaskDefaultRole.status).toBe(403);

    const studentTasksResp = await callOrdersHttp(t, {
      path: "/v1/student/tasks",
      token: winner.token,
    });
    expect(studentTasksResp.status).toBe(200);
    const studentTasks = studentTasksResp.body.data as {
      order: { ratingStars: number };
      rated: boolean;
      winner: { rating: number };
    }[];
    expect(studentTasks).toHaveLength(1);
    expect(studentTasks[0]).toMatchObject({
      order: { ratingStars: 0 },
      rated: false,
      winner: { rating: 0 },
    });

    const loserTasksResp = await callOrdersHttp(t, {
      path: "/v1/student/tasks",
      token: loser.token,
    });
    expect(loserTasksResp.status).toBe(200);
    const loserTasks = loserTasksResp.body.data as Record<string, unknown>[];
    expect(loserTasks).toHaveLength(1);
    expect(loserTasks[0]?.order).toBeUndefined();
    expect(loserTasks[0]?.winner).toBeUndefined();
    expect(loserTasks[0]?.priceFen).toBe(0);

    const ownerCompletedTasks = await callOrdersHttp(t, {
      path: "/v1/owner/tasks?filter=completed",
      token: owner.token,
    });
    expect(ownerCompletedTasks.status).toBe(200);
    expect(ownerCompletedTasks.body.data as unknown[]).toHaveLength(1);

    const ownerHomeFinal = await callOrdersHttp(t, {
      path: "/v1/owner/home",
      token: owner.token,
    });
    expect(ownerHomeFinal.status).toBe(200);
    expect(
      (ownerHomeFinal.body.data as { profile: { completedOrders: number } })
        .profile.completedOrders,
    ).toBe(1);
  });

  test("handles reopen, cancel, owner task filters, cached daily tips, and community summary", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-10T02:00:00.000Z"));
    vi.stubEnv("STRICT_FULFILLMENT", "false");

    const t = createTestConvex();
    const owner = await createTestUserSession(t, {
      user: { name: "周主人", ownerVerified: true },
    });
    const sitter = await createTestUserSession(t, {
      user: {
        name: "钱宠护",
        ownerVerified: true,
        serviceLatitude: 39.9999,
        serviceLongitude: 116.327,
        serviceRadiusKm: 5,
      },
    });
    const petId = await createPet(t, owner.userId, { name: "可乐" });

    await t.run(async (ctx) => {
      await ctx.db.insert("petDailyTips", {
        humidityPct: 45,
        model: "glm-4-flash",
        ownerId: owner.userId,
        petId,
        petName: "可乐",
        species: "猫",
        tags: ["AI定制", "温水"],
        temperatureC: 5,
        tip: "AI定制护理建议",
        tipDate: "2026-12-10",
        title: "今日可乐专属提醒",
        updatedAt: Date.now(),
        weather: "晴",
      });
      const postId = await ctx.db.insert("communityPosts", {
        authorId: owner.userId,
        content: "晒晒今天的可乐",
        hugCount: 3,
        imageStorageIds: [],
        imageUrls: ["https://cdn.example/cat.jpg"],
        milestoneText: "2岁生日",
        moderationReason: "",
        moderationRisk: "LOW",
        moderationStatus: "APPROVED",
        mood: "BIRTHDAY",
        petBreed: "布偶猫",
        petId,
        petName: "可乐",
        reviewedAt: Date.now(),
        reviewedBy: "admin",
        reviewNote: "",
        riskPriority: 2,
        visibility: "PUBLIC",
      });
      await ctx.db.insert("communityPostHugs", {
        postId,
        userId: owner.userId,
      });
    });

    const homeWithTips = await callOrdersHttp(t, {
      path: "/v1/owner/home",
      token: owner.token,
    });
    expect(homeWithTips.status).toBe(200);
    const homeData = homeWithTips.body.data as {
      community: { latest: { huggedByMe: boolean; milestoneText: string }[] };
      dailyTip: { title: string };
    };
    expect(homeData.dailyTip.title).toBe("今日可乐专属提醒");
    expect(homeData.community.latest[0]).toMatchObject({
      huggedByMe: true,
      milestoneText: "2岁生日",
    });

    const published = await callOrdersHttp(t, {
      body: buildValidTaskBody(petId, { mode: "fixed" }),
      method: "POST",
      path: "/v1/tasks",
      token: owner.token,
    });
    expect(published.status).toBe(201);
    const taskId = (published.body.data as { id: Id<"tasks"> }).id;

    const fixedBid = await callOrdersHttp(t, {
      body: {
        agreementAccepted: true,
        agreementItems: SITTER_AGREEMENT_ITEMS,
        agreementVersion: AGREEMENT_VERSION,
        priceFen: 0,
      },
      method: "POST",
      path: `/v1/tasks/${taskId}/bids`,
      token: sitter.token,
    });
    expect(fixedBid.status).toBe(200);
    const bidId = (fixedBid.body.data as { myBid: { id: Id<"bids"> } }).myBid
      .id;

    const awarded = await callOrdersHttp(t, {
      body: { bidId },
      method: "POST",
      path: `/v1/tasks/${taskId}/award`,
      token: owner.token,
    });
    expect(awarded.status).toBe(200);
    const orderId = (awarded.body.data as { orderId: Id<"orders"> }).orderId;

    await t.run(async (ctx) => {
      await ctx.db.insert("payments", {
        amountFen: 8480,
        lastError: "",
        orderId,
        outTradeNo: "zp_reopen_1",
        paidAt: null,
        status: "PREPARED",
        updatedAt: Date.now(),
        wechatTransactionId: "",
      });
    });

    const biddingFilter = await callOrdersHttp(t, {
      path: "/v1/owner/tasks?filter=bidding",
      token: owner.token,
    });
    expect(biddingFilter.status).toBe(200);
    expect(biddingFilter.body.data as unknown[]).toHaveLength(1);

    const badFilter = await callOrdersHttp(t, {
      path: "/v1/owner/tasks?filter=bogus",
      token: owner.token,
    });
    expect(badFilter.status).toBe(400);

    const reopenResp = await callOrdersHttp(t, {
      method: "POST",
      path: `/v1/tasks/${taskId}/reopen`,
      token: owner.token,
    });
    expect(reopenResp.status).toBe(200);
    expect((reopenResp.body.data as { status: string }).status).toBe("BIDDING");

    const paymentAfterReopen = await t.run(async (ctx) => {
      return await ctx.db
        .query("payments")
        .withIndex("by_order_id", (q) => q.eq("orderId", orderId))
        .first();
    });
    expect(paymentAfterReopen?.status).toBe("CLOSED");

    const reAward = await callOrdersHttp(t, {
      body: { bidId },
      method: "POST",
      path: `/v1/tasks/${taskId}/award`,
      token: owner.token,
    });
    expect(reAward.status).toBe(200);
    const order2Id = (reAward.body.data as { orderId: Id<"orders"> }).orderId;

    const cancelResp = await callOrdersHttp(t, {
      method: "POST",
      path: `/v1/tasks/${taskId}/cancel`,
      token: owner.token,
    });
    expect(cancelResp.status).toBe(200);
    expect((cancelResp.body.data as { status: string }).status).toBe(
      "CANCELLED",
    );

    const secondOrder = await t.run(async (ctx) => {
      return await ctx.db.get("orders", order2Id);
    });
    expect(secondOrder?.status).toBe("CANCELLED");

    const relaxedTask = await callOrdersHttp(t, {
      body: buildValidTaskBody(petId, {
        mode: "fixed",
        timeWindow: "15:00-16:00",
      }),
      method: "POST",
      path: "/v1/tasks",
      token: owner.token,
    });
    const relaxedTaskId = (relaxedTask.body.data as { id: Id<"tasks"> }).id;
    const relaxedBid = await callOrdersHttp(t, {
      body: {
        agreementAccepted: true,
        agreementItems: SITTER_AGREEMENT_ITEMS,
        agreementVersion: AGREEMENT_VERSION,
        priceFen: 8000,
      },
      method: "POST",
      path: `/v1/tasks/${relaxedTaskId}/bids`,
      token: sitter.token,
    });
    const relaxedBidId = (relaxedBid.body.data as { myBid: { id: Id<"bids"> } })
      .myBid.id;
    const relaxedAward = await callOrdersHttp(t, {
      body: { bidId: relaxedBidId },
      method: "POST",
      path: `/v1/tasks/${relaxedTaskId}/award`,
      token: owner.token,
    });
    const relaxedOrderId = (relaxedAward.body.data as { orderId: Id<"orders"> })
      .orderId;
    await markOrderPaid(t, relaxedOrderId, Date.now());

    const fulfillingTasks = await callOrdersHttp(t, {
      path: "/v1/owner/tasks?filter=fulfilling",
      token: owner.token,
    });
    expect(fulfillingTasks.status).toBe(200);
    expect(fulfillingTasks.body.data as unknown[]).toHaveLength(1);

    const allTasks = await callOrdersHttp(t, {
      path: "/v1/owner/tasks",
      token: owner.token,
    });
    expect(allTasks.status).toBe(200);
    expect(allTasks.body.data as unknown[]).toHaveLength(2);

    vi.setSystemTime(new Date("2026-12-12T07:00:00.000Z"));

    const relaxedCheckIn = await callOrdersHttp(t, {
      method: "POST",
      path: `/v1/orders/${relaxedOrderId}/checkin`,
      rawBody: "",
      token: sitter.token,
    });
    expect(relaxedCheckIn.status).toBe(200);

    const p1 = await createOwnedUpload(t, sitter.userId, "r1.jpg");
    const p2 = await createOwnedUpload(t, sitter.userId, "r2.jpg");
    const relaxedComplete = await callOrdersHttp(t, {
      body: { photos: [p1.path, p2.path] },
      method: "POST",
      path: `/v1/orders/${relaxedOrderId}/complete`,
      token: sitter.token,
    });
    expect(relaxedComplete.status).toBe(200);

    const invalidJson = await callOrdersHttp(t, {
      method: "POST",
      path: "/v1/tasks",
      rawBody: "{bad json",
      token: owner.token,
    });
    expect(invalidJson.status).toBe(400);

    const unknownField = await callOrdersHttp(t, {
      body: { bidId, extra: true },
      method: "POST",
      path: `/v1/tasks/${taskId}/award`,
      token: owner.token,
    });
    expect(unknownField.status).toBe(400);

    const rejectedIdentityFields = await Promise.all([
      callOrdersHttp(t, {
        body: {
          ...buildValidTaskBody(petId, { mode: "fixed" }),
          ownerId: owner.userId,
        },
        method: "POST",
        path: "/v1/tasks",
        token: owner.token,
      }),
      callOrdersHttp(t, {
        body: {
          agreementAccepted: true,
          agreementItems: SITTER_AGREEMENT_ITEMS,
          agreementVersion: AGREEMENT_VERSION,
          priceFen: 8000,
          studentId: sitter.userId,
        },
        method: "POST",
        path: `/v1/tasks/${taskId}/bids`,
        token: sitter.token,
      }),
      callOrdersHttp(t, {
        body: { bidId, ownerId: owner.userId },
        method: "POST",
        path: `/v1/tasks/${taskId}/award`,
        token: owner.token,
      }),
      callOrdersHttp(t, {
        body: { photos: [p1.path, p2.path], studentId: sitter.userId },
        method: "POST",
        path: `/v1/orders/${relaxedOrderId}/complete`,
        token: sitter.token,
      }),
      callOrdersHttp(t, {
        body: { ownerId: owner.userId, stars: 5 },
        method: "POST",
        path: `/v1/orders/${relaxedOrderId}/rate`,
        token: owner.token,
      }),
    ]);

    for (const rejected of rejectedIdentityFields) {
      expect(rejected.status).toBe(400);
    }

    const opsReopenPaidCheck = await t
      .mutation(internal.orders.ops.cancelTask, {
        now: Date.now(),
        ownerId: owner.userId,
        taskId: relaxedTaskId,
      })
      .catch((err: unknown) => err);
    expect(opsReopenPaidCheck).toBeInstanceOf(Error);
  });
});
