import { screen } from "@testing-library/react";
import { expect, test } from "vitest";

import Home from "@/app/page";
import { createDefaultMockConvexClient } from "@/lib/convex-mock-fixtures";
import { renderWithProviders } from "@/test-utils/render";

test("renders the operations overview with live lead stats and pending queue", () => {
  renderWithProviders(<Home />, {
    convexClient: createDefaultMockConvexClient(),
  });

  expect(
    screen.getByRole("heading", { level: 1, name: "运营概览" }),
  ).toBeVisible();
  expect(screen.getByRole("link", { name: "进入试点留资" })).toHaveAttribute(
    "href",
    "/leads",
  );
  expect(screen.getByText("最新待跟进线索")).toBeVisible();
  expect(screen.getByText("张女士")).toBeVisible();
  expect(screen.getByText("陈同学")).toBeVisible();
});
