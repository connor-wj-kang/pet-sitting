import { sessionIdentity } from "@convex-dev/auth/test";
import { describe, expect, test } from "vitest";

import { api } from "../_generated/api";
import {
  createTestConvex,
  createTestHttpClient,
  expectConvexError,
  signUpTestAdmin,
} from "../test.setup";
import {
  computeUserAgreementHash,
  DEFAULT_USER_AGREEMENT,
  USER_AGREEMENT_DOC_KEY,
  validateUserAgreementInput,
} from "./model";

const VALID_CUSTOM_AGREEMENT = {
  content: `一、定义与适用范围
本协议适用于喂宠到家微信小程序及官网全部服务，用户须年满十八周岁并具有完全民事行为能力方可使用。

二、服务边界与责任
本平台提供社区上门宠物照护撮合、实名核验辅助、服务留痕、资金托管结算与争议协调服务，不提供动物医疗诊疗、寄养与商业保险服务。`,
  effectiveDate: "2026-12-20",
  operatorName: "北京喂宠科技有限公司",
  serviceContact: "客服热线 400-800-1234（09:00–21:00）",
  summary:
    "【重要提示】请仔细阅读平台定位、双边费率、取消退款、紧急就医授权及争议冻结结算条款。",
  title: "喂宠到家用户服务协议（修订版）",
  version: "2026-12-20",
};

const toPublicAgreementPayload = (view: {
  content: string;
  contentHash: string;
  docKey: string;
  effectiveDate: string;
  operatorName: string;
  serviceContact: string;
  summary: string;
  title: string;
  updatedAt: null | number;
  version: string;
}) => ({
  content: view.content,
  contentHash: view.contentHash,
  docKey: view.docKey,
  effectiveDate: view.effectiveDate,
  operatorName: view.operatorName,
  serviceContact: view.serviceContact,
  summary: view.summary,
  title: view.title,
  updatedAt: view.updatedAt,
  version: view.version,
});

describe("legal/model validation", () => {
  test("validates default user agreement template and normalizes custom input", () => {
    const validatedDefault = validateUserAgreementInput(DEFAULT_USER_AGREEMENT);

    expect(validatedDefault.operatorName).toBe(
      "北京市毛茸手录科技店(个体工商户)",
    );
    expect(validatedDefault.effectiveDate).toBe("2026-12-19");

    const normalized = validateUserAgreementInput({
      ...VALID_CUSTOM_AGREEMENT,
      content: `  ${VALID_CUSTOM_AGREEMENT.content.replaceAll("\n", "\r\n")}  `,
      operatorName: "  北京喂宠科技有限公司  ",
      serviceContact: "  400-800-1234  ",
      summary: "  【重要提示】请仔细阅读平台定位与核心规则摘要。  ",
      title: "  喂宠到家用户服务协议  ",
      version: "  v2.0  ",
    });

    expect(normalized.title).toBe("喂宠到家用户服务协议");
    expect(normalized.version).toBe("v2.0");
    expect(normalized.content).not.toContain("\r");
    expect(normalized.operatorName).toBe("北京喂宠科技有限公司");
    expect(normalized.serviceContact).toBe("400-800-1234");
  });

  test("rejects invalid fields and invalid calendar dates", () => {
    expect(() =>
      validateUserAgreementInput({
        ...VALID_CUSTOM_AGREEMENT,
        title: "短",
      }),
    ).toThrow("协议标题需在 2–80 字之间");

    expect(() =>
      validateUserAgreementInput({
        ...VALID_CUSTOM_AGREEMENT,
        version: "   ",
      }),
    ).toThrow("协议版本号需在 1–40 字之间");

    expect(() =>
      validateUserAgreementInput({
        ...VALID_CUSTOM_AGREEMENT,
        effectiveDate: "2026/12/20",
      }),
    ).toThrow("生效日期格式不正确");

    expect(() =>
      validateUserAgreementInput({
        ...VALID_CUSTOM_AGREEMENT,
        effectiveDate: "2026-13-01",
      }),
    ).toThrow("生效日期格式不正确");

    expect(() =>
      validateUserAgreementInput({
        ...VALID_CUSTOM_AGREEMENT,
        effectiveDate: "2026-02-30",
      }),
    ).toThrow("生效日期格式不正确");

    expect(() =>
      validateUserAgreementInput({
        ...VALID_CUSTOM_AGREEMENT,
        operatorName: "A",
      }),
    ).toThrow("运营主体名称需在 2–100 字之间");

    expect(() =>
      validateUserAgreementInput({
        ...VALID_CUSTOM_AGREEMENT,
        serviceContact: "1",
      }),
    ).toThrow("客服联系方式需在 2–200 字之间");

    expect(() =>
      validateUserAgreementInput({
        ...VALID_CUSTOM_AGREEMENT,
        summary: "太短摘要",
      }),
    ).toThrow("重点提示摘要需在 10–1000 字之间");

    expect(() =>
      validateUserAgreementInput({
        ...VALID_CUSTOM_AGREEMENT,
        content: "内容不足一百字",
      }),
    ).toThrow("协议正文需在 100–50000 字之间");
  });

  test("computes deterministic sha256 content hashes", async () => {
    const first = await computeUserAgreementHash(DEFAULT_USER_AGREEMENT);
    const second = await computeUserAgreementHash(DEFAULT_USER_AGREEMENT);
    const custom = await computeUserAgreementHash(VALID_CUSTOM_AGREEMENT);

    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(first).toBe(second);
    expect(custom).not.toBe(first);
  });
});

