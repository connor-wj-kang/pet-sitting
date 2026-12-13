"use client";

import type { FunctionReturnType } from "convex/server";
import type { FormEvent } from "react";

import { api } from "@pet-sitting/backend/api-spec";
import { useMutation, usePaginatedQuery } from "convex/react";
import { Check, Eye, EyeOff, GraduationCap, X } from "lucide-react";
import { useState } from "react";

import PageHeader from "@/components/shared/page-header";
import PaginationFooter from "@/components/shared/pagination-footer";
import ReasonDialog from "@/components/shared/reason-dialog";
import StatusBadge from "@/components/shared/status-badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import {
  formatDate,
  formatDateTime,
  getAdminErrorMessage,
  getDefaultValidUntilDate,
} from "@/lib/formatters";

type RevealedStudentPii = {
  chsiCode: string;
  realName: string;
  studentNo: string;
};

type StudentStatusFilter =
  "ALL" | "EXPIRED" | "PENDING" | "REJECTED" | "VERIFIED";

type StudentVerificationItem = FunctionReturnType<
  typeof api.verifications.admin.listStudentVerifications
>["page"][number];

const PAGE_SIZE = 20;

const StudentsPageClient = () => {
  const [statusFilter, setStatusFilter] =
    useState<StudentStatusFilter>("PENDING");
  const [revealedPiiMap, setRevealedPiiMap] = useState<
    Record<string, RevealedStudentPii>
  >({});
  const [revealingId, setRevealingId] = useState<
    null | StudentVerificationItem["_id"]
  >(null);
  const [pendingApproveItem, setPendingApproveItem] =
    useState<null | StudentVerificationItem>(null);
  const [validUntilDate, setValidUntilDate] = useState("");
  const [approveError, setApproveError] = useState<null | string>(null);
  const [isApproving, setIsApproving] = useState(false);
  const [pendingRejectItem, setPendingRejectItem] =
    useState<null | StudentVerificationItem>(null);

  const isHydrated = useHydrated();
  const {
    loadMore,
    results: items,
    status: paginationStatus,
  } = usePaginatedQuery(
    api.verifications.admin.listStudentVerifications,
    isHydrated
      ? {
          status: statusFilter === "ALL" ? undefined : statusFilter,
        }
      : "skip",
    { initialNumItems: PAGE_SIZE },
  );

  const revealStudentPii = useMutation(
    api.verifications.admin.revealStudentPii,
  );
  const approveStudentVerification = useMutation(
    api.verifications.admin.approveStudentVerification,
  );
  const rejectStudentVerification = useMutation(
    api.verifications.admin.rejectStudentVerification,
  );

  const clearRevealedPii = (id: string) => {
    setRevealedPiiMap((prev) =>
      Object.fromEntries(Object.entries(prev).filter(([key]) => key !== id)),
    );
  };

  const handleRevealPii = async (item: StudentVerificationItem) => {
    setRevealingId(item._id);

    try {
      const result = await revealStudentPii({ id: item._id });
      setRevealedPiiMap((prev) => ({
        ...prev,
        [item._id]: {
          chsiCode: result.chsiCode,
          realName: result.realName,
          studentNo: result.studentNo,
        },
      }));
      toast.add({
        description: `已展示「${result.realName}」的学籍明文信息，请遵守数据脱敏规范。`,
        title: "已记录学籍敏感信息查阅审计日志",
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

  const openApproveDialog = (item: StudentVerificationItem) => {
    setPendingApproveItem(item);
    setValidUntilDate(getDefaultValidUntilDate());
    setApproveError(null);
  };

  const closeApproveDialog = () => {
    if (isApproving) {
      return;
    }

    setPendingApproveItem(null);
    setApproveError(null);
  };

  const handleApproveSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (!pendingApproveItem) {
      return;
    }

    setApproveError(null);
    setIsApproving(true);

    const trimmedDate = validUntilDate.trim();
    const displayName =
      revealedPiiMap[pendingApproveItem._id]?.realName ??
      pendingApproveItem.realNameMasked;

    try {
      await approveStudentVerification({
        id: pendingApproveItem._id,
        validUntilDate: trimmedDate || undefined,
      });
      clearRevealedPii(pendingApproveItem._id);
      toast.add({
        description: trimmedDate
          ? `已通过「${displayName}」学籍认证，有效期至 ${trimmedDate}。`
          : `已通过「${displayName}」学籍认证（默认 1 年有效期）。`,
        title: "学籍认证已通过",
        type: "success",
      });
      setPendingApproveItem(null);
      setApproveError(null);
    } catch (error) {
      setApproveError(getAdminErrorMessage(error, "通过审核失败，请稍后重试"));
    } finally {
      setIsApproving(false);
    }
  };

  const handleConfirmReject = async (reason: string) => {
    if (!pendingRejectItem) {
      return;
    }

    const displayName =
      revealedPiiMap[pendingRejectItem._id]?.realName ??
      pendingRejectItem.realNameMasked;

    await rejectStudentVerification({
      id: pendingRejectItem._id,
      reason,
    });
    clearRevealedPii(pendingRejectItem._id);
    toast.add({
      description: `已驳回「${displayName}」的学籍认证申请。`,
      title: "已驳回学籍申请",
      type: "success",
    });
    setPendingRejectItem(null);
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        description="核验宠托师高校学籍与学信网验证码；列表默认脱敏展示，查看明文将自动写入审计日志。"
        title="学籍认证审核"
      />

      <Card>
        <CardHeader className="gap-4">
          <div className="flex flex-col gap-1">
            <CardTitle>学籍认证队列</CardTitle>
            <CardDescription>
              默认仅展示脱敏姓名、学号与学信码；点击“查看明文”将触发敏感信息查阅审计。
            </CardDescription>
          </div>

          <Tabs
            onValueChange={(value: unknown) => {
              if (
                value === "PENDING" ||
                value === "VERIFIED" ||
                value === "REJECTED" ||
                value === "EXPIRED" ||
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
              <TabsTrigger value="EXPIRED">已过期</TabsTrigger>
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
                  <GraduationCap />
                </EmptyMedia>
                <EmptyTitle>当前筛选下暂无学籍认证记录</EmptyTitle>
                <EmptyDescription>
                  {statusFilter === "PENDING"
                    ? "所有待审核的学籍认证申请均已处理完毕。"
                    : "可切换至其他状态标签查看历史记录。"}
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
                  <TableHead>申请人 / 真实姓名</TableHead>
                  <TableHead>院校 / 专业 / 入学年份</TableHead>
                  <TableHead>学号 / 学信网验证码</TableHead>
                  <TableHead>提交时间 / 有效期至</TableHead>
                  <TableHead>状态 / 审核备注</TableHead>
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
                          <span className="text-xs text-muted-foreground">
                            {revealed ? revealed.realName : item.realNameMasked}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-col gap-0.5">
                          <span className="font-medium">{item.school}</span>
                          <span className="text-xs text-muted-foreground">
                            {item.major || "未填专业"} ·{" "}
                            {String(item.enrollmentYear)} 级
                          </span>
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-col gap-0.5 font-mono text-xs">
                          <span>
                            {revealed
                              ? revealed.studentNo
                              : item.studentNoMasked || "—"}
                          </span>
                          <span className="text-muted-foreground">
                            学信网：
                            {revealed
                              ? revealed.chsiCode
                              : item.chsiCodeMasked || "—"}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-col gap-0.5 text-xs">
                          <span>{formatDateTime(item.submittedAt)}</span>
                          <span className="text-muted-foreground">
                            有效期至：{formatDate(item.validUntil)}
                          </span>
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
                          {item.reviewedBy ? (
                            <span className="text-xs text-muted-foreground">
                              审核人：{item.reviewedBy}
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
                              variant="outline"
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
                                  openApproveDialog(item);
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
                          ) : (
                            <span className="text-xs text-muted-foreground">
                              已处理
                            </span>
                          )}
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
            itemLabel="条学籍申请"
            onLoadMore={() => {
              loadMore(PAGE_SIZE);
            }}
            status={paginationStatus}
          />
        </CardContent>
      </Card>

      <Dialog
        onOpenChange={(open) => {
          if (!open) {
            closeApproveDialog();
          }
        }}
        open={pendingApproveItem !== null}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>通过学籍认证申请</DialogTitle>
            <DialogDescription>
              {pendingApproveItem
                ? `确认通过「${revealedPiiMap[pendingApproveItem._id]?.realName ?? pendingApproveItem.realNameMasked}（${pendingApproveItem.school}）」的学籍核验，并配置宠托师认证有效期。`
                : "请设置宠托师学籍认证有效期。"}
            </DialogDescription>
          </DialogHeader>

          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              void handleApproveSubmit(event);
            }}
          >
            {approveError ? (
              <Alert variant="destructive">
                <AlertDescription>{approveError}</AlertDescription>
              </Alert>
            ) : null}

            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="student-valid-until-date">
                  认证有效期至
                </FieldLabel>
                <Input
                  disabled={isApproving}
                  id="student-valid-until-date"
                  onChange={(event) => {
                    setValidUntilDate(event.target.value);
                  }}
                  type="date"
                  value={validUntilDate}
                />
                <FieldDescription>
                  留空则默认按审批日起 1 年有效，最长支持未来 5 年内。
                </FieldDescription>
              </Field>
            </FieldGroup>

            <DialogFooter>
              <Button
                disabled={isApproving}
                onClick={closeApproveDialog}
                type="button"
                variant="outline"
              >
                取消
              </Button>
              <Button disabled={isApproving} type="submit">
                {isApproving ? <Spinner data-icon="inline-start" /> : null}
                {isApproving ? "提交中…" : "确认通过"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ReasonDialog
        confirmLabel="确认驳回"
        description={
          pendingRejectItem
            ? `请填写驳回「${revealedPiiMap[pendingRejectItem._id]?.realName ?? pendingRejectItem.realNameMasked}（${pendingRejectItem.school}）」学籍认证申请的原因。`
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
        placeholder="请说明学籍信息、学信网验证码无效或已过期等驳回原因..."
        reasonLabel="驳回原因"
        required
        title="驳回学籍认证申请"
      />
    </div>
  );
};

export default StudentsPageClient;
