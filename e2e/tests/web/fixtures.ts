import { instant } from "@next/playwright";
import { test as base, expect } from "@playwright/test";

import type { AccessibilityOptions } from "@/lib/a11y";
import type { ErrorPattern } from "@/lib/page-guards";

import { assertPageAccessible } from "@/lib/a11y";
import { attachPageGuards, stubVercelScripts } from "@/lib/page-guards";

type HarnessFixtures = {
  allowConsoleError: (pattern: ErrorPattern) => void;
  allowedConsoleErrorPatterns: ErrorPattern[];
  allowedHttpErrorPatterns: ErrorPattern[];
  allowHttpError: (pattern: ErrorPattern) => void;
  assertAccessible: (options?: AccessibilityOptions) => Promise<void>;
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
