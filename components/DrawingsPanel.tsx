import React, { useRef } from 'react';
import { useStore } from '../store/store';
import { DrawingCard } from './DrawingCard';
import { DrawingDropZone } from './DrawingDropZone';
import { AddDrawingModal } from './AddDrawingModal';
import { Plus, Search, FileText } from 'lucide-react';
import { useEdgeAutoScroll } from '../hooks/useEdgeAutoScroll';
import { computeLiveLightAllocations } from '../model/locations';

interface DrawingsPanelProps {
  selectedCellIds: Set<string>;
  onToggleCellSelect: (cellId: string, e: React.MouseEvent) => void;
}

export const DrawingsPanel: React.FC<DrawingsPanelProps> = ({
  selectedCellIds,
  onToggleCellSelect,
}) => {
  const {
    drawings,
    cells,
    showUnpackedOnly,
    toggleUnpackedOnly,
    sectionsSearch,
    setSectionsSearch,
    boxes,
  } = useStore();

  const liveAllocations = React.useMemo(
    () => computeLiveLightAllocations(drawings, cells, boxes),
    [drawings, cells, boxes],
  );

  const [isAddModalOpen, setIsAddModalOpen] = React.useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Group cells by drawingId
  const cellsByDrawing = new Map<string, typeof cells>();
  for (const c of cells) {
    const list = cellsByDrawing.get(c.drawingId) || [];
    list.push(c);
    cellsByDrawing.set(c.drawingId, list);
  }

  // Filter drawings – search by drawing no., job card, section name
  const q = sectionsSearch.trim().toLowerCase();
  const filteredDrawings = drawings.filter((d) => {
    const dCells = cellsByDrawing.get(d.id) || [];
    const hasRemaining = dCells.some((c) => c.remainingQty > 0);

    if (showUnpackedOnly && !hasRemaining) return false;

    if (!q) return true;
    return (
      d.drawingNo.toLowerCase().includes(q) ||
      (d.job || '').toLowerCase().includes(q) ||
      d.productName.toLowerCase().includes(q) ||
      d.type.toLowerCase().includes(q) ||
      d.client.toLowerCase().includes(q) ||
      d.leadCode.toLowerCase().includes(q) ||
      d.areas.some((a) => a.name.toLowerCase().includes(q)) ||
      dCells.some((c) => c.label.toLowerCase().includes(q))
    );
  });

  // Edge auto-scroll only while drag is active (36px band, 250ms dwell, slow speed)
  useEdgeAutoScroll(scrollRef);

  return (
    <div className="flex flex-col h-full">
      {/* Sticky Header */}
      <div className="sticky top-0 z-10 bg-page pb-2 border-b border-token">
        <DrawingDropZone />

        <div className="flex flex-wrap items-center justify-between gap-2.5 text-[13px] py-2 px-1">
          <span className="text-muted">
            Drag <strong className="text-main">::</strong> handle to a box. Ticked rows drag together.
          </span>

          <div className="flex items-center gap-3">
            {/* Search Box */}
            <div className="relative">
              <Search size={15} className="absolute left-3 top-2.5 text-muted pointer-events-none" />
              <input
                type="text"
                placeholder="Search drawing / job / section..."
                value={sectionsSearch}
                onChange={(e) => setSectionsSearch(e.target.value)}
                className="input-base pl-9 pr-3 w-48 sm:w-56"
              />
            </div>

            {/* Hide Packed Sections Checkbox */}
            <label className="flex items-center gap-1.5 text-[13px] text-main font-medium cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showUnpackedOnly}
                onChange={toggleUnpackedOnly}
                className="w-4 h-4 accent-emerald-600 rounded cursor-pointer"
              />
              <span>Hide packed</span>
            </label>

            <button
              type="button"
              onClick={() => setIsAddModalOpen(true)}
              className="btn-base bg-primary-token border-primary-token text-on-primary font-semibold shadow-xs"
            >
              <Plus size={15} />
              <span>Manual drawing</span>
            </button>
          </div>
        </div>
      </div>

      {/* Scrollable Content: 12px gap between cards */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto pr-1 space-y-3 mt-3 pb-6">
        {drawings.length === 0 ? (
          <div className="bg-surface border border-token rounded-lg p-10 text-center flex flex-col items-center justify-center gap-3 shadow-xs">
            <div className="p-3 bg-tint-primary rounded-full text-primary-token">
              <FileText size={28} />
            </div>
            <div>
              <h3 className="text-[16px] font-bold text-main">No production drawings loaded</h3>
              <p className="text-[13px] text-muted mt-1 max-w-md">
                Drop a drawing PDF file above to generate isolated section rows.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2.5 mt-2">
              <button
                type="button"
                onClick={() => setIsAddModalOpen(true)}
                className="btn-base bg-primary-token border-primary-token text-on-primary font-semibold shadow-xs"
              >
                <Plus size={16} />
                <span>Add Manual Drawing</span>
              </button>
            </div>
          </div>
        ) : filteredDrawings.length === 0 ? (
          <div className="bg-surface border border-token rounded-lg p-8 text-center text-[13px] text-muted shadow-xs">
            No drawings matching the current filter.
          </div>
        ) : (
          filteredDrawings.map((drawing) => (
            <DrawingCard
              key={drawing.id}
              drawing={drawing}
              cells={cellsByDrawing.get(drawing.id) || []}
              selectedCellIds={selectedCellIds}
              onToggleCellSelect={onToggleCellSelect}
              liveAllocations={liveAllocations}
            />
          ))
        )}
      </div>

      {/* Add Drawing Modal */}
      <AddDrawingModal
        isOpen={isAddModalOpen}
        onClose={() => setIsAddModalOpen(false)}
      />
    </div>
  );
};
