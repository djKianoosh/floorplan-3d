import {
  createEntityId,
  type BuildingPlacement,
  type ContourLine,
  type Point2D,
  type SitePresetId,
  type SiteSetbacks,
  type SiteStats,
  type SiteTopography,
  type TerrainGrid,
} from '../schema/plan';
import {
  pointInPolygon,
  pointToSegmentDistance,
  polygonArea,
  polygonBounds,
  polygonCentroid,
  polygonSignedArea,
  roundCoord,
} from './geometry';

/* -------------------------------------------------------------------------- */
/* Public CAD & Site Engine Types                                             */
/* -------------------------------------------------------------------------- */

export type CadLayerRole = 'terrain' | 'contours' | 'boundary' | 'road' | 'ignore';

export interface CadLayerSummary {
  name: string;
  entityCount: number;
  types: Record<string, number>;
  hasElevation: boolean;
  minZ: number | null;
  maxZ: number | null;
  suggestedRole: CadLayerRole;
}

export interface CadFace {
  corners: [number, number, number][];
  layer: string;
}

export interface CadPolyline {
  points: [number, number, number][];
  closed: boolean;
  layer: string;
}

export interface CadPoint {
  x: number;
  y: number;
  z: number;
  layer: string;
}

export interface ParsedCadDrawing {
  format: 'dwg' | 'dxf';
  fileName: string;
  detectedUnits: 'm' | 'ft' | 'unknown';
  layers: CadLayerSummary[];
  faces: CadFace[];
  polylines: CadPolyline[];
  points: CadPoint[];
  entityCount: number;
}

export interface BuildSiteOptions {
  name?: string;
  sourceKind: 'dwg' | 'dxf';
  units: 'm' | 'ft';
  layerRoles: Record<string, CadLayerRole>;
  setbacks?: Partial<SiteSetbacks>;
  cols?: number;
  rows?: number;
}

/* -------------------------------------------------------------------------- */
/* Math & Geometry Helpers                                                    */
/* -------------------------------------------------------------------------- */

const DEFAULT_SETBACKS: SiteSetbacks = {
  frontM: 6,
  rearM: 4.5,
  sideLeftM: 3,
  sideRightM: 3,
  cliffBufferM: 0,
};

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

function clampSiteCoord(v: number): number {
  return roundCoord(clamp(v, -2500, 2500), 4);
}

function clampSitePoint(pt: Point2D): Point2D {
  return [clampSiteCoord(pt[0]), clampSiteCoord(pt[1])];
}

function douglasPeucker(pts: Point2D[], tol: number): Point2D[] {
  if (pts.length <= 2) return pts.map((p) => [p[0], p[1]]);
  const first = pts[0]!;
  const last = pts[pts.length - 1]!;
  let maxDist = -1;
  let splitIdx = -1;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = pointToSegmentDistance(pts[i]!, first, last).distance;
    if (d > maxDist) {
      maxDist = d;
      splitIdx = i;
    }
  }
  if (maxDist > tol && splitIdx > 0) {
    const left = douglasPeucker(pts.slice(0, splitIdx + 1), tol);
    const right = douglasPeucker(pts.slice(splitIdx), tol);
    return [...left.slice(0, -1), ...right];
  }
  return [[first[0], first[1]], [last[0], last[1]]];
}

function decimatePoints(pts: Point2D[], maxPts: number): Point2D[] {
  if (pts.length <= maxPts) return pts;
  const out: Point2D[] = [];
  const step = (pts.length - 1) / (maxPts - 1);
  for (let i = 0; i < maxPts - 1; i++) {
    const idx = Math.round(i * step);
    const p = pts[idx];
    if (p) out.push([p[0], p[1]]);
  }
  const last = pts[pts.length - 1];
  if (last) out.push([last[0], last[1]]);
  return out;
}

/**
 * Andrew's monotone chain 2D convex hull (returns CCW/CW non-repeating loop).
 */
function convexHull2D(points: Point2D[]): Point2D[] {
  if (points.length <= 3) return points.map((p) => [p[0], p[1]]);
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const deduped: Point2D[] = [];
  for (const p of sorted) {
    const prev = deduped[deduped.length - 1];
    if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1]) > 1e-6) {
      deduped.push(p);
    }
  }
  if (deduped.length <= 3) return deduped;

  const cross = (o: Point2D, a: Point2D, b: Point2D): number =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

  const lower: Point2D[] = [];
  for (const p of deduped) {
    while (
      lower.length >= 2 &&
      cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0
    ) {
      lower.pop();
    }
    lower.push(p);
  }

  const upper: Point2D[] = [];
  for (let i = deduped.length - 1; i >= 0; i--) {
    const p = deduped[i]!;
    while (
      upper.length >= 2 &&
      cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0
    ) {
      upper.pop();
    }
    upper.push(p);
  }

  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

function simplifyClosedPolygon(poly: Point2D[], maxVertices = 200, tol = 0.08): Point2D[] {
  if (poly.length < 3) return poly;
  const open = [...poly, poly[0]!];
  let simplified = douglasPeucker(open, tol);
  if (simplified.length > 2) {
    const first = simplified[0]!;
    const last = simplified[simplified.length - 1]!;
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 1e-3) {
      simplified = simplified.slice(0, -1);
    }
  }
  if (simplified.length < 3) return poly.slice(0, Math.min(poly.length, maxVertices));
  if (simplified.length > maxVertices) {
    simplified = decimatePoints(simplified, maxVertices);
  }
  return simplified.map(clampSitePoint);
}

/* -------------------------------------------------------------------------- */
/* Layer Classification                                                       */
/* -------------------------------------------------------------------------- */

const IGNORE_LAYER_RE =
  /pointnum|pointelev|pointdesc|contelev|text|ann|defpoints|viewport|hatch|wipeout|dim|label|symbol/i;
const TERRAIN_LAYER_RE = /natural|tin|surf|topo|dtm|ground|terreno/i;
const CONTOUR_LAYER_RE = /cont|curva|elev|iso/i;
const BOUNDARY_LAYER_RE = /colind|bound|parcel|lot|prop|lindero|limite/i;
const ROAD_LAYER_RE = /calle|road|street|via|carret|drive|curb|acera/i;

/**
 * Suggests a semantic site role for a CAD layer from its name, entity mix, and elevation presence.
 */
export function suggestCadLayerRole(
  layerName: string,
  types: Record<string, number>,
  hasElevation: boolean,
): CadLayerRole {
  const name = layerName.trim();
  const faceCount = types['3DFACE'] ?? 0;
  const polyCount =
    (types['LWPOLYLINE'] ?? 0) +
    (types['POLYLINE'] ?? 0) +
    (types['POLYLINE2D'] ?? 0) +
    (types['POLYLINE3D'] ?? 0);
  const lineCount = types['LINE'] ?? 0;
  const pointCount = types['POINT'] ?? 0;

  if (IGNORE_LAYER_RE.test(name)) {
    return 'ignore';
  }
  if (BOUNDARY_LAYER_RE.test(name) && (polyCount > 0 || lineCount > 0)) {
    return 'boundary';
  }
  if (ROAD_LAYER_RE.test(name)) {
    return 'road';
  }
  if (CONTOUR_LAYER_RE.test(name) && (polyCount > 0 || hasElevation)) {
    return 'contours';
  }
  if (TERRAIN_LAYER_RE.test(name) && (faceCount > 0 || pointCount > 0 || hasElevation)) {
    return 'terrain';
  }
  if (faceCount > 0 && hasElevation) {
    return 'terrain';
  }
  if (BOUNDARY_LAYER_RE.test(name)) {
    return 'boundary';
  }
  if (TERRAIN_LAYER_RE.test(name)) {
    return 'terrain';
  }
  if (CONTOUR_LAYER_RE.test(name)) {
    return 'contours';
  }
  return 'ignore';
}

/* -------------------------------------------------------------------------- */
/* Grid Sampling                                                              */
/* -------------------------------------------------------------------------- */

function getGrid(siteOrGrid: SiteTopography | TerrainGrid): TerrainGrid {
  return 'grid' in siteOrGrid ? siteOrGrid.grid : siteOrGrid;
}

