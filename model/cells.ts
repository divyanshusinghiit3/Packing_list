/**
 * Section cell pure functions.
 * ONE cell per section per drawing (not per unit).
 */

import { v4 as uuid } from 'uuid';
import type { Drawing, SectionCell } from './types';
import type { ParsedSection } from '../parser/section-parser';

function determineCellShapeAndProps(
  drawing: Drawing,
  s: ParsedSection,
  allSections: ParsedSection[] = [],
): {
  shape: 'straight' | 'bent' | 'curved' | 'mixed' | 'ring';
  arms?: number[];
  angle?: number;
  radius?: number;
  arcLength?: number;
  startConnector?: boolean;
  endConnector?: boolean;
  shapeConfirmed?: boolean;
} {
  if (drawing.isRing) {
    // A ring is printed as a diameter (Ø) split into N arc sections; each cell
    // is one arc of the circle, so its developed length and sweep come from
    // the circumference — not from unrelated "90°" callouts on the sheet.
    const radius = drawing.diameter && drawing.diameter > 0 ? drawing.diameter / 2 : undefined;
    const sectionCount = Math.max(
      1,
      drawing.sectionsCount || allSections.length || 1,
    );
    const arcLength = radius
      ? Math.round((Math.PI * 2 * radius) / sectionCount)
      : undefined;
    return {
      shape: 'ring',
      radius,
      arcLength,
      angle: Math.round((360 / sectionCount) * 10) / 10,
      shapeConfirmed: true,
      startConnector: false,
      endConnector: false,
    };
  }

  // Check if drawing has at least one straight section
  const hasStraight = allSections.some(sec =>
    (!sec.parts || sec.parts.length <= 1) &&
    sec.shape !== 'curved' &&
    sec.shape !== 'mixed' &&
    !drawing.isRing,
  );

  // Section index and ship in sections
  const idxMatch = s.label.match(/\d+/);
  const idx = idxMatch ? parseInt(idxMatch[0], 10) : 1;
  const shipInSections = drawing.sectionsCount || allSections.length || 1;

  // Connector rule from Step 3:
  // If drawing has >= 1 straight section, curve sections get NO connectors.
  // If drawing has NO straight section, curve sections carry connectors:
  // start connector iff idx > 1, end connector iff idx < Ship in Sections.
  let curveStartConn = false;
  let curveEndConn = false;
  if (!hasStraight) {
    curveStartConn = idx > 1;
    curveEndConn = idx < shipInSections;
  }

  if (s.shape === 'curved' && s.parts && s.parts.length <= 1) {
    const arcLength = s.arcLength ?? s.parts[0]?.length ?? s.length;
    // The developed arc length and radius define the real sweep; a printed
    // "90°" may belong to another feature on the sheet, so geometry wins.
    const derivedAngle =
      s.radius && s.radius > 0 && arcLength > 0
        ? Math.round((arcLength / s.radius) * (180 / Math.PI) * 10) / 10
        : null;
    const angle = derivedAngle ?? s.angle ?? 90;
    return {
      shape: 'curved',
      radius: s.radius ?? Math.round((arcLength * 180) / (Math.PI * angle)),
      angle,
      arcLength,
      arms: [],
      startConnector: curveStartConn,
      endConnector: curveEndConn,
      shapeConfirmed: true,
    };
  }

  if (s.parts && s.parts.length >= 2) {
    // Curves/mixed shapes come from the parser when a radius or arc-length
    // callout matches a cut; fall back to the legacy 833/832 arc signature.
    const legacyArc =
      s.shape === undefined &&
      s.parts.some((p) => p.length === 833 || p.length === 832 || (p as any).type === 'arc');
    const isCurved = s.shape === 'curved' || s.shape === 'mixed' || legacyArc;

    if (isCurved) {
      const arcLength = s.arcLength ??
        s.parts.find((p) => p.length === 833 || p.length === 832)?.length;
      const angle = s.angle ??
        (s.radius && s.radius > 0 && arcLength
          ? Math.round((arcLength / s.radius) * (180 / Math.PI) * 10) / 10
          : 90);
      const radius = s.radius ??
        (arcLength ? Math.round((arcLength * 180) / (Math.PI * angle)) : 530);
      const arcLen = arcLength ?? 0;
      const arms = s.parts
        .filter((p) => arcLen === 0 || Math.abs(p.length - arcLen) > Math.max(10, arcLen * 0.03))
        .map((p) => p.length);
      return {
        shape: s.shape === 'mixed' ? 'mixed' : 'curved',
        radius,
        angle,
        arcLength,
        arms,
        startConnector: curveStartConn,
        endConnector: curveEndConn,
        shapeConfirmed: true,
      };
    }

    return {
      shape: 'bent',
      arms: s.parts.map((p) => p.length),
      angle: s.angle ?? 90,
      startConnector: curveStartConn,
      endConnector: curveEndConn,
      shapeConfirmed: true,
    };
  }
  return {
    shape: 'straight',
    angle: s.angle,
    startConnector: idx > 1,
    endConnector: idx < shipInSections,
  };
}

