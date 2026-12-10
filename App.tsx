import React, { useState, useEffect } from 'react';
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useSensor,
  useSensors,
  type DragStartEvent,
  type DragEndEvent,
} from '@dnd-kit/core';
import { useStore } from './store/store';
import { TopBar } from './components/TopBar';
import { UploadView } from './components/UploadView';
import { ReviewView } from './components/ReviewView';
import { DrawingsPanel } from './components/DrawingsPanel';
import { BoxesPanel } from './components/BoxesPanel';
import { ConflictModal } from './components/ConflictModal';
import { SettingsModal } from './components/SettingsModal';
import { ExportModal } from './components/ExportModal';
import { ExcelImportModal } from './components/ExcelImportModal';
import { Toast } from './components/Toast';
import { PalletsView } from './components/PalletsView';

import { AddDrawingModal } from './components/AddDrawingModal';
import { ReadingReportModal } from './components/ReadingReportModal';
import { AutoPackModal } from './components/AutoPackModal';
import { UploadCloud } from 'lucide-react';
import { extractDrawingsFromPdf } from './utils/pdfExtractor';
import { classifyCellPacking, derivePackProfile } from './model/packProfile';
import { findRuleForDrawing } from './model/packingRules';
import { findProductInMaster } from './model/productMaster';
import { TEXT_SIZE_PX } from './config/uiScale';

interface DraggedCellInfo {
  cellId: string;
  drawingNo: string;
  drawingId: string;
  label: string;
  length?: string;
  remainingQty: number;
  cellType?: string;
  area?: string;
}

