"use client";

import type { FunctionReturnType } from "convex/server";
import type { FormEvent } from "react";

import { api } from "@pet-sitting/backend/api-spec";
import { useMutation, usePaginatedQuery } from "convex/react";
import { AlertCircle, CheckCircle2, Landmark } from "lucide-react";
import { useState } from "react";

import PageHeader from "@/components/shared/page-header";
import PaginationFooter from "@/components/shared/pagination-footer";
import StatusBadge from "@/components/shared/status-badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
} from "@/lib/formatters";

type SettlementItem = FunctionReturnType<
  typeof api.marketplace.admin.listSettlements
>["page"][number];

type SettlementStatusFilter =
  | "ALL"
  | "CANCELLED"
  | "ELIGIBLE"
  | "FAILED"
  | "ON_HOLD"
  | "PROCESSING"
  | "SETTLED";

const MAX_NOTE_LENGTH = 200;
const PAGE_SIZE = 20;

const SETTLEMENT_TABS: readonly {
  label: string;
  value: SettlementStatusFilter;
}[] = [
  { label: "全部", value: "ALL" },
  { label: "可结算", value: "ELIGIBLE" },
  { label: "冻结中", value: "ON_HOLD" },
  { label: "处理中", value: "PROCESSING" },
  { label: "已结算", value: "SETTLED" },
  { label: "失败", value: "FAILED" },
  { label: "已取消", value: "CANCELLED" },
];

const isSettlementStatusFilter = (
  value: unknown,
): value is SettlementStatusFilter => {
  return SETTLEMENT_TABS.some((tab) => tab.value === value);
};

