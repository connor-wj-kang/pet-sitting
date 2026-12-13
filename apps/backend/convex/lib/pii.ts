const CHINA_ID_WEIGHTS = [
  7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2,
] as const;
const CHINA_ID_CHECKS = "10X98765432";
const CHINA_ID_PATTERN = /^\d{17}[\dX]$/;

export const maskChsiCode = (raw: string): string => {
  const trimmed = raw.trim().toUpperCase();
  const len = trimmed.length;

  if (len <= 6) {
    return "*".repeat(len);
  }

  return `${trimmed.slice(0, 2)}${"*".repeat(len - 6)}${trimmed.slice(len - 4)}`;
};

export const maskIdNumber = (raw: string): string => {
  const normalized = raw.trim().toUpperCase();
  const len = normalized.length;

  if (len <= 7) {
    return "*".repeat(len);
  }

  return `${normalized.slice(0, 3)}${"*".repeat(len - 7)}${normalized.slice(len - 4)}`;
};

export const maskPhone = (raw: string): string => {
  const digits = raw.replace(/\D/g, "");
  const len = digits.length;

  if (len < 7) {
    return "*".repeat(len);
  }

  return `${digits.slice(0, 3)}${"*".repeat(len - 7)}${digits.slice(len - 4)}`;
};

export const maskName = (raw: string): string => {
  const chars = [...raw.trim()];

  if (chars.length === 0) {
    return "";
  }

  if (chars.length === 1) {
    return "*";
  }

  const first = chars[0] ?? "*";

  if (chars.length === 2) {
    return `${first}*`;
  }

  const last = chars[chars.length - 1] ?? "*";

  return `${first}${"*".repeat(chars.length - 2)}${last}`;
};

export const maskStudentNo = (raw: string): string => {
  const trimmed = raw.trim();
  const len = trimmed.length;

  if (len <= 4) {
    return "*".repeat(len);
  }

  return `${"*".repeat(len - 4)}${trimmed.slice(len - 4)}`;
};

export const isValidChinaIdNumber = (raw: string): boolean => {
  const normalized = raw.trim().toUpperCase();

  if (!CHINA_ID_PATTERN.test(normalized)) {
    return false;
  }

  let sum = 0;

  for (let index = 0; index < CHINA_ID_WEIGHTS.length; index += 1) {
    const digit = Number(normalized[index]);
    const weight = CHINA_ID_WEIGHTS[index] ?? 0;
    sum += digit * weight;
  }

  return normalized[17] === CHINA_ID_CHECKS[sum % 11];
};
