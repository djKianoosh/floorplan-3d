import React, { useEffect, useRef, useState } from 'react';
import {
  Box,
  Camera,
  ChevronDown,
  Columns2,
  Copy,
  Download,
  FileCode2,
  FileJson,
  FilePlus2,
  Image as ImageIcon,
  LayoutGrid,
  Mountain,
  PanelLeft,
  PanelRight,
  Redo2,
  Sparkles,
  Square,
  Trash2,
  Undo2,
} from 'lucide-react';
import { getActiveLevel, getLevelShortLabel, getPlanLevels, type ViewMode } from '../schema/plan';
import { usePlinthStore } from '../state/store';
import { STARTER_PLANS } from '../templates/presets';
import { downloadBlob, exportPlanToPng, exportPlanToSvg } from '../engine/exportSvg';

function slugifyName(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'plinth-plan'
  );
}

const VIEW_MODES: ReadonlyArray<{
  id: ViewMode;
  label: string;
  Icon: React.ComponentType<{ size?: number; strokeWidth?: number }>;
}> = [
  { id: '2d', label: '2D', Icon: Square },
  { id: 'split', label: 'Split', Icon: Columns2 },
  { id: '3d', label: '3D', Icon: Box },
];

export const TopBar: React.FC = () => {
  const plans = usePlinthStore((s) => s.plans);
  const plan = usePlinthStore((s) => s.plan);
  const activeLevelId = usePlinthStore((s) => s.activeLevelId);
  const pastLen = usePlinthStore((s) => s.past.length);
  const futureLen = usePlinthStore((s) => s.future.length);
  const viewMode = usePlinthStore((s) => s.viewMode);
  const units = usePlinthStore((s) => s.units);
  const leftOpen = usePlinthStore((s) => s.ui.leftDrawerOpen);
  const rightOpen = usePlinthStore((s) => s.ui.rightPanelOpen);

  const undo = usePlinthStore((s) => s.undo);
  const redo = usePlinthStore((s) => s.redo);
  const setViewMode = usePlinthStore((s) => s.setViewMode);
  const setUnits = usePlinthStore((s) => s.setUnits);
  const switchPlan = usePlinthStore((s) => s.switchPlan);
  const createNewBlankPlan = usePlinthStore((s) => s.createNewBlankPlan);
  const loadTemplate = usePlinthStore((s) => s.loadTemplate);
  const duplicateActivePlan = usePlinthStore((s) => s.duplicateActivePlan);
  const deletePlan = usePlinthStore((s) => s.deletePlan);
  const triggerScreenshot3d = usePlinthStore((s) => s.triggerScreenshot3d);
  const setUI = usePlinthStore((s) => s.setUI);
  const showToast = usePlinthStore((s) => s.showToast);

  const [planMenuOpen, setPlanMenuOpen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [exportingPng, setExportingPng] = useState(false);

  const levels = getPlanLevels(plan);
  const activeLevel = getActiveLevel(plan, activeLevelId);

  const planMenuRef = useRef<HTMLDivElement | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!planMenuOpen && !exportMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (planMenuOpen && planMenuRef.current && !planMenuRef.current.contains(target)) {
        setPlanMenuOpen(false);
      }
      if (exportMenuOpen && exportMenuRef.current && !exportMenuRef.current.contains(target)) {
        setExportMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPlanMenuOpen(false);
        setExportMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [planMenuOpen, exportMenuOpen]);

  const handleExportJson = () => {
    setExportMenuOpen(false);
    const slug = slugifyName(plan.meta.name);
    downloadBlob(
      JSON.stringify(plan, null, 2),
      `${slug}.plan.json`,
      'application/json;charset=utf-8',
    );
    showToast(`Exported ${slug}.plan.json`, 'success');
  };

  const handleExportSvg = () => {
    setExportMenuOpen(false);
    const slug = slugifyName(plan.meta.name);
    const svg = exportPlanToSvg(plan, units);
    downloadBlob(svg, `${slug}.svg`, 'image/svg+xml;charset=utf-8');
    showToast(`Exported architectural ${slug}.svg`, 'success');
  };

  const handleExportPng = async () => {
    setExportMenuOpen(false);
    if (exportingPng) return;
    setExportingPng(true);
    try {
      await exportPlanToPng(plan, units);
      showToast('Exported high-resolution PNG sheet.', 'success');
    } catch {
      showToast('Could not render PNG sheet in this browser.', 'error');
    } finally {
      setExportingPng(false);
    }
  };

  const handleExport3dSnapshot = () => {
    setExportMenuOpen(false);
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
    <header className="topbar" aria-label="Plinth workspace bar">
      <div className="topbar-left">
        <div className="brand-mark" aria-label="Plinth">
          <svg
            width="22"
            height="22"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
          >
            <rect x="2" y="15" width="20" height="6" rx="1" fill="#f3f1ec" />
            <rect x="5" y="9" width="14" height="5" rx="1" fill="#7ea0db" />
            <rect x="8" y="3" width="8" height="5" rx="1" fill="#1e4fa3" />
          </svg>
          <span className="brand-wordmark">Plinth</span>
        </div>

        <span className="shell-divider" aria-hidden="true" />

        <div className="plan-switcher-wrap" ref={planMenuRef}>
          <button
            type="button"
            className="plan-switcher-btn"
            aria-haspopup="menu"
            aria-expanded={planMenuOpen}
            onClick={() => {
              setPlanMenuOpen((v) => !v);
              setExportMenuOpen(false);
            }}
            title={plan.meta.name}
          >
            <span className="plan-switcher-name">{plan.meta.name}</span>
            {levels.length > 1 && (
              <span className="plan-level-pill mono">{getLevelShortLabel(activeLevel)}</span>
            )}
            <ChevronDown size={14} strokeWidth={1.65} style={{ flexShrink: 0, opacity: 0.78 }} />
          </button>

          {planMenuOpen && (
            <div className="popover-menu align-left" role="menu" aria-label="Plans and templates">
              <div className="menu-section-label">Saved Plans</div>
              {plans.map((p) => {
                const active = p.meta.id === plan.meta.id;
                return (
                  <div className="menu-row" key={p.meta.id}>
                    <button
                      type="button"
                      role="menuitem"
                      className={`menu-item${active ? ' is-selected' : ''}`}
                      onClick={() => {
                        switchPlan(p.meta.id);
                        setPlanMenuOpen(false);
                      }}
                    >
                      <div className="menu-item-text">
                        <span className="menu-item-title">{p.meta.name}</span>
                        <span className="menu-item-sub mono">
                          {p.rooms.length}R · {p.walls.length}W
                        </span>
                      </div>
                    </button>
                    {plans.length > 1 && (
                      <button
                        type="button"
                        className="menu-delete-btn"
                        title={`Delete "${p.meta.name}"`}
                        aria-label={`Delete ${p.meta.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          deletePlan(p.meta.id);
                        }}
                      >
                        <Trash2 size={13} strokeWidth={1.65} />
                      </button>
                    )}
                  </div>
                );
              })}

              <div className="menu-divider" />
              <div className="menu-section-label">Starter Templates</div>
              {STARTER_PLANS.map((tpl) => (
                <button
                  key={tpl.meta.id}
                  type="button"
                  role="menuitem"
                  className="menu-item"
                  onClick={() => {
                    loadTemplate(tpl.meta.id);
                    setPlanMenuOpen(false);
                  }}
                >
                  <LayoutGrid size={14} strokeWidth={1.65} color="var(--accent)" style={{ flexShrink: 0 }} />
                  <div className="menu-item-text">
                    <span className="menu-item-title">{tpl.meta.name}</span>
                    <span className="menu-item-sub mono">
                      {tpl.meta.units === 'imperial' ? 'ft/in' : 'm/mm'} · {tpl.rooms.length} rooms
                    </span>
                  </div>
                </button>
              ))}

              <div className="menu-divider" />
              <button
                type="button"
                role="menuitem"
                className="menu-item"
                onClick={() => {
                  createNewBlankPlan();
                  setPlanMenuOpen(false);
                }}
              >
                <FilePlus2 size={14} strokeWidth={1.65} />
                <span>New Blank Plan</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="menu-item"
                onClick={() => {
                  duplicateActivePlan();
                  setPlanMenuOpen(false);
                }}
              >
                <Copy size={14} strokeWidth={1.65} />
                <span>Duplicate Active Plan</span>
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="topbar-center">
        <div className="view-segmented" role="group" aria-label="Viewport mode">
          {VIEW_MODES.map(({ id, label, Icon }) => {
            const active = viewMode === id;
            return (
              <button
                key={id}
                type="button"
                className={`view-seg-btn${active ? ' is-active' : ''}`}
                aria-pressed={active}
                onClick={() => setViewMode(id)}
              >
                <Icon size={13} strokeWidth={1.65} />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="topbar-right">
        <button
          type="button"
          className={`shell-icon-btn topbar-mobile-toggle${leftOpen ? ' is-active' : ''}`}
          aria-pressed={leftOpen}
          aria-label="Toggle furniture library"
          title="Library ([)"
          onClick={() => setUI({ leftDrawerOpen: !leftOpen })}
        >
          <PanelLeft size={15} strokeWidth={1.65} />
        </button>

        <button
          type="button"
          className="shell-icon-btn"
          disabled={pastLen === 0}
          onClick={undo}
          aria-label={`Undo (${pastLen} steps)`}
          title={pastLen > 0 ? `Undo (${pastLen}) · Cmd/Ctrl+Z` : 'Nothing to undo'}
        >
          <Undo2 size={15} strokeWidth={1.65} />
          {pastLen > 0 && <span className="shell-count-badge">{pastLen > 99 ? '99' : pastLen}</span>}
        </button>

        <button
          type="button"
          className="shell-icon-btn"
          disabled={futureLen === 0}
          onClick={redo}
          aria-label={`Redo (${futureLen} steps)`}
          title={futureLen > 0 ? `Redo (${futureLen}) · Cmd/Ctrl+Shift+Z` : 'Nothing to redo'}
        >
          <Redo2 size={15} strokeWidth={1.65} />
          {futureLen > 0 && <span className="shell-count-badge">{futureLen > 99 ? '99' : futureLen}</span>}
        </button>

        <span className="shell-divider" aria-hidden="true" />

        <button
          type="button"
          className="shell-unit-btn"
          onClick={() => setUnits(units === 'imperial' ? 'metric' : 'imperial')}
          aria-label={`Switch units. Active: ${units === 'imperial' ? 'feet and inches' : 'meters and millimeters'}`}
          title="Toggle Imperial / Metric units"
        >
          {units === 'imperial' ? 'ft / in' : 'm / mm'}
        </button>

        <button
          type="button"
          className="shell-btn"
          onClick={() =>
            plan.site
              ? setUI({ rightPanelTab: 'site', rightPanelOpen: true })
              : setUI({ topoDialogOpen: true })
          }
          title={plan.site ? 'Open Site & Topography panel' : 'Import .dwg / .dxf site topography'}
        >
          <Mountain size={14} strokeWidth={1.65} />
          <span className="shell-btn-label">Site</span>
        </button>

        <button
          type="button"
          className="shell-btn shell-btn-accent"
          onClick={() => setUI({ importSheetOpen: true, importSheetTab: 'import' })}
          title="Import AI-generated layouts or copy agent prompts"
        >
          <Sparkles size={14} strokeWidth={1.65} />
          <span className="shell-btn-label">Agent Studio</span>
        </button>

        <div className="export-menu-wrap" ref={exportMenuRef}>
          <button
            type="button"
            className="shell-btn"
            aria-haspopup="menu"
            aria-expanded={exportMenuOpen}
            onClick={() => {
              setExportMenuOpen((v) => !v);
              setPlanMenuOpen(false);
            }}
            title="Export floorplan files"
          >
            <Download size={14} strokeWidth={1.65} />
            <span className="shell-btn-label">Export</span>
          </button>

          {exportMenuOpen && (
            <div className="popover-menu align-right" role="menu" aria-label="Export options">
              <div className="menu-section-label">Export Blueprint</div>
              <button type="button" role="menuitem" className="menu-item" onClick={handleExportJson}>
                <FileJson size={14} strokeWidth={1.65} color="var(--accent)" />
                <div className="menu-item-text">
                  <span className="menu-item-title">Plan JSON</span>
                  <span className="menu-item-sub mono">.plan.json</span>
                </div>
              </button>
              <button type="button" role="menuitem" className="menu-item" onClick={handleExportSvg}>
                <FileCode2 size={14} strokeWidth={1.65} color="var(--accent)" />
                <div className="menu-item-text">
                  <span className="menu-item-title">Architectural Sheet</span>
                  <span className="menu-item-sub mono">.svg · 1400×900 vector</span>
                </div>
              </button>
              <button
                type="button"
                role="menuitem"
                className="menu-item"
                disabled={exportingPng}
                onClick={handleExportPng}
              >
                <ImageIcon size={14} strokeWidth={1.65} color="var(--accent)" />
                <div className="menu-item-text">
                  <span className="menu-item-title">Drafting Sheet Image</span>
                  <span className="menu-item-sub mono">.png · 2800×1800</span>
                </div>
              </button>
              <div className="menu-divider" />
              <button type="button" role="menuitem" className="menu-item" onClick={handleExport3dSnapshot}>
                <Camera size={14} strokeWidth={1.65} color="var(--state-pass)" />
                <div className="menu-item-text">
                  <span className="menu-item-title">3D Snapshot</span>
                  <span className="menu-item-sub mono">.png · current camera</span>
                </div>
              </button>
            </div>
          )}
        </div>

        <button
          type="button"
          className={`shell-icon-btn topbar-mobile-toggle${rightOpen ? ' is-active' : ''}`}
          aria-pressed={rightOpen}
          aria-label="Toggle inspector panel"
          title="Inspector (])"
          onClick={() => setUI({ rightPanelOpen: !rightOpen })}
        >
          <PanelRight size={15} strokeWidth={1.65} />
        </button>
      </div>
    </header>
  );
};
