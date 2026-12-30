import { z } from 'zod';

/* -------------------------------------------------------------------------- */
/* Core Enumerations                                                          */
/* -------------------------------------------------------------------------- */

export const FLOOR_MATERIAL_IDS = [
  'oak',
  'walnut',
  'limestone',
  'terrazzo',
  'concrete',
  'parquet',
  'slate',
  'carpet',
  'decking',
] as const;

export type FloorMaterialId = (typeof FLOOR_MATERIAL_IDS)[number];

export const FloorMaterialIdSchema = z.enum(FLOOR_MATERIAL_IDS);

export const ROOM_ZONES = [
  'public',
  'private',
  'service',
  'circulation',
  'exterior',
] as const;

export type RoomZone = (typeof ROOM_ZONES)[number];

export const RoomZoneSchema = z.enum(ROOM_ZONES);

export const OPENING_KINDS = [
  'door',
  'window',
  'sliding-door',
  'archway',
] as const;

export type OpeningKind = (typeof OPENING_KINDS)[number];

export const OpeningKindSchema = z.enum(OPENING_KINDS);

export const OPENING_SWINGS = [
  'left-in',
  'right-in',
  'left-out',
  'right-out',
  'double',
  'none',
] as const;

export type OpeningSwing = (typeof OPENING_SWINGS)[number];

export const OpeningSwingSchema = z.enum(OPENING_SWINGS);

export const STAIR_SHAPES = ['straight', 'l-turn', 'u-turn'] as const;
export type StairShape = (typeof STAIR_SHAPES)[number];
export const StairShapeSchema = z.enum(STAIR_SHAPES);

export const SITE_PRESET_IDS = [
  'flat-lot',
  'gentle-hillside',
  'coastal-bluff',
  'terraced-ridge',
] as const;
export type SitePresetId = (typeof SITE_PRESET_IDS)[number];
export const SitePresetIdSchema = z.enum(SITE_PRESET_IDS);

export const FURNITURE_CATEGORIES = [
  'living',
  'bedroom',
  'kitchen-dining',
  'bathroom',
  'workspace',
  'utility',
] as const;

export type FurnitureCategory = (typeof FURNITURE_CATEGORIES)[number];

export const FURNITURE_CATALOG_IDS = [
  // living (8)
  'sofa-3seat',
  'sofa-sectional',
  'armchair',
  'coffee-table',
  'side-table',
  'media-console',
  'bookshelf',
  'rug-rect',
  // bedroom (7)
  'bed-king',
  'bed-queen',
  'bed-twin',
  'nightstand',
  'dresser',
  'wardrobe',
  'vanity-table',
  // kitchen-dining (8)
  'counter-base',
  'counter-corner',
  'kitchen-island',
  'sink-unit',
  'range-stove',
  'fridge',
  'dining-table-6',
  'dining-table-4',
  // bathroom (6)
  'toilet',
  'bath-vanity',
  'shower-stall',
  'bathtub',
  'linen-cabinet',
  'washer-dryer',
  // workspace (7)
  'desk-rect',
  'desk-l',
  'office-chair',
  'filing-cabinet',
  'floor-lamp',
  'planter-large',
  'planter-small',
  // utility (6)
  'water-heater',
  'battery-wall',
  'inverter-rack',
  'cistern-tank',
  'entry-bench',
  'dining-chair',
] as const;

export type FurnitureCatalogId = (typeof FURNITURE_CATALOG_IDS)[number];

export const FurnitureCatalogIdSchema = z.enum(FURNITURE_CATALOG_IDS);

export const UNIT_SYSTEMS = ['imperial', 'metric'] as const;
export type UnitSystem = (typeof UNIT_SYSTEMS)[number];

/* -------------------------------------------------------------------------- */
/* Primitive & Hex Helpers                                                    */
/* -------------------------------------------------------------------------- */

const HexColorSchema = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, 'Expected 6-digit hex color')
  .transform((v) => v.toLowerCase());

const FiniteCoord = z.number().finite().min(-200).max(200);
const SiteCoord = z.number().finite().min(-2500).max(2500);
const PositiveDim = z.number().finite().positive().max(100);

export const Point2DSchema = z.tuple([FiniteCoord, FiniteCoord]);
export const SitePoint2DSchema = z.tuple([SiteCoord, SiteCoord]);
export type Point2D = [number, number];

