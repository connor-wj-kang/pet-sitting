import { expect, instant, test } from "./fixtures";

const OPERATIONS_AND_REVIEW_ROUTES = [
  { heading: "5km 派单对比", path: "/dispatch" },
  { heading: "北京选址热力排名", path: "/site-selection" },
  { heading: "实名认证审核", path: "/verifications/identities" },
  { heading: "学籍认证审核", path: "/verifications/students" },
  { heading: "社区动态审核", path: "/community" },
  { heading: "订单管理", path: "/orders" },
  { heading: "退款审核", path: "/refunds" },
] as const;

const COMMERCE_AND_GOVERNANCE_ROUTES = [
  { heading: "订单争议裁决", path: "/disputes" },
  { heading: "资金托管与结算台账", path: "/settlements" },
  { heading: "宠托师提现审核", path: "/withdrawals" },
  { heading: "双边服务费率配置", path: "/fee-rules" },
  { heading: "平台用户管理", path: "/users" },
  { heading: "用户协议配置", path: "/user-agreement" },
  { heading: "管理操作审计日志", path: "/audits" },
] as const;

test("renders operations and moderation routes accessibly without horizontal overflow or errors", async ({
  assertAccessible,
  page,
}) => {
  for (const route of OPERATIONS_AND_REVIEW_ROUTES) {
    const response = await page.goto(route.path);

    expect(response?.status()).toBe(200);
    await expect(
      page.getByRole("heading", { level: 1, name: route.heading }),
    ).toBeVisible();

    const hasHorizontalOverflow = await page.evaluate(() => {
      return (
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth
      );
    });

    expect(hasHorizontalOverflow).toBe(false);
    await assertAccessible();
  }
});

test("renders commerce and governance routes accessibly without horizontal overflow or errors", async ({
  assertAccessible,
  page,
}) => {
  for (const route of COMMERCE_AND_GOVERNANCE_ROUTES) {
    const response = await page.goto(route.path);

    expect(response?.status()).toBe(200);
    await expect(
      page.getByRole("heading", { level: 1, name: route.heading }),
    ).toBeVisible();

    const hasHorizontalOverflow = await page.evaluate(() => {
      return (
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth
      );
    });

    expect(hasHorizontalOverflow).toBe(false);
    await assertAccessible();
  }
});

test("renders dispatch and fee-rules static shells immediately under instant()", async ({
  baseURL,
  page,
}) => {
  await instant(
    page,
    async () => {
      await page.goto("/dispatch");
      await expect(
        page.getByRole("heading", { level: 1, name: "5km 派单对比" }),
      ).toBeVisible();
    },
    { baseURL },
  );

  await instant(
    page,
    async () => {
      await page.goto("/fee-rules");
      await expect(
        page.getByRole("heading", { level: 1, name: "双边服务费率配置" }),
      ).toBeVisible();
    },
    { baseURL },
  );

  await instant(
    page,
    async () => {
      await page.goto("/user-agreement");
      await expect(
        page.getByRole("heading", { level: 1, name: "用户协议配置" }),
      ).toBeVisible();
    },
    { baseURL },
  );

  await instant(
    page,
    async () => {
      await page.goto("/site-selection");
      await expect(
        page.getByRole("heading", { level: 1, name: "北京选址热力排名" }),
      ).toBeVisible();
    },
    { baseURL },
  );
});

test("supports switching to Beijing pet places map view and opening Amap sync dialog accessibly", async ({
  assertAccessible,
  page,
}) => {
  const response = await page.goto("/pet-places");
  expect(response?.status()).toBe(200);
  await expect(
    page.getByRole("heading", { level: 1, name: "北京宠物点位库" }),
  ).toBeVisible();
  await expect(page.getByText("中关村森林公园")).toBeVisible();

  const hasHorizontalOverflow = await page.evaluate(() => {
    return (
      document.documentElement.scrollWidth >
      document.documentElement.clientWidth
    );
  });
  expect(hasHorizontalOverflow).toBe(false);
  await assertAccessible();

  await page.getByRole("tab", { name: /北京点位分布图/ }).click();
  await expect(
    page.getByRole("region", { name: "北京市宠物点位地理分布图" }),
  ).toBeVisible();
  await assertAccessible();

  await page.getByRole("button", { name: /同步高德 POI/ }).click();
  await expect(
    page.getByRole("heading", { name: "从高德开放平台同步北京 POI" }),
  ).toBeVisible();
  await assertAccessible();
});
