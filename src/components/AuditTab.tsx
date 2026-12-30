import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Crosshair,
} from 'lucide-react';
import type { AuditFinding } from '../schema/plan';
import { usePlinthStore } from '../state/store';
import { auditFloorplan } from '../engine/audit';

type AuditFilter = 'all' | 'error' | 'warning' | 'pass';

export const AuditTab: React.FC = () => {
  const plan = usePlinthStore((s) => s.plan);
  const activeLevelId = usePlinthStore((s) => s.activeLevelId);
  const units = usePlinthStore((s) => s.units);
  const setActiveLevel = usePlinthStore((s) => s.setActiveLevel);
  const setSelection = usePlinthStore((s) => s.setSelection);
  const setUI = usePlinthStore((s) => s.setUI);
  const focus2d = usePlinthStore((s) => s.focus2d);

  const [filter, setFilter] = useState<AuditFilter>('all');

  const findings = useMemo(
    () => auditFloorplan(plan, units),
    [plan, units],
  );

  const counts = useMemo(() => {
    let error = 0;
    let warning = 0;
    let pass = 0;
    for (const f of findings) {
      if (f.severity === 'error') error += 1;
      else if (f.severity === 'warning') warning += 1;
      else pass += 1;
    }
    return { all: findings.length, error, warning, pass };
  }, [findings]);

  const visible = useMemo(() => {
    if (filter === 'all') return findings;
    return findings.filter((f) => f.severity === filter);
  }, [findings, filter]);

  const handleJump = (f: AuditFinding) => {
    if (f.levelId && f.levelId !== activeLevelId) {
      setActiveLevel(f.levelId);
    }
    if (f.targetRef) {
      setSelection(f.targetRef);
      setUI({ rightPanelTab: 'audit' });
    }
    if (f.focusPoint) {
      focus2d(f.focusPoint[0], f.focusPoint[1]);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="filter-row" role="group" aria-label="Filter audit findings">
        <button
          type="button"
          className={`chip-btn${filter === 'all' ? ' is-active' : ''}`}
          aria-pressed={filter === 'all'}
          onClick={() => setFilter('all')}
        >
          All <span className="mono">{counts.all}</span>
        </button>
        <button
          type="button"
          className={`chip-btn${filter === 'error' ? ' is-active' : ''}`}
          aria-pressed={filter === 'error'}
          onClick={() => setFilter('error')}
        >
          Errors <span className="mono">{counts.error}</span>
        </button>
        <button
          type="button"
          className={`chip-btn${filter === 'warning' ? ' is-active' : ''}`}
          aria-pressed={filter === 'warning'}
          onClick={() => setFilter('warning')}
        >
          Warnings <span className="mono">{counts.warning}</span>
        </button>
        <button
          type="button"
          className={`chip-btn${filter === 'pass' ? ' is-active' : ''}`}
          aria-pressed={filter === 'pass'}
          onClick={() => setFilter('pass')}
        >
          Passed <span className="mono">{counts.pass}</span>
        </button>
      </div>

      <div className="audit-list">
        {visible.length === 0 ? (
          <div className="illustrative-note">
            No findings in the selected filter category.
          </div>
        ) : (
          visible.map((item) => {
            const clickable = Boolean(item.focusPoint || item.targetRef);
            const Icon =
              item.severity === 'error'
                ? AlertCircle
                : item.severity === 'warning'
                  ? AlertTriangle
                  : CheckCircle2;

            const cardClass = `audit-card is-${item.severity}${clickable ? ' is-clickable' : ''}`;

            if (clickable) {
              return (
                <button
                  key={item.id}
                  type="button"
                  className={cardClass}
                  onClick={() => handleJump(item)}
                >
                  <span className="audit-icon-wrap" aria-hidden="true">
                    <Icon size={15} strokeWidth={1.75} />
                  </span>
                  <div className="audit-body">
                    <div className="audit-title">{item.title}</div>
                    <div className="audit-detail">{item.detail}</div>
                    {item.focusPoint && (
                      <span className="audit-jump-meta">
                        <Crosshair size={11} strokeWidth={1.75} />
                        Focus ({item.focusPoint[0].toFixed(1)}m, {item.focusPoint[1].toFixed(1)}m)
                      </span>
                    )}
                  </div>
                </button>
              );
            }

            return (
              <div key={item.id} className={cardClass}>
                <span className="audit-icon-wrap" aria-hidden="true">
                  <Icon size={15} strokeWidth={1.75} />
                </span>
                <div className="audit-body">
                  <div className="audit-title">{item.title}</div>
                  <div className="audit-detail">{item.detail}</div>
                </div>
              </div>
            );
          })
        )}
      </div>

      <div className="illustrative-note">
        Automated IRC R303/R304/R310 &amp; clearance checks are advisory drafting aids, not stamped engineering approvals.
      </div>
    </div>
  );
};