/* -------------------------------------------------------------------------- */
/* Core Blueprint Entities (all distances in meters)                          */
/* -------------------------------------------------------------------------- */

export const WallSegmentSchema = z.object({
  id: z.string().min(1).max(64),
  start: Point2DSchema,
  end: Point2DSchema,
  thicknessM: z.number().finite().min(0.05).max(0.8),
  heightM: z.number().finite().min(0.4).max(8).optional(),
  baseElevationM: z.number().finite().min(-10).max(20).optional(),
  structural: z.boolean().default(false),
  exterior: z.boolean().default(false),
  finishColor: HexColorSchema.optional(),
});
export type WallSegment = z.infer<typeof WallSegmentSchema>;

export const OpeningSchema = z.object({
  id: z.string().min(1).max(64),
  wallId: z.string().min(1).max(64),
  kind: OpeningKindSchema,
  offsetM: z.number().finite().min(0).max(200),
  widthM: z.number().finite().min(0.3).max(8),
  heightM: z.number().finite().min(0.3).max(4.5),
  sillHeightM: z.number().finite().min(0).max(3.5),
  swing: OpeningSwingSchema.default('right-in'),
  openRatio: z.number().finite().min(0).max(1).default(0),
});
export type Opening = z.infer<typeof OpeningSchema>;

export const RoomSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(80),
  zone: RoomZoneSchema.default('public'),
  polygon: z.array(Point2DSchema).min(3).max(64),
  floorMaterial: FloorMaterialIdSchema.default('oak'),
  fflOffsetM: z.number().finite().min(-1.5).max(3).default(0),
});
export type Room = z.infer<typeof RoomSchema>;

export const FurnitureItemSchema = z.object({
  id: z.string().min(1).max(64),
  catalogId: FurnitureCatalogIdSchema,
  label: z.string().max(80).optional(),
  x: FiniteCoord,
  y: FiniteCoord,
  rotationDeg: z.number().finite().min(-360).max(360).default(0),
  widthM: PositiveDim,
  depthM: PositiveDim,
  heightM: PositiveDim,
  color: HexColorSchema.optional(),
});
export type FurnitureItem = z.infer<typeof FurnitureItemSchema>;

export const MeasurementLineSchema = z.object({
  id: z.string().min(1).max(64),
  start: Point2DSchema,
  end: Point2DSchema,
});
export type MeasurementLine = z.infer<typeof MeasurementLineSchema>;

export const StairRunSchema = z.object({
  id: z.string().min(1).max(64),
  x: FiniteCoord,
  y: FiniteCoord,
  widthM: z.number().finite().min(0.7).max(4).default(1.0),
  runLengthM: z.number().finite().min(1.0).max(12).default(3.4),
  riseM: z.number().finite().min(0.3).max(6).default(2.95),
  rotationDeg: z.number().finite().min(-360).max(360).default(0),
  shape: StairShapeSchema.default('straight'),
  riserCount: z.number().int().min(2).max(36).default(16),
  connectsToLevelId: z.string().min(1).max(64).optional(),
});
export type StairRun = z.infer<typeof StairRunSchema>;

export const FloorVoidSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().max(80).optional(),
  polygon: z.array(Point2DSchema).min(3).max(64),
});
export type FloorVoid = z.infer<typeof FloorVoidSchema>;

export const FloorLevelSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(60),
  index: z.number().int().min(-5).max(10),
  elevationM: z.number().finite().min(-15).max(30),
  storyHeightM: z.number().finite().min(2.1).max(6).default(2.95),
  slabThicknessM: z.number().finite().min(0.1).max(0.8).default(0.24),
  walls: z.array(WallSegmentSchema).max(600),
  openings: z.array(OpeningSchema).max(400),
  rooms: z.array(RoomSchema).max(150),
  furniture: z.array(FurnitureItemSchema).max(400),
  stairs: z.array(StairRunSchema).max(40).default([]),
  voids: z.array(FloorVoidSchema).max(40).default([]),
});
export type FloorLevel = z.infer<typeof FloorLevelSchema>;

/* -------------------------------------------------------------------------- */
/* Site & Topography Schemas                                                  */
/* -------------------------------------------------------------------------- */

export const ContourLineSchema = z.object({
  id: z.string().min(1).max(64),
  elevationM: z.number().finite().min(-500).max(5000),
  isIndex: z.boolean().default(false),
  points: z.array(SitePoint2DSchema).min(2).max(2000),
});
export type ContourLine = z.infer<typeof ContourLineSchema>;

