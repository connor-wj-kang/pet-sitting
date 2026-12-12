import type { ConvexTestingHelper } from "convex-helpers/testing";

import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { api as externalApi } from "@/api-spec/api";
import { api } from "@/convex/_generated/api";

import {
  createAuthenticatedAdminClient,
  createBackendTestHelper,
} from "./helpers";
import { getLocalTestSiteUrl } from "./urlGuard";

describe("migrated admin domains (local backend)", () => {
  let t: ConvexTestingHelper;

  beforeEach(async () => {
    t = createBackendTestHelper();
    await t.mutation(api.testingFunctions.clearAll, {});
  });

  afterEach(async () => {
    try {
      await t.mutation(api.testingFunctions.clearAll, {});
    } finally {
      await t.close();
    }
  });

  test("exercises overview, dispatch, verifications, PII reveal, orders, refunds, community, marketplace, and audits end-to-end", async () => {
    const seeded = await t.mutation(api.testingFunctions.seedAdminScenario, {});
    const admin = await createAuthenticatedAdminClient();

    const me = await admin.query(externalApi.adminAuth.admin.me, {});

    expect(me?.username).toBe("admin");
    expect(me?.role).toBe("SUPER_ADMIN");

    const overview = await admin.query(externalApi.overview.admin.get, {
      dayStartMs: 0,
    });

    expect(overview.users).toBe(2);
    expect(overview.pendingIdentities).toBe(1);
    expect(overview.pendingVerifications).toBe(1);
    expect(overview.pendingRefunds).toBe(1);
    expect(overview.pendingCommunity).toBe(1);
    expect(overview.openDisputes).toBe(1);
    expect(overview.eligibleSettlements).toBe(1);
    expect(overview.pendingWithdrawals).toBe(1);

    const dispatch = await admin.query(externalApi.dispatch.admin.compare, {
      asOfMs: Date.now(),
      limit: 50,
    });

    expect(dispatch.readOnly).toBe(true);
    expect(dispatch.taskCount).toBe(1);
    expect(dispatch.studentCount).toBe(1);
    expect(dispatch.km.assigned).toBe(1);

    const revealed = await admin.mutation(
      externalApi.verifications.admin.revealIdentityPii,
      { id: seeded.identityVerificationId },
    );

    expect(revealed.idNumber).toBe("11010519491231002X");

    await admin.mutation(
      externalApi.verifications.admin.approveIdentityVerification,
      { id: seeded.identityVerificationId },
    );
    await admin.mutation(
      externalApi.verifications.admin.approveStudentVerification,
      { id: seeded.studentVerificationId },
    );
    await admin.mutation(externalApi.community.admin.approvePost, {
      id: seeded.communityPostId,
    });
    await admin.mutation(externalApi.orders.admin.approveRefund, {
      id: seeded.refundId,
    });
    await admin.mutation(externalApi.marketplace.admin.resolveDispute, {
      action: "RELEASE",
      id: seeded.disputeId,
      resolution: "核实履约达标，解除冻结",
    });
    await admin.mutation(externalApi.marketplace.admin.settleRecord, {
      id: seeded.eligibleSettlementId,
      note: "人工台账结算完成",
    });
    await admin.mutation(externalApi.marketplace.admin.processWithdrawal, {
      action: "APPROVE",
      id: seeded.withdrawalId,
      note: "已通过微信零钱打款",
    });

    const rules = await admin.mutation(
      externalApi.marketplace.admin.ensureDefaultFeeRules,
      {},
    );

    expect(rules).toHaveLength(2);

    const defaultAgreement = await admin.query(
      externalApi.legal.admin.getUserAgreement,
      {},
    );

    expect(defaultAgreement.isCustomized).toBe(false);

    const savedAgreement = await admin.mutation(
      externalApi.legal.admin.saveUserAgreement,
      {
        content: defaultAgreement.content,
        effectiveDate: "2026-12-30",
        operatorName: "集成测试运营主体有限公司",
        serviceContact: defaultAgreement.serviceContact,
        summary: defaultAgreement.summary,
        title: "集成测试用户协议",
        version: "2026-12-30",
      },
    );

    expect(savedAgreement.isCustomized).toBe(true);
    expect(savedAgreement.version).toBe("2026-12-30");

    const siteUrl = getLocalTestSiteUrl();
    const legalHttpResponse = await fetch(`${siteUrl}/v1/legal/user-agreement`);

    expect(legalHttpResponse.status).toBe(200);
    expect(await legalHttpResponse.json()).toEqual({ data: savedAgreement });

    const audits = await admin.query(externalApi.audits.admin.list, {
      paginationOpts: { cursor: null, numItems: 50 },
    });

    expect(audits.page.length).toBeGreaterThanOrEqual(9);
  });
});
