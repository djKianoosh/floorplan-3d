import { getMaterialSpec } from '../catalog/materials';
import {
  getActiveLevel,
  getLevelShortLabel,
  getPlanLevels,
  type AuditFinding,
  type FloorLevel,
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
import { analyzeCutFill } from './sitePlacement';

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

function auditSingleLevel(
  level: FloorLevel,
  gridM: number,
  units: UnitSystem,
  isMulti: boolean,
): AuditFinding[] {
  const findings: AuditFinding[] = [];
  const idPrefix = isMulti ? `${level.id}_` : '';
  const titleTag = isMulti ? `[${getLevelShortLabel(level)}] ` : '';
  const wallById = new Map<string, WallSegment>(level.walls.map((w) => [w.id, w]));

  // 1. Watertight exterior perimeter check
  const extWalls = level.walls.filter((w) => w.exterior);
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
          id: `${idPrefix}ext-open-${i}`,
          severity: 'error',
          category: 'geometry',
          title: `${titleTag}Open exterior wall endpoint`,
          detail: `Exterior wall endpoint at (${ep.pt[0].toFixed(2)}m, ${ep.pt[1].toFixed(2)}m) does not connect to another exterior wall.`,
          levelId: level.id,
          focusPoint: ep.pt,
          targetRef: { kind: 'wall', id: ep.wallId },
        });
      }
    } else {
      findings.push({
        id: `${idPrefix}ext-watertight`,
        severity: 'pass',
        category: 'geometry',
        title: `${titleTag}Watertight exterior perimeter`,
        detail: `All ${extWalls.length} exterior wall segment(s) form a closed structural envelope.`,
        levelId: level.id,
      });
    }
  } else {
    findings.push({
      id: `${idPrefix}ext-none`,
      severity: 'warning',
      category: 'geometry',
      title: `${titleTag}No exterior walls marked`,
      detail: 'Mark perimeter walls as Exterior to enable envelope closure and bedroom egress checks.',
      levelId: level.id,
    });
  }

  // 2. Minimum room area & span (IRC R304)
  for (const room of level.rooms) {
    if (room.zone === 'exterior') continue;
    const area = polygonArea(room.polygon);
    const bounds = polygonBounds(room.polygon);
    const shortSpan = Math.min(bounds.width, bounds.height);
    const centroid = polygonCentroid(room.polygon);
    const isHabitable = room.zone === 'public' || room.zone === 'private';

    if (isHabitable && area < 6.5) {
      findings.push({
        id: `${idPrefix}irc-area-${room.id}`,
        severity: 'error',
        category: 'code',
        title: `${titleTag}Habitable room below IRC R304 minimum: ${room.name}`,
        detail: `Area ${fmtArea(area, units)} is below the 70 sq ft (6.5 m²) habitable minimum.`,
        levelId: level.id,
        focusPoint: centroid,
        targetRef: { kind: 'room', id: room.id },
      });
    } else if (!isHabitable && area < 2.0) {
      findings.push({
        id: `${idPrefix}svc-area-${room.id}`,
        severity: 'warning',
        category: 'code',
        title: `${titleTag}Compact ${room.zone} room: ${room.name}`,
        detail: `Area ${fmtArea(area, units)} is below 2.0 m² (21.5 sq ft); verify fixture and door swing clearances.`,
        levelId: level.id,
        focusPoint: centroid,
        targetRef: { kind: 'room', id: room.id },
      });
    }

    if (isHabitable && shortSpan < 2.13) {
      findings.push({
        id: `${idPrefix}irc-span-${room.id}`,
        severity: 'warning',
        category: 'code',
        title: `${titleTag}Narrow habitable span: ${room.name}`,
        detail: `Shortest bounding span ${fmtLen(shortSpan, units)} is below the 7' (2.13 m) IRC R304 guideline.`,
        levelId: level.id,
        focusPoint: centroid,
        targetRef: { kind: 'room', id: room.id },
      });
    }
  }

  // 3. Sleeping room egress & glazing (IRC R303 / R310)
  for (const room of level.rooms) {
    if (room.zone === 'exterior' || room.zone === 'service') continue;
    if (!SLEEPING_ROOM_RE.test(room.name) || EXCLUDE_NON_SLEEPING_RE.test(room.name)) {
      continue;
    }

    const area = polygonArea(room.polygon);
    const centroid = polygonCentroid(room.polygon);
    let glazingAreaSqm = 0;
    let exteriorWindowCount = 0;

    for (const op of level.openings) {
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
        id: `${idPrefix}egress-${room.id}`,
        severity: 'error',
        category: 'code',
        title: `${titleTag}Missing egress window: ${room.name}`,
        detail: 'Sleeping rooms require at least one exterior window or egress opening (IRC R310).',
        levelId: level.id,
        focusPoint: centroid,
        targetRef: { kind: 'room', id: room.id },
      });
    } else if (glazingAreaSqm < area * 0.08) {
      findings.push({
        id: `${idPrefix}glazing-${room.id}`,
        severity: 'warning',
        category: 'code',
        title: `${titleTag}Low glazing ratio: ${room.name}`,
        detail: `${glazingAreaSqm.toFixed(2)} m² glazing equals ${ratioPct.toFixed(1)}% of floor area (IRC R303 target >= 8%).`,
        levelId: level.id,
        focusPoint: centroid,
        targetRef: { kind: 'room', id: room.id },
      });
    } else {
      findings.push({
        id: `${idPrefix}egress-ok-${room.id}`,
        severity: 'pass',
        category: 'code',
        title: `${titleTag}Egress & daylight OK: ${room.name}`,
        detail: `${exteriorWindowCount} exterior window(s), ${ratioPct.toFixed(1)}% glazing-to-floor ratio (IRC R303 >= 8%).`,
        levelId: level.id,
        focusPoint: centroid,
        targetRef: { kind: 'room', id: room.id },
      });
    }
  }

  // 4. Furniture OBB overlap checks (skip rugs and intentional table/chair sets)
  const collidable = level.furniture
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
          id: `${idPrefix}furn-overlap-${a.item.id}-${b.item.id}`,
          severity: 'warning',
          category: 'ergonomics',
          title: `${titleTag}Furniture footprint overlap`,
          detail: `"${a.item.label ?? a.item.catalogId}" overlaps "${b.item.label ?? b.item.catalogId}".`,
          levelId: level.id,
          focusPoint: mid,
          targetRef: { kind: 'furniture', id: a.item.id },
        });
      }
    }
  }
  if (overlapCount === 0 && collidable.length > 0) {
    findings.push({
      id: `${idPrefix}furn-clear`,
      severity: 'pass',
      category: 'ergonomics',
      title: `${titleTag}No furniture collisions`,
      detail: `Checked ${collidable.length} fixture/furniture footprint(s) with no unintended overlaps.`,
      levelId: level.id,
    });
  }

  // 5. Modular grid alignment on exterior walls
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
        id: `${idPrefix}modular-pass`,
        severity: 'pass',
        category: 'modular',
        title: `${titleTag}Modular grid aligned`,
        detail: `All ${extWalls.length} exterior wall segment(s) align within ±25 mm of the ${fmtLen(gridM, units)} module.`,
        levelId: level.id,
      });
    } else {
      const sample = offGrid[0]!;
      const mid: Point2D = [
        (sample.start[0] + sample.end[0]) / 2,
        (sample.start[1] + sample.end[1]) / 2,
      ];
      findings.push({
        id: `${idPrefix}modular-warn`,
        severity: 'warning',
        category: 'modular',
        title: `${titleTag}${offGrid.length} exterior wall(s) off modular grid`,
        detail: `Lengths deviate by more than ±25 mm from the ${fmtLen(gridM, units)} structural module.`,
        levelId: level.id,
        focusPoint: mid,
        targetRef: { kind: 'wall', id: sample.id },
      });
    }
  }

  // 6. Opening bounds & host wall clearance check
  let openingIssues = 0;
  for (const op of level.openings) {
    const host = wallById.get(op.wallId);
    if (!host) {
      openingIssues += 1;
      findings.push({
        id: `${idPrefix}op-dangling-${op.id}`,
        severity: 'error',
        category: 'geometry',
        title: `${titleTag}Dangling opening`,
        detail: `Opening "${op.id}" (${op.kind}) references missing wall "${op.wallId}".`,
        levelId: level.id,
        targetRef: { kind: 'opening', id: op.id },
      });
      continue;
    }
    const wallLen = segmentLength(host.start, host.end);
    if (op.offsetM < -0.01 || op.offsetM + op.widthM > wallLen + 0.02) {
      openingIssues += 1;
      const { center } = openingWorldEndpoints(host, op);
      findings.push({
        id: `${idPrefix}op-bounds-${op.id}`,
        severity: 'error',
        category: 'geometry',
        title: `${titleTag}Opening exceeds host wall`,
        detail: `${op.kind} width ${fmtLen(op.widthM, units)} at offset ${fmtLen(op.offsetM, units)} exceeds wall length ${fmtLen(wallLen, units)}.`,
        levelId: level.id,
        focusPoint: center,
        targetRef: { kind: 'opening', id: op.id },
      });
    }
  }
  if (openingIssues === 0 && level.openings.length > 0) {
    findings.push({
      id: `${idPrefix}op-clear-pass`,
      severity: 'pass',
      category: 'geometry',
      title: `${titleTag}All openings fit host walls`,
      detail: `${level.openings.length} door, window, slider, and archway opening(s) sit within valid wall bounds.`,
      levelId: level.id,
    });
  }

  // 7. Stair IRC R311 checks
  const stairs = level.stairs ?? [];
  for (const st of stairs) {
    const riserM = st.riseM / Math.max(1, st.riserCount);
    const treadM = st.runLengthM / Math.max(1, st.riserCount - 1);
    const focus: Point2D = [st.x, st.y];
    let hasIssue = false;

    if (riserM > 0.197) {
      hasIssue = true;
      findings.push({
        id: `${idPrefix}stair-riser-${st.id}`,
        severity: 'error',
        category: 'stairs',
        title: `${titleTag}Stair riser too steep (${st.id})`,
        detail: `Riser height ${(riserM * 1000).toFixed(0)} mm (${(riserM / 0.0254).toFixed(2)}") exceeds IRC R311 max 7.75" (197 mm).`,
        levelId: level.id,
        focusPoint: focus,
        targetRef: { kind: 'stair', id: st.id },
      });
    }

    if (st.widthM < 0.914) {
      hasIssue = true;
      findings.push({
        id: `${idPrefix}stair-width-${st.id}`,
        severity: 'error',
        category: 'stairs',
        title: `${titleTag}Stair clear width too narrow (${st.id})`,
        detail: `Width ${fmtLen(st.widthM, units)} is below IRC R311 minimum 36" (0.914 m).`,
        levelId: level.id,
        focusPoint: focus,
        targetRef: { kind: 'stair', id: st.id },
      });
    }

    // Straight stairs measure treads directly; L/U-turn stairs include landings so use a gentle threshold
    const minTreadThreshold = st.shape === 'straight' ? 0.254 : 0.20;
    if (treadM < minTreadThreshold) {
      hasIssue = true;
      findings.push({
        id: `${idPrefix}stair-tread-${st.id}`,
        severity: 'warning',
        category: 'stairs',
        title: `${titleTag}Shallow stair tread depth (${st.id})`,
        detail: `Effective tread ${(treadM * 1000).toFixed(0)} mm (${(treadM / 0.0254).toFixed(2)}") is below IRC R311 target 10" (254 mm) for ${st.shape} run.`,
        levelId: level.id,
        focusPoint: focus,
        targetRef: { kind: 'stair', id: st.id },
      });
    }

    if (!hasIssue) {
      findings.push({
        id: `${idPrefix}stair-ok-${st.id}`,
        severity: 'pass',
        category: 'stairs',
        title: `${titleTag}Stair IRC R311 OK (${st.id})`,
        detail: `${st.riserCount} risers @ ${(riserM * 1000).toFixed(0)} mm, ${st.shape} tread ~${(treadM * 1000).toFixed(0)} mm, clear width ${fmtLen(st.widthM, units)}.`,
        levelId: level.id,
        focusPoint: focus,
        targetRef: { kind: 'stair', id: st.id },
      });
    }
  }

  return findings;
}

