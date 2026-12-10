import React, { useState, useRef } from 'react';
import { useStore } from '../store/store';
import { readExcelForImport, applyImport } from '../export/excelImporter';
import type { ImportPreview } from '../export/excelImporter';
import { X, FileSpreadsheet, AlertTriangle, CheckCircle2, Upload } from 'lucide-react';

interface ExcelImportModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const ExcelImportModal: React.FC<ExcelImportModalProps> = ({ isOpen, onClose }) => {
  const store = useStore();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [mode, setMode] = useState<'merge' | 'replace'>('merge');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);

  const handleFileSelect = async (file: File) => {
    setIsLoading(true);
    setError(null);
    setPreview(null);
    setSelectedFile(file);
    try {
      const prev = await readExcelForImport(file);
      // Compute diff stats against current state
      const result = applyImport({
        mode,
        rows: prev.rows,
        locations: prev.locations,
        pallets: prev.pallets,
        currentDrawings: store.drawings,
        currentCells: store.cells,
        currentBoxes: store.boxes,
        currentPallets: store.pallets,
      });
      setPreview({
        ...prev,
        added: result.added,
        changed: result.changed,
        removed: result.removed,
        rejected: result.rejected,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setIsLoading(false);
    }
  };

  const handleApply = () => {
    if (!preview) return;

    const result = applyImport({
      mode,
      rows: preview.rows,
      locations: preview.locations,
      pallets: preview.pallets,
      currentDrawings: store.drawings,
      currentCells: store.cells,
      currentBoxes: store.boxes,
      currentPallets: store.pallets,
    });

    // Apply via backup JSON import (pushes undo, sets state)
    const backupJson = JSON.stringify({
      drawings: result.drawings,
      cells: result.cells,
      boxes: result.boxes,
      pallets: result.pallets,
      currentListName: store.currentListName,
      clientName: store.clientName,
      leadCode: store.leadCode,
      jobCardNo: result.jobCardNo || store.jobCardNo,
    });
    const importResult = store.importBackupJson(backupJson);

    if (importResult.success) {
      store.showToast(
        `Import applied: ${result.added} added, ${result.changed} updated${result.rejected.length ? ', ' + result.rejected.length + ' rejected' : ''}.`,
        'success',
      );
      onClose();
    } else {
      setError(importResult.error || 'Import failed');
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-fadeIn">
      <div className="bg-surface rounded-xl border border-token max-w-lg w-full shadow-2xl text-main">
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-token">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-tint-primary text-primary-token rounded-lg border border-primary/30">
              <FileSpreadsheet size={20} />
            </div>
            <h2 className="text-base font-bold text-main">Import Excel</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-muted hover:text-main hover:bg-surface-2 rounded-lg transition-colors cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4">
          {/* File picker */}
          <div
            onClick={() => fileInputRef.current?.click()}
            className="border-2 border-dashed border-token rounded-xl p-6 text-center cursor-pointer hover:border-primary hover:bg-tint-primary transition-colors"
          >
            <Upload size={24} className="mx-auto text-muted mb-2" />
            <p className="text-sm font-semibold text-main">
              {selectedFile ? selectedFile.name : 'Click to select Excel file (.xlsx)'}
            </p>
            <p className="text-xs text-muted mt-1">Must contain a "_data" sheet or "Packing List" sheet</p>
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleFileSelect(f);
              }}
            />
          </div>

          {/* Mode selector */}
          <div className="flex items-center gap-4 text-xs">
            <span className="font-semibold text-main">Mode:</span>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="radio" checked={mode === 'merge'} onChange={() => setMode('merge')} className="accent-primary" />
              <span className="text-main">Merge (default)</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="radio" checked={mode === 'replace'} onChange={() => setMode('replace')} className="accent-primary" />
              <span className="text-main">Replace</span>
            </label>
          </div>

          {isLoading && (
            <div className="p-4 bg-tint-primary border border-primary/30 rounded-lg text-xs text-primary-token text-center">
              Reading Excel file...
            </div>
          )}

          {error && (
            <div className="p-4 bg-tint-danger border border-rose-500/40 rounded-lg flex items-start gap-2.5 text-xs text-rose-700 dark:text-rose-300">
              <AlertTriangle size={18} className="shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {preview && !isLoading && (
            <div className="space-y-3">
              <div className="p-4 bg-emerald-500/10 border border-emerald-500/40 rounded-lg flex items-start gap-2.5">
                <CheckCircle2 size={20} className="text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                <div className="text-xs text-emerald-700 dark:text-emerald-300">
                  <p className="font-semibold">{preview.boxes} boxes, {preview.items} items</p>
                  <p className="text-xs text-muted mt-0.5">
                    {preview.added} added · {preview.changed} updated
                    {preview.rejected.length > 0 && ` · ${preview.rejected.length} rejected`}
                  </p>
                </div>
              </div>

              {preview.rejected.length > 0 && (
                <div className="p-3.5 bg-tint-warning border border-amber-500/40 rounded-lg text-xs max-h-32 overflow-y-auto">
                  <p className="font-semibold text-amber-700 dark:text-amber-300 mb-1">Rejected (qty &gt; section total):</p>
                  {preview.rejected.map((r, i) => (
                    <div key={i} className="text-amber-700 dark:text-amber-300">{r.boxLabel} / {r.sectionName}: {r.reason}</div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2.5 p-4 border-t border-token">
          <button
            type="button"
            onClick={onClose}
            className="btn-base px-3.5 py-1.5 text-xs text-muted hover:text-main hover:bg-surface-2 rounded-lg border border-token cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!preview || isLoading}
            onClick={handleApply}
            className="btn-base flex items-center gap-2 px-4 py-1.5 text-xs font-semibold text-on-primary bg-primary-token hover:opacity-90 rounded-lg disabled:opacity-40 disabled:cursor-not-allowed transition-opacity shadow-sm cursor-pointer"
          >
            <FileSpreadsheet size={15} />
            <span>Apply Import</span>
          </button>
        </div>
      </div>
    </div>
  );
};
