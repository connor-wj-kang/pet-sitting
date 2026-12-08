import { api } from "@pet-sitting/backend/api-spec";

import { expect, instant, test } from "./fixtures";

test("renders overview page accessibly without layout overflow or errors", async ({
  assertAccessible,
  mockConvexQuery,
  page,
}) => {
  await mockConvexQuery(api.health.check, { status: "ok" });

  const response = await page.goto("/");

  expect(response?.status()).toBe(200);
  await expect(
    page.getByRole("heading", { level: 1, name: "运营概览" }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "进入试点留资" })).toBeVisible();
  await expect(page.getByText("张女士")).toBeVisible();

  const hasHorizontalOverflow = await page.evaluate(() => {
    return (
      document.documentElement.scrollWidth >
      document.documentElement.clientWidth
    );
  });

  expect(hasHorizontalOverflow).toBe(false);
  await assertAccessible();
});

test("renders the cached static shell immediately under instant()", async ({
  baseURL,
  page,
}) => {
  await instant(
    page,
    async () => {
      await page.goto("/");
      await expect(
        page.getByRole("heading", { level: 1, name: "运营概览" }),
      ).toBeVisible();
      await expect(
        page.getByRole("link", { name: "进入试点留资" }),
      ).toBeVisible();
    },
    { baseURL },
  );
});
