import type { FunctionReturnType } from "convex/server";

import { api } from "@pet-sitting/backend/api-spec";
import { screen, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";

import AuditsPageClient from "@/components/audits/audits-page-client";
import FeeRulesPageClient from "@/components/fee-rules/fee-rules-page-client";
import SettlementsPageClient from "@/components/settlements/settlements-page-client";
import UsersPageClient from "@/components/users/users-page-client";
import WithdrawalsPageClient from "@/components/withdrawals/withdrawals-page-client";
import { createDefaultMockConvexClient } from "@/lib/convex-mock-fixtures";
import { renderWithProviders } from "@/test-utils/render";

type SettlementItem = FunctionReturnType<
  typeof api.marketplace.admin.listSettlements
>["page"][number];

const getRowOrThrow = (text: string): HTMLElement => {
  const row = screen
    .getAllByRole("row")
    .find((candidate) => within(candidate).queryByText(text) !== null);

  if (!row) {
    throw new Error(`Expected table row containing "${text}"`);
  }

  return row;
};

describe("SettlementsPageClient", () => {
  test("renders ledger rows, filters by status, and settles eligible records", async () => {
    const convexClient = createDefaultMockConvexClient();
    const { user } = renderWithProviders(<SettlementsPageClient />, {
      convexClient,
    });

    expect(
      screen.getByRole("heading", { level: 1, name: "资金托管与结算台账" }),
    ).toBeVisible();
    expect(screen.getByText("zooS_order_mock_02")).toBeVisible();
    expect(screen.getByText("实付 ¥212.00")).toBeVisible();
    expect(screen.getByText("到手 ¥170.00")).toBeVisible();

    await user.click(screen.getByRole("tab", { name: "冻结中" }));
    expect(screen.queryByText("zooS_order_mock_02")).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "可结算" }));
    expect(screen.getByText("zooS_order_mock_02")).toBeVisible();

    const row = getRowOrThrow("zooS_order_mock_02");
    await user.click(within(row).getByRole("button", { name: "确认放款" }));

    const dialog = await screen.findByRole("dialog");
    await user.type(
      within(dialog).getByLabelText("渠道流水号（可选）"),
      "wx_settle_001",
    );
    await user.type(
      within(dialog).getByLabelText("放款备注（可选）"),
      "人工核账放款",
    );
    await user.click(within(dialog).getByRole("button", { name: "确认放款" }));

    expect(
      convexClient.getMutationCalls(api.marketplace.admin.settleRecord),
    ).toEqual([
      {
        channelOrderId: "wx_settle_001",
        id: "settlement_mock_01",
        note: "人工核账放款",
      },
    ]);

    await user.click(screen.getByRole("tab", { name: "已结算" }));
    expect(await screen.findByText("zooS_order_mock_02")).toBeVisible();
    expect(screen.getByText("渠道单号：wx_settle_001")).toBeVisible();
  });

  test("disables settlement button when open dispute exists and shows early-bird badge", () => {
    const convexClient = createDefaultMockConvexClient();
    const disputedRecord: SettlementItem = {
      _creationTime: Date.UTC(2026, 11, 7, 7, 0, 0),
      _id: "settlement_disputed_01" as SettlementItem["_id"],
      baseAmountFen: 10000,
      channel: "MANUAL_LEDGER",
      channelOrderId: "",
      earlyBirdApplied: true,
      eligibleAt: Date.UTC(2026, 11, 7, 8, 0, 0),
      hasOpenDispute: true,
      holdReason: "关联争议正在核查",
      lastError: "",
      orderId: "order_mock_01" as SettlementItem["orderId"],
      orderStatus: "DISPUTED",
      outOrderNo: "zooS_disputed_01",
      ownerFeeFen: 600,
      ownerPayFen: 10600,
      platformRevenueFen: 600,
      settledAt: null,
      sitterFeeFen: 0,
      sitterId: "user_mock_student_01" as SettlementItem["sitterId"],
      sitterName: "周同学",
      sitterPayoutFen: 10000,
      status: "ELIGIBLE",
      taskId: "task_mock_01" as SettlementItem["taskId"],
      updatedAt: Date.UTC(2026, 11, 7, 8, 0, 0),
      withdrawalId: null,
    };

    convexClient.setQueryResolver(
      api.marketplace.admin.listSettlements,
      () => ({
        continueCursor: "",
        isDone: true,
        page: [disputedRecord],
      }),
    );

    renderWithProviders(<SettlementsPageClient />, { convexClient });

    const row = getRowOrThrow("zooS_disputed_01");
    expect(within(row).getByText("早鸟免佣")).toBeVisible();
    expect(
      within(row).getByRole("button", { name: "存在未结争议" }),
    ).toBeDisabled();
  });
});

