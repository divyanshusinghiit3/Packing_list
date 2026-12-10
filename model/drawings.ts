/**
 * Drawing-related pure functions.
 */

import { v4 as uuid } from 'uuid';
import type { Drawing } from './types';
import type { ParsedDrawing } from '../parser/parse-pdf';
import { assignLightNumbers } from './locations';

/** Create a Drawing from parser output, generating a new id. */
export function createDrawingFromParsed(parsed: ParsedDrawing): Drawing {
  return {
    id: uuid(),
    drawingNo: parsed.drawingNo.trim(),
    rev: parsed.rev.trim(),
    productCode: parsed.productCode.trim(),
    productName: parsed.productName.trim(),
    type: parsed.type.trim(),
    leadCode: parsed.leadCode.trim(),
    client: parsed.client.trim(),
    date: parsed.date.trim(),
    qty: parsed.qty ?? 0,
    sectionsCount: (parsed.sections && parsed.sections.length > 0)
      ? parsed.sections.length
      : (parsed.declaredSectionCount ?? 1),
    areas: parsed.areas,
    locations: assignLightNumbers(
      parsed.locations && parsed.locations.length > 0
        ? parsed.locations
        : (parsed.areas && parsed.areas.length > 0)
          ? parsed.areas.map(a => ({
              id: uuid(),
              type: a.type || parsed.type || '',
              floor: a.floor || '',
              zone: a.zone || '',
              area: a.area || a.name || '',
              qty: a.qty ?? null,
              raw: a.raw,
            }))
          : [
              {
                id: uuid(),
                type: parsed.type || '-',
                floor: '-',
                zone: '-',
                area: '-',
                qty: (parsed.qty !== null && parsed.qty !== undefined && parsed.qty > 0) ? parsed.qty : 1,
                status: 'verified',
              },
            ]
    ),
    height: parsed.height,
    overallLengths: parsed.overallLengths,
    rcpLengths: parsed.rcpLengths,
    endCapSize: parsed.endCapSize,
    isRing: parsed.isRing,
    sectionsAreArcLengths: parsed.sectionsAreArcLengths,
    diameter: parsed.diameter ?? (parsed.isRing && parsed.overallLengths.length > 0 ? parsed.overallLengths[0] : null),
    amendmentNote: parsed.amendmentNote,
    revisionHistory: parsed.revisionHistory,
    warnings: parsed.warnings.map(w => ({
      type: w.type,
      message: w.message,
      severity: w.severity,
    })),
    fieldConfidence: parsed.fieldConfidence,
    pageNumbers: parsed.pageNumbers,
    merged: parsed.merged,
    revDisagreement: parsed.revDisagreement,
    driverSpec: parsed.driverSpec,
    suspensionCallout: parsed.suspensionCallout,
  };
}

/** Alias for backward compatibility */
export const createDrawing = createDrawingFromParsed;

/** Normalise a drawing number for comparison (trim + lowercase). */
export function normaliseDrawingNo(drawingNo: string): string {
  return drawingNo.trim().toLowerCase();
}

/** Check if a drawing number already exists in the list (case-insensitive, trimmed). */
export function isDuplicateDrawingNo(
  drawingNo: string,
  existingDrawings: Drawing[],
  excludeId?: string,
): boolean {
  const norm = normaliseDrawingNo(drawingNo);
  return existingDrawings.some(
    (d) => d.id !== excludeId && normaliseDrawingNo(d.drawingNo) === norm,
  );
}

/** Find a drawing by normalised drawing number. */
export function findDrawingByNo(
  drawingNo: string,
  drawings: Drawing[],
): Drawing | undefined {
  const norm = normaliseDrawingNo(drawingNo);
  return drawings.find((d) => normaliseDrawingNo(d.drawingNo) === norm);
}

