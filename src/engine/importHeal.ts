import { getFurnitureSpec } from '../catalog/furniture';
import {
  FLOOR_MATERIAL_IDS,
  FURNITURE_CATALOG_IDS,
  OPENING_KINDS,
  OPENING_SWINGS,
  PlinthPlanSchema,
  ROOM_ZONES,
  SiteTopographySchema,
  STAIR_SHAPES,
  syncActiveLevelFields,
  type FloorLevel,
  type FloorMaterialId,
  type FloorVoid,
  type FurnitureCatalogId,
  type FurnitureItem,
  type ImportHealReport,
  type ImportHealResult,
  type MeasurementLine,
  type Opening,
  type OpeningKind,
  type OpeningSwing,
  type PlinthPlan,
  type Point2D,
  type Room,
  type RoomZone,
  type SiteTopography,
  type StairRun,
  type StairShape,
  type UnitSystem,
  type WallSegment,
} from '../schema/plan';

const MAX_INPUT_CHARS = 2_000_000;
const MAX_NESTING_DEPTH = 20;
const FT_TO_M = 0.3048;
const SNAP_TOL_M = 0.12;
const COORD_EPS = 1e-3;
const MIN_WALL_LEN_M = 0.08;

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

const FLOOR_MATERIAL_SET = new Set<string>(FLOOR_MATERIAL_IDS);
const FURNITURE_ID_SET = new Set<string>(FURNITURE_CATALOG_IDS);
const ROOM_ZONE_SET = new Set<string>(ROOM_ZONES);
const OPENING_KIND_SET = new Set<string>(OPENING_KINDS);
const OPENING_SWING_SET = new Set<string>(OPENING_SWINGS);
const STAIR_SHAPE_SET = new Set<string>(STAIR_SHAPES);

