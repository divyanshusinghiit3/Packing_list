/**
 * Pure functions and data structures for Pallets feature.
 */

import { v4 as uuid } from 'uuid';
import type { Box, Pallet, SectionCell, Drawing } from './types';

/** Create a new pallet with a sequential default name. */
export function createPallet(existingPallets: Pallet[]): Pallet {
  const existingNums = existingPallets.map((p) => {
    const m = (p.name || '').match(/\d+/);
    return m ? parseInt(m[0], 10) : 0;
  });
  const nextNum = existingNums.length > 0 ? Math.max(...existingNums) + 1 : existingPallets.length + 1;
  return {
    id: uuid(),
    name: `Pallet ${nextNum}`,
    l: '',
    b: '',
    h: '',
    weight: '',
    remarks: '',
    boxIds: [],
  };
}

export interface BoxNumberInfo {
  finalNo: number;
  origNo: number;
  palletId?: string;
  palletName?: string;
  box: Box;
}

export interface BoxNumberingResult {
  sequence: BoxNumberInfo[];
  boxMap: Map<string, BoxNumberInfo>;
}

/** Helper to get immutable origNo fallback. */
export function getBoxOrigNo(box: Box, fallbackIndex = 0): number {
  if (box.origNo !== undefined && box.origNo !== null) return box.origNo;
  const match = (box.name || '').match(/\d+/);
  if (match) return parseInt(match[0], 10);
  return fallbackIndex + 1;
}

/**
 * Computes live box numbering.
 * Sequence: boxes of Pallet 1 in order, then Pallet 2, ..., then unpalletized boxes sorted by origNo.
 * finalNo = position in this sequence (1-indexed).
 */
export function computeBoxNumbering(boxes: Box[], pallets: Pallet[]): BoxNumberingResult {
  const boxById = new Map<string, Box>();
  boxes.forEach((b, i) => {
    // Ensure box has origNo resolved
    const origNo = getBoxOrigNo(b, i);
    boxById.set(b.id, { ...b, origNo });
  });

  const assignedBoxIds = new Set<string>();
  const sequence: BoxNumberInfo[] = [];

  // 1. Boxes in pallets
  for (const pallet of pallets) {
    for (const boxId of pallet.boxIds) {
      const box = boxById.get(boxId);
      if (box && !assignedBoxIds.has(box.id)) {
        assignedBoxIds.add(box.id);
        sequence.push({
          finalNo: sequence.length + 1,
          origNo: box.origNo!,
          palletId: pallet.id,
          palletName: pallet.name,
          box,
        });
      }
    }
  }

  // 2. Boxes not on any pallet, sorted by origNo ascending
  const unassigned = boxes
    .filter((b) => !assignedBoxIds.has(b.id))
    .map((b, i) => boxById.get(b.id) || { ...b, origNo: getBoxOrigNo(b, i) })
    .sort((a, b) => (a.origNo ?? 0) - (b.origNo ?? 0));

  for (const box of unassigned) {
    sequence.push({
      finalNo: sequence.length + 1,
      origNo: box.origNo!,
      box,
    });
  }

  const boxMap = new Map<string, BoxNumberInfo>();
  for (const item of sequence) {
    boxMap.set(item.box.id, item);
  }

  return { sequence, boxMap };
}

/**
 * Returns formatted display name for a box.
 * If pallets exist: "Box {finalNo} · was Box {origNo}"
 * If no pallets exist: "Box {origNo}" or box.name
 */
export function formatBoxLabel(
  box: Box,
  numbering: BoxNumberingResult,
  hasPallets: boolean,
): { title: string; subtitle?: string; fullText: string } {
  const info = numbering.boxMap.get(box.id);
  const origNo = info?.origNo ?? getBoxOrigNo(box);
  const finalNo = info?.finalNo ?? origNo;

  if (hasPallets) {
    const subtitle = `was Box ${origNo}`;
    return {
      title: `Box ${finalNo}`,
      subtitle,
      fullText: `Box ${finalNo} · ${subtitle}`,
    };
  }

  return {
    title: `Box ${origNo}`,
    fullText: box.name || `Box ${origNo}`,
  };
}

