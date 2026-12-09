import { api } from "@pet-sitting/backend/api-spec";

import { expect, instant, test } from "./fixtures";

test("renders pilot leads page accessibly with responsive layout and overlay dialogs", async ({
  assertAccessible,
  page,
}) => {
  const response = await page.goto("/leads");

  expect(response?.status()).toBe(200);
  await expect(
    page.getByRole("heading", { level: 1, name: "试点留资" }),
  ).toBeVisible();
  await expect(page.getByText("张女士")).toBeVisible();
  await expect(page.getByText("王先生")).toBeVisible();

  const hasHorizontalOverflow = await page.evaluate(() => {
    return (
      document.documentElement.scrollWidth >
      document.documentElement.clientWidth
    );
  });

  expect(hasHorizontalOverflow).toBe(false);
  await assertAccessible();

  const leadRow = page.locator("tr", { hasText: "张女士" });
  await leadRow.getByRole("button", { name: "跟进" }).click();

  const sheet = page.getByRole("dialog", { name: "张女士 的留资详情" });
  await expect(sheet).toBeVisible();
  await expect(sheet).toHaveCSS("opacity", "1");
  await assertAccessible();
  await sheet.getByRole("button", { name: "取消" }).click();
  await expect(sheet).toBeHidden();

  await page.getByRole("button", { name: "新建线索" }).click();
  const createDialog = page.getByRole("dialog", { name: "新建试点留资线索" });
  await expect(createDialog).toBeVisible();
  await expect(createDialog).toHaveCSS("opacity", "1");
  await assertAccessible();
  await createDialog.getByRole("button", { name: "取消" }).click();
  await expect(createDialog).toBeHidden();
});

test("renders empty state when there are no leads", async ({
  assertAccessible,
  mockConvexQuery,
  page,
}) => {
  await mockConvexQuery(api.leads.admin.stats, {
    closed: 0,
    contacted: 0,
    new: 0,
    owner: 0,
    student: 0,
    total: 0,
  });
  await mockConvexQuery(api.leads.admin.list, {
    continueCursor: "",
    isDone: true,
    page: [],
  });

  await page.goto("/leads");
  await expect(page.getByText("暂无试点留资")).toBeVisible();
  await assertAccessible();
});

test("renders leads static shell immediately under instant()", async ({
  baseURL,
  page,
}) => {
  await instant(
    page,
    async () => {
      await page.goto("/leads");
      await expect(
        page.getByRole("heading", { level: 1, name: "试点留资" }),
      ).toBeVisible();
    },
    { baseURL },
  );
});
