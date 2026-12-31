# Plinth Roadmap — Post-v2 Architecture & Session Plan

This roadmap captures the shipped **Plinth v2** baseline and plans the next phases of development into self-contained, reviewable sessions. All planned features preserve Plinth's core constraints:

- **100% static browser bundle** (`base: './'`) deployable to GitHub Pages with zero external CDNs, zero backend, and zero runtime telemetry.
- **Backwards-compatible blueprint schema** (`schemaVersion: 1 | 2` → additive `schemaVersion: 3` with auto-heal upgrade paths).
- **Local-first privacy & CSP hygiene** (`default-src 'self'`, `'wasm-unsafe-eval'` only for lazy `.dwg` parsing, XML-escaped SVG exports, Zod input bounds).
- **Single-source 2D/3D truth**: every wall kind, deck, secondary structure, tree, roof, and facade style renders consistently in 2D SVG, 3D Three.js, Takeoff, Audit, and Agent Studio prompts.

---

## Shipped Baseline (v2 — Current)

- **Site-First Topography (`src/engine/terrain.ts`, `dxfParser.ts`, `dwgLoader.ts`)**:
  - Client-side binary AutoCAD `.dwg` parsing via lazily loaded `@mlightcad/libredwg-web` (single hashed Vite `.wasm` asset, never fetched unless importing `.dwg`; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)).
  - Pure MIT TypeScript ASCII `.dxf` parser (`25M` char / `100k` entity caps) with bilingual layer classification (`terrain`, `contours`, `boundary`, `road`, `ignore`), Z-outlier filtering, State Plane recentering, and `3DFACE` TIN / IDW rasterization.
  - 4 parametric **Playground Terrains** (`Flat Lot`, `Gentle Hillside`, `Coastal Bluff`, `Terraced Ridge`) with slope and bearing controls.
- **Pad Placement, 3D Excavation & Grade Seating (`src/engine/sitePlacement.ts`, `src/scene3d/terrain3d.ts`)**:
  - Editable front/rear/side setbacks and downhill cliff buffers, interactive `Move Pad` (`P`) dragging across contours, corner `CUT`/`FILL` badges, and setback checks.
  - True 3D pad excavation beneath the lowest level (`0.25m` clearance + `2.2m` smoothstep cut batter), contour clipping inside the excavated footprint, foundation skirt, lowest-level-aware `recommendedPadElevationM` (**Seat on Grade**) vs `balancedPadElevationM` (**Balance Cut/Fill**), and auto-seating when attaching a site.
- **Multi-Level Stacking, Stairs & Slab Voids (`src/schema/plan.ts`, `src/state/store.ts`, `src/components/LevelSwitcherBar.tsx`)**:
  - `schemaVersion: 1 | 2` with `levels[]` (`B1`, `L1`, `L2`, …), split-level `WallSegment.baseElevationM`, `straight` / `l-turn` / `u-turn` stairs (`S`), slab cutout voids (`O`), 2D onion-skin underlay, and 3D floor slicing (`All` / `≤ Active` / `Active`).
- **Progressive Layout Generator & Site-Aware Agent Studio (`src/engine/progressiveGenerator.ts`, `src/engine/agentPrompt.ts`, `src/engine/importHeal.ts`)**:
  - One-click buildable-envelope layout generation (1-story, 2-story, walk-out) and copy-ready prompts carrying site relief, slope, setbacks, cut/fill, and multi-level schema examples.
- **2D Drafting, 3D Walkthrough, Audit & Exports**:
  - 10 drafting tools (`V/W/B/D/N/S/O/M/X/P`), 9 floor materials, 42 furniture items across 6 categories, animated doors (`E`), solar time-of-day slider, evening lamps, `WASD` stair/terrain walk, IRC R303/R304/R310/R311 checks, `.plan.json`/`.svg`/`.png` exports, and 4 starter templates (*Courtyard Studio Loft*, *2-Bedroom Modern Apartment*, *Resilient Coastal Villa*, *Hillside Walk-Out Villa*).
  - Test baseline: 5 Vitest suites, 40/40 passing tests; strict TypeScript check and static Vite build.

---

## Track 1 — Open-Air Living, Balconies, Wrap-Arounds, Outdoor Kitchens & Open-Plan Ergonomics

