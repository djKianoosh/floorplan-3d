import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FileText,
  Maximize2,
  Move,
  Scale,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  computeBuildableEnvelope,
  generatePlaygroundSite,
} from '../engine/terrain';
import {
  analyzeCutFill,
  suggestOptimalPlacement,
} from '../engine/sitePlacement';
import {
  generateProgressivePlanOnSite,
  type ProgressiveProgram,
} from '../engine/progressiveGenerator';
import {
  formatArea,
  formatLength,
  parseLengthInput,
} from '../engine/units';
import type { SitePresetId, SiteSetbacks, UnitSystem } from '../schema/plan';
import { usePlinthStore } from '../state/store';

const M3_TO_YD3 = 1.30795062;

const PLAYGROUND_PRESETS: ReadonlyArray<{
  id: SitePresetId;
  label: string;
  meta: string;
}> = [
  { id: 'flat-lot', label: 'Flat Lot', meta: '1.5% grade' },
  { id: 'gentle-hillside', label: 'Gentle Hillside', meta: '12% grade' },
  { id: 'coastal-bluff', label: 'Coastal Bluff', meta: '22% + buffer' },
  { id: 'terraced-ridge', label: 'Terraced Ridge', meta: '16% oblique' },
];

function bearingToCompass(deg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const norm = ((deg % 360) + 360) % 360;
  return dirs[Math.round(norm / 45) % 8] ?? 'N';
}

function formatVolume(m3: number, units: UnitSystem): string {
  if (!Number.isFinite(m3)) return units === 'imperial' ? '0 yd³' : '0 m³';
  if (units === 'imperial') {
    return `${Math.round(m3 * M3_TO_YD3).toLocaleString('en-US')} yd³`;
  }
  return `${Math.round(m3).toLocaleString('en-US')} m³`;
}

interface SiteDimInputProps {
  valueM: number;
  units: UnitSystem;
  minM?: number;
  maxM?: number;
  ariaLabel: string;
  onCommitM: (nextM: number) => void;
}

const SiteDimInput: React.FC<SiteDimInputProps> = ({
  valueM,
  units,
  minM = -500,
  maxM = 500,
  ariaLabel,
  onCommitM,
}) => {
  const formatted = formatLength(valueM, units, { compact: true });
  const [draft, setDraft] = useState(formatted);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) setDraft(formatted);
  }, [formatted, focused]);

  const commit = () => {
    const parsed = parseLengthInput(draft, units);
    if (parsed !== null && Number.isFinite(parsed)) {
      onCommitM(Math.max(minM, Math.min(maxM, parsed)));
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
        if (e.key === 'Enter') e.currentTarget.blur();
        else if (e.key === 'Escape') {
          setDraft(formatted);
          e.currentTarget.blur();
        }
      }}
    />
  );
};

