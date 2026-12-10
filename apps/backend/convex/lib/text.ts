export const charLength = (value: string): number => [...value].length;

export const truncateChars = (value: string, maxChars: number): string => {
  const chars = [...value];

  if (chars.length <= maxChars) {
    return value;
  }

  return chars.slice(0, maxChars).join("");
};

export const normalizeTrimmed = (value: string | undefined): string => {
  return (value ?? "").trim();
};
