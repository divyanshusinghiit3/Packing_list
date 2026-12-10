import React from 'react';
import type { Drawing } from '../model/types';
import { AlertTriangle } from 'lucide-react';

interface DeleteDrawingModalProps {
  drawing: Drawing;
  hasBoxedUnits: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export const DeleteDrawingModal: React.FC<DeleteDrawingModalProps> = ({
  drawing,
  hasBoxedUnits,
  onConfirm,
  onCancel,
}) => {
  return (
    <div className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-fadeIn">
      <div className="bg-surface rounded-xl border border-token max-w-md w-full p-6 shadow-2xl text-main">
        <div className="flex items-start gap-3">
          <div className="p-2.5 bg-tint-danger border border-rose-500/40 text-rose-600 dark:text-rose-400 rounded-lg shrink-0">
            <AlertTriangle size={20} />
          </div>
          <div>
            <h2 className="text-sm font-bold text-main">
              Delete Drawing <span className="font-mono">{drawing.drawingNo}</span>?
            </h2>
            <p className="text-xs text-muted mt-1">
              {hasBoxedUnits
                ? 'This drawing has units already packed into boxes. Deleting it will remove the drawing and all its cells, returning or clearing those units from all boxes.'
                : 'Are you sure you want to remove this drawing and its section cells?'}
            </p>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2.5 mt-5 pt-3.5 border-t border-token">
          <button
            type="button"
            onClick={onCancel}
            className="btn-base px-3.5 py-1.5 text-xs text-muted hover:text-main hover:bg-surface-2 rounded-lg border border-token transition-colors cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="btn-base px-4 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg shadow-sm transition-colors cursor-pointer"
          >
            Delete Drawing
          </button>
        </div>
      </div>
    </div>
  );
};
