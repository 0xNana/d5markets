# d5markets social visuals

Seven reusable explainer cards for the Full Orbit campaign. Each card is **1200 × 675** (16:9) with a publish-ready PNG and editable SVG source. There is also a procedural 3D-style orbital hero, a vertical story graphic, and two silent motion clips. The graphics use the web app palette and wordmark treatment.

These are diagrams and promotional cards, not captures of the live interface. The labels follow the current README, including the distinction between the off-chain demo CLOB and selected Stellar Testnet flows.

## Asset map

| Asset | Use it for | Campaign days |
|---|---|---|
| `01-cover-human-agent` | Positioning: short windows, passkeys, x402 | 1, 3, 7, 10, 14, 21, 22, 27, 30 |
| `02-human-passkey-path` | Human sign-in and separate optional D5Vault deposit | 2, 16 |
| `03-x402-agent-flow` | Payment flow, endpoint prices, response types | 4, 13, 17, 18 |
| `04-onchain-offchain-boundary` | Accurate architecture and transaction boundary | 5, 8, 11, 19, 24, 28, 29 |
| `05-oracle-window-path` | Reflector, OracleGuard, and labeled sparse-history fallback | 9, 15, 25 |
| `06-market-feed-labels` | Crypto series versus synthetic demo feeds | 20 |
| `07-reviewer-proof-path` | Terminal, docs, source, and Testnet contract IDs | 6, 12, 23 |
| `08-three-d-orbit-hero` | 3D-style cover for the campaign | 1, 10, 30 |
| `09-three-d-orbit-story` | Vertical 9:16 story or reel cover | 1, 10, 30 |
| `10-three-d-orbit-promo.mp4` | 8-second landscape motion graphic | 1, 3, 30 |
| `11-three-d-story-motion.mp4` | 8-second vertical motion poster | 1, 10, 30 |

Use the PNGs directly in posts. Keep the SVGs as editable sources. The same card can support several posts when the caption gives it a different angle.

The motion graphics are silent, abstract product promotion. Their 3D look comes from shaded spheres, isometric forms, lighting, and orbital movement. They do not depict the live terminal. Pair them with the live app link when the post needs product proof.

## Regenerate

From the repository root:

```bash
python3 marketing/visuals/build_assets.py
for f in marketing/visuals/0[1-7]-*.svg; do
  ffmpeg -hide_banner -loglevel error -i "$f" -frames:v 1 -vf scale=1200:675 "${f%.svg}.png" -y
done
python3 marketing/visuals/build_motion_graphics.py
ffmpeg -hide_banner -loglevel error -i marketing/visuals/08-three-d-orbit-hero.svg -frames:v 1 -vf scale=1200:675 marketing/visuals/08-three-d-orbit-hero.png -y
ffmpeg -hide_banner -loglevel error -i marketing/visuals/09-three-d-orbit-story.svg -frames:v 1 -vf scale=1080:1920 marketing/visuals/09-three-d-orbit-story.png -y
ffmpeg -hide_banner -loglevel error -framerate 12 -i /tmp/d5markets-orbit-frames/frame_%04d.svg -fps_mode passthrough -frames:v 96 -vf "pad=ceil(iw/2)*2:ceil(ih/2)*2" -c:v libx264 -preset ultrafast -crf 20 -pix_fmt yuv420p /tmp/d5-orbit-12fps.mp4 -y
ffmpeg -hide_banner -loglevel error -i /tmp/d5-orbit-12fps.mp4 -vf "minterpolate=fps=24:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1" -c:v libx264 -preset ultrafast -crf 20 -pix_fmt yuv420p -movflags +faststart marketing/visuals/10-three-d-orbit-promo.mp4 -y
ffmpeg -hide_banner -loglevel error -loop 1 -i marketing/visuals/09-three-d-orbit-story.png -vf "zoompan=z='min(zoom+0.00042,1.08)':x='iw/2-(iw/zoom/2)+sin(on/55)*4':y='ih/2-(ih/zoom/2)+cos(on/55)*5':d=1:s=1080x1920:fps=24" -t 8 -c:v libx264 -preset fast -crf 21 -pix_fmt yuv420p -movflags +faststart marketing/visuals/11-three-d-story-motion.mp4 -y
```

The motion script writes 96 source frames to `/tmp/d5markets-orbit-frames`. The landscape export uses frame interpolation to reach 24 fps. Both clips are silent.

## Posting notes

- Use `01-cover-human-agent.png` as the default campaign card.
- Pair technical posts with the relevant explainer and the matching README/docs link.
- Keep any live UI clip or screenshot separate from these diagrams, and capture it from the actual app. Do not present a diagram as a screenshot.
- The card footers keep the Testnet and off-chain demo boundary visible; don’t crop them off.
