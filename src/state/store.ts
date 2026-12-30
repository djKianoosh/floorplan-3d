import { create } from 'zustand';
import {
  PlinthPlanSchema,
  clonePlan,
  cloneSite,
  createEntityId,
  getActiveLevel,
  getPlanLevels,
  syncActiveLevelFields,
  type BuildingPlacement,
  type CameraMode3D,
  type DraftingTool,
  type FloorLevel,
  type FloorVoid,
  type FurnitureCatalogId,
  type FurnitureItem,
  type LayerVisibility,
  type LevelSliceMode3D,
  type MeasurementLine,
  type Opening,
  type PlinthPlan,
  type Point2D,
  type RightPanelTab,
  type Room,
  type SelectionTarget,
  type SiteSetbacks,
  type SiteTopography,
  type StairRun,
  type UnitSystem,
  type ViewMode,
  type WallRenderMode,
  type WallSegment,
} from '../schema/plan';
import { STARTER_PLANS, createBlankPlan } from '../templates/presets';

const STORAGE_KEY = 'plinth.studio.plans.v1';
const ACTIVE_KEY = 'plinth.studio.active.v1';
const HISTORY_LIMIT = 100;

interface StoredPayload {
  plans: PlinthPlan[];
  activeId?: string;
}

function hydratePlan(raw: PlinthPlan): PlinthPlan {
  const synced = syncActiveLevelFields(clonePlan(raw), raw.activeLevelId);
  return synced;
}

function loadInitialPlans(): { plans: PlinthPlan[]; activePlan: PlinthPlan } {
  if (typeof window === 'undefined' || !window.localStorage) {
    const seeded = STARTER_PLANS.map(hydratePlan);
    return { plans: seeded, activePlan: clonePlan(seeded[0]!) };
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw || raw.length > 8_000_000) {
      const seeded = STARTER_PLANS.map(hydratePlan);
      return { plans: seeded, activePlan: clonePlan(seeded[0]!) };
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      const seeded = STARTER_PLANS.map(hydratePlan);
      return { plans: seeded, activePlan: clonePlan(seeded[0]!) };
    }
    const validPlans: PlinthPlan[] = [];
    for (const candidate of parsed) {
      const check = PlinthPlanSchema.safeParse(candidate);
      if (check.success) validPlans.push(hydratePlan(check.data));
    }
    if (validPlans.length === 0) {
      const seeded = STARTER_PLANS.map(hydratePlan);
      return { plans: seeded, activePlan: clonePlan(seeded[0]!) };
    }
    const storedActive = window.localStorage.getItem(ACTIVE_KEY);
    const active = validPlans.find((p) => p.meta.id === storedActive) ?? validPlans[0]!;
    return { plans: validPlans, activePlan: clonePlan(active) };
  } catch {
    const seeded = STARTER_PLANS.map(hydratePlan);
    return { plans: seeded, activePlan: clonePlan(seeded[0]!) };
  }
}

function persistPlans(payload: StoredPayload): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload.plans));
    if (payload.activeId) {
      window.localStorage.setItem(ACTIVE_KEY, payload.activeId);
    }
  } catch {
    // Ignore storage quota or private-mode failures gracefully
  }
}

function syncPlanInList(plans: PlinthPlan[], next: PlinthPlan): PlinthPlan[] {
  const idx = plans.findIndex((p) => p.meta.id === next.meta.id);
  if (idx === -1) return [...plans, clonePlan(next)];
  const copy = [...plans];
  copy[idx] = clonePlan(next);
  return copy;
}

function mutateActiveLevel(
  plan: PlinthPlan,
  activeLevelId: string,
  updater: (level: FloorLevel) => FloorLevel,
): PlinthPlan {
  const levels = getPlanLevels(plan);
  const current = getActiveLevel(plan, activeLevelId);
  const updatedLevel = updater(current);
  const nextLevels = levels.map((lvl) => (lvl.id === current.id ? updatedLevel : lvl));
  return {
    ...plan,
    schemaVersion: nextLevels.length > 1 || plan.site ? 2 : plan.schemaVersion,
    levels: nextLevels,
    activeLevelId: updatedLevel.id,
    walls: updatedLevel.walls,
    openings: updatedLevel.openings,
    rooms: updatedLevel.rooms,
    furniture: updatedLevel.furniture,
    stairs: updatedLevel.stairs ?? [],
    voids: updatedLevel.voids ?? [],
  };
}

