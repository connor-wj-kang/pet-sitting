import { createAppError } from "../../lib/errors";
import { isValidCoord } from "../../lib/geo";
import { normalizeTrimmed } from "../../lib/text";
import { BEIJING_CITY_NAME, resolveBeijingDistrict } from "./amap";

export type OpenDataPlaceCandidate = {
  adcode: string;
  address: string;
  category: "GROOMING" | "PARK" | "VET";
  city: string;
  district: string;
  dogPolicy?:
    "FORBIDDEN" | "FRIENDLY" | "LEASH_ONLY" | "OUTER_ONLY" | "UNKNOWN";
  latitude: null | number;
  longitude: null | number;
  name: string;
  openDataAuthority: string;
  openDataParkLevel: string;
  openTime: string;
  operatorNote: string;
  phone: string;
  source: "BEIJING_OPEN_DATA";
};

const MAX_IMPORT_ROWS = 500;
const MAX_RAW_CHARS = 512_000;

const NAME_KEYS = [
  "公园名称",
  "名称",
  "场所名称",
  "机构名称",
  "门店名称",
  "点位名称",
  "park_name",
  "parkname",
  "name",
  "title",
] as const;

const DISTRICT_KEYS = [
  "所在区",
  "行政区",
  "区县",
  "所属区",
  "区域",
  "区",
  "district",
  "adname",
] as const;

const ADDRESS_KEYS = [
  "详细地址",
  "地址",
  "坐落",
  "位置",
  "公园地址",
  "address",
  "location",
] as const;

const LEVEL_KEYS = [
  "公园类别",
  "公园类型",
  "公园级别",
  "分类",
  "类别",
  "类型",
  "级别",
  "park_type",
  "parktype",
  "level",
] as const;

const AUTHORITY_KEYS = [
  "主管单位",
  "管理单位",
  "管理机构",
  "权属单位",
  "所属单位",
  "authority",
  "manager",
] as const;

const PHONE_KEYS = [
  "咨询电话",
  "联系电话",
  "服务电话",
  "电话",
  "phone",
  "tel",
] as const;

const OPEN_TIME_KEYS = [
  "开放时间",
  "营业时间",
  "开闭园时间",
  "open_time",
  "opentime",
] as const;

const LNG_KEYS = ["经度", "lng", "lon", "longitude", "x"] as const;
const LAT_KEYS = ["纬度", "lat", "latitude", "y"] as const;
const POLICY_KEYS = ["遛狗政策", "宠物政策", "入园政策", "dogPolicy"] as const;
const NOTE_KEYS = ["备注", "说明", "提示", "note", "operatorNote"] as const;
const CATEGORY_KEYS = ["点位分类", "业务分类", "category"] as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const normalizeHeaderKey = (raw: string): string =>
  raw
    .replace(/^\uFEFF/, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "");

const extractField = (
  normalizedRow: Map<string, string>,
  candidates: readonly string[],
): string => {
  for (const key of candidates) {
    const value = normalizedRow.get(normalizeHeaderKey(key));

    if (value !== undefined && value.length > 0) {
      return value;
    }
  }

  return "";
};