/**
 * O(1) bilinear terrain elevation query at site coordinates `(x, y)`.
 * Falls back cleanly to weighted valid cell corners or nearest valid cell within
 * 1 grid cell along surveyed boundary edges; returns `null` outside surveyed coverage.
 */
export function sampleTerrainHeight(
  siteOrGrid: SiteTopography | TerrainGrid,
  x: number,
  y: number,
): number | null {
  const grid = getGrid(siteOrGrid);
  const { cols, rows, minX, minY, maxX, maxY, heights } = grid;
  if (cols < 2 || rows < 2 || heights.length < cols * rows) return null;
  const spanX = maxX - minX;
  const spanY = maxY - minY;
  if (spanX <= 1e-9 || spanY <= 1e-9) return null;

  const u = ((x - minX) / spanX) * (cols - 1);
  const v = ((y - minY) / spanY) * (rows - 1);
  if (u < -1 || u > cols || v < -1 || v > rows) return null;

  const uc = clamp(u, 0, cols - 1);
  const vc = clamp(v, 0, rows - 1);
  const c0 = Math.min(cols - 2, Math.floor(uc));
  const r0 = Math.min(rows - 2, Math.floor(vc));
  const c1 = c0 + 1;
  const r1 = r0 + 1;

  const tx = uc - c0;
  const ty = vc - r0;

  const z00 = heights[r0 * cols + c0] ?? null;
  const z10 = heights[r0 * cols + c1] ?? null;
  const z01 = heights[r1 * cols + c0] ?? null;
  const z11 = heights[r1 * cols + c1] ?? null;

  if (z00 !== null && z10 !== null && z01 !== null && z11 !== null) {
    const top = z00 * (1 - tx) + z10 * tx;
    const bot = z01 * (1 - tx) + z11 * tx;
    return top * (1 - ty) + bot * ty;
  }

  const corners: Array<[number | null, number]> = [
    [z00, (1 - tx) * (1 - ty)],
    [z10, tx * (1 - ty)],
    [z01, (1 - tx) * ty],
    [z11, tx * ty],
  ];
  let sumZW = 0;
  let sumW = 0;
  for (const [z, w] of corners) {
    if (z !== null && w > 0) {
      sumZW += z * w;
      sumW += w;
    }
  }
  if (sumW > 1e-6) {
    return sumZW / sumW;
  }

  // Nearest valid cell within ~1 cell radius around boundary edges
  const baseC = Math.round(uc);
  const baseR = Math.round(vc);
  let bestDist = Infinity;
  let bestZ: number | null = null;
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      const rr = baseR + dr;
      const cc = baseC + dc;
      if (rr < 0 || rr >= rows || cc < 0 || cc >= cols) continue;
      const z = heights[rr * cols + cc] ?? null;
      if (z === null) continue;
      const dist = Math.hypot(cc - u, rr - v);
      if (dist <= 1.5 && dist < bestDist) {
        bestDist = dist;
        bestZ = z;
      }
    }
  }
  return bestZ;
}

/* -------------------------------------------------------------------------- */
/* Buildable Envelope (Inward Setback Polygon Offset)                         */
/* -------------------------------------------------------------------------- */

function isConvexPolygon(poly: Point2D[]): boolean {
  const n = poly.length;
  if (n < 3) return false;
  let sign = 0;
  for (let i = 0; i < n; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % n]!;
    const c = poly[(i + 2) % n]!;
    const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.abs(cross) > 1e-7) {
      const s = cross > 0 ? 1 : -1;
      if (sign === 0) sign = s;
      else if (sign !== s) return false;
    }
  }
  return sign !== 0;
}

function clipPolygonAgainstHalfPlane(
  poly: Point2D[],
  planePt: Point2D,
  inwardNormal: Point2D,
): Point2D[] {
  if (poly.length === 0) return [];
  const signedDist = (p: Point2D): number =>
    (p[0] - planePt[0]) * inwardNormal[0] + (p[1] - planePt[1]) * inwardNormal[1];

  const out: Point2D[] = [];
  for (let i = 0; i < poly.length; i++) {
    const curr = poly[i]!;
    const next = poly[(i + 1) % poly.length]!;
    const dCurr = signedDist(curr);
    const dNext = signedDist(next);
    const inCurr = dCurr >= -1e-6;
    const inNext = dNext >= -1e-6;

    if (inCurr && inNext) {
      out.push(next);
    } else if (inCurr && !inNext) {
      const t = dCurr / (dCurr - dNext);
      out.push([
        curr[0] + t * (next[0] - curr[0]),
        curr[1] + t * (next[1] - curr[1]),
      ]);
    } else if (!inCurr && inNext) {
      const t = dCurr / (dCurr - dNext);
      out.push([
        curr[0] + t * (next[0] - curr[0]),
        curr[1] + t * (next[1] - curr[1]),
      ]);
      out.push(next);
    }
  }
  return out;
}

function classifyEdgeSetback(
  outwardNormal: Point2D,
  setbacks: SiteSetbacks,
  downhillBearingDeg?: number,
): number {
  const [ox, oy] = outwardNormal;
  if (downhillBearingDeg !== undefined && Number.isFinite(downhillBearingDeg)) {
    const rad = (downhillBearingDeg * Math.PI) / 180;
    // Bearing: 0=North(-Y), 90=East(+X), 180=South(+Y), 270=West(-X)
    const dhx = Math.sin(rad);
    const dhy = -Math.cos(rad);
    const dotDown = ox * dhx + oy * dhy;
    if (dotDown > 0.5) {
      return Math.max(setbacks.rearM, setbacks.cliffBufferM);
    }
    if (dotDown < -0.5) {
      return setbacks.frontM;
    }
    // Lateral edge relative to downhill direction
    const cross = dhx * oy - dhy * ox;
    return cross >= 0 ? setbacks.sideLeftM : setbacks.sideRightM;
  }

  if (Math.abs(oy) >= Math.abs(ox)) {
    return oy < 0 ? setbacks.frontM : Math.max(setbacks.rearM, setbacks.cliffBufferM);
  }
  return ox < 0 ? setbacks.sideLeftM : setbacks.sideRightM;
}

function intersectInfiniteLines(
  p1: Point2D,
  p2: Point2D,
  p3: Point2D,
  p4: Point2D,
): Point2D | null {
  const a1 = p2[1] - p1[1];
  const b1 = p1[0] - p2[0];
  const c1 = a1 * p1[0] + b1 * p1[1];

  const a2 = p4[1] - p3[1];
  const b2 = p3[0] - p4[0];
  const c2 = a2 * p3[0] + b2 * p3[1];

  const det = a1 * b2 - a2 * b1;
  if (Math.abs(det) < 1e-8) return null;
  return [(b2 * c1 - b1 * c2) / det, (a1 * c2 - a2 * c1) / det];
}

function centroidScaledFallback(parcelPolygon: Point2D[], setbacks: SiteSetbacks): Point2D[] {
  const bounds = polygonBounds(parcelPolygon);
  const centroid = polygonCentroid(parcelPolygon);
  const avgSetback =
    (setbacks.frontM + setbacks.rearM + setbacks.sideLeftM + setbacks.sideRightM) / 4;
  const halfSpan = Math.max(1, Math.min(bounds.width, bounds.height) / 2);
  const scale = clamp(1 - avgSetback / halfSpan, 0.25, 0.95);
  return parcelPolygon.map(([x, y]) =>
    clampSitePoint([
      centroid[0] + (x - centroid[0]) * scale,
      centroid[1] + (y - centroid[1]) * scale,
    ]),
  );
}

/**
 * Computes the inward-offset buildable polygon for rectangular and irregular parcels.
 */
