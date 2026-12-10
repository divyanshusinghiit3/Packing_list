/**
 * Main application store – Zustand with localStorage persistence.
 * All business logic is delegated to pure functions in /src/model.
 * This store only orchestrates state transitions.
 */

import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { v4 as uuid } from 'uuid';
import { TEXT_SIZE_PX, type TextSize } from '../config/uiScale';
import type {
  Drawing,
  SectionCell,
  Box,
  Pallet,
  ParsedDrawing,
  ConflictInfo,
  PageAuditEntry,
} from '../model/types';
import {
  createDrawing,
  createDrawingFromParsed,
  updateDrawingInPlace,
  normaliseDrawingNo,
  isDuplicateDrawingNo,
  findDrawingByNo,
  createBlankDrawing,
  createCustomDrawing,
} from '../model/drawings';
import { assignLightNumbers } from '../model/locations';
import {
  createCellsForDrawing,
  createCellsFromParsed,
  updateCellsInPlace,
  createDefaultCells,
  decrementCellQty,
  incrementCellQty,
  addCellToDrawing,
} from '../model/cells';
import {
  createBox,
  addToBoxLine,
  removeFromBoxLine,
  deleteBox as deleteBoxModel,
  ensureBoxDims,
} from '../model/boxes';
import { checkProspectiveBoxLimits, validateBox } from '../model/boxValidation';
import {
  createPallet,
  addBoxToPalletModel,
  addBoxesToPalletModel,
  removeBoxFromPalletModel,
  movePalletModel,
  reorderBoxesInPalletModel,
  moveBoxInPalletModel,
} from '../model/pallets';
import { getAreasForPacking } from '../model/areas';
import {
  getRemainingQtyForLocationSection,
  formatLocationTag,
} from '../model/locations';
import { FIXTURE_DRAWINGS, FIXTURE_CELLS } from '../model/__fixtures__/sample';
import type { AppConfig } from '../config/defaults';
import { DEFAULT_CONFIG } from '../config/defaults';
import {
  type PackingRule,
  SEED_PACKING_RULES,
  cleanFamilyKey,
  extractProductFamily,
  findRuleForDrawing,
} from '../model/packingRules';
import {
  type ProductMasterEntry,
  INITIAL_PRODUCT_MASTER,
  computeProductDataStatus,
  findProductInMaster,
} from '../model/productMaster';
import {
  type PackingLimits,
  DEFAULT_PACKING_LIMITS,
} from '../model/limits';
import {
  type ProfileSpec,
  PROFILE_CATALOG,
  DOWNLIGHT_BOX_DIMS,
  findProfileSpec,
  isDownlightDrawing,
  normalizeProfileToken,
  importProfileCatalogFromExcel,
} from '../config/profileCatalog';

/* ── Undo/redo snapshot types ─────────────────────────────────── */

interface Snapshot {
  drawings: Drawing[];
  cells: SectionCell[];
  boxes: Box[];
  pallets: Pallet[];
}

/* ── Store interface ──────────────────────────────────────────── */

export type AppView = 'upload' | 'review' | 'main' | 'settings';

export interface PackingListMeta {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
}

export interface AppState {
  /* ── View state ─────────────────────────────────────────────── */
  view: AppView;
  setView: (view: AppView) => void;

  /* ── Packing list identity ──────────────────────────────────── */
  currentListId: string;
  currentListName: string;
  recentLists: PackingListMeta[];
  setListName: (name: string) => void;
  newList: () => void;

  /* ── Data ───────────────────────────────────────────────────── */
  drawings: Drawing[];
  cells: SectionCell[];
  boxes: Box[];

  /* ── Upload/review ──────────────────────────────────────────── */
  parsedDrawings: ParsedDrawing[];
  conflicts: ConflictInfo[];
  readingReport: PageAuditEntry[] | null;
  setReadingReport: (report: PageAuditEntry[] | null) => void;
  importParsedDrawings: (parsed: ParsedDrawing[]) => void;
  setParsedDrawings: (parsed: ParsedDrawing[]) => void;
  updateParsedDrawing: (index: number, updates: Partial<ParsedDrawing>) => void;
  confirmImport: () => void;
  resolveConflict: (drawingNo: string, resolution: 'skip' | 'replace' | 'keep-both', newNo?: string) => void;

  /* ── Drawing management ─────────────────────────────────────── */
  addBlankDrawing: () => void;
  addCustomDrawingWithCells: (drawingData: {
    drawingNo: string;
    job?: string;
    rev?: string;
    productName?: string;
    type?: string;
    leadCode?: string;
    client?: string;
    qty: number;
    sections: Array<{ label: string; length: string }>;
    areas?: Array<{ name: string; qty: number }>;
    imageUrl?: string;
  }) => { success: boolean; error?: string };
  updateDrawing: (id: string, updates: Partial<Drawing>) => void;
  deleteDrawing: (id: string) => void;

  /* ── Section Cell management ────────────────────────────────── */
  updateSectionCell: (cellId: string, updates: Partial<SectionCell>) => void;
  addSectionCell: (drawingId: string, label?: string, length?: number | string) => void;
  removeSectionCell: (cellId: string) => { success: boolean; error?: string };

  /* ── Cell ↔ Box interactions ────────────────────────────────── */
  packCell: (cellId: string, boxId: string, qty?: number, locationId?: string | null) => void;
  unpackFromBox: (cellId: string, boxId: string, qty?: number, locationId?: string | null) => void;
  setBoxLineQty: (cellId: string, boxId: string, targetQty: number, locationId?: string | null) => void;
  moveLineToBox: (cellId: string, fromBoxId: string, toBoxId: string, qty?: number, locationId?: string | null) => void;
  packAllSectionsForLocation: (drawingId: string, locationId: string, boxId: string) => void;
  packSelectedLocations: (drawingId: string, locationIds: string[], boxId: string) => void;

  /* ── Box management ─────────────────────────────────────────── */
  addBox: () => void;
  updateBoxName: (boxId: string, name: string) => void;
  updateBoxDims: (
    boxId: string,
    dims: { l: number; w: number; h: number; unit: string } | undefined,
    manual?: boolean,
  ) => void;
  updateBoxWeight: (boxId: string, weight: number) => void;
  updateBoxNote: (boxId: string, note: string) => void;
  toggleBoxComplete: (boxId: string) => void;
  deleteBoxById: (boxId: string) => void;
  updateBoxLineAreas: (boxId: string, cellId: string, areas: string[]) => void;

  /* ── Pallet management ───────────────────────────────────────── */
  pallets: Pallet[];
  nextBoxOrigNo: number;
  activeMainTab: 'packing' | 'pallets';
  setActiveMainTab: (tab: 'packing' | 'pallets') => void;
  addPallet: (name?: string) => void;
  updatePallet: (id: string, updates: Partial<Pallet>) => void;
  deletePallet: (id: string) => void;
  movePallet: (id: string, direction: 'up' | 'down') => void;
  reorderPallets: (startIndex: number, endIndex: number) => void;
  addBoxToPallet: (palletId: string, boxId: string) => void;
  addBoxesToPallet: (palletId: string, boxIds: string[]) => void;
  removeBoxFromPallet: (palletId: string, boxId: string) => void;
  reorderBoxesInPallet: (palletId: string, boxIds: string[]) => void;
  moveBoxInPallet: (palletId: string, boxId: string, direction: 'up' | 'down') => void;
  palletsSearch: string;
  setPalletsSearch: (q: string) => void;

  /* ── Fixture & Utilities ─────────────────────────────────────── */
  loadFixtureData: () => void;
  loadExampleDrawing: () => void;

  /* ── Undo/redo ──────────────────────────────────────────────── */
  _undoStack: Snapshot[];
  _redoStack: Snapshot[];
  canUndo: boolean;
  canRedo: boolean;
  undo: () => void;
  redo: () => void;

  /* ── Filters ────────────────────────────────────────────────── */
  showUnpackedOnly: boolean;
  toggleUnpackedOnly: () => void;

  /* ── Config ─────────────────────────────────────────────────── */
  config: AppConfig;
  updateConfig: (updates: Partial<AppConfig>) => void;

  /* ── Theme & UX ─────────────────────────────────────────────── */
  theme: 'dark' | 'light';
  toggleTheme: () => void;
  textSize: TextSize;
  setTextSize: (size: TextSize) => void;
  /** Hide amber informational warnings (weight/oversize notes) across the UI. */
  ignoreWarnings: boolean;
  setIgnoreWarnings: (ignore: boolean) => void;

  /* ── Job / Client Identity ─────────────────────────────────── */
  clientName: string;
  setClientName: (name: string) => void;
  leadCode: string;
  setLeadCode: (code: string) => void;
  jobCardNo: string;
  setJobCardNo: (job: string) => void;

  /* ── Active Box Target ──────────────────────────────────────── */
  activeBoxId: string | null;
  setActiveBoxId: (boxId: string | null) => void;

  /* ── Batch / Quantity Operations ────────────────────────────── */
  clearAll: () => void;
  updateSectionQty: (cellId: string, totalQty: number) => void;
  updateDrawingQty: (drawingId: string, qty: number) => void;

  /* ── Job card & Section parts ─────────────────────────────────── */
  updateDrawingJob: (drawingId: string, job: string) => void;
  updateSectionCellParts: (cellId: string, partsNote: string) => void;

  /* ── Box line remark ────────────────────────────────────────── */
  updateBoxLineRemark: (boxId: string, cellId: string, remark: string) => void;

  /* ── Backup JSON ────────────────────────────────────────────── */
  exportBackupJson: () => void;
  importBackupJson: (json: string) => { success: boolean; error?: string };

