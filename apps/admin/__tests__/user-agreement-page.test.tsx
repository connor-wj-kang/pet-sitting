import { api } from "@pet-sitting/backend/api-spec";
import { screen, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";

import UserAgreementPageClient from "@/components/legal/user-agreement-page-client";
import { createDefaultMockConvexClient } from "@/lib/convex-mock-fixtures";
import {
  countAgreementChars,
  isValidEffectiveDate,
  parseAgreementSections,
} from "@/lib/user-agreement";
import { renderWithProviders } from "@/test-utils/render";

const LONG_VALID_CONTENT = `欢迎阅读修订后的喂宠到家用户服务协议。

一、定义与适用范围
1.1 本平台为社区上门宠物照护信息撮合与交易保障平台，用户须年满 18 周岁并完成实名核验。
1.2 服务范围严格限定于非医疗类上门喂养、换水、清洁与合规陪伴照护。

二、取消退款与争议冻结
2.1 付款前可随时自由取消；已付款服务开始前可发起审核原路退款。
2.2 服务开始后如遇异常可发起争议，系统自动冻结结算由客服依证据调解处理。`;

describe("lib/user-agreement", () => {
  test("validates effective date format and calendar validity", () => {
    expect(isValidEffectiveDate("2026-12-12")).toBe(true);
    expect(isValidEffectiveDate("2024-02-29")).toBe(true);
    expect(isValidEffectiveDate("2026-02-29")).toBe(false);
    expect(isValidEffectiveDate("2026-13-01")).toBe(false);
    expect(isValidEffectiveDate("2026/12/12")).toBe(false);
    expect(countAgreementChars("喂宠到家")).toBe(4);
  });

  test("parses preamble and chapter sections for preview", () => {
    const parsed = parseAgreementSections(
      [
        "导言段落",
        "",
        "一、总则（平台定位）",
        "第一段正文",
        "",
        "第二章 这是一个非常长的章节标题用于验证自动截断逻辑",
        "第二段正文",
      ].join("\r\n"),
    );

    expect(parsed.preamble).toEqual(["导言段落"]);
    expect(parsed.sections).toHaveLength(2);
    expect(parsed.sections[0]?.shortLabel).toBe("一、总则");
    expect(parsed.sections[1]?.shortLabel).toBe("第二章 这是一个非常长…");
    expect(parseAgreementSections("   ")).toEqual({
      preamble: [],
      sections: [],
    });
  });
});

describe("UserAgreementPageClient", () => {
  test("renders default template, validates edits, previews chapters, saves custom version, and resets to default", async () => {
    const convexClient = createDefaultMockConvexClient();
    const { user } = renderWithProviders(<UserAgreementPageClient />, {
      convexClient,
    });

    expect(
      screen.getByRole("heading", { level: 1, name: "用户协议配置" }),
    ).toBeVisible();
    expect(screen.getByText("内置默认模板")).toBeVisible();
    expect(screen.getByRole("button", { name: "恢复默认模板" })).toBeDisabled();

    const titleInput = screen.getByLabelText("协议标题");
    const versionInput = screen.getByLabelText("协议版本号");
    const dateInput = screen.getByLabelText("生效日期（YYYY-MM-DD）");
    const operatorInput = screen.getByLabelText("运营主体名称");
    const contactInput = screen.getByLabelText("客服与投诉联系方式");
    const contentInput = screen.getByLabelText("协议正文");

    await user.clear(dateInput);
    await user.click(dateInput);
    await user.paste("2026-02-30");
    await user.click(screen.getByRole("button", { name: "保存并发布" }));
    expect(
      screen.getByText("生效日期格式不正确，请使用 YYYY-MM-DD 格式"),
    ).toBeVisible();

    await user.click(screen.getByRole("button", { name: "还原未保存修改" }));
    expect(dateInput).toHaveValue("2026-12-19");

    await user.clear(titleInput);
    await user.click(titleInput);
    await user.paste("喂宠到家用户服务协议（2026 修订版）");
    await user.clear(versionInput);
    await user.click(versionInput);
    await user.paste("2026-12-20");
    await user.clear(dateInput);
    await user.click(dateInput);
    await user.paste("2026-12-20");
    await user.clear(operatorInput);
    await user.click(operatorInput);
    await user.paste("北京喂宠科技有限公司");
    await user.clear(contactInput);
    await user.click(contactInput);
    await user.paste("400-800-9999（09:00–21:00）");
    await user.clear(contentInput);
    await user.click(contentInput);
    await user.paste(LONG_VALID_CONTENT);

    await user.click(screen.getByRole("tab", { name: "小程序端预览" }));
    expect(
      screen.getByRole("heading", {
        level: 2,
        name: "喂宠到家用户服务协议（2026 修订版）",
      }),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", { level: 3, name: "一、定义与适用范围" }),
    ).toBeVisible();

    await user.click(screen.getByRole("tab", { name: "编辑配置" }));
    await user.click(screen.getByRole("button", { name: "保存并发布" }));

    expect(
      convexClient.getMutationCalls(api.legal.admin.saveUserAgreement),
    ).toHaveLength(1);
    expect(await screen.findByText("已自定义发布")).toBeVisible();
    expect(screen.getByText("版本 2026-12-20")).toBeVisible();

    const resetButton = screen.getByRole("button", { name: "恢复默认模板" });
    expect(resetButton).toBeEnabled();
    await user.click(resetButton);

    const alertDialog = await screen.findByRole("alertdialog");
    await user.click(
      within(alertDialog).getByRole("button", { name: "确认恢复默认" }),
    );

    expect(
      convexClient.getMutationCalls(api.legal.admin.resetUserAgreement),
    ).toHaveLength(1);
    expect(await screen.findByText("内置默认模板")).toBeVisible();
  });
});
