import {
  getPlanLevels,
  type BuildingPlacement,
  type PlinthPlan,
  type Point2D,
  type SiteTopography,
} from '../schema/plan';
import {
  pointInPolygon,
  pointToSegmentDistance,
  polygonBounds,
  polygonCentroid,
  roundCoord,
  type Bounds2D,
} from './geometry';
import { sampleTerrainHeight } from './terrain';

/* -------------------------------------------------------------------------- */
/* Types                                                                      */
/* -------------------------------------------------------------------------- */

export interface SetbackViolation {
  levelId: string;
  wallId: string;
  pointPlan: Point2D;
  pointSite: Point2D;
  overageM: number;
}

export interface CornerElevationSample {
  label: string;
  pointSite: Point2D;
  terrainZ: number;
  deltaM: number;
}

export interface CutFillAnalysis {
  minTerrainZ: number;
  maxTerrainZ: number;
  avgTerrainZ: number;
  maxCutM: number;
  maxFillM: number;
  cutVolumeM3: number;
  fillVolumeM3: number;
  balancedPadElevationM: number;
  recommendedPadElevationM: number;
  walkoutRecommended: boolean;
  retainingWallRecommended: boolean;
  setbackViolations: SetbackViolation[];
  cornerSamples: CornerElevationSample[];
  footprintAreaSqm: number;
}

/* -------------------------------------------------------------------------- */
/* Coordinate Transforms (CW rotationDeg in +Y down SVG / Three.js)           */
/* -------------------------------------------------------------------------- */

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

/**
 * Transforms a 2D plan-space point into site coordinates using `placement`.
 * `rotationDeg` rotates clockwise in Plinth `+Y down` SVG coordinates, matching
 * Three.js `rotation.y = -degToRad(rotationDeg)`.
 */
