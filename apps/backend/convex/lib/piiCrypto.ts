import { decodeBase64 as decodeBase64Raw } from "hono/utils/encode";

import { env } from "../_generated/server";
import { bytesToHex, encodeUtf8, hmacSha256Bytes, sha256Hex } from "./crypto";
import { createAppError } from "./errors";
import { bytesToBase64Url } from "./session";

export type PiiKeySet = {
  aesKey: CryptoKey;
  hmacKey: CryptoKey;
};

const AAD_PREFIX = "zoo-go:pii:v1:";
const AES_GCM_NONCE_BYTES = 12;
const AES_GCM_TAG_BYTES = 16;
const BASE64_PATTERN = /^[A-Za-z0-9+/_-]+={0,2}$/;
const DERIVED_LOOKUP_INFO = "zoo-go:pii:lookup-key:v1";
const ENCRYPTED_PREFIX = "enc:v1:";
const HEX_64_PATTERN = /^[0-9a-fA-F]{64}$/;
const KEY_BYTES_LENGTH = 32;
const TEXT_DECODER = new TextDecoder();

let cachedKeySet: null | {
  cacheKey: string;
  keySet: PiiKeySet;
} = null;

const isTestModeEnabled = (): boolean => {
  return (env.IS_TEST ?? "").trim().toLowerCase() === "true";
};

const decodeBase64 = (raw: string): null | Uint8Array<ArrayBuffer> => {
  if (raw.length === 0 || !BASE64_PATTERN.test(raw)) {
    return null;
  }

  const normalized = raw.replaceAll("-", "+").replaceAll("_", "/");
  const mod = normalized.length % 4;

  if (mod === 1) {
    return null;
  }

  const padded = mod === 0 ? normalized : normalized + "=".repeat(4 - mod);

  try {
    return decodeBase64Raw(padded);
  } catch (error: unknown) {
    console.error("Failed to decode base64 PII payload:", error);

    return null;
  }
};

const decodeHex64 = (raw: string): Uint8Array<ArrayBuffer> => {
  const bytes = new Uint8Array(new ArrayBuffer(KEY_BYTES_LENGTH));

  for (let index = 0; index < KEY_BYTES_LENGTH; index += 1) {
    bytes[index] = Number.parseInt(raw.slice(index * 2, index * 2 + 2), 16);
  }

  return bytes;
};

export const isEncryptedPii = (value: string): boolean => {
  return value.startsWith(ENCRYPTED_PREFIX);
};

export const parsePiiKey = (raw: string): Uint8Array<ArrayBuffer> => {
  const trimmed = raw.trim();

  if (trimmed.length === 0) {
    throw createAppError("INTERNAL_ERROR", "PII 加密密钥不能为空");
  }

  if (HEX_64_PATTERN.test(trimmed)) {
    return decodeHex64(trimmed);
  }

  const base64Bytes = decodeBase64(trimmed);

  if (base64Bytes !== null && base64Bytes.byteLength === KEY_BYTES_LENGTH) {
    return base64Bytes;
  }

  const rawUtf8 = encodeUtf8(trimmed);

  if (rawUtf8.byteLength === KEY_BYTES_LENGTH) {
    return rawUtf8;
  }

  throw createAppError(
    "INTERNAL_ERROR",
    "PII 密钥长度无效，需要 32 字节或 64 位十六进制 / Base64 编码",
  );
};

export const createPiiKeySet = async (
  encryptionKey: string,
  lookupKey?: string,
): Promise<PiiKeySet> => {
  const encKeyBytes = parsePiiKey(encryptionKey);
  const trimmedLookup = (lookupKey ?? "").trim();
  const hashKeyBytes =
    trimmedLookup.length > 0
      ? parsePiiKey(trimmedLookup)
      : await hmacSha256Bytes(encKeyBytes, DERIVED_LOOKUP_INFO);

  const [aesKey, hmacKey] = await Promise.all([
    crypto.subtle.importKey("raw", encKeyBytes, { name: "AES-GCM" }, false, [
      "decrypt",
      "encrypt",
    ]),
    crypto.subtle.importKey(
      "raw",
      hashKeyBytes,
      { hash: "SHA-256", name: "HMAC" },
      false,
      ["sign"],
    ),
  ]);

  return { aesKey, hmacKey };
};

