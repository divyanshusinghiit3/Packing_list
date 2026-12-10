import React, { useState } from 'react';
import type { Drawing, SectionCell } from '../model/types';
import { useStore } from '../store/store';
import { getPackedQtyForLocationSection } from '../model/locations';
import { X, Search, Sparkles, Box as BoxIcon } from 'lucide-react';

interface LocationPickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  drawing: Drawing;
  cell: SectionCell;
  targetBoxId?: string;
}

export const LocationPickerModal: React.FC<LocationPickerModalProps> = ({
  isOpen,
  onClose,
  drawing,
  cell,
  targetBoxId,
}) => {
  const { packCell, boxes } = useStore();
  const [searchTerm, setSearchTerm] = useState('');

  if (!isOpen) return null;

  const effectiveBoxId = targetBoxId || boxes[0]?.id;

  const locs = drawing.locations || [];
  const availableLocs = locs
    .map((loc) => {
      const locQty = loc.qty ?? 1;
      const packed = getPackedQtyForLocationSection(boxes, cell.id, loc.id);
      const remaining = Math.max(0, locQty - packed);
      return { loc, remaining, total: locQty };
    })
    .filter((item) => item.remaining > 0);

  const filtered = availableLocs.filter(({ loc }) => {
    const term = searchTerm.toLowerCase();
    const str = `${loc.floor} ${loc.zone || ''} ${loc.area} ${loc.type || ''}`.toLowerCase();
    return str.includes(term);
  });

  const handlePackOne = (locId: string) => {
    if (!effectiveBoxId) return;
    packCell(cell.id, effectiveBoxId, 1, locId);
    onClose();
  };

  const handleAutoPick = () => {
    if (availableLocs.length > 0 && effectiveBoxId) {
      handlePackOne(availableLocs[0]!.loc.id);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-fadeIn">
      <div className="bg-surface border border-token rounded-xl max-w-lg w-full shadow-2xl overflow-hidden flex flex-col max-h-[85vh] text-main">
        {/* Header */}
        <div className="p-4 border-b border-token flex items-center justify-between bg-surface-2">
          <div>
            <h3 className="text-sm font-bold text-main flex items-center gap-2">
              <BoxIcon size={18} className="text-primary-token" />
              <span>Select Location for {drawing.drawingNo} - {cell.label}</span>
            </h3>
            <p className="text-xs text-muted mt-0.5">
              Available remaining units: {availableLocs.reduce((s, i) => s + i.remaining, 0)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-muted hover:text-main hover:bg-surface-2 rounded-lg transition-colors cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        {/* Search & Auto-Pick Action Bar */}
        <div className="p-3 border-b border-token bg-surface-2/60 flex items-center gap-2">
          <div className="relative flex-1">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Filter by floor, zone, area, type..."
              className="input-base w-full pl-9 pr-3 py-1.5 text-xs"
              autoFocus
            />
          </div>
          <button
            type="button"
            onClick={handleAutoPick}
            disabled={availableLocs.length === 0}
            className="btn-base flex items-center gap-1.5 px-3 py-1.5 bg-primary-token hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed text-on-primary text-xs font-semibold rounded-lg transition-opacity shrink-0 shadow-xs cursor-pointer"
            title="Auto-pack from first available location"
          >
            <Sparkles size={14} />
            <span>Auto: next free</span>
          </button>
        </div>

        {/* Location List */}
        <div className="flex-1 overflow-y-auto p-3 divide-y divide-token">
          {filtered.length === 0 ? (
            <div className="text-center py-8 text-xs text-muted italic">
              {availableLocs.length === 0
                ? 'All locations are fully packed for this section.'
                : 'No locations match your search query.'}
            </div>
          ) : (
            filtered.map(({ loc, remaining, total }) => (
              <div
                key={loc.id}
                className="py-2.5 flex items-center justify-between gap-3 hover:bg-surface-2 px-2.5 rounded-lg transition-colors"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap font-mono text-xs">
                    {loc.type && (
                      <span className="chip-badge px-2 py-0.5 bg-tint-primary border border-primary/30 text-primary-token rounded-md font-bold">
                        {loc.type}
                      </span>
                    )}
                    {loc.floor && (
                      <span className="text-main font-semibold">{loc.floor}</span>
                    )}
                    {loc.zone && (
                      <span className="text-muted">· Zone {loc.zone}</span>
                    )}
                    <span className="text-main font-medium truncate">· {loc.area}</span>
                  </div>
                  <div className="text-xs text-muted mt-0.5">
                    <span className="text-emerald-600 dark:text-emerald-400 font-bold">{remaining}</span> of {total} units left
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => handlePackOne(loc.id)}
                  className="btn-base px-3 py-1 bg-tint-primary hover:bg-primary-token text-primary-token hover:text-on-primary border border-primary/40 rounded-md text-xs font-bold transition-colors cursor-pointer"
                >
                  Pack 1
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
