# DESIGN.md — YOLO Auto Desktop visual world v3 ("Kern world, sampled")

Reference: Kern Agentic IDE (Dribbble shot 27451072). All dark-theme values below are **pixel-sampled from the six reference frames** (rehosted at files.muzli.cloud, `114877597834803980847-178272387789{6,7,8,0,2,4,6}.png`) — not a remix. When in doubt, sample the frames again.

## World in one line
A sharp-edged dark operations console: neutral near-black gray ladder, one saturated action blue, an orange primary pill, bright status dots. Corners are 0–4px on containers; pills belong only to small controls. The interface is flat and quiet; color is reserved for action and status.

## Tokens (dark — the canonical theme)
- `--bg: #050506` — ground (neutral near-black, faint green cast in the deep darks)
- Panel ladder: `--panel: #0a0a0b` → `--panel-2: #0f1011` → `--panel-3: #131415` → `#151617` → `#18191b` → `--composer-bg: #1c2123` (the composer is a raised tile at the top of this ladder)
- `--border: #26292c` — neutral gray hairlines (borders sit darker than the raised surfaces they outline); `--border-bright: #3a3f44` for interactive edges
- `--text: #e8eaed`, `--muted: #9aa0a6`, `--muted-2: #5f6368` — neutral grays, no sage cast
- `--accent: #0058e4` — saturated action blue (sampled from the reference's action pills/links); hover `--primary-hover: #1a6bff`
- `--orange: #e8772e` — the "New Agent" primary pill family (sampled warm #833c18–#a95423 region, lifted for dark-bg legibility)
- Status dots are BRIGHT, not muted: success `--green: #00c94f`, danger `--red: #ff2b3a` (both sampled from chrome status columns); warning `--yellow: #e8a33d`
- Elevation: hairline border OR soft shadow, never both. Containers 0–4px radius; cards 4px; modals 8px; pills 999px only on controls ≤28px.
- Type: Inter (UI), SF Mono/Cascadia (code, diffs, paths, measurements only — never costume). Display sizes earn -0.02em tracking.

## Light theme
Warm paper `#f3f4f2`, white cards, blue accent deepened to `#1d4ed8`, borders `#dfe0dc`, status `#15803d` / `#dc2626`. Not an inversion — its own material.

## Component grammar
- **Composer**: a flat raised tile (#1c2123, 4px corners, hairline) docked at the panel bottom — never a floating rounded card with glow. Input spans it; footer row below.
- **Send button**: circular 30px icon button, action-blue fill, white arrow — the reference's circular send (frames 2 and 5).
- **Secondary composer controls** (Set Goal / Follow up / mode pills): flat gray chips — `soft-bg` fill, hairline border, muted text; hover brightens text and fill only. No amber, no per-control hues.
- **New chat**: the side panel's orange primary pill (the reference's "New Agent").
- **Active/selected rows** (sessions, rail): action-blue tint `rgba(0,88,228,0.10)` + 2px blue inset marker.
- **Plan card**: the run's contract. Numbered steps with state chips, goal header, totals footer. Steps animate state changes, not entrances.
- **Tool activity**: compressed, monospace, dimmed — metadata tier (≤11.5px). The assistant's prose answer is the hero (14.5px).
- **Status color encodes safety semantics only**: green = confirmed, amber = awaiting your decision, red = destructive/failed. Blue = action/brand.

## Bans (craft floor, this world)
No gradient text, no glass decoration, no colored left-borders above 1px on cards, no emoji icons in chrome, no monospace costume, no zero-blur offset shadows, no gray-on-color — tint from the surface hue, no rounded-corner cards above 8px, no muted-wash status colors (dots are bright).
