import * as THREE from 'three';
import { getMaterialSpec } from '../catalog/materials';
import {
  getActiveLevel,
  getPlanLevels,
  type FloorLevel,
  type FloorVoid,
  type LevelSliceMode3D,
  type Opening,
  type PlinthPlan,
  type Point2D,
  type Room,
  type SelectionTarget,
  type StairRun,
  type WallRenderMode,
  type WallSegment,
} from '../schema/plan';
import { getFloorTextureSet, getWallTextureSet } from './textures3d';

export interface PlanBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  centerX: number;
  centerZ: number;
  spanX: number;
  spanZ: number;
  radius: number;
  minFfl: number;
  minElevationM: number;
  maxElevationM: number;
}

export interface InteractiveOpeningHandle {
  openingId: string;
  levelId: string;
  kind: Opening['kind'];
  targetRatio: number;
  currentRatio: number;
  applyRatio: (ratio: number) => void;
}

export interface BuiltArchitecture {
  group: THREE.Group;
  bounds: PlanBounds;
  openingHandles: Map<string, InteractiveOpeningHandle>;
  siteMesh: THREE.Mesh;
  siteMaterial: THREE.MeshStandardMaterial;
  plinthMesh: THREE.Mesh;
}

/** Recursively disposes geometries and materials in an Object3D subtree (leaves shared textures intact). */
export function disposeObject3D(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();

  root.traverse((obj) => {
    if (
      obj instanceof THREE.Mesh ||
      obj instanceof THREE.LineSegments ||
      obj instanceof THREE.Line ||
      obj instanceof THREE.LineLoop
    ) {
      if (obj.geometry) geometries.add(obj.geometry);
      const mat = obj.material;
      if (Array.isArray(mat)) {
        for (const m of mat) materials.add(m);
      } else if (mat) {
        materials.add(mat);
      }
    }
  });

  for (const g of geometries) g.dispose();
  for (const m of materials) m.dispose();
}

/** Ray-casting point-in-polygon check in 2D plan coordinates (x, y). */
export function pointInPolygon(x: number, y: number, polygon: Point2D[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const pi = polygon[i];
    const pj = polygon[j];
    if (!pi || !pj) continue;
    const xi = pi[0];
    const yi = pi[1];
    const xj = pj[0];
    const yj = pj[1];
    const intersect =
      yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/** Returns the ordered subset of levels visible under the current 3D level-slice mode. */
export function getVisibleLevels(
  plan: PlinthPlan,
  activeLevelId: string,
  levelSlice: LevelSliceMode3D,
): FloorLevel[] {
  const levels = getPlanLevels(plan);
  if (levels.length === 0) return [];
  if (levelSlice === 'all') return levels;

  const activeIdx = levels.findIndex((l) => l.id === activeLevelId);
  const idx = activeIdx >= 0 ? activeIdx : 0;

  if (levelSlice === 'active-only') {
    return [levels[idx]!];
  }
  // 'up-to-active'
  return levels.slice(0, idx + 1);
}

/** Returns the finished floor elevation offset (meters) on a specific FloorLevel at local (x, y). */
export function getLevelFflAtPoint(level: FloorLevel, x: number, y: number): number {
  for (const room of level.rooms) {
    if (room.polygon.length >= 3 && pointInPolygon(x, y, room.polygon)) {
      return room.fflOffsetM;
    }
  }
  return 0;
}

/** Returns the finished floor elevation (meters) on the active level at 2D plan coordinate (x, y). */
export function getFflAtPoint(plan: PlinthPlan, x: number, y: number): number {
  const active = getActiveLevel(plan);
  return getLevelFflAtPoint(active, x, y);
}

/** Computes bounding box, center, and elevation bounds across ALL levels of a plan. */
export function computePlanBounds(plan: PlinthPlan): PlanBounds {
  const levels = getPlanLevels(plan);
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let minFfl = 0;
  let minElevationM = Infinity;
  let maxElevationM = -Infinity;

  for (const lvl of levels) {
    minElevationM = Math.min(minElevationM, lvl.elevationM);
    maxElevationM = Math.max(
      maxElevationM,
      lvl.elevationM + (lvl.storyHeightM || plan.meta.ceilingHeightM + 0.24),
    );

    for (const w of lvl.walls) {
      const pad = w.thicknessM * 0.5;
      minX = Math.min(minX, w.start[0] - pad, w.end[0] - pad);
      maxX = Math.max(maxX, w.start[0] + pad, w.end[0] + pad);
      minZ = Math.min(minZ, w.start[1] - pad, w.end[1] - pad);
      maxZ = Math.max(maxZ, w.start[1] + pad, w.end[1] + pad);
    }

    for (const r of lvl.rooms) {
      if (lvl === levels[0]) {
        minFfl = Math.min(minFfl, r.fflOffsetM);
      }
      for (const p of r.polygon) {
        minX = Math.min(minX, p[0]);
        maxX = Math.max(maxX, p[0]);
        minZ = Math.min(minZ, p[1]);
        maxZ = Math.max(maxZ, p[1]);
      }
    }

    for (const f of lvl.furniture) {
      const half = Math.max(f.widthM, f.depthM) * 0.5;
      minX = Math.min(minX, f.x - half);
      maxX = Math.max(maxX, f.x + half);
      minZ = Math.min(minZ, f.y - half);
      maxZ = Math.max(maxZ, f.y + half);
    }

    for (const s of lvl.stairs ?? []) {
      const half = Math.max(s.runLengthM, s.widthM * 2.2) * 0.6;
      minX = Math.min(minX, s.x - half);
      maxX = Math.max(maxX, s.x + half);
      minZ = Math.min(minZ, s.y - half);
      maxZ = Math.max(maxZ, s.y + half);
    }

    for (const v of lvl.voids ?? []) {
      for (const p of v.polygon) {
        minX = Math.min(minX, p[0]);
        maxX = Math.max(maxX, p[0]);
        minZ = Math.min(minZ, p[1]);
        maxZ = Math.max(maxZ, p[1]);
      }
    }
  }

  if (!Number.isFinite(minX)) {
    minX = -4;
    maxX = 4;
    minZ = -4;
    maxZ = 4;
  }
  if (!Number.isFinite(minElevationM)) {
    minElevationM = 0;
    maxElevationM = plan.meta.ceilingHeightM;
  }

  const spanX = Math.max(2, maxX - minX);
  const spanZ = Math.max(2, maxZ - minZ);
  const centerX = (minX + maxX) * 0.5;
  const centerZ = (minZ + maxZ) * 0.5;
  const radius = Math.max(3, Math.hypot(spanX, spanZ) * 0.5);

  return {
    minX,
    maxX,
    minZ,
    maxZ,
    centerX,
    centerZ,
    spanX,
    spanZ,
    radius,
    minFfl,
    minElevationM,
    maxElevationM,
  };
}

/**
 * Architectural structure signature excluding opening.openRatio and site.placement
 * so door animation and pad dragging stay instant at 60fps.
 */
export function computeArchitectureSignature(
  plan: PlinthPlan,
  wallMode: WallRenderMode,
  selection: SelectionTarget | null,
  activeLevelId?: string,
  levelSlice: LevelSliceMode3D = 'all',
): string {
  const resolvedActiveId = activeLevelId ?? plan.activeLevelId ?? getActiveLevel(plan).id;
  const visibleLevels = getVisibleLevels(plan, resolvedActiveId, levelSlice);

  const selKey =
    selection &&
    (selection.kind === 'wall' ||
      selection.kind === 'opening' ||
      selection.kind === 'room' ||
      selection.kind === 'stair' ||
      selection.kind === 'void')
      ? `${selection.kind}:${selection.id}`
      : '';

  const levelsSig = visibleLevels
    .map((lvl) => {
      const wallsSig = lvl.walls
        .map(
          (w) =>
            `${w.id}:${w.start[0].toFixed(3)},${w.start[1].toFixed(3)}-${w.end[0].toFixed(3)},${w.end[1].toFixed(3)}:${w.thicknessM}:${w.heightM ?? ''}:${w.baseElevationM ?? ''}:${w.structural ? 1 : 0}:${w.exterior ? 1 : 0}:${w.finishColor ?? ''}`,
        )
        .join('|');
      const opsSig = lvl.openings
        .map(
          (o) =>
            `${o.id}:${o.wallId}:${o.kind}:${o.offsetM.toFixed(3)}:${o.widthM.toFixed(3)}:${o.heightM.toFixed(3)}:${o.sillHeightM.toFixed(3)}:${o.swing}`,
        )
        .join('|');
      const roomsSig = lvl.rooms
        .map(
          (r) =>
            `${r.id}:${r.floorMaterial}:${r.fflOffsetM.toFixed(3)}:${r.polygon.map((p) => `${p[0].toFixed(3)},${p[1].toFixed(3)}`).join(';')}`,
        )
        .join('|');
      const stairsSig = (lvl.stairs ?? [])
        .map(
          (s) =>
            `${s.id}:${s.x.toFixed(3)},${s.y.toFixed(3)}:${s.widthM.toFixed(3)}:${s.runLengthM.toFixed(3)}:${s.riseM.toFixed(3)}:${s.rotationDeg.toFixed(2)}:${s.shape}:${s.riserCount}`,
        )
        .join('|');
      const voidsSig = (lvl.voids ?? [])
        .map(
          (v) =>
            `${v.id}:${v.polygon.map((p) => `${p[0].toFixed(3)},${p[1].toFixed(3)}`).join(';')}`,
        )
        .join('|');

      return `${lvl.id}@${lvl.elevationM.toFixed(3)}:${lvl.storyHeightM.toFixed(3)}:${lvl.slabThicknessM.toFixed(3)}[${wallsSig}][${opsSig}][${roomsSig}][${stairsSig}][${voidsSig}]`;
    })
    .join('||');

  return `${plan.meta.ceilingHeightM.toFixed(3)}|${wallMode}|${levelSlice}|${resolvedActiveId}|${selKey}|${levelsSig}`;
}

/* -------------------------------------------------------------------------- */
/* Polygon Helpers for Slab Void Cutouts                                      */
/* -------------------------------------------------------------------------- */

function polygonSignedArea2D(poly: Point2D[]): number {
  let area = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    area += a[0] * b[1] - b[0] * a[1];
  }
  return area * 0.5;
}

function isConvexPolygon2D(poly: Point2D[]): boolean {
  if (poly.length < 3) return false;
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const c = poly[(i + 2) % poly.length]!;
    const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.abs(cross) > 1e-6) {
      const s = cross > 0 ? 1 : -1;
      if (sign === 0) sign = s;
      else if (sign !== s) return false;
    }
  }
  return sign !== 0;
}

