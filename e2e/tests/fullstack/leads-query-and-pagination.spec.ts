import { expect, test } from "./fixtures";

test("filters, searches CJK and phones, and creates leads against real Convex streams and aggregates", async ({
  adminPage,
  seedLead,
}) => {
  await seedLead({
    community: "海淀区朗润园",
    name: "张女士",
    note: "元旦出行三天，需要上门喂猫",
    phone: "13800138001",
    role: "owner",
    source: "website",
    status: "NEW",
  });
  await seedLead({
    community: "朝阳区望京",
    name: "陈同学",
    note: "周末可接单",
    phone: "13900138002",
    role: "student",
    source: "website",
    status: "NEW",
  });
  await seedLead({
    adminNote: "已添加微信并发送核验指引",
    community: "西城区金融街",
    name: "王先生",
    note: "春节喂猫预约",
    phone: "13700138003",
    role: "owner",
    source: "website",
    status: "CONTACTED",
  });
  await seedLead({
    adminNote: "已完成试点开通",
    community: "海淀区中关村",
    name: "林同学",
    note: "熟悉猫狗喂养",
    phone: "13600138004",
    role: "student",
    source: "referral",
    status: "CLOSED",
  });

  await adminPage.goto("/leads");
  await expect(adminPage.getByRole("tab", { name: "全部 (4)" })).toBeVisible();
  await expect(
    adminPage.getByRole("tab", { name: "待跟进 (2)" }),
  ).toBeVisible();
  await expect(
    adminPage.getByRole("tab", { name: "已联系 (1)" }),
  ).toBeVisible();
  await expect(
    adminPage.getByRole("tab", { name: "已关闭 (1)" }),
  ).toBeVisible();

  await adminPage.getByRole("tab", { name: /待跟进/ }).click();
  await expect(adminPage.locator("tr", { hasText: "张女士" })).toBeVisible();
  await expect(adminPage.locator("tr", { hasText: "陈同学" })).toBeVisible();
  await expect(adminPage.locator("tr", { hasText: "王先生" })).toBeHidden();

  await adminPage.getByRole("textbox", { name: "搜索线索" }).fill("朗润园");
  await expect(adminPage.locator("tr", { hasText: "张女士" })).toBeVisible();
  await expect(adminPage.locator("tr", { hasText: "陈同学" })).toBeHidden();

  await adminPage.getByRole("button", { name: "重置" }).click();
  await expect(adminPage.locator("tr", { hasText: "王先生" })).toBeVisible();

  await adminPage.getByRole("textbox", { name: "搜索线索" }).fill("8003");
  await expect(adminPage.locator("tr", { hasText: "王先生" })).toBeVisible();
  await expect(adminPage.locator("tr", { hasText: "张女士" })).toBeHidden();

  await adminPage
    .getByRole("textbox", { name: "搜索线索" })
    .fill("138-0013-8001");
  await expect(adminPage.locator("tr", { hasText: "张女士" })).toBeVisible();
  await expect(adminPage.locator("tr", { hasText: "王先生" })).toBeHidden();

  await adminPage.getByRole("button", { name: "重置" }).click();

  await adminPage.getByLabel("按身份筛选").click();
  await adminPage.getByRole("option", { name: "宠护师" }).click();
  await expect(adminPage.locator("tr", { hasText: "陈同学" })).toBeVisible();
  await expect(adminPage.locator("tr", { hasText: "林同学" })).toBeVisible();
  await expect(adminPage.locator("tr", { hasText: "张女士" })).toBeHidden();

  await adminPage.getByRole("button", { name: "重置" }).click();

  await adminPage.getByRole("button", { name: "新建线索" }).click();
  const createDialog = adminPage.getByRole("dialog", {
    name: "新建试点留资线索",
  });
  await createDialog.getByLabel("联系人姓名").fill("赵先生");
  await createDialog.getByLabel("手机号").fill("13512345678");
  await createDialog.getByLabel("小区名称").fill("世纪城");
  await createDialog.getByRole("button", { name: "确认创建" }).click();
  await expect(createDialog).toBeHidden();

  await expect(adminPage.locator("tr", { hasText: "赵先生" })).toBeVisible();
  await expect(adminPage.getByRole("tab", { name: "全部 (5)" })).toBeVisible();

  await adminPage.reload();
  await expect(adminPage.locator("tr", { hasText: "赵先生" })).toBeVisible();
  await expect(adminPage.getByRole("tab", { name: "全部 (5)" })).toBeVisible();
});

test("paginates more than 50 real leads with Convex cursor pagination", async ({
  adminPage,
  seedLead,
}) => {
  for (let index = 1; index <= 55; index += 1) {
    const suffix = String(index).padStart(4, "0");

    await seedLead({
      community: `分页小区 ${suffix}`,
      name: `分页用户${suffix}`,
      phone: `1380010${suffix}`,
      role: index % 2 === 0 ? "student" : "owner",
      source: "website",
    });
  }

  await adminPage.goto("/leads");
  await expect(adminPage.getByRole("tab", { name: "全部 (55)" })).toBeVisible();
  await expect(adminPage.getByText("共显示 50 条线索")).toBeVisible();

  const loadMoreButton = adminPage.getByRole("button", { name: "加载更多" });
  await expect(loadMoreButton).toBeVisible();
  await loadMoreButton.click();

  await expect(adminPage.getByText("共显示 55 条线索")).toBeVisible();
  await expect(loadMoreButton).toBeHidden();
});
