"use client";

import { api } from "@pet-sitting/backend/api-spec";
import { useAction, useQuery } from "convex/react";
import {
  ChevronDown,
  Compass,
  Download,
  Flame,
  GraduationCap,
  Info,
  MapPin,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Upload,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type {
  BeijingMapFocusMode,
  SiteSelectionPoiSource,
  SiteSelectionQuadrant,
  SiteSelectionScenario,
  SiteSelectionWeights,
} from "@/lib/site-selection";

import PageHeader from "@/components/shared/page-header";
import BeijingHeatmapChart from "@/components/site-selection/beijing-heatmap-chart";
import OpsCsvImportDialog from "@/components/site-selection/ops-csv-import-dialog";
import QuadrantScatterChart from "@/components/site-selection/quadrant-scatter-chart";
import ZoneDetailSheet from "@/components/site-selection/zone-detail-sheet";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Empty,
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
import { Slider } from "@/components/ui/slider";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { toast } from "@/components/ui/toast";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useHydrated } from "@/hooks/use-hydrated";
import { formatDateTime, getAdminErrorMessage } from "@/lib/formatters";
import {
  buildSiteSelectionReportCsv,
  chunkZoneCodes,
  downloadTextCsv,
  normalizeWeightsToPercent,
  POI_SOURCE_LABELS,
  QUADRANT_META,
  recalculateSiteSelectionRanking,
  SITE_SELECTION_PRESETS,
  SITE_SELECTION_WEIGHT_META,
} from "@/lib/site-selection";

type ActiveAmapWorkflow =
  | {
      batchSize: number;
      completedPriorZones: number;
      failedPriorZones: number;
      kind: "batch";
      remainingBatches: string[][];
      succeededPriorZones: number;
      totalZones: number;
      workflowId: string;
    }
  | {
      kind: "single";
      workflowId: string;
      zoneCode: string;
    };

type DistrictFilterValue = "ALL" | string;
type QuadrantFilterValue = "ALL" | SiteSelectionQuadrant;
type SourceFilterValue = "ALL" | SiteSelectionPoiSource;

type SyncProgressState = {
  completedZones: number;
  failedZones: number;
  succeededZones: number;
  totalZones: number;
};

const SCENARIO_ORDER: readonly SiteSelectionScenario[] = [
  "BALANCED",
  "FEEDING",
  "WALKING",
];

const QUADRANT_FILTER_OPTIONS: readonly {
  label: string;
  value: QuadrantFilterValue;
}[] = [
  { label: "全部策略象限", value: "ALL" },
  { label: "首选冷启动区", value: "PRIORITY_LAUNCH" },
  { label: "地铁跨区扩张池", value: "SUBWAY_EXPANSION" },
  { label: "高校招募基地", value: "CAMPUS_RECRUITMENT" },
  { label: "暂缓观察区", value: "HOLD" },
];

const SOURCE_FILTER_OPTIONS: readonly {
  label: string;
  value: SourceFilterValue;
}[] = [
  { label: "全部数据源", value: "ALL" },
  { label: "高德实时快照", value: "AMAP" },
  { label: "基准先验", value: "BASELINE" },
];

const formatStudentCountShort = (count: number): string => {
  if (count >= 10_000) {
    return `${(count / 10_000).toFixed(1)}万`;
  }

  return String(count);
};

