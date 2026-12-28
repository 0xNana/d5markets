"use client";

import { useEffect, useMemo, useState } from "react";
import { SiteLink as Link } from "@/components/SiteLink";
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
  Sun,
  Terminal,
  Trophy,
  Wallet,
} from "lucide-react";
import type { CadenceSeconds, MarketWindow } from "@d5markets/shared";
import { API_BASE } from "@/lib/api";
import { useD5Store } from "@/lib/store";

const CONTRACTS = [
  {
    name: "D5Vault",
    role: "USDC SAC collateral, deposits, and withdrawals",
    id:
      process.env.NEXT_PUBLIC_D5_VAULT_CONTRACT_ID ||
      "CCSPWYSW4WNKRWNU3KEKXWEORQ4TGLC6IF65PULDA7E4JCOSZAVMN7I6",
  },
  {
    name: "OracleGuard",
    role: "Reflector + Pyth boundary price and deviation guard",
    id:
      process.env.NEXT_PUBLIC_D5_ORACLE_GUARD_CONTRACT_ID ||
      "CBVI4CSQNFP3ARJ6V6RJ7KEIIKJTIMDVYPQHUQ34R5GSKHNI7NAL6KPJ",
  },
  {
    name: "MarketSettlement",
    role: "Windows, binary pairs, Boost, and batch payouts",
    id:
      process.env.NEXT_PUBLIC_D5_MARKET_SETTLEMENT_CONTRACT_ID ||
      "CAVK3Q3IZOIONZCL3VHXP75XBKNW6O6NIKEUP3ICIKFBHKOPZCO3HVGW",
  },
];

const TAPE_SYMBOLS = ["BTC", "ETH", "SOL", "XLM"];

const BASE_SPOT: Record<string, number> = {
  BTC: 96420.5,
  ETH: 3420.75,
  SOL: 214.3,
  XLM: 0.4285,
};

const PREVIEW_SERIES_DEFS: Array<{
  series_ticker: string;
  symbol: string;
  category: "crypto";
  cadence_secs: CadenceSeconds;
  decimals: number;
}> = [
  { series_ticker: "btc-5m", symbol: "BTC", category: "crypto", cadence_secs: 300, decimals: 2 },
  { series_ticker: "eth-5m", symbol: "ETH", category: "crypto", cadence_secs: 300, decimals: 2 },
  { series_ticker: "sol-5m", symbol: "SOL", category: "crypto", cadence_secs: 300, decimals: 2 },
  { series_ticker: "xlm-5m", symbol: "XLM", category: "crypto", cadence_secs: 300, decimals: 4 },
  { series_ticker: "btc-15m", symbol: "BTC", category: "crypto", cadence_secs: 900, decimals: 2 },
];

const FAQS = [
  {
    q: "What is a Curve Market?",
    a: "A Curve Market is a distribution trade on the same 5- or 15-minute window. Drag the peak for the expected close and the width for conviction. The ticket prices a 21-bucket Gaussian LMSR pool. Max loss equals the stake. Settlement uses the window close.",
  },
  {
    q: "How does OracleGuard settle a window?",
    a: "Crypto opens and closes prefer on-chain OracleGuard. Reflector is the primary SEP-40 feed. BTC, ETH, and SOL are cross-checked against Pyth for staleness and deviation. XLM remains Reflector-backed. Confirmed hashes are visible on Stellar Expert. If a guarded boundary is unavailable, the window is labeled with the local TWAP fallback.",
  },
  {
    q: "Who uses demo cash, and who uses D5Vault USDC?",
    a: "Guest sessions trade demo cash. Passkey smart accounts deposit Circle Testnet USDC into D5Vault, trade vault-backed crypto windows, and withdraw available USDC back to the passkey wallet after Stellar confirms the transfer.",
  },
  {
    q: "How does Boost cap risk at the stake?",
    a: "Boost stakes $1–$100 for linear upside per series price step past the entry strike (BTC $100, ETH $10, SOL $1, XLM $0.01). Max loss is the stake. Max payoff is 100×. Early cash-out closes before the final 60 seconds. Guest sessions can use Boost; passkey Boost is not D5Vault-backed.",
  },
  {
    q: "How do agents pay and trade over x402?",
    a: "Agents call /trade-api/v1/x402, receive HTTP 402, sign an exact Stellar Testnet USDC authorization, and retry with the payment header. Paid orders execute on the off-chain book and bind to the verified payer address.",
  },
];

