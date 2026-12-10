import React, { useRef } from 'react';
import { useStore } from '../store/store';
import { BoxCard } from './BoxCard';
import { calculateTotalFreight } from '../model/freight';
import { computeBoxNumbering } from '../model/pallets';
import { Plus, Package, Truck, Box as BoxIcon, Search, Sparkles, AlertTriangle } from 'lucide-react';
import { useEdgeAutoScroll } from '../hooks/useEdgeAutoScroll';
import { validateAllBoxes } from '../model/boxValidation';
import { computeLiveLightAllocations } from '../model/locations';

interface BoxesPanelProps {
  onOpenAutoPack?: () => void;
}

export const BoxesPanel: React.FC<BoxesPanelProps> = ({ onOpenAutoPack }) => {
  const {
    boxes, cells, drawings, pallets, addBox, activeBoxId, config,
    boxesSearch, setBoxesSearch, packingLimits, productMaster,
    packingRules, profileCatalog, ignoreWarnings,
  } = useStore();
  const scrollRef = useRef<HTMLDivElement>(null);

  const boxValidationResults = React.useMemo(
    () => validateAllBoxes(boxes, cells, drawings, packingLimits, productMaster, packingRules, profileCatalog),
    [boxes, cells, drawings, packingLimits, productMaster, packingRules, profileCatalog],
  );
  const errorBoxesCount = boxValidationResults.filter((r) => r.errors.length > 0).length;
  const weightNoteBoxesCount = ignoreWarnings
    ? 0
    : boxValidationResults.filter(
        (r) => r.errors.length === 0 && r.warnings.some((w) => /weight/i.test(w)),
      ).length;

  const totalFreight = calculateTotalFreight(boxes, config.volumetricDivisor, config.ratePerKg);
  const totalPackedUnits = boxes.reduce((sum, b) => sum + b.lines.reduce((lSum, l) => lSum + l.qty, 0), 0);
  const activeBox = boxes.find((b) => b.id === activeBoxId);

  const numbering = React.useMemo(() => computeBoxNumbering(boxes, pallets), [boxes, pallets]);
  const liveAllocations = React.useMemo(
    () => computeLiveLightAllocations(drawings, cells, boxes),
    [drawings, cells, boxes],
  );
  const activeInfo = activeBox && pallets.length > 0 ? numbering.boxMap.get(activeBox.id) : null;
  const activeBoxDisplay = activeInfo
    ? `Active: Box ${activeInfo.finalNo} · was Box ${activeInfo.origNo}`
    : activeBox ? `Active: ${activeBox.name}` : null;

  // Filter boxes by search (box name, drawing no, job card, section label)
  const cellMap = new Map(cells.map((c) => [c.id, c]));
  const drawingMap = new Map(drawings.map((d) => [d.id, d]));

  const q = boxesSearch.trim().toLowerCase();
  const filteredBoxes = q
    ? boxes.filter((box) => {
        if (box.name.toLowerCase().includes(q)) return true;
        if ((box.note || '').toLowerCase().includes(q)) return true;
        return box.lines.some((line) => {
          const cell = cellMap.get(line.cellId);
          const drawing = cell ? drawingMap.get(cell.drawingId) : undefined;
          return (
            (drawing?.drawingNo || '').toLowerCase().includes(q) ||
            (drawing?.job || '').toLowerCase().includes(q) ||
            (cell?.label || '').toLowerCase().includes(q)
          );
        });
      })
    : boxes;

  // Edge auto-scroll only while drag is active (36px band, 250ms dwell, slow speed)
  useEdgeAutoScroll(scrollRef);

  return (
    <div className="flex flex-col h-full">
      {/* Sticky Header */}
      <div className="sticky top-0 z-10 bg-page pb-2 border-b border-token">
        <div className="flex flex-wrap items-center justify-between gap-2.5 py-2">
          <div className="flex items-center gap-2">
            <h2 className="section-title text-main flex items-center gap-1.5">
              <BoxIcon size={18} className="text-primary-token" />
              <span>Boxes ({boxes.length})</span>
            </h2>
            <span className="font-mono chip-badge font-bold px-2.5 py-0.5 bg-tint-primary border border-primary-token rounded text-primary-token">
              {totalPackedUnits} packed
            </span>
            {errorBoxesCount > 0 && (
              <span className="font-mono chip-badge font-bold px-2.5 py-0.5 bg-tint-danger border border-danger rounded text-danger flex items-center gap-1 text-xs">
                <AlertTriangle size={13} />
                <span>{errorBoxesCount} {errorBoxesCount === 1 ? 'box' : 'boxes'} with errors</span>
              </span>
            )}
            {errorBoxesCount === 0 && weightNoteBoxesCount > 0 && (
              <span className="font-mono chip-badge font-semibold px-2.5 py-0.5 bg-amber-100 border border-amber-300 rounded text-amber-900 flex items-center gap-1 text-xs dark:bg-amber-950/40 dark:text-amber-200 dark:border-amber-800">
                <AlertTriangle size={13} />
                <span>{weightNoteBoxesCount} {weightNoteBoxesCount === 1 ? 'weight note' : 'weight notes'}</span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {activeBox ? (
              <span className="chip-badge font-bold bg-primary-token text-on-primary px-3 py-1 rounded shadow-xs">
                {activeBoxDisplay}
              </span>
            ) : (
              <span className="text-[13px] font-medium text-muted">No box selected</span>
            )}

            {onOpenAutoPack && (
              <button
                type="button"
                onClick={onOpenAutoPack}
                className="btn-base bg-tint-primary border border-primary-token text-primary-token hover:bg-primary-token hover:text-white font-bold shadow-xs flex items-center gap-1.5 cursor-pointer"
                title="Automatically pack unpacked units using product family rules"
              >
                <Sparkles size={15} />
                <span>Auto-pack all</span>
              </button>
            )}

            <button
              type="button"
              onClick={addBox}
              className="btn-base bg-primary-token border-primary-token text-on-primary font-semibold shadow-xs"
              title="Create a new box"
            >
              <Plus size={16} />
              <span>+ Add box</span>
            </button>
          </div>
        </div>

        {/* Search box */}
        <div className="relative">
          <Search size={15} className="absolute left-3 top-2.5 text-muted pointer-events-none" />
          <input
            type="text"
            placeholder="Search boxes / drawing / job..."
            value={boxesSearch}
            onChange={(e) => setBoxesSearch(e.target.value)}
            className="input-base w-full pl-9 pr-3"
          />
        </div>

        {/* Freight total */}
        {totalFreight.totalVolumetricWeight !== null && (
          <div className="mt-2 p-2.5 bg-surface border border-token rounded-md text-[13px] font-mono flex items-center justify-between text-main shadow-xs">
            <div className="flex items-center gap-2">
              <Truck size={15} className="text-primary-token" />
              <span className="text-muted">Total Weight:</span>
              <span className="font-bold text-main">{totalFreight.totalChargeableWeight} kg</span>
            </div>
            {totalFreight.totalCost !== null && (
              <div className="text-primary-token font-bold">Est: ${totalFreight.totalCost}</div>
            )}
          </div>
        )}
      </div>

      {/* Scrollable Content: 12px gap between cards */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto pr-1 space-y-3 mt-3 pb-6">
        {boxes.length === 0 ? (
          <div className="bg-surface border border-token rounded-lg p-10 text-center flex flex-col items-center justify-center gap-3 shadow-xs">
            <div className="p-3 bg-surface-2 rounded-full text-muted">
              <Package size={28} />
            </div>
            <div>
              <h3 className="text-[16px] font-bold text-main">No boxes created</h3>
              <p className="text-[13px] text-muted mt-1">
                Create a box to start packing sections from the drawings panel.
              </p>
            </div>
            <button
              type="button"
              onClick={addBox}
              className="btn-base bg-primary-token border-primary-token text-on-primary"
            >
              <Plus size={16} />
              <span>Create First Box</span>
            </button>
          </div>
        ) : filteredBoxes.length === 0 ? (
          <div className="bg-surface border border-token rounded-lg p-8 text-center text-[13px] text-muted">
            No boxes matching the current search.
          </div>
        ) : (
          filteredBoxes.map((box) => (
            <BoxCard
              key={box.id}
              box={box}
              allCells={cells}
              allDrawings={drawings}
              numbering={numbering}
              liveAllocations={liveAllocations}
            />
          ))
        )}
      </div>
    </div>
  );
};
