import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  FileUp,
  Sparkles,
  Terminal,
  Upload,
  X,
} from 'lucide-react';
import {
  ZONE_CSS_VAR,
  type ImportHealResult,
  type PlinthPlan,
  type UnitSystem,
} from '../schema/plan';
import { usePlinthStore } from '../state/store';
import { buildAgentPrompt } from '../engine/agentPrompt';
import { planBounds } from '../engine/geometry';
import { parseAndHealPlanInput } from '../engine/importHeal';

const SAMPLE_ROOM_BOXES = JSON.stringify(
  {
    name: 'Garden Guest House (Sample)',
    units: 'ft',
    ceilingHeight: 9,
    roomBoxes: [
      {
        id: 'living',
        name: 'Studio Living',
        zone: 'public',
        x: 0,
        y: 0,
        width: 16,
        depth: 14,
        floorMaterial: 'oak',
        doors: [{ wall: 'west', offset: 9, width: 3.1, kind: 'door' }],
        windows: [{ wall: 'north', offset: 3, width: 8, height: 5, sillHeight: 2.5 }],
        furniture: ['rug-rect', 'sofa-3seat', 'coffee-table', 'desk-rect'],
      },
      {
        id: 'kitchen',
        name: 'Kitchenette',
        zone: 'public',
        x: 0,
        y: 14,
        width: 16,
        depth: 9,
        floorMaterial: 'terrazzo',
        doors: [
          { wall: 'north', offset: 5, width: 6, kind: 'archway' },
          { wall: 'south', offset: 4.5, width: 7, kind: 'sliding-door' },
        ],
        furniture: ['fridge', 'sink-unit', 'range-stove', 'dining-table-4'],
      },
      {
        id: 'bed',
        name: 'Bedroom',
        zone: 'private',
        x: 16,
        y: 0,
        width: 12,
        depth: 14,
        floorMaterial: 'parquet',
        doors: [{ wall: 'west', offset: 9.5, width: 2.8, kind: 'door' }],
        windows: [{ wall: 'north', offset: 3, width: 5.5, height: 4.5, sillHeight: 3 }],
        furniture: ['bed-queen', 'nightstand', 'wardrobe'],
      },
      {
        id: 'bath',
        name: 'Bath',
        zone: 'service',
        x: 16,
        y: 14,
        width: 12,
        depth: 9,
        floorMaterial: 'limestone',
        doors: [{ wall: 'west', offset: 1.5, width: 2.6, kind: 'door' }],
        windows: [{ wall: 'east', offset: 3, width: 3, height: 2.6, sillHeight: 4.5 }],
        furniture: ['bath-vanity', 'toilet', 'shower-stall'],
      },
      {
        id: 'deck',
        name: 'Garden Deck',
        zone: 'exterior',
        x: 0,
        y: 23,
        width: 28,
        depth: 7,
        floorMaterial: 'decking',
        fflOffset: -0.17,
        furniture: ['entry-bench', 'planter-large'],
      },
    ],
  },
  null,
  2,
);

const CLI_VALIDATE_CMD = 'node scripts/validate-plan.mjs plan.json --fix';

