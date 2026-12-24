#!/usr/bin/env python3
"""Build the d5markets Full Orbit social graphic pack as editable SVG files."""

from html import escape
from pathlib import Path


ROOT = Path(__file__).parent
W, H = 1200, 675
BG = "#07080c"
SURFACE = "#0d0f14"
RAISED = "#13161e"
TEXT = "#f4f6fb"
MUTED = "#9aa3b5"
DIM = "#7d8698"
BORDER = "#232838"
GREEN = "#00bf63"
RED = "#e02653"
BLUE = "#5b9dff"
GOLD = "#f5b942"
FONT = "Inter, Segoe UI, Arial, sans-serif"
MONO = "ui-monospace, SFMono-Regular, Consolas, monospace"


def text(x, y, value, size=22, color=TEXT, weight=500, family=FONT, anchor="start", spacing=0):
    return (
        f'<text x="{x}" y="{y}" fill="{color}" font-family="{family}" '
        f'font-size="{size}" font-weight="{weight}" text-anchor="{anchor}" '
        f'letter-spacing="{spacing}">{escape(str(value))}</text>'
    )


def lines(x, y, values, size=22, color=TEXT, weight=500, line_height=32, family=FONT):
    chunks = []
    for i, value in enumerate(values):
        chunks.append(
            f'<tspan x="{x}" dy="{0 if i == 0 else line_height}">{escape(str(value))}</tspan>'
        )
    return (
        f'<text x="{x}" y="{y}" fill="{color}" font-family="{family}" '
        f'font-size="{size}" font-weight="{weight}">' + "".join(chunks) + "</text>"
    )


def rect(x, y, w, h, fill=SURFACE, stroke=BORDER, radius=20, stroke_width=1.5):
    return (
        f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{radius}" '
        f'fill="{fill}" stroke="{stroke}" stroke-width="{stroke_width}"/>'
    )


def pill(x, y, label, color=BLUE, fill="#101722", width=None):
    width = width or max(96, len(label) * 10 + 34)
    return (
        rect(x, y, width, 34, fill=fill, stroke=color, radius=17, stroke_width=1)
        + text(x + width / 2, y + 23, label, 13, color, 700, MONO, "middle", 0.4)
    )


def arrow(x1, y1, x2, y2, color=BLUE, dashed=False):
    dash = ' stroke-dasharray="8 8"' if dashed else ""
    return (
        f'<path d="M {x1} {y1} L {x2} {y2}" stroke="{color}" stroke-width="3" '
        f'fill="none" marker-end="url(#arrow)"{dash}/>'
    )


def node(x, y, w, h, label, detail, accent=BLUE, detail2=None):
    out = [rect(x, y, w, h, fill=RAISED, stroke=BORDER, radius=18)]
    out.append(f'<rect x="{x}" y="{y}" width="5" height="{h}" rx="2.5" fill="{accent}"/>')
    out.append(text(x + 20, y + 32, label, 15, accent, 700, MONO, spacing=0.7))
    if isinstance(detail, (list, tuple)):
        out.append(lines(x + 20, y + 66, detail, 21, TEXT, 650, 29))
    else:
        out.append(text(x + 20, y + 67, detail, 21, TEXT, 650))
    if detail2:
        out.append(text(x + 20, y + h - 18, detail2, 14, MUTED, 500))
    return "".join(out)


def shell(kicker, number, aria):
    return f'''<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}" role="img" aria-label="{escape(aria)}">
<defs>
  <radialGradient id="wash" cx="0" cy="0" r="1" gradientTransform="translate(790 190) rotate(120) scale(660 520)" gradientUnits="userSpaceOnUse">
    <stop stop-color="#0e2530" stop-opacity="0.76"/><stop offset="1" stop-color="{BG}" stop-opacity="0"/>
  </radialGradient>
  <linearGradient id="line" x1="0" y1="0" x2="1" y2="0">
    <stop stop-color="{GREEN}"/><stop offset="1" stop-color="{RED}"/>
  </linearGradient>
  <marker id="arrow" markerWidth="10" markerHeight="10" refX="8" refY="5" orient="auto">
    <path d="M 0 0 L 10 5 L 0 10 z" fill="context-stroke"/>
  </marker>
</defs>
<rect width="{W}" height="{H}" fill="{BG}"/><rect width="{W}" height="{H}" fill="url(#wash)"/>
<circle cx="1090" cy="84" r="192" fill="none" stroke="#18212e" stroke-width="1" opacity="0.55"/>
<circle cx="1090" cy="84" r="142" fill="none" stroke="#18212e" stroke-width="1" opacity="0.35"/>
<g>
  <rect x="54" y="38" width="44" height="44" rx="12" fill="#ffffff"/>
  {text(76, 67, "d5", 21, BG, 900, FONT, "middle", -1)}
  <rect x="64" y="72" width="18" height="3" rx="1.5" fill="{GREEN}"/>
  <rect x="84" y="72" width="10" height="3" rx="1.5" fill="{RED}"/>
  {text(112, 67, "d5markets", 24, TEXT, 700, FONT, spacing=-0.6)}
  {pill(890, 43, "STELLAR TESTNET", GREEN, "#0b1913", 190)}
  {text(1150, 66, f"{number} / 07", 13, DIM, 700, MONO, "end", 0.7)}
</g>
<path d="M 54 108 H 1146" stroke="{BORDER}" stroke-width="1"/>
<text x="58" y="138" fill="{MUTED}" font-family="{MONO}" font-size="13" font-weight="700" letter-spacing="1.1">{escape(kicker.upper())}</text>
'''


