import { encodeBase64Url } from "hono/utils/encode";

import { sha256Hex } from "./crypto";

export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export const bytesToBase64Url = (bytes: Uint8Array): string => {
  return encodeBase64Url(bytes.slice().buffer).replace(/=+$/, "");
};

export const generateSessionToken = (): string => {
  const bytes = new Uint8Array(32);

  crypto.getRandomValues(bytes);

  return bytesToBase64Url(bytes);
};

export const hashSessionToken = async (token: string): Promise<string> => {
  return await sha256Hex(token);
};
