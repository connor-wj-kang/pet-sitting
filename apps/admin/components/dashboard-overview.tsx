"use client";

import type { Route } from "next";

import { api } from "@pet-sitting/backend/api-spec";
import { useQuery } from "convex/react";
import {
  ArrowRight,
  GraduationCap,
  IdCard,
  Inbox,
  Landmark,
  MessageSquareWarning,
  RotateCcw,
  Scale,
  ShoppingBag,
  TrendingUp,
  Users,
  Wallet,
} from "lucide-react";
import Link from "next/link";
import { useMemo } from "react";

import type { SemanticBadgeVariant } from "@/lib/formatters";

import PageHeader from "@/components/shared/page-header";
import StatusBadge from "@/components/shared/status-badge";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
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
import { formatFen, getTodayStartMs } from "@/lib/formatters";
import { formatLeadDateTime, LEAD_ROLE_LABELS } from "@/lib/leads";

type KpiCardItem = {
  description: string;
  icon: typeof ShoppingBag;
  label: string;
  value: number | string | undefined;
};

type QueueShortcutItem = {
  badgeVariant: SemanticBadgeVariant;
  count: number | undefined;
  description: string;
  href: Route;
  icon: typeof Inbox;
  label: string;
};

const DashboardOverview = () => {
  const isHydrated = useHydrated();
  const dayStartMs = useMemo(
    () => (isHydrated ? getTodayStartMs() : 0),
    [isHydrated],
  );
  const overview = useQuery(
    api.overview.admin.get,
    isHydrated ? { dayStartMs } : "skip",
  );
  const leadStats = useQuery(api.leads.admin.stats, isHydrated ? {} : "skip");
  const pendingLeads = useQuery(
    api.leads.admin.list,
    isHydrated
      ? {
          paginationOpts: { cursor: null, numItems: 5 },
          status: "NEW",
        }
      : "skip",
  );

  const kpiCards: readonly KpiCardItem[] = [
    {
      description: overview
        ? `今日新增 ${String(overview.todayOrders)} · 累计完成 ${String(overview.completedOrders)}`
        : "实时统计履约订单进度",
      icon: ShoppingBag,
      label: "进行中订单",
      value: overview?.activeOrders,
    },
    {
      description: overview
        ? `平台净收入 ${formatFen(overview.platformRevenueFen)}`
        : "汇总已支付与已完结订单",
      icon: TrendingUp,
      label: "累计成交额",
      value:
        overview === undefined ? undefined : formatFen(overview.grossPaidFen),
    },
    {
      description: overview
        ? `可结算 ${String(overview.eligibleSettlements)} · 待提现 ${String(overview.pendingWithdrawals)}`
        : "托管资金与提现队列汇总",
      icon: Landmark,
      label: "托管冻结金额",
      value:
        overview === undefined
          ? undefined
          : formatFen(overview.frozenSettlementFen),
    },
    {
      description: overview
        ? `已认证宠托师 ${String(overview.verifiedStudents)} · 已停用 ${String(overview.disabledUsers)}`
        : "平台宠主与宠托师账号总览",
      icon: Users,
      label: "平台用户",
      value: overview?.users,
    },
  ];

  const queueShortcuts: readonly QueueShortcutItem[] = [
    {
      badgeVariant: "default",
      count: overview?.leads.new ?? leadStats?.new,
      description: leadStats
        ? `宠物主人 ${String(leadStats.owner)} · 宠护师 ${String(leadStats.student)}`
        : "待回访试点留资申请",
      href: "/leads",
      icon: Inbox,
      label: "试点留资",
    },
    {
      badgeVariant: "default",
      count: overview?.pendingIdentities,
      description: "待复核实名认证资料",
      href: "/verifications/identities",
      icon: IdCard,
      label: "实名审核",
    },
    {
      badgeVariant: "default",
      count: overview?.pendingVerifications,
      description: "待核验高校学籍证明",
      href: "/verifications/students",
      icon: GraduationCap,
      label: "学籍审核",
    },
    {
      badgeVariant: "secondary",
      count: overview?.pendingCommunity,
      description: "待复核社区图文动态",
      href: "/community",
      icon: MessageSquareWarning,
      label: "动态审核",
    },
    {
      badgeVariant: "destructive",
      count: overview?.pendingRefunds,
      description: "待处理原路退款工单",
      href: "/refunds",
      icon: RotateCcw,
      label: "退款审核",
    },
    {
      badgeVariant: "destructive",
      count: overview?.openDisputes,
      description: "待裁决履约争议工单",
      href: "/disputes",
      icon: Scale,
      label: "争议裁决",
    },
    {
      badgeVariant: "default",
      count: overview?.eligibleSettlements,
      description: "已过保护期可放款订单",
      href: "/settlements",
      icon: Landmark,
      label: "托管结算",
    },
    {
      badgeVariant: "default",
      count: overview?.pendingWithdrawals,
      description: "待审核宠托师提现申请",
      href: "/withdrawals",
      icon: Wallet,
      label: "提现审核",
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        actions={
          <>
            <Link
              className={buttonVariants({ variant: "outline" })}
              href="/dispatch"
            >
              5km 派单对比
            </Link>
            <Link className={buttonVariants()} href="/leads">
              进入试点留资
              <ArrowRight data-icon="inline-end" />
            </Link>
          </>
        }
        description="实时聚合留资、审核、履约与资金托管指标，一屏掌握平台运营状态。"
        title="运营概览"
      />

      <div
        className="
          grid gap-4
          sm:grid-cols-2
          lg:grid-cols-4
        "
      >
        {kpiCards.map((card) => {
          const Icon = card.icon;

          return (
            <Card key={card.label}>
              <CardHeader className="pb-2">
                <CardDescription>{card.label}</CardDescription>
                <CardAction>
                  <Icon
                    aria-hidden="true"
                    className="size-4 text-muted-foreground"
                  />
                </CardAction>
              </CardHeader>
              <CardContent className="flex flex-col gap-1">
                {card.value === undefined ? (
                  <Skeleton className="h-8 w-24" />
                ) : (
                  <div className="text-2xl font-semibold tabular-nums">
                    {card.value}
                  </div>
                )}
                <p className="text-xs text-muted-foreground">
                  {card.description}
                </p>
              </CardContent>
            </Card>
          );
        })}
      </div>

      <section
        aria-labelledby="pending-queues-heading"
        className="flex flex-col gap-3"
      >
        <div className="flex flex-col gap-1">
          <h2
            className="text-base font-semibold tracking-tight"
            id="pending-queues-heading"
          >
            待处理审核与资金队列
          </h2>
          <p className="text-sm text-muted-foreground">
            按审核与资金优先级汇总待办数量，点击任意卡片直达对应工作台。
          </p>
        </div>

        <div
          className="
            grid gap-3
            sm:grid-cols-2
            lg:grid-cols-4
          "
        >
          {queueShortcuts.map((queue) => {
            const Icon = queue.icon;

            return (
              <Link
                className="
                  group block rounded-xl transition
                  focus-visible:ring-2 focus-visible:ring-ring
                  focus-visible:outline-none
                "
                href={queue.href}
                key={queue.href}
              >
                <Card
                  className="
                    h-full transition-colors
                    group-hover:bg-muted/40
                  "
                  size="sm"
                >
                  <CardHeader className="pb-1">
                    <div className="flex items-center gap-2">
                      <Icon
                        aria-hidden="true"
                        className="size-4 shrink-0 text-muted-foreground"
                      />
                      <CardTitle>{queue.label}</CardTitle>
                    </div>
                    <CardAction>
                      {queue.count !== undefined && queue.count > 0 ? (
                        <Badge variant={queue.badgeVariant}>待处理</Badge>
                      ) : null}
                    </CardAction>
                  </CardHeader>
                  <CardContent className="flex items-end justify-between gap-2">
                    <div className="flex min-w-0 flex-col gap-1">
                      {queue.count === undefined ? (
                        <Skeleton className="h-7 w-12" />
                      ) : (
                        <span className="text-2xl font-semibold tabular-nums">
                          {queue.count}
                        </span>
                      )}
                      <span className="truncate text-xs text-muted-foreground">
                        {queue.description}
                      </span>
                    </div>
                    <ArrowRight
                      aria-hidden="true"
                      className="
                        size-4 shrink-0 text-muted-foreground
                        transition-transform
                        group-hover:translate-x-0.5
                      "
                    />
                  </CardContent>
                </Card>
              </Link>
            );
          })}
        </div>
      </section>

      <Card>
        <CardHeader>
          <CardTitle>最新待跟进线索</CardTitle>
          <CardDescription>
            展示最近提交且尚未回访的 5 条试点留资申请。
          </CardDescription>
          <CardAction>
            <Link
              className={buttonVariants({ size: "sm", variant: "outline" })}
              href="/leads"
            >
              查看全部
              <ArrowRight data-icon="inline-end" />
            </Link>
          </CardAction>
        </CardHeader>
        <CardContent>
          {pendingLeads === undefined ? (
            <div className="flex flex-col gap-3">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : pendingLeads.page.length === 0 ? (
            <Empty className="border">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Inbox />
                </EmptyMedia>
                <EmptyTitle>当前暂无待跟进线索</EmptyTitle>
                <EmptyDescription>
                  所有新提交的试点留资都会实时显示在这里。
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>联系人</TableHead>
                  <TableHead>身份</TableHead>
                  <TableHead>手机号</TableHead>
                  <TableHead>小区 / 区域</TableHead>
                  <TableHead>状态</TableHead>
                  <TableHead className="text-right">提交时间</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pendingLeads.page.map((lead) => (
                  <TableRow key={lead._id}>
                    <TableCell className="font-medium">
                      <Link
                        className="
                          underline-offset-4
                          hover:underline
                        "
                        href="/leads"
                      >
                        {lead.name}
                      </Link>
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline">
                        {LEAD_ROLE_LABELS[lead.role]}
                      </Badge>
                    </TableCell>
                    <TableCell className="font-mono text-xs">
                      {lead.phone}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {lead.community || "—"}
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={lead.status} />
                    </TableCell>
                    <TableCell className="text-right text-muted-foreground">
                      {formatLeadDateTime(lead._creationTime)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default DashboardOverview;
