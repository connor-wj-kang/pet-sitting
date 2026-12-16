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

export const sha256Hex = async (input: string): Promise<string> => {
  const digest = await crypto.subtle.digest("SHA-256", encodeUtf8(input));

  return bytesToHex(new Uint8Array(digest));
};

export const hmacSha256Bytes = async (
  keyBytes: Uint8Array<ArrayBuffer>,
  message: string | Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> => {
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { hash: "SHA-256", name: "HMAC" },
    false,
    ["sign"],
  );
  const payload = typeof message === "string" ? encodeUtf8(message) : message;
  const signature = await crypto.subtle.sign("HMAC", key, payload);

  return new Uint8Array(signature);
};
