"use client";

import type { FunctionReturnType } from "convex/server";
import type { FormEvent } from "react";

import { api } from "@pet-sitting/backend/api-spec";
import { useMutation, usePaginatedQuery } from "convex/react";
import { AlertCircle, CheckCircle2, Wallet, XCircle } from "lucide-react";
import { useState } from "react";

import PageHeader from "@/components/shared/page-header";
import PaginationFooter from "@/components/shared/pagination-footer";
import ReasonDialog from "@/components/shared/reason-dialog";
import StatusBadge from "@/components/shared/status-badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { useHydrated } from "@/hooks/use-hydrated";
import {
  formatDateTime,
  formatFen,
  getAdminErrorMessage,
  getStatusLabel,
} from "@/lib/formatters";

type WithdrawalItem = FunctionReturnType<
  typeof api.marketplace.admin.listWithdrawals
>["page"][number];

type WithdrawalStatusFilter = "ALL" | "PAID" | "PENDING" | "REJECTED";

const MAX_NOTE_LENGTH = 200;
const PAGE_SIZE = 20;

const WITHDRAWAL_TABS: readonly {
  label: string;
  value: WithdrawalStatusFilter;
}[] = [
  { label: "待审核", value: "PENDING" },
  { label: "已打款", value: "PAID" },
  { label: "已驳回", value: "REJECTED" },
  { label: "全部", value: "ALL" },
];

const isWithdrawalStatusFilter = (
  value: unknown,
): value is WithdrawalStatusFilter => {
  return WITHDRAWAL_TABS.some((tab) => tab.value === value);
};