export const SiteSetbacksSchema = z.object({
  frontM: z.number().finite().min(0).max(50).default(6),
  rearM: z.number().finite().min(0).max(50).default(4.5),
  sideLeftM: z.number().finite().min(0).max(50).default(3),
  sideRightM: z.number().finite().min(0).max(50).default(3),
  cliffBufferM: z.number().finite().min(0).max(50).default(0),
});
export type SiteSetbacks = z.infer<typeof SiteSetbacksSchema>;

export const BuildingPlacementSchema = z.object({
  offsetX: SiteCoord.default(0),
  offsetY: SiteCoord.default(0),
  rotationDeg: z.number().finite().min(-180).max(180).default(0),
  padElevationM: z.number().finite().min(-200).max(500).default(0),
});
export type BuildingPlacement = z.infer<typeof BuildingPlacementSchema>;

export const TerrainGridSchema = z.object({
  cols: z.number().int().min(2).max(200),
  rows: z.number().int().min(2).max(200),
  minX: SiteCoord,
  minY: SiteCoord,
  maxX: SiteCoord,
  maxY: SiteCoord,
  heights: z.array(z.number().finite().min(-500).max(5000).nullable()).min(4).max(25000),
});
export type TerrainGrid = z.infer<typeof TerrainGridSchema>;

export const SiteStatsSchema = z.object({
  areaSqm: z.number().finite().min(0),
  minElevM: z.number().finite(),
  maxElevM: z.number().finite(),
  reliefM: z.number().finite().min(0),
  avgSlopePct: z.number().finite().min(0),
  maxSlopePct: z.number().finite().min(0),
  downhillBearingDeg: z.number().finite().min(0).max(360),
});
export type SiteStats = z.infer<typeof SiteStatsSchema>;

export const SiteTopographySchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(120),
  sourceKind: z.enum(['playground', 'dwg', 'dxf', 'json']),
  presetId: SitePresetIdSchema.optional(),
  sourceUnits: z.enum(['m', 'ft']).default('m'),
  northAngleDeg: z.number().finite().min(-180).max(180).default(0),
  datumElevationM: z.number().finite().min(-500).max(9000).default(0),
  originOffset: z.tuple([z.number().finite(), z.number().finite()]).optional(),
  bounds: z.object({
    minX: SiteCoord,
    minY: SiteCoord,
    maxX: SiteCoord,
    maxY: SiteCoord,
  }),
  grid: TerrainGridSchema,
  parcelPolygon: z.array(SitePoint2DSchema).min(3).max(512),
  roadPolylines: z.array(z.array(SitePoint2DSchema).min(2).max(500)).max(200).optional(),
  contours: z.array(ContourLineSchema).max(500).default([]),
  setbacks: SiteSetbacksSchema,
  buildablePolygon: z.array(SitePoint2DSchema).max(512).default([]),
  placement: BuildingPlacementSchema,
  stats: SiteStatsSchema,
});
export type SiteTopography = z.infer<typeof SiteTopographySchema>;

export const PlanSourceMetaSchema = z.object({
  kind: z.enum(['template', 'user', 'agent-import', 'agent-cli']),
  prompt: z.string().max(1000).optional(),
  model: z.string().max(120).optional(),
  notes: z.array(z.string().max(240)).max(40).optional(),
});

export const PlanMetaSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(100),
  description: z.string().max(500).optional(),
  units: z.enum(UNIT_SYSTEMS).default('imperial'),
  ceilingHeightM: z.number().finite().min(2.1).max(6).default(2.7432),
  gridModuleM: z.number().finite().min(0.05).max(2).default(0.4064),
  source: PlanSourceMetaSchema.optional(),
  updatedAt: z.string().max(64),
});
export type PlanMeta = z.infer<typeof PlanMetaSchema>;

export const PlinthPlanSchema = z.object({
  schemaVersion: z.union([z.literal(1), z.literal(2)]).default(1),
  meta: PlanMetaSchema,
  walls: z.array(WallSegmentSchema).max(600),
  openings: z.array(OpeningSchema).max(400),
  rooms: z.array(RoomSchema).max(150),
  furniture: z.array(FurnitureItemSchema).max(400),
  stairs: z.array(StairRunSchema).max(40).default([]),
  voids: z.array(FloorVoidSchema).max(40).default([]),
  measurements: z.array(MeasurementLineSchema).max(100).default([]),
  levels: z.array(FloorLevelSchema).min(1).max(8).optional(),
  activeLevelId: z.string().min(1).max(64).optional(),
  site: SiteTopographySchema.optional(),
});
export type PlinthPlan = z.infer<typeof PlinthPlanSchema>;

