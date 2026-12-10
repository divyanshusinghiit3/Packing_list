import React, { useState, useEffect } from 'react';
import { useDraggable } from '@dnd-kit/core';
import { v4 as uuid } from 'uuid';
import type { Drawing, SectionCell, AreaEntry, LocationEntry } from '../model/types';
import { useStore } from '../store/store';
import { DeleteDrawingModal } from './DeleteDrawingModal';
import { VerifyLocationsModal } from './VerifyLocationsModal';
import { LocationPickerModal } from './LocationPickerModal';
import { hasBoxedQuantity } from '../model/validation';
import { getPackedQtyForLocationSection, computeLiveLightAllocations, formatLightNo } from '../model/locations';
import {
  GripVertical,
  Plus,
  X,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  Eye,
  Box as BoxIcon,
  FileText,
  Check,
  Boxes,
  Sparkles,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { analyzeDrawingLengths } from '../model/lengthReader';
import { findProductInMaster } from '../model/productMaster';
import { findProfileSpec } from '../config/profileCatalog';
import { findRuleForDrawing } from '../model/packingRules';
import { computeSectionFitSuggestions, type SectionFitSuggestion } from '../model/stackingSuggestions';

interface DrawingCardProps {
  drawing: Drawing;
  cells: SectionCell[];
  selectedCellIds: Set<string>;
  onToggleCellSelect: (cellId: string, e: React.MouseEvent) => void;
  liveAllocations?: import('../model/locations').LiveLightAllocation;
}

interface SectionRowProps {
  cell: SectionCell;
  drawing: Drawing;
  isSelected: boolean;
  onToggleSelect: (e: React.MouseEvent) => void;
  onPackOne: () => void;
  onPackAll: () => void;
  onDeleteCell: () => void;
  onUpdateQty: (qty: number) => void;
  onUpdateField: (field: 'label' | 'length' | 'height', val: string) => void;
  onUpdateParts: (parts: string) => void;
  confidenceBadge?: 'verified' | 'solved' | 'check' | 'none';
  sourceTooltip?: string;
  fitSuggestion?: SectionFitSuggestion;
}

const SectionRow: React.FC<SectionRowProps> = ({
  cell,
  drawing,
  isSelected,
  onToggleSelect,
  onPackOne,
  onPackAll,
  onDeleteCell,
  onUpdateQty,
  onUpdateField,
  onUpdateParts,
  confidenceBadge,
  sourceTooltip,
  fitSuggestion,
}) => {
  const isFullyPacked = cell.remainingQty === 0;
  const maxBoxWeightKg = useStore((s) => s.packingLimits.maxBoxWeightKg);

  // Local state for editable fields
  const [qtyInput, setQtyInput] = useState(String(cell.totalQty));
  const [labelInput, setLabelInput] = useState(cell.label);
  const [lenInput, setLenInput] = useState(cell.length ? String(cell.length) : '');
  const [heightInput, setHeightInput] = useState(cell.height ? String(cell.height) : '');
  const [partsInput, setPartsInput] = useState(
    cell.partsNote || (cell.parts && cell.parts.length > 0 ? cell.parts.map(p => `EC-${p.ecNumber}: ${p.length} mm`).join(' + ') : '')
  );

  useEffect(() => {
    setQtyInput(String(cell.totalQty));
  }, [cell.totalQty]);

  useEffect(() => {
    setLabelInput(cell.label);
  }, [cell.label]);

  useEffect(() => {
    setLenInput(cell.length ? String(cell.length) : '');
  }, [cell.length]);

  useEffect(() => {
    setHeightInput(cell.height ? String(cell.height) : '');
  }, [cell.height]);

  useEffect(() => {
    setPartsInput(
      cell.partsNote || (cell.parts && cell.parts.length > 0 ? cell.parts.map(p => `EC-${p.ecNumber}: ${p.length} mm`).join(' + ') : '')
    );
  }, [cell.partsNote, cell.parts]);

  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `cell-${cell.id}`,
    disabled: isFullyPacked,
    data: {
      type: 'cell',
      cellId: cell.id,
      drawingId: drawing.id,
      drawingNo: drawing.drawingNo,
      label: cell.label,
      length: cell.length,
      remainingQty: cell.remainingQty,
      cellType: cell.type || drawing.type,
      area: cell.area || (drawing.areas[0]?.name),
    },
  });

  const commitQty = (raw: string) => {
    const val = parseInt(raw, 10);
    if (!isNaN(val) && val >= 1) {
      onUpdateQty(val);
      setQtyInput(String(val));
    } else {
      setQtyInput(String(cell.totalQty));
    }
  };

  return (
    <tr
      ref={setNodeRef}
      className={`border-b border-token transition-colors text-[15px] ${
        isDragging
          ? 'opacity-30 bg-tint-primary'
          : isSelected
            ? 'bg-tint-primary'
            : 'bg-surface hover:bg-surface-2'
      }`}
    >
      {/* Checkbox column */}
      <td className="py-2.5 px-2 text-center w-8">
        <input
          type="checkbox"
          checked={isSelected}
          onChange={(e) => onToggleSelect(e as unknown as React.MouseEvent)}
          className="w-4 h-4 accent-emerald-600 rounded cursor-pointer"
        />
      </td>

      {/* Grip drag handle */}
      <td className="py-2.5 px-1 text-center w-8">
        <div
          {...attributes}
          {...(!isFullyPacked ? listeners : {})}
          className={`inline-flex p-1 ${
            isFullyPacked ? 'text-muted opacity-40 cursor-not-allowed' : 'text-muted hover:text-primary-token cursor-grab active:cursor-grabbing'
          }`}
          title="Drag row to pack into a box"
        >
          <GripVertical size={16} />
        </div>
      </td>

      {/* Section Label */}
      <td className="py-2.5 px-2 font-mono font-bold text-main">
        <input
          type="text"
          value={labelInput}
          onChange={(e) => setLabelInput(e.target.value)}
          onBlur={() => onUpdateField('label', labelInput)}
          onKeyDown={(e) => e.key === 'Enter' && onUpdateField('label', labelInput)}
          className="input-base w-16 text-center font-bold text-primary-token h-[34px] min-h-[34px]"
        />
      </td>

      {/* Length mm */}
      <td className="py-2.5 px-2 font-mono text-main">
        <div className="flex items-center gap-1.5 justify-center">
          <input
            type="number"
            value={lenInput}
            placeholder="0"
            onChange={(e) => setLenInput(e.target.value)}
            onBlur={() => onUpdateField('length', lenInput)}
            onKeyDown={(e) => e.key === 'Enter' && onUpdateField('length', lenInput)}
            className="input-base w-24 text-center font-mono h-[34px] min-h-[34px]"
          />
          {confidenceBadge && (
            <span
              className={`p-1 rounded cursor-help ${
                confidenceBadge === 'verified'
                  ? 'text-success hover:bg-tint-success'
                  : confidenceBadge === 'solved'
                    ? 'text-primary-token hover:bg-tint-primary'
                    : confidenceBadge === 'none'
                      ? 'text-muted hover:bg-surface'
                      : 'text-danger hover:bg-tint-danger'
              }`}
              title={`${sourceTooltip || 'Length source'}\nStatus: ${confidenceBadge}\nAI: AI check unavailable`}
            >
              {confidenceBadge === 'verified' && <CheckCircle2 size={15} />}
              {confidenceBadge === 'solved' && <Check size={15} />}
              {confidenceBadge === 'check' && <AlertTriangle size={15} />}
              {confidenceBadge === 'none' && <FileText size={15} />}
            </span>
          )}
        </div>
      </td>

      {/* JOINTS / CUTS (MM) BREAKDOWN */}
      <td className="py-2.5 px-2 font-mono text-main">
        <input
          type="text"
          value={partsInput}
          placeholder="e.g. EC-1: 1543, EC-2: 885"
          onChange={(e) => setPartsInput(e.target.value)}
          onBlur={() => onUpdateParts(partsInput)}
          onKeyDown={(e) => e.key === 'Enter' && onUpdateParts(partsInput)}
          className="input-base w-60 sm:w-80 font-mono h-[34px] min-h-[34px]"
          title="Length of each joint / cut"
        />
      </td>

      {/* Height mm */}
      <td className="py-2.5 px-2 font-mono text-muted">
        <input
          type="number"
          value={heightInput}
          placeholder="80"
          onChange={(e) => setHeightInput(e.target.value)}
          onBlur={() => onUpdateField('height', heightInput)}
          onKeyDown={(e) => e.key === 'Enter' && onUpdateField('height', heightInput)}
          className="input-base w-20 text-center font-mono h-[34px] min-h-[34px]"
        />
      </td>

      {/* STACK & FIT SUGGESTION COLUMN */}
      <td className="py-2.5 px-2 text-center whitespace-nowrap">
        {fitSuggestion ? (
          <div
            className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full font-mono text-[12px] font-semibold bg-tint-primary text-primary-token border border-primary/25 cursor-pointer shadow-2xs hover:bg-primary/10 transition-colors"
            title={`Recommended Fit: ${fitSuggestion.recommendedFit} pcs/box\nStacking: ${fitSuggestion.recommendedManner}\nDimensional Max: ${fitSuggestion.maxPhysicalFit} pcs could fit\nWeight Limit: ${fitSuggestion.maxWeightFit} pcs max @ ${maxBoxWeightKg}kg box\nBox Size: ${fitSuggestion.suggestedBoxDims.l} × ${fitSuggestion.suggestedBoxDims.w} × ${fitSuggestion.suggestedBoxDims.h} cm`}
          >
            <Boxes size={12} className="shrink-0" />
            <span>~{fitSuggestion.recommendedFit} pcs</span>
          </div>
        ) : (
          <span className="text-muted font-mono text-xs">-</span>
        )}
      </td>

      {/* EDITABLE QUANTITY BOX */}
      <td className="py-2.5 px-2 text-center w-24">
        <input
          type="number"
          min="1"
          value={qtyInput}
          onChange={(e) => setQtyInput(e.target.value)}
          onBlur={(e) => commitQty(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commitQty(qtyInput);
            if (e.key === 'Escape') setQtyInput(String(cell.totalQty));
          }}
          className="input-base w-16 text-center font-mono font-bold text-main h-[34px] min-h-[34px]"
          title={`Total section quantity: ${cell.totalQty}`}
        />
      </td>

      {/* Status Badge */}
      <td className="py-2.5 px-2 text-center">
        {isFullyPacked ? (
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full chip-badge font-semibold text-success-token bg-tint-success border border-success-token">
            <CheckCircle2 size={14} />
            <span>Packed</span>
          </span>
        ) : (
          <span className="inline-flex items-center px-3 py-1 rounded-full chip-badge font-medium text-muted bg-surface-2 border border-token">
            {cell.remainingQty} left
          </span>
        )}
      </td>

      {/* +1 Pack button */}
      <td className="py-2.5 px-1 text-center w-14">
        <button
          type="button"
          disabled={isFullyPacked}
          onClick={onPackOne}
          className="btn-base min-h-[32px] px-2.5 py-1 text-[13px] font-mono font-bold text-main bg-surface hover:bg-primary-token hover:text-white border border-token rounded disabled:opacity-20 disabled:cursor-not-allowed shadow-xs"
          title="Pack 1 unit into selected box"
        >
          +1
        </button>
      </td>

      {/* All Pack button */}
      <td className="py-2.5 px-1 text-center w-14">
        <button
          type="button"
          disabled={isFullyPacked}
          onClick={onPackAll}
          className="btn-base min-h-[32px] px-2.5 py-1 text-[13px] font-mono font-bold text-main bg-surface hover:bg-primary-token hover:text-white border border-token rounded disabled:opacity-20 disabled:cursor-not-allowed shadow-xs"
          title={`Pack all remaining (${cell.remainingQty}) units`}
        >
          All
        </button>
      </td>

      {/* X Delete button */}
      <td className="py-2.5 px-2 text-center w-8">
        <button
          type="button"
          onClick={onDeleteCell}
          className="btn-base min-h-[30px] p-1 text-danger hover:bg-tint-danger rounded transition-colors"
          title="Remove section cell"
        >
          <X size={15} />
        </button>
      </td>
    </tr>
  );
};

