import { expect, test } from "./fixtures";

test("syncs a visitor lead from pet-sitting-web to pet-sitting-admin in real time through create, update, and delete", async ({
  adminPage,
  assertAccessible,
  webPage,
}) => {
  await adminPage.goto("/leads");
  await expect(
    adminPage.getByRole("heading", { level: 1, name: "试点留资" }),
  ).toBeVisible();
  await expect(adminPage.getByText("暂无试点留资")).toBeVisible();
  await expect(adminPage.getByRole("tab", { name: "全部 (0)" })).toBeVisible();

  await webPage.goto("/");
  await expect(
    webPage.getByRole("heading", { level: 1, name: "喂宠到家" }),
  ).toBeVisible();

  await webPage.getByRole("button", { name: "宠物主人" }).click();
  await webPage.getByLabel("姓名").fill("张女士");
  await webPage.getByLabel("手机号").fill("138-0013-8001");
  await webPage.getByLabel("小区名称").fill("海淀区朗润园");
  await webPage.getByLabel("备注（可选）").fill("周末两天需要上门喂猫");
  await webPage.getByRole("button", { name: "申请试点开通" }).click();

  await expect(
    webPage.getByRole("heading", { name: "提交成功" }),
  ).toBeVisible();
  await expect(
    webPage.getByText("已收到申请，运营将尽快与您联系"),
  ).toBeVisible();

  const leadRow = adminPage.locator("tr", { hasText: "张女士" });
  await expect(leadRow).toBeVisible();
  await expect(leadRow).toContainText("13800138001");
  await expect(leadRow).toContainText("海淀区朗润园");
  await expect(leadRow).toContainText("website");
  await expect(leadRow).toContainText("待跟进");
  await expect(adminPage.getByRole("tab", { name: "全部 (1)" })).toBeVisible();
  await expect(
    adminPage.getByRole("tab", { name: "待跟进 (1)" }),
  ).toBeVisible();

  await assertAccessible(adminPage);

  await adminPage.goto("/");
  await expect(
    adminPage.getByRole("heading", { level: 1, name: "运营概览" }),
  ).toBeVisible();
  await expect(adminPage.getByText("张女士")).toBeVisible();
  await expect(adminPage.getByText("宠物主人 1 · 宠护师 0")).toBeVisible();

  await adminPage.goto("/leads");
  await expect(leadRow).toBeVisible();
  await leadRow.getByRole("button", { name: "跟进" }).click();

  const detailSheet = adminPage.getByRole("dialog", {
    name: "张女士 的留资详情",
  });
  await expect(detailSheet).toBeVisible();
  await detailSheet.getByLabel("跟进状态").click();
  await adminPage.getByRole("option", { name: "已联系" }).click();
  await detailSheet.getByLabel("运营跟进备注").fill("已完成电话回访并拉群");
  await detailSheet.getByRole("button", { name: "保存跟进" }).click();
  await expect(detailSheet).toBeHidden();

  await expect(leadRow).toContainText("已联系");
  await expect(leadRow).toContainText("已完成电话回访并拉群");
  await expect(
    adminPage.getByRole("tab", { name: "待跟进 (0)" }),
  ).toBeVisible();
  await expect(
    adminPage.getByRole("tab", { name: "已联系 (1)" }),
  ).toBeVisible();

  await adminPage.reload();
  await expect(leadRow).toContainText("已完成电话回访并拉群");
  await expect(
    adminPage.getByRole("tab", { name: "已联系 (1)" }),
  ).toBeVisible();

  await leadRow.getByRole("button", { name: "跟进" }).click();
  await expect(detailSheet).toBeVisible();
  await expect(detailSheet.getByText("首次联系时间")).toBeVisible();
  await detailSheet.getByRole("button", { name: "删除线索" }).click();

  const confirmDialog = adminPage.getByRole("alertdialog");
  await expect(confirmDialog).toBeVisible();
  await confirmDialog.getByRole("button", { name: "确认删除" }).click();

  await expect(adminPage.getByText("暂无试点留资")).toBeVisible();
  await expect(adminPage.getByRole("tab", { name: "全部 (0)" })).toBeVisible();

  await adminPage.reload();
  await expect(adminPage.getByText("暂无试点留资")).toBeVisible();
});

test("submits a student sitter lead from pet-sitting-web and reflects student metrics in pet-sitting-admin", async ({
  adminPage,
  assertAccessible,
  webPage,
}) => {
  await webPage.goto("/");
  await assertAccessible(webPage);

  await webPage.getByRole("button", { name: "宠护师（需实名）" }).click();
  await webPage.getByLabel("姓名").fill("林同学");
  await webPage.getByLabel("手机号").fill("13900139001");
  await webPage.getByLabel("常驻城市 / 区域").fill("北京海淀");
  await webPage.getByLabel("备注（可选）").fill("周末有空，熟悉猫咪喂养");
  await webPage.getByRole("button", { name: "申请成为宠护师" }).click();

  await expect(
    webPage.getByRole("heading", { name: "提交成功" }),
  ).toBeVisible();

  await adminPage.goto("/leads");
  const leadRow = adminPage.locator("tr", { hasText: "林同学" });
  await expect(leadRow).toBeVisible();
  await expect(leadRow).toContainText("宠护师");
  await expect(leadRow).toContainText("13900139001");
  await expect(leadRow).toContainText("北京海淀");
  await expect(adminPage.getByText("宠物主人 0 · 宠护师 1")).toBeVisible();
});
