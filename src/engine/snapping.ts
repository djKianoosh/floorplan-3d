import type { PlinthPlan, Point2D, WallSegment } from '../schema/plan';
import {
  obbCorners,
  pointToSegmentDistance,
  roundCoord,
  segmentLength,
} from './geometry';

export type SnapKind =
  | 'endpoint'
  | 'perpendicular'
  | 'edge'
  | 'angle'
  | 'grid'
  | 'furniture-wall'
  | 'none';

export interface SnapResult {
  point: Point2D;
  kind: SnapKind;
  guideLine?: [Point2D, Point2D];
  label?: string;
}

export function snapToGrid(pt: Point2D, gridM: number): Point2D {
  const step = gridM > 0.01 ? gridM : 0.1;
  return [
    roundCoord(Math.round(pt[0] / step) * step, 4),
    roundCoord(Math.round(pt[1] / step) * step, 4),
  ];
}

/**
 * Snap a ray from `anchor` toward `target` to 15°/45°/90° increments,
 * or strictly orthogonal (0°/90°/180°/270°) when `shiftKey` is true.
 */
export function snapAnglePoint(
  anchor: Point2D,
  target: Point2D,
  opts?: { shiftKey?: boolean; stepDeg?: number; thresholdDeg?: number },
): { point: Point2D; angleDeg: number; snapped: boolean } {
  const dx = target[0] - anchor[0];
  const dy = target[1] - anchor[1];
  const dist = Math.hypot(dx, dy);
  if (dist < 1e-6) {
    return { point: [anchor[0], anchor[1]], angleDeg: 0, snapped: false };
  }

  const rawDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
  const shiftKey = opts?.shiftKey ?? false;
  const step = shiftKey ? 90 : (opts?.stepDeg ?? 15);
  const threshold = shiftKey ? 45 : (opts?.thresholdDeg ?? 5);

  const nearest = Math.round(rawDeg / step) * step;
  const diff = Math.abs(rawDeg - nearest);

  if (shiftKey || diff <= threshold) {
    const rad = (nearest * Math.PI) / 180;
    return {
      point: [
        roundCoord(anchor[0] + Math.cos(rad) * dist, 4),
        roundCoord(anchor[1] + Math.sin(rad) * dist, 4),
      ],
      angleDeg: ((nearest % 360) + 360) % 360,
      snapped: true,
    };
  }

  return {
    point: target,
    angleDeg: ((rawDeg % 360) + 360) % 360,
    snapped: false,
  };
}

/**
 * Priority-ordered CAD snap resolver:
 * 1. Wall endpoints (priority 1)
 * 2. Perpendicular / wall-edge snap (priority 2)
 * 3. Angle snap (Shift = orthogonal 90°, else 15°/45°/90°) relative to anchor
 * 4. Module grid snap using `plan.meta.gridModuleM`
 */
