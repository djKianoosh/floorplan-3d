import * as THREE from 'three';
import { getFurnitureSpec } from '../catalog/furniture';
import {
  getActiveLevel,
  type FurnitureCatalogId,
  type FurnitureItem,
  type LevelSliceMode3D,
  type PlinthPlan,
  type SelectionTarget,
} from '../schema/plan';
import {
  disposeObject3D,
  getLevelFflAtPoint,
  getVisibleLevels,
} from './wallBuilder';

interface CachedFurnitureEntry {
  sig: string;
  group: THREE.Group;
  selectionRing: THREE.LineLoop;
  lampLight?: THREE.PointLight;
  lampShadeMat?: THREE.MeshStandardMaterial;
}

interface BuildContext {
  w: number;
  d: number;
  h: number;
  color: string;
  primaryMat: THREE.MeshStandardMaterial;
  accentWoodMat: THREE.MeshStandardMaterial;
  darkMetalMat: THREE.MeshStandardMaterial;
  steelMat: THREE.MeshStandardMaterial;
  brassMat: THREE.MeshStandardMaterial;
  ceramicMat: THREE.MeshStandardMaterial;
  stoneMat: THREE.MeshStandardMaterial;
  fabricLightMat: THREE.MeshStandardMaterial;
  glassMat: THREE.MeshPhysicalMaterial;
  lampLight?: THREE.PointLight;
  lampShadeMat?: THREE.MeshStandardMaterial;
}

type BuilderFn = (group: THREE.Group, ctx: BuildContext) => void;

function boxMesh(
  w: number,
  h: number,
  d: number,
  mat: THREE.Material,
  x: number,
  y: number,
  z: number,
  castShadow = true,
): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(Math.max(0.005, w), Math.max(0.005, h), Math.max(0.005, d)),
    mat,
  );
  mesh.position.set(x, y, z);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  return mesh;
}

function cylMesh(
  rTop: number,
  rBot: number,
  h: number,
  mat: THREE.Material,
  x: number,
  y: number,
  z: number,
  segs = 20,
  castShadow = true,
): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.CylinderGeometry(
      Math.max(0.004, rTop),
      Math.max(0.004, rBot),
      Math.max(0.005, h),
      segs,
    ),
    mat,
  );
  mesh.position.set(x, y, z);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  return mesh;
}

function addFourLegs(
  group: THREE.Group,
  w: number,
  d: number,
  legH: number,
  radius: number,
  inset: number,
  mat: THREE.Material,
): void {
  const lx = Math.max(0.04, w * 0.5 - inset);
  const lz = Math.max(0.04, d * 0.5 - inset);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      group.add(cylMesh(radius, radius * 0.72, legH, mat, sx * lx, legH * 0.5, sz * lz, 10));
    }
  }
}

function buildSofa(group: THREE.Group, ctx: BuildContext, seatCount: number): void {
  const { w, d, h, primaryMat, darkMetalMat, fabricLightMat } = ctx;
  const legH = Math.min(0.14, h * 0.17);
  const armW = Math.min(0.15, w * 0.1);
  const backT = Math.min(0.18, d * 0.22);
  const baseH = h * 0.2;
  const seatH = h * 0.18;
  const seatTop = legH + baseH + seatH;

  addFourLegs(group, w, d, legH, 0.022, 0.08, darkMetalMat);
  // Base deck
  group.add(boxMesh(w, baseH, d, primaryMat, 0, legH + baseH * 0.5, 0));
  // Backrest shell
  group.add(boxMesh(w, h - legH - baseH, backT, primaryMat, 0, legH + baseH + (h - legH - baseH) * 0.5, -d * 0.5 + backT * 0.5));
  // Armrests
  const armH = Math.max(0.18, h * 0.44);
  group.add(boxMesh(armW, armH, d - 0.02, primaryMat, -w * 0.5 + armW * 0.5, legH + baseH + armH * 0.5, 0.01));
  group.add(boxMesh(armW, armH, d - 0.02, primaryMat, w * 0.5 - armW * 0.5, legH + baseH + armH * 0.5, 0.01));

  // Seat & back cushions
  const innerW = Math.max(0.25, w - armW * 2 - 0.02);
  const cushW = innerW / seatCount - 0.015;
  const seatD = Math.max(0.25, d - backT - 0.03);
  for (let i = 0; i < seatCount; i++) {
    const cx = -innerW * 0.5 + ((i + 0.5) * innerW) / seatCount;
    group.add(boxMesh(cushW, seatH, seatD, primaryMat, cx, legH + baseH + seatH * 0.5, backT * 0.5 + 0.01));
    const backCushH = Math.max(0.16, h - seatTop - 0.04);
    group.add(boxMesh(cushW, backCushH, 0.14, primaryMat, cx, seatTop + backCushH * 0.45, -d * 0.5 + backT + 0.07));
  }

  // Throw pillows
  if (seatCount >= 2) {
    const pMat = fabricLightMat;
    const p1 = boxMesh(0.24, 0.24, 0.09, pMat, -innerW * 0.42, seatTop + 0.12, -d * 0.5 + backT + 0.18);
    p1.rotation.y = 0.35;
    p1.rotation.x = -0.15;
    const p2 = boxMesh(0.24, 0.24, 0.09, pMat, innerW * 0.42, seatTop + 0.12, -d * 0.5 + backT + 0.18);
    p2.rotation.y = -0.35;
    p2.rotation.x = -0.15;
    group.add(p1, p2);
  }
}

function buildBed(group: THREE.Group, ctx: BuildContext, pillows: number): void {
  const { w, d, h, primaryMat, accentWoodMat, fabricLightMat, darkMetalMat } = ctx;
  const legH = 0.12;
  const frameH = 0.18;
  const mattH = 0.24;
  const headH = Math.max(0.55, h);
  const headT = 0.09;

  addFourLegs(group, w, d, legH, 0.025, 0.08, darkMetalMat);
  // Bed frame
  group.add(boxMesh(w, frameH, d - headT, accentWoodMat, 0, legH + frameH * 0.5, headT * 0.5));
  // Headboard at back (-Z)
  group.add(boxMesh(w + 0.04, headH - 0.04, headT, primaryMat, 0, (headH - 0.04) * 0.5 + 0.04, -d * 0.5 + headT * 0.5));

  // Mattress
  const mattY = legH + frameH + mattH * 0.5;
  const mattD = d - headT - 0.04;
  const mattW = w - 0.05;
  group.add(boxMesh(mattW, mattH, mattD, fabricLightMat, 0, mattY, headT * 0.5));

  // Duvet covering lower 68% of bed
  const duvetD = mattD * 0.68;
  const duvetZ = headT * 0.5 + (mattD - duvetD) * 0.5 + 0.005;
  group.add(boxMesh(mattW + 0.02, 0.055, duvetD, primaryMat, 0, legH + frameH + mattH + 0.015, duvetZ));

  // Pillows
  const pW = (mattW - 0.14) / pillows - 0.04;
  const pY = legH + frameH + mattH + 0.05;
  const pZ = -d * 0.5 + headT + 0.22;
  for (let i = 0; i < pillows; i++) {
    const px = pillows === 1 ? 0 : -mattW * 0.24 + i * (mattW * 0.48);
    group.add(boxMesh(pW, 0.1, 0.34, fabricLightMat, px, pY, pZ));
    if (pillows > 1) {
      group.add(boxMesh(pW * 0.88, 0.09, 0.22, primaryMat, px, pY + 0.04, pZ - 0.12));
    }
  }
}

