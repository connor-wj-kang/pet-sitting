"use client";

import type { api } from "@pet-sitting/backend/api-spec";
import type { FunctionReturnType } from "convex/server";

import {
  Compass,
  ExternalLink,
  MapPin,
  PencilLine,
  Phone,
  Star,
} from "lucide-react";
import { useMemo, useState } from "react";

import StatusBadge from "@/components/shared/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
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
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import {
  BEIJING_DISTRICTS,
  buildAmapMarkerUrl,
  MAP_SVG_HEIGHT,
  MAP_SVG_WIDTH,
  type MapViewportMode,
  projectBeijingCoord,
} from "@/lib/beijing-districts";
import { getStatusLabel } from "@/lib/formatters";

type BeijingPlacesMapProps = {
  onOpenEdit: (placeId: PetPlaceMapPoint["_id"]) => void;
  points: readonly PetPlaceMapPoint[] | undefined;
};

type PetPlaceMapPoint = FunctionReturnType<
  typeof api.petPlaces.admin.listMapPoints
>[number];

const TIANANMEN_LAT = 39.909;
const TIANANMEN_LNG = 116.397;

const RING_RADII_DEG: readonly {
  label: string;
  latDelta: number;
  lngDelta: number;
}[] = [
  { label: "三环", latDelta: 0.062, lngDelta: 0.082 },
  { label: "四环", latDelta: 0.095, lngDelta: 0.125 },
  { label: "五环", latDelta: 0.142, lngDelta: 0.185 },
  { label: "六环", latDelta: 0.235, lngDelta: 0.305 },
];

const getPointFillClass = (point: PetPlaceMapPoint): string => {
  if (point.dogPolicy === "FORBIDDEN") {
    return "fill-destructive";
  }

  if (point.category === "PARK") {
    return "fill-primary";
  }

  if (point.category === "GROOMING") {
    return "fill-chart-2";
  }

  return "fill-chart-3";
};

