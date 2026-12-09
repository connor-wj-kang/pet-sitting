"use client";

import { api } from "@pet-sitting/backend/api-spec";
import { useQuery } from "convex/react";
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  Inbox,
  PhoneCall,
  Users,
} from "lucide-react";
import Link from "next/link";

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
import {
  formatLeadDateTime,
  LEAD_ROLE_LABELS,
  LEAD_STATUS_BADGE_VARIANTS,
  LEAD_STATUS_LABELS,
} from "@/lib/leads";

const DashboardOverview = () => {
  const isHydrated = useHydrated();
  const stats = useQuery(api.leads.admin.stats, isHydrated ? {} : "skip");
  const pendingLeads = useQuery(
    api.leads.admin.list,
    isHydrated
      ? {
          paginationOpts: { cursor: null, numItems: 5 },
          status: "NEW",
        }
      : "skip",
  );

  const metricCards = [
    {
      description: "需要运营优先回访的线索",
      icon: Clock,
      label: "待跟进",
      value: stats?.new,
    },
    {
      description: "已完成首次沟通跟进",
      icon: PhoneCall,
      label: "已联系",
      value: stats?.contacted,
    },
    {
      description: "已开通或完成归档",
      icon: CheckCircle2,
      label: "已关闭",
      value: stats?.closed,
    },
    {
      description: stats
        ? `宠物主人 ${String(stats.owner)} · 宠护师 ${String(stats.student)}`
        : "全部官网与手动录入线索",
      icon: Users,
      label: "累计留资",
      value: stats?.total,
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <div
        className="
          flex flex-col gap-4
          sm:flex-row sm:items-center sm:justify-between
        "
      >
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">运营概览</h1>
          <p className="text-sm text-muted-foreground">
            实时同步官网留资数据，快速掌握待回访线索进度。
          </p>
        </div>
        <Link className={buttonVariants()} href="/leads">
          进入试点留资
          <ArrowRight data-icon="inline-end" />
        </Link>
      </div>

      <div
        className="
          grid gap-4
          sm:grid-cols-2
          lg:grid-cols-4
        "
      >
        {metricCards.map((card) => {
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
                  <Skeleton className="h-8 w-16" />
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
                      <Badge variant={LEAD_STATUS_BADGE_VARIANTS[lead.status]}>
                        {LEAD_STATUS_LABELS[lead.status]}
                      </Badge>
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
