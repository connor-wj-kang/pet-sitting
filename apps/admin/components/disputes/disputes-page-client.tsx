"use client";

import type { FunctionReturnType } from "convex/server";
import type { FormEvent } from "react";

import { api } from "@pet-sitting/backend/api-spec";
import { useMutation, usePaginatedQuery } from "convex/react";
import { Scale } from "lucide-react";
import Image from "next/image";
import { useState } from "react";

import PageHeader from "@/components/shared/page-header";
import PaginationFooter from "@/components/shared/pagination-footer";
import StatusBadge from "@/components/shared/status-badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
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
import { Separator } from "@/components/ui/separator";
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
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useHydrated } from "@/hooks/use-hydrated";
import {
  formatDateTime,
  formatFen,
  getAdminErrorMessage,
  getStatusLabel,
} from "@/lib/formatters";

type DisputeDialogBodyProps = {
  dispute: DisputeItem;
  onClose: () => void;
};

type DisputeItem = FunctionReturnType<
  typeof api.marketplace.admin.listDisputes
>["page"][number];

type DisputeResolutionAction = "REFUND" | "RELEASE";
type DisputeStatus = DisputeItem["status"];
type DisputeStatusFilter = "ALL" | DisputeStatus;

type DisputeTableRowProps = {
  dispute: DisputeItem;
  onSelect: (id: DisputeItem["_id"]) => void;
};

const DISPUTES_PAGE_SIZE = 25;
const MAX_RESOLUTION_CHARS = 300;

const DISPUTE_TABS: readonly { label: string; value: DisputeStatusFilter }[] = [
  { label: "待处理", value: "OPEN" },
  { label: "核查中", value: "UNDER_REVIEW" },
  { label: "已放款", value: "RESOLVED_RELEASE" },
  { label: "已裁决退款", value: "RESOLVED_REFUND" },
  { label: "已关闭", value: "CLOSED" },
  { label: "全部", value: "ALL" },
];

const isDisputeStatusFilter = (value: string): value is DisputeStatusFilter => {
  return DISPUTE_TABS.some((tab) => tab.value === value);
};

const isResolvableDispute = (status: DisputeStatus): boolean => {
  return status === "OPEN" || status === "UNDER_REVIEW";
};

const DisputeTableRow = ({ dispute, onSelect }: DisputeTableRowProps) => {
  const canResolve = isResolvableDispute(dispute.status);

  return (
    <TableRow>
      <TableCell>
        <div className="flex flex-col gap-1">
          <span className="font-medium text-foreground">
            {dispute.category}
          </span>
          <div className="flex items-center gap-1.5">
            <StatusBadge status={dispute.openedRole} />
            <span className="text-xs text-muted-foreground">
              {dispute.openerName || "—"}
            </span>
          </div>
        </div>
      </TableCell>
      <TableCell>
        <div className="flex flex-col gap-1">
          <span className="font-mono text-xs text-muted-foreground">
            {dispute.orderId}
          </span>
          <div className="flex items-center gap-1.5">
            <span className="font-medium tabular-nums">
              {formatFen(dispute.orderAmountFen)}
            </span>
            {dispute.orderStatus ? (
              <Badge variant="outline">
                {getStatusLabel(dispute.orderStatus)}
              </Badge>
            ) : null}
          </div>
        </div>
      </TableCell>
      <TableCell className="max-w-72 whitespace-normal">
        <div className="flex flex-col gap-1">
          <span className="line-clamp-2 text-sm wrap-break-word">
            {dispute.description || "未填写详细描述"}
          </span>
          {dispute.resolvedEvidenceUrls.length > 0 ? (
            <span className="text-xs text-muted-foreground">
              含 {String(dispute.resolvedEvidenceUrls.length)} 张证据图
            </span>
          ) : null}
        </div>
      </TableCell>
      <TableCell className="max-w-56 whitespace-normal">
        <div className="flex flex-col gap-1 text-xs">
          <StatusBadge status={dispute.status} />
          {dispute.resolution ? (
            <span className="line-clamp-2 wrap-break-word text-muted-foreground">
              {dispute.resolution}
            </span>
          ) : null}
        </div>
      </TableCell>
      <TableCell className="text-muted-foreground tabular-nums">
        {formatDateTime(dispute._creationTime)}
      </TableCell>
      <TableCell className="text-right">
        <Button
          onClick={() => {
            onSelect(dispute._id);
          }}
          size="sm"
          type="button"
          variant={canResolve ? "default" : "outline"}
        >
          {canResolve ? "裁决" : "查看"}
        </Button>
      </TableCell>
    </TableRow>
  );
};