/** Add a box ID to a pallet, removing it from any other pallet first. */
export function addBoxToPalletModel(
  pallets: Pallet[],
  palletId: string,
  boxId: string,
): Pallet[] {
  return pallets.map((p) => {
    if (p.id === palletId) {
      const filtered = p.boxIds.filter((id) => id !== boxId);
      return { ...p, boxIds: [...filtered, boxId] };
    }
    if (p.boxIds.includes(boxId)) {
      return { ...p, boxIds: p.boxIds.filter((id) => id !== boxId) };
    }
    return p;
  });
}

/** Add multiple box IDs to a pallet, removing them from any other pallets first. */
export function addBoxesToPalletModel(
  pallets: Pallet[],
  palletId: string,
  boxIds: string[],
): Pallet[] {
  const idSet = new Set(boxIds);
  return pallets.map((p) => {
    if (p.id === palletId) {
      const filtered = p.boxIds.filter((id) => !idSet.has(id));
      return { ...p, boxIds: [...filtered, ...boxIds] };
    }
    if (p.boxIds.some((id) => idSet.has(id))) {
      return { ...p, boxIds: p.boxIds.filter((id) => !idSet.has(id)) };
    }
    return p;
  });
}

/** Remove a box ID from a pallet. */
export function removeBoxFromPalletModel(
  pallets: Pallet[],
  palletId: string,
  boxId: string,
): Pallet[] {
  return pallets.map((p) =>
    p.id === palletId ? { ...p, boxIds: p.boxIds.filter((id) => id !== boxId) } : p,
  );
}

/** Move a pallet up or down in the list. */
export function movePalletModel(
  pallets: Pallet[],
  palletId: string,
  direction: 'up' | 'down',
): Pallet[] {
  const idx = pallets.findIndex((p) => p.id === palletId);
  if (idx < 0) return pallets;
  const target = direction === 'up' ? idx - 1 : idx + 1;
  if (target < 0 || target >= pallets.length) return pallets;
  const next = [...pallets];
  const [moved] = next.splice(idx, 1);
  next.splice(target, 0, moved!);
  return next;
}

/** Replace a pallet's boxIds order. */
export function reorderBoxesInPalletModel(
  pallets: Pallet[],
  palletId: string,
  newBoxIds: string[],
): Pallet[] {
  return pallets.map((p) => (p.id === palletId ? { ...p, boxIds: newBoxIds } : p));
}

/** Move a single box up or down inside a pallet. */
export function moveBoxInPalletModel(
  pallets: Pallet[],
  palletId: string,
  boxId: string,
  direction: 'up' | 'down',
): Pallet[] {
  return pallets.map((p) => {
    if (p.id !== palletId) return p;
    const idx = p.boxIds.indexOf(boxId);
    if (idx < 0) return p;
    const target = direction === 'up' ? idx - 1 : idx + 1;
    if (target < 0 || target >= p.boxIds.length) return p;
    const next = [...p.boxIds];
    const [moved] = next.splice(idx, 1);
    next.splice(target, 0, moved!);
    return { ...p, boxIds: next };
  });
}

/** Sum the weights of boxes belonging to a pallet (rounded to 0.1 kg). */
export function calculatePalletBoxWeightSum(pallet: Pallet, boxes: Box[]): number {
  const boxMap = new Map(boxes.map((b) => [b.id, b]));
  let total = 0;
  for (const boxId of pallet.boxIds) {
    const b = boxMap.get(boxId);
    if (b) {
      const w = typeof b.weight === 'number' ? b.weight : parseFloat(String(b.weight || '0'));
      if (!isNaN(w) && w > 0) total += w;
    }
  }
  return Math.round(total * 10) / 10;
}

/** Get unique drawing numbers contained in a box. */
export function getBoxDrawingNos(
  box: Box,
  cells: SectionCell[],
  drawings: Drawing[],
): string[] {
  const cellMap = new Map(cells.map((c) => [c.id, c]));
  const drawingMap = new Map(drawings.map((d) => [d.id, d]));
  const set = new Set<string>();
  for (const line of box.lines) {
    const cell = cellMap.get(line.cellId);
    if (cell) {
      const drawing = drawingMap.get(cell.drawingId);
      if (drawing?.drawingNo) set.add(drawing.drawingNo);
    }
  }
  return Array.from(set);
}
