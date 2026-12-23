import {
  createEntityId,
  type Opening,
  type PlinthPlan,
  type Point2D,
  type WallSegment,
} from '../schema/plan';

export interface Bounds2D {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
}

export function roundCoord(val: number, decimals = 6): number {
  const factor = 10 ** decimals;
  return Math.round(val * factor) / factor;
}

export function segmentLength(a: Point2D, b: Point2D): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

export function pointsEqual(a: Point2D, b: Point2D, eps = 1e-4): boolean {
  return Math.hypot(a[0] - b[0], a[1] - b[1]) <= eps;
}

export function pointToSegmentDistance(
  p: Point2D,
  a: Point2D,
  b: Point2D,
): { distance: number; t: number; closest: Point2D } {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-12) {
    const closest: Point2D = [a[0], a[1]];
    return {
      distance: Math.hypot(p[0] - a[0], p[1] - a[1]),
      t: 0,
      closest,
    };
  }
  const rawT = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lenSq;
  const t = Math.max(0, Math.min(1, rawT));
  const closest: Point2D = [a[0] + t * dx, a[1] + t * dy];
  return {
    distance: Math.hypot(p[0] - closest[0], p[1] - closest[1]),
    t,
    closest,
  };
}

/**
 * Compute intersection point of closed segments [a, b] and [c, d].
 * Returns null if segments are parallel, collinear, or do not intersect.
 */
export function segmentIntersection(
  a: Point2D,
  b: Point2D,
  c: Point2D,
  d: Point2D,
): Point2D | null {
  const rx = b[0] - a[0];
  const ry = b[1] - a[1];
  const sx = d[0] - c[0];
  const sy = d[1] - c[1];

  const denom = rx * sy - ry * sx;
  if (Math.abs(denom) < 1e-9) {
    return null;
  }

  const qpx = c[0] - a[0];
  const qpy = c[1] - a[1];

  const t = (qpx * sy - qpy * sx) / denom;
  const u = (qpx * ry - qpy * rx) / denom;

  const eps = 1e-6;
  if (t < -eps || t > 1 + eps || u < -eps || u > 1 + eps) {
    return null;
  }

  const tc = Math.max(0, Math.min(1, t));
  return [roundCoord(a[0] + tc * rx), roundCoord(a[1] + tc * ry)];
}

/**
 * Split a wall segment at an interior point, returning two sequential wall segments.
 * Returns null if the split point is too far from the wall or too close to either endpoint.
 */
export function splitWallAtPoint(
  wall: WallSegment,
  point: Point2D,
  idFactory: (prefix: string) => string = createEntityId,
): [WallSegment, WallSegment] | null {
  const proj = pointToSegmentDistance(point, wall.start, wall.end);
  const maxDist = Math.max(0.35, wall.thicknessM * 1.5);
  if (proj.distance > maxDist) return null;

  const splitPt: Point2D = [
    roundCoord(proj.closest[0]),
    roundCoord(proj.closest[1]),
  ];

  const lenA = segmentLength(wall.start, splitPt);
  const lenB = segmentLength(splitPt, wall.end);
  if (lenA < 0.05 || lenB < 0.05) return null;

  const first: WallSegment = {
    ...wall,
    id: idFactory('wall'),
    start: [wall.start[0], wall.start[1]],
    end: splitPt,
  };
  const second: WallSegment = {
    ...wall,
    id: idFactory('wall'),
    start: [splitPt[0], splitPt[1]],
    end: [wall.end[0], wall.end[1]],
  };
  return [first, second];
}

export function openingWorldEndpoints(
  wall: WallSegment,
  opening: Opening,
): {
  start: Point2D;
  end: Point2D;
  center: Point2D;
  dir: Point2D;
  normal: Point2D;
} {
  const len = segmentLength(wall.start, wall.end);
  const dir: Point2D =
    len > 1e-9
      ? [(wall.end[0] - wall.start[0]) / len, (wall.end[1] - wall.start[1]) / len]
      : [1, 0];
  const normal: Point2D = [-dir[1], dir[0]];

  const start: Point2D = [
    wall.start[0] + dir[0] * opening.offsetM,
    wall.start[1] + dir[1] * opening.offsetM,
  ];
  const end: Point2D = [
    wall.start[0] + dir[0] * (opening.offsetM + opening.widthM),
    wall.start[1] + dir[1] * (opening.offsetM + opening.widthM),
  ];
  const center: Point2D = [
    (start[0] + end[0]) / 2,
    (start[1] + end[1]) / 2,
  ];

  return { start, end, center, dir, normal };
}

