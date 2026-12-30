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
  getActiveLevel,
  getPlanLevels,
  type BuildingPlacement,
  type FloorMaterialId,
  type FurnitureCatalogId,
  type FurnitureItem,
  type Opening,
  type PlinthPlan,
  type Point2D,
  type Room,
  type RoomZone,
  type StairRun,
  type WallSegment,
} from '../schema/plan';
import { usePlinthStore } from '../state/store';
import { getStairLayout2D } from '../engine/exportSvg';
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
  type Bounds2D,
} from '../engine/geometry';
import { detectRoomsFromWalls } from '../engine/roomDetection';
import {
  analyzeCutFill,
  transformPlanToSite,
  transformSiteToPlan,
} from '../engine/sitePlacement';
import {
  snapDraftPoint,
  snapFurnitureToWalls,
  snapOpeningToWall,
  snapToGrid,
  type SnapResult,
} from '../engine/snapping';
import { M_TO_FT, formatArea, formatLength } from '../engine/units';
import {
  DraftingOverlay2D,
  SiteCutFillOverlay2D,
  type FurnitureCorner,
  type OpeningHoverPreview,
  type SplitHoverPreview,
} from './DraftingOverlay2D';
import { FurnitureGlyph2D } from './FurnitureGlyph2D';
import { RULER_SIZE, Rulers2D } from './Rulers2D';

const BASE_PX_PER_M = 48;
const MIN_PX_PER_M = 2.5;
const MAX_PX_PER_M = 300;

