import { afterEach, describe, expect, test, vi } from "vitest";

import type { Id } from "./_generated/dataModel";

import { api, internal } from "./_generated/api";
import http from "./http";
import {
  AGREEMENT_VERSION,
  IDENTITY_CONSENT_VERSION,
  OWNER_REQUIRED_ITEMS,
  SITTER_REQUIRED_ITEMS,
} from "./legal/model";
import { parseShanghaiDateTimeMs } from "./lib/time";
import { createTestConvex, signUpTestAdmin } from "./test.setup";

const ADULT_ID = "11010519491231002X";
const OWNER_ADULT_ID = "110105199001010029";
const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

const jsonReq = (
  body: unknown,
  token?: string,
  method = "POST",
): RequestInit => ({
  body: JSON.stringify(body),
  headers: {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    "Content-Type": "application/json",
  },
  method,
});

const authGet = (token: string): RequestInit => ({
  headers: { Authorization: `Bearer ${token}` },
  method: "GET",
});

const EXPECTED_MINIPROGRAM_ROUTES: readonly [string, string][] = [
  ["GET", "/v1/health"],
  ["GET", "/v1/healthz"],
  ["POST", "/v1/uploads"],
  ["GET", "/v1/legal/user-agreement"],
  ["POST", "/v1/auth/wechat/login"],
  ["GET", "/v1/auth/me"],
  ["POST", "/v1/auth/logout"],
  ["POST", "/v1/profile"],
  ["POST", "/v1/onboarding/complete"],
  ["POST", "/v1/onboarding/switch-role"],
  ["GET", "/v1/owner/address"],
  ["POST", "/v1/owner/address"],
  ["GET", "/v1/owner/profile"],
  ["GET", "/v1/owner/pets"],
  ["POST", "/v1/pets"],
  ["GET", "/v1/pets/:id"],
  ["POST", "/v1/pets/:id"],
  ["GET", "/v1/sitters/nearby"],
  ["GET", "/v1/sitters/match"],
  ["GET", "/v1/sitters/:id/reviews"],
  ["POST", "/v1/sitter/profile"],
  ["POST", "/v1/student/location"],
  ["GET", "/v1/student/profile"],
  ["POST", "/v1/student/verification"],
  ["GET", "/v1/identity/verification"],
  ["POST", "/v1/identity/verification"],
  ["POST", "/v1/identity/faceid/start"],
  ["POST", "/v1/identity/faceid/result"],
  ["GET", "/v1/meta"],
  ["GET", "/v1/owner/home"],
  ["GET", "/v1/owner/tasks"],
  ["POST", "/v1/tasks"],
  ["GET", "/v1/tasks/:id"],
  ["POST", "/v1/tasks/:id/bids"],
  ["POST", "/v1/tasks/:id/award"],
  ["POST", "/v1/tasks/:id/reopen"],
  ["POST", "/v1/tasks/:id/cancel"],
  ["GET", "/v1/orders/:id"],
  ["POST", "/v1/orders/:id/checkin"],
  ["POST", "/v1/orders/:id/checklist"],
  ["POST", "/v1/orders/:id/complete"],
  ["POST", "/v1/orders/:id/confirm"],
  ["POST", "/v1/orders/:id/rate"],
  ["GET", "/v1/orders/:id/messages"],
  ["POST", "/v1/orders/:id/messages"],
  ["GET", "/v1/student/tasks/available"],
  ["GET", "/v1/student/tasks"],
  ["GET", "/v1/agreements/current"],
  ["GET", "/v1/orders/:id/agreement"],
  ["POST", "/v1/orders/:id/payments"],
  ["GET", "/v1/orders/:id/payments/:paymentId"],
  ["POST", "/v1/orders/:id/refunds"],
  ["POST", "/v1/payments/wechat/notify"],
  ["POST", "/v1/refunds/wechat/notify"],
  ["POST", "/v1/pricing/preview"],
  ["POST", "/v1/orders/:id/disputes"],
  ["GET", "/v1/student/earnings"],
  ["POST", "/v1/student/withdrawals"],
  ["GET", "/v1/community/posts"],
  ["GET", "/v1/community/posts/:id"],
  ["POST", "/v1/community/posts/:id/hug"],
  ["POST", "/v1/community/posts"],
  ["GET", "/v1/wechat/content-security/notify"],
  ["POST", "/v1/wechat/content-security/notify"],
];

