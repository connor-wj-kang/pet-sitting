"use client";

import type { FormEvent } from "react";

import {
  useSignInWithUsernamePassword,
  useSignUpWithUsernamePassword,
} from "@convex-dev/auth/methods/username-password/react";
import { api } from "@pet-sitting/backend/api-spec";
import {
  useConvexAuth,
  useConvexConnectionState,
  useQuery,
} from "convex/react";
import { ArrowRight, PawPrint, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { useAdminAuth } from "@/components/auth/admin-auth-context";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { useHydrated } from "@/hooks/use-hydrated";
import { getAdminErrorMessage } from "@/lib/formatters";

const SIGN_IN_TIMEOUT_MS = 20_000;
const SESSION_HANDSHAKE_TIMEOUT_MS = 12_000;

const raceWithTimeout = async <T,>(
  promise: Promise<T>,
  timeoutMs: number,
  timeoutMessage: string,
): Promise<T> => {
  let timeoutId: number | undefined;

  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timeoutId = window.setTimeout(() => {
      reject(new Error(timeoutMessage));
    }, timeoutMs);
  });

  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timeoutId !== undefined) {
      window.clearTimeout(timeoutId);
    }
  }
};

const formatSignInError = (
  userError:
    | { cause: unknown; error: "OTHER_ERROR" }
    | { error: "INVALID_CREDENTIALS" }
    | { error: "PASSWORD_HAS_SURROUNDING_WHITESPACE" }
    | { error: "PASSWORD_TOO_LONG"; maximumLength: number }
    | { error: "PASSWORD_TOO_SHORT"; minimumLength: number }
    | { error: "RATE_LIMITED"; retryAfterMs: number }
    | { error: "USER_NOT_FOUND" },
): string => {
  switch (userError.error) {
    case "INVALID_CREDENTIALS": {
      return "用户名或密码错误";
    }
    case "OTHER_ERROR": {
      return getAdminErrorMessage(
        userError.cause,
        "登录服务暂不可用，请检查网络连接后重试",
      );
    }
    case "PASSWORD_HAS_SURROUNDING_WHITESPACE": {
      return "密码首尾不能包含空格";
    }
    case "PASSWORD_TOO_LONG": {
      return `密码长度不能超过 ${String(userError.maximumLength)} 位`;
    }
    case "PASSWORD_TOO_SHORT": {
      return `密码至少需要 ${String(userError.minimumLength)} 位`;
    }
    case "RATE_LIMITED": {
      return `尝试过于频繁，请 ${String(Math.ceil(userError.retryAfterMs / 1000))} 秒后重试`;
    }
    case "USER_NOT_FOUND": {
      return "管理员账号不存在";
    }
    default: {
      userError satisfies never;
      return "登录失败，请检查输入信息";
    }
  }
};

const formatSignUpError = (
  userError:
    | { cause: unknown; error: "OTHER_ERROR" }
    | { error: "PASSWORD_HAS_SURROUNDING_WHITESPACE" }
    | { error: "PASSWORD_TOO_COMMON" }
    | { error: "PASSWORD_TOO_LONG"; maximumLength: number }
    | { error: "PASSWORD_TOO_SHORT"; minimumLength: number }
    | { error: "USERNAME_HAS_INVALID_CHARACTERS" }
    | { error: "USERNAME_HAS_SURROUNDING_WHITESPACE" }
    | { error: "USERNAME_TAKEN" }
    | { error: "USERNAME_TOO_LONG"; maximumLength: number }
    | { error: "USERNAME_TOO_SHORT"; minimumLength: number },
): string => {
  switch (userError.error) {
    case "OTHER_ERROR": {
      return getAdminErrorMessage(
        userError.cause,
        "初始化失败，可能已存在管理员账号，请刷新页面后登录",
      );
    }
    case "PASSWORD_HAS_SURROUNDING_WHITESPACE": {
      return "密码首尾不能包含空格";
    }
    case "PASSWORD_TOO_COMMON": {
      return "密码过于常见，请换用更复杂的密码";
    }
    case "PASSWORD_TOO_LONG": {
      return `密码长度不能超过 ${String(userError.maximumLength)} 位`;
    }
    case "PASSWORD_TOO_SHORT": {
      return `密码至少需要 ${String(userError.minimumLength)} 位`;
    }
    case "USERNAME_HAS_INVALID_CHARACTERS": {
      return "用户名包含不支持的字符";
    }
    case "USERNAME_HAS_SURROUNDING_WHITESPACE": {
      return "用户名首尾不能包含空格";
    }
    case "USERNAME_TAKEN": {
      return "该用户名已被占用";
    }
    case "USERNAME_TOO_LONG": {
      return `用户名长度不能超过 ${String(userError.maximumLength)} 位`;
    }
    case "USERNAME_TOO_SHORT": {
      return `用户名至少需要 ${String(userError.minimumLength)} 位`;
    }
    default: {
      userError satisfies never;
      return "初始化失败，请检查输入信息";
    }
  }
};

