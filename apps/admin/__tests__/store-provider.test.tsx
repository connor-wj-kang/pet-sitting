import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test, vi } from "vitest";

import { StoreProvider, useAppStore } from "@/components/store-provider";

const SidebarControls = ({ label = "sidebar" }: { label?: string }) => {
  const isSidebarOpen = useAppStore((state) => state.isSidebarOpen);
  const reset = useAppStore((state) => state.reset);
  const setSidebarOpen = useAppStore((state) => state.setSidebarOpen);
  const toggleSidebar = useAppStore((state) => state.toggleSidebar);

  return (
    <div>
      <span data-testid={`${label}-status`}>
        {isSidebarOpen ? "open" : "closed"}
      </span>
      <button onClick={toggleSidebar} type="button">
        Toggle {label}
      </button>
      <button
        onClick={() => {
          setSidebarOpen(false);
        }}
        type="button"
      >
        Close {label}
      </button>
      <button onClick={reset} type="button">
        Reset {label}
      </button>
    </div>
  );
};

describe("StoreProvider", () => {
  test("provides state and updates subscribers via actions", async () => {
    const user = userEvent.setup();

    render(
      <StoreProvider>
        <SidebarControls />
      </StoreProvider>,
    );

    expect(screen.getByTestId("sidebar-status")).toHaveTextContent("open");

    await user.click(screen.getByRole("button", { name: "Toggle sidebar" }));
    expect(screen.getByTestId("sidebar-status")).toHaveTextContent("closed");

    await user.click(screen.getByRole("button", { name: "Toggle sidebar" }));
    expect(screen.getByTestId("sidebar-status")).toHaveTextContent("open");

    await user.click(screen.getByRole("button", { name: "Close sidebar" }));
    expect(screen.getByTestId("sidebar-status")).toHaveTextContent("closed");

    await user.click(screen.getByRole("button", { name: "Reset sidebar" }));
    expect(screen.getByTestId("sidebar-status")).toHaveTextContent("open");
  });

  test("supports custom initial state", () => {
    render(
      <StoreProvider initialState={{ isSidebarOpen: false }}>
        <SidebarControls />
      </StoreProvider>,
    );

    expect(screen.getByTestId("sidebar-status")).toHaveTextContent("closed");
  });

  test("isolates state between sibling providers", async () => {
    const user = userEvent.setup();

    render(
      <div>
        <StoreProvider>
          <SidebarControls label="first" />
        </StoreProvider>
        <StoreProvider>
          <SidebarControls label="second" />
        </StoreProvider>
      </div>,
    );

    await user.click(screen.getByRole("button", { name: "Close first" }));

    expect(screen.getByTestId("first-status")).toHaveTextContent("closed");
    expect(screen.getByTestId("second-status")).toHaveTextContent("open");
  });

  test("throws when useAppStore is called outside StoreProvider", () => {
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    expect(() => render(<SidebarControls />)).toThrow(
      "useAppStore must be used within StoreProvider",
    );

    consoleErrorSpy.mockRestore();
  });
});