export function computeBuildableEnvelope(
  parcelPolygon: Point2D[],
  setbacks: SiteSetbacks,
  downhillBearingDeg?: number,
): Point2D[] {
  if (parcelPolygon.length < 3) return [];
  const origSignedArea = polygonSignedArea(parcelPolygon);
  if (Math.abs(origSignedArea) < 1) return [];

  // Deduplicate tiny adjacent edges
  const clean: Point2D[] = [];
  for (const pt of parcelPolygon) {
    const prev = clean[clean.length - 1];
    if (!prev || Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) > 1e-4) {
      clean.push(pt);
    }
  }
  if (clean.length >= 2) {
    const first = clean[0]!;
    const last = clean[clean.length - 1]!;
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) <= 1e-4) {
      clean.pop();
    }
  }
  if (clean.length < 3) return [];

  const n = clean.length;
  const offsetEdges: Array<{ a: Point2D; b: Point2D; normal: Point2D }> = [];

  for (let i = 0; i < n; i++) {
    const p1 = clean[i]!;
    const p2 = clean[(i + 1) % n]!;
    const dx = p2[0] - p1[0];
    const dy = p2[1] - p1[1];
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) continue;

    // In +Y down: signedArea > 0 means CW, inward normal is [-dy/len, dx/len]
    const inNormal: Point2D =
      origSignedArea > 0 ? [-dy / len, dx / len] : [dy / len, -dx / len];
    const outNormal: Point2D = [-inNormal[0], -inNormal[1]];
    const d = classifyEdgeSetback(outNormal, setbacks, downhillBearingDeg);

    offsetEdges.push({
      a: [p1[0] + inNormal[0] * d, p1[1] + inNormal[1] * d],
      b: [p2[0] + inNormal[0] * d, p2[1] + inNormal[1] * d],
      normal: inNormal,
    });
  }

  if (offsetEdges.length < 3) {
    return centroidScaledFallback(clean, setbacks);
  }

  // Exact half-plane clipping for convex parcels prevents edge-collapse bowties
  if (isConvexPolygon(clean)) {
    let clipped = clean.map((p): Point2D => [p[0], p[1]]);
    for (const edge of offsetEdges) {
      clipped = clipPolygonAgainstHalfPlane(clipped, edge.a, edge.normal);
      if (clipped.length < 3) break;
    }
    const dedupClipped: Point2D[] = [];
    for (const p of clipped) {
      const prev = dedupClipped[dedupClipped.length - 1];
      if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1]) > 0.02) {
        dedupClipped.push(clampSitePoint(p));
      }
    }
    if (dedupClipped.length >= 2) {
      const first = dedupClipped[0]!;
      const last = dedupClipped[dedupClipped.length - 1]!;
      if (Math.hypot(first[0] - last[0], first[1] - last[1]) <= 0.02) {
        dedupClipped.pop();
      }
    }
    if (dedupClipped.length >= 3 && polygonArea(dedupClipped) >= 4) {
      return dedupClipped.slice(0, 512);
    }
    return centroidScaledFallback(clean, setbacks);
  }

  // General (non-convex) polygon: adjacent offset-line intersections with inversion guard
  const result: Point2D[] = [];
  const m = offsetEdges.length;
  for (let i = 0; i < m; i++) {
    const ePrev = offsetEdges[(i - 1 + m) % m]!;
    const eCurr = offsetEdges[i]!;
    const ix = intersectInfiniteLines(ePrev.a, ePrev.b, eCurr.a, eCurr.b);
    if (ix) {
      result.push(ix);
    } else {
      result.push([
        (ePrev.b[0] + eCurr.a[0]) / 2,
        (ePrev.b[1] + eCurr.a[1]) / 2,
      ]);
    }
  }

  const newSigned = polygonSignedArea(result);
  if (
    result.length < 3 ||
    Math.abs(newSigned) < 4 ||
    newSigned * origSignedArea <= 0
  ) {
    return centroidScaledFallback(clean, setbacks);
  }

  // Verify vertices remain inside parcel; otherwise fall back cleanly
  let outsideCount = 0;
  for (const pt of result) {
    if (!pointInPolygon(pt, clean)) outsideCount += 1;
  }
  if (outsideCount > 0) {
    return centroidScaledFallback(clean, setbacks);
  }

  return result.slice(0, 512).map(clampSitePoint);
}

/* -------------------------------------------------------------------------- */
/* Marching Squares Contour Extraction                                        */
/* -------------------------------------------------------------------------- */

function interpEdge(
  x1: number,
  y1: number,
  z1: number,
  x2: number,
  y2: number,
  z2: number,
  level: number,
): Point2D {
  const dz = z2 - z1;
  const t = Math.abs(dz) < 1e-9 ? 0.5 : clamp((level - z1) / dz, 0, 1);
  return [x1 + t * (x2 - x1), y1 + t * (y2 - y1)];
}

function chainSegments(segments: Array<[Point2D, Point2D]>): Point2D[][] {
  if (segments.length === 0) return [];
  const keyOf = (p: Point2D): string =>
    `${Math.round(p[0] * 1e4)},${Math.round(p[1] * 1e4)}`;

  const adj = new Map<string, number[]>();
  const addAdj = (k: string, idx: number) => {
    const arr = adj.get(k);
    if (arr) arr.push(idx);
    else adj.set(k, [idx]);
  };

  for (let i = 0; i < segments.length; i++) {
    const [a, b] = segments[i]!;
    addAdj(keyOf(a), i);
    addAdj(keyOf(b), i);
  }

  const used = new Uint8Array(segments.length);
  const polylines: Point2D[][] = [];

  const extendChain = (chain: Point2D[], atEnd: boolean) => {
    while (true) {
      const tip = atEnd ? chain[chain.length - 1]! : chain[0]!;
      const candidates = adj.get(keyOf(tip));
      if (!candidates) break;
      let nextSegIdx = -1;
      for (const idx of candidates) {
        if (!used[idx]) {
          nextSegIdx = idx;
          break;
        }
      }
      if (nextSegIdx < 0) break;
      used[nextSegIdx] = 1;
      const [sa, sb] = segments[nextSegIdx]!;
      const other =
        Math.hypot(sa[0] - tip[0], sa[1] - tip[1]) <=
        Math.hypot(sb[0] - tip[0], sb[1] - tip[1])
          ? sb
          : sa;
      if (atEnd) chain.push([other[0], other[1]]);
      else chain.unshift([other[0], other[1]]);
    }
  };

  // Start open endpoints (degree === 1) first so open contours chain end-to-end
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < segments.length; i++) {
      if (used[i]) continue;
      const [a, b] = segments[i]!;
      if (pass === 0) {
        const degA = adj.get(keyOf(a))?.length ?? 0;
        const degB = adj.get(keyOf(b))?.length ?? 0;
        if (degA > 1 && degB > 1) continue;
      }
      used[i] = 1;
      const chain: Point2D[] = [
        [a[0], a[1]],
        [b[0], b[1]],
      ];
      extendChain(chain, true);
      extendChain(chain, false);
      if (chain.length >= 2) {
        polylines.push(chain);
      }
    }
  }

  return polylines;
}

/**
 * Extracts minor & index contour polylines from a terrain grid via marching squares,
 * chains connected segments, applies light Douglas-Peucker simplification, and caps
 * output cleanly within schema limits (`<= 500` lines, `<= 2000` points each).
 */
