export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const BASE64URL_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const TEXT_ENCODER = new TextEncoder();

export const encodeUtf8 = (value: string): Uint8Array<ArrayBuffer> => {
  const encoded = TEXT_ENCODER.encode(value);
  const copy = new Uint8Array(new ArrayBuffer(encoded.byteLength));

  copy.set(encoded);

  return copy;
};

export const bytesToHex = (bytes: Uint8Array): string => {
  let out = "";

  for (const byte of bytes) {
    out += byte.toString(16).padStart(2, "0");
  }

  return out;
};

export const bytesToBase64Url = (bytes: Uint8Array): string => {
  let out = "";

  for (let index = 0; index < bytes.length; index += 3) {
    const b0 = bytes[index] ?? 0;
    const hasB1 = index + 1 < bytes.length;
    const hasB2 = index + 2 < bytes.length;
    const b1 = hasB1 ? (bytes[index + 1] ?? 0) : 0;
    const b2 = hasB2 ? (bytes[index + 2] ?? 0) : 0;

    const triple = (b0 << 16) | (b1 << 8) | b2;

    out += BASE64URL_ALPHABET[(triple >> 18) & 0x3f] ?? "";
    out += BASE64URL_ALPHABET[(triple >> 12) & 0x3f] ?? "";

    if (hasB1) {
      out += BASE64URL_ALPHABET[(triple >> 6) & 0x3f] ?? "";
    }

    if (hasB2) {
      out += BASE64URL_ALPHABET[triple & 0x3f] ?? "";
    }
  }

  return out;
};

export const sha256Hex = async (input: string): Promise<string> => {
  const digest = await crypto.subtle.digest("SHA-256", encodeUtf8(input));

  return bytesToHex(new Uint8Array(digest));
};

export const generateSessionToken = (): string => {
  const bytes = new Uint8Array(32);

  crypto.getRandomValues(bytes);

  return bytesToBase64Url(bytes);
};

export const hashSessionToken = async (token: string): Promise<string> => {
  return await sha256Hex(token);
};
