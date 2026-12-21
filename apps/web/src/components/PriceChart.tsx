"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  BaselineSeries,
  CandlestickSeries,
  ColorType,
  LineStyle,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from "lightweight-charts";
import { Activity, CandlestickChart } from "lucide-react";
import { useD5Store } from "@/lib/store";

interface PriceChartProps {
  symbol: string;
  priceToBeat: number;
  decimals: number;
  boostStrike?: number | null;
  openTsMs: number;
  nowMs: number;
  footerLeft?: ReactNode;
}

type ChartView = "LIVE" | "5M" | "15M" | "MKT";
type ChartStyle = "line" | "candles";

export function PriceChart({
  symbol,
  priceToBeat,
  decimals,
  boostStrike = null,
  openTsMs,
  nowMs,
  footerLeft,
}: PriceChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Baseline"> | ISeriesApi<"Candlestick"> | null>(null);
  const needsFitRef = useRef(true);

  const [view, setView] = useState<ChartView>("LIVE");
  const [style, setStyle] = useState<ChartStyle>("line");

  const theme = useD5Store((s) => s.theme);
  const buffer = useD5Store((s) => s.priceSeriesBuffer[symbol]);

  const filteredPoints = useMemo(() => {
    const nowSec = Math.floor(nowMs / 1000);
    const pts =
      buffer && buffer.length > 0 ? buffer : [{ time: nowSec, value: priceToBeat }];
    if (view === "LIVE") {
      const cutoff = nowSec - 90;
      const subset = pts.filter((p) => p.time >= cutoff);
      return subset.length >= 2 ? subset : pts.slice(-30);
    }
    if (view === "5M") {
      const cutoff = nowSec - 300;
      const subset = pts.filter((p) => p.time >= cutoff);
      return subset.length >= 2 ? subset : pts;
    }
    if (view === "15M") {
      const cutoff = nowSec - 900;
      const subset = pts.filter((p) => p.time >= cutoff);
      return subset.length >= 2 ? subset : pts;
    }
    const openSec = Math.floor(openTsMs / 1000);
    const subset = pts.filter((p) => p.time >= openSec);
    return subset.length >= 2 ? subset : pts;
  }, [buffer, view, priceToBeat, openTsMs, nowMs]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const isLight = theme === "light";
    const chart = createChart(el, {
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: isLight ? "#64748b" : "#939bad",
        fontSize: 11,
        attributionLogo: false,
      },
      grid: {
        vertLines: { visible: false },
        horzLines: {
          color: isLight ? "rgba(15,23,42,0.06)" : "rgba(255,255,255,0.055)",
          style: LineStyle.Dashed,
        },
      },
      rightPriceScale: {
        borderVisible: false,
        scaleMargins: { top: 0.14, bottom: 0.14 },
      },
      timeScale: {
        borderVisible: false,
        timeVisible: true,
        secondsVisible: true,
        rightOffset: 6,
      },
      crosshair: {
        horzLine: {
          color: isLight ? "rgba(15,23,42,0.2)" : "rgba(255,255,255,0.22)",
          style: LineStyle.Dashed,
        },
        vertLine: {
          color: isLight ? "rgba(15,23,42,0.2)" : "rgba(255,255,255,0.22)",
          style: LineStyle.Dashed,
        },
      },
      width: el.clientWidth,
      height: 300,
    });

    chartRef.current = chart;
    needsFitRef.current = true;

    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry && chartRef.current) {
        chartRef.current.applyOptions({ width: Math.floor(entry.contentRect.width) });
      }
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
    };
  }, [theme]);

  // Recreate series when style, target, or theme changes
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    if (seriesRef.current) {
      chart.removeSeries(seriesRef.current);
      seriesRef.current = null;
    }

    const isLight = theme === "light";
    const targetColor = isLight ? "#0f172a" : "#e2e8f0";
    const upColor = isLight ? "#059669" : "#00bf63";
    const downColor = isLight ? "#dc2626" : "#e02653";

    if (style === "line") {
      const s = chart.addSeries(BaselineSeries, {
        baseValue: { type: "price", price: priceToBeat },
        topLineColor: upColor,
        topFillColor1: isLight ? "rgba(5, 150, 105, 0.22)" : "rgba(0, 191, 99, 0.26)",
        topFillColor2: "rgba(0, 191, 99, 0.01)",
        bottomLineColor: downColor,
        bottomFillColor1: "rgba(224, 38, 83, 0.01)",
        bottomFillColor2: isLight ? "rgba(220, 38, 38, 0.22)" : "rgba(224, 38, 83, 0.26)",
        lineWidth: 2,
        priceLineVisible: true,
        priceLineStyle: LineStyle.Dotted,
        lastValueVisible: true,
        priceFormat: { type: "price", precision: decimals, minMove: 10 ** -decimals },
      });
      s.createPriceLine({
        price: priceToBeat,
        color: targetColor,
        lineWidth: 1,
        lineStyle: LineStyle.Solid,
        axisLabelVisible: true,
        title: `Target $${priceToBeat.toFixed(decimals)}`,
      });
      if (boostStrike && boostStrike > 0) {
        s.createPriceLine({
          price: boostStrike,
          color: "#f5b942",
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: `Boost $${boostStrike.toFixed(decimals)}`,
        });
      }
      seriesRef.current = s;
    } else {
      const s = chart.addSeries(CandlestickSeries, {
        upColor,
        downColor,
        borderUpColor: upColor,
        borderDownColor: downColor,
        wickUpColor: upColor,
        wickDownColor: downColor,
        priceFormat: { type: "price", precision: decimals, minMove: 10 ** -decimals },
      });
      s.createPriceLine({
        price: priceToBeat,
        color: targetColor,
        lineWidth: 1,
        lineStyle: LineStyle.Solid,
        axisLabelVisible: true,
        title: `Target $${priceToBeat.toFixed(decimals)}`,
      });
      seriesRef.current = s;
    }
    needsFitRef.current = true;
  }, [style, priceToBeat, decimals, boostStrike, theme]);

  // Push series updates smoothly
  useEffect(() => {
    const s = seriesRef.current;
    if (!s || filteredPoints.length === 0) return;

    if (style === "line") {
      (s as ISeriesApi<"Baseline">).setData(
        filteredPoints.map((p) => ({
          time: p.time as UTCTimestamp,
          value: p.value,
        })),
      );
    } else {
      const bucketSecs = 5;
      const buckets = new Map<
        number,
        { time: UTCTimestamp; open: number; high: number; low: number; close: number }
      >();
      for (const p of filteredPoints) {
        const b = (Math.floor(p.time / bucketSecs) * bucketSecs) as UTCTimestamp;
        const existing = buckets.get(b);
        if (!existing) {
          buckets.set(b, {
            time: b,
            open: p.value,
            high: p.value,
            low: p.value,
            close: p.value,
          });
        } else {
          existing.high = Math.max(existing.high, p.value);
          existing.low = Math.min(existing.low, p.value);
          existing.close = p.value;
        }
      }
      (s as ISeriesApi<"Candlestick">).setData(Array.from(buckets.values()));
    }
    if (needsFitRef.current) {
      chartRef.current?.timeScale().fitContent();
      needsFitRef.current = false;
    }
  }, [filteredPoints, style]);

  return (
    <div className="space-y-3">
      <div ref={containerRef} className="w-full h-[240px] sm:h-[300px]" />

      {/* Chart Footer Controls matching updown.fast */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-2.5 border-t border-[var(--ph-border)] text-xs">
        <div className="flex items-center gap-2">{footerLeft}</div>

        <div className="flex items-center gap-2.5 ml-auto">
          <div className="flex items-center gap-1 rounded-lg bg-[var(--ph-raised)] p-0.5 border border-[var(--ph-border)]">
            <button
              type="button"
              onClick={() => {
                setStyle("line");
                needsFitRef.current = true;
              }}
              className={`p-1.5 rounded-md transition ${
                style === "line"
                  ? "bg-[var(--ph-active)] text-[var(--ph-text)]"
                  : "text-[var(--ph-dim)] hover:text-[var(--ph-text)]"
              }`}
              title="Line chart"
              aria-label="Line chart"
            >
              <Activity className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setStyle("candles");
                needsFitRef.current = true;
              }}
              className={`p-1.5 rounded-md transition ${
                style === "candles"
                  ? "bg-[var(--ph-active)] text-[var(--ph-text)]"
                  : "text-[var(--ph-dim)] hover:text-[var(--ph-text)]"
              }`}
              title="Candlestick chart"
              aria-label="Candlestick chart"
            >
              <CandlestickChart className="h-3.5 w-3.5" />
            </button>
          </div>

          <span className="h-4 w-px bg-[var(--ph-border)]" />

          <div className="flex items-center gap-1 text-[11px] font-semibold">
            {(["LIVE", "5M", "15M", "MKT"] as ChartView[]).map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => {
                  setView(v);
                  needsFitRef.current = true;
                }}
                className={`px-2 py-1 border-b-2 transition flex items-center gap-1 ${
                  view === v
                    ? "border-[var(--ph-text)] text-[var(--ph-text)]"
                    : "border-transparent text-[var(--ph-dim)] hover:text-[var(--ph-text)]"
                }`}
              >
                {v === "LIVE" && (
                  <span className="h-1.5 w-1.5 rounded-full bg-[var(--ph-down)] animate-pulse" />
                )}
                {v === "LIVE" ? "LIVE" : v.toLowerCase()}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