function clipPolygonToConvex2D(subject: Point2D[], clipPoly: Point2D[]): Point2D[] {
  if (subject.length < 3 || clipPoly.length < 3) return [];
  const ccw = polygonSignedArea2D(clipPoly) >= 0;
  let output = [...subject];

  for (let i = 0; i < clipPoly.length; i++) {
    if (output.length === 0) return [];
    const e1 = clipPoly[i]!;
    const e2 = clipPoly[(i + 1) % clipPoly.length]!;
    const input = output;
    output = [];

    const isInside = (p: Point2D): boolean => {
      const cross = (e2[0] - e1[0]) * (p[1] - e1[1]) - (e2[1] - e1[1]) * (p[0] - e1[0]);
      return ccw ? cross >= -1e-6 : cross <= 1e-6;
    };

    const intersect = (a: Point2D, b: Point2D): Point2D => {
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const ex = e2[0] - e1[0];
      const ey = e2[1] - e1[1];
      const denom = dx * ey - dy * ex;
      if (Math.abs(denom) < 1e-9) return [a[0], a[1]];
      const t = ((e1[0] - a[0]) * ey - (e1[1] - a[1]) * ex) / denom;
      return [a[0] + t * dx, a[1] + t * dy];
    };

    let prev = input[input.length - 1]!;
    let prevIn = isInside(prev);
    for (const cur of input) {
      const curIn = isInside(cur);
      if (curIn) {
        if (!prevIn) output.push(intersect(prev, cur));
        output.push(cur);
      } else if (prevIn) {
        output.push(intersect(prev, cur));
      }
      prev = cur;
      prevIn = curIn;
    }
  }

  return output;
}

function collectRoomVoidHoles(roomPoly: Point2D[], voids: FloorVoid[]): Point2D[][] {
  if (voids.length === 0) return [];
  const convex = isConvexPolygon2D(roomPoly);
  const holes: Point2D[][] = [];

  for (const v of voids) {
    if (v.polygon.length < 3) continue;

    let holePoly: Point2D[] = [];
    if (convex) {
      holePoly = clipPolygonToConvex2D(v.polygon, roomPoly);
    } else {
      const allInside = v.polygon.every((pt) => pointInPolygon(pt[0], pt[1], roomPoly));
      if (allInside) holePoly = v.polygon;
    }

    if (holePoly.length < 3) continue;
    if (Math.abs(polygonSignedArea2D(holePoly)) < 0.02) continue;

    // Slightly inset hole vertices by 2mm toward centroid so boundary-flush voids don't coincide with outer edges
    let cx = 0;
    let cy = 0;
    for (const p of holePoly) {
      cx += p[0];
      cy += p[1];
    }
    cx /= holePoly.length;
    cy /= holePoly.length;

    const insetPoly: Point2D[] = holePoly.map((p) => {
      const dx = cx - p[0];
      const dy = cy - p[1];
      const len = Math.hypot(dx, dy);
      if (len < 0.02) return p;
      const shift = Math.min(0.0025, len * 0.05);
      return [p[0] + (dx / len) * shift, p[1] + (dy / len) * shift];
    });

    holes.push(insetPoly);
  }

  return holes;
}

/**
 * Reorders non-indexed ExtrudeGeometry (already rotated -PI/2 around X) into 3 material groups:
 * 0 = top floor finish (normal.y > 0.5)
 * 1 = underside ceiling soffit (normal.y < -0.5)
 * 2 = perimeter & void cut slab edges
 */