/* -------------------------------------------------------------------------- */
/* Tiny Self-Contained Geometry & Rounding Helpers                            */
/* -------------------------------------------------------------------------- */

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function dist(a: Point2D, b: Point2D): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function asNum(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const parsed = Number(v);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function sanitizeText(v: unknown, fallback: string, maxLen: number): string {
  if (typeof v !== 'string') return fallback;
  const cleaned = v
    .replace(/[<>]/g, '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return fallback;
  return cleaned.slice(0, maxLen);
}

function sanitizeId(v: unknown, fallback: string): string {
  if (typeof v !== 'string') return fallback;
  const cleaned = v
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 64);
  return cleaned.length > 0 ? cleaned : fallback;
}

function sanitizeHexColor(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const trimmed = v.trim();
  return HEX_COLOR_RE.test(trimmed) ? trimmed.toLowerCase() : undefined;
}

function ensureUniqueId(base: string, used: Set<string>): string {
  let candidate = base.slice(0, 64);
  if (!used.has(candidate)) {
    used.add(candidate);
    return candidate;
  }
  let n = 2;
  while (used.has(`${base.slice(0, 56)}_${n}`)) n += 1;
  candidate = `${base.slice(0, 56)}_${n}`;
  used.add(candidate);
  return candidate;
}

/* -------------------------------------------------------------------------- */
/* Security: Prototype Pollution Stripping & Depth Limiting                   */
/* -------------------------------------------------------------------------- */

function stripDangerousKeys(
  value: unknown,
  depth = 0,
  strippedCount = { n: 0 },
): { value: unknown; stripped: number; depthExceeded: boolean } {
  if (depth > MAX_NESTING_DEPTH) {
    return { value: null, stripped: strippedCount.n, depthExceeded: true };
  }
  if (value === null || typeof value !== 'object') {
    return { value, stripped: strippedCount.n, depthExceeded: false };
  }
  if (Array.isArray(value)) {
    const out: unknown[] = [];
    const cap = Math.min(value.length, 2000);
    for (let i = 0; i < cap; i++) {
      const res = stripDangerousKeys(value[i], depth + 1, strippedCount);
      if (res.depthExceeded) return { value: null, stripped: strippedCount.n, depthExceeded: true };
      out.push(res.value);
    }
    return { value: out, stripped: strippedCount.n, depthExceeded: false };
  }

  const out: Record<string, unknown> = Object.create(null);
  const src = value as Record<string, unknown>;
  for (const key of Object.keys(src)) {
    if (DANGEROUS_KEYS.has(key)) {
      strippedCount.n += 1;
      continue;
    }
    const res = stripDangerousKeys(src[key], depth + 1, strippedCount);
    if (res.depthExceeded) return { value: null, stripped: strippedCount.n, depthExceeded: true };
    out[key] = res.value;
  }
  return { value: out, stripped: strippedCount.n, depthExceeded: false };
}

function safeJsonParseObject(raw: string): { data?: unknown; stripped: number; error?: string; extractedFrom?: string } {
  const tryParse = (candidate: string): { ok: true; data: unknown } | { ok: false } => {
    try {
      const parsed: unknown = JSON.parse(candidate, (k, v: unknown) => {
        if (DANGEROUS_KEYS.has(k)) return undefined;
        return v;
      });
      if (parsed && typeof parsed === 'object') return { ok: true, data: parsed };
      return { ok: false };
    } catch {
      return { ok: false };
    }
  };

  let extractedFrom: string | undefined;
  let parsedData: unknown;
  const trimmed = raw.trim();

  // 1) Direct raw JSON
  const direct = tryParse(trimmed);
  if (direct.ok) {
    parsedData = direct.data;
  } else {
    // 2) Markdown code fences (```json ... ``` or ``` ... ```)
    const fenceRe = /```(?:json|JSON)?\s*\r?\n?([\s\S]*?)```/g;
    let match: RegExpExecArray | null;
    while ((match = fenceRe.exec(trimmed)) !== null) {
      const body = match[1]?.trim();
      if (!body) continue;
      const attempt = tryParse(body);
      if (attempt.ok) {
        parsedData = attempt.data;
        extractedFrom = 'markdown code fence';
        break;
      }
    }
  }

  // 3) Outermost balanced { ... } surrounded by prose
  if (parsedData === undefined) {
    const start = trimmed.indexOf('{');
    if (start !== -1) {
      let depth = 0;
      let inString = false;
      let escaped = false;
      let end = -1;
      for (let i = start; i < trimmed.length; i++) {
        const ch = trimmed[i]!;
        if (inString) {
          if (escaped) escaped = false;
          else if (ch === '\\') escaped = true;
          else if (ch === '"') inString = false;
          continue;
        }
        if (ch === '"') inString = true;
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
        const slice = trimmed.slice(start, end + 1);
        const attempt = tryParse(slice);
        if (attempt.ok) {
          parsedData = attempt.data;
          extractedFrom = 'embedded JSON object in prose';
        }
      }
    }
  }

  if (parsedData === undefined) {
    return { stripped: 0, error: 'Could not locate a valid JSON object in the input.' };
  }

  // Also count dangerous keys in raw text (since JSON.parse reviver skipped them silently)
  const rawDangerousMatches =
    raw.match(/"(?:__proto__|constructor|prototype)"\s*:/g)?.length ?? 0;

  const cleaned = stripDangerousKeys(parsedData);
  if (cleaned.depthExceeded) {
    return {
      stripped: cleaned.stripped + rawDangerousMatches,
      error: `JSON nesting depth exceeds limit (${MAX_NESTING_DEPTH}).`,
    };
  }

  return {
    data: cleaned.value,
    stripped: cleaned.stripped + rawDangerousMatches,
    extractedFrom,
  };
}

/* -------------------------------------------------------------------------- */
/* Fuzzy Aliasing (Materials, Zones, Furniture)                               */
/* -------------------------------------------------------------------------- */

export function resolveFloorMaterial(raw: unknown, zone?: RoomZone): FloorMaterialId {
  if (typeof raw === 'string') {
    const s = raw.trim().toLowerCase().replace(/[_-]+/g, ' ');
    if (FLOOR_MATERIAL_SET.has(s)) return s as FloorMaterialId;
    if (/deck|patio|veranda|porch|cedar|teak|wood deck/.test(s)) return 'decking';
    if (/herringbone|parquet|chevron/.test(s)) return 'parquet';
    if (/walnut|dark wood|espresso|mahogany/.test(s)) return 'walnut';
    if (/oak|wood|hardwood|timber|plank|maple|ash|laminate/.test(s)) return 'oak';
    if (/terrazzo|aggregate|speckle/.test(s)) return 'terrazzo';
    if (/limestone|travertine|marble|tile|ceramic|porcelain|stone/.test(s)) return 'limestone';
    if (/slate|basalt|dark tile|dark stone|granite/.test(s)) return 'slate';
    if (/concrete|cement|slab|epoxy|microcement/.test(s)) return 'concrete';
    if (/carpet|rug|wool|broadloom/.test(s)) return 'carpet';
  }
  if (zone === 'exterior') return 'decking';
  if (zone === 'service') return 'limestone';
  return 'oak';
}

function resolveRoomZone(raw: unknown, name: string): RoomZone {
  if (typeof raw === 'string') {
    const s = raw.trim().toLowerCase();
    if (ROOM_ZONE_SET.has(s)) return s as RoomZone;
    if (/exterior|outdoor|terrace|deck|balcony|patio|porch|veranda|yard/.test(s)) return 'exterior';
    if (/private|bed|sleep|master|primary|suite|nursery/.test(s)) return 'private';
    if (/service|wet|bath|wc|utility|mech|laundry|pantry|storage|closet|core|resilience/.test(s)) {
      return 'service';
    }
    if (/circ|hall|corridor|entry|foyer|lobby|stair|passage|vestibule/.test(s)) return 'circulation';
    if (/public|living|great|dining|kitchen|studio|lounge|family|office/.test(s)) return 'public';
  }
  const n = name.toLowerCase();
  if (/terrace|deck|balcony|patio|porch|veranda|courtyard|lanai|loggia/.test(n)) return 'exterior';
  if (/bed|master|primary|suite|sleeping|guest room/.test(n)) return 'private';
  if (/bath|wc|restroom|toilet|powder|laundry|utility|mech|resilience|cistern|pantry|closet|storage|mudroom/.test(n)) {
    return 'service';
  }
  if (/hall|corridor|entry|foyer|vestibule|landing|stair|passage/.test(n)) return 'circulation';
  return 'public';
}

const FURNITURE_ALIAS_RULES: ReadonlyArray<[RegExp, FurnitureCatalogId]> = [
  [/\bsectional\b|\bl[- ]?sofa\b|\bcorner sofa\b/, 'sofa-sectional'],
  [/\bsofa\b|\bcouch\b|\bloveseat\b|\bsettee\b|\bdaybed\b/, 'sofa-3seat'],
  [/\barmchair\b|\blounge chair\b|\baccent chair\b|\bclub chair\b|\brecliner\b/, 'armchair'],
  [/\bcoffee table\b|\blow table\b|\bcenter table\b/, 'coffee-table'],
  [/\bside table\b|\bend table\b|\baccent table\b/, 'side-table'],
  [/\bmedia console\b|\btv stand\b|\btv console\b|\bcredenza\b|\bentertainment\b/, 'media-console'],
  [/\bbookshelf\b|\bbookcase\b|\bshelving\b|\bshelf\b/, 'bookshelf'],
  [/\brug\b|\barea rug\b|\bcarpet\b/, 'rug-rect'],
  [/\bking\b/, 'bed-king'],
  [/\bqueen\b|\bdouble bed\b|\bfull bed\b|\bbed\b/, 'bed-queen'],
  [/\btwin\b|\bsingle bed\b|\bbunk\b/, 'bed-twin'],
  [/\bnightstand\b|\bbedside\b|\bnight table\b/, 'nightstand'],
  [/\bdresser\b|\bchest of drawers\b|\bdrawers\b/, 'dresser'],
  [/\bwardrobe\b|\barmoire\b|\bcloset\b/, 'wardrobe'],
  [/\bvanity desk\b|\bvanity table\b|\bmakeup table\b/, 'vanity-table'],
  [/\bcorner counter\b|\bl[- ]?counter\b/, 'counter-corner'],
  [/\bisland\b|\bkitchen island\b|\bbreakfast bar\b/, 'kitchen-island'],
  [/\bsink\b|\bkitchen sink\b/, 'sink-unit'],
  [/\brange\b|\bstove\b|\bcooktop\b|\boven\b/, 'range-stove'],
  [/\bfridge\b|\brefrigerator\b|\bfreezer\b/, 'fridge'],
  [/\bcounter\b|\bbase cabinet\b|\bcabinet\b|\bkitchenette\b/, 'counter-base'],
  [/\bdining.*6\b|\b6[- ]?seat\b|\blarge dining\b/, 'dining-table-6'],
  [/\bdining.*4\b|\b4[- ]?seat\b|\bdining table\b|\bdining\b|\btable\b/, 'dining-table-4'],
  [/\btoilet\b|\bwc\b|\bwater closet\b|\bcommode\b/, 'toilet'],
  [/\bbath vanity\b|\bvanity\b|\bwashbasin\b|\blavatory\b|\bdouble vanity\b/, 'bath-vanity'],
  [/\bshower\b|\bshower stall\b|\bwalk[- ]?in shower\b/, 'shower-stall'],
  [/\bbathtub\b|\btub\b|\bfreestanding tub\b|\bsoaking tub\b/, 'bathtub'],
  [/\blinen\b|\btowel cabinet\b/, 'linen-cabinet'],
  [/\bwasher\b|\bdryer\b|\blaundry\b|\bw\/d\b/, 'washer-dryer'],
  [/\bl[- ]?desk\b|\bcorner desk\b/, 'desk-l'],
  [/\boffice chair\b|\btask chair\b|\bdesk chair\b|\bswivel chair\b/, 'office-chair'],
  [/\bdining chair\b|\bside chair\b|\bchair\b|\bstool\b/, 'dining-chair'],
  [/\bdesk\b|\bworkstation\b|\bwork table\b|\bstudy table\b/, 'desk-rect'],
  [/\bfiling\b|\bfile cabinet\b/, 'filing-cabinet'],
  [/\bfloor lamp\b|\blamp\b|\bstanding light\b/, 'floor-lamp'],
  [/\bsmall plant\b|\btable plant\b|\bpotted herb\b/, 'planter-small'],
  [/\bplanter\b|\bplant\b|\bficus\b|\btree\b/, 'planter-large'],
  [/\bwater heater\b|\bboiler\b|\bheat pump\b|\bhot water\b/, 'water-heater'],
  [/\bbattery\b|\bpowerwall\b|\bess\b|\blfp\b|\bstorage rack\b/, 'battery-wall'],
  [/\binverter\b|\bsolar\b|\bpanelboard\b|\bbreaker\b|\belectrical\b/, 'inverter-rack'],
  [/\bcistern\b|\bwater tank\b|\brainwater\b|\btank\b/, 'cistern-tank'],
  [/\bbench\b|\bentry bench\b|\bshoe bench\b/, 'entry-bench'],
];

export function resolveFurnitureCatalogId(raw: unknown): FurnitureCatalogId | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;
  if (FURNITURE_ID_SET.has(trimmed)) return trimmed as FurnitureCatalogId;
  const normalized = trimmed.replace(/[_-]+/g, ' ');
  const hyphenated = trimmed.replace(/[\s_]+/g, '-');
  if (FURNITURE_ID_SET.has(hyphenated)) return hyphenated as FurnitureCatalogId;
  for (const [pattern, id] of FURNITURE_ALIAS_RULES) {
    if (pattern.test(normalized)) return id;
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/* Collinear Shared-Wall Compiler (for room-boxes & cad-spec-v1)              */
/* -------------------------------------------------------------------------- */

interface NormalizedBoxOpening {
  wall: 'north' | 'south' | 'east' | 'west';
  kind: OpeningKind;
  offsetM?: number;
  widthM?: number;
  heightM?: number;
  sillHeightM?: number;
  swing?: OpeningSwing;
}

interface NormalizedBoxFurniture {
  catalogId: FurnitureCatalogId;
  label?: string;
  x?: number;
  y?: number;
  rotationDeg?: number;
  widthM?: number;
  depthM?: number;
  heightM?: number;
  color?: string;
}

interface NormalizedRoomBox {
  id: string;
  name: string;
  zone: RoomZone;
  x: number;
  y: number;
  width: number;
  depth: number;
  floorMaterial: FloorMaterialId;
  fflOffsetM: number;
  openings: NormalizedBoxOpening[];
  furniture: NormalizedBoxFurniture[];
}

interface EdgeSegment {
  axis: 'h' | 'v';
  coord: number; // y for horizontal, x for vertical
  start: number; // min x or min y
  end: number;   // max x or max y
}

function defaultOpeningDims(kind: OpeningKind): { widthM: number; heightM: number; sillHeightM: number; swing: OpeningSwing; openRatio: number } {
  switch (kind) {
    case 'window':
      return { widthM: 1.5, heightM: 1.35, sillHeightM: 0.9, swing: 'none', openRatio: 0 };
    case 'sliding-door':
      return { widthM: 2.2, heightM: 2.15, sillHeightM: 0, swing: 'none', openRatio: 0.25 };
    case 'archway':
      return { widthM: 1.6, heightM: 2.35, sillHeightM: 0, swing: 'none', openRatio: 1 };
    case 'door':
    default:
      return { widthM: 0.9, heightM: 2.1, sillHeightM: 0, swing: 'right-in', openRatio: 0 };
  }
}

function packFurnitureInBox(
  box: NormalizedRoomBox,
  usedIds: Set<string>,
  fixes: string[],
): FurnitureItem[] {
  const result: FurnitureItem[] = [];
  const wallInset = 0.22;
  const gap = 0.22;

  const autoItems: NormalizedBoxFurniture[] = [];
  for (const item of box.furniture) {
    const spec = getFurnitureSpec(item.catalogId);
    const widthM = clamp(item.widthM ?? spec.defaultWidthM, 0.2, Math.max(0.25, box.width - 0.1));
    const depthM = clamp(item.depthM ?? spec.defaultDepthM, 0.2, Math.max(0.25, box.depth - 0.1));
    const heightM = clamp(item.heightM ?? spec.defaultHeightM, 0.02, 5);
    if (isFiniteNum(item.x) && isFiniteNum(item.y)) {
      result.push({
        id: ensureUniqueId(`furn_${box.id}`, usedIds),
        catalogId: item.catalogId,
        label: item.label,
        x: round3(item.x),
        y: round3(item.y),
        rotationDeg: clamp(item.rotationDeg ?? 0, -360, 360),
        widthM: round3(widthM),
        depthM: round3(depthM),
        heightM: round3(heightM),
        color: item.color ?? spec.defaultColor,
      });
    } else {
      autoItems.push({ ...item, widthM, depthM, heightM });
    }
  }

  if (autoItems.length === 0) return result;

  // Place rugs centered under the room first without consuming grid space
  const nonRugs: NormalizedBoxFurniture[] = [];
  for (const item of autoItems) {
    if (item.catalogId === 'rug-rect') {
      const spec = getFurnitureSpec(item.catalogId);
      const rw = clamp(item.widthM ?? spec.defaultWidthM, 0.6, Math.max(0.7, box.width - 0.6));
      const rd = clamp(item.depthM ?? spec.defaultDepthM, 0.6, Math.max(0.7, box.depth - 0.6));
      result.push({
        id: ensureUniqueId(`furn_${box.id}`, usedIds),
        catalogId: item.catalogId,
        label: item.label,
        x: round3(box.x + box.width / 2),
        y: round3(box.y + box.depth / 2),
        rotationDeg: clamp(item.rotationDeg ?? 0, -360, 360),
        widthM: round3(rw),
        depthM: round3(rd),
        heightM: round3(item.heightM ?? spec.defaultHeightM),
        color: item.color ?? spec.defaultColor,
      });
    } else {
      nonRugs.push(item);
    }
  }

  // Row-based grid packer inside the padded room box
  const usableMinX = box.x + wallInset;
  const usableMaxX = box.x + box.width - wallInset;
  const usableMinY = box.y + wallInset;
  const usableMaxY = box.y + box.depth - wallInset;
  const usableW = Math.max(0.6, usableMaxX - usableMinX);
  const usableD = Math.max(0.6, usableMaxY - usableMinY);

  let cursorX = usableMinX;
  let cursorY = usableMinY;
  let rowHeight = 0;

  for (const item of nonRugs) {
    const spec = getFurnitureSpec(item.catalogId);
    const w = clamp(item.widthM ?? spec.defaultWidthM, 0.25, usableW);
    const d = clamp(item.depthM ?? spec.defaultDepthM, 0.25, usableD);
    const h = clamp(item.heightM ?? spec.defaultHeightM, 0.02, 5);

    if (cursorX + w > usableMaxX + COORD_EPS && cursorX > usableMinX + COORD_EPS) {
      cursorX = usableMinX;
      cursorY += rowHeight + gap;
      rowHeight = 0;
    }

    const cx = clamp(cursorX + w / 2, box.x + w / 2 + 0.05, box.x + box.width - w / 2 - 0.05);
    const cy = clamp(cursorY + d / 2, box.y + d / 2 + 0.05, box.y + box.depth - d / 2 - 0.05);

    result.push({
      id: ensureUniqueId(`furn_${box.id}`, usedIds),
      catalogId: item.catalogId,
      label: item.label,
      x: round3(cx),
      y: round3(cy),
      rotationDeg: clamp(item.rotationDeg ?? 0, -360, 360),
      widthM: round3(w),
      depthM: round3(d),
      heightM: round3(h),
      color: item.color ?? spec.defaultColor,
    });

    cursorX += w + gap;
    rowHeight = Math.max(rowHeight, d);
  }

  fixes.push(`Auto-packed ${autoItems.length} furniture item(s) inside "${box.name}".`);
  return result;
}

interface CompiledLevelEntities {
  walls: WallSegment[];
  openings: Opening[];
  rooms: Room[];
  furniture: FurnitureItem[];
}

function compileBoxesToEntities(
  boxes: NormalizedRoomBox[],
  ceilingHeightM: number,
  extraDoors: Array<{ xM: number; yM: number; widthM: number; orientation?: 'horizontal' | 'vertical' }>,
  report: ImportHealReport,
  idPrefix = '',
  labelSuffix = '',
): CompiledLevelEntities {
  const usedWallIds = new Set<string>();
  const usedOpeningIds = new Set<string>();
  const usedRoomIds = new Set<string>();
  const usedFurnIds = new Set<string>();

  const rooms: Room[] = [];
  const furniture: FurnitureItem[] = [];
  const interiorEdges: EdgeSegment[] = [];

  for (const box of boxes) {
    const rid = ensureUniqueId(idPrefix ? `${idPrefix}_${box.id}` : box.id, usedRoomIds);
    const x0 = round3(box.x);
    const y0 = round3(box.y);
    const x1 = round3(box.x + box.width);
    const y1 = round3(box.y + box.depth);

    rooms.push({
      id: rid,
      name: box.name,
      zone: box.zone,
      polygon: [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
      ],
      floorMaterial: box.floorMaterial,
      fflOffsetM: round3(clamp(box.fflOffsetM, -1.5, 3)),
    });

    // Only enclosed interior rooms contribute structural/partition wall edges.
    // Exterior terraces/decks share the boundary wall of the adjacent interior room.
    if (box.zone !== 'exterior') {
      interiorEdges.push({ axis: 'h', coord: y0, start: x0, end: x1 }); // north
      interiorEdges.push({ axis: 'h', coord: y1, start: x0, end: x1 }); // south
      interiorEdges.push({ axis: 'v', coord: x0, start: y0, end: y1 }); // west
      interiorEdges.push({ axis: 'v', coord: x1, start: y0, end: y1 }); // east
    }

    furniture.push(...packFurnitureInBox({ ...box, id: rid }, usedFurnIds, report.fixesApplied));
  }

  // Group collinear edges within 0.05m tolerance and split into atomic deduplicated segments
  const buildAxisWalls = (axis: 'h' | 'v'): WallSegment[] => {
    const list = interiorEdges.filter((e) => e.axis === axis);
    list.sort((a, b) => a.coord - b.coord);

    const groups: Array<{ coord: number; edges: EdgeSegment[] }> = [];
    for (const edge of list) {
      const existing = groups.find((g) => Math.abs(g.coord - edge.coord) <= 0.05);
      if (existing) {
        existing.edges.push(edge);
      } else {
        groups.push({ coord: edge.coord, edges: [edge] });
      }
    }

    const out: WallSegment[] = [];
    for (const group of groups) {
      // Collect sorted unique breakpoints
      const rawPts: number[] = [];
      for (const e of group.edges) {
        rawPts.push(e.start, e.end);
      }
      rawPts.sort((a, b) => a - b);
      const pts: number[] = [];
      for (const p of rawPts) {
        if (pts.length === 0 || p - pts[pts.length - 1]! > 0.02) {
          pts.push(round3(p));
        }
      }

      for (let i = 0; i < pts.length - 1; i++) {
        const s = pts[i]!;
        const e = pts[i + 1]!;
        const mid = (s + e) / 2;
        if (e - s < MIN_WALL_LEN_M) continue;

        let coverCount = 0;
        for (const edge of group.edges) {
          if (mid >= edge.start - 0.02 && mid <= edge.end + 0.02) {
            coverCount += 1;
          }
        }
        if (coverCount === 0) continue;

        const exterior = coverCount === 1;
        const c = round3(group.coord);
        const start: Point2D = axis === 'h' ? [s, c] : [c, s];
        const end: Point2D = axis === 'h' ? [e, c] : [c, e];

        out.push({
          id: ensureUniqueId(`${idPrefix ? `${idPrefix}_` : ''}${exterior ? 'w_ext' : 'w_int'}`, usedWallIds),
          start,
          end,
          thicknessM: exterior ? 0.2 : 0.12,
          structural: exterior,
          exterior,
        });
      }
    }
    return out;
  };

  const walls: WallSegment[] = [...buildAxisWalls('h'), ...buildAxisWalls('v')];
  const openings: Opening[] = [];

  const wallMatches = (
    w: WallSegment,
    axis: 'h' | 'v',
    coord: number,
    worldPosAlong: number,
  ): boolean => {
    const isH = Math.abs(w.start[1] - w.end[1]) < 0.05;
    if ((axis === 'h') !== isH) return false;
    const wc = axis === 'h' ? w.start[1] : w.start[0];
    if (Math.abs(wc - coord) > 0.08) return false;
    const minP = axis === 'h' ? Math.min(w.start[0], w.end[0]) : Math.min(w.start[1], w.end[1]);
    const maxP = axis === 'h' ? Math.max(w.start[0], w.end[0]) : Math.max(w.start[1], w.end[1]);
    return worldPosAlong >= minP - 0.05 && worldPosAlong <= maxP + 0.05;
  };

  const hasDuplicateOpening = (wallId: string, offsetM: number, widthM: number, kind: OpeningKind): boolean => {
    return openings.some(
      (o) =>
        o.wallId === wallId &&
        o.kind === kind &&
        Math.abs(o.offsetM + o.widthM / 2 - (offsetM + widthM / 2)) < 0.35,
    );
  };

  const attachOpeningToWall = (
    wall: WallSegment,
    kind: OpeningKind,
    desiredCenterOffsetM: number,
    desiredWidthM: number,
    heightM: number,
    sillHeightM: number,
    swing: OpeningSwing,
    openRatio: number,
  ): boolean => {
    const len = dist(wall.start, wall.end);
    if (len < 0.34) return false;
    const margin = len > 0.7 ? 0.08 : 0.02;
    const maxW = Math.max(0.3, len - margin * 2);
    const widthM = round3(clamp(desiredWidthM, 0.3, maxW));
    const rawOffset = desiredCenterOffsetM - widthM / 2;
    const offsetM = round3(clamp(rawOffset, margin, Math.max(margin, len - widthM - margin)));

    if (hasDuplicateOpening(wall.id, offsetM, widthM, kind)) return false;

    const baseOpId = kind === 'window' ? 'win' : kind === 'sliding-door' ? 'sld' : 'dr';
    openings.push({
      id: ensureUniqueId(idPrefix ? `${idPrefix}_${baseOpId}` : baseOpId, usedOpeningIds),
      wallId: wall.id,
      kind,
      offsetM,
      widthM,
      heightM: round3(clamp(heightM, 0.3, Math.min(4.5, ceilingHeightM - 0.1))),
      sillHeightM: round3(clamp(sillHeightM, 0, Math.max(0, ceilingHeightM - 0.4))),
      swing,
      openRatio: clamp(openRatio, 0, 1),
    });
    return true;
  };

  // Attach declared room-box doors & windows
  for (const box of boxes) {
    if (box.zone === 'exterior') continue;
    for (const op of box.openings) {
      const defaults = defaultOpeningDims(op.kind);
      const axis: 'h' | 'v' = op.wall === 'north' || op.wall === 'south' ? 'h' : 'v';
      const coord =
        op.wall === 'north'
          ? box.y
          : op.wall === 'south'
            ? box.y + box.depth
            : op.wall === 'west'
              ? box.x
              : box.x + box.width;
      const edgeStart = axis === 'h' ? box.x : box.y;
      const edgeLen = axis === 'h' ? box.width : box.depth;
      const desiredW = op.widthM ?? defaults.widthM;
      const relCenter = isFiniteNum(op.offsetM)
        ? op.offsetM + desiredW / 2
        : edgeLen / 2;
      const worldCenter = edgeStart + clamp(relCenter, 0.15, Math.max(0.15, edgeLen - 0.15));

      const host =
        walls.find((w) => wallMatches(w, axis, coord, worldCenter)) ??
        walls.find((w) => {
          const isH = Math.abs(w.start[1] - w.end[1]) < 0.05;
          if ((axis === 'h') !== isH) return false;
          const wc = axis === 'h' ? w.start[1] : w.start[0];
          if (Math.abs(wc - coord) > 0.1) return false;
          const minP = axis === 'h' ? Math.min(w.start[0], w.end[0]) : Math.min(w.start[1], w.end[1]);
          const maxP = axis === 'h' ? Math.max(w.start[0], w.end[0]) : Math.max(w.start[1], w.end[1]);
          return maxP > edgeStart + 0.05 && minP < edgeStart + edgeLen - 0.05;
        });

      if (!host) {
        report.warnings.push(`Could not match ${op.kind} on ${op.wall} edge of "${box.name}"${labelSuffix} to a compiled wall.`);
        continue;
      }

      const hostStart = axis === 'h' ? host.start[0] : host.start[1];
      const hostCenterOffset = worldCenter - hostStart;
      const ok = attachOpeningToWall(
        host,
        op.kind,
        hostCenterOffset,
        desiredW,
        op.heightM ?? defaults.heightM,
        op.sillHeightM ?? defaults.sillHeightM,
        op.swing ?? defaults.swing,
        defaults.openRatio,
      );
      if (!ok) {
        report.warnings.push(`Skipped duplicate or oversized ${op.kind} on "${box.name}"${labelSuffix} (${op.wall}).`);
      }
    }
  }

  // Attach global CAD-spec doors by (x, y) coordinates
  for (const d of extraDoors) {
    let bestWall: WallSegment | null = null;
    let bestDist = Infinity;
    let bestAlong = 0;

    for (const w of walls) {
      const isH = Math.abs(w.start[1] - w.end[1]) < 0.05;
      if (d.orientation === 'horizontal' && !isH) continue;
      if (d.orientation === 'vertical' && isH) continue;
      const dx = w.end[0] - w.start[0];
      const dy = w.end[1] - w.start[1];
      const lenSq = dx * dx + dy * dy;
      if (lenSq < 1e-6) continue;
      const t = clamp(((d.xM - w.start[0]) * dx + (d.yM - w.start[1]) * dy) / lenSq, 0, 1);
      const px = w.start[0] + t * dx;
      const py = w.start[1] + t * dy;
      const dd = Math.hypot(d.xM - px, d.yM - py);
      if (dd < bestDist) {
        bestDist = dd;
        bestWall = w;
        bestAlong = t * Math.sqrt(lenSq);
      }
    }

    if (bestWall && bestDist <= 0.75) {
      attachOpeningToWall(bestWall, 'door', bestAlong, d.widthM, 2.1, 0, 'right-in', 0);
    } else {
      report.warnings.push(`Dropped CAD door at (${round3(d.xM)}m, ${round3(d.yM)}m) — no wall within 0.75m.`);
    }
  }

  const dedupCount = interiorEdges.length - walls.length;
  if (dedupCount > 0) {
    report.fixesApplied.push(
      `Compiled ${boxes.length} room box(es)${labelSuffix} into ${walls.length} deduplicated wall segment(s).`,
    );
  }

  return { walls, openings, rooms, furniture };
}

function compileBoxesToPlan(
  boxes: NormalizedRoomBox[],
  metaInput: {
    name: string;
    description?: string;
    units: UnitSystem;
    ceilingHeightM: number;
    gridModuleM: number;
    sourceKind: 'agent-import' | 'agent-cli';
    prompt?: string;
    model?: string;
    notes?: string[];
  },
  extraDoors: Array<{ xM: number; yM: number; widthM: number; orientation?: 'horizontal' | 'vertical' }>,
  report: ImportHealReport,
): PlinthPlan {
  const { walls, openings, rooms, furniture } = compileBoxesToEntities(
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
      description: metaInput.description,
      units: metaInput.units,
      ceilingHeightM: round3(clamp(metaInput.ceilingHeightM, 2.1, 6)),
      gridModuleM: round3(clamp(metaInput.gridModuleM, 0.05, 2)),
      source: {
        kind: metaInput.sourceKind,
        prompt: metaInput.prompt?.slice(0, 1000),
        model: metaInput.model?.slice(0, 120),
        notes: metaInput.notes?.slice(0, 40),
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

/* -------------------------------------------------------------------------- */
/* Shared Helpers: Stairs, Voids, Optional Site                               */
/* -------------------------------------------------------------------------- */

function healStairs(
  rawStairs: unknown,
  report: ImportHealReport,
  scale = 1,
  defaultRiseM = 2.95,
  idPrefix = '',
  labelSuffix = '',
): StairRun[] {
  if (!Array.isArray(rawStairs)) return [];
  const usedIds = new Set<string>();
  const out: StairRun[] = [];
  for (let i = 0; i < Math.min(rawStairs.length, 40); i++) {
    const rs = rawStairs[i];
    if (!rs || typeof rs !== 'object') continue;
    const obj = rs as Record<string, unknown>;
    const xRaw = asNum(obj.x);
    const yRaw = asNum(obj.y);
    if (xRaw === undefined || yRaw === undefined) {
      report.warnings.push(`Skipped stair #${i + 1}${labelSuffix}: missing x/y coordinates.`);
      continue;
    }
    const widthVal = asNum(obj.widthM) ?? (asNum(obj.width) !== undefined ? asNum(obj.width)! * scale : 1.0);
    const runVal =
      asNum(obj.runLengthM) ??
      (asNum(obj.runLength) !== undefined ? asNum(obj.runLength)! * scale : 3.4);
    const riseVal =
      asNum(obj.riseM) ??
      (asNum(obj.rise) !== undefined ? asNum(obj.rise)! * scale : defaultRiseM);
    const shapeRaw = typeof obj.shape === 'string' ? obj.shape.trim().toLowerCase() : 'straight';
    const shape: StairShape = STAIR_SHAPE_SET.has(shapeRaw) ? (shapeRaw as StairShape) : 'straight';
    const riserRaw = asNum(obj.riserCount);
    const riserCount = Math.round(clamp(riserRaw ?? Math.max(2, Math.round(riseVal / 0.18)), 2, 36));
    const baseId = sanitizeId(obj.id, `stair_${i + 1}`);
    const id = ensureUniqueId(idPrefix ? `${idPrefix}_${baseId}` : baseId, usedIds);
    const connectsToLevelId =
      typeof obj.connectsToLevelId === 'string' && obj.connectsToLevelId.trim()
        ? sanitizeId(obj.connectsToLevelId, '')
        : undefined;

    out.push({
      id,
      x: round3(clamp(xRaw * scale, -200, 200)),
      y: round3(clamp(yRaw * scale, -200, 200)),
      widthM: round3(clamp(widthVal, 0.7, 4)),
      runLengthM: round3(clamp(runVal, 1.0, 12)),
      riseM: round3(clamp(riseVal, 0.3, 6)),
      rotationDeg: round3(clamp(asNum(obj.rotationDeg ?? obj.rotation) ?? 0, -360, 360)),
      shape,
      riserCount,
      ...(connectsToLevelId ? { connectsToLevelId } : {}),
    });
  }
  return out;
}

function healVoids(
  rawVoids: unknown,
  report: ImportHealReport,
  scale = 1,
  idPrefix = '',
  labelSuffix = '',
): FloorVoid[] {
  if (!Array.isArray(rawVoids)) return [];
  const usedIds = new Set<string>();
  const out: FloorVoid[] = [];
  for (let i = 0; i < Math.min(rawVoids.length, 40); i++) {
    const rv = rawVoids[i];
    if (!rv || typeof rv !== 'object') continue;
    const obj = rv as Record<string, unknown>;
    const rawPoly = Array.isArray(obj.polygon) ? obj.polygon.slice(0, 64) : [];
    const polygon: Point2D[] = [];
    for (const pt of rawPoly) {
      if (!Array.isArray(pt)) continue;
      const px = asNum(pt[0]);
      const py = asNum(pt[1]);
      if (px !== undefined && py !== undefined) {
        polygon.push([round3(clamp(px * scale, -200, 200)), round3(clamp(py * scale, -200, 200))]);
      }
    }
    if (polygon.length < 3) {
      report.warnings.push(`Skipped floor void #${i + 1}${labelSuffix}: polygon has fewer than 3 vertices.`);
      continue;
    }
    const baseId = sanitizeId(obj.id, `void_${i + 1}`);
    const id = ensureUniqueId(idPrefix ? `${idPrefix}_${baseId}` : baseId, usedIds);
    const name = typeof obj.name === 'string' ? sanitizeText(obj.name, '', 80) || undefined : undefined;
    out.push({
      id,
      ...(name ? { name } : {}),
      polygon,
    });
  }
  return out;
}

function healOptionalSite(rawSite: unknown, report: ImportHealReport): SiteTopography | undefined {
  if (rawSite === undefined || rawSite === null) return undefined;
  const parsed = SiteTopographySchema.safeParse(rawSite);
  if (parsed.success) {
    return parsed.data;
  }
  const firstIssue = parsed.error.issues[0];
  report.warnings.push(
    `Ignored invalid site topography payload${firstIssue ? ` (${firstIssue.path.join('.') || 'site'}: ${firstIssue.message})` : ''}.`,
  );
  return undefined;
}

/* -------------------------------------------------------------------------- */
/* Dialect 1: Native plinth.plan.v1 Healer                                    */
/* -------------------------------------------------------------------------- */

function healNativeLevelEntities(
  raw: Record<string, unknown>,
  report: ImportHealReport,
  labelSuffix = '',
): {
  walls: WallSegment[];
  openings: Opening[];
  rooms: Room[];
  furniture: FurnitureItem[];
  stairs: StairRun[];
  voids: FloorVoid[];
} {
  // Collect walls and normalize endpoints
  const rawWalls = Array.isArray(raw.walls) ? raw.walls.slice(0, 600) : [];
  const anchors: Point2D[] = [];
  let snappedCount = 0;

  const snapPt = (pt: Point2D): Point2D => {
    for (const a of anchors) {
      const d = dist(pt, a);
      if (d > 1e-4 && d <= SNAP_TOL_M) {
        snappedCount += 1;
        return [a[0], a[1]];
      }
    }
    const clean: Point2D = [round3(clamp(pt[0], -200, 200)), round3(clamp(pt[1], -200, 200))];
    anchors.push(clean);
    return clean;
  };

  const usedWallIds = new Set<string>();
  const walls: WallSegment[] = [];
  const wallIdRemap = new Map<string, string>();
  const wallLenMap = new Map<string, number>();

  for (let i = 0; i < rawWalls.length; i++) {
    const rw = rawWalls[i];
    if (!rw || typeof rw !== 'object') continue;
    const obj = rw as Record<string, unknown>;
    const rawStart = Array.isArray(obj.start) ? obj.start : null;
    const rawEnd = Array.isArray(obj.end) ? obj.end : null;
    const sx = rawStart ? asNum(rawStart[0]) : undefined;
    const sy = rawStart ? asNum(rawStart[1]) : undefined;
    const ex = rawEnd ? asNum(rawEnd[0]) : undefined;
    const ey = rawEnd ? asNum(rawEnd[1]) : undefined;

    if (sx === undefined || sy === undefined || ex === undefined || ey === undefined) {
      report.warnings.push(`Dropped wall #${i + 1}${labelSuffix}: invalid coordinates.`);
      continue;
    }

    const start = snapPt([sx, sy]);
    const end = snapPt([ex, ey]);
    const len = dist(start, end);
    if (len < MIN_WALL_LEN_M) {
      report.warnings.push(`Dropped zero/tiny wall "${String(obj.id ?? i + 1)}"${labelSuffix} (length ${round3(len)}m).`);
      continue;
    }

    const origId = sanitizeId(obj.id, `w_${i + 1}`);
    const id = ensureUniqueId(origId, usedWallIds);
    wallIdRemap.set(origId, id);
    if (typeof obj.id === 'string') wallIdRemap.set(obj.id, id);
    wallLenMap.set(id, len);

    const thicknessM = round3(clamp(asNum(obj.thicknessM) ?? 0.14, 0.05, 0.8));
    const heightRaw = asNum(obj.heightM);
    const baseElevRaw = asNum(obj.baseElevationM);
    const finishColor = sanitizeHexColor(obj.finishColor);

    walls.push({
      id,
      start,
      end,
      thicknessM,
      ...(heightRaw !== undefined ? { heightM: round3(clamp(heightRaw, 0.4, 8)) } : {}),
      ...(baseElevRaw !== undefined ? { baseElevationM: round3(clamp(baseElevRaw, -10, 20)) } : {}),
      structural: Boolean(obj.structural),
      exterior: Boolean(obj.exterior),
      ...(finishColor ? { finishColor } : {}),
    });
  }

  if (snappedCount > 0) {
    report.fixesApplied.push(`Snapped ${snappedCount} nearly coincident wall endpoint(s)${labelSuffix} within ${SNAP_TOL_M}m.`);
  }

  // Heal openings
  const rawOpenings = Array.isArray(raw.openings) ? raw.openings.slice(0, 400) : [];
  const usedOpeningIds = new Set<string>();
  const openings: Opening[] = [];

  for (let i = 0; i < rawOpenings.length; i++) {
    const ro = rawOpenings[i];
    if (!ro || typeof ro !== 'object') continue;
    const obj = ro as Record<string, unknown>;
    const rawWallId = typeof obj.wallId === 'string' ? obj.wallId : '';
    const mappedWallId = wallIdRemap.get(rawWallId) ?? (wallLenMap.has(rawWallId) ? rawWallId : undefined);
    if (!mappedWallId) {
      report.warnings.push(`Dropped dangling opening "${sanitizeId(obj.id, `op_${i + 1}`)}"${labelSuffix} (missing wallId "${sanitizeText(rawWallId, '?', 40)}").`);
      continue;
    }

    const wallLen = wallLenMap.get(mappedWallId) ?? 0;
    if (wallLen < 0.3) {
      report.warnings.push(`Dropped opening on wall "${mappedWallId}"${labelSuffix} (wall shorter than 0.3m).`);
      continue;
    }

    const kindRaw = typeof obj.kind === 'string' ? obj.kind.trim().toLowerCase() : 'door';
    const kind: OpeningKind = OPENING_KIND_SET.has(kindRaw) ? (kindRaw as OpeningKind) : 'door';
    const defaults = defaultOpeningDims(kind);

    let widthM = asNum(obj.widthM) ?? defaults.widthM;
    let offsetM = asNum(obj.offsetM) ?? 0.2;
    const origW = widthM;
    const origO = offsetM;

    widthM = round3(clamp(widthM, 0.3, Math.min(8, wallLen)));
    offsetM = round3(clamp(offsetM, 0, Math.max(0, wallLen - widthM)));

    if (Math.abs(widthM - origW) > 0.01 || Math.abs(offsetM - origO) > 0.01) {
      report.fixesApplied.push(
        `Clamped opening "${sanitizeId(obj.id, `op_${i + 1}`)}"${labelSuffix} inside host wall "${mappedWallId}" (${round3(wallLen)}m).`,
      );
    }

    const swingRaw = typeof obj.swing === 'string' ? obj.swing.trim().toLowerCase() : defaults.swing;
    const swing: OpeningSwing = OPENING_SWING_SET.has(swingRaw)
      ? (swingRaw as OpeningSwing)
      : defaults.swing;

    openings.push({
      id: ensureUniqueId(sanitizeId(obj.id, `op_${i + 1}`), usedOpeningIds),
      wallId: mappedWallId,
      kind,
      offsetM,
      widthM,
      heightM: round3(clamp(asNum(obj.heightM) ?? defaults.heightM, 0.3, 4.5)),
      sillHeightM: round3(clamp(asNum(obj.sillHeightM) ?? defaults.sillHeightM, 0, 3.5)),
      swing,
      openRatio: clamp(asNum(obj.openRatio) ?? defaults.openRatio, 0, 1),
    });
  }

  // Heal rooms
  const rawRooms = Array.isArray(raw.rooms) ? raw.rooms.slice(0, 150) : [];
  const usedRoomIds = new Set<string>();
  const rooms: Room[] = [];

  for (let i = 0; i < rawRooms.length; i++) {
    const rr = rawRooms[i];
    if (!rr || typeof rr !== 'object') continue;
    const obj = rr as Record<string, unknown>;
    const rawPoly = Array.isArray(obj.polygon) ? obj.polygon.slice(0, 64) : [];
    const polygon: Point2D[] = [];
    for (const pt of rawPoly) {
      if (!Array.isArray(pt)) continue;
      const px = asNum(pt[0]);
      const py = asNum(pt[1]);
      if (px !== undefined && py !== undefined) {
        polygon.push([round3(clamp(px, -200, 200)), round3(clamp(py, -200, 200))]);
      }
    }
    if (polygon.length < 3) {
      report.warnings.push(`Dropped room #${i + 1}${labelSuffix}: polygon has fewer than 3 valid vertices.`);
      continue;
    }

    const name = sanitizeText(obj.name, `Room ${i + 1}`, 80);
    const zone = resolveRoomZone(obj.zone, name);
    const floorMaterial = resolveFloorMaterial(obj.floorMaterial, zone);

    rooms.push({
      id: ensureUniqueId(sanitizeId(obj.id, `room_${i + 1}`), usedRoomIds),
      name,
      zone,
      polygon,
      floorMaterial,
      fflOffsetM: round3(clamp(asNum(obj.fflOffsetM) ?? 0, -1.5, 3)),
    });
  }

  // Heal furniture
  const rawFurn = Array.isArray(raw.furniture) ? raw.furniture.slice(0, 400) : [];
  const usedFurnIds = new Set<string>();
  const furniture: FurnitureItem[] = [];

  for (let i = 0; i < rawFurn.length; i++) {
    const rf = rawFurn[i];
    if (!rf || typeof rf !== 'object') continue;
    const obj = rf as Record<string, unknown>;
    const catalogId = resolveFurnitureCatalogId(obj.catalogId ?? obj.type ?? obj.name);
    if (!catalogId) {
      report.warnings.push(`Skipped unrecognized furniture item #${i + 1}${labelSuffix}.`);
      continue;
    }
    if (typeof obj.catalogId === 'string' && obj.catalogId !== catalogId) {
      report.fixesApplied.push(`Mapped furniture "${sanitizeText(obj.catalogId, '?', 40)}" → "${catalogId}".`);
    }
    const spec = getFurnitureSpec(catalogId);
    const x = asNum(obj.x);
    const y = asNum(obj.y);
    if (x === undefined || y === undefined) {
      report.warnings.push(`Skipped furniture "${catalogId}"${labelSuffix} — missing x/y coordinates.`);
      continue;
    }
    const color = sanitizeHexColor(obj.color);
    furniture.push({
      id: ensureUniqueId(sanitizeId(obj.id, `furn_${i + 1}`), usedFurnIds),
      catalogId,
      ...(typeof obj.label === 'string' ? { label: sanitizeText(obj.label, '', 80) || undefined } : {}),
      x: round3(clamp(x, -200, 200)),
      y: round3(clamp(y, -200, 200)),
      rotationDeg: round3(clamp(asNum(obj.rotationDeg) ?? 0, -360, 360)),
      widthM: round3(clamp(asNum(obj.widthM) ?? spec.defaultWidthM, 0.05, 100)),
      depthM: round3(clamp(asNum(obj.depthM) ?? spec.defaultDepthM, 0.05, 100)),
      heightM: round3(clamp(asNum(obj.heightM) ?? spec.defaultHeightM, 0.02, 100)),
      color: color ?? spec.defaultColor,
    });
  }

  const stairs = healStairs(raw.stairs, report, 1, 2.95, '', labelSuffix);
  const voids = healVoids(raw.voids, report, 1, '', labelSuffix);

  return { walls, openings, rooms, furniture, stairs, voids };
}

function healMeasurements(rawMeasurements: unknown): MeasurementLine[] {
  if (!Array.isArray(rawMeasurements)) return [];
  const usedIds = new Set<string>();
  const out: MeasurementLine[] = [];
  for (let i = 0; i < Math.min(rawMeasurements.length, 100); i++) {
    const rm = rawMeasurements[i];
    if (!rm || typeof rm !== 'object') continue;
    const obj = rm as Record<string, unknown>;
    const startArr = Array.isArray(obj.start) ? obj.start : null;
    const endArr = Array.isArray(obj.end) ? obj.end : null;
    const sx = startArr ? asNum(startArr[0]) : undefined;
    const sy = startArr ? asNum(startArr[1]) : undefined;
    const ex = endArr ? asNum(endArr[0]) : undefined;
    const ey = endArr ? asNum(endArr[1]) : undefined;
    if (sx === undefined || sy === undefined || ex === undefined || ey === undefined) continue;
    out.push({
      id: ensureUniqueId(sanitizeId(obj.id, `m_${i + 1}`), usedIds),
      start: [round3(clamp(sx, -200, 200)), round3(clamp(sy, -200, 200))],
      end: [round3(clamp(ex, -200, 200)), round3(clamp(ey, -200, 200))],
    });
  }
  return out;
}

function healNativePlan(raw: Record<string, unknown>, report: ImportHealReport): PlinthPlan {
  const rawMeta = (raw.meta && typeof raw.meta === 'object' ? raw.meta : {}) as Record<string, unknown>;
  const rawUnits = rawMeta.units === 'metric' || rawMeta.units === 'm' ? 'metric' : 'imperial';
  const rawSource =
    rawMeta.source && typeof rawMeta.source === 'object'
      ? (rawMeta.source as Record<string, unknown>)
      : undefined;
  const sourceKindRaw = rawSource?.kind;
  const sourceKind =
    sourceKindRaw === 'template' ||
    sourceKindRaw === 'user' ||
    sourceKindRaw === 'agent-import' ||
    sourceKindRaw === 'agent-cli'
      ? sourceKindRaw
      : 'agent-import';

  const ceilingHeightM = round3(clamp(asNum(rawMeta.ceilingHeightM) ?? 2.7432, 2.1, 6));
  const site = healOptionalSite(raw.site, report);
  const measurements = healMeasurements(raw.measurements);

  const meta: PlinthPlan['meta'] = {
    id: sanitizeId(rawMeta.id, `plan_${Date.now().toString(36)}`),
    name: sanitizeText(rawMeta.name, 'Imported Floorplan', 100),
    ...(typeof rawMeta.description === 'string'
      ? { description: sanitizeText(rawMeta.description, '', 500) || undefined }
      : {}),
    units: rawUnits,
    ceilingHeightM,
    gridModuleM: round3(clamp(asNum(rawMeta.gridModuleM) ?? 0.4064, 0.05, 2)),
    source: {
      kind: sourceKind,
      ...(typeof rawSource?.prompt === 'string'
        ? { prompt: sanitizeText(rawSource.prompt, '', 1000) || undefined }
        : {}),
      ...(typeof rawSource?.model === 'string'
        ? { model: sanitizeText(rawSource.model, '', 120) || undefined }
        : {}),
      ...(Array.isArray(rawSource?.notes)
        ? {
            notes: rawSource.notes
              .slice(0, 40)
              .map((n) => sanitizeText(n, '', 240))
              .filter(Boolean),
          }
        : {}),
    },
    updatedAt:
      typeof rawMeta.updatedAt === 'string' && rawMeta.updatedAt.trim()
        ? rawMeta.updatedAt.slice(0, 64)
        : new Date().toISOString(),
  };

  const rawLevels = Array.isArray(raw.levels) ? raw.levels.slice(0, 8) : [];
  if (rawLevels.length > 0) {
    const usedLevelIds = new Set<string>();
    const levels: FloorLevel[] = [];
    for (let i = 0; i < rawLevels.length; i++) {
      const rl = rawLevels[i];
      if (!rl || typeof rl !== 'object') continue;
      const obj = rl as Record<string, unknown>;
      const index = Math.round(clamp(asNum(obj.index) ?? i, -5, 10));
      const slabThicknessM = round3(clamp(asNum(obj.slabThicknessM ?? obj.slabThickness) ?? 0.24, 0.1, 0.8));
      const storyHeightM = round3(
        clamp(asNum(obj.storyHeightM ?? obj.storyHeight) ?? ceilingHeightM + slabThicknessM, 2.1, 6),
      );
      const elevationM = round3(clamp(asNum(obj.elevationM ?? obj.elevation) ?? index * storyHeightM, -15, 30));
      const name = sanitizeText(obj.name, index < 0 ? `Lower Level B${Math.abs(index)}` : `Level ${index + 1}`, 60);
      const id = ensureUniqueId(sanitizeId(obj.id, `level_${index < 0 ? `b${Math.abs(index)}` : index + 1}`), usedLevelIds);
      const entities = healNativeLevelEntities(obj, report, ` [${name}]`);
      levels.push({
        id,
        name,
        index,
        elevationM,
        storyHeightM,
        slabThicknessM,
        walls: entities.walls,
        openings: entities.openings,
        rooms: entities.rooms,
        furniture: entities.furniture,
        stairs: entities.stairs,
        voids: entities.voids,
      });
    }

    if (levels.length > 0) {
      levels.sort((a, b) => a.elevationM - b.elevationM || a.index - b.index);
      const rawActive = typeof raw.activeLevelId === 'string' ? sanitizeId(raw.activeLevelId, '') : '';
      const activeLevelId = levels.some((l) => l.id === rawActive)
        ? rawActive
        : (levels.find((l) => l.index === 0) ?? levels[0]!).id;
      const basePlan: PlinthPlan = {
        schemaVersion: raw.schemaVersion === 2 || levels.length > 1 || Boolean(site) ? 2 : 1,
        meta,
        walls: [],
        openings: [],
        rooms: [],
        furniture: [],
        stairs: [],
        voids: [],
        measurements,
        levels,
        activeLevelId,
        ...(site ? { site } : {}),
      };
      return syncActiveLevelFields(basePlan, activeLevelId);
    }
  }

  const single = healNativeLevelEntities(raw, report);
  return {
    schemaVersion: raw.schemaVersion === 2 || Boolean(site) ? 2 : 1,
    meta,
    walls: single.walls,
    openings: single.openings,
    rooms: single.rooms,
    furniture: single.furniture,
    stairs: single.stairs,
    voids: single.voids,
    measurements,
    ...(site ? { site } : {}),
  };
}

/* -------------------------------------------------------------------------- */
/* Dialect 2: room-boxes Shorthand Compiler                                   */
/* -------------------------------------------------------------------------- */

function parseWallDirection(v: unknown): 'north' | 'south' | 'east' | 'west' | null {
  if (typeof v !== 'string') return null;
  const s = v.trim().toLowerCase();
  if (s === 'north' || s === 'n' || s === 'top') return 'north';
  if (s === 'south' || s === 's' || s === 'bottom') return 'south';
  if (s === 'east' || s === 'e' || s === 'right') return 'east';
  if (s === 'west' || s === 'w' || s === 'left') return 'west';
  return null;
}

function parseRawRoomBoxes(
  rawBoxes: unknown[],
  scale: number,
  report: ImportHealReport,
  labelSuffix = '',
): NormalizedRoomBox[] {
  const boxes: NormalizedRoomBox[] = [];
  for (let i = 0; i < Math.min(rawBoxes.length, 150); i++) {
    const rb = rawBoxes[i];
    if (!rb || typeof rb !== 'object') continue;
    const obj = rb as Record<string, unknown>;
    const x = asNum(obj.x);
    const y = asNum(obj.y);
    const w = asNum(obj.width ?? obj.w);
    const d = asNum(obj.depth ?? obj.h);
    if (x === undefined || y === undefined || w === undefined || d === undefined || w <= 0 || d <= 0) {
      report.warnings.push(`Skipped roomBox #${i + 1}${labelSuffix}: invalid x/y/width/depth.`);
      continue;
    }

    const name = sanitizeText(obj.name, `Room ${i + 1}`, 80);
    const zone = resolveRoomZone(obj.zone, name);
    const floorMaterial = resolveFloorMaterial(obj.floorMaterial ?? obj.material, zone);
    if (typeof obj.floorMaterial === 'string' && obj.floorMaterial !== floorMaterial) {
      report.fixesApplied.push(`Mapped material "${sanitizeText(obj.floorMaterial, '?', 32)}" → "${floorMaterial}".`);
    }

    const openings: NormalizedBoxOpening[] = [];
    const pushOpenings = (arr: unknown, defaultKind: OpeningKind) => {
      if (!Array.isArray(arr)) return;
      for (const rawOp of arr.slice(0, 40)) {
        if (!rawOp || typeof rawOp !== 'object') continue;
        const opObj = rawOp as Record<string, unknown>;
        const wall = parseWallDirection(opObj.wall);
        if (!wall) {
          report.warnings.push(`Skipped ${defaultKind} in "${name}"${labelSuffix}: invalid wall direction.`);
          continue;
        }
        const kindRaw = typeof opObj.kind === 'string' ? opObj.kind.trim().toLowerCase() : defaultKind;
        const kind: OpeningKind = OPENING_KIND_SET.has(kindRaw) ? (kindRaw as OpeningKind) : defaultKind;
        const swingRaw = typeof opObj.swing === 'string' ? opObj.swing.trim().toLowerCase() : undefined;
        const swing = swingRaw && OPENING_SWING_SET.has(swingRaw) ? (swingRaw as OpeningSwing) : undefined;
        const offsetRaw = asNum(opObj.offset ?? opObj.offsetM);
        const widthRaw = asNum(opObj.width ?? opObj.widthM);
        const heightRaw = asNum(opObj.height ?? opObj.heightM);
        const sillRaw = asNum(opObj.sillHeight ?? opObj.sillHeightM);

        openings.push({
          wall,
          kind,
          offsetM: offsetRaw !== undefined ? offsetRaw * scale : undefined,
          widthM: widthRaw !== undefined ? widthRaw * scale : undefined,
          heightM: heightRaw !== undefined ? heightRaw * scale : undefined,
          sillHeightM: sillRaw !== undefined ? sillRaw * scale : undefined,
          swing,
        });
      }
    };

    pushOpenings(obj.doors, 'door');
    pushOpenings(obj.windows, 'window');

    const furniture: NormalizedBoxFurniture[] = [];
    if (Array.isArray(obj.furniture)) {
      for (const rf of obj.furniture.slice(0, 60)) {
        if (typeof rf === 'string') {
          const cid = resolveFurnitureCatalogId(rf);
          if (cid) {
            if (rf.trim() !== cid) {
              report.fixesApplied.push(`Mapped furniture "${sanitizeText(rf, '?', 32)}" → "${cid}".`);
            }
            furniture.push({ catalogId: cid });
          } else {
            report.warnings.push(`Skipped unknown furniture alias "${sanitizeText(rf, '?', 32)}" in "${name}"${labelSuffix}.`);
          }
        } else if (rf && typeof rf === 'object') {
          const fObj = rf as Record<string, unknown>;
          const rawKey = fObj.catalogId ?? fObj.type ?? fObj.name;
          const cid = resolveFurnitureCatalogId(rawKey);
          if (!cid) {
            report.warnings.push(`Skipped unknown furniture item in "${name}"${labelSuffix}.`);
            continue;
          }
          if (typeof rawKey === 'string' && rawKey.trim() !== cid) {
            report.fixesApplied.push(`Mapped furniture "${sanitizeText(rawKey, '?', 32)}" → "${cid}".`);
          }
          const fx = asNum(fObj.x);
          const fy = asNum(fObj.y);
          const fw = asNum(fObj.width ?? fObj.widthM);
          const fd = asNum(fObj.depth ?? fObj.depthM);
          const fh = asNum(fObj.height ?? fObj.heightM);
          furniture.push({
            catalogId: cid,
            label: typeof fObj.label === 'string' ? sanitizeText(fObj.label, '', 80) || undefined : undefined,
            x: fx !== undefined ? fx * scale : undefined,
            y: fy !== undefined ? fy * scale : undefined,
            rotationDeg: asNum(fObj.rotationDeg ?? fObj.rotation),
            widthM: fw !== undefined ? fw * scale : undefined,
            depthM: fd !== undefined ? fd * scale : undefined,
            heightM: fh !== undefined ? fh * scale : undefined,
            color: sanitizeHexColor(fObj.color),
          });
        }
      }
    }

    const fflRaw = asNum(obj.fflOffset ?? obj.fflOffsetM);
    boxes.push({
      id: sanitizeId(obj.id, `room_${i + 1}`),
      name,
      zone,
      x: x * scale,
      y: y * scale,
      width: w * scale,
      depth: d * scale,
      floorMaterial,
      fflOffsetM: fflRaw !== undefined ? fflRaw * scale : 0,
      openings,
      furniture,
    });
  }
  return boxes;
}

function compileRoomBoxesDialect(raw: Record<string, unknown>, report: ImportHealReport): PlinthPlan | null {
  const unitRaw = typeof raw.units === 'string' ? raw.units.trim().toLowerCase() : 'm';
  const isImperial = unitRaw === 'ft' || unitRaw === 'imperial' || unitRaw === 'feet';
  const scale = isImperial ? FT_TO_M : 1;
  const units: UnitSystem = isImperial ? 'imperial' : 'metric';

  if (isImperial) {
    report.fixesApplied.push('Converted imperial (ft) coordinates & openings to meters (× 0.3048).');
  }

  const ceilRaw = asNum(raw.ceilingHeight ?? raw.ceilingHeightM);
  const gridRaw = asNum(raw.gridModule ?? raw.gridModuleM);
  const ceilingHeightM = round3(clamp(ceilRaw !== undefined ? ceilRaw * scale : 2.7432, 2.1, 6));
  const gridModuleM = round3(clamp(gridRaw !== undefined ? gridRaw * scale : isImperial ? 0.4064 : 0.3, 0.05, 2));
  const site = healOptionalSite(raw.site, report);

  // Multi-level roomBoxes dialect
  const rawLevels = Array.isArray(raw.levels) ? raw.levels.slice(0, 8) : [];
  if (
    rawLevels.length > 0 &&
    rawLevels.some((l) => l && typeof l === 'object' && Array.isArray((l as Record<string, unknown>).roomBoxes))
  ) {
    const usedLevelIds = new Set<string>();
    const levels: FloorLevel[] = [];

    for (let i = 0; i < rawLevels.length; i++) {
      const rl = rawLevels[i];
      if (!rl || typeof rl !== 'object') continue;
      const obj = rl as Record<string, unknown>;
      const rawLevelBoxes = Array.isArray(obj.roomBoxes) ? obj.roomBoxes : [];
      if (rawLevelBoxes.length === 0) {
        report.warnings.push(`Skipped empty level #${i + 1}: roomBoxes array is empty.`);
        continue;
      }
      const index = Math.round(clamp(asNum(obj.index) ?? i, -5, 10));
      const slabRaw =
        asNum(obj.slabThicknessM) ??
        (asNum(obj.slabThickness) !== undefined ? asNum(obj.slabThickness)! * scale : 0.24);
      const slabThicknessM = round3(clamp(slabRaw, 0.1, 0.8));
      const storyRaw =
        asNum(obj.storyHeightM) ??
        (asNum(obj.storyHeight) !== undefined
          ? asNum(obj.storyHeight)! * scale
          : ceilingHeightM + slabThicknessM);
      const storyHeightM = round3(clamp(storyRaw, 2.1, 6));
      const elevRaw =
        asNum(obj.elevationM) ??
        (asNum(obj.elevation) !== undefined ? asNum(obj.elevation)! * scale : index * storyHeightM);
      const elevationM = round3(clamp(elevRaw, -15, 30));
      const name = sanitizeText(
        obj.name,
        index < 0 ? `Lower Level B${Math.abs(index)}` : `Level ${index + 1}`,
        60,
      );
      const id = ensureUniqueId(
        sanitizeId(obj.id, `level_${index < 0 ? `b${Math.abs(index)}` : index + 1}`),
        usedLevelIds,
      );
      const idPrefix = rawLevels.length > 1 ? id : '';
      const labelSuffix = rawLevels.length > 1 ? ` [${name}]` : '';
      const boxes = parseRawRoomBoxes(rawLevelBoxes, scale, report, labelSuffix);
      if (boxes.length === 0) {
        report.warnings.push(`Skipped level "${name}": no valid roomBoxes remained.`);
        continue;
      }
      const entities = compileBoxesToEntities(
        boxes,
        Math.max(2.1, storyHeightM - slabThicknessM),
        [],
        report,
        idPrefix,
        labelSuffix,
      );
      const stairs = healStairs(obj.stairs, report, scale, storyHeightM, idPrefix, labelSuffix);
      const voids = healVoids(obj.voids, report, scale, idPrefix, labelSuffix);

      levels.push({
        id,
        name,
        index,
        elevationM,
        storyHeightM,
        slabThicknessM,
        walls: entities.walls,
        openings: entities.openings,
        rooms: entities.rooms,
        furniture: entities.furniture,
        stairs,
        voids,
      });
    }

    if (levels.length === 0) {
      report.errors.push('No valid levels with roomBoxes remained after sanitization.');
      return null;
    }

    levels.sort((a, b) => a.elevationM - b.elevationM || a.index - b.index);
    const activeLevelId = (levels.find((l) => l.index === 0) ?? levels[0]!).id;
    report.fixesApplied.push(`Compiled ${levels.length} floor level(s) from roomBoxes shorthand.`);

    const multiPlan: PlinthPlan = {
      schemaVersion: levels.length > 1 || Boolean(site) ? 2 : 1,
      meta: {
        id: `plan_${Date.now().toString(36)}`,
        name: sanitizeText(raw.name, 'Agent Multi-Level Plan', 100),
        description:
          typeof raw.description === 'string'
            ? sanitizeText(raw.description, '', 500) || undefined
            : undefined,
        units,
        ceilingHeightM,
        gridModuleM,
        source: {
          kind: 'agent-import',
          prompt:
            typeof raw.prompt === 'string' ? sanitizeText(raw.prompt, '', 1000) || undefined : undefined,
          model:
            typeof raw.model === 'string' ? sanitizeText(raw.model, '', 120) || undefined : undefined,
          notes: [`Compiled ${levels.length} level(s) from agent roomBoxes shorthand.`],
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
      ...(site ? { site } : {}),
    };

    return syncActiveLevelFields(multiPlan, activeLevelId);
  }

  // Flat single-level roomBoxes dialect
  const rawBoxes = Array.isArray(raw.roomBoxes) ? raw.roomBoxes.slice(0, 150) : [];
  if (rawBoxes.length === 0) {
    report.errors.push('roomBoxes array is empty.');
    return null;
  }

  const boxes = parseRawRoomBoxes(rawBoxes, scale, report);
  if (boxes.length === 0) {
    report.errors.push('No valid roomBoxes remained after sanitization.');
    return null;
  }

  const plan = compileBoxesToPlan(
    boxes,
    {
      name: sanitizeText(raw.name, 'Agent Room-Box Plan', 100),
      description: typeof raw.description === 'string' ? sanitizeText(raw.description, '', 500) || undefined : undefined,
      units,
      ceilingHeightM,
      gridModuleM,
      sourceKind: 'agent-import',
      prompt: typeof raw.prompt === 'string' ? sanitizeText(raw.prompt, '', 1000) || undefined : undefined,
      model: typeof raw.model === 'string' ? sanitizeText(raw.model, '', 120) || undefined : undefined,
      notes: ['Compiled from agent roomBoxes shorthand.'],
    },
    [],
    report,
  );

  const stairs = healStairs(raw.stairs, report, scale, ceilingHeightM + 0.24);
  const voids = healVoids(raw.voids, report, scale);
  if (stairs.length > 0) plan.stairs = stairs;
  if (voids.length > 0) plan.voids = voids;
  if (site) {
    plan.site = site;
    plan.schemaVersion = 2;
  }
  return plan;
}

/* -------------------------------------------------------------------------- */
/* Dialect 3: cad-spec-v1 Compatibility Compiler                              */
/* -------------------------------------------------------------------------- */

function pickExteriorEdge(
  box: { x: number; y: number; width: number; depth: number },
  allBoxes: Array<{ x: number; y: number; width: number; depth: number; zone: RoomZone }>,
): 'north' | 'south' | 'east' | 'west' {
  const minX = Math.min(...allBoxes.map((b) => b.x));
  const maxX = Math.max(...allBoxes.map((b) => b.x + b.width));
  const minY = Math.min(...allBoxes.map((b) => b.y));
  const maxY = Math.max(...allBoxes.map((b) => b.y + b.depth));

  const candidates: Array<{ dir: 'north' | 'south' | 'east' | 'west'; len: number; onShell: boolean }> = [
    { dir: 'north', len: box.width, onShell: Math.abs(box.y - minY) < 0.05 },
    { dir: 'south', len: box.width, onShell: Math.abs(box.y + box.depth - maxY) < 0.05 },
    { dir: 'east', len: box.depth, onShell: Math.abs(box.x + box.width - maxX) < 0.05 },
    { dir: 'west', len: box.depth, onShell: Math.abs(box.x - minX) < 0.05 },
  ];

  candidates.sort((a, b) => Number(b.onShell) - Number(a.onShell) || b.len - a.len);
  return candidates[0]!.dir;
}

function compileCadSpecDialect(raw: Record<string, unknown>, report: ImportHealReport): PlinthPlan | null {
  report.fixesApplied.push('Converted cad-spec-v1 dimensions from feet to meters (× 0.3048).');

  const rawRooms = Array.isArray(raw.rooms) ? raw.rooms.slice(0, 150) : [];
  if (rawRooms.length === 0) {
    report.errors.push('cad-spec-v1 rooms array is empty.');
    return null;
  }

  const prelim: Array<{
    id: string;
    name: string;
    zone: RoomZone;
    x: number;
    y: number;
    width: number;
    depth: number;
    floorMaterial: FloorMaterialId;
    rawWindows: unknown[];
    furniture: NormalizedBoxFurniture[];
  }> = [];

  for (let i = 0; i < rawRooms.length; i++) {
    const rr = rawRooms[i];
    if (!rr || typeof rr !== 'object') continue;
    const obj = rr as Record<string, unknown>;
    const x = asNum(obj.x);
    const y = asNum(obj.y);
    const w = asNum(obj.w ?? obj.width);
    const h = asNum(obj.h ?? obj.depth);
    if (x === undefined || y === undefined || w === undefined || h === undefined || w <= 0 || h <= 0) {
      report.warnings.push(`Skipped CAD room #${i + 1}: invalid x/y/w/h.`);
      continue;
    }
    const name = sanitizeText(obj.name, `Room ${i + 1}`, 80);
    const zone = resolveRoomZone(obj.zone, name);
    const floorMaterial = resolveFloorMaterial(undefined, zone);

    const furniture: NormalizedBoxFurniture[] = [];
    if (Array.isArray(obj.furniture)) {
      for (const rf of obj.furniture.slice(0, 60)) {
        if (typeof rf === 'string') {
          const cid = resolveFurnitureCatalogId(rf);
          if (cid) furniture.push({ catalogId: cid });
          else report.warnings.push(`Skipped unrecognized CAD furniture "${sanitizeText(rf, '?', 32)}" in "${name}".`);
        }
      }
    }

    prelim.push({
      id: sanitizeId(obj.id, `cad_${i + 1}`),
      name,
      zone,
      x: x * FT_TO_M,
      y: y * FT_TO_M,
      width: w * FT_TO_M,
      depth: h * FT_TO_M,
      floorMaterial,
      rawWindows: Array.isArray(obj.windows) ? obj.windows.slice(0, 20) : [],
      furniture,
    });
  }

  if (prelim.length === 0) {
    report.errors.push('No valid rooms found in cad-spec-v1 payload.');
    return null;
  }

  const interiorBoxes = prelim.filter((b) => b.zone !== 'exterior');
  const shellRef = interiorBoxes.length > 0 ? interiorBoxes : prelim;

  const boxes: NormalizedRoomBox[] = prelim.map((p) => {
    const openings: NormalizedBoxOpening[] = [];
    if (p.rawWindows.length > 0) {
      const edge = pickExteriorEdge(p, shellRef);
      const edgeLen = edge === 'north' || edge === 'south' ? p.width : p.depth;
      const step = edgeLen / (p.rawWindows.length + 1);
      p.rawWindows.forEach((rw, idx) => {
        if (!rw || typeof rw !== 'object') return;
        const winObj = rw as Record<string, unknown>;
        const widthFt = asNum(winObj.width_ft) ?? (asNum(winObj.clear_width_in) ?? 48) / 12;
        const heightFt = asNum(winObj.height_ft) ?? (asNum(winObj.clear_height_in) ?? 48) / 12;
        const sillIn = asNum(winObj.sill_height_in) ?? 36;
        const wM = widthFt * FT_TO_M;
        const offsetM = Math.max(0.15, step * (idx + 1) - wM / 2);
        openings.push({
          wall: edge,
          kind: 'window',
          offsetM,
          widthM: wM,
          heightM: heightFt * FT_TO_M,
          sillHeightM: sillIn * 0.0254,
        });
      });
    }

    return {
      id: p.id,
      name: p.name,
      zone: p.zone,
      x: p.x,
      y: p.y,
      width: p.width,
      depth: p.depth,
      floorMaterial: p.floorMaterial,
      fflOffsetM: p.zone === 'exterior' ? -0.05 : 0,
      openings,
      furniture: p.furniture,
    };
  });

  const extraDoors: Array<{ xM: number; yM: number; widthM: number; orientation?: 'horizontal' | 'vertical' }> = [];
  if (Array.isArray(raw.doors)) {
    for (const rd of raw.doors.slice(0, 120)) {
      if (!rd || typeof rd !== 'object') continue;
      const dObj = rd as Record<string, unknown>;
      const dx = asNum(dObj.x);
      const dy = asNum(dObj.y);
      if (dx === undefined || dy === undefined) continue;
      const widthFt = asNum(dObj.width_ft) ?? 3;
      const orient =
        dObj.orientation === 'horizontal' || dObj.orientation === 'vertical'
          ? dObj.orientation
          : undefined;
      extraDoors.push({
        xM: dx * FT_TO_M,
        yM: dy * FT_TO_M,
        widthM: widthFt * FT_TO_M,
        orientation: orient,
      });
    }
  }

  const storyHeightFt = asNum(raw.story_height_ft) ?? 9;
  const projectName = sanitizeText(raw.project ?? raw.project_name, 'Imported CAD Spec', 100);

  return compileBoxesToPlan(
    boxes,
    {
      name: projectName,
      description: typeof raw.level_name === 'string' ? `Imported from cad-spec-v1 (${sanitizeText(raw.level_name, 'Level', 60)})` : 'Imported from cad-spec-v1.',
      units: 'imperial',
      ceilingHeightM: storyHeightFt * FT_TO_M,
      gridModuleM: 0.4064,
      sourceKind: 'agent-import',
      notes: ['Compiled from cad-spec-v1 dialect.'],
    },
    extraDoors,
    report,
  );
}

/* -------------------------------------------------------------------------- */
/* Public Entrypoint                                                          */
/* -------------------------------------------------------------------------- */

export function parseAndHealPlanInput(rawInput: string | unknown): ImportHealResult {
  const report: ImportHealReport = {
    dialect: 'unknown',
    fixesApplied: [],
    warnings: [],
    errors: [],
    stats: { walls: 0, openings: 0, rooms: 0, furniture: 0 },
  };

  let data: unknown;

  if (typeof rawInput === 'string') {
    if (rawInput.length > MAX_INPUT_CHARS) {
      report.errors.push(
        `Input exceeds maximum allowed size of ${MAX_INPUT_CHARS.toLocaleString()} characters.`,
      );
      return { ok: false, report };
    }
    if (rawInput.trim().length === 0) {
      report.errors.push('Input is empty.');
      return { ok: false, report };
    }

    const parsed = safeJsonParseObject(rawInput);
    if (parsed.stripped > 0) {
      report.fixesApplied.push(`Stripped ${parsed.stripped} dangerous key(s) (__proto__/constructor/prototype).`);
    }
    if (parsed.extractedFrom) {
      report.fixesApplied.push(`Extracted JSON payload from ${parsed.extractedFrom}.`);
    }
    if (parsed.error || parsed.data === undefined) {
      report.errors.push(parsed.error ?? 'Failed to parse JSON input.');
      return { ok: false, report };
    }
    data = parsed.data;
  } else {
    const cleaned = stripDangerousKeys(rawInput);
    if (cleaned.stripped > 0) {
      report.fixesApplied.push(`Stripped ${cleaned.stripped} dangerous key(s) (__proto__/constructor/prototype).`);
    }
    if (cleaned.depthExceeded) {
      report.errors.push(`Input nesting depth exceeds limit (${MAX_NESTING_DEPTH}).`);
      return { ok: false, report };
    }
    data = cleaned.value;
  }

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    report.errors.push('Top-level JSON value must be an object.');
    return { ok: false, report };
  }

  const obj = data as Record<string, unknown>;
  let candidate: PlinthPlan | null = null;

  const hasRoomBoxLevels =
    Array.isArray(obj.levels) &&
    obj.levels.some(
      (l) => l && typeof l === 'object' && Array.isArray((l as Record<string, unknown>).roomBoxes),
    );

  if (Array.isArray(obj.roomBoxes) || hasRoomBoxLevels) {
    report.dialect = 'room-boxes';
    candidate = compileRoomBoxesDialect(obj, report);
  } else if (
    obj.schema_version === 1 &&
    Array.isArray(obj.rooms) &&
    !Array.isArray(obj.walls) &&
    !Array.isArray(obj.levels)
  ) {
    report.dialect = 'cad-spec-v1';
    candidate = compileCadSpecDialect(obj, report);
  } else if (
    obj.schemaVersion === 1 ||
    obj.schemaVersion === 2 ||
    Array.isArray(obj.levels) ||
    Array.isArray(obj.walls) ||
    (Array.isArray(obj.rooms) && obj.rooms.some((r) => r && typeof r === 'object' && Array.isArray((r as Record<string, unknown>).polygon)))
  ) {
    report.dialect = 'plinth.plan.v1';
    candidate = healNativePlan(obj, report);
  } else {
    report.errors.push(
      'Unrecognized floorplan dialect. Expected plinth.plan.v1/v2, roomBoxes shorthand, or cad-spec-v1.',
    );
    return { ok: false, report };
  }

  if (!candidate) {
    return { ok: false, report };
  }

  const validated = PlinthPlanSchema.safeParse(candidate);
  if (!validated.success) {
    for (const issue of validated.error.issues.slice(0, 12)) {
      report.errors.push(`Schema error at ${issue.path.join('.') || 'root'}: ${issue.message}`);
    }
    return { ok: false, report };
  }

  const plan = validated.data;
  const levelsForStats = plan.levels && plan.levels.length > 0 ? plan.levels : [plan];
  const totalWalls = levelsForStats.reduce((sum, l) => sum + l.walls.length, 0);
  const totalOpenings = levelsForStats.reduce((sum, l) => sum + l.openings.length, 0);
  const totalRooms = levelsForStats.reduce((sum, l) => sum + l.rooms.length, 0);
  const totalFurniture = levelsForStats.reduce((sum, l) => sum + l.furniture.length, 0);
  const totalStairs = levelsForStats.reduce((sum, l) => sum + (l.stairs?.length ?? 0), 0);

  report.stats = {
    levels: levelsForStats.length,
    walls: totalWalls,
    openings: totalOpenings,
    rooms: totalRooms,
    furniture: totalFurniture,
    stairs: totalStairs,
  };

  return { ok: true, plan, report };
}
