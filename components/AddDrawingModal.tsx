import React, { useState, useRef, useMemo } from 'react';
import { useStore } from '../store/store';
import { validateDrawingNoUnique } from '../model/validation';
import { computeSectionFitSuggestions } from '../model/stackingSuggestions';
import type { Drawing, SectionCell } from '../model/types';
import {
  X,
  Plus,
  Trash2,
  AlertCircle,
  Sparkles,
  Layers,
  Tag,
  MapPin,
  Check,
  Boxes,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';

interface AddDrawingModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialFile?: File | null;
}

const COMMON_TYPES = [
  'Profile',
  'Extrusion',
  'Channel',
  'Recessed',
  'Suspended',
  'Bracket',
  'Panel',
  'Trim',
];

const COMMON_AREAS = [
  'Ground Floor',
  'Main Lobby',
  'First Floor',
  'Meeting Room',
  'Corridor',
  'Outdoor / Facade',
];

export const AddDrawingModal: React.FC<AddDrawingModalProps> = ({
  isOpen,
  onClose,
  initialFile = null,
}) => {
  const { drawings, addCustomDrawingWithCells, productMaster, packingRules, packingLimits } = useStore();

  const [drawingNo, setDrawingNo] = useState('');
  const [job, setJob] = useState('');
  const [rev, setRev] = useState('A');
  const [productName, setProductName] = useState('');
  const [type, setType] = useState('-');
  const [area, setArea] = useState('-');
  const [leadCode, setLeadCode] = useState('');
  const [client, setClient] = useState('');
  const [qty, setQty] = useState(4);
  const [imagePreview, setImagePreview] = useState<string | null>(null);

  const [sections, setSections] = useState<Array<{ label: string; length: string }>>([
    { label: 'S1', length: '2400' },
    { label: 'S2', length: '2400' },
    { label: 'S3', length: '1800' },
    { label: 'S4', length: '1200' },
  ]);

  const [validationError, setValidationError] = useState<string | null>(null);
  const [showMannersBreakdown, setShowMannersBreakdown] = useState<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Live Stacking & Fit Suggestion
  const fitSuggestion = useMemo(() => {
    const maxLen = sections.reduce((max, s) => Math.max(max, parseFloat(s.length) || 0), 0) || 2000;
    const tempDwg: Drawing = {
      id: 'temp',
      drawingNo: drawingNo || 'DWG-1001',
      rev: rev || 'A',
      productCode: productName || 'Linear Profile',
      productName: productName || 'Linear Profile',
      type: type || 'Profile',
      leadCode: leadCode || '',
      client: client || '',
      date: new Date().toISOString(),
      qty,
      sectionsCount: sections.length,
      areas: [],
      locations: [],
      height: 80,
      overallLengths: [maxLen],
      rcpLengths: [],
      endCapSize: null,
      isRing: /ring|moonring|circle/i.test(productName),
      amendmentNote: '',
      revisionHistory: [],
      warnings: [],
      fieldConfidence: {},
      pageNumbers: [1],
      merged: false,
    };
    const tempCell: SectionCell = {
      id: 'temp-cell',
      drawingId: 'temp',
      label: 'S1',
      length: maxLen,
      parts: [],
      partsNote: '',
      totalQty: qty,
      remainingQty: qty,
      height: 80,
      confidence: 'high',
    };
    return computeSectionFitSuggestions(tempCell, tempDwg, {
      productMaster,
      rules: packingRules,
      limits: packingLimits,
    });
  }, [sections, productName, drawingNo, rev, type, leadCode, client, qty, productMaster, packingRules, packingLimits]);

  // Initialize from dropped file if provided
  React.useEffect(() => {
    if (initialFile) {
      handleFileSelected(initialFile);
    } else if (isOpen && !drawingNo) {
      // Suggest next unique drawing number
      let num = 1001;
      while (drawings.some((d) => d.drawingNo.toLowerCase() === `dwg-${num}`)) {
        num++;
      }
      setDrawingNo(`DWG-${num}`);
      setProductName('Linear Profile Extrusion');
    }
  }, [initialFile, isOpen]);

  if (!isOpen) return null;

  const handleFileSelected = (file: File) => {
    const baseName = file.name.replace(/\.[^/.]+$/, '').trim();
    const cleanNo = baseName.replace(/[^a-zA-Z0-9_-]/g, '_').toUpperCase();
    if (!drawingNo) {
      setDrawingNo(cleanNo || 'DWG-1001');
    }
    if (!productName) {
      setProductName(baseName);
    }

    if (file.type.startsWith('image/')) {
      const reader = new FileReader();
      reader.onload = (e) => {
        setImagePreview(e.target?.result as string);
      };
      reader.readAsDataURL(file);
    }
  };

  const handleDrawingNoChange = (val: string) => {
    setDrawingNo(val);
    const check = validateDrawingNoUnique(val, drawings);
    if (!check.valid) {
      setValidationError(check.message);
    } else {
      setValidationError(null);
    }
  };

  const handleAddSection = () => {
    const nextIdx = sections.length + 1;
    setSections([...sections, { label: `S${nextIdx}`, length: '2000' }]);
  };

  const handleRemoveSection = (index: number) => {
    if (sections.length <= 1) return;
    setSections(sections.filter((_, i) => i !== index));
  };

  const handleSectionChange = (
    index: number,
    field: 'label' | 'length',
    val: string,
  ) => {
    setSections((prev) =>
      prev.map((sec, i) => (i === index ? { ...sec, [field]: val } : sec)),
    );
  };

  const handleLoadUserScenarioPreset = () => {
    setQty(4);
    setType('Extruded Profile');
    setArea('Ground Floor - Main Hall');
    setLeadCode('LF-884');
    setClient('Metro Project');
    setSections([
      { label: 'S1', length: '2400' },
      { label: 'S2', length: '2400' },
      { label: 'S3', length: '1800' },
      { label: 'S4', length: '1200' },
    ]);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedNo = drawingNo.trim();
    if (!trimmedNo) {
      setValidationError('Drawing Number is required.');
      return;
    }

    const check = validateDrawingNoUnique(trimmedNo, drawings);
    if (!check.valid) {
      setValidationError(check.message);
      return;
    }

    if (sections.length === 0) {
      setValidationError('At least one section cell is required.');
      return;
    }

    const result = addCustomDrawingWithCells({
      drawingNo: trimmedNo,
      job: job.trim(),
      rev,
      productName,
      type,
      leadCode,
      client,
      qty: Math.max(1, qty),
      sections,
      areas: area ? [{ name: area.trim(), qty: Math.max(1, qty) }] : [],
      imageUrl: imagePreview || undefined,
    });

    if (!result.success) {
      setValidationError(result.error || 'Failed to create drawing');
      return;
    }

    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs animate-fadeIn">
      <div className="bg-surface border border-token rounded-xl shadow-2xl max-w-2xl w-full max-h-[92vh] flex flex-col overflow-hidden text-main">
        {/* Header */}
        <div className="p-4 border-b border-token bg-surface-2 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-tint-primary text-primary-token rounded-lg border border-primary/30">
              <Layers size={20} />
            </div>
            <div>
              <h2 className="text-base font-bold text-main">
                Add Production Drawing & Sections
              </h2>
              <p className="text-xs text-muted mt-0.5">
                Every drawing generates isolated section cells that can be drag-dropped into packing boxes.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-muted hover:text-main hover:bg-surface rounded-lg transition-colors cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-5 overflow-y-auto space-y-4 flex-1">
          {/* Quick Preset Banner */}
          <div className="p-3 bg-tint-primary border border-primary/30 rounded-lg flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs text-primary-token">
              <Sparkles size={16} className="shrink-0" />
              <span>
                <strong>Factory Preset:</strong> 1 Drawing, 4 Section Cells, Total Qty: 4
              </span>
            </div>
            <button
              type="button"
              onClick={handleLoadUserScenarioPreset}
              className="btn-base px-3 py-1.5 text-xs font-semibold bg-primary-token text-on-primary hover:opacity-90 rounded-md transition-opacity shadow-xs cursor-pointer"
            >
              Apply 4-Sections Preset
            </button>
          </div>

          {/* Validation Error Banner */}
          {validationError && (
            <div className="p-3 bg-tint-danger border border-rose-500/40 rounded-lg text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
              <AlertCircle size={16} className="shrink-0" />
              <span>{validationError}</span>
            </div>
          )}

          {/* File Drop / Preview Row */}
          <div className="flex items-center gap-3 p-3 bg-surface-2 border border-token rounded-lg">
            {imagePreview ? (
              <div className="relative w-16 h-16 rounded-md overflow-hidden border border-token bg-surface shrink-0">
                <img
                  src={imagePreview}
                  alt="Drawing thumbnail"
                  className="w-full h-full object-cover"
                />
                <button
                  type="button"
                  onClick={() => setImagePreview(null)}
                  className="absolute top-0 right-0 p-1 bg-black/70 text-white rounded-bl-md hover:bg-black"
                >
                  <X size={12} />
                </button>
              </div>
            ) : (
              <div
                onClick={() => fileInputRef.current?.click()}
                className="w-16 h-16 rounded-md border-2 border-dashed border-token hover:border-primary hover:bg-surface flex flex-col items-center justify-center text-muted cursor-pointer shrink-0 transition-colors"
                title="Upload image or PDF thumbnail"
              >
                <Plus size={20} />
              </div>
            )}
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,.pdf"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleFileSelected(f);
              }}
            />
            <div className="flex-1 text-xs">
              <p className="font-semibold text-main">
                {imagePreview ? 'Drawing image attached' : 'Attach drawing crop / visual thumbnail (optional)'}
              </p>
              <p className="text-muted text-xs mt-0.5">
                PNG, JPG or PDF crop. Helps operators identify the profile visually.
              </p>
            </div>
          </div>

          {/* Core Info Grid */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {/* Drawing No */}
            <div className="md:col-span-2">
              <label className="col-header text-main block mb-1">
                Drawing No. <span className="text-rose-600 dark:text-rose-400">*</span>{' '}
                <span className="text-xs text-muted font-normal">
                  (Unique identifier, e.g. DWG-1001)
                </span>
              </label>
              <input
                type="text"
                required
                value={drawingNo}
                onChange={(e) => handleDrawingNoChange(e.target.value)}
                placeholder="Drawing No."
                className={`input-base w-full font-mono font-bold text-sm px-3 py-1.5 ${
                  validationError ? 'border-rose-500 bg-tint-danger' : ''
                }`}
              />
            </div>

            {/* Revision */}
            <div>
              <label className="col-header text-main block mb-1">
                Revision
              </label>
              <input
                type="text"
                value={rev}
                onChange={(e) => setRev(e.target.value.toUpperCase())}
                placeholder="A"
                className="input-base w-full font-mono text-sm px-3 py-1.5"
              />
            </div>

            {/* Job / Order */}
            <div>
              <label className="col-header text-main block mb-1">
                Job Card / Order
              </label>
              <input
                type="text"
                value={job}
                onChange={(e) => setJob(e.target.value)}
                placeholder="e.g. JB-9921"
                className="input-base w-full font-mono text-sm px-3 py-1.5"
              />
            </div>

            {/* Total Quantity */}
            <div>
              <label className="col-header text-main block mb-1">
                Total Quantity <span className="text-rose-600 dark:text-rose-400">*</span>
              </label>
              <div className="flex items-center border border-token rounded-lg overflow-hidden bg-surface">
                <button
                  type="button"
                  onClick={() => setQty(Math.max(1, qty - 1))}
                  className="px-3 py-1.5 text-xs text-muted hover:bg-surface-2"
                >
                  -
                </button>
                <input
                  type="number"
                  min="1"
                  required
                  value={qty}
                  onChange={(e) => setQty(Math.max(1, parseInt(e.target.value, 10) || 1))}
                  className="w-full font-mono text-sm text-center py-1.5 outline-none font-bold text-main bg-transparent"
                />
                <button
                  type="button"
                  onClick={() => setQty(qty + 1)}
                  className="px-3 py-1.5 text-xs text-muted hover:bg-surface-2"
                >
                  +
                </button>
              </div>
              <span className="text-xs text-muted mt-0.5 block">
                Number of complete systems to build
              </span>
            </div>

            {/* Product Code */}
            <div>
              <label className="col-header text-main block mb-1">
                Product Code / Name
              </label>
              <input
                type="text"
                value={productName}
                onChange={(e) => setProductName(e.target.value)}
                placeholder="e.g. Moon-45 Linear"
                className="input-base w-full text-xs px-3 py-1.5"
              />
            </div>

            {/* Lead Code */}
            <div>
              <label className="col-header text-main block mb-1">
                Lead Code
              </label>
              <input
                type="text"
                value={leadCode}
                onChange={(e) => setLeadCode(e.target.value)}
                placeholder="e.g. LF-001"
                className="input-base w-full font-mono text-xs px-3 py-1.5"
              />
            </div>

            {/* Client */}
            <div>
              <label className="col-header text-main block mb-1">
                Client / Project
              </label>
              <input
                type="text"
                value={client}
                onChange={(e) => setClient(e.target.value)}
                placeholder="e.g. Apex Hospital"
                className="input-base w-full text-xs px-3 py-1.5"
              />
            </div>
          </div>

          {/* Quick Categories & Common Types */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-3 border-t border-token">
            {/* Type */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="col-header text-main flex items-center gap-1.5">
                  <Tag size={14} className="text-primary-token" />
                  <span>Profile Type</span>
                </label>
              </div>
              <input
                type="text"
                value={type}
                onChange={(e) => setType(e.target.value)}
                placeholder="e.g. Profile, Extrusion"
                className="input-base w-full text-xs px-3 py-1.5 mb-2"
              />
              <div className="flex flex-wrap gap-1">
                {COMMON_TYPES.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setType(t)}
                    className={`btn-base px-2 py-0.5 rounded-md text-xs transition-colors cursor-pointer ${
                      type === t
                        ? 'bg-primary-token text-on-primary border border-primary'
                        : 'bg-surface-2 text-muted border border-token hover:bg-surface'
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>

            {/* Area */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="col-header text-main flex items-center gap-1.5">
                  <MapPin size={14} className="text-primary-token" />
                  <span>Installation Area</span>
                </label>
              </div>
              <input
                type="text"
                value={area}
                onChange={(e) => setArea(e.target.value)}
                placeholder="e.g. Ground Floor, Lobby"
                className="input-base w-full text-xs px-3 py-1.5 mb-2"
              />
              <div className="flex flex-wrap gap-1">
                {COMMON_AREAS.map((a) => (
                  <button
                    key={a}
                    type="button"
                    onClick={() => setArea(a)}
                    className={`btn-base px-2 py-0.5 rounded-md text-xs transition-colors cursor-pointer ${
                      area === a
                        ? 'bg-primary-token text-on-primary border border-primary'
                        : 'bg-surface-2 text-muted border border-token hover:bg-surface'
                    }`}
                  >
                    {a}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Section Cells Grid Definition */}
          <div className="pt-3 border-t border-token">
            <div className="flex items-center justify-between mb-2">
              <div>
                <h3 className="text-xs font-bold text-main">
                  Section Cells ({sections.length} sections)
                </h3>
                <p className="text-xs text-muted">
                  Each section will be generated as a drag-droppable cell with available quantity {qty}.
                </p>
              </div>
              <button
                type="button"
                onClick={handleAddSection}
                className="btn-base flex items-center gap-1.5 px-3 py-1 text-xs font-medium text-primary-token bg-tint-primary hover:bg-primary-token hover:text-on-primary rounded-lg transition-colors cursor-pointer"
              >
                <Plus size={14} />
                <span>Add Section</span>
              </button>
            </div>

            <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
              {sections.map((sec, idx) => (
                <div
                  key={idx}
                  className="flex items-center gap-2 p-2 bg-surface-2 border border-token rounded-lg"
                >
                  <span className="text-xs font-mono font-bold text-muted w-6 text-center">
                    #{idx + 1}
                  </span>

                  <div className="flex items-center gap-1.5">
                    <label className="text-xs text-muted">Label:</label>
                    <input
                      type="text"
                      value={sec.label}
                      onChange={(e) => handleSectionChange(idx, 'label', e.target.value)}
                      placeholder="S1"
                      className="input-base font-mono text-xs font-bold w-14 px-2 py-1 text-center"
                    />
                  </div>

                  <div className="flex items-center gap-1.5 flex-1">
                    <label className="text-xs text-muted">Length (mm):</label>
                    <input
                      type="text"
                      value={sec.length}
                      onChange={(e) => handleSectionChange(idx, 'length', e.target.value)}
                      placeholder="2400"
                      className="input-base font-mono text-xs w-full px-2 py-1"
                    />
                  </div>

                  <div className="px-2.5 py-1 bg-primary-token text-on-primary font-mono text-xs font-bold rounded-md">
                    x{qty}
                  </div>

                  {sections.length > 1 && (
                    <button
                      type="button"
                      onClick={() => handleRemoveSection(idx)}
                      className="p-1.5 text-muted hover:text-rose-600 hover:bg-tint-danger rounded-md transition-colors cursor-pointer"
                      title="Remove section"
                    >
                      <Trash2 size={15} />
                    </button>
                  )}
                </div>
              ))}
            </div>

            {/* Live Stacking & Packing Capacity Suggestion */}
            {fitSuggestion && (
              <div className="mt-3 p-3 bg-tint-primary/40 border border-primary/30 rounded-lg text-xs space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 font-bold text-primary-token">
                    <Boxes size={15} />
                    <span>Stacking Suggestion (Trained Dispatch Standards)</span>
                  </div>
                  <span className="font-mono px-2 py-0.5 rounded bg-surface border border-token text-main font-semibold text-[12px]">
                    Carton: {fitSuggestion.suggestedBoxDims.l} × {fitSuggestion.suggestedBoxDims.w} × {fitSuggestion.suggestedBoxDims.h} cm
                  </span>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 p-2 bg-surface rounded-md border border-token text-[12px]">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-muted">Fit:</span>
                    <strong className="text-primary-token font-mono">{fitSuggestion.recommendedFit} pcs / box</strong>
                    <span className="text-muted">·</span>
                    <span className="text-muted">Max:</span>
                    <span className="text-main font-mono">{fitSuggestion.maxPhysicalFit} pcs physical ({fitSuggestion.maxWeightFit} pcs wt)</span>
                  </div>
                  <span className="text-muted font-mono">
                    ~{Math.ceil((qty * sections.length) / Math.max(1, fitSuggestion.recommendedFit))} box(es) needed
                  </span>
                </div>

                {/* Collapsible toggle for every manner */}
                <div className="flex items-center justify-between pt-0.5">
                  <button
                    type="button"
                    onClick={() => setShowMannersBreakdown(!showMannersBreakdown)}
                    className="flex items-center gap-1 text-[12px] font-medium text-primary-token hover:underline cursor-pointer"
                  >
                    <span>{showMannersBreakdown ? 'Hide stacking manners' : 'View stacking manners'}</span>
                    {showMannersBreakdown ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                  </button>
                  <span className="text-[12px] text-muted truncate max-w-xs" title={fitSuggestion.recommendedManner}>
                    {fitSuggestion.allManners[0]?.description || 'standard stack'}
                  </span>
                </div>

                {showMannersBreakdown && (
                  <div className="pt-2 space-y-1 font-mono text-[12px] border-t border-token/40">
                    {fitSuggestion.allManners.map((manner, mIdx) => (
                      <div
                        key={mIdx}
                        className={`flex items-center justify-between p-1.5 rounded ${
                          manner.isOptimal ? 'bg-tint-primary font-bold text-primary-token border border-primary/30' : 'bg-surface text-muted'
                        }`}
                      >
                        <span className="flex items-center gap-1">
                          {manner.isOptimal && <Sparkles size={11} />}
                          <span>{manner.name}:</span>
                          <span className="text-main font-normal">{manner.description}</span>
                        </span>
                        <span className="text-main font-bold">
                          {manner.capacity} pcs {manner.isOptimal ? '(Optimal)' : ''}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </form>

        {/* Footer */}
        <div className="p-4 border-t border-token bg-surface-2 flex items-center justify-between">
          <button
            type="button"
            onClick={onClose}
            className="btn-base px-4 py-2 text-xs font-medium text-muted hover:text-main hover:bg-surface rounded-lg border border-token transition-colors cursor-pointer"
          >
            Cancel
          </button>

          <button
            type="button"
            onClick={handleSubmit}
            className="btn-base flex items-center gap-2 px-5 py-2 text-xs font-semibold text-on-primary bg-primary-token hover:opacity-90 rounded-lg shadow-sm transition-opacity cursor-pointer"
          >
            <Check size={15} />
            <span>Create Drawing & {sections.length} Cells</span>
          </button>
        </div>
      </div>
    </div>
  );
};
