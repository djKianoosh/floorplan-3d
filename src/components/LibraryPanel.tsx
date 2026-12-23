import React, { useMemo, useState } from 'react';
import { Search, X } from 'lucide-react';
import {
  FURNITURE_CATALOG,
  FURNITURE_CATEGORY_LABELS,
} from '../catalog/furniture';
import {
  FURNITURE_CATEGORIES,
  type FurnitureCategory,
  type FurnitureItem,
} from '../schema/plan';
import { usePlinthStore } from '../state/store';
import { FurnitureGlyph2D } from '../canvas2d/FurnitureGlyph2D';
import { formatShortLength } from '../engine/units';

type FilterCategory = 'all' | FurnitureCategory;

export const LibraryPanel: React.FC = () => {
  const units = usePlinthStore((s) => s.units);
  const viewMode = usePlinthStore((s) => s.viewMode);
  const pendingId = usePlinthStore((s) => s.ui.pendingFurnitureCatalogId);
  const setUI = usePlinthStore((s) => s.setUI);
  const setActiveTool = usePlinthStore((s) => s.setActiveTool);
  const setViewMode = usePlinthStore((s) => s.setViewMode);
  const showToast = usePlinthStore((s) => s.showToast);

  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<FilterCategory>('all');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return FURNITURE_CATALOG.filter((item) => {
      if (category !== 'all' && item.category !== category) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q) ||
        FURNITURE_CATEGORY_LABELS[item.category].toLowerCase().includes(q)
      );
    });
  }, [search, category]);

  const handleArmItem = (catalogId: (typeof FURNITURE_CATALOG)[number]['id'], name: string) => {
    if (pendingId === catalogId) {
      setUI({ pendingFurnitureCatalogId: null });
      return;
    }
    setActiveTool('select');
    setUI({ pendingFurnitureCatalogId: catalogId });
    if (viewMode === '3d') {
      setViewMode('split');
    }
    showToast(`Click on the 2D plan to place ${name}.`, 'info');
  };

  return (
    <aside className="library-panel" aria-label="Furniture library">
      <div className="panel-header">
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 7 }}>
          <h2 className="panel-title">Library</h2>
          <span className="panel-count">{filtered.length}</span>
        </div>
        <button
          type="button"
          className="panel-close-btn"
          aria-label="Close library panel"
          onClick={() => setUI({ leftDrawerOpen: false })}
        >
          <X size={15} strokeWidth={1.65} />
        </button>
      </div>

      <div className="library-search-wrap">
        <Search
          size={13}
          strokeWidth={1.65}
          className="library-search-icon"
          aria-hidden="true"
        />
        <input
          type="text"
          className="library-search-input"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search 42 fixtures…"
          aria-label="Search furniture library"
        />
        {search && (
          <button
            type="button"
            className="library-search-clear"
            aria-label="Clear search"
            onClick={() => setSearch('')}
          >
            <X size={12} strokeWidth={1.65} />
          </button>
        )}
      </div>

      <div className="library-chips" role="tablist" aria-label="Furniture categories">
        <button
          type="button"
          role="tab"
          aria-selected={category === 'all'}
          className={`chip-btn${category === 'all' ? ' is-active' : ''}`}
          onClick={() => setCategory('all')}
        >
          All
        </button>
        {FURNITURE_CATEGORIES.map((cat) => (
          <button
            key={cat}
            type="button"
            role="tab"
            aria-selected={category === cat}
            className={`chip-btn${category === cat ? ' is-active' : ''}`}
            onClick={() => setCategory(cat)}
          >
            {FURNITURE_CATEGORY_LABELS[cat].split(' & ')[0]}
          </button>
        ))}
      </div>

      <div className="library-grid" role="list" aria-label="Catalog items">
        {filtered.map((spec) => {
          const armed = pendingId === spec.id;
          const previewItem: FurnitureItem = {
            id: `preview_${spec.id}`,
            catalogId: spec.id,
            x: 0,
            y: 0,
            rotationDeg: 0,
            widthM: spec.defaultWidthM,
            depthM: spec.defaultDepthM,
            heightM: spec.defaultHeightM,
            color: armed ? '#1e4fa3' : spec.defaultColor,
          };
          const pad = Math.max(spec.defaultWidthM, spec.defaultDepthM) * 0.22;
          const vx = -(spec.defaultWidthM / 2 + pad);
          const vy = -(spec.defaultDepthM / 2 + pad);
          const vw = spec.defaultWidthM + pad * 2;
          const vh = spec.defaultDepthM + pad * 2;

          return (
            <button
              key={spec.id}
              type="button"
              role="listitem"
              draggable
              className={`furn-card${armed ? ' is-armed' : ''}`}
              aria-pressed={armed}
              title={`Drag onto 2D plan or click to place ${spec.name}`}
              onDragStart={(e) => {
                e.dataTransfer.setData('application/x-plinth-furniture', spec.id);
                e.dataTransfer.effectAllowed = 'copy';
                if (viewMode === '3d') setViewMode('split');
              }}
              onClick={() => handleArmItem(spec.id, spec.name)}
            >
              <div className="furn-preview">
                <svg
                  width="100%"
                  height="100%"
                  viewBox={`${vx} ${vy} ${vw} ${vh}`}
                  preserveAspectRatio="xMidYMid meet"
                  aria-hidden="true"
                >
                  <FurnitureGlyph2D
                    item={previewItem}
                    selected={armed}
                    strokeColor={armed ? '#1e4fa3' : '#2b3544'}
                  />
                </svg>
              </div>
              <span className="furn-name">{spec.name}</span>
              <span className="furn-dims">
                {formatShortLength(spec.defaultWidthM, units)} ×{' '}
                {formatShortLength(spec.defaultDepthM, units)}
              </span>
            </button>
          );
        })}

        {filtered.length === 0 && (
          <div className="library-empty">No fixtures match “{search}”.</div>
        )}
      </div>

      <div className="library-hint">
        <span>Drag or click to place on 2D</span>
        {pendingId && (
          <button
            type="button"
            style={{ color: 'var(--accent)', fontWeight: 600 }}
            onClick={() => setUI({ pendingFurnitureCatalogId: null })}
          >
            Cancel
          </button>
        )}
      </div>
    </aside>
  );
};
