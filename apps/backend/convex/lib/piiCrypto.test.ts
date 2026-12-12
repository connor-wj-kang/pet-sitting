import { describe, expect, test } from "vitest";

import {
  createPiiKeySet,
  decryptPii,
  encryptPii,
  getConfiguredPiiKeySet,
  isEncryptedPii,
  lookupPii,
  parsePiiKey,
} from "./piiCrypto";
import {
  bytesToBase64Url,
  bytesToHex,
  encodeUtf8,
  generateSessionToken,
  hashSessionToken,
  SESSION_TTL_MS,
  sha256Hex,
} from "./session";

const HEX_KEY_A =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const HEX_KEY_B =
  "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";

describe("lib/session and lib/piiCrypto", () => {
  test("generates base64url session tokens and deterministic SHA-256 hashes", async () => {
    expect(SESSION_TTL_MS).toBe(30 * 24 * 60 * 60 * 1000);

    const tokenA = generateSessionToken();
    const tokenB = generateSessionToken();

    expect(tokenA).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(tokenA).not.toBe(tokenB);

    const hashA = await hashSessionToken(tokenA);
    expect(hashA).toBe(await sha256Hex(tokenA));
    expect(hashA).toMatch(/^[0-9a-f]{64}$/);
    expect(bytesToBase64Url(new Uint8Array([0xfb, 0xff]))).toBe("-_8");
    expect(bytesToBase64Url(new Uint8Array([0xfb]))).toBe("-w");
    expect(bytesToHex(new Uint8Array([0, 15, 255]))).toBe("000fff");
    expect([...encodeUtf8("猫")]).toEqual([0xe7, 0x8c, 0xab]);
  });

  test("parses hex, standard base64, base64url, and raw 32-byte keys", () => {
    const fromHex = parsePiiKey(HEX_KEY_A);
    expect(fromHex).toHaveLength(32);

    const b64Url = bytesToBase64Url(fromHex);
    expect(parsePiiKey(b64Url)).toEqual(fromHex);

    const b64Std = btoa(String.fromCharCode(...fromHex));
    expect(parsePiiKey(b64Std)).toEqual(fromHex);

    const raw32 = "abcdefghijklmnopqrstuvwxyz012345";
    expect(parsePiiKey(raw32)).toHaveLength(32);

    expect(() => parsePiiKey("")).toThrow();
    expect(() => parsePiiKey("too-short")).toThrow();
    expect(() => parsePiiKey("a".repeat(33))).toThrow();
  });

  test("encrypts, decrypts, and computes deterministic lookup hashes with scope AAD", async () => {
    const keySet = await createPiiKeySet(HEX_KEY_A);
    const keySetSeparateHash = await createPiiKeySet(HEX_KEY_A, HEX_KEY_B);

    expect(await encryptPii("id_number", "", keySet)).toBe("");
    expect(await decryptPii("id_number", "", keySet)).toBe("");
    expect(await decryptPii("id_number", "legacy-plain", null)).toBe(
      "legacy-plain",
    );

    const cipher = await encryptPii("id_number", "11010519491231002X", keySet);

    expect(isEncryptedPii(cipher)).toBe(true);
    expect(isEncryptedPii("11010519491231002X")).toBe(false);
    expect(await decryptPii("id_number", cipher, keySet)).toBe(
      "11010519491231002X",
    );

    await expect(decryptPii("wrong_scope", cipher, keySet)).rejects.toThrow();
    await expect(decryptPii("id_number", cipher, null)).rejects.toThrow();
    await expect(
      decryptPii("id_number", "enc:v1:short", keySet),
    ).rejects.toThrow();
    await expect(
      decryptPii("id_number", "enc:v1:!!!bad!!!", keySet),
    ).rejects.toThrow();
    await expect(decryptPii("id_number", "enc:v1:a", keySet)).rejects.toThrow();

    const digest1 = await lookupPii("id_number", "11010519491231002X", keySet);
    const digest2 = await lookupPii("id_number", "11010519491231002X", keySet);
    const digestOtherScope = await lookupPii(
      "chsi_code",
      "11010519491231002X",
      keySet,
    );
    const digestOtherKey = await lookupPii(
      "id_number",
      "11010519491231002X",
      keySetSeparateHash,
    );

    expect(digest1).toMatch(/^[0-9a-f]{64}$/);
    expect(digest1).toBe(digest2);
    expect(digest1).not.toBe(digestOtherScope);
    expect(digest1).not.toBe(digestOtherKey);
  });

  test("returns null when PII_ENCRYPTION_KEY env var is unset", async () => {
    expect(await getConfiguredPiiKeySet()).toBeNull();
  });
});
