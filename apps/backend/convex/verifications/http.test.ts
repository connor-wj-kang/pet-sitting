import { afterEach, describe, expect, test, vi } from "vitest";

import type { ActionCtx } from "../_generated/server";
import type { TestConvexInstance } from "../test.setup";

import { api } from "../_generated/api";
import { IDENTITY_CONSENT_VERSION } from "../legal/model";
import { createApiRouter } from "../lib/http";
import {
  createTestConvex,
  createTestUserSession,
  signUpTestAdmin,
} from "../test.setup";
import { verificationsHttp } from "./http";
import { isAdultChinaIdNumber } from "./model";

const ADULT_ID_A = "11010519491231002X";
const ADULT_ID_B = "110101199003071575";
const MINOR_ID = "110101201501010011";

const createVerificationsFetcher = (t: TestConvexInstance) => {
  const app = createApiRouter();
  app.route("/v1", verificationsHttp);

  return async (path: string, init?: RequestInit): Promise<Response> => {
    const ctx = {
      runAction: t.action,
      runMutation: t.mutation,
      runQuery: t.query,
    } as ActionCtx;

    return await app.fetch(
      new Request(`https://example.test${path}`, init),
      ctx,
    );
  };
};

const jsonInit = (
  body: unknown,
  token: string,
  method = "POST",
): RequestInit => ({
  body: JSON.stringify(body),
  headers: {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  },
  method,
});

