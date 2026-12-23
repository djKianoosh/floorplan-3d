import {
  createEntityId,
  type Point2D,
  type Room,
  type WallSegment,
} from '../schema/plan';
import {
  pointInPolygon,
  pointToSegmentDistance,
  polygonArea,
  polygonBounds,
  polygonCentroid,
  polygonSignedArea,
  roundCoord,
  segmentIntersection,
  segmentLength,
} from './geometry';

const SNAP_EPS = 1e-3;

interface Vertex {
  id: number;
  x: number;
  y: number;
}

interface HalfEdge {
  id: number;
  from: number;
  to: number;
  twin: number;
  angle: number;
  visited: boolean;
}

function simplifyCollinear(poly: Point2D[]): Point2D[] {
  if (poly.length <= 3) return poly;
  const out: Point2D[] = [];
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const prev = poly[(i - 1 + n) % n]!;
    const curr = poly[i]!;
    const next = poly[(i + 1) % n]!;
    const v1x = curr[0] - prev[0];
    const v1y = curr[1] - prev[1];
    const v2x = next[0] - curr[0];
    const v2y = next[1] - curr[1];
    const len1 = Math.hypot(v1x, v1y);
    const len2 = Math.hypot(v2x, v2y);
    if (len1 < 1e-6 || len2 < 1e-6) continue;
    const cross = Math.abs((v1x * v2y - v1y * v2x) / (len1 * len2));
    const dot = (v1x * v2x + v1y * v2y) / (len1 * len2);
    if (cross < 1e-4 && dot > 0) {
      continue;
    }
    out.push(curr);
  }
  return out.length >= 3 ? out : poly;
}

function boundsIoU(a: Point2D[], b: Point2D[]): number {
  const ba = polygonBounds(a);
  const bb = polygonBounds(b);
  const ix1 = Math.max(ba.minX, bb.minX);
  const iy1 = Math.max(ba.minY, bb.minY);
  const ix2 = Math.min(ba.maxX, bb.maxX);
  const iy2 = Math.min(ba.maxY, bb.maxY);
  const iw = Math.max(0, ix2 - ix1);
  const ih = Math.max(0, iy2 - iy1);
  const inter = iw * ih;
  if (inter <= 0) return 0;
  const union = ba.width * ba.height + bb.width * bb.height - inter;
  return union > 1e-9 ? inter / union : 0;
}