export function snapDraftPoint(
  raw: Point2D,
  plan: PlinthPlan,
  opts?: {
    anchor?: Point2D;
    shiftKey?: boolean;
    excludeWallIds?: string[];
    endpointRadiusM?: number;
    edgeRadiusM?: number;
    disableSnap?: boolean;
  },
): SnapResult {
  if (opts?.disableSnap) {
    return { point: [roundCoord(raw[0], 4), roundCoord(raw[1], 4)], kind: 'none' };
  }

  const endpointR = opts?.endpointRadiusM ?? 0.24;
  const edgeR = opts?.edgeRadiusM ?? 0.18;
  const excluded = new Set(opts?.excludeWallIds ?? []);
  const gridM = plan.meta.gridModuleM || 0.4064;

  // Priority 1: Wall endpoint snap
  let bestEndpoint: Point2D | null = null;
  let bestEndpointDist = endpointR;
  for (const w of plan.walls) {
    if (excluded.has(w.id)) continue;
    for (const ep of [w.start, w.end]) {
      const d = Math.hypot(raw[0] - ep[0], raw[1] - ep[1]);
      if (d < bestEndpointDist) {
        bestEndpointDist = d;
        bestEndpoint = [ep[0], ep[1]];
      }
    }
  }
  if (bestEndpoint) {
    return {
      point: bestEndpoint,
      kind: 'endpoint',
      label: 'END',
    };
  }

  // Priority 2a: Perpendicular foot from anchor onto wall centerline
  if (opts?.anchor) {
    let bestPerp: Point2D | null = null;
    let bestPerpDist = edgeR;
    for (const w of plan.walls) {
      if (excluded.has(w.id)) continue;
      const proj = pointToSegmentDistance(opts.anchor, w.start, w.end);
      if (proj.t > 0.01 && proj.t < 0.99) {
        const dToCursor = Math.hypot(
          raw[0] - proj.closest[0],
          raw[1] - proj.closest[1],
        );
        if (dToCursor < bestPerpDist) {
          bestPerpDist = dToCursor;
          bestPerp = [roundCoord(proj.closest[0], 4), roundCoord(proj.closest[1], 4)];
        }
      }
    }
    if (bestPerp) {
      return {
        point: bestPerp,
        kind: 'perpendicular',
        guideLine: [opts.anchor, bestPerp],
        label: 'PERP',
      };
    }
  }

  // Priority 2b: Closest point on wall edge
  let bestEdge: Point2D | null = null;
  let bestEdgeDist = edgeR;
  for (const w of plan.walls) {
    if (excluded.has(w.id)) continue;
    const proj = pointToSegmentDistance(raw, w.start, w.end);
    if (proj.distance < bestEdgeDist) {
      bestEdgeDist = proj.distance;
      bestEdge = [roundCoord(proj.closest[0], 4), roundCoord(proj.closest[1], 4)];
    }
  }
  if (bestEdge) {
    return {
      point: bestEdge,
      kind: 'edge',
      label: 'WALL',
    };
  }

  // Priority 3 & 4: Grid snap + angle snap relative to anchor
  const gridPt = snapToGrid(raw, gridM);
  if (opts?.anchor) {
    const angled = snapAnglePoint(opts.anchor, raw, {
      shiftKey: opts.shiftKey,
      stepDeg: 15,
      thresholdDeg: 5,
    });
    if (angled.snapped) {
      // Snap length along the snapped angle to grid module increments
      const dx = angled.point[0] - opts.anchor[0];
      const dy = angled.point[1] - opts.anchor[1];
      const rawLen = Math.hypot(dx, dy);
      const halfGrid = Math.max(0.05, gridM / 2);
      const snappedLen = Math.max(halfGrid, Math.round(rawLen / halfGrid) * halfGrid);
      const rad = (angled.angleDeg * Math.PI) / 180;
      const finalPt: Point2D = [
        roundCoord(opts.anchor[0] + Math.cos(rad) * snappedLen, 4),
        roundCoord(opts.anchor[1] + Math.sin(rad) * snappedLen, 4),
      ];
      return {
        point: finalPt,
        kind: 'angle',
        guideLine: [opts.anchor, finalPt],
        label: `${Math.round(angled.angleDeg)}°`,
      };
    }
  }

  return {
    point: gridPt,
    kind: 'grid',
  };
}

/**
 * Magnetic furniture-to-wall alignment: snaps furniture flush against the nearest
 * wall surface when an edge of the furniture OBB comes within `thresholdM`.
 */
