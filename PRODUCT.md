# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack
delegated: Vite + TypeScript + React + Three.js + Zod + Zustand (100% self-contained static bundle for GitHub Pages, zero external CDNs, Metric + Imperial unit toggle)

## Users
Homeowners, renovators, interior planners, and builders drafting or remixing residential floorplans on desktop or laptop (with touch/tablet support). Often starting from inspiration photos, rough sketches, or text briefs handed to an AI agent, then refining the layout interactively in 2D and 3D.

## Product Purpose
Replace an untrusted, hardcoded single-file fork with a trustworthy, clean-room, zero-backend site-to-multi-level 2D/3D floorplan studio hosted statically on GitHub Pages. Users can start from their own topographic `.dwg` or `.dxf` survey (or a parametric Playground Terrain), place and excavate the building pad with live cut/fill feedback, draft or generate multi-story layouts with stairs and slab voids, verify buildability and clearances, inspect room/material takeoffs, and walk through the sculpted site and stacked floors in real-time 3D.

## Positioning
An agent-native, site-first open-blueprint floorplan studio: pairs a precision browser 2D drafting, topography, and 3D walkthrough workspace with a canonical, self-healing JSON blueprint schema (`plinth.plan.v1` / `v2`) and a built-in site-aware agent prompt and offline validator CLI so vision or coding agents can turn photos, surveys, or ideas into immediately editable multi-level 2D+3D floorplans with zero server lock-in.

## Operating Context
Runs entirely in the browser from static GitHub Pages hosting with `localStorage` persistence and local-only survey processing. Users alternate between site topography and setback/pad placement, quick 2D drafting across stacked floors with onion-skin underlay (walls, room boxes, openings, stairs, slab voids, furniture, dimensions, tape measure), split or full 3D walkthroughs (sculpted excavated terrain, floor slicing, cutaway, WASD walk climbing stairs and terrain, day/night sun slider), automated spatial/IRC clearance audits, and round-tripping layouts with external vision/coding agents or the offline validator CLI.

## Capabilities and Constraints
- 100% client-side static bundle (`base: './'`) deployable directly to GitHub Pages; zero runtime external CDN scripts, stylesheets, or web fonts.
- Site-first topography processed 100% locally in the browser: lazy WebAssembly binary `.dwg` parsing via `@mlightcad/libredwg-web` (single Vite-emitted hashed `.wasm` asset, never fetched unless importing `.dwg`; GPL-3.0 isolation documented in `THIRD_PARTY_NOTICES.md`), pure MIT TypeScript ASCII `.dxf` parser (`25M` char / `100k` entity caps), and 4 parametric Playground Terrains (`Flat Lot`, `Gentle Hillside`, `Coastal Bluff`, `Terraced Ridge`).
- Editable setbacks, downhill cliff buffers, interactive `Move Pad` (`P`) dragging, corner `CUT`/`FILL` badges, real-time 3D pad excavation (`0.25m` clearance + `2.2m` batter slope) with contour clipping, lowest-level-aware **Seat on Grade** (`recommendedPadElevationM`) vs **Balance Cut/Fill** (`balancedPadElevationM`), and auto-seating when attaching a site.
- True multi-level stacking (`schemaVersion: 1 | 2` with `levels[]`, `stairs[]`, `voids[]`, split-level `WallSegment.baseElevationM`), 2D onion-skin underlay, 3D floor slicing (`All` / `≤ Active` / `Active`), and progressive on-site layout generation.
- Strict Zod schema validation, prototype-pollution stripping, and auto-healing on JSON or markdown-fenced agent imports across three dialects: native `plinth.plan.v1`/`v2`, simplified `roomBoxes` shorthand (meters or feet), and `cad-floorplan-designer` canonical `schema_version: 1`.
- Live Imperial (`ft' in"`, `sq ft`) and Metric (`m`, `mm`, `m²`) unit toggle.
- 2D drafting canvas (10 tools: walls, room boxes, doors, windows, stairs, slab voids, 42 furniture items across 6 categories, tape measure, split/remove walls, move pad, layers including `Site`/`Topo`/`Onion`, 100-step undo/redo) synced live with a Three.js 3D walkthrough (orbit, full/cutaway/x-ray walls, WASD walk climbing stairs and terrain with door collision, interactive hinged/sliding doors, time-of-day sunlight and night interior lamps).
- Automated planar room cycle detection, IRC/ergonomic clearance audit (R304 room size, R303/R310 bedroom egress/glazing, R311 stair checks, setback/retaining-wall advisories), multi-level room/material takeoff with illustrative AACE Class 4 cost band, and exports to `.plan.json`, layered architectural `.svg`, and `.png`.
- Bundled agent kit: `public/schema/plinth-plan-v1.schema.json`, `agent/AGENT_SYSTEM_PROMPT.md`, and `scripts/validate-plan.mjs`.
- Strict CSP (`default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; ...`) ensuring zero external network requests.
- Product truth: cost estimates and material unit rates are synthetic illustrative values and must be labeled as such.

## Brand Commitments
- Name: Plinth
- Voice: calm, precise, architectural, plain-spoken.
- No marketing fluff, no external telemetry, no server dependency.

## Evidence on Hand
- Four built-in starter plans (synthesized architectural templates): Courtyard Studio Loft, 2-Bedroom Modern Apartment, Resilient Coastal Villa, and Hillside Walk-Out Villa (2-level walk-out on synthetic coastal bluff topography), plus Blank Drafting Sheet.
- No external customer testimonials, benchmarks, or live pricing feeds — none will be fabricated.

## Product Principles
- Trustworthy by construction: zero external CDNs, strict sanitization on all imports and SVG exports, clean-room modular source.
- Draft-first ergonomics: the workspace opens directly into an editable plan and the chrome stays out of the way of drawing.
- Agent-to-human continuity: forgiving auto-healed imports drop cleanly into full visual editing with transparent fix logs.
- Live spatial honesty: real geometry, live dimensions in the active unit system, and clearly labeled illustrative estimates.

## Accessibility & Inclusion
Full keyboard navigation and shortcuts, `:focus-visible` outlines, WCAG AA contrast (≥4.5:1 body text), tabular numerals for dimensions and schedules, and responsive collapsible panels for tablet/mobile viewports.
