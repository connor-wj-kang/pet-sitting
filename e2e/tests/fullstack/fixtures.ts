import type { Browser, Page, TestInfo, Video } from "@playwright/test";
import type { FunctionArgs, FunctionReturnType } from "convex/server";

import { api } from "@pet-sitting/backend/api-spec";
import { test as base, expect } from "@playwright/test";
import { ConvexHttpClient } from "convex/browser";
import fs from "node:fs";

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

const resolveVideoMode = (video: TestInfo["project"]["use"]["video"]) => {
  if (typeof video === "string") {
    return video;
  }

  return video?.mode ?? "off";
};

const shouldRecordVideoForTest = (testInfo: TestInfo): boolean => {
  const mode = resolveVideoMode(testInfo.project.use.video);

  if (mode === "on" || mode === "retain-on-failure") {
    return true;
  }

  if (mode === "retain-on-first-failure") {
    return testInfo.retry === 0;
  }

  if (mode === "on-first-retry" || mode === "retry-with-video") {
    return testInfo.retry === 1;
  }

  if (mode === "on-all-retries") {
    return testInfo.retry > 0;
  }

  return false;
};

const withManagedPage = async (
  {
    baseURL,
    browser,
    label,
    setup,
    testInfo,
  }: {
    baseURL: string;
    browser: Browser;
    label: string;
    setup?: (page: Page) => Promise<void>;
    testInfo: TestInfo;
  },
  use: (page: Page) => Promise<void>,
): Promise<void> => {
  const videoMode = resolveVideoMode(testInfo.project.use.video);
  const videoConfig = testInfo.project.use.video;
  const videoSize =
    typeof videoConfig === "object" ? videoConfig.size : undefined;
  const videosDir = testInfo.outputPath("videos");
  const context = await browser.newContext({
    baseURL,
    ...(shouldRecordVideoForTest(testInfo)
      ? {
          recordVideo: {
            dir: videosDir,
            ...(videoSize !== undefined ? { size: videoSize } : {}),
          },
        }
      : {}),
  });
  const trackedVideos = new Set<Video>();
  const trackPageVideo = (targetPage: Page): void => {
    const candidate = targetPage.video();

    if (candidate) {
      trackedVideos.add(candidate);
    }
  };

  context.on("page", trackPageVideo);
  const page = await context.newPage();
  trackPageVideo(page);
  const guards = attachPageGuards(page, { label });
  let failed = false;

  try {
    if (setup) {
      await setup(page);
    }

    await use(page);
    guards.assertClean();
  } catch (error) {
    failed = true;
    const summary = guards.getSummary();

    if (summary.length > 0) {
      await testInfo.attach(`${label}-page-guards`, {
        body: summary,
        contentType: "text/plain",
      });
    }

    throw error;
  } finally {
    await context.close();

    const shouldRetain =
      failed ||
      testInfo.status !== testInfo.expectedStatus ||
      (videoMode !== "retain-on-failure" &&
        videoMode !== "retain-on-first-failure");
    const primaryVideo = page.video();

    for (const video of trackedVideos) {
      if (shouldRetain && video === primaryVideo) {
        const videoPath = await video.path().catch(() => undefined);

        if (videoPath && fs.existsSync(videoPath)) {
          await testInfo.attach(`${label}-video`, {
            contentType: "video/webm",
            path: videoPath,
          });
        }
      } else {
        await video.delete().catch(() => undefined);
      }
    }

    if (
      !shouldRetain &&
      fs.existsSync(videosDir) &&
      fs.readdirSync(videosDir).length === 0
    ) {
      fs.rmSync(videosDir, { force: true, recursive: true });
    }
  }
};

export const test = base.extend<HarnessFixtures>({
  adminBaseUrl: async ({}, use) => {
    await use(resolveUrl(process.env.E2E_ADMIN_PORT, "3003"));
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
  adminPage: async (
    { adminBaseUrl, adminCredentials, browser },
    use,
    testInfo,
  ) => {
    await withManagedPage(
      {
        baseURL: adminBaseUrl,
        browser,
        label: "@pet-sitting/admin",
        setup: async (page) => {
          await page.goto("/signin");
          await page.getByLabel("管理员用户名").fill(adminCredentials.username);
          await page.getByLabel("登录密码").fill(adminCredentials.password);
          await page.getByRole("button", { name: "登录管理后台" }).click();
          await expect(
            page.getByRole("heading", { level: 1, name: "运营概览" }),
          ).toBeVisible();
        },
        testInfo,
      },
      use,
    );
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
  unauthenticatedAdminPage: async (
    { adminBaseUrl, browser },
    use,
    testInfo,
  ) => {
    await withManagedPage(
      {
        baseURL: adminBaseUrl,
        browser,
        label: "@pet-sitting/admin (guest)",
        testInfo,
      },
      use,
    );
  },
  webBaseUrl: async ({}, use) => {
    await use(resolveUrl(process.env.E2E_WEB_PORT, "3001"));
  },
  webPage: async ({ browser, webBaseUrl }, use, testInfo) => {
    await withManagedPage(
      {
        baseURL: webBaseUrl,
        browser,
        label: "@pet-sitting/web",
        setup: async (page) => {
          await stubVercelScripts(page);
        },
        testInfo,
      },
      use,
    );
  },
});

export { expect };
