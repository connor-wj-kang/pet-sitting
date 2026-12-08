import type { api } from "@pet-sitting/backend/api-spec";
import type { FunctionArgs, FunctionReturnType } from "convex/server";

import { instant } from "@next/playwright";
import { test as base, expect } from "@playwright/test";

import type { AccessibilityOptions } from "@/lib/a11y";
import type { ErrorPattern } from "@/lib/page-guards";

import { assertPageAccessible } from "@/lib/a11y";
import { attachPageGuards, stubVercelScripts } from "@/lib/page-guards";

export type CreateLeadResult = FunctionReturnType<typeof api.leads.create>;

type ConvexMutationWireBody = {
  args?: CreateLeadPayload[];
  path?: string;
};

type CreateLeadPayload = FunctionArgs<typeof api.leads.create>;

type HarnessFixtures = {
  allowConsoleError: (pattern: ErrorPattern) => void;
  allowedConsoleErrorPatterns: ErrorPattern[];
  allowedHttpErrorPatterns: ErrorPattern[];
  allowHttpError: (pattern: ErrorPattern) => void;
  assertAccessible: (options?: AccessibilityOptions) => Promise<void>;
  mockLeadsApi: (options: MockLeadApiOptions) => Promise<MockLeadCapture>;
};

type MockLeadApiOptions =
  | {
      data: CreateLeadResult;
    }
  | {
      error: {
        code?: string;
        message: string;
      };
    };

type MockLeadCapture = {
  payloads: CreateLeadPayload[];
};

export const test = base.extend<HarnessFixtures>({
  allowConsoleError: async ({ allowedConsoleErrorPatterns }, use) => {
    await use((pattern) => {
      allowedConsoleErrorPatterns.push(pattern);
    });
  },
  allowedConsoleErrorPatterns: async ({}, use) => {
    await use([]);
  },
  allowedHttpErrorPatterns: async ({}, use) => {
    await use([]);
  },
  allowHttpError: async ({ allowedHttpErrorPatterns }, use) => {
    await use((pattern) => {
      allowedHttpErrorPatterns.push(pattern);
    });
  },
  assertAccessible: async ({ page }, use) => {
    await use(async (options) => {
      await assertPageAccessible(page, options);
    });
  },
  mockLeadsApi: async ({ page }, use) => {
    await use(async (options) => {
      const payloads: CreateLeadPayload[] = [];

      await page.route("**/api/mutation", async (route) => {
        const request = route.request();

        if (request.method() !== "POST") {
          await route.continue();
          return;
        }

        const body = request.postDataJSON() as ConvexMutationWireBody;

        if (body.path !== "leads:create") {
          await route.continue();
          return;
        }

        const firstArg = body.args?.[0];

        if (firstArg) {
          payloads.push(firstArg);
        }

        await route.fulfill({
          body: JSON.stringify(
            "data" in options
              ? {
                  status: "success",
                  value: options.data,
                }
              : {
                  errorData: options.error,
                  errorMessage: options.error.message,
                  status: "error",
                },
          ),
          contentType: "application/json",
          status: 200,
        });
      });

      return { payloads };
    });
  },
  page: async (
    { allowedConsoleErrorPatterns, allowedHttpErrorPatterns, page },
    use,
  ) => {
    await stubVercelScripts(page);
    const guards = attachPageGuards(page, {
      allowedConsoleErrorPatterns,
      allowedHttpErrorPatterns,
    });

    await use(page);

    guards.assertClean();
  },
});

export { expect, instant };
