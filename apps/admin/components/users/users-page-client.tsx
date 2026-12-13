"use client";

import type { FunctionReturnType } from "convex/server";
import type { FormEvent } from "react";

import { api } from "@pet-sitting/backend/api-spec";
import { useMutation, usePaginatedQuery } from "convex/react";
import {
  AlertCircle,
  Ban,
  RotateCcw,
  Search,
  Settings2,
  UserCheck,
  Users,
  X,
} from "lucide-react";
import { useState } from "react";

import PageHeader from "@/components/shared/page-header";
import PaginationFooter from "@/components/shared/pagination-footer";
import ReasonDialog from "@/components/shared/reason-dialog";
import StatusBadge from "@/components/shared/status-badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "@/components/ui/toast";
import { useHydrated } from "@/hooks/use-hydrated";
import {
  formatDateTime,
  getAdminErrorMessage,
  getStatusLabel,
} from "@/lib/formatters";

type UserItem = FunctionReturnType<typeof api.users.admin.list>["page"][number];

type UserManageFormProps = {
  onClose: () => void;
  user: UserItem;
};

type UserPrimaryRole = "OWNER" | "SITTER";

type UserStatusFilter = "ACTIVE" | "ALL" | "DISABLED";

const PRIMARY_ROLE_ITEMS: readonly {
  label: string;
  value: UserPrimaryRole;
}[] = [
  { label: "宠主端（默认首页预约）", value: "OWNER" },
  { label: "宠护师端（默认接单大厅）", value: "SITTER" },
];

const isUserPrimaryRole = (value: unknown): value is UserPrimaryRole => {
  return value === "OWNER" || value === "SITTER";
};

const getEffectiveIsSitter = (user: UserItem): boolean => {
  if (user.isSitter !== undefined) {
    return user.isSitter;
  }

  return user.studentVerified || user.studentStatus === "PENDING";
};

const getEffectivePrimaryRole = (user: UserItem): UserPrimaryRole => {
  return user.primaryRole ?? "OWNER";
};

const MAX_DISABLE_REASON_LENGTH = 200;
const MAX_EARLY_BIRD_QUOTA = 100;
const MIN_EARLY_BIRD_QUOTA = 1;
const PAGE_SIZE = 20;

const USER_TABS: readonly {
  label: string;
  value: UserStatusFilter;
}[] = [
  { label: "全部", value: "ALL" },
  { label: "正常", value: "ACTIVE" },
  { label: "已停用", value: "DISABLED" },
];

const isUserStatusFilter = (value: unknown): value is UserStatusFilter => {
  return USER_TABS.some((tab) => tab.value === value);
};

