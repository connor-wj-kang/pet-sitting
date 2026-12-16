import { cbc } from "@noble/ciphers/aes.js";
import { encodeBase64 } from "hono/utils/encode";
import { afterEach, describe, expect, test, vi } from "vitest";

import { internal } from "../_generated/api";
import { encodeUtf8 } from "../lib/crypto";
import { createTestConvex, createTestUserSession } from "../test.setup";
import {
  computeWeChatSignature,
  decodeWeChatAesKey,
  decryptWeChatCallbackPayload,
  getWeChatCallbackConfigFromEnv,
  parseCallbackBodyObject,
  timingSafeEqualStrings,
  unpadWeChatPkcs7,
  verifyAndParseWeChatCallback,
  verifyWeChatCallbackUrl,
} from "./actions";

const toBase64 = (bytes: Uint8Array): string => {
  return encodeBase64(bytes.slice().buffer);
};

const TEXT_DECODER = new TextDecoder();
const AES_KEY_RAW = encodeUtf8("12345678901234567890123456789012");
const ENCODING_AES_KEY = toBase64(AES_KEY_RAW).replace(/=+$/, "");

const concatBytes = (...chunks: readonly Uint8Array[]): Uint8Array => {
  const totalLength = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  const combined = new Uint8Array(totalLength);
  let offset = 0;

  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return combined;
};

const encryptPadded = (key: Uint8Array, padded: Uint8Array): string => {
  const ciphertext = cbc(key, key.subarray(0, 16), {
    disablePadding: true,
  }).encrypt(padded);

  return toBase64(ciphertext);
};

const encryptWeChatMessage = (
  key: Uint8Array,
  message: string,
  appId: string,
  blockSize = 16,
): string => {
  const randomPrefix = new Uint8Array(16).fill(0x7f);
  const messageBytes = encodeUtf8(message);
  const lenBytes = new Uint8Array(4);

  new DataView(lenBytes.buffer).setUint32(0, messageBytes.byteLength, false);

  const appIdBytes = encodeUtf8(appId);
  const raw = concatBytes(randomPrefix, lenBytes, messageBytes, appIdBytes);
  const padLen = blockSize - (raw.byteLength % blockSize);
  const padded = concatBytes(raw, new Uint8Array(padLen).fill(padLen));

  return encryptPadded(key, padded);
};

