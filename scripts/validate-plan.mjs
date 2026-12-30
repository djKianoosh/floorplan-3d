#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const MAX_INPUT_CHARS = 2_000_000;
const MAX_NESTING_DEPTH = 20;
const FT_TO_M = 0.3048;
const SNAP_TOL_M = 0.12;
const MIN_WALL_LEN_M = 0.08;
const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export const FLOOR_MATERIAL_IDS = [
  'oak', 'walnut', 'limestone', 'terrazzo', 'concrete',
  'parquet', 'slate', 'carpet', 'decking',
];
export const ROOM_ZONES = ['public', 'private', 'service', 'circulation', 'exterior'];
export const OPENING_KINDS = ['door', 'window', 'sliding-door', 'archway'];
export const OPENING_SWINGS = ['left-in', 'right-in', 'left-out', 'right-out', 'double', 'none'];
export const STAIR_SHAPES = ['straight', 'l-turn', 'u-turn'];
export const FURNITURE_DEFAULTS = {
  'sofa-3seat': [2.1, 0.9, 0.85, '#7b8288'],
  'sofa-sectional': [2.65, 1.65, 0.85, '#6f7782'],
  'armchair': [0.82, 0.84, 0.86, '#9b7b56'],
  'coffee-table': [1.2, 0.6, 0.42, '#6e5c4a'],
  'side-table': [0.48, 0.48, 0.55, '#7a6a58'],
  'media-console': [1.7, 0.44, 0.56, '#48505a'],
  'bookshelf': [1.0, 0.34, 1.95, '#5c5044'],
  'rug-rect': [2.6, 1.8, 0.02, '#c9c1b0'],
  'bed-king': [1.93, 2.03, 1.15, '#8d877b'],
  'bed-queen': [1.53, 2.03, 1.12, '#7e867c'],
  'bed-twin': [0.97, 1.91, 1.05, '#91908a'],
  'nightstand': [0.5, 0.42, 0.58, '#6b6054'],
  'dresser': [1.35, 0.48, 0.86, '#7b6d5e'],
  'wardrobe': [1.6, 0.62, 2.15, '#5c5952'],
  'vanity-table': [1.05, 0.46, 0.76, '#9c8c78'],
  'counter-base': [0.9, 0.62, 0.91, '#8d887c'],
  'counter-corner': [0.92, 0.92, 0.91, '#8d887c'],
  'kitchen-island': [1.9, 0.92, 0.91, '#5f6f68'],
  'sink-unit': [0.82, 0.62, 0.91, '#9ea5a6'],
  'range-stove': [0.76, 0.66, 0.92, '#3f454c'],
  'fridge': [0.82, 0.74, 1.8, '#b5bbc0'],
  'dining-table-6': [1.85, 0.92, 0.75, '#9c7d56'],
  'dining-table-4': [1.3, 0.82, 0.75, '#9c7d56'],
  'toilet': [0.42, 0.68, 0.78, '#e6e4de'],
  'bath-vanity': [0.95, 0.52, 0.86, '#848f96'],
  'shower-stall': [0.95, 0.95, 2.05, '#b3c1c7'],
  'bathtub': [1.68, 0.76, 0.58, '#eae8e2'],
  'linen-cabinet': [0.6, 0.4, 1.9, '#bdb6a8'],
  'washer-dryer': [0.7, 0.72, 1.78, '#cfd2d4'],
  'desk-rect': [1.5, 0.72, 0.74, '#9c805d'],
  'desk-l': [1.65, 1.45, 0.74, '#8f7553'],
  'office-chair': [0.62, 0.62, 1.04, '#3f4752'],
  'filing-cabinet': [0.46, 0.6, 1.3, '#787e85'],
  'floor-lamp': [0.42, 0.42, 1.68, '#3b3f45'],
  'planter-large': [0.56, 0.56, 1.25, '#4c6d56'],
  'planter-small': [0.34, 0.34, 0.55, '#587b62'],
  'water-heater': [0.62, 0.62, 1.68, '#c3c8cb'],
  'battery-wall': [1.1, 0.24, 1.62, '#44505e'],
  'inverter-rack': [0.85, 0.45, 1.75, '#55606e'],
  'cistern-tank': [1.25, 0.85, 1.35, '#6f8794'],
  'entry-bench': [1.1, 0.4, 0.46, '#8d7355'],
  'dining-chair': [0.46, 0.5, 0.84, '#6b6357'],
};
export const FURNITURE_CATALOG_IDS = Object.keys(FURNITURE_DEFAULTS);

const FLOOR_MATERIAL_SET = new Set(FLOOR_MATERIAL_IDS);
const ROOM_ZONE_SET = new Set(ROOM_ZONES);
const OPENING_KIND_SET = new Set(OPENING_KINDS);
const OPENING_SWING_SET = new Set(OPENING_SWINGS);
const STAIR_SHAPE_SET = new Set(STAIR_SHAPES);

const FURNITURE_ALIAS_RULES = [
  [/\bsectional\b|\bl[- ]?sofa\b|\bcorner sofa\b/, 'sofa-sectional'],
  [/\bsofa\b|\bcouch\b|\bloveseat\b|\bsettee\b|\bdaybed\b/, 'sofa-3seat'],
  [/\barmchair\b|\blounge chair\b|\baccent chair\b|\brecliner\b/, 'armchair'],
  [/\bcoffee table\b|\blow table\b/, 'coffee-table'],
  [/\bside table\b|\bend table\b/, 'side-table'],
  [/\bmedia console\b|\btv stand\b|\btv console\b|\bcredenza\b/, 'media-console'],
  [/\bbookshelf\b|\bbookcase\b|\bshelving\b|\bshelf\b/, 'bookshelf'],
  [/\brug\b|\barea rug\b/, 'rug-rect'],
  [/\bking\b/, 'bed-king'],
  [/\bqueen\b|\bdouble bed\b|\bfull bed\b|\bbed\b/, 'bed-queen'],
  [/\btwin\b|\bsingle bed\b/, 'bed-twin'],
  [/\bnightstand\b|\bbedside\b/, 'nightstand'],
  [/\bdresser\b|\bchest of drawers\b/, 'dresser'],
  [/\bwardrobe\b|\barmoire\b|\bcloset\b/, 'wardrobe'],
  [/\bvanity desk\b|\bvanity table\b/, 'vanity-table'],
  [/\bcorner counter\b/, 'counter-corner'],
  [/\bisland\b|\bkitchen island\b/, 'kitchen-island'],
  [/\bsink\b/, 'sink-unit'],
  [/\brange\b|\bstove\b|\bcooktop\b|\boven\b/, 'range-stove'],
  [/\bfridge\b|\brefrigerator\b/, 'fridge'],
  [/\bcounter\b|\bbase cabinet\b|\bkitchenette\b/, 'counter-base'],
  [/\bdining.*6\b|\b6[- ]?seat\b/, 'dining-table-6'],
  [/\bdining.*4\b|\b4[- ]?seat\b|\bdining table\b|\bdining\b|\btable\b/, 'dining-table-4'],
  [/\btoilet\b|\bwc\b|\bwater closet\b/, 'toilet'],
  [/\bbath vanity\b|\bvanity\b|\bwashbasin\b|\blavatory\b/, 'bath-vanity'],
  [/\bshower\b/, 'shower-stall'],
  [/\bbathtub\b|\btub\b/, 'bathtub'],
  [/\blinen\b/, 'linen-cabinet'],
  [/\bwasher\b|\bdryer\b|\blaundry\b/, 'washer-dryer'],
  [/\bl[- ]?desk\b|\bcorner desk\b/, 'desk-l'],
  [/\boffice chair\b|\btask chair\b|\bdesk chair\b/, 'office-chair'],
  [/\bdining chair\b|\bside chair\b|\bchair\b|\bstool\b/, 'dining-chair'],
  [/\bdesk\b|\bworkstation\b/, 'desk-rect'],
  [/\bfiling\b/, 'filing-cabinet'],
  [/\bfloor lamp\b|\blamp\b/, 'floor-lamp'],
  [/\bsmall plant\b|\btable plant\b/, 'planter-small'],
  [/\bplanter\b|\bplant\b/, 'planter-large'],
  [/\bwater heater\b|\bboiler\b/, 'water-heater'],
  [/\bbattery\b|\bpowerwall\b|\bess\b/, 'battery-wall'],
  [/\binverter\b|\bsolar\b/, 'inverter-rack'],
  [/\bcistern\b|\bwater tank\b|\brainwater\b/, 'cistern-tank'],
  [/\bbench\b/, 'entry-bench'],
];

