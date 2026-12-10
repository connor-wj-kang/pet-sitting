import { describe, expect, test } from "vitest";

import {
  detectImageMimeType,
  extensionForMimeType,
  MAX_UPLOAD_BYTES,
  parseStorageRef,
  STORAGE_REF_PREFIX,
} from "./media";

describe("lib/media", () => {
  test("detects supported image magic bytes and rejects unknown bytes", () => {
    expect(MAX_UPLOAD_BYTES).toBe(8 * 1024 * 1024);
    expect(STORAGE_REF_PREFIX).toBe("storage:");

    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
    const png = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    const gif87 = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x37, 0x61]);
    const gif89 = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
    const webp = new Uint8Array([
      0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
    ]);
    const text = new Uint8Array([0x48, 0x65, 0x6c, 0x6c, 0x6f]);

    expect(detectImageMimeType(jpeg)).toBe("image/jpeg");
    expect(detectImageMimeType(png)).toBe("image/png");
    expect(detectImageMimeType(gif87)).toBe("image/gif");
    expect(detectImageMimeType(gif89)).toBe("image/gif");
    expect(detectImageMimeType(webp)).toBe("image/webp");
    expect(detectImageMimeType(text)).toBeNull();
    expect(detectImageMimeType(new Uint8Array())).toBeNull();

    expect(extensionForMimeType("image/jpeg")).toBe(".jpg");
    expect(extensionForMimeType("image/png")).toBe(".png");
    expect(extensionForMimeType("image/gif")).toBe(".gif");
    expect(extensionForMimeType("image/webp")).toBe(".webp");
  });

  test("parses storage references", () => {
    expect(parseStorageRef("storage:abc123")).toBe("abc123");
    expect(parseStorageRef("  storage: xyz  ")).toBe("xyz");
    expect(parseStorageRef("storage:")).toBeNull();
    expect(parseStorageRef("https://example.com/a.png")).toBeNull();
  });
});