describe("WithdrawalsPageClient", () => {
  test("defaults to PENDING tab and approves a withdrawal via dialog", async () => {
    const convexClient = createDefaultMockConvexClient();
    const { user } = renderWithProviders(<WithdrawalsPageClient />, {
      convexClient,
    });

    expect(
      screen.getByRole("heading", { level: 1, name: "宠托师提现审核" }),
    ).toBeVisible();
    expect(screen.getByRole("tab", { name: "待审核" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByText("周同学")).toBeVisible();
    expect(screen.getByText("申请 ¥85.00")).toBeVisible();

    const row = getRowOrThrow("周同学");
    await user.click(within(row).getByRole("button", { name: "通过打款" }));

    const dialog = await screen.findByRole("dialog");
    await user.type(
      within(dialog).getByLabelText("打款备注（可选）"),
      "财务批次已打款",
    );
    await user.click(
      within(dialog).getByRole("button", { name: "确认发起转账" }),
    );

    expect(
      convexClient.getActionCalls(api.marketplace.admin.approveWithdrawal),
    ).toEqual([
      {
        id: "withdrawal_mock_01",
        note: "财务批次已打款",
      },
    ]);

    await user.click(screen.getByRole("tab", { name: "待确认收款" }));
    expect(await screen.findByText("周同学")).toBeVisible();

    const waitConfirmRow = getRowOrThrow("周同学");
    await user.click(
      within(waitConfirmRow).getByRole("button", { name: "同步状态" }),
    );

    expect(
      convexClient.getActionCalls(api.marketplace.admin.syncWithdrawal),
    ).toEqual([{ id: "withdrawal_mock_01" }]);

    await user.click(screen.getByRole("tab", { name: "已打款" }));
    expect(await screen.findByText("周同学")).toBeVisible();
  });

  test("rejects a pending withdrawal through ReasonDialog", async () => {
    const convexClient = createDefaultMockConvexClient();
    const { user } = renderWithProviders(<WithdrawalsPageClient />, {
      convexClient,
    });

    const row = getRowOrThrow("周同学");
    await user.click(within(row).getByRole("button", { name: "驳回" }));

    const dialog = await screen.findByRole("dialog");
    await user.type(
      within(dialog).getByLabelText("驳回备注（可选）"),
      "收款账户风控复核未通过",
    );
    await user.click(within(dialog).getByRole("button", { name: "确认驳回" }));

    expect(
      convexClient.getMutationCalls(api.marketplace.admin.rejectWithdrawal),
    ).toEqual([
      {
        id: "withdrawal_mock_01",
        note: "收款账户风控复核未通过",
      },
    ]);

    await user.click(screen.getByRole("tab", { name: "已驳回" }));
    expect(await screen.findByText("收款账户风控复核未通过")).toBeVisible();
  });

  test("cancels a wait-user-confirm withdrawal through ReasonDialog", async () => {
    const convexClient = createDefaultMockConvexClient();
    const { user } = renderWithProviders(<WithdrawalsPageClient />, {
      convexClient,
    });

    const row = getRowOrThrow("周同学");
    await user.click(within(row).getByRole("button", { name: "通过打款" }));
    const approveDialog = await screen.findByRole("dialog");
    await user.click(
      within(approveDialog).getByRole("button", { name: "确认发起转账" }),
    );

    await user.click(screen.getByRole("tab", { name: "待确认收款" }));
    const waitConfirmRow = getRowOrThrow("周同学");
    await user.click(
      within(waitConfirmRow).getByRole("button", { name: "撤销转账" }),
    );

    const cancelDialog = await screen.findByRole("dialog", {
      name: "撤销微信商家转账",
    });
    await user.type(
      within(cancelDialog).getByLabelText("撤销说明（可选）"),
      "核对金额有误需撤销重发",
    );
    await user.click(
      within(cancelDialog).getByRole("button", { name: "确认撤销转账" }),
    );

    expect(
      convexClient.getActionCalls(api.marketplace.admin.cancelWithdrawal),
    ).toEqual([
      {
        id: "withdrawal_mock_01",
        reason: "核对金额有误需撤销重发",
      },
    ]);

    await user.click(screen.getByRole("tab", { name: "已撤销" }));
    expect(await screen.findByText("核对金额有误需撤销重发")).toBeVisible();
  });
});

describe("FeeRulesPageClient", () => {
  test("edits and saves a category fee rule and runs live pricing simulator", async () => {
    const convexClient = createDefaultMockConvexClient();
    const { user } = renderWithProviders(<FeeRulesPageClient />, {
      convexClient,
    });

    expect(
      screen.getByRole("heading", { level: 1, name: "双边服务费率配置" }),
    ).toBeVisible();
    expect(screen.getByText("实时费用试算器")).toBeVisible();
    expect(screen.getByText("首单标准费率")).toBeVisible();
    expect(screen.getByText("¥106.00")).toBeVisible();
    expect(screen.getByText("¥85.00")).toBeVisible();
    expect(screen.getByText("¥21.00")).toBeVisible();

    const repeatInput = screen.getByLabelText("历史复购完成单数");
    await user.clear(repeatInput);
    await user.type(repeatInput, "3");

    expect(screen.getByText("熟人长期复购特惠")).toBeVisible();
    expect(screen.getByText("¥104.00")).toBeVisible();
    expect(screen.getByText("¥92.00")).toBeVisible();
    expect(screen.getByText("¥12.00")).toBeVisible();

    await user.click(screen.getByRole("switch", { name: "早鸟 0 佣金宠托师" }));

    expect(screen.getByText("早鸟宠护师 0 佣金")).toBeVisible();
    expect(screen.getByText("¥100.00")).toBeVisible();

    const feedingForm = screen.getByRole("form", { name: "上门喂养费率配置" });
    const ownerFeeBpsInput =
      within(feedingForm).getByLabelText("宠主服务费率（bps）");

    await user.clear(ownerFeeBpsInput);
    await user.type(ownerFeeBpsInput, "700");

    await user.click(
      within(feedingForm).getByRole("button", { name: "保存配置" }),
    );

    expect(
      convexClient.getMutationCalls(api.marketplace.admin.upsertFeeRule),
    ).toEqual([
      expect.objectContaining({
        ownerFeeBps: 700,
        serviceCategory: "FEEDING",
        sitterFeeBps: 1500,
      }),
    ]);
  });

  test("renders empty initializer when no fee rules exist", async () => {
    const convexClient = createDefaultMockConvexClient();
    convexClient.setQuery(api.marketplace.admin.listFeeRules, []);

    const { user } = renderWithProviders(<FeeRulesPageClient />, {
      convexClient,
    });

    await user.click(
      screen.getByRole("button", { name: "初始化默认费率配置" }),
    );

    expect(
      convexClient.getMutationCalls(
        api.marketplace.admin.ensureDefaultFeeRules,
      ),
    ).toHaveLength(1);
  });
});

describe("UsersPageClient", () => {
  test("searches users, updates early-bird quota in sheet, and disables/restores account", async () => {
    const convexClient = createDefaultMockConvexClient();
    const { user } = renderWithProviders(<UsersPageClient />, {
      convexClient,
    });

    expect(
      screen.getByRole("heading", { level: 1, name: "平台用户管理" }),
    ).toBeVisible();
    expect(screen.getByText("林宠主")).toBeVisible();
    expect(screen.getByText("周同学")).toBeVisible();

    await user.type(
      screen.getByRole("textbox", { name: "搜索用户" }),
      "北京大学",
    );
    expect(screen.getByText("周同学")).toBeVisible();
    expect(screen.queryByText("林宠主")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "重置" }));
    expect(screen.getByText("林宠主")).toBeVisible();

    const ownerRow = getRowOrThrow("林宠主");
    await user.click(within(ownerRow).getByRole("button", { name: "管理" }));

    const sheet = await screen.findByRole("dialog", {
      name: "林宠主 的账号详情",
    });
    expect(within(sheet).getByText("林宠主 的账号详情")).toBeVisible();

    await user.click(
      within(sheet).getByRole("switch", { name: "开通宠护师身份" }),
    );
    await user.click(
      within(sheet).getByRole("combobox", { name: "默认启动端" }),
    );
    await user.click(
      await screen.findByRole("option", { name: "宠护师端（默认接单大厅）" }),
    );
    await user.click(
      within(sheet).getByRole("button", { name: "保存角色配置" }),
    );

    expect(convexClient.getMutationCalls(api.users.admin.updateRole)).toEqual([
      {
        id: "user_mock_owner_01",
        isSitter: true,
        primaryRole: "SITTER",
      },
    ]);

    await user.click(
      within(sheet).getByRole("switch", { name: "启用早鸟 0 佣金资格" }),
    );
    const quotaInput = within(sheet).getByLabelText("早鸟免佣配额（单）");
    await user.clear(quotaInput);
    await user.type(quotaInput, "20");
    await user.click(
      within(sheet).getByRole("button", { name: "保存早鸟配置" }),
    );

    expect(
      convexClient.getMutationCalls(api.users.admin.updateEarlyBird),
    ).toEqual([
      {
        enabled: true,
        id: "user_mock_owner_01",
        quota: 20,
      },
    ]);

    const updatedOwnerRow = getRowOrThrow("林宠主");
    await user.click(
      within(updatedOwnerRow).getByRole("button", { name: "停用" }),
    );

    const disableDialog = await screen.findByRole("dialog", {
      name: "停用用户账号",
    });
    expect(within(disableDialog).getByText(/强制吊销/)).toBeVisible();
    await user.type(
      within(disableDialog).getByLabelText("停用原因"),
      "多次爽约违规",
    );
    await user.click(
      within(disableDialog).getByRole("button", { name: "确认停用" }),
    );

    expect(convexClient.getMutationCalls(api.users.admin.updateStatus)).toEqual(
      [
        {
          id: "user_mock_owner_01",
          reason: "多次爽约违规",
          status: "DISABLED",
        },
      ],
    );

    const disabledRow = getRowOrThrow("林宠主");
    await user.click(within(disabledRow).getByRole("button", { name: "恢复" }));

    const confirmRestore = await screen.findByRole("alertdialog");
    await user.click(
      within(confirmRestore).getByRole("button", { name: "确认恢复" }),
    );

    expect(
      convexClient.getMutationCalls(api.users.admin.updateStatus),
    ).toHaveLength(2);
    expect(
      convexClient.getMutationCalls(api.users.admin.updateStatus)[1],
    ).toEqual({
      id: "user_mock_owner_01",
      status: "ACTIVE",
    });
  });
});

describe("AuditsPageClient", () => {
  test("renders audit logs and filters by keyword and action type", async () => {
    const convexClient = createDefaultMockConvexClient();
    const { user } = renderWithProviders(<AuditsPageClient />, {
      convexClient,
    });

    expect(
      screen.getByRole("heading", { level: 1, name: "管理操作审计日志" }),
    ).toBeVisible();
    expect(screen.getByText("更新费率配置")).toBeVisible();
    expect(screen.getByText("学籍审核通过")).toBeVisible();

    await user.type(
      screen.getByRole("textbox", { name: "搜索审计日志" }),
      "FEEDING",
    );
    expect(screen.getByText("更新双边服务费率配置")).toBeVisible();
    expect(screen.queryByText("默认一年有效期")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "重置" }));
    expect(screen.getByText("默认一年有效期")).toBeVisible();

    await user.click(screen.getByRole("combobox", { name: "按操作类型筛选" }));
    await user.click(
      await screen.findByRole("option", { name: "学籍审核通过" }),
    );

    expect(screen.getByText("默认一年有效期")).toBeVisible();
    expect(screen.queryByText("更新双边服务费率配置")).not.toBeInTheDocument();
  });
});
