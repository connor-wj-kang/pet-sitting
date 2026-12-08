import type { ConnectionState } from "convex/browser";
import type { MutationOptions, Watch, WatchQueryOptions } from "convex/react";
import type {
  ArgsAndOptions,
  DefaultFunctionArgs,
  FunctionArgs,
  FunctionReference,
  FunctionReference_future,
  FunctionReturnType,
  OptionalRestArgs,
} from "convex/server";

import { ConvexReactClient } from "convex/react";
import { getFunctionName } from "convex/server";

export const MOCK_CONVEX_URL = "https://mock.convex.local";

export type ConvexMockEntry = (client: MockConvexClient) => void;
type AnyActionRef =
  FunctionReference<"action"> | FunctionReference_future<"action">;
type AnyMutationRef =
  FunctionReference<"mutation"> | FunctionReference_future<"mutation">;

type AnyQueryRef =
  FunctionReference<"query"> | FunctionReference_future<"query">;

type BrowserConvexMockWindow = Window & {
  __CONVEX_MOCK_OVERRIDES__?: {
    queries?: Record<string, unknown>;
  };
};

type MockConvexClientOptions = {
  mocks?: readonly ConvexMockEntry[];
  strict?: boolean;
  url?: string;
};

type QueryEntry =
  | {
      error: Error;
      kind: "error";
    }
  | {
      kind: "resolver";
      resolver: (args: Record<string, unknown>) => unknown;
    }
  | {
      kind: "value";
      value: unknown;
    };

const defaultConnectionState: ConnectionState = {
  connectionCount: 1,
  connectionRetries: 0,
  hasEverConnected: true,
  hasInflightRequests: false,
  inflightActions: 0,
  inflightMutations: 0,
  isWebSocketConnected: true,
  timeOfOldestInflightRequest: null,
};

const getBrowserQueryOverride = (
  functionName: string,
): { found: boolean; value: unknown } => {
  if (typeof window === "undefined") {
    return { found: false, value: undefined };
  }

  const overrides = (window as BrowserConvexMockWindow)
    .__CONVEX_MOCK_OVERRIDES__?.queries;

  if (!overrides || !Object.hasOwn(overrides, functionName)) {
    return { found: false, value: undefined };
  }

  return { found: true, value: overrides[functionName] };
};

export class MockConvexClient extends ConvexReactClient {
  private readonly actionCalls = new Map<string, Record<string, unknown>[]>();
  private readonly actionHandlers = new Map<
    string,
    (args: Record<string, unknown>) => Promise<unknown> | unknown
  >();
  private readonly connectionListeners = new Set<
    (state: ConnectionState) => void
  >();
  private currentConnectionState: ConnectionState = {
    ...defaultConnectionState,
  };
  private readonly mutationCalls = new Map<string, Record<string, unknown>[]>();
  private readonly mutationHandlers = new Map<
    string,
    (args: Record<string, unknown>) => Promise<unknown> | unknown
  >();
  private readonly queryEntries = new Map<string, QueryEntry>();
  private readonly queryListeners = new Map<string, Set<() => void>>();
  private readonly strict: boolean;

  constructor(options?: MockConvexClientOptions) {
    super(options?.url ?? MOCK_CONVEX_URL, { logger: false });
    this.strict = options?.strict ?? true;

    if (options?.mocks) {
      for (const register of options.mocks) {
        register(this);
      }
    }
  }

  override action<Action extends AnyActionRef>(
    action: Action,
    ...args: OptionalRestArgs<Action>
  ): Promise<FunctionReturnType<Action>> {
    const functionName = getFunctionName(action);
    const callArgs = (args[0] ?? {}) as Record<string, unknown>;
    const existingCalls = this.actionCalls.get(functionName) ?? [];

    existingCalls.push(callArgs);
    this.actionCalls.set(functionName, existingCalls);

    const handler = this.actionHandlers.get(functionName);

    if (!handler) {
      if (this.strict) {
        return Promise.reject(
          new Error(
            `Unmocked Convex action "${functionName}". Register a handler with mockAction(api.<module>.<fn>, handler).`,
          ),
        );
      }

      return Promise.resolve(undefined as FunctionReturnType<Action>);
    }

    return Promise.resolve(handler(callArgs) as FunctionReturnType<Action>);
  }