const IDENTITY_PLACEMENT: BuildingPlacement = {
  offsetX: 0,
  offsetY: 0,
  rotationDeg: 0,
  padElevationM: 0,
};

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
      kind: 'stair-move';
      id: string;
      offsetX: number;
      offsetY: number;
      moved: boolean;
    }
  | {
      kind: 'stair-rotate';
      id: string;
      centerX: number;
      centerY: number;
      moved: boolean;
    }
  | {
      kind: 'site-pad-move';
      startSite: Point2D;
      startOffsetX: number;
      startOffsetY: number;
      moved: boolean;
    }
  | {
      kind: 'site-pad-rotate';
      planCenter: Point2D;
      siteCenter: Point2D;
      startAngleRad: number;
      startRotDeg: number;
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
      kind: 'void-box';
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

function withActiveLevelPatch(
  plan: PlinthPlan,
  activeLevelId: string,
  patch: { walls?: WallSegment[]; openings?: Opening[]; rooms?: Room[] },
): PlinthPlan {
  const levels = getPlanLevels(plan);
  const current = getActiveLevel(plan, activeLevelId);
  const nextLevels = levels.map((lvl) =>
    lvl.id === current.id
      ? {
          ...lvl,
          ...(patch.walls !== undefined ? { walls: patch.walls } : {}),
          ...(patch.openings !== undefined ? { openings: patch.openings } : {}),
          ...(patch.rooms !== undefined ? { rooms: patch.rooms } : {}),
        }
      : lvl,
  );
  return {
    ...plan,
    levels: nextLevels,
    activeLevelId: current.id,
    ...(patch.walls !== undefined ? { walls: patch.walls } : {}),
    ...(patch.openings !== undefined ? { openings: patch.openings } : {}),
    ...(patch.rooms !== undefined ? { rooms: patch.rooms } : {}),
  };
}

function computeBuildingPlanBounds(plan: PlinthPlan): Bounds2D {
  const pts: Point2D[] = [];
  const base = planBounds(plan);
  if (
    plan.walls.length > 0 ||
    plan.rooms.length > 0 ||
    plan.furniture.length > 0 ||
    (plan.measurements?.length ?? 0) > 0
  ) {
    pts.push([base.minX, base.minY], [base.maxX, base.maxY]);
  }
  for (const st of plan.stairs ?? []) {
    const layout = getStairLayout2D(st);
    for (const c of obbCorners({
      x: st.x,
      y: st.y,
      widthM: layout.totalW,
      depthM: layout.totalD,
      rotationDeg: st.rotationDeg,
    })) {
      pts.push(c);
    }
  }
  for (const v of plan.voids ?? []) {
    for (const p of v.polygon) pts.push(p);
  }
  if (pts.length === 0) {
    return { minX: 0, minY: 0, maxX: 10, maxY: 8, width: 10, height: 8 };
  }
  return polygonBounds(pts);
}

export const Canvas2D: React.FC = () => {
  const plan = usePlinthStore((s) => s.plan);
  const activeLevelId = usePlinthStore((s) => s.activeLevelId);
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
  const addStair = usePlinthStore((s) => s.addStair);
  const updateStair = usePlinthStore((s) => s.updateStair);
  const deleteStair = usePlinthStore((s) => s.deleteStair);
  const addVoid = usePlinthStore((s) => s.addVoid);
  const deleteVoid = usePlinthStore((s) => s.deleteVoid);
  const addMeasurement = usePlinthStore((s) => s.addMeasurement);
  const updateSitePlacement = usePlinthStore((s) => s.updateSitePlacement);
  const setUI = usePlinthStore((s) => s.setUI);
  const showToast = usePlinthStore((s) => s.showToast);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const [viewport, setViewport] = useState({ width: 960, height: 640 });
  const [cam, setCam] = useState({ panX: 160, panY: 120, pxPerM: 52 });
  const [spacePressed, setSpacePressed] = useState(false);

  const [wallChain, setWallChain] = useState<Point2D[]>([]);
  const [roomBoxStart, setRoomBoxStart] = useState<Point2D | null>(null);
  const [voidBoxStart, setVoidBoxStart] = useState<Point2D | null>(null);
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

  const placement = plan.site?.placement ?? IDENTITY_PLACEMENT;
  const levels = useMemo(() => getPlanLevels(plan), [plan]);
  const activeLevel = useMemo(
    () => getActiveLevel(plan, activeLevelId),
    [plan, activeLevelId],
  );
  const onionLevel = useMemo(() => {
    if (levels.length <= 1 || !layers.onionSkin) return null;
    const idx = levels.findIndex((l) => l.id === activeLevel.id);
    if (idx < 0) return null;
    return idx > 0 ? levels[idx - 1]! : (levels[idx + 1] ?? null);
  }, [levels, activeLevel.id, layers.onionSkin]);

  const buildingPlanBounds = useMemo(
    () => computeBuildingPlanBounds(plan),
    [plan],
  );

  const cutFillAnalysis = useMemo(() => {
    if (!plan.site) return null;
    return analyzeCutFill(plan, plan.site);
  }, [plan]);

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

  // Fit-to-plan / smart site-aware framing on fitNonce change
  useEffect(() => {
    if (viewport.width <= 40 || viewport.height <= 40) return;
    const bldgB = computeBuildingPlanBounds(plan);
    let b = bldgB;

    if (plan.site) {
      const sitePlacement = plan.site.placement;
      const bldgSiteCorners: Point2D[] = [
        transformPlanToSite([bldgB.minX, bldgB.minY], sitePlacement),
        transformPlanToSite([bldgB.maxX, bldgB.minY], sitePlacement),
        transformPlanToSite([bldgB.maxX, bldgB.maxY], sitePlacement),
        transformPlanToSite([bldgB.minX, bldgB.maxY], sitePlacement),
      ];
      const bldgSiteB = polygonBounds(bldgSiteCorners);
      const parcelB = polygonBounds(plan.site.parcelPolygon);
      const siteSpan = Math.max(parcelB.width, parcelB.height);

      if (siteSpan <= 80) {
        b = polygonBounds([...bldgSiteCorners, ...plan.site.parcelPolygon]);
      } else {
        // Large survey (>80m): keep building readable with generous contour/envelope margin
        const margin = Math.max(
          14,
          Math.max(bldgSiteB.width, bldgSiteB.height) * 0.85,
        );
        const framePts: Point2D[] = [
          [bldgSiteB.minX - margin, bldgSiteB.minY - margin],
          [bldgSiteB.maxX + margin, bldgSiteB.maxY + margin],
        ];
        if (plan.site.buildablePolygon.length >= 3) {
          const buildableB = polygonBounds(plan.site.buildablePolygon);
          if (Math.max(buildableB.width, buildableB.height) <= 75) {
            framePts.push(
              [buildableB.minX, buildableB.minY],
              [buildableB.maxX, buildableB.maxY],
            );
          }
        }
        b = polygonBounds(framePts);
      }
    }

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

  // Smooth pan-to-coordinate + pulsing highlight ring on focusTarget2d (plan space -> site space)
  useEffect(() => {
    if (!focusTarget2d) return;
    const sitePt = transformPlanToSite(
      [focusTarget2d.x, focusTarget2d.y],
      placement,
    );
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
        panX: screenCx - sitePt[0] * nextPxPerM,
        panY: screenCy - sitePt[1] * nextPxPerM,
      };
    });
    setFocusHighlight({ x: focusTarget2d.x, y: focusTarget2d.y, active: true });
    const timer = window.setTimeout(() => {
      setFocusHighlight(null);
    }, 2200);
    return () => window.clearTimeout(timer);
  }, [focusTarget2d, placement, viewport.width, viewport.height, setZoom2d]);

  // Reset transient tool states on tool switch
  useEffect(() => {
    setWallChain([]);
    setRoomBoxStart(null);
    setVoidBoxStart(null);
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
        setVoidBoxStart(null);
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

  const clientToSite = useCallback(
    (clientX: number, clientY: number): Point2D => {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return [0, 0];
      const sx = clientX - rect.left;
      const sy = clientY - rect.top;
      return [(sx - cam.panX) / cam.pxPerM, (sy - cam.panY) / cam.pxPerM];
    },
    [cam],
  );

  const clientToPlan = useCallback(
    (clientX: number, clientY: number): Point2D =>
      transformSiteToPlan(clientToSite(clientX, clientY), placement),
    [clientToSite, placement],
  );

  // Commit a list of new walls + detect rooms cleanly on active level
  const commitNewWalls = useCallback(
    (addedWalls: WallSegment[]) => {
      const valid = addedWalls.filter(
        (w) => segmentLength(w.start, w.end) >= 0.1,
      );
      if (valid.length === 0) return;
      const state = usePlinthStore.getState();
      const cur = state.plan;
      const nextWalls = [...cur.walls, ...valid];
      const nextRooms = detectRoomsFromWalls(nextWalls, cur.rooms);
      commitPlan(
        withActiveLevelPatch(cur, state.activeLevelId, {
          walls: nextWalls,
          rooms: nextRooms,
        }),
      );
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

      const rawSite = clientToSite(e.clientX, e.clientY);
      const rawPlan = transformSiteToPlan(rawSite, placement);

      // Site-pad mode: drag building pad smoothly in site coordinates
      if (activeTool === 'site-pad') {
        if (!plan.site) {
          showToast('Add site topography first to position the building pad.', 'warn');
          return;
        }
        snapshotHistory();
        dragRef.current = {
          kind: 'site-pad-move',
          startSite: rawSite,
          startOffsetX: plan.site.placement.offsetX,
          startOffsetY: plan.site.placement.offsetY,
          moved: false,
        };
        (e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId);
        return;
      }

      // Pending furniture placement from catalog click
      if (pendingFurnitureId) {
        const spec = getFurnitureSpec(pendingFurnitureId);
        const snapped = snapDraftPoint(rawPlan, plan, {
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
        const snapped = snapDraftPoint(rawPlan, plan, {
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
        const snapped = snapDraftPoint(rawPlan, plan, {
          disableSnap: e.altKey,
        });
        setRoomBoxStart(snapped.point);
        dragRef.current = { kind: 'room-box', startWorld: snapped.point };
        (e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId);
        return;
      }

      if (activeTool === 'void') {
        const snapped = snapDraftPoint(rawPlan, plan, {
          disableSnap: e.altKey,
        });
        setVoidBoxStart(snapped.point);
        dragRef.current = { kind: 'void-box', startWorld: snapped.point };
        (e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId);
        return;
      }

      if (activeTool === 'stair') {
        const snapped = snapDraftPoint(rawPlan, plan, {
          disableSnap: e.altKey,
        });
        const stair: StairRun = {
          id: createEntityId('stair'),
          x: roundCoord(snapped.point[0], 3),
          y: roundCoord(snapped.point[1], 3),
          widthM: 1.0,
          runLengthM: 3.6,
          riseM: Math.max(0.3, activeLevel.storyHeightM || 2.95),
          rotationDeg: 0,
          shape: 'straight',
          riserCount: 16,
        };
        addStair(stair);
        setActiveTool('select');
        showToast('Placed 16-riser stair run.', 'success');
        return;
      }

      if (activeTool === 'door' || activeTool === 'window') {
        const defaultW = activeTool === 'door' ? 0.9 : 1.5;
        const hit = snapOpeningToWall(rawPlan, plan.walls, defaultW);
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
        const snapped = snapDraftPoint(rawPlan, plan, {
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
          const state = usePlinthStore.getState();
          const cur = state.plan;
          if (e.altKey) {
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
            commitPlan(
              withActiveLevelPatch(cur, state.activeLevelId, {
                walls: nextWalls,
                openings: nextOpenings,
                rooms: detectRoomsFromWalls(nextWalls, cur.rooms),
              }),
            );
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
          commitPlan(
            withActiveLevelPatch(cur, state.activeLevelId, {
              walls: nextWalls,
              openings: nextOpenings,
              rooms: detectRoomsFromWalls(nextWalls, cur.rooms),
            }),
          );
          setSelection({ kind: 'wall', id: w1.id });
          setSplitPreview(null);
        }
      }
    },
    [
      spacePressed,
      cam.panX,
      cam.panY,
      clientToSite,
      placement,
      activeTool,
      plan,
      snapshotHistory,
      pendingFurnitureId,
      wallChain,
      wallDraftMode,
      activeLevel.storyHeightM,
      measureStart,
      splitPreview,
      addFurniture,
      addStair,
      setActiveTool,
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
      const rawSite = clientToSite(e.clientX, e.clientY);
      const rawPlan = transformSiteToPlan(rawSite, placement);
      setCursorWorldM([roundCoord(rawSite[0], 3), roundCoord(rawSite[1], 3)]);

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

        if (drag.kind === 'site-pad-move') {
          const dx = rawSite[0] - drag.startSite[0];
          const dy = rawSite[1] - drag.startSite[1];
          if (Math.hypot(dx, dy) > 0.005) drag.moved = true;
          updateSitePlacement(
            {
              offsetX: roundCoord(drag.startOffsetX + dx, 3),
              offsetY: roundCoord(drag.startOffsetY + dy, 3),
            },
            false,
          );
          return;
        }

        if (drag.kind === 'site-pad-rotate') {
          drag.moved = true;
          const curAngle = Math.atan2(
            rawSite[1] - drag.siteCenter[1],
            rawSite[0] - drag.siteCenter[0],
          );
          const deltaDeg = ((curAngle - drag.startAngleRad) * 180) / Math.PI;
          let nextRot = drag.startRotDeg + deltaDeg;
          if (!e.shiftKey) {
            nextRot = Math.round(nextRot / 15) * 15;
          }
          nextRot = ((nextRot + 540) % 360) - 180;
          const rad = (nextRot * Math.PI) / 180;
          const rotCx =
            drag.planCenter[0] * Math.cos(rad) - drag.planCenter[1] * Math.sin(rad);
          const rotCy =
            drag.planCenter[0] * Math.sin(rad) + drag.planCenter[1] * Math.cos(rad);
          updateSitePlacement(
            {
              offsetX: roundCoord(drag.siteCenter[0] - rotCx, 3),
              offsetY: roundCoord(drag.siteCenter[1] - rotCy, 3),
              rotationDeg: roundCoord(nextRot, 1),
            },
            false,
          );
          return;
        }

        if (drag.kind === 'furniture-move') {
          const item = usePlinthStore
            .getState()
            .plan.furniture.find((f) => f.id === drag.id);
          if (!item) return;
          drag.moved = true;
          const candidateX = rawPlan[0] - drag.offsetX;
          const candidateY = rawPlan[1] - drag.offsetY;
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
          const dx = rawPlan[0] - drag.centerX;
          const dy = rawPlan[1] - drag.centerY;
          const svgDeg = (Math.atan2(dx, -dy) * 180) / Math.PI;
          let nextRot = -svgDeg;
          if (!e.shiftKey) {
            nextRot = Math.round(nextRot / 15) * 15;
          }
          nextRot = ((nextRot + 540) % 360) - 180;
          updateFurniture(drag.id, { rotationDeg: roundCoord(nextRot, 1) }, false);
          return;
        }

        if (drag.kind === 'furniture-resize') {
          drag.moved = true;
          const rad = (drag.rotationDeg * Math.PI) / 180;
          const cos = Math.cos(rad);
          const sin = Math.sin(rad);
          const dx = rawPlan[0] - drag.centerX;
          const dy = rawPlan[1] - drag.centerY;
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

        if (drag.kind === 'stair-move') {
          drag.moved = true;
          const cx = rawPlan[0] - drag.offsetX;
          const cy = rawPlan[1] - drag.offsetY;
          const [sx, sy] = e.altKey
            ? [roundCoord(cx, 3), roundCoord(cy, 3)]
            : snapToGrid([cx, cy], (plan.meta.gridModuleM || 0.4064) * 0.5);
          updateStair(drag.id, { x: sx, y: sy }, false);
          return;
        }

        if (drag.kind === 'stair-rotate') {
          drag.moved = true;
          const dx = rawPlan[0] - drag.centerX;
          const dy = rawPlan[1] - drag.centerY;
          const svgDeg = (Math.atan2(dx, -dy) * 180) / Math.PI;
          let nextRot = -svgDeg;
          if (!e.shiftKey) {
            nextRot = Math.round(nextRot / 15) * 15;
          }
          nextRot = ((nextRot + 540) % 360) - 180;
          updateStair(drag.id, { rotationDeg: roundCoord(nextRot, 1) }, false);
          return;
        }

        if (drag.kind === 'wall-endpoint') {
          drag.moved = true;
          const state = usePlinthStore.getState();
          const cur = state.plan;
          const targetWall = cur.walls.find((w) => w.id === drag.wallId);
          if (!targetWall) return;
          const anchor =
            drag.endKey === 'start' ? targetWall.end : targetWall.start;
          const excludeIds = [
            drag.wallId,
            ...drag.coincident.map((c) => c.wallId),
          ];
          const snapped = snapDraftPoint(rawPlan, cur, {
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
          state.updatePlanSilent((draft) =>
            withActiveLevelPatch(draft, state.activeLevelId, {
              walls: nextWalls,
              rooms: nextRooms,
            }),
          );
          return;
        }

        if (drag.kind === 'room-box' || drag.kind === 'void-box') {
          const snapped = snapDraftPoint(rawPlan, plan, {
            disableSnap: e.altKey,
          });
          setSnapResult(snapped);
          return;
        }

        if (drag.kind === 'measure-drag') {
          if (segmentLength(drag.startWorld, rawPlan) > 0.15) {
            drag.moved = true;
          }
          const snapped = snapDraftPoint(rawPlan, plan, {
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
          snapDraftPoint(rawPlan, plan, {
            anchor,
            shiftKey: e.shiftKey,
            disableSnap: e.altKey,
          }),
        );
      } else if (
        activeTool === 'room-box' ||
        activeTool === 'void' ||
        activeTool === 'stair' ||
        pendingFurnitureId
      ) {
        setSnapResult(
          snapDraftPoint(rawPlan, plan, { disableSnap: e.altKey }),
        );
      } else if (activeTool === 'measure') {
        setSnapResult(
          snapDraftPoint(rawPlan, plan, {
            anchor: measureStart ?? undefined,
            shiftKey: e.shiftKey,
            disableSnap: e.altKey,
          }),
        );
      } else if (activeTool === 'door' || activeTool === 'window') {
        const defaultW = activeTool === 'door' ? 0.9 : 1.5;
        const hit = snapOpeningToWall(rawPlan, plan.walls, defaultW);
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
          const proj = pointToSegmentDistance(rawPlan, w.start, w.end);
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
      clientToSite,
      placement,
      setCursorWorldM,
      plan,
      updateSitePlacement,
      updateFurniture,
      updateStair,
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
          drag.kind === 'stair-move' ||
          drag.kind === 'stair-rotate' ||
          drag.kind === 'site-pad-move' ||
          drag.kind === 'site-pad-rotate' ||
          drag.kind === 'wall-endpoint') &&
        drag.moved
      ) {
        const latest = usePlinthStore.getState().plan;
        commitPlan(latest, { pushHistory: false });
        return;
      }

      if (drag.kind === 'room-box') {
        const rawPlan = clientToPlan(e.clientX, e.clientY);
        const snapped = snapDraftPoint(rawPlan, plan, {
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

      if (drag.kind === 'void-box') {
        const rawPlan = clientToPlan(e.clientX, e.clientY);
        const snapped = snapDraftPoint(rawPlan, plan, {
          disableSnap: e.altKey,
        });
        const x1 = Math.min(drag.startWorld[0], snapped.point[0]);
        const x2 = Math.max(drag.startWorld[0], snapped.point[0]);
        const y1 = Math.min(drag.startWorld[1], snapped.point[1]);
        const y2 = Math.max(drag.startWorld[1], snapped.point[1]);
        setVoidBoxStart(null);

        if (x2 - x1 >= 0.4 && y2 - y1 >= 0.4) {
          addVoid({
            id: createEntityId('void'),
            name: 'Open Below',
            polygon: [
              [x1, y1],
              [x2, y1],
              [x2, y2],
              [x1, y2],
            ],
          });
          setActiveTool('select');
          showToast('Added floor slab void.', 'success');
        }
        return;
      }

      if (drag.kind === 'measure-drag' && drag.moved) {
        const rawPlan = clientToPlan(e.clientX, e.clientY);
        const snapped = snapDraftPoint(rawPlan, plan, {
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
      clientToPlan,
      plan,
      wallDraftMode,
      commitNewWalls,
      setActiveTool,
      addVoid,
      showToast,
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
      const rawPlan = clientToPlan(e.clientX, e.clientY);
      dragRef.current = {
        kind: 'furniture-move',
        id: item.id,
        offsetX: rawPlan[0] - item.x,
        offsetY: rawPlan[1] - item.y,
        moved: false,
      };
    },
    [spacePressed, activeTool, setSelection, snapshotHistory, clientToPlan],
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

  // Stair interactive handlers
  const handleStairPointerDown = useCallback(
    (stair: StairRun, e: React.PointerEvent) => {
      if (spacePressed || e.button !== 0) return;
      if (activeTool === 'split') {
        e.stopPropagation();
        deleteStair(stair.id);
        showToast('Removed stair run.', 'info');
        return;
      }
      if (activeTool !== 'select') return;
      e.stopPropagation();
      setSelection({ kind: 'stair', id: stair.id });
      snapshotHistory();
      const rawPlan = clientToPlan(e.clientX, e.clientY);
      dragRef.current = {
        kind: 'stair-move',
        id: stair.id,
        offsetX: rawPlan[0] - stair.x,
        offsetY: rawPlan[1] - stair.y,
        moved: false,
      };
    },
    [
      spacePressed,
      activeTool,
      deleteStair,
      showToast,
      setSelection,
      snapshotHistory,
      clientToPlan,
    ],
  );

  const handleStairRotateDown = useCallback(
    (stair: StairRun, e: React.PointerEvent) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      snapshotHistory();
      dragRef.current = {
        kind: 'stair-rotate',
        id: stair.id,
        centerX: stair.x,
        centerY: stair.y,
        moved: false,
      };
    },
    [snapshotHistory],
  );

  const handleSitePadRotateDown = useCallback(
    (e: React.PointerEvent) => {
      if (e.button !== 0 || !plan.site) return;
      e.stopPropagation();
      snapshotHistory();
      const rawSite = clientToSite(e.clientX, e.clientY);
      const planCenter: Point2D = [
        buildingPlanBounds.minX + buildingPlanBounds.width / 2,
        buildingPlanBounds.minY + buildingPlanBounds.height / 2,
      ];
      const siteCenter = transformPlanToSite(planCenter, plan.site.placement);
      const startAngleRad = Math.atan2(
        rawSite[1] - siteCenter[1],
        rawSite[0] - siteCenter[0],
      );
      dragRef.current = {
        kind: 'site-pad-rotate',
        planCenter,
        siteCenter,
        startAngleRad,
        startRotDeg: plan.site.placement.rotationDeg,
        moved: false,
      };
    },
    [plan.site, snapshotHistory, clientToSite, buildingPlanBounds],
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
      const rawPlan = clientToPlan(e.clientX, e.clientY);
      const snapped = snapDraftPoint(rawPlan, plan);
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
    [clientToPlan, plan, addFurniture, setUI, showToast],
  );

  // Precompute grid lines visible in viewport
  const gridLines = useMemo(() => {
    if (!layers.grid || cam.pxPerM <= 0) return null;
    const baseStep = plan.meta.gridModuleM || 0.4064;
    const mult =
      baseStep * 4 * cam.pxPerM < 10
        ? Math.ceil(12 / Math.max(0.2, baseStep * 4 * cam.pxPerM))
        : 1;
    const step = baseStep * mult;
    const minWX = (0 - cam.panX) / cam.pxPerM;
    const maxWX = (viewport.width - cam.panX) / cam.pxPerM;
    const minWY = (0 - cam.panY) / cam.pxPerM;
    const maxWY = (viewport.height - cam.panY) / cam.pxPerM;

    const ix0 = Math.floor(minWX / step) - 1;
    const ix1 = Math.ceil(maxWX / step) + 1;
    const iy0 = Math.floor(minWY / step) - 1;
    const iy1 = Math.ceil(maxWY / step) + 1;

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

  // Site topography layer (in site coordinates)
  const siteLayer = useMemo(() => {
    if (!plan.site || !layers.site) return null;
    const site = plan.site;
    const inv = 1 / Math.max(2.5, cam.pxPerM);
    const parcelPts = site.parcelPolygon.map(([x, y]) => `${x},${y}`).join(' ');
    const parcelB = polygonBounds(site.parcelPolygon);

    const contourLabels: React.ReactNode[] = [];
    if (layers.contours) {
      let labelCount = 0;
      for (const c of site.contours) {
        if (!c.isIndex || c.points.length < 2 || labelCount >= 36) continue;
        const spanPx =
          segmentLength(c.points[0]!, c.points[c.points.length - 1]!) * cam.pxPerM;
        if (spanPx < 55) continue;
        const midIdx = Math.floor(c.points.length / 2);
        const pMid = c.points[midIdx]!;
        const pPrev = c.points[Math.max(0, midIdx - 1)]!;
        const pNext = c.points[Math.min(c.points.length - 1, midIdx + 1)]!;
        let deg =
          (Math.atan2(pNext[1] - pPrev[1], pNext[0] - pPrev[0]) * 180) / Math.PI;
        if (deg > 90 || deg <= -90) deg += 180;
        const elevM = site.datumElevationM + c.elevationM;
        const labelText =
          units === 'imperial'
            ? `${(elevM * M_TO_FT).toFixed(1)}'`
            : `${elevM.toFixed(1)} m`;
        const pillW = Math.max(30, labelText.length * 5.8 + 8) * inv;
        contourLabels.push(
          <g
            key={`clbl-${c.id}`}
            transform={`translate(${pMid[0]}, ${pMid[1]}) rotate(${deg})`}
          >
            <rect
              x={-pillW / 2}
              y={-6 * inv}
              width={pillW}
              height={11 * inv}
              rx={2 * inv}
              fill="var(--canvas-bg)"
              fillOpacity={0.86}
            />
            <text
              x={0}
              y={2.8 * inv}
              textAnchor="middle"
              fontFamily="var(--font-mono)"
              fontSize={8.5 * inv}
              fontWeight="600"
              fill="#7a6b54"
            >
              {labelText}
            </text>
          </g>,
        );
        labelCount += 1;
      }
    }

    // North Arrow & Downhill Slope indicator positioned cleanly in top-right site margin
    const indicatorX = parcelB.maxX + 28 * inv;
    const northY = parcelB.minY + 18 * inv;
    const slopeY = northY + 56 * inv;

    return (
      <g id="site-layer" style={{ pointerEvents: 'none' }}>
        {/* Parcel boundary */}
        <polygon
          points={parcelPts}
          fill="rgba(33, 97, 76, 0.04)"
          stroke="#21614c"
          strokeWidth={1.6 * inv}
          strokeDasharray={`${8 * inv} ${4 * inv}`}
        />

        {/* Road polylines */}
        {site.roadPolylines?.map((road, idx) => (
          <polyline
            key={`road-${idx}`}
            points={road.map(([x, y]) => `${x},${y}`).join(' ')}
            fill="none"
            stroke="#a9a497"
            strokeWidth={3.2 * inv}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ))}

        {/* Contours */}
        {layers.contours && (
          <g id="site-contours-layer">
            {site.contours.map((c) => (
              <polyline
                key={c.id}
                points={c.points.map(([x, y]) => `${x},${y}`).join(' ')}
                fill="none"
                stroke={c.isIndex ? '#7a6b54' : '#bcb2a0'}
                strokeWidth={(c.isIndex ? 1.45 : 0.85) * inv}
              />
            ))}
            {contourLabels}
          </g>
        )}

        {/* Buildable Envelope */}
        {site.buildablePolygon.length >= 3 && (
          <polygon
            points={site.buildablePolygon.map(([x, y]) => `${x},${y}`).join(' ')}
            fill="rgba(30, 79, 163, 0.025)"
            stroke="#1e4fa3"
            strokeWidth={1.5 * inv}
            strokeDasharray={`${6 * inv} ${4 * inv}`}
          />
        )}

        {/* Architectural North Arrow */}
        <g transform={`translate(${indicatorX}, ${northY})`}>
          <circle
            cx={0}
            cy={0}
            r={16 * inv}
            fill="var(--panel-bg)"
            stroke="#1a2433"
            strokeWidth={1.2 * inv}
          />
          <g transform={`rotate(${site.northAngleDeg})`}>
            <polygon
              points={`0,${-12 * inv} ${-4.5 * inv},${5 * inv} 0,${1 * inv}`}
              fill="#1a2433"
            />
            <polygon
              points={`0,${-12 * inv} ${4.5 * inv},${5 * inv} 0,${1 * inv}`}
              fill="#fbfaf7"
              stroke="#1a2433"
              strokeWidth={0.8 * inv}
            />
          </g>
          <text
            x={0}
            y={25 * inv}
            textAnchor="middle"
            fontFamily="var(--font-mono)"
            fontSize={8.5 * inv}
            fontWeight="700"
            fill="#1e4fa3"
          >
            N
          </text>
        </g>

        {/* Downhill Slope Indicator */}
        {site.stats.avgSlopePct > 0.2 && (
          <g transform={`translate(${indicatorX}, ${slopeY})`}>
            <circle
              cx={0}
              cy={0}
              r={14 * inv}
              fill="var(--panel-bg)"
              stroke="#7a6b54"
              strokeWidth={1.1 * inv}
            />
            <g transform={`rotate(${site.stats.downhillBearingDeg})`}>
              <line
                x1={0}
                y1={8 * inv}
                x2={0}
                y2={-8 * inv}
                stroke="#7a6b54"
                strokeWidth={1.6 * inv}
              />
              <polygon
                points={`0,${-10 * inv} ${-3.8 * inv},${-3.5 * inv} ${3.8 * inv},${-3.5 * inv}`}
                fill="#7a6b54"
              />
            </g>
            <text
              x={0}
              y={23 * inv}
              textAnchor="middle"
              fontFamily="var(--font-mono)"
              fontSize={7.8 * inv}
              fontWeight="600"
              fill="#7a6b54"
            >
              {`DN ${site.stats.avgSlopePct.toFixed(0)}%`}
            </text>
          </g>
        )}
      </g>
    );
  }, [plan.site, layers.site, layers.contours, cam.pxPerM, units]);

  // Exterior Perimeter Live Dimension Chains
  const exteriorDimensions = useMemo(() => {
    if (!layers.dimensions) return null;
    if (plan.walls.length === 0 && plan.rooms.length === 0) return null;

    const b = planBounds(plan);
    const inv = 1 / Math.max(2.5, cam.pxPerM);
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
    : activeTool === 'site-pad'
      ? 'move'
      : pendingFurnitureId
        ? 'copy'
        : activeTool === 'select'
          ? 'default'
          : 'crosshair';

  const inv = 1 / Math.max(2.5, cam.pxPerM);

  const renderStairCad = (
    stair: StairRun,
    opts: { isSelected?: boolean; isOnion?: boolean },
  ) => {
    const layout = getStairLayout2D(stair);
    const strokeCol = opts.isOnion
      ? '#43536b'
      : opts.isSelected
        ? '#1e4fa3'
        : '#1a2433';
    const treadStroke = opts.isOnion ? '#43536b' : '#434d5c';
    const fillFlight = opts.isOnion
      ? 'rgba(67, 83, 107, 0.08)'
      : opts.isSelected
        ? '#e6eefb'
        : '#f5efe4';
    const fillLanding = opts.isOnion
      ? 'rgba(67, 83, 107, 0.08)'
      : opts.isSelected
        ? '#dbe7f9'
        : '#efe8da';
    const dash = opts.isOnion ? `${4 * inv} ${3 * inv}` : undefined;

    return (
      <g
        transform={`translate(${stair.x}, ${stair.y}) rotate(${-stair.rotationDeg})`}
      >
        {layout.landings.map((land, idx) => (
          <rect
            key={`lnd-${idx}`}
            x={land.x0}
            y={land.y0}
            width={land.x1 - land.x0}
            height={land.y1 - land.y0}
            fill={fillLanding}
            stroke={strokeCol}
            strokeWidth={1.3 * inv}
            strokeDasharray={dash}
          />
        ))}

        {layout.flights.map((fl, fIdx) => {
          const fw = fl.x1 - fl.x0;
          const fh = fl.y1 - fl.y0;
          const n = Math.max(2, fl.riserCount);
          const lines: React.ReactNode[] = [];
          for (let i = 1; i < n; i++) {
            const t = i / n;
            if (fl.dir === '+x' || fl.dir === '-x') {
              const lx = fl.x0 + t * fw;
              lines.push(
                <line
                  key={`tr-${fIdx}-${i}`}
                  x1={lx}
                  y1={fl.y0}
                  x2={lx}
                  y2={fl.y1}
                  stroke={treadStroke}
                  strokeWidth={0.9 * inv}
                  strokeDasharray={dash}
                />,
              );
            } else {
              const ly = fl.y0 + t * fh;
              lines.push(
                <line
                  key={`tr-${fIdx}-${i}`}
                  x1={fl.x0}
                  y1={ly}
                  x2={fl.x1}
                  y2={ly}
                  stroke={treadStroke}
                  strokeWidth={0.9 * inv}
                  strokeDasharray={dash}
                />,
              );
            }
          }

          return (
            <g key={`fl-${fIdx}`}>
              <rect
                x={fl.x0}
                y={fl.y0}
                width={fw}
                height={fh}
                fill={fillFlight}
                stroke={strokeCol}
                strokeWidth={1.3 * inv}
                strokeDasharray={dash}
              />
              {lines}
            </g>
          );
        })}

        {/* Diagonal cut/break mark near 60% of straight run */}
        {!opts.isOnion && stair.shape === 'straight' && layout.flights[0] && (() => {
          const fl = layout.flights[0];
          const bx = fl.x0 + 0.6 * (fl.x1 - fl.x0);
          const by0 = fl.y0 - 3 * inv;
          const by1 = fl.y1 + 3 * inv;
          const midY = (by0 + by1) / 2;
          const j = 3.5 * inv;
          return (
            <path
              d={`M ${bx - j} ${by0} L ${bx + j} ${midY - j} L ${bx - j} ${midY + j} L ${bx + j} ${by1}`}
              fill="none"
              stroke={strokeCol}
              strokeWidth={1.4 * inv}
            />
          );
        })()}

        {/* Centerline UP arrow */}
        {!opts.isOnion && layout.upPolyline.length >= 2 && (() => {
          const start = layout.upPolyline[0]!;
          const prev = layout.upPolyline[layout.upPolyline.length - 2]!;
          const tip = layout.upPolyline[layout.upPolyline.length - 1]!;
          const dx = tip[0] - prev[0];
          const dy = tip[1] - prev[1];
          const len = Math.hypot(dx, dy) || 1;
          const ux = dx / len;
          const uy = dy / len;
          const hLen = 6 * inv;
          const hW = 4 * inv;
          const a1x = tip[0] - ux * hLen - uy * hW;
          const a1y = tip[1] - uy * hLen + ux * hW;
          const a2x = tip[0] - ux * hLen + uy * hW;
          const a2y = tip[1] - uy * hLen - ux * hW;
          return (
            <g style={{ pointerEvents: 'none' }}>
              <polyline
                points={layout.upPolyline.map(([px, py]) => `${px},${py}`).join(' ')}
                fill="none"
                stroke="#1e4fa3"
                strokeWidth={1.4 * inv}
              />
              <circle cx={start[0]} cy={start[1]} r={2.8 * inv} fill="#1e4fa3" />
              <polygon
                points={`${tip[0]},${tip[1]} ${a1x},${a1y} ${a2x},${a2y}`}
                fill="#1e4fa3"
              />
            </g>
          );
        })()}

        {/* Subtle riser label */}
        {!opts.isOnion && (
          <text
            x={0}
            y={layout.totalD * 0.5 + 12 * inv}
            textAnchor="middle"
            fontFamily="var(--font-mono)"
            fontSize={8.5 * inv}
            fontWeight="600"
            fill={opts.isSelected ? '#1e4fa3' : '#1a2433'}
            style={{ pointerEvents: 'none' }}
          >
            {`${stair.riserCount}R · UP`}
          </text>
        )}
      </g>
    );
  };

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
        placement={placement}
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
          <pattern
            id="plinth-void-hatch"
            width="0.4"
            height="0.4"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(45)"
          >
            <rect width="0.4" height="0.4" fill="rgba(30, 79, 163, 0.04)" />
            <line
              x1="0"
              y1="0"
              x2="0"
              y2="0.4"
              stroke="#1e4fa3"
              strokeWidth="0.024"
              strokeOpacity="0.28"
            />
          </pattern>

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

          {/* 1b. Site Topography Layer (Site Coordinates) */}
          {siteLayer}

          {/* 2-9. Building Entities (Transformed from Building Space -> Site Space) */}
          <g
            id="building-space"
            transform={`translate(${placement.offsetX}, ${placement.offsetY}) rotate(${placement.rotationDeg})`}
          >
            {/* 2a. Onion-Skin Underlay of Adjacent Level */}
            {onionLevel && (
              <g
                id="onion-skin-layer"
                opacity={0.22}
                style={{ pointerEvents: 'none' }}
              >
                {(onionLevel.voids ?? []).map((v) => (
                  <polygon
                    key={`on-v-${v.id}`}
                    points={v.polygon.map(([x, y]) => `${x},${y}`).join(' ')}
                    fill="none"
                    stroke="#43536b"
                    strokeWidth={1.3 * inv}
                    strokeDasharray={`${5 * inv} ${3 * inv}`}
                  />
                ))}
                {onionLevel.walls.map((w) => (
                  <polygon
                    key={`on-w-${w.id}`}
                    points={computeWallPolygon(w)
                      .map(([x, y]) => `${x},${y}`)
                      .join(' ')}
                    fill="rgba(67, 83, 107, 0.14)"
                    stroke="#43536b"
                    strokeWidth={1.1 * inv}
                    strokeDasharray={`${5 * inv} ${3 * inv}`}
                  />
                ))}
                {onionLevel.openings.map((op) => {
                  const host = onionLevel.walls.find((w) => w.id === op.wallId);
                  if (!host) return null;
                  const { start, end } = openingWorldEndpoints(host, op);
                  const arc = openingSwingArcPath(host, op);
                  return (
                    <g key={`on-op-${op.id}`}>
                      <line
                        x1={start[0]}
                        y1={start[1]}
                        x2={end[0]}
                        y2={end[1]}
                        stroke="#43536b"
                        strokeWidth={1.5 * inv}
                        strokeDasharray={`${3 * inv} ${2.5 * inv}`}
                      />
                      {arc && (
                        <path
                          d={arc.pathD}
                          fill="none"
                          stroke="#43536b"
                          strokeWidth={1 * inv}
                          strokeDasharray={`${3 * inv} ${2.5 * inv}`}
                        />
                      )}
                    </g>
                  );
                })}
                {(onionLevel.stairs ?? []).map((st) => (
                  <g key={`on-st-${st.id}`}>
                    {renderStairCad(st, { isOnion: true })}
                  </g>
                ))}
              </g>
            )}

            {/* 2b. Rooms */}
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

            {/* 2c. Slab Voids */}
            <g id="voids-layer">
              {(plan.voids ?? []).map((v) => {
                if (v.polygon.length < 3) return null;
                const pts = v.polygon.map(([x, y]) => `${x},${y}`).join(' ');
                const cent = polygonCentroid(v.polygon);
                const vb = polygonBounds(v.polygon);
                const isSelected =
                  selection?.kind === 'void' && selection.id === v.id;
                return (
                  <g
                    key={v.id}
                    onPointerDown={(e) => {
                      if (spacePressed || e.button !== 0) return;
                      if (activeTool === 'split') {
                        e.stopPropagation();
                        deleteVoid(v.id);
                        showToast('Removed floor slab void.', 'info');
                        return;
                      }
                      if (activeTool !== 'select') return;
                      e.stopPropagation();
                      setSelection({ kind: 'void', id: v.id });
                    }}
                    style={{
                      cursor:
                        activeTool === 'select' || activeTool === 'split'
                          ? 'pointer'
                          : undefined,
                    }}
                  >
                    <polygon
                      points={pts}
                      fill="url(#plinth-void-hatch)"
                      stroke={isSelected ? '#1e4fa3' : '#43536b'}
                      strokeWidth={(isSelected ? 2 : 1.4) * inv}
                      strokeDasharray={`${5 * inv} ${3.5 * inv}`}
                    />
                    {vb.width * cam.pxPerM >= 44 && (
                      <g
                        transform={`translate(${cent[0]}, ${cent[1]})`}
                        style={{ pointerEvents: 'none' }}
                      >
                        <text
                          x={0}
                          y={3 * inv}
                          textAnchor="middle"
                          fontFamily="var(--font-mono)"
                          fontSize={9 * inv}
                          fontWeight="600"
                          fill="#1e4fa3"
                        >
                          OPEN BELOW
                        </text>
                        {v.name && v.name.toLowerCase() !== 'open below' && (
                          <text
                            x={0}
                            y={14 * inv}
                            textAnchor="middle"
                            fontFamily="var(--font-mono)"
                            fontSize={7.8 * inv}
                            fill="#43536b"
                          >
                            {v.name}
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

            {/* 5b. Stairs Layer */}
            <g id="stairs-layer">
              {(plan.stairs ?? []).map((stair) => {
                const isSelected =
                  selection?.kind === 'stair' && selection.id === stair.id;
                return (
                  <g
                    key={stair.id}
                    onPointerDown={(e) => handleStairPointerDown(stair, e)}
                    style={{
                      cursor:
                        activeTool === 'select'
                          ? 'move'
                          : activeTool === 'split'
                            ? 'pointer'
                            : undefined,
                    }}
                  >
                    {renderStairCad(stair, { isSelected })}
                  </g>
                );
              })}
            </g>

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
              stairs={plan.stairs ?? []}
              voids={plan.voids ?? []}
              measurements={plan.measurements ?? []}
              wallThicknessM={wallDraftMode.thicknessM}
              storyHeightM={activeLevel.storyHeightM || 2.95}
              wallChain={wallChain}
              roomBoxStart={roomBoxStart}
              voidBoxStart={voidBoxStart}
              measureStart={measureStart}
              snapResult={snapResult}
              openingPreview={openingPreview}
              splitPreview={splitPreview}
              pendingFurnitureId={pendingFurnitureId}
              furnitureGuideLine={furnitureGuideLine}
              focusHighlight={focusHighlight}
              sitePadBox={plan.site ? buildingPlanBounds : null}
              sitePadRotationDeg={placement.rotationDeg}
              onWallEndpointDown={handleWallEndpointDown}
              onFurnitureResizeDown={handleFurnitureResizeDown}
              onFurnitureRotateDown={handleFurnitureRotateDown}
              onStairRotateDown={handleStairRotateDown}
              onSitePadRotateDown={handleSitePadRotateDown}
            />
          </g>

          {/* 10. Site-Space Corner Cut/Fill Chips & Setback Violation Markers */}
          {plan.site &&
            cutFillAnalysis &&
            (activeTool === 'site-pad' ||
              cutFillAnalysis.setbackViolations.length > 0) && (
              <SiteCutFillOverlay2D
                pxPerM={cam.pxPerM}
                units={units}
                analysis={cutFillAnalysis}
                buildablePolygon={plan.site.buildablePolygon}
                showAllCorners={activeTool === 'site-pad'}
              />
            )}
        </g>
      </svg>
    </div>
  );
};