const r3 = (n) => Math.round(n * 1000) / 1000;
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
const segLen = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const asNum = (v) => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return undefined;
};
const sanitizeText = (v, fallback, maxLen) => {
  if (typeof v !== 'string') return fallback;
  const s = v.replace(/[<>]/g, '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, maxLen) : fallback;
};
const sanitizeId = (v, fallback) => {
  if (typeof v !== 'string') return fallback;
  const s = v.trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
  return s || fallback;
};
const sanitizeHex = (v) => {
  if (typeof v !== 'string') return undefined;
  const t = v.trim();
  return HEX_COLOR_RE.test(t) ? t.toLowerCase() : undefined;
};
const uniqueId = (base, used) => {
  let c = base.slice(0, 64);
  if (!used.has(c)) {
    used.add(c);
    return c;
  }
  let i = 2;
  while (used.has(`${base.slice(0, 56)}_${i}`)) i += 1;
  c = `${base.slice(0, 56)}_${i}`;
  used.add(c);
  return c;
};

export function stripDangerousKeys(value, depth = 0, state = { stripped: 0 }) {
  if (depth > MAX_NESTING_DEPTH) {
    return { value: null, stripped: state.stripped, depthExceeded: true };
  }
  if (value === null || typeof value !== 'object') {
    return { value, stripped: state.stripped, depthExceeded: false };
  }
  if (Array.isArray(value)) {
    const out = [];
    for (let i = 0; i < Math.min(value.length, 2000); i++) {
      const res = stripDangerousKeys(value[i], depth + 1, state);
      if (res.depthExceeded) return res;
      out.push(res.value);
    }
    return { value: out, stripped: state.stripped, depthExceeded: false };
  }
  const out = Object.create(null);
  for (const key of Object.keys(value)) {
    if (DANGEROUS_KEYS.has(key)) {
      state.stripped += 1;
      continue;
    }
    const res = stripDangerousKeys(value[key], depth + 1, state);
    if (res.depthExceeded) return res;
    out[key] = res.value;
  }
  return { value: out, stripped: state.stripped, depthExceeded: false };
}

export function extractJsonObject(raw) {
  const tryParse = (str) => {
    try {
      const parsed = JSON.parse(str, (k, v) => (DANGEROUS_KEYS.has(k) ? undefined : v));
      return parsed && typeof parsed === 'object' ? { ok: true, data: parsed } : { ok: false };
    } catch {
      return { ok: false };
    }
  };
  const trimmed = raw.trim();
  let parsedData;
  let extractedFrom = null;

  const direct = tryParse(trimmed);
  if (direct.ok) {
    parsedData = direct.data;
  } else {
    const fenceRe = /```(?:json|JSON)?\s*\r?\n?([\s\S]*?)```/g;
    let m;
    while ((m = fenceRe.exec(trimmed)) !== null) {
      const body = m[1]?.trim();
      if (!body) continue;
      const attempt = tryParse(body);
      if (attempt.ok) {
        parsedData = attempt.data;
        extractedFrom = 'markdown code fence';
        break;
      }
    }
  }

  if (parsedData === undefined) {
    const start = trimmed.indexOf('{');
    if (start !== -1) {
      let depth = 0;
      let inStr = false;
      let esc = false;
      let end = -1;
      for (let i = start; i < trimmed.length; i++) {
        const ch = trimmed[i];
        if (inStr) {
          if (esc) esc = false;
          else if (ch === '\\') esc = true;
          else if (ch === '"') inStr = false;
          continue;
        }
        if (ch === '"') inStr = true;
        else if (ch === '{') depth += 1;
        else if (ch === '}') {
          depth -= 1;
          if (depth === 0) {
            end = i;
            break;
          }
        }
      }
      if (end !== -1) {
        const attempt = tryParse(trimmed.slice(start, end + 1));
        if (attempt.ok) {
          parsedData = attempt.data;
          extractedFrom = 'embedded JSON object';
        }
      }
    }
  }

  if (parsedData === undefined) {
    return { ok: false, error: 'Could not locate a valid JSON object in input.' };
  }

  const rawDangerous = (raw.match(/"(?:__proto__|constructor|prototype)"\s*:/g) || []).length;
  const cleaned = stripDangerousKeys(parsedData);
  if (cleaned.depthExceeded) {
    return { ok: false, error: `JSON nesting depth exceeds limit (${MAX_NESTING_DEPTH}).` };
  }
  return { ok: true, data: cleaned.value, stripped: cleaned.stripped + rawDangerous, extractedFrom };
}

function resolveMaterial(raw, zone) {
  if (typeof raw === 'string') {
    const s = raw.trim().toLowerCase().replace(/[_-]+/g, ' ');
    if (FLOOR_MATERIAL_SET.has(s)) return s;
    if (/deck|patio|veranda|porch|cedar|teak/.test(s)) return 'decking';
    if (/herringbone|parquet|chevron/.test(s)) return 'parquet';
    if (/walnut|espresso|mahogany/.test(s)) return 'walnut';
    if (/oak|wood|hardwood|timber|plank|maple/.test(s)) return 'oak';
    if (/terrazzo|aggregate/.test(s)) return 'terrazzo';
    if (/limestone|travertine|marble|tile|ceramic|stone/.test(s)) return 'limestone';
    if (/slate|basalt|granite/.test(s)) return 'slate';
    if (/concrete|cement|slab/.test(s)) return 'concrete';
    if (/carpet|wool/.test(s)) return 'carpet';
  }
  if (zone === 'exterior') return 'decking';
  if (zone === 'service') return 'limestone';
  return 'oak';
}

function resolveZone(raw, name) {
  if (typeof raw === 'string') {
    const s = raw.trim().toLowerCase();
    if (ROOM_ZONE_SET.has(s)) return s;
    if (/exterior|outdoor|terrace|deck|balcony|patio|porch/.test(s)) return 'exterior';
    if (/private|bed|sleep|master|primary|suite/.test(s)) return 'private';
    if (/service|wet|bath|wc|utility|mech|laundry|pantry|closet|core/.test(s)) return 'service';
    if (/circ|hall|corridor|entry|foyer|stair/.test(s)) return 'circulation';
    if (/public|living|great|dining|kitchen|studio|lounge/.test(s)) return 'public';
  }
  const n = name.toLowerCase();
  if (/terrace|deck|balcony|patio|porch|veranda|courtyard/.test(n)) return 'exterior';
  if (/bed|master|primary|suite|sleeping|guest room/.test(n)) return 'private';
  if (/bath|wc|restroom|toilet|laundry|utility|mech|resilience|cistern|pantry|closet/.test(n)) return 'service';
  if (/hall|corridor|entry|foyer|landing|stair/.test(n)) return 'circulation';
  return 'public';
}

function resolveFurniture(raw) {
  if (typeof raw !== 'string') return null;
  const t = raw.trim().toLowerCase();
  if (!t) return null;
  if (Object.prototype.hasOwnProperty.call(FURNITURE_DEFAULTS, t)) return t;
  const hyphen = t.replace(/[\s_]+/g, '-');
  if (Object.prototype.hasOwnProperty.call(FURNITURE_DEFAULTS, hyphen)) return hyphen;
  const norm = t.replace(/[_-]+/g, ' ');
  for (const [re, id] of FURNITURE_ALIAS_RULES) {
    if (re.test(norm)) return id;
  }
  return null;
}

function defaultOpening(kind) {
  if (kind === 'window') return { widthM: 1.5, heightM: 1.35, sillHeightM: 0.9, swing: 'none', openRatio: 0 };
  if (kind === 'sliding-door') return { widthM: 2.2, heightM: 2.15, sillHeightM: 0, swing: 'none', openRatio: 0.25 };
  if (kind === 'archway') return { widthM: 1.6, heightM: 2.35, sillHeightM: 0, swing: 'none', openRatio: 1 };
  return { widthM: 0.9, heightM: 2.1, sillHeightM: 0, swing: 'right-in', openRatio: 0 };
}

function parseDir(v) {
  if (typeof v !== 'string') return null;
  const s = v.trim().toLowerCase();
  if (s === 'north' || s === 'n' || s === 'top') return 'north';
  if (s === 'south' || s === 's' || s === 'bottom') return 'south';
  if (s === 'east' || s === 'e' || s === 'right') return 'east';
  if (s === 'west' || s === 'w' || s === 'left') return 'west';
  return null;
}

function healStairsList(rawStairs, report, scale = 1, defaultRiseM = 2.95, idPrefix = '', labelSuffix = '') {
  if (!Array.isArray(rawStairs)) return [];
  const used = new Set();
  const out = [];
  for (let i = 0; i < Math.min(rawStairs.length, 40); i++) {
    const rs = rawStairs[i];
    if (!rs || typeof rs !== 'object') continue;
    const x = asNum(rs.x);
    const y = asNum(rs.y);
    if (x === undefined || y === undefined) {
      report.warnings.push(`Skipped stair #${i + 1}${labelSuffix}: missing x/y coordinates.`);
      continue;
    }
    const widthM = r3(clamp(asNum(rs.widthM) ?? (asNum(rs.width) !== undefined ? asNum(rs.width) * scale : 1.0), 0.7, 4));
    const runLengthM = r3(clamp(asNum(rs.runLengthM) ?? (asNum(rs.runLength) !== undefined ? asNum(rs.runLength) * scale : 3.4), 1.0, 12));
    const riseM = r3(clamp(asNum(rs.riseM) ?? (asNum(rs.rise) !== undefined ? asNum(rs.rise) * scale : defaultRiseM), 0.3, 6));
    const shapeRaw = typeof rs.shape === 'string' ? rs.shape.trim().toLowerCase() : 'straight';
    const shape = STAIR_SHAPE_SET.has(shapeRaw) ? shapeRaw : 'straight';
    const riserCount = Math.round(clamp(asNum(rs.riserCount) ?? Math.max(2, Math.round(riseM / 0.18)), 2, 36));
    const baseId = sanitizeId(rs.id, `stair_${i + 1}`);
    const id = uniqueId(idPrefix ? `${idPrefix}_${baseId}` : baseId, used);
    out.push({
      id,
      x: r3(clamp(x * scale, -200, 200)),
      y: r3(clamp(y * scale, -200, 200)),
      widthM,
      runLengthM,
      riseM,
      rotationDeg: r3(clamp(asNum(rs.rotationDeg ?? rs.rotation) ?? 0, -360, 360)),
      shape,
      riserCount,
      ...(typeof rs.connectsToLevelId === 'string' && rs.connectsToLevelId.trim()
        ? { connectsToLevelId: sanitizeId(rs.connectsToLevelId, '') }
        : {}),
    });
  }
  return out;
}

function healVoidsList(rawVoids, report, scale = 1, idPrefix = '', labelSuffix = '') {
  if (!Array.isArray(rawVoids)) return [];
  const used = new Set();
  const out = [];
  for (let i = 0; i < Math.min(rawVoids.length, 40); i++) {
    const rv = rawVoids[i];
    if (!rv || typeof rv !== 'object') continue;
    const poly = (Array.isArray(rv.polygon) ? rv.polygon.slice(0, 64) : [])
      .filter((p) => Array.isArray(p) && asNum(p[0]) !== undefined && asNum(p[1]) !== undefined)
      .map((p) => [r3(clamp(asNum(p[0]) * scale, -200, 200)), r3(clamp(asNum(p[1]) * scale, -200, 200))]);
    if (poly.length < 3) {
      report.warnings.push(`Skipped void #${i + 1}${labelSuffix}: polygon has fewer than 3 vertices.`);
      continue;
    }
    const baseId = sanitizeId(rv.id, `void_${i + 1}`);
    out.push({
      id: uniqueId(idPrefix ? `${idPrefix}_${baseId}` : baseId, used),
      ...(typeof rv.name === 'string' ? { name: sanitizeText(rv.name, '', 80) } : {}),
      polygon: poly,
    });
  }
  return out;
}

function parseBoxList(rawBoxes, scale, report, labelSuffix = '') {
  const boxes = [];
  for (let i = 0; i < Math.min(rawBoxes.length, 150); i++) {
    const rb = rawBoxes[i];
    if (!rb || typeof rb !== 'object') continue;
    const x = asNum(rb.x);
    const y = asNum(rb.y);
    const w = asNum(rb.width ?? rb.w);
    const d = asNum(rb.depth ?? rb.h);
    if (x === undefined || y === undefined || w === undefined || d === undefined || w <= 0 || d <= 0) {
      report.warnings.push(`Skipped roomBox #${i + 1}${labelSuffix}: invalid dimensions.`);
      continue;
    }
    const name = sanitizeText(rb.name, `Room ${i + 1}`, 80);
    const zone = resolveZone(rb.zone, name);
    const openings = [];
    for (const [arr, defKind] of [[rb.doors, 'door'], [rb.windows, 'window']]) {
      if (!Array.isArray(arr)) continue;
      for (const op of arr.slice(0, 40)) {
        if (!op || typeof op !== 'object') continue;
        const wall = parseDir(op.wall);
        if (!wall) continue;
        const kind = OPENING_KIND_SET.has(op.kind) ? op.kind : defKind;
        const off = asNum(op.offset ?? op.offsetM);
        const ow = asNum(op.width ?? op.widthM);
        const oh = asNum(op.height ?? op.heightM);
        const os = asNum(op.sillHeight ?? op.sillHeightM);
        openings.push({
          wall,
          kind,
          offsetM: off !== undefined ? off * scale : undefined,
          widthM: ow !== undefined ? ow * scale : undefined,
          heightM: oh !== undefined ? oh * scale : undefined,
          sillHeightM: os !== undefined ? os * scale : undefined,
          swing: OPENING_SWING_SET.has(op.swing) ? op.swing : undefined,
        });
      }
    }
    const furniture = [];
    if (Array.isArray(rb.furniture)) {
      for (const rf of rb.furniture.slice(0, 60)) {
        if (typeof rf === 'string') {
          const cid = resolveFurniture(rf);
          if (cid) furniture.push({ catalogId: cid });
        } else if (rf && typeof rf === 'object') {
          const cid = resolveFurniture(rf.catalogId ?? rf.type ?? rf.name);
          if (!cid) continue;
          const fx = asNum(rf.x);
          const fy = asNum(rf.y);
          const fw = asNum(rf.width ?? rf.widthM);
          const fd = asNum(rf.depth ?? rf.depthM);
          const fh = asNum(rf.height ?? rf.heightM);
          furniture.push({
            catalogId: cid,
            x: fx !== undefined ? fx * scale : undefined,
            y: fy !== undefined ? fy * scale : undefined,
            rotationDeg: asNum(rf.rotationDeg ?? rf.rotation),
            widthM: fw !== undefined ? fw * scale : undefined,
            depthM: fd !== undefined ? fd * scale : undefined,
            heightM: fh !== undefined ? fh * scale : undefined,
            color: sanitizeHex(rf.color),
          });
        }
      }
    }
    boxes.push({
      id: sanitizeId(rb.id, `room_${i + 1}`),
      name,
      zone,
      x: x * scale,
      y: y * scale,
      width: w * scale,
      depth: d * scale,
      floorMaterial: resolveMaterial(rb.floorMaterial ?? rb.material, zone),
      fflOffsetM: (asNum(rb.fflOffset ?? rb.fflOffsetM) ?? 0) * scale,
      openings,
      furniture,
    });
  }
  return boxes;
}

function compileBoxesEntities(boxes, ceilingHeightM, extraDoors, report, idPrefix = '', labelSuffix = '') {
  const usedW = new Set();
  const usedO = new Set();
  const usedR = new Set();
  const usedF = new Set();
  const rooms = [];
  const furniture = [];
  const edges = [];

  for (const box of boxes) {
    const rid = uniqueId(idPrefix ? `${idPrefix}_${box.id}` : box.id, usedR);
    const x0 = r3(box.x);
    const y0 = r3(box.y);
    const x1 = r3(box.x + box.width);
    const y1 = r3(box.y + box.depth);
    rooms.push({
      id: rid,
      name: box.name,
      zone: box.zone,
      polygon: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]],
      floorMaterial: box.floorMaterial,
      fflOffsetM: r3(clamp(box.fflOffsetM, -1.5, 3)),
    });
    if (box.zone !== 'exterior') {
      edges.push({ axis: 'h', coord: y0, start: x0, end: x1 });
      edges.push({ axis: 'h', coord: y1, start: x0, end: x1 });
      edges.push({ axis: 'v', coord: x0, start: y0, end: y1 });
      edges.push({ axis: 'v', coord: x1, start: y0, end: y1 });
    }

    // Pack furniture neatly inside box
    let cx = box.x + 0.22;
    let cy = box.y + 0.22;
    let rowH = 0;
    const maxX = box.x + box.width - 0.22;
    for (const fi of box.furniture) {
      const def = FURNITURE_DEFAULTS[fi.catalogId];
      const w = r3(clamp(fi.widthM ?? def[0], 0.2, Math.max(0.25, box.width - 0.1)));
      const d = r3(clamp(fi.depthM ?? def[1], 0.2, Math.max(0.25, box.depth - 0.1)));
      const h = r3(clamp(fi.heightM ?? def[2], 0.02, 5));
      if (fi.x !== undefined && fi.y !== undefined) {
        furniture.push({
          id: uniqueId(`furn_${rid}`, usedF),
          catalogId: fi.catalogId,
          x: r3(fi.x),
          y: r3(fi.y),
          rotationDeg: clamp(fi.rotationDeg ?? 0, -360, 360),
          widthM: w,
          depthM: d,
          heightM: h,
          color: fi.color ?? def[3],
        });
      } else if (fi.catalogId === 'rug-rect') {
        furniture.push({
          id: uniqueId(`furn_${rid}`, usedF),
          catalogId: fi.catalogId,
          x: r3(box.x + box.width / 2),
          y: r3(box.y + box.depth / 2),
          rotationDeg: 0,
          widthM: r3(clamp(w, 0.6, Math.max(0.7, box.width - 0.6))),
          depthM: r3(clamp(d, 0.6, Math.max(0.7, box.depth - 0.6))),
          heightM: h,
          color: fi.color ?? def[3],
        });
      } else {
        if (cx + w > maxX + 0.001 && cx > box.x + 0.23) {
          cx = box.x + 0.22;
          cy += rowH + 0.22;
          rowH = 0;
        }
        furniture.push({
          id: uniqueId(`furn_${rid}`, usedF),
          catalogId: fi.catalogId,
          x: r3(clamp(cx + w / 2, box.x + w / 2 + 0.05, box.x + box.width - w / 2 - 0.05)),
          y: r3(clamp(cy + d / 2, box.y + d / 2 + 0.05, box.y + box.depth - d / 2 - 0.05)),
          rotationDeg: clamp(fi.rotationDeg ?? 0, -360, 360),
          widthM: w,
          depthM: d,
          heightM: h,
          color: fi.color ?? def[3],
        });
        cx += w + 0.22;
        rowH = Math.max(rowH, d);
      }
    }
  }

  const buildAxis = (axis) => {
    const list = edges.filter((e) => e.axis === axis).sort((a, b) => a.coord - b.coord);
    const groups = [];
    for (const edge of list) {
      const g = groups.find((grp) => Math.abs(grp.coord - edge.coord) <= 0.05);
      if (g) g.edges.push(edge);
      else groups.push({ coord: edge.coord, edges: [edge] });
    }
    const out = [];
    for (const g of groups) {
      const rawPts = g.edges.flatMap((e) => [e.start, e.end]).sort((a, b) => a - b);
      const pts = [];
      for (const p of rawPts) {
        if (pts.length === 0 || p - pts[pts.length - 1] > 0.02) pts.push(r3(p));
      }
      for (let i = 0; i < pts.length - 1; i++) {
        const s = pts[i];
        const e = pts[i + 1];
        if (e - s < MIN_WALL_LEN_M) continue;
        const mid = (s + e) / 2;
        const count = g.edges.filter((ed) => mid >= ed.start - 0.02 && mid <= ed.end + 0.02).length;
        if (count === 0) continue;
        const ext = count === 1;
        const c = r3(g.coord);
        out.push({
          id: uniqueId(`${idPrefix ? `${idPrefix}_` : ''}${ext ? 'w_ext' : 'w_int'}`, usedW),
          start: axis === 'h' ? [s, c] : [c, s],
          end: axis === 'h' ? [e, c] : [c, e],
          thicknessM: ext ? 0.2 : 0.12,
          structural: ext,
          exterior: ext,
        });
      }
    }
    return out;
  };

  const walls = [...buildAxis('h'), ...buildAxis('v')];
  const openings = [];

  const attach = (wall, kind, centerAlong, desiredW, heightM, sillHeightM, swing, openRatio) => {
    const len = segLen(wall.start, wall.end);
    if (len < 0.34) return false;
    const margin = len > 0.7 ? 0.08 : 0.02;
    const widthM = r3(clamp(desiredW, 0.3, Math.max(0.3, len - margin * 2)));
    const offsetM = r3(clamp(centerAlong - widthM / 2, margin, Math.max(margin, len - widthM - margin)));
    const dup = openings.some(
      (o) => o.wallId === wall.id && o.kind === kind && Math.abs(o.offsetM + o.widthM / 2 - (offsetM + widthM / 2)) < 0.35,
    );
    if (dup) return false;
    const baseOp = kind === 'window' ? 'win' : kind === 'sliding-door' ? 'sld' : 'dr';
    openings.push({
      id: uniqueId(idPrefix ? `${idPrefix}_${baseOp}` : baseOp, usedO),
      wallId: wall.id,
      kind,
      offsetM,
      widthM,
      heightM: r3(clamp(heightM, 0.3, Math.min(4.5, ceilingHeightM - 0.1))),
      sillHeightM: r3(clamp(sillHeightM, 0, Math.max(0, ceilingHeightM - 0.4))),
      swing,
      openRatio: clamp(openRatio, 0, 1),
    });
    return true;
  };

  for (const box of boxes) {
    if (box.zone === 'exterior') continue;
    for (const op of box.openings) {
      const def = defaultOpening(op.kind);
      const axis = op.wall === 'north' || op.wall === 'south' ? 'h' : 'v';
      const coord = op.wall === 'north' ? box.y : op.wall === 'south' ? box.y + box.depth : op.wall === 'west' ? box.x : box.x + box.width;
      const edgeStart = axis === 'h' ? box.x : box.y;
      const edgeLen = axis === 'h' ? box.width : box.depth;
      const desiredW = op.widthM ?? def.widthM;
      const worldCenter = edgeStart + clamp(op.offsetM !== undefined ? op.offsetM + desiredW / 2 : edgeLen / 2, 0.15, Math.max(0.15, edgeLen - 0.15));
      const host = walls.find((w) => {
        const isH = Math.abs(w.start[1] - w.end[1]) < 0.05;
        if ((axis === 'h') !== isH) return false;
        const wc = axis === 'h' ? w.start[1] : w.start[0];
        if (Math.abs(wc - coord) > 0.08) return false;
        const minP = axis === 'h' ? Math.min(w.start[0], w.end[0]) : Math.min(w.start[1], w.end[1]);
        const maxP = axis === 'h' ? Math.max(w.start[0], w.end[0]) : Math.max(w.start[1], w.end[1]);
        return worldCenter >= minP - 0.05 && worldCenter <= maxP + 0.05;
      });
      if (!host) {
        report.warnings.push(`Could not match ${op.kind} on ${op.wall} edge of "${box.name}"${labelSuffix}.`);
        continue;
      }
      const hostStart = axis === 'h' ? host.start[0] : host.start[1];
      attach(host, op.kind, worldCenter - hostStart, desiredW, op.heightM ?? def.heightM, op.sillHeightM ?? def.sillHeightM, op.swing ?? def.swing, def.openRatio);
    }
  }

  for (const d of extraDoors) {
    let bestWall = null;
    let bestDist = Infinity;
    let bestAlong = 0;
    for (const w of walls) {
      const isH = Math.abs(w.start[1] - w.end[1]) < 0.05;
      if (d.orientation === 'horizontal' && !isH) continue;
      if (d.orientation === 'vertical' && isH) continue;
      const dx = w.end[0] - w.start[0];
      const dy = w.end[1] - w.start[1];
      const lsq = dx * dx + dy * dy;
      if (lsq < 1e-6) continue;
      const t = clamp(((d.xM - w.start[0]) * dx + (d.yM - w.start[1]) * dy) / lsq, 0, 1);
      const dd = Math.hypot(d.xM - (w.start[0] + t * dx), d.yM - (w.start[1] + t * dy));
      if (dd < bestDist) {
        bestDist = dd;
        bestWall = w;
        bestAlong = t * Math.sqrt(lsq);
      }
    }
    if (bestWall && bestDist <= 0.75) {
      attach(bestWall, 'door', bestAlong, d.widthM, 2.1, 0, 'right-in', 0);
    }
  }

  report.fixesApplied.push(`Compiled ${boxes.length} room box(es)${labelSuffix} into ${walls.length} deduplicated wall segment(s).`);
  return { walls, openings, rooms, furniture };
}

