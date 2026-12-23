import { getMaterialSpec } from '../catalog/materials';
import {
  type AuditFinding,
  type Opening,
  type PlinthPlan,
  type Point2D,
  type Room,
  type RoomTakeoffRow,
  type TakeoffSummary,
  type UnitSystem,
  type WallSegment,
} from '../schema/plan';
import {
  obbCorners,
  obbsOverlap,
  openingWorldEndpoints,
  pointToSegmentDistance,
  polygonArea,
  polygonBounds,
  polygonCentroid,
  segmentLength,
} from './geometry';

const SQM_TO_SQFT = 10.7639104167;
const M_TO_FT = 3.280839895;

const SLEEPING_ROOM_RE = /\b(bed|bedroom|master|primary|suite|sleeping|guest)\b/i;
const EXCLUDE_NON_SLEEPING_RE = /\b(bath|bathroom|wc|toilet|powder|shower|closet|dressing|laundry|hall|foyer|entry|kitchen|living|dining)\b/i;

function fmtArea(sqm: number, units: UnitSystem): string {
  if (units === 'imperial') {
    return `${Math.round(sqm * SQM_TO_SQFT).toLocaleString('en-US')} sq ft`;
  }
  return `${sqm.toFixed(1)} m²`;
}

function fmtLen(m: number, units: UnitSystem): string {
  if (units === 'imperial') {
    const totalIn = Math.round(m * M_TO_FT * 12);
    const ft = Math.floor(totalIn / 12);
    const inch = totalIn % 12;
    return inch === 0 ? `${ft}'` : `${ft}' ${inch}"`;
  }
  return `${m.toFixed(2)} m`;
}

function isIntentionalPairing(aCatalog: string, bCatalog: string): boolean {
  const isDiningTable = (id: string) => id === 'dining-table-4' || id === 'dining-table-6';
  const isDesk = (id: string) => id === 'desk-rect' || id === 'desk-l' || id === 'vanity-table';
  if ((isDiningTable(aCatalog) && bCatalog === 'dining-chair') || (isDiningTable(bCatalog) && aCatalog === 'dining-chair')) {
    return true;
  }
  if ((isDesk(aCatalog) && bCatalog === 'office-chair') || (isDesk(bCatalog) && aCatalog === 'office-chair')) {
    return true;
  }
  return false;
}

function isWallOnRoomBoundary(wall: WallSegment, room: Room, toleranceM = 0.25): boolean {
  const mid: Point2D = [
    (wall.start[0] + wall.end[0]) / 2,
    (wall.start[1] + wall.end[1]) / 2,
  ];
  const poly = room.polygon;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    if (pointToSegmentDistance(mid, a, b).distance <= toleranceM) {
      return true;
    }
  }
  return false;
}

function isOpeningNearRoom(opening: Opening, wall: WallSegment, room: Room, toleranceM = 0.3): boolean {
  const { center } = openingWorldEndpoints(wall, opening);
  const poly = room.polygon;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    if (pointToSegmentDistance(center, a, b).distance <= toleranceM) {
      return true;
    }
  }
  // Fallback: check bounding box proximity if wall spans multiple rooms
  return isWallOnRoomBoundary(wall, room, toleranceM);
}

/**
 * Runs Plinth's spatial, IRC building code, ergonomic clearance, and modular
 * grid audit checks against a floorplan.
 */
