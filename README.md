# Plinth — Site-First 2D/3D Floorplan Studio

A clean-room, zero-backend **site-to-multi-level 2D/3D floorplan studio** built to run statically on **GitHub Pages**. Start from your own topographic `.dwg` / `.dxf` survey or a generated **Playground Terrain**, set setbacks and pad elevation with live cut/fill feedback, generate or draft multi-story layouts with stairs and slab voids, refine in 2D with onion-skin underlay, and walk through the sculpted site and stacked floors in real-time 3D.

## Highlights

- **Site-First Topography (100% Local Browser Processing)**:
  - Drop binary AutoCAD `.dwg` files (parsed lazily client-side via WebAssembly `@mlightcad/libredwg-web` — zero WASM downloaded unless you open a `.dwg`, survey files never leave your device; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)) or plain ASCII `.dxf` files (pure MIT TypeScript).
  - Auto-classifies bilingual civil/architectural layers (`terrain`, `contours`, `boundary`, `road`, `ignore`), filters extreme Z outliers, recenters large State Plane coordinates with North-up polarity, rasterizes `3DFACE` TIN meshes (or IDW contours/points), and provides unit override (`m` / `ft`) with a live contour preview.
  - Or start immediately from 4 parametric **Playground Terrains** (`Flat Lot`, `Gentle Hillside`, `Coastal Bluff`, `Terraced Ridge`) with live slope and bearing sliders.
- **Setbacks, Pad Placement, 3D Excavation & Live Cut/Fill**: Configure front/rear/side setbacks and downhill cliff buffers, move/rotate the building pad directly across contours (`P`), inspect real-time corner `CUT`/`FILL` badges and setback violation markers, and choose between **Seat on Grade** (keeps the lowest level cleanly clear of sloped terrain) and **Balance Cut/Fill** (minimizes net earthworks). Attaching a site automatically seats existing buildings above grade, and the 3D terrain mesh dynamically carves a flat excavated pad (`0.25m` clearance + `2.2m` cut batter) while clipping contour lines inside the footprint so ground never pokes through rooms or walls.
- **True Multi-Level Stacking, Stairs & Slab Voids**:
  - Backwards-compatible `schemaVersion: 1 | 2` supporting stacked `levels[]` (`B1`, `L1`, `L2`, …), **Add Level Above/Below** (with optional exterior shell copy), split-level `baseElevationM` wall bases, `straight`/`l-turn`/`u-turn` stairs (`S`), and slab cutout voids (`O`).
  - **2D Onion-Skin Underlay** aligns walls, wet walls, and stairwells across stories; **3D Floor Slicing** toggles `All Floors`, `≤ Active`, or `Active Only`.
- **Progressive Layout Generator & Site-Aware Agent Studio**:
  - One-click **Generate Layout on Site** builds a watertight, furnished 1-story, 2-story, or walk-out residence sized strictly inside your buildable envelope.
  - **Agent Studio** automatically injects lot area, relief, slope %, downhill bearing, setbacks, buildable envelope size, cut/fill delta, and multi-level `levels[]`/`stairs[]`/`voids[]` schema examples into copy-ready prompts, and heals imported layouts (`plinth.plan.v1`/`v2`, `roomBoxes`, `cad-spec-v1`) with an option to preserve your active site.
- **2D Architectural Drafting & Live 3D Walkthrough**: Walls, room boxes, doors, windows, sliders, archways, tape measure, split/remove walls, 9 floor materials, 42 furniture glyphs across 6 categories, sculpted vertex-colored 3D terrain + foundation skirt, animated doors (`E`), solar time-of-day slider, evening interior lamps, and `WASD` walkthrough smoothly climbing stairs and terrain.
- **Spatial/IRC Audit & Exports**: Watertight perimeter, IRC R304 room size, IRC R303/R310 bedroom egress/glazing, **IRC R311 stair checks**, setback/retaining-wall/walk-out advisories, OBB furniture overlap checks, multi-level room & material takeoff, plus `.plan.json`, layered `.svg`, `.png` sheet, and 3D `.png` snapshot exports.
- **Trustworthy by construction**: Strict `'self'` + `'wasm-unsafe-eval'` CSP in `index.html`, zero external CDN runtime dependencies, self-hosted `Schibsted Grotesk` & `Chivo Mono` fonts, Zod schema validation, prototype-pollution stripping, and XML-escaped SVG exports.

