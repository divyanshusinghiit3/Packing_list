import React, { useState, useEffect } from 'react';
import { X, CheckCircle2, XCircle, Play, Loader2, Award } from 'lucide-react';
import { extractDrawingsFromPdf } from '../utils/pdfExtractor';
import sampleDictJson from '../config/sample-dictionary.json';

export const SAMPLE_DICTIONARY: Record<string, { rows: number; qty?: number }> = sampleDictJson;

export interface TestResultItem {
  drawingNo: string;
  expectedRows: number;
  actualRows: number;
  expectedQty?: number;
  actualQty?: number;
  pass: boolean;
  message?: string;
}

interface SelfTestModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const SelfTestModal: React.FC<SelfTestModalProps> = ({ isOpen, onClose }) => {
  const [isRunning, setIsRunning] = useState(false);
  const [results, setResults] = useState<TestResultItem[] | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const runTest = async () => {
    setIsRunning(true);
    setErrorMsg(null);
    try {
      // Fetch the workspace sample PDFs
      const [resp1765, resp1327] = await Promise.all([
        fetch('/fixtures/1765_salesforce_bangalore.pdf'),
        fetch('/fixtures/1327_gmr_airport.pdf'),
      ]);

      if (!resp1765.ok || !resp1327.ok) {
        throw new Error('Sample fixture PDFs could not be loaded from /fixtures/');
      }

      const [buf1765, buf1327] = await Promise.all([
        resp1765.arrayBuffer(),
        resp1327.arrayBuffer(),
      ]);

      const [res1765, res1327] = await Promise.all([
        extractDrawingsFromPdf(buf1765),
        extractDrawingsFromPdf(buf1327),
      ]);

      const allDrawings = [...res1765.parsedDrawings, ...res1327.parsedDrawings];
      const drwMap = new Map<string, (typeof allDrawings)[0]>();
      for (const d of allDrawings) {
        drwMap.set(d.drawingNo, d);
      }

      const items: TestResultItem[] = [];
      const logLines: string[] = ['--- SELF-TEST RESULTS ---'];

      for (const [drwNo, expected] of Object.entries(SAMPLE_DICTIONARY)) {
        const d = drwMap.get(drwNo);
        if (!d) {
          items.push({
            drawingNo: drwNo,
            expectedRows: expected.rows,
            actualRows: 0,
            pass: false,
            message: 'Drawing not found',
          });
          logLines.push(`${drwNo}: FAIL (not found)`);
          continue;
        }

        const actualRows = d.locations.length;
        const rowsMatch = actualRows === expected.rows;
        const qtyMatch = expected.qty === undefined || d.qty === expected.qty;
        const pass = rowsMatch && qtyMatch;

        items.push({
          drawingNo: drwNo,
          expectedRows: expected.rows,
          actualRows,
          expectedQty: expected.qty,
          actualQty: d.qty ?? undefined,
          pass,
        });

        const statusStr = pass ? 'PASS' : 'FAIL';
        const qtyStr = expected.qty !== undefined ? `, qty ${d.qty}` : '';
        logLines.push(`${drwNo}: ${statusStr} (${actualRows} rows${qtyStr})`);
      }

      console.log(logLines.join('\n'));
      setResults(items);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      console.error('Self-test error:', err);
    } finally {
      setIsRunning(false);
    }
  };

  useEffect(() => {
    if (isOpen && !results && !isRunning) {
      runTest();
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const passCount = results ? results.filter((r) => r.pass).length : 0;
  const totalCount = results ? results.length : Object.keys(SAMPLE_DICTIONARY).length;
  const isAllPass = results ? passCount === totalCount : false;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs animate-fadeIn">
      <div className="bg-surface border border-token rounded-xl shadow-2xl w-full max-w-3xl max-h-[85vh] flex flex-col overflow-hidden text-main">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-token bg-surface-2">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-tint-primary border border-primary/40 rounded-lg text-primary-token">
              <Award size={20} />
            </div>
            <div>
              <h2 className="text-base font-bold text-main tracking-wide">
                Workspace Self-Test Suite
              </h2>
              <p className="text-xs text-muted">
                Dictionary verification against sample drawing PDFs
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

        {/* Status banner */}
        <div className="flex items-center justify-between px-6 py-3 bg-surface-2/60 border-b border-token">
          <div className="flex items-center gap-2">
            {isRunning ? (
              <span className="inline-flex items-center gap-1.5 text-xs text-amber-600 dark:text-amber-400 font-medium">
                <Loader2 size={14} className="animate-spin" />
                Parsing sample PDFs live...
              </span>
            ) : results ? (
              <span
                className={`chip-badge inline-flex items-center gap-1.5 font-bold px-3 py-1 rounded-md border ${
                  isAllPass
                    ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/40'
                    : 'bg-tint-danger text-rose-700 dark:text-rose-400 border-rose-500/40'
                }`}
              >
                {isAllPass ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
                {passCount} / {totalCount} Drawings Passed ({Math.round((passCount / totalCount) * 100)}%)
              </span>
            ) : (
              <span className="text-xs text-muted">Ready to run</span>
            )}
          </div>

          <button
            type="button"
            onClick={runTest}
            disabled={isRunning}
            className="btn-base flex items-center gap-2 px-4 py-2 bg-primary-token text-on-primary font-semibold rounded-lg hover:opacity-90 disabled:opacity-40 transition-opacity cursor-pointer text-xs"
          >
            {isRunning ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
            <span>Run self-test</span>
          </button>
        </div>

        {errorMsg && (
          <div className="mx-6 my-3 p-3 bg-tint-danger border border-rose-500/40 rounded-lg text-xs text-rose-700 dark:text-rose-300">
            {errorMsg}
          </div>
        )}

        {/* Results table */}
        <div className="flex-1 overflow-y-auto px-6 py-4">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-token text-muted col-header uppercase tracking-wider bg-surface-2">
                <th className="py-2.5 px-3">Drawing No.</th>
                <th className="py-2.5 px-3">Expected Rows</th>
                <th className="py-2.5 px-3">Actual Rows</th>
                <th className="py-2.5 px-3">Qty Check</th>
                <th className="py-2.5 px-3 text-center">Result</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-token">
              {results ? (
                results.map((r) => (
                  <tr
                    key={r.drawingNo}
                    className={`hover:bg-surface-2 transition-colors ${
                      r.pass ? '' : 'bg-tint-danger/40'
                    }`}
                  >
                    <td className="py-2.5 px-3 font-mono font-bold text-primary-token">
                      {r.drawingNo}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-muted">
                      {r.expectedRows} rows
                    </td>
                    <td className="py-2.5 px-3 font-mono text-main">
                      {r.actualRows} rows
                    </td>
                    <td className="py-2.5 px-3 font-mono text-muted">
                      {r.expectedQty !== undefined ? (
                        <span>
                          expected qty {r.expectedQty}{' '}
                          {r.actualQty !== undefined && `(actual: ${r.actualQty})`}
                        </span>
                      ) : (
                        '-'
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      {r.pass ? (
                        <span className="chip-badge inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md font-bold bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/40">
                          <CheckCircle2 size={13} /> PASS
                        </span>
                      ) : (
                        <span className="chip-badge inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md font-bold bg-tint-danger text-rose-700 dark:text-rose-400 border border-rose-500/40">
                          <XCircle size={13} /> FAIL
                        </span>
                      )}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-muted">
                    Click "Run self-test" to evaluate sample PDFs dictionary.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-6 py-3.5 border-t border-token bg-surface-2">
          <span className="text-xs text-muted font-mono">
            Results also printed to developer console (F12)
          </span>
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