function buildTable(group: THREE.Group, ctx: BuildContext, chairHint = 0): void {
  const { w, d, h, primaryMat, darkMetalMat } = ctx;
  const topT = Math.min(0.045, h * 0.08);
  const apronH = Math.min(0.06, h * 0.1);
  const legH = h - topT;
  const inset = Math.min(0.09, Math.min(w, d) * 0.12);

  group.add(boxMesh(w, topT, d, primaryMat, 0, h - topT * 0.5, 0));
  group.add(boxMesh(w - inset * 2, apronH, d - inset * 2, primaryMat, 0, h - topT - apronH * 0.5, 0));
  addFourLegs(group, w, d, legH, 0.024, inset, chairHint > 0 ? primaryMat : darkMetalMat);
}

function buildCabinetBox(
  group: THREE.Group,
  ctx: BuildContext,
  doors: number,
  drawers: number,
  countertop: boolean,
): void {
  const { w, d, h, primaryMat, stoneMat, brassMat, darkMetalMat } = ctx;
  const toeH = 0.09;
  const topT = countertop ? 0.036 : 0.022;
  const bodyH = Math.max(0.15, h - toeH - topT);

  // Recessed toe kick
  group.add(boxMesh(w - 0.03, toeH, d - 0.06, darkMetalMat, 0, toeH * 0.5, -0.02));
  // Carcass
  group.add(boxMesh(w, bodyH, d - 0.02, primaryMat, 0, toeH + bodyH * 0.5, -0.01));
  // Top slab
  group.add(boxMesh(w + 0.015, topT, d + 0.015, countertop ? stoneMat : primaryMat, 0, h - topT * 0.5, 0.005));

  // Front panels & pulls (+Z face)
  const frontZ = d * 0.5 - 0.005;
  if (drawers > 0) {
    const drH = (bodyH - 0.03) / drawers;
    for (let i = 0; i < drawers; i++) {
      const dy = toeH + 0.015 + (i + 0.5) * drH;
      group.add(boxMesh(w - 0.04, drH - 0.012, 0.016, primaryMat, 0, dy, frontZ));
      group.add(boxMesh(Math.min(0.14, w * 0.28), 0.012, 0.018, brassMat, 0, dy, frontZ + 0.014));
    }
  } else if (doors > 0) {
    const dw = (w - 0.03) / doors;
    for (let i = 0; i < doors; i++) {
      const dx = -w * 0.5 + 0.015 + (i + 0.5) * dw;
      group.add(boxMesh(dw - 0.01, bodyH - 0.03, 0.016, primaryMat, dx, toeH + bodyH * 0.5, frontZ));
      const handleX = doors === 1 ? dx + dw * 0.35 : i === 0 ? dx + dw * 0.35 : dx - dw * 0.35;
      group.add(boxMesh(0.012, Math.min(0.16, bodyH * 0.25), 0.018, brassMat, handleX, toeH + bodyH * 0.55, frontZ + 0.014));
    }
  }
}

function buildPlanter(group: THREE.Group, ctx: BuildContext, tall: boolean): void {
  const { w, d, h, primaryMat, darkMetalMat } = ctx;
  const radius = Math.min(w, d) * 0.42;
  const potH = tall ? h * 0.34 : h * 0.42;
  const potMat = new THREE.MeshStandardMaterial({
    color: tall ? '#b86b4b' : '#d6cfc2',
    roughness: 0.72,
    metalness: 0.04,
  });
  // Pot + rim + soil
  group.add(cylMesh(radius, radius * 0.76, potH, potMat, 0, potH * 0.5, 0, 18));
  group.add(cylMesh(radius * 1.06, radius * 1.06, 0.035, potMat, 0, potH - 0.018, 0, 18));
  group.add(cylMesh(radius * 0.92, radius * 0.92, 0.02, darkMetalMat, 0, potH - 0.01, 0, 16));

  // Stem & layered botanical foliage clusters
  const foliageMat = new THREE.MeshStandardMaterial({
    color: ctx.color,
    roughness: 0.82,
    metalness: 0.02,
  });
  const foliageLight = new THREE.MeshStandardMaterial({
    color: new THREE.Color(ctx.color).offsetHSL(0.02, 0.05, 0.08),
    roughness: 0.8,
    metalness: 0.02,
  });

  if (tall) {
    const stemH = h * 0.55;
    group.add(cylMesh(0.018, 0.026, stemH, ctx.accentWoodMat, 0, potH + stemH * 0.45, 0, 8));
    const clusters: Array<[number, number, number, number, boolean]> = [
      [0, h * 0.78, 0, radius * 0.85, false],
      [-radius * 0.45, h * 0.65, radius * 0.25, radius * 0.62, true],
      [radius * 0.45, h * 0.68, -radius * 0.2, radius * 0.58, false],
      [0.04, h * 0.9, -0.04, radius * 0.55, true],
    ];
    for (const [cx, cy, cz, cr, alt] of clusters) {
      const leaf = new THREE.Mesh(new THREE.IcosahedronGeometry(cr, 1), alt ? foliageLight : foliageMat);
      leaf.position.set(cx, cy, cz);
      leaf.castShadow = true;
      leaf.receiveShadow = true;
      group.add(leaf);
    }
  } else {
    const clusters: Array<[number, number, number, number, boolean]> = [
      [0, potH + radius * 0.55, 0, radius * 0.78, false],
      [-radius * 0.4, potH + radius * 0.42, 0.06, radius * 0.5, true],
      [radius * 0.4, potH + radius * 0.45, -0.06, radius * 0.48, true],
    ];
    for (const [cx, cy, cz, cr, alt] of clusters) {
      const leaf = new THREE.Mesh(new THREE.DodecahedronGeometry(cr, 0), alt ? foliageLight : foliageMat);
      leaf.position.set(cx, cy, cz);
      leaf.castShadow = true;
      group.add(leaf);
    }
  }
  void primaryMat;
}

