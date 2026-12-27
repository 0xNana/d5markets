"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import {
  Check,
  Copy,
  ExternalLink,
  Fingerprint,
  KeyRound,
  Search,
  Wallet,
  X,
} from "lucide-react";
import { d5Api } from "@/lib/api";
import {
  createPasskeyWallet,
  cancelPasskeyAttempt,
  formatShortAddress,
  getSavedPasskeyWallet,
  recoverSmartAccountWithPasskey,
  signInWithPasskey,
  type PasskeyProgressStep,
} from "@/lib/passkey";
import { useD5Store } from "@/lib/store";

const PASSKEY_STEP_LABEL: Record<PasskeyProgressStep, string> = {
  requesting: "Contacting the D5 passkey service…",
  passkey: "Approve the passkey prompt in this browser…",
  verifying: "Verifying WebAuthn credential…",
  deploying: "Deploying secp256r1 smart account…",
  connecting: "Reconnecting smart account…",
  session: "Enabling trading session key…",
};

type DepositStep = "idle" | "checking" | "signing" | "confirming" | "confirmed";

function passkeyErrorMessage(err: unknown): string {
  const message = err instanceof Error ? err.message : "Passkey request failed.";
  const normalized = message.toLowerCase();
  if ((err instanceof Error && err.name === "AbortError") || normalized.includes("abort")) {
    return "Passkey request canceled. You can try again.";
  }
  if (
    normalized.includes("not allowed") ||
    normalized.includes("notallowederror") ||
    normalized.includes("timed out") ||
    normalized.includes("operation either timed out")
  ) {
    return "This browser did not complete the passkey request. Retry from the browser profile where your passkey is saved.";
  }
  return message;
}

