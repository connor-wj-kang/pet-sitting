"use client";

import type { FunctionReturnType } from "convex/server";

import { api } from "@pet-sitting/backend/api-spec";
import { useQuery } from "convex/react";
import {
  GitCompareArrows,
  ListChecks,
  Network,
  RefreshCw,
  ShieldCheck,
  TrendingUp,
  Users,
} from "lucide-react";
import { useMemo, useState } from "react";

import PageHeader from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import {
  Progress,
  ProgressLabel,
  ProgressValue,
} from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useHydrated } from "@/hooks/use-hydrated";
import { formatDateTime } from "@/lib/formatters";

type DispatchAssignment = FunctionReturnType<
  typeof api.dispatch.admin.compare
>["km"]["assignments"][number];
type DispatchComparison = FunctionReturnType<typeof api.dispatch.admin.compare>;
type DispatchStrategyResult = DispatchComparison["km"];
type DispatchTab = "greedy" | "km";
type LimitOptionValue = "20" | "50" | "100";

const LIMIT_OPTIONS: readonly { label: string; value: LimitOptionValue }[] = [
  { label: "最多 20 单", value: "20" },
  { label: "最多 50 单", value: "50" },
  { label: "最多 100 单", value: "100" },
];

const AS_OF_BUCKET_MS = 60_000;

const getCurrentTimestampMs = (): number =>
  Math.floor(Date.now() / AS_OF_BUCKET_MS) * AS_OF_BUCKET_MS;

const calculateMatchRate = (assigned: number, taskCount: number): number => {
  if (taskCount <= 0) {
    return 0;
  }

  return Math.round((assigned / taskCount) * 100);
};