export function extractContoursFromGrid(
  grid: TerrainGrid,
  minorIntervalM = 0.5,
  indexIntervalM = 2.5,
): ContourLine[] {
  const { cols, rows, minX, minY, maxX, maxY, heights } = grid;
  if (cols < 2 || rows < 2 || heights.length < cols * rows) return [];

  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const h of heights) {
    if (h !== null && Number.isFinite(h)) {
      if (h < minZ) minZ = h;
      if (h > maxZ) maxZ = h;
    }
  }
  if (!Number.isFinite(minZ) || !Number.isFinite(maxZ) || maxZ - minZ < 1e-4) {
    return [];
  }

  let interval = Math.max(0.1, minorIntervalM);
  while ((maxZ - minZ) / interval > 90) {
    interval *= 2;
  }
  const indexInterval = Math.max(interval, indexIntervalM);

  const dx = (maxX - minX) / (cols - 1);
  const dy = (maxY - minY) / (rows - 1);

  const startLevel = Math.ceil(minZ / interval) * interval;
  const endLevel = Math.floor(maxZ / interval) * interval;

  const contours: ContourLine[] = [];
  let counter = 1;

  for (let elev = startLevel; elev <= endLevel + 1e-6; elev += interval) {
    const level = round3(elev);
    const segments: Array<[Point2D, Point2D]> = [];

    for (let r = 0; r < rows - 1; r++) {
      const y0 = minY + r * dy;
      const y1 = minY + (r + 1) * dy;
      for (let c = 0; c < cols - 1; c++) {
        const z0 = heights[r * cols + c] ?? null; // top-left (x0, y0)
        const z1 = heights[r * cols + (c + 1)] ?? null; // top-right (x1, y0)
        const z2 = heights[(r + 1) * cols + (c + 1)] ?? null; // bot-right (x1, y1)
        const z3 = heights[(r + 1) * cols + c] ?? null; // bot-left (x0, y1)
        if (z0 === null || z1 === null || z2 === null || z3 === null) continue;

        const mask =
          (z0 >= level ? 8 : 0) |
          (z1 >= level ? 4 : 0) |
          (z2 >= level ? 2 : 0) |
          (z3 >= level ? 1 : 0);

        if (mask === 0 || mask === 15) continue;

        const x0 = minX + c * dx;
        const x1 = minX + (c + 1) * dx;

        // Edges: 0=top (z0-z1), 1=right (z1-z2), 2=bottom (z2-z3), 3=left (z3-z0)
        const edgePt = (e: number): Point2D => {
          switch (e) {
            case 0:
              return interpEdge(x0, y0, z0, x1, y0, z1, level);
            case 1:
              return interpEdge(x1, y0, z1, x1, y1, z2, level);
            case 2:
              return interpEdge(x1, y1, z2, x0, y1, z3, level);
            default:
              return interpEdge(x0, y1, z3, x0, y0, z0, level);
          }
        };

        const centerAbove = (z0 + z1 + z2 + z3) * 0.25 >= level;

        switch (mask) {
          case 1:
          case 14:
            segments.push([edgePt(2), edgePt(3)]);
            break;
          case 2:
          case 13:
            segments.push([edgePt(1), edgePt(2)]);
            break;
          case 3:
          case 12:
            segments.push([edgePt(1), edgePt(3)]);
            break;
          case 4:
          case 11:
            segments.push([edgePt(0), edgePt(1)]);
            break;
          case 5:
            if (centerAbove) {
              segments.push([edgePt(0), edgePt(3)]);
              segments.push([edgePt(1), edgePt(2)]);
            } else {
              segments.push([edgePt(0), edgePt(1)]);
              segments.push([edgePt(2), edgePt(3)]);
            }
            break;
          case 6:
          case 9:
            segments.push([edgePt(0), edgePt(2)]);
            break;
          case 7:
          case 8:
            segments.push([edgePt(0), edgePt(3)]);
            break;
          case 10:
            if (centerAbove) {
              segments.push([edgePt(0), edgePt(1)]);
              segments.push([edgePt(2), edgePt(3)]);
            } else {
              segments.push([edgePt(0), edgePt(3)]);
              segments.push([edgePt(1), edgePt(2)]);
            }
            break;
        }
      }
    }

    const chains = chainSegments(segments);
    const mod = Math.abs(level % indexInterval);
    const isIndex = mod < 0.02 || Math.abs(indexInterval - mod) < 0.02;

    for (const rawChain of chains) {
      let simplified = douglasPeucker(rawChain, 0.12);
      if (simplified.length > 2000) {
        simplified = decimatePoints(simplified, 2000);
      }
      if (simplified.length < 2) continue;
      contours.push({
        id: `c_${counter++}`,
        elevationM: clamp(level, -500, 5000),
        isIndex,
        points: simplified.map(clampSitePoint),
      });
    }
  }

  if (contours.length <= 500) return contours;
  // Prioritize index contours and longer polylines if capping at 500
  return [...contours]
    .sort((a, b) => {
      if (a.isIndex !== b.isIndex) return a.isIndex ? -1 : 1;
      return b.points.length - a.points.length;
    })
    .slice(0, 500);
}

/* -------------------------------------------------------------------------- */
/* Site Summary Statistics                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Computes lot area, elevation extremes, average/max slope percentage via finite
 * differences, and downhill bearing (`0=North/-Y, 90=East/+X, 180=South/+Y, 270=West/-X`).
 */
export function computeSiteStats(
  grid: TerrainGrid,
  parcelPolygon: Point2D[],
): SiteStats {
  const areaSqm = round3(polygonArea(parcelPolygon));
  const { cols, rows, minX, minY, maxX, maxY, heights } = grid;

  let minElev = Infinity;
  let maxElev = -Infinity;
  for (const h of heights) {
    if (h !== null && Number.isFinite(h)) {
      if (h < minElev) minElev = h;
      if (h > maxElev) maxElev = h;
    }
  }
  if (!Number.isFinite(minElev) || !Number.isFinite(maxElev)) {
    minElev = 0;
    maxElev = 0;
  }

  const dx = cols > 1 ? (maxX - minX) / (cols - 1) : 1;
  const dy = rows > 1 ? (maxY - minY) / (rows - 1) : 1;

  let slopeSum = 0;
  let slopeCount = 0;
  let maxSlopePct = 0;
  let sumDzDx = 0;
  let sumDzDy = 0;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const zc = heights[r * cols + c] ?? null;
      if (zc === null) continue;

      const zL = c > 0 ? (heights[r * cols + (c - 1)] ?? null) : null;
      const zR = c < cols - 1 ? (heights[r * cols + (c + 1)] ?? null) : null;
      const zU = r > 0 ? (heights[(r - 1) * cols + c] ?? null) : null;
      const zD = r < rows - 1 ? (heights[(r + 1) * cols + c] ?? null) : null;

      let dzdx = 0;
      let hasX = false;
      if (zL !== null && zR !== null) {
        dzdx = (zR - zL) / (2 * dx);
        hasX = true;
      } else if (zR !== null) {
        dzdx = (zR - zc) / dx;
        hasX = true;
      } else if (zL !== null) {
        dzdx = (zc - zL) / dx;
        hasX = true;
      }

      let dzdy = 0;
      let hasY = false;
      if (zU !== null && zD !== null) {
        dzdy = (zD - zU) / (2 * dy);
        hasY = true;
      } else if (zD !== null) {
        dzdy = (zD - zc) / dy;
        hasY = true;
      } else if (zU !== null) {
        dzdy = (zc - zU) / dy;
        hasY = true;
      }

      if (!hasX && !hasY) continue;
      const slopePct = Math.hypot(dzdx, dzdy) * 100;
      slopeSum += slopePct;
      slopeCount += 1;
      if (slopePct > maxSlopePct) maxSlopePct = slopePct;
      sumDzDx += dzdx;
      sumDzDy += dzdy;
    }
  }

  const avgSlopePct = slopeCount > 0 ? slopeSum / slopeCount : 0;
  let downhillBearingDeg = 180;
  if (slopeCount > 0) {
    const downX = -sumDzDx / slopeCount;
    const downY = -sumDzDy / slopeCount;
    if (Math.hypot(downX, downY) > 1e-6) {
      // 0 = North (-Y), 90 = East (+X), 180 = South (+Y), 270 = West (-X)
      const rad = Math.atan2(downX, -downY);
      downhillBearingDeg = ((rad * 180) / Math.PI + 360) % 360;
    }
  }

  return {
    areaSqm,
    minElevM: round3(minElev),
    maxElevM: round3(maxElev),
    reliefM: round3(Math.max(0, maxElev - minElev)),
    avgSlopePct: round3(avgSlopePct),
    maxSlopePct: round3(maxSlopePct),
    downhillBearingDeg: round3(downhillBearingDeg),
  };
}

/* -------------------------------------------------------------------------- */
/* Deterministic Procedural Playground Terrain                                */
/* -------------------------------------------------------------------------- */

function hashStringSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function makeMulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

function makeValueNoise2D(seed: number): (x: number, y: number) => number {
  const rand = makeMulberry32(seed);
  const perm = new Uint8Array(512);
  const vals = new Float64Array(256);
  for (let i = 0; i < 256; i++) {
    perm[i] = i;
    vals[i] = rand() * 2 - 1;
  }
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = perm[i]!;
    perm[i] = perm[j]!;
    perm[j] = tmp;
  }
  for (let i = 0; i < 256; i++) perm[i + 256] = perm[i]!;

  const gridVal = (ix: number, iy: number): number => {
    const px = perm[(ix & 255) + (perm[iy & 255] ?? 0)] ?? 0;
    return vals[px] ?? 0;
  };

  return (x: number, y: number): number => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = smoothstep(x - ix);
    const fy = smoothstep(y - iy);
    const v00 = gridVal(ix, iy);
    const v10 = gridVal(ix + 1, iy);
    const v01 = gridVal(ix, iy + 1);
    const v11 = gridVal(ix + 1, iy + 1);
    const top = v00 * (1 - fx) + v10 * fx;
    const bot = v01 * (1 - fx) + v11 * fx;
    return top * (1 - fy) + bot * fy;
  };
}

