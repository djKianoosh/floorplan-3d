import {
  FLOOR_MATERIAL_IDS,
  FURNITURE_CATALOG_IDS,
  ROOM_ZONES,
  type PlinthPlan,
  type Room,
  type SiteTopography,
  type UnitSystem,
} from '../schema/plan';
import { polygonBounds } from './geometry';
import { analyzeCutFill } from './sitePlacement';

export interface BuildAgentPromptOptions {
  mode: 'photos' | 'text' | 'iterate';
  units: UnitSystem;
  currentPlan?: PlinthPlan;
  userNotes?: string;
}

const M_TO_FT = 1 / 0.3048;
const SQM_TO_SQFT = 10.7639104167;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function fmtLen(m: number, units: UnitSystem): string {
  if (units === 'imperial') return `${(m * M_TO_FT).toFixed(1)} ft`;
  return `${m.toFixed(2)} m`;
}

function fmtArea(sqm: number, units: UnitSystem): string {
  if (units === 'imperial') return `${Math.round(sqm * SQM_TO_SQFT).toLocaleString('en-US')} sq ft`;
  return `${sqm.toFixed(0)} m²`;
}

function bearingToCompass(deg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const norm = ((deg % 360) + 360) % 360;
  return dirs[Math.round(norm / 45) % 8] ?? 'N';
}

function buildSiteContextSection(plan: PlinthPlan, site: SiteTopography, units: UnitSystem): string[] {
  const analysis = analyzeCutFill(plan, site);
  const envPoly = site.buildablePolygon.length >= 3 ? site.buildablePolygon : site.parcelPolygon;
  const envBounds = polygonBounds(envPoly);
  const compass = bearingToCompass(site.stats.downhillBearingDeg);
  const dropAcrossFootprint = analysis.maxTerrainZ - analysis.minTerrainZ;

  const lines: string[] = [
    '',
    '## Site & Topography Context',
    `- **Site:** ${site.name} (${fmtArea(site.stats.areaSqm, units)} parcel)`,
    `- **Vertical relief:** ${fmtLen(site.stats.reliefM, units)} (${fmtLen(site.stats.minElevM, units)} to ${fmtLen(site.stats.maxElevM, units)})`,
    `- **Slope:** avg ${site.stats.avgSlopePct.toFixed(1)}% / max ${site.stats.maxSlopePct.toFixed(1)}% — downhill bearing **${Math.round(site.stats.downhillBearingDeg)}° (${compass})**`,
    `- **Setbacks:** front ${fmtLen(site.setbacks.frontM, units)}, rear ${fmtLen(site.setbacks.rearM, units)}, left ${fmtLen(site.setbacks.sideLeftM, units)}, right ${fmtLen(site.setbacks.sideRightM, units)}${site.setbacks.cliffBufferM > 0 ? `, cliff buffer ${fmtLen(site.setbacks.cliffBufferM, units)}` : ''}`,
    `- **Buildable envelope (approx.):** ${fmtLen(envBounds.width, units)} × ${fmtLen(envBounds.height, units)}`,
    `- **Current pad elevation:** ${fmtLen(site.placement.padElevationM, units)} (grade delta across footprint: ${fmtLen(dropAcrossFootprint, units)}, max cut ${fmtLen(analysis.maxCutM, units)}, max fill ${fmtLen(analysis.maxFillM, units)})`,
  ];

  if (analysis.walkoutRecommended) {
    lines.push(
      `- **Recommendation:** **Walk-out lower level strongly recommended** (grade drops >= ${fmtLen(2.2, units)} across the footprint). Orient glazing and patio doors downhill toward ${compass}.`,
    );
  }
  if (analysis.retainingWallRecommended) {
    lines.push(
      `- **Recommendation:** **Retaining wall & perimeter drain recommended** (max cut ${fmtLen(analysis.maxCutM, units)}).`,
    );
  }
  if (analysis.setbackViolations.length > 0) {
    const worst = Math.max(...analysis.setbackViolations.map((v) => v.overageM));
    lines.push(
      `- **Warning:** Current footprint exceeds setback envelope at ${analysis.setbackViolations.length} corner(s) (worst overage ${fmtLen(worst, units)}). Keep the updated footprint within the buildable envelope.`,
    );
  }

  return lines;
}