function extractMinimalFaces(walls: WallSegment[]): Point2D[][] {
  const validWalls = walls.filter(
    (w) => segmentLength(w.start, w.end) >= 0.05,
  );
  if (validWalls.length < 3) return [];

  // 1. Collect split parameters t in [0, 1] for each wall from endpoints, intersections, and T-junctions
  const splitParams: number[][] = validWalls.map(() => [0, 1]);

  for (let i = 0; i < validWalls.length; i++) {
    const wi = validWalls[i]!;
    for (let j = i + 1; j < validWalls.length; j++) {
      const wj = validWalls[j]!;
      const inter = segmentIntersection(wi.start, wi.end, wj.start, wj.end);
      if (inter) {
        const pi = pointToSegmentDistance(inter, wi.start, wi.end);
        const pj = pointToSegmentDistance(inter, wj.start, wj.end);
        splitParams[i]!.push(pi.t);
        splitParams[j]!.push(pj.t);
      }

      // Check endpoint projections (handles T-junctions & collinear overlaps)
      for (const ep of [wj.start, wj.end]) {
        const p = pointToSegmentDistance(ep, wi.start, wi.end);
        if (p.distance <= SNAP_EPS) splitParams[i]!.push(p.t);
      }
      for (const ep of [wi.start, wi.end]) {
        const p = pointToSegmentDistance(ep, wj.start, wj.end);
        if (p.distance <= SNAP_EPS) splitParams[j]!.push(p.t);
      }
    }
  }

  // 2. Canonical vertex clustering
  const vertices: Vertex[] = [];
  const getOrCreateVertex = (pt: Point2D): number => {
    for (const v of vertices) {
      if (Math.hypot(v.x - pt[0], v.y - pt[1]) <= SNAP_EPS) {
        return v.id;
      }
    }
    const id = vertices.length;
    vertices.push({
      id,
      x: roundCoord(pt[0], 5),
      y: roundCoord(pt[1], 5),
    });
    return id;
  };

  // 3. Build deduplicated undirected edges from split wall segments
  const edgeSet = new Set<string>();
  const undirectedEdges: Array<[number, number]> = [];

  for (let i = 0; i < validWalls.length; i++) {
    const w = validWalls[i]!;
    const ts = splitParams[i]!.slice().sort((a, b) => a - b);
    const dedupTs: number[] = [];
    for (const t of ts) {
      if (
        dedupTs.length === 0 ||
        Math.abs(t - dedupTs[dedupTs.length - 1]!) > 1e-5
      ) {
        dedupTs.push(t);
      }
    }

    const dx = w.end[0] - w.start[0];
    const dy = w.end[1] - w.start[1];
    for (let k = 0; k < dedupTs.length - 1; k++) {
      const t0 = dedupTs[k]!;
      const t1 = dedupTs[k + 1]!;
      const p0: Point2D = [w.start[0] + t0 * dx, w.start[1] + t0 * dy];
      const p1: Point2D = [w.start[0] + t1 * dx, w.start[1] + t1 * dy];
      if (segmentLength(p0, p1) <= SNAP_EPS) continue;
      const u = getOrCreateVertex(p0);
      const v = getOrCreateVertex(p1);
      if (u === v) continue;
      const key = u < v ? `${u}:${v}` : `${v}:${u}`;
      if (!edgeSet.has(key)) {
        edgeSet.add(key);
        undirectedEdges.push([u, v]);
      }
    }
  }

  // 4. Iteratively prune degree <= 1 spur vertices so open wall stubs do not distort faces
  const active = new Array<boolean>(undirectedEdges.length).fill(true);
  const adjCount = new Array<number>(vertices.length).fill(0);
  const vertexEdges: number[][] = vertices.map(() => []);

  undirectedEdges.forEach(([u, v], idx) => {
    adjCount[u]! += 1;
    adjCount[v]! += 1;
    vertexEdges[u]!.push(idx);
    vertexEdges[v]!.push(idx);
  });

  const queue: number[] = [];
  for (let vid = 0; vid < vertices.length; vid++) {
    if (adjCount[vid] === 1) queue.push(vid);
  }
  while (queue.length > 0) {
    const vid = queue.pop()!;
    for (const eIdx of vertexEdges[vid]!) {
      if (!active[eIdx]) continue;
      active[eIdx] = false;
      const [u, v] = undirectedEdges[eIdx]!;
      const other = u === vid ? v : u;
      adjCount[vid]! -= 1;
      adjCount[other]! -= 1;
      if (adjCount[other] === 1) queue.push(other);
    }
  }

  // 5. Build directed half-edges & sort outgoing lists by angle
  const halfEdges: HalfEdge[] = [];
  const outgoing: number[][] = vertices.map(() => []);

  for (let i = 0; i < undirectedEdges.length; i++) {
    if (!active[i]) continue;
    const [u, v] = undirectedEdges[i]!;
    const vu = vertices[u]!;
    const vv = vertices[v]!;
    const idForward = halfEdges.length;
    const idBackward = idForward + 1;

    halfEdges.push({
      id: idForward,
      from: u,
      to: v,
      twin: idBackward,
      angle: Math.atan2(vv.y - vu.y, vv.x - vu.x),
      visited: false,
    });
    halfEdges.push({
      id: idBackward,
      from: v,
      to: u,
      twin: idForward,
      angle: Math.atan2(vu.y - vv.y, vu.x - vv.x),
      visited: false,
    });
    outgoing[u]!.push(idForward);
    outgoing[v]!.push(idBackward);
  }

  if (halfEdges.length === 0) return [];

  for (const list of outgoing) {
    list.sort((a, b) => halfEdges[a]!.angle - halfEdges[b]!.angle);
  }

  const outIndexByEdge = new Map<number, number>();
  for (const list of outgoing) {
    list.forEach((edgeId, idx) => outIndexByEdge.set(edgeId, idx));
  }

  // 6. Walk minimal bounded cycles (positive signed area in Y-down coordinates)
  const faces: Point2D[][] = [];
  const maxSteps = halfEdges.length + 2;

  for (const startEdge of halfEdges) {
    if (startEdge.visited) continue;
    const cycleVerts: Point2D[] = [];
    let curr: HalfEdge | undefined = startEdge;
    let steps = 0;
    let closed = false;

    while (curr && !curr.visited && steps < maxSteps) {
      curr.visited = true;
      const vFrom = vertices[curr.from]!;
      cycleVerts.push([vFrom.x, vFrom.y]);

      const atVert: number = curr.to;
      const list: number[] | undefined = outgoing[atVert];
      if (!list || list.length === 0) break;
      const twinIdx: number | undefined = outIndexByEdge.get(curr.twin);
      if (twinIdx === undefined) break;

      const nextIdx: number = (twinIdx - 1 + list.length) % list.length;
      const nextEdgeId: number | undefined = list[nextIdx];
      if (nextEdgeId === undefined) break;
      if (nextEdgeId === startEdge.id) {
        closed = true;
        break;
      }
      curr = halfEdges[nextEdgeId];
      steps++;
    }

    if (!closed || cycleVerts.length < 3) continue;

    const simplified = simplifyCollinear(cycleVerts);
    const signed = polygonSignedArea(simplified);
    // In Y-down coordinates, bounded minimal faces have signedArea > 0; outer faces have < 0
    if (signed > 0.5 && simplified.length <= 64) {
      faces.push(simplified);
    }
  }

  return faces;
}