export const App: React.FC = () => {
  const {
    view,
    undo,
    redo,
    canUndo,
    canRedo,
    packCell,
    moveLineToBox,
    packSelectedLocations,
    cells,
    boxes,
    drawings,
    packingRules,
    productMaster,
    addBox,
    importParsedDrawings,
    theme,
    showToast,
    jobCardNo,
    setJobCardNo,
    setClientName,
    setLeadCode,
    readingReport,
    setReadingReport,
    activeMainTab,
    textSize,
  } = useStore();

  const [activeDragItem, setActiveDragItem] = useState<DraggedCellInfo | null>(null);
  const [selectedCellIds, setSelectedCellIds] = useState<Set<string>>(new Set());
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isReadingReportOpen, setIsReadingReportOpen] = useState(false);
  const [isAutoPackOpen, setIsAutoPackOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<'general' | 'limits' | 'product-master' | 'packing-rules'>('general');
  const [settingsDefaultFamily, setSettingsDefaultFamily] = useState<string | undefined>(undefined);
  const [droppedGlobalFile, setDroppedGlobalFile] = useState<File | null>(null);
  const [globalFileDrag, setGlobalFileDrag] = useState(false);

  // Sync theme with document root
  useEffect(() => {
    if (theme === 'dark') {
      document.documentElement.classList.add('dark');
      document.documentElement.classList.remove('light');
    } else {
      document.documentElement.classList.remove('dark');
      document.documentElement.classList.add('light');
    }
  }, [theme]);

  // Sync text size with document root font size
  useEffect(() => {
    document.documentElement.style.fontSize = `${TEXT_SIZE_PX[textSize ?? 'medium'] ?? TEXT_SIZE_PX.medium}px`;
  }, [textSize]);

  // Auto-create initial Box 1 if user lands on main view with 0 boxes
  useEffect(() => {
    if (view === 'main' && boxes.length === 0) {
      addBox();
    }
  }, [view, boxes.length, addBox]);

  // Window-level file drag and drop listener (drops drawing anywhere)
  useEffect(() => {
    const handleWindowDragOver = (e: DragEvent) => {
      if (e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')) {
        e.preventDefault();
        setGlobalFileDrag(true);
      }
    };

    const handleWindowDragLeave = (e: DragEvent) => {
      if (
        e.clientX <= 0 ||
        e.clientY <= 0 ||
        e.clientX >= window.innerWidth ||
        e.clientY >= window.innerHeight
      ) {
        setGlobalFileDrag(false);
      }
    };

    const handleWindowDrop = async (e: DragEvent) => {
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        e.preventDefault();
        setGlobalFileDrag(false);
        const file = e.dataTransfer.files[0];
        if (file) {
          const lowerName = file.name.toLowerCase();
          if (lowerName.endsWith('.xlsx') || lowerName.endsWith('.xls')) {
            setIsImportOpen(true);
            return;
          }
          if (lowerName.endsWith('.pdf')) {
            try {
              const arrayBuffer = await file.arrayBuffer();
              const result = await extractDrawingsFromPdf(arrayBuffer);
              if (result.parsedDrawings.length > 0) {
                if (result.jobInfo?.client) {
                  setClientName(result.jobInfo.client);
                }
                if (result.jobInfo?.leadCode) {
                  setLeadCode(result.jobInfo.leadCode);
                }
                if (result.jobInfo?.jobCard && !jobCardNo) {
                  setJobCardNo(result.jobInfo.jobCard);
                }
                importParsedDrawings(result.parsedDrawings);
                setReadingReport(result.pageAudit);
                setIsReadingReportOpen(true);
                return;
              }
            } catch (err) {
              console.warn('PDF vector parse fallback', err);
            }
          }
          setDroppedGlobalFile(file);
          setIsAddModalOpen(true);
        }
      }
    };

    window.addEventListener('dragover', handleWindowDragOver);
    window.addEventListener('dragleave', handleWindowDragLeave);
    window.addEventListener('drop', handleWindowDrop);

    return () => {
      window.removeEventListener('dragover', handleWindowDragOver);
      window.removeEventListener('dragleave', handleWindowDragLeave);
      window.removeEventListener('drop', handleWindowDrop);
    };
  }, []);

  // Global Keyboard Shortcuts (Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }

      const isMac = navigator.platform.toUpperCase().indexOf('MAC') >= 0;
      const cmdOrCtrl = isMac ? e.metaKey : e.ctrlKey;

      if (cmdOrCtrl && !e.shiftKey && e.key.toLowerCase() === 'z') {
        if (canUndo) {
          e.preventDefault();
          undo();
        }
      } else if (
        (cmdOrCtrl && e.shiftKey && e.key.toLowerCase() === 'z') ||
        (cmdOrCtrl && e.key.toLowerCase() === 'y')
      ) {
        if (canRedo) {
          e.preventDefault();
          redo();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [canUndo, canRedo, undo, redo]);

  // Pointer sensor with small activation distance so clicks aren't swallowed
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 5,
      },
    }),
  );

  const handleToggleCellSelect = (cellId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const cell = cells.find((c) => c.id === cellId);
    if (!cell || cell.remainingQty === 0) return;

    setSelectedCellIds((prev) => {
      const next = new Set(prev);
      if (e.shiftKey || e.ctrlKey || e.metaKey) {
        if (next.has(cellId)) {
          next.delete(cellId);
        } else {
          next.add(cellId);
        }
      } else {
        if (next.has(cellId) && next.size === 1) {
          next.clear();
        } else {
          next.clear();
          next.add(cellId);
        }
      }
      return next;
    });
  };

  const handleDragStart = (event: DragStartEvent) => {
    window.dispatchEvent(new CustomEvent('pack-drag-start'));
    const current = event.active.data.current;
    if (current && (current.type === 'cell' || current.type === 'location-chip')) {
      setActiveDragItem({
        cellId: current.cellId,
        drawingNo: current.drawingNo,
        drawingId: current.drawingId || '',
        label: current.label,
        length: current.length,
        remainingQty: current.remainingQty,
        cellType: current.cellType,
        area: current.area,
      });
    }
  };

  const handleDragEnd = (event: DragEndEvent) => {
    window.dispatchEvent(new CustomEvent('pack-drag-end'));
    const { active, over } = event;
    setActiveDragItem(null);

    if (!over) return;

    const overData = over.data.current;
    if (!overData || overData.type !== 'box') return;

    const targetBoxId = overData.boxId;
    const activeData = active.data.current;

    if (!activeData) return;

    const targetBox = boxes.find((b) => b.id === targetBoxId);
    if (targetBox) {
      // Segregation check: long-box pieces and flat-packed curve pieces
      // (arc/ring/circle/cylinder/bend) never share a box.
      const cellToCheck = cells.find((c) => c.id === activeData.cellId);
      const routeOf = (c: import('./model/types').SectionCell) => {
        const drawing = drawings.find((d) => d.id === c.drawingId);
        const product = drawing
          ? findProductInMaster(drawing.productName || drawing.productCode, productMaster)
          : null;
        const rule = drawing ? findRuleForDrawing(drawing, packingRules) : undefined;
        const drawingCells = cells.filter((x) => x.drawingId === c.drawingId);
        const profile = derivePackProfile({ drawing, product, rule, cells: drawingCells });
        return classifyCellPacking(c, drawing, profile);
      };

      if (cellToCheck && targetBox.lines.length > 0) {
        const draggedFlat = routeOf(cellToCheck) !== 'straight';
        const boxFlat = targetBox.lines.some((l) => {
          const c = cells.find((x) => x.id === l.cellId);
          return c ? routeOf(c) !== 'straight' : false;
        });
        if (draggedFlat !== boxFlat) {
          showToast(
            draggedFlat
              ? 'curve pieces (arc/ring/circle) cannot share a box with straight pieces'
              : 'straight pieces cannot share a box with curve pieces',
            'error',
          );
          return;
        }
      }
    }

    if (activeData.type === 'cell') {
      // Check if multi-select was used
      if (selectedCellIds.size > 1 && selectedCellIds.has(activeData.cellId)) {
        for (const cellId of selectedCellIds) {
          packCell(cellId, targetBoxId, 1);
        }
        setSelectedCellIds(new Set());
      } else {
        const isAlt = (event.activatorEvent as MouseEvent)?.altKey;
        const qtyToPack = isAlt ? activeData.remainingQty : 1;
        packCell(activeData.cellId, targetBoxId, qtyToPack);
      }
    } else if (activeData.type === 'location-chip') {
      packCell(activeData.cellId, targetBoxId, 1, activeData.locationId);
    } else if (activeData.type === 'location-rows') {
      packSelectedLocations(activeData.drawingId, activeData.locationIds, targetBoxId);
    } else if (activeData.type === 'boxLine') {
      if (activeData.fromBoxId !== targetBoxId) {
        moveLineToBox(activeData.cellId, activeData.fromBoxId, targetBoxId, 1);
      }
    }
  };

  return (
    <div
      className="h-screen flex flex-col font-sans transition-colors duration-150 overflow-hidden bg-page text-main"
    >
      {/* Top Bar Header */}
      <TopBar
        onOpenSettings={() => setIsSettingsOpen(true)}
        onOpenExport={() => setIsExportOpen(true)}
        onOpenImport={() => setIsImportOpen(true)}
        onOpenReport={() => setIsReadingReportOpen(true)}
      />

      {/* Main Content Area */}
      <main className="flex-1 min-h-0 w-full max-w-[1780px] mx-auto px-4 sm:px-5 pb-2">
        {view === 'upload' && <UploadView />}
        {view === 'review' && <ReviewView />}

        {view === 'main' && (
          activeMainTab === 'pallets' ? (
            <PalletsView />
          ) : (
            <DndContext
              sensors={sensors}
              onDragStart={handleDragStart}
              onDragEnd={handleDragEnd}
              onDragCancel={() => {
                setActiveDragItem(null);
                window.dispatchEvent(new CustomEvent('pack-drag-end'));
              }}
            >
              {/* Two-Pane Layout: Each pane is full-height with own scroll */}
              <div className="h-full grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* Left Pane: Drawings (7 cols on desktop) */}
                <div className="lg:col-span-7 h-full flex flex-col min-h-0 pt-4">
                  <DrawingsPanel
                    selectedCellIds={selectedCellIds}
                    onToggleCellSelect={handleToggleCellSelect}
                  />
                </div>

                {/* Right Pane: Boxes (5 cols on desktop) */}
                <div className="lg:col-span-5 h-full flex flex-col min-h-0 pt-4">
                  <BoxesPanel onOpenAutoPack={() => setIsAutoPackOpen(true)} />
                </div>
              </div>

              {/* Drag Ghost Overlay */}
              <DragOverlay dropAnimation={{ duration: 150, easing: 'ease' }}>
                {activeDragItem ? (
                  <div className="p-3 bg-surface border-2 border-primary rounded-xl shadow-2xl flex items-center gap-2.5 font-mono text-xs pointer-events-none ring-2 ring-primary/40 scale-105 text-main">
                    <span className="font-bold px-2 py-0.5 bg-surface-2 border border-token rounded-md">
                      {activeDragItem.drawingNo}
                    </span>
                    <span className="px-2 py-0.5 bg-tint-primary border border-primary/40 rounded-md text-primary-token font-bold">
                      {activeDragItem.label}
                    </span>
                    {activeDragItem.length && (
                      <span className="text-muted text-xs font-mono">{activeDragItem.length}mm</span>
                    )}
                    {activeDragItem.cellType && (
                      <span className="font-sans text-xs text-muted px-2 py-0.5 bg-surface-2 rounded-md border border-token">
                        {activeDragItem.cellType}
                      </span>
                    )}
                    <div className="ml-auto flex items-center gap-2">
                      <span className="text-xs text-muted font-sans">1 unit</span>
                      <span className="px-2.5 py-0.5 bg-primary-token text-on-primary rounded-md font-bold">
                        x1
                      </span>
                    </div>
                  </div>
                ) : null}
              </DragOverlay>
            </DndContext>
          )
        )}
      </main>

      {/* Global File Drag Overlay */}
      {globalFileDrag && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex flex-col items-center justify-center text-main pointer-events-none animate-fadeIn">
          <div className="p-6 bg-surface text-main rounded-xl shadow-2xl flex flex-col items-center gap-3 border-2 border-dashed border-primary max-w-sm text-center">
            <div className="p-3 bg-tint-primary text-primary-token rounded-full border border-primary/40">
              <UploadCloud size={32} />
            </div>
            <h3 className="text-base font-bold text-main">Release to Import Drawing</h3>
            <p className="text-xs text-muted">
              Drop drawing file (PDF or Image) to generate isolated section rows for packing.
            </p>
          </div>
        </div>
      )}

      {/* Modals */}
      <ConflictModal />

      <AddDrawingModal
        isOpen={isAddModalOpen}
        onClose={() => {
          setIsAddModalOpen(false);
          setDroppedGlobalFile(null);
        }}
        initialFile={droppedGlobalFile}
      />

      <SettingsModal
        isOpen={isSettingsOpen}
        initialTab={settingsInitialTab}
        defaultFamilyToAdd={settingsDefaultFamily}
        onClose={() => {
          setIsSettingsOpen(false);
          setSettingsInitialTab('general');
          setSettingsDefaultFamily(undefined);
        }}
      />

      <AutoPackModal
        isOpen={isAutoPackOpen}
        onClose={() => setIsAutoPackOpen(false)}
        onOpenSettingsWithFamily={(family) => {
          setSettingsInitialTab('packing-rules');
          setSettingsDefaultFamily(family);
          setIsSettingsOpen(true);
        }}
      />

      <ExportModal
        isOpen={isExportOpen}
        onClose={() => setIsExportOpen(false)}
        onOpenImport={() => {
          setIsExportOpen(false);
            setIsImportOpen(true);
        }}
      />

      <ExcelImportModal
        isOpen={isImportOpen}
        onClose={() => setIsImportOpen(false)}
      />

      <ReadingReportModal
        isOpen={isReadingReportOpen}
        onClose={() => setIsReadingReportOpen(false)}
        report={readingReport}
      />

      {/* Global Toast */}
      <Toast />
    </div>
  );
};
