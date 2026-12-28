"use client";

import { Suspense, useState } from "react";
import { SiteLink as Link } from "@/components/SiteLink";
import { useSearchParams } from "next/navigation";
import { Layers, Trash2, X } from "lucide-react";
import { d5Api } from "@/lib/api";
import { useD5Store } from "@/lib/store";
import { buildTradeHref, parseTradeMode } from "@/lib/trade-routing";

function ExplorePageInner() {
  const searchParams = useSearchParams();
  const tradeMode = parseTradeMode(searchParams.get("mode"));
  const markets = useD5Store((s) => s.markets);
  const token = useD5Store((s) => s.token);
  const user = useD5Store((s) => s.user);
  const passkeyMethod = useD5Store((s) => s.passkeyMethod);
  const isLivePasskeyAccount =
    user?.account_kind === "passkey" ||
    user?.account_kind === "smart-account" ||
    user?.stellar_address.startsWith("C");
  const setAuth = useD5Store((s) => s.setAuth);
  const setLoginModalOpen = useD5Store((s) => s.setLoginModalOpen);

  const bundleEnabled = useD5Store((s) => s.bundleEnabled);
  const setBundleEnabled = useD5Store((s) => s.setBundleEnabled);
  const bundleAmountPerMarket = useD5Store((s) => s.bundleAmountPerMarket);
  const setBundleAmountPerMarket = useD5Store((s) => s.setBundleAmountPerMarket);
  const bundlePicks = useD5Store((s) => s.bundlePicks);
  const toggleBundlePick = useD5Store((s) => s.toggleBundlePick);
  const updateBundlePickAmount = useD5Store((s) => s.updateBundlePickAmount);
  const clearBundle = useD5Store((s) => s.clearBundle);

  const [category, setCategory] = useState<"all" | "crypto">("all");
  const [cadence, setCadence] = useState<0 | 300 | 900 | 3600>(0);
  const [takeBody, setTakeBody] = useState("");
  const [placing, setPlacing] = useState(false);
  const [bundleResult, setBundleResult] = useState<string | null>(null);

  const openMarkets = markets.filter((m) => {
    if (m.status !== "open") return false;
    if (
      isLivePasskeyAccount &&
      (m.category !== "crypto" || m.onchain_open_status !== "confirmed")
    ) return false;
    if (category !== "all" && m.category !== category) return false;
    if (cadence !== 0 && m.cadence_secs !== cadence) return false;
    return true;
  });

  const totalCost = bundlePicks.reduce((acc, p) => acc + p.amount_dollars, 0);
  const totalPays = bundlePicks.reduce(
    (acc, p) => acc + p.amount_dollars / Math.max(0.01, Number(p.price)),
    0,
  );

  const handlePlaceBundle = async () => {
    if (!token) {
      setLoginModalOpen(true);
      return;
    }
    if (bundlePicks.length === 0) return;
    setPlacing(true);
    setBundleResult(null);
    try {
      const res = await d5Api.placeBundle(token, {
        picks: bundlePicks.map((p) => ({
          market_ticker: p.market_ticker,
          outcome: p.outcome,
          amount_dollars: p.amount_dollars,
        })),
        ...(takeBody.trim() ? { take_body: takeBody.trim() } : {}),
      });
      const filledCount = res.picks.filter((p) => p.status === "filled").length;
      const acct = await d5Api.getAccount(token);
      setAuth(token, acct.account, passkeyMethod);
      clearBundle();
      setTakeBody("");
      setBundleResult(`${filledCount} of ${res.picks.length} bundle orders filled!`);
    } catch (err) {
      setBundleResult((err as Error).message);
    } finally {
      setPlacing(false);
    }
  };

  return (
    <div className="max-w-[1440px] mx-auto px-4 py-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight">Browse Markets</h1>
          <p className="text-xs text-[var(--ph-dim)]">
            {isLivePasskeyAccount
              ? `${openMarkets.length} Stellar-confirmed crypto windows · funded by D5Vault USDC`
              : `${openMarkets.length} live crypto windows on Stellar`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-xl bg-[var(--ph-surface)] border border-[var(--ph-border)] p-1 text-xs">
            {(
              [
                ["all", "All"],
                ["crypto", "Crypto"],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => setCategory(val)}
                className={`px-3 py-1 rounded-lg font-medium transition ${
                  category === val
                    ? "bg-[var(--ph-active)] text-[var(--ph-text)]"
                    : "text-[var(--ph-dim)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex items-center rounded-xl bg-[var(--ph-surface)] border border-[var(--ph-border)] p-1 text-xs">
            {(
              [
                [0, "All"],
                [300, "5m"],
                [900, "15m"],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => setCadence(val)}
                className={`px-2.5 py-1 rounded-lg font-medium transition ${
                  cadence === val
                    ? "bg-[var(--ph-active)] text-[var(--ph-text)]"
                    : "text-[var(--ph-dim)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setBundleEnabled(!bundleEnabled)}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 border transition ${
              bundleEnabled
                ? "bg-[var(--ph-primary)] text-[var(--ph-on-primary)] border-transparent"
                : "bg-[var(--ph-surface)] border-[var(--ph-border-panel)] text-[var(--ph-text)]"
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            Bundle {bundlePicks.length > 0 ? `(${bundlePicks.length})` : ""}
          </button>
        </div>
      </div>

      <div className={`grid gap-5 ${bundleEnabled ? "grid-cols-1 lg:grid-cols-12" : "grid-cols-1"}`}>
        <div className={bundleEnabled ? "lg:col-span-8" : ""}>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3.5">
            {openMarkets.map((m) => {
              const target = Number(m.price_to_beat ?? 0);
              const curr = Number(m.current_price ?? target);
              const isUp = curr >= target;
              const picked = bundlePicks.find((p) => p.market_ticker === m.ticker);
              const upCents = m.up_ask ? Math.round(Number(m.up_ask) * 100) : 50;
              const downCents = m.down_ask ? Math.round(Number(m.down_ask) * 100) : 50;
              const upShare = Math.round((upCents / Math.max(1, upCents + downCents)) * 100);

              return (
                <div
                  key={m.ticker}
                  className="rounded-2xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] p-4 flex flex-col justify-between gap-3 hover:border-[var(--ph-border-button)] transition"
                >
                  <Link href={buildTradeHref(m.series_ticker, tradeMode)} className="block space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-sm">
                        {m.symbol} · {m.cadence_secs / 60} min
                      </span>
                      <span className="text-[10px] uppercase px-2 py-0.5 rounded bg-[var(--ph-raised)] text-[var(--ph-dim)]">
                        {m.category}
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between text-xs">
                      <span className="text-[var(--ph-dim)] tabular-nums">
                        Beat ${m.price_to_beat}
                      </span>
                      <span
                        className={`font-semibold tabular-nums ${
                          isUp ? "text-[var(--ph-profit)]" : "text-[var(--ph-down)]"
                        }`}
                      >
                        Now ${m.current_price ?? m.price_to_beat}
                      </span>
                    </div>
                    <div className="space-y-1">
                      <div className="h-1.5 w-full rounded-full overflow-hidden bg-[var(--ph-down)]/80 flex">
                        <div className="h-full bg-[var(--ph-up)]" style={{ width: `${upShare}%` }} />
                      </div>
                      <div className="flex justify-between text-[10px] text-[var(--ph-dim)] tabular-nums">
                        <span>Up {upShare}% · {(100 / upCents).toFixed(2)}×</span>
                        <span>{(100 / downCents).toFixed(2)}× · {100 - upShare}% Down</span>
                      </div>
                    </div>
                  </Link>

                  <div className="grid grid-cols-2 gap-2">
                    {bundleEnabled ? (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            toggleBundlePick({
                              market_ticker: m.ticker,
                              symbol: m.symbol,
                              cadence_secs: m.cadence_secs,
                              outcome: "up",
                              price: m.up_ask ?? "0.52",
                              close_ts_ms: m.close_ts_ms,
                            })
                          }
                          className={`py-2 px-2.5 rounded-xl text-xs font-semibold border transition ${
                            picked?.outcome === "up"
                              ? "bg-[var(--ph-up)] text-[#0b0b11] border-[var(--ph-up)]"
                              : "bg-[var(--ph-raised)] border-[var(--ph-border)] text-[var(--ph-profit)]"
                          }`}
                        >
                          ▲ Up {upCents ? `${upCents}¢` : "—"}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            toggleBundlePick({
                              market_ticker: m.ticker,
                              symbol: m.symbol,
                              cadence_secs: m.cadence_secs,
                              outcome: "down",
                              price: m.down_ask ?? "0.52",
                              close_ts_ms: m.close_ts_ms,
                            })
                          }
                          className={`py-2 px-2.5 rounded-xl text-xs font-semibold border transition ${
                            picked?.outcome === "down"
                              ? "bg-[var(--ph-down)] text-white border-[var(--ph-down)]"
                              : "bg-[var(--ph-raised)] border-[var(--ph-border)] text-[var(--ph-down)]"
                          }`}
                        >
                          ▼ Down {downCents ? `${downCents}¢` : "—"}
                        </button>
                      </>
                    ) : (
                      <>
                        <Link
                          href={buildTradeHref(m.series_ticker, tradeMode)}
                          className="py-2 px-2.5 rounded-xl bg-[var(--ph-up)]/10 border border-[var(--ph-up)]/30 text-[var(--ph-profit)] text-xs font-semibold text-center hover:bg-[var(--ph-up)]/20"
                        >
                          ▲ Up {upCents ? `${upCents}¢` : "—"}
                        </Link>
                        <Link
                          href={buildTradeHref(m.series_ticker, tradeMode)}
                          className="py-2 px-2.5 rounded-xl bg-[var(--ph-down)]/10 border border-[var(--ph-down)]/30 text-[var(--ph-down)] text-xs font-semibold text-center hover:bg-[var(--ph-down)]/20"
                        >
                          ▼ Down {downCents ? `${downCents}¢` : "—"}
                        </Link>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Bundle Right-Rail Slip */}
        {bundleEnabled && (
          <div className="lg:col-span-4">
            <div className="sticky top-20 rounded-2xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] p-4 space-y-4">
              <div className="flex items-center justify-between">
                <div className="font-bold text-sm">Bundle ({bundlePicks.length}/20)</div>
                {bundlePicks.length > 0 && (
                  <button
                    type="button"
                    onClick={clearBundle}
                    className="text-xs text-[var(--ph-dim)] hover:text-[var(--ph-down)] flex items-center gap-1"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Clear all
                  </button>
                )}
              </div>

              <div>
                <div className="text-[11px] text-[var(--ph-dim)] mb-1.5">$ per market</div>
                <div className="grid grid-cols-3 gap-2">
                  {[2, 5, 10].map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      onClick={() => setBundleAmountPerMarket(amt)}
                      className={`py-1.5 rounded-lg text-xs font-semibold border ${
                        bundleAmountPerMarket === amt
                          ? "bg-[var(--ph-active)] border-[var(--ph-text)]"
                          : "bg-[var(--ph-raised)] border-[var(--ph-border)] text-[var(--ph-dim)]"
                      }`}
                    >
                      ${amt}
                    </button>
                  ))}
                </div>
              </div>

              {bundlePicks.length === 0 ? (
                <div className="py-8 text-center text-xs text-[var(--ph-dim)]">
                  Tap ▲ Up or ▼ Down on any market card to add it to your bundle.
                </div>
              ) : (
                <div className="space-y-2 max-h-72 overflow-y-auto">
                  {bundlePicks.map((p) => (
                    <div
                      key={p.market_ticker}
                      className="rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border)] p-2.5 flex items-center justify-between gap-2 text-xs"
                    >
                      <div>
                        <div className="font-semibold">
                          {p.symbol} · {p.cadence_secs / 60}m
                        </div>
                        <div
                          className={
                            p.outcome === "up" ? "text-[var(--ph-profit)]" : "text-[var(--ph-down)]"
                          }
                        >
                          {p.outcome === "up" ? "▲ Up" : "▼ Down"} {Math.round(Number(p.price) * 100)}¢
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min="1"
                          value={p.amount_dollars}
                          onChange={(e) =>
                            updateBundlePickAmount(p.market_ticker, Math.max(1, Number(e.target.value) || 1))
                          }
                          className="w-16 rounded-lg bg-[var(--ph-surface)] border border-[var(--ph-border-input)] px-2 py-1 text-xs text-right tabular-nums"
                        />
                        <button
                          type="button"
                          onClick={() => toggleBundlePick(p)}
                          className="p-1 text-[var(--ph-dim)] hover:text-[var(--ph-down)]"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <input
                value={takeBody}
                onChange={(e) => setTakeBody(e.target.value)}
                placeholder="Optional take for this bundle…"
                maxLength={280}
                className="w-full rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border-input)] px-3 py-2 text-xs outline-none"
              />

              <div className="space-y-1 text-xs border-t border-[var(--ph-border)] pt-3">
                <div className="flex justify-between">
                  <span className="text-[var(--ph-dim)]">Total cost</span>
                  <span className="font-semibold tabular-nums">${totalCost.toFixed(2)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--ph-dim)]">Pays if every pick wins</span>
                  <span className="font-semibold text-[var(--ph-profit)] tabular-nums">
                    ${totalPays.toFixed(2)}
                  </span>
                </div>
                {user && (
                  <div className="flex justify-between">
                  <span className="text-[var(--ph-dim)]">
                    {isLivePasskeyAccount ? "D5Vault to trade" : "Demo cash available"}
                  </span>
                    <span className="tabular-nums">${user.buying_power}</span>
                  </div>
                )}
              </div>

              {bundleResult && (
                <div className="rounded-xl bg-[var(--ph-up)]/15 border border-[var(--ph-up)]/30 px-3 py-2 text-xs text-[var(--ph-profit)]">
                  {bundleResult}
                </div>
              )}

              <button
                type="button"
                disabled={placing || bundlePicks.length === 0}
                onClick={handlePlaceBundle}
                className="w-full py-2.5 rounded-xl bg-[var(--ph-primary)] text-[var(--ph-on-primary)] font-semibold text-sm disabled:opacity-40"
              >
                {placing
                  ? "Placing…"
                  : !token
                    ? "Sign in to trade"
                    : `Place ${bundlePicks.length} order${bundlePicks.length === 1 ? "" : "s"} · $${totalCost.toFixed(2)}`}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function ExplorePage() {
  return (
    <Suspense fallback={null}>
      <ExplorePageInner />
    </Suspense>
  );
}
