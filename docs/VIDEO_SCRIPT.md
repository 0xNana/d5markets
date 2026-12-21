# d5markets demo video script

**Target runtime:** 2:30–3:00  
**Audience:** Stellar Hacks: Full Orbit judges  
**Speaker:** founder, raw voiceover + screen capture  
**Tone:** calm, specific, no hype words you cannot prove on camera

This cut shows the live Testnet product: passkey smart accounts, `D5Vault` USDC deposits, the 5m/15m terminal, Boost, market-maker depth, Stellar Expert proofs, x402 agent payments, and the labeled social feed.

Do not say the CLOB is fully collateralized by vault USDC. Matching still uses the API cash ledger. Do not mention 60-minute markets, TSLA, ANTHROPIC, ETH-15m, or a cash prize pool.

---

## Prep checklist (do this before you hit record)

### Browser and capture

- Chrome or Arc, clean profile, bookmarks bar hidden, extensions hidden.
- Record **1920×1080** at **30 or 60 fps**. If the UI feels cramped, use 1440×900 and scale the browser to 110%.
- Hide the OS dock/taskbar if it covers the terminal footer.
- Mic: close, dry room, peaks around **-6 dB**. No music under the first take; add a quiet bed later if needed.
- Speak at about **145 words per minute**. Pause on transaction hashes.

### Tabs to open, left to right

