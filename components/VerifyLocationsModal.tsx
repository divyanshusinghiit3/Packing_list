import React, { useState } from 'react';
import type { Drawing, LocationEntry } from '../model/types';
import { X, CheckCircle2, AlertTriangle, Check, Eye } from 'lucide-react';

interface VerifyLocationsModalProps {
  isOpen: boolean;
  onClose: () => void;
  drawing: Drawing;
  onSaveLocations: (locations: LocationEntry[]) => void;
}

export const VerifyLocationsModal: React.FC<VerifyLocationsModalProps> = ({
  isOpen,
  onClose,
  drawing,
  onSaveLocations,
}) => {
  const [locations, setLocations] = useState<LocationEntry[]>(() =>
    structuredClone(drawing.locations || [])
  );
  const [selectedRowIdx, setSelectedRowIdx] = useState<number>(0);

  if (!isOpen) return null;

  const verifiedCount = locations.filter((l) => l.status === 'verified').length;
  const checkCount = locations.filter((l) => l.status === 'check').length;
  const confirmedCount = locations.filter((l) => l.status === 'user_confirmed').length;

  const handleUpdateRow = (idx: number, updates: Partial<LocationEntry>) => {
    setLocations((prev) => {
      const next = [...prev];
      const cur = next[idx];
      if (!cur) return prev;
      next[idx] = {
        ...cur,
        ...updates,
        status: 'user_confirmed', // Mark as user confirmed on edit
      };
      return next;
    });
  };

  const handleConfirmRow = (idx: number) => {
    setLocations((prev) => {
      const next = [...prev];
      const cur = next[idx];
      if (!cur) return prev;
      next[idx] = {
        ...cur,
        status: 'user_confirmed',
      };
      return next;
    });
  };

  const handleSave = () => {
    onSaveLocations(locations);
    onClose();
  };

  return (
    <div className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-fadeIn">
      <div className="bg-surface border border-token rounded-xl max-w-6xl w-full h-[90vh] shadow-2xl flex flex-col overflow-hidden text-main">
        {/* Modal Header */}
        <div className="px-6 py-3.5 border-b border-token bg-surface-2 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-tint-primary border border-emerald-500/40 text-primary-token rounded-lg">
              <Eye size={20} />
            </div>
            <div>
              <h2 className="text-base font-bold text-main flex items-center gap-2">
                <span>Table Verification & Review — Drawing #{drawing.drawingNo}</span>
                {drawing.productCode && (
                  <span className="text-muted font-mono text-xs font-normal">
                    ({drawing.productCode})
                  </span>
                )}
              </h2>
              <div className="flex items-center gap-3 text-xs mt-0.5">
                <span className="text-emerald-600 dark:text-emerald-400 font-semibold flex items-center gap-1">
                  <CheckCircle2 size={14} /> {verifiedCount} verified
                </span>
                {checkCount > 0 && (
                  <span className="text-rose-600 dark:text-rose-400 font-semibold flex items-center gap-1">
                    <AlertTriangle size={14} /> {checkCount} needs check
                  </span>
                )}
                {confirmedCount > 0 && (
                  <span className="text-primary-token font-semibold flex items-center gap-1">
                    <Check size={14} /> {confirmedCount} user confirmed
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={handleSave}
              className="btn-base px-4 py-2 bg-primary-token text-on-primary text-xs font-bold rounded-lg shadow-sm hover:opacity-90 transition-opacity cursor-pointer"
            >
              Save & Confirm
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 text-muted hover:text-main hover:bg-surface-2 rounded-lg transition-colors cursor-pointer"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        {/* Side-by-Side Main Area */}
        <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 min-h-0 overflow-hidden">
          {/* LEFT: Drawing Crop / Table Region View */}
          <div className="lg:col-span-6 border-r border-token flex flex-col bg-surface min-h-0">
            <div className="px-4 py-2.5 border-b border-token bg-surface-2 flex items-center justify-between text-xs text-muted">
              <span className="col-header text-muted uppercase tracking-wider">
                Table Area Crop
              </span>
              <span className="text-xs font-mono text-muted">
                Click a row or bounding box to inspect
              </span>
            </div>

            <div className="flex-1 p-4 overflow-auto flex items-center justify-center relative bg-page/50">
              {drawing.previewUrl ? (
                <div className="relative border border-token rounded-lg shadow-md max-h-full">
                  <img
                    src={drawing.previewUrl}
                    alt="Drawing crop preview"
                    className="max-h-[70vh] object-contain rounded-lg"
                  />
                  {/* Bounding box highlight overlay */}
                  <svg className="absolute inset-0 w-full h-full pointer-events-none">
                    {locations.map((loc, idx) => {
                      if (!loc.bbox) return null;
                      const isSel = idx === selectedRowIdx;
                      return (
                        <rect
                          key={loc.id || idx}
                          x={`${(loc.bbox.x / 3370) * 100}%`}
                          y={`${(loc.bbox.y / 2384) * 100}%`}
                          width={`${(loc.bbox.width / 3370) * 100}%`}
                          height={`${(loc.bbox.height / 2384) * 100}%`}
                          fill={isSel ? 'rgba(11, 122, 92, 0.35)' : 'rgba(16, 185, 129, 0.15)'}
                          stroke={isSel ? '#0B7A5C' : '#10b981'}
                          strokeWidth={isSel ? 2.5 : 1}
                        />
                      );
                    })}
                  </svg>
                </div>
              ) : (
                /* Schematic crop showing the table grid */
                <div className="w-full max-w-lg aspect-[4/3] bg-surface border border-token rounded-xl p-4 flex flex-col relative shadow-sm">
                  <div className="text-xs font-mono text-muted border-b border-token pb-2 mb-2.5 flex justify-between items-center">
                    <span className="font-bold text-main">FLOOR WISE QTY. TABLE CROP</span>
                    <span className="text-xs text-muted">Region: Top-Right</span>
                  </div>

                  <div className="flex-1 border border-token rounded-lg bg-surface-2 p-2.5 overflow-hidden flex flex-col justify-around">
                    {locations.map((loc, idx) => {
                      const isSel = idx === selectedRowIdx;
                      const isCheck = loc.status === 'check';
                      return (
                        <div
                          key={loc.id || idx}
                          onClick={() => setSelectedRowIdx(idx)}
                          className={`p-2 rounded-md border transition-all cursor-pointer flex items-center justify-between text-xs font-mono ${
                            isSel
                              ? 'border-primary bg-tint-primary ring-1 ring-primary/50 text-main'
                              : isCheck
                                ? 'border-rose-400 bg-tint-danger text-rose-700 dark:text-rose-300 hover:border-rose-500'
                                : 'border-token bg-surface text-main hover:border-primary'
                          }`}
                        >
                          <div className="flex items-center gap-2 truncate">
                            <span className="w-5 text-center font-bold text-muted">{idx + 1}</span>
                            <span className="text-muted w-14 truncate">{loc.floor || '–'}</span>
                            <span className="text-muted w-12 truncate">{loc.zone || '–'}</span>
                            <span className="font-semibold text-main truncate">{loc.area || '–'}</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-emerald-600 dark:text-emerald-400">Qty: {loc.qty ?? '–'}</span>
                            {isCheck ? (
                              <span className="w-2.5 h-2.5 rounded-full bg-rose-500" />
                            ) : (
                              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* RIGHT: Parsed Rows & Engine Comparison */}
          <div className="lg:col-span-6 flex flex-col bg-surface min-h-0">
            <div className="px-4 py-2.5 border-b border-token bg-surface-2 flex items-center justify-between text-xs text-muted">
              <span className="col-header text-muted uppercase tracking-wider">
                Parsed Rows Comparison ({locations.length} total)
              </span>
              <span className="text-xs text-muted">
                Green = Agreed · Red = Disagree / Check
              </span>
            </div>

            <div className="flex-1 p-3.5 overflow-y-auto space-y-3">
              {locations.map((loc, idx) => {
                const isSel = idx === selectedRowIdx;
                const isCheck = loc.status === 'check';
                const isConfirmed = loc.status === 'user_confirmed';
                const hasB = !!loc.engineB;

                return (
                  <div
                    key={loc.id || idx}
                    onClick={() => setSelectedRowIdx(idx)}
                    className={`p-3.5 rounded-xl border transition-all cursor-pointer ${
                      isSel
                        ? 'ring-2 ring-primary/70 border-primary bg-tint-primary'
                        : isCheck
                          ? 'border-rose-400 bg-tint-danger hover:border-rose-500'
                          : 'border-token bg-surface hover:border-primary'
                    }`}
                  >
                    {/* Row Header Status Badge */}
                    <div className="flex items-center justify-between mb-2.5">
                      <div className="flex items-center gap-2">
                        <span className="w-6 h-6 rounded-full bg-surface-2 text-main text-xs font-mono font-bold flex items-center justify-center border border-token">
                          {idx + 1}
                        </span>
                        {loc.aiCheckStatus ? (
                          <span className="chip-badge flex items-center gap-1.5 font-bold text-amber-700 dark:text-amber-400 bg-tint-warning border border-amber-500/40 px-2.5 py-0.5 rounded-md">
                            <span>AI check unavailable</span>
                          </span>
                        ) : isCheck ? (
                          <span className="chip-badge flex items-center gap-1.5 font-bold text-rose-700 dark:text-rose-400 bg-tint-danger border border-rose-500/40 px-2.5 py-0.5 rounded-md">
                            <AlertTriangle size={14} />
                            <span>Needs Check</span>
                          </span>
                        ) : isConfirmed ? (
                          <span className="chip-badge flex items-center gap-1.5 font-bold text-primary-token bg-tint-primary border border-primary/40 px-2.5 py-0.5 rounded-md">
                            <Check size={14} />
                            <span>User Confirmed</span>
                          </span>
                        ) : (
                          <span className="chip-badge flex items-center gap-1.5 font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 border border-emerald-500/40 px-2.5 py-0.5 rounded-md">
                            <CheckCircle2 size={14} />
                            <span>Verified</span>
                          </span>
                        )}
                      </div>

                      {!isConfirmed && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleConfirmRow(idx);
                          }}
                          className="btn-base px-3 py-1 bg-tint-primary hover:bg-primary-token text-primary-token hover:text-on-primary border border-primary/40 rounded-md text-xs font-semibold transition-colors cursor-pointer"
                        >
                          Confirm Row
                        </button>
                      )}
                    </div>

                    {/* Engine A vs Engine B comparison (when check / disagree) */}
                    {isCheck && hasB && (
                      <div className="mb-3 p-3 bg-surface-2 rounded-lg border border-rose-400/50 text-xs font-mono grid grid-cols-2 gap-3">
                        <div>
                          <div className="text-muted text-xs font-bold mb-1 uppercase">
                            Engine A (Deterministic)
                          </div>
                          <div className="text-main">
                            Type: <span className="font-bold">{loc.type || '–'}</span>
                          </div>
                          <div className="text-main">
                            Floor: <span className="font-bold">{loc.floor || '–'}</span>
                          </div>
                          <div className="text-main">
                            Zone: <span className="font-bold">{loc.zone || '–'}</span>
                          </div>
                          <div className="text-main">
                            Area: <span className="font-bold">{loc.area || '–'}</span>
                          </div>
                          <div className="text-main">
                            Qty: <span className="text-emerald-600 dark:text-emerald-400 font-bold">{loc.qty ?? '–'}</span>
                          </div>
                        </div>

                        <div>
                          <div className="text-muted text-xs font-bold mb-1 uppercase">
                            Engine B (Cross-check)
                          </div>
                          <div className="text-main">
                            Type: <span className="font-bold">{loc.engineB?.type || '–'}</span>
                          </div>
                          <div className="text-main">
                            Floor: <span className="font-bold">{loc.engineB?.floor || '–'}</span>
                          </div>
                          <div className="text-main">
                            Zone: <span className="font-bold">{loc.engineB?.zone || '–'}</span>
                          </div>
                          <div className="text-main">
                            Area: <span className="font-bold">{loc.engineB?.area || '–'}</span>
                          </div>
                          <div className="text-main">
                            Qty: <span className="text-emerald-600 dark:text-emerald-400 font-bold">{loc.engineB?.qty ?? '–'}</span>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Editable active values */}
                    <div className="grid grid-cols-5 gap-2.5 text-xs">
                      <div>
                        <label className="col-header text-muted block mb-1">Type</label>
                        <input
                          type="text"
                          value={loc.type || ''}
                          onChange={(e) => handleUpdateRow(idx, { type: e.target.value })}
                          className="input-base w-full px-2.5 py-1 text-xs"
                        />
                      </div>
                      <div>
                        <label className="col-header text-muted block mb-1">Floor</label>
                        <input
                          type="text"
                          value={loc.floor || ''}
                          onChange={(e) => handleUpdateRow(idx, { floor: e.target.value })}
                          className="input-base w-full px-2.5 py-1 text-xs"
                        />
                      </div>
                      <div>
                        <label className="col-header text-muted block mb-1">Zone</label>
                        <input
                          type="text"
                          value={loc.zone || ''}
                          onChange={(e) => handleUpdateRow(idx, { zone: e.target.value })}
                          className="input-base w-full px-2.5 py-1 text-xs"
                        />
                      </div>
                      <div>
                        <label className="col-header text-muted block mb-1">Area</label>
                        <input
                          type="text"
                          value={loc.area || ''}
                          onChange={(e) => handleUpdateRow(idx, { area: e.target.value })}
                          className="input-base w-full px-2.5 py-1 text-xs"
                        />
                      </div>
                      <div>
                        <label className="col-header text-muted block mb-1">Qty</label>
                        <input
                          type="number"
                          min="1"
                          value={loc.qty !== null && loc.qty !== undefined ? loc.qty : ''}
                          onChange={(e) => {
                            const val = parseInt(e.target.value, 10);
                            handleUpdateRow(idx, { qty: isNaN(val) ? null : val });
                          }}
                          className="input-base w-full px-2.5 py-1 text-emerald-600 dark:text-emerald-400 font-bold font-mono text-xs text-center"
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
