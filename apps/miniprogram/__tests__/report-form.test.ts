import {
  buildCurrentTimeLabel,
  buildDefaultCheckOptions,
  buildReportReadiness,
  DURATION_OPTIONS,
  MAX_REPORT_PHOTOS,
  validateDoorPasswordSafe,
  validatePetName,
  validateReportForm,
} from "@miniprogram-legacy/utils/report-form.js";
import { VISIT_CHECK_ITEM_PRESETS } from "@miniprogram/utils/sitter-posters.js";
import { describe, expect, it } from "vitest";

const EMPTY_ERRORS = {
  checkError: false,
  noteError: "",
  ownerLabelError: "",
  petNameError: "",
};

describe("miniprogram utils/report-form.ts", () => {
  it("builds default checklist selections, duration constants, and time labels", () => {
    expect(DURATION_OPTIONS).toEqual([20, 30, 45, 60]);
    expect(MAX_REPORT_PHOTOS).toBe(4);

    const options = buildDefaultCheckOptions(VISIT_CHECK_ITEM_PRESETS);
    expect(options).toHaveLength(VISIT_CHECK_ITEM_PRESETS.length);
    expect(
      options.filter((item) => item.selected).map((item) => item.label),
    ).toEqual(["已添粮喂食", "已换鲜水", "已清理猫砂", "关门反锁确认"]);

    expect(buildCurrentTimeLabel(new Date(2030, 5, 15, 9, 5))).toBe(
      "09:05 上门打卡",
    );
    expect(buildCurrentTimeLabel()).toMatch(/^\d{2}:\d{2} 上门打卡$/);
  });

  it("validates pet names and blocks door passwords in ownerLabel and note", () => {
    expect(validatePetName("   ")).toBe("请填写 1–24 字的毛孩子名字");
    expect(validatePetName("糯米")).toBe("");
    expect(validatePetName("猫".repeat(24))).toBe("");
    expect(validatePetName("猫".repeat(25))).toBe("请填写 1–24 字的毛孩子名字");

    expect(validateDoorPasswordSafe("林女士（3号楼邻居）")).toBe("");
    expect(validateDoorPasswordSafe("大门密码 123456 已确认反锁")).toBe(
      "出于入户安全规范，请勿在报告中记录门锁密码，仅记录交接与照护状态",
    );
    expect(validateDoorPasswordSafe("门锁:889900")).toBe(
      "出于入户安全规范，请勿在报告中记录门锁密码，仅记录交接与照护状态",
    );
  });

  it("validates full report form and identifies the first invalid section anchor", () => {
    const defaultOptions = buildDefaultCheckOptions(VISIT_CHECK_ITEM_PRESETS);
    const uncheckedOptions = defaultOptions.map((item) => ({
      ...item,
      selected: false,
    }));

    expect(
      validateReportForm({
        checkOptions: defaultOptions,
        note: "糯米胃口很好，已确认反锁。",
        ownerLabel: "林女士",
        petName: "糯米",
      }),
    ).toEqual({
      errors: EMPTY_ERRORS,
      firstErrorMessage: "",
      firstErrorSectionId: "",
      hasError: false,
    });

    const missingName = validateReportForm({
      checkOptions: uncheckedOptions,
      note: "大门密码 123456",
      ownerLabel: "密码锁 654321",
      petName: " ",
    });
    expect(missingName.hasError).toBe(true);
    expect(missingName.firstErrorSectionId).toBe("rc-sec-pet");
    expect(missingName.firstErrorMessage).toBe("请填写 1–24 字的毛孩子名字");
    expect(missingName.errors.checkError).toBe(true);
    expect(missingName.errors.ownerLabelError).toContain("门锁密码");
    expect(missingName.errors.noteError).toContain("门锁密码");

    const ownerPasswordError = validateReportForm({
      checkOptions: defaultOptions,
      note: "",
      ownerLabel: "入户密码: 1234",
      petName: "糯米",
    });
    expect(ownerPasswordError.firstErrorSectionId).toBe("rc-sec-pet");
    expect(ownerPasswordError.firstErrorMessage).toContain("门锁密码");

    const missingChecklist = validateReportForm({
      checkOptions: uncheckedOptions,
      note: "",
      ownerLabel: "",
      petName: "糯米",
    });
    expect(missingChecklist.firstErrorSectionId).toBe("rc-sec-check");
    expect(missingChecklist.firstErrorMessage).toBe(
      "请至少勾选一项已完成的上门照护项",
    );

    const notePasswordError = validateReportForm({
      checkOptions: defaultOptions,
      note: "门禁 998877",
      ownerLabel: "",
      petName: "糯米",
    });
    expect(notePasswordError.firstErrorSectionId).toBe("rc-sec-diary");
    expect(notePasswordError.firstErrorMessage).toContain("门锁密码");
  });

  it("computes truthful readiness summaries across empty, ready, error, uploading, and submitting states", () => {
    const defaultOptions = buildDefaultCheckOptions(VISIT_CHECK_ITEM_PRESETS);
    const uncheckedOptions = defaultOptions.map((item) => ({
      ...item,
      selected: false,
    }));

    expect(
      buildReportReadiness({
        checkOptions: defaultOptions,
        errors: EMPTY_ERRORS,
        note: "",
        petName: "",
        photoCount: 0,
        submitting: false,
        uploading: false,
      }),
    ).toEqual({
      barStatus: "muted",
      barStatusText: "待完善",
      barSummary: "还差填写毛孩子名字 · 已打卡 4 项",
      checkedCount: 4,
      noteCount: 0,
      noteNearLimit: false,
      petSectionMeta: "仅名字必填",
      photoRemaining: 4,
      submitButtonText: "生成精装上门报告卡",
    });

    expect(
      buildReportReadiness({
        checkOptions: uncheckedOptions,
        errors: EMPTY_ERRORS,
        note: "a".repeat(280),
        petName: "糯米",
        photoCount: 4,
        submitting: false,
        uploading: false,
      }),
    ).toMatchObject({
      barStatus: "muted",
      barStatusText: "待完善",
      barSummary: "糯米 · 请至少勾选 1 项照护打卡",
      checkedCount: 0,
      noteCount: 280,
      noteNearLimit: true,
      petSectionMeta: "基础信息",
      photoRemaining: 0,
    });

    expect(
      buildReportReadiness({
        checkOptions: defaultOptions,
        errors: EMPTY_ERRORS,
        note: "胃口超好",
        petName: "糯米",
        photoCount: 2,
        submitting: false,
        uploading: false,
      }),
    ).toEqual({
      barStatus: "ready",
      barStatusText: "已就绪",
      barSummary: "糯米 · 4 项打卡 · 2 张实拍",
      checkedCount: 4,
      noteCount: 4,
      noteNearLimit: false,
      petSectionMeta: "基础信息",
      photoRemaining: 2,
      submitButtonText: "生成精装上门报告卡",
    });

    expect(
      buildReportReadiness({
        checkOptions: defaultOptions,
        errors: {
          checkError: true,
          noteError: "门锁密码提示",
          ownerLabelError: "",
          petNameError: "请填写 1–24 字的毛孩子名字",
        },
        note: "",
        petName: "",
        photoCount: 1,
        submitting: false,
        uploading: false,
      }),
    ).toMatchObject({
      barStatus: "error",
      barStatusText: "待修正",
      barSummary: "请先修正上方 3 处标红提示",
      petSectionMeta: "请填写名字",
    });

    expect(
      buildReportReadiness({
        checkOptions: defaultOptions,
        errors: EMPTY_ERRORS,
        note: "",
        petName: "",
        photoCount: 2,
        submitting: false,
        uploading: true,
      }),
    ).toMatchObject({
      barStatus: "muted",
      barStatusText: "上传中",
      barSummary: "报告 · 正在上传实拍照片",
      submitButtonText: "照片上传中…",
    });

    expect(
      buildReportReadiness({
        checkOptions: defaultOptions,
        errors: EMPTY_ERRORS,
        note: "",
        petName: "糯米",
        photoCount: 2,
        submitting: true,
        uploading: false,
      }),
    ).toMatchObject({
      barStatus: "muted",
      barStatusText: "生成中",
      barSummary: "糯米 · 正在生成精装报告卡",
      submitButtonText: "正在生成报告卡…",
    });
  });
});