const renderAssignmentsContent = (
  assignments: readonly DispatchAssignment[] | undefined,
  strategyLabel: string,
) => {
  if (assignments === undefined) {
    return (
      <div
        aria-busy="true"
        aria-label={`${strategyLabel}加载中`}
        className="flex flex-col gap-3"
        role="status"
      >
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </div>
    );
  }

  if (assignments.length === 0) {
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <GitCompareArrows />
          </EmptyMedia>
          <EmptyTitle>{strategyLabel}暂无匹配结果</EmptyTitle>
          <EmptyDescription>
            当前 5km 候选范围内暂无满足距离与资质约束的待派任务或可用宠托师。
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>任务社区</TableHead>
          <TableHead>任务 ID</TableHead>
          <TableHead>匹配宠托师</TableHead>
          <TableHead className="text-right">直线距离 (km)</TableHead>
          <TableHead className="text-right">综合得分</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {assignments.map((item) => (
          <TableRow key={`${item.taskId}-${item.studentId}`}>
            <TableCell className="font-medium">
              {item.taskCommunity || "—"}
            </TableCell>
            <TableCell className="font-mono text-xs text-muted-foreground">
              {item.taskId}
            </TableCell>
            <TableCell>{item.studentName}</TableCell>
            <TableCell className="text-right tabular-nums">
              {item.distanceKm.toFixed(1)} km
            </TableCell>
            <TableCell className="text-right font-medium tabular-nums">
              {item.score.toFixed(1)}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
};

const DispatchPageClient = () => {
  const isHydrated = useHydrated();
  const [limitValue, setLimitValue] = useState<LimitOptionValue>("50");
  const [activeTab, setActiveTab] = useState<DispatchTab>("km");
  const initialAsOfMs = useMemo(
    () => (isHydrated ? getCurrentTimestampMs() : 0),
    [isHydrated],
  );
  const [asOfMsOverride, setAsOfMsOverride] = useState<null | number>(null);

  const asOfMs = asOfMsOverride ?? initialAsOfMs;
  const limit = Number(limitValue);

  const comparison = useQuery(
    api.dispatch.admin.compare,
    isHydrated ? { asOfMs, limit } : "skip",
  );

  const summaryCards = [
    {
      description:
        isHydrated && asOfMs > 0
          ? `基准时间 ${formatDateTime(asOfMs)}`
          : "等待加载基准时间",
      icon: ListChecks,
      label: "待派任务数",
      value: comparison?.taskCount,
    },
    {
      description: `覆盖半径 ${String(comparison?.radiusKm ?? 5)} km 候选池`,
      icon: Users,
      label: "可用宠托师",
      value: comparison?.studentCount,
    },
    {
      description: "满足距离与服务类目约束的候选配对",
      icon: Network,
      label: "5km 候选边",
      value: comparison?.candidateEdges,
    },
    {
      description: "KM 全局最优相对贪心策略的得分差",
      icon: TrendingUp,
      label: "KM 得分增益",
      value:
        comparison === undefined
          ? undefined
          : `${comparison.scoreGap >= 0 ? "+" : ""}${comparison.scoreGap.toFixed(1)}`,
    },
  ];

  const strategyCards: readonly {
    badgeLabel: string;
    badgeVariant: "default" | "outline";
    data: DispatchStrategyResult | undefined;
    description: string;
    key: DispatchTab;
    title: string;
  }[] = [
    {
      badgeLabel: "全局最优",
      badgeVariant: "default",
      data: comparison?.km,
      description: "基于二分图最大权匹配算法，追求全局总分与匹配覆盖率最优。",
      key: "km",
      title: "KM 全局最优 (匈牙利算法)",
    },
    {
      badgeLabel: "基线策略",
      badgeVariant: "outline",
      data: comparison?.greedy,
      description: "按单边综合得分由高到低依次就近指派，作为实时派单基线对照。",
      key: "greedy",
      title: "贪心就近高分 (Greedy)",
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        actions={
          <>
            <Badge variant="secondary">
              <ShieldCheck data-icon="inline-start" />
              只读预演 · 不暴露经纬度
            </Badge>
            <Select
              items={LIMIT_OPTIONS}
              onValueChange={(value) => {
                if (value === "20" || value === "50" || value === "100") {
                  setLimitValue(value);
                }
              }}
              value={limitValue}
            >
              <SelectTrigger aria-label="测算任务上限" className="w-32">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {LIMIT_OPTIONS.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
            <Button
              onClick={() => {
                setAsOfMsOverride(getCurrentTimestampMs());
              }}
              type="button"
              variant="outline"
            >
              <RefreshCw data-icon="inline-start" />
              刷新基准时间
            </Button>
          </>
        }
        description="在 5km 服务半径内只读预演 KM 全局最优与贪心就近高分派单效果，不修改任务状态、不暴露精确经纬度。"
        title="5km 派单对比"
      />

      <div
        className="
          grid gap-4
          sm:grid-cols-2
          lg:grid-cols-4
        "
      >
        {summaryCards.map((card) => {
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
                  <Skeleton className="h-8 w-20" />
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

      <div
        className="
          grid gap-4
          lg:grid-cols-2
        "
      >
        {strategyCards.map((strategy) => {
          const matchRate =
            comparison && strategy.data
              ? calculateMatchRate(strategy.data.assigned, comparison.taskCount)
              : 0;

          return (
            <Card key={strategy.key}>
              <CardHeader>
                <CardTitle>{strategy.title}</CardTitle>
                <CardDescription>{strategy.description}</CardDescription>
                <CardAction>
                  <Badge variant={strategy.badgeVariant}>
                    {strategy.badgeLabel}
                  </Badge>
                </CardAction>
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
                {comparison === undefined || strategy.data === undefined ? (
                  <div className="flex flex-col gap-3">
                    <Skeleton className="h-16 w-full" />
                    <Skeleton className="h-6 w-full" />
                  </div>
                ) : (
                  <>
                    <div
                      className="
                        grid grid-cols-3 gap-3 rounded-lg bg-muted/40 p-3
                      "
                    >
                      <div className="flex flex-col gap-1">
                        <span className="text-xs text-muted-foreground">
                          匹配数
                        </span>
                        <span className="text-lg font-semibold tabular-nums">
                          {strategy.data.assigned} / {comparison.taskCount}
                        </span>
                      </div>
                      <div className="flex flex-col gap-1">
                        <span className="text-xs text-muted-foreground">
                          综合总分
                        </span>
                        <span className="text-lg font-semibold tabular-nums">
                          {strategy.data.totalScore.toFixed(1)}
                        </span>
                      </div>
                      <div className="flex flex-col gap-1">
                        <span className="text-xs text-muted-foreground">
                          总直线距离
                        </span>
                        <span className="text-lg font-semibold tabular-nums">
                          {strategy.data.totalDistanceKm.toFixed(1)} km
                        </span>
                      </div>
                    </div>

                    <Progress value={matchRate}>
                      <ProgressLabel>任务匹配率</ProgressLabel>
                      <ProgressValue>
                        {(_formatted, value) => `${String(value ?? 0)}%`}
                      </ProgressValue>
                    </Progress>
                  </>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>分配明细对比</CardTitle>
          <CardDescription>
            按策略查看具体任务与宠托师配对明细，所有位置字段均已脱敏至社区级别。
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Tabs
            onValueChange={(value: unknown) => {
              if (value === "km" || value === "greedy") {
                setActiveTab(value);
              }
            }}
            value={activeTab}
          >
            <TabsList>
              <TabsTrigger value="km">
                KM 分配明细
                {comparison ? ` (${String(comparison.km.assigned)})` : ""}
              </TabsTrigger>
              <TabsTrigger value="greedy">
                贪心分配明细
                {comparison ? ` (${String(comparison.greedy.assigned)})` : ""}
              </TabsTrigger>
            </TabsList>
            <TabsContent className="pt-3" value="km">
              {renderAssignmentsContent(
                comparison?.km.assignments,
                "KM 全局最优",
              )}
            </TabsContent>
            <TabsContent className="pt-3" value="greedy">
              {renderAssignmentsContent(
                comparison?.greedy.assignments,
                "贪心就近高分",
              )}
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>
    </div>
  );
};

export default DispatchPageClient;