  override clearAuth(): void {
    return;
  }

  clearQuery<Query extends AnyQueryRef>(query: Query): this {
    const functionName = getFunctionName(query);

    this.queryEntries.delete(functionName);
    this.notifyQueryListeners(functionName);

    return this;
  }

  override close(): Promise<void> {
    this.queryListeners.clear();
    this.connectionListeners.clear();

    return Promise.resolve();
  }

  override connectionState(): ConnectionState {
    return this.currentConnectionState;
  }

  getActionCalls<Action extends AnyActionRef>(
    action: Action,
  ): readonly FunctionArgs<Action>[] {
    const functionName = getFunctionName(action);

    return this.actionCalls.get(functionName) ?? [];
  }

  getMutationCalls<Mutation extends AnyMutationRef>(
    mutation: Mutation,
  ): readonly FunctionArgs<Mutation>[] {
    const functionName = getFunctionName(mutation);

    return this.mutationCalls.get(functionName) ?? [];
  }

  invalidateQueries(query?: AnyQueryRef): void {
    if (query) {
      this.notifyQueryListeners(getFunctionName(query));
      return;
    }

    for (const functionName of this.queryListeners.keys()) {
      this.notifyQueryListeners(functionName);
    }
  }

  override mutation<Mutation extends AnyMutationRef>(
    mutation: Mutation,
    ...argsAndOptions: ArgsAndOptions<
      Mutation,
      MutationOptions<FunctionArgs<Mutation>>
    >
  ): Promise<FunctionReturnType<Mutation>> {
    const functionName = getFunctionName(mutation);
    const callArgs = (argsAndOptions[0] ?? {}) as Record<string, unknown>;
    const existingCalls = this.mutationCalls.get(functionName) ?? [];

    existingCalls.push(callArgs);
    this.mutationCalls.set(functionName, existingCalls);

    const handler = this.mutationHandlers.get(functionName);

    if (!handler) {
      if (this.strict) {
        return Promise.reject(
          new Error(
            `Unmocked Convex mutation "${functionName}". Register a handler with mockMutation(api.<module>.<fn>, handler).`,
          ),
        );
      }

      return Promise.resolve(undefined as FunctionReturnType<Mutation>);
    }

    return Promise.resolve(handler(callArgs) as FunctionReturnType<Mutation>);
  }

  override query<Query extends AnyQueryRef>(
    query: Query,
    ...args: OptionalRestArgs<Query>
  ): Promise<FunctionReturnType<Query>> {
    const functionName = getFunctionName(query);
    const callArgs = (args[0] ?? {}) as Record<string, unknown>;

    try {
      const result = this.resolveQueryResult(functionName, callArgs);

      return Promise.resolve(result as FunctionReturnType<Query>);
    } catch (error) {
      return Promise.reject(
        error instanceof Error ? error : new Error(String(error)),
      );
    }
  }

  setAction<Action extends AnyActionRef>(
    action: Action,
    handler: (
      args: FunctionArgs<NoInfer<Action>>,
    ) =>
      | FunctionReturnType<NoInfer<Action>>
      | Promise<FunctionReturnType<NoInfer<Action>>>,
  ): this {
    this.actionHandlers.set(getFunctionName(action), handler);

    return this;
  }

  override setAuth(): void {
    return;
  }

  setConnectionState(partial: Partial<ConnectionState>): this {
    this.currentConnectionState = {
      ...this.currentConnectionState,
      ...partial,
    };

    for (const listener of this.connectionListeners) {
      listener(this.currentConnectionState);
    }

    return this;
  }

  setMutation<Mutation extends AnyMutationRef>(
    mutation: Mutation,
    handler: (
      args: FunctionArgs<NoInfer<Mutation>>,
    ) =>
      | FunctionReturnType<NoInfer<Mutation>>
      | Promise<FunctionReturnType<NoInfer<Mutation>>>,
  ): this {
    this.mutationHandlers.set(getFunctionName(mutation), handler);

    return this;
  }

  setQuery<Query extends AnyQueryRef>(
    query: Query,
    value: FunctionReturnType<Query> | undefined,
  ): this {
    const functionName = getFunctionName(query);

    this.queryEntries.set(functionName, {
      kind: "value",
      value,
    });
    this.notifyQueryListeners(functionName);

    return this;
  }