**Goal:** Make semi-exterior and wall-free residential layouts feel effortless instead of forcing users to approximate balconies, wrap-around porches, outdoor kitchens, or open-concept living rooms with solid interior walls.

### Proposed Schema Extensions (Additive on `v2` / `v3`)

- **`WallSegment.wallKind`**: `'solid' | 'half-wall' | 'railing' | 'louver-screen' | 'open-beam' | 'zone-divider'` (defaults to `'solid'`).
  - `zone-divider`: zero-thickness dashed boundary in 2D, invisible in 3D — lets planar room detection split an open great room / kitchen / dining area into separately labeled zones with independent floor materials and takeoff areas without placing fake walls.
  - `half-wall`: knee wall (`heightM` defaulting to `~1.05m`, ideal for partially exterior kitchens, pass-through bars, and lanais).
  - `railing`: architectural posts + top/bottom rails + optional glass/cable/picket infill (`~1.07m` guardrail height for balconies and elevated decks).
  - `louver-screen`: vertical or horizontal wood/aluminum privacy & breeze slats for covered terraces and coastal outdoor kitchens.
  - `open-beam`: structural header beam + corner/bay posts with clear walkthrough below (pergola edges, porch fronts, open-plan span cues).
- **`Room.cover`**: `'none' | 'solid-overhang' | 'pergola-slats' | 'porch-roof'` (optional; defaults to `'none'` for `exterior` rooms and interior ceiling for enclosed rooms) plus automatic perimeter support columns when no solid wall supports the outer corners.
- **Indoor-Outdoor Opening Kinds**: extend `OPENING_KINDS` with `'bi-fold'`, `'pocket-slider'`, and `'pass-through-window'` (sill counter bar bridging an interior/exterior kitchen).
- **Outdoor & Summer Kitchen Furniture Category**: add `'outdoor'` to `FURNITURE_CATEGORIES` with grill/summer kitchen counter module, outdoor bar counter + stools, plunge pool / hot tub module, fire pit, outdoor shower, chaise lounger, and outdoor dining set (2D glyphs + 3D procedural meshes + takeoff entries).

### UX & Drafting Workflows

- **Wall-Kind Picker** in `Props` tab and quick toggle on the floating selection context bar so any wall segment converts cleanly between solid, knee wall, railing, louver screen, open beam, or open-plan zone divider.
- **One-Click Balcony & Wrap-Around Deck Builder**: pick one or more exterior walls (or choose `Front`, `Rear`, `L-Wrap`, `U-Wrap`, `Full Wrap`), depth, step-down (`fflOffsetM`), railing style, and overhead cover (`none` / `pergola-slats` / `porch-roof`). Generates joined deck polygon(s), `decking` material, `railing` perimeter walls, optional `open-beam` posts, and matching sliding/bi-fold openings.
- **Partially Exterior Kitchen Template Action**: insert a kitchen peninsula/island on an open-beam or pass-through wall bridging indoor and covered terrace zones.
- **Audit Integration**: check railing presence on elevated exterior decks/balconies (`drop > 0.76m`), guardrail height (`≥ 0.91m` / `1.07m` advisory), open-plan egress flow, and louver/ventilation cues for covered cooking areas.

---

## Track 2 — Multi-Structure Sites & Gardens / Landscaping (`schemaVersion: 3`)

**Goal:** Support realistic parcels containing more than one building — a primary house plus a gazebo, utility/resilience shed, guest casita/ADU, or carport — surrounded by hardscape, water features, planting beds, and solar-shadow-casting vegetation.

### Proposed Schema Extensions (`schemaVersion: 3`)

- **`structures: BuildingStructure[]`** (backwards-compatible: single-building `v1`/`v2` plans normalize seamlessly into one `primary` structure referencing root `levels[]` / `site.placement`):
  - `id: string`
  - `name: string`
  - `role: 'primary' | 'adu' | 'gazebo' | 'shed' | 'carport' | 'pavilion'`
  - `placement: BuildingPlacement` (independent `offsetX`, `offsetY`, `rotationDeg`, `padElevationM`)
  - `levels: FloorLevel[]`
  - `facadeStyleId?: string` (allows matching or contrasting secondary structures)
