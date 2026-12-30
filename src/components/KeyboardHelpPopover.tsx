import React, { useEffect, useRef } from 'react';
import { Keyboard, X } from 'lucide-react';

export interface KeyboardHelpPopoverProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUT_ITEMS: ReadonlyArray<{ keys: string; label: string }> = [
  { keys: 'V', label: 'Select / edit geometry' },
  { keys: 'W', label: 'Draw wall chain' },
  { keys: 'B', label: 'Draw rectangular room box' },
  { keys: 'D', label: 'Place door opening' },
  { keys: 'N', label: 'Place window opening' },
  { keys: 'S', label: 'Place stair run' },
  { keys: 'O', label: 'Draw slab void / opening' },
  { keys: 'P', label: 'Move building pad on site' },
  { keys: 'M', label: 'Measure distance' },
  { keys: 'X', label: 'Split wall / remove element' },
  { keys: 'PgUp / PgDn', label: 'Switch floor above / below' },
  { keys: 'T', label: 'Toggle wall thickness' },
  { keys: 'R / Shift+R', label: 'Rotate selection ±15°' },
  { keys: 'Delete', label: 'Delete selected element' },
  { keys: '⌘/Ctrl + D', label: 'Duplicate selected furniture' },
  { keys: '⌘/Ctrl + Z', label: 'Undo last change' },
  { keys: '⌘/Ctrl + ⇧ + Z', label: 'Redo change' },
  { keys: 'F', label: 'Fit floorplan to view' },
  { keys: '[ / ]', label: 'Toggle Library / Inspector' },
  { keys: 'Esc', label: 'Cancel tool / close dialog' },
  { keys: 'WASD / E', label: 'Walk & toggle doors (3D Walk)' },
];

export const KeyboardHelpPopover: React.FC<KeyboardHelpPopoverProps> = ({
  open,
  onClose,
}) => {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        const target = e.target as HTMLElement | null;
        if (target?.closest('[data-help-trigger="true"]')) return;
        onClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      ref={ref}
      className="help-popover"
      role="dialog"
      aria-label="Keyboard shortcuts"
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
          <Keyboard size={15} strokeWidth={1.65} color="var(--accent)" />
          <h3 className="panel-title">Keyboard Shortcuts</h3>
        </div>
        <button
          type="button"
          className="panel-close-btn"
          onClick={onClose}
          aria-label="Close shortcuts help"
        >
          <X size={15} strokeWidth={1.65} />
        </button>
      </div>

      <div className="help-grid">
        {SHORTCUT_ITEMS.map((item) => (
          <div className="help-row" key={item.keys}>
            <span>{item.label}</span>
            <kbd className="kbd">{item.keys}</kbd>
          </div>
        ))}
      </div>
    </div>
  );
};
