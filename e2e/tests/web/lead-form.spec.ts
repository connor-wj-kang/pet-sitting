import type { CreateLeadResult } from "./fixtures";

import { expect, test } from "./fixtures";

test("submits lead form through mocked Convex leads:create mutation", async ({
  mockLeadsApi,
  page,
}) => {
  const capture = await mockLeadsApi({
    data: {
      id: "lead_e2e_1" as CreateLeadResult["id"],
      message: "已收到您的试点申请，我们将尽快联系",
      status: "NEW",
    },
  });

  await page.goto("/");

  await page.getByRole("button", { name: "宠护师（需实名）" }).click();
  await page.getByLabel("姓名").fill("林同学");
  await page.getByLabel("手机号").fill("13800138000");
  await page.getByLabel("常驻城市 / 区域").fill("北京海淀");
  await page.getByLabel("备注（可选）").fill("周末有空");
  await page.getByRole("button", { name: "申请成为宠护师" }).click();

  await expect(page.getByRole("heading", { name: "提交成功" })).toBeVisible();
  await expect(
    page.getByText("已收到您的试点申请，我们将尽快联系"),
  ).toBeVisible();

  expect(capture.payloads).toEqual([
    {
      community: "北京海淀",
      name: "林同学",
      note: "周末有空",
      phone: "13800138000",
      role: "student",
      source: "website",
    },
  ]);
});

test("displays backend validation error when Convex rejects submission", async ({
  mockLeadsApi,
  page,
}) => {
  await mockLeadsApi({
    error: {
      code: "VALIDATION_ERROR",
      message: "请填写有效的中国大陆手机号",
    },
  });

  await page.goto("/");

  await page.getByLabel("姓名").fill("王女士");
  await page.getByLabel("手机号").fill("12345");
  await page.getByRole("button", { name: "申请试点开通" }).click();

  await expect(page.locator("#lead").getByRole("alert")).toHaveText(
    "请填写有效的中国大陆手机号",
  );
});
