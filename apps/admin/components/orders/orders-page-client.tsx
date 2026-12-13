"use client";

import type { FunctionReturnType } from "convex/server";

import { api } from "@pet-sitting/backend/api-spec";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import {
  Ban,
  ExternalLink,
  MessageSquare,
  RotateCcw,
  Search,
  ShoppingBag,
  X,
} from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useState } from "react";

import PageHeader from "@/components/shared/page-header";
import PaginationFooter from "@/components/shared/pagination-footer";
import ReasonDialog from "@/components/shared/reason-dialog";
import StatusBadge from "@/components/shared/status-badge";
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
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { toast } from "@/components/ui/toast";
import { useHydrated } from "@/hooks/use-hydrated";
import { formatDateTime, formatFen, getStatusLabel } from "@/lib/formatters";

type OrderDetail = NonNullable<
  FunctionReturnType<typeof api.orders.admin.getOrder>
>;

type OrderDetailBodyProps = {
  detail: null | OrderDetail | undefined;
  onCancelOrder: (order: OrderItem) => void;
  onPreviewImage: (preview: PreviewImageState) => void;
  order: OrderItem;
};

type OrderItem = FunctionReturnType<
  typeof api.orders.admin.listOrders
>["page"][number];

type OrderStatus = OrderItem["status"];
type OrderStatusFilter = "ALL" | OrderStatus;

type OrderTableRowProps = {
  onSelect: (id: OrderItem["_id"]) => void;
  order: OrderItem;
};

type PreviewImageState = {
  alt: string;
  url: string;
};

const ORDERS_PAGE_SIZE = 25;

const CANCELLABLE_ORDER_STATUSES = new Set<OrderStatus>([
  "DISPUTED",
  "IN_SERVICE",
  "PAID",
  "PENDING_CONFIRM",
  "UNPAID",
]);

const ORDER_STATUS_FILTER_ITEMS: readonly {
  label: string;
  value: OrderStatusFilter;
}[] = [
  { label: "全部状态", value: "ALL" },
  { label: "待支付", value: "UNPAID" },
  { label: "已支付", value: "PAID" },
  { label: "服务中", value: "IN_SERVICE" },
  { label: "待确认", value: "PENDING_CONFIRM" },
  { label: "已完成", value: "COMPLETED" },
  { label: "已结算", value: "SETTLED" },
  { label: "争议中", value: "DISPUTED" },
  { label: "退款中", value: "REFUNDING" },
  { label: "已取消", value: "CANCELLED" },
  { label: "已退款", value: "REFUNDED" },
];

const isOrderStatusFilter = (
  value: null | string,
): value is OrderStatusFilter => {
  return ORDER_STATUS_FILTER_ITEMS.some((item) => item.value === value);
};

const formatDurationMinutes = (seconds: number): string => {
  if (seconds <= 0) {
    return "0 分钟";
  }

  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;

  return secs > 0
    ? `${String(mins)} 分 ${String(secs)} 秒`
    : `${String(mins)} 分钟`;
};

const OrderTableRow = ({ onSelect, order }: OrderTableRowProps) => {
  return (
    <TableRow>
      <TableCell>
        <div className="flex flex-col gap-0.5">
          <span className="font-medium text-foreground">
            {order.petName || "未命名宠物"}
          </span>
          <span className="font-mono text-xs text-muted-foreground">
            {order._id}
          </span>
        </div>
      </TableCell>
      <TableCell>
        <div className="flex flex-col gap-0.5 text-sm">
          <span>宠主：{order.ownerName || "—"}</span>
          <span className="text-xs text-muted-foreground">
            宠托师：{order.studentName || "—"}
          </span>
        </div>
      </TableCell>
      <TableCell>
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-1.5">
            <StatusBadge status={order.serviceCategory} />
            <span className="text-xs tabular-nums">
              {order.serviceDate} {order.timeWindow}
            </span>
          </div>
          <span className="text-xs text-muted-foreground">
            {order.community || "—"}
          </span>
        </div>
      </TableCell>
      <TableCell>
        <div className="flex flex-col gap-0.5 tabular-nums">
          <span className="font-medium text-foreground">
            实付 {formatFen(order.amountFen)}
          </span>
          <span className="text-xs text-muted-foreground">
            平台费 {formatFen(order.feeFen)} · 实收{" "}
            {formatFen(order.studentFen)}
          </span>
        </div>
      </TableCell>
      <TableCell>
        <div className="flex flex-wrap items-center gap-1.5">
          <StatusBadge status={order.status} />
          {order.paymentStatus ? (
            <StatusBadge
              label={`支付：${getStatusLabel(order.paymentStatus)}`}
              status={order.paymentStatus}
            />
          ) : (
            <span className="text-xs text-muted-foreground">未发起支付</span>
          )}
        </div>
      </TableCell>
      <TableCell className="text-muted-foreground tabular-nums">
        {formatDateTime(order._creationTime)}
      </TableCell>
      <TableCell className="text-right">
        <Button
          onClick={() => {
            onSelect(order._id);
          }}
          size="sm"
          type="button"
          variant="outline"
        >
          详情
        </Button>
      </TableCell>
    </TableRow>
  );
};

