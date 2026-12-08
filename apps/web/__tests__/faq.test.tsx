import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import Faq from "@/components/marketing/faq";
import { FAQS } from "@/lib/faq";
import { renderWithProviders } from "@/test-utils/render";

describe("Faq", () => {
  it("expands the first question by default and toggles items on click", async () => {
    const { user } = renderWithProviders(<Faq />);

    const firstQuestion = FAQS[0];
    const secondQuestion = FAQS[1];

    const firstButton = screen.getByRole("button", { name: firstQuestion.q });
    const secondButton = screen.getByRole("button", { name: secondQuestion.q });

    expect(firstButton).toHaveAttribute("aria-expanded", "true");
    expect(secondButton).toHaveAttribute("aria-expanded", "false");

    await user.click(secondButton);

    expect(firstButton).toHaveAttribute("aria-expanded", "false");
    expect(secondButton).toHaveAttribute("aria-expanded", "true");

    await user.click(secondButton);

    expect(secondButton).toHaveAttribute("aria-expanded", "false");
  });
});
