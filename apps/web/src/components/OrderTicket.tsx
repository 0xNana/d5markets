"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Flame, Sparkles, Zap } from "lucide-react";
import type { MarketWindow, Outcome, SeriesConfig } from "@d5markets/shared";
import { d5Api } from "@/lib/api";
import { useD5Store } from "@/lib/store";
import {
  isTradingAuthorizationReady,
  runTradeWithTradingAuthorization,
} from "@/lib/trading-authorization";

interface OrderTicketProps {
  market: MarketWindow;
  series: SeriesConfig;
  nowMs: number;
  initialOutcome?: Outcome;
  externalLimitPick?: { outcome: Outcome; priceCents: number; nonce: number } | null;
  onBoostPlaced?: (strikePrice: number) => void;
}

export function OrderTicket({
  market,
  series,
  nowMs,
  initialOutcome = "up",
  externalLimitPick = null,
  onBoostPlaced,
}: OrderTicketProps) {
  const queryClient = useQueryClient();
  const token = useD5Store((s) => s.token);
  const user = useD5Store((s) => s.user);
  const isLivePasskeyAccount =
    user?.account_kind === "passkey" ||
    user?.account_kind === "smart-account" ||
    user?.stellar_address.startsWith("C");
  const hasSmartAccount =
    user?.account_kind === "smart-account" || user?.stellar_address.startsWith("C");
  const passkeyMethod = useD5Store((s) => s.passkeyMethod);
  const setAuth = useD5Store((s) => s.setAuth);
  const setLoginModalOpen = useD5Store((s) => s.setLoginModalOpen);
  const setDepositModalOpen = useD5Store((s) => s.setDepositModalOpen);
  const pushToast = useD5Store((s) => s.pushToast);
  const addNotification = useD5Store((s) => s.addNotification);

  const [tab, setTab] = useState<"buy" | "sell">("buy");
  const [orderType, setOrderType] = useState<"market" | "limit">(
    externalLimitPick ? "limit" : "market",
  );
  const [outcome, setOutcome] = useState<Outcome>(
    externalLimitPick?.outcome ?? initialOutcome,
  );
  const [oneTap, setOneTap] = useState(false);
  const [boostOn, setBoostOn] = useState(false);

  const [amountStr, setAmountStr] = useState("5");
  const [limitContracts, setLimitContracts] = useState("10");
  const [limitPriceCents, setLimitPriceCents] = useState(
    externalLimitPick ? String(externalLimitPick.priceCents) : "48",
  );
  const [postOnly, setPostOnly] = useState(true);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [executedCard, setExecutedCard] = useState<{
    title: string;
    subtitle: string;
    outcome: Outcome;
    amount: string;
    entryPrice: string;
  } | null>(null);
  const [takeText, setTakeText] = useState("");
  const [takePosted, setTakePosted] = useState(false);

  const { data: exchangeStatus } = useQuery({
    queryKey: ["exchange-status"],
    queryFn: d5Api.getExchangeStatus,
    staleTime: 30_000,
  });

  const { data: vaultInfo, isError: vaultInfoError } = useQuery({
    queryKey: ["vault", user?.user_id],
    queryFn: () => d5Api.getVault(token!),
    enabled: Boolean(token && hasSmartAccount),
    staleTime: 5_000,
    refetchInterval: 15_000,
  });

  const secsLeft = Math.max(0, Math.floor((market.close_ts_ms - nowMs) / 1000));
  const boostLastMinuteClosed = secsLeft <= 60;
  const stakeNum = Number(amountStr) || 0;
  const liveTradeBlockedReason = !isLivePasskeyAccount
    ? null
    : !hasSmartAccount
      ? "Finish smart-account setup before placing a USDC-backed trade."
      : !exchangeStatus
        ? "Checking Stellar market readiness…"
        : !exchangeStatus.onchain_fill_mirror_enabled
          ? "Chain-confirmed settlement is not enabled on this deployment."
          : market.category !== "crypto"
            ? "Passkey USDC trading is currently available on crypto markets only."
            : market.onchain_open_status !== "confirmed"
              ? market.onchain_open_status === "failed"
                ? "Stellar could not open this market. Choose another confirmed crypto market."
                : "Waiting for Stellar to confirm this market before trading opens."
              : null;

  const { data: boostQuoteData } = useQuery({
    queryKey: ["boost-quote", market.ticker, outcome, stakeNum],
    queryFn: () => d5Api.getBoostQuote(market.ticker, outcome, stakeNum),
    enabled: series.boost_enabled && stakeNum >= 1 && stakeNum <= 100 && !boostLastMinuteClosed,
    refetchInterval: 4000,
  });

  const { data: positionsData, refetch: refetchPositions } = useQuery({
    queryKey: ["positions", token],
    queryFn: () => d5Api.getPositions(token!),
    enabled: Boolean(token),
    refetchInterval: 5000,
  });

  const { data: ordersData, refetch: refetchOrders } = useQuery({
    queryKey: ["orders", token],
    queryFn: () => d5Api.getOrders(token!, "resting"),
    enabled: Boolean(token),
    refetchInterval: 5000,
  });

  const { data: boostsData, refetch: refetchBoosts } = useQuery({
    queryKey: ["boosts", token],
    queryFn: () => d5Api.getBoosts(token!),
    enabled: Boolean(token),
    refetchInterval: 5000,
  });

  const upAskCents = market.up_ask ? Math.round(Number(market.up_ask) * 100) : null;
  const downAskCents = market.down_ask ? Math.round(Number(market.down_ask) * 100) : null;
  const activeAskStr = outcome === "up" ? market.up_ask : market.down_ask;
  const activeAskCents = outcome === "up" ? upAskCents : downAskCents;

  const refreshAccount = async () => {
    if (!token) return;
    const [acct] = await Promise.all([
      d5Api.getAccount(token),
      refetchPositions(),
      refetchOrders(),
      refetchBoosts(),
      queryClient.invalidateQueries({ queryKey: ["market-detail", market.ticker] }),
    ]);
    setAuth(token, acct.account, passkeyMethod);
  };

  const submitTrade = async <T,>(trade: () => Promise<T>): Promise<T> => {
    if (!token || !hasSmartAccount) return trade();
    return runTradeWithTradingAuthorization({
      trade,
      onPrompt: (message) => setStatusMsg(message),
      isReady: () =>
        Boolean(vaultInfo && isTradingAuthorizationReady(vaultInfo)),
      ensureReady: async () => {
        const { ensurePasskeyTradingAuthorization } = await import("@/lib/trading-authorization-client");
        await ensurePasskeyTradingAuthorization(token);
        await queryClient.invalidateQueries({ queryKey: ["vault", user?.user_id] });
      },
    });
  };

  const handleQuickBuy = async (dollars: number) => {
    if (!token) {
      setLoginModalOpen(true);
      return;
    }
    if (activeAskCents === null) {
      setErrorMsg("No ask is available for this side. Wait for a live quote or place a limit order.");
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await submitTrade(() =>
        d5Api.quickBuy(token, {
          market_ticker: market.ticker,
          outcome,
          amount_dollars: dollars,
        }),
      );
      setExecutedCard({
        title: `Bought $${res.spent_dollars} ${outcome === "up" ? "Up" : "Down"} @ ${Math.round(Number(res.avg_price) * 100)}¢`,
        subtitle: `Pays $${res.contracts} if ${outcome === "up" ? "Up" : "Down"} wins`,
        outcome,
        amount: res.spent_dollars,
        entryPrice: res.avg_price,
      });
      pushToast({
        title: `Filled ${res.contracts} ${outcome === "up" ? "▲ Up" : "▼ Down"} @ ${Math.round(Number(res.avg_price) * 100)}¢`,
        detail: `${market.symbol} · $${res.spent_dollars}`,
        tone: outcome,
      });
      setTakePosted(false);
      setTakeText("");
      await refreshAccount();
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleBoostBuy = async () => {
    if (!token) {
      setLoginModalOpen(true);
      return;
    }
    if (stakeNum < 1 || stakeNum > 100) {
      setErrorMsg("Enter between $1 and $100.");
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await submitTrade(() =>
        d5Api.placeBoost(token, {
          market_ticker: market.ticker,
          outcome,
          stake: stakeNum.toFixed(2),
          client_order_id: `bst-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        }),
      );
      onBoostPlaced?.(Number(res.boost.strike_price));
      setExecutedCard({
        title: `Bought $${res.boost.stake} ${outcome === "up" ? "Up" : "Down"} Boosted`,
        subtitle: `Wins up to $${res.boost.max_payout} (${res.boost.multiplier}×)`,
        outcome,
        amount: res.boost.stake,
        entryPrice: activeAskStr ?? "0.50",
      });
      pushToast({
        title: `Boost Placed · ${res.boost.multiplier}×`,
        detail: `Max payout $${res.boost.max_payout} on ${market.symbol}`,
        tone: "boost",
      });
      addNotification({
        title: `Boost ${outcome.toUpperCase()} · $${res.boost.stake}`,
        detail: `${market.ticker} · Wins up to $${res.boost.max_payout}`,
        tone: "boost",
      });
      setTakePosted(false);
      await refreshAccount();
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleLimitSubmit = async () => {
    if (!token) {
      setLoginModalOpen(true);
      return;
    }
    const cents = Math.min(99, Math.max(1, Math.round(Number(limitPriceCents) || 50)));
    const countNum = Math.max(1, Math.round(Number(limitContracts) || 1));
    setSubmitting(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await submitTrade(() =>
        d5Api.placeLimitOrder(token, {
          market_ticker: market.ticker,
          outcome,
          action: tab,
          price: (cents / 100).toFixed(2),
          count: countNum.toFixed(2),
          post_only: postOnly,
          client_order_id: `lmt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        }),
      );
      setStatusMsg(
        res.order.status === "executed"
          ? `Filled ${res.order.fill_count} @ ${cents}¢`
          : `Order placed · ${res.order.remaining_count} resting @ ${cents}¢`,
      );
      await refreshAccount();
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSellPosition = async (side: Outcome, contractsStr: string) => {
    if (!token) return;
    const bidStr = side === "up" ? market.up_bid : market.down_bid;
    const sellPrice = bidStr ?? "0.01";
    setSubmitting(true);
    setErrorMsg(null);
    try {
      await submitTrade(() =>
        d5Api.placeLimitOrder(token, {
          market_ticker: market.ticker,
          outcome: side,
          action: "sell",
          price: sellPrice,
          count: contractsStr,
          post_only: false,
          client_order_id: `sell-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        }),
      );
      await refreshAccount();
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handlePostTake = async () => {
    if (!token || !executedCard || !takeText.trim()) return;
    try {
      await d5Api.postTake(token, {
        market_ticker: market.ticker,
        outcome: executedCard.outcome,
        amount: executedCard.amount,
        entry_price: executedCard.entryPrice,
        body: takeText.trim(),
      });
      setTakePosted(true);
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const currentPos = positionsData?.positions.find((p) => p.market_ticker === market.ticker);
  const openRestingOrders = (ordersData?.orders ?? []).filter(
    (o) => o.market_ticker === market.ticker && o.status === "resting",
  );
  const openBoosts = (boostsData?.boosts ?? []).filter(
    (b) => b.market_ticker === market.ticker && b.status === "open",
  );

  const quote = boostQuoteData?.quote;
  const hasActiveAsk = activeAskCents !== null && activeAskCents > 0;
  const estToWin =
    hasActiveAsk && stakeNum > 0
      ? (stakeNum / (activeAskCents / 100)).toFixed(2)
      : "0.00";

  return (
    <div className="space-y-4">
      {/* Main Order Ticket Card */}
      <div className="rounded-2xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] p-4">
        {liveTradeBlockedReason ? (
          <div className="py-6 text-center space-y-2">
            <div className="text-sm font-semibold">USDC settlement unavailable</div>
            <p className="text-xs text-[var(--ph-dim)]">{liveTradeBlockedReason}</p>
            {hasSmartAccount && (
              <button
                type="button"
                onClick={() => setDepositModalOpen(true)}
                className="mt-2 px-3 py-2 rounded-lg bg-[var(--ph-primary)] text-[var(--ph-on-primary)] text-xs font-semibold"
              >
                Fund D5Vault USDC
              </button>
            )}
          </div>
        ) : market.status !== "open" ? (
          <div className="py-6 text-center space-y-2">
            <div className="text-sm font-semibold">This window has ended.</div>
            <p className="text-xs text-[var(--ph-dim)]">
              {isLivePasskeyAccount
                ? "Stellar-confirmed positions settle through D5Vault USDC."
                : "Guest demo positions settle in demo cash on the matching engine."}
            </p>
          </div>
        ) : executedCard ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-[var(--ph-profit)]">
                Trade executed
              </span>
              <button
                type="button"
                onClick={() => setExecutedCard(null)}
                className="text-xs text-[var(--ph-dim)] hover:text-[var(--ph-text)]"
              >
                New trade
              </button>
            </div>
            <div className="rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border)] p-3">
              <div className="text-sm font-semibold">{executedCard.title}</div>
              <div className="text-xs text-[var(--ph-profit)] mt-0.5">{executedCard.subtitle}</div>
            </div>

            {!takePosted ? (
              <div className="space-y-2">
                <div className="text-xs font-medium text-[var(--ph-muted)]">
                  Add your take <span className="text-[var(--ph-dim)]">(shown on feed · +10 pts)</span>
                </div>
                <textarea
                  rows={2}
                  maxLength={280}
                  value={takeText}
                  onChange={(e) => setTakeText(e.target.value)}
                  placeholder="Why this trade?"
                  className="w-full rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border-input)] p-2.5 text-xs outline-none focus:border-[var(--ph-accent)] resize-none"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setExecutedCard(null)}
                    className="flex-1 py-2 rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border)] text-xs font-medium"
                  >
                    Skip
                  </button>
                  <button
                    type="button"
                    disabled={!takeText.trim()}
                    onClick={handlePostTake}
                    className="flex-1 py-2 rounded-xl bg-[var(--ph-primary)] text-[var(--ph-on-primary)] text-xs font-semibold disabled:opacity-40"
                  >
                    Post Take
                  </button>
                </div>
              </div>
            ) : (
              <div className="rounded-xl bg-[var(--ph-up)]/10 border border-[var(--ph-up)]/30 p-3 text-xs text-[var(--ph-profit)]">
                Take posted to live feed! (+10 Creator Reward pts)
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-3.5">
            {/* Top Controls: Buy/Sell + 1-tap + Market/Limit */}
            <div className="flex items-center justify-between gap-2 border-b border-[var(--ph-border)] pb-2.5">
              <div className="flex items-center gap-3">
                {(["buy", "sell"] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => {
                      setTab(t);
                      if (t === "sell") {
                        setOneTap(false);
                        setBoostOn(false);
                        setOrderType("limit");
                      }
                    }}
                    className={`text-sm font-semibold capitalize pb-1 border-b-2 transition ${
                      tab === t
                        ? "border-[var(--ph-text)] text-[var(--ph-text)]"
                        : "border-transparent text-[var(--ph-dim)] hover:text-[var(--ph-text)]"
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5">
                {tab === "buy" && orderType === "market" && (
                  <button
                    type="button"
                    onClick={() => {
                      const next = !oneTap;
                      setOneTap(next);
                      if (next) setBoostOn(false);
                    }}
                    className={`px-2 py-1 rounded-lg text-[11px] font-medium flex items-center gap-1 border transition ${
                      oneTap
                        ? "bg-[var(--ph-warn)]/15 border-[var(--ph-warn)]/50 text-[var(--ph-warn)]"
                        : "bg-[var(--ph-raised)] border-[var(--ph-border)] text-[var(--ph-dim)]"
                    }`}
                  >
                    <Zap className="h-3 w-3" /> 1-tap
                  </button>
                )}

                <select
                  value={orderType}
                  onChange={(e) => {
                    const v = e.target.value as "market" | "limit";
                    setOrderType(v);
                    if (v === "limit") {
                      setOneTap(false);
                      setBoostOn(false);
                    }
                  }}
                  className="rounded-lg bg-[var(--ph-raised)] border border-[var(--ph-border)] px-2 py-1 text-[11px] font-medium outline-none"
                >
                  <option value="market">Market</option>
                  <option value="limit">Limit</option>
                </select>
              </div>
            </div>

            {/* Contract Summary Row */}
            <div className="flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 font-semibold">
                <span className="h-6 w-6 rounded-md bg-[var(--ph-raised)] border border-[var(--ph-border)] flex items-center justify-center text-[10px] font-bold">
                  {series.symbol.slice(0, 3)}
                </span>
                <span>
                  {series.symbol} {series.cadence_secs / 60} min
                </span>
              </div>
              <span className="text-[var(--ph-dim)] tabular-nums">
                To beat ${Number(market.price_to_beat ?? 0).toFixed(series.price_decimals)}
              </span>
            </div>

            {/* Segmented Side Toggle: Up / Down */}
            <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-[var(--ph-raised)] p-1 border border-[var(--ph-border)]">
              <button
                type="button"
                onClick={() => setOutcome("up")}
                className={`py-2 px-3 rounded-lg font-semibold text-xs flex items-center justify-center gap-2 transition ${
                  outcome === "up"
                    ? "bg-[var(--ph-up)] text-[#0b0b11] shadow-sm"
                    : "text-[var(--ph-muted)] hover:text-[var(--ph-text)]"
                }`}
              >
                <span>▲ Up</span>
                <span className="tabular-nums">{upAskCents ? `${upAskCents}¢` : "—"}</span>
              </button>

              <button
                type="button"
                onClick={() => setOutcome("down")}
                className={`py-2 px-3 rounded-lg font-semibold text-xs flex items-center justify-center gap-2 transition ${
                  outcome === "down"
                    ? "bg-[var(--ph-down)] text-white shadow-sm"
                    : "text-[var(--ph-muted)] hover:text-[var(--ph-text)]"
                }`}
              >
                <span>▼ Down</span>
                <span className="tabular-nums">{downAskCents ? `${downAskCents}¢` : "—"}</span>
              </button>
            </div>

            {/* Order Entry Body */}
            {orderType === "market" && oneTap ? (
              <div className="space-y-2">
                <div className="text-[11px] text-[var(--ph-dim)]">
                  Tap an amount to buy {outcome === "up" ? "Up" : "Down"} instantly
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {[1, 5, 10, 25].map((amt) => {
                    const estWin = activeAskCents
                      ? (amt / (activeAskCents / 100)).toFixed(2)
                      : "—";
                    return (
                      <button
                        key={amt}
                        type="button"
                        disabled={submitting || activeAskCents === null}
                        onClick={() => handleQuickBuy(amt)}
                        className="p-2.5 rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border-input)] hover:border-[var(--ph-up)] text-left transition disabled:opacity-50"
                      >
                        <div className="text-sm font-bold tabular-nums">${amt}</div>
                        <div className="text-[11px] text-[var(--ph-profit)] tabular-nums">
                          win ${estWin}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : orderType === "market" ? (
              <>
                <div>
                  <div className="rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border-input)] px-3.5 py-2.5 flex items-center justify-between gap-2 focus-within:border-[var(--ph-accent)] transition">
                    <div>
                      <div className="text-xs font-medium text-[var(--ph-muted)]">
                        {boostOn ? "Stake ($1–$100)" : "Amount"}
                      </div>
                      {user && (
                        <div className="mt-0.5 space-y-0.5 text-[10px] tabular-nums">
                          <div className="text-[var(--ph-dim)]">
                            {isLivePasskeyAccount
                              ? `D5Vault to trade: $${user.buying_power}`
                              : `Demo cash: $${user.buying_power}`}
                          </div>
                          {hasSmartAccount && (
                            <div className="flex items-center gap-1.5 text-[var(--ph-muted)]">
                              <span>
                                Wallet USDC: {vaultInfoError
                                  ? "unavailable"
                                  : vaultInfo
                                    ? `$${vaultInfo.wallet_usdc ?? "unavailable"}`
                                    : "checking…"}
                              </span>
                              {vaultInfo?.wallet_usdc && Number(vaultInfo.wallet_usdc) > 0 && (
                                <button
                                  type="button"
                                  onClick={() => setDepositModalOpen(true)}
                                  className="font-semibold text-[var(--ph-accent)] underline underline-offset-2"
                                >
                                  Deposit to trade
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-0.5">
                      <span className="text-xl font-bold text-[var(--ph-dim)]">$</span>
                      <input
                        type="number"
                        min="0"
                        step="1"
                        value={amountStr}
                        onChange={(e) => setAmountStr(e.target.value)}
                        className="w-24 bg-transparent text-right text-2xl font-bold tabular-nums outline-none"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-4 gap-1.5 mt-2">
                    {[1, 5, 10, 100].map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        onClick={() => setAmountStr(String((Number(amountStr) || 0) + chip))}
                        className="py-1.5 rounded-lg bg-[var(--ph-raised)] border border-[var(--ph-border)] text-[11px] font-semibold hover:border-[var(--ph-border-button)] transition"
                      >
                        +${chip}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Boost Switch */}
                {series.boost_enabled && tab === "buy" && !isLivePasskeyAccount && (
                  <div className="rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border-panel)] p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-1.5 text-xs font-semibold">
                          <Sparkles className="h-3.5 w-3.5 text-[var(--ph-boost-gold)]" />
                          <span>Boost</span>
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--ph-boost)]/20 text-[var(--ph-boost-gold)] font-bold">
                            100×
                          </span>
                        </div>
                        <div className="text-[11px] text-[var(--ph-boost-gold)] tabular-nums mt-0.5">
                          {quote
                            ? `+$${quote.rate_per_step} · every $${quote.step_dollars} ${series.symbol} ${
                                outcome === "up" ? "climbs" : "falls"
                              }`
                            : "Win More"}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setBoostOn(!boostOn)}
                        className={`w-10 h-5 rounded-full transition relative shrink-0 ${
                          boostOn ? "bg-[var(--ph-boost)]" : "bg-[var(--ph-border-input)]"
                        }`}
                        aria-label="Toggle Boost"
                      >
                        <span
                          className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition ${
                            boostOn ? "left-5" : "left-0.5"
                          }`}
                        />
                      </button>
                    </div>

                    {boostOn && quote && (
                      <div className="pt-2 border-t border-[var(--ph-border)] text-xs space-y-1">
                        <div className="flex justify-between rounded-md bg-[var(--ph-surface)] border border-[var(--ph-border)] px-2 py-1.5">
                          <span className="text-[var(--ph-dim)]">Strike line</span>
                          <span className="font-semibold tabular-nums">${quote.strike_price}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-[var(--ph-dim)]">Max payout</span>
                          <span className="font-semibold text-[var(--ph-boost-gold)] tabular-nums">
                            ${quote.max_payout} ({quote.multiplier}×)
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {!boostOn && (
                  <div className="flex items-center justify-between pt-1">
                    <div>
                      <div className="text-xs font-medium">To win</div>
                      <div className="text-[11px] text-[var(--ph-dim)] tabular-nums">
                        {hasActiveAsk ? `Price ${activeAskCents}¢` : "No ask available"}
                      </div>
                    </div>
                    <div className="text-xl font-bold text-[var(--ph-profit)] tabular-nums">
                      {hasActiveAsk ? `$${estToWin}` : "—"}
                    </div>
                  </div>
                )}

                {errorMsg && (
                  <div className="rounded-xl bg-[var(--ph-down)]/15 border border-[var(--ph-down)]/30 px-3 py-2 text-xs text-[var(--ph-down)]">
                    {errorMsg}
                  </div>
                )}

                {boostOn ? (
                  <button
                    type="button"
                    disabled={submitting || boostLastMinuteClosed || stakeNum <= 0}
                    onClick={handleBoostBuy}
                    className="w-full py-2.5 rounded-xl font-bold text-xs sm:text-sm bg-[var(--ph-boost)] text-[#0b0b11] hover:opacity-90 disabled:opacity-50 transition"
                  >
                    {boostLastMinuteClosed
                      ? "Closed for the last 1 minute"
                      : submitting
                        ? "Placing Boost…"
                        : stakeNum <= 0
                          ? "Enter an amount"
                          : `Buy ${outcome === "up" ? "Up" : "Down"} Boost · $${stakeNum}`}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={submitting || stakeNum <= 0 || activeAskCents === null}
                    onClick={() => handleQuickBuy(stakeNum)}
                    className={`w-full py-2.5 rounded-xl font-bold text-xs sm:text-sm transition disabled:opacity-50 ${
                      stakeNum <= 0
                        ? "bg-[var(--ph-raised)] border border-[var(--ph-border)] text-[var(--ph-dim)]"
                        : outcome === "up"
                          ? "bg-[var(--ph-up)] text-[#0b0b11]"
                          : "bg-[var(--ph-down)] text-white"
                    }`}
                  >
                    {submitting
                      ? exchangeStatus?.onchain_fill_mirror_enabled && market.category === "crypto"
                        ? "Waiting for Stellar…"
                        : "Placing order…"
                      : stakeNum <= 0
                        ? "Enter an amount"
                        : activeAskCents === null
                          ? "No ask available"
                          : `Buy ${outcome === "up" ? "Up" : "Down"} · $${stakeNum}`}
                  </button>
                )}

                <div className="text-center text-[10px] text-[var(--ph-dim)]">
                  {exchangeStatus?.onchain_fill_mirror_enabled && market.category === "crypto"
                    ? market.onchain_open_status === "confirmed"
                      ? "Passkey smart account + D5Vault balance required; fills wait for Stellar Testnet confirmation."
                      : "Crypto fills wait for Stellar Testnet to confirm the window is open."
                    : "Demo-cash CLOB trade. D5Vault funds are not used."}
                </div>
              </>
            ) : (
              /* Limit Order Mode */
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] text-[var(--ph-dim)] mb-1">Contracts</label>
                    <input
                      type="number"
                      min="1"
                      step="1"
                      value={limitContracts}
                      onChange={(e) => setLimitContracts(e.target.value)}
                      className="w-full rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border-input)] px-3 py-2 text-sm tabular-nums outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[var(--ph-dim)] mb-1">
                      Limit price (¢)
                    </label>
                    <input
                      type="number"
                      min="1"
                      max="99"
                      value={limitPriceCents}
                      onChange={(e) => setLimitPriceCents(e.target.value)}
                      className="w-full rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border-input)] px-3 py-2 text-sm tabular-nums outline-none"
                    />
                  </div>
                </div>

                <label className="flex items-center gap-2 text-xs text-[var(--ph-muted)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={postOnly}
                    onChange={(e) => setPostOnly(e.target.checked)}
                    className="rounded"
                  />
                  Submit as resting order only (0% fee + earn rebates)
                </label>

                {errorMsg && (
                  <div className="rounded-xl bg-[var(--ph-down)]/15 border border-[var(--ph-down)]/30 px-3 py-2 text-xs text-[var(--ph-down)]">
                    {errorMsg}
                  </div>
                )}
                {statusMsg && (
                  <div className="rounded-xl bg-[var(--ph-up)]/15 border border-[var(--ph-up)]/30 px-3 py-2 text-xs text-[var(--ph-profit)]">
                    {statusMsg}
                  </div>
                )}

                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleLimitSubmit}
                  className="w-full py-2.5 rounded-xl bg-[var(--ph-primary)] text-[var(--ph-on-primary)] text-sm font-semibold hover:opacity-90 disabled:opacity-50"
                >
                  {submitting
                    ? "Submitting…"
                    : `${tab === "buy" ? "Buy" : "Sell"} ${outcome === "up" ? "Up" : "Down"} · limit`}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Live Positions & Open Orders */}
      {user && (
        <div className="rounded-2xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] p-4 space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold">Live Positions</span>
            <span className="text-[var(--ph-dim)] tabular-nums">
              {isLivePasskeyAccount ? "D5Vault to trade" : "Demo buying power"} ${user.buying_power}
            </span>
          </div>

          {openBoosts.map((b) => (
            <div
              key={b.boost_id}
              className="rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-boost-soft)] p-2.5 flex items-center justify-between gap-2 text-xs"
            >
              <div>
                <div className="font-semibold flex items-center gap-1">
                  <Flame className="h-3 w-3 text-[var(--ph-boost)]" />
                  Boost {b.outcome.toUpperCase()} · ${b.stake} stake
                </div>
                <div className="text-[11px] text-[var(--ph-dim)] tabular-nums">
                  Now ~${b.value} · wins up to ${b.max_payout}
                </div>
              </div>
              {!boostLastMinuteClosed && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() =>
                    d5Api
                      .cashOutBoost(token!, b.boost_id)
                      .then(refreshAccount)
                      .catch((e) => setErrorMsg((e as Error).message))
                  }
                  className="px-2.5 py-1.5 rounded-lg bg-[var(--ph-boost)] text-[#0b0b11] font-semibold text-[11px] shrink-0"
                >
                  Cash out ~${b.sell_proceeds}
                </button>
              )}
            </div>
          ))}

          {currentPos && (Number(currentPos.up_contracts) > 0 || Number(currentPos.down_contracts) > 0) ? (
            <div className="space-y-2">
              {Number(currentPos.up_contracts) > 0 && (
                <div className="flex items-center justify-between rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border)] p-2.5 text-xs">
                  <div>
                    <div className="font-semibold text-[var(--ph-up)]">
                      ▲ Up {currentPos.up_contracts} contracts
                    </div>
                    <div className="text-[11px] text-[var(--ph-dim)]">
                      entry {currentPos.up_avg_entry ? `${Math.round(Number(currentPos.up_avg_entry) * 100)}¢` : "—"} · pays ${currentPos.up_contracts}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={submitting || !market.up_bid}
                    onClick={() => handleSellPosition("up", currentPos.up_contracts)}
                    className="px-2.5 py-1 rounded-lg bg-[var(--ph-active)] hover:bg-[var(--ph-border-button)] text-[11px] font-medium"
                  >
                    Sell
                  </button>
                </div>
              )}

              {Number(currentPos.down_contracts) > 0 && (
                <div className="flex items-center justify-between rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border)] p-2.5 text-xs">
                  <div>
                    <div className="font-semibold text-[var(--ph-down)]">
                      ▼ Down {currentPos.down_contracts} contracts
                    </div>
                    <div className="text-[11px] text-[var(--ph-dim)]">
                      entry {currentPos.down_avg_entry ? `${Math.round(Number(currentPos.down_avg_entry) * 100)}¢` : "—"} · pays ${currentPos.down_contracts}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={submitting || !market.down_bid}
                    onClick={() => handleSellPosition("down", currentPos.down_contracts)}
                    className="px-2.5 py-1 rounded-lg bg-[var(--ph-active)] hover:bg-[var(--ph-border-button)] text-[11px] font-medium"
                  >
                    Sell
                  </button>
                </div>
              )}
            </div>
          ) : (
            openBoosts.length === 0 && (
              <div className="text-xs text-[var(--ph-dim)]">No position in this window yet.</div>
            )
          )}

          {openRestingOrders.length > 0 && (
            <div className="pt-2 border-t border-[var(--ph-border)] space-y-1.5">
              <div className="text-[11px] font-semibold text-[var(--ph-muted)]">Open orders</div>
              {openRestingOrders.map((o) => (
                <div key={o.order_id} className="flex items-center justify-between text-xs">
                  <span className="tabular-nums">
                    {o.action} {o.outcome} {o.remaining_count} @ {Math.round(Number(o.price) * 100)}¢
                  </span>
                  <button
                    type="button"
                    onClick={() => d5Api.cancelOrder(token!, o.order_id).then(refreshAccount)}
                    className="text-[11px] text-[var(--ph-down)] hover:underline"
                  >
                    Cancel
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