function splitSlabMaterialGroups(rawGeom: THREE.BufferGeometry): THREE.BufferGeometry {
  const geom = rawGeom.index ? rawGeom.toNonIndexed() : rawGeom;
  const posAttr = geom.getAttribute('position');
  const normAttr = geom.getAttribute('normal');
  const uvAttr = geom.getAttribute('uv');
  if (!posAttr || !normAttr) return geom;

  const vertCount = posAttr.count;
  const topVerts: number[] = [];
  const botVerts: number[] = [];
  const sideVerts: number[] = [];

  for (let i = 0; i + 2 < vertCount; i += 3) {
    const avgNy = (normAttr.getY(i) + normAttr.getY(i + 1) + normAttr.getY(i + 2)) / 3;
    if (avgNy > 0.5) topVerts.push(i, i + 1, i + 2);
    else if (avgNy < -0.5) botVerts.push(i, i + 1, i + 2);
    else sideVerts.push(i, i + 1, i + 2);
  }

  const ordered = [...topVerts, ...botVerts, ...sideVerts];
  const newPos = new Float32Array(ordered.length * 3);
  const newNorm = new Float32Array(ordered.length * 3);
  const newUv = uvAttr ? new Float32Array(ordered.length * 2) : null;

  for (let k = 0; k < ordered.length; k++) {
    const src = ordered[k]!;
    newPos[k * 3] = posAttr.getX(src);
    newPos[k * 3 + 1] = posAttr.getY(src);
    newPos[k * 3 + 2] = posAttr.getZ(src);

    newNorm[k * 3] = normAttr.getX(src);
    newNorm[k * 3 + 1] = normAttr.getY(src);
    newNorm[k * 3 + 2] = normAttr.getZ(src);

    if (newUv && uvAttr) {
      newUv[k * 2] = uvAttr.getX(src);
      newUv[k * 2 + 1] = uvAttr.getY(src);
    }
  }

  geom.setAttribute('position', new THREE.BufferAttribute(newPos, 3));
  geom.setAttribute('normal', new THREE.BufferAttribute(newNorm, 3));
  if (newUv) geom.setAttribute('uv', new THREE.BufferAttribute(newUv, 2));

  geom.clearGroups();
  if (topVerts.length > 0) geom.addGroup(0, topVerts.length, 0);
  if (botVerts.length > 0) geom.addGroup(topVerts.length, botVerts.length, 1);
  if (sideVerts.length > 0) geom.addGroup(topVerts.length + botVerts.length, sideVerts.length, 2);

  return geom;
}

function buildFloorSlab(
  room: Room,
  level: FloorLevel,
  isSelected: boolean,
): THREE.Mesh | null {
  if (room.polygon.length < 3) return null;

  // Shape uses (x, -y) so rotateX(-PI/2) maps (x, y_shape, z_extrude) -> (x, z_extrude, y)
  let outerPts = room.polygon.map((pt) => new THREE.Vector2(pt[0], -pt[1]));
  if (THREE.ShapeUtils.isClockWise(outerPts)) {
    outerPts = outerPts.reverse();
  }

  const shape = new THREE.Shape(outerPts);
  shape.closePath();

  // Punch real FloorVoid holes with strictly opposite winding (clockwise)
  const holePolys = collectRoomVoidHoles(room.polygon, level.voids ?? []);
  for (const hp of holePolys) {
    let holeVecs = hp.map((pt) => new THREE.Vector2(pt[0], -pt[1]));
    if (!THREE.ShapeUtils.isClockWise(holeVecs)) {
      holeVecs = holeVecs.reverse();
    }
    const holePath = new THREE.Path(holeVecs);
    holePath.closePath();
    shape.holes.push(holePath);
  }

  const slabThick = Math.max(0.08, level.slabThicknessM ?? 0.24);
  const rawGeom = new THREE.ExtrudeGeometry(shape, {
    depth: slabThick,
    bevelEnabled: false,
    curveSegments: 1,
  });
  rawGeom.rotateX(-Math.PI / 2);
  const geom = splitSlabMaterialGroups(rawGeom);

  const spec = getMaterialSpec(room.floorMaterial);
  const tex = getFloorTextureSet(room.floorMaterial);

  const topMat = new THREE.MeshStandardMaterial({
    map: tex.colorMap,
    roughnessMap: tex.roughnessMap,
    bumpMap: tex.bumpMap,
    bumpScale: room.floorMaterial === 'carpet' ? 0.008 : 0.005,
    roughness: Math.max(0.2, spec.roughness),
    metalness: 0.03,
    emissive: isSelected ? new THREE.Color('#1e4fa3') : new THREE.Color('#000000'),
    emissiveIntensity: isSelected ? 0.14 : 0,
  });

  const soffitMat = new THREE.MeshStandardMaterial({
    color: '#efeae0',
    roughness: 0.88,
    metalness: 0.02,
  });

  const edgeMat = new THREE.MeshStandardMaterial({
    color: '#d4cfc4',
    roughness: 0.84,
    metalness: 0.03,
  });

  const mesh = new THREE.Mesh(geom, [topMat, soffitMat, edgeMat]);
  mesh.position.y = room.fflOffsetM - slabThick;
  mesh.receiveShadow = true;
  mesh.castShadow = true;
  mesh.userData = { roomId: room.id, levelId: level.id };
  return mesh;
}

/* -------------------------------------------------------------------------- */
/* Procedural Architectural Stairs & Walk Elevation Helper                    */
/* -------------------------------------------------------------------------- */

export interface StairFlightSpec {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  dir: '+x' | '-x' | '+z' | '-z' | 'flat';
  yStart: number;
  yEnd: number;
  riserCount: number;
}

function getStairZones(stair: StairRun): StairFlightSpec[] {
  const w = Math.max(0.7, stair.widthM);
  const L = Math.max(1.0, stair.runLengthM);
  const rise = Math.max(0.3, stair.riseM);
  const n = Math.max(2, Math.round(stair.riserCount));

  if (stair.shape === 'l-turn') {
    const n1 = Math.max(1, Math.floor(n / 2));
    const n2 = Math.max(1, n - n1);
    const hMid = rise * (n1 / n);
    const remRun = Math.max(1.2, L - w);
    const run1 = remRun * (n1 / n);
    const run2 = remRun * (n2 / n);
    const totalX = run1 + w;
    const totalZ = w + run2;
    const x0 = -totalX * 0.5;
    const z0 = -totalZ * 0.5;

    return [
      {
        x0,
        x1: x0 + run1,
        z0,
        z1: z0 + w,
        dir: '+x',
        yStart: 0,
        yEnd: hMid,
        riserCount: n1,
      },
      {
        x0: x0 + run1,
        x1: x0 + run1 + w,
        z0,
        z1: z0 + w,
        dir: 'flat',
        yStart: hMid,
        yEnd: hMid,
        riserCount: 0,
      },
      {
        x0: x0 + run1,
        x1: x0 + run1 + w,
        z0: z0 + w,
        z1: z0 + w + run2,
        dir: '+z',
        yStart: hMid,
        yEnd: rise,
        riserCount: n2,
      },
    ];
  }

  if (stair.shape === 'u-turn') {
    const n1 = Math.max(1, Math.floor(n / 2));
    const n2 = Math.max(1, n - n1);
    const hMid = rise * (n1 / n);
    const gap = 0.14;
    const flightRun = Math.max(0.9, L - w);
    const totalX = flightRun + w;
    const totalZ = 2 * w + gap;
    const x0 = -totalX * 0.5;
    const z0 = -totalZ * 0.5;

    return [
      {
        x0,
        x1: x0 + flightRun,
        z0,
        z1: z0 + w,
        dir: '+x',
        yStart: 0,
        yEnd: hMid,
        riserCount: n1,
      },
      {
        x0: x0 + flightRun,
        x1: x0 + flightRun + w,
        z0,
        z1: z0 + totalZ,
        dir: 'flat',
        yStart: hMid,
        yEnd: hMid,
        riserCount: 0,
      },
      {
        x0,
        x1: x0 + flightRun,
        z0: z0 + w + gap,
        z1: z0 + totalZ,
        dir: '-x',
        yStart: hMid,
        yEnd: rise,
        riserCount: n2,
      },
    ];
  }

  // 'straight'
  return [
    {
      x0: -L * 0.5,
      x1: L * 0.5,
      z0: -w * 0.5,
      z1: w * 0.5,
      dir: '+x',
      yStart: 0,
      yEnd: rise,
      riserCount: n,
    },
  ];
}

