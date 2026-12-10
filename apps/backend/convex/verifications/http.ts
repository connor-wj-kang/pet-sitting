import { z } from "zod";

import { internal } from "../_generated/api";
import { env } from "../_generated/server";
import {
  getIdentityConsentHash,
  IDENTITY_CONSENT_CONTENT,
  IDENTITY_CONSENT_VERSION,
} from "../lib/agreement";
import { createAppError } from "../lib/errors";
import {
  createDomainRouter,
  getClientMetadata,
  getCurrentUser,
  okData,
  parseJsonBody,
  parseOptionalJsonBody,
  requireUserMiddleware,
} from "../lib/http";

const DEFAULT_FACEID_MP_APP_ID = "wx1ece204642793251";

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

const isFaceIdEnabled = (): boolean => {
  return (
    (env.TENCENT_FACEID_SECRET_ID ?? "").trim().length > 0 &&
    (env.TENCENT_FACEID_SECRET_KEY ?? "").trim().length > 0 &&
    (env.TENCENT_FACEID_RULE_ID ?? "").trim().length > 0
  );
};

export const verificationsHttp = createDomainRouter();

verificationsHttp.post(
  "/student/verification",
  requireUserMiddleware,
  async (c) => {
    const user = getCurrentUser(c);
    const body = await parseJsonBody(c, submitStudentVerificationSchema);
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
    const user = getCurrentUser(c);
    const [verification, consentContentHash] = await Promise.all([
      c.env.runQuery(internal.verifications.ops.getIdentityVerification, {
        userId: user._id,
      }),
      getIdentityConsentHash(),
    ]);
    const faceIdEnabled = isFaceIdEnabled();
    const faceIdMpAppId = faceIdEnabled
      ? (env.TENCENT_FACEID_MP_APP_ID ?? "").trim() || DEFAULT_FACEID_MP_APP_ID
      : "";

    return okData(
      c,
      {
        consentContent: IDENTITY_CONSENT_CONTENT,
        consentContentHash,
        consentVersion: IDENTITY_CONSENT_VERSION,
        faceIdEnabled,
        faceIdMpAppId,
        faceIdProvider: faceIdEnabled ? "TENCENT_FACEID" : "MANUAL_REVIEW",
        verification,
      },
      200,
    );
  },
);

verificationsHttp.post(
  "/identity/verification",
  requireUserMiddleware,
  async (c) => {
    const user = getCurrentUser(c);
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
    if (!isFaceIdEnabled()) {
      throw createAppError(
        "FACEID_NOT_CONFIGURED",
        "人脸核身服务暂未配置，请先使用人工实名审核通道",
      );
    }

    const user = getCurrentUser(c);
    const body = await parseJsonBody(c, submitIdentityVerificationSchema);
    const meta = getClientMetadata(c);
    const now = Date.now();
    const validated = await c.env.runQuery(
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
    const started = await c.env.runAction(
      internal.verifications.node.startDetectAuth,
      {
        idNumber: validated.idNumber,
        realName: validated.realName,
        userId: user._id,
      },
    );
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
    if (!isFaceIdEnabled()) {
      throw createAppError("FACEID_NOT_CONFIGURED", "人脸核身服务暂未配置");
    }

    const user = getCurrentUser(c);
    const body = await parseOptionalJsonBody(c, completeFaceIdSchema);
    let bizToken = body.bizToken.trim();

    if (bizToken.length === 0) {
      const latest = await c.env.runQuery(
        internal.verifications.ops.getIdentityVerification,
        {
          userId: user._id,
        },
      );
      bizToken = latest.bizToken.trim();
    }

    if (bizToken.length === 0) {
      throw createAppError("VALIDATION_ERROR", "缺少人脸核身会话标识");
    }

    await c.env.runQuery(internal.verifications.ops.verifyOwnedFaceIdSession, {
      bizToken,
      userId: user._id,
    });

    const result = await c.env.runAction(
      internal.verifications.node.getDetectResult,
      {
        bizToken,
      },
    );

    if (result.pending) {
      const latest = await c.env.runQuery(
        internal.verifications.ops.getIdentityVerification,
        {
          userId: user._id,
        },
      );

      return okData(
        c,
        {
          passed: false,
          pending: true,
          reason: result.reason,
          verification: latest,
        },
        200,
      );
    }

    const verification = await c.env.runMutation(
      internal.verifications.ops.completeFaceIdVerification,
      {
        bizToken,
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