export function auditFloorplan(
  plan: PlinthPlan,
  units: UnitSystem = plan.meta.units ?? 'imperial',
): AuditFinding[] {
  const findings: AuditFinding[] = [];

  // 1. Empty plan check
  if (plan.walls.length === 0 && plan.rooms.length === 0) {
    findings.push({
      id: 'empty-plan',
      severity: 'pass',
      category: 'geometry',
      title: 'Ready to draft',
      detail: 'Draw a room box, place walls, or import an agent-generated plan to run spatial and IRC checks.',
    });
    return findings;
  }

  const wallById = new Map<string, WallSegment>(plan.walls.map((w) => [w.id, w]));

  // 2. Watertight exterior perimeter check
  const extWalls = plan.walls.filter((w) => w.exterior);
  if (extWalls.length > 0) {
    const endpointMap = new Map<string, { pt: Point2D; count: number; wallId: string }>();
    const snapKey = (pt: Point2D): string =>
      `${Math.round(pt[0] * 20) / 20},${Math.round(pt[1] * 20) / 20}`;

    for (const wall of extWalls) {
      for (const pt of [wall.start, wall.end]) {
        const key = snapKey(pt);
        const existing = endpointMap.get(key);
        if (existing) {
          existing.count += 1;
        } else {
          endpointMap.set(key, { pt: [pt[0], pt[1]], count: 1, wallId: wall.id });
        }
      }
    }

    const dangling = [...endpointMap.values()].filter((e) => e.count < 2);
    if (dangling.length > 0) {
      for (let i = 0; i < dangling.length; i++) {
        const ep = dangling[i]!;
        findings.push({
          id: `ext-open-${i}`,
          severity: 'error',
          category: 'geometry',
          title: 'Open exterior wall endpoint',
          detail: `Exterior wall endpoint at (${ep.pt[0].toFixed(2)}m, ${ep.pt[1].toFixed(2)}m) does not connect to another exterior wall.`,
          focusPoint: ep.pt,
          targetRef: { kind: 'wall', id: ep.wallId },
        });
      }
    } else {
      findings.push({
        id: 'ext-watertight',
        severity: 'pass',
        category: 'geometry',
        title: 'Watertight exterior perimeter',
        detail: `All ${extWalls.length} exterior wall segment(s) form a closed structural envelope.`,
      });
    }
  } else {
    findings.push({
      id: 'ext-none',
      severity: 'warning',
      category: 'geometry',
      title: 'No exterior walls marked',
      detail: 'Mark perimeter walls as Exterior to enable envelope closure and bedroom egress checks.',
    });
  }

  // 3. Minimum room area & span (IRC R304)
  for (const room of plan.rooms) {
    if (room.zone === 'exterior') continue;
    const area = polygonArea(room.polygon);
    const bounds = polygonBounds(room.polygon);
    const shortSpan = Math.min(bounds.width, bounds.height);
    const centroid = polygonCentroid(room.polygon);
    const isHabitable = room.zone === 'public' || room.zone === 'private';

    if (isHabitable && area < 6.5) {
      findings.push({
        id: `irc-area-${room.id}`,
        severity: 'error',
        category: 'code',
        title: `Habitable room below IRC R304 minimum: ${room.name}`,
        detail: `Area ${fmtArea(area, units)} is below the 70 sq ft (6.5 m²) habitable minimum.`,
        focusPoint: centroid,
        targetRef: { kind: 'room', id: room.id },
      });
    } else if (!isHabitable && area < 2.0) {
      findings.push({
        id: `svc-area-${room.id}`,
        severity: 'warning',
        category: 'code',
        title: `Compact ${room.zone} room: ${room.name}`,
        detail: `Area ${fmtArea(area, units)} is below 2.0 m² (21.5 sq ft); verify fixture and door swing clearances.`,
        focusPoint: centroid,
        targetRef: { kind: 'room', id: room.id },
      });
    }

    if (isHabitable && shortSpan < 2.13) {
      findings.push({
        id: `irc-span-${room.id}`,
        severity: 'warning',
        category: 'code',
        title: `Narrow habitable span: ${room.name}`,
        detail: `Shortest bounding span ${fmtLen(shortSpan, units)} is below the 7' (2.13 m) IRC R304 guideline.`,
        focusPoint: centroid,
        targetRef: { kind: 'room', id: room.id },
      });
    }
  }

  // 4. Sleeping room egress & glazing (IRC R303 / R310)
  for (const room of plan.rooms) {
    if (room.zone === 'exterior' || room.zone === 'service') continue;
    if (!SLEEPING_ROOM_RE.test(room.name) || EXCLUDE_NON_SLEEPING_RE.test(room.name)) {
      continue;
    }

    const area = polygonArea(room.polygon);
    const centroid = polygonCentroid(room.polygon);
    let glazingAreaSqm = 0;
    let exteriorWindowCount = 0;

    for (const op of plan.openings) {
      if (op.kind !== 'window' && op.kind !== 'sliding-door') continue;
      const host = wallById.get(op.wallId);
      if (!host || !host.exterior) continue;
      if (!isOpeningNearRoom(op, host, room, 0.3)) continue;
      exteriorWindowCount += 1;
      glazingAreaSqm += op.widthM * op.heightM;
    }

    const ratioPct = area > 0 ? (glazingAreaSqm / area) * 100 : 0;
    if (exteriorWindowCount === 0) {
      findings.push({
        id: `egress-${room.id}`,
        severity: 'error',
        category: 'code',
        title: `Missing egress window: ${room.name}`,
        detail: 'Sleeping rooms require at least one exterior window or egress opening (IRC R310).',
        focusPoint: centroid,
        targetRef: { kind: 'room', id: room.id },
      });
    } else if (glazingAreaSqm < area * 0.08) {
      findings.push({
        id: `glazing-${room.id}`,
        severity: 'warning',
        category: 'code',
        title: `Low glazing ratio: ${room.name}`,
        detail: `${glazingAreaSqm.toFixed(2)} m² glazing equals ${ratioPct.toFixed(1)}% of floor area (IRC R303 target >= 8%).`,
        focusPoint: centroid,
        targetRef: { kind: 'room', id: room.id },
      });
    } else {
      findings.push({
        id: `egress-ok-${room.id}`,
        severity: 'pass',
        category: 'code',
        title: `Egress & daylight OK: ${room.name}`,
        detail: `${exteriorWindowCount} exterior window(s), ${ratioPct.toFixed(1)}% glazing-to-floor ratio (IRC R303 >= 8%).`,
        focusPoint: centroid,
        targetRef: { kind: 'room', id: room.id },
      });
    }
  }

  // 5. Furniture OBB overlap checks (skip rugs and intentional table/chair sets)
  const collidable = plan.furniture
    .filter((f) => f.catalogId !== 'rug-rect')
    .map((item) => ({ item, corners: obbCorners(item) }));

  let overlapCount = 0;
  for (let i = 0; i < collidable.length; i++) {
    const a = collidable[i]!;
    for (let j = i + 1; j < collidable.length; j++) {
      const b = collidable[j]!;
      if (isIntentionalPairing(a.item.catalogId, b.item.catalogId)) continue;
      if (obbsOverlap(a.corners, b.corners)) {
        overlapCount += 1;
        const mid: Point2D = [
          (a.item.x + b.item.x) / 2,
          (a.item.y + b.item.y) / 2,
        ];
        findings.push({
          id: `furn-overlap-${a.item.id}-${b.item.id}`,
          severity: 'warning',
          category: 'ergonomics',
          title: 'Furniture footprint overlap',
          detail: `"${a.item.label ?? a.item.catalogId}" overlaps "${b.item.label ?? b.item.catalogId}".`,
          focusPoint: mid,
          targetRef: { kind: 'furniture', id: a.item.id },
        });
      }
    }
  }
  if (overlapCount === 0 && collidable.length > 0) {
    findings.push({
      id: 'furn-clear',
      severity: 'pass',
      category: 'ergonomics',
      title: 'No furniture collisions',
      detail: `Checked ${collidable.length} fixture/furniture footprint(s) with no unintended overlaps.`,
    });
  }

  // 6. Modular grid alignment on exterior walls
  const gridM = plan.meta.gridModuleM;
  if (extWalls.length > 0 && gridM > 0.01) {
    const tol = 0.025;
    const offGrid: WallSegment[] = [];
    for (const wall of extWalls) {
      const len = segmentLength(wall.start, wall.end);
      const remainder = len % gridM;
      const distToGrid = Math.min(remainder, gridM - remainder);
      if (distToGrid > tol) {
        offGrid.push(wall);
      }
    }
    if (offGrid.length === 0) {
      findings.push({
        id: 'modular-pass',
        severity: 'pass',
        category: 'modular',
        title: 'Modular grid aligned',
        detail: `All ${extWalls.length} exterior wall segment(s) align within ±25 mm of the ${fmtLen(gridM, units)} module.`,
      });
    } else {
      const sample = offGrid[0]!;
      const mid: Point2D = [
        (sample.start[0] + sample.end[0]) / 2,
        (sample.start[1] + sample.end[1]) / 2,
      ];
      findings.push({
        id: 'modular-warn',
        severity: 'warning',
        category: 'modular',
        title: `${offGrid.length} exterior wall(s) off modular grid`,
        detail: `Lengths deviate by more than ±25 mm from the ${fmtLen(gridM, units)} structural module.`,
        focusPoint: mid,
        targetRef: { kind: 'wall', id: sample.id },
      });
    }
  }

  // 7. Opening bounds & host wall clearance check
  let openingIssues = 0;
  for (const op of plan.openings) {
    const host = wallById.get(op.wallId);
    if (!host) {
      openingIssues += 1;
      findings.push({
        id: `op-dangling-${op.id}`,
        severity: 'error',
        category: 'geometry',
        title: 'Dangling opening',
        detail: `Opening "${op.id}" (${op.kind}) references missing wall "${op.wallId}".`,
        targetRef: { kind: 'opening', id: op.id },
      });
      continue;
    }
    const wallLen = segmentLength(host.start, host.end);
    if (op.offsetM < -0.01 || op.offsetM + op.widthM > wallLen + 0.02) {
      openingIssues += 1;
      const { center } = openingWorldEndpoints(host, op);
      findings.push({
        id: `op-bounds-${op.id}`,
        severity: 'error',
        category: 'geometry',
        title: 'Opening exceeds host wall',
        detail: `${op.kind} width ${fmtLen(op.widthM, units)} at offset ${fmtLen(op.offsetM, units)} exceeds wall length ${fmtLen(wallLen, units)}.`,
        focusPoint: center,
        targetRef: { kind: 'opening', id: op.id },
      });
    }
  }
  if (openingIssues === 0 && plan.openings.length > 0) {
    findings.push({
      id: 'op-clear-pass',
      severity: 'pass',
      category: 'geometry',
      title: 'All openings fit host walls',
      detail: `${plan.openings.length} door, window, slider, and archway opening(s) sit within valid wall bounds.`,
    });
  }

  return findings;
}

