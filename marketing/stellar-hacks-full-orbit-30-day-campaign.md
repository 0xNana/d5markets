# d5markets: 30-day Full Orbit promotion kit

**Prepared:** 24 December 2026  
**Campaign dates:** 24 December 2026–22 January 2027 (Africa/Accra, UTC)  
**Primary event:** Stellar Hacks: Full Orbit, hosted on DoraHacks

## Campaign frame

### Positioning

**Short-window prediction markets on Stellar Testnet, with passkeys for people and x402 payments for agents.**

d5markets is a 5- and 15-minute Up/Down market terminal. People can sign in with passkey smart accounts. Agents can pay Testnet USDC for API requests through x402. The CLOB, matching, buying power, and demo-cash payouts run off-chain. Crypto window lifecycle, vault deposits, and oracle checks use Stellar Testnet contracts. Fill mirroring is disabled by default. Keep those rails distinct in every demo and post.

### Audience and action

- **Stellar builders and judges:** open the live app, inspect the public source, and follow the README to verify what runs.
- **Wallet and agent developers:** try the passkey flow or the x402 reference agent, then send a concrete integration question or piece of feedback.
- **People curious about prediction markets:** explore the testnet demo and share usability feedback. Do not frame this as a live-money trading service.

Primary CTA: [Open the d5markets terminal](https://d5markets.vercel.app/trade).  
Developer CTA: [Read the source on GitHub](https://github.com/0xNana/d5markets).  
Docs: [d5markets product docs](https://d5markets.vercel.app/docs).

### Tie promotion to the published judging rubric

The event is listed with four criteria: working product, innovation, market fit, and code quality. Promotion should help a reviewer verify each one: show a real product path, explain the combination of passkeys and x402, invite useful feedback from plausible users, and point to the public code and run instructions. Social engagement is not a substitute for those proofs.

### Claim guardrails

- Call it a **Stellar Testnet** build. Don’t call it mainnet, live-money, or production trading.
- Say trades and payouts are on the off-chain demo-cash ledger. Some crypto window, vault, and x402 actions use Testnet contracts; don’t imply every fill settles on-chain.
- Stocks and OPENAI windows use synthetic demo feeds. Don’t describe them as oracle-backed or live assets.
- The API’s x402 signal endpoint costs $0.01 Testnet USDC and agent-order endpoint costs $0.02 Testnet USDC. Keep “Testnet” next to those amounts.
- The oracle path can use a local TWAP fallback when Reflector history is sparse. Don’t promise every window has an oracle-derived result.
- Don’t invent user counts, volume, returns, partnerships, audit status, or judge reactions.
- Separate what is built today from the roadmap. Mainnet deployment and vault-backed buying power are future work.

## Timing

The currently available event listings place the deadline on **29 December 2026**. That leaves six daily posts in this calendar (24–29 December) before the deadline; the remaining posts build product awareness and developer feedback after submissions close. Confirm the countdown on the official DoraHacks page before publishing a last-call post: [official event page](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail).

## Ready visual pack

Seven reusable 1200 × 675 explainer cards, a 3D-style orbital hero, a vertical story poster, and two silent motion clips are ready in [marketing/visuals](visuals/README.md). The asset map assigns graphics to every campaign topic. The motion pieces are abstract product promotion, while the explainer cards carry the technical details.

The live terminal is available for accurate product proof. If you capture it, keep the demo labels visible and hide account details and keys. The browser view showed active BTC data and the demo-cash settlement note during this pass.

## 30-day posting calendar

The copy below is written to work on X or LinkedIn. Add the terminal, repo, or docs link named in each CTA. Use `#Stellar` and `#Soroban` selectively; avoid hashtag blocks.

### Day 1 — Thu, 24 Dec: The one-line story

**Visual:** Use [the 3D orbital promo clip](visuals/10-three-d-orbit-promo.mp4) or [cover card](visuals/01-cover-human-agent.png).  
**Copy:**

> I’m building d5markets: short-window Up/Down markets on Stellar Testnet, with passkeys for people and x402 payments for agents. The terminal runs 5- and 15-minute crypto windows. It’s a testnet demo: matching and demo-cash payouts run off-chain, while selected crypto, vault, and x402 flows use Stellar Testnet. Try it or inspect the code: https://d5markets.vercel.app/trade

### Day 2 — Fri, 25 Dec: Passkeys for the human path

**Visual:** Use the [passkey flow card](visuals/02-human-passkey-path.png).  
**Copy:**

> A five-minute market shouldn’t start with a seed-phrase detour. d5markets uses a secp256r1 passkey smart account so a person can sign in with a familiar device prompt, then explore the Stellar Testnet terminal. This is a demo environment, not live-money trading. See the flow: https://d5markets.vercel.app/docs

### Day 3 — Sat, 26 Dec: Show the product working

**Visual:** Use the [3D orbital promo clip](visuals/10-three-d-orbit-promo.mp4). Pair the caption with the live terminal link for the real product path.  
**Copy:**

> Here’s the product path in one take: open a BTC 5-minute window, choose Up or Down, place a demo-cash order, and watch the market update. The matching engine is off-chain; this clip is a working Testnet demo, not proof that every trade settles on Stellar. Try the terminal: https://d5markets.vercel.app/trade

### Day 4 — Sun, 27 Dec: The agent path

**Visual:** Use the [x402 agent flow card](visuals/03-x402-agent-flow.png).  
**Copy:**

> d5markets has a second entry point: an agent can discover the API, pay Testnet USDC through x402, and request a signal or agent order. The signal endpoint is $0.01 Testnet USDC; the order endpoint is $0.02 Testnet USDC. The order executes on the off-chain demo book. Code and setup: https://github.com/0xNana/d5markets/tree/main/examples/x402-agent

### Day 5 — Mon, 28 Dec: Make the architecture legible

**Visual:** Use the [on-chain/off-chain boundary card](visuals/04-onchain-offchain-boundary.png).  
**Copy:**

> The useful architecture detail is where the boundary sits. The web terminal talks to an API and off-chain CLOB. Stellar Testnet contracts handle crypto window lifecycle, oracle checks, and vault deposits. The contract has position entrypoints, but the CLOB fill mirror is disabled by default. The drawing and contract IDs are in the README, so builders can check the integration instead of taking a tagline on faith: https://github.com/0xNana/d5markets

### Day 6 — Tue, 29 Dec: Deadline day

**Visual:** Use the [reviewer proof path card](visuals/07-reviewer-proof-path.png).  
**Copy:**

> Full Orbit deadline day. d5markets brings a working short-window market terminal, passkey smart accounts, and x402-paid agent endpoints together on Stellar Testnet. The README separates the demo-cash CLOB from the Testnet contract flows and gives judges a path through the code. Explore the build: https://github.com/0xNana/d5markets
>
> Check the official DoraHacks countdown for the exact closing time: https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail

### Day 7 — Wed, 30 Dec: Thank people and gather feedback

**Visual:** Use the [cover card](visuals/01-cover-human-agent.png) with the question in the caption.  
**Copy:**

> Thanks to everyone who tried or reviewed d5markets during Full Orbit. We’re continuing to improve the Testnet build. If you opened the terminal, where did the experience become unclear: getting in, understanding a window, placing an order, or understanding what settles on-chain? Specific feedback is more useful than “looks good.” https://d5markets.vercel.app/trade

### Day 8 — Thu, 31 Dec: State the demo boundary clearly

**Visual:** Use the [on-chain/off-chain boundary card](visuals/04-onchain-offchain-boundary.png).  
**Copy:**

> A transparent demo boundary: order matching and demo-cash payouts run in the d5markets API. Crypto window lifecycle and vault deposits use Stellar Testnet contracts. CLOB fill mirroring is disabled by default. x402 requests charge Testnet USDC. These are connected parts of one prototype, not a claim that every trade is on-chain. Full breakdown: https://github.com/0xNana/d5markets#on-chain-vs-off-chain

### Day 9 — Fri, 1 Jan: Explain the window lifecycle

**Visual:** Use the [oracle window path card](visuals/05-oracle-window-path.png).  
**Copy:**

> What does a short crypto window need? An opening reference, a clear end time, a price source, and a settlement path that can be inspected. d5markets wires crypto windows to a Stellar Testnet lifecycle and an oracle guard. Sparse Reflector history can trigger a labeled local-TWAP fallback, so the source label matters. More detail: https://d5markets.vercel.app/docs

### Day 10 — Sat, 2 Jan: Why short windows

**Visual:** Use the [3D orbital hero](visuals/08-three-d-orbit-hero.png).  
**Copy:**

> We chose 5- and 15-minute windows to make the interaction small enough to understand quickly: one asset, one time window, Up or Down, then a visible close. This is a product-design choice, not a promise of profit or a claim that short windows are suitable for everyone. See the Testnet demo: https://d5markets.vercel.app/trade

### Day 11 — Sun, 3 Jan: Share the open-source path

**Visual:** Use the [reviewer proof path card](visuals/07-reviewer-proof-path.png).  
**Copy:**

> The d5markets repo is organized around the parts you can inspect: Soroban contracts, a matching-engine API, a market-maker service, a Next.js terminal, and an x402 agent example. Start at the README for the deployment notes, Testnet contract IDs, and local setup. If you find a confusing step, open an issue with the exact path: https://github.com/0xNana/d5markets

### Day 12 — Mon, 4 Jan: One-minute judge walkthrough

**Visual:** Use the [reviewer proof path card](visuals/07-reviewer-proof-path.png).  
**Copy:**

> A fast way to inspect d5markets: 1) open the terminal; 2) view a crypto window; 3) check the Testnet contract references; 4) inspect the x402 endpoint docs; 5) follow the README to the source. The demo ledger and on-chain paths are called out separately. Start here: https://d5markets.vercel.app/docs