export function snapFurnitureToWalls(
  item: {
    x: number;
    y: number;
    widthM: number;
    depthM: number;
    rotationDeg: number;
  },
  walls: WallSegment[],
  opts?: { thresholdM?: number; clearanceGapM?: number },
): {
  x: number;
  y: number;
  snappedWallId?: string;
  guideLine?: [Point2D, Point2D];
} {
  const threshold = opts?.thresholdM ?? 0.2;
  const gap = opts?.clearanceGapM ?? 0.02;
  const corners = obbCorners(item);

  let bestShiftX = 0;
  let bestShiftY = 0;
  let bestAbsDist = threshold;
  let snappedWallId: string | undefined;
  let guideLine: [Point2D, Point2D] | undefined;

  for (const w of walls) {
    const len = segmentLength(w.start, w.end);
    if (len < 1e-4) continue;
    const dx = (w.end[0] - w.start[0]) / len;
    const dy = (w.end[1] - w.start[1]) / len;
    const nx = -dy;
    const ny = dx;
    const halfT = w.thicknessM / 2;

    // Check which side of the wall the item center lies on
    const relX = item.x - w.start[0];
    const relY = item.y - w.start[1];
    const along = relX * dx + relY * dy;
    if (along < -0.25 || along > len + 0.25) continue;

    const signedCenterDist = relX * nx + relY * ny;
    const sideSign = signedCenterDist >= 0 ? 1 : -1;

    // Find closest furniture corner along the wall normal
    let minCornerNormalDist = Infinity;
    for (const c of corners) {
      const cRelX = c[0] - w.start[0];
      const cRelY = c[1] - w.start[1];
      const cSigned = (cRelX * nx + cRelY * ny) * sideSign;
      if (cSigned < minCornerNormalDist) {
        minCornerNormalDist = cSigned;
      }
    }

    const distToWallFace = minCornerNormalDist - halfT;
    if (Math.abs(distToWallFace - gap) < bestAbsDist) {
      bestAbsDist = Math.abs(distToWallFace - gap);
      const delta = (gap - distToWallFace) * sideSign;
      bestShiftX = nx * delta;
      bestShiftY = ny * delta;
      snappedWallId = w.id;
      const wallFaceCenter: Point2D = [
        w.start[0] + dx * Math.max(0, Math.min(len, along)) + nx * halfT * sideSign,
        w.start[1] + dy * Math.max(0, Math.min(len, along)) + ny * halfT * sideSign,
      ];
      guideLine = [wallFaceCenter, [item.x + bestShiftX, item.y + bestShiftY]];
    }
  }

  if (!snappedWallId) {
    return { x: roundCoord(item.x, 4), y: roundCoord(item.y, 4) };
  }

  return {
    x: roundCoord(item.x + bestShiftX, 4),
    y: roundCoord(item.y + bestShiftY, 4),
    snappedWallId,
    guideLine,
  };
}

/**
 * Snap a candidate opening position onto the nearest host wall, clamping offset cleanly.
 */
export function snapOpeningToWall(
  raw: Point2D,
  walls: WallSegment[],
  widthM: number,
  maxDistM = 0.65,
): { wall: WallSegment; offsetM: number; center: Point2D; dist: number } | null {
  let bestWall: WallSegment | null = null;
  let bestDist = maxDistM;
  let bestT = 0;

  for (const w of walls) {
    const len = segmentLength(w.start, w.end);
    if (len < widthM + 0.1) continue;
    const proj = pointToSegmentDistance(raw, w.start, w.end);
    if (proj.distance < bestDist) {
      bestDist = proj.distance;
      bestWall = w;
      bestT = proj.t;
    }
  }

  if (!bestWall) return null;

  const len = segmentLength(bestWall.start, bestWall.end);
  const margin = Math.min(0.1, (len - widthM) / 2);
  const rawOffset = bestT * len - widthM / 2;
  const offsetM = roundCoord(
    Math.max(margin, Math.min(len - widthM - margin, rawOffset)),
    4,
  );
  const centerDist = offsetM + widthM / 2;
  const dx = (bestWall.end[0] - bestWall.start[0]) / len;
  const dy = (bestWall.end[1] - bestWall.start[1]) / len;
  const center: Point2D = [
    roundCoord(bestWall.start[0] + dx * centerDist, 4),
    roundCoord(bestWall.start[1] + dy * centerDist, 4),
  ];

  return { wall: bestWall, offsetM, center, dist: bestDist };
}
