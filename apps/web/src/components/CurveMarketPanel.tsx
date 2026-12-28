"use client";

import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { CurveMarketSnapshot, MarketWindow, SeriesConfig } from "@d5markets/shared";
import {
  curveHalfWidthFraction,
  defaultCurveSigma,
  quoteCurveTrade,
} from "@d5markets/shared";
import { d5Api } from "@/lib/api";
import { useD5Store } from "@/lib/store";
import {
  isSettlementAuthorizationError,
  isTradingAuthorizationReady,
  runTradeWithTradingAuthorization,
} from "@/lib/trading-authorization";

interface CurveMarketPanelProps {
  market: MarketWindow;
  series: SeriesConfig;
  livePrice: number;
  oracleExplorerUrl?: string;
}

type DragKind = "peak" | "left" | "right" | "scrub" | null;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function formatPx(value: number, decimals: number): string {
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

export function CurveMarketPanel({
  market,
  series,
  livePrice,
  oracleExplorerUrl,
}: CurveMarketPanelProps) {
  const token = useD5Store((s) => s.token);
  const user = useD5Store((s) => s.user);
  const hasSmartAccount =
    user?.account_kind === "smart-account" || Boolean(user?.stellar_address.startsWith("C"));
  const setLoginModalOpen = useD5Store((s) => s.setLoginModalOpen);
  const pushToast = useD5Store((s) => s.pushToast);
  const queryClient = useQueryClient();

  const openPrice = Number(market.price_to_beat ?? market.current_price ?? livePrice);
  const [mean, setMean] = useState(openPrice);
  const [sigma, setSigma] = useState(() => defaultCurveSigma(openPrice, series.series_ticker, series.cadence_secs));
  const [stake, setStake] = useState(10);
  const [scrubPrice, setScrubPrice] = useState<number | null>(null);
  const [placing, setPlacing] = useState(false);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragRef = useRef<DragKind>(null);
  const frameRef = useRef<number | null>(null);
  const pendingRef = useRef<{ mean?: number; sigma?: number; scrub?: number | null }>({});

  useEffect(() => {
    setMean(openPrice);
    setSigma(defaultCurveSigma(openPrice, series.series_ticker, series.cadence_secs));
  }, [market.ticker, openPrice, series.cadence_secs, series.series_ticker]);

  const { data: vaultInfo } = useQuery({
    queryKey: ["vault", user?.user_id],
    queryFn: () => d5Api.getVault(token!),
    enabled: Boolean(token && hasSmartAccount),
    staleTime: 5_000,
  });

  const { data: curveData } = useQuery({
    queryKey: ["curve-market", market.ticker],
    queryFn: () => d5Api.getCurveMarket(market.ticker),
    refetchInterval: 4_000,
  });
  const snapshot: CurveMarketSnapshot | undefined = curveData?.market;

  const localQuote = useMemo(
    () =>
      quoteCurveTrade({
        seriesTicker: series.series_ticker,
        cadenceSecs: series.cadence_secs,
        openPrice,
        mean,
        sigma,
        stakeDollars: stake,
      }),
    [mean, openPrice, series.cadence_secs, series.series_ticker, sigma, stake],
  );

  const { data: remoteQuote } = useQuery({
    queryKey: ["curve-quote", market.ticker, mean, sigma, stake],
    queryFn: () =>
      d5Api.quoteCurveMarket(market.ticker, {
        mean,
        sigma,
        stake,
      }),
    enabled: openPrice > 0,
    placeholderData: (prev) => prev,
  });

  const quote = remoteQuote?.quote ?? {
    ...localQuote,
    market_ticker: market.ticker,
    series_ticker: series.series_ticker,
  };

  const buckets = snapshot?.buckets ?? localQuote.buckets;
  const xMin = buckets[1]?.low ?? openPrice * 0.99;
  const xMax = buckets[buckets.length - 2]?.high ?? openPrice * 1.01;
  const halfWidth = openPrice * curveHalfWidthFraction(series.series_ticker, series.cadence_secs);
  const minSigma = Math.max(openPrice * 0.0004, halfWidth * 0.08);
  const maxSigma = halfWidth * 0.95;
  const consensusSigma = Math.max(halfWidth * 0.42, openPrice * 0.0006);
  const width = 720;
  const height = 320;
  const pad = { l: 28, r: 18, t: 18, b: 36 };
  const plotW = width - pad.l - pad.r;
  const plotH = height - pad.t - pad.b;
  const peakUser = gaussianPdf(mean, mean, sigma);
  const peakConsensus = gaussianPdf(openPrice, openPrice, consensusSigma);
  const maxY = Math.max(peakUser, peakConsensus, 1e-12) * 1.18;

  const xOf = (price: number) => pad.l + ((price - xMin) / Math.max(xMax - xMin, 1e-9)) * plotW;
  const yOf = (weight: number) => pad.t + plotH - (weight / maxY) * plotH;
  const priceOf = (x: number) => xMin + ((x - pad.l) / plotW) * (xMax - xMin);

  const sampleCurve = (curveMean: number, curveSigma: number) => {
    const points: string[] = [];
    for (let i = 0; i <= 80; i++) {
      const price = xMin + ((xMax - xMin) * i) / 80;
      const x = xOf(price);
      const y = yOf(gaussianPdf(price, curveMean, curveSigma));
      points.push(`${i === 0 ? "M" : "L"}${x.toFixed(2)},${y.toFixed(2)}`);
    }
    return points.join(" ");
  };

  const userPath = sampleCurve(mean, sigma);
  const consensusPath = sampleCurve(openPrice, consensusSigma);
  const areaPath = `${userPath} L${xOf(xMax).toFixed(2)},${(pad.t + plotH).toFixed(2)} L${xOf(xMin).toFixed(2)},${(pad.t + plotH).toFixed(2)} Z`;

  const applyPending = () => {
    frameRef.current = null;
    const pending = pendingRef.current;
    if (pending.mean !== undefined) setMean(pending.mean);
    if (pending.sigma !== undefined) setSigma(pending.sigma);
    if (pending.scrub !== undefined) setScrubPrice(pending.scrub);
    pendingRef.current = {};
  };

  const schedule = (patch: { mean?: number; sigma?: number; scrub?: number | null }) => {
    pendingRef.current = { ...pendingRef.current, ...patch };
    if (frameRef.current === null) {
      frameRef.current = requestAnimationFrame(applyPending);
    }
  };

  const pointerPrice = (event: PointerEvent<SVGElement>) => {
    const svg = svgRef.current;
    if (!svg) return openPrice;
    const rect = svg.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * width;
    return clamp(priceOf(x), xMin, xMax);
  };

  const onPointerDown = (event: PointerEvent<SVGElement>, kind: DragKind) => {
    svgRef.current?.setPointerCapture(event.pointerId);
    dragRef.current = kind;
    const price = pointerPrice(event);
    if (kind === "peak") schedule({ mean: clamp(price, xMin, xMax) });
    if (kind === "left" || kind === "right") schedule({ sigma: clamp(Math.abs(price - mean), minSigma, maxSigma) });
    if (kind === "scrub") schedule({ scrub: price });
  };

  const onPointerMove = (event: PointerEvent<SVGElement>) => {
    const price = pointerPrice(event);
    const kind = dragRef.current;
    if (kind === "peak") schedule({ mean: clamp(price, xMin, xMax) });
    else if (kind === "left" || kind === "right") {
      schedule({ sigma: clamp(Math.abs(price - mean), minSigma, maxSigma) });
    } else {
      schedule({ scrub: price });
    }
  };

  const onPointerUp = () => {
    dragRef.current = null;
  };

  const hoverPrice = scrubPrice ?? mean;
  const hoverBucket = buckets.reduce((best, bucket) => {
    const dist = Math.abs(bucket.mid - hoverPrice);
    return dist < best.dist ? { dist, index: bucket.index } : best;
  }, { dist: Number.POSITIVE_INFINITY, index: 0 });
  const hoverPayout = quote.payouts[hoverBucket.index] ?? 0;
  const hoverPnl = hoverPayout - stake;

  const tradable = market.status === "open" && Date.now() < market.close_ts_ms;

  const placeTrade = async () => {
    if (!token) {
      setLoginModalOpen(true);
      return;
    }
    setPlacing(true);
    try {
      const place = () =>
        d5Api.placeCurveTrade(token, market.ticker, {
          mean,
          sigma,
          stake,
          client_order_id: `curve-${market.ticker}-${Date.now()}`.slice(0, 64),
        });
      const result = hasSmartAccount
        ? await runTradeWithTradingAuthorization({
            trade: place,
            onPrompt: (message) =>
              pushToast({
                title: message,
                tone: "info",
              }),
            isReady: () =>
              Boolean(vaultInfo && isTradingAuthorizationReady(vaultInfo)),
            ensureReady: async () => {
              const { ensurePasskeyTradingAuthorization } = await import(
                "@/lib/trading-authorization-client"
              );
              await ensurePasskeyTradingAuthorization(token);
              await queryClient.invalidateQueries({ queryKey: ["vault", user?.user_id] });
            },
          })
        : await place();
      pushToast({
        title: "Curve trade placed",
        detail: `${series.symbol} μ $${formatPx(mean, series.price_decimals)} · ${result.position.multiplier}x`,
        tone: "up",
      });
      await queryClient.invalidateQueries({ queryKey: ["curve-market", market.ticker] });
      await queryClient.invalidateQueries({ queryKey: ["curve-positions"] });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Curve trade failed.";
      pushToast({
        title: isSettlementAuthorizationError(err) || message.includes("Instant trading was not enabled")
          ? "Instant trading was not enabled"
          : "Curve trade rejected",
        detail: message,
        tone: "down",
      });
    } finally {
      setPlacing(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start pb-8 lg:pb-0 min-w-0">
      <div className="lg:col-span-8 space-y-3.5">
        <div className="rounded-2xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] p-4 sm:p-5 space-y-3">
          <div>
            <h2 className="text-xl sm:text-2xl font-bold tracking-tight">Trade the whole curve</h2>
            <p className="mt-1 text-sm text-[var(--ph-muted)]">
              Drag a simple curve to predict where a price number will land, and how confident you are, all in one trade.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <span className="rounded-full border border-[var(--ph-profit)]/35 bg-[var(--ph-up)]/12 px-2 py-0.5 font-semibold text-[var(--ph-profit)]">
              OracleGuard · Reflector + Pyth deviation guard
            </span>
            <a
              className="text-[var(--ph-accent)] hover:underline"
              href={oracleExplorerUrl ?? snapshot?.oracle_guard.explorer_url ?? "https://stellar.expert/explorer/testnet"}
              target="_blank"
              rel="noreferrer"
            >
              Stellar Expert
            </a>
          </div>
          <svg
            ref={svgRef}
            viewBox={`0 0 ${width} ${height}`}
            className="w-full h-[280px] sm:h-[340px] touch-none select-none rounded-xl bg-[var(--ph-raised)]"
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerLeave={() => {
              if (!dragRef.current) setScrubPrice(null);
            }}
            onPointerDown={(event) => onPointerDown(event, "scrub")}
          >
            <defs>
              <linearGradient id="curveFill" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor="#5b9dff" stopOpacity="0.38" />
                <stop offset="100%" stopColor="#5b9dff" stopOpacity="0.02" />
              </linearGradient>
            </defs>
            {[0.25, 0.5, 0.75].map((frac) => (
              <line
                key={frac}
                x1={pad.l}
                x2={width - pad.r}
                y1={pad.t + plotH * frac}
                y2={pad.t + plotH * frac}
                stroke="rgba(255,255,255,0.06)"
              />
            ))}
            <path d={consensusPath} fill="none" stroke="#64748b" strokeWidth="2.4" strokeDasharray="6 5" />
            <path d={areaPath} fill="url(#curveFill)" />
            <path d={userPath} fill="none" stroke="#2563eb" strokeWidth="2.8" />
            <line
              x1={xOf(openPrice)}
              x2={xOf(openPrice)}
              y1={pad.t}
              y2={pad.t + plotH}
              stroke="#f5b942"
              strokeDasharray="4 4"
            />
            <line
              x1={xOf(livePrice)}
              x2={xOf(livePrice)}
              y1={pad.t}
              y2={pad.t + plotH}
              stroke="#2bd57f"
              strokeWidth="1.5"
            />
            {scrubPrice !== null && (
              <line
                x1={xOf(scrubPrice)}
                x2={xOf(scrubPrice)}
                y1={pad.t}
                y2={pad.t + plotH}
                stroke="rgba(255,255,255,0.35)"
              />
            )}
            <circle
              cx={xOf(mean)}
              cy={yOf(peakUser)}
              r="14"
              fill="#2563eb"
              stroke="#fff"
              strokeWidth="2"
              onPointerDown={(event) => {
                event.stopPropagation();
                onPointerDown(event, "peak");
              }}
            />
            <circle
              cx={xOf(clamp(mean - sigma, xMin, xMax))}
              cy={yOf(gaussianPdf(mean - sigma, mean, sigma))}
              r="13"
              fill="#ffffff"
              stroke="#2563eb"
              strokeWidth="2.4"
              onPointerDown={(event) => {
                event.stopPropagation();
                onPointerDown(event, "left");
              }}
            />
            <circle
              cx={xOf(clamp(mean + sigma, xMin, xMax))}
              cy={yOf(gaussianPdf(mean + sigma, mean, sigma))}
              r="13"
              fill="#ffffff"
              stroke="#2563eb"
              strokeWidth="2.4"
              onPointerDown={(event) => {
                event.stopPropagation();
                onPointerDown(event, "right");
              }}
            />
            <text x={xOf(openPrice) + 6} y={pad.t + 12} fill="#b45309" fontSize="12">
              OracleGuard open
            </text>
            <text x={xOf(livePrice) + 6} y={pad.t + 28} fill="#047857" fontSize="12">
              Live {series.symbol}
            </text>
            <text x={pad.l} y={height - 12} fill="#7d8698" fontSize="10">
              ${formatPx(xMin, series.price_decimals)}
            </text>
            <text x={width - pad.r - 70} y={height - 12} fill="#7d8698" fontSize="10">
              ${formatPx(xMax, series.price_decimals)}
            </text>
          </svg>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--ph-dim)]">
            <span>Subtle line = market consensus · Bright curve = your prediction</span>
            <span>
              If close lands at ${formatPx(hoverPrice, series.price_decimals)} → payout ${hoverPayout.toFixed(2)} · PnL{" "}
              <span className={hoverPnl >= 0 ? "text-[var(--ph-profit)]" : "text-[var(--ph-loss)]"}>
                {hoverPnl >= 0 ? "+" : ""}
                {hoverPnl.toFixed(2)}
              </span>
            </span>
          </div>
          <label className="block text-xs text-[var(--ph-dim)]">
            Confidence / width
            <input
              type="range"
              min={minSigma}
              max={maxSigma}
              step={Math.max(openPrice * 0.00005, 0.0001)}
              value={clamp(sigma, minSigma, maxSigma)}
              onChange={(event) => setSigma(clamp(Number(event.target.value), minSigma, maxSigma))}
              className="mt-1 w-full"
            />
          </label>
        </div>
      </div>

      <div className="lg:col-span-4">
        <div className="rounded-2xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] p-4 space-y-3">
          <div className="text-sm font-bold">Instant Trade Card</div>
          <label className="block text-xs text-[var(--ph-dim)]">
            Stake (USDC)
            <input
              type="number"
              min={1}
              max={100}
              step={1}
              value={stake}
              onChange={(event) => setStake(clamp(Number(event.target.value) || 1, 1, 100))}
              className="mt-1 w-full rounded-lg bg-[var(--ph-raised)] border border-[var(--ph-border-input)] px-3 py-2 text-sm text-[var(--ph-text)]"
            />
          </label>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div className="rounded-xl bg-[var(--ph-raised)] p-2.5">
              <div className="text-[var(--ph-dim)]">Target Price</div>
              <div className="font-semibold tabular-nums">${formatPx(mean, series.price_decimals)}</div>
            </div>
            <div className="rounded-xl bg-[var(--ph-raised)] p-2.5">
              <div className="text-[var(--ph-dim)]">Confidence Band</div>
              <div className="font-semibold tabular-nums">±{quote.confidence_band_pct}%</div>
            </div>
            <div className="rounded-xl bg-[var(--ph-raised)] p-2.5 col-span-2">
              <div className="text-[var(--ph-dim)]">Breakeven Range</div>
              <div className="font-semibold tabular-nums">
                ${formatPx(Number(quote.breakeven_low), series.price_decimals)} – $
                {formatPx(Number(quote.breakeven_high), series.price_decimals)}
              </div>
            </div>
            <div className="rounded-xl bg-[var(--ph-raised)] p-2.5">
              <div className="text-[var(--ph-dim)]">Max Payout</div>
              <div className="font-semibold tabular-nums">${quote.max_payout}</div>
            </div>
            <div className="rounded-xl bg-[var(--ph-raised)] p-2.5">
              <div className="text-[var(--ph-dim)]">Multiplier</div>
              <div className="font-semibold tabular-nums">{quote.multiplier}x</div>
            </div>
          </div>
          <div className="rounded-xl border border-[var(--ph-profit)]/30 bg-[var(--ph-up)]/10 p-2.5 text-[11px] text-[var(--ph-profit)]">
            Live OracleGuard settlement · Reflector + Pyth deviation guard
            {snapshot?.oracle_guard.explorer_url && (
              <>
                {" · "}
                <a className="underline" href={snapshot.oracle_guard.explorer_url} target="_blank" rel="noreferrer">
                  Stellar Expert
                </a>
              </>
            )}
          </div>
          <button
            type="button"
            disabled={!tradable || placing}
            onClick={() => void placeTrade()}
            className="w-full py-2.5 rounded-xl bg-[var(--ph-primary)] text-[var(--ph-on-primary)] text-sm font-bold disabled:opacity-40"
          >
            {placing ? "Placing…" : token ? "Place Curve Trade" : "Sign in to Place Curve Trade"}
          </button>
          <p className="text-[11px] text-[var(--ph-dim)]">
            Preview works before sign-in. Max loss equals the stake. Settlement uses the same OracleGuard close as Binary
            Up/Down.
            {user ? ` Signed in as ${user.username}.` : ""}
          </p>
        </div>
      </div>
    </div>
  );
}
