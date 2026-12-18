import { api } from "@pet-sitting/backend/api-spec";
import { screen, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";

import PetPlacesPage from "@/app/(console)/pet-places/page";
import PetPlacesPageClient from "@/components/pet-places/pet-places-page-client";
import {
  buildAmapMarkerUrl,
  projectBeijingCoord,
} from "@/lib/beijing-districts";
import { createDefaultMockConvexClient } from "@/lib/convex-mock-fixtures";
import { mockQuery, renderWithProviders } from "@/test-utils/render";

describe("PetPlacesPageClient", () => {
  test("projects Beijing coordinates and builds Amap marker links", () => {
    const urban = projectBeijingCoord(40.0685, 116.2698, "urban");
    expect(urban.inBounds).toBe(true);
    expect(urban.x).toBeGreaterThan(48);
    expect(urban.y).toBeGreaterThan(38);

    const outer = projectBeijingCoord(40.457, 115.975, "urban");
    expect(outer.inBounds).toBe(false);

    const allMode = projectBeijingCoord(40.457, 115.975, "all");
    expect(allMode.inBounds).toBe(true);

    const markerUrl = buildAmapMarkerUrl(116.2698, 40.0685, "中关村森林公园");
    expect(markerUrl).toContain("https://uri.amap.com/marker?");
    expect(markerUrl).toContain("position=116.2698%2C40.0685");
  });

  test("renders KPI cards, filters table rows, switches to Beijing map view, and opens detail curation", async () => {
    const { user } = renderWithProviders(<PetPlacesPage />, {
      convexClient: createDefaultMockConvexClient(),
    });

    expect(
      screen.getByRole("heading", { level: 1, name: "北京宠物点位库" }),
    ).toBeVisible();
    expect(screen.getByText("高德 Key 已就绪")).toBeVisible();
    expect(screen.getByText("中关村森林公园")).toBeVisible();
    expect(screen.getByText("永丰爪爪猫狗洗护自助洗馆")).toBeVisible();
    expect(screen.getByText("将府公园")).toBeVisible();

    const searchInput = screen.getByRole("textbox", {
      name: "搜索点位名称、地址或商圈",
    });
    await user.click(searchInput);
    await user.paste("将府公园");
    expect(screen.getByText("将府公园")).toBeVisible();
    expect(screen.queryByText("颐和园")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "重置全部筛选" }));
    expect(screen.getByText("颐和园")).toBeVisible();

    await user.click(screen.getByRole("tab", { name: /北京点位分布图/ }));
    expect(
      screen.getByRole("region", { name: "北京市宠物点位地理分布图" }),
    ).toBeVisible();
    expect(screen.getByText("北京市点位坐标分布图")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "北京全境" }));
    await user.click(screen.getByRole("button", { name: "主城六环" }));

    await user.click(
      screen.getByRole("button", { name: /永丰爪爪猫狗洗护自助洗馆/ }),
    );
    expect(screen.getByRole("link", { name: /高德地图查看/ })).toHaveAttribute(
      "href",
      expect.stringContaining("https://uri.amap.com/marker?"),
    );

    await user.click(screen.getByRole("button", { name: /核验与标注/ }));
    const sheet = await screen.findByRole("dialog", {
      name: "永丰爪爪猫狗洗护自助洗馆",
    });
    expect(within(sheet).getByText("永丰爪爪猫狗洗护自助洗馆")).toBeVisible();

    const noteInput =
      within(sheet).getByLabelText("运营实探备注 / 地推跟进记录");
    await user.clear(noteInput);
    await user.click(noteInput);
    await user.paste("已确认支持 24h 自助洗并摆放桌牌");
    await user.click(
      within(sheet).getByRole("button", { name: "保存核验标注" }),
    );

    expect(
      screen.queryByRole("dialog", { name: "永丰爪爪猫狗洗护自助洗馆" }),
    ).not.toBeInTheDocument();
    expect(await screen.findByText("已保存点位核验标注")).toBeVisible();
  });

  test("triggers Amap sync and Beijing Open Data sample CSV import", async () => {
    const { user } = renderWithProviders(<PetPlacesPageClient />, {
      convexClient: createDefaultMockConvexClient(),
    });

    await user.click(screen.getByRole("button", { name: /同步高德 POI/ }));
    const amapDialog = await screen.findByRole("dialog", {
      name: "从高德开放平台同步北京 POI",
    });
    await user.click(
      within(amapDialog).getByRole("button", { name: /开始同步高德 POI/ }),
    );
    expect(
      screen.queryByRole("dialog", { name: "从高德开放平台同步北京 POI" }),
    ).not.toBeInTheDocument();
    expect(
      await screen.findByText(/已完成 海淀区 高德 POI 同步/),
    ).toBeVisible();

    await user.click(screen.getByRole("button", { name: /导入北京公共数据/ }));
    const importDialog = await screen.findByRole("dialog", {
      name: "导入北京市公共数据开放平台数据",
    });
    await user.click(
      within(importDialog).getByRole("button", { name: /填入示例 CSV/ }),
    );
    await user.click(
      within(importDialog).getByRole("button", { name: /解析并导入点位库/ }),
    );
    expect(
      screen.queryByRole("dialog", {
        name: "导入北京市公共数据开放平台数据",
      }),
    ).not.toBeInTheDocument();
    expect(await screen.findByText("北京市公共数据导入完成")).toBeVisible();
  });

  test("supports manual place creation, district filtering, and deletion", async () => {
    const { user } = renderWithProviders(<PetPlacesPageClient />, {
      convexClient: createDefaultMockConvexClient(),
    });

    await user.click(screen.getByRole("button", { name: /手动新增点位/ }));
    const createSheet = await screen.findByRole("dialog", {
      name: "手动新增北京宠物点位",
    });
    const nameInput = within(createSheet).getByLabelText("点位名称");
    await user.click(nameInput);
    await user.paste("西北旺社区宠物草坪");
    const addressInput = within(createSheet).getByLabelText("详细地址");
    await user.click(addressInput);
    await user.paste("海淀区西北旺德政路北侧");
    const lngInput = within(createSheet).getByLabelText("经度（GCJ-02）");
    await user.click(lngInput);
    await user.paste("116.265");
    const latInput = within(createSheet).getByLabelText("纬度（GCJ-02）");
    await user.click(latInput);
    await user.paste("40.065");
    await user.click(
      within(createSheet).getByRole("button", { name: "确认新增" }),
    );

    expect(
      screen.queryByRole("dialog", { name: "手动新增北京宠物点位" }),
    ).not.toBeInTheDocument();
    expect(
      within(screen.getByRole("table")).getByText("西北旺社区宠物草坪"),
    ).toBeVisible();

    await user.click(screen.getByRole("combobox", { name: "按行政区筛选" }));
    await user.click(await screen.findByRole("option", { name: "朝阳区" }));
    expect(
      within(screen.getByRole("table")).getByText("将府公园"),
    ).toBeVisible();
    expect(
      within(screen.getByRole("table")).queryByText("中关村森林公园"),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "重置全部筛选" }));

    const [firstEditButton] = within(screen.getByRole("table")).getAllByRole(
      "button",
      { name: /标注/ },
    );
    expect(firstEditButton).toBeDefined();

    if (firstEditButton !== undefined) {
      await user.click(firstEditButton);
      const editSheet = await screen.findByRole("dialog", {
        name: "西北旺社区宠物草坪",
      });
      await user.click(
        within(editSheet).getByRole("button", { name: /删除点位/ }),
      );
      const confirmDialog = await screen.findByRole("alertdialog");
      await user.click(
        within(confirmDialog).getByRole("button", { name: "确认删除" }),
      );
      expect(
        within(screen.getByRole("table")).queryByText("西北旺社区宠物草坪"),
      ).not.toBeInTheDocument();
    }
  });

  test("renders empty state and unconfigured Amap alert when backend has zero places and no Amap key", async () => {
    const { user } = renderWithProviders(<PetPlacesPageClient />, {
      convexMocks: [
        mockQuery(api.petPlaces.admin.getStats, {
          amapConfigured: false,
          byDistrict: [],
          contactedOrPartneredCount: 0,
          dogFriendlyCount: 0,
          forbiddenCount: 0,
          geocodedCount: 0,
          groomingCount: 0,
          openDataCount: 0,
          parkCount: 0,
          totalCount: 0,
          unverifiedCount: 0,
          vetCount: 0,
        }),
        mockQuery(api.petPlaces.admin.list, {
          continueCursor: "",
          isDone: true,
          page: [],
        }),
        mockQuery(api.petPlaces.admin.listMapPoints, []),
      ],
    });

    expect(screen.getByText("待配高德 Key")).toBeVisible();
    expect(screen.getByText("点位库尚未录入北京数据")).toBeVisible();

    const [syncButton] = screen.getAllByRole("button", {
      name: /同步高德 POI/,
    });
    expect(syncButton).toBeDefined();

    if (syncButton !== undefined) {
      await user.click(syncButton);
    }
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText("尚未配置 AMAP_WEB_SERVICE_KEY"),
    ).toBeVisible();
    expect(
      within(dialog).getByRole("button", { name: /开始同步高德 POI/ }),
    ).toBeDisabled();
  });
});
