"use client";

import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import {
  curveHalfWidthFraction,
  defaultCurveSigma,
  quoteCurveTrade,
} from "@d5markets/shared";
import { SiteLink as Link } from "@/components/SiteLink";

const SERIES_TICKER = "btc-5m";
const CADENCE_SECS = 300;
const PREVIEW_STAKE = 10;
const WIDTH = 420;
const HEIGHT = 168;
const PAD = { l: 10, r: 10, t: 12, b: 18 };

type DragKind = "peak" | "left" | "right" | "mean" | null;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function formatPx(value: number, decimals = 2): string {
  return value.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function gaussianPdf(price: number, mean: number, sigma: number): number {
  const safe = Math.max(sigma, 1e-9);
  const z = (price - mean) / safe;
  return Math.exp(-0.5 * z * z) / (safe * Math.sqrt(2 * Math.PI));
}

export function HeroGaussianPreview({
  openPrice,
  livePrice,
  upAskCents,
  downAskCents,
  tradeHref,
}: {
  openPrice: number;
  livePrice: number;
  upAskCents: number;
  downAskCents: number;
  tradeHref: string;
}) {
  const safeOpen = openPrice > 0 ? openPrice : 96_420.5;
  const halfWidth = safeOpen * curveHalfWidthFraction(SERIES_TICKER, CADENCE_SECS);
  const xMin = safeOpen - halfWidth;
  const xMax = safeOpen + halfWidth;
  const minSigma = Math.max(safeOpen * 0.0004, halfWidth * 0.08);
  const maxSigma = halfWidth * 0.95;

  const [mean, setMean] = useState(safeOpen);
  const [sigma, setSigma] = useState(() => defaultCurveSigma(safeOpen, SERIES_TICKER, CADENCE_SECS));
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragRef = useRef<DragKind>(null);
  const frameRef = useRef<number | null>(null);
  const pendingRef = useRef<{ mean?: number; sigma?: number }>({});
  const seededOpenRef = useRef(safeOpen);

  useEffect(() => {
    if (Math.abs(safeOpen - seededOpenRef.current) / Math.max(seededOpenRef.current, 1) < 0.002) {
      return;
    }
    seededOpenRef.current = safeOpen;
    setMean(safeOpen);
    setSigma(defaultCurveSigma(safeOpen, SERIES_TICKER, CADENCE_SECS));
  }, [safeOpen]);

  const quote = useMemo(
    () =>
      quoteCurveTrade({
        seriesTicker: SERIES_TICKER,
        cadenceSecs: CADENCE_SECS,
        openPrice: safeOpen,
        mean,
        sigma,
        stakeDollars: PREVIEW_STAKE,
      }),
    [mean, safeOpen, sigma],
  );

  const plotW = WIDTH - PAD.l - PAD.r;
  const plotH = HEIGHT - PAD.t - PAD.b;
  const peak = gaussianPdf(mean, mean, sigma);
  const maxY = Math.max(peak, 1e-12) * 1.16;
  const drawMin = Math.min(xMin, mean - sigma * 3.4);
  const drawMax = Math.max(xMax, mean + sigma * 3.4);
  const xOf = (price: number) => PAD.l + ((price - drawMin) / Math.max(drawMax - drawMin, 1e-9)) * plotW;
  const yOf = (weight: number) => PAD.t + plotH - (weight / maxY) * plotH;
  const priceOf = (x: number) => drawMin + ((x - PAD.l) / plotW) * (drawMax - drawMin);

  const curvePoints: string[] = [];
  for (let i = 0; i <= 80; i++) {
    const price = drawMin + ((drawMax - drawMin) * i) / 80;
    curvePoints.push(`${i === 0 ? "M" : "L"}${xOf(price).toFixed(2)},${yOf(gaussianPdf(price, mean, sigma)).toFixed(2)}`);
  }
  const curvePath = curvePoints.join(" ");

  const areaPath = `${curvePath} L${xOf(drawMax).toFixed(2)},${(PAD.t + plotH).toFixed(2)} L${xOf(drawMin).toFixed(2)},${(PAD.t + plotH).toFixed(2)} Z`;
  const rangeLow = Number(quote.breakeven_low);
  const rangeHigh = Number(quote.breakeven_high);

  const applyPending = () => {
    frameRef.current = null;
    const pending = pendingRef.current;
    if (pending.mean !== undefined) setMean(pending.mean);
    if (pending.sigma !== undefined) setSigma(pending.sigma);
    pendingRef.current = {};
  };

  const schedule = (patch: { mean?: number; sigma?: number }) => {
    pendingRef.current = { ...pendingRef.current, ...patch };
    if (frameRef.current === null) {
      frameRef.current = requestAnimationFrame(applyPending);
    }
  };

  const pointerPrice = (event: PointerEvent<SVGElement>) => {
    const svg = svgRef.current;
    if (!svg) return mean;
    const rect = svg.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * WIDTH;
    return clamp(priceOf(x), xMin, xMax);
  };

  const onPointerDown = (event: PointerEvent<SVGElement>, kind: DragKind) => {
    svgRef.current?.setPointerCapture(event.pointerId);
    dragRef.current = kind;
    const price = pointerPrice(event);
    if (kind === "peak" || kind === "mean") schedule({ mean: clamp(price, xMin, xMax) });
    if (kind === "left" || kind === "right") {
      schedule({ sigma: clamp(Math.abs(price - mean), minSigma, maxSigma) });
    }
  };

  const onPointerMove = (event: PointerEvent<SVGElement>) => {
    const kind = dragRef.current;
    if (!kind) return;
    const price = pointerPrice(event);
    if (kind === "peak" || kind === "mean") schedule({ mean: clamp(price, xMin, xMax) });
    if (kind === "left" || kind === "right") {
      schedule({ sigma: clamp(Math.abs(price - mean), minSigma, maxSigma) });
    }
  };

  const onPointerUp = () => {
    dragRef.current = null;
  };

  return (
    <div
      className="rounded-2xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] p-4 sm:p-5 space-y-3.5"
      style={{ boxShadow: "var(--ph-shadow-card)" }}
    >
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--ph-dim)]">
            Gaussian preview
          </div>
          <div className="text-sm font-semibold tracking-tight mt-0.5">BTC · 5-minute window</div>
        </div>
        <div className="text-right tabular-nums">
          <div className="text-[10px] uppercase tracking-wider text-[var(--ph-dim)]">Live spot</div>
          <div className="text-sm font-semibold">${formatPx(livePrice > 0 ? livePrice : safeOpen)}</div>
        </div>
      </div>

      <svg
        ref={svgRef}
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="w-full h-[148px] sm:h-[168px] touch-none select-none rounded-xl bg-[var(--ph-raised)] cursor-ew-resize"
        role="img"
        aria-label="Interactive Gaussian bell curve. Drag the peak to move the center price, or drag the side handles to change spread."
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onPointerDown={(event) => onPointerDown(event, "mean")}
      >
        <defs>
          <linearGradient id="heroGaussFill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="var(--ph-accent)" stopOpacity="0.34" />
            <stop offset="100%" stopColor="var(--ph-accent)" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <line
          x1={xOf(safeOpen)}
          x2={xOf(safeOpen)}
          y1={PAD.t}
          y2={PAD.t + plotH}
          stroke="var(--ph-boost)"
          strokeDasharray="3 4"
          strokeOpacity="0.85"
        />
        {livePrice > 0 && (
          <line
            x1={xOf(clamp(livePrice, xMin, xMax))}
            x2={xOf(clamp(livePrice, xMin, xMax))}
            y1={PAD.t}
            y2={PAD.t + plotH}
            stroke="var(--ph-up)"
            strokeWidth="1.25"
            strokeOpacity="0.9"
          />
        )}
        <path d={areaPath} fill="url(#heroGaussFill)" />
        <path d={curvePath} fill="none" stroke="var(--ph-accent)" strokeWidth="2.4" />
        <circle
          cx={xOf(mean)}
          cy={yOf(peak)}
          r="8"
          fill="var(--ph-accent)"
          stroke="var(--ph-bg)"
          strokeWidth="2"
          className="cursor-grab"
          onPointerDown={(event) => {
            event.stopPropagation();
            onPointerDown(event, "peak");
          }}
        />
        <circle
          cx={xOf(clamp(mean - sigma, xMin, xMax))}
          cy={yOf(gaussianPdf(mean - sigma, mean, sigma))}
          r="7"
          fill="var(--ph-surface)"
          stroke="var(--ph-accent)"
          strokeWidth="2"
          className="cursor-ew-resize"
          onPointerDown={(event) => {
            event.stopPropagation();
            onPointerDown(event, "left");
          }}
        />
        <circle
          cx={xOf(clamp(mean + sigma, xMin, xMax))}
          cy={yOf(gaussianPdf(mean + sigma, mean, sigma))}
          r="7"
          fill="var(--ph-surface)"
          stroke="var(--ph-accent)"
          strokeWidth="2"
          className="cursor-ew-resize"
          onPointerDown={(event) => {
            event.stopPropagation();
            onPointerDown(event, "right");
          }}
        />
      </svg>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <label className="block text-[11px] text-[var(--ph-dim)]">
          Center price
          <input
            type="range"
            min={xMin}
            max={xMax}
            step={Math.max(safeOpen * 0.00004, 0.5)}
            value={clamp(mean, xMin, xMax)}
            onChange={(event) => setMean(clamp(Number(event.target.value), xMin, xMax))}
            className="hero-range mt-1 w-full"
            aria-label="Gaussian center price"
          />
        </label>
        <label className="block text-[11px] text-[var(--ph-dim)]">
          Spread
          <input
            type="range"
            min={minSigma}
            max={maxSigma}
            step={Math.max(safeOpen * 0.00003, 0.25)}
            value={clamp(sigma, minSigma, maxSigma)}
            onChange={(event) => setSigma(clamp(Number(event.target.value), minSigma, maxSigma))}
            className="hero-range mt-1 w-full"
            aria-label="Gaussian spread"
          />
        </label>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
        <div className="rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border)] px-2.5 py-2">
          <div className="text-[var(--ph-dim)]">Target</div>
          <div className="font-semibold tabular-nums mt-0.5">${formatPx(mean)}</div>
        </div>
        <div className="rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border)] px-2.5 py-2">
          <div className="text-[var(--ph-dim)]">Range</div>
          <div className="font-semibold tabular-nums mt-0.5 leading-tight">
            ${formatPx(rangeLow, 0)}–${formatPx(rangeHigh, 0)}
          </div>
        </div>
        <div className="rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border)] px-2.5 py-2">
          <div className="text-[var(--ph-dim)]">Implied payout</div>
          <div className="font-semibold tabular-nums mt-0.5">
            ${quote.max_payout} · {quote.multiplier}×
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <Link
          href={tradeHref}
          className="py-2.5 px-3 rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border-panel)] hover:border-[var(--ph-border-button)] text-center transition"
        >
          <div className="text-xs font-bold text-[var(--ph-profit)]">▲ Up · {upAskCents}¢</div>
          <div className="text-[10px] text-[var(--ph-dim)] mt-0.5">Directional 5-minute call</div>
        </Link>
        <Link
          href={tradeHref}
          className="py-2.5 px-3 rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border-panel)] hover:border-[var(--ph-border-button)] text-center transition"
        >
          <div className="text-xs font-bold text-[var(--ph-loss)]">▼ Down · {downAskCents}¢</div>
          <div className="text-[10px] text-[var(--ph-dim)] mt-0.5">Directional 5-minute call</div>
        </Link>
      </div>
    </div>
  );
}