/**
 * Returns the local elevation (0..stair.riseM) on a StairRun if level-local (lx, lz)
 * lies inside its footprint, or null otherwise. Shared by controls3d for walking stairs.
 */
export function getStairHeightAtPoint(
  stair: StairRun,
  lx: number,
  lz: number,
): number | null {
  const dx = lx - stair.x;
  const dz = lz - stair.y;
  const rad = THREE.MathUtils.degToRad(stair.rotationDeg);
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  // Inverse of stairGroup.rotation.y = +rad
  const sx = dx * cos - dz * sin;
  const sz = dx * sin + dz * cos;

  const pad = 0.08;
  const zones = getStairZones(stair);
  for (const z of zones) {
    if (
      sx >= z.x0 - pad &&
      sx <= z.x1 + pad &&
      sz >= z.z0 - pad &&
      sz <= z.z1 + pad
    ) {
      if (z.dir === 'flat') return z.yStart;
      let t = 0;
      if (z.dir === '+x') t = (sx - z.x0) / Math.max(0.01, z.x1 - z.x0);
      else if (z.dir === '-x') t = (z.x1 - sx) / Math.max(0.01, z.x1 - z.x0);
      else if (z.dir === '+z') t = (sz - z.z0) / Math.max(0.01, z.z1 - z.z0);
      else if (z.dir === '-z') t = (z.z1 - sz) / Math.max(0.01, z.z1 - z.z0);
      const clamped = Math.max(0, Math.min(1, t));
      return z.yStart + (z.yEnd - z.yStart) * clamped;
    }
  }
  return null;
}

function addRailSegment(
  group: THREE.Group,
  p0: THREE.Vector3,
  p1: THREE.Vector3,
  railMat: THREE.Material,
  railH = 0.92,
): void {
  const postGeom = new THREE.BoxGeometry(0.026, railH, 0.026);
  const startPost = new THREE.Mesh(postGeom, railMat);
  startPost.position.set(p0.x, p0.y + railH * 0.5, p0.z);
  startPost.castShadow = true;
  group.add(startPost);

  const endPost = new THREE.Mesh(postGeom, railMat);
  endPost.position.set(p1.x, p1.y + railH * 0.5, p1.z);
  endPost.castShadow = true;
  group.add(endPost);

  const span = p0.distanceTo(p1);
  if (span > 1.35) {
    const midPost = new THREE.Mesh(postGeom, railMat);
    midPost.position.set(
      (p0.x + p1.x) * 0.5,
      (p0.y + p1.y) * 0.5 + railH * 0.5,
      (p0.z + p1.z) * 0.5,
    );
    midPost.castShadow = true;
    group.add(midPost);
  }

  // Top handrail bar
  const a = new THREE.Vector3(p0.x, p0.y + railH, p0.z);
  const b = new THREE.Vector3(p1.x, p1.y + railH, p1.z);
  const diff = b.clone().sub(a);
  const len = diff.length();
  if (len > 0.02) {
    const barGeom = new THREE.CylinderGeometry(0.017, 0.017, len, 10);
    const bar = new THREE.Mesh(barGeom, railMat);
    bar.position.copy(a).addScaledVector(diff, 0.5);
    bar.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), diff.normalize());
    bar.castShadow = true;
    group.add(bar);
  }
}

/**
 * Builds procedural architectural stair geometry supporting 'straight', 'l-turn', and 'u-turn'
 * shapes with oak treads, dark slate-navy stringer beams, clean landings, and steel guardrails.
 */
