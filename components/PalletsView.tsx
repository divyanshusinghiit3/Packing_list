import React, { useState, useRef } from 'react';
import { useStore } from '../store/store';
import {
  computeBoxNumbering,
  calculatePalletBoxWeightSum,
  getBoxDrawingNos,
  getBoxOrigNo,
} from '../model/pallets';
import {
  Plus,
  Trash2,
  ChevronUp,
  ChevronDown,
  X,
  GripVertical,
  Search,
  Box as BoxIcon,
  Layers,
  ArrowRight,
  CheckSquare,
  Square,
} from 'lucide-react';
import { useEdgeAutoScroll } from '../hooks/useEdgeAutoScroll';

export const PalletsView: React.FC = () => {
  const {
    boxes,
    cells,
    drawings,
    pallets,
    addPallet,
    updatePallet,
    deletePallet,
    movePallet,
    addBoxToPallet,
    addBoxesToPallet,
    removeBoxFromPallet,
    moveBoxInPallet,
    showToast,
  } = useStore();

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedBoxIds, setSelectedBoxIds] = useState<Set<string>>(new Set());
  const [editingPalletNameId, setEditingPalletNameId] = useState<string | null>(null);
  const [palletNameInput, setPalletNameInput] = useState('');
  const [dragOverPalletId, setDragOverPalletId] = useState<string | null>(null);

  const leftScrollRef = useRef<HTMLDivElement>(null);
  const rightScrollRef = useRef<HTMLDivElement>(null);

  // Edge auto-scroll during drag
  useEdgeAutoScroll(leftScrollRef);
  useEdgeAutoScroll(rightScrollRef);

  // Live box numbering
  const numbering = computeBoxNumbering(boxes, pallets);

  // Set of all boxIds currently on any pallet
  const palletBoxIdsSet = new Set<string>();
  for (const p of pallets) {
    for (const bId of p.boxIds) {
      palletBoxIdsSet.add(bId);
    }
  }

  // Boxes not on any pallet
  const unpalletizedBoxes = boxes.filter((b) => !palletBoxIdsSet.has(b.id));

  // Search filter
  const q = searchQuery.trim().toLowerCase();
  const filteredUnpalletized = q
    ? unpalletizedBoxes.filter((box) => {
        const info = numbering.boxMap.get(box.id);
        const finalNoStr = String(info?.finalNo ?? '');
        const origNoStr = String(info?.origNo ?? getBoxOrigNo(box));
        if (`box ${finalNoStr}`.includes(q) || finalNoStr === q) return true;
        if (`box ${origNoStr}`.includes(q) || origNoStr === q) return true;
        if ((box.note || '').toLowerCase().includes(q)) return true;

        const dwgNos = getBoxDrawingNos(box, cells, drawings);
        if (dwgNos.some((d) => d.toLowerCase().includes(q))) return true;

        // Check job cards
        const cellMap = new Map(cells.map((c) => [c.id, c]));
        const dwgMap = new Map(drawings.map((d) => [d.id, d]));
        for (const line of box.lines) {
          const cell = cellMap.get(line.cellId);
          if (cell) {
            const dwg = dwgMap.get(cell.drawingId);
            if ((dwg?.job || '').toLowerCase().includes(q)) return true;
          }
        }
        return false;
      })
    : unpalletizedBoxes;

  // Multi-selection handlers
  const handleToggleSelect = (boxId: string) => {
    setSelectedBoxIds((prev) => {
      const next = new Set(prev);
      if (next.has(boxId)) {
        next.delete(boxId);
      } else {
        next.add(boxId);
      }
      return next;
    });
  };

  const handleSelectAll = () => {
    if (selectedBoxIds.size === filteredUnpalletized.length) {
      setSelectedBoxIds(new Set());
    } else {
      setSelectedBoxIds(new Set(filteredUnpalletized.map((b) => b.id)));
    }
  };

  const handleMoveSelectedToPallet = (palletId: string) => {
    if (selectedBoxIds.size === 0) return;
    const boxIdsToMove = Array.from(selectedBoxIds);
    addBoxesToPallet(palletId, boxIdsToMove);
    setSelectedBoxIds(new Set());
    showToast(`Moved ${boxIdsToMove.length} boxes onto pallet`);
  };

  // Drag handlers for unpalletized box
  const handleDragStartBox = (e: React.DragEvent, boxId: string) => {
    e.dataTransfer.setData('text/plain', boxId);
    e.dataTransfer.setData('application/json', JSON.stringify({ type: 'box', boxId }));
    e.dataTransfer.effectAllowed = 'copyMove';
  };

  const handleDragEndBox = () => {
    setDragOverPalletId(null);
  };

  // Drop handlers on pallet card
  const handleDropOnPallet = (e: React.DragEvent, palletId: string) => {
    e.preventDefault();
    setDragOverPalletId(null);

    const raw = e.dataTransfer.getData('application/json');
    if (!raw) return;

    try {
      const data = JSON.parse(raw);
      if (data.type === 'box' && data.boxId) {
        addBoxToPallet(palletId, data.boxId);
        showToast('Box added to pallet');
      }
    } catch {
      // Ignore invalid data
    }
  };

  // Drag reorder inside pallet
  const handlePalletBoxDragStart = (e: React.DragEvent, palletId: string, boxId: string) => {
    e.stopPropagation();
    e.dataTransfer.setData(
      'application/json',
      JSON.stringify({ type: 'pallet-box', palletId, boxId })
    );
    e.dataTransfer.effectAllowed = 'move';
  };

  const handlePalletBoxDrop = (e: React.DragEvent, targetPalletId: string, targetBoxId: string) => {
    e.preventDefault();
    e.stopPropagation();

    const raw = e.dataTransfer.getData('application/json');
    if (!raw) return;

    try {
      const data = JSON.parse(raw);
      if (data.type === 'pallet-box' && data.boxId && data.palletId === targetPalletId) {
        const pallet = pallets.find((p) => p.id === targetPalletId);
        if (!pallet) return;
        const fromIdx = pallet.boxIds.indexOf(data.boxId);
        const toIdx = pallet.boxIds.indexOf(targetBoxId);
        if (fromIdx !== -1 && toIdx !== -1 && fromIdx !== toIdx) {
          const newBoxIds = [...pallet.boxIds];
          const [moved] = newBoxIds.splice(fromIdx, 1);
          if (moved !== undefined) {
            newBoxIds.splice(toIdx, 0, moved);
            updatePallet(targetPalletId, { boxIds: newBoxIds });
          }
        }
      } else if (data.type === 'box' && data.boxId) {
        addBoxToPallet(targetPalletId, data.boxId);
      }
    } catch {
      // Ignore
    }
  };

  return (
    <div className="h-full grid grid-cols-1 lg:grid-cols-12 gap-6 pt-4">
      {/* ── Left Pane: Unpalletized Boxes (5 cols on desktop) ─────────────── */}
      <div className="lg:col-span-5 h-full flex flex-col min-h-0">
        {/* Sticky Header */}
        <div className="sticky top-0 z-10 bg-page pb-2 border-b border-token">
          <div className="flex items-center justify-between gap-2.5 py-2">
            <div className="flex items-center gap-2">
              <h2 className="section-title text-main flex items-center gap-1.5">
                <BoxIcon size={18} className="text-primary-token" />
                <span>Boxes ({unpalletizedBoxes.length})</span>
              </h2>
              <span className="chip-badge font-mono font-medium px-2 py-0.5 rounded bg-surface-2 text-muted border border-token">
                Not on pallet
              </span>
            </div>

            {filteredUnpalletized.length > 0 && (
              <button
                type="button"
                onClick={handleSelectAll}
                className="btn-base min-h-[32px] text-[13px] px-2.5 py-1 rounded bg-surface text-main border border-token hover:bg-surface-2 transition-colors flex items-center gap-1.5 cursor-pointer shadow-xs"
              >
                {selectedBoxIds.size === filteredUnpalletized.length ? (
                  <>
                    <CheckSquare size={15} className="text-primary-token" />
                    <span>Deselect All</span>
                  </>
                ) : (
                  <>
                    <Square size={15} />
                    <span>Select All</span>
                  </>
                )}
              </button>
            )}
          </div>

          {/* Search Box */}
          <div className="relative mt-1">
            <Search size={15} className="absolute left-3 top-2.5 text-muted pointer-events-none" />
            <input
              type="text"
              placeholder="Search drawing / job / box no..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="input-base w-full pl-9 pr-3"
            />
          </div>

          {/* Multi-Selection Action Bar (Touch and Bulk Move) */}
          {selectedBoxIds.size > 0 && (
            <div className="mt-2 p-3 bg-tint-primary border border-primary-token rounded-lg flex flex-wrap items-center justify-between gap-2 animate-in fade-in duration-150">
              <span className="text-[13px] font-bold text-primary-token">
                {selectedBoxIds.size} box{selectedBoxIds.size === 1 ? '' : 'es'} selected
              </span>

              {pallets.length > 0 ? (
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[13px] text-main font-medium">Move to:</span>
                  {pallets.map((pallet, pIdx) => (
                    <button
                      key={pallet.id}
                      type="button"
                      onClick={() => handleMoveSelectedToPallet(pallet.id)}
                      className="btn-base min-h-[30px] px-2.5 py-1 text-[13px] font-bold text-on-primary bg-primary-token hover:brightness-105 rounded transition-all shadow-xs active:scale-95 cursor-pointer flex items-center gap-1"
                      title={`Move selected boxes to ${pallet.name}`}
                    >
                      <ArrowRight size={13} />
                      <span>{pallet.name || `Pallet ${pIdx + 1}`}</span>
                    </button>
                  ))}
                </div>
              ) : (
                <span className="text-[13px] text-warning-token font-medium">
                  Create a pallet first to move boxes
                </span>
              )}
            </div>
          )}
        </div>

        {/* Scrollable Unpalletized Boxes List: 12px gap between cards */}
        <div ref={leftScrollRef} className="flex-1 overflow-y-auto pr-1 space-y-3 mt-3 pb-6">
          {unpalletizedBoxes.length === 0 ? (
            <div className="bg-surface border border-token rounded-lg p-10 text-center flex flex-col items-center justify-center gap-3 shadow-xs">
              <div className="p-3 bg-tint-primary rounded-full text-primary-token">
                <BoxIcon size={28} />
              </div>
              <div>
                <h3 className="text-[16px] font-bold text-main">
                  {boxes.length === 0 ? 'No boxes created yet' : 'All boxes are packed on pallets!'}
                </h3>
                <p className="text-[13px] text-muted mt-1">
                  {boxes.length === 0
                    ? 'Switch to Packing view to create boxes and pack sections.'
                    : 'To remove a box from a pallet, click the (x) button on the pallet card.'}
                </p>
              </div>
            </div>
          ) : filteredUnpalletized.length === 0 ? (
            <div className="bg-surface border border-token rounded-lg p-8 text-center text-[13px] text-muted">
              No boxes matching current search.
            </div>
          ) : (
            filteredUnpalletized.map((box) => {
              const info = numbering.boxMap.get(box.id);
              const finalNo = info?.finalNo ?? box.origNo;
              const origNo = box.origNo ?? info?.origNo;
              const dwgNos = getBoxDrawingNos(box, cells, drawings);
              const totalPieces = box.lines.reduce((s, l) => s + l.qty, 0);
              const isSelected = selectedBoxIds.has(box.id);

              const dimsStr =
                box.dims && (box.dims.l || box.dims.w || box.dims.h)
                  ? `${box.dims.l || 0} x ${box.dims.w || 0} x ${box.dims.h || 0} cm`
                  : null;
              const weightStr =
                typeof box.weight === 'number' && box.weight > 0
                  ? `${box.weight} kg`
                  : null;

              return (
                <div
                  key={box.id}
                  draggable={true}
                  onDragStart={(e) => handleDragStartBox(e, box.id)}
                  onDragEnd={handleDragEndBox}
                  className={`border rounded-lg p-4 transition-all select-none cursor-grab active:cursor-grabbing shadow-xs ${
                    isSelected
                      ? 'bg-tint-primary border-primary-token ring-1 ring-primary-token'
                      : 'bg-surface border-token hover:border-primary-token'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    {/* Checkbox and Box Identifiers */}
                    <div className="flex items-start gap-2.5 flex-1 min-w-0">
                      <button
                        type="button"
                        onClick={() => handleToggleSelect(box.id)}
                        className="mt-0.5 text-muted hover:text-primary-token cursor-pointer"
                        title={isSelected ? 'Deselect box' : 'Select box'}
                      >
                        {isSelected ? (
                          <CheckSquare size={18} className="text-primary-token" />
                        ) : (
                          <Square size={18} />
                        )}
                      </button>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline gap-2 flex-wrap">
                          <span className="key-value font-mono text-main">
                            Box {finalNo}
                          </span>
                          <span className="text-[13px] font-mono text-muted">
                            · was Box {origNo}
                          </span>

                          <span className="chip-badge font-mono font-bold px-2 py-0.5 rounded bg-surface-2 text-main border border-token">
                            {totalPieces} pcs
                          </span>
                        </div>

                        {/* Drawing numbers */}
                        {dwgNos.length > 0 && (
                          <div className="flex items-center gap-1.5 mt-2 flex-wrap">
                            <span className="col-header text-muted">
                              Drawings:
                            </span>
                            {dwgNos.map((dwg) => (
                              <span
                                key={dwg}
                                className="font-mono chip-badge font-bold px-2 py-0.5 bg-surface-2 text-main border border-token rounded"
                              >
                                {dwg}
                              </span>
                            ))}
                          </div>
                        )}

                        {/* Dimensions & Weight */}
                        <div className="flex items-center gap-3 mt-2 text-[13px] font-mono text-muted flex-wrap">
                          {dimsStr && <span>Dims: {dimsStr}</span>}
                          {weightStr && <span>Weight: {weightStr}</span>}
                          {box.note && <span className="italic">{box.note}</span>}
                        </div>
                      </div>
                    </div>

                    {/* Quick Move Button */}
                    {pallets.length > 0 && (
                      <div className="shrink-0 flex items-center gap-1">
                        <select
                          aria-label="Add to Pallet"
                          onChange={(e) => {
                            if (e.target.value) {
                              addBoxToPallet(e.target.value, box.id);
                              e.target.value = '';
                            }
                          }}
                          defaultValue=""
                          className="input-base text-[13px] h-[34px] min-h-[34px] px-2 py-0.5 cursor-pointer"
                        >
                          <option value="" disabled>
                            + To Pallet...
                          </option>
                          {pallets.map((p, idx) => (
                            <option key={p.id} value={p.id}>
                              {p.name || `Pallet ${idx + 1}`}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* ── Right Pane: Pallets (7 cols on desktop) ───────────────────────── */}
      <div className="lg:col-span-7 h-full flex flex-col min-h-0">
        {/* Sticky Header */}
        <div className="sticky top-0 z-10 bg-page pb-2 border-b border-token">
          <div className="flex items-center justify-between gap-2.5 py-2">
            <div className="flex items-center gap-2">
              <h2 className="section-title text-main flex items-center gap-1.5">
                <Layers size={18} className="text-primary-token" />
                <span>Pallets ({pallets.length})</span>
              </h2>
            </div>

            <button
              type="button"
              onClick={() => addPallet()}
              className="btn-base bg-primary-token border-primary-token text-on-primary font-semibold shadow-xs"
              title="Create a new pallet"
            >
              <Plus size={16} />
              <span>+ Add pallet</span>
            </button>
          </div>
        </div>

        {/* Scrollable Pallets List: 12px gap between cards */}
        <div ref={rightScrollRef} className="flex-1 overflow-y-auto pr-1 space-y-3 mt-3 pb-6">
          {pallets.length === 0 ? (
            <div className="bg-surface border border-token rounded-lg p-10 text-center flex flex-col items-center justify-center gap-3 shadow-xs">
              <div className="p-3 bg-tint-primary rounded-full text-primary-token">
                <Layers size={28} />
              </div>
              <div>
                <h3 className="text-[16px] font-bold text-main">
                  No pallets created
                </h3>
                <p className="text-[13px] text-muted mt-1 max-w-md mx-auto">
                  Click "+ Add pallet" to create your first pallet, then drag boxes from the left list onto the pallet.
                </p>
              </div>
              <button
                type="button"
                onClick={() => addPallet()}
                className="btn-base bg-primary-token border-primary-token text-on-primary"
              >
                <Plus size={16} />
                <span>Create First Pallet</span>
              </button>
            </div>
          ) : (
            pallets.map((pallet, pIdx) => {
              const isOver = dragOverPalletId === pallet.id;
              const boxSum = calculatePalletBoxWeightSum(pallet, boxes);

              return (
                <div
                  key={pallet.id}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'copy';
                    if (dragOverPalletId !== pallet.id) setDragOverPalletId(pallet.id);
                  }}
                  onDragLeave={() => {
                    if (dragOverPalletId === pallet.id) setDragOverPalletId(null);
                  }}
                  onDrop={(e) => handleDropOnPallet(e, pallet.id)}
                  className={`border rounded-lg bg-surface text-main transition-all shadow-xs ${
                    isOver
                      ? 'border-primary-token ring-2 ring-primary-token bg-tint-primary'
                      : 'border-token hover:border-primary-token'
                  }`}
                >
                  {/* Pallet Header: 16px padding */}
                  <div className="p-4 border-b border-token bg-surface-2 rounded-t-lg flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 flex-wrap">
                      {/* Editable Pallet Name */}
                      {editingPalletNameId === pallet.id ? (
                        <input
                          type="text"
                          value={palletNameInput}
                          autoFocus
                          onChange={(e) => setPalletNameInput(e.target.value)}
                          onBlur={() => {
                            if (palletNameInput.trim()) {
                              updatePallet(pallet.id, { name: palletNameInput.trim() });
                            }
                            setEditingPalletNameId(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              if (palletNameInput.trim()) {
                                updatePallet(pallet.id, { name: palletNameInput.trim() });
                              }
                              setEditingPalletNameId(null);
                            } else if (e.key === 'Escape') {
                              setEditingPalletNameId(null);
                            }
                          }}
                          className="input-base font-mono key-value h-[34px] min-h-[34px] w-40"
                        />
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setPalletNameInput(pallet.name);
                            setEditingPalletNameId(pallet.id);
                          }}
                          className="font-mono key-value text-main hover:text-primary-token transition-colors cursor-pointer px-1.5 py-0.5 rounded hover:bg-surface"
                          title="Click to rename pallet"
                        >
                          {pallet.name}
                        </button>
                      )}

                      {/* Box count badge */}
                      <span className="font-mono chip-badge font-bold px-2.5 py-0.5 bg-surface text-main rounded border border-token">
                        {pallet.boxIds.length} {pallet.boxIds.length === 1 ? 'box' : 'boxes'}
                      </span>
                    </div>

                    {/* Up / Down Reorder and Delete Buttons */}
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => movePallet(pallet.id, 'up')}
                        disabled={pIdx === 0}
                        className="btn-base min-h-[30px] p-1.5 text-muted hover:text-main disabled:opacity-25 disabled:cursor-not-allowed hover:bg-surface transition-colors"
                        title="Move pallet up in sequence"
                      >
                        <ChevronUp size={16} />
                      </button>
                      <button
                        type="button"
                        onClick={() => movePallet(pallet.id, 'down')}
                        disabled={pIdx === pallets.length - 1}
                        className="btn-base min-h-[30px] p-1.5 text-muted hover:text-main disabled:opacity-25 disabled:cursor-not-allowed hover:bg-surface transition-colors"
                        title="Move pallet down in sequence"
                      >
                        <ChevronDown size={16} />
                      </button>

                      <div className="h-5 w-px bg-border mx-1" />

                      <button
                        type="button"
                        onClick={() => {
                          if (
                            pallet.boxIds.length === 0 ||
                            window.confirm(`Delete ${pallet.name}? All its boxes will return to the left list.`)
                          ) {
                            deletePallet(pallet.id);
                          }
                        }}
                        className="btn-base min-h-[30px] p-1.5 text-danger hover:bg-tint-danger rounded transition-colors cursor-pointer"
                        title="Delete pallet (boxes return to unassigned list)"
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  </div>

                  {/* Pallet Properties Form: L x B x H, Weight with sum hint, Remarks */}
                  <div className="p-4 bg-surface border-b border-token text-[15px]">
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-start">
                      {/* Dimensions L x B x H */}
                      <div className="sm:col-span-5">
                        <label className="block col-header text-muted mb-1">
                          Dimensions (L x B x H cm)
                        </label>
                        <div className="flex items-center gap-1.5 font-mono">
                          <input
                            type="text"
                            placeholder="L"
                            value={pallet.l ?? ''}
                            onChange={(e) => updatePallet(pallet.id, { l: e.target.value })}
                            className="input-base text-center w-full"
                          />
                          <span className="text-muted">x</span>
                          <input
                            type="text"
                            placeholder="B"
                            value={pallet.b ?? ''}
                            onChange={(e) => updatePallet(pallet.id, { b: e.target.value })}
                            className="input-base text-center w-full"
                          />
                          <span className="text-muted">x</span>
                          <input
                            type="text"
                            placeholder="H"
                            value={pallet.h ?? ''}
                            onChange={(e) => updatePallet(pallet.id, { h: e.target.value })}
                            className="input-base text-center w-full"
                          />
                        </div>
                      </div>

                      {/* Weight with sum hint */}
                      <div className="sm:col-span-3">
                        <label className="block col-header text-muted mb-1">
                          Weight (kg)
                        </label>
                        <input
                          type="text"
                          placeholder="e.g. 50"
                          value={pallet.weight ?? ''}
                          onChange={(e) => updatePallet(pallet.id, { weight: e.target.value })}
                          className="input-base font-mono text-center w-full"
                        />
                        <div className="text-[12px] text-muted mt-1 whitespace-nowrap">
                          sum of boxes: {boxSum} kg
                        </div>
                      </div>

                      {/* Remarks */}
                      <div className="sm:col-span-4">
                        <label className="block col-header text-muted mb-1">
                          Remarks
                        </label>
                        <input
                          type="text"
                          placeholder="Pallet notes / remarks..."
                          value={pallet.remarks ?? ''}
                          onChange={(e) => updatePallet(pallet.id, { remarks: e.target.value })}
                          className="input-base w-full"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Inside Pallet: Boxes List */}
                  <div className="p-4 space-y-2">
                    {pallet.boxIds.length === 0 ? (
                      <div className="p-6 border-2 border-dashed border-token rounded-lg text-center text-[13px] text-muted">
                        Drag and drop boxes here to pack onto this pallet.
                      </div>
                    ) : (
                      pallet.boxIds.map((boxId, bIdx) => {
                        const box = boxes.find((b) => b.id === boxId);
                        if (!box) return null;

                        const info = numbering.boxMap.get(box.id);
                        const finalNo = info?.finalNo ?? box.origNo;
                        const origNo = box.origNo ?? info?.origNo;
                        const dwgNos = getBoxDrawingNos(box, cells, drawings);
                        const totalPieces = box.lines.reduce((s, l) => s + l.qty, 0);

                        return (
                          <div
                            key={box.id}
                            draggable={true}
                            onDragStart={(e) => handlePalletBoxDragStart(e, pallet.id, box.id)}
                            onDragEnd={handleDragEndBox}
                            onDragOver={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                            }}
                            onDrop={(e) => handlePalletBoxDrop(e, pallet.id, box.id)}
                            className="flex items-center justify-between gap-2.5 p-3 bg-surface-2 border border-token rounded-md hover:border-primary-token transition-all text-[15px]"
                          >
                            {/* Drag handle & identifiers */}
                            <div className="flex items-center gap-2.5 min-w-0 flex-1">
                              <GripVertical
                                size={16}
                                className="text-muted shrink-0 cursor-grab active:cursor-grabbing"
                              />

                              <div className="flex items-baseline gap-2 flex-wrap min-w-0">
                                <span className="font-mono text-[15px] font-bold text-main">
                                  Box {finalNo}
                                </span>
                                <span className="font-mono text-[13px] text-muted">
                                  · was Box {origNo}
                                </span>

                                <span className="font-mono chip-badge font-semibold px-2 py-0.5 rounded bg-surface text-main border border-token">
                                  {totalPieces} pcs
                                </span>

                                {dwgNos.length > 0 && (
                                  <div className="flex items-center gap-1">
                                    {dwgNos.map((dwg) => (
                                      <span
                                        key={dwg}
                                        className="font-mono chip-badge font-bold px-2 py-0.5 bg-surface text-main rounded border border-token"
                                      >
                                        {dwg}
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </div>
                            </div>

                            {/* Reorder within pallet buttons and remove button */}
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => moveBoxInPallet(pallet.id, box.id, 'up')}
                                disabled={bIdx === 0}
                                className="btn-base min-h-[28px] p-1 text-muted hover:text-main disabled:opacity-20 cursor-pointer"
                                title="Move box up in pallet"
                              >
                                <ChevronUp size={15} />
                              </button>
                              <button
                                type="button"
                                onClick={() => moveBoxInPallet(pallet.id, box.id, 'down')}
                                disabled={bIdx === pallet.boxIds.length - 1}
                                className="btn-base min-h-[28px] p-1 text-muted hover:text-main disabled:opacity-20 cursor-pointer"
                                title="Move box down in pallet"
                              >
                                <ChevronDown size={15} />
                              </button>

                              <button
                                type="button"
                                onClick={() => removeBoxFromPallet(pallet.id, box.id)}
                                className="btn-base min-h-[28px] p-1 text-danger hover:bg-tint-danger rounded transition-colors ml-1 cursor-pointer"
                                title="Remove box from pallet"
                              >
                                <X size={16} />
                              </button>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
