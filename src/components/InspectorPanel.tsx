import React, { useEffect, useMemo, useState } from 'react';
import {
  Box,
  Copy,
  FlipHorizontal2,
  Info,
  Mountain,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import {
  FURNITURE_SWATCH_COLORS,
  getFurnitureSpec,
} from '../catalog/furniture';
import { FLOOR_MATERIALS } from '../catalog/materials';
import {
  OPENING_KINDS,
  OPENING_SWINGS,
  ROOM_ZONES,
  STAIR_SHAPES,
  ZONE_CSS_VAR,
  ZONE_LABELS,
  type FloorMaterialSpec,
  type FloorVoid,
  type FurnitureItem,
  type Opening,
  type OpeningKind,
  type OpeningSwing,
  type RightPanelTab,
  type Room,
  type StairRun,
  type StairShape,
  type UnitSystem,
  type WallSegment,
} from '../schema/plan';
import { usePlinthStore } from '../state/store';
import { auditFloorplan } from '../engine/audit';
import { polygonArea, segmentLength } from '../engine/geometry';
import {
  formatArea,
  formatLength,
  parseLengthInput,
} from '../engine/units';
import { AuditTab } from './AuditTab';
import { SceneTab } from './SceneTab';
import { ScheduleTab } from './ScheduleTab';
import { SiteTab } from './SiteTab';

interface DimInputProps {
  valueM: number;
  units: UnitSystem;
  compact?: boolean;
  minM?: number;
  maxM?: number;
  ariaLabel: string;
  onCommitM: (nextM: number) => void;
}

const DimInput: React.FC<DimInputProps> = ({
  valueM,
  units,
  compact,
  minM = -200,
  maxM = 200,
  ariaLabel,
  onCommitM,
}) => {
  const formatted = formatLength(valueM, units, compact ? { compact: true } : undefined);
  const [draft, setDraft] = useState(formatted);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) setDraft(formatted);
  }, [formatted, focused]);

  const commit = () => {
    const parsed = parseLengthInput(draft, units);
    if (parsed !== null && Number.isFinite(parsed)) {
      const clamped = Math.max(minM, Math.min(maxM, parsed));
      onCommitM(clamped);
    } else {
      setDraft(formatted);
    }
  };

  return (
    <input
      type="text"
      className="field-input is-mono"
      value={draft}
      aria-label={ariaLabel}
      onFocus={() => setFocused(true)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        setFocused(false);
        commit();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.currentTarget.blur();
        } else if (e.key === 'Escape') {
          setDraft(formatted);
          e.currentTarget.blur();
        }
      }}
    />
  );
};

function materialSwatchBackground(mat: FloorMaterialSpec): React.CSSProperties {
  switch (mat.pattern) {
    case 'plank-h':
      return {
        backgroundColor: mat.baseHex,
        backgroundImage: `repeating-linear-gradient(0deg, transparent, transparent 5px, ${mat.accentHex} 5px, ${mat.accentHex} 6px)`,
      };
    case 'deck':
      return {
        backgroundColor: mat.baseHex,
        backgroundImage: `repeating-linear-gradient(0deg, transparent, transparent 4px, ${mat.accentHex} 4px, ${mat.accentHex} 5.5px)`,
      };
    case 'tile-grid':
      return {
        backgroundColor: mat.baseHex,
        backgroundImage: `linear-gradient(to right, ${mat.accentHex} 1px, transparent 1px), linear-gradient(to bottom, ${mat.accentHex} 1px, transparent 1px)`,
        backgroundSize: '10px 10px',
      };
    case 'herringbone':
      return {
        backgroundColor: mat.baseHex,
        backgroundImage: `repeating-linear-gradient(45deg, transparent, transparent 5px, ${mat.accentHex} 5px, ${mat.accentHex} 6px), repeating-linear-gradient(-45deg, transparent, transparent 5px, ${mat.accentHex} 5px, ${mat.accentHex} 6px)`,
      };
    case 'speckle':
      return {
        backgroundColor: mat.baseHex,
        backgroundImage: `radial-gradient(${mat.accentHex} 1.1px, transparent 1.1px), radial-gradient(${mat.accentHex} 0.9px, transparent 0.9px)`,
        backgroundSize: '9px 9px',
        backgroundPosition: '0 0, 4px 4px',
      };
    case 'slate':
      return {
        backgroundColor: mat.baseHex,
        backgroundImage: `linear-gradient(135deg, ${mat.baseHex} 0%, ${mat.accentHex} 100%)`,
      };
    case 'weave':
      return {
        backgroundColor: mat.baseHex,
        backgroundImage: `repeating-linear-gradient(90deg, transparent, transparent 3px, ${mat.accentHex} 3px, ${mat.accentHex} 4px)`,
      };
    default:
      return {
        backgroundColor: mat.baseHex,
      };
  }
}

