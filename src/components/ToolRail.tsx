import React from 'react';
import {
  AppWindow,
  BoxSelect,
  DoorOpen,
  HelpCircle,
  Minus,
  MousePointer2,
  PanelLeft,
  PanelRight,
  Ruler,
  Scissors,
} from 'lucide-react';
import type { DraftingTool } from '../schema/plan';
import { usePlinthStore } from '../state/store';

interface ToolDef {
  id: DraftingTool;
  label: string;
  shortcut: string;
  Icon: React.ComponentType<{ size?: number; strokeWidth?: number }>;
}

const DRAFTING_TOOLS: readonly ToolDef[] = [
  { id: 'select', label: 'Select', shortcut: 'V', Icon: MousePointer2 },
  { id: 'wall', label: 'Wall', shortcut: 'W', Icon: Minus },
  { id: 'room-box', label: 'Room Box', shortcut: 'B', Icon: BoxSelect },
  { id: 'door', label: 'Door', shortcut: 'D', Icon: DoorOpen },
  { id: 'window', label: 'Window', shortcut: 'N', Icon: AppWindow },
  { id: 'measure', label: 'Measure', shortcut: 'M', Icon: Ruler },
  { id: 'split', label: 'Split / Remove', shortcut: 'X', Icon: Scissors },
];

export const ToolRail: React.FC = () => {
  const activeTool = usePlinthStore((s) => s.activeTool);
  const viewMode = usePlinthStore((s) => s.viewMode);
  const leftOpen = usePlinthStore((s) => s.ui.leftDrawerOpen);
  const rightOpen = usePlinthStore((s) => s.ui.rightPanelOpen);
  const helpOpen = usePlinthStore((s) => s.ui.shortcutHelpOpen);

  const setActiveTool = usePlinthStore((s) => s.setActiveTool);
  const setViewMode = usePlinthStore((s) => s.setViewMode);
  const setUI = usePlinthStore((s) => s.setUI);

  const handleSelectTool = (tool: DraftingTool) => {
    setActiveTool(tool);
    if (viewMode === '3d' && tool !== 'select') {
      setViewMode('split');
    }
  };

  return (
    <nav className="toolrail" aria-label="Drafting tools">
      <div className="toolrail-group" role="group" aria-label="Primary drafting tools">
        {DRAFTING_TOOLS.map(({ id, label, shortcut, Icon }) => {
          const active = activeTool === id;
          return (
            <button
              key={id}
              type="button"
              className={`toolrail-btn${active ? ' is-active' : ''}`}
              aria-pressed={active}
              aria-label={`${label} (${shortcut})`}
              title={`${label} (${shortcut})`}
              onClick={() => handleSelectTool(id)}
            >
              <Icon size={17} strokeWidth={1.65} />
              <span className="toolrail-key" aria-hidden="true">
                {shortcut}
              </span>
            </button>
          );
        })}
      </div>

      <div className="toolrail-group">
        <div className="toolrail-divider" role="separator" />

        <button
          type="button"
          className={`toolrail-btn${leftOpen ? ' is-secondary-active' : ''}`}
          aria-pressed={leftOpen}
          aria-label="Toggle furniture library ([)"
          title="Furniture Library ([)"
          onClick={() => setUI({ leftDrawerOpen: !leftOpen })}
        >
          <PanelLeft size={17} strokeWidth={1.65} />
        </button>

        <button
          type="button"
          className={`toolrail-btn${rightOpen ? ' is-secondary-active' : ''}`}
          aria-pressed={rightOpen}
          aria-label="Toggle inspector panel (])"
          title="Inspector (])"
          onClick={() => setUI({ rightPanelOpen: !rightOpen })}
        >
          <PanelRight size={17} strokeWidth={1.65} />
        </button>

        <button
          type="button"
          data-help-trigger="true"
          className={`toolrail-btn${helpOpen ? ' is-active' : ''}`}
          aria-pressed={helpOpen}
          aria-label="Keyboard shortcuts (?)"
          title="Keyboard Shortcuts (?)"
          onClick={() => setUI({ shortcutHelpOpen: !helpOpen })}
        >
          <HelpCircle size={17} strokeWidth={1.65} />
        </button>
      </div>
    </nav>
  );
};
