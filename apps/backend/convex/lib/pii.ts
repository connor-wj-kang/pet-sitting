const CHINA_ID_WEIGHTS = [
  7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2,
] as const;
const CHINA_ID_CHECKS = "10X98765432";
const CHINA_ID_PATTERN = /^\d{17}[\dX]$/;

const maskMiddle = (value: string, head: number, tail: number): string => {
  const len = value.length;

  if (len <= head + tail) {
    return "*".repeat(len);
  }

  return `${value.slice(0, head)}${"*".repeat(len - head - tail)}${value.slice(len - tail)}`;
};

export const maskChsiCode = (raw: string): string => {
  return maskMiddle(raw.trim().toUpperCase(), 2, 4);
};

export const maskIdNumber = (raw: string): string => {
  return maskMiddle(raw.trim().toUpperCase(), 3, 4);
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
  return maskMiddle(raw.trim(), 0, 4);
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
