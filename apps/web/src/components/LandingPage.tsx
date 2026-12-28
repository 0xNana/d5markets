"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { SiteLink as Link } from "@/components/SiteLink";
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  Moon,
  ShieldCheck,
  Sun,
} from "lucide-react";
import type { CadenceSeconds, MarketWindow } from "@d5markets/shared";
import { API_BASE } from "@/lib/api";
import { useD5Store } from "@/lib/store";
import { HeroGaussianPreview } from "@/components/HeroGaussianPreview";

const LIVE_TESTNET_CONTRACTS = {
  vault: "CCSPWYSW4WNKRWNU3KEKXWEORQ4TGLC6IF65PULDA7E4JCOSZAVMN7I6",
  oracleGuard: "CA4B7J6DV3XE6O3XI26HHTHY25QJMLXGMBX52BQJQB5GP76I5CINVHX7",
  marketSettlement: "CDTH3LISCHWXL2IXWTP5XTZNRNREVVE4DMICTDRLFUOPL433WHTRBYE6",
  usdcSac: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
  reflector: "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63",
} as const;

const STALE_TESTNET_CONTRACTS = new Set([
  "CBVI4CSQNFP3ARJ6V6RJ7KEIIKJTIMDVYPQHUQ34R5GSKHNI7NAL6KPJ",
  "CAVK3Q3IZOIONZCL3VHXP75XBKNW6O6NIKEUP3ICIKFBHKOPZCO3HVGW",
]);

function resolveContractId(envValue: string | undefined, liveId: string): string {
  if (envValue && !STALE_TESTNET_CONTRACTS.has(envValue)) return envValue;
  return liveId;
}

const CONTRACTS = [
  {
    name: "D5Vault",
    role: "USDC collateral, deposits, and withdrawals",
    key: "vault",
    id: resolveContractId(process.env.NEXT_PUBLIC_D5_VAULT_CONTRACT_ID, LIVE_TESTNET_CONTRACTS.vault),
  },
  {
    name: "OracleGuard",
    role: "Reflector SEP-40 window open and settle prices",
    key: "oracle_guard",
    id: resolveContractId(
      process.env.NEXT_PUBLIC_D5_ORACLE_GUARD_CONTRACT_ID,
      LIVE_TESTNET_CONTRACTS.oracleGuard,
    ),
  },
  {
    name: "MarketSettlement",
    role: "Windows, binary books, and batch payouts",
    key: "market_settlement",
    id: resolveContractId(
      process.env.NEXT_PUBLIC_D5_MARKET_SETTLEMENT_CONTRACT_ID,
      LIVE_TESTNET_CONTRACTS.marketSettlement,
    ),
  },
  {
    name: "Circle USDC SAC",
    role: "Testnet settlement asset for vault deposits",
    key: "usdc_sac",
    id: resolveContractId(process.env.NEXT_PUBLIC_USDC_CONTRACT_ID, LIVE_TESTNET_CONTRACTS.usdcSac),
  },
  {
    name: "Reflector Oracle",
    role: "SEP-40 price feed for window boundaries",
    key: "reflector_oracle",
    id: resolveContractId(
      process.env.NEXT_PUBLIC_REFLECTOR_CEX_ORACLE_ID,
      LIVE_TESTNET_CONTRACTS.reflector,
    ),
  },
];

const FEATURED_SERIES = ["btc-5m", "btc-15m", "eth-5m", "sol-5m", "xlm-5m"] as const;

const PILLARS = [
  {
    step: "1",
    title: "One curve, one ticket",
    body: "Drag your target price and conviction across 21 price levels instead of guessing a single strike.",
  },
  {
    step: "2",
    title: "Live Up/Down books",
    body: "Prefer simple binary odds? Tap Up or Down on 5- and 15-minute windows with instant fills.",
  },
  {
    step: "3",
    title: "Passkey in, USDC settled",
    body: "No wallet extension or seed phrase. Sign in with a passkey; every window opens and settles on Stellar.",
  },
] as const;

