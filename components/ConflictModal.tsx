import React, { useState } from 'react';
import { useStore } from '../store/store';
import { hasBoxedQuantity, validateDrawingNoUnique } from '../model/validation';
import { AlertTriangle, ArrowRight } from 'lucide-react';

export const ConflictModal: React.FC = () => {
  const { conflicts, resolveConflict, cells, boxes, drawings } = useStore();
  const [newNumberInput, setNewNumberInput] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);

  if (conflicts.length === 0) return null;

  const currentConflict = conflicts[0];
  if (!currentConflict) return null;

  const { existing, incoming } = currentConflict;
  const isBoxed = hasBoxedQuantity(existing.id, cells, boxes);

  const handleKeepBoth = () => {
    const val = validateDrawingNoUnique(newNumberInput, drawings);
    if (!val.valid) {
      setValidationError(val.message);
      return;
    }
    resolveConflict(incoming.drawingNo, 'keep-both', newNumberInput.trim());
    setNewNumberInput('');
    setValidationError(null);
  };

  return (
    <div className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-fadeIn">
      <div className="bg-surface rounded-xl border border-token max-w-2xl w-full p-6 shadow-2xl text-main">
        {/* Header */}
        <div className="flex items-center gap-3 pb-4 border-b border-token">
          <div className="p-2.5 bg-tint-warning border border-amber-500/40 text-amber-600 dark:text-amber-400 rounded-lg">
            <AlertTriangle size={20} />
          </div>
          <div>
            <h2 className="text-base font-bold text-main">
              Duplicate Drawing Detected: <span className="font-mono">{incoming.drawingNo}</span>
            </h2>
            <p className="text-xs text-muted mt-0.5">
              Conflict {conflicts.length} remaining. This drawing number already exists in your list.
            </p>
          </div>
        </div>

        {/* Side by side comparison */}
        <div className="grid grid-cols-2 gap-4 my-5">
          {/* Existing */}
          <div className="border border-token rounded-lg p-4 bg-surface-2">
            <div className="col-header text-muted uppercase tracking-wider mb-2.5">
              Current in List
            </div>
            <div className="space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-muted">Drawing No:</span>
                <span className="font-mono font-bold text-main">{existing.drawingNo}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted">Revision:</span>
                <span className="font-mono text-main">{existing.rev || '–'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted">Product:</span>
                <span className="text-main truncate max-w-[130px]">{existing.productName || '–'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted">Quantity:</span>
                <span className="font-mono font-semibold text-main">{existing.qty}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted">Sections:</span>
                <span className="font-mono text-main">{existing.sectionsCount}</span>
              </div>
              <div className="pt-2 border-t border-token text-xs">
                {isBoxed ? (
                  <span className="text-amber-600 dark:text-amber-400 font-semibold flex items-center gap-1">
                    <AlertTriangle size={13} />
                    <span>Warning: Units currently packed in boxes.</span>
                  </span>
                ) : (
                  <span className="text-muted">No units packed in boxes yet.</span>
                )}
              </div>
            </div>
          </div>

          {/* Incoming */}
          <div className="border border-primary/40 rounded-lg p-4 bg-tint-primary">
            <div className="col-header text-primary-token uppercase tracking-wider mb-2.5">
              Incoming from PDF
            </div>
            <div className="space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-muted">Drawing No:</span>
                <span className="font-mono font-bold text-primary-token">{incoming.drawingNo}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted">Revision:</span>
                <span className="font-mono text-main">{incoming.rev || '–'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted">Product:</span>
                <span className="text-main truncate max-w-[130px]">{incoming.productName || '–'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted">Quantity:</span>
                <span className="font-mono font-semibold text-main">{incoming.qty ?? '–'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted">Sections:</span>
                <span className="font-mono text-main">{incoming.sectionsCount ?? '–'}</span>
              </div>
            </div>
          </div>
        </div>

        {/* Resolution Options */}
        <div className="space-y-3 pt-4 border-t border-token">
          <div className="text-xs font-semibold text-main">Choose an action:</div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {/* Option 1: Skip */}
            <button
              type="button"
              onClick={() => resolveConflict(incoming.drawingNo, 'skip')}
              className="p-3.5 text-left border border-token rounded-lg hover:border-primary hover:bg-surface-2 transition-colors cursor-pointer"
            >
              <div className="text-xs font-bold text-main">Skip incoming</div>
              <div className="text-xs text-muted mt-1">Keep existing drawing as is. Ignore incoming page.</div>
            </button>

            {/* Option 2: Replace existing */}
            <button
              type="button"
              disabled={isBoxed}
              onClick={() => resolveConflict(incoming.drawingNo, 'replace')}
              className={`p-3.5 text-left border rounded-lg transition-colors ${
                isBoxed
                  ? 'border-token bg-surface-2 opacity-50 cursor-not-allowed'
                  : 'border-token hover:border-rose-500 hover:bg-tint-danger cursor-pointer'
              }`}
            >
              <div className="text-xs font-bold text-main">Replace existing</div>
              <div className="text-xs text-muted mt-1">
                {isBoxed ? 'Blocked: already packed in boxes' : 'Overwrite existing drawing and reset cells.'}
              </div>
            </button>

            {/* Option 3: Keep both */}
            <div className="p-3.5 border border-primary/40 rounded-lg bg-surface-2">
              <div className="text-xs font-bold text-primary-token">Keep both (rename)</div>
              <div className="text-xs text-muted mt-1 mb-2">Assign new drawing number to incoming:</div>
              <div className="flex gap-2">
                <input
                  type="text"
                  placeholder="e.g. 6594B"
                  value={newNumberInput}
                  onChange={(e) => {
                    setNewNumberInput(e.target.value);
                    setValidationError(null);
                  }}
                  className="input-base w-full text-xs font-mono px-2.5 py-1.5"
                />
                <button
                  type="button"
                  onClick={handleKeepBoth}
                  disabled={!newNumberInput.trim()}
                  className="btn-base px-3 py-1.5 bg-primary-token text-on-primary text-xs font-medium rounded-md disabled:opacity-40 hover:opacity-90 shrink-0 cursor-pointer"
                >
                  <ArrowRight size={14} />
                </button>
              </div>
              {validationError && (
                <div className="text-xs text-rose-600 dark:text-rose-400 mt-1.5 font-medium">{validationError}</div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
