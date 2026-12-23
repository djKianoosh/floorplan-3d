# Plinth — Agent-Native 2D/3D Floorplan Studio

A clean-room, zero-backend, zero-CDN **2D-to-3D floorplan studio** built to run statically on **GitHub Pages**. Draw walls, rooms, doors, windows, and furniture from scratch — or have a vision/coding agent turn photos, sketches, or text briefs into a JSON layout you can import, audit, refine in 2D, and walk through in real-time 3D.

## Highlights

- **Trustworthy by construction**: Strict CSP in `index.html`, zero external CDN scripts/fonts/textures at runtime (self-hosted `Schibsted Grotesk` & `Chivo Mono` variable `.woff2` fonts + procedural Three.js canvas PBR textures), strict Zod schema validation, recursive prototype-pollution stripping, and XML-escaped SVG exports.
- **2D Architectural Drafting (`Canvas2D`)**: Walls, room boxes, doors, windows, sliding doors, archways, tape measure, split/remove walls, zoom-adaptive metric/imperial rulers with synchronized zone chips, perimeter dimension chains, 9 floor material patterns, and 42 architectural furniture glyphs across 6 categories.
- **Live 3D Walkthrough (`Scene3D`)**: Instant `2D / Split / 3D` switching with a draggable divider, full/cutaway/x-ray wall modes, animated hinged/sliding doors (click or press `E`), multi-part procedural 3D meshes for all 42 furniture items, orbit fly-to-room transitions, first-person `WASD` walkthrough with wall collision sliding, solar time-of-day slider (`06:00–21:00`), and evening interior lamps.
- **Spatial Audit & Material Takeoff**: Automated planar room cycle detection, watertight perimeter check, IRC R304 minimum room area/span, IRC R303/R310 sleeping room egress/glazing ratio (`>= 8%`), OBB furniture collision checks, modular grid verification, and room/material takeoffs with illustrative AACE Class 4 cost bands.
- **Agent-to-UI Workflow**: Built-in **Agent Studio** sheet with copy-ready prompts (photos/sketches, text brief, or iterate on current plan), forgiving auto-healing importer supporting 3 dialects (`plinth.plan.v1`, `roomBoxes` shorthand in ft or m, and `cad-spec-v1`), plus standalone CLI tools.
- **Live Metric / Imperial Toggle**: Switch cleanly between `ft' in"` / `sq ft` and `m` / `mm` / `m²` everywhere.
- **Exports**: Canonical `.plan.json`, layered standalone architectural `.svg`, `.png` sheet, and 3D `.png` snapshot.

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
1. Click **Agent Studio** in the top bar → **Agent Prompt**.
2. Choose **Photos / Sketches**, **Text Description**, or **Modify Current Plan** and copy the prompt.
3. Paste the prompt (plus any inspiration photos or sketches) into your agent.
4. Switch back to **Import Layout**, paste the agent's JSON (raw or markdown-fenced), inspect the preview & auto-heal report, and click **Load as New Plan** or **Replace Current Plan**.

### Option B: Offline Validator CLI
```bash
# Validate and auto-heal an agent-generated file (supports plinth.plan.v1, roomBoxes, cad-spec-v1)
node scripts/validate-plan.mjs agent/examples/artist-studio-loft.plan.json
```

See [agent/AGENT_SYSTEM_PROMPT.md](agent/AGENT_SYSTEM_PROMPT.md) and [public/schema/plinth-plan-v1.schema.json](public/schema/plinth-plan-v1.schema.json) for full schema specs.

## Keyboard Shortcuts

| Key | Action |
| :--- | :--- |
| `V` / `W` / `B` / `D` / `N` / `M` / `X` | Select / Wall / Room Box / Door / Window / Measure / Split |
| `T` | Cycle wall thickness preset |
| `R` / `Shift+R` | Rotate selected furniture `±15°` |
| `Delete` / `Backspace` | Delete selected element |
| `⌘/Ctrl + D` | Duplicate selected furniture |
| `⌘/Ctrl + Z` / `⌘/Ctrl + ⇧ + Z` | Undo / Redo |
| `F` | Fit floorplan to viewport |
| `[` / `]` | Toggle Furniture Library / Inspector |
| `?` | Open shortcut cheat sheet |
| `Esc` | Cancel tool / close dialog / exit 3D walk |
| `WASD` / `E` (3D Walk) | Move / toggle nearest door |

## GitHub Pages Deployment

The repo ships with `.github/workflows/deploy-pages.yml` and Vite configured with `base: './'`. Push to `master` or `main` and enable **Settings → Pages → Source: GitHub Actions**.

## Notes on Estimates & Starter Templates

Built-in starter templates (*Courtyard Studio Loft*, *2-Bedroom Modern Apartment*, *Resilient Coastal Villa*) and all material unit prices / cost bands are **synthetic illustrative data** for planning and layout exploration — not live supplier quotes or stamped structural engineering documents.

## License

MIT — see [LICENSE](LICENSE).