  setQueryError<Query extends AnyQueryRef>(query: Query, error: Error): this {
    const functionName = getFunctionName(query);

    this.queryEntries.set(functionName, {
      error,
      kind: "error",
    });
    this.notifyQueryListeners(functionName);

    return this;
  }

  setQueryResolver<Args extends DefaultFunctionArgs, ReturnType>(
    query: FunctionReference<"query", "public", Args, ReturnType>,
    resolver: (args: Args) => ReturnType | undefined,
  ): this {
    const functionName = getFunctionName(query);

    this.queryEntries.set(functionName, {
      kind: "resolver",
      resolver: resolver as (args: Record<string, unknown>) => unknown,
    });
    this.notifyQueryListeners(functionName);

    return this;
  }

  override subscribeToConnectionState(
    callback: (connectionState: ConnectionState) => void,
  ): () => void {
    this.connectionListeners.add(callback);

    return () => {
      this.connectionListeners.delete(callback);
    };
  }

  override watchQuery<Query extends AnyQueryRef>(
    query: Query,
    ...argsAndOptions: ArgsAndOptions<Query, WatchQueryOptions>
  ): Watch<FunctionReturnType<Query>> {
    const functionName = getFunctionName(query);
    const callArgs = (argsAndOptions[0] ?? {}) as Record<string, unknown>;

    return {
      journal: () => undefined,
      localQueryResult: () => this.resolveQueryResult(functionName, callArgs),
      onUpdate: (callback: () => void) => {
        const listeners =
          this.queryListeners.get(functionName) ?? new Set<() => void>();

        listeners.add(callback);
        this.queryListeners.set(functionName, listeners);

        return () => {
          const currentListeners = this.queryListeners.get(functionName);

          currentListeners?.delete(callback);

          if (currentListeners?.size === 0) {
            this.queryListeners.delete(functionName);
          }
        };
      },
    };
  }

  private notifyQueryListeners(functionName: string): void {
    const listeners = this.queryListeners.get(functionName);

    if (!listeners) {
      return;
    }

    for (const listener of listeners) {
      listener();
    }
  }

  private resolveQueryResult(
    functionName: string,
    args: Record<string, unknown>,
  ): unknown {
    const browserOverride = getBrowserQueryOverride(functionName);

    if (browserOverride.found) {
      return browserOverride.value;
    }

    const entry = this.queryEntries.get(functionName);

    if (!entry) {
      return undefined;
    }

    if (entry.kind === "error") {
      throw entry.error;
    }

    if (entry.kind === "resolver") {
      return entry.resolver(args);
    }

    return entry.value;
  }
}

export const createMockConvexClient = (
  options?: MockConvexClientOptions,
): MockConvexClient => {
  return new MockConvexClient(options);
};

export const mockQuery = <Query extends AnyQueryRef>(
  query: Query,
  value: FunctionReturnType<Query> | undefined,
): ConvexMockEntry => {
  return (client) => {
    client.setQuery(query, value);
  };
};

export const mockQueryResolver = <Args extends DefaultFunctionArgs, ReturnType>(
  query: FunctionReference<"query", "public", Args, ReturnType>,
  resolver: (args: Args) => ReturnType | undefined,
): ConvexMockEntry => {
  return (client) => {
    client.setQueryResolver(query, resolver);
  };
};

export const mockQueryError = <Query extends AnyQueryRef>(
  query: Query,
  error: Error,
): ConvexMockEntry => {
  return (client) => {
    client.setQueryError(query, error);
  };
};

export const mockMutation = <Mutation extends AnyMutationRef>(
  mutation: Mutation,
  handler: (
    args: FunctionArgs<NoInfer<Mutation>>,
  ) =>
    | FunctionReturnType<NoInfer<Mutation>>
    | Promise<FunctionReturnType<NoInfer<Mutation>>>,
): ConvexMockEntry => {
  return (client) => {
    client.setMutation(mutation, handler);
  };
};

export const mockAction = <Action extends AnyActionRef>(
  action: Action,
  handler: (
    args: FunctionArgs<NoInfer<Action>>,
  ) =>
    | FunctionReturnType<NoInfer<Action>>
    | Promise<FunctionReturnType<NoInfer<Action>>>,
): ConvexMockEntry => {
  return (client) => {
    client.setAction(action, handler);
  };
};
