"use client";

import { Suspense, useState } from "react";
import { SiteLink as Link } from "@/components/SiteLink";
import { usePathname, useSearchParams } from "next/navigation";
import {
  Bell,
  Compass,
  ExternalLink,
  Flame,
  Gift,
  Home,
  Layers,
  LogOut,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Star,
  Sun,
  Trophy,
  User,
  Wallet,
  X,
} from "lucide-react";
import { resolveSiteHref } from "@/lib/host-routing";
import { useSiteHost } from "@/components/HostProvider";
import { useQuery } from "@tanstack/react-query";
import { d5Api } from "@/lib/api";
import { useD5Store } from "@/lib/store";
import { DepositModal, PasskeyLoginModal, SearchMarketsModal } from "./Modals";
import { formatShortAddress } from "@/lib/passkey";
import { buildTradeHref, parseTradeMode } from "@/lib/trade-routing";

type SideTab = "trade" | "watchlist" | "leaderboard" | "feed";

const ASSET_BADGE_COLORS: Record<string, string> = {
  BTC: "bg-[#f7931a]/15 text-[#f7931a] border-[#f7931a]/30",
  ETH: "bg-[#627eea]/15 text-[#7c94ff] border-[#627eea]/30",
  SOL: "bg-[#14f195]/15 text-[#14f195] border-[#14f195]/30",
  XLM: "bg-[#5b9dff]/15 text-[#5b9dff] border-[#5b9dff]/30",
};

function formatCompactPrice(val: number, symbol: string): string {
  if (!Number.isFinite(val) || val <= 0) return "—";
  const dec = symbol === "XLM" ? 4 : 2;
  return val.toLocaleString("en-US", {
    minimumFractionDigits: dec,
    maximumFractionDigits: dec,
  });
}

function SidebarSparkline({
  symbol,
  points,
  baseline,
  isUp,
}: {
  symbol: string;
  points: number[];
  baseline: number;
  isUp: boolean;
}) {
  const width = 260;
  const height = 34;
  const padY = 4;

  const series =
    points.length >= 4
      ? points.slice(-28)
      : (() => {
          const base = baseline > 0 ? baseline : 100;
          const seed = symbol
            .split("")
            .reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
          return Array.from({ length: 16 }, (_, i) => {
            const wave = Math.sin((i + seed) * 0.65) * 0.0005;
            const drift = (isUp ? 1 : -1) * (i / 15) * 0.0004;
            return base * (1 + wave + drift);
          });
        })();

  const allVals = baseline > 0 ? [...series, baseline] : series;
  const minVal = Math.min(...allVals);
  const maxVal = Math.max(...allVals);
  const span = Math.max(maxVal - minVal, Math.max(1e-6, minVal * 0.0003));
  const toY = (v: number) =>
    height - padY - ((v - minVal) / span) * (height - padY * 2);

  const coords = series.map((v, i) => ({
    x: (i / Math.max(1, series.length - 1)) * (width - 6) + 3,
    y: toY(v),
  }));

  const linePath = coords
    .map((pt, i) => `${i === 0 ? "M" : "L"}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`)
    .join(" ");
  const areaPath = `${linePath} L${coords[coords.length - 1]!.x.toFixed(1)},${height} L${coords[0]!.x.toFixed(1)},${height} Z`;
  const lastPt = coords[coords.length - 1]!;
  const stroke = isUp ? "var(--ph-up)" : "var(--ph-down)";
  const gradId = `sb-grad-${symbol.replace(/[^a-zA-Z0-9]/g, "")}`;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="w-full h-8 overflow-visible"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity="0.25" />
          <stop offset="100%" stopColor={stroke} stopOpacity="0.0" />
        </linearGradient>
      </defs>
      {baseline > 0 && (
        <line
          x1={0}
          y1={toY(baseline)}
          x2={width}
          y2={toY(baseline)}
          stroke="var(--ph-dim)"
          strokeOpacity="0.3"
          strokeDasharray="3 3"
          strokeWidth="0.9"
        />
      )}
      <path d={areaPath} fill={`url(#${gradId})`} />
      <path
        d={linePath}
        fill="none"
        stroke={stroke}
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx={lastPt.x} cy={lastPt.y} r="2.75" fill={stroke} />
      <circle cx={lastPt.x} cy={lastPt.y} r="6" fill={stroke} fillOpacity="0.2" />
    </svg>
  );
}

