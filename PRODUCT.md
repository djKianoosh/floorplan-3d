# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack
delegated: Vite + TypeScript + React + Three.js + Zod + Zustand (100% self-contained static bundle for GitHub Pages, zero external CDNs, Metric + Imperial unit toggle)

## Users
Homeowners, renovators, interior planners, and builders drafting or remixing residential floorplans on desktop or laptop (with touch/tablet support). Often starting from inspiration photos, rough sketches, or text briefs handed to an AI agent, then refining the layout interactively in 2D and 3D.

## Product Purpose
Replace an untrusted, hardcoded single-file fork with a trustworthy, clean-room, zero-backend 2D-to-3D floorplan studio hosted statically on GitHub Pages. Anyone can draw custom walls, rooms, doors, and windows from scratch, import agent-generated layouts, verify buildability and clearances, inspect room/material takeoffs, and walk through the space in real-time 3D.

## Positioning
An agent-native open-blueprint floorplan studio: pairs a precision browser 2D drafting and 3D walkthrough workspace with a canonical, self-healing JSON blueprint schema (`plinth.plan.v1`) and a built-in agent prompt and local CLI kit so vision or coding agents can turn photos or ideas into immediately editable 2D+3D floorplans with zero server lock-in.

## Operating Context
Runs entirely in the browser from static GitHub Pages hosting with `localStorage` persistence. Users alternate between quick 2D drafting (walls, openings, furniture, dimensions, tape measure), split or full 3D walkthroughs (orbit, cutaway, WASD walk, day/night sun slider), automated spatial/IRC clearance audits, and round-tripping layouts with external vision/coding agents or the offline validator CLI.

## Capabilities and Constraints
- 100% client-side static bundle (`base: './'`) deployable directly to GitHub Pages; zero runtime external CDN scripts, stylesheets, or web fonts.
- Strict Zod schema validation, prototype-pollution stripping, and auto-healing on JSON or markdown-fenced agent imports.
- Supports three import dialects: native `plinth.plan.v1`, simplified `roomBoxes` shorthand (meters or feet), and `cad-floorplan-designer` canonical `schema_version: 1`.
- Live Imperial (`ft' in"`, `sq ft`) and Metric (`m`, `mm`, `m²`) unit toggle.
- 2D drafting canvas (walls, room boxes, doors, windows, 42+ furniture items across 6 categories, tape measure, split/remove walls, layers, 100-step undo/redo) synced live with a Three.js 3D walkthrough (orbit, full/cutaway/x-ray walls, WASD walk with door collision, interactive hinged/sliding doors, time-of-day sunlight and night interior lamps).
- Automated planar room cycle detection, IRC/ergonomic clearance audit, room/material takeoff with illustrative AACE Class 4 cost band, and exports to `.plan.json`, layered architectural `.svg`, and `.png`.
- Bundled agent kit: `public/schema/plinth-plan-v1.schema.json`, `agent/AGENT_SYSTEM_PROMPT.md`, and `scripts/validate-plan.mjs`.
- Product truth: cost estimates and material unit rates are synthetic illustrative values and must be labeled as such.

## Brand Commitments
- Name: Plinth
- Voice: calm, precise, architectural, plain-spoken.
- No marketing fluff, no external telemetry, no server dependency.

## Evidence on Hand
- Three built-in starter plans (synthesized architectural templates): Courtyard Studio Loft, 2-Bedroom Modern Apartment, and Resilient Coastal Villa, plus Blank Drafting Sheet.
- No external customer testimonials, benchmarks, or live pricing feeds — none will be fabricated.

## Product Principles
- Trustworthy by construction: zero external CDNs, strict sanitization on all imports and SVG exports, clean-room modular source.
- Draft-first ergonomics: the workspace opens directly into an editable plan and the chrome stays out of the way of drawing.
- Agent-to-human continuity: forgiving auto-healed imports drop cleanly into full visual editing with transparent fix logs.
- Live spatial honesty: real geometry, live dimensions in the active unit system, and clearly labeled illustrative estimates.

## Accessibility & Inclusion
Full keyboard navigation and shortcuts, `:focus-visible` outlines, WCAG AA contrast (≥4.5:1 body text), tabular numerals for dimensions and schedules, and responsive collapsible panels for tablet/mobile viewports.