export function polygonSignedArea(poly: Point2D[]): number {
  const n = poly.length;
  if (n < 3) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % n]!;
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return 0.5 * sum;
}

export function polygonArea(poly: Point2D[]): number {
  return Math.abs(polygonSignedArea(poly));
}

export function polygonCentroid(poly: Point2D[]): Point2D {
  const n = poly.length;
  if (n === 0) return [0, 0];
  const signed = polygonSignedArea(poly);
  if (Math.abs(signed) < 1e-9) {
    let sx = 0;
    let sy = 0;
    for (const p of poly) {
      sx += p[0];
      sy += p[1];
    }
    return [sx / n, sy / n];
  }
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < n; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % n]!;
    const cross = a[0] * b[1] - b[0] * a[1];
    cx += (a[0] + b[0]) * cross;
    cy += (a[1] + b[1]) * cross;
  }
  const factor = 1 / (6 * signed);
  return [cx * factor, cy * factor];
}

export function polygonBounds(poly: Point2D[]): Bounds2D {
  if (poly.length === 0) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of poly) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: maxX - minX,
    height: maxY - minY,
  };
}

export function pointInPolygon(pt: Point2D, poly: Point2D[]): boolean {
  const n = poly.length;
  if (n < 3) return false;

  // Treat points sitting directly on boundary edges as inside
  for (let i = 0; i < n; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % n]!;
    if (pointToSegmentDistance(pt, a, b).distance <= 1e-6) {
      return true;
    }
  }

  let inside = false;
  const [px, py] = pt;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    const intersect =
      a[1] > py !== b[1] > py &&
      px < ((b[0] - a[0]) * (py - a[1])) / (b[1] - a[1]) + a[0];
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Return the 4 world-space corners of a rotated furniture bounding box.
 * Uses architectural CCW heading convention matching SVG `rotate(-rotationDeg)`.
 */
export function obbCorners(item: {
  x: number;
  y: number;
  widthM: number;
  depthM: number;
  rotationDeg: number;
}): Point2D[] {
  const hw = item.widthM / 2;
  const hd = item.depthM / 2;
  const rad = (-item.rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  const local: Point2D[] = [
    [-hw, -hd],
    [hw, -hd],
    [hw, hd],
    [-hw, hd],
  ];

  return local.map(([lx, ly]) => [
    item.x + lx * cos - ly * sin,
    item.y + lx * sin + ly * cos,
  ]);
}

function projectPoly(poly: Point2D[], axis: Point2D): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  for (const [x, y] of poly) {
    const p = x * axis[0] + y * axis[1];
    if (p < min) min = p;
    if (p > max) max = p;
  }
  return [min, max];
}

/**
 * Separating Axis Theorem overlap test between two convex polygons.
 * Touching edges (within 1e-4m) are treated as non-overlapping.
 */
export function obbsOverlap(a: Point2D[], b: Point2D[]): boolean {
  if (a.length < 3 || b.length < 3) return false;
  const eps = 1e-4;

  const checkAxes = (poly: Point2D[]): boolean => {
    for (let i = 0; i < poly.length; i++) {
      const p1 = poly[i]!;
      const p2 = poly[(i + 1) % poly.length]!;
      const ex = p2[0] - p1[0];
      const ey = p2[1] - p1[1];
      const len = Math.hypot(ex, ey);
      if (len < 1e-9) continue;
      const axis: Point2D = [-ey / len, ex / len];
      const [minA, maxA] = projectPoly(a, axis);
      const [minB, maxB] = projectPoly(b, axis);
      if (maxA <= minB + eps || maxB <= minA + eps) {
        return false; // Separating axis found
      }
    }
    return true;
  };

  return checkAxes(a) && checkAxes(b);
}

