"use client";

import type { FunctionReturnType } from "convex/server";

import { api } from "@pet-sitting/backend/api-spec";
import { useAction, useMutation, usePaginatedQuery } from "convex/react";
import { RotateCcw } from "lucide-react";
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
import {
  formatDateTime,
  formatFen,
  getAdminErrorMessage,
  getStatusLabel,
} from "@/lib/formatters";

type RefundItem = FunctionReturnType<
  typeof api.orders.admin.listRefunds
>["page"][number];

type RefundStatus = RefundItem["status"];
type RefundStatusFilter = "ALL" | RefundStatus;

type RefundTableRowProps = {
  onApprove: (refund: RefundItem) => void;
  onComplete: (refund: RefundItem) => void;
  onFail: (refund: RefundItem) => void;
  onReject: (refund: RefundItem) => void;
  refund: RefundItem;
};

const REFUNDS_PAGE_SIZE = 25;

const REFUND_TABS: readonly { label: string; value: RefundStatusFilter }[] = [
  { label: "待审核", value: "REQUESTED" },
  { label: "处理中", value: "PROCESSING" },
  { label: "退款成功", value: "SUCCESS" },
  { label: "退款失败", value: "FAILED" },
  { label: "已驳回", value: "REJECTED" },
  { label: "全部", value: "ALL" },
];

const isRefundStatusFilter = (value: string): value is RefundStatusFilter => {
  return REFUND_TABS.some((tab) => tab.value === value);
};

const RefundTableRow = ({
  onApprove,
  onComplete,
  onFail,
  onReject,
  refund,
}: RefundTableRowProps) => {
  const isPaidLate = refund.paymentStatus === "PAID_LATE";
  const canReview = refund.status === "REQUESTED" || refund.status === "FAILED";
  const isProcessing = refund.status === "PROCESSING";

  return (
    <TableRow>
      <TableCell>
        <div className="flex flex-col gap-0.5">
          <span className="font-mono text-xs font-medium text-foreground">
            {refund.outRefundNo}
          </span>
          <span className="font-mono text-xs text-muted-foreground">
            订单：{refund.orderId}
          </span>
        </div>
      </TableCell>
      <TableCell>
        <div className="flex flex-col gap-0.5">
          <span className="font-medium">{refund.requesterName || "—"}</span>
          {refund.reviewedBy ? (
            <span className="text-xs text-muted-foreground">
              审核人：{refund.reviewedBy}
            </span>
          ) : null}
        </div>
      </TableCell>
      <TableCell>
        <div className="flex flex-col gap-0.5 tabular-nums">
          <span className="font-medium text-foreground">
            {formatFen(refund.amountFen)}
          </span>
          <span className="text-xs text-muted-foreground">
            订单总额 {formatFen(refund.totalFen)}
          </span>
        </div>
      </TableCell>
      <TableCell className="max-w-64 whitespace-normal">
        <div className="flex flex-col gap-1">
          <span className="text-sm wrap-break-word">
            {refund.reason || "未填写原因"}
          </span>
          {refund.lastError ? (
            <span
              className={
                refund.status === "FAILED"
                  ? "text-xs wrap-break-word text-destructive"
                  : "text-xs wrap-break-word text-muted-foreground"
              }
            >
              备注：{refund.lastError}
            </span>
          ) : null}
        </div>
      </TableCell>
      <TableCell>
        <div className="flex flex-wrap items-center gap-1.5">
          <StatusBadge status={refund.status} />
          {isPaidLate ? (
            <StatusBadge status="PAID_LATE" />
          ) : refund.paymentStatus ? (
            <StatusBadge
              label={`支付：${getStatusLabel(refund.paymentStatus)}`}
              status={refund.paymentStatus}
            />
          ) : null}
        </div>
      </TableCell>
      <TableCell className="text-muted-foreground tabular-nums">
        <div className="flex flex-col gap-0.5">
          <span>{formatDateTime(refund._creationTime)}</span>
          {refund.succeededAt !== null ? (
            <span className="text-xs">
              完成：{formatDateTime(refund.succeededAt)}
            </span>
          ) : null}
        </div>
      </TableCell>
      <TableCell className="text-right">
        {canReview ? (
          <div className="flex flex-col items-end gap-1.5">
            <div className="flex items-center justify-end gap-1.5">
              <Button
                onClick={() => {
                  onApprove(refund);
                }}
                size="sm"
                type="button"
              >
                通过退款
              </Button>
              <Button
                disabled={isPaidLate}
                onClick={() => {
                  onReject(refund);
                }}
                size="sm"
                type="button"
                variant="outline"
              >
                驳回
              </Button>
            </div>
            {isPaidLate ? (
              <Badge variant="destructive">超时支付不可驳回</Badge>
            ) : null}
          </div>
        ) : isProcessing ? (
          <div className="flex items-center justify-end gap-1.5">
            <Button
              onClick={() => {
                onComplete(refund);
              }}
              size="sm"
              type="button"
            >
              标记完成
            </Button>
            <Button
              onClick={() => {
                onFail(refund);
              }}
              size="sm"
              type="button"
              variant="destructive"
            >
              标记失败
            </Button>
          </div>
        ) : (
          <span className="text-xs text-muted-foreground">已处理</span>
        )}
      </TableCell>
    </TableRow>
  );
};