### Day 13 — Tue, 5 Jan: The x402 payment pattern

**Visual:** Use the [x402 agent flow card](visuals/03-x402-agent-flow.png).  
**Copy:**

> x402 makes the agent payment step part of an HTTP request flow: discover the endpoint, receive the payment requirement, pay Testnet USDC, then receive the response. d5markets exposes a paid alpha-signal endpoint and an agent-order endpoint. This is a Testnet example, and the resulting order uses the demo book. API details: https://d5markets.vercel.app/docs

### Day 14 — Wed, 6 Jan: Invite developer feedback

**Visual:** Use the [cover card](visuals/01-cover-human-agent.png) with the three questions in the caption.  
**Copy:**

> Builders: I’d value feedback on three things in d5markets: Is the human passkey path understandable? Is the agent’s x402 payment path easy to reproduce? Are the on-chain/off-chain boundaries clear in the docs? The app and source are public. Please point to a specific screen or README section so I can act on it. https://github.com/0xNana/d5markets

### Day 15 — Thu, 7 Jan: Reflector and OracleGuard

**Visual:** Use the [oracle window path card](visuals/05-oracle-window-path.png).  
**Copy:**

> On crypto windows, OracleGuard reads Reflector SEP-40 data and applies a time-window calculation and staleness checks. If the history is too sparse, d5markets labels a local-TWAP fallback. That distinction is important in a fast market: the displayed source should tell you what informed the window. Contract references and behavior notes: https://github.com/0xNana/d5markets

