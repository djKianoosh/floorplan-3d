import { getFurnitureSpec } from '../catalog/furniture';
import {
  createEntityId,
  PlinthPlanSchema,
  syncActiveLevelFields,
  type FloorLevel,
  type FloorVoid,
  type FurnitureCatalogId,
  type FurnitureItem,
  type Opening,
  type PlinthPlan,
  type Point2D,
  type Room,
  type SiteTopography,
  type StairRun,
  type UnitSystem,
  type WallSegment,
} from '../schema/plan';
import { pointInPolygon, polygonBounds, roundCoord } from './geometry';
import { cloneSite } from '../schema/plan';
import { analyzeCutFill } from './sitePlacement';

/* -------------------------------------------------------------------------- */
/* Types                                                                      */
/* -------------------------------------------------------------------------- */

export interface ProgressiveProgram {
  bedrooms: number;
  bathrooms: number;
  stories: 1 | 2;
  includeWalkout: boolean;
  includeTerrace: boolean;
  includeResilience: boolean;
  name?: string;
}

interface InscribedRect {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
}

/* -------------------------------------------------------------------------- */
/* Inscribed Rectangle Solver                                                 */
/* -------------------------------------------------------------------------- */

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function r3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

function snapDownToModule(val: number, mod: number): number {
  if (mod <= 0.01) return r3(val);
  const count = Math.max(1, Math.floor((val + 1e-6) / mod));
  return r3(count * mod);
}

function findLargestInscribedRect(poly: Point2D[]): InscribedRect {
  if (poly.length < 3) {
    return { minX: -7, minY: -5, maxX: 7, maxY: 5, width: 14, height: 10 };
  }
  const b = polygonBounds(poly);
  const cols = 44;
  const rows = 44;
  const dx = b.width / cols;
  const dy = b.height / rows;
  if (dx <= 1e-4 || dy <= 1e-4) {
    return { minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY, width: b.width, height: b.height };
  }

  // Build binary occupancy grid (cell is valid if center & 4 corners are inside poly)
  const heights = new Int32Array(cols);
  let bestArea = -1;
  let bestC0 = 0;
  let bestC1 = 0;
  let bestR0 = 0;
  let bestR1 = 0;

  for (let r = 0; r < rows; r++) {
    const y0 = b.minY + r * dy;
    const y1 = y0 + dy;
    const ym = (y0 + y1) * 0.5;
    for (let c = 0; c < cols; c++) {
      const x0 = b.minX + c * dx;
      const x1 = x0 + dx;
      const xm = (x0 + x1) * 0.5;
      const inside =
        pointInPolygon([xm, ym], poly) &&
        pointInPolygon([x0 + dx * 0.05, y0 + dy * 0.05], poly) &&
        pointInPolygon([x1 - dx * 0.05, y0 + dy * 0.05], poly) &&
        pointInPolygon([x1 - dx * 0.05, y1 - dy * 0.05], poly) &&
        pointInPolygon([x0 + dx * 0.05, y1 - dy * 0.05], poly);
      heights[c] = inside ? (heights[c] ?? 0) + 1 : 0;
    }

    // Largest rectangle in histogram
    const stack: number[] = [];
    for (let c = 0; c <= cols; c++) {
      const h = c < cols ? (heights[c] ?? 0) : 0;
      while (stack.length > 0 && h < (heights[stack[stack.length - 1]!] ?? 0)) {
        const top = stack.pop()!;
        const rectH = heights[top] ?? 0;
        const left = stack.length > 0 ? stack[stack.length - 1]! + 1 : 0;
        const right = c - 1;
        const area = rectH * (right - left + 1) * dx * dy;
        if (area > bestArea) {
          bestArea = area;
          bestC0 = left;
          bestC1 = right;
          bestR1 = r;
          bestR0 = r - rectH + 1;
        }
      }
      stack.push(c);
    }
  }

  if (bestArea <= 0) {
    const cx = (b.minX + b.maxX) * 0.5;
    const cy = (b.minY + b.maxY) * 0.5;
    const w = Math.max(4, b.width * 0.6);
    const d = Math.max(4, b.height * 0.6);
    return {
      minX: cx - w / 2,
      minY: cy - d / 2,
      maxX: cx + w / 2,
      maxY: cy + d / 2,
      width: w,
      height: d,
    };
  }

  const rawMinX = b.minX + bestC0 * dx;
  const rawMaxX = b.minX + (bestC1 + 1) * dx;
  const rawMinY = b.minY + bestR0 * dy;
  const rawMaxY = b.minY + (bestR1 + 1) * dy;
  const margin = 0.25;
  const minX = rawMaxX - rawMinX > 2 ? rawMinX + margin : rawMinX;
  const maxX = rawMaxX - rawMinX > 2 ? rawMaxX - margin : rawMaxX;
  const minY = rawMaxY - rawMinY > 2 ? rawMinY + margin : rawMinY;
  const maxY = rawMaxY - rawMinY > 2 ? rawMaxY - margin : rawMaxY;

  return {
    minX,
    minY,
    maxX,
    maxY,
    width: maxX - minX,
    height: maxY - minY,
  };
}

/* -------------------------------------------------------------------------- */
/* Watertight Wall & Fixture Helpers                                          */
/* -------------------------------------------------------------------------- */

function makeFurniture(
  id: string,
  catalogId: FurnitureCatalogId,
  x: number,
  y: number,
  rotationDeg = 0,
  overrides?: Partial<Pick<FurnitureItem, 'widthM' | 'depthM' | 'heightM' | 'label' | 'color'>>,
): FurnitureItem {
  const spec = getFurnitureSpec(catalogId);
  return {
    id,
    catalogId,
    x: roundCoord(x, 3),
    y: roundCoord(y, 3),
    rotationDeg,
    widthM: overrides?.widthM ?? spec.defaultWidthM,
    depthM: overrides?.depthM ?? spec.defaultDepthM,
    heightM: overrides?.heightM ?? spec.defaultHeightM,
    color: overrides?.color ?? spec.defaultColor,
    ...(overrides?.label ? { label: overrides.label } : {}),
  };
}

interface WallDef {
  id: string;
  start: Point2D;
  end: Point2D;
  thicknessM: number;
  structural: boolean;
  exterior: boolean;
}

/**
 * Splits horizontal & vertical wall lines cleanly at every perpendicular T-junction
 * so every exterior/interior endpoint connects cleanly.
 */
