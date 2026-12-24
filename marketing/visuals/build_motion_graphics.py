#!/usr/bin/env python3
"""Create a 3D-style orbital hero and silent social motion graphic."""

from html import escape
from math import cos, sin, pi
from pathlib import Path
import random


OUT = Path(__file__).parent
TMP = Path("/tmp/d5markets-orbit-frames")
W, H = 1200, 675
BG = "#07080c"
TEXT = "#f4f6fb"
MUTED = "#9aa3b5"
DIM = "#7d8698"
GREEN = "#00bf63"
RED = "#e02653"
BLUE = "#5b9dff"
GOLD = "#f5b942"
FONT = "Inter, Segoe UI, Arial, sans-serif"
MONO = "ui-monospace, SFMono-Regular, Consolas, monospace"


def esc(value):
    return escape(str(value))


def txt(x, y, value, size, color=TEXT, weight=600, family=FONT, opacity=1, spacing=0):
    return (
        f'<text x="{x:.2f}" y="{y:.2f}" fill="{color}" opacity="{opacity:.3f}" '
        f'font-family="{family}" font-size="{size}" font-weight="{weight}" '
        f'letter-spacing="{spacing}" >{esc(value)}</text>'
    )


def cube(x, y, s, tone, phase=0):
    top = f"{x},{y-s*.48} {x+s*.5},{y-s*.2} {x},{y+s*.08} {x-s*.5},{y-s*.2}"
    left = f"{x-s*.5},{y-s*.2} {x},{y+s*.08} {x},{y+s*.65} {x-s*.5},{y+s*.36}"
    right = f"{x},{y+s*.08} {x+s*.5},{y-s*.2} {x+s*.5},{y+s*.36} {x},{y+s*.65}"
    return (
        f'<g transform="rotate({phase:.2f} {x:.2f} {y:.2f})">'
        f'<polygon points="{top}" fill="{tone}" opacity="0.96" stroke="#d5e7ff" stroke-opacity="0.34" stroke-width="1.2"/>'
        f'<polygon points="{left}" fill="#0b5a45" opacity="0.96" stroke="#d5e7ff" stroke-opacity="0.22" stroke-width="1.2"/>'
        f'<polygon points="{right}" fill="#092a25" opacity="0.97" stroke="#d5e7ff" stroke-opacity="0.22" stroke-width="1.2"/>'
        "</g>"
    )