export function buildStairMesh(
  stair: StairRun,
  isSelected: boolean,
  levelId?: string,
): THREE.Group {
  const group = new THREE.Group();
  group.name = `stair_${stair.id}`;
  group.position.set(stair.x, 0, stair.y);
  group.rotation.y = THREE.MathUtils.degToRad(stair.rotationDeg);

  const treadMat = new THREE.MeshStandardMaterial({
    color: isSelected ? '#9ab6e0' : '#c29663',
    roughness: 0.55,
    metalness: 0.04,
    emissive: isSelected ? new THREE.Color('#1e4fa3') : new THREE.Color('#000000'),
    emissiveIntensity: isSelected ? 0.22 : 0,
  });

  const stringerMat = new THREE.MeshStandardMaterial({
    color: isSelected ? '#274f94' : '#202b3c',
    roughness: 0.48,
    metalness: 0.3,
  });

  const railMat = new THREE.MeshStandardMaterial({
    color: isSelected ? '#3665b5' : '#2c3544',
    roughness: 0.35,
    metalness: 0.72,
  });

  const zones = getStairZones(stair);
  const treadThick = 0.044;

  for (const zone of zones) {
    const zx = (zone.x0 + zone.x1) * 0.5;
    const zz = (zone.z0 + zone.z1) * 0.5;
    const zw = zone.x1 - zone.x0;
    const zd = zone.z1 - zone.z0;

    if (zone.dir === 'flat') {
      // Landing slab + slate-navy perimeter fascia
      const slabH = 0.055;
      const topMesh = new THREE.Mesh(
        new THREE.BoxGeometry(zw, slabH, zd),
        treadMat,
      );
      topMesh.position.set(zx, zone.yStart - slabH * 0.5, zz);
      topMesh.castShadow = true;
      topMesh.receiveShadow = true;
      group.add(topMesh);

      const frameMesh = new THREE.Mesh(
        new THREE.BoxGeometry(zw + 0.02, 0.14, zd + 0.02),
        stringerMat,
      );
      frameMesh.position.set(zx, zone.yStart - slabH - 0.07, zz);
      frameMesh.castShadow = true;
      frameMesh.receiveShadow = true;
      group.add(frameMesh);
      continue;
    }

    const n = Math.max(1, zone.riserCount);
    const totalRise = zone.yEnd - zone.yStart;
    const rh = totalRise / n;
    const isX = zone.dir === '+x' || zone.dir === '-x';
    const runSpan = isX ? zw : zd;
    const stairW = isX ? zd : zw;
    const td = runSpan / n;

    // Oak treads
    const treadGeom = isX
      ? new THREE.BoxGeometry(td + 0.022, treadThick, Math.max(0.2, stairW - 0.06))
      : new THREE.BoxGeometry(Math.max(0.2, stairW - 0.06), treadThick, td + 0.022);

    for (let i = 0; i < n; i++) {
      const progress = (i + 0.5) / n;
      const ty = zone.yStart + (i + 1) * rh - treadThick * 0.5;
      let tx = zx;
      let tz = zz;
      if (zone.dir === '+x') tx = zone.x0 + progress * runSpan;
      else if (zone.dir === '-x') tx = zone.x1 - progress * runSpan;
      else if (zone.dir === '+z') tz = zone.z0 + progress * runSpan;
      else if (zone.dir === '-z') tz = zone.z1 - progress * runSpan;

      const tread = new THREE.Mesh(treadGeom, treadMat);
      tread.position.set(tx, ty, tz);
      tread.castShadow = true;
      tread.receiveShadow = true;
      group.add(tread);
    }

    // Dual sloped dark slate-navy stringer beams
    const stringerLen = Math.hypot(runSpan, totalRise);
    const slopeAngle = Math.atan2(totalRise, runSpan);
    const stringerDepth = 0.16;
    const stringerThick = 0.048;

    const pStart = new THREE.Vector3(
      zone.dir === '+x' ? zone.x0 : zone.dir === '-x' ? zone.x1 : zx,
      zone.yStart - 0.07,
      zone.dir === '+z' ? zone.z0 : zone.dir === '-z' ? zone.z1 : zz,
    );
    const pEnd = new THREE.Vector3(
      zone.dir === '+x' ? zone.x1 : zone.dir === '-x' ? zone.x0 : zx,
      zone.yEnd - 0.07,
      zone.dir === '+z' ? zone.z1 : zone.dir === '-z' ? zone.z0 : zz,
    );

    const lateralOffset = Math.max(0.18, stairW * 0.5 - 0.055);
    for (const side of [-1, 1]) {
      const ox = isX ? 0 : side * lateralOffset;
      const oz = isX ? side * lateralOffset : 0;

      const beamGeom = new THREE.BoxGeometry(stringerLen, stringerDepth, stringerThick);
      const beam = new THREE.Mesh(beamGeom, stringerMat);
      beam.position.set(
        (pStart.x + pEnd.x) * 0.5 + ox,
        (pStart.y + pEnd.y) * 0.5,
        (pStart.z + pEnd.z) * 0.5 + oz,
      );
      if (zone.dir === '+x') beam.rotation.z = slopeAngle;
      else if (zone.dir === '-x') beam.rotation.z = -slopeAngle;
      else if (zone.dir === '+z') {
        beam.rotation.y = -Math.PI * 0.5;
        beam.rotation.z = slopeAngle;
      } else if (zone.dir === '-z') {
        beam.rotation.y = Math.PI * 0.5;
        beam.rotation.z = slopeAngle;
      }
      beam.castShadow = true;
      beam.receiveShadow = true;
      group.add(beam);

      // Steel guardrail along flight
      const railOffset = Math.max(0.2, stairW * 0.5 - 0.03);
      const rx = isX ? 0 : side * railOffset;
      const rz = isX ? side * railOffset : 0;
      addRailSegment(
        group,
        new THREE.Vector3(pStart.x + rx, zone.yStart, pStart.z + rz),
        new THREE.Vector3(pEnd.x + rx, zone.yEnd, pEnd.z + rz),
        railMat,
      );
    }
  }

  // Outer guardrails on landing for L-turn & U-turn
  if (stair.shape === 'l-turn' && zones[1]) {
    const land = zones[1];
    addRailSegment(
      group,
      new THREE.Vector3(land.x0, land.yStart, land.z0 + 0.03),
      new THREE.Vector3(land.x1 - 0.03, land.yStart, land.z0 + 0.03),
      railMat,
    );
    addRailSegment(
      group,
      new THREE.Vector3(land.x1 - 0.03, land.yStart, land.z0 + 0.03),
      new THREE.Vector3(land.x1 - 0.03, land.yStart, land.z1),
      railMat,
    );
  } else if (stair.shape === 'u-turn' && zones[1]) {
    const land = zones[1];
    addRailSegment(
      group,
      new THREE.Vector3(land.x1 - 0.03, land.yStart, land.z0 + 0.03),
      new THREE.Vector3(land.x1 - 0.03, land.yStart, land.z1 - 0.03),
      railMat,
    );
    addRailSegment(
      group,
      new THREE.Vector3(land.x0, land.yStart, land.z0 + 0.03),
      new THREE.Vector3(land.x1 - 0.03, land.yStart, land.z0 + 0.03),
      railMat,
    );
    addRailSegment(
      group,
      new THREE.Vector3(land.x0, land.yStart, land.z1 - 0.03),
      new THREE.Vector3(land.x1 - 0.03, land.yStart, land.z1 - 0.03),
      railMat,
    );
  }

  // Tag every child mesh for raycasting
  group.userData = { stairId: stair.id, levelId };
  group.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.userData = { stairId: stair.id, levelId };
    }
  });

  return group;
}

/* -------------------------------------------------------------------------- */
/* Walls & Openings                                                           */
/* -------------------------------------------------------------------------- */

function inferInteriorSide(
  wall: WallSegment,
  uMid: number,
  rooms: Room[],
): 1 | -1 {
  const dx = wall.end[0] - wall.start[0];
  const dy = wall.end[1] - wall.start[1];
  const len = Math.hypot(dx, dy);
  if (len < 1e-4) return -1;

  const ux = dx / len;
  const uy = dy / len;
  const mx = wall.start[0] + ux * uMid;
  const my = wall.start[1] + uy * uMid;
  const probe = Math.max(0.35, wall.thicknessM + 0.2);

  const plusIn = rooms.some(
    (r) => r.zone !== 'exterior' && pointInPolygon(mx - uy * probe, my + ux * probe, r.polygon),
  );
  const minusIn = rooms.some(
    (r) => r.zone !== 'exterior' && pointInPolygon(mx + uy * probe, my - ux * probe, r.polygon),
  );

  if (plusIn && !minusIn) return 1;
  if (minusIn && !plusIn) return -1;
  return -1;
}

function getMinAdjacentRoomFfl(wall: WallSegment, rooms: Room[]): number {
  if (rooms.length === 0) return 0;
  const dx = wall.end[0] - wall.start[0];
  const dy = wall.end[1] - wall.start[1];
  const len = Math.hypot(dx, dy);
  if (len < 1e-4) return 0;

  const ux = dx / len;
  const uy = dy / len;
  const probe = wall.thicknessM * 0.5 + 0.18;
  let minFfl = Infinity;

  for (const frac of [0.25, 0.5, 0.75]) {
    const px = wall.start[0] + dx * frac;
    const py = wall.start[1] + dy * frac;
    for (const sign of [-1, 1]) {
      const qx = px - uy * probe * sign;
      const qy = py + ux * probe * sign;
      for (const room of rooms) {
        if (room.polygon.length >= 3 && pointInPolygon(qx, qy, room.polygon)) {
          minFfl = Math.min(minFfl, room.fflOffsetM);
        }
      }
    }
  }

  return Number.isFinite(minFfl) ? minFfl : 0;
}

interface SlicedInterval {
  start: number;
  end: number;
  opening?: Opening;
}

function sliceWallIntervals(len: number, wallOpenings: Opening[]): SlicedInterval[] {
  const sorted = [...wallOpenings]
    .filter((o) => o.widthM > 0.05)
    .sort((a, b) => a.offsetM - b.offsetM);

  const intervals: SlicedInterval[] = [];
  let cursor = 0;

  for (const op of sorted) {
    const opStart = Math.max(cursor, Math.min(len, op.offsetM));
    const opEnd = Math.max(opStart, Math.min(len, op.offsetM + op.widthM));
    if (opEnd - opStart < 0.04) continue;

    if (opStart - cursor > 0.004) {
      intervals.push({ start: cursor, end: opStart });
    }
    intervals.push({ start: opStart, end: opEnd, opening: op });
    cursor = opEnd;
  }

  if (len - cursor > 0.004) {
    intervals.push({ start: cursor, end: len });
  }

  return intervals;
}