1. `https://d5markets.vercel.app/`
2. `https://d5markets.vercel.app/trade/btc-5m`
3. `https://d5markets.vercel.app/trade/btc-15m`
4. `https://d5markets.vercel.app/feed`
5. `https://d5markets.vercel.app/portfolio`
6. `https://d5markets.vercel.app/docs/smart-contracts`
7. `https://api-production-b5b77b52.up.railway.app/health`
8. `https://api-production-b5b77b52.up.railway.app/trade-api/v1/exchange/status`
9. Stellar Expert contract pages:
   - [D5Vault](https://stellar.expert/explorer/testnet/contract/CCSPWYSW4WNKRWNU3KEKXWEORQ4TGLC6IF65PULDA7E4JCOSZAVMN7I6)
   - [OracleGuard](https://stellar.expert/explorer/testnet/contract/CBVI4CSQNFP3ARJ6V6RJ7KEIIKJTIMDVYPQHUQ34R5GSKHNI7NAL6KPJ)
   - [MarketSettlement](https://stellar.expert/explorer/testnet/contract/CAVK3Q3IZOIONZCL3VHXP75XBKNW6O6NIKEUP3ICIKFBHKOPZCO3HVGW)
   - [USDC SAC](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA)
   - [Reflector CEX](https://stellar.expert/explorer/testnet/contract/CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63)

### Fresh proofs to collect 10 minutes before recording

Window hashes expire from the “current” story every 5 minutes. Pull live ones:

```bash
curl -s "https://api-production-b5b77b52.up.railway.app/trade-api/v1/markets?status=open&series_ticker=btc-5m"
curl -s "https://api-production-b5b77b52.up.railway.app/trade-api/v1/markets?status=settled&series_ticker=btc-5m"
```

Open these Stellar Expert URLs in extra tabs:

- Current BTC 5m `onchain_open_tx` → `https://stellar.expert/explorer/testnet/tx/<hash>`
- Latest settled BTC 5m `onchain_settle_tx` → same pattern
- After the vault deposit in Shot 2, keep that deposit hash ready

Confirm the open market JSON shows `strike_source` of `oracle-guard` or `local-twap-fallback`. Film whichever badge the terminal actually shows. Do not claim OracleGuard if the badge says local TWAP fallback.

### Account prep

- Use a **new passkey handle** so the smart-account deploy is visible, or a returning handle if deploy takes too long on camera. If deploy is slow, pre-create the account and film reconnect + deposit.
- Have a guest path ready only as a backup. The hero path is **Continue with Passkey**.
- If `POST /portfolio/vault/fund-usdc` fails because inventory is unset, fund the `C...` smart account from [Circle Testnet USDC](https://faucet.circle.com/) first, then deposit.

### Shot hygiene

- Dark mode for the terminal.
- Start BTC 5m with at least ~90 seconds left on the clock so Boost is still available.
- Keep the order book visible. The market maker should already be quoting.

---

## Timed script

### 0:00–0:20 — Hook and the Stellar opportunity

**Picture**

- Landing page hero: “5-Minute Directional Markets Built for Speed & Certainty.”
- Brief hover on the live BTC preview card.
- Scroll once through the live market row: BTC 5m, ETH 5m, SOL 5m, XLM 5m, AAPL 15m, NVDA 15m, BTC 15m, OPENAI 15m.
- Click **Launch Terminal**.

**Voiceover**

> Prediction markets usually lock capital for days. d5markets runs five- and fifteen-minute Up or Down windows on Stellar Testnet. Humans trade from a passkey smart account. AI agents pay per request with x402. The contracts, oracle, and USDC rail are already live on Testnet.

### 0:20–0:55 — Passkey smart account and D5Vault deposit

**Picture**

- On `/trade`, click **Login**.
- Type a short handle. Click **Continue with Passkey**. Complete the browser prompt.
- After sign-in, show the `C...` smart-account address if the header or cash modal exposes it.
- Open the cash / deposit modal. Switch to **D5Vault USDC**.
- Fund Testnet USDC if needed, enter `10`, click **Deposit**, approve the passkey.
- Click **View confirmed Stellar Expert tx** and hold on the successful `deposit` invocation.

**Voiceover**

> Sign-in is a real WebAuthn passkey. The app verifies that credential, then deploys or reconnects a secp256r1 smart account. After that, an Ed25519 session key can authorize later fills. Guest mode still exists, and it stays demo cash only. Here I fund Testnet USDC and deposit into D5Vault. That transaction is public on Stellar Expert.

### 0:55–1:35 — Live terminal, Boost, and market-maker depth

**Picture**

- BTC 5m terminal: **To beat**, live spot, 60s TWAP, countdown.
- Switch once to BTC 15m, then back to BTC 5m.
- Show the order book depth. Click a resting bid so the ticket flips to Limit at that price. Submit a small post-only limit if time allows.
- Toggle **Boost** on, stake `$10`, show the Boost strike line on the chart, place the Boost.
- Optional: flash AAPL 15m so the **Synthetic demo** badge is visible, then return to BTC.

**Voiceover**

> The terminal is a one-cent to ninety-nine-cent book. The market maker quotes three levels on each side, so there is depth as soon as a window opens. Limit orders can rest post-only. Boost is the leveraged ticket: I stake a fixed amount, max loss is that stake, and payout scales with each price step past my entry, capped at one hundred times. BTC steps are one hundred dollars. ETH is ten. SOL is one. XLM is one cent. OPENAI has Boost turned off. Stock and OpenAI windows use a labeled synthetic feed.

### 1:35–2:05 — On-chain proofs and OracleGuard badges

**Picture**

- On the BTC 5m rules panel, show the strike badge: **OracleGuard** or **Local TWAP fallback**.
- Click **On-chain open tx**. Hold on Stellar Expert `open_window`.
- Switch to a recently settled BTC 5m window, click **On-chain settle tx**, hold on `settle_window`.
- Cut to the three contract tabs on Stellar Expert, two seconds each.
- Optional: `/docs/smart-contracts` for the same IDs.

**Voiceover**

> Crypto windows are not just a chart. The scheduler submits open_window and settle_window to MarketSettlement on Testnet. Strike and close prices prefer OracleGuard, which reads Reflector. If oracle history is too thin, the window is labeled local TWAP fallback. Those hashes are the proof. Guest fills still settle on the matching engine. Vault-funded crypto fills can also mirror with mint_pair when both sides can authorize.

### 2:05–2:30 — x402 agent flow and social copy trading

**Picture**

- `/portfolio`: scroll to the x402 panel. Click **Probe 402**. Hold on the HTTP 402 payload: `stellar:testnet`, USDC SAC, `$0.01`.
- If a funded agent key is ready, run `pnpm --filter x402-agent start` in a terminal and show `alpha-signal` then `agent-order`. If not, stay on the probe plus `/trade-api/v1/x402/info`.
- `/feed`: show **Demo** badges on seeded takes, then click **Copy $5** on one take.

**Voiceover**

> Agents do not need the UI. They hit an HTTP 402 challenge, pay Testnet USDC, and call alpha-signal or agent-order. The order is bound to the verified Stellar payer. Execution still lands on the off-chain book. The social feed is labeled honestly: Demo rows are seeded personas. Copy trade still places a real five-dollar order for the signed-in trader.

### 2:30–2:50 — Mainnet roadmap and close

**Picture**

- Return to `/trade` with the live BTC chart ticking.
- End card: `d5markets.vercel.app` and the three contract IDs.

**Voiceover**

> Next is Mainnet: vault balances become CLOB buying power, the same three contracts redeploy against Pubnet USDC, and a second oracle turns the deviation guard on. d5markets is live on Testnet today. Trade a window, verify the hash, and send an agent through x402.

If the take runs long, cut the AAPL flash and the agent CLI. Keep the passkey deposit, one Boost, and both Stellar Expert hashes.

---

## Exact shot list

| Time | Shot | URL / target | Must be readable |
| :--- | :--- | :--- | :--- |
| 0:00 | Landing hero + market row | `https://d5markets.vercel.app/` | 5m / 15m markets, Launch Terminal |
| 0:20 | Passkey modal | `/trade` Login | Continue with Passkey |
| 0:32 | Smart account + vault tab | Cash modal → D5Vault USDC | `C...` address, Deposit |
| 0:45 | Deposit proof | Stellar Expert tx | `deposit` success |
| 0:55 | BTC 5m terminal | `/trade/btc-5m` | To beat, TWAP, countdown, book |
| 1:10 | Limit from the book | Order book click | Limit price filled from the bid |
| 1:20 | Boost | Order ticket Boost on | `$10` stake, strike line |
| 1:35 | Source badges | Rules panel | OracleGuard or Local TWAP fallback |
| 1:42 | Open proof | Stellar Expert | `open_window` |
| 1:52 | Settle proof | Stellar Expert | `settle_window` |
| 2:05 | x402 probe | `/portfolio` | HTTP 402, `$0.01`, Testnet USDC |
| 2:16 | Feed + copy | `/feed` | Demo badge, Copy $5 |
| 2:30 | Close | `/trade` + end card | Live chart, product URL |

---

## Lines to avoid

- “Fully on-chain order book”
- “Gasless forever” (the relayer sponsors smart-account fees when enabled; do not generalize)
- “Every fill is on Stellar” (guest fills and skipped counterparties stay off-chain)
- “Mint Testnet USDC from the faucet” (the faucet credits demo cash)
- “Win the $1,000 prize pool”
- Any market that is not in the live series table

---

## After the take

1. Trim passkey and RPC waits. Keep the successful Expert pages.
2. Punch in on: passkey prompt, vault deposit hash, order-book click, Boost toggle, OracleGuard badge, `open_window`, 402 payload.
3. Lower thirds, if used, stay factual:
   - `Passkey smart account · secp256r1`
   - `D5Vault · Testnet USDC`
   - `OracleGuard · Reflector SEP-40`
   - `x402 · HTTP 402`
4. Export 1080p. Keep a 60-second cut with the same facts for social.
