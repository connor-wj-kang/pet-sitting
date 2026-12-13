"use client";

import type { ECharts } from "echarts";

import * as echarts from "echarts";
import { useTheme } from "next-themes";
import { useEffect, useRef } from "react";

import type { SiteSelectionZoneItem } from "@/lib/site-selection";

import { buildQuadrantScatterOption } from "@/lib/site-selection";

type QuadrantScatterChartProps = {
  medians: { demandAxis: number; supplyAxis: number };
  onSelectZone: (zoneCode: string) => void;
  selectedZoneCode: null | string;
  zones: readonly SiteSelectionZoneItem[];
};

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === "object" && value !== null && !Array.isArray(value);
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

const QuadrantScatterChart = ({
  medians,
  onSelectZone,
  selectedZoneCode,
  zones,
}: QuadrantScatterChartProps) => {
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

    const option = buildQuadrantScatterOption({
      isDark,
      medians,
      selectedZoneCode,
      zones,
    });

    chart.setOption(option, { notMerge: true });
  }, [isDark, medians, selectedZoneCode, zones]);

  return (
    <div
      aria-label="北京推广板块供需四象限策略散点图"
      className="
        h-96 w-full
        lg:h-112
      "
      ref={containerRef}
      role="img"
    />
  );
};

export default QuadrantScatterChart;
