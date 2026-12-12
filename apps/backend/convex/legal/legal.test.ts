import { ConvexError } from "convex/values";
import { describe, expect, test } from "vitest";

import type { TestConvexInstance } from "../test.setup";

import { api } from "../_generated/api";
import { createApiRouter } from "../lib/http";
import { createTestConvex, signUpTestAdmin } from "../test.setup";
import { legalHttp } from "./http";
import {
  computeUserAgreementHash,
  DEFAULT_USER_AGREEMENT,
  USER_AGREEMENT_DOC_KEY,
  validateUserAgreementInput,
} from "./model";

const expectConvexError = async (
  promise: Promise<unknown>,
  expected: { code: string; message?: string },
): Promise<void> => {
  try {
    await promise;
    expect.unreachable("Expected ConvexError to be thrown");
  } catch (error) {
    expect(error).toBeInstanceOf(ConvexError);
    const actual = (error as ConvexError<{ code: string; message: string }>)
      .data;

    expect(actual.code).toBe(expected.code);

    if (expected.message !== undefined) {
      expect(actual.message).toBe(expected.message);
    }
  }
};

const callLegalHttp = async (
  t: TestConvexInstance,
  path: string,
): Promise<{
  body: Record<string, unknown>;
  headers: Record<string, string>;
  status: number;
}> => {
  const app = createApiRouter();

  app.route("/v1/legal", legalHttp);

  return await t.action(async (ctx) => {
    const response = await app.fetch(
      new Request(`https://api.test${path}`),
      ctx,
    );
    const parsed = (await response.json()) as Record<string, unknown>;
    const headers: Record<string, string> = {};

    response.headers.forEach((value, key) => {
      headers[key] = value;
    });

    return {
      body: parsed,
      headers,
      status: response.status,
    };
  });
};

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

describe("legal/model validation", () => {
  test("validates and normalizes valid user agreement input", () => {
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
  test("requires admin authentication for admin endpoints", async () => {
    const t = createTestConvex();

    await expectConvexError(t.query(api.legal.admin.getUserAgreement, {}), {
      code: "UNAUTHORIZED",
    });
    await expectConvexError(
      t.mutation(api.legal.admin.saveUserAgreement, VALID_CUSTOM_AGREEMENT),
      {
        code: "UNAUTHORIZED",
      },
    );
    await expectConvexError(
      t.mutation(api.legal.admin.resetUserAgreement, {}),
      {
        code: "UNAUTHORIZED",
      },
    );
  });

  test("returns default user agreement before customization and serves public HTTP without auth", async () => {
    const t = createTestConvex();
    const { asAdmin } = await signUpTestAdmin(t);

    const adminView = await asAdmin.query(api.legal.admin.getUserAgreement, {});

    expect(adminView.docKey).toBe(USER_AGREEMENT_DOC_KEY);
    expect(adminView.isCustomized).toBe(false);
    expect(adminView.title).toBe(DEFAULT_USER_AGREEMENT.title);
    expect(adminView.version).toBe(DEFAULT_USER_AGREEMENT.version);
    expect(adminView.updatedAt).toBeNull();
    expect(adminView.updatedBy).toBe("");
    expect(adminView.contentHash).toMatch(/^[0-9a-f]{64}$/);

    const httpResponse = await callLegalHttp(t, "/v1/legal/user-agreement");

    expect(httpResponse.status).toBe(200);
    expect(httpResponse.headers["cache-control"]).toBe("no-store");
    expect(httpResponse.body.data).toEqual(adminView);
  });

  test("supports creating, updating, short-circuiting no-op saves, auditing, and resetting user agreement", async () => {
    const t = createTestConvex();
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

    const httpAfterCreate = await callLegalHttp(t, "/v1/legal/user-agreement");

    expect(httpAfterCreate.status).toBe(200);
    expect(httpAfterCreate.body.data).toEqual(created);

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
