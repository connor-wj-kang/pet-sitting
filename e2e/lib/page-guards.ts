import type { Page } from "@playwright/test";

import { expect } from "@playwright/test";

export type ErrorPattern = RegExp | string;

type AttachPageGuardsOptions = {
  allowedConsoleErrorPatterns?: readonly ErrorPattern[];
  allowedHttpErrorPatterns?: readonly ErrorPattern[];
  label?: string;
};

const matchesAllowedPattern = (
  value: string,
  patterns: readonly ErrorPattern[],
): boolean => {
  return patterns.some((pattern) =>
    typeof pattern === "string" ? value.includes(pattern) : pattern.test(value),
  );
};

export const attachPageGuards = (
  page: Page,
  options: AttachPageGuardsOptions = {},
): {
  assertClean: () => void;
  getSummary: () => string;
} => {
  const allowedConsoleErrorPatterns = options.allowedConsoleErrorPatterns ?? [];
  const allowedHttpErrorPatterns = options.allowedHttpErrorPatterns ?? [];
  const prefix = options.label ? `[${options.label}] ` : "";
  const consoleErrors: string[] = [];
  const httpErrors: string[] = [];
  const pageErrors: string[] = [];

  page.on("console", (message) => {
    if (message.type() === "error") {
      const text = message.text();

      if (!matchesAllowedPattern(text, allowedConsoleErrorPatterns)) {
        consoleErrors.push(text);
      }
    }
  });

  page.on("pageerror", (error) => {
    pageErrors.push(error.message);
  });

  page.on("response", (response) => {
    const status = response.status();
    const url = response.url();

    if (
      status >= 400 &&
      !matchesAllowedPattern(url, allowedHttpErrorPatterns)
    ) {
      httpErrors.push(`${String(status)} ${url}`);
    }
  });

  return {
    assertClean: () => {
      expect(
        consoleErrors,
        `${prefix}Expected zero browser console errors`,
      ).toEqual([]);
      expect(pageErrors, `${prefix}Expected zero uncaught page errors`).toEqual(
        [],
      );
      expect(
        httpErrors,
        `${prefix}Expected zero unexpected 4xx/5xx HTTP responses`,
      ).toEqual([]);
    },
    getSummary: () => {
      const sections: string[] = [];

      if (consoleErrors.length > 0) {
        sections.push(`Console errors:\n${consoleErrors.join("\n")}`);
      }

      if (pageErrors.length > 0) {
        sections.push(`Page errors:\n${pageErrors.join("\n")}`);
      }

      if (httpErrors.length > 0) {
        sections.push(`HTTP 4xx/5xx errors:\n${httpErrors.join("\n")}`);
      }

      return sections.join("\n\n");
    },
  };
};

export const stubVercelScripts = async (page: Page): Promise<void> => {
  await page.route("**/_vercel/**", async (route) => {
    await route.fulfill({
      body: "",
      contentType: "application/javascript",
      status: 200,
    });
  });
};