function compileBoxes(boxes, metaInput, extraDoors, report) {
  const { walls, openings, rooms, furniture } = compileBoxesEntities(
    boxes,
    metaInput.ceilingHeightM,
    extraDoors,
    report,
  );
  return {
    schemaVersion: 1,
    meta: {
      id: `plan_${Date.now().toString(36)}`,
      name: metaInput.name,
      ...(metaInput.description ? { description: metaInput.description } : {}),
      units: metaInput.units,
      ceilingHeightM: r3(clamp(metaInput.ceilingHeightM, 2.1, 6)),
      gridModuleM: r3(clamp(metaInput.gridModuleM, 0.05, 2)),
      source: {
        kind: metaInput.sourceKind,
        ...(metaInput.prompt ? { prompt: metaInput.prompt.slice(0, 1000) } : {}),
        ...(metaInput.model ? { model: metaInput.model.slice(0, 120) } : {}),
      },
      updatedAt: new Date().toISOString(),
    },
    walls,
    openings,
    rooms,
    furniture,
    stairs: [],
    voids: [],
    measurements: [],
  };
}

function healNativeLevel(rawObj, report, labelSuffix = '') {
  const anchors = [];
  const snap = (p) => {
    for (const a of anchors) {
      if (segLen(p, a) > 1e-4 && segLen(p, a) <= SNAP_TOL_M) return [a[0], a[1]];
    }
    const c = [r3(clamp(p[0], -200, 200)), r3(clamp(p[1], -200, 200))];
    anchors.push(c);
    return c;
  };
  const usedW = new Set();
  const lenMap = new Map();
  const remap = new Map();
  const walls = [];
  for (let i = 0; i < (Array.isArray(rawObj.walls) ? Math.min(rawObj.walls.length, 600) : 0); i++) {
    const rw = rawObj.walls[i];
    if (!rw || !Array.isArray(rw.start) || !Array.isArray(rw.end)) continue;
    const sx = asNum(rw.start[0]);
    const sy = asNum(rw.start[1]);
    const ex = asNum(rw.end[0]);
    const ey = asNum(rw.end[1]);
    if ([sx, sy, ex, ey].some((v) => v === undefined)) continue;
    const start = snap([sx, sy]);
    const end = snap([ex, ey]);
    const len = segLen(start, end);
    if (len < MIN_WALL_LEN_M) {
      report.warnings.push(`Dropped tiny/zero-length wall #${i + 1}${labelSuffix}.`);
      continue;
    }
    const id = uniqueId(sanitizeId(rw.id, `w_${i + 1}`), usedW);
    if (typeof rw.id === 'string') remap.set(rw.id, id);
    lenMap.set(id, len);
    const baseElev = asNum(rw.baseElevationM);
    const heightM = asNum(rw.heightM);
    walls.push({
      id,
      start,
      end,
      thicknessM: r3(clamp(asNum(rw.thicknessM) ?? 0.14, 0.05, 0.8)),
      ...(heightM !== undefined ? { heightM: r3(clamp(heightM, 0.4, 8)) } : {}),
      ...(baseElev !== undefined ? { baseElevationM: r3(clamp(baseElev, -10, 20)) } : {}),
      structural: Boolean(rw.structural),
      exterior: Boolean(rw.exterior),
      ...(sanitizeHex(rw.finishColor) ? { finishColor: sanitizeHex(rw.finishColor) } : {}),
    });
  }
  const usedO = new Set();
  const openings = [];
  for (let i = 0; i < (Array.isArray(rawObj.openings) ? Math.min(rawObj.openings.length, 400) : 0); i++) {
    const ro = rawObj.openings[i];
    if (!ro || typeof ro !== 'object') continue;
    const wid = remap.get(ro.wallId) ?? (lenMap.has(ro.wallId) ? ro.wallId : null);
    if (!wid) {
      report.warnings.push(`Dropped dangling opening #${i + 1}${labelSuffix}.`);
      continue;
    }
    const wl = lenMap.get(wid);
    const kind = OPENING_KIND_SET.has(ro.kind) ? ro.kind : 'door';
    const def = defaultOpening(kind);
    const widthM = r3(clamp(asNum(ro.widthM) ?? def.widthM, 0.3, Math.min(8, wl)));
    const offsetM = r3(clamp(asNum(ro.offsetM) ?? 0, 0, Math.max(0, wl - widthM)));
    openings.push({
      id: uniqueId(sanitizeId(ro.id, `op_${i + 1}`), usedO),
      wallId: wid,
      kind,
      offsetM,
      widthM,
      heightM: r3(clamp(asNum(ro.heightM) ?? def.heightM, 0.3, 4.5)),
      sillHeightM: r3(clamp(asNum(ro.sillHeightM) ?? def.sillHeightM, 0, 3.5)),
      swing: OPENING_SWING_SET.has(ro.swing) ? ro.swing : def.swing,
      openRatio: clamp(asNum(ro.openRatio) ?? def.openRatio, 0, 1),
    });
  }
  const usedR = new Set();
  const rooms = [];
  for (let i = 0; i < (Array.isArray(rawObj.rooms) ? Math.min(rawObj.rooms.length, 150) : 0); i++) {
    const rr = rawObj.rooms[i];
    if (!rr || !Array.isArray(rr.polygon)) continue;
    const polygon = rr.polygon
      .slice(0, 64)
      .filter((p) => Array.isArray(p) && asNum(p[0]) !== undefined && asNum(p[1]) !== undefined)
      .map((p) => [r3(clamp(asNum(p[0]), -200, 200)), r3(clamp(asNum(p[1]), -200, 200))]);
    if (polygon.length < 3) continue;
    const name = sanitizeText(rr.name, `Room ${i + 1}`, 80);
    const zone = resolveZone(rr.zone, name);
    rooms.push({
      id: uniqueId(sanitizeId(rr.id, `room_${i + 1}`), usedR),
      name,
      zone,
      polygon,
      floorMaterial: resolveMaterial(rr.floorMaterial, zone),
      fflOffsetM: r3(clamp(asNum(rr.fflOffsetM) ?? 0, -1.5, 3)),
    });
  }
  const usedF = new Set();
  const furniture = [];
  for (let i = 0; i < (Array.isArray(rawObj.furniture) ? Math.min(rawObj.furniture.length, 400) : 0); i++) {
    const rf = rawObj.furniture[i];
    if (!rf || typeof rf !== 'object') continue;
    const cid = resolveFurniture(rf.catalogId ?? rf.type ?? rf.name);
    const x = asNum(rf.x);
    const y = asNum(rf.y);
    if (!cid || x === undefined || y === undefined) continue;
    const def = FURNITURE_DEFAULTS[cid];
    furniture.push({
      id: uniqueId(sanitizeId(rf.id, `furn_${i + 1}`), usedF),
      catalogId: cid,
      x: r3(clamp(x, -200, 200)),
      y: r3(clamp(y, -200, 200)),
      rotationDeg: r3(clamp(asNum(rf.rotationDeg) ?? 0, -360, 360)),
      widthM: r3(clamp(asNum(rf.widthM) ?? def[0], 0.05, 100)),
      depthM: r3(clamp(asNum(rf.depthM) ?? def[1], 0.05, 100)),
      heightM: r3(clamp(asNum(rf.heightM) ?? def[2], 0.02, 100)),
      color: sanitizeHex(rf.color) ?? def[3],
    });
  }
  const stairs = healStairsList(rawObj.stairs, report, 1, 2.95, '', labelSuffix);
  const voids = healVoidsList(rawObj.voids, report, 1, '', labelSuffix);
  return { walls, openings, rooms, furniture, stairs, voids };
}