export function transformPlanToSite(
  pt: Point2D,
  placement: BuildingPlacement,
): Point2D {
  const rad = (placement.rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return [
    roundCoord(placement.offsetX + pt[0] * cos - pt[1] * sin, 4),
    roundCoord(placement.offsetY + pt[0] * sin + pt[1] * cos, 4),
  ];
}

/**
 * Inverse transform from site coordinates back into 2D plan-space coordinates.
 */
export function transformSiteToPlan(
  pt: Point2D,
  placement: BuildingPlacement,
): Point2D {
  const dx = pt[0] - placement.offsetX;
  const dy = pt[1] - placement.offsetY;
  const rad = (placement.rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return [
    roundCoord(dx * cos + dy * sin, 4),
    roundCoord(-dx * sin + dy * cos, 4),
  ];
}

/* -------------------------------------------------------------------------- */
/* Footprint Bounds & Distance Helpers                                        */
/* -------------------------------------------------------------------------- */

function computeMultiLevelBounds(plan: PlinthPlan): Bounds2D {
  const levels = getPlanLevels(plan);
  const pts: Point2D[] = [];
  for (const lvl of levels) {
    for (const w of lvl.walls) {
      pts.push(w.start, w.end);
    }
    for (const r of lvl.rooms) {
      for (const p of r.polygon) pts.push(p);
    }
  }
  if (pts.length === 0) {
    return { minX: 0, minY: 0, maxX: 10, maxY: 8, width: 10, height: 8 };
  }
  return polygonBounds(pts);
}

function minDistanceToPolygonEdges(pt: Point2D, poly: Point2D[]): number {
  let minD = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const d = pointToSegmentDistance(pt, a, b).distance;
    if (d < minD) minD = d;
  }
  return Number.isFinite(minD) ? minD : 0;
}

function sampleFootprintElevationStats(
  bounds: Bounds2D,
  placement: BuildingPlacement,
  site: SiteTopography,
  lowestFloorOffsetM: number,
): {
  minTerrainZ: number;
  maxTerrainZ: number;
  avgTerrainZ: number;
  maxCutM: number;
  maxFillM: number;
  cutVolumeM3: number;
  fillVolumeM3: number;
  footprintAreaSqm: number;
} {
  const width = Math.max(0.5, bounds.width);
  const height = Math.max(0.5, bounds.height);
  const footprintAreaSqm = width * height;

  const nx = Math.max(2, Math.min(80, Math.ceil(width / 0.8)));
  const ny = Math.max(2, Math.min(80, Math.ceil(height / 0.8)));
  const dx = width / nx;
  const dy = height / ny;
  const cellArea = dx * dy;

  const padZ = placement.padElevationM + lowestFloorOffsetM;
  let minTerrainZ = Infinity;
  let maxTerrainZ = -Infinity;
  let sumZ = 0;
  let validCount = 0;
  let maxCutM = 0;
  let maxFillM = 0;
  let cutVolumeM3 = 0;
  let fillVolumeM3 = 0;

  for (let iy = 0; iy < ny; iy++) {
    const py = bounds.minY + (iy + 0.5) * dy;
    for (let ix = 0; ix < nx; ix++) {
      const px = bounds.minX + (ix + 0.5) * dx;
      const sitePt = transformPlanToSite([px, py], placement);
      const z = sampleTerrainHeight(site, sitePt[0], sitePt[1]);
      if (z === null) continue;

      validCount += 1;
      sumZ += z;
      if (z < minTerrainZ) minTerrainZ = z;
      if (z > maxTerrainZ) maxTerrainZ = z;

      const delta = z - padZ;
      if (delta > 0) {
        if (delta > maxCutM) maxCutM = delta;
        cutVolumeM3 += delta * cellArea;
      } else if (delta < 0) {
        const fill = -delta;
        if (fill > maxFillM) maxFillM = fill;
        fillVolumeM3 += fill * cellArea;
      }
    }
  }

  if (validCount === 0) {
    const fallbackZ = site.stats.minElevM;
    return {
      minTerrainZ: fallbackZ,
      maxTerrainZ: fallbackZ,
      avgTerrainZ: fallbackZ,
      maxCutM: 0,
      maxFillM: 0,
      cutVolumeM3: 0,
      fillVolumeM3: 0,
      footprintAreaSqm: round3(footprintAreaSqm),
    };
  }

  return {
    minTerrainZ: round3(minTerrainZ),
    maxTerrainZ: round3(maxTerrainZ),
    avgTerrainZ: round3(sumZ / validCount),
    maxCutM: round3(maxCutM),
    maxFillM: round3(maxFillM),
    cutVolumeM3: round3(cutVolumeM3),
    fillVolumeM3: round3(fillVolumeM3),
    footprintAreaSqm: round3(footprintAreaSqm),
  };
}

/* -------------------------------------------------------------------------- */
/* Cut/Fill & Setback Analysis                                                */
/* -------------------------------------------------------------------------- */

function computeRecommendedPadElevation(
  minTerrainZ: number,
  maxTerrainZ: number,
  lowestFloorOffsetM: number,
): number {
  if (lowestFloorOffsetM < -0.5) {
    // Walk-out lower level: daylight lower floor above downslope grade while keeping main level near upslope grade
    return round3(Math.max(minTerrainZ - lowestFloorOffsetM + 0.12, maxTerrainZ - 0.35));
  }
  // Standard above-grade residence: clear upslope grade cleanly so zero rooms sit buried
  return round3(maxTerrainZ - lowestFloorOffsetM + 0.15);
}

/**
 * Computes terrain cut/fill volumes, corner elevation deltas, walk-out / retaining wall
 * recommendations, and exact setback violations across all building levels.
 */
export function analyzeCutFill(
  plan: PlinthPlan,
  site: SiteTopography,
): CutFillAnalysis {
  const levels = getPlanLevels(plan);
  const lowestLevel = levels[0];
  const lowestFloorOffsetM = lowestLevel ? lowestLevel.elevationM : 0;
  const padBaseZ = site.placement.padElevationM + lowestFloorOffsetM;
  const bounds = computeMultiLevelBounds(plan);
  const stats = sampleFootprintElevationStats(
    bounds,
    site.placement,
    site,
    lowestFloorOffsetM,
  );

  const cornerDefs: Array<{ label: string; pt: Point2D }> = [
    { label: 'NW', pt: [bounds.minX, bounds.minY] },
    { label: 'NE', pt: [bounds.maxX, bounds.minY] },
    { label: 'SE', pt: [bounds.maxX, bounds.maxY] },
    { label: 'SW', pt: [bounds.minX, bounds.maxY] },
  ];

  const cornerSamples: CornerElevationSample[] = cornerDefs.map(({ label, pt }) => {
    const pointSite = transformPlanToSite(pt, site.placement);
    const sampled = sampleTerrainHeight(site, pointSite[0], pointSite[1]);
    const terrainZ = round3(sampled ?? stats.avgTerrainZ);
    return {
      label,
      pointSite,
      terrainZ,
      deltaM: round3(terrainZ - padBaseZ),
    };
  });

  const setbackViolations: SetbackViolation[] = [];
  if (site.buildablePolygon.length >= 3) {
    for (const lvl of levels) {
      for (const wall of lvl.walls) {
        for (const ptPlan of [wall.start, wall.end]) {
          const pointSite = transformPlanToSite(ptPlan, site.placement);
          if (!pointInPolygon(pointSite, site.buildablePolygon)) {
            const overageM = minDistanceToPolygonEdges(
              pointSite,
              site.buildablePolygon,
            );
            if (overageM > 0.01) {
              setbackViolations.push({
                levelId: lvl.id,
                wallId: wall.id,
                pointPlan: [ptPlan[0], ptPlan[1]],
                pointSite,
                overageM: round3(overageM),
              });
            }
          }
        }
      }
    }
  }

  const slopeDiff = stats.maxTerrainZ - stats.minTerrainZ;
  const walkoutRecommended = slopeDiff >= 2.2 && levels.length === 1;
  const retainingWallRecommended = stats.maxCutM >= 1.0;

  const balancedPadElevationM = round3(stats.avgTerrainZ - lowestFloorOffsetM);
  const recommendedPadElevationM = computeRecommendedPadElevation(
    stats.minTerrainZ,
    stats.maxTerrainZ,
    lowestFloorOffsetM,
  );

  return {
    minTerrainZ: stats.minTerrainZ,
    maxTerrainZ: stats.maxTerrainZ,
    avgTerrainZ: stats.avgTerrainZ,
    maxCutM: stats.maxCutM,
    maxFillM: stats.maxFillM,
    cutVolumeM3: stats.cutVolumeM3,
    fillVolumeM3: stats.fillVolumeM3,
    balancedPadElevationM,
    recommendedPadElevationM,
    walkoutRecommended,
    retainingWallRecommended,
    setbackViolations,
    cornerSamples,
    footprintAreaSqm: stats.footprintAreaSqm,
  };
}

/**
 * Centers the building bounding box on the buildable envelope centroid and computes
 * an above-grade / daylighted walk-out pad elevation while preserving existing rotation.
 */
export function suggestOptimalPlacement(
  plan: PlinthPlan,
  site: SiteTopography,
): BuildingPlacement {
  const levels = getPlanLevels(plan);
  const lowestLevel = levels[0];
  const lowestFloorOffsetM = lowestLevel ? lowestLevel.elevationM : 0;
  const bounds = computeMultiLevelBounds(plan);
  const planCx = (bounds.minX + bounds.maxX) * 0.5;
  const planCy = (bounds.minY + bounds.maxY) * 0.5;

  const targetPoly =
    site.buildablePolygon.length >= 3 ? site.buildablePolygon : site.parcelPolygon;
  const [siteCx, siteCy] = polygonCentroid(targetPoly);

  const rotationDeg = site.placement.rotationDeg;
  const rad = (rotationDeg * Math.PI) / 180;
  const rotCx = planCx * Math.cos(rad) - planCy * Math.sin(rad);
  const rotCy = planCx * Math.sin(rad) + planCy * Math.cos(rad);

  const centered: BuildingPlacement = {
    offsetX: round3(siteCx - rotCx),
    offsetY: round3(siteCy - rotCy),
    rotationDeg,
    padElevationM: site.placement.padElevationM,
  };

  const sampled = sampleFootprintElevationStats(
    bounds,
    centered,
    site,
    lowestFloorOffsetM,
  );
  return {
    ...centered,
    padElevationM: computeRecommendedPadElevation(
      sampled.minTerrainZ,
      sampled.maxTerrainZ,
      lowestFloorOffsetM,
    ),
  };
}