const UserManageForm = ({ onClose, user }: UserManageFormProps) => {
  const updateEarlyBird = useMutation(api.users.admin.updateEarlyBird);
  const updateRole = useMutation(api.users.admin.updateRole);
  const [earlyBirdEnabled, setEarlyBirdEnabled] = useState(user.earlyBird);
  const [quotaInput, setQuotaInput] = useState(String(user.earlyBirdQuota));
  const [isSitter, setIsSitter] = useState(getEffectiveIsSitter(user));
  const [primaryRole, setPrimaryRole] = useState<UserPrimaryRole>(
    getEffectivePrimaryRole(user),
  );
  const [errorMessage, setErrorMessage] = useState<null | string>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isSavingRole, setIsSavingRole] = useState(false);

  const handleSaveRole = async () => {
    setErrorMessage(null);
    setIsSavingRole(true);

    try {
      await updateRole({
        id: user._id,
        isSitter,
        primaryRole,
      });

      toast.add({
        description: `已将「${user.name}」的默认启动端更新为${primaryRole === "SITTER" ? "宠护师端" : "宠主端"}。`,
        title: "用户端角色已保存",
        type: "success",
      });
    } catch (error) {
      setErrorMessage(getAdminErrorMessage(error, "保存用户端角色失败"));
    } finally {
      setIsSavingRole(false);
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const trimmedQuota = quotaInput.trim();
    const parsedQuota = /^\d+$/.test(trimmedQuota)
      ? Number.parseInt(trimmedQuota, 10)
      : Number.NaN;

    if (
      !Number.isInteger(parsedQuota) ||
      parsedQuota < MIN_EARLY_BIRD_QUOTA ||
      parsedQuota > MAX_EARLY_BIRD_QUOTA
    ) {
      setErrorMessage(
        `早鸟免佣配额需为 ${String(MIN_EARLY_BIRD_QUOTA)}–${String(MAX_EARLY_BIRD_QUOTA)} 之间的整数`,
      );
      return;
    }

    setErrorMessage(null);
    setIsSaving(true);

    try {
      await updateEarlyBird({
        enabled: earlyBirdEnabled,
        id: user._id,
        quota: parsedQuota,
      });

      toast.add({
        description: `已更新「${user.name}」的早鸟 0 佣金配置（${earlyBirdEnabled ? "已开启" : "已关闭"}，配额 ${String(parsedQuota)} 单）。`,
        title: "早鸟配置已保存",
        type: "success",
      });
      onClose();
    } catch (error) {
      setErrorMessage(getAdminErrorMessage(error, "保存早鸟配置失败"));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      noValidate
      onSubmit={(event) => {
        void handleSubmit(event);
      }}
    >
      <div className="flex flex-1 flex-col gap-5 overflow-y-auto px-4 pb-4">
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={user.accountStatus} />
          <Badge
            variant={
              getEffectivePrimaryRole(user) === "SITTER"
                ? "default"
                : "secondary"
            }
          >
            {getEffectivePrimaryRole(user) === "SITTER"
              ? "默认宠护师端"
              : "默认宠主端"}
          </Badge>
          {user.ownerVerified ? (
            <Badge variant="secondary">已认证宠主</Badge>
          ) : (
            <Badge variant="outline">未实名宠主</Badge>
          )}
          <StatusBadge
            label={`学籍：${getStatusLabel(user.studentStatus)}`}
            status={user.studentStatus}
          />
        </div>

        <dl className="grid grid-cols-2 gap-4 text-sm">
          <div className="flex flex-col gap-1">
            <dt className="text-xs text-muted-foreground">用户 ID</dt>
            <dd className="font-mono text-xs break-all">{user._id}</dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="text-xs text-muted-foreground">手机号（脱敏）</dt>
            <dd className="font-mono">{user.phoneMask || "—"}</dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="text-xs text-muted-foreground">就读院校</dt>
            <dd>{user.school || "—"}</dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="text-xs text-muted-foreground">综合评分</dt>
            <dd className="tabular-nums">
              {user.rating > 0 ? user.rating.toFixed(1) : "暂无评分"}
            </dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="text-xs text-muted-foreground">进行中 / 累计完成</dt>
            <dd className="tabular-nums">
              {String(user.activeOrders)} 单 / {String(user.doneCount)} 单
            </dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="text-xs text-muted-foreground">
              接单半径 / 犬重上限
            </dt>
            <dd className="tabular-nums">
              {String(user.serviceRadiusKm)} km / {String(user.maxDogWeightKg)}{" "}
              kg
            </dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="text-xs text-muted-foreground">可接服务品类</dt>
            <dd>
              {user.acceptedCategories.length > 0
                ? user.acceptedCategories
                    .map((category) => getStatusLabel(category))
                    .join("、")
                : "未开启接单"}
            </dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="text-xs text-muted-foreground">学籍有效期</dt>
            <dd className="tabular-nums">
              {formatDateTime(user.verificationExpiresAt)}
            </dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="text-xs text-muted-foreground">注册时间</dt>
            <dd className="tabular-nums">
              {formatDateTime(user._creationTime)}
            </dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="text-xs text-muted-foreground">最近更新</dt>
            <dd className="tabular-nums">{formatDateTime(user.updatedAt)}</dd>
          </div>
        </dl>

        <div className="flex flex-col gap-1.5">
          <span className="text-xs text-muted-foreground">个人简介</span>
          <p
            className="
              rounded-lg border bg-muted/40 p-3 text-sm/relaxed wrap-break-word
              whitespace-pre-wrap
            "
          >
            {user.intro || "未填写个人简介"}
          </p>
        </div>

        {user.accountStatus === "DISABLED" ? (
          <Alert variant="destructive">
            <AlertCircle />
            <AlertTitle>账号当前处于停用状态</AlertTitle>
            <AlertDescription>
              停用时间：{formatDateTime(user.disabledAt)}
              {user.disabledReason ? ` · 原因：${user.disabledReason}` : ""}
            </AlertDescription>
          </Alert>
        ) : null}

        <Separator />

        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <h3 className="text-sm font-medium">小程序端角色与默认入口</h3>
            <p className="text-xs text-muted-foreground">
              小程序已移除端内手动切换按钮；用户下次打开小程序时将按此配置自动进入对应端。
            </p>
          </div>

          <FieldGroup>
            <Field orientation="horizontal">
              <FieldLabel htmlFor="user-is-sitter">开通宠护师身份</FieldLabel>
              <Switch
                checked={isSitter}
                disabled={isSavingRole}
                id="user-is-sitter"
                onCheckedChange={(checked) => {
                  setIsSitter(checked);

                  if (!checked && primaryRole === "SITTER") {
                    setPrimaryRole("OWNER");
                  }
                }}
              />
            </Field>

            <Field>
              <FieldLabel htmlFor="user-primary-role">默认启动端</FieldLabel>
              <Select
                items={PRIMARY_ROLE_ITEMS}
                onValueChange={(value) => {
                  if (isUserPrimaryRole(value)) {
                    setPrimaryRole(value);

                    if (value === "SITTER") {
                      setIsSitter(true);
                    }
                  }
                }}
                value={primaryRole}
              >
                <SelectTrigger
                  aria-label="默认启动端"
                  disabled={isSavingRole}
                  id="user-primary-role"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {PRIMARY_ROLE_ITEMS.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
              <FieldDescription>
                设为「宠护师端」时将自动开启宠护师身份；变更立即生效并写入审计日志。
              </FieldDescription>
            </Field>
          </FieldGroup>

          <div className="flex justify-end">
            <Button
              disabled={isSavingRole}
              onClick={() => {
                void handleSaveRole();
              }}
              size="sm"
              type="button"
              variant="secondary"
            >
              {isSavingRole ? <Spinner data-icon="inline-start" /> : null}
              保存角色配置
            </Button>
          </div>
        </div>

        <Separator />

        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <h3 className="text-sm font-medium">早鸟 0 佣金资格</h3>
            <p className="text-xs text-muted-foreground">
              开启后该宠托师在免佣配额内的订单将免除平台抽佣（已使用{" "}
              {String(user.earlyBirdUsed)} 单）。
            </p>
          </div>

          {errorMessage ? (
            <Alert variant="destructive">
              <AlertCircle />
              <AlertTitle>保存失败</AlertTitle>
              <AlertDescription>{errorMessage}</AlertDescription>
            </Alert>
          ) : null}

          <FieldGroup>
            <Field orientation="horizontal">
              <FieldLabel htmlFor="user-early-bird-enabled">
                启用早鸟 0 佣金资格
              </FieldLabel>
              <Switch
                checked={earlyBirdEnabled}
                disabled={isSaving}
                id="user-early-bird-enabled"
                onCheckedChange={setEarlyBirdEnabled}
              />
            </Field>

            <Field>
              <FieldLabel htmlFor="user-early-bird-quota">
                早鸟免佣配额（单）
              </FieldLabel>
              <Input
                disabled={isSaving}
                id="user-early-bird-quota"
                max={MAX_EARLY_BIRD_QUOTA}
                min={MIN_EARLY_BIRD_QUOTA}
                onChange={(event) => {
                  setQuotaInput(event.target.value);
                }}
                type="number"
                value={quotaInput}
              />
              <FieldDescription>
                可配置范围 {String(MIN_EARLY_BIRD_QUOTA)}–
                {String(MAX_EARLY_BIRD_QUOTA)} 单，当前已使用{" "}
                {String(user.earlyBirdUsed)} 单。
              </FieldDescription>
            </Field>
          </FieldGroup>
        </div>
      </div>

      <SheetFooter className="border-t">
        <div className="flex w-full items-center justify-end gap-2">
          <Button
            disabled={isSaving}
            onClick={onClose}
            type="button"
            variant="outline"
          >
            关闭
          </Button>
          <Button disabled={isSaving} type="submit">
            {isSaving ? <Spinner data-icon="inline-start" /> : null}
            保存早鸟配置
          </Button>
        </div>
      </SheetFooter>
    </form>
  );
};

const UsersPageClient = () => {
  const [statusFilter, setStatusFilter] = useState<UserStatusFilter>("ALL");
  const [searchText, setSearchText] = useState("");
  const [selectedUserId, setSelectedUserId] = useState<null | UserItem["_id"]>(
    null,
  );
  const [disableTarget, setDisableTarget] = useState<null | UserItem>(null);
  const [restoreTarget, setRestoreTarget] = useState<null | UserItem>(null);
  const [isRestoring, setIsRestoring] = useState(false);

  const isHydrated = useHydrated();
  const {
    loadMore,
    results: users,
    status: paginationStatus,
  } = usePaginatedQuery(
    api.users.admin.list,
    isHydrated
      ? {
          search: searchText.trim() || undefined,
          status: statusFilter === "ALL" ? undefined : statusFilter,
        }
      : "skip",
    { initialNumItems: PAGE_SIZE },
  );

  const updateStatus = useMutation(api.users.admin.updateStatus);

  const selectedUser =
    selectedUserId === null
      ? null
      : (users.find((item) => item._id === selectedUserId) ?? null);

  const hasActiveFilters =
    statusFilter !== "ALL" || searchText.trim().length > 0;

  const resetFilters = () => {
    setStatusFilter("ALL");
    setSearchText("");
  };

  const handleConfirmDisable = async (reason: string) => {
    if (!disableTarget) {
      return;
    }

    await updateStatus({
      id: disableTarget._id,
      reason,
      status: "DISABLED",
    });

    toast.add({
      description: `已停用「${disableTarget.name}」并强制吊销其全部活跃登录会话。`,
      title: "账号已停用",
      type: "success",
    });
  };

  const handleConfirmRestore = async () => {
    if (!restoreTarget) {
      return;
    }

    setIsRestoring(true);

    try {
      await updateStatus({
        id: restoreTarget._id,
        status: "ACTIVE",
      });

      toast.add({
        description: `已恢复「${restoreTarget.name}」的正常账号状态。`,
        title: "账号已恢复",
        type: "success",
      });
      setRestoreTarget(null);
    } catch (error) {
      toast.add({
        description: getAdminErrorMessage(error, "恢复账号失败，请稍后重试"),
        title: "恢复失败",
        type: "error",
      });
    } finally {
      setIsRestoring(false);
    }
  };

  const renderContent = () => {
    if (paginationStatus === "LoadingFirstPage") {
      return (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </div>
      );
    }

    if (users.length === 0) {
      return (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Users />
            </EmptyMedia>
            <EmptyTitle>
              {hasActiveFilters ? "没有匹配的平台用户" : "暂无平台用户"}
            </EmptyTitle>
            <EmptyDescription>
              {hasActiveFilters
                ? "请尝试调整账号状态筛选或更换姓名、用户 ID、手机号脱敏与学校关键词。"
                : "小程序用户注册并登录后将实时同步至用户管理列表。"}
            </EmptyDescription>
          </EmptyHeader>
          {hasActiveFilters ? (
            <EmptyContent>
              <Button onClick={resetFilters} type="button" variant="outline">
                清空筛选条件
              </Button>
            </EmptyContent>
          ) : null}
        </Empty>
      );
    }

    return (
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>用户 / 手机号</TableHead>
            <TableHead>认证身份 / 学校</TableHead>
            <TableHead>进行中 / 累计完成订单</TableHead>
            <TableHead>早鸟免佣</TableHead>
            <TableHead>账号状态</TableHead>
            <TableHead className="text-right">操作</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {users.map((user) => (
            <TableRow key={user._id}>
              <TableCell>
                <div className="flex flex-col gap-0.5">
                  <span className="font-medium">{user.name}</span>
                  <span className="font-mono text-xs text-muted-foreground">
                    {user.phoneMask || "未绑定手机"}
                  </span>
                  <span className="font-mono text-xs text-muted-foreground">
                    {user._id}
                  </span>
                </div>
              </TableCell>
              <TableCell>
                <div className="flex flex-col items-start gap-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge
                      variant={
                        getEffectivePrimaryRole(user) === "SITTER"
                          ? "default"
                          : "outline"
                      }
                    >
                      {getEffectivePrimaryRole(user) === "SITTER"
                        ? "宠护师端"
                        : "宠主端"}
                    </Badge>
                    {user.ownerVerified ? (
                      <Badge variant="secondary">已认证宠主</Badge>
                    ) : null}
                    <StatusBadge
                      label={
                        user.studentVerified
                          ? "已认证宠托师"
                          : `学籍：${getStatusLabel(user.studentStatus)}`
                      }
                      status={user.studentStatus}
                    />
                  </div>
                  <span className="text-xs text-muted-foreground">
                    {user.school || "未填写院校"}
                  </span>
                </div>
              </TableCell>
              <TableCell>
                <div className="flex flex-col gap-0.5 tabular-nums">
                  <span className="font-medium">
                    进行中 {String(user.activeOrders)} 单
                  </span>
                  <span className="text-xs text-muted-foreground">
                    累计完成 {String(user.doneCount)} 单
                  </span>
                </div>
              </TableCell>
              <TableCell>
                <div className="flex flex-col items-start gap-1 tabular-nums">
                  <Badge variant={user.earlyBird ? "default" : "outline"}>
                    {user.earlyBird ? "已开启" : "未开启"}
                  </Badge>
                  <span className="text-xs text-muted-foreground">
                    已用 {String(user.earlyBirdUsed)} /{" "}
                    {String(user.earlyBirdQuota)} 单
                  </span>
                </div>
              </TableCell>
              <TableCell className="max-w-xs wrap-break-word whitespace-normal">
                <div className="flex flex-col items-start gap-1">
                  <StatusBadge status={user.accountStatus} />
                  {user.accountStatus === "DISABLED" && user.disabledReason ? (
                    <span className="text-xs text-muted-foreground">
                      {user.disabledReason}
                    </span>
                  ) : null}
                </div>
              </TableCell>
              <TableCell className="text-right">
                <div className="flex items-center justify-end gap-2">
                  <Button
                    onClick={() => {
                      setSelectedUserId(user._id);
                    }}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    <Settings2 data-icon="inline-start" />
                    管理
                  </Button>
                  {user.accountStatus === "ACTIVE" ? (
                    <Button
                      onClick={() => {
                        setDisableTarget(user);
                      }}
                      size="sm"
                      type="button"
                      variant="destructive"
                    >
                      <Ban data-icon="inline-start" />
                      停用
                    </Button>
                  ) : (
                    <Button
                      onClick={() => {
                        setRestoreTarget(user);
                      }}
                      size="sm"
                      type="button"
                      variant="outline"
                    >
                      <UserCheck data-icon="inline-start" />
                      恢复
                    </Button>
                  )}
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    );
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        description="搜索与管理宠主和宠托师账号、早鸟 0 佣金配额，支持停用并强制吊销登录会话。"
        title="平台用户管理"
      />

      <Card>
        <CardHeader className="gap-4">
          <div className="flex flex-col gap-1">
            <CardTitle>用户账号列表</CardTitle>
            <CardDescription>
              支持按姓名、用户
              ID、手机号脱敏与院校实时检索，点击「管理」可查看详情并调整早鸟免佣配额。
            </CardDescription>
          </div>
          <div
            className="
              flex flex-col gap-3
              lg:flex-row lg:items-center lg:justify-between
            "
          >
            <div className="max-w-full overflow-x-auto">
              <Tabs
                onValueChange={(value) => {
                  if (isUserStatusFilter(value)) {
                    setStatusFilter(value);
                  }
                }}
                value={statusFilter}
              >
                <TabsList>
                  {USER_TABS.map((tab) => (
                    <TabsTrigger key={tab.value} value={tab.value}>
                      {tab.label}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </Tabs>
            </div>

            <div
              className="
                flex flex-col gap-2
                sm:flex-row sm:items-center
              "
            >
              <InputGroup
                className="
                  w-full
                  sm:w-72
                "
              >
                <InputGroupAddon>
                  <Search />
                </InputGroupAddon>
                <InputGroupInput
                  aria-label="搜索用户"
                  onChange={(event) => {
                    setSearchText(event.target.value);
                  }}
                  placeholder="搜索姓名、用户 ID、手机号或学校…"
                  value={searchText}
                />
                {searchText ? (
                  <InputGroupAddon align="inline-end">
                    <InputGroupButton
                      aria-label="清空搜索"
                      onClick={() => {
                        setSearchText("");
                      }}
                      size="icon-xs"
                    >
                      <X />
                    </InputGroupButton>
                  </InputGroupAddon>
                ) : null}
              </InputGroup>

              {hasActiveFilters ? (
                <Button
                  onClick={resetFilters}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  <RotateCcw data-icon="inline-start" />
                  重置
                </Button>
              ) : null}
            </div>
          </div>
        </CardHeader>

        <CardContent className="flex flex-col gap-4">
          {renderContent()}
          <PaginationFooter
            count={users.length}
            itemLabel="位用户"
            onLoadMore={() => {
              loadMore(PAGE_SIZE);
            }}
            status={paginationStatus}
          />
        </CardContent>
      </Card>

      <Sheet
        onOpenChange={(open) => {
          if (!open) {
            setSelectedUserId(null);
          }
        }}
        open={selectedUser !== null}
      >
        <SheetContent
          className="
            flex w-full flex-col
            sm:max-w-lg
          "
        >
          <SheetHeader>
            <SheetTitle>
              {selectedUser ? `${selectedUser.name} 的账号详情` : "用户详情"}
            </SheetTitle>
            <SheetDescription>
              查看用户完整认证档案并配置早鸟 0 佣金资格与免佣单数配额。
            </SheetDescription>
          </SheetHeader>
          {selectedUser ? (
            <UserManageForm
              key={`${selectedUser._id}-${String(selectedUser.updatedAt)}`}
              onClose={() => {
                setSelectedUserId(null);
              }}
              user={selectedUser}
            />
          ) : null}
        </SheetContent>
      </Sheet>

      <ReasonDialog
        confirmLabel="确认停用"
        confirmVariant="destructive"
        description={
          disableTarget
            ? `停用「${disableTarget.name}」后，该用户的所有活跃登录会话将被立即强制吊销，并限制其登录与发单/接单权限。请填写停用原因。`
            : "停用账号后将立即强制吊销所有活跃登录会话。"
        }
        maxLength={MAX_DISABLE_REASON_LENGTH}
        onConfirm={handleConfirmDisable}
        onOpenChange={(open) => {
          if (!open) {
            setDisableTarget(null);
          }
        }}
        open={disableTarget !== null}
        placeholder="请填写账号停用的具体违规或风控原因…"
        reasonLabel="停用原因"
        required
        title="停用用户账号"
      />

      <AlertDialog
        onOpenChange={(open) => {
          if (!open && !isRestoring) {
            setRestoreTarget(null);
          }
        }}
        open={restoreTarget !== null}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认恢复用户账号？</AlertDialogTitle>
            <AlertDialogDescription>
              {restoreTarget
                ? `即将恢复「${restoreTarget.name}」的账号状态为正常，恢复后用户可重新登录使用平台服务。`
                : "确认恢复该用户账号状态为正常。"}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isRestoring}>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={isRestoring}
              onClick={() => {
                void handleConfirmRestore();
              }}
            >
              {isRestoring ? <Spinner data-icon="inline-start" /> : null}
              确认恢复
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default UsersPageClient;
