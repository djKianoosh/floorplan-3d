import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Layers,
  Plus,
  Settings2,
  Trash2,
} from 'lucide-react';
import {
  getLevelShortLabel,
  getPlanLevels,
  type FloorLevel,
} from '../schema/plan';
import { formatLength, parseLengthInput } from '../engine/units';
import { usePlinthStore } from '../state/store';

function formatElevationBadge(elevationM: number, units: 'imperial' | 'metric'): string {
  const prefix = elevationM > 1e-4 ? '+' : '';
  return `${prefix}${formatLength(elevationM, units, { compact: true })}`;
}

export const LevelSwitcherBar: React.FC = () => {
  const plan = usePlinthStore((s) => s.plan);
  const activeLevelId = usePlinthStore((s) => s.activeLevelId);
  const units = usePlinthStore((s) => s.units);
  const onionSkin = usePlinthStore((s) => s.layers.onionSkin);

  const setActiveLevel = usePlinthStore((s) => s.setActiveLevel);
  const addLevel = usePlinthStore((s) => s.addLevel);
  const updateLevelMeta = usePlinthStore((s) => s.updateLevelMeta);
  const deleteLevel = usePlinthStore((s) => s.deleteLevel);
  const toggleLayer = usePlinthStore((s) => s.toggleLayer);

  const levels = getPlanLevels(plan);
  const activeLevel: FloorLevel =
    levels.find((l) => l.id === activeLevelId) ?? levels[0]!;

  const [addOpen, setAddOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [copyShell, setCopyShell] = useState(true);

  const [nameDraft, setNameDraft] = useState(activeLevel.name);
  const [elevDraft, setElevDraft] = useState(formatLength(activeLevel.elevationM, units, { compact: true }));
  const [storyDraft, setStoryDraft] = useState(formatLength(activeLevel.storyHeightM, units, { compact: true }));
  const [slabDraft, setSlabDraft] = useState(formatLength(activeLevel.slabThicknessM, units, { compact: true }));

  const barRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setNameDraft(activeLevel.name);
    setElevDraft(formatLength(activeLevel.elevationM, units, { compact: true }));
    setStoryDraft(formatLength(activeLevel.storyHeightM, units, { compact: true }));
    setSlabDraft(formatLength(activeLevel.slabThicknessM, units, { compact: true }));
  }, [activeLevel.id, activeLevel.name, activeLevel.elevationM, activeLevel.storyHeightM, activeLevel.slabThicknessM, units]);

  useEffect(() => {
    if (!addOpen && !settingsOpen) return;
    const onDown = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) {
        setAddOpen(false);
        setSettingsOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAddOpen(false);
        setSettingsOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [addOpen, settingsOpen]);

  const commitLengthField = (
    raw: string,
    field: 'elevationM' | 'storyHeightM' | 'slabThicknessM',
    min: number,
    max: number,
    fallbackM: number,
  ) => {
    const parsed = parseLengthInput(raw, units);
    if (parsed !== null && Number.isFinite(parsed)) {
      const clamped = Math.max(min, Math.min(max, parsed));
      updateLevelMeta(activeLevel.id, { [field]: Math.round(clamped * 1000) / 1000 });
    } else {
      const formatted = formatLength(fallbackM, units, { compact: true });
      if (field === 'elevationM') setElevDraft(formatted);
      else if (field === 'storyHeightM') setStoryDraft(formatted);
      else setSlabDraft(formatted);
    }
  };

  return (
    <div
      ref={barRef}
      className="level-switcher-bar"
      role="toolbar"
      aria-label="Floor levels"
    >
      <div className="level-pills-row" role="group" aria-label="Switch active level">
        {levels.map((lvl) => {
          const active = lvl.id === activeLevel.id;
          return (
            <button
              key={lvl.id}
              type="button"
              className={`level-pill-btn${active ? ' is-active' : ''}`}
              aria-pressed={active}
              title={`${lvl.name} (${formatElevationBadge(lvl.elevationM, units)})`}
              onClick={() => setActiveLevel(lvl.id)}
            >
              <span className="level-pill-code">{getLevelShortLabel(lvl)}</span>
              <span className="level-pill-elev mono">
                {formatElevationBadge(lvl.elevationM, units)}
              </span>
            </button>
          );
        })}
      </div>

      <span className="level-bar-sep" aria-hidden="true" />

      <div className="level-popover-anchor">
        <button
          type="button"
          className={`level-icon-action${addOpen ? ' is-active' : ''}`}
          aria-expanded={addOpen}
          aria-haspopup="menu"
          onClick={() => {
            setAddOpen((v) => !v);
            setSettingsOpen(false);
          }}
        >
          <Plus size={12} strokeWidth={1.9} />
          <span>Level</span>
        </button>

        {addOpen && (
          <div className="level-popover" role="menu" aria-label="Add floor level">
            <label className="site-check-row" style={{ padding: '4px 6px 6px' }}>
              <input
                type="checkbox"
                checked={copyShell}
                onChange={(e) => setCopyShell(e.target.checked)}
              />
              <span>Copy exterior walls</span>
            </label>
            <div className="menu-divider" style={{ margin: '2px 0 4px' }} />
            <button
              type="button"
              role="menuitem"
              className="menu-item"
              onClick={() => {
                addLevel('above', { copyShell });
                setAddOpen(false);
              }}
            >
              <ArrowUpFromLine size={14} strokeWidth={1.65} color="var(--accent)" />
              <span>Add Level Above</span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="menu-item"
              onClick={() => {
                addLevel('below', { copyShell });
                setAddOpen(false);
              }}
            >
              <ArrowDownToLine size={14} strokeWidth={1.65} color="var(--accent)" />
              <span>Add Level Below</span>
            </button>
          </div>
        )}
      </div>

      {levels.length > 1 && (
        <button
          type="button"
          className={`level-icon-action${onionSkin ? ' is-toggle-on' : ''}`}
          aria-pressed={onionSkin}
          aria-label="Toggle onion-skin ghost of adjacent floor"
          title="Onion-skin reference layer"
          onClick={() => toggleLayer('onionSkin')}
        >
          <Layers size={13} strokeWidth={1.65} />
        </button>
      )}

      <div className="level-popover-anchor">
        <button
          type="button"
          className={`level-icon-action${settingsOpen ? ' is-active' : ''}`}
          aria-expanded={settingsOpen}
          aria-label="Active level settings"
          title={`Settings for ${activeLevel.name}`}
          onClick={() => {
            setSettingsOpen((v) => !v);
            setAddOpen(false);
          }}
        >
          <Settings2 size={13} strokeWidth={1.65} />
        </button>

        {settingsOpen && (
          <div className="level-popover level-settings-popover" role="dialog" aria-label="Floor level settings">
            <div className="prop-heading" style={{ marginBottom: 6 }}>
              <span>{getLevelShortLabel(activeLevel)} Settings</span>
            </div>

            <label className="field">
              <span className="field-label">Level Name</span>
              <input
                type="text"
                className="field-input"
                value={nameDraft}
                aria-label="Level name"
                onChange={(e) => setNameDraft(e.target.value)}
                onBlur={() => {
                  const trimmed = nameDraft.trim();
                  if (trimmed && trimmed !== activeLevel.name) {
                    updateLevelMeta(activeLevel.id, { name: trimmed });
                  } else {
                    setNameDraft(activeLevel.name);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur();
                }}
              />
            </label>

            <div className="prop-grid-2" style={{ marginTop: 6 }}>
              <label className="field">
                <span className="field-label">Elevation</span>
                <input
                  type="text"
                  className="field-input is-mono"
                  value={elevDraft}
                  aria-label="Level elevation"
                  onChange={(e) => setElevDraft(e.target.value)}
                  onBlur={() =>
                    commitLengthField(elevDraft, 'elevationM', -15, 30, activeLevel.elevationM)
                  }
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur();
                  }}
                />
              </label>
              <label className="field">
                <span className="field-label">Story Ht</span>
                <input
                  type="text"
                  className="field-input is-mono"
                  value={storyDraft}
                  aria-label="Story height"
                  onChange={(e) => setStoryDraft(e.target.value)}
                  onBlur={() =>
                    commitLengthField(storyDraft, 'storyHeightM', 2.1, 6, activeLevel.storyHeightM)
                  }
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur();
                  }}
                />
              </label>
            </div>

            <label className="field" style={{ marginTop: 6 }}>
              <span className="field-label">Slab Thickness</span>
              <input
                type="text"
                className="field-input is-mono"
                value={slabDraft}
                aria-label="Slab thickness"
                onChange={(e) => setSlabDraft(e.target.value)}
                onBlur={() =>
                  commitLengthField(slabDraft, 'slabThicknessM', 0.1, 0.8, activeLevel.slabThicknessM)
                }
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur();
                }}
              />
            </label>

            {levels.length > 1 && (
              <div style={{ marginTop: 10, paddingTop: 8, borderTop: '1px solid var(--border-subtle)' }}>
                <button
                  type="button"
                  className="ui-btn ui-btn-danger ui-btn-block"
                  onClick={() => {
                    deleteLevel(activeLevel.id);
                    setSettingsOpen(false);
                  }}
                >
                  <Trash2 size={13} strokeWidth={1.65} />
                  Delete {getLevelShortLabel(activeLevel)}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
