import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import Home from "@/app/page";
import { renderWithProviders } from "@/test-utils/render";

describe("Home", () => {
  it("renders all marketing sections and primary call to action", () => {
    renderWithProviders(<Home />);

    expect(
      screen.getByRole("heading", { level: 1, name: "喂宠到家" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 2, name: "反向竞价，你来做主" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 2, name: "入户服务，先把信任做实" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", {
        level: 2,
        name: "覆盖各省各市已开通小区",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", {
        level: 2,
        name: "留下联系方式，我们帮你开通",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 2, name: "先把关键顾虑说清楚" }),
    ).toBeInTheDocument();
  });
});