const BUILDERS: Record<FurnitureCatalogId, BuilderFn> = {
  'sofa-3seat': (g, ctx) => buildSofa(g, ctx, 3),

  'sofa-sectional': (g, ctx) => {
    const { w, d, h, primaryMat, fabricLightMat, darkMetalMat } = ctx;
    const mainD = Math.min(0.92, d * 0.56);
    const legH = 0.12;
    const baseH = h * 0.22;
    const seatH = h * 0.18;
    const backT = 0.18;

    addFourLegs(g, w, mainD, legH, 0.022, 0.08, darkMetalMat);
    // Main back run shifted to -Z
    const mainZ = -d * 0.5 + mainD * 0.5;
    g.add(boxMesh(w, baseH, mainD, primaryMat, 0, legH + baseH * 0.5, mainZ));
    g.add(boxMesh(w, h - legH - baseH, backT, primaryMat, 0, legH + baseH + (h - legH - baseH) * 0.5, -d * 0.5 + backT * 0.5));
    // Chaise wing on left (-X) extending to +d/2
    const chaiseW = Math.min(0.95, w * 0.36);
    const chaiseX = -w * 0.5 + chaiseW * 0.5;
    g.add(boxMesh(chaiseW, baseH, d, primaryMat, chaiseX, legH + baseH * 0.5, 0));
    g.add(boxMesh(chaiseW - 0.04, seatH, d - backT - 0.03, primaryMat, chaiseX, legH + baseH + seatH * 0.5, backT * 0.5));
    // Remaining seat cushions
    const remW = w - chaiseW;
    g.add(boxMesh(remW * 0.48, seatH, mainD - backT - 0.03, primaryMat, -w * 0.5 + chaiseW + remW * 0.25, legH + baseH + seatH * 0.5, mainZ + backT * 0.5));
    g.add(boxMesh(remW * 0.48, seatH, mainD - backT - 0.03, primaryMat, -w * 0.5 + chaiseW + remW * 0.75, legH + baseH + seatH * 0.5, mainZ + backT * 0.5));
    // Armrests
    const armW = 0.14;
    const armH = h * 0.45;
    g.add(boxMesh(armW, armH, d * 0.75, primaryMat, -w * 0.5 + armW * 0.5, legH + baseH + armH * 0.5, -d * 0.12));
    g.add(boxMesh(armW, armH, mainD, primaryMat, w * 0.5 - armW * 0.5, legH + baseH + armH * 0.5, mainZ));
    // Accent cushion
    g.add(boxMesh(0.28, 0.26, 0.1, fabricLightMat, -w * 0.5 + 0.3, legH + baseH + seatH + 0.12, -d * 0.5 + backT + 0.14));
  },

  armchair: (g, ctx) => buildSofa(g, ctx, 1),
  'coffee-table': (g, ctx) => {
    buildTable(g, ctx);
    // Subtle lower shelf
    g.add(boxMesh(ctx.w * 0.78, 0.018, ctx.d * 0.74, ctx.primaryMat, 0, ctx.h * 0.32, 0));
  },
  'side-table': (g, ctx) => {
    const r = Math.min(ctx.w, ctx.d) * 0.5;
    g.add(cylMesh(r, r, 0.032, ctx.primaryMat, 0, ctx.h - 0.016, 0, 24));
    g.add(cylMesh(0.03, 0.04, ctx.h - 0.032, ctx.darkMetalMat, 0, (ctx.h - 0.032) * 0.5, 0, 14));
    g.add(cylMesh(r * 0.55, r * 0.62, 0.024, ctx.darkMetalMat, 0, 0.012, 0, 20));
  },
  'media-console': (g, ctx) => {
    buildCabinetBox(g, ctx, 3, 0, false);
    // Slim flatscreen display silhouette perched neatly at back
    const tvW = ctx.w * 0.72;
    const tvH = Math.min(0.68, ctx.w * 0.42);
    g.add(boxMesh(0.26, 0.015, 0.18, ctx.darkMetalMat, 0, ctx.h + 0.008, -0.02));
    g.add(boxMesh(0.05, 0.12, 0.03, ctx.darkMetalMat, 0, ctx.h + 0.06, -0.04));
    g.add(boxMesh(tvW, tvH, 0.028, ctx.darkMetalMat, 0, ctx.h + 0.1 + tvH * 0.5, -0.04));
  },
  bookshelf: (g, ctx) => {
    const { w, d, h, primaryMat, darkMetalMat, fabricLightMat } = ctx;
    const sideT = 0.028;
    const shelfCount = 5;
    g.add(boxMesh(sideT, h, d, primaryMat, -w * 0.5 + sideT * 0.5, h * 0.5, 0));
    g.add(boxMesh(sideT, h, d, primaryMat, w * 0.5 - sideT * 0.5, h * 0.5, 0));
    g.add(boxMesh(w - sideT * 2, h, 0.018, primaryMat, 0, h * 0.5, -d * 0.5 + 0.009));

    const bookColors = ['#2d4a6e', '#8c4b3c', '#586e5c', '#a88754', '#49525e'];
    for (let i = 0; i < shelfCount; i++) {
      const sy = 0.06 + (i * (h - 0.09)) / (shelfCount - 1);
      g.add(boxMesh(w - sideT * 2, 0.026, d - 0.02, primaryMat, 0, sy, 0.005));
      if (i > 0 && i < shelfCount - 1) {
        const bMat = new THREE.MeshStandardMaterial({
          color: bookColors[i % bookColors.length],
          roughness: 0.75,
        });
        g.add(boxMesh(w * 0.28, 0.2, d * 0.65, bMat, -w * 0.2 + (i % 2) * w * 0.26, sy + 0.11, 0.01));
        g.add(boxMesh(w * 0.16, 0.17, d * 0.62, i % 2 === 0 ? fabricLightMat : darkMetalMat, w * 0.18, sy + 0.095, 0.01));
      }
    }
  },
  'rug-rect': (g, ctx) => {
    const rugH = Math.max(0.012, ctx.h);
    g.add(boxMesh(ctx.w, rugH, ctx.d, ctx.primaryMat, 0, rugH * 0.5, 0, false));
    g.add(boxMesh(ctx.w * 0.9, rugH + 0.002, ctx.d * 0.88, ctx.fabricLightMat, 0, rugH * 0.5 + 0.001, 0, false));
  },

  'bed-king': (g, ctx) => buildBed(g, ctx, 2),
  'bed-queen': (g, ctx) => buildBed(g, ctx, 2),
  'bed-twin': (g, ctx) => buildBed(g, ctx, 1),
  nightstand: (g, ctx) => buildCabinetBox(g, ctx, 0, 2, false),
  dresser: (g, ctx) => {
    // 2x3 drawer chest
    const { w, d, h, primaryMat, brassMat, darkMetalMat } = ctx;
    const toeH = 0.08;
    const bodyH = h - toeH - 0.025;
    g.add(boxMesh(w - 0.04, toeH, d - 0.05, darkMetalMat, 0, toeH * 0.5, -0.01));
    g.add(boxMesh(w, bodyH, d - 0.02, primaryMat, 0, toeH + bodyH * 0.5, -0.01));
    g.add(boxMesh(w + 0.02, 0.025, d + 0.02, primaryMat, 0, h - 0.0125, 0));
    const drW = (w - 0.05) / 2;
    const drH = (bodyH - 0.04) / 3;
    for (let c = 0; c < 2; c++) {
      for (let r = 0; r < 3; r++) {
        const dx = -w * 0.5 + 0.025 + (c + 0.5) * drW;
        const dy = toeH + 0.02 + (r + 0.5) * drH;
        g.add(boxMesh(drW - 0.012, drH - 0.012, 0.016, primaryMat, dx, dy, d * 0.5 - 0.005));
        g.add(boxMesh(0.11, 0.012, 0.016, brassMat, dx, dy, d * 0.5 + 0.01));
      }
    }
  },
  wardrobe: (g, ctx) => buildCabinetBox(g, ctx, 2, 0, false),
  'vanity-table': (g, ctx) => {
    buildTable(g, ctx);
    // Upright framed mirror at back
    const mirW = ctx.w * 0.62;
    const mirH = Math.min(0.65, ctx.h * 0.85);
    g.add(boxMesh(mirW, mirH, 0.03, ctx.primaryMat, 0, ctx.h + mirH * 0.5, -ctx.d * 0.5 + 0.03));
    const mirrorSurface = new THREE.MeshStandardMaterial({
      color: '#dfe8ef',
      roughness: 0.08,
      metalness: 0.88,
    });
    g.add(boxMesh(mirW - 0.06, mirH - 0.06, 0.012, mirrorSurface, 0, ctx.h + mirH * 0.5, -ctx.d * 0.5 + 0.046));
  },

  'counter-base': (g, ctx) => buildCabinetBox(g, ctx, 2, 0, true),
  'counter-corner': (g, ctx) => {
    const { w, d, h, primaryMat, stoneMat, darkMetalMat } = ctx;
    const armD = Math.min(0.62, d * 0.68);
    const toeH = 0.09;
    const topT = 0.036;
    const bodyH = h - toeH - topT;
    // Back leg along -Z
    g.add(boxMesh(w, toeH, armD - 0.04, darkMetalMat, 0, toeH * 0.5, -d * 0.5 + armD * 0.5));
    g.add(boxMesh(w, bodyH, armD, primaryMat, 0, toeH + bodyH * 0.5, -d * 0.5 + armD * 0.5));
    g.add(boxMesh(w + 0.01, topT, armD + 0.01, stoneMat, 0, h - topT * 0.5, -d * 0.5 + armD * 0.5));
    // Return wing along -X
    const wingW = Math.min(0.62, w * 0.68);
    const wingD = d - armD;
    if (wingD > 0.05) {
      g.add(boxMesh(wingW - 0.04, toeH, wingD, darkMetalMat, -w * 0.5 + wingW * 0.5, toeH * 0.5, d * 0.5 - wingD * 0.5));
      g.add(boxMesh(wingW, bodyH, wingD, primaryMat, -w * 0.5 + wingW * 0.5, toeH + bodyH * 0.5, d * 0.5 - wingD * 0.5));
      g.add(boxMesh(wingW + 0.01, topT, wingD + 0.01, stoneMat, -w * 0.5 + wingW * 0.5, h - topT * 0.5, d * 0.5 - wingD * 0.5));
    }
  },
  'kitchen-island': (g, ctx) => {
    const { w, d, h, primaryMat, stoneMat, brassMat, darkMetalMat } = ctx;
    const toeH = 0.09;
    const topT = 0.042;
    const bodyH = h - toeH - topT;
    const cabD = d * 0.72;
    g.add(boxMesh(w - 0.06, toeH, cabD - 0.06, darkMetalMat, 0, toeH * 0.5, -d * 0.1));
    g.add(boxMesh(w - 0.04, bodyH, cabD, primaryMat, 0, toeH + bodyH * 0.5, -d * 0.1));
    // Overhanging stone slab for bar seating
    g.add(boxMesh(w, topT, d, stoneMat, 0, h - topT * 0.5, 0));
    for (let i = -1; i <= 1; i++) {
      g.add(boxMesh(0.14, 0.014, 0.02, brassMat, i * (w * 0.28), h - topT - 0.14, -d * 0.1 - cabD * 0.5 - 0.01));
    }
  },
  'sink-unit': (g, ctx) => {
    buildCabinetBox(g, ctx, 2, 0, true);
    const { w, d, h, steelMat, darkMetalMat } = ctx;
    // Stainless basin & drain
    const basinW = Math.min(0.56, w * 0.68);
    const basinD = Math.min(0.4, d * 0.62);
    g.add(boxMesh(basinW + 0.04, 0.015, basinD + 0.04, steelMat, 0, h + 0.004, 0.02));
    g.add(boxMesh(basinW - 0.02, 0.01, basinD - 0.02, darkMetalMat, 0, h + 0.01, 0.02));
    // Gooseneck faucet
    g.add(cylMesh(0.014, 0.018, 0.22, steelMat, 0, h + 0.11, -basinD * 0.5 - 0.02, 12));
    g.add(boxMesh(0.022, 0.022, 0.14, steelMat, 0, h + 0.22, -basinD * 0.5 + 0.04));
  },
  'range-stove': (g, ctx) => {
    const { w, d, h, primaryMat, steelMat, darkMetalMat } = ctx;
    const bodyH = h - 0.06;
    g.add(boxMesh(w, bodyH, d, primaryMat, 0, bodyH * 0.5, 0));
    // Cooktop ceramic deck
    g.add(boxMesh(w - 0.02, 0.022, d - 0.02, darkMetalMat, 0, bodyH + 0.011, 0));
    // 4 burner rings
    for (const sx of [-0.22, 0.22]) {
      for (const sz of [-0.18, 0.18]) {
        g.add(cylMesh(w * 0.13, w * 0.13, 0.016, steelMat, sx * w, bodyH + 0.024, sz * d, 18));
      }
    }
    // Back riser & knobs
    g.add(boxMesh(w, 0.08, 0.06, steelMat, 0, bodyH + 0.05, -d * 0.5 + 0.03));
    for (let k = -2; k <= 2; k++) {
      g.add(cylMesh(0.016, 0.016, 0.024, steelMat, k * (w * 0.16), bodyH - 0.04, d * 0.5 + 0.012, 10));
    }
    // Oven door window + tubular handle
    g.add(boxMesh(w * 0.78, bodyH * 0.48, 0.018, darkMetalMat, 0, bodyH * 0.44, d * 0.5 + 0.006));
    g.add(boxMesh(w * 0.72, 0.018, 0.036, steelMat, 0, bodyH * 0.74, d * 0.5 + 0.024));
  },
  fridge: (g, ctx) => {
    const { w, d, h, steelMat, darkMetalMat } = ctx;
    // Main cabinet
    g.add(boxMesh(w, h, d - 0.05, steelMat, 0, h * 0.5, -0.025));
    // French doors + bottom freezer drawer
    const freezerH = h * 0.3;
    const upperH = h - freezerH - 0.03;
    g.add(boxMesh(w - 0.02, freezerH - 0.02, 0.04, steelMat, 0, freezerH * 0.5, d * 0.5 - 0.02));
    g.add(boxMesh(w * 0.48, upperH, 0.04, steelMat, -w * 0.25, freezerH + 0.02 + upperH * 0.5, d * 0.5 - 0.02));
    g.add(boxMesh(w * 0.48, upperH, 0.04, steelMat, w * 0.25, freezerH + 0.02 + upperH * 0.5, d * 0.5 - 0.02));
    // Handles & dispenser recess
    g.add(boxMesh(0.018, upperH * 0.6, 0.035, darkMetalMat, -0.04, freezerH + 0.02 + upperH * 0.5, d * 0.5 + 0.015));
    g.add(boxMesh(0.018, upperH * 0.6, 0.035, darkMetalMat, 0.04, freezerH + 0.02 + upperH * 0.5, d * 0.5 + 0.015));
    g.add(boxMesh(w * 0.55, 0.018, 0.035, darkMetalMat, 0, freezerH - 0.06, d * 0.5 + 0.015));
    g.add(boxMesh(0.18, 0.28, 0.015, darkMetalMat, -w * 0.26, freezerH + upperH * 0.56, d * 0.5 + 0.002));
  },
  'dining-table-6': (g, ctx) => buildTable(g, ctx, 6),
  'dining-table-4': (g, ctx) => buildTable(g, ctx, 4),

  toilet: (g, ctx) => {
    const { w, d, h, ceramicMat, steelMat } = ctx;
    const tankH = h * 0.52;
    const tankD = d * 0.28;
    const bowlH = h * 0.52;
    // Rear cistern tank (-Z)
    g.add(boxMesh(w * 0.92, tankH, tankD, ceramicMat, 0, h - tankH * 0.5, -d * 0.5 + tankD * 0.5));
    g.add(boxMesh(w, 0.03, tankD + 0.02, ceramicMat, 0, h - 0.015, -d * 0.5 + tankD * 0.5));
    g.add(cylMesh(0.02, 0.02, 0.015, steelMat, 0, h + 0.004, -d * 0.5 + tankD * 0.5, 12));
    // Pedestal & oval bowl (+Z)
    g.add(cylMesh(w * 0.34, w * 0.28, bowlH * 0.68, ceramicMat, 0, bowlH * 0.34, d * 0.08, 18));
    const bowlMesh = cylMesh(w * 0.45, w * 0.38, bowlH * 0.36, ceramicMat, 0, bowlH * 0.78, d * 0.1, 20);
    bowlMesh.scale.set(1, 1, 1.32);
    g.add(bowlMesh);
    const lidMesh = cylMesh(w * 0.42, w * 0.42, 0.028, ceramicMat, 0, bowlH * 0.97, d * 0.1, 20);
    lidMesh.scale.set(1, 1, 1.28);
    g.add(lidMesh);
  },
  'bath-vanity': (g, ctx) => {
    buildCabinetBox(g, ctx, 2, 0, true);
    const { w, d, h, ceramicMat, steelMat } = ctx;
    // Integrated vessel/undermount basin + faucet
    g.add(cylMesh(Math.min(0.22, w * 0.24), Math.min(0.18, w * 0.2), 0.07, ceramicMat, 0, h + 0.035, 0.02, 20));
    g.add(cylMesh(0.014, 0.016, 0.14, steelMat, 0, h + 0.07, -d * 0.28, 10));
    g.add(boxMesh(0.02, 0.018, 0.09, steelMat, 0, h + 0.135, -d * 0.28 + 0.04));
  },
  'shower-stall': (g, ctx) => {
    const { w, d, h, ceramicMat, steelMat, glassMat } = ctx;
    // Low curb tray
    g.add(boxMesh(w, 0.045, d, ceramicMat, 0, 0.0225, 0));
    // Glass enclosure walls (front + right)
    g.add(boxMesh(w - 0.04, h - 0.05, 0.016, glassMat, 0, h * 0.5, d * 0.5 - 0.02, false));
    g.add(boxMesh(0.016, h - 0.05, d - 0.04, glassMat, w * 0.5 - 0.02, h * 0.5, 0, false));
    // Chrome frame rails + handle + rainfall shower head
    g.add(boxMesh(w, 0.03, 0.03, steelMat, 0, h - 0.015, d * 0.5 - 0.02));
    g.add(boxMesh(0.03, 0.03, d, steelMat, w * 0.5 - 0.02, h - 0.015, 0));
    g.add(boxMesh(0.03, h, 0.03, steelMat, w * 0.5 - 0.02, h * 0.5, d * 0.5 - 0.02));
    g.add(boxMesh(0.02, 0.22, 0.04, steelMat, -w * 0.15, h * 0.5, d * 0.5 + 0.01));
    // Shower column & head on back wall (-Z)
    g.add(cylMesh(0.014, 0.014, h * 0.78, steelMat, 0, h * 0.55, -d * 0.5 + 0.04, 10));
    g.add(cylMesh(0.11, 0.11, 0.018, steelMat, 0, h * 0.92, -d * 0.5 + 0.22, 18));
  },
  bathtub: (g, ctx) => {
    const { w, d, h, ceramicMat, steelMat } = ctx;
    const innerMat = new THREE.MeshStandardMaterial({
      color: '#cfd6da',
      roughness: 0.15,
      metalness: 0.05,
    });
    // Outer stadium tub shell
    g.add(boxMesh(w, h, d, ceramicMat, 0, h * 0.5, 0));
    // Recessed inner basin impression
    g.add(boxMesh(w - 0.16, 0.04, d - 0.16, innerMat, 0, h - 0.015, 0));
    // Freestanding floor-mount tub filler spout at head end
    g.add(cylMesh(0.018, 0.024, h + 0.26, steelMat, -w * 0.5 - 0.04, (h + 0.26) * 0.5, 0, 12));
    g.add(boxMesh(0.16, 0.02, 0.024, steelMat, -w * 0.5 + 0.04, h + 0.25, 0));
  },
  'linen-cabinet': (g, ctx) => buildCabinetBox(g, ctx, 2, 0, false),
  'washer-dryer': (g, ctx) => {
    const { w, d, h, ceramicMat, darkMetalMat, steelMat } = ctx;
    g.add(boxMesh(w, h, d, ceramicMat, 0, h * 0.5, 0));
    const isStacked = h > 1.25;
    const drumR = Math.min(w, d) * 0.31;
    const drumZs = d * 0.5 + 0.008;
    const drumYs = isStacked ? [h * 0.26, h * 0.72] : [h * 0.48];
    for (const dy of drumYs) {
      const bezel = cylMesh(drumR, drumR, 0.03, steelMat, 0, dy, drumZs, 24);
      bezel.rotation.x = Math.PI / 2;
      const porthole = cylMesh(drumR * 0.78, drumR * 0.78, 0.036, darkMetalMat, 0, dy, drumZs + 0.005, 24);
      porthole.rotation.x = Math.PI / 2;
      g.add(bezel, porthole);
    }
    // Control panel band
    g.add(boxMesh(w - 0.04, 0.08, 0.016, darkMetalMat, 0, h - 0.07, d * 0.5 + 0.004));
  },

  'desk-rect': (g, ctx) => {
    buildTable(g, ctx);
    // Slim architectural monitor silhouette
    g.add(boxMesh(0.18, 0.012, 0.14, ctx.darkMetalMat, 0, ctx.h + 0.006, -ctx.d * 0.18));
    g.add(boxMesh(0.03, 0.12, 0.02, ctx.darkMetalMat, 0, ctx.h + 0.06, -ctx.d * 0.22));
    g.add(boxMesh(Math.min(0.62, ctx.w * 0.44), 0.34, 0.018, ctx.darkMetalMat, 0, ctx.h + 0.26, -ctx.d * 0.2));
  },
  'desk-l': (g, ctx) => {
    const { w, d, h, primaryMat, darkMetalMat } = ctx;
    const armD = Math.min(0.72, d * 0.5);
    const armW = Math.min(0.68, w * 0.45);
    const topT = 0.034;
    // Main top along -Z
    g.add(boxMesh(w, topT, armD, primaryMat, 0, h - topT * 0.5, -d * 0.5 + armD * 0.5));
    // Return top along -X
    const retD = d - armD;
    if (retD > 0.05) {
      g.add(boxMesh(armW, topT, retD, primaryMat, -w * 0.5 + armW * 0.5, h - topT * 0.5, d * 0.5 - retD * 0.5));
    }
    // Steel leg frames
    const legH = h - topT;
    g.add(boxMesh(0.04, legH, armD - 0.08, darkMetalMat, w * 0.5 - 0.06, legH * 0.5, -d * 0.5 + armD * 0.5));
    g.add(boxMesh(0.04, legH, d - 0.08, darkMetalMat, -w * 0.5 + 0.06, legH * 0.5, 0));
    g.add(boxMesh(armW - 0.08, legH, 0.04, darkMetalMat, -w * 0.5 + armW * 0.5, legH * 0.5, d * 0.5 - 0.06));
  },
  'office-chair': (g, ctx) => {
    const { w, d, h, primaryMat, darkMetalMat } = ctx;
    const seatY = Math.min(0.46, h * 0.45);
    // 5-star base & pneumatic stem
    for (let i = 0; i < 5; i++) {
      const ang = (i / 5) * Math.PI * 2;
      const spoke = boxMesh(0.035, 0.025, w * 0.44, darkMetalMat, Math.sin(ang) * w * 0.2, 0.04, Math.cos(ang) * w * 0.2);
      spoke.rotation.y = ang;
      g.add(spoke);
    }
    g.add(cylMesh(0.024, 0.028, seatY - 0.05, darkMetalMat, 0, seatY * 0.5, 0, 12));
    // Seat cushion & lumbar backrest
    g.add(boxMesh(w * 0.78, 0.075, d * 0.76, primaryMat, 0, seatY, 0.02));
    const backH = h - seatY - 0.04;
    g.add(boxMesh(w * 0.72, backH, 0.06, primaryMat, 0, seatY + 0.06 + backH * 0.5, -d * 0.34));
    // T-armrests
    for (const sx of [-1, 1]) {
      g.add(boxMesh(0.03, 0.19, 0.04, darkMetalMat, sx * w * 0.42, seatY + 0.095, 0));
      g.add(boxMesh(0.055, 0.025, 0.24, darkMetalMat, sx * w * 0.42, seatY + 0.19, 0.02));
    }
  },
  'filing-cabinet': (g, ctx) => buildCabinetBox(g, ctx, 0, 3, false),

  'floor-lamp': (g, ctx) => {
    const { w, d, h, darkMetalMat, brassMat } = ctx;
    const baseR = Math.min(w, d) * 0.42;
    const shadeR = Math.min(w, d) * 0.46;
    const shadeH = Math.min(0.32, h * 0.2);
    g.add(cylMesh(baseR * 0.9, baseR, 0.032, darkMetalMat, 0, 0.016, 0, 20));
    g.add(cylMesh(0.014, 0.016, h - shadeH * 0.7, brassMat, 0, (h - shadeH * 0.7) * 0.5, 0, 12));

    const shadeMat = new THREE.MeshStandardMaterial({
      color: '#f2eadc',
      emissive: new THREE.Color('#ffcf87'),
      emissiveIntensity: 0.06,
      roughness: 0.85,
      side: THREE.DoubleSide,
    });
    const shade = cylMesh(shadeR * 0.84, shadeR, shadeH, shadeMat, 0, h - shadeH * 0.5, 0, 24);
    g.add(shade);

    const light = new THREE.PointLight('#ffd28f', 0, 7.5, 1.8);
    light.position.set(0, h - shadeH * 0.45, 0);
    g.add(light);

    ctx.lampLight = light;
    ctx.lampShadeMat = shadeMat;
  },

  'planter-large': (g, ctx) => buildPlanter(g, ctx, true),
  'planter-small': (g, ctx) => buildPlanter(g, ctx, false),

  'water-heater': (g, ctx) => {
    const { w, d, h, primaryMat, darkMetalMat, brassMat } = ctx;
    const r = Math.min(w, d) * 0.46;
    g.add(cylMesh(r, r, h - 0.1, primaryMat, 0, (h - 0.1) * 0.5, 0, 24));
    g.add(cylMesh(r * 1.01, r * 1.01, 0.025, darkMetalMat, 0, h - 0.12, 0, 24));
    g.add(cylMesh(r * 1.01, r * 1.01, 0.025, darkMetalMat, 0, 0.08, 0, 24));
    // Copper/brass supply & return pipes on top
    g.add(cylMesh(0.018, 0.018, 0.11, brassMat, -r * 0.35, h - 0.045, 0, 10));
    g.add(cylMesh(0.018, 0.018, 0.11, brassMat, r * 0.35, h - 0.045, 0, 10));
    g.add(boxMesh(r * 0.55, 0.24, 0.02, darkMetalMat, 0, h * 0.35, r * 0.94));
  },
  'battery-wall': (g, ctx) => {
    const { w, d, h, primaryMat, steelMat } = ctx;
    g.add(boxMesh(w, h, d * 0.86, primaryMat, 0, h * 0.5, -d * 0.05));
    g.add(boxMesh(w * 0.94, h * 0.94, 0.025, steelMat, 0, h * 0.5, d * 0.42));
    // Glowing telemetry LED strip
    const ledMat = new THREE.MeshStandardMaterial({
      color: '#34d399',
      emissive: new THREE.Color('#10b981'),
      emissiveIntensity: 1.4,
      roughness: 0.2,
    });
    g.add(boxMesh(w * 0.04, h * 0.42, 0.015, ledMat, w * 0.36, h * 0.54, d * 0.44, false));
  },
  'inverter-rack': (g, ctx) => {
    const { w, d, h, primaryMat, darkMetalMat, steelMat } = ctx;
    // Open steel equipment frame + 3 stacked inverter modules
    g.add(boxMesh(w, h, d * 0.12, darkMetalMat, 0, h * 0.5, -d * 0.42));
    for (const sx of [-1, 1]) {
      g.add(boxMesh(0.04, h, d, darkMetalMat, sx * (w * 0.5 - 0.02), h * 0.5, 0));
    }
    const ledMat = new THREE.MeshStandardMaterial({
      color: '#60a5fa',
      emissive: new THREE.Color('#3b82f6'),
      emissiveIntensity: 1.1,
    });
    for (let i = 0; i < 3; i++) {
      const my = h * 0.24 + i * (h * 0.28);
      g.add(boxMesh(w - 0.1, h * 0.22, d * 0.84, i === 1 ? steelMat : primaryMat, 0, my, 0));
      g.add(boxMesh(0.06, 0.016, 0.016, ledMat, w * 0.28, my + 0.04, d * 0.43, false));
    }
  },
  'cistern-tank': (g, ctx) => {
    const { w, d, h, primaryMat, darkMetalMat, brassMat } = ctx;
    const r = Math.min(d, h) * 0.42;
    const tankLen = Math.max(0.4, w - 0.08);
    // Saddle cradles
    g.add(boxMesh(0.12, r * 0.7, d * 0.76, darkMetalMat, -tankLen * 0.28, r * 0.35, 0));
    g.add(boxMesh(0.12, r * 0.7, d * 0.76, darkMetalMat, tankLen * 0.28, r * 0.35, 0));
    // Horizontal ribbed tank
    const tank = cylMesh(r, r, tankLen, primaryMat, 0, r + 0.14, 0, 24);
    tank.rotation.z = Math.PI / 2;
    g.add(tank);
    for (const rx of [-0.3, 0, 0.3]) {
      const rib = cylMesh(r * 1.04, r * 1.04, 0.04, darkMetalMat, rx * tankLen, r + 0.14, 0, 24);
      rib.rotation.z = Math.PI / 2;
      g.add(rib);
    }
    // Top hatch & brass outlet valve
    g.add(cylMesh(0.12, 0.12, 0.05, darkMetalMat, 0, r * 2 + 0.15, 0, 16));
    g.add(cylMesh(0.024, 0.024, 0.12, brassMat, tankLen * 0.5 + 0.04, r * 0.7, 0, 10));
  },
  'entry-bench': (g, ctx) => {
    const { w, d, h, primaryMat, accentWoodMat, fabricLightMat } = ctx;
    const legH = h - 0.07;
    addFourLegs(g, w, d, legH, 0.022, 0.06, accentWoodMat);
    // Lower shoe slat shelf
    g.add(boxMesh(w - 0.1, 0.02, d - 0.08, accentWoodMat, 0, legH * 0.34, 0));
    // Top rail & upholstered cushion
    g.add(boxMesh(w, 0.032, d, accentWoodMat, 0, h - 0.055, 0));
    g.add(boxMesh(w - 0.02, 0.045, d - 0.02, primaryMat.color.equals(accentWoodMat.color) ? fabricLightMat : primaryMat, 0, h - 0.022, 0));
  },
  'dining-chair': (g, ctx) => {
    const { w, d, h, primaryMat, accentWoodMat } = ctx;
    const seatY = Math.min(0.45, h * 0.54);
    addFourLegs(g, w, d, seatY - 0.02, 0.018, 0.05, accentWoodMat);
    g.add(boxMesh(w * 0.9, 0.04, d * 0.88, primaryMat, 0, seatY, 0.02));
    // Backrest posts & curved rail
    const backH = h - seatY;
    g.add(boxMesh(0.03, backH, 0.03, accentWoodMat, -w * 0.4, seatY + backH * 0.5, -d * 0.4));
    g.add(boxMesh(0.03, backH, 0.03, accentWoodMat, w * 0.4, seatY + backH * 0.5, -d * 0.4));
    g.add(boxMesh(w * 0.86, Math.min(0.18, backH * 0.42), 0.035, primaryMat, 0, h - Math.min(0.1, backH * 0.22), -d * 0.4));
  },
};