def orb_system(t=0.0, cx=865, cy=345, scale=1.0):
    r = 156 * scale
    rx, ry = 250 * scale, 95 * scale
    spin = t * 2 * pi / 8
    out = []
    out.append(f'<ellipse cx="{cx}" cy="{cy+96*scale}" rx="{rx*1.1}" ry="{ry*.38}" fill="#071014" opacity="0.9"/>')
    out.append(f'<ellipse cx="{cx}" cy="{cy}" rx="{rx}" ry="{ry}" transform="rotate(-18 {cx} {cy})" fill="none" stroke="url(#orbitA)" stroke-width="6" opacity="0.78"/>')
    out.append(f'<ellipse cx="{cx}" cy="{cy}" rx="{rx*.78}" ry="{ry*1.75}" transform="rotate(47 {cx} {cy})" fill="none" stroke="url(#orbitB)" stroke-width="4" opacity="0.62"/>')
    out.append(f'<ellipse cx="{cx}" cy="{cy}" rx="{rx*.96}" ry="{ry*.62}" transform="rotate(66 {cx} {cy})" fill="none" stroke="#5b9dff" stroke-opacity="0.46" stroke-width="2"/>')
    # The gradients give the central sphere a shaded, glassy 3D surface.
    out.append(f'<circle cx="{cx}" cy="{cy}" r="{r*1.36:.2f}" fill="url(#halo)"/>')
    out.append(f'<circle cx="{cx}" cy="{cy}" r="{r:.2f}" fill="url(#planet)" stroke="#88ebc2" stroke-opacity="0.48" stroke-width="2"/>')
    out.append(f'<ellipse cx="{cx-r*.28:.2f}" cy="{cy-r*.52:.2f}" rx="{r*.2:.2f}" ry="{r*.09:.2f}" transform="rotate(-34 {cx-r*.28:.2f} {cy-r*.52:.2f})" fill="#d6fff0" opacity="0.52"/>')
    out.append(f'<path d="M {cx-r*.76:.2f} {cy+r*.14:.2f} C {cx-r*.18:.2f} {cy-r*.02:.2f}, {cx+r*.18:.2f} {cy+r*.48:.2f}, {cx+r*.78:.2f} {cy+r*.16:.2f}" fill="none" stroke="#83f5bd" stroke-opacity="0.56" stroke-width="2"/>')
    out.append(f'<path d="M {cx-r*.7:.2f} {cy+r*.37:.2f} C {cx-r*.12:.2f} {cy+r*.18:.2f}, {cx+r*.15:.2f} {cy+r*.69:.2f}, {cx+r*.72:.2f} {cy+r*.36:.2f}" fill="none" stroke="#5b9dff" stroke-opacity="0.54" stroke-width="2"/>')
    out.append(txt(cx, cy+9*scale, "d5", 70*scale, TEXT, 850, FONT, 0.96, -3))
    # Orbiting metallic nodes move around elliptical paths as the camera circles.
    for i, color in enumerate((GREEN, BLUE, RED, GOLD)):
        a = spin + i * pi / 2
        px = cx + rx * cos(a)
        py = cy + ry * sin(a)
        depth = .68 + .32 * (sin(a) + 1) / 2
        nr = (13 + (i % 2) * 3) * scale * depth
        out.append(f'<circle cx="{px:.2f}" cy="{py:.2f}" r="{nr*1.8:.2f}" fill="{color}" opacity="0.11"/>')
        out.append(f'<circle cx="{px:.2f}" cy="{py:.2f}" r="{nr:.2f}" fill="url(#metalNode)" stroke="{color}" stroke-width="2.4"/>')
        out.append(f'<circle cx="{px-nr*.28:.2f}" cy="{py-nr*.32:.2f}" r="{nr*.2:.2f}" fill="#ffffff" opacity="0.78"/>')
    # Isometric crystals add depth around the orbital path.
    for i, (dx, dy, sz, color) in enumerate(((190, -125, 56, BLUE), (-214, 98, 42, GREEN), (215, 158, 36, RED), (-120, -155, 30, GOLD))):
        phase = (spin * 24 + i * 22) % 360
        out.append(cube(cx + dx*scale + 7*scale*cos(spin+i), cy + dy*scale + 6*scale*sin(spin+i), sz*scale, color, phase))
    # A layered floating platform anchors the main object.
    out.append(f'<path d="M {cx-206*scale} {cy+128*scale} L {cx} {cy+196*scale} L {cx+206*scale} {cy+128*scale} L {cx} {cy+58*scale} Z" fill="#13202a" stroke="#557081" stroke-opacity="0.5" stroke-width="2"/>')
    out.append(f'<path d="M {cx-206*scale} {cy+128*scale} L {cx} {cy+196*scale} L {cx} {cy+216*scale} L {cx-206*scale} {cy+147*scale} Z" fill="#07131a" stroke="#355465" stroke-opacity="0.45"/>')
    out.append(f'<path d="M {cx} {cy+196*scale} L {cx+206*scale} {cy+128*scale} L {cx+206*scale} {cy+147*scale} L {cx} {cy+216*scale} Z" fill="#091017" stroke="#355465" stroke-opacity="0.45"/>')
    out.append(f'<path d="M {cx-206*scale} {cy+128*scale} L {cx} {cy+196*scale} L {cx+206*scale} {cy+128*scale}" fill="none" stroke="url(#orbitA)" stroke-width="2" opacity="0.68"/>')
    return "".join(out)


def defs():
    return '''<defs>
<radialGradient id="bgGlow" cx="0" cy="0" r="1" gradientTransform="translate(860 340) rotate(90) scale(430 520)" gradientUnits="userSpaceOnUse"><stop stop-color="#073426" stop-opacity=".65"/><stop offset=".53" stop-color="#102744" stop-opacity=".38"/><stop offset="1" stop-color="#07080c" stop-opacity="0"/></radialGradient>
<radialGradient id="halo"><stop stop-color="#42ffb3" stop-opacity=".22"/><stop offset="1" stop-color="#2b6fff" stop-opacity="0"/></radialGradient>
<radialGradient id="planet" cx="0" cy="0" r="1" gradientTransform="translate(810 290) rotate(55) scale(195)" gradientUnits="userSpaceOnUse"><stop stop-color="#a1ffe0"/><stop offset=".13" stop-color="#1b936c"/><stop offset=".48" stop-color="#15534f"/><stop offset=".78" stop-color="#0c2332"/><stop offset="1" stop-color="#070c14"/></radialGradient>
<radialGradient id="metalNode" cx="0" cy="0" r="1" gradientTransform="translate(.3 .2) rotate(35) scale(1.25)" gradientUnits="objectBoundingBox"><stop stop-color="#ffffff"/><stop offset=".22" stop-color="#d8e8ff"/><stop offset=".38" stop-color="#53768c"/><stop offset="1" stop-color="#101923"/></radialGradient>
<linearGradient id="orbitA" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#00bf63"/><stop offset=".52" stop-color="#5b9dff"/><stop offset="1" stop-color="#e02653"/></linearGradient>
<linearGradient id="orbitB" x1="0" y1="1" x2="1" y2="0"><stop stop-color="#e02653"/><stop offset=".5" stop-color="#5b9dff"/><stop offset="1" stop-color="#00bf63"/></linearGradient>
<linearGradient id="glass" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#172531" stop-opacity=".95"/><stop offset="1" stop-color="#0a0e15" stop-opacity=".82"/></linearGradient>
<filter id="soft" x="-80%" y="-80%" width="260%" height="260%"><feGaussianBlur stdDeviation="22"/></filter>
</defs>'''


