import React, { useState, useEffect } from 'react';
import { useDroppable } from '@dnd-kit/core';
import type { Box, SectionCell, Drawing, BoxLine, LocationEntry } from '../model/types';
import { useStore } from '../store/store';
import { calculateBoxFreight } from '../model/freight';
import { computeLiveLightAllocations, formatLightNo } from '../model/locations';
import { computeBoxNumbering } from '../model/pallets';
import { validateBox } from '../model/boxValidation';
import {
  BOX_FOAM_ALLOWANCE_MM,
  computeBoxJointAllowanceMap,
  getPieceLengthMm,
  suggestBoxLengthCm,
  verifiedLaneLengths,
  resolveAutoPackStraightCrossSectionCm,
  resolveStraightPackCap,
} from '../model/boxes';
import { hasStraightSection } from '../model/cells';
import { findProductInMaster, computeProductCalibration } from '../model/productMaster';
import { calculateBoxWeight } from '../model/stacking';
import { computeBentBoxDimensions } from '../model/bentGeometry';
import { curvedLayerHeightMm } from '../model/limits';
import {
  classifyCellPacking,
  computeCombinedFlatBoxDims,
  computeCurvePiecePlan,
  derivePackProfile,
  type CurvePiecePlan,
  type CurvePieceWithProfile,
} from '../model/packProfile';
import { findRuleForDrawing } from '../model/packingRules';
import { saveTemplate } from '../model/packingTemplates';
import {
  isDownlightDrawing,
  getDownlightItemDimsMm,
  findProfileSpec,
  DOWNLIGHT_BOX_DIMS,
} from '../config/profileCatalog';
import {
  analyzeContainerVoidSpace,
  countFitInVoidSpace,
  suggestCompactBoxDimsForItems,
  type DownlightPackItem,
} from '../model/downlightPacking';
import {
  Trash2,
  Plus,
  Minus,
  Sparkles,
  Tag,
  X,
  GripVertical,
  CheckCircle2,
  Box as BoxIcon,
  AlertTriangle,
  ChevronRight,
} from 'lucide-react';

interface BoxCardProps {
  box: Box;
  allCells: SectionCell[];
  allDrawings: Drawing[];
  numbering?: import('../model/pallets').BoxNumberingResult;
  liveAllocations?: import('../model/locations').LiveLightAllocation;
}

interface EditableQtyItemProps {
  line: BoxLine;
  boxId: string;
  cell?: SectionCell;
  drawing?: Drawing;
  onUnpack: (qty: number) => void;
  onPack: (qty: number) => void;
  onSetQty: (targetQty: number) => void;
  onRemoveLine: () => void;
  isEditingAreas: boolean;
  onToggleEditAreas: () => void;
  onAddAreaTag: (tag: string) => void;
  onRemoveAreaTag: (idx: number) => void;
  assignedLights?: number[];
  onRemarkChange: (remark: string) => void;
}

function renderLocationDisplay(loc?: LocationEntry) {
  if (!loc) return null;
  const isFloorEmpty = !loc.floor || loc.floor.trim() === '' || loc.floor.trim() === '-';
  const isZoneEmpty =
    !loc.zone ||
    loc.zone.trim() === '' ||
    loc.zone.trim() === '-' ||
    loc.zone.trim().toLowerCase() === 'zone';
  const isAreaEmpty =
    !loc.area ||
    loc.area.trim() === '' ||
    loc.area.trim() === '-' ||
    loc.area.trim().toLowerCase() === 'location';

  if (isFloorEmpty && isZoneEmpty && isAreaEmpty) {
  return (
      <span className="chip-badge px-2 py-0.5 rounded bg-surface-2 text-muted border border-token">
        -
      </span>
    );
  }

  // Format real values: "9th · Zone 2 · Phone Room - 1", with "-" in muted text
  const parts: React.ReactNode[] = [];

  if (loc.type && loc.type.trim() && loc.type.trim() !== '-') {
    parts.push(
      <span key="type" className="font-semibold text-primary-token">
        {loc.type}
      </span>
    );
  }

  if (!isFloorEmpty) {
    parts.push(<span key="fl">{loc.floor.trim()}</span>);
  }

  if (!isZoneEmpty) {
    const rawZone = loc.zone.trim();
    const zoneText = rawZone.toLowerCase().startsWith('zone') ? rawZone : `Zone ${rawZone}`;
    parts.push(<span key="zn">{zoneText}</span>);
  }

  if (!isAreaEmpty) {
    const areaParts = loc.area.split('-').map((s) => s.trim()).filter(Boolean);
    if (areaParts.length > 1) {
      parts.push(
        <span key="ar">
          {areaParts.map((sub, sIdx) => (
            <React.Fragment key={sIdx}>
              {sIdx > 0 && <span className="text-muted mx-1">-</span>}
              <span>{sub}</span>
            </React.Fragment>
          ))}
        </span>
      );
    } else {
      parts.push(<span key="ar">{loc.area.trim()}</span>);
    }
  }

  return (
    <span className="flex items-center gap-1.5 font-mono text-[13px] text-main flex-wrap">
      {parts.map((p, idx) => (
        <React.Fragment key={idx}>
          {idx > 0 && <span className="text-muted font-bold">·</span>}
          {p}
        </React.Fragment>
      ))}
    </span>
  );
}