export function healAndCompilePlan(rawInput, sourceKind = 'agent-import', extraMeta = {}) {
  const report = {
    dialect: 'unknown',
    fixesApplied: [],
    warnings: [],
    errors: [],
    stats: { levels: 1, walls: 0, openings: 0, rooms: 0, furniture: 0, stairs: 0 },
  };

  if (typeof rawInput !== 'string') {
    report.errors.push('Expected string input.');
    return { ok: false, report };
  }
  if (rawInput.length > MAX_INPUT_CHARS) {
    report.errors.push(`Input exceeds ${MAX_INPUT_CHARS.toLocaleString()} characters.`);
    return { ok: false, report };
  }
  const parsed = extractJsonObject(rawInput);
  if (!parsed.ok) {
    report.errors.push(parsed.error);
    return { ok: false, report };
  }
  if (parsed.stripped > 0) report.fixesApplied.push(`Stripped ${parsed.stripped} dangerous prototype key(s).`);
  if (parsed.extractedFrom) report.fixesApplied.push(`Extracted JSON from ${parsed.extractedFrom}.`);

  const obj = parsed.data;
  let plan = null;

  const hasRoomBoxLevels =
    Array.isArray(obj.levels) &&
    obj.levels.some((l) => l && typeof l === 'object' && Array.isArray(l.roomBoxes));

  if (Array.isArray(obj.roomBoxes) || hasRoomBoxLevels) {
    report.dialect = 'room-boxes';
    const unitRaw = typeof obj.units === 'string' ? obj.units.trim().toLowerCase() : 'm';
    const isImp = unitRaw === 'ft' || unitRaw === 'imperial' || unitRaw === 'feet';
    const scale = isImp ? FT_TO_M : 1;
    if (isImp) report.fixesApplied.push('Converted imperial (ft) coordinates to meters.');
    const ceilingHeightM = r3(clamp((asNum(obj.ceilingHeight ?? obj.ceilingHeightM) ?? (isImp ? 9 : 2.75)) * scale, 2.1, 6));
    const gridModuleM = isImp ? 0.4064 : 0.3;

    if (hasRoomBoxLevels) {
      const usedLevelIds = new Set();
      const levels = [];
      for (let i = 0; i < Math.min(obj.levels.length, 8); i++) {
        const rl = obj.levels[i];
        if (!rl || typeof rl !== 'object' || !Array.isArray(rl.roomBoxes) || rl.roomBoxes.length === 0) continue;
        const index = Math.round(clamp(asNum(rl.index) ?? i, -5, 10));
        const slabThicknessM = r3(clamp(asNum(rl.slabThicknessM) ?? (asNum(rl.slabThickness) !== undefined ? asNum(rl.slabThickness) * scale : 0.24), 0.1, 0.8));
        const storyHeightM = r3(clamp(asNum(rl.storyHeightM) ?? (asNum(rl.storyHeight) !== undefined ? asNum(rl.storyHeight) * scale : ceilingHeightM + slabThicknessM), 2.1, 6));
        const elevationM = r3(clamp(asNum(rl.elevationM) ?? (asNum(rl.elevation) !== undefined ? asNum(rl.elevation) * scale : index * storyHeightM), -15, 30));
        const name = sanitizeText(rl.name, index < 0 ? `Lower Level B${Math.abs(index)}` : `Level ${index + 1}`, 60);
        const id = uniqueId(sanitizeId(rl.id, `level_${index < 0 ? `b${Math.abs(index)}` : index + 1}`), usedLevelIds);
        const idPrefix = obj.levels.length > 1 ? id : '';
        const labelSuffix = obj.levels.length > 1 ? ` [${name}]` : '';
        const boxes = parseBoxList(rl.roomBoxes, scale, report, labelSuffix);
        if (boxes.length === 0) continue;
        const ents = compileBoxesEntities(boxes, Math.max(2.1, storyHeightM - slabThicknessM), [], report, idPrefix, labelSuffix);
        const stairs = healStairsList(rl.stairs, report, scale, storyHeightM, idPrefix, labelSuffix);
        const voids = healVoidsList(rl.voids, report, scale, idPrefix, labelSuffix);
        levels.push({ id, name, index, elevationM, storyHeightM, slabThicknessM, ...ents, stairs, voids });
      }
      if (levels.length === 0) {
        report.errors.push('No valid levels with roomBoxes found.');
        return { ok: false, report };
      }
      levels.sort((a, b) => a.elevationM - b.elevationM || a.index - b.index);
      const active = levels.find((l) => l.index === 0) ?? levels[0];
      plan = {
        schemaVersion: levels.length > 1 || obj.site ? 2 : 1,
        meta: {
          id: `plan_${Date.now().toString(36)}`,
          name: sanitizeText(obj.name, 'Agent Multi-Level Plan', 100),
          units: isImp ? 'imperial' : 'metric',
          ceilingHeightM,
          gridModuleM,
          source: {
            kind: sourceKind,
            ...(extraMeta.prompt ? { prompt: extraMeta.prompt.slice(0, 1000) } : {}),
            ...(extraMeta.model ? { model: extraMeta.model.slice(0, 120) } : {}),
          },
          updatedAt: new Date().toISOString(),
        },
        walls: active.walls,
        openings: active.openings,
        rooms: active.rooms,
        furniture: active.furniture,
        stairs: active.stairs,
        voids: active.voids,
        measurements: [],
        levels,
        activeLevelId: active.id,
        ...(obj.site && typeof obj.site === 'object' ? { site: obj.site } : {}),
      };
    } else {
      const boxes = parseBoxList(obj.roomBoxes, scale, report);
      if (boxes.length === 0) {
        report.errors.push('No valid roomBoxes found.');
        return { ok: false, report };
      }
      plan = compileBoxes(
        boxes,
        {
          name: sanitizeText(obj.name, 'Agent Room-Box Plan', 100),
          units: isImp ? 'imperial' : 'metric',
          ceilingHeightM,
          gridModuleM,
          sourceKind,
          prompt: extraMeta.prompt ?? (typeof obj.prompt === 'string' ? sanitizeText(obj.prompt, '', 1000) : undefined),
          model: extraMeta.model ?? (typeof obj.model === 'string' ? sanitizeText(obj.model, '', 120) : undefined),
        },
        [],
        report,
      );
      plan.stairs = healStairsList(obj.stairs, report, scale, ceilingHeightM + 0.24);
      plan.voids = healVoidsList(obj.voids, report, scale);
      if (obj.site && typeof obj.site === 'object') {
        plan.site = obj.site;
        plan.schemaVersion = 2;
      }
    }
  } else if (obj.schema_version === 1 && Array.isArray(obj.rooms) && !Array.isArray(obj.walls) && !Array.isArray(obj.levels)) {
    report.dialect = 'cad-spec-v1';
    const rawRooms = obj.rooms.slice(0, 150);
    const prelim = rawRooms
      .map((rr, i) => {
        if (!rr || typeof rr !== 'object') return null;
        const x = asNum(rr.x);
        const y = asNum(rr.y);
        const w = asNum(rr.w ?? rr.width);
        const h = asNum(rr.h ?? rr.depth);
        if (x === undefined || y === undefined || w === undefined || h === undefined || w <= 0 || h <= 0) return null;
        const name = sanitizeText(rr.name, `Room ${i + 1}`, 80);
        const zone = resolveZone(rr.zone, name);
        return {
          id: sanitizeId(rr.id, `cad_${i + 1}`),
          name,
          zone,
          x: x * FT_TO_M,
          y: y * FT_TO_M,
          width: w * FT_TO_M,
          depth: h * FT_TO_M,
          floorMaterial: resolveMaterial(undefined, zone),
          fflOffsetM: zone === 'exterior' ? -0.05 : 0,
          rawWindows: Array.isArray(rr.windows) ? rr.windows : [],
          furniture: Array.isArray(rr.furniture)
            ? rr.furniture.map((f) => resolveFurniture(f)).filter(Boolean).map((catalogId) => ({ catalogId }))
            : [],
        };
      })
      .filter(Boolean);
    if (prelim.length === 0) {
      report.errors.push('No valid rooms in cad-spec-v1 input.');
      return { ok: false, report };
    }
    const shell = prelim.filter((b) => b.zone !== 'exterior');
    const ref = shell.length > 0 ? shell : prelim;
    const minX = Math.min(...ref.map((b) => b.x));
    const maxX = Math.max(...ref.map((b) => b.x + b.width));
    const minY = Math.min(...ref.map((b) => b.y));
    const maxY = Math.max(...ref.map((b) => b.y + b.depth));
    const boxes = prelim.map((p) => {
      const openings = [];
      if (p.rawWindows.length > 0) {
        const edge = [
          { d: 'north', l: p.width, s: Math.abs(p.y - minY) < 0.05 },
          { d: 'south', l: p.width, s: Math.abs(p.y + p.depth - maxY) < 0.05 },
          { d: 'east', l: p.depth, s: Math.abs(p.x + p.width - maxX) < 0.05 },
          { d: 'west', l: p.depth, s: Math.abs(p.x - minX) < 0.05 },
        ].sort((a, b) => Number(b.s) - Number(a.s) || b.l - a.l)[0].d;
        const edgeLen = edge === 'north' || edge === 'south' ? p.width : p.depth;
        p.rawWindows.forEach((rw, idx) => {
          if (!rw || typeof rw !== 'object') return;
          const wf = asNum(rw.width_ft) ?? (asNum(rw.clear_width_in) ?? 48) / 12;
          const hf = asNum(rw.height_ft) ?? (asNum(rw.clear_height_in) ?? 48) / 12;
          const si = asNum(rw.sill_height_in) ?? 36;
          openings.push({
            wall: edge,
            kind: 'window',
            offsetM: Math.max(0.15, (edgeLen / (p.rawWindows.length + 1)) * (idx + 1) - (wf * FT_TO_M) / 2),
            widthM: wf * FT_TO_M,
            heightM: hf * FT_TO_M,
            sillHeightM: si * 0.0254,
          });
        });
      }
      return { ...p, openings };
    });
    const extraDoors = (Array.isArray(obj.doors) ? obj.doors.slice(0, 120) : [])
      .map((d) => {
        if (!d || typeof d !== 'object') return null;
        const dx = asNum(d.x);
        const dy = asNum(d.y);
        if (dx === undefined || dy === undefined) return null;
        return {
          xM: dx * FT_TO_M,
          yM: dy * FT_TO_M,
          widthM: (asNum(d.width_ft) ?? 3) * FT_TO_M,
          orientation: d.orientation === 'horizontal' || d.orientation === 'vertical' ? d.orientation : undefined,
        };
      })
      .filter(Boolean);
    plan = compileBoxes(
      boxes,
      {
        name: sanitizeText(obj.project ?? obj.project_name, 'Imported CAD Spec', 100),
        units: 'imperial',
        ceilingHeightM: (asNum(obj.story_height_ft) ?? 9) * FT_TO_M,
        gridModuleM: 0.4064,
        sourceKind,
      },
      extraDoors,
      report,
    );
  } else if (obj.schemaVersion === 1 || obj.schemaVersion === 2 || Array.isArray(obj.levels) || Array.isArray(obj.walls)) {
    report.dialect = 'plinth.plan.v1';
    const meta = obj.meta && typeof obj.meta === 'object' ? obj.meta : {};
    const ceilingHeightM = r3(clamp(asNum(meta.ceilingHeightM) ?? 2.7432, 2.1, 6));
    const planMeta = {
      id: sanitizeId(meta.id, `plan_${Date.now().toString(36)}`),
      name: sanitizeText(meta.name, 'Imported Floorplan', 100),
      units: meta.units === 'metric' ? 'metric' : 'imperial',
      ceilingHeightM,
      gridModuleM: r3(clamp(asNum(meta.gridModuleM) ?? 0.4064, 0.05, 2)),
      source: { kind: meta.source?.kind || sourceKind },
      updatedAt: typeof meta.updatedAt === 'string' ? meta.updatedAt : new Date().toISOString(),
    };

    const rawLevels = Array.isArray(obj.levels) ? obj.levels.slice(0, 8) : [];
    if (rawLevels.length > 0) {
      const usedLevelIds = new Set();
      const levels = [];
      for (let i = 0; i < rawLevels.length; i++) {
        const rl = rawLevels[i];
        if (!rl || typeof rl !== 'object') continue;
        const index = Math.round(clamp(asNum(rl.index) ?? i, -5, 10));
        const slabThicknessM = r3(clamp(asNum(rl.slabThicknessM ?? rl.slabThickness) ?? 0.24, 0.1, 0.8));
        const storyHeightM = r3(clamp(asNum(rl.storyHeightM ?? rl.storyHeight) ?? ceilingHeightM + slabThicknessM, 2.1, 6));
        const elevationM = r3(clamp(asNum(rl.elevationM ?? rl.elevation) ?? index * storyHeightM, -15, 30));
        const name = sanitizeText(rl.name, index < 0 ? `Lower Level B${Math.abs(index)}` : `Level ${index + 1}`, 60);
        const id = uniqueId(sanitizeId(rl.id, `level_${index < 0 ? `b${Math.abs(index)}` : index + 1}`), usedLevelIds);
        const ents = healNativeLevel(rl, report, ` [${name}]`);
        levels.push({ id, name, index, elevationM, storyHeightM, slabThicknessM, ...ents });
      }
      levels.sort((a, b) => a.elevationM - b.elevationM || a.index - b.index);
      const rawActive = typeof obj.activeLevelId === 'string' ? sanitizeId(obj.activeLevelId, '') : '';
      const active = levels.find((l) => l.id === rawActive) ?? levels.find((l) => l.index === 0) ?? levels[0];
      plan = {
        schemaVersion: obj.schemaVersion === 2 || levels.length > 1 || obj.site ? 2 : 1,
        meta: planMeta,
        walls: active.walls,
        openings: active.openings,
        rooms: active.rooms,
        furniture: active.furniture,
        stairs: active.stairs,
        voids: active.voids,
        measurements: [],
        levels,
        activeLevelId: active.id,
        ...(obj.site && typeof obj.site === 'object' ? { site: obj.site } : {}),
      };
    } else {
      const single = healNativeLevel(obj, report);
      plan = {
        schemaVersion: obj.schemaVersion === 2 || obj.site ? 2 : 1,
        meta: planMeta,
        ...single,
        measurements: [],
        ...(obj.site && typeof obj.site === 'object' ? { site: obj.site } : {}),
      };
    }
  } else {
    report.errors.push('Unrecognized floorplan dialect. Expected plinth.plan.v1/v2, roomBoxes, or cad-spec-v1.');
    return { ok: false, report };
  }

  const levelsForStats = Array.isArray(plan.levels) && plan.levels.length > 0 ? plan.levels : [plan];
  report.stats = {
    levels: levelsForStats.length,
    walls: levelsForStats.reduce((s, l) => s + l.walls.length, 0),
    openings: levelsForStats.reduce((s, l) => s + l.openings.length, 0),
    rooms: levelsForStats.reduce((s, l) => s + l.rooms.length, 0),
    furniture: levelsForStats.reduce((s, l) => s + l.furniture.length, 0),
    stairs: levelsForStats.reduce((s, l) => s + (l.stairs?.length ?? 0), 0),
  };
  return { ok: true, plan, report };
}

