import { describe, expect, it } from 'vitest';
import { auditFloorplan, computeTakeoff } from '../src/engine/audit';
import { clonePlan, getPlanLevels, type PlinthPlan } from '../src/schema/plan';
import { STARTER_PLANS, createBlankPlan } from '../src/templates/presets';

function makeSimpleRectPlan(): PlinthPlan {
  return {
    schemaVersion: 1,
    meta: {
      id: 'test-rect',
      name: 'Test Rect',
      units: 'metric',
      ceilingHeightM: 2.8,
      gridModuleM: 0.4,
      updatedAt: '2026-12-22T00:00:00.000Z',
    },
    walls: [
      { id: 'w_n', start: [0, 0], end: [4.8, 0], thicknessM: 0.2, structural: true, exterior: true },
      { id: 'w_e', start: [4.8, 0], end: [4.8, 4.0], thicknessM: 0.2, structural: true, exterior: true },
      { id: 'w_s', start: [4.8, 4.0], end: [0, 4.0], thicknessM: 0.2, structural: true, exterior: true },
      { id: 'w_w', start: [0, 4.0], end: [0, 0], thicknessM: 0.2, structural: true, exterior: true },
    ],
    openings: [
      { id: 'win_1', wallId: 'w_n', kind: 'window', offsetM: 1.0, widthM: 1.8, heightM: 1.3, sillHeightM: 0.9, swing: 'none', openRatio: 0 },
    ],
    rooms: [
      {
        id: 'r_bed',
        name: 'Primary Bedroom',
        zone: 'private',
        polygon: [[0, 0], [4.8, 0], [4.8, 4.0], [0, 4.0]],
        floorMaterial: 'oak',
        fflOffsetM: 0,
      },
    ],
    furniture: [],
    stairs: [],
    voids: [],
    measurements: [],
  };
}