const DisputeDialogBody = ({ dispute, onClose }: DisputeDialogBodyProps) => {
  const resolveDispute = useMutation(api.marketplace.admin.resolveDispute);
  const [action, setAction] = useState<DisputeResolutionAction>("RELEASE");
  const [resolution, setResolution] = useState("");
  const [errorMessage, setErrorMessage] = useState<null | string>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const canResolve = isResolvableDispute(dispute.status);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = resolution.trim();

    if (trimmed.length === 0) {
      setErrorMessage("请填写裁决结论后再提交");
      return;
    }

    if ([...trimmed].length > MAX_RESOLUTION_CHARS) {
      setErrorMessage(
        `裁决结论请控制在 ${String(MAX_RESOLUTION_CHARS)} 字以内`,
      );
      return;
    }

    setErrorMessage(null);
    setIsSubmitting(true);

    try {
      await resolveDispute({
        action,
        id: dispute._id,
        resolution: trimmed,
      });

      toast.add({
        description:
          action === "RELEASE"
            ? `已裁决放款给宠托师（订单 ${dispute.orderId}）。`
            : `已裁决退款给宠主（订单 ${dispute.orderId}）。`,
        title: "争议裁决已完成",
        type: "success",
      });
      onClose();
    } catch (error) {
      setErrorMessage(getAdminErrorMessage(error, "提交裁决失败，请稍后重试"));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <dl
        className="
          grid grid-cols-2 gap-3 rounded-lg border bg-muted/30 p-3 text-sm
        "
      >
        <div className="flex flex-col gap-1">
          <dt className="text-xs text-muted-foreground">争议类型</dt>
          <dd className="font-medium">{dispute.category}</dd>
        </div>
        <div className="flex flex-col gap-1">
          <dt className="text-xs text-muted-foreground">发起方</dt>
          <dd className="flex items-center gap-1.5">
            <StatusBadge status={dispute.openedRole} />
            <span>{dispute.openerName || "—"}</span>
          </dd>
        </div>
        <div className="flex flex-col gap-1">
          <dt className="text-xs text-muted-foreground">关联订单</dt>
          <dd className="font-mono text-xs break-all">{dispute.orderId}</dd>
        </div>
        <div className="flex flex-col gap-1">
          <dt className="text-xs text-muted-foreground">订单金额</dt>
          <dd className="font-semibold tabular-nums">
            {formatFen(dispute.orderAmountFen)}
          </dd>
        </div>
        <div className="flex flex-col gap-1">
          <dt className="text-xs text-muted-foreground">争议状态</dt>
          <dd>
            <StatusBadge status={dispute.status} />
          </dd>
        </div>
        <div className="flex flex-col gap-1">
          <dt className="text-xs text-muted-foreground">提交时间</dt>
          <dd className="tabular-nums">
            {formatDateTime(dispute._creationTime)}
          </dd>
        </div>
      </dl>

      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-muted-foreground">
          问题描述
        </span>
        <p
          className="
            rounded-lg border bg-muted/40 p-3 text-sm/relaxed wrap-break-word
            whitespace-pre-wrap
          "
        >
          {dispute.description || "未填写详细描述"}
        </p>
      </div>

      {dispute.resolvedEvidenceUrls.length > 0 ? (
        <div className="flex flex-col gap-2">
          <span className="text-xs font-medium text-muted-foreground">
            证据图片（{String(dispute.resolvedEvidenceUrls.length)} 张）
          </span>
          <div
            className="
              grid grid-cols-2 gap-2
              sm:grid-cols-3
            "
          >
            {dispute.resolvedEvidenceUrls.map((url, index) => (
              <a
                className="
                  overflow-hidden rounded-lg border bg-muted/20 transition
                  hover:opacity-90
                "
                href={url}
                key={url}
                rel="noopener noreferrer"
                target="_blank"
              >
                <Image
                  alt={`争议证据图片 ${String(index + 1)}`}
                  className="h-28 w-full object-cover"
                  height={160}
                  src={url}
                  unoptimized
                  width={240}
                />
              </a>
            ))}
          </div>
        </div>
      ) : null}

      <Separator />

      {canResolve ? (
        <form
          className="flex flex-col gap-4"
          noValidate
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
              <FieldLabel>裁决方向</FieldLabel>
              <ToggleGroup
                aria-label="裁决方向"
                className="
                  grid w-full grid-cols-1
                  sm:grid-cols-2
                "
                disabled={isSubmitting}
                onValueChange={(nextValues) => {
                  const selected = nextValues[0];
                  if (selected === "RELEASE" || selected === "REFUND") {
                    setAction(selected);
                  }
                }}
                value={[action]}
                variant="outline"
              >
                <ToggleGroupItem
                  className="
                    w-full
                    aria-pressed:border-primary aria-pressed:bg-primary/10
                    aria-pressed:text-primary
                  "
                  value="RELEASE"
                >
                  裁决放款给宠托师
                </ToggleGroupItem>
                <ToggleGroupItem
                  className="
                    w-full
                    aria-pressed:border-destructive
                    aria-pressed:bg-destructive/10 aria-pressed:text-destructive
                  "
                  value="REFUND"
                >
                  裁决退款给宠主
                </ToggleGroupItem>
              </ToggleGroup>
              <FieldDescription>
                {action === "RELEASE"
                  ? "放款后将解除订单结算冻结，按原分账规则结算给宠托师。"
                  : "退款后将关闭待结算记录，并为宠主创建退款流程。"}
              </FieldDescription>
            </Field>

            <Field>
              <FieldLabel htmlFor="dispute-resolution-input">
                裁决结论
              </FieldLabel>
              <Textarea
                disabled={isSubmitting}
                id="dispute-resolution-input"
                maxLength={MAX_RESOLUTION_CHARS}
                onChange={(event) => {
                  setResolution(event.target.value);
                }}
                placeholder="请说明核查依据与最终裁决理由，以便双方及审计留档..."
                required
                rows={4}
                value={resolution}
              />
              <FieldDescription>
                {String([...resolution.trim()].length)} /{" "}
                {String(MAX_RESOLUTION_CHARS)} 字
              </FieldDescription>
            </Field>
          </FieldGroup>

          <DialogFooter>
            <Button
              disabled={isSubmitting}
              onClick={onClose}
              type="button"
              variant="outline"
            >
              取消
            </Button>
            <Button
              disabled={isSubmitting}
              type="submit"
              variant={action === "REFUND" ? "destructive" : "default"}
            >
              {isSubmitting ? <Spinner data-icon="inline-start" /> : null}
              确认裁决
            </Button>
          </DialogFooter>
        </form>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-muted-foreground">
              裁决结论
            </span>
            <p
              className="
                rounded-lg border bg-muted/40 p-3 text-sm/relaxed
                wrap-break-word whitespace-pre-wrap
              "
            >
              {dispute.resolution || "暂无裁决说明"}
            </p>
          </div>
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <div className="flex flex-col gap-1">
              <dt className="text-xs text-muted-foreground">裁决人</dt>
              <dd>{dispute.resolvedBy || "—"}</dd>
            </div>
            <div className="flex flex-col gap-1">
              <dt className="text-xs text-muted-foreground">裁决时间</dt>
              <dd className="tabular-nums">
                {formatDateTime(dispute.resolvedAt)}
              </dd>
            </div>
          </dl>
          <DialogFooter>
            <Button onClick={onClose} type="button" variant="outline">
              关闭
            </Button>
          </DialogFooter>
        </div>
      )}
    </div>
  );
};

