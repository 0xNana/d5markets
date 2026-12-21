"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Check,
  Copy,
  Fingerprint,
  KeyRound,
  Search,
  Sparkles,
  Wallet,
  X,
} from "lucide-react";
import { d5Api } from "@/lib/api";
import { createOrConnectPasskeyWallet, formatShortAddress } from "@/lib/passkey";
import { useD5Store } from "@/lib/store";

export function PasskeyLoginModal() {
  const open = useD5Store((s) => s.loginModalOpen);
  const setOpen = useD5Store((s) => s.setLoginModalOpen);
  const setAuth = useD5Store((s) => s.setAuth);

  const [username, setUsername] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handlePasskey = async () => {
    setLoading(true);
    setError(null);
    try {
      const wallet = await createOrConnectPasskeyWallet(username || undefined);
      setAuth(wallet.token, wallet.user, wallet.method);
      setOpen(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleGuest = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await d5Api.authGuest(username || undefined);
      setAuth(res.token, res.user, "delegated-session");
      setOpen(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4">
      <div className="w-full max-w-md rounded-2xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] p-6 shadow-2xl">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <div className="h-8 w-8 rounded-lg bg-[var(--ph-up)]/15 text-[var(--ph-up)] flex items-center justify-center">
              <Fingerprint className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold">Sign in to d5markets</h2>
              <p className="text-xs text-[var(--ph-dim)]">
                Passkey smart account · Guest stays demo-only
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="p-1.5 rounded-lg text-[var(--ph-dim)] hover:bg-[var(--ph-hover)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <label className="block text-xs text-[var(--ph-muted)] mb-1.5">
          Trader handle (optional)
        </label>
        <input
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          placeholder="e.g. StellarWhale"
          className="w-full rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border-input)] px-3 py-2.5 text-sm outline-none focus:border-[var(--ph-accent)] mb-4"
        />

        {error && (
          <div className="mb-3 rounded-lg bg-[var(--ph-down)]/15 border border-[var(--ph-down)]/30 px-3 py-2 text-xs text-[var(--ph-down)]">
            {error}
          </div>
        )}

        <button
          type="button"
          disabled={loading}
          onClick={handlePasskey}
          className="w-full flex items-center justify-center gap-2 rounded-xl bg-[var(--ph-primary)] text-[var(--ph-on-primary)] font-semibold py-2.5 text-sm hover:opacity-90 disabled:opacity-50 transition mb-2.5"
        >
          <Fingerprint className="h-4 w-4" />
          {loading ? "Waiting for passkey..." : "Continue with Passkey"}
        </button>

        <button
          type="button"
          disabled={loading}
          onClick={handleGuest}
          className="w-full flex items-center justify-center gap-2 rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border-button)] text-[var(--ph-text)] font-medium py-2.5 text-sm hover:bg-[var(--ph-hover)] disabled:opacity-50 transition"
        >
          <KeyRound className="h-4 w-4" />
          Instant Demo Session ($100 demo cash + $10 credit)
        </button>

        <p className="mt-4 text-[11px] text-[var(--ph-dim)] text-center leading-relaxed">
          Passkey sign-in verifies WebAuthn, then deploys or reconnects a secp256r1 smart account when the factory and vault are configured. Guest mode stays demo cash only.
        </p>
      </div>
    </div>
  );
}

export function SearchMarketsModal() {
  const router = useRouter();
  const open = useD5Store((s) => s.searchModalOpen);
  const setOpen = useD5Store((s) => s.setSearchModalOpen);
  const series = useD5Store((s) => s.series);
  const [query, setQuery] = useState("");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen(!open);
      } else if (e.key === "Escape" && open) {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, setOpen]);

  if (!open) return null;

  const grouped = new Map<string, typeof series>();
  for (const s of series) {
    const q = query.trim().toLowerCase();
    if (
      q &&
      !s.symbol.toLowerCase().includes(q) &&
      !s.name.toLowerCase().includes(q) &&
      !s.category.toLowerCase().includes(q)
    ) {
      continue;
    }
    const arr = grouped.get(s.symbol) ?? [];
    arr.push(s);
    grouped.set(s.symbol, arr);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/65 backdrop-blur-sm pt-20 p-4"
      onClick={() => setOpen(false)}
    >
      <div
        className="w-full max-w-lg rounded-2xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-[var(--ph-border)]">
          <Search className="h-4 w-4 text-[var(--ph-dim)]" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search stocks, pre-IPO and crypto…"
            className="flex-1 bg-transparent text-sm outline-none placeholder:text-[var(--ph-dim)]"
          />
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="text-[11px] px-1.5 py-0.5 rounded bg-[var(--ph-raised)] text-[var(--ph-dim)] border border-[var(--ph-border)]"
          >
            Esc
          </button>
        </div>

        <div className="max-h-96 overflow-y-auto p-2">
          <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--ph-dim)]">
            Markets
          </div>
          {grouped.size === 0 ? (
            <div className="p-6 text-center text-sm text-[var(--ph-dim)]">
              Nothing matches &ldquo;{query}&rdquo;
            </div>
          ) : (
            Array.from(grouped.entries()).map(([sym, items]) => {
              const first = items[0]!;
              return (
                <div
                  key={sym}
                  className="flex items-center justify-between px-3 py-2.5 rounded-xl hover:bg-[var(--ph-hover)] transition"
                >
                  <button
                    type="button"
                    onClick={() => {
                      router.push(`/trade/${first.series_ticker}`);
                      setOpen(false);
                    }}
                    className="flex items-center gap-3 text-left flex-1"
                  >
                    <div className="h-8 w-8 rounded-full bg-[var(--ph-raised)] border border-[var(--ph-border-panel)] flex items-center justify-center text-xs font-bold">
                      {sym.slice(0, 3)}
                    </div>
                    <div>
                      <div className="text-sm font-medium">
                        {first.name} ({sym})
                      </div>
                      <div className="text-xs text-[var(--ph-dim)] capitalize">
                        {first.category} · Up or Down
                      </div>
                    </div>
                  </button>
                  <div className="flex items-center gap-1.5">
                    {items.map((item) => (
                      <button
                        key={item.series_ticker}
                        type="button"
                        onClick={() => {
                          router.push(`/trade/${item.series_ticker}`);
                          setOpen(false);
                        }}
                        className="px-2 py-1 rounded-lg text-xs font-medium bg-[var(--ph-raised)] border border-[var(--ph-border-panel)] hover:border-[var(--ph-accent)] transition"
                      >
                        {item.cadence_secs / 60} min
                      </button>
                    ))}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

export function DepositModal() {
  const open = useD5Store((s) => s.depositModalOpen);
  const setOpen = useD5Store((s) => s.setDepositModalOpen);
  const token = useD5Store((s) => s.token);
  const user = useD5Store((s) => s.user);
  const setAuth = useD5Store((s) => s.setAuth);
  const passkeyMethod = useD5Store((s) => s.passkeyMethod);

  const isSmartAccount = Boolean(
    user && (user.account_kind === "smart-account" || user.stellar_address.startsWith("C")),
  );
  const [tab, setTab] = useState<"faucet" | "crypto">(isSmartAccount ? "crypto" : "faucet");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [depositAmount, setDepositAmount] = useState("10");
  const [vaultInfo, setVaultInfo] = useState<{
    vault_available: string | null;
    wallet_usdc: string | null;
    last_vault_tx: string | null;
  } | null>(null);
  const [lastTx, setLastTx] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !token || !isSmartAccount) return;
    void d5Api.getVault(token).then((info) => {
      setVaultInfo({
        vault_available: info.vault_available,
        wallet_usdc: info.wallet_usdc,
        last_vault_tx: info.last_vault_tx,
      });
    }).catch(() => undefined);
  }, [open, token, isSmartAccount]);

  if (!open || !user || !token) return null;

  const handleFaucet = async (amount: number) => {
    setBusy(true);
    setNotice(null);
    try {
      await d5Api.faucet(token, amount);
      const acct = await d5Api.getAccount(token);
      setAuth(token, acct.account, passkeyMethod);
      setNotice(`Added $${amount.toFixed(2)} demo cash to your buying power.`);
    } catch (err) {
      setNotice((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const copyAddress = () => {
    navigator.clipboard.writeText(user.stellar_address);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4"
      onClick={() => setOpen(false)}
    >
      <div
        className="w-full max-w-md rounded-2xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <Wallet className="h-4 w-4 text-[var(--ph-up)]" />
            <h2 className="text-base font-semibold">Demo cash &amp; Testnet addresses</h2>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="p-1.5 rounded-lg text-[var(--ph-dim)] hover:bg-[var(--ph-hover)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border)] mb-4">
          <button
            type="button"
            onClick={() => setTab("faucet")}
            className={`py-1.5 text-xs font-medium rounded-lg transition ${
              tab === "faucet"
                ? "bg-[var(--ph-active)] text-[var(--ph-text)]"
                : "text-[var(--ph-dim)]"
            }`}
          >
            Demo Faucet
          </button>
          <button
            type="button"
            onClick={() => setTab("crypto")}
            className={`py-1.5 text-xs font-medium rounded-lg transition ${
              tab === "crypto"
                ? "bg-[var(--ph-active)] text-[var(--ph-text)]"
                : "text-[var(--ph-dim)]"
            }`}
          >
            {isSmartAccount ? "D5Vault USDC" : "On-chain addresses"}
          </button>
        </div>

        {tab === "faucet" ? (
          <div>
            <p className="text-xs text-[var(--ph-muted)] mb-3">
              Credits <strong>demo cash</strong> on the off-chain matching engine. This does not mint or deposit Testnet USDC into <code className="font-mono">D5Vault</code>.
            </p>
            <div className="grid grid-cols-3 gap-2 mb-3">
              {[100, 500, 1000].map((amt) => (
                <button
                  key={amt}
                  type="button"
                  disabled={busy}
                  onClick={() => handleFaucet(amt)}
                  className="py-2.5 rounded-xl bg-[var(--ph-up)]/15 border border-[var(--ph-up)]/40 text-[var(--ph-profit)] font-semibold text-sm hover:bg-[var(--ph-up)]/25 disabled:opacity-50 transition"
                >
                  +${amt}
                </button>
              ))}
            </div>
            {notice && (
              <div className="rounded-lg bg-[var(--ph-up)]/10 border border-[var(--ph-up)]/30 px-3 py-2 text-xs text-[var(--ph-profit)] flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 shrink-0" />
                {notice}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            <div className="rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border)] p-3">
              <div className="text-[11px] text-[var(--ph-dim)] mb-1">
                {isSmartAccount ? "Passkey smart account" : "Guest demo address"}
              </div>
              <div className="flex items-center justify-between gap-2">
                <code className="text-xs font-mono truncate">{user.stellar_address}</code>
                <button
                  type="button"
                  onClick={copyAddress}
                  className="px-2 py-1 rounded-lg bg-[var(--ph-hover)] text-xs flex items-center gap-1 shrink-0"
                >
                  {copied ? <Check className="h-3 w-3 text-[var(--ph-up)]" /> : <Copy className="h-3 w-3" />}
                  {formatShortAddress(user.stellar_address)}
                </button>
              </div>
            </div>
            {isSmartAccount ? (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border)] p-3">
                    <div className="text-[11px] text-[var(--ph-dim)]">D5Vault USDC</div>
                    <div className="font-semibold tabular-nums">${vaultInfo?.vault_available ?? user.vault_available ?? "0.00"}</div>
                  </div>
                  <div className="rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border)] p-3">
                    <div className="text-[11px] text-[var(--ph-dim)]">Wallet USDC</div>
                    <div className="font-semibold tabular-nums">${vaultInfo?.wallet_usdc ?? "0.00"}</div>
                  </div>
                </div>
                <p className="text-xs text-[var(--ph-muted)] leading-relaxed">
                  Fund the smart account with Testnet USDC, then sign <code className="font-mono">D5Vault.deposit</code> with your passkey. Guest faucet credits stay demo cash.
                </p>
                <div className="flex gap-2">
                  <input
                    value={depositAmount}
                    onChange={(e) => setDepositAmount(e.target.value)}
                    className="flex-1 rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border-input)] px-3 py-2 text-sm outline-none"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      setNotice(null);
                      try {
                        await d5Api.fundTestnetUsdc(token, Number(depositAmount) || 10);
                        const { depositVaultWithPasskey } = await import("@/lib/smart-account");
                        const hash = await depositVaultWithPasskey(Number(depositAmount) || 10);
                        const confirmed = await d5Api.confirmVaultDeposit(token, hash, Number(depositAmount) || 10);
                        setAuth(token, confirmed.account, passkeyMethod);
                        setLastTx(hash);
                        setNotice(`Deposited Testnet USDC into D5Vault.`);
                      } catch (err) {
                        setNotice((err as Error).message);
                      } finally {
                        setBusy(false);
                      }
                    }}
                    className="px-3 py-2 rounded-xl bg-[var(--ph-up)] text-[#0b0b11] text-xs font-bold disabled:opacity-50"
                  >
                    {busy ? "Signing..." : "Deposit"}
                  </button>
                </div>
                {(lastTx || vaultInfo?.last_vault_tx) && (
                  <a
                    className="block text-xs text-[var(--ph-accent)] hover:underline"
                    href={`https://stellar.expert/explorer/testnet/tx/${lastTx ?? vaultInfo?.last_vault_tx}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    View confirmed Stellar Expert tx
                  </a>
                )}
                {notice && (
                  <div className="rounded-lg bg-[var(--ph-up)]/10 border border-[var(--ph-up)]/30 px-3 py-2 text-xs text-[var(--ph-profit)]">
                    {notice}
                  </div>
                )}
              </div>
            ) : (
              <div className="text-xs text-[var(--ph-muted)] leading-relaxed">
                Guest sessions use demo cash only. Sign in with a passkey smart account to deposit Testnet USDC into D5Vault.
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
