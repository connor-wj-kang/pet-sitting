"use client";

import type { FunctionReturnType } from "convex/server";

import { api } from "@pet-sitting/backend/api-spec";
import { usePaginatedQuery } from "convex/react";
import { RotateCcw, ShoppingBag } from "lucide-react";
import { useState } from "react";

import PageHeader from "@/components/shared/page-header";
import PaginationFooter from "@/components/shared/pagination-footer";
import StatusBadge from "@/components/shared/status-badge";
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
import { useHydrated } from "@/hooks/use-hydrated";
import { formatDateTime, formatFen, getStatusLabel } from "@/lib/formatters";

type OrderDetailBodyProps = {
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

const ORDERS_PAGE_SIZE = 25;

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

const OrderDetailBody = ({ order }: OrderDetailBodyProps) => {
  return (
    <div className="flex flex-1 flex-col gap-5 overflow-y-auto px-4 pb-6">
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
            <dd>{getStatusLabel(order.serviceCategory)}</dd>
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
        <h2 className="text-sm font-medium text-foreground">支付与任务状态</h2>
        <dl className="grid grid-cols-3 gap-3 text-sm">
          <div className="flex flex-col gap-1">
            <dt className="text-xs text-muted-foreground">订单状态</dt>
            <dd>
              <StatusBadge status={order.status} />
            </dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="text-xs text-muted-foreground">支付状态</dt>
            <dd>
              {order.paymentStatus ? (
                <StatusBadge status={order.paymentStatus} />
              ) : (
                <span className="text-xs text-muted-foreground">未发起</span>
              )}
            </dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="text-xs text-muted-foreground">任务状态</dt>
            <dd>
              {order.taskStatus ? (
                <StatusBadge status={order.taskStatus} />
              ) : (
                <span className="text-xs text-muted-foreground">—</span>
              )}
            </dd>
          </div>
        </dl>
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
  const [selectedOrderId, setSelectedOrderId] = useState<
    null | OrderItem["_id"]
  >(null);

  const isHydrated = useHydrated();
  const {
    loadMore,
    results: orders,
    status: paginationStatus,
  } = usePaginatedQuery(
    api.orders.admin.listOrders,
    isHydrated
      ? {
          status: statusFilter === "ALL" ? undefined : statusFilter,
        }
      : "skip",
    { initialNumItems: ORDERS_PAGE_SIZE },
  );

  const selectedOrder =
    selectedOrderId === null
      ? null
      : (orders.find((order) => order._id === selectedOrderId) ?? null);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        description="实时查看全部交易订单状态、服务时间、双边费用明细与支付状态。"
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
                按创建时间倒序展示订单服务信息、双边分账费用与支付状态。
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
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
              {statusFilter !== "ALL" ? (
                <Button
                  onClick={() => {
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
                  {statusFilter === "ALL" ? "暂无交易订单" : "没有匹配的订单"}
                </EmptyTitle>
                <EmptyDescription>
                  {statusFilter === "ALL"
                    ? "当宠主完成预约下单后，交易记录会实时同步至此处。"
                    : "当前筛选状态下暂无订单记录，可切换状态查看全部订单。"}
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
              查看完整订单元数据、双边费用明细、支付与任务状态及关键时间节点。
            </SheetDescription>
          </SheetHeader>

          {selectedOrder ? <OrderDetailBody order={selectedOrder} /> : null}
        </SheetContent>
      </Sheet>
    </div>
  );
};

export default OrdersPageClient;
