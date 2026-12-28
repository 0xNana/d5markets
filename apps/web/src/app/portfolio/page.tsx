"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Bot, Gift, KeyRound, Play, Plus, Shield, Wallet } from "lucide-react";
import { API_BASE, d5Api } from "@/lib/api";
import { useD5Store } from "@/lib/store";
import { formatShortAddress } from "@/lib/passkey";
import { PnlChart } from "@/components/PnlChart";

export default function PortfolioPage() {
  const token = useD5Store((s) => s.token);
  const user = useD5Store((s) => s.user);
  const authReady = useD5Store((s) => s.authReady);
  const passkeyMethod = useD5Store((s) => s.passkeyMethod);
  const setAuth = useD5Store((s) => s.setAuth);
  const pushToast = useD5Store((s) => s.pushToast);
  const setLoginModalOpen = useD5Store((s) => s.setLoginModalOpen);
  const setDepositModalOpen = useD5Store((s) => s.setDepositModalOpen);

  const [keyName, setKeyName] = useState("My Trading Bot");
  const [newRawKey, setNewRawKey] = useState<string | null>(null);
  const [claiming, setClaiming] = useState(false);
  const [x402ProbeResult, setX402ProbeResult] = useState<string | null>(null);

  const { data: posData } = useQuery({
    queryKey: ["portfolio-positions", token],
    queryFn: () => d5Api.getPositions(token!),
    enabled: Boolean(token),
  });

  const { data: curvePosData } = useQuery({
    queryKey: ["curve-positions", token],
    queryFn: () => d5Api.getCurvePositions(token!),
    enabled: Boolean(token),
  });

  const { data: fillsData } = useQuery({
    queryKey: ["portfolio-fills", token],
    queryFn: () => d5Api.getFills(token!),
    enabled: Boolean(token),
  });

  const { data: keysData, refetch: refetchKeys } = useQuery({
    queryKey: ["portfolio-keys", token],
    queryFn: () => d5Api.getApiKeys(token!),
    enabled: Boolean(token),
  });

  const { data: x402Info } = useQuery({
    queryKey: ["x402-info"],
    queryFn: () => d5Api.getX402Info(),
  });

  const { data: vaultInfo, isError: vaultInfoError } = useQuery({
    queryKey: ["vault", user?.user_id],
    queryFn: () => d5Api.getVault(token!),
    enabled: Boolean(
      token &&
        user &&
        (user.account_kind === "smart-account" || user.stellar_address.startsWith("C")),
    ),
    staleTime: 5_000,
    refetchInterval: 15_000,
  });

  if (!authReady) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center space-y-4">
        <Wallet className="h-10 w-10 mx-auto text-[var(--ph-up)]" />
        <h1 className="text-xl font-bold">Restoring your session</h1>
        <p className="text-xs text-[var(--ph-dim)]">Checking the saved sign-in for this browser.</p>
      </div>
    );
  }

  if (!user || !token) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center space-y-4">
        <Wallet className="h-10 w-10 mx-auto text-[var(--ph-up)]" />
        <h1 className="text-xl font-bold">Sign in to view your Portfolio</h1>
        <p className="text-xs text-[var(--ph-dim)]">
          Your D5Vault USDC or guest demo balance, positions, API keys, and ELO rating live here.
        </p>
        <button
          type="button"
          onClick={() => setLoginModalOpen(true)}
          className="px-5 py-2.5 rounded-xl bg-[var(--ph-primary)] text-[var(--ph-on-primary)] text-sm font-semibold"
        >
          Sign in with Passkey
        </button>
      </div>
    );
  }

  const isLivePasskeyAccount =
    user.account_kind === "passkey" ||
    user.account_kind === "smart-account" ||
    user.stellar_address.startsWith("C");
  const hasSmartAccount =
    user.account_kind === "smart-account" || user.stellar_address.startsWith("C");
  const handleCreateKey = async () => {
    const res = await d5Api.createApiKey(token, keyName);
    setNewRawKey(res.api_key);
    await refetchKeys();
  };

  const handleClaimRewards = async () => {
    setClaiming(true);
    try {
      const res = await d5Api.claimRewards(token);
      setAuth(token, res.account, passkeyMethod);
      pushToast({
        title: `+$${res.claimed_dollars} Trade Credit Claimed`,
        detail: `Converted ${res.points_spent} Creator Reward pts`,
        tone: "info",
      });
    } catch (err) {
      pushToast({
        title: "Cannot claim yet",
        detail: (err as Error).message,
        tone: "down",
      });
    } finally {
      setClaiming(false);
    }
  };

  const handleProbeX402 = async () => {
    try {
      const res = await fetch(`${API_BASE}/trade-api/v1/x402/alpha-signal`);
      const hdr = res.headers.get("payment-required");
      if (hdr) {
        const decoded = JSON.parse(atob(hdr)) as { accepts?: unknown };
        setX402ProbeResult(
          `HTTP ${res.status} Payment Required · ${JSON.stringify(decoded.accepts)}`,
        );
      } else {
        setX402ProbeResult(`HTTP ${res.status}`);
      }
    } catch (err) {
      setX402ProbeResult((err as Error).message);
    }
  };

  const pnlNum = Number(user.realized_pnl);
  const progressPct = Math.min(100, Math.round(((user.reward_points % 500) / 500) * 100));
  const canClaim = user.reward_points >= 500;

  return (
    <div className="max-w-5xl mx-auto px-4 py-6 space-y-6">
      {/* Header Card */}
      <div className="rounded-2xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="h-14 w-14 rounded-2xl bg-[var(--ph-up)]/20 text-[var(--ph-up)] flex items-center justify-center text-lg font-black">
            {user.username.slice(0, 2).toUpperCase()}
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-bold">{user.username}</h1>
              <span className="text-xs px-2 py-0.5 rounded-full bg-[var(--ph-accent)]/15 text-[var(--ph-accent)] font-semibold">
                {user.elo_tier} · {user.elo} ELO
              </span>
            </div>
            <div className="text-xs font-mono text-[var(--ph-dim)] mt-0.5">
              {user.account_kind === "smart-account" ? "Smart account" : user.account_kind === "guest" ? "Guest demo" : "Passkey session"}: {formatShortAddress(user.stellar_address)}
            </div>
            <div className="flex items-center gap-4 text-xs text-[var(--ph-muted)] mt-2">
              <span>Volume: ${user.volume}</span>
              <span>
                Realized P&amp;L:{" "}
                <strong className={pnlNum >= 0 ? "text-[var(--ph-profit)]" : "text-[var(--ph-down)]"}>
                  {pnlNum >= 0 ? `+$${user.realized_pnl}` : `-$${Math.abs(pnlNum).toFixed(2)}`}
                </strong>
              </span>
              <span>
                Record: {user.wins}–{user.losses}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <div className="text-right mr-2">
            <div className="text-[11px] text-[var(--ph-dim)]">
              {isLivePasskeyAccount ? "Available to trade · D5Vault" : "Available demo cash"}
            </div>
            <div className="text-xl font-bold text-[var(--ph-profit)] tabular-nums">
              ${user.buying_power}
            </div>
            {hasSmartAccount && (
              <div className="space-y-0.5 text-[11px]">
                <div className="text-[var(--ph-accent)]">
                  D5Vault total ${vaultInfo?.vault_available ?? user.vault_available ?? "0.00"}
                  {user.last_vault_tx && (
                    <>
                      {" · "}
                      <a
                        className="underline"
                        href={`https://stellar.expert/explorer/testnet/tx/${user.last_vault_tx}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        vault tx
                      </a>
                    </>
                  )}
                </div>
                <div className="text-[var(--ph-muted)]">
                  Wallet USDC {vaultInfoError
                    ? "unavailable"
                    : vaultInfo
                      ? `$${vaultInfo.wallet_usdc ?? "unavailable"}`
                      : "checking…"}
                  {vaultInfo?.wallet_usdc && Number(vaultInfo.wallet_usdc) > 0
                    ? " · in wallet, outside D5Vault"
                    : ""}
                </div>
              </div>
            )}
            {Number(user.trade_credit) > 0 && (
              <div className="text-[11px] text-[var(--ph-accent)]">
                +${user.trade_credit} Trade Credit
              </div>
            )}
          </div>
        <button
          type="button"
          onClick={() => setDepositModalOpen(true)}
          className="px-4 py-2 rounded-lg bg-[var(--ph-primary)] text-[var(--ph-on-primary)] text-xs font-bold"
        >
          {hasSmartAccount ? "Deposit / withdraw USDC" : isLivePasskeyAccount ? "Set up wallet" : "Demo cash"}
        </button>
        </div>
      </div>

      {/* Value Curve + Creator Rewards */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 rounded-2xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] p-4 space-y-2">
          <div className="flex items-baseline justify-between">
            <div>
              <div className="text-xs text-[var(--ph-dim)]">Profit &amp; loss · All time</div>
              <div
                className={`text-2xl font-bold tabular-nums ${
                  pnlNum >= 0 ? "text-[var(--ph-profit)]" : "text-[var(--ph-down)]"
                }`}
              >
                {pnlNum >= 0 ? `+$${user.realized_pnl}` : `-$${Math.abs(pnlNum).toFixed(2)}`}
              </div>
            </div>
            <div className="text-xs text-[var(--ph-dim)] tabular-nums">
              {isLivePasskeyAccount ? "D5Vault to trade" : "Portfolio"}: {" "}
              <strong className="text-[var(--ph-text)]">${user.cash}</strong>
            </div>
          </div>
          <PnlChart positions={posData?.positions ?? []} currentPnl={pnlNum} />
        </div>

        <div className="rounded-2xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] p-4 flex flex-col justify-between gap-3">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold flex items-center gap-1.5">
                <Gift className="h-4 w-4 text-[var(--ph-boost)]" /> Creator Rewards
              </span>
              <span className="text-xs font-bold tabular-nums">{user.reward_points} pts</span>
            </div>
            <p className="text-xs text-[var(--ph-dim)]">
              {isLivePasskeyAccount
                ? "Post takes and build your creator reputation. Trade credit is available only in guest demo sessions."
                : "Post takes (+10 pts), get likes (+2 pts), or get copied (+5 pts). Every 500 pts = $5.00 demo trade credit."}
            </p>
            <div className="h-2 w-full rounded-full bg-[var(--ph-raised)] overflow-hidden">
              <div
                className="h-full bg-[var(--ph-boost)] transition-all"
                style={{ width: `${canClaim ? 100 : progressPct}%` }}
              />
            </div>
            <div className="text-[11px] text-[var(--ph-dim)]">
              {isLivePasskeyAccount
                ? "Guest demo credit only"
                : canClaim
                ? `Ready to claim $${Math.floor(user.reward_points / 500) * 5}.00`
                : `${500 - (user.reward_points % 500)} pts to go until your next $5.00`}
            </div>
          </div>

          <button
            type="button"
            disabled={!canClaim || claiming || isLivePasskeyAccount}
            onClick={handleClaimRewards}
            className="w-full py-2.5 rounded-xl bg-[var(--ph-boost)] text-[#0b0b11] text-xs font-bold disabled:opacity-40 transition"
          >
            {isLivePasskeyAccount
              ? "Demo credit unavailable"
              : canClaim
              ? `Claim $${Math.floor(user.reward_points / 500) * 5}.00 Credit`
              : "Claim at 500 pts"}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Positions */}
        <div className="rounded-2xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] p-4 space-y-3">
          <div className="space-y-1">
            <h2 className="text-sm font-bold">Positions</h2>
            {hasSmartAccount && (
              <p className="text-xs text-[var(--ph-dim)]">
                Winning payouts credit D5Vault after Stellar confirms settlement. Use Deposit / withdraw USDC above to move available funds to your passkey wallet.
              </p>
            )}
          </div>
          {(curvePosData?.positions ?? []).length > 0 && (
            <div className="space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ph-dim)]">
                Curve positions
              </div>
              {(curvePosData?.positions ?? []).map((p) => (
                <div
                  key={p.position_id}
                  className="rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border)] p-3 flex items-center justify-between text-xs"
                >
                  <div>
                    <div className="font-semibold">{p.market_ticker}</div>
                    <div className="text-[var(--ph-dim)]">
                      Target ${Number(p.mean).toFixed(2)} · ±{p.confidence_band_pct}% · {p.multiplier}x
                    </div>
                    {p.settlement_price && (
                      <div className="text-[var(--ph-dim)]">
                        OracleGuard close ${p.settlement_price}
                        {p.settlement_source === "oracle-guard" ? " · OracleGuard" : ""}
                      </div>
                    )}
                  </div>
                  <div className="text-right tabular-nums">
                    <div className="font-semibold">
                      {p.status === "settled" ? `Paid $${p.payout}` : `Open · $${p.stake}`}
                    </div>
                    {p.realized_pnl && (
                      <div
                        className={
                          Number(p.realized_pnl) >= 0 ? "text-[var(--ph-profit)]" : "text-[var(--ph-down)]"
                        }
                      >
                        P&amp;L ${p.realized_pnl}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
          {(posData?.positions ?? []).length === 0 && (curvePosData?.positions ?? []).length === 0 ? (
            <p className="text-xs text-[var(--ph-dim)] py-4">No positions yet. Fills from the terminal appear here.</p>
          ) : (
            <div className="space-y-2">
              {(posData?.positions ?? []).map((p) => (
                <div
                  key={p.market_ticker}
                  className="rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border)] p-3 flex items-center justify-between text-xs"
                >
                  <div>
                    <div className="font-semibold">{p.market_ticker}</div>
                    <div className="text-[var(--ph-dim)]">
                      Up: {p.up_contracts} · Down: {p.down_contracts}
                    </div>
                  </div>
                  <div className="text-right tabular-nums">
                    <div className="font-semibold">
                      {p.settled_payout !== null
                        ? hasSmartAccount
                          ? p.onchain_payout_tx
                            ? `Paid $${p.settled_payout} to D5Vault`
                            : `Result $${p.settled_payout} · payout pending`
                          : isLivePasskeyAccount
                            ? `Paid $${p.settled_payout}`
                            : `Paid $${p.settled_payout} demo cash`
                        : "Open"}
                    </div>
                    {p.onchain_payout_tx && (
                      <a
                        className="block text-[var(--ph-accent)] hover:underline"
                        href={`https://stellar.expert/explorer/testnet/tx/${p.onchain_payout_tx}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        payout tx
                      </a>
                    )}
                    <div
                      className={
                        Number(p.realized_pnl) >= 0 ? "text-[var(--ph-profit)]" : "text-[var(--ph-down)]"
                      }
                    >
                      P&amp;L ${p.realized_pnl}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Recent Fills */}
        <div className="rounded-2xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] p-4 space-y-3">
          <h2 className="text-sm font-bold">Activity &amp; Fills</h2>
          {(fillsData?.fills ?? []).length === 0 ? (
            <p className="text-xs text-[var(--ph-dim)] py-4">No fills yet.</p>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {(fillsData?.fills ?? []).slice(0, 15).map((f) => (
                <div
                  key={f.fill_id}
                  className="rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border)] p-2.5 flex items-center justify-between text-xs"
                >
                  <span>
                    {f.action.toUpperCase()} {f.outcome.toUpperCase()} {f.count} @{" "}
                    {Math.round(Number(f.price) * 100)}¢
                  </span>
                  <span className="text-[var(--ph-dim)] text-right">
                    {f.is_taker ? `Fee $${f.fee}` : `Rebate +$${f.rebate}`}
                    {f.onchain_tx && (
                      <a
                        className="block text-[var(--ph-accent)] hover:underline"
                        href={`https://stellar.expert/explorer/testnet/tx/${f.onchain_tx}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {f.onchain_method ?? "on-chain"} tx
                      </a>
                    )}
                    {!f.onchain_tx && f.onchain_status && f.onchain_status !== "skipped" && (
                      <span className="block">{f.onchain_status}</span>
                    )}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Developer Trade API Keys */}
        <div className="rounded-2xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] p-4 space-y-3">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-[var(--ph-accent)]" />
            <h2 className="text-sm font-bold">Trade API Keys</h2>
          </div>
          <p className="text-xs text-[var(--ph-dim)]">
            Keys can read markets and place limit orders (0% maker fee + rebates), never withdraw.
          </p>
          <div className="flex gap-2">
            <input
              value={keyName}
              onChange={(e) => setKeyName(e.target.value)}
              className="flex-1 rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border-input)] px-3 py-2 text-xs outline-none"
            />
            <button
              type="button"
              onClick={handleCreateKey}
              className="px-3 py-2 rounded-xl bg-[var(--ph-primary)] text-[var(--ph-on-primary)] text-xs font-semibold flex items-center gap-1"
            >
              <Plus className="h-3.5 w-3.5" /> Create Key
            </button>
          </div>
          {newRawKey && (
            <div className="rounded-xl bg-[var(--ph-up)]/10 border border-[var(--ph-up)]/30 p-3 text-xs">
              <div className="font-semibold text-[var(--ph-profit)] mb-1">
                Copy your new Live API Key (shown once):
              </div>
              <code className="font-mono break-all text-[11px]">{newRawKey}</code>
            </div>
          )}
          <div className="space-y-1.5">
            {(keysData?.api_keys ?? []).map((k) => (
              <div
                key={k.keyId}
                className="flex items-center justify-between text-xs px-3 py-2 rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border)]"
              >
                <span className="font-medium">{k.name}</span>
                <code className="font-mono text-[var(--ph-dim)]">{k.prefix}…</code>
              </div>
            ))}
          </div>
        </div>

        {/* x402 AI Agent Payment Rails */}
        <div className="rounded-2xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Bot className="h-4 w-4 text-[var(--ph-boost-gold)]" />
              <h2 className="text-sm font-bold">x402 AI Agent Rails (Stellar Testnet)</h2>
            </div>
            <button
              type="button"
              onClick={handleProbeX402}
              className="px-2.5 py-1 rounded-lg bg-[var(--ph-raised)] border border-[var(--ph-border-panel)] hover:border-[var(--ph-accent)] text-[11px] font-semibold flex items-center gap-1"
            >
              <Play className="h-3 w-3 text-[var(--ph-accent)]" /> Probe 402
            </button>
          </div>
          <p className="text-xs text-[var(--ph-dim)]">
            Autonomous agents pay USDC per request via HTTP 402 using <code className="font-mono">@x402/stellar</code>.
          </p>
          {x402Info && (
            <div className="space-y-2 text-xs">
              <div className="flex items-center gap-1.5 text-[var(--ph-profit)]">
                <Shield className="h-3.5 w-3.5" />
                <span>Facilitator: {x402Info.facilitatorMode}</span>
              </div>
              {x402Info.endpoints.map((ep) => (
                <div
                  key={ep.path}
                  className="rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border)] p-2.5 flex items-center justify-between gap-2"
                >
                  <div>
                    <div className="font-mono font-semibold text-[11px]">
                      {ep.method} {ep.path}
                    </div>
                    <div className="text-[11px] text-[var(--ph-dim)]">{ep.description}</div>
                  </div>
                  <span className="px-2 py-0.5 rounded bg-[var(--ph-boost)]/15 text-[var(--ph-boost-gold)] font-bold shrink-0">
                    {ep.price}
                  </span>
                </div>
              ))}
            </div>
          )}
          {x402ProbeResult && (
            <div className="rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-accent)]/40 p-2.5 text-[11px] font-mono break-all text-[var(--ph-accent)]">
              {x402ProbeResult}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