const SiteSelectionPageClient = () => {
  const isHydrated = useHydrated();
  const dashboard = useQuery(api.siteSelection.admin.getDashboard, {});
  const syncZonesFromAmap = useAction(
    api.siteSelection.admin.syncZonesFromAmap,
  );

  const [scenario, setScenario] = useState<SiteSelectionScenario>("BALANCED");
  const [weights, setWeights] = useState<SiteSelectionWeights>(
    SITE_SELECTION_PRESETS.BALANCED.weights,
  );
  const [focusMode, setFocusMode] = useState<BeijingMapFocusMode>("URBAN_CORE");
  const [districtFilter, setDistrictFilter] =
    useState<DistrictFilterValue>("ALL");
  const [quadrantFilter, setQuadrantFilter] =
    useState<QuadrantFilterValue>("ALL");
  const [sourceFilter, setSourceFilter] = useState<SourceFilterValue>("ALL");
  const [searchKeyword, setSearchKeyword] = useState("");
  const [selectedZoneCode, setSelectedZoneCode] = useState<null | string>(null);
  const [isCsvDialogOpen, setIsCsvDialogOpen] = useState(false);
  const [isStartingSync, setIsStartingSync] = useState(false);
  const [startingSingleZoneCode, setStartingSingleZoneCode] = useState<
    null | string
  >(null);
  const [activeWorkflow, setActiveWorkflow] =
    useState<ActiveAmapWorkflow | null>(null);
  const handledWorkflowIdRef = useRef<null | string>(null);

  const workflowStatus = useQuery(
    api.siteSelection.admin.getAmapSyncStatus,
    activeWorkflow !== null
      ? { workflowId: activeWorkflow.workflowId }
      : "skip",
  );

  const isWorkflowInProgress =
    activeWorkflow !== null &&
    (workflowStatus === undefined ||
      workflowStatus.status === "inProgress" ||
      (activeWorkflow.kind === "batch" &&
        workflowStatus.status === "completed" &&
        activeWorkflow.remainingBatches.length > 0));

  const rankedData = useMemo(() => {
    if (!dashboard) {
      return null;
    }

    return recalculateSiteSelectionRanking(dashboard.zones, scenario, weights);
  }, [dashboard, scenario, weights]);

  const normalizedWeights = useMemo(
    () => normalizeWeightsToPercent(weights),
    [weights],
  );

  const districtOptions = useMemo(() => {
    if (!rankedData) {
      return [];
    }

    return rankedData.districtStats.map((item) => item.district);
  }, [rankedData]);

  const filteredZones = useMemo(() => {
    if (!rankedData) {
      return [];
    }

    const keyword = searchKeyword.trim().toLowerCase();

    return rankedData.zones.filter((zone) => {
      if (districtFilter !== "ALL" && zone.district !== districtFilter) {
        return false;
      }

      if (quadrantFilter !== "ALL" && zone.quadrant !== quadrantFilter) {
        return false;
      }

      if (sourceFilter !== "ALL" && zone.poiSource !== sourceFilter) {
        return false;
      }

      if (keyword.length === 0) {
        return true;
      }

      const campusMatch = zone.nearbyCampuses.some((campus) =>
        campus.name.toLowerCase().includes(keyword),
      );

      return (
        zone.name.toLowerCase().includes(keyword) ||
        zone.district.toLowerCase().includes(keyword) ||
        zone.zoneCode.toLowerCase().includes(keyword) ||
        zone.landmarkSummary.toLowerCase().includes(keyword) ||
        zone.opsNote.toLowerCase().includes(keyword) ||
        campusMatch
      );
    });
  }, [districtFilter, quadrantFilter, rankedData, searchKeyword, sourceFilter]);

  const selectedZone = useMemo(() => {
    if (!rankedData || selectedZoneCode === null) {
      return null;
    }

    return (
      rankedData.zones.find((item) => item.zoneCode === selectedZoneCode) ??
      null
    );
  }, [rankedData, selectedZoneCode]);

  const topPriorityCount = useMemo(() => {
    if (!rankedData) {
      return 0;
    }

    return rankedData.zones.filter((z) => z.quadrant === "PRIORITY_LAUNCH")
      .length;
  }, [rankedData]);

  const handleSelectScenario = (nextScenario: SiteSelectionScenario) => {
    setScenario(nextScenario);
    setWeights(SITE_SELECTION_PRESETS[nextScenario].weights);
  };

  const handleResetWeights = () => {
    setWeights(SITE_SELECTION_PRESETS[scenario].weights);
  };

  const handleExportReport = () => {
    if (filteredZones.length === 0) {
      return;
    }

    const dateStamp = isHydrated
      ? new Date().toISOString().slice(0, 10)
      : "report";

    downloadTextCsv(
      `beijing-mvp-site-selection-${dateStamp}.csv`,
      buildSiteSelectionReportCsv(filteredZones, scenario),
    );
    toast.add({
      description: `已导出 ${String(filteredZones.length)} 个板块的选址热力评分与地推建议。`,
      title: "选址报告已导出",
      type: "success",
    });
  };

  const startBatchFromQueue = useCallback(
    async (
      remainingBatches: string[][],
      completedPriorZones: number,
      succeededPriorZones: number,
      failedPriorZones: number,
      totalZones: number,
    ) => {
      let completed = completedPriorZones;
      let succeeded = succeededPriorZones;
      let failed = failedPriorZones;
      const queue = [...remainingBatches];

      try {
        while (queue.length > 0) {
          const nextBatch = queue.shift();

          if (!nextBatch || nextBatch.length === 0) {
            continue;
          }

          const result = await syncZonesFromAmap({ zoneCodes: nextBatch });

          if (result.workflowId !== null) {
            setActiveWorkflow({
              batchSize: nextBatch.length,
              completedPriorZones: completed,
              failedPriorZones: failed,
              kind: "batch",
              remainingBatches: queue,
              succeededPriorZones: succeeded,
              totalZones,
              workflowId: result.workflowId,
            });

            return;
          }

          completed += nextBatch.length;
          succeeded += result.syncedCount;
          failed += result.failedZones.length;
        }

        setActiveWorkflow(null);
        toast.add({
          description:
            failed > 0
              ? `已同步 ${String(succeeded)} 个板块的高德 POI 快照，另有 ${String(failed)} 个失败。`
              : `已成功同步 ${String(succeeded)} 个板块的高德 3km POI 实时快照。`,
          title: "高德 POI 同步完成",
          type: failed > 0 ? "info" : "success",
        });
      } catch (error) {
        setActiveWorkflow(null);
        toast.add({
          description: getAdminErrorMessage(error, "同步高德 POI 失败"),
          title: "高德 POI 同步中断",
          type: "error",
        });
      } finally {
        setIsStartingSync(false);
      }
    },
    [syncZonesFromAmap],
  );

  useEffect(() => {
    if (
      activeWorkflow === null ||
      workflowStatus === undefined ||
      workflowStatus.status === "inProgress"
    ) {
      return;
    }

    if (handledWorkflowIdRef.current === activeWorkflow.workflowId) {
      return;
    }

    handledWorkflowIdRef.current = activeWorkflow.workflowId;

    if (activeWorkflow.kind === "single") {
      if (workflowStatus.status === "completed") {
        if (workflowStatus.syncedCount > 0) {
          toast.add({
            description:
              "已更新该板块的高德 3km 宠物医院、宠物店、公园与地铁快照。",
            title: "单板块同步完成",
            type: "success",
          });
        } else {
          toast.add({
            description:
              workflowStatus.failedZones[0]?.reason ??
              "该板块未能从高德返回有效数据",
            title: "同步未成功",
            type: "error",
          });
        }
      } else if (workflowStatus.status === "failed") {
        toast.add({
          description: workflowStatus.error,
          title: "同步失败",
          type: "error",
        });
      } else {
        toast.add({
          description: "该板块高德 POI 同步任务已取消。",
          title: "同步已取消",
          type: "info",
        });
      }

      return;
    }

    if (workflowStatus.status === "completed") {
      const nextCompleted =
        activeWorkflow.completedPriorZones + activeWorkflow.batchSize;
      const nextSucceeded =
        activeWorkflow.succeededPriorZones + workflowStatus.syncedCount;
      const nextFailed =
        activeWorkflow.failedPriorZones + workflowStatus.failedZones.length;

      if (activeWorkflow.remainingBatches.length > 0) {
        const nextBatches = [...activeWorkflow.remainingBatches];
        const totalZones = activeWorkflow.totalZones;

        void Promise.resolve().then(async () => {
          await startBatchFromQueue(
            nextBatches,
            nextCompleted,
            nextSucceeded,
            nextFailed,
            totalZones,
          );
        });

        return;
      }

      toast.add({
        description:
          nextFailed > 0
            ? `已同步 ${String(nextSucceeded)} 个板块的高德 POI 快照，另有 ${String(nextFailed)} 个失败。`
            : `已成功同步 ${String(nextSucceeded)} 个板块的高德 3km POI 实时快照。`,
        title: "高德 POI 同步完成",
        type: nextFailed > 0 ? "info" : "success",
      });

      return;
    }

    if (workflowStatus.status === "failed") {
      toast.add({
        description: workflowStatus.error,
        title: "高德 POI 同步中断",
        type: "error",
      });
    } else {
      toast.add({
        description: "高德 POI 批量同步任务已取消。",
        title: "高德 POI 同步已取消",
        type: "info",
      });
    }
  }, [activeWorkflow, startBatchFromQueue, workflowStatus]);

  const runBatchAmapSync = async (zoneCodes: readonly string[]) => {
    if (zoneCodes.length === 0 || isWorkflowInProgress || isStartingSync) {
      return;
    }

    setIsStartingSync(true);
    const batches = chunkZoneCodes(zoneCodes, 8);

    await startBatchFromQueue(batches, 0, 0, 0, zoneCodes.length);
  };

  const handleSyncSingleZone = async (zoneCode: string) => {
    if (isWorkflowInProgress || isStartingSync) {
      return;
    }

    setIsStartingSync(true);
    setStartingSingleZoneCode(zoneCode);

    try {
      const result = await syncZonesFromAmap({ zoneCodes: [zoneCode] });

      if (result.workflowId !== null) {
        setActiveWorkflow({
          kind: "single",
          workflowId: result.workflowId,
          zoneCode,
        });

        return;
      }

      if (result.syncedCount > 0) {
        toast.add({
          description:
            "已更新该板块的高德 3km 宠物医院、宠物店、公园与地铁快照。",
          title: "单板块同步完成",
          type: "success",
        });
      } else {
        toast.add({
          description:
            result.failedZones[0]?.reason ?? "该板块未能从高德返回有效数据",
          title: "同步未成功",
          type: "error",
        });
      }
    } catch (error) {
      toast.add({
        description: getAdminErrorMessage(error, "同步该板块高德 POI 失败"),
        title: "同步失败",
        type: "error",
      });
    } finally {
      setIsStartingSync(false);
      setStartingSingleZoneCode(null);
    }
  };

  const syncingSingleZoneCode =
    startingSingleZoneCode ??
    (isWorkflowInProgress && activeWorkflow.kind === "single"
      ? activeWorkflow.zoneCode
      : null);

  const syncProgress: null | SyncProgressState =
    isWorkflowInProgress && activeWorkflow.kind === "batch"
      ? {
          completedZones: Math.min(
            activeWorkflow.totalZones,
            activeWorkflow.completedPriorZones +
              (workflowStatus?.status === "inProgress"
                ? workflowStatus.completedZones
                : workflowStatus?.status === "completed"
                  ? activeWorkflow.batchSize
                  : 0),
          ),
          failedZones:
            activeWorkflow.failedPriorZones +
            (workflowStatus?.status === "completed"
              ? workflowStatus.failedZones.length
              : 0),
          succeededZones:
            activeWorkflow.succeededPriorZones +
            (workflowStatus?.status === "completed"
              ? workflowStatus.syncedCount
              : 0),
          totalZones: activeWorkflow.totalZones,
        }
      : null;

  const isBatchSyncing =
    (isWorkflowInProgress && activeWorkflow.kind === "batch") ||
    (isStartingSync && startingSingleZoneCode === null);
  const topZone = rankedData?.zones[0] ?? null;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        actions={
          <>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    disabled={!dashboard || isBatchSyncing}
                    size="sm"
                    variant="default"
                  />
                }
              >
                {isBatchSyncing ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <RefreshCw data-icon="inline-start" />
                )}
                同步高德 POI
                <ChevronDown data-icon="inline-end" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuGroup>
                  <DropdownMenuLabel>高德 Web 服务 POI 2.0</DropdownMenuLabel>
                  <DropdownMenuItem
                    disabled={filteredZones.length === 0 || isBatchSyncing}
                    onClick={() => {
                      void runBatchAmapSync(
                        filteredZones.map((zone) => zone.zoneCode),
                      );
                    }}
                  >
                    同步当前筛选板块（{String(filteredZones.length)} 个）
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={!dashboard || isBatchSyncing}
                    onClick={() => {
                      if (!dashboard) {
                        return;
                      }

                      void runBatchAmapSync(
                        dashboard.zones.map((zone) => zone.zoneCode),
                      );
                    }}
                  >
                    全量分批同步北京核心板块（
                    {String(dashboard?.summary.totalZones ?? 56)} 个）
                  </DropdownMenuItem>
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                <DropdownMenuGroup>
                  <DropdownMenuItem
                    disabled={!dashboard || isBatchSyncing}
                    onClick={() => {
                      if (!dashboard) {
                        return;
                      }

                      const unsynced = dashboard.zones
                        .filter((zone) => zone.poiSource === "BASELINE")
                        .map((zone) => zone.zoneCode);

                      void runBatchAmapSync(unsynced);
                    }}
                  >
                    仅同步尚未拉取的板块（
                    {String(
                      dashboard
                        ? dashboard.summary.totalZones -
                            dashboard.summary.amapSyncedZones
                        : 0,
                    )}{" "}
                    个）
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>

            <Button
              onClick={() => {
                setIsCsvDialogOpen(true);
              }}
              size="sm"
              variant="outline"
            >
              <Upload data-icon="inline-start" />
              导入 CSV
            </Button>

            <Button
              disabled={filteredZones.length === 0}
              onClick={handleExportReport}
              size="sm"
              variant="outline"
            >
              <Download data-icon="inline-start" />
              导出 CSV
            </Button>
          </>
        }
        description="基于高德地图 3km 周边 POI、北京 60 处高校 5km 大学生供给库与运营调研信号的上线前 MVP 推广选址决策工作台（零依赖平台自身订单数据）。"
        title="北京选址热力排名"
      />

      {dashboard && !dashboard.amapConfigured ? (
        <Alert>
          <Info />
          <AlertTitle>
            当前使用北京 56 板块先验基准 + 60 处高校供给模型（未配置高德 Key）
          </AlertTitle>
          <AlertDescription>
            在 Convex 后端配置环境变量 AMAP_WEB_SERVICE_KEY
            后，即可通过右上角「同步高德 POI」拉取真实 3km
            宠物医院、宠物店、公园、小区、写字楼与地铁站实时快照。
          </AlertDescription>
        </Alert>
      ) : null}

      {syncProgress ? (
        <Alert>
          <RefreshCw className="animate-spin" />
          <AlertTitle>
            正在分批同步高德 POI（{String(syncProgress.completedZones)} /{" "}
            {String(syncProgress.totalZones)} 板块）
          </AlertTitle>
          <AlertDescription className="flex flex-col gap-2">
            <span>
              已成功 {String(syncProgress.succeededZones)} 个，失败{" "}
              {String(syncProgress.failedZones)}{" "}
              个，榜单与地图将随批次自动刷新。
            </span>
            <Progress
              aria-label="高德同步进度"
              value={Math.round(
                (syncProgress.completedZones / syncProgress.totalZones) * 100,
              )}
            >
              <ProgressLabel className="sr-only">高德同步进度</ProgressLabel>
              <ProgressValue className="text-xs" />
            </Progress>
          </AlertDescription>
        </Alert>
      ) : null}

      <div
        className="
          grid grid-cols-1 gap-4
          sm:grid-cols-2
          xl:grid-cols-4
        "
      >
        <Card>
          <CardHeader>
            <CardDescription>首选冷启动板块</CardDescription>
            <CardTitle className="text-2xl tabular-nums">
              {rankedData ? (
                `${String(topPriorityCount)} / ${String(rankedData.zones.length)}`
              ) : (
                <Skeleton className="h-7 w-20" />
              )}
            </CardTitle>
            <CardAction>
              <Flame className="size-4 text-muted-foreground" />
            </CardAction>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            需求与 5km 高校供给双高于北京中位线，优先投放首期预算
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardDescription>当前场景 Top 1 板块</CardDescription>
            <CardTitle className="truncate text-2xl">
              {topZone ? topZone.name : <Skeleton className="h-7 w-28" />}
            </CardTitle>
            <CardAction>
              <MapPin className="size-4 text-muted-foreground" />
            </CardAction>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            {topZone
              ? `${topZone.district} · 综合热力 ${String(topZone.totalScore)} 分 · 5km 覆盖 ${String(topZone.campusesWithin5kmCount)} 处校区`
              : "正在计算综合热力排名..."}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardDescription>高德 POI 实时快照</CardDescription>
            <CardTitle className="text-2xl tabular-nums">
              {dashboard ? (
                `${String(dashboard.summary.amapSyncedZones)} / ${String(dashboard.summary.totalZones)}`
              ) : (
                <Skeleton className="h-7 w-20" />
              )}
            </CardTitle>
            <CardAction>
              <Compass className="size-4 text-muted-foreground" />
            </CardAction>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            {dashboard?.summary.lastAmapSyncedAt
              ? `最近同步：${isHydrated ? formatDateTime(dashboard.summary.lastAmapSyncedAt) : "已同步"}`
              : "尚未执行高德实时同步，当前展示先验基准"}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardDescription>北京高校供给基座</CardDescription>
            <CardTitle className="text-2xl tabular-nums">
              {dashboard ? (
                `${String(dashboard.summary.totalCampuses)} 处校区`
              ) : (
                <Skeleton className="h-7 w-24" />
              )}
            </CardTitle>
            <CardAction>
              <GraduationCap className="size-4 text-muted-foreground" />
            </CardAction>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            {dashboard
              ? `已叠加 L3 运营调研信号：${String(dashboard.summary.opsEnrichedZones)} 个板块`
              : "加载高校覆盖统计..."}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <SlidersHorizontal className="size-4 text-muted-foreground" />
            场景预设与五维权重模拟
          </CardTitle>
          <CardDescription>
            {SITE_SELECTION_PRESETS[scenario].description}
          </CardDescription>
          <CardAction>
            <Button
              onClick={handleResetWeights}
              size="sm"
              type="button"
              variant="ghost"
            >
              <RotateCcw data-icon="inline-start" />
              重置权重
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          <ToggleGroup
            aria-label="选址场景预设"
            className="
              grid w-full grid-cols-1
              sm:grid-cols-3
            "
            onValueChange={(nextValues) => {
              const selected = nextValues[0];

              if (
                selected === "BALANCED" ||
                selected === "FEEDING" ||
                selected === "WALKING"
              ) {
                handleSelectScenario(selected);
              }
            }}
            value={[scenario]}
            variant="outline"
          >
            {SCENARIO_ORDER.map((presetKey) => (
              <ToggleGroupItem
                className="
                  w-full
                  aria-pressed:border-primary aria-pressed:bg-primary/10
                  aria-pressed:text-primary
                "
                key={presetKey}
                value={presetKey}
              >
                {SITE_SELECTION_PRESETS[presetKey].label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>

          <div
            className="
              grid grid-cols-1 gap-4
              sm:grid-cols-2
              lg:grid-cols-5
            "
          >
            {SITE_SELECTION_WEIGHT_META.map((meta) => {
              const labelId = `weight-label-${meta.key}`;

              return (
                <div
                  className="
                    flex flex-col gap-2 rounded-lg border bg-muted/20 p-3
                  "
                  key={meta.key}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium" id={labelId}>
                      {meta.label}
                    </span>
                    <Badge className="tabular-nums" variant="secondary">
                      {String(normalizedWeights[meta.key])}%
                    </Badge>
                  </div>
                  <Slider
                    aria-labelledby={labelId}
                    max={60}
                    min={0}
                    onValueChange={(nextValue) => {
                      const candidate: unknown = Array.isArray(nextValue)
                        ? nextValue[0]
                        : nextValue;

                      if (
                        typeof candidate !== "number" ||
                        !Number.isFinite(candidate)
                      ) {
                        return;
                      }

                      setWeights((prev) => ({
                        ...prev,
                        [meta.key]: candidate,
                      }));
                    }}
                    step={5}
                    value={[weights[meta.key]]}
                  />
                  <span className="text-xs text-muted-foreground">
                    {meta.description}
                  </span>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>

      <div
        className="
          grid grid-cols-1 gap-6
          xl:grid-cols-12
        "
      >
        <Card className="xl:col-span-7">
          <CardHeader>
            <CardTitle className="text-base">北京选址热力分布图</CardTitle>
            <CardDescription>
              基于北京 16 区 GeoJSON 均分底色与高德板块气泡，点击气泡查看 5km
              高校与地推清单。
            </CardDescription>
            <CardAction>
              <ToggleGroup
                aria-label="地图视角切换"
                onValueChange={(nextValues) => {
                  const selected = nextValues[0];

                  if (selected === "URBAN_CORE" || selected === "ALL_BEIJING") {
                    setFocusMode(selected);
                  }
                }}
                size="sm"
                value={[focusMode]}
                variant="outline"
              >
                <ToggleGroupItem value="URBAN_CORE">
                  核心六区聚焦
                </ToggleGroupItem>
                <ToggleGroupItem value="ALL_BEIJING">
                  北京市全览
                </ToggleGroupItem>
              </ToggleGroup>
            </CardAction>
          </CardHeader>
          <CardContent>
            {rankedData ? (
              <BeijingHeatmapChart
                districtStats={rankedData.districtStats}
                focusMode={focusMode}
                onSelectZone={(code) => {
                  setSelectedZoneCode(code);
                }}
                selectedZoneCode={selectedZoneCode}
                zones={filteredZones}
              />
            ) : (
              <Skeleton className="h-96 w-full" />
            )}
          </CardContent>
        </Card>

        <Card className="xl:col-span-5">
          <CardHeader>
            <CardTitle className="text-base">供需四象限决策矩阵</CardTitle>
            <CardDescription>
              以北京 56
              板块中位线为十字基准：右上角为“首选冷启动区”，右下角为“大学生招募基地”。
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {rankedData ? (
              <>
                <QuadrantScatterChart
                  medians={rankedData.medians}
                  onSelectZone={(code) => {
                    setSelectedZoneCode(code);
                  }}
                  selectedZoneCode={selectedZoneCode}
                  zones={filteredZones}
                />
                <div
                  className="
                    grid grid-cols-2 gap-2 text-xs text-muted-foreground
                  "
                >
                  <div className="rounded-md border bg-muted/20 p-2">
                    <span className="font-medium text-foreground">
                      首选冷启动区：
                    </span>
                    双边同时推，最快跑通 5km 闭环
                  </div>
                  <div className="rounded-md border bg-muted/20 p-2">
                    <span className="font-medium text-foreground">
                      高校招募基地：
                    </span>
                    校园招宠托师，向周边热门区输血
                  </div>
                </div>
              </>
            ) : (
              <Skeleton className="h-96 w-full" />
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            北京 56 核心推广板块热力榜单（当前显示{" "}
            {String(filteredZones.length)} 个）
          </CardTitle>
          <CardDescription>
            支持按行政区、推广象限、数据源和关键词（板块/地标/周边大学）筛选，点击任意行展开地推与高校明细。
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div
            className="
              grid grid-cols-1 gap-3
              md:grid-cols-2
              xl:grid-cols-4
            "
          >
            <InputGroup>
              <InputGroupAddon align="inline-start">
                <Search />
              </InputGroupAddon>
              <InputGroupInput
                aria-label="搜索板块、地标或周边高校"
                onChange={(event) => {
                  setSearchKeyword(event.target.value);
                }}
                placeholder="搜索板块、地标或高校（如 望京 / 清华）"
                value={searchKeyword}
              />
              {searchKeyword.length > 0 ? (
                <InputGroupAddon align="inline-end">
                  <InputGroupButton
                    aria-label="清空搜索"
                    onClick={() => {
                      setSearchKeyword("");
                    }}
                    size="icon-xs"
                  >
                    <X />
                  </InputGroupButton>
                </InputGroupAddon>
              ) : null}
            </InputGroup>

            <Select
              onValueChange={(value) => {
                if (typeof value === "string") {
                  setDistrictFilter(value);
                }
              }}
              value={districtFilter}
            >
              <SelectTrigger aria-label="按行政区筛选" className="w-full">
                <SelectValue placeholder="全部行政区" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="ALL">全部行政区（10 区）</SelectItem>
                  {districtOptions.map((district) => (
                    <SelectItem key={district} value={district}>
                      {district}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>

            <Select
              onValueChange={(value) => {
                if (
                  value === "ALL" ||
                  value === "PRIORITY_LAUNCH" ||
                  value === "SUBWAY_EXPANSION" ||
                  value === "CAMPUS_RECRUITMENT" ||
                  value === "HOLD"
                ) {
                  setQuadrantFilter(value);
                }
              }}
              value={quadrantFilter}
            >
              <SelectTrigger aria-label="按推广象限筛选" className="w-full">
                <SelectValue placeholder="全部策略象限" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {QUADRANT_FILTER_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>

            <Select
              onValueChange={(value) => {
                if (
                  value === "ALL" ||
                  value === "AMAP" ||
                  value === "BASELINE"
                ) {
                  setSourceFilter(value);
                }
              }}
              value={sourceFilter}
            >
              <SelectTrigger aria-label="按数据源筛选" className="w-full">
                <SelectValue placeholder="全部数据源" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {SOURCE_FILTER_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>

          {!rankedData ? (
            <div className="flex flex-col gap-3">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : filteredZones.length === 0 ? (
            <Empty className="border">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <MapPin />
                </EmptyMedia>
                <EmptyTitle>没有匹配的推广板块</EmptyTitle>
                <EmptyDescription>
                  请放宽行政区、策略象限或关键词筛选条件后再查看。
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <div className="overflow-x-auto rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>排名</TableHead>
                    <TableHead>板块 / 行政区</TableHead>
                    <TableHead>策略象限</TableHead>
                    <TableHead>综合热力分</TableHead>
                    <TableHead>养宠 / 消费</TableHead>
                    <TableHead>5km 高校供给</TableHead>
                    <TableHead>3km 宠物 POI</TableHead>
                    <TableHead>数据源</TableHead>
                    <TableHead className="text-right">操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredZones.map((zone) => {
                    const quadrantMeta = QUADRANT_META[zone.quadrant];
                    const isZoneSyncing =
                      syncingSingleZoneCode === zone.zoneCode;

                    return (
                      <TableRow key={zone.zoneCode}>
                        <TableCell className="font-semibold tabular-nums">
                          #{String(zone.rank)}
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-col gap-0.5">
                            <span className="font-medium text-foreground">
                              {zone.name}
                            </span>
                            <span className="text-xs text-muted-foreground">
                              {zone.district} · {zone.landmarkSummary}
                            </span>
                          </div>
                        </TableCell>
                        <TableCell>
                          <Badge variant={quadrantMeta.badgeVariant}>
                            {quadrantMeta.shortLabel}
                          </Badge>
                        </TableCell>
                        <TableCell className="min-w-36">
                          <Progress
                            aria-label={`${zone.name}综合热力分`}
                            value={zone.totalScore}
                          >
                            <ProgressLabel className="sr-only">
                              {zone.name}综合热力分
                            </ProgressLabel>
                            <ProgressValue className="text-xs font-semibold">
                              {() => `${String(zone.totalScore)} 分`}
                            </ProgressValue>
                          </Progress>
                        </TableCell>
                        <TableCell className="text-xs tabular-nums">
                          <div className="flex flex-col gap-0.5">
                            <span>需求 {String(zone.petDemandScore)}</span>
                            <span className="text-muted-foreground">
                              消费 {String(zone.consumerPowerScore)}
                            </span>
                          </div>
                        </TableCell>
                        <TableCell className="text-xs tabular-nums">
                          <div className="flex flex-col gap-0.5">
                            <span>
                              {String(zone.campusesWithin5kmCount)} 处（
                              {formatStudentCountShort(
                                zone.estimatedStudentsWithin5km,
                              )}
                              ）
                            </span>
                            <span className="text-muted-foreground">
                              3km内 {String(zone.campusesWithin3kmCount)} 处 ·
                              供给分 {String(zone.studentSupplyScore)}
                            </span>
                          </div>
                        </TableCell>
                        <TableCell className="text-xs tabular-nums">
                          <div className="flex flex-col gap-0.5">
                            <span>
                              医院 {String(zone.petHospitalCount)} · 店{" "}
                              {String(zone.petShopCount)}
                            </span>
                            <span className="text-muted-foreground">
                              公园 {String(zone.parkCount)} · 地铁{" "}
                              {String(zone.subwayStationCount)}
                            </span>
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-col items-start gap-1">
                            <Badge
                              variant={
                                zone.poiSource === "AMAP"
                                  ? "default"
                                  : "outline"
                              }
                            >
                              {POI_SOURCE_LABELS[zone.poiSource]}
                            </Badge>
                            {zone.socialHeatScore !== null ||
                            zone.groundPromoEaseScore !== null ||
                            zone.competitorAvgPriceYuan !== null ? (
                              <Badge variant="secondary">含 L3 调研</Badge>
                            ) : null}
                          </div>
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            <Button
                              disabled={isZoneSyncing || isBatchSyncing}
                              onClick={() => {
                                void handleSyncSingleZone(zone.zoneCode);
                              }}
                              size="sm"
                              variant="ghost"
                            >
                              {isZoneSyncing ? (
                                <Spinner data-icon="inline-start" />
                              ) : (
                                <RefreshCw data-icon="inline-start" />
                              )}
                              同步
                            </Button>
                            <Button
                              onClick={() => {
                                setSelectedZoneCode(zone.zoneCode);
                              }}
                              size="sm"
                              variant="outline"
                            >
                              详情
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <ZoneDetailSheet
        amapConfigured={dashboard?.amapConfigured ?? false}
        isHydrated={isHydrated}
        isSyncingZone={
          selectedZone !== null &&
          (syncingSingleZoneCode === selectedZone.zoneCode || isBatchSyncing)
        }
        onOpenChange={(open) => {
          if (!open) {
            setSelectedZoneCode(null);
          }
        }}
        onSyncZone={handleSyncSingleZone}
        zone={selectedZone}
      />

      <OpsCsvImportDialog
        onOpenChange={setIsCsvDialogOpen}
        open={isCsvDialogOpen}
      />
    </div>
  );
};

export default SiteSelectionPageClient;
