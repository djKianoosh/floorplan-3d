import * as THREE from 'three';
import { getMaterialSpec } from '../catalog/materials';
import type { FloorMaterialId } from '../schema/plan';

export interface MaterialTextureSet {
  colorMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
}

const TEX_SIZE = 512;
const floorCache = new Map<FloorMaterialId, MaterialTextureSet>();
let wallCache: MaterialTextureSet | null = null;

/** Deterministic PRNG so procedural textures are 100% reproducible. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const num = parseInt(clean, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function rgbCss(r: number, g: number, b: number, a = 1): string {
  const cr = Math.max(0, Math.min(255, Math.round(r)));
  const cg = Math.max(0, Math.min(255, Math.round(g)));
  const cb = Math.max(0, Math.min(255, Math.round(b)));
  return a >= 1 ? `rgb(${cr},${cg},${cb})` : `rgba(${cr},${cg},${cb},${a.toFixed(3)})`;
}

function shadeRgb(
  rgb: [number, number, number],
  delta: number,
): [number, number, number] {
  return [
    Math.max(0, Math.min(255, rgb[0] + delta)),
    Math.max(0, Math.min(255, rgb[1] + delta)),
    Math.max(0, Math.min(255, rgb[2] + delta)),
  ];
}

function createCanvasPair(): {
  colorCanvas: HTMLCanvasElement;
  roughCanvas: HTMLCanvasElement;
  bumpCanvas: HTMLCanvasElement;
  cCtx: CanvasRenderingContext2D;
  rCtx: CanvasRenderingContext2D;
  bCtx: CanvasRenderingContext2D;
} {
  const colorCanvas = document.createElement('canvas');
  const roughCanvas = document.createElement('canvas');
  const bumpCanvas = document.createElement('canvas');
  colorCanvas.width = roughCanvas.width = bumpCanvas.width = TEX_SIZE;
  colorCanvas.height = roughCanvas.height = bumpCanvas.height = TEX_SIZE;

  const cCtx = colorCanvas.getContext('2d')!;
  const rCtx = roughCanvas.getContext('2d')!;
  const bCtx = bumpCanvas.getContext('2d')!;

  return { colorCanvas, roughCanvas, bumpCanvas, cCtx, rCtx, bCtx };
}

function fillGray(ctx: CanvasRenderingContext2D, value: number): void {
  const v = Math.max(0, Math.min(255, Math.round(value)));
  ctx.fillStyle = `rgb(${v},${v},${v})`;
  ctx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
}

function drawWoodGrain(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  baseRgb: [number, number, number],
  accentRgb: [number, number, number],
  rand: () => number,
  horizontal: boolean,
): void {
  const streakCount = horizontal ? Math.max(10, Math.round(h * 0.45)) : Math.max(10, Math.round(w * 0.45));
  for (let i = 0; i < streakCount; i++) {
    const t = rand();
    const alpha = 0.08 + rand() * 0.16;
    const mix = t < 0.5 ? shadeRgb(baseRgb, -14) : accentRgb;
    ctx.strokeStyle = rgbCss(mix[0], mix[1], mix[2], alpha);
    ctx.lineWidth = 0.8 + rand() * 1.6;
    ctx.beginPath();
    if (horizontal) {
      const py = y + rand() * h;
      ctx.moveTo(x, py);
      ctx.bezierCurveTo(
        x + w * 0.33,
        py + (rand() - 0.5) * 4,
        x + w * 0.66,
        py + (rand() - 0.5) * 4,
        x + w,
        py + (rand() - 0.5) * 2,
      );
    } else {
      const px = x + rand() * w;
      ctx.moveTo(px, y);
      ctx.bezierCurveTo(
        px + (rand() - 0.5) * 4,
        y + h * 0.33,
        px + (rand() - 0.5) * 4,
        y + h * 0.66,
        px + (rand() - 0.5) * 2,
        y + h,
      );
    }
    ctx.stroke();
  }
}

function generateFloorCanvases(id: FloorMaterialId): {
  colorCanvas: HTMLCanvasElement;
  roughCanvas: HTMLCanvasElement;
  bumpCanvas: HTMLCanvasElement;
} {
  const spec = getMaterialSpec(id);
  const base = hexToRgb(spec.baseHex);
  const accent = hexToRgb(spec.accentHex);
  const seed = id.split('').reduce((acc, ch) => acc * 31 + ch.charCodeAt(0), 17);
  const rand = mulberry32(seed);
  const { colorCanvas, roughCanvas, bumpCanvas, cCtx, rCtx, bCtx } = createCanvasPair();

  const baseRough = Math.round(spec.roughness * 255);
  fillGray(rCtx, baseRough);
  fillGray(bCtx, 136);

  if (spec.pattern === 'plank-h') {
    const rows = id === 'walnut' ? 8 : 6;
    const rowH = TEX_SIZE / rows;
    for (let r = 0; r < rows; r++) {
      const y = r * rowH;
      const cols = 2;
      const stagger = ((r * 193) % TEX_SIZE);
      for (let c = -1; c <= cols; c++) {
        const x = c * (TEX_SIZE / cols) + stagger - TEX_SIZE;
        const w = TEX_SIZE / cols;
        const tone = (rand() - 0.5) * 18;
        const plankColor = shadeRgb(base, tone);
        cCtx.fillStyle = rgbCss(plankColor[0], plankColor[1], plankColor[2]);
        cCtx.fillRect(x, y, w, rowH);

        const rVal = Math.max(40, Math.min(230, baseRough + (rand() - 0.5) * 24));
        rCtx.fillStyle = rgbCss(rVal, rVal, rVal);
        rCtx.fillRect(x, y, w, rowH);

        drawWoodGrain(cCtx, x, y, w, rowH, plankColor, accent, rand, true);

        // Butt joint
        cCtx.fillStyle = rgbCss(accent[0] * 0.65, accent[1] * 0.65, accent[2] * 0.65, 0.75);
        cCtx.fillRect(x, y, 2, rowH);
        bCtx.fillStyle = 'rgb(70,70,70)';
        bCtx.fillRect(x, y, 2, rowH);
        rCtx.fillStyle = 'rgb(235,235,235)';
        rCtx.fillRect(x, y, 2, rowH);
      }

      // Horizontal seam
      cCtx.fillStyle = rgbCss(accent[0] * 0.65, accent[1] * 0.65, accent[2] * 0.65, 0.8);
      cCtx.fillRect(0, y, TEX_SIZE, 2);
      bCtx.fillStyle = 'rgb(65,65,65)';
      bCtx.fillRect(0, y, TEX_SIZE, 2);
      rCtx.fillStyle = 'rgb(235,235,235)';
      rCtx.fillRect(0, y, TEX_SIZE, 2);
    }
  } else if (spec.pattern === 'herringbone') {
    cCtx.fillStyle = rgbCss(base[0], base[1], base[2]);
    cCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

    const step = 64;
    const blockL = step * 2;
    const blockW = step;
    for (let gy = -2; gy < TEX_SIZE / step + 4; gy++) {
      for (let gx = -2; gx < TEX_SIZE / step + 4; gx++) {
        const isHoriz = (gx + gy) % 2 === 0;
        const x = gx * step;
        const y = gy * step;
        const w = isHoriz ? blockL : blockW;
        const h = isHoriz ? blockW : blockL;
        const tone = (rand() - 0.5) * 22;
        const pColor = shadeRgb(base, tone);

        cCtx.fillStyle = rgbCss(pColor[0], pColor[1], pColor[2]);
        cCtx.fillRect(x + 1, y + 1, w - 2, h - 2);
        drawWoodGrain(cCtx, x + 1, y + 1, w - 2, h - 2, pColor, accent, rand, isHoriz);

        cCtx.strokeStyle = rgbCss(accent[0] * 0.65, accent[1] * 0.65, accent[2] * 0.65, 0.8);
        cCtx.lineWidth = 2;
        cCtx.strokeRect(x, y, w, h);

        const rVal = Math.max(40, Math.min(230, baseRough + (rand() - 0.5) * 22));
        rCtx.fillStyle = rgbCss(rVal, rVal, rVal);
        rCtx.fillRect(x + 1, y + 1, w - 2, h - 2);

        bCtx.strokeStyle = 'rgb(75,75,75)';
        bCtx.lineWidth = 2;
        bCtx.strokeRect(x, y, w, h);
      }
    }
  } else if (spec.pattern === 'tile-grid') {
    const grid = 4;
    const tile = TEX_SIZE / grid;
    for (let r = 0; r < grid; r++) {
      for (let c = 0; c < grid; c++) {
        const x = c * tile;
        const y = r * tile;
        const tone = (rand() - 0.5) * 10;
        const tCol = shadeRgb(base, tone);
        cCtx.fillStyle = rgbCss(tCol[0], tCol[1], tCol[2]);
        cCtx.fillRect(x, y, tile, tile);

        // Soft limestone mineral clouds
        for (let k = 0; k < 10; k++) {
          const cx = x + rand() * tile;
          const cy = y + rand() * tile;
          const rad = 12 + rand() * 34;
          const g = cCtx.createRadialGradient(cx, cy, 1, cx, cy, rad);
          g.addColorStop(0, rgbCss(accent[0], accent[1], accent[2], 0.14));
          g.addColorStop(1, rgbCss(accent[0], accent[1], accent[2], 0));
          cCtx.fillStyle = g;
          cCtx.fillRect(x, y, tile, tile);
        }

        // Grout line
        cCtx.strokeStyle = rgbCss(accent[0] * 0.85, accent[1] * 0.85, accent[2] * 0.85, 0.9);
        cCtx.lineWidth = 3;
        cCtx.strokeRect(x, y, tile, tile);

        bCtx.strokeStyle = 'rgb(78,78,78)';
        bCtx.lineWidth = 3;
        bCtx.strokeRect(x, y, tile, tile);

        rCtx.strokeStyle = 'rgb(225,225,225)';
        rCtx.lineWidth = 3;
        rCtx.strokeRect(x, y, tile, tile);
      }
    }
  } else if (spec.pattern === 'speckle') {
    // Cast terrazzo with brass divider strip
    cCtx.fillStyle = rgbCss(base[0], base[1], base[2]);
    cCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

    const chipPalette: Array<[number, number, number]> = [
      accent,
      [190, 152, 102],
      [104, 114, 108],
      [74, 78, 84],
      [214, 206, 192],
      [164, 110, 88],
    ];
    for (let i = 0; i < 650; i++) {
      const cx = rand() * TEX_SIZE;
      const cy = rand() * TEX_SIZE;
      const col = chipPalette[Math.floor(rand() * chipPalette.length)] ?? accent;
      const size = 2.5 + rand() * 7;
      const verts = 4 + Math.floor(rand() * 3);
      cCtx.fillStyle = rgbCss(col[0], col[1], col[2], 0.85);
      // Wrap across tile boundary for seamless repeat
      for (const ox of [0, cx < 16 ? TEX_SIZE : cx > TEX_SIZE - 16 ? -TEX_SIZE : 0]) {
        for (const oy of [0, cy < 16 ? TEX_SIZE : cy > TEX_SIZE - 16 ? -TEX_SIZE : 0]) {
          if (ox !== 0 && oy !== 0) continue;
          cCtx.beginPath();
          for (let v = 0; v < verts; v++) {
            const ang = (v / verts) * Math.PI * 2 + rand() * 0.5;
            const r = size * (0.55 + rand() * 0.55);
            const px = cx + ox + Math.cos(ang) * r;
            const py = cy + oy + Math.sin(ang) * r;
            if (v === 0) cCtx.moveTo(px, py);
            else cCtx.lineTo(px, py);
          }
          cCtx.closePath();
          cCtx.fill();
        }
      }
    }

    // Subtle brass divider grid (every 256px)
    cCtx.strokeStyle = 'rgba(182, 150, 88, 0.72)';
    cCtx.lineWidth = 2;
    cCtx.strokeRect(0, 0, TEX_SIZE / 2, TEX_SIZE / 2);
    cCtx.strokeRect(TEX_SIZE / 2, TEX_SIZE / 2, TEX_SIZE / 2, TEX_SIZE / 2);
    cCtx.strokeRect(0, TEX_SIZE / 2, TEX_SIZE / 2, TEX_SIZE / 2);
    cCtx.strokeRect(TEX_SIZE / 2, 0, TEX_SIZE / 2, TEX_SIZE / 2);
  } else if (spec.pattern === 'matte') {
    // Polished concrete slab
    cCtx.fillStyle = rgbCss(base[0], base[1], base[2]);
    cCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

    for (let i = 0; i < 90; i++) {
      const cx = rand() * TEX_SIZE;
      const cy = rand() * TEX_SIZE;
      const rad = 18 + rand() * 64;
      const g = cCtx.createRadialGradient(cx, cy, 2, cx, cy, rad);
      const col = rand() > 0.5 ? accent : shadeRgb(base, 12);
      g.addColorStop(0, rgbCss(col[0], col[1], col[2], 0.14));
      g.addColorStop(1, rgbCss(col[0], col[1], col[2], 0));
      cCtx.fillStyle = g;
      cCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

      const rVal = Math.round(baseRough + (rand() - 0.5) * 38);
      rCtx.fillStyle = rgbCss(rVal, rVal, rVal, 0.16);
      rCtx.beginPath();
      rCtx.arc(cx, cy, rad * 0.7, 0, Math.PI * 2);
      rCtx.fill();
    }

    // Subtle control joints
    cCtx.strokeStyle = rgbCss(accent[0] * 0.85, accent[1] * 0.85, accent[2] * 0.85, 0.55);
    cCtx.lineWidth = 2;
    cCtx.beginPath();
    cCtx.moveTo(0, TEX_SIZE / 2);
    cCtx.lineTo(TEX_SIZE, TEX_SIZE / 2);
    cCtx.moveTo(TEX_SIZE / 2, 0);
    cCtx.lineTo(TEX_SIZE / 2, TEX_SIZE);
    cCtx.stroke();

    bCtx.strokeStyle = 'rgb(96,96,96)';
    bCtx.lineWidth = 2;
    bCtx.strokeRect(0, 0, TEX_SIZE / 2, TEX_SIZE / 2);
  } else if (spec.pattern === 'slate') {
    const rows = 4;
    const cols = 2;
    const rowH = TEX_SIZE / rows;
    const colW = TEX_SIZE / cols;
    for (let r = 0; r < rows; r++) {
      const stagger = (r % 2) * (colW * 0.5);
      for (let c = -1; c <= cols; c++) {
        const x = c * colW + stagger;
        const y = r * rowH;
        const tone = (rand() - 0.5) * 18;
        const sCol = shadeRgb(base, tone);
        cCtx.fillStyle = rgbCss(sCol[0], sCol[1], sCol[2]);
        cCtx.fillRect(x, y, colW, rowH);

        // Cleft stone layers
        for (let k = 0; k < 14; k++) {
          const px = x + rand() * colW;
          const py = y + rand() * rowH;
          const rw = 18 + rand() * 55;
          const rh = 6 + rand() * 20;
          cCtx.fillStyle = rgbCss(accent[0], accent[1], accent[2], 0.14);
          cCtx.fillRect(px, py, rw, rh);
          bCtx.fillStyle = rand() > 0.5 ? 'rgb(152,152,152)' : 'rgb(118,118,118)';
          bCtx.fillRect(px, py, rw, rh);
        }

        cCtx.strokeStyle = rgbCss(accent[0] * 0.7, accent[1] * 0.7, accent[2] * 0.7, 0.9);
        cCtx.lineWidth = 3;
        cCtx.strokeRect(x, y, colW, rowH);

        bCtx.strokeStyle = 'rgb(70,70,70)';
        bCtx.lineWidth = 3;
        bCtx.strokeRect(x, y, colW, rowH);
      }
    }
  } else if (spec.pattern === 'weave') {
    cCtx.fillStyle = rgbCss(base[0], base[1], base[2]);
    cCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
    const cell = 8;
    for (let y = 0; y < TEX_SIZE; y += cell) {
      for (let x = 0; x < TEX_SIZE; x += cell) {
        const checker = ((x + y) / cell) % 2 === 0;
        const col = checker ? shadeRgb(base, 6) : accent;
        cCtx.fillStyle = rgbCss(col[0], col[1], col[2], 0.48);
        cCtx.fillRect(x + 1, y + 1, cell - 2, cell - 2);
        bCtx.fillStyle = checker ? 'rgb(148,148,148)' : 'rgb(114,114,114)';
        bCtx.fillRect(x + 1, y + 1, cell - 2, cell - 2);
      }
    }
  } else {
    // 'deck' — slatted ash deck boards with ventilation shadow gap
    const slats = 8;
    const slatH = TEX_SIZE / slats;
    for (let r = 0; r < slats; r++) {
      const y = r * slatH;
      const tone = (rand() - 0.5) * 16;
      const dCol = shadeRgb(base, tone);
      cCtx.fillStyle = rgbCss(dCol[0], dCol[1], dCol[2]);
      cCtx.fillRect(0, y, TEX_SIZE, slatH - 4);
      drawWoodGrain(cCtx, 0, y, TEX_SIZE, slatH - 4, dCol, accent, rand, true);

      // Dark air gap between deck slats
      cCtx.fillStyle = 'rgb(42,34,26)';
      cCtx.fillRect(0, y + slatH - 4, TEX_SIZE, 4);
      bCtx.fillStyle = 'rgb(40,40,40)';
      bCtx.fillRect(0, y + slatH - 4, TEX_SIZE, 4);
      rCtx.fillStyle = 'rgb(245,245,245)';
      rCtx.fillRect(0, y + slatH - 4, TEX_SIZE, 4);
    }
  }

  return { colorCanvas, roughCanvas, bumpCanvas };
}

function toRepeatingTexture(
  canvas: HTMLCanvasElement,
  isColor: boolean,
  repeatPerMeter: number,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatPerMeter, repeatPerMeter);
  tex.anisotropy = 4;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Returns cached 512x512 seamless repeating CanvasTextures for any FloorMaterialId.
 * UVs on extruded room slabs are in meters, so repeat = 0.55 maps one tile to ~1.82m.
 */