const BoxLineRow: React.FC<EditableQtyItemProps> = ({
  line,
  cell,
  drawing,
  assignedLights,
  onUnpack,
  onPack,
  onSetQty,
  onRemoveLine,
  isEditingAreas,
  onToggleEditAreas,
  onAddAreaTag,
  onRemoveAreaTag,
  onRemarkChange,
}) => {
  const [qtyInput, setQtyInput] = useState(String(line.qty));
  const [newTagInput, setNewTagInput] = useState('');

  // Sync external changes
  useEffect(() => {
    setQtyInput(String(line.qty));
  }, [line.qty]);

  const canIncrement = cell ? cell.remainingQty > 0 : false;
  const maxAllowed = line.qty + (cell ? cell.remainingQty : 0);

  const handleCommitQty = (raw: string) => {
    const val = parseInt(raw, 10);
    if (isNaN(val) || val <= 0) {
      onRemoveLine();
    } else {
      const target = Math.min(val, maxAllowed);
      onSetQty(target);
      setQtyInput(String(target));
    }
  };

  const loc = line.locationId && drawing?.locations
    ? drawing.locations.find((l) => l.id === line.locationId)
    : undefined;

  const displayType = cell?.type || drawing?.type;

  // Group identical location chips with count "x N"
  const groupedAreas = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const a of line.areas) {
      if (!a) continue;
      const clean = (a === 'Location' || a === '-' || a === 'No location' || a.toLowerCase() === 'location') ? '-' : a;
      counts.set(clean, (counts.get(clean) || 0) + 1);
    }
    return Array.from(counts.entries()).map(([tag, count]) => ({ tag, count }));
  }, [line.areas]);

  return (
    <div className="border border-token rounded-md p-3 bg-surface-2 hover:border-primary-token transition-all text-main">
      <div className="flex items-center justify-between gap-2.5 flex-wrap sm:flex-nowrap">
        {/* Left side: Grip, Drawing No, Section Label, Length, Location */}
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <GripVertical size={16} className="text-muted shrink-0 cursor-grab" />
          <div className="flex items-center gap-2 font-mono text-[14px] flex-wrap">
            <span
              className="font-bold text-main px-2 py-0.5 bg-surface border border-token rounded chip-badge"
              title={`Drawing ${drawing?.drawingNo}`}
            >
              {drawing?.drawingNo || '???'}
            </span>
            <span className="text-muted">-</span>
            <span className="font-bold text-primary-token px-2 py-0.5 bg-tint-primary border border-primary-token rounded chip-badge">
              {cell?.label || '??'}
            </span>
            {assignedLights && assignedLights.length > 0 && (
              <span
                className="font-bold text-warning-token px-2 py-0.5 bg-tint-warning border border-warning rounded chip-badge font-mono"
                title="Light No."
              >
                Light #{formatLightNo(assignedLights)}
              </span>
            )}
            {cell?.length ? (
              <span className="text-muted text-[13px] font-mono">
                · {cell.length} mm
              </span>
            ) : null}
            {(cell?.partsNote || (cell?.parts && cell.parts.length > 0)) ? (
              <span
                className="text-[13px] font-mono text-primary-token px-2 py-0.5 bg-tint-primary border border-primary-token rounded chip-badge"
                title="Joint breakdown"
              >
                {cell.partsNote || cell.parts.map(p => `EC-${p.ecNumber}: ${p.length}mm`).join(' + ')}
              </span>
            ) : null}

            {/* Real location values or type */}
            {loc ? (
              renderLocationDisplay(loc)
            ) : displayType ? (
              <span className="chip-badge font-sans text-muted px-2 py-0.5 bg-surface rounded border border-token">
                {displayType}
              </span>
            ) : null}
          </div>
        </div>

        {/* Right side: EDITABLE Quantity Box with - and + and Remove */}
        <div className="flex items-center gap-2 shrink-0 ml-auto">
          {/* Stepper with Editable Numeric Input Box */}
          <div className="flex items-center border border-token rounded-md bg-surface overflow-hidden shadow-xs">
            {/* Decrement Button */}
            <button
              type="button"
              onClick={() => onUnpack(1)}
              className="px-2.5 py-1.5 text-muted hover:text-main hover:bg-surface-2 transition-colors cursor-pointer"
              title="Unpack 1 unit"
            >
              <Minus size={14} />
            </button>

            {/* EDITABLE QUANTITY INPUT BOX */}
            <input
              type="number"
              min="1"
              max={maxAllowed}
              value={qtyInput}
              onChange={(e) => setQtyInput(e.target.value)}
              onBlur={(e) => handleCommitQty(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleCommitQty(qtyInput);
                if (e.key === 'Escape') setQtyInput(String(line.qty));
              }}
              className="w-12 text-center font-mono text-[15px] font-bold text-main bg-surface border-x border-token py-1 outline-none focus:ring-1 focus:ring-primary-token"
              title={`Packed: ${line.qty} units (Click to edit directly)`}
            />

            {/* Increment Button */}
            <button
              type="button"
              disabled={!canIncrement}
              onClick={() => onPack(1)}
              className="px-2.5 py-1.5 text-muted hover:text-main hover:bg-surface-2 disabled:opacity-25 disabled:cursor-not-allowed transition-colors cursor-pointer"
              title={
                canIncrement
                  ? 'Pack 1 more unit into this box'
                  : 'All available units already packed'
              }
            >
              <Plus size={14} />
            </button>
          </div>

          {/* Area Tag Button */}
          <button
            type="button"
            onClick={onToggleEditAreas}
            className={`btn-base min-h-[34px] p-2 rounded transition-colors ${
              isEditingAreas || line.areas.length > 0
                ? 'text-primary-token bg-tint-primary border border-primary-token'
                : 'text-muted hover:text-main hover:bg-surface-2 border border-token'
            }`}
            title="Edit area tags"
          >
            <Tag size={14} />
          </button>

          {/* Delete / Unpack Entire Line */}
          <button
            type="button"
            onClick={onRemoveLine}
            className="btn-base min-h-[34px] p-2 text-danger hover:bg-tint-danger rounded border border-token transition-colors"
            title="Unpack all units of this section"
          >
            <Trash2 size={14} />
          </button>
        </div>
      </div>

      {/* Area Tags Section: Group identical location chips and show count "x N" */}
      {(line.areas.length > 0 || isEditingAreas) && (
        <div className="mt-2.5 pt-2 border-t border-token flex flex-wrap items-center gap-2 text-[13px]">
          {groupedAreas.map(({ tag, count }, tIdx) => (
            <span
              key={tIdx}
              className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded border chip-badge bg-surface text-main border-token shadow-2xs"
            >
              <span>{tag}</span>
              {count > 1 && (
                <span className="font-bold text-primary-token bg-tint-primary px-1.5 py-0.2 rounded text-[12px]">
                  x {count}
                </span>
              )}
              <button
                type="button"
                onClick={() => onRemoveAreaTag(tIdx)}
                className="text-muted hover:text-danger ml-0.5 cursor-pointer"
                title="Remove area tag"
              >
                <X size={13} />
              </button>
            </span>
          ))}

          {isEditingAreas && (
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                placeholder="Area tag..."
                value={newTagInput}
                onChange={(e) => setNewTagInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && newTagInput.trim()) {
                    onAddAreaTag(newTagInput.trim());
                    setNewTagInput('');
                  }
                }}
                className="input-base text-[13px] font-mono h-[30px] min-h-[30px] px-2 py-0.5 w-28"
              />
              <button
                type="button"
                onClick={() => {
                  if (newTagInput.trim()) {
                    onAddAreaTag(newTagInput.trim());
                    setNewTagInput('');
                  }
                }}
                className="btn-base min-h-[30px] text-[13px] px-2.5 py-0.5 bg-primary-token border-primary-token text-on-primary font-bold"
              >
                Add
              </button>
            </div>
          )}
        </div>
      )}

      {/* Remark input */}
      <div className="mt-2">
        <input
          type="text"
          placeholder="Remarks for this item..."
          value={line.remark || ''}
          onChange={(e) => onRemarkChange(e.target.value)}
          className="input-base text-[13px] h-[32px] min-h-[32px] w-full"
        />
      </div>
    </div>
  );
};