function createSelectionRing(w: number, d: number): THREE.LineLoop {
  const hw = w * 0.5 + 0.045;
  const hd = d * 0.5 + 0.045;
  const pts = [
    new THREE.Vector3(-hw, 0.012, -hd),
    new THREE.Vector3(hw, 0.012, -hd),
    new THREE.Vector3(hw, 0.012, hd),
    new THREE.Vector3(-hw, 0.012, hd),
  ];
  const geom = new THREE.BufferGeometry().setFromPoints(pts);
  const mat = new THREE.LineBasicMaterial({ color: '#1e4fa3' });
  const loop = new THREE.LineLoop(geom, mat);
  loop.visible = false;
  return loop;
}

function buildFurnitureGroup(item: FurnitureItem, levelId: string): CachedFurnitureEntry {
  const spec = getFurnitureSpec(item.catalogId);
  const color = item.color ?? spec.defaultColor;
  const w = Math.max(0.1, item.widthM);
  const d = Math.max(0.1, item.depthM);
  const h = Math.max(0.012, item.heightM);

  const ctx: BuildContext = {
    w,
    d,
    h,
    color,
    primaryMat: new THREE.MeshStandardMaterial({
      color,
      roughness: 0.65,
      metalness: 0.05,
    }),
    accentWoodMat: new THREE.MeshStandardMaterial({
      color: '#6e563f',
      roughness: 0.55,
      metalness: 0.04,
    }),
    darkMetalMat: new THREE.MeshStandardMaterial({
      color: '#2d333b',
      roughness: 0.42,
      metalness: 0.65,
    }),
    steelMat: new THREE.MeshStandardMaterial({
      color: '#c2c8ce',
      roughness: 0.25,
      metalness: 0.82,
    }),
    brassMat: new THREE.MeshStandardMaterial({
      color: '#b89a5e',
      roughness: 0.3,
      metalness: 0.84,
    }),
    ceramicMat: new THREE.MeshStandardMaterial({
      color: '#f2efe9',
      roughness: 0.16,
      metalness: 0.03,
    }),
    stoneMat: new THREE.MeshStandardMaterial({
      color: '#e5e1d8',
      roughness: 0.32,
      metalness: 0.04,
    }),
    fabricLightMat: new THREE.MeshStandardMaterial({
      color: '#e9e4da',
      roughness: 0.86,
      metalness: 0.01,
    }),
    glassMat: new THREE.MeshPhysicalMaterial({
      color: '#d4e5ed',
      roughness: 0.08,
      metalness: 0.05,
      transparent: true,
      opacity: 0.3,
      clearcoat: 0.85,
      depthWrite: false,
    }),
  };

  const group = new THREE.Group();
  group.name = `furn_${item.id}`;
  const builder = BUILDERS[item.catalogId];
  builder(group, ctx);

  // Stamp furnitureId & levelId on every pickable child mesh for reliable multi-level raycasting
  group.userData = { furnitureId: item.id, levelId };
  group.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.userData = { furnitureId: item.id, levelId };
    }
  });

  const selectionRing = createSelectionRing(w, d);
  group.add(selectionRing);

  return {
    sig: itemSignature(item),
    group,
    selectionRing,
    lampLight: ctx.lampLight,
    lampShadeMat: ctx.lampShadeMat,
  };
}

