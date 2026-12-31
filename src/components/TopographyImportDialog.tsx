import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  FileUp,
  Layers,
  Loader2,
  Mountain,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  buildSiteFromCadEntities,
  type CadLayerRole,
  type ParsedCadDrawing,
} from '../engine/terrain';
import { parseDxfText } from '../engine/dxfParser';
import { parseDwgBuffer } from '../engine/dwgLoader';
import { suggestOptimalPlacement } from '../engine/sitePlacement';
import { formatArea, formatLength } from '../engine/units';
import { usePlinthStore } from '../state/store';
import type { SiteTopography } from '../schema/plan';

const MAX_FILE_BYTES = 25 * 1024 * 1024;

const LAYER_ROLES: ReadonlyArray<{ value: CadLayerRole; label: string }> = [
  { value: 'terrain', label: 'Terrain' },
  { value: 'contours', label: 'Contours' },
  { value: 'boundary', label: 'Boundary' },
  { value: 'road', label: 'Road' },
  { value: 'ignore', label: 'Ignore' },
];

function stripExt(name: string): string {
  return name.replace(/\.(dwg|dxf)$/i, '').trim() || 'Imported Site';
}

function fmtElev(val: number | null): string {
  if (val === null || !Number.isFinite(val)) return '—';
  return val.toFixed(1);
}

const TopoPreviewSvg: React.FC<{ site: SiteTopography }> = ({ site }) => {
  const { minX, minY, maxX, maxY } = site.bounds;
  const w = Math.max(4, maxX - minX);
  const h = Math.max(4, maxY - minY);
  const pad = Math.max(w, h) * 0.06;
  const vb = `${minX - pad} ${minY - pad} ${w + pad * 2} ${h + pad * 2}`;
  const sw = Math.max(w, h) * 0.004;

  return (
    <svg
      width="100%"
      height="100%"
      viewBox={vb}
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label={`Contour preview of ${site.name}`}
    >
      {/* Parcel fill & boundary */}
      {site.parcelPolygon.length >= 3 && (
        <polygon
          points={site.parcelPolygon.map((p) => `${p[0]},${p[1]}`).join(' ')}
          fill="#f1efe9"
          stroke="#1e4fa3"
          strokeWidth={sw * 2.1}
        />
      )}

      {/* Road polylines */}
      {site.roadPolylines?.map((line, i) => (
        <polyline
          key={`road_${i}`}
          points={line.map((p) => `${p[0]},${p[1]}`).join(' ')}
          fill="none"
          stroke="#616b7a"
          strokeWidth={sw * 1.4}
          strokeDasharray={`${sw * 3} ${sw * 2}`}
        />
      ))}

      {/* Contour lines */}
      {site.contours.map((c) => (
        <polyline
          key={c.id}
          points={c.points.map((p) => `${p[0]},${p[1]}`).join(' ')}
          fill="none"
          stroke={c.isIndex ? '#434d5c' : '#9aa2af'}
          strokeWidth={c.isIndex ? sw * 1.35 : sw * 0.8}
        />
      ))}

      {/* Buildable envelope */}
      {site.buildablePolygon.length >= 3 && (
        <polygon
          points={site.buildablePolygon.map((p) => `${p[0]},${p[1]}`).join(' ')}
          fill="rgba(33, 97, 76, 0.1)"
          stroke="#21614c"
          strokeWidth={sw * 1.5}
          strokeDasharray={`${sw * 4} ${sw * 2.5}`}
        />
      )}
    </svg>
  );
};