- **`site.landscape`** (optional parcel-level layer in site coordinates):
  - `paths[]`: driveways, stepping-stone walkways, gravel aprons, and patio hardscape polygons with material (`gravel`, `pavers`, `concrete`, `timber`, `lawn`, `mulch`).
  - `water[]`: plunge pool, lap pool, or cistern reflection pond cutouts (carved into terrain mesh in 3D with animated subtle water surface).
  - `beds[]`: garden planting beds, vegetable boxes, and perimeter hedges (polygons + border material).
  - `vegetation[]`: placed trees, palms, shrubs, and ornamental grasses (`species`, `x`, `y`, `canopyRadiusM`, `heightM`, `seed`).

### Engine, 3D & UI Changes

- **Independent Pad Excavation**: refactor `computeBuildingExcavation` in `src/scene3d/terrain3d.ts` into `computeStructureExcavations(structures, site)` so every structure carves its own flat pad + batter slope into the site mesh and receives its own **Seat on Grade** / **Balance Cut/Fill** actions.
- **Unified Site Audit**: check parcel setbacks across *all* structures, structure-to-structure separation advisories, combined lot-coverage % and impervious-surface ratio, and total earthworks volume across all pads.
- **Active Structure Switcher** in the `Site` tab and canvas HUD (clicking any structure on the site focuses its walls/levels in 2D while showing sibling structures as faded architectural context; drag any secondary structure with `Move Pad`).
- **One-Click Secondary Structure Templates** in the `Site` tab:
  - `+ Gazebo` (open-beam octagon/rectangle + raised deck + pergola/hip roof)
  - `+ Utility / Resilience Shed` (cistern, battery wall, inverter rack, louver vent wall)
  - `+ Guest Casita / ADU` (compact studio/1BR shell)
  - `+ Carport` (open-beam canopy with sloped shed roof)
- **Landscape Drafting Tools**: add lightweight hardscape path/bed polygon tool + vegetation stamp catalog rendered as crisp architectural symbols in 2D SVG and procedural 3D trees/palms/shrubs casting real directional sun shadows across the building and yard.

---

## Track 3 — Switchable Exterior Facade Styles & Procedural Roofs

**Goal:** Let users explore dramatically different architectural characters on the exact same floorplan in one click — changing cladding, roof form, overhangs, louvers, window frames, railings, and plinth finish live in 3D and elevation-aware schedules.

### Proposed Schema & Catalog (`src/catalog/facades.ts`)

- **`FacadeStyleSpec`** (referenced by `plan.facade` or per-structure `facadeStyleId`):
  - `presetId`: one of 7 curated architectural concepts
  - `cladding`: `'stucco' | 'board-formed-concrete' | 'cedar-siding' | 'brick' | 'limestone-stone' | 'standing-seam-metal'` (procedural offline canvas PBR diffuse + bump + roughness maps extending `src/scene3d/textures3d.ts`)
  - `roof`:
    - `form: 'flat-parapet' | 'deep-overhang-flat' | 'shed' | 'gable' | 'hip' | 'butterfly'`
    - `pitchDeg: number`
    - `overhangM: number`
    - `material: 'standing-seam' | 'clay-tile' | 'shingle' | 'concrete-slab' | 'timber-soffit'`
  - `fenestration`: frame color, mullion rhythm, recessed reveal depth, optional sun-shading hoods / horizontal louvers
  - `railingStyle`: `'cable' | 'glass' | 'vertical-picket' | 'timber-slat' | 'solid-parapet'`
  - `plinthFinish`: `'exposed-concrete' | 'stacked-stone' | 'dark-plaster' | 'timber-skirt'`
  - `accentPalette`: fascia, soffit, exterior trim, and shutter colors (respecting Bauhaus Catalogue restraint inside the UI shell; architectural realism on the 3D model)

### 7 Curated One-Click Architectural Concepts

