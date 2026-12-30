import React from 'react';
import { Maximize2, Minus, Plus } from 'lucide-react';
import type { DraftingTool, LayerVisibility } from '../schema/plan';
import { usePlinthStore } from '../state/store';
import { planBounds } from '../engine/geometry';
import { formatLength } from '../engine/units';

const TOOL_HINTS: Record<DraftingTool, string> = {
  select: 'Click to select · Drag furniture or wall endpoints · Space + drag to pan',
  wall: 'Click points to chain walls · Double-click or Esc to finish · Shift locks axis',
  'room-box': 'Drag diagonally to create an enclosed room with shared walls',
  door: 'Hover a wall and click to insert a hinged door',
  window: 'Hover a wall and click to insert an exterior window',
  stair: 'Click to place a stair run · Edit rise/run & IRC check in Inspector',
  void: 'Drag diagonally to cut a stairwell or double-height slab void',
  measure: 'Drag between two points to pin a dimension line',
  split: 'Click a wall to split it, or click an opening/fixture to remove it',
  'site-pad': 'Drag the building footprint to position it on the site parcel',
};

const LAYER_ITEMS: ReadonlyArray<{
  key: keyof LayerVisibility;
  label: string;
}> = [
  { key: 'grid', label: 'Grid' },
  { key: 'dimensions', label: 'Dims' },
  { key: 'roomLabels', label: 'Rooms' },
  { key: 'zones', label: 'Zones' },
  { key: 'furniture', label: 'Furn' },
  { key: 'clearances', label: 'Clearance' },
  { key: 'structuralHighlight', label: 'Struct' },
  { key: 'site', label: 'Site' },
  { key: 'contours', label: 'Topo' },
  { key: 'onionSkin', label: 'Onion' },
];

export const StatusBar: React.FC = () => {
  const plan = usePlinthStore((s) => s.plan);
  const units = usePlinthStore((s) => s.units);
  const activeTool = usePlinthStore((s) => s.activeTool);
  const cursorWorldM = usePlinthStore((s) => s.cursorWorldM);
  const layers = usePlinthStore((s) => s.layers);
  const zoom2d = usePlinthStore((s) => s.zoom2d);
  const toggleLayer = usePlinthStore((s) => s.toggleLayer);
  const focus2d = usePlinthStore((s) => s.focus2d);
  const triggerFit2d = usePlinthStore((s) => s.triggerFit2d);

  const zoomPct = Math.round(zoom2d * 100);

  const handleZoomStep = (factor: number) => {
    const b = planBounds(plan);
    const cx = b.minX + b.width / 2;
    const cy = b.minY + b.height / 2;
    const nextZoom = Math.max(0.25, Math.min(6.25, zoom2d * factor));
    focus2d(cx, cy, nextZoom);
  };

  const handleResetZoom = () => {
    const b = planBounds(plan);
    focus2d(b.minX + b.width / 2, b.minY + b.height / 2, 1);
  };

  return (
    <footer className="statusbar" aria-label="Drafting status bar">
      <div className="status-left">
        <span className="status-coords" aria-live="off">
          {cursorWorldM
            ? `X: ${formatLength(cursorWorldM[0], units)}  Y: ${formatLength(cursorWorldM[1], units)}`
            : `X: —  Y: —`}
        </span>
        <span className="status-sep" aria-hidden="true" />
        <span className="status-tool-hint">{TOOL_HINTS[activeTool]}</span>
      </div>

      <div className="status-right">
        <div className="layer-pills" role="group" aria-label="Layer visibility toggles">
          {LAYER_ITEMS.map((item) => {
            const on = layers[item.key];
            return (
              <button
                key={item.key}
                type="button"
                className={`layer-pill${on ? ' is-on' : ''}`}
                aria-pressed={on}
                onClick={() => toggleLayer(item.key)}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        <span className="status-sep" aria-hidden="true" />

        <div className="zoom-group" role="group" aria-label="2D zoom controls">
          <button
            type="button"
            className="zoom-btn"
            onClick={() => handleZoomStep(0.8)}
            aria-label="Zoom out"
            title="Zoom out"
          >
            <Minus size={12} strokeWidth={1.65} />
          </button>
          <button
            type="button"
            className="zoom-btn"
            style={{ minWidth: 46 }}
            onClick={handleResetZoom}
            aria-label={`Zoom ${zoomPct} percent, click to reset to 100 percent`}
            title="Reset zoom to 100%"
          >
            {zoomPct}%
          </button>
          <button
            type="button"
            className="zoom-btn"
            onClick={() => handleZoomStep(1.25)}
            aria-label="Zoom in"
            title="Zoom in"
          >
            <Plus size={12} strokeWidth={1.65} />
          </button>
          <button
            type="button"
            className="zoom-btn"
            onClick={triggerFit2d}
            aria-label="Fit floorplan to view"
            title="Fit to view (F)"
            style={{ gap: 3, padding: '0 7px' }}
          >
            <Maximize2 size={11} strokeWidth={1.65} />
            <span>Fit</span>
          </button>
        </div>
      </div>
    </footer>
  );
};