/* -------------------------------------------------------------------------- */
/* Agent Shorthand Input Dialect (roomBoxes + optional multi-level)           */
/* -------------------------------------------------------------------------- */

export interface AgentBoxOpening {
  wall: 'north' | 'south' | 'east' | 'west';
  kind?: OpeningKind;
  offset?: number;
  width?: number;
  height?: number;
  sillHeight?: number;
  swing?: OpeningSwing;
}

export interface AgentBoxFurniture {
  catalogId?: string;
  type?: string;
  name?: string;
  label?: string;
  x?: number;
  y?: number;
  rotationDeg?: number;
  width?: number;
  depth?: number;
  height?: number;
  color?: string;
}

export interface AgentRoomBox {
  id?: string;
  name: string;
  zone?: RoomZone;
  x: number;
  y: number;
  width: number;
  depth: number;
  floorMaterial?: string;
  fflOffset?: number;
  doors?: AgentBoxOpening[];
  windows?: AgentBoxOpening[];
  furniture?: Array<string | AgentBoxFurniture>;
}

export interface AgentLevelInput {
  id?: string;
  name: string;
  index?: number;
  elevation?: number;
  storyHeight?: number;
  slabThickness?: number;
  roomBoxes: AgentRoomBox[];
  stairs?: Array<Partial<StairRun>>;
  voids?: Array<{ id?: string; name?: string; polygon: Point2D[] }>;
}

export interface AgentRoomBoxesInput {
  name?: string;
  description?: string;
  units?: 'ft' | 'm' | 'imperial' | 'metric';
  ceilingHeight?: number;
  gridModule?: number;
  model?: string;
  prompt?: string;
  roomBoxes?: AgentRoomBox[];
  levels?: AgentLevelInput[];
}

/* -------------------------------------------------------------------------- */
/* CAD-Floorplan-Designer Canonical Dialect Compatibility                     */
/* -------------------------------------------------------------------------- */

export interface CadSpecWindow {
  width_ft?: number;
  height_ft?: number;
  clear_width_in?: number;
  clear_height_in?: number;
  sill_height_in?: number;
  operable_pct?: number;
}

export interface CadSpecRoom {
  id: string;
  name: string;
  zone?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  area_sqft?: number;
  ffl?: string;
  is_exterior_wall?: boolean;
  is_sleeping_room?: boolean;
  furniture?: string[];
  windows?: CadSpecWindow[];
}

export interface CadSpecDoor {
  x: number;
  y: number;
  width_ft?: number;
  orientation?: 'horizontal' | 'vertical';
}

export interface CadFloorplanSpec {
  schema_version: 1;
  project?: string;
  project_name?: string;
  level_name?: string;
  story_height_ft?: number;
  rooms: CadSpecRoom[];
  doors?: CadSpecDoor[];
  connections?: Array<{
    from: string;
    to: string;
    type?: string;
    width_in?: number;
  }>;
}

/* -------------------------------------------------------------------------- */
/* Catalog & Material Metadata Contracts                                      */
/* -------------------------------------------------------------------------- */

export interface FloorMaterialSpec {
  id: FloorMaterialId;
  name: string;
  shortName: string;
  baseHex: string;
  accentHex: string;
  pattern: 'plank-h' | 'tile-grid' | 'speckle' | 'matte' | 'herringbone' | 'slate' | 'weave' | 'deck';
  costPerSqmLow: number;
  costPerSqmMid: number;
  costPerSqmHigh: number;
  wastePct: number;
  roughness: number;
  description: string;
}

export interface FurnitureCatalogSpec {
  id: FurnitureCatalogId;
  name: string;
  category: FurnitureCategory;
  defaultWidthM: number;
  defaultDepthM: number;
  defaultHeightM: number;
  defaultColor: string;
  clearanceFrontM: number;
  clearanceSideM: number;
  glyph: string;
  emitsLight?: boolean;
}

/* -------------------------------------------------------------------------- */
/* Shared UI & Engine Types                                                   */
/* -------------------------------------------------------------------------- */

