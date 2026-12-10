import React, { useState } from 'react';
import { useStore } from '../store/store';
import { calculateBoxFreight } from '../model/freight';
import {
  Undo2,
  Redo2,
  FileSpreadsheet,
  Sun,
  Moon,
  Trash2,
  Settings,
  ChevronDown,
  Plus,
  Minus,
  FolderOpen,
  Upload,
  FileText,
  Layers,
  Package,
} from 'lucide-react';
import { TEXT_SIZE_ORDER, TEXT_SIZE_PX } from '../config/uiScale';

interface TopBarProps {
  onOpenSettings: () => void;
  onOpenExport: () => void;
  onOpenImport: () => void;
  onOpenReport?: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  onOpenSettings,
  onOpenExport,
  onOpenImport,
  onOpenReport,
}) => {
  const {
    currentListName,
    setListName,
    newList,
    recentLists,
    cells,
    boxes,
    pallets,
    view,
    setView,
    activeMainTab,
    setActiveMainTab,
    canUndo,
    canRedo,
    undo,
    redo,
    theme,
    toggleTheme,
    clientName,
    setClientName,
    leadCode,
    setLeadCode,
    jobCardNo,
    setJobCardNo,
    clearAll,
    config,
    readingReport,
    textSize,
    setTextSize,
  } = useStore();

  const [isEditingName, setIsEditingName] = useState(false);
  const [nameInput, setNameInput] = useState(currentListName);
  const [showRecentDropdown, setShowRecentDropdown] = useState(false);

  // Compute stat counters
  const totalPieces = cells.reduce((sum, c) => sum + c.totalQty, 0);
  const remainingPieces = cells.reduce((sum, c) => sum + c.remainingQty, 0);
  const packedPieces = totalPieces - remainingPieces;

  const totalWeight = Math.round(
    boxes.reduce((sum, b) => {
      if (b.weight && b.weight > 0) return sum + b.weight;
      const freight = calculateBoxFreight(b.dims, null, config.volumetricDivisor, config.ratePerKg);
      return sum + (freight.volumetricWeight || 0);
    }, 0),
  );

  const handleNameSubmit = () => {
    if (nameInput.trim()) {
      setListName(nameInput.trim());
    } else {
      setNameInput(currentListName);
    }
    setIsEditingName(false);
  };

  const changeTextSize = (direction: -1 | 1) => {
    const index = TEXT_SIZE_ORDER.indexOf(textSize ?? 'medium');
    const next = TEXT_SIZE_ORDER[Math.min(TEXT_SIZE_ORDER.length - 1, Math.max(0, index + direction))];
    if (next && next !== textSize) setTextSize(next);
  };

  const handleClearAllConfirm = () => {
    if (
      window.confirm(
        'Are you sure you want to clear all drawings and boxes? This will reset the workspace.',
      )
    ) {
      clearAll();
    }
  };

  return (
    <header className="sticky top-0 z-30 select-none bg-surface text-main border-b border-token shadow-xs transition-colors duration-150">
      {/* Top Navbar Row */}
      <div className="max-w-[1780px] mx-auto px-4 py-2 flex flex-wrap items-center justify-between gap-3">
        {/* Left Section: Brand, List Selector, Client / Job & Lead Code */}
        <div className="flex flex-wrap items-center gap-3">
          {/* Brand & List Title */}
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-2.5 cursor-pointer select-none">
              <img
                src="./app-logo.png"
                alt="Pack"
                className="h-7 w-7 rounded-md object-contain shrink-0 shadow-xs ring-1 ring-border"
              />
              <img
                src="./logo.svg"
                alt="LIGHT FORMS"
                className="h-6 sm:h-7 w-auto object-contain shrink-0"
                style={{ filter: theme === 'dark' ? 'invert(1) brightness(2)' : 'none' }}
              />
              <span className="chip-badge font-bold tracking-wider uppercase text-primary-token bg-tint-primary border border-primary-token px-2 py-0.5 rounded">
                Packing List
              </span>
            </div>

            {/* List name dropdown or click to rename */}
            <div className="relative flex items-center">
              {isEditingName ? (
                <input
                  type="text"
                  value={nameInput}
                  autoFocus
                  onChange={(e) => setNameInput(e.target.value)}
                  onBlur={handleNameSubmit}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleNameSubmit();
                    if (e.key === 'Escape') {
                      setNameInput(currentListName);
                      setIsEditingName(false);
                    }
                  }}
                  className="input-base font-mono font-semibold h-[32px] min-h-[32px] px-2 py-0.5"
                />
              ) : (
                <button
                  type="button"
                  onClick={() => setIsEditingName(true)}
                  className="btn-base text-[13px] text-muted hover:text-main px-2 py-1 hover:bg-surface-2 transition-colors flex items-center gap-1 min-h-[32px]"
                  title="Click to rename list"
                >
                  <span className="truncate max-w-[130px] font-semibold">{currentListName}</span>
                  <ChevronDown size={12} className="text-muted" />
                </button>
              )}

              <button
                type="button"
                onClick={() => setShowRecentDropdown(!showRecentDropdown)}
                className="btn-base p-1 text-muted hover:text-main hover:bg-surface-2 rounded transition-colors min-h-[32px]"
                title="Recent Packing Lists"
              >
                <FolderOpen size={16} />
              </button>

              <button
                type="button"
                onClick={() => {
                  if (window.confirm('Start a new packing list? Unsaved work will be cleared.')) {
                    newList();
                  }
                }}
                className="btn-base p-1 text-muted hover:text-main hover:bg-surface-2 rounded transition-colors min-h-[32px] ml-0.5"
                title="New Packing List"
              >
                <Plus size={16} />
              </button>

              {showRecentDropdown && (
                <div className="absolute left-0 top-full mt-1.5 w-60 bg-surface border border-token rounded-md shadow-2xl z-50 py-1 text-[13px]">
                  <div className="px-3 py-1.5 col-header text-muted border-b border-token">
                    Recent Lists
                  </div>
                  {recentLists.length === 0 ? (
                    <div className="px-3 py-2 text-muted">No saved lists</div>
                  ) : (
                    recentLists.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setShowRecentDropdown(false)}
                        className="w-full text-left px-3 py-1.5 hover:bg-surface-2 text-main truncate cursor-pointer"
                      >
                        {item.name}
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>

            {/* View Tab Toggle: Pallets vs Packing */}
            <div className="flex items-center p-0.5 bg-surface-2 border border-token rounded-lg ml-1">
              <button
                type="button"
                onClick={() => {
                  setView('main');
                  setActiveMainTab('pallets');
                }}
                className={`btn-base min-h-[32px] px-3 py-1 text-[13px] font-bold rounded-md transition-all cursor-pointer ${
                  view === 'main' && activeMainTab === 'pallets'
                    ? 'bg-primary-token text-on-primary shadow-xs'
                    : 'text-muted hover:text-main hover:bg-surface'
                }`}
              >
                <Layers size={15} />
                <span>Pallets {pallets.length > 0 ? `(${pallets.length})` : ''}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setView('main');
                  setActiveMainTab('packing');
                }}
                className={`btn-base min-h-[32px] px-3 py-1 text-[13px] font-bold rounded-md transition-all cursor-pointer ${
                  view === 'main' && activeMainTab === 'packing'
                    ? 'bg-primary-token text-on-primary shadow-xs'
                    : 'text-muted hover:text-main hover:bg-surface'
                }`}
              >
                <Package size={15} />
                <span>Packing</span>
              </button>
            </div>
          </div>

          <div className="h-5 w-px bg-border hidden sm:block" />

          {/* Client / Job Inline Input */}
          <div className="flex items-center gap-1.5">
            <span className="col-header text-muted whitespace-nowrap">
              CLIENT / JOB
            </span>
            <input
              type="text"
              value={clientName}
              onChange={(e) => setClientName(e.target.value)}
              placeholder="e.g. UOB BANK HEAD QUARTER"
              className="input-base font-mono w-44 sm:w-56"
            />
          </div>

          {/* Lead Code Inline Input */}
          <div className="flex items-center gap-1.5">
            <span className="col-header text-muted whitespace-nowrap">
              LEAD CODE
            </span>
            <input
              type="text"
              value={leadCode}
              onChange={(e) => setLeadCode(e.target.value)}
              placeholder="Lead"
              className="input-base font-mono w-20 text-center"
            />
          </div>

          <div className="h-5 w-px bg-border hidden sm:block" />

          {/* Common Manual Job Card No. Input */}
          <div className="flex items-center gap-1.5">
            <span className="col-header text-primary-token whitespace-nowrap">
              JOB CARD NO.
            </span>
            <input
              type="text"
              value={jobCardNo}
              onChange={(e) => setJobCardNo(e.target.value)}
              placeholder="e.g. JC-2066"
              className="input-base font-mono w-28 text-center text-primary-token font-bold"
              title="Common Job Card Number for all drawings in this packing list"
            />
          </div>

          {/* Counters: Pieces, Packed, Boxes, Weight */}
          <div className="hidden lg:flex items-center gap-2 pl-1 font-mono text-[13px]">
            <div className="flex flex-col items-center px-2 py-0.5 bg-surface-2 border border-token rounded min-w-[52px]">
              <span className="font-bold text-main leading-tight">{totalPieces}</span>
              <span className="text-[12px] text-muted leading-tight uppercase font-semibold">pcs</span>
            </div>
            <div className="flex flex-col items-center px-2 py-0.5 bg-surface-2 border border-token rounded min-w-[52px]">
              <span className="font-bold text-success-token leading-tight">{packedPieces}</span>
              <span className="text-[12px] text-muted leading-tight uppercase font-semibold">packed</span>
            </div>
            <div className="flex flex-col items-center px-2 py-0.5 bg-surface-2 border border-token rounded min-w-[52px]">
              <span className="font-bold text-main leading-tight">{boxes.length}</span>
              <span className="text-[12px] text-muted leading-tight uppercase font-semibold">boxes</span>
            </div>
            {pallets.length > 0 && (
              <div className="flex flex-col items-center px-2 py-0.5 bg-surface-2 border border-token rounded min-w-[52px]">
                <span className="font-bold text-primary-token leading-tight">{pallets.length}</span>
                <span className="text-[12px] text-muted leading-tight uppercase font-semibold">pallets</span>
              </div>
            )}
            <div className="flex flex-col items-center px-2 py-0.5 bg-surface-2 border border-token rounded min-w-[52px]">
              <span className="font-bold text-main leading-tight">{totalWeight}</span>
              <span className="text-[12px] text-muted leading-tight uppercase font-semibold">kg</span>
            </div>
          </div>
        </div>

        {/* Right Section: Action Buttons Toolbar */}
        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          {/* Undo / Redo Buttons */}
          <div className="flex items-center border border-token rounded-md bg-surface overflow-hidden shadow-xs">
            <button
              type="button"
              onClick={undo}
              disabled={!canUndo}
              title="Undo (Ctrl+Z)"
              className="p-2 text-muted disabled:opacity-30 hover:not-disabled:bg-surface-2 hover:not-disabled:text-main transition-colors border-r border-token cursor-pointer"
            >
              <Undo2 size={15} />
            </button>
            <button
              type="button"
              onClick={redo}
              disabled={!canRedo}
              title="Redo (Ctrl+Y / Ctrl+Shift+Z)"
              className="p-2 text-muted disabled:opacity-30 hover:not-disabled:bg-surface-2 hover:not-disabled:text-main transition-colors cursor-pointer"
            >
              <Redo2 size={15} />
            </button>
          </div>

          {/* Reading Report Button */}
          {readingReport && readingReport.length > 0 && (
            <button
              type="button"
              onClick={onOpenReport}
              className="btn-base bg-surface hover:bg-surface-2 border border-token text-main shadow-xs"
              title="View reading report from latest PDF scan"
            >
              <FileText size={14} />
              <span>Reading report</span>
            </button>
          )}

          {/* Import Excel / Re-read Button */}
          <button
            type="button"
            onClick={onOpenImport}
            className="btn-base bg-surface hover:bg-surface-2 border border-token text-main shadow-xs"
            title="Import or Re-read an Excel (.xlsx) file into packing list"
          >
            <Upload size={15} className="text-primary-token" />
            <span>Import Excel</span>
          </button>

          {/* Export Excel Button */}
          <button
            type="button"
            onClick={onOpenExport}
            className="btn-base bg-primary-token border border-primary-token text-on-primary font-bold shadow-sm hover:brightness-105 active:scale-95"
            title="Export packing list directly as formatted Excel (.xlsx)"
          >
            <FileSpreadsheet size={15} />
            <span>Export Excel</span>
          </button>

          {/* Light / Dark Mode Toggle */}
          <button
            type="button"
            onClick={toggleTheme}
            className="btn-base bg-surface hover:bg-surface-2 text-main border border-token shadow-xs"
            title={`Switch to ${theme === 'dark' ? 'Light' : 'Dark'} mode`}
          >
            {theme === 'dark' ? (
              <>
                <Sun size={15} className="text-amber-400" />
                <span>Light</span>
              </>
            ) : (
              <>
                <Moon size={15} className="text-slate-700" />
                <span>Dark</span>
              </>
            )}
          </button>

          {/* Clear All Button */}
          <button
            type="button"
            onClick={handleClearAllConfirm}
            className="btn-base bg-tint-danger hover:bg-danger text-danger hover:text-white border border-danger shadow-xs"
            title="Clear all drawings and boxes from workspace"
          >
            <Trash2 size={14} />
            <span>Clear all</span>
          </button>

          {/* UI text size quick control */}
          <div
            className="flex items-center border border-token rounded-md bg-surface overflow-hidden shadow-xs"
            title={`UI text size: ${textSize ?? 'medium'} (${TEXT_SIZE_PX[textSize ?? 'medium']}px)`}
          >
            <button
              type="button"
              onClick={() => changeTextSize(-1)}
              disabled={(textSize ?? 'medium') === TEXT_SIZE_ORDER[0]}
              className="p-1.5 text-muted disabled:opacity-30 hover:not-disabled:bg-surface-2 hover:not-disabled:text-main transition-colors border-r border-token cursor-pointer"
              title="Smaller UI text"
            >
              <Minus size={14} />
            </button>
            <span className="px-1.5 text-[12px] font-mono font-bold text-muted select-none">
              {TEXT_SIZE_PX[textSize ?? 'medium']}px
            </span>
            <button
              type="button"
              onClick={() => changeTextSize(1)}
              disabled={(textSize ?? 'medium') === TEXT_SIZE_ORDER[TEXT_SIZE_ORDER.length - 1]}
              className="p-1.5 text-muted disabled:opacity-30 hover:not-disabled:bg-surface-2 hover:not-disabled:text-main transition-colors border-l border-token cursor-pointer"
              title="Larger UI text"
            >
              <Plus size={14} />
            </button>
          </div>

          {/* Settings */}
          <button
            type="button"
            onClick={onOpenSettings}
            className="btn-base p-2 bg-surface hover:bg-surface-2 text-muted hover:text-main border border-token shadow-xs"
            title="Application Settings"
          >
            <Settings size={16} />
          </button>
        </div>
      </div>

      {/* Subtle border bottom line */}
      <div className="h-[2px] w-full bg-primary-token opacity-80" />
    </header>
  );
};