def footer(note="TESTNET DEMO · CLOB MATCHING + DEMO CASH RUN OFF-CHAIN"):
    return f'''
<path d="M 54 626 H 1146" stroke="{BORDER}" stroke-width="1"/>
{text(58, 653, note, 12, DIM, 600, MONO, spacing=0.2)}
{text(1142, 653, "d5markets.vercel.app", 13, MUTED, 600, FONT, "end")}
</svg>'''


def title(value, subtitle=None):
    out = [text(58, 205, value, 46, TEXT, 760, FONT, spacing=-1.2)]
    if subtitle:
        out.append(text(60, 246, subtitle, 18, MUTED, 450))
    return "".join(out)


def save(name, body, kicker, aria, number, footer_note=None):
    svg = shell(kicker, number, aria) + body + footer(footer_note or "TESTNET DEMO · CLOB MATCHING + DEMO CASH RUN OFF-CHAIN")
    path = ROOT / f"{name}.svg"
    path.write_text(svg, encoding="utf-8")


def make_cover():
    body = [
        text(58, 213, "Short-window", 60, TEXT, 760, FONT, spacing=-2),
        text(58, 281, "markets on Stellar", 60, TEXT, 760, FONT, spacing=-2),
        text(58, 349, "Testnet.", 60, GREEN, 760, FONT, spacing=-2),
        text(62, 410, "Passkeys for people. x402 for agents.", 25, MUTED, 500),
        pill(62, 452, "5 + 15 MIN WINDOWS", BLUE, "#101722", 222),
        pill(298, 452, "HUMAN + AGENT", GREEN, "#0b1913", 188),
        rect(748, 185, 380, 350, fill="#0b0e14", stroke=BORDER, radius=24),
        text(782, 225, "TWO WAYS IN", 14, DIM, 700, MONO, spacing=1),
        node(782, 252, 312, 98, "HUMAN", "Passkey smart account", GREEN, "secp256r1 · Testnet"),
        node(782, 374, 312, 98, "AGENT", "x402 paid API requests", BLUE, "Testnet USDC"),
        f'<rect x="782" y="493" width="312" height="4" rx="2" fill="url(#line)"/>',
        text(782, 518, "Selected Stellar contract flows", 13, MUTED, 500),
    ]
    save("01-cover-human-agent", "".join(body), "PRODUCT POSITIONING", "Short-window markets on Stellar Testnet with passkeys for people and x402 payments for agents", "01")


def make_passkeys():
    body = [title("A passkey path for people", "Sign in with a device prompt, then connect a smart account.")]
    body += [
        node(58, 302, 238, 126, "PERSON", ["Open the terminal", "and choose passkey"], GREEN),
        arrow(304, 365, 342, 365, GREEN),
        node(354, 302, 238, 126, "DEVICE", ["WebAuthn prompt", "Face ID / Touch ID"], GREEN),
        arrow(600, 365, 638, 365, GREEN),
        node(650, 302, 238, 126, "SMART ACCOUNT", ["secp256r1", "account on Stellar"], BLUE),
        arrow(896, 365, 934, 365, BLUE, True),
        node(946, 302, 196, 126, "OPTIONAL", ["D5Vault deposit", "Testnet USDC"], GOLD, "when configured"),
        text(62, 479, "Passkey sign-in avoids asking the user to enter a seed phrase in this flow.", 18, TEXT, 500),
        text(62, 515, "Vault deposit is a separate Testnet action; it does not fund the off-chain demo book.", 15, MUTED, 450),
    ]
    save("02-human-passkey-path", "".join(body), "HUMAN PATH / PASSKEYS", "Passkey sign-in flow to a Stellar smart account and optional Testnet D5Vault deposit", "02", "PASSKEY SMART ACCOUNT · VAULT DEPOSIT IS A SEPARATE TESTNET ACTION")