describe("verifications HTTP router & ops", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  test("submits student verification with PII encryption, dedup, and transparent admin decryption", async () => {
    const t = createTestConvex();
    const fetchVerif = createVerificationsFetcher(t);
    const { asAdmin } = await signUpTestAdmin(t);
    const userA = await createTestUserSession(t, { user: { name: "陈同学" } });
    const userB = await createTestUserSession(t, { user: { name: "王同学" } });

    vi.stubEnv(
      "PII_ENCRYPTION_KEY",
      "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
    );

    const invalidName = await fetchVerif(
      "/v1/student/verification",
      jsonInit(
        {
          chsiCode: "AB12CD34EF56",
          enrollmentYear: 2024,
          major: "计算机",
          realName: "陈",
          school: "北京大学",
          studentNo: "20240001",
        },
        userA.token,
      ),
    );
    expect(invalidName.status).toBe(400);

    const invalidYear = await fetchVerif(
      "/v1/student/verification",
      jsonInit(
        {
          chsiCode: "AB12CD34EF56",
          enrollmentYear: 1970,
          major: "计算机",
          realName: "陈小雅",
          school: "北京大学",
          studentNo: "20240001",
        },
        userA.token,
      ),
    );
    expect(invalidYear.status).toBe(400);

    const okRes = await fetchVerif(
      "/v1/student/verification",
      jsonInit(
        {
          chsiCode: "ab12-cd34 ef56",
          enrollmentYear: 2024,
          major: "动物医学",
          realName: "陈小雅",
          school: "中国农业大学",
          studentNo: "2024-010899",
        },
        userA.token,
      ),
    );
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toMatchObject({
      data: {
        school: "中国农业大学",
        verification: "高校徽章审核中",
        verificationStatus: "PENDING",
      },
    });

    const rawRow = await t.run(async (ctx) => {
      return await ctx.db
        .query("studentVerifications")
        .withIndex("by_user_id", (q) => q.eq("userId", userA.userId))
        .first();
    });
    expect(rawRow?.realName.startsWith("enc:v1:")).toBe(true);
    expect(rawRow?.chsiCode.startsWith("enc:v1:")).toBe(true);

    const adminList = await asAdmin.query(
      api.verifications.admin.listStudentVerifications,
      { paginationOpts: { cursor: null, numItems: 10 }, status: "PENDING" },
    );
    const pendingItem = adminList.page[0];
    expect(pendingItem?.realNameMasked).toBe("陈*雅");
    expect(pendingItem?.chsiCodeMasked).toBe("AB******EF56");
    expect(pendingItem?.studentNoMasked).toBe("*******0899");
    expect("realName" in (pendingItem ?? {})).toBe(false);
    expect("chsiCode" in (pendingItem ?? {})).toBe(false);
    expect("studentNo" in (pendingItem ?? {})).toBe(false);

    if (!pendingItem) {
      expect.unreachable("Expected pending student verification item");
    }

    const revealed = await asAdmin.mutation(
      api.verifications.admin.revealStudentPii,
      { id: pendingItem._id },
    );
    expect(revealed).toEqual({
      chsiCode: "AB12CD34EF56",
      id: pendingItem._id,
      realName: "陈小雅",
      studentNo: "2024-010899",
    });

    const duplicatePending = await fetchVerif(
      "/v1/student/verification",
      jsonInit(
        {
          chsiCode: "ZZ99YY88XX77",
          enrollmentYear: 2024,
          major: "动物医学",
          realName: "陈小雅",
          school: "中国农业大学",
          studentNo: "2024010899",
        },
        userA.token,
      ),
    );
    expect(duplicatePending.status).toBe(409);

    const duplicateChsi = await fetchVerif(
      "/v1/student/verification",
      jsonInit(
        {
          chsiCode: "AB12CD34EF56",
          enrollmentYear: 2024,
          major: "数学",
          realName: "王大明",
          school: "清华大学",
          studentNo: "20240999",
        },
        userB.token,
      ),
    );
    expect(duplicateChsi.status).toBe(409);
  });

  test("handles manual identity verification, validation, and transparent admin revealIdentityPii", async () => {
    vi.setSystemTime(Date.UTC(2026, 11, 10, 8, 0, 0));
    const t = createTestConvex();
    const fetchVerif = createVerificationsFetcher(t);
    const { asAdmin } = await signUpTestAdmin(t);
    const userA = await createTestUserSession(t, { user: { name: "林宠主" } });
    const userB = await createTestUserSession(t, {
      user: { name: "另一用户" },
    });

    vi.stubEnv(
      "PII_ENCRYPTION_KEY",
      "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
    );

    const initialRes = await fetchVerif("/v1/identity/verification", {
      headers: { Authorization: `Bearer ${userA.token}` },
    });
    expect(initialRes.status).toBe(200);
    expect(await initialRes.json()).toMatchObject({
      data: {
        consentVersion: IDENTITY_CONSENT_VERSION,
        faceIdEnabled: false,
        faceIdProvider: "MANUAL_REVIEW",
        verification: { status: "UNVERIFIED", userId: userA.userId },
      },
    });

    expect(isAdultChinaIdNumber("123", Date.now())).toBe(false);
    expect(isAdultChinaIdNumber("110101200002300011", Date.now())).toBe(false);

    const minorRes = await fetchVerif(
      "/v1/identity/verification",
      jsonInit(
        {
          consent: true,
          consentVersion: IDENTITY_CONSENT_VERSION,
          idNumber: MINOR_ID,
          realName: "小朋友",
        },
        userA.token,
      ),
    );
    expect(minorRes.status).toBe(400);
    expect(await minorRes.json()).toMatchObject({
      error: {
        code: "VALIDATION_ERROR",
        message: "需年满 18 周岁方可完成实名认证",
      },
    });

    const badIdRes = await fetchVerif(
      "/v1/identity/verification",
      jsonInit(
        {
          consent: true,
          consentVersion: IDENTITY_CONSENT_VERSION,
          idNumber: "110105194912310020",
          realName: "林晓芸",
        },
        userA.token,
      ),
    );
    expect(badIdRes.status).toBe(400);

    const noConsentRes = await fetchVerif(
      "/v1/identity/verification",
      jsonInit(
        {
          consent: false,
          consentVersion: IDENTITY_CONSENT_VERSION,
          idNumber: ADULT_ID_A,
          realName: "林晓芸",
        },
        userA.token,
      ),
    );
    expect(noConsentRes.status).toBe(400);

    const submitRes = await fetchVerif(
      "/v1/identity/verification",
      jsonInit(
        {
          consent: true,
          consentVersion: IDENTITY_CONSENT_VERSION,
          idNumber: ADULT_ID_A,
          realName: "林晓芸",
        },
        userA.token,
      ),
    );
    expect(submitRes.status).toBe(201);
    const submitJson = (await submitRes.json()) as {
      data: {
        id: string;
        idNumberMasked: string;
        realName: string;
        status: string;
      };
    };
    expect(submitJson.data.status).toBe("PENDING");
    expect(submitJson.data.realName).toBe("林晓芸");
    expect(submitJson.data.idNumberMasked).toBe("110***********002X");

    const dupUserB = await fetchVerif(
      "/v1/identity/verification",
      jsonInit(
        {
          consent: true,
          consentVersion: IDENTITY_CONSENT_VERSION,
          idNumber: ADULT_ID_A,
          realName: "冒用人",
        },
        userB.token,
      ),
    );
    expect(dupUserB.status).toBe(409);

    const adminList = await asAdmin.query(
      api.verifications.admin.listIdentityVerifications,
      { paginationOpts: { cursor: null, numItems: 10 }, status: "PENDING" },
    );
    expect(adminList.page[0]?.realNameMasked).toBe("林*芸");

    const firstId = adminList.page[0]?._id;
    expect(firstId).toBeDefined();

    if (firstId !== undefined) {
      const revealed = await asAdmin.mutation(
        api.verifications.admin.revealIdentityPii,
        { id: firstId },
      );
      expect(revealed).toEqual({
        id: firstId,
        idNumber: ADULT_ID_A,
        realName: "林晓芸",
      });
    }
  });

  test("handles FaceID start and complete flows including pending, pass, fail, and 503", async () => {
    const t = createTestConvex();
    const fetchVerif = createVerificationsFetcher(t);
    const user = await createTestUserSession(t, {
      user: {
        name: "周同学",
        serviceLatitude: 39.993,
        serviceLongitude: 116.306,
      },
    });

    const unconfiguredStart = await fetchVerif(
      "/v1/identity/faceid/start",
      jsonInit(
        {
          consent: true,
          consentVersion: IDENTITY_CONSENT_VERSION,
          idNumber: ADULT_ID_B,
          realName: "周晓明",
        },
        user.token,
      ),
    );
    expect(unconfiguredStart.status).toBe(503);

    const unconfiguredComplete = await fetchVerif(
      "/v1/identity/faceid/result",
      jsonInit({}, user.token),
    );
    expect(unconfiguredComplete.status).toBe(503);

    vi.stubEnv("TENCENT_FACEID_SECRET_ID", "AKID_TEST");
    vi.stubEnv("TENCENT_FACEID_SECRET_KEY", "SECRET_TEST");
    vi.stubEnv("TENCENT_FACEID_RULE_ID", "rule_01");

    const statusWithFaceId = await fetchVerif("/v1/identity/verification", {
      headers: { Authorization: `Bearer ${user.token}` },
    });
    expect(await statusWithFaceId.json()).toMatchObject({
      data: { faceIdEnabled: true, faceIdProvider: "TENCENT_FACEID" },
    });

    const missingBizToken = await fetchVerif(
      "/v1/identity/faceid/result",
      jsonInit({}, user.token),
    );
    expect(missingBizToken.status).toBe(400);

    let mode: "fail" | "pass" | "pending" = "pending";
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (_url, init) => {
        const headers = new Headers(init?.headers);
        const action = headers.get("X-TC-Action");

        if (action === "DetectAuth") {
          return new Response(
            JSON.stringify({
              Response: {
                BizToken: `biz_tok_${mode}`,
                RequestId: "req_1",
                Url: "https://faceid.test/verify",
              },
            }),
            { status: 200 },
          );
        }

        if (mode === "pending") {
          return new Response(
            JSON.stringify({
              Response: {
                Error: {
                  Code: "FailedOperation.UnFinished",
                  Message: "still pending",
                },
              },
            }),
            { status: 200 },
          );
        }

        if (mode === "fail") {
          return new Response(
            JSON.stringify({
              Response: {
                Text: {
                  Comparemsg: "相似度不足",
                  Comparestatus: -1,
                  ErrCode: 1001,
                  Livestatus: 0,
                  Sim: "32.0",
                },
              },
            }),
            { status: 200 },
          );
        }

        return new Response(
          JSON.stringify({
            Response: {
              Text: {
                Comparestatus: 0,
                ErrCode: 0,
                Livestatus: 0,
                Sim: "97.8",
              },
            },
          }),
          { status: 200 },
        );
      });

    const start1 = await fetchVerif(
      "/v1/identity/faceid/start",
      jsonInit(
        {
          consent: true,
          consentVersion: IDENTITY_CONSENT_VERSION,
          idNumber: ADULT_ID_B,
          realName: "周晓明",
        },
        user.token,
      ),
    );
    expect(start1.status).toBe(201);
    expect(await start1.json()).toMatchObject({
      data: {
        bizToken: "biz_tok_pending",
        provider: "TENCENT_FACEID",
        verifyUrl: "https://faceid.test/verify",
      },
    });

    const completePending = await fetchVerif(
      "/v1/identity/faceid/result",
      jsonInit({}, user.token),
    );
    expect(completePending.status).toBe(200);
    expect(await completePending.json()).toMatchObject({
      data: { passed: false, pending: true },
    });

    const otherUser = await createTestUserSession(t, {
      user: { name: "其他用户" },
    });
    const fetchCallsBeforeIdor = fetchSpy.mock.calls.length;
    const idorResult = await fetchVerif(
      "/v1/identity/faceid/result",
      jsonInit({ bizToken: "biz_tok_pending" }, otherUser.token),
    );
    expect(idorResult.status).toBe(404);
    expect(fetchSpy.mock.calls.length).toBe(fetchCallsBeforeIdor);

    mode = "fail";
    const start2 = await fetchVerif(
      "/v1/identity/faceid/start",
      jsonInit(
        {
          consent: true,
          consentVersion: IDENTITY_CONSENT_VERSION,
          idNumber: ADULT_ID_B,
          realName: "周晓明",
        },
        user.token,
      ),
    );
    expect(start2.status).toBe(201);

    const completeFail = await fetchVerif(
      "/v1/identity/faceid/result",
      jsonInit({ bizToken: "biz_tok_fail" }, user.token),
    );
    expect(completeFail.status).toBe(200);
    expect(await completeFail.json()).toMatchObject({
      data: {
        passed: false,
        pending: false,
        verification: { reviewNote: "相似度不足", status: "REJECTED" },
      },
    });

    mode = "pass";
    const start3 = await fetchVerif(
      "/v1/identity/faceid/start",
      jsonInit(
        {
          consent: true,
          consentVersion: IDENTITY_CONSENT_VERSION,
          idNumber: ADULT_ID_B,
          realName: "周晓明",
        },
        user.token,
      ),
    );
    expect(start3.status).toBe(201);

    const completePass = await fetchVerif(
      "/v1/identity/faceid/result",
      jsonInit({ bizToken: "biz_tok_pass" }, user.token),
    );
    expect(completePass.status).toBe(200);
    expect(await completePass.json()).toMatchObject({
      data: {
        passed: true,
        pending: false,
        similarity: 97.8,
        verification: { status: "VERIFIED" },
      },
    });

    const completeReplay = await fetchVerif(
      "/v1/identity/faceid/result",
      jsonInit({ bizToken: "biz_tok_pass" }, user.token),
    );
    expect(completeReplay.status).toBe(200);

    const updatedUser = await t.run(async (ctx) => {
      return await ctx.db.get("users", user.userId);
    });
    expect(updatedUser?.ownerVerified).toBe(true);
    expect(updatedUser?.sitterLocationActive).toBe(true);
    expect(updatedUser?.serviceGeohash4).toHaveLength(4);
    expect(updatedUser?.serviceGeohash5).toHaveLength(5);

    const startAfterVerified = await fetchVerif(
      "/v1/identity/faceid/start",
      jsonInit(
        {
          consent: true,
          consentVersion: IDENTITY_CONSENT_VERSION,
          idNumber: ADULT_ID_B,
          realName: "周晓明",
        },
        user.token,
      ),
    );
    expect(startAfterVerified.status).toBe(409);
  });

  test("covers remaining validation, conflict, and upstream FaceID failure paths", async () => {
    const t = createTestConvex();
    const fetchVerif = createVerificationsFetcher(t);
    const now = Date.now();
    const user = await createTestUserSession(t, { now });
    const verifiedStudent = await createTestUserSession(t, {
      now,
      user: {
        studentStatus: "VERIFIED",
        studentVerified: true,
        verificationExpiresAt: now + 86_400_000,
      },
    });

    const studentValidationCases = [
      {
        chsiCode: "AB12CD34EF56",
        enrollmentYear: 2024,
        major: "计算机",
        realName: "李小明",
        school: "",
        studentNo: "20240001",
      },
      {
        chsiCode: "AB12CD34EF56",
        enrollmentYear: 2024,
        major: "计算机",
        realName: "李小明",
        school: "北京大学",
        studentNo: "bad#no",
      },
      {
        chsiCode: "AB12CD34EF56",
        enrollmentYear: 2024,
        major: "专".repeat(81),
        realName: "李小明",
        school: "北京大学",
        studentNo: "20240001",
      },
      {
        chsiCode: "123",
        enrollmentYear: 2024,
        major: "计算机",
        realName: "李小明",
        school: "北京大学",
        studentNo: "20240001",
      },
    ];

    for (const payload of studentValidationCases) {
      const res = await fetchVerif(
        "/v1/student/verification",
        jsonInit(payload, user.token),
      );
      expect(res.status).toBe(400);
    }

    const alreadyVerifiedStudent = await fetchVerif(
      "/v1/student/verification",
      jsonInit(
        {
          chsiCode: "AB12CD34EF56",
          enrollmentYear: 2024,
          major: "计算机",
          realName: "李小明",
          school: "北京大学",
          studentNo: "20240001",
        },
        verifiedStudent.token,
      ),
    );
    expect(alreadyVerifiedStudent.status).toBe(409);

    const shortIdName = await fetchVerif(
      "/v1/identity/verification",
      jsonInit(
        {
          consent: true,
          consentVersion: IDENTITY_CONSENT_VERSION,
          idNumber: ADULT_ID_A,
          realName: "林",
        },
        user.token,
      ),
    );
    expect(shortIdName.status).toBe(400);

    const submitManual = await fetchVerif(
      "/v1/identity/verification",
      jsonInit(
        {
          consent: true,
          consentVersion: IDENTITY_CONSENT_VERSION,
          idNumber: ADULT_ID_A,
          realName: "林晓芸",
        },
        user.token,
      ),
    );
    expect(submitManual.status).toBe(201);

    const dupManual = await fetchVerif(
      "/v1/identity/verification",
      jsonInit(
        {
          consent: true,
          consentVersion: IDENTITY_CONSENT_VERSION,
          idNumber: ADULT_ID_A,
          realName: "林晓芸",
        },
        user.token,
      ),
    );
    expect(dupManual.status).toBe(409);

    vi.stubEnv("TENCENT_FACEID_SECRET_ID", "AKID_TEST");
    vi.stubEnv("TENCENT_FACEID_SECRET_KEY", "SECRET_TEST");
    vi.stubEnv("TENCENT_FACEID_RULE_ID", "rule_01");

    const faceIdBlockedByManual = await fetchVerif(
      "/v1/identity/faceid/start",
      jsonInit(
        {
          consent: true,
          consentVersion: IDENTITY_CONSENT_VERSION,
          idNumber: ADULT_ID_A,
          realName: "林晓芸",
        },
        user.token,
      ),
    );
    expect(faceIdBlockedByManual.status).toBe(409);

    const user2 = await createTestUserSession(t, { now });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network down"));

    const startFailed = await fetchVerif(
      "/v1/identity/faceid/start",
      jsonInit(
        {
          consent: true,
          consentVersion: IDENTITY_CONSENT_VERSION,
          idNumber: ADULT_ID_B,
          realName: "周晓明",
        },
        user2.token,
      ),
    );
    expect(startFailed.status).toBe(502);

    const completeNotFound = await fetchVerif(
      "/v1/identity/faceid/result",
      jsonInit({ bizToken: "nonexistent_tok" }, user2.token),
    );
    expect(completeNotFound.status).toBe(404);

    await t.run(async (ctx) => {
      await ctx.db.insert("identityVerifications", {
        bizToken: "owned_fail_tok",
        consentVersion: IDENTITY_CONSENT_VERSION,
        faceVerifyUrl: "https://faceid.test/verify",
        idNumber: ADULT_ID_B,
        idNumberMask: "110***********1575",
        provider: "TENCENT_FACEID",
        realName: "周晓明",
        reviewedAt: null,
        reviewedBy: "",
        reviewNote: "",
        status: "PENDING",
        submittedAt: now,
        updatedAt: now,
        userId: user2.userId,
        verifiedAt: null,
      });
    });

    const completeFailed = await fetchVerif(
      "/v1/identity/faceid/result",
      jsonInit({ bizToken: "owned_fail_tok" }, user2.token),
    );
    expect(completeFailed.status).toBe(502);
  });
});