  /* ── Toast ──────────────────────────────────────────────────── */
  toast: { message: string; type: 'success' | 'error' | 'warning' | 'info' } | null;
  showToast: (message: string, type?: 'success' | 'error' | 'warning' | 'info') => void;
  clearToast: () => void;

  /* ── Search ─────────────────────────────────────────────────── */
  sectionsSearch: string;
  boxesSearch: string;
  setSectionsSearch: (q: string) => void;
  setBoxesSearch: (q: string) => void;

  /* ── Packing Rules ──────────────────────────────────────────── */
  packingRules: PackingRule[];
  updatePackingRule: (index: number, updates: Partial<PackingRule>) => void;
  addPackingRule: (rule?: Partial<PackingRule>) => void;
  deletePackingRule: (index: number) => void;
  setPackingRules: (rules: PackingRule[]) => void;
  resetPackingRules: () => void;

  /* ── Product Master ─────────────────────────────────────────── */
  productMaster: ProductMasterEntry[];
  updateProductMasterEntry: (id: string, updates: Partial<ProductMasterEntry>) => void;
  setProductMaster: (master: ProductMasterEntry[]) => void;
  resetProductMaster: () => void;
  setProductPackFactor: (productId: string, packFactor: number) => void;

  /* ── Profile Catalog (Excel specifications) ─────────────────── */
  profileCatalog: ProfileSpec[];
  setProfileCatalog: (catalog: ProfileSpec[]) => void;
  updateProfileSpec: (profile: string, updates: Partial<ProfileSpec>) => void;
  setDrawingPcsPerBox: (drawingId: string, pcsPerBox: number | null) => void;
  resetProfileCatalog: () => void;
  importProfileCatalogExcel: (data: ArrayBuffer | Uint8Array) => Promise<{ success: boolean; count: number; error?: string }>;

  /* ── Packing Limits ─────────────────────────────────────────── */
  packingLimits: PackingLimits;
  updatePackingLimits: (limits: Partial<PackingLimits>) => void;
  updateSettings: (settings: Partial<PackingLimits>) => void;
  resetPackingLimits: () => void;

  /* ── Box Accessories ────────────────────────────────────────── */
  updateBoxAccessories: (boxId: string, accessories: string, warning?: boolean) => void;

  /* ── Auto-pack execution ────────────────────────────────────── */
  applyAutoPack: (boxesToCreate: Box[], repackAll?: boolean) => void;
}

/* ── Helpers ──────────────────────────────────────────────────── */

function normalizeStaleDownlightData(
  drawings: Drawing[],
  cells: SectionCell[],
  boxes: Box[],
  limits: PackingLimits,
  productMaster: ProductMasterEntry[],
  rules?: PackingRule[],
  profileCatalog?: ProfileSpec[],
): { drawings: Drawing[]; cells: SectionCell[]; boxes: Box[] } {
  const repairedDrawingIds = new Set<string>();
  const isCurveCellShape = (shape: unknown) => {
    const s = String(shape || '').toLowerCase();
    return s === 'ring' || s === 'curved' || s === 'circle' || s === 'arc';
  };
  const curveCellDrawingIds = new Set(
    cells
      .filter((c) => isCurveCellShape(c.shape))
      .map((c) => c.drawingId),
  );
  const nextDrawings = drawings.map((d) => {
    if ((d.isRing || curveCellDrawingIds.has(d.id)) && isDownlightDrawing(d)) {
      repairedDrawingIds.add(d.id);
      return d.isRing ? { ...d, isRing: false } : d;
    }
    return d;
  });

  if (repairedDrawingIds.size === 0) {
    return { drawings: nextDrawings, cells, boxes };
  }

  const nextCells = cells.map((c) => {
    if (repairedDrawingIds.has(c.drawingId) && isCurveCellShape(c.shape)) {
      return { ...c, shape: 'straight' as const };
    }
    return c;
  });

  const cellById = new Map(nextCells.map((c) => [c.id, c]));
  const nextBoxes = boxes.map((b) => {
    if (!b.lines || b.lines.length === 0) return b;
    const touchesRepaired = b.lines.some((l) => {
      const c = cellById.get(l.cellId);
      return c && repairedDrawingIds.has(c.drawingId);
    });
    if (!touchesRepaired) return b;

    const allInBoxRepaired = b.lines.every((l) => {
      const c = cellById.get(l.cellId);
      return c && repairedDrawingIds.has(c.drawingId);
    });
    const d = b.dims;
    const hasBrokenCircleDims = Boolean(
      d && ((d.w > 0 && d.w < 50) || d.h > 40 || (d.l === 77 && d.w === 77 && d.h === 33)),
    );
    if (allInBoxRepaired && hasBrokenCircleDims) {
      return ensureBoxDims(b, nextCells, limits, nextDrawings, productMaster, boxes, rules, profileCatalog);
    }
    return b;
  });

  return { drawings: nextDrawings, cells: nextCells, boxes: nextBoxes };
}

function syncPcsPerBoxAcrossConfig(
  state: {
    profileCatalog: ProfileSpec[];
    packingRules: PackingRule[];
    productMaster: ProductMasterEntry[];
  },
  opts: {
    tokens: string[];
    pcsPerBox: number | null;
    drawing?: Drawing;
    profileName?: string;
    productId?: string;
  },
): {
  profileCatalog: ProfileSpec[];
  packingRules: PackingRule[];
  productMaster: ProductMasterEntry[];
} {
  const cleanTokens = opts.tokens.map((t) => t.trim()).filter(Boolean);
  const matchedSpec =
    opts.profileName
      ? state.profileCatalog.find((s) => s.profile.toUpperCase() === opts.profileName!.toUpperCase()) ?? null
      : findProfileSpec(cleanTokens, state.profileCatalog);

  let nextCatalog = state.profileCatalog.map((spec) =>
    matchedSpec && spec.profile.toUpperCase() === matchedSpec.profile.toUpperCase()
      ? { ...spec, pcsPerBox: opts.pcsPerBox, userEdited: true }
      : spec,
  );

  if (!matchedSpec && opts.drawing && opts.pcsPerBox && opts.pcsPerBox > 0) {
    const label = opts.drawing.productName?.trim() || extractProductFamily(opts.drawing);
    if (label) {
      nextCatalog = [
        ...nextCatalog,
        {
          profile: label,
          connectorSizeMm: null,
          pcsPerBox: opts.pcsPerBox,
          userEdited: true,
        },
      ];
    }
  }

  let matchedRuleIndex = -1;
  if (opts.drawing) {
    const foundRule = findRuleForDrawing(opts.drawing, state.packingRules);
    if (foundRule) {
      matchedRuleIndex = state.packingRules.findIndex((r) => r.id === foundRule.id);
    }
  }
  if (matchedRuleIndex < 0 && cleanTokens.length > 0) {
    const tokenNorms = cleanTokens.map(normalizeProfileToken).filter((k) => k.length >= 2);
    let bestLen = -1;
    state.packingRules.forEach((r, idx) => {
      const fk = normalizeProfileToken(cleanFamilyKey(r.family));
      if (fk.length >= 2 && tokenNorms.some((t) => t === fk || t.includes(fk) || fk.includes(t))) {
        if (fk.length > bestLen) {
          bestLen = fk.length;
          matchedRuleIndex = idx;
        }
      }
    });
  }

  let nextRules = state.packingRules;
  if (opts.pcsPerBox !== null && opts.pcsPerBox > 0) {
    if (matchedRuleIndex >= 0) {
      nextRules = state.packingRules.map((r, i) =>
        i === matchedRuleIndex
          ? {
              ...r,
              pcsPerBox: opts.pcsPerBox!,
              singleSectionPcsPerBox: opts.pcsPerBox!,
              userEdited: true,
            }
          : r,
      );
    } else if (opts.drawing) {
      const fam = opts.drawing.productName?.trim() || extractProductFamily(opts.drawing) || 'CUSTOM';
      const isDl = isDownlightDrawing(opts.drawing, cleanTokens);
      nextRules = [
        ...state.packingRules,
        {
          id: `custom-${opts.drawing.drawingNo || Date.now()}`,
          family: fam,
          pcsPerBox: opts.pcsPerBox,
          singleSectionPcsPerBox: opts.pcsPerBox,
          boxWidth: isDl ? DOWNLIGHT_BOX_DIMS.w : 25,
          boxHeight: isDl ? DOWNLIGHT_BOX_DIMS.h : 25,
          margin: 10,
          keepSectionsTogether: !isDl,
          driversInBox: true,
          fixedBoxSize: isDl
            ? { l: DOWNLIGHT_BOX_DIMS.l, w: DOWNLIGHT_BOX_DIMS.w, h: DOWNLIGHT_BOX_DIMS.h }
            : null,
          packForm: isDl ? 'cylinder' : null,
          userEdited: true,
        },
      ];
    }
  }

  const matchedMaster =
    opts.productId
      ? state.productMaster.find((p) => p.id === opts.productId) ?? null
      : cleanTokens.reduce<ProductMasterEntry | null>(
          (found, t) => found || findProductInMaster(t, state.productMaster),
          null,
        );

  const nextMaster = matchedMaster
    ? state.productMaster.map((p) =>
        p.id === matchedMaster.id
          ? { ...p, pcsPerBoxRuleCap: opts.pcsPerBox, pcsPerBoxUserEdited: true }
          : p,
      )
    : state.productMaster;

  return {
    profileCatalog: nextCatalog,
    packingRules: nextRules,
    productMaster: nextMaster,
  };
}

