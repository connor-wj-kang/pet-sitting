export type AllowedUploadMimeType =
  "image/gif" | "image/jpeg" | "image/png" | "image/webp";

export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
export const STORAGE_REF_PREFIX = "storage:";

export const detectImageMimeType = (
  bytes: Uint8Array,
): AllowedUploadMimeType | null => {
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return "image/jpeg";
  }

  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }

  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return "image/gif";
  }

  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }

  return null;
};

export const extensionForMimeType = (
  mimeType: AllowedUploadMimeType,
): string => {
  switch (mimeType) {
    case "image/gif": {
      return ".gif";
    }
    case "image/jpeg": {
      return ".jpg";
    }
    case "image/png": {
      return ".png";
    }
    case "image/webp": {
      return ".webp";
    }
  }
};

export const parseStorageRef = (raw: string): null | string => {
  const trimmed = raw.trim();

  if (!trimmed.startsWith(STORAGE_REF_PREFIX)) {
    return null;
  }

  const candidate = trimmed.slice(STORAGE_REF_PREFIX.length).trim();

  return candidate.length > 0 ? candidate : null;
};