function createDoorLeafMesh(
  leafW: number,
  leafH: number,
  leafT: number,
  frameMat: THREE.Material,
  doorMat: THREE.Material,
  handleMat: THREE.Material,
  hingeSide: 'left' | 'right',
  opening: Opening,
  wallId: string,
  levelId: string,
): THREE.Group {
  const leafGroup = new THREE.Group();
  const xOffset = hingeSide === 'left' ? leafW * 0.5 : -leafW * 0.5;
  const tag = { openingId: opening.id, kind: opening.kind, wallId, levelId };

  const panelGeom = new THREE.BoxGeometry(leafW, leafH, leafT);
  const panel = new THREE.Mesh(panelGeom, doorMat);
  panel.position.set(xOffset, leafH * 0.5, 0);
  panel.castShadow = true;
  panel.receiveShadow = true;
  panel.userData = { ...tag };
  leafGroup.add(panel);

  if (leafH > 0.7 && leafW > 0.28) {
    const trimGeom = new THREE.BoxGeometry(leafW * 0.76, leafH * 0.84, leafT + 0.006);
    const trim = new THREE.Mesh(trimGeom, frameMat);
    trim.position.set(xOffset, leafH * 0.5, 0);
    trim.userData = { ...tag };
    leafGroup.add(trim);
  }

  const handleY = Math.min(leafH - 0.12, 1.0);
  if (handleY > 0.25) {
    const handleX = hingeSide === 'left' ? leafW - 0.09 : -(leafW - 0.09);
    const gripGeom = new THREE.BoxGeometry(0.11, 0.022, leafT + 0.07);
    const grip = new THREE.Mesh(gripGeom, handleMat);
    grip.position.set(handleX, handleY, 0);
    grip.castShadow = true;
    grip.userData = { ...tag };
    leafGroup.add(grip);
  }

  return leafGroup;
}

function buildOpeningAssembly(
  opening: Opening,
  wall: WallSegment,
  levelId: string,
  opStart: number,
  opEnd: number,
  sillY: number,
  headY: number,
  yTop: number,
  rooms: Room[],
  isSelected: boolean,
  openingHandles: Map<string, InteractiveOpeningHandle>,
): THREE.Group {
  const group = new THREE.Group();
  const opW = opEnd - opStart;
  const opH = headY - sillY;
  const t = wall.thicknessM;
  const midU = (opStart + opEnd) * 0.5;
  const tag = { openingId: opening.id, kind: opening.kind, wallId: wall.id, levelId };

  const casingColor = isSelected
    ? '#1e4fa3'
    : opening.kind === 'window' || opening.kind === 'sliding-door'
      ? '#2b333d'
      : '#ded9ce';

  const frameMat = new THREE.MeshStandardMaterial({
    color: casingColor,
    roughness: opening.kind === 'window' || opening.kind === 'sliding-door' ? 0.35 : 0.65,
    metalness: opening.kind === 'window' || opening.kind === 'sliding-door' ? 0.45 : 0.05,
    emissive: isSelected ? new THREE.Color('#1e4fa3') : new THREE.Color('#000000'),
    emissiveIntensity: isSelected ? 0.25 : 0,
  });

  if (opH <= 0.03) return group;

  const jambW = 0.036;
  const jambDepth = t + 0.018;

  const jambGeom = new THREE.BoxGeometry(jambW, opH, jambDepth);
  const leftJamb = new THREE.Mesh(jambGeom, frameMat);
  leftJamb.position.set(opStart + jambW * 0.5, sillY + opH * 0.5, 0);
  leftJamb.castShadow = true;
  leftJamb.receiveShadow = true;
  group.add(leftJamb);

  const rightJamb = new THREE.Mesh(jambGeom, frameMat);
  rightJamb.position.set(opEnd - jambW * 0.5, sillY + opH * 0.5, 0);
  rightJamb.castShadow = true;
  rightJamb.receiveShadow = true;
  group.add(rightJamb);

  if (headY < yTop - 0.005 || opening.kind === 'window') {
    const headJambGeom = new THREE.BoxGeometry(opW, jambW, jambDepth);
    const headJamb = new THREE.Mesh(headJambGeom, frameMat);
    headJamb.position.set(midU, headY - jambW * 0.5, 0);
    headJamb.castShadow = true;
    group.add(headJamb);
  }

  if (opening.kind === 'window') {
    const sillGeom = new THREE.BoxGeometry(opW + 0.02, 0.035, jambDepth + 0.03);
    const sillMesh = new THREE.Mesh(sillGeom, frameMat);
    sillMesh.position.set(midU, sillY + 0.0175, 0);
    sillMesh.castShadow = true;
    sillMesh.receiveShadow = true;
    group.add(sillMesh);

    const glassH = Math.max(0.04, opH - 0.06);
    const glassW = Math.max(0.05, opW - jambW * 2);
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: '#cfe3ee',
      roughness: 0.08,
      metalness: 0.05,
      transmission: 0,
      transparent: true,
      opacity: 0.32,
      reflectivity: 0.85,
      clearcoat: 0.9,
      depthWrite: false,
    });
    const glassGeom = new THREE.BoxGeometry(glassW, glassH, 0.016);
    const glass = new THREE.Mesh(glassGeom, glassMat);
    glass.position.set(midU, sillY + opH * 0.5, 0);
    glass.userData = { ...tag };
    group.add(glass);

    if (opW >= 1.1) {
      const mullionCount = opW >= 2.6 ? 2 : 1;
      for (let m = 1; m <= mullionCount; m++) {
        const mu = opStart + (opW * m) / (mullionCount + 1);
        const mullion = new THREE.Mesh(
          new THREE.BoxGeometry(0.03, glassH, 0.045),
          frameMat,
        );
        mullion.position.set(mu, sillY + opH * 0.5, 0);
        mullion.castShadow = true;
        group.add(mullion);
      }
    }

    return group;
  }

  if (opening.kind === 'archway') {
    return group;
  }

  const glassMat = new THREE.MeshPhysicalMaterial({
    color: '#d4e6f0',
    roughness: 0.07,
    metalness: 0.08,
    transparent: true,
    opacity: 0.34,
    clearcoat: 0.85,
    depthWrite: false,
  });

  if (opening.kind === 'sliding-door') {
    const trackGeom = new THREE.BoxGeometry(opW - jambW * 2, 0.024, t * 0.82);
    const bottomTrack = new THREE.Mesh(trackGeom, frameMat);
    bottomTrack.position.set(midU, sillY + 0.012, 0);
    group.add(bottomTrack);

    const innerW = Math.max(0.2, opW - jambW * 2);
    const panelW = innerW * 0.52;
    const panelH = Math.max(0.08, opH - 0.04);

    const fixedGroup = new THREE.Group();
    fixedGroup.position.set(opStart + jambW + panelW * 0.5, sillY + panelH * 0.5 + 0.015, -0.022);
    const fixedGlass = new THREE.Mesh(
      new THREE.BoxGeometry(panelW - 0.05, panelH - 0.06, 0.016),
      glassMat,
    );
    fixedGlass.userData = { ...tag };
    fixedGroup.add(fixedGlass);
    const fixedStileL = new THREE.Mesh(new THREE.BoxGeometry(0.035, panelH, 0.036), frameMat);
    fixedStileL.position.x = -panelW * 0.5 + 0.0175;
    const fixedStileR = new THREE.Mesh(new THREE.BoxGeometry(0.035, panelH, 0.036), frameMat);
    fixedStileR.position.x = panelW * 0.5 - 0.0175;
    fixedGroup.add(fixedStileL, fixedStileR);
    group.add(fixedGroup);

    const slideGroup = new THREE.Group();
    const closedX = opEnd - jambW - panelW * 0.5;
    const openX = opStart + jambW + panelW * 0.5 + 0.04;
    slideGroup.position.set(closedX, sillY + panelH * 0.5 + 0.015, 0.022);

    const slideGlass = new THREE.Mesh(
      new THREE.BoxGeometry(panelW - 0.05, panelH - 0.06, 0.016),
      glassMat,
    );
    slideGlass.userData = { ...tag };
    slideGroup.add(slideGlass);

    const sStileL = new THREE.Mesh(new THREE.BoxGeometry(0.04, panelH, 0.04), frameMat);
    sStileL.position.x = -panelW * 0.5 + 0.02;
    sStileL.userData = { ...tag };
    const sStileR = new THREE.Mesh(new THREE.BoxGeometry(0.04, panelH, 0.04), frameMat);
    sStileR.position.x = panelW * 0.5 - 0.02;
    sStileR.userData = { ...tag };
    const sTop = new THREE.Mesh(new THREE.BoxGeometry(panelW, 0.035, 0.04), frameMat);
    sTop.position.y = panelH * 0.5 - 0.0175;
    const sBot = new THREE.Mesh(new THREE.BoxGeometry(panelW, 0.04, 0.04), frameMat);
    sBot.position.y = -panelH * 0.5 + 0.02;
    slideGroup.add(sStileL, sStileR, sTop, sBot);
    group.add(slideGroup);

    const applyRatio = (ratio: number) => {
      const r = Math.max(0, Math.min(1, ratio));
      slideGroup.position.x = closedX + (openX - closedX) * r;
    };
    applyRatio(opening.openRatio);

    openingHandles.set(opening.id, {
      openingId: opening.id,
      levelId,
      kind: opening.kind,
      targetRatio: opening.openRatio,
      currentRatio: opening.openRatio,
      applyRatio,
    });

    return group;
  }

  // Hinged door ('door')
  const doorMat = new THREE.MeshStandardMaterial({
    color: isSelected ? '#9fb5d9' : '#e6e1d6',
    roughness: 0.55,
    metalness: 0.04,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: isSelected ? '#6d8fc4' : '#d5cfc2',
    roughness: 0.6,
    metalness: 0.04,
  });
  const handleMat = new THREE.MeshStandardMaterial({
    color: '#b89f68',
    roughness: 0.28,
    metalness: 0.82,
  });

  const leafH = Math.max(0.05, opH - 0.025);
  const leafT = 0.042;
  const innerW = Math.max(0.15, opW - jambW * 2);
  const inSign = inferInteriorSide(wall, midU, rooms);
  const isOut = opening.swing === 'left-out' || opening.swing === 'right-out';
  const swingSign = (isOut ? -inSign : inSign) as 1 | -1;
  const hingeV = swingSign * (t * 0.34);

  if (opening.swing === 'double') {
    const halfW = innerW * 0.5 - 0.004;
    const leftPivot = new THREE.Group();
    leftPivot.position.set(opStart + jambW, sillY + 0.005, hingeV);
    leftPivot.add(
      createDoorLeafMesh(
        halfW,
        leafH,
        leafT,
        trimMat,
        doorMat,
        handleMat,
        'left',
        opening,
        wall.id,
        levelId,
      ),
    );
    const rightPivot = new THREE.Group();
    rightPivot.position.set(opEnd - jambW, sillY + 0.005, hingeV);
    rightPivot.add(
      createDoorLeafMesh(
        halfW,
        leafH,
        leafT,
        trimMat,
        doorMat,
        handleMat,
        'right',
        opening,
        wall.id,
        levelId,
      ),
    );
    group.add(leftPivot, rightPivot);

    const applyRatio = (ratio: number) => {
      const a = Math.max(0, Math.min(1, ratio)) * Math.PI * 0.5;
      leftPivot.rotation.y = -swingSign * a;
      rightPivot.rotation.y = swingSign * a;
    };
    applyRatio(opening.openRatio);

    openingHandles.set(opening.id, {
      openingId: opening.id,
      levelId,
      kind: opening.kind,
      targetRatio: opening.openRatio,
      currentRatio: opening.openRatio,
      applyRatio,
    });
  } else {
    const hingeSide: 'left' | 'right' =
      opening.swing === 'right-in' || opening.swing === 'right-out' ? 'right' : 'left';
    const pivot = new THREE.Group();
    const hingeU = hingeSide === 'left' ? opStart + jambW : opEnd - jambW;
    pivot.position.set(hingeU, sillY + 0.005, hingeV);
    pivot.add(
      createDoorLeafMesh(
        innerW,
        leafH,
        leafT,
        trimMat,
        doorMat,
        handleMat,
        hingeSide,
        opening,
        wall.id,
        levelId,
      ),
    );
    group.add(pivot);

    const applyRatio = (ratio: number) => {
      const a = Math.max(0, Math.min(1, ratio)) * Math.PI * 0.52;
      pivot.rotation.y = (hingeSide === 'left' ? -swingSign : swingSign) * a;
    };
    applyRatio(opening.openRatio);

    openingHandles.set(opening.id, {
      openingId: opening.id,
      levelId,
      kind: opening.kind,
      targetRatio: opening.openRatio,
      currentRatio: opening.openRatio,
      applyRatio,
    });
  }

  return group;
}

