"use client";

import { useEffect, useState } from "react";
import { SiteLink as Link } from "@/components/SiteLink";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronUp, Flame, Info, ShieldCheck, X } from "lucide-react";
import type { Outcome, PriceSource, SettlementSource } from "@d5markets/shared";
import { d5Api } from "@/lib/api";
import { useD5Store } from "@/lib/store";
import {
  buildTradeHref,
  parseTradeMode,
  resolveIntervalSwitch,
  type TradeMode,
} from "@/lib/trade-routing";
import { PriceChart } from "./PriceChart";
import { OrderTicket } from "./OrderTicket";
import { CurveMarketPanel } from "./CurveMarketPanel";

function formatCountdown(msLeft: number): string {
  const totalSec = Math.max(0, Math.floor(msLeft / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function priceSourceMeta(source: PriceSource | undefined): {
  label: string;
  title: string;
  className: string;
} {
  if (source === "reflector") {
    return {
      label: "Reflector SEP-40",
      title: "Live mark is the Reflector SEP-40 last price with no synthetic jitter.",
      className: "border-[var(--ph-profit)]/35 bg-[var(--ph-up)]/12 text-[var(--ph-profit)]",
    };
  }
  if (source === "spot-feed") {
    return {
      label: "Coinbase spot",
      title: "Reflector was unavailable, so the live mark is Coinbase spot.",
      className: "border-[var(--ph-accent)]/35 bg-[var(--ph-accent)]/12 text-[var(--ph-accent)]",
    };
  }
  return {
    label: "Feed pending",
    title: "Waiting for the first live price tick.",
    className: "border-[var(--ph-border-panel)] bg-[var(--ph-surface)] text-[var(--ph-dim)]",
  };
}

function settlementSourceMeta(source: SettlementSource | null | undefined): {
  label: string;
  title: string;
  className: string;
} | null {
  if (source === "oracle-guard") {
    return {
      label: "OracleGuard",
      title: "Strike or close used OracleGuard compute_window_price / get_window_price.",
      className: "border-[var(--ph-profit)]/35 bg-[var(--ph-up)]/12 text-[var(--ph-profit)]",
    };
  }
  if (source === "local-twap-fallback") {
    return {
      label: "Local TWAP fallback",
      title: "OracleGuard could not return a boundary price, so the API used a local 60s TWAP.",
      className: "border-[var(--ph-warn)]/35 bg-[var(--ph-warn)]/12 text-[var(--ph-warn)]",
    };
  }
  return null;
}

function SourceBadge({
  label,
  title,
  className,
}: {
  label: string;
  title: string;
  className: string;
}) {
  return (
    <span
      title={title}
      className={`inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-semibold tracking-wide ${className}`}
    >
      {label}
    </span>
  );
}

function OracleGuardPanel({
  status,
  liveSource,
  strikeSource,
  settlementSource,
  openTx,
  settleTx,
  openStatus,
  settleStatus,
}: {
  status:
    | {
        contract_id?: string;
        primary_oracle: string;
        secondary_oracle: string | null;
        max_staleness_secs?: number | null;
        max_deviation_bps?: number | null;
        window_secs?: number | null;
        min_samples?: number | null;
        lookback_records?: number | null;
        health_ok?: boolean;
        health_issues?: string[];
        deviation_guard_enabled: boolean;
        explorer_url?: string;
        note: string;
      }
    | undefined;
  liveSource: PriceSource | undefined;
  strikeSource: SettlementSource | null | undefined;
  settlementSource: SettlementSource | null | undefined;
  openTx: string | null;
  settleTx: string | null;
  openStatus: string | undefined;
  settleStatus: string | undefined;
}) {
  const healthOk = status?.health_ok === true;
  const healthPending = status?.health_ok === undefined;
  const liveLabel =
    liveSource === "reflector"
      ? "Reflector SEP-40"
      : liveSource === "spot-feed"
        ? "Coinbase spot fallback"
        : "Feed pending";
  const strikeLabel =
    strikeSource === "oracle-guard"
      ? "OracleGuard"
      : strikeSource === "local-twap-fallback"
        ? "Local TWAP fallback"
        : "Pending";
  const settleLabel =
    settlementSource === "oracle-guard"
      ? "OracleGuard"
      : settlementSource === "local-twap-fallback"
        ? "Local TWAP fallback"
        : "Pending";

  return (
    <div className="rounded-xl border border-[var(--ph-border-panel)] bg-[var(--ph-surface)] p-3 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold text-[var(--ph-text)]">
          <ShieldCheck className="h-3.5 w-3.5" />
          OracleGuard
        </div>
        <SourceBadge
          label={
            healthPending
              ? "Guard status pending"
              : healthOk
                ? "Guard healthy"
                : "Guard misconfigured"
          }
          title={status?.note ?? "Waiting for OracleGuard status."}
          className={
            healthPending
              ? "border-[var(--ph-border-panel)] bg-[var(--ph-surface)] text-[var(--ph-dim)]"
              : healthOk
                ? "border-[var(--ph-profit)]/35 bg-[var(--ph-up)]/12 text-[var(--ph-profit)]"
                : "border-[var(--ph-warn)]/35 bg-[var(--ph-warn)]/12 text-[var(--ph-warn)]"
          }
        />
      </div>
      <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
        <span>Live mark</span>
        <span className="text-[var(--ph-text)]">{liveLabel}</span>
        <span>Strike source</span>
        <span className="text-[var(--ph-text)]">{strikeLabel}</span>
        <span>Settlement source</span>
        <span className="text-[var(--ph-text)]">{settleLabel}</span>
        <span>On-chain open</span>
        <span className={openStatus === "failed" ? "text-[var(--ph-warn)]" : "text-[var(--ph-text)]"}>
          {openStatus ?? "pending"}
        </span>
        <span>On-chain settle</span>
        <span className={settleStatus === "failed" ? "text-[var(--ph-warn)]" : "text-[var(--ph-text)]"}>
          {settleStatus ?? "pending"}
        </span>
        <span>Staleness bound</span>
        <span className="text-[var(--ph-text)]">
          {status?.max_staleness_secs != null ? `${status.max_staleness_secs}s` : "—"}
        </span>
        <span>Deviation bound</span>
        <span className="text-[var(--ph-text)]">
          {status?.max_deviation_bps != null ? `${status.max_deviation_bps} bps` : "—"}
        </span>
        <span>Window / samples</span>
        <span className="text-[var(--ph-text)]">
          {status?.window_secs != null
            ? `${status.window_secs}s · min ${status.min_samples ?? "—"} · lookback ${status.lookback_records ?? "—"}`
            : "—"}
        </span>
        <span>Secondary check</span>
        <span className="text-[var(--ph-text)]">
          {status?.deviation_guard_enabled
            ? "Reflector + secondary validation"
            : "Reflector only"}
        </span>
      </div>
      {status?.health_issues && status.health_issues.length > 0 && (
        <p className="text-[11px] text-[var(--ph-warn)]">{status.health_issues.join(". ")}</p>
      )}
      <div className="flex flex-col gap-1">
        {status?.explorer_url && (
          <a
            className="text-[var(--ph-accent)] hover:underline"
            href={status.explorer_url}
            target="_blank"
            rel="noreferrer"
          >
            OracleGuard contract
          </a>
        )}
        {openTx && (
          <a
            className="text-[var(--ph-accent)] hover:underline"
            href={`https://stellar.expert/explorer/testnet/tx/${openTx}`}
            target="_blank"
            rel="noreferrer"
          >
            On-chain open tx
          </a>
        )}
        {settleTx && (
          <a
            className="text-[var(--ph-accent)] hover:underline"
            href={`https://stellar.expert/explorer/testnet/tx/${settleTx}`}
            target="_blank"
            rel="noreferrer"
          >
            On-chain settle tx
          </a>
        )}
      </div>
    </div>
  );
}

export function MarketTerminal({ seriesTicker = "btc-5m" }: { seriesTicker?: string }) {
  const seriesList = useD5Store((s) => s.series);
  const markets = useD5Store((s) => s.markets);
  const livePrices = useD5Store((s) => s.livePrices);
  const orderbooks = useD5Store((s) => s.orderbooks);
  const feedTakes = useD5Store((s) => s.feedTakes);
  const user = useD5Store((s) => s.user);
  const seedPriceHistory = useD5Store((s) => s.seedPriceHistory);

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [subTab, setSubTab] = useState<"rules" | "activity" | "takes">("rules");
  const [bookExpanded, setBookExpanded] = useState(true);
  const [dismissedEndedTicker, setDismissedEndedTicker] = useState<string | null>(null);
  const [boostStrike, setBoostStrike] = useState<number | null>(null);
  const [preferredOutcome, setPreferredOutcome] = useState<{
    outcome: Outcome;
    nonce: number;
  }>({ outcome: "up", nonce: 0 });
  const [externalLimitPick, setExternalLimitPick] = useState<{
    outcome: Outcome;
    priceCents: number;
    nonce: number;
  } | null>(null);
  const [mobileSheetOutcome, setMobileSheetOutcome] = useState<Outcome | null>(null);
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const tradeMode = parseTradeMode(searchParams.get("mode"));
  const modeFallbackNotice = searchParams.get("fallback") === "1";
  const setTradeMode = (mode: TradeMode) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set("mode", mode);
    params.delete("fallback");
    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 500);
    return () => clearInterval(t);
  }, []);

  const matchedSeries = seriesList.find((s) => s.series_ticker === seriesTicker);
  const currentSeries = matchedSeries ?? seriesList[0];
  const isRetiredSeries = seriesList.length > 0 && !matchedSeries;

  const liveWindow = markets.find(
    (m) => m.series_ticker === seriesTicker && m.status === "open",
  );
  const settlingWindow = markets.find(
    (m) => m.series_ticker === seriesTicker && m.status === "settling",
  );
  const latestSettled = markets.find(
    (m) => m.series_ticker === seriesTicker && m.status === "settled",
  );
  const showEndedHold =
    Boolean(latestSettled) &&
    latestSettled!.ticker !== dismissedEndedTicker &&
    nowMs - latestSettled!.close_ts_ms < 20_000;
  const activeWindow =
    (showEndedHold ? latestSettled : null) ?? liveWindow ?? settlingWindow ?? latestSettled;
  const executionMode =
    user?.account_kind === "guest" && activeWindow?.category === "crypto" ? "paper" : "live";

  const { data: detailData } = useQuery({
    queryKey: ["market-detail", activeWindow?.ticker],
    queryFn: () => d5Api.getMarket(activeWindow!.ticker),
    enabled: Boolean(activeWindow?.ticker),
    refetchInterval: 10_000,
  });

  const { data: bookData } = useQuery({
    queryKey: ["orderbook", activeWindow?.ticker, executionMode],
    queryFn: () => d5Api.getOrderbook(activeWindow!.ticker, executionMode),
    enabled: Boolean(activeWindow?.ticker),
    refetchInterval: 3_000,
  });

  const { data: tradesData } = useQuery({
    queryKey: ["market-trades", activeWindow?.ticker, executionMode],
    queryFn: () => d5Api.getMarketTrades(activeWindow!.ticker, executionMode),
    enabled: Boolean(activeWindow?.ticker),
    refetchInterval: 4_000,
  });

  const { data: exchangeStatus } = useQuery({
    queryKey: ["exchange-status"],
    queryFn: () => d5Api.getExchangeStatus(),
    refetchInterval: 15_000,
  });

  useEffect(() => {
    if (detailData?.price_history && activeWindow) {
      seedPriceHistory(activeWindow.symbol, detailData.price_history);
    }
  }, [detailData, activeWindow, seedPriceHistory]);

  if (isRetiredSeries) {
    return (
      <div className="max-w-[1380px] mx-auto px-3 sm:px-5 py-12 text-center">
        <h1 className="text-lg font-bold">This market is no longer available</h1>
        <p className="mt-2 text-sm text-[var(--ph-muted)]">
          D5Markets currently lists crypto windows with supported price feeds.
        </p>
        <Link
          href="/explore"
          className="inline-flex mt-5 px-4 py-2 rounded-lg bg-[var(--ph-primary)] text-[var(--ph-on-primary)] text-sm font-semibold"
        >
          Browse live markets
        </Link>
      </div>
    );
  }

  if (!currentSeries || !activeWindow) {
    return (
      <div className="max-w-[1380px] mx-auto px-3 sm:px-5 py-3.5 pb-[calc(8.5rem+env(safe-area-inset-bottom))] lg:pb-3.5">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-8 space-y-3.5">
            <div className="flex items-center gap-3">
              <div className="ph-skeleton h-12 w-12" />
              <div className="space-y-2 flex-1">
                <div className="ph-skeleton h-3 w-28" />
                <div className="ph-skeleton h-5 w-56" />
              </div>
            </div>
            <div className="rounded-2xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] p-5 space-y-4">
              <div className="grid grid-cols-3 gap-3">
                <div className="ph-skeleton h-14" />
                <div className="ph-skeleton h-14" />
                <div className="ph-skeleton h-14" />
              </div>
              <div className="ph-skeleton h-[300px]" />
            </div>
            <div className="ph-skeleton h-28" />
          </div>
          <div className="lg:col-span-4">
            <div className="rounded-2xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] p-4 space-y-3">
              <div className="ph-skeleton h-8" />
              <div className="ph-skeleton h-12" />
              <div className="ph-skeleton h-24" />
              <div className="ph-skeleton h-10" />
            </div>
          </div>
        </div>
        <p className="sr-only">Connecting to d5markets Stellar Testnet stream…</p>
      </div>
    );
  }

  const sameAssetSeries = seriesList.filter((s) => s.symbol === currentSeries.symbol);
  const settledHistory = markets
    .filter((m) => m.series_ticker === seriesTicker && m.status === "settled")
    .slice(0, 5)
    .reverse();

  const targetNum = Number(activeWindow.price_to_beat ?? 0);
  const tick = livePrices[activeWindow.symbol];
  const liveSource = priceSourceMeta(tick?.source);
  const strikeMeta = settlementSourceMeta(activeWindow.strike_source);
  const settleMeta = settlementSourceMeta(activeWindow.settlement_source);
  const currentNum = Number(
    tick?.price ?? tick?.twap_60s ?? activeWindow.current_price ?? targetNum,
  );
  const twapNum = Number(tick?.twap_60s ?? currentNum);
  const diff = currentNum - targetNum;
  const diffPct = targetNum > 0 ? (diff / targetNum) * 100 : 0;
  const isUp = diff >= 0;

  const totalMs = activeWindow.close_ts_ms - activeWindow.open_ts_ms;
  const leftMs = Math.max(0, activeWindow.close_ts_ms - nowMs);
  const leftRatio = totalMs > 0 ? leftMs / totalMs : 1;
  const elapsedPct = Math.min(100, Math.max(0, (1 - leftRatio) * 100));
  const timerColor =
    leftRatio < 0.2
      ? "text-[var(--ph-loss)]"
      : leftRatio < 0.5
        ? "text-[var(--ph-warn)]"
        : "text-[var(--ph-text)]";

  const bookKey = executionMode === "paper" ? `${activeWindow.ticker}:paper` : activeWindow.ticker;
  const book = orderbooks[bookKey] ?? bookData?.orderbook;
  const upBidLevel = book?.up[0];
  const downBidLevel = book?.down[0];
  const tradeWindow = executionMode === "paper"
    ? {
        ...activeWindow,
        up_bid: upBidLevel?.[0] ?? null,
        up_bid_size: upBidLevel?.[1] ?? null,
        down_bid: downBidLevel?.[0] ?? null,
        down_bid_size: downBidLevel?.[1] ?? null,
        up_ask: downBidLevel ? (1 - Number(downBidLevel[0])).toFixed(2) : null,
        up_ask_size: downBidLevel?.[1] ?? null,
        down_ask: upBidLevel ? (1 - Number(upBidLevel[0])).toFixed(2) : null,
        down_ask_size: upBidLevel?.[1] ?? null,
      }
    : activeWindow;
  const upAskCents = tradeWindow.up_ask ? Math.round(Number(tradeWindow.up_ask) * 100) : null;
  const downAskCents = tradeWindow.down_ask ? Math.round(Number(tradeWindow.down_ask) * 100) : null;
  const upPct =
    upAskCents !== null && downAskCents !== null
      ? Math.round((upAskCents / Math.max(1, upAskCents + downAskCents)) * 100)
      : null;

  const upLevels = (book?.up ?? []).slice(0, 6);
  const downLevels = (book?.down ?? []).slice(0, 6);
  const maxBookSize = Math.max(
    1,
    ...upLevels.map(([, sz]) => Number(sz)),
    ...downLevels.map(([, sz]) => Number(sz)),
  );
  const spreadCents =
    tradeWindow.up_ask && tradeWindow.up_bid
      ? Math.max(
          0,
          Math.round((Number(tradeWindow.up_ask) - Number(tradeWindow.up_bid)) * 100),
        )
      : null;

  const trades = tradesData?.trades ?? [];
  const marketTakes = feedTakes.filter((t) => t.series_ticker === seriesTicker);
  const suggested = markets
    .filter((m) => m.status === "open" && m.symbol !== activeWindow.symbol)
    .slice(0, 4);

  const ticketKey = `${activeWindow.ticker}-${externalLimitPick?.nonce ?? 0}-${preferredOutcome.nonce}`;

  return (
    <div className="max-w-[1380px] mx-auto px-3 sm:px-5 py-3.5 pb-[calc(9.5rem+env(safe-area-inset-bottom))] lg:pb-3.5">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Center Column: Clean Header -> Interval Cards -> Performance Chart -> Quick Outcome -> Collapsible Order Book -> Details */}
        <div className={`${tradeMode === "curve" ? "lg:col-span-12" : "lg:col-span-8"} space-y-3.5 min-w-0`}>
          {/* Market Header (clean, borderless updown.fast hierarchy) */}
          <div className="flex flex-wrap items-center justify-between gap-3 px-0.5">
            <div className="flex items-center gap-3.5">
              <div className="h-12 w-12 rounded-xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] flex items-center justify-center font-extrabold text-sm shrink-0">
                {currentSeries.symbol.slice(0, 3)}
              </div>
              <div>
                <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-[var(--ph-dim)]">
                  <span>
                    {currentSeries.category === "pre-ipo"
                      ? "PRE-IPO"
                      : currentSeries.category.toUpperCase()}{" "}
                    / {currentSeries.cadence_secs / 60} MIN
                  </span>
                  {currentSeries.category === "stocks" && (
                    <span className="text-[var(--ph-profit)]">• MARKET HOURS</span>
                  )}
                </div>
                <h1 className="text-lg sm:text-xl font-bold tracking-tight leading-snug">
                  {tradeMode === "curve"
                    ? `${currentSeries.name} (${currentSeries.symbol}) Curve`
                    : `${currentSeries.name} (${currentSeries.symbol}) Up or Down`}
                </h1>
                <div className="text-xs text-[var(--ph-dim)] flex items-center gap-2">
                  <span>
                    {new Date(activeWindow.open_ts_ms).toLocaleTimeString([], {
                      hour: "numeric",
                      minute: "2-digit",
                    })}{" "}
                    –{" "}
                    {new Date(activeWindow.close_ts_ms).toLocaleTimeString([], {
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                  </span>
                  {activeWindow.status === "open" ? (
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[var(--ph-loss)]">
                      <span className="h-1.5 w-1.5 rounded-full bg-[var(--ph-down)] animate-pulse" />
                      LIVE
                    </span>
                  ) : activeWindow.status === "settling" ? (
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[var(--ph-dim)]">
                      <span className="h-1.5 w-1.5 rounded-full bg-[var(--ph-dim)] animate-pulse" />
                      SETTLING ON STELLAR
                    </span>
                  ) : (
                    <span className="text-[10px] font-semibold text-[var(--ph-profit)]">
                      SETTLED · {activeWindow.winner?.toUpperCase()} WON
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-1.5">
              <div
                title={liveSource.title}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap px-3 py-1.5 rounded-full border text-[11px] font-semibold ${liveSource.className}`}
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>{liveSource.label}</span>
              </div>
              {activeWindow.status === "settled" && settleMeta ? (
                <SourceBadge {...settleMeta} />
              ) : strikeMeta ? (
                <SourceBadge {...strikeMeta} />
              ) : null}
              <SourceBadge
                label={
                  exchangeStatus?.oracle_guard?.health_ok === true
                    ? "OracleGuard healthy"
                    : exchangeStatus?.oracle_guard?.health_ok === false
                      ? "OracleGuard misconfigured"
                      : "OracleGuard pending"
                }
                title={
                  exchangeStatus?.oracle_guard?.note ??
                  "Waiting for live OracleGuard status from the API."
                }
                className={
                  exchangeStatus?.oracle_guard?.health_ok === true
                    ? "border-[var(--ph-profit)]/35 bg-[var(--ph-up)]/12 text-[var(--ph-profit)]"
                    : exchangeStatus?.oracle_guard?.health_ok === false
                      ? "border-[var(--ph-warn)]/35 bg-[var(--ph-warn)]/12 text-[var(--ph-warn)]"
                      : "border-[var(--ph-border-panel)] bg-[var(--ph-surface)] text-[var(--ph-dim)]"
                }
              />
            </div>
          </div>

          <div className="inline-flex rounded-xl border border-[var(--ph-border-panel)] bg-[var(--ph-surface)] p-1">
            <button
              type="button"
              onClick={() => setTradeMode("curve")}
              className={`min-h-11 px-4 py-1.5 rounded-lg text-xs font-bold transition ${
                tradeMode === "curve"
                  ? "bg-[var(--ph-primary)] text-[var(--ph-on-primary)]"
                  : "text-[var(--ph-dim)] hover:text-[var(--ph-text)]"
              }`}
            >
              Curve
            </button>
            <button
              type="button"
              onClick={() => setTradeMode("binary")}
              className={`min-h-11 px-4 py-1.5 rounded-lg text-xs font-bold transition ${
                tradeMode === "binary"
                  ? "bg-[var(--ph-primary)] text-[var(--ph-on-primary)]"
                  : "text-[var(--ph-dim)] hover:text-[var(--ph-text)]"
              }`}
            >
              Binary
            </button>
          </div>

          {modeFallbackNotice && (
            <p className="rounded-xl border border-[var(--ph-warn)]/35 bg-[var(--ph-warn)]/10 px-3 py-2 text-xs text-[var(--ph-warn)]">
              This interval has no {tradeMode === "curve" ? "Binary" : "Curve"} market, so {tradeMode === "curve" ? "Curve" : "Binary"} is shown.
            </p>
          )}

          {/* Interval Switcher Row — visible in both Curve and Binary so cadence changes keep the active mode */}
          {sameAssetSeries.length > 1 && (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              {sameAssetSeries.map((s) => {
                const openM = markets.find(
                  (m) => m.series_ticker === s.series_ticker && m.status === "open",
                );
                const selected = s.series_ticker === seriesTicker;
                const uC = openM?.up_ask ? Math.round(Number(openM.up_ask) * 100) : 52;
                const dC = openM?.down_ask ? Math.round(Number(openM.down_ask) * 100) : 52;
                const cardLeftMs = openM ? Math.max(0, openM.close_ts_ms - nowMs) : 0;
                const resolved = resolveIntervalSwitch({
                  seriesList,
                  markets,
                  currentSeriesTicker: seriesTicker,
                  targetSeriesTicker: s.series_ticker,
                  currentMode: tradeMode,
                });
                return (
                  <Link
                    key={s.series_ticker}
                    href={buildTradeHref(resolved.seriesTicker, resolved.mode, {
                      fallback: resolved.fellBack,
                    })}
                    className={`relative min-h-11 rounded-xl border px-3.5 py-2.5 overflow-hidden transition ${
                      selected
                        ? "bg-[var(--ph-surface)] border-[var(--ph-border-button)]"
                        : "bg-[var(--ph-surface)]/55 border-[var(--ph-border)] hover:border-[var(--ph-border-panel)]"
                    }`}
                  >
                    <div className="flex flex-col gap-1 text-xs tabular-nums min-w-0 sm:flex-row sm:items-center sm:justify-between sm:gap-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold">{s.cadence_secs / 60} min</span>
                        <span className="text-[var(--ph-dim)] font-mono">
                          {openM ? formatCountdown(cardLeftMs) : "—"}
                        </span>
                      </div>
                      <span className="flex items-center gap-1.5 font-semibold">
                        <span className="text-[var(--ph-profit)]">▲ {uC}¢</span>
                        <span className="text-[var(--ph-loss)]">▼ {dC}¢</span>
                      </span>
                    </div>
                    {selected && (
                      <div className="absolute bottom-0 inset-x-0 h-0.5 bg-[var(--ph-border)]">
                        <div
                          className="h-full bg-[var(--ph-text)] transition-all duration-500"
                          style={{ width: `${elapsedPct}%` }}
                        />
                      </div>
                    )}
                  </Link>
                );
              })}
            </div>
          )}

          {tradeMode === "curve" ? (
            <CurveMarketPanel
              market={activeWindow}
              series={currentSeries}
              livePrice={currentNum}
              oracleExplorerUrl={exchangeStatus?.oracle_guard?.explorer_url}
            />
          ) : (
          <>

          {/* Performance Metrics Header + Price Chart Card */}
          <div className="rounded-2xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] p-4 sm:p-5 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-start">
              <div className="sm:pr-3 sm:border-r border-[var(--ph-border)]">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--ph-dim)] flex items-center gap-1">
                  To beat
                  <span title="Unchanged close to 4 decimal places settles ▲ Up.">
                    <Info className="h-3 w-3" />
                  </span>
                </div>
                <div className="text-xl sm:text-2xl font-bold tabular-nums mt-0.5">
                  ${targetNum.toLocaleString("en-US", {
                    minimumFractionDigits: currentSeries.price_decimals,
                    maximumFractionDigits: currentSeries.price_decimals,
                  })}
                </div>
                <div className="text-[11px] text-[var(--ph-dim)]">
                  Set at{" "}
                  {new Date(activeWindow.open_ts_ms).toLocaleTimeString([], {
                    hour: "numeric",
                    minute: "2-digit",
                  })}
                </div>
                {strikeMeta && (
                  <div className="mt-1">
                    <SourceBadge {...strikeMeta} />
                  </div>
                )}
              </div>

              <div className="sm:px-1">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--ph-dim)] flex items-center gap-1.5">
                  Now · 1 Hz Spot
                </div>
                <div
                  className={`text-xl sm:text-2xl font-bold tabular-nums mt-0.5 ${
                    isUp ? "text-[var(--ph-profit)]" : "text-[var(--ph-loss)]"
                  }`}
                >
                  ${currentNum.toLocaleString("en-US", {
                    minimumFractionDigits: currentSeries.price_decimals,
                    maximumFractionDigits: currentSeries.price_decimals,
                  })}
                </div>
                <div
                  className={`text-[11px] tabular-nums font-medium ${
                    isUp ? "text-[var(--ph-profit)]" : "text-[var(--ph-loss)]"
                  }`}
                >
                  {isUp ? "+" : ""}
                  {diff.toFixed(currentSeries.price_decimals)} ({diffPct >= 0 ? "+" : ""}
                  {diffPct.toFixed(3)}%)
                </div>
                <div className="mt-1">
                  <SourceBadge {...liveSource} />
                </div>
              </div>

              <div className="sm:text-right">
                <div className="flex items-center sm:justify-end gap-3">
                  <span className="hidden sm:inline text-xs font-bold tracking-tight text-[var(--ph-dim)] opacity-60">
                    d5markets
                  </span>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--ph-dim)]">
                    {activeWindow.status === "settled"
                      ? "Result"
                      : activeWindow.status === "settling"
                        ? "Settlement"
                        : "Time left"}
                  </div>
                </div>
                {activeWindow.status === "settled" ? (
                  <div
                    className={`text-xl sm:text-2xl font-bold mt-0.5 ${
                      activeWindow.winner === "up"
                        ? "text-[var(--ph-profit)]"
                        : "text-[var(--ph-loss)]"
                    }`}
                  >
                    {activeWindow.winner === "up" ? "▲ Up Won" : "▼ Down Won"}
                  </div>
                ) : activeWindow.status === "settling" ? (
                  <div className="text-sm font-semibold mt-1 text-[var(--ph-dim)]">
                    Waiting for the confirmed on-chain result
                  </div>
                ) : (
                  <div className="mt-0.5">
                    <div className={`text-xl sm:text-2xl font-bold tabular-nums ${timerColor}`}>
                      {formatCountdown(leftMs)}
                    </div>
                    <div className="text-[10px] text-[var(--ph-dim)] tabular-nums">
                      TWAP ${twapNum.toLocaleString("en-US", {
                        minimumFractionDigits: currentSeries.price_decimals,
                        maximumFractionDigits: currentSeries.price_decimals,
                      })}
                    </div>
                  </div>
                )}
                {activeWindow.status === "settled" && settleMeta && (
                  <div className="mt-1 flex sm:justify-end">
                    <SourceBadge {...settleMeta} />
                  </div>
                )}
              </div>
            </div>

            {boostStrike != null && (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--ph-boost-soft)] bg-[var(--ph-raised)] px-3 py-2 text-xs">
                <span className="font-semibold text-[var(--ph-boost-gold)]">Boost strike</span>
                <span className="tabular-nums font-semibold">
                  ${boostStrike.toFixed(currentSeries.price_decimals)}
                </span>
              </div>
            )}

            <PriceChart
              symbol={activeWindow.symbol}
              priceToBeat={targetNum}
              decimals={currentSeries.price_decimals}
              boostStrike={boostStrike}
              openTsMs={activeWindow.open_ts_ms}
              nowMs={nowMs}
              footerLeft={
                activeWindow.status === "settled" && liveWindow ? (
                  <div className="flex items-center gap-2.5">
                    <span className="text-[var(--ph-dim)]">Window ended.</span>
                    <button
                      type="button"
                      onClick={() => setDismissedEndedTicker(activeWindow.ticker)}
                      className="px-3 py-1 rounded-lg bg-[var(--ph-primary)] text-[var(--ph-on-primary)] font-semibold text-[11px]"
                    >
                      Go to Live
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-[var(--ph-dim)]">Last 5:</span>
                    {settledHistory.length === 0 ? (
                      <span className="text-[11px] text-[var(--ph-faint)]">Pending rounds</span>
                    ) : (
                      <div className="flex items-center gap-1">
                        {settledHistory.map((h) => (
                          <span
                            key={h.ticker}
                            title={`${h.price_to_beat} → ${h.final_price} · ${h.winner?.toUpperCase()}`}
                            className={`h-5 w-5 rounded-full flex items-center justify-center text-[10px] font-bold ${
                              h.winner === "up"
                                ? "bg-[var(--ph-up)]/20 text-[var(--ph-profit)]"
                                : "bg-[var(--ph-down)]/20 text-[var(--ph-loss)]"
                            }`}
                          >
                            {h.winner === "up" ? "▲" : "▼"}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )
              }
            />
          </div>

          {/* Probability & Quick Outcome Strip */}
          <div className="rounded-2xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2 text-xs tabular-nums">
              <div className="text-[var(--ph-dim)]">
                Target <span className="text-[var(--ph-text)] font-semibold">${targetNum.toFixed(currentSeries.price_decimals)}</span> · Vol{" "}
                <span className="text-[var(--ph-text)] font-semibold">{activeWindow.volume_contracts}</span>
              </div>
              <div className="font-semibold">
                <span className="text-base font-bold text-[var(--ph-profit)]">
                  {upPct === null ? "—" : `${upPct}%`}
                </span>{" "}
                <span className="text-[var(--ph-dim)]">
                  {upPct === null ? "No live asks" : "chance Up"}
                </span>
              </div>
            </div>

            <div
              className={`h-1.5 w-full rounded-full overflow-hidden flex ${
                upPct === null ? "bg-[var(--ph-raised)]" : "bg-[var(--ph-down)]/80"
              }`}
            >
              {upPct !== null && (
                <div
                  className="h-full bg-[var(--ph-up)] transition-all duration-300"
                  style={{ width: `${upPct}%` }}
                />
              )}
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() =>
                  setPreferredOutcome((prev) => ({ outcome: "up", nonce: prev.nonce + 1 }))
                }
                className="py-2.5 px-3 rounded-xl bg-[var(--ph-up)]/12 border border-[var(--ph-up)]/35 hover:bg-[var(--ph-up)]/20 text-xs sm:text-sm font-bold text-[var(--ph-profit)] flex items-center justify-between transition tabular-nums"
              >
                <span>▲ Up</span>
                <span>
                  {upAskCents === null
                    ? "No ask"
                    : `${upAskCents}¢ · ${(100 / Math.max(1, upAskCents)).toFixed(2)}×`}
                </span>
              </button>
              <button
                type="button"
                onClick={() =>
                  setPreferredOutcome((prev) => ({ outcome: "down", nonce: prev.nonce + 1 }))
                }
                className="py-2.5 px-3 rounded-xl bg-[var(--ph-down)]/12 border border-[var(--ph-down)]/35 hover:bg-[var(--ph-down)]/20 text-xs sm:text-sm font-bold text-[var(--ph-loss)] flex items-center justify-between transition tabular-nums"
              >
                <span>▼ Down</span>
                <span>
                  {downAskCents === null
                    ? "No ask"
                    : `${downAskCents}¢ · ${(100 / Math.max(1, downAskCents)).toFixed(2)}×`}
                </span>
              </button>
            </div>
          </div>

          {/* Collapsible Order Book Card */}
          <div className="rounded-2xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] overflow-hidden">
            <button
              type="button"
              onClick={() => setBookExpanded(!bookExpanded)}
              className="w-full px-4 py-3 flex items-center justify-between text-xs font-semibold hover:bg-[var(--ph-hover)] transition"
            >
              <div className="flex items-center gap-3">
                <span>{executionMode === "paper" ? "Demo order book" : "Order book"}</span>
                {executionMode === "paper" && (
                  <span className="text-[10px] font-normal text-[var(--ph-warn)]">
                    Practice only · isolated from Vault trades
                  </span>
                )}
                {spreadCents !== null && (
                  <span className="text-[11px] font-normal text-[var(--ph-dim)] tabular-nums">
                    Spread {spreadCents}¢ · Click level to limit
                  </span>
                )}
              </div>
              {bookExpanded ? (
                <ChevronUp className="h-4 w-4 text-[var(--ph-dim)]" />
              ) : (
                <ChevronDown className="h-4 w-4 text-[var(--ph-dim)]" />
              )}
            </button>

            {bookExpanded && (
              <div className="px-4 pb-4 pt-2 border-t border-[var(--ph-border)] text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <div className="flex justify-between font-semibold text-[var(--ph-profit)] mb-2">
                      <span>▲ Up Bids</span>
                      <span className="text-[var(--ph-dim)] font-normal">Shares</span>
                    </div>
                    <div className="space-y-1">
                      {upLevels.map(([p, sz], i) => {
                        const cents = Math.round(Number(p) * 100);
                        const pct = Math.min(100, Math.round((Number(sz) / maxBookSize) * 100));
                        return (
                          <button
                            key={i}
                            type="button"
                            onClick={() =>
                              setExternalLimitPick({
                                outcome: "up",
                                priceCents: cents,
                                nonce: Date.now(),
                              })
                            }
                            className="relative w-full flex justify-between px-2.5 py-1.5 rounded-md overflow-hidden hover:bg-[var(--ph-hover)] tabular-nums text-left"
                          >
                            <div
                              className="absolute inset-y-0 right-0 bg-[var(--ph-up)]/12"
                              style={{ width: `${pct}%` }}
                            />
                            <span className="relative text-[var(--ph-profit)] font-semibold">
                              {cents}¢
                            </span>
                            <span className="relative text-[var(--ph-muted)]">{sz}</span>
                          </button>
                        );
                      })}
                      {upLevels.length === 0 && (
                        book ? (
                          <div className="text-[var(--ph-dim)] py-2">No resting Up bids</div>
                        ) : (
                          <div className="space-y-1.5 py-1">
                            <div className="ph-skeleton h-7" />
                            <div className="ph-skeleton h-7" />
                            <div className="ph-skeleton h-7" />
                          </div>
                        )
                      )}
                    </div>
                  </div>

                  <div>
                    <div className="flex justify-between font-semibold text-[var(--ph-loss)] mb-2">
                      <span>▼ Down Bids</span>
                      <span className="text-[var(--ph-dim)] font-normal">Shares</span>
                    </div>
                    <div className="space-y-1">
                      {downLevels.map(([p, sz], i) => {
                        const cents = Math.round(Number(p) * 100);
                        const pct = Math.min(100, Math.round((Number(sz) / maxBookSize) * 100));
                        return (
                          <button
                            key={i}
                            type="button"
                            onClick={() =>
                              setExternalLimitPick({
                                outcome: "down",
                                priceCents: cents,
                                nonce: Date.now(),
                              })
                            }
                            className="relative w-full flex justify-between px-2.5 py-1.5 rounded-md overflow-hidden hover:bg-[var(--ph-hover)] tabular-nums text-left"
                          >
                            <div
                              className="absolute inset-y-0 right-0 bg-[var(--ph-down)]/12"
                              style={{ width: `${pct}%` }}
                            />
                            <span className="relative text-[var(--ph-loss)] font-semibold">
                              {cents}¢
                            </span>
                            <span className="relative text-[var(--ph-muted)]">{sz}</span>
                          </button>
                        );
                      })}
                      {downLevels.length === 0 && (
                        book ? (
                          <div className="text-[var(--ph-dim)] py-2">No resting Down bids</div>
                        ) : (
                          <div className="space-y-1.5 py-1">
                            <div className="ph-skeleton h-7" />
                            <div className="ph-skeleton h-7" />
                            <div className="ph-skeleton h-7" />
                          </div>
                        )
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Market Details Card: Rules / Activity / Takes */}
          <div className="rounded-2xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] overflow-hidden">
            <div className="flex border-b border-[var(--ph-border)] px-4 gap-5 text-xs font-medium">
              {(
                [
                  ["rules", "Rules"],
                  ["activity", `Activity (${trades.length})`],
                  ["takes", `Takes (${marketTakes.length})`],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setSubTab(id)}
                  className={`py-3 border-b-2 transition ${
                    subTab === id
                      ? "border-[var(--ph-text)] text-[var(--ph-text)]"
                      : "border-transparent text-[var(--ph-dim)] hover:text-[var(--ph-text)]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="p-4 text-xs">
              {subTab === "rules" && (
                <div className="space-y-2.5 text-[var(--ph-muted)] leading-relaxed">
                  <div className="font-semibold text-[var(--ph-text)]">
                    Resolves ▲ Up if {currentSeries.symbol} closes at or above $
                    {targetNum.toFixed(currentSeries.price_decimals)}
                  </div>
                  <p>
                    ▼ Down wins only if {currentSeries.symbol} closes strictly below Target Price.
                    The live terminal uses a 60-second TWAP of the streamed feed
                    {tick?.source === "reflector"
                      ? " sourced from Reflector SEP-40"
                      : tick?.source === "spot-feed"
                        ? " sourced from Coinbase spot"
                        : ""}
                    .
                    Crypto strikes and closes use OracleGuard, and confirmed windows settle on Stellar Testnet.
                  </p>
                  <OracleGuardPanel
                    status={exchangeStatus?.oracle_guard}
                    liveSource={tick?.source}
                    strikeSource={activeWindow.strike_source}
                    settlementSource={activeWindow.settlement_source}
                    openTx={activeWindow.onchain_open_tx}
                    settleTx={activeWindow.onchain_settle_tx}
                    openStatus={activeWindow.onchain_open_status}
                    settleStatus={activeWindow.onchain_settle_status}
                  />
                  {(strikeMeta || settleMeta) && (
                    <p className="flex flex-wrap items-center gap-1.5">
                      {strikeMeta && (
                        <>
                          <span>Strike</span>
                          <SourceBadge {...strikeMeta} />
                        </>
                      )}
                      {settleMeta && (
                        <>
                          <span>Settlement</span>
                          <SourceBadge {...settleMeta} />
                        </>
                      )}
                    </p>
                  )}
                  <p>
                    Passkey positions pay through D5Vault after Stellar confirms settlement. Guest demo
                    positions receive <strong className="text-[var(--ph-text)]">$1.00 demo cash</strong> per
                    winning contract; losing contracts expire at $0.00.
                  </p>
                  {(activeWindow.onchain_open_tx || activeWindow.onchain_settle_tx) && (
                    <p className="space-y-1">
                      {activeWindow.onchain_open_tx && (
                        <a
                          className="block text-[var(--ph-accent)] hover:underline"
                          href={`https://stellar.expert/explorer/testnet/tx/${activeWindow.onchain_open_tx}`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          On-chain open tx
                        </a>
                      )}
                      {activeWindow.onchain_settle_tx && (
                        <a
                          className="block text-[var(--ph-accent)] hover:underline"
                          href={`https://stellar.expert/explorer/testnet/tx/${activeWindow.onchain_settle_tx}`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          On-chain settle tx
                        </a>
                      )}
                    </p>
                  )}
                </div>
              )}

              {subTab === "activity" && (
                <div className="space-y-2">
                  {trades.length === 0 ? (
                    <div className="text-[var(--ph-dim)] py-3">
                      No trades in this window yet. Every buy and sale lands here live.
                    </div>
                  ) : (
                    trades.slice(0, 15).map((t) => (
                      <div
                        key={t.trade_id}
                        className="flex items-center justify-between py-1.5 border-b border-[var(--ph-border)] last:border-0"
                      >
                        <span
                          className={
                            t.outcome === "up"
                              ? "text-[var(--ph-profit)] font-semibold"
                              : "text-[var(--ph-loss)] font-semibold"
                          }
                        >
                          {t.outcome === "up" ? "▲ Up" : "▼ Down"}
                          {t.is_demo ? " · Demo" : ""}
                        </span>
                        <span className="tabular-nums">
                          {t.count} contracts @ {Math.round(Number(t.price) * 100)}¢
                        </span>
                        <span className="text-[var(--ph-dim)] tabular-nums">
                          {new Date(t.ts_ms).toLocaleTimeString()}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              )}

              {subTab === "takes" && (
                <div className="space-y-2.5">
                  {marketTakes.length === 0 ? (
                    <div className="text-[var(--ph-dim)] py-3">
                      No takes on this market yet. Place a buy and share why!
                    </div>
                  ) : (
                    marketTakes.map((tk) => (
                      <div
                        key={tk.take_id}
                        className="p-3 rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border)]"
                      >
                        <div className="flex items-center justify-between mb-1">
                          <span className="font-semibold">
                            {tk.username}{" "}
                            <span className="text-[10px] text-[var(--ph-dim)]">· {tk.elo_tier}</span>
                            {tk.is_demo && (
                              <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-[var(--ph-warn)]/15 text-[var(--ph-warn)] font-semibold">
                                Demo
                              </span>
                            )}
                          </span>
                          {tk.is_hot_take && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] text-[var(--ph-warn)]">
                              <Flame className="h-3 w-3" /> Hot take
                            </span>
                          )}
                        </div>
                        <p className="text-[var(--ph-secondary)]">{tk.body}</p>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          </div>
          </>
          )}
        </div>

        {/* Right Rail: Order Ticket + Related Markets */}
        {tradeMode === "binary" && (
        <div className="lg:col-span-4 space-y-4">
          <OrderTicket
            key={ticketKey}
            market={tradeWindow}
            series={currentSeries}
            nowMs={nowMs}
            initialOutcome={preferredOutcome.outcome}
            externalLimitPick={externalLimitPick}
            onBoostPlaced={(strike) => setBoostStrike(strike)}
          />

          {suggested.length > 0 && (
            <div className="rounded-2xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] p-4 space-y-2.5">
              <div className="text-xs font-semibold text-[var(--ph-muted)]">Related markets</div>
              {suggested.map((m) => (
                <Link
                  key={m.ticker}
                  href={buildTradeHref(m.series_ticker, tradeMode)}
                  className="flex items-center justify-between p-2.5 rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border)] hover:border-[var(--ph-border-button)] text-xs transition"
                >
                  <div>
                    <div className="font-semibold">
                      {m.symbol} Up or Down
                    </div>
                    <div className="text-[11px] text-[var(--ph-dim)] tabular-nums">
                      {m.cadence_secs / 60} Min · {formatCountdown(m.close_ts_ms - nowMs)}
                    </div>
                  </div>
                  <div className="text-right tabular-nums font-semibold">
                    <div className="text-[var(--ph-profit)]">
                      {m.up_ask ? `${Math.round(Number(m.up_ask) * 100)}¢` : "—"} Up
                    </div>
                    <div className="text-[10px] text-[var(--ph-dim)]">
                      ${m.current_price ?? m.price_to_beat}
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </div>
        )}
      </div>

      {/* Mobile Docked Quick-Buy Bar */}
      {tradeMode === "binary" && activeWindow.status === "open" && (
        <div className="lg:hidden fixed bottom-[calc(5.35rem+env(safe-area-inset-bottom))] inset-x-3 z-30 grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={upAskCents === null}
            onClick={() => setMobileSheetOutcome("up")}
            className="min-h-11 py-2.5 px-3 rounded-xl bg-[var(--ph-up)] text-[#0b0b11] font-bold text-xs shadow-lg disabled:opacity-50"
          >
            {upAskCents === null ? "▲ Up · no ask" : `▲ Buy Up ${upAskCents}¢`}
          </button>
          <button
            type="button"
            disabled={downAskCents === null}
            onClick={() => setMobileSheetOutcome("down")}
            className="min-h-11 py-2.5 px-3 rounded-xl bg-[var(--ph-down)] text-white font-bold text-xs shadow-lg disabled:opacity-50"
          >
            {downAskCents === null ? "▼ Down · no ask" : `▼ Buy Down ${downAskCents}¢`}
          </button>
        </div>
      )}

      {/* Mobile Bottom Sheet Trade Dialog */}
      {mobileSheetOutcome && (
        <div
          className="lg:hidden fixed inset-0 z-50 flex items-end bg-black/65 backdrop-blur-sm"
          onClick={() => setMobileSheetOutcome(null)}
        >
          <div
            className="w-full rounded-t-3xl bg-[var(--ph-bg)] border-t border-[var(--ph-border-panel)] p-4 max-h-[85vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-3">
              <span className="text-sm font-bold">
                {currentSeries.symbol} · {currentSeries.cadence_secs / 60} min
              </span>
              <button
                type="button"
                onClick={() => setMobileSheetOutcome(null)}
                className="p-1.5 rounded-lg bg-[var(--ph-surface)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <OrderTicket
              key={`${activeWindow.ticker}-sheet-${mobileSheetOutcome}`}
              market={tradeWindow}
              series={currentSeries}
              nowMs={nowMs}
              initialOutcome={mobileSheetOutcome}
              onBoostPlaced={(strike) => setBoostStrike(strike)}
            />
          </div>
        </div>
      )}
    </div>
  );
}
