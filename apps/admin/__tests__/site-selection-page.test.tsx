import { api } from "@pet-sitting/backend/api-spec";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";

import SiteSelectionPage from "@/app/(console)/site-selection/page";
import { createDefaultMockConvexClient } from "@/lib/convex-mock-fixtures";
import {
  mockAction,
  mockQuery,
  renderWithProviders,
} from "@/test-utils/render";

vi.mock("echarts", () => {
  const init = vi.fn(() => ({
    dispose: vi.fn(),
    off: vi.fn(),
    on: vi.fn(),
    resize: vi.fn(),
    setOption: vi.fn(),
  }));

  return {
    init,
    registerMap: vi.fn(),
  };
});

describe("SiteSelectionPage", () => {
  test("renders Beijing heatmap dashboard, switches presets, filters zones, and saves L3 ops override", async () => {
    const client = createDefaultMockConvexClient();
    const { user } = renderWithProviders(<SiteSelectionPage />, {
      convexClient: client,
    });

    expect(
      screen.getByRole("heading", { level: 1, name: "北京选址热力排名" }),
    ).toBeVisible();
    expect(
      screen.getByRole("img", {
        name: "北京 16 区上门喂养与遛狗选址热力分布地图",
      }),
    ).toBeVisible();
    expect(
      screen.getByRole("img", { name: "北京推广板块供需四象限策略散点图" }),
    ).toBeVisible();

    await user.click(screen.getByRole("button", { name: "上门遛狗优先" }));
    await user.click(screen.getByRole("button", { name: "上门喂养优先" }));
    await user.click(screen.getByRole("button", { name: "重置权重" }));
    await user.click(screen.getByRole("button", { name: "北京市全览" }));

    const searchInput = screen.getByLabelText("搜索板块、地标或周边高校");
    const leaderboardTable = screen.getByRole("table");

    await user.type(searchInput, "望京");
    expect(within(leaderboardTable).getByText("望京核心")).toBeVisible();
    expect(
      within(leaderboardTable).queryByText("沙河高教园·朱辛庄"),
    ).not.toBeInTheDocument();

    const clearButton = screen.getByRole("button", { name: "清空搜索" });

    await user.click(clearButton);
    expect(
      within(leaderboardTable).getByText("沙河高教园·朱辛庄"),
    ).toBeVisible();

    const wangjingRow = within(leaderboardTable)
      .getAllByRole("row")
      .find((row) => within(row).queryByText("望京核心") !== null);

    expect(wangjingRow).toBeDefined();

    if (wangjingRow) {
      await user.click(
        within(wangjingRow).getByRole("button", { name: "详情" }),
      );
    }

    const detailDialog = await screen.findByRole("dialog");

    expect(within(detailDialog).getByText("MVP 推广作战建议")).toBeVisible();
    expect(
      within(detailDialog).getByText("中央美术学院 · 望京校区"),
    ).toBeVisible();

    const socialInput = within(detailDialog).getByLabelText("社媒热度 (0–100)");

    await user.clear(socialInput);
    await user.type(socialInput, "150");
    await user.click(
      within(detailDialog).getByRole("button", { name: "保存调研数据" }),
    );
    expect(within(detailDialog).getByText("输入校验未通过")).toBeVisible();

    await user.clear(socialInput);
    await user.type(socialInput, "95");
    await user.click(
      within(detailDialog).getByRole("button", { name: "保存调研数据" }),
    );

    expect(
      client.getMutationCalls(api.siteSelection.admin.updateZoneOpsOverride),
    ).toHaveLength(1);
  });

  test("imports operational research CSV and runs single-zone and batch AMap sync", async () => {
    const client = createDefaultMockConvexClient();
    const { user } = renderWithProviders(<SiteSelectionPage />, {
      convexClient: client,
    });

    await user.click(screen.getByRole("button", { name: "导入 CSV" }));
    const csvDialog = await screen.findByRole("dialog");
    const textarea = within(csvDialog).getByLabelText("或直接粘贴 CSV 内容");

    await user.type(textarea, "bj-cy-shuangjing,91,72,84,合生汇周边养宠密度高");
    expect(within(csvDialog).getByText(/有效 1 行/)).toBeVisible();

    await user.click(
      within(csvDialog).getByRole("button", { name: "确认导入" }),
    );

    expect(
      client.getMutationCalls(api.siteSelection.admin.importZoneOpsCsv),
    ).toHaveLength(1);

    const shuangjingRow = within(screen.getByRole("table"))
      .getAllByRole("row")
      .find((row) => within(row).queryByText("双井·九龙山") !== null);

    expect(shuangjingRow).toBeDefined();

    if (shuangjingRow) {
      await user.click(
        within(shuangjingRow).getByRole("button", { name: "同步" }),
      );
    }

    await waitFor(() => {
      expect(
        client.getActionCalls(api.siteSelection.admin.syncZonesFromAmap),
      ).toHaveLength(1);
    });

    await user.click(screen.getByRole("button", { name: /同步高德 POI/ }));
    const batchMenuItem = await screen.findByRole("menuitem", {
      name: /同步当前筛选板块/,
    });

    await user.click(batchMenuItem);
    await waitFor(() => {
      expect(
        client.getActionCalls(api.siteSelection.admin.syncZonesFromAmap).length,
      ).toBeGreaterThanOrEqual(2);
    });
  });

  test("shows unconfigured AMap notice and empty filter state gracefully", async () => {
    const { user } = renderWithProviders(<SiteSelectionPage />, {
      convexMocks: [
        mockQuery(api.siteSelection.admin.getDashboard, {
          amapConfigured: false,
          districtStats: [],
          medians: { demandAxis: 50, supplyAxis: 50 },
          summary: {
            amapSyncedZones: 0,
            campusRecruitmentCount: 0,
            lastAmapSyncedAt: null,
            opsEnrichedZones: 0,
            priorityLaunchCount: 0,
            topZoneCode: "",
            topZoneName: "",
            topZoneScore: 0,
            totalCampuses: 60,
            totalZones: 0,
          },
          zones: [],
        }),
        mockAction(api.siteSelection.admin.syncZonesFromAmap, () => ({
          failedZones: [],
          queuedCount: 0,
          syncedAt: Date.now(),
          syncedCount: 0,
          workflowId: null,
        })),
      ],
    });

    expect(screen.getByText(/未配置高德 Key/)).toBeVisible();
    expect(screen.getByText("没有匹配的推广板块")).toBeVisible();

    const searchInput = screen.getByLabelText("搜索板块、地标或周边高校");

    await user.type(searchInput, "不存在的板块");
    expect(screen.getByText("没有匹配的推广板块")).toBeVisible();
  });
});
