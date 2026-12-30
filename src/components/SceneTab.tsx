import React from 'react';
import {
  Camera,
  Footprints,
  Lamp,
  Moon,
  Orbit,
  RotateCcw,
  Sun,
  Sunset,
} from 'lucide-react';
import {
  ZONE_CSS_VAR,
  getPlanLevels,
  type LevelSliceMode3D,
  type WallRenderMode,
} from '../schema/plan';
import { usePlinthStore } from '../state/store';
import { polygonArea } from '../engine/geometry';
import { formatArea } from '../engine/units';

function formatSolarTime(hourFloat: number, use24h: boolean): string {
  const clamped = Math.max(0, Math.min(23.99, hourFloat));
  const totalMin = Math.round(clamped * 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  const mm = m.toString().padStart(2, '0');
  if (use24h) {
    return `${h.toString().padStart(2, '0')}:${mm}`;
  }
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${mm} ${suffix}`;
}

const WALL_MODES: ReadonlyArray<{ id: WallRenderMode; label: string }> = [
  { id: 'full', label: 'Full' },
  { id: 'cutaway', label: 'Cutaway' },
  { id: 'xray', label: 'X-Ray' },
];

const LEVEL_SLICE_MODES: ReadonlyArray<{ id: LevelSliceMode3D; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'up-to-active', label: '≤ Active' },
  { id: 'active-only', label: 'Active' },
];

export const SceneTab: React.FC = () => {
  const plan = usePlinthStore((s) => s.plan);
  const units = usePlinthStore((s) => s.units);
  const viewMode = usePlinthStore((s) => s.viewMode);
  const camera3d = usePlinthStore((s) => s.camera3d);

  const setViewMode = usePlinthStore((s) => s.setViewMode);
  const setCamera3d = usePlinthStore((s) => s.setCamera3d);
  const triggerPreset3d = usePlinthStore((s) => s.triggerPreset3d);
  const flyToRoom = usePlinthStore((s) => s.flyToRoom);
  const triggerScreenshot3d = usePlinthStore((s) => s.triggerScreenshot3d);
  const showToast = usePlinthStore((s) => s.showToast);

  const levels = getPlanLevels(plan);
  const isMultiLevel = levels.length > 1;

  const ensure3dVisible = () => {
    if (viewMode === '2d') setViewMode('split');
  };

  const SolarIcon =
    camera3d.timeOfDay >= 19
      ? Moon
      : camera3d.timeOfDay >= 17 || camera3d.timeOfDay <= 7.5
        ? Sunset
        : Sun;

  const handleSnapshot = () => {
    if (viewMode === '2d') {
      setViewMode('split');
      window.setTimeout(() => {
        triggerScreenshot3d();
      }, 450);
      showToast('Opening 3D viewport to capture snapshot.', 'info');
    } else {
      triggerScreenshot3d();
      showToast('Saved 3D snapshot PNG.', 'success');
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <section className="prop-section">
        <div className="prop-heading">
          <span>Wall Display Mode</span>
        </div>
        <div className="seg-control" role="group" aria-label="3D wall display mode">
          {WALL_MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              className={`seg-btn${camera3d.wallMode === m.id ? ' is-active' : ''}`}
              aria-pressed={camera3d.wallMode === m.id}
              onClick={() => {
                ensure3dVisible();
                setCamera3d({ wallMode: m.id });
              }}
            >
              {m.label}
            </button>
          ))}
        </div>

        {isMultiLevel && (
          <div className="field" style={{ marginTop: 4 }}>
            <span className="field-label">3D Level Slice</span>
            <div className="seg-control" role="group" aria-label="3D level slice mode">
              {LEVEL_SLICE_MODES.map((sm) => (
                <button
                  key={sm.id}
                  type="button"
                  className={`seg-btn${camera3d.levelSlice === sm.id ? ' is-active' : ''}`}
                  aria-pressed={camera3d.levelSlice === sm.id}
                  onClick={() => {
                    ensure3dVisible();
                    setCamera3d({ levelSlice: sm.id });
                  }}
                >
                  {sm.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {plan.site && (
          <div className="toggle-row" style={{ marginTop: 4 }}>
            <span className="toggle-row-label">Show Terrain</span>
            <button
              type="button"
              role="switch"
              aria-checked={camera3d.showTerrain}
              aria-label="Toggle 3D site terrain"
              className={`switch-btn${camera3d.showTerrain ? ' is-on' : ''}`}
              onClick={() => {
                ensure3dVisible();
                setCamera3d({ showTerrain: !camera3d.showTerrain });
              }}
            >
              <span className="switch-knob" />
            </button>
          </div>
        )}
      </section>

      <section className="prop-section">
        <div className="prop-heading">
          <span>Camera Mode</span>
        </div>
        <div className="seg-control" role="group" aria-label="3D camera mode">
          <button
            type="button"
            className={`seg-btn${camera3d.mode === 'orbit' ? ' is-active' : ''}`}
            aria-pressed={camera3d.mode === 'orbit'}
            onClick={() => {
              ensure3dVisible();
              setCamera3d({ mode: 'orbit' });
            }}
            style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 5 }}
          >
            <Orbit size={13} strokeWidth={1.65} />
            Orbit
          </button>
          <button
            type="button"
            className={`seg-btn${camera3d.mode === 'walk' ? ' is-active' : ''}`}
            aria-pressed={camera3d.mode === 'walk'}
            onClick={() => {
              ensure3dVisible();
              setCamera3d({ mode: 'walk' });
            }}
            style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 5 }}
          >
            <Footprints size={13} strokeWidth={1.65} />
            Walk (WASD)
          </button>
        </div>

        <div className="prop-grid-3">
          <button
            type="button"
            className="preset-btn"
            onClick={() => {
              ensure3dVisible();
              triggerPreset3d('iso');
            }}
          >
            Iso
          </button>
          <button
            type="button"
            className="preset-btn"
            onClick={() => {
              ensure3dVisible();
              triggerPreset3d('top');
            }}
          >
            Top
          </button>
          <button
            type="button"
            className="preset-btn"
            onClick={() => {
              ensure3dVisible();
              triggerPreset3d('reset');
            }}
            style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 4 }}
          >
            <RotateCcw size={11} strokeWidth={1.65} />
            Reset
          </button>
        </div>
      </section>

      <section className="prop-section">
        <div className="prop-heading">
          <span>Daylight &amp; Solar Time</span>
          <span
            className="mono"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              fontSize: 'var(--text-xs)',
              color: 'var(--accent)',
            }}
          >
            <SolarIcon size={13} strokeWidth={1.65} />
            {formatSolarTime(camera3d.timeOfDay, units === 'metric')}
          </span>
        </div>

        <input
          type="range"
          className="range-input"
          min={6}
          max={21}
          step={0.25}
          value={camera3d.timeOfDay}
          aria-label="Solar time of day"
          onChange={(e) => {
            ensure3dVisible();
            setCamera3d({ timeOfDay: Number(e.target.value) });
          }}
        />
        <div
          className="mono"
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            fontSize: '10px',
            color: 'var(--ink-muted)',
          }}
        >
          <span>{units === 'metric' ? '06:00' : '6 AM'}</span>
          <span>{units === 'metric' ? '13:30' : '1:30 PM'}</span>
          <span>{units === 'metric' ? '21:00' : '9 PM'}</span>
        </div>

        <div className="toggle-row">
          <span
            className="toggle-row-label"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <Lamp size={13} strokeWidth={1.65} color="var(--state-warn)" />
            Night Interior Lamps
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={camera3d.nightLights}
            aria-label="Toggle night interior lamps"
            className={`switch-btn${camera3d.nightLights ? ' is-on' : ''}`}
            onClick={() => {
              ensure3dVisible();
              setCamera3d({ nightLights: !camera3d.nightLights });
            }}
          >
            <span className="switch-knob" />
          </button>
        </div>
      </section>

      <section className="prop-section">
        <div className="prop-heading">
          <span>Fly to Room</span>
          <span className="panel-count">{plan.rooms.length}</span>
        </div>
        {plan.rooms.length === 0 ? (
          <div className="illustrative-note">No rooms available yet.</div>
        ) : (
          <div className="room-fly-list">
            {plan.rooms.map((room) => (
              <button
                key={room.id}
                type="button"
                className={`room-fly-btn${camera3d.focusRoomId === room.id ? ' is-active' : ''}`}
                onClick={() => flyToRoom(room.id)}
              >
                <span
                  className="zone-dot"
                  style={{ background: ZONE_CSS_VAR[room.zone] }}
                  aria-hidden="true"
                />
                <span
                  style={{
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {room.name}
                </span>
                <span className="room-fly-area">
                  {formatArea(polygonArea(room.polygon), units)}
                </span>
              </button>
            ))}
          </div>
        )}
      </section>

      <section className="prop-section">
        <button
          type="button"
          className="ui-btn ui-btn-primary ui-btn-block"
          onClick={handleSnapshot}
        >
          <Camera size={14} strokeWidth={1.65} />
          Save 3D Snapshot PNG
        </button>
      </section>
    </div>
  );
};
