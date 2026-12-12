import { afterEach, describe, expect, test, vi } from "vitest";

import {
  callZhipuChat,
  extractModelJson,
  getZhipuClientConfigFromEnv,
  isZhipuAiConfigured,
  readZhipuStringField,
} from "./zhipu";

const jsonResponse = (body: unknown, status = 200): Response => {
  return new Response(JSON.stringify(body), {
    headers: { "Content-Type": "application/json" },
    status,
  });
};

describe("lib/zhipu", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  test("reads configuration flags and defaults from env", () => {
    vi.stubEnv("ZHIPU_API_KEY", "");
    vi.stubEnv("ZHIPU_BASE_URL", "");
    vi.stubEnv("ZHIPU_TEXT_MODEL", "");
    vi.stubEnv("ZHIPU_VISION_MODEL", "");

    expect(isZhipuAiConfigured()).toBe(false);
    expect(getZhipuClientConfigFromEnv()).toBeNull();

    vi.stubEnv("ZHIPU_API_KEY", "  zhipu-key  ");

    expect(isZhipuAiConfigured()).toBe(true);
    expect(getZhipuClientConfigFromEnv()).toEqual({
      apiKey: "zhipu-key",
      endpoint: "https://open.bigmodel.cn/api/paas/v4/chat/completions",
      textModel: "glm-4-flash",
      visionModel: "glm-4v-flash",
    });

    vi.stubEnv("ZHIPU_BASE_URL", "https://mock.zhipu.test/v4");
    vi.stubEnv("ZHIPU_TEXT_MODEL", "custom-text");
    vi.stubEnv("ZHIPU_VISION_MODEL", "custom-vision");

    expect(getZhipuClientConfigFromEnv()).toEqual({
      apiKey: "zhipu-key",
      endpoint: "https://mock.zhipu.test/v4",
      textModel: "custom-text",
      visionModel: "custom-vision",
    });
  });

  test("extracts JSON objects from plain text, prose wrappers, and markdown fences", () => {
    expect(extractModelJson('{"ok":true}')).toEqual({ ok: true });
    expect(extractModelJson('```json\n{"title":"a","tip":"b"}\n```')).toEqual({
      tip: "b",
      title: "a",
    });
    expect(extractModelJson('```{"inline":1}```')).toEqual({ inline: 1 });
    expect(extractModelJson('说明：{"decision":"APPROVE"} 完毕')).toEqual({
      decision: "APPROVE",
    });
    expect(() => extractModelJson("[]")).toThrow(/not an object/);
  });

  test("reads trimmed string and numeric fields from JSON records", () => {
    expect(readZhipuStringField({ a: "  hello  " }, ["missing", "a"])).toBe(
      "hello",
    );
    expect(readZhipuStringField({ num: 42 }, ["num"])).toBe("42");
    expect(readZhipuStringField({ flag: true }, ["flag"])).toBe("");
  });

  test("calls Zhipu chat completions, handles errors, and aborts on timeout", async () => {
    const config = {
      apiKey: "k",
      endpoint: "https://zhipu.test/chat",
      textModel: "glm-4-flash",
      visionModel: "glm-4v-flash",
    };

    const content = await callZhipuChat(
      config,
      { model: "glm-4-flash" },
      async () =>
        jsonResponse({
          choices: [{ message: { content: '  {"decision":"APPROVE"}  ' } }],
        }),
    );

    expect(content).toBe('{"decision":"APPROVE"}');

    await expect(
      callZhipuChat(
        config,
        {},
        async () => new Response("not-json", { status: 500 }),
      ),
    ).rejects.toThrow(/invalid JSON/);
    await expect(
      callZhipuChat(config, {}, async () => jsonResponse("scalar", 200)),
    ).rejects.toThrow(/invalid payload/);
    await expect(
      callZhipuChat(config, {}, async () =>
        jsonResponse({ error: { message: "rate limited" } }, 429),
      ),
    ).rejects.toThrow(/rate limited/);
    await expect(
      callZhipuChat(config, {}, async () =>
        jsonResponse({ detail: "bad" }, 502),
      ),
    ).rejects.toThrow(/zhipu API error \(502\)/);
    await expect(
      callZhipuChat(config, {}, async () => jsonResponse({ choices: [] }, 200)),
    ).rejects.toThrow(/no choices/);
    await expect(
      callZhipuChat(config, {}, async () =>
        jsonResponse({ choices: [{ message: { content: "   " } }] }, 200),
      ),
    ).rejects.toThrow(/empty message content/);

    let aborted = false;

    await expect(
      callZhipuChat(
        config,
        {},
        async (_url, init) =>
          await new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              aborted = true;
              reject(new Error("request timed out"));
            });
          }),
        5,
      ),
    ).rejects.toThrow(/request timed out/);
    expect(aborted).toBe(true);
  });
});