export const BoxCard: React.FC<BoxCardProps> = ({
  box,
  allCells,
  allDrawings,
  numbering: propNumbering,
  liveAllocations: propLiveAllocations,
}) => {
  const {
    updateBoxName,
    updateBoxDims,
    updateBoxWeight,
    deleteBoxById,
    unpackFromBox,
    packCell,
    setBoxLineQty,
    updateBoxLineAreas,
    updateBoxLineRemark,
    updateBoxNote,
    updateBoxAccessories,
    activeBoxId,
    setActiveBoxId,
    updateSectionCell,
    config,
    ignoreWarnings,
  } = useStore();

  const [isEditingName, setIsEditingName] = useState(false);
  const [nameInput, setNameInput] = useState(box.name);
  const [editingAreaCellId, setEditingAreaCellId] = useState<string | null>(null);
  const [savedTemplateFeedback, setSavedTemplateFeedback] = useState(false);

  const isActiveTarget = activeBoxId === box.id;

  // DnD Droppable target
  const { isOver, setNodeRef } = useDroppable({
    id: `box-${box.id}`,
    data: {
      type: 'box',
      boxId: box.id,
    },
  });

  const cellMap = new Map<string, SectionCell>();
  for (const c of allCells) cellMap.set(c.id, c);

  const drawingMap = new Map<string, Drawing>();
  for (const d of allDrawings) drawingMap.set(d.id, d);

  const allBoxes = useStore((s) => s.boxes);
  const pallets = useStore((s) => s.pallets);
  const packingLimits = useStore((s) => s.packingLimits);
  const productMaster = useStore((s) => s.productMaster);
  const packingRules = useStore((s) => s.packingRules);
  const profileCatalog = useStore((s) => s.profileCatalog);
  const setProductPackFactor = useStore((s) => s.setProductPackFactor);
  const showToast = useStore((s) => s.showToast);

  // Suggested L: longest physical piece/lane (connectors included) + 80 mm foam.
  const jointAllowanceByCell = React.useMemo(
    () =>
      computeBoxJointAllowanceMap(
        allCells,
        allDrawings,
        packingLimits?.jointConnectorMm ?? 60,
        productMaster,
        profileCatalog,
      ),
    [allCells, allDrawings, packingLimits?.jointConnectorMm, productMaster, profileCatalog],
  );
  const longestPieceInBox = React.useMemo(() => {
    let best: { cell: SectionCell; baseMm: number; pieceMm: number } | null = null;
    for (const line of box.lines) {
      const c = cellMap.get(line.cellId);
      if (!c) continue;
      const d = drawingMap.get(c.drawingId);
      if (!d) continue;
      const baseMm = getPieceLengthMm(c, d);
      const pieceMm = getPieceLengthMm(c, d, jointAllowanceByCell.get(c.id) ?? 0);
      if (!best || pieceMm > best.pieceMm) {
        best = { cell: c, pieceMm, baseMm };
      }
    }
    return best;
  }, [box.lines, allCells, allDrawings, jointAllowanceByCell]);
  const longestPieceMmInBox = longestPieceInBox?.pieceMm ?? 0;
  const lanes = React.useMemo(
    () =>
      verifiedLaneLengths(
        box,
        allCells,
        allDrawings,
        packingLimits?.inLineGapMm ?? 20,
        jointAllowanceByCell,
      ),
    [box, allCells, allDrawings, packingLimits, jointAllowanceByCell],
  );
  // Piece and lane lengths already carry their section connector once, so only
  // the 80 mm end foam is added (matches validateBox / ensureBoxDims).
  const suggestedLenCm =
    longestPieceMmInBox > 0 ? suggestBoxLengthCm(Math.max(longestPieceMmInBox, ...lanes), 0) : null;

  // Profile dimensions for the straight cross-section (packed stack, not one profile)
  const straightProfileDims = React.useMemo(() => {
    if (box.lines.length === 0) return null;
    let maxProfileWMm = 0;
    let maxProfileHMm = 0;
    let totalUnits = 0;
    let fixedDims: { w: number; h: number } | null = null;
    let standardPackCap: number | null = null;
    let factoryW = 0;
    let factoryH = 0;
    let capResolved = false;
    for (const line of box.lines) {
      totalUnits += Math.max(0, line.qty || 0);
      const c = cellMap.get(line.cellId);
      if (!c) continue;
      const d = drawingMap.get(c.drawingId);
      if (!d) continue;
      const prod = findProductInMaster(d.productName || d.productCode, productMaster);
      if (!capResolved) {
        standardPackCap = resolveStraightPackCap(d, prod, packingRules, profileCatalog);
        capResolved = true;
      }
      const lineRule = findRuleForDrawing(d, packingRules);
      if (lineRule) {
        factoryW = Math.max(factoryW, lineRule.boxWidth || 0);
        factoryH = Math.max(factoryH, lineRule.boxHeight || 0);
      }
      if (prod?.customFixedBoxSize && !fixedDims) {
        fixedDims = { w: prod.customFixedBoxSize.w, h: prod.customFixedBoxSize.h };
      }
      const pW = prod?.customFixedBoxSize?.w
        ? prod.customFixedBoxSize.w * 10
        : (prod?.widthMm && prod.widthMm > 0 ? prod.widthMm : 0);
      const pH = prod?.customFixedBoxSize?.h
        ? prod.customFixedBoxSize.h * 10
        : (prod?.heightMm && prod.heightMm > 0
            ? prod.heightMm
            : (d.height && d.height > 0 ? d.height : (c.height && c.height > 0 ? c.height : 0)));
      if (pW > maxProfileWMm) maxProfileWMm = pW;
      if (pH > maxProfileHMm) maxProfileHMm = pH;
    }

    const cross = fixedDims
      ? null
      : resolveAutoPackStraightCrossSectionCm(
          maxProfileWMm,
          maxProfileHMm,
          lanes.length || Math.max(1, totalUnits),
          totalUnits,
          packingLimits,
          standardPackCap,
          factoryW > 0 && factoryH > 0 ? { wCm: factoryW, hCm: factoryH } : null,
        );

    return {
      w: fixedDims?.w ?? cross?.wCm ?? (maxProfileWMm > 0 ? Math.max(1, Math.ceil(maxProfileWMm / 10)) : null),
      h: fixedDims?.h ?? cross?.hCm ?? (maxProfileHMm > 0 ? Math.max(1, Math.ceil(maxProfileHMm / 10)) : null),
      maxProfileWMm,
      maxProfileHMm,
      pieces: Math.max(1, totalUnits),
      capacity: cross?.capacity ?? 1,
      across: cross?.across ?? 1,
      high: cross?.high ?? 1,
      usedStandard: cross?.usedStandard ?? Boolean(fixedDims),
      usedWmm: cross?.usedWmm ?? maxProfileWMm,
      usedHmm: cross?.usedHmm ?? maxProfileHMm,
    };
  }, [box.lines, cellMap, drawingMap, productMaster, packingLimits, packingRules, profileCatalog, lanes]);

  // Standard 25 x 25 cm cap for straight boxes (or adjusted to profile if only 1 box in job)
  const suggestedW = straightProfileDims?.w ?? (packingLimits?.boxWidthCm ?? 25);
  const suggestedH = straightProfileDims?.h ?? (packingLimits?.boxHeightCm ?? 25);

  // Freight estimate
  const freight = calculateBoxFreight(
    box.dims,
    box.weight || null,
    config.volumetricDivisor,
    config.ratePerKg,
  );

  const fallbackAllocations = React.useMemo(
    () => (propLiveAllocations ? null : computeLiveLightAllocations(allDrawings, allCells, allBoxes)),
    [propLiveAllocations, allDrawings, allCells, allBoxes],
  );
  const liveAllocations = propLiveAllocations || fallbackAllocations!;

  const fallbackNumbering = React.useMemo(
    () => (propNumbering ? null : computeBoxNumbering(allBoxes, pallets)),
    [propNumbering, allBoxes, pallets],
  );
  const numbering = propNumbering || fallbackNumbering!;

  const boxInfo = numbering.boxMap.get(box.id);
  const finalNo = boxInfo?.finalNo ?? box.origNo;
  const origNo = box.origNo ?? boxInfo?.origNo;
  const hasPallets = pallets.length > 0;

  const validation = React.useMemo(
    () => validateBox(box, allCells, allDrawings, packingLimits, productMaster, packingRules, profileCatalog),
    [box, allCells, allDrawings, packingLimits, productMaster, packingRules, profileCatalog],
  );

  const wtRes = React.useMemo(
    () => calculateBoxWeight(box, allCells, allDrawings, productMaster, findProductInMaster, packingLimits),
    [box, allCells, allDrawings, productMaster, packingLimits],
  );

  const singleProductForCalibration = React.useMemo(() => {
    if (!box.weight || box.weight <= 0 || !box.lines || box.lines.length === 0) return null;
    const prods = new Set<string>();
    let matchedProd: import('../model/productMaster').ProductMasterEntry | null = null;
    for (const line of box.lines) {
      const c = cellMap.get(line.cellId);
      if (!c) continue;
      const d = drawingMap.get(c.drawingId);
      if (!d) continue;
      const p = findProductInMaster(d.productName || d.productCode, productMaster);
      if (p) {
        prods.add(p.id);
        matchedProd = p;
      }
    }
    if (prods.size === 1 && matchedProd) {
      const calib = computeProductCalibration(matchedProd, allBoxes, allCells, allDrawings);
      if (calib && calib.medianFactor !== matchedProd.packFactor) {
        return {
          productId: matchedProd.id,
          productName: matchedProd.name,
          medianFactor: calib.medianFactor,
        };
      }
    }
    return null;
  }, [box.weight, box.lines, allBoxes, allCells, allDrawings, productMaster]);

  const handleNameSubmit = () => {
    if (nameInput.trim()) {
      updateBoxName(box.id, nameInput.trim());
    } else {
      setNameInput(box.name);
    }
    setIsEditingName(false);
  };

  const handleDimChange = (field: 'l' | 'w' | 'h', value: string) => {
    const current = box.dims || { l: 0, w: 0, h: 0, unit: 'cm' };
    const num = parseFloat(value) || 0;
    updateBoxDims(box.id, {
      ...current,
      [field]: num,
    });
  };

  // Packaging profile for the box: seed/rule driven (arc, ring, circle, cylinder, bend).
  const boxProfile = React.useMemo(() => {
    const firstCell = box.lines
      .map((l) => cellMap.get(l.cellId))
      .find((c): c is SectionCell => Boolean(c));
    const drawing = firstCell ? drawingMap.get(firstCell.drawingId) : undefined;
    const product = drawing
      ? findProductInMaster(drawing.productName || drawing.productCode, productMaster)
      : null;
    const rule = drawing ? findRuleForDrawing(drawing, packingRules) : undefined;
    const drawingCells = drawing ? allCells.filter((c) => c.drawingId === drawing.id) : [];
    return derivePackProfile({ drawing, product, rule, cells: drawingCells });
  }, [box.lines, allCells, allDrawings, productMaster, packingRules]);

  // Flat/nested plan for every non-straight, non-downlight piece in the box.
  const flatPlan = React.useMemo(() => {
    if (!packingLimits) return null;
    const entries: CurvePieceWithProfile[] = [];
    let firstRoute: CurvePiecePlan['route'] | null = null;
    for (const line of box.lines) {
      const c = cellMap.get(line.cellId);
      if (!c) continue;
      const d = drawingMap.get(c.drawingId);
      if (!d) continue;
      if (!box.geometryPacked && isDownlightDrawing(d)) continue;
      const drawingCells = allCells.filter((x) => x.drawingId === d.id);
      const prod = findProductInMaster(d.productName || d.productCode, productMaster);
      const cellProfile = derivePackProfile({
        drawing: d,
        product: prod,
        rule: findRuleForDrawing(d, packingRules),
        cells: drawingCells,
      });
      const route = classifyCellPacking(c, d, cellProfile);
      if (route === 'straight') continue;
      const plan = computeCurvePiecePlan(c, d, prod, cellProfile, packingLimits, drawingCells);
      if (!firstRoute) firstRoute = route;
      for (let q = 0; q < Math.max(1, line.qty); q++) {
        entries.push({ plan, profile: cellProfile, profileWidthMm: prod?.widthMm ?? undefined });
      }
    }
    if (entries.length === 0) return null;
    return {
      route: firstRoute,
      pieces: entries.map((e) => e.plan),
      dims: computeCombinedFlatBoxDims(entries, packingLimits),
    };
  }, [box.lines, allCells, allDrawings, productMaster, packingRules, packingLimits, cellMap, drawingMap]);

  // Bends keep the geometry editor; arc/ring/circle/cylinder use the flat plan card.
  const bentCell = React.useMemo(() => {
    for (const line of box.lines) {
      const c = cellMap.get(line.cellId);
      const d = c ? drawingMap.get(c.drawingId) : undefined;
      if (c && classifyCellPacking(c, d, boxProfile) === 'bend') return c;
    }
    return null;
  }, [box.lines, boxProfile]);

  const bentResult = React.useMemo(() => {
    if (!bentCell) return null;
    const drawing = allDrawings.find((d) => d.id === bentCell.drawingId);
    const effectiveArms =
      bentCell.arms && bentCell.arms.length >= 2
        ? bentCell.arms
        : bentCell.parts && bentCell.parts.length >= 2
          ? bentCell.parts.map((p) => p.length)
          : bentCell.radius
            ? []
            : [bentCell.length, 500];
    const prod = drawing
      ? findProductInMaster(drawing.productName || drawing.productCode, productMaster)
      : null;
    // EC connector stays on the straight section in a mixed drawing.
    const drawingHasStraight = hasStraightSection(
      allCells.filter((c) => c.drawingId === bentCell.drawingId),
    );
    const defaultConn = !drawingHasStraight;

    // Total pieces of bent cells in this box
    let totalBentPieces = 0;
    for (const line of box.lines) {
      const c = cellMap.get(line.cellId);
      const d = c ? drawingMap.get(c.drawingId) : undefined;
      if (c && classifyCellPacking(c, d, boxProfile) === 'bend') {
        totalBentPieces += Math.max(1, line.qty || 1);
      }
    }

    return computeBentBoxDimensions({
      product: drawing?.productName || drawing?.productCode || 'LPLR1CT',
      arms: effectiveArms,
      segments: bentCell.segments,
      angleDeg: bentCell.angle || 90,
      radiusMm: bentCell.radius,
      arcLengthMm: bentCell.arcLength,
      startConnector: bentCell.startConnector ?? defaultConn,
      endConnector: bentCell.endConnector ?? defaultConn,
      totalPieces: Math.max(1, totalBentPieces),
      profileWidthMm: prod?.widthMm ?? undefined,
      profileHeightMm: curvedLayerHeightMm(
        prod?.heightMm,
        drawing?.height,
        bentCell.height,
      ),
      kgPerMetre: prod?.kgPerNominalMetre ?? undefined,
      packFactor: prod?.packFactor,
      packagingKgPerM2: packingLimits?.packagingKgPerM2,
    });
  }, [bentCell, allCells, allDrawings, productMaster, packingLimits, box.lines, cellMap, drawingMap, boxProfile]);

  // Downlight 3D item list and void-space analysis
  const boxHasDownlights = React.useMemo(
    () =>
      box.lines.some((line) => {
        const c = cellMap.get(line.cellId);
        const d = c ? drawingMap.get(c.drawingId) : undefined;
        return Boolean(!box.geometryPacked && d && isDownlightDrawing(d));
      }),
    [box.lines, cellMap, drawingMap],
  );

  const downlightPackItems = React.useMemo(() => {
    const items: DownlightPackItem[] = [];
    for (const line of box.lines) {
      const c = cellMap.get(line.cellId);
      const d = c ? drawingMap.get(c.drawingId) : undefined;
      if (!d || !isDownlightDrawing(d)) continue;
      const tokens = [d.productName, d.productCode].filter((t): t is string =>
        Boolean(t && t.trim()),
      );
      const dlDims = getDownlightItemDimsMm(tokens);
      if (!dlDims) continue;
      const spec = findProfileSpec(tokens, profileCatalog);
      const rule = findRuleForDrawing(d, packingRules);
      const resolvedCap =
        spec?.userEdited && spec.pcsPerBox && spec.pcsPerBox > 0
          ? spec.pcsPerBox
          : rule?.userEdited && rule.pcsPerBox > 0
            ? rule.pcsPerBox
            : (rule?.pcsPerBox && rule.pcsPerBox > 0 ? rule.pcsPerBox : spec?.pcsPerBox ?? null);
      for (let q = 0; q < Math.max(1, line.qty || 1); q++) {
        items.push({
          drawingId: d.id,
          drawingNo: d.drawingNo,
          family: d.productName || d.productCode || dlDims.profile,
          profileLabel: dlDims.profile,
          locationId: line.locationId || '',
          lightNo: q + 1,
          cellId: c!.id,
          sectionLabel: c!.label,
          areaTag: '',
          dimsMm: { l: dlDims.l, w: dlDims.w, h: dlDims.h },
          weightKg: 0,
          pcsPerBox: resolvedCap,
        });
      }
    }
    return items;
  }, [box.lines, cellMap, drawingMap, profileCatalog, packingRules]);

  const downlightVoidReport = React.useMemo(() => {
    if (downlightPackItems.length === 0) return null;
    const dimsCm =
      box.dims && box.dims.l > 0 && box.dims.w > 0 && box.dims.h > 0
        ? box.dims
        : DOWNLIGHT_BOX_DIMS;
    return analyzeContainerVoidSpace(downlightPackItems, dimsCm);
  }, [downlightPackItems, box.dims]);

  // Suggested dimensions (for linear or bent) plus the maths behind each one
  const suggestedDims = React.useMemo(() => {
    const hasDownlights = boxHasDownlights;

    if (hasDownlights && downlightPackItems.length > 0) {
      const compact = suggestCompactBoxDimsForItems(downlightPackItems);
      if (compact) {
        const mathLines = [
          `Fixed downlight carton: ${compact.l} × ${compact.w} × ${compact.h} cm (${compact.fillPct}% filled)`,
        ];
        if (downlightVoidReport && downlightVoidReport.voidPct > 0) {
          const boxFits = downlightVoidReport.fitsForBoxItems.filter(
            (f) => f.additionalFitCount > 0,
          );
          // Also check other still-unpacked downlights in this job that fit the remaining space
          const seenOtherProfiles = new Set(boxFits.map((f) => f.profile));
          const unpackedJobFits: Array<{ label: string; fitCount: number }> = [];
          for (const cell of allCells) {
            if (cell.remainingQty <= 0) continue;
            const d = drawingMap.get(cell.drawingId);
            if (!d || !isDownlightDrawing(d)) continue;
            const tokens = [d.productName, d.productCode].filter((t): t is string =>
              Boolean(t && t.trim()),
            );
            const itemDims = getDownlightItemDimsMm(tokens);
            if (!itemDims || seenOtherProfiles.has(itemDims.profile)) continue;
            seenOtherProfiles.add(itemDims.profile);
            const fitCount = countFitInVoidSpace(
              downlightVoidReport.freeSpaces,
              { l: itemDims.l, w: itemDims.w, h: itemDims.h },
              48,
            );
            if (fitCount > 0) {
              unpackedJobFits.push({ label: d.productName || itemDims.profile, fitCount });
            }
          }

          if (boxFits.length > 0 || unpackedJobFits.length > 0) {
            mathLines.push(`Remaining space (${downlightVoidReport.voidPct}% empty):`);
            for (const f of boxFits) {
              mathLines.push(`  • +${f.additionalFitCount} more ${f.profile}`);
            }
            for (const jf of unpackedJobFits.slice(0, 4)) {
              mathLines.push(`  • Can mix +${jf.fitCount} pcs of ${jf.label}`);
            }
          }
        }
        return {
          l: compact.l,
          w: compact.w,
          h: compact.h,
          isTemplate: false,
          label: `Suggested: ${compact.l} × ${compact.w} × ${compact.h} cm (Fixed Downlight Box · ${compact.fillPct}% full)`,
          math: mathLines,
        };
      }
    }

    if (hasDownlights) {
      return {
        l: DOWNLIGHT_BOX_DIMS.l,
        w: DOWNLIGHT_BOX_DIMS.w,
        h: DOWNLIGHT_BOX_DIMS.h,
        isTemplate: false,
        label: `Suggested: ${DOWNLIGHT_BOX_DIMS.l} × ${DOWNLIGHT_BOX_DIMS.w} × ${DOWNLIGHT_BOX_DIMS.h} cm (Downlight standard)`,
        math: [
          'Downlight packaging standard: 60 × 60 × 16 cm box',
          'Acceptable tolerance: 10 to 20 mm (58-62 × 58-62 × 14-18 cm)',
        ],
      };
    }

    if (flatPlan) {
      const { dims, pieces } = flatPlan;
      const cL = dims.l;
      const cW = dims.w;
      const cH = dims.h;
      return {
        l: cL,
        w: cW,
        h: cH,
        isTemplate: false,
        label: `${boxProfile.label} — ${cL} × ${cW} × ${cH} cm`,
        math: [
          `Packing: ${boxProfile.label}`,
          `${pieces.length} pc(s), up to ${dims.piecesPerLayer} per layer, ${dims.layers} layer(s)`,
          ...(dims.arrangement ? [dims.arrangement] : []),
          `Padded layout: ${dims.planLengthMm} × ${dims.planWidthMm} × ${dims.boxHeightMm} mm`,
          `Selected outer carton: ${cL} × ${cW} × ${cH} cm`,
        ],
      };
    }
    if (bentResult) {
      if (bentResult.template) {
        return {
          l: bentResult.template.boxDims.l,
          w: bentResult.template.boxDims.w,
          h: bentResult.template.boxDims.h,
          isTemplate: true,
          label: `Template: ${bentResult.template.boxDims.l} × ${bentResult.template.boxDims.w} × ${bentResult.template.boxDims.h} cm (from actual box)`,
          math: [
            `L/W/H taken from the saved template ${bentResult.template.jointCode ?? ''}`.trim(),
            `Computed plan would be: ${Math.ceil(bentResult.planLengthMm / 10)} × ${Math.ceil(bentResult.planWidthMm / 10)} × ${Math.ceil(bentResult.boxHeightMm / 10)} cm`,
          ],
        };
      }
      const cL = Math.ceil(Math.max(bentResult.planLengthMm, bentResult.planWidthMm) / 10);
      const cW = Math.ceil(Math.min(bentResult.planLengthMm, bentResult.planWidthMm) / 10);
      const cH = Math.ceil(bentResult.boxHeightMm / 10);
      // L is the longer plan side; breakdownL describes the width axis.
      const widthIsLonger = bentResult.extendedBbox.width >= bentResult.extendedBbox.height;
      const lBreakdown = widthIsLonger ? bentResult.breakdownL : bentResult.breakdownB;
      const wBreakdown = widthIsLonger ? bentResult.breakdownB : bentResult.breakdownL;
      return {
        l: cL,
        w: cW,
        h: cH,
        isTemplate: false,
        label: `Suggested: ${cL} × ${cW} × ${cH} cm`,
        math: [
          `L: ${lBreakdown} mm → ⌈${bentResult.planLengthMm}/10⌉ = ${cL} cm`,
          `W: ${wBreakdown} mm → ⌈${bentResult.planWidthMm}/10⌉ = ${cW} cm`,
          `H: ${bentResult.layers} layer(s) × profile + foam/gaps = ${bentResult.boxHeightMm} mm → ⌈${bentResult.boxHeightMm}/10⌉ = ${cH} cm`,
        ],
      };
    }
    if (suggestedLenCm) {
      const w = suggestedW;
      const h = suggestedH;
      const math: string[] = [];
      if (longestPieceInBox) {
        // Lanes already include the per-piece connector and inter-piece gaps;
        // use the real physical length rather than adding a global joint again.
        const baseMm = Math.max(longestPieceInBox.pieceMm, ...lanes);
        const jointMm = Math.max(0, longestPieceInBox.pieceMm - longestPieceInBox.baseMm);
        const parts = [
          `${baseMm} mm piece/lane`,
          jointMm > 0 ? `(incl. ${jointMm} mm connector/end caps)` : null,
          `${BOX_FOAM_ALLOWANCE_MM} mm foam (both sides)`,
        ].filter(Boolean);
        const total = baseMm + BOX_FOAM_ALLOWANCE_MM;
        math.push(`L: ${parts.join(' ')} = ${total} mm → ⌈${total}/10⌉ = ${suggestedLenCm} cm`);
      }
      if (straightProfileDims && (straightProfileDims.maxProfileWMm > 0 || straightProfileDims.maxProfileHMm > 0)) {
        const sFoam = packingLimits?.sideFoamMm ?? 40;
        const hFoam = packingLimits?.topBottomFoamMm ?? 40;
        const gap = packingLimits?.gapBetweenPiecesMm ?? 20;
        const uW = straightProfileDims.usedWmm ?? straightProfileDims.maxProfileWMm;
        const uH = straightProfileDims.usedHmm ?? straightProfileDims.maxProfileHMm;
        if (straightProfileDims.usedStandard) {
          math.push(
            `W × H: ${w} × ${h} cm — standard ${w} × ${h} cm carton (${straightProfileDims.pieces} pcs, profile ${straightProfileDims.maxProfileWMm} × ${straightProfileDims.maxProfileHMm} mm)`,
          );
        } else {
          const ac = Math.max(1, straightProfileDims.across);
          const hi = Math.max(1, straightProfileDims.high);
          const reqW = ac * uW + (ac - 1) * gap + sFoam;
          const reqH = hi * uH + (hi - 1) * gap + hFoam;
          math.push(
            `W: ${ac} × ${uW} mm${ac > 1 ? ` + ${ac - 1} × ${gap} mm gap` : ''} + ${sFoam} mm foam = ${reqW} mm → ${w} cm`,
          );
          math.push(
            `H: ${hi} × ${uH} mm${hi > 1 ? ` + ${hi - 1} × ${gap} mm gap` : ''} + ${hFoam} mm foam = ${reqH} mm → ${h} cm`,
          );
        }
      } else {
        math.push(`W: ${w} cm (standard, untouched)`);
        math.push(`H: ${h} cm (standard, untouched)`);
      }
      return {
        l: suggestedLenCm,
        w,
        h,
        isTemplate: false,
        label: `Suggested: ${suggestedLenCm} × ${w} × ${h} cm`,
        math,
      };
    }
    return null;
  }, [boxHasDownlights, flatPlan, boxProfile, bentResult, suggestedLenCm, longestPieceInBox, suggestedW, suggestedH, straightProfileDims, lanes]);

  // Auto-pack dimensions are owned by the packing engine. Apply the computed
  // size whenever the contents change, unless the user has typed a size.
  // This fixes boxes that were saved with stale 14 cm heights or oversized
  // dimensions after their contents were reduced.
  React.useEffect(() => {
    if (!suggestedDims || box.dimsManual || boxHasDownlights || box.geometryPacked || box.isMixedDownlight) return;
    const current = box.dims;
    if (
      current &&
      current.l === suggestedDims.l &&
      current.w === suggestedDims.w &&
      current.h === suggestedDims.h
    ) {
      return;
    }
    updateBoxDims(
      box.id,
      { l: suggestedDims.l, w: suggestedDims.w, h: suggestedDims.h, unit: 'cm' },
      false,
    );
  }, [suggestedDims, boxHasDownlights, box.id, box.dims, box.dimsManual, updateBoxDims]);

  const handleUpdateBentGeometry = (updates: Partial<{ angle: number; startConnector: boolean; endConnector: boolean }>) => {
    if (!bentCell) return;
    const clamped: typeof updates = { ...updates };
    if (clamped.angle !== undefined) {
      clamped.angle = Math.min(180, Math.max(1, Math.round(clamped.angle)));
    }
    const drawingHasStraight = hasStraightSection(
      allCells.filter((c) => c.drawingId === bentCell.drawingId),
    );
    const defaultConn = !drawingHasStraight;
    const newAngle = clamped.angle !== undefined ? clamped.angle : (bentCell.angle || 90);
    const newStartConn = clamped.startConnector !== undefined ? clamped.startConnector : (bentCell.startConnector ?? defaultConn);
    const newEndConn = clamped.endConnector !== undefined ? clamped.endConnector : (bentCell.endConnector ?? defaultConn);
    clamped.startConnector = newStartConn;
    clamped.endConnector = newEndConn;
    updateSectionCell(bentCell.id, clamped);
    if (flatPlan || box.dimsManual) return;

    let totalBentPieces = 0;
    for (const line of box.lines) {
      const c = cellMap.get(line.cellId);
      const d = c ? drawingMap.get(c.drawingId) : undefined;
      if (c && classifyCellPacking(c, d, boxProfile) === 'bend') {
        totalBentPieces += Math.max(1, line.qty || 1);
      }
    }

    const drawing = allDrawings.find((d) => d.id === bentCell.drawingId);
    const effectiveArms =
      bentCell.arms && bentCell.arms.length >= 2
        ? bentCell.arms
        : bentCell.parts && bentCell.parts.length >= 2
          ? bentCell.parts.map((p) => p.length)
          : bentCell.radius
            ? []
            : [bentCell.length, 500];
    const prod = drawing
      ? findProductInMaster(drawing.productName || drawing.productCode, productMaster)
      : null;

    const res = computeBentBoxDimensions({
      product: drawing?.productName || drawing?.productCode || 'LPLR1CT',
      arms: effectiveArms,
      segments: bentCell.segments,
      angleDeg: newAngle,
      radiusMm: bentCell.radius,
      arcLengthMm: bentCell.arcLength,
      startConnector: newStartConn,
      endConnector: newEndConn,
      totalPieces: Math.max(1, totalBentPieces),
      profileWidthMm: prod?.widthMm ?? undefined,
      profileHeightMm: curvedLayerHeightMm(
        prod?.heightMm,
        drawing?.height,
        bentCell.height,
      ),
      kgPerMetre: prod?.kgPerNominalMetre ?? undefined,
      packFactor: prod?.packFactor,
      packagingKgPerM2: packingLimits?.packagingKgPerM2,
    });
    if (res) {
      const cL = Math.ceil(Math.max(res.planLengthMm, res.planWidthMm) / 10);
      const cW = Math.ceil(Math.min(res.planLengthMm, res.planWidthMm) / 10);
      const cH = Math.ceil(res.boxHeightMm / 10);
      updateBoxDims(box.id, { l: cL, w: cW, h: cH, unit: 'cm' }, false);
    }
  };

  const handleApplySuggestedDims = () => {
    if (suggestedDims) {
      updateBoxDims(box.id, {
        l: suggestedDims.l,
        w: suggestedDims.w,
        h: suggestedDims.h,
        unit: 'cm',
      }, false);
    }
  };

  const handleSaveTemplate = () => {
    if (bentResult && bentCell) {
      const drawing = allDrawings.find((d) => d.id === bentCell.drawingId);
      saveTemplate({
        id: `tpl-${Date.now()}`,
        product: drawing?.productName || drawing?.productCode || 'LPLR1CT',
        jointCode: bentResult.jointCode,
        arms: bentCell.arms || [bentCell.length],
        interiorAngle: bentCell.angle || 90,
        startConnector: bentCell.startConnector ?? true,
        endConnector: bentCell.endConnector ?? true,
        piecesPerBox: boxTotalUnits || 1,
        boxDims: {
          l: box.dims?.l || Math.ceil(bentResult.planLengthMm / 10),
          w: box.dims?.w || Math.ceil(bentResult.planWidthMm / 10),
          h: box.dims?.h || Math.ceil(bentResult.boxHeightMm / 10),
          unit: 'cm',
        },
        note: box.note || '',
        source: 'actual_box',
      });
      setSavedTemplateFeedback(true);
      setTimeout(() => setSavedTemplateFeedback(false), 2000);
    }
  };

  const sizeError = validation.errors.find(e => e.toLowerCase().includes('smaller than needed'));

  const hasLengthError = validation.errors.some(
    (e) => e.includes('Length exceeded') || e.includes('Box too long'),
  );
  const hasWidthError = validation.errors.some((e) => e.includes('Width exceeded'));
  const hasHeightError = validation.errors.some((e) => e.includes('Height exceeded'));
  const hasWeightError = validation.errors.some((e) => e.includes('Weight exceeded'));
  const hasBlockingError = validation.errors.length > 0;
  const hasWeightWarning = !ignoreWarnings && validation.warnings.some((w) => /weight/i.test(w));

  const boxTotalUnits = box.lines.reduce((sum, l) => sum + l.qty, 0);
  const dimsEdited = Boolean(
    box.dimsManual &&
      suggestedDims &&
      (box.dims?.l !== suggestedDims.l ||
        box.dims?.w !== suggestedDims.w ||
        box.dims?.h !== suggestedDims.h),
  );
  const isArcLike = bentCell?.shape === 'curved' || bentCell?.shape === 'ring';
  const arcSweepDeg = bentCell
    ? bentCell.arcLength && bentCell.radius && bentCell.radius > 0
      ? Math.round(((bentCell.arcLength / bentCell.radius) * 180) / Math.PI * 10) / 10
      : bentCell.angle
    : undefined;

  const defaultBentConnector = React.useMemo(() => {
    if (!bentCell) return false;
    return !hasStraightSection(allCells.filter((c) => c.drawingId === bentCell.drawingId));
  }, [bentCell, allCells]);

  return (
    <div
      ref={setNodeRef}
      className={`border rounded-lg bg-surface text-main transition-all duration-150 shadow-xs ${
        hasBlockingError
          ? 'border-danger'
          : hasWeightWarning
            ? 'border-amber-400'
            : isOver
              ? 'border-primary-token ring-2 ring-primary-token bg-tint-primary'
              : isActiveTarget
                ? 'border-primary-token ring-2 ring-primary-token'
                : 'border-token hover:border-primary-token'
      }`}
    >
      {/* Box Header: 16px padding */}
      <div className="p-4 border-b border-token bg-surface-2 rounded-t-lg flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 flex-wrap">
          {/* Active target badge / selector */}
          <button
            type="button"
            onClick={() => setActiveBoxId(isActiveTarget ? null : box.id)}
            className={`btn-base min-h-[32px] text-[13px] px-3 py-1 rounded font-bold transition-all cursor-pointer active:scale-95 ${
              isActiveTarget
                ? 'bg-primary-token border-primary-token text-on-primary shadow-xs'
                : 'bg-surface text-main hover:bg-surface-2 border border-token'
            }`}
            title={isActiveTarget ? 'Active packing target' : 'Click to select as packing target'}
          >
            <BoxIcon size={14} />
            <span>{isActiveTarget ? 'Active Target' : 'Box'}</span>
          </button>

          {/* Box Name Editor (Bold and distinctly visible in both light & dark mode) */}
          {hasPallets ? (
            <div className="flex items-baseline gap-2 font-mono px-1.5 py-0.5">
              <span className="key-value text-main">
                Box {finalNo}
              </span>
              <span className="text-[13px] text-muted">
                · was Box {origNo}
              </span>
            </div>
          ) : isEditingName ? (
            <input
              type="text"
              value={nameInput}
              autoFocus
              onChange={(e) => setNameInput(e.target.value)}
              onBlur={handleNameSubmit}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleNameSubmit();
                if (e.key === 'Escape') {
                  setNameInput(box.name);
                  setIsEditingName(false);
                }
              }}
              className="input-base font-mono key-value text-main w-32 h-[34px] min-h-[34px] shadow-xs"
            />
          ) : (
            <button
              type="button"
              onClick={() => {
                setNameInput(box.name);
                setIsEditingName(true);
              }}
              className="font-mono key-value text-main hover:text-primary-token transition-colors cursor-pointer px-2 py-0.5 rounded hover:bg-surface"
              title="Click to rename box"
            >
              {box.name}
            </button>
          )}

          {/* Total Pieces Badge */}
          <span className="font-mono chip-badge font-bold px-2.5 py-0.5 bg-surface text-main rounded border border-token">
            {boxTotalUnits} pcs
          </span>

          {/* Box type badge: Downlight / Curve / Straight */}
          <span
            className={`font-mono chip-badge font-bold px-2.5 py-0.5 rounded border ${
              boxHasDownlights
                ? 'bg-emerald-100 text-emerald-900 border-emerald-300 dark:bg-emerald-950/40 dark:text-emerald-200 dark:border-emerald-800'
                : validation.boxType === 'flat' || (validation as any).boxType === 'curve'
                  ? 'bg-amber-100 text-amber-900 border-amber-300 dark:bg-amber-950/40 dark:text-amber-200 dark:border-amber-800'
                  : 'bg-blue-100 text-blue-900 border-blue-300 dark:bg-blue-950/40 dark:text-blue-200 dark:border-blue-800'
            }`}
          >
            {boxHasDownlights
              ? 'Downlight'
              : validation.boxType === 'flat' || (validation as any).boxType === 'curve'
                ? 'Curve'
                : 'Straight'}
          </span>

          {box.isComplete && (
            <span className="flex items-center gap-1.5 text-[13px] font-semibold text-success-token px-2 py-0.5 bg-tint-success border border-success-token rounded chip-badge">
              <CheckCircle2 size={14} />
              <span>Complete</span>
            </span>
          )}

          {hasBlockingError ? (
            <span className="flex items-center gap-1 text-[12px] font-semibold px-2.5 py-0.5 rounded bg-tint-danger text-danger border border-danger/40">
              <AlertTriangle size={13} />
              <span>Needs attention</span>
            </span>
          ) : hasWeightWarning ? (
            <span className="flex items-center gap-1 text-[12px] font-semibold px-2.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300 dark:bg-amber-950/40 dark:text-amber-200 dark:border-amber-800">
              <AlertTriangle size={13} />
              <span>Weight note</span>
            </span>
          ) : null}
        </div>

        {/* Header Right Actions */}
        <div className="flex items-center gap-2">
          {suggestedDims && (
            <button
              type="button"
              onClick={handleApplySuggestedDims}
              title={`Size box: ${suggestedDims.l} x ${suggestedDims.w} x ${suggestedDims.h} cm`}
              className="btn-base min-h-[30px] text-[13px] font-mono px-2.5 py-1 text-primary-token bg-tint-primary hover:bg-primary-token hover:text-white border border-primary-token rounded transition-colors"
            >
              <Sparkles size={13} />
              <span>Fit {suggestedDims.l}x{suggestedDims.w}x{suggestedDims.h}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              if (
                box.lines.length === 0 ||
                window.confirm(`Delete ${box.name}? All packed units will be returned to cells.`)
              ) {
                deleteBoxById(box.id);
              }
            }}
            className="btn-base min-h-[30px] p-1.5 text-danger hover:bg-tint-danger rounded transition-colors cursor-pointer"
            title="Delete box (returns items to drawings)"
          >
            <Trash2 size={16} />
          </button>
        </div>
      </div>

      {/* Errors Banner (Red) */}
      {validation.errors.length > 0 && (
        <div className="px-4 py-2 bg-tint-danger border-b border-danger/30 text-danger text-xs font-semibold space-y-1">
          {validation.errors.map((err, i) => (
            <div key={i} className="flex items-center gap-1.5">
              <AlertTriangle size={13} className="shrink-0" />
              <span>{err}</span>
            </div>
          ))}
        </div>
      )}

      {/* Warnings — one compact line, details only when the user opens it */}
      {!ignoreWarnings && validation.warnings.length > 0 && (
        <details className="group px-4 py-1.5 bg-tint-warning border-b border-warning/30 text-xs">
          <summary className="flex items-center gap-1.5 cursor-pointer list-none font-semibold text-warning">
            <AlertTriangle size={13} />
            <span>
              {validation.warnings.length === 1
                ? '1 note'
                : `${validation.warnings.length} notes`}
            </span>
            <span className="font-normal text-muted">· details</span>
            <ChevronRight
              size={13}
              className="ml-auto transition-transform group-open:rotate-90"
            />
          </summary>
          <ul className="mt-1.5 space-y-1 text-main">
            {validation.warnings.map((warn, i) => (
              <li key={i} className="flex gap-1.5">
                <span className="text-warning">•</span>
                <span>{warn}</span>
              </li>
            ))}
          </ul>
        </details>
      )}

      {/* Calibration Offer */}
      {singleProductForCalibration && (
        <div className="px-4 py-2 bg-surface-2 border-b border-token flex items-center justify-between gap-2 text-xs">
          <span className="text-main">
            Set pack factor for <strong>{singleProductForCalibration.productName}</strong> = {singleProductForCalibration.medianFactor}
          </span>
          <button
            type="button"
            onClick={() => {
              setProductPackFactor(singleProductForCalibration.productId, singleProductForCalibration.medianFactor);
              showToast(`Set pack factor for ${singleProductForCalibration.productName} to ${singleProductForCalibration.medianFactor}`);
            }}
            className="btn-base text-xs px-2 py-1 bg-primary-token text-on-primary font-bold cursor-pointer"
          >
            Apply
          </button>
        </div>
      )}

      {/* Dimensions & Weight Grid: L CM, W CM, H CM, KG (16px padding) */}
      <div className="p-4 border-b border-token bg-surface">
        <div className="grid grid-cols-4 gap-3">
          <div>
            <label className={`col-header block mb-1 ${hasLengthError ? 'text-danger font-bold' : 'text-muted'}`}>
              L CM {hasLengthError && '!'}
            </label>
            <input
              type="number"
              min="0"
              placeholder="0"
              value={box.dims?.l || ''}
              onChange={(e) => handleDimChange('l', e.target.value)}
              className={`input-base text-center font-mono font-bold w-full ${
                hasLengthError ? 'border-danger ring-1 ring-danger text-danger bg-tint-danger' : ''
              }`}
            />
          </div>
          <div>
            <label className={`col-header block mb-1 ${hasWidthError ? 'text-danger font-bold' : 'text-muted'}`}>
              W CM {hasWidthError && '!'}
            </label>
            <input
              type="number"
              min="0"
              placeholder="0"
              value={box.dims?.w || ''}
              onChange={(e) => handleDimChange('w', e.target.value)}
              className={`input-base text-center font-mono font-bold w-full ${
                hasWidthError ? 'border-danger ring-1 ring-danger text-danger bg-tint-danger' : ''
              }`}
            />
          </div>
          <div>
            <label className={`col-header block mb-1 ${hasHeightError ? 'text-danger font-bold' : 'text-muted'}`}>
              H CM {hasHeightError && '!'}
            </label>
            <input
              type="number"
              min="0"
              placeholder="0"
              value={box.dims?.h || ''}
              onChange={(e) => handleDimChange('h', e.target.value)}
              className={`input-base text-center font-mono font-bold w-full ${
                hasHeightError ? 'border-danger ring-1 ring-danger text-danger bg-tint-danger' : ''
              }`}
            />
          </div>
          <div>
            <label className={`col-header block mb-1 ${hasWeightError ? 'text-danger font-bold' : 'text-muted'}`}>
              KG {hasWeightError && '!'}
            </label>
            <input
              type="number"
              min="0"
              placeholder="0"
              value={box.weight || ''}
              onChange={(e) => updateBoxWeight(box.id, parseFloat(e.target.value) || 0)}
              className={`input-base text-center font-mono font-bold w-full ${
                hasWeightError ? 'border-danger ring-1 ring-danger text-danger bg-tint-danger' : ''
              }`}
            />
          </div>
        </div>

        {/* Suggested Box Dimensions Card (non-overwriting, user must click to apply) */}
        {suggestedDims && (
          <div className="mt-2.5 rounded-md border border-token bg-surface-2 overflow-hidden">
            <div className="flex items-center justify-between gap-2 px-2.5 py-1.5">
              <span className="font-mono text-[12px] text-main flex items-center gap-1.5 min-w-0">
                <Sparkles size={13} className="text-primary-token shrink-0" />
                <span className="truncate" title={suggestedDims.label}>
                  Suggested{' '}
                  <strong className="text-main">
                    {suggestedDims.l} × {suggestedDims.w} × {suggestedDims.h} cm
                  </strong>
                </span>
                {downlightVoidReport && (
                  <span className="text-[12px] px-1.5 py-0.5 rounded bg-surface border border-token text-muted shrink-0">
                    {downlightVoidReport.fillPct}% full
                  </span>
                )}
                {dimsEdited && (
                  <span className="text-[12px] px-1 py-0.5 bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300 rounded font-semibold shrink-0">
                    edited
                  </span>
                )}
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                {dimsEdited && (
                  <button
                    type="button"
                    onClick={handleApplySuggestedDims}
                    className="btn-base text-[12px] font-medium px-2 py-0.5 rounded bg-surface border border-token hover:bg-surface-2 cursor-pointer"
                    title="Reset to computed box dimensions"
                  >
                    Reset
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleApplySuggestedDims}
                  className="btn-base text-[12px] font-bold px-2.5 py-0.5 rounded bg-primary-token text-on-primary hover:opacity-90 cursor-pointer shadow-xs active:scale-95"
                >
                  Apply
                </button>
              </div>
            </div>

            {/* Maths behind the suggested dimensions (collapsible) */}
            {suggestedDims.math.length > 0 && (
              <details className="group border-t border-token/70">
                <summary className="cursor-pointer select-none list-none px-2.5 py-1 text-[12px] text-muted hover:text-main flex items-center gap-1">
                  <ChevronRight size={12} className="transition-transform group-open:rotate-90 shrink-0" />
                  <span>How this size is calculated</span>
                </summary>
                <div className="px-2.5 pb-1.5 space-y-0.5 font-mono text-[12px] text-muted">
                  {suggestedDims.math.map((line, idx) => (
                    <div key={idx}>{line}</div>
                  ))}
                </div>
              </details>
            )}
          </div>
        )}

        {/* Smaller than needed alert */}
        {sizeError && (
          <div className="mt-2 flex items-center gap-1.5 text-xs text-danger font-semibold bg-tint-danger px-2.5 py-1.5 rounded border border-danger">
            <AlertTriangle size={14} className="shrink-0" />
            <span>Box {sizeError}</span>
          </div>
        )}

        {/* Shape breakdown (bent / curved / ring) */}
        {bentResult && (
          <div className="mt-2.5 rounded-md border border-token bg-surface-2 text-xs overflow-hidden">
            {/* Header: shape + joint code + template action */}
            <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 border-b border-token/70">
              <span className="flex items-center gap-1.5 min-w-0">
                <span className="px-1.5 py-0.5 bg-tint-primary text-primary-token rounded font-mono font-bold uppercase text-[12px]">
                  {bentCell?.shape || 'bent'}
                </span>
                <span className="font-mono text-[12px] font-bold text-main truncate">
                  {bentResult.jointCode}
                </span>
              </span>
              <button
                type="button"
                onClick={handleSaveTemplate}
                className="text-[12px] font-mono px-2 py-0.5 rounded border border-token hover:border-primary-token hover:text-primary-token transition-colors cursor-pointer bg-surface shrink-0"
                title="Save this box size as a reusable template for this joint shape"
              >
                {savedTemplateFeedback ? '✓ Saved!' : 'Save as template'}
              </button>
            </div>

            {/* Geometry controls */}
            {bentCell && (
              <div className="px-2.5 py-1.5 border-b border-token/70">
                {isArcLike ? (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 font-mono text-[12px]">
                    <span>
                      <span className="text-muted">Radius</span>{' '}
                      <b className="text-main">
                        {bentCell.radius ? `${Math.round(bentCell.radius)} mm` : '—'}
                      </b>
                    </span>
                    <span>
                      <span className="text-muted">Arc</span>{' '}
                      <b className="text-main">
                        {bentCell.arcLength ? `${bentCell.arcLength} mm` : '—'}
                      </b>
                    </span>
                    <span>
                      <span className="text-muted">Sweep</span>{' '}
                      <b className="text-main">{arcSweepDeg ? `${arcSweepDeg}°` : '—'}</b>
                    </span>
                    {bentCell.shape !== 'ring' && (
                      <span className="flex items-center gap-2 ml-auto">
                        <label className="flex items-center gap-1 cursor-pointer" title="Start connector">
                          <input
                            type="checkbox"
                            checked={bentCell.startConnector ?? defaultBentConnector}
                            onChange={(e) => handleUpdateBentGeometry({ startConnector: e.target.checked })}
                            className="rounded cursor-pointer"
                          />
                          <span>Start conn</span>
                        </label>
                        <label className="flex items-center gap-1 cursor-pointer" title="End connector">
                          <input
                            type="checkbox"
                            checked={bentCell.endConnector ?? defaultBentConnector}
                            onChange={(e) => handleUpdateBentGeometry({ endConnector: e.target.checked })}
                            className="rounded cursor-pointer"
                          />
                          <span>End conn</span>
                        </label>
                      </span>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2 font-mono text-[12px]">
                    <label className="flex items-center gap-1.5">
                      <span className="text-muted">Angle</span>
                      <input
                        type="number"
                        min={1}
                        max={180}
                        value={bentCell.angle || 90}
                        onChange={(e) => {
                          const val = parseInt(e.target.value, 10);
                          if (!isNaN(val) && val >= 1 && val <= 180) {
                            handleUpdateBentGeometry({ angle: val });
                          }
                        }}
                        className="w-11 px-1 py-0 bg-surface text-center font-bold text-main border border-token rounded focus:outline-none focus:border-primary-token"
                        title="Interior angle in degrees (1–180, 180 = straight)"
                      />
                      <span className="font-bold text-main">°</span>
                    </label>
                    <input
                      type="range"
                      min={1}
                      max={180}
                      step={1}
                      value={bentCell.angle || 90}
                      onChange={(e) => handleUpdateBentGeometry({ angle: parseInt(e.target.value, 10) })}
                      className="w-24 accent-primary-token cursor-pointer"
                      aria-label="Bend interior angle"
                    />
                    <select
                      value={[45, 60, 75, 90, 105, 120, 135, 150, 180].includes(bentCell.angle || 90) ? (bentCell.angle || 90) : 'custom'}
                      onChange={(e) => {
                        if (e.target.value !== 'custom') {
                          const val = parseInt(e.target.value, 10);
                          if (!isNaN(val)) {
                            handleUpdateBentGeometry({ angle: val });
                          }
                        }
                      }}
                      className="bg-surface font-mono text-xs text-main border border-token rounded px-1 py-0.5 cursor-pointer focus:outline-none"
                      title="Angle presets"
                    >
                      <option value="custom">Preset…</option>
                      <option value={90}>90°</option>
                      <option value={135}>135°</option>
                      <option value={120}>120°</option>
                      <option value={150}>150°</option>
                      <option value={45}>45°</option>
                      <option value={60}>60°</option>
                      <option value={75}>75°</option>
                      <option value={105}>105°</option>
                      <option value={180}>180° (straight)</option>
                    </select>
                    <span className="text-muted whitespace-nowrap">
                      turn {180 - (bentCell.angle || 90)}°
                    </span>
                    <span className="flex items-center gap-2 ml-auto">
                      <label className="flex items-center gap-1 cursor-pointer" title="Start connector">
                        <input
                          type="checkbox"
                          checked={bentCell.startConnector ?? defaultBentConnector}
                          onChange={(e) => handleUpdateBentGeometry({ startConnector: e.target.checked })}
                          className="rounded cursor-pointer"
                        />
                        <span>Start conn</span>
                      </label>
                      <label className="flex items-center gap-1 cursor-pointer" title="End connector">
                        <input
                          type="checkbox"
                          checked={bentCell.endConnector ?? defaultBentConnector}
                          onChange={(e) => handleUpdateBentGeometry({ endConnector: e.target.checked })}
                          className="rounded cursor-pointer"
                        />
                        <span>End conn</span>
                      </label>
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* Plan summary */}
            <div className="px-2.5 py-1.5 font-mono text-[12px] space-y-0.5">
              <div className="text-main">{bentResult.howLine}</div>
              <details className="group">
                <summary className="cursor-pointer select-none list-none text-muted hover:text-main flex items-center gap-1 text-[12px]">
                  <ChevronRight size={12} className="transition-transform group-open:rotate-90 shrink-0" />
                  <span>Plan breakdown</span>
                </summary>
                <div className="mt-0.5 space-y-0.5 text-muted">
                  <div>L-Axis: {bentResult.breakdownL}</div>
                  <div>W-Axis: {bentResult.breakdownB}</div>
                </div>
              </details>
            </div>

            {/* Joint Connection Table (collapsible) */}
            {bentResult.jointTable && bentResult.jointTable.length > 0 && (
              <details className="group border-t border-token/70">
                <summary className="cursor-pointer select-none list-none px-2.5 py-1 text-[12px] text-muted hover:text-main flex items-center gap-1">
                  <ChevronRight size={12} className="transition-transform group-open:rotate-90 shrink-0" />
                  <span>Joint table ({bentResult.jointTable.length})</span>
                </summary>
                <div className="overflow-x-auto border-t border-token/70">
                  <table className="w-full text-left font-mono text-[12px]">
                    <thead className="bg-surface border-b border-token text-muted">
                      <tr>
                        <th className="p-1">Pos</th>
                        <th className="p-1">Angle</th>
                        <th className="p-1">Turn</th>
                        <th className="p-1">Conn</th>
                        <th className="p-1">ΔX</th>
                        <th className="p-1">ΔY</th>
                      </tr>
                    </thead>
                    <tbody>
                      {bentResult.jointTable.map((row, idx) => (
                        <tr key={idx} className="border-b border-token/40 last:border-0 hover:bg-surface/50">
                          <td className="p-1">{row.pos}</td>
                          <td className="p-1">{row.interiorAngle}</td>
                          <td className="p-1">{row.turn}</td>
                          <td className="p-1">{row.connector}</td>
                          <td className="p-1">{row.xContrib}</td>
                          <td className="p-1">{row.yContrib}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            )}

            {/* Template Comparison */}
            {bentResult.templateComparison && (
              <div className="text-[12px] font-mono px-2.5 py-1.5 bg-surface border-t border-token/70 flex items-center justify-between gap-2">
                <span className="truncate">
                  Computed {bentResult.templateComparison.computedL}×{bentResult.templateComparison.computedW}×{bentResult.templateComparison.computedH} cm
                  {' · '}
                  Template {bentResult.templateComparison.actualL}×{bentResult.templateComparison.actualW}×{bentResult.templateComparison.actualH} cm
                </span>
                <span className="text-muted font-bold shrink-0">({bentResult.templateComparison.diffPercent}%)</span>
              </div>
            )}
          </div>
        )}

        {/* Weight & Freight Summary */}
        <div className="mt-2.5 pt-2 border-t border-token flex flex-col gap-1 text-[13px] font-mono text-muted">
          <div className="flex items-center justify-between">
            <span
              className="text-main font-semibold"
              title={`Fixture net ${wtRes.pieceWeightKg.toFixed(2)} kg${wtRes.driversWeightKg > 0 ? ` · Drivers ${wtRes.driversWeightKg.toFixed(2)} kg` : ''}${wtRes.extraBoxWeightKg > 0 ? ` · Extras ${wtRes.extraBoxWeightKg.toFixed(2)} kg` : ''}\nEstimated weight ${wtRes.estimatedWeightKg.toFixed(2)} kg (packaging not counted)${wtRes.actualWeightKg !== null ? ` · Actual ${wtRes.actualWeightKg.toFixed(2)} kg` : ''}`}
            >
              {wtRes.displayWeightText}
            </span>
            <div className="flex items-center gap-2">
              <span className="text-primary-token font-bold">{box.lines.reduce((s, l) => s + (l.qty || 0), 0)} pcs packed</span>
              {validation.stackPlan && (
                <span className="text-muted">({validation.stackPlan})</span>
              )}
            </div>
          </div>
          {freight.volumetricWeight !== null && (
            <div className="flex items-center justify-between">
              <span>Vol. Weight: {freight.volumetricWeight} kg</span>
              {freight.estimatedCost !== null && (
                <span className="text-primary-token font-bold">Est: ${freight.estimatedCost}</span>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Box Note & Accessories (always available for adding notes/drivers/extras) */}
      <div className="px-4 py-2 border-b border-token bg-surface-2 space-y-1.5 text-[13px]">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-muted text-[12px] uppercase shrink-0 font-mono">Note:</span>
          <input
            type="text"
            placeholder="Add note (e.g. drivers, extra items added in this box)..."
            value={box.note || ''}
            onChange={(e) => updateBoxNote(box.id, e.target.value)}
            className="input-base text-[13px] flex-1 py-1 font-mono"
          />
        </div>
        {box.accessories && box.accessories.trim().length > 0 && (
          <div className="flex items-center gap-2">
            <span className="font-semibold text-muted text-[12px] uppercase shrink-0 flex items-center gap-1 font-mono">
              Accessories:
            </span>
            <input
              type="text"
              placeholder="Accessories line..."
              value={box.accessories}
              onChange={(e) => updateBoxAccessories(box.id, e.target.value, false)}
              className="input-base text-[13px] flex-1 py-1 font-mono"
            />
          </div>
        )}
      </div>

      {/* Packed Items List: 16px padding */}
      <div className="p-4 min-h-[90px] space-y-2.5">
        {box.lines.length === 0 ? (
          <div
            className={`h-24 flex flex-col items-center justify-center border-2 border-dashed rounded-md text-center p-4 text-[13px] transition-colors ${
              isOver
                ? 'border-primary-token bg-tint-primary text-primary-token font-bold'
                : 'border-token text-muted'
            }`}
          >
            <p>{isOver ? 'Release section to pack into this box' : 'Drag section cells here to pack'}</p>
            <p className="text-[12px] text-muted mt-1">Or click "+1" or "All" on any section row</p>
          </div>
        ) : (
          box.lines.map((line, lineIdx) => {
            const cell = cellMap.get(line.cellId);
            const drawing = cell ? drawingMap.get(cell.drawingId) : undefined;
            const assignedLights = liveAllocations.boxLineLights.get(`${box.id}:${lineIdx}`) || [];

  return (
              <BoxLineRow
                key={`${line.cellId}-${lineIdx}`}
                line={line}
                boxId={box.id}
                cell={cell}
                drawing={drawing}
                assignedLights={assignedLights}
                onUnpack={(qty) => unpackFromBox(line.cellId, box.id, qty)}
                onPack={(qty) => packCell(line.cellId, box.id, qty)}
                onSetQty={(targetQty) => setBoxLineQty(line.cellId, box.id, targetQty)}
                onRemoveLine={() => unpackFromBox(line.cellId, box.id, line.qty)}
                isEditingAreas={editingAreaCellId === line.cellId}
                onToggleEditAreas={() =>
                  setEditingAreaCellId(editingAreaCellId === line.cellId ? null : line.cellId)
                }
                onAddAreaTag={(tag) => {
                  const updated = [...line.areas, tag];
                  updateBoxLineAreas(box.id, line.cellId, updated);
                }}
                onRemoveAreaTag={(idx) => {
                  const updated = line.areas.filter((_, i) => i !== idx);
                  updateBoxLineAreas(box.id, line.cellId, updated);
                }}
                onRemarkChange={(remark) => updateBoxLineRemark(box.id, line.cellId, remark)}
              />
            );
          })
        )}
      </div>
    </div>
  );
};