/** Numeric section index from its label: "S12" -> 12; falls back to 1. */
export function sectionIndexFromLabel(label: string): number {
  const m = (label || '').match(/\d+/);
  return m ? parseInt(m[0], 10) : 1;
}

/** True when a cell is a bend / curve / ring rather than a straight run. */
export function isBentCellShape(cell: SectionCell): boolean {
  return Boolean(
    cell.shape === 'bent' ||
    cell.shape === 'curved' ||
    cell.shape === 'mixed' ||
    cell.shape === 'ring' ||
    (cell.arms && cell.arms.length >= 2) ||
    (cell.parts && cell.parts.length >= 2) ||
    (cell.radius && cell.radius > 0) ||
    (cell.segments && cell.segments.length > 0)
  );
}

/** True when the drawing contains at least one straight section. */
export function hasStraightSection(cells: SectionCell[]): boolean {
  return cells.some((c) => !isBentCellShape(c));
}

/**
 * Connector allowance (mm) for the joints between consecutive sections of one
 * drawing. Each joint is counted once. When a drawing mixes straight and
 * bent/curved sections the joint is carried by the straight section, because an
 * EC connector is always placed in the straight run, never inside a bend.
 * Bent-only joints are left to the bent plan (it already extends the path by
 * its end connectors).
 */
export function computeSectionJointAllowanceMm(
  cells: SectionCell[],
  jointMm: number = 60,
): Map<string, number> {
  const result = new Map<string, number>();
  if (!(jointMm > 0) || cells.length < 2) return result;

  const byDrawing = new Map<string, SectionCell[]>();
  for (const c of cells) {
    const list = byDrawing.get(c.drawingId) || [];
    list.push(c);
    byDrawing.set(c.drawingId, list);
  }

  for (const drawingCells of byDrawing.values()) {
    const ordered = [...drawingCells].sort(
      (a, b) => sectionIndexFromLabel(a.label) - sectionIndexFromLabel(b.label),
    );

    // A plus/cross formation joins its arms at the centre with a mitre and no
    // connector. The parser marks those cells, so they carry no joint.
    const carriesNoConnector = (c: SectionCell) => /no\s+connector/i.test(c.partsNote ?? '');

    for (let i = 0; i < ordered.length - 1; i++) {
      const left = ordered[i]!;
      const right = ordered[i + 1]!;
      if (carriesNoConnector(left) || carriesNoConnector(right)) continue;
      // The connector always sits in a straight run. Prefer the upstream
      // straight section; if only the downstream one is straight, it carries
      // the joint. Two curve sections keep the joint inside their own plan.
      const leftStraight = !isBentCellShape(left);
      const rightStraight = !isBentCellShape(right);

      let carrier: SectionCell | null = null;
      if (leftStraight) carrier = left;
      else if (rightStraight) carrier = right;
      if (!carrier) continue;

      result.set(carrier.id, (result.get(carrier.id) || 0) + jointMm);
    }
  }

  return result;
}

/** Generate cells for a drawing from parser output sections. */
export function createCellsFromParsed(
  drawing: Drawing,
  sections: ParsedSection[],
): SectionCell[] {
  const primaryArea = drawing.areas[0]?.name || '';
  return sections.map((s) => {
    const shapeProps = determineCellShapeAndProps(drawing, s, sections);

    return {
      id: uuid(),
      drawingId: drawing.id,
      label: s.label,
      length: s.length,
      parts: s.parts,
      partsNote: s.partsNote,
      readingReport: s.readingReport,
      totalQty: drawing.qty,
      remainingQty: drawing.qty,
      height: drawing.height,
      confidence: s.confidence,
      type: drawing.type || '-',
      area: primaryArea,
      ...shapeProps,
    };
  });
}

/**
 * Generate cells for a drawing from manual or partial section definitions.
 */
export function createCellsForDrawing(
  drawing: Drawing,
  sections: Array<{ label: string; length?: number | string }>,
): SectionCell[] {
  const primaryArea = drawing.areas[0]?.name || '';
  return sections.map((s) => ({
    id: uuid(),
    drawingId: drawing.id,
    label: s.label,
    length: typeof s.length === 'number' ? s.length : Number(s.length) || 0,
    parts: [],
    partsNote: '',
    totalQty: drawing.qty,
    remainingQty: drawing.qty,
    height: drawing.height,
    confidence: 'high',
    type: drawing.type || '-',
    area: primaryArea,
  }));
}


/**
 * Generate cells from drawing when sections data isn't available
 * (e.g. manual entry: user specifies sectionsCount but not details).
 */
