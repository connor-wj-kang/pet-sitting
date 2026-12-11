import { api } from "@pet-sitting/backend/api-spec";
import { act, screen } from "@testing-library/react";
import {
  useAction,
  useConvexConnectionState,
  useMutation,
  useQuery,
} from "convex/react";
import { makeFunctionReference } from "convex/server";
import { Component, useState } from "react";
import { describe, expect, test, vi } from "vitest";

import {
  createMockConvexClient,
  mockAction,
  mockMutation,
  mockQuery,
  mockQueryError,
  mockQueryResolver,
  renderWithProviders,
} from "@/test-utils/render";

const sampleMutation = makeFunctionReference<
  "mutation",
  { bookingId: string },
  { cancelled: boolean }
>("bookings:cancel");

const sampleAction = makeFunctionReference<
  "action",
  { target: string },
  { delivered: boolean }
>("notifications:send");

const HealthWidget = () => {
  const health = useQuery(api.health.check);
  const connection = useConvexConnectionState();

  return (
    <div>
      <span data-testid="health">{health?.status ?? "loading"}</span>
      <span data-testid="connection">
        {connection.isWebSocketConnected ? "connected" : "offline"}
      </span>
    </div>
  );
};

const MutationAndActionWidget = () => {
  const cancelBooking = useMutation(sampleMutation);
  const sendNotification = useAction(sampleAction);
  const [status, setStatus] = useState("idle");

  const handleCancel = async () => {
    const result = await cancelBooking({ bookingId: "bk_123" });
    setStatus(result.cancelled ? "cancelled" : "unchanged");
  };

  const handleNotify = async () => {
    const result = await sendNotification({ target: "ops@example.com" });
    setStatus(result.delivered ? "sent" : "failed");
  };

  return (
    <div>
      <span data-testid="op-status">{status}</span>
      <button
        onClick={() => {
          void handleCancel();
        }}
        type="button"
      >
        Cancel booking
      </button>
      <button
        onClick={() => {
          void handleNotify();
        }}
        type="button"
      >
        Send alert
      </button>
    </div>
  );
};

class QueryErrorBoundary extends Component<
  { children: React.ReactNode },
  { errorMessage: null | string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { errorMessage: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { errorMessage: error.message };
  }

  override render() {
    if (this.state.errorMessage) {
      return <span role="alert">{this.state.errorMessage}</span>;
    }

    return this.props.children;
  }
}

describe("typed Convex mock harness", () => {
  test("serves typed query fixtures and reacts to live updates", () => {
    const { convexClient } = renderWithProviders(<HealthWidget />, {
      convexMocks: [mockQuery(api.health.check, { status: "ok" })],
    });

    expect(screen.getByTestId("health")).toHaveTextContent("ok");
    expect(screen.getByTestId("connection")).toHaveTextContent("connected");

    act(() => {
      convexClient.clearQuery(api.health.check);
      convexClient.setConnectionState({ isWebSocketConnected: false });
    });

    expect(screen.getByTestId("health")).toHaveTextContent("loading");
    expect(screen.getByTestId("connection")).toHaveTextContent("offline");

    act(() => {
      convexClient.setQueryResolver(api.health.check, () => ({
        status: "ok" as const,
      }));
    });

    expect(screen.getByTestId("health")).toHaveTextContent("ok");
  });

  test("supports dynamic query resolvers via mockQueryResolver", () => {
    const resolver = vi.fn(() => ({ status: "ok" as const }));

    renderWithProviders(<HealthWidget />, {
      convexMocks: [mockQueryResolver(api.health.check, resolver)],
    });

    expect(screen.getByTestId("health")).toHaveTextContent("ok");
    expect(resolver).toHaveBeenCalled();
  });

  test("executes typed mutations and actions while recording calls", async () => {
    const { convexClient, user } = renderWithProviders(
      <MutationAndActionWidget />,
      {
        convexMocks: [
          mockMutation(sampleMutation, ({ bookingId }) => ({
            cancelled: bookingId === "bk_123",
          })),
          mockAction(sampleAction, ({ target }) => ({
            delivered: target.includes("@"),
          })),
        ],
      },
    );

    await user.click(screen.getByRole("button", { name: "Cancel booking" }));
    expect(await screen.findByTestId("op-status")).toHaveTextContent(
      "cancelled",
    );
    expect(convexClient.getMutationCalls(sampleMutation)).toEqual([
      { bookingId: "bk_123" },
    ]);

    await user.click(screen.getByRole("button", { name: "Send alert" }));
    expect(await screen.findByTestId("op-status")).toHaveTextContent("sent");
    expect(convexClient.getActionCalls(sampleAction)).toEqual([
      { target: "ops@example.com" },
    ]);
  });

  test("surfaces mocked query errors to React error boundaries", () => {
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    renderWithProviders(
      <QueryErrorBoundary>
        <HealthWidget />
      </QueryErrorBoundary>,
      {
        convexMocks: [
          mockQueryError(api.health.check, new Error("Backend unavailable")),
        ],
      },
    );

    expect(screen.getByRole("alert")).toHaveTextContent("Backend unavailable");
    consoleErrorSpy.mockRestore();
  });

  test("rejects unmocked mutations and actions in strict mode", async () => {
    const client = createMockConvexClient();

    await expect(
      client.mutation(sampleMutation, { bookingId: "bk_999" }),
    ).rejects.toThrow('Unmocked Convex mutation "bookings:cancel"');

    await expect(
      client.action(sampleAction, { target: "ops@example.com" }),
    ).rejects.toThrow('Unmocked Convex action "notifications:send"');
  });
});
