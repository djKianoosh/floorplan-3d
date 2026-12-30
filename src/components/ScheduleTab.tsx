import React, { useMemo } from 'react';
import { getMaterialSpec } from '../catalog/materials';
import { ZONE_CSS_VAR, getPlanLevels } from '../schema/plan';
import { usePlinthStore } from '../state/store';
import { computeTakeoff } from '../engine/audit';
import { polygonArea, polygonCentroid } from '../engine/geometry';
import { formatArea, formatCurrency, formatLength } from '../engine/units';

export const ScheduleTab: React.FC = () => {
  const plan = usePlinthStore((s) => s.plan);
  const units = usePlinthStore((s) => s.units);
  const selection = usePlinthStore((s) => s.selection);
  const setSelection = usePlinthStore((s) => s.setSelection);
  const setActiveLevel = usePlinthStore((s) => s.setActiveLevel);
  const setUI = usePlinthStore((s) => s.setUI);
  const focus2d = usePlinthStore((s) => s.focus2d);

  const levels = useMemo(() => getPlanLevels(plan), [plan]);
  const isMultiLevel = levels.length > 1;
  const takeoff = useMemo(() => computeTakeoff(plan), [plan]);

  const exteriorAreaSqm = useMemo(() => {
    return levels
      .flatMap((l) => l.rooms)
      .filter((r) => r.zone === 'exterior')
      .reduce((acc, r) => acc + polygonArea(r.polygon), 0);
  }, [levels]);

  const totalBarDenom = Math.max(
    0.01,
    takeoff.netAreaSqm + takeoff.wallFootprintSqm + exteriorAreaSqm,
  );
  const netPct = (takeoff.netAreaSqm / totalBarDenom) * 100;
  const wallPct = (takeoff.wallFootprintSqm / totalBarDenom) * 100;
  const extPct = (exteriorAreaSqm / totalBarDenom) * 100;

  const handleSelectRoom = (roomId: string, levelId?: string) => {
    if (levelId && levelId !== plan.activeLevelId) {
      setActiveLevel(levelId);
    }
    const targetLvl = levelId
      ? levels.find((l) => l.id === levelId)
      : levels.find((l) => l.rooms.some((r) => r.id === roomId));
    const room = targetLvl?.rooms.find((r) => r.id === roomId);
    if (!room) return;
    const cent = polygonCentroid(room.polygon);
    setSelection({ kind: 'room', id: room.id });
    setUI({ rightPanelTab: 'schedule' });
    focus2d(cent[0], cent[1]);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <section className="prop-section">
        <div className="prop-heading">
          <span>Area Summary</span>
          <span className="mono" style={{ fontSize: 'var(--text-xs)', color: 'var(--accent)' }}>
            {takeoff.efficiencyPct.toFixed(1)}% net/gross
          </span>
        </div>

        <div
          className="stacked-bar"
          role="img"
          aria-label={`Area breakdown: ${netPct.toFixed(0)} percent net usable, ${wallPct.toFixed(0)} percent walls, ${extPct.toFixed(0)} percent exterior`}
        >
          <div className="stacked-seg-net" style={{ width: `${netPct}%` }} />
          <div className="stacked-seg-wall" style={{ width: `${wallPct}%` }} />
          <div className="stacked-seg-ext" style={{ width: `${extPct}%` }} />
        </div>

        <div className="legend-row">
          <span className="legend-item">
            <span className="legend-swatch" style={{ background: 'var(--accent)' }} />
            Net usable
          </span>
          <span className="legend-item">
            <span className="legend-swatch" style={{ background: 'var(--cad-wall-structural)' }} />
            Walls
          </span>
          <span className="legend-item">
            <span className="legend-swatch" style={{ background: 'var(--state-pass)' }} />
            Exterior
          </span>
        </div>

        <div className="stat-grid">
          <div className="stat-tile">
            <div className="stat-tile-label">Net Interior</div>
            <div className="stat-tile-value">{formatArea(takeoff.netAreaSqm, units)}</div>
          </div>
          <div className="stat-tile">
            <div className="stat-tile-label">Gross Interior</div>
            <div className="stat-tile-value">{formatArea(takeoff.grossAreaSqm, units)}</div>
          </div>
          <div className="stat-tile">
            <div className="stat-tile-label">Wall Footprint</div>
            <div className="stat-tile-value">{formatArea(takeoff.wallFootprintSqm, units)}</div>
          </div>
          <div className="stat-tile">
            <div className="stat-tile-label">Exterior Perimeter</div>
            <div className="stat-tile-value">{formatLength(takeoff.exteriorWallLengthM, units)}</div>
          </div>
        </div>

        {plan.site && (
          <div className="stat-grid" style={{ marginTop: 2 }}>
            <div className="stat-tile">
              <div className="stat-tile-label">Site Lot Area</div>
              <div className="stat-tile-value" style={{ fontSize: 'var(--text-sm)' }}>
                {formatArea(plan.site.stats.areaSqm, units)}
              </div>
            </div>
            <div className="stat-tile">
              <div className="stat-tile-label">Lot Relief / Slope</div>
              <div className="stat-tile-value" style={{ fontSize: 'var(--text-sm)' }}>
                {formatLength(plan.site.stats.reliefM, units)} · {plan.site.stats.avgSlopePct.toFixed(1)}%
              </div>
            </div>
          </div>
        )}
      </section>

      <section className="prop-section">
        <div className="prop-heading">
          <span>Room Schedule</span>
          <span className="panel-count">{takeoff.rows.length}</span>
        </div>

        {takeoff.rows.length === 0 ? (
          <div className="illustrative-note">
            No enclosed rooms detected yet. Draw a room box or close a wall loop to generate quantities.
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="schedule-table">
              <thead>
                <tr>
                  <th>Room</th>
                  <th className="is-num">Area</th>
                  <th>Finish</th>
                  <th className="is-num">Mid</th>
                </tr>
              </thead>
              <tbody>
                {takeoff.rows.map((row) => {
                  const mat = getMaterialSpec(row.materialId);
                  const selected =
                    selection?.kind === 'room' && selection.id === row.roomId;
                  return (
                    <tr
                      key={`${row.levelId ?? 'lvl'}_${row.roomId}`}
                      className={`schedule-row${selected ? ' is-selected' : ''}`}
                      onClick={() => handleSelectRoom(row.roomId, row.levelId)}
                      title={`Click to locate ${row.name} on 2D canvas`}
                    >
                      <td>
                        <div className="schedule-room-cell">
                          <span
                            className="zone-dot"
                            style={{ background: ZONE_CSS_VAR[row.zone] }}
                            aria-hidden="true"
                          />
                          {isMultiLevel && row.levelLabel && (
                            <span className="schedule-level-badge mono">{row.levelLabel}</span>
                          )}
                          <span className="schedule-room-name">{row.name}</span>
                        </div>
                      </td>
                      <td className="is-num">{formatArea(row.areaSqm, units)}</td>
                      <td style={{ color: 'var(--ink-secondary)' }}>{mat.shortName}</td>
                      <td className="is-num">{formatCurrency(row.costMid)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="prop-section">
        <div className="prop-heading">
          <span>Finish Cost Band</span>
        </div>

        <div className="cost-band">
          <div className="cost-tile">
            <div className="cost-tile-label">Low (-15%)</div>
            <div className="cost-tile-value">{formatCurrency(takeoff.totalLow)}</div>
          </div>
          <div className="cost-tile is-mid">
            <div className="cost-tile-label">Expected</div>
            <div className="cost-tile-value">{formatCurrency(takeoff.totalMid)}</div>
          </div>
          <div className="cost-tile">
            <div className="cost-tile-label">High (+25%)</div>
            <div className="cost-tile-value">{formatCurrency(takeoff.totalHigh)}</div>
          </div>
        </div>

        <div className="illustrative-note">
          <strong>Illustrative schematic estimate (AACE Class 4 style, synthetic rates).</strong>{' '}
          Floor finish allowances include material waste factors (5%–12% depending on material).
          Exclude structural shell, MEP, permits, and local labor quotes.
        </div>
      </section>
    </div>
  );
};