/** Update a specific field on a drawing, returning a new Drawing. */
export function updateDrawingField<K extends keyof Drawing>(
  drawing: Drawing,
  field: K,
  value: Drawing[K],
): Drawing {
  return { ...drawing, [field]: value };
}

/** Create a blank drawing for manual entry. */
export function createBlankDrawing(): Drawing {
  return {
    id: uuid(),
    drawingNo: '',
    rev: '',
    productCode: '',
    productName: '',
    type: '',
    leadCode: '',
    client: '',
    date: '',
    qty: 0,
    sectionsCount: 0,
    areas: [],
    locations: [],
    height: null,
    overallLengths: [],
    rcpLengths: [],
    endCapSize: null,
    isRing: false,
    amendmentNote: '',
    revisionHistory: [],
    warnings: [],
    fieldConfidence: {},
    pageNumbers: [],
    merged: false,
  };
}

/** Create a custom drawing with explicit fields. */
export function createCustomDrawing(params: {
  drawingNo: string;
  rev?: string;
  productName?: string;
  type?: string;
  leadCode?: string;
  client?: string;
  qty: number;
  sectionsCount?: number;
  areas?: Array<{ name: string; qty: number }>;
  imageUrl?: string;
}): Drawing {
  return {
    ...createBlankDrawing(),
    drawingNo: params.drawingNo.trim(),
    rev: (params.rev || '').trim(),
    productName: (params.productName || '').trim(),
    type: (params.type || '-').trim(),
    leadCode: (params.leadCode || '').trim(),
    client: (params.client || '').trim(),
    qty: Math.max(1, params.qty),
    sectionsCount: params.sectionsCount || 1,
    areas: params.areas && params.areas.length > 0 ? params.areas : [{ name: '-', qty: Math.max(1, params.qty) }],
    imageUrl: params.imageUrl,
  };
}

/**
 * Update-in-place: merge new parsed data into an existing drawing
 * WITHOUT erasing anything already packed.
 */
export function updateDrawingInPlace(
  existing: Drawing,
  parsed: ParsedDrawing,
): Drawing {
  return {
    ...existing,
    rev: parsed.rev.trim() || existing.rev,
    productCode: parsed.productCode.trim() || existing.productCode,
    productName: parsed.productName.trim() || existing.productName,
    type: parsed.type.trim() || existing.type,
    leadCode: parsed.leadCode.trim() || existing.leadCode,
    client: parsed.client.trim() || existing.client,
    date: parsed.date.trim() || existing.date,
    qty: parsed.qty || existing.qty,
    sectionsCount: (parsed.sections && parsed.sections.length > 0)
      ? parsed.sections.length
      : ((parsed.declaredSectionCount ?? existing.sectionsCount) || 1),
    areas: parsed.areas.length > 0 ? parsed.areas : existing.areas,
    locations: assignLightNumbers(
      (parsed.locations && parsed.locations.length > 0)
        ? parsed.locations
        : (existing.locations && existing.locations.length > 0 ? existing.locations : [])
    ),
    height: parsed.height ?? existing.height,
    overallLengths: parsed.overallLengths.length > 0 ? parsed.overallLengths : existing.overallLengths,
    rcpLengths: parsed.rcpLengths.length > 0 ? parsed.rcpLengths : existing.rcpLengths,
    endCapSize: parsed.endCapSize ?? existing.endCapSize,
    isRing: parsed.isRing,
    sectionsAreArcLengths: parsed.sectionsAreArcLengths ?? existing.sectionsAreArcLengths,
    amendmentNote: parsed.amendmentNote || existing.amendmentNote,
    revisionHistory: parsed.revisionHistory.length > 0 ? parsed.revisionHistory : existing.revisionHistory,
    warnings: parsed.warnings.map(w => ({
      type: w.type,
      message: w.message,
      severity: w.severity,
    })),
    fieldConfidence: parsed.fieldConfidence,
    pageNumbers: parsed.pageNumbers,
    merged: parsed.merged,
  };
}