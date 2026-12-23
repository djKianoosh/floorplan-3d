---
version: 1
slug: "src-app-tsx"
primary_target: "src/App.tsx"
related_targets: []
---

# Surface Brief: Plinth Workspace

- **Scope:** Primary 2D/3D floorplan drafting workspace (`src/App.tsx`).
- **Mode:** Operate.
- **Audience:** Homeowners, renovators, interior planners, and builders drafting layouts or importing/refining AI-agent-generated floorplans.
- **Job:** Create, import, edit, audit, and walk through buildable residential floorplans in 2D and 3D with zero external servers or CDNs.
- **Proof:** Live editable Courtyard Studio Loft on load, working 2D drafting + Three.js 3D walkthrough, live unit switching (`ft/in` ↔ `m/mm`), self-healing agent import studio, and automated spatial/IRC audit cross-referenced to canvas coordinates.
- **Constraints:** Zero runtime external CDNs, self-hosted fonts, WCAG AA contrast, tabular numerals for all dimensions/schedules, strict CSP.

## Direction contract

- **THESIS:** Plinth brings Bauhaus/Ulm exhibition-catalogue precision to an Operate-mode CAD workspace: instead of gray SaaS chrome or dark sci-fi neon, a committed deep slate-navy tool shell frames an alabaster drafting bed where ultramarine owns active selection and structural walls while vermilion, ochre, and mineral sage strictly signify audit states and spatial zones.
- **OWN-WORLD:** Deep slate-navy shell (`#1a2433` top bar and rail), crisp alabaster drafting bed (`#f6f5f1`) with stone inspector surfaces (`#fbfaf7`), hairline rules (`#d6d3c9` / `#2c3a4f`), drafting ultramarine (`#1e4fa3`) primary accent, signal vermilion (`#c83e2b`) strictly for errors/demolition, ochre (`#a86c10`) for clearance warnings/measurements, mineral sage (`#246952`) for pass/exterior/landscape. Typography pairs `Schibsted Grotesk` for UI with `Chivo Mono` tabular numerals for dimensions, rulers, and schedules. Raised by: continuous live slider-to-geometry coupling, stepped zone/layer chromatic register, right-aligned tabular running totals, crisp high-contrast selection keylines, and click-to-coordinate audit/schedule cross-referencing.
- **STORY:** Users land directly on an editable Courtyard Studio Loft, switch seamlessly between 2D drafting, split view, and sunlit 3D walkthrough, inspect live room takeoffs and IRC/clearance audits, and paste/import or generate layouts from any vision/coding agent to keep editing in place.
- **FIRST VIEWPORT:** 1440×900 full-viewport application shell: 48px slate-navy top bar (`Plinth`, plan switcher, `2D / Split / 3D` segmented control, undo/redo, `ft/in ↔ m/mm`, `Agent Studio`, `Export`), 52px slate-navy left vertical tool rail + collapsible 252px furniture library, expansive alabaster 2D SVG drafting bed with signature move (live perimeter dimension ruler ticks + colour-keyed zone index chips synchronized with room polygons and the right schedule), 300px right inspector (`Properties / Takeoff / Audit / 3D`), and 30px bottom precision status bar.
- **FORM:** Bauhaus Catalogue (ordered-list position 5 of 7 grounded architectural candidates), seed:5d5f5b995bb66714.
- **FINISH:** "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"
