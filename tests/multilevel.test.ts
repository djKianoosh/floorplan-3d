import { describe, expect, it } from 'vitest';
import { buildAgentPrompt } from '../src/engine/agentPrompt';
import { auditFloorplan, computeTakeoff } from '../src/engine/audit';
import { parseAndHealPlanInput } from '../src/engine/importHeal';
import { generatePlaygroundSite } from '../src/engine/terrain';
import {
  PlinthPlanSchema,
  getPlanLevels,
  syncActiveLevelFields,
  type FloorLevel,
  type PlinthPlan,
} from '../src/schema/plan';
import { STARTER_PLANS } from '../src/templates/presets';

function makeRectLevel(opts: {
  id: string;
  name: string;
  index: number;
  elevationM: number;
  widthM?: number;
  depthM?: number;
  roomName?: string;
  zone?: 'public' | 'private' | 'service' | 'circulation' | 'exterior';
  floorMaterial?: 'oak' | 'concrete' | 'limestone' | 'parquet';
  stairs?: FloorLevel['stairs'];
  voids?: FloorLevel['voids'];
}): FloorLevel {
  const w = opts.widthM ?? 8;
  const d = opts.depthM ?? 6;
  return {
    id: opts.id,
    name: opts.name,
    index: opts.index,
    elevationM: opts.elevationM,
    storyHeightM: 3.0,
    slabThicknessM: 0.24,
    walls: [
      { id: `${opts.id}_wn`, start: [0, 0], end: [w, 0], thicknessM: 0.2, structural: true, exterior: true },
      { id: `${opts.id}_we`, start: [w, 0], end: [w, d], thicknessM: 0.2, structural: true, exterior: true },
      { id: `${opts.id}_ws`, start: [w, d], end: [0, d], thicknessM: 0.2, structural: true, exterior: true },
      { id: `${opts.id}_ww`, start: [0, d], end: [0, 0], thicknessM: 0.2, structural: true, exterior: true },
    ],
    openings: [
      {
        id: `${opts.id}_win`,
        wallId: `${opts.id}_ws`,
        kind: 'window',
        offsetM: 1.5,
        widthM: 3.0,
        heightM: 1.6,
        sillHeightM: 0.75,
        swing: 'none',
        openRatio: 0,
      },
    ],
    rooms: [
      {
        id: `${opts.id}_r1`,
        name: opts.roomName ?? 'Living Room',
        zone: opts.zone ?? 'public',
        polygon: [[0, 0], [w, 0], [w, d], [0, d]],
        floorMaterial: opts.floorMaterial ?? 'oak',
        fflOffsetM: 0,
      },
    ],
    furniture: [],
    stairs: opts.stairs ?? [],
    voids: opts.voids ?? [],
  };
}

function makeTwoStoryPlan(opts?: {
  stairs?: FloorLevel['stairs'];
  voids?: FloorLevel['voids'];
}): PlinthPlan {
  const lower = makeRectLevel({
    id: 'lvl_b1',
    name: 'Lower Walk-Out',
    index: -1,
    elevationM: -3.0,
    roomName: 'Lower Lounge',
    floorMaterial: 'concrete',
    stairs: opts?.stairs,
  });
  const main = makeRectLevel({
    id: 'lvl_1',
    name: 'Main Level',
    index: 0,
    elevationM: 0,
    roomName: 'Great Room',
    floorMaterial: 'oak',
    voids: opts?.voids,
  });
  return syncActiveLevelFields(
    {
      schemaVersion: 2,
      meta: {
        id: 'test-two-story',
        name: 'Two-Story Test',
        units: 'metric',
        ceilingHeightM: 2.76,
        gridModuleM: 0.4,
        updatedAt: '2026-12-30T00:00:00.000Z',
      },
      walls: [],
      openings: [],
      rooms: [],
      furniture: [],
      stairs: [],
      voids: [],
      measurements: [],
      levels: [lower, main],
      activeLevelId: 'lvl_1',
    },
    'lvl_1',
  );
}

