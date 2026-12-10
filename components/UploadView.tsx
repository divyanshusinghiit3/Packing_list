import React, { useState, useRef } from 'react';
import { useStore } from '../store/store';
import { extractDrawingsFromPdf } from '../utils/pdfExtractor';
import { UploadCloud, FileText, AlertCircle, ArrowRight } from 'lucide-react';

export const UploadView: React.FC = () => {
  const { setParsedDrawings, setReadingReport, setView, drawings } = useStore();
  const [isDragging, setIsDragging] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const processFile = async (file: File) => {
    if (!file.name.toLowerCase().endsWith('.pdf')) {
      setErrorMessage('Please upload a PDF document (.pdf).');
      return;
    }

    setIsProcessing(true);
    setErrorMessage(null);
    setProgressText('Reading PDF file...');

    try {
      const arrayBuffer = await file.arrayBuffer();
      const result = await extractDrawingsFromPdf(arrayBuffer, (curr, total) => {
        setProgressText(`Scanning page ${curr} of ${total}...`);
      });

      if (result.parsedDrawings.length === 0) {
        setErrorMessage(
          'No drawing pages detected in this PDF. Pages must contain "Qty" and "Ship in Sections" tables.',
        );
        setIsProcessing(false);
        return;
      }

      setParsedDrawings(result.parsedDrawings);
      setReadingReport(result.pageAudit);
      // The store automatically transitions to 'review' view upon setting parsed drawings
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMessage(msg);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = () => {
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const files = e.dataTransfer.files;
    if (files && files.length > 0 && files[0]) {
      processFile(files[0]);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0 && files[0]) {
      processFile(files[0]);
    }
  };

  return (
    <div className="max-w-4xl mx-auto px-4 py-8">
      {/* Header */}
      <div className="mb-6 border-b border-token pb-4 flex items-center gap-3.5">
        <img
          src="./app-logo.png"
          alt="Packing List"
          className="h-12 w-12 rounded-xl object-contain shrink-0 shadow-sm ring-1 ring-border"
        />
        <div>
          <h1 className="text-xl font-bold text-main">Upload Production Drawings</h1>
          <p className="text-xs text-muted mt-1">
            Drop a combined production drawing PDF to extract drawings and section cells. Vector PDFs
            only (scanned documents not supported).
          </p>
        </div>
      </div>

      {/* Error Banner */}
      {errorMessage && (
        <div className="mb-6 p-4 bg-tint-danger border border-rose-500/40 rounded-xl flex items-start gap-3">
          <AlertCircle size={20} className="text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
          <div className="flex-1">
            <h2 className="text-xs font-semibold text-rose-700 dark:text-rose-300">Could not extract drawings</h2>
            <p className="text-xs text-main mt-0.5">{errorMessage}</p>
          </div>
          <button
            type="button"
            onClick={() => setErrorMessage(null)}
            className="text-xs text-muted hover:text-main cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main Drag & Drop Zone */}
      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onClick={() => !isProcessing && fileInputRef.current?.click()}
        className={`relative border-2 border-dashed rounded-xl p-12 text-center cursor-pointer transition-all duration-150 ${
          isDragging
            ? 'border-primary bg-tint-primary'
            : 'border-token bg-surface hover:border-primary hover:bg-surface-2'
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept=".pdf"
          onChange={handleFileChange}
          className="hidden"
          disabled={isProcessing}
        />

        <div className="flex flex-col items-center justify-center gap-3">
          <div className="w-14 h-14 rounded-xl bg-surface-2 flex items-center justify-center text-primary-token border border-token">
            {isProcessing ? (
              <div className="w-7 h-7 border-2 border-primary border-t-transparent rounded-full animate-spin" />
            ) : (
              <UploadCloud size={28} />
            )}
          </div>

          <div>
            <p className="text-base font-semibold text-main">
              {isProcessing ? progressText : 'Drop production drawing PDF here or click to browse'}
            </p>
            <p className="text-xs text-muted mt-1">
              Extracts text per page. Automatically skips cover approval pages and tolerance sheets.
            </p>
          </div>

          <div className="inline-flex items-center gap-2 mt-2 px-3 py-1.5 bg-surface-2 border border-token rounded-lg text-xs text-muted">
            <FileText size={15} />
            <span>Accepts combined vector PDF</span>
          </div>
        </div>
      </div>

      {/* Return to existing packing list if drawings exist */}
      {drawings.length > 0 && (
        <div className="mt-4 text-center">
          <button
            type="button"
            onClick={() => setView('main')}
            className="inline-flex items-center gap-1.5 text-xs text-primary-token hover:underline font-medium cursor-pointer"
          >
            <span>Return to active packing list ({drawings.length} drawings)</span>
            <ArrowRight size={14} />
          </button>
        </div>
      )}
    </div>
  );
};
