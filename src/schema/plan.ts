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
const PositiveDim = z.number().finite().positive().max(100);

export const Point2DSchema = z.tuple([FiniteCoord, FiniteCoord]);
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
  ceilingHeightM: z.number().finite().min(2.1).max(6).default(2.7432), // 9 ft default
  gridModuleM: z.number().finite().min(0.05).max(2).default(0.4064), // 16 in CMU default
  source: PlanSourceMetaSchema.optional(),
  updatedAt: z.string().max(64),
});
export type PlanMeta = z.infer<typeof PlanMetaSchema>;

export const PlinthPlanSchema = z.object({
  schemaVersion: z.literal(1),
  meta: PlanMetaSchema,
  walls: z.array(WallSegmentSchema).max(600),
  openings: z.array(OpeningSchema).max(400),
  rooms: z.array(RoomSchema).max(150),
  furniture: z.array(FurnitureItemSchema).max(400),
  measurements: z.array(MeasurementLineSchema).max(100).default([]),
});
export type PlinthPlan = z.infer<typeof PlinthPlanSchema>;

/* -------------------------------------------------------------------------- */
/* Agent Shorthand Input Dialect (roomBoxes)                                  */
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

export interface AgentRoomBoxesInput {
  name?: string;
  description?: string;
  units?: 'ft' | 'm' | 'imperial' | 'metric';
  ceilingHeight?: number;
  gridModule?: number;
  model?: string;
  prompt?: string;
  roomBoxes: AgentRoomBox[];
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
  /** Simplified architectural top-down silhouette kind for SVG glyphs & 3D builder */
  glyph: string;
  /** Optional light emitter in night mode (floor-lamp, etc.) */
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
  | 'measure'
  | 'split';

export type RightPanelTab = 'properties' | 'schedule' | 'audit' | 'scene';

export type WallRenderMode = 'full' | 'cutaway' | 'xray';

export type CameraMode3D = 'orbit' | 'walk';

export type SelectionTarget =
  | { kind: 'wall'; id: string }
  | { kind: 'opening'; id: string }
  | { kind: 'room'; id: string }
  | { kind: 'furniture'; id: string }
  | { kind: 'measurement'; id: string };

export interface LayerVisibility {
  grid: boolean;
  dimensions: boolean;
  roomLabels: boolean;
  furniture: boolean;
  structuralHighlight: boolean;
  clearances: boolean;
  zones: boolean;
}

export interface AuditFinding {
  id: string;
  severity: 'error' | 'warning' | 'pass';
  category: 'geometry' | 'code' | 'ergonomics' | 'modular';
  title: string;
  detail: string;
  focusPoint?: Point2D;
  targetRef?: SelectionTarget;
}

export interface RoomTakeoffRow {
  roomId: string;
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
    walls: number;
    openings: number;
    rooms: number;
    furniture: number;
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

export function clonePlan(plan: PlinthPlan): PlinthPlan {
  return {
    schemaVersion: 1,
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
    measurements: (plan.measurements ?? []).map((m) => ({
      id: m.id,
      start: [m.start[0], m.start[1]],
      end: [m.end[0], m.end[1]],
    })),
  };
}
