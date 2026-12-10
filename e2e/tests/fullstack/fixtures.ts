import type { Page } from "@playwright/test";
import type { FunctionArgs, FunctionReturnType } from "convex/server";

import { api } from "@pet-sitting/backend/api-spec";
import { test as base, expect } from "@playwright/test";
import { ConvexHttpClient } from "convex/browser";

import type { AccessibilityOptions } from "@/lib/a11y";

import { assertPageAccessible } from "@/lib/a11y";
import { attachPageGuards, stubVercelScripts } from "@/lib/page-guards";
import { getLocalBackendUrl } from "@/lib/url-guard";

type AdminCredentials = {
  accessToken: string;
  password: string;
  username: string;
};

type CreateLeadArgs = FunctionArgs<typeof api.leads.public.create>;
type CreateLeadResult = FunctionReturnType<typeof api.leads.public.create>;

type HarnessFixtures = {
  adminBaseUrl: string;
  adminCredentials: AdminCredentials;
  adminPage: Page;
  assertAccessible: (
    page: Page,
    options?: AccessibilityOptions,
  ) => Promise<void>;
  convexClient: ConvexHttpClient;
  seedAdminScenario: () => Promise<SeedScenarioResult>;
  seedLead: (input: SeedLeadInput) => Promise<CreateLeadResult>;
  unauthenticatedAdminPage: Page;
  webBaseUrl: string;
  webPage: Page;
};

type LeadStatus = NonNullable<
  FunctionArgs<typeof api.leads.admin.update>["status"]
>;

type SeedLeadInput = CreateLeadArgs & {
  adminNote?: string;
  status?: LeadStatus;
};

type SeedScenarioResult = FunctionReturnType<
  typeof api.testingFunctions.seedAdminScenario
>;

const DEFAULT_ADMIN_PASSWORD = "Str0ng!AdminPass2026";
const DEFAULT_ADMIN_USERNAME = "admin";

const resolveUrl = (
  envVar: string | undefined,
  defaultPort: string,
): string => {
  const port = envVar?.trim() || defaultPort;
  return `http://127.0.0.1:${port}`;
};

export const test = base.extend<HarnessFixtures>({
  adminBaseUrl: async ({}, use) => {
    await use(resolveUrl(process.env.E2E_ADMIN_PORT, "3002"));
  },
  adminCredentials: async ({ convexClient }, use) => {
    const signUpResult = await convexClient.mutation(
      api.auth.signUpWithUsernamePassword,
      {
        password: DEFAULT_ADMIN_PASSWORD,
        username: DEFAULT_ADMIN_USERNAME,
      },
    );

    if (signUpResult.status !== "complete") {
      throw new Error(
        `Failed to bootstrap admin account for E2E test: ${JSON.stringify(signUpResult.userError)}`,
      );
    }

    await use({
      accessToken: signUpResult.tokens.accessToken,
      password: DEFAULT_ADMIN_PASSWORD,
      username: DEFAULT_ADMIN_USERNAME,
    });
  },
  adminPage: async ({ adminBaseUrl, adminCredentials, browser }, use) => {
    const context = await browser.newContext({ baseURL: adminBaseUrl });
    const page = await context.newPage();
    const guards = attachPageGuards(page, { label: "@pet-sitting/admin" });

    await page.goto("/signin");
    await page.getByLabel("管理员用户名").fill(adminCredentials.username);
    await page.getByLabel("登录密码").fill(adminCredentials.password);
    await page.getByRole("button", { name: "登录管理后台" }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: "运营概览" }),
    ).toBeVisible();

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
  seedAdminScenario: async ({ convexClient }, use) => {
    await use(async () => {
      return await convexClient.mutation(
        api.testingFunctions.seedAdminScenario,
        {},
      );
    });
  },
  seedLead: async ({ adminCredentials, convexClient }, use) => {
    await use(async (input) => {
      const { adminNote, status, ...createInput } = input;
      const created = await convexClient.mutation(
        api.leads.public.create,
        createInput,
      );

      if (status !== undefined || adminNote !== undefined) {
        const authClient = new ConvexHttpClient(getLocalBackendUrl(), {
          skipConvexDeploymentUrlCheck: true,
        });

        authClient.setAuth(adminCredentials.accessToken);
        await authClient.mutation(api.leads.admin.update, {
          adminNote,
          id: created.id,
          status,
        });
      }

      return created;
    });
  },
  unauthenticatedAdminPage: async ({ adminBaseUrl, browser }, use) => {
    const context = await browser.newContext({ baseURL: adminBaseUrl });
    const page = await context.newPage();
    const guards = attachPageGuards(page, {
      label: "@pet-sitting/admin (guest)",
    });

    await use(page);

    try {
      guards.assertClean();
    } finally {
      await context.close();
    }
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
