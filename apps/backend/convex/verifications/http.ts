import { z } from "zod";

import { internal } from "../_generated/api";
import {
  assertTextContentSafe,
  WECHAT_CONTENT_SCENE,
} from "../lib/contentSecurity";
import { createAppError } from "../lib/errors";
import {
  createDomainRouter,
  getClientMetadata,
  okData,
  parseJsonBody,
  parseOptionalJsonBody,
  requireUserMiddleware,
} from "../lib/http";
import {
  DEFAULT_FACEID_PROVIDER,
  getEnvFaceIdConfig,
  getTencentFaceIdDetectResult,
  startTencentFaceIdDetectAuth,
} from "../lib/tencentFaceId";

const submitStudentVerificationSchema = z.object({
  chsiCode: z.string().optional().default(""),
  enrollmentYear: z.number(),
  major: z.string().optional().default(""),
  realName: z.string().optional().default(""),
  school: z.string().optional().default(""),
  studentNo: z.string().optional().default(""),
});

const submitIdentityVerificationSchema = z.object({
  consent: z.boolean().optional().default(false),
  consentVersion: z.string().optional().default(""),
  idNumber: z.string().optional().default(""),
  realName: z.string().optional().default(""),
});

const completeFaceIdSchema = z.object({
  bizToken: z.string().optional().default(""),
});

export const verificationsHttp = createDomainRouter();

verificationsHttp.post(
  "/student/verification",
  requireUserMiddleware,
  async (c) => {
    const user = c.var.currentUser;
    const body = await parseJsonBody(c, submitStudentVerificationSchema);

    await assertTextContentSafe(c.env, {
      fields: [body.school, body.major, body.realName],
      openId: user.openId,
      scene: WECHAT_CONTENT_SCENE.PROFILE,
      throwOnReview: true,
    });

    const student = await c.env.runMutation(
      internal.verifications.ops.submitStudentVerification,
      {
        chsiCode: body.chsiCode,
        enrollmentYear: body.enrollmentYear,
        major: body.major,
        now: Date.now(),
        realName: body.realName,
        school: body.school,
        studentNo: body.studentNo,
        userId: user._id,
      },
    );

    return okData(c, student, 200);
  },
);

verificationsHttp.get(
  "/identity/verification",
  requireUserMiddleware,
  async (c) => {
    const user = c.var.currentUser;
    const payload = await c.env.runQuery(
      internal.verifications.ops.getIdentityVerification,
      { userId: user._id },
    );
    const faceIdConfig = getEnvFaceIdConfig();
    const faceIdEnabled = faceIdConfig !== null;

    return okData(
      c,
      {
        consentContent: payload.consentContent,
        consentContentHash: payload.consentContentHash,
        consentVersion: payload.consentVersion,
        faceIdEnabled,
        faceIdMpAppId: faceIdConfig?.mpAppId ?? "",
        faceIdProvider: faceIdEnabled
          ? DEFAULT_FACEID_PROVIDER
          : "MANUAL_REVIEW",
        verification: payload.verification,
      },
      200,
    );
  },
);

verificationsHttp.post(
  "/identity/verification",
  requireUserMiddleware,
  async (c) => {
    const user = c.var.currentUser;
    const body = await parseJsonBody(c, submitIdentityVerificationSchema);
    const meta = getClientMetadata(c);
    const verification = await c.env.runMutation(
      internal.verifications.ops.submitIdentityVerification,
      {
        clientIp: meta.clientIp,
        consent: body.consent,
        consentVersion: body.consentVersion,
        idNumber: body.idNumber,
        now: Date.now(),
        realName: body.realName,
        userAgent: meta.userAgent,
        userId: user._id,
      },
    );

    return okData(c, verification, 201);
  },
);

verificationsHttp.post(
  "/identity/faceid/start",
  requireUserMiddleware,
  async (c) => {
    const config = getEnvFaceIdConfig();

    if (config === null) {
      throw createAppError(
        "FACEID_NOT_CONFIGURED",
        "人脸核身服务暂未配置，请先使用人工实名审核通道",
      );
    }

    const user = c.var.currentUser;
    const body = await parseJsonBody(c, submitIdentityVerificationSchema);
    const meta = getClientMetadata(c);
    const now = Date.now();
    const validated = await c.env.runMutation(
      internal.verifications.ops.validateIdentityRequest,
      {
        consent: body.consent,
        consentVersion: body.consentVersion,
        idNumber: body.idNumber,
        now,
        realName: body.realName,
        userId: user._id,
      },
    );
    const started = await startTencentFaceIdDetectAuth({
      config,
      idNumber: validated.idNumber,
      nowMs: Date.now(),
      realName: validated.realName,
      userId: user._id,
    });
    const verification = await c.env.runMutation(
      internal.verifications.ops.startFaceIdVerification,
      {
        bizToken: started.bizToken,
        clientIp: meta.clientIp,
        consent: body.consent,
        consentVersion: body.consentVersion,
        idNumber: validated.idNumber,
        now,
        realName: validated.realName,
        userAgent: meta.userAgent,
        userId: user._id,
        verifyUrl: started.verifyUrl,
      },
    );

    return okData(
      c,
      {
        bizToken: started.bizToken,
        mpAppId: started.mpAppId,
        provider: started.provider,
        verification,
        verifyUrl: started.verifyUrl,
      },
      201,
    );
  },
);

verificationsHttp.post(
  "/identity/faceid/result",
  requireUserMiddleware,
  async (c) => {
    const config = getEnvFaceIdConfig();

    if (config === null) {
      throw createAppError("FACEID_NOT_CONFIGURED", "人脸核身服务暂未配置");
    }

    const user = c.var.currentUser;
    const body = await parseOptionalJsonBody(c, completeFaceIdSchema);
    const session = await c.env.runQuery(
      internal.verifications.ops.resolveOwnedFaceIdSession,
      {
        bizToken: body.bizToken,
        userId: user._id,
      },
    );

    if (session.status === "VERIFIED") {
      return okData(
        c,
        {
          passed: true,
          pending: false,
          reason: "",
          similarity: 0,
          verification: session.verification,
        },
        200,
      );
    }

    if (session.status !== "PENDING") {
      throw createAppError("CONFLICT", "该实名核验会话已结束");
    }

    const result = await getTencentFaceIdDetectResult({
      bizToken: session.bizToken,
      config,
      nowMs: Date.now(),
    });

    if (result.pending) {
      return okData(
        c,
        {
          passed: false,
          pending: true,
          reason: result.reason,
          verification: session.verification,
        },
        200,
      );
    }

    const verification = await c.env.runMutation(
      internal.verifications.ops.completeFaceIdVerification,
      {
        bizToken: session.bizToken,
        now: Date.now(),
        passed: result.passed,
        rawResult: result.rawJson,
        reason: result.reason,
        userId: user._id,
      },
    );

    return okData(
      c,
      {
        passed: result.passed,
        pending: false,
        reason: result.reason,
        similarity: result.similarity,
        verification,
      },
      200,
    );
  },
);
