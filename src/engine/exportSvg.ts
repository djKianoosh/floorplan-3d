import { getFurnitureSpec } from '../catalog/furniture';
import { getMaterialSpec } from '../catalog/materials';
import {
  ZONE_LABELS,
  type FurnitureCatalogId,
  type FurnitureItem,
  type Opening,
  type PlinthPlan,
  type Point2D,
  type RoomZone,
  type UnitSystem,
  type WallSegment,
} from '../schema/plan';
import {
  computeWallPolygon,
  openingSwingArcPath,
  openingWorldEndpoints,
  planBounds,
  polygonArea,
  polygonCentroid,
  segmentLength,
} from './geometry';
import { formatArea, formatLength, formatShortLength, FT_TO_M } from './units';

export function escapeXml(str: string): string {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const ZONE_SVG_STROKE: Record<RoomZone, string> = {
  public: '#1e4fa3',
  private: '#5a468c',
  service: '#9b6108',
  circulation: '#434d5c',
  exterior: '#21614c',
};

const ZONE_SVG_FILL: Record<RoomZone, string> = {
  public: 'rgba(30, 79, 163, 0.08)',
  private: 'rgba(90, 70, 140, 0.08)',
  service: 'rgba(155, 97, 8, 0.09)',
  circulation: 'rgba(67, 77, 92, 0.07)',
  exterior: 'rgba(33, 97, 76, 0.10)',
};

function fmt(n: number): string {
  return Number.isFinite(n) ? n.toFixed(2) : '0';
}

function renderFurnitureSvgString(
  item: FurnitureItem,
  pxPerM: number,
  tx: (wx: number) => number,
  ty: (wy: number) => number,
): string {
  const spec = getFurnitureSpec(item.catalogId);
  const fill = escapeXml(item.color ?? spec.defaultColor);
  const cx = tx(item.x);
  const cy = ty(item.y);
  const w = item.widthM * pxPerM;
  const d = item.depthM * pxPerM;
  const hw = w / 2;
  const hd = d / 2;
  const sw = Math.max(0.8, 0.018 * pxPerM);
  const thin = sw * 0.72;
  const stroke = '#1a2433';

  const body = furnitureBodySvg(item.catalogId, w, d, hw, hd, fill, stroke, sw, thin);
  const label = item.label
    ? `<text x="0" y="${fmt(hd + 10)}" text-anchor="middle" font-family="ui-sans-serif, system-ui, sans-serif" font-size="8.5" fill="#434d5c">${escapeXml(item.label)}</text>`
    : '';

  return `<g transform="translate(${fmt(cx)}, ${fmt(cy)}) rotate(${fmt(-item.rotationDeg)})">${body}${label}</g>`;
}

function furnitureBodySvg(
  id: FurnitureCatalogId,
  w: number,
  d: number,
  hw: number,
  hd: number,
  fill: string,
  stroke: string,
  sw: number,
  thin: number,
): string {
  switch (id) {
    case 'sofa-3seat': {
      const armW = Math.min(w * 0.1, hw * 0.28);
      const backD = Math.min(d * 0.24, hd * 0.45);
      const cw = (w - armW * 2) / 3;
      return [
        `<rect x="${fmt(-hw)}" y="${fmt(-hd)}" width="${fmt(w)}" height="${fmt(d)}" rx="2" fill="${fill}" fill-opacity="0.28" stroke="${stroke}" stroke-width="${fmt(sw)}"/>`,
        `<rect x="${fmt(-hw)}" y="${fmt(-hd)}" width="${fmt(w)}" height="${fmt(backD)}" fill="${fill}" fill-opacity="0.46" stroke="${stroke}" stroke-width="${fmt(thin)}"/>`,
        `<line x1="${fmt(-hw + armW + cw)}" y1="${fmt(-hd + backD)}" x2="${fmt(-hw + armW + cw)}" y2="${fmt(hd)}" stroke="${stroke}" stroke-width="${fmt(thin)}"/>`,
        `<line x1="${fmt(-hw + armW + cw * 2)}" y1="${fmt(-hd + backD)}" x2="${fmt(-hw + armW + cw * 2)}" y2="${fmt(hd)}" stroke="${stroke}" stroke-width="${fmt(thin)}"/>`,
      ].join('');
    }
    case 'sofa-sectional': {
      const seatD = d * 0.56;
      const chaiseW = w * 0.36;
      const cx = hw - chaiseW;
      const path = `M ${fmt(-hw)} ${fmt(-hd)} L ${fmt(hw)} ${fmt(-hd)} L ${fmt(hw)} ${fmt(hd)} L ${fmt(cx)} ${fmt(hd)} L ${fmt(cx)} ${fmt(-hd + seatD)} L ${fmt(-hw)} ${fmt(-hd + seatD)} Z`;
      return `<path d="${path}" fill="${fill}" fill-opacity="0.28" stroke="${stroke}" stroke-width="${fmt(sw)}" stroke-linejoin="round"/>`;
    }
    case 'side-table':
    case 'floor-lamp':
    case 'water-heater': {
      const r = Math.min(hw, hd);
      return `<circle cx="0" cy="0" r="${fmt(r)}" fill="${fill}" fill-opacity="0.28" stroke="${stroke}" stroke-width="${fmt(sw)}"/><circle cx="0" cy="0" r="${fmt(r * 0.55)}" fill="none" stroke="${stroke}" stroke-width="${fmt(thin)}"/>`;
    }
    case 'planter-large':
    case 'planter-small': {
      const r = Math.min(hw, hd);
      const leaves = Array.from({ length: 6 }, (_, i) => {
        const deg = i * 60;
        return `<ellipse cx="0" cy="${fmt(-r * 0.45)}" rx="${fmt(r * 0.14)}" ry="${fmt(r * 0.35)}" transform="rotate(${deg})" fill="${fill}" fill-opacity="0.45" stroke="${stroke}" stroke-width="${fmt(thin)}"/>`;
      }).join('');
      return `<circle cx="0" cy="0" r="${fmt(r)}" fill="${fill}" fill-opacity="0.22" stroke="${stroke}" stroke-width="${fmt(sw)}"/>${leaves}`;
    }
    case 'bed-king':
    case 'bed-queen':
    case 'bed-twin': {
      const headD = Math.min(d * 0.08, 6);
      const pCount = id === 'bed-twin' ? 1 : 2;
      const pW = pCount === 1 ? w * 0.65 : w * 0.38;
      const pD = d * 0.2;
      const pillows =
        pCount === 1
          ? `<rect x="${fmt(-pW / 2)}" y="${fmt(-hd + headD + 3)}" width="${fmt(pW)}" height="${fmt(pD)}" rx="2" fill="#ffffff" stroke="${stroke}" stroke-width="${fmt(thin)}"/>`
          : `<rect x="${fmt(-hw + w * 0.07)}" y="${fmt(-hd + headD + 3)}" width="${fmt(pW)}" height="${fmt(pD)}" rx="2" fill="#ffffff" stroke="${stroke}" stroke-width="${fmt(thin)}"/><rect x="${fmt(hw - w * 0.07 - pW)}" y="${fmt(-hd + headD + 3)}" width="${fmt(pW)}" height="${fmt(pD)}" rx="2" fill="#ffffff" stroke="${stroke}" stroke-width="${fmt(thin)}"/>`;
      return [
        `<rect x="${fmt(-hw)}" y="${fmt(-hd)}" width="${fmt(w)}" height="${fmt(d)}" rx="2" fill="${fill}" fill-opacity="0.22" stroke="${stroke}" stroke-width="${fmt(sw)}"/>`,
        `<rect x="${fmt(-hw)}" y="${fmt(-hd)}" width="${fmt(w)}" height="${fmt(headD)}" fill="${fill}" fill-opacity="0.55" stroke="${stroke}" stroke-width="${fmt(thin)}"/>`,
        pillows,
        `<line x1="${fmt(-hw)}" y1="${fmt(-hd + headD + pD + 8)}" x2="${fmt(hw)}" y2="${fmt(-hd + headD + pD + 8)}" stroke="${stroke}" stroke-width="${fmt(thin)}"/>`,
      ].join('');
    }
    case 'toilet': {
      const tankD = d * 0.3;
      const rx = w * 0.42;
      const ry = (d - tankD) * 0.48;
      return `<rect x="${fmt(-hw)}" y="${fmt(-hd)}" width="${fmt(w)}" height="${fmt(tankD)}" rx="1.5" fill="#ffffff" stroke="${stroke}" stroke-width="${fmt(sw)}"/><ellipse cx="0" cy="${fmt(-hd + tankD + ry)}" rx="${fmt(rx)}" ry="${fmt(ry)}" fill="#ffffff" stroke="${stroke}" stroke-width="${fmt(sw)}"/>`;
    }
    case 'shower-stall': {
      return [
        `<rect x="${fmt(-hw)}" y="${fmt(-hd)}" width="${fmt(w)}" height="${fmt(d)}" fill="${fill}" fill-opacity="0.22" stroke="${stroke}" stroke-width="${fmt(sw)}"/>`,
        `<line x1="${fmt(-hw)}" y1="${fmt(-hd)}" x2="${fmt(hw)}" y2="${fmt(hd)}" stroke="${stroke}" stroke-width="${fmt(thin)}" stroke-opacity="0.65"/>`,
        `<line x1="${fmt(hw)}" y1="${fmt(-hd)}" x2="${fmt(-hw)}" y2="${fmt(hd)}" stroke="${stroke}" stroke-width="${fmt(thin)}" stroke-opacity="0.65"/>`,
        `<circle cx="0" cy="0" r="${fmt(Math.min(w, d) * 0.07)}" fill="#ffffff" stroke="${stroke}" stroke-width="${fmt(thin)}"/>`,
      ].join('');
    }
    case 'bathtub': {
      const pad = Math.min(w, d) * 0.1;
      return `<rect x="${fmt(-hw)}" y="${fmt(-hd)}" width="${fmt(w)}" height="${fmt(d)}" rx="3" fill="#ffffff" stroke="${stroke}" stroke-width="${fmt(sw)}"/><rect x="${fmt(-hw + pad)}" y="${fmt(-hd + pad)}" width="${fmt(w - pad * 2)}" height="${fmt(d - pad * 2)}" rx="${fmt(Math.min(w, d) * 0.25)}" fill="${fill}" fill-opacity="0.24" stroke="${stroke}" stroke-width="${fmt(thin)}"/>`;
    }
    case 'range-stove': {
      const bx = w * 0.22;
      const by = d * 0.22;
      const r = Math.min(w, d) * 0.14;
      return [
        `<rect x="${fmt(-hw)}" y="${fmt(-hd)}" width="${fmt(w)}" height="${fmt(d)}" fill="${fill}" fill-opacity="0.28" stroke="${stroke}" stroke-width="${fmt(sw)}"/>`,
        `<circle cx="${fmt(-bx)}" cy="${fmt(-by)}" r="${fmt(r)}" fill="none" stroke="${stroke}" stroke-width="${fmt(thin)}"/>`,
        `<circle cx="${fmt(bx)}" cy="${fmt(-by)}" r="${fmt(r * 0.85)}" fill="none" stroke="${stroke}" stroke-width="${fmt(thin)}"/>`,
        `<circle cx="${fmt(-bx)}" cy="${fmt(by)}" r="${fmt(r * 0.85)}" fill="none" stroke="${stroke}" stroke-width="${fmt(thin)}"/>`,
        `<circle cx="${fmt(bx)}" cy="${fmt(by)}" r="${fmt(r)}" fill="none" stroke="${stroke}" stroke-width="${fmt(thin)}"/>`,
      ].join('');
    }
    case 'sink-unit':
    case 'bath-vanity': {
      const bw = w * 0.65;
      const bd = d * 0.6;
      return [
        `<rect x="${fmt(-hw)}" y="${fmt(-hd)}" width="${fmt(w)}" height="${fmt(d)}" fill="${fill}" fill-opacity="0.24" stroke="${stroke}" stroke-width="${fmt(sw)}"/>`,
        `<rect x="${fmt(-bw / 2)}" y="${fmt(-bd / 2)}" width="${fmt(bw)}" height="${fmt(bd)}" rx="2.5" fill="#ffffff" stroke="${stroke}" stroke-width="${fmt(thin)}"/>`,
        `<circle cx="0" cy="0" r="${fmt(Math.min(w, d) * 0.05)}" fill="none" stroke="${stroke}" stroke-width="${fmt(thin)}"/>`,
      ].join('');
    }
    case 'desk-l': {
      const armD = d * 0.48;
      const retW = w * 0.45;
      const path = `M ${fmt(-hw)} ${fmt(-hd)} L ${fmt(hw)} ${fmt(-hd)} L ${fmt(hw)} ${fmt(hd)} L ${fmt(hw - retW)} ${fmt(hd)} L ${fmt(hw - retW)} ${fmt(-hd + armD)} L ${fmt(-hw)} ${fmt(-hd + armD)} Z`;
      return `<path d="${path}" fill="${fill}" fill-opacity="0.25" stroke="${stroke}" stroke-width="${fmt(sw)}"/>`;
    }
    case 'rug-rect': {
      return `<rect x="${fmt(-hw)}" y="${fmt(-hd)}" width="${fmt(w)}" height="${fmt(d)}" fill="${fill}" fill-opacity="0.16" stroke="${stroke}" stroke-width="${fmt(thin)}" stroke-dasharray="4 3"/>`;
    }
    default: {
      return `<rect x="${fmt(-hw)}" y="${fmt(-hd)}" width="${fmt(w)}" height="${fmt(d)}" rx="1.5" fill="${fill}" fill-opacity="0.26" stroke="${stroke}" stroke-width="${fmt(sw)}"/>`;
    }
  }
}

function clusterCoords(values: number[], tol = 0.2): number[] {
  const sorted = values.slice().sort((a, b) => a - b);
  const out: number[] = [];
  for (const v of sorted) {
    if (out.length === 0 || Math.abs(v - out[out.length - 1]!) > tol) {
      out.push(v);
    }
  }
  return out;
}

function extractGridAxes(plan: PlinthPlan): { xs: number[]; ys: number[] } {
  const rawX: number[] = [];
  const rawY: number[] = [];

  for (const w of plan.walls) {
    if (Math.abs(w.start[0] - w.end[0]) < 0.05) {
      rawX.push(w.start[0]);
    }
    if (Math.abs(w.start[1] - w.end[1]) < 0.05) {
      rawY.push(w.start[1]);
    }
  }

  const b = planBounds(plan);
  if (rawX.length === 0) rawX.push(b.minX, b.maxX);
  if (rawY.length === 0) rawY.push(b.minY, b.maxY);

  return {
    xs: clusterCoords(rawX, 0.35).slice(0, 14),
    ys: clusterCoords(rawY, 0.35).slice(0, 14),
  };
}

function renderOpeningSvg(
  wall: WallSegment,
  opening: Opening,
  pxPerM: number,
  tx: (wx: number) => number,
  ty: (wy: number) => number,
): string {
  const { start, end, dir, normal } = openingWorldEndpoints(wall, opening);
  const sx = tx(start[0]);
  const sy = ty(start[1]);
  const ex = tx(end[0]);
  const ey = ty(end[1]);
  const gapW = Math.max(2, wall.thicknessM * pxPerM + 2);

  // Clear host wall along opening span
  const clearLine = `<line x1="${fmt(sx)}" y1="${fmt(sy)}" x2="${fmt(ex)}" y2="${fmt(ey)}" stroke="#fbfaf7" stroke-width="${fmt(gapW)}" stroke-linecap="butt"/>`;

  if (opening.kind === 'window') {
    const off = wall.thicknessM * 0.24 * pxPerM;
    const nx = normal[0] * off;
    const ny = normal[1] * off;
    return [
      clearLine,
      `<line x1="${fmt(sx)}" y1="${fmt(sy)}" x2="${fmt(ex)}" y2="${fmt(ey)}" stroke="#1e4fa3" stroke-width="1.4"/>`,
      `<line x1="${fmt(sx + nx)}" y1="${fmt(sy + ny)}" x2="${fmt(ex + nx)}" y2="${fmt(ey + ny)}" stroke="#1e4fa3" stroke-width="1.2"/>`,
      `<line x1="${fmt(sx - nx)}" y1="${fmt(sy - ny)}" x2="${fmt(ex - nx)}" y2="${fmt(ey - ny)}" stroke="#1e4fa3" stroke-width="1.2"/>`,
    ].join('');
  }

  if (opening.kind === 'archway') {
    const halfT = (wall.thicknessM / 2) * pxPerM;
    const nx = normal[0] * halfT;
    const ny = normal[1] * halfT;
    return [
      clearLine,
      `<line x1="${fmt(sx)}" y1="${fmt(sy)}" x2="${fmt(ex)}" y2="${fmt(ey)}" stroke="#455163" stroke-width="1.1" stroke-dasharray="4 3"/>`,
      `<line x1="${fmt(sx - nx)}" y1="${fmt(sy - ny)}" x2="${fmt(sx + nx)}" y2="${fmt(sy + ny)}" stroke="#1a2433" stroke-width="1.5"/>`,
      `<line x1="${fmt(ex - nx)}" y1="${fmt(ey - ny)}" x2="${fmt(ex + nx)}" y2="${fmt(ey + ny)}" stroke="#1a2433" stroke-width="1.5"/>`,
    ].join('');
  }

  if (opening.kind === 'sliding-door') {
    const mx = (sx + ex) / 2;
    const my = (sy + ey) / 2;
    const off = Math.max(1.5, wall.thicknessM * 0.18 * pxPerM);
    const nx = normal[0] * off;
    const ny = normal[1] * off;
    const overlapX = dir[0] * 4;
    const overlapY = dir[1] * 4;
    return [
      clearLine,
      `<line x1="${fmt(sx + nx)}" y1="${fmt(sy + ny)}" x2="${fmt(mx + overlapX + nx)}" y2="${fmt(my + overlapY + ny)}" stroke="#171d26" stroke-width="2.2"/>`,
      `<line x1="${fmt(mx - overlapX - nx)}" y1="${fmt(my - overlapY - ny)}" x2="${fmt(ex - nx)}" y2="${fmt(ey - ny)}" stroke="#1e4fa3" stroke-width="2.2"/>`,
    ].join('');
  }

  // Hinged door
  const arcInfo = openingSwingArcPath(wall, opening);
  if (!arcInfo) return clearLine;

  const hx = tx(arcInfo.hinge[0]);
  const hy = ty(arcInfo.hinge[1]);
  const cx = tx(arcInfo.closedEnd[0]);
  const cy = ty(arcInfo.closedEnd[1]);
  const ox = tx(arcInfo.openEnd[0]);
  const oy = ty(arcInfo.openEnd[1]);
  const rPx = opening.widthM * pxPerM;

  if (opening.swing === 'double') {
    const rHalf = rPx / 2;
    const mx = (sx + ex) / 2;
    const my = (sy + ey) / 2;
    const openA: Point2D = [
      tx(start[0] + normal[0] * (opening.widthM / 2)),
      ty(start[1] + normal[1] * (opening.widthM / 2)),
    ];
    const openB: Point2D = [
      tx(end[0] + normal[0] * (opening.widthM / 2)),
      ty(end[1] + normal[1] * (opening.widthM / 2)),
    ];
    return [
      clearLine,
      `<line x1="${fmt(sx)}" y1="${fmt(sy)}" x2="${fmt(openA[0])}" y2="${fmt(openA[1])}" stroke="#171d26" stroke-width="1.8"/>`,
      `<line x1="${fmt(ex)}" y1="${fmt(ey)}" x2="${fmt(openB[0])}" y2="${fmt(openB[1])}" stroke="#171d26" stroke-width="1.8"/>`,
      `<path d="M ${fmt(mx)} ${fmt(my)} A ${fmt(rHalf)} ${fmt(rHalf)} 0 0 ${arcInfo.sweepFlag} ${fmt(openA[0])} ${fmt(openA[1])}" fill="none" stroke="#171d26" stroke-width="1" stroke-dasharray="3 2.5"/>`,
      `<path d="M ${fmt(mx)} ${fmt(my)} A ${fmt(rHalf)} ${fmt(rHalf)} 0 0 ${arcInfo.sweepFlag === 1 ? 0 : 1} ${fmt(openB[0])} ${fmt(openB[1])}" fill="none" stroke="#171d26" stroke-width="1" stroke-dasharray="3 2.5"/>`,
    ].join('');
  }

  return [
    clearLine,
    `<line x1="${fmt(hx)}" y1="${fmt(hy)}" x2="${fmt(ox)}" y2="${fmt(oy)}" stroke="#171d26" stroke-width="2" stroke-linecap="round"/>`,
    `<path d="M ${fmt(cx)} ${fmt(cy)} A ${fmt(rPx)} ${fmt(rPx)} 0 0 ${arcInfo.sweepFlag} ${fmt(ox)} ${fmt(oy)}" fill="none" stroke="#171d26" stroke-width="1" stroke-dasharray="3 2.5"/>`,
  ].join('');
}

/**
 * Generate a standalone, XML-safe Bauhaus Catalogue architectural SVG drawing (`1400×900`).
 */
export function exportPlanToSvg(plan: PlinthPlan, units: UnitSystem): string {
  const W = 1400;
  const H = 900;
  const drawX = 88;
  const drawY = 78;
  const drawW = 1236;
  const drawH = 680;

  const bounds = planBounds(plan);
  const worldPad = 1.6;
  const paddedW = Math.max(2, bounds.width + worldPad * 2);
  const paddedH = Math.max(2, bounds.height + worldPad * 2);
  const pxPerM = Math.min(drawW / paddedW, drawH / paddedH);

  const worldCenterX = bounds.minX + bounds.width / 2;
  const worldCenterY = bounds.minY + bounds.height / 2;
  const svgCenterX = drawX + drawW / 2;
  const svgCenterY = drawY + drawH / 2;

  const tx = (wx: number) => svgCenterX + (wx - worldCenterX) * pxPerM;
  const ty = (wy: number) => svgCenterY + (wy - worldCenterY) * pxPerM;

  // Grid lines
  const gridStep = plan.meta.gridModuleM || 0.4064;
  const gMinX = Math.floor((bounds.minX - worldPad) / gridStep) * gridStep;
  const gMaxX = Math.ceil((bounds.maxX + worldPad) / gridStep) * gridStep;
  const gMinY = Math.floor((bounds.minY - worldPad) / gridStep) * gridStep;
  const gMaxY = Math.ceil((bounds.maxY + worldPad) / gridStep) * gridStep;

  const gridLines: string[] = [];
  for (let gx = gMinX, count = 0; gx <= gMaxX + 1e-6 && count < 180; gx += gridStep, count++) {
    const sx = tx(gx);
    if (sx < drawX || sx > drawX + drawW) continue;
    const major = count % 4 === 0;
    gridLines.push(
      `<line x1="${fmt(sx)}" y1="${drawY}" x2="${fmt(sx)}" y2="${drawY + drawH}" stroke="${major ? '#d4d0c5' : '#eae7de'}" stroke-width="${major ? 0.8 : 0.45}"/>`,
    );
  }
  for (let gy = gMinY, count = 0; gy <= gMaxY + 1e-6 && count < 180; gy += gridStep, count++) {
    const sy = ty(gy);
    if (sy < drawY || sy > drawY + drawH) continue;
    const major = count % 4 === 0;
    gridLines.push(
      `<line x1="${drawX}" y1="${fmt(sy)}" x2="${drawX + drawW}" y2="${fmt(sy)}" stroke="${major ? '#d4d0c5' : '#eae7de'}" stroke-width="${major ? 0.8 : 0.45}"/>`,
    );
  }

  // Structural Grid Bubbles (A, B, C... & 1, 2, 3...)
  const axes = extractGridAxes(plan);
  const gridBubbles: string[] = [];
  axes.xs.forEach((wx, idx) => {
    const sx = tx(wx);
    const label = String.fromCharCode(65 + idx);
    gridBubbles.push(
      `<line x1="${fmt(sx)}" y1="${drawY - 12}" x2="${fmt(sx)}" y2="${drawY + drawH}" stroke="#1e4fa3" stroke-width="0.65" stroke-dasharray="6 4" stroke-opacity="0.35"/>`,
      `<circle cx="${fmt(sx)}" cy="${drawY - 24}" r="11" fill="#fbfaf7" stroke="#1e4fa3" stroke-width="1.2"/>`,
      `<text x="${fmt(sx)}" y="${drawY - 20}" text-anchor="middle" font-family="ui-monospace, monospace" font-size="10.5" font-weight="600" fill="#1e4fa3">${escapeXml(label)}</text>`,
    );
  });
  axes.ys.forEach((wy, idx) => {
    const sy = ty(wy);
    const label = String(idx + 1);
    gridBubbles.push(
      `<line x1="${drawX - 12}" y1="${fmt(sy)}" x2="${drawX + drawW}" y2="${fmt(sy)}" stroke="#1e4fa3" stroke-width="0.65" stroke-dasharray="6 4" stroke-opacity="0.35"/>`,
      `<circle cx="${drawX - 26}" cy="${fmt(sy)}" r="11" fill="#fbfaf7" stroke="#1e4fa3" stroke-width="1.2"/>`,
      `<text x="${drawX - 26}" y="${fmt(sy + 3.8)}" text-anchor="middle" font-family="ui-monospace, monospace" font-size="10.5" font-weight="600" fill="#1e4fa3">${escapeXml(label)}</text>`,
    );
  });

  // Rooms
  const roomElements: string[] = [];
  let totalAreaSqm = 0;
  for (const room of plan.rooms) {
    const area = polygonArea(room.polygon);
    if (room.zone !== 'exterior') totalAreaSqm += area;
    const pts = room.polygon.map(([px, py]) => `${fmt(tx(px))},${fmt(ty(py))}`).join(' ');
    const cent = polygonCentroid(room.polygon);
    const cx = tx(cent[0]);
    const cy = ty(cent[1]);
    const mat = getMaterialSpec(room.floorMaterial);
    const zoneStroke = ZONE_SVG_STROKE[room.zone];
    const zoneFill = ZONE_SVG_FILL[room.zone];

    roomElements.push(
      `<polygon points="${pts}" fill="${zoneFill}" stroke="${zoneStroke}" stroke-width="1" stroke-opacity="0.5"/>`,
      `<text x="${fmt(cx)}" y="${fmt(cy - 6)}" text-anchor="middle" font-family="ui-sans-serif, system-ui, sans-serif" font-size="11.5" font-weight="600" fill="#171d26">${escapeXml(room.name)}</text>`,
      `<text x="${fmt(cx)}" y="${fmt(cy + 9)}" text-anchor="middle" font-family="ui-monospace, monospace" font-size="9.5" fill="#434d5c">${escapeXml(formatArea(area, units))} · ${escapeXml(mat.shortName)}</text>`,
      room.fflOffsetM !== 0
        ? `<text x="${fmt(cx)}" y="${fmt(cy + 21)}" text-anchor="middle" font-family="ui-monospace, monospace" font-size="8.5" fill="${zoneStroke}">FFL ${escapeXml(formatLength(room.fflOffsetM, units, { compact: true }))}</text>`
        : '',
    );
  }

  // Exterior Dimension Chains
  const dimElements: string[] = [];
  if (plan.walls.length > 0 || plan.rooms.length > 0) {
    const bx1 = tx(bounds.minX);
    const bx2 = tx(bounds.maxX);
    const by1 = ty(bounds.minY);
    const by2 = ty(bounds.maxY);
    const topDimY = by1 - 22;
    const leftDimX = bx1 - 22;

    dimElements.push(
      `<line x1="${fmt(bx1)}" y1="${fmt(topDimY)}" x2="${fmt(bx2)}" y2="${fmt(topDimY)}" stroke="#1a2433" stroke-width="1"/>`,
      `<line x1="${fmt(bx1)}" y1="${fmt(topDimY - 5)}" x2="${fmt(bx1)}" y2="${fmt(topDimY + 5)}" stroke="#1a2433" stroke-width="1.2"/>`,
      `<line x1="${fmt(bx2)}" y1="${fmt(topDimY - 5)}" x2="${fmt(bx2)}" y2="${fmt(topDimY + 5)}" stroke="#1a2433" stroke-width="1.2"/>`,
      `<rect x="${fmt((bx1 + bx2) / 2 - 34)}" y="${fmt(topDimY - 9)}" width="68" height="16" rx="2" fill="#fbfaf7"/>`,
      `<text x="${fmt((bx1 + bx2) / 2)}" y="${fmt(topDimY + 3)}" text-anchor="middle" font-family="ui-monospace, monospace" font-size="9.5" font-weight="600" fill="#1a2433">${escapeXml(formatLength(bounds.width, units))}</text>`,

      `<line x1="${fmt(leftDimX)}" y1="${fmt(by1)}" x2="${fmt(leftDimX)}" y2="${fmt(by2)}" stroke="#1a2433" stroke-width="1"/>`,
      `<line x1="${fmt(leftDimX - 5)}" y1="${fmt(by1)}" x2="${fmt(leftDimX + 5)}" y2="${fmt(by1)}" stroke="#1a2433" stroke-width="1.2"/>`,
      `<line x1="${fmt(leftDimX - 5)}" y1="${fmt(by2)}" x2="${fmt(leftDimX + 5)}" y2="${fmt(by2)}" stroke="#1a2433" stroke-width="1.2"/>`,
      `<g transform="translate(${fmt(leftDimX - 6)}, ${fmt((by1 + by2) / 2)}) rotate(-90)"><rect x="-34" y="-8" width="68" height="15" rx="2" fill="#fbfaf7"/><text x="0" y="3" text-anchor="middle" font-family="ui-monospace, monospace" font-size="9.5" font-weight="600" fill="#1a2433">${escapeXml(formatLength(bounds.height, units))}</text></g>`,
    );
  }

  // Walls
  const wallById = new Map<string, WallSegment>();
  const wallElements: string[] = [];
  for (const wall of plan.walls) {
    wallById.set(wall.id, wall);
    const poly = computeWallPolygon(wall);
    const pts = poly.map(([px, py]) => `${fmt(tx(px))},${fmt(ty(py))}`).join(' ');
    const fill = wall.structural ? '#1a2433' : '#455163';
    const stroke = wall.exterior ? '#1e4fa3' : '#171d26';
    wallElements.push(
      `<polygon points="${pts}" fill="${fill}" stroke="${stroke}" stroke-width="${wall.exterior ? 1.1 : 0.6}"/>`,
    );
  }

  // Openings
  const openingElements: string[] = [];
  for (const op of plan.openings) {
    const host = wallById.get(op.wallId);
    if (!host) continue;
    openingElements.push(renderOpeningSvg(host, op, pxPerM, tx, ty));
  }

  // Furniture
  const furnitureElements = plan.furniture.map((f) =>
    renderFurnitureSvgString(f, pxPerM, tx, ty),
  );

  // Measurements
  const measureElements = (plan.measurements ?? []).map((m) => {
    const x1 = tx(m.start[0]);
    const y1 = ty(m.start[1]);
    const x2 = tx(m.end[0]);
    const y2 = ty(m.end[1]);
    const mx = (x1 + x2) / 2;
    const my = (y1 + y2) / 2;
    const len = segmentLength(m.start, m.end);
    return [
      `<line x1="${fmt(x1)}" y1="${fmt(y1)}" x2="${fmt(x2)}" y2="${fmt(y2)}" stroke="#a86c10" stroke-width="1.4" stroke-dasharray="4 3"/>`,
      `<circle cx="${fmt(x1)}" cy="${fmt(y1)}" r="2.8" fill="#a86c10"/>`,
      `<circle cx="${fmt(x2)}" cy="${fmt(y2)}" r="2.8" fill="#a86c10"/>`,
      `<rect x="${fmt(mx - 28)}" y="${fmt(my - 9)}" width="56" height="15" rx="2" fill="#fcf3e3" stroke="#a86c10" stroke-width="0.8"/>`,
      `<text x="${fmt(mx)}" y="${fmt(my + 2)}" text-anchor="middle" font-family="ui-monospace, monospace" font-size="9" font-weight="600" fill="#9b6108">${escapeXml(formatLength(len, units))}</text>`,
    ].join('');
  });

  // Scale bar (clean metric or imperial bar)
  const scaleStepM = units === 'imperial' ? 4 * FT_TO_M : 1.0;
  const scaleSegCount = 4;
  const totalScaleM = scaleStepM * scaleSegCount;
  const scaleBarPx = totalScaleM * pxPerM;
  const scaleSegPx = scaleBarPx / scaleSegCount;
  const sbX = 48;
  const sbY = 824;
  const scaleRects: string[] = [];
  const scaleLabels: string[] = [];
  for (let i = 0; i < scaleSegCount; i++) {
    scaleRects.push(
      `<rect x="${fmt(sbX + i * scaleSegPx)}" y="${sbY}" width="${fmt(scaleSegPx)}" height="7" fill="${i % 2 === 0 ? '#1a2433' : '#fbfaf7'}" stroke="#1a2433" stroke-width="0.9"/>`,
    );
  }
  for (let i = 0; i <= scaleSegCount; i++) {
    const label =
      i === 0
        ? '0'
        : formatShortLength(i * scaleStepM, units);
    scaleLabels.push(
      `<text x="${fmt(sbX + i * scaleSegPx)}" y="${sbY - 5}" text-anchor="middle" font-family="ui-monospace, monospace" font-size="9" fill="#434d5c">${escapeXml(label)}</text>`,
    );
  }

  // North Arrow
  const naX = 435;
  const naY = 826;
  const northArrow = [
    `<circle cx="${naX}" cy="${naY}" r="20" fill="#fbfaf7" stroke="#1a2433" stroke-width="1.2"/>`,
    `<polygon points="${naX},${naY - 16} ${naX - 6},${naY + 6} ${naX},${naY + 1}" fill="#1a2433"/>`,
    `<polygon points="${naX},${naY - 16} ${naX + 6},${naY + 6} ${naX},${naY + 1}" fill="#fbfaf7" stroke="#1a2433" stroke-width="0.9"/>`,
    `<text x="${naX}" y="${naY + 15}" text-anchor="middle" font-family="ui-monospace, monospace" font-size="8.5" font-weight="700" fill="#1e4fa3">N</text>`,
  ].join('');

  // Zone Legend
  const zoneLegend = (Object.keys(ZONE_LABELS) as RoomZone[])
    .map((z, idx) => {
      const lx = 490 + idx * 90;
      return `<rect x="${lx}" y="814" width="10" height="10" rx="1.5" fill="${ZONE_SVG_FILL[z]}" stroke="${ZONE_SVG_STROKE[z]}" stroke-width="1.2"/><text x="${lx + 15}" y="823" font-family="ui-sans-serif, system-ui, sans-serif" font-size="10" fill="#434d5c">${escapeXml(ZONE_LABELS[z])}</text>`;
    })
    .join('');

  // Title Block
  const formattedArea = formatArea(totalAreaSqm, units);
  const updatedStr = (plan.meta.updatedAt || new Date().toISOString()).slice(0, 10);
  const titleBlock = [
    `<rect x="950" y="784" width="424" height="88" fill="#f6f5f1" stroke="#1a2433" stroke-width="1.4"/>`,
    `<line x1="950" y1="818" x2="1374" y2="818" stroke="#1a2433" stroke-width="0.9"/>`,
    `<line x1="1185" y1="818" x2="1185" y2="872" stroke="#1a2433" stroke-width="0.9"/>`,
    `<text x="964" y="806" font-family="ui-sans-serif, system-ui, sans-serif" font-size="14" font-weight="700" fill="#171d26">${escapeXml(plan.meta.name)}</text>`,
    `<text x="1360" y="805" text-anchor="end" font-family="ui-monospace, monospace" font-size="10" font-weight="600" fill="#1e4fa3">PLINTH CAD</text>`,
    `<text x="964" y="838" font-family="ui-monospace, monospace" font-size="10" fill="#434d5c">NET AREA: ${escapeXml(formattedArea)}</text>`,
    `<text x="964" y="857" font-family="ui-monospace, monospace" font-size="9.5" fill="#616b7a">${plan.rooms.length} ROOMS · ${plan.walls.length} WALLS · ${plan.furniture.length} ITEMS</text>`,
    `<text x="1198" y="838" font-family="ui-monospace, monospace" font-size="9.5" fill="#434d5c">UNITS: ${escapeXml(units.toUpperCase())}</text>`,
    `<text x="1198" y="857" font-family="ui-monospace, monospace" font-size="9.5" fill="#616b7a">REV: ${escapeXml(updatedStr)}</text>`,
  ].join('');

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">`,
    `<rect x="0" y="0" width="${W}" height="${H}" fill="#fbfaf7"/>`,
    `<rect x="20" y="20" width="${W - 40}" height="${H - 40}" fill="none" stroke="#1a2433" stroke-width="1.6"/>`,
    `<rect x="${drawX}" y="${drawY}" width="${drawW}" height="${drawH}" fill="#f6f5f1" stroke="#ccc8bc" stroke-width="0.9"/>`,
    `<g id="grid">${gridLines.join('')}</g>`,
    `<g id="structural-axes">${gridBubbles.join('')}</g>`,
    `<g id="rooms">${roomElements.join('')}</g>`,
    `<g id="dimensions">${dimElements.join('')}</g>`,
    `<g id="walls">${wallElements.join('')}</g>`,
    `<g id="openings">${openingElements.join('')}</g>`,
    `<g id="furniture">${furnitureElements.join('')}</g>`,
    `<g id="measurements">${measureElements.join('')}</g>`,
    `<g id="sheet-footer">`,
    `<line x1="20" y1="774" x2="${W - 20}" y2="774" stroke="#1a2433" stroke-width="1.2"/>`,
    ...scaleLabels,
    ...scaleRects,
    `<text x="${sbX}" y="${sbY + 22}" font-family="ui-monospace, monospace" font-size="9" fill="#616b7a">SCALE BAR (${escapeXml(units.toUpperCase())})</text>`,
    northArrow,
    zoneLegend,
    titleBlock,
    `</g>`,
    `</svg>`,
  ].join('\n');
}

export function downloadBlob(
  content: Blob | string,
  filename: string,
  mimeType: string,
): void {
  const blob =
    content instanceof Blob
      ? content
      : new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Render the exported architectural SVG cleanly onto an offscreen HTML5 Canvas
 * and trigger a PNG download with zero external URLs.
 */
export async function exportPlanToPng(
  plan: PlinthPlan,
  units: UnitSystem,
  width = 2800,
  height = 1800,
): Promise<void> {
  const svgString = exportPlanToSvg(plan, units);
  const svgBlob = new Blob([svgString], {
    type: 'image/svg+xml;charset=utf-8',
  });
  const svgUrl = URL.createObjectURL(svgBlob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Failed to rasterize SVG blueprint'));
      image.src = svgUrl;
    });

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');

    ctx.fillStyle = '#fbfaf7';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    const pngBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Failed to encode PNG'))),
        'image/png',
      );
    });

    const slug =
      plan.meta.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'plinth-plan';
    downloadBlob(pngBlob, `${slug}.png`, 'image/png');
  } finally {
    URL.revokeObjectURL(svgUrl);
  }
}