function polyArea(poly) {
  let sum = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(sum) / 2;
}

function polyBounds(poly) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of poly) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY };
}

function ptToSegDist(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lsq = dx * dx + dy * dy;
  if (lsq < 1e-9) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  const t = clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lsq, 0, 1);
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

export function auditPlanBasic(plan) {
  const findings = [];
  const levels = Array.isArray(plan.levels) && plan.levels.length > 0
    ? plan.levels
    : [{
        id: plan.activeLevelId ?? 'level_1',
        name: 'Level 1',
        index: 0,
        walls: plan.walls,
        openings: plan.openings,
        rooms: plan.rooms,
        furniture: plan.furniture,
        stairs: plan.stairs ?? [],
        voids: plan.voids ?? [],
      }];
  const isMulti = levels.length > 1;
  const totalEntities = levels.reduce((s, l) => s + l.walls.length + l.rooms.length, 0);
  if (totalEntities === 0) {
    findings.push({ severity: 'pass', title: 'Empty plan', detail: 'No walls or rooms defined.' });
    return findings;
  }

  let totalStairs = 0;
  for (const level of levels) {
    const tag = isMulti ? `[${level.index < 0 ? `B${Math.abs(level.index)}` : `L${level.index + 1}`}] ` : '';

    // 1. Exterior perimeter closure
    const deg = new Map();
    const keyOf = (p) => `${Math.round(p[0] * 100) / 100},${Math.round(p[1] * 100) / 100}`;
    for (const w of level.walls) {
      if (!w.exterior) continue;
      deg.set(keyOf(w.start), (deg.get(keyOf(w.start)) ?? 0) + 1);
      deg.set(keyOf(w.end), (deg.get(keyOf(w.end)) ?? 0) + 1);
    }
    const dangling = [...deg.entries()].filter(([, count]) => count < 2);
    if (dangling.length > 0) {
      findings.push({
        severity: 'error',
        title: `${tag}Open exterior perimeter`,
        detail: `${dangling.length} exterior wall endpoint(s) are not closed.`,
      });
    } else if (level.walls.some((w) => w.exterior)) {
      findings.push({
        severity: 'pass',
        title: `${tag}Watertight exterior shell`,
        detail: 'All exterior wall endpoints meet cleanly.',
      });
    }

    // 2. Room areas & bedroom windows
    const wallMap = new Map(level.walls.map((w) => [w.id, w]));
    for (const room of level.rooms) {
      if (room.zone === 'exterior') continue;
      const area = polyArea(room.polygon);
      const b = polyBounds(room.polygon);
      const shortSpan = Math.min(b.maxX - b.minX, b.maxY - b.minY);
      const isHabitable = room.zone === 'public' || room.zone === 'private';

      if (isHabitable && area < 6.5) {
        findings.push({
          severity: 'error',
          title: `${tag}Room below IRC R304 minimum: ${room.name}`,
          detail: `${area.toFixed(1)} m² (${(area * 10.7639).toFixed(0)} sq ft) < 6.5 m² (70 sq ft).`,
        });
      } else if (isHabitable && shortSpan < 2.13) {
        findings.push({
          severity: 'warning',
          title: `${tag}Narrow habitable span: ${room.name}`,
          detail: `Shortest dimension ${shortSpan.toFixed(2)} m < 2.13 m (7 ft).`,
        });
      }

      if (/bed|master|primary|suite|sleeping|guest/i.test(room.name) && !/bath|wc|closet|laundry|hall|foyer|kitchen|living|dining/i.test(room.name)) {
        let glazingArea = 0;
        for (const op of level.openings) {
          if (op.kind !== 'window' && op.kind !== 'sliding-door') continue;
          const w = wallMap.get(op.wallId);
          if (!w || !w.exterior) continue;
          const len = segLen(w.start, w.end);
          if (len < 1e-4) continue;
          const t = (op.offsetM + op.widthM / 2) / len;
          const mx = w.start[0] + (w.end[0] - w.start[0]) * t;
          const my = w.start[1] + (w.end[1] - w.start[1]) * t;
          const onRoom =
            mx >= b.minX - 0.35 && mx <= b.maxX + 0.35 &&
            my >= b.minY - 0.35 && my <= b.maxY + 0.35 &&
            ptToSegDist([mx, my], w.start, w.end) <= 0.35;
          if (onRoom) glazingArea += op.widthM * op.heightM;
        }
        if (glazingArea <= 0) {
          findings.push({
            severity: 'error',
            title: `${tag}Missing egress window: ${room.name}`,
            detail: 'Sleeping rooms require at least one exterior window (IRC R310).',
          });
        } else if (glazingArea < area * 0.08) {
          findings.push({
            severity: 'warning',
            title: `${tag}Low glazing ratio: ${room.name}`,
            detail: `Glazing ${glazingArea.toFixed(2)} m² is ${((glazingArea / area) * 100).toFixed(1)}% of floor area (IRC R303 target >= 8%).`,
          });
        }
      }
    }

    // 3. Opening bounds
    let badOpenings = 0;
    for (const op of level.openings) {
      const w = wallMap.get(op.wallId);
      if (!w || op.offsetM < -0.01 || op.offsetM + op.widthM > segLen(w.start, w.end) + 0.02) {
        badOpenings += 1;
      }
    }
    if (badOpenings > 0) {
      findings.push({
        severity: 'error',
        title: `${tag}Out-of-bounds openings`,
        detail: `${badOpenings} opening(s) exceed their host wall length or reference missing walls.`,
      });
    } else if (level.openings.length > 0) {
      findings.push({
        severity: 'pass',
        title: `${tag}Opening clearances valid`,
        detail: `All ${level.openings.length} opening(s) fit cleanly inside host walls.`,
      });
    }

    // 4. IRC R311 stair checks
    const stairs = Array.isArray(level.stairs) ? level.stairs : [];
    totalStairs += stairs.length;
    for (const st of stairs) {
      const riserM = st.riseM / Math.max(1, st.riserCount);
      const treadM = st.runLengthM / Math.max(1, st.riserCount - 1);
      if (riserM > 0.197) {
        findings.push({
          severity: 'error',
          title: `${tag}Stair riser too steep (${st.id})`,
          detail: `Riser height ${(riserM * 1000).toFixed(0)} mm (${(riserM / 0.0254).toFixed(2)}") exceeds IRC R311 max 7.75" (197 mm).`,
        });
      }
      if (st.widthM < 0.914) {
        findings.push({
          severity: 'error',
          title: `${tag}Stair too narrow (${st.id})`,
          detail: `Clear width ${(st.widthM * 1000).toFixed(0)} mm (${(st.widthM / 0.0254).toFixed(1)}") is below IRC R311 min 36" (914 mm).`,
        });
      }
      if (st.shape === 'straight' && treadM < 0.254) {
        findings.push({
          severity: 'warning',
          title: `${tag}Shallow stair tread (${st.id})`,
          detail: `Tread depth ${(treadM * 1000).toFixed(0)} mm (${(treadM / 0.0254).toFixed(2)}") is below IRC R311 min 10" (254 mm).`,
        });
      }
    }
  }

  if (isMulti && totalStairs === 0) {
    findings.push({
      severity: 'warning',
      title: 'No vertical circulation stair connecting levels',
      detail: `Plan defines ${levels.length} levels but contains no stair runs.`,
    });
  }

  return findings;
}