describe("community/actions V8 WeChat callback crypto and XML/JSON helpers", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  test("computes signatures and compares timing-safe strings", async () => {
    const sig = await computeWeChatSignature("tok", "1800000000", "nonce1");

    expect(sig).toMatch(/^[0-9a-f]{40}$/);
    expect(timingSafeEqualStrings(sig, sig)).toBe(true);
    expect(timingSafeEqualStrings(sig, "0".repeat(40))).toBe(false);
    expect(timingSafeEqualStrings(sig, "short")).toBe(false);
    expect(timingSafeEqualStrings("", sig)).toBe(false);
    expect(timingSafeEqualStrings(sig, "")).toBe(false);
  });

  test("decodes AES key, unpads 16-byte and 32-byte PKCS#7, and rejects invalid crypto inputs", () => {
    expect(decodeWeChatAesKey(ENCODING_AES_KEY)).toEqual(AES_KEY_RAW);
    expect(() => decodeWeChatAesKey("   ")).toThrow();
    expect(() => decodeWeChatAesKey("too-short")).toThrow();
    expect(() => decodeWeChatAesKey(`${ENCODING_AES_KEY}=`)).toThrow(
      /43-character/,
    );
    expect(() =>
      decodeWeChatAesKey(`${ENCODING_AES_KEY.slice(0, 42)}!`),
    ).toThrow(/43-character/);
    expect(() =>
      decodeWeChatAesKey(`${ENCODING_AES_KEY.slice(0, 42)}-`),
    ).toThrow(/43-character/);

    const padded16 = concatBytes(
      encodeUtf8("hello"),
      new Uint8Array(11).fill(11),
    );

    expect(TEXT_DECODER.decode(unpadWeChatPkcs7(padded16))).toBe("hello");

    const padded32 = concatBytes(
      encodeUtf8("123456789012"),
      new Uint8Array(20).fill(20),
    );

    expect(TEXT_DECODER.decode(unpadWeChatPkcs7(padded32))).toBe(
      "123456789012",
    );

    expect(() => unpadWeChatPkcs7(new Uint8Array(0))).toThrow();
    expect(() => unpadWeChatPkcs7(new Uint8Array(15).fill(1))).toThrow();
    expect(() => unpadWeChatPkcs7(new Uint8Array(16).fill(0))).toThrow();
    expect(() => unpadWeChatPkcs7(new Uint8Array(16).fill(33))).toThrow();
    expect(() =>
      unpadWeChatPkcs7(
        new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 99, 2]),
      ),
    ).toThrow();

    expect(() => decryptWeChatCallbackPayload(AES_KEY_RAW, "")).toThrow();
    expect(() =>
      decryptWeChatCallbackPayload(AES_KEY_RAW, toBase64(new Uint8Array(10))),
    ).toThrow();

    const shortRaw = new Uint8Array(12).fill(1);
    const shortPad = 16 - (shortRaw.byteLength % 16);
    const shortEnc = encryptPadded(
      AES_KEY_RAW,
      concatBytes(shortRaw, new Uint8Array(shortPad).fill(shortPad)),
    );

    expect(() => decryptWeChatCallbackPayload(AES_KEY_RAW, shortEnc)).toThrow(
      /too short/,
    );

    const badLenRaw = new Uint8Array(24);

    new DataView(badLenRaw.buffer).setUint32(16, 9999, false);
    const badLenPad = 16 - (badLenRaw.byteLength % 16);
    const badLenEnc = encryptPadded(
      AES_KEY_RAW,
      concatBytes(badLenRaw, new Uint8Array(badLenPad).fill(badLenPad)),
    );

    expect(() => decryptWeChatCallbackPayload(AES_KEY_RAW, badLenEnc)).toThrow(
      /message length/,
    );
  });

  test("verifies URL handshake and parses plain/encrypted XML and JSON callbacks", async () => {
    const nowSec = 1_800_000_000;
    const nowMs = nowSec * 1000;
    const config = {
      aesKey: AES_KEY_RAW,
      appId: "wx-test",
      maxAgeMs: 10 * 60 * 1000,
      token: "callback-token",
    };
    const timestamp = String(nowSec);
    const nonce = "nonce-1";
    const sig = await computeWeChatSignature(config.token, timestamp, nonce);

    expect(
      await verifyWeChatCallbackUrl(
        config,
        { echostr: "echo-ok", nonce, signature: sig, timestamp },
        nowMs,
      ),
    ).toBe("echo-ok");

    await expect(
      verifyWeChatCallbackUrl(
        config,
        { nonce, signature: sig, timestamp },
        nowMs,
      ),
    ).rejects.toThrow(/missing/);
    await expect(
      verifyWeChatCallbackUrl(
        config,
        { echostr: "echo", nonce, signature: "bad", timestamp },
        nowMs,
      ),
    ).rejects.toThrow(/signature/);
    await expect(
      verifyWeChatCallbackUrl(
        config,
        { echostr: "echo", nonce, signature: sig, timestamp: "not-a-number" },
        nowMs,
      ),
    ).rejects.toThrow(/timestamp/);
    await expect(
      verifyWeChatCallbackUrl(
        config,
        {
          echostr: "echo",
          nonce,
          signature: sig,
          timestamp: String(nowSec - 700),
        },
        nowMs,
      ),
    ).rejects.toThrow(/window/);

    const plainXml = `<xml>
      <MsgType><![CDATA[event]]></MsgType>
      <Event><![CDATA[wxa_media_check]]></Event>
      <appid><![CDATA[wx-test]]></appid>
      <trace_id><![CDATA[12345678901234567890]]></trace_id>
      <errcode>0</errcode>
      <errmsg><![CDATA[ok]]></errmsg>
      <result><suggest><![CDATA[pass]]></suggest><label>100</label></result>
    </xml>`;

    expect(
      await verifyAndParseWeChatCallback(
        config,
        { nonce, signature: sig, timestamp },
        plainXml,
        nowMs,
      ),
    ).toEqual({
      appId: "wx-test",
      errcode: 0,
      errmsg: "ok",
      event: "wxa_media_check",
      label: 100,
      suggest: "pass",
      traceId: "12345678901234567890",
    });

    const plainJson = JSON.stringify({
      appid: "wx-test",
      errcode: 0,
      errmsg: "ok",
      Event: "wxa_media_check",
      MsgType: "event",
      result: { label: 20001, suggest: "review" },
      trace_id: "trace-json-1",
    });

    expect(
      await verifyAndParseWeChatCallback(
        config,
        { nonce, signature: sig, timestamp },
        plainJson,
        nowMs,
      ),
    ).toMatchObject({
      label: 20001,
      suggest: "review",
      traceId: "trace-json-1",
    });

    const innerXml =
      "<xml><Event><![CDATA[wxa_media_check]]></Event><appid><![CDATA[wx-test]]></appid>" +
      "<trace_id><![CDATA[trace-aes-xml]]></trace_id><errcode>0</errcode>" +
      "<result><suggest><![CDATA[risky]]></suggest><label>20002</label></result></xml>";
    const encryptedXmlPayload = encryptWeChatMessage(
      AES_KEY_RAW,
      innerXml,
      "wx-test",
      32,
    );
    const msgSigXml = await computeWeChatSignature(
      config.token,
      timestamp,
      nonce,
      encryptedXmlPayload,
    );

    expect(
      await verifyAndParseWeChatCallback(
        config,
        {
          encryptType: "aes",
          msgSignature: msgSigXml,
          nonce,
          timestamp,
        },
        `<xml><Encrypt><![CDATA[${encryptedXmlPayload}]]></Encrypt></xml>`,
        nowMs,
      ),
    ).toMatchObject({
      label: 20002,
      suggest: "risky",
      traceId: "trace-aes-xml",
    });

    const innerJson = JSON.stringify({
      appid: "wx-test",
      errcode: 500,
      errmsg: "timeout",
      Event: "wxa_media_check",
      result: { label: 100, suggest: "pass" },
      trace_id: "trace-aes-json",
    });
    const encryptedJsonPayload = encryptWeChatMessage(
      AES_KEY_RAW,
      innerJson,
      "wx-test",
      16,
    );
    const msgSigJson = await computeWeChatSignature(
      config.token,
      timestamp,
      nonce,
      encryptedJsonPayload,
    );

    expect(
      await verifyAndParseWeChatCallback(
        config,
        {
          encryptType: "aes",
          msgSignature: msgSigJson,
          nonce,
          timestamp,
        },
        JSON.stringify({ Encrypt: encryptedJsonPayload }),
        nowMs,
      ),
    ).toMatchObject({
      errcode: 500,
      errmsg: "timeout",
      suggest: "unknown",
      traceId: "trace-aes-json",
    });

    expect(() => parseCallbackBodyObject("   ")).toThrow(/empty/);
    expect(() => parseCallbackBodyObject("[]")).toThrow(/object/);
    expect(() => parseCallbackBodyObject("<xml><broken>")).toThrow(/XML/);

    await expect(
      verifyAndParseWeChatCallback(config, { timestamp }, plainXml, nowMs),
    ).rejects.toThrow(/missing/);
    await expect(
      verifyAndParseWeChatCallback(
        { appId: "wx-test", maxAgeMs: 60_000, token: "callback-token" },
        { encryptType: "aes", msgSignature: msgSigXml, nonce, timestamp },
        `<xml><Encrypt>${encryptedXmlPayload}</Encrypt></xml>`,
        nowMs,
      ),
    ).rejects.toThrow(/EncodingAESKey/);
    await expect(
      verifyAndParseWeChatCallback(
        config,
        { encryptType: "aes", msgSignature: msgSigXml, nonce, timestamp },
        "<xml></xml>",
        nowMs,
      ),
    ).rejects.toThrow(/empty/);
    await expect(
      verifyAndParseWeChatCallback(
        config,
        { encryptType: "aes", msgSignature: "bad", nonce, timestamp },
        `<xml><Encrypt>${encryptedXmlPayload}</Encrypt></xml>`,
        nowMs,
      ),
    ).rejects.toThrow(/msg_signature/);
    await expect(
      verifyAndParseWeChatCallback(
        { ...config, appId: "wx-other" },
        { encryptType: "aes", msgSignature: msgSigXml, nonce, timestamp },
        `<xml><Encrypt>${encryptedXmlPayload}</Encrypt></xml>`,
        nowMs,
      ),
    ).rejects.toThrow(/appid/);
    await expect(
      verifyAndParseWeChatCallback(
        config,
        { nonce, signature: "bad", timestamp },
        plainXml,
        nowMs,
      ),
    ).rejects.toThrow(/signature/);
    await expect(
      verifyAndParseWeChatCallback(
        config,
        { nonce, signature: sig, timestamp },
        JSON.stringify({ MsgType: "text", trace_id: "t1" }),
        nowMs,
      ),
    ).rejects.toThrow(/not an event/);
    await expect(
      verifyAndParseWeChatCallback(
        config,
        { nonce, signature: sig, timestamp },
        JSON.stringify({ Event: "other_event", trace_id: "t1" }),
        nowMs,
      ),
    ).rejects.toThrow(/wxa_media_check/);
    await expect(
      verifyAndParseWeChatCallback(
        config,
        { nonce, signature: sig, timestamp },
        JSON.stringify({
          appid: "wx-wrong",
          Event: "wxa_media_check",
          trace_id: "t1",
        }),
        nowMs,
      ),
    ).rejects.toThrow(/appid/);
    await expect(
      verifyAndParseWeChatCallback(
        config,
        { nonce, signature: sig, timestamp },
        JSON.stringify({ Event: "wxa_media_check" }),
        nowMs,
      ),
    ).rejects.toThrow(/trace_id/);
  });

  test("reads callback config cleanly from env", () => {
    vi.stubEnv("WECHAT_CONTENT_SECURITY_TOKEN", "");
    vi.stubEnv("WECHAT_APP_ID", "");

    expect(getWeChatCallbackConfigFromEnv()).toBeNull();

    vi.stubEnv("WECHAT_CONTENT_SECURITY_TOKEN", "tok-1");
    vi.stubEnv("WECHAT_CONTENT_SECURITY_AES_KEY", ENCODING_AES_KEY);
    vi.stubEnv("WECHAT_APP_ID", "wx-app");

    expect(getWeChatCallbackConfigFromEnv()).toMatchObject({
      aesKey: AES_KEY_RAW,
      appId: "wx-app",
      token: "tok-1",
    });
  });
});

