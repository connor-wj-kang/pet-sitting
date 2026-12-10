import { api } from "@pet-sitting/backend/api-spec";
import { screen, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";

import type { LeadDocument, LeadId } from "@/lib/leads";

import LeadsPageClient from "@/components/leads/leads-page-client";
import { createDefaultMockConvexClient } from "@/lib/convex-mock-fixtures";
import { buildLeadsCsv } from "@/lib/leads";
import { renderWithProviders } from "@/test-utils/render";

const getRowOrThrow = (text: string): HTMLElement => {
  const row = screen
    .getAllByRole("row")
    .find((candidate) => within(candidate).queryByText(text) !== null);

  if (!row) {
    throw new Error(`Expected table row containing "${text}"`);
  }

  return row;
};

describe("LeadsPageClient", () => {
  test("renders stats, filters by status and search, and supports follow-up updates", async () => {
    const convexClient = createDefaultMockConvexClient();
    const { user } = renderWithProviders(<LeadsPageClient />, { convexClient });

    expect(
      screen.getByRole("heading", { level: 1, name: "试点留资" }),
    ).toBeVisible();
    expect(screen.getByText("张女士")).toBeVisible();
    expect(screen.getByText("王先生")).toBeVisible();

    await user.click(screen.getByRole("tab", { name: /待跟进/ }));
    expect(screen.getByText("张女士")).toBeVisible();
    expect(screen.queryByText("王先生")).not.toBeInTheDocument();

    await user.type(
      screen.getByRole("textbox", { name: "搜索线索" }),
      "朗润园",
    );
    expect(screen.getByText("张女士")).toBeVisible();
    expect(screen.queryByText("陈同学")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "重置" }));
    expect(screen.getByText("王先生")).toBeVisible();

    const row = getRowOrThrow("张女士");
    await user.click(within(row).getByRole("button", { name: "跟进" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("张女士 的留资详情")).toBeVisible();

    await user.type(
      within(dialog).getByLabelText("运营跟进备注"),
      "已电话确认元旦喂猫时间",
    );
    await user.click(within(dialog).getByRole("button", { name: "保存跟进" }));

    expect(convexClient.getMutationCalls(api.leads.admin.update)).toEqual([
      {
        adminNote: "已电话确认元旦喂猫时间",
        id: "lead_mock_001",
        status: "NEW",
      },
    ]);
    expect(await screen.findByText("已电话确认元旦喂猫时间")).toBeVisible();
  });

  test("creates a new lead manually and surfaces validation errors", async () => {
    const convexClient = createDefaultMockConvexClient();
    const { user } = renderWithProviders(<LeadsPageClient />, { convexClient });

    await user.click(screen.getByRole("button", { name: "新建线索" }));

    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("联系人姓名"), "周女士");
    await user.type(within(dialog).getByLabelText("手机号"), "12345");
    await user.click(within(dialog).getByRole("button", { name: "确认创建" }));

    expect(
      await within(dialog).findByText("请填写有效的中国大陆手机号"),
    ).toBeVisible();

    const phoneInput = within(dialog).getByLabelText("手机号");
    await user.clear(phoneInput);
    await user.type(phoneInput, "13500135009");
    await user.type(within(dialog).getByLabelText("小区名称"), "万柳书院");
    await user.click(within(dialog).getByRole("button", { name: "确认创建" }));

    expect(await screen.findByText("周女士")).toBeVisible();
    expect(screen.getByText("13500135009")).toBeVisible();
    expect(convexClient.getMutationCalls(api.leads.public.create)).toHaveLength(
      2,
    );
  });

  test("deletes a lead after confirmation", async () => {
    const convexClient = createDefaultMockConvexClient();
    const { user } = renderWithProviders(<LeadsPageClient />, { convexClient });

    const row = getRowOrThrow("林同学");
    await user.click(within(row).getByRole("button", { name: "跟进" }));

    const sheet = await screen.findByRole("dialog");
    await user.click(within(sheet).getByRole("button", { name: "删除线索" }));

    const confirmDialog = await screen.findByRole("alertdialog");
    await user.click(
      within(confirmDialog).getByRole("button", { name: "确认删除" }),
    );

    expect(convexClient.getMutationCalls(api.leads.admin.remove)).toEqual([
      { id: "lead_mock_004" },
    ]);
    expect(screen.queryByText("林同学")).not.toBeInTheDocument();
  });

  test("loads additional pages when cursor pagination reports more leads", async () => {
    const convexClient = createDefaultMockConvexClient();
    const firstPageLead: LeadDocument = {
      _creationTime: Date.UTC(2026, 11, 7, 7, 0, 0),
      _id: "lead_page_1" as LeadId,
      adminNote: "",
      community: "朗润园",
      contactedAt: null,
      name: "首页联系人",
      note: "",
      phone: "13800138011",
      role: "owner",
      source: "website",
      status: "NEW",
      updatedAt: Date.UTC(2026, 11, 7, 7, 0, 0),
    };
    const secondPageLead: LeadDocument = {
      _creationTime: Date.UTC(2026, 11, 7, 6, 0, 0),
      _id: "lead_page_2" as LeadId,
      adminNote: "",
      community: "望京",
      contactedAt: null,
      name: "次页联系人",
      note: "",
      phone: "13900139022",
      role: "student",
      source: "website",
      status: "NEW",
      updatedAt: Date.UTC(2026, 11, 7, 6, 0, 0),
    };

    convexClient.setQueryResolver(
      api.leads.admin.list,
      ({ paginationOpts }) => {
        if (paginationOpts.cursor === null) {
          return {
            continueCursor: "page_2",
            isDone: false,
            page: [firstPageLead],
          };
        }

        return {
          continueCursor: "",
          isDone: true,
          page: [secondPageLead],
        };
      },
    );

    const { user } = renderWithProviders(<LeadsPageClient />, { convexClient });

    expect(screen.getByText("首页联系人")).toBeVisible();
    expect(screen.queryByText("次页联系人")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "加载更多" }));

    expect(screen.getByText("次页联系人")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "加载更多" }),
    ).not.toBeInTheDocument();
  });
});

describe("buildLeadsCsv", () => {
  test("builds UTF-8 BOM CSV with escaped quotes", () => {
    const sample: LeadDocument = {
      _creationTime: Date.UTC(2026, 11, 7, 6, 0, 0),
      _id: "lead_csv_1" as LeadId,
      adminNote: '备注含"引号"',
      community: "朗润园",
      contactedAt: null,
      name: "张女士",
      note: "两只猫",
      phone: "13800138001",
      role: "owner",
      source: "website",
      status: "NEW",
      updatedAt: Date.UTC(2026, 11, 7, 6, 0, 0),
    };

    const csv = buildLeadsCsv([sample]);

    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain('"联系人","身份","手机号"');
    expect(csv).toContain('"张女士","宠物主人","13800138001"');
    expect(csv).toContain('"备注含""引号"""');
  });
});