export function buildCompactRoomBoxSystemPrompt(units = 'ft') {
  const unitLabel = units === 'm' || units === 'metric' ? 'm' : 'ft';
  return [
    'You are an expert residential architect generating Plinth roomBoxes JSON floorplans.',
    `Always output ONLY a single valid JSON object (no commentary before or after).`,
    `Set "units": "${unitLabel}". Origin (0,0) is top-left (northwest), +x is east, +y is south.`,
    'Adjacent rooms MUST share exact edge coordinates with zero overlap and zero gaps.',
    'Every interior room needs at least one door or archway connecting it to circulation/living.',
    'Every bedroom/master/primary/guest suite MUST have at least one exterior window with area >= 8% of room floor area.',
    'Exterior decks/terraces use "zone": "exterior" and "floorMaterial": "decking".',
    `Allowed zones: ${ROOM_ZONES.join(', ')}.`,
    `Allowed floorMaterial: ${FLOOR_MATERIAL_IDS.join(', ')}.`,
    `Allowed furniture IDs: ${FURNITURE_CATALOG_IDS.join(', ')}.`,
    'Schema shape:',
    '{"name":"Plan Name","units":"' + unitLabel + '","ceilingHeight":' + (unitLabel === 'ft' ? 9 : 2.8) + ',"roomBoxes":[{"id":"living","name":"Living Room","zone":"public","x":0,"y":0,"width":16,"depth":14,"floorMaterial":"oak","doors":[{"wall":"west","offset":4,"width":3,"kind":"door"}],"windows":[{"wall":"north","offset":3,"width":7,"height":5,"sillHeight":2.5}],"furniture":["rug-rect","sofa-3seat","coffee-table"]}]}',
  ].join('\n');
}