export function planBounds(plan: PlinthPlan): Bounds2D {
  const pts: Point2D[] = [];
  for (const w of plan.walls) {
    pts.push(w.start, w.end);
  }
  for (const r of plan.rooms) {
    for (const p of r.polygon) pts.push(p);
  }
  for (const f of plan.furniture) {
    for (const c of obbCorners(f)) pts.push(c);
  }
  for (const m of plan.measurements ?? []) {
    pts.push(m.start, m.end);
  }
  if (pts.length === 0) {
    return { minX: 0, minY: 0, maxX: 10, maxY: 8, width: 10, height: 8 };
  }
  return polygonBounds(pts);
}

export function computeWallPolygon(wall: WallSegment): Point2D[] {
  const len = segmentLength(wall.start, wall.end);
  const half = wall.thicknessM / 2;
  if (len < 1e-9) {
    return [
      [wall.start[0] - half, wall.start[1] - half],
      [wall.start[0] + half, wall.start[1] - half],
      [wall.start[0] + half, wall.start[1] + half],
      [wall.start[0] - half, wall.start[1] + half],
    ];
  }
  const dx = (wall.end[0] - wall.start[0]) / len;
  const dy = (wall.end[1] - wall.start[1]) / len;
  const nx = -dy * half;
  const ny = dx * half;

  return [
    [wall.start[0] + nx, wall.start[1] + ny],
    [wall.end[0] + nx, wall.end[1] + ny],
    [wall.end[0] - nx, wall.end[1] - ny],
    [wall.start[0] - nx, wall.start[1] - ny],
  ];
}

export function openingSwingArcPath(
  wall: WallSegment,
  opening: Opening,
): {
  hinge: Point2D;
  closedEnd: Point2D;
  openEnd: Point2D;
  pathD: string;
  sweepFlag: number;
} | null {
  if (
    opening.kind !== 'door' ||
    opening.swing === 'none'
  ) {
    return null;
  }

  const { start, end, normal } = openingWorldEndpoints(wall, opening);

  if (opening.swing === 'double') {
    const halfW = opening.widthM / 2;
    const mid: Point2D = [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2];
    const openA: Point2D = [
      start[0] + normal[0] * halfW,
      start[1] + normal[1] * halfW,
    ];
    const openB: Point2D = [
      end[0] + normal[0] * halfW,
      end[1] + normal[1] * halfW,
    ];
    const crossA =
      (mid[0] - start[0]) * (openA[1] - start[1]) -
      (mid[1] - start[1]) * (openA[0] - start[0]);
    const sweepA = crossA >= 0 ? 1 : 0;
    const crossB =
      (mid[0] - end[0]) * (openB[1] - end[1]) -
      (mid[1] - end[1]) * (openB[0] - end[0]);
    const sweepB = crossB >= 0 ? 1 : 0;
    const pathD = [
      `M ${mid[0]} ${mid[1]} A ${halfW} ${halfW} 0 0 ${sweepA} ${openA[0]} ${openA[1]}`,
      `M ${mid[0]} ${mid[1]} A ${halfW} ${halfW} 0 0 ${sweepB} ${openB[0]} ${openB[1]}`,
    ].join(' ');
    return {
      hinge: start,
      closedEnd: mid,
      openEnd: openA,
      pathD,
      sweepFlag: sweepA,
    };
  }

  const isLeft = opening.swing === 'left-in' || opening.swing === 'left-out';
  const isIn = opening.swing === 'left-in' || opening.swing === 'right-in';
  const hinge = isLeft ? start : end;
  const closedEnd = isLeft ? end : start;
  const swingSign = isIn ? 1 : -1;
  const r = opening.widthM;

  const openEnd: Point2D = [
    hinge[0] + normal[0] * r * swingSign,
    hinge[1] + normal[1] * r * swingSign,
  ];

  const vx1 = closedEnd[0] - hinge[0];
  const vy1 = closedEnd[1] - hinge[1];
  const vx2 = openEnd[0] - hinge[0];
  const vy2 = openEnd[1] - hinge[1];
  const cross = vx1 * vy2 - vy1 * vx2;
  const sweepFlag = cross >= 0 ? 1 : 0;

  const pathD = `M ${closedEnd[0]} ${closedEnd[1]} A ${r} ${r} 0 0 ${sweepFlag} ${openEnd[0]} ${openEnd[1]}`;

  return {
    hinge,
    closedEnd,
    openEnd,
    pathD,
    sweepFlag,
  };
}