const PlanSilhouetteSvg: React.FC<{ plan: PlinthPlan }> = ({ plan }) => {
  const b = planBounds(plan);
  const pad = 0.8;
  const vbX = b.minX - pad;
  const vbY = b.minY - pad;
  const vbW = Math.max(2, b.width + pad * 2);
  const vbH = Math.max(2, b.height + pad * 2);

  return (
    <svg
      width="100%"
      height="100%"
      viewBox={`${vbX} ${vbY} ${vbW} ${vbH}`}
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label={`Blueprint preview of ${plan.meta.name}`}
    >
      {plan.rooms.map((r) => (
        <polygon
          key={r.id}
          points={r.polygon.map((p) => `${p[0]},${p[1]}`).join(' ')}
          fill={ZONE_CSS_VAR[r.zone]}
          fillOpacity={0.14}
          stroke={ZONE_CSS_VAR[r.zone]}
          strokeWidth={0.05}
        />
      ))}
      {plan.walls.map((w) => (
        <line
          key={w.id}
          x1={w.start[0]}
          y1={w.start[1]}
          x2={w.end[0]}
          y2={w.end[1]}
          stroke={w.exterior ? '#1e4fa3' : '#1a2433'}
          strokeWidth={Math.max(0.09, w.thicknessM)}
          strokeLinecap="square"
        />
      ))}
      {plan.furniture.map((f) => (
        <rect
          key={f.id}
          x={f.x - f.widthM / 2}
          y={f.y - f.depthM / 2}
          width={f.widthM}
          height={f.depthM}
          transform={`rotate(${-f.rotationDeg} ${f.x} ${f.y})`}
          fill="#616b7a"
          fillOpacity={0.22}
          stroke="#434d5c"
          strokeWidth={0.03}
        />
      ))}
    </svg>
  );
};