export interface Camera3DState {
  mode: CameraMode3D;
  wallMode: WallRenderMode;
  levelSlice: LevelSliceMode3D;
  showTerrain: boolean;
  timeOfDay: number; // 6..21 hours
  nightLights: boolean;
  focusRoomId: string | null;
  presetView: 'iso' | 'top' | 'reset' | null;
  presetNonce: number;
}

export interface WallDraftSettings {
  structural: boolean;
  exterior: boolean;
  thicknessM: number;
}

export interface UIState {
  leftDrawerOpen: boolean;
  rightPanelOpen: boolean;
  rightPanelTab: RightPanelTab;
  importSheetOpen: boolean;
  importSheetTab: 'import' | 'prompt';
  topoDialogOpen: boolean;
  pendingFurnitureCatalogId: FurnitureCatalogId | null;
  shortcutHelpOpen: boolean;
  toast: { message: string; tone: 'info' | 'success' | 'warn' | 'error'; nonce: number } | null;
}

export interface FocusTarget2D {
  x: number;
  y: number;
  zoom?: number;
  nonce: number;
}

export interface PlinthStore {
  plans: PlinthPlan[];
  plan: PlinthPlan;
  activeLevelId: string;
  past: PlinthPlan[];
  future: PlinthPlan[];
  viewMode: ViewMode;
  activeTool: DraftingTool;
  wallDraftMode: WallDraftSettings;
  units: UnitSystem;
  layers: LayerVisibility;
  selection: SelectionTarget | null;
  camera3d: Camera3DState;
  focusTarget2d: FocusTarget2D | null;
  cursorWorldM: Point2D | null;
  zoom2d: number;
  fitNonce: number;
  screenshotNonce: number;
  ui: UIState;

  // History & core plan commit
  commitPlan: (next: PlinthPlan, opts?: { pushHistory?: boolean }) => void;
  updatePlanSilent: (updater: (draft: PlinthPlan) => PlinthPlan) => void;
  snapshotHistory: () => void;
  undo: () => void;
  redo: () => void;

  // Multi-plan management
  switchPlan: (planId: string) => void;
  createNewBlankPlan: (name?: string) => void;
  loadTemplate: (templateId: string) => void;
  duplicateActivePlan: () => void;
  deletePlan: (planId: string) => void;
  importPlan: (imported: PlinthPlan, mode: 'replace' | 'new', opts?: { preserveSite?: boolean }) => void;
  updateMeta: (patch: Partial<PlinthPlan['meta']>) => void;

  // Multi-level management
  setActiveLevel: (levelId: string) => void;
  addLevel: (direction: 'above' | 'below', opts?: { copyShell?: boolean; name?: string }) => void;
  updateLevelMeta: (
    levelId: string,
    patch: Partial<Pick<FloorLevel, 'name' | 'elevationM' | 'storyHeightM' | 'slabThicknessM'>>,
  ) => void;
  deleteLevel: (levelId: string) => void;

  // Site & Topography management
  setSite: (site: SiteTopography | undefined) => void;
  updateSiteSetbacks: (patch: Partial<SiteSetbacks>, recomputedBuildable: Point2D[]) => void;
  updateSitePlacement: (patch: Partial<BuildingPlacement>, commit?: boolean) => void;
  updateSiteMeta: (patch: Partial<Pick<SiteTopography, 'name' | 'northAngleDeg'>>) => void;

  // Entity CRUD (operates on active level and mirrors top-level)
  addWall: (wall: WallSegment) => void;
  updateWall: (id: string, patch: Partial<WallSegment>, commit?: boolean) => void;
  deleteWall: (id: string) => void;
  addOpening: (opening: Opening) => void;
  updateOpening: (id: string, patch: Partial<Opening>, commit?: boolean) => void;
  toggleOpeningOpen: (id: string) => void;
  deleteOpening: (id: string) => void;
  setRooms: (rooms: Room[], commit?: boolean) => void;
  updateRoom: (id: string, patch: Partial<Room>) => void;
  addFurniture: (item: FurnitureItem) => void;
  updateFurniture: (id: string, patch: Partial<FurnitureItem>, commit?: boolean) => void;
  duplicateFurniture: (id: string) => void;
  deleteFurniture: (id: string) => void;
  addStair: (stair: StairRun) => void;
  updateStair: (id: string, patch: Partial<StairRun>, commit?: boolean) => void;
  deleteStair: (id: string) => void;
  addVoid: (floorVoid: FloorVoid) => void;
  updateVoid: (id: string, patch: Partial<FloorVoid>) => void;
  deleteVoid: (id: string) => void;
  addMeasurement: (line: MeasurementLine) => void;
  deleteMeasurement: (id: string) => void;
  clearMeasurements: () => void;
  deleteSelected: () => void;