function buildWatertightWalls(
  xs: number[],
  ys: number[],
  activeInteriorH: Array<{ row: number; colStart: number; colEnd: number; thickness?: number; structural?: boolean }>,
  activeInteriorV: Array<{ col: number; rowStart: number; rowEnd: number; thickness?: number; structural?: boolean }>,
  prefix: string,
  extThickness = 0.2,
  intThickness = 0.12,
): WallSegment[] {
  const walls: WallSegment[] = [];
  let idx = 1;
  const xMin = xs[0]!;
  const xMax = xs[xs.length - 1]!;
  const yMin = ys[0]!;
  const yMax = ys[ys.length - 1]!;

  // Collect junction breakpoints on perimeter
  const topBreaks = new Set<number>([xMin, xMax]);
  const botBreaks = new Set<number>([xMin, xMax]);
  const leftBreaks = new Set<number>([yMin, yMax]);
  const rightBreaks = new Set<number>([yMin, yMax]);

  for (const v of activeInteriorV) {
    const xv = xs[v.col]!;
    if (v.rowStart === 0) topBreaks.add(xv);
    if (v.rowEnd === ys.length - 1) botBreaks.add(xv);
  }
  for (const h of activeInteriorH) {
    const yh = ys[h.row]!;
    if (h.colStart === 0) leftBreaks.add(yh);
    if (h.colEnd === xs.length - 1) rightBreaks.add(yh);
  }

  const pushSplitLine = (
    fixedCoord: number,
    breaks: number[],
    horizontal: boolean,
    thicknessM: number,
    structural: boolean,
    exterior: boolean,
  ) => {
    const sorted = [...breaks].sort((a, b) => a - b);
    for (let i = 0; i < sorted.length - 1; i++) {
      const a = sorted[i]!;
      const b = sorted[i + 1]!;
      if (b - a < 0.05) continue;
      walls.push({
        id: `${prefix}_w${idx++}`,
        start: horizontal ? [r3(a), r3(fixedCoord)] : [r3(fixedCoord), r3(a)],
        end: horizontal ? [r3(b), r3(fixedCoord)] : [r3(fixedCoord), r3(b)],
        thicknessM,
        structural,
        exterior,
      });
    }
  };

  pushSplitLine(yMin, [...topBreaks], true, extThickness, true, true);
  pushSplitLine(yMax, [...botBreaks], true, extThickness, true, true);
  pushSplitLine(xMin, [...leftBreaks], false, extThickness, true, true);
  pushSplitLine(xMax, [...rightBreaks], false, extThickness, true, true);

  for (const h of activeInteriorH) {
    const y = ys[h.row]!;
    const breaks: number[] = [];
    for (let c = h.colStart; c <= h.colEnd; c++) {
      const xv = xs[c]!;
      const hasVerticalAtC =
        c === h.colStart ||
        c === h.colEnd ||
        activeInteriorV.some(
          (v) => v.col === c && v.rowStart <= h.row && v.rowEnd >= h.row,
        );
      if (hasVerticalAtC) breaks.push(xv);
    }
    pushSplitLine(
      y,
      breaks,
      true,
      h.thickness ?? intThickness,
      h.structural ?? false,
      false,
    );
  }

  for (const v of activeInteriorV) {
    const x = xs[v.col]!;
    const breaks: number[] = [];
    for (let r = v.rowStart; r <= v.rowEnd; r++) {
      const yv = ys[r]!;
      const hasHorizAtR =
        r === v.rowStart ||
        r === v.rowEnd ||
        activeInteriorH.some(
          (h) => h.row === r && h.colStart <= v.col && h.colEnd >= v.col,
        );
      if (hasHorizAtR) breaks.push(yv);
    }
    pushSplitLine(
      x,
      breaks,
      false,
      v.thickness ?? intThickness,
      v.structural ?? false,
      false,
    );
  }

  return walls;
}

function findWallMatching(
  walls: WallDef[],
  axis: 'h' | 'v',
  coord: number,
  spanStart: number,
  spanEnd: number,
): WallDef | undefined {
  return walls.find((w) => {
    if (axis === 'h') {
      if (Math.abs(w.start[1] - coord) > 0.05 || Math.abs(w.end[1] - coord) > 0.05) {
        return false;
      }
      const lo = Math.min(w.start[0], w.end[0]);
      const hi = Math.max(w.start[0], w.end[0]);
      return lo <= spanStart + 0.05 && hi >= spanEnd - 0.05;
    }
    if (Math.abs(w.start[0] - coord) > 0.05 || Math.abs(w.end[0] - coord) > 0.05) {
      return false;
    }
    const lo = Math.min(w.start[1], w.end[1]);
    const hi = Math.max(w.start[1], w.end[1]);
    return lo <= spanStart + 0.05 && hi >= spanEnd - 0.05;
  });
}

function addCenteredOpening(
  openings: Opening[],
  wall: WallDef | undefined,
  id: string,
  kind: Opening['kind'],
  desiredWidthM: number,
  heightM: number,
  sillHeightM: number,
  swing: Opening['swing'] = 'left-in',
  openRatio = 0,
) {
  if (!wall) return;
  const len = Math.hypot(wall.end[0] - wall.start[0], wall.end[1] - wall.start[1]);
  if (len < 0.7) return;
  const widthM = r3(Math.min(desiredWidthM, Math.max(0.6, len - 0.4)));
  const offsetM = r3(Math.max(0.15, (len - widthM) * 0.5));
  if (offsetM + widthM > len - 0.05) return;
  openings.push({
    id,
    wallId: wall.id,
    kind,
    offsetM,
    widthM,
    heightM,
    sillHeightM,
    swing,
    openRatio,
  });
}

function populateBedroomFurniture(
  furniture: FurnitureItem[],
  prefix: string,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  isPrimary: boolean,
) {
  const w = x1 - x0;
  const d = y1 - y0;
  const cx = (x0 + x1) * 0.5;
  const bedCat: FurnitureCatalogId = isPrimary && w >= 3.6 ? 'bed-king' : 'bed-queen';
  const bedSpec = getFurnitureSpec(bedCat);
  if (w >= bedSpec.defaultWidthM + 0.8 && d >= bedSpec.defaultDepthM + 0.8) {
    furniture.push(
      makeFurniture(`${prefix}_bed`, bedCat, cx, y0 + 0.25 + bedSpec.defaultDepthM * 0.5, 0),
    );
    if (w >= bedSpec.defaultWidthM + 1.4) {
      furniture.push(
        makeFurniture(
          `${prefix}_ns1`,
          'nightstand',
          cx - bedSpec.defaultWidthM * 0.5 - 0.38,
          y0 + 0.48,
          0,
        ),
      );
      furniture.push(
        makeFurniture(
          `${prefix}_ns2`,
          'nightstand',
          cx + bedSpec.defaultWidthM * 0.5 + 0.38,
          y0 + 0.48,
          0,
        ),
      );
    }
  } else {
    furniture.push(makeFurniture(`${prefix}_bed`, 'bed-twin', cx, y0 + 1.15, 0));
  }
}

function populateBathFurniture(
  furniture: FurnitureItem[],
  prefix: string,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
) {
  const w = x1 - x0;
  const d = y1 - y0;
  furniture.push(makeFurniture(`${prefix}_vanity`, 'bath-vanity', x0 + 0.72, y0 + 0.42, 0));
  if (w >= 2.3) {
    furniture.push(makeFurniture(`${prefix}_wc`, 'toilet', x0 + 1.68, y0 + 0.5, 0));
  }
  if (d >= 2.1 && w >= 1.9) {
    furniture.push(
      makeFurniture(`${prefix}_shower`, 'shower-stall', x1 - 0.62, y1 - 0.62, 0, {
        widthM: 0.9,
        depthM: 0.9,
      }),
    );
  }
}