function buildWallMeshGroup(
  wall: WallSegment,
  level: FloorLevel,
  defaultStoryWallH: number,
  cutawayCap: boolean,
  wallMode: WallRenderMode,
  selection: SelectionTarget | null,
  openingHandles: Map<string, InteractiveOpeningHandle>,
): THREE.Group | null {
  const dx = wall.end[0] - wall.start[0];
  const dy = wall.end[1] - wall.start[1];
  const len = Math.hypot(dx, dy);
  if (len < 0.01) return null;

  const yBottom = wall.baseElevationM ?? getMinAdjacentRoomFfl(wall, level.rooms);
  const fullH = wall.heightM ?? defaultStoryWallH;
  const effectiveH = cutawayCap ? Math.min(fullH, 1.15) : fullH;
  const yTop = yBottom + effectiveH;

  const t = wall.thicknessM;
  const isWallSelected = selection?.kind === 'wall' && selection.id === wall.id;
  const isXray = wallMode === 'xray';

  const wallTex = getWallTextureSet();
  const baseColor = wall.finishColor ?? (wall.exterior ? '#eae5da' : '#f4f1ea');

  const wallMat = new THREE.MeshStandardMaterial({
    color: baseColor,
    map: wallTex.colorMap,
    bumpMap: wallTex.bumpMap,
    bumpScale: 0.0025,
    roughness: 0.85,
    metalness: 0.02,
    transparent: isXray,
    opacity: isXray ? 0.24 : 1,
    depthWrite: !isXray,
    emissive: isWallSelected ? new THREE.Color('#1e4fa3') : new THREE.Color('#000000'),
    emissiveIntensity: isWallSelected ? 0.16 : 0,
  });

  const capMat = new THREE.MeshStandardMaterial({
    color: isWallSelected ? '#1e4fa3' : wall.structural ? '#202b3c' : '#3a4659',
    roughness: 0.72,
    metalness: 0.06,
  });

  const wallGroup = new THREE.Group();
  wallGroup.position.set(wall.start[0], 0, wall.start[1]);
  wallGroup.rotation.y = -Math.atan2(dy, dx);
  wallGroup.userData = { wallId: wall.id, levelId: level.id };

  const wallOpenings = level.openings.filter((o) => o.wallId === wall.id);
  const intervals = sliceWallIntervals(len, wallOpenings);

  const addWallBox = (
    uStart: number,
    uEnd: number,
    segBottom: number,
    segTop: number,
    capped: boolean,
  ) => {
    const bw = uEnd - uStart;
    const bh = segTop - segBottom;
    if (bw < 0.004 || bh < 0.004) return;
    const geom = new THREE.BoxGeometry(bw, bh, t);
    const mesh = new THREE.Mesh(geom, wallMat);
    mesh.position.set((uStart + uEnd) * 0.5, (segBottom + segTop) * 0.5, 0);
    mesh.castShadow = !isXray;
    mesh.receiveShadow = true;
    mesh.userData = { wallId: wall.id, levelId: level.id };
    wallGroup.add(mesh);

    if (capped && cutawayCap) {
      const capGeom = new THREE.BoxGeometry(bw + 0.002, 0.012, t + 0.002);
      const cap = new THREE.Mesh(capGeom, capMat);
      cap.position.set((uStart + uEnd) * 0.5, segTop + 0.005, 0);
      cap.receiveShadow = true;
      wallGroup.add(cap);
    }
  };

  for (const iv of intervals) {
    if (!iv.opening) {
      addWallBox(iv.start, iv.end, yBottom, yTop, true);
    } else {
      const op = iv.opening;
      const sillY = yBottom + Math.min(op.sillHeightM, effectiveH);
      const headY = yBottom + Math.min(op.sillHeightM + op.heightM, effectiveH);

      if (sillY - yBottom > 0.01) {
        addWallBox(iv.start, iv.end, yBottom, sillY, sillY >= yTop - 0.01);
      }
      if (yTop - headY > 0.01) {
        addWallBox(iv.start, iv.end, headY, yTop, true);
      }

      const isOpSelected = selection?.kind === 'opening' && selection.id === op.id;
      const opGroup = buildOpeningAssembly(
        op,
        wall,
        level.id,
        iv.start,
        iv.end,
        sillY,
        headY,
        yTop,
        level.rooms,
        isOpSelected,
        openingHandles,
      );
      wallGroup.add(opGroup);
    }
  }

  return wallGroup;
}

