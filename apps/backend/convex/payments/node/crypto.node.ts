import type { KeyObject } from "node:crypto";

import {
  constants,
  createDecipheriv,
  createPrivateKey,
  createPublicKey,
  publicEncrypt,
  sign,
  verify,
  X509Certificate,
} from "node:crypto";

import { getShanghaiDateParts } from "../../lib/time";

const GCM_AUTH_TAG_LENGTH = 16;
const GCM_NONCE_LENGTH = 12;

const normalizePem = (raw: string): string => {
  return raw.replaceAll("\\n", "\n").trim();
};

export const parseWeChatPayPrivateKey = (pem: string): KeyObject => {
  const normalized = normalizePem(pem);

  if (normalized.length === 0) {
    throw new Error("merchant private key PEM is empty");
  }

  const key = createPrivateKey(normalized);

  if (key.asymmetricKeyType !== "rsa") {
    throw new Error("merchant private key is not RSA");
  }

  return key;
};

export const parseWeChatPayPublicKey = (pem: string): KeyObject => {
  const normalized = normalizePem(pem);

  if (normalized.length === 0) {
    throw new Error("platform public key PEM is empty");
  }

  const key = normalized.includes("BEGIN CERTIFICATE")
    ? new X509Certificate(normalized).publicKey
    : createPublicKey(normalized);

  if (key.asymmetricKeyType !== "rsa") {
    throw new Error("platform public key is not RSA");
  }

  return key;
};

export const formatShanghaiRfc3339 = (ms: number): string => {
  const parts = getShanghaiDateParts(ms);
  const pad2 = (value: number): string => String(value).padStart(2, "0");

  return `${String(parts.year)}-${pad2(parts.month)}-${pad2(parts.day)}T${pad2(parts.hour)}:${pad2(parts.minute)}:${pad2(parts.second)}+08:00`;
};

export const parseWeChatTime = (value: string | undefined): null | number => {
  const trimmed = (value ?? "").trim();

  if (trimmed.length === 0) {
    return null;
  }

  const parsed = Date.parse(trimmed);

  return Number.isFinite(parsed) ? parsed : null;
};

export const signRsaSha256 = (
  privateKey: KeyObject,
  message: string,
): string => {
  return sign("sha256", Buffer.from(message, "utf8"), {
    key: privateKey,
    padding: constants.RSA_PKCS1_PADDING,
  }).toString("base64");
};

export const verifyRsaSha256 = (
  publicKey: KeyObject,
  message: string,
  signatureBase64: string,
): boolean => {
  const trimmed = signatureBase64.trim();

  if (trimmed.length === 0) {
    return false;
  }

  const signatureBytes = Buffer.from(trimmed, "base64");

  if (signatureBytes.length === 0) {
    return false;
  }

  return verify(
    "sha256",
    Buffer.from(message, "utf8"),
    {
      key: publicKey,
      padding: constants.RSA_PKCS1_PADDING,
    },
    signatureBytes,
  );
};

export const encryptWeChatSensitiveField = (
  publicKey: KeyObject,
  plaintext: string,
): string => {
  return publicEncrypt(
    {
      key: publicKey,
      oaepHash: "sha1",
      padding: constants.RSA_PKCS1_OAEP_PADDING,
    },
    Buffer.from(plaintext, "utf8"),
  ).toString("base64");
};

export const decryptWeChatResource = (
  apiV3Key: Buffer,
  nonce: string,
  ciphertext: string,
  associatedData: string,
): string => {
  const nonceBytes = Buffer.from(nonce, "utf8");

  if (nonceBytes.length !== GCM_NONCE_LENGTH) {
    throw new Error("invalid notification nonce");
  }

  const rawCiphertext = Buffer.from(ciphertext, "base64");

  if (rawCiphertext.length < GCM_AUTH_TAG_LENGTH) {
    throw new Error("invalid notification ciphertext");
  }

  const encrypted = rawCiphertext.subarray(
    0,
    rawCiphertext.length - GCM_AUTH_TAG_LENGTH,
  );
  const authTag = rawCiphertext.subarray(
    rawCiphertext.length - GCM_AUTH_TAG_LENGTH,
  );
  const decipher = createDecipheriv("aes-256-gcm", apiV3Key, nonceBytes);

  decipher.setAAD(Buffer.from(associatedData, "utf8"));
  decipher.setAuthTag(authTag);

  const plaintext = Buffer.concat([
    decipher.update(encrypted),
    decipher.final(),
  ]);

  return plaintext.toString("utf8");
};