/**
 * Computes finish material quantities, wall footprint, net-to-gross efficiency,
 * exterior perimeter length, and an illustrative AACE Class 4 cost band (-15% / Expected / +25%).
 */
export function computeTakeoff(plan: PlinthPlan): TakeoffSummary {
  const rows: RoomTakeoffRow[] = [];
  let netAreaSqm = 0;
  let sumMid = 0;

  for (const room of plan.rooms) {
    const mat = getMaterialSpec(room.floorMaterial);
    const areaSqm = polygonArea(room.polygon);
    const wasteSqm = areaSqm * (mat.wastePct / 100);
    const orderedSqm = areaSqm + wasteSqm;

    const costLow = orderedSqm * mat.costPerSqmLow;
    const costMid = orderedSqm * mat.costPerSqmMid;
    const costHigh = orderedSqm * mat.costPerSqmHigh;

    if (room.zone !== 'exterior') {
      netAreaSqm += areaSqm;
    }
    sumMid += costMid;

    rows.push({
      roomId: room.id,
      name: room.name,
      zone: room.zone,
      materialId: room.floorMaterial,
      areaSqm,
      wasteSqm,
      costLow,
      costMid,
      costHigh,
    });
  }

  let wallFootprintSqm = 0;
  let exteriorWallLengthM = 0;
  for (const wall of plan.walls) {
    const len = segmentLength(wall.start, wall.end);
    wallFootprintSqm += len * wall.thicknessM;
    if (wall.exterior) {
      exteriorWallLengthM += len;
    }
  }

  const grossAreaSqm = netAreaSqm + wallFootprintSqm;
  const efficiencyPct = grossAreaSqm > 0 ? (netAreaSqm / grossAreaSqm) * 100 : 0;

  // Illustrative AACE Class 4 band (-15% / Expected / +25%)
  const totalMid = sumMid;
  const totalLow = totalMid * 0.85;
  const totalHigh = totalMid * 1.25;

  return {
    rows,
    netAreaSqm,
    wallFootprintSqm,
    grossAreaSqm,
    efficiencyPct,
    exteriorWallLengthM,
    totalLow,
    totalMid,
    totalHigh,
  };
}