interface PresetDefaults {
  name: string;
  widthM: number;
  depthM: number;
  slopePct: number;
  slopeBearingDeg: number;
  roughness: number;
  setbacks: SiteSetbacks;
}

const PRESET_DEFAULTS: Record<SitePresetId, PresetDefaults> = {
  'flat-lot': {
    name: 'Suburban Flat Lot',
    widthM: 28,
    depthM: 24,
    slopePct: 1.5,
    slopeBearingDeg: 180,
    roughness: 0.08,
    setbacks: { frontM: 6, rearM: 4, sideLeftM: 3, sideRightM: 3, cliffBufferM: 0 },
  },
  'gentle-hillside': {
    name: 'Gentle Hillside Parcel',
    widthM: 34,
    depthM: 28,
    slopePct: 12,
    slopeBearingDeg: 180,
    roughness: 0.25,
    setbacks: { frontM: 6, rearM: 4.5, sideLeftM: 3, sideRightM: 3, cliffBufferM: 0 },
  },
  'coastal-bluff': {
    name: 'Coastal Bluff Overlook',
    widthM: 36,
    depthM: 30,
    slopePct: 22,
    slopeBearingDeg: 180,
    roughness: 0.35,
    setbacks: { frontM: 6, rearM: 4.5, sideLeftM: 3, sideRightM: 3, cliffBufferM: 6.5 },
  },
  'terraced-ridge': {
    name: 'Terraced Ridge Lot',
    widthM: 38,
    depthM: 30,
    slopePct: 16,
    slopeBearingDeg: 135,
    roughness: 0.3,
    setbacks: { frontM: 6, rearM: 5, sideLeftM: 3.5, sideRightM: 3.5, cliffBufferM: 3 },
  },
};

/**
 * Generates a deterministic seeded procedural topography site for sandbox design & testing.
 */
export function generatePlaygroundSite(
  presetId: SitePresetId,
  params?: {
    widthM?: number;
    depthM?: number;
    slopePct?: number;
    slopeBearingDeg?: number;
    roughness?: number;
    name?: string;
  },
): SiteTopography {
  const base = PRESET_DEFAULTS[presetId];
  const widthM = clamp(params?.widthM ?? base.widthM, 14, 200);
  const depthM = clamp(params?.depthM ?? base.depthM, 14, 200);
  const slopePct = clamp(params?.slopePct ?? base.slopePct, 0, 80);
  const slopeBearingDeg = ((params?.slopeBearingDeg ?? base.slopeBearingDeg) % 360 + 360) % 360;
  const roughness = clamp(params?.roughness ?? base.roughness, 0, 2.5);
  const name = params?.name?.trim() || base.name;

  const hw = widthM / 2;
  const hd = depthM / 2;
  const margin = 4;
  const minX = round3(-hw - margin);
  const maxX = round3(hw + margin);
  const minY = round3(-hd - margin);
  const maxY = round3(hd + margin);

  const cols = 64;
  const rows = 48;
  const dx = (maxX - minX) / (cols - 1);
  const dy = (maxY - minY) / (rows - 1);

  const seed = hashStringSeed(
    `${presetId}:${widthM}:${depthM}:${slopePct}:${slopeBearingDeg}:${roughness}`,
  );
  const noise = makeValueNoise2D(seed);

  // Downhill unit vector (0=North/-Y, 90=East/+X, 180=South/+Y, 270=West/-X)
  const rad = (slopeBearingDeg * Math.PI) / 180;
  const dhx = Math.sin(rad);
  const dhy = -Math.cos(rad);
  const slopeRatio = slopePct / 100;

  const rawHeights: number[] = new Array(cols * rows);
  let minRawZ = Infinity;

  for (let r = 0; r < rows; r++) {
    const y = minY + r * dy;
    for (let c = 0; c < cols; c++) {
      const x = minX + c * dx;
      // Distance along upslope direction (-dh)
      const upslopeDist = -(x * dhx + y * dhy);
      let z = upslopeDist * slopeRatio;

      // Preset-specific landform character
      if (presetId === 'coastal-bluff') {
        const downDist = -upslopeDist;
        if (downDist > hd * 0.45) {
          const dropT = (downDist - hd * 0.45) / (hd * 0.55 + margin);
          z -= dropT * dropT * slopeRatio * depthM * 0.42;
        }
      } else if (presetId === 'terraced-ridge') {
        const benchPeriod = 7.5;
        const phase = upslopeDist / benchPeriod;
        const benchWave = Math.sin(phase * Math.PI * 2) * 0.28 * slopeRatio * benchPeriod;
        z += benchWave;
      } else if (presetId === 'gentle-hillside') {
        // Subtle lateral crown across parcel
        const perp = -x * dhy + y * dhx;
        z += (1 - clamp((perp * perp) / (hw * hw + 1), 0, 1)) * 0.35;
      }

      // Multi-octave organic fBm micro-relief
      const fbm =
        noise(x * 0.08 + 11.3, y * 0.08 - 4.7) * 0.65 +
        noise(x * 0.21 - 3.1, y * 0.21 + 9.2) * 0.35;
      z += fbm * roughness;

      rawHeights[r * cols + c] = z;
      if (z < minRawZ) minRawZ = z;
    }
  }

  const heights: number[] = rawHeights.map((z) => round3(z - minRawZ));

  const grid: TerrainGrid = {
    cols,
    rows,
    minX,
    minY,
    maxX,
    maxY,
    heights,
  };

  const parcelPolygon: Point2D[] =
    presetId === 'coastal-bluff'
      ? [
          clampSitePoint([-hw, -hd]),
          clampSitePoint([hw, -hd]),
          clampSitePoint([hw, hd * 0.85]),
          clampSitePoint([hw * 0.35, hd]),
          clampSitePoint([-hw * 0.45, hd * 0.96]),
          clampSitePoint([-hw, hd * 0.82]),
        ]
      : [
          clampSitePoint([-hw, -hd]),
          clampSitePoint([hw, -hd]),
          clampSitePoint([hw, hd]),
          clampSitePoint([-hw, hd]),
        ];

  const stats = computeSiteStats(grid, parcelPolygon);
  const setbacks: SiteSetbacks = { ...base.setbacks };
  const buildablePolygon = computeBuildableEnvelope(
    parcelPolygon,
    setbacks,
    stats.downhillBearingDeg,
  );

  const minorInterval = stats.reliefM > 10 ? 1.0 : 0.5;
  const indexInterval = stats.reliefM > 10 ? 5.0 : 2.5;
  const contours = extractContoursFromGrid(grid, minorInterval, indexInterval);

  // Place access road strip along the upslope/front edge
  const upDist = hd + 2.2;
  const tangentX = -dhy;
  const tangentY = dhx;
  const roadHalfSpan = Math.max(hw, hd) + 3;
  const roadCenterX = -dhx * upDist;
  const roadCenterY = -dhy * upDist;
  const roadLineA: Point2D[] = [
    clampSitePoint([roadCenterX - tangentX * roadHalfSpan, roadCenterY - tangentY * roadHalfSpan]),
    clampSitePoint([roadCenterX + tangentX * roadHalfSpan, roadCenterY + tangentY * roadHalfSpan]),
  ];
  const roadOffset = 3.2;
  const roadLineB: Point2D[] = [
    clampSitePoint([
      roadLineA[0]![0] - dhx * roadOffset,
      roadLineA[0]![1] - dhy * roadOffset,
    ]),
    clampSitePoint([
      roadLineA[1]![0] - dhx * roadOffset,
      roadLineA[1]![1] - dhy * roadOffset,
    ]),
  ];

  const centerTarget = buildablePolygon.length >= 3 ? buildablePolygon : parcelPolygon;
  const [pcx, pcy] = polygonCentroid(centerTarget);
  const centerZ = sampleTerrainHeight(grid, pcx, pcy) ?? stats.minElevM;

  const placement: BuildingPlacement = {
    offsetX: round3(pcx),
    offsetY: round3(pcy),
    rotationDeg: 0,
    padElevationM: round3(centerZ),
  };

  return {
    id: `site_${presetId}`,
    name,
    sourceKind: 'playground',
    presetId,
    sourceUnits: 'm',
    northAngleDeg: 0,
    datumElevationM: 0,
    bounds: { minX, minY, maxX, maxY },
    grid,
    parcelPolygon,
    roadPolylines: [roadLineA, roadLineB],
    contours,
    setbacks,
    buildablePolygon,
    placement,
    stats,
  };
}

