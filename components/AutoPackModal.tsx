import React, { useState, useMemo } from 'react';
import { useStore } from '../store/store';
import { computeAutoPack } from '../model/autopack';
import {
  X,
  CheckCircle2,
  AlertTriangle,
  Play,
  RotateCcw,
  Package,
  Plus,
  ShieldCheck,
  ShieldAlert,
  FileText,
} from 'lucide-react';

interface AutoPackModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenSettingsWithFamily?: (family: string) => void;
}

export const AutoPackModal: React.FC<AutoPackModalProps> = ({
  isOpen,
  onClose,
  onOpenSettingsWithFamily,
}) => {
  const {
    drawings,
    cells,
    boxes,
    packingRules,
    productMaster,
    profileCatalog,
    packingLimits,
    applyAutoPack,
    undo,
    showToast,
  } = useStore();

  const [mergeLeftovers, setMergeLeftovers] = useState<boolean>(true);
  const [repackAll, setRepackAll] = useState<boolean>(false);
  const [applied, setApplied] = useState<boolean>(false);
  const [appliedReport, setAppliedReport] = useState<string[]>([]);
  const [appliedVerification, setAppliedVerification] = useState<any>(null);

  // Compute preview
  const preview = useMemo(() => {
    if (!isOpen) return null;
    return computeAutoPack({
      drawings,
      cells,
      existingBoxes: boxes,
      rules: packingRules,
      mergeLeftovers,
      repackAll,
      productMaster,
      profileCatalog,
      limits: packingLimits,
    });
  }, [isOpen, drawings, cells, boxes, packingRules, productMaster, profileCatalog, packingLimits, mergeLeftovers, repackAll]);

  if (!isOpen || !preview) return null;

  const handleApply = () => {
    applyAutoPack(preview.boxesToCreate, repackAll);
    setAppliedReport(preview.reportLines);
    setAppliedVerification(preview.verification);
    setApplied(true);
    showToast(
      `Auto-pack created ${preview.boxesToCreate.length} boxes successfully`,
      preview.verification.passed ? 'success' : 'error',
    );
  };

  const handleUndo = () => {
    undo();
    setApplied(false);
    showToast('Auto-pack changes undone', 'info');
    onClose();
  };

  const totalUnpackedUnits = preview.summaries.reduce((sum, s) => sum + s.totalPieces, 0);

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-in fade-in duration-150">
      <div className="bg-surface rounded-lg border border-token max-w-4xl w-full p-6 shadow-xl text-main flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-token shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-tint-primary text-primary-token rounded-md border border-primary-token">
              <Package size={20} />
            </div>
            <div>
              <h2 className="text-[17px] font-bold text-main">
                {applied ? 'Auto-Pack Report & Verification' : 'Auto-Pack Preview'}
              </h2>
              <p className="text-[13px] text-muted">
                Deterministic packing using product family rules
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-muted hover:text-main rounded transition-colors cursor-pointer"
            title="Close"
          >
            <X size={18} />
          </button>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto py-4 space-y-4 pr-1">
          {!applied ? (
            <>
              {/* Options & Controls Bar */}
              <div className="p-3.5 bg-surface-2 border border-token rounded-lg flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-6 flex-wrap">
                  {/* Merge Leftovers Switch */}
                  <label className="flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={mergeLeftovers}
                      onChange={(e) => setMergeLeftovers(e.target.checked)}
                      className="h-4 w-4 rounded accent-primary-token cursor-pointer"
                    />
                    <span className="text-[13px] font-semibold text-main">
                      Merge leftovers across drawings
                    </span>
                    <span className="text-xs text-muted font-mono">(same family &amp; mixed downlights)</span>
                  </label>

                  {/* Re-pack all Switch */}
                  <label className="flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={repackAll}
                      onChange={(e) => setRepackAll(e.target.checked)}
                      className="h-4 w-4 rounded accent-primary-token cursor-pointer"
                    />
                    <span className="text-[13px] font-semibold text-main">
                      Re-pack all
                    </span>
                    <span className="text-xs text-muted font-mono">(clears incomplete boxes first; complete boxes untouched)</span>
                  </label>
                </div>

                <div className="flex items-center gap-2">
                  <span className="chip-badge font-mono font-bold px-2.5 py-1 bg-surface border border-token rounded text-[13px]">
                    {preview.boxesToCreate.length} new boxes
                  </span>
                  <span className="chip-badge font-mono font-bold px-2.5 py-1 bg-tint-primary text-primary-token border border-primary-token rounded text-[13px]">
                    {totalUnpackedUnits} pieces
                  </span>
                </div>
              </div>

              {/* Warnings (e.g. Unknown Family) */}
              {preview.warnings.length > 0 && (
                <div className="space-y-2">
                  {preview.warnings.map((w, idx) => (
                    <div
                      key={idx}
                      className="p-3 bg-tint-danger border border-danger/40 rounded-lg flex items-center justify-between gap-3 text-[13px] text-danger"
                    >
                      <div className="flex items-center gap-2">
                        <AlertTriangle size={16} className="shrink-0" />
                        <div>
                          <span className="font-bold">Drawing {w.drawingNo}:</span>{' '}
                          <span>No packing rule for <code className="font-mono font-bold bg-surface px-1 py-0.5 rounded">{w.family}</code> (skipped)</span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          if (onOpenSettingsWithFamily) {
                            onOpenSettingsWithFamily(w.family);
                          }
                        }}
                        className="btn-base bg-surface border border-danger text-danger text-[12px] px-2.5 py-1 font-semibold hover:bg-danger hover:text-white"
                      >
                        <Plus size={13} />
                        <span>Add rule</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Per-Drawing Summary Table */}
              <div>
                <h3 className="section-title text-[14px] font-bold text-main mb-2">
                  Per-Drawing Packing Plan
                </h3>
                <div className="border border-token rounded-md overflow-hidden">
                  <table className="w-full text-[13px] text-left border-collapse">
                    <thead className="bg-surface-2 border-b border-token text-muted font-semibold">
                      <tr>
                        <th className="p-2.5">Drawing</th>
                        <th className="p-2.5">Product Family</th>
                        <th className="p-2.5 text-center">Lights</th>
                        <th className="p-2.5 text-center">Sections</th>
                        <th className="p-2.5 text-center">Pieces</th>
                        <th className="p-2.5 text-center">Boxes</th>
                        <th className="p-2.5 text-center">Leftover</th>
                        <th className="p-2.5">Box Dimensions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-token font-mono">
                      {preview.summaries.map((s, idx) => (
                        <tr key={idx} className="hover:bg-surface-2/40 transition-colors">
                          <td className="p-2.5 font-bold text-main">DRW {s.drawing.drawingNo}</td>
                          <td className="p-2.5 text-muted">{s.family}</td>
                          <td className="p-2.5 text-center">{s.totalLights}</td>
                          <td className="p-2.5 text-center">{s.sectionsPerLight}</td>
                          <td className="p-2.5 text-center font-bold text-main">{s.totalPieces}</td>
                          <td className="p-2.5 text-center font-bold text-primary-token">{s.boxesCount}</td>
                          <td className="p-2.5 text-center text-muted">
                            {s.leftoverPieces > 0 ? `${s.leftoverPieces} pcs` : '-'}
                          </td>
                          <td className="p-2.5 text-muted">{s.boxDimsSummary}</td>
                        </tr>
                      ))}
                      {preview.summaries.length === 0 && (
                        <tr>
                          <td colSpan={8} className="p-4 text-center text-muted">
                            No drawings available to pack.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Proposed Boxes List */}
              {preview.boxesToCreate.length > 0 && (
                <div>
                  <h3 className="section-title text-[14px] font-bold text-main mb-2">
                    Proposed Boxes ({preview.boxesToCreate.length})
                  </h3>
                  <div className="space-y-2 max-h-52 overflow-y-auto pr-1">
                    {preview.boxesToCreate.map((b, idx) => {
                      const totalPcs = b.lines.reduce((sum, l) => sum + l.qty, 0);
                      return (
                        <div
                          key={b.id || idx}
                          className="p-2.5 bg-surface-2 border border-token rounded-md flex flex-wrap items-center justify-between gap-2 text-[13px] font-mono"
                        >
                          <div className="flex flex-wrap items-center gap-2.5">
                            <span className="font-bold text-main">{b.name}</span>
                            <span className="chip-badge bg-surface border border-token px-2 py-0.5 rounded font-bold">
                              {totalPcs} pcs
                            </span>
                            {b.dims && (
                              <span className="text-muted">
                                {b.dims.l}×{b.dims.w}×{b.dims.h} cm
                              </span>
                            )}
                            {b.isMixedDownlight && (
                              <span className="chip-badge bg-tint-primary text-primary-token border border-primary-token/30 px-2 py-0.5 rounded font-sans font-semibold text-[12px]">
                                Mixed
                              </span>
                            )}
                            {b.fillPct !== undefined && (
                              <span className="text-[12px] text-muted font-sans">
                                {b.fillPct}% full
                              </span>
                            )}
                            {b.laneDescriptions && b.laneDescriptions.length > 0 && b.isMixedDownlight && (
                              <span className="text-[12px] text-main font-sans truncate max-w-md">
                                {b.laneDescriptions[0]}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-3 text-muted text-[12px]">
                            {b.note && <span className="text-primary-token font-bold">{b.note}</span>}
                            {b.accessories && <span className="truncate max-w-xs">{b.accessories}</span>}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          ) : (
            /* Applied View: Report & Verification */
            <div className="space-y-4">
              {/* Verification status card */}
              <div
                className={`p-4 rounded-lg border ${
                  appliedVerification?.passed
                    ? 'bg-tint-success border-success-token text-success-token'
                    : 'bg-tint-danger border-danger text-danger'
                }`}
              >
                <div className="flex items-center gap-2.5 font-bold text-[15px]">
                  {appliedVerification?.passed ? (
                    <>
                      <ShieldCheck size={20} />
                      <span>Verification Passed: All units packed correctly!</span>
                    </>
                  ) : (
                    <>
                      <ShieldAlert size={20} />
                      <span>Verification Failed: Discrepancies detected</span>
                    </>
                  )}
                </div>

                {/* Display any mismatches in bright red, never hidden */}
                {appliedVerification?.errors && appliedVerification.errors.length > 0 && (
                  <div className="mt-3 p-3 bg-surface border border-danger rounded text-danger text-[13px] font-mono space-y-1">
                    <div className="font-bold uppercase text-[12px]">Mismatches:</div>
                    {appliedVerification.errors.map((err: string, i: number) => (
                      <div key={i} className="flex items-start gap-1.5">
                        <span>•</span>
                        <span>{err}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Auto-pack report: one line per box with the reason */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <h3 className="section-title text-[14px] font-bold text-main flex items-center gap-1.5">
                    <FileText size={16} className="text-primary-token" />
                    <span>Auto-pack Report</span>
                  </h3>
                  <span className="text-[12px] text-muted font-mono">
                    {appliedReport.length} boxes recorded
                  </span>
                </div>
                <div className="p-3 bg-surface-2 border border-token rounded-md max-h-72 overflow-y-auto font-mono text-[13px] text-main space-y-1">
                  {appliedReport.map((line, idx) => (
                    <div key={idx} className="flex items-center gap-2 py-0.5">
                      <span className="text-muted w-8 shrink-0">{idx + 1}.</span>
                      <span>{line}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="flex items-center justify-between pt-3 border-t border-token shrink-0">
          <div>
            {applied && (
              <button
                type="button"
                onClick={handleUndo}
                className="btn-base bg-surface border border-token text-main hover:bg-surface-2"
                title="Undo auto-pack and restore previous state"
              >
                <RotateCcw size={15} />
                <span>One-Click Undo</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            {!applied ? (
              <>
                <button
                  type="button"
                  onClick={onClose}
                  className="btn-base bg-surface border border-token text-main hover:bg-surface-2"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleApply}
                  disabled={preview.boxesToCreate.length === 0}
                  className="btn-base bg-primary-token border-primary-token text-on-primary font-bold shadow-xs disabled:opacity-50 cursor-pointer"
                >
                  <Play size={15} />
                  <span>Apply Auto-Pack ({preview.boxesToCreate.length} Boxes)</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={onClose}
                className="btn-base bg-primary-token border-primary-token text-on-primary font-bold shadow-xs cursor-pointer"
              >
                <CheckCircle2 size={16} />
                <span>Done</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