describe("community/actions V8 callback internalActions end-to-end with convex-test", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  test("executes verifyContentSecurityUrl and handleContentSecurityCallback actions", async () => {
    const nowSec = 1_800_000_000;
    const nowMs = nowSec * 1000;

    vi.setSystemTime(nowMs);
    const t = createTestConvex();
    const { userId } = await createTestUserSession(t);
    const timestamp = String(nowSec);
    const nonce = "nonce-act";

    vi.stubEnv("WECHAT_CONTENT_SECURITY_TOKEN", "");
    expect(
      await t.action(internal.community.actions.verifyContentSecurityUrl, {
        echostr: "hi",
        nonce,
        signature: "any",
        timestamp,
      }),
    ).toEqual({ body: "Not Found", status: 404 });
    expect(
      await t.action(internal.community.actions.handleContentSecurityCallback, {
        body: "<xml></xml>",
        encryptType: "",
        msgSignature: "",
        nonce,
        signature: "any",
        timestamp,
      }),
    ).toEqual({ body: "Not Found", status: 404 });

    const warnSpy = vi
      .spyOn(console, "warn")
      .mockImplementation(() => undefined);
    const errorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);

    vi.stubEnv("WECHAT_CONTENT_SECURITY_TOKEN", "cb-token");
    vi.stubEnv("WECHAT_CONTENT_SECURITY_AES_KEY", "bad-aes-key");
    expect(
      await t.action(internal.community.actions.verifyContentSecurityUrl, {
        echostr: "hi",
        nonce,
        signature: "any",
        timestamp,
      }),
    ).toEqual({ body: "Not Found", status: 404 });
    expect(
      await t.action(internal.community.actions.handleContentSecurityCallback, {
        body: "<xml></xml>",
        encryptType: "",
        msgSignature: "",
        nonce,
        signature: "any",
        timestamp,
      }),
    ).toEqual({ body: "Not Found", status: 404 });

    vi.stubEnv("WECHAT_CONTENT_SECURITY_AES_KEY", ENCODING_AES_KEY);
    vi.stubEnv("WECHAT_APP_ID", "wx-test");

    const sig = await computeWeChatSignature("cb-token", timestamp, nonce);

    expect(
      await t.action(internal.community.actions.verifyContentSecurityUrl, {
        echostr: "ready-echo",
        nonce,
        signature: sig,
        timestamp,
      }),
    ).toEqual({ body: "ready-echo", status: 200 });

    expect(
      await t.action(internal.community.actions.verifyContentSecurityUrl, {
        echostr: "ready-echo",
        nonce,
        signature: "wrong",
        timestamp,
      }),
    ).toEqual({ body: "fail", status: 403 });

    expect(
      await t.action(internal.community.actions.handleContentSecurityCallback, {
        body: "<xml><Event>wxa_media_check</Event><trace_id>missing</trace_id></xml>",
        encryptType: "",
        msgSignature: "",
        nonce,
        signature: "wrong",
        timestamp,
      }),
    ).toEqual({ body: "fail", status: 403 });

    expect(
      await t.action(internal.community.actions.handleContentSecurityCallback, {
        body: "<xml><Event>wxa_media_check</Event><trace_id>missing</trace_id></xml>",
        encryptType: "",
        msgSignature: "",
        nonce,
        signature: sig,
        timestamp,
      }),
    ).toEqual({ body: "fail", status: 500 });

    const storageId = await t.run(async (ctx) => {
      const id = await ctx.storage.store(
        new Blob(["img"], { type: "image/jpeg" }),
      );

      await ctx.db.insert("uploads", {
        mimeType: "image/jpeg",
        originalName: "cat.jpg",
        ownerId: userId,
        sizeBytes: 3,
        storageId: id,
      });

      return id;
    });

    const created = await t.mutation(internal.community.ops.createPost, {
      authorId: userId,
      content: "猫猫照片",
      images: [`storage:${storageId}`],
      now: nowMs,
    });

    await t.mutation(internal.community.ops.markMachineReviewing, {
      expiresAt: nowMs + 30 * 60 * 1000,
      now: nowMs,
      postId: created.post.id,
      submissions: [
        {
          imagePath: `storage:${storageId}`,
          storageId,
          traceId: "trace-live-1",
        },
      ],
    });

    const xmlCallback = `<xml>
      <MsgType><![CDATA[event]]></MsgType>
      <Event><![CDATA[wxa_media_check]]></Event>
      <appid><![CDATA[wx-test]]></appid>
      <trace_id><![CDATA[trace-live-1]]></trace_id>
      <errcode>0</errcode>
      <errmsg><![CDATA[ok]]></errmsg>
      <result><suggest><![CDATA[pass]]></suggest><label>100</label></result>
    </xml>`;

    expect(
      await t.action(internal.community.actions.handleContentSecurityCallback, {
        body: xmlCallback,
        encryptType: "",
        msgSignature: "",
        nonce,
        signature: sig,
        timestamp,
      }),
    ).toEqual({ body: "success", status: 200 });

    const updated = await t.query(internal.community.ops.getPostDetail, {
      id: created.post.id,
      viewerId: userId,
    });

    expect(updated.moderationStatus).toBe("PENDING");
    expect(updated.moderationReason).toBe("图片机审通过，等待人工复核");
    expect(warnSpy).toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalled();
  });
});
