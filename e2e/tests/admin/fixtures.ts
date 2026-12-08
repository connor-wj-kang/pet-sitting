import type { FunctionReference, FunctionReturnType } from "convex/server";

import { instant } from "@next/playwright";
import { test as base, expect } from "@playwright/test";
import { getFunctionName } from "convex/server";

import type { AccessibilityOptions } from "@/lib/a11y";
import type { ErrorPattern } from "@/lib/page-guards";

import { assertPageAccessible } from "@/lib/a11y";
import { attachPageGuards } from "@/lib/page-guards";

type BrowserConvexMockWindow = Window & {
  __CONVEX_MOCK_OVERRIDES__?: {
    queries?: Record<string, unknown>;
  };
};

type HarnessFixtures = {
  allowedHttpErrorPatterns: ErrorPattern[];
  allowHttpError: (pattern: ErrorPattern) => void;
  assertAccessible: (options?: AccessibilityOptions) => Promise<void>;
  mockConvexQuery: <Query extends FunctionReference<"query">>(
    query: Query,
    value: FunctionReturnType<Query>,
  ) => Promise<void>;
};

export const test = base.extend<HarnessFixtures>({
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
  mockConvexQuery: async ({ page }, use) => {
    await use(async (query, value) => {
      const functionName = getFunctionName(query);

      await page.addInitScript(
        ({ name, payload }) => {
          const mockWindow = window as BrowserConvexMockWindow;
          const existing = mockWindow.__CONVEX_MOCK_OVERRIDES__ ?? {};
          const existingQueries = existing.queries ?? {};

          mockWindow.__CONVEX_MOCK_OVERRIDES__ = {
            ...existing,
            queries: {
              ...existingQueries,
              [name]: payload,
            },
          };
        },
        { name: functionName, payload: value },
      );
    });
  },
  page: async ({ allowedHttpErrorPatterns, page }, use) => {
    const guards = attachPageGuards(page, {
      allowedHttpErrorPatterns,
    });

    await use(page);

    guards.assertClean();
  },
});

export { expect, instant };