function takeSnapshot(state: {
  drawings: Drawing[];
  cells: SectionCell[];
  boxes: Box[];
  pallets: Pallet[];
}): Snapshot {
  return {
    drawings: structuredClone(state.drawings),
    cells: structuredClone(state.cells),
    boxes: structuredClone(state.boxes),
    pallets: structuredClone(state.pallets || []),
  };
}

/** How many of a given cell have been packed across all boxes */
function packedCountForCell(cellId: string, boxes: Box[]): number {
  let count = 0;
  for (const box of boxes) {
    for (const line of box.lines) {
      if (line.cellId === cellId) count += line.qty;
    }
  }
  return count;
}

/* ── Store creation ───────────────────────────────────────────── */

export const useStore = create<AppState>()(
  persist(
    (set, get) => {
      /** Push current data state onto undo stack before a mutation. */
      const pushUndo = () => {
        const { drawings, cells, boxes, pallets, _undoStack } = get();
        const snap = takeSnapshot({ drawings, cells, boxes, pallets });
        const newStack = [..._undoStack, snap].slice(-100);
        set({ _undoStack: newStack, _redoStack: [], canUndo: true, canRedo: false });
      };

      return {
        /* ── View state ──────────────────────────────────────── */
        view: 'main' as AppView,
        setView: (view) => set({ view }),

        /* ── Packing list identity ───────────────────────────── */
        currentListId: uuid(),
        currentListName: 'Packing List 1',
        recentLists: [],
        setListName: (name) => set({ currentListName: name }),
        newList: () => {
          const state = get();
          // Save current list to recent
          const meta: PackingListMeta = {
            id: state.currentListId,
            name: state.currentListName,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          };
          const recents = [meta, ...state.recentLists.filter((r) => r.id !== state.currentListId)].slice(0, 10);
          set({
            currentListId: uuid(),
            currentListName: `Packing List ${recents.length + 1}`,
            recentLists: recents,
            drawings: [],
            cells: [],
            boxes: [],
            pallets: [],
            nextBoxOrigNo: 1,
            parsedDrawings: [],
            conflicts: [],
            view: 'main',
            _undoStack: [],
            _redoStack: [],
            canUndo: false,
            canRedo: false,
          });
        },

        /* ── Data ────────────────────────────────────────────── */
        drawings: [],
        cells: [],
        boxes: [],
        pallets: [],
        nextBoxOrigNo: 1,
        activeMainTab: 'packing' as 'packing' | 'pallets',
        setActiveMainTab: (activeMainTab) => set({ activeMainTab }),

        /* ── Upload/review ───────────────────────────────────── */
        parsedDrawings: [],
        conflicts: [],
        readingReport: null,
        setReadingReport: (report) => set({ readingReport: report }),

        importParsedDrawings: (parsedDrawings) => {
          pushUndo();
          let currentDrawings = [...get().drawings];
          let currentCells = [...get().cells];

          // Auto-detect common client, leadCode, jobCard from incoming drawings
          let detectedClient = '';
          let detectedLead = '';
          let detectedJob = '';

          for (const parsed of parsedDrawings) {
            if (!parsed.drawingNo) continue;
            if (!detectedClient && parsed.client) detectedClient = parsed.client;
            if (!detectedLead && parsed.leadCode) detectedLead = parsed.leadCode;

            const existingIndex = currentDrawings.findIndex(
              (d) => normaliseDrawingNo(d.drawingNo) === normaliseDrawingNo(parsed.drawingNo),
            );

            if (existingIndex >= 0) {
              // Update in-place without erasing anything already packed
              const existing = currentDrawings[existingIndex]!;
              const updatedDrawing = updateDrawingInPlace(existing, parsed);
              currentDrawings[existingIndex] = updatedDrawing;
              currentCells = updateCellsInPlace(currentCells, updatedDrawing, parsed.sections);
            } else {
              // New drawing
              const newDrawing = createDrawingFromParsed(parsed);
              if (get().jobCardNo) {
                newDrawing.job = get().jobCardNo;
              } else if (newDrawing.job) {
                detectedJob = newDrawing.job;
              }
              currentDrawings.push(newDrawing);
              const newCells =
                parsed.sections.length > 0
                  ? createCellsFromParsed(newDrawing, parsed.sections)
                  : createDefaultCells(newDrawing);
              currentCells.push(...newCells);
            }
          }

          const storeUpdates: Partial<ReturnType<typeof get>> = {
            drawings: currentDrawings,
            cells: currentCells,
            parsedDrawings: [],
            conflicts: [],
            view: 'main',
          };
          if (detectedClient) storeUpdates.clientName = detectedClient;
          if (detectedLead) storeUpdates.leadCode = detectedLead;
          if (detectedJob && !get().jobCardNo) storeUpdates.jobCardNo = detectedJob;

          set(storeUpdates);
        },

        setParsedDrawings: (parsed) => {
          get().importParsedDrawings(parsed);
        },

        updateParsedDrawing: (index, updates) => {
          const parsed = [...get().parsedDrawings];
          const current = parsed[index];
          if (current) {
            parsed[index] = { ...current, ...updates };
            set({ parsedDrawings: parsed });
          }
        },

        confirmImport: () => {
          pushUndo();
          const { parsedDrawings, drawings, cells, conflicts } = get();

          const skipNos = new Set(
            conflicts
              .filter(() => false) // conflicts handled via resolveConflict
              .map((c) => c.incoming.drawingNo),
          );

          const newDrawings = [...drawings];
          const newCells = [...cells];

          for (const parsed of parsedDrawings) {
            if (skipNos.has(parsed.drawingNo)) continue;
            if (!parsed.drawingNo) continue;

            // Skip if already imported (duplicate check)
            if (isDuplicateDrawingNo(parsed.drawingNo, newDrawings)) continue;

            const drawing = createDrawing(parsed);
            newDrawings.push(drawing);

            const drawingCells =
              parsed.sections.length > 0
                ? createCellsForDrawing(drawing, parsed.sections)
                : createDefaultCells(drawing);
            newCells.push(...drawingCells);
          }

          set({
            drawings: newDrawings,
            cells: newCells,
            parsedDrawings: [],
            conflicts: [],
            view: 'main',
          });
        },

        resolveConflict: (drawingNo, resolution, newNo) => {
          const state = get();
          const conflicts = state.conflicts.filter(
            (c) => c.incoming.drawingNo !== drawingNo,
          );

          if (resolution === 'skip') {
            const parsedDrawings = state.parsedDrawings.filter(
              (p) => p.drawingNo !== drawingNo,
            );
            set({ conflicts, parsedDrawings });
          } else if (resolution === 'replace') {
            // Remove existing drawing and its cells, then re-add
            pushUndo();
            const existing = findDrawingByNo(drawingNo, state.drawings);
            if (existing) {
              const newDrawings = state.drawings.filter((d) => d.id !== existing.id);
              const newCells = state.cells.filter((c) => c.drawingId !== existing.id);
              set({ drawings: newDrawings, cells: newCells, conflicts });
            }
          } else if (resolution === 'keep-both' && newNo) {
            const parsedDrawings = state.parsedDrawings.map((p) => {
              if (p.drawingNo === drawingNo) {
                return { ...p, drawingNo: newNo };
              }
              return p;
            });
            set({ conflicts, parsedDrawings });
          }
        },

        /* ── Drawing management ──────────────────────────────── */
        addBlankDrawing: () => {
          pushUndo();
          const drawing = createBlankDrawing();
          set({ drawings: [...get().drawings, drawing] });
        },

        addCustomDrawingWithCells: (drawingData) => {
          const state = get();
          const trimmedNo = drawingData.drawingNo.trim();
          if (!trimmedNo) {
            return { success: false, error: 'Drawing number is required.' };
          }
          if (isDuplicateDrawingNo(trimmedNo, state.drawings)) {
            return {
              success: false,
              error: `Drawing number "${trimmedNo}" already exists! Drawing numbers must be unique.`,
            };
          }

          pushUndo();
          const drawing = { ...createCustomDrawing({
            ...drawingData,
            drawingNo: trimmedNo,
            sectionsCount: drawingData.sections.length,
          }), job: drawingData.job || '' };

          const newCells = createCellsForDrawing(drawing, drawingData.sections);

          set({
            drawings: [...state.drawings, drawing],
            cells: [...state.cells, ...newCells],
            view: 'main',
          });
          return { success: true };
        },

        updateDrawing: (id, updates) => {
          pushUndo();
          const state = get();
          const drawings = state.drawings.map((d) =>
            d.id === id ? { ...d, ...updates } : d,
          );

          // If sectionsCount changed, regenerate cells (only if no boxed items)
          let cells = state.cells;
          if (updates.sectionsCount !== undefined || updates.qty !== undefined) {
            const drawing = drawings.find((d) => d.id === id);
            if (drawing) {
              const hasBoxed = state.boxes.some((box) =>
                box.lines.some((line) =>
                  state.cells
                    .filter((c) => c.drawingId === id)
                    .some((c) => c.id === line.cellId),
                ),
              );
              if (!hasBoxed) {
                cells = cells.filter((c) => c.drawingId !== id);
                const newCells = createDefaultCells(drawing);
                cells = [...cells, ...newCells];
              }
            }
          }

          set({ drawings, cells });
        },

        deleteDrawing: (id) => {
          pushUndo();
          const state = get();
          // Return boxed items
          const cellIds = new Set(
            state.cells.filter((c) => c.drawingId === id).map((c) => c.id),
          );
          const newBoxes = state.boxes.map((box) => ({
            ...box,
            lines: box.lines.filter((l) => !cellIds.has(l.cellId)),
          }));

          set({
            drawings: state.drawings.filter((d) => d.id !== id),
            cells: state.cells.filter((c) => c.drawingId !== id),
            boxes: newBoxes,
          });
        },

        /* ── Section Cell management ────────────────────────────────── */
        updateSectionCell: (cellId, updates) => {
          pushUndo();
          set({
            cells: get().cells.map((c) =>
              c.id === cellId ? { ...c, ...updates } : c,
            ),
          });
        },

        addSectionCell: (drawingId, label, length) => {
          const state = get();
          const drawing = state.drawings.find((d) => d.id === drawingId);
          if (!drawing) return;

          pushUndo();
          const numLen = length !== undefined ? (typeof length === 'number' ? length : parseFloat(length) || 0) : undefined;
          const newCell = addCellToDrawing(drawing, label, numLen);
          const updatedDrawing = {
            ...drawing,
            sectionsCount: drawing.sectionsCount + 1,
          };

          set({
            drawings: state.drawings.map((d) => (d.id === drawingId ? updatedDrawing : d)),
            cells: [...state.cells, newCell],
          });
        },

        removeSectionCell: (cellId) => {
          const state = get();
          const cell = state.cells.find((c) => c.id === cellId);
          if (!cell) return { success: false, error: 'Cell not found' };

          const isBoxed = state.boxes.some((b) =>
            b.lines.some((l) => l.cellId === cellId && l.qty > 0),
          );
          if (isBoxed) {
            return {
              success: false,
              error: 'Cannot remove this section because units are packed in boxes. Unpack them first.',
            };
          }

          pushUndo();
          const drawing = state.drawings.find((d) => d.id === cell.drawingId);
          const updatedDrawings = drawing
            ? state.drawings.map((d) =>
                d.id === drawing.id
                  ? { ...d, sectionsCount: Math.max(0, d.sectionsCount - 1) }
                  : d,
              )
            : state.drawings;

          set({
            drawings: updatedDrawings,
            cells: state.cells.filter((c) => c.id !== cellId),
          });
          return { success: true };
        },

        /* ── Cell ↔ Box interactions ─────────────────────────── */
        packCell: (cellId, boxId, qty = 1, locationId) => {
          const state = get();
          const cell = state.cells.find((c) => c.id === cellId);
          const box = state.boxes.find((b) => b.id === boxId);
          if (!cell || !box) return;

          const drawing = state.drawings.find((d) => d.id === cell.drawingId);
          const hasLocations = drawing && drawing.locations && drawing.locations.length > 0;

          const notifyLimitCheck = (qtyToPack: number) => {
            const check = checkProspectiveBoxLimits(
              box,
              cell,
              qtyToPack,
              state.cells,
              state.drawings,
              state.packingLimits,
              state.productMaster,
              state.packingRules,
              state.profileCatalog,
            );
            if (check.wouldExceed && check.violations.length > 0) {
              state.showToast(`⚠️ Limit Exceeded: ${check.violations[0]}`, 'warning');
            } else if (!state.ignoreWarnings && check.warnings.length > 0) {
              state.showToast(`ℹ️ ${check.warnings[0]}`, 'info');
            }
          };

          // If a specific locationId was provided
          if (hasLocations && locationId) {
            const loc = drawing.locations.find((l) => l.id === locationId);
            if (!loc) return;
            const remaining = getRemainingQtyForLocationSection(loc, cellId, state.boxes);
            const actualQty = Math.min(qty, remaining);
            if (actualQty <= 0) return;

            notifyLimitCheck(actualQty);
            pushUndo();
            const areaTag = formatLocationTag(loc);
            const updatedCell = decrementCellQty(cell, actualQty);
            let updatedBox = addToBoxLine(box, cellId, actualQty, Array(actualQty).fill(areaTag), locationId);
            updatedBox = ensureBoxDims(updatedBox, state.cells, state.packingLimits, state.drawings, state.productMaster, state.boxes, state.packingRules, state.profileCatalog);

            set({
              cells: state.cells.map((c) => (c.id === cellId ? updatedCell : c)),
              boxes: state.boxes.map((b) => (b.id === boxId ? updatedBox : b)),
            });
            return;
          }

          // If drawing has locations but no locationId was explicitly given (Auto: next free location)
          if (hasLocations) {
            for (const loc of drawing.locations) {
              const rem = getRemainingQtyForLocationSection(loc, cellId, state.boxes);
              if (rem > 0) {
                const toPack = Math.min(qty, rem);
                notifyLimitCheck(toPack);
                pushUndo();
                const areaTag = formatLocationTag(loc);
                const updatedCell = decrementCellQty(cell, toPack);
                let updatedBox = addToBoxLine(box, cellId, toPack, Array(toPack).fill(areaTag), loc.id);
                updatedBox = ensureBoxDims(updatedBox, state.cells, state.packingLimits, state.drawings, state.productMaster, state.boxes, state.packingRules, state.profileCatalog);

                set({
                  cells: state.cells.map((c) => (c.id === cellId ? updatedCell : c)),
                  boxes: state.boxes.map((b) => (b.id === boxId ? updatedBox : b)),
                });
                return;
              }
            }
            return;
          }

          // Fallback for drawings without locations (legacy behaviour)
          const actualQty = Math.min(qty, cell.remainingQty);
          if (actualQty <= 0) return;

          notifyLimitCheck(actualQty);
          pushUndo();
          const alreadyPacked = packedCountForCell(cellId, state.boxes);
          const areas = drawing
            ? getAreasForPacking(drawing.areas, alreadyPacked, actualQty)
            : [];

          const updatedCell = decrementCellQty(cell, actualQty);
          let updatedBox = addToBoxLine(box, cellId, actualQty, areas, null);
          updatedBox = ensureBoxDims(updatedBox, state.cells, state.packingLimits, state.drawings, state.productMaster, state.boxes, state.packingRules, state.profileCatalog);

          set({
            cells: state.cells.map((c) => (c.id === cellId ? updatedCell : c)),
            boxes: state.boxes.map((b) => (b.id === boxId ? updatedBox : b)),
          });
        },

        unpackFromBox: (cellId, boxId, qty = 1, locationId) => {
          pushUndo();
          const state = get();
          const cell = state.cells.find((c) => c.id === cellId);
          const box = state.boxes.find((b) => b.id === boxId);
          if (!cell || !box) return;

          const updatedCell = incrementCellQty(cell, qty);
          const { box: updatedBox } = removeFromBoxLine(box, cellId, qty, locationId);
          const fittedBox = ensureBoxDims(updatedBox, state.cells, state.packingLimits, state.drawings, state.productMaster, state.boxes, state.packingRules, state.profileCatalog);

          set({
            cells: state.cells.map((c) => (c.id === cellId ? updatedCell : c)),
            boxes: state.boxes.map((b) => (b.id === boxId ? fittedBox : b)),
          });
        },

        setBoxLineQty: (cellId, boxId, targetQty, locationId) => {
          const state = get();
          const cell = state.cells.find((c) => c.id === cellId);
          const box = state.boxes.find((b) => b.id === boxId);
          if (!cell || !box) return;

          const currentLine = box.lines.find((l) =>
            l.cellId === cellId && (locationId === undefined || (l.locationId ?? null) === (locationId ?? null))
          );
          const currentQty = currentLine ? currentLine.qty : 0;
          const clampedTarget = Math.max(0, targetQty);
          const diff = clampedTarget - currentQty;

          if (diff === 0) return;

          if (diff > 0) {
            state.packCell(cellId, boxId, diff, locationId);
          } else {
            state.unpackFromBox(cellId, boxId, -diff, locationId);
          }
        },

        moveLineToBox: (cellId, fromBoxId, toBoxId, qty = 1, locationId) => {
          const state = get();
          const fromBox = state.boxes.find((b) => b.id === fromBoxId);
          const toBox = state.boxes.find((b) => b.id === toBoxId);
          const cell = state.cells.find((c) => c.id === cellId);
          if (!fromBox || !toBox || !cell) return;

          const check = checkProspectiveBoxLimits(
            toBox,
            cell,
            qty,
            state.cells,
            state.drawings,
            state.packingLimits,
            state.productMaster,
            state.packingRules,
            state.profileCatalog,
          );
          if (check.wouldExceed && check.violations.length > 0) {
            state.showToast(`⚠️ Limit Exceeded: ${check.violations[0]}`, 'warning');
          } else if (!state.ignoreWarnings && check.warnings.length > 0) {
            state.showToast(`ℹ️ ${check.warnings[0]}`, 'info');
          }

          pushUndo();
          const { box: updatedFrom, removedAreas } = removeFromBoxLine(fromBox, cellId, qty, locationId);
          const updatedTo = addToBoxLine(toBox, cellId, qty, removedAreas, locationId);
          const fittedFrom = ensureBoxDims(updatedFrom, state.cells, state.packingLimits, state.drawings, state.productMaster, state.boxes, state.packingRules, state.profileCatalog);
          const fittedTo = ensureBoxDims(updatedTo, state.cells, state.packingLimits, state.drawings, state.productMaster, state.boxes, state.packingRules, state.profileCatalog);

          set({
            boxes: state.boxes.map((b) => {
              if (b.id === fromBoxId) return fittedFrom;
              if (b.id === toBoxId) return fittedTo;
              return b;
            }),
          });
        },

        packAllSectionsForLocation: (drawingId, locationId, boxId) => {
          const state = get();
          const drawing = state.drawings.find((d) => d.id === drawingId);
          const box = state.boxes.find((b) => b.id === boxId);
          if (!drawing || !box) return;

          const loc = drawing.locations.find((l) => l.id === locationId);
          if (!loc) return;

          const drawingCells = state.cells.filter((c) => c.drawingId === drawingId);
          if (drawingCells.length === 0) return;

          pushUndo();
          let currentBox = box;
          const updatedCellsMap = new Map<string, SectionCell>();
          const areaTag = formatLocationTag(loc);

          for (const cell of drawingCells) {
            const rem = getRemainingQtyForLocationSection(loc, cell.id, state.boxes);
            if (rem > 0) {
              currentBox = addToBoxLine(currentBox, cell.id, rem, Array(rem).fill(areaTag), locationId);
              const curCell = updatedCellsMap.get(cell.id) || cell;
              updatedCellsMap.set(cell.id, decrementCellQty(curCell, rem));
            }
          }
          currentBox = ensureBoxDims(currentBox, state.cells, state.packingLimits, state.drawings, state.productMaster, state.boxes, state.packingRules, state.profileCatalog);

          const validation = validateBox(
            currentBox,
            state.cells,
            state.drawings,
            state.packingLimits,
            state.productMaster,
            state.packingRules,
            state.profileCatalog,
          );
          const limitViols = validation.errors.filter(
            (e) =>
              e.toLowerCase().includes('exceed') ||
              e.toLowerCase().includes('conflict') ||
              e.toLowerCase().includes('cannot share'),
          );
          if (limitViols.length > 0) {
            state.showToast(`⚠️ Limit Exceeded: ${limitViols[0]}`, 'warning');
          } else if (!state.ignoreWarnings && validation.warnings.some((w) => /weight/i.test(w))) {
            const weightNote = validation.warnings.find((w) => /weight/i.test(w))!;
            state.showToast(`ℹ️ ${weightNote}`, 'info');
          }

          set({
            boxes: state.boxes.map((b) => (b.id === boxId ? currentBox : b)),
            cells: state.cells.map((c) => updatedCellsMap.get(c.id) || c),
          });
        },

        packSelectedLocations: (drawingId, locationIds, boxId) => {
          for (const locId of locationIds) {
            get().packAllSectionsForLocation(drawingId, locId, boxId);
          }
        },

        /* ── Box management ──────────────────────────────────── */
        addBox: () => {
          pushUndo();
          const state = get();
          const nextNo = state.nextBoxOrigNo || (
            state.boxes.length > 0
              ? Math.max(0, ...state.boxes.map((b) => b.origNo ?? 0)) + 1
              : 1
          );
          const box = createBox(state.boxes, nextNo);
          set({
            boxes: [...state.boxes, box],
            nextBoxOrigNo: nextNo + 1,
          });
        },

        updateBoxName: (boxId, name) => {
          set({
            boxes: get().boxes.map((b) =>
              b.id === boxId ? { ...b, name } : b,
            ),
          });
        },

        updateBoxDims: (boxId, dims, manual = true) => {
          set({
            boxes: get().boxes.map((b) =>
              b.id === boxId ? { ...b, dims, dimsManual: manual } : b,
            ),
          });
        },

        updateBoxWeight: (boxId, weight) => {
          set({
            boxes: get().boxes.map((b) =>
              b.id === boxId ? { ...b, weight } : b,
            ),
          });
        },

        updateBoxNote: (boxId, note) => {
          set({
            boxes: get().boxes.map((b) =>
              b.id === boxId ? { ...b, note } : b,
            ),
          });
        },

        toggleBoxComplete: (boxId) => {
          pushUndo();
          set({
            boxes: get().boxes.map((b) =>
              b.id === boxId ? { ...b, isComplete: !b.isComplete } : b,
            ),
          });
        },

        deleteBoxById: (boxId) => {
          pushUndo();
          const state = get();
          const box = state.boxes.find((b) => b.id === boxId);
          if (!box) return;

          const toRestore = deleteBoxModel(box);
          let cells = [...state.cells];
          for (const { cellId, qty } of toRestore) {
            cells = cells.map((c) => {
              if (c.id === cellId) return incrementCellQty(c, qty);
              return c;
            });
          }

          // Clean up this box from any pallet
          const updatedPallets = state.pallets.map((p) => ({
            ...p,
            boxIds: p.boxIds.filter((id) => id !== boxId),
          }));

          // Renumber remaining boxes 1..n in list order:
          // Deleting box 1 makes the old box 2 become box 1 immediately (and so on).
          // Orig. Box No., pallet numbering and Light No. recompute from the new numbers.
          const remainingBoxes = state.boxes
            .filter((b) => b.id !== boxId)
            .map((b, idx) => ({
              ...b,
              name: `Box ${idx + 1}`,
              origNo: idx + 1,
            }));

          set({
            boxes: remainingBoxes,
            cells,
            pallets: updatedPallets,
            nextBoxOrigNo: remainingBoxes.length + 1,
          });
        },

        updateBoxLineAreas: (boxId, cellId, areas) => {
          pushUndo();
          set({
            boxes: get().boxes.map((b) => {
              if (b.id !== boxId) return b;
              return {
                ...b,
                lines: b.lines.map((l) => (l.cellId === cellId ? { ...l, areas } : l)),
              };
            }),
          });
        },

        /* ── Pallet management ────────────────────────────────── */
        addPallet: (name) => {
          pushUndo();
          const p = createPallet(get().pallets);
          if (name) p.name = name;
          set({ pallets: [...get().pallets, p] });
        },

        updatePallet: (id, updates) => {
          set({
            pallets: get().pallets.map((p) => (p.id === id ? { ...p, ...updates } : p)),
          });
        },

        deletePallet: (id) => {
          pushUndo();
          set({
            pallets: get().pallets.filter((p) => p.id !== id),
          });
        },

        movePallet: (id, direction) => {
          pushUndo();
          set({
            pallets: movePalletModel(get().pallets, id, direction),
          });
        },

        reorderPallets: (startIndex, endIndex) => {
          pushUndo();
          const list = [...get().pallets];
          const [removed] = list.splice(startIndex, 1);
          list.splice(endIndex, 0, removed!);
          set({ pallets: list });
        },

        addBoxToPallet: (palletId, boxId) => {
          pushUndo();
          set({
            pallets: addBoxToPalletModel(get().pallets, palletId, boxId),
          });
        },

        addBoxesToPallet: (palletId, boxIds) => {
          pushUndo();
          set({
            pallets: addBoxesToPalletModel(get().pallets, palletId, boxIds),
          });
        },

        removeBoxFromPallet: (palletId, boxId) => {
          pushUndo();
          set({
            pallets: removeBoxFromPalletModel(get().pallets, palletId, boxId),
          });
        },

        reorderBoxesInPallet: (palletId, boxIds) => {
          pushUndo();
          set({
            pallets: reorderBoxesInPalletModel(get().pallets, palletId, boxIds),
          });
        },

        moveBoxInPallet: (palletId, boxId, direction) => {
          pushUndo();
          set({
            pallets: moveBoxInPalletModel(get().pallets, palletId, boxId, direction),
          });
        },

        palletsSearch: '',
        setPalletsSearch: (palletsSearch) => set({ palletsSearch }),

        /* ── Fixture & Utilities ─────────────────────────────── */
        loadFixtureData: () => {
          pushUndo();
          const fixtureDrawings = structuredClone(FIXTURE_DRAWINGS);
          const fixtureCells = structuredClone(FIXTURE_CELLS);
          const defaultBox1 = createBox([], 1);
          const defaultBox2 = createBox([defaultBox1], 2);
          set({
            drawings: fixtureDrawings,
            cells: fixtureCells,
            boxes: [defaultBox1, defaultBox2],
            pallets: [],
            nextBoxOrigNo: 3,
            parsedDrawings: [],
            conflicts: [],
            view: 'main',
          });
        },

        loadExampleDrawing: () => {
          const state = get();
          let counter = 1001;
          while (isDuplicateDrawingNo(`DWG-${counter}`, state.drawings)) {
            counter++;
          }
          const dwgNo = `DWG-${counter}`;

          state.addCustomDrawingWithCells({
            drawingNo: dwgNo,
            rev: 'A',
            productName: 'LED Architectural Linear Profile',
            type: 'Extruded Profile',
            client: 'Metro Tower Project',
            leadCode: 'LF-884',
            qty: 4,
            sections: [
              { label: 'S1', length: '2400' },
              { label: 'S2', length: '2400' },
              { label: 'S3', length: '1800' },
              { label: 'S4', length: '1200' },
            ],
            areas: [{ name: 'Ground Floor - Lobby', qty: 4 }],
          });

          // Ensure at least one box exists
          if (get().boxes.length === 0) {
            get().addBox();
          }
        },

        /* ── Undo/redo ───────────────────────────────────────── */
        _undoStack: [],
        _redoStack: [],
        canUndo: false,
        canRedo: false,

        undo: () => {
          const { _undoStack, drawings, cells, boxes, pallets, _redoStack } = get();
          if (_undoStack.length === 0) return;

          const currentSnap = takeSnapshot({ drawings, cells, boxes, pallets });
          const prevSnap = _undoStack[_undoStack.length - 1]!;
          const newUndoStack = _undoStack.slice(0, -1);

          set({
            ...prevSnap,
            pallets: prevSnap.pallets || [],
            _undoStack: newUndoStack,
            _redoStack: [..._redoStack, currentSnap],
            canUndo: newUndoStack.length > 0,
            canRedo: true,
          });
        },

        redo: () => {
          const { _redoStack, drawings, cells, boxes, pallets, _undoStack } = get();
          if (_redoStack.length === 0) return;

          const currentSnap = takeSnapshot({ drawings, cells, boxes, pallets });
          const nextSnap = _redoStack[_redoStack.length - 1]!;
          const newRedoStack = _redoStack.slice(0, -1);

          set({
            ...nextSnap,
            pallets: nextSnap.pallets || [],
            _undoStack: [..._undoStack, currentSnap],
            _redoStack: newRedoStack,
            canUndo: true,
            canRedo: newRedoStack.length > 0,
          });
        },

        /* ── Theme & UX ─────────────────────────────────────── */
        theme: 'dark' as 'dark' | 'light',
        toggleTheme: () => {
          const next = get().theme === 'dark' ? 'light' : 'dark';
          if (typeof document !== 'undefined') {
            if (next === 'dark') {
              document.documentElement.classList.add('dark');
              document.documentElement.classList.remove('light');
            } else {
              document.documentElement.classList.remove('dark');
              document.documentElement.classList.add('light');
            }
          }
          set({ theme: next });
        },
        textSize: 'medium' as TextSize,
        setTextSize: (textSize) => {
          if (typeof document !== 'undefined') {
            document.documentElement.style.fontSize = `${TEXT_SIZE_PX[textSize] ?? TEXT_SIZE_PX.medium}px`;
          }
          set({ textSize });
        },
        ignoreWarnings: false,
        setIgnoreWarnings: (ignoreWarnings) => set({ ignoreWarnings }),

        /* ── Job / Client Identity ─────────────────────────── */
        clientName: '',
        setClientName: (clientName) => set({ clientName }),
        leadCode: '',
        setLeadCode: (leadCode) => set({ leadCode }),
        jobCardNo: '',
        setJobCardNo: (jobCardNo) => {
          set({
            jobCardNo,
            drawings: get().drawings.map((d) => ({ ...d, job: jobCardNo })),
          });
        },

        /* ── Active Box Target ──────────────────────────────── */
        activeBoxId: null,
        setActiveBoxId: (activeBoxId) => set({ activeBoxId }),

        /* ── Batch / Quantity Operations ────────────────────── */
        clearAll: () => {
          pushUndo();
          set({
            drawings: [],
            cells: [],
            boxes: [],
            pallets: [],
            nextBoxOrigNo: 1,
            parsedDrawings: [],
            conflicts: [],
          });
        },

        updateSectionQty: (cellId, totalQty) => {
          pushUndo();
          const target = Math.max(1, totalQty);
          set({
            cells: get().cells.map((c) => {
              if (c.id !== cellId) return c;
              const packed = c.totalQty - c.remainingQty;
              return {
                ...c,
                totalQty: target,
                remainingQty: Math.max(0, target - packed),
              };
            }),
          });
        },

        updateDrawingQty: (drawingId, qty) => {
          pushUndo();
          const newQty = Math.max(1, qty);
          set({
            drawings: get().drawings.map((d) => (d.id === drawingId ? { ...d, qty: newQty } : d)),
            cells: get().cells.map((c) => {
              if (c.drawingId !== drawingId) return c;
              const packed = c.totalQty - c.remainingQty;
              return {
                ...c,
                totalQty: newQty,
                remainingQty: Math.max(0, newQty - packed),
              };
            }),
          });
        },

        /* ── Job card & Section parts ─────────────────────────── */
        updateDrawingJob: (_drawingId, job) => {
          set({
            jobCardNo: job,
            drawings: get().drawings.map((d) => ({ ...d, job })),
          });
        },

        updateSectionCellParts: (cellId, partsNote) => {
          pushUndo();
          set({
            cells: get().cells.map((c) => {
              if (c.id !== cellId) return c;
              return { ...c, partsNote };
            }),
          });
        },

        /* ── Box line remark ────────────────────────────────────── */
        updateBoxLineRemark: (boxId, cellId, remark) => {
          set({
            boxes: get().boxes.map((b) => {
              if (b.id !== boxId) return b;
              return {
                ...b,
                lines: b.lines.map((l) =>
                  l.cellId === cellId ? { ...l, remark } : l,
                ),
              };
            }),
          });
        },

        /* ── Backup JSON ─────────────────────────────────────────── */
        exportBackupJson: () => {
          const state = get();
          const backup = {
            version: 3,
            exportedAt: new Date().toISOString(),
            currentListName: state.currentListName,
            drawings: state.drawings,
            cells: state.cells,
            boxes: state.boxes,
            pallets: state.pallets,
            nextBoxOrigNo: state.nextBoxOrigNo,
            clientName: state.clientName,
            leadCode: state.leadCode,
            jobCardNo: state.jobCardNo,
          };
          const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `packing-backup-${new Date().toISOString().slice(0, 10)}.json`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
        },

        importBackupJson: (json) => {
          try {
            const backup = JSON.parse(json);
            if (!backup.drawings || !backup.cells || !backup.boxes) {
              return { success: false, error: 'Invalid backup file: missing drawings/cells/boxes.' };
            }
            pushUndo();
            const jobCard = backup.jobCardNo || '';
            let highestOrig = 0;
            const migratedBoxes = backup.boxes.map((b: any, idx: number) => {
              let orig = b.origNo;
              if (orig === undefined || orig === null) {
                const m = (b.name || '').match(/\d+/);
                orig = m ? parseInt(m[0], 10) : (idx + 1);
              }
              if (orig > highestOrig) highestOrig = orig;
              return { ...b, origNo: orig };
            });
            const nextOrigNo = backup.nextBoxOrigNo || (highestOrig + 1);

            const repaired = normalizeStaleDownlightData(
              backup.drawings,
              backup.cells,
              migratedBoxes,
              get().packingLimits,
              get().productMaster,
              get().packingRules,
              get().profileCatalog,
            );

            set({
              drawings: repaired.drawings,
              cells: repaired.cells,
              boxes: repaired.boxes,
              pallets: backup.pallets || [],
              nextBoxOrigNo: nextOrigNo,
              currentListName: backup.currentListName || get().currentListName,
              clientName: backup.clientName || get().clientName,
              leadCode: backup.leadCode || get().leadCode,
              jobCardNo: jobCard || get().jobCardNo,
              view: 'main',
            });
            return { success: true };
          } catch (e) {
            return { success: false, error: `Parse error: ${e instanceof Error ? e.message : String(e)}` };
          }
        },

        /* ── Toast ──────────────────────────────────────────────── */
        toast: null,
        showToast: (message, type = 'info') => {
          set({ toast: { message, type } });
          setTimeout(() => {
            if (get().toast?.message === message) set({ toast: null });
          }, 3500);
        },
        clearToast: () => set({ toast: null }),

        /* ── Search ────────────────────────────────────────────────── */
        sectionsSearch: '',
        boxesSearch: '',
        setSectionsSearch: (q) => set({ sectionsSearch: q }),
        setBoxesSearch: (q) => set({ boxesSearch: q }),

        /* ── Filters ─────────────────────────────────────────── */
        showUnpackedOnly: false,
        toggleUnpackedOnly: () => set({ showUnpackedOnly: !get().showUnpackedOnly }),

        /* ── Config ──────────────────────────────────────────── */
        config: DEFAULT_CONFIG,
        updateConfig: (updates) =>
          set({ config: { ...get().config, ...updates } }),

        /* ── Packing Rules ──────────────────────────────────────────── */
        packingRules: SEED_PACKING_RULES,
        updatePackingRule: (index, updates) => {
          const state = get();
          const targetRule = state.packingRules[index];
          const nextRules = state.packingRules.map((r, i) =>
            i === index ? { ...r, ...updates, userEdited: true } : r,
          );
          if (updates.pcsPerBox !== undefined && targetRule) {
            const synced = syncPcsPerBoxAcrossConfig(
              { ...state, packingRules: nextRules },
              { tokens: [targetRule.family], pcsPerBox: updates.pcsPerBox },
            );
            set({
              packingRules: nextRules,
              profileCatalog: synced.profileCatalog,
              productMaster: synced.productMaster,
            });
          } else {
            set({ packingRules: nextRules });
          }
        },
        addPackingRule: (rule) => {
          const newRule: PackingRule = {
            id: rule?.id || `custom-${uuid()}`,
            family: rule?.family || 'NEW_FAMILY',
            pcsPerBox: rule?.pcsPerBox || 8,
            boxWidth: rule?.boxWidth || 25,
            boxHeight: rule?.boxHeight || 25,
            margin: rule?.margin !== undefined ? rule.margin : 10,
            keepSectionsTogether: rule?.keepSectionsTogether !== undefined ? rule.keepSectionsTogether : true,
            driversInBox: rule?.driversInBox !== undefined ? rule.driversInBox : true,
            fixedBoxSize: rule?.fixedBoxSize || null,
            singleSectionPcsPerBox: rule?.singleSectionPcsPerBox || null,
            packForm: rule?.packForm || null,
            piecesPerLayer: rule?.piecesPerLayer || null,
            maxLayers: rule?.maxLayers || null,
            userEdited: true,
          };
          set({ packingRules: [...get().packingRules, newRule] });
        },
        deletePackingRule: (index) => {
          set({
            packingRules: get().packingRules.filter((_, i) => i !== index),
          });
        },
        setPackingRules: (rules) => set({ packingRules: rules }),
        resetPackingRules: () => set({ packingRules: SEED_PACKING_RULES }),

        /* ── Product Master ─────────────────────────────────────────── */
        productMaster: INITIAL_PRODUCT_MASTER,
        updateProductMasterEntry: (id, updates) => {
          const state = get();
          const target = state.productMaster.find((p) => p.id === id);
          const pcsUpdated = updates.pcsPerBoxRuleCap !== undefined;
          const nextMaster = state.productMaster.map((p) => {
            if (p.id !== id) return p;
            const updated = {
              ...p,
              ...updates,
              ...(pcsUpdated ? { pcsPerBoxUserEdited: true } : {}),
            };
            const status = computeProductDataStatus(
              updated.widthMm,
              updated.heightMm,
              updated.kgPerNominalMetre,
            );
            return { ...updated, status };
          });
          if (pcsUpdated && target) {
            const synced = syncPcsPerBoxAcrossConfig(
              { ...state, productMaster: nextMaster },
              {
                tokens: [target.name, target.catName, target.webName],
                pcsPerBox: updates.pcsPerBoxRuleCap ?? null,
                productId: id,
              },
            );
            set({
              productMaster: nextMaster,
              profileCatalog: synced.profileCatalog,
              packingRules: synced.packingRules,
            });
          } else {
            set({ productMaster: nextMaster });
          }
        },
        setProductMaster: (master) => set({ productMaster: master }),
        resetProductMaster: () => set({ productMaster: INITIAL_PRODUCT_MASTER }),
        setProductPackFactor: (productId, packFactor) => {
          set({
            productMaster: get().productMaster.map((p) =>
              p.id === productId ? { ...p, packFactor } : p,
            ),
          });
        },

        /* ── Profile Catalog (Excel specifications) ─────────────────── */
        profileCatalog: PROFILE_CATALOG,
        setProfileCatalog: (catalog) => set({ profileCatalog: catalog }),
        updateProfileSpec: (profile, updates) => {
          const state = get();
          if (updates.pcsPerBox !== undefined) {
            const synced = syncPcsPerBoxAcrossConfig(state, {
              tokens: [profile],
              pcsPerBox: updates.pcsPerBox,
              profileName: profile,
            });
            set({
              profileCatalog: synced.profileCatalog.map((spec) =>
                spec.profile.toUpperCase() === profile.toUpperCase()
                  ? { ...spec, ...updates, userEdited: true }
                  : spec,
              ),
              packingRules: synced.packingRules,
              productMaster: synced.productMaster,
            });
          } else {
            set({
              profileCatalog: state.profileCatalog.map((spec) =>
                spec.profile.toUpperCase() === profile.toUpperCase()
                  ? { ...spec, ...updates, userEdited: true }
                  : spec,
              ),
            });
          }
        },
        setDrawingPcsPerBox: (drawingId, pcsPerBox) => {
          const state = get();
          const dwg = state.drawings.find((d) => d.id === drawingId);
          if (!dwg) return;
          const fam = extractProductFamily(dwg);
          const tokens = [dwg.productName, dwg.productCode, fam].filter(
            (t): t is string => Boolean(t && t.trim()),
          );
          const synced = syncPcsPerBoxAcrossConfig(state, {
            tokens,
            pcsPerBox: pcsPerBox !== null && pcsPerBox > 0 ? Math.round(pcsPerBox) : null,
            drawing: dwg,
          });
          set({
            profileCatalog: synced.profileCatalog,
            packingRules: synced.packingRules,
            productMaster: synced.productMaster,
          });
        },
        resetProfileCatalog: () => set({ profileCatalog: PROFILE_CATALOG }),
        importProfileCatalogExcel: async (data) => {
          try {
            const res = await importProfileCatalogFromExcel(data);
            if (!res.success || !res.catalog || res.catalog.length === 0) {
              return { success: false, count: 0, error: res.error || 'No valid profile specifications found' };
            }
            set({
              profileCatalog: res.catalog.map((spec) => ({ ...spec, userEdited: true })),
            });
            return { success: true, count: res.catalog.length };
          } catch (err: any) {
            return { success: false, count: 0, error: err?.message || 'Failed to parse Excel file' };
          }
        },

        /* ── Packing Limits ─────────────────────────────────────────── */
        packingLimits: DEFAULT_PACKING_LIMITS,
        updatePackingLimits: (limits) =>
          set({ packingLimits: { ...get().packingLimits, ...limits } }),
        updateSettings: (settings) =>
          set({ packingLimits: { ...get().packingLimits, ...settings } }),
        resetPackingLimits: () => set({ packingLimits: DEFAULT_PACKING_LIMITS }),

        /* ── Box Accessories ────────────────────────────────────────── */
        updateBoxAccessories: (boxId, accessories, warning) => {
          set({
            boxes: get().boxes.map((b) =>
              b.id === boxId
                ? {
                    ...b,
                    accessories,
                    accessoriesWarning: warning !== undefined ? warning : b.accessoriesWarning,
                  }
                : b,
            ),
          });
        },

        /* ── Auto-pack execution ────────────────────────────────────── */
        applyAutoPack: (boxesToCreate, repackAll = false) => {
          pushUndo();
          const state = get();

          const isUntouchedEmptyBox = (b: Box) =>
            b.lines.length === 0 &&
            !b.isComplete &&
            !(b.note && b.note.trim()) &&
            !(b.accessories && b.accessories.trim());

          let keptBoxes: Box[] = [];
          if (repackAll) {
            keptBoxes = state.boxes.filter((b) => b.isComplete);
          } else {
            keptBoxes =
              boxesToCreate.length > 0
                ? state.boxes.filter((b) => !isUntouchedEmptyBox(b))
                : [...state.boxes];
          }

          const finalBoxes = [...keptBoxes, ...boxesToCreate];

          // Recalculate remainingQty for all cells
          const updatedCells = state.cells.map((cell) => {
            const packed = packedCountForCell(cell.id, finalBoxes);
            return {
              ...cell,
              remainingQty: Math.max(0, cell.totalQty - packed),
            };
          });

          // Determine next box origNo
          const highestOrig = finalBoxes.reduce((max, b) => {
            const orig = b.origNo ?? 0;
            return Math.max(max, orig);
          }, 0);

          set({
            boxes: finalBoxes,
            cells: updatedCells,
            nextBoxOrigNo: highestOrig + 1,
          });
        },
      };
    },
    {
      name: 'packing-list-storage',
      onRehydrateStorage: () => (state) => {
        if (state) {
          let legacyCartonSettings = false;
          if (!Array.isArray(state.pallets)) {
            state.pallets = [];
          }
          if (Array.isArray(state.drawings)) {
            state.drawings = state.drawings.map((d) => {
              let locs = Array.isArray(d.locations) ? d.locations : [];
              if (locs.length === 0 && Array.isArray(d.areas) && d.areas.length > 0) {
                locs = d.areas.map((a) => ({
                  id: Math.random().toString(36).substring(2, 9),
                  type: a.type || d.type || '',
                  floor: a.floor || '',
                  zone: a.zone || '',
                  area: a.area || a.name || '',
                  qty: a.qty ?? 1,
                  raw: a.raw,
                }));
              }
              return {
                ...d,
                locations: assignLightNumbers(locs),
              };
            });
          }
          if (Array.isArray(state.boxes)) {
            let highestOrig = 0;
            const locMap = new Map<string, string>();
            if (Array.isArray(state.drawings)) {
              for (const d of state.drawings) {
                if (Array.isArray(d.locations)) {
                  for (const l of d.locations) {
                    if (l.id && l.lightNo) locMap.set(l.id, l.lightNo);
                  }
                }
              }
            }
            state.boxes = state.boxes.map((b, idx) => {
              let orig = b.origNo;
              if (orig === undefined || orig === null) {
                const m = (b.name || '').match(/\d+/);
                orig = m ? parseInt(m[0], 10) : (idx + 1);
              }
              if (orig > highestOrig) highestOrig = orig;

              return {
                ...b,
                origNo: orig,
                lines: Array.isArray(b.lines) ? b.lines.map((l) => ({
                  ...l,
                  locationId: l.locationId ?? null,
                  lightNo: l.lightNo || (l.locationId ? locMap.get(l.locationId) : undefined) || '-',
                })) : [],
              };
            });

            if (!state.nextBoxOrigNo || state.nextBoxOrigNo <= highestOrig) {
              state.nextBoxOrigNo = highestOrig + 1;
            }

            const repaired = normalizeStaleDownlightData(
              state.drawings || [],
              state.cells || [],
              state.boxes || [],
              state.packingLimits || DEFAULT_PACKING_LIMITS,
              state.productMaster || INITIAL_PRODUCT_MASTER,
              state.packingRules || SEED_PACKING_RULES,
              state.profileCatalog || PROFILE_CATALOG,
            );
            state.drawings = repaired.drawings;
            state.cells = repaired.cells;
            state.boxes = repaired.boxes;

            // Remove any boxIds in pallets that no longer exist
            const validBoxIds = new Set(state.boxes.map((b) => b.id));
            state.pallets = state.pallets.map((p) => ({
              ...p,
              boxIds: (p.boxIds || []).filter((id) => validBoxIds.has(id)),
            }));
          }
          if (!Array.isArray(state.packingRules) || state.packingRules.length === 0) {
            state.packingRules = SEED_PACKING_RULES;
          } else {
            const seedById = new Map<string, PackingRule>();
            for (const sr of SEED_PACKING_RULES) {
              if (sr.id) seedById.set(sr.id, sr);
            }
            state.packingRules = state.packingRules
              .filter((r) => !(r.id === 'rule-64' && !r.userEdited))
              .map((r) => {
                if (r.userEdited || !r.id) return r;
                const seed = seedById.get(r.id);
                if (!seed) return r;
                return {
                  ...r,
                  family: seed.family,
                  pcsPerBox: seed.pcsPerBox,
                  singleSectionPcsPerBox: seed.singleSectionPcsPerBox ?? null,
                  boxWidth: seed.boxWidth,
                  boxHeight: seed.boxHeight,
                  keepSectionsTogether: seed.keepSectionsTogether,
                };
              });
            const seenRuleKeys = new Set(state.packingRules.map((r) => cleanFamilyKey(r.family)));
            const missingRules = SEED_PACKING_RULES.filter(
              (r) => !seenRuleKeys.has(cleanFamilyKey(r.family)),
            );
            if (missingRules.length > 0) {
              state.packingRules = [...state.packingRules, ...missingRules];
            }
          }
          if (!Array.isArray(state.productMaster) || state.productMaster.length === 0) {
            state.productMaster = INITIAL_PRODUCT_MASTER;
          } else {
            const seedByKey = new Map<string, ProductMasterEntry>();
            for (const sp of INITIAL_PRODUCT_MASTER) {
              const k = normalizeProfileToken(sp.name || sp.catName);
              if (k) seedByKey.set(k, sp);
            }
            const existingKeys = new Set<string>();
            state.productMaster = state.productMaster.map((ep) => {
              const k = normalizeProfileToken(ep.name || ep.catName);
              if (k) existingKeys.add(k);
              const sp = seedByKey.get(k);
              if (!sp) return ep;
              const legacyTrainLpl1m =
                sp.id === 'pm-train-1' && ep.widthMm === 35 && ep.heightMm === 35;
              return {
                ...ep,
                widthMm: legacyTrainLpl1m ? sp.widthMm : ep.widthMm,
                heightMm: legacyTrainLpl1m ? sp.heightMm : ep.heightMm,
                kgPerNominalMetre: ep.kgPerNominalMetre ?? sp.kgPerNominalMetre,
                unitWeightKg: ep.unitWeightKg ?? sp.unitWeightKg,
                driverKg: ep.driverKg || sp.driverKg,
                pcsPerBoxRuleCap: sp.pcsPerBoxRuleCap ?? null,
                customFixedBoxSize: sp.customFixedBoxSize ?? ep.customFixedBoxSize ?? null,
              };
            });
            const missingMaster = INITIAL_PRODUCT_MASTER.filter((sp) => {
              const k = normalizeProfileToken(sp.name || sp.catName);
              return k && !existingKeys.has(k);
            });
            if (missingMaster.length > 0) {
              state.productMaster = [...state.productMaster, ...missingMaster];
            }
          }
          if (!state.packingLimits || typeof state.packingLimits.maxBoxWeightKg !== 'number') {
            state.packingLimits = DEFAULT_PACKING_LIMITS;
          } else {
            // Older saves persisted the previous 25 kg default. Move that legacy
            // default to the new 30 kg policy while keeping custom values intact.
            const storedLimits = state.packingLimits;
            const legacyDefaultWeight = storedLimits.maxBoxWeightKg === 25;
            // 60 mm, 80 mm and 100 mm were previous foam defaults; now total W/H foam is 40 mm (20+20).
            const legacyFoam =
              (storedLimits.sideFoamMm === 60 && storedLimits.topBottomFoamMm === 60) ||
              (storedLimits.sideFoamMm === 80 && storedLimits.topBottomFoamMm === 80) ||
              (storedLimits.sideFoamMm === 100 && storedLimits.topBottomFoamMm === 100);
            // 30 mm and 40 mm were previous gap defaults; now stacking gap is 10 mm.
            const legacyGap =
              storedLimits.gapBetweenPiecesMm === 30 || storedLimits.gapBetweenPiecesMm === 40;
            state.packingLimits = {
              ...DEFAULT_PACKING_LIMITS,
              ...storedLimits,
              maxBoxWeightKg: legacyDefaultWeight ? DEFAULT_PACKING_LIMITS.maxBoxWeightKg : storedLimits.maxBoxWeightKg,
              weightToleranceKg:
                typeof storedLimits.weightToleranceKg === 'number'
                  ? storedLimits.weightToleranceKg
                  : DEFAULT_PACKING_LIMITS.weightToleranceKg,
              sideFoamMm: legacyFoam
                ? DEFAULT_PACKING_LIMITS.sideFoamMm
                : storedLimits.sideFoamMm ?? DEFAULT_PACKING_LIMITS.sideFoamMm,
              topBottomFoamMm: legacyFoam
                ? DEFAULT_PACKING_LIMITS.topBottomFoamMm
                : storedLimits.topBottomFoamMm ?? DEFAULT_PACKING_LIMITS.topBottomFoamMm,
              gapBetweenPiecesMm: legacyGap
                ? DEFAULT_PACKING_LIMITS.gapBetweenPiecesMm
                : storedLimits.gapBetweenPiecesMm ?? DEFAULT_PACKING_LIMITS.gapBetweenPiecesMm,
              // Weight is quoted on fixtures only; never carry an old tare value.
              packagingKgPerM2: 0,
            };
            if (legacyFoam || legacyGap) {
              legacyCartonSettings = true;
            }
          }
          if (!Array.isArray(state.profileCatalog) || state.profileCatalog.length === 0) {
            state.profileCatalog = PROFILE_CATALOG;
          } else {
            const bundledByNorm = new Map(
              PROFILE_CATALOG.map((p) => [normalizeProfileToken(p.profile), p]),
            );
            state.profileCatalog = state.profileCatalog.map((p) => {
              if (p.userEdited) return p;
              const bundled = bundledByNorm.get(normalizeProfileToken(p.profile));
              if (!bundled) return p;
              return {
                ...p,
                connectorSizeMm: bundled.connectorSizeMm,
                pcsPerBox: bundled.pcsPerBox,
              };
            });
            const existingProfiles = new Set(
              state.profileCatalog.map((p) => normalizeProfileToken(p.profile)),
            );
            const missingProfiles = PROFILE_CATALOG.filter(
              (p) => !existingProfiles.has(normalizeProfileToken(p.profile)),
            );
            if (missingProfiles.length > 0) {
              state.profileCatalog = [...state.profileCatalog, ...missingProfiles];
            }
          }

          // Heal older saves that were auto-sized with the previous foam rules.
          // When the legacy 60 mm foam / 40 mm gap values were migrated, the
          // stored carton dims are stale, so recompute every straight box once.
          const packedBoxes = state.boxes.filter((b) => b.lines && b.lines.length > 0);
          const cellsById = new Map((state.cells || []).map((c) => [c.id, c]));
          // Cartons 15 and 20 cm are inner sizes; the packing list now stores
          // outer sizes (16 and 21 cm). Heal saved boxes that still carry the
          // old inner dimension so a re-opened list shows the right carton.
          const needsOuterHeal = state.boxes.some(
            (b) => b.dims && (b.dims.w === 15 || b.dims.h === 15 || b.dims.w === 20 || b.dims.h === 20),
          );
          const healBox = (b: (typeof state.boxes)[number]) => {
            if (!b.lines?.length || b.dimsManual) return b;
            if (!b.lines.every((l) => cellsById.has(l.cellId))) return b;
            return ensureBoxDims(
              b,
              state.cells,
              state.packingLimits,
              state.drawings,
              state.productMaster,
              [b],
              state.packingRules,
              state.profileCatalog,
            );
          };
          // Flat boxes (curves, arcs, rings, bends) are re-healed on every
          // load because older builds sized them with the 40 mm drawing field
          // instead of the 58 mm profile depth, or with the pre-foam padding.
          // Manually typed dimensions are never touched.
          const needsFlatHeal = state.boxes.some(
            (b) => b.lines?.length > 0 && !b.dimsManual && b.dims,
          );
          if (needsFlatHeal) {
            state.boxes = state.boxes.map((b) => {
              if (b.dimsManual || !b.lines?.length) return b;
              const healed = healBox(b);
              if (
                healed.dims &&
                b.dims &&
                (healed.dims.l !== b.dims.l ||
                  healed.dims.w !== b.dims.w ||
                  healed.dims.h !== b.dims.h)
              ) {
                return healed;
              }
              return b;
            });
          }

          if (legacyCartonSettings || needsOuterHeal) {
            state.boxes = state.boxes.map((b) => {
              const healed = healBox(b);
              if (
                healed.dims &&
                b.dims &&
                (healed.dims.l !== b.dims.l ||
                  healed.dims.w !== b.dims.w ||
                  healed.dims.h !== b.dims.h)
              ) {
                return healed;
              }
              return b;
            });
          } else if (packedBoxes.length === 1) {
            const onlyBox = packedBoxes[0]!;
            const totalUnits = onlyBox.lines.reduce((sum, l) => sum + Math.max(0, l.qty || 0), 0);
            if (totalUnits > 1 && onlyBox.boxType !== 'flat') {
              const healed = healBox(onlyBox);
              if (
                healed.dims &&
                onlyBox.dims &&
                (healed.dims.w !== onlyBox.dims.w || healed.dims.h !== onlyBox.dims.h)
              ) {
                state.boxes = state.boxes.map((b) => (b.id === onlyBox.id ? healed : b));
              }
            }
          }
        }
      },
      partialize: (state) => ({
        currentListId: state.currentListId,
        currentListName: state.currentListName,
        recentLists: state.recentLists,
        drawings: state.drawings,
        cells: state.cells,
        boxes: state.boxes,
        pallets: state.pallets,
        nextBoxOrigNo: state.nextBoxOrigNo,
        activeMainTab: state.activeMainTab,
        config: state.config,
        packingRules: state.packingRules,
        productMaster: state.productMaster,
        profileCatalog: state.profileCatalog,
        packingLimits: state.packingLimits,
        theme: state.theme,
        textSize: state.textSize,
        ignoreWarnings: state.ignoreWarnings,
        clientName: state.clientName,
        leadCode: state.leadCode,
        activeBoxId: state.activeBoxId,
      }),
    },
  ),
);