/**
 * Builds the entire stacked multi-level architectural shell (room slabs with void cutouts,
 * plinth base, flat fallback site plane, split-level walls, interactive doors/windows,
 * and procedural stairs).
 */
export function buildArchitecture(
  plan: PlinthPlan,
  wallMode: WallRenderMode,
  selection: SelectionTarget | null,
  openingHandlesArg?: Map<string, InteractiveOpeningHandle>,
  activeLevelId?: string,
  levelSlice: LevelSliceMode3D = 'all',
): BuiltArchitecture {
  const group = new THREE.Group();
  group.name = 'plinth-architecture';
  const bounds = computePlanBounds(plan);
  const openingHandles =
    openingHandlesArg ?? new Map<string, InteractiveOpeningHandle>();
  openingHandles.clear();

  const resolvedActiveId = activeLevelId ?? plan.activeLevelId ?? getActiveLevel(plan).id;
  const visibleLevels = getVisibleLevels(plan, resolvedActiveId, levelSlice);
  const topmostVisibleId =
    visibleLevels.length > 0 ? visibleLevels[visibleLevels.length - 1]!.id : resolvedActiveId;

  for (const level of visibleLevels) {
    const levelGroup = new THREE.Group();
    levelGroup.name = `plinth-level-${level.id}`;
    levelGroup.position.y = level.elevationM;

    // 1. Room floor slabs (with real FloorVoid cutouts & underside soffits)
    const floorsGroup = new THREE.Group();
    floorsGroup.name = 'plinth-floors';
    for (const room of level.rooms) {
      const isSel = selection?.kind === 'room' && selection.id === room.id;
      const slab = buildFloorSlab(room, level, isSel);
      if (slab) floorsGroup.add(slab);
    }
    levelGroup.add(floorsGroup);

    // 2. Walls & openings (split-level wall bases, cutaway only on topmost visible or active level)
    const slabThick = level.slabThicknessM ?? 0.24;
    const defaultStoryWallH = Math.max(
      0.4,
      (level.storyHeightM || plan.meta.ceilingHeightM + slabThick) - slabThick,
    );
    const cutawayCap =
      wallMode === 'cutaway' &&
      (level.id === topmostVisibleId || level.id === resolvedActiveId);

    const wallsGroup = new THREE.Group();
    wallsGroup.name = 'plinth-walls';
    for (const wall of level.walls) {
      const wg = buildWallMeshGroup(
        wall,
        level,
        defaultStoryWallH,
        cutawayCap,
        wallMode,
        selection,
        openingHandles,
      );
      if (wg) wallsGroup.add(wg);
    }
    levelGroup.add(wallsGroup);

    // 3. Stairs
    if (level.stairs && level.stairs.length > 0) {
      const stairsGroup = new THREE.Group();
      stairsGroup.name = 'plinth-stairs';
      for (const stair of level.stairs) {
        const isSel = selection?.kind === 'stair' && selection.id === stair.id;
        stairsGroup.add(buildStairMesh(stair, isSel, level.id));
      }
      levelGroup.add(stairsGroup);
    }

    group.add(levelGroup);
  }

  // Base plinth slab & flat default site plane under the lowest visible level
  const lowestVisible = visibleLevels[0] ?? getActiveLevel(plan);
  const lowestSlabThick = lowestVisible.slabThicknessM ?? 0.24;
  const lowestMinFfl =
    lowestVisible.rooms.length > 0
      ? Math.min(...lowestVisible.rooms.map((r) => r.fflOffsetM))
      : 0;

  const plinthPad = 0.42;
  const plinthW = bounds.spanX + plinthPad * 2;
  const plinthD = bounds.spanZ + plinthPad * 2;
  const plinthH = 0.18;
  const plinthTop = lowestVisible.elevationM + lowestMinFfl - lowestSlabThick - 0.004;
  const plinthGeom = new THREE.BoxGeometry(plinthW, plinthH, plinthD);
  const plinthMat = new THREE.MeshStandardMaterial({
    color: '#d4cfc4',
    roughness: 0.85,
    metalness: 0.02,
  });
  const plinthMesh = new THREE.Mesh(plinthGeom, plinthMat);
  plinthMesh.position.set(bounds.centerX, plinthTop - plinthH * 0.5, bounds.centerZ);
  plinthMesh.receiveShadow = true;
  plinthMesh.castShadow = true;
  group.add(plinthMesh);

  const siteGeom = new THREE.PlaneGeometry(180, 180);
  siteGeom.rotateX(-Math.PI / 2);
  const siteMaterial = new THREE.MeshStandardMaterial({
    color: '#e9e6de',
    roughness: 0.95,
    metalness: 0,
  });
  const siteMesh = new THREE.Mesh(siteGeom, siteMaterial);
  siteMesh.position.set(bounds.centerX, plinthTop - plinthH - 0.004, bounds.centerZ);
  siteMesh.receiveShadow = true;
  group.add(siteMesh);

  return {
    group,
    bounds,
    openingHandles,
    siteMesh,
    siteMaterial,
    plinthMesh,
  };
}
