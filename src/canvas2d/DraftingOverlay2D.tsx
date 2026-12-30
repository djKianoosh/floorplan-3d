import React from 'react';
import { getFurnitureSpec } from '../catalog/furniture';
import type {
  DraftingTool,
  FloorVoid,
  FurnitureCatalogId,
  FurnitureItem,
  MeasurementLine,
  Opening,
  Point2D,
  Room,
  SelectionTarget,
  StairRun,
  UnitSystem,
  WallSegment,
} from '../schema/plan';
import {
  computeWallPolygon,
  obbCorners,
  openingSwingArcPath,
  openingWorldEndpoints,
  pointInPolygon,
  segmentLength,
  type Bounds2D,
} from '../engine/geometry';
import { getStairLayout2D } from '../engine/exportSvg';
import type { CutFillAnalysis } from '../engine/sitePlacement';
import type { SnapResult } from '../engine/snapping';
import { formatArea, formatLength } from '../engine/units';
import { FurnitureGlyph2D } from './FurnitureGlyph2D';

export type FurnitureCorner = 'nw' | 'ne' | 'se' | 'sw';

export interface OpeningHoverPreview {
  wall: WallSegment;
  offsetM: number;
  widthM: number;
  kind: 'door' | 'window';
}

export interface SplitHoverPreview {
  wall: WallSegment;
  point: Point2D;
}

export interface DraftingOverlay2DProps {
  pxPerM: number;
  units: UnitSystem;
  activeTool: DraftingTool;
  selection: SelectionTarget | null;
  walls: WallSegment[];
  openings: Opening[];
  rooms: Room[];
  furniture: FurnitureItem[];
  stairs?: StairRun[];
  voids?: FloorVoid[];
  measurements: MeasurementLine[];
  wallThicknessM: number;
  storyHeightM?: number;
  wallChain: Point2D[];
  roomBoxStart: Point2D | null;
  voidBoxStart?: Point2D | null;
  measureStart: Point2D | null;
  snapResult: SnapResult | null;
  openingPreview: OpeningHoverPreview | null;
  splitPreview: SplitHoverPreview | null;
  pendingFurnitureId: FurnitureCatalogId | null;
  furnitureGuideLine: [Point2D, Point2D] | null;
  focusHighlight: { x: number; y: number; active: boolean } | null;
  sitePadBox?: Bounds2D | null;
  sitePadRotationDeg?: number;
  onWallEndpointDown?: (wallId: string, end: 'start' | 'end', e: React.PointerEvent) => void;
  onFurnitureResizeDown?: (item: FurnitureItem, corner: FurnitureCorner, e: React.PointerEvent) => void;
  onFurnitureRotateDown?: (item: FurnitureItem, e: React.PointerEvent) => void;
  onStairRotateDown?: (stair: StairRun, e: React.PointerEvent) => void;
  onSitePadRotateDown?: (e: React.PointerEvent) => void;
}

function PillTag({
  x,
  y,
  text,
  inv,
  tone = 'accent',
}: {
  x: number;
  y: number;
  text: string;
  inv: number;
  tone?: 'accent' | 'measure' | 'dark' | 'error' | 'pass';
}) {
  const w = Math.max(44, text.length * 6.8 + 14) * inv;
  const h = 20 * inv;
  const bg =
    tone === 'measure'
      ? '#fcf3e3'
      : tone === 'dark'
        ? '#1a2433'
        : tone === 'error'
          ? '#fbeae7'
          : tone === 'pass'
            ? '#e7f3ee'
            : '#fbfaf7';
  const stroke =
    tone === 'measure'
      ? '#a86c10'
      : tone === 'dark'
        ? '#1a2433'
        : tone === 'error'
          ? '#c83e2b'
          : tone === 'pass'
            ? '#21614c'
            : '#1e4fa3';
  const color =
    tone === 'measure'
      ? '#9b6108'
      : tone === 'dark'
        ? '#ffffff'
        : tone === 'error'
          ? '#c83e2b'
          : tone === 'pass'
            ? '#21614c'
            : '#1e4fa3';

  return (
    <g transform={`translate(${x}, ${y})`} style={{ pointerEvents: 'none' }}>
      <rect
        x={-w / 2}
        y={-h / 2}
        width={w}
        height={h}
        rx={3 * inv}
        fill={bg}
        stroke={stroke}
        strokeWidth={1.1 * inv}
      />
      <text
        x={0}
        y={3.6 * inv}
        textAnchor="middle"
        fontFamily="var(--font-mono)"
        fontSize={10.5 * inv}
        fontWeight="600"
        fill={color}
      >
        {text}
      </text>
    </g>
  );
}

