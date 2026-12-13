import type { FunctionReturnType } from "convex/server";

import { api } from "@pet-sitting/backend/api-spec";
import { screen, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";

import DisputesPageClient from "@/components/disputes/disputes-page-client";
import OrdersPageClient from "@/components/orders/orders-page-client";
import RefundsPageClient from "@/components/refunds/refunds-page-client";
import { createDefaultMockConvexClient } from "@/lib/convex-mock-fixtures";
import { renderWithProviders } from "@/test-utils/render";

type DisputeItem = FunctionReturnType<
  typeof api.marketplace.admin.listDisputes
>["page"][number];
type RefundItem = FunctionReturnType<
  typeof api.orders.admin.listRefunds
>["page"][number];

const BASE_TIME = Date.UTC(2026, 11, 7, 7, 0, 0);

describe("OrdersPageClient", () => {
  test("renders orders, filters by status, and opens detail sheet with fee breakdown", async () => {
    const convexClient = createDefaultMockConvexClient();
    const { user } = renderWithProviders(<OrdersPageClient />, {
      convexClient,
    });

    expect(
      screen.getByRole("heading", { level: 1, name: "订单管理" }),
    ).toBeVisible();
    expect(screen.getByText("order_mock_01")).toBeVisible();
    expect(screen.getByText("order_mock_02")).toBeVisible();
    expect(screen.getByText("燕园社区")).toBeVisible();
    expect(screen.getByText("实付 ¥106.00")).toBeVisible();

    const firstRow = screen
      .getAllByRole("row")
      .find(
        (candidate) => within(candidate).queryByText("order_mock_01") !== null,
      );
    expect(firstRow).toBeDefined();

    if (firstRow) {
      await user.click(within(firstRow).getByRole("button", { name: "详情" }));
    }

    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText("订单详情 · 糯米")).toBeVisible();
    expect(within(sheet).getByText("双边费用明细")).toBeVisible();
    expect(within(sheet).getByText("¥100.00")).toBeVisible();
    expect(within(sheet).getByText("¥6.00")).toBeVisible();
    expect(within(sheet).getByText("¥15.00")).toBeVisible();
    expect(within(sheet).getByText("¥106.00")).toBeVisible();
    expect(within(sheet).getByText("¥21.00")).toBeVisible();
    expect(within(sheet).getByText("¥85.00")).toBeVisible();
    expect(within(sheet).getByText("task_mock_01")).toBeVisible();
    expect(within(sheet).getByText("履约凭证记录")).toBeVisible();
    expect(within(sheet).getByText("站内沟通记录")).toBeVisible();
    expect(
      within(sheet).getByText("钥匙已放在门口密码盒，麻烦进门后拍一下猫粮盆。"),
    ).toBeVisible();

    await user.click(
      within(sheet).getByRole("button", { name: "取消并转退款" }),
    );
    const cancelDialog = await screen.findByRole("dialog", {
      name: "运营取消订单并转退款",
    });
    await user.type(
      within(cancelDialog).getByLabelText("取消原因"),
      "双方协商改期取消",
    );
    await user.click(
      within(cancelDialog).getByRole("button", { name: "确认取消并转退款" }),
    );
    expect(convexClient.getMutationCalls(api.orders.admin.cancelOrder)).toEqual(
      [{ id: "order_mock_01", reason: "双方协商改期取消" }],
    );

    await user.type(screen.getByLabelText("搜索订单"), "万柳书院");
    expect(screen.queryByText("order_mock_01")).not.toBeInTheDocument();
    expect(screen.getByText("order_mock_02")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "清空搜索" }));
    expect(screen.getByText("order_mock_01")).toBeVisible();

    await user.click(screen.getByRole("combobox", { name: "按订单状态筛选" }));
    await user.click(await screen.findByRole("option", { name: "已完成" }));

    expect(screen.queryByText("order_mock_01")).not.toBeInTheDocument();
    expect(screen.getByText("order_mock_02")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "重置" }));
    expect(screen.getByText("order_mock_01")).toBeVisible();
  });
});