function populateResilienceFurniture(
  furniture: FurnitureItem[],
  prefix: string,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
) {
  const w = x1 - x0;
  const d = y1 - y0;
  furniture.push(makeFurniture(`${prefix}_batt`, 'battery-wall', x0 + 0.75, y0 + 0.25, 0));
  if (w >= 2.2) {
    furniture.push(makeFurniture(`${prefix}_inv`, 'inverter-rack', x1 - 0.6, y0 + 0.38, 0));
  }
  if (d >= 2.2) {
    furniture.push(
      makeFurniture(`${prefix}_cistern`, 'cistern-tank', x1 - 0.78, y1 - 0.65, 0, {
        widthM: Math.min(1.15, Math.max(0.7, w * 0.42)),
        depthM: 0.75,
      }),
    );
    if (w >= 2.4) {
      furniture.push(makeFurniture(`${prefix}_wh`, 'water-heater', x0 + 0.5, y1 - 0.55, 0));
    }
  }
}

/* -------------------------------------------------------------------------- */
/* Level Builders                                                             */
/* -------------------------------------------------------------------------- */

function buildSingleStoryLevel(
  levelId: string,
  name: string,
  index: number,
  elevationM: number,
  W: number,
  D: number,
  program: ProgressiveProgram,
  terraceDepth: number,
): FloorLevel {
  const beds = clamp(Math.round(program.bedrooms), 1, 3);
  const baths = clamp(Math.round(program.bathrooms), 1, 2);
  const extT = 0.2;
  const intT = 0.12;

  const walls: WallSegment[] = [];
  const openings: Opening[] = [];
  const rooms: Room[] = [];
  const furniture: FurnitureItem[] = [];

  if (beds <= 1) {
    const X0 = 0;
    const X1 = r3(W * 0.58);
    const X2 = W;
    const Y0 = 0;
    const Y1 = r3(D * 0.56);
    const Y2 = D;

    const splitResilience = program.includeResilience && X2 - X1 >= 4.2;
    const X1b = splitResilience ? r3((X1 + X2) * 0.5) : X2;
    const xs = splitResilience ? [X0, X1, X1b, X2] : [X0, X1, X2];
    const ys = [Y0, Y1, Y2];

    const colEnd = xs.length - 1;
    const horiz = [{ row: 1, colStart: 0, colEnd }];
    const vert: Array<{ col: number; rowStart: number; rowEnd: number; thickness?: number; structural?: boolean }> = [
      { col: 1, rowStart: 0, rowEnd: 2, thickness: 0.14, structural: true },
    ];
    if (splitResilience) {
      vert.push({ col: 2, rowStart: 1, rowEnd: 2 });
    }

    walls.push(...buildWatertightWalls(xs, ys, horiz, vert, `${levelId}`, extT, intT));

    rooms.push(
      {
        id: `${levelId}_living`,
        name: 'Living & Dining',
        zone: 'public',
        polygon: [[X0, Y0], [X1, Y0], [X1, Y1], [X0, Y1]],
        floorMaterial: 'oak',
        fflOffsetM: 0,
      },
      {
        id: `${levelId}_bed1`,
        name: 'Primary Suite',
        zone: 'private',
        polygon: [[X1, Y0], [X2, Y0], [X2, Y1], [X1, Y1]],
        floorMaterial: 'parquet',
        fflOffsetM: 0,
      },
      {
        id: `${levelId}_kitchen`,
        name: 'Kitchen',
        zone: 'public',
        polygon: [[X0, Y1], [X1, Y1], [X1, Y2], [X0, Y2]],
        floorMaterial: 'terrazzo',
        fflOffsetM: 0,
      },
    );

    if (splitResilience) {
      rooms.push(
        {
          id: `${levelId}_bath1`,
          name: 'Bath & Laundry',
          zone: 'service',
          polygon: [[X1, Y1], [X1b, Y1], [X1b, Y2], [X1, Y2]],
          floorMaterial: 'limestone',
          fflOffsetM: 0,
        },
        {
          id: `${levelId}_resil`,
          name: 'Resilience Core',
          zone: 'service',
          polygon: [[X1b, Y1], [X2, Y1], [X2, Y2], [X1b, Y2]],
          floorMaterial: 'concrete',
          fflOffsetM: -0.05,
        },
      );
      populateBathFurniture(furniture, `${levelId}_b1`, X1, Y1, X1b, Y2);
      populateResilienceFurniture(furniture, `${levelId}_rc`, X1b, Y1, X2, Y2);
    } else {
      rooms.push({
        id: `${levelId}_bath1`,
        name: program.includeResilience ? 'Bath & Resilience' : 'Bath & Laundry',
        zone: 'service',
        polygon: [[X1, Y1], [X2, Y1], [X2, Y2], [X1, Y2]],
        floorMaterial: 'limestone',
        fflOffsetM: 0,
      });
      populateBathFurniture(furniture, `${levelId}_b1`, X1, Y1, X2, Y2);
      if (program.includeResilience) {
        furniture.push(makeFurniture(`${levelId}_batt`, 'battery-wall', X2 - 0.85, Y1 + 0.25, 0));
      }
    }

    // Living & Kitchen furniture
    furniture.push(
      makeFurniture(`${levelId}_sofa`, 'sofa-3seat', (X0 + X1) * 0.5, Y0 + 1.25, 0),
      makeFurniture(`${levelId}_ct`, 'coffee-table', (X0 + X1) * 0.5, Y0 + 2.35, 0),
      makeFurniture(`${levelId}_dt`, 'dining-table-4', (X0 + X1) * 0.62, (Y1 + Y2) * 0.5, 0),
      makeFurniture(`${levelId}_fridge`, 'fridge', X0 + 0.55, Y1 + 0.65, 90),
      makeFurniture(`${levelId}_sink`, 'sink-unit', X0 + 0.52, Y1 + 1.55, 90),
      makeFurniture(`${levelId}_stove`, 'range-stove', X0 + 0.52, Y2 - 0.72, 90),
    );
    populateBedroomFurniture(furniture, `${levelId}_p1`, X1, Y0, X2, Y1, true);

    // Openings
    addCenteredOpening(openings, findWallMatching(walls, 'v', X0, Y0, Y1), `${levelId}_entry`, 'door', 0.95, 2.15, 0, 'left-in', 0.15);
    addCenteredOpening(openings, findWallMatching(walls, 'h', Y0, X0, X1), `${levelId}_liv_win`, 'window', 2.6, 1.6, 0.7, 'none', 0);
    addCenteredOpening(openings, findWallMatching(walls, 'h', Y0, X1, X2), `${levelId}_bed_win`, 'window', 2.1, 1.45, 0.85, 'none', 0);
    addCenteredOpening(
      openings,
      findWallMatching(walls, 'h', Y2, X0, X1),
      `${levelId}_patio`,
      terraceDepth > 0 ? 'sliding-door' : 'window',
      2.4,
      2.2,
      terraceDepth > 0 ? 0 : 0.7,
      'none',
      terraceDepth > 0 ? 0.3 : 0,
    );
    addCenteredOpening(openings, findWallMatching(walls, 'h', Y1, X0, X1), `${levelId}_arch`, 'archway', 2.6, 2.4, 0, 'none', 1);
    addCenteredOpening(openings, findWallMatching(walls, 'v', X1, Y0, Y1), `${levelId}_d_bed`, 'door', 0.88, 2.1, 0, 'left-in', 0);
    addCenteredOpening(openings, findWallMatching(walls, 'v', X1, Y1, Y2), `${levelId}_d_bath`, 'door', 0.82, 2.1, 0, 'right-in', 0);
    if (splitResilience) {
      addCenteredOpening(openings, findWallMatching(walls, 'h', Y1, X1b, X2), `${levelId}_d_res`, 'door', 0.85, 2.1, 0, 'left-in', 0);
    }
  } else {
    // 2 or 3 bedrooms on 3x2 grid
    const X0 = 0;
    const X1 = r3(W * 0.34);
    const X2 = r3(W * 0.68);
    const X3 = W;
    const Y0 = 0;
    const Y1 = r3(D * 0.54);
    const Y2 = D;

    const splitBath = (baths >= 2 || program.includeResilience) && X1 >= 3.8;
    const X0b = splitBath ? r3(X1 * 0.52) : X1;
    const xs = splitBath ? [X0, X0b, X1, X2, X3] : [X0, X1, X2, X3];
    const ys = [Y0, Y1, Y2];

    const col1 = splitBath ? 2 : 1;
    const col2 = splitBath ? 3 : 2;
    const colEnd = xs.length - 1;

    const horiz = [{ row: 1, colStart: 0, colEnd }];
    const vert: Array<{ col: number; rowStart: number; rowEnd: number; thickness?: number; structural?: boolean }> = [
      { col: col1, rowStart: 0, rowEnd: 2, thickness: 0.14, structural: true },
      { col: col2, rowStart: 0, rowEnd: 2, thickness: 0.14, structural: true },
    ];
    if (splitBath) {
      vert.push({ col: 1, rowStart: 1, rowEnd: 2 });
    }

    walls.push(...buildWatertightWalls(xs, ys, horiz, vert, `${levelId}`, extT, intT));

    rooms.push(
      {
        id: `${levelId}_bed1`,
        name: 'Primary Suite',
        zone: 'private',
        polygon: [[X0, Y0], [X1, Y0], [X1, Y1], [X0, Y1]],
        floorMaterial: 'oak',
        fflOffsetM: 0,
      },
      {
        id: `${levelId}_living`,
        name: 'Living Room',
        zone: 'public',
        polygon: [[X1, Y0], [X2, Y0], [X2, Y1], [X1, Y1]],
        floorMaterial: 'oak',
        fflOffsetM: 0,
      },
      {
        id: `${levelId}_bed2`,
        name: 'Bedroom 2',
        zone: 'private',
        polygon: [[X2, Y0], [X3, Y0], [X3, Y1], [X2, Y1]],
        floorMaterial: 'parquet',
        fflOffsetM: 0,
      },
      {
        id: `${levelId}_kitchen`,
        name: 'Kitchen & Dining',
        zone: 'public',
        polygon: [[X1, Y1], [X2, Y1], [X2, Y2], [X1, Y2]],
        floorMaterial: 'terrazzo',
        fflOffsetM: 0,
      },
    );

    if (splitBath) {
      rooms.push(
        {
          id: `${levelId}_bath1`,
          name: 'Primary Bath',
          zone: 'service',
          polygon: [[X0, Y1], [X0b, Y1], [X0b, Y2], [X0, Y2]],
          floorMaterial: 'limestone',
          fflOffsetM: 0,
        },
        {
          id: `${levelId}_bath2`,
          name: program.includeResilience ? 'Bath 2 / Resilience' : 'Guest Bath',
          zone: 'service',
          polygon: [[X0b, Y1], [X1, Y1], [X1, Y2], [X0b, Y2]],
          floorMaterial: 'slate',
          fflOffsetM: 0,
        },
      );
      populateBathFurniture(furniture, `${levelId}_b1`, X0, Y1, X0b, Y2);
      populateBathFurniture(furniture, `${levelId}_b2`, X0b, Y1, X1, Y2);
    } else {
      rooms.push({
        id: `${levelId}_bath1`,
        name: 'Primary Bath',
        zone: 'service',
        polygon: [[X0, Y1], [X1, Y1], [X1, Y2], [X0, Y2]],
        floorMaterial: 'limestone',
        fflOffsetM: 0,
      });
      populateBathFurniture(furniture, `${levelId}_b1`, X0, Y1, X1, Y2);
    }

    if (beds >= 3) {
      rooms.push({
        id: `${levelId}_bed3`,
        name: 'Bedroom 3',
        zone: 'private',
        polygon: [[X2, Y1], [X3, Y1], [X3, Y2], [X2, Y2]],
        floorMaterial: 'parquet',
        fflOffsetM: 0,
      });
      populateBedroomFurniture(furniture, `${levelId}_p3`, X2, Y1, X3, Y2, false);
      addCenteredOpening(openings, findWallMatching(walls, 'v', X3, Y1, Y2), `${levelId}_b3_win`, 'window', 1.9, 1.45, 0.85, 'none', 0);
      addCenteredOpening(openings, findWallMatching(walls, 'v', X2, Y1, Y2), `${levelId}_d_b3`, 'door', 0.86, 2.1, 0, 'right-in', 0);
    } else {
      rooms.push({
        id: `${levelId}_svc_e`,
        name: program.includeResilience ? 'Resilience Core' : 'Study / Utility',
        zone: program.includeResilience ? 'service' : 'public',
        polygon: [[X2, Y1], [X3, Y1], [X3, Y2], [X2, Y2]],
        floorMaterial: program.includeResilience ? 'concrete' : 'oak',
        fflOffsetM: program.includeResilience ? -0.05 : 0,
      });
      if (program.includeResilience) {
        populateResilienceFurniture(furniture, `${levelId}_rc`, X2, Y1, X3, Y2);
      } else {
        furniture.push(
          makeFurniture(`${levelId}_desk`, 'desk-rect', (X2 + X3) * 0.5, Y1 + 0.8, 0),
          makeFurniture(`${levelId}_chair`, 'office-chair', (X2 + X3) * 0.5, Y1 + 1.5, 180),
        );
      }
      addCenteredOpening(openings, findWallMatching(walls, 'v', X2, Y1, Y2), `${levelId}_d_svc`, 'door', 0.86, 2.1, 0, 'right-in', 0);
    }

    populateBedroomFurniture(furniture, `${levelId}_p1`, X0, Y0, X1, Y1, true);
    populateBedroomFurniture(furniture, `${levelId}_p2`, X2, Y0, X3, Y1, false);
    furniture.push(
      makeFurniture(`${levelId}_sofa`, 'sofa-3seat', (X1 + X2) * 0.5, Y0 + 1.35, 0),
      makeFurniture(`${levelId}_ct`, 'coffee-table', (X1 + X2) * 0.5, Y0 + 2.4, 0),
      makeFurniture(`${levelId}_isl`, 'kitchen-island', (X1 + X2) * 0.5, (Y1 + Y2) * 0.5, 0, {
        widthM: Math.min(1.8, Math.max(1.2, (X2 - X1) * 0.45)),
        depthM: 0.85,
      }),
      makeFurniture(`${levelId}_fr`, 'fridge', X1 + 0.55, Y1 + 0.65, 90),
    );

    addCenteredOpening(openings, findWallMatching(walls, 'h', Y0, X1, X2), `${levelId}_entry`, 'door', 0.95, 2.15, 0, 'left-in', 0.15);
    addCenteredOpening(openings, findWallMatching(walls, 'h', Y0, X0, X1), `${levelId}_b1_win`, 'window', 2.0, 1.45, 0.85, 'none', 0);
    addCenteredOpening(openings, findWallMatching(walls, 'h', Y0, X2, X3), `${levelId}_b2_win`, 'window', 2.0, 1.45, 0.85, 'none', 0);
    addCenteredOpening(
      openings,
      findWallMatching(walls, 'h', Y2, X1, X2),
      `${levelId}_patio`,
      terraceDepth > 0 ? 'sliding-door' : 'window',
      2.4,
      2.2,
      terraceDepth > 0 ? 0 : 0.7,
      'none',
      terraceDepth > 0 ? 0.3 : 0,
    );
    addCenteredOpening(openings, findWallMatching(walls, 'h', Y1, X1, X2), `${levelId}_arch`, 'archway', Math.max(1.8, (X2 - X1) * 0.65), 2.4, 0, 'none', 1);
    addCenteredOpening(openings, findWallMatching(walls, 'v', X1, Y0, Y1), `${levelId}_d_b1`, 'door', 0.88, 2.1, 0, 'right-in', 0);
    addCenteredOpening(openings, findWallMatching(walls, 'v', X2, Y0, Y1), `${levelId}_d_b2`, 'door', 0.86, 2.1, 0, 'left-in', 0);
    addCenteredOpening(openings, findWallMatching(walls, 'h', Y1, X0, X0b), `${levelId}_d_bath1`, 'door', 0.8, 2.1, 0, 'left-in', 0);
    if (splitBath) {
      addCenteredOpening(openings, findWallMatching(walls, 'v', X1, Y1, Y2), `${levelId}_d_bath2`, 'door', 0.8, 2.1, 0, 'right-in', 0);
    }
  }

  if (terraceDepth > 0) {
    rooms.push({
      id: `${levelId}_terrace`,
      name: 'Covered Terrace',
      zone: 'exterior',
      polygon: [[0, D], [W, D], [W, r3(D + terraceDepth)], [0, r3(D + terraceDepth)]],
      floorMaterial: 'decking',
      fflOffsetM: -0.05,
    });
  }

  return {
    id: levelId,
    name,
    index,
    elevationM,
    storyHeightM: 2.95,
    slabThicknessM: 0.24,
    walls,
    openings,
    rooms,
    furniture,
    stairs: [],
    voids: [],
  };
}

