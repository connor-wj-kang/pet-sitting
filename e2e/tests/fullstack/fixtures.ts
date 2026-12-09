import type { Page } from "@playwright/test";
import type { FunctionArgs, FunctionReturnType } from "convex/server";

import { api } from "@pet-sitting/backend/api-spec";
import { test as base, expect } from "@playwright/test";
import { ConvexHttpClient } from "convex/browser";

import type { AccessibilityOptions } from "@/lib/a11y";

import { assertPageAccessible } from "@/lib/a11y";
import { attachPageGuards, stubVercelScripts } from "@/lib/page-guards";
import { getLocalBackendUrl } from "@/lib/url-guard";

type CreateLeadArgs = FunctionArgs<typeof api.leads.create>;
type CreateLeadResult = FunctionReturnType<typeof api.leads.create>;
type HarnessFixtures = {
  adminBaseUrl: string;
  adminPage: Page;
  assertAccessible: (
    page: Page,
    options?: AccessibilityOptions,
  ) => Promise<void>;
  convexClient: ConvexHttpClient;
  seedLead: (input: SeedLeadInput) => Promise<CreateLeadResult>;
  webBaseUrl: string;
  webPage: Page;
};

type LeadStatus = NonNullable<FunctionArgs<typeof api.leads.update>["status"]>;

type SeedLeadInput = CreateLeadArgs & {
  adminNote?: string;
  status?: LeadStatus;
};

const resolveUrl = (
  envVar: string | undefined,
  defaultPort: string,
): string => {
  const trimmed = envVar?.trim();
  const port = trimmed && trimmed.length > 0 ? trimmed : defaultPort;
  return `http://127.0.0.1:${port}`;
};

export const test = base.extend<HarnessFixtures>({
  adminBaseUrl: async ({}, use) => {
    await use(resolveUrl(process.env.E2E_ADMIN_PORT, "3002"));
  },
  adminPage: async ({ adminBaseUrl, browser }, use) => {
    const context = await browser.newContext({ baseURL: adminBaseUrl });
    const page = await context.newPage();
    const guards = attachPageGuards(page, { label: "@pet-sitting/admin" });

    await use(page);

    try {
      guards.assertClean();
    } finally {
      await context.close();
    }
  },
  assertAccessible: async ({}, use) => {
    await use(async (page, options) => {
      await assertPageAccessible(page, options);
    });
  },
  convexClient: [
    async ({}, use) => {
      const backendUrl = getLocalBackendUrl();
      const client = new ConvexHttpClient(backendUrl, {
        skipConvexDeploymentUrlCheck: true,
      });

      await client.mutation(api.testingFunctions.clearAll, {});

      try {
        await use(client);
      } finally {
        await client.mutation(api.testingFunctions.clearAll, {});
      }
    },
    { auto: true },
  ],
  seedLead: async ({ convexClient }, use) => {
    await use(async (input) => {
      const { adminNote, status, ...createInput } = input;
      const created = await convexClient.mutation(
        api.leads.create,
        createInput,
      );

      if (status !== undefined || adminNote !== undefined) {
        await convexClient.mutation(api.leads.update, {
          adminNote,
          id: created.id,
          status,
        });
      }

      return created;
    });
  },
  webBaseUrl: async ({}, use) => {
    await use(resolveUrl(process.env.E2E_WEB_PORT, "3001"));
  },
  webPage: async ({ browser, webBaseUrl }, use) => {
    const context = await browser.newContext({ baseURL: webBaseUrl });
    const page = await context.newPage();

    await stubVercelScripts(page);

    const guards = attachPageGuards(page, { label: "@pet-sitting/web" });

    await use(page);

    try {
      guards.assertClean();
    } finally {
      await context.close();
    }
  },
});

export { expect };