export const TopographyImportDialog: React.FC = () => {
  const open = usePlinthStore((s) => s.ui.topoDialogOpen);
  const storeUnits = usePlinthStore((s) => s.units);
  const setSite = usePlinthStore((s) => s.setSite);
  const setUI = usePlinthStore((s) => s.setUI);
  const triggerFit2d = usePlinthStore((s) => s.triggerFit2d);
  const showToast = usePlinthStore((s) => s.showToast);

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastFocusedRef = useRef<HTMLElement | null>(null);
  const dragDepthRef = useRef(0);

  const [dragOver, setDragOver] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMessage, setLoadingMessage] = useState('');
  const [parseError, setParseError] = useState<string | null>(null);

  const [parsed, setParsed] = useState<ParsedCadDrawing | null>(null);
  const [unitOverride, setUnitOverride] = useState<'m' | 'ft'>(
    storeUnits === 'imperial' ? 'ft' : 'm',
  );
  const [layerRoles, setLayerRoles] = useState<Record<string, CadLayerRole>>({});

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open) {
      if (!dlg.open) {
        lastFocusedRef.current =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;
        dlg.showModal();
      }
    } else if (dlg.open) {
      dlg.close();
      lastFocusedRef.current?.focus();
      lastFocusedRef.current = null;
    }
  }, [open]);

  const handleClose = () => {
    setUI({ topoDialogOpen: false });
  };

  const resetPreview = () => {
    setParsed(null);
    setLayerRoles({});
    setParseError(null);
  };

  const handleFile = async (file: File | undefined | null) => {
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      setParseError(
        `File size (${(file.size / (1024 * 1024)).toFixed(1)} MB) exceeds the 25 MB browser limit.`,
      );
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    const lower = file.name.toLowerCase();
    const isDwg = lower.endsWith('.dwg');
    const isDxf = lower.endsWith('.dxf');
    if (!isDwg && !isDxf) {
      setParseError('Unsupported file type. Choose a .dwg or .dxf CAD survey file.');
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    setParseError(null);
    setLoading(true);
    setLoadingMessage(
      isDwg
        ? 'Loading local DWG WebAssembly parser…'
        : 'Parsing ASCII DXF survey entities…',
    );

    try {
      const drawing = isDwg
        ? await parseDwgBuffer(await file.arrayBuffer(), file.name)
        : parseDxfText(await file.text(), file.name);

      const initialRoles: Record<string, CadLayerRole> = {};
      for (const layer of drawing.layers) {
        initialRoles[layer.name] = layer.suggestedRole;
      }

      setParsed(drawing);
      setLayerRoles(initialRoles);
      setUnitOverride(
        drawing.detectedUnits !== 'unknown'
          ? drawing.detectedUnits
          : storeUnits === 'imperial'
            ? 'ft'
            : 'm',
      );
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to parse the selected CAD survey file.';
      setParseError(message);
      setParsed(null);
    } finally {
      setLoading(false);
      setLoadingMessage('');
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const builtResult = useMemo<{ site: SiteTopography | null; error: string | null }>(() => {
    if (!parsed) return { site: null, error: null };
    const activeCount = Object.values(layerRoles).filter((r) => r !== 'ignore').length;
    if (activeCount === 0) {
      return { site: null, error: 'Assign at least one CAD layer to Terrain, Contours, or Boundary.' };
    }
    try {
      const site = buildSiteFromCadEntities(parsed, {
        name: stripExt(parsed.fileName),
        sourceKind: parsed.format,
        units: unitOverride,
        layerRoles,
      });
      return { site, error: null };
    } catch (err) {
      return {
        site: null,
        error: err instanceof Error ? err.message : 'Could not construct terrain from the selected layers.',
      };
    }
  }, [parsed, unitOverride, layerRoles]);

  const handleLoadSite = () => {
    if (!builtResult.site) return;
    const currentPlan = usePlinthStore.getState().plan;
    const hasBuilding = currentPlan.walls.length > 0 || currentPlan.rooms.length > 0;
    const seatedSite = hasBuilding
      ? {
          ...builtResult.site,
          placement: suggestOptimalPlacement(currentPlan, builtResult.site),
        }
      : builtResult.site;
    setSite(seatedSite);
    setUI({ rightPanelTab: 'site', rightPanelOpen: true, topoDialogOpen: false });
    triggerFit2d();
    showToast(`Loaded site topography "${seatedSite.name}".`, 'success');
  };

  const setRole = (layerName: string, role: CadLayerRole) => {
    setLayerRoles((prev) => ({ ...prev, [layerName]: role }));
  };

  const activeLayerCount = parsed
    ? Object.values(layerRoles).filter((r) => r !== 'ignore').length
    : 0;

  return (
    <dialog
      ref={dialogRef}
      className="agent-dialog topo-dialog"
      aria-label="Import site topography (.dwg / .dxf)"
      onCancel={(e) => {
        e.preventDefault();
        handleClose();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) {
          handleClose();
        }
      }}
    >
      <div className="sheet-header">
        <div className="sheet-title-wrap">
          <Mountain size={18} strokeWidth={1.65} color="#7ea0db" />
          <h2 className="sheet-title">Import Site Topography</h2>
        </div>
        <button
          type="button"
          className="shell-icon-btn"
          aria-label="Close topography import dialog"
          onClick={handleClose}
        >
          <X size={18} strokeWidth={1.65} />
        </button>
      </div>

      <div className="sheet-body">
        <div className="topo-privacy-banner">
          <ShieldCheck size={16} strokeWidth={1.65} color="var(--state-pass)" />
          <span>
            Processed 100% locally in your browser — survey files never leave your device.
          </span>
        </div>

        <div
          className={`dropzone${dragOver ? ' is-dragover' : ''}`}
          onDragEnter={(e) => {
            e.preventDefault();
            dragDepthRef.current += 1;
            setDragOver(true);
          }}
          onDragOver={(e) => e.preventDefault()}
          onDragLeave={() => {
            dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
            if (dragDepthRef.current === 0) setDragOver(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            dragDepthRef.current = 0;
            setDragOver(false);
            void handleFile(e.dataTransfer.files?.[0]);
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
            <FileUp size={16} strokeWidth={1.65} color="var(--accent)" />
            <span>
              Drop a <strong>.dwg</strong> or <strong>.dxf</strong> survey file (up to 25 MB)
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            <input
              ref={fileInputRef}
              type="file"
              accept=".dwg,.dxf"
              style={{ display: 'none' }}
              onChange={(e) => void handleFile(e.target.files?.[0])}
            />
            {parsed && !loading && (
              <button type="button" className="ui-btn" onClick={resetPreview}>
                Clear
              </button>
            )}
            <button
              type="button"
              className="ui-btn ui-btn-primary"
              disabled={loading}
              onClick={() => fileInputRef.current?.click()}
            >
              {loading ? (
                <>
                  <Loader2 size={13} strokeWidth={1.8} className="spin-icon" />
                  Parsing…
                </>
              ) : (
                'Choose Survey'
              )}
            </button>
          </div>
        </div>

        {loading && (
          <div className="topo-loading-box" role="status">
            <Loader2 size={18} strokeWidth={1.75} className="spin-icon" color="var(--accent)" />
            <span>{loadingMessage}</span>
          </div>
        )}

        {parseError && (
          <div className="audit-card is-error" role="alert">
            <span className="audit-icon-wrap" aria-hidden="true">
              <AlertCircle size={15} strokeWidth={1.75} />
            </span>
            <div className="audit-body">
              <div className="audit-title">Could not import survey</div>
              <div className="audit-detail">{parseError}</div>
            </div>
          </div>
        )}

        {parsed && !loading && (
          <>
            <div className="topo-meta-bar">
              <div className="topo-meta-left">
                <span className="badge-inline is-pass mono">
                  {parsed.format.toUpperCase()}
                </span>
                <span className="topo-filename" title={parsed.fileName}>
                  {parsed.fileName}
                </span>
                <span className="mono" style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-muted)' }}>
                  {parsed.entityCount.toLocaleString()} entities · {parsed.layers.length} layers
                </span>
              </div>

              <div className="topo-unit-group">
                <span style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-secondary)', fontWeight: 500 }}>
                  {parsed.detectedUnits === 'unknown' ? 'Select units:' : 'Survey units:'}
                </span>
                <div className="seg-control" style={{ width: 146 }} role="group" aria-label="Survey drawing units">
                  <button
                    type="button"
                    className={`seg-btn${unitOverride === 'm' ? ' is-active' : ''}`}
                    aria-pressed={unitOverride === 'm'}
                    onClick={() => setUnitOverride('m')}
                  >
                    Meters
                  </button>
                  <button
                    type="button"
                    className={`seg-btn${unitOverride === 'ft' ? ' is-active' : ''}`}
                    aria-pressed={unitOverride === 'ft'}
                    onClick={() => setUnitOverride('ft')}
                  >
                    Feet
                  </button>
                </div>
              </div>
            </div>

            {parsed.detectedUnits === 'unknown' && (
              <div className="illustrative-note" style={{ color: 'var(--state-warn)', borderColor: 'var(--state-warn-border)', background: 'var(--state-warn-soft)' }}>
                Drawing header did not specify <span className="mono">$INSUNITS</span>. Confirm whether coordinates are in meters or feet before loading.
              </div>
            )}

            <div className="topo-import-grid">
              <div className="topo-layers-card">
                <div className="topo-card-head">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <Layers size={13} strokeWidth={1.65} color="var(--accent)" />
                    CAD Layer Mapping
                  </span>
                  <span className="mono" style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-muted)' }}>
                    {activeLayerCount}/{parsed.layers.length} mapped
                  </span>
                </div>
                <div className="topo-layers-scroll">
                  <table className="topo-layer-table">
                    <thead>
                      <tr>
                        <th>Layer</th>
                        <th className="is-num">Count</th>
                        <th className="is-num">Z Range ({unitOverride})</th>
                        <th>Role</th>
                      </tr>
                    </thead>
                    <tbody>
                      {parsed.layers.map((layer) => (
                        <tr key={layer.name}>
                          <td className="topo-layer-name mono" title={layer.name}>
                            {layer.name}
                          </td>
                          <td className="is-num mono">{layer.entityCount}</td>
                          <td className="is-num mono" style={{ color: 'var(--ink-muted)' }}>
                            {layer.hasElevation
                              ? `${fmtElev(layer.minZ)} → ${fmtElev(layer.maxZ)}`
                              : '—'}
                          </td>
                          <td>
                            <select
                              className="field-select topo-role-select"
                              aria-label={`Role for layer ${layer.name}`}
                              value={layerRoles[layer.name] ?? 'ignore'}
                              onChange={(e) =>
                                setRole(layer.name, e.target.value as CadLayerRole)
                              }
                            >
                              {LAYER_ROLES.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="preview-card">
                <div className="topo-card-head" style={{ border: 'none', padding: 0 }}>
                  <span>Contour &amp; Parcel Preview</span>
                  {builtResult.site && (
                    <span className="mono" style={{ fontSize: 10.5, color: 'var(--ink-muted)' }}>
                      Datum {formatLength(builtResult.site.datumElevationM, storeUnits)}
                    </span>
                  )}
                </div>

                {builtResult.site ? (
                  <>
                    <div className="topo-preview-box">
                      <TopoPreviewSvg site={builtResult.site} />
                    </div>
                    <div className="stat-grid">
                      <div className="stat-tile">
                        <div className="stat-tile-label">Lot Area</div>
                        <div className="stat-tile-value" style={{ fontSize: 'var(--text-sm)' }}>
                          {formatArea(builtResult.site.stats.areaSqm, storeUnits)}
                        </div>
                      </div>
                      <div className="stat-tile">
                        <div className="stat-tile-label">Relief</div>
                        <div className="stat-tile-value" style={{ fontSize: 'var(--text-sm)' }}>
                          {formatLength(builtResult.site.stats.reliefM, storeUnits)}
                        </div>
                      </div>
                      <div className="stat-tile">
                        <div className="stat-tile-label">Avg Slope</div>
                        <div className="stat-tile-value" style={{ fontSize: 'var(--text-sm)' }}>
                          {builtResult.site.stats.avgSlopePct.toFixed(1)}%
                        </div>
                      </div>
                      <div className="stat-tile">
                        <div className="stat-tile-label">Contours</div>
                        <div className="stat-tile-value" style={{ fontSize: 'var(--text-sm)' }}>
                          {builtResult.site.contours.length}
                        </div>
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="audit-card is-warning">
                    <span className="audit-icon-wrap" aria-hidden="true">
                      <AlertCircle size={15} strokeWidth={1.75} />
                    </span>
                    <div className="audit-body">
                      <div className="audit-title">Preview unavailable</div>
                      <div className="audit-detail">
                        {builtResult.error ?? 'Adjust layer role mappings to build a terrain surface.'}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </div>

      <div className="sheet-footer">
        <span style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-muted)' }}>
          DXF runs zero-dependency in TypeScript; DWG loads LibreDWG WebAssembly on demand.
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button type="button" className="ui-btn" onClick={handleClose}>
            Cancel
          </button>
          <button
            type="button"
            className="ui-btn ui-btn-primary"
            disabled={!builtResult.site || loading}
            onClick={handleLoadSite}
          >
            Load Site into Workspace
          </button>
        </div>
      </div>
    </dialog>
  );
};
