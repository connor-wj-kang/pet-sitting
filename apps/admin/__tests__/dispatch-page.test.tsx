import type { FunctionReturnType } from "convex/server";

import { api } from "@pet-sitting/backend/api-spec";
import { screen } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";

import DispatchPage from "@/app/(console)/dispatch/page";
import DispatchPageClient from "@/components/dispatch/dispatch-page-client";
import { createDefaultMockConvexClient } from "@/lib/convex-mock-fixtures";
import {
  mockQuery,
  mockQueryResolver,
  renderWithProviders,
} from "@/test-utils/render";

type DispatchComparison = FunctionReturnType<typeof api.dispatch.admin.compare>;

const createEmptyComparison = (
  overrides: Partial<DispatchComparison> = {},
): DispatchComparison => ({
  candidateEdges: 0,
  greedy: {
    assigned: 0,
    assignments: [],
    strategy: "GREEDY",
    totalDistanceKm: 0,
    totalScore: 0,
  },
  km: {
    assigned: 0,
    assignments: [],
    strategy: "KM",
    totalDistanceKm: 0,
    totalScore: 0,
  },
  radiusKm: 5,
  readOnly: true,
  scoreGap: 0,
  studentCount: 0,
  taskCount: 0,
  ...overrides,
});

describe("DispatchPageClient", () => {
  test("renders dispatch summary metrics, strategy cards, and switches between KM and Greedy tabs", async () => {
    const { user } = renderWithProviders(<DispatchPage />, {
      convexClient: createDefaultMockConvexClient(),
    });

    expect(
      screen.getByRole("heading", { level: 1, name: "5km 派单对比" }),
    ).toBeVisible();
    expect(screen.getByText("只读预演 · 不暴露经纬度")).toBeVisible();
    expect(screen.getByText("待派任务数")).toBeVisible();
    expect(screen.getByText("可用宠托师")).toBeVisible();
    expect(screen.getByText("5km 候选边")).toBeVisible();
    expect(screen.getByText("3")).toBeVisible();
    expect(screen.getByText("+83.2")).toBeVisible();

    expect(screen.getByText("KM 全局最优 (匈牙利算法)")).toBeVisible();
    expect(screen.getByText("贪心就近高分 (Greedy)")).toBeVisible();
    expect(screen.getByText("174.6")).toBeVisible();
    expect(screen.getByText("2.4 km")).toBeVisible();
    expect(screen.getByText("100%")).toBeVisible();
    expect(screen.getByText("50%")).toBeVisible();

    expect(screen.getByText("朗润园")).toBeVisible();
    expect(screen.getByText("周同学")).toBeVisible();
    expect(screen.getByText("燕园社区")).toBeVisible();
    expect(screen.getByText("李同学")).toBeVisible();

    await user.click(screen.getByRole("tab", { name: /贪心分配明细/ }));

    expect(screen.getByText("朗润园")).toBeVisible();
    expect(screen.getByText("周同学")).toBeVisible();
    expect(screen.queryByText("李同学")).not.toBeInTheDocument();
  });

  test("refreshes asOfMs baseline time (bucketed to 60s) and updates limit query parameter", async () => {
    const seenArgs: { asOfMs: number; limit?: number }[] = [];
    const nowSpy = vi
      .spyOn(Date, "now")
      .mockReturnValueOnce(Date.UTC(2026, 11, 7, 8, 0, 37, 456))
      .mockReturnValue(Date.UTC(2026, 11, 7, 9, 30, 59, 999));

    try {
      const { user } = renderWithProviders(<DispatchPageClient />, {
        convexMocks: [
          mockQueryResolver(api.dispatch.admin.compare, (args) => {
            seenArgs.push(args);

            return createEmptyComparison({
              candidateEdges: 4,
              scoreGap: -12.5,
              studentCount: 3,
              taskCount: 2,
            });
          }),
        ],
      });

      expect(screen.getByText("-12.5")).toBeVisible();
      expect(seenArgs[0]).toEqual({
        asOfMs: Date.UTC(2026, 11, 7, 8, 0, 0),
        limit: 50,
      });

      await user.click(screen.getByRole("button", { name: "刷新基准时间" }));

      expect(seenArgs.at(-1)).toEqual({
        asOfMs: Date.UTC(2026, 11, 7, 9, 30, 0),
        limit: 50,
      });

      await user.click(screen.getByRole("combobox", { name: "测算任务上限" }));
      await user.click(
        await screen.findByRole("option", { name: "最多 100 单" }),
      );

      expect(seenArgs.at(-1)).toEqual({
        asOfMs: Date.UTC(2026, 11, 7, 9, 30, 0),
        limit: 100,
      });
    } finally {
      nowSpy.mockRestore();
    }
  });

  test("renders empty states for both strategies when there are zero assignments", async () => {
    const { user } = renderWithProviders(<DispatchPageClient />, {
      convexMocks: [
        mockQuery(api.dispatch.admin.compare, createEmptyComparison()),
      ],
    });

    expect(screen.getByText("+0.0")).toBeVisible();
    expect(screen.getAllByText("0%")).toHaveLength(2);
    expect(screen.getByText("KM 全局最优暂无匹配结果")).toBeVisible();

    await user.click(screen.getByRole("tab", { name: /贪心分配明细/ }));

    expect(screen.getByText("贪心就近高分暂无匹配结果")).toBeVisible();
  });

  test("renders loading skeletons while dispatch comparison query is pending", () => {
    renderWithProviders(<DispatchPageClient />, {
      convexMocks: [],
    });

    expect(
      screen.getByRole("heading", { level: 1, name: "5km 派单对比" }),
    ).toBeVisible();
    expect(
      screen.getByRole("status", { name: "KM 全局最优加载中" }),
    ).toBeVisible();
    expect(screen.queryByText("匹配数")).not.toBeInTheDocument();
    expect(
      screen.queryByText("KM 全局最优暂无匹配结果"),
    ).not.toBeInTheDocument();
  });
});