def stars(width, height):
    rng = random.Random(42)
    out = []
    for _ in range(62):
        x, y = rng.uniform(0, width), rng.uniform(0, height)
        r = rng.choice((0.8, 1.1, 1.4, 1.8))
        opacity = rng.uniform(.12, .58)
        out.append(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="{r}" fill="#c9e5ff" opacity="{opacity:.2f}"/>')
    return "".join(out)


def wide_svg(t=0.0, headline=None, subline=None, segment=0):
    segment = max(0, min(3, segment))
    heads = ["Five-minute markets.", "Passkeys for people.", "x402 for agents.", "Built for Stellar Testnet."]
    subs = ["5- and 15-minute crypto windows", "A familiar way into a smart account", "Pay per API request with Testnet USDC", "Demo cash CLOB · selected Testnet flows"]
    headline = headline or heads[segment]
    subline = subline or subs[segment]
    # Ease the orbital accents around a full revolution every eight seconds.
    out = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}">', defs(), f'<rect width="{W}" height="{H}" fill="{BG}"/>', f'<rect width="{W}" height="{H}" fill="url(#bgGlow)"/>', stars(W, H)]
    out += [
        '<rect x="0" y="0" width="1200" height="7" fill="url(#orbitA)" opacity=".82"/>',
        f'<rect x="52" y="42" width="44" height="44" rx="12" fill="#fff"/>',
        txt(74, 71, "d5", 21, BG, 900, FONT, 1, -1),
        '<rect x="64" y="76" width="17" height="3" rx="1.5" fill="#00bf63"/><rect x="83" y="76" width="10" height="3" rx="1.5" fill="#e02653"/>',
        txt(110, 72, "d5markets", 24, TEXT, 700, FONT, 1, -.5),
        '<rect x="78" y="136" width="174" height="32" rx="16" fill="#0c1914" stroke="#206f4e"/>',
        txt(165, 157, "STELLAR TESTNET", 13, GREEN, 750, MONO, 1, .9),
        txt(78, 253, headline, 51, TEXT, 770, FONT, 1, -1.3),
        txt(80, 300, subline, 21, MUTED, 500),
        '<path d="M 80 338 H 498" stroke="#293342" stroke-width="1.5"/>',
        txt(80, 377, "PEOPLE", 13, GREEN, 750, MONO, 1, 1),
        txt(80, 407, "Passkey smart account", 18, TEXT, 620),
        txt(311, 377, "AGENTS", 13, BLUE, 750, MONO, 1, 1),
        txt(311, 407, "x402 paid API", 18, TEXT, 620),
        '<rect x="80" y="442" width="415" height="2" rx="1" fill="url(#orbitA)" opacity=".75"/>',
        txt(80, 487, "5M", 29, TEXT, 750, MONO),
        txt(145, 487, "15M", 29, TEXT, 750, MONO),
        txt(237, 487, "UP / DOWN", 14, MUTED, 700, MONO, 1, .8),
        txt(80, 564, "TESTNET DEMO", 13, GOLD, 700, MONO, 1, .6),
        txt(80, 587, "CLOB matching and demo cash run off-chain.", 14, DIM, 500),
        '<rect x="662" y="102" width="492" height="466" rx="30" fill="url(#glass)" stroke="#263444" stroke-width="1.4"/>',
        '<ellipse cx="910" cy="364" rx="235" ry="214" fill="#00bf63" opacity=".12" filter="url(#soft)"/>',
        '<ellipse cx="935" cy="365" rx="200" ry="170" fill="#5b9dff" opacity=".08" filter="url(#soft)"/>',
        orb_system(t, 910, 335, .77),
        '<rect x="700" y="519" width="416" height="28" rx="14" fill="#080b11" stroke="#283542"/>',
        txt(908, 538, "PASSKEYS  /  X402  /  SOROBAN", 12, MUTED, 700, MONO, 1, .7),
    ]
    # A small four-part indicator makes this a coherent 12-second sequence.
    for i, label in enumerate(("MARKET", "PASSKEY", "X402", "TESTNET")):
        x = 712 + i*101
        active = i == segment
        color = GREEN if active else "#364150"
        out.append(f'<circle cx="{x}" cy="592" r="4.5" fill="{color}"/>')
        out.append(txt(x+11, 597, label, 10, TEXT if active else DIM, 700, MONO, 1, .35))
    out.append('</svg>')
    return "".join(out)


def portrait_svg():
    w, h = 1080, 1920
    out = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}">', defs(), f'<rect width="{w}" height="{h}" fill="{BG}"/>', f'<rect width="{w}" height="{h}" fill="url(#bgGlow)"/>', stars(w, h)]
    out += [
        f'<rect x="64" y="72" width="56" height="56" rx="16" fill="#fff"/>',
        txt(92, 109, "d5", 26, BG, 900, FONT, 1, -1),
        '<rect x="78" y="118" width="22" height="4" rx="2" fill="#00bf63"/><rect x="102" y="118" width="12" height="4" rx="2" fill="#e02653"/>',
        txt(140, 110, "d5markets", 32, TEXT, 700, FONT, 1, -.5),
        '<rect x="64" y="172" width="196" height="38" rx="19" fill="#0c1914" stroke="#206f4e"/>',
        txt(162, 197, "STELLAR TESTNET", 15, GREEN, 750, MONO, 1, 1),
        txt(64, 318, "Short-window", 62, TEXT, 770, FONT, 1, -1.8),
        txt(64, 393, "markets on Stellar", 62, TEXT, 770, FONT, 1, -1.8),
        txt(64, 468, "Testnet.", 62, GREEN, 770, FONT, 1, -1.8),
        txt(66, 533, "Passkeys for people.", 26, MUTED, 550),
        txt(66, 575, "x402 for agents.", 26, MUTED, 550),
        '<rect x="48" y="665" width="984" height="810" rx="44" fill="url(#glass)" stroke="#263444" stroke-width="2"/>',
        '<ellipse cx="540" cy="1080" rx="390" ry="350" fill="#00bf63" opacity=".12" filter="url(#soft)"/>',
        orb_system(1.7, 540, 1045, 1.12),
        '<rect x="124" y="1432" width="832" height="2" fill="url(#orbitA)" opacity=".8"/>',
        txt(124, 1532, "5M", 40, TEXT, 750, MONO),
        txt(240, 1532, "15M", 40, TEXT, 750, MONO),
        txt(405, 1532, "UP / DOWN", 20, MUTED, 700, MONO, 1, .8),
        txt(64, 1648, "Testnet demo. CLOB matching and demo cash run off-chain.", 18, MUTED, 500),
        txt(64, 1710, "Selected crypto, vault, and x402 flows use Testnet.", 17, DIM, 500),
        txt(64, 1834, "d5markets.vercel.app/trade", 18, TEXT, 600),
    ]
    out.append("</svg>")
    return "".join(out)


def create_files():
    OUT.mkdir(parents=True, exist_ok=True)
    TMP.mkdir(parents=True, exist_ok=True)
    (OUT / "08-three-d-orbit-hero.svg").write_text(wide_svg(0, "Five-minute markets.", "Short windows on Stellar Testnet.", 0), encoding="utf-8")
    (OUT / "09-three-d-orbit-story.svg").write_text(portrait_svg(), encoding="utf-8")
    fps = 12
    duration = 8
    frames = duration * fps
    for frame in range(frames):
        seconds = frame / fps
        segment = min(3, int(seconds // 2))
        within = seconds - segment * 2
        # Ease the title between scenes while keeping the orbit moving smoothly.
        fade_in = min(1, within / .25)
        fade_out = min(1, (2 - within) / .25)
        opacity = max(0.0, min(fade_in, fade_out))
        headline = ["Five-minute markets.", "Passkeys for people.", "x402 for agents.", "Built for Stellar Testnet."][segment]
        subline = ["Short windows on Stellar Testnet.", "A familiar route into a smart account.", "Pay per API request with Testnet USDC.", "Demo cash CLOB · selected Testnet flows."][segment]
        svg = wide_svg(seconds, headline, subline, segment)
        # Apply a short fade to the copy group without changing the 3D scene.
        svg = svg.replace('<rect x="78" y="136"', f'<g opacity="{opacity:.3f}"><rect x="78" y="136"', 1)
        svg = svg.replace('<path d="M 80 338 H 498"', '</g><path d="M 80 338 H 498"', 1)
        (TMP / f"frame_{frame:04d}.svg").write_text(svg, encoding="utf-8")
    print(f"Wrote the 3D-style hero and {frames} motion frames at {fps} fps to {TMP}")


if __name__ == "__main__":
    create_files()
