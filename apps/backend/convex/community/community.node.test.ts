import { createCipheriv } from "node:crypto";
import { afterEach, describe, expect, test, vi } from "vitest";

import { internal } from "../_generated/api";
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
} from "./node";

const AES_KEY_RAW = Buffer.from("12345678901234567890123456789012", "utf8");
const ENCODING_AES_KEY = AES_KEY_RAW.toString("base64").replace(/=+$/, "");

const encryptWeChatMessage = (
  key: Buffer,
  message: string,
  appId: string,
  blockSize = 16,
): string => {
  const randomPrefix = Buffer.alloc(16, 0x7f);
  const messageBuf = Buffer.from(message, "utf8");
  const lenBuf = Buffer.alloc(4);

  lenBuf.writeUInt32BE(messageBuf.byteLength, 0);

  const appIdBuf = Buffer.from(appId, "utf8");
  const raw = Buffer.concat([randomPrefix, lenBuf, messageBuf, appIdBuf]);
  const padLen = blockSize - (raw.byteLength % blockSize);
  const padded = Buffer.concat([raw, Buffer.alloc(padLen, padLen)]);
  const cipher = createCipheriv("aes-256-cbc", key, key.subarray(0, 16));

  cipher.setAutoPadding(false);

  return Buffer.concat([cipher.update(padded), cipher.final()]).toString(
    "base64",
  );
};