export type ViewMode = '2d' | 'split' | '3d';

export type DraftingTool =
  | 'select'
  | 'wall'
  | 'room-box'
  | 'door'
  | 'window'
  | 'stair'
  | 'void'
  | 'measure'
  | 'split'
  | 'site-pad';

export type RightPanelTab = 'site' | 'properties' | 'schedule' | 'audit' | 'scene';

export type WallRenderMode = 'full' | 'cutaway' | 'xray';

export type LevelSliceMode3D = 'all' | 'up-to-active' | 'active-only';

export type CameraMode3D = 'orbit' | 'walk';

export type SelectionTarget =
  | { kind: 'wall'; id: string }
  | { kind: 'opening'; id: string }
  | { kind: 'room'; id: string }
  | { kind: 'furniture'; id: string }
  | { kind: 'stair'; id: string }
  | { kind: 'void'; id: string }
  | { kind: 'measurement'; id: string }
  | { kind: 'site-pad'; id: string };

export interface LayerVisibility {
  grid: boolean;
  dimensions: boolean;
  roomLabels: boolean;
  furniture: boolean;
  structuralHighlight: boolean;
  clearances: boolean;
  zones: boolean;
  site: boolean;
  contours: boolean;
  onionSkin: boolean;
}

export interface AuditFinding {
  id: string;
  severity: 'error' | 'warning' | 'pass';
  category: 'geometry' | 'code' | 'ergonomics' | 'modular' | 'site' | 'stairs';
  title: string;
  detail: string;
  levelId?: string;
  focusPoint?: Point2D;
  targetRef?: SelectionTarget;
}

export interface RoomTakeoffRow {
  roomId: string;
  levelId?: string;
  levelLabel?: string;
  name: string;
  zone: RoomZone;
  materialId: FloorMaterialId;
  areaSqm: number;
  wasteSqm: number;
  costLow: number;
  costMid: number;
  costHigh: number;
}

export interface TakeoffSummary {
  rows: RoomTakeoffRow[];
  netAreaSqm: number;
  wallFootprintSqm: number;
  grossAreaSqm: number;
  efficiencyPct: number;
  exteriorWallLengthM: number;
  totalLow: number;
  totalMid: number;
  totalHigh: number;
}

export interface ImportHealReport {
  dialect: 'plinth.plan.v1' | 'room-boxes' | 'cad-spec-v1' | 'unknown';
  fixesApplied: string[];
  warnings: string[];
  errors: string[];
  stats: {
    levels?: number;
    walls: number;
    openings: number;
    rooms: number;
    furniture: number;
    stairs?: number;
  };
}

export interface ImportHealResult {
  ok: boolean;
  plan?: PlinthPlan;
  report: ImportHealReport;
}

export const ZONE_LABELS: Record<RoomZone, string> = {
  public: 'Public',
  private: 'Private',
  service: 'Service',
  circulation: 'Circulation',
  exterior: 'Exterior',
};

export const ZONE_CSS_VAR: Record<RoomZone, string> = {
  public: 'var(--zone-public)',
  private: 'var(--zone-private)',
  service: 'var(--zone-service)',
  circulation: 'var(--zone-circulation)',
  exterior: 'var(--zone-exterior)',
};

