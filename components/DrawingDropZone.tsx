import React, { useState, useRef } from 'react';
import { useStore } from '../store/store';
import { UploadCloud, Plus, ChevronRight, ChevronDown, FileText, X } from 'lucide-react';
import { AddDrawingModal } from './AddDrawingModal';
import { extractDrawingsFromPdf } from '../utils/pdfExtractor';

export const DrawingDropZone: React.FC = () => {
  const { setParsedDrawings, setReadingReport, addCustomDrawingWithCells, setClientName, setLeadCode, setJobCardNo, jobCardNo } = useStore();
  const [isDragOver, setIsDragOver] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [droppedFile, setDroppedFile] = useState<File | null>(null);
  const [isProcessingPdf, setIsProcessingPdf] = useState(false);
  const [showTextPaste, setShowTextPaste] = useState(false);
  const [pastedText, setPastedText] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);
  };

  const handleProcessFile = async (file: File) => {
    if (file.name.toLowerCase().endsWith('.pdf')) {
      try {
        setIsProcessingPdf(true);
        const arrayBuffer = await file.arrayBuffer();
        const result = await extractDrawingsFromPdf(arrayBuffer);
        if (result.parsedDrawings.length > 0) {
          if (result.jobInfo?.client) setClientName(result.jobInfo.client);
          if (result.jobInfo?.leadCode) setLeadCode(result.jobInfo.leadCode);
          if (result.jobInfo?.jobCard && !jobCardNo) setJobCardNo(result.jobInfo.jobCard);
          setParsedDrawings(result.parsedDrawings);
          setReadingReport(result.pageAudit);
          return;
        }
      } catch (err) {
        console.warn('PDF extraction fallback', err);
      } finally {
        setIsProcessingPdf(false);
      }
    }

    setDroppedFile(file);
    setIsModalOpen(true);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);

    if (e.dataTransfer.files && e.dataTransfer.files.length > 0 && e.dataTransfer.files[0]) {
      handleProcessFile(e.dataTransfer.files[0]);
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0 && e.target.files[0]) {
      handleProcessFile(e.target.files[0]);
    }
  };

  const handleParsePastedText = () => {
    if (!pastedText.trim()) return;

    // Simple heuristic line parser
    const text = pastedText.trim();
    // Look for drawing number (e.g. 6319 or DWG-1001)
    const dwgMatch = text.match(/(?:drawing|dwg|no\.?|#)?\s*([0-9]{3,6}|[A-Z]{2,4}-[0-9]{3,6})/i);
    const drawingNo: string = (dwgMatch && dwgMatch[1]) ? dwgMatch[1] : `DWG-${Math.floor(Math.random() * 9000 + 1000)}`;

    // Look for sections (e.g. S1 1543, S2 1472, etc.)
    const sectionMatches = [...text.matchAll(/S([0-9]+)\s*[:=-]?\s*([0-9]{3,5})/gi)];
    const parsedSections: Array<{ label: string; length: string }> = sectionMatches.length > 0
      ? sectionMatches.map((m) => ({ label: `S${m[1] || '1'}`, length: m[2] || '1500' }))
      : [
          { label: 'S1', length: '1543' },
          { label: 'S2', length: '1472' },
          { label: 'S3', length: '1473' },
        ];

    // Look for Qty
    const qtyMatch = text.match(/qty\s*[:=-]?\s*([0-9]+)/i);
    const qty = (qtyMatch && qtyMatch[1]) ? parseInt(qtyMatch[1], 10) : 3;

    addCustomDrawingWithCells({
      drawingNo,
      rev: 'A',
      productName: 'Custom Architectural Linear Extrusion',
      type: 'DL3C(OF)',
      qty,
      sections: parsedSections,
      areas: [{ name: 'Default Area', qty }],
    });

    setPastedText('');
    setShowTextPaste(false);
  };

  return (
    <div className="space-y-2">
      {/* Dropzone Box */}
      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onClick={() => fileInputRef.current?.click()}
        className={`relative border-2 border-dashed rounded-lg p-5 text-center cursor-pointer transition-all shadow-xs ${
          isDragOver
            ? 'border-primary-token bg-tint-primary scale-[1.01]'
            : 'border-token bg-surface hover:border-primary-token hover:bg-surface-2'
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept=".pdf,image/*"
          onChange={handleFileInputChange}
          className="hidden"
        />

        <div className="flex flex-col items-center justify-center gap-1.5 pointer-events-none">
          <div className="p-2.5 rounded-full bg-tint-primary text-primary-token mb-1">
            {isProcessingPdf ? (
              <div className="w-5 h-5 border-2 border-primary-token border-t-transparent rounded-full animate-spin" />
            ) : (
              <UploadCloud size={24} />
            )}
          </div>
          <h3 className="text-[15px] font-bold text-main tracking-tight">
            {isProcessingPdf ? 'Scanning PDF Drawing...' : 'Drop production drawing PDF here'}
          </h3>
          <p className="text-[13px] text-muted">
            or click to browse. One cell per section is created automatically.
          </p>
        </div>
      </div>

      {/* Sub-actions: "Paste drawing text instead" & "+ Add drawing manually" */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] pt-1 px-1">
        <button
          type="button"
          onClick={() => setShowTextPaste(!showTextPaste)}
          className="flex items-center gap-1 text-muted hover:text-primary-token transition-colors cursor-pointer"
        >
          {showTextPaste ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          <span>Paste drawing text instead</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setDroppedFile(null);
            setIsModalOpen(true);
          }}
          className="btn-base min-h-[30px] text-[13px] text-main bg-surface hover:bg-surface-2 border border-token px-2.5 py-1 rounded transition-colors"
        >
          <Plus size={14} />
          <span>+ Add drawing manually</span>
        </button>
      </div>

      {/* Expandable Text Paste Box */}
      {showTextPaste && (
        <div className="p-3 bg-surface border border-token rounded-lg space-y-2.5 mt-2 shadow-xs">
          <div className="flex items-center justify-between text-[13px] text-main">
            <span className="font-semibold flex items-center gap-1.5">
              <FileText size={14} className="text-primary-token" />
              <span>Paste Drawing Specification Text</span>
            </span>
            <button
              type="button"
              onClick={() => setShowTextPaste(false)}
              className="text-muted hover:text-main cursor-pointer"
            >
              <X size={15} />
            </button>
          </div>
          <textarea
            rows={3}
            value={pastedText}
            onChange={(e) => setPastedText(e.target.value)}
            placeholder="e.g. Drawing 6319 Type DL3C(OF) Qty 3&#10;S1: 1543mm, S2: 1472mm, S3: 1473mm"
            className="w-full text-[13px] font-mono p-2.5 bg-surface text-main border border-token focus:border-primary-token rounded outline-none"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowTextPaste(false)}
              className="btn-base min-h-[30px] text-[13px] text-muted hover:text-main"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleParsePastedText}
              className="btn-base min-h-[30px] text-[13px] font-semibold text-on-primary bg-primary-token border border-primary-token rounded transition-colors"
            >
              Create Drawing from Text
            </button>
          </div>
        </div>
      )}

      {/* Add Drawing Modal */}
      <AddDrawingModal
        isOpen={isModalOpen}
        onClose={() => {
          setIsModalOpen(false);
          setDroppedFile(null);
        }}
        initialFile={droppedFile}
      />
    </div>
  );
};