describe('auditFloorplan & computeTakeoff', () => {
  it('returns friendly pass finding on an empty blank plan', () => {
    const blank = createBlankPlan('Empty', 'metric');
    const findings = auditFloorplan(blank, 'metric');
    expect(findings.length).toBe(1);
    expect(findings[0]!.severity).toBe('pass');
  });

  it('detects watertight vs dangling exterior wall endpoints', () => {
    const closed = makeSimpleRectPlan();
    const okFindings = auditFloorplan(closed);
    expect(okFindings.some((f) => f.id === 'ext-watertight' && f.severity === 'pass')).toBe(true);

    const open = clonePlan(closed);
    open.walls = open.walls.filter((w) => w.id !== 'w_w');
    const errFindings = auditFloorplan(open);
    const dangling = errFindings.filter((f) => f.id.startsWith('ext-open-'));
    expect(dangling.length).toBe(2);
    expect(dangling[0]!.severity).toBe('error');
    expect(dangling[0]!.focusPoint).toBeDefined();
  });

  it('enforces IRC R304 minimum room area and shortest span', () => {
    const tiny = makeSimpleRectPlan();
    tiny.rooms[0]!.polygon = [[0, 0], [2.0, 0], [2.0, 2.5], [0, 2.5]]; // 5.0 m², span 2.0 m
    const findings = auditFloorplan(tiny);
    expect(findings.some((f) => f.id === 'irc-area-r_bed' && f.severity === 'error')).toBe(true);
    expect(findings.some((f) => f.id === 'irc-span-r_bed' && f.severity === 'warning')).toBe(true);
  });

  it('flags missing bedroom egress window, warns on <8% glazing, and passes >=8% glazing', () => {
    // Pass case: 1.8 * 1.3 = 2.34 m² / 19.2 m² = 12.2%
    const passPlan = makeSimpleRectPlan();
    expect(auditFloorplan(passPlan).some((f) => f.id === 'egress-ok-r_bed' && f.severity === 'pass')).toBe(true);

    // Warning case: tiny window 0.6 * 0.8 = 0.48 m² / 19.2 m² = 2.5%
    const lowGlazing = makeSimpleRectPlan();
    lowGlazing.openings[0]!.widthM = 0.6;
    lowGlazing.openings[0]!.heightM = 0.8;
    expect(auditFloorplan(lowGlazing).some((f) => f.id === 'glazing-r_bed' && f.severity === 'warning')).toBe(true);

    // Error case: no window at all
    const noWindow = makeSimpleRectPlan();
    noWindow.openings = [];
    expect(auditFloorplan(noWindow).some((f) => f.id === 'egress-r_bed' && f.severity === 'error')).toBe(true);
  });

  it('detects furniture collisions while exempting rugs and table/chair sets', () => {
    const plan = makeSimpleRectPlan();
    plan.furniture = [
      // Rug under sofa: must NOT warn
      { id: 'f_rug', catalogId: 'rug-rect', x: 2, y: 2, rotationDeg: 0, widthM: 3, depthM: 2, heightM: 0.02 },
      { id: 'f_sofa', catalogId: 'sofa-3seat', x: 2, y: 2, rotationDeg: 0, widthM: 2, depthM: 0.9, heightM: 0.85 },
      // Dining table + dining chair intentionally tucked under: must NOT warn
      { id: 'f_dt', catalogId: 'dining-table-4', x: 3.5, y: 3.2, rotationDeg: 0, widthM: 1.2, depthM: 0.8, heightM: 0.75 },
      { id: 'f_dc', catalogId: 'dining-chair', x: 3.5, y: 3.0, rotationDeg: 0, widthM: 0.45, depthM: 0.45, heightM: 0.84 },
      // Desk + office chair intentionally paired: must NOT warn
      { id: 'f_desk', catalogId: 'desk-rect', x: 1.0, y: 0.7, rotationDeg: 0, widthM: 1.2, depthM: 0.6, heightM: 0.74 },
      { id: 'f_oc', catalogId: 'office-chair', x: 1.0, y: 0.9, rotationDeg: 0, widthM: 0.55, depthM: 0.55, heightM: 1.0 },
    ];
    expect(auditFloorplan(plan).some((f) => f.id === 'furn-clear' && f.severity === 'pass')).toBe(true);

    // Add overlapping dresser directly on top of sofa: MUST warn
    plan.furniture.push({
      id: 'f_dresser',
      catalogId: 'dresser',
      x: 2.1,
      y: 2.0,
      rotationDeg: 0,
      widthM: 1.2,
      depthM: 0.5,
      heightM: 0.86,
    });
    const findings = auditFloorplan(plan);
    expect(findings.some((f) => f.id.startsWith('furn-overlap-') && f.severity === 'warning')).toBe(true);
  });

  it('verifies modular grid alignment on exterior walls', () => {
    const aligned = makeSimpleRectPlan(); // 4.8m and 4.0m are exact multiples of 0.4m
    expect(auditFloorplan(aligned).some((f) => f.id === 'modular-pass' && f.severity === 'pass')).toBe(true);

    // Resilient Coastal Villa is engineered to 16" (0.4064m) CMU modules
    const villa = STARTER_PLANS.find((p) => p.meta.id === 'tpl-coastal-villa')!;
    const villaFindings = auditFloorplan(villa);
    expect(villaFindings.some((f) => f.id === 'modular-pass' && f.severity === 'pass')).toBe(true);
  });

  it('computes accurate takeoff quantities and AACE Class 4 cost band on STARTER_PLANS', () => {
    for (const plan of STARTER_PLANS) {
      const takeoff = computeTakeoff(plan);
      const expectedRooms = getPlanLevels(plan).reduce((sum, lvl) => sum + lvl.rooms.length, 0);
      expect(takeoff.rows.length).toBe(expectedRooms);
      expect(takeoff.netAreaSqm).toBeGreaterThan(50);
      expect(takeoff.wallFootprintSqm).toBeGreaterThan(1);
      expect(takeoff.grossAreaSqm).toBeCloseTo(takeoff.netAreaSqm + takeoff.wallFootprintSqm, 6);
      expect(takeoff.efficiencyPct).toBeGreaterThan(80);
      expect(takeoff.efficiencyPct).toBeLessThan(100);
      expect(takeoff.exteriorWallLengthM).toBeGreaterThan(20);
      expect(takeoff.totalLow).toBeCloseTo(takeoff.totalMid * 0.85, 4);
      expect(takeoff.totalHigh).toBeCloseTo(takeoff.totalMid * 1.25, 4);
    }

    // Exact area spot-check on Courtyard Studio Loft (10m x 7.6m interior = 76.0 m²)
    const studio = STARTER_PLANS.find((p) => p.meta.id === 'tpl-courtyard-studio')!;
    const takeoff = computeTakeoff(studio);
    expect(takeoff.netAreaSqm).toBeCloseTo(76.0, 2);
  });
});