describe("RefundsPageClient", () => {
  test("approves a requested refund after confirmation", async () => {
    const convexClient = createDefaultMockConvexClient();
    const { user } = renderWithProviders(<RefundsPageClient />, {
      convexClient,
    });

    expect(
      screen.getByRole("heading", { level: 1, name: "退款审核" }),
    ).toBeVisible();
    expect(screen.getByText("zooR_order_mock_01")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "通过退款" }));

    const alertDialog = await screen.findByRole("alertdialog");
    expect(within(alertDialog).getByText("确认通过退款审核？")).toBeVisible();
    expect(
      within(alertDialog).getByText(/释放宠托师服务时段名额/),
    ).toBeVisible();

    await user.click(
      within(alertDialog).getByRole("button", { name: "确认通过退款" }),
    );

    expect(convexClient.getActionCalls(api.orders.admin.approveRefund)).toEqual(
      [{ id: "refund_mock_01" }],
    );
    expect(screen.queryByText("zooR_order_mock_01")).not.toBeInTheDocument();
  });

  test("rejects a non-paid-late refund with optional reason", async () => {
    const convexClient = createDefaultMockConvexClient();
    const { user } = renderWithProviders(<RefundsPageClient />, {
      convexClient,
    });

    await user.click(screen.getByRole("button", { name: "驳回" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("驳回退款申请")).toBeVisible();

    await user.type(
      within(dialog).getByLabelText("驳回原因（可选）"),
      "服务已按约完成，不满足退款条件",
    );
    await user.click(within(dialog).getByRole("button", { name: "确认驳回" }));

    expect(
      convexClient.getMutationCalls(api.orders.admin.rejectRefund),
    ).toEqual([
      {
        id: "refund_mock_01",
        reason: "服务已按约完成，不满足退款条件",
      },
    ]);
  });

  test("disables reject action for PAID_LATE refunds and supports PROCESSING actions", async () => {
    const convexClient = createDefaultMockConvexClient();
    const paidLateRefund: RefundItem = {
      _creationTime: BASE_TIME,
      _id: "refund_paid_late_01" as RefundItem["_id"],
      amountFen: 10600,
      lastError: "",
      orderId: "order_mock_01" as RefundItem["orderId"],
      orderStatus: "CANCELLED",
      outRefundNo: "zooR_paid_late_01",
      paymentId: "payment_mock_01" as RefundItem["paymentId"],
      paymentStatus: "PAID_LATE",
      reason: "订单超时支付自动原路退回",
      requestedBy: "user_mock_owner_01" as RefundItem["requestedBy"],
      requesterName: "林宠主",
      reviewedBy: "",
      status: "REQUESTED",
      succeededAt: null,
      totalFen: 10600,
      updatedAt: BASE_TIME,
    };
    const processingRefund: RefundItem = {
      ...paidLateRefund,
      _id: "refund_processing_01" as RefundItem["_id"],
      outRefundNo: "zooR_processing_01",
      paymentStatus: "PAID",
      reason: "渠道退款处理中",
      status: "PROCESSING",
    };

    const customRefunds: RefundItem[] = [paidLateRefund, processingRefund];

    convexClient.setQueryResolver(api.orders.admin.listRefunds, (args) => ({
      continueCursor: "",
      isDone: true,
      page: customRefunds.filter(
        (item) => args.status === undefined || item.status === args.status,
      ),
    }));
    convexClient.setMutation(api.orders.admin.completeRefund, () => ({
      ...processingRefund,
      status: "SUCCESS" as const,
      succeededAt: BASE_TIME,
    }));
    convexClient.setMutation(api.orders.admin.failRefund, (args) => ({
      ...processingRefund,
      lastError: args.errorMessage,
      status: "FAILED" as const,
    }));

    const { user } = renderWithProviders(<RefundsPageClient />, {
      convexClient,
    });

    expect(screen.getByText("zooR_paid_late_01")).toBeVisible();
    expect(screen.getByText("超时支付")).toBeVisible();
    expect(screen.getByText("超时支付不可驳回")).toBeVisible();
    expect(screen.getByRole("button", { name: "驳回" })).toBeDisabled();

    await user.click(screen.getByRole("tab", { name: "处理中" }));
    expect(screen.getByText("zooR_processing_01")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "标记完成" }));
    const completeDialog = await screen.findByRole("alertdialog");
    await user.click(
      within(completeDialog).getByRole("button", { name: "确认标记完成" }),
    );
    expect(
      convexClient.getMutationCalls(api.orders.admin.completeRefund),
    ).toEqual([{ id: "refund_processing_01" }]);

    await user.click(screen.getByRole("button", { name: "标记失败" }));
    const failDialog = await screen.findByRole("dialog", {
      name: "标记退款失败",
    });
    await user.type(
      within(failDialog).getByLabelText("失败原因"),
      "微信渠道余额不足",
    );
    await user.click(
      within(failDialog).getByRole("button", { name: "确认标记失败" }),
    );
    expect(convexClient.getMutationCalls(api.orders.admin.failRefund)).toEqual([
      {
        errorMessage: "微信渠道余额不足",
        id: "refund_processing_01",
      },
    ]);
  });
});