const LiveSignInForm = () => {
  const router = useRouter();
  const isHydrated = useHydrated();
  const { signOut } = useAdminAuth();
  const { isAuthenticated, isLoading } = useConvexAuth();
  const connectionState = useConvexConnectionState();
  const bootstrapStatus = useQuery(
    api.adminAuth.public.bootstrapStatus,
    isHydrated ? {} : "skip",
  );
  const { pending: signInPending, signIn } = useSignInWithUsernamePassword(
    api.auth,
  );
  const { pending: signUpPending, signUp } = useSignUpWithUsernamePassword(
    api.auth,
  );

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [errorMessage, setErrorMessage] = useState<null | string>(null);
  const [isCompletingSignIn, setCompletingSignIn] = useState(false);

  const needsSetup = bootstrapStatus?.needsSetup ?? false;
  const isSubmitting = signInPending || signUpPending || isCompletingSignIn;
  const isReconnecting =
    isHydrated &&
    !connectionState.isWebSocketConnected &&
    connectionState.connectionRetries > 0;

  useEffect(() => {
    if (isAuthenticated && !isLoading) {
      router.replace("/");
    }
  }, [isAuthenticated, isLoading, router]);

  useEffect(() => {
    if (!isCompletingSignIn || isAuthenticated) {
      return;
    }

    const timer = window.setTimeout(() => {
      setCompletingSignIn(false);
      void signOut();
      setErrorMessage(
        "登录成功但会话校验超时，请检查后端 CONVEX_CLOUD_ORIGIN 与 JWKS 连通性后重试",
      );
    }, SESSION_HANDSHAKE_TIMEOUT_MS);

    return () => {
      window.clearTimeout(timer);
    };
  }, [isAuthenticated, isCompletingSignIn, signOut]);

  if (isAuthenticated && !isLoading) {
    return (
      <div
        className="flex items-center gap-2 text-sm text-muted-foreground"
        role="status"
      >
        <Spinner aria-hidden="true" />
        <span>正在进入管理后台...</span>
      </div>
    );
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorMessage(null);

    try {
      if (needsSetup) {
        const result = await raceWithTimeout(
          signUp({ password, username }),
          SIGN_IN_TIMEOUT_MS,
          "初始化请求超时，请检查后端服务是否可正常访问",
        );

        if (result.status === "complete") {
          setCompletingSignIn(true);
          return;
        }

        setErrorMessage(formatSignUpError(result.userError));
        return;
      }

      const result = await raceWithTimeout(
        signIn({ password, username }),
        SIGN_IN_TIMEOUT_MS,
        "登录请求超时，请检查后端服务是否可正常访问",
      );

      if (result.status === "complete") {
        setCompletingSignIn(true);
        return;
      }

      setErrorMessage(formatSignInError(result.userError));
    } catch (error) {
      setCompletingSignIn(false);
      setErrorMessage(
        getAdminErrorMessage(error, "登录请求失败，请检查网络连接后重试"),
      );
    }
  };

  return (
    <Card className="w-full max-w-md">
      <CardHeader className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div
              className="
                flex size-9 items-center justify-center rounded-lg bg-primary
                text-primary-foreground
              "
            >
              <PawPrint aria-hidden="true" className="size-4" />
            </div>
            <div className="flex flex-col">
              <span className="text-sm font-semibold">喂宠到家</span>
              <span className="text-xs text-muted-foreground">
                运营管理后台
              </span>
            </div>
          </div>
          <Badge variant={needsSetup ? "default" : "secondary"}>
            <ShieldCheck aria-hidden="true" />
            {needsSetup ? "首次初始化" : "Convex Auth"}
          </Badge>
        </div>
        <div className="flex flex-col gap-1">
          <CardTitle className="text-xl">
            {needsSetup ? "初始化超级管理员账号" : "管理员登录"}
          </CardTitle>
          <CardDescription>
            {needsSetup
              ? "检测到当前环境尚未配置管理员账号，请创建首个超级管理员凭据。"
              : "请使用已授权的运营管理员用户名和密码登录工作台。"}
          </CardDescription>
        </div>
      </CardHeader>
      <CardContent>
        <form
          className="flex flex-col gap-5"
          onSubmit={(event) => {
            void handleSubmit(event);
          }}
        >
          {isReconnecting ? (
            <Alert>
              <AlertDescription>
                正在重连后端服务，请稍候或确认后端域名可正常访问。
              </AlertDescription>
            </Alert>
          ) : null}

          {errorMessage ? (
            <Alert variant="destructive">
              <AlertDescription>{errorMessage}</AlertDescription>
            </Alert>
          ) : null}

          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="admin-username">管理员用户名</FieldLabel>
              <Input
                autoComplete="username"
                disabled={isSubmitting}
                id="admin-username"
                name="username"
                onChange={(event) => {
                  setUsername(event.target.value);
                }}
                placeholder="例如：admin"
                required
                type="text"
                value={username}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="admin-password">登录密码</FieldLabel>
              <Input
                autoComplete={needsSetup ? "new-password" : "current-password"}
                disabled={isSubmitting}
                id="admin-password"
                name="password"
                onChange={(event) => {
                  setPassword(event.target.value);
                }}
                placeholder="请输入至少 8 位安全密码"
                required
                type="password"
                value={password}
              />
            </Field>
          </FieldGroup>

          <Button className="w-full" disabled={isSubmitting} type="submit">
            {isSubmitting ? (
              <Spinner aria-hidden="true" data-icon="inline-start" />
            ) : null}
            {isCompletingSignIn
              ? "正在进入管理后台..."
              : needsSetup
                ? "创建超级管理员并进入后台"
                : "登录管理后台"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
};

const SignInCard = () => {
  const { isMockMode } = useAdminAuth();

  return (
    <main
      className="
        flex min-h-screen w-full items-center justify-center bg-muted/40 p-4
      "
    >
      {isMockMode ? (
        <Card className="w-full max-w-md">
          <CardHeader className="flex flex-col gap-2">
            <CardTitle className="text-xl">演示模式已就绪</CardTitle>
            <CardDescription>
              当前未连接实时 Convex 后端，已自动启用本地演示会话。
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Link className={buttonVariants({ className: "w-full" })} href="/">
              进入运营概览
              <ArrowRight data-icon="inline-end" />
            </Link>
          </CardContent>
        </Card>
      ) : (
        <LiveSignInForm />
      )}
    </main>
  );
};

export default SignInCard;