export interface SiteCutFillOverlay2DProps {
  pxPerM: number;
  units: UnitSystem;
  analysis: CutFillAnalysis;
  buildablePolygon: Point2D[];
  showAllCorners: boolean;
}

/**
 * Renders live corner Cut/Fill/Outside chips and setback violation markers in site coordinates.
 */
export const SiteCutFillOverlay2D: React.FC<SiteCutFillOverlay2DProps> = ({
  pxPerM,
  units,
  analysis,
  buildablePolygon,
  showAllCorners,
}) => {
  const inv = 1 / Math.max(2.5, pxPerM);
  const samples = analysis.cornerSamples;
  if (samples.length === 0) return null;

  let cx = 0;
  let cy = 0;
  for (const s of samples) {
    cx += s.pointSite[0];
    cy += s.pointSite[1];
  }
  cx /= samples.length;
  cy /= samples.length;

  return (
    <g id="site-cutfill-overlay" style={{ pointerEvents: 'none' }}>
      {analysis.setbackViolations.map((v, idx) => (
        <circle
          key={`sv-${v.wallId}-${idx}`}
          cx={v.pointSite[0]}
          cy={v.pointSite[1]}
          r={6 * inv}
          fill="rgba(200, 62, 43, 0.2)"
          stroke="#c83e2b"
          strokeWidth={1.8 * inv}
        />
      ))}

      {samples.map((sample) => {
        const isOutside =
          buildablePolygon.length >= 3 &&
          !pointInPolygon(sample.pointSite, buildablePolygon);
        if (!showAllCorners && !isOutside) return null;

        const dx = sample.pointSite[0] - cx;
        const dy = sample.pointSite[1] - cy;
        const dist = Math.hypot(dx, dy) || 1;
        const ox = sample.pointSite[0] + (dx / dist) * 28 * inv;
        const oy = sample.pointSite[1] + (dy / dist) * 22 * inv;

        let text: string;
        let tone: 'accent' | 'measure' | 'error' | 'pass';
        if (isOutside) {
          text = 'OUTSIDE';
          tone = 'error';
        } else if (sample.deltaM > 0.03) {
          text = `CUT ${formatLength(sample.deltaM, units, { compact: true })}`;
          tone = 'measure';
        } else if (sample.deltaM < -0.03) {
          text = `FILL ${formatLength(-sample.deltaM, units, { compact: true })}`;
          tone = 'accent';
        } else {
          text = 'GRADE 0';
          tone = 'pass';
        }

        return (
          <g key={`cf-${sample.label}`}>
            <line
              x1={sample.pointSite[0]}
              y1={sample.pointSite[1]}
              x2={ox}
              y2={oy}
              stroke={isOutside ? '#c83e2b' : '#43536b'}
              strokeWidth={1 * inv}
              strokeDasharray={`${2.5 * inv} ${2 * inv}`}
            />
            <circle
              cx={sample.pointSite[0]}
              cy={sample.pointSite[1]}
              r={3.2 * inv}
              fill={isOutside ? '#c83e2b' : '#1a2433'}
            />
            <PillTag x={ox} y={oy} text={text} inv={inv} tone={tone} />
          </g>
        );
      })}
    </g>
  );
};