def make_x402():
    body = [title("Agents pay per request with x402", "Two paid endpoints · both prices are Testnet USDC.")]
    body += [
        node(58, 290, 245, 112, "DISCOVER", "GET /x402/info", BLUE),
        arrow(312, 346, 350, 346, BLUE),
        node(362, 290, 245, 112, "PAYMENT REQUEST", "HTTP 402 response", GOLD),
        arrow(616, 346, 654, 346, GOLD),
        node(666, 290, 230, 112, "PAY", "Testnet USDC", GREEN),
        arrow(905, 346, 943, 346, GREEN),
        node(955, 290, 187, 112, "RESPONSE", "API result", BLUE),
        rect(58, 435, 525, 136, fill=RAISED, stroke=BORDER, radius=18),
        pill(78, 453, "SIGNAL · $0.01", GREEN, "#0b1913", 176),
        text(78, 516, "60s TWAP · source · book edge", 18, TEXT, 600),
        text(78, 545, "recommended side", 15, MUTED, 450),
        rect(617, 435, 525, 136, fill=RAISED, stroke=BORDER, radius=18),
        pill(637, 453, "AGENT ORDER · $0.02", BLUE, "#101722", 202),
        text(637, 516, "Verified payer → demo CLOB", 18, TEXT, 600),
        text(637, 545, "new payers may need demo buying power", 15, MUTED, 450),
    ]
    save("03-x402-agent-flow", "".join(body), "AGENT PATH / X402", "x402 agent API payment flow with signal and agent-order endpoints and Testnet USDC prices", "03", "X402 CHARGES TESTNET USDC · AGENT ORDERS USE THE OFF-CHAIN DEMO BOOK")


def make_boundary():
    body = [title("One product. Two rails.", "The boundary is visible in the product and the README.")]
    body += [
        rect(58, 282, 526, 285, fill="#0a1712", stroke="#1f4a35", radius=20),
        pill(80, 301, "STELLAR TESTNET", GREEN, "#0b1913", 170),
        node(80, 353, 224, 102, "ORACLEGUARD", "Reflector SEP-40", GREEN, "price checks / window price"),
        node(326, 353, 234, 102, "SETTLEMENT", "Crypto windows", BLUE, "open / settle / positions"),
        node(80, 475, 480, 70, "D5VAULT", "Circle Testnet USDC deposits and locks", GOLD),
        rect(616, 282, 526, 285, fill="#10131a", stroke=BORDER, radius=20),
        pill(638, 301, "OFF-CHAIN DEMO", MUTED, "#141821", 170),
        node(638, 353, 224, 102, "API + CLOB", "Order matching", BLUE, "REST + WebSocket"),
        node(884, 353, 234, 102, "DEMO LEDGER", "Buying power", RED, "demo-cash payouts"),
        text(638, 497, "API payment: x402 + Testnet USDC.", 18, TEXT, 600),
        text(638, 527, "Orders execute on the demo CLOB.", 16, MUTED, 500),
    ]
    save("04-onchain-offchain-boundary", "".join(body), "ARCHITECTURE / HONEST BOUNDARY", "Diagram separating selected Stellar Testnet contract actions from off-chain matching and demo cash", "04", "SELECTED ON-CHAIN FLOWS · CLOB MATCHING + DEMO CASH ARE OFF-CHAIN")


