"use client";

import { useState } from "react";
import { SiteLink as Link } from "@/components/SiteLink";
import { Copy, Flame, Heart } from "lucide-react";
import { d5Api } from "@/lib/api";
import { useD5Store } from "@/lib/store";
import { runTradeWithTradingAuthorization } from "@/lib/trading-authorization";

export default function FeedPage() {
  const feedTakes = useD5Store((s) => s.feedTakes);
  const feedTrades = useD5Store((s) => s.feedTrades);
  const markets = useD5Store((s) => s.markets);
  const token = useD5Store((s) => s.token);
  const user = useD5Store((s) => s.user);
  const setAuth = useD5Store((s) => s.setAuth);
  const passkeyMethod = useD5Store((s) => s.passkeyMethod);
  const setLoginModalOpen = useD5Store((s) => s.setLoginModalOpen);
  const setFeed = useD5Store((s) => s.setFeed);

  const [copyStatus, setCopyStatus] = useState<string | null>(null);

  const handleCopyTrade = async (takeId: string, seriesTicker: string, outcome: "up" | "down") => {
    if (!token) {
      setLoginModalOpen(true);
      return;
    }
    try {
      const copy = () => d5Api.copyTake(token, takeId, 5);
      const hasSmartAccount =
        user?.account_kind === "smart-account" || Boolean(user?.stellar_address.startsWith("C"));
      const res = hasSmartAccount
        ? await runTradeWithTradingAuthorization({
            trade: copy,
            onPrompt: (message) => setCopyStatus(message),
            ensureReady: async () => {
              const { ensurePasskeyTradingAuthorization } = await import(
                "@/lib/trading-authorization-client"
              );
              await ensurePasskeyTradingAuthorization(token);
            },
          })
        : await copy();
      const acct = await d5Api.getAccount(token);
      setAuth(token, acct.account, passkeyMethod);
      const feed = await d5Api.getFeed();
      setFeed(feed.trades, feed.takes);
      const rewardNote = res.credited_copy
        ? res.reward_points_awarded > 0
          ? ` Author +${res.reward_points_awarded} creator pts.`
          : " Copy counted."
        : " Already copied this take; fill still executed.";
      setCopyStatus(
        `Copied! Bought $${res.spent_dollars} ${outcome.toUpperCase()} on ${seriesTicker} @ ${Math.round(Number(res.avg_price) * 100)}¢.${rewardNote}`,
      );
    } catch (err) {
      setCopyStatus((err as Error).message);
    }
  };

  return (
    <div className="max-w-3xl mx-auto px-4 py-6 space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight">Live Trade Feed</h1>
        <p className="text-xs text-[var(--ph-dim)]">
          Interval fills, trader takes, and 1-click copy trading. Rows marked Demo are simulated
          seed activity, not organic users.
        </p>
      </div>

      {copyStatus && (
        <div className="rounded-xl bg-[var(--ph-up)]/15 border border-[var(--ph-up)]/30 px-4 py-2.5 text-xs text-[var(--ph-profit)]">
          {copyStatus}
        </div>
      )}

      <div className="space-y-3">
        {feedTakes.length === 0 && feedTrades.length === 0 && (
          <div className="rounded-2xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] p-8 text-center">
            <div className="ph-skeleton h-16 mb-3" />
            <p className="text-sm font-semibold">No takes or fills yet</p>
            <p className="text-xs text-[var(--ph-dim)] mt-1">
              Live interval fills and trader takes land here. Demo rows stay labeled Demo.
            </p>
          </div>
        )}
        {feedTakes.map((take) => (
          <div
            key={take.take_id}
            className="rounded-2xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] p-4 space-y-3"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="h-8 w-8 rounded-full bg-[var(--ph-accent)]/20 text-[var(--ph-accent)] flex items-center justify-center text-xs font-bold">
                  {take.username.slice(0, 2).toUpperCase()}
                </div>
                <div>
                  <div className="text-sm font-semibold flex items-center gap-1.5 flex-wrap">
                    {take.username}
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--ph-raised)] text-[var(--ph-muted)]">
                      {take.elo_tier} · {take.elo} ELO
                    </span>
                    {take.is_demo && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--ph-warn)]/15 text-[var(--ph-warn)] font-semibold">
                        Demo
                      </span>
                    )}
                    {take.is_hot_take && (
                      <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded bg-[var(--ph-warn)]/15 text-[var(--ph-warn)]">
                        <Flame className="h-3 w-3" /> Hot take
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-[var(--ph-dim)]">
                    {new Date(take.created_ts_ms).toLocaleTimeString()}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => handleCopyTrade(take.take_id, take.series_ticker, take.outcome)}
                className="px-3 py-1.5 rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border-panel)] hover:border-[var(--ph-up)] text-xs font-semibold flex items-center gap-1.5 transition"
              >
                <Copy className="h-3.5 w-3.5" /> Copy $5
              </button>
            </div>

            <Link
              href={`/trade/${take.series_ticker}`}
              className={`block rounded-xl p-3 border text-xs font-medium ${
                take.outcome === "up"
                  ? "bg-[var(--ph-up)]/10 border-[var(--ph-up)]/30 text-[var(--ph-profit)]"
                  : "bg-[var(--ph-down)]/10 border-[var(--ph-down)]/30 text-[var(--ph-down)]"
              }`}
            >
              Bought ${take.amount} {take.outcome === "up" ? "▲ Up" : "▼ Down"} @{" "}
              {Math.round(Number(take.entry_price) * 100)}¢ · {take.market_ticker}
            </Link>

            {take.body && <p className="text-sm text-[var(--ph-secondary)]">{take.body}</p>}

            <div className="flex items-center gap-4 text-xs text-[var(--ph-dim)]">
              <button
                type="button"
                onClick={() => {
                  if (!token) {
                    setLoginModalOpen(true);
                    return;
                  }
                  void d5Api.likeTake(token, take.take_id);
                }}
                className="flex items-center gap-1 hover:text-[var(--ph-down)]"
              >
                <Heart className="h-3.5 w-3.5" /> {take.likes_count}
              </button>
              <span className="flex items-center gap-1">
                <Copy className="h-3.5 w-3.5" /> {take.copies_count}{" "}
                {take.copies_count === 1 ? "copy" : "copies"}
              </span>
            </div>
          </div>
        ))}

        {feedTrades.slice(0, 20).map((t) => {
          const m = markets.find((x) => x.ticker === t.market_ticker);
          return (
            <div
              key={t.trade_id}
              className="rounded-xl bg-[var(--ph-surface)] border border-[var(--ph-border)] px-4 py-3 flex items-center justify-between text-xs"
            >
              <Link href={`/trade/${m?.series_ticker ?? "btc-5m"}`} className="font-medium">
                {m ? `${m.symbol} · ${m.cadence_secs / 60} min` : t.market_ticker}
              </Link>
              <span
                className={
                  t.outcome === "up"
                    ? "text-[var(--ph-profit)] font-semibold"
                    : "text-[var(--ph-down)] font-semibold"
                }
              >
                {t.outcome === "up" ? "▲ Up" : "▼ Down"} {t.count} @ {Math.round(Number(t.price) * 100)}¢
              </span>
              <span className="text-[var(--ph-dim)] tabular-nums flex items-center gap-2">
                {t.is_demo && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--ph-warn)]/15 text-[var(--ph-warn)] font-semibold">
                    Demo fill
                  </span>
                )}
                {new Date(t.ts_ms).toLocaleTimeString()}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
