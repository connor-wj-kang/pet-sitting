"use client";

import type { FunctionReturnType } from "convex/server";
import type { FormEvent } from "react";

import { api } from "@pet-sitting/backend/api-spec";
import { useAction, useMutation, usePaginatedQuery } from "convex/react";
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  RefreshCw,
  Wallet,
  XCircle,
} from "lucide-react";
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

type WithdrawalStatusFilter =
  | "ALL"
  | "CANCELLED"
  | "FAILED"
  | "PAID"
  | "PENDING"
  | "PROCESSING"
  | "REJECTED"
  | "WAIT_USER_CONFIRM";

const MAX_NOTE_LENGTH = 200;
const PAGE_SIZE = 20;

const WITHDRAWAL_TABS: readonly {
  label: string;
  value: WithdrawalStatusFilter;
}[] = [
  { label: "待审核", value: "PENDING" },
  { label: "待确认收款", value: "WAIT_USER_CONFIRM" },
  { label: "处理中", value: "PROCESSING" },
  { label: "已打款", value: "PAID" },
  { label: "打款失败", value: "FAILED" },
  { label: "已撤销", value: "CANCELLED" },
  { label: "已驳回", value: "REJECTED" },
  { label: "全部", value: "ALL" },
];

const isWithdrawalStatusFilter = (
  value: unknown,
): value is WithdrawalStatusFilter => {
  return WITHDRAWAL_TABS.some((tab) => tab.value === value);
};

const getWithdrawalStatusBadgeLabel = (
  status: WithdrawalItem["status"],
): string | undefined => {
  if (status === "PAID") {
    return "已打款";
  }

  if (status === "CANCELLED") {
    return "已撤销";
  }

  return undefined;
};