def make_oracle():
    body = [title("The price-source path is visible", "Crypto windows label their source; sparse history has a labeled fallback.")]
    body += [
        node(58, 302, 232, 120, "ORACLE INPUT", ["Reflector", "SEP-40 data"], GREEN),
        arrow(300, 362, 342, 362, GREEN),
        node(354, 302, 232, 120, "ORACLE GUARD", ["60s TWAP / median", "staleness check"], BLUE),
        arrow(596, 362, 638, 362, BLUE),
        node(650, 302, 232, 120, "WINDOW PRICE", ["open / close", "crypto window"], GREEN),
        arrow(892, 362, 934, 362, GREEN),
        node(946, 302, 196, 120, "SETTLEMENT", ["Testnet", "contract call"], GOLD),
        pill(354, 467, "SPARSE HISTORY", GOLD, "#1a160c", 176),
        arrow(542, 484, 645, 484, GOLD, True),
        rect(660, 452, 482, 70, fill="#19160f", stroke="#5c4521", radius=16),
        text(682, 481, "Local-TWAP fallback", 18, GOLD, 700),
        text(682, 505, "clearly labeled when used", 14, MUTED, 450),
        text(60, 558, "This path applies to crypto windows. Synthetic demo feeds are separate.", 15, MUTED, 450),
    ]
    save("05-oracle-window-path", "".join(body), "CRYPTO WINDOW / ORACLE", "Reflector SEP-40 through OracleGuard with checks and labeled local TWAP fallback", "05", "CRYPTO WINDOWS · SOURCE LABELS AND FALLBACKS ARE PART OF THE DEMO")


def make_feeds():
    body = [title("Feed labels matter", "Crypto series and synthetic demo series are different paths.")]
    body += [
        rect(58, 285, 526, 276, fill="#0a1712", stroke="#1f4a35", radius=22),
        pill(82, 307, "CRYPTO SERIES", GREEN, "#0b1913", 168),
        text(82, 374, "BTC5M  ·  BTC15M", 23, TEXT, 700, MONO),
        text(82, 418, "ETH5M  ·  SOL5M  ·  XLM5M", 20, TEXT, 650, MONO),
        text(82, 475, "Crypto price path; source is labeled", 17, MUTED, 500),
        text(82, 507, "Reflector preferred; Coinbase spot fallback", 14, DIM, 450),
        rect(616, 285, 526, 276, fill="#12131a", stroke=BORDER, radius=22),
        pill(640, 307, "SYNTHETIC DEMO FEEDS", GOLD, "#1a160c", 225),
        text(640, 374, "AAPL15M  ·  NVDA15M", 23, TEXT, 700, MONO),
        text(640, 418, "OPENAI15M", 23, TEXT, 700, MONO),
        text(640, 475, "For interface demos and testing", 17, MUTED, 500),
        text(640, 507, "Not Reflector-backed equity markets", 14, GOLD, 600),
    ]
    save("06-market-feed-labels", "".join(body), "MARKET DATA / SERIES", "Market series card separating crypto price path from synthetic demo feeds", "06", "SYNTHETIC SERIES ARE LABELED DEMO FEEDS · NOT LIVE EQUITY MARKETS")


def make_judge_path():
    body = [title("A clear path to verify the build", "One minute from live demo to public source and Testnet references.")]
    steps = [
        (58, "01", "OPEN", "Live terminal", "Try a crypto window", GREEN),
        (334, "02", "READ", "Product docs", "Understand the user paths", BLUE),
        (610, "03", "INSPECT", "Public source", "Follow README setup", GOLD),
        (886, "04", "VERIFY", "Testnet refs", "Contract IDs", RED),
    ]
    for x, n, label, headline, desc, accent in steps:
        body.append(rect(x, 304, 246, 160, fill=RAISED, stroke=BORDER, radius=20))
        body.append(text(x + 20, 339, n, 16, accent, 700, MONO))
        body.append(text(x + 62, 339, label, 12, DIM, 700, MONO, spacing=0.9))
        body.append(text(x + 20, 389, headline, 22, TEXT, 700))
        body.append(text(x + 20, 427, desc, 15, MUTED, 450))
    body += [
        arrow(306, 385, 326, 385, BLUE),
        arrow(582, 385, 602, 385, BLUE),
        arrow(858, 385, 878, 385, BLUE),
        rect(58, 494, 1070, 78, fill="#0b1913", stroke="#1f4a35", radius=18),
        text(82, 526, "CHECK THE BOUNDARY", 13, GREEN, 700, MONO, spacing=0.7),
        text(82, 553, "CLOB + demo cash are off-chain; selected crypto, vault, and x402 flows use Testnet.", 17, TEXT, 550),
    ]
    save("07-reviewer-proof-path", "".join(body), "HACKATHON / REVIEWER PATH", "Judge verification path through terminal, docs, source, and Stellar Testnet references", "07", "PUBLIC REPO + CLEAR RUN PATH + VERIFIED TESTNET REFERENCES")


if __name__ == "__main__":
    ROOT.mkdir(parents=True, exist_ok=True)
    make_cover()
    make_passkeys()
    make_x402()
    make_boundary()
    make_oracle()
    make_feeds()
    make_judge_path()
    print("Built 7 editable SVG assets in", ROOT)