export const ImportAgentSheet: React.FC = () => {
  const open = usePlinthStore((s) => s.ui.importSheetOpen);
  const tab = usePlinthStore((s) => s.ui.importSheetTab);
  const currentPlan = usePlinthStore((s) => s.plan);
  const storeUnits = usePlinthStore((s) => s.units);
  const setUI = usePlinthStore((s) => s.setUI);
  const importPlan = usePlinthStore((s) => s.importPlan);
  const showToast = usePlinthStore((s) => s.showToast);

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastFocusedRef = useRef<HTMLElement | null>(null);
  const dragDepthRef = useRef(0);
  const storeUnitsRef = useRef(storeUnits);
  storeUnitsRef.current = storeUnits;

  const [rawInput, setRawInput] = useState('');
  const [debouncedRaw, setDebouncedRaw] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const [preserveSite, setPreserveSite] = useState(true);

  const [promptMode, setPromptMode] = useState<'photos' | 'text' | 'iterate'>('photos');
  const [promptUnits, setPromptUnits] = useState<UnitSystem>(storeUnits);
  const [userNotes, setUserNotes] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open) {
      if (!dlg.open) {
        lastFocusedRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        setPromptUnits(storeUnitsRef.current);
        dlg.showModal();
      }
    } else if (dlg.open) {
      dlg.close();
      lastFocusedRef.current?.focus();
      lastFocusedRef.current = null;
    }
  }, [open]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedRaw(rawInput);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [rawInput]);

  const healResult: ImportHealResult | null = useMemo(() => {
    if (!debouncedRaw.trim()) return null;
    return parseAndHealPlanInput(debouncedRaw);
  }, [debouncedRaw]);

  const promptText = useMemo(
    () =>
      buildAgentPrompt({
        mode: promptMode,
        units: promptUnits,
        currentPlan,
        userNotes,
      }),
    [promptMode, promptUnits, currentPlan, userNotes],
  );

  const handleClose = () => {
    setUI({ importSheetOpen: false });
  };

  const handleFile = async (file: File | undefined | null) => {
    if (!file) return;
    if (file.size > 2_000_000) {
      showToast('File exceeds the 2 MB import safety limit.', 'error');
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }
    try {
      const text = await file.text();
      setRawInput(text);
      setDebouncedRaw(text);
      showToast(`Loaded "${file.name}" for validation.`, 'info');
    } catch {
      showToast('Could not read the selected file.', 'error');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleCopy = async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1800);
      showToast('Copied to clipboard.', 'success');
    } catch {
      showToast('Clipboard access unavailable — select and copy manually.', 'warn');
    }
  };

  const handleApplyImport = (mode: 'new' | 'replace') => {
    if (!healResult?.ok || !healResult.plan) return;
    importPlan(healResult.plan, mode, {
      preserveSite: Boolean(currentPlan.site && preserveSite),
    });
    setUI({ importSheetOpen: false });
  };

  return (
    <dialog
      ref={dialogRef}
      className="agent-dialog"
      aria-label="Agent Studio — Import layouts and generate prompts"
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
          <Sparkles size={18} strokeWidth={1.65} color="#7ea0db" />
          <h2 className="sheet-title">Agent Studio</h2>
        </div>
        <button
          type="button"
          className="shell-icon-btn"
          aria-label="Close Agent Studio"
          onClick={handleClose}
        >
          <X size={18} strokeWidth={1.65} />
        </button>
      </div>

      <div className="sheet-tabs" role="tablist" aria-label="Agent Studio tabs">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'import'}
          className={`sheet-tab${tab === 'import' ? ' is-active' : ''}`}
          onClick={() => setUI({ importSheetTab: 'import' })}
        >
          <Upload size={14} strokeWidth={1.65} />
          Import Layout
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'prompt'}
          className={`sheet-tab${tab === 'prompt' ? ' is-active' : ''}`}
          onClick={() => setUI({ importSheetTab: 'prompt' })}
        >
          <Sparkles size={14} strokeWidth={1.65} />
          Agent Prompt
        </button>
      </div>

      {tab === 'import' ? (
        <>
          <div className="sheet-body">
            <div
              className={`dropzone${dragOver ? ' is-dragover' : ''}`}
              onDragEnter={(e) => {
                e.preventDefault();
                dragDepthRef.current += 1;
                setDragOver(true);
              }}
              onDragOver={(e) => {
                e.preventDefault();
              }}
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
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <FileUp size={16} strokeWidth={1.65} color="var(--accent)" />
                <span>Drop a <strong>.json</strong>, <strong>.txt</strong>, or <strong>.md</strong> file, or paste raw AI output below</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,.txt,.md,application/json,text/plain,text/markdown"
                  style={{ display: 'none' }}
                  onChange={(e) => void handleFile(e.target.files?.[0])}
                />
                <button
                  type="button"
                  className="ui-btn"
                  onClick={() => fileInputRef.current?.click()}
                >
                  Choose File
                </button>
              </div>
            </div>

            <div className="import-split">
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <label htmlFor="plinth-import-json" className="field-label">
                    Floorplan JSON or markdown-fenced reply
                  </label>
                  <button
                    type="button"
                    style={{
                      fontSize: 'var(--text-xs)',
                      color: 'var(--accent)',
                      fontWeight: 600,
                    }}
                    onClick={() => {
                      setRawInput(SAMPLE_ROOM_BOXES);
                      setDebouncedRaw(SAMPLE_ROOM_BOXES);
                    }}
                  >
                    Load roomBoxes sample
                  </button>
                </div>
                <textarea
                  id="plinth-import-json"
                  className="code-textarea"
                  value={rawInput}
                  onChange={(e) => setRawInput(e.target.value)}
                  placeholder='Paste JSON ({ "roomBoxes": [...] } or plinth.plan.v1) or a full chat response containing ```json ... ```'
                  spellCheck={false}
                />
              </div>

              <div className="preview-card">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <span style={{ fontSize: 'var(--text-sm)', fontWeight: 700 }}>
                    Validation &amp; Preview
                  </span>
                  {healResult && (
                    <span
                      className={`badge-inline${
                        healResult.ok
                          ? ' is-pass'
                          : ' is-error'
                      }`}
                    >
                      {healResult.report.dialect}
                    </span>
                  )}
                </div>

                {!healResult ? (
                  <div className="preview-svg-box" style={{ color: 'var(--ink-muted)', fontSize: 'var(--text-xs)', padding: 14, textAlign: 'center' }}>
                    Paste JSON or load the sample to see the self-healed blueprint preview.
                  </div>
                ) : healResult.ok && healResult.plan ? (
                  <>
                    <div className="preview-svg-box">
                      <PlanSilhouetteSvg plan={healResult.plan} />
                    </div>
                    <div className="prop-grid-2">
                      <div className="stat-tile">
                        <div className="stat-tile-label">Rooms / Walls</div>
                        <div className="stat-tile-value" style={{ fontSize: 'var(--text-sm)' }}>
                          {healResult.report.stats.rooms} / {healResult.report.stats.walls}
                        </div>
                      </div>
                      <div className="stat-tile">
                        <div className="stat-tile-label">Openings / Furn</div>
                        <div className="stat-tile-value" style={{ fontSize: 'var(--text-sm)' }}>
                          {healResult.report.stats.openings} / {healResult.report.stats.furniture}
                        </div>
                      </div>
                    </div>
                  </>
                ) : (
                  <div
                    className="audit-card is-error"
                    style={{ margin: 0 }}
                  >
                    <span className="audit-icon-wrap" aria-hidden="true">
                      <AlertCircle size={15} strokeWidth={1.75} />
                    </span>
                    <div className="audit-body">
                      <div className="audit-title">Unable to parse floorplan</div>
                      <div className="audit-detail">
                        {healResult.report.errors[0] ?? 'Check JSON syntax and dialect structure.'}
                      </div>
                    </div>
                  </div>
                )}

                {healResult && healResult.report.fixesApplied.length > 0 && (
                  <details className="report-details" open={healResult.report.fixesApplied.length <= 4}>
                    <summary>
                      Auto-fixes applied ({healResult.report.fixesApplied.length})
                    </summary>
                    <ul>
                      {healResult.report.fixesApplied.map((fix, i) => (
                        <li key={i}>{fix}</li>
                      ))}
                    </ul>
                  </details>
                )}

                {healResult && healResult.report.warnings.length > 0 && (
                  <details className="report-details">
                    <summary style={{ color: 'var(--state-warn)' }}>
                      Warnings ({healResult.report.warnings.length})
                    </summary>
                    <ul>
                      {healResult.report.warnings.map((w, i) => (
                        <li key={i}>{w}</li>
                      ))}
                    </ul>
                  </details>
                )}

                {healResult && healResult.report.errors.length > 1 && (
                  <details className="report-details" open>
                    <summary style={{ color: 'var(--state-error)' }}>
                      Errors ({healResult.report.errors.length})
                    </summary>
                    <ul>
                      {healResult.report.errors.map((err, i) => (
                        <li key={i}>{err}</li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            </div>
          </div>

          <div className="sheet-footer">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              {currentPlan.site && (
                <label className="site-check-row" style={{ fontSize: 'var(--text-xs)' }}>
                  <input
                    type="checkbox"
                    checked={preserveSite}
                    onChange={(e) => setPreserveSite(e.target.checked)}
                  />
                  <span>Keep current site topography</span>
                </label>
              )}
              <span style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-muted)' }}>
                Supports <span className="mono">plinth.plan.v1</span>, <span className="mono">room-boxes</span>, and <span className="mono">cad-spec-v1</span>. Runs 100% locally.
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <button
                type="button"
                className="ui-btn"
                disabled={!healResult?.ok}
                onClick={() => handleApplyImport('replace')}
              >
                Replace Current Plan
              </button>
              <button
                type="button"
                className="ui-btn ui-btn-primary"
                disabled={!healResult?.ok}
                onClick={() => handleApplyImport('new')}
              >
                Load as New Plan
              </button>
            </div>
          </div>
        </>
      ) : (
        <>
          <div className="sheet-body">
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
              <div className="seg-control" style={{ maxWidth: 440 }} role="group" aria-label="Prompt mode">
                <button
                  type="button"
                  className={`seg-btn${promptMode === 'photos' ? ' is-active' : ''}`}
                  aria-pressed={promptMode === 'photos'}
                  onClick={() => setPromptMode('photos')}
                >
                  Photos / Sketches
                </button>
                <button
                  type="button"
                  className={`seg-btn${promptMode === 'text' ? ' is-active' : ''}`}
                  aria-pressed={promptMode === 'text'}
                  onClick={() => setPromptMode('text')}
                >
                  Text Description
                </button>
                <button
                  type="button"
                  className={`seg-btn${promptMode === 'iterate' ? ' is-active' : ''}`}
                  aria-pressed={promptMode === 'iterate'}
                  onClick={() => setPromptMode('iterate')}
                >
                  Modify Current Plan
                </button>
              </div>

              <div className="seg-control" style={{ width: 120 }} role="group" aria-label="Prompt unit preference">
                <button
                  type="button"
                  className={`seg-btn mono${promptUnits === 'imperial' ? ' is-active' : ''}`}
                  aria-pressed={promptUnits === 'imperial'}
                  onClick={() => setPromptUnits('imperial')}
                >
                  ft
                </button>
                <button
                  type="button"
                  className={`seg-btn mono${promptUnits === 'metric' ? ' is-active' : ''}`}
                  aria-pressed={promptUnits === 'metric'}
                  onClick={() => setPromptUnits('metric')}
                >
                  m
                </button>
              </div>

              {currentPlan.site && (
                <span className="badge-inline is-pass">
                  <CheckCircle2 size={11} strokeWidth={1.9} />
                  Site &amp; slope context included
                </span>
              )}
            </div>

            <label className="field">
              <span className="field-label">Optional project brief or requested changes</span>
              <textarea
                className="field-textarea"
                value={userNotes}
                onChange={(e) => setUserNotes(e.target.value)}
                placeholder={
                  promptMode === 'iterate'
                    ? 'e.g. Expand the kitchen island, add a covered patio to the east, widen bedroom egress window…'
                    : 'e.g. 1,100 sq ft 2-bedroom cottage with shared wet wall, corner workspace, and south terrace…'
                }
              />
            </label>

            <div className="field">
              <div className="field-label">
                <span>Generated agent prompt (paste into Claude, ChatGPT, Gemini, or local vision LLM)</span>
                <button
                  type="button"
                  className="ui-btn ui-btn-primary"
                  style={{ minHeight: 26, fontSize: 'var(--text-xs)', padding: '0 10px' }}
                  onClick={() => void handleCopy(promptText, 'prompt')}
                >
                  {copiedId === 'prompt' ? (
                    <>
                      <Check size={12} strokeWidth={2} />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy size={12} strokeWidth={1.65} />
                      Copy Prompt
                    </>
                  )}
                </button>
              </div>
              <textarea
                readOnly
                className="code-textarea"
                value={promptText}
                style={{ minHeight: 210, background: 'var(--canvas-bg)' }}
                aria-label="Generated agent prompt"
              />
            </div>

            <div className="cli-box">
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 'var(--text-xs)', fontWeight: 600 }}>
                <Terminal size={13} strokeWidth={1.65} color="#7ea0db" />
                <span>Offline Validator CLI</span>
              </div>
              <div className="cli-row">
                <code className="cli-cmd">{CLI_VALIDATE_CMD}</code>
                <button
                  type="button"
                  className="cli-copy-btn"
                  onClick={() => void handleCopy(CLI_VALIDATE_CMD, 'cli-val')}
                >
                  {copiedId === 'cli-val' ? <Check size={11} strokeWidth={2} /> : <Copy size={11} strokeWidth={1.65} />}
                  {copiedId === 'cli-val' ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>
          </div>

          <div className="sheet-footer">
            <span style={{ fontSize: 'var(--text-xs)', color: 'var(--ink-muted)' }}>
              After receiving JSON from any agent, switch to <strong>Import Layout</strong> to validate and load it.
            </span>
            <button
              type="button"
              className="ui-btn ui-btn-primary"
              onClick={() => void handleCopy(promptText, 'prompt-footer')}
            >
              {copiedId === 'prompt-footer' ? (
                <>
                  <Check size={14} strokeWidth={2} />
                  Copied Prompt
                </>
              ) : (
                <>
                  <Copy size={14} strokeWidth={1.65} />
                  Copy Prompt
                </>
              )}
            </button>
          </div>
        </>
      )}
    </dialog>
  );
};
