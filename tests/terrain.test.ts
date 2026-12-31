import { describe, expect, it } from 'vitest';
import { parseDxfText } from '../src/engine/dxfParser';
import { polygonArea, polygonBounds } from '../src/engine/geometry';
import { generateProgressivePlanOnSite } from '../src/engine/progressiveGenerator';
import {
  analyzeCutFill,
  suggestOptimalPlacement,
  transformPlanToSite,
  transformSiteToPlan,
} from '../src/engine/sitePlacement';
import {
  buildSiteFromCadEntities,
  computeBuildableEnvelope,
  extractContoursFromGrid,
  generatePlaygroundSite,
  sampleTerrainHeight,
} from '../src/engine/terrain';
import { auditFloorplan } from '../src/engine/audit';
import {
  PlinthPlanSchema,
  SITE_PRESET_IDS,
  SiteTopographySchema,
  getPlanLevels,
  type PlinthPlan,
} from '../src/schema/plan';
import {
  computeBuildingExcavation,
  sampleExcavatedTerrainHeight,
} from '../src/scene3d/terrain3d';
import { STARTER_PLANS } from '../src/templates/presets';

/**
 * Builds a synthetic ASCII DXF string containing:
 * - State Plane XY offset (500000, 2000000)
 * - 3DFACE terrain mesh sloping upward toward North (+cadY) so North maps to -Y in Plinth
 * - One stray outlier 3DFACE at Z = -300m (must be filtered out!)
 * - LWPOLYLINE contours + parcel boundary + CALLE road layer
 */
function buildSyntheticDxf(): string {
  const ox = 500_000;
  const oy = 2_000_000;
  const baseZ = 100;

  const face = (
    x0: number, y0: number, z0: number,
    x1: number, y1: number, z1: number,
    x2: number, y2: number, z2: number,
    x3: number, y3: number, z3: number,
    layer = 'TOPO_MESH',
  ) =>
    [
      '0', '3DFACE',
      '8', layer,
      '10', String(x0), '20', String(y0), '30', String(z0),
      '11', String(x1), '21', String(y1), '31', String(z1),
      '12', String(x2), '22', String(y2), '32', String(z2),
      '13', String(x3), '23', String(y3), '33', String(z3),
    ].join('\n');

  const lwpoly = (
    layer: string,
    pts: Array<[number, number]>,
    closed: boolean,
    elevation = 0,
  ) => {
    const lines = [
      '0', 'LWPOLYLINE',
      '8', layer,
      '90', String(pts.length),
      '70', closed ? '1' : '0',
      '38', String(elevation),
    ];
    for (const [x, y] of pts) {
      lines.push('10', String(x), '20', String(y));
    }
    return lines.join('\n');
  };

  // 40m x 30m terrain rising from Z=100 (south, y=0) to Z=106 (north, y=30)
  const entities = [
    face(
      ox, oy, baseZ,
      ox + 20, oy, baseZ,
      ox + 20, oy + 30, baseZ + 6,
      ox, oy + 30, baseZ + 6,
    ),
    face(
      ox + 20, oy, baseZ,
      ox + 40, oy, baseZ,
      ox + 40, oy + 30, baseZ + 6,
      ox + 20, oy + 30, baseZ + 6,
    ),
    // Stray Z outlier at -300m (must be rejected by outlier filter!)
    face(
      ox + 10, oy + 10, -300,
      ox + 15, oy + 10, -300,
      ox + 15, oy + 15, -300,
      ox + 10, oy + 15, -300,
    ),
    // Contour lines at 102m and 104m
    lwpoly('CURVAS_NIVEL', [[ox, oy + 10], [ox + 40, oy + 10]], false, baseZ + 2),
    lwpoly('CURVAS_NIVEL', [[ox, oy + 20], [ox + 40, oy + 20]], false, baseZ + 4),
    // Parcel boundary
    lwpoly(
      'LINDEROS',
      [[ox, oy], [ox + 40, oy], [ox + 40, oy + 30], [ox, oy + 30]],
      true,
    ),
    // Road polyline on Spanish layer name CALLE
    lwpoly('CALLE', [[ox - 4, oy - 3], [ox + 44, oy - 3]], false),
  ];

  return [
    '0', 'SECTION',
    '2', 'HEADER',
    '9', '$INSUNITS',
    '70', '6', // meters
    '0', 'ENDSEC',
    '0', 'SECTION',
    '2', 'ENTITIES',
    ...entities,
    '0', 'ENDSEC',
    '0', 'EOF',
  ].join('\n');
}