export function getFloorTextureSet(id: FloorMaterialId): MaterialTextureSet {
  const existing = floorCache.get(id);
  if (existing) return existing;

  const { colorCanvas, roughCanvas, bumpCanvas } = generateFloorCanvases(id);
  const repeat = id === 'carpet' ? 1.2 : 0.55;
  const set: MaterialTextureSet = {
    colorMap: toRepeatingTexture(colorCanvas, true, repeat),
    roughnessMap: toRepeatingTexture(roughCanvas, false, repeat),
    bumpMap: toRepeatingTexture(bumpCanvas, false, repeat),
  };
  floorCache.set(id, set);
  return set;
}

/**
 * Subtle warm architectural plaster texture for walls.
 */
export function getWallTextureSet(): MaterialTextureSet {
  if (wallCache) return wallCache;

  const rand = mulberry32(4207);
  const { colorCanvas, roughCanvas, bumpCanvas, cCtx, rCtx, bCtx } = createCanvasPair();

  cCtx.fillStyle = '#f3f0e8';
  cCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  fillGray(rCtx, 212);
  fillGray(bCtx, 128);

  // Fine mineral plaster stipple and subtle troweled variance
  for (let i = 0; i < 65; i++) {
    const cx = rand() * TEX_SIZE;
    const cy = rand() * TEX_SIZE;
    const rad = 22 + rand() * 56;
    const g = cCtx.createRadialGradient(cx, cy, 2, cx, cy, rad);
    const v = rand() > 0.5 ? 248 : 235;
    g.addColorStop(0, rgbCss(v, v - 3, v - 9, 0.18));
    g.addColorStop(1, rgbCss(v, v - 3, v - 9, 0));
    cCtx.fillStyle = g;
    cCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  }

  for (let i = 0; i < 1400; i++) {
    const x = rand() * TEX_SIZE;
    const y = rand() * TEX_SIZE;
    const bVal = 116 + Math.round(rand() * 24);
    bCtx.fillStyle = rgbCss(bVal, bVal, bVal, 0.45);
    bCtx.fillRect(x, y, 2, 2);
  }

  wallCache = {
    colorMap: toRepeatingTexture(colorCanvas, true, 0.5),
    roughnessMap: toRepeatingTexture(roughCanvas, false, 0.5),
    bumpMap: toRepeatingTexture(bumpCanvas, false, 0.5),
  };
  return wallCache;
}

/** Dispose all cached procedural textures cleanly. */
export function disposeTextures(): void {
  for (const set of floorCache.values()) {
    set.colorMap.dispose();
    set.roughnessMap.dispose();
    set.bumpMap.dispose();
  }
  floorCache.clear();

  if (wallCache) {
    wallCache.colorMap.dispose();
    wallCache.roughnessMap.dispose();
    wallCache.bumpMap.dispose();
    wallCache = null;
  }
}
