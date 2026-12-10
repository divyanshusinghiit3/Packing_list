import React, { useState } from 'react';
import { useStore } from '../store/store';
import { getAllUnpacked, validateAllPacked } from '../model/validation';
import { generatePackingListExcel, generateBartenderExcel } from '../export/excelExporter';
import {
  FileSpreadsheet,
  AlertTriangle,
  CheckCircle2,
  X,
  Download,
  Upload,
} from 'lucide-react';

interface ExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenImport: () => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  isOpen,
  onClose,
  onOpenImport,
}) => {
  const { drawings, cells, boxes, pallets, currentListName, config } = useStore();
  const [isExporting, setIsExporting] = useState(false);
  const [isExportingBartender, setIsExportingBartender] = useState(false);

  if (!isOpen) return null;

  const { allPacked, totalRemaining } = validateAllPacked(cells);
  const unpackedItems = getAllUnpacked(drawings, cells);

  const handleExport = async (markRemainder: boolean = false) => {
    setIsExporting(true);
    try {
      const blob = await generatePackingListExcel({
        drawings,
        cells,
        boxes,
        pallets,
        packingListNo: currentListName,
        config,
        markRemainder,
      });

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${currentListName.replace(/\s+/g, '_')}.xlsx`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      onClose();
    } catch (err) {
      alert(`Export failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsExporting(false);
    }
  };

  const handleExportBartender = async (onlyPallets: boolean = false) => {
    setIsExportingBartender(true);
    try {
      const blob = await generateBartenderExcel(
        {
          drawings,
          cells,
          boxes,
          pallets,
          packingListNo: currentListName,
          config,
        },
        { onlyPallets }
      );

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = onlyPallets
        ? `BarTender_Pallets_${currentListName.replace(/\s+/g, '_')}.xlsx`
        : `BarTender_${currentListName.replace(/\s+/g, '_')}.xlsx`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      onClose();
    } catch (err) {
      alert(`BarTender export failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsExportingBartender(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-fadeIn">
      <div className="bg-surface rounded-xl border border-token max-w-xl w-full p-6 shadow-2xl text-main">
        {/* Header */}
        <div className="flex items-center justify-between pb-3.5 border-b border-token">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-tint-primary text-primary-token rounded-lg border border-primary/30">
              <FileSpreadsheet size={20} />
            </div>
            <h2 className="text-base font-bold text-main">Export & Import</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-muted hover:text-main hover:bg-surface-2 rounded-lg transition-colors cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        {/* Content */}
        <div className="my-5 space-y-4 text-xs">
          {allPacked ? (
            <div className="p-4 bg-emerald-500/10 border border-emerald-500/40 rounded-lg flex items-center gap-3">
              <CheckCircle2 size={22} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
              <div>
                <h3 className="font-semibold text-emerald-700 dark:text-emerald-400">All units packed</h3>
                <p className="text-muted mt-0.5">
                  All {cells.reduce((s, c) => s + c.totalQty, 0)} units across {drawings.length}{' '}
                  drawings have been allocated to boxes. Ready for export.
                </p>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="p-4 bg-tint-warning border border-amber-500/40 rounded-lg flex items-start gap-3">
                <AlertTriangle size={22} className="text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <h3 className="font-semibold text-amber-700 dark:text-amber-400">
                    {totalRemaining} units unpacked
                  </h3>
                  <p className="text-muted mt-0.5">
                    You can &quot;Export anyway&quot; or finish packing first.
                  </p>
                </div>
              </div>

              {/* Unpacked items list */}
              <div className="border border-token rounded-lg p-3.5 max-h-48 overflow-y-auto bg-surface-2">
                <div className="col-header text-muted uppercase tracking-wider mb-2.5">
                  Remaining Unpacked:
                </div>
                <div className="space-y-2">
                  {unpackedItems.map((item) => (
                    <div
                      key={item.drawingNo}
                      className="flex items-center justify-between py-1.5 border-b border-token last:border-b-0"
                    >
                      <span className="font-mono font-bold text-main">
                        {item.drawingNo}
                      </span>
                      <div className="flex items-center gap-2 font-mono text-xs">
                        {item.sections.map((sec) => (
                          <span
                            key={sec.label}
                            className="px-2 py-0.5 bg-surface border border-token rounded-md"
                          >
                            {sec.label}: <strong className="text-rose-600 dark:text-rose-400">x{sec.remaining}</strong>
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="space-y-3 pt-3.5 border-t border-token">
          {/* Row 1: Export actions */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="btn-base px-3.5 py-1.5 text-xs text-muted hover:text-main hover:bg-surface-2 rounded-lg border border-token transition-colors cursor-pointer"
              >
                Cancel
              </button>

              <button
                type="button"
                disabled={isExportingBartender}
                onClick={() => handleExportBartender(false)}
                className="btn-base flex items-center gap-2 px-3.5 py-1.5 text-xs font-semibold text-primary-token bg-tint-primary hover:bg-primary-token hover:text-on-primary border border-primary/30 rounded-lg transition-colors cursor-pointer"
                title={pallets && pallets.length > 0 ? "Export BarTender format (Sheet1: Boxes with Pallet column, Pallets sheet: Pallet labels)" : "Export spreadsheet format for BarTender label software"}
              >
                <FileSpreadsheet size={15} />
                <span>{isExportingBartender ? 'Generating...' : 'Export for BarTender (.xlsx)'}</span>
              </button>

              {pallets && pallets.length > 0 && (
                <button
                  type="button"
                  disabled={isExportingBartender}
                  onClick={() => handleExportBartender(true)}
                  className="btn-base flex items-center gap-2 px-3 py-1.5 text-xs font-semibold text-primary-token bg-surface-2 hover:bg-surface border border-token rounded-lg transition-colors cursor-pointer"
                  title="Export dedicated BarTender file with only Pallet labels"
                >
                  <FileSpreadsheet size={15} />
                  <span>Pallet Labels (.xlsx)</span>
                </button>
              )}

              {!allPacked ? (
                <button
                  type="button"
                  disabled={isExporting}
                  onClick={() => handleExport(true)}
                  className="btn-base flex items-center gap-2 px-3.5 py-1.5 text-xs font-semibold text-amber-700 dark:text-amber-400 bg-tint-warning hover:opacity-90 border border-amber-500/40 rounded-lg transition-opacity cursor-pointer"
                >
                  <Download size={15} />
                  <span>Export anyway</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={isExporting}
                  onClick={() => handleExport(false)}
                  className="btn-base flex items-center gap-2 px-4 py-1.5 text-xs font-semibold text-on-primary bg-primary-token hover:opacity-90 rounded-lg transition-opacity shadow-sm cursor-pointer"
                >
                  <Download size={15} />
                  <span>{isExporting ? 'Generating...' : 'Export Excel (.xlsx)'}</span>
                </button>
              )}
            </div>
          </div>

          {/* Row 2: Import */}
          <div className="flex flex-wrap items-center gap-2.5 pt-2.5 border-t border-token">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenImport();
              }}
              className="btn-base flex items-center gap-2 px-3 py-1.5 text-xs font-medium text-primary-token bg-tint-primary hover:bg-primary-token hover:text-on-primary rounded-lg border border-primary/30 transition-colors cursor-pointer"
            >
              <Upload size={14} />
              <span>Import Excel</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
