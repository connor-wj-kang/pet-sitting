import { screen } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";

import ModeToggle from "@/components/mode-toggle";
import { renderWithProviders } from "@/test-utils/render";

const setThemeMock = vi.fn();

vi.mock("next-themes", () => {
  return {
    ThemeProvider: ({ children }: { children: React.ReactNode }) => children,
    useTheme: () => {
      return {
        setTheme: setThemeMock,
      };
    },
  };
});

beforeEach(() => {
  setThemeMock.mockReset();
});

test("switches between light, dark, and system themes via pointer and keyboard", async () => {
  const { user } = renderWithProviders(<ModeToggle />);

  const trigger = screen.getByRole("button", { name: "切换主题" });
  expect(trigger).toBeVisible();

  await user.click(trigger);
  await user.click(await screen.findByRole("menuitem", { name: "深色" }));
  expect(setThemeMock).toHaveBeenCalledWith("dark");

  await user.click(trigger);
  await user.click(await screen.findByRole("menuitem", { name: "浅色" }));
  expect(setThemeMock).toHaveBeenCalledWith("light");

  trigger.focus();
  await user.keyboard("{Enter}");
  await user.click(await screen.findByRole("menuitem", { name: "跟随系统" }));
  expect(setThemeMock).toHaveBeenCalledWith("system");
});
