"use client";

import { useEffect, useRef } from "react";
import {
  BaselineSeries,
  ColorType,
  createChart,
  type UTCTimestamp,
} from "lightweight-charts";
import type { PositionRecord } from "@d5markets/shared";
import { useD5Store } from "@/lib/store";

export function PnlChart({
  positions,
  currentPnl,
}: {
  positions: PositionRecord[];
  currentPnl: number;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const theme = useD5Store((s) => s.theme);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const isLight = theme === "light";
    const chart = createChart(el, {
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: isLight ? "#64748b" : "#939bad",
        fontSize: 11,
      },
      grid: {
        vertLines: { color: "transparent" },
        horzLines: { color: isLight ? "rgba(15,23,42,0.05)" : "rgba(255,255,255,0.04)" },
      },
      rightPriceScale: {
        borderColor: isLight ? "rgba(15,23,42,0.08)" : "rgba(255,255,255,0.06)",
      },
      timeScale: {
        borderColor: isLight ? "rgba(15,23,42,0.08)" : "rgba(255,255,255,0.06)",
        timeVisible: true,
      },
      width: el.clientWidth,
      height: 170,
    });

    const series = chart.addSeries(BaselineSeries, {
      baseValue: { type: "price", price: 0 },
      topLineColor: "#2bd57f",
      topFillColor1: "rgba(43, 213, 127, 0.25)",
      topFillColor2: "rgba(43, 213, 127, 0.02)",
      bottomLineColor: "#e02653",
      bottomFillColor1: "rgba(224, 38, 83, 0.02)",
      bottomFillColor2: "rgba(224, 38, 83, 0.25)",
      lineWidth: 2,
    });

    const nowSec = Math.floor(Date.now() / 1000);
    const points: Array<{ time: UTCTimestamp; value: number }> = [
      { time: (nowSec - 3600) as UTCTimestamp, value: 0 },
    ];
    let running = 0;
    const step = Math.max(60, Math.floor(3000 / Math.max(1, positions.length)));
    positions.forEach((p, idx) => {
      running += Number(p.realized_pnl);
      points.push({
        time: (nowSec - 3000 + idx * step) as UTCTimestamp,
        value: Number(running.toFixed(2)),
      });
    });
    points.push({
      time: nowSec as UTCTimestamp,
      value: Number(currentPnl.toFixed(2)),
    });

    series.setData(points);
    chart.timeScale().fitContent();

    const onResize = () => {
      if (containerRef.current) {
        chart.applyOptions({ width: containerRef.current.clientWidth });
      }
    };
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      chart.remove();
    };
  }, [positions, currentPnl, theme]);

  return <div ref={containerRef} className="w-full h-[170px]" />;
}
