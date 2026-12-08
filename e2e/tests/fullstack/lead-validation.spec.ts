import { expect, test } from "./fixtures";

test("surfaces real backend validation errors in pet-sitting-web without creating leads", async ({
  adminPage,
  webPage,
}) => {
  await webPage.goto("/");

  await webPage.getByLabel("姓名").fill("王女士");
  await webPage.getByLabel("手机号").fill("12345");
  await webPage.getByRole("button", { name: "申请试点开通" }).click();

  await expect(webPage.locator("#lead").getByRole("alert")).toHaveText(
    "请填写有效的中国大陆手机号",
  );

  await webPage.getByLabel("姓名").fill("   ");
  await webPage.getByLabel("手机号").fill("13800138099");
  await webPage.getByRole("button", { name: "申请试点开通" }).click();

  await expect(webPage.locator("#lead").getByRole("alert")).toHaveText(
    "请填写姓名（40字以内）",
  );

  await adminPage.goto("/leads");
  await expect(adminPage.getByText("暂无试点留资")).toBeVisible();
  await expect(adminPage.getByRole("tab", { name: "全部 (0)" })).toBeVisible();
});

test("enforces real backend 24h duplicate-phone rate limiting across pet-sitting-web and pet-sitting-admin", async ({
  adminPage,
  webPage,
}) => {
  await webPage.goto("/");

  await webPage.getByLabel("姓名").fill("王女士");
  await webPage.getByLabel("手机号").fill("13900139000");
  await webPage.getByLabel("小区名称").fill("西城区金融街");
  await webPage.getByRole("button", { name: "申请试点开通" }).click();

  await expect(
    webPage.getByRole("heading", { name: "提交成功" }),
  ).toBeVisible();

  await webPage.getByRole("button", { name: "再提交一条" }).click();
  await webPage.getByLabel("姓名").fill("王女士");
  await webPage.getByLabel("手机号").fill("139-0013-9000");
  await webPage.getByRole("button", { name: "申请试点开通" }).click();

  await expect(webPage.locator("#lead").getByRole("alert")).toHaveText(
    "该手机号近期已提交过申请，请等待运营联系",
  );

  await adminPage.goto("/leads");
  await expect(adminPage.getByRole("tab", { name: "全部 (1)" })).toBeVisible();
  await expect(adminPage.locator("tbody tr")).toHaveCount(1);
  await expect(adminPage.locator("tbody tr").first()).toContainText(
    "13900139000",
  );
});
