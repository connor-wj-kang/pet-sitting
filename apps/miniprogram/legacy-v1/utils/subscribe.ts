import { isRecord, request } from "../../miniprogram/utils/api.js";

export type SubscribePromptOptions = {
  onceKey?: string;
};

export type SubscribePromptResult = {
  acceptedCount: number;
  failed: boolean;
  results: Record<string, string>;
  skipped: boolean;
};

export type SubscribeTemplateKey =
  "AUDIT_RESULT" | "ORDER_STATUS" | "UNREAD_MESSAGE";

export type SubscribeTemplateMap = Record<SubscribeTemplateKey, string>;

export const DEFAULT_SUBSCRIBE_TEMPLATES: SubscribeTemplateMap = {
  AUDIT_RESULT: "tVYJmF28dDKv7wqazIT0O_3B-7G0I6Vxed8CMSLUQ0Y",
  ORDER_STATUS: "oylmwI6AOJuVihpsG49S4LKru9z7Qdy9ucUPVeyx-D8",
  UNREAD_MESSAGE: "yvP5esEMdox4jMtCgHr6XzMLTL0TyAw7fVs77W-KBC4",
};

const MAX_TMPL_IDS_PER_REQUEST = 3;

let cachedTemplates: SubscribeTemplateMap = { ...DEFAULT_SUBSCRIBE_TEMPLATES };
const promptedOnceKeys = new Set<string>();

const isAcceptedStatus = (status: string): boolean =>
  status === "accept" ||
  status === "acceptWithAudio" ||
  status === "acceptWithAlert";

const resolveTemplateIds = (
  keys: readonly SubscribeTemplateKey[],
): string[] => {
  const seen = new Set<string>();
  const tmplIds: string[] = [];

  for (const key of keys) {
    const id = cachedTemplates[key].trim();

    if (id.length > 0 && !seen.has(id)) {
      seen.add(id);
      tmplIds.push(id);
    }

    if (tmplIds.length >= MAX_TMPL_IDS_PER_REQUEST) {
      break;
    }
  }

  return tmplIds;
};

const reportSubscribeResults = async (
  results: Record<string, string>,
): Promise<void> => {
  if (Object.keys(results).length === 0) {
    return;
  }

  try {
    await request("/v1/notifications/subscribe", {
      data: { results },
      method: "POST",
    });
  } catch {
    // WHY: Reporting subscribe quota is best-effort and must never block the primary user action.
  }
};

export const getActiveSubscribeTemplates = (): SubscribeTemplateMap => ({
  ...cachedTemplates,
});

export const resetSubscribeState = (): void => {
  cachedTemplates = { ...DEFAULT_SUBSCRIBE_TEMPLATES };
  promptedOnceKeys.clear();
};

export const syncSubscribeTemplates =
  async (): Promise<SubscribeTemplateMap> => {
    try {
      const response = await request("/v1/notifications/subscribe/templates");

      if (isRecord(response) && isRecord(response.templates)) {
        const templates = response.templates;
        const next: SubscribeTemplateMap = { ...cachedTemplates };

        if (
          typeof templates.AUDIT_RESULT === "string" &&
          templates.AUDIT_RESULT.trim().length > 0
        ) {
          next.AUDIT_RESULT = templates.AUDIT_RESULT.trim();
        }

        if (
          typeof templates.ORDER_STATUS === "string" &&
          templates.ORDER_STATUS.trim().length > 0
        ) {
          next.ORDER_STATUS = templates.ORDER_STATUS.trim();
        }

        if (
          typeof templates.UNREAD_MESSAGE === "string" &&
          templates.UNREAD_MESSAGE.trim().length > 0
        ) {
          next.UNREAD_MESSAGE = templates.UNREAD_MESSAGE.trim();
        }

        cachedTemplates = next;
      }
    } catch {
      // WHY: Keep bundled defaults if template refresh fails or user is offline.
    }

    return getActiveSubscribeTemplates();
  };

export const requestSubscribe = (
  keys: readonly SubscribeTemplateKey[],
  options: SubscribePromptOptions = {},
): Promise<SubscribePromptResult> => {
  const onceKey = options.onceKey?.trim() ?? "";

  if (onceKey.length > 0 && promptedOnceKeys.has(onceKey)) {
    return Promise.resolve({
      acceptedCount: 0,
      failed: false,
      results: {},
      skipped: true,
    });
  }

  const tmplIds = resolveTemplateIds(keys);

  if (
    tmplIds.length === 0 ||
    typeof wx === "undefined" ||
    typeof wx.requestSubscribeMessage !== "function"
  ) {
    return Promise.resolve({
      acceptedCount: 0,
      failed: true,
      results: {},
      skipped: false,
    });
  }

  if (onceKey.length > 0) {
    promptedOnceKeys.add(onceKey);
  }

  return new Promise((resolve) => {
    wx.requestSubscribeMessage({
      fail: () => {
        resolve({
          acceptedCount: 0,
          failed: true,
          results: {},
          skipped: false,
        });
      },
      success: (rawResponse) => {
        const results: Record<string, string> = {};
        let acceptedCount = 0;

        if (isRecord(rawResponse)) {
          for (const tmplId of tmplIds) {
            const status = rawResponse[tmplId];

            if (typeof status === "string" && status.trim().length > 0) {
              const trimmed = status.trim();

              results[tmplId] = trimmed;

              if (isAcceptedStatus(trimmed)) {
                acceptedCount += 1;
              }
            }
          }
        }

        void reportSubscribeResults(results);
        resolve({
          acceptedCount,
          failed: false,
          results,
          skipped: false,
        });
      },
      tmplIds,
    });
  });
};
