import * as THREE from 'three';
import { sampleTerrainHeight } from '../engine/terrain';
import {
  getPlanLevels,
  type BuildingPlacement,
  type FloorLevel,
  type PlinthPlan,
  type Point2D,
  type SiteTopography,
} from '../schema/plan';

/** Transforms a 2D plan-local coordinate (x, y) into site/world (x, y) using BuildingPlacement. */
export function planToSite(
  x: number,
  y: number,
  placement?: BuildingPlacement,
): Point2D {
  if (!placement) return [x, y];
  const rad = THREE.MathUtils.degToRad(placement.rotationDeg);
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return [
    placement.offsetX + x * cos - y * sin,
    placement.offsetY + x * sin + y * cos,
  ];
}

/** Transforms a site/world coordinate (wx, wy) back into building-local plan (x, y). */
export function siteToPlan(
  wx: number,
  wy: number,
  placement?: BuildingPlacement,
): Point2D {
  if (!placement) return [wx, wy];
  const dx = wx - placement.offsetX;
  const dy = wy - placement.offsetY;
  const rad = THREE.MathUtils.degToRad(placement.rotationDeg);
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return [dx * cos + dy * sin, -dx * sin + dy * cos];
}

function hashNumbers(values: ArrayLike<number | null | undefined>): number {
  let h = 2166136261;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    const q = v === null || v === undefined || !Number.isFinite(v) ? 0x7fffffff : Math.round(v * 1000);
    h ^= q & 0xff;
    h = Math.imul(h, 16777619);
    h ^= (q >>> 8) & 0xff;
    h = Math.imul(h, 16777619);
    h ^= (q >>> 16) & 0xff;
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function hashPoints(pts: Point2D[]): number {
  let h = 2166136261;
  for (const p of pts) {
    const qx = Math.round(p[0] * 1000);
    const qy = Math.round(p[1] * 1000);
    h ^= qx & 0xffff;
    h = Math.imul(h, 16777619);
    h ^= qy & 0xffff;
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export interface BuildingExcavation {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  excavateY: number;
  placement: BuildingPlacement;
}

/**
 * Computes the local building footprint rectangle and lowest structural underside
 * elevation for excavating the 3D terrain mesh cleanly beneath rooms and walls.
 */
export function computeBuildingExcavation(
  plan: PlinthPlan,
  site: SiteTopography,
): BuildingExcavation | null {
  const levels = getPlanLevels(plan);
  const lowestLevel = levels[0];
  if (!lowestLevel) return null;

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  const track = (p: Point2D) => {
    if (p[0] < minX) minX = p[0];
    if (p[0] > maxX) maxX = p[0];
    if (p[1] < minY) minY = p[1];
    if (p[1] > maxY) maxY = p[1];
  };

  for (const r of lowestLevel.rooms) {
    for (const p of r.polygon) track(p);
  }
  for (const w of lowestLevel.walls) {
    track(w.start);
    track(w.end);
  }
  if (!Number.isFinite(minX)) return null;

  const lowestFfl =
    lowestLevel.rooms.length > 0
      ? Math.min(0, ...lowestLevel.rooms.map((r) => r.fflOffsetM))
      : 0;
  const slabThick = lowestLevel.slabThicknessM ?? 0.24;
  const excavateY =
    site.placement.padElevationM + lowestLevel.elevationM + lowestFfl - slabThick - 0.08;

  return {
    minX,
    maxX,
    minY,
    maxY,
    excavateY,
    placement: site.placement,
  };
}

/**
 * Evaluates terrain elevation after carving a flat pad + smooth 2.2m cut batter
 * slope around the building footprint so dirt never intersects rooms or walls.
 */
export function sampleExcavatedTerrainHeight(
  naturalY: number,
  wx: number,
  wy: number,
  excavation: BuildingExcavation | null,
): { y: number; cutFactor: number; distOutsidePad: number } {
  if (!excavation) {
    return { y: naturalY, cutFactor: 0, distOutsidePad: Infinity };
  }
  const [lx, ly] = siteToPlan(wx, wy, excavation.placement);
  const padClearance = 0.25;
  const padMinX = excavation.minX - padClearance;
  const padMaxX = excavation.maxX + padClearance;
  const padMinY = excavation.minY - padClearance;
  const padMaxY = excavation.maxY + padClearance;

  const dx = Math.max(padMinX - lx, 0, lx - padMaxX);
  const dy = Math.max(padMinY - ly, 0, ly - padMaxY);
  const d = Math.hypot(dx, dy);

  if (d <= 0) {
    const isCut = naturalY > excavation.excavateY;
    return {
      y: Math.min(naturalY, excavation.excavateY),
      cutFactor: isCut ? 1 : 0,
      distOutsidePad: 0,
    };
  }

  const batterWidth = 2.2;
  if (d < batterWidth && naturalY > excavation.excavateY) {
    const t = d / batterWidth;
    const s = t * t * (3 - 2 * t);
    const y = excavation.excavateY + (naturalY - excavation.excavateY) * s;
    return { y, cutFactor: 1 - s, distOutsidePad: d };
  }

  return { y: naturalY, cutFactor: 0, distOutsidePad: d };
}

/**
 * Computes a terrain rebuild signature including building pad excavation bounds
 * and placement so moving or re-grading the pad smoothly re-excavates the mesh.
 */
export function computeTerrainSignature(
  plan: PlinthPlan,
  site: SiteTopography | undefined,
  isDusk: boolean,
  showTerrain: boolean,
): string {
  if (!site || !showTerrain) return `off:${isDusk ? 1 : 0}`;
  const g = site.grid;
  const gridHash = hashNumbers(g.heights);
  const parcelHash = hashPoints(site.parcelPolygon);
  const buildHash = hashPoints(site.buildablePolygon);
  const contourSig = site.contours
    .map((c) => `${c.id}:${c.isIndex ? 1 : 0}:${c.elevationM.toFixed(2)}:${hashPoints(c.points)}`)
    .join(',');
  const roadHash = (site.roadPolylines ?? []).map((r) => hashPoints(r)).join(',');
  const exc = computeBuildingExcavation(plan, site);
  const excSig = exc
    ? `${exc.minX.toFixed(2)},${exc.minY.toFixed(2)},${exc.maxX.toFixed(2)},${exc.maxY.toFixed(2)},${exc.excavateY.toFixed(2)}@${exc.placement.offsetX.toFixed(2)},${exc.placement.offsetY.toFixed(2)},${exc.placement.rotationDeg.toFixed(1)}`
    : 'none';
  return [
    site.id,
    isDusk ? 'dusk' : 'day',
    `${g.cols}x${g.rows}:${g.minX.toFixed(2)},${g.minY.toFixed(2)},${g.maxX.toFixed(2)},${g.maxY.toFixed(2)}`,
    gridHash,
    parcelHash,
    buildHash,
    contourSig,
    roadHash,
    excSig,
  ].join('|');
}

function sampleSiteY(
  site: SiteTopography,
  x: number,
  y: number,
  fallbackY: number,
  excavation: BuildingExcavation | null = null,
): number {
  const h = sampleTerrainHeight(site, x, y);
  const naturalY = h !== null && Number.isFinite(h) ? h : fallbackY;
  return sampleExcavatedTerrainHeight(naturalY, x, y, excavation).y;
}

function subdividePolyline3D(
  pts: Point2D[],
  site: SiteTopography,
  yOffset: number,
  fallbackY: number,
  closed: boolean,
  maxStepM = 1.25,
  excavation: BuildingExcavation | null = null,
): THREE.Vector3[] {
  if (pts.length === 0) return [];
  const out: THREE.Vector3[] = [];
  const count = closed ? pts.length : pts.length - 1;

  for (let i = 0; i < count; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    const dist = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const steps = Math.max(1, Math.ceil(dist / maxStepM));
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      const x = a[0] + (b[0] - a[0]) * t;
      const y = a[1] + (b[1] - a[1]) * t;
      out.push(
        new THREE.Vector3(
          x,
          sampleSiteY(site, x, y, fallbackY, excavation) + yOffset,
          y,
        ),
      );
    }
  }

  const last = closed ? pts[0]! : pts[pts.length - 1]!;
  out.push(
    new THREE.Vector3(
      last[0],
      sampleSiteY(site, last[0], last[1], fallbackY, excavation) + yOffset,
      last[1],
    ),
  );
  return out;
}

function buildGroundRibbon(
  points: THREE.Vector3[],
  halfWidth: number,
  color: string,
  opacity: number,
  closed: boolean,
): THREE.Mesh | null {
  if (points.length < 2) return null;
  const positions: number[] = [];
  const indices: number[] = [];
  const n = points.length;

  for (let i = 0; i < n; i++) {
    const cur = points[i]!;
    const prev = i > 0 ? points[i - 1]! : closed ? points[n - 2]! : cur;
    const next = i < n - 1 ? points[i + 1]! : closed ? points[1]! : cur;
    let tx = next.x - prev.x;
    let tz = next.z - prev.z;
    const tLen = Math.hypot(tx, tz);
    if (tLen < 1e-6) {
      tx = 1;
      tz = 0;
    } else {
      tx /= tLen;
      tz /= tLen;
    }
    const nx = -tz;
    const nz = tx;

    positions.push(
      cur.x - nx * halfWidth,
      cur.y,
      cur.z - nz * halfWidth,
      cur.x + nx * halfWidth,
      cur.y,
      cur.z + nz * halfWidth,
    );
  }

  for (let i = 0; i < n - 1; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, c, b, b, c, d);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setIndex(indices);
  geom.computeVertexNormals();

  const mat = new THREE.MeshBasicMaterial({
    color,
    transparent: opacity < 1,
    opacity,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  const mesh = new THREE.Mesh(geom, mat);
  mesh.renderOrder = 2;
  return mesh;
}

/**
 * Builds the 3D sculpted terrain mesh, draped contour lines, parcel ribbon,
 * dashed buildable setback envelope, and muted road polylines.
 */
export function buildTerrain3D(
  plan: PlinthPlan,
  site: SiteTopography,
  isDusk: boolean,
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'plinth-terrain';

  const { grid, stats } = site;
  const cols = Math.max(2, grid.cols);
  const rows = Math.max(2, grid.rows);
  const dx = (grid.maxX - grid.minX) / (cols - 1);
  const dy = (grid.maxY - grid.minY) / (rows - 1);

  const vertCount = cols * rows;
  const positions = new Float32Array(vertCount * 3);
  const colors = new Float32Array(vertCount * 3);
  const valid = new Uint8Array(vertCount);

  const lowColor = new THREE.Color(isDusk ? '#293439' : '#c9cfbe');
  const midColor = new THREE.Color(isDusk ? '#343f44' : '#d5cbb8');
  const highColor = new THREE.Color(isDusk ? '#444846' : '#bfa98f');
  const cutColor = new THREE.Color(isDusk ? '#3a3d3f' : '#b9ae9c');
  const tmpColor = new THREE.Color();

  const excavation = computeBuildingExcavation(plan, site);
  const minElev = stats.minElevM;
  const elevSpan = Math.max(0.05, stats.maxElevM - minElev);

  for (let r = 0; r < rows; r++) {
    const wy = grid.minY + r * dy;
    for (let c = 0; c < cols; c++) {
      const idx = r * cols + c;
      const wx = grid.minX + c * dx;
      const h = grid.heights[idx];
      const isOk = h !== null && h !== undefined && Number.isFinite(h);
      const naturalY = isOk ? h : minElev;
      const graded = isOk
        ? sampleExcavatedTerrainHeight(naturalY, wx, wy, excavation)
        : { y: minElev, cutFactor: 0, distOutsidePad: Infinity };

      positions[idx * 3] = wx;
      positions[idx * 3 + 1] = graded.y;
      positions[idx * 3 + 2] = wy;
      valid[idx] = isOk ? 1 : 0;

      const t = Math.max(0, Math.min(1, (naturalY - minElev) / elevSpan));
      if (t <= 0.5) {
        tmpColor.copy(lowColor).lerp(midColor, t * 2);
      } else {
        tmpColor.copy(midColor).lerp(highColor, (t - 0.5) * 2);
      }
      if (graded.cutFactor > 0.05) {
        tmpColor.lerp(cutColor, graded.cutFactor * 0.72);
      }
      colors[idx * 3] = tmpColor.r;
      colors[idx * 3 + 1] = tmpColor.g;
      colors[idx * 3 + 2] = tmpColor.b;
    }
  }

  const indices: number[] = [];
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const i00 = r * cols + c;
      const i10 = r * cols + (c + 1);
      const i01 = (r + 1) * cols + c;
      const i11 = (r + 1) * cols + (c + 1);

      const v00 = valid[i00] === 1;
      const v10 = valid[i10] === 1;
      const v01 = valid[i01] === 1;
      const v11 = valid[i11] === 1;

      if (v00 && v10 && v01 && v11) {
        // +Y up winding
        indices.push(i00, i01, i10, i10, i01, i11);
      } else if (v00 && v01 && v10) {
        indices.push(i00, i01, i10);
      } else if (v10 && v01 && v11) {
        indices.push(i10, i01, i11);
      } else if (v00 && v11 && v10) {
        indices.push(i00, i11, i10);
      } else if (v00 && v01 && v11) {
        indices.push(i00, i01, i11);
      }
    }
  }

  const terrainGeom = new THREE.BufferGeometry();
  terrainGeom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  terrainGeom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  terrainGeom.setIndex(indices);
  terrainGeom.computeVertexNormals();

  const terrainMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.94,
    metalness: 0.01,
    side: THREE.DoubleSide,
  });

  const terrainMesh = new THREE.Mesh(terrainGeom, terrainMat);
  terrainMesh.name = 'terrain-surface';
  terrainMesh.receiveShadow = true;
  terrainMesh.castShadow = true;
  group.add(terrainMesh);

  // Draped contour lines (clipped cleanly outside the excavated building footprint)
  const indexPositions: number[] = [];
  const minorPositions: number[] = [];
  for (const contour of site.contours) {
    if (contour.points.length < 2) continue;
    const draped = subdividePolyline3D(
      contour.points,
      site,
      0.04,
      contour.elevationM,
      false,
      1.6,
      excavation,
    );
    const target = contour.isIndex ? indexPositions : minorPositions;
    for (let i = 0; i < draped.length - 1; i++) {
      const a = draped[i]!;
      const b = draped[i + 1]!;
      if (excavation) {
        const mx = (a.x + b.x) * 0.5;
        const mz = (a.z + b.z) * 0.5;
        const check = sampleExcavatedTerrainHeight(0, mx, mz, excavation);
        if (check.distOutsidePad <= 0.15) continue;
      }
      target.push(a.x, a.y, a.z, b.x, b.y, b.z);
    }
  }

  if (minorPositions.length > 0) {
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(minorPositions, 3));
    const mat = new THREE.LineBasicMaterial({
      color: isDusk ? '#656c6f' : '#9e9079',
      transparent: true,
      opacity: isDusk ? 0.36 : 0.45,
    });
    const lines = new THREE.LineSegments(geom, mat);
    lines.name = 'terrain-contours-minor';
    group.add(lines);
  }

  if (indexPositions.length > 0) {
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(indexPositions, 3));
    const mat = new THREE.LineBasicMaterial({
      color: isDusk ? '#8d806a' : '#7a6b55',
      transparent: true,
      opacity: isDusk ? 0.68 : 0.82,
    });
    const lines = new THREE.LineSegments(geom, mat);
    lines.name = 'terrain-contours-index';
    group.add(lines);
  }

  // Parcel polygon outline ribbon (#21614c mineral sage)
  if (site.parcelPolygon.length >= 3) {
    const parcelPts = subdividePolyline3D(
      site.parcelPolygon,
      site,
      0.055,
      minElev,
      true,
      1.2,
    );
    const parcelRibbon = buildGroundRibbon(
      parcelPts,
      0.075,
      isDusk ? '#3c8a70' : '#21614c',
      0.9,
      true,
    );
    if (parcelRibbon) {
      parcelRibbon.name = 'terrain-parcel-ribbon';
      group.add(parcelRibbon);
    }
  }

  // Dashed buildable setback envelope (#1e4fa3 drafting ultramarine)
  if (site.buildablePolygon.length >= 3) {
    const buildPts = subdividePolyline3D(
      site.buildablePolygon,
      site,
      0.068,
      minElev,
      true,
      1.2,
    );
    const geom = new THREE.BufferGeometry().setFromPoints(buildPts);
    const mat = new THREE.LineDashedMaterial({
      color: isDusk ? '#5f8fe0' : '#1e4fa3',
      dashSize: 0.55,
      gapSize: 0.35,
      transparent: true,
      opacity: 0.9,
    });
    const line = new THREE.Line(geom, mat);
    line.computeLineDistances();
    line.name = 'terrain-buildable-setback';
    group.add(line);
  }

  // Muted road polylines (#6f6c66)
  if (site.roadPolylines && site.roadPolylines.length > 0) {
    const roadSegs: number[] = [];
    for (const poly of site.roadPolylines) {
      if (poly.length < 2) continue;
      const pts = subdividePolyline3D(poly, site, 0.045, minElev, false, 1.5);
      const ribbon = buildGroundRibbon(
        pts,
        0.09,
        isDusk ? '#565a5e' : '#6f6c66',
        0.72,
        false,
      );
      if (ribbon) group.add(ribbon);
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i]!;
        const b = pts[i + 1]!;
        roadSegs.push(a.x, a.y + 0.01, a.z, b.x, b.y + 0.01, b.z);
      }
    }
    if (roadSegs.length > 0) {
      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.Float32BufferAttribute(roadSegs, 3));
      const mat = new THREE.LineBasicMaterial({
        color: isDusk ? '#65696e' : '#6f6c66',
        transparent: true,
        opacity: 0.78,
      });
      group.add(new THREE.LineSegments(geom, mat));
    }
  }

  return group;
}