function summarizePlanAsRoomBoxes(plan: PlinthPlan, units: UnitSystem): string {
  const unitTag = units === 'imperial' ? 'ft' : 'm';
  const scale = units === 'imperial' ? M_TO_FT : 1;

  const toBoxes = (rooms: Room[]) =>
    rooms.map((room) => {
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const [px, py] of room.polygon) {
        if (px < minX) minX = px;
        if (py < minY) minY = py;
        if (px > maxX) maxX = px;
        if (py > maxY) maxY = py;
      }
      if (!Number.isFinite(minX)) {
        minX = 0;
        minY = 0;
        maxX = 4;
        maxY = 4;
      }
      return {
        id: room.id,
        name: room.name,
        zone: room.zone,
        x: round2(minX * scale),
        y: round2(minY * scale),
        width: round2((maxX - minX) * scale),
        depth: round2((maxY - minY) * scale),
        floorMaterial: room.floorMaterial,
        fflOffset: room.fflOffsetM !== 0 ? round2(room.fflOffsetM * scale) : undefined,
      };
    });

  if (plan.levels && plan.levels.length > 1) {
    const payload = {
      name: plan.meta.name,
      units: unitTag,
      ceilingHeight: round2(plan.meta.ceilingHeightM * scale),
      levels: plan.levels.map((lvl) => ({
        id: lvl.id,
        name: lvl.name,
        index: lvl.index,
        elevation: round2(lvl.elevationM * scale),
        storyHeight: round2(lvl.storyHeightM * scale),
        roomBoxes: toBoxes(lvl.rooms),
        ...(lvl.stairs && lvl.stairs.length > 0 ? { stairs: lvl.stairs } : {}),
        ...(lvl.voids && lvl.voids.length > 0 ? { voids: lvl.voids } : {}),
      })),
    };
    return JSON.stringify(payload, null, 2);
  }

  const payload = {
    name: plan.meta.name,
    units: unitTag,
    ceilingHeight: round2(plan.meta.ceilingHeightM * scale),
    roomBoxes: toBoxes(plan.rooms),
  };

  return JSON.stringify(payload, null, 2);
}

function getMultiLevelExampleJson(units: UnitSystem): string {
  if (units === 'metric') {
    return JSON.stringify(
      {
        name: 'Hillside Walk-Out Residence',
        units: 'm',
        ceilingHeight: 2.8,
        levels: [
          {
            id: 'lvl_b1',
            name: 'Lower Walk-Out',
            index: -1,
            elevation: -3.0,
            storyHeight: 3.0,
            roomBoxes: [
              {
                id: 'guest_bed',
                name: 'Guest Bedroom',
                zone: 'private',
                x: 0,
                y: 0,
                width: 4.8,
                depth: 4.2,
                floorMaterial: 'oak',
                windows: [{ wall: 'south', offset: 1.0, width: 2.0, height: 1.5, sillHeight: 0.7 }],
                furniture: ['bed-queen', 'nightstand', 'wardrobe'],
              },
              {
                id: 'lower_lounge',
                name: 'Lower Lounge',
                zone: 'public',
                x: 4.8,
                y: 0,
                width: 5.2,
                depth: 4.2,
                floorMaterial: 'concrete',
                doors: [{ wall: 'south', offset: 1.5, width: 2.4, kind: 'sliding-door' }],
                furniture: ['sofa-3seat', 'coffee-table'],
              },
            ],
            stairs: [
              { id: 'st_main', x: 4.5, y: 0.4, widthM: 1.05, runLengthM: 4.0, riseM: 3.0, shape: 'straight', riserCount: 16, connectsToLevelId: 'lvl_1' },
            ],
          },
          {
            id: 'lvl_1',
            name: 'Main Level',
            index: 0,
            elevation: 0,
            storyHeight: 3.0,
            roomBoxes: [
              {
                id: 'great_room',
                name: 'Great Room',
                zone: 'public',
                x: 0,
                y: 0,
                width: 10.0,
                depth: 6.0,
                floorMaterial: 'oak',
                windows: [{ wall: 'south', offset: 2.0, width: 4.0, height: 1.8, sillHeight: 0.6 }],
                furniture: ['rug-rect', 'sofa-sectional', 'dining-table-6'],
              },
            ],
            voids: [
              { id: 'v_stair', name: 'Stairwell', polygon: [[4.0, 0.3], [5.2, 0.3], [5.2, 4.4], [4.0, 4.4]] },
            ],
          },
        ],
      },
      null,
      2,
    );
  }

  return JSON.stringify(
    {
      name: 'Hillside Walk-Out Residence',
      units: 'ft',
      ceilingHeight: 9,
      levels: [
        {
          id: 'lvl_b1',
          name: 'Lower Walk-Out',
          index: -1,
          elevation: -10,
          storyHeight: 10,
          roomBoxes: [
            {
              id: 'guest_bed',
              name: 'Guest Bedroom',
              zone: 'private',
              x: 0,
              y: 0,
              width: 16,
              depth: 14,
              floorMaterial: 'oak',
              windows: [{ wall: 'south', offset: 3, width: 6.5, height: 5, sillHeight: 2.5 }],
              furniture: ['bed-queen', 'nightstand', 'wardrobe'],
            },
            {
              id: 'lower_lounge',
              name: 'Lower Lounge',
              zone: 'public',
              x: 16,
              y: 0,
              width: 16,
              depth: 14,
              floorMaterial: 'concrete',
              doors: [{ wall: 'south', offset: 4.5, width: 8, kind: 'sliding-door' }],
              furniture: ['sofa-3seat', 'coffee-table'],
            },
          ],
          stairs: [
            { id: 'st_main', x: 15, y: 1.5, width: 3.5, runLength: 13.5, rise: 10, shape: 'straight', riserCount: 16, connectsToLevelId: 'lvl_1' },
          ],
        },
        {
          id: 'lvl_1',
          name: 'Main Level',
          index: 0,
          elevation: 0,
          storyHeight: 10,
          roomBoxes: [
            {
              id: 'great_room',
              name: 'Great Room',
              zone: 'public',
              x: 0,
              y: 0,
              width: 32,
              depth: 18,
              floorMaterial: 'oak',
              windows: [{ wall: 'south', offset: 6, width: 14, height: 6, sillHeight: 2 }],
              furniture: ['rug-rect', 'sofa-sectional', 'dining-table-6'],
            },
          ],
          voids: [
            { id: 'v_stair', name: 'Stairwell', polygon: [[13.5, 1], [17.5, 1], [17.5, 14.5], [13.5, 14.5]] },
          ],
        },
      ],
    },
    null,
    2,
  );
}