### Day 16 — Fri, 8 Jan: Passkey smart account detail

**Visual:** Use the [passkey flow card](visuals/02-human-passkey-path.png).  
**Copy:**

> The passkey flow is more than a sign-in screen. A registered user can connect or deploy a secp256r1 smart account and use it for a Circle Testnet USDC deposit into D5Vault when the required configuration is available. That deposit is a Testnet operation; it doesn’t turn the off-chain demo-cash book into a vault-funded book. Read the current boundaries: https://github.com/0xNana/d5markets#on-chain-vs-off-chain

### Day 17 — Sat, 9 Jan: What the agent actually gets

**Visual:** Use the [x402 agent flow card](visuals/03-x402-agent-flow.png).  
**Copy:**

> The paid alpha-signal response can include a 60-second TWAP, the price-source label, order-book edge, and a recommended side. The point of the example is a small, pay-per-request agent interface on Stellar Testnet—not a claim that a signal predicts outcomes. Inspect the route and response in the docs: https://d5markets.vercel.app/docs

### Day 18 — Sun, 10 Jan: Explain the order endpoint honestly

**Visual:** Use the [x402 agent flow card](visuals/03-x402-agent-flow.png).  
**Copy:**

> The x402 agent-order endpoint charges Testnet USDC, verifies the payer, and submits a quick-buy request to the d5markets order book. New payer accounts need demo buying power for the off-chain book. That boundary is documented because payment for an API call and collateral for a market order are separate things. Reference example: https://github.com/0xNana/d5markets/tree/main/examples/x402-agent