const OPENING_KIND_LABELS: Record<OpeningKind, string> = {
  door: 'Hinged Door',
  window: 'Window',
  'sliding-door': 'Sliding Door',
  archway: 'Archway',
};

const SWING_LABELS: Record<OpeningSwing, string> = {
  'left-in': 'Left In',
  'right-in': 'Right In',
  'left-out': 'Left Out',
  'right-out': 'Right Out',
  double: 'Double',
  none: 'None',
};

function flipSwingValue(swing: OpeningSwing): OpeningSwing {
  switch (swing) {
    case 'left-in':
      return 'right-in';
    case 'right-in':
      return 'left-in';
    case 'left-out':
      return 'right-out';
    case 'right-out':
      return 'left-out';
    default:
      return swing;
  }
}

const STAIR_SHAPE_LABELS: Record<StairShape, string> = {
  straight: 'Straight Run',
  'l-turn': 'L-Turn Landing',
  'u-turn': 'U-Turn Return',
};

const TABS: ReadonlyArray<{ id: RightPanelTab; label: string }> = [
  { id: 'site', label: 'Site' },
  { id: 'properties', label: 'Props' },
  { id: 'schedule', label: 'Takeoff' },
  { id: 'audit', label: 'Audit' },
  { id: 'scene', label: '3D' },
];

