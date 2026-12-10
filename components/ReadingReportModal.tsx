import React from 'react';
import { X, CheckCircle2, AlertTriangle, FileText, Table } from 'lucide-react';
import type { PageAuditEntry } from '../parser/parse-pdf';

interface ReadingReportModalProps {
  isOpen: boolean;
  onClose: () => void;
  report: PageAuditEntry[] | null;
}

export const ReadingReportModal: React.FC<ReadingReportModalProps> = ({
  isOpen,
  onClose,
  report,
}) => {
  if (!isOpen || !report || report.length === 0) return null;

  const totalPages = report.length;
  const drawingPages = report.filter((r) => r.pageType === 'drawing' || r.pageType === 'rcp');
  const totalLocRows = report.reduce((sum, r) => sum + (r.locationRows || 0), 0);
  const totalFlags = report.reduce((sum, r) => sum + (r.flags?.length || 0), 0);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs animate-fadeIn">
      <div className="bg-surface border border-token rounded-xl shadow-2xl w-full max-w-4xl max-h-[85vh] flex flex-col overflow-hidden text-main">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-token bg-surface-2">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-tint-primary border border-primary/40 rounded-lg text-primary-token">
              <FileText size={20} />
            </div>
            <div>
              <h2 className="text-base font-bold text-main tracking-wide">
                PDF Reading Report
              </h2>
              <p className="text-xs text-muted">
                Inspection results across {totalPages} page{totalPages !== 1 ? 's' : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-muted hover:text-main hover:bg-surface-2 rounded-lg transition-colors cursor-pointer"
          >
            <X size={20} />
          </button>
        </div>

        {/* Stats summary banner */}
        <div className="grid grid-cols-4 gap-3 px-6 py-3.5 bg-surface-2/60 border-b border-token text-center text-xs">
          <div className="p-2.5 bg-surface border border-token rounded-lg">
            <div className="col-header text-muted">Total Pages</div>
            <div className="text-lg font-bold text-main font-mono mt-0.5">{totalPages}</div>
          </div>
          <div className="p-2.5 bg-surface border border-token rounded-lg">
            <div className="col-header text-muted">Drawing Pages</div>
            <div className="text-lg font-bold text-emerald-600 dark:text-emerald-400 font-mono mt-0.5">{drawingPages.length}</div>
          </div>
          <div className="p-2.5 bg-surface border border-token rounded-lg">
            <div className="col-header text-muted">Location Rows</div>
            <div className="text-lg font-bold text-amber-600 dark:text-amber-400 font-mono mt-0.5">{totalLocRows}</div>
          </div>
          <div className="p-2.5 bg-surface border border-token rounded-lg">
            <div className="col-header text-muted">Flags / Warnings</div>
            <div className={`text-lg font-bold font-mono mt-0.5 ${totalFlags > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-muted'}`}>
              {totalFlags}
            </div>
          </div>
        </div>

        {/* Table content */}
        <div className="flex-1 overflow-y-auto px-6 py-4">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-token text-muted col-header uppercase tracking-wider bg-surface-2">
                <th className="py-2.5 px-3">Page</th>
                <th className="py-2.5 px-3">Drawing No.</th>
                <th className="py-2.5 px-3">Tables Found</th>
                <th className="py-2.5 px-3">Sections (Found / Ship)</th>
                <th className="py-2.5 px-3 text-center">Location Rows</th>
                <th className="py-2.5 px-3">Flags / Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-token">
              {report.map((item) => {
                const isDrawing = item.pageType === 'drawing' || item.pageType === 'rcp';
                const hasFlags = item.flags && item.flags.length > 0;
                const secMismatch =
                  item.declaredSections !== null &&
                  item.declaredSections !== undefined &&
                  item.declaredSections !== item.sectionsFound;

                return (
                  <tr
                    key={item.pageNumber}
                    className={`hover:bg-surface-2 transition-colors ${
                      hasFlags ? 'bg-tint-warning/40' : ''
                    }`}
                  >
                    <td className="py-2.5 px-3 font-mono font-semibold text-main">
                      #{item.pageNumber}
                    </td>

                    <td className="py-2.5 px-3 font-mono font-bold">
                      {item.drawingNo ? (
                        <span className="text-primary-token">{item.drawingNo}</span>
                      ) : (
                        <span className="text-muted italic capitalize">{item.pageType}</span>
                      )}
                    </td>

                    <td className="py-2.5 px-3">
                      {isDrawing ? (
                        <span className="inline-flex items-center gap-1.5 text-main">
                          <Table size={13} className="text-emerald-600 dark:text-emerald-400" />
                          <span>{item.tablesFound ?? 1} table</span>
                        </span>
                      ) : (
                        <span className="text-muted">-</span>
                      )}
                    </td>

                    <td className="py-2.5 px-3">
                      {isDrawing ? (
                        <span
                          className={`font-mono ${
                            secMismatch ? 'text-rose-600 dark:text-rose-400 font-bold' : 'text-main'
                          }`}
                        >
                          {item.sectionsFound ?? 0}
                          {item.declaredSections !== null && item.declaredSections !== undefined ? (
                            <span className="text-muted"> / {item.declaredSections}</span>
                          ) : (
                            ''
                          )}
                        </span>
                      ) : (
                        <span className="text-muted">-</span>
                      )}
                    </td>

                    <td className="py-2.5 px-3 text-center font-mono font-semibold">
                      {isDrawing ? (
                        <span className="text-emerald-600 dark:text-emerald-400">{item.locationRows ?? 0}</span>
                      ) : (
                        <span className="text-muted">-</span>
                      )}
                    </td>

                    <td className="py-2.5 px-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {item.flags && item.flags.length > 0 ? (
                          item.flags.map((flag, idx) => {
                            const isCheck = flag.toLowerCase().includes('check') || flag.toLowerCase().includes('disagreement');
                            const isFallback = flag.toLowerCase().includes('fallback');
                            return (
                              <span
                                key={idx}
                                className={`chip-badge inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md font-semibold border ${
                                  isCheck
                                    ? 'bg-tint-danger text-rose-700 dark:text-rose-300 border-rose-500/40'
                                    : isFallback
                                      ? 'bg-tint-warning text-amber-700 dark:text-amber-300 border-amber-500/40'
                                      : 'bg-tint-primary text-primary-token border-primary/40'
                                }`}
                              >
                                {isCheck ? <AlertTriangle size={12} /> : <CheckCircle2 size={12} />}
                                {flag}
                              </span>
                            );
                          })
                        ) : isDrawing ? (
                          <span className="chip-badge inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md font-medium bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30">
                            <CheckCircle2 size={12} />
                            Verified
                          </span>
                        ) : (
                          <span className="text-muted text-xs">{item.summary}</span>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end px-6 py-3.5 border-t border-token bg-surface-2">
          <button
            type="button"
            onClick={onClose}
            className="btn-base px-4 py-2 text-xs font-semibold bg-surface border border-token text-main hover:bg-surface-2 rounded-lg transition-colors cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
