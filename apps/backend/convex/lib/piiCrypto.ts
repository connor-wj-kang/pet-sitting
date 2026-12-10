import { env } from "../_generated/server";
import { createAppError } from "./errors";
import { bytesToBase64Url, bytesToHex } from "./session";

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
const TEXT_ENCODER = new TextEncoder();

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
    const binary = atob(padded);
    const bytes = new Uint8Array(new ArrayBuffer(binary.length));

    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }

    return bytes;
  } catch {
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

const encodeUtf8 = (value: string): Uint8Array<ArrayBuffer> => {
  const encoded = TEXT_ENCODER.encode(value);
  const copy = new Uint8Array(new ArrayBuffer(encoded.byteLength));

  copy.set(encoded);

  return copy;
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

const deriveDefaultLookupKeyBytes = async (
  encKeyBytes: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> => {
  const deriveKey = await crypto.subtle.importKey(
    "raw",
    encKeyBytes,
    { hash: "SHA-256", name: "HMAC" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    deriveKey,
    encodeUtf8(DERIVED_LOOKUP_INFO),
  );

  return new Uint8Array(signature);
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
      : await deriveDefaultLookupKeyBytes(encKeyBytes);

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
    return null;
  }

  return await createPiiKeySet(encryptionKey, env.PII_HASH_KEY);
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
  } catch {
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