export const DraftingOverlay2D: React.FC<DraftingOverlay2DProps> = ({
  pxPerM,
  units,
  activeTool,
  selection,
  walls,
  openings,
  rooms,
  furniture,
  stairs = [],
  voids = [],
  measurements,
  wallThicknessM,
  storyHeightM = 2.95,
  wallChain,
  roomBoxStart,
  voidBoxStart = null,
  measureStart,
  snapResult,
  openingPreview,
  splitPreview,
  pendingFurnitureId,
  furnitureGuideLine,
  focusHighlight,
  sitePadBox = null,
  sitePadRotationDeg = 0,
  onWallEndpointDown,
  onFurnitureResizeDown,
  onFurnitureRotateDown,
  onStairRotateDown,
  onSitePadRotateDown,
}) => {
  const inv = 1 / Math.max(2.5, pxPerM);

  const selectedWall =
    selection?.kind === 'wall'
      ? walls.find((w) => w.id === selection.id) ?? null
      : null;
  const selectedOpening =
    selection?.kind === 'opening'
      ? openings.find((o) => o.id === selection.id) ?? null
      : null;
  const selectedRoom =
    selection?.kind === 'room'
      ? rooms.find((r) => r.id === selection.id) ?? null
      : null;
  const selectedFurniture =
    selection?.kind === 'furniture'
      ? furniture.find((f) => f.id === selection.id) ?? null
      : null;
  const selectedStair =
    selection?.kind === 'stair'
      ? stairs.find((s) => s.id === selection.id) ?? null
      : null;
  const selectedVoid =
    selection?.kind === 'void'
      ? voids.find((v) => v.id === selection.id) ?? null
      : null;
  const selectedMeasure =
    selection?.kind === 'measurement'
      ? measurements.find((m) => m.id === selection.id) ?? null
      : null;

  const ghostPt = snapResult?.point ?? null;

  return (
    <g id="drafting-overlay">
      {/* 1. Selected Room Highlight */}
      {selectedRoom && (
        <polygon
          points={selectedRoom.polygon.map(([x, y]) => `${x},${y}`).join(' ')}
          fill="rgba(30, 79, 163, 0.08)"
          stroke="#1e4fa3"
          strokeWidth={2 * inv}
          strokeDasharray={`${6 * inv} ${4 * inv}`}
          style={{ pointerEvents: 'none' }}
        />
      )}

      {/* 1b. Selected Slab Void Highlight */}
      {selectedVoid && (
        <g style={{ pointerEvents: 'none' }}>
          <polygon
            points={selectedVoid.polygon.map(([x, y]) => `${x},${y}`).join(' ')}
            fill="rgba(30, 79, 163, 0.1)"
            stroke="#1e4fa3"
            strokeWidth={2 * inv}
            strokeDasharray={`${5 * inv} ${3 * inv}`}
          />
          {selectedVoid.polygon.map(([vx, vy], idx) => (
            <rect
              key={`svx-${idx}`}
              x={vx - 3.5 * inv}
              y={vy - 3.5 * inv}
              width={7 * inv}
              height={7 * inv}
              rx={1 * inv}
              fill="#ffffff"
              stroke="#1e4fa3"
              strokeWidth={1.6 * inv}
            />
          ))}
        </g>
      )}

      {/* 2. Selected Wall Highlight + Draggable Endpoint Handles */}
      {selectedWall && (
        <g>
          <polygon
            points={computeWallPolygon(selectedWall)
              .map(([x, y]) => `${x},${y}`)
              .join(' ')}
            fill="rgba(30, 79, 163, 0.16)"
            stroke="#1e4fa3"
            strokeWidth={2 * inv}
            style={{ pointerEvents: 'none' }}
          />
          {(['start', 'end'] as const).map((endKey) => {
            const pt = selectedWall[endKey];
            return (
              <circle
                key={endKey}
                cx={pt[0]}
                cy={pt[1]}
                r={5.5 * inv}
                fill="#ffffff"
                stroke="#1e4fa3"
                strokeWidth={2 * inv}
                style={{ cursor: 'grab' }}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  onWallEndpointDown?.(selectedWall.id, endKey, e);
                }}
              />
            );
          })}
        </g>
      )}

      {/* 3. Selected Opening Highlight */}
      {selectedOpening &&
        (() => {
          const host = walls.find((w) => w.id === selectedOpening.wallId);
          if (!host) return null;
          const { start, end, center } = openingWorldEndpoints(host, selectedOpening);
          return (
            <g style={{ pointerEvents: 'none' }}>
              <line
                x1={start[0]}
                y1={start[1]}
                x2={end[0]}
                y2={end[1]}
                stroke="#1e4fa3"
                strokeWidth={Math.max(host.thicknessM, 5 * inv)}
                strokeOpacity={0.32}
              />
              <circle
                cx={start[0]}
                cy={start[1]}
                r={4 * inv}
                fill="#1e4fa3"
              />
              <circle
                cx={end[0]}
                cy={end[1]}
                r={4 * inv}
                fill="#1e4fa3"
              />
              <PillTag
                x={center[0]}
                y={center[1] - 18 * inv}
                text={formatLength(selectedOpening.widthM, units)}
                inv={inv}
              />
            </g>
          );
        })()}

      {/* 4. Selected Furniture Keyline + Resize & Rotation Handles */}
      {selectedFurniture &&
        (() => {
          const hw = selectedFurniture.widthM / 2;
          const hd = selectedFurniture.depthM / 2;
          const corners: Array<{ key: FurnitureCorner; x: number; y: number; cursor: string }> = [
            { key: 'nw', x: -hw, y: -hd, cursor: 'nwse-resize' },
            { key: 'ne', x: hw, y: -hd, cursor: 'nesw-resize' },
            { key: 'se', x: hw, y: hd, cursor: 'nwse-resize' },
            { key: 'sw', x: -hw, y: hd, cursor: 'nesw-resize' },
          ];
          const rotStemLen = 22 * inv;
          return (
            <g
              transform={`translate(${selectedFurniture.x}, ${selectedFurniture.y}) rotate(${-selectedFurniture.rotationDeg})`}
            >
              <rect
                x={-hw - 2 * inv}
                y={-hd - 2 * inv}
                width={selectedFurniture.widthM + 4 * inv}
                height={selectedFurniture.depthM + 4 * inv}
                fill="none"
                stroke="#1e4fa3"
                strokeWidth={1.6 * inv}
                strokeDasharray={`${4 * inv} ${2.5 * inv}`}
                style={{ pointerEvents: 'none' }}
              />
              {/* Rotation stem + knob */}
              <line
                x1={0}
                y1={-hd - 2 * inv}
                x2={0}
                y2={-hd - rotStemLen}
                stroke="#1e4fa3"
                strokeWidth={1.4 * inv}
                style={{ pointerEvents: 'none' }}
              />
              <circle
                cx={0}
                cy={-hd - rotStemLen}
                r={5 * inv}
                fill="#1e4fa3"
                stroke="#ffffff"
                strokeWidth={1.5 * inv}
                style={{ cursor: 'grab' }}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  onFurnitureRotateDown?.(selectedFurniture, e);
                }}
              />
              {/* Corner resize handles */}
              {corners.map((c) => (
                <rect
                  key={c.key}
                  x={c.x - 4 * inv}
                  y={c.y - 4 * inv}
                  width={8 * inv}
                  height={8 * inv}
                  rx={1.2 * inv}
                  fill="#ffffff"
                  stroke="#1e4fa3"
                  strokeWidth={1.6 * inv}
                  style={{ cursor: c.cursor }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    onFurnitureResizeDown?.(selectedFurniture, c.key, e);
                  }}
                />
              ))}
            </g>
          );
        })()}

      {/* 4b. Selected Stair Keyline + Rotation Handle */}
      {selectedStair &&
        (() => {
          const layout = getStairLayout2D(selectedStair);
          const hw = layout.totalW / 2;
          const hd = layout.totalD / 2;
          const rotStemLen = 22 * inv;
          return (
            <g
              transform={`translate(${selectedStair.x}, ${selectedStair.y}) rotate(${-selectedStair.rotationDeg})`}
            >
              <rect
                x={-hw - 3 * inv}
                y={-hd - 3 * inv}
                width={layout.totalW + 6 * inv}
                height={layout.totalD + 6 * inv}
                fill="none"
                stroke="#1e4fa3"
                strokeWidth={1.6 * inv}
                strokeDasharray={`${4 * inv} ${2.5 * inv}`}
                style={{ pointerEvents: 'none' }}
              />
              <line
                x1={0}
                y1={-hd - 3 * inv}
                x2={0}
                y2={-hd - rotStemLen}
                stroke="#1e4fa3"
                strokeWidth={1.4 * inv}
                style={{ pointerEvents: 'none' }}
              />
              <circle
                cx={0}
                cy={-hd - rotStemLen}
                r={5 * inv}
                fill="#1e4fa3"
                stroke="#ffffff"
                strokeWidth={1.5 * inv}
                style={{ cursor: 'grab' }}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  onStairRotateDown?.(selectedStair, e);
                }}
              />
            </g>
          );
        })()}

      {/* 5. Selected Measurement */}
      {selectedMeasure && (
        <g style={{ pointerEvents: 'none' }}>
          <circle
            cx={selectedMeasure.start[0]}
            cy={selectedMeasure.start[1]}
            r={5 * inv}
            fill="#ffffff"
            stroke="#1e4fa3"
            strokeWidth={1.8 * inv}
          />
          <circle
            cx={selectedMeasure.end[0]}
            cy={selectedMeasure.end[1]}
            r={5 * inv}
            fill="#ffffff"
            stroke="#1e4fa3"
            strokeWidth={1.8 * inv}
          />
        </g>
      )}

      {/* 6. Wall Drafting Chain + Ghost Segment */}
      {activeTool === 'wall' && wallChain.length > 0 && (
        <g style={{ pointerEvents: 'none' }}>
          {wallChain.map((pt, idx) => {
            if (idx === 0) return null;
            const prev = wallChain[idx - 1]!;
            const tempWall: WallSegment = {
              id: `ghost_${idx}`,
              start: prev,
              end: pt,
              thicknessM: wallThicknessM,
              structural: false,
              exterior: false,
            };
            return (
              <polygon
                key={idx}
                points={computeWallPolygon(tempWall)
                  .map(([x, y]) => `${x},${y}`)
                  .join(' ')}
                fill="rgba(30, 79, 163, 0.25)"
                stroke="#1e4fa3"
                strokeWidth={1.4 * inv}
              />
            );
          })}
          {ghostPt &&
            (() => {
              const anchor = wallChain[wallChain.length - 1]!;
              const len = segmentLength(anchor, ghostPt);
              const deg = Math.round(
                ((Math.atan2(ghostPt[1] - anchor[1], ghostPt[0] - anchor[0]) *
                  180) /
                  Math.PI +
                  360) %
                  360,
              );
              const ghostWall: WallSegment = {
                id: 'ghost_live',
                start: anchor,
                end: ghostPt,
                thicknessM: wallThicknessM,
                structural: false,
                exterior: false,
              };
              const mx = (anchor[0] + ghostPt[0]) / 2;
              const my = (anchor[1] + ghostPt[1]) / 2;
              return (
                <g>
                  <polygon
                    points={computeWallPolygon(ghostWall)
                      .map(([x, y]) => `${x},${y}`)
                      .join(' ')}
                    fill="rgba(30, 79, 163, 0.18)"
                    stroke="#1e4fa3"
                    strokeWidth={1.5 * inv}
                    strokeDasharray={`${5 * inv} ${3 * inv}`}
                  />
                  <line
                    x1={anchor[0]}
                    y1={anchor[1]}
                    x2={ghostPt[0]}
                    y2={ghostPt[1]}
                    stroke="#1e4fa3"
                    strokeWidth={1.2 * inv}
                  />
                  {len > 0.05 && (
                    <PillTag
                      x={mx}
                      y={my - 16 * inv}
                      text={`${formatLength(len, units)} · ${deg}°`}
                      inv={inv}
                    />
                  )}
                </g>
              );
            })()}
        </g>
      )}

      {/* 7. Room-Box Drag Ghost */}
      {activeTool === 'room-box' && roomBoxStart && ghostPt && (
        <g style={{ pointerEvents: 'none' }}>
          {(() => {
            const minX = Math.min(roomBoxStart[0], ghostPt[0]);
            const minY = Math.min(roomBoxStart[1], ghostPt[1]);
            const w = Math.abs(ghostPt[0] - roomBoxStart[0]);
            const h = Math.abs(ghostPt[1] - roomBoxStart[1]);
            return (
              <>
                <rect
                  x={minX}
                  y={minY}
                  width={w}
                  height={h}
                  fill="rgba(30, 79, 163, 0.1)"
                  stroke="#1e4fa3"
                  strokeWidth={2 * inv}
                  strokeDasharray={`${6 * inv} ${3 * inv}`}
                />
                {w > 0.2 && h > 0.2 && (
                  <PillTag
                    x={minX + w / 2}
                    y={minY + h / 2}
                    text={`${formatLength(w, units)} × ${formatLength(h, units)} (${formatArea(w * h, units)})`}
                    inv={inv}
                  />
                )}
              </>
            );
          })()}
        </g>
      )}

      {/* 7b. Slab Void Drag Ghost */}
      {activeTool === 'void' && voidBoxStart && ghostPt && (
        <g style={{ pointerEvents: 'none' }}>
          {(() => {
            const minX = Math.min(voidBoxStart[0], ghostPt[0]);
            const minY = Math.min(voidBoxStart[1], ghostPt[1]);
            const w = Math.abs(ghostPt[0] - voidBoxStart[0]);
            const h = Math.abs(ghostPt[1] - voidBoxStart[1]);
            return (
              <>
                <rect
                  x={minX}
                  y={minY}
                  width={w}
                  height={h}
                  fill="url(#plinth-void-hatch)"
                  stroke="#1e4fa3"
                  strokeWidth={1.8 * inv}
                  strokeDasharray={`${5 * inv} ${3 * inv}`}
                />
                {w > 0.2 && h > 0.2 && (
                  <>
                    <line
                      x1={minX}
                      y1={minY}
                      x2={minX + w}
                      y2={minY + h}
                      stroke="#1e4fa3"
                      strokeWidth={0.9 * inv}
                      strokeOpacity={0.5}
                      strokeDasharray={`${4 * inv} ${3 * inv}`}
                    />
                    <line
                      x1={minX + w}
                      y1={minY}
                      x2={minX}
                      y2={minY + h}
                      stroke="#1e4fa3"
                      strokeWidth={0.9 * inv}
                      strokeOpacity={0.5}
                      strokeDasharray={`${4 * inv} ${3 * inv}`}
                    />
                    <PillTag
                      x={minX + w / 2}
                      y={minY + h / 2}
                      text={`VOID · ${formatLength(w, units)} × ${formatLength(h, units)}`}
                      inv={inv}
                    />
                  </>
                )}
              </>
            );
          })()}
        </g>
      )}

      {/* 7c. Stair Placement Ghost */}
      {activeTool === 'stair' && ghostPt && !pendingFurnitureId && (
        <g
          transform={`translate(${ghostPt[0]}, ${ghostPt[1]})`}
          opacity={0.72}
          style={{ pointerEvents: 'none' }}
        >
          {(() => {
            const L = 3.6;
            const w = 1.0;
            const risers = 16;
            const lines: React.ReactNode[] = [];
            for (let i = 1; i < risers; i++) {
              const x = -L / 2 + (i / risers) * L;
              lines.push(
                <line
                  key={`sg-${i}`}
                  x1={x}
                  y1={-w / 2}
                  x2={x}
                  y2={w / 2}
                  stroke="#1e4fa3"
                  strokeWidth={0.9 * inv}
                />,
              );
            }
            return (
              <>
                <rect
                  x={-L / 2}
                  y={-w / 2}
                  width={L}
                  height={w}
                  fill="rgba(30, 79, 163, 0.1)"
                  stroke="#1e4fa3"
                  strokeWidth={1.6 * inv}
                  strokeDasharray={`${5 * inv} ${3 * inv}`}
                />
                {lines}
                <line
                  x1={-L * 0.35}
                  y1={0}
                  x2={L * 0.35}
                  y2={0}
                  stroke="#1e4fa3"
                  strokeWidth={1.6 * inv}
                />
                <PillTag
                  x={0}
                  y={-w / 2 - 16 * inv}
                  text={`16R · ${formatLength(storyHeightM, units, { compact: true })}`}
                  inv={inv}
                />
              </>
            );
          })()}
        </g>
      )}

      {/* 8. Door / Window Hover Preview */}
      {(activeTool === 'door' || activeTool === 'window') && openingPreview && (
        <g style={{ pointerEvents: 'none' }}>
          {(() => {
            const previewOp: Opening = {
              id: 'preview_op',
              wallId: openingPreview.wall.id,
              kind: openingPreview.kind,
              offsetM: openingPreview.offsetM,
              widthM: openingPreview.widthM,
              heightM: 2.1,
              sillHeightM: openingPreview.kind === 'window' ? 0.9 : 0,
              swing: openingPreview.kind === 'door' ? 'left-in' : 'none',
              openRatio: 0,
            };
            const { start, end, center } = openingWorldEndpoints(
              openingPreview.wall,
              previewOp,
            );
            const arc = openingSwingArcPath(openingPreview.wall, previewOp);
            const wallLen = segmentLength(
              openingPreview.wall.start,
              openingPreview.wall.end,
            );
            const endGap = Math.max(
              0,
              wallLen - openingPreview.offsetM - openingPreview.widthM,
            );
            return (
              <>
                <line
                  x1={start[0]}
                  y1={start[1]}
                  x2={end[0]}
                  y2={end[1]}
                  stroke="#1e4fa3"
                  strokeWidth={Math.max(openingPreview.wall.thicknessM, 4 * inv)}
                  strokeOpacity={0.55}
                />
                {arc && (
                  <g>
                    <line
                      x1={arc.hinge[0]}
                      y1={arc.hinge[1]}
                      x2={arc.openEnd[0]}
                      y2={arc.openEnd[1]}
                      stroke="#1e4fa3"
                      strokeWidth={1.6 * inv}
                    />
                    <path
                      d={arc.pathD}
                      fill="none"
                      stroke="#1e4fa3"
                      strokeWidth={1.1 * inv}
                      strokeDasharray={`${4 * inv} ${3 * inv}`}
                    />
                  </g>
                )}
                <PillTag
                  x={center[0]}
                  y={center[1] - 18 * inv}
                  text={`${formatLength(openingPreview.offsetM, units)} | ${formatLength(openingPreview.widthM, units)} | ${formatLength(endGap, units)}`}
                  inv={inv}
                />
              </>
            );
          })()}
        </g>
      )}

      {/* 9. Tape Measure Live Preview */}
      {activeTool === 'measure' && measureStart && ghostPt && (
        <g style={{ pointerEvents: 'none' }}>
          <line
            x1={measureStart[0]}
            y1={measureStart[1]}
            x2={ghostPt[0]}
            y2={ghostPt[1]}
            stroke="#a86c10"
            strokeWidth={1.8 * inv}
            strokeDasharray={`${5 * inv} ${3 * inv}`}
          />
          <circle cx={measureStart[0]} cy={measureStart[1]} r={4 * inv} fill="#a86c10" />
          <circle cx={ghostPt[0]} cy={ghostPt[1]} r={4 * inv} fill="#a86c10" />
          <PillTag
            x={(measureStart[0] + ghostPt[0]) / 2}
            y={(measureStart[1] + ghostPt[1]) / 2 - 16 * inv}
            text={formatLength(segmentLength(measureStart, ghostPt), units)}
            inv={inv}
            tone="measure"
          />
        </g>
      )}

      {/* 10. Split Wall Hover Preview */}
      {activeTool === 'split' && splitPreview && (
        <g style={{ pointerEvents: 'none' }}>
          <polygon
            points={computeWallPolygon(splitPreview.wall)
              .map(([x, y]) => `${x},${y}`)
              .join(' ')}
            fill="rgba(200, 62, 43, 0.16)"
            stroke="#c83e2b"
            strokeWidth={1.6 * inv}
          />
          <circle
            cx={splitPreview.point[0]}
            cy={splitPreview.point[1]}
            r={6 * inv}
            fill="#ffffff"
            stroke="#c83e2b"
            strokeWidth={2 * inv}
          />
          <PillTag
            x={splitPreview.point[0]}
            y={splitPreview.point[1] - 18 * inv}
            text="SPLIT"
            inv={inv}
            tone="dark"
          />
        </g>
      )}

      {/* 10b. Site-Pad Envelope + Circular Rotation Handle */}
      {activeTool === 'site-pad' && sitePadBox && (
        <g>
          {(() => {
            const pad = 6 * inv;
            const x = sitePadBox.minX - pad;
            const y = sitePadBox.minY - pad;
            const w = sitePadBox.width + pad * 2;
            const h = sitePadBox.height + pad * 2;
            const cx = sitePadBox.minX + sitePadBox.width / 2;
            const handleY = y - 28 * inv;
            return (
              <>
                <rect
                  x={x}
                  y={y}
                  width={w}
                  height={h}
                  rx={3 * inv}
                  fill="rgba(30, 79, 163, 0.04)"
                  stroke="#1e4fa3"
                  strokeWidth={1.8 * inv}
                  strokeDasharray={`${6 * inv} ${4 * inv}`}
                  style={{ pointerEvents: 'none' }}
                />
                <line
                  x1={cx}
                  y1={y}
                  x2={cx}
                  y2={handleY}
                  stroke="#1e4fa3"
                  strokeWidth={1.5 * inv}
                  style={{ pointerEvents: 'none' }}
                />
                <circle
                  cx={cx}
                  cy={handleY}
                  r={7.5 * inv}
                  fill="#1e4fa3"
                  stroke="#ffffff"
                  strokeWidth={1.8 * inv}
                  style={{ cursor: 'grab' }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    onSitePadRotateDown?.(e);
                  }}
                />
                <circle
                  cx={cx}
                  cy={handleY}
                  r={3.2 * inv}
                  fill="none"
                  stroke="#ffffff"
                  strokeWidth={1.3 * inv}
                  strokeDasharray={`${14 * inv} ${6 * inv}`}
                  style={{ pointerEvents: 'none' }}
                />
                <PillTag
                  x={cx}
                  y={handleY - 18 * inv}
                  text={`PAD ${Math.round(sitePadRotationDeg)}°`}
                  inv={inv}
                  tone="dark"
                />
              </>
            );
          })()}
        </g>
      )}

      {/* 11. Pending Furniture Placement Ghost */}
      {pendingFurnitureId && ghostPt &&
        (() => {
          const spec = getFurnitureSpec(pendingFurnitureId);
          const ghostItem: FurnitureItem = {
            id: 'pending_ghost',
            catalogId: pendingFurnitureId,
            x: ghostPt[0],
            y: ghostPt[1],
            rotationDeg: 0,
            widthM: spec.defaultWidthM,
            depthM: spec.defaultDepthM,
            heightM: spec.defaultHeightM,
            color: spec.defaultColor,
          };
          const corners = obbCorners(ghostItem);
          return (
            <g opacity={0.72} style={{ pointerEvents: 'none' }}>
              <polygon
                points={corners.map(([x, y]) => `${x},${y}`).join(' ')}
                fill="rgba(30, 79, 163, 0.08)"
                stroke="#1e4fa3"
                strokeWidth={1.4 * inv}
                strokeDasharray={`${4 * inv} ${3 * inv}`}
              />
              <FurnitureGlyph2D item={ghostItem} selected />
            </g>
          );
        })()}

      {/* 12. Magnetic Furniture Alignment Guide */}
      {furnitureGuideLine && (
        <line
          x1={furnitureGuideLine[0][0]}
          y1={furnitureGuideLine[0][1]}
          x2={furnitureGuideLine[1][0]}
          y2={furnitureGuideLine[1][1]}
          stroke="#21614c"
          strokeWidth={1.5 * inv}
          strokeDasharray={`${3 * inv} ${2.5 * inv}`}
          style={{ pointerEvents: 'none' }}
        />
      )}

      {/* 13. Snap Marker & Guide */}
      {snapResult &&
        snapResult.kind !== 'none' &&
        (activeTool !== 'select' || Boolean(pendingFurnitureId)) &&
        activeTool !== 'site-pad' && (
          <g style={{ pointerEvents: 'none' }}>
            {snapResult.guideLine && (
              <line
                x1={snapResult.guideLine[0][0]}
                y1={snapResult.guideLine[0][1]}
                x2={snapResult.guideLine[1][0]}
                y2={snapResult.guideLine[1][1]}
                stroke="#1e4fa3"
                strokeWidth={1 * inv}
                strokeDasharray={`${4 * inv} ${3 * inv}`}
                strokeOpacity={0.65}
              />
            )}
            {snapResult.kind === 'endpoint' && (
              <rect
                x={snapResult.point[0] - 4.5 * inv}
                y={snapResult.point[1] - 4.5 * inv}
                width={9 * inv}
                height={9 * inv}
                fill="#ffffff"
                stroke="#1e4fa3"
                strokeWidth={1.8 * inv}
              />
            )}
            {(snapResult.kind === 'perpendicular' ||
              snapResult.kind === 'edge') && (
              <circle
                cx={snapResult.point[0]}
                cy={snapResult.point[1]}
                r={4.5 * inv}
                fill="#ffffff"
                stroke="#21614c"
                strokeWidth={1.8 * inv}
              />
            )}
            {(snapResult.kind === 'angle' || snapResult.kind === 'grid') && (
              <g>
                <line
                  x1={snapResult.point[0] - 5 * inv}
                  y1={snapResult.point[1]}
                  x2={snapResult.point[0] + 5 * inv}
                  y2={snapResult.point[1]}
                  stroke="#1e4fa3"
                  strokeWidth={1.2 * inv}
                />
                <line
                  x1={snapResult.point[0]}
                  y1={snapResult.point[1] - 5 * inv}
                  x2={snapResult.point[0]}
                  y2={snapResult.point[1] + 5 * inv}
                  stroke="#1e4fa3"
                  strokeWidth={1.2 * inv}
                />
              </g>
            )}
          </g>
        )}

      {/* 14. Focus Highlight Pulsing Ring */}
      {focusHighlight?.active && (
        <g style={{ pointerEvents: 'none' }}>
          <circle
            cx={focusHighlight.x}
            cy={focusHighlight.y}
            r={22 * inv}
            fill="rgba(30, 79, 163, 0.1)"
            stroke="#1e4fa3"
            strokeWidth={2.2 * inv}
          />
          <circle
            cx={focusHighlight.x}
            cy={focusHighlight.y}
            r={34 * inv}
            fill="none"
            stroke="#1e4fa3"
            strokeWidth={1.4 * inv}
            strokeDasharray={`${5 * inv} ${4 * inv}`}
            strokeOpacity={0.65}
          />
        </g>
      )}
    </g>
  );
};