### Day 19 — Mon, 11 Jan: Walk through the repo

**Visual:** Use the [reviewer proof path card](visuals/07-reviewer-proof-path.png).  
**Copy:**

> A quick repo tour: `contracts/` contains D5Vault, OracleGuard, and MarketSettlement; `apps/api/` runs the matching engine and x402 routes; `apps/web/` is the terminal; `examples/x402-agent/` is the reference client. The README explains what is live on Testnet and what stays on the demo ledger. Source: https://github.com/0xNana/d5markets

### Day 20 — Tue, 12 Jan: Separate the asset feeds

**Visual:** Use the [market feed labels card](visuals/06-market-feed-labels.png).  
**Copy:**

> Feed labels matter. BTC, ETH, SOL, and XLM windows use the crypto price path described in the docs. AAPL, NVDA, and OPENAI are synthetic demo feeds. They’re useful for testing the interface, but they aren’t Reflector-backed equity markets. See the current series and sources: https://github.com/0xNana/d5markets#live-markets

### Day 21 — Wed, 13 Jan: Market-fit question

**Visual:** Use the [cover card](visuals/01-cover-human-agent.png) with the poll question in the caption.  
**Copy:**

> Which part of a short-window market would you actually use: a fast human terminal, a paid signal endpoint for an agent, or an agent order endpoint? d5markets has a Testnet demo of all three surfaces, with clear limits around the demo-cash book. I’m looking for a real use case and a specific reason it matters to you. https://d5markets.vercel.app/trade

### Day 22 — Thu, 14 Jan: Show the 5-minute interaction

**Visual:** Use the [3D orbital promo clip](visuals/10-three-d-orbit-promo.mp4). Pair it with the live terminal link.  
**Copy:**

> A 5-minute window is short, so the screen needs to answer basic questions without a tour: what asset is this, when does the window close, what side am I choosing, and what price source is shown? Here’s the d5markets interface in real time. Testnet demo, demo-cash matching: https://d5markets.vercel.app/trade

### Day 23 — Fri, 15 Jan: Developer setup

**Visual:** Use the [reviewer proof path card](visuals/07-reviewer-proof-path.png).  
**Copy:**

> Want to run d5markets locally? The README lists Node 22+, pnpm 10+, Docker services, and the workspace commands for the API, market maker, and web terminal. Contract changes also need Rust and stellar-cli. Don’t paste secrets into screenshots or issues. Setup: https://github.com/0xNana/d5markets#local-development

### Day 24 — Sat, 16 Jan: How the contracts divide work

**Visual:** Use the [on-chain/off-chain boundary card](visuals/04-onchain-offchain-boundary.png).  
**Copy:**

> Three Soroban contracts, three jobs: D5Vault tracks Testnet USDC deposits and locks; OracleGuard reads and checks the crypto price path; MarketSettlement manages crypto windows and exposes position actions. The API still runs the CLOB, with fill mirroring disabled by default. Contract IDs are in the README so you can follow each piece independently: https://github.com/0xNana/d5markets#deployed-stellar-testnet-contracts

### Day 25 — Sun, 17 Jan: The smallest useful demo

**Visual:** Use the [3D orbital promo clip](visuals/10-three-d-orbit-promo.mp4) with the live terminal link in the caption.  
**Copy:**