describe("community/node WeChat callback crypto and XML/JSON helpers", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  test("computes signatures and compares timing-safe strings", () => {
    const sig = computeWeChatSignature("tok", "1800000000", "nonce1");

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

    const padded16 = Buffer.concat([
      Buffer.from("hello"),
      Buffer.alloc(11, 11),
    ]);

    expect(unpadWeChatPkcs7(padded16).toString("utf8")).toBe("hello");

    const padded32 = Buffer.concat([
      Buffer.from("123456789012"),
      Buffer.alloc(20, 20),
    ]);

    expect(unpadWeChatPkcs7(padded32).toString("utf8")).toBe("123456789012");

    expect(() => unpadWeChatPkcs7(Buffer.alloc(0))).toThrow();
    expect(() => unpadWeChatPkcs7(Buffer.alloc(15, 1))).toThrow();
    expect(() => unpadWeChatPkcs7(Buffer.alloc(16, 0))).toThrow();
    expect(() => unpadWeChatPkcs7(Buffer.alloc(16, 33))).toThrow();
    expect(() =>
      unpadWeChatPkcs7(
        Buffer.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 99, 2]),
      ),
    ).toThrow();

    expect(() => decryptWeChatCallbackPayload(AES_KEY_RAW, "")).toThrow();
    expect(() =>
      decryptWeChatCallbackPayload(
        AES_KEY_RAW,
        Buffer.alloc(10).toString("base64"),
      ),
    ).toThrow();

    const shortRaw = Buffer.alloc(12, 1);
    const shortPad = 16 - (shortRaw.byteLength % 16);
    const shortCipher = createCipheriv(
      "aes-256-cbc",
      AES_KEY_RAW,
      AES_KEY_RAW.subarray(0, 16),
    );

    shortCipher.setAutoPadding(false);
    const shortEnc = Buffer.concat([
      shortCipher.update(
        Buffer.concat([shortRaw, Buffer.alloc(shortPad, shortPad)]),
      ),
      shortCipher.final(),
    ]).toString("base64");

    expect(() => decryptWeChatCallbackPayload(AES_KEY_RAW, shortEnc)).toThrow(
      /too short/,
    );

    const badLenRaw = Buffer.alloc(24, 0);

    badLenRaw.writeUInt32BE(9999, 16);
    const badLenPad = 16 - (badLenRaw.byteLength % 16);
    const badLenCipher = createCipheriv(
      "aes-256-cbc",
      AES_KEY_RAW,
      AES_KEY_RAW.subarray(0, 16),
    );

    badLenCipher.setAutoPadding(false);
    const badLenEnc = Buffer.concat([
      badLenCipher.update(
        Buffer.concat([badLenRaw, Buffer.alloc(badLenPad, badLenPad)]),
      ),
      badLenCipher.final(),
    ]).toString("base64");

    expect(() => decryptWeChatCallbackPayload(AES_KEY_RAW, badLenEnc)).toThrow(
      /message length/,
    );
  });

  test("verifies URL handshake and parses plain/encrypted XML and JSON callbacks", () => {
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
    const sig = computeWeChatSignature(config.token, timestamp, nonce);

    expect(
      verifyWeChatCallbackUrl(
        config,
        { echostr: "echo-ok", nonce, signature: sig, timestamp },
        nowMs,
      ),
    ).toBe("echo-ok");

    expect(() =>
      verifyWeChatCallbackUrl(
        config,
        { nonce, signature: sig, timestamp },
        nowMs,
      ),
    ).toThrow(/missing/);
    expect(() =>
      verifyWeChatCallbackUrl(
        config,
        { echostr: "echo", nonce, signature: "bad", timestamp },
        nowMs,
      ),
    ).toThrow(/signature/);
    expect(() =>
      verifyWeChatCallbackUrl(
        config,
        { echostr: "echo", nonce, signature: sig, timestamp: "not-a-number" },
        nowMs,
      ),
    ).toThrow(/timestamp/);
    expect(() =>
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
    ).toThrow(/window/);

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
      verifyAndParseWeChatCallback(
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
      verifyAndParseWeChatCallback(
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
    const msgSigXml = computeWeChatSignature(
      config.token,
      timestamp,
      nonce,
      encryptedXmlPayload,
    );

    expect(
      verifyAndParseWeChatCallback(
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
    const msgSigJson = computeWeChatSignature(
      config.token,
      timestamp,
      nonce,
      encryptedJsonPayload,
    );

    expect(
      verifyAndParseWeChatCallback(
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

    expect(() =>
      verifyAndParseWeChatCallback(config, { timestamp }, plainXml, nowMs),
    ).toThrow(/missing/);
    expect(() =>
      verifyAndParseWeChatCallback(
        { appId: "wx-test", maxAgeMs: 60_000, token: "callback-token" },
        { encryptType: "aes", msgSignature: msgSigXml, nonce, timestamp },
        `<xml><Encrypt>${encryptedXmlPayload}</Encrypt></xml>`,
        nowMs,
      ),
    ).toThrow(/EncodingAESKey/);
    expect(() =>
      verifyAndParseWeChatCallback(
        config,
        { encryptType: "aes", msgSignature: msgSigXml, nonce, timestamp },
        "<xml></xml>",
        nowMs,
      ),
    ).toThrow(/empty/);
    expect(() =>
      verifyAndParseWeChatCallback(
        config,
        { encryptType: "aes", msgSignature: "bad", nonce, timestamp },
        `<xml><Encrypt>${encryptedXmlPayload}</Encrypt></xml>`,
        nowMs,
      ),
    ).toThrow(/msg_signature/);
    expect(() =>
      verifyAndParseWeChatCallback(
        { ...config, appId: "wx-other" },
        { encryptType: "aes", msgSignature: msgSigXml, nonce, timestamp },
        `<xml><Encrypt>${encryptedXmlPayload}</Encrypt></xml>`,
        nowMs,
      ),
    ).toThrow(/appid/);
    expect(() =>
      verifyAndParseWeChatCallback(
        config,
        { nonce, signature: "bad", timestamp },
        plainXml,
        nowMs,
      ),
    ).toThrow(/signature/);
    expect(() =>
      verifyAndParseWeChatCallback(
        config,
        { nonce, signature: sig, timestamp },
        JSON.stringify({ MsgType: "text", trace_id: "t1" }),
        nowMs,
      ),
    ).toThrow(/not an event/);
    expect(() =>
      verifyAndParseWeChatCallback(
        config,
        { nonce, signature: sig, timestamp },
        JSON.stringify({ Event: "other_event", trace_id: "t1" }),
        nowMs,
      ),
    ).toThrow(/wxa_media_check/);
    expect(() =>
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
    ).toThrow(/appid/);
    expect(() =>
      verifyAndParseWeChatCallback(
        config,
        { nonce, signature: sig, timestamp },
        JSON.stringify({ Event: "wxa_media_check" }),
        nowMs,
      ),
    ).toThrow(/trace_id/);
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

describe("community/node callback internalActions end-to-end with convex-test", () => {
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
      await t.action(internal.community.node.verifyContentSecurityUrl, {
        echostr: "hi",
        nonce,
        signature: "any",
        timestamp,
      }),
    ).toEqual({ body: "Not Found", status: 404 });
    expect(
      await t.action(internal.community.node.handleContentSecurityCallback, {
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
      await t.action(internal.community.node.verifyContentSecurityUrl, {
        echostr: "hi",
        nonce,
        signature: "any",
        timestamp,
      }),
    ).toEqual({ body: "Not Found", status: 404 });
    expect(
      await t.action(internal.community.node.handleContentSecurityCallback, {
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

    const sig = computeWeChatSignature("cb-token", timestamp, nonce);

    expect(
      await t.action(internal.community.node.verifyContentSecurityUrl, {
        echostr: "ready-echo",
        nonce,
        signature: sig,
        timestamp,
      }),
    ).toEqual({ body: "ready-echo", status: 200 });

    expect(
      await t.action(internal.community.node.verifyContentSecurityUrl, {
        echostr: "ready-echo",
        nonce,
        signature: "wrong",
        timestamp,
      }),
    ).toEqual({ body: "fail", status: 403 });

    expect(
      await t.action(internal.community.node.handleContentSecurityCallback, {
        body: "<xml><Event>wxa_media_check</Event><trace_id>missing</trace_id></xml>",
        encryptType: "",
        msgSignature: "",
        nonce,
        signature: "wrong",
        timestamp,
      }),
    ).toEqual({ body: "fail", status: 403 });

    expect(
      await t.action(internal.community.node.handleContentSecurityCallback, {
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
      await t.action(internal.community.node.handleContentSecurityCallback, {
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