const WithdrawalsPageClient = () => {
  const [statusFilter, setStatusFilter] =
    useState<WithdrawalStatusFilter>("PENDING");
  const [approveTarget, setApproveTarget] = useState<null | WithdrawalItem>(
    null,
  );
  const [rejectTarget, setRejectTarget] = useState<null | WithdrawalItem>(null);
  const [channelOrderId, setChannelOrderId] = useState("");
  const [note, setNote] = useState("");
  const [errorMessage, setErrorMessage] = useState<null | string>(null);
  const [isApproving, setIsApproving] = useState(false);

  const isHydrated = useHydrated();
  const {
    loadMore,
    results: withdrawals,
    status: paginationStatus,
  } = usePaginatedQuery(
    api.marketplace.admin.listWithdrawals,
    isHydrated
      ? {
          status: statusFilter === "ALL" ? undefined : statusFilter,
        }
      : "skip",
    { initialNumItems: PAGE_SIZE },
  );

  const processWithdrawal = useMutation(
    api.marketplace.admin.processWithdrawal,
  );

  const openApproveDialog = (item: WithdrawalItem) => {
    setApproveTarget(item);
    setChannelOrderId(item.channelOrderId);
    setNote("");
    setErrorMessage(null);
  };

  const handleApproveDialogOpenChange = (open: boolean) => {
    if (!open && !isApproving) {
      setApproveTarget(null);
      setChannelOrderId("");
      setNote("");
      setErrorMessage(null);
    }
  };

  const handleConfirmApprove = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (!approveTarget) {
      return;
    }

    const trimmedNote = note.trim();

    if ([...trimmedNote].length > MAX_NOTE_LENGTH) {
      setErrorMessage(`备注请控制在 ${String(MAX_NOTE_LENGTH)} 字以内`);
      return;
    }

    const trimmedChannelOrderId = channelOrderId.trim();

    setErrorMessage(null);
    setIsApproving(true);

    try {
      await processWithdrawal({
        action: "APPROVE",
        channelOrderId: trimmedChannelOrderId || undefined,
        id: approveTarget._id,
        note: trimmedNote || undefined,
      });

      toast.add({
        description: `已为「${approveTarget.sitterName}」完成 ${formatFen(approveTarget.netAmountFen)} 提现打款。`,
        title: "提现已通过打款",
        type: "success",
      });

      setApproveTarget(null);
      setChannelOrderId("");
      setNote("");
    } catch (error) {
      setErrorMessage(getAdminErrorMessage(error, "打款处理失败，请稍后重试"));
    } finally {
      setIsApproving(false);
    }
  };

  const handleConfirmReject = async (reason: string) => {
    if (!rejectTarget) {
      return;
    }

    await processWithdrawal({
      action: "REJECT",
      id: rejectTarget._id,
      note: reason,
    });

    toast.add({
      description: `已驳回「${rejectTarget.sitterName}」的提现申请，关联结算单已释放回可提现余额。`,
      title: "提现申请已驳回",
      type: "success",
    });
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

    if (withdrawals.length === 0) {
      return (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Wallet />
            </EmptyMedia>
            <EmptyTitle>
              {statusFilter === "PENDING"
                ? "当前没有待审核的提现申请"
                : "当前状态下暂无提现记录"}
            </EmptyTitle>
            <EmptyDescription>
              {statusFilter === "ALL"
                ? "宠托师发起微信零钱提现申请后将实时出现在这里。"
                : "可切换至其他状态标签查看历史打款或已驳回记录。"}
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
                查看全部提现记录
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
            <TableHead>宠托师</TableHead>
            <TableHead>提现金额 / 实际到账</TableHead>
            <TableHead>关联结算单数 / 渠道</TableHead>
            <TableHead>备注 / 渠道单号</TableHead>
            <TableHead>状态 / 处理时间</TableHead>
            <TableHead className="text-right">操作</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {withdrawals.map((item) => (
            <TableRow key={item._id}>
              <TableCell>
                <div className="flex flex-col gap-0.5">
                  <span className="font-medium">{item.sitterName}</span>
                  <span className="font-mono text-xs text-muted-foreground">
                    {item._id}
                  </span>
                </div>
              </TableCell>
              <TableCell>
                <div className="flex flex-col gap-0.5 tabular-nums">
                  <span className="font-medium">
                    申请 {formatFen(item.amountFen)}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    到账 {formatFen(item.netAmountFen)} · 手续费{" "}
                    {formatFen(item.feeFen)}
                  </span>
                </div>
              </TableCell>
              <TableCell>
                <div className="flex flex-col gap-0.5">
                  <span className="font-medium tabular-nums">
                    {String(item.settlementCount)} 笔结算单
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {getStatusLabel(item.channel)}
                  </span>
                </div>
              </TableCell>
              <TableCell className="max-w-xs whitespace-normal">
                <div className="flex flex-col gap-0.5">
                  <span className="text-sm wrap-break-word">
                    {item.note || "—"}
                  </span>
                  {item.channelOrderId ? (
                    <span className="font-mono text-xs text-muted-foreground">
                      渠道单号：{item.channelOrderId}
                    </span>
                  ) : null}
                </div>
              </TableCell>
              <TableCell>
                <div className="flex flex-col items-start gap-1">
                  <StatusBadge
                    label={item.status === "PAID" ? "已打款" : undefined}
                    status={item.status}
                  />
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {item.processedAt !== null
                      ? formatDateTime(item.processedAt)
                      : `申请：${formatDateTime(item._creationTime)}`}
                  </span>
                </div>
              </TableCell>
              <TableCell className="text-right">
                {item.status === "PENDING" ? (
                  <div className="flex items-center justify-end gap-2">
                    <Button
                      onClick={() => {
                        openApproveDialog(item);
                      }}
                      size="sm"
                      type="button"
                    >
                      <CheckCircle2 data-icon="inline-start" />
                      通过打款
                    </Button>
                    <Button
                      onClick={() => {
                        setRejectTarget(item);
                      }}
                      size="sm"
                      type="button"
                      variant="outline"
                    >
                      <XCircle data-icon="inline-start" />
                      驳回
                    </Button>
                  </div>
                ) : (
                  <span className="text-xs text-muted-foreground">—</span>
                )}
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
        description="审核宠托师微信零钱提现申请；驳回后关联结算单将自动释放回可提现余额。"
        title="宠托师提现审核"
      />

      <Card>
        <CardHeader className="gap-4">
          <div className="flex flex-col gap-1">
            <CardTitle>提现申请列表</CardTitle>
            <CardDescription>
              默认展示待审核申请，可核对关联结算单笔数后执行打款或驳回释放。
            </CardDescription>
          </div>
          <div className="max-w-full overflow-x-auto">
            <Tabs
              onValueChange={(value) => {
                if (isWithdrawalStatusFilter(value)) {
                  setStatusFilter(value);
                }
              }}
              value={statusFilter}
            >
              <TabsList>
                {WITHDRAWAL_TABS.map((tab) => (
                  <TabsTrigger key={tab.value} value={tab.value}>
                    {tab.label}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          </div>
        </CardHeader>

        <CardContent className="flex flex-col gap-4">
          {renderContent()}
          <PaginationFooter
            count={withdrawals.length}
            itemLabel="条提现记录"
            onLoadMore={() => {
              loadMore(PAGE_SIZE);
            }}
            status={paginationStatus}
          />
        </CardContent>
      </Card>

      <Dialog
        onOpenChange={handleApproveDialogOpenChange}
        open={approveTarget !== null}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>确认通过打款</DialogTitle>
            <DialogDescription>
              {approveTarget
                ? `即将向「${approveTarget.sitterName}」打款 ${formatFen(approveTarget.netAmountFen)}（关联 ${String(approveTarget.settlementCount)} 笔结算单，渠道：${getStatusLabel(approveTarget.channel)}）。`
                : "确认执行提现打款。"}
            </DialogDescription>
          </DialogHeader>

          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              void handleConfirmApprove(event);
            }}
          >
            {errorMessage ? (
              <Alert variant="destructive">
                <AlertCircle />
                <AlertTitle>处理失败</AlertTitle>
                <AlertDescription>{errorMessage}</AlertDescription>
              </Alert>
            ) : null}

            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="withdrawal-channel-order-id">
                  渠道打款单号（可选）
                </FieldLabel>
                <Input
                  disabled={isApproving}
                  id="withdrawal-channel-order-id"
                  onChange={(event) => {
                    setChannelOrderId(event.target.value);
                  }}
                  placeholder="留空将自动生成微信零钱流水号"
                  value={channelOrderId}
                />
              </Field>

              <Field>
                <FieldLabel htmlFor="withdrawal-approve-note">
                  打款备注（可选）
                </FieldLabel>
                <Textarea
                  disabled={isApproving}
                  id="withdrawal-approve-note"
                  maxLength={MAX_NOTE_LENGTH}
                  onChange={(event) => {
                    setNote(event.target.value);
                  }}
                  placeholder="可记录微信商户批次号或财务备注…"
                  rows={3}
                  value={note}
                />
                <FieldDescription>
                  {String([...note.trim()].length)} / {String(MAX_NOTE_LENGTH)}{" "}
                  字
                </FieldDescription>
              </Field>
            </FieldGroup>

            <DialogFooter>
              <Button
                disabled={isApproving}
                onClick={() => {
                  handleApproveDialogOpenChange(false);
                }}
                type="button"
                variant="outline"
              >
                取消
              </Button>
              <Button disabled={isApproving} type="submit">
                {isApproving ? <Spinner data-icon="inline-start" /> : null}
                确认通过打款
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ReasonDialog
        confirmLabel="确认驳回"
        confirmVariant="destructive"
        description={
          rejectTarget
            ? `驳回「${rejectTarget.sitterName}」的 ${formatFen(rejectTarget.amountFen)} 提现申请后，关联的 ${String(rejectTarget.settlementCount)} 笔结算单将自动释放回可提现余额。`
            : "驳回后关联结算单将自动释放回可提现余额。"
        }
        maxLength={MAX_NOTE_LENGTH}
        onConfirm={handleConfirmReject}
        onOpenChange={(open) => {
          if (!open) {
            setRejectTarget(null);
          }
        }}
        open={rejectTarget !== null}
        placeholder="可填写驳回说明，留空将使用系统默认提示…"
        reasonLabel="驳回备注（可选）"
        required={false}
        title="驳回提现申请"
      />
    </div>
  );
};

export default WithdrawalsPageClient;