function getExampleJson(units: UnitSystem): string {
  if (units === 'metric') {
    return JSON.stringify(
      {
        name: 'Courtyard 1BR Loft',
        units: 'm',
        ceilingHeight: 2.8,
        roomBoxes: [
          {
            id: 'living',
            name: 'Living Room',
            zone: 'public',
            x: 0,
            y: 0,
            width: 5.4,
            depth: 4.2,
            floorMaterial: 'oak',
            doors: [{ wall: 'west', offset: 3.0, width: 0.95, kind: 'door' }],
            windows: [{ wall: 'north', offset: 1.0, width: 2.8, height: 1.5, sillHeight: 0.8 }],
            furniture: ['rug-rect', 'sofa-3seat', 'coffee-table', 'armchair', 'media-console'],
          },
          {
            id: 'kitchen',
            name: 'Kitchen & Dining',
            zone: 'public',
            x: 0,
            y: 4.2,
            width: 5.4,
            depth: 3.2,
            floorMaterial: 'terrazzo',
            doors: [
              { wall: 'north', offset: 1.4, width: 2.4, kind: 'archway' },
              { wall: 'south', offset: 1.8, width: 2.2, kind: 'sliding-door' },
            ],
            furniture: ['fridge', 'sink-unit', 'range-stove', 'counter-base', 'dining-table-4'],
          },
          {
            id: 'primary_bed',
            name: 'Primary Bedroom',
            zone: 'private',
            x: 5.4,
            y: 0,
            width: 3.8,
            depth: 4.2,
            floorMaterial: 'parquet',
            doors: [{ wall: 'west', offset: 3.0, width: 0.86, kind: 'door' }],
            windows: [{ wall: 'north', offset: 0.9, width: 1.8, height: 1.35, sillHeight: 0.9 }],
            furniture: ['bed-queen', 'nightstand', 'wardrobe', 'dresser'],
          },
          {
            id: 'bath',
            name: 'Bathroom',
            zone: 'service',
            x: 5.4,
            y: 4.2,
            width: 3.8,
            depth: 3.2,
            floorMaterial: 'limestone',
            doors: [{ wall: 'west', offset: 0.4, width: 0.8, kind: 'door' }],
            windows: [{ wall: 'east', offset: 1.1, width: 0.9, height: 0.8, sillHeight: 1.4 }],
            furniture: ['bath-vanity', 'toilet', 'shower-stall', 'washer-dryer'],
          },
          {
            id: 'terrace',
            name: 'South Terrace',
            zone: 'exterior',
            x: 0,
            y: 7.4,
            width: 9.2,
            depth: 2.2,
            floorMaterial: 'decking',
            fflOffset: -0.05,
            furniture: ['entry-bench', 'planter-large'],
          },
        ],
      },
      null,
      2,
    );
  }

  return JSON.stringify(
    {
      name: 'Courtyard 1BR Loft',
      units: 'ft',
      ceilingHeight: 9,
      roomBoxes: [
        {
          id: 'living',
          name: 'Living Room',
          zone: 'public',
          x: 0,
          y: 0,
          width: 18,
          depth: 14,
          floorMaterial: 'oak',
          doors: [{ wall: 'west', offset: 10, width: 3.1, kind: 'door' }],
          windows: [{ wall: 'north', offset: 3.5, width: 9, height: 5, sillHeight: 2.6 }],
          furniture: ['rug-rect', 'sofa-3seat', 'coffee-table', 'armchair', 'media-console'],
        },
        {
          id: 'kitchen',
          name: 'Kitchen & Dining',
          zone: 'public',
          x: 0,
          y: 14,
          width: 18,
          depth: 10,
          floorMaterial: 'terrazzo',
          doors: [
            { wall: 'north', offset: 5, width: 8, kind: 'archway' },
            { wall: 'south', offset: 6, width: 7, kind: 'sliding-door' },
          ],
          furniture: ['fridge', 'sink-unit', 'range-stove', 'counter-base', 'dining-table-4'],
        },
        {
          id: 'primary_bed',
          name: 'Primary Bedroom',
          zone: 'private',
          x: 18,
          y: 0,
          width: 12,
          depth: 14,
          floorMaterial: 'parquet',
          doors: [{ wall: 'west', offset: 10, width: 2.8, kind: 'door' }],
          windows: [{ wall: 'north', offset: 3, width: 6, height: 4.5, sillHeight: 3 }],
          furniture: ['bed-queen', 'nightstand', 'wardrobe', 'dresser'],
        },
        {
          id: 'bath',
          name: 'Bathroom',
          zone: 'service',
          x: 18,
          y: 14,
          width: 12,
          depth: 10,
          floorMaterial: 'limestone',
          doors: [{ wall: 'west', offset: 1.5, width: 2.6, kind: 'door' }],
          windows: [{ wall: 'east', offset: 3.5, width: 3, height: 2.6, sillHeight: 4.5 }],
          furniture: ['bath-vanity', 'toilet', 'shower-stall', 'washer-dryer'],
        },
        {
          id: 'terrace',
          name: 'South Terrace',
          zone: 'exterior',
          x: 0,
          y: 24,
          width: 30,
          depth: 7,
          floorMaterial: 'decking',
          fflOffset: -0.17,
          furniture: ['entry-bench', 'planter-large'],
        },
      ],
    },
    null,
    2,
  );
}

