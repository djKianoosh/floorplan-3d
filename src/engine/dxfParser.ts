import {
  suggestCadLayerRole,
  type CadFace,
  type CadLayerSummary,
  type CadPoint,
  type CadPolyline,
  type ParsedCadDrawing,
} from './terrain';

const MAX_DXF_CHARS = 25_000_000;
const MAX_DXF_ENTITIES = 100_000;

interface LayerStats {
  entityCount: number;
  types: Record<string, number>;
  minZ: number | null;
  maxZ: number | null;
  hasElevation: boolean;
}

function detectUnitsFromInsunits(code: number): 'm' | 'ft' | 'unknown' {
  if (code === 1 || code === 2 || code === 10) return 'ft';
  if (code === 4 || code === 5 || code === 6 || code === 7) return 'm';
  return 'unknown';
}

function numVal(raw: string): number {
  const n = Number(raw.trim());
  return Number.isFinite(n) ? n : 0;
}

/**
 * Pure TypeScript zero-dependency ASCII DXF parser supporting `$INSUNITS`,
 * `3DFACE`, `LWPOLYLINE`, `POLYLINE`/`VERTEX`/`SEQEND`, `LINE`, `POINT`, `CIRCLE`, and `ARC`.
 */
export function parseDxfText(
  content: string,
  fileName = 'survey.dxf',
): ParsedCadDrawing {
  if (typeof content !== 'string') {
    throw new Error('DXF content must be a string.');
  }
  if (content.length > MAX_DXF_CHARS) {
    throw new Error(
      `DXF file exceeds maximum supported size (${MAX_DXF_CHARS.toLocaleString()} characters).`,
    );
  }
  if (content.trim().length === 0) {
    throw new Error('DXF file is empty.');
  }

  let detectedUnits: 'm' | 'ft' | 'unknown' = 'unknown';
  const faces: CadFace[] = [];
  const polylines: CadPolyline[] = [];
  const points: CadPoint[] = [];
  const layerMap = new Map<string, LayerStats>();
  let entityCount = 0;
  let totalRecordedEntities = 0;

  const recordLayer = (layer: string, type: string, zValues: number[]) => {
    totalRecordedEntities += 1;
    if (totalRecordedEntities > MAX_DXF_ENTITIES) {
      throw new Error(
        `DXF file exceeds maximum supported entity count (${MAX_DXF_ENTITIES.toLocaleString()}).`,
      );
    }
    const key = layer || '0';
    let stats = layerMap.get(key);
    if (!stats) {
      stats = {
        entityCount: 0,
        types: {},
        minZ: null,
        maxZ: null,
        hasElevation: false,
      };
      layerMap.set(key, stats);
    }
    stats.entityCount += 1;
    stats.types[type] = (stats.types[type] ?? 0) + 1;

    for (const z of zValues) {
      if (!Number.isFinite(z)) continue;
      if (Math.abs(z) > 1e-6) stats.hasElevation = true;
      if (stats.minZ === null || z < stats.minZ) stats.minZ = z;
      if (stats.maxZ === null || z > stats.maxZ) stats.maxZ = z;
    }
  };

  // Zero-allocation line scanner
  let cursor = 0;
  const len = content.length;
  const readLine = (): string | null => {
    if (cursor >= len) return null;
    let end = content.indexOf('\n', cursor);
    if (end === -1) end = len;
    let line = content.slice(cursor, end);
    if (line.endsWith('\r')) {
      line = line.slice(0, -1);
    }
    cursor = end + 1;
    return line;
  };

  let section: 'NONE' | 'HEADER' | 'ENTITIES' | 'OTHER' = 'NONE';
  let expectSectionName = false;
  let currentHeaderVar = '';

  interface EntityAcc {
    type: string;
    layer: string;
    flag: number;
    elevation: number;
    radius: number;
    startAngle: number;
    endAngle: number;
    x0: number;
    y0: number;
    z0: number;
    x1: number;
    y1: number;
    z1: number;
    x2: number;
    y2: number;
    z2: number;
    x3: number;
    y3: number;
    z3: number;
    hasCorner3: boolean;
    lwPts: Array<[number, number]>;
    curLwX: number | null;
  }

  let currentEntity: EntityAcc | null = null;
  let activePolyline: {
    layer: string;
    closed: boolean;
    polyFlag: number;
    defaultZ: number;
    points: [number, number, number][];
  } | null = null;

  const makeEntityAcc = (type: string): EntityAcc => ({
    type,
    layer: '0',
    flag: 0,
    elevation: 0,
    radius: 0,
    startAngle: 0,
    endAngle: 360,
    x0: 0,
    y0: 0,
    z0: 0,
    x1: 0,
    y1: 0,
    z1: 0,
    x2: 0,
    y2: 0,
    z2: 0,
    x3: 0,
    y3: 0,
    z3: 0,
    hasCorner3: false,
    lwPts: [],
    curLwX: null,
  });

  const flushActivePolyline = () => {
    if (!activePolyline) return;
    if (activePolyline.points.length >= 2) {
      polylines.push({
        points: activePolyline.points,
        closed: activePolyline.closed,
        layer: activePolyline.layer,
      });
      recordLayer(
        activePolyline.layer,
        'POLYLINE',
        activePolyline.points.map((p) => p[2]),
      );
    } else {
      recordLayer(activePolyline.layer, 'POLYLINE', []);
    }
    entityCount += 1;
    activePolyline = null;
  };

  const flushEntity = () => {
    const e = currentEntity;
    currentEntity = null;
    if (!e) return;

    if (e.type === 'POLYLINE') {
      flushActivePolyline();
      activePolyline = {
        layer: e.layer,
        closed: (e.flag & 1) !== 0,
        polyFlag: e.flag,
        defaultZ: e.z0,
        points: [],
      };
      return;
    }

    if (e.type === 'VERTEX') {
      if (activePolyline) {
        const isPolyfaceIndexRecord =
          (activePolyline.polyFlag & 64) !== 0 &&
          (e.flag & 128) !== 0 &&
          (e.flag & 64) === 0;
        if (!isPolyfaceIndexRecord) {
          const z = Number.isFinite(e.z0) ? e.z0 : activePolyline.defaultZ;
          activePolyline.points.push([e.x0, e.y0, z]);
        }
      }
      return;
    }

    if (e.type === 'SEQEND') {
      flushActivePolyline();
      return;
    }

    entityCount += 1;

    switch (e.type) {
      case '3DFACE': {
        const corners: [number, number, number][] = [
          [e.x0, e.y0, e.z0],
          [e.x1, e.y1, e.z1],
          [e.x2, e.y2, e.z2],
        ];
        if (e.hasCorner3) {
          const sameAs2 =
            Math.abs(e.x3 - e.x2) < 1e-6 &&
            Math.abs(e.y3 - e.y2) < 1e-6 &&
            Math.abs(e.z3 - e.z2) < 1e-6;
          const sameAs0 =
            Math.abs(e.x3 - e.x0) < 1e-6 &&
            Math.abs(e.y3 - e.y0) < 1e-6 &&
            Math.abs(e.z3 - e.z0) < 1e-6;
          if (!sameAs2 && !sameAs0) {
            corners.push([e.x3, e.y3, e.z3]);
          }
        }
        faces.push({ corners, layer: e.layer });
        recordLayer(
          e.layer,
          '3DFACE',
          corners.map((c) => c[2]),
        );
        break;
      }

      case 'LWPOLYLINE': {
        const pts: [number, number, number][] = e.lwPts.map(([x, y]) => [
          x,
          y,
          e.elevation,
        ]);
        if (pts.length >= 2) {
          polylines.push({
            points: pts,
            closed: (e.flag & 1) !== 0,
            layer: e.layer,
          });
        }
        recordLayer(e.layer, 'LWPOLYLINE', pts.length > 0 ? [e.elevation] : []);
        break;
      }

      case 'LINE': {
        polylines.push({
          points: [
            [e.x0, e.y0, e.z0],
            [e.x1, e.y1, e.z1],
          ],
          closed: false,
          layer: e.layer,
        });
        recordLayer(e.layer, 'LINE', [e.z0, e.z1]);
        break;
      }

      case 'POINT': {
        points.push({ x: e.x0, y: e.y0, z: e.z0, layer: e.layer });
        recordLayer(e.layer, 'POINT', [e.z0]);
        break;
      }

      case 'CIRCLE': {
        if (e.radius > 1e-6) {
          const segs = 16;
          const pts: [number, number, number][] = [];
          for (let i = 0; i < segs; i++) {
            const ang = (i / segs) * Math.PI * 2;
            pts.push([
              e.x0 + Math.cos(ang) * e.radius,
              e.y0 + Math.sin(ang) * e.radius,
              e.z0,
            ]);
          }
          polylines.push({ points: pts, closed: true, layer: e.layer });
        }
        recordLayer(e.layer, 'CIRCLE', [e.z0]);
        break;
      }

      case 'ARC': {
        if (e.radius > 1e-6) {
          let startDeg = e.startAngle;
          let endDeg = e.endAngle;
          while (endDeg <= startDeg) endDeg += 360;
          const sweep = endDeg - startDeg;
          const steps = Math.max(4, Math.min(32, Math.ceil(sweep / 15)));
          const pts: [number, number, number][] = [];
          for (let i = 0; i <= steps; i++) {
            const ang = ((startDeg + (sweep * i) / steps) * Math.PI) / 180;
            pts.push([
              e.x0 + Math.cos(ang) * e.radius,
              e.y0 + Math.sin(ang) * e.radius,
              e.z0,
            ]);
          }
          polylines.push({ points: pts, closed: false, layer: e.layer });
        }
        recordLayer(e.layer, 'ARC', [e.z0]);
        break;
      }

      default: {
        recordLayer(e.layer, e.type, []);
        break;
      }
    }
  };

  while (true) {
    const codeLine = readLine();
    if (codeLine === null) break;
    const valLine = readLine();
    if (valLine === null) break;

    const code = Number.parseInt(codeLine.trim(), 10);
    if (Number.isNaN(code)) continue;
    const val = valLine.trim();

    if (code === 0) {
      if (section === 'ENTITIES') {
        flushEntity();
      }

      if (val === 'EOF') {
        flushActivePolyline();
        break;
      }
      if (val === 'SECTION') {
        expectSectionName = true;
        continue;
      }
      if (val === 'ENDSEC') {
        flushActivePolyline();
        section = 'NONE';
        currentHeaderVar = '';
        continue;
      }

      if (section === 'ENTITIES') {
        currentEntity = makeEntityAcc(val.toUpperCase());
      }
      continue;
    }

    if (expectSectionName && code === 2) {
      expectSectionName = false;
      const sec = val.toUpperCase();
      if (sec === 'HEADER') section = 'HEADER';
      else if (sec === 'ENTITIES') section = 'ENTITIES';
      else section = 'OTHER';
      continue;
    }
    expectSectionName = false;

    if (section === 'HEADER') {
      if (code === 9) {
        currentHeaderVar = val.toUpperCase();
      } else if (currentHeaderVar === '$INSUNITS' && code === 70) {
        detectedUnits = detectUnitsFromInsunits(Number.parseInt(val, 10));
      }
      continue;
    }

    if (section === 'ENTITIES' && currentEntity) {
      const e = currentEntity;
      switch (code) {
        case 8:
          e.layer = val || '0';
          break;
        case 70:
          e.flag = Number.parseInt(val, 10) || 0;
          break;
        case 38:
          e.elevation = numVal(val);
          break;
        case 40:
          e.radius = numVal(val);
          break;
        case 50:
          e.startAngle = numVal(val);
          break;
        case 51:
          e.endAngle = numVal(val);
          break;
        case 10: {
          const x = numVal(val);
          if (e.type === 'LWPOLYLINE') {
            e.curLwX = x;
          } else {
            e.x0 = x;
          }
          break;
        }
        case 20: {
          const y = numVal(val);
          if (e.type === 'LWPOLYLINE') {
            if (e.curLwX !== null) {
              e.lwPts.push([e.curLwX, y]);
              e.curLwX = null;
            }
          } else {
            e.y0 = y;
          }
          break;
        }
        case 30:
          e.z0 = numVal(val);
          break;
        case 11:
          e.x1 = numVal(val);
          break;
        case 21:
          e.y1 = numVal(val);
          break;
        case 31:
          e.z1 = numVal(val);
          break;
        case 12:
          e.x2 = numVal(val);
          break;
        case 22:
          e.y2 = numVal(val);
          break;
        case 32:
          e.z2 = numVal(val);
          break;
        case 13:
          e.x3 = numVal(val);
          e.hasCorner3 = true;
          break;
        case 23:
          e.y3 = numVal(val);
          e.hasCorner3 = true;
          break;
        case 33:
          e.z3 = numVal(val);
          e.hasCorner3 = true;
          break;
      }
    }
  }

  flushEntity();
  flushActivePolyline();

  const layers: CadLayerSummary[] = [...layerMap.entries()]
    .map(([name, s]) => ({
      name,
      entityCount: s.entityCount,
      types: s.types,
      hasElevation: s.hasElevation,
      minZ: s.minZ,
      maxZ: s.maxZ,
      suggestedRole: suggestCadLayerRole(name, s.types, s.hasElevation),
    }))
    .sort((a, b) => b.entityCount - a.entityCount || a.name.localeCompare(b.name));

  return {
    format: 'dxf',
    fileName,
    detectedUnits,
    layers,
    faces,
    polylines,
    points,
    entityCount,
  };
}
