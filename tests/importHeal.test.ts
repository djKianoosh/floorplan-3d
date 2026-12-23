import { describe, expect, it } from 'vitest';
import {
  parseAndHealPlanInput,
  resolveFloorMaterial,
  resolveFurnitureCatalogId,
} from '../src/engine/importHeal';
import { PlinthPlanSchema } from '../src/schema/plan';
import { STARTER_PLANS } from '../src/templates/presets';

describe('importHeal — multi-dialect parser & self-healer', () => {
  it('accepts and heals a native plinth.plan.v1 JSON payload', () => {
    const native = structuredClone(STARTER_PLANS[0]!);
    // Inject a dangling opening, an out-of-bounds opening, a zero-length wall, and a near-miss endpoint
    native.walls.push(
      { id: 'w_zero', start: [2, 2], end: [2.01, 2.01], thicknessM: 0.12, structural: false, exterior: false },
      { id: 'w_near', start: [10.05, 0.02], end: [10.05, 2], thicknessM: 0.12, structural: false, exterior: false },
    );
    native.openings.push(
      {
        id: 'op_dangling',
        wallId: 'missing_wall',
        kind: 'door',
        offsetM: 0.2,
        widthM: 0.9,
        heightM: 2.1,
        sillHeightM: 0,
        swing: 'right-in',
        openRatio: 0,
      },
      {
        id: 'op_overflow',
        wallId: 'cs_wn2', // length 3.8m
        kind: 'window',
        offsetM: 3.4,
        widthM: 1.5,
        heightM: 1.2,
        sillHeightM: 0.9,
        swing: 'none',
        openRatio: 0,
      },
    );

    const res = parseAndHealPlanInput(JSON.stringify(native));
    expect(res.ok).toBe(true);
    expect(res.report.dialect).toBe('plinth.plan.v1');
    expect(res.plan).toBeDefined();
    expect(PlinthPlanSchema.safeParse(res.plan).success).toBe(true);

    // Zero-length wall dropped
    expect(res.plan!.walls.some((w) => w.id === 'w_zero')).toBe(false);
    // Dangling opening dropped
    expect(res.plan!.openings.some((o) => o.id === 'op_dangling')).toBe(false);
    // Overflow opening clamped inside host wall length (3.8m)
    const clamped = res.plan!.openings.find((o) => o.id === 'op_overflow');
    expect(clamped).toBeDefined();
    expect(clamped!.offsetM + clamped!.widthM).toBeLessThanOrEqual(3.8 + 1e-3);
    // Near endpoint snapped to [10, 0]
    const nearWall = res.plan!.walls.find((w) => w.id === 'w_near');
    expect(nearWall?.start).toEqual([10, 0]);
  });

  it('compiles room-boxes shorthand in feet with shared-wall deduplication and fuzzy aliasing', () => {
    const input = {
      name: 'Compact ADU',
      units: 'ft',
      ceilingHeight: 9,
      roomBoxes: [
        {
          id: 'living',
          name: 'Living Room',
          x: 0,
          y: 0,
          width: 16,
          depth: 12,
          floorMaterial: 'hardwood',
          doors: [{ wall: 'west', offset: 4, width: 3, kind: 'door' }],
          windows: [{ wall: 'north', offset: 3, width: 6, height: 4.5, sillHeight: 2.5 }],
          furniture: ['rug', 'couch', 'tv stand', 'coffee table'],
        },
        {
          id: 'bed',
          name: 'Primary Bedroom',
          x: 16,
          y: 0,
          width: 12,
          depth: 12,
          floorMaterial: 'marble',
          doors: [{ wall: 'west', offset: 8, width: 2.8, kind: 'door' }],
          windows: [{ wall: 'north', offset: 3, width: 5, height: 4.5, sillHeight: 3 }],
          furniture: ['king_bed', 'nightstand', 'wardrobe'],
        },
        {
          id: 'bath',
          name: 'Bath & Laundry',
          x: 28,
          y: 0,
          width: 8,
          depth: 12,
          floorMaterial: 'stone',
          doors: [{ wall: 'west', offset: 2, width: 2.6, kind: 'door' }],
          windows: [{ wall: 'east', offset: 4, width: 3, height: 2.5, sillHeight: 4.5 }],
          furniture: ['wc', 'shower', 'washer'],
        },
        {
          id: 'deck',
          name: 'South Deck',
          zone: 'exterior',
          x: 0,
          y: 12,
          width: 36,
          depth: 8,
          floorMaterial: 'wood deck',
          fflOffset: -0.2,
          furniture: ['planter', 'bench'],
        },
      ],
    };

    const res = parseAndHealPlanInput(input);
    expect(res.ok).toBe(true);
    expect(res.report.dialect).toBe('room-boxes');
    const plan = res.plan!;
    expect(PlinthPlanSchema.safeParse(plan).success).toBe(true);

    // 3 interior rooms in a row = 3 north + 3 south + 2 end walls + 2 shared interior walls = 10 walls (NOT 12)
    expect(plan.walls.length).toBe(10);
    expect(plan.walls.filter((w) => !w.exterior).length).toBe(2);
    expect(plan.walls.filter((w) => w.exterior).length).toBe(8);

    // Units converted from feet to meters (16 ft = 4.877 m)
    const living = plan.rooms.find((r) => r.id === 'living')!;
    expect(living.polygon[1]![0]).toBeCloseTo(16 * 0.3048, 2);
    expect(living.floorMaterial).toBe('oak');
    expect(plan.rooms.find((r) => r.id === 'bed')!.floorMaterial).toBe('limestone');
    expect(plan.rooms.find((r) => r.id === 'deck')!.floorMaterial).toBe('decking');

    // Fuzzy furniture mapped cleanly
    const ids = new Set(plan.furniture.map((f) => f.catalogId));
    expect(ids.has('rug-rect')).toBe(true);
    expect(ids.has('sofa-3seat')).toBe(true);
    expect(ids.has('media-console')).toBe(true);
    expect(ids.has('bed-king')).toBe(true);
    expect(ids.has('toilet')).toBe(true);
    expect(ids.has('shower-stall')).toBe(true);
    expect(ids.has('washer-dryer')).toBe(true);

    // Openings attached cleanly
    expect(plan.openings.length).toBe(6);
  });

  it('compiles room-boxes shorthand in metric units', () => {
    const res = parseAndHealPlanInput({
      name: 'Metric Studio',
      units: 'm',
      ceilingHeight: 2.8,
      roomBoxes: [
        {
          id: 'studio',
          name: 'Studio',
          x: 0,
          y: 0,
          width: 6,
          depth: 5,
          floorMaterial: 'terrazzo',
          windows: [{ wall: 'north', offset: 1, width: 2.5, height: 1.5 }],
          furniture: ['sofa', 'queen bed', 'battery'],
        },
      ],
    });
    expect(res.ok).toBe(true);
    expect(res.plan!.meta.units).toBe('metric');
    const studio = res.plan!.rooms[0]!;
    expect(studio.polygon[1]![0]).toBeCloseTo(6, 3);
    expect(res.plan!.furniture.some((f) => f.catalogId === 'battery-wall')).toBe(true);
  });

  it('compiles cad-spec-v1 dialect and attaches doors & windows', () => {
    const cad = {
      schema_version: 1,
      project_name: 'Island Cottage',
      story_height_ft: 10,
      rooms: [
        {
          id: 'great',
          name: 'Great Room',
          zone: 'public',
          x: 0,
          y: 0,
          w: 20,
          h: 16,
          furniture: ['sofa', 'table'],
          windows: [{ width_ft: 6, height_ft: 5, sill_height_in: 30 }],
        },
        {
          id: 'master',
          name: 'Master Suite',
          zone: 'private',
          x: 20,
          y: 0,
          w: 14,
          h: 16,
          furniture: ['king bed'],
          windows: [{ clear_width_in: 60, clear_height_in: 54, sill_height_in: 36 }],
        },
      ],
      doors: [{ x: 20, y: 12, width_ft: 3, orientation: 'vertical' }],
    };

    const res = parseAndHealPlanInput(cad);
    expect(res.ok).toBe(true);
    expect(res.report.dialect).toBe('cad-spec-v1');
    expect(res.plan!.meta.name).toBe('Island Cottage');
    expect(res.plan!.meta.ceilingHeightM).toBeCloseTo(10 * 0.3048, 2);
    expect(res.plan!.walls.length).toBe(7); // 2 north + 2 south + 2 outer vertical + 1 shared vertical
    expect(res.plan!.openings.some((o) => o.kind === 'door')).toBe(true);
    expect(res.plan!.openings.filter((o) => o.kind === 'window').length).toBe(2);
  });

  it('extracts JSON from markdown fences and surrounding conversational prose', () => {
    const fenced = `Here is your generated layout!\n\n\`\`\`json\n{\n  "name": "Fenced Plan",\n  "units": "m",\n  "roomBoxes": [{ "name": "Room <script>", "x": 0, "y": 0, "width": 5, "depth": 4 }]\n}\n\`\`\`\n\nHope that helps!`;
    const res1 = parseAndHealPlanInput(fenced);
    expect(res1.ok).toBe(true);
    expect(res1.plan!.meta.name).toBe('Fenced Plan');
    // HTML angle brackets stripped from label
    expect(res1.plan!.rooms[0]!.name).not.toContain('<');
    expect(res1.plan!.rooms[0]!.name).not.toContain('>');

    const prose = `Sure, the JSON is {"name":"Prose Plan","units":"m","roomBoxes":[{"name":"Main","x":0,"y":0,"width":4,"depth":4}]} and you can import it directly.`;
    const res2 = parseAndHealPlanInput(prose);
    expect(res2.ok).toBe(true);
    expect(res2.plan!.meta.name).toBe('Prose Plan');
  });

  it('strips __proto__, constructor, and prototype pollution keys cleanly', () => {
    const malicious = `{
      "__proto__": { "polluted": true },
      "constructor": { "prototype": { "evil": 1 } },
      "name": "Safe Plan",
      "units": "m",
      "roomBoxes": [
        {
          "name": "Studio",
          "x": 0,
          "y": 0,
          "width": 5,
          "depth": 5,
          "__proto__": { "bad": true }
        }
      ]
    }`;
    const res = parseAndHealPlanInput(malicious);
    expect(res.ok).toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(({} as Record<string, unknown>).evil).toBeUndefined();
    expect(res.report.fixesApplied.some((m) => m.includes('dangerous key'))).toBe(true);
  });

  it('rejects oversized inputs and unrecognized JSON dialects', () => {
    const huge = 'a'.repeat(2_000_001);
    const resHuge = parseAndHealPlanInput(huge);
    expect(resHuge.ok).toBe(false);
    expect(resHuge.report.errors[0]).toMatch(/maximum allowed size/i);

    const unknown = parseAndHealPlanInput(JSON.stringify({ hello: 'world' }));
    expect(unknown.ok).toBe(false);
    expect(unknown.report.dialect).toBe('unknown');

    const empty = parseAndHealPlanInput('   ');
    expect(empty.ok).toBe(false);
  });

  it('maps common material and furniture aliases accurately', () => {
    expect(resolveFloorMaterial('hardwood')).toBe('oak');
    expect(resolveFloorMaterial('wood deck')).toBe('decking');
    expect(resolveFloorMaterial('marble')).toBe('limestone');
    expect(resolveFloorMaterial('tile')).toBe('limestone');
    expect(resolveFurnitureCatalogId('couch')).toBe('sofa-3seat');
    expect(resolveFurnitureCatalogId('king_bed')).toBe('bed-king');
    expect(resolveFurnitureCatalogId('wc')).toBe('toilet');
    expect(resolveFurnitureCatalogId('tv stand')).toBe('media-console');
    expect(resolveFurnitureCatalogId('unknown_gadget_xyz')).toBeNull();
  });
});