function buildTwoStoryLevels(
  W: number,
  D: number,
  program: ProgressiveProgram,
  terraceDepth: number,
): { levels: FloorLevel[]; activeLevelId: string } {
  const isWalkout = program.includeWalkout;
  const lowerId = isWalkout ? 'lvl_lower' : 'lvl_1';
  const upperId = isWalkout ? 'lvl_main' : 'lvl_2';
  const lowerName = isWalkout ? 'Lower Walk-Out' : 'Level 1';
  const upperName = isWalkout ? 'Main Level' : 'Level 2';
  const lowerElev = isWalkout ? -2.95 : 0;
  const upperElev = isWalkout ? 0 : 2.95;

  const X0 = 0;
  const X1 = r3(W * 0.36);
  const X2 = r3(W * 0.68);
  const X3 = W;
  const Y0 = 0;
  const Y1 = r3(D * 0.54);
  const Y2 = D;
  const extT = 0.2;
  const intT = 0.12;

  const stairW = 1.0;
  const stairLen = r3(Math.min(4.05, Math.max(3.2, X2 - X1 - 0.5)));
  const stairX = r3(X1 + 0.25);
  const stairY = r3(Y1 - stairW - 0.25);

  const stairwellPoly: Point2D[] = [
    [stairX, stairY],
    [r3(stairX + stairLen), stairY],
    [r3(stairX + stairLen), r3(stairY + stairW)],
    [stairX, r3(stairY + stairW)],
  ];

  // ---------------- LOWER LEVEL ----------------
  const lowerWalls = buildWatertightWalls(
    [X0, X1, X2, X3],
    [Y0, Y1, Y2],
    [{ row: 1, colStart: 0, colEnd: 3 }],
    [
      { col: 1, rowStart: 0, rowEnd: 2, thickness: 0.14, structural: true },
      { col: 2, rowStart: 0, rowEnd: 2, thickness: 0.14, structural: true },
    ],
    `${lowerId}`,
    extT,
    intT,
  );
  const lowerOpenings: Opening[] = [];
  const lowerRooms: Room[] = [
    {
      id: `${lowerId}_bed_g`,
      name: isWalkout ? 'Guest Suite' : 'Living Room',
      zone: isWalkout ? 'private' : 'public',
      polygon: [[X0, Y0], [X1, Y0], [X1, Y1], [X0, Y1]],
      floorMaterial: 'oak',
      fflOffsetM: 0,
    },
    {
      id: `${lowerId}_hall`,
      name: isWalkout ? 'Lower Lounge & Stair' : 'Foyer & Stair Hall',
      zone: 'public',
      polygon: [[X1, Y0], [X2, Y0], [X2, Y1], [X1, Y1]],
      floorMaterial: 'oak',
      fflOffsetM: 0,
    },
    {
      id: `${lowerId}_resil`,
      name: program.includeResilience ? 'Resilience Core' : 'Study / Flex',
      zone: program.includeResilience ? 'service' : 'public',
      polygon: [[X2, Y0], [X3, Y0], [X3, Y1], [X2, Y1]],
      floorMaterial: program.includeResilience ? 'concrete' : 'oak',
      fflOffsetM: program.includeResilience ? -0.05 : 0,
    },
    {
      id: `${lowerId}_bath`,
      name: isWalkout ? 'Lower Bath' : 'Powder & Laundry',
      zone: 'service',
      polygon: [[X0, Y1], [X1, Y1], [X1, Y2], [X0, Y2]],
      floorMaterial: 'limestone',
      fflOffsetM: 0,
    },
    {
      id: `${lowerId}_south_c`,
      name: isWalkout ? 'Garden Lounge' : 'Kitchen & Dining',
      zone: 'public',
      polygon: [[X1, Y1], [X2, Y1], [X2, Y2], [X1, Y2]],
      floorMaterial: 'terrazzo',
      fflOffsetM: 0,
    },
    {
      id: `${lowerId}_south_e`,
      name: isWalkout ? 'Workshop / Storage' : 'Family Dining',
      zone: isWalkout ? 'service' : 'public',
      polygon: [[X2, Y1], [X3, Y1], [X3, Y2], [X2, Y2]],
      floorMaterial: isWalkout ? 'concrete' : 'oak',
      fflOffsetM: 0,
    },
  ];
  const lowerFurniture: FurnitureItem[] = [];
  if (isWalkout) {
    populateBedroomFurniture(lowerFurniture, `${lowerId}_gs`, X0, Y0, X1, Y1, false);
    lowerFurniture.push(
      makeFurniture(`${lowerId}_sofa`, 'sofa-3seat', (X1 + X2) * 0.5, (Y1 + Y2) * 0.5 - 0.35, 0),
      makeFurniture(`${lowerId}_ct`, 'coffee-table', (X1 + X2) * 0.5, Y2 - 0.85, 0),
    );
  } else {
    lowerFurniture.push(
      makeFurniture(`${lowerId}_sofa`, 'sofa-3seat', (X0 + X1) * 0.5, Y0 + 1.3, 0),
      makeFurniture(`${lowerId}_ct`, 'coffee-table', (X0 + X1) * 0.5, Y0 + 2.35, 0),
      makeFurniture(`${lowerId}_dt`, 'dining-table-6', (X1 + X2) * 0.5, (Y1 + Y2) * 0.5, 0),
      makeFurniture(`${lowerId}_fr`, 'fridge', X2 + 0.55, Y1 + 0.65, 90),
    );
  }
  populateBathFurniture(lowerFurniture, `${lowerId}_b`, X0, Y1, X1, Y2);
  if (program.includeResilience) {
    populateResilienceFurniture(lowerFurniture, `${lowerId}_rc`, X2, Y0, X3, Y1);
  }

  addCenteredOpening(
    lowerOpenings,
    findWallMatching(lowerWalls, 'h', isWalkout ? Y2 : Y0, X1, X2),
    `${lowerId}_entry`,
    isWalkout ? 'sliding-door' : 'door',
    isWalkout ? 2.4 : 0.95,
    2.2,
    0,
    'left-in',
    0.25,
  );
  addCenteredOpening(
    lowerOpenings,
    findWallMatching(lowerWalls, 'h', Y2, X0, X1),
    `${lowerId}_walk_win`,
    'window',
    1.8,
    1.2,
    1.0,
    'none',
    0,
  );
  if (isWalkout) {
    // Daylight egress window on downhill/west Guest Suite wall
    addCenteredOpening(
      lowerOpenings,
      findWallMatching(lowerWalls, 'v', X0, Y0, Y1),
      `${lowerId}_gs_win`,
      'window',
      2.0,
      1.45,
      0.85,
      'none',
      0,
    );
  } else {
    addCenteredOpening(
      lowerOpenings,
      findWallMatching(lowerWalls, 'h', Y0, X0, X1),
      `${lowerId}_liv_win`,
      'window',
      2.2,
      1.5,
      0.75,
      'none',
      0,
    );
  }
  addCenteredOpening(lowerOpenings, findWallMatching(lowerWalls, 'h', Y1, X1, X2), `${lowerId}_arch`, 'archway', Math.max(1.8, (X2 - X1) * 0.65), 2.4, 0, 'none', 1);
  addCenteredOpening(lowerOpenings, findWallMatching(lowerWalls, 'v', X1, Y0, Y1), `${lowerId}_d1`, 'door', 0.88, 2.1, 0, 'right-in', 0);
  addCenteredOpening(lowerOpenings, findWallMatching(lowerWalls, 'v', X2, Y0, Y1), `${lowerId}_d2`, 'door', 0.85, 2.1, 0, 'left-in', 0);
  addCenteredOpening(lowerOpenings, findWallMatching(lowerWalls, 'v', X1, Y1, Y2), `${lowerId}_d3`, 'door', 0.82, 2.1, 0, 'right-in', 0);
  addCenteredOpening(lowerOpenings, findWallMatching(lowerWalls, 'v', X2, Y1, Y2), `${lowerId}_d4`, 'door', 0.88, 2.1, 0, 'left-in', 0);

  if (terraceDepth > 0 && isWalkout) {
    lowerRooms.push({
      id: `${lowerId}_terrace`,
      name: 'Walk-Out Terrace',
      zone: 'exterior',
      polygon: [[0, D], [W, D], [W, r3(D + terraceDepth)], [0, r3(D + terraceDepth)]],
      floorMaterial: 'decking',
      fflOffsetM: -0.05,
    });
  }

  const stairs: StairRun[] = [
    {
      id: `${lowerId}_stair`,
      x: stairX,
      y: stairY,
      widthM: stairW,
      runLengthM: stairLen,
      riseM: 2.95,
      rotationDeg: 0,
      shape: 'straight',
      riserCount: 16,
      connectsToLevelId: upperId,
    },
  ];

  const lowerLevel: FloorLevel = {
    id: lowerId,
    name: lowerName,
    index: isWalkout ? -1 : 0,
    elevationM: lowerElev,
    storyHeightM: 2.95,
    slabThicknessM: 0.24,
    walls: lowerWalls,
    openings: lowerOpenings,
    rooms: lowerRooms,
    furniture: lowerFurniture,
    stairs,
    voids: [],
  };

  // ---------------- UPPER LEVEL ----------------
  const upperWalls = buildWatertightWalls(
    [X0, X1, X2, X3],
    [Y0, Y1, Y2],
    [{ row: 1, colStart: 0, colEnd: 3 }],
    [
      { col: 1, rowStart: 0, rowEnd: 2, thickness: 0.14, structural: true },
      { col: 2, rowStart: 0, rowEnd: 2, thickness: 0.14, structural: true },
    ],
    `${upperId}`,
    extT,
    intT,
  );
  const upperOpenings: Opening[] = [];
  const upperRooms: Room[] = [];
  const upperFurniture: FurnitureItem[] = [];

  if (isWalkout) {
    // Main Level above walkout: Primary Suite (W), Stair Landing + Great Room (C), Kitchen/Bed2 (E)
    upperRooms.push(
      {
        id: `${upperId}_bed1`,
        name: 'Primary Suite',
        zone: 'private',
        polygon: [[X0, Y0], [X1, Y0], [X1, Y1], [X0, Y1]],
        floorMaterial: 'oak',
        fflOffsetM: 0,
      },
      {
        id: `${upperId}_landing`,
        name: 'Upper Hall & Stair',
        zone: 'circulation',
        polygon: [[X1, Y0], [X2, Y0], [X2, Y1], [X1, Y1]],
        floorMaterial: 'oak',
        fflOffsetM: 0,
      },
      {
        id: `${upperId}_bed2`,
        name: program.bedrooms >= 3 ? 'Bedroom 2' : 'Kitchen & Pantry',
        zone: program.bedrooms >= 3 ? 'private' : 'public',
        polygon: [[X2, Y0], [X3, Y0], [X3, Y1], [X2, Y1]],
        floorMaterial: program.bedrooms >= 3 ? 'parquet' : 'terrazzo',
        fflOffsetM: 0,
      },
      {
        id: `${upperId}_bath1`,
        name: 'Primary Bath',
        zone: 'service',
        polygon: [[X0, Y1], [X1, Y1], [X1, Y2], [X0, Y2]],
        floorMaterial: 'limestone',
        fflOffsetM: 0,
      },
      {
        id: `${upperId}_great`,
        name: 'Great Room',
        zone: 'public',
        polygon: [[X1, Y1], [X2, Y1], [X2, Y2], [X1, Y2]],
        floorMaterial: 'oak',
        fflOffsetM: 0,
      },
      {
        id: `${upperId}_dining`,
        name: program.bedrooms >= 3 ? 'Kitchen & Dining' : 'Dining & View Lounge',
        zone: 'public',
        polygon: [[X2, Y1], [X3, Y1], [X3, Y2], [X2, Y2]],
        floorMaterial: 'terrazzo',
        fflOffsetM: 0,
      },
    );

    populateBedroomFurniture(upperFurniture, `${upperId}_p1`, X0, Y0, X1, Y1, true);
    populateBathFurniture(upperFurniture, `${upperId}_b1`, X0, Y1, X1, Y2);
    upperFurniture.push(
      makeFurniture(`${upperId}_sofa`, 'sofa-3seat', (X1 + X2) * 0.5, Y1 + 1.25, 0),
      makeFurniture(`${upperId}_ct`, 'coffee-table', (X1 + X2) * 0.5, Y2 - 0.85, 0),
      makeFurniture(`${upperId}_dt`, 'dining-table-6', (X2 + X3) * 0.5, (Y1 + Y2) * 0.5, 0),
    );
    if (program.bedrooms >= 3) {
      populateBedroomFurniture(upperFurniture, `${upperId}_p2`, X2, Y0, X3, Y1, false);
      addCenteredOpening(upperOpenings, findWallMatching(upperWalls, 'h', Y0, X2, X3), `${upperId}_b2_win`, 'window', 2.0, 1.45, 0.85, 'none', 0);
    } else {
      upperFurniture.push(
        makeFurniture(`${upperId}_fr`, 'fridge', X2 + 0.55, Y0 + 0.65, 90),
        makeFurniture(`${upperId}_isl`, 'kitchen-island', (X2 + X3) * 0.5, (Y0 + Y1) * 0.55, 0, {
          widthM: Math.min(1.6, Math.max(1.1, (X3 - X2) * 0.42)),
          depthM: 0.85,
        }),
      );
    }
    addCenteredOpening(upperOpenings, findWallMatching(upperWalls, 'h', Y0, X1, X2), `${upperId}_entry`, 'door', 0.95, 2.15, 0, 'left-in', 0.15);
    addCenteredOpening(upperOpenings, findWallMatching(upperWalls, 'h', Y0, X0, X1), `${upperId}_b1_win`, 'window', 2.0, 1.45, 0.85, 'none', 0);
    addCenteredOpening(upperOpenings, findWallMatching(upperWalls, 'h', Y2, X1, X2), `${upperId}_deck_sl`, 'sliding-door', 2.5, 2.2, 0, 'none', 0.3);
    addCenteredOpening(upperOpenings, findWallMatching(upperWalls, 'h', Y1, X1, X2), `${upperId}_arch1`, 'archway', Math.max(1.8, (X2 - X1) * 0.65), 2.4, 0, 'none', 1);
    addCenteredOpening(upperOpenings, findWallMatching(upperWalls, 'v', X2, Y1, Y2), `${upperId}_arch2`, 'archway', Math.max(1.5, (Y2 - Y1) * 0.55), 2.4, 0, 'none', 1);
    addCenteredOpening(upperOpenings, findWallMatching(upperWalls, 'v', X1, Y0, Y1), `${upperId}_d1`, 'door', 0.88, 2.1, 0, 'right-in', 0);
    addCenteredOpening(upperOpenings, findWallMatching(upperWalls, 'v', X2, Y0, Y1), `${upperId}_d2`, 'door', 0.86, 2.1, 0, 'left-in', 0);
    addCenteredOpening(upperOpenings, findWallMatching(upperWalls, 'h', Y1, X0, X1), `${upperId}_d3`, 'door', 0.82, 2.1, 0, 'left-in', 0);

    if (terraceDepth > 0) {
      upperRooms.push({
        id: `${upperId}_deck`,
        name: 'View Deck',
        zone: 'exterior',
        polygon: [[0, D], [W, D], [W, r3(D + terraceDepth)], [0, r3(D + terraceDepth)]],
        floorMaterial: 'decking',
        fflOffsetM: -0.05,
      });
    }
  } else {
    // Standard 2-story Level 2 (sleeping floor)
    upperRooms.push(
      {
        id: `${upperId}_bed1`,
        name: 'Primary Suite',
        zone: 'private',
        polygon: [[X0, Y0], [X1, Y0], [X1, Y1], [X0, Y1]],
        floorMaterial: 'oak',
        fflOffsetM: 0,
      },
      {
        id: `${upperId}_hall`,
        name: 'Upper Landing',
        zone: 'circulation',
        polygon: [[X1, Y0], [X2, Y0], [X2, Y1], [X1, Y1]],
        floorMaterial: 'oak',
        fflOffsetM: 0,
      },
      {
        id: `${upperId}_bed2`,
        name: 'Bedroom 2',
        zone: 'private',
        polygon: [[X2, Y0], [X3, Y0], [X3, Y1], [X2, Y1]],
        floorMaterial: 'parquet',
        fflOffsetM: 0,
      },
      {
        id: `${upperId}_bath1`,
        name: 'Primary Bath',
        zone: 'service',
        polygon: [[X0, Y1], [X1, Y1], [X1, Y2], [X0, Y2]],
        floorMaterial: 'limestone',
        fflOffsetM: 0,
      },
      {
        id: `${upperId}_bath2`,
        name: program.bathrooms >= 2 ? 'Upper Bath 2' : 'Loft Lounge',
        zone: program.bathrooms >= 2 ? 'service' : 'public',
        polygon: [[X1, Y1], [X2, Y1], [X2, Y2], [X1, Y2]],
        floorMaterial: program.bathrooms >= 2 ? 'slate' : 'oak',
        fflOffsetM: 0,
      },
      {
        id: `${upperId}_bed3`,
        name: program.bedrooms >= 3 ? 'Bedroom 3' : 'Study / Studio',
        zone: program.bedrooms >= 3 ? 'private' : 'public',
        polygon: [[X2, Y1], [X3, Y1], [X3, Y2], [X2, Y2]],
        floorMaterial: 'parquet',
        fflOffsetM: 0,
      },
    );

    populateBedroomFurniture(upperFurniture, `${upperId}_p1`, X0, Y0, X1, Y1, true);
    populateBedroomFurniture(upperFurniture, `${upperId}_p2`, X2, Y0, X3, Y1, false);
    populateBathFurniture(upperFurniture, `${upperId}_b1`, X0, Y1, X1, Y2);
    if (program.bathrooms >= 2) {
      populateBathFurniture(upperFurniture, `${upperId}_b2`, X1, Y1, X2, Y2);
    } else {
      upperFurniture.push(makeFurniture(`${upperId}_arm`, 'armchair', (X1 + X2) * 0.5, (Y1 + Y2) * 0.5, 0));
    }
    if (program.bedrooms >= 3) {
      populateBedroomFurniture(upperFurniture, `${upperId}_p3`, X2, Y1, X3, Y2, false);
      addCenteredOpening(upperOpenings, findWallMatching(upperWalls, 'v', X3, Y1, Y2), `${upperId}_b3_win`, 'window', 1.9, 1.45, 0.85, 'none', 0);
    } else {
      upperFurniture.push(makeFurniture(`${upperId}_desk`, 'desk-rect', (X2 + X3) * 0.5, Y1 + 0.85, 0));
    }

    addCenteredOpening(upperOpenings, findWallMatching(upperWalls, 'h', Y0, X0, X1), `${upperId}_b1_win`, 'window', 2.0, 1.45, 0.85, 'none', 0);
    addCenteredOpening(upperOpenings, findWallMatching(upperWalls, 'h', Y0, X2, X3), `${upperId}_b2_win`, 'window', 2.0, 1.45, 0.85, 'none', 0);
    addCenteredOpening(upperOpenings, findWallMatching(upperWalls, 'v', X1, Y0, Y1), `${upperId}_d1`, 'door', 0.88, 2.1, 0, 'right-in', 0);
    addCenteredOpening(upperOpenings, findWallMatching(upperWalls, 'v', X2, Y0, Y1), `${upperId}_d2`, 'door', 0.86, 2.1, 0, 'left-in', 0);
    addCenteredOpening(upperOpenings, findWallMatching(upperWalls, 'h', Y1, X0, X1), `${upperId}_d3`, 'door', 0.82, 2.1, 0, 'left-in', 0);
    addCenteredOpening(upperOpenings, findWallMatching(upperWalls, 'h', Y1, X1, X2), `${upperId}_d4`, 'door', 0.82, 2.1, 0, 'left-in', 0);
    addCenteredOpening(upperOpenings, findWallMatching(upperWalls, 'v', X2, Y1, Y2), `${upperId}_d5`, 'door', 0.86, 2.1, 0, 'left-in', 0);
  }

  const voids: FloorVoid[] = [
    {
      id: `${upperId}_void`,
      name: 'Stairwell Opening',
      polygon: stairwellPoly,
    },
  ];

  const upperLevel: FloorLevel = {
    id: upperId,
    name: upperName,
    index: isWalkout ? 0 : 1,
    elevationM: upperElev,
    storyHeightM: 2.95,
    slabThicknessM: 0.24,
    walls: upperWalls,
    openings: upperOpenings,
    rooms: upperRooms,
    furniture: upperFurniture,
    stairs: [],
    voids,
  };

  return {
    levels: [lowerLevel, upperLevel],
    activeLevelId: isWalkout ? upperId : lowerId,
  };
}