export function PasskeyLoginModal() {
  const open = useD5Store((s) => s.loginModalOpen);
  const setOpen = useD5Store((s) => s.setLoginModalOpen);
  const setAuth = useD5Store((s) => s.setAuth);

  const [username, setUsername] = useState("");
  const [recoveryAddress, setRecoveryAddress] = useState(
    () => getSavedPasskeyWallet()?.contractId ?? "",
  );
  const [showRecovery, setShowRecovery] = useState(false);
  const [loading, setLoading] = useState<"passkey" | "guest" | null>(null);
  const [passkeyAction, setPasskeyAction] = useState<"sign-in" | "create" | "recover" | null>(null);
  const [progress, setProgress] = useState<PasskeyProgressStep | null>(null);
  const [error, setError] = useState<string | null>(null);
  const modalOpenRef = useRef(open);

  useEffect(() => {
    modalOpenRef.current = open;
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        modalOpenRef.current = false;
        cancelPasskeyAttempt();
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, setOpen]);

  if (!open) return null;

  const handlePasskey = async (action: "sign-in" | "create") => {
    setLoading("passkey");
    setPasskeyAction(action);
    setError(null);
    setProgress("passkey");
    try {
      const wallet =
        action === "create"
          ? await createPasskeyWallet(username || undefined, setProgress)
          : await signInWithPasskey(setProgress);
      setAuth(wallet.token, wallet.user, wallet.method);
      setOpen(false);
    } catch (err) {
      if (modalOpenRef.current) setError(passkeyErrorMessage(err));
    } finally {
      setLoading(null);
      setPasskeyAction(null);
      setProgress(null);
    }
  };

  const handleGuest = async () => {
    setLoading("guest");
    setError(null);
    setProgress(null);
    try {
      const res = await d5Api.authGuest(username || undefined);
      setAuth(res.token, res.user, "delegated-session");
      setOpen(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(null);
    }
  };

  const handleRecovery = async () => {
    setLoading("passkey");
    setPasskeyAction("recover");
    setError(null);
    setProgress("passkey");
    try {
      const wallet = await recoverSmartAccountWithPasskey(recoveryAddress, setProgress);
      setAuth(wallet.token, wallet.user, wallet.method);
      setOpen(false);
    } catch (err) {
      if (modalOpenRef.current) setError(passkeyErrorMessage(err));
    } finally {
      setLoading(null);
      setPasskeyAction(null);
      setProgress(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="d5-login-title"
    >
      <div className="w-full max-w-md rounded-2xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] p-5 sm:p-6 shadow-2xl">
        <div className="flex items-start justify-between mb-5 gap-3">
          <div className="flex items-start gap-3">
            <div className="h-9 w-9 rounded-lg bg-[var(--ph-raised)] border border-[var(--ph-border)] text-[var(--ph-text)] flex items-center justify-center shrink-0">
              <Fingerprint className="h-4 w-4" />
            </div>
            <div>
              <h2 id="d5-login-title" className="text-base font-semibold tracking-tight">Sign in or create an account</h2>
              <p className="text-xs text-[var(--ph-dim)] mt-0.5">
                Passkey smart account recommended · Guest stays demo-only
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              modalOpenRef.current = false;
              cancelPasskeyAttempt();
              setError(null);
              setOpen(false);
            }}
            className="p-1.5 rounded-lg text-[var(--ph-dim)] hover:bg-[var(--ph-hover)]"
            aria-label="Close sign-in"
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
          className="w-full rounded-lg bg-[var(--ph-raised)] border border-[var(--ph-border-input)] px-3 py-2.5 text-sm outline-none focus:border-[var(--ph-accent)] mb-4"
        />

        {error && (
          <div className="mb-3 rounded-lg bg-[var(--ph-down)]/15 border border-[var(--ph-down)]/30 px-3 py-2 text-xs text-[var(--ph-down)]">
            {error}
          </div>
        )}

        {loading === "passkey" && progress && (
          <div className="mb-3 rounded-lg border border-[var(--ph-border-panel)] bg-[var(--ph-raised)] px-3 py-2.5">
            <div className="text-[11px] font-semibold text-[var(--ph-text)]">
              {PASSKEY_STEP_LABEL[progress]}
            </div>
            <div className="mt-2 h-1 rounded-full bg-[var(--ph-border)] overflow-hidden">
              <div
                className="h-full bg-[var(--ph-text)]/70 transition-all"
                style={{
                  width:
                    progress === "passkey"
                      ? "20%"
                      : progress === "verifying"
                        ? "45%"
                        : progress === "deploying" || progress === "connecting"
                          ? "70%"
                          : "90%",
                }}
              />
            </div>
          </div>
        )}

        {loading === "passkey" && progress === "passkey" && (
          <p className="mb-3 text-[11px] leading-relaxed text-[var(--ph-dim)]">
            If no passkey prompt appears, cancel and retry from the browser profile where your D5 passkey is saved.
          </p>
        )}

        {loading === "passkey" &&
          (progress === "requesting" || progress === "passkey" || progress === "verifying") && (
            <button
              type="button"
              onClick={cancelPasskeyAttempt}
              className="mb-3 w-full rounded-lg border border-[var(--ph-border-panel)] text-[var(--ph-muted)] py-2 text-xs hover:bg-[var(--ph-hover)]"
            >
              Cancel passkey request
            </button>
          )}

        <button
          type="button"
          disabled={Boolean(loading)}
          onClick={() => handlePasskey("sign-in")}
          className="w-full flex items-center justify-center gap-2 rounded-lg bg-[var(--ph-primary)] text-[var(--ph-on-primary)] font-semibold py-2.5 text-sm hover:opacity-90 disabled:opacity-50 transition"
        >
          <Fingerprint className="h-4 w-4" />
          {loading === "passkey" && passkeyAction === "sign-in"
            ? "Signing in with passkey…"
            : "Sign in with Passkey"}
        </button>
        <div className="mt-1.5 mb-3 text-center text-[10px] uppercase tracking-[0.12em] text-[var(--ph-dim)]">
          Returning user
        </div>

        {showRecovery ? (
          <div className="mb-4 rounded-xl border border-[var(--ph-border-panel)] bg-[var(--ph-raised)] p-3">
            <label htmlFor="d5-recovery-address" className="mb-1.5 block text-xs text-[var(--ph-muted)]">
              Existing smart-account address
            </label>
            <input
              id="d5-recovery-address"
              value={recoveryAddress}
              onChange={(event) => setRecoveryAddress(event.target.value)}
              placeholder="C..."
              maxLength={56}
              autoComplete="off"
              spellCheck={false}
              className="mb-2 w-full rounded-lg bg-[var(--ph-surface)] border border-[var(--ph-border-input)] px-3 py-2.5 text-xs font-mono outline-none focus:border-[var(--ph-accent)]"
            />
            <button
              type="button"
              disabled={Boolean(loading)}
              onClick={handleRecovery}
              className="w-full rounded-lg bg-[var(--ph-primary)] text-[var(--ph-on-primary)] font-semibold py-2.5 text-sm hover:opacity-90 disabled:opacity-50 transition"
            >
              {loading === "passkey" && passkeyAction === "recover"
                ? "Recovering smart account…"
                : "Recover with Passkey"}
            </button>
            <p className="mt-2 text-[11px] leading-relaxed text-[var(--ph-dim)]">
              Recovery checks your passkey against the signer already stored on this Stellar Testnet account.
            </p>
          </div>
        ) : (
          <button
            type="button"
            disabled={Boolean(loading)}
            onClick={() => setShowRecovery(true)}
            className="mb-4 w-full rounded-lg border border-[var(--ph-border-panel)] text-[var(--ph-muted)] py-2 text-xs hover:bg-[var(--ph-hover)] disabled:opacity-50 transition"
          >
            Recover an existing smart account
          </button>
        )}

        <button
          type="button"
          disabled={Boolean(loading)}
          onClick={() => handlePasskey("create")}
          className="w-full flex items-center justify-center gap-2 rounded-lg bg-[var(--ph-raised)] border border-[var(--ph-border-panel)] text-[var(--ph-text)] font-medium py-2.5 text-sm hover:bg-[var(--ph-hover)] disabled:opacity-50 transition"
        >
          <Fingerprint className="h-4 w-4" />
          {loading === "passkey" && passkeyAction === "create"
            ? "Creating passkey account…"
            : "Create account with Passkey"}
        </button>
        <div className="mt-1.5 mb-3 text-center text-[10px] uppercase tracking-[0.12em] text-[var(--ph-dim)]">
          New user
        </div>

        <button
          type="button"
          disabled={Boolean(loading)}
          onClick={handleGuest}
          className="w-full flex items-center justify-center gap-2 rounded-lg bg-[var(--ph-raised)] border border-[var(--ph-border-panel)] text-[var(--ph-text)] font-medium py-2.5 text-sm hover:bg-[var(--ph-hover)] disabled:opacity-50 transition"
        >
          <KeyRound className="h-4 w-4" />
          {loading === "guest" ? "Starting guest demo…" : "Guest Demo"}
        </button>
        <p className="mt-2 text-[11px] text-[var(--ph-dim)] text-center">
          Guest Demo starts with $100 demo cash + $10 credit. No vault deposit.
        </p>

        <p className="mt-4 text-[11px] text-[var(--ph-dim)] text-center leading-relaxed">
          Passkey sign-in verifies WebAuthn, then deploys or reconnects a secp256r1 smart account when the factory and vault are configured.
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
            placeholder="Search crypto markets…"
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

  const isLivePasskeyAccount = Boolean(
    user &&
      (user.account_kind === "passkey" ||
        user.account_kind === "smart-account" ||
        user.stellar_address.startsWith("C")),
  );
  const hasSmartAccount = Boolean(
    user && (user.account_kind === "smart-account" || user.stellar_address.startsWith("C")),
  );
  const [tab, setTab] = useState<"faucet" | "crypto" | null>(null);
  const [vaultAction, setVaultAction] = useState<"deposit" | "withdraw">("deposit");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [depositAmount, setDepositAmount] = useState("10");
  const [withdrawAmount, setWithdrawAmount] = useState("");
  const [depositStep, setDepositStep] = useState<DepositStep>("idle");
  const [withdrawStep, setWithdrawStep] = useState<DepositStep>("idle");
  const [lastTx, setLastTx] = useState<string | null>(null);
  const [lastWithdrawalTx, setLastWithdrawalTx] = useState<string | null>(null);
  const [authorizationRecoveryAddress, setAuthorizationRecoveryAddress] = useState<string | null>(null);
  const activeTab = isLivePasskeyAccount ? "crypto" : (tab ?? "faucet");
  const authorizationRecoveryNeeded = authorizationRecoveryAddress === user?.stellar_address;

  const {
    data: vaultInfo,
    refetch: refetchVault,
    isError: vaultInfoError,
  } = useQuery({
    queryKey: ["vault", user?.user_id],
    queryFn: () => d5Api.getVault(token!),
    enabled: open && Boolean(token) && hasSmartAccount,
    staleTime: 0,
  });

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, setOpen]);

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

  const handleVaultDeposit = async () => {
    const amount = Number(depositAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setNotice("Enter a deposit amount greater than zero.");
      return;
    }
    setBusy(true);
    setNotice(null);
    setLastTx(null);
    setLastWithdrawalTx(null);
    setWithdrawStep("idle");
    try {
      setDepositStep("checking");
      const wallet = await d5Api.getVault(token);
      if (wallet.session_key_recovery_required) {
        throw new Error(
          "This smart account still requires an older D5 settlement signer that this session cannot access. The deposit was not submitted. Restore that signer before attempting account authorization again.",
        );
      }
      if (!wallet.vault_deposit_rules_ready) {
        throw new Error(
          "D5 deposit authorization is not ready. Set up the D5Vault and USDC contract rules with this passkey.",
        );
      }
      if (wallet.wallet_usdc === null) {
        throw new Error("Could not read the smart-account USDC balance. Try again shortly.");
      }
      const walletBalance = Number(wallet.wallet_usdc);
      if (walletBalance < amount) {
        throw new Error("Get Circle Testnet USDC and send it to this smart-account address, then retry the deposit.");
      }
      setDepositStep("signing");
      const { depositVaultWithPasskey } = await import("@/lib/smart-account");
      const hash = await depositVaultWithPasskey(amount);
      setDepositStep("confirming");
      const confirmed = await d5Api.confirmVaultDeposit(token, hash, amount);
      setAuth(token, confirmed.account, passkeyMethod);
      setLastTx(hash);
      setDepositStep("confirmed");
      setNotice("Deposited Testnet USDC into D5Vault.");
      await refetchVault().catch(() => undefined);
    } catch (err) {
      setDepositStep("idle");
      const message = (err as Error).message;
      if (message.includes("Error(Auth, InvalidAction)")) {
        setAuthorizationRecoveryAddress(user.stellar_address);
        setNotice(
          "Stellar rejected this passkey authorization during simulation. No USDC moved. Set up deposit authorization, then retry.",
        );
      } else {
        setNotice(message);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleVaultWithdrawal = async () => {
    const amount = Number(withdrawAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setNotice("Enter a withdrawal amount greater than zero.");
      return;
    }
    setBusy(true);
    setNotice(null);
    setLastTx(null);
    setLastWithdrawalTx(null);
    setDepositStep("idle");
    try {
      setWithdrawStep("checking");
      const wallet = await d5Api.getVault(token);
      if (!wallet.vault_withdraw_rules_ready) {
        throw new Error(
          "D5Vault withdrawal authorization is not ready. Set up the D5Vault rule with this passkey.",
        );
      }
      if (wallet.vault_available === null) {
        throw new Error("Could not read your D5Vault balance. Try again shortly.");
      }
      if (Number(wallet.vault_available) < amount) {
        throw new Error("The withdrawal amount is greater than your available D5Vault balance.");
      }
      setWithdrawStep("signing");
      const { withdrawVaultWithPasskey } = await import("@/lib/smart-account");
      const hash = await withdrawVaultWithPasskey(amount, user.stellar_address);
      setLastWithdrawalTx(hash);
      setWithdrawStep("confirming");
      const confirmed = await d5Api.confirmVaultWithdrawal(token, hash);
      setAuth(token, confirmed.account, passkeyMethod);
      setWithdrawStep("confirmed");
      setNotice(`Withdrew $${amount.toFixed(2)} USDC to your passkey wallet.`);
      await refetchVault().catch(() => undefined);
    } catch (err) {
      setWithdrawStep("idle");
      const message = (err as Error).message;
      if (message.includes("Error(Auth, InvalidAction)")) {
        setAuthorizationRecoveryAddress(user.stellar_address);
        setNotice("Stellar rejected the withdrawal authorization. No USDC moved. Set up D5Vault authorization, then retry.");
      } else {
        setNotice(message);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleAuthorizationRecovery = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const current = await d5Api.getVault(token);
      if (current.session_key_recovery_required) {
        throw new Error(
          "This smart account still requires an older D5 settlement signer that this session cannot access. No authorization was submitted. Restore that signer before continuing.",
        );
      }
      const { enableSmartAccountSessionKey } = await import("@/lib/smart-account");
      await enableSmartAccountSessionKey(token);
      const refreshed = await d5Api.getVault(token);
      await refetchVault();
      if (!refreshed.vault_deposit_rules_ready) {
        throw new Error(
          "D5 deposit authorization is still incomplete. Approve the D5Vault and USDC rule prompts, then retry.",
        );
      }
      if (!refreshed.onchain_rules_ready) {
        throw new Error(
          "D5 settlement authorization is still incomplete. Approve the MarketSettlement session rule with your passkey, then retry.",
        );
      }
      setAuthorizationRecoveryAddress(null);
      setNotice("D5 deposit and settlement authorization are ready. Your wallet USDC is unchanged.");
    } catch (err) {
      try {
        const refreshed = await d5Api.getVault(token);
        await refetchVault();
        if (refreshed.vault_deposit_rules_ready) {
          setAuthorizationRecoveryAddress(null);
        }
      } catch {
        // Keep the recovery error visible when the readiness refresh also fails.
      }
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

  const confirmedTx = lastWithdrawalTx ?? lastTx ?? vaultInfo?.last_vault_tx ?? user.last_vault_tx ?? null;
  const depositStepLabel =
    depositStep === "checking"
      ? "Checking smart-account USDC…"
      : depositStep === "signing"
        ? "Waiting for passkey signature on D5Vault.deposit…"
        : depositStep === "confirming"
          ? "Confirming vault deposit with the API…"
          : depositStep === "confirmed"
            ? "Deposit confirmed"
            : null;
  const withdrawStepLabel =
    withdrawStep === "checking"
      ? "Checking D5Vault balance…"
      : withdrawStep === "signing"
        ? "Waiting for passkey signature on D5Vault.withdraw…"
        : withdrawStep === "confirming"
          ? "Confirming withdrawal with Stellar…"
          : withdrawStep === "confirmed"
            ? "Withdrawal confirmed"
            : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      onClick={() => setOpen(false)}
      role="dialog"
      aria-modal="true"
      aria-labelledby="d5-deposit-title"
    >
      <div
        className="w-full max-w-md rounded-2xl bg-[var(--ph-surface)] border border-[var(--ph-border-panel)] p-5 sm:p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <Wallet className="h-4 w-4 text-[var(--ph-muted)]" />
            <h2 id="d5-deposit-title" className="text-base font-semibold">Cash and D5Vault</h2>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="p-1.5 rounded-lg text-[var(--ph-dim)] hover:bg-[var(--ph-hover)]"
            aria-label="Close cash modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className={`grid ${isLivePasskeyAccount ? "grid-cols-1" : "grid-cols-2"} gap-1 p-1 rounded-lg bg-[var(--ph-raised)] border border-[var(--ph-border)] mb-4`}>
          {!isLivePasskeyAccount && (
            <button
              type="button"
              onClick={() => setTab("faucet")}
              className={`py-1.5 text-xs font-medium rounded-md transition ${
                activeTab === "faucet"
                  ? "bg-[var(--ph-active)] text-[var(--ph-text)]"
                  : "text-[var(--ph-dim)]"
              }`}
            >
              Demo cash
            </button>
          )}
          <button
            type="button"
            onClick={() => setTab("crypto")}
            className={`py-1.5 text-xs font-medium rounded-md transition ${
              activeTab === "crypto"
                ? "bg-[var(--ph-active)] text-[var(--ph-text)]"
                : "text-[var(--ph-dim)]"
            }`}
          >
              {hasSmartAccount ? "D5Vault USDC" : isLivePasskeyAccount ? "Wallet setup" : "On-chain addresses"}
          </button>
        </div>

        {activeTab === "faucet" ? (
          <div>
            <p className="text-xs text-[var(--ph-muted)] mb-3 leading-relaxed">
              Credits <strong>demo cash</strong> on the off-chain matching engine. This does not mint or deposit Testnet USDC into <code className="font-mono">D5Vault</code>.
            </p>
            <div className="grid grid-cols-3 gap-2 mb-3">
              {[100, 500, 1000].map((amt) => (
                <button
                  key={amt}
                  type="button"
                  disabled={busy}
                  onClick={() => handleFaucet(amt)}
                  className="py-2.5 rounded-lg bg-[var(--ph-raised)] border border-[var(--ph-border-panel)] text-[var(--ph-text)] font-semibold text-sm hover:border-[var(--ph-border-button)] disabled:opacity-50 transition tabular-nums"
                >
                  +${amt}
                </button>
              ))}
            </div>
            {notice && (
              <div className="rounded-lg bg-[var(--ph-raised)] border border-[var(--ph-border-panel)] px-3 py-2 text-xs text-[var(--ph-secondary)]">
                {notice}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            <div className="rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border)] p-3">
              <div className="text-[11px] text-[var(--ph-dim)] mb-1">
                {hasSmartAccount ? "Passkey smart account" : "Guest demo address"}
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
            {hasSmartAccount ? (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border)] p-3">
                    <div className="text-[11px] text-[var(--ph-dim)]">Available in D5Vault</div>
                    <div className="font-semibold tabular-nums">
                      ${vaultInfo
                        ? vaultInfo.vault_available ?? "Unavailable"
                        : vaultInfoError
                          ? "Unavailable"
                          : user.vault_available ?? "0.00"}
                    </div>
                  </div>
                  <div className="rounded-xl bg-[var(--ph-raised)] border border-[var(--ph-border)] p-3">
                    <div className="text-[11px] text-[var(--ph-dim)]">Wallet USDC</div>
                    <div className="font-semibold tabular-nums">
                      ${vaultInfo
                        ? vaultInfo.wallet_usdc ?? "Unavailable"
                        : vaultInfoError
                          ? "Unavailable"
                          : "Loading…"}
                    </div>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-[var(--ph-raised)] border border-[var(--ph-border)]" role="group" aria-label="D5Vault action">
                  <button
                    type="button"
                    disabled={busy}
                    aria-pressed={vaultAction === "deposit"}
                    onClick={() => { setVaultAction("deposit"); setNotice(null); }}
                    className={`py-2 text-xs font-semibold rounded-md transition ${vaultAction === "deposit" ? "bg-[var(--ph-active)] text-[var(--ph-text)]" : "text-[var(--ph-dim)]"}`}
                  >
                    Deposit
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    aria-pressed={vaultAction === "withdraw"}
                    onClick={() => { setVaultAction("withdraw"); setNotice(null); }}
                    className={`py-2 text-xs font-semibold rounded-md transition ${vaultAction === "withdraw" ? "bg-[var(--ph-active)] text-[var(--ph-text)]" : "text-[var(--ph-dim)]"}`}
                  >
                    Withdraw
                  </button>
                </div>
                {vaultInfoError ? (
                  <div
                    id="vault-deposit-readiness"
                    role="status"
                    className="rounded-lg border border-[var(--ph-border-panel)] bg-[var(--ph-raised)] px-3 py-2 text-xs text-[var(--ph-secondary)]"
                  >
                    Could not verify the smart-account deposit permissions. Refresh this panel before depositing.
                    <button
                      type="button"
                      onClick={() => void refetchVault()}
                      className="ml-1 font-semibold text-[var(--ph-accent)] underline underline-offset-2"
                    >
                      Retry
                    </button>
                  </div>
                ) : vaultInfo?.session_key_recovery_required ? (
                  <div
                    id="vault-deposit-readiness"
                    role="alert"
                    className="rounded-lg border border-[var(--ph-down)]/35 bg-[var(--ph-down)]/10 px-3 py-2 text-xs text-[var(--ph-secondary)]"
                  >
                    This account still requires an older D5 settlement signer that this session cannot access. No deposit or authorization has been submitted. Restore the original signer before continuing.
                  </div>
                ) : (
                  (vaultInfo &&
                    (!vaultInfo.vault_withdraw_rules_ready ||
                      !vaultInfo.vault_deposit_rules_ready ||
                      !vaultInfo.onchain_rules_ready)) ||
                  authorizationRecoveryNeeded
                ) ? (
                  <div
                    id="vault-deposit-readiness"
                    role="status"
                    className="rounded-lg border border-[var(--ph-border-panel)] bg-[var(--ph-raised)] px-3 py-2 text-xs text-[var(--ph-secondary)]"
                  >
                    {!vaultInfo?.vault_withdraw_rules_ready ? (
                      "D5Vault wallet authorization needs setup. Approve the D5Vault rule with this passkey."
                    ) : !vaultInfo.vault_deposit_rules_ready ? (
                      "D5 deposit authorization needs setup. Approve the D5Vault and USDC rule prompts with this passkey. Your wallet USDC stays in your account until you deposit."
                    ) : (
                      "D5 settlement authorization needs setup. Approve the MarketSettlement session rule with this passkey before trading."
                    )}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleAuthorizationRecovery()}
                      className="ml-1 font-semibold text-[var(--ph-accent)] underline underline-offset-2 disabled:opacity-50"
                    >
                      {busy ? "Waiting for passkey…" : "Set up authorization"}
                    </button>
                  </div>
                ) : null}
                {vaultAction === "deposit" ? (
                  <div className="space-y-3">
                    <p className="text-xs text-[var(--ph-muted)] leading-relaxed">
                      Add Circle Testnet USDC to this passkey wallet, then deposit it into D5Vault to trade. Demo cash is separate.
                    </p>
                    <a
                      href="https://faucet.circle.com/"
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center justify-between gap-2 rounded-lg border border-[var(--ph-accent)]/35 bg-[var(--ph-accent)]/10 px-3 py-2.5 text-xs font-semibold text-[var(--ph-accent)] hover:border-[var(--ph-accent)]/60"
                    >
                      <span>Get Circle Testnet USDC · choose Stellar Testnet</span>
                      <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                    </a>
                    <div className="space-y-1">
                      <label className="text-[11px] text-[var(--ph-dim)]" htmlFor="vault-deposit-amount">Amount to deposit</label>
                      <div className="flex gap-2">
                        <input
                          id="vault-deposit-amount"
                          type="number"
                          inputMode="decimal"
                          min="0.01"
                          step="0.01"
                          value={depositAmount}
                          onChange={(e) => setDepositAmount(e.target.value)}
                          disabled={busy || !vaultInfo?.vault_deposit_rules_ready || vaultInfo.session_key_recovery_required || authorizationRecoveryNeeded || vaultInfoError}
                          className="min-w-0 flex-1 rounded-lg bg-[var(--ph-raised)] border border-[var(--ph-border-input)] px-3 py-2 text-sm outline-none tabular-nums disabled:opacity-50"
                        />
                        <button
                          type="button"
                          disabled={busy || !vaultInfo?.vault_deposit_rules_ready || vaultInfo.session_key_recovery_required || authorizationRecoveryNeeded || vaultInfoError || vaultInfo?.wallet_usdc === null || !vaultInfo?.wallet_usdc || !Number.isFinite(Number(depositAmount)) || Number(depositAmount) <= 0 || Number(depositAmount) > Number(vaultInfo?.wallet_usdc)}
                          onClick={() => void handleVaultDeposit()}
                          className="px-4 py-2 rounded-lg bg-[var(--ph-primary)] text-[var(--ph-on-primary)] text-xs font-bold disabled:opacity-50"
                        >
                          {busy && depositStep !== "idle"
                            ? "Working…"
                            : vaultInfoError
                              ? "Unavailable"
                              : !vaultInfo
                                ? "Checking…"
                                : vaultInfo.vault_deposit_rules_ready && !authorizationRecoveryNeeded
                                  ? "Deposit"
                                  : "Setup needed"}
                        </button>
                      </div>
                      <div className="text-[11px] text-[var(--ph-muted)]">Wallet available: ${vaultInfo?.wallet_usdc ?? "checking…"} USDC</div>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <p className="text-xs text-[var(--ph-muted)] leading-relaxed">
                      Send available D5Vault USDC back to this passkey wallet. Funds reserved by open positions stay in the vault until they settle.
                    </p>
                    <div className="space-y-1">
                      <label className="text-[11px] text-[var(--ph-dim)]" htmlFor="vault-withdraw-amount">Amount to withdraw</label>
                      <div className="flex gap-2">
                        <input
                          id="vault-withdraw-amount"
                          type="number"
                          inputMode="decimal"
                          min="0.01"
                          step="0.01"
                          value={withdrawAmount}
                          onChange={(e) => setWithdrawAmount(e.target.value)}
                          disabled={busy || !vaultInfo?.vault_withdraw_rules_ready || vaultInfoError || !vaultInfo?.vault_available || Number(vaultInfo.vault_available) <= 0}
                          className="min-w-0 flex-1 rounded-lg bg-[var(--ph-raised)] border border-[var(--ph-border-input)] px-3 py-2 text-sm outline-none tabular-nums disabled:opacity-50"
                        />
                        <button
                          type="button"
                          disabled={busy || !vaultInfo?.vault_available || Number(vaultInfo.vault_available) <= 0 || vaultInfoError}
                          onClick={() => setWithdrawAmount(vaultInfo?.vault_available ?? "0")}
                          className="px-3 py-2 rounded-lg bg-[var(--ph-raised)] border border-[var(--ph-border)] text-xs font-semibold disabled:opacity-50"
                        >
                          Max
                        </button>
                        <button
                          type="button"
                          disabled={busy || !vaultInfo || !vaultInfo.vault_withdraw_rules_ready || vaultInfoError || !vaultInfo.vault_available || Number(vaultInfo.vault_available) <= 0 || !Number.isFinite(Number(withdrawAmount)) || Number(withdrawAmount) <= 0 || Number(withdrawAmount) > Number(vaultInfo.vault_available)}
                          onClick={() => void handleVaultWithdrawal()}
                          className="px-4 py-2 rounded-lg bg-[var(--ph-primary)] text-[var(--ph-on-primary)] text-xs font-bold disabled:opacity-50"
                        >
                          {busy && withdrawStep !== "idle"
                            ? "Working…"
                            : vaultInfoError
                              ? "Unavailable"
                              : !vaultInfo
                                ? "Checking…"
                                : !vaultInfo.vault_withdraw_rules_ready
                                  ? "Setup needed"
                                  : "Withdraw"}
                        </button>
                      </div>
                      <div className="text-[11px] text-[var(--ph-muted)]">Available to withdraw: ${vaultInfo?.vault_available ?? "checking…"} USDC</div>
                    </div>
                  </div>
                )}
                {vaultAction === "withdraw" && withdrawStepLabel && (
                  <div className="rounded-lg border border-[var(--ph-border-panel)] bg-[var(--ph-raised)] px-3 py-2 text-xs text-[var(--ph-secondary)]">
                    {withdrawStepLabel}
                  </div>
                )}
                {depositStepLabel && (
                  <div className="rounded-lg border border-[var(--ph-border-panel)] bg-[var(--ph-raised)] px-3 py-2 text-xs text-[var(--ph-secondary)]">
                    {depositStepLabel}
                  </div>
                )}
                {confirmedTx && (
                  <a
                    className="flex items-center justify-between gap-2 rounded-lg border border-[var(--ph-accent)]/35 bg-[var(--ph-accent)]/10 px-3 py-2.5 text-xs font-semibold text-[var(--ph-accent)] hover:border-[var(--ph-accent)]/60"
                    href={`https://stellar.expert/explorer/testnet/tx/${confirmedTx}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <span>View confirmed Stellar Expert tx</span>
                    <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                  </a>
                )}
                {notice && (
                  <div className="rounded-lg bg-[var(--ph-raised)] border border-[var(--ph-border-panel)] px-3 py-2 text-xs text-[var(--ph-secondary)]">
                    {notice}
                  </div>
                )}
              </div>
            ) : isLivePasskeyAccount ? (
              <div className="text-xs text-[var(--ph-muted)] leading-relaxed">
                Your passkey is signed in, but its Stellar smart account is not ready yet. Finish smart-account setup before funding or trading with USDC.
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