function formatTimer(ms: number, ready = true): string {
  if (!ready) return "—";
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
    const previewPoints: number[] = [];
    for (let i = 0; i < 20; i++) {
      const t = i / 19;
      const wave = Math.sin(i * 0.72) * (Math.abs(delta) * 0.18 + base * 0.00035);
      previewPoints.push(base + delta * t + wave * (1 - t * 0.4));
    }
    previewPoints[previewPoints.length - 1] = end;
    return previewPoints;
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
  const setLoginModalOpen = useD5Store((s) => s.setLoginModalOpen);
  const user = useD5Store((s) => s.user);
  const authReady = useD5Store((s) => s.authReady);

  const [nowMs, setNowMs] = useState(0);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [health, setHealth] = useState<{
    ok: boolean;
    openWindows: number | null;
    exchangeActive: boolean | null;
  } | null>(null);
  const [selectedHeroSeries, setSelectedHeroSeries] = useState<string>("btc-5m");
  const [marketFilter, setMarketFilter] = useState<"all" | "crypto">("all");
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
    const kick = window.setTimeout(() => setNowMs(Date.now()), 0);
    const clock = window.setInterval(() => setNowMs(Date.now()), 500);
    return () => {
      window.clearTimeout(kick);
      window.clearInterval(clock);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const loadHealth = async () => {
      try {
        const [healthRes, statusRes] = await Promise.all([
          fetch(`${API_BASE}/health`, { cache: "no-store" }),
          fetch(`${API_BASE}/trade-api/v1/exchange/status`, { cache: "no-store" }),
        ]);
        const healthJson = (await healthRes.json().catch(() => ({}))) as {
          ok?: boolean;
          open_windows?: number;
        };
        const statusJson = (await statusRes.json().catch(() => ({}))) as {
          exchange_active?: boolean;
        };
        if (!cancelled) {
          setHealth({
            ok: Boolean(healthRes.ok && healthJson.ok),
            openWindows:
              typeof healthJson.open_windows === "number" ? healthJson.open_windows : null,
            exchangeActive:
              typeof statusJson.exchange_active === "boolean"
                ? statusJson.exchange_active
                : null,
          });
        }
      } catch {
        if (!cancelled) {
          setHealth({ ok: false, openWindows: null, exchangeActive: null });
        }
      }
    };
    void loadHealth();
    const timer = setInterval(() => void loadHealth(), 20_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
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
        onchain_open_tx: null,
        onchain_settle_tx: null,
        onchain_open_status: "skipped",
        onchain_settle_status: "skipped",
        strike_source: "local-twap-fallback",
        settlement_source: null,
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
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-4 overflow-x-auto">
          <div className="flex items-center gap-2 shrink-0">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                wsOnline || health?.ok ? "bg-[var(--ph-up)]" : "bg-[var(--ph-dim)]"
              }`}
            />
            <span className="font-semibold text-[var(--ph-secondary)] tracking-wide">
              {wsOnline ? "Live · Stellar Testnet" : health?.ok ? "API healthy · preview marks" : "Oracle stream preview"}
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
      <header className="sticky top-0 z-40 border-b border-[var(--ph-border)] bg-[var(--ph-bg)]/92 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 shrink-0 min-w-0">
            <Link
              href="/"
              className="flex items-center gap-2 font-semibold text-[15px] tracking-tight"
            >
              <span className="h-7 w-7 rounded-md bg-[var(--ph-primary)] text-[var(--ph-on-primary)] flex items-center justify-center text-[11px] font-black">
                d5
              </span>
              <span>d5markets</span>
            </Link>
            <span className="hidden md:inline-flex items-center text-[10px] font-medium px-2 py-0.5 rounded-full bg-[var(--ph-surface)] border border-[var(--ph-border)] text-[var(--ph-muted)]">
              Stellar Testnet
            </span>
          </div>

          <nav className="hidden lg:flex items-center gap-5 text-[12px] font-medium text-[var(--ph-muted)]">
            <a href="#markets" className="hover:text-[var(--ph-text)] transition">
              Markets
            </a>
            <a href="#contracts" className="hover:text-[var(--ph-text)] transition">
              Contracts
            </a>
            <a href="#lifecycle" className="hover:text-[var(--ph-text)] transition">
              How it works
            </a>
            <a href="#agents" className="hover:text-[var(--ph-text)] transition">
              x402
            </a>
            <Link href="/docs" className="hover:text-[var(--ph-text)] transition">
              Docs
            </Link>
            <a href="#faq" className="hover:text-[var(--ph-text)] transition">
              FAQ
            </a>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <div className="hidden sm:block">{renderThemeToggle()}</div>
            {!authReady ? (
              <div
                className="h-8 w-16 rounded-lg border border-[var(--ph-border-panel)] bg-[var(--ph-surface)]"
                aria-hidden="true"
              />
            ) : user ? (
              <Link
                href="/portfolio"
                className="inline-flex px-2.5 sm:px-3 py-1.5 rounded-lg border border-[var(--ph-border-panel)] bg-[var(--ph-surface)] text-xs font-semibold hover:border-[var(--ph-border-button)] transition"
              >
                {user.username}
              </Link>
            ) : (
              <button
                type="button"
                onClick={() => setLoginModalOpen(true)}
                className="inline-flex px-2.5 sm:px-3 py-1.5 rounded-lg border border-[var(--ph-border-panel)] bg-[var(--ph-surface)] text-xs font-semibold hover:border-[var(--ph-border-button)] transition"
              >
                Sign in
              </button>
            )}
            <Link
              href="/trade"
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3.5 py-1.5 rounded-lg bg-[var(--ph-primary)] text-[var(--ph-on-primary)] text-xs font-bold hover:opacity-90 transition"
            >
              <span className="sm:hidden">Trade</span>
              <span className="hidden sm:inline">Launch Terminal</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {/* Clean Institutional Hero (zero background glow gradients or green boxes) */}
        <section className="border-b border-[var(--ph-border)] bg-[var(--ph-bg)]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12 lg:py-16 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
            <div className="lg:col-span-6 space-y-5">
              <div className="inline-flex items-center gap-2 rounded-full border border-[var(--ph-border-panel)] bg-[var(--ph-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--ph-muted)]">
                <span className={`h-1.5 w-1.5 rounded-full ${health?.ok ? "bg-[var(--ph-up)]" : "bg-[var(--ph-dim)]"}`} />
                Curve Markets · 5m and 15m Binary CLOB
              </div>
              <h1 className="text-[2.15rem] sm:text-5xl lg:text-[3.15rem] font-semibold tracking-[-0.03em] leading-[1.05] text-[var(--ph-text)]">
                Trade the whole curve
                <span className="block text-[var(--ph-muted)] font-medium">
                  Binary books clear the same clock.
                </span>
              </h1>

              <p className="text-[15px] sm:text-base text-[var(--ph-secondary)] max-w-xl leading-relaxed">
                Drag a Gaussian curve on BTC, ETH, SOL, or XLM. Price the close and your conviction in one ticket.
                Or trade the two-sided CLOB. OracleGuard opens and settles on Stellar.
                Passkeys fund D5Vault. Agents pay over x402.
              </p>

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <Link
                  href="/trade"
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[var(--ph-primary)] text-[var(--ph-on-primary)] font-bold text-sm hover:opacity-90 transition"
                >
                  Launch Terminal <ArrowRight className="h-4 w-4" />
                </Link>
                <a
                  href="#contracts"
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] text-sm font-semibold text-[var(--ph-text)] hover:border-[var(--ph-border-button)] transition"
                >
                  <Lock className="h-4 w-4 text-[var(--ph-muted)]" /> Explore Contracts
                </a>
                <Link
                  href="/docs"
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] text-sm font-semibold text-[var(--ph-secondary)] hover:text-[var(--ph-text)] hover:border-[var(--ph-border-button)] transition"
                >
                  <BookOpen className="h-4 w-4 text-[var(--ph-muted)]" /> Docs
                </Link>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-5 border-t border-[var(--ph-border)] max-w-xl">
                <div>
                  <div className="text-lg font-semibold tabular-nums text-[var(--ph-text)]">
                    21
                  </div>
                  <div className="text-[11px] text-[var(--ph-dim)]">Curve buckets · LMSR</div>
                </div>
                <div>
                  <div className="text-lg font-semibold tabular-nums text-[var(--ph-text)]">
                    5m / 15m
                  </div>
                  <div className="text-[11px] text-[var(--ph-dim)]">Binary CLOB windows</div>
                </div>
                <div>
                  <div className="text-lg font-semibold tabular-nums text-[var(--ph-text)]">
                    OracleGuard
                  </div>
                  <div className="text-[11px] text-[var(--ph-dim)]">On-chain window prices</div>
                </div>
                <div>
                  <div className="text-lg font-semibold tabular-nums text-[var(--ph-text)]">
                    {health?.openWindows ?? openMarkets.length}
                  </div>
                  <div className="text-[11px] text-[var(--ph-dim)]">Live windows</div>
                </div>
              </div>
            </div>

            {/* Flagship Live Terminal Preview Card */}
            <div className="lg:col-span-6">
              <div
                className="rounded-2xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] p-4 sm:p-5 space-y-4"
                style={{ boxShadow: "var(--ph-shadow-card)" }}
              >
                {heroTabs.length > 0 && (
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--ph-border)]">
                    <div className="flex items-center gap-1 overflow-x-auto min-w-0 flex-1 pr-1">
                      {heroTabs.map((m) => {
                        const active = flagship?.ticker === m.ticker;
                        return (
                          <button
                            key={m.ticker}
                            type="button"
                            onClick={() => setSelectedHeroSeries(m.series_ticker)}
                            className={`px-2 py-1 rounded-lg text-[11px] font-semibold transition shrink-0 ${
                              active
                                ? "bg-[var(--ph-active)] text-[var(--ph-text)]"
                                : "text-[var(--ph-dim)] hover:text-[var(--ph-text)]"
                            }`}
                          >
                            {m.symbol} {m.cadence_secs / 60}m
                          </button>
                        );
                      })}
                    </div>
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-mono font-semibold px-2 py-0.5 rounded-full bg-[var(--ph-raised)] border border-[var(--ph-border)] text-[var(--ph-text)] tabular-nums shrink-0">
                      <span className="h-1.5 w-1.5 rounded-full bg-[var(--ph-up)]" />
                      {flagship ? formatTimer(windowRemainingMs, nowMs > 0) : "LIVE"}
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
                  <span>Curve is the default ticket. Binary stays one tap away.</span>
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

        {/* Verifiable on Stellar Testnet */}
        <section
          id="contracts"
          className="border-b border-[var(--ph-border)] bg-[var(--ph-surface)]"
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--ph-dim)]">
                  Verifiable on Stellar Testnet
                </div>
                <h2 className="text-lg sm:text-xl font-semibold tracking-tight mt-1">
                  Three Soroban contracts. Six live product rails.
                </h2>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                    health?.ok
                      ? "border-[var(--ph-up)]/30 bg-[var(--ph-up)]/10 text-[var(--ph-profit)]"
                      : "border-[var(--ph-border-panel)] bg-[var(--ph-raised)] text-[var(--ph-muted)]"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      health?.ok ? "bg-[var(--ph-up)]" : "bg-[var(--ph-dim)]"
                    }`}
                  />
                  {health == null
                    ? "Checking /health"
                    : health.ok
                      ? `API healthy${health.openWindows != null ? ` · ${health.openWindows} windows` : ""}`
                      : "API unreachable from this session"}
                </span>
                <span className="text-[11px] text-[var(--ph-muted)]">
                  USDC SAC{" "}
                  <code className="font-mono text-[var(--ph-text)]">CBIELTK6…MXQDAMA</code>
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {CONTRACTS.map((c) => (
                <div
                  key={c.name}
                  className="rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border)] p-3.5 flex items-start justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="h-1.5 w-1.5 rounded-full bg-[var(--ph-up)]" />
                      <span className="text-xs font-semibold text-[var(--ph-text)]">
                        {c.name}
                      </span>
                    </div>
                    <div className="text-[11px] text-[var(--ph-dim)] mt-0.5">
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
                      className="p-1.5 rounded-md bg-[var(--ph-surface)] border border-[var(--ph-border)] hover:border-[var(--ph-border-button)] transition"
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
                      className="p-1.5 rounded-md bg-[var(--ph-surface)] border border-[var(--ph-border)] hover:border-[var(--ph-border-button)] transition"
                      title="View on Stellar Expert Testnet"
                    >
                      <ExternalLink className="h-3.5 w-3.5 text-[var(--ph-dim)]" />
                    </a>
                  </div>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {[
                {
                  icon: Layers,
                  title: "Curve Markets",
                  desc: "Drag a curve for the expected close and your conviction. One ticket prices a 21-bucket Gaussian LMSR pool. Max loss equals the stake.",
                },
                {
                  icon: Activity,
                  title: "Binary CLOB",
                  desc: "Two-sided 5- and 15-minute books on BTC, ETH, SOL, and XLM. Resting liquidity comes from the automated market maker. Maker fee is 0%.",
                },
                {
                  icon: ShieldCheck,
                  title: "OracleGuard",
                  desc: "Windows open and settle against on-chain OracleGuard. Reflector is primary. Pyth cross-checks BTC, ETH, and SOL for staleness and deviation. Proofs sit on Stellar Expert.",
                },
                {
                  icon: Wallet,
                  title: "D5Vault",
                  desc: "Non-custodial Circle USDC SAC collateral on Stellar Testnet. Passkeys deposit, trade vault-backed windows, and withdraw available USDC after confirmation.",
                },
                {
                  icon: Fingerprint,
                  title: "Passkey + Ed25519",
                  desc: "WebAuthn onboarding with no seed phrase. The browser deploys a secp256r1 smart account. An Ed25519 session key then signs eligible contract calls.",
                },
                {
                  icon: Terminal,
                  title: "x402 API",
                  desc: "Machine-payable HTTP 402 access for agents and systematic strategies. Pay Testnet USDC per request. Orders bind to the verified payer.",
                },
              ].map((item) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.title}
                    className="rounded-xl border border-[var(--ph-border)] bg-[var(--ph-bg)] p-4"
                  >
                    <div className="flex items-center gap-2 text-sm font-semibold">
                      <Icon className="h-4 w-4 text-[var(--ph-muted)]" />
                      {item.title}
                    </div>
                    <p className="text-[12px] text-[var(--ph-muted)] leading-relaxed mt-2">
                      {item.desc}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Live Interval Markets Matrix */}
        <section id="markets" className="bg-[var(--ph-bg)]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12 lg:py-14 space-y-6">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h2 className="text-2xl sm:text-[1.75rem] font-semibold tracking-tight">
                  Live windows. Curve or book.
                </h2>
                <p className="text-xs sm:text-sm text-[var(--ph-muted)] mt-1">
                  BTC 5m/15m and ETH, SOL, XLM 5m. Open a window to trade the curve or the binary CLOB.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {(["all", "crypto"] as const).map((cat) => (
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
                    {cat}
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
                    className="group rounded-xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] p-3.5 space-y-3 hover:border-[var(--ph-border-button)] hover:bg-[var(--ph-raised)]/40 transition"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="h-7 w-7 rounded-md bg-[var(--ph-raised)] border border-[var(--ph-border)] text-[var(--ph-text)] flex items-center justify-center text-[10px] font-bold shrink-0">
                          {m.symbol.slice(0, 3)}
                        </span>
                        <span className="font-semibold text-sm truncate">
                          {m.symbol} · {m.cadence_secs / 60}m
                        </span>
                      </div>
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-mono px-2 py-0.5 rounded-full bg-[var(--ph-raised)] border border-[var(--ph-border)] text-[var(--ph-dim)] tabular-nums shrink-0">
                        <span className="h-1.5 w-1.5 rounded-full bg-[var(--ph-up)]" />
                        {formatTimer(m.close_ts_ms - nowMs, nowMs > 0)}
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
              <h2 className="text-2xl sm:text-[1.75rem] font-semibold tracking-tight">
                Window lifecycle
              </h2>
              <p className="text-sm text-[var(--ph-muted)] mt-1">
                Matching stays fast off-chain. Crypto windows also submit Soroban open and settle calls when confirmation succeeds.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {[
                {
                  step: "01",
                  icon: ShieldCheck,
                  title: "Open on OracleGuard",
                  desc: "At each 5m or 15m boundary, OracleGuard snapshots the SEP-40 print. BTC, ETH, and SOL are cross-checked against Pyth. MarketSettlement records the window when confirmation succeeds.",
                },
                {
                  step: "02",
                  icon: Activity,
                  title: "Trade the curve or the book",
                  desc: "Drag a Curve Market ticket, post 1¢–99¢ CLOB limits at 0% maker fee, or use capped Boost on a guest session.",
                },
                {
                  step: "03",
                  icon: Lock,
                  title: "Settle and credit",
                  desc: "The same OracleGuard close settles Curve and Binary. Vault-backed positions credit D5Vault after Stellar confirmation. Guest sessions remain on demo cash.",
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
                Passkeys. D5Vault. No seed phrase.
              </h3>
              <p className="text-xs sm:text-sm text-[var(--ph-muted)] leading-relaxed">
                Sign in with a server-verified WebAuthn passkey. Fund D5Vault with Circle Testnet USDC, or start a guest demo.
                An Ed25519 session key then authorizes eligible contract calls. Withdraw available vault USDC back to the passkey wallet.
              </p>
              <div className="grid grid-cols-2 gap-3 pt-2 text-xs">
                <div className="p-3.5 rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border)]">
                  <Layers className="h-4 w-4 text-[var(--ph-text)] mb-1.5" />
                  <div className="font-bold">Curve or CLOB</div>
                  <div className="text-[var(--ph-dim)] mt-0.5">Distribution ticket or depth book</div>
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
                HTTP 402. Pay per call. Then trade.
              </h3>
              <p className="text-xs sm:text-sm text-[var(--ph-muted)] leading-relaxed">
                Agents discover price through HTTP{" "}
                <code className="font-mono">402</code>{" "}
                <code className="font-mono">PAYMENT-REQUIRED</code> headers, sign Stellar USDC
                authorizations, and consume live TWAP alpha or place orders.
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
                Settlement rules
              </h2>
              <p className="text-xs sm:text-sm text-[var(--ph-muted)]">
                Curve Markets, OracleGuard, demo cash versus D5Vault USDC, and x402.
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
                <h2 className="text-2xl sm:text-[1.75rem] font-semibold tracking-tight">
                  Trade the whole curve
                </h2>
                <p className="text-xs sm:text-sm text-[var(--ph-muted)]">
                  Open the terminal. Drag a curve, or take the binary book. Passkey or guest demo.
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
                  className="inline-flex items-center gap-2 px-6 py-3 rounded-lg bg-[var(--ph-primary)] text-[var(--ph-on-primary)] text-xs sm:text-sm font-bold hover:opacity-90 transition"
                >
                  Launch Terminal <ArrowRight className="h-4 w-4" />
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
                Curve Markets and a 5- and 15-minute binary CLOB on Stellar Testnet.
                OracleGuard settlement, D5Vault USDC, passkey smart accounts, and{" "}
                <code className="font-mono">@x402/stellar</code> agent payments.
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
              </ul>
            </div>

            <div className="lg:col-span-2 space-y-3">
              <div className="text-xs font-bold uppercase tracking-wider text-[var(--ph-dim)]">
                Platform
              </div>
              <ul className="space-y-2 text-xs text-[var(--ph-muted)]">
                <li><Link href="/trade" className="hover:text-[var(--ph-text)] transition">Curve + Binary Terminal</Link></li>
                <li><Link href="/explore" className="hover:text-[var(--ph-text)] transition">Bundle Sweeper</Link></li>
                <li><Link href="/feed" className="hover:text-[var(--ph-text)] transition">Live Takes &amp; Feed</Link></li>
                <li><Link href="/leaderboard" className="hover:text-[var(--ph-text)] transition">Leaderboard &amp; 7-day ROI</Link></li>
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