export function printAuditSummary(plan, report, findings) {
  console.log(`\nPlinth Plan Validation — ${plan.meta.name}`);
  console.log(`Dialect: ${report.dialect} | Schema: v${plan.schemaVersion ?? 1} | Units: ${plan.meta.units}`);
  console.log(
    `Entities: ${report.stats.levels ?? 1} level(s), ${report.stats.rooms} rooms, ${report.stats.walls} walls, ${report.stats.openings} openings, ${report.stats.furniture} furniture, ${report.stats.stairs ?? 0} stairs`,
  );
  if (report.fixesApplied.length > 0) {
    console.log('\nFixes Applied:');
    for (const f of report.fixesApplied) console.log(`  • ${f}`);
  }
  if (report.warnings.length > 0) {
    console.log('\nWarnings:');
    for (const w of report.warnings) console.log(`  ! ${w}`);
  }
  console.log('\nAudit Findings:');
  for (const fn of findings) {
    const icon = fn.severity === 'error' ? '[ERR ]' : fn.severity === 'warning' ? '[WARN]' : '[PASS]';
    console.log(`  ${icon} ${fn.title} — ${fn.detail}`);
  }
}

function main() {
  const args = process.argv.slice(2);
  let inputPath = null;
  let outPath = null;
  let inPlace = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--fix') inPlace = true;
    else if (a === '--out') outPath = args[++i] ?? null;
    else if (a === '-h' || a === '--help') {
      console.log('Usage: node scripts/validate-plan.mjs <input.json> [--fix] [--out <output.json>]');
      process.exit(0);
    } else if (!inputPath) {
      inputPath = a;
    }
  }

  if (!inputPath) {
    console.error('Usage: node scripts/validate-plan.mjs <input.json> [--fix] [--out <output.json>]');
    process.exit(1);
  }

  const resolved = path.resolve(inputPath);
  if (!fs.existsSync(resolved)) {
    console.error(`File not found: ${resolved}`);
    process.exit(1);
  }
  const stat = fs.statSync(resolved);
  if (stat.size > MAX_INPUT_CHARS) {
    console.error(`File exceeds maximum size (${MAX_INPUT_CHARS} bytes).`);
    process.exit(1);
  }

  const raw = fs.readFileSync(resolved, 'utf8');
  const result = healAndCompilePlan(raw);
  if (!result.ok || !result.plan) {
    console.error('Validation failed:');
    for (const err of result.report.errors) console.error(`  [ERR] ${err}`);
    process.exit(1);
  }

  const findings = auditPlanBasic(result.plan);
  printAuditSummary(result.plan, result.report, findings);

  const writeTarget = outPath ? path.resolve(outPath) : inPlace ? resolved : null;
  if (writeTarget) {
    fs.mkdirSync(path.dirname(writeTarget), { recursive: true });
    fs.writeFileSync(writeTarget, `${JSON.stringify(result.plan, null, 2)}\n`, 'utf8');
    console.log(`\nWrote healed canonical plan to ${writeTarget}`);
  }

  const hasErrors = findings.some((f) => f.severity === 'error');
  process.exit(hasErrors ? 1 : 0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
