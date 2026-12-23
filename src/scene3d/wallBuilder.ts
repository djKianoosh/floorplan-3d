import * as THREE from 'three';
import { getMaterialSpec } from '../catalog/materials';
import type {
  Opening,
  PlinthPlan,
  Point2D,
  Room,
  SelectionTarget,
  WallRenderMode,
  WallSegment,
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
}

export interface InteractiveOpeningHandle {
  openingId: string;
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
}

/** Recursively disposes geometries and materials in an Object3D subtree (leaves shared textures intact). */
export function disposeObject3D(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();

  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments || obj instanceof THREE.Line) {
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

/** Returns the finished floor elevation (meters) at 2D plan coordinate (x, y). */
export function getFflAtPoint(plan: PlinthPlan, x: number, y: number): number {
  for (const room of plan.rooms) {
    if (room.polygon.length >= 3 && pointInPolygon(x, y, room.polygon)) {
      return room.fflOffsetM;
    }
  }
  return 0;
}

/** Computes bounding box, center, and minimum FFL across walls and rooms. */
export function computePlanBounds(plan: PlinthPlan): PlanBounds {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let minFfl = 0;

  for (const w of plan.walls) {
    const pad = w.thicknessM * 0.5;
    minX = Math.min(minX, w.start[0] - pad, w.end[0] - pad);
    maxX = Math.max(maxX, w.start[0] + pad, w.end[0] + pad);
    minZ = Math.min(minZ, w.start[1] - pad, w.end[1] - pad);
    maxZ = Math.max(maxZ, w.start[1] + pad, w.end[1] + pad);
  }

  for (const r of plan.rooms) {
    minFfl = Math.min(minFfl, r.fflOffsetM);
    for (const p of r.polygon) {
      minX = Math.min(minX, p[0]);
      maxX = Math.max(maxX, p[0]);
      minZ = Math.min(minZ, p[1]);
      maxZ = Math.max(maxZ, p[1]);
    }
  }

  for (const f of plan.furniture) {
    const half = Math.max(f.widthM, f.depthM) * 0.5;
    minX = Math.min(minX, f.x - half);
    maxX = Math.max(maxX, f.x + half);
    minZ = Math.min(minZ, f.y - half);
    maxZ = Math.max(maxZ, f.y + half);
  }

  if (!Number.isFinite(minX)) {
    minX = -4;
    maxX = 4;
    minZ = -4;
    maxZ = 4;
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
  };
}

/** Architectural structure signature excluding opening.openRatio so door animation doesn't rebuild walls. */
export function computeArchitectureSignature(
  plan: PlinthPlan,
  wallMode: WallRenderMode,
  selection: SelectionTarget | null,
): string {
  const selKey =
    selection && (selection.kind === 'wall' || selection.kind === 'opening' || selection.kind === 'room')
      ? `${selection.kind}:${selection.id}`
      : '';
  const wallsSig = plan.walls
    .map(
      (w) =>
        `${w.id}:${w.start[0].toFixed(3)},${w.start[1].toFixed(3)}-${w.end[0].toFixed(3)},${w.end[1].toFixed(3)}:${w.thicknessM}:${w.heightM ?? ''}:${w.structural ? 1 : 0}:${w.exterior ? 1 : 0}:${w.finishColor ?? ''}`,
    )
    .join('|');
  const opsSig = plan.openings
    .map(
      (o) =>
        `${o.id}:${o.wallId}:${o.kind}:${o.offsetM.toFixed(3)}:${o.widthM.toFixed(3)}:${o.heightM.toFixed(3)}:${o.sillHeightM.toFixed(3)}:${o.swing}`,
    )
    .join('|');
  const roomsSig = plan.rooms
    .map(
      (r) =>
        `${r.id}:${r.floorMaterial}:${r.fflOffsetM.toFixed(3)}:${r.polygon.map((p) => `${p[0].toFixed(3)},${p[1].toFixed(3)}`).join(';')}`,
    )
    .join('|');
  return `${plan.meta.ceilingHeightM.toFixed(3)}|${wallMode}|${selKey}|${wallsSig}|${opsSig}|${roomsSig}`;
}

function buildFloorSlab(room: Room, isSelected: boolean): THREE.Mesh | null {
  if (room.polygon.length < 3) return null;

  const shape = new THREE.Shape();
  room.polygon.forEach((pt, idx) => {
    // Shape uses (x, -y) so rotateX(-PI/2) maps (x, y_shape, z_extrude) -> (x, z_extrude, -y_shape) = (x, z_extrude, y)
    if (idx === 0) shape.moveTo(pt[0], -pt[1]);
    else shape.lineTo(pt[0], -pt[1]);
  });
  shape.closePath();

  const slabThick = 0.04;
  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: slabThick,
    bevelEnabled: false,
    curveSegments: 1,
  });
  geom.rotateX(-Math.PI / 2);

  const spec = getMaterialSpec(room.floorMaterial);
  const tex = getFloorTextureSet(room.floorMaterial);

  const mat = new THREE.MeshStandardMaterial({
    map: tex.colorMap,
    roughnessMap: tex.roughnessMap,
    bumpMap: tex.bumpMap,
    bumpScale: room.floorMaterial === 'carpet' ? 0.008 : 0.005,
    roughness: Math.max(0.2, spec.roughness),
    metalness: 0.03,
    emissive: isSelected ? new THREE.Color('#1e4fa3') : new THREE.Color('#000000'),
    emissiveIntensity: isSelected ? 0.14 : 0,
  });

  const mesh = new THREE.Mesh(geom, mat);
  mesh.position.y = room.fflOffsetM - slabThick;
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.userData = { roomId: room.id };
  return mesh;
}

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
  // Local +v normal is (-uy, ux); local -v normal is (uy, -ux)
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
): THREE.Group {
  const leafGroup = new THREE.Group();
  const xOffset = hingeSide === 'left' ? leafW * 0.5 : -leafW * 0.5;

  const panelGeom = new THREE.BoxGeometry(leafW, leafH, leafT);
  const panel = new THREE.Mesh(panelGeom, doorMat);
  panel.position.set(xOffset, leafH * 0.5, 0);
  panel.castShadow = true;
  panel.receiveShadow = true;
  panel.userData = { openingId: opening.id, kind: opening.kind, wallId };
  leafGroup.add(panel);

  // Subtle architectural stile/trim border when door is tall enough
  if (leafH > 0.7 && leafW > 0.28) {
    const trimGeom = new THREE.BoxGeometry(leafW * 0.76, leafH * 0.84, leafT + 0.006);
    const trim = new THREE.Mesh(trimGeom, frameMat);
    trim.position.set(xOffset, leafH * 0.5, 0);
    trim.userData = { openingId: opening.id, kind: opening.kind, wallId };
    leafGroup.add(trim);
  }

  // Lever handle on both sides at ~1.0m height (clamped for cutaway)
  const handleY = Math.min(leafH - 0.12, 1.0);
  if (handleY > 0.25) {
    const handleX = hingeSide === 'left' ? leafW - 0.09 : -(leafW - 0.09);
    const gripGeom = new THREE.BoxGeometry(0.11, 0.022, leafT + 0.07);
    const grip = new THREE.Mesh(gripGeom, handleMat);
    grip.position.set(handleX, handleY, 0);
    grip.castShadow = true;
    grip.userData = { openingId: opening.id, kind: opening.kind, wallId };
    leafGroup.add(grip);
  }

  return leafGroup;
}