export function createDefaultCells(drawing: Drawing): SectionCell[] {
  const cells: SectionCell[] = [];
  const primaryArea = drawing.areas[0]?.name || '';
  for (let i = 1; i <= drawing.sectionsCount; i++) {
    cells.push({
      id: uuid(),
      drawingId: drawing.id,
      label: `S${i}`,
      length: 0,
      parts: [],
      partsNote: '',
      totalQty: drawing.qty,
      remainingQty: drawing.qty,
      height: drawing.height,
      confidence: 'low',
      type: drawing.type || '-',
      area: primaryArea,
    });
  }
  return cells;
}

/** Update a cell field. Returns new cell. */
export function updateCellField<K extends keyof SectionCell>(
  cell: SectionCell,
  field: K,
  value: SectionCell[K],
): SectionCell {
  return { ...cell, [field]: value };
}

/** Add a new section cell to a drawing. */
export function addCellToDrawing(
  drawing: Drawing,
  label?: string,
  length?: number,
): SectionCell {
  return {
    id: uuid(),
    drawingId: drawing.id,
    label: label?.trim() || `S${drawing.sectionsCount + 1}`,
    length: length ?? 0,
    parts: [],
    partsNote: '',
    totalQty: drawing.qty,
    remainingQty: drawing.qty,
    height: drawing.height,
    confidence: 'low',
    type: drawing.type || '-',
    area: drawing.areas[0]?.name || '',
  };
}

/** Decrement a cell's remaining qty when packed into a box. */
export function decrementCellQty(cell: SectionCell, qty = 1): SectionCell {
  if (qty < 1) throw new Error('Decrement must be at least 1');
  if (cell.remainingQty < qty) {
    throw new Error(`Cannot pack ${qty} units from ${cell.label}: only ${cell.remainingQty} remaining`);
  }
  return { ...cell, remainingQty: cell.remainingQty - qty };
}

/** Increment a cell's remaining qty when unpacked from a box. */
export function incrementCellQty(cell: SectionCell, qty = 1): SectionCell {
  if (qty < 1) throw new Error('Increment must be at least 1');
  const next = cell.remainingQty + qty;
  if (next > cell.totalQty) {
    throw new Error(`Cannot return ${qty} units to ${cell.label}: would exceed total ${cell.totalQty}`);
  }
  return { ...cell, remainingQty: next };
}

/** Returns true when every unit of a section cell has been packed. */
export function isCellFullyPacked(cell: SectionCell): boolean {
  return cell.remainingQty === 0;
}

/** Total remaining unpacked units across a list of cells. */
export function totalRemainingUnits(cells: SectionCell[]): number {
  return cells.reduce((sum, c) => sum + c.remainingQty, 0);
}

/** Total units across a list of cells. */
export function totalUnits(cells: SectionCell[]): number {
  return cells.reduce((sum, c) => sum + c.totalQty, 0);
}

/** Returns cells belonging to a single drawing. */
export function cellsForDrawing(cells: SectionCell[], drawingId: string): SectionCell[] {
  return cells.filter((c) => c.drawingId === drawingId);
}

/**
 * Preserves packed quantities and cell IDs for existing sections.
 * Adds new cells for newly added sections.
 */
export function updateCellsInPlace(
  existingCells: SectionCell[],
  drawing: Drawing,
  parsedSections: ParsedSection[],
): SectionCell[] {
  const cells = [...existingCells];
  const primaryArea = drawing.areas[0]?.name || '';

  for (const s of parsedSections) {
    const existingIndex = cells.findIndex(
      (c) => c.drawingId === drawing.id && c.label.toLowerCase() === s.label.toLowerCase(),
    );

    const shapeProps = determineCellShapeAndProps(drawing, s, parsedSections);

    if (existingIndex >= 0) {
      const existingCell = cells[existingIndex]!;
      cells[existingIndex] = {
        ...existingCell,
        length: s.length || existingCell.length,
        parts: s.parts.length > 0 ? s.parts : existingCell.parts,
        partsNote: s.partsNote || existingCell.partsNote,
        height: drawing.height ?? existingCell.height,
        confidence: s.confidence,
        type: drawing.type || existingCell.type,
        shape: shapeProps.shape || existingCell.shape,
        arms: shapeProps.arms ?? existingCell.arms,
        angle: shapeProps.angle ?? existingCell.angle,
        radius: shapeProps.radius ?? existingCell.radius,
        arcLength: shapeProps.arcLength ?? existingCell.arcLength,
        startConnector: shapeProps.startConnector ?? existingCell.startConnector,
        endConnector: shapeProps.endConnector ?? existingCell.endConnector,
        shapeConfirmed: shapeProps.shapeConfirmed ?? existingCell.shapeConfirmed,
      };
    } else {
      cells.push({
        id: uuid(),
        drawingId: drawing.id,
        label: s.label,
        length: s.length,
        parts: s.parts,
        partsNote: s.partsNote,
        totalQty: drawing.qty,
        remainingQty: drawing.qty,
        height: drawing.height,
        confidence: s.confidence,
        type: drawing.type || '-',
        area: primaryArea,
        ...shapeProps,
      });
    }
  }

  return cells;
}