const OrderDetailBody = ({
  detail,
  onCancelOrder,
  onPreviewImage,
  order,
}: OrderDetailBodyProps) => {
  const canAdminCancel = CANCELLABLE_ORDER_STATUSES.has(order.status);

  return (
    <div className="flex flex-1 flex-col gap-5 overflow-y-auto px-4 pb-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={order.status} />
          <StatusBadge status={order.serviceCategory} />
          {order.paymentStatus ? (
            <StatusBadge
              label={`支付：${getStatusLabel(order.paymentStatus)}`}
              status={order.paymentStatus}
            />
          ) : null}
          {order.taskStatus ? (
            <StatusBadge
              label={`任务：${getStatusLabel(order.taskStatus)}`}
              status={order.taskStatus}
            />
          ) : null}
        </div>
        {canAdminCancel ? (
          <Button
            onClick={() => {
              onCancelOrder(order);
            }}
            size="sm"
            type="button"
            variant="destructive"
          >
            <Ban data-icon="inline-start" />
            {order.status === "UNPAID" ? "取消订单" : "取消并转退款"}
          </Button>
        ) : null}
      </div>

      <div className="flex flex-col gap-3">
        <h2 className="text-sm font-medium text-foreground">订单元数据</h2>
        <dl className="grid grid-cols-2 gap-4 text-sm">
          <div className="col-span-2 flex flex-col gap-1">
            <dt className="text-xs text-muted-foreground">订单编号</dt>
            <dd className="font-mono text-xs break-all">{order._id}</dd>
          </div>
          <div className="col-span-2 flex flex-col gap-1">
            <dt className="text-xs text-muted-foreground">关联任务</dt>
            <dd className="font-mono text-xs break-all">{order.taskId}</dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="text-xs text-muted-foreground">宠主</dt>
            <dd className="flex flex-col gap-0.5">
              <span>{order.ownerName || "—"}</span>
              <span className="font-mono text-xs text-muted-foreground">
                {order.ownerId}
              </span>
            </dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="text-xs text-muted-foreground">宠托师</dt>
            <dd className="flex flex-col gap-0.5">
              <span>{order.studentName || "—"}</span>
              <span className="font-mono text-xs text-muted-foreground">
                {order.studentId}
              </span>
            </dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="text-xs text-muted-foreground">服务宠物</dt>
            <dd>{order.petName || "未命名宠物"}</dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="text-xs text-muted-foreground">服务类型</dt>
            <dd>
              {getStatusLabel(order.serviceCategory)}
              {detail && detail.visitDays > 1
                ? ` · 连约 ${String(detail.visitDays)} 天`
                : ""}
            </dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="text-xs text-muted-foreground">服务日期与时段</dt>
            <dd className="tabular-nums">
              {order.serviceDate} {order.timeWindow}
            </dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="text-xs text-muted-foreground">服务小区</dt>
            <dd>{order.community || "—"}</dd>
          </div>
          {detail?.note ? (
            <div className="col-span-2 flex flex-col gap-1">
              <dt className="text-xs text-muted-foreground">宠主备注</dt>
              <dd className="rounded-md border bg-muted/30 p-2 text-xs">
                {detail.note}
              </dd>
            </div>
          ) : null}
        </dl>
      </div>

      <Separator />

      <div className="flex flex-col gap-3">
        <h2 className="text-sm font-medium text-foreground">双边费用明细</h2>
        <dl
          className="
            grid grid-cols-2 gap-3 rounded-lg border bg-muted/30 p-3 text-sm
          "
        >
          <div className="flex flex-col gap-1">
            <dt className="text-xs text-muted-foreground">基础服务费</dt>
            <dd className="font-medium tabular-nums">
              {formatFen(order.baseAmountFen)}
            </dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="text-xs text-muted-foreground">宠主侧服务费</dt>
            <dd className="font-medium tabular-nums">
              {formatFen(order.ownerFeeFen)}
            </dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="text-xs text-muted-foreground">宠托师侧服务费</dt>
            <dd className="font-medium tabular-nums">
              {formatFen(order.sitterFeeFen)}
            </dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="text-xs text-muted-foreground">宠主实付总额</dt>
            <dd className="font-semibold text-foreground tabular-nums">
              {formatFen(order.amountFen)}
            </dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="text-xs text-muted-foreground">平台合计服务费</dt>
            <dd className="font-medium tabular-nums">
              {formatFen(order.feeFen)}
            </dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="text-xs text-muted-foreground">宠托师实收金额</dt>
            <dd className="font-semibold text-foreground tabular-nums">
              {formatFen(order.studentFen)}
            </dd>
          </div>
        </dl>
      </div>

      <Separator />

      <div className="flex flex-col gap-3">
        <h2 className="text-sm font-medium text-foreground">
          关联业务与快捷跳转
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          {detail?.refund ? (
            <Button
              nativeButton={false}
              render={<Link href="/refunds" />}
              size="sm"
              variant="outline"
            >
              退款：{getStatusLabel(detail.refund.status)}
              <ExternalLink data-icon="inline-end" />
            </Button>
          ) : null}
          {detail?.dispute ? (
            <Button
              nativeButton={false}
              render={<Link href="/disputes" />}
              size="sm"
              variant="outline"
            >
              争议：{getStatusLabel(detail.dispute.status)}
              <ExternalLink data-icon="inline-end" />
            </Button>
          ) : null}
          {detail?.settlement ? (
            <Button
              nativeButton={false}
              render={<Link href="/settlements" />}
              size="sm"
              variant="outline"
            >
              结算：{getStatusLabel(detail.settlement.status)}
              <ExternalLink data-icon="inline-end" />
            </Button>
          ) : null}
          {detail && !detail.refund && !detail.dispute && !detail.settlement ? (
            <span className="text-xs text-muted-foreground">
              暂无关联退款、争议或结算记录
            </span>
          ) : null}
        </div>
      </div>

      <Separator />

      <div className="flex flex-col gap-3">
        <h2 className="text-sm font-medium text-foreground">履约凭证记录</h2>
        {detail === undefined ? (
          <Skeleton className="h-20 w-full" />
        ) : detail === null || detail.visits.length === 0 ? (
          <p className="text-xs text-muted-foreground">暂无上门履约记录</p>
        ) : (
          <div className="flex flex-col gap-3">
            {detail.visits.map((visit) => {
              const allPhotos: PreviewImageState[] = [
                ...(visit.arrivePhotoUrl
                  ? [
                      {
                        alt: `第 ${String(visit.dayIndex)} 天到门签到照`,
                        url: visit.arrivePhotoUrl,
                      },
                    ]
                  : []),
                ...visit.photoUrls.map((url, idx) => ({
                  alt: `第 ${String(visit.dayIndex)} 天过程实拍 ${String(idx + 1)}`,
                  url,
                })),
                ...(visit.leavePhotoUrl
                  ? [
                      {
                        alt: `第 ${String(visit.dayIndex)} 天离场关门照`,
                        url: visit.leavePhotoUrl,
                      },
                    ]
                  : []),
              ];

              return (
                <div
                  className="flex flex-col gap-2 rounded-lg border p-3 text-xs"
                  key={visit.id}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-foreground">
                      第 {String(visit.dayIndex)} 天 · {visit.visitDate}{" "}
                      {visit.timeWindow}
                    </span>
                    <StatusBadge status={visit.status} />
                  </div>
                  <div
                    className="
                      grid grid-cols-2 gap-2 text-muted-foreground tabular-nums
                    "
                  >
                    <span>签到：{formatDateTime(visit.checkInAt)}</span>
                    <span>完工：{formatDateTime(visit.completedAt)}</span>
                    <span>
                      停留：{formatDurationMinutes(visit.durationSeconds)}
                    </span>
                    <span>
                      定位偏差：{String(visit.arriveDistanceM)}m /{" "}
                      {String(visit.leaveDistanceM)}m
                    </span>
                  </div>
                  {visit.checklistDone.length > 0 ? (
                    <div className="flex flex-wrap gap-1">
                      {visit.checklistDone.map((item) => (
                        <Badge key={item} variant="secondary">
                          {item}
                        </Badge>
                      ))}
                    </div>
                  ) : null}
                  {allPhotos.length > 0 ? (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {allPhotos.map((photo) => (
                        <button
                          aria-label={`预览${photo.alt}`}
                          className="
                            overflow-hidden rounded-md border transition
                            hover:opacity-85
                          "
                          key={`${visit.id}-${photo.alt}`}
                          onClick={() => {
                            onPreviewImage(photo);
                          }}
                          type="button"
                        >
                          <Image
                            alt={photo.alt}
                            className="size-16 object-cover"
                            height={64}
                            src={photo.url}
                            unoptimized
                            width={64}
                          />
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <Separator />

      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-1.5">
          <MessageSquare className="size-4 text-muted-foreground" />
          <h2 className="text-sm font-medium text-foreground">站内沟通记录</h2>
        </div>
        {detail === undefined ? (
          <Skeleton className="h-16 w-full" />
        ) : detail === null || detail.messages.length === 0 ? (
          <p className="text-xs text-muted-foreground">暂无订单站内沟通记录</p>
        ) : (
          <div className="flex flex-col gap-2">
            {detail.messages.map((msg) => (
              <div
                className="
                  flex flex-col gap-1 rounded-lg border bg-muted/30 p-2.5
                  text-xs
                "
                key={msg.id}
              >
                <div
                  className="
                    flex items-center justify-between gap-2
                    text-muted-foreground
                  "
                >
                  <span className="font-medium text-foreground">
                    {getStatusLabel(msg.senderRole)} ·{" "}
                    {msg.senderName || "未命名"}
                  </span>
                  <span className="tabular-nums">
                    {formatDateTime(msg.createdAt)}
                  </span>
                </div>
                {msg.content ? (
                  <p className="text-foreground">{msg.content}</p>
                ) : null}
                {msg.imageUrl ? (
                  <button
                    aria-label="预览沟通图片"
                    className="
                      w-fit overflow-hidden rounded-md border transition
                      hover:opacity-85
                    "
                    onClick={() => {
                      onPreviewImage({
                        alt: "订单沟通图片",
                        url: msg.imageUrl,
                      });
                    }}
                    type="button"
                  >
                    <Image
                      alt="订单沟通图片"
                      className="size-16 object-cover"
                      height={64}
                      src={msg.imageUrl}
                      unoptimized
                      width={64}
                    />
                  </button>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </div>

      <Separator />

      <div className="flex flex-col gap-3">
        <h2 className="text-sm font-medium text-foreground">关键时间节点</h2>
        <dl className="grid grid-cols-2 gap-4 text-sm">
          <div className="flex flex-col gap-1">
            <dt className="text-xs text-muted-foreground">下单时间</dt>
            <dd className="tabular-nums">
              {formatDateTime(order._creationTime)}
            </dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="text-xs text-muted-foreground">支付时间</dt>
            <dd className="tabular-nums">{formatDateTime(order.paidAt)}</dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="text-xs text-muted-foreground">服务完成时间</dt>
            <dd className="tabular-nums">
              {formatDateTime(order.completedAt)}
            </dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="text-xs text-muted-foreground">宠主确认时间</dt>
            <dd className="tabular-nums">
              {formatDateTime(order.confirmedAt)}
            </dd>
          </div>
        </dl>
      </div>
    </div>
  );
};

const OrdersPageClient = () => {
  const [statusFilter, setStatusFilter] = useState<OrderStatusFilter>("ALL");
  const [searchText, setSearchText] = useState("");
  const [selectedOrderId, setSelectedOrderId] = useState<
    null | OrderItem["_id"]
  >(null);
  const [pendingCancelOrder, setPendingCancelOrder] =
    useState<null | OrderItem>(null);
  const [previewImage, setPreviewImage] = useState<null | PreviewImageState>(
    null,
  );

  const isHydrated = useHydrated();
  const normalizedSearch = searchText.trim();
  const {
    loadMore,
    results: orders,
    status: paginationStatus,
  } = usePaginatedQuery(
    api.orders.admin.listOrders,
    isHydrated
      ? {
          search: normalizedSearch || undefined,
          status: statusFilter === "ALL" ? undefined : statusFilter,
        }
      : "skip",
    { initialNumItems: ORDERS_PAGE_SIZE },
  );

  const selectedOrderDetail = useQuery(
    api.orders.admin.getOrder,
    isHydrated && selectedOrderId !== null ? { id: selectedOrderId } : "skip",
  );
  const cancelOrder = useMutation(api.orders.admin.cancelOrder);

  const selectedOrder =
    selectedOrderId === null
      ? null
      : (orders.find((order) => order._id === selectedOrderId) ??
        selectedOrderDetail ??
        null);

  const hasFilters = statusFilter !== "ALL" || normalizedSearch.length > 0;

  const handleConfirmCancel = async (reason: string) => {
    if (!pendingCancelOrder) {
      return;
    }

    const updated = await cancelOrder({
      id: pendingCancelOrder._id,
      reason,
    });
    toast.add({
      description:
        updated.status === "REFUNDING"
          ? `订单 ${updated._id} 已转入退款队列，请前往退款审核页处理原路退款。`
          : `订单 ${updated._id} 已取消并释放宠托师时段。`,
      title: updated.status === "REFUNDING" ? "已取消并转退款" : "订单已取消",
      type: "success",
    });
    setPendingCancelOrder(null);
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        description="实时检索全部交易订单，查看履约凭证、站内聊天记录，并支持客服异常取消与转退款介入。"
        title="订单管理"
      />

      <Card>
        <CardHeader className="gap-4">
          <div
            className="
              flex flex-col gap-3
              sm:flex-row sm:items-center sm:justify-between
            "
          >
            <div className="flex flex-col gap-1">
              <CardTitle>交易订单列表</CardTitle>
              <CardDescription>
                支持按订单号、任务号、宠主、宠托师、宠物名或小区搜索，按创建时间倒序展示。
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <InputGroup
                className="
                  w-full
                  sm:w-64
                "
              >
                <InputGroupAddon>
                  <Search />
                </InputGroupAddon>
                <InputGroupInput
                  aria-label="搜索订单"
                  onChange={(event) => {
                    setSearchText(event.target.value);
                  }}
                  placeholder="搜订单号、宠主、宠托师、小区…"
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
              <Select
                items={ORDER_STATUS_FILTER_ITEMS}
                onValueChange={(value) => {
                  if (isOrderStatusFilter(value)) {
                    setStatusFilter(value);
                  }
                }}
                value={statusFilter}
              >
                <SelectTrigger
                  aria-label="按订单状态筛选"
                  className="
                    w-full
                    sm:w-44
                  "
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {ORDER_STATUS_FILTER_ITEMS.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
              {hasFilters ? (
                <Button
                  onClick={() => {
                    setSearchText("");
                    setStatusFilter("ALL");
                  }}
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
          {paginationStatus === "LoadingFirstPage" ? (
            <div className="flex flex-col gap-3">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : orders.length === 0 ? (
            <Empty className="border">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <ShoppingBag />
                </EmptyMedia>
                <EmptyTitle>
                  {!hasFilters ? "暂无交易订单" : "没有匹配的订单"}
                </EmptyTitle>
                <EmptyDescription>
                  {!hasFilters
                    ? "当宠主完成预约下单后，交易记录会实时同步至此处。"
                    : "当前筛选或搜索条件下暂无订单记录，可清空条件查看全部订单。"}
                </EmptyDescription>
              </EmptyHeader>
              {hasFilters ? (
                <EmptyContent>
                  <Button
                    onClick={() => {
                      setSearchText("");
                      setStatusFilter("ALL");
                    }}
                    type="button"
                    variant="outline"
                  >
                    查看全部订单
                  </Button>
                </EmptyContent>
              ) : null}
            </Empty>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>订单 / 宠物</TableHead>
                  <TableHead>宠主 / 宠托师</TableHead>
                  <TableHead>服务信息（类型 / 日期 / 小区）</TableHead>
                  <TableHead>实付 / 平台费 / 宠托师实收</TableHead>
                  <TableHead>订单与支付状态</TableHead>
                  <TableHead>下单时间</TableHead>
                  <TableHead className="text-right">详情</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {orders.map((order) => (
                  <OrderTableRow
                    key={order._id}
                    onSelect={setSelectedOrderId}
                    order={order}
                  />
                ))}
              </TableBody>
            </Table>
          )}

          <PaginationFooter
            count={orders.length}
            itemLabel="笔订单"
            onLoadMore={() => {
              loadMore(ORDERS_PAGE_SIZE);
            }}
            status={paginationStatus}
          />
        </CardContent>
      </Card>

      <Sheet
        onOpenChange={(open) => {
          if (!open) {
            setSelectedOrderId(null);
          }
        }}
        open={selectedOrder !== null}
      >
        <SheetContent
          className="
            flex w-full flex-col
            sm:max-w-lg
          "
          side="right"
        >
          <SheetHeader>
            <SheetTitle>
              {selectedOrder
                ? `订单详情 · ${selectedOrder.petName || "未命名宠物"}`
                : "订单详情"}
            </SheetTitle>
            <SheetDescription>
              查看完整订单元数据、双边费用明细、履约凭证、站内聊天记录及异常取消介入。
            </SheetDescription>
          </SheetHeader>

          {selectedOrder ? (
            <OrderDetailBody
              detail={selectedOrderDetail}
              onCancelOrder={(target) => {
                setSelectedOrderId(null);
                setPendingCancelOrder(target);
              }}
              onPreviewImage={setPreviewImage}
              order={selectedOrder}
            />
          ) : null}
        </SheetContent>
      </Sheet>

      <ReasonDialog
        confirmLabel={
          pendingCancelOrder?.status === "UNPAID"
            ? "确认取消订单"
            : "确认取消并转退款"
        }
        description={
          pendingCancelOrder
            ? pendingCancelOrder.status === "UNPAID"
              ? `将取消未支付订单 ${pendingCancelOrder._id} 并释放宠托师预约时段，操作会写入审计日志。`
              : `将取消已支付订单 ${pendingCancelOrder._id}、冻结并关闭未放款结算、释放预约时段，并自动生成待审核退款单。`
            : "请填写客服介入取消原因。"
        }
        maxLength={300}
        onConfirm={handleConfirmCancel}
        onOpenChange={(open) => {
          if (!open) {
            setPendingCancelOrder(null);
          }
        }}
        open={pendingCancelOrder !== null}
        placeholder="请说明双方协商取消、宠护师爽约或异常介入原因..."
        reasonLabel="取消原因"
        required
        title={
          pendingCancelOrder?.status === "UNPAID"
            ? "运营取消未支付订单"
            : "运营取消订单并转退款"
        }
      />

      <Dialog
        onOpenChange={(open) => {
          if (!open) {
            setPreviewImage(null);
          }
        }}
        open={previewImage !== null}
      >
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{previewImage?.alt ?? "凭证预览"}</DialogTitle>
            <DialogDescription>
              订单履约现场实拍与沟通凭证原图。
            </DialogDescription>
          </DialogHeader>
          {previewImage ? (
            <Image
              alt={previewImage.alt}
              className="max-h-96 w-full rounded-lg object-contain"
              height={384}
              src={previewImage.url}
              unoptimized
              width={576}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default OrdersPageClient;
