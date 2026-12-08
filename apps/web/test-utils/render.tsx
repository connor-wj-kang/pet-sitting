import type { RenderOptions, RenderResult } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import type { ReactElement, ReactNode } from "react";

import { act, render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import type { LeadRole } from "@/lib/api";

import MotionProvider from "@/components/marketing/motion-provider";
import { LEAD_ROLE_EVENT } from "@/lib/scroll-to-id";

type RenderWithProvidersOptions = Omit<RenderOptions, "wrapper">;

type RenderWithProvidersResult = RenderResult & {
  user: UserEvent;
};

export const dispatchLeadRole = (role: LeadRole) => {
  act(() => {
    window.dispatchEvent(new CustomEvent(LEAD_ROLE_EVENT, { detail: role }));
  });
};

export const renderWithProviders = (
  ui: ReactElement,
  options: RenderWithProvidersOptions = {},
): RenderWithProvidersResult => {
  const user = userEvent.setup();

  const Wrapper = ({ children }: { children: ReactNode }) => {
    return <MotionProvider>{children}</MotionProvider>;
  };

  const renderResult = render(ui, {
    wrapper: Wrapper,
    ...options,
  });

  return {
    ...renderResult,
    user,
  };
};