function sampleMinTerrainUnderLowestLevel(
  lowestLevel: FloorLevel,
  site: SiteTopography,
): number {
  const sampleLocalPts: Point2D[] = [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  const track = (p: Point2D) => {
    sampleLocalPts.push(p);
    minX = Math.min(minX, p[0]);
    maxX = Math.max(maxX, p[0]);
    minY = Math.min(minY, p[1]);
    maxY = Math.max(maxY, p[1]);
  };

  for (const r of lowestLevel.rooms) {
    for (const p of r.polygon) track(p);
  }
  for (const w of lowestLevel.walls) {
    track(w.start);
    track(w.end);
  }

  if (Number.isFinite(minX)) {
    const steps = 4;
    for (let ix = 0; ix <= steps; ix++) {
      for (let iy = 0; iy <= steps; iy++) {
        sampleLocalPts.push([
          minX + ((maxX - minX) * ix) / steps,
          minY + ((maxY - minY) * iy) / steps,
        ]);
      }
    }
  }

  let minTerrain = Infinity;
  for (const lp of sampleLocalPts) {
    const [wx, wy] = planToSite(lp[0], lp[1], site.placement);
    const h = sampleTerrainHeight(site, wx, wy);
    if (h !== null && Number.isFinite(h)) {
      minTerrain = Math.min(minTerrain, h);
    }
  }

  return Number.isFinite(minTerrain) ? minTerrain : site.stats.minElevM;
}

/**
 * Builds a subtle concrete stem-wall / plinth skirt descending from the lowest level's
 * exterior footprint down to `minTerrainUnderPad - 1.2m` in world/site space so
 * hillside and walk-out buildings sit solidly anchored into the slope.
 */
export function buildFoundationSkirt(
  plan: PlinthPlan,
  site: SiteTopography,
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'plinth-foundation-skirt';

  const levels = getPlanLevels(plan);
  const lowestLevel = levels[0];
  if (!lowestLevel) return group;
  if (lowestLevel.rooms.length === 0 && lowestLevel.walls.length === 0) {
    return group;
  }

  const minTerrainUnderPad = sampleMinTerrainUnderLowestLevel(lowestLevel, site);
  const excavation = computeBuildingExcavation(plan, site);
  const worldBotY =
    Math.min(minTerrainUnderPad, excavation ? excavation.excavateY : minTerrainUnderPad) - 1.0;
  const padElev = site.placement.padElevationM;
  const slabThick = lowestLevel.slabThicknessM ?? 0.24;

  const concreteMat = new THREE.MeshStandardMaterial({
    color: '#b6b0a4',
    roughness: 0.9,
    metalness: 0.03,
  });

  const trimMat = new THREE.MeshStandardMaterial({
    color: '#9e988c',
    roughness: 0.86,
    metalness: 0.04,
  });

  // 1. Extrude solid concrete plinth volumes beneath each lowest-level room
  for (const room of lowestLevel.rooms) {
    if (room.polygon.length < 3) continue;
    const roomTopY = padElev + lowestLevel.elevationM + room.fflOffsetM - slabThick * 0.95;
    const height = roomTopY - worldBotY;
    if (height <= 0.05) continue;

    const worldPoly = room.polygon.map((p) => planToSite(p[0], p[1], site.placement));
    const shape = new THREE.Shape();
    worldPoly.forEach((pt, idx) => {
      if (idx === 0) shape.moveTo(pt[0], -pt[1]);
      else shape.lineTo(pt[0], -pt[1]);
    });
    shape.closePath();

    const geom = new THREE.ExtrudeGeometry(shape, {
      depth: height,
      bevelEnabled: false,
      curveSegments: 1,
    });
    geom.rotateX(-Math.PI / 2);

    const mesh = new THREE.Mesh(geom, concreteMat);
    mesh.position.y = worldBotY;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  // 2. Stem walls under lowest-level exterior walls (or all walls if none marked exterior)
  const exteriorWalls = lowestLevel.walls.filter((w) => w.exterior);
  const stemWalls = exteriorWalls.length > 0 ? exteriorWalls : lowestLevel.walls;
  const minRoomFfl =
    lowestLevel.rooms.length > 0
      ? Math.min(...lowestLevel.rooms.map((r) => r.fflOffsetM))
      : 0;

  for (const wall of stemWalls) {
    const [ax, az] = planToSite(wall.start[0], wall.start[1], site.placement);
    const [bx, bz] = planToSite(wall.end[0], wall.end[1], site.placement);
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz);
    if (len < 0.02) continue;

    const wallBaseY =
      padElev + lowestLevel.elevationM + (wall.baseElevationM ?? minRoomFfl);
    const height = wallBaseY - worldBotY;
    if (height <= 0.05) continue;

    const thickness = wall.thicknessM + 0.02;
    const geom = new THREE.BoxGeometry(len + thickness * 0.5, height, thickness);
    const mesh = new THREE.Mesh(geom, trimMat);
    mesh.position.set((ax + bx) * 0.5, worldBotY + height * 0.5, (az + bz) * 0.5);
    mesh.rotation.y = -Math.atan2(dz, dx);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  return group;
}
