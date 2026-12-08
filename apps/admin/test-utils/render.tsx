import type { RenderOptions, RenderResult } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import type { ReactElement, ReactNode } from "react";

import { render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import type { ConvexMockEntry, MockConvexClient } from "@/lib/convex-mock";
import type { AppState } from "@/stores/app-store";

import ConvexClientProvider from "@/components/convex-client-provider";
import { StoreProvider } from "@/components/store-provider";
import ThemeProvider from "@/components/theme-provider";
import { Toaster } from "@/components/ui/toast";
import { TooltipProvider } from "@/components/ui/tooltip";
import { createMockConvexClient } from "@/lib/convex-mock";

type RenderWithProvidersOptions = Omit<RenderOptions, "wrapper"> & {
  convexClient?: MockConvexClient;
  convexMocks?: readonly ConvexMockEntry[];
  initialStoreState?: Partial<AppState>;
  theme?: "dark" | "light" | "system";
};

type RenderWithProvidersResult = RenderResult & {
  convexClient: MockConvexClient;
  user: UserEvent;
};

export {
  createMockConvexClient,
  mockAction,
  mockMutation,
  mockQuery,
  mockQueryError,
  mockQueryResolver,
} from "@/lib/convex-mock";

export const renderWithProviders = (
  ui: ReactElement,
  options: RenderWithProvidersOptions = {},
): RenderWithProvidersResult => {
  const {
    convexClient: providedClient,
    convexMocks,
    initialStoreState,
    theme = "light",
    ...renderOptions
  } = options;
  const convexClient =
    providedClient ?? createMockConvexClient({ mocks: convexMocks });
  const user = userEvent.setup();

  const Wrapper = ({ children }: { children: ReactNode }) => {
    return (
      <ThemeProvider
        attribute="class"
        defaultTheme={theme}
        disableTransitionOnChange
        enableSystem={theme === "system"}
      >
        <ConvexClientProvider client={convexClient}>
          <StoreProvider initialState={initialStoreState}>
            <TooltipProvider>
              <Toaster>{children}</Toaster>
            </TooltipProvider>
          </StoreProvider>
        </ConvexClientProvider>
      </ThemeProvider>
    );
  };

  const renderResult = render(ui, {
    wrapper: Wrapper,
    ...renderOptions,
  });

  return {
    ...renderResult,
    convexClient,
    user,
  };
};
