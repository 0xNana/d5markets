"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  Fingerprint,
  Layers,
  Lock,
  Moon,
  ShieldCheck,
  Sparkles,
  Sun,
  Terminal,
  Trophy,
} from "lucide-react";
import type { CadenceSeconds, MarketWindow } from "@d5markets/shared";
import { useD5Store } from "@/lib/store";

const CONTRACTS = [
  {
    name: "D5Vault",
    role: "USDC SAC Escrow & Maker Rebates",
    id:
      process.env.NEXT_PUBLIC_D5_VAULT_CONTRACT_ID ||
      "CCSPWYSW4WNKRWNU3KEKXWEORQ4TGLC6IF65PULDA7E4JCOSZAVMN7I6",
  },
  {
    name: "OracleGuard",
    role: "Reflector SEP-40 60s TWAP / Median",
    id:
      process.env.NEXT_PUBLIC_D5_ORACLE_GUARD_CONTRACT_ID ||
      "CBVI4CSQNFP3ARJ6V6RJ7KEIIKJTIMDVYPQHUQ34R5GSKHNI7NAL6KPJ",
  },
  {
    name: "MarketSettlement",
    role: "Binary Pairs, Boost & Batch Payouts",
    id:
      process.env.NEXT_PUBLIC_D5_MARKET_SETTLEMENT_CONTRACT_ID ||
      "CAVK3Q3IZOIONZCL3VHXP75XBKNW6O6NIKEUP3ICIKFBHKOPZCO3HVGW",
  },
];

const TAPE_SYMBOLS = ["BTC", "ETH", "SOL", "XLM", "AAPL", "NVDA", "OPENAI"];

const BASE_SPOT: Record<string, number> = {
  BTC: 96420.5,
  ETH: 3420.75,
  SOL: 214.3,
  XLM: 0.4285,
  AAPL: 248.62,
  NVDA: 138.45,
  TSLA: 382.15,
  OPENAI: 1687.4,
};

const PREVIEW_SERIES_DEFS: Array<{
  series_ticker: string;
  symbol: string;
  category: "crypto" | "stocks" | "pre-ipo";
  cadence_secs: CadenceSeconds;
  decimals: number;
}> = [
  { series_ticker: "btc-5m", symbol: "BTC", category: "crypto", cadence_secs: 300, decimals: 2 },
  { series_ticker: "eth-5m", symbol: "ETH", category: "crypto", cadence_secs: 300, decimals: 2 },
  { series_ticker: "sol-5m", symbol: "SOL", category: "crypto", cadence_secs: 300, decimals: 2 },
  { series_ticker: "xlm-5m", symbol: "XLM", category: "crypto", cadence_secs: 300, decimals: 4 },
  { series_ticker: "aapl-15m", symbol: "AAPL", category: "stocks", cadence_secs: 900, decimals: 2 },
  { series_ticker: "nvda-15m", symbol: "NVDA", category: "stocks", cadence_secs: 900, decimals: 2 },
  { series_ticker: "tsla-15m", symbol: "TSLA", category: "stocks", cadence_secs: 900, decimals: 2 },
  { series_ticker: "openai-60m", symbol: "OPENAI", category: "pre-ipo", cadence_secs: 3600, decimals: 2 },
];

const FAQS = [
  {
    q: "How does d5markets prevent last-second wick manipulation?",
    a: "Every opening strike and window close settles via OracleGuard against a 60-second Reflector SEP-40 TWAP (or median for Pre-IPO assets), bounded by staleness and cross-oracle deviation thresholds so no single print can rig settlement.",
  },
  {
    q: "How is every binary contract backed for $1.00 USDC payout?",
    a: "Each complementary Up + Down pair locks $1.00 USDC inside D5Vault using Stellar's Circle USDC SAC. Winning contracts redeem automatically at $1.00 USDC on close while losing contracts expire at $0.00.",
  },
  {
    q: "How does Boost reach up to 100× without margin liquidations?",
    a: "Boost lets you stake $1–$100 for linear upside per price step above your entry strike, with max loss strictly capped at your initial stake and max payoff capped at 100×. You can cash out early before the final 60 seconds.",
  },
  {
    q: "How do autonomous AI agents pay and trade with @x402/stellar?",
    a: "Agents call /trade-api/v1/x402 endpoints, receive a standard HTTP 402 PAYMENT-REQUIRED challenge specifying network, asset, and payTo, sign an exact Stellar USDC authorization, and retry with X-PAYMENT to unlock live signals or execute orders.",
  },
];

