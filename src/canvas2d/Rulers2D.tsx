import React, { useMemo } from 'react';
import {
  ZONE_CSS_VAR,
  type BuildingPlacement,
  type Point2D,
  type Room,
  type UnitSystem,
  type WallSegment,
} from '../schema/plan';
import { polygonBounds } from '../engine/geometry';
import { transformPlanToSite } from '../engine/sitePlacement';
import { formatShortLength, FT_TO_M } from '../engine/units';

export const RULER_SIZE = 26;

export interface Rulers2DProps {
  width: number;
  height: number;
  panX: number;
  panY: number;
  pxPerM: number;
  units: UnitSystem;
  cursorWorldM: Point2D | null;
  rooms: Room[];
  walls: WallSegment[];
  placement?: BuildingPlacement;
}

const IDENTITY_PLACEMENT: BuildingPlacement = {
  offsetX: 0,
  offsetY: 0,
  rotationDeg: 0,
  padElevationM: 0,
};

const METRIC_STEPS = [0.1, 0.25, 0.5, 1, 2, 5, 10, 20, 50, 100];
const IMPERIAL_STEPS_FT = [0.5, 1, 2, 4, 8, 16, 32, 64, 128, 256];

function chooseMajorStepM(pxPerM: number, units: UnitSystem): { stepM: number; minorDivs: number } {
  const targetPx = 88;
  if (units === 'imperial') {
    for (const ft of IMPERIAL_STEPS_FT) {
      const m = ft * FT_TO_M;
      if (m * pxPerM >= targetPx) {
        return { stepM: m, minorDivs: ft >= 2 ? 4 : 2 };
      }
    }
    return { stepM: 256 * FT_TO_M, minorDivs: 4 };
  }

  for (const m of METRIC_STEPS) {
    if (m * pxPerM >= targetPx) {
      return { stepM: m, minorDivs: m === 0.25 ? 5 : 4 };
    }
  }
  return { stepM: 100, minorDivs: 5 };
}

function clusterWallPositions(
  walls: WallSegment[],
  axis: 'x' | 'y',
  placement: BuildingPlacement,
): Array<{ pos: number; structural: boolean }> {
  const map = new Map<number, boolean>();
  const hasTransform =
    placement.offsetX !== 0 || placement.offsetY !== 0 || placement.rotationDeg !== 0;
  for (const w of walls) {
    const start = hasTransform ? transformPlanToSite(w.start, placement) : w.start;
    const end = hasTransform ? transformPlanToSite(w.end, placement) : w.end;
    const isVert = Math.abs(start[0] - end[0]) < 0.04;
    const isHoriz = Math.abs(start[1] - end[1]) < 0.04;
    if (axis === 'x' && isVert) {
      const key = Math.round(start[0] * 100) / 100;
      map.set(key, (map.get(key) ?? false) || w.structural);
    } else if (axis === 'y' && isHoriz) {
      const key = Math.round(start[1] * 100) / 100;
      map.set(key, (map.get(key) ?? false) || w.structural);
    }
  }
  return Array.from(map.entries()).map(([pos, structural]) => ({ pos, structural }));
}

