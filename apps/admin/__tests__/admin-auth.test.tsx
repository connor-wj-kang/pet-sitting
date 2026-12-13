import type * as ConvexReactModule from "convex/react";
import type { ReactNode } from "react";

import { api } from "@pet-sitting/backend/api-spec";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ConvexError } from "convex/values";
import { beforeEach, describe, expect, test, vi } from "vitest";

import type * as AdminAuthContextModule from "@/components/auth/admin-auth-context";

const {
  convexAuthMock,
  convexConnectionStateMock,
  convexQueryMock,
  replaceMock,
  signInMock,
  signOutMock,
  signUpMock,
  useAdminAuthMock,
} = vi.hoisted(() => ({
  convexAuthMock:
    vi.fn<() => { isAuthenticated: boolean; isLoading: boolean }>(),
  convexConnectionStateMock:
    vi.fn<() => { connectionRetries: number; isWebSocketConnected: boolean }>(),
  convexQueryMock: vi.fn(),
  replaceMock: vi.fn(),
  signInMock: vi.fn(),
  signOutMock: vi.fn<() => Promise<void>>(),
  signUpMock: vi.fn(),
  useAdminAuthMock: vi.fn<
    () => {
      hasAuthToken: boolean;
      isMockMode: boolean;
      signOut: () => Promise<void>;
    }
  >(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    replace: replaceMock,
  }),
}));

vi.mock("convex/react", async (importOriginal) => {
  const actual = await importOriginal<typeof ConvexReactModule>();

  return {
    ...actual,
    useConvexAuth: convexAuthMock,
    useConvexConnectionState: convexConnectionStateMock,
    useQuery: convexQueryMock,
  };
});

vi.mock("@convex-dev/auth/methods/username-password/react", () => ({
  useSignInWithUsernamePassword: () => ({
    pending: false,
    signIn: signInMock,
  }),
  useSignUpWithUsernamePassword: () => ({
    pending: false,
    signUp: signUpMock,
  }),
}));

vi.mock("@/components/auth/admin-auth-context", async (importOriginal) => {
  const actual = await importOriginal<typeof AdminAuthContextModule>();

  return {
    ...actual,
    useAdminAuth: useAdminAuthMock,
  };
});

import AdminAuthGuard from "@/components/auth/admin-auth-guard";
import LiveConvexAuthProvider from "@/components/auth/live-convex-auth-provider";
import SignInCard from "@/components/auth/sign-in-card";
import { createMockConvexClient } from "@/lib/convex-mock";

const GuardedContent = () => {
  return <h1>受保护运营页面</h1>;
};