describe("legal/admin & legal/http", () => {
  test("requires admin authentication and restricts writes to SUPER_ADMIN", async () => {
    const t = createTestConvex();

    await expectConvexError(
      t.query(api.legal.admin.getUserAgreement, {}),
      "UNAUTHORIZED",
    );
    await expectConvexError(
      t.mutation(api.legal.admin.saveUserAgreement, VALID_CUSTOM_AGREEMENT),
      "UNAUTHORIZED",
    );
    await expectConvexError(
      t.mutation(api.legal.admin.resetUserAgreement, {}),
      "UNAUTHORIZED",
    );

    const { asAdmin } = await signUpTestAdmin(t, { username: "super_legal" });

    await asAdmin.mutation(api.adminAuth.admin.createOperator, {
      displayName: "法务查看运营",
      password: "OperatorPass!2026",
      role: "OPERATOR",
      username: "legal_op",
    });

    const signInResult = await t.mutation(api.auth.signInWithUsernamePassword, {
      password: "OperatorPass!2026",
      username: "legal_op",
    });

    if (signInResult.status !== "complete") {
      expect.unreachable("Expected operator sign-in to succeed");
    }

    const asOperator = t.withIdentity(sessionIdentity(signInResult.tokens));
    const operatorView = await asOperator.query(
      api.legal.admin.getUserAgreement,
      {},
    );
    expect(operatorView.docKey).toBe(USER_AGREEMENT_DOC_KEY);

    await expectConvexError(
      asOperator.mutation(
        api.legal.admin.saveUserAgreement,
        VALID_CUSTOM_AGREEMENT,
      ),
      {
        code: "FORBIDDEN",
        message: "需要超级管理员权限",
      },
    );
    await expectConvexError(
      asOperator.mutation(api.legal.admin.resetUserAgreement, {}),
      {
        code: "FORBIDDEN",
        message: "需要超级管理员权限",
      },
    );
  });

  test("returns default user agreement before customization and serves public HTTP with cache headers, ETag, and stripped internal fields", async () => {
    const t = createTestConvex();
    const http = createTestHttpClient(t);
    const { asAdmin } = await signUpTestAdmin(t);

    const adminView = await asAdmin.query(api.legal.admin.getUserAgreement, {});

    expect(adminView.docKey).toBe(USER_AGREEMENT_DOC_KEY);
    expect(adminView.isCustomized).toBe(false);
    expect(adminView.title).toBe(DEFAULT_USER_AGREEMENT.title);
    expect(adminView.version).toBe(DEFAULT_USER_AGREEMENT.version);
    expect(adminView.updatedAt).toBeNull();
    expect(adminView.updatedBy).toBe("");
    expect(adminView.contentHash).toMatch(/^[0-9a-f]{64}$/);

    const httpResponse = await http.get("/v1/legal/user-agreement");
    const expectedEtag = `"${adminView.contentHash}"`;

    expect(httpResponse.status).toBe(200);
    expect(httpResponse.headers["cache-control"]).toBe("public, max-age=300");
    expect(httpResponse.headers.etag).toBe(expectedEtag);
    expect(httpResponse.json).toEqual({
      data: toPublicAgreementPayload(adminView),
    });

    const dataObj = (httpResponse.json as { data: Record<string, unknown> })
      .data;
    expect("updatedBy" in dataObj).toBe(false);
    expect("isCustomized" in dataObj).toBe(false);

    const notModifiedExact = await http.get("/v1/legal/user-agreement", {
      headers: { "If-None-Match": expectedEtag },
    });
    expect(notModifiedExact.status).toBe(304);
    expect(notModifiedExact.headers.etag).toBe(expectedEtag);
    expect(notModifiedExact.headers["cache-control"]).toBe(
      "public, max-age=300",
    );

    const notModifiedWeak = await http.get("/v1/legal/user-agreement", {
      headers: { "If-None-Match": `"other", W/${expectedEtag}` },
    });
    expect(notModifiedWeak.status).toBe(304);

    const notModifiedWildcard = await http.get("/v1/legal/user-agreement", {
      headers: { "If-None-Match": "*" },
    });
    expect(notModifiedWildcard.status).toBe(304);

    const modifiedMiss = await http.get("/v1/legal/user-agreement", {
      headers: { "If-None-Match": '"stale-hash"' },
    });
    expect(modifiedMiss.status).toBe(200);
  });

  test("supports creating, updating, short-circuiting no-op saves, auditing, and resetting user agreement", async () => {
    const t = createTestConvex();
    const http = createTestHttpClient(t);
    const { asAdmin } = await signUpTestAdmin(t, {
      username: "legal_admin",
    });

    const created = await asAdmin.mutation(
      api.legal.admin.saveUserAgreement,
      VALID_CUSTOM_AGREEMENT,
    );

    expect(created.isCustomized).toBe(true);
    expect(created.title).toBe(VALID_CUSTOM_AGREEMENT.title);
    expect(created.version).toBe(VALID_CUSTOM_AGREEMENT.version);
    expect(created.effectiveDate).toBe(VALID_CUSTOM_AGREEMENT.effectiveDate);
    expect(created.operatorName).toBe(VALID_CUSTOM_AGREEMENT.operatorName);
    expect(created.serviceContact).toBe(VALID_CUSTOM_AGREEMENT.serviceContact);
    expect(created.updatedAt).not.toBeNull();
    expect(created.updatedBy).toContain("legal_admin");

    const httpAfterCreate = await http.get("/v1/legal/user-agreement");

    expect(httpAfterCreate.status).toBe(200);
    expect(httpAfterCreate.headers.etag).toBe(`"${created.contentHash}"`);
    expect(httpAfterCreate.json).toEqual({
      data: toPublicAgreementPayload(created),
    });

    const unchanged = await asAdmin.mutation(
      api.legal.admin.saveUserAgreement,
      VALID_CUSTOM_AGREEMENT,
    );

    expect(unchanged.updatedAt).toBe(created.updatedAt);

    const updated = await asAdmin.mutation(api.legal.admin.saveUserAgreement, {
      ...VALID_CUSTOM_AGREEMENT,
      version: "2026-12-25",
    });

    expect(updated.version).toBe("2026-12-25");
    expect(updated.contentHash).not.toBe(created.contentHash);

    const fetched = await asAdmin.query(api.legal.admin.getUserAgreement, {});

    expect(fetched).toEqual(updated);

    const resetResult = await asAdmin.mutation(
      api.legal.admin.resetUserAgreement,
      {},
    );

    expect(resetResult.isCustomized).toBe(false);
    expect(resetResult.title).toBe(DEFAULT_USER_AGREEMENT.title);
    expect(resetResult.updatedAt).toBeNull();

    const resetAgain = await asAdmin.mutation(
      api.legal.admin.resetUserAgreement,
      {},
    );

    expect(resetAgain.isCustomized).toBe(false);

    const audits = await t.run(async (ctx) => {
      return await ctx.db
        .query("adminAuditLogs")
        .withIndex("by_action", (q) => q.eq("action", "LEGAL_DOCUMENT_UPDATED"))
        .take(10);
    });

    expect(audits).toHaveLength(3);
    expect(audits.map((entry) => entry.detail)).toEqual([
      "发布自定义用户协议（版本 2026-12-20，生效日期 2026-12-20）",
      "更新用户协议（版本 2026-12-25，生效日期 2026-12-20）",
      "恢复用户协议为系统默认模板",
    ]);
  });
});
