export type ReportCheckOption = {
  label: string;
  selected: boolean;
};

export type ReportFieldErrors = {
  checkError: boolean;
  noteError: string;
  ownerLabelError: string;
  petNameError: string;
};

export type ReportPetType = "CAT" | "DOG" | "OTHER";

export type ReportReadiness = {
  barStatus: "error" | "muted" | "ready";
  barStatusText: string;
  barSummary: string;
  checkedCount: number;
  noteCount: number;
  noteNearLimit: boolean;
  petSectionMeta: string;
  photoRemaining: number;
  submitButtonText: string;
};

type ReportReadinessInput = {
  checkOptions: readonly ReportCheckOption[];
  errors: ReportFieldErrors;
  note: string;
  petName: string;
  photoCount: number;
  submitting: boolean;
  uploading: boolean;
};

type ReportValidationInput = {
  checkOptions: readonly ReportCheckOption[];
  note: string;
  ownerLabel: string;
  petName: string;
};

type ReportValidationResult = {
  errors: ReportFieldErrors;
  firstErrorMessage: string;
  firstErrorSectionId: string;
  hasError: boolean;
};

const CHECK_REQUIRED_ERROR = "请至少勾选一项已完成的上门照护项";
const DEFAULT_CHECKED = new Set([
  "关门反锁确认",
  "已换鲜水",
  "已添粮喂食",
  "已清理猫砂",
]);
const DOOR_PASSWORD_ERROR =
  "出于入户安全规范，请勿在报告中记录门锁密码，仅记录交接与照护状态";
const DOOR_PASSWORD_PATTERN =
  /(?:门锁|密码锁|开锁|门禁|入户|大门)\s*(?:密码)?\s*[:：是为]?\s*\d{4,12}/;
const DURATION_OPTIONS = [20, 30, 45, 60];
const MAX_PET_NAME_CHARS = 24;
const MAX_REPORT_PHOTOS = 4;
const NOTE_WARN_THRESHOLD = 280;
const PET_NAME_ERROR = "请填写 1–24 字的毛孩子名字";

const charCount = (value: string): number => Array.from(value).length;

const buildCurrentTimeLabel = (now: Date = new Date()): string => {
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");

  return `${hh}:${mm} 上门打卡`;
};

const buildDefaultCheckOptions = (
  presets: readonly string[],
): ReportCheckOption[] =>
  presets.map((label) => ({
    label,
    selected: DEFAULT_CHECKED.has(label),
  }));

const validatePetName = (rawName: string): string => {
  const trimmed = rawName.trim();
  const length = charCount(trimmed);

  if (length === 0 || length > MAX_PET_NAME_CHARS) {
    return PET_NAME_ERROR;
  }

  return "";
};

const validateDoorPasswordSafe = (value: string): string =>
  DOOR_PASSWORD_PATTERN.test(value) ? DOOR_PASSWORD_ERROR : "";

const validateReportForm = (
  input: ReportValidationInput,
): ReportValidationResult => {
  const petNameError = validatePetName(input.petName);
  const ownerLabelError = validateDoorPasswordSafe(input.ownerLabel);
  const checkedCount = input.checkOptions.filter(
    (item) => item.selected,
  ).length;
  const checkError = checkedCount === 0;
  const noteError = validateDoorPasswordSafe(input.note);

  let firstErrorMessage = "";
  let firstErrorSectionId = "";

  if (petNameError) {
    firstErrorMessage = petNameError;
    firstErrorSectionId = "rc-sec-pet";
  } else if (ownerLabelError) {
    firstErrorMessage = ownerLabelError;
    firstErrorSectionId = "rc-sec-pet";
  } else if (checkError) {
    firstErrorMessage = CHECK_REQUIRED_ERROR;
    firstErrorSectionId = "rc-sec-check";
  } else if (noteError) {
    firstErrorMessage = noteError;
    firstErrorSectionId = "rc-sec-diary";
  }

  return {
    errors: {
      checkError,
      noteError,
      ownerLabelError,
      petNameError,
    },
    firstErrorMessage,
    firstErrorSectionId,
    hasError: Boolean(firstErrorMessage),
  };
};

const buildReportReadiness = (input: ReportReadinessInput): ReportReadiness => {
  const checkedCount = input.checkOptions.filter(
    (item) => item.selected,
  ).length;
  const noteCount = charCount(input.note);
  const noteNearLimit = noteCount >= NOTE_WARN_THRESHOLD;
  const photoRemaining = Math.max(0, MAX_REPORT_PHOTOS - input.photoCount);
  const trimmedPetName = input.petName.trim();
  const errorCount =
    (input.errors.petNameError ? 1 : 0) +
    (input.errors.ownerLabelError ? 1 : 0) +
    (input.errors.checkError ? 1 : 0) +
    (input.errors.noteError ? 1 : 0);

  let petSectionMeta = "仅名字必填";

  if (input.errors.petNameError) {
    petSectionMeta = "请填写名字";
  } else if (trimmedPetName) {
    petSectionMeta = "基础信息";
  }

  let barStatus: "error" | "muted" | "ready" = "ready";
  let barStatusText = "已就绪";
  let barSummary = `${trimmedPetName} · ${String(checkedCount)} 项打卡 · ${String(input.photoCount)} 张实拍`;

  if (errorCount > 0) {
    barStatus = "error";
    barStatusText = "待修正";
    barSummary = `请先修正上方 ${String(errorCount)} 处标红提示`;
  } else if (input.uploading) {
    barStatus = "muted";
    barStatusText = "上传中";
    barSummary = `${trimmedPetName || "报告"} · 正在上传实拍照片`;
  } else if (input.submitting) {
    barStatus = "muted";
    barStatusText = "生成中";
    barSummary = `${trimmedPetName || "报告"} · 正在生成精装报告卡`;
  } else if (!trimmedPetName) {
    barStatus = "muted";
    barStatusText = "待完善";
    barSummary = `还差填写毛孩子名字 · 已打卡 ${String(checkedCount)} 项`;
  } else if (checkedCount === 0) {
    barStatus = "muted";
    barStatusText = "待完善";
    barSummary = `${trimmedPetName} · 请至少勾选 1 项照护打卡`;
  }

  let submitButtonText = "生成精装上门报告卡";

  if (input.uploading) {
    submitButtonText = "照片上传中…";
  } else if (input.submitting) {
    submitButtonText = "正在生成报告卡…";
  }

  return {
    barStatus,
    barStatusText,
    barSummary,
    checkedCount,
    noteCount,
    noteNearLimit,
    petSectionMeta,
    photoRemaining,
    submitButtonText,
  };
};

export {
  buildCurrentTimeLabel,
  buildDefaultCheckOptions,
  buildReportReadiness,
  DURATION_OPTIONS,
  MAX_REPORT_PHOTOS,
  validateDoorPasswordSafe,
  validatePetName,
  validateReportForm,
};
