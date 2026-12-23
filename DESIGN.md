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

## Typography & Elevation Rules

- Fixed rem Operate scale (`0.6875rem` → `1.1875rem`).
- `font-variant-numeric: tabular-nums` enforced across all numeric readouts, rulers, coordinates, areas, and cost bands.
- Single elevation rule: flat `1px` borders on docked panels; soft drop shadows reserved strictly for floating popovers, toasts, and `<dialog>` sheets.
- Motion: `140–200ms` `cubic-bezier(0.22, 1, 0.36, 1)`, respecting `prefers-reduced-motion: reduce`.
- Icons: `lucide-react` at `strokeWidth={1.65}` plus custom architectural SVG glyphs (`FurnitureGlyph2D`). Zero emoji icons, zero gradient text, zero eyebrow kickers.