const BeijingPlacesMap = ({ onOpenEdit, points }: BeijingPlacesMapProps) => {
  const [viewportMode, setViewportMode] = useState<MapViewportMode>("urban");
  const [selectedId, setSelectedId] = useState<null | PetPlaceMapPoint["_id"]>(
    null,
  );

  const projectedPoints = useMemo(() => {
    if (points === undefined) {
      return [];
    }

    return points.map((point) => ({
      point,
      projected: projectBeijingCoord(
        point.latitude,
        point.longitude,
        viewportMode,
      ),
    }));
  }, [points, viewportMode]);

  const activePoint = useMemo(() => {
    if (points === undefined || points.length === 0) {
      return null;
    }

    if (selectedId !== null) {
      const matched = points.find((item) => item._id === selectedId);

      if (matched !== undefined) {
        return matched;
      }
    }

    return points[0] ?? null;
  }, [points, selectedId]);

  const ringGuides = useMemo(() => {
    const center = projectBeijingCoord(
      TIANANMEN_LAT,
      TIANANMEN_LNG,
      viewportMode,
    );

    return RING_RADII_DEG.map((ring) => {
      const east = projectBeijingCoord(
        TIANANMEN_LAT,
        TIANANMEN_LNG + ring.lngDelta,
        viewportMode,
      );
      const north = projectBeijingCoord(
        TIANANMEN_LAT + ring.latDelta,
        TIANANMEN_LNG,
        viewportMode,
      );

      return {
        cx: center.x,
        cy: center.y,
        label: ring.label,
        rx: Math.max(12, Math.abs(east.x - center.x)),
        ry: Math.max(12, Math.abs(center.y - north.y)),
      };
    });
  }, [viewportMode]);

  const districtAnchors = useMemo(() => {
    return BEIJING_DISTRICTS.map((district) => ({
      district,
      projected: projectBeijingCoord(
        district.centerLat,
        district.centerLng,
        viewportMode,
      ),
    })).filter((entry) => entry.projected.inBounds);
  }, [viewportMode]);

  if (points === undefined) {
    return (
      <div
        aria-busy="true"
        aria-label="北京点位分布图加载中"
        className="
          grid gap-4
          lg:grid-cols-3
        "
        role="status"
      >
        <Skeleton
          className="
            h-96 w-full
            lg:col-span-2
          "
        />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }

  if (points.length === 0) {
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <MapPin />
          </EmptyMedia>
          <EmptyTitle>当前筛选条件下暂无已落图点位</EmptyTitle>
          <EmptyDescription>
            点击右上角「同步高德
            POI」或「导入北京公共数据」拉取北京市公园、洗浴美容店与宠物医院坐标。
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  const outOfBoundsCount = projectedPoints.filter(
    (item) => !item.projected.inBounds,
  ).length;

  return (
    <div
      className="
        grid gap-4
        lg:grid-cols-3
      "
    >
      <Card className="lg:col-span-2">
        <CardHeader
          className="
            flex flex-col gap-3
            sm:flex-row sm:items-center sm:justify-between
          "
        >
          <div>
            <CardTitle className="text-base">北京市点位坐标分布图</CardTitle>
            <CardDescription>
              已落图 {String(points.length)} 个点位
              {outOfBoundsCount > 0 && viewportMode === "urban"
                ? `（另有 ${String(outOfBoundsCount)} 个远郊点位，可切至全境查看）`
                : "，点击图上标记点可查看详情并跳转高德地图"}
            </CardDescription>
          </div>
          <div className="flex items-center gap-2">
            <Button
              onClick={() => {
                setViewportMode("urban");
              }}
              size="sm"
              type="button"
              variant={viewportMode === "urban" ? "default" : "outline"}
            >
              主城六环
            </Button>
            <Button
              onClick={() => {
                setViewportMode("all");
              }}
              size="sm"
              type="button"
              variant={viewportMode === "all" ? "default" : "outline"}
            >
              北京全境
            </Button>
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="overflow-hidden rounded-lg border bg-muted/30">
            <svg
              aria-label="北京市宠物点位地理分布图"
              className="h-auto w-full"
              role="region"
              viewBox={`0 0 ${String(MAP_SVG_WIDTH)} ${String(MAP_SVG_HEIGHT)}`}
            >
              <rect
                className="fill-card"
                height={MAP_SVG_HEIGHT}
                width={MAP_SVG_WIDTH}
                x={0}
                y={0}
              />

              {[1, 2, 3, 4].map((step) => {
                const x = (MAP_SVG_WIDTH / 5) * step;
                const y = (MAP_SVG_HEIGHT / 5) * step;

                return (
                  <g key={step}>
                    <line
                      className="stroke-border"
                      strokeDasharray="4 4"
                      strokeWidth={1}
                      x1={x}
                      x2={x}
                      y1={0}
                      y2={MAP_SVG_HEIGHT}
                    />
                    <line
                      className="stroke-border"
                      strokeDasharray="4 4"
                      strokeWidth={1}
                      x1={0}
                      x2={MAP_SVG_WIDTH}
                      y1={y}
                      y2={y}
                    />
                  </g>
                );
              })}

              {ringGuides.map((ring) => (
                <g key={ring.label}>
                  <ellipse
                    className="fill-none stroke-border"
                    cx={ring.cx}
                    cy={ring.cy}
                    rx={ring.rx}
                    ry={ring.ry}
                    strokeDasharray="6 4"
                    strokeWidth={1.25}
                  />
                  <text
                    className="fill-muted-foreground text-xs"
                    textAnchor="middle"
                    x={ring.cx}
                    y={Math.max(16, ring.cy - ring.ry - 4)}
                  >
                    {ring.label}
                  </text>
                </g>
              ))}

              {districtAnchors.map(({ district, projected }) => (
                <text
                  className="
                    pointer-events-none fill-muted-foreground/70 text-xs
                    font-medium
                  "
                  key={district.adcode}
                  textAnchor="middle"
                  x={projected.x}
                  y={projected.y}
                >
                  {district.shortName}
                </text>
              ))}

              {projectedPoints.map(({ point, projected }) => {
                const isSelected = activePoint?._id === point._id;
                const fillClass = getPointFillClass(point);

                return (
                  <a
                    aria-label={`${point.name}（${point.district} · ${getStatusLabel(point.category)}）`}
                    className="
                      cursor-pointer
                      focus:outline-none
                    "
                    href={`#pet-place-${point._id}`}
                    key={point._id}
                    onClick={(event) => {
                      event.preventDefault();
                      setSelectedId(point._id);
                    }}
                  >
                    <title>
                      {`${point.name} · ${point.district} · ${getStatusLabel(point.dogPolicy)}`}
                    </title>
                    {isSelected ? (
                      <circle
                        className="fill-none stroke-foreground"
                        cx={projected.x}
                        cy={projected.y}
                        r={12}
                        strokeWidth={2}
                      />
                    ) : null}
                    {point.category === "GROOMING" ? (
                      <rect
                        className={`
                          ${fillClass}
                          stroke-background
                        `}
                        height={isSelected ? 13 : 10}
                        rx={2.5}
                        strokeWidth={1.5}
                        width={isSelected ? 13 : 10}
                        x={projected.x - (isSelected ? 6.5 : 5)}
                        y={projected.y - (isSelected ? 6.5 : 5)}
                      />
                    ) : point.category === "VET" ? (
                      <polygon
                        className={`
                          ${fillClass}
                          stroke-background
                        `}
                        points={`${String(projected.x)},${String(projected.y - (isSelected ? 8 : 6))} ${String(projected.x + (isSelected ? 8 : 6))},${String(projected.y)} ${String(projected.x)},${String(projected.y + (isSelected ? 8 : 6))} ${String(projected.x - (isSelected ? 8 : 6))},${String(projected.y)}`}
                        strokeWidth={1.5}
                      />
                    ) : (
                      <circle
                        className={`
                          ${fillClass}
                          stroke-background
                        `}
                        cx={projected.x}
                        cy={projected.y}
                        r={isSelected ? 7.5 : 5.5}
                        strokeWidth={1.5}
                      />
                    )}
                  </a>
                );
              })}
            </svg>
          </div>

          <div
            className="
              flex flex-wrap items-center gap-4 text-xs text-muted-foreground
            "
          >
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block size-2.5 rounded-full bg-primary" />
              圆形：公园 / 绿地
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block size-2.5 rounded-xs bg-chart-2" />
              方形：猫狗洗浴 / 美容
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block size-2.5 rotate-45 bg-chart-3" />
              菱形：宠物医院
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-full bg-destructive" />
              红色高亮：禁止携宠入内
            </span>
          </div>
        </CardContent>
      </Card>

      <div className="flex flex-col gap-4">
        {activePoint !== null ? (
          <Card>
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <StatusBadge status={activePoint.category} />
                <StatusBadge status={activePoint.dogPolicy} />
                {activePoint.partnerStatus !== "NONE" ? (
                  <StatusBadge status={activePoint.partnerStatus} />
                ) : null}
              </div>
              <CardTitle className="mt-2 text-base">
                {activePoint.name}
              </CardTitle>
              <CardDescription>
                {activePoint.district}
                {activePoint.businessArea
                  ? ` · ${activePoint.businessArea}`
                  : ""}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3 text-sm">
              <div className="flex items-start gap-2 text-muted-foreground">
                <MapPin className="mt-0.5 size-4 shrink-0" />
                <span>{activePoint.address || "暂未录入详细地址"}</span>
              </div>
              <div
                className="
                  flex items-center gap-2 font-mono text-xs
                  text-muted-foreground
                "
              >
                <Compass className="size-4 shrink-0" />
                <span>
                  {activePoint.longitude.toFixed(5)},{" "}
                  {activePoint.latitude.toFixed(5)}
                </span>
              </div>
              {activePoint.phone ? (
                <div className="flex items-center gap-2 text-muted-foreground">
                  <Phone className="size-4 shrink-0" />
                  <span>{activePoint.phone}</span>
                </div>
              ) : null}
              {activePoint.rating !== null ? (
                <div className="flex items-center gap-2 text-muted-foreground">
                  <Star className="size-4 shrink-0" />
                  <span>高德评分 {activePoint.rating.toFixed(1)}</span>
                </div>
              ) : null}
              {activePoint.sources.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {activePoint.sources.map((src) => (
                    <Badge key={src} variant="outline">
                      {getStatusLabel(src)}
                    </Badge>
                  ))}
                </div>
              ) : null}
              {activePoint.openTime ? (
                <p className="text-xs text-muted-foreground">
                  营业 / 开放时间：{activePoint.openTime}
                </p>
              ) : null}
              {activePoint.catFriendly ||
              activePoint.hasSelfWash ||
              activePoint.hasOffLeashArea ? (
                <div className="flex flex-wrap gap-1.5">
                  {activePoint.catFriendly ? (
                    <Badge variant="outline">猫咪友好</Badge>
                  ) : null}
                  {activePoint.hasSelfWash ? (
                    <Badge variant="outline">支持自助洗</Badge>
                  ) : null}
                  {activePoint.hasOffLeashArea ? (
                    <Badge variant="outline">含散放草坪</Badge>
                  ) : null}
                </div>
              ) : null}
              <div className="flex flex-wrap gap-2 pt-1">
                <Button
                  onClick={() => {
                    onOpenEdit(activePoint._id);
                  }}
                  size="sm"
                  type="button"
                >
                  <PencilLine className="size-4" />
                  核验与标注
                </Button>
                <a
                  className={buttonVariants({ size: "sm", variant: "outline" })}
                  href={buildAmapMarkerUrl(
                    activePoint.longitude,
                    activePoint.latitude,
                    activePoint.name,
                  )}
                  rel="noreferrer"
                  target="_blank"
                >
                  <ExternalLink className="size-4" />
                  高德地图查看
                </a>
              </div>
            </CardContent>
          </Card>
        ) : null}

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">已落图点位快速切换</CardTitle>
            <CardDescription>
              展示前 {String(points.length)} 条已含经纬度点位
            </CardDescription>
          </CardHeader>
          <CardContent className="px-2 pb-2">
            <ScrollArea className="h-60">
              <div className="flex flex-col gap-1 px-2">
                {points.map((point) => {
                  const isSelected = activePoint?._id === point._id;

                  return (
                    <button
                      className={`
                        flex w-full items-center justify-between gap-2
                        rounded-md px-2.5 py-2 text-left text-xs
                        transition-colors
                        hover:bg-accent
                        ${
                          isSelected
                            ? `bg-accent font-medium text-accent-foreground`
                            : `text-foreground`
                        }
                      `}
                      key={point._id}
                      onClick={() => {
                        setSelectedId(point._id);
                      }}
                      type="button"
                    >
                      <span className="truncate">{point.name}</span>
                      <span
                        className={
                          isSelected
                            ? "shrink-0 text-accent-foreground"
                            : "shrink-0 text-muted-foreground"
                        }
                      >
                        {point.district}
                      </span>
                    </button>
                  );
                })}
              </div>
            </ScrollArea>
          </CardContent>
        </Card>
      </div>
    </div>
  );
};

export default BeijingPlacesMap;
