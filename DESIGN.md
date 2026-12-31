# Design System — Plinth (`Bauhaus Catalogue`)

- **Mode:** Operate (application drafting workspace)
- **Visual Direction:** Bauhaus Catalogue (`seed:5d5f5b995bb66714`, position 5 of 7 grounded architectural candidates)
- **Fonts:** `Schibsted Grotesk` (variable 400–700, UI & headings) + `Chivo Mono` (variable 400–600, tabular numerals for rulers, dimensions, coordinates, schedules, and shortcuts) — self-hosted as local `.woff2` files in `src/assets/fonts/` with zero external CDN requests.

## Palette & Surfaces

| Token | Hex | Role |
| :--- | :--- | :--- |
| `--shell-bg` | `#1a2433` | Top bar (`48px`) and left tool rail (`52px`) |
| `--shell-bg-elevated` | `#223044` | Shell controls and segmented bar track |
| `--shell-border` | `#2f4058` | Hairline shell separators |
| `--shell-text` | `#f3f1ec` | Primary shell ink |
| `--canvas-bg` | `#f6f5f1` | Alabaster 2D drafting bed |
| `--panel-bg` | `#fbfaf7` | Stone inspector & library surfaces |
| `--ruler-bg` | `#ebe9e2` | Drafting edge ruler surface |
| `--border-subtle` | `#dfdcd3` | Panel hairlines and table rows |
| `--ink-primary` | `#171d26` | Primary text and structural drafting strokes |
| `--accent` | `#1e4fa3` | Drafting ultramarine (active tool, selection, primary action, structural outline) |
| `--state-error` | `#c83e2b` | Signal vermilion (errors & destructive actions only) |
| `--state-warn` | `#9b6108` | Ochre (warnings & measurement overlays) |
| `--state-pass` | `#21614c` | Mineral sage (pass states & exterior zones) |

## Zone Register (Signature Move)

- `public` → `--zone-public` (`#1e4fa3`)
- `private` → `--zone-private` (`#5a468c`)
- `service` → `--zone-service` (`#9b6108`)
- `circulation` → `--zone-circulation` (`#434d5c`)
- `exterior` → `--zone-exterior` (`#21614c`)

Color-keyed zone dots and chips stay synchronized across the 2D drafting canvas polygons, drafting edge rulers, Takeoff schedule table, and 3D room navigation list.

## Workspace Chrome & Operated Modules (v2)

- **Top bar (`48px`)**: Brand mark (`Plinth`), plan switcher (4 starter templates + Blank Sheet + user plans), `2D / Split / 3D` segmented control, undo/redo, live `ft/in ↔ m/mm` unit toggle, `Agent Studio`, and `Export`.
- **Left Tool Rail (`52px`)**: 10 drafting tools with corner shortcut badges (`V` Select, `W` Wall, `B` Room Box, `D` Door, `N` Window, `S` Stair, `O` Slab Void, `M` Measure, `X` Split/Remove, `P` Move Pad — enabled when a site is attached), plus library/inspector/help toggles.
- **Collapsible Library Panel (`252px`)**: 42 architectural furniture items across 6 categories (`living`, `bedroom`, `kitchen-dining`, `bathroom`, `workspace`, `utility`).
- **Floating `LevelSwitcherBar`**: Positioned inside the drafting/3D workspace to jump across stacked levels (`B1`, `L1`, `L2`, …), add levels above/below (with optional exterior shell copy), and edit story height / slab thickness / elevation.
- **Right Inspector (`300px`, 5 tabs)**: `Site | Props | Takeoff | Audit | 3D`.
  - `Site`: Topography launcher, Playground Terrain generator, setbacks & downhill cliff buffer sliders, pad placement coordinates/rotation, **Seat on Grade** & **Balance Cut/Fill** actions, corner `CUT`/`FILL` metrics, and one-click progressive layout generator.
  - `Props`, `Takeoff`, `Audit`, `3D`: Context-sensitive property editor (including wall `baseElevationM`, stairs, slab voids), multi-level room/material takeoff, IRC R303/R304/R310/R311 + setback audit, and 3D controls (`Full / Cutaway / X-Ray`, `All / ≤ Active / Active` floor slicing, terrain toggle, solar time-of-day slider).
- **`TopographyImportDialog`**: `<dialog>` modal supporting local `.dwg` / `.dxf` dropzone, unit override (`m` / `ft`), auto-classified civil layer table, live contour preview canvas, and 4 parametric Playground Terrain tabs.
- **Bottom Status Bar (`30px`)**: Live cursor coordinates in active units, contextual tool hint, 10 layer toggle pills (`Grid`, `Dims`, `Rooms`, `Zones`, `Furn`, `Clearance`, `Struct`, `Site`, `Topo`, `Onion`), and 2D zoom/fit controls.

## 3D Terrain & Excavated Cut-Earth Palette

Vertex-colored terrain ramps shift cleanly between daylight and dusk lighting modes (`src/scene3d/terrain3d.ts`), keeping structural walls and ultramarine selections legible against contoured earth:

| Role | Day Hex | Dusk Hex | Usage |
| :--- | :--- | :--- | :--- |
| Low elevation | `#c9cfbe` | `#293439` | Valley floors / lower grade |
| Mid elevation | `#d5cbb8` | `#343f44` | Neutral mid-slope contour band |
| High elevation | `#bfa98f` | `#444846` | Ridge / upper uphill slope |
| Cut / Excavated | `#b9ae9c` | `#3a3d3f` | Graded pad floor & `2.2m` cut batter |
| Minor contours | `#9e9079` | `#656c6f` | Intermediate elevation lines |
| Major contours | `#7a6b55` | `#8d806a` | Index contour lines |
| Setback / boundary | `#1e4fa3` | `#5f8fe0` | Buildable envelope & lot line overlay |

## Typography & Elevation Rules

- Fixed rem Operate scale (`0.6875rem` → `1.1875rem`).
- `font-variant-numeric: tabular-nums` enforced across all numeric readouts, rulers, coordinates, areas, and cost bands.
- Single elevation rule: flat `1px` borders on docked panels; soft drop shadows reserved strictly for floating popovers, toasts, and `<dialog>` sheets.
- Motion: `140–200ms` `cubic-bezier(0.22, 1, 0.36, 1)`, respecting `prefers-reduced-motion: reduce`.
- Icons: `lucide-react` at `strokeWidth={1.65}` plus custom architectural SVG glyphs (`FurnitureGlyph2D`). Zero emoji icons, zero gradient text, zero eyebrow kickers.