const WithdrawalsPageClient = () => {
  const [statusFilter, setStatusFilter] =
    useState<WithdrawalStatusFilter>("PENDING");
  const [approveTarget, setApproveTarget] = useState<null | WithdrawalItem>(
    null,
  );
  const [rejectTarget, setRejectTarget] = useState<null | WithdrawalItem>(null);
  const [cancelTarget, setCancelTarget] = useState<null | WithdrawalItem>(null);
  const [syncingId, setSyncingId] = useState<null | string>(null);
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

  const approveWithdrawal = useAction(api.marketplace.admin.approveWithdrawal);
  const rejectWithdrawal = useMutation(api.marketplace.admin.rejectWithdrawal);
  const cancelWithdrawal = useAction(api.marketplace.admin.cancelWithdrawal);
  const syncWithdrawal = useAction(api.marketplace.admin.syncWithdrawal);

  const openApproveDialog = (item: WithdrawalItem) => {
    setApproveTarget(item);
    setNote("");
    setErrorMessage(null);
  };

  const handleApproveDialogOpenChange = (open: boolean) => {
    if (!open && !isApproving) {
      setApproveTarget(null);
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

    setErrorMessage(null);
    setIsApproving(true);

    try {
      const updated = await approveWithdrawal({
        id: approveTarget._id,
        note: trimmedNote || undefined,
      });

      const toastDescription =
        updated.status === "WAIT_USER_CONFIRM"
          ? `已向微信发起 ${formatFen(approveTarget.netAmountFen)} 商家转账，等待「${approveTarget.sitterName}」在小程序内确认收款。`
          : updated.status === "PAID"
            ? `已为「${approveTarget.sitterName}」完成 ${formatFen(approveTarget.netAmountFen)} 提现打款。`
            : `已为「${approveTarget.sitterName}」提交 ${formatFen(approveTarget.netAmountFen)} 微信商家转账，当前状态：${getStatusLabel(updated.status)}。`;

      toast.add({
        description: toastDescription,
        title:
          updated.status === "WAIT_USER_CONFIRM"
            ? "已发起商家转账"
            : "提现已通过打款",
        type: "success",
      });

      setApproveTarget(null);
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

    await rejectWithdrawal({
      id: rejectTarget._id,
      note: reason || undefined,
    });

    toast.add({
      description: `已驳回「${rejectTarget.sitterName}」的提现申请，关联结算单已释放回可提现余额。`,
      title: "提现申请已驳回",
      type: "success",
    });
  };

  const handleConfirmCancel = async (reason: string) => {
    if (!cancelTarget) {
      return;
    }

    await cancelWithdrawal({
      id: cancelTarget._id,
      reason: reason || undefined,
    });

    toast.add({
      description: `已向微信发起「${cancelTarget.sitterName}」商家转账撤销请求，撤销完成后资金将自动释放回可提现余额。`,
      title: "已提交撤销请求",
      type: "success",
    });
  };

  const handleSync = async (item: WithdrawalItem) => {
    setSyncingId(item._id);

    try {
      const updated = await syncWithdrawal({ id: item._id });
      toast.add({
        description: `最新转账状态：${getStatusLabel(updated.status)}${updated.transferFailReason ? `（${updated.transferFailReason}）` : ""}`,
        title: "已同步微信转账状态",
        type: "success",
      });
    } catch (error) {
      toast.add({
        description: getAdminErrorMessage(error, "同步微信转账状态失败"),
        title: "同步失败",
        type: "error",
      });
    } finally {
      setSyncingId(null);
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
                : "可切换至其他状态标签查看待确认收款、历史打款或失败撤销记录。"}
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
            <TableHead>备注 / 微信转账单号</TableHead>
            <TableHead>状态 / 处理时间</TableHead>
            <TableHead className="text-right">操作</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {withdrawals.map((item) => {
            const billNo = item.wechatTransferBillNo || item.channelOrderId;
            const isInFlight =
              item.status === "WAIT_USER_CONFIRM" ||
              item.status === "PROCESSING";

            return (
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
                    {item.outBillNo ? (
                      <span className="font-mono text-xs text-muted-foreground">
                        商户单号：{item.outBillNo}
                      </span>
                    ) : null}
                    {billNo ? (
                      <span className="font-mono text-xs text-muted-foreground">
                        微信单号：{billNo}
                      </span>
                    ) : null}
                    {item.transferFailReason ? (
                      <span className="text-xs wrap-break-word text-destructive">
                        原因：{item.transferFailReason}
                      </span>
                    ) : null}
                  </div>
                </TableCell>
                <TableCell>
                  <div className="flex flex-col items-start gap-1">
                    <StatusBadge
                      label={getWithdrawalStatusBadgeLabel(item.status)}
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
                  ) : isInFlight ? (
                    <div className="flex items-center justify-end gap-2">
                      <Button
                        disabled={syncingId === item._id}
                        onClick={() => {
                          void handleSync(item);
                        }}
                        size="sm"
                        type="button"
                        variant="outline"
                      >
                        {syncingId === item._id ? (
                          <Spinner data-icon="inline-start" />
                        ) : (
                          <RefreshCw data-icon="inline-start" />
                        )}
                        同步状态
                      </Button>
                      <Button
                        onClick={() => {
                          setCancelTarget(item);
                        }}
                        size="sm"
                        type="button"
                        variant="outline"
                      >
                        <Ban data-icon="inline-start" />
                        撤销转账
                      </Button>
                    </div>
                  ) : (
                    <span className="text-xs text-muted-foreground">—</span>
                  )}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    );
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        description="审核宠托师微信零钱提现申请；通过后调用微信新版商家转账（1005 佣金报酬），宠托师确认收款后秒到零钱。"
        title="宠托师提现审核"
      />

      <Card>
        <CardHeader className="gap-4">
          <div className="flex flex-col gap-1">
            <CardTitle>提现申请列表</CardTitle>
            <CardDescription>
              默认展示待审核申请；已发起转账的单据支持同步微信状态或撤销未领取的转账（超时/失败/撤销自动释放余额）。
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
            <DialogTitle>确认发起微信商家转账</DialogTitle>
            <DialogDescription>
              {approveTarget
                ? `即将通过微信支付（1005 佣金报酬）向「${approveTarget.sitterName}」发起 ${formatFen(approveTarget.netAmountFen)} 商家转账（关联 ${String(approveTarget.settlementCount)} 笔结算单）。受理成功后宠托师将在小程序内点击「确认收款」入账零钱。`
                : "确认发起微信商家转账。"}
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
                  placeholder="可记录财务核对备注，商户转账单号由系统自动生成…"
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
                确认发起转账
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

      <ReasonDialog
        confirmLabel="确认撤销转账"
        confirmVariant="destructive"
        description={
          cancelTarget
            ? `向微信支付申请撤销「${cancelTarget.sitterName}」的 ${formatFen(cancelTarget.netAmountFen)} 待收款转账单。撤销完成后资金将退回商户运营账户并自动释放宠托师可提现余额。`
            : "向微信支付申请撤销当前未确认收款的商家转账单。"
        }
        maxLength={MAX_NOTE_LENGTH}
        onConfirm={handleConfirmCancel}
        onOpenChange={(open) => {
          if (!open) {
            setCancelTarget(null);
          }
        }}
        open={cancelTarget !== null}
        placeholder="可填写撤销原因（如信息核对有误）…"
        reasonLabel="撤销说明（可选）"
        required={false}
        title="撤销微信商家转账"
      />
    </div>
  );
};

export default WithdrawalsPageClient;