/* -------------------------------------------------------------------------- */
/* Unified CAD (.dwg / .dxf) -> SiteTopography Pipeline                       */
/* -------------------------------------------------------------------------- */

function computeMedianAndSpread(values: number[]): { median: number; spread: number } {
  if (values.length === 0) return { median: 0, spread: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 1
      ? sorted[mid]!
      : (sorted[mid - 1]! + sorted[mid]!) * 0.5;

  const q1 = sorted[Math.floor(sorted.length * 0.25)] ?? median;
  const q3 = sorted[Math.floor(sorted.length * 0.75)] ?? median;
  const iqr = Math.abs(q3 - q1);

  const absDevs = sorted.map((v) => Math.abs(v - median)).sort((a, b) => a - b);
  const madRaw =
    absDevs.length % 2 === 1
      ? absDevs[Math.floor(absDevs.length / 2)]!
      : ((absDevs[Math.floor(absDevs.length / 2) - 1] ?? 0) +
          (absDevs[Math.floor(absDevs.length / 2)] ?? 0)) *
        0.5;
  const mad = madRaw * 1.4826;

  return { median, spread: Math.max(iqr, mad) };
}

function rasterizeFacesToGrid(
  triangles: Array<[[number, number, number], [number, number, number], [number, number, number]]>,
  cols: number,
  rows: number,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
): Array<number | null> {
  const heights: Array<number | null> = new Array(cols * rows).fill(null);
  const dx = cols > 1 ? (maxX - minX) / (cols - 1) : 1;
  const dy = rows > 1 ? (maxY - minY) / (rows - 1) : 1;

  for (const [a, b, c] of triangles) {
    const triMinX = Math.min(a[0], b[0], c[0]);
    const triMaxX = Math.max(a[0], b[0], c[0]);
    const triMinY = Math.min(a[1], b[1], c[1]);
    const triMaxY = Math.max(a[1], b[1], c[1]);

    const c0 = Math.max(0, Math.floor((triMinX - minX) / dx));
    const c1 = Math.min(cols - 1, Math.ceil((triMaxX - minX) / dx));
    const r0 = Math.max(0, Math.floor((triMinY - minY) / dy));
    const r1 = Math.min(rows - 1, Math.ceil((triMaxY - minY) / dy));

    const v0x = b[0] - a[0];
    const v0y = b[1] - a[1];
    const v1x = c[0] - a[0];
    const v1y = c[1] - a[1];
    const denom = v0x * v1y - v1x * v0y;
    if (Math.abs(denom) < 1e-9) continue;

    for (let r = r0; r <= r1; r++) {
      const py = minY + r * dy;
      for (let col = c0; col <= c1; col++) {
        const px = minX + col * dx;
        const v2x = px - a[0];
        const v2y = py - a[1];
        const u = (v2x * v1y - v1x * v2y) / denom;
        const v = (v0x * v2y - v2x * v0y) / denom;
        if (u >= -1e-4 && v >= -1e-4 && u + v <= 1 + 1e-4) {
          const w = 1 - u - v;
          const z = w * a[2] + u * b[2] + v * c[2];
          heights[r * cols + col] = round3(clamp(z, -500, 5000));
        }
      }
    }
  }

  // Fill tiny 1-cell gaps inside TIN via neighbor average
  const snapshot = [...heights];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (snapshot[r * cols + c] !== null) continue;
      let sum = 0;
      let count = 0;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          if (dr === 0 && dc === 0) continue;
          const rr = r + dr;
          const cc = c + dc;
          if (rr < 0 || rr >= rows || cc < 0 || cc >= cols) continue;
          const val = snapshot[rr * cols + cc] ?? null;
          if (val !== null) {
            sum += val;
            count += 1;
          }
        }
      }
      if (count >= 3) {
        heights[r * cols + c] = round3(sum / count);
      }
    }
  }

  return heights;
}

function expandHull(hull: Point2D[], margin: number): Point2D[] {
  if (hull.length < 3) return hull;
  const [cx, cy] = polygonCentroid(hull);
  return hull.map(([x, y]) => {
    const dx = x - cx;
    const dy = y - cy;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) return [x, y];
    return [x + (dx / len) * margin, y + (dy / len) * margin];
  });
}

function idwInterpolateToGrid(
  samples: Array<[number, number, number]>,
  cols: number,
  rows: number,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
): Array<number | null> {
  const heights: Array<number | null> = new Array(cols * rows).fill(null);
  if (samples.length === 0) return heights;

  // Subsample cleanly if survey has thousands of contour vertices
  let pts = samples;
  const maxSamples = 1200;
  if (pts.length > maxSamples) {
    const step = pts.length / maxSamples;
    const sub: Array<[number, number, number]> = [];
    for (let i = 0; i < maxSamples; i++) {
      const p = pts[Math.floor(i * step)];
      if (p) sub.push(p);
    }
    pts = sub;
  }

  const dx = cols > 1 ? (maxX - minX) / (cols - 1) : 1;
  const dy = rows > 1 ? (maxY - minY) / (rows - 1) : 1;
  const hull = convexHull2D(pts.map(([x, y]) => [x, y]));
  const expandedHull = expandHull(hull, Math.max(dx, dy) * 1.25);
  const kNearest = Math.min(8, pts.length);

  for (let r = 0; r < rows; r++) {
    const py = minY + r * dy;
    for (let c = 0; c < cols; c++) {
      const px = minX + c * dx;
      if (expandedHull.length >= 3 && !pointInPolygon([px, py], expandedHull)) {
        continue;
      }

      // Find k nearest samples
      const nearest: Array<{ d2: number; z: number }> = [];
      let exactZ: number | null = null;
      for (const [sx, sy, sz] of pts) {
        const d2 = (px - sx) * (px - sx) + (py - sy) * (py - sy);
        if (d2 < 1e-8) {
          exactZ = sz;
          break;
        }
        if (nearest.length < kNearest) {
          nearest.push({ d2, z: sz });
          if (nearest.length === kNearest) {
            nearest.sort((a, b) => a.d2 - b.d2);
          }
        } else if (d2 < nearest[kNearest - 1]!.d2) {
          nearest[kNearest - 1] = { d2, z: sz };
          nearest.sort((a, b) => a.d2 - b.d2);
        }
      }

      if (exactZ !== null) {
        heights[r * cols + c] = round3(clamp(exactZ, -500, 5000));
        continue;
      }

      let sumW = 0;
      let sumZW = 0;
      for (const item of nearest) {
        const w = 1 / item.d2;
        sumW += w;
        sumZW += w * item.z;
      }
      if (sumW > 0) {
        heights[r * cols + c] = round3(clamp(sumZW / sumW, -500, 5000));
      }
    }
  }

  return heights;
}

/**
 * Unified CAD (`.dwg` and `.dxf`) to `SiteTopography` builder.
 */
