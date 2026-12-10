"use client";

import type { FormEvent } from "react";

import {
  useSignInWithUsernamePassword,
  useSignUpWithUsernamePassword,
} from "@convex-dev/auth/methods/username-password/react";
import { api } from "@pet-sitting/backend/api-spec";
import { useConvexAuth, useQuery } from "convex/react";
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
      return "登录服务暂不可用，请稍后重试";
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
      return "初始化失败，可能已存在管理员账号，请刷新页面后登录";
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
  const { isAuthenticated, isLoading } = useConvexAuth();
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

  const needsSetup = bootstrapStatus?.needsSetup ?? false;
  const isSubmitting = signInPending || signUpPending;

  useEffect(() => {
    if (isAuthenticated && !isLoading) {
      router.replace("/");
    }
  }, [isAuthenticated, isLoading, router]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorMessage(null);

    if (needsSetup) {
      const result = await signUp({ password, username });

      if (result.status === "complete") {
        router.replace("/");
        return;
      }

      setErrorMessage(formatSignUpError(result.userError));
      return;
    }

    const result = await signIn({ password, username });

    if (result.status === "complete") {
      router.replace("/");
      return;
    }

    setErrorMessage(formatSignInError(result.userError));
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
            {isSubmitting ? <Spinner data-icon="inline-start" /> : null}
            {needsSetup ? "创建超级管理员并进入后台" : "登录管理后台"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
};

const SignInCard = () => {
  const { isMockMode } = useAdminAuth();

  return (
    <div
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
    </div>
  );
};

export default SignInCard;
