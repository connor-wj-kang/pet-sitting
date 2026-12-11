"use client";

import type { FunctionReturnType } from "convex/server";

import { api } from "@pet-sitting/backend/api-spec";
import { useMutation, usePaginatedQuery } from "convex/react";
import { Check, Eye, EyeOff, IdCard, X } from "lucide-react";
import { useState } from "react";

import PageHeader from "@/components/shared/page-header";
import PaginationFooter from "@/components/shared/pagination-footer";
import ReasonDialog from "@/components/shared/reason-dialog";
import StatusBadge from "@/components/shared/status-badge";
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
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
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
import { formatDateTime, getAdminErrorMessage } from "@/lib/formatters";

type IdentityStatusFilter = "ALL" | "PENDING" | "REJECTED" | "VERIFIED";

type IdentityVerificationItem = FunctionReturnType<
  typeof api.verifications.admin.listIdentityVerifications
>["page"][number];

type RevealedIdentityPii = {
  idNumber: string;
  realName: string;
};

const PAGE_SIZE = 20;

const IdentitiesPageClient = () => {
  const [statusFilter, setStatusFilter] =
    useState<IdentityStatusFilter>("PENDING");
  const [revealedPiiMap, setRevealedPiiMap] = useState<
    Record<string, RevealedIdentityPii>
  >({});
  const [revealingId, setRevealingId] = useState<
    IdentityVerificationItem["_id"] | null
  >(null);
  const [pendingApproveItem, setPendingApproveItem] =
    useState<IdentityVerificationItem | null>(null);
  const [isApproving, setIsApproving] = useState(false);
  const [pendingRejectItem, setPendingRejectItem] =
    useState<IdentityVerificationItem | null>(null);

  const isHydrated = useHydrated();
  const {
    loadMore,
    results: items,
    status: paginationStatus,
  } = usePaginatedQuery(
    api.verifications.admin.listIdentityVerifications,
    isHydrated
      ? {
          status: statusFilter === "ALL" ? undefined : statusFilter,
        }
      : "skip",
    { initialNumItems: PAGE_SIZE },
  );

  const revealIdentityPii = useMutation(
    api.verifications.admin.revealIdentityPii,
  );
  const approveIdentityVerification = useMutation(
    api.verifications.admin.approveIdentityVerification,
  );
  const rejectIdentityVerification = useMutation(
    api.verifications.admin.rejectIdentityVerification,
  );

  const clearRevealedPii = (id: string) => {
    setRevealedPiiMap((prev) =>
      Object.fromEntries(Object.entries(prev).filter(([key]) => key !== id)),
    );
  };

  const handleRevealPii = async (item: IdentityVerificationItem) => {
    setRevealingId(item._id);

    try {
      const result = await revealIdentityPii({ id: item._id });
      setRevealedPiiMap((prev) => ({
        ...prev,
        [item._id]: {
          idNumber: result.idNumber,
          realName: result.realName,
        },
      }));
      toast.add({
        description: `已展示「${result.realName}」的实名明文信息，请遵守数据脱敏规范。`,
        title: "已记录实名敏感信息查阅审计日志",
        type: "info",
      });
    } catch (error) {
      toast.add({
        description: getAdminErrorMessage(error, "查看明文失败，请稍后重试"),
        title: "查阅失败",
        type: "error",
      });
    } finally {
      setRevealingId(null);
    }
  };

  const handleConfirmApprove = async () => {
    if (!pendingApproveItem) {
      return;
    }

    setIsApproving(true);

    try {
      await approveIdentityVerification({ id: pendingApproveItem._id });
      clearRevealedPii(pendingApproveItem._id);
      toast.add({
        description: `已通过「${pendingApproveItem.userName || pendingApproveItem.realNameMasked}」的实名认证申请。`,
        title: "实名认证已通过",
        type: "success",
      });
      setPendingApproveItem(null);
    } catch (error) {
      toast.add({
        description: getAdminErrorMessage(error, "通过审核失败，请稍后重试"),
        title: "操作失败",
        type: "error",
      });
    } finally {
      setIsApproving(false);
    }
  };

  const handleConfirmReject = async (reason: string) => {
    if (!pendingRejectItem) {
      return;
    }

    await rejectIdentityVerification({
      id: pendingRejectItem._id,
      reason,
    });
    clearRevealedPii(pendingRejectItem._id);
    toast.add({
      description: `已驳回「${pendingRejectItem.userName || pendingRejectItem.realNameMasked}」的实名认证申请。`,
      title: "已驳回实名申请",
      type: "success",
    });
    setPendingRejectItem(null);
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        description="默认脱敏展示证件号；点击查看明文将自动写入安全审计日志。"
        title="实名认证审核"
      />

      <Card>
        <CardHeader className="gap-4">
          <div className="flex flex-col gap-1">
            <CardTitle>实名认证队列</CardTitle>
            <CardDescription>
              按提交时间顺序处理待核验申请；每次明文查阅均自动留痕审计。
            </CardDescription>
          </div>

          <Tabs
            onValueChange={(value: unknown) => {
              if (
                value === "PENDING" ||
                value === "VERIFIED" ||
                value === "REJECTED" ||
                value === "ALL"
              ) {
                setStatusFilter(value);
              }
            }}
            value={statusFilter}
          >
            <TabsList>
              <TabsTrigger value="PENDING">待审核</TabsTrigger>
              <TabsTrigger value="VERIFIED">已认证</TabsTrigger>
              <TabsTrigger value="REJECTED">已驳回</TabsTrigger>
              <TabsTrigger value="ALL">全部</TabsTrigger>
            </TabsList>
          </Tabs>
        </CardHeader>

        <CardContent className="flex flex-col gap-4">
          {paginationStatus === "LoadingFirstPage" ? (
            <div className="flex flex-col gap-3">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : items.length === 0 ? (
            <Empty className="border">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <IdCard />
                </EmptyMedia>
                <EmptyTitle>当前筛选下暂无实名认证记录</EmptyTitle>
                <EmptyDescription>
                  {statusFilter === "PENDING"
                    ? "所有待审核的实名认证申请均已处理完毕。"
                    : "可切换至其他状态标签查看历史审核记录。"}
                </EmptyDescription>
              </EmptyHeader>
              {statusFilter !== "ALL" ? (
                <EmptyContent>
                  <Button
                    onClick={() => {
                      setStatusFilter("ALL");
                    }}
                    type="button"
                    variant="outline"
                  >
                    查看全部记录
                  </Button>
                </EmptyContent>
              ) : null}
            </Empty>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>用户</TableHead>
                  <TableHead>真实姓名（脱敏/明文）</TableHead>
                  <TableHead>身份证号（脱敏/明文）</TableHead>
                  <TableHead>认证渠道</TableHead>
                  <TableHead>提交时间</TableHead>
                  <TableHead>状态</TableHead>
                  <TableHead className="text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((item) => {
                  const revealed = revealedPiiMap[item._id];
                  const isRevealing = revealingId === item._id;

                  return (
                    <TableRow key={item._id}>
                      <TableCell>
                        <div className="flex flex-col gap-0.5">
                          <span className="font-medium">
                            {item.userName || "未命名用户"}
                          </span>
                          <code className="text-xs text-muted-foreground">
                            {item.userId}
                          </code>
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <span className="font-medium">
                            {revealed ? revealed.realName : item.realNameMasked}
                          </span>
                          {revealed ? (
                            <Badge variant="secondary">明文</Badge>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell className="font-mono text-xs">
                        {revealed ? revealed.idNumber : item.idNumberMask}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-col gap-1">
                          <StatusBadge status={item.provider} />
                          <span className="text-xs text-muted-foreground">
                            协议 {item.consentVersion}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell>
                        <div
                          className="
                            flex flex-col gap-0.5 text-xs text-muted-foreground
                          "
                        >
                          <span className="text-foreground">
                            {formatDateTime(item.submittedAt)}
                          </span>
                          {item.reviewedAt !== null ? (
                            <span>
                              复核：{formatDateTime(item.reviewedAt)}
                              {item.reviewedBy ? ` · ${item.reviewedBy}` : ""}
                            </span>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div
                          className="
                            flex max-w-xs flex-col gap-1 whitespace-normal
                          "
                        >
                          <StatusBadge status={item.status} />
                          {item.reviewNote ? (
                            <span className="text-xs text-muted-foreground">
                              {item.reviewNote}
                            </span>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell className="text-right">
                        <div
                          className="
                            flex flex-wrap items-center justify-end gap-2
                          "
                        >
                          {revealed ? (
                            <Button
                              onClick={() => {
                                clearRevealedPii(item._id);
                              }}
                              size="sm"
                              type="button"
                              variant="ghost"
                            >
                              <EyeOff data-icon="inline-start" />
                              隐藏
                            </Button>
                          ) : (
                            <Button
                              disabled={isRevealing}
                              onClick={() => {
                                void handleRevealPii(item);
                              }}
                              size="sm"
                              type="button"
                              variant="outline"
                            >
                              {isRevealing ? (
                                <Spinner data-icon="inline-start" />
                              ) : (
                                <Eye data-icon="inline-start" />
                              )}
                              查看明文
                            </Button>
                          )}

                          {item.status === "PENDING" ? (
                            <>
                              <Button
                                onClick={() => {
                                  setPendingApproveItem(item);
                                }}
                                size="sm"
                                type="button"
                              >
                                <Check data-icon="inline-start" />
                                通过
                              </Button>
                              <Button
                                onClick={() => {
                                  setPendingRejectItem(item);
                                }}
                                size="sm"
                                type="button"
                                variant="destructive"
                              >
                                <X data-icon="inline-start" />
                                驳回
                              </Button>
                            </>
                          ) : null}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}

          <PaginationFooter
            count={items.length}
            itemLabel="条实名申请"
            onLoadMore={() => {
              loadMore(PAGE_SIZE);
            }}
            status={paginationStatus}
          />
        </CardContent>
      </Card>

      <AlertDialog
        onOpenChange={(open) => {
          if (!open && !isApproving) {
            setPendingApproveItem(null);
          }
        }}
        open={pendingApproveItem !== null}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认通过实名认证？</AlertDialogTitle>
            <AlertDialogDescription>
              {pendingApproveItem
                ? `即将通过「${pendingApproveItem.userName || pendingApproveItem.realNameMasked}」的实名认证申请，通过后该用户将获得实名认证标识。`
                : "通过后该用户将完成实名认证。"}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isApproving}>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={isApproving}
              onClick={() => {
                void handleConfirmApprove();
              }}
            >
              {isApproving ? <Spinner data-icon="inline-start" /> : null}
              {isApproving ? "提交中…" : "确认通过"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <ReasonDialog
        confirmLabel="确认驳回"
        description={
          pendingRejectItem
            ? `请填写驳回「${pendingRejectItem.userName || pendingRejectItem.realNameMasked}」实名认证申请的具体原因。`
            : "请填写具体驳回原因。"
        }
        maxLength={300}
        onConfirm={handleConfirmReject}
        onOpenChange={(open) => {
          if (!open) {
            setPendingRejectItem(null);
          }
        }}
        open={pendingRejectItem !== null}
        placeholder="请说明证件信息不符或需重新提交的具体原因..."
        reasonLabel="驳回原因"
        required
        title="驳回实名认证申请"
      />
    </div>
  );
};

export default IdentitiesPageClient;
