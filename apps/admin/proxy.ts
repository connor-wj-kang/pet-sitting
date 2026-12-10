import type { NextRequest } from "next/server";

import { NextResponse } from "next/server";

import { getConvexAuthNextjs, isLiveAuthEnabled } from "@/lib/convex-auth";

const AUTH_PAGES = new Set(["/signin"]);

const proxy = async (request: NextRequest): Promise<NextResponse> => {
  if (!isLiveAuthEnabled()) {
    return NextResponse.next();
  }

  const { convexAuthNextjsProxy, nextjsProxyRedirect } = getConvexAuthNextjs();
  const handler = convexAuthNextjsProxy(async (req, { isAuthenticated }) => {
    const isAuthPage = AUTH_PAGES.has(req.nextUrl.pathname);
    const authenticated = await isAuthenticated();

    if (!isAuthPage && !authenticated) {
      return nextjsProxyRedirect(req, "/signin");
    }

    if (isAuthPage && authenticated) {
      return nextjsProxyRedirect(req, "/");
    }

    return undefined;
  });

  return await handler(request);
};

export const config = {
  matcher: ["/((?!auth(?:/|$)|_next/static|_next/image|favicon.ico).*)"],
};

export default proxy;