1. **Tropical Coastal Modern** — smooth lime stucco, deep-overhang flat roof with cedar soffit, storm louvers, dark bronze mullions, cable railings.
2. **Nordic Timber** — vertical natural cedar siding, clean gable standing-seam roof, slim black frames, minimal flush overhangs.
3. **Mediterranean Courtyard** — warm sand stucco, low-pitch terracotta hip roof, arched/deeply recessed window reveals, plastered parapet terraces.
4. **Mid-Century Pavilion** — board-formed concrete + warm walnut accents, wide low-pitch flat/butterfly overhang, floor-to-ceiling clerestory/slider rhythm.
5. **Monolithic Concrete** — exposed board-formed concrete, crisp flat parapet, deep shadow-line reveals, blackened steel railings.
6. **Modern Farmhouse** — painted batten/siding contrast, steep gable standing-seam metal roof, covered wrap-around porch roof, dark framed muntins.
7. **Japanese Engawa** — charred cedar / warm timber screenwork, deep hip/gable eaves over raised timber deck, horizontal sliding screens and low plinth.

### 3D, UI & Agent Studio Integration

- **`src/scene3d/roofBuilder.ts` + `src/scene3d/facade3d.ts`**: procedural roof mesh generator reading each structure's top-level outer envelope (plus covered porches/balconies) and applying overhang soffits, fascia, parapet caps, window hoods, louvers, and PBR cladding maps.
- **New `Full + Roof` 3D Wall Mode** in `SceneTab.tsx` (alongside `Full`, `Cutaway`, `X-Ray`) plus a dedicated **Style / Facade** selector gallery with mix-and-match overrides for roof form, pitch, overhang, cladding, and railing style.
- **2D Coordination**: render dashed roof overhang drip lines on the 2D drafting bed and layered SVG export so setbacks and solar shading align with the 3D model.
- **Agent Studio Integration**: extend `src/engine/agentPrompt.ts`, `agent/AGENT_SYSTEM_PROMPT.md`, and `src/engine/importHeal.ts` so vision/coding agents infer `wallKind`, `cover`, `structures[]`, `landscape`, and `facade.presetId` directly from inspiration photos or text briefs.

---

## Recommended Session Split

Each session is scoped to land clean tests, pass strict TypeScript + Vite build, and deploy independently to GitHub Pages.

| Session | Deliverable | Key Modules Touched | Verification Milestone |
| :--- | :--- | :--- | :--- |
| **Session A** | Open-Air Living, Balconies, Wrap-Arounds, Outdoor Kitchens & Open-Plan Tools | `src/schema/plan.ts`, `src/catalog/furniture.ts`, `src/canvas2d/`, `src/scene3d/wallBuilder.ts`, `src/scene3d/furniture3d.ts`, `src/components/InspectorPanel.tsx`, `src/engine/audit.ts` | Unit tests for `wallKind`, cover/columns, balcony builder & guardrail audit; clean 2D/3D rendering across all 4 starter plans + outdoor kitchen smoke test |
| **Session B** | Multi-Structure Sites (`schemaVersion: 3`) & Gardens / Landscaping | `src/schema/plan.ts`, `src/state/store.ts`, `src/engine/sitePlacement.ts`, `src/scene3d/terrain3d.ts`, `src/components/SiteTab.tsx`, `src/engine/audit.ts`, `src/engine/exportSvg.ts` | Unit tests for `v1`/`v2` → `v3` normalization, multi-pad excavation & combined lot-coverage setbacks; template parcel with house + gazebo + shed + pool + trees |
| **Session C** | Switchable Exterior Facade Styles, Procedural Roofs & Agent Schema Sync | `src/catalog/facades.ts`, `src/scene3d/textures3d.ts`, `src/scene3d/roofBuilder.ts`, `src/scene3d/facade3d.ts`, `src/components/SceneTab.tsx`, `src/engine/agentPrompt.ts`, `src/engine/importHeal.ts`, `agent/AGENT_SYSTEM_PROMPT.md`, `public/schema/` | Unit tests for roof overhang bounds & facade preset validation; all 7 presets switch live with `Full + Roof` mode, dashed 2D drip lines, and zero external assets |

### Cross-Session Guardrails

- Keep `npm run typecheck`, `npm run test`, and `npm run build` green before pushing each session.
- Never bundle external textures, fonts, or CDNs — generate all PBR maps procedurally on offscreen `<canvas>`.
- Never commit private survey files, `.dwg`/`.dxf` fixtures, API keys, or local tool references.