/**
 * Detect minimal enclosed rooms from wall segments while preserving user-assigned
 * room metadata (name, zone, floorMaterial, fflOffsetM) via overlap matching,
 * and preserving unenclosed exterior rooms (e.g. terraces/balconies).
 */
export function detectRoomsFromWalls(
  walls: WallSegment[],
  existingRooms: Room[],
): Room[] {
  const faces = extractMinimalFaces(walls);

  // Compute match candidates (faceIndex, existingIndex, score)
  interface MatchCandidate {
    faceIdx: number;
    roomIdx: number;
    score: number;
  }

  const faceCentroids = faces.map((f) => polygonCentroid(f));
  const faceAreas = faces.map((f) => polygonArea(f));
  const roomCentroids = existingRooms.map((r) => polygonCentroid(r.polygon));

  const candidates: MatchCandidate[] = [];
  for (let fi = 0; fi < faces.length; fi++) {
    const face = faces[fi]!;
    const fCent = faceCentroids[fi]!;
    const fArea = faceAreas[fi]!;
    for (let ri = 0; ri < existingRooms.length; ri++) {
      const room = existingRooms[ri]!;
      const rCent = roomCentroids[ri]!;
      const iou = boundsIoU(face, room.polygon);
      const centInRoom = pointInPolygon(fCent, room.polygon);
      const rCentInFace = pointInPolygon(rCent, face);

      if (!centInRoom && !rCentInFace && iou < 0.25) continue;

      const rArea = Math.max(0.01, polygonArea(room.polygon));
      const areaRatio = Math.min(fArea, rArea) / Math.max(fArea, rArea);
      const score =
        (centInRoom ? 1.0 : 0) +
        (rCentInFace ? 1.0 : 0) +
        iou * 2.0 +
        areaRatio * 0.5;
      candidates.push({ faceIdx: fi, roomIdx: ri, score });
    }
  }

  candidates.sort((a, b) => b.score - a.score);

  const matchedFaceToRoom = new Map<number, Room>();
  const usedRoomIndices = new Set<number>();

  for (const cand of candidates) {
    if (matchedFaceToRoom.has(cand.faceIdx)) continue;
    if (usedRoomIndices.has(cand.roomIdx)) continue;
    matchedFaceToRoom.set(cand.faceIdx, existingRooms[cand.roomIdx]!);
    usedRoomIndices.add(cand.roomIdx);
  }

  const result: Room[] = [];
  let newRoomCounter = 1;

  for (let fi = 0; fi < faces.length; fi++) {
    const face = faces[fi]!;
    const prev = matchedFaceToRoom.get(fi);
    if (prev) {
      result.push({
        ...prev,
        polygon: face,
      });
    } else {
      result.push({
        id: createEntityId('room'),
        name: `Room ${newRoomCounter++}`,
        zone: 'public',
        polygon: face,
        floorMaterial: 'oak',
        fflOffsetM: 0,
      });
    }
  }

  // Preserve exterior rooms (terraces/balconies) that are not fully enclosed by walls
  for (let ri = 0; ri < existingRooms.length; ri++) {
    const room = existingRooms[ri]!;
    if (room.zone === 'exterior' && !usedRoomIndices.has(ri)) {
      result.push({
        ...room,
        polygon: room.polygon.map((p) => [p[0], p[1]]),
      });
    }
  }

  return result;
}
