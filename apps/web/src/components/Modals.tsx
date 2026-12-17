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
      const res = await d5Api.authPasskey({
        username: wallet.username,
        stellar_address: wallet.stellarAddress,
        credential_id: wallet.credentialId,
      });
      setAuth(res.token, res.user, wallet.method);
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
                Stellar Passkey Smart Account · Gasless 1-tap trading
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
          {loading ? "Enabling Smart Account..." : "Continue with Passkey (secp256r1)"}
        </button>

        <button
          type="button"
          disabled={loading}
          onClick={handleGuest}
          className="w-full flex items-center justify-center gap-2 rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border-button)] text-[var(--ph-text)] font-medium py-2.5 text-sm hover:bg-[var(--ph-hover)] disabled:opacity-50 transition"
        >
          <KeyRound className="h-4 w-4" />
          Instant Demo Session ($100 USDC + $10 Credit)
        </button>

        <p className="mt-4 text-[11px] text-[var(--ph-dim)] text-center leading-relaxed">
          One approval creates your Stellar Testnet Smart Account with delegated session keys — trades execute with no wallet popups.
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

  const [tab, setTab] = useState<"faucet" | "crypto">("faucet");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  if (!open || !user || !token) return null;

  const handleFaucet = async (amount: number) => {
    setBusy(true);
    setNotice(null);
    try {
      await d5Api.faucet(token, amount);
      const acct = await d5Api.getAccount(token);
      setAuth(token, acct.account, passkeyMethod);
      setNotice(`Added $${amount.toFixed(2)} Testnet USDC to your buying power.`);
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
            <h2 className="text-base font-semibold">Deposit USDC (Stellar Testnet)</h2>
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
            Testnet Faucet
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
            USDC SAC / CCTP
          </button>
        </div>

        {tab === "faucet" ? (
          <div>
            <p className="text-xs text-[var(--ph-muted)] mb-3">
              Instant Testnet USDC credit into your <code className="font-mono">D5Vault</code> balance for live trading and judge demos.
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
                Your Stellar Smart Account Address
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
            <div className="text-xs text-[var(--ph-muted)] leading-relaxed">
              Send Testnet USDC (SAC <code className="font-mono text-[11px]">CBIELTK6...MXQDAMA</code>) directly on Stellar, or route cross-chain USDC via Circle CCTP.
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
