import { expect, instant, test } from "./fixtures";

test("renders home page accessibly without layout overflow or errors", async ({
  assertAccessible,
  page,
}) => {
  const response = await page.goto("/");

  expect(response?.status()).toBe(200);
  await expect(
    page.getByRole("heading", { level: 1, name: "喂宠到家" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 2, name: "反向竞价，你来做主" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 2, name: "先把关键顾虑说清楚" }),
  ).toBeVisible();

  const hasHorizontalOverflow = await page.evaluate(() => {
    return (
      document.documentElement.scrollWidth >
      document.documentElement.clientWidth
    );
  });

  expect(hasHorizontalOverflow).toBe(false);
  await assertAccessible();
});

test("toggles FAQ accordion items interactively", async ({ page }) => {
  await page.goto("/");

  const firstQuestion = page.getByRole("button", { name: "宠护师可靠吗？" });
  const secondQuestion = page.getByRole("button", {
    name: "会不会泄露家庭住址？",
  });

  await expect(firstQuestion).toHaveAttribute("aria-expanded", "true");
  await expect(secondQuestion).toHaveAttribute("aria-expanded", "false");

  await secondQuestion.click();

  await expect(firstQuestion).toHaveAttribute("aria-expanded", "false");
  await expect(secondQuestion).toHaveAttribute("aria-expanded", "true");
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
        page.getByRole("heading", { level: 1, name: "喂宠到家" }),
      ).toBeVisible();
      await expect(
        page.getByRole("link", { name: "了解如何运作" }),
      ).toBeVisible();
    },
    { baseURL },
  );
});