const RefundsPageClient = () => {
  const [statusFilter, setStatusFilter] =
    useState<RefundStatusFilter>("REQUESTED");
  const [pendingApproveRefund, setPendingApproveRefund] =
    useState<null | RefundItem>(null);
  const [pendingRejectRefund, setPendingRejectRefund] =
    useState<null | RefundItem>(null);
  const [pendingCompleteRefund, setPendingCompleteRefund] =
    useState<null | RefundItem>(null);
  const [pendingFailRefund, setPendingFailRefund] = useState<null | RefundItem>(
    null,
  );
  const [isMutating, setIsMutating] = useState(false);

  const isHydrated = useHydrated();
  const {
    loadMore,
    results: refunds,
    status: paginationStatus,
  } = usePaginatedQuery(
    api.orders.admin.listRefunds,
    isHydrated
      ? {
          status: statusFilter === "ALL" ? undefined : statusFilter,
        }
      : "skip",
    { initialNumItems: REFUNDS_PAGE_SIZE },
  );

  const approveRefund = useAction(api.orders.admin.approveRefund);
  const rejectRefund = useMutation(api.orders.admin.rejectRefund);
  const completeRefund = useMutation(api.orders.admin.completeRefund);
  const failRefund = useMutation(api.orders.admin.failRefund);

  const handleConfirmApprove = async () => {
    if (!pendingApproveRefund) {
      return;
    }

    setIsMutating(true);

    try {
      await approveRefund({ id: pendingApproveRefund._id });
      toast.add({
        description: `退款单 ${pendingApproveRefund.outRefundNo} 已审核通过。`,
        title: "退款审核已通过",
        type: "success",
      });
      setPendingApproveRefund(null);
    } catch (error) {
      toast.add({
        description: getAdminErrorMessage(error, "通过退款失败，请稍后重试"),
        title: "操作失败",
        type: "error",
      });
    } finally {
      setIsMutating(false);
    }
  };

  const handleConfirmComplete = async () => {
    if (!pendingCompleteRefund) {
      return;
    }

    setIsMutating(true);

    try {
      await completeRefund({ id: pendingCompleteRefund._id });
      toast.add({
        description: `退款单 ${pendingCompleteRefund.outRefundNo} 已标记为退款成功。`,
        title: "退款已完成",
        type: "success",
      });
      setPendingCompleteRefund(null);
    } catch (error) {
      toast.add({
        description: getAdminErrorMessage(error, "标记完成失败，请稍后重试"),
        title: "操作失败",
        type: "error",
      });
    } finally {
      setIsMutating(false);
    }
  };

  const handleConfirmReject = async (reason: string) => {
    if (!pendingRejectRefund) {
      return;
    }

    await rejectRefund({
      id: pendingRejectRefund._id,
      reason: reason || undefined,
    });
    toast.add({
      description: `退款单 ${pendingRejectRefund.outRefundNo} 已驳回。`,
      title: "退款申请已驳回",
      type: "success",
    });
  };

  const handleConfirmFail = async (reason: string) => {
    if (!pendingFailRefund) {
      return;
    }

    await failRefund({
      errorMessage: reason,
      id: pendingFailRefund._id,
    });
    toast.add({
      description: `退款单 ${pendingFailRefund.outRefundNo} 已标记为退款失败。`,
      title: "已标记退款失败",
      type: "success",
    });
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        description="处理用户退款申请与超时支付原路退回；超时支付订单不可驳回。"
        title="退款审核"
      />

      <Card>
        <CardHeader className="gap-4">
          <div className="flex flex-col gap-1">
            <CardTitle>退款审核队列</CardTitle>
            <CardDescription>
              通过退款后将自动释放宠托师占用的服务名额，并关闭对应未放款的可结算记录。
            </CardDescription>
          </div>
          <Tabs
            onValueChange={(value) => {
              if (typeof value === "string" && isRefundStatusFilter(value)) {
                setStatusFilter(value);
              }
            }}
            value={statusFilter}
          >
            <TabsList className="h-auto flex-wrap">
              {REFUND_TABS.map((tab) => (
                <TabsTrigger key={tab.value} value={tab.value}>
                  {tab.label}
                </TabsTrigger>
              ))}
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
          ) : refunds.length === 0 ? (
            <Empty className="border">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <RotateCcw />
                </EmptyMedia>
                <EmptyTitle>当前状态下暂无退款申请</EmptyTitle>
                <EmptyDescription>
                  {statusFilter === "ALL"
                    ? "目前还没有退款申请记录。"
                    : "可切换上方状态标签页查看其他退款记录。"}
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
                    查看全部退款
                  </Button>
                </EmptyContent>
              ) : null}
            </Empty>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>退款单号 / 订单</TableHead>
                  <TableHead>申请人</TableHead>
                  <TableHead>退款金额 / 订单总额</TableHead>
                  <TableHead>退款原因 / 备注</TableHead>
                  <TableHead>状态与支付标识</TableHead>
                  <TableHead>提交时间</TableHead>
                  <TableHead className="text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {refunds.map((refund) => (
                  <RefundTableRow
                    key={refund._id}
                    onApprove={setPendingApproveRefund}
                    onComplete={setPendingCompleteRefund}
                    onFail={setPendingFailRefund}
                    onReject={setPendingRejectRefund}
                    refund={refund}
                  />
                ))}
              </TableBody>
            </Table>
          )}

          <PaginationFooter
            count={refunds.length}
            itemLabel="条退款记录"
            onLoadMore={() => {
              loadMore(REFUNDS_PAGE_SIZE);
            }}
            status={paginationStatus}
          />
        </CardContent>
      </Card>

      <AlertDialog
        onOpenChange={(open) => {
          if (!open && !isMutating) {
            setPendingApproveRefund(null);
          }
        }}
        open={pendingApproveRefund !== null}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认通过退款审核？</AlertDialogTitle>
            <AlertDialogDescription>
              {pendingApproveRefund
                ? `确认通过退款单 ${pendingApproveRefund.outRefundNo}（退款金额 ${formatFen(pendingApproveRefund.amountFen)}）吗？人工台账审核通过后，系统将完成原路退款记录、释放宠托师服务时段名额，并关闭对应的可结算记录。`
                : "通过后将释放宠托师名额并关闭对应可结算记录。"}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isMutating}>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={isMutating}
              onClick={() => {
                void handleConfirmApprove();
              }}
            >
              {isMutating ? <Spinner data-icon="inline-start" /> : null}
              确认通过退款
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        onOpenChange={(open) => {
          if (!open && !isMutating) {
            setPendingCompleteRefund(null);
          }
        }}
        open={pendingCompleteRefund !== null}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认标记退款完成？</AlertDialogTitle>
            <AlertDialogDescription>
              {pendingCompleteRefund
                ? `请确认退款单 ${pendingCompleteRefund.outRefundNo}（${formatFen(pendingCompleteRefund.amountFen)}）已原路打款成功，标记完成后订单将更新为已退款状态。`
                : "请确认已完成原路打款。"}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isMutating}>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={isMutating}
              onClick={() => {
                void handleConfirmComplete();
              }}
            >
              {isMutating ? <Spinner data-icon="inline-start" /> : null}
              确认标记完成
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <ReasonDialog
        confirmLabel="确认驳回"
        confirmVariant="destructive"
        description={
          pendingRejectRefund
            ? `驳回退款单 ${pendingRejectRefund.outRefundNo}（申请人：${pendingRejectRefund.requesterName}），可填写驳回说明留存审计记录。`
            : "驳回退款申请并留存审计记录。"
        }
        maxLength={300}
        onConfirm={handleConfirmReject}
        onOpenChange={(open) => {
          if (!open) {
            setPendingRejectRefund(null);
          }
        }}
        open={pendingRejectRefund !== null}
        placeholder="可选填写驳回原因，例如：服务已完成且未发现违约情况..."
        reasonLabel="驳回原因（可选）"
        required={false}
        title="驳回退款申请"
      />

      <ReasonDialog
        confirmLabel="确认标记失败"
        confirmVariant="destructive"
        description={
          pendingFailRefund
            ? `将处理中的退款单 ${pendingFailRefund.outRefundNo} 标记为失败，请填写渠道失败原因以便后续重新发起审核。`
            : "请填写退款失败原因。"
        }
        maxLength={500}
        onConfirm={handleConfirmFail}
        onOpenChange={(open) => {
          if (!open) {
            setPendingFailRefund(null);
          }
        }}
        open={pendingFailRefund !== null}
        placeholder="请填写支付渠道返回的错误信息或失败说明..."
        reasonLabel="失败原因"
        required={true}
        title="标记退款失败"
      />
    </div>
  );
};

export default RefundsPageClient;