function itemSignature(item: FurnitureItem): string {
  return `${item.catalogId}|${item.widthM.toFixed(3)}|${item.depthM.toFixed(3)}|${item.heightM.toFixed(3)}|${item.color ?? ''}`;
}

/**
 * Signature-diffed furniture cache keyed by `${level.id}:${item.id}`.
 * Dragging/rotating an item updates only its transform at 60fps without rebuilding meshes.
 */
export class FurnitureManager {
  public readonly root = new THREE.Group();
  private cache = new Map<string, CachedFurnitureEntry>();
  private nightLightsActive = false;

  constructor() {
    this.root.name = 'plinth-furniture';
  }

  public sync(
    plan: PlinthPlan,
    selection: SelectionTarget | null,
    visible: boolean,
    activeLevelId?: string,
    levelSlice?: LevelSliceMode3D,
  ): void;
  public sync(
    plan: PlinthPlan,
    nightLights: boolean,
    selection: SelectionTarget | null,
    activeLevelId?: string,
    levelSlice?: LevelSliceMode3D,
  ): void;
  public sync(
    plan: PlinthPlan,
    selectionOrNightLights: SelectionTarget | null | boolean,
    visibleOrSelection: boolean | SelectionTarget | null,
    activeLevelId?: string,
    levelSlice: LevelSliceMode3D = 'all',
  ): void {
    let selection: SelectionTarget | null;
    if (typeof selectionOrNightLights === 'boolean') {
      this.nightLightsActive = selectionOrNightLights;
      selection = (visibleOrSelection as SelectionTarget | null) ?? null;
    } else {
      selection = selectionOrNightLights;
      this.root.visible = Boolean(visibleOrSelection);
    }

    const resolvedActiveId = activeLevelId ?? plan.activeLevelId ?? getActiveLevel(plan).id;
    const visibleLevels = getVisibleLevels(plan, resolvedActiveId, levelSlice);
    const seen = new Set<string>();

    for (const level of visibleLevels) {
      for (const item of level.furniture) {
        const key = `${level.id}:${item.id}`;
        seen.add(key);
        const sig = itemSignature(item);
        let entry = this.cache.get(key);

        if (!entry || entry.sig !== sig) {
          if (entry) {
            this.root.remove(entry.group);
            disposeObject3D(entry.group);
          }
          entry = buildFurnitureGroup(item, level.id);
          this.cache.set(key, entry);
          this.root.add(entry.group);
        }

        const ffl = getLevelFflAtPoint(level, item.x, item.y);
        entry.group.position.set(item.x, level.elevationM + ffl, item.y);
        entry.group.rotation.y = THREE.MathUtils.degToRad(item.rotationDeg);
        entry.selectionRing.visible =
          selection?.kind === 'furniture' && selection.id === item.id;

        if (entry.lampLight) {
          entry.lampLight.intensity = this.nightLightsActive ? 2.8 : 0;
        }
        if (entry.lampShadeMat) {
          entry.lampShadeMat.emissiveIntensity = this.nightLightsActive ? 0.72 : 0.05;
        }
      }
    }

    for (const [key, entry] of this.cache.entries()) {
      if (!seen.has(key)) {
        this.root.remove(entry.group);
        disposeObject3D(entry.group);
        this.cache.delete(key);
      }
    }
  }

  public setNightLighting(active: boolean): void {
    this.nightLightsActive = active;
    for (const entry of this.cache.values()) {
      if (entry.lampLight) {
        entry.lampLight.intensity = active ? 2.8 : 0;
      }
      if (entry.lampShadeMat) {
        entry.lampShadeMat.emissiveIntensity = active ? 0.72 : 0.05;
      }
    }
  }

  public dispose(): void {
    for (const entry of this.cache.values()) {
      this.root.remove(entry.group);
      disposeObject3D(entry.group);
    }
    this.cache.clear();
  }
}