describe("AdminAuthGuard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    signOutMock.mockResolvedValue(undefined);
    useAdminAuthMock.mockReturnValue({
      hasAuthToken: false,
      isMockMode: false,
      signOut: signOutMock,
    });
    convexAuthMock.mockReturnValue({
      isAuthenticated: false,
      isLoading: false,
    });
    convexConnectionStateMock.mockReturnValue({
      connectionRetries: 0,
      isWebSocketConnected: true,
    });
    convexQueryMock.mockReturnValue({ needsSetup: false });
  });

  test("renders children immediately in mock mode without redirecting", () => {
    useAdminAuthMock.mockReturnValue({
      hasAuthToken: false,
      isMockMode: true,
      signOut: signOutMock,
    });

    render(
      <AdminAuthGuard>
        <GuardedContent />
      </AdminAuthGuard>,
    );

    expect(
      screen.getByRole("heading", { level: 1, name: "受保护运营页面" }),
    ).toBeVisible();
    expect(replaceMock).not.toHaveBeenCalled();
  });

  test("shows verification status while live auth is loading", () => {
    convexAuthMock.mockReturnValue({
      isAuthenticated: false,
      isLoading: true,
    });

    render(
      <AdminAuthGuard>
        <GuardedContent />
      </AdminAuthGuard>,
    );

    expect(screen.getByRole("status")).toHaveTextContent(
      "正在验证管理员会话...",
    );
    expect(
      screen.queryByRole("heading", { name: "受保护运营页面" }),
    ).not.toBeInTheDocument();
    expect(replaceMock).not.toHaveBeenCalled();
  });

  test("redirects unauthenticated live visitors without tokens to /signin", async () => {
    render(
      <AdminAuthGuard>
        <GuardedContent />
      </AdminAuthGuard>,
    );

    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith("/signin");
    });
    expect(
      screen.queryByRole("heading", { name: "受保护运营页面" }),
    ).not.toBeInTheDocument();
  });

  test("waits during token handshake and offers recovery if verification times out", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({
      advanceTimers: vi.advanceTimersByTime.bind(vi),
    });

    useAdminAuthMock.mockReturnValue({
      hasAuthToken: true,
      isMockMode: false,
      signOut: signOutMock,
    });

    render(
      <AdminAuthGuard>
        <GuardedContent />
      </AdminAuthGuard>,
    );

    expect(screen.getByRole("status")).toHaveTextContent(
      "正在验证管理员会话...",
    );
    expect(replaceMock).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_100);
    });

    expect(
      screen.getByText("管理员会话校验超时，请检查后端服务连通性或重新登录。"),
    ).toBeVisible();

    await user.click(screen.getByRole("button", { name: "重新登录" }));

    expect(signOutMock).toHaveBeenCalledTimes(1);
    expect(replaceMock).toHaveBeenCalledWith("/signin");
  });

  test("renders protected children once authenticated", () => {
    useAdminAuthMock.mockReturnValue({
      hasAuthToken: true,
      isMockMode: false,
      signOut: signOutMock,
    });
    convexAuthMock.mockReturnValue({
      isAuthenticated: true,
      isLoading: false,
    });

    render(
      <AdminAuthGuard>
        <GuardedContent />
      </AdminAuthGuard>,
    );

    expect(
      screen.getByRole("heading", { level: 1, name: "受保护运营页面" }),
    ).toBeVisible();
    expect(replaceMock).not.toHaveBeenCalled();
  });
});

