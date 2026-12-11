import type { NextRequest } from "next/server";

import { NextResponse } from "next/server";
import { beforeEach, describe, expect, test, vi } from "vitest";

const {
  convexAuthNextjsProxyMock,
  getConvexAuthNextjsMock,
  isLiveAuthEnabledMock,
  nextjsProxyRedirectMock,
} = vi.hoisted(() => ({
  convexAuthNextjsProxyMock: vi.fn(),
  getConvexAuthNextjsMock: vi.fn(),
  isLiveAuthEnabledMock: vi.fn<() => boolean>(),
  nextjsProxyRedirectMock: vi.fn(),
}));

vi.mock("@/lib/convex-auth", () => ({
  getConvexAuthNextjs: getConvexAuthNextjsMock,
  isLiveAuthEnabled: isLiveAuthEnabledMock,
}));

import proxy, { config } from "@/proxy";

const makeRequest = (pathname: string): NextRequest => {
  return {
    nextUrl: {
      pathname,
    },
  } as NextRequest;
};

describe("admin auth proxy", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    nextjsProxyRedirectMock.mockImplementation(
      (_request: NextRequest, destination: string) =>
        NextResponse.redirect(new URL(destination, "http://127.0.0.1:3002")),
    );
    getConvexAuthNextjsMock.mockReturnValue({
      convexAuthNextjsProxy: convexAuthNextjsProxyMock,
      nextjsProxyRedirect: nextjsProxyRedirectMock,
    });
  });

  test("bypasses auth checks and passes through when live auth is disabled", async () => {
    isLiveAuthEnabledMock.mockReturnValue(false);

    const response = await proxy(makeRequest("/orders"));

    expect(response.status).toBe(200);
    expect(getConvexAuthNextjsMock).not.toHaveBeenCalled();
  });

  test("redirects unauthenticated requests on protected routes to /signin", async () => {
    isLiveAuthEnabledMock.mockReturnValue(true);
    convexAuthNextjsProxyMock.mockImplementation(
      (
        handler: (
          req: NextRequest,
          ctx: { isAuthenticated: () => Promise<boolean> },
        ) => Promise<NextResponse | undefined>,
      ) =>
        async (req: NextRequest) =>
          (await handler(req, { isAuthenticated: async () => false })) ??
          NextResponse.next(),
    );

    const response = await proxy(makeRequest("/leads"));

    expect(nextjsProxyRedirectMock).toHaveBeenCalledWith(
      expect.objectContaining({ nextUrl: { pathname: "/leads" } }),
      "/signin",
    );
    expect(response.headers.get("location")).toBe(
      "http://127.0.0.1:3002/signin",
    );
  });

  test("redirects authenticated users away from /signin to /", async () => {
    isLiveAuthEnabledMock.mockReturnValue(true);
    convexAuthNextjsProxyMock.mockImplementation(
      (
        handler: (
          req: NextRequest,
          ctx: { isAuthenticated: () => Promise<boolean> },
        ) => Promise<NextResponse | undefined>,
      ) =>
        async (req: NextRequest) =>
          (await handler(req, { isAuthenticated: async () => true })) ??
          NextResponse.next(),
    );

    const response = await proxy(makeRequest("/signin"));

    expect(nextjsProxyRedirectMock).toHaveBeenCalledWith(
      expect.objectContaining({ nextUrl: { pathname: "/signin" } }),
      "/",
    );
    expect(response.headers.get("location")).toBe("http://127.0.0.1:3002/");
  });

  test("allows authenticated requests on protected routes and unauthenticated requests on /signin", async () => {
    isLiveAuthEnabledMock.mockReturnValue(true);

    convexAuthNextjsProxyMock.mockImplementationOnce(
      (
        handler: (
          req: NextRequest,
          ctx: { isAuthenticated: () => Promise<boolean> },
        ) => Promise<NextResponse | undefined>,
      ) =>
        async (req: NextRequest) =>
          (await handler(req, { isAuthenticated: async () => true })) ??
          NextResponse.next(),
    );
    const authedResponse = await proxy(makeRequest("/orders"));
    expect(authedResponse.status).toBe(200);

    convexAuthNextjsProxyMock.mockImplementationOnce(
      (
        handler: (
          req: NextRequest,
          ctx: { isAuthenticated: () => Promise<boolean> },
        ) => Promise<NextResponse | undefined>,
      ) =>
        async (req: NextRequest) =>
          (await handler(req, { isAuthenticated: async () => false })) ??
          NextResponse.next(),
    );
    const signInResponse = await proxy(makeRequest("/signin"));
    expect(signInResponse.status).toBe(200);
    expect(nextjsProxyRedirectMock).not.toHaveBeenCalled();
  });

  test("declares matcher excluding /auth, Next static assets, and favicon", () => {
    expect(config.matcher).toEqual([
      "/((?!auth(?:/|$)|_next/static|_next/image|favicon.ico).*)",
    ]);
  });
});