const GITHUB_URL = "https://github.com/0xNana/d5markets";
const X_URL = "https://x.com/0xNana";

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
    a: "Instead of picking one strike, you drag where you think price will land and how wide your conviction is. One ticket prices 21 buckets on the same 5- or 15-minute window. Your max loss is the stake you enter with.",
  },
  {
    q: "How do 5m and 15m Up/Down windows work?",
    a: "Each window opens at a strike price. If spot finishes above that strike, Up pays $1 per contract; otherwise Down pays. Books refresh every five or fifteen minutes on BTC, ETH, SOL, and XLM.",
  },
  {
    q: "Do I need a wallet extension?",
    a: "No seed phrase or browser extension. Sign in with a passkey; your smart account on Stellar handles deposits, trades, and withdrawals.",
  },
  {
    q: "Where is my USDC held?",
    a: "Passkey accounts deposit Circle Testnet USDC into D5Vault—a Soroban contract you can read on Stellar Expert. Guest mode uses demo cash only and never touches the vault.",
  },
  {
    q: "How are prices settled?",
    a: "OracleGuard snapshots Reflector SEP-40 at each window boundary and records the result on-chain. When the clock hits zero, winners are paid automatically from the settlement contract.",
  },
  {
    q: "What does it cost?",
    a: "Maker fees on the CLOB are 0%. Taker fees apply on crossed orders; curve tickets include spread in the LMSR quote. See Docs for the full fee schedule on Testnet.",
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

function WalkthroughCard({
  step,
  title,
  preview,
}: {
  step: string;
  title: string;
  preview: ReactNode;
}) {
  return (
    <Link
      href="/trade"
      className="rounded-2xl border border-[var(--ph-border-panel)] bg-[var(--ph-bg)] p-5 space-y-4 hover:border-[var(--ph-border-button)] transition block"
    >
      <span className="text-xs font-mono font-bold text-[var(--ph-dim)]">{step}</span>
      <div className="text-base font-semibold tracking-tight">{title}</div>
      {preview}
    </Link>
  );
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
  const [exchangeStatus, setExchangeStatus] = useState<{
    network: string;
    exchange_active: boolean;
    contracts: Record<string, string | null>;
    oracle_health_ok: boolean | null;
    oracle_note: string | null;
  } | null>(null);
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
          network?: string;
          contracts?: Record<string, string | null>;
          oracle_guard?: {
            health_ok?: boolean;
            note?: string;
          };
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
          setExchangeStatus({
            network: statusJson.network ?? "testnet",
            exchange_active: Boolean(statusJson.exchange_active),
            contracts: statusJson.contracts ?? {},
            oracle_health_ok:
              typeof statusJson.oracle_guard?.health_ok === "boolean"
                ? statusJson.oracle_guard.health_ok
                : null,
            oracle_note: statusJson.oracle_guard?.note ?? null,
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

  const featuredMarkets = FEATURED_SERIES.map(
    (seriesTicker) =>
      openMarkets.find((m) => m.series_ticker === seriesTicker) ??
      previewOpenMarkets.find((m) => m.series_ticker === seriesTicker),
  ).filter((m): m is MarketWindow => Boolean(m));

  const tickerMarkets = TAPE_SYMBOLS.map((sym) => {
    const mkt =
      openMarkets.find((m) => m.symbol === sym && m.cadence_secs === 300) ??
      openMarkets.find((m) => m.symbol === sym);
    const val = getSpotNum(sym, mkt?.current_price ?? mkt?.price_to_beat);
    const target = Number(mkt?.price_to_beat ?? BASE_SPOT[sym] ?? val);
    const { upAskCents: uC, downAskCents: dC } = computeDynamicAskCents(
      mkt?.up_ask ?? null,
      mkt?.down_ask ?? null,
      target,
      val,
    );
    return { sym, mkt, val, uC, dC };
  });

  const onChainContracts = CONTRACTS.map((c) => {
    const liveId = exchangeStatus?.contracts?.[c.key];
    return { ...c, id: liveId || c.id };
  });

  const heroMarket =
    openMarkets.find((m) => m.series_ticker === "btc-5m") ??
    previewOpenMarkets.find((m) => m.series_ticker === "btc-5m");
  const heroOpen = Number(heroMarket?.price_to_beat ?? BASE_SPOT.BTC ?? 0);
  const heroSpot = getSpotNum("BTC", heroMarket?.current_price);
  const heroAsks = computeDynamicAskCents(
    heroMarket?.up_ask ?? null,
    heroMarket?.down_ask ?? null,
    heroOpen,
    heroSpot,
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
    <div className="min-h-screen flex flex-col overflow-x-hidden bg-[var(--ph-bg)] text-[var(--ph-text)] transition-colors duration-200">
      {/* Sticky Header */}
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
            <a href="#how-it-works" className="hover:text-[var(--ph-text)] transition">
              How it works
            </a>
            <a href="#on-chain" className="hover:text-[var(--ph-text)] transition">
              On-chain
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
              Launch App
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1 min-w-0">
        <section className="bg-[var(--ph-bg)]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12 sm:py-16 lg:py-20 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
            <div className="lg:col-span-6 space-y-5 text-center lg:text-left">
              <h1 className="text-[1.9rem] sm:text-4xl lg:text-[2.7rem] font-semibold tracking-[-0.03em] leading-[1.08] text-[var(--ph-text)]">
                The first Gaussian and directional prediction market on Stellar
              </h1>
              <p className="text-[15px] sm:text-base text-[var(--ph-secondary)] max-w-xl mx-auto lg:mx-0 leading-relaxed">
                Call Up or Down on 5-minute windows, or drag a live bell curve over where price lands—settled in USDC on Soroban with one-tap passkey auth.
              </p>
              <div className="flex flex-wrap items-center justify-center lg:justify-start gap-2.5 pt-1">
                <Link
                  href="/trade"
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[var(--ph-primary)] text-[var(--ph-on-primary)] font-bold text-sm hover:opacity-90 transition"
                >
                  Launch App <ArrowRight className="h-4 w-4" />
                </Link>
                <Link
                  href="/docs"
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] text-sm font-semibold text-[var(--ph-text)] hover:border-[var(--ph-border-button)] transition"
                >
                  <BookOpen className="h-4 w-4 text-[var(--ph-muted)]" /> Read Docs
                </Link>
              </div>
              <div className="flex justify-center lg:justify-start">
                <span
                  className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-full border border-[var(--ph-border)] bg-[var(--ph-surface)] text-sm tabular-nums ${
                    wsOnline || health?.ok ? "text-[var(--ph-secondary)]" : "text-[var(--ph-dim)]"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      wsOnline || health?.ok ? "bg-[var(--ph-up)]" : "bg-[var(--ph-dim)]"
                    }`}
                  />
                  {health?.openWindows ?? openMarkets.length} windows live · Stellar Testnet
                </span>
              </div>
            </div>
            <div className="lg:col-span-6">
              <HeroGaussianPreview
                openPrice={heroOpen}
                livePrice={heroSpot}
                upAskCents={heroAsks.upAskCents}
                downAskCents={heroAsks.downAskCents}
                tradeHref={heroMarket ? `/trade/${heroMarket.series_ticker}` : "/trade/btc-5m"}
              />
            </div>
          </div>

          {/* Live horizontal market ticker */}
          <div className="border-y border-[var(--ph-border)] bg-[var(--ph-surface)] py-2.5 overflow-hidden">
            <div className="animate-ticker gap-8 sm:gap-12 px-4 text-[12px] tabular-nums">
              {[...tickerMarkets, ...tickerMarkets].map((row, idx) => (
                <Link
                  key={`${row.sym}-${idx}`}
                  href={row.mkt ? `/trade/${row.mkt.series_ticker}` : "/trade"}
                  className="inline-flex items-center gap-2 shrink-0 text-[var(--ph-muted)] hover:text-[var(--ph-text)] transition"
                >
                  <span className="font-bold text-[var(--ph-text)]">{row.sym}</span>
                  <span>${formatPrice(row.val, row.sym)}</span>
                  <span className="text-[var(--ph-profit)]">▲ {row.uC}¢</span>
                  <span className="text-[var(--ph-dim)]">/</span>
                  <span className="text-[var(--ph-loss)]">▼ {row.dC}¢</span>
                  {row.mkt && (
                    <span className="text-[10px] text-[var(--ph-dim)] font-mono">
                      {formatTimer(row.mkt.close_ts_ms - nowMs, nowMs > 0)}
                    </span>
                  )}
                </Link>
              ))}
            </div>
          </div>
        </section>

        {/* Three pillars — Simple first. Detail on demand. */}
        <section className="border-b border-[var(--ph-border)] bg-[var(--ph-bg)]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12 lg:py-14">
            <p className="text-center text-sm text-[var(--ph-muted)] mb-8 max-w-lg mx-auto">
              Simple first. Detail on demand.
            </p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 md:gap-6">
              {PILLARS.map((pillar) => (
                <div
                  key={pillar.step}
                  className="rounded-2xl border border-[var(--ph-border-panel)] bg-[var(--ph-surface)] p-6 space-y-3"
                >
                  <span className="text-xs font-mono font-bold text-[var(--ph-dim)]">
                    {pillar.step}
                  </span>
                  <h3 className="text-lg font-semibold tracking-tight">{pillar.title}</h3>
                  <p className="text-sm text-[var(--ph-muted)] leading-relaxed">{pillar.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Trade in three taps */}
        <section id="how-it-works" className="border-b border-[var(--ph-border)] bg-[var(--ph-surface)]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12 lg:py-16 space-y-8">
            <div className="max-w-xl">
              <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight">Trade in three taps</h2>
              <p className="text-sm text-[var(--ph-muted)] mt-2 leading-relaxed">
                Pick a window, express your view on the curve or the book, and let Stellar settle USDC when the clock
                runs out.
              </p>
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <WalkthroughCard
                step="1"
                title="Pick a window"
                preview={
                  <div className="flex flex-wrap gap-1.5">
                    {["BTC 5m", "ETH 5m", "SOL 5m"].map((label) => (
                      <span
                        key={label}
                        className="px-2 py-1 rounded-lg bg-[var(--ph-active)] text-[10px] font-semibold"
                      >
                        {label}
                      </span>
                    ))}
                  </div>
                }
              />
              <WalkthroughCard
                step="2"
                title="Drag your curve or tap Up/Down"
                preview={
                  <div className="space-y-2">
                    <MiniCurve
                      id="walkthrough"
                      points={getCurvePoints("BTC")}
                      targetPrice={BASE_SPOT.BTC ?? 96000}
                      currentPrice={getSpotNum("BTC")}
                      isUp
                      heightClass="h-14"
                    />
                    <div className="grid grid-cols-2 gap-1.5 text-[10px] font-bold">
                      <span className="py-1.5 rounded-lg bg-[var(--ph-up)]/15 text-[var(--ph-profit)] text-center">
                        ▲ Up
                      </span>
                      <span className="py-1.5 rounded-lg bg-[var(--ph-down)]/15 text-[var(--ph-loss)] text-center">
                        ▼ Down
                      </span>
                    </div>
                  </div>
                }
              />
              <WalkthroughCard
                step="3"
                title="Auto-settle to USDC on Stellar"
                preview={
                  <div className="rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border)] p-3 space-y-2 text-[11px]">
                    <div className="flex items-center justify-between">
                      <span className="text-[var(--ph-dim)]">Window closed</span>
                      <span className="text-[var(--ph-profit)] font-semibold">+ $42.00 USDC</span>
                    </div>
                    <div className="flex items-center gap-1.5 text-[var(--ph-dim)]">
                      <ShieldCheck className="h-3.5 w-3.5" /> Confirmed on Stellar Testnet
                    </div>
                  </div>
                }
              />
            </div>
          </div>
        </section>

        <section id="markets" className="border-b border-[var(--ph-border)] bg-[var(--ph-bg)]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12 lg:py-14 space-y-6">
            <div className="max-w-xl">
              <h2 className="text-2xl sm:text-[1.75rem] font-semibold tracking-tight">
                Pick a market
              </h2>
              <p className="text-sm text-[var(--ph-muted)] mt-1 leading-relaxed">
                Live 5- and 15-minute windows. Tap a card to open that book in the app.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3.5">
              {featuredMarkets.map((m) => {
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

        <section
          id="on-chain"
          className="border-b border-[var(--ph-border)] bg-[var(--ph-surface)]"
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12 lg:py-14 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
              <div className="max-w-xl">
                <h2 className="text-2xl sm:text-[1.75rem] font-semibold tracking-tight">
                  Check every window on Stellar
                </h2>
                <p className="text-sm text-[var(--ph-muted)] mt-2 leading-relaxed">
                  Live contract addresses from the exchange API. Open any row on Stellar Expert.
                </p>
              </div>
              <div className="flex flex-wrap gap-2 text-[11px]">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-semibold ${
                    exchangeStatus?.exchange_active
                      ? "border-[var(--ph-up)]/30 bg-[var(--ph-up)]/10 text-[var(--ph-profit)]"
                      : "border-[var(--ph-border-panel)] bg-[var(--ph-raised)] text-[var(--ph-muted)]"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      exchangeStatus?.exchange_active ? "bg-[var(--ph-up)]" : "bg-[var(--ph-dim)]"
                    }`}
                  />
                  {exchangeStatus == null
                    ? "Reading exchange status…"
                    : exchangeStatus.exchange_active
                      ? "Exchange active"
                      : "Exchange paused"}
                </span>
                <span className="inline-flex items-center rounded-full border border-[var(--ph-border-panel)] bg-[var(--ph-raised)] px-2.5 py-1 font-mono text-[var(--ph-secondary)]">
                  {exchangeStatus?.network ?? "stellar testnet"}
                </span>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-semibold ${
                    exchangeStatus?.oracle_health_ok
                      ? "border-[var(--ph-up)]/30 text-[var(--ph-profit)]"
                      : "border-[var(--ph-border-panel)] text-[var(--ph-muted)]"
                  }`}
                >
                  OracleGuard{" "}
                  {exchangeStatus?.oracle_health_ok == null
                    ? "—"
                    : exchangeStatus.oracle_health_ok
                      ? "healthy"
                      : "check"}
                </span>
              </div>
            </div>

            {exchangeStatus?.oracle_note && (
              <p className="text-xs text-[var(--ph-muted)] leading-relaxed max-w-3xl">
                {exchangeStatus.oracle_note}
              </p>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
              {onChainContracts.map((c) => (
                <div
                  key={c.name}
                  className="rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border)] p-4 flex items-start justify-between gap-3 min-w-0"
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-[var(--ph-text)]">{c.name}</div>
                    <p className="text-[11px] text-[var(--ph-dim)] mt-0.5">{c.role}</p>
                    <code className="text-[11px] font-mono text-[var(--ph-secondary)] block mt-2 break-all">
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
                      className="inline-flex items-center gap-1 p-1.5 rounded-md bg-[var(--ph-surface)] border border-[var(--ph-border)] hover:border-[var(--ph-border-button)] text-[11px] font-semibold text-[var(--ph-text)] transition"
                    >
                      Expert <ExternalLink className="h-3.5 w-3.5 text-[var(--ph-dim)]" />
                    </a>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section id="faq" className="border-b border-[var(--ph-border)] bg-[var(--ph-bg)]">
          <div className="max-w-3xl mx-auto px-4 sm:px-6 py-14 lg:py-16 space-y-6">
            <div className="space-y-1.5">
              <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight">Before you start</h2>
              <p className="text-sm text-[var(--ph-muted)]">
                Plain answers to the questions traders ask first.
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
                  Ready to trade the curve?
                </h2>
                <p className="text-sm text-[var(--ph-muted)]">
                  Passkey or guest demo. Drag a curve or tap Up/Down—settlement runs on Stellar.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3 shrink-0">
                <Link
                  href="/docs"
                  className="px-5 py-3 rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border-panel)] text-sm font-semibold hover:border-[var(--ph-border-button)] transition"
                >
                  Read Docs
                </Link>
                <Link
                  href="/trade"
                  className="inline-flex items-center gap-2 px-6 py-3 rounded-lg bg-[var(--ph-primary)] text-[var(--ph-on-primary)] text-sm font-bold hover:opacity-90 transition"
                >
                  Launch App <ArrowRight className="h-4 w-4" />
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
                Short-horizon crypto markets on Stellar Testnet—curve convictions and Up/Down books, passkey sign-in,
                and USDC you can verify on-chain.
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
                {onChainContracts.map((c) => (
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
            <div className="flex flex-wrap items-center gap-3">
              <Link href="/trade" className="font-semibold text-[var(--ph-secondary)] hover:text-[var(--ph-text)]">
                App
              </Link>
              <Link href="/docs" className="font-semibold text-[var(--ph-secondary)] hover:text-[var(--ph-text)]">
                Docs
              </Link>
              <a
                href={GITHUB_URL}
                target="_blank"
                rel="noreferrer"
                className="font-semibold text-[var(--ph-secondary)] hover:text-[var(--ph-text)] inline-flex items-center gap-1"
              >
                GitHub <ArrowUpRight className="h-3 w-3 opacity-60" />
              </a>
              <a
                href={X_URL}
                target="_blank"
                rel="noreferrer"
                className="font-semibold text-[var(--ph-secondary)] hover:text-[var(--ph-text)] inline-flex items-center gap-1"
              >
                X <ArrowUpRight className="h-3 w-3 opacity-60" />
              </a>
              {renderThemeToggle()}
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
