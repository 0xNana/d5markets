# d5markets — Hackathon Demo Video Production Script

> **Target Runtime:** 2:35 – 2:50 (Main Hackathon Submission) + 0:55 X/Launch Cut  
> **Live Production URLs:** `https://d5markets.vercel.app` (Web) · `https://api-production-b5b77b52.up.railway.app` (API / WS)  
> **Target Audience:** Stellar Hacks Full Orbit judges — highlight **real UX speed**, **Soroban smart contract architecture**, **Reflector SEP-40 TWAP oracle integrity**, **Passkey Smart Accounts**, and **@x402/stellar AI agent micropayments**.

---

## 0. Pre-Recording Checklist (Do This Before Hitting Record)

1. **Deploy the latest Landing Page cleanup** (after removing the hero status strip):
   ```bash
   git add apps/web/src/components/LandingPage.tsx video_script.md
   git commit -m "chore: remove hero status strip and add demo video script"
   git push origin main
   ```
   Wait for Vercel to finish deploying `https://d5markets.vercel.app/`.
2. **Browser setup:**
   - Open an **Incognito / clean guest Chrome profile** at `1440×900` (or `1920×1080` at `110%` zoom) with bookmarks bar hidden (`Ctrl+Shift+B`) and zero extensions showing.
   - Start on `https://d5markets.vercel.app/` in **Dark Mode** (we'll toggle to Light Mode on camera in Shot 1, then back to Dark Mode for the terminal).
   - Pre-warm `https://d5markets.vercel.app/trade` in a second tab (or just click **Launch Terminal** — both work cleanly now that CORS & Railway are live).
3. **Audio & recording:**
   - Record at `60 fps`, mic crisp (`-6 dB` peak, no room echo), background synth/ambient bed under `-24 dB`.
   - Speak cleanly at ~145–155 WPM — confident, concise, zero filler ("um", "so basically").

---

## 1. Main Hackathon Submission Script (2:40)

### Shot 1 — Hook & Institutional Landing Page (`0:00 – 0:22`)
- **URL:** `https://d5markets.vercel.app/`
- **On-Screen Action:**
  - Start on the Hero section (`5-Minute Directional Markets Built for Speed & Certainty.`).
  - Point cursor briefly at the live ticking Hero BTC preview card (`Now` spot updating live).
  - Click the **Light/Dark theme toggle** in the header (Dark → Light → Dark) to showcase dual-theme institutional polish.
  - Scroll slightly down to flash the multi-asset live market cards (`Crypto`, `US Equities`, `Pre-IPO`), then click **Launch Terminal**.
- **Voiceover (~52 words):**
  > "Most prediction markets lock your capital for weeks and feel like 2015 spreadsheets. Meet **d5markets** — institutional 5-minute directional markets on **Stellar**. Trade fully collateralized **$1.00 USDC** Up/Down intervals across crypto, US equities, and Pre-IPO valuations — settled trustlessly every 5 minutes with zero gas popups."

---

### Shot 2 — Passkey Smart Account & 1-Click Faucet (`0:22 – 0:48`)
- **URL:** `https://d5markets.vercel.app/trade`
- **On-Screen Action:**
  - Terminal loads cleanly with the floating sidebar (`BTC`, `ETH`, `SOL`, `XLM`, `AAPL`, `NVDA`, `OPENAI`) and live 1 Hz spot chart.
  - Click **Login** in the top-right header to open the Passkey Smart Account modal.
  - Enter a crisp handle (e.g. `orbit_trader`) and click **Continue with Passkey (secp256r1)**.
  - Once signed in, click the green **`Cash $...`** pill in the header to open **Testnet Faucet** → click **`+$500`** to mint Testnet USDC in 1 click and show buying power update immediately.
- **Voiceover (~58 words):**
  > "Onboarding takes three seconds. No seed phrases, no extension friction — **d5markets** uses Stellar **secp256r1 Passkey Smart Accounts** for gasless, one-tap execution. Let's mint a Testnet USDC stack from the faucet, and our buying power is live immediately. Now look at the terminal."

---

### Shot 3 — Live CLOB, Reflector TWAP & Click-to-Fill Limit Order (`0:48 – 1:22`)
- **URL:** `https://d5markets.vercel.app/trade/btc-5m`
- **On-Screen Action:**
  - Hover briefly over **`To beat`** strike, **`Now · 1 Hz Spot`**, **`TWAP`**, and the live **`5 min`** / **`15 min`** countdown pills (`OracleGuard` 60s Reflector SEP-40 TWAP).
  - Switch markets once in the left sidebar (`BTC` → `SOL` or `NVDA` → back to `BTC`) to show instant sparkline + chart switching.
  - In the **Order book** (`Up Bids` / `Down Bids` with horizontal depth bars and live spread), **click a resting bid level (e.g., `48¢`)** — show the Order Ticket automatically flip to **Limit** pre-filled at `48¢`.
  - Click **Buy Up · limit** → toast confirmation pops in the corner and the notification bell updates.
- **Voiceover (~78 words):**
  > "At the top, **Reflector SEP-40 TWAP** locks our opening strike and governs settlement so no flash wick can rig a window. Every market streams 1 Hz spot updates alongside a real, off-chain-fast, on-chain-settled central limit order book quoted live by our market maker bot. Watch this: clicking any bid level in the depth book pre-populates a **Limit** order at zero maker fee — one click, resting on the book."

---

### Shot 4 — 100× Boost (Capped Downside, No Liquidations) (`1:22 – 1:48`)
- **URL:** `https://d5markets.vercel.app/trade/btc-5m` (Order Ticket)
- **On-Screen Action:**
  - Toggle the **Boost** switch ON in the Order Ticket.
  - Select `$10` stake (or `$25`) and click **Buy Up Boost · $10**.
  - Point cursor at the newly plotted **`Boost $...` strike line** rendered directly on the `lightweight-charts` canvas and the open Boost card showing live P&L + **Cash Out** button.
- **Voiceover (~56 words):**
  > "Want linear upside without margin calls? Flip on **Boost**. You stake a fixed dollar amount for up to **100×** linear payout as spot moves past your entry strike — your max loss is strictly capped at your stake, with zero liquidation risk and instant cash-out anytime before the final 60 seconds."

---

### Shot 5 — Explore Bundles, Social Feed & Elo Arena (`1:48 – 2:10`)
- **URLs:** `/explore` → `/feed` → `/leaderboard` (via the floating left sidebar)
- **On-Screen Action:**
  - Click **Explore** (`/explore`): briefly show the full grid across Crypto, Stocks, and Pre-IPO with live probability split bars and countdowns.
  - Click **Feed** (`/feed`): show **Live Trade Feed** with real-time fills + trader takes and 1-click **Copy Trade** buttons.
  - Click **Leaderboard** (`/leaderboard`): show **Trader Leaderboards** with Elo tiers (`Diamond 2`, `Bronze 3`, etc.) and live tournament banner.
- **Voiceover (~46 words):**
  > "Around the terminal sits a complete social trading arena: **Browse Markets** and atomic multi-market **Bundles** on Explore, real-time fills and one-click **Copy Trading** in the Live Feed, and seasonal **Elo Leaderboards** ranking human and bot traders side by side."

---

### Shot 6 — Portfolio, Creator Rewards & `@x402/stellar` AI Agent Rails (`2:10 – 2:32`)
- **URL:** `https://d5markets.vercel.app/portfolio`
- **On-Screen Action:**
  - Click **Portfolio** (`/portfolio`): show the cumulative P&L chart, **Claim at 500 pts** rewards bar, **Trade API Keys** section, and scroll to **x402 AI Agent Rails (Stellar Testnet)**.
  - Click **Probe 402** → highlight the live HTTP `402 Payment Required` JSON/header response (`@x402/stellar` asset + `payTo` + `100000` stroops / `$0.01 USDC` on `stellar:testnet`).
- **Voiceover (~52 words):**
  > "And **d5markets** isn't just for humans — it's agent-native. In Portfolio, alongside live P&L, Creator Rewards, and Trade API keys, clicking **Probe 402** hits our live `@x402/stellar` paywall. Autonomous AI agents pay **$0.01 USDC** per request over HTTP 402 to consume live Reflector TWAP alpha signals and execute programmatically."

---

### Shot 7 — Live Soroban Contracts & Closing (`2:32 – 2:45`)
- **URL:** `https://d5markets.vercel.app/docs/smart-contracts` (or quick split-screen with Stellar Expert / docs table)
- **On-Screen Action:**
  - Click **Docs** → open **Smart Contracts** (`/docs/smart-contracts`) showing the 3 deployed Soroban Testnet contracts:
    - `D5Vault`: `CCSPWYSW4WNKRWNU3KEKXWEORQ4TGLC6IF65PULDA7E4JCOSZAVMN7I6`
    - `OracleGuard`: `CBVI4CSQNFP3ARJ6V6RJ7KEIIKJTIMDVYPQHUQ34R5GSKHNI7NAL6KPJ`
    - `MarketSettlement`: `CAVK3Q3IZOIONZCL3VHXP75XBKNW6O6NIKEUP3ICIKFBHKOPZCO3HVGW`
  - End cleanly back on `/trade` with live chart ticking.
- **Voiceover (~34 words):**
  > "Everything is live right now on Stellar Testnet across three deployed Soroban contracts — **D5Vault**, **OracleGuard**, and **MarketSettlement**. Fast as a CEX, settled on Stellar, built for humans and AI agents. Welcome to **d5markets**."

---

## 2. Post-Production & Editing Punch-Up Notes

- **Zoom Cuts (115%–125%):** Punch in smoothly on 4 key moments so viewers on laptops/phones clearly read the UI:
  1. Passkey modal + Faucet `$500` click.
  2. Order book depth click (`48¢` auto-filling Limit mode).
  3. `Boost` toggle + strike line appearing on the `lightweight-charts` canvas.
  4. `Probe 402` response box in `/portfolio`.
- **Lower-Third Callouts (minimal, clean monospace):**
  - `Passkey Smart Account (secp256r1)`
  - `Reflector SEP-40 · 60s TWAP Settlement`
  - `100× Boost · Zero Margin Liquidation`
  - `@x402/stellar · HTTP 402 Agent Rails`
- **Pacing Rule:** Trim any 1–2s loading waits (`0.2x` speedup or clean cut) so the mouse moves immediately on every beat.

---

## 3. Bonus: 55-Second X / Launch Cut (Same Footage!)

> "Prediction markets take weeks to settle. **d5markets** gives you 5-minute Up/Down markets on **Stellar** across BTC, SOL, NVDA, and OpenAI — with zero gas popups.
>
> Sign in with a **secp256r1 Passkey** in 3 seconds, grab Testnet USDC, and click any level in the live depth book for 0%-fee limit orders — or flip on **100× Boost** for capped-downside linear upside right on the chart.
>
> Every window settles trustlessly via **Reflector SEP-40 TWAP**, AI agents pay per call over **@x402/stellar** HTTP 402, and all three Soroban contracts are live on Testnet today.
>
> Try the terminal now at **d5markets.vercel.app**."