/* -------------------------------------------------------------------------- */
/* Public Progressive Site Generator                                          */
/* -------------------------------------------------------------------------- */

/**
 * Generates a site-aware, code-compliant 1- or 2-story `PlinthPlan` sized inside
 * the largest inscribed axis-aligned rectangle of `site.buildablePolygon`.
 */
export function generateProgressivePlanOnSite(
  site: SiteTopography,
  program: ProgressiveProgram,
  units: UnitSystem = 'imperial',
): PlinthPlan {
  const envelope =
    site.buildablePolygon.length >= 3
      ? site.buildablePolygon
      : site.parcelPolygon;
  const rect = findLargestInscribedRect(envelope);

  const gridModuleM = units === 'imperial' ? 0.4064 : 0.3;
  const useTerrace = program.includeTerrace && rect.height >= 9.6;
  const terraceDepth = useTerrace ? 2.4 : 0;

  const availW = rect.width;
  const availD = Math.max(5.5, rect.height - terraceDepth);

  const rawW =
    availW >= 9.0
      ? clamp(availW, 9.0, 16.0)
      : Math.max(5.5, availW);
  const rawD =
    availD >= 7.5
      ? clamp(availD, 7.5, 11.0)
      : Math.max(5.5, availD);

  const W = availW >= 9.0 ? snapDownToModule(rawW, gridModuleM) : r3(rawW);
  const D = availD >= 7.5 ? snapDownToModule(rawD, gridModuleM) : r3(rawD);

  const isTwoStory = program.stories === 2 || program.includeWalkout;

  let levels: FloorLevel[];
  let activeLevelId: string;

  if (isTwoStory) {
    const built = buildTwoStoryLevels(W, D, program, terraceDepth);
    levels = built.levels;
    activeLevelId = built.activeLevelId;
  } else {
    const lvl = buildSingleStoryLevel(
      'lvl_1',
      'Level 1',
      0,
      0,
      W,
      D,
      program,
      terraceDepth,
    );
    levels = [lvl];
    activeLevelId = lvl.id;
  }

  // Place building footprint cleanly centered inside the inscribed rectangle
  const rectCx = (rect.minX + rect.maxX) * 0.5;
  const rectCy = (rect.minY + rect.maxY) * 0.5;
  const totalDepth = D + terraceDepth;

  const siteCopy = cloneSite(site);
  siteCopy.placement = {
    offsetX: r3(rectCx - W * 0.5),
    offsetY: r3(rectCy - totalDepth * 0.5),
    rotationDeg: 0,
    padElevationM: siteCopy.placement.padElevationM,
  };

  const planName =
    program.name?.trim() ||
    (program.includeWalkout
      ? `${program.bedrooms}BR Walk-Out Villa`
      : program.stories === 2
        ? `${program.bedrooms}BR Two-Story Residence`
        : `${program.bedrooms}BR Site-Fit Residence`);

  const draft: PlinthPlan = syncActiveLevelFields(
    {
      schemaVersion: 2,
      meta: {
        id: createEntityId('plan'),
        name: planName.slice(0, 100),
        description: `Site-adapted ${program.bedrooms}-bedroom, ${program.bathrooms}-bath ${
          program.includeWalkout ? 'walk-out' : `${program.stories}-story`
        } plan generated inside parcel setbacks.`,
        units,
        ceilingHeightM: 2.71,
        gridModuleM,
        source: {
          kind: 'user',
          notes: ['Generated from site buildable envelope & program constraints.'],
        },
        updatedAt: new Date().toISOString(),
      },
      walls: [],
      openings: [],
      rooms: [],
      furniture: [],
      stairs: [],
      voids: [],
      measurements: [],
      levels,
      activeLevelId,
      site: siteCopy,
    },
    activeLevelId,
  );

  // Seat pad cleanly above grade (or daylighting lower walk-out level)
  const cutFill = analyzeCutFill(draft, siteCopy);
  siteCopy.placement.padElevationM = cutFill.recommendedPadElevationM;
  draft.site = siteCopy;

  return PlinthPlanSchema.parse(draft);
}
