"use client";

import type { ReactNode } from "react";

import { useConvexAuth } from "convex/react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { useAdminAuth } from "@/components/auth/admin-auth-context";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";

type AdminAuthGuardProps = {
  children: ReactNode;
};

const SESSION_VERIFY_TIMEOUT_MS = 12_000;

const LiveAdminAuthGuard = ({ children }: AdminAuthGuardProps) => {
  const router = useRouter();
  const { hasAuthToken, signOut } = useAdminAuth();
  const { isAuthenticated, isLoading } = useConvexAuth();
  const [isVerificationTimedOut, setVerificationTimedOut] = useState(false);

  const shouldRedirectToSignIn =
    !isLoading && !isAuthenticated && !hasAuthToken;
  const isWaitingForTokenHandshake =
    !isLoading && !isAuthenticated && hasAuthToken;

  useEffect(() => {
    if (shouldRedirectToSignIn) {
      router.replace("/signin");
    }
  }, [router, shouldRedirectToSignIn]);

  useEffect(() => {
    if (!isWaitingForTokenHandshake) {
      return;
    }

    const timer = window.setTimeout(() => {
      setVerificationTimedOut(true);
    }, SESSION_VERIFY_TIMEOUT_MS);

    return () => {
      window.clearTimeout(timer);
    };
  }, [isWaitingForTokenHandshake]);

  if (isAuthenticated) {
    return children;
  }

  const showRecovery = isVerificationTimedOut && isWaitingForTokenHandshake;

  const handleResetSession = async () => {
    setVerificationTimedOut(false);
    await signOut();
    router.replace("/signin");
  };

  return (
    <main
      className="
        flex min-h-screen w-full items-center justify-center bg-background p-4
      "
    >
      {showRecovery ? (
        <div className="flex w-full max-w-md flex-col gap-4">
          <Alert variant="destructive">
            <AlertDescription>
              管理员会话校验超时，请检查后端服务连通性或重新登录。
            </AlertDescription>
          </Alert>
          <Button
            onClick={() => {
              void handleResetSession();
            }}
            type="button"
          >
            重新登录
          </Button>
        </div>
      ) : (
        <div
          className="flex items-center gap-2 text-sm text-muted-foreground"
          role="status"
        >
          <Spinner aria-hidden="true" />
          <span>
            {shouldRedirectToSignIn
              ? "正在跳转至登录页..."
              : "正在验证管理员会话..."}
          </span>
        </div>
      )}
    </main>
  );
};

const AdminAuthGuard = ({ children }: AdminAuthGuardProps) => {
  const { isMockMode } = useAdminAuth();

  if (isMockMode) {
    return children;
  }

  return <LiveAdminAuthGuard>{children}</LiveAdminAuthGuard>;
};

export default AdminAuthGuard;
