import { expect, test } from "./fixtures";

test("toggles between dark, light, and system themes accessibly without errors", async ({
  assertAccessible,
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");

  const html = page.locator("html");
  const toggleButton = page.getByRole("button", { name: "切换主题" });

  await expect(toggleButton).toBeVisible();
  await expect(html).not.toHaveClass(/\bdark\b/);
  await assertAccessible();

  await toggleButton.click();
  await page.getByRole("menuitem", { name: "深色" }).click();
  await expect(html).toHaveClass(/\bdark\b/);
  await expect(page.getByRole("menu")).toBeHidden();
  await assertAccessible();

  await page.reload();
  await expect(html).toHaveClass(/\bdark\b/);

  await toggleButton.click();
  await page.getByRole("menuitem", { name: "浅色" }).click();
  await expect(html).not.toHaveClass(/\bdark\b/);

  await page.emulateMedia({ colorScheme: "dark" });
  await toggleButton.click();
  await page.getByRole("menuitem", { name: "跟随系统" }).click();
  await expect(html).toHaveClass(/\bdark\b/);
});