/**
 * Runs Plinth's spatial, IRC building code (R303/R304/R310/R311), ergonomic clearance,
 * modular grid, and site topography audit checks across ALL levels of a floorplan.
 */
export function auditFloorplan(
  plan: PlinthPlan,
  units: UnitSystem = plan.meta.units ?? 'imperial',
): AuditFinding[] {
  const levels = getPlanLevels(plan);
  const isMulti = levels.length > 1;
  const totalEntities = levels.reduce((sum, l) => sum + l.walls.length + l.rooms.length, 0);

  if (totalEntities === 0) {
    return [
      {
        id: 'empty-plan',
        severity: 'pass',
        category: 'geometry',
        title: 'Ready to draft',
        detail: 'Draw a room box, place walls, or import an agent-generated plan to run spatial and IRC checks.',
        levelId: levels[0]?.id,
      },
    ];
  }

  const findings: AuditFinding[] = [];
  let totalStairs = 0;

  for (const level of levels) {
    totalStairs += (level.stairs ?? []).length;
    findings.push(...auditSingleLevel(level, plan.meta.gridModuleM, units, isMulti));
  }

  // Multi-level circulation check
  if (isMulti && totalStairs === 0) {
    const active = getActiveLevel(plan);
    findings.push({
      id: 'multi-missing-stair',
      severity: 'warning',
      category: 'stairs',
      title: 'No vertical circulation stair connecting levels',
      detail: `Plan defines ${levels.length} floor levels with zero stair runs. Add a stair run (IRC R311) to connect levels.`,
      levelId: active.id,
    });
  }

  // Site & topography checks
  if (plan.site) {
    const analysis = analyzeCutFill(plan, plan.site);
    const active = getActiveLevel(plan);

    if (analysis.setbackViolations.length > 0) {
      const worst = analysis.setbackViolations.reduce((best, cur) =>
        cur.overageM > best.overageM ? cur : best,
      );
      findings.push({
        id: 'site-setback-violation',
        severity: 'error',
        category: 'site',
        title: `Footprint violates site setback (${analysis.setbackViolations.length} corner(s))`,
        detail: `Worst overage is ${fmtLen(worst.overageM, units)} outside the buildable envelope (wall "${worst.wallId}"). Adjust building placement or shrink the footprint.`,
        levelId: worst.levelId,
        focusPoint: worst.pointPlan,
        targetRef: { kind: 'wall', id: worst.wallId },
      });
    } else {
      findings.push({
        id: 'site-envelope-ok',
        severity: 'pass',
        category: 'site',
        title: 'Footprint sits inside buildable envelope',
        detail: `All wall endpoints respect parcel setbacks on "${plan.site.name}".`,
        levelId: active.id,
      });
    }

    if (analysis.maxCutM > 1.0) {
      findings.push({
        id: 'site-retaining-wall',
        severity: 'warning',
        category: 'site',
        title: 'Retaining wall & perimeter drain recommended',
        detail: `Maximum terrain cut reaches ${fmtLen(analysis.maxCutM, units)} (~${Math.round(analysis.cutVolumeM3)} m³ cut / ${Math.round(analysis.fillVolumeM3)} m³ fill). Plan for engineered retaining walls and French drainage.`,
        levelId: active.id,
      });
    }

    if (analysis.walkoutRecommended) {
      const drop = analysis.maxTerrainZ - analysis.minTerrainZ;
      findings.push({
        id: 'site-walkout-recommended',
        severity: 'warning',
        category: 'site',
        title: 'Walk-out lower level recommended',
        detail: `Grade drops ${fmtLen(drop, units)} across the single-story footprint. Consider adding a walk-out lower level (B1) to work with the natural slope.`,
        levelId: active.id,
      });
    }
  }

  return findings;
}

/**
 * Computes finish material quantities, wall footprint, net-to-gross efficiency,
 * exterior perimeter length, and an illustrative AACE Class 4 cost band (-15% / Expected / +25%)
 * aggregated across ALL levels of a floorplan.
 */
export function computeTakeoff(plan: PlinthPlan): TakeoffSummary {
  const levels = getPlanLevels(plan);
  const isMulti = levels.length > 1;
  const rows: RoomTakeoffRow[] = [];
  let netAreaSqm = 0;
  let sumMid = 0;
  let wallFootprintSqm = 0;
  let exteriorWallLengthM = 0;

  for (const level of levels) {
    const levelLabel = isMulti ? getLevelShortLabel(level) : undefined;

    for (const room of level.rooms) {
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
        levelId: level.id,
        ...(levelLabel ? { levelLabel } : {}),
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

    for (const wall of level.walls) {
      const len = segmentLength(wall.start, wall.end);
      wallFootprintSqm += len * wall.thicknessM;
      if (wall.exterior) {
        exteriorWallLengthM += len;
      }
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
