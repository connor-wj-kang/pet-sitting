import { afterEach, describe, expect, test, vi } from "vitest";

import { bytesToHex, encodeUtf8, hmacSha256Bytes, sha256Hex } from "./crypto";
import { parseAppError } from "./errors";
import {
  computePiiLookupHash,
  createPiiKeySet,
  decryptPii,
  encryptPii,
  encryptPiiValue,
  getConfiguredPiiKeySet,
  isEncryptedPii,
  lookupPii,
  parsePiiKey,
  requireConfiguredPiiKeySet,
} from "./piiCrypto";
import {
  bytesToBase64Url,
  generateSessionToken,
  hashSessionToken,
  SESSION_TTL_MS,
} from "./session";

const HEX_KEY_A =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const HEX_KEY_B =
  "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";

describe("lib/session and lib/piiCrypto", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  test("generates base64url session tokens and deterministic SHA-256 / HMAC digests", async () => {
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

    const hmacFromString = await hmacSha256Bytes(encodeUtf8("key"), "msg");
    const hmacFromBytes = await hmacSha256Bytes(
      encodeUtf8("key"),
      encodeUtf8("msg"),
    );
    expect(bytesToHex(hmacFromString)).toBe(bytesToHex(hmacFromBytes));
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
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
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
    expect(consoleErrorSpy).toHaveBeenCalled();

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

  test("caches resolved getConfiguredPiiKeySet per env key pair and invalidates on env changes", async () => {
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);

    vi.stubEnv("PII_ENCRYPTION_KEY", "");
    expect(await getConfiguredPiiKeySet()).toBeNull();

    vi.stubEnv("PII_ENCRYPTION_KEY", HEX_KEY_A);
    vi.stubEnv("PII_HASH_KEY", "");

    const first = await getConfiguredPiiKeySet();
    const second = await getConfiguredPiiKeySet();

    expect(first).not.toBeNull();
    expect(second).toBe(first);

    vi.stubEnv("PII_HASH_KEY", HEX_KEY_B);
    const rotatedHash = await getConfiguredPiiKeySet();

    expect(rotatedHash).not.toBeNull();
    expect(rotatedHash).not.toBe(first);

    vi.stubEnv("PII_ENCRYPTION_KEY", "invalid-short-key");
    await expect(getConfiguredPiiKeySet()).rejects.toThrow();
    expect(consoleErrorSpy).toHaveBeenCalled();

    vi.stubEnv("PII_ENCRYPTION_KEY", "");
    expect(await getConfiguredPiiKeySet()).toBeNull();
  });

  test("fails closed when PII_ENCRYPTION_KEY is unset outside IS_TEST=true and falls back only in IS_TEST=true", async () => {
    const keySet = await requireConfiguredPiiKeySet();
    expect(keySet).not.toBeNull();

    const encrypted = await encryptPiiValue(
      "id_number",
      "11010519491231002X",
      keySet,
    );
    expect(isEncryptedPii(encrypted)).toBe(true);
    expect(await encryptPiiValue("id_number", "", keySet)).toBe("");

    const keyedHash = await computePiiLookupHash(
      "id_number",
      "11010519491231002X",
      keySet,
    );
    expect(keyedHash).toMatch(/^[0-9a-f]{64}$/);

    vi.stubEnv("PII_ENCRYPTION_KEY", "");
    vi.stubEnv("IS_TEST", "false");

    await expect(requireConfiguredPiiKeySet()).rejects.toSatisfy(
      (error: unknown) => parseAppError(error)?.code === "INTERNAL_ERROR",
    );
    await expect(
      encryptPiiValue("id_number", "11010519491231002X", null),
    ).rejects.toSatisfy(
      (error: unknown) => parseAppError(error)?.code === "INTERNAL_ERROR",
    );
    await expect(
      computePiiLookupHash("id_number", "11010519491231002X", null),
    ).rejects.toSatisfy(
      (error: unknown) => parseAppError(error)?.code === "INTERNAL_ERROR",
    );

    vi.stubEnv("IS_TEST", "true");

    expect(await requireConfiguredPiiKeySet()).toBeNull();
    expect(await encryptPiiValue("id_number", "11010519491231002X", null)).toBe(
      "11010519491231002X",
    );
    expect(
      await computePiiLookupHash("id_number", "11010519491231002X", null),
    ).toBe(await sha256Hex("id_number\u000011010519491231002X"));
  });
});