> If you only have a minute, try one path: open a crypto window, read its close time and source, then inspect how an order appears in the terminal. After that, check the README for which steps are off-chain and which can touch Stellar Testnet. A small, verifiable path is the best way to understand the build. https://d5markets.vercel.app/trade

### Day 26 — Mon, 18 Jan: What is built and what is next

**Visual:** Use the [3D orbital hero](visuals/08-three-d-orbit-hero.png) with the roadmap distinction in the caption.  
**Copy:**

> Built now: a Testnet terminal, passkey smart-account flow, crypto window contracts and oracle guard, plus paid x402 endpoints and a reference agent. On the roadmap: vault-backed buying power for the CLOB, Mainnet contracts, a secondary oracle, and a public agent SDK. The roadmap is future work, not a current feature list. Details: https://github.com/0xNana/d5markets#mainnet-and-stellar-ecosystem-grant-roadmap

### Day 27 — Tue, 19 Jan: Ask for a focused test

**Visual:** Use the [cover card](visuals/01-cover-human-agent.png) with the test checklist in the caption.  
**Copy:**

> Could you try the d5markets Testnet terminal and tell me where you hesitate? Please note the screen, the label you expected to see, and what you thought would happen. I’m especially interested in whether “demo cash,” “price source,” and “settles on-chain” are easy to understand. Open the app: https://d5markets.vercel.app/trade

### Day 28 — Wed, 20 Jan: Why make the boundaries visible

**Visual:** Use the [on-chain/off-chain boundary card](visuals/04-onchain-offchain-boundary.png).  
**Copy:**

> In a financial prototype, the boundary is part of the product. d5markets calls out that the CLOB and demo-cash payouts are off-chain, while selected Testnet contract flows are verifiable on Stellar. That makes the demo easier to evaluate and gives the next build step a clear target. Read the boundary notes: https://github.com/0xNana/d5markets#on-chain-vs-off-chain

### Day 29 — Thu, 21 Jan: Share the source, invite issues

**Visual:** Use the [reviewer proof path card](visuals/07-reviewer-proof-path.png).  
**Copy:**

> d5markets is open source. If you’re building on Stellar, I’d welcome an issue about an unclear run step, an x402 integration question, or a specific passkey / Soroban improvement. Please include the route or file you mean and leave secrets out. Repo: https://github.com/0xNana/d5markets

### Day 30 — Fri, 22 Jan: Close the campaign with the product thesis

**Visual:** Use the [vertical story motion poster](visuals/11-three-d-story-motion.mp4) or [3D orbital hero](visuals/08-three-d-orbit-hero.png).  
**Copy:**

> Thirty days of showing the build, its boundaries, and the code behind it. d5markets explores a simple idea: a human and an agent should both be able to reach a short-window market through familiar interfaces, while Stellar Testnet handles selected account, payment, oracle, and settlement flows. The demo is still Testnet and the CLOB is off-chain. Explore it: https://d5markets.vercel.app/trade

## Lightweight execution rhythm

- Post one main item per day. Spend 15–20 minutes replying to genuine questions and technical feedback.
- Reuse the prepared graphics and two motion clips with a new explanation instead of producing a new visual for every post.
- Link to the exact relevant README section or docs page where possible.
- Track only observable signals: terminal visits, docs visits, repo traffic or stars, x402 example questions, and specific tester feedback. Don’t turn those into adoption claims without checking the data.
- In the six pre-deadline posts, prioritize a working product walkthrough, accurate architecture, source access, and deadline clarity. After the deadline, use the remaining posts for ongoing product awareness and feedback; don’t present them as extending the hackathon submission window.

## Sources checked

- [Stellar Hacks: Full Orbit event listing](https://www.eventbrite.com/e/stellar-hacks-full-orbit-tickets-2006368943520)
- [Hackathon Radar event summary and judging details](https://www.hackathonradar.com/database/hackathon/stellar-hacks-full-orbit-2026)
- [CompeteHub event summary](https://www.competehub.dev/en/competitions/dorahacksstellar-hacks-full-orbit)
- [DoraHacks official event page](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail)
- Project behavior and links: [d5markets README](../README.md)