const SettlementsPageClient = () => {
  const [statusFilter, setStatusFilter] =
    useState<SettlementStatusFilter>("ALL");
  const [settleTarget, setSettleTarget] = useState<null | SettlementItem>(null);
  const [channelOrderId, setChannelOrderId] = useState("");
  const [note, setNote] = useState("");
  const [errorMessage, setErrorMessage] = useState<null | string>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const isHydrated = useHydrated();
  const {
    loadMore,
    results: settlements,
    status: paginationStatus,
  } = usePaginatedQuery(
    api.marketplace.admin.listSettlements,
    isHydrated
      ? {
          status: statusFilter === "ALL" ? undefined : statusFilter,
        }
      : "skip",
    { initialNumItems: PAGE_SIZE },
  );

  const settleRecord = useMutation(api.marketplace.admin.settleRecord);

  const openSettleDialog = (record: SettlementItem) => {
    setSettleTarget(record);
    setChannelOrderId(record.channelOrderId);
    setNote("");
    setErrorMessage(null);
  };

  const handleDialogOpenChange = (open: boolean) => {
    if (!open && !isSubmitting) {
      setSettleTarget(null);
      setChannelOrderId("");
      setNote("");
      setErrorMessage(null);
    }
  };

  const handleConfirmSettle = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (!settleTarget) {
      return;
    }

    const trimmedNote = note.trim();

    if ([...trimmedNote].length > MAX_NOTE_LENGTH) {
      setErrorMessage(`备注请控制在 ${String(MAX_NOTE_LENGTH)} 字以内`);
      return;
    }

    const trimmedChannelOrderId = channelOrderId.trim();

    setErrorMessage(null);
    setIsSubmitting(true);

    try {
      await settleRecord({
        channelOrderId: trimmedChannelOrderId || undefined,
        id: settleTarget._id,
        note: trimmedNote || undefined,
      });

      toast.add({
        description: `结算单 ${settleTarget.outOrderNo} 已完成放款（宠托师到手 ${formatFen(settleTarget.sitterPayoutFen)}）。`,
        title: "结算放款已完成",
        type: "success",
      });

      setSettleTarget(null);
      setChannelOrderId("");
      setNote("");
    } catch (error) {
      setErrorMessage(getAdminErrorMessage(error, "放款失败，请稍后重试"));
    } finally {
      setIsSubmitting(false);
    }
  };

  const renderActionCell = (record: SettlementItem) => {
    const canSettle =
      record.status === "ELIGIBLE" || record.status === "FAILED";

    if (!canSettle) {
      return <span className="text-xs text-muted-foreground">—</span>;
    }

    if (record.hasOpenDispute) {
      return (
        <Button disabled size="sm" type="button" variant="outline">
          存在未结争议
        </Button>
      );
    }

    return (
      <Button
        onClick={() => {
          openSettleDialog(record);
        }}
        size="sm"
        type="button"
      >
        <CheckCircle2 data-icon="inline-start" />
        确认放款
      </Button>
    );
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

    if (settlements.length === 0) {
      return (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Landmark />
            </EmptyMedia>
            <EmptyTitle>
              {statusFilter === "ALL"
                ? "暂无结算台账记录"
                : "当前状态下无结算单"}
            </EmptyTitle>
            <EmptyDescription>
              {statusFilter === "ALL"
                ? "订单支付并进入托管周期后，分账记录会实时汇总到此台账。"
                : "可切换其他结算状态标签查看全部托管资金记录。"}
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
                查看全部结算单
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
            <TableHead>结算单号 / 宠托师</TableHead>
            <TableHead>实付 / 基准金额</TableHead>
            <TableHead>宠托师到手 / 平台收入</TableHead>
            <TableHead>状态 / 冻结原因</TableHead>
            <TableHead>更新时间</TableHead>
            <TableHead className="text-right">操作</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {settlements.map((record) => (
            <TableRow key={record._id}>
              <TableCell>
                <div className="flex flex-col gap-0.5">
                  <span className="font-mono font-medium">
                    {record.outOrderNo}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {record.sitterName}
                  </span>
                  {record.channelOrderId ? (
                    <span className="font-mono text-xs text-muted-foreground">
                      渠道单号：{record.channelOrderId}
                    </span>
                  ) : null}
                </div>
              </TableCell>
              <TableCell>
                <div className="flex flex-col gap-0.5 tabular-nums">
                  <span className="font-medium">
                    实付 {formatFen(record.ownerPayFen)}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    基准 {formatFen(record.baseAmountFen)} + 宠主费{" "}
                    {formatFen(record.ownerFeeFen)}
                  </span>
                </div>
              </TableCell>
              <TableCell>
                <div className="flex flex-col gap-1 tabular-nums">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium">
                      到手 {formatFen(record.sitterPayoutFen)}
                    </span>
                    {record.earlyBirdApplied ? (
                      <Badge variant="secondary">早鸟免佣</Badge>
                    ) : null}
                  </div>
                  <span className="text-xs text-muted-foreground">
                    平台 {formatFen(record.platformRevenueFen)} · 抽佣{" "}
                    {formatFen(record.sitterFeeFen)}
                  </span>
                </div>
              </TableCell>
              <TableCell className="max-w-xs wrap-break-word whitespace-normal">
                <div className="flex flex-col items-start gap-1">
                  <StatusBadge status={record.status} />
                  {record.hasOpenDispute ? (
                    <span className="text-xs text-destructive">
                      存在未结争议
                    </span>
                  ) : null}
                  {record.holdReason ? (
                    <span className="text-xs text-muted-foreground">
                      {record.holdReason}
                    </span>
                  ) : null}
                  {!record.holdReason && record.lastError ? (
                    <span className="text-xs text-destructive">
                      {record.lastError}
                    </span>
                  ) : null}
                </div>
              </TableCell>
              <TableCell>
                <div className="flex flex-col gap-0.5 text-xs tabular-nums">
                  <span>{formatDateTime(record.updatedAt)}</span>
                  {record.settledAt !== null ? (
                    <span className="text-muted-foreground">
                      放款：{formatDateTime(record.settledAt)}
                    </span>
                  ) : null}
                </div>
              </TableCell>
              <TableCell className="text-right">
                {renderActionCell(record)}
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
        description="核对双边分账恒等式（实付 = 基准 + 宠主费 = 宠托师到手 + 平台收入），处理可结算订单放款。"
        title="资金托管与结算台账"
      />

      <Card>
        <CardHeader className="gap-4">
          <div className="flex flex-col gap-1">
            <CardTitle>结算记录列表</CardTitle>
            <CardDescription>
              按状态筛选托管记录，确认无未结争议后执行人工或渠道放款。
            </CardDescription>
          </div>
          <div className="max-w-full overflow-x-auto">
            <Tabs
              onValueChange={(value) => {
                if (isSettlementStatusFilter(value)) {
                  setStatusFilter(value);
                }
              }}
              value={statusFilter}
            >
              <TabsList>
                {SETTLEMENT_TABS.map((tab) => (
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
            count={settlements.length}
            itemLabel="条结算记录"
            onLoadMore={() => {
              loadMore(PAGE_SIZE);
            }}
            status={paginationStatus}
          />
        </CardContent>
      </Card>

      <Dialog
        onOpenChange={handleDialogOpenChange}
        open={settleTarget !== null}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>确认结算放款</DialogTitle>
            <DialogDescription>
              {settleTarget
                ? `即将向「${settleTarget.sitterName}」结算放款 ${formatFen(settleTarget.sitterPayoutFen)}（结算单 ${settleTarget.outOrderNo}，平台收入 ${formatFen(settleTarget.platformRevenueFen)}）。`
                : "确认执行结算放款。"}
            </DialogDescription>
          </DialogHeader>

          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              void handleConfirmSettle(event);
            }}
          >
            {errorMessage ? (
              <Alert variant="destructive">
                <AlertCircle />
                <AlertTitle>放款失败</AlertTitle>
                <AlertDescription>{errorMessage}</AlertDescription>
              </Alert>
            ) : null}

            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="settlement-channel-order-id">
                  渠道流水号（可选）
                </FieldLabel>
                <Input
                  disabled={isSubmitting}
                  id="settlement-channel-order-id"
                  onChange={(event) => {
                    setChannelOrderId(event.target.value);
                  }}
                  placeholder="留空将自动生成手工台账单号"
                  value={channelOrderId}
                />
              </Field>

              <Field>
                <FieldLabel htmlFor="settlement-note">
                  放款备注（可选）
                </FieldLabel>
                <Textarea
                  disabled={isSubmitting}
                  id="settlement-note"
                  maxLength={MAX_NOTE_LENGTH}
                  onChange={(event) => {
                    setNote(event.target.value);
                  }}
                  placeholder="可记录对账批次号或放款说明…"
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
                disabled={isSubmitting}
                onClick={() => {
                  handleDialogOpenChange(false);
                }}
                type="button"
                variant="outline"
              >
                取消
              </Button>
              <Button disabled={isSubmitting} type="submit">
                {isSubmitting ? <Spinner data-icon="inline-start" /> : null}
                确认放款
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default SettlementsPageClient;
