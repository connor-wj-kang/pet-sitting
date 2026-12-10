import { createCipheriv, createHmac } from "node:crypto";
import { describe, expect, test } from "vitest";

import {
  createPiiKeySet,
  decryptPii,
  encryptPii,
  lookupPii,
} from "./piiCrypto";

const HEX_KEY =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

describe("lib/piiCrypto node compatibility", () => {
  test("interoperates byte-for-byte with Node/Go AES-256-GCM and HMAC-SHA256", async () => {
    const keySet = await createPiiKeySet(HEX_KEY);
    const keyBytes = Buffer.from(HEX_KEY, "hex");
    const derivedHashKey = createHmac("sha256", keyBytes)
      .update("zoo-go:pii:lookup-key:v1")
      .digest();
    const expectedLookup = createHmac("sha256", derivedHashKey)
      .update(
        Buffer.concat([
          Buffer.from("id_number"),
          Buffer.from([0]),
          Buffer.from("11010519491231002X"),
        ]),
      )
      .digest("hex");

    expect(await lookupPii("id_number", "11010519491231002X", keySet)).toBe(
      expectedLookup,
    );

    const iv = Buffer.from("00112233445566778899aabb", "hex");
    const cipher = createCipheriv("aes-256-gcm", keyBytes, iv);
    cipher.setAAD(Buffer.from("zoo-go:pii:v1:id_number"));
    const encrypted = Buffer.concat([
      cipher.update("11010519491231002X", "utf8"),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();
    const goCompatibleCiphertext = `enc:v1:${Buffer.concat([iv, encrypted, tag]).toString("base64url")}`;

    expect(await decryptPii("id_number", goCompatibleCiphertext, keySet)).toBe(
      "11010519491231002X",
    );

    const roundTrip = await encryptPii(
      "id_number",
      "11010519491231002X",
      keySet,
    );
    expect(await decryptPii("id_number", roundTrip, keySet)).toBe(
      "11010519491231002X",
    );
  });
});
