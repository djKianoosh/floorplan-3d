import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Info,
} from 'lucide-react';
import { getFurnitureSpec } from './catalog/furniture';
import { getPlanLevels } from './schema/plan';
import { Canvas2D } from './canvas2d/Canvas2D';
import { Scene3D } from './scene3d/Scene3D';
import { usePlinthStore } from './state/store';
import { ImportAgentSheet } from './components/ImportAgentSheet';
import { InspectorPanel } from './components/InspectorPanel';
import { KeyboardHelpPopover } from './components/KeyboardHelpPopover';
import { LevelSwitcherBar } from './components/LevelSwitcherBar';
import { LibraryPanel } from './components/LibraryPanel';
import { StatusBar } from './components/StatusBar';
import { ToolRail } from './components/ToolRail';
import { TopBar } from './components/TopBar';
import { TopographyImportDialog } from './components/TopographyImportDialog';

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable
  );
}

export const App: React.FC = () => {
  const viewMode = usePlinthStore((s) => s.viewMode);
  const activeTool = usePlinthStore((s) => s.activeTool);
  const wallDraftMode = usePlinthStore((s) => s.wallDraftMode);
  const units = usePlinthStore((s) => s.units);
  const leftOpen = usePlinthStore((s) => s.ui.leftDrawerOpen);
  const rightOpen = usePlinthStore((s) => s.ui.rightPanelOpen);
  const helpOpen = usePlinthStore((s) => s.ui.shortcutHelpOpen);
  const pendingFurnitureId = usePlinthStore((s) => s.ui.pendingFurnitureCatalogId);
  const toast = usePlinthStore((s) => s.ui.toast);

  const setWallDraftMode = usePlinthStore((s) => s.setWallDraftMode);
  const setUI = usePlinthStore((s) => s.setUI);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const [splitPct, setSplitPct] = useState(54);
  const [isDraggingSplit, setIsDraggingSplit] = useState(false);
  const [isNarrow, setIsNarrow] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth <= 1024 : false,
  );
  const [visibleToast, setVisibleToast] = useState<typeof toast>(null);

  // Initial & responsive collapse on <= 1024px so mobile/tablet canvas stays spacious
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (window.innerWidth <= 1024) {
      setUI({ leftDrawerOpen: false, rightPanelOpen: false });
    }
    let prevNarrow = window.innerWidth <= 1024;
    const onResize = () => {
      const narrow = window.innerWidth <= 1024;
      setIsNarrow(narrow);
      if (narrow && !prevNarrow) {
        setUI({ leftDrawerOpen: false, rightPanelOpen: false });
      }
      prevNarrow = narrow;
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [setUI]);

  // Auto-dismiss toast notifications after 3.2s
  useEffect(() => {
    if (!toast) {
      setVisibleToast(null);
      return;
    }
    setVisibleToast(toast);
    const timer = window.setTimeout(() => {
      setVisibleToast((cur) => (cur?.nonce === toast.nonce ? null : cur));
    }, 3200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // Draggable Split View Divider
  useEffect(() => {
    if (!isDraggingSplit) return;
    const onMove = (e: PointerEvent) => {
      const el = stageRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return;
      const rawPct = ((e.clientX - rect.left) / rect.width) * 100;
      setSplitPct(Math.max(28, Math.min(72, rawPct)));
    };
    const onUp = () => setIsDraggingSplit(false);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [isDraggingSplit]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const state = usePlinthStore.getState();
      if (state.ui.importSheetOpen || state.ui.topoDialogOpen) return;
      if (isEditableTarget(e.target)) return;

      const isMod = e.metaKey || e.ctrlKey;
      const lower = e.key.toLowerCase();

      // Undo / Redo
      if (isMod && lower === 'z') {
        e.preventDefault();
        if (e.shiftKey) state.redo();
        else state.undo();
        return;
      }
      if (isMod && lower === 'y') {
        e.preventDefault();
        state.redo();
        return;
      }

      // Duplicate furniture
      if (isMod && lower === 'd') {
        if (state.selection?.kind === 'furniture') {
          e.preventDefault();
          state.duplicateFurniture(state.selection.id);
          state.showToast('Duplicated fixture.', 'info');
        }
        return;
      }

      if (isMod || e.altKey) return;

      // Ignore movement keys during 3D walk mode
      if (
        state.camera3d.mode === 'walk' &&
        (state.viewMode === '3d' || state.viewMode === 'split') &&
        ['w', 'a', 's', 'd', 'e', 'q'].includes(lower)
      ) {
        return;
      }

      // Switch floor levels with PageUp / PageDown
      if (e.key === 'PageUp' || e.key === 'PageDown') {
        const levels = getPlanLevels(state.plan);
        if (levels.length > 1) {
          e.preventDefault();
          const curIdx = levels.findIndex((l) => l.id === state.activeLevelId);
          const safeIdx = curIdx === -1 ? 0 : curIdx;
          const nextIdx =
            e.key === 'PageUp'
              ? Math.min(levels.length - 1, safeIdx + 1)
              : Math.max(0, safeIdx - 1);
          const target = levels[nextIdx];
          if (target && target.id !== state.activeLevelId) {
            state.setActiveLevel(target.id);
          }
        }
        return;
      }

      // Tool shortcuts
      const toolMap: Record<string, typeof state.activeTool> = {
        v: 'select',
        w: 'wall',
        b: 'room-box',
        d: 'door',
        n: 'window',
        s: 'stair',
        o: 'void',
        m: 'measure',
        x: 'split',
        p: 'site-pad',
      };
      if (toolMap[lower]) {
        const nextTool = toolMap[lower]!;
        if (nextTool === 'site-pad' && !state.plan.site) {
          state.showToast('Load a site topography before using Move Pad (P).', 'warn');
          return;
        }
        e.preventDefault();
        state.setActiveTool(nextTool);
        if (state.viewMode === '3d' && nextTool !== 'select') {
          state.setViewMode('split');
        }
        return;
      }

      // Wall thickness cycle
      if (lower === 't') {
        e.preventDefault();
        const presets =
          state.units === 'imperial'
            ? [0.1143, 0.1524, 0.2032]
            : [0.12, 0.15, 0.2];
        const cur = state.wallDraftMode.thicknessM;
        const idx = presets.findIndex((p) => Math.abs(p - cur) < 0.012);
        const next = presets[(idx + 1) % presets.length]!;
        state.setWallDraftMode({ thicknessM: next });
        state.showToast(
          state.units === 'imperial'
            ? `Wall thickness set to ${(next / 0.0254).toFixed(1)}"`
            : `Wall thickness set to ${Math.round(next * 1000)} mm`,
          'info',
        );
        return;
      }

      // Rotate selected furniture ±15°
      if (lower === 'r' && state.selection?.kind === 'furniture') {
        e.preventDefault();
        const item = state.plan.furniture.find((f) => f.id === state.selection?.id);
        if (item) {
          const delta = e.shiftKey ? -15 : 15;
          const nextDeg = ((item.rotationDeg + delta + 540) % 360) - 180;
          state.updateFurniture(item.id, { rotationDeg: nextDeg });
        }
        return;
      }

      // Delete selected
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (state.selection) {
          e.preventDefault();
          state.deleteSelected();
        }
        return;
      }

      // Fit to view
      if (lower === 'f') {
        e.preventDefault();
        state.triggerFit2d();
        return;
      }

      // Toggle drawers
      if (e.key === '[') {
        e.preventDefault();
        state.setUI({ leftDrawerOpen: !state.ui.leftDrawerOpen });
        return;
      }
      if (e.key === ']') {
        e.preventDefault();
        state.setUI({ rightPanelOpen: !state.ui.rightPanelOpen });
        return;
      }

      // Help popover
      if (e.key === '?') {
        e.preventDefault();
        state.setUI({ shortcutHelpOpen: !state.ui.shortcutHelpOpen });
        return;
      }

      // Escape resets transient modes
      if (e.key === 'Escape') {
        if (state.ui.shortcutHelpOpen) {
          state.setUI({ shortcutHelpOpen: false });
        } else if (state.ui.pendingFurnitureCatalogId) {
          state.setUI({ pendingFurnitureCatalogId: null });
        } else if (state.activeTool !== 'select') {
          state.setActiveTool('select');
        } else if (state.selection) {
          state.setSelection(null);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const wallThicknessPresets =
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

  const show2d = viewMode === '2d' || viewMode === 'split';
  const show3d = viewMode === '3d' || viewMode === 'split';
  const pendingSpec = pendingFurnitureId
    ? getFurnitureSpec(pendingFurnitureId)
    : null;

  const ToastIcon =
    visibleToast?.tone === 'success'
      ? CheckCircle2
      : visibleToast?.tone === 'warn'
        ? AlertTriangle
        : visibleToast?.tone === 'error'
          ? AlertCircle
          : Info;

  return (
    <div className="plinth-app">
      <TopBar />

      <div className="plinth-workspace">
        <ToolRail />

        {leftOpen && <LibraryPanel />}

        {isNarrow && (leftOpen || rightOpen) && (
          <div
            className="drawer-backdrop"
            aria-hidden="true"
            onClick={() => setUI({ leftDrawerOpen: false, rightPanelOpen: false })}
          />
        )}

        <main
          ref={stageRef}
          className="stage-container"
          aria-label="Drafting and 3D workspace"
        >
          {show2d && (
            <div
              className="stage-pane"
              style={
                viewMode === 'split'
                  ? { width: `${splitPct}%`, flexShrink: 0 }
                  : { flex: 1 }
              }
            >
              <Canvas2D />

              <LevelSwitcherBar />

              {activeTool === 'wall' && !pendingSpec && (
                <div
                  className="wall-draft-bar"
                  role="toolbar"
                  aria-label="Wall drafting settings"
                >
                  <div className="wall-draft-seg" role="group" aria-label="Structural role">
                    <button
                      type="button"
                      className={`wall-draft-opt${wallDraftMode.structural ? ' is-active' : ''}`}
                      aria-pressed={wallDraftMode.structural}
                      onClick={() => setWallDraftMode({ structural: true })}
                    >
                      Structural
                    </button>
                    <button
                      type="button"
                      className={`wall-draft-opt${!wallDraftMode.structural ? ' is-active' : ''}`}
                      aria-pressed={!wallDraftMode.structural}
                      onClick={() => setWallDraftMode({ structural: false })}
                    >
                      Partition
                    </button>
                  </div>

                  <span className="wall-draft-sep" aria-hidden="true" />

                  <div className="wall-draft-seg" role="group" aria-label="Wall exposure">
                    <button
                      type="button"
                      className={`wall-draft-opt${wallDraftMode.exterior ? ' is-active' : ''}`}
                      aria-pressed={wallDraftMode.exterior}
                      onClick={() => setWallDraftMode({ exterior: true })}
                    >
                      Exterior
                    </button>
                    <button
                      type="button"
                      className={`wall-draft-opt${!wallDraftMode.exterior ? ' is-active' : ''}`}
                      aria-pressed={!wallDraftMode.exterior}
                      onClick={() => setWallDraftMode({ exterior: false })}
                    >
                      Interior
                    </button>
                  </div>

                  <span className="wall-draft-sep" aria-hidden="true" />

                  <div className="wall-draft-seg" role="group" aria-label="Wall thickness">
                    {wallThicknessPresets.map((p) => {
                      const active = Math.abs(wallDraftMode.thicknessM - p.m) < 0.012;
                      return (
                        <button
                          key={p.label}
                          type="button"
                          className={`wall-draft-opt mono${active ? ' is-active' : ''}`}
                          aria-pressed={active}
                          onClick={() => setWallDraftMode({ thicknessM: p.m })}
                        >
                          {p.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {pendingSpec && (
                <div className="pending-furn-bar" role="status">
                  <span>Click canvas to place <strong>{pendingSpec.name}</strong></span>
                  <button
                    type="button"
                    className="pending-furn-cancel"
                    onClick={() => setUI({ pendingFurnitureCatalogId: null })}
                  >
                    Cancel (Esc)
                  </button>
                </div>
              )}
            </div>
          )}

          {viewMode === 'split' && (
            <div
              role="separator"
              tabIndex={0}
              aria-orientation="vertical"
              aria-label="Resize 2D and 3D panes"
              aria-valuemin={28}
              aria-valuemax={72}
              aria-valuenow={Math.round(splitPct)}
              className={`split-divider${isDraggingSplit ? ' is-dragging' : ''}`}
              onPointerDown={(e) => {
                e.preventDefault();
                setIsDraggingSplit(true);
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowLeft') setSplitPct((p) => Math.max(28, p - 3));
                else if (e.key === 'ArrowRight') setSplitPct((p) => Math.min(72, p + 3));
              }}
            >
              <span className="split-divider-grip" aria-hidden="true" />
            </div>
          )}

          {show3d && (
            <div className="stage-pane" style={{ flex: 1 }}>
              <Scene3D />
            </div>
          )}
        </main>

        {rightOpen && <InspectorPanel />}
      </div>

      <StatusBar />

      <ImportAgentSheet />

      <TopographyImportDialog />

      <KeyboardHelpPopover
        open={helpOpen}
        onClose={() => setUI({ shortcutHelpOpen: false })}
      />

      {visibleToast && (
        <div
          key={visibleToast.nonce}
          role="status"
          aria-live="polite"
          className={`toast is-${visibleToast.tone}`}
        >
          <ToastIcon
            size={15}
            strokeWidth={1.75}
            color={
              visibleToast.tone === 'success'
                ? '#78c9aa'
                : visibleToast.tone === 'warn'
                  ? '#eab054'
                  : visibleToast.tone === 'error'
                    ? '#f08273'
                    : '#7ea0db'
            }
          />
          <span>{visibleToast.message}</span>
        </div>
      )}
    </div>
  );
};

export default App;