function buildOpeningAssembly(
  opening: Opening,
  wall: WallSegment,
  opStart: number,
  opEnd: number,
  sillY: number,
  headY: number,
  wallH: number,
  rooms: Room[],
  isSelected: boolean,
  openingHandles: Map<string, InteractiveOpeningHandle>,
): THREE.Group {
  const group = new THREE.Group();
  const opW = opEnd - opStart;
  const opH = headY - sillY;
  const t = wall.thicknessM;
  const midU = (opStart + opEnd) * 0.5;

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

  // Left & Right Jambs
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

  // Head jamb (only when opening top is below cutaway/ceiling or window)
  if (headY < wallH - 0.005 || opening.kind === 'window') {
    const headJambGeom = new THREE.BoxGeometry(opW, jambW, jambDepth);
    const headJamb = new THREE.Mesh(headJambGeom, frameMat);
    headJamb.position.set(midU, headY - jambW * 0.5, 0);
    headJamb.castShadow = true;
    group.add(headJamb);
  }

  // Sill ledge for windows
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
    glass.userData = { openingId: opening.id, kind: opening.kind, wallId: wall.id };
    group.add(glass);

    // Center mullion on wider windows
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

    // Fixed panel
    const fixedGroup = new THREE.Group();
    fixedGroup.position.set(opStart + jambW + panelW * 0.5, sillY + panelH * 0.5 + 0.015, -0.022);
    const fixedGlass = new THREE.Mesh(
      new THREE.BoxGeometry(panelW - 0.05, panelH - 0.06, 0.016),
      glassMat,
    );
    fixedGlass.userData = { openingId: opening.id, kind: opening.kind, wallId: wall.id };
    fixedGroup.add(fixedGlass);
    const fixedStileL = new THREE.Mesh(new THREE.BoxGeometry(0.035, panelH, 0.036), frameMat);
    fixedStileL.position.x = -panelW * 0.5 + 0.0175;
    const fixedStileR = new THREE.Mesh(new THREE.BoxGeometry(0.035, panelH, 0.036), frameMat);
    fixedStileR.position.x = panelW * 0.5 - 0.0175;
    fixedGroup.add(fixedStileL, fixedStileR);
    group.add(fixedGroup);

    // Sliding active panel
    const slideGroup = new THREE.Group();
    const closedX = opEnd - jambW - panelW * 0.5;
    const openX = opStart + jambW + panelW * 0.5 + 0.04;
    slideGroup.position.set(closedX, sillY + panelH * 0.5 + 0.015, 0.022);

    const slideGlass = new THREE.Mesh(
      new THREE.BoxGeometry(panelW - 0.05, panelH - 0.06, 0.016),
      glassMat,
    );
    slideGlass.userData = { openingId: opening.id, kind: opening.kind, wallId: wall.id };
    slideGroup.add(slideGlass);

    const sStileL = new THREE.Mesh(new THREE.BoxGeometry(0.04, panelH, 0.04), frameMat);
    sStileL.position.x = -panelW * 0.5 + 0.02;
    sStileL.userData = { openingId: opening.id, kind: opening.kind, wallId: wall.id };
    const sStileR = new THREE.Mesh(new THREE.BoxGeometry(0.04, panelH, 0.04), frameMat);
    sStileR.position.x = panelW * 0.5 - 0.02;
    sStileR.userData = { openingId: opening.id, kind: opening.kind, wallId: wall.id };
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
      createDoorLeafMesh(halfW, leafH, leafT, trimMat, doorMat, handleMat, 'left', opening, wall.id),
    );
    const rightPivot = new THREE.Group();
    rightPivot.position.set(opEnd - jambW, sillY + 0.005, hingeV);
    rightPivot.add(
      createDoorLeafMesh(halfW, leafH, leafT, trimMat, doorMat, handleMat, 'right', opening, wall.id),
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
      createDoorLeafMesh(innerW, leafH, leafT, trimMat, doorMat, handleMat, hingeSide, opening, wall.id),
    );
    group.add(pivot);

    const applyRatio = (ratio: number) => {
      const a = Math.max(0, Math.min(1, ratio)) * Math.PI * 0.52;
      pivot.rotation.y = (hingeSide === 'left' ? -swingSign : swingSign) * a;
    };
    applyRatio(opening.openRatio);

    openingHandles.set(opening.id, {
      openingId: opening.id,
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
  openings: Opening[],
  rooms: Room[],
  ceilingHeightM: number,
  wallMode: WallRenderMode,
  selection: SelectionTarget | null,
  openingHandles: Map<string, InteractiveOpeningHandle>,
): THREE.Group | null {
  const dx = wall.end[0] - wall.start[0];
  const dy = wall.end[1] - wall.start[1];
  const len = Math.hypot(dx, dy);
  if (len < 0.01) return null;

  const fullH = wall.heightM ?? ceilingHeightM;
  const wallH = wallMode === 'cutaway' ? Math.min(fullH, 1.15) : fullH;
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

  const wallOpenings = openings.filter((o) => o.wallId === wall.id);
  const intervals = sliceWallIntervals(len, wallOpenings);

  const addWallBox = (uStart: number, uEnd: number, yBottom: number, yTop: number, capped: boolean) => {
    const bw = uEnd - uStart;
    const bh = yTop - yBottom;
    if (bw < 0.004 || bh < 0.004) return;
    const geom = new THREE.BoxGeometry(bw, bh, t);
    const mesh = new THREE.Mesh(geom, wallMat);
    mesh.position.set((uStart + uEnd) * 0.5, (yBottom + yTop) * 0.5, 0);
    mesh.castShadow = !isXray;
    mesh.receiveShadow = true;
    mesh.userData = { wallId: wall.id };
    wallGroup.add(mesh);

    if (capped && wallMode === 'cutaway') {
      const capGeom = new THREE.BoxGeometry(bw + 0.002, 0.012, t + 0.002);
      const cap = new THREE.Mesh(capGeom, capMat);
      cap.position.set((uStart + uEnd) * 0.5, yTop + 0.005, 0);
      cap.receiveShadow = true;
      wallGroup.add(cap);
    }
  };

  for (const iv of intervals) {
    if (!iv.opening) {
      addWallBox(iv.start, iv.end, 0, wallH, true);
    } else {
      const op = iv.opening;
      const sillY = Math.min(op.sillHeightM, wallH);
      const headY = Math.min(op.sillHeightM + op.heightM, wallH);

      if (sillY > 0.01) {
        addWallBox(iv.start, iv.end, 0, sillY, sillY >= wallH - 0.01);
      }
      if (wallH - headY > 0.01) {
        addWallBox(iv.start, iv.end, headY, wallH, true);
      }

      const isOpSelected = selection?.kind === 'opening' && selection.id === op.id;
      const opGroup = buildOpeningAssembly(
        op,
        wall,
        iv.start,
        iv.end,
        sillY,
        headY,
        wallH,
        rooms,
        isOpSelected,
        openingHandles,
      );
      wallGroup.add(opGroup);
    }
  }

  return wallGroup;
}

/**
 * Builds the entire static architectural shell (room slabs, plinth base, site plane,
 * sliced walls, and interactive door/window assemblies).
 */
export function buildArchitecture(
  plan: PlinthPlan,
  wallMode: WallRenderMode,
  selection: SelectionTarget | null,
): BuiltArchitecture {
  const group = new THREE.Group();
  group.name = 'plinth-architecture';
  const bounds = computePlanBounds(plan);
  const openingHandles = new Map<string, InteractiveOpeningHandle>();

  // 1. Room floor slabs
  const floorsGroup = new THREE.Group();
  floorsGroup.name = 'plinth-floors';
  for (const room of plan.rooms) {
    const isSel = selection?.kind === 'room' && selection.id === room.id;
    const slab = buildFloorSlab(room, isSel);
    if (slab) floorsGroup.add(slab);
  }
  group.add(floorsGroup);

  // 2. Architectural base plinth slab under footprint
  const plinthPad = 0.42;
  const plinthW = bounds.spanX + plinthPad * 2;
  const plinthD = bounds.spanZ + plinthPad * 2;
  const plinthH = 0.18;
  const plinthTop = bounds.minFfl - 0.044;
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

  // 3. Subtle architectural site plane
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

  // 4. Walls & openings
  const wallsGroup = new THREE.Group();
  wallsGroup.name = 'plinth-walls';
  for (const wall of plan.walls) {
    const wg = buildWallMeshGroup(
      wall,
      plan.openings,
      plan.rooms,
      plan.meta.ceilingHeightM,
      wallMode,
      selection,
      openingHandles,
    );
    if (wg) wallsGroup.add(wg);
  }
  group.add(wallsGroup);

  return {
    group,
    bounds,
    openingHandles,
    siteMesh,
    siteMaterial,
  };
}
