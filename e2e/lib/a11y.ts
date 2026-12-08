import type { Page } from "@playwright/test";

import AxeBuilder from "@axe-core/playwright";
import { expect } from "@playwright/test";

export type AccessibilityOptions = {
  exclude?: string[];
};

export const assertPageAccessible = async (
  page: Page,
  options?: AccessibilityOptions,
): Promise<void> => {
  let builder = new AxeBuilder({ page }).withTags([
    "wcag2a",
    "wcag2aa",
    "wcag21a",
    "wcag21aa",
  ]);

  for (const selector of options?.exclude ?? []) {
    builder = builder.exclude(selector);
  }

  const { violations } = await builder.analyze();
  const summary = violations.map((violation) => {
    const targets = violation.nodes
      .map((node) => node.target.join(" "))
      .join(", ");

    return `${violation.id} (${violation.impact ?? "unknown"}): ${violation.help} [${targets}]`;
  });

  expect(summary, "Expected zero WCAG 2.1 AA accessibility violations").toEqual(
    [],
  );
};
