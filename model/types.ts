/**
 * Core data model types.
 * These are the shapes used throughout the app – model functions,
 * store, and components all reference these types.
 */

import type { Confidence } from '../parser/parser-rules';

export interface LocationEntry {
  id: string;
  type: string;
  floor: string;
  zone: string;
  area: string;
  qty: number | null;
  lightNo?: string;
  unitNumbers?: number[];
  status?: 'verified' | 'check' | 'user_confirmed';
  aiCheckStatus?: string;
  raw?: {
    type?: string;
    floor?: string;
    zone?: string;
    area?: string;
    qty?: string;
  } | string;
  engineB?: {
    type?: string;
    floor?: string;
    zone?: string;
    area?: string;
    qty?: number | null;
  };
  bbox?: {
    x: number;
    y: number;
    width: number;
    height: number;
    pageNumber?: number;
  };
}

export interface AreaEntry {
  name: string;
  qty: number;
  floor?: string;
  zone?: string;
  area?: string;
  /** Per-row light type (e.g. "LK01", "Shelf Light") — from table Type column or header Type */
  type?: string;
  /** Original un-normalised text for diagnostics */
  raw?: {
    floor?: string;
    zone?: string;
    area?: string;
    type?: string;
  };
}

export interface RevisionEntry {
  rev: string;
  date: string;
  amendment: string;
}

export interface ParserWarningEntry {
  type: string;
  message: string;
  severity: 'info' | 'warning' | 'error';
}

export interface PageAuditEntry {
  pageNumber: number;
  pageType: 'drawing' | 'rcp' | 'approval' | 'tolerance' | 'unknown';
  drawingNo: string | null;
  summary: string;
  merged: boolean;
  hasText: boolean;
  tablesFound?: number;
  sectionsFound?: number;
  declaredSections?: number | null;
  locationRows?: number;
  flags?: string[];
}

export interface Drawing {
  id: string;
  drawingNo: string;
  /** Job card number */
  job?: string;
  rev: string;
  productCode: string;
  productName: string;
  type: string;
  leadCode: string;
  client: string;
  date: string;
  qty: number;
  sectionsCount: number;
  areas: AreaEntry[];
  locations: LocationEntry[];
  /** Height of the fixture profile in mm */
  height: number | null;
  /** Overall fixture lengths */
  overallLengths: number[];
  /** RCP (ceiling) lengths */
  rcpLengths: number[];
  /** End cap size in mm */
  endCapSize: number | null;
  /** Whether this is a ring/circular fixture */
  isRing: boolean;
  /** Section table lists ARC LENGTH (developed lengths of a bent/serpentine run) */
  sectionsAreArcLengths?: boolean;
  /** Circle/ring diameter in mm */
  diameter?: number | null;
  /** Latest amendment note from revision table */
  amendmentNote: string;
  /** Full revision history */
  revisionHistory: RevisionEntry[];
  /** Parser warnings */
  warnings: ParserWarningEntry[];
  /** Field confidence scores for diagnostics */
  fieldConfidence: Record<string, { confidence: Confidence; source: string }>;
  /** Source page numbers */
  pageNumbers: number[];
  /** Whether this drawing was merged from multiple pages */
  merged: boolean;
  /** Whether continuation sheets had a revision disagreement */
  revDisagreement?: boolean;
  imageUrl?: string;
  previewUrl?: string;
  driverSpec?: string;
  suspensionCallout?: string;
}

export interface SectionPart {
  ecNumber: number;
  length: number;
}

export interface Segment {
  type: 'line' | 'arc' | 'sharp';
  length: number;           // mm (0 for sharp joint)
  direction?: number;       // 0-180 deg for line
  radius?: number;          // mm for arc
  sweepAngleDeg?: number;   // degrees for arc (typically 90)
  sweepRad?: number;        // radians for arc
  interiorAngle?: number;   // 0-180 deg for sharp joint
  turn?: number;            // 180 - interiorAngle
}

export interface ReadingReportRow {
  ecNumber: number;
  value: number;
  sNumber: string;
  rotation: number;
  pageNumber: number;
  sourceText: string;
  confidence: 'verified' | 'check';
}

export interface SectionCell {
  id: string;
  drawingId: string;
  label: string;         // S1, S2, S3, ...
  length: number;        // Total section length in mm
  parts: SectionPart[];  // Individual EC parts
  partsNote: string;     // e.g. "EC-2 437 + EC-3 469"
  totalQty: number;
  remainingQty: number;
  height: number | null;
  confidence: Confidence;
  type?: string;
  area?: string;
  shape?: 'straight' | 'bent' | 'curved' | 'mixed' | 'ring' | 'bent?';
  segments?: Segment[];
  arms?: number[];
  angle?: number;
  radius?: number;
  arcLength?: number;
  sweepAngleDeg?: number;
  variant?: string;
  startConnector?: boolean;
  endConnector?: boolean;
  shapeConfirmed?: boolean;
  jointCode?: string;
  readingReport?: ReadingReportRow[];
}

export interface BoxLine {
  cellId: string;
  locationId?: string | null;
  lightNo?: string;
  qty: number;
  areas: string[];
  /** Per-item remark */
  remark?: string;
}

export interface BoxDims {
  l: number;
  w: number;
  h: number;
  unit: string;
}

export interface Box {
  id: string;
  origNo?: number;
  name: string;
  dims?: BoxDims;
  lines: BoxLine[];
  boxType?: 'straight' | 'flat';
  lanesUsed?: number;
  laneDescriptions?: string[];
  /** Per-lane real profile envelope (mm), in the same order as laneDescriptions. */
  laneProfiles?: Array<{ widthMm: number; heightMm: number }>;
  fillPct?: number;
  isMixedDownlight?: boolean;
  geometryPacked?: boolean;
  dimsManual?: boolean;
  weight?: number;
  note?: string;
  accessories?: string;
  accessoriesWarning?: boolean;
  isComplete?: boolean;
}

export interface Pallet {
  id: string;
  name: string;
  l?: number | string;
  b?: number | string;
  h?: number | string;
  weight?: number | string;
  remarks?: string;
  boxIds: string[];
}

/** A snapshot of the entire packing list for persistence */
export interface PackingList {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  drawings: Drawing[];
  cells: SectionCell[];
  boxes: Box[];
  pageAudit: PageAuditEntry[];
  jobInfo: {
    client: string;
    leadCode: string;
  };
}

export interface ConflictInfo {
  existing: Drawing;
  incoming: import('../parser/parse-pdf').ParsedDrawing;
}

export type { ParsedDrawing } from '../parser/parse-pdf';