describe("SignInCard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    signOutMock.mockResolvedValue(undefined);
    useAdminAuthMock.mockReturnValue({
      hasAuthToken: false,
      isMockMode: false,
      signOut: signOutMock,
    });
    convexAuthMock.mockReturnValue({
      isAuthenticated: false,
      isLoading: false,
    });
    convexConnectionStateMock.mockReturnValue({
      connectionRetries: 0,
      isWebSocketConnected: true,
    });
    convexQueryMock.mockReturnValue({ needsSetup: false });
  });

  test("renders mock demo card when mock mode is active", () => {
    useAdminAuthMock.mockReturnValue({
      hasAuthToken: false,
      isMockMode: true,
      signOut: signOutMock,
    });

    render(<SignInCard />);

    expect(screen.getByText("演示模式已就绪")).toBeVisible();
    expect(screen.getByRole("link", { name: "进入运营概览" })).toHaveAttribute(
      "href",
      "/",
    );
  });

  test("surfaces invalid credential errors and unexpected thrown errors during live sign-in", async () => {
    const user = userEvent.setup();

    signInMock.mockResolvedValueOnce({
      status: "error",
      userError: { error: "INVALID_CREDENTIALS" },
    });

    render(<SignInCard />);

    await user.type(screen.getByLabelText("管理员用户名"), "admin");
    await user.type(screen.getByLabelText("登录密码"), "wrongpass");
    await user.click(screen.getByRole("button", { name: "登录管理后台" }));

    expect(await screen.findByText("用户名或密码错误")).toBeVisible();

    signInMock.mockResolvedValueOnce({
      status: "error",
      userError: {
        cause: new ConvexError("管理员账号已被停用，无法登录"),
        error: "OTHER_ERROR",
      },
    });
    await user.click(screen.getByRole("button", { name: "登录管理后台" }));

    expect(
      await screen.findByText("管理员账号已被停用，无法登录"),
    ).toBeVisible();

    signInMock.mockRejectedValueOnce(new Error("网络连接已断开"));
    await user.click(screen.getByRole("button", { name: "登录管理后台" }));

    expect(await screen.findByText("网络连接已断开")).toBeVisible();
  });

  test("waits for authenticated session after complete sign-in and recovers on handshake timeout", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({
      advanceTimers: vi.advanceTimersByTime.bind(vi),
    });

    signInMock.mockResolvedValueOnce({
      status: "complete",
    });

    render(<SignInCard />);

    await user.type(screen.getByLabelText("管理员用户名"), "admin");
    await user.type(screen.getByLabelText("登录密码"), "Str0ng!Pass2026");
    await user.click(screen.getByRole("button", { name: "登录管理后台" }));

    expect(
      await screen.findByRole("button", { name: "正在进入管理后台..." }),
    ).toBeDisabled();
    expect(replaceMock).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_100);
    });

    expect(
      screen.getByText(
        "登录成功但会话校验超时，请检查后端 CONVEX_CLOUD_ORIGIN 与 JWKS 连通性后重试",
      ),
    ).toBeVisible();
    expect(signOutMock).toHaveBeenCalledTimes(1);
  });

  test("redirects authenticated users away from /signin and shows reconnecting warning on retries", async () => {
    convexConnectionStateMock.mockReturnValue({
      connectionRetries: 2,
      isWebSocketConnected: false,
    });

    const { rerender } = render(<SignInCard />);

    expect(
      screen.getByText("正在重连后端服务，请稍候或确认后端域名可正常访问。"),
    ).toBeVisible();

    convexAuthMock.mockReturnValue({
      isAuthenticated: true,
      isLoading: false,
    });

    rerender(<SignInCard />);

    expect(screen.getByRole("status")).toHaveTextContent("正在进入管理后台...");
    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith("/");
    });
  });

  test("handles first-time super admin setup errors cleanly", async () => {
    const user = userEvent.setup();

    convexQueryMock.mockReturnValue({ needsSetup: true });
    signUpMock.mockResolvedValueOnce({
      status: "error",
      userError: { error: "PASSWORD_TOO_COMMON" },
    });

    render(<SignInCard />);

    expect(screen.getByText("初始化超级管理员账号")).toBeVisible();
    await user.type(screen.getByLabelText("管理员用户名"), "admin");
    await user.type(screen.getByLabelText("登录密码"), "password123");
    await user.click(
      screen.getByRole("button", { name: "创建超级管理员并进入后台" }),
    );

    expect(
      await screen.findByText("密码过于常见，请换用更复杂的密码"),
    ).toBeVisible();
  });
});

describe("LiveConvexAuthProvider", () => {
  test("mounts ConvexAuthProvider directly with a provided Convex client", () => {
    const mockClient = createMockConvexClient({
      mocks: [
        (client) => {
          client.setQuery(api.auth.isAuthenticated, false);
        },
      ],
      strict: false,
    });

    const Child = ({ children }: { children?: ReactNode }) => {
      return <div data-testid="live-child">{children}</div>;
    };

    render(
      <LiveConvexAuthProvider client={mockClient}>
        <Child>已直连后端</Child>
      </LiveConvexAuthProvider>,
    );

    expect(screen.getByTestId("live-child")).toHaveTextContent("已直连后端");
  });

  test("throws a clear error when rendered without a client or configured URL", () => {
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);

    try {
      expect(() =>
        render(
          <LiveConvexAuthProvider>
            <span>missing</span>
          </LiveConvexAuthProvider>,
        ),
      ).toThrow(
        "NEXT_PUBLIC_CONVEX_URL must be configured to use LiveConvexAuthProvider.",
      );
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });
});