export function createEntityId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36).slice(-4)}${rand}`;
}

export function getLevelShortLabel(level: Pick<FloorLevel, 'index'>): string {
  if (level.index < 0) return `B${Math.abs(level.index)}`;
  return `L${level.index + 1}`;
}

function cloneLevelEntities(level: FloorLevel): FloorLevel {
  return {
    id: level.id,
    name: level.name,
    index: level.index,
    elevationM: level.elevationM,
    storyHeightM: level.storyHeightM,
    slabThicknessM: level.slabThicknessM,
    walls: level.walls.map((w) => ({
      ...w,
      start: [w.start[0], w.start[1]],
      end: [w.end[0], w.end[1]],
    })),
    openings: level.openings.map((o) => ({ ...o })),
    rooms: level.rooms.map((r) => ({
      ...r,
      polygon: r.polygon.map((p) => [p[0], p[1]]),
    })),
    furniture: level.furniture.map((f) => ({ ...f })),
    stairs: (level.stairs ?? []).map((s) => ({ ...s })),
    voids: (level.voids ?? []).map((v) => ({
      id: v.id,
      name: v.name,
      polygon: v.polygon.map((p) => [p[0], p[1]]),
    })),
  };
}

export function cloneSite(site: SiteTopography): SiteTopography {
  return {
    ...site,
    originOffset: site.originOffset
      ? [site.originOffset[0], site.originOffset[1]]
      : undefined,
    bounds: { ...site.bounds },
    grid: {
      ...site.grid,
      heights: [...site.grid.heights],
    },
    parcelPolygon: site.parcelPolygon.map((p) => [p[0], p[1]]),
    roadPolylines: site.roadPolylines?.map((line) => line.map((p) => [p[0], p[1]])),
    contours: site.contours.map((c) => ({
      ...c,
      points: c.points.map((p) => [p[0], p[1]]),
    })),
    setbacks: { ...site.setbacks },
    buildablePolygon: site.buildablePolygon.map((p) => [p[0], p[1]]),
    placement: { ...site.placement },
    stats: { ...site.stats },
  };
}

/**
 * Returns the ordered FloorLevel[] for a plan (synthesizing a single Level 1
 * transparently for legacy single-story v1 plans).
 */
export function getPlanLevels(plan: PlinthPlan): FloorLevel[] {
  if (plan.levels && plan.levels.length > 0) {
    return [...plan.levels].sort((a, b) => a.elevationM - b.elevationM || a.index - b.index);
  }
  return [
    {
      id: plan.activeLevelId ?? 'level_1',
      name: 'Level 1',
      index: 0,
      elevationM: 0,
      storyHeightM: plan.meta.ceilingHeightM + 0.24,
      slabThicknessM: 0.24,
      walls: plan.walls,
      openings: plan.openings,
      rooms: plan.rooms,
      furniture: plan.furniture,
      stairs: plan.stairs ?? [],
      voids: plan.voids ?? [],
    },
  ];
}

export function getActiveLevel(plan: PlinthPlan, activeLevelId?: string): FloorLevel {
  const levels = getPlanLevels(plan);
  const targetId = activeLevelId ?? plan.activeLevelId;
  if (targetId) {
    const found = levels.find((l) => l.id === targetId);
    if (found) return found;
  }
  return levels.find((l) => l.index === 0) ?? levels[0]!;
}

/**
 * Mirrors the selected active level onto top-level plan entity arrays so all
 * legacy/single-level consumers stay consistent with `plan.levels`.
 */
export function syncActiveLevelFields(
  plan: PlinthPlan,
  activeLevelId?: string,
): PlinthPlan {
  const levels = getPlanLevels(plan);
  const target = getActiveLevel(plan, activeLevelId);
  return {
    ...plan,
    levels,
    activeLevelId: target.id,
    walls: target.walls,
    openings: target.openings,
    rooms: target.rooms,
    furniture: target.furniture,
    stairs: target.stairs ?? [],
    voids: target.voids ?? [],
  };
}

export function clonePlan(plan: PlinthPlan): PlinthPlan {
  const clonedLevels = plan.levels?.map(cloneLevelEntities);
  return {
    schemaVersion: plan.schemaVersion ?? 1,
    meta: {
      ...plan.meta,
      source: plan.meta.source
        ? {
            ...plan.meta.source,
            notes: plan.meta.source.notes ? [...plan.meta.source.notes] : undefined,
          }
        : undefined,
    },
    walls: plan.walls.map((w) => ({
      ...w,
      start: [w.start[0], w.start[1]],
      end: [w.end[0], w.end[1]],
    })),
    openings: plan.openings.map((o) => ({ ...o })),
    rooms: plan.rooms.map((r) => ({
      ...r,
      polygon: r.polygon.map((p) => [p[0], p[1]]),
    })),
    furniture: plan.furniture.map((f) => ({ ...f })),
    stairs: (plan.stairs ?? []).map((s) => ({ ...s })),
    voids: (plan.voids ?? []).map((v) => ({
      id: v.id,
      name: v.name,
      polygon: v.polygon.map((p) => [p[0], p[1]]),
    })),
    measurements: (plan.measurements ?? []).map((m) => ({
      id: m.id,
      start: [m.start[0], m.start[1]],
      end: [m.end[0], m.end[1]],
    })),
    levels: clonedLevels,
    activeLevelId: plan.activeLevelId,
    site: plan.site ? cloneSite(plan.site) : undefined,
  };
}