## Quick Start

```bash
npm install
npm run dev
```

Verify and build the static bundle (`dist/`):

```bash
npm run typecheck
npm run test
npm run build
```

## Agent-to-UI Workflow

### Option A: Use Any Chat or Vision Agent (Browser UI)
1. Optionally attach or generate a site in the **Site** tab first.
2. Click **Agent Studio** in the top bar → **Agent Prompt**.
3. Choose **Photos / Sketches**, **Text Description**, or **Modify Current Plan** and copy the site-aware prompt.
4. Switch back to **Import Layout**, paste the agent's JSON (raw or markdown-fenced), inspect the preview & auto-heal report, keep **"Keep current site topography"** checked if desired, and click **Load as New Plan** or **Replace Current Plan**.

### Option B: Offline Validator CLI
```bash
# Validate and auto-heal an agent-generated file (supports v1/v2, multi-level levels[], roomBoxes, cad-spec-v1)
node scripts/validate-plan.mjs agent/examples/artist-studio-loft.plan.json
```

See [agent/AGENT_SYSTEM_PROMPT.md](agent/AGENT_SYSTEM_PROMPT.md) and [public/schema/plinth-plan-v1.schema.json](public/schema/plinth-plan-v1.schema.json) for full schema specs.

## Keyboard Shortcuts

| Key | Action |
| :--- | :--- |
| `V` / `W` / `B` / `D` / `N` / `S` / `O` / `M` / `X` / `P` | Select / Wall / Room Box / Door / Window / Stair / Void / Measure / Split / Move Pad |
| `T` | Cycle wall thickness preset |
| `R` / `Shift+R` | Rotate selected furniture or stair `±15°` |
| `PgUp` / `PgDn` | Switch active floor above / below |
| `Delete` / `Backspace` | Delete selected element |
| `⌘/Ctrl + D` | Duplicate selected furniture |
| `⌘/Ctrl + Z` / `⌘/Ctrl + ⇧ + Z` | Undo / Redo |
| `F` | Fit floorplan / site pad to viewport |
| `[` / `]` | Toggle Furniture Library / Inspector |
| `?` | Open shortcut cheat sheet |
| `Esc` | Cancel tool / close dialog / exit 3D walk |
| `WASD` / `E` (3D Walk) | Move (climbs stairs & terrain) / toggle nearest door |

## GitHub Pages Deployment

The repo ships with `.github/workflows/deploy-pages.yml` and Vite configured with `base: './'`. Push to `master` or `main` and enable **Settings → Pages → Source: GitHub Actions**.

## Documentation & Roadmap

- [ROADMAP.md](ROADMAP.md) — Post-v2 session plan covering open-air living (balconies, wrap-arounds, outdoor kitchens, open-plan zone dividers), multi-structure sites (`schemaVersion: 3`) with gardens/landscaping, and switchable exterior facade styles with procedural roofs.
- [PRODUCT.md](PRODUCT.md) — Product scope, capabilities, constraints, and privacy commitments.
- [DESIGN.md](DESIGN.md) — `Bauhaus Catalogue` visual system, workspace modules, and 3D terrain color ramps.
- [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) — Optional lazy WebAssembly `.dwg` parser GPL-3.0 separation notice.

## Notes on Estimates & Starter Templates

Built-in starter templates (*Courtyard Studio Loft*, *2-Bedroom Modern Apartment*, *Resilient Coastal Villa*, *Hillside Walk-Out Villa*), Playground Terrains, and all material unit prices / cost bands are **synthetic illustrative data** for planning and layout exploration — not live supplier quotes or stamped structural/geotechnical engineering documents.

## License

MIT — see [LICENSE](LICENSE). Optional browser-side `.dwg` parsing uses `@mlightcad/libredwg-web` (GPL-3.0) — see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