function AppShellInner({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const siteHost = useSiteHost();
  const landingHref = resolveSiteHref("/", siteHost);
  const landingIsExternal = landingHref.startsWith("http");
  const tradeMode = parseTradeMode(searchParams.get("mode"));
  const isStandalone = pathname === "/" || pathname.startsWith("/docs");

  const user = useD5Store((s) => s.user);
  const authReady = useD5Store((s) => s.authReady);
  const isLivePasskeyAccount =
    user?.account_kind === "passkey" ||
    user?.account_kind === "smart-account" ||
    user?.stellar_address.startsWith("C");
  const hasSmartAccount = Boolean(
    user &&
      (user.account_kind === "smart-account" || user.stellar_address.startsWith("C")),
  );
  const token = useD5Store((s) => s.token);
  const theme = useD5Store((s) => s.theme);
  const setTheme = useD5Store((s) => s.setTheme);
  const setAuth = useD5Store((s) => s.setAuth);
  const wsOnline = useD5Store((s) => s.wsOnline);
  const series = useD5Store((s) => s.series);
  const markets = useD5Store((s) => s.markets);
  const livePrices = useD5Store((s) => s.livePrices);
  const priceSeriesBuffer = useD5Store((s) => s.priceSeriesBuffer);
  const watchlist = useD5Store((s) => s.watchlist);
  const toggleWatchlist = useD5Store((s) => s.toggleWatchlist);
  const feedTakes = useD5Store((s) => s.feedTakes);
  const feedTrades = useD5Store((s) => s.feedTrades);
  const notifications = useD5Store((s) => s.notifications);
  const markAllNotificationsRead = useD5Store((s) => s.markAllNotificationsRead);
  const toasts = useD5Store((s) => s.toasts);
  const dismissToast = useD5Store((s) => s.dismissToast);

  const setLoginModalOpen = useD5Store((s) => s.setLoginModalOpen);
  const setSearchModalOpen = useD5Store((s) => s.setSearchModalOpen);
  const setDepositModalOpen = useD5Store((s) => s.setDepositModalOpen);

  const [sideTab, setSideTab] = useState<SideTab>("trade");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useState(328);
  const [boardMode, setBoardMode] = useState<"pnl" | "elo">("pnl");
  const [tradeChip, setTradeChip] = useState<"all" | "crypto">("all");
  const [avatarOpen, setAvatarOpen] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);

  const { data: sideBoardData } = useQuery({
    queryKey: ["sidebar-leaderboard", boardMode],
    queryFn: () => d5Api.getLeaderboard(boardMode),
    enabled: !isStandalone && sideTab === "leaderboard",
    refetchInterval: 15_000,
  });

  const { data: vaultInfo, isError: vaultInfoError } = useQuery({
    queryKey: ["vault", user?.user_id],
    queryFn: () => d5Api.getVault(token!),
    enabled: Boolean(token && hasSmartAccount),
    staleTime: 5_000,
    refetchInterval: 15_000,
  });

  const vaultBalanceText = vaultInfoError
    ? "Unavailable"
    : vaultInfo
      ? `$${vaultInfo.vault_available ?? "Unavailable"}`
      : "Checking…";
  const walletBalanceText = vaultInfoError
    ? "Unavailable"
    : vaultInfo
      ? `$${vaultInfo.wallet_usdc ?? "Unavailable"}`
      : "Checking…";

  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = sidebarWidth;
    const onMove = (ev: MouseEvent) => {
      const next = Math.min(420, Math.max(276, startW + (ev.clientX - startX)));
      setSidebarWidth(next);
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const unreadCount = notifications.filter((n) => !n.read).length;

  const uniqueAssets = Array.from(
    new Map(series.map((s) => [s.symbol, s])).values(),
  ).filter((s) => tradeChip === "all" || s.category === tradeChip);

  const tapeSymbols = ["BTC", "ETH", "SOL", "XLM"];

  const renderAssetSparkCard = (
    symbol: string,
    name: string,
    seriesTicker: string,
    onNavigate?: () => void,
  ) => {
    const tick = livePrices[symbol];
    const openMkt = markets.find((m) => m.symbol === symbol && m.status === "open");
    const pts = (priceSeriesBuffer[symbol] ?? []).map((p) => p.value);
    const currentVal = Number(
      tick?.price ?? tick?.twap_60s ?? openMkt?.current_price ?? openMkt?.price_to_beat ?? 0,
    );
    const baseline = Number(openMkt?.price_to_beat ?? pts[0] ?? currentVal);
    const deltaPct = baseline > 0 ? ((currentVal - baseline) / baseline) * 100 : 0;
    const isUp = deltaPct >= 0;
    const starred = watchlist.includes(symbol);
    const isActive =
      pathname === `/trade/${seriesTicker}` ||
      (pathname === "/trade" && symbol === "BTC") ||
      pathname.toLowerCase().includes(`/trade/${symbol.toLowerCase()}-`);
    const badgeCls =
      ASSET_BADGE_COLORS[symbol] ?? "bg-[var(--ph-raised)] text-[var(--ph-text)] border-[var(--ph-border)]";

    return (
      <div
        key={seriesTicker}
        className={`group rounded-xl border p-2.5 transition ${
          isActive
            ? "bg-[var(--ph-raised)] border-[var(--ph-border-button)] shadow-xs"
            : "bg-[var(--ph-raised)]/55 border-[var(--ph-border)] hover:border-[var(--ph-border-panel)] hover:bg-[var(--ph-raised)]"
        }`}
      >
        <div className="flex items-start justify-between gap-2 mb-1.5">
          <Link
            href={buildTradeHref(seriesTicker, tradeMode)}
            onClick={onNavigate}
            className="flex items-center gap-2.5 min-w-0 flex-1"
          >
            <div
              className={`h-8 w-8 rounded-lg border flex items-center justify-center text-[10px] font-bold shrink-0 ${badgeCls}`}
            >
              {symbol.slice(0, 3)}
            </div>
            <div className="min-w-0">
              <div className="text-xs font-bold leading-tight truncate">{symbol}</div>
              <div className="text-[11px] text-[var(--ph-dim)] truncate">{name}</div>
            </div>
          </Link>

          <div className="flex items-start gap-1.5 shrink-0">
            <Link
              href={buildTradeHref(seriesTicker, tradeMode)}
              onClick={onNavigate}
              className="text-right tabular-nums"
            >
              <div className="text-xs font-bold leading-tight">
                ${formatCompactPrice(currentVal, symbol)}
              </div>
              <div
                className={`text-[10px] font-semibold mt-0.5 ${
                  isUp ? "text-[var(--ph-profit)]" : "text-[var(--ph-loss)]"
                }`}
              >
                {isUp ? "▲" : "▼"} {Math.abs(deltaPct).toFixed(2)}%
              </div>
            </Link>
            <button
              type="button"
              onClick={() => toggleWatchlist(symbol)}
              className={`p-0.5 rounded transition ${
                starred
                  ? "text-[var(--ph-star)]"
                  : "text-[var(--ph-faint)] opacity-0 group-hover:opacity-100"
              }`}
              title={starred ? "Remove from Watchlist" : "Add to Watchlist"}
              aria-label="Toggle watchlist"
            >
              <Star className="h-3 w-3" fill={starred ? "currentColor" : "none"} />
            </button>
          </div>
        </div>

        <Link href={buildTradeHref(seriesTicker, tradeMode)} onClick={onNavigate} className="block">
          <SidebarSparkline
            symbol={symbol}
            points={pts}
            baseline={baseline}
            isUp={isUp}
          />
        </Link>
      </div>
    );
  };

  const renderSidebarBody = (onNavigate?: () => void, showCollapseBtn = false) => (
    <>
      <Link
        href={landingHref}
        onClick={onNavigate}
        className="mx-2.5 mt-2.5 flex items-center gap-2 px-2.5 py-2 rounded-xl border border-[var(--ph-border-panel)] bg-[var(--ph-raised)]/50 text-[11px] font-semibold text-[var(--ph-secondary)] hover:text-[var(--ph-text)] hover:border-[var(--ph-border-button)] transition shrink-0"
      >
        <Home className="h-3.5 w-3.5 shrink-0" />
        <span>Home</span>
        {landingIsExternal && (
          <ExternalLink className="h-3 w-3 ml-auto shrink-0 opacity-50" aria-hidden />
        )}
      </Link>

      {/* Sidebar Shell Tab Bar + Collapse Toggle */}
      <div className="flex items-center justify-between px-2.5 h-11 border-b border-[var(--ph-border)] shrink-0">
        <div className="flex items-center gap-1">
          {(
            [
              ["trade", "Trade"],
              ["watchlist", "Watchlist"],
              ["leaderboard", "Boards"],
              ["feed", "Feed"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSideTab(id)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition ${
                sideTab === id
                  ? "bg-[var(--ph-active)] text-[var(--ph-text)]"
                  : "text-[var(--ph-dim)] hover:text-[var(--ph-text)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {showCollapseBtn && (
          <button
            type="button"
            onClick={() => setSidebarCollapsed(true)}
            className="p-1.5 rounded-lg text-[var(--ph-dim)] hover:text-[var(--ph-text)] hover:bg-[var(--ph-hover)] transition"
            title="Hide side panel"
            aria-label="Hide side panel"
          >
            <PanelLeftClose className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto p-2.5 space-y-2.5">
        {sideTab === "trade" && (
          <>
            <div className="flex items-center gap-1 pb-0.5 overflow-x-auto">
              {(["all", "crypto"] as const).map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setTradeChip(c)}
                  className={`px-2 py-1 rounded-lg text-[11px] font-medium capitalize shrink-0 transition ${
                    tradeChip === c
                      ? "bg-[var(--ph-active)] text-[var(--ph-text)]"
                      : "text-[var(--ph-dim)] hover:text-[var(--ph-text)]"
                  }`}
                >
                  {c === "all" ? "All" : c}
                </button>
              ))}
            </div>
            <div className="space-y-2">
              {uniqueAssets.map((asset) =>
                renderAssetSparkCard(asset.symbol, asset.name, asset.series_ticker, onNavigate),
              )}
            </div>
          </>
        )}

        {sideTab === "watchlist" && (
          <>
            {watchlist.length === 0 ? (
              <p className="text-xs text-[var(--ph-dim)] p-4 text-center">
                Star any market card in Trade to pin its performance sparkline here.
              </p>
            ) : (
              <div className="space-y-2">
                {watchlist.map((sym) => {
                  const s = series.find((x) => x.symbol === sym);
                  if (!s) return null;
                  return renderAssetSparkCard(s.symbol, s.name, s.series_ticker, onNavigate);
                })}
              </div>
            )}
          </>
        )}

        {sideTab === "feed" && (
          <div className="space-y-2">
            {feedTakes.map((take) => (
              <Link
                key={take.take_id}
                href={buildTradeHref(take.series_ticker, tradeMode)}
                onClick={onNavigate}
                className={`block p-2.5 rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border)] border-l-2 ${
                  take.outcome === "up" ? "border-l-[var(--ph-up)]" : "border-l-[var(--ph-down)]"
                } hover:border-[var(--ph-border-panel)] transition`}
              >
                <div className="flex items-center justify-between text-[11px] mb-1">
                  <span className="font-semibold flex items-center gap-1.5">
                    {take.username}
                    {take.is_demo && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--ph-warn)]/15 text-[var(--ph-warn)] font-semibold">
                        Demo
                      </span>
                    )}
                  </span>
                  <span className="text-[var(--ph-dim)]">{take.elo_tier}</span>
                </div>
                <div className="flex items-center gap-1.5 text-xs mb-1">
                  <span
                    className={
                      take.outcome === "up"
                        ? "text-[var(--ph-profit)] font-semibold"
                        : "text-[var(--ph-loss)] font-semibold"
                    }
                  >
                    {take.outcome === "up" ? "▲ Up" : "▼ Down"}
                  </span>
                  <span className="text-[var(--ph-muted)]">
                    ${take.amount} @ {Math.round(Number(take.entry_price) * 100)}¢
                  </span>
                  {take.is_hot_take && (
                    <span className="inline-flex items-center gap-0.5 text-[10px] text-[var(--ph-warn)]">
                      <Flame className="h-3 w-3" /> Hot
                    </span>
                  )}
                </div>
                {take.body && (
                  <p className="text-xs text-[var(--ph-secondary)] line-clamp-2">{take.body}</p>
                )}
              </Link>
            ))}
            {feedTrades.slice(0, 12).map((t) => {
              const m = markets.find((x) => x.ticker === t.market_ticker);
              return (
                <Link
                  key={t.trade_id}
                  href={buildTradeHref(m?.series_ticker ?? "btc-5m", tradeMode)}
                  onClick={onNavigate}
                  className={`block px-2.5 py-2 rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border)] border-l-2 ${
                    t.outcome === "up" ? "border-l-[var(--ph-up)]" : "border-l-[var(--ph-down)]"
                  } hover:bg-[var(--ph-hover)] text-xs`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-medium flex items-center gap-1.5">
                      {m?.symbol ?? t.market_ticker}
                      {t.is_demo && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--ph-warn)]/15 text-[var(--ph-warn)] font-semibold">
                          Demo
                        </span>
                      )}
                    </span>
                    <span
                      className={
                        t.outcome === "up" ? "text-[var(--ph-profit)]" : "text-[var(--ph-loss)]"
                      }
                    >
                      {t.outcome === "up" ? "▲" : "▼"} {t.count} @ {Math.round(Number(t.price) * 100)}¢
                    </span>
                  </div>
                </Link>
              );
            })}
            {feedTakes.length === 0 && feedTrades.length === 0 && (
              <p className="text-xs text-[var(--ph-dim)] text-center py-6">
                Every fill and take lands here live.
              </p>
            )}
            <Link
              href="/feed"
              onClick={onNavigate}
              className="block text-center text-xs text-[var(--ph-accent)] hover:underline py-1"
            >
              Open full feed →
            </Link>
          </div>
        )}

        {sideTab === "leaderboard" && (
          <div className="space-y-3 p-0.5">
            <Link
              href="/leaderboard"
              onClick={onNavigate}
              className="block p-3 rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border-panel)]"
            >
              <div className="flex items-center justify-between text-xs font-semibold mb-1">
                <span className="flex items-center gap-1.5">
                  <Trophy className="h-3.5 w-3.5 text-[var(--ph-warn)]" /> 7-day sliding ROI
                </span>
                <span className="text-[10px] px-1.5 py-0.5 rounded-full border border-[var(--ph-up)]/30 bg-[var(--ph-up)]/10 text-[var(--ph-profit)]">
                  LIVE
                </span>
              </div>
              <div className="text-[11px] text-[var(--ph-muted)]">
                Demo-cash ROI from settled windows in the last 7 days · No cash prizes
              </div>
            </Link>

            <div className="flex items-center gap-1.5">
              {(["pnl", "elo"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setBoardMode(m)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold uppercase ${
                    boardMode === m
                      ? "bg-[var(--ph-active)] text-[var(--ph-text)]"
                      : "text-[var(--ph-dim)] hover:text-[var(--ph-text)]"
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>

            <div className="space-y-1.5">
              {(sideBoardData?.leaderboard ?? []).slice(0, 10).map((r) => (
                <div
                  key={r.user_id}
                  className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-[var(--ph-raised)] border border-[var(--ph-border)] text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-4 text-[11px] font-bold text-[var(--ph-dim)] tabular-nums">
                      {r.rank}
                    </span>
                    <span className="truncate font-medium">{r.username}</span>
                  </div>
                  <span className="tabular-nums font-semibold text-[var(--ph-profit)]">
                    {boardMode === "elo" ? `${r.elo}` : `$${r.pnl}`}
                  </span>
                </div>
              ))}
            </div>

            <Link
              href="/leaderboard"
              onClick={onNavigate}
              className="block text-center text-xs text-[var(--ph-accent)] hover:underline py-1"
            >
              Full board →
            </Link>
          </div>
        )}
      </div>

      {/* Compact Shell Footer Links */}
      <div className="px-2.5 py-2 border-t border-[var(--ph-border)] bg-[var(--ph-raised)]/60 flex items-center justify-between gap-1 text-[11px] shrink-0">
        <Link
          href="/explore"
          onClick={onNavigate}
          className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg font-medium transition ${
            pathname === "/explore"
              ? "bg-[var(--ph-active)] text-[var(--ph-text)]"
              : "text-[var(--ph-muted)] hover:bg-[var(--ph-hover)] hover:text-[var(--ph-text)]"
          }`}
        >
          <Layers className="h-3.5 w-3.5" /> Browse
        </Link>
        <Link
          href="/portfolio"
          onClick={onNavigate}
          className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg font-medium transition ${
            pathname === "/portfolio"
              ? "bg-[var(--ph-active)] text-[var(--ph-text)]"
              : "text-[var(--ph-muted)] hover:bg-[var(--ph-hover)] hover:text-[var(--ph-text)]"
          }`}
        >
          <Wallet className="h-3.5 w-3.5" /> Portfolio · x402
        </Link>
      </div>
    </>
  );

  const toastOverlay = (
    <div className="fixed bottom-[calc(5.25rem+env(safe-area-inset-bottom))] lg:bottom-12 right-4 z-50 flex flex-col gap-2 max-w-xs w-full pointer-events-none">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`pointer-events-auto rounded-xl bg-[var(--ph-surface)] border px-3.5 py-2.5 shadow-2xl flex items-start justify-between gap-2 text-xs ${
            t.tone === "up"
              ? "border-[var(--ph-up)]/50"
              : t.tone === "down"
                ? "border-[var(--ph-down)]/50"
                : t.tone === "boost"
                  ? "border-[var(--ph-boost)]/60"
                  : "border-[var(--ph-border-panel)]"
          }`}
        >
          <div>
            <div className="font-semibold">{t.title}</div>
            {t.detail && <div className="text-[11px] text-[var(--ph-dim)] mt-0.5">{t.detail}</div>}
          </div>
          <button
            type="button"
            onClick={() => dismissToast(t.id)}
            className="text-[var(--ph-dim)] hover:text-[var(--ph-text)] p-0.5"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  );

  if (isStandalone) {
    return (
      <div className="min-h-screen flex flex-col bg-[var(--ph-bg)] text-[var(--ph-text)]">
        {children}
        {toastOverlay}
        <PasskeyLoginModal />
        <SearchMarketsModal />
        <DepositModal />
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-[var(--ph-bg)] text-[var(--ph-text)]">
      {/* Crisp 56px Top Header */}
      <header className="sticky top-0 z-40 h-14 border-b border-[var(--ph-border)] bg-[var(--ph-bg)]/95 backdrop-blur px-3 lg:px-5 flex items-center justify-between gap-3 min-w-0">
        <div className="flex items-center gap-2.5 shrink-0 min-w-0">
          {sidebarCollapsed && (
            <button
              type="button"
              onClick={() => setSidebarCollapsed(false)}
              className="hidden lg:inline-flex p-1.5 rounded-lg bg-[var(--ph-surface)] border border-[var(--ph-border)] text-[var(--ph-muted)] hover:text-[var(--ph-text)]"
              title="Show side panel"
              aria-label="Show side panel"
            >
              <PanelLeftOpen className="h-4 w-4" />
            </button>
          )}

          <Link
            href={landingHref}
            className="flex items-center gap-2 font-bold tracking-tight text-base min-w-0 hover:opacity-90 transition"
            title="Back to d5markets home"
          >
            <span className="h-7 w-7 rounded-lg bg-[var(--ph-primary)] text-[var(--ph-on-primary)] flex items-center justify-center text-xs font-black">
              d5
            </span>
            <span>d5markets</span>
          </Link>

          <span className="hidden xl:inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-[var(--ph-surface)] border border-[var(--ph-border)] text-[var(--ph-muted)]">
            Stellar Testnet
          </span>
        </div>

        <nav className="hidden xl:flex items-center gap-1 text-[12px] font-medium">
          {(
            [
              [buildTradeHref("btc-5m", tradeMode), "Trade"],
              ["/feed", "Feed"],
              ["/leaderboard", "Boards"],
              ["/portfolio", "Portfolio"],
              ["/docs", "Docs"],
            ] as const
          ).map(([href, label]) => {
            const active =
              label === "Trade" ? pathname.startsWith("/trade") : pathname === href || pathname.startsWith(`${href}/`);
            return (
              <Link
                key={href}
                href={href}
                className={`px-2.5 py-1.5 rounded-lg transition ${
                  active
                    ? "bg-[var(--ph-active)] text-[var(--ph-text)]"
                    : "text-[var(--ph-muted)] hover:text-[var(--ph-text)] hover:bg-[var(--ph-hover)]"
                }`}
              >
                {label}
              </Link>
            );
          })}
        </nav>

        {/* Centered Search Trigger */}
        <button
          type="button"
          onClick={() => setSearchModalOpen(true)}
          className="hidden md:flex items-center gap-2 flex-1 max-w-sm rounded-lg bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] px-3 py-1.5 text-xs text-[var(--ph-dim)] hover:border-[var(--ph-border-button)] transition"
        >
          <Search className="h-3.5 w-3.5 shrink-0" />
          <span className="flex-1 text-left truncate">Search markets…</span>
          <kbd className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--ph-raised)] border border-[var(--ph-border)]">
            ⌘K
          </kbd>
        </button>

        {/* Right User Controls */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            className="hidden lg:inline-flex p-2 rounded-xl bg-[var(--ph-surface)] border border-[var(--ph-border)] hover:border-[var(--ph-border-button)] text-[var(--ph-muted)] hover:text-[var(--ph-text)] transition"
            title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            aria-label="Toggle theme"
          >
            {theme === "dark" ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          </button>

          {!authReady ? (
            <div
              className="h-8 w-24 rounded-xl bg-[var(--ph-surface)] border border-[var(--ph-border)]"
              aria-hidden="true"
            />
          ) : user ? (
            <>
              <Link
                href="/portfolio"
                className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-[var(--ph-surface)] border border-[var(--ph-border)] text-xs"
                title={
                  isLivePasskeyAccount
                    ? "Creator reputation points; trade credit is guest-demo only"
                    : "Creator rewards: 500 pts = $5.00 demo trade credit"
                }
              >
                <Gift className="h-3.5 w-3.5 text-[var(--ph-boost)]" />
                <span className="tabular-nums font-medium">{user.reward_points} pts</span>
              </Link>

              <div className="relative hidden lg:block">
                <button
                  type="button"
                  onClick={() => {
                    const next = !bellOpen;
                    setBellOpen(next);
                    if (next) markAllNotificationsRead();
                  }}
                  className="relative p-2 rounded-xl bg-[var(--ph-surface)] border border-[var(--ph-border)] hover:border-[var(--ph-border-button)] text-[var(--ph-muted)]"
                  aria-label="Notifications"
                >
                  <Bell className="h-3.5 w-3.5" />
                  {unreadCount > 0 && (
                    <span className="absolute -top-1 -right-1 h-4 min-w-4 px-1 rounded-full bg-[var(--ph-down)] text-white text-[9px] font-bold flex items-center justify-center">
                      {unreadCount > 99 ? "99+" : unreadCount}
                    </span>
                  )}
                </button>

                {bellOpen && (
                  <div
                    className="absolute right-0 mt-2 w-80 rounded-2xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] p-3 shadow-2xl z-50"
                    onMouseLeave={() => setBellOpen(false)}
                  >
                    <div className="text-xs font-semibold mb-2 pb-2 border-b border-[var(--ph-border)]">
                      Notifications
                    </div>
                    {notifications.length === 0 ? (
                      <div className="py-6 text-center text-xs text-[var(--ph-dim)]">
                        Nothing yet. Fills, settled windows, and credits land here.
                      </div>
                    ) : (
                      <div className="space-y-2 max-h-72 overflow-y-auto">
                        {notifications.slice(0, 20).map((n) => (
                          <div
                            key={n.id}
                            className="rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border)] p-2.5 text-xs"
                          >
                            <div className="font-semibold">{n.title}</div>
                            <div className="text-[11px] text-[var(--ph-dim)] mt-0.5">{n.detail}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => setDepositModalOpen(true)}
                className="px-2.5 py-1.5 rounded-lg bg-[var(--ph-surface)] border border-[var(--ph-border)] hover:border-[var(--ph-border-button)] text-xs flex items-center gap-2 transition"
                aria-label={
                  hasSmartAccount
                    ? `D5Vault balance ${vaultBalanceText}. Wallet balance ${walletBalanceText}. Open deposit options.`
                    : "Open balance and deposit options"
                }
                title={
                  isLivePasskeyAccount
                    ? "D5Vault USDC is used for trading. Wallet USDC must be deposited into D5Vault first."
                    : "Demo cash available to trade"
                }
              >
                {hasSmartAccount ? (
                  <span className="grid grid-cols-[auto_auto] items-center gap-x-2 gap-y-1 leading-none">
                    <span className="text-[9px] uppercase tracking-wider text-[var(--ph-dim)]">
                      D5Vault balance
                    </span>
                    <span className="text-[10px] font-semibold text-[var(--ph-profit)] tabular-nums">
                      {vaultBalanceText}
                    </span>
                    <span className="text-[9px] uppercase tracking-wider text-[var(--ph-muted)]">
                      Wallet balance
                    </span>
                    <span className="text-[10px] font-semibold text-[var(--ph-muted)] tabular-nums">
                      {walletBalanceText}
                    </span>
                  </span>
                ) : (
                  <span className="flex flex-col items-start leading-none">
                    <span className="text-[9px] uppercase tracking-wider text-[var(--ph-dim)]">
                      {isLivePasskeyAccount ? "D5Vault · to trade" : "Demo cash"}
                    </span>
                    <span className="font-semibold text-[var(--ph-profit)] tabular-nums mt-0.5">
                      ${user.buying_power}
                    </span>
                  </span>
                )}
              </button>

              {Number(user.trade_credit) > 0 && (
                <Link
                  href="/portfolio"
                  className="hidden sm:flex px-2.5 py-1.5 rounded-xl bg-[var(--ph-accent)]/10 border border-[var(--ph-accent)]/30 text-xs items-center gap-1.5"
                  title="Trade credit = used before your cash; keep the profit"
                >
                  <span className="text-[var(--ph-accent)]">Credit</span>
                  <span className="font-semibold text-[var(--ph-accent)] tabular-nums">
                    ${user.trade_credit}
                  </span>
                </Link>
              )}

              {!isLivePasskeyAccount && (
                <Link
                  href="/portfolio"
                  className="hidden md:flex px-2.5 py-1.5 rounded-xl bg-[var(--ph-surface)] border border-[var(--ph-border)] text-xs items-center gap-1.5 hover:border-[var(--ph-border-button)]"
                >
                  <span className="text-[var(--ph-dim)]">Portfolio</span>
                  <span className="font-semibold tabular-nums">${user.cash}</span>
                </Link>
              )}

              <div className="relative hidden lg:block">
                <button
                  type="button"
                  onClick={() => setAvatarOpen(!avatarOpen)}
                  className="flex items-center gap-2 pl-1.5 pr-2.5 py-1 rounded-xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] hover:border-[var(--ph-border-button)] text-xs"
                >
                  <span className="h-6 w-6 rounded-full bg-[var(--ph-up)]/20 text-[var(--ph-up)] flex items-center justify-center font-bold text-[11px]">
                    {user.username.slice(0, 2).toUpperCase()}
                  </span>
                  <span className="hidden sm:inline font-medium">{user.username}</span>
                </button>

                {avatarOpen && (
                  <div
                    className="absolute right-0 mt-2 w-56 rounded-2xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] p-2 shadow-2xl z-50"
                    onMouseLeave={() => setAvatarOpen(false)}
                  >
                    <div className="px-3 py-2 border-b border-[var(--ph-border)] mb-1">
                      <div className="text-xs font-semibold">{user.username}</div>
                      <div className="text-[11px] font-mono text-[var(--ph-dim)]">
                        {formatShortAddress(user.stellar_address)} · {user.elo_tier}
                      </div>
                    </div>
                    <Link
                      href="/portfolio"
                      onClick={() => setAvatarOpen(false)}
                      className="flex items-center gap-2 px-3 py-2 rounded-lg text-xs hover:bg-[var(--ph-hover)]"
                    >
                      <User className="h-3.5 w-3.5" /> Profile &amp; API Keys
                    </Link>
                    <Link
                      href={landingHref}
                      onClick={() => setAvatarOpen(false)}
                      className="flex items-center gap-2 px-3 py-2 rounded-lg text-xs hover:bg-[var(--ph-hover)]"
                    >
                      <Home className="h-3.5 w-3.5" /> Home / Landing
                      {landingIsExternal && (
                        <ExternalLink className="h-3 w-3 ml-auto opacity-50" aria-hidden />
                      )}
                    </Link>
                    <button
                      type="button"
                      onClick={() => {
                        if (token) void d5Api.revokeSession(token).catch(() => undefined);
                        void import("@/lib/smart-account")
                          .then(({ disconnectSmartAccount }) => disconnectSmartAccount())
                          .catch(() => undefined);
                        setAuth(null, null);
                        setAvatarOpen(false);
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs text-[var(--ph-down)] hover:bg-[var(--ph-hover)] text-left"
                    >
                      <LogOut className="h-3.5 w-3.5" /> Log out
                    </button>
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setLoginModalOpen(true)}
                className="min-h-11 px-4 py-1.5 rounded-xl bg-[var(--ph-primary)] text-[var(--ph-on-primary)] text-xs font-semibold hover:opacity-90 transition"
              >
                Login
              </button>
            </div>
          )}
        </div>
      </header>

      {/* Workspace Area: Floating Sidebar Shell + Main Terminal */}
      <div className="flex-1 flex min-w-0">
        {/* Desktop Floating Sidebar Shell */}
        {!sidebarCollapsed && (
          <div className="hidden lg:flex shrink-0 pl-3 pt-3 pb-10">
            <aside
              style={{ width: `${sidebarWidth}px` }}
              className="relative flex flex-col h-[calc(100vh-6.25rem)] sticky top-[4.25rem] rounded-2xl border border-[var(--ph-border-panel)] bg-[var(--ph-surface)] overflow-hidden"
            >
              {renderSidebarBody(undefined, true)}

              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize side panel"
                onMouseDown={startResize}
                onDoubleClick={() => setSidebarWidth(328)}
                title="Drag to resize · Double-click to reset"
                className="hidden xl:block absolute top-0 right-0 w-1.5 h-full cursor-col-resize hover:bg-[var(--ph-accent)]/40 transition"
              />
            </aside>
          </div>
        )}

        {/* Main Workspace */}
        <main className="flex-1 min-w-0 overflow-x-hidden pb-[calc(5.5rem+env(safe-area-inset-bottom))] lg:pb-12">{children}</main>
      </div>

      {/* Bottom Desktop Status Bar */}
      <footer className="hidden lg:flex fixed bottom-0 inset-x-0 z-30 h-8 border-t border-[var(--ph-border)] bg-[var(--ph-bg)]/95 backdrop-blur px-4 items-center justify-between text-[11px] text-[var(--ph-dim)]">
        <div className="flex items-center gap-2 shrink-0 pr-4">
          <span
            className={`h-2 w-2 rounded-full ${
              wsOnline ? "bg-[var(--ph-up)] animate-pulse" : "bg-[var(--ph-warn)]"
            }`}
          />
          <span>{wsOnline ? "Online · Stellar Testnet" : "Connecting…"}</span>
        </div>

        <div className="flex-1 overflow-hidden mx-4">
          <div className="animate-ticker gap-6">
            {[...tapeSymbols, ...tapeSymbols].map((sym, idx) => {
              const tick = livePrices[sym];
              const s = series.find((x) => x.symbol === sym);
              return (
                <Link
                  key={`${sym}-${idx}`}
                  href={buildTradeHref(s?.series_ticker ?? "btc-5m", tradeMode)}
                  className="inline-flex items-center gap-1.5 hover:text-[var(--ph-text)] tabular-nums"
                >
                  <span className="font-semibold text-[var(--ph-text)]">{sym}</span>
                  <span>${tick ? tick.price : "—"}</span>
                </Link>
              );
            })}
          </div>
        </div>

        <div className="flex items-center gap-3.5 shrink-0 pl-4">
          <Link href={landingHref} className="hover:text-[var(--ph-text)] inline-flex items-center gap-1">
            Home
            {landingIsExternal && <ExternalLink className="h-3 w-3 opacity-50" aria-hidden />}
          </Link>
          <Link href="/docs" className="hover:text-[var(--ph-text)]">
            Docs
          </Link>
          <Link href="/explore" className="hover:text-[var(--ph-text)]">
            Explore
          </Link>
          <Link href="/leaderboard" className="hover:text-[var(--ph-text)]">
            Leaderboard
          </Link>
          <Link href="/portfolio" className="hover:text-[var(--ph-text)]">
            Portfolio · x402
          </Link>
        </div>
      </footer>

      {/* Mobile Bottom Tab Bar — the only primary navigation below lg */}
      <nav
        data-mobile-tabbar
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 border-t border-[var(--ph-border-panel)] bg-[var(--ph-surface)]/95 backdrop-blur px-1 pt-1 pb-[max(0.35rem,env(safe-area-inset-bottom))] flex items-stretch justify-around"
      >
        {(
          [
            ["/explore", "Explore", Home, pathname === "/explore"],
            [buildTradeHref("btc-5m", tradeMode), "Trade", Compass, pathname.startsWith("/trade")],
            ["/feed", "Feed", Flame, pathname === "/feed"],
            ["/leaderboard", "Boards", Trophy, pathname === "/leaderboard"],
            ["/portfolio", "Wallet", Wallet, pathname === "/portfolio"],
          ] as const
        ).map(([href, label, Icon, active]) => (
          <Link
            key={label}
            href={href}
            className={`flex min-h-11 min-w-11 flex-1 flex-col items-center justify-center gap-0.5 text-[10px] px-1 ${
              active ? "text-[var(--ph-text)] font-semibold" : "text-[var(--ph-dim)]"
            }`}
          >
            <Icon className="h-5 w-5" />
            {label}
          </Link>
        ))}
      </nav>

      {toastOverlay}
      <PasskeyLoginModal />
      <SearchMarketsModal />
      <DepositModal />
    </div>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[var(--ph-bg)]" />}>
      <AppShellInner>{children}</AppShellInner>
    </Suspense>
  );
}
