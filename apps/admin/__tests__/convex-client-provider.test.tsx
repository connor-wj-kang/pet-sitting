import { api } from "@pet-sitting/backend/api-spec";
import { render, screen } from "@testing-library/react";
import { useConvex, useQuery } from "convex/react";
import { describe, expect, test } from "vitest";

import ConvexClientProvider from "@/components/convex-client-provider";
import { MOCK_CONVEX_URL } from "@/lib/convex-mock";

const ConvexUrlReader = () => {
  const convex = useConvex();

  return <span data-testid="convex-url">{convex.url}</span>;
};

const HealthStatusReader = () => {
  const health = useQuery(api.health.check);

  return <span data-testid="health-status">{health?.status ?? "loading"}</span>;
};

describe("ConvexClientProvider", () => {
  test("provides a ConvexReactClient when url is configured", () => {
    render(
      <ConvexClientProvider url="https://test-convex.example.com">
        <ConvexUrlReader />
      </ConvexClientProvider>,
    );

    expect(screen.getByTestId("convex-url")).toHaveTextContent(
      "https://test-convex.example.com",
    );
  });

  test("mounts default mock fixtures when mock mode is enabled", () => {
    render(
      <ConvexClientProvider mock>
        <ConvexUrlReader />
        <HealthStatusReader />
      </ConvexClientProvider>,
    );

    expect(screen.getByTestId("convex-url")).toHaveTextContent(MOCK_CONVEX_URL);
    expect(screen.getByTestId("health-status")).toHaveTextContent("ok");
  });

  test("mounts an offline ConvexProvider fallback when no URL is configured", () => {
    render(
      <ConvexClientProvider>
        <ConvexUrlReader />
        <HealthStatusReader />
      </ConvexClientProvider>,
    );

    expect(screen.getByTestId("convex-url")).toHaveTextContent(MOCK_CONVEX_URL);
    expect(screen.getByTestId("health-status")).toHaveTextContent("loading");
  });
});
