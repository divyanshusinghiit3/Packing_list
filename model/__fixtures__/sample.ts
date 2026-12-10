/**
 * Test fixture data – embedded, never read from disk.
 * leadCode "2151", client "Mr. Sanjeevbhai-Rajhans cornello", product "LPLR1CT", rev "A"
 *
 * 5 drawings, 8 cells, 17 total units.
 */

import type { Drawing, SectionCell } from '../types';

const LEAD_CODE = '2151';
const CLIENT = 'Mr. Sanjeevbhai-Rajhans cornello';
const PRODUCT = 'LPLR1CT';
const REV = 'A';
const TYPE = '';

export const FIXTURE_EXPECTED = {
  drawingCount: 5,
  cellCount: 10,
  totalUnits: 17,
};

const DEFAULT_DRAWING_FIELDS = {
  productCode: '',
  date: '',
  height: null as number | null,
  overallLengths: [] as number[],
  rcpLengths: [] as number[],
  endCapSize: null as number | null,
  isRing: false,
  amendmentNote: '',
  revisionHistory: [] as import('../types').RevisionEntry[],
  warnings: [] as import('../types').ParserWarningEntry[],
  fieldConfidence: {} as Record<string, { confidence: import('../../parser/parser-rules').Confidence; source: string }>,
  pageNumbers: [] as number[],
  merged: false,
  locations: [] as import('../types').LocationEntry[],
};

const DEFAULT_CELL_FIELDS = {
  parts: [] as Array<{ ecNumber: number; length: number }>,
  partsNote: '',
  height: null as number | null,
  confidence: 'high' as const,
};

/* ── Drawings ──────────────────────────────────────────────────── */

export const FIXTURE_DRAWINGS: Drawing[] = [
  {
    id: 'fix-draw-6593',
    drawingNo: '6593',
    rev: REV,
    productName: PRODUCT,
    type: TYPE,
    leadCode: LEAD_CODE,
    client: CLIENT,
    qty: 2,
    sectionsCount: 2,
    areas: [{ name: 'Living Room', qty: 2 }],
    ...DEFAULT_DRAWING_FIELDS,
  },
  {
    id: 'fix-draw-6594',
    drawingNo: '6594',
    rev: REV,
    productName: PRODUCT,
    type: TYPE,
    leadCode: LEAD_CODE,
    client: CLIENT,
    qty: 2,
    sectionsCount: 3,
    areas: [
      { name: 'Bedroom 1', qty: 1 },
      { name: 'Bedroom 2', qty: 1 },
    ],
    ...DEFAULT_DRAWING_FIELDS,
  },
  {
    id: 'fix-draw-6595',
    drawingNo: '6595',
    rev: REV,
    productName: PRODUCT,
    type: TYPE,
    leadCode: LEAD_CODE,
    client: CLIENT,
    qty: 3,
    sectionsCount: 1,
    areas: [
      { name: 'Bedroom 3', qty: 1 },
      { name: 'Kitchen', qty: 2 },
    ],
    ...DEFAULT_DRAWING_FIELDS,
  },
  {
    id: 'fix-draw-6596',
    drawingNo: '6596',
    rev: REV,
    productName: PRODUCT,
    type: TYPE,
    leadCode: LEAD_CODE,
    client: CLIENT,
    qty: 1,
    sectionsCount: 3,
    areas: [{ name: 'Bedroom 4', qty: 1 }],
    ...DEFAULT_DRAWING_FIELDS,
  },
  {
    id: 'fix-draw-6597',
    drawingNo: '6597',
    rev: REV,
    productName: PRODUCT,
    type: TYPE,
    leadCode: LEAD_CODE,
    client: CLIENT,
    qty: 1,
    sectionsCount: 1,
    areas: [{ name: 'Bedroom 5', qty: 1 }],
    ...DEFAULT_DRAWING_FIELDS,
  },
];

/* ── Section cells ─────────────────────────────────────────────── */

export const FIXTURE_CELLS: SectionCell[] = [
  // 6593 – 2 sections × qty 2
  { id: 'fix-cell-6593-S1', drawingId: 'fix-draw-6593', label: 'S1', length: 2003, totalQty: 2, remainingQty: 2, type: '', area: 'Living Room', ...DEFAULT_CELL_FIELDS },
  { id: 'fix-cell-6593-S2', drawingId: 'fix-draw-6593', label: 'S2', length: 1953, totalQty: 2, remainingQty: 2, type: '', area: 'Living Room', ...DEFAULT_CELL_FIELDS },
  // 6594 – 3 sections × qty 2
  { id: 'fix-cell-6594-S1', drawingId: 'fix-draw-6594', label: 'S1', length: 1553, totalQty: 2, remainingQty: 2, type: '', area: 'Bedroom 1', ...DEFAULT_CELL_FIELDS },
  { id: 'fix-cell-6594-S2', drawingId: 'fix-draw-6594', label: 'S2', length: 906, totalQty: 2, remainingQty: 2, type: '', area: 'Bedroom 2', ...DEFAULT_CELL_FIELDS,
    parts: [{ ecNumber: 2, length: 437 }, { ecNumber: 3, length: 469 }], partsNote: 'EC-2 437 + EC-3 469' },
  { id: 'fix-cell-6594-S3', drawingId: 'fix-draw-6594', label: 'S3', length: 1503, totalQty: 2, remainingQty: 2, type: '', area: 'Bedroom 2', ...DEFAULT_CELL_FIELDS },
  // 6595 – 1 section × qty 3
  { id: 'fix-cell-6595-S1', drawingId: 'fix-draw-6595', label: 'S1', length: 1954, totalQty: 3, remainingQty: 3, type: '', area: 'Bedroom 3', ...DEFAULT_CELL_FIELDS },
  // 6596 – 3 sections × qty 1
  { id: 'fix-cell-6596-S1', drawingId: 'fix-draw-6596', label: 'S1', length: 2003, totalQty: 1, remainingQty: 1, type: '', area: 'Bedroom 4', ...DEFAULT_CELL_FIELDS },
  { id: 'fix-cell-6596-S2', drawingId: 'fix-draw-6596', label: 'S2', length: 1800, totalQty: 1, remainingQty: 1, type: '', area: 'Bedroom 4', ...DEFAULT_CELL_FIELDS },
  { id: 'fix-cell-6596-S3', drawingId: 'fix-draw-6596', label: 'S3', length: 1600, totalQty: 1, remainingQty: 1, type: '', area: 'Bedroom 4', ...DEFAULT_CELL_FIELDS },
  // 6597 – 1 section × qty 1
  { id: 'fix-cell-6597-S1', drawingId: 'fix-draw-6597', label: 'S1', length: 2254, totalQty: 1, remainingQty: 1, type: '', area: 'Bedroom 5', ...DEFAULT_CELL_FIELDS },
];