const parseCsvRows = (rawCsv: string): Record<string, string>[] => {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = "";
  let inQuotes = false;

  for (let i = 0; i < rawCsv.length; i += 1) {
    const ch = rawCsv[i];

    if (inQuotes) {
      if (ch === '"') {
        if (rawCsv[i + 1] === '"') {
          currentCell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        currentCell += ch;
      }

      continue;
    }

    if (ch === '"') {
      inQuotes = true;
      continue;
    }

    if (ch === ",") {
      currentRow.push(currentCell);
      currentCell = "";
      continue;
    }

    if (ch === "\r") {
      if (rawCsv[i + 1] === "\n") {
        i += 1;
      }

      currentRow.push(currentCell);
      rows.push(currentRow);
      currentRow = [];
      currentCell = "";
      continue;
    }

    if (ch === "\n") {
      currentRow.push(currentCell);
      rows.push(currentRow);
      currentRow = [];
      currentCell = "";
      continue;
    }

    currentCell += ch;
  }

  if (currentCell.length > 0 || currentRow.length > 0) {
    currentRow.push(currentCell);
    rows.push(currentRow);
  }

  const nonEmptyRows = rows.filter((cells) =>
    cells.some((cell) => cell.trim().length > 0),
  );
  const [headerRow, ...dataRows] = nonEmptyRows;

  if (headerRow === undefined || dataRows.length === 0) {
    return [];
  }

  const headers = headerRow.map((cell) => cell.replace(/^\uFEFF/, "").trim());

  return dataRows.map((cells) => {
    const record: Record<string, string> = {};

    for (let col = 0; col < headers.length; col += 1) {
      const header = headers[col];

      if (header !== undefined && header.length > 0) {
        record[header] = (cells[col] ?? "").trim();
      }
    }

    return record;
  });
};

const extractJsonRecords = (parsed: unknown): Record<string, unknown>[] => {
  if (Array.isArray(parsed)) {
    return parsed.filter(isRecord);
  }

  if (!isRecord(parsed)) {
    return [];
  }

  for (const key of ["data", "items", "list", "records", "result", "rows"]) {
    const nested = parsed[key];

    if (Array.isArray(nested)) {
      return nested.filter(isRecord);
    }

    if (isRecord(nested)) {
      for (const innerKey of ["items", "list", "records", "rows"]) {
        const inner = nested[innerKey];

        if (Array.isArray(inner)) {
          return inner.filter(isRecord);
        }
      }
    }
  }

  return [];
};

const parseDogPolicy = (
  raw: string,
):
  | "FORBIDDEN"
  | "FRIENDLY"
  | "LEASH_ONLY"
  | "OUTER_ONLY"
  | "UNKNOWN"
  | undefined => {
  const normalized = normalizeTrimmed(raw).toUpperCase();

  if (normalized.length === 0) {
    return undefined;
  }

  if (
    normalized === "FRIENDLY" ||
    raw.includes("友好") ||
    raw.includes("撒欢")
  ) {
    return "FRIENDLY";
  }

  if (normalized === "LEASH_ONLY" || raw.includes("牵绳")) {
    return "LEASH_ONLY";
  }

  if (
    normalized === "OUTER_ONLY" ||
    raw.includes("外围") ||
    raw.includes("绿道")
  ) {
    return "OUTER_ONLY";
  }

  if (
    normalized === "FORBIDDEN" ||
    raw.includes("禁犬") ||
    raw.includes("禁止") ||
    raw.includes("不让进")
  ) {
    return "FORBIDDEN";
  }

  if (normalized === "UNKNOWN" || raw.includes("待核实")) {
    return "UNKNOWN";
  }

  return undefined;
};

const inferCategory = (
  rawCategory: string,
  name: string,
  parkLevel: string,
  fallback: "GROOMING" | "PARK" | "VET",
): "GROOMING" | "PARK" | "VET" => {
  const upper = rawCategory.trim().toUpperCase();

  if (upper === "PARK" || rawCategory.includes("公园")) {
    return "PARK";
  }

  if (
    upper === "GROOMING" ||
    rawCategory.includes("洗浴") ||
    rawCategory.includes("美容")
  ) {
    return "GROOMING";
  }

  if (
    upper === "VET" ||
    rawCategory.includes("医院") ||
    rawCategory.includes("诊所")
  ) {
    return "VET";
  }

  if (parkLevel.includes("公园") || name.includes("公园")) {
    return "PARK";
  }

  if (name.includes("宠物医院") || name.includes("动物医院")) {
    return "VET";
  }

  if (name.includes("洗浴") || name.includes("美容") || name.includes("洗护")) {
    return "GROOMING";
  }

  return fallback;
};

const parseOptionalCoordPair = (
  rawLat: string,
  rawLng: string,
): { latitude: null | number; longitude: null | number } => {
  if (rawLat.length === 0 || rawLng.length === 0) {
    return { latitude: null, longitude: null };
  }

  const lat = Number(rawLat);
  const lng = Number(rawLng);

  if (!isValidCoord(lat, lng)) {
    return { latitude: null, longitude: null };
  }

  return { latitude: lat, longitude: lng };
};

export const parseBeijingOpenDataPayload = (
  rawText: string,
  defaultCategory: "GROOMING" | "PARK" | "VET" = "PARK",
): OpenDataPlaceCandidate[] => {
  const cleaned = rawText.replace(/^\uFEFF/, "").trim();

  if (cleaned.length === 0) {
    throw createAppError(
      "VALIDATION_ERROR",
      "请上传或粘贴北京市公共数据 CSV / JSON 内容",
    );
  }

  if (cleaned.length > MAX_RAW_CHARS) {
    throw createAppError(
      "VALIDATION_ERROR",
      "单次导入数据体积不能超过 500 KB，请按区或分批导入",
    );
  }

  let rawRecords: Record<string, unknown>[];

  if (cleaned.startsWith("{") || cleaned.startsWith("[")) {
    try {
      const parsed: unknown = JSON.parse(cleaned);
      rawRecords = extractJsonRecords(parsed);
    } catch {
      throw createAppError(
        "VALIDATION_ERROR",
        "JSON 格式解析失败，请检查文件内容",
      );
    }
  } else {
    rawRecords = parseCsvRows(cleaned);
  }

  if (rawRecords.length === 0) {
    throw createAppError(
      "VALIDATION_ERROR",
      "未识别到有效记录，请确认包含表头（如：公园名称、所在区、地址）",
    );
  }

  if (rawRecords.length > MAX_IMPORT_ROWS) {
    throw createAppError(
      "VALIDATION_ERROR",
      `单次最多导入 ${String(MAX_IMPORT_ROWS)} 条记录，当前共 ${String(rawRecords.length)} 条，请分批导入`,
    );
  }

  const candidates: OpenDataPlaceCandidate[] = [];

  for (const row of rawRecords) {
    const normalizedRow = new Map<string, string>();

    for (const [key, value] of Object.entries(row)) {
      const strValue =
        typeof value === "string"
          ? value.trim()
          : typeof value === "number" && Number.isFinite(value)
            ? String(value)
            : "";

      if (strValue.length > 0) {
        normalizedRow.set(normalizeHeaderKey(key), strValue);
      }
    }

    const name = extractField(normalizedRow, NAME_KEYS);

    if (name.length === 0) {
      continue;
    }

    const rawDistrict = extractField(normalizedRow, DISTRICT_KEYS);
    const address = extractField(normalizedRow, ADDRESS_KEYS);
    const resolvedDistrict =
      resolveBeijingDistrict(rawDistrict) ?? resolveBeijingDistrict(address);
    const openDataParkLevel = extractField(normalizedRow, LEVEL_KEYS);
    const openDataAuthority = extractField(normalizedRow, AUTHORITY_KEYS);
    const phone = extractField(normalizedRow, PHONE_KEYS);
    const openTime = extractField(normalizedRow, OPEN_TIME_KEYS);
    const operatorNote = extractField(normalizedRow, NOTE_KEYS);
    const rawCategory = extractField(normalizedRow, CATEGORY_KEYS);
    const dogPolicy = parseDogPolicy(extractField(normalizedRow, POLICY_KEYS));
    const coords = parseOptionalCoordPair(
      extractField(normalizedRow, LAT_KEYS),
      extractField(normalizedRow, LNG_KEYS),
    );

    candidates.push({
      adcode: resolvedDistrict?.adcode ?? "110000",
      address,
      category: inferCategory(
        rawCategory,
        name,
        openDataParkLevel,
        defaultCategory,
      ),
      city: BEIJING_CITY_NAME,
      district: resolvedDistrict?.name ?? (rawDistrict || "北京市"),
      ...(dogPolicy !== undefined ? { dogPolicy } : {}),
      latitude: coords.latitude,
      longitude: coords.longitude,
      name,
      openDataAuthority,
      openDataParkLevel,
      openTime,
      operatorNote,
      phone,
      source: "BEIJING_OPEN_DATA",
    });
  }

  if (candidates.length === 0) {
    throw createAppError(
      "VALIDATION_ERROR",
      "未找到包含有效名称字段的记录（支持列名：公园名称 / 名称 / name）",
    );
  }

  return candidates;
};