const DisputesPageClient = () => {
  const [statusFilter, setStatusFilter] = useState<DisputeStatusFilter>("OPEN");
  const [selectedDisputeId, setSelectedDisputeId] = useState<
    DisputeItem["_id"] | null
  >(null);

  const isHydrated = useHydrated();
  const {
    loadMore,
    results: disputes,
    status: paginationStatus,
  } = usePaginatedQuery(
    api.marketplace.admin.listDisputes,
    isHydrated
      ? {
          status: statusFilter === "ALL" ? undefined : statusFilter,
        }
      : "skip",
    { initialNumItems: DISPUTES_PAGE_SIZE },
  );

  const selectedDispute =
    selectedDisputeId === null
      ? null
      : (disputes.find((item) => item._id === selectedDisputeId) ?? null);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        description="复核宠主与宠托师争议申诉与证据，选择放款给宠托师或裁决退款。"
        title="订单争议裁决"
      />

      <Card>
        <CardHeader className="gap-4">
          <div className="flex flex-col gap-1">
            <CardTitle>争议申诉列表</CardTitle>
            <CardDescription>
              优先处理待处理与核查中的订单争议，核验打卡记录与证据图片后给出裁决结果。
            </CardDescription>
          </div>
          <Tabs
            onValueChange={(value) => {
              if (typeof value === "string" && isDisputeStatusFilter(value)) {
                setStatusFilter(value);
              }
            }}
            value={statusFilter}
          >
            <TabsList className="h-auto flex-wrap">
              {DISPUTE_TABS.map((tab) => (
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
          ) : disputes.length === 0 ? (
            <Empty className="border">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Scale />
                </EmptyMedia>
                <EmptyTitle>当前状态下暂无争议申诉</EmptyTitle>
                <EmptyDescription>
                  {statusFilter === "ALL"
                    ? "目前没有订单争议记录。"
                    : "可切换上方状态标签页查看历史裁决记录。"}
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
                    查看全部争议
                  </Button>
                </EmptyContent>
              ) : null}
            </Empty>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>争议类型 / 发起方</TableHead>
                  <TableHead>关联订单 / 金额</TableHead>
                  <TableHead>问题描述</TableHead>
                  <TableHead>状态 / 裁决结论</TableHead>
                  <TableHead>提交时间</TableHead>
                  <TableHead className="text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {disputes.map((dispute) => (
                  <DisputeTableRow
                    dispute={dispute}
                    key={dispute._id}
                    onSelect={setSelectedDisputeId}
                  />
                ))}
              </TableBody>
            </Table>
          )}

          <PaginationFooter
            count={disputes.length}
            itemLabel="条争议记录"
            onLoadMore={() => {
              loadMore(DISPUTES_PAGE_SIZE);
            }}
            status={paginationStatus}
          />
        </CardContent>
      </Card>

      <Dialog
        onOpenChange={(open) => {
          if (!open) {
            setSelectedDisputeId(null);
          }
        }}
        open={selectedDispute !== null}
      >
        <DialogContent
          className="
            max-h-screen overflow-y-auto
            sm:max-w-xl
          "
        >
          <DialogHeader>
            <DialogTitle>
              {selectedDispute && isResolvableDispute(selectedDispute.status)
                ? "处理争议裁决"
                : "争议裁决详情"}
            </DialogTitle>
            <DialogDescription>
              {selectedDispute
                ? `核验订单 ${selectedDispute.orderId} 的争议申诉内容与证据图片。`
                : "查看订单争议申诉与裁决详情。"}
            </DialogDescription>
          </DialogHeader>

          {selectedDispute ? (
            <DisputeDialogBody
              dispute={selectedDispute}
              key={selectedDispute._id}
              onClose={() => {
                setSelectedDisputeId(null);
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default DisputesPageClient;
