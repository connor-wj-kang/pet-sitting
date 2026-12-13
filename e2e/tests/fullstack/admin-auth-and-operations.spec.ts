import { expect, test } from "./fixtures";

test("redirects unauthenticated visitors to /signin, supports first-admin bootstrap, reload persistence, and sign-out", async ({
  assertAccessible,
  unauthenticatedAdminPage,
}) => {
  await unauthenticatedAdminPage.goto("/");
  await expect(unauthenticatedAdminPage).toHaveURL(/\/signin$/);
  await expect(
    unauthenticatedAdminPage.getByText("初始化超级管理员账号"),
  ).toBeVisible();
  await assertAccessible(unauthenticatedAdminPage);

  await unauthenticatedAdminPage.getByLabel("管理员用户名").fill("admin");
  await unauthenticatedAdminPage
    .getByLabel("登录密码")
    .fill("Str0ng!AdminPass2026");
  await unauthenticatedAdminPage
    .getByRole("button", { name: "创建超级管理员并进入后台" })
    .click();

  await expect(
    unauthenticatedAdminPage.getByRole("heading", {
      level: 1,
      name: "运营概览",
    }),
  ).toBeVisible();

  await unauthenticatedAdminPage.reload();
  await expect(
    unauthenticatedAdminPage.getByRole("heading", {
      level: 1,
      name: "运营概览",
    }),
  ).toBeVisible();

  await unauthenticatedAdminPage
    .getByRole("button", { name: /超级管理员/ })
    .click();
  await unauthenticatedAdminPage
    .getByRole("menuitem", { name: "退出登录" })
    .click();

  await expect(unauthenticatedAdminPage).toHaveURL(/\/signin$/);
  await expect(
    unauthenticatedAdminPage.getByRole("button", { name: "登录管理后台" }),
  ).toBeVisible();
});