export function buildSiteFromCadEntities(
  cad: ParsedCadDrawing,
  options: BuildSiteOptions,
): SiteTopography {
  const unitScale = options.units === 'ft' ? 0.3048 : 1;
  const cols = clamp(Math.round(options.cols ?? 72), 16, 200);
  const rows = clamp(Math.round(options.rows ?? 52), 16, 200);

  const roleOf = (layer: string): CadLayerRole =>
    options.layerRoles[layer] ?? 'ignore';

  // Step 2: Gather raw geometry by role
  const terrainFaces: CadFace[] = [];
  const terrainPolys: CadPolyline[] = [];
  const terrainPoints: CadPoint[] = [];
  const contourPolys: CadPolyline[] = [];
  const contourPoints: CadPoint[] = [];
  const boundaryPolys: CadPolyline[] = [];
  const roadPolys: CadPolyline[] = [];

  for (const f of cad.faces) {
    if (roleOf(f.layer) === 'terrain') terrainFaces.push(f);
  }
  for (const p of cad.polylines) {
    const r = roleOf(p.layer);
    if (r === 'terrain') terrainPolys.push(p);
    else if (r === 'contours') contourPolys.push(p);
    else if (r === 'boundary') boundaryPolys.push(p);
    else if (r === 'road') roadPolys.push(p);
  }
  for (const pt of cad.points) {
    const r = roleOf(pt.layer);
    if (r === 'terrain') terrainPoints.push(pt);
    else if (r === 'contours') contourPoints.push(pt);
  }

  // Step 3: Robust Z outlier filter (in meters)
  const rawNonZeroZM: number[] = [];
  const collectZ = (zRaw: number) => {
    if (Number.isFinite(zRaw) && Math.abs(zRaw) > 1e-6) {
      rawNonZeroZM.push(zRaw * unitScale);
    }
  };
  for (const f of terrainFaces) {
    for (const c of f.corners) collectZ(c[2]);
  }
  for (const p of terrainPolys) {
    for (const pt of p.points) collectZ(pt[2]);
  }
  for (const pt of terrainPoints) collectZ(pt.z);
  for (const p of contourPolys) {
    for (const pt of p.points) collectZ(pt[2]);
  }
  for (const pt of contourPoints) collectZ(pt.z);

  const { median: medianZM, spread: spreadM } = computeMedianAndSpread(rawNonZeroZM);
  const outlierTolM = Math.max(50, 4 * spreadM);
  const hasNonZeroTerrainZ = rawNonZeroZM.length > 0;

  const isValidZ = (zRaw: number): boolean => {
    if (!Number.isFinite(zRaw)) return false;
    const zM = zRaw * unitScale;
    // Reject stray 0-elevation points when real survey sits > 5m away from 0
    if (hasNonZeroTerrainZ && Math.abs(zRaw) <= 1e-6 && Math.abs(medianZM) > 5) {
      return false;
    }
    if (hasNonZeroTerrainZ && Math.abs(zM - medianZM) > outlierTolM) {
      return false;
    }
    return true;
  };

  // Collect cleaned Z values to find datum minZ
  const cleanedZRaw: number[] = [];
  const xyForCentroid: Array<[number, number]> = [];

  for (const f of terrainFaces) {
    const faceOk = f.corners.every((c) => Number.isFinite(c[0]) && Number.isFinite(c[1]) && isValidZ(c[2]));
    if (!faceOk) continue;
    for (const c of f.corners) {
      cleanedZRaw.push(c[2]);
      xyForCentroid.push([c[0], c[1]]);
    }
  }
  for (const p of terrainPolys) {
    for (const pt of p.points) {
      if (Number.isFinite(pt[0]) && Number.isFinite(pt[1])) {
        xyForCentroid.push([pt[0], pt[1]]);
        if (isValidZ(pt[2])) cleanedZRaw.push(pt[2]);
      }
    }
  }
  for (const pt of terrainPoints) {
    if (Number.isFinite(pt.x) && Number.isFinite(pt.y)) {
      xyForCentroid.push([pt.x, pt.y]);
      if (isValidZ(pt.z)) cleanedZRaw.push(pt.z);
    }
  }
  for (const p of boundaryPolys) {
    for (const pt of p.points) {
      if (Number.isFinite(pt[0]) && Number.isFinite(pt[1])) {
        xyForCentroid.push([pt[0], pt[1]]);
      }
    }
  }
  for (const p of contourPolys) {
    for (const pt of p.points) {
      if (Number.isFinite(pt[0]) && Number.isFinite(pt[1]) && isValidZ(pt[2])) {
        cleanedZRaw.push(pt[2]);
        if (xyForCentroid.length < 5000) xyForCentroid.push([pt[0], pt[1]]);
      }
    }
  }
  for (const pt of contourPoints) {
    if (Number.isFinite(pt.x) && Number.isFinite(pt.y) && isValidZ(pt.z)) {
      cleanedZRaw.push(pt.z);
      if (xyForCentroid.length < 5000) xyForCentroid.push([pt.x, pt.y]);
    }
  }

  let minZRaw = 0;
  if (cleanedZRaw.length > 0) {
    minZRaw = Infinity;
    for (const z of cleanedZRaw) {
      if (z < minZRaw) minZRaw = z;
    }
  }

  // Step 4: Centroid (cx, cy) via bounding-box center of terrain/boundary XY
  let cx = 0;
  let cy = 0;
  if (xyForCentroid.length > 0) {
    let xMin = Infinity;
    let xMax = -Infinity;
    let yMin = Infinity;
    let yMax = -Infinity;
    for (const [x, y] of xyForCentroid) {
      if (x < xMin) xMin = x;
      if (x > xMax) xMax = x;
      if (y < yMin) yMin = y;
      if (y > yMax) yMax = y;
    }
    cx = (xMin + xMax) * 0.5;
    cy = (yMin + yMax) * 0.5;
  }

  // Step 5: Exact CAD -> Plinth Polarity Mapping
  // x = (cadX - cx) * unitScale
  // y = -(cadY - cy) * unitScale   (North UP in Plinth +Y down)
  // z = (cadZ - minZ) * unitScale
  const mapXY = (cadX: number, cadY: number): Point2D => [
    clampSiteCoord((cadX - cx) * unitScale),
    clampSiteCoord(-(cadY - cy) * unitScale),
  ];
  const mapZ = (cadZ: number): number => round3((cadZ - minZRaw) * unitScale);

  // Build cleaned triangles and fallback IDW samples
  const triangles: Array<
    [[number, number, number], [number, number, number], [number, number, number]]
  > = [];
  const idwSamples: Array<[number, number, number]> = [];
  const allValidXY: Point2D[] = [];

  for (const f of terrainFaces) {
    if (f.corners.length < 3) continue;
    const valid = f.corners.every(
      (c) => Number.isFinite(c[0]) && Number.isFinite(c[1]) && isValidZ(c[2]),
    );
    if (!valid) continue;
    const pts = f.corners.map((c): [number, number, number] => {
      const [px, py] = mapXY(c[0], c[1]);
      allValidXY.push([px, py]);
      return [px, py, mapZ(c[2])];
    });
    triangles.push([pts[0]!, pts[1]!, pts[2]!]);
    if (pts.length >= 4) {
      const c2 = pts[2]!;
      const c3 = pts[3]!;
      const c0 = pts[0]!;
      const sameAs2 = Math.hypot(c3[0] - c2[0], c3[1] - c2[1]) < 1e-4;
      const sameAs0 = Math.hypot(c3[0] - c0[0], c3[1] - c0[1]) < 1e-4;
      if (!sameAs2 && !sameAs0) {
        triangles.push([pts[0]!, pts[2]!, pts[3]!]);
      }
    }
  }

  for (const p of terrainPolys) {
    for (const pt of p.points) {
      if (!Number.isFinite(pt[0]) || !Number.isFinite(pt[1]) || !isValidZ(pt[2])) continue;
      const [px, py] = mapXY(pt[0], pt[1]);
      allValidXY.push([px, py]);
      idwSamples.push([px, py, mapZ(pt[2])]);
    }
  }
  for (const pt of terrainPoints) {
    if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y) || !isValidZ(pt.z)) continue;
    const [px, py] = mapXY(pt.x, pt.y);
    allValidXY.push([px, py]);
    idwSamples.push([px, py, mapZ(pt.z)]);
  }
  for (const p of contourPolys) {
    for (const pt of p.points) {
      if (!Number.isFinite(pt[0]) || !Number.isFinite(pt[1]) || !isValidZ(pt[2])) continue;
      const [px, py] = mapXY(pt[0], pt[1]);
      allValidXY.push([px, py]);
      idwSamples.push([px, py, mapZ(pt[2])]);
    }
  }
  for (const pt of contourPoints) {
    if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y) || !isValidZ(pt.z)) continue;
    const [px, py] = mapXY(pt.x, pt.y);
    allValidXY.push([px, py]);
    idwSamples.push([px, py, mapZ(pt.z)]);
  }

  // Boundary polygons in Plinth coordinates
  const mappedBoundaryPolys: Point2D[][] = [];
  const boundaryEndpoints: Point2D[] = [];
  for (const bp of boundaryPolys) {
    const mapped = bp.points
      .filter((pt) => Number.isFinite(pt[0]) && Number.isFinite(pt[1]))
      .map((pt) => mapXY(pt[0], pt[1]));
    for (const pt of mapped) {
      allValidXY.push(pt);
      boundaryEndpoints.push(pt);
    }
    if (mapped.length >= 3) {
      mappedBoundaryPolys.push(mapped);
    }
  }

  // Determine overall site bounds
  let minX = -20;
  let maxX = 20;
  let minY = -20;
  let maxY = 20;
  if (allValidXY.length > 0) {
    const b = polygonBounds(allValidXY);
    const padX = Math.max(2, b.width * 0.05);
    const padY = Math.max(2, b.height * 0.05);
    minX = clampSiteCoord(b.minX - padX);
    maxX = clampSiteCoord(b.maxX + padX);
    minY = clampSiteCoord(b.minY - padY);
    maxY = clampSiteCoord(b.maxY + padY);
  }
  if (maxX - minX < 4) {
    minX -= 2;
    maxX += 2;
  }
  if (maxY - minY < 4) {
    minY -= 2;
    maxY += 2;
  }

  // Step 6: Rasterize 3DFACE triangles, or fall back to IDW
  let heights: Array<number | null> =
    triangles.length > 0
      ? rasterizeFacesToGrid(triangles, cols, rows, minX, minY, maxX, maxY)
      : new Array<number | null>(cols * rows).fill(null);

  const validFaceCells = heights.reduce<number>(
    (acc, v) => acc + (v !== null ? 1 : 0),
    0,
  );
  if (validFaceCells < 4 && idwSamples.length > 0) {
    heights = idwInterpolateToGrid(idwSamples, cols, rows, minX, minY, maxX, maxY);
  }

  // Ensure at least a flat datum grid if drawing had only 2D boundary lines with no Z
  const finalValidCells = heights.reduce<number>(
    (acc, v) => acc + (v !== null ? 1 : 0),
    0,
  );
  if (finalValidCells < 4) {
    heights = new Array<number | null>(cols * rows).fill(0);
  }

  const grid: TerrainGrid = {
    cols,
    rows,
    minX,
    minY,
    maxX,
    maxY,
    heights,
  };

  // Step 7: Derive parcelPolygon
  let parcelPolygon: Point2D[] = [];
  const closedBoundary = boundaryPolys
    .filter((bp) => bp.closed && bp.points.length >= 3)
    .map((bp) =>
      bp.points
        .filter((pt) => Number.isFinite(pt[0]) && Number.isFinite(pt[1]))
        .map((pt) => mapXY(pt[0], pt[1])),
    )
    .filter((poly) => poly.length >= 3);

  const boundaryCandidates =
    closedBoundary.length > 0 ? closedBoundary : mappedBoundaryPolys;

  if (boundaryCandidates.length > 0) {
    let bestPoly = boundaryCandidates[0]!;
    let bestArea = polygonArea(bestPoly);
    for (let i = 1; i < boundaryCandidates.length; i++) {
      const candidate = boundaryCandidates[i]!;
      const area = polygonArea(candidate);
      if (area > bestArea) {
        bestArea = area;
        bestPoly = candidate;
      }
    }
    parcelPolygon = simplifyClosedPolygon(bestPoly, 200, 0.05);
  } else if (boundaryEndpoints.length >= 3) {
    const hull = convexHull2D(boundaryEndpoints);
    if (hull.length >= 3) {
      parcelPolygon = simplifyClosedPolygon(hull, 200, 0.05);
    }
  }

  if (parcelPolygon.length < 3) {
    const hullPts: Point2D[] = [];
    const dx = (maxX - minX) / (cols - 1);
    const dy = (maxY - minY) / (rows - 1);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (heights[r * cols + c] !== null) {
          hullPts.push([minX + c * dx, minY + r * dy]);
        }
      }
    }
    const hull = convexHull2D(hullPts.length >= 3 ? hullPts : allValidXY);
    parcelPolygon = simplifyClosedPolygon(
      hull.length >= 3
        ? hull
        : [
            [minX, minY],
            [maxX, minY],
            [maxX, maxY],
            [minX, maxY],
          ],
      200,
      0.1,
    );
  }

  // Step 8: Derive contours
  const contours: ContourLine[] = [];
  let cId = 1;
  for (const cp of contourPolys) {
    const validPts = cp.points.filter(
      (pt) => Number.isFinite(pt[0]) && Number.isFinite(pt[1]) && isValidZ(pt[2]),
    );
    if (validPts.length < 2) continue;

    const zList = validPts.map((pt) => pt[2]);
    const avgZRaw = zList.reduce((a, b) => a + b, 0) / zList.length;
    const rawZM = avgZRaw * unitScale;
    const relZM = mapZ(avgZRaw);

    let mappedPts = validPts.map((pt) => mapXY(pt[0], pt[1]));
    if (cp.closed && mappedPts.length >= 3) {
      mappedPts.push([mappedPts[0]![0], mappedPts[0]![1]]);
    }
    mappedPts = douglasPeucker(mappedPts, 0.1);
    if (mappedPts.length > 2000) {
      mappedPts = decimatePoints(mappedPts, 2000);
    }
    if (mappedPts.length < 2) continue;

    const modRaw = Math.abs(rawZM % 5);
    const modRel = Math.abs(relZM % 5);
    const isIndex =
      modRaw < 0.02 ||
      Math.abs(5 - modRaw) < 0.02 ||
      modRel < 0.02 ||
      Math.abs(5 - modRel) < 0.02 ||
      /idx|index|maj/i.test(cp.layer);

    contours.push({
      id: `c_${cId++}`,
      elevationM: clamp(relZM, -500, 5000),
      isIndex,
      points: mappedPts.map(clampSitePoint),
    });
  }

  let finalContours: ContourLine[];
  if (contours.length > 0) {
    finalContours =
      contours.length <= 500
        ? contours
        : [...contours]
            .sort((a, b) => {
              if (a.isIndex !== b.isIndex) return a.isIndex ? -1 : 1;
              return b.points.length - a.points.length;
            })
            .slice(0, 500);
  } else {
    finalContours = extractContoursFromGrid(grid);
  }

  // Step 9: Decimate road polylines
  const roadPolylines: Point2D[][] = [];
  for (const rp of roadPolys) {
    if (roadPolylines.length >= 200) break;
    const mapped = rp.points
      .filter((pt) => Number.isFinite(pt[0]) && Number.isFinite(pt[1]))
      .map((pt) => mapXY(pt[0], pt[1]));
    if (mapped.length < 2) continue;
    let simplified = douglasPeucker(mapped, 0.12);
    if (simplified.length > 500) {
      simplified = decimatePoints(simplified, 500);
    }
    if (simplified.length >= 2) {
      roadPolylines.push(simplified.map(clampSitePoint));
    }
  }

  const stats = computeSiteStats(grid, parcelPolygon);
  const setbacks: SiteSetbacks = {
    ...DEFAULT_SETBACKS,
    ...options.setbacks,
  };
  const buildablePolygon = computeBuildableEnvelope(
    parcelPolygon,
    setbacks,
    stats.downhillBearingDeg,
  );

  const centerTarget = buildablePolygon.length >= 3 ? buildablePolygon : parcelPolygon;
  const [pcx, pcy] = polygonCentroid(centerTarget);
  const padZ = sampleTerrainHeight(grid, pcx, pcy) ?? stats.minElevM;

  const baseName =
    options.name?.trim() ||
    cad.fileName.replace(/\.(dwg|dxf)$/i, '').trim() ||
    'Surveyed Site';

  return {
    id: createEntityId('site'),
    name: baseName.slice(0, 120),
    sourceKind: options.sourceKind,
    sourceUnits: options.units,
    northAngleDeg: 0,
    datumElevationM: round3(clamp(minZRaw * unitScale, -500, 9000)),
    originOffset: [round3(cx), round3(cy)],
    bounds: { minX, minY, maxX, maxY },
    grid,
    parcelPolygon,
    ...(roadPolylines.length > 0 ? { roadPolylines } : {}),
    contours: finalContours,
    setbacks,
    buildablePolygon,
    placement: {
      offsetX: round3(pcx),
      offsetY: round3(pcy),
      rotationDeg: 0,
      padElevationM: round3(padZ),
    },
    stats,
  };
}