export const getConfiguredPiiKeySet = async (): Promise<null | PiiKeySet> => {
  const encryptionKey = (env.PII_ENCRYPTION_KEY ?? "").trim();

  if (encryptionKey.length === 0) {
    cachedKeySet = null;

    return null;
  }

  const lookupKey = (env.PII_HASH_KEY ?? "").trim();
  const cacheKey = `${encryptionKey}\0${lookupKey}`;

  if (cachedKeySet?.cacheKey === cacheKey) {
    return cachedKeySet.keySet;
  }

  cachedKeySet = null;

  try {
    const keySet = await createPiiKeySet(encryptionKey, lookupKey);

    cachedKeySet = { cacheKey, keySet };

    return keySet;
  } catch (error: unknown) {
    console.error("Failed to initialize PII key set:", error);

    throw error;
  }
};

export const requireConfiguredPiiKeySet =
  async (): Promise<null | PiiKeySet> => {
    const keySet = await getConfiguredPiiKeySet();

    if (keySet !== null) {
      return keySet;
    }

    if (isTestModeEnabled()) {
      return null;
    }

    throw createAppError("INTERNAL_ERROR", "PII 加密密钥未配置");
  };

export const encryptPii = async (
  scope: string,
  plaintext: string,
  keySet: PiiKeySet,
): Promise<string> => {
  if (plaintext.length === 0) {
    return "";
  }

  const nonce = new Uint8Array(new ArrayBuffer(AES_GCM_NONCE_BYTES));

  crypto.getRandomValues(nonce);

  const sealedBuffer = await crypto.subtle.encrypt(
    {
      additionalData: encodeUtf8(`${AAD_PREFIX}${scope}`),
      iv: nonce,
      name: "AES-GCM",
    },
    keySet.aesKey,
    encodeUtf8(plaintext),
  );
  const sealedBytes = new Uint8Array(sealedBuffer);
  const payload = new Uint8Array(
    new ArrayBuffer(nonce.byteLength + sealedBytes.byteLength),
  );

  payload.set(nonce, 0);
  payload.set(sealedBytes, nonce.byteLength);

  return `${ENCRYPTED_PREFIX}${bytesToBase64Url(payload)}`;
};

export const encryptPiiValue = async (
  scope: string,
  value: string,
  keySet: null | PiiKeySet,
): Promise<string> => {
  if (value.length === 0) {
    return "";
  }

  if (keySet !== null) {
    return await encryptPii(scope, value, keySet);
  }

  if (isTestModeEnabled()) {
    return value;
  }

  throw createAppError("INTERNAL_ERROR", "PII 加密密钥未配置");
};

export const decryptPii = async (
  scope: string,
  value: string,
  keySet: null | PiiKeySet,
): Promise<string> => {
  if (value.length === 0 || !isEncryptedPii(value)) {
    return value;
  }

  if (keySet === null) {
    throw createAppError("INTERNAL_ERROR", "PII 解密密钥未配置");
  }

  const payload = decodeBase64(value.slice(ENCRYPTED_PREFIX.length));

  if (
    payload === null ||
    payload.byteLength < AES_GCM_NONCE_BYTES + AES_GCM_TAG_BYTES
  ) {
    throw createAppError("INTERNAL_ERROR", "PII 密文格式无效");
  }

  const nonce = payload.slice(0, AES_GCM_NONCE_BYTES);
  const ciphertext = payload.slice(AES_GCM_NONCE_BYTES);

  try {
    const decryptedBuffer = await crypto.subtle.decrypt(
      {
        additionalData: encodeUtf8(`${AAD_PREFIX}${scope}`),
        iv: nonce,
        name: "AES-GCM",
      },
      keySet.aesKey,
      ciphertext,
    );

    return TEXT_DECODER.decode(decryptedBuffer);
  } catch (error: unknown) {
    console.error("Failed to decrypt PII payload:", error);

    throw createAppError("INTERNAL_ERROR", "PII 解密失败");
  }
};

export const lookupPii = async (
  scope: string,
  normalized: string,
  keySet: PiiKeySet,
): Promise<string> => {
  const scopeBytes = encodeUtf8(scope);
  const valueBytes = encodeUtf8(normalized);
  const message = new Uint8Array(
    new ArrayBuffer(scopeBytes.byteLength + 1 + valueBytes.byteLength),
  );

  message.set(scopeBytes, 0);
  message[scopeBytes.byteLength] = 0;
  message.set(valueBytes, scopeBytes.byteLength + 1);

  const signature = await crypto.subtle.sign("HMAC", keySet.hmacKey, message);

  return bytesToHex(new Uint8Array(signature));
};

export const computePiiLookupHash = async (
  scope: string,
  normalized: string,
  keySet: null | PiiKeySet,
): Promise<string> => {
  if (keySet !== null) {
    return await lookupPii(scope, normalized, keySet);
  }

  if (isTestModeEnabled()) {
    return await sha256Hex(`${scope}\0${normalized}`);
  }

  throw createAppError("INTERNAL_ERROR", "PII 加密密钥未配置");
};