describe("http router", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  test("serves GET /v1/health via Hono router backed by Convex query", async () => {
    const t = createTestConvex();

    const response = await t.fetch("/v1/health", { method: "GET" });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok" });
  });

  test("serves GET /v1/healthz with ISO timestamp", async () => {
    const t = createTestConvex();

    const response = await t.fetch("/v1/healthz", { method: "GET" });
    const body = (await response.json()) as { status: string; time: string };

    expect(response.status).toBe(200);
    expect(body.status).toBe("ok");
    expect(body.time).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(Object.keys(body).sort()).toEqual(["status", "time"]);
  });

  test("returns structured 404 JSON for unknown HTTP routes", async () => {
    const t = createTestConvex();

    const response = await t.fetch("/v1/unknown", { method: "GET" });

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      error: {
        code: "NOT_FOUND",
        message: "Endpoint not found",
      },
    });
  });

  test("registers all 64 non-admin /v1 routes with zero /v1/admin/* exposure", () => {
    const routes = http.getRoutes();
    const registered = new Set(
      routes.map(([path, method]) => `${method} ${path}`),
    );

    expect(EXPECTED_MINIPROGRAM_ROUTES).toHaveLength(64);

    for (const [method, path] of EXPECTED_MINIPROGRAM_ROUTES) {
      expect(registered.has(`${method} ${path}`)).toBe(true);
    }

    for (const [path] of routes) {
      expect(path.startsWith("/v1/admin")).toBe(false);
    }
  });

  test("runs full cross-domain MiniProgram E2E journey through mounted /v1 router", async () => {
    vi.stubEnv("DEV_AUTH", "true");
    vi.stubEnv("STRICT_FULFILLMENT", "false");
    vi.stubEnv("UGC_AUTO_APPROVE_TEXT", "true");

    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t);

    const ownerLoginRes = await t.fetch(
      "/v1/auth/wechat/login",
      jsonReq({ deviceId: "e2e_owner", nickname: "林宠主" }),
    );
    expect(ownerLoginRes.status).toBe(200);
    const ownerSession = (await ownerLoginRes.json()) as {
      data: { profile: { id: Id<"users"> }; token: string };
    };
    const ownerToken = ownerSession.data.token;

    const sitterLoginRes = await t.fetch(
      "/v1/auth/wechat/login",
      jsonReq({ deviceId: "e2e_sitter", nickname: "周同学" }),
    );
    expect(sitterLoginRes.status).toBe(200);
    const sitterSession = (await sitterLoginRes.json()) as {
      data: { profile: { id: string }; token: string };
    };
    const sitterToken = sitterSession.data.token;
    const sitterId = sitterSession.data.profile.id;

    const profileRes = await t.fetch(
      "/v1/profile",
      jsonReq({ name: "林宠主更新" }, ownerToken),
    );
    expect(profileRes.status).toBe(200);

    const addrRes = await t.fetch(
      "/v1/owner/address",
      jsonReq(
        {
          community: "燕园社区",
          detail: "3栋201室",
          latitude: 39.992,
          locationName: "燕园社区",
          longitude: 116.306,
        },
        ownerToken,
      ),
    );
    expect(addrRes.status).toBe(200);

    const uploadForm = new FormData();
    uploadForm.append("file", new Blob([PNG_BYTES]), "pet.png");
    const uploadRes = await t.fetch("/v1/uploads", {
      body: uploadForm,
      headers: { Authorization: `Bearer ${ownerToken}` },
      method: "POST",
    });
    expect(uploadRes.status).toBe(200);
    const uploadJson = (await uploadRes.json()) as {
      data: { path: string };
    };

    const petRes = await t.fetch(
      "/v1/pets",
      jsonReq(
        {
          age: "2岁",
          breed: "英短",
          image: uploadJson.data.path,
          name: "糯米",
          note: "怕生",
          species: "猫",
        },
        ownerToken,
      ),
    );
    expect(petRes.status).toBe(201);
    const petJson = (await petRes.json()) as { data: { id: string } };

    const getPetRes = await t.fetch(
      `/v1/pets/${petJson.data.id}`,
      authGet(ownerToken),
    );
    expect(getPetRes.status).toBe(200);
    expect(await getPetRes.json()).toMatchObject({
      data: { id: petJson.data.id, name: "糯米", note: "怕生" },
    });

    const editPetRes = await t.fetch(
      `/v1/pets/${petJson.data.id}`,
      jsonReq(
        {
          age: "3岁",
          breed: "英短银渐层",
          flags: ["温顺粘人"],
          name: "糯米",
          note: "怕生但爱吃冻干",
          species: "猫",
        },
        ownerToken,
      ),
    );
    expect(editPetRes.status).toBe(200);
    expect(await editPetRes.json()).toMatchObject({
      data: {
        age: "3岁",
        breed: "英短银渐层",
        flags: ["温顺粘人"],
        id: petJson.data.id,
        name: "糯米",
        note: "怕生但爱吃冻干",
      },
    });

    const sitterRegRes = await t.fetch(
      "/v1/sitter/register",
      jsonReq(
        {
          acceptedCategories: ["FEEDING", "WALKING"],
          intro: "资深爱宠人",
          maxDogWeightKg: 15,
        },
        sitterToken,
      ),
    );
    expect(sitterRegRes.status).toBe(200);

    const sitterLocRes = await t.fetch(
      "/v1/student/location",
      jsonReq(
        { latitude: 39.993, longitude: 116.307, radiusKm: 5 },
        sitterToken,
      ),
    );
    expect(sitterLocRes.status).toBe(200);

    const sitterProfRes = await t.fetch(
      "/v1/sitter/profile",
      jsonReq(
        {
          acceptedCategories: ["FEEDING", "WALKING"],
          intro: "资深爱宠人",
          maxDogWeightKg: 15,
        },
        sitterToken,
      ),
    );
    expect(sitterProfRes.status).toBe(200);

    const sitterIdentityRes = await t.fetch(
      "/v1/identity/verification",
      jsonReq(
        {
          consent: true,
          consentVersion: IDENTITY_CONSENT_VERSION,
          idNumber: ADULT_ID,
          realName: "周晓明",
        },
        sitterToken,
      ),
    );
    expect(sitterIdentityRes.status).toBe(201);

    const ownerIdentityRes = await t.fetch(
      "/v1/identity/verification",
      jsonReq(
        {
          consent: true,
          consentVersion: IDENTITY_CONSENT_VERSION,
          idNumber: OWNER_ADULT_ID,
          realName: "林小猫",
        },
        ownerToken,
      ),
    );
    expect(ownerIdentityRes.status).toBe(201);

    const pendingIdPage = await asAdmin.query(
      api.verifications.admin.listIdentityVerifications,
      { paginationOpts: { cursor: null, numItems: 10 }, status: "PENDING" },
    );
    expect(pendingIdPage.page.length).toBe(2);

    for (const row of pendingIdPage.page) {
      await asAdmin.mutation(
        api.verifications.admin.approveIdentityVerification,
        { id: row._id },
      );
    }

    const matchRes = await t.fetch("/v1/sitters/match", authGet(ownerToken));
    expect(matchRes.status).toBe(200);
    const matchJson = (await matchRes.json()) as {
      data: { sitters: { id: string }[] };
    };
    expect(matchJson.data.sitters.map((s) => s.id)).toContain(sitterId);

    const previewRes = await t.fetch(
      "/v1/pricing/preview",
      jsonReq(
        {
          baseAmountFen: 8000,
          serviceCategory: "FEEDING",
          sitterId,
        },
        ownerToken,
      ),
    );
    expect(previewRes.status).toBe(200);

    const metaRes = await t.fetch("/v1/meta", authGet(ownerToken));
    expect(metaRes.status).toBe(200);
    const metaJson = (await metaRes.json()) as {
      data: {
        communities: string[];
        days: { value: string }[];
        serviceTypes: string[];
        timeWindows: string[];
      };
    };
    const community = metaJson.data.communities[0] ?? "马连洼·朗润园附近";
    const serviceDate =
      metaJson.data.days[1]?.value ?? metaJson.data.days[0]?.value ?? "";
    const timeWindow = metaJson.data.timeWindows[0] ?? "09:00-10:00";
    const secondTimeWindow = metaJson.data.timeWindows[1] ?? "14:00-15:00";
    const services =
      metaJson.data.serviceTypes.length > 0
        ? metaJson.data.serviceTypes.slice(0, 2)
        : ["喂食", "换水"];

    const userAgreementRes = await t.fetch("/v1/legal/user-agreement", {
      method: "GET",
    });
    expect(userAgreementRes.status).toBe(200);
    expect(userAgreementRes.headers.get("Cache-Control")).toBe(
      "public, max-age=300",
    );
    expect(userAgreementRes.headers.get("ETag")).toMatch(/^"[0-9a-f]{64}"$/);

    const agreementRes = await t.fetch(
      "/v1/agreements/current?role=owner",
      authGet(ownerToken),
    );
    expect(agreementRes.status).toBe(200);

    const publishPayload = {
      addressDetail: "3栋201室",
      agreementAccepted: true,
      agreementItems: OWNER_REQUIRED_ITEMS.map((item) => item.code),
      agreementVersion: AGREEMENT_VERSION,
      bidDurationMinutes: 60,
      budgetFen: 8000,
      community,
      latitude: 39.992,
      locationName: "燕园社区",
      longitude: 116.306,
      mode: "bid",
      note: "换水铲屎",
      petId: petJson.data.id,
      safetyConfirmed: true,
      serviceCategory: "FEEDING",
      serviceDate,
      serviceDateText: serviceDate,
      services,
      timeWindow,
    };

    const taskRes = await t.fetch(
      "/v1/tasks",
      jsonReq(publishPayload, ownerToken),
    );
    expect(taskRes.status).toBe(201);
    const taskJson = (await taskRes.json()) as { data: { id: string } };
    const taskId = taskJson.data.id;

    const hallRes = await t.fetch(
      "/v1/student/tasks/available",
      authGet(sitterToken),
    );
    expect(hallRes.status).toBe(200);

    const bidRes = await t.fetch(
      `/v1/tasks/${taskId}/bids`,
      jsonReq(
        {
          agreementAccepted: true,
          agreementItems: SITTER_REQUIRED_ITEMS.map((item) => item.code),
          agreementVersion: AGREEMENT_VERSION,
          message: "准时上门",
          priceFen: 8000,
        },
        sitterToken,
      ),
    );
    expect(bidRes.status).toBe(200);
    const bidJson = (await bidRes.json()) as {
      data: { myBid: { id: string } };
    };
    const bidId = bidJson.data.myBid.id;

    const awardRes = await t.fetch(
      `/v1/tasks/${taskId}/award`,
      jsonReq({ bidId }, ownerToken),
    );
    expect(awardRes.status).toBe(200);
    const awardJson = (await awardRes.json()) as {
      data: { orderId: string };
    };
    const orderId = awardJson.data.orderId;

    const reopenRes = await t.fetch(
      `/v1/tasks/${taskId}/reopen`,
      jsonReq({}, ownerToken),
    );
    expect(reopenRes.status).toBe(200);
    expect(await reopenRes.json()).toMatchObject({
      data: { id: taskId, status: "BIDDING" },
    });

    const bid2Res = await t.fetch(
      `/v1/tasks/${taskId}/bids`,
      jsonReq(
        {
          agreementAccepted: true,
          agreementItems: SITTER_REQUIRED_ITEMS.map((item) => item.code),
          agreementVersion: AGREEMENT_VERSION,
          message: "再次报价",
          priceFen: 8000,
        },
        sitterToken,
      ),
    );
    expect(bid2Res.status).toBe(200);
    const bid2Json = (await bid2Res.json()) as {
      data: { myBid: { id: string } };
    };

    const award2Res = await t.fetch(
      `/v1/tasks/${taskId}/award`,
      jsonReq({ bidId: bid2Json.data.myBid.id }, ownerToken),
    );
    expect(award2Res.status).toBe(200);
    const award2Json = (await award2Res.json()) as {
      data: { order: { amountFen: number }; orderId: string };
    };
    const activeOrderId = award2Json.data.orderId;
    expect(activeOrderId).not.toBe(orderId);

    await t.run(async (ctx) => {
      await ctx.db.patch("users", ownerSession.data.profile.id, {
        openId: "wx_openid_owner_e2e",
      });
    });

    const prepared = await t.mutation(internal.payments.ops.preparePayment, {
      now: Date.now(),
      orderId: activeOrderId,
      ownerId: ownerSession.data.profile.id,
    });
    await t.mutation(internal.payments.ops.applyPaymentNotice, {
      amountFen: award2Json.data.order.amountFen,
      now: Date.now(),
      outTradeNo: prepared.outTradeNo,
      successAt: Date.now(),
      tradeState: "SUCCESS",
      transactionId: "wx_tx_e2e_1",
    });

    const syncRes = await t.fetch(
      `/v1/orders/${activeOrderId}/payments/${prepared.paymentId}`,
      authGet(ownerToken),
    );
    expect(syncRes.status).toBe(503);
    expect(await syncRes.json()).toMatchObject({
      error: { code: "PAYMENT_NOT_CONFIGURED" },
    });

    const paidOrderRes = await t.fetch(
      `/v1/orders/${activeOrderId}`,
      authGet(ownerToken),
    );
    expect(paidOrderRes.status).toBe(200);
    expect(await paidOrderRes.json()).toMatchObject({
      data: {
        id: taskId,
        order: { id: activeOrderId, paymentStatus: "PAID", status: "PAID" },
        pet: { name: "糯米" },
        status: "BOOKED",
      },
    });

    const scheduledStartMs = parseShanghaiDateTimeMs(serviceDate, timeWindow);
    expect(scheduledStartMs).not.toBeNull();
    vi.setSystemTime(scheduledStartMs ?? Date.now());

    const checkInRes = await t.fetch(
      `/v1/orders/${activeOrderId}/checkin`,
      jsonReq({}, sitterToken),
    );
    expect(checkInRes.status).toBe(200);

    const checklistRes = await t.fetch(
      `/v1/orders/${activeOrderId}/checklist`,
      jsonReq({ checklistDone: ["添粮换水"] }, sitterToken),
    );
    expect(checklistRes.status).toBe(200);

    const sendMsgRes = await t.fetch(
      `/v1/orders/${activeOrderId}/messages`,
      jsonReq({ content: "糯米吃得很香" }, sitterToken),
    );
    expect(sendMsgRes.status).toBe(201);

    const listMsgRes = await t.fetch(
      `/v1/orders/${activeOrderId}/messages`,
      authGet(ownerToken),
    );
    expect(listMsgRes.status).toBe(200);

    const uploadProof = async (filename: string): Promise<string> => {
      const form = new FormData();
      form.append("file", new Blob([PNG_BYTES]), filename);
      const res = await t.fetch("/v1/uploads", {
        body: form,
        headers: { Authorization: `Bearer ${sitterToken}` },
        method: "POST",
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { data: { path: string } };

      return body.data.path;
    };
    const proof1 = await uploadProof("proof-1.png");
    const proof2 = await uploadProof("proof-2.png");

    const completeRes = await t.fetch(
      `/v1/orders/${activeOrderId}/complete`,
      jsonReq({ photos: [proof1, proof2] }, sitterToken),
    );
    expect(completeRes.status).toBe(200);

    const orderAgreementRes = await t.fetch(
      `/v1/orders/${activeOrderId}/agreement`,
      authGet(ownerToken),
    );
    expect(orderAgreementRes.status).toBe(200);
    expect(orderAgreementRes.headers.get("Cache-Control")).toBe("no-store");

    const confirmRes = await t.fetch(
      `/v1/orders/${activeOrderId}/confirm`,
      jsonReq({}, ownerToken),
    );
    expect(confirmRes.status).toBe(200);

    const rateRes = await t.fetch(
      `/v1/orders/${activeOrderId}/rate`,
      jsonReq({ comment: "非常靠谱", stars: 5 }, ownerToken),
    );
    expect(rateRes.status).toBe(200);

    const blindStudentProf = await t.fetch(
      "/v1/student/profile",
      authGet(sitterToken),
    );
    expect(blindStudentProf.status).toBe(200);
    expect(await blindStudentProf.json()).toMatchObject({
      data: { rating: 0 },
    });

    const earningsRes = await t.fetch(
      "/v1/student/earnings",
      authGet(sitterToken),
    );
    expect(earningsRes.status).toBe(200);
    const earningsJson = (await earningsRes.json()) as {
      data: { completedOrders: number; totalFen: number };
    };
    expect(earningsJson.data.completedOrders).toBe(1);
    expect(earningsJson.data.totalFen).toBeGreaterThan(0);

    const postRes = await t.fetch(
      "/v1/community/posts",
      jsonReq(
        {
          content: "糯米今天状态超级棒",
          images: [],
          mood: "HAPPY",
          petId: petJson.data.id,
          visibility: "PUBLIC",
        },
        ownerToken,
      ),
    );
    expect(postRes.status).toBe(201);
    const postJson = (await postRes.json()) as { data: { id: string } };

    const feedRes = await t.fetch("/v1/community/posts", authGet(ownerToken));
    expect(feedRes.status).toBe(200);

    const hugRes = await t.fetch(
      `/v1/community/posts/${postJson.data.id}/hug`,
      jsonReq({}, sitterToken),
    );
    expect(hugRes.status).toBe(200);

    const homeRes = await t.fetch("/v1/owner/home", authGet(ownerToken));
    expect(homeRes.status).toBe(200);

    const cancelServiceDate = metaJson.data.days[4]?.value ?? serviceDate;
    const cancelTaskRes = await t.fetch(
      "/v1/tasks",
      jsonReq(
        {
          ...publishPayload,
          serviceDate: cancelServiceDate,
          serviceDateText: cancelServiceDate,
          timeWindow: secondTimeWindow,
        },
        ownerToken,
      ),
    );
    expect(cancelTaskRes.status).toBe(201);
    const cancelTaskJson = (await cancelTaskRes.json()) as {
      data: { id: string };
    };
    const cancelBidRes = await t.fetch(
      `/v1/tasks/${cancelTaskJson.data.id}/bids`,
      jsonReq(
        {
          agreementAccepted: true,
          agreementItems: SITTER_REQUIRED_ITEMS.map((item) => item.code),
          agreementVersion: AGREEMENT_VERSION,
          message: "可接",
          priceFen: 8000,
        },
        sitterToken,
      ),
    );
    const cancelBidJson = (await cancelBidRes.json()) as {
      data: { myBid: { id: string } };
    };
    await t.fetch(
      `/v1/tasks/${cancelTaskJson.data.id}/award`,
      jsonReq({ bidId: cancelBidJson.data.myBid.id }, ownerToken),
    );
    const cancelledRes = await t.fetch(
      `/v1/tasks/${cancelTaskJson.data.id}/cancel`,
      jsonReq({}, ownerToken),
    );
    expect(cancelledRes.status).toBe(200);
    expect(await cancelledRes.json()).toMatchObject({
      data: { status: "CANCELLED" },
    });

    const logoutRes = await t.fetch("/v1/auth/logout", jsonReq({}, ownerToken));
    expect(logoutRes.status).toBe(200);

    const meAfterLogout = await t.fetch("/v1/auth/me", authGet(ownerToken));
    expect(meAfterLogout.status).toBe(401);
  }, 30_000);
});