test("executes real Convex admin workflows across dispatch, verifications, community, refunds, disputes, settlements, withdrawals, fee-rules, users, and audits", async ({
  adminPage,
  seedAdminScenario,
}) => {
  await seedAdminScenario();

  await adminPage.goto("/");
  await expect(
    adminPage.getByRole("heading", { level: 1, name: "运营概览" }),
  ).toBeVisible();

  await adminPage.goto("/dispatch");
  await expect(
    adminPage.getByRole("heading", { level: 1, name: "5km 派单对比" }),
  ).toBeVisible();
  await expect(adminPage.getByText("朗润园")).toBeVisible();

  await adminPage.goto("/site-selection");
  await expect(
    adminPage.getByRole("heading", { level: 1, name: "北京选址热力排名" }),
  ).toBeVisible();
  await expect(
    adminPage.getByText("北京 56 核心推广板块热力榜单（当前显示 56 个）"),
  ).toBeVisible();
  await adminPage.getByRole("button", { name: "上门遛狗优先" }).click();
  const wangjingRow = adminPage.locator("tbody tr", { hasText: "望京核心" });
  await expect(wangjingRow).toBeVisible();
  await wangjingRow.getByRole("button", { name: "详情" }).click();
  const siteDetailDialog = adminPage.getByRole("dialog");
  await expect(siteDetailDialog).toBeVisible();
  await siteDetailDialog.getByLabel("社媒热度 (0–100)").fill("91");
  await siteDetailDialog.getByRole("button", { name: "保存调研数据" }).click();
  await expect(adminPage.getByText("调研数据已更新")).toBeVisible();

  await adminPage.goto("/verifications/identities");
  await expect(adminPage.getByText("110***********002X")).toBeVisible();
  await adminPage.getByRole("button", { name: "查看明文" }).click();
  await expect(adminPage.getByText("11010519491231002X")).toBeVisible();
  await adminPage.getByRole("button", { name: "通过" }).click();
  await adminPage
    .getByRole("alertdialog")
    .getByRole("button", { name: /确认通过/ })
    .click();
  await expect(
    adminPage.locator("tbody tr", { hasText: "11010519491231002X" }),
  ).toBeHidden();

  await adminPage.goto("/verifications/students");
  const studentRow = adminPage.locator("tbody tr", { hasText: "陈*雅" });
  await expect(studentRow).toBeVisible();
  await expect(adminPage.getByText("陈小雅")).toBeHidden();
  await studentRow.getByRole("button", { name: "查看明文" }).click();
  await expect(
    adminPage.locator("tbody tr", { hasText: "陈小雅" }),
  ).toBeVisible();
  await adminPage.getByRole("button", { name: "通过" }).click();
  await adminPage
    .getByRole("dialog")
    .getByRole("button", { name: /确认通过/ })
    .click();
  await expect(
    adminPage.locator("tbody tr", { hasText: "陈小雅" }),
  ).toBeHidden();

  await adminPage.goto("/community");
  await expect(
    adminPage.getByText("糯米今天吃得很开心，感谢上门喂养！"),
  ).toBeVisible();
  await adminPage.getByRole("button", { name: "通过" }).click();
  await adminPage
    .getByRole("alertdialog")
    .getByRole("button", { name: /确认通过/ })
    .click();
  await expect(
    adminPage.getByText("糯米今天吃得很开心，感谢上门喂养！"),
  ).toBeHidden();

  await adminPage.goto("/refunds");
  await expect(
    adminPage.locator("tbody tr", { hasText: "行程取消需要原路退款" }),
  ).toBeVisible();
  await adminPage.getByRole("button", { name: "通过退款" }).click();
  await adminPage
    .getByRole("alertdialog")
    .getByRole("button", { name: /确认通过/ })
    .click();
  await expect(
    adminPage.locator("tbody tr", { hasText: "行程取消需要原路退款" }),
  ).toBeHidden();

  await adminPage.goto("/disputes");
  await expect(
    adminPage.locator("tbody tr", { hasText: "服务时长不足" }),
  ).toBeVisible();
  await adminPage.getByRole("button", { name: "裁决" }).click();
  const disputeDialog = adminPage.getByRole("dialog");
  await disputeDialog.getByRole("textbox").fill("核实履约完整，裁决放款");
  await disputeDialog.getByRole("button", { name: /确认裁决/ }).click();
  await expect(
    adminPage.locator("tbody tr", { hasText: "服务时长不足" }),
  ).toBeHidden();

  await adminPage.goto("/settlements");
  await expect(adminPage.getByText("周同学").first()).toBeVisible();

  await adminPage.goto("/withdrawals");
  await expect(
    adminPage.locator("tbody tr", { hasText: "申请提现至微信零钱" }),
  ).toBeVisible();
  await adminPage.getByRole("button", { name: "通过打款" }).click();
  await adminPage
    .getByRole("dialog")
    .getByRole("button", { name: /确认发起转账/ })
    .click();
  await expect(
    adminPage.locator("tbody tr", { hasText: "申请提现至微信零钱" }),
  ).toBeHidden();

  await adminPage.goto("/fee-rules");
  await adminPage.getByRole("button", { name: "初始化默认费率配置" }).click();
  await expect(adminPage.getByText("上门喂养").first()).toBeVisible();
  await expect(adminPage.getByText("上门遛狗").first()).toBeVisible();

  await adminPage.goto("/users");
  await expect(adminPage.getByText("林宠主")).toBeVisible();
  await expect(adminPage.getByText("周同学")).toBeVisible();

  await adminPage.goto("/user-agreement");
  await expect(
    adminPage.getByRole("heading", { level: 1, name: "用户协议配置" }),
  ).toBeVisible();
  await expect(adminPage.getByText("内置默认模板")).toBeVisible();
  await adminPage.getByLabel("协议版本号").fill("2026-12-28");
  await adminPage.getByRole("button", { name: "保存并发布" }).click();
  await expect(adminPage.getByText("已自定义发布")).toBeVisible();
  await expect(
    adminPage.getByText("版本 2026-12-28", { exact: true }),
  ).toBeVisible();

  await adminPage.goto("/audits");
  await expect(
    adminPage.getByRole("heading", { level: 1, name: "管理操作审计日志" }),
  ).toBeVisible();
  await expect(adminPage.getByText("查看实名证件号").first()).toBeVisible();
  await expect(adminPage.getByText("实名核验通过").first()).toBeVisible();
  await expect(adminPage.getByText("学籍审核通过").first()).toBeVisible();
  await expect(adminPage.getByText("动态审核通过").first()).toBeVisible();
  await expect(adminPage.getByText("退款审核通过").first()).toBeVisible();
  await expect(adminPage.getByText("争议裁决完成").first()).toBeVisible();
  await expect(adminPage.getByText("提现审核打款").first()).toBeVisible();
  await expect(adminPage.getByText("更新用户协议").first()).toBeVisible();
});