  // Viewport, tools & UI
  setViewMode: (mode: ViewMode) => void;
  setActiveTool: (tool: DraftingTool) => void;
  setWallDraftMode: (patch: Partial<WallDraftSettings>) => void;
  setUnits: (units: UnitSystem) => void;
  toggleLayer: (key: keyof LayerVisibility) => void;
  setSelection: (target: SelectionTarget | null) => void;
  setCamera3d: (patch: Partial<Camera3DState>) => void;
  triggerPreset3d: (preset: 'iso' | 'top' | 'reset') => void;
  flyToRoom: (roomId: string, levelId?: string) => void;
  focus2d: (x: number, y: number, zoom?: number) => void;
  setCursorWorldM: (pt: Point2D | null) => void;
  setZoom2d: (zoom: number) => void;
  triggerFit2d: () => void;
  triggerScreenshot3d: () => void;
  setUI: (patch: Partial<UIState>) => void;
  showToast: (message: string, tone?: 'info' | 'success' | 'warn' | 'error') => void;
}

const initial = loadInitialPlans();
const initialActiveLevel = getActiveLevel(initial.activePlan);

export const usePlinthStore = create<PlinthStore>((set, get) => ({
  plans: initial.plans,
  plan: initial.activePlan,
  activeLevelId: initialActiveLevel.id,
  past: [],
  future: [],
  viewMode: '2d',
  activeTool: 'select',
  wallDraftMode: {
    structural: false,
    exterior: false,
    thicknessM: 0.12,
  },
  units: initial.activePlan.meta.units ?? 'imperial',
  layers: {
    grid: true,
    dimensions: true,
    roomLabels: true,
    furniture: true,
    structuralHighlight: true,
    clearances: false,
    zones: true,
    site: true,
    contours: true,
    onionSkin: true,
  },
  selection: null,
  camera3d: {
    mode: 'orbit',
    wallMode: 'cutaway',
    levelSlice: 'all',
    showTerrain: true,
    timeOfDay: 14.5,
    nightLights: false,
    focusRoomId: null,
    presetView: null,
    presetNonce: 0,
  },
  focusTarget2d: null,
  cursorWorldM: null,
  zoom2d: 1,
  fitNonce: 1,
  screenshotNonce: 0,
  ui: {
    leftDrawerOpen: true,
    rightPanelOpen: true,
    rightPanelTab: 'properties',
    importSheetOpen: false,
    importSheetTab: 'import',
    topoDialogOpen: false,
    pendingFurnitureCatalogId: null,
    shortcutHelpOpen: false,
    toast: null,
  },

  commitPlan: (next, opts) => {
    const pushHistory = opts?.pushHistory ?? true;
    const prev = get().plan;
    const activeId = next.activeLevelId ?? get().activeLevelId;
    const synced = syncActiveLevelFields(
      {
        ...next,
        meta: { ...next.meta, updatedAt: new Date().toISOString() },
      },
      activeId,
    );
    const past = pushHistory
      ? [...get().past.slice(-(HISTORY_LIMIT - 1)), clonePlan(prev)]
      : get().past;
    const plans = syncPlanInList(get().plans, synced);
    persistPlans({ plans, activeId: synced.meta.id });
    set({
      plan: synced,
      activeLevelId: synced.activeLevelId ?? activeId,
      plans,
      past,
      future: pushHistory ? [] : get().future,
    });
  },

  updatePlanSilent: (updater) => {
    const current = get().plan;
    const updated = updater(current);
    set({
      plan: updated,
      activeLevelId: updated.activeLevelId ?? get().activeLevelId,
    });
  },

  snapshotHistory: () => {
    const current = get().plan;
    const past = [...get().past.slice(-(HISTORY_LIMIT - 1)), clonePlan(current)];
    set({ past, future: [] });
  },

  undo: () => {
    const { past, future, plan, plans } = get();
    if (past.length === 0) return;
    const previous = hydratePlan(past[past.length - 1]!);
    const nextPast = past.slice(0, -1);
    const nextFuture = [clonePlan(plan), ...future.slice(0, HISTORY_LIMIT - 1)];
    const nextPlans = syncPlanInList(plans, previous);
    persistPlans({ plans: nextPlans, activeId: previous.meta.id });
    set({
      plan: previous,
      activeLevelId: getActiveLevel(previous).id,
      plans: nextPlans,
      past: nextPast,
      future: nextFuture,
      selection: null,
    });
  },

  redo: () => {
    const { past, future, plan, plans } = get();
    if (future.length === 0) return;
    const next = hydratePlan(future[0]!);
    const nextFuture = future.slice(1);
    const nextPast = [...past.slice(-(HISTORY_LIMIT - 1)), clonePlan(plan)];
    const nextPlans = syncPlanInList(plans, next);
    persistPlans({ plans: nextPlans, activeId: next.meta.id });
    set({
      plan: next,
      activeLevelId: getActiveLevel(next).id,
      plans: nextPlans,
      past: nextPast,
      future: nextFuture,
      selection: null,
    });
  },

  switchPlan: (planId) => {
    const found = get().plans.find((p) => p.meta.id === planId);
    if (!found) return;
    const cloned = hydratePlan(found);
    persistPlans({ plans: get().plans, activeId: cloned.meta.id });
    set((s) => ({
      plan: cloned,
      activeLevelId: getActiveLevel(cloned).id,
      units: cloned.meta.units,
      past: [],
      future: [],
      selection: null,
      fitNonce: s.fitNonce + 1,
    }));
  },

  createNewBlankPlan: (name) => {
    const blank = hydratePlan(createBlankPlan(name ?? 'Untitled Plan', get().units));
    const plans = [...get().plans, clonePlan(blank)];
    persistPlans({ plans, activeId: blank.meta.id });
    set((s) => ({
      plans,
      plan: blank,
      activeLevelId: getActiveLevel(blank).id,
      past: [],
      future: [],
      selection: null,
      activeTool: 'room-box',
      fitNonce: s.fitNonce + 1,
    }));
    get().showToast(`Created "${blank.meta.name}" — draw a room box or add site topography.`, 'info');
  },

  loadTemplate: (templateId) => {
    const tpl = STARTER_PLANS.find((t) => t.meta.id === templateId);
    if (!tpl) return;
    const fresh = hydratePlan(tpl);
    fresh.meta.id = createEntityId('plan');
    fresh.meta.updatedAt = new Date().toISOString();
    const plans = [...get().plans, clonePlan(fresh)];
    persistPlans({ plans, activeId: fresh.meta.id });
    set((s) => ({
      plans,
      plan: fresh,
      activeLevelId: getActiveLevel(fresh).id,
      units: fresh.meta.units,
      past: [],
      future: [],
      selection: null,
      fitNonce: s.fitNonce + 1,
    }));
    get().showToast(`Loaded template "${fresh.meta.name}".`, 'success');
  },

  duplicateActivePlan: () => {
    const copy = hydratePlan(get().plan);
    copy.meta.id = createEntityId('plan');
    copy.meta.name = `${copy.meta.name} Copy`;
    copy.meta.updatedAt = new Date().toISOString();
    const plans = [...get().plans, clonePlan(copy)];
    persistPlans({ plans, activeId: copy.meta.id });
    set({ plans, plan: copy, activeLevelId: getActiveLevel(copy).id, past: [], future: [], selection: null });
    get().showToast(`Duplicated as "${copy.meta.name}".`, 'info');
  },

  deletePlan: (planId) => {
    const { plans, plan } = get();
    if (plans.length <= 1) {
      get().showToast('Keep at least one plan in the workspace.', 'warn');
      return;
    }
    const remaining = plans.filter((p) => p.meta.id !== planId);
    const nextActive =
      plan.meta.id === planId ? hydratePlan(remaining[0]!) : plan;
    persistPlans({ plans: remaining, activeId: nextActive.meta.id });
    set((s) => ({
      plans: remaining,
      plan: nextActive,
      activeLevelId: getActiveLevel(nextActive).id,
      past: [],
      future: [],
      selection: null,
      fitNonce: s.fitNonce + 1,
    }));
  },

  importPlan: (imported, mode, opts) => {
    const cur = get().plan;
    const rawFresh = clonePlan(imported);
    if (opts?.preserveSite && cur.site && !rawFresh.site) {
      rawFresh.site = cloneSite(cur.site);
    }
    const fresh = hydratePlan(rawFresh);
    fresh.meta.updatedAt = new Date().toISOString();
    if (mode === 'replace') {
      fresh.meta.id = cur.meta.id;
      get().commitPlan(fresh);
      set((s) => ({
        selection: null,
        activeLevelId: getActiveLevel(fresh).id,
        units: fresh.meta.units,
        fitNonce: s.fitNonce + 1,
      }));
      get().showToast(`Replaced workspace with "${fresh.meta.name}".`, 'success');
    } else {
      fresh.meta.id = createEntityId('plan');
      const plans = [...get().plans, clonePlan(fresh)];
      persistPlans({ plans, activeId: fresh.meta.id });
      set((s) => ({
        plans,
        plan: fresh,
        activeLevelId: getActiveLevel(fresh).id,
        units: fresh.meta.units,
        past: [],
        future: [],
        selection: null,
        fitNonce: s.fitNonce + 1,
      }));
      get().showToast(`Imported "${fresh.meta.name}" as a new plan.`, 'success');
    }
  },

  updateMeta: (patch) => {
    const cur = get().plan;
    get().commitPlan({
      ...cur,
      meta: { ...cur.meta, ...patch },
    });
  },

  /* ------------------------------------------------------------------------ */
  /* Multi-Level Actions                                                      */
  /* ------------------------------------------------------------------------ */

  setActiveLevel: (levelId) => {
    const cur = get().plan;
    const levels = getPlanLevels(cur);
    if (!levels.some((l) => l.id === levelId)) return;
    const synced = syncActiveLevelFields(cur, levelId);
    const plans = syncPlanInList(get().plans, synced);
    persistPlans({ plans, activeId: synced.meta.id });
    set({
      plan: synced,
      plans,
      activeLevelId: levelId,
      selection: null,
    });
  },

  addLevel: (direction, opts) => {
    const cur = get().plan;
    const levels = getPlanLevels(cur);
    if (levels.length >= 8) {
      get().showToast('Maximum of 8 levels supported per plan.', 'warn');
      return;
    }
    const baseLevel =
      direction === 'above'
        ? levels[levels.length - 1]!
        : levels[0]!;
    const newIndex = direction === 'above' ? baseLevel.index + 1 : baseLevel.index - 1;
    const defaultStoryH = baseLevel.storyHeightM || 2.95;
    const newElevation =
      direction === 'above'
        ? Math.round((baseLevel.elevationM + defaultStoryH) * 1000) / 1000
        : Math.round((baseLevel.elevationM - defaultStoryH) * 1000) / 1000;
    const defaultName =
      opts?.name ??
      (newIndex < 0 ? `Lower Level ${Math.abs(newIndex)}` : `Level ${newIndex + 1}`);

    const copiedWalls: WallSegment[] = opts?.copyShell
      ? baseLevel.walls
          .filter((w) => w.exterior)
          .map((w) => ({
            ...w,
            id: createEntityId('w'),
            start: [w.start[0], w.start[1]],
            end: [w.end[0], w.end[1]],
            baseElevationM: undefined,
          }))
      : [];

    const newLevel: FloorLevel = {
      id: createEntityId('lvl'),
      name: defaultName,
      index: newIndex,
      elevationM: newElevation,
      storyHeightM: defaultStoryH,
      slabThicknessM: 0.24,
      walls: copiedWalls,
      openings: [],
      rooms: [],
      furniture: [],
      stairs: [],
      voids: [],
    };

    const nextLevels = [...levels, newLevel].sort(
      (a, b) => a.elevationM - b.elevationM || a.index - b.index,
    );
    const next = syncActiveLevelFields(
      {
        ...cur,
        schemaVersion: 2,
        levels: nextLevels,
        activeLevelId: newLevel.id,
      },
      newLevel.id,
    );
    get().commitPlan(next);
    set({ activeLevelId: newLevel.id, selection: null });
    get().showToast(
      `Added "${newLevel.name}"${opts?.copyShell ? ' with exterior shell copied.' : '.'}`,
      'success',
    );
  },

  updateLevelMeta: (levelId, patch) => {
    const cur = get().plan;
    const levels = getPlanLevels(cur);
    const nextLevels = levels
      .map((l) => (l.id === levelId ? { ...l, ...patch } : l))
      .sort((a, b) => a.elevationM - b.elevationM || a.index - b.index);
    const next = syncActiveLevelFields(
      { ...cur, schemaVersion: 2, levels: nextLevels },
      get().activeLevelId,
    );
    get().commitPlan(next);
  },

  deleteLevel: (levelId) => {
    const cur = get().plan;
    const levels = getPlanLevels(cur);
    if (levels.length <= 1) {
      get().showToast('Keep at least one floor level in the plan.', 'warn');
      return;
    }
    const remaining = levels.filter((l) => l.id !== levelId);
    const nextActiveId =
      get().activeLevelId === levelId ? remaining[0]!.id : get().activeLevelId;
    const next = syncActiveLevelFields(
      { ...cur, levels: remaining, activeLevelId: nextActiveId },
      nextActiveId,
    );
    get().commitPlan(next);
    set({ activeLevelId: nextActiveId, selection: null });
    get().showToast('Removed floor level.', 'info');
  },

  /* ------------------------------------------------------------------------ */
  /* Site & Topography Actions                                                */
  /* ------------------------------------------------------------------------ */

  setSite: (site) => {
    const cur = get().plan;
    const next: PlinthPlan = {
      ...cur,
      schemaVersion: site ? 2 : cur.schemaVersion,
      site: site ? cloneSite(site) : undefined,
    };
    get().commitPlan(next);
    set((s) => ({
      fitNonce: s.fitNonce + 1,
      selection: s.selection?.kind === 'site-pad' ? null : s.selection,
    }));
  },

  updateSiteSetbacks: (patch, recomputedBuildable) => {
    const cur = get().plan;
    if (!cur.site) return;
    get().commitPlan({
      ...cur,
      site: {
        ...cur.site,
        setbacks: { ...cur.site.setbacks, ...patch },
        buildablePolygon: recomputedBuildable.map((p) => [p[0], p[1]]),
      },
    });
  },

  updateSitePlacement: (patch, commit = true) => {
    const cur = get().plan;
    if (!cur.site) return;
    const next: PlinthPlan = {
      ...cur,
      site: {
        ...cur.site,
        placement: { ...cur.site.placement, ...patch },
      },
    };
    if (commit) get().commitPlan(next);
    else set({ plan: next });
  },

  updateSiteMeta: (patch) => {
    const cur = get().plan;
    if (!cur.site) return;
    get().commitPlan({
      ...cur,
      site: {
        ...cur.site,
        ...patch,
      },
    });
  },

  /* ------------------------------------------------------------------------ */
  /* Entity CRUD (active level mirrored to top-level plan arrays)             */
  /* ------------------------------------------------------------------------ */

  addWall: (wall) => {
    const next = mutateActiveLevel(get().plan, get().activeLevelId, (lvl) => ({
      ...lvl,
      walls: [...lvl.walls, wall],
    }));
    get().commitPlan(next);
  },

  updateWall: (id, patch, commit = true) => {
    const next = mutateActiveLevel(get().plan, get().activeLevelId, (lvl) => ({
      ...lvl,
      walls: lvl.walls.map((w) => (w.id === id ? { ...w, ...patch } : w)),
    }));
    if (commit) get().commitPlan(next);
    else set({ plan: next });
  },

  deleteWall: (id) => {
    const next = mutateActiveLevel(get().plan, get().activeLevelId, (lvl) => ({
      ...lvl,
      walls: lvl.walls.filter((w) => w.id !== id),
      openings: lvl.openings.filter((o) => o.wallId !== id),
    }));
    get().commitPlan(next);
    if (get().selection?.id === id) set({ selection: null });
  },

  addOpening: (opening) => {
    const next = mutateActiveLevel(get().plan, get().activeLevelId, (lvl) => ({
      ...lvl,
      openings: [...lvl.openings, opening],
    }));
    get().commitPlan(next);
  },

  updateOpening: (id, patch, commit = true) => {
    const next = mutateActiveLevel(get().plan, get().activeLevelId, (lvl) => ({
      ...lvl,
      openings: lvl.openings.map((o) => (o.id === id ? { ...o, ...patch } : o)),
    }));
    if (commit) get().commitPlan(next);
    else set({ plan: next });
  },

  toggleOpeningOpen: (id) => {
    const cur = get().plan;
    const levels = getPlanLevels(cur);
    let toggled = false;
    const nextLevels = levels.map((lvl) => {
      const target = lvl.openings.find((o) => o.id === id);
      if (!target || target.kind === 'window' || target.kind === 'archway') return lvl;
      toggled = true;
      const nextRatio = target.openRatio > 0.2 ? 0 : 0.92;
      return {
        ...lvl,
        openings: lvl.openings.map((o) =>
          o.id === id ? { ...o, openRatio: nextRatio } : o,
        ),
      };
    });
    if (!toggled) return;
    const next = syncActiveLevelFields({ ...cur, levels: nextLevels }, get().activeLevelId);
    const plans = syncPlanInList(get().plans, next);
    persistPlans({ plans, activeId: next.meta.id });
    set({ plan: next, plans });
  },

  deleteOpening: (id) => {
    const next = mutateActiveLevel(get().plan, get().activeLevelId, (lvl) => ({
      ...lvl,
      openings: lvl.openings.filter((o) => o.id !== id),
    }));
    get().commitPlan(next);
    if (get().selection?.id === id) set({ selection: null });
  },

  setRooms: (rooms, commit = false) => {
    const next = mutateActiveLevel(get().plan, get().activeLevelId, (lvl) => ({
      ...lvl,
      rooms,
    }));
    if (commit) get().commitPlan(next);
    else {
      const plans = syncPlanInList(get().plans, next);
      persistPlans({ plans, activeId: next.meta.id });
      set({ plan: next, plans });
    }
  },

  updateRoom: (id, patch) => {
    const next = mutateActiveLevel(get().plan, get().activeLevelId, (lvl) => ({
      ...lvl,
      rooms: lvl.rooms.map((r) => (r.id === id ? { ...r, ...patch } : r)),
    }));
    get().commitPlan(next);
  },

  addFurniture: (item) => {
    const next = mutateActiveLevel(get().plan, get().activeLevelId, (lvl) => ({
      ...lvl,
      furniture: [...lvl.furniture, item],
    }));
    get().commitPlan(next);
    set({ selection: { kind: 'furniture', id: item.id } });
  },

  updateFurniture: (id, patch, commit = true) => {
    const cur = get().plan;
    const levels = getPlanLevels(cur);
    const targetLevel = levels.find((l) => l.furniture.some((f) => f.id === id));
    let next: PlinthPlan;
    if (targetLevel && targetLevel.id !== get().activeLevelId) {
      const nextLevels = levels.map((lvl) =>
        lvl.id === targetLevel.id
          ? { ...lvl, furniture: lvl.furniture.map((f) => (f.id === id ? { ...f, ...patch } : f)) }
          : lvl,
      );
      next = syncActiveLevelFields({ ...cur, levels: nextLevels }, get().activeLevelId);
    } else {
      next = mutateActiveLevel(cur, get().activeLevelId, (lvl) => ({
        ...lvl,
        furniture: lvl.furniture.map((f) => (f.id === id ? { ...f, ...patch } : f)),
      }));
    }
    if (commit) get().commitPlan(next);
    else set({ plan: next });
  },

  duplicateFurniture: (id) => {
    const lvl = getActiveLevel(get().plan, get().activeLevelId);
    const src = lvl.furniture.find((f) => f.id === id);
    if (!src) return;
    const copy: FurnitureItem = {
      ...src,
      id: createEntityId('furn'),
      x: src.x + 0.4,
      y: src.y + 0.4,
    };
    const next = mutateActiveLevel(get().plan, get().activeLevelId, (l) => ({
      ...l,
      furniture: [...l.furniture, copy],
    }));
    get().commitPlan(next);
    set({ selection: { kind: 'furniture', id: copy.id } });
  },

  deleteFurniture: (id) => {
    const next = mutateActiveLevel(get().plan, get().activeLevelId, (lvl) => ({
      ...lvl,
      furniture: lvl.furniture.filter((f) => f.id !== id),
    }));
    get().commitPlan(next);
    if (get().selection?.id === id) set({ selection: null });
  },

  addStair: (stair) => {
    const next = mutateActiveLevel(get().plan, get().activeLevelId, (lvl) => ({
      ...lvl,
      stairs: [...(lvl.stairs ?? []), stair],
    }));
    get().commitPlan(next);
    set({ selection: { kind: 'stair', id: stair.id } });
  },

  updateStair: (id, patch, commit = true) => {
    const next = mutateActiveLevel(get().plan, get().activeLevelId, (lvl) => ({
      ...lvl,
      stairs: (lvl.stairs ?? []).map((s) => (s.id === id ? { ...s, ...patch } : s)),
    }));
    if (commit) get().commitPlan(next);
    else set({ plan: next });
  },

  deleteStair: (id) => {
    const next = mutateActiveLevel(get().plan, get().activeLevelId, (lvl) => ({
      ...lvl,
      stairs: (lvl.stairs ?? []).filter((s) => s.id !== id),
    }));
    get().commitPlan(next);
    if (get().selection?.id === id) set({ selection: null });
  },

  addVoid: (floorVoid) => {
    const next = mutateActiveLevel(get().plan, get().activeLevelId, (lvl) => ({
      ...lvl,
      voids: [...(lvl.voids ?? []), floorVoid],
    }));
    get().commitPlan(next);
    set({ selection: { kind: 'void', id: floorVoid.id } });
  },

  updateVoid: (id, patch) => {
    const next = mutateActiveLevel(get().plan, get().activeLevelId, (lvl) => ({
      ...lvl,
      voids: (lvl.voids ?? []).map((v) => (v.id === id ? { ...v, ...patch } : v)),
    }));
    get().commitPlan(next);
  },

  deleteVoid: (id) => {
    const next = mutateActiveLevel(get().plan, get().activeLevelId, (lvl) => ({
      ...lvl,
      voids: (lvl.voids ?? []).filter((v) => v.id !== id),
    }));
    get().commitPlan(next);
    if (get().selection?.id === id) set({ selection: null });
  },

  addMeasurement: (line) => {
    const cur = get().plan;
    get().commitPlan({
      ...cur,
      measurements: [...(cur.measurements ?? []), line],
    });
  },

  deleteMeasurement: (id) => {
    const cur = get().plan;
    get().commitPlan({
      ...cur,
      measurements: (cur.measurements ?? []).filter((m) => m.id !== id),
    });
    if (get().selection?.id === id) set({ selection: null });
  },

  clearMeasurements: () => {
    const cur = get().plan;
    get().commitPlan({ ...cur, measurements: [] });
  },

  deleteSelected: () => {
    const sel = get().selection;
    if (!sel) return;
    if (sel.kind === 'wall') get().deleteWall(sel.id);
    else if (sel.kind === 'opening') get().deleteOpening(sel.id);
    else if (sel.kind === 'furniture') get().deleteFurniture(sel.id);
    else if (sel.kind === 'stair') get().deleteStair(sel.id);
    else if (sel.kind === 'void') get().deleteVoid(sel.id);
    else if (sel.kind === 'measurement') get().deleteMeasurement(sel.id);
  },

  setViewMode: (mode) => set({ viewMode: mode }),

  setActiveTool: (tool) =>
    set((s) => ({
      activeTool: tool,
      ui:
        tool === 'select'
          ? s.ui
          : { ...s.ui, pendingFurnitureCatalogId: null },
    })),

  setWallDraftMode: (patch) =>
    set((s) => ({ wallDraftMode: { ...s.wallDraftMode, ...patch } })),

  setUnits: (units) => {
    const cur = get().plan;
    const next = { ...cur, meta: { ...cur.meta, units } };
    const plans = syncPlanInList(get().plans, next);
    persistPlans({ plans, activeId: next.meta.id });
    set({ units, plan: next, plans });
  },

  toggleLayer: (key) =>
    set((s) => ({ layers: { ...s.layers, [key]: !s.layers[key] } })),

  setSelection: (target) =>
    set((s) => ({
      selection: target,
      ui: target
        ? { ...s.ui, rightPanelTab: 'properties', rightPanelOpen: true }
        : s.ui,
    })),

  setCamera3d: (patch) =>
    set((s) => ({ camera3d: { ...s.camera3d, ...patch } })),

  triggerPreset3d: (preset) =>
    set((s) => ({
      camera3d: {
        ...s.camera3d,
        mode: 'orbit',
        presetView: preset,
        focusRoomId: null,
        presetNonce: s.camera3d.presetNonce + 1,
      },
    })),

  flyToRoom: (roomId, levelId) => {
    const targetLevelId = levelId ?? get().activeLevelId;
    if (levelId && levelId !== get().activeLevelId) {
      get().setActiveLevel(levelId);
    }
    set((s) => ({
      activeLevelId: targetLevelId,
      viewMode: s.viewMode === '2d' ? 'split' : s.viewMode,
      camera3d: {
        ...s.camera3d,
        mode: 'orbit',
        focusRoomId: roomId,
        presetView: null,
        presetNonce: s.camera3d.presetNonce + 1,
      },
    }));
  },

  focus2d: (x, y, zoom) =>
    set((s) => ({
      viewMode: s.viewMode === '3d' ? 'split' : s.viewMode,
      focusTarget2d: { x, y, zoom, nonce: (s.focusTarget2d?.nonce ?? 0) + 1 },
    })),

  setCursorWorldM: (pt) => set({ cursorWorldM: pt }),
  setZoom2d: (zoom) => set({ zoom2d: zoom }),
  triggerFit2d: () => set((s) => ({ fitNonce: s.fitNonce + 1 })),
  triggerScreenshot3d: () =>
    set((s) => ({ screenshotNonce: s.screenshotNonce + 1 })),

  setUI: (patch) => set((s) => ({ ui: { ...s.ui, ...patch } })),

  showToast: (message, tone = 'info') =>
    set((s) => ({
      ui: {
        ...s.ui,
        toast: { message, tone, nonce: (s.ui.toast?.nonce ?? 0) + 1 },
      },
    })),
}));