export const Rulers2D: React.FC<Rulers2DProps> = React.memo(
  ({
    width,
    height,
    panX,
    panY,
    pxPerM,
    units,
    cursorWorldM,
    rooms,
    walls,
    placement = IDENTITY_PLACEMENT,
  }) => {
    const topW = Math.max(0, width - RULER_SIZE);
    const leftH = Math.max(0, height - RULER_SIZE);

    const { stepM, minorDivs } = useMemo(
      () => chooseMajorStepM(pxPerM, units),
      [pxPerM, units],
    );

    const topTicks = useMemo(() => {
      if (topW <= 0 || pxPerM <= 0) return [];
      const minW = (0 - panX) / pxPerM;
      const maxW = (width - panX) / pxPerM;
      const minorStep = stepM / minorDivs;
      const startIdx = Math.floor(minW / minorStep) - 1;
      const endIdx = Math.ceil(maxW / minorStep) + 1;
      const items: Array<{ sx: number; major: boolean; label?: string }> = [];
      for (let i = startIdx; i <= endIdx && items.length < 400; i++) {
        const worldX = i * minorStep;
        const sx = panX + worldX * pxPerM - RULER_SIZE;
        if (sx < -2 || sx > topW + 2) continue;
        const major = ((i % minorDivs) + minorDivs) % minorDivs === 0;
        items.push({
          sx,
          major,
          label: major ? formatShortLength(worldX, units) : undefined,
        });
      }
      return items;
    }, [topW, panX, pxPerM, width, stepM, minorDivs, units]);

    const leftTicks = useMemo(() => {
      if (leftH <= 0 || pxPerM <= 0) return [];
      const minW = (0 - panY) / pxPerM;
      const maxW = (height - panY) / pxPerM;
      const minorStep = stepM / minorDivs;
      const startIdx = Math.floor(minW / minorStep) - 1;
      const endIdx = Math.ceil(maxW / minorStep) + 1;
      const items: Array<{ sy: number; major: boolean; label?: string }> = [];
      for (let i = startIdx; i <= endIdx && items.length < 400; i++) {
        const worldY = i * minorStep;
        const sy = panY + worldY * pxPerM - RULER_SIZE;
        if (sy < -2 || sy > leftH + 2) continue;
        const major = ((i % minorDivs) + minorDivs) % minorDivs === 0;
        items.push({
          sy,
          major,
          label: major ? formatShortLength(worldY, units) : undefined,
        });
      }
      return items;
    }, [leftH, panY, pxPerM, height, stepM, minorDivs, units]);

    const wallPinsX = useMemo(
      () => clusterWallPositions(walls, 'x', placement),
      [walls, placement],
    );
    const wallPinsY = useMemo(
      () => clusterWallPositions(walls, 'y', placement),
      [walls, placement],
    );

    const roomSpans = useMemo(() => {
      const hasTransform =
        placement.offsetX !== 0 || placement.offsetY !== 0 || placement.rotationDeg !== 0;
      return rooms.map((room, idx) => {
        const poly = hasTransform
          ? room.polygon.map((pt) => transformPlanToSite(pt, placement))
          : room.polygon;
        const b = polygonBounds(poly);
        return {
          id: room.id,
          index: idx + 1,
          zone: room.zone,
          color: ZONE_CSS_VAR[room.zone],
          x1: panX + b.minX * pxPerM - RULER_SIZE,
          x2: panX + b.maxX * pxPerM - RULER_SIZE,
          y1: panY + b.minY * pxPerM - RULER_SIZE,
          y2: panY + b.maxY * pxPerM - RULER_SIZE,
        };
      });
    }, [rooms, panX, panY, pxPerM, placement]);

    const cursorTopX = cursorWorldM ? panX + cursorWorldM[0] * pxPerM - RULER_SIZE : null;
    const cursorLeftY = cursorWorldM ? panY + cursorWorldM[1] * pxPerM - RULER_SIZE : null;

    return (
      <div
        style={{
          position: 'absolute',
          inset: 0,
          pointerEvents: 'none',
          zIndex: 4,
        }}
      >
        {/* Top-left corner unit badge */}
        <div
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            width: RULER_SIZE,
            height: RULER_SIZE,
            background: 'var(--ruler-bg)',
            borderRight: '1px solid var(--ruler-border)',
            borderBottom: '1px solid var(--ruler-border)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontFamily: 'var(--font-mono)',
            fontSize: '9px',
            fontWeight: 600,
            color: 'var(--ink-secondary)',
            letterSpacing: '0.03em',
          }}
        >
          {units === 'imperial' ? 'FT' : 'M'}
        </div>

        {/* Top Horizontal Ruler */}
        <svg
          width={topW}
          height={RULER_SIZE}
          style={{
            position: 'absolute',
            top: 0,
            left: RULER_SIZE,
            background: 'var(--ruler-bg)',
            borderBottom: '1px solid var(--ruler-border)',
            display: 'block',
          }}
        >
          {/* Zone span bars & index pills */}
          {roomSpans.map((rs) => {
            const w = rs.x2 - rs.x1;
            if (rs.x2 < 0 || rs.x1 > topW || w < 8) return null;
            const cx = (Math.max(0, rs.x1) + Math.min(topW, rs.x2)) / 2;
            return (
              <g key={`rx-${rs.id}`}>
                <line
                  x1={rs.x1}
                  y1={RULER_SIZE - 2}
                  x2={rs.x2}
                  y2={RULER_SIZE - 2}
                  stroke={rs.color}
                  strokeWidth={2.5}
                  strokeOpacity={0.65}
                />
                {w >= 34 && (
                  <g transform={`translate(${cx}, 6)`}>
                    <rect
                      x={-9}
                      y={-5}
                      width={18}
                      height={10}
                      rx={2}
                      fill="var(--panel-bg)"
                      stroke={rs.color}
                      strokeWidth={0.9}
                    />
                    <text
                      x={0}
                      y={3}
                      textAnchor="middle"
                      fontFamily="var(--font-mono)"
                      fontSize="7.5"
                      fontWeight="600"
                      fill={rs.color}
                    >
                      {rs.index}
                    </text>
                  </g>
                )}
              </g>
            );
          })}

          {/* Wall-span structural projection ticks */}
          {wallPinsX.map((pin, idx) => {
            const sx = panX + pin.pos * pxPerM - RULER_SIZE;
            if (sx < 0 || sx > topW) return null;
            return (
              <line
                key={`wx-${idx}`}
                x1={sx}
                y1={RULER_SIZE - (pin.structural ? 8 : 5)}
                x2={sx}
                y2={RULER_SIZE}
                stroke={pin.structural ? 'var(--accent)' : 'var(--ink-muted)'}
                strokeWidth={pin.structural ? 1.4 : 0.9}
              />
            );
          })}

          {/* Scale ticks */}
          {topTicks.map((t, idx) => (
            <g key={`tt-${idx}`}>
              <line
                x1={t.sx}
                y1={t.major ? RULER_SIZE - 10 : RULER_SIZE - 5}
                x2={t.sx}
                y2={RULER_SIZE}
                stroke="var(--ruler-border)"
                strokeWidth={t.major ? 1 : 0.75}
              />
              {t.label && (
                <text
                  x={t.sx + 3}
                  y={11}
                  fontFamily="var(--font-mono)"
                  fontSize="9"
                  fill="var(--ruler-text)"
                >
                  {t.label}
                </text>
              )}
            </g>
          ))}

          {/* Live cursor hairline */}
          {cursorTopX !== null && cursorTopX >= 0 && cursorTopX <= topW && (
            <g>
              <line
                x1={cursorTopX}
                y1={0}
                x2={cursorTopX}
                y2={RULER_SIZE}
                stroke="var(--accent)"
                strokeWidth={1.3}
              />
              <polygon
                points={`${cursorTopX - 3.5},0 ${cursorTopX + 3.5},0 ${cursorTopX},5`}
                fill="var(--accent)"
              />
            </g>
          )}
        </svg>

        {/* Left Vertical Ruler */}
        <svg
          width={RULER_SIZE}
          height={leftH}
          style={{
            position: 'absolute',
            top: RULER_SIZE,
            left: 0,
            background: 'var(--ruler-bg)',
            borderRight: '1px solid var(--ruler-border)',
            display: 'block',
          }}
        >
          {/* Zone span bars */}
          {roomSpans.map((rs) => {
            const h = rs.y2 - rs.y1;
            if (rs.y2 < 0 || rs.y1 > leftH || h < 8) return null;
            const cy = (Math.max(0, rs.y1) + Math.min(leftH, rs.y2)) / 2;
            return (
              <g key={`ry-${rs.id}`}>
                <line
                  x1={RULER_SIZE - 2}
                  y1={rs.y1}
                  x2={RULER_SIZE - 2}
                  y2={rs.y2}
                  stroke={rs.color}
                  strokeWidth={2.5}
                  strokeOpacity={0.65}
                />
                {h >= 34 && (
                  <g transform={`translate(6, ${cy})`}>
                    <rect
                      x={-5}
                      y={-7}
                      width={10}
                      height={14}
                      rx={2}
                      fill="var(--panel-bg)"
                      stroke={rs.color}
                      strokeWidth={0.9}
                    />
                    <text
                      x={0}
                      y={3}
                      textAnchor="middle"
                      fontFamily="var(--font-mono)"
                      fontSize="7.5"
                      fontWeight="600"
                      fill={rs.color}
                    >
                      {rs.index}
                    </text>
                  </g>
                )}
              </g>
            );
          })}

          {/* Wall-span structural projection ticks */}
          {wallPinsY.map((pin, idx) => {
            const sy = panY + pin.pos * pxPerM - RULER_SIZE;
            if (sy < 0 || sy > leftH) return null;
            return (
              <line
                key={`wy-${idx}`}
                x1={RULER_SIZE - (pin.structural ? 8 : 5)}
                y1={sy}
                x2={RULER_SIZE}
                y2={sy}
                stroke={pin.structural ? 'var(--accent)' : 'var(--ink-muted)'}
                strokeWidth={pin.structural ? 1.4 : 0.9}
              />
            );
          })}

          {/* Scale ticks */}
          {leftTicks.map((t, idx) => (
            <g key={`lt-${idx}`}>
              <line
                x1={t.major ? RULER_SIZE - 10 : RULER_SIZE - 5}
                y1={t.sy}
                x2={RULER_SIZE}
                y2={t.sy}
                stroke="var(--ruler-border)"
                strokeWidth={t.major ? 1 : 0.75}
              />
              {t.label && (
                <text
                  x={11}
                  y={t.sy - 3}
                  fontFamily="var(--font-mono)"
                  fontSize="9"
                  fill="var(--ruler-text)"
                  transform={`rotate(-90, 11, ${t.sy - 3})`}
                >
                  {t.label}
                </text>
              )}
            </g>
          ))}

          {/* Live cursor hairline */}
          {cursorLeftY !== null && cursorLeftY >= 0 && cursorLeftY <= leftH && (
            <g>
              <line
                x1={0}
                y1={cursorLeftY}
                x2={RULER_SIZE}
                y2={cursorLeftY}
                stroke="var(--accent)"
                strokeWidth={1.3}
              />
              <polygon
                points={`0,${cursorLeftY - 3.5} 0,${cursorLeftY + 3.5} 5,${cursorLeftY}`}
                fill="var(--accent)"
              />
            </g>
          )}
        </svg>
      </div>
    );
  },
);

Rulers2D.displayName = 'Rulers2D';