describe('multi-level schema, importHeal, auditFloorplan & computeTakeoff', () => {
  it('synthesizes a single Level 1 via getPlanLevels on legacy v1 plans', () => {
    const legacy = STARTER_PLANS[0]!;
    expect(legacy.levels).toBeUndefined();
    const levels = getPlanLevels(legacy);
    expect(levels.length).toBe(1);
    expect(levels[0]!.index).toBe(0);
    expect(levels[0]!.elevationM).toBe(0);
    expect(levels[0]!.rooms.length).toBe(legacy.rooms.length);
    expect(levels[0]!.walls.length).toBe(legacy.walls.length);
    expect(levels[0]!.stairs).toEqual([]);
    expect(levels[0]!.voids).toEqual([]);
  });

  it('compiles multi-level roomBoxes shorthand in feet with stairs, voids, and optional site', () => {
    const site = generatePlaygroundSite('gentle-hillside');
    const input = {
      name: 'Hillside 2-Story',
      units: 'ft',
      ceilingHeight: 9,
      site,
      levels: [
        {
          id: 'b1',
          name: 'Walk-Out Lower',
          index: -1,
          elevation: -10,
          storyHeight: 10,
          roomBoxes: [
            {
              id: 'guest',
              name: 'Guest Bedroom',
              zone: 'private',
              x: 0,
              y: 0,
              width: 16,
              depth: 14,
              floorMaterial: 'oak',
              windows: [{ wall: 'south', offset: 3, width: 6, height: 5, sillHeight: 2.5 }],
              furniture: ['queen bed', 'nightstand'],
            },
            {
              id: 'lounge',
              name: 'Lower Lounge',
              zone: 'public',
              x: 16,
              y: 0,
              width: 16,
              depth: 14,
              floorMaterial: 'concrete',
              doors: [{ wall: 'south', offset: 4, width: 7, kind: 'sliding-door' }],
            },
          ],
          stairs: [
            {
              id: 'st_main',
              x: 14.5,
              y: 1.5,
              width: 3.5,
              runLength: 13.5,
              rise: 10,
              shape: 'straight',
              riserCount: 16,
              connectsToLevelId: 'l1',
            },
          ],
        },
        {
          id: 'l1',
          name: 'Main Floor',
          index: 0,
          elevation: 0,
          storyHeight: 10,
          roomBoxes: [
            {
              id: 'great',
              name: 'Great Room',
              zone: 'public',
              x: 0,
              y: 0,
              width: 32,
              depth: 16,
              floorMaterial: 'oak',
              windows: [{ wall: 'south', offset: 8, width: 12, height: 6, sillHeight: 2 }],
            },
          ],
          voids: [
            {
              id: 'void_stair',
              name: 'Stairwell',
              polygon: [[14, 1], [18, 1], [18, 14.5], [14, 14.5]],
            },
          ],
        },
      ],
    };

    const res = parseAndHealPlanInput(input);
    expect(res.ok).toBe(true);
    expect(res.report.dialect).toBe('room-boxes');
    expect(res.report.stats.levels).toBe(2);
    expect(res.report.stats.stairs).toBe(1);
    expect(res.plan).toBeDefined();
    expect(PlinthPlanSchema.safeParse(res.plan).success).toBe(true);
    expect(res.plan!.schemaVersion).toBe(2);
    expect(res.plan!.levels?.length).toBe(2);
    expect(res.plan!.levels![0]!.elevationM).toBeCloseTo(-10 * 0.3048, 2);
    expect(res.plan!.levels![0]!.stairs.length).toBe(1);
    expect(res.plan!.levels![0]!.stairs[0]!.widthM).toBeCloseTo(3.5 * 0.3048, 2);
    expect(res.plan!.levels![1]!.voids.length).toBe(1);
    expect(res.plan!.site).toBeDefined();
    // Active level defaults to index 0 (Main Floor)
    expect(res.plan!.activeLevelId).toBe('l1');
    expect(res.plan!.rooms[0]!.name).toBe('Great Room');
  });

  it('heals native v2 multi-level plans independently and preserves wall baseElevationM', () => {
    const plan = makeTwoStoryPlan({
      stairs: [
        {
          id: 'st_ok',
          x: 2,
          y: 1,
          widthM: 1.05,
          runLengthM: 4.1,
          riseM: 3.0,
          rotationDeg: 0,
          shape: 'straight',
          riserCount: 16,
          connectsToLevelId: 'lvl_1',
        },
      ],
    });
    plan.levels![0]!.walls[0]!.baseElevationM = -0.6;

    const res = parseAndHealPlanInput(JSON.stringify(plan));
    expect(res.ok).toBe(true);
    expect(res.plan!.schemaVersion).toBe(2);
    expect(res.plan!.levels?.length).toBe(2);
    expect(res.plan!.levels![0]!.walls[0]!.baseElevationM).toBeCloseTo(-0.6, 3);
    expect(res.plan!.levels![0]!.stairs.length).toBe(1);
  });

  it('validates IRC R311 stairs (pass vs too-steep riser error) and flags missing multi-level stairs', () => {
    // 1. Passing stair: rise 3.0 / 16 = 0.1875m (<= 0.197m), tread 4.2 / 15 = 0.28m (>= 0.254m), width 1.05m (>= 0.914m)
    const good = makeTwoStoryPlan({
      stairs: [
        {
          id: 'st_good',
          x: 2,
          y: 1,
          widthM: 1.05,
          runLengthM: 4.2,
          riseM: 3.0,
          rotationDeg: 0,
          shape: 'straight',
          riserCount: 16,
        },
      ],
    });
    const goodFindings = auditFloorplan(good, 'metric');
    const stairPass = goodFindings.filter((f) => f.category === 'stairs');
    expect(stairPass.some((f) => f.severity === 'error')).toBe(false);
    expect(stairPass.some((f) => f.severity === 'pass')).toBe(true);
    expect(goodFindings.every((f) => f.levelId !== undefined)).toBe(true);

    // 2. Too-steep stair riser: rise 3.0 / 10 = 0.30m (> 0.197m) & narrow width 0.80m (< 0.914m)
    const steep = makeTwoStoryPlan({
      stairs: [
        {
          id: 'st_steep',
          x: 2,
          y: 1,
          widthM: 0.8,
          runLengthM: 2.0,
          riseM: 3.0,
          rotationDeg: 0,
          shape: 'straight',
          riserCount: 10,
        },
      ],
    });
    const steepFindings = auditFloorplan(steep, 'metric');
    expect(steepFindings.some((f) => f.category === 'stairs' && f.severity === 'error' && /riser/i.test(f.title))).toBe(true);
    expect(steepFindings.some((f) => f.category === 'stairs' && f.severity === 'error' && /narrow|width/i.test(f.title))).toBe(true);
    expect(steepFindings.some((f) => f.category === 'stairs' && f.severity === 'warning' && /tread/i.test(f.title))).toBe(true);

    // 3. Multi-story plan with zero stairs → warning
    const noStair = makeTwoStoryPlan({ stairs: [] });
    const noStairFindings = auditFloorplan(noStair, 'metric');
    expect(
      noStairFindings.some(
        (f) => f.category === 'stairs' && f.severity === 'warning' && /No vertical circulation stair/i.test(f.title),
      ),
    ).toBe(true);
  });

  it('reports setback violation errors in auditFloorplan when building overflows site envelope', () => {
    const site = generatePlaygroundSite('flat-lot', { widthM: 18, depthM: 18 });
    // Envelope inside 18x18 with 6m front / 4.5m rear / 3m sides is tiny (~12m x 7.5m)
    const oversized = makeRectLevel({
      id: 'lvl_1',
      name: 'Main Level',
      index: 0,
      elevationM: 0,
      widthM: 16,
      depthM: 14,
      roomName: 'Oversized Loft',
    });
    const plan: PlinthPlan = {
      schemaVersion: 2,
      meta: {
        id: 'test-setback',
        name: 'Setback Violation Test',
        units: 'metric',
        ceilingHeightM: 2.8,
        gridModuleM: 0.4,
        updatedAt: '2026-12-30T00:00:00.000Z',
      },
      walls: oversized.walls,
      openings: oversized.openings,
      rooms: oversized.rooms,
      furniture: [],
      stairs: [],
      voids: [],
      measurements: [],
      activeLevelId: 'lvl_1',
      site,
    };
    const findings = auditFloorplan(plan, 'metric');
    const setbackErr = findings.find(
      (f) => f.category === 'site' && f.severity === 'error' && /setback|envelope/i.test(f.title),
    );
    expect(setbackErr).toBeDefined();
    expect(setbackErr!.focusPoint).toBeDefined();
    expect(setbackErr!.targetRef?.kind).toBe('wall');
    expect(setbackErr!.levelId).toBe('lvl_1');
  });

  it('aggregates computeTakeoff across all levels with levelId and levelLabel', () => {
    const twoStory = makeTwoStoryPlan();
    const takeoff = computeTakeoff(twoStory);
    expect(takeoff.rows.length).toBe(2);
    // Each level is 8m x 6m = 48 m² => 96 m² net across 2 levels
    expect(takeoff.netAreaSqm).toBeCloseTo(96.0, 2);
    const b1Row = takeoff.rows.find((r) => r.levelId === 'lvl_b1');
    const l1Row = takeoff.rows.find((r) => r.levelId === 'lvl_1');
    expect(b1Row?.levelLabel).toBe('B1');
    expect(l1Row?.levelLabel).toBe('L1');
    expect(takeoff.exteriorWallLengthM).toBeCloseTo(2 * (2 * 8 + 2 * 6), 2);
    expect(takeoff.totalLow).toBeCloseTo(takeoff.totalMid * 0.85, 4);
    expect(takeoff.totalHigh).toBeCloseTo(takeoff.totalMid * 1.25, 4);
  });

  it('appends Site & Topography Context and multi-level example in buildAgentPrompt when site relief >= 2m', () => {
    const site = generatePlaygroundSite('coastal-bluff', { slopePct: 22 });
    const plan = makeTwoStoryPlan();
    plan.site = site;

    const prompt = buildAgentPrompt({
      mode: 'iterate',
      units: 'metric',
      currentPlan: plan,
      userNotes: 'Orient living glazing downhill toward the ocean view.',
    });
    expect(prompt).toContain('## Site & Topography Context');
    expect(prompt).toContain(site.name);
    expect(prompt).toContain('downhill bearing');
    expect(prompt).toContain('## Multi-Level Example');
    expect(prompt).toContain('+y` goes **south** (down)');
  });
});
