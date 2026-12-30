import type {
  Dwg3dFaceEntity,
  DwgArcEntity,
  DwgCircleEntity,
  DwgEntity,
  DwgLineEntity,
  DwgLWPolylineEntity,
  DwgPointEntity,
  DwgPolyline2dEntity,
  DwgPolyline3dEntity,
  LibreDwg,
} from '@mlightcad/libredwg-web';
import {
  suggestCadLayerRole,
  type CadFace,
  type CadLayerSummary,
  type CadPoint,
  type CadPolyline,
  type ParsedCadDrawing,
} from './terrain';

const MAX_DWG_BYTES = 25 * 1024 * 1024;
const MAX_DWG_ENTITIES = 100_000;

interface LayerStats {
  entityCount: number;
  types: Record<string, number>;
  minZ: number | null;
  maxZ: number | null;
  hasElevation: boolean;
}

const cachedLibreDwg = new Map<string, Promise<LibreDwg>>();

async function getLibreDwgInstance(wasmBasePath?: string): Promise<LibreDwg> {
  const resolvedPath =
    wasmBasePath !== undefined
      ? wasmBasePath.replace(/\/$/, '')
      : undefined;

  const cacheKey = resolvedPath ?? '__vite_default__';
  const existing = cachedLibreDwg.get(cacheKey);
  if (existing) return existing;

  const promise = (async () => {
    const { LibreDwg: LibreDwgClass } = await import('@mlightcad/libredwg-web');
    return resolvedPath !== undefined
      ? LibreDwgClass.create(resolvedPath)
      : LibreDwgClass.create();
  })();

  cachedLibreDwg.set(cacheKey, promise);
  try {
    return await promise;
  } catch (err) {
    cachedLibreDwg.delete(cacheKey);
    throw err;
  }
}

function detectUnitsFromInsunits(code: number | undefined): 'm' | 'ft' | 'unknown' {
  if (code === 1 || code === 2 || code === 10) return 'ft';
  if (code === 4 || code === 5 || code === 6 || code === 7) return 'm';
  return 'unknown';
}

function finiteOr(val: number | undefined, fallback = 0): number {
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
}

/**
 * Lazy-loaded client-side WASM `.dwg` parser powered by `@mlightcad/libredwg-web`.
 */