interface LocationSectionChipProps {
  drawing: Drawing;
  cell: SectionCell;
  loc: LocationEntry;
  targetBoxId?: string;
}

const LocationSectionChip: React.FC<LocationSectionChipProps> = ({
  drawing,
  cell,
  loc,
  targetBoxId,
}) => {
  const { packCell, boxes } = useStore();
  const locQty = loc.qty ?? 1;
  const packedQty = getPackedQtyForLocationSection(boxes, cell.id, loc.id);
  const leftQty = Math.max(0, locQty - packedQty);
  const isDone = leftQty === 0;

  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `loc-chip-${cell.id}-${loc.id}`,
    disabled: isDone,
    data: {
      type: 'location-chip',
      cellId: cell.id,
      locationId: loc.id,
      drawingId: drawing.id,
      drawingNo: drawing.drawingNo,
      label: cell.label,
      length: cell.length,
      remainingQty: leftQty,
      cellType: loc.type || cell.type || drawing.type,
      area: loc.area,
    },
  });

  return (
    <div
      ref={setNodeRef}
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded chip-badge font-mono border transition-all ${
        isDragging
          ? 'opacity-30'
          : isDone
            ? 'bg-surface-2 text-muted border-token cursor-not-allowed opacity-60'
            : 'bg-tint-primary text-primary-token border-primary-token hover:border-primary-token'
      }`}
    >
      <button
        type="button"
        disabled={isDone}
        {...attributes}
        {...(!isDone ? listeners : {})}
        onClick={(e) => {
          e.stopPropagation();
          if (targetBoxId && !isDone) {
            packCell(cell.id, targetBoxId, 1, loc.id);
          }
        }}
        className={`font-bold ${isDone ? '' : 'cursor-pointer hover:underline'}`}
        title={
          isDone
            ? 'All units packed for this location'
            : 'Click to pack 1 unit into active box (or drag to any box)'
        }
      >
        {leftQty}/{locQty}
      </button>

      {!isDone && leftQty > 1 && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            if (targetBoxId) {
              packCell(cell.id, targetBoxId, leftQty, loc.id);
            }
          }}
          className="text-[12px] px-1.5 py-0.2 bg-primary-token text-on-primary hover:brightness-110 rounded font-sans cursor-pointer transition-colors"
          title="Pack all remaining units for this location"
        >
          All
        </button>
      )}
    </div>
  );
};

export const DrawingCard: React.FC<DrawingCardProps> = ({
  drawing,
  cells,
  selectedCellIds,
  onToggleCellSelect,
  liveAllocations: propLiveAllocations,
}) => {
  const {
    updateDrawing,
    deleteDrawing,
    updateSectionQty,
    updateDrawingQty,
    updateSectionCell,
    addSectionCell,
    removeSectionCell,
    packCell,
    packAllSectionsForLocation,
    packSelectedLocations,
    activeBoxId,
    boxes,
    drawings: allDrawings,
    updateSectionCellParts,
  } = useStore();

  const liveAllocations = React.useMemo(
    () => propLiveAllocations || computeLiveLightAllocations(allDrawings, cells, boxes),
    [propLiveAllocations, allDrawings, cells, boxes],
  );

  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [showVerifyModal, setShowVerifyModal] = useState(false);
  const [pickerCell, setPickerCell] = useState<SectionCell | null>(null);
  const [selectedLocIds, setSelectedLocIds] = useState<Set<string>>(new Set());
  const [drawingQtyInput, setDrawingQtyInput] = useState(String(drawing.qty));
  const [drawingNoInput, setDrawingNoInput] = useState(drawing.drawingNo);
  const [productCodeInput, setProductCodeInput] = useState(drawing.productCode || '');
  const [typeInput, setTypeInput] = useState(drawing.type);
  const [revInput, setRevInput] = useState(drawing.rev || '');

  useEffect(() => {
    setProductCodeInput(drawing.productCode || '');
  }, [drawing.productCode]);

  useEffect(() => {
    setDrawingNoInput(drawing.drawingNo);
  }, [drawing.drawingNo]);

  useEffect(() => {
    setTypeInput(drawing.type);
  }, [drawing.type]);

  useEffect(() => {
    setRevInput(drawing.rev || '');
  }, [drawing.rev]);

  const hasBoxed = hasBoxedQuantity(drawing.id, cells, boxes);

  const handleCommitDrawingQty = (raw: string) => {
    const val = parseInt(raw, 10);
    if (!isNaN(val) && val >= 1) {
      updateDrawingQty(drawing.id, val);
      setDrawingQtyInput(String(val));
    } else {
      setDrawingQtyInput(String(drawing.qty));
    }
  };

  const handleSaveHeaderField = (field: 'drawingNo' | 'type' | 'rev' | 'productCode', value: string) => {
    if (value !== undefined) {
      updateDrawing(drawing.id, { [field]: value.trim() });
    }
  };

  const handleAddSection = () => {
    const nextNum = cells.length + 1;
    addSectionCell(drawing.id, `S${nextNum}`, 1500);
    if (overallSugg) {
      showToast(
        `Section S${nextNum} (1500 mm) added. Stacking fit: ${overallSugg.recommendedFit} pcs/box (up to ${overallSugg.maxPhysicalFit} pcs could fit in ${overallSugg.suggestedBoxDims.l}×${overallSugg.suggestedBoxDims.w}×${overallSugg.suggestedBoxDims.h} cm box)`,
        'info',
      );
    }
  };

  const targetBoxId = activeBoxId || boxes[0]?.id;
  const totalDrawingUnits = cells.reduce((sum, c) => sum + c.totalQty, 0);

  const productMaster = useStore((s) => s.productMaster);
  const packingRules = useStore((s) => s.packingRules);
  const profileCatalog = useStore((s) => s.profileCatalog);
  const packingLimits = useStore((s) => s.packingLimits);
  const setDrawingPcsPerBox = useStore((s) => s.setDrawingPcsPerBox);
  const showToast = useStore((s) => s.showToast);

  const [showStackAdvisor, setShowStackAdvisor] = useState(false);

  // Compute fit suggestions for each cell
  const cellSuggestions = React.useMemo(() => {
    const map = new Map<string, SectionFitSuggestion>();
    for (const c of cells) {
      map.set(
        c.id,
        computeSectionFitSuggestions(c, drawing, {
          productMaster,
          rules: packingRules,
          limits: packingLimits,
          profileCatalog,
        }),
      );
    }
    return map;
  }, [cells, drawing, productMaster, packingRules, packingLimits, profileCatalog]);

  const activePcsPerBox = React.useMemo(() => {
    const prod = findProductInMaster(drawing.productName || drawing.productCode, productMaster);
    const rule = findRuleForDrawing(drawing, packingRules);
    const spec = findProfileSpec(
      [drawing.productName, drawing.productCode, prod?.name, prod?.catName].filter(
        (t): t is string => Boolean(t && t.trim()),
      ),
      profileCatalog,
    );
    if (rule?.userEdited && rule.pcsPerBox > 0) return rule.pcsPerBox;
    if ((prod as any)?.pcsPerBoxUserEdited && prod?.pcsPerBoxRuleCap) return prod.pcsPerBoxRuleCap;
    if (spec?.userEdited && spec.pcsPerBox && spec.pcsPerBox > 0) return spec.pcsPerBox;
    if (rule?.pcsPerBox && rule.pcsPerBox > 0) return rule.pcsPerBox;
    if (spec?.pcsPerBox && spec.pcsPerBox > 0) return spec.pcsPerBox;
    return prod?.pcsPerBoxRuleCap ?? null;
  }, [drawing, productMaster, packingRules, profileCatalog]);

  const [pcsPerBoxInput, setPcsPerBoxInput] = useState(
    activePcsPerBox !== null ? String(activePcsPerBox) : '',
  );

  useEffect(() => {
    setPcsPerBoxInput(activePcsPerBox !== null ? String(activePcsPerBox) : '');
  }, [activePcsPerBox]);

  const handleCommitPcsPerBox = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      setPcsPerBoxInput(activePcsPerBox !== null ? String(activePcsPerBox) : '');
      return;
    }
    const parsed = parseInt(trimmed, 10);
    if (!isNaN(parsed) && parsed >= 1 && parsed <= 500) {
      setDrawingPcsPerBox(drawing.id, parsed);
      setPcsPerBoxInput(String(parsed));
    } else {
      setPcsPerBoxInput(activePcsPerBox !== null ? String(activePcsPerBox) : '');
    }
  };

  const overallSugg = React.useMemo(() => {
    if (cells.length === 0) return null;
    const longestCell = cells.reduce(
      (max, c) => ((c.length || 0) > (max.length || 0) ? c : max),
      cells[0]!,
    );
    return cellSuggestions.get(longestCell.id) || null;
  }, [cells, cellSuggestions]);

  const lengthAnalysis = React.useMemo(() => {
    const prod = findProductInMaster(drawing.productName || drawing.productCode, productMaster);
    return analyzeDrawingLengths(drawing, allDrawings, cells, prod);
  }, [drawing, allDrawings, cells, productMaster]);

  return (
    <div className="bg-surface border border-token rounded-lg shadow-xs transition-all text-main">
      {/* Top Header Row: 16px padding */}
      <div className="p-4 border-b border-token bg-surface-2 rounded-t-lg">
        {/* Row 1: Drawing No tag */}
        <div className="flex items-center gap-2 flex-wrap mb-2.5">
          <span className="font-mono chip-badge font-bold text-main px-2.5 py-1 bg-surface border border-token rounded">
            DWG #{drawing.drawingNo}
          </span>
          {drawing.productCode && (
            <span className="font-mono text-[13px] text-primary-token font-semibold px-2.5 py-0.5 bg-tint-primary border border-primary-token rounded truncate max-w-3xl">
              {drawing.productCode}
            </span>
          )}
          {lengthAnalysis && (
            <span
              className={`font-mono text-xs font-bold px-2.5 py-0.5 rounded border flex items-center gap-1 ${
                lengthAnalysis.checksumBadge === 'verified'
                  ? 'bg-tint-success border-success text-success'
                  : lengthAnalysis.checksumBadge === 'solved'
                    ? 'bg-tint-primary border-primary-token text-primary-token'
                    : lengthAnalysis.checksumBadge === 'none'
                      ? 'bg-surface border-token text-muted'
                      : 'bg-tint-danger border-danger text-danger'
              }`}
              title={`${lengthAnalysis.checksumMessage}\nAI check: AI check unavailable`}
            >
              {lengthAnalysis.checksumBadge === 'verified' && <CheckCircle2 size={12} />}
              {lengthAnalysis.checksumBadge === 'solved' && <Check size={12} />}
              {lengthAnalysis.checksumBadge === 'check' && <AlertTriangle size={12} />}
              {lengthAnalysis.checksumBadge === 'none' && <FileText size={12} />}
              <span>
                {lengthAnalysis.checksumBadge === 'solved'
                  ? 'solved by checksum'
                  : lengthAnalysis.checksumBadge === 'verified'
                    ? 'verified'
                    : lengthAnalysis.checksumBadge === 'none'
                      ? 'no length data'
                      : 'length mismatch'}
              </span>
            </span>
          )}
        </div>

        {/* Primary Header Controls */}
        <div className="grid grid-cols-2 sm:grid-cols-12 gap-3 items-center">
          {/* DRAWING NO. (2 cols) */}
          <div className="col-span-2">
            <label className="col-header text-muted block mb-1">
              DRAWING NO.
            </label>
            <input
              type="text"
              value={drawingNoInput}
              onChange={(e) => setDrawingNoInput(e.target.value)}
              onBlur={() => handleSaveHeaderField('drawingNo', drawingNoInput)}
              onKeyDown={(e) => e.key === 'Enter' && handleSaveHeaderField('drawingNo', drawingNoInput)}
              className="input-base w-full font-mono font-bold"
            />
          </div>

          <div className="col-span-5">
            <label className="col-header text-muted block mb-1">
              DRW NO. - PRODUCT CODE
            </label>
            <input
              type="text"
              value={productCodeInput}
              onChange={(e) => setProductCodeInput(e.target.value)}
              onBlur={() => handleSaveHeaderField('productCode', productCodeInput)}
              onKeyDown={(e) => e.key === 'Enter' && handleSaveHeaderField('productCode', productCodeInput)}
              placeholder="Enter product code..."
              className="input-base w-full font-mono"
            />
          </div>

          {/* TYPE (2 cols) */}
          <div className="col-span-2">
            <label className="col-header text-muted block mb-1">
              TYPE
            </label>
            <input
              type="text"
              value={typeInput}
              onChange={(e) => setTypeInput(e.target.value)}
              onBlur={() => handleSaveHeaderField('type', typeInput)}
              onKeyDown={(e) => e.key === 'Enter' && handleSaveHeaderField('type', typeInput)}
              placeholder="–"
              className="input-base w-full font-semibold text-center"
            />
          </div>

          {/* DRAWING QTY: EDITABLE QUANTITY BOX (2 cols) */}
          <div className="col-span-2">
            <label className="col-header text-muted block mb-1">
              DRAWING QTY
            </label>
            <input
              type="number"
              min="1"
              value={drawingQtyInput}
              onChange={(e) => setDrawingQtyInput(e.target.value)}
              onBlur={(e) => handleCommitDrawingQty(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleCommitDrawingQty(drawingQtyInput);
                if (e.key === 'Escape') setDrawingQtyInput(String(drawing.qty));
              }}
              className="input-base w-full font-mono font-bold text-primary-token text-center"
              title="Drawing total quantity. Editing updates drawing and all its sections."
            />
          </div>

          {/* REV (1 col) */}
          <div className="col-span-1">
            <label className="col-header text-muted block mb-1">
              REV
            </label>
            <input
              type="text"
              value={revInput}
              onChange={(e) => setRevInput(e.target.value)}
              onBlur={() => handleSaveHeaderField('rev', revInput)}
              onKeyDown={(e) => e.key === 'Enter' && handleSaveHeaderField('rev', revInput)}
              placeholder="–"
              title={drawing.revDisagreement ? 'Revision mismatch between sheets: using drawing sheet Rev' : undefined}
              className={`input-base w-full font-mono font-bold text-center ${drawing.revDisagreement ? '!text-danger !border-danger !bg-tint-danger' : ''}`}
            />
          </div>

          {/* Remove Drawing Button (1 col) */}
          <div className="col-span-1 flex items-end justify-end">
            <button
              type="button"
              onClick={() => {
                if (hasBoxed) {
                  setShowDeleteModal(true);
                } else if (window.confirm(`Delete drawing ${drawing.drawingNo}?`)) {
                  deleteDrawing(drawing.id);
                }
              }}
              className="btn-base min-h-[36px] text-danger hover:bg-tint-danger border border-token px-2.5 py-1"
              title="Remove entire drawing"
            >
              <Trash2 size={15} />
              <span>Del</span>
            </button>
          </div>
        </div>

        {/* Locations Table (Type | Floor | Zone | Area | Qty | Section Chips) */}
        {(() => {
          const locs: LocationEntry[] = (drawing.locations && drawing.locations.length > 0)
            ? drawing.locations
            : (drawing.areas ? drawing.areas.map(a => ({
                id: uuid(),
                type: a.type || drawing.type || '',
                floor: a.floor || '',
                zone: a.zone || '',
                area: a.area || a.name || '',
                qty: a.qty ?? null,
                raw: a.raw,
              })) : []);

          const updateLocations = (newLocs: LocationEntry[]) => {
            const syncedAreas: AreaEntry[] = newLocs.map((l: LocationEntry) => {
              const parts = [
                (l.floor && l.floor !== '-') ? l.floor : '',
                (l.zone && l.zone !== '-') ? (l.zone.toLowerCase().startsWith('zone') ? l.zone : `Zone ${l.zone}`) : '',
                (l.area && l.area !== '-') ? l.area : '',
              ].filter(Boolean);
              const entry: AreaEntry = {
                name: parts.join(' - ') || (l.area && l.area !== '-' ? l.area : '-'),
                qty: typeof l.qty === 'number' && l.qty > 0 ? l.qty : 1,
                floor: l.floor || undefined,
                zone: l.zone || undefined,
                area: l.area || undefined,
                type: l.type || undefined,
              };
              if (l.raw) {
                Object.defineProperty(entry, 'raw', {
                  value: l.raw,
                  enumerable: false,
                  writable: true,
                  configurable: true,
                });
              }
              return entry;
            });
            updateDrawing(drawing.id, {
              locations: newLocs,
              areas: syncedAreas,
            });
          };

          const sumTableQty = locs.reduce((sum, l) => sum + (l.qty ?? 0), 0);
          const hasQtyMismatch = locs.length > 0 && drawing.qty > 0 && sumTableQty !== drawing.qty;
          const verifiedCount = locs.filter(l => l.status === 'verified').length;
          const checkCount = locs.filter(l => l.status === 'check').length;

          return (
            <div className="mt-3.5 pt-3 border-t border-token">
              {/* Soft warning badge if sum(table Qty) != drawing.qty */}
              {hasQtyMismatch && (
                <div className="mb-2.5 px-3 py-1.5 bg-tint-warning border border-warning rounded flex items-center gap-2 text-[13px] text-warning-token font-medium">
                  <AlertTriangle size={15} className="shrink-0" />
                  <span>Table Qty total ({sumTableQty}) differs from Drawing Qty ({drawing.qty})</span>
                </div>
              )}

              <div className="flex items-center justify-between gap-2 mb-2.5 flex-wrap">
                <div className="flex items-center gap-2">
                  <span className="section-title text-main">
                    LOCATIONS
                  </span>
                  <span className="chip-badge font-mono px-2 py-0.5 bg-surface-2 border border-token rounded text-main font-semibold">
                    {locs.length} {locs.length === 1 ? 'row' : 'rows'}
                  </span>

                  {/* Review / Verify button with counters */}
                  {locs.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowVerifyModal(true)}
                      className={`btn-base min-h-[32px] text-[13px] px-3 py-1 border cursor-pointer ${
                        checkCount > 0
                          ? 'bg-tint-danger text-danger border-danger hover:bg-danger hover:text-white'
                          : 'bg-tint-success text-success-token border-success-token hover:bg-success hover:text-white'
                      }`}
                      title="Open side-by-side verification view"
                    >
                      <Eye size={14} />
                      <span>Verify ({verifiedCount} verified{checkCount > 0 ? `, ${checkCount} check` : ''})</span>
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {selectedLocIds.size > 0 && targetBoxId && (
                    <button
                      type="button"
                      onClick={() => {
                        packSelectedLocations(drawing.id, Array.from(selectedLocIds), targetBoxId);
                        setSelectedLocIds(new Set());
                      }}
                      className="btn-base min-h-[32px] text-[13px] font-bold text-on-primary bg-primary-token border border-primary-token shadow-xs"
                    >
                      <BoxIcon size={14} />
                      <span>Pack {selectedLocIds.size} Selected</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      const newRow: LocationEntry = {
                        id: uuid(),
                        type: drawing.type || '',
                        floor: '',
                        zone: '',
                        area: '',
                        qty: locs.length === 0 && drawing.qty ? drawing.qty : 1,
                        status: 'user_confirmed',
                      };
                      updateLocations([...locs, newRow]);
                    }}
                    className="btn-base min-h-[32px] text-[13px] font-semibold text-primary-token bg-tint-primary border border-primary-token hover:bg-primary-token hover:text-white shadow-xs"
                  >
                    <Plus size={14} />
                    <span>Add Row</span>
                  </button>
                </div>
              </div>

              {locs.length === 0 ? (
                <div className="text-muted italic text-[14px] py-3 px-4 bg-surface border border-token rounded text-center">
                  No locations specified. Click &quot;Add Row&quot; to add a location.
                </div>
              ) : (
                <div className="w-full overflow-x-auto rounded border border-token bg-surface shadow-2xs">
                  <table className="w-full text-left text-[15px] border-collapse">
                    <thead className="sticky top-0 z-10 bg-surface-2">
                      <tr className="border-b border-token col-header text-muted">
                        <th className="py-2.5 px-2 w-8 text-center">
                          <input
                            type="checkbox"
                            checked={locs.length > 0 && selectedLocIds.size === locs.length}
                            onChange={(e) => {
                              if (e.target.checked) setSelectedLocIds(new Set(locs.map(l => l.id)));
                              else setSelectedLocIds(new Set());
                            }}
                            className="w-4 h-4 accent-emerald-600 rounded cursor-pointer"
                            title="Select all rows"
                          />
                        </th>
                        <th className="py-2.5 px-2 w-20 text-center font-bold text-main whitespace-nowrap">Light No.</th>
                        <th className="py-2.5 px-1 w-16 text-center">Status</th>
                        <th className="py-2.5 px-2.5 w-28 min-w-[100px]">Floor</th>
                        <th className="py-2.5 px-2.5 w-24 min-w-[80px]">Zone</th>
                        <th className="py-2.5 px-2.5 min-w-[220px]">Area</th>
                        <th className="py-2.5 px-2 w-20 text-center">Qty</th>
                        {cells.map((c) => (
                          <th key={c.id} className="py-2.5 px-2 text-center font-mono text-primary-token">
                            {c.label}
                          </th>
                        ))}
                        <th className="py-2.5 px-2 w-14 text-center">Pack</th>
                        <th className="py-2.5 px-2 w-8 text-center">Del</th>
                      </tr>
                    </thead>
                    <tbody>
                      {locs.map((row, idx) => {
                        const isBlankQty = row.qty === null || row.qty === undefined || isNaN(row.qty);
                        const isCheck = row.status === 'check';
                        const isVerified = row.status === 'verified';
                        const isConfirmed = row.status === 'user_confirmed';
                        const isSelected = selectedLocIds.has(row.id);
                        const isZebraEven = idx % 2 === 0;
                        const locQty = row.qty ?? 1;
                        const hasRemaining = cells.some(
                          (c) => getPackedQtyForLocationSection(boxes, c.id, row.id) < locQty
                        );
                        const rowUnits = liveAllocations.locationLights.get(`${drawing.id}:${row.id}`);
                        // Single-line compact range e.g. "1-11", full list in tooltip
                        const lightNoDisplay = rowUnits && rowUnits.length > 0 ? formatLightNo(rowUnits) : '-';
                        const lightNoFullList = rowUnits && rowUnits.length > 0 ? rowUnits.join(', ') : '';

                        return (
                          <tr
                            key={row.id || idx}
                            className={`h-[40px] max-h-[40px] transition-colors border-b border-token ${
                              isCheck
                                ? 'bg-tint-danger text-main'
                                : isSelected
                                  ? 'bg-tint-primary text-main'
                                  : isZebraEven
                                    ? 'bg-surface hover:bg-surface-2'
                                    : 'bg-surface-2/40 hover:bg-surface-2'
                            }`}
                          >
                            {/* Checkbox */}
                            <td className="h-[40px] py-1 px-1.5 text-center">
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={(e) => {
                                  e.stopPropagation();
                                  setSelectedLocIds((prev) => {
                                    const next = new Set(prev);
                                    if (next.has(row.id)) next.delete(row.id);
                                    else next.add(row.id);
                                    return next;
                                  });
                                }}
                                className="w-4 h-4 accent-emerald-600 rounded cursor-pointer"
                              />
                            </td>

                            {/* Read-Only Compact Light No. on ONE line with tooltip */}
                            <td
                              className="h-[40px] py-1 px-2 text-center font-mono font-bold text-main select-all whitespace-nowrap overflow-hidden text-ellipsis max-w-[90px]"
                              title={lightNoFullList || '-'}
                            >
                              {lightNoDisplay === '-' ? <span className="text-muted">-</span> : lightNoDisplay}
                            </td>

                            {/* Status Column with Icon & Word */}
                            <td className="h-[40px] py-1 px-1 text-center whitespace-nowrap">
                              {row.aiCheckStatus ? (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded chip-badge font-semibold bg-tint-warning text-warning-token border border-warning" title="AI check unavailable offline">
                                  <span>AI off</span>
                                </span>
                              ) : isCheck ? (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded chip-badge font-semibold bg-tint-danger text-danger border border-danger" title="Disagreement / Needs check">
                                  <AlertTriangle size={13} />
                                  <span>Check</span>
                                </span>
                              ) : (isVerified || isConfirmed) ? (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded chip-badge font-semibold bg-tint-success text-success-token border border-success-token" title="Verified">
                                  <CheckCircle2 size={13} />
                                  <span>Verified</span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded chip-badge font-semibold bg-tint-warning text-warning-token border border-warning" title="From header">
                                  <FileText size={13} />
                                  <span>Header</span>
                                </span>
                              )}
                            </td>

                            {/* Floor */}
                            <td className="h-[40px] py-1 px-1.5">
                              <input
                                type="text"
                                value={row.floor ?? ''}
                                onChange={(e) => {
                                  const updated = [...locs];
                                  updated[idx] = { ...row, floor: e.target.value, status: 'user_confirmed' };
                                  updateLocations(updated);
                                }}
                                placeholder="Floor"
                                className="input-base text-[14px] h-[32px] min-h-[32px] w-full"
                              />
                            </td>

                            {/* Zone */}
                            <td className="h-[40px] py-1 px-1.5">
                              <input
                                type="text"
                                value={row.zone ?? ''}
                                onChange={(e) => {
                                  const updated = [...locs];
                                  updated[idx] = { ...row, zone: e.target.value, status: 'user_confirmed' };
                                  updateLocations(updated);
                                }}
                                placeholder="Zone"
                                className="input-base text-[14px] h-[32px] min-h-[32px] w-full"
                              />
                            </td>

                            {/* Area */}
                            <td className="h-[40px] py-1 px-1.5">
                              <input
                                type="text"
                                value={row.area ?? ''}
                                onChange={(e) => {
                                  const updated = [...locs];
                                  updated[idx] = { ...row, area: e.target.value, status: 'user_confirmed' };
                                  updateLocations(updated);
                                }}
                                placeholder="Area"
                                className="input-base text-[14px] h-[32px] min-h-[32px] w-full"
                              />
                            </td>

                            {/* Qty */}
                            <td className="h-[40px] py-1 px-1.5 text-center">
                              <input
                                type="number"
                                min="1"
                                value={row.qty !== null && row.qty !== undefined ? row.qty : ''}
                                onChange={(e) => {
                                  const rawVal = e.target.value.trim();
                                  const num = parseInt(rawVal, 10);
                                  const updated = [...locs];
                                  updated[idx] = {
                                    ...row,
                                    qty: rawVal === '' || isNaN(num) ? null : Math.max(1, num),
                                    status: 'user_confirmed',
                                  };
                                  updateLocations(updated);
                                }}
                                placeholder="Blank"
                                className={`input-base text-[14px] font-mono font-bold text-center h-[32px] min-h-[32px] w-20 ${
                                  isBlankQty ? 'border-danger text-danger bg-tint-danger' : 'text-primary-token'
                                }`}
                              />
                            </td>

                            {/* Section Chips */}
                            {cells.map((cell) => (
                              <td key={cell.id} className="h-[40px] py-1 px-1 text-center">
                                <LocationSectionChip
                                  drawing={drawing}
                                  cell={cell}
                                  loc={row}
                                  targetBoxId={targetBoxId}
                                />
                              </td>
                            ))}

                            {/* Pack All Sections of This Location */}
                            <td className="h-[40px] py-1 px-1 text-center">
                              <button
                                type="button"
                                disabled={!hasRemaining}
                                onClick={() => targetBoxId && packAllSectionsForLocation(drawing.id, row.id, targetBoxId)}
                                className="btn-base min-h-[28px] p-1.5 text-primary-token hover:bg-primary-token hover:text-white border border-token rounded disabled:opacity-20 disabled:cursor-not-allowed cursor-pointer"
                                title="Pack all sections of this location into active box"
                              >
                                <BoxIcon size={14} />
                              </button>
                            </td>

                            {/* Delete row */}
                            <td className="h-[40px] py-1 px-1.5 text-center">
                              <button
                                type="button"
                                onClick={() => {
                                  const updated = locs.filter((_, i) => i !== idx);
                                  updateLocations(updated);
                                }}
                                className="btn-base min-h-[28px] p-1.5 text-danger hover:bg-tint-danger rounded transition-colors cursor-pointer"
                                title="Delete row"
                              >
                                <Trash2 size={14} />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          );
        })()}
      </div>

      {/* Sections Table View */}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-[15px] border-collapse">
          <thead>
            <tr className="border-b border-token bg-surface-2 col-header text-muted">
              <th className="py-2.5 px-2 text-center w-8">#</th>
              <th className="py-2.5 px-1 text-center w-8">Drag</th>
              <th className="py-2.5 px-2">SECTION</th>
              <th className="py-2.5 px-2">LENGTH MM</th>
              <th className="py-2.5 px-2">JOINTS / CUTS (MM)</th>
              <th className="py-2.5 px-2">HEIGHT MM</th>
              <th className="py-2.5 px-2 text-center">FIT</th>
              <th className="py-2.5 px-2 text-center w-24">QTY</th>
              <th className="py-2.5 px-2 text-center">STATUS</th>
              <th className="py-2.5 px-1 text-center w-14">+1</th>
              <th className="py-2.5 px-1 text-center w-14">All</th>
              <th className="py-2.5 px-2 text-center w-8">X</th>
            </tr>
          </thead>
          <tbody>
            {cells.length === 0 ? (
              <tr>
                <td colSpan={12} className="py-4 text-center text-muted text-[13px]">
                  No section cells defined for this drawing. Click "+ Section" below to add one.
                </td>
              </tr>
            ) : (
              cells.map((cell) => (
                <SectionRow
                  key={cell.id}
                  cell={cell}
                  drawing={drawing}
                  isSelected={selectedCellIds.has(cell.id)}
                  fitSuggestion={cellSuggestions.get(cell.id)}
                  onToggleSelect={(e) => onToggleCellSelect(cell.id, e)}
                  onPackOne={() => {
                    if (drawing.locations && drawing.locations.length > 0) {
                      setPickerCell(cell);
                    } else if (targetBoxId) {
                      packCell(cell.id, targetBoxId, 1);
                    }
                  }}
                  onPackAll={() => targetBoxId && packCell(cell.id, targetBoxId, cell.remainingQty)}
                  onDeleteCell={() => removeSectionCell(cell.id)}
                  onUpdateQty={(val) => updateSectionQty(cell.id, val)}
                  onUpdateField={(field, val) => {
                    if (field === 'label') {
                      updateSectionCell(cell.id, { label: val.trim() });
                    } else if (field === 'length') {
                      updateSectionCell(cell.id, { length: parseFloat(val) || 0 });
                    }
                  }}
                  onUpdateParts={(val) => updateSectionCellParts(cell.id, val)}
                  confidenceBadge={
                    lengthAnalysis?.sections.find((s) => s.sectionLabel === cell.label)?.badge ||
                    'verified'
                  }
                  sourceTooltip={
                    (() => {
                      const s = lengthAnalysis?.sections.find((sec) => sec.sectionLabel === cell.label);
                      return s?.sourceText ? `${s.sourceText} (Page ${s.sourcePage})` : undefined;
                    })()
                  }
                />
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Bottom Summary & Actions Bar: 16px padding */}
      <div className="p-4 border-t border-token bg-surface-2 rounded-b-lg flex flex-col gap-3 text-[13px]">
        {/* Specification summary line and action buttons */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="font-mono text-muted max-w-4xl text-[13px]">
            <span className="text-main font-bold">{drawing.drawingNo}</span>
            {drawing.productCode && ` · ${drawing.productCode}`}
            {drawing.type && ` · ${drawing.type}`}
            {drawing.overallLengths && drawing.overallLengths.length > 0 && ` · ${drawing.overallLengths.join(', ')} mm`}
            {drawing.rcpLengths && drawing.rcpLengths.length > 0 && ` · RCP ${drawing.rcpLengths.join(', ')} mm`}
            {` · ${cells.length} sections (${totalDrawingUnits} units)`}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <label
              className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md border border-token bg-surface text-xs font-mono shadow-2xs"
              title="Edit pieces per box for this product (updates Auto-pack and box validation cleanly with zero warnings)"
            >
              <span className="text-muted font-sans font-semibold">Pcs/box</span>
              <input
                type="number"
                min={1}
                max={500}
                value={pcsPerBoxInput}
                placeholder="Auto"
                onChange={(e) => setPcsPerBoxInput(e.target.value)}
                onBlur={(e) => handleCommitPcsPerBox(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleCommitPcsPerBox(pcsPerBoxInput);
                  if (e.key === 'Escape') {
                    setPcsPerBoxInput(activePcsPerBox !== null ? String(activePcsPerBox) : '');
                  }
                }}
                className="input-base w-14 text-center font-mono font-bold text-primary-token h-[28px] min-h-[28px] py-0 px-1"
              />
            </label>
            {overallSugg && (
              <button
                type="button"
                onClick={() => setShowStackAdvisor(!showStackAdvisor)}
                className="btn-base min-h-[32px] px-3 py-1 text-xs font-semibold bg-tint-primary text-primary-token border border-primary/30 rounded-md hover:bg-primary-token hover:text-on-primary transition-colors cursor-pointer flex items-center gap-1.5 shadow-xs"
                title="View stacking suggestions and fit breakdown in every manner"
              >
                <Boxes size={14} />
                <span>Fit ~{overallSugg.recommendedFit} pcs/box ({overallSugg.suggestedBoxDims.l}×{overallSugg.suggestedBoxDims.w}×{overallSugg.suggestedBoxDims.h} cm)</span>
                {showStackAdvisor ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
              </button>
            )}

            {/* Add Section Button */}
            <button
              type="button"
              onClick={handleAddSection}
              className="btn-base min-h-[32px] bg-primary-token border-primary-token text-on-primary font-semibold shadow-xs"
              title="Add a new section cell to this drawing"
            >
              <Plus size={15} />
              <span>+ Section</span>
            </button>
          </div>
        </div>

        {/* Expandable Stacking & Fit Advisor Banner */}
        {showStackAdvisor && overallSugg && (
          <div className="p-3 bg-surface border border-token rounded-lg space-y-2 text-xs animate-in fade-in duration-100">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 font-bold text-main">
                <Sparkles size={14} className="text-primary-token" />
                <span>Packing & Stacking Analysis ({overallSugg.family})</span>
              </div>
              <span className="font-mono px-2 py-0.5 rounded bg-surface-2 text-muted border border-token text-[12px]">
                Carton: {overallSugg.suggestedBoxDims.l} × {overallSugg.suggestedBoxDims.w} × {overallSugg.suggestedBoxDims.h} cm
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 bg-surface-2 rounded-md border border-token text-[12px]">
              <div className="flex items-center gap-3 flex-wrap">
                <div>
                  <span className="text-muted mr-1">Recommended:</span>
                  <strong className="text-primary-token font-mono">{overallSugg.recommendedFit} pcs/box</strong>
                </div>
                <span className="text-muted">·</span>
                <div>
                  <span className="text-muted mr-1">Physical Max:</span>
                  <span className="text-emerald-600 dark:text-emerald-400 font-mono font-semibold">{overallSugg.maxPhysicalFit} pcs</span>
                </div>
                <span className="text-muted">·</span>
                <div>
                  <span className="text-muted mr-1">Weight Limit:</span>
                  <span className="text-main font-mono">{overallSugg.maxWeightFit} pcs ({overallSugg.pieceWeightKg} kg/pc)</span>
                </div>
              </div>
              <div className="text-muted font-mono text-[12px]">
                {overallSugg.recommendedManner}
              </div>
            </div>

            {/* Every manner breakdown */}
            <div className="pt-1.5 border-t border-token/60 space-y-1 font-mono text-[12px]">
              <div className="text-[12px] font-sans font-semibold text-muted mb-1">Manners breakdown:</div>
              {overallSugg.allManners.map((manner, mIdx) => (
                <div
                  key={mIdx}
                  className={`flex items-center justify-between p-1.5 rounded ${
                    manner.isOptimal ? 'bg-tint-primary font-bold text-primary-token border border-primary/30' : 'bg-surface-2 text-muted'
                  }`}
                >
                  <span className="flex items-center gap-1.5">
                    {manner.isOptimal && <CheckCircle2 size={12} className="text-primary-token" />}
                    <span className="font-semibold">{manner.name}:</span>
                    <span className="text-main font-normal">{manner.description}</span>
                  </span>
                  <span className="text-main font-bold">
                    {manner.capacity} pcs {manner.isOptimal ? '(Optimal)' : ''}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Delete Drawing Modal if boxed units exist */}
      {showDeleteModal && (
        <DeleteDrawingModal
          drawing={drawing}
          hasBoxedUnits={hasBoxed}
          onCancel={() => setShowDeleteModal(false)}
          onConfirm={() => {
            deleteDrawing(drawing.id);
            setShowDeleteModal(false);
          }}
        />
      )}

      {/* Location Picker Modal on Section +1 */}
      {pickerCell && (
        <LocationPickerModal
          isOpen={true}
          onClose={() => setPickerCell(null)}
          drawing={drawing}
          cell={pickerCell}
          targetBoxId={targetBoxId}
        />
      )}

      {/* Side-by-Side Verify Locations Modal */}
      {showVerifyModal && (
        <VerifyLocationsModal
          isOpen={true}
          onClose={() => setShowVerifyModal(false)}
          drawing={drawing}
          onSaveLocations={(newLocs) => {
            const syncedAreas = newLocs.map((l) => {
              const parts = [
                (l.floor && l.floor !== '-') ? l.floor : '',
                (l.zone && l.zone !== '-') ? (l.zone.toLowerCase().startsWith('zone') ? l.zone : `Zone ${l.zone}`) : '',
                (l.area && l.area !== '-') ? l.area : '',
              ].filter(Boolean);
              return {
                name: parts.join(' - ') || (l.area && l.area !== '-' ? l.area : '-'),
                qty: typeof l.qty === 'number' && l.qty > 0 ? l.qty : 1,
                floor: l.floor || undefined,
                zone: l.zone || undefined,
                area: l.area || undefined,
                type: l.type || undefined,
              };
            });
            updateDrawing(drawing.id, {
              locations: newLocs,
              areas: syncedAreas,
            });
          }}
        />
      )}
    </div>
  );
};