export const SiteTab: React.FC = () => {
  const plan = usePlinthStore((s) => s.plan);
  const units = usePlinthStore((s) => s.units);
  const viewMode = usePlinthStore((s) => s.viewMode);
  const activeTool = usePlinthStore((s) => s.activeTool);

  const setSite = usePlinthStore((s) => s.setSite);
  const updateSiteSetbacks = usePlinthStore((s) => s.updateSiteSetbacks);
  const updateSitePlacement = usePlinthStore((s) => s.updateSitePlacement);
  const commitPlan = usePlinthStore((s) => s.commitPlan);
  const setActiveTool = usePlinthStore((s) => s.setActiveTool);
  const setViewMode = usePlinthStore((s) => s.setViewMode);
  const setUI = usePlinthStore((s) => s.setUI);
  const triggerFit2d = usePlinthStore((s) => s.triggerFit2d);
  const snapshotHistory = usePlinthStore((s) => s.snapshotHistory);
  const showToast = usePlinthStore((s) => s.showToast);

  const site = plan.site;

  // Progressive layout generator controls
  const [bedrooms, setBedrooms] = useState(2);
  const [bathrooms, setBathrooms] = useState(2);
  const [stories, setStories] = useState<1 | 2>(1);
  const [includeWalkout, setIncludeWalkout] = useState(false);
  const [includeTerrace, setIncludeTerrace] = useState(true);
  const [includeResilience, setIncludeResilience] = useState(false);

  // Live playground slope & bearing sliders synced softly to current site
  const [slopeDraft, setSlopeDraft] = useState<number>(site?.stats.avgSlopePct ?? 12);
  const [bearingDraft, setBearingDraft] = useState<number>(
    site?.stats.downhillBearingDeg ?? 180,
  );

  useEffect(() => {
    if (!site || site.sourceKind !== 'playground') return;
    setSlopeDraft(Math.round(site.stats.avgSlopePct * 2) / 2);
    setBearingDraft(Math.round(site.stats.downhillBearingDeg));
  }, [site?.id, site?.presetId, site?.sourceKind]);

  const cutFill = useMemo(() => {
    if (!site) return null;
    return analyzeCutFill(plan, site);
  }, [plan, site]);

  const handleLoadPreset = (presetId: SitePresetId) => {
    const rawSite = generatePlaygroundSite(presetId);
    const hasBuilding = plan.walls.length > 0 || plan.rooms.length > 0;
    const nextSite = hasBuilding
      ? { ...rawSite, placement: suggestOptimalPlacement(plan, rawSite) }
      : rawSite;
    setSite(nextSite);
    setSlopeDraft(Math.round(nextSite.stats.avgSlopePct * 2) / 2);
    setBearingDraft(Math.round(nextSite.stats.downhillBearingDeg));
    showToast(`Loaded "${nextSite.name}" terrain.`, 'success');
  };

  const applyPlaygroundAdjust = (slopePct: number, slopeBearingDeg: number, commit: boolean) => {
    if (!site || site.sourceKind !== 'playground' || !site.presetId) return;
    const regenerated = generatePlaygroundSite(site.presetId, {
      slopePct,
      slopeBearingDeg,
      name: site.name,
    });
    const nextBuildable = computeBuildableEnvelope(
      regenerated.parcelPolygon,
      site.setbacks,
      regenerated.stats.downhillBearingDeg,
    );
    const baseUpdated = {
      ...regenerated,
      id: site.id,
      setbacks: { ...site.setbacks },
      buildablePolygon: nextBuildable,
      placement: { ...site.placement },
    };
    const hasBuilding = plan.walls.length > 0 || plan.rooms.length > 0;
    const updatedSite = hasBuilding
      ? {
          ...baseUpdated,
          placement: {
            ...baseUpdated.placement,
            padElevationM: analyzeCutFill(plan, baseUpdated).recommendedPadElevationM,
          },
        }
      : baseUpdated;
    if (commit) {
      setSite(updatedSite);
    } else {
      usePlinthStore.getState().updatePlanSilent((draft) => ({
        ...draft,
        site: updatedSite,
      }));
    }
  };

  const handleSetbackChange = (key: keyof SiteSetbacks, valueM: number) => {
    if (!site) return;
    const nextSetbacks: SiteSetbacks = { ...site.setbacks, [key]: Math.max(0, valueM) };
    const nextBuildable = computeBuildableEnvelope(
      site.parcelPolygon,
      nextSetbacks,
      site.stats.downhillBearingDeg,
    );
    updateSiteSetbacks(nextSetbacks, nextBuildable);
  };

  const handleAutoFit = () => {
    if (!site) return;
    const optimal = suggestOptimalPlacement(plan, site);
    updateSitePlacement(optimal, true);
    triggerFit2d();
    showToast('Centered footprint inside buildable envelope.', 'success');
  };

  const handleSeatOnGrade = () => {
    if (!site || !cutFill) return;
    updateSitePlacement({ padElevationM: cutFill.recommendedPadElevationM }, true);
    showToast(
      `Seated pad on grade at ${formatLength(cutFill.recommendedPadElevationM, units)}.`,
      'success',
    );
  };

  const handleBalanceCutFill = () => {
    if (!site || !cutFill) return;
    updateSitePlacement({ padElevationM: cutFill.balancedPadElevationM }, true);
    showToast(
      `Balanced pad elevation to ${formatLength(cutFill.balancedPadElevationM, units)}.`,
      'success',
    );
  };

  const handleMovePadTool = () => {
    if (!site) return;
    setActiveTool('site-pad');
    if (viewMode === '3d') setViewMode('split');
    showToast('Drag the building footprint in 2D to position it on the site.', 'info');
  };

  const handleGenerateLayout = () => {
    const targetSite = site ?? generatePlaygroundSite('gentle-hillside');
    const program: ProgressiveProgram = {
      bedrooms,
      bathrooms,
      stories: includeWalkout ? 2 : stories,
      includeWalkout,
      includeTerrace,
      includeResilience,
    };
    const generated = generateProgressivePlanOnSite(targetSite, program, units);
    generated.meta.id = plan.meta.id;
    commitPlan(generated, { pushHistory: true });
    triggerFit2d();
    const levelNote =
      generated.levels && generated.levels.length > 1
        ? `${generated.levels.length} levels`
        : '1 level';
    showToast(
      `Generated ${bedrooms}BR / ${bathrooms}BA (${levelNote}) on "${targetSite.name}". Cmd/Ctrl+Z to undo.`,
      'success',
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Stage 1: Topography Source */}
      <section className="prop-section">
        <div className="prop-heading">
          <span>Topography Source</span>
          {site && (
            <button
              type="button"
              className="site-clear-link"
              onClick={() => {
                setSite(undefined);
                showToast('Removed site topography from plan.', 'info');
              }}
            >
              <Trash2 size={11} strokeWidth={1.65} />
              Remove
            </button>
          )}
        </div>

        <button
          type="button"
          className="ui-btn ui-btn-primary ui-btn-block"
          onClick={() => setUI({ topoDialogOpen: true })}
        >
          <Upload size={14} strokeWidth={1.65} />
          Import .dwg / .dxf Survey
        </button>

        <div className="field">
          <span className="field-label">Playground Terrains</span>
          <div className="site-preset-grid">
            {PLAYGROUND_PRESETS.map((preset) => {
              const active =
                site?.sourceKind === 'playground' && site.presetId === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  className={`site-preset-btn${active ? ' is-active' : ''}`}
                  aria-pressed={active}
                  onClick={() => handleLoadPreset(preset.id)}
                >
                  <span className="site-preset-title">{preset.label}</span>
                  <span className="site-preset-meta mono">{preset.meta}</span>
                </button>
              );
            })}
          </div>
        </div>

        {site && (
          <>
            <div className="stat-grid">
              <div className="stat-tile">
                <div className="stat-tile-label">Area</div>
                <div className="stat-tile-value" style={{ fontSize: 'var(--text-sm)' }}>
                  {formatArea(site.stats.areaSqm, units)}
                </div>
              </div>
              <div className="stat-tile">
                <div className="stat-tile-label">Relief</div>
                <div className="stat-tile-value" style={{ fontSize: 'var(--text-sm)' }}>
                  {formatLength(site.stats.reliefM, units)}
                </div>
              </div>
              <div className="stat-tile">
                <div className="stat-tile-label">Avg Slope</div>
                <div className="stat-tile-value" style={{ fontSize: 'var(--text-sm)' }}>
                  {site.stats.avgSlopePct.toFixed(1)}%
                </div>
              </div>
              <div className="stat-tile">
                <div className="stat-tile-label">Downhill</div>
                <div className="stat-tile-value" style={{ fontSize: 'var(--text-sm)' }}>
                  {Math.round(site.stats.downhillBearingDeg)}° {bearingToCompass(site.stats.downhillBearingDeg)}
                </div>
              </div>
            </div>

            {site.sourceKind === 'playground' && site.presetId && (
              <div className="site-slider-stack">
                <label className="field">
                  <span className="field-label">
                    <span>Slope Grade</span>
                    <span className="mono">{slopeDraft.toFixed(1)}%</span>
                  </span>
                  <input
                    type="range"
                    className="range-input"
                    min={0}
                    max={40}
                    step={0.5}
                    value={slopeDraft}
                    aria-label="Playground terrain slope percent"
                    onPointerDown={snapshotHistory}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setSlopeDraft(val);
                      applyPlaygroundAdjust(val, bearingDraft, false);
                    }}
                    onPointerUp={(e) => {
                      const val = Number((e.target as HTMLInputElement).value);
                      applyPlaygroundAdjust(val, bearingDraft, true);
                    }}
                  />
                </label>

                <label className="field">
                  <span className="field-label">
                    <span>Downhill Bearing</span>
                    <span className="mono">
                      {Math.round(bearingDraft)}° {bearingToCompass(bearingDraft)}
                    </span>
                  </span>
                  <input
                    type="range"
                    className="range-input"
                    min={0}
                    max={355}
                    step={5}
                    value={bearingDraft}
                    aria-label="Playground downhill bearing degrees"
                    onPointerDown={snapshotHistory}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setBearingDraft(val);
                      applyPlaygroundAdjust(slopeDraft, val, false);
                    }}
                    onPointerUp={(e) => {
                      const val = Number((e.target as HTMLInputElement).value);
                      applyPlaygroundAdjust(slopeDraft, val, true);
                    }}
                  />
                </label>
              </div>
            )}
          </>
        )}
      </section>

      {/* Stage 2: Setbacks & Pad Placement */}
      {site && cutFill && (
        <section className="prop-section">
          <div className="prop-heading">
            <span>Setbacks &amp; Pad Placement</span>
          </div>

          <div className="prop-grid-2">
            <label className="field">
              <span className="field-label">Front</span>
              <SiteDimInput
                valueM={site.setbacks.frontM}
                units={units}
                minM={0}
                maxM={50}
                ariaLabel="Front setback"
                onCommitM={(v) => handleSetbackChange('frontM', v)}
              />
            </label>
            <label className="field">
              <span className="field-label">Rear</span>
              <SiteDimInput
                valueM={site.setbacks.rearM}
                units={units}
                minM={0}
                maxM={50}
                ariaLabel="Rear setback"
                onCommitM={(v) => handleSetbackChange('rearM', v)}
              />
            </label>
            <label className="field">
              <span className="field-label">Left</span>
              <SiteDimInput
                valueM={site.setbacks.sideLeftM}
                units={units}
                minM={0}
                maxM={50}
                ariaLabel="Left side setback"
                onCommitM={(v) => handleSetbackChange('sideLeftM', v)}
              />
            </label>
            <label className="field">
              <span className="field-label">Right</span>
              <SiteDimInput
                valueM={site.setbacks.sideRightM}
                units={units}
                minM={0}
                maxM={50}
                ariaLabel="Right side setback"
                onCommitM={(v) => handleSetbackChange('sideRightM', v)}
              />
            </label>
          </div>

          <label className="field">
            <span className="field-label">Cliff / Coastal Buffer</span>
            <SiteDimInput
              valueM={site.setbacks.cliffBufferM}
              units={units}
              minM={0}
              maxM={50}
              ariaLabel="Cliff buffer setback"
              onCommitM={(v) => handleSetbackChange('cliffBufferM', v)}
            />
          </label>

          <div className="prop-grid-2">
            <label className="field">
              <span className="field-label">Offset X</span>
              <SiteDimInput
                valueM={site.placement.offsetX}
                units={units}
                minM={-1000}
                maxM={1000}
                ariaLabel="Pad offset X"
                onCommitM={(v) => updateSitePlacement({ offsetX: v }, true)}
              />
            </label>
            <label className="field">
              <span className="field-label">Offset Y</span>
              <SiteDimInput
                valueM={site.placement.offsetY}
                units={units}
                minM={-1000}
                maxM={1000}
                ariaLabel="Pad offset Y"
                onCommitM={(v) => updateSitePlacement({ offsetY: v }, true)}
              />
            </label>
            <label className="field">
              <span className="field-label">Rotation (°)</span>
              <input
                type="number"
                className="field-input is-mono"
                min={-180}
                max={180}
                step={1}
                value={Math.round(site.placement.rotationDeg)}
                aria-label="Building rotation degrees"
                onChange={(e) => {
                  const n = Number(e.target.value);
                  if (Number.isFinite(n)) {
                    updateSitePlacement({ rotationDeg: Math.max(-180, Math.min(180, n)) }, true);
                  }
                }}
              />
            </label>
            <label className="field">
              <span className="field-label">Pad Elev (Datum)</span>
              <SiteDimInput
                valueM={site.placement.padElevationM}
                units={units}
                minM={-100}
                maxM={200}
                ariaLabel="Pad elevation relative to datum"
                onCommitM={(v) => updateSitePlacement({ padElevationM: v }, true)}
              />
            </label>
          </div>

          <div className="site-action-row">
            <button
              type="button"
              className={`ui-btn${activeTool === 'site-pad' ? ' ui-btn-primary' : ''}`}
              onClick={handleMovePadTool}
              title="Activate Move Pad tool (P)"
            >
              <Move size={13} strokeWidth={1.65} />
              Move Pad (P)
            </button>
            <button
              type="button"
              className="ui-btn"
              onClick={handleAutoFit}
              title="Center footprint inside buildable envelope"
            >
              <Maximize2 size={13} strokeWidth={1.65} />
              Auto-Fit
            </button>
          </div>
          <div className="site-action-row">
            <button
              type="button"
              className="ui-btn"
              onClick={handleSeatOnGrade}
              title="Set pad elevation cleanly above grade (or daylighting walk-out level)"
            >
              <CheckCircle2 size={13} strokeWidth={1.65} />
              Seat on Grade
            </button>
            <button
              type="button"
              className="ui-btn"
              onClick={handleBalanceCutFill}
              title="Match average cut and fill earthworks datum"
            >
              <Scale size={13} strokeWidth={1.65} />
              Balance Cut/Fill
            </button>
          </div>

          <div className="site-analysis-card">
            <div className="site-badge-row">
              {cutFill.setbackViolations.length === 0 ? (
                <span className="badge-inline is-pass">
                  <CheckCircle2 size={11} strokeWidth={1.9} />
                  Setbacks OK
                </span>
              ) : (
                <span className="badge-inline is-error">
                  <AlertCircle size={11} strokeWidth={1.9} />
                  {cutFill.setbackViolations.length} violation{cutFill.setbackViolations.length === 1 ? '' : 's'}
                </span>
              )}
              {cutFill.walkoutRecommended && (
                <span className="badge-inline is-warn">Walk-Out Recommended</span>
              )}
              {cutFill.retainingWallRecommended && (
                <span className="badge-inline is-warn">Retaining Wall Advised</span>
              )}
            </div>

            <div className="prop-grid-2">
              <div className="stat-tile">
                <div className="stat-tile-label">Max Cut</div>
                <div className="stat-tile-value" style={{ fontSize: 'var(--text-sm)' }}>
                  {formatLength(cutFill.maxCutM, units)}
                </div>
              </div>
              <div className="stat-tile">
                <div className="stat-tile-label">Max Fill</div>
                <div className="stat-tile-value" style={{ fontSize: 'var(--text-sm)' }}>
                  {formatLength(cutFill.maxFillM, units)}
                </div>
              </div>
              <div className="stat-tile">
                <div className="stat-tile-label">Cut Vol</div>
                <div className="stat-tile-value" style={{ fontSize: 'var(--text-sm)' }}>
                  {formatVolume(cutFill.cutVolumeM3, units)}
                </div>
              </div>
              <div className="stat-tile">
                <div className="stat-tile-label">Fill Vol</div>
                <div className="stat-tile-value" style={{ fontSize: 'var(--text-sm)' }}>
                  {formatVolume(cutFill.fillVolumeM3, units)}
                </div>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Stage 3: Progressive Layout Generator */}
      <section className="prop-section">
        <div className="prop-heading">
          <span>Progressive Layout Generator</span>
        </div>

        <div className="field">
          <span className="field-label">Bedrooms</span>
          <div className="seg-control" role="group" aria-label="Bedroom count">
            {[1, 2, 3, 4].map((n) => (
              <button
                key={n}
                type="button"
                className={`seg-btn mono${bedrooms === n ? ' is-active' : ''}`}
                aria-pressed={bedrooms === n}
                onClick={() => setBedrooms(n)}
              >
                {n}
              </button>
            ))}
          </div>
        </div>

        <div className="prop-grid-2">
          <div className="field">
            <span className="field-label">Baths</span>
            <div className="seg-control" role="group" aria-label="Bathroom count">
              {[1, 2, 3].map((n) => (
                <button
                  key={n}
                  type="button"
                  className={`seg-btn mono${bathrooms === n ? ' is-active' : ''}`}
                  aria-pressed={bathrooms === n}
                  onClick={() => setBathrooms(n)}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>

          <div className="field">
            <span className="field-label">Stories</span>
            <div className="seg-control" role="group" aria-label="Story count">
              {([1, 2] as const).map((n) => (
                <button
                  key={n}
                  type="button"
                  className={`seg-btn mono${(includeWalkout ? 2 : stories) === n ? ' is-active' : ''}`}
                  aria-pressed={(includeWalkout ? 2 : stories) === n}
                  disabled={includeWalkout && n === 1}
                  onClick={() => setStories(n)}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="site-checkbox-list">
          <label className="site-check-row">
            <input
              type="checkbox"
              checked={includeWalkout}
              onChange={(e) => {
                setIncludeWalkout(e.target.checked);
                if (e.target.checked) setStories(2);
              }}
            />
            <span>Walk-Out Lower Level</span>
          </label>
          <label className="site-check-row">
            <input
              type="checkbox"
              checked={includeTerrace}
              onChange={(e) => setIncludeTerrace(e.target.checked)}
            />
            <span>Covered Terrace</span>
          </label>
          <label className="site-check-row">
            <input
              type="checkbox"
              checked={includeResilience}
              onChange={(e) => setIncludeResilience(e.target.checked)}
            />
            <span>Resilience Core</span>
          </label>
        </div>

        <button
          type="button"
          className="ui-btn ui-btn-primary ui-btn-block"
          onClick={handleGenerateLayout}
        >
          <Sparkles size={14} strokeWidth={1.65} />
          Generate Layout on Site
        </button>

        <button
          type="button"
          className="ui-btn ui-btn-block"
          onClick={() => setUI({ importSheetOpen: true, importSheetTab: 'prompt' })}
        >
          <FileText size={14} strokeWidth={1.65} />
          Site-Aware Agent Prompt
        </button>

        {!site && (
          <div className="illustrative-note">
            No site loaded yet — generating will automatically attach a Gentle Hillside playground parcel.
          </div>
        )}
      </section>
    </div>
  );
};