export async function parseDwgBuffer(
  buffer: ArrayBuffer,
  fileName = 'survey.dwg',
  wasmBasePath?: string,
): Promise<ParsedCadDrawing> {
  if (!(buffer instanceof ArrayBuffer)) {
    throw new Error('DWG input must be an ArrayBuffer.');
  }
  if (buffer.byteLength === 0) {
    throw new Error('DWG file is empty.');
  }
  if (buffer.byteLength > MAX_DWG_BYTES) {
    throw new Error(
      `DWG file (${(buffer.byteLength / (1024 * 1024)).toFixed(1)} MB) exceeds the 25 MB browser limit.`,
    );
  }

  const { Dwg_File_Type } = await import('@mlightcad/libredwg-web');
  const libredwg = await getLibreDwgInstance(wasmBasePath);

  let dwgPtr: number | undefined;
  let db;
  try {
    dwgPtr = libredwg.dwg_read_data(buffer, Dwg_File_Type.DWG);
    if (!dwgPtr) {
      throw new Error(`Unable to decode DWG file "${fileName}".`);
    }
    db = libredwg.convert(dwgPtr);
  } finally {
    if (dwgPtr) {
      libredwg.dwg_free(dwgPtr);
    }
  }

  const detectedUnits = detectUnitsFromInsunits(db.header?.INSUNITS);
  const faces: CadFace[] = [];
  const polylines: CadPolyline[] = [];
  const points: CadPoint[] = [];
  const layerMap = new Map<string, LayerStats>();
  let entityCount = 0;

  const recordLayer = (layer: string, type: string, zValues: number[]) => {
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

  const entities: DwgEntity[] = Array.isArray(db.entities) ? db.entities : [];
  if (entities.length > MAX_DWG_ENTITIES) {
    throw new Error(
      `DWG file contains ${entities.length.toLocaleString()} entities (browser limit: ${MAX_DWG_ENTITIES.toLocaleString()}).`,
    );
  }

  for (const ent of entities) {
    if (!ent || ent.isInPaperSpace) continue;
    const layer =
      typeof ent.layer === 'string' && ent.layer.trim()
        ? ent.layer.trim()
        : '0';
    const type = String(ent.type ?? 'UNKNOWN').toUpperCase();

    if (
      type === 'ATTRIB' ||
      type === 'TEXT' ||
      type === 'MTEXT' ||
      type === 'WIPEOUT' ||
      type === 'VIEWPORT' ||
      type === 'INSERT'
    ) {
      recordLayer(layer, type, []);
      continue;
    }

    entityCount += 1;

    switch (type) {
      case '3DFACE': {
        const f = ent as Dwg3dFaceEntity;
        if (!f.corner1 || !f.corner2 || !f.corner3) {
          recordLayer(layer, type, []);
          break;
        }
        const corners: [number, number, number][] = [
          [finiteOr(f.corner1.x), finiteOr(f.corner1.y), finiteOr(f.corner1.z)],
          [finiteOr(f.corner2.x), finiteOr(f.corner2.y), finiteOr(f.corner2.z)],
          [finiteOr(f.corner3.x), finiteOr(f.corner3.y), finiteOr(f.corner3.z)],
        ];
        if (f.corner4) {
          const c4: [number, number, number] = [
            finiteOr(f.corner4.x),
            finiteOr(f.corner4.y),
            finiteOr(f.corner4.z),
          ];
          const c2 = corners[2]!;
          const c0 = corners[0]!;
          const sameAs2 =
            Math.abs(c4[0] - c2[0]) < 1e-6 &&
            Math.abs(c4[1] - c2[1]) < 1e-6 &&
            Math.abs(c4[2] - c2[2]) < 1e-6;
          const sameAs0 =
            Math.abs(c4[0] - c0[0]) < 1e-6 &&
            Math.abs(c4[1] - c0[1]) < 1e-6 &&
            Math.abs(c4[2] - c0[2]) < 1e-6;
          if (!sameAs2 && !sameAs0) {
            corners.push(c4);
          }
        }
        faces.push({ corners, layer });
        recordLayer(
          layer,
          '3DFACE',
          corners.map((c) => c[2]),
        );
        break;
      }

      case 'LWPOLYLINE': {
        const lw = ent as DwgLWPolylineEntity;
        const elev = finiteOr(lw.elevation);
        const verts = Array.isArray(lw.vertices) ? lw.vertices : [];
        const pts: [number, number, number][] = verts.map((v) => [
          finiteOr(v.x),
          finiteOr(v.y),
          elev,
        ]);
        if (pts.length >= 2) {
          polylines.push({
            points: pts,
            closed: ((lw.flag ?? 0) & 1) !== 0,
            layer,
          });
        }
        recordLayer(layer, 'LWPOLYLINE', pts.length > 0 ? [elev] : []);
        break;
      }

      case 'POLYLINE2D': {
        const p2 = ent as DwgPolyline2dEntity;
        const elev = finiteOr(p2.elevation);
        const verts = Array.isArray(p2.vertices) ? p2.vertices : [];
        const pts: [number, number, number][] = verts.map((v) => {
          const vz =
            typeof v.z === 'number' && Number.isFinite(v.z) && Math.abs(v.z) > 1e-6
              ? v.z
              : elev;
          return [finiteOr(v.x), finiteOr(v.y), vz];
        });
        if (pts.length >= 2) {
          polylines.push({
            points: pts,
            closed: ((p2.flag ?? 0) & 1) !== 0,
            layer,
          });
        }
        recordLayer(
          layer,
          'POLYLINE2D',
          pts.map((p) => p[2]),
        );
        break;
      }

      case 'POLYLINE3D': {
        const p3 = ent as DwgPolyline3dEntity;
        const verts = Array.isArray(p3.vertices) ? p3.vertices : [];
        const pts: [number, number, number][] = verts.map((v) => [
          finiteOr(v.x),
          finiteOr(v.y),
          finiteOr(v.z),
        ]);
        if (pts.length >= 2) {
          polylines.push({
            points: pts,
            closed: ((p3.flag ?? 0) & 1) !== 0,
            layer,
          });
        }
        recordLayer(
          layer,
          'POLYLINE3D',
          pts.map((p) => p[2]),
        );
        break;
      }

      case 'LINE': {
        const l = ent as DwgLineEntity;
        if (l.startPoint && l.endPoint) {
          const z0 = finiteOr(l.startPoint.z);
          const z1 = finiteOr(l.endPoint.z);
          polylines.push({
            points: [
              [finiteOr(l.startPoint.x), finiteOr(l.startPoint.y), z0],
              [finiteOr(l.endPoint.x), finiteOr(l.endPoint.y), z1],
            ],
            closed: false,
            layer,
          });
          recordLayer(layer, 'LINE', [z0, z1]);
        } else {
          recordLayer(layer, 'LINE', []);
        }
        break;
      }

      case 'POINT': {
        const pt = ent as DwgPointEntity;
        if (pt.position) {
          const z = finiteOr(pt.position.z);
          points.push({
            x: finiteOr(pt.position.x),
            y: finiteOr(pt.position.y),
            z,
            layer,
          });
          recordLayer(layer, 'POINT', [z]);
        } else {
          recordLayer(layer, 'POINT', []);
        }
        break;
      }

      case 'CIRCLE': {
        const c = ent as DwgCircleEntity;
        const r = finiteOr(c.radius);
        const cz = c.center ? finiteOr(c.center.z) : 0;
        if (c.center && r > 1e-6) {
          const cx = finiteOr(c.center.x);
          const cy = finiteOr(c.center.y);
          const segs = 16;
          const pts: [number, number, number][] = [];
          for (let i = 0; i < segs; i++) {
            const ang = (i / segs) * Math.PI * 2;
            pts.push([cx + Math.cos(ang) * r, cy + Math.sin(ang) * r, cz]);
          }
          polylines.push({ points: pts, closed: true, layer });
        }
        recordLayer(layer, 'CIRCLE', [cz]);
        break;
      }

      case 'ARC': {
        const a = ent as DwgArcEntity;
        const r = finiteOr(a.radius);
        const az = a.center ? finiteOr(a.center.z) : 0;
        if (a.center && r > 1e-6) {
          const ax = finiteOr(a.center.x);
          const ay = finiteOr(a.center.y);
          const startRad = finiteOr(a.startAngle);
          let endRad = finiteOr(a.endAngle);
          while (endRad <= startRad) endRad += Math.PI * 2;
          const sweep = endRad - startRad;
          const steps = Math.max(4, Math.min(32, Math.ceil((sweep * 180) / Math.PI / 15)));
          const pts: [number, number, number][] = [];
          for (let i = 0; i <= steps; i++) {
            const ang = startRad + (sweep * i) / steps;
            pts.push([ax + Math.cos(ang) * r, ay + Math.sin(ang) * r, az]);
          }
          polylines.push({ points: pts, closed: false, layer });
        }
        recordLayer(layer, 'ARC', [az]);
        break;
      }

      default: {
        recordLayer(layer, type, []);
        break;
      }
    }
  }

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
    format: 'dwg',
    fileName,
    detectedUnits,
    layers,
    faces,
    polylines,
    points,
    entityCount,
  };
}
