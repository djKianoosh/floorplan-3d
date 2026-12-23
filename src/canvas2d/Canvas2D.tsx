import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { getFurnitureSpec } from '../catalog/furniture';
import { FLOOR_MATERIALS } from '../catalog/materials';
import {
  ZONE_CSS_VAR,
  createEntityId,
  type FloorMaterialId,
  type FurnitureCatalogId,
  type FurnitureItem,
  type Opening,
  type Point2D,
  type RoomZone,
  type WallSegment,
} from '../schema/plan';
import { usePlinthStore } from '../state/store';
import {
  computeWallPolygon,
  obbCorners,
  obbsOverlap,
  openingSwingArcPath,
  openingWorldEndpoints,
  planBounds,
  pointToSegmentDistance,
  polygonArea,
  polygonBounds,
  polygonCentroid,
  roundCoord,
  segmentLength,
  splitWallAtPoint,
} from '../engine/geometry';
import { detectRoomsFromWalls } from '../engine/roomDetection';
import {
  snapDraftPoint,
  snapFurnitureToWalls,
  snapOpeningToWall,
  type SnapResult,
} from '../engine/snapping';
import { formatArea, formatLength } from '../engine/units';
import {
  DraftingOverlay2D,
  type FurnitureCorner,
  type OpeningHoverPreview,
  type SplitHoverPreview,
} from './DraftingOverlay2D';
import { FurnitureGlyph2D } from './FurnitureGlyph2D';
import { RULER_SIZE, Rulers2D } from './Rulers2D';

const BASE_PX_PER_M = 48;
const MIN_PX_PER_M = 12;
const MAX_PX_PER_M = 300;

const ZONE_FILL_MAP: Record<RoomZone, string> = {
  public: 'var(--zone-public-fill)',
  private: 'var(--zone-private-fill)',
  service: 'var(--zone-service-fill)',
  circulation: 'var(--zone-circulation-fill)',
  exterior: 'var(--zone-exterior-fill)',
};

type DragSession =
  | {
      kind: 'pan';
      startClientX: number;
      startClientY: number;
      startPanX: number;
      startPanY: number;
    }
  | {
      kind: 'furniture-move';
      id: string;
      offsetX: number;
      offsetY: number;
      moved: boolean;
    }
  | {
      kind: 'furniture-rotate';
      id: string;
      centerX: number;
      centerY: number;
      moved: boolean;
    }
  | {
      kind: 'furniture-resize';
      id: string;
      corner: FurnitureCorner;
      centerX: number;
      centerY: number;
      rotationDeg: number;
      moved: boolean;
    }
  | {
      kind: 'wall-endpoint';
      wallId: string;
      endKey: 'start' | 'end';
      coincident: Array<{ wallId: string; endKey: 'start' | 'end' }>;
      moved: boolean;
    }
  | {
      kind: 'room-box';
      startWorld: Point2D;
    }
  | {
      kind: 'measure-drag';
      startWorld: Point2D;
      moved: boolean;
    };

function clusterSortedCoords(vals: number[], tol = 0.15): number[] {
  const sorted = vals.slice().sort((a, b) => a - b);
  const res: number[] = [];
  for (const v of sorted) {
    if (res.length === 0 || Math.abs(v - res[res.length - 1]!) > tol) {
      res.push(v);
    }
  }
  return res;
}

