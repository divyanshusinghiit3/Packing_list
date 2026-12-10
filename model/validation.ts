import { normaliseDrawingNo } from './drawings';
import type { Box, Drawing, SectionCell } from './types';

export interface DrawingNoValidation {
  valid: boolean;
  message: string;
}

export function validateDrawingNoUnique(
  drawingNo: string,
  existingDrawings: Drawing[],
  excludeDrawingId?: string,
): DrawingNoValidation {
  if (!drawingNo.trim()) {
    return { valid: false, message: 'Drawing number is required' };
  }
  const target = normaliseDrawingNo(drawingNo);
  const conflict = existingDrawings.find(
    (d) => d.id !== excludeDrawingId && normaliseDrawingNo(d.drawingNo) === target,
  );
  if (conflict) {
    return {
      valid: false,
      message: `Drawing number "${drawingNo.trim()}" already exists (${conflict.drawingNo}, Rev ${conflict.rev})`,
    };
  }
  return { valid: true, message: '' };
}

export function hasBoxedQuantity(
  drawingId: string,
  cells: SectionCell[],
  boxes: Box[],
): boolean {
  const cellIds = new Set(cells.filter((c) => c.drawingId === drawingId).map((c) => c.id));
  return boxes.some((b) => b.lines.some((l) => cellIds.has(l.cellId) && l.qty > 0));
}

export interface UnpackedDrawingSummary {
  drawingNo: string;
  sections: Array<{ label: string; remaining: number }>;
}

export function getUnpackedForDrawing(
  drawingId: string,
  cells: SectionCell[],
  drawings: Drawing[],
): UnpackedDrawingSummary | null {
  const drawing = drawings.find((d) => d.id === drawingId);
  if (!drawing) return null;
  const unpackedSections = cells
    .filter((c) => c.drawingId === drawingId && c.remainingQty > 0)
    .map((c) => ({ label: c.label, remaining: c.remainingQty }));
  if (unpackedSections.length === 0) return null;
  return { drawingNo: drawing.drawingNo, sections: unpackedSections };
}

export function getAllUnpacked(
  drawings: Drawing[],
  cells: SectionCell[],
): UnpackedDrawingSummary[] {
  const result: UnpackedDrawingSummary[] = [];
  for (const d of drawings) {
    const item = getUnpackedForDrawing(d.id, cells, drawings);
    if (item) result.push(item);
  }
  return result;
}

export function validateAllPacked(cells: SectionCell[]): {
  allPacked: boolean;
  totalRemaining: number;
} {
  const totalRemaining = cells.reduce((sum, c) => sum + c.remainingQty, 0);
  return { allPacked: totalRemaining === 0, totalRemaining };
}