describe("DisputesPageClient", () => {
  test("opens resolve dialog and submits RELEASE resolution", async () => {
    const convexClient = createDefaultMockConvexClient();
    const { user } = renderWithProviders(<DisputesPageClient />, {
      convexClient,
    });

    expect(
      screen.getByRole("heading", { level: 1, name: "订单争议裁决" }),
    ).toBeVisible();
    expect(screen.getByText("服务时长不足")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "裁决" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("处理争议裁决")).toBeVisible();
    expect(within(dialog).getByText("¥159.00")).toBeVisible();

    await user.click(within(dialog).getByRole("button", { name: "确认裁决" }));
    expect(
      await within(dialog).findByText("请填写裁决结论后再提交"),
    ).toBeVisible();

    await user.type(
      within(dialog).getByLabelText("裁决结论"),
      "核验打卡照片完整，服务满足时长要求，裁决放款给宠托师。",
    );
    await user.click(within(dialog).getByRole("button", { name: "确认裁决" }));

    expect(
      convexClient.getMutationCalls(api.marketplace.admin.resolveDispute),
    ).toEqual([
      {
        action: "RELEASE",
        id: "dispute_mock_01",
        resolution: "核验打卡照片完整，服务满足时长要求，裁决放款给宠托师。",
      },
    ]);
  });

  test("renders evidence images, submits REFUND resolution, and views resolved disputes", async () => {
    const convexClient = createDefaultMockConvexClient();
    const openDispute: DisputeItem = {
      _creationTime: BASE_TIME,
      _id: "dispute_refund_01" as DisputeItem["_id"],
      category: "未按约定清理猫砂",
      description: "宠主反馈上门服务未清理猫砂盆且未拍摄水碗照片。",
      openedBy: "user_mock_owner_01" as DisputeItem["openedBy"],
      openedRole: "OWNER",
      openerName: "林宠主",
      orderAmountFen: 12800,
      orderId: "order_mock_01" as DisputeItem["orderId"],
      orderStatus: "DISPUTED",
      resolution: "",
      resolvedAt: null,
      resolvedBy: "",
      resolvedEvidenceUrls: ["https://example.com/evidence-1.jpg"],
      status: "OPEN",
      taskId: "task_mock_01" as DisputeItem["taskId"],
    };
    const resolvedDispute: DisputeItem = {
      ...openDispute,
      _id: "dispute_resolved_01" as DisputeItem["_id"],
      category: "迟到争议",
      resolution: "双方协商一致正常放款",
      resolvedAt: BASE_TIME,
      resolvedBy: "admin",
      resolvedEvidenceUrls: [],
      status: "RESOLVED_RELEASE",
    };

    const items: DisputeItem[] = [openDispute, resolvedDispute];

    convexClient.setQueryResolver(
      api.marketplace.admin.listDisputes,
      (args) => ({
        continueCursor: "",
        isDone: true,
        page: items.filter(
          (item) => args.status === undefined || item.status === args.status,
        ),
      }),
    );
    convexClient.setMutation(api.marketplace.admin.resolveDispute, (args) => ({
      ...openDispute,
      resolution: args.resolution,
      resolvedAt: BASE_TIME,
      resolvedBy: "admin",
      status:
        args.action === "RELEASE"
          ? ("RESOLVED_RELEASE" as const)
          : ("RESOLVED_REFUND" as const),
    }));

    const { user } = renderWithProviders(<DisputesPageClient />, {
      convexClient,
    });

    expect(screen.getByText("含 1 张证据图")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "裁决" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByAltText("争议证据图片 1")).toBeVisible();

    await user.click(
      within(dialog).getByRole("button", { name: "裁决退款给宠主" }),
    );
    await user.type(
      within(dialog).getByLabelText("裁决结论"),
      "证据核实未完成关键服务项，裁决全额退款给宠主。",
    );
    await user.click(within(dialog).getByRole("button", { name: "确认裁决" }));

    expect(
      convexClient.getMutationCalls(api.marketplace.admin.resolveDispute),
    ).toEqual([
      {
        action: "REFUND",
        id: "dispute_refund_01",
        resolution: "证据核实未完成关键服务项，裁决全额退款给宠主。",
      },
    ]);

    await user.click(screen.getByRole("tab", { name: "已放款" }));
    expect(screen.getByText("迟到争议")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "查看" }));
    const viewDialog = await screen.findByRole("dialog", {
      name: "争议裁决详情",
    });
    expect(within(viewDialog).getByText("双方协商一致正常放款")).toBeVisible();
    expect(
      within(viewDialog).queryByRole("button", { name: "确认裁决" }),
    ).not.toBeInTheDocument();
  });
});
