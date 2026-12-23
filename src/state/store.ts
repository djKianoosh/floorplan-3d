import { create } from 'zustand';
import {
  PlinthPlanSchema,
  clonePlan,
  createEntityId,
  type CameraMode3D,
  type DraftingTool,
  type FurnitureCatalogId,
  type FurnitureItem,
  type LayerVisibility,
  type MeasurementLine,
  type Opening,
  type PlinthPlan,
  type Point2D,
  type RightPanelTab,
  type Room,
  type SelectionTarget,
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

function loadInitialPlans(): { plans: PlinthPlan[]; activePlan: PlinthPlan } {
  if (typeof window === 'undefined' || !window.localStorage) {
    const seeded = STARTER_PLANS.map(clonePlan);
    return { plans: seeded, activePlan: clonePlan(seeded[0]!) };
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw || raw.length > 5_000_000) {
      const seeded = STARTER_PLANS.map(clonePlan);
      return { plans: seeded, activePlan: clonePlan(seeded[0]!) };
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      const seeded = STARTER_PLANS.map(clonePlan);
      return { plans: seeded, activePlan: clonePlan(seeded[0]!) };
    }
    const validPlans: PlinthPlan[] = [];
    for (const candidate of parsed) {
      const check = PlinthPlanSchema.safeParse(candidate);
      if (check.success) validPlans.push(check.data);
    }
    if (validPlans.length === 0) {
      const seeded = STARTER_PLANS.map(clonePlan);
      return { plans: seeded, activePlan: clonePlan(seeded[0]!) };
    }
    const storedActive = window.localStorage.getItem(ACTIVE_KEY);
    const active = validPlans.find((p) => p.meta.id === storedActive) ?? validPlans[0]!;
    return { plans: validPlans, activePlan: clonePlan(active) };
  } catch {
    const seeded = STARTER_PLANS.map(clonePlan);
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

export interface Camera3DState {
  mode: CameraMode3D;
  wallMode: WallRenderMode;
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
  importPlan: (imported: PlinthPlan, mode: 'replace' | 'new') => void;
  updateMeta: (patch: Partial<PlinthPlan['meta']>) => void;

  // Entity CRUD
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
  flyToRoom: (roomId: string) => void;
  focus2d: (x: number, y: number, zoom?: number) => void;
  setCursorWorldM: (pt: Point2D | null) => void;
  setZoom2d: (zoom: number) => void;
  triggerFit2d: () => void;
  triggerScreenshot3d: () => void;
  setUI: (patch: Partial<UIState>) => void;
  showToast: (message: string, tone?: 'info' | 'success' | 'warn' | 'error') => void;
}

const initial = loadInitialPlans();

export const usePlinthStore = create<PlinthStore>((set, get) => ({
  plans: initial.plans,
  plan: initial.activePlan,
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
  },
  selection: null,
  camera3d: {
    mode: 'orbit',
    wallMode: 'cutaway',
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
    pendingFurnitureCatalogId: null,
    shortcutHelpOpen: false,
    toast: null,
  },

  commitPlan: (next, opts) => {
    const pushHistory = opts?.pushHistory ?? true;
    const prev = get().plan;
    const stamped: PlinthPlan = {
      ...next,
      meta: { ...next.meta, updatedAt: new Date().toISOString() },
    };
    const past = pushHistory
      ? [...get().past.slice(-(HISTORY_LIMIT - 1)), clonePlan(prev)]
      : get().past;
    const plans = syncPlanInList(get().plans, stamped);
    persistPlans({ plans, activeId: stamped.meta.id });
    set({ plan: stamped, plans, past, future: pushHistory ? [] : get().future });
  },

  updatePlanSilent: (updater) => {
    const current = get().plan;
    const updated = updater(current);
    set({ plan: updated });
  },

  snapshotHistory: () => {
    const current = get().plan;
    const past = [...get().past.slice(-(HISTORY_LIMIT - 1)), clonePlan(current)];
    set({ past, future: [] });
  },

  undo: () => {
    const { past, future, plan, plans } = get();
    if (past.length === 0) return;
    const previous = past[past.length - 1]!;
    const nextPast = past.slice(0, -1);
    const nextFuture = [clonePlan(plan), ...future.slice(0, HISTORY_LIMIT - 1)];
    const nextPlans = syncPlanInList(plans, previous);
    persistPlans({ plans: nextPlans, activeId: previous.meta.id });
    set({
      plan: clonePlan(previous),
      plans: nextPlans,
      past: nextPast,
      future: nextFuture,
      selection: null,
    });
  },

  redo: () => {
    const { past, future, plan, plans } = get();
    if (future.length === 0) return;
    const next = future[0]!;
    const nextFuture = future.slice(1);
    const nextPast = [...past.slice(-(HISTORY_LIMIT - 1)), clonePlan(plan)];
    const nextPlans = syncPlanInList(plans, next);
    persistPlans({ plans: nextPlans, activeId: next.meta.id });
    set({
      plan: clonePlan(next),
      plans: nextPlans,
      past: nextPast,
      future: nextFuture,
      selection: null,
    });
  },

  switchPlan: (planId) => {
    const found = get().plans.find((p) => p.meta.id === planId);
    if (!found) return;
    const cloned = clonePlan(found);
    persistPlans({ plans: get().plans, activeId: cloned.meta.id });
    set((s) => ({
      plan: cloned,
      units: cloned.meta.units,
      past: [],
      future: [],
      selection: null,
      fitNonce: s.fitNonce + 1,
    }));
  },

  createNewBlankPlan: (name) => {
    const blank = createBlankPlan(name ?? 'Untitled Plan', get().units);
    const plans = [...get().plans, clonePlan(blank)];
    persistPlans({ plans, activeId: blank.meta.id });
    set((s) => ({
      plans,
      plan: blank,
      past: [],
      future: [],
      selection: null,
      activeTool: 'room-box',
      fitNonce: s.fitNonce + 1,
    }));
    get().showToast(`Created "${blank.meta.name}" — draw a room box or wall to begin.`, 'info');
  },

  loadTemplate: (templateId) => {
    const tpl = STARTER_PLANS.find((t) => t.meta.id === templateId);
    if (!tpl) return;
    const fresh = clonePlan(tpl);
    fresh.meta.id = createEntityId('plan');
    fresh.meta.updatedAt = new Date().toISOString();
    const plans = [...get().plans, clonePlan(fresh)];
    persistPlans({ plans, activeId: fresh.meta.id });
    set((s) => ({
      plans,
      plan: fresh,
      units: fresh.meta.units,
      past: [],
      future: [],
      selection: null,
      fitNonce: s.fitNonce + 1,
    }));
    get().showToast(`Loaded template "${fresh.meta.name}".`, 'success');
  },

  duplicateActivePlan: () => {
    const copy = clonePlan(get().plan);
    copy.meta.id = createEntityId('plan');
    copy.meta.name = `${copy.meta.name} Copy`;
    copy.meta.updatedAt = new Date().toISOString();
    const plans = [...get().plans, clonePlan(copy)];
    persistPlans({ plans, activeId: copy.meta.id });
    set({ plans, plan: copy, past: [], future: [], selection: null });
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
      plan.meta.id === planId ? clonePlan(remaining[0]!) : plan;
    persistPlans({ plans: remaining, activeId: nextActive.meta.id });
    set((s) => ({
      plans: remaining,
      plan: nextActive,
      past: [],
      future: [],
      selection: null,
      fitNonce: s.fitNonce + 1,
    }));
  },

  importPlan: (imported, mode) => {
    const fresh = clonePlan(imported);
    fresh.meta.updatedAt = new Date().toISOString();
    if (mode === 'replace') {
      fresh.meta.id = get().plan.meta.id;
      get().commitPlan(fresh);
      set((s) => ({
        selection: null,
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

  addWall: (wall) => {
    const cur = get().plan;
    get().commitPlan({ ...cur, walls: [...cur.walls, wall] });
  },

  updateWall: (id, patch, commit = true) => {
    const cur = get().plan;
    const next: PlinthPlan = {
      ...cur,
      walls: cur.walls.map((w) => (w.id === id ? { ...w, ...patch } : w)),
    };
    if (commit) get().commitPlan(next);
    else set({ plan: next });
  },

  deleteWall: (id) => {
    const cur = get().plan;
    get().commitPlan({
      ...cur,
      walls: cur.walls.filter((w) => w.id !== id),
      openings: cur.openings.filter((o) => o.wallId !== id),
    });
    if (get().selection?.id === id) set({ selection: null });
  },

  addOpening: (opening) => {
    const cur = get().plan;
    get().commitPlan({ ...cur, openings: [...cur.openings, opening] });
  },

  updateOpening: (id, patch, commit = true) => {
    const cur = get().plan;
    const next: PlinthPlan = {
      ...cur,
      openings: cur.openings.map((o) => (o.id === id ? { ...o, ...patch } : o)),
    };
    if (commit) get().commitPlan(next);
    else set({ plan: next });
  },

  toggleOpeningOpen: (id) => {
    const cur = get().plan;
    const target = cur.openings.find((o) => o.id === id);
    if (!target || target.kind === 'window' || target.kind === 'archway') return;
    const nextRatio = target.openRatio > 0.2 ? 0 : 0.92;
    const next: PlinthPlan = {
      ...cur,
      openings: cur.openings.map((o) =>
        o.id === id ? { ...o, openRatio: nextRatio } : o,
      ),
    };
    const plans = syncPlanInList(get().plans, next);
    persistPlans({ plans, activeId: next.meta.id });
    set({ plan: next, plans });
  },

  deleteOpening: (id) => {
    const cur = get().plan;
    get().commitPlan({
      ...cur,
      openings: cur.openings.filter((o) => o.id !== id),
    });
    if (get().selection?.id === id) set({ selection: null });
  },

  setRooms: (rooms, commit = false) => {
    const cur = get().plan;
    const next = { ...cur, rooms };
    if (commit) get().commitPlan(next);
    else {
      const plans = syncPlanInList(get().plans, next);
      persistPlans({ plans, activeId: next.meta.id });
      set({ plan: next, plans });
    }
  },

  updateRoom: (id, patch) => {
    const cur = get().plan;
    get().commitPlan({
      ...cur,
      rooms: cur.rooms.map((r) => (r.id === id ? { ...r, ...patch } : r)),
    });
  },

  addFurniture: (item) => {
    const cur = get().plan;
    get().commitPlan({ ...cur, furniture: [...cur.furniture, item] });
    set({ selection: { kind: 'furniture', id: item.id } });
  },

  updateFurniture: (id, patch, commit = true) => {
    const cur = get().plan;
    const next: PlinthPlan = {
      ...cur,
      furniture: cur.furniture.map((f) => (f.id === id ? { ...f, ...patch } : f)),
    };
    if (commit) {
      get().commitPlan(next);
    } else {
      set({ plan: next });
    }
  },

  duplicateFurniture: (id) => {
    const cur = get().plan;
    const src = cur.furniture.find((f) => f.id === id);
    if (!src) return;
    const copy: FurnitureItem = {
      ...src,
      id: createEntityId('furn'),
      x: src.x + 0.4,
      y: src.y + 0.4,
    };
    get().commitPlan({ ...cur, furniture: [...cur.furniture, copy] });
    set({ selection: { kind: 'furniture', id: copy.id } });
  },

  deleteFurniture: (id) => {
    const cur = get().plan;
    get().commitPlan({
      ...cur,
      furniture: cur.furniture.filter((f) => f.id !== id),
    });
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

  flyToRoom: (roomId) =>
    set((s) => ({
      viewMode: s.viewMode === '2d' ? 'split' : s.viewMode,
      camera3d: {
        ...s.camera3d,
        mode: 'orbit',
        focusRoomId: roomId,
        presetView: null,
        presetNonce: s.camera3d.presetNonce + 1,
      },
    })),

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
