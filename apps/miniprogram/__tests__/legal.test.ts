import {
  formatAgreementUpdatedDate,
  normalizeAgreementViewerRole,
  parseAgreementSections,
  parseUserAgreementResponse,
  shortContentHash,
} from "@miniprogram-legacy/utils/legal";
import { describe, expect, test } from "vitest";

describe("miniprogram/utils/legal", () => {
  test("parses valid user agreement API responses with defaults for optional fields", () => {
    const parsed = parseUserAgreementResponse({
      content: "一、总则\n第一段说明",
      contentHash: "0123456789abcdef0123456789abcdef",
      effectiveDate: "2026-12-12",
      operatorName: "喂宠到家团队",
      serviceContact: "09:00-21:00 在线客服",
      summary: "重要提示内容",
      title: "喂宠到家用户服务协议",
      version: "2026-12-12",
    });

    expect(parsed).toEqual({
      content: "一、总则\n第一段说明",
      contentHash: "0123456789abcdef0123456789abcdef",
      docKey: "USER_AGREEMENT",
      effectiveDate: "2026-12-12",
      isCustomized: false,
      operatorName: "喂宠到家团队",
      serviceContact: "09:00-21:00 在线客服",
      summary: "重要提示内容",
      title: "喂宠到家用户服务协议",
      updatedAt: null,
      updatedBy: "",
      version: "2026-12-12",
    });

    const customized = parseUserAgreementResponse({
      ...parsed,
      docKey: "USER_AGREEMENT",
      isCustomized: true,
      updatedAt: 1_765_500_000_000,
      updatedBy: "admin@homepet",
    });

    expect(customized.isCustomized).toBe(true);
    expect(customized.updatedAt).toBe(1_765_500_000_000);
    expect(customized.updatedBy).toBe("admin@homepet");
  });

  test("rejects malformed user agreement payloads", () => {
    expect(() => parseUserAgreementResponse(null)).toThrow(
      "用户协议数据格式不正确",
    );
    expect(() => parseUserAgreementResponse([])).toThrow(
      "用户协议数据格式不正确",
    );
    expect(() =>
      parseUserAgreementResponse({
        title: "缺少其他字段",
      }),
    ).toThrow("用户协议数据字段不完整");
  });

  test("splits agreement text into preamble and navigable chapter sections", () => {
    const parsed = parseAgreementSections(
      [
        "欢迎使用喂宠到家。",
        "",
        "一、定义与适用范围",
        "1.1 本平台提供上门宠物照护撮合服务。",
        "1.2 用户须年满 18 周岁。",
        "",
        "二、宠主权利与义务（健康告知、居家安全与摄像头披露）",
        "2.1 宠主应如实披露宠物健康与摄像头信息。",
        "",
        "第三章 非常长的章节标题内容超过十二个字符会被自动省略展示",
        "3.1 争议解决条款。",
      ].join("\r\n"),
    );

    expect(parsed.preamble).toEqual(["欢迎使用喂宠到家。"]);
    expect(parsed.sections).toHaveLength(3);
    expect(parsed.sections[0]).toEqual({
      heading: "一、定义与适用范围",
      id: "sec-0",
      paragraphs: [
        "1.1 本平台提供上门宠物照护撮合服务。",
        "1.2 用户须年满 18 周岁。",
      ],
      shortLabel: "一、定义与适用范围",
    });
    expect(parsed.sections[1]?.shortLabel).toBe("二、宠主权利与义务");
    expect(parsed.sections[2]?.shortLabel).toBe("第三章 非常长的章节标…");
  });

  test("handles empty content and shortens content hashes safely", () => {
    expect(parseAgreementSections("   \n\r\n  ")).toEqual({
      preamble: [],
      sections: [],
    });
    expect(shortContentHash("abcdef0123456789")).toBe("abcdef012345");
    expect(shortContentHash("  short123  ")).toBe("short123");
  });

  test("normalizes viewer roles including student alias and formats updated dates in Asia/Shanghai", () => {
    expect(normalizeAgreementViewerRole("sitter")).toBe("sitter");
    expect(normalizeAgreementViewerRole(" SITTER ")).toBe("sitter");
    expect(normalizeAgreementViewerRole("student")).toBe("sitter");
    expect(normalizeAgreementViewerRole("Student")).toBe("sitter");
    expect(normalizeAgreementViewerRole("owner")).toBe("owner");
    expect(normalizeAgreementViewerRole("")).toBe("owner");
    expect(normalizeAgreementViewerRole()).toBe("owner");

    expect(formatAgreementUpdatedDate(null)).toBe("");
    expect(formatAgreementUpdatedDate(Number.NaN)).toBe("");
    expect(formatAgreementUpdatedDate(Date.UTC(2026, 11, 18, 16, 30, 0))).toBe(
      "2026-12-19",
    );
    expect(formatAgreementUpdatedDate(Date.UTC(2026, 11, 18, 15, 59, 0))).toBe(
      "2026-12-18",
    );
  });
});
