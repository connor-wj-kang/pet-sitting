import { expect, instant, test } from "./fixtures";

const MIGRATED_ROUTES = [
  { heading: "5km 派单对比", path: "/dispatch" },
  { heading: "北京选址热力排名", path: "/site-selection" },
  { heading: "实名认证审核", path: "/verifications/identities" },
  { heading: "学籍认证审核", path: "/verifications/students" },
  { heading: "社区动态审核", path: "/community" },
  { heading: "订单管理", path: "/orders" },
  { heading: "退款审核", path: "/refunds" },
  { heading: "订单争议裁决", path: "/disputes" },
  { heading: "资金托管与结算台账", path: "/settlements" },
  { heading: "宠托师提现审核", path: "/withdrawals" },
  { heading: "双边服务费率配置", path: "/fee-rules" },
  { heading: "平台用户管理", path: "/users" },
  { heading: "用户协议配置", path: "/user-agreement" },
  { heading: "管理操作审计日志", path: "/audits" },
] as const;

test("renders all migrated admin routes accessibly without horizontal overflow or errors", async ({
  assertAccessible,
  page,
}) => {
  for (const route of MIGRATED_ROUTES) {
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