function makeTestHouse(w = 10, d = 8): PlinthPlan {
  return {
    schemaVersion: 2,
    meta: {
      id: 'house-test',
      name: 'Placement Test House',
      units: 'metric',
      ceilingHeightM: 2.8,
      gridModuleM: 0.4,
      updatedAt: '2026-12-30T00:00:00.000Z',
    },
    walls: [
      { id: 'w1', start: [0, 0], end: [w, 0], thicknessM: 0.2, structural: true, exterior: true },
      { id: 'w2', start: [w, 0], end: [w, d], thicknessM: 0.2, structural: true, exterior: true },
      { id: 'w3', start: [w, d], end: [0, d], thicknessM: 0.2, structural: true, exterior: true },
      { id: 'w4', start: [0, d], end: [0, 0], thicknessM: 0.2, structural: true, exterior: true },
    ],
    openings: [],
    rooms: [
      {
        id: 'r1',
        name: 'Great Room',
        zone: 'public',
        polygon: [[0, 0], [w, 0], [w, d], [0, d]],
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

describe('terrain, dxfParser, sitePlacement & progressiveGenerator', () => {
  it('generates schema-valid playground sites for all four presets', () => {
    for (const presetId of SITE_PRESET_IDS) {
      const site = generatePlaygroundSite(presetId);
      const parsed = SiteTopographySchema.safeParse(site);
      expect(parsed.success).toBe(true);
      expect(site.parcelPolygon.length).toBeGreaterThanOrEqual(3);
      expect(site.buildablePolygon.length).toBeGreaterThanOrEqual(3);
      expect(site.grid.heights.length).toBe(site.grid.cols * site.grid.rows);
      expect(site.stats.areaSqm).toBeGreaterThan(100);
    }

    const flat = generatePlaygroundSite('flat-lot');
    const bluff = generatePlaygroundSite('coastal-bluff');
    expect(bluff.stats.reliefM).toBeGreaterThan(flat.stats.reliefM);
  });

  it('samples terrain height bilinearly and returns null far outside grid bounds', () => {
    const site = generatePlaygroundSite('gentle-hillside');
    const cx = (site.grid.minX + site.grid.maxX) * 0.5;
    const cy = (site.grid.minY + site.grid.maxY) * 0.5;
    const h = sampleTerrainHeight(site, cx, cy);
    expect(h).not.toBeNull();
    expect(Number.isFinite(h!)).toBe(true);
    expect(h!).toBeGreaterThanOrEqual(site.stats.minElevM - 0.5);
    expect(h!).toBeLessThanOrEqual(site.stats.maxElevM + 0.5);
    expect(sampleTerrainHeight(site, site.grid.maxX + 100, site.grid.maxY + 100)).toBeNull();
  });

  it('computes inward buildable envelope respecting setbacks and cliff buffer', () => {
    const parcel: [number, number][] = [[-15, -12], [15, -12], [15, 12], [-15, 12]];
    const standard = computeBuildableEnvelope(parcel, {
      frontM: 6,
      rearM: 4,
      sideLeftM: 3,
      sideRightM: 3,
      cliffBufferM: 0,
    });
    const buffered = computeBuildableEnvelope(
      parcel,
      {
        frontM: 6,
        rearM: 4,
        sideLeftM: 3,
        sideRightM: 3,
        cliffBufferM: 7,
      },
      180,
    );

    expect(standard.length).toBeGreaterThanOrEqual(3);
    expect(buffered.length).toBeGreaterThanOrEqual(3);
    const stdArea = polygonArea(standard);
    const bufArea = polygonArea(buffered);
    expect(stdArea).toBeLessThan(polygonArea(parcel));
    expect(bufArea).toBeLessThan(stdArea);
    // 30 - 6 = 24m wide, 24 - 10 = 14m deep => 336 m²
    expect(stdArea).toBeCloseTo(336, 0);
  });

  it('extracts contour lines from a sloped terrain grid', () => {
    const site = generatePlaygroundSite('gentle-hillside', { slopePct: 18 });
    const contours = extractContoursFromGrid(site.grid, 0.5, 2.5);
    expect(contours.length).toBeGreaterThan(2);
    expect(contours.some((c) => c.points.length >= 2)).toBe(true);
    expect(contours.some((c) => c.isIndex)).toBe(true);
  });

  it('parses synthetic DXF with State Plane offset, outliers, CALLE road, and correct North polarity', () => {
    const dxf = buildSyntheticDxf();
    const cad = parseDxfText(dxf, 'synthetic-site.dxf');
    expect(cad.format).toBe('dxf');
    expect(cad.detectedUnits).toBe('m');
    expect(cad.faces.length).toBe(3);
    expect(cad.polylines.length).toBe(4);

    const layerByName = new Map(cad.layers.map((l) => [l.name, l]));
    expect(layerByName.get('TOPO_MESH')?.suggestedRole).toBe('terrain');
    expect(layerByName.get('CURVAS_NIVEL')?.suggestedRole).toBe('contours');
    expect(layerByName.get('LINDEROS')?.suggestedRole).toBe('boundary');
    expect(layerByName.get('CALLE')?.suggestedRole).toBe('road');

    const layerRoles = Object.fromEntries(cad.layers.map((l) => [l.name, l.suggestedRole]));
    const site = buildSiteFromCadEntities(cad, {
      name: 'Synthetic Survey',
      sourceKind: 'dxf',
      units: 'm',
      layerRoles,
    });

    expect(SiteTopographySchema.safeParse(site).success).toBe(true);

    // Centroid recentered around (0, 0) instead of State Plane (500000, 2000000)
    const parcelBounds = polygonBounds(site.parcelPolygon);
    expect(Math.abs((parcelBounds.minX + parcelBounds.maxX) / 2)).toBeLessThan(1.5);
    expect(Math.abs((parcelBounds.minY + parcelBounds.maxY) / 2)).toBeLessThan(1.5);

    // Outlier at Z=-300m MUST be filtered out so relief stays around ~6m (not 400m!)
    expect(site.stats.reliefM).toBeGreaterThan(4);
    expect(site.stats.reliefM).toBeLessThan(10);

    // Road polyline preserved
    expect(site.roadPolylines?.length).toBe(1);

    // CAD +Y (North) flips to Plinth -Y (top): high ground (Z=+6) must sit at y < 0
    const northZ = sampleTerrainHeight(site, 0, -10);
    const southZ = sampleTerrainHeight(site, 0, 10);
    expect(northZ).not.toBeNull();
    expect(southZ).not.toBeNull();
    expect(northZ!).toBeGreaterThan(southZ! + 2.5);
  });

  it('round-trips plan<->site transforms cleanly with rotation', () => {
    const placement = { offsetX: 4.5, offsetY: -3.2, rotationDeg: 28, padElevationM: 2.1 };
    const pt: [number, number] = [6.3, 2.7];
    const sitePt = transformPlanToSite(pt, placement);
    const back = transformSiteToPlan(sitePt, placement);
    expect(back[0]).toBeCloseTo(pt[0], 3);
    expect(back[1]).toBeCloseTo(pt[1], 3);
  });

  it('detects setback pass vs violation and recommends walk-out on steep slopes', () => {
    const steepSite = generatePlaygroundSite('coastal-bluff', {
      widthM: 36,
      depthM: 30,
      slopePct: 26,
    });
    const house = makeTestHouse(12, 10);
    steepSite.placement = suggestOptimalPlacement(house, steepSite);
    const okAnalysis = analyzeCutFill(house, steepSite);
    expect(okAnalysis.setbackViolations.length).toBe(0);
    expect(okAnalysis.walkoutRecommended).toBe(true);
    expect(okAnalysis.maxTerrainZ - okAnalysis.minTerrainZ).toBeGreaterThanOrEqual(2.2);

    // Push house past boundary -> violation detected
    steepSite.placement.offsetX += 18;
    const badAnalysis = analyzeCutFill(house, steepSite);
    expect(badAnalysis.setbackViolations.length).toBeGreaterThan(0);
    expect(badAnalysis.setbackViolations[0]!.overageM).toBeGreaterThan(0.1);
  });

  it('generates schema-valid 1-story and 2-story walk-out plans via progressiveGenerator', () => {
    const flatSite = generatePlaygroundSite('flat-lot', { widthM: 32, depthM: 28 });
    const singleStory = generateProgressivePlanOnSite(
      flatSite,
      {
        bedrooms: 2,
        bathrooms: 2,
        stories: 1,
        includeWalkout: false,
        includeTerrace: true,
        includeResilience: true,
        name: 'Flat 1-Story Test',
      },
      'imperial',
    );
    expect(PlinthPlanSchema.safeParse(singleStory).success).toBe(true);
    expect(singleStory.site).toBeDefined();
    expect(singleStory.rooms.length).toBeGreaterThanOrEqual(3);

    const hillSite = generatePlaygroundSite('coastal-bluff', {
      widthM: 36,
      depthM: 32,
      slopePct: 22,
    });
    const twoStoryWalkout = generateProgressivePlanOnSite(
      hillSite,
      {
        bedrooms: 3,
        bathrooms: 2,
        stories: 2,
        includeWalkout: true,
        includeTerrace: true,
        includeResilience: true,
        name: 'Hillside 2-Story Walkout Test',
      },
      'metric',
    );
    expect(PlinthPlanSchema.safeParse(twoStoryWalkout).success).toBe(true);
    expect(twoStoryWalkout.levels?.length).toBeGreaterThanOrEqual(2);
    expect(twoStoryWalkout.levels!.some((l) => (l.stairs ?? []).length > 0)).toBe(true);
  });

  it('seats generated 1-story plans above upslope grade and walk-outs flush above downslope grade', () => {
    const hillSite = generatePlaygroundSite('coastal-bluff', {
      widthM: 36,
      depthM: 32,
      slopePct: 22,
    });

    const single = generateProgressivePlanOnSite(
      hillSite,
      {
        bedrooms: 2,
        bathrooms: 2,
        stories: 1,
        includeWalkout: false,
        includeTerrace: true,
        includeResilience: false,
      },
      'imperial',
    );
    const singleCf = analyzeCutFill(single, single.site!);
    const singleBaseY =
      single.site!.placement.padElevationM + getPlanLevels(single)[0]!.elevationM;
    expect(singleBaseY).toBeGreaterThanOrEqual(singleCf.maxTerrainZ);

    const walkout = generateProgressivePlanOnSite(
      hillSite,
      {
        bedrooms: 3,
        bathrooms: 2,
        stories: 2,
        includeWalkout: true,
        includeTerrace: true,
        includeResilience: true,
      },
      'imperial',
    );
    const walkoutCf = analyzeCutFill(walkout, walkout.site!);
    const walkoutBaseY =
      walkout.site!.placement.padElevationM + getPlanLevels(walkout)[0]!.elevationM;
    expect(walkoutBaseY).toBeGreaterThanOrEqual(walkoutCf.minTerrainZ);
  });

  it('seats Hillside Walk-Out Villa starter template daylighting above downslope grade', () => {
    const villa = STARTER_PLANS.find((p) => p.meta.id === 'tpl-hillside-walkout')!;
    expect(villa.site).toBeDefined();
    const cf = analyzeCutFill(villa, villa.site!);
    const lowerBaseY =
      villa.site!.placement.padElevationM + getPlanLevels(villa)[0]!.elevationM;
    expect(lowerBaseY).toBeGreaterThanOrEqual(cf.minTerrainZ);
    expect(cf.setbackViolations.length).toBe(0);
    expect(auditFloorplan(villa).filter((f) => f.severity === 'error').length).toBe(0);
  });

  it('excavates 3D terrain vertices strictly below slab underside inside building footprint', () => {
    const steepSite = generatePlaygroundSite('coastal-bluff', {
      widthM: 36,
      depthM: 30,
      slopePct: 26,
    });
    const house = makeTestHouse(12, 10);
    // Intentionally bury pad deep into the hillside
    steepSite.placement = {
      offsetX: -6,
      offsetY: -5,
      rotationDeg: 12,
      padElevationM: steepSite.stats.minElevM + 0.5,
    };
    const exc = computeBuildingExcavation(house, steepSite);
    expect(exc).not.toBeNull();

    // Test grid points strictly inside the rotated footprint
    for (const [lx, ly] of [
      [1, 1],
      [6, 5],
      [11, 9],
      [1, 9],
      [11, 1],
    ] as Array<[number, number]>) {
      const [wx, wy] = transformPlanToSite([lx, ly], steepSite.placement);
      const naturalY = sampleTerrainHeight(steepSite, wx, wy) ?? steepSite.stats.maxElevM;
      const graded = sampleExcavatedTerrainHeight(naturalY, wx, wy, exc);
      expect(graded.y).toBeLessThanOrEqual(exc!.excavateY + 1e-6);
      expect(graded.distOutsidePad).toBe(0);
    }
  });
});