function formatTimer(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function formatPrice(val: number, symbol: string): string {
  if (!Number.isFinite(val) || val <= 0) return "—";
  const dec = symbol === "XLM" ? 4 : 2;
  return val.toLocaleString("en-US", {
    minimumFractionDigits: dec,
    maximumFractionDigits: dec,
  });
}

function computeDynamicAskCents(
  rawUpAsk: string | null,
  rawDownAsk: string | null,
  target: number,
  curr: number,
): { upAskCents: number; downAskCents: number } {
  const upC = rawUpAsk ? Math.round(Number(rawUpAsk) * 100) : 52;
  const downC = rawDownAsk ? Math.round(Number(rawDownAsk) * 100) : 52;
  if (Math.abs(upC - 52) >= 2 || Math.abs(downC - 52) >= 2) {
    return { upAskCents: upC, downAskCents: downC };
  }
  if (target <= 0 || curr <= 0) return { upAskCents: upC, downAskCents: downC };
  const relBps = ((curr - target) / target) * 10_000;
  const skew = Math.max(-28, Math.min(28, Math.round(relBps * 1.15)));
  const u = Math.max(20, Math.min(82, 52 + skew));
  const d = Math.max(20, Math.min(82, 104 - u));
  return { upAskCents: u, downAskCents: d };
}

function MiniCurve({
  id,
  points,
  targetPrice,
  currentPrice,
  isUp,
  heightClass = "h-24",
  showFooter = false,
}: {
  id: string;
  points: number[];
  targetPrice: number;
  currentPrice: number;
  isUp: boolean;
  heightClass?: string;
  showFooter?: boolean;
}) {
  const width = 360;
  const height = 96;
  const padY = 10;

  const series = useMemo(() => {
    if (points.length >= 6) return points.slice(-36);
    const base = targetPrice > 0 ? targetPrice : 100;
    const end = currentPrice > 0 ? currentPrice : base;
    const delta = end - base;
    const synthetic: number[] = [];
    for (let i = 0; i < 20; i++) {
      const t = i / 19;
      const wave = Math.sin(i * 0.72) * (Math.abs(delta) * 0.18 + base * 0.00035);
      synthetic.push(base + delta * t + wave * (1 - t * 0.4));
    }
    synthetic[synthetic.length - 1] = end;
    return synthetic;
  }, [points, targetPrice, currentPrice]);

  const allVals = targetPrice > 0 ? [...series, targetPrice] : series;
  const minVal = Math.min(...allVals);
  const maxVal = Math.max(...allVals);
  const span = Math.max(maxVal - minVal, Math.max(1e-6, minVal * 0.0004));
  const toY = (v: number) =>
    height - padY - ((v - minVal) / span) * (height - padY * 2);

  const coords = series.map((v, i) => ({
    x: (i / Math.max(1, series.length - 1)) * (width - 8) + 4,
    y: toY(v),
  }));

  const linePath = coords
    .map((pt, i) => `${i === 0 ? "M" : "L"}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`)
    .join(" ");
  const areaPath = `${linePath} L${coords[coords.length - 1]!.x.toFixed(1)},${height} L${coords[0]!.x.toFixed(1)},${height} Z`;
  const strikeY = targetPrice > 0 ? toY(targetPrice) : height / 2;
  const lastPt = coords[coords.length - 1]!;
  const strokeColor = isUp ? "var(--ph-up)" : "var(--ph-down)";
  const safeId = `curve-${id.replace(/[^a-zA-Z0-9]/g, "")}`;

  return (
    <div className="rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border)] p-2.5 overflow-hidden">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className={`w-full ${heightClass} overflow-visible`}
        role="img"
        aria-label="Live spot trajectory"
      >
        <defs>
          <linearGradient id={safeId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={strokeColor} stopOpacity="0.18" />
            <stop offset="100%" stopColor={strokeColor} stopOpacity="0.0" />
          </linearGradient>
        </defs>

        <line
          x1={0}
          y1={strikeY}
          x2={width}
          y2={strikeY}
          stroke="var(--ph-dim)"
          strokeOpacity="0.4"
          strokeDasharray="4 4"
          strokeWidth="1"
        />
        <path d={areaPath} fill={`url(#${safeId})`} />
        <path
          d={linePath}
          fill="none"
          stroke={strokeColor}
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx={lastPt.x} cy={lastPt.y} r="3.75" fill={strokeColor} />
        <circle cx={lastPt.x} cy={lastPt.y} r="7.5" fill={strokeColor} fillOpacity="0.18" />
      </svg>
      {showFooter && (
        <div className="flex items-center justify-between text-[10px] text-[var(--ph-dim)] px-1 pt-1">
          <span>Target baseline (dashed)</span>
          <span className="tabular-nums">1 Hz Live Spot</span>
        </div>
      )}
    </div>
  );
}

export function LandingPage() {
  const markets = useD5Store((s) => s.markets);
  const livePrices = useD5Store((s) => s.livePrices);
  const priceSeriesBuffer = useD5Store((s) => s.priceSeriesBuffer);
  const wsOnline = useD5Store((s) => s.wsOnline);
  const theme = useD5Store((s) => s.theme);
  const setTheme = useD5Store((s) => s.setTheme);

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [selectedHeroSeries, setSelectedHeroSeries] = useState<string>("btc-5m");
  const [marketFilter, setMarketFilter] = useState<
    "all" | "crypto" | "stocks" | "pre-ipo"
  >("all");
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  const [fallbackSpot, setFallbackSpot] = useState<Record<string, number>>(() => ({
    ...BASE_SPOT,
  }));
  const [fallbackHistory, setFallbackHistory] = useState<Record<string, number[]>>(() => {
    const init: Record<string, number[]> = {};
    for (const [sym, base] of Object.entries(BASE_SPOT)) {
      init[sym] = Array.from({ length: 18 }, (_, i) =>
        Number((base * (1 + Math.sin(i * 0.55) * 0.0005)).toFixed(sym === "XLM" ? 4 : 2)),
      );
    }
    return init;
  });

  useEffect(() => {
    const clock = setInterval(() => setNowMs(Date.now()), 500);
    return () => clearInterval(clock);
  }, []);

  useEffect(() => {
    if (wsOnline) return;
    const ticker = setInterval(() => {
      setFallbackSpot((prev) => {
        const next: Record<string, number> = {};
        for (const [sym, cur] of Object.entries(prev)) {
          const anchor = BASE_SPOT[sym] ?? cur;
          const dec = sym === "XLM" ? 4 : 2;
          const vol = sym === "XLM" ? 0.0014 : 0.00075;
          const revert = (anchor - cur) * 0.08;
          const shock = (Math.random() - 0.495) * cur * vol;
          let updated = Number(Math.max(0.0001, cur + revert + shock).toFixed(dec));
          if (updated === cur) {
            const step = 10 ** -dec;
            updated = Number((cur + (Math.random() >= 0.5 ? step : -step)).toFixed(dec));
          }
          next[sym] = updated;
        }
        setFallbackHistory((hist) => {
          const nextHist: Record<string, number[]> = { ...hist };
          for (const [sym, val] of Object.entries(next)) {
            nextHist[sym] = [...(hist[sym] ?? []).slice(-35), val];
          }
          return nextHist;
        });
        return next;
      });
    }, 1000);
    return () => clearInterval(ticker);
  }, [wsOnline]);

  const backendOpenMarkets = markets.filter((m) => m.status === "open");

  const previewOpenMarkets: MarketWindow[] = useMemo(() => {
    return PREVIEW_SERIES_DEFS.map((def) => {
      const cadenceMs = def.cadence_secs * 1000;
      const openTsMs = Math.floor(nowMs / cadenceMs) * cadenceMs;
      const closeTsMs = openTsMs + cadenceMs;
      const base = BASE_SPOT[def.symbol] ?? 100;
      const cur = fallbackSpot[def.symbol] ?? base;
      return {
        ticker: `${def.series_ticker}-preview`,
        series_ticker: def.series_ticker,
        symbol: def.symbol,
        category: def.category,
        cadence_secs: def.cadence_secs,
        status: "open",
        open_ts_ms: openTsMs,
        close_ts_ms: closeTsMs,
        price_to_beat: base.toFixed(def.decimals),
        final_price: null,
        current_price: cur.toFixed(def.decimals),
        winner: null,
        unchanged: false,
        up_bid: "0.48",
        up_bid_size: "100.00",
        up_ask: "0.52",
        up_ask_size: "100.00",
        down_bid: "0.48",
        down_bid_size: "100.00",
        down_ask: "0.52",
        down_ask_size: "100.00",
        volume_contracts: "0.00",
        tick_size: "0.01",
      };
    });
  }, [nowMs, fallbackSpot]);

  const openMarkets =
    backendOpenMarkets.length > 0 ? backendOpenMarkets : previewOpenMarkets;

  const getSpotNum = (symbol: string, marketFallback?: string | null): number => {
    const tick = livePrices[symbol];
    if (tick?.price) return Number(tick.price);
    if (wsOnline && marketFallback) return Number(marketFallback);
    return fallbackSpot[symbol] ?? Number(marketFallback ?? BASE_SPOT[symbol] ?? 0);
  };

  const getCurvePoints = (symbol: string): number[] => {
    const live = (priceSeriesBuffer[symbol] ?? []).map((p) => p.value);
    return live.length >= 4 ? live : (fallbackHistory[symbol] ?? []);
  };

  const heroTabs = openMarkets.slice(0, 4);
  const flagship =
    openMarkets.find((m) => m.series_ticker === selectedHeroSeries) ??
    openMarkets.find((m) => m.series_ticker === "btc-5m") ??
    openMarkets[0];

  const heroSymbol = flagship?.symbol ?? "BTC";
  const heroTick = livePrices[heroSymbol];
  const targetNum = Number(flagship?.price_to_beat ?? BASE_SPOT[heroSymbol] ?? 0);
  const currNum = getSpotNum(heroSymbol, flagship?.current_price);
  const twapNum = Number(heroTick?.twap_60s ?? currNum);
  const isUp = currNum >= targetNum;
  const diffPct =
    targetNum > 0 ? ((currNum - targetNum) / targetNum) * 100 : 0;

  const { upAskCents, downAskCents } = computeDynamicAskCents(
    flagship?.up_ask ?? null,
    flagship?.down_ask ?? null,
    targetNum,
    currNum,
  );
  const totalProb = Math.max(1, upAskCents + downAskCents);
  const upPct = Math.round((upAskCents / totalProb) * 100);
  const downPct = 100 - upPct;

  const windowDurationMs = flagship ? flagship.cadence_secs * 1000 : 300_000;
  const windowRemainingMs = flagship
    ? Math.max(0, flagship.close_ts_ms - nowMs)
    : 0;
  const progressPct = flagship
    ? Math.min(
        100,
        Math.max(0, ((windowDurationMs - windowRemainingMs) / windowDurationMs) * 100),
      )
    : 45;

  const filteredMarkets = openMarkets.filter(
    (m) => marketFilter === "all" || m.category === marketFilter,
  );

  const copyContract = (id: string) => {
    navigator.clipboard.writeText(id);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  const renderThemeToggle = () => (
    <div
      className="inline-flex items-center rounded-xl p-0.5 bg-[var(--ph-surface)] border border-[var(--ph-border-panel)]"
      role="group"
      aria-label="Theme switcher"
    >
      <button
        type="button"
        onClick={() => setTheme("light")}
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold transition ${
          theme === "light"
            ? "bg-[var(--ph-primary)] text-[var(--ph-on-primary)] shadow-xs"
            : "text-[var(--ph-dim)] hover:text-[var(--ph-text)]"
        }`}
        aria-pressed={theme === "light"}
        title="Light mode"
      >
        <Sun className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">Light</span>
      </button>
      <button
        type="button"
        onClick={() => setTheme("dark")}
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold transition ${
          theme === "dark"
            ? "bg-[var(--ph-primary)] text-[var(--ph-on-primary)] shadow-xs"
            : "text-[var(--ph-dim)] hover:text-[var(--ph-text)]"
        }`}
        aria-pressed={theme === "dark"}
        title="Dark mode"
      >
        <Moon className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">Dark</span>
      </button>
    </div>
  );

  return (
    <div className="min-h-screen flex flex-col bg-[var(--ph-bg)] text-[var(--ph-text)] transition-colors duration-200">
      {/* Live Market Ticker Strip */}
      <div className="border-b border-[var(--ph-border)] bg-[var(--ph-surface)] text-[11px] py-1.5 px-4">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-4 overflow-x-auto no-scrollbar">
          <div className="flex items-center gap-2 shrink-0">
            <span
              className={`h-2 w-2 rounded-full ${
                wsOnline ? "bg-[var(--ph-up)] animate-pulse" : "bg-[var(--ph-dim)]"
              }`}
            />
            <span className="font-semibold text-[var(--ph-secondary)]">
              {wsOnline ? "Stellar Testnet Live" : "Oracle Stream Preview"}
            </span>
          </div>
          <div className="flex items-center gap-5 shrink-0 tabular-nums">
            {TAPE_SYMBOLS.map((sym) => {
              const mkt = openMarkets.find((m) => m.symbol === sym);
              const val = getSpotNum(sym, mkt?.current_price ?? mkt?.price_to_beat);
              const target = Number(mkt?.price_to_beat ?? BASE_SPOT[sym] ?? val);
              const upDir = val >= target;
              const { upAskCents: uC } = computeDynamicAskCents(
                mkt?.up_ask ?? null,
                mkt?.down_ask ?? null,
                target,
                val,
              );
              return (
                <Link
                  key={sym}
                  href={mkt ? `/trade/${mkt.series_ticker}` : "/trade"}
                  className="flex items-center gap-1.5 text-[var(--ph-muted)] hover:text-[var(--ph-text)] transition"
                >
                  <span className="font-bold text-[var(--ph-text)]">{sym}</span>
                  <span className={upDir ? "text-[var(--ph-profit)]" : "text-[var(--ph-loss)]"}>
                    ${formatPrice(val, sym)}
                  </span>
                  <span className="text-[10px] text-[var(--ph-dim)]">▲{uC}¢</span>
                </Link>
              );
            })}
          </div>
        </div>
      </div>

      {/* Institutional Sticky Header */}
      <header className="sticky top-0 z-40 border-b border-[var(--ph-border)] bg-[var(--ph-bg)]/95 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 shrink-0">
            <Link
              href="/"
              className="flex items-center gap-2 font-bold text-base tracking-tight"
            >
              <span className="h-7 w-7 rounded-lg bg-[var(--ph-primary)] text-[var(--ph-on-primary)] flex items-center justify-center text-xs font-black">
                d5
              </span>
              <span>d5markets</span>
            </Link>
            <span className="hidden sm:inline-flex items-center text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] text-[var(--ph-muted)]">
              Built on Stellar Soroban
            </span>
          </div>

          <nav className="hidden lg:flex items-center gap-6 text-xs font-medium text-[var(--ph-muted)]">
            <a href="#markets" className="hover:text-[var(--ph-text)] transition">
              Markets
            </a>
            <a href="#lifecycle" className="hover:text-[var(--ph-text)] transition">
              How It Works
            </a>
            <a href="#agents" className="hover:text-[var(--ph-text)] transition">
              x402 Agents
            </a>
            <a href="#contracts" className="hover:text-[var(--ph-text)] transition">
              Contracts
            </a>
            <Link href="/docs" className="hover:text-[var(--ph-text)] transition">
              Docs
            </Link>
            <a href="#faq" className="hover:text-[var(--ph-text)] transition">
              FAQ
            </a>
          </nav>

          <div className="flex items-center gap-2.5">
            {renderThemeToggle()}
            <Link
              href="/explore"
              className="hidden sm:inline-flex px-3.5 py-2 rounded-xl border border-[var(--ph-border-panel)] bg-[var(--ph-surface)] text-xs font-semibold hover:border-[var(--ph-border-button)] transition"
            >
              Browse
            </Link>
            <Link
              href="/trade"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[var(--ph-primary)] text-[var(--ph-on-primary)] text-xs font-bold hover:opacity-90 transition"
            >
              Launch Terminal <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {/* Clean Institutional Hero (zero background glow gradients or green boxes) */}
        <section className="border-b border-[var(--ph-border)] bg-[var(--ph-bg)]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-16 lg:py-24 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
            <div className="lg:col-span-7 space-y-6">
              <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] text-xs">
                <span className="h-2 w-2 rounded-full bg-[var(--ph-up)]" />
                <span className="font-semibold text-[var(--ph-text)]">
                  {wsOnline ? "Live on Stellar Testnet" : "Stellar Testnet Verified"}
                </span>
                <span className="text-[var(--ph-faint)]">•</span>
                <span className="text-[var(--ph-muted)]">
                  Reflector SEP-40 TWAP · @x402/stellar
                </span>
              </div>

              <h1 className="text-4xl sm:text-5xl lg:text-[3.5rem] font-bold tracking-tight leading-[1.06] text-[var(--ph-text)]">
                5-Minute Directional Markets{" "}
                <span className="text-[var(--ph-muted)]">
                  Built for Speed &amp; Certainty.
                </span>
              </h1>

              <p className="text-base sm:text-lg text-[var(--ph-secondary)] max-w-2xl leading-relaxed">
                Trade fully collateralized{" "}
                <strong className="text-[var(--ph-text)]">$1.00 USDC</strong>{" "}
                Up/Down interval contracts across crypto, US equities, and Pre-IPO
                valuations. Sign in with a{" "}
                <strong className="text-[var(--ph-text)]">Passkey Smart Account</strong>,
                amplify moves up to{" "}
                <strong className="text-[var(--ph-text)]">100× with Boost</strong>,
                or route AI agents via{" "}
                <strong className="text-[var(--ph-text)]">x402 micropayments</strong>.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Link
                  href="/trade"
                  className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-[var(--ph-primary)] text-[var(--ph-on-primary)] font-bold text-sm hover:opacity-90 transition"
                >
                  Start Trading <ArrowRight className="h-4 w-4" />
                </Link>
                <Link
                  href="/explore"
                  className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] text-sm font-semibold text-[var(--ph-text)] hover:border-[var(--ph-border-button)] transition"
                >
                  <Layers className="h-4 w-4 text-[var(--ph-muted)]" /> Explore &amp; Bundles
                </Link>
                <Link
                  href="/docs/quickstart"
                  className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] text-sm font-semibold text-[var(--ph-secondary)] hover:text-[var(--ph-text)] hover:border-[var(--ph-border-button)] transition"
                >
                  <BookOpen className="h-4 w-4 text-[var(--ph-muted)]" /> Read Docs
                </Link>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-5 pt-6 border-t border-[var(--ph-border)] max-w-2xl">
                <div>
                  <div className="text-xl font-bold tabular-nums text-[var(--ph-text)]">
                    $1.00
                  </div>
                  <div className="text-xs text-[var(--ph-dim)]">USDC pair reserve</div>
                </div>
                <div>
                  <div className="text-xl font-bold tabular-nums text-[var(--ph-text)]">
                    0% Maker
                  </div>
                  <div className="text-xs text-[var(--ph-dim)]">+ fee rebates</div>
                </div>
                <div>
                  <div className="text-xl font-bold tabular-nums text-[var(--ph-text)]">
                    100×
                  </div>
                  <div className="text-xs text-[var(--ph-dim)]">Capped Boost payoff</div>
                </div>
                <div>
                  <div className="text-xl font-bold tabular-nums text-[var(--ph-text)]">
                    {openMarkets.length}
                  </div>
                  <div className="text-xs text-[var(--ph-dim)]">Rolling windows</div>
                </div>
              </div>
            </div>

            {/* Flagship Live Terminal Preview Card */}
            <div className="lg:col-span-5">
              <div
                className="rounded-2xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] p-5 space-y-4"
                style={{ boxShadow: "var(--ph-shadow-card)" }}
              >
                {heroTabs.length > 0 && (
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--ph-border)]">
                    <div className="flex items-center gap-1 overflow-x-auto">
                      {heroTabs.map((m) => {
                        const active = flagship?.ticker === m.ticker;
                        return (
                          <button
                            key={m.ticker}
                            type="button"
                            onClick={() => setSelectedHeroSeries(m.series_ticker)}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition shrink-0 ${
                              active
                                ? "bg-[var(--ph-active)] text-[var(--ph-text)]"
                                : "text-[var(--ph-dim)] hover:text-[var(--ph-text)]"
                            }`}
                          >
                            {m.symbol} · {m.cadence_secs / 60}m
                          </button>
                        );
                      })}
                    </div>
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-mono font-semibold px-2.5 py-0.5 rounded-full bg-[var(--ph-raised)] border border-[var(--ph-border)] text-[var(--ph-text)] tabular-nums shrink-0">
                      <span className="h-1.5 w-1.5 rounded-full bg-[var(--ph-down)] animate-pulse" />
                      {flagship ? formatTimer(windowRemainingMs) : "LIVE"}
                    </span>
                  </div>
                )}

                {/* Terminal-Consistent 3-Column Metrics Row */}
                <div className="grid grid-cols-3 gap-2.5 items-start">
                  <div className="pr-2 border-r border-[var(--ph-border)]">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--ph-dim)]">
                      To beat
                    </div>
                    <div className="text-base sm:text-lg font-bold tabular-nums mt-0.5">
                      ${formatPrice(targetNum, heroSymbol)}
                    </div>
                  </div>
                  <div className="px-1">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--ph-dim)]">
                      Live Spot
                    </div>
                    <div
                      className={`text-base sm:text-lg font-bold tabular-nums mt-0.5 ${
                        isUp ? "text-[var(--ph-profit)]" : "text-[var(--ph-loss)]"
                      }`}
                    >
                      ${formatPrice(currNum, heroSymbol)}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--ph-dim)]">
                      60s TWAP
                    </div>
                    <div className="text-sm sm:text-base font-bold tabular-nums mt-0.5">
                      ${formatPrice(twapNum, heroSymbol)}
                    </div>
                  </div>
                </div>

                {/* Subtle Window Progress Bar */}
                <div className="h-1 w-full rounded-full bg-[var(--ph-raised)] overflow-hidden">
                  <div
                    className="h-full bg-[var(--ph-text)]/45 transition-all duration-500"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>

                <MiniCurve
                  id={`hero-${heroSymbol}`}
                  points={getCurvePoints(heroSymbol)}
                  targetPrice={targetNum}
                  currentPrice={currNum}
                  isUp={isUp}
                  heightClass="h-24"
                  showFooter
                />

                {/* Polymarket Probability Split */}
                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs font-semibold tabular-nums">
                    <span className="text-[var(--ph-profit)]">
                      ▲ Up {upPct}% ({diffPct >= 0 ? "+" : ""}
                      {diffPct.toFixed(3)}%)
                    </span>
                    <span className="text-[var(--ph-loss)]">Down {downPct}% ▼</span>
                  </div>
                  <div className="h-1.5 w-full rounded-full overflow-hidden bg-[var(--ph-down)]/80 flex">
                    <div
                      className="h-full bg-[var(--ph-up)] transition-all duration-300"
                      style={{ width: `${upPct}%` }}
                    />
                  </div>
                </div>

                {/* Neutral Surface Execution Buttons (consistent with Light & Dark tokens) */}
                <div className="grid grid-cols-2 gap-2.5">
                  <Link
                    href={flagship ? `/trade/${flagship.series_ticker}` : "/trade"}
                    className="py-2.5 px-3 rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border-panel)] hover:border-[var(--ph-border-button)] text-center transition"
                  >
                    <div className="text-xs font-bold text-[var(--ph-profit)]">
                      ▲ Buy Up · {upAskCents}¢
                    </div>
                    <div className="text-[10px] text-[var(--ph-dim)] mt-0.5 tabular-nums">
                      Pays {(100 / Math.max(1, upAskCents)).toFixed(2)}× if Up wins
                    </div>
                  </Link>
                  <Link
                    href={flagship ? `/trade/${flagship.series_ticker}` : "/trade"}
                    className="py-2.5 px-3 rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border-panel)] hover:border-[var(--ph-border-button)] text-center transition"
                  >
                    <div className="text-xs font-bold text-[var(--ph-loss)]">
                      ▼ Buy Down · {downAskCents}¢
                    </div>
                    <div className="text-[10px] text-[var(--ph-dim)] mt-0.5 tabular-nums">
                      Pays {(100 / Math.max(1, downAskCents)).toFixed(2)}× if Down wins
                    </div>
                  </Link>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-[var(--ph-border)] text-[11px] text-[var(--ph-dim)]">
                  <span>Unchanged close settles ▲ Up</span>
                  <Link
                    href={flagship ? `/trade/${flagship.series_ticker}` : "/trade"}
                    className="inline-flex items-center gap-1 text-[var(--ph-text)] font-semibold hover:underline"
                  >
                    Open terminal <ArrowUpRight className="h-3 w-3" />
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Verified On-Chain Settlement Contracts */}
        <section
          id="contracts"
          className="border-b border-[var(--ph-border)] bg-[var(--ph-surface)]"
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[var(--ph-dim)]">
                <Lock className="h-3.5 w-3.5 text-[var(--ph-muted)]" />
                <span>Verified Soroban Contracts · Stellar Testnet</span>
              </div>
              <span className="text-xs text-[var(--ph-muted)]">
                USDC SAC:{" "}
                <code className="font-mono text-[var(--ph-text)]">
                  CBIELTK6…MXQDAMA
                </code>
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
              {CONTRACTS.map((c) => (
                <div
                  key={c.name}
                  className="rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border-panel)] p-4 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="h-1.5 w-1.5 rounded-full bg-[var(--ph-up)]" />
                      <span className="text-xs font-bold text-[var(--ph-text)]">
                        {c.name}
                      </span>
                    </div>
                    <div className="text-[11px] text-[var(--ph-dim)] truncate mt-0.5">
                      {c.role}
                    </div>
                    <code className="text-[11px] font-mono text-[var(--ph-secondary)] block truncate mt-1.5">
                      {c.id}
                    </code>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => copyContract(c.id)}
                      className="p-1.5 rounded-lg bg-[var(--ph-surface)] border border-[var(--ph-border)] hover:border-[var(--ph-border-button)] transition"
                      title="Copy contract ID"
                    >
                      {copiedId === c.id ? (
                        <Check className="h-3.5 w-3.5 text-[var(--ph-profit)]" />
                      ) : (
                        <Copy className="h-3.5 w-3.5 text-[var(--ph-dim)]" />
                      )}
                    </button>
                    <a
                      href={`https://stellar.expert/explorer/testnet/contract/${c.id}`}
                      target="_blank"
                      rel="noreferrer"
                      className="p-1.5 rounded-lg bg-[var(--ph-surface)] border border-[var(--ph-border)] hover:border-[var(--ph-border-button)] transition"
                      title="View on Stellar Expert"
                    >
                      <ExternalLink className="h-3.5 w-3.5 text-[var(--ph-dim)]" />
                    </a>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Live Interval Markets Matrix */}
        <section id="markets" className="bg-[var(--ph-bg)]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-16 space-y-6">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h2 className="text-2xl sm:text-3xl font-bold tracking-tight">
                  Live Interval Markets
                </h2>
                <p className="text-xs sm:text-sm text-[var(--ph-muted)] mt-1">
                  Real-time 1 Hz performance curves &amp; implied probabilities across 5m, 15m, and 60m windows
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {(["all", "crypto", "stocks", "pre-ipo"] as const).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setMarketFilter(cat)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize transition ${
                      marketFilter === cat
                        ? "bg-[var(--ph-primary)] text-[var(--ph-on-primary)]"
                        : "bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] text-[var(--ph-muted)] hover:text-[var(--ph-text)]"
                    }`}
                  >
                    {cat === "pre-ipo" ? "Pre-IPO" : cat}
                  </button>
                ))}
                <Link
                  href="/explore"
                  className="ml-2 text-xs font-semibold text-[var(--ph-text)] hover:underline"
                >
                  Explore all &amp; Bundles →
                </Link>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              {filteredMarkets.slice(0, 8).map((m) => {
                const target = Number(m.price_to_beat ?? BASE_SPOT[m.symbol] ?? 0);
                const curr = getSpotNum(m.symbol, m.current_price);
                const green = curr >= target;
                const { upAskCents: uC, downAskCents: dC } = computeDynamicAskCents(
                  m.up_ask,
                  m.down_ask,
                  target,
                  curr,
                );
                const uShare = Math.round((uC / Math.max(1, uC + dC)) * 100);

                return (
                  <Link
                    key={m.ticker}
                    href={`/trade/${m.series_ticker}`}
                    className="group rounded-2xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] p-4 space-y-3 hover:border-[var(--ph-border-button)] transition"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="h-7 w-7 rounded-lg bg-[var(--ph-raised)] border border-[var(--ph-border)] text-[var(--ph-text)] flex items-center justify-center text-[10px] font-bold shrink-0">
                          {m.symbol.slice(0, 3)}
                        </span>
                        <span className="font-bold text-sm truncate">
                          {m.symbol} · {m.cadence_secs / 60}m
                        </span>
                      </div>
                      <span className="text-[11px] font-mono px-2 py-0.5 rounded-md bg-[var(--ph-raised)] border border-[var(--ph-border)] text-[var(--ph-dim)] tabular-nums shrink-0">
                        {formatTimer(m.close_ts_ms - nowMs)}
                      </span>
                    </div>

                    <div className="flex items-baseline justify-between text-xs tabular-nums">
                      <span className="text-[var(--ph-dim)]">
                        Beat ${formatPrice(target, m.symbol)}
                      </span>
                      <span
                        className={
                          green
                            ? "text-[var(--ph-profit)] font-bold"
                            : "text-[var(--ph-loss)] font-bold"
                        }
                      >
                        ${formatPrice(curr, m.symbol)}
                      </span>
                    </div>

                    <MiniCurve
                      id={`card-${m.ticker}`}
                      points={getCurvePoints(m.symbol)}
                      targetPrice={target}
                      currentPrice={curr}
                      isUp={green}
                      heightClass="h-12"
                    />

                    <div className="space-y-1.5">
                      <div className="h-1.5 w-full rounded-full overflow-hidden bg-[var(--ph-down)]/80 flex">
                        <div
                          className="h-full bg-[var(--ph-up)] transition-all duration-300"
                          style={{ width: `${uShare}%` }}
                        />
                      </div>
                      <div className="flex justify-between text-[11px] font-semibold tabular-nums">
                        <span className="text-[var(--ph-profit)]">
                          ▲ {uC}¢ ({(100 / Math.max(1, uC)).toFixed(2)}×)
                        </span>
                        <span className="text-[var(--ph-loss)]">
                          ▼ {dC}¢ ({(100 / Math.max(1, dC)).toFixed(2)}×)
                        </span>
                      </div>
                    </div>
                  </Link>
                );
              })}
            </div>
          </div>
        </section>

        {/* Institutional Window Lifecycle */}
        <section
          id="lifecycle"
          className="border-t border-[var(--ph-border)] bg-[var(--ph-surface)]"
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-16 space-y-8">
            <div className="max-w-2xl">
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight">
                Institutional Window Lifecycle
              </h2>
              <p className="text-sm text-[var(--ph-muted)] mt-1">
                Every centralized bottleneck replaced with deterministic Soroban settlement primitives.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {[
                {
                  step: "01",
                  icon: ShieldCheck,
                  title: "Lock Strike via Reflector TWAP",
                  desc: "On every 5m, 15m, or 60m grid boundary, OracleGuard snapshots the 60-second Reflector SEP-40 TWAP with staleness & deviation bounds.",
                },
                {
                  step: "02",
                  icon: Sparkles,
                  title: "Trade CLOB, 100× Boost, or Bundles",
                  desc: "Post resting 1¢–99¢ limits at 0% maker fee + rebates, toggle capped 100× Boost spreads, or sweep 20 markets in one atomic Bundle.",
                },
                {
                  step: "03",
                  icon: Lock,
                  title: "Atomic USDC Payout on Soroban",
                  desc: "When a window closes, winning contracts automatically redeem for $1.00 USDC via MarketSettlement + D5Vault and update live Elo tiers.",
                },
              ].map((item) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.step}
                    className="rounded-2xl bg-[var(--ph-raised)] border border-[var(--ph-border-panel)] p-6 space-y-3"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-mono font-bold text-[var(--ph-dim)]">
                        STEP {item.step}
                      </span>
                      <span className="h-8 w-8 rounded-lg bg-[var(--ph-surface)] border border-[var(--ph-border)] flex items-center justify-center">
                        <Icon className="h-4 w-4 text-[var(--ph-text)]" />
                      </span>
                    </div>
                    <h3 className="text-base font-bold text-[var(--ph-text)]">{item.title}</h3>
                    <p className="text-xs sm:text-sm text-[var(--ph-muted)] leading-relaxed">
                      {item.desc}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Dual-Track Ecosystem: Human Traders vs @x402/stellar AI Agents */}
        <section id="agents" className="border-t border-[var(--ph-border)] bg-[var(--ph-bg)]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-16 grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-2xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] p-6 space-y-4">
              <div className="inline-flex items-center gap-2 text-xs font-semibold text-[var(--ph-dim)] uppercase tracking-wider">
                <Fingerprint className="h-4 w-4 text-[var(--ph-text)]" /> Human Trading Terminal
              </div>
              <h3 className="text-xl font-bold">
                Passkey Smart Accounts + Social Elo Arena
              </h3>
              <p className="text-xs sm:text-sm text-[var(--ph-muted)] leading-relaxed">
                Sign in with biometric WebAuthn <code className="font-mono">secp256r1</code> passkeys,
                fund via Testnet USDC faucet, post directional Takes with 1-click copy trades,
                and earn Creator Rewards points convertible to trade credits.
              </p>
              <div className="grid grid-cols-2 gap-3 pt-2 text-xs">
                <div className="p-3.5 rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border)]">
                  <Activity className="h-4 w-4 text-[var(--ph-text)] mb-1.5" />
                  <div className="font-bold">Depth Order Book</div>
                  <div className="text-[var(--ph-dim)] mt-0.5">Click any bid level to fill Limit</div>
                </div>
                <div className="p-3.5 rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border)]">
                  <Trophy className="h-4 w-4 text-[var(--ph-text)] mb-1.5" />
                  <div className="font-bold">Bronze → Prophet Elo</div>
                  <div className="text-[var(--ph-dim)] mt-0.5">Ranked live settlement stats</div>
                </div>
              </div>
            </div>

            <div className="rounded-2xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] p-6 space-y-4">
              <div className="inline-flex items-center gap-2 text-xs font-semibold text-[var(--ph-dim)] uppercase tracking-wider">
                <Terminal className="h-4 w-4 text-[var(--ph-text)]" /> @x402/stellar AI Agent Rails
              </div>
              <h3 className="text-xl font-bold">
                HTTP 402 Pay-Per-Call Signals &amp; Execution
              </h3>
              <p className="text-xs sm:text-sm text-[var(--ph-muted)] leading-relaxed">
                Autonomous bots discover pricing via standard HTTP{" "}
                <code className="font-mono">402</code>{" "}
                <code className="font-mono">PAYMENT-REQUIRED</code> headers, sign Stellar USDC
                authorizations with sponsored fees, and consume live TWAP alpha or place orders.
              </p>
              <pre className="rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border)] p-3.5 text-[11px] font-mono text-[var(--ph-secondary)] overflow-x-auto leading-relaxed">
{`GET /trade-api/v1/x402/alpha-signal
← HTTP/1.1 402 Payment Required
← PAYMENT-REQUIRED: stellar:testnet · 0.01 USDC
→ Retry with X-PAYMENT → 200 OK { twap_60s, edge_bps }`}
              </pre>
              <div className="flex flex-wrap items-center gap-4">
                <Link
                  href="/portfolio"
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--ph-text)] hover:underline"
                >
                  Probe live HTTP 402 in Portfolio <ArrowRight className="h-3.5 w-3.5" />
                </Link>
                <Link
                  href="/docs/x402-ai-agents"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--ph-muted)] hover:text-[var(--ph-text)] transition"
                >
                  x402 Docs <ArrowUpRight className="h-3 w-3" />
                </Link>
              </div>
            </div>
          </div>
        </section>

        {/* Protocol FAQ Accordion */}
        <section id="faq" className="border-t border-[var(--ph-border)] bg-[var(--ph-surface)]">
          <div className="max-w-4xl mx-auto px-4 sm:px-6 py-16 space-y-6">
            <div className="text-center space-y-1.5">
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight">
                Protocol Mechanics &amp; FAQ
              </h2>
              <p className="text-xs sm:text-sm text-[var(--ph-muted)]">
                Transparent on-chain rules, collateralization guarantees, and x402 agent pricing.
              </p>
            </div>

            <div className="space-y-2.5">
              {FAQS.map((item, idx) => {
                const open = openFaq === idx;
                return (
                  <div
                    key={item.q}
                    className="rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border-panel)] overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => setOpenFaq(open ? null : idx)}
                      className="w-full px-5 py-4 flex items-center justify-between gap-4 text-left text-sm font-semibold hover:bg-[var(--ph-hover)] transition"
                    >
                      <span>{item.q}</span>
                      <ChevronDown
                        className={`h-4 w-4 text-[var(--ph-dim)] shrink-0 transition-transform ${
                          open ? "rotate-180" : ""
                        }`}
                      />
                    </button>
                    {open && (
                      <div className="px-5 pb-4 text-xs sm:text-sm text-[var(--ph-muted)] leading-relaxed border-t border-[var(--ph-border)] pt-3">
                        {item.a}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Pre-Footer Conversion Banner */}
        <section className="border-t border-[var(--ph-border)] bg-[var(--ph-bg)]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-14">
            <div className="rounded-2xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] p-8 sm:p-10 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-6">
              <div className="space-y-2 max-w-xl">
                <div className="text-xs font-bold uppercase tracking-wider text-[var(--ph-dim)]">
                  Stellar Testnet · Open Access
                </div>
                <h2 className="text-2xl sm:text-3xl font-bold tracking-tight">
                  Ready to trade the next 5-minute window?
                </h2>
                <p className="text-xs sm:text-sm text-[var(--ph-muted)]">
                  Create a Passkey or Demo trader handle in seconds, claim Testnet USDC, and execute directly against live Reflector feeds.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3 shrink-0">
                <Link
                  href="/docs/quickstart"
                  className="px-5 py-3 rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border-panel)] text-xs sm:text-sm font-semibold hover:border-[var(--ph-border-button)] transition"
                >
                  Read Docs
                </Link>
                <Link
                  href="/trade"
                  className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-[var(--ph-primary)] text-[var(--ph-on-primary)] text-xs sm:text-sm font-bold hover:opacity-90 transition"
                >
                  Enter Trading Terminal <ArrowRight className="h-4 w-4" />
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Complete Institutional SaaS Product Footer */}
      <footer className="border-t border-[var(--ph-border)] bg-[var(--ph-surface)] text-[var(--ph-text)]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12 lg:py-16">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-10 pb-10 border-b border-[var(--ph-border)]">
            <div className="lg:col-span-4 space-y-4">
              <Link href="/" className="inline-flex items-center gap-2 font-bold text-base tracking-tight">
                <span className="h-7 w-7 rounded-lg bg-[var(--ph-primary)] text-[var(--ph-on-primary)] flex items-center justify-center text-xs font-black">
                  d5
                </span>
                <span>d5markets</span>
              </Link>
              <p className="text-xs text-[var(--ph-muted)] leading-relaxed max-w-sm">
                Institutional-grade 5-, 15-, and 60-minute directional prediction markets
                collateralized in USDC on Stellar Soroban, secured by Reflector SEP-40
                oracles and enabled for autonomous <code className="font-mono">@x402/stellar</code> agents.
              </p>
              <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border)] text-[11px]">
                <span
                  className={`h-2 w-2 rounded-full ${
                    wsOnline ? "bg-[var(--ph-up)] animate-pulse" : "bg-[var(--ph-dim)]"
                  }`}
                />
                <span className="font-semibold text-[var(--ph-secondary)]">
                  {wsOnline ? "All Systems Operational · Stellar Testnet" : "Stellar Testnet Deployed · Preview Mode"}
                </span>
              </div>
            </div>

            <div className="lg:col-span-2 space-y-3">
              <div className="text-xs font-bold uppercase tracking-wider text-[var(--ph-dim)]">
                Markets
              </div>
              <ul className="space-y-2 text-xs text-[var(--ph-muted)]">
                <li><Link href="/trade/btc-5m" className="hover:text-[var(--ph-text)] transition">BTC · 5-Minute</Link></li>
                <li><Link href="/trade/eth-5m" className="hover:text-[var(--ph-text)] transition">ETH · 5-Minute</Link></li>
                <li><Link href="/trade/sol-5m" className="hover:text-[var(--ph-text)] transition">SOL · 5-Minute</Link></li>
                <li><Link href="/trade/xlm-5m" className="hover:text-[var(--ph-text)] transition">XLM · 5-Minute</Link></li>
                <li><Link href="/explore" className="hover:text-[var(--ph-text)] transition">Stocks &amp; Pre-IPO</Link></li>
              </ul>
            </div>

            <div className="lg:col-span-2 space-y-3">
              <div className="text-xs font-bold uppercase tracking-wider text-[var(--ph-dim)]">
                Platform
              </div>
              <ul className="space-y-2 text-xs text-[var(--ph-muted)]">
                <li><Link href="/trade" className="hover:text-[var(--ph-text)] transition">Trading Terminal</Link></li>
                <li><Link href="/explore" className="hover:text-[var(--ph-text)] transition">Bundle Sweeper</Link></li>
                <li><Link href="/feed" className="hover:text-[var(--ph-text)] transition">Live Takes &amp; Feed</Link></li>
                <li><Link href="/leaderboard" className="hover:text-[var(--ph-text)] transition">Elo Tournament</Link></li>
                <li><Link href="/portfolio" className="hover:text-[var(--ph-text)] transition">Portfolio &amp; P&amp;L</Link></li>
              </ul>
            </div>

            <div className="lg:col-span-2 space-y-3">
              <div className="text-xs font-bold uppercase tracking-wider text-[var(--ph-dim)]">
                Protocol
              </div>
              <ul className="space-y-2 text-xs text-[var(--ph-muted)]">
                {CONTRACTS.map((c) => (
                  <li key={c.name}>
                    <a
                      href={`https://stellar.expert/explorer/testnet/contract/${c.id}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 hover:text-[var(--ph-text)] transition"
                    >
                      {c.name} <ArrowUpRight className="h-3 w-3 opacity-60" />
                    </a>
                  </li>
                ))}
                <li><Link href="/docs/smart-contracts" className="hover:text-[var(--ph-text)] transition">Contract Reference</Link></li>
                <li><Link href="/docs/how-windows-work" className="hover:text-[var(--ph-text)] transition">Reflector SEP-40</Link></li>
                <li><Link href="/docs/fees-and-rebates" className="hover:text-[var(--ph-text)] transition">Fees &amp; Rebates</Link></li>
              </ul>
            </div>

            <div className="lg:col-span-2 space-y-3">
              <div className="text-xs font-bold uppercase tracking-wider text-[var(--ph-dim)]">
                Developers
              </div>
              <ul className="space-y-2 text-xs text-[var(--ph-muted)]">
                <li><Link href="/docs" className="hover:text-[var(--ph-text)] transition">Documentation</Link></li>
                <li><Link href="/docs/quickstart" className="hover:text-[var(--ph-text)] transition">Quickstart Guide</Link></li>
                <li><Link href="/docs/x402-ai-agents" className="hover:text-[var(--ph-text)] transition">@x402/stellar Spec</Link></li>
                <li><Link href="/docs/api-and-websocket" className="hover:text-[var(--ph-text)] transition">REST &amp; WS API</Link></li>
                <li><Link href="/portfolio" className="hover:text-[var(--ph-text)] transition">API Keys &amp; 402 Probe</Link></li>
              </ul>
            </div>
          </div>

          <div className="pt-8 flex flex-wrap items-center justify-between gap-4 text-xs text-[var(--ph-dim)]">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span>© 2026 d5markets</span>
              <span>•</span>
              <span>Stellar Hacks: Full Orbit</span>
              <span>•</span>
              <span>Running on Stellar Testnet USDC — not financial advice.</span>
            </div>
            <div className="flex items-center gap-3">
              {renderThemeToggle()}
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