export const InspectorPanel: React.FC = () => {
  const plan = usePlinthStore((s) => s.plan);
  const units = usePlinthStore((s) => s.units);
  const selection = usePlinthStore((s) => s.selection);
  const activeTab = usePlinthStore((s) => s.ui.rightPanelTab);

  const setUI = usePlinthStore((s) => s.setUI);
  const updateMeta = usePlinthStore((s) => s.updateMeta);
  const updateWall = usePlinthStore((s) => s.updateWall);
  const deleteWall = usePlinthStore((s) => s.deleteWall);
  const updateOpening = usePlinthStore((s) => s.updateOpening);
  const deleteOpening = usePlinthStore((s) => s.deleteOpening);
  const updateRoom = usePlinthStore((s) => s.updateRoom);
  const updateFurniture = usePlinthStore((s) => s.updateFurniture);
  const duplicateFurniture = usePlinthStore((s) => s.duplicateFurniture);
  const deleteFurniture = usePlinthStore((s) => s.deleteFurniture);
  const updateStair = usePlinthStore((s) => s.updateStair);
  const deleteStair = usePlinthStore((s) => s.deleteStair);
  const updateVoid = usePlinthStore((s) => s.updateVoid);
  const deleteVoid = usePlinthStore((s) => s.deleteVoid);
  const deleteMeasurement = usePlinthStore((s) => s.deleteMeasurement);
  const snapshotHistory = usePlinthStore((s) => s.snapshotHistory);
  const flyToRoom = usePlinthStore((s) => s.flyToRoom);

  const auditCounts = useMemo(() => {
    const findings = auditFloorplan(plan, units);
    let errors = 0;
    let warnings = 0;
    for (const f of findings) {
      if (f.severity === 'error') errors += 1;
      else if (f.severity === 'warning') warnings += 1;
    }
    return { errors, warnings };
  }, [plan, units]);

  const selectedWall: WallSegment | undefined =
    selection?.kind === 'wall'
      ? plan.walls.find((w) => w.id === selection.id)
      : undefined;
  const selectedOpening: Opening | undefined =
    selection?.kind === 'opening'
      ? plan.openings.find((o) => o.id === selection.id)
      : undefined;
  const selectedRoom: Room | undefined =
    selection?.kind === 'room'
      ? plan.rooms.find((r) => r.id === selection.id)
      : undefined;
  const selectedFurniture: FurnitureItem | undefined =
    selection?.kind === 'furniture'
      ? plan.furniture.find((f) => f.id === selection.id)
      : undefined;
  const selectedStair: StairRun | undefined =
    selection?.kind === 'stair'
      ? (plan.stairs ?? []).find((st) => st.id === selection.id)
      : undefined;
  const selectedVoid: FloorVoid | undefined =
    selection?.kind === 'void'
      ? (plan.voids ?? []).find((v) => v.id === selection.id)
      : undefined;
  const selectedMeasurement =
    selection?.kind === 'measurement'
      ? (plan.measurements ?? []).find((m) => m.id === selection.id)
      : undefined;

  const thicknessPresets =
    units === 'imperial'
      ? [
          { label: '4.5"', m: 0.1143 },
          { label: '6"', m: 0.1524 },
          { label: '8"', m: 0.2032 },
        ]
      : [
          { label: '120mm', m: 0.12 },
          { label: '150mm', m: 0.15 },
          { label: '200mm', m: 0.2 },
        ];

  const gridPresets =
    units === 'imperial'
      ? [
          { label: '8"', m: 0.2032 },
          { label: '16"', m: 0.4064 },
          { label: '24"', m: 0.6096 },
        ]
      : [
          { label: '100', m: 0.1 },
          { label: '250', m: 0.25 },
          { label: '300', m: 0.3 },
          { label: '500', m: 0.5 },
        ];

  const renderWallProps = (wall: WallSegment) => {
    const len = segmentLength(wall.start, wall.end);
    const handleSetLength = (nextLen: number) => {
      if (len < 1e-4) return;
      const dx = (wall.end[0] - wall.start[0]) / len;
      const dy = (wall.end[1] - wall.start[1]) / len;
      const safeLen = Math.max(0.2, nextLen);
      updateWall(wall.id, {
        end: [
          Math.round((wall.start[0] + dx * safeLen) * 1000) / 1000,
          Math.round((wall.start[1] + dy * safeLen) * 1000) / 1000,
        ],
      });
    };

    return (
      <>
        <section className="prop-section">
          <div className="prop-heading">
            <span>Wall Segment</span>
            <span className="prop-subtitle mono">{wall.id.slice(0, 12)}</span>
          </div>

          <div className="prop-grid-2">
            <label className="field">
              <span className="field-label">Length</span>
              <DimInput
                valueM={len}
                units={units}
                minM={0.2}
                maxM={80}
                ariaLabel="Wall length"
                onCommitM={handleSetLength}
              />
            </label>
            <label className="field">
              <span className="field-label">Thickness</span>
              <DimInput
                valueM={wall.thicknessM}
                units={units}
                compact
                minM={0.05}
                maxM={0.8}
                ariaLabel="Wall thickness"
                onCommitM={(val) => updateWall(wall.id, { thicknessM: val })}
              />
            </label>
          </div>

          <div className="preset-row">
            {thicknessPresets.map((p) => {
              const active = Math.abs(wall.thicknessM - p.m) < 0.012;
              return (
                <button
                  key={p.label}
                  type="button"
                  className={`preset-btn${active ? ' is-active' : ''}`}
                  onClick={() => updateWall(wall.id, { thicknessM: p.m })}
                >
                  {p.label}
                </button>
              );
            })}
          </div>

          <label className="field">
            <span className="field-label">Base Elevation (Optional)</span>
            <DimInput
              valueM={wall.baseElevationM ?? 0}
              units={units}
              compact
              minM={-10}
              maxM={20}
              ariaLabel="Wall base elevation"
              onCommitM={(val) =>
                updateWall(wall.id, {
                  baseElevationM: Math.abs(val) < 1e-4 ? undefined : val,
                })
              }
            />
          </label>
        </section>

        <section className="prop-section">
          <div className="prop-heading">
            <span>Assembly Role</span>
          </div>
          <div className="toggle-row">
            <span className="toggle-row-label">Structural / Load-Bearing</span>
            <button
              type="button"
              role="switch"
              aria-checked={wall.structural}
              aria-label="Structural wall"
              className={`switch-btn${wall.structural ? ' is-on' : ''}`}
              onClick={() => updateWall(wall.id, { structural: !wall.structural })}
            >
              <span className="switch-knob" />
            </button>
          </div>
          <div className="toggle-row">
            <span className="toggle-row-label">Exterior Envelope</span>
            <button
              type="button"
              role="switch"
              aria-checked={wall.exterior}
              aria-label="Exterior wall"
              className={`switch-btn${wall.exterior ? ' is-on' : ''}`}
              onClick={() => updateWall(wall.id, { exterior: !wall.exterior })}
            >
              <span className="switch-knob" />
            </button>
          </div>
        </section>

        <div className="danger-zone">
          <button
            type="button"
            className="ui-btn ui-btn-danger ui-btn-block"
            onClick={() => deleteWall(wall.id)}
          >
            <Trash2 size={14} strokeWidth={1.65} />
            Delete Wall
          </button>
        </div>
      </>
    );
  };

  const renderOpeningProps = (op: Opening) => {
    const canOpen = op.kind === 'door' || op.kind === 'sliding-door';
    const canFlip =
      op.swing === 'left-in' ||
      op.swing === 'right-in' ||
      op.swing === 'left-out' ||
      op.swing === 'right-out';

    return (
      <>
        <section className="prop-section">
          <div className="prop-heading">
            <span>Opening</span>
            <span className="prop-subtitle mono">{op.id.slice(0, 12)}</span>
          </div>

          <label className="field">
            <span className="field-label">Type</span>
            <select
              className="field-select"
              value={op.kind}
              aria-label="Opening type"
              onChange={(e) => {
                const nextKind = e.target.value as OpeningKind;
                updateOpening(op.id, {
                  kind: nextKind,
                  sillHeightM: nextKind === 'window' ? 0.9 : 0,
                  swing: nextKind === 'door' ? 'right-in' : 'none',
                  openRatio: nextKind === 'archway' ? 1 : nextKind === 'window' ? 0 : op.openRatio,
                });
              }}
            >
              {OPENING_KINDS.map((k) => (
                <option key={k} value={k}>
                  {OPENING_KIND_LABELS[k]}
                </option>
              ))}
            </select>
          </label>

          <div className="prop-grid-3">
            <label className="field">
              <span className="field-label">Width</span>
              <DimInput
                valueM={op.widthM}
                units={units}
                compact
                minM={0.3}
                maxM={8}
                ariaLabel="Opening width"
                onCommitM={(v) => updateOpening(op.id, { widthM: v })}
              />
            </label>
            <label className="field">
              <span className="field-label">Height</span>
              <DimInput
                valueM={op.heightM}
                units={units}
                compact
                minM={0.3}
                maxM={4.5}
                ariaLabel="Opening height"
                onCommitM={(v) => updateOpening(op.id, { heightM: v })}
              />
            </label>
            <label className="field">
              <span className="field-label">Sill</span>
              <DimInput
                valueM={op.sillHeightM}
                units={units}
                compact
                minM={0}
                maxM={3.5}
                ariaLabel="Opening sill height"
                onCommitM={(v) => updateOpening(op.id, { sillHeightM: v })}
              />
            </label>
          </div>
        </section>

        <section className="prop-section">
          <div className="prop-heading">
            <span>Operation &amp; Swing</span>
          </div>

          <label className="field">
            <span className="field-label">Swing Direction</span>
            <select
              className="field-select"
              value={op.swing}
              aria-label="Door swing direction"
              onChange={(e) =>
                updateOpening(op.id, { swing: e.target.value as OpeningSwing })
              }
            >
              {OPENING_SWINGS.map((sw) => (
                <option key={sw} value={sw}>
                  {SWING_LABELS[sw]}
                </option>
              ))}
            </select>
          </label>

          {canFlip && (
            <button
              type="button"
              className="ui-btn ui-btn-block"
              onClick={() => updateOpening(op.id, { swing: flipSwingValue(op.swing) })}
            >
              <FlipHorizontal2 size={14} strokeWidth={1.65} />
              Flip Swing
            </button>
          )}

          {canOpen && (
            <label className="field">
              <span className="field-label">
                <span>Open Ratio</span>
                <span className="mono">{Math.round(op.openRatio * 100)}%</span>
              </span>
              <input
                type="range"
                className="range-input"
                min={0}
                max={1}
                step={0.02}
                value={op.openRatio}
                aria-label="Opening open ratio"
                onPointerDown={snapshotHistory}
                onChange={(e) =>
                  updateOpening(op.id, { openRatio: Number(e.target.value) }, false)
                }
                onPointerUp={(e) =>
                  updateOpening(
                    op.id,
                    { openRatio: Number((e.target as HTMLInputElement).value) },
                    false,
                  )
                }
              />
            </label>
          )}
        </section>

        <div className="danger-zone">
          <button
            type="button"
            className="ui-btn ui-btn-danger ui-btn-block"
            onClick={() => deleteOpening(op.id)}
          >
            <Trash2 size={14} strokeWidth={1.65} />
            Delete Opening
          </button>
        </div>
      </>
    );
  };

  const renderRoomProps = (room: Room) => {
    const area = polygonArea(room.polygon);
    const fflPresets =
      units === 'imperial'
        ? [
            { label: '0"', m: 0 },
            { label: '-2"', m: -0.0508 },
            { label: '-4"', m: -0.1016 },
          ]
        : [
            { label: '0 mm', m: 0 },
            { label: '-50 mm', m: -0.05 },
            { label: '-100 mm', m: -0.1 },
          ];

    return (
      <>
        <section className="prop-section">
          <div className="prop-heading">
            <span>Room</span>
            <span className="mono" style={{ fontSize: 'var(--text-xs)', color: 'var(--accent)' }}>
              {formatArea(area, units)}
            </span>
          </div>

          <label className="field">
            <span className="field-label">Name</span>
            <input
              type="text"
              className="field-input"
              value={room.name}
              aria-label="Room name"
              onChange={(e) => updateRoom(room.id, { name: e.target.value })}
            />
          </label>

          <div className="field">
            <span className="field-label">Architectural Zone</span>
            <div className="zone-grid" role="group" aria-label="Room zone">
              {ROOM_ZONES.map((z) => {
                const active = room.zone === z;
                return (
                  <button
                    key={z}
                    type="button"
                    aria-pressed={active}
                    className={`zone-chip${active ? ' is-active' : ''}`}
                    onClick={() => updateRoom(room.id, { zone: z })}
                  >
                    <span
                      className="zone-dot"
                      style={{ background: ZONE_CSS_VAR[z] }}
                      aria-hidden="true"
                    />
                    {ZONE_LABELS[z]}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        <section className="prop-section">
          <div className="prop-heading">
            <span>Floor Finish</span>
          </div>
          <div className="material-grid" role="group" aria-label="Floor material">
            {FLOOR_MATERIALS.map((mat) => {
              const active = room.floorMaterial === mat.id;
              return (
                <button
                  key={mat.id}
                  type="button"
                  aria-pressed={active}
                  title={mat.name}
                  className={`material-card${active ? ' is-active' : ''}`}
                  onClick={() => updateRoom(room.id, { floorMaterial: mat.id })}
                >
                  <span
                    className="material-swatch"
                    style={materialSwatchBackground(mat)}
                    aria-hidden="true"
                  />
                  <span className="material-label">{mat.shortName}</span>
                </button>
              );
            })}
          </div>
        </section>

        <section className="prop-section">
          <div className="prop-heading">
            <span>Elevation (FFL Offset)</span>
          </div>
          <DimInput
            valueM={room.fflOffsetM}
            units={units}
            compact
            minM={-1.5}
            maxM={3}
            ariaLabel="Finished floor level offset"
            onCommitM={(v) => updateRoom(room.id, { fflOffsetM: v })}
          />
          <div className="preset-row">
            {fflPresets.map((p) => (
              <button
                key={p.label}
                type="button"
                className={`preset-btn${Math.abs(room.fflOffsetM - p.m) < 0.008 ? ' is-active' : ''}`}
                onClick={() => updateRoom(room.id, { fflOffsetM: p.m })}
              >
                {p.label}
              </button>
            ))}
          </div>
        </section>

        <section className="prop-section">
          <button
            type="button"
            className="ui-btn ui-btn-primary ui-btn-block"
            onClick={() => flyToRoom(room.id)}
          >
            <Box size={14} strokeWidth={1.65} />
            Fly to in 3D
          </button>
        </section>
      </>
    );
  };

  const renderFurnitureProps = (item: FurnitureItem) => {
    const spec = getFurnitureSpec(item.catalogId);
    const activeColor = (item.color ?? spec.defaultColor).toLowerCase();

    return (
      <>
        <section className="prop-section">
          <div className="prop-heading">
            <span>Fixture</span>
            <span className="prop-subtitle">{spec.name}</span>
          </div>

          <label className="field">
            <span className="field-label">Custom Label</span>
            <input
              type="text"
              className="field-input"
              value={item.label ?? ''}
              placeholder={spec.name}
              aria-label="Furniture custom label"
              onChange={(e) =>
                updateFurniture(item.id, {
                  label: e.target.value || undefined,
                })
              }
            />
          </label>

          <div className="prop-grid-2">
            <label className="field">
              <span className="field-label">Position X</span>
              <DimInput
                valueM={item.x}
                units={units}
                ariaLabel="Furniture X position"
                onCommitM={(v) => updateFurniture(item.id, { x: v })}
              />
            </label>
            <label className="field">
              <span className="field-label">Position Y</span>
              <DimInput
                valueM={item.y}
                units={units}
                ariaLabel="Furniture Y position"
                onCommitM={(v) => updateFurniture(item.id, { y: v })}
              />
            </label>
          </div>

          <div className="prop-grid-3">
            <label className="field">
              <span className="field-label">W</span>
              <DimInput
                valueM={item.widthM}
                units={units}
                compact
                minM={0.15}
                maxM={12}
                ariaLabel="Furniture width"
                onCommitM={(v) => updateFurniture(item.id, { widthM: v })}
              />
            </label>
            <label className="field">
              <span className="field-label">D</span>
              <DimInput
                valueM={item.depthM}
                units={units}
                compact
                minM={0.15}
                maxM={12}
                ariaLabel="Furniture depth"
                onCommitM={(v) => updateFurniture(item.id, { depthM: v })}
              />
            </label>
            <label className="field">
              <span className="field-label">H</span>
              <DimInput
                valueM={item.heightM}
                units={units}
                compact
                minM={0.02}
                maxM={4.5}
                ariaLabel="Furniture height"
                onCommitM={(v) => updateFurniture(item.id, { heightM: v })}
              />
            </label>
          </div>
        </section>

        <section className="prop-section">
          <div className="prop-heading">
            <span>Rotation</span>
            <span className="mono" style={{ fontSize: 'var(--text-xs)', color: 'var(--accent)' }}>
              {Math.round(item.rotationDeg)}°
            </span>
          </div>
          <input
            type="range"
            className="range-input"
            min={-180}
            max={180}
            step={5}
            value={item.rotationDeg}
            aria-label="Furniture rotation degrees"
            onPointerDown={snapshotHistory}
            onChange={(e) =>
              updateFurniture(item.id, { rotationDeg: Number(e.target.value) }, false)
            }
          />
          <div className="prop-grid-3">
            <button
              type="button"
              className="preset-btn"
              onClick={() =>
                updateFurniture(item.id, {
                  rotationDeg: ((item.rotationDeg - 90 + 540) % 360) - 180,
                })
              }
            >
              -90°
            </button>
            <button
              type="button"
              className="preset-btn"
              onClick={() => updateFurniture(item.id, { rotationDeg: 0 })}
              style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 3 }}
            >
              <RotateCcw size={11} strokeWidth={1.65} />
              0°
            </button>
            <button
              type="button"
              className="preset-btn"
              onClick={() =>
                updateFurniture(item.id, {
                  rotationDeg: ((item.rotationDeg + 90 + 540) % 360) - 180,
                })
              }
            >
              +90°
            </button>
          </div>
        </section>

        <section className="prop-section">
          <div className="prop-heading">
            <span>Finish Color</span>
          </div>
          <div className="swatch-row" role="group" aria-label="Furniture color swatches">
            {FURNITURE_SWATCH_COLORS.map((hex) => (
              <button
                key={hex}
                type="button"
                className={`color-swatch-btn${activeColor === hex ? ' is-active' : ''}`}
                style={{ backgroundColor: hex }}
                aria-label={`Color ${hex}`}
                aria-pressed={activeColor === hex}
                onClick={() => updateFurniture(item.id, { color: hex })}
              />
            ))}
          </div>
        </section>

        <div className="danger-zone">
          <button
            type="button"
            className="ui-btn"
            style={{ flex: 1 }}
            onClick={() => duplicateFurniture(item.id)}
          >
            <Copy size={13} strokeWidth={1.65} />
            Duplicate
          </button>
          <button
            type="button"
            className="ui-btn ui-btn-danger"
            style={{ flex: 1 }}
            onClick={() => deleteFurniture(item.id)}
          >
            <Trash2 size={13} strokeWidth={1.65} />
            Delete
          </button>
        </div>
      </>
    );
  };

  const renderStairProps = (stair: StairRun) => {
    const riserCount = Math.max(2, stair.riserCount);
    const treadCount = Math.max(1, riserCount - 1);
    const riserHeightM = stair.riseM / riserCount;
    const treadDepthM = stair.runLengthM / treadCount;
    const riserIn = riserHeightM / 0.0254;
    const treadIn = treadDepthM / 0.0254;
    const ircOk = riserIn <= 7.75 && treadIn >= 10.0;

    return (
      <>
        <section className="prop-section">
          <div className="prop-heading">
            <span>Stair Run</span>
            <span className={`badge-inline ${ircOk ? 'is-pass' : 'is-warn'}`}>
              {ircOk ? 'IRC OK' : 'Check Rise/Run'}
            </span>
          </div>

          <label className="field">
            <span className="field-label">Geometry</span>
            <select
              className="field-select"
              value={stair.shape}
              aria-label="Stair shape"
              onChange={(e) =>
                updateStair(stair.id, { shape: e.target.value as StairShape })
              }
            >
              {STAIR_SHAPES.map((sh) => (
                <option key={sh} value={sh}>
                  {STAIR_SHAPE_LABELS[sh]}
                </option>
              ))}
            </select>
          </label>

          <div className="prop-grid-2">
            <label className="field">
              <span className="field-label">Width</span>
              <DimInput
                valueM={stair.widthM}
                units={units}
                compact
                minM={0.7}
                maxM={4}
                ariaLabel="Stair width"
                onCommitM={(v) => updateStair(stair.id, { widthM: v })}
              />
            </label>
            <label className="field">
              <span className="field-label">Total Run</span>
              <DimInput
                valueM={stair.runLengthM}
                units={units}
                compact
                minM={1.0}
                maxM={12}
                ariaLabel="Stair run length"
                onCommitM={(v) => updateStair(stair.id, { runLengthM: v })}
              />
            </label>
            <label className="field">
              <span className="field-label">Total Rise</span>
              <DimInput
                valueM={stair.riseM}
                units={units}
                compact
                minM={0.3}
                maxM={6}
                ariaLabel="Stair total rise"
                onCommitM={(v) => updateStair(stair.id, { riseM: v })}
              />
            </label>
            <label className="field">
              <span className="field-label">Risers</span>
              <input
                type="number"
                className="field-input is-mono"
                min={2}
                max={36}
                step={1}
                value={stair.riserCount}
                aria-label="Stair riser count"
                onChange={(e) => {
                  const n = Math.round(Number(e.target.value));
                  if (Number.isFinite(n)) {
                    updateStair(stair.id, { riserCount: Math.max(2, Math.min(36, n)) });
                  }
                }}
              />
            </label>
          </div>

          <div className="prop-grid-2">
            <div className="stat-tile">
              <div className="stat-tile-label">Riser Ht (max 7.75")</div>
              <div className="stat-tile-value" style={{ fontSize: 'var(--text-sm)' }}>
                {units === 'imperial'
                  ? `${riserIn.toFixed(2)}"`
                  : `${Math.round(riserHeightM * 1000)} mm`}
              </div>
            </div>
            <div className="stat-tile">
              <div className="stat-tile-label">Tread Depth (min 10")</div>
              <div className="stat-tile-value" style={{ fontSize: 'var(--text-sm)' }}>
                {units === 'imperial'
                  ? `${treadIn.toFixed(2)}"`
                  : `${Math.round(treadDepthM * 1000)} mm`}
              </div>
            </div>
          </div>
        </section>

        <section className="prop-section">
          <div className="prop-heading">
            <span>Rotation</span>
            <span className="mono" style={{ fontSize: 'var(--text-xs)', color: 'var(--accent)' }}>
              {Math.round(stair.rotationDeg)}°
            </span>
          </div>
          <input
            type="range"
            className="range-input"
            min={-180}
            max={180}
            step={15}
            value={stair.rotationDeg}
            aria-label="Stair rotation degrees"
            onPointerDown={snapshotHistory}
            onChange={(e) =>
              updateStair(stair.id, { rotationDeg: Number(e.target.value) }, false)
            }
          />
          <div className="prop-grid-3">
            <button
              type="button"
              className="preset-btn"
              onClick={() =>
                updateStair(stair.id, {
                  rotationDeg: ((stair.rotationDeg - 90 + 540) % 360) - 180,
                })
              }
            >
              -90°
            </button>
            <button
              type="button"
              className="preset-btn"
              onClick={() => updateStair(stair.id, { rotationDeg: 0 })}
            >
              0°
            </button>
            <button
              type="button"
              className="preset-btn"
              onClick={() =>
                updateStair(stair.id, {
                  rotationDeg: ((stair.rotationDeg + 90 + 540) % 360) - 180,
                })
              }
            >
              +90°
            </button>
          </div>
        </section>

        <div className="danger-zone">
          <button
            type="button"
            className="ui-btn ui-btn-danger ui-btn-block"
            onClick={() => deleteStair(stair.id)}
          >
            <Trash2 size={14} strokeWidth={1.65} />
            Delete Stair
          </button>
        </div>
      </>
    );
  };

  const renderVoidProps = (fv: FloorVoid) => {
    const area = polygonArea(fv.polygon);
    return (
      <>
        <section className="prop-section">
          <div className="prop-heading">
            <span>Slab Void / Opening</span>
            <span className="mono" style={{ fontSize: 'var(--text-xs)', color: 'var(--accent)' }}>
              {formatArea(area, units)}
            </span>
          </div>
          <label className="field">
            <span className="field-label">Name</span>
            <input
              type="text"
              className="field-input"
              value={fv.name ?? ''}
              placeholder="Stairwell / Double-Height Void"
              aria-label="Slab void name"
              onChange={(e) =>
                updateVoid(fv.id, { name: e.target.value || undefined })
              }
            />
          </label>
          <div className="illustrative-note">
            Cuts an opening through the active level floor slab so stairs or double-height spaces read accurately in 3D.
          </div>
        </section>

        <div className="danger-zone">
          <button
            type="button"
            className="ui-btn ui-btn-danger ui-btn-block"
            onClick={() => deleteVoid(fv.id)}
          >
            <Trash2 size={14} strokeWidth={1.65} />
            Delete Void
          </button>
        </div>
      </>
    );
  };

  const renderSitePadProps = () => (
    <section className="prop-section">
      <div className="prop-heading">
        <span>Building Pad Placement</span>
      </div>
      <div className="illustrative-note">
        Drag the building footprint on the 2D canvas to reposition it relative to parcel setbacks, or open the Site tab for exact offsets, rotation, and cut/fill balancing.
      </div>
      <button
        type="button"
        className="ui-btn ui-btn-primary ui-btn-block"
        onClick={() => setUI({ rightPanelTab: 'site' })}
      >
        <Mountain size={14} strokeWidth={1.65} />
        Open Site Controls
      </button>
    </section>
  );

  const renderPlanSettings = () => {
    const src = plan.meta.source;
    const isAgentSource = src?.kind === 'agent-import' || src?.kind === 'agent-cli';

    return (
      <>
        <section className="prop-section">
          <div className="prop-heading">
            <span>Plan Settings</span>
          </div>

          <label className="field">
            <span className="field-label">Plan Name</span>
            <input
              type="text"
              className="field-input"
              value={plan.meta.name}
              aria-label="Plan name"
              onChange={(e) => updateMeta({ name: e.target.value })}
            />
          </label>

          <label className="field">
            <span className="field-label">Description</span>
            <textarea
              className="field-textarea"
              value={plan.meta.description ?? ''}
              aria-label="Plan description"
              onChange={(e) => updateMeta({ description: e.target.value })}
            />
          </label>

          <label className="field">
            <span className="field-label">Ceiling Height</span>
            <DimInput
              valueM={plan.meta.ceilingHeightM}
              units={units}
              minM={2.1}
              maxM={6}
              ariaLabel="Ceiling height"
              onCommitM={(v) => updateMeta({ ceilingHeightM: v })}
            />
          </label>

          <div className="field">
            <span className="field-label">Structural Grid Module</span>
            <div className="preset-row">
              {gridPresets.map((g) => {
                const active = Math.abs(plan.meta.gridModuleM - g.m) < 0.015;
                return (
                  <button
                    key={g.label}
                    type="button"
                    className={`preset-btn${active ? ' is-active' : ''}`}
                    onClick={() => updateMeta({ gridModuleM: g.m })}
                  >
                    {g.label}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        <section className="prop-section">
          <div className="prop-heading">
            <span>Blueprint Entities</span>
          </div>
          <div className="stat-grid">
            <div className="stat-tile">
              <div className="stat-tile-label">Walls</div>
              <div className="stat-tile-value">{plan.walls.length}</div>
            </div>
            <div className="stat-tile">
              <div className="stat-tile-label">Rooms</div>
              <div className="stat-tile-value">{plan.rooms.length}</div>
            </div>
            <div className="stat-tile">
              <div className="stat-tile-label">Openings</div>
              <div className="stat-tile-value">{plan.openings.length}</div>
            </div>
            <div className="stat-tile">
              <div className="stat-tile-label">Furniture</div>
              <div className="stat-tile-value">{plan.furniture.length}</div>
            </div>
          </div>
        </section>

        {isAgentSource && src && (
          <section className="prop-section">
            <div className="source-box">
              <div className="source-box-head">
                <Info size={13} strokeWidth={1.65} color="var(--accent)" />
                <span>
                  Imported via {src.kind === 'agent-cli' ? 'Agent CLI' : 'Agent Studio'}
                </span>
              </div>
              {src.model && (
                <div className="mono" style={{ fontSize: 10.5 }}>
                  Model: {src.model}
                </div>
              )}
              {src.notes && src.notes.length > 0 && (
                <ul style={{ margin: '2px 0 0', paddingLeft: 16 }}>
                  {src.notes.slice(0, 4).map((note, idx) => (
                    <li key={idx}>{note}</li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        )}

        <div className="illustrative-note">
          Select any wall, door, window, room, or fixture on the drafting bed to edit its exact dimensions and finishes.
        </div>
      </>
    );
  };

  return (
    <aside className="inspector-panel" aria-label="Properties and analysis inspector">
      <div className="panel-header">
        <h2 className="panel-title">Inspector</h2>
        <button
          type="button"
          className="panel-close-btn"
          aria-label="Close inspector panel"
          onClick={() => setUI({ rightPanelOpen: false })}
        >
          <X size={15} strokeWidth={1.65} />
        </button>
      </div>

      <div className="inspector-tabs" role="tablist" aria-label="Inspector sections">
        {TABS.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              className={`inspector-tab${active ? ' is-active' : ''}`}
              onClick={() => setUI({ rightPanelTab: tab.id })}
            >
              <span>{tab.label}</span>
              {tab.id === 'audit' && auditCounts.errors > 0 && (
                <span className="tab-pill is-error" aria-label={`${auditCounts.errors} errors`}>
                  {auditCounts.errors}
                </span>
              )}
              {tab.id === 'audit' &&
                auditCounts.errors === 0 &&
                auditCounts.warnings > 0 && (
                  <span className="tab-pill is-warn" aria-label={`${auditCounts.warnings} warnings`}>
                    {auditCounts.warnings}
                  </span>
                )}
            </button>
          );
        })}
      </div>

      <div className="panel-scroll">
        {activeTab === 'site' && <SiteTab />}

        {activeTab === 'properties' && (
          <>
            {selectedWall
              ? renderWallProps(selectedWall)
              : selectedOpening
                ? renderOpeningProps(selectedOpening)
                : selectedRoom
                  ? renderRoomProps(selectedRoom)
                  : selectedFurniture
                    ? renderFurnitureProps(selectedFurniture)
                    : selectedStair
                      ? renderStairProps(selectedStair)
                      : selectedVoid
                        ? renderVoidProps(selectedVoid)
                        : selection?.kind === 'site-pad'
                          ? renderSitePadProps()
                          : selectedMeasurement
                            ? (
                                <>
                                  <section className="prop-section">
                                    <div className="prop-heading">
                                      <span>Measurement</span>
                                    </div>
                                    <div className="field">
                                      <span className="field-label">Pinned Distance</span>
                                      <div className="field-readout">
                                        {formatLength(
                                          segmentLength(
                                            selectedMeasurement.start,
                                            selectedMeasurement.end,
                                          ),
                                          units,
                                        )}
                                      </div>
                                    </div>
                                  </section>
                                  <div className="danger-zone">
                                    <button
                                      type="button"
                                      className="ui-btn ui-btn-danger ui-btn-block"
                                      onClick={() => deleteMeasurement(selectedMeasurement.id)}
                                    >
                                      <Trash2 size={14} strokeWidth={1.65} />
                                      Delete Measurement
                                    </button>
                                  </div>
                                </>
                              )
                            : renderPlanSettings()}
          </>
        )}

        {activeTab === 'schedule' && <ScheduleTab />}
        {activeTab === 'audit' && <AuditTab />}
        {activeTab === 'scene' && <SceneTab />}
      </div>
    </aside>
  );
};