/**
 * Generates a self-contained, copy-ready prompt for any vision or coding agent
 * targeting Plinth's forgiving `roomBoxes` shorthand dialect (with automatic
 * site topography context & multi-level examples when applicable).
 */
export function buildAgentPrompt(opts: BuildAgentPromptOptions): string {
  const unitTag = opts.units === 'imperial' ? 'ft' : 'm';
  const unitName = opts.units === 'imperial' ? 'feet' : 'meters';

  const introByMode: Record<BuildAgentPromptOptions['mode'], string> = {
    photos:
      'Analyze the attached architectural photos, sketches, or reference floorplan drawings and convert them into a single accurate Plinth `roomBoxes` JSON blueprint.',
    text:
      'Design a buildable, well-proportioned architectural floorplan from the brief below and output a single Plinth `roomBoxes` JSON blueprint.',
    iterate:
      'Modify the existing Plinth floorplan below according to the requested changes and return the complete updated Plinth `roomBoxes` JSON blueprint.',
  };

  const parts: string[] = [
    '# Plinth Floorplan Studio — Agent Blueprint Instructions',
    '',
    introByMode[opts.mode],
    '',
    '## Output Format Requirements',
    `- Return ONLY valid JSON (optionally inside a single \`\`\`json ... \`\`\` code fence). No extra commentary inside the JSON.`,
    `- Explicitly declare \`"units": "${unitTag}"\` (all x, y, width, depth, ceilingHeight, door/window offset/width/height/sillHeight values in ${unitName}).`,
    '- Coordinate system: origin `(0, 0)` at top-left (northwest), `+x` goes **east** (right), `+y` goes **south** (down).',
    '- Use the forgiving `roomBoxes` shorthand — Plinth automatically compiles shared interior walls, exterior perimeter walls, wall splits, and furniture packing.',
    '',
    '## Architectural & IRC Sanity Rules',
    '1. **Contiguous, non-overlapping boxes**: Adjacent rooms MUST share exact edge coordinates (e.g., if Room A has `x: 0, width: 12`, Room B to its east starts at `x: 12`). Do not overlap room footprints.',
    '2. **Circulation & doors**: Connect every interior room to the rest of the plan with at least one `door` or `archway` on its shared wall (`wall: "north" | "south" | "east" | "west"`). For exterior exits use `door` or `sliding-door`. Avoid duplicating the same door on both adjacent rooms unless offsets match.',
    '3. **Sleeping room egress & daylight (IRC R303/R310)**: Every bedroom / primary / guest suite MUST have at least one exterior `window` with total glazing area >= 8% of the room floor area.',
    '4. **Habitable minimums (IRC R304)**: Keep habitable rooms >= 70 sq ft (6.5 m²) with shortest span >= 7 ft (2.13 m).',
    '5. **Wet-wall consolidation**: Group kitchens, bathrooms, and laundry rooms adjacently when possible to minimize plumbing runs.',
    '6. **Furniture**: Include realistic furniture per room using catalog IDs (you may pass plain strings to auto-pack neatly inside the room, or objects with `{ catalogId, x?, y?, rotationDeg? }`).',
    '',
    '## Allowed Enums',
    `- **zones** (5): ${ROOM_ZONES.map((z) => `\`${z}\``).join(', ')}`,
    `- **floorMaterial** (9): ${FLOOR_MATERIAL_IDS.map((m) => `\`${m}\``).join(', ')}`,
    `- **opening kind**: \`door\`, \`window\`, \`sliding-door\`, \`archway\``,
    `- **opening wall**: \`north\` (top, y), \`south\` (bottom, y+depth), \`west\` (left, x), \`east\` (right, x+width)`,
    `- **furniture catalogId** (${FURNITURE_CATALOG_IDS.length} exact IDs):`,
    `  ${FURNITURE_CATALOG_IDS.map((id) => `\`${id}\``).join(', ')}`,
  ];

  const site = opts.currentPlan?.site;
  if (opts.currentPlan && site) {
    parts.push(...buildSiteContextSection(opts.currentPlan, site, opts.units));
  }

  parts.push(
    '',
    '## Valid Example (`roomBoxes`)',
    '```json',
    getExampleJson(opts.units),
    '```',
  );

  const includeMultiLevel =
    (site && site.stats.reliefM >= 2.0) ||
    Boolean(opts.currentPlan?.levels && opts.currentPlan.levels.length > 1);
  if (includeMultiLevel) {
    parts.push(
      '',
      '## Multi-Level Example (`levels[]` + `stairs[]` + `voids[]`)',
      'For sloped lots (walk-out lower level) or multi-story programs, provide `levels[]` ordered by `index` (`-1` = lower/B1, `0` = main/L1, `1` = upper/L2). Keep stair risers `<= 7.75" (0.197 m)`, treads `>= 10" (0.254 m)`, and clear width `>= 36" (0.914 m)` (IRC R311).',
      '```json',
      getMultiLevelExampleJson(opts.units),
      '```',
    );
  }

  if (opts.mode === 'iterate' && opts.currentPlan) {
    parts.push(
      '',
      '## Current Plan to Modify',
      '```json',
      summarizePlanAsRoomBoxes(opts.currentPlan, opts.units),
      '```',
    );
  }

  if (opts.userNotes && opts.userNotes.trim().length > 0) {
    parts.push('', '## Project Brief / Requested Changes', opts.userNotes.trim());
  }

  return parts.join('\n');
}