export const Canvas2D: React.FC = () => {
  const plan = usePlinthStore((s) => s.plan);
  const units = usePlinthStore((s) => s.units);
  const layers = usePlinthStore((s) => s.layers);
  const activeTool = usePlinthStore((s) => s.activeTool);
  const wallDraftMode = usePlinthStore((s) => s.wallDraftMode);
  const selection = usePlinthStore((s) => s.selection);
  const fitNonce = usePlinthStore((s) => s.fitNonce);
  const focusTarget2d = usePlinthStore((s) => s.focusTarget2d);
  const cursorWorldM = usePlinthStore((s) => s.cursorWorldM);
  const pendingFurnitureId = usePlinthStore(
    (s) => s.ui.pendingFurnitureCatalogId,
  );

  const setSelection = usePlinthStore((s) => s.setSelection);
  const setActiveTool = usePlinthStore((s) => s.setActiveTool);
  const setCursorWorldM = usePlinthStore((s) => s.setCursorWorldM);
  const setZoom2d = usePlinthStore((s) => s.setZoom2d);
  const commitPlan = usePlinthStore((s) => s.commitPlan);
  const snapshotHistory = usePlinthStore((s) => s.snapshotHistory);
  const updateFurniture = usePlinthStore((s) => s.updateFurniture);
  const addOpening = usePlinthStore((s) => s.addOpening);
  const toggleOpeningOpen = usePlinthStore((s) => s.toggleOpeningOpen);
  const addFurniture = usePlinthStore((s) => s.addFurniture);
  const addMeasurement = usePlinthStore((s) => s.addMeasurement);
  const setUI = usePlinthStore((s) => s.setUI);
  const showToast = usePlinthStore((s) => s.showToast);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const [viewport, setViewport] = useState({ width: 960, height: 640 });
  const [cam, setCam] = useState({ panX: 160, panY: 120, pxPerM: 52 });
  const [spacePressed, setSpacePressed] = useState(false);

  const [wallChain, setWallChain] = useState<Point2D[]>([]);
  const [roomBoxStart, setRoomBoxStart] = useState<Point2D | null>(null);
  const [measureStart, setMeasureStart] = useState<Point2D | null>(null);
  const [snapResult, setSnapResult] = useState<SnapResult | null>(null);
  const [openingPreview, setOpeningPreview] =
    useState<OpeningHoverPreview | null>(null);
  const [splitPreview, setSplitPreview] = useState<SplitHoverPreview | null>(
    null,
  );
  const [furnitureGuideLine, setFurnitureGuideLine] = useState<
    [Point2D, Point2D] | null
  >(null);
  const [focusHighlight, setFocusHighlight] = useState<{
    x: number;
    y: number;
    active: boolean;
  } | null>(null);

  const dragRef = useRef<DragSession | null>(null);

  // Observe container resize
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setViewport({ width: rect.width, height: rect.height });
      }
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Fit-to-plan on fitNonce change
  useEffect(() => {
    if (viewport.width <= 40 || viewport.height <= 40) return;
    const b = planBounds(plan);
    const padPx = 76;
    const availW = Math.max(120, viewport.width - RULER_SIZE - padPx * 2);
    const availH = Math.max(120, viewport.height - RULER_SIZE - padPx * 2);
    const worldW = Math.max(2, b.width);
    const worldH = Math.max(2, b.height);
    const nextPxPerM = Math.max(
      MIN_PX_PER_M,
      Math.min(MAX_PX_PER_M, Math.min(availW / worldW, availH / worldH)),
    );
    const cx = b.minX + b.width / 2;
    const cy = b.minY + b.height / 2;
    const screenCx = RULER_SIZE + (viewport.width - RULER_SIZE) / 2;
    const screenCy = RULER_SIZE + (viewport.height - RULER_SIZE) / 2;
    setCam({
      pxPerM: nextPxPerM,
      panX: screenCx - cx * nextPxPerM,
      panY: screenCy - cy * nextPxPerM,
    });
    setZoom2d(nextPxPerM / BASE_PX_PER_M);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitNonce]);

  // Smooth pan-to-coordinate + pulsing highlight ring on focusTarget2d
  useEffect(() => {
    if (!focusTarget2d) return;
    const screenCx = RULER_SIZE + (viewport.width - RULER_SIZE) / 2;
    const screenCy = RULER_SIZE + (viewport.height - RULER_SIZE) / 2;
    setCam((prev) => {
      const nextPxPerM = focusTarget2d.zoom
        ? Math.max(
            MIN_PX_PER_M,
            Math.min(MAX_PX_PER_M, focusTarget2d.zoom * BASE_PX_PER_M),
          )
        : prev.pxPerM;
      setZoom2d(nextPxPerM / BASE_PX_PER_M);
      return {
        pxPerM: nextPxPerM,
        panX: screenCx - focusTarget2d.x * nextPxPerM,
        panY: screenCy - focusTarget2d.y * nextPxPerM,
      };
    });
    setFocusHighlight({ x: focusTarget2d.x, y: focusTarget2d.y, active: true });
    const timer = window.setTimeout(() => {
      setFocusHighlight(null);
    }, 2200);
    return () => window.clearTimeout(timer);
  }, [focusTarget2d, viewport.width, viewport.height, setZoom2d]);

  // Reset transient tool states on tool switch
  useEffect(() => {
    setWallChain([]);
    setRoomBoxStart(null);
    setMeasureStart(null);
    setOpeningPreview(null);
    setSplitPreview(null);
  }, [activeTool]);

  // Space & Escape keyboard shortcuts
  useEffect(() => {
    const isInputFocused = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isInputFocused(e.target)) return;
      if (e.code === 'Space') {
        e.preventDefault();
        setSpacePressed(true);
      } else if (e.key === 'Escape') {
        setWallChain([]);
        setRoomBoxStart(null);
        setMeasureStart(null);
        setOpeningPreview(null);
        setSplitPreview(null);
        if (pendingFurnitureId) {
          setUI({ pendingFurnitureCatalogId: null });
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpacePressed(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [pendingFurnitureId, setUI]);

  const clientToWorld = useCallback(
    (clientX: number, clientY: number): Point2D => {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return [0, 0];
      const sx = clientX - rect.left;
      const sy = clientY - rect.top;
      return [(sx - cam.panX) / cam.pxPerM, (sy - cam.panY) / cam.pxPerM];
    },
    [cam],
  );

  // Commit a list of new walls + detect rooms cleanly
  const commitNewWalls = useCallback(
    (addedWalls: WallSegment[]) => {
      const valid = addedWalls.filter(
        (w) => segmentLength(w.start, w.end) >= 0.1,
      );
      if (valid.length === 0) return;
      const cur = usePlinthStore.getState().plan;
      const nextWalls = [...cur.walls, ...valid];
      const nextRooms = detectRoomsFromWalls(nextWalls, cur.rooms);
      commitPlan({
        ...cur,
        walls: nextWalls,
        rooms: nextRooms,
      });
    },
    [commitPlan],
  );

  // Wheel zoom centered on cursor
  const handleWheel = useCallback(
    (e: React.WheelEvent<SVGSVGElement>) => {
      e.preventDefault();
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const factor = e.deltaY < 0 ? 1.1 : 0.909;
      setCam((prev) => {
        const nextPxPerM = Math.max(
          MIN_PX_PER_M,
          Math.min(MAX_PX_PER_M, prev.pxPerM * factor),
        );
        const wx = (sx - prev.panX) / prev.pxPerM;
        const wy = (sy - prev.panY) / prev.pxPerM;
        setZoom2d(nextPxPerM / BASE_PX_PER_M);
        return {
          pxPerM: nextPxPerM,
          panX: sx - wx * nextPxPerM,
          panY: sy - wy * nextPxPerM,
        };
      });
    },
    [setZoom2d],
  );

  // Pointer Down on Canvas Background
  const handleSvgPointerDown = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      // Middle mouse or Space+left click => pan
      if (e.button === 1 || (e.button === 0 && spacePressed)) {
        e.preventDefault();
        (e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId);
        dragRef.current = {
          kind: 'pan',
          startClientX: e.clientX,
          startClientY: e.clientY,
          startPanX: cam.panX,
          startPanY: cam.panY,
        };
        return;
      }

      if (e.button !== 0) return;

      const rawWorld = clientToWorld(e.clientX, e.clientY);

      // Pending furniture placement from catalog click
      if (pendingFurnitureId) {
        const spec = getFurnitureSpec(pendingFurnitureId);
        const snapped = snapDraftPoint(rawWorld, plan, {
          disableSnap: e.altKey,
        });
        const aligned = snapFurnitureToWalls(
          {
            x: snapped.point[0],
            y: snapped.point[1],
            widthM: spec.defaultWidthM,
            depthM: spec.defaultDepthM,
            rotationDeg: 0,
          },
          plan.walls,
        );
        const item: FurnitureItem = {
          id: createEntityId('furn'),
          catalogId: pendingFurnitureId,
          x: aligned.x,
          y: aligned.y,
          rotationDeg: 0,
          widthM: spec.defaultWidthM,
          depthM: spec.defaultDepthM,
          heightM: spec.defaultHeightM,
          color: spec.defaultColor,
        };
        addFurniture(item);
        setUI({ pendingFurnitureCatalogId: null });
        showToast(`Placed ${spec.name}.`, 'success');
        return;
      }

      if (activeTool === 'select') {
        setSelection(null);
        return;
      }

      if (activeTool === 'wall') {
        const anchor =
          wallChain.length > 0 ? wallChain[wallChain.length - 1] : undefined;
        const snapped = snapDraftPoint(rawWorld, plan, {
          anchor,
          shiftKey: e.shiftKey,
          disableSnap: e.altKey,
        });
        const pt = snapped.point;

        // Close loop if clicking back on start vertex after >= 2 segments
        if (
          wallChain.length >= 2 &&
          segmentLength(pt, wallChain[0]!) < 0.15
        ) {
          const closingWall: WallSegment = {
            id: createEntityId('wall'),
            start: wallChain[wallChain.length - 1]!,
            end: wallChain[0]!,
            thicknessM: wallDraftMode.thicknessM,
            structural: wallDraftMode.structural,
            exterior: wallDraftMode.exterior,
          };
          commitNewWalls([closingWall]);
          setWallChain([]);
          return;
        }

        if (anchor && segmentLength(anchor, pt) >= 0.1) {
          const newWall: WallSegment = {
            id: createEntityId('wall'),
            start: anchor,
            end: pt,
            thicknessM: wallDraftMode.thicknessM,
            structural: wallDraftMode.structural,
            exterior: wallDraftMode.exterior,
          };
          commitNewWalls([newWall]);
        }
        setWallChain((prev) => [...prev, pt]);
        return;
      }

      if (activeTool === 'room-box') {
        const snapped = snapDraftPoint(rawWorld, plan, {
          disableSnap: e.altKey,
        });
        setRoomBoxStart(snapped.point);
        dragRef.current = { kind: 'room-box', startWorld: snapped.point };
        (e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId);
        return;
      }

      if (activeTool === 'door' || activeTool === 'window') {
        const defaultW = activeTool === 'door' ? 0.9 : 1.5;
        const hit = snapOpeningToWall(rawWorld, plan.walls, defaultW);
        if (!hit) {
          showToast('Click directly on a wall to insert an opening.', 'warn');
          return;
        }
        const opening: Opening = {
          id: createEntityId('op'),
          wallId: hit.wall.id,
          kind: activeTool,
          offsetM: hit.offsetM,
          widthM: defaultW,
          heightM: activeTool === 'door' ? 2.15 : 1.35,
          sillHeightM: activeTool === 'door' ? 0 : 0.9,
          swing: activeTool === 'door' ? 'left-in' : 'none',
          openRatio: 0,
        };
        addOpening(opening);
        setSelection({ kind: 'opening', id: opening.id });
        return;
      }

      if (activeTool === 'measure') {
        const snapped = snapDraftPoint(rawWorld, plan, {
          anchor: measureStart ?? undefined,
          shiftKey: e.shiftKey,
          disableSnap: e.altKey,
        });
        if (!measureStart) {
          setMeasureStart(snapped.point);
          dragRef.current = {
            kind: 'measure-drag',
            startWorld: snapped.point,
            moved: false,
          };
          (e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId);
        } else {
          if (segmentLength(measureStart, snapped.point) >= 0.05) {
            addMeasurement({
              id: createEntityId('meas'),
              start: measureStart,
              end: snapped.point,
            });
          }
          setMeasureStart(null);
        }
        return;
      }

      if (activeTool === 'split') {
        if (splitPreview) {
          const cur = usePlinthStore.getState().plan;
          if (e.altKey) {
            // Alt+click deletes non-structural wall cleanly
            if (splitPreview.wall.structural) {
              showToast('Structural walls cannot be removed with Alt+Split.', 'warn');
              return;
            }
            const nextWalls = cur.walls.filter(
              (w) => w.id !== splitPreview.wall.id,
            );
            const nextOpenings = cur.openings.filter(
              (o) => o.wallId !== splitPreview.wall.id,
            );
            commitPlan({
              ...cur,
              walls: nextWalls,
              openings: nextOpenings,
              rooms: detectRoomsFromWalls(nextWalls, cur.rooms),
            });
            setSplitPreview(null);
            return;
          }

          const parts = splitWallAtPoint(splitPreview.wall, splitPreview.point);
          if (!parts) {
            showToast('Click near the interior of a wall to split it.', 'warn');
            return;
          }
          const [w1, w2] = parts;
          const len1 = segmentLength(w1.start, w1.end);
          const nextWalls = cur.walls.flatMap((w) =>
            w.id === splitPreview.wall.id ? [w1, w2] : [w],
          );
          const nextOpenings = cur.openings.flatMap((op) => {
            if (op.wallId !== splitPreview.wall.id) return [op];
            const centerOffset = op.offsetM + op.widthM / 2;
            if (centerOffset <= len1) {
              const clampedW = Math.min(op.widthM, Math.max(0.3, len1 - op.offsetM));
              return [{ ...op, wallId: w1.id, widthM: clampedW }];
            }
            const newOffset = Math.max(0, op.offsetM - len1);
            return [{ ...op, wallId: w2.id, offsetM: newOffset }];
          });
          commitPlan({
            ...cur,
            walls: nextWalls,
            openings: nextOpenings,
            rooms: detectRoomsFromWalls(nextWalls, cur.rooms),
          });
          setSelection({ kind: 'wall', id: w1.id });
          setSplitPreview(null);
        }
      }
    },
    [
      spacePressed,
      cam.panX,
      cam.panY,
      clientToWorld,
      pendingFurnitureId,
      plan,
      activeTool,
      wallChain,
      wallDraftMode,
      measureStart,
      splitPreview,
      addFurniture,
      setUI,
      showToast,
      setSelection,
      commitNewWalls,
      addOpening,
      addMeasurement,
      commitPlan,
    ],
  );

  // Double-click finishes wall chain
  const handleDoubleClick = useCallback(() => {
    if (activeTool === 'wall' && wallChain.length > 0) {
      setWallChain([]);
    }
  }, [activeTool, wallChain.length]);

  // Pointer Move
  const handlePointerMove = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      const rawWorld = clientToWorld(e.clientX, e.clientY);
      setCursorWorldM([roundCoord(rawWorld[0], 3), roundCoord(rawWorld[1], 3)]);

      const drag = dragRef.current;
      if (drag) {
        if (drag.kind === 'pan') {
          setCam((prev) => ({
            ...prev,
            panX: drag.startPanX + (e.clientX - drag.startClientX),
            panY: drag.startPanY + (e.clientY - drag.startClientY),
          }));
          return;
        }

        if (drag.kind === 'furniture-move') {
          const item = usePlinthStore
            .getState()
            .plan.furniture.find((f) => f.id === drag.id);
          if (!item) return;
          drag.moved = true;
          const candidateX = rawWorld[0] - drag.offsetX;
          const candidateY = rawWorld[1] - drag.offsetY;
          if (!e.altKey) {
            const aligned = snapFurnitureToWalls(
              { ...item, x: candidateX, y: candidateY },
              plan.walls,
            );
            setFurnitureGuideLine(aligned.guideLine ?? null);
            updateFurniture(
              drag.id,
              { x: aligned.x, y: aligned.y },
              false,
            );
          } else {
            setFurnitureGuideLine(null);
            updateFurniture(
              drag.id,
              { x: roundCoord(candidateX, 4), y: roundCoord(candidateY, 4) },
              false,
            );
          }
          return;
        }

        if (drag.kind === 'furniture-rotate') {
          drag.moved = true;
          const dx = rawWorld[0] - drag.centerX;
          const dy = rawWorld[1] - drag.centerY;
          // Top handle in local space is (0, -hd) rotated by -rotationDeg
          const svgDeg = (Math.atan2(dx, -dy) * 180) / Math.PI;
          let nextRot = -svgDeg;
          if (!e.shiftKey) {
            nextRot = Math.round(nextRot / 15) * 15;
          }
          // Normalize to [-180, 180]
          nextRot = ((nextRot + 540) % 360) - 180;
          updateFurniture(drag.id, { rotationDeg: roundCoord(nextRot, 1) }, false);
          return;
        }

        if (drag.kind === 'furniture-resize') {
          drag.moved = true;
          const rad = (drag.rotationDeg * Math.PI) / 180;
          const cos = Math.cos(rad);
          const sin = Math.sin(rad);
          const dx = rawWorld[0] - drag.centerX;
          const dy = rawWorld[1] - drag.centerY;
          // Inverse rotate by +rotationDeg (since SVG rotates by -rotationDeg)
          const lx = dx * cos - dy * sin;
          const ly = dx * sin + dy * cos;
          const nextW = Math.max(0.24, Math.min(8, Math.abs(lx) * 2));
          const nextD = Math.max(0.24, Math.min(8, Math.abs(ly) * 2));
          updateFurniture(
            drag.id,
            {
              widthM: roundCoord(nextW, 3),
              depthM: roundCoord(nextD, 3),
            },
            false,
          );
          return;
        }

        if (drag.kind === 'wall-endpoint') {
          drag.moved = true;
          const cur = usePlinthStore.getState().plan;
          const targetWall = cur.walls.find((w) => w.id === drag.wallId);
          if (!targetWall) return;
          const anchor =
            drag.endKey === 'start' ? targetWall.end : targetWall.start;
          const excludeIds = [
            drag.wallId,
            ...drag.coincident.map((c) => c.wallId),
          ];
          const snapped = snapDraftPoint(rawWorld, cur, {
            anchor,
            shiftKey: e.shiftKey,
            excludeWallIds: excludeIds,
            disableSnap: e.altKey,
          });
          setSnapResult(snapped);
          const nextPt = snapped.point;
          const updates = new Map<string, Partial<WallSegment>>();
          updates.set(drag.wallId, { [drag.endKey]: nextPt });
          for (const co of drag.coincident) {
            const prevPatch = updates.get(co.wallId) ?? {};
            updates.set(co.wallId, { ...prevPatch, [co.endKey]: nextPt });
          }
          const nextWalls = cur.walls.map((w) => {
            const patch = updates.get(w.id);
            return patch ? { ...w, ...patch } : w;
          });
          const nextRooms = detectRoomsFromWalls(nextWalls, cur.rooms);
          usePlinthStore.getState().updatePlanSilent((draft) => ({
            ...draft,
            walls: nextWalls,
            rooms: nextRooms,
          }));
          return;
        }

        if (drag.kind === 'room-box') {
          const snapped = snapDraftPoint(rawWorld, plan, {
            disableSnap: e.altKey,
          });
          setSnapResult(snapped);
          return;
        }

        if (drag.kind === 'measure-drag') {
          if (segmentLength(drag.startWorld, rawWorld) > 0.15) {
            drag.moved = true;
          }
          const snapped = snapDraftPoint(rawWorld, plan, {
            anchor: drag.startWorld,
            shiftKey: e.shiftKey,
            disableSnap: e.altKey,
          });
          setSnapResult(snapped);
          return;
        }
      }

      // Hover state updates when not dragging
      if (activeTool === 'wall') {
        const anchor =
          wallChain.length > 0 ? wallChain[wallChain.length - 1] : undefined;
        setSnapResult(
          snapDraftPoint(rawWorld, plan, {
            anchor,
            shiftKey: e.shiftKey,
            disableSnap: e.altKey,
          }),
        );
      } else if (activeTool === 'room-box' || pendingFurnitureId) {
        setSnapResult(
          snapDraftPoint(rawWorld, plan, { disableSnap: e.altKey }),
        );
      } else if (activeTool === 'measure') {
        setSnapResult(
          snapDraftPoint(rawWorld, plan, {
            anchor: measureStart ?? undefined,
            shiftKey: e.shiftKey,
            disableSnap: e.altKey,
          }),
        );
      } else if (activeTool === 'door' || activeTool === 'window') {
        const defaultW = activeTool === 'door' ? 0.9 : 1.5;
        const hit = snapOpeningToWall(rawWorld, plan.walls, defaultW);
        setOpeningPreview(
          hit
            ? {
                wall: hit.wall,
                offsetM: hit.offsetM,
                widthM: defaultW,
                kind: activeTool,
              }
            : null,
        );
      } else if (activeTool === 'split') {
        let bestWall: WallSegment | null = null;
        let bestPt: Point2D | null = null;
        let bestDist = 0.4;
        for (const w of plan.walls) {
          const proj = pointToSegmentDistance(rawWorld, w.start, w.end);
          if (proj.distance < bestDist && proj.t > 0.05 && proj.t < 0.95) {
            bestDist = proj.distance;
            bestWall = w;
            bestPt = [roundCoord(proj.closest[0], 4), roundCoord(proj.closest[1], 4)];
          }
        }
        setSplitPreview(
          bestWall && bestPt ? { wall: bestWall, point: bestPt } : null,
        );
      }
    },
    [
      clientToWorld,
      setCursorWorldM,
      plan,
      updateFurniture,
      activeTool,
      wallChain,
      pendingFurnitureId,
      measureStart,
    ],
  );

  // Pointer Up
  const handlePointerUp = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      const drag = dragRef.current;
      if (!drag) return;
      dragRef.current = null;
      setFurnitureGuideLine(null);

      try {
        if ((e.currentTarget as SVGSVGElement).hasPointerCapture(e.pointerId)) {
          (e.currentTarget as SVGSVGElement).releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore if capture already released
      }

      if (
        (drag.kind === 'furniture-move' ||
          drag.kind === 'furniture-rotate' ||
          drag.kind === 'furniture-resize' ||
          drag.kind === 'wall-endpoint') &&
        drag.moved
      ) {
        const latest = usePlinthStore.getState().plan;
        commitPlan(latest, { pushHistory: false });
        return;
      }

      if (drag.kind === 'room-box') {
        const rawWorld = clientToWorld(e.clientX, e.clientY);
        const snapped = snapDraftPoint(rawWorld, plan, {
          disableSnap: e.altKey,
        });
        const x1 = Math.min(drag.startWorld[0], snapped.point[0]);
        const x2 = Math.max(drag.startWorld[0], snapped.point[0]);
        const y1 = Math.min(drag.startWorld[1], snapped.point[1]);
        const y2 = Math.max(drag.startWorld[1], snapped.point[1]);
        setRoomBoxStart(null);

        if (x2 - x1 >= 0.4 && y2 - y1 >= 0.4) {
          const t = wallDraftMode.thicknessM;
          const s = wallDraftMode.structural;
          const ex = wallDraftMode.exterior;
          const boxWalls: WallSegment[] = [
            { id: createEntityId('wall'), start: [x1, y1], end: [x2, y1], thicknessM: t, structural: s, exterior: ex },
            { id: createEntityId('wall'), start: [x2, y1], end: [x2, y2], thicknessM: t, structural: s, exterior: ex },
            { id: createEntityId('wall'), start: [x2, y2], end: [x1, y2], thicknessM: t, structural: s, exterior: ex },
            { id: createEntityId('wall'), start: [x1, y2], end: [x1, y1], thicknessM: t, structural: s, exterior: ex },
          ];
          commitNewWalls(boxWalls);
          setActiveTool('select');
        }
        return;
      }

      if (drag.kind === 'measure-drag' && drag.moved) {
        const rawWorld = clientToWorld(e.clientX, e.clientY);
        const snapped = snapDraftPoint(rawWorld, plan, {
          anchor: drag.startWorld,
          shiftKey: e.shiftKey,
          disableSnap: e.altKey,
        });
        if (segmentLength(drag.startWorld, snapped.point) >= 0.05) {
          addMeasurement({
            id: createEntityId('meas'),
            start: drag.startWorld,
            end: snapped.point,
          });
        }
        setMeasureStart(null);
      }
    },
    [
      commitPlan,
      clientToWorld,
      plan,
      wallDraftMode,
      commitNewWalls,
      setActiveTool,
      addMeasurement,
    ],
  );

  // Furniture interactive handlers
  const handleFurniturePointerDown = useCallback(
    (item: FurnitureItem, e: React.PointerEvent) => {
      if (spacePressed || activeTool !== 'select' || e.button !== 0) return;
      e.stopPropagation();
      setSelection({ kind: 'furniture', id: item.id });
      snapshotHistory();
      const rawWorld = clientToWorld(e.clientX, e.clientY);
      dragRef.current = {
        kind: 'furniture-move',
        id: item.id,
        offsetX: rawWorld[0] - item.x,
        offsetY: rawWorld[1] - item.y,
        moved: false,
      };
    },
    [spacePressed, activeTool, setSelection, snapshotHistory, clientToWorld],
  );

  const handleFurnitureRotateDown = useCallback(
    (item: FurnitureItem, e: React.PointerEvent) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      snapshotHistory();
      dragRef.current = {
        kind: 'furniture-rotate',
        id: item.id,
        centerX: item.x,
        centerY: item.y,
        moved: false,
      };
    },
    [snapshotHistory],
  );

  const handleFurnitureResizeDown = useCallback(
    (item: FurnitureItem, corner: FurnitureCorner, e: React.PointerEvent) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      snapshotHistory();
      dragRef.current = {
        kind: 'furniture-resize',
        id: item.id,
        corner,
        centerX: item.x,
        centerY: item.y,
        rotationDeg: item.rotationDeg,
        moved: false,
      };
    },
    [snapshotHistory],
  );

  const handleWallEndpointDown = useCallback(
    (wallId: string, endKey: 'start' | 'end', e: React.PointerEvent) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      const cur = usePlinthStore.getState().plan;
      const wall = cur.walls.find((w) => w.id === wallId);
      if (!wall) return;
      const pt = wall[endKey];
      const coincident: Array<{ wallId: string; endKey: 'start' | 'end' }> = [];
      for (const other of cur.walls) {
        if (other.id === wallId) continue;
        if (segmentLength(other.start, pt) < 0.02) {
          coincident.push({ wallId: other.id, endKey: 'start' });
        }
        if (segmentLength(other.end, pt) < 0.02) {
          coincident.push({ wallId: other.id, endKey: 'end' });
        }
      }
      snapshotHistory();
      dragRef.current = {
        kind: 'wall-endpoint',
        wallId,
        endKey,
        coincident,
        moved: false,
      };
    },
    [snapshotHistory],
  );

  // HTML5 Drag & Drop from Furniture Library panel
  const handleDragOver = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    if (e.dataTransfer.types.includes('application/x-plinth-furniture')) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    }
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      const catalogId = e.dataTransfer.getData(
        'application/x-plinth-furniture',
      ) as FurnitureCatalogId;
      if (!catalogId) return;
      e.preventDefault();
      const spec = getFurnitureSpec(catalogId);
      const rawWorld = clientToWorld(e.clientX, e.clientY);
      const snapped = snapDraftPoint(rawWorld, plan);
      const aligned = snapFurnitureToWalls(
        {
          x: snapped.point[0],
          y: snapped.point[1],
          widthM: spec.defaultWidthM,
          depthM: spec.defaultDepthM,
          rotationDeg: 0,
        },
        plan.walls,
      );
      addFurniture({
        id: createEntityId('furn'),
        catalogId,
        x: aligned.x,
        y: aligned.y,
        rotationDeg: 0,
        widthM: spec.defaultWidthM,
        depthM: spec.defaultDepthM,
        heightM: spec.defaultHeightM,
        color: spec.defaultColor,
      });
      setUI({ pendingFurnitureCatalogId: null });
      showToast(`Added ${spec.name} to plan.`, 'success');
    },
    [clientToWorld, plan, addFurniture, setUI, showToast],
  );

  // Precompute grid lines visible in viewport
  const gridLines = useMemo(() => {
    if (!layers.grid || cam.pxPerM <= 0) return null;
    const step = plan.meta.gridModuleM || 0.4064;
    const minWX = (0 - cam.panX) / cam.pxPerM;
    const maxWX = (viewport.width - cam.panX) / cam.pxPerM;
    const minWY = (0 - cam.panY) / cam.pxPerM;
    const maxWY = (viewport.height - cam.panY) / cam.pxPerM;

    const ix0 = Math.floor(minWX / step) - 1;
    const ix1 = Math.ceil(maxWX / step) + 1;
    const iy0 = Math.floor(minWY / step) - 1;
    const iy1 = Math.ceil(maxWY / step) + 1;

    // Skip ultra-dense minor grid when zoomed far out
    const skipMinor = step * cam.pxPerM < 8;
    const vLines: React.ReactNode[] = [];
    const hLines: React.ReactNode[] = [];

    for (let i = ix0; i <= ix1 && vLines.length < 320; i++) {
      const major = ((i % 4) + 4) % 4 === 0;
      if (skipMinor && !major) continue;
      const x = i * step;
      vLines.push(
        <line
          key={`gx-${i}`}
          x1={x}
          y1={minWY - 1}
          x2={x}
          y2={maxWY + 1}
          stroke={major ? 'var(--canvas-grid-major)' : 'var(--canvas-grid-minor)'}
          strokeWidth={(major ? 1 : 0.6) / cam.pxPerM}
        />,
      );
    }

    for (let j = iy0; j <= iy1 && hLines.length < 320; j++) {
      const major = ((j % 4) + 4) % 4 === 0;
      if (skipMinor && !major) continue;
      const y = j * step;
      hLines.push(
        <line
          key={`gy-${j}`}
          x1={minWX - 1}
          y1={y}
          x2={maxWX + 1}
          y2={y}
          stroke={major ? 'var(--canvas-grid-major)' : 'var(--canvas-grid-minor)'}
          strokeWidth={(major ? 1 : 0.6) / cam.pxPerM}
        />,
      );
    }

    return (
      <g id="drafting-grid" style={{ pointerEvents: 'none' }}>
        {vLines}
        {hLines}
      </g>
    );
  }, [layers.grid, plan.meta.gridModuleM, cam, viewport.width, viewport.height]);

  // Exterior Perimeter Live Dimension Chains
  const exteriorDimensions = useMemo(() => {
    if (!layers.dimensions) return null;
    if (plan.walls.length === 0 && plan.rooms.length === 0) return null;

    const b = planBounds(plan);
    const inv = 1 / cam.pxPerM;
    const wallXs = clusterSortedCoords(
      plan.walls
        .filter((w) => Math.abs(w.start[0] - w.end[0]) < 0.05)
        .map((w) => w.start[0]),
      0.2,
    );
    const wallYs = clusterSortedCoords(
      plan.walls
        .filter((w) => Math.abs(w.start[1] - w.end[1]) < 0.05)
        .map((w) => w.start[1]),
      0.2,
    );

    const renderChain = (
      coords: number[],
      fixedCoord: number,
      axis: 'x' | 'y',
      keyPrefix: string,
    ) => {
      if (coords.length < 2) return null;
      return coords.slice(0, -1).map((c1, idx) => {
        const c2 = coords[idx + 1]!;
        const span = c2 - c1;
        if (span < 0.25) return null;
        const mid = (c1 + c2) / 2;
        const label = formatLength(span, units);
        if (axis === 'x') {
          return (
            <g key={`${keyPrefix}-${idx}`}>
              <line
                x1={c1}
                y1={fixedCoord}
                x2={c2}
                y2={fixedCoord}
                stroke="#434d5c"
                strokeWidth={0.9 * inv}
              />
              <line
                x1={c1}
                y1={fixedCoord - 4 * inv}
                x2={c1}
                y2={fixedCoord + 4 * inv}
                stroke="#1a2433"
                strokeWidth={1.1 * inv}
              />
              <line
                x1={c2}
                y1={fixedCoord - 4 * inv}
                x2={c2}
                y2={fixedCoord + 4 * inv}
                stroke="#1a2433"
                strokeWidth={1.1 * inv}
              />
              <rect
                x={mid - 26 * inv}
                y={fixedCoord - 7 * inv}
                width={52 * inv}
                height={14 * inv}
                rx={2 * inv}
                fill="var(--canvas-bg)"
              />
              <text
                x={mid}
                y={fixedCoord + 3 * inv}
                textAnchor="middle"
                fontFamily="var(--font-mono)"
                fontSize={9.5 * inv}
                fontWeight="600"
                fill="#1a2433"
              >
                {label}
              </text>
            </g>
          );
        }
        return (
          <g key={`${keyPrefix}-${idx}`}>
            <line
              x1={fixedCoord}
              y1={c1}
              x2={fixedCoord}
              y2={c2}
              stroke="#434d5c"
              strokeWidth={0.9 * inv}
            />
            <line
              x1={fixedCoord - 4 * inv}
              y1={c1}
              x2={fixedCoord + 4 * inv}
              y2={c1}
              stroke="#1a2433"
              strokeWidth={1.1 * inv}
            />
            <line
              x1={fixedCoord - 4 * inv}
              y1={c2}
              x2={fixedCoord + 4 * inv}
              y2={c2}
              stroke="#1a2433"
              strokeWidth={1.1 * inv}
            />
            <g transform={`translate(${fixedCoord}, ${mid}) rotate(-90)`}>
              <rect
                x={-26 * inv}
                y={-7 * inv}
                width={52 * inv}
                height={14 * inv}
                rx={2 * inv}
                fill="var(--canvas-bg)"
              />
              <text
                x={0}
                y={3 * inv}
                textAnchor="middle"
                fontFamily="var(--font-mono)"
                fontSize={9.5 * inv}
                fontWeight="600"
                fill="#1a2433"
              >
                {label}
              </text>
            </g>
          </g>
        );
      });
    };

    const topBayY = b.minY - 26 * inv;
    const topOverallY = b.minY - 48 * inv;
    const leftBayX = b.minX - 26 * inv;
    const leftOverallX = b.minX - 48 * inv;

    return (
      <g id="exterior-dimensions" style={{ pointerEvents: 'none' }}>
        {wallXs.length > 2 && renderChain(wallXs, topBayY, 'x', 'tx')}
        {renderChain([b.minX, b.maxX], topOverallY, 'x', 'tox')}
        {wallYs.length > 2 && renderChain(wallYs, leftBayX, 'y', 'ly')}
        {renderChain([b.minY, b.maxY], leftOverallX, 'y', 'loy')}
      </g>
    );
  }, [layers.dimensions, plan, cam.pxPerM, units]);

  // Precompute furniture OBBs for clearance overlap check
  const furnitureObbs = useMemo(() => {
    if (!layers.clearances) return new Map<string, Point2D[]>();
    const map = new Map<string, Point2D[]>();
    for (const f of plan.furniture) {
      map.set(f.id, obbCorners(f));
    }
    return map;
  }, [layers.clearances, plan.furniture]);

  const wallById = useMemo(
    () => new Map(plan.walls.map((w) => [w.id, w])),
    [plan.walls],
  );

  const cursorStyle = spacePressed
    ? 'grab'
    : pendingFurnitureId
      ? 'copy'
      : activeTool === 'select'
        ? 'default'
        : 'crosshair';

  const inv = 1 / Math.max(10, cam.pxPerM);

  return (
    <div
      ref={containerRef}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        background: 'var(--canvas-bg)',
        overflow: 'hidden',
        userSelect: 'none',
        cursor: cursorStyle,
      }}
    >
      <Rulers2D
        width={viewport.width}
        height={viewport.height}
        panX={cam.panX}
        panY={cam.panY}
        pxPerM={cam.pxPerM}
        units={units}
        cursorWorldM={cursorWorldM}
        rooms={plan.rooms}
        walls={plan.walls}
      />

      <svg
        width={viewport.width}
        height={viewport.height}
        style={{ display: 'block', width: '100%', height: '100%' }}
        onWheel={handleWheel}
        onPointerDown={handleSvgPointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onDoubleClick={handleDoubleClick}
        onPointerLeave={() => setCursorWorldM(null)}
      >
        <defs>
          {FLOOR_MATERIALS.map((mat) => {
            const id = `mat-pattern-${mat.id satisfies FloorMaterialId}`;
            switch (mat.pattern) {
              case 'plank-h':
                return (
                  <pattern
                    key={id}
                    id={id}
                    width="0.9"
                    height="0.32"
                    patternUnits="userSpaceOnUse"
                  >
                    <rect width="0.9" height="0.32" fill={mat.baseHex} fillOpacity="0.22" />
                    <line x1="0" y1="0.16" x2="0.9" y2="0.16" stroke={mat.accentHex} strokeWidth="0.014" strokeOpacity="0.45" />
                    <line x1="0.45" y1="0" x2="0.45" y2="0.16" stroke={mat.accentHex} strokeWidth="0.012" strokeOpacity="0.4" />
                    <line x1="0.2" y1="0.16" x2="0.2" y2="0.32" stroke={mat.accentHex} strokeWidth="0.012" strokeOpacity="0.4" />
                  </pattern>
                );
              case 'tile-grid':
                return (
                  <pattern
                    key={id}
                    id={id}
                    width="0.6"
                    height="0.6"
                    patternUnits="userSpaceOnUse"
                  >
                    <rect width="0.6" height="0.6" fill={mat.baseHex} fillOpacity="0.24" />
                    <path d="M 0.6 0 L 0 0 0 0.6" fill="none" stroke={mat.accentHex} strokeWidth="0.016" strokeOpacity="0.5" />
                  </pattern>
                );
              case 'speckle':
                return (
                  <pattern
                    key={id}
                    id={id}
                    width="0.5"
                    height="0.5"
                    patternUnits="userSpaceOnUse"
                  >
                    <rect width="0.5" height="0.5" fill={mat.baseHex} fillOpacity="0.24" />
                    <circle cx="0.1" cy="0.12" r="0.016" fill={mat.accentHex} fillOpacity="0.55" />
                    <circle cx="0.34" cy="0.08" r="0.012" fill={mat.accentHex} fillOpacity="0.5" />
                    <circle cx="0.22" cy="0.31" r="0.018" fill={mat.accentHex} fillOpacity="0.45" />
                    <circle cx="0.42" cy="0.39" r="0.014" fill={mat.accentHex} fillOpacity="0.55" />
                  </pattern>
                );
              case 'herringbone':
                return (
                  <pattern
                    key={id}
                    id={id}
                    width="0.6"
                    height="0.6"
                    patternUnits="userSpaceOnUse"
                  >
                    <rect width="0.6" height="0.6" fill={mat.baseHex} fillOpacity="0.22" />
                    <path d="M0 0.3 L0.3 0 L0.6 0.3 M0 0.6 L0.3 0.3 L0.6 0.6" fill="none" stroke={mat.accentHex} strokeWidth="0.014" strokeOpacity="0.48" />
                  </pattern>
                );
              case 'slate':
                return (
                  <pattern
                    key={id}
                    id={id}
                    width="0.7"
                    height="0.5"
                    patternUnits="userSpaceOnUse"
                  >
                    <rect width="0.7" height="0.5" fill={mat.baseHex} fillOpacity="0.22" />
                    <path d="M0 0.25 L0.7 0.25 M0.35 0 L0.35 0.25 M0.55 0.25 L0.55 0.5" fill="none" stroke={mat.accentHex} strokeWidth="0.016" strokeOpacity="0.55" />
                  </pattern>
                );
              case 'weave':
                return (
                  <pattern
                    key={id}
                    id={id}
                    width="0.24"
                    height="0.24"
                    patternUnits="userSpaceOnUse"
                  >
                    <rect width="0.24" height="0.24" fill={mat.baseHex} fillOpacity="0.2" />
                    <path d="M0 0.12 L0.24 0.12 M0.12 0 L0.12 0.24" stroke={mat.accentHex} strokeWidth="0.008" strokeOpacity="0.32" />
                  </pattern>
                );
              case 'deck':
                return (
                  <pattern
                    key={id}
                    id={id}
                    width="0.8"
                    height="0.18"
                    patternUnits="userSpaceOnUse"
                  >
                    <rect width="0.8" height="0.18" fill={mat.baseHex} fillOpacity="0.24" />
                    <line x1="0" y1="0.16" x2="0.8" y2="0.16" stroke={mat.accentHex} strokeWidth="0.018" strokeOpacity="0.55" />
                  </pattern>
                );
              case 'matte':
              default:
                return (
                  <pattern
                    key={id}
                    id={id}
                    width="1.2"
                    height="1.2"
                    patternUnits="userSpaceOnUse"
                  >
                    <rect width="1.2" height="1.2" fill={mat.baseHex} fillOpacity="0.22" />
                    <line x1="0" y1="0" x2="1.2" y2="0" stroke={mat.accentHex} strokeWidth="0.012" strokeOpacity="0.35" />
                    <line x1="0" y1="0" x2="0" y2="1.2" stroke={mat.accentHex} strokeWidth="0.012" strokeOpacity="0.35" />
                  </pattern>
                );
            }
          })}
        </defs>

        <g transform={`translate(${cam.panX}, ${cam.panY}) scale(${cam.pxPerM})`}>
          {/* 1. Drafting Grid */}
          {gridLines}

          {/* 2. Rooms */}
          <g id="rooms-layer">
            {plan.rooms.map((room) => {
              const pts = room.polygon.map(([x, y]) => `${x},${y}`).join(' ');
              const cent = polygonCentroid(room.polygon);
              const bounds = polygonBounds(room.polygon);
              const area = polygonArea(room.polygon);
              const isSelected =
                selection?.kind === 'room' && selection.id === room.id;
              const zoneColor = ZONE_CSS_VAR[room.zone];

              return (
                <g
                  key={room.id}
                  onPointerDown={(e) => {
                    if (spacePressed || activeTool !== 'select' || e.button !== 0) return;
                    e.stopPropagation();
                    setSelection({ kind: 'room', id: room.id });
                  }}
                >
                  <polygon
                    points={pts}
                    fill={`url(#mat-pattern-${room.floorMaterial})`}
                    stroke={isSelected ? 'var(--accent)' : 'none'}
                    strokeWidth={isSelected ? 2 * inv : 0}
                  />
                  {layers.zones && (
                    <polygon
                      points={pts}
                      fill={ZONE_FILL_MAP[room.zone]}
                      stroke={zoneColor}
                      strokeWidth={1.1 * inv}
                      strokeOpacity={0.45}
                      style={{ pointerEvents: 'none' }}
                    />
                  )}
                  {layers.roomLabels && bounds.width * cam.pxPerM >= 46 && (
                    <g
                      transform={`translate(${cent[0]}, ${cent[1]})`}
                      style={{ pointerEvents: 'none' }}
                    >
                      <text
                        x={0}
                        y={-4 * inv}
                        textAnchor="middle"
                        fontFamily="var(--font-sans)"
                        fontSize={12 * inv}
                        fontWeight="600"
                        fill="var(--ink-primary)"
                      >
                        {room.name}
                      </text>
                      <text
                        x={0}
                        y={10 * inv}
                        textAnchor="middle"
                        fontFamily="var(--font-mono)"
                        fontSize={9.5 * inv}
                        fill="var(--ink-secondary)"
                      >
                        {formatArea(area, units)}
                      </text>
                      {layers.zones && (
                        <g transform={`translate(0, ${23 * inv})`}>
                          <rect
                            x={-28 * inv}
                            y={-7 * inv}
                            width={56 * inv}
                            height={13 * inv}
                            rx={2.5 * inv}
                            fill="var(--panel-bg)"
                            fillOpacity={0.9}
                            stroke={zoneColor}
                            strokeWidth={0.9 * inv}
                          />
                          <text
                            x={0}
                            y={2.5 * inv}
                            textAnchor="middle"
                            fontFamily="var(--font-mono)"
                            fontSize={7.8 * inv}
                            fontWeight="600"
                            fill={zoneColor}
                          >
                            {room.zone.toUpperCase()}
                          </text>
                        </g>
                      )}
                      {room.fflOffsetM !== 0 && (
                        <text
                          x={0}
                          y={(layers.zones ? 37 : 23) * inv}
                          textAnchor="middle"
                          fontFamily="var(--font-mono)"
                          fontSize={8 * inv}
                          fontWeight="600"
                          fill={zoneColor}
                        >
                          {`FFL ${formatLength(room.fflOffsetM, units, { compact: true })}`}
                        </text>
                      )}
                    </g>
                  )}
                </g>
              );
            })}
          </g>

          {/* 3. Exterior Perimeter Dimension Chains */}
          {exteriorDimensions}

          {/* 4. Furniture Clearance Envelopes */}
          {layers.furniture && layers.clearances && (
            <g id="clearances-layer" style={{ pointerEvents: 'none' }}>
              {plan.furniture.map((item) => {
                const spec = getFurnitureSpec(item.catalogId);
                if (spec.clearanceFrontM <= 0 && spec.clearanceSideM <= 0) {
                  return null;
                }
                const myObb = furnitureObbs.get(item.id) ?? [];
                let overlaps = false;
                for (const [otherId, otherObb] of furnitureObbs.entries()) {
                  if (otherId === item.id) continue;
                  const otherItem = plan.furniture.find((f) => f.id === otherId);
                  if (otherItem?.catalogId === 'rug-rect') continue;
                  if (item.catalogId === 'rug-rect') continue;
                  if (obbsOverlap(myObb, otherObb)) {
                    overlaps = true;
                    break;
                  }
                }
                const w = item.widthM + spec.clearanceSideM * 2;
                const d = item.depthM + spec.clearanceFrontM;
                return (
                  <g
                    key={`clr-${item.id}`}
                    transform={`translate(${item.x}, ${item.y}) rotate(${-item.rotationDeg})`}
                  >
                    <rect
                      x={-w / 2}
                      y={-item.depthM / 2}
                      width={w}
                      height={d}
                      fill={
                        overlaps
                          ? 'var(--cad-clearance-bad)'
                          : 'var(--cad-clearance-ok)'
                      }
                      stroke={overlaps ? 'var(--state-error)' : 'var(--state-pass)'}
                      strokeWidth={0.9 * inv}
                      strokeDasharray={`${3 * inv} ${2.5 * inv}`}
                    />
                  </g>
                );
              })}
            </g>
          )}

          {/* 5. Furniture Layer */}
          {layers.furniture && (
            <g id="furniture-layer">
              {plan.furniture.map((item) => {
                const isSelected =
                  selection?.kind === 'furniture' && selection.id === item.id;
                return (
                  <g
                    key={item.id}
                    onPointerDown={(e) => handleFurniturePointerDown(item, e)}
                    style={{
                      cursor: activeTool === 'select' ? 'move' : undefined,
                    }}
                  >
                    <FurnitureGlyph2D item={item} selected={isSelected} />
                  </g>
                );
              })}
            </g>
          )}

          {/* 6. Walls Layer */}
          <g id="walls-layer">
            {plan.walls.map((wall) => {
              const poly = computeWallPolygon(wall);
              const pts = poly.map(([x, y]) => `${x},${y}`).join(' ');
              const isSelected =
                selection?.kind === 'wall' && selection.id === wall.id;
              const fill = wall.structural
                ? 'var(--cad-wall-structural)'
                : 'var(--cad-wall-partition)';
              const stroke =
                wall.structural && layers.structuralHighlight
                  ? 'var(--cad-wall-exterior-stroke)'
                  : 'var(--cad-wall-structural)';

              const wallLen = segmentLength(wall.start, wall.end);
              const midX = (wall.start[0] + wall.end[0]) / 2;
              const midY = (wall.start[1] + wall.end[1]) / 2;
              const angleDeg =
                (Math.atan2(
                  wall.end[1] - wall.start[1],
                  wall.end[0] - wall.start[0],
                ) *
                  180) /
                Math.PI;
              const readableDeg =
                angleDeg > 90 || angleDeg <= -90 ? angleDeg + 180 : angleDeg;

              return (
                <g
                  key={wall.id}
                  onPointerDown={(e) => {
                    if (spacePressed || activeTool !== 'select' || e.button !== 0) return;
                    e.stopPropagation();
                    setSelection({ kind: 'wall', id: wall.id });
                  }}
                >
                  <polygon
                    points={pts}
                    fill={fill}
                    stroke={stroke}
                    strokeWidth={
                      (wall.structural && layers.structuralHighlight ? 1.5 : 0.7) *
                      inv
                    }
                  />
                  {isSelected && layers.dimensions && wallLen >= 0.4 && (
                    <g
                      transform={`translate(${midX}, ${midY}) rotate(${readableDeg})`}
                      style={{ pointerEvents: 'none' }}
                    >
                      <rect
                        x={-24 * inv}
                        y={-22 * inv}
                        width={48 * inv}
                        height={14 * inv}
                        rx={2 * inv}
                        fill="#1a2433"
                      />
                      <text
                        x={0}
                        y={-12 * inv}
                        textAnchor="middle"
                        fontFamily="var(--font-mono)"
                        fontSize={9 * inv}
                        fontWeight="600"
                        fill="#ffffff"
                      >
                        {formatLength(wallLen, units)}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}
          </g>

          {/* 7. Openings Layer */}
          <g id="openings-layer">
            {plan.openings.map((op) => {
              const host = wallById.get(op.wallId);
              if (!host) return null;
              const { start, end, dir, normal } = openingWorldEndpoints(host, op);
              const isSelected =
                selection?.kind === 'opening' && selection.id === op.id;

              const onOpeningDown = (e: React.PointerEvent) => {
                if (spacePressed || activeTool !== 'select' || e.button !== 0) return;
                e.stopPropagation();
                setSelection({ kind: 'opening', id: op.id });
              };

              const onOpeningDblClick = (e: React.MouseEvent) => {
                if (activeTool !== 'select') return;
                e.stopPropagation();
                toggleOpeningOpen(op.id);
              };

              const gapLine = (
                <line
                  x1={start[0]}
                  y1={start[1]}
                  x2={end[0]}
                  y2={end[1]}
                  stroke="var(--canvas-bg)"
                  strokeWidth={host.thicknessM + 2.5 * inv}
                  strokeLinecap="butt"
                />
              );

              if (op.kind === 'window') {
                const off = host.thicknessM * 0.26;
                return (
                  <g
                    key={op.id}
                    onPointerDown={onOpeningDown}
                    style={{ cursor: activeTool === 'select' ? 'pointer' : undefined }}
                  >
                    {gapLine}
                    <line
                      x1={start[0]}
                      y1={start[1]}
                      x2={end[0]}
                      y2={end[1]}
                      stroke={isSelected ? 'var(--accent)' : 'var(--cad-window-stroke)'}
                      strokeWidth={1.6 * inv}
                    />
                    <line
                      x1={start[0] + normal[0] * off}
                      y1={start[1] + normal[1] * off}
                      x2={end[0] + normal[0] * off}
                      y2={end[1] + normal[1] * off}
                      stroke="var(--cad-window-stroke)"
                      strokeWidth={1.1 * inv}
                    />
                    <line
                      x1={start[0] - normal[0] * off}
                      y1={start[1] - normal[1] * off}
                      x2={end[0] - normal[0] * off}
                      y2={end[1] - normal[1] * off}
                      stroke="var(--cad-window-stroke)"
                      strokeWidth={1.1 * inv}
                    />
                  </g>
                );
              }

              if (op.kind === 'archway') {
                const halfT = host.thicknessM / 2;
                return (
                  <g
                    key={op.id}
                    onPointerDown={onOpeningDown}
                    style={{ cursor: activeTool === 'select' ? 'pointer' : undefined }}
                  >
                    {gapLine}
                    <line
                      x1={start[0]}
                      y1={start[1]}
                      x2={end[0]}
                      y2={end[1]}
                      stroke="var(--cad-wall-partition)"
                      strokeWidth={1.2 * inv}
                      strokeDasharray={`${4 * inv} ${3 * inv}`}
                    />
                    <line
                      x1={start[0] - normal[0] * halfT}
                      y1={start[1] - normal[1] * halfT}
                      x2={start[0] + normal[0] * halfT}
                      y2={start[1] + normal[1] * halfT}
                      stroke="var(--cad-door-stroke)"
                      strokeWidth={1.5 * inv}
                    />
                    <line
                      x1={end[0] - normal[0] * halfT}
                      y1={end[1] - normal[1] * halfT}
                      x2={end[0] + normal[0] * halfT}
                      y2={end[1] + normal[1] * halfT}
                      stroke="var(--cad-door-stroke)"
                      strokeWidth={1.5 * inv}
                    />
                  </g>
                );
              }

              if (op.kind === 'sliding-door') {
                const midX = (start[0] + end[0]) / 2;
                const midY = (start[1] + end[1]) / 2;
                const off = host.thicknessM * 0.2;
                const overlap = 0.08;
                return (
                  <g
                    key={op.id}
                    onPointerDown={onOpeningDown}
                    onDoubleClick={onOpeningDblClick}
                    style={{ cursor: activeTool === 'select' ? 'pointer' : undefined }}
                  >
                    {gapLine}
                    <line
                      x1={start[0] + normal[0] * off}
                      y1={start[1] + normal[1] * off}
                      x2={midX + dir[0] * overlap + normal[0] * off}
                      y2={midY + dir[1] * overlap + normal[1] * off}
                      stroke="var(--cad-door-stroke)"
                      strokeWidth={2.2 * inv}
                    />
                    <line
                      x1={midX - dir[0] * overlap - normal[0] * off}
                      y1={midY - dir[1] * overlap - normal[1] * off}
                      x2={end[0] - normal[0] * off}
                      y2={end[1] - normal[1] * off}
                      stroke="var(--cad-window-stroke)"
                      strokeWidth={2.2 * inv}
                    />
                  </g>
                );
              }

              // Hinged Door
              const arc = openingSwingArcPath(host, op);
              if (!arc) return <g key={op.id}>{gapLine}</g>;

              if (op.swing === 'double') {
                const halfW = op.widthM / 2;
                const openA: Point2D = [
                  start[0] + normal[0] * halfW,
                  start[1] + normal[1] * halfW,
                ];
                const openB: Point2D = [
                  end[0] + normal[0] * halfW,
                  end[1] + normal[1] * halfW,
                ];
                return (
                  <g
                    key={op.id}
                    onPointerDown={onOpeningDown}
                    onDoubleClick={onOpeningDblClick}
                    style={{ cursor: activeTool === 'select' ? 'pointer' : undefined }}
                  >
                    {gapLine}
                    <line
                      x1={start[0]}
                      y1={start[1]}
                      x2={openA[0]}
                      y2={openA[1]}
                      stroke="var(--cad-door-stroke)"
                      strokeWidth={2 * inv}
                    />
                    <line
                      x1={end[0]}
                      y1={end[1]}
                      x2={openB[0]}
                      y2={openB[1]}
                      stroke="var(--cad-door-stroke)"
                      strokeWidth={2 * inv}
                    />
                    <path
                      d={arc.pathD}
                      fill="none"
                      stroke="var(--cad-door-stroke)"
                      strokeWidth={1.1 * inv}
                      strokeDasharray={`${3.5 * inv} ${2.5 * inv}`}
                    />
                  </g>
                );
              }

              return (
                <g
                  key={op.id}
                  onPointerDown={onOpeningDown}
                  onDoubleClick={onOpeningDblClick}
                  style={{ cursor: activeTool === 'select' ? 'pointer' : undefined }}
                >
                  {gapLine}
                  <line
                    x1={arc.hinge[0]}
                    y1={arc.hinge[1]}
                    x2={arc.openEnd[0]}
                    y2={arc.openEnd[1]}
                    stroke={isSelected ? 'var(--accent)' : 'var(--cad-door-stroke)'}
                    strokeWidth={2 * inv}
                    strokeLinecap="round"
                  />
                  <path
                    d={arc.pathD}
                    fill="none"
                    stroke={isSelected ? 'var(--accent)' : 'var(--cad-door-stroke)'}
                    strokeWidth={1.1 * inv}
                    strokeDasharray={`${3.5 * inv} ${2.5 * inv}`}
                  />
                </g>
              );
            })}
          </g>

          {/* 8. Measurements Layer */}
          <g id="measurements-layer">
            {(plan.measurements ?? []).map((m) => {
              const mx = (m.start[0] + m.end[0]) / 2;
              const my = (m.start[1] + m.end[1]) / 2;
              const len = segmentLength(m.start, m.end);
              const isSelected =
                selection?.kind === 'measurement' && selection.id === m.id;
              return (
                <g
                  key={m.id}
                  onPointerDown={(e) => {
                    if (spacePressed || activeTool !== 'select' || e.button !== 0) return;
                    e.stopPropagation();
                    setSelection({ kind: 'measurement', id: m.id });
                  }}
                  style={{ cursor: activeTool === 'select' ? 'pointer' : undefined }}
                >
                  <line
                    x1={m.start[0]}
                    y1={m.start[1]}
                    x2={m.end[0]}
                    y2={m.end[1]}
                    stroke={isSelected ? 'var(--accent)' : 'var(--cad-measure-stroke)'}
                    strokeWidth={1.6 * inv}
                    strokeDasharray={`${5 * inv} ${3 * inv}`}
                  />
                  <circle
                    cx={m.start[0]}
                    cy={m.start[1]}
                    r={3.5 * inv}
                    fill="var(--cad-measure-stroke)"
                  />
                  <circle
                    cx={m.end[0]}
                    cy={m.end[1]}
                    r={3.5 * inv}
                    fill="var(--cad-measure-stroke)"
                  />
                  <rect
                    x={mx - 26 * inv}
                    y={my - 8 * inv}
                    width={52 * inv}
                    height={16 * inv}
                    rx={3 * inv}
                    fill="var(--state-warn-soft)"
                    stroke="var(--cad-measure-stroke)"
                    strokeWidth={0.9 * inv}
                  />
                  <text
                    x={mx}
                    y={my + 3 * inv}
                    textAnchor="middle"
                    fontFamily="var(--font-mono)"
                    fontSize={9.5 * inv}
                    fontWeight="600"
                    fill="var(--state-warn)"
                  >
                    {formatLength(len, units)}
                  </text>
                </g>
              );
            })}
          </g>

          {/* 9. Interactive Drafting Overlays & Selection Handles */}
          <DraftingOverlay2D
            pxPerM={cam.pxPerM}
            units={units}
            activeTool={activeTool}
            selection={selection}
            walls={plan.walls}
            openings={plan.openings}
            rooms={plan.rooms}
            furniture={plan.furniture}
            measurements={plan.measurements ?? []}
            wallThicknessM={wallDraftMode.thicknessM}
            wallChain={wallChain}
            roomBoxStart={roomBoxStart}
            measureStart={measureStart}
            snapResult={snapResult}
            openingPreview={openingPreview}
            splitPreview={splitPreview}
            pendingFurnitureId={pendingFurnitureId}
            furnitureGuideLine={furnitureGuideLine}
            focusHighlight={focusHighlight}
            onWallEndpointDown={handleWallEndpointDown}
            onFurnitureResizeDown={handleFurnitureResizeDown}
            onFurnitureRotateDown={handleFurnitureRotateDown}
          />
        </g>
      </svg>
    </div>
  );
};
