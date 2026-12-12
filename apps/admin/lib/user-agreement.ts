type AgreementSection = {
  heading: string;
  id: string;
  paragraphs: string[];
  shortLabel: string;
};

type ParsedAgreementContent = {
  preamble: string[];
  sections: AgreementSection[];
};

const CHAPTER_HEADING_PATTERN =
  /^(?:[一二三四五六七八九十百]+、|第[一二三四五六七八九十百0-9]+[章节条篇](?:[\s：:]|$))/;
const EFFECTIVE_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export const USER_AGREEMENT_LIMITS = {
  maxContactChars: 200,
  maxContentChars: 50_000,
  maxOperatorChars: 100,
  maxSummaryChars: 1000,
  maxTitleChars: 80,
  maxVersionChars: 40,
  minContactChars: 2,
  minContentChars: 100,
  minOperatorChars: 2,
  minSummaryChars: 10,
  minTitleChars: 2,
  minVersionChars: 1,
} as const;

export const countAgreementChars = (value: string): number => {
  return [...value].length;
};

export const isValidEffectiveDate = (value: string): boolean => {
  const match = EFFECTIVE_DATE_PATTERN.exec(value.trim());

  if (!match) {
    return false;
  }

  const year = Number.parseInt(match[1] ?? "", 10);
  const month = Number.parseInt(match[2] ?? "", 10);
  const day = Number.parseInt(match[3] ?? "", 10);

  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }

  const parsed = new Date(Date.UTC(year, month - 1, day));

  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
};

const buildShortLabel = (heading: string): string => {
  const withoutParens = heading.replace(/[（(][^）)]*[）)]/g, "").trim();

  if (withoutParens.length <= 12) {
    return withoutParens;
  }

  return `${withoutParens.slice(0, 11)}…`;
};

export const parseAgreementSections = (
  content: string,
): ParsedAgreementContent => {
  const normalized = content
    .replaceAll("\r\n", "\n")
    .replaceAll("\r", "\n")
    .trim();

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
        id: `sec-${String(sections.length)}`,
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
