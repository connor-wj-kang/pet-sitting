import { createApiError, isRecord } from "./api.js";

export type AgreementSection = {
  heading: string;
  id: string;
  paragraphs: string[];
  shortLabel: string;
};

export type ParsedAgreementContent = {
  preamble: string[];
  sections: AgreementSection[];
};

export type UserAgreementDocument = {
  content: string;
  contentHash: string;
  docKey: string;
  effectiveDate: string;
  isCustomized: boolean;
  operatorName: string;
  serviceContact: string;
  summary: string;
  title: string;
  updatedAt: null | number;
  updatedBy: string;
  version: string;
};

const CHAPTER_HEADING_PATTERN =
  /^(?:[一二三四五六七八九十百]+、|第[一二三四五六七八九十百0-9]+[章节条篇](?:[\s：:]|$))/;

const readStringField = (
  record: Record<string, unknown>,
  key: string,
): null | string => {
  const value = record[key];

  return typeof value === "string" ? value : null;
};

const buildShortLabel = (heading: string): string => {
  const withoutParens = heading.replace(/[（(][^）)]*[）)]/g, "").trim();

  if (withoutParens.length <= 12) {
    return withoutParens;
  }

  return `${withoutParens.slice(0, 11)}…`;
};

export const parseUserAgreementResponse = (
  value: unknown,
): UserAgreementDocument => {
  if (!isRecord(value)) {
    throw createApiError("用户协议数据格式不正确");
  }

  const title = readStringField(value, "title");
  const version = readStringField(value, "version");
  const effectiveDate = readStringField(value, "effectiveDate");
  const operatorName = readStringField(value, "operatorName");
  const serviceContact = readStringField(value, "serviceContact");
  const summary = readStringField(value, "summary");
  const content = readStringField(value, "content");
  const contentHash = readStringField(value, "contentHash");

  if (
    title === null ||
    version === null ||
    effectiveDate === null ||
    operatorName === null ||
    serviceContact === null ||
    summary === null ||
    content === null ||
    contentHash === null
  ) {
    throw createApiError("用户协议数据字段不完整");
  }

  const docKey = readStringField(value, "docKey") ?? "USER_AGREEMENT";
  const updatedBy = readStringField(value, "updatedBy") ?? "";
  const isCustomized = value.isCustomized === true;
  const updatedAt =
    typeof value.updatedAt === "number" ? value.updatedAt : null;

  return {
    content,
    contentHash,
    docKey,
    effectiveDate,
    isCustomized,
    operatorName,
    serviceContact,
    summary,
    title,
    updatedAt,
    updatedBy,
    version,
  };
};

export const parseAgreementSections = (
  content: string,
): ParsedAgreementContent => {
  const normalized = content.replace(/\r\n?/g, "\n").trim();

  if (!normalized) {
    return {
      preamble: [],
      sections: [],
    };
  }

  const lines = normalized.split("\n");
  const preamble: string[] = [];
  const sections: AgreementSection[] = [];
  let currentSection: AgreementSection | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();

    if (!line) {
      continue;
    }

    if (CHAPTER_HEADING_PATTERN.test(line)) {
      currentSection = {
        heading: line,
        id: `sec-${sections.length}`,
        paragraphs: [],
        shortLabel: buildShortLabel(line),
      };
      sections.push(currentSection);
      continue;
    }

    if (currentSection === null) {
      preamble.push(line);
    } else {
      currentSection.paragraphs.push(line);
    }
  }

  return {
    preamble,
    sections,
  };
};

export const shortContentHash = (hash: string): string => {
  const trimmed = hash.trim();

  if (trimmed.length <= 12) {
    return trimmed;
  }

  return trimmed.slice(0, 12);
};
