"use client";

import type { ECharts } from "echarts";

import * as echarts from "echarts";
import { useTheme } from "next-themes";
import { useEffect, useRef } from "react";

import type {
  BeijingMapFocusMode,
  SiteSelectionDistrictStat,
  SiteSelectionZoneItem,
} from "@/lib/site-selection";

import {
  BEIJING_DISTRICT_GEO_JSON_STRING,
  BEIJING_MAP_NAME,
} from "@/lib/beijing-geojson";
import { buildBeijingHeatmapOption } from "@/lib/site-selection";

type BeijingHeatmapChartProps = {
  districtStats: readonly SiteSelectionDistrictStat[];
  focusMode: BeijingMapFocusMode;
  onSelectZone: (zoneCode: string) => void;
  selectedZoneCode: null | string;
  zones: readonly SiteSelectionZoneItem[];
};

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === "object" && value !== null && !Array.isArray(value);
};

let isBeijingMapRegistered = false;

const ensureBeijingMapRegistered = (): void => {
  if (isBeijingMapRegistered) {
    return;
  }

  echarts.registerMap(BEIJING_MAP_NAME, BEIJING_DISTRICT_GEO_JSON_STRING);
  isBeijingMapRegistered = true;
};

const resolvePreferredRenderer = (): "canvas" | "svg" => {
  if (typeof document === "undefined") {
    return "svg";
  }

  try {
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");

    return ctx !== null ? "canvas" : "svg";
  } catch {
    return "svg";
  }
};

const BeijingHeatmapChart = ({
  districtStats,
  focusMode,
  onSelectZone,
  selectedZoneCode,
  zones,
}: BeijingHeatmapChartProps) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<ECharts | null>(null);
  const onSelectZoneRef = useRef(onSelectZone);
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === "dark";

  useEffect(() => {
    onSelectZoneRef.current = onSelectZone;
  }, [onSelectZone]);

  useEffect(() => {
    const container = containerRef.current;

    if (!container) {
      return;
    }

    ensureBeijingMapRegistered();
    const chart = echarts.init(container, undefined, {
      renderer: resolvePreferredRenderer(),
    });

    chartRef.current = chart;

    const handleClick = (rawParams: unknown) => {
      if (!isRecord(rawParams) || !isRecord(rawParams.data)) {
        return;
      }

      const zoneCode = rawParams.data.zoneCode;

      if (typeof zoneCode === "string" && zoneCode.length > 0) {
        onSelectZoneRef.current(zoneCode);
      }
    };

    chart.on("click", handleClick);

    const resizeObserver =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            chart.resize();
          })
        : null;

    resizeObserver?.observe(container);

    return () => {
      resizeObserver?.disconnect();
      chart.off("click", handleClick);
      chart.dispose();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    const chart = chartRef.current;

    if (!chart) {
      return;
    }

    const option = buildBeijingHeatmapOption({
      districtStats,
      focusMode,
      isDark,
      mapName: BEIJING_MAP_NAME,
      selectedZoneCode,
      zones,
    });

    chart.setOption(option, { notMerge: true });
  }, [districtStats, focusMode, isDark, selectedZoneCode, zones]);

  return (
    <div
      aria-label="北京 16 区上门喂养与遛狗选址热力分布地图"
      className="
        h-96 w-full
        lg:h-112
      "
      ref={containerRef}
      role="img"
    />
  );
};

export default BeijingHeatmapChart;
