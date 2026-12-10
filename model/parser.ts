/**
 * PDF text parser for production drawing pages.
 * Extracts structured data from vector-PDF text content.
 * No OCR – only works with text-layer PDFs.
 */

import type { AreaEntry } from './types';

export interface LegacyParsedDrawing {
  drawingNo: string;
  rev: string;
  productName: string;
  type: string;
  leadCode: string;
  client: string;
  qty: number | null;
  sectionsCount: number | null;
  sections: Array<{ label: string; length?: string }>;
  areas: AreaEntry[];
  unparsedFields: string[];
  rawText: string;
}

/**
 * Check whether a page's text is likely a drawing page.
 * Skip pages lacking both "Qty" and "Ship in Sections".
 */
export function isDrawingPage(text: string): boolean {
  const lower = text.toLowerCase();
  return lower.includes('qty') || lower.includes('section');
}

/**
 * Parse drawing number from text.
 * Pattern: "DRW NO." followed by digits-productcode.
 * Ignores stray leading digit (e.g. "2 6593-..." → "6593").
 */
export function parseDrawingNo(text: string): string {
  // Try "DRW NO." pattern first
  const drwMatch = text.match(/DRW\s*NO\.?\s*[-–:]?\s*(?:Product\s*Code\s*[-–:]?\s*)?(\d?\s*)?(\d{4,})\s*[-–]\s*(\S+)/i);
  if (drwMatch) {
    return `${drwMatch[2]}-${drwMatch[3]}`;
  }

  // Fallback: look for number-product pattern
  const fallback = text.match(/\b(\d{4,})\s*[-–]\s*([A-Z0-9]+)/i);
  if (fallback) {
    return `${fallback[1]}-${fallback[2]}`;
  }

  return '';
}

/** Parse just the numeric part of the drawing number (e.g. "6593" from "6593-LPLR1CT"). */
export function parseDrawingNoNumeric(drawingNo: string): string {
  const match = drawingNo.match(/^(\d+)/);
  return match && match[1] ? match[1] : drawingNo;
}

/** Parse revision from text. */
export function parseRev(text: string): string {
  const match = text.match(/\bRev\.?\s*[:=]?\s*([A-Z0-9]+)/i);
  return match ? match[1]! : '';
}

/** Parse product name from text. */
export function parseProductName(text: string): string {
  // Try to extract from DRW NO pattern (the part after the dash)
  const match = text.match(/DRW\s*NO\.?\s*[-–:]?\s*(?:Product\s*Code\s*[-–:]?\s*)?\d?\s*\d{4,}\s*[-–]\s*(\S+)/i);
  return match ? match[1]! : '';
}

/** Parse quantity from text. */
export function parseQty(text: string): number | null {
  // Look for "Qty" or "Quantity" followed by a number
  const match = text.match(/\bQty\.?\s*[:=]?\s*(\d+)/i);
  if (match) return parseInt(match[1]!, 10);

  const match2 = text.match(/\bQuantity\s*[:=]?\s*(\d+)/i);
  if (match2) return parseInt(match2[1]!, 10);

  return null;
}

/** Parse sections count from "Ship in Sections" or "Sections" text. */
export function parseSectionsCount(text: string): number | null {
  const match = text.match(/Ship\s+in\s+(\d+)\s+Section/i);
  if (match) return parseInt(match[1]!, 10);

  const match2 = text.match(/(\d+)\s+Section/i);
  if (match2) return parseInt(match2[1]!, 10);

  return null;
}

/** Parse section details (label + length) from text. */
export function parseSections(
  text: string,
  count: number | null,
): Array<{ label: string; length: string }> {
  const sections: Array<{ label: string; length: string }> = [];

  // Look for patterns like "S1 2003" or "Section 1: 2003" or "S2 437+469"
  const sectionRegex = /\bS(?:ection)?\s*(\d+)\s*[:=]?\s*([\d+]+(?:\s*\+\s*\d+)*)/gi;
  let match: RegExpExecArray | null;
  while ((match = sectionRegex.exec(text)) !== null) {
    const label = `S${match[1]}`;
    const length = match[2]!.replace(/\s/g, '');
    // Don't add duplicate sections
    if (!sections.some((s) => s.label === label)) {
      sections.push({ label, length });
    }
  }

  // If we found fewer sections than expected, pad with empty ones
  if (count !== null && sections.length < count) {
    for (let i = sections.length + 1; i <= count; i++) {
      if (!sections.some((s) => s.label === `S${i}`)) {
        sections.push({ label: `S${i}`, length: '' });
      }
    }
  }

  return sections.sort((a, b) => {
    const aNum = parseInt(a.label.slice(1), 10);
    const bNum = parseInt(b.label.slice(1), 10);
    return aNum - bNum;
  });
}

/** Parse area table rows from text. */
export function parseAreas(text: string): AreaEntry[] {
  const areas: AreaEntry[] = [];

  // Pattern: "Area Name x N" or "Area Name × N" or "Area\tQty" rows
  const areaRegex = /([A-Za-z][A-Za-z\s]*?\d*)\s*[x×]\s*(\d+)/gi;
  let match: RegExpExecArray | null;
  while ((match = areaRegex.exec(text)) !== null) {
    const name = match[1]!.trim();
    const qty = parseInt(match[2]!, 10);
    if (name && qty > 0) {
      areas.push({ name, qty });
    }
  }

  return areas;
}

/** Parse lead code from text. */
export function parseLeadCode(text: string): string {
  const match = text.match(/\bLead\s*Code\s*[:=]?\s*(\S+)/i);
  return match ? match[1]! : '';
}

/** Parse client name from text. */
export function parseClient(text: string): string {
  const match = text.match(/\bClient\s*[:=]?\s*(.+?)(?:\n|$)/i);
  return match ? match[1]!.trim() : '';
}

/**
 * Parse a single page's text content into a ParsedDrawing.
 * Unparsed fields are tracked so the UI can highlight them.
 */
export function parsePage(text: string): LegacyParsedDrawing {
  const unparsedFields: string[] = [];

  const drawingNo = parseDrawingNo(text);
  if (!drawingNo) unparsedFields.push('drawingNo');

  const rev = parseRev(text);
  if (!rev) unparsedFields.push('rev');

  const productName = parseProductName(text);
  if (!productName) unparsedFields.push('productName');

  const qty = parseQty(text);
  if (qty === null) unparsedFields.push('qty');

  const sectionsCount = parseSectionsCount(text);
  if (sectionsCount === null) unparsedFields.push('sectionsCount');

  const sections = parseSections(text, sectionsCount);
  const areas = parseAreas(text);
  if (areas.length === 0) unparsedFields.push('areas');

  const leadCode = parseLeadCode(text);
  if (!leadCode) unparsedFields.push('leadCode');

  const client = parseClient(text);
  if (!client) unparsedFields.push('client');

  return {
    drawingNo,
    rev,
    productName,
    type: '',
    leadCode,
    client,
    qty,
    sectionsCount,
    sections,
    areas,
    unparsedFields,
    rawText: text,
  };
}