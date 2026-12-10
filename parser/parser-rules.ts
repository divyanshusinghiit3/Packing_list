/**
 * Config-driven parser rules.
 * All label words, patterns, thresholds and synonyms live here.
 * Adding a new label style is a config change, not a code rewrite.
 */

import parserLabelsConfig from '../config/parser-labels.json';

/* ── Field label synonyms ──────────────────────────────────────── */

export const FIELD_LABELS = parserLabelsConfig.fieldLabels;

/* ── Section-cut label patterns ────────────────────────────────── */

/** Patterns that identify a section-cut label. Order matters: first match wins. */
export const SECTION_CUT_PATTERNS = [
  // "2522 Ceiling Cutting EC-2" or "1543 EC-1, S1"
  /(\d{3,5})\s*(?:mm)?\s*(?:Ceiling\s*Cutting|Cutting|Extrusion\s*cut|Cut)?\s*EC[-\s]?(\d+)(?:[,\s]+S(\d+))?/i,
  // "EC-2 Ceiling Cutting 2522" or "EC-2 2522" or "EC-2: 2522"
  /EC[-\s]?(\d+)(?:[,\s]+S(\d+))?\s*(?:Ceiling\s*Cutting|Cutting|Extrusion\s*cut|Cut)?\s*[:\s-]*(\d{3,5})\s*(?:mm)?/i,
  // "S1, EC-1: 1543" or "S2 EC-2 2522"
  /S(\d+)[,\s]+EC[-\s]?(\d+)[:\s-]*(\d{3,5})/i,
  // "S1: 1543 (EC-1)" or "S2: 2522"
  /S(\d+)[:\s-]*(\d{3,5})\s*(?:mm)?\s*(?:\(?EC[-\s]?(\d+)\)?)?/i,
  // "EC 1" or "EC-1" standalone
  /EC[-\s]?(\d+)/i,
  // "Extrusion cut 1" or "Extrusion Cut 1"
  /Extrusion\s+[Cc]ut\s+(\d+)/i,
  // Standalone "EC" with nearby number
  /(\d{3,5})\s+EC\b/i,
] as const;

/** Fallback cut patterns when no EC labels found */
export const FALLBACK_CUT_PATTERNS = [
  /(\d{3,5})\s+LC[-\s]?(\d+)?/i,   // LC (Lid Cutting)
  /(\d{3,5})\s+DC[-\s]?(\d+)?/i,   // DC (Diffuser Cutting)
  /(\d{3,5})\s+HC[-\s]?(\d+)?/i,   // HC (Heatsink Cutting)
] as const;

/** Section tag pattern: S1, S2, etc. */
export const SECTION_TAG_PATTERN = /\bS(\d+)\b/;

/* ── Diameter / ring symbols ───────────────────────────────────── */

export const DIAMETER_SYMBOLS = ['Ø', 'ø', '⌀', 'dia', 'Dia', 'DIA'] as const;

/* ── Tolerance pattern ─────────────────────────────────────────── */

/** "885 ±10" → length is 885, not 10 */
export const TOLERANCE_PATTERN = /(\d{3,5})\s*[±]\s*\d+/;

/* ── Area/Floor table ──────────────────────────────────────────── */

export const AREA_TABLE_HEADERS = ['Floor', 'Area', 'Qty'] as const;

/* ── Revision table ────────────────────────────────────────────── */

export const REVISION_TABLE_HEADERS = ['Revision', 'Date', 'Amendment'] as const;

/* ── Page classification ───────────────────────────────────────── */

export const NON_DRAWING_MARKERS = {
  approval: ['Production Drawing approval', 'Production Drawing Approval'],
  tolerance: ['General Tolerance Chart', 'General Tolerance', 'Tolerance Chart'],
} as const;

/* ── Spatial thresholds (in PDF coordinate units) ──────────────── */

export const SPATIAL = {
  /** Max distance for pairing a section label with its nearest length number */
  maxSectionPairDistance: 350,
  /** Max distance for pairing a section label with its nearest Sx tag */
  maxSectionTagDistance: 350,
  /** Max y-distance for "same line" items */
  sameLineYTolerance: 18,
  /** Title block top boundary (items below this y are in the title block) */
  titleBlockMaxY: 530,
  /** Top header area (Type, Qty, Product Code) */
  topHeaderMinY: 2200,
  /** Right side boundary for area/revision tables */
  rightPanelMinX: 2300,
  /** X threshold for "right 30% of page" (for height detection) */
  rightThirtyPercentX: 2800,
  /** Area table approximate Y range */
  areaTableMinY: 700,
  areaTableMaxY: 800,
  /** Revision table approximate Y range (header) */
  revisionTableMinY: 630,
  revisionTableMaxY: 700,
} as const;

/** Proportional spatial bounds that adapt to any PDF page dimensions (A4, A3, etc.) */
export function getPageThresholds(page: { pageWidth: number; pageHeight: number }) {
  const h = page.pageHeight || 800;
  const w = page.pageWidth || 1200;
  const isHighDpi = h > 1800;
  return {
    topHeaderMinY: isHighDpi ? 2200 : h * 0.70,
    titleBlockMaxY: isHighDpi ? 530 : h * 0.25,
    drawingAreaMinY: isHighDpi ? 530 : h * 0.10,
    drawingAreaMaxX: isHighDpi ? Math.max(2800, w * 0.98) : w * 0.98,
    rightPanelMinX: isHighDpi ? 2300 : w * 0.65,
    rightThirtyPercentX: isHighDpi ? 2800 : w * 0.70,
  };
}

/* ── Confidence levels ─────────────────────────────────────────── */

export type Confidence = 'high' | 'medium' | 'low';

export interface FieldResult<T> {
  value: T;
  confidence: Confidence;
  source: string;
}

/* ── Notes legend (for diagnostics) ────────────────────────────── */

export const NOTES_LEGEND: Record<string, string> = {
  'EC': 'Extrusion cutting',
  'HC': 'Heatsink cutting',
  'DC': 'Diffuser cutting',
  'LC': 'Lid Cutting',
  'SD': 'Standoff Distance',
  'PF': 'Powerfeed',
} as const;
