/**
 * Universal PDF Table & Grid Reader.
 * Scans the whole page with NO hard-coded coordinate, region, or crop assumptions.
 * 
 * Capabilities:
 * - Extracts lines and rects from pdf.js getOperatorList.
 * - Detects any 2x2+ grid formed by lines/rects anywhere on the page (any size, position, rotation).
 * - Fallback to aligned text columns if no physical lines exist.
 * - Cell rectangle building with merged-cell (rowSpan/colSpan) propagation.
 * - Assigns text items into cells by spatial intersection.
 * - Classifies tables: locations, drivers, revisions, other.
 * - Heading text is not strictly required (infers types by content if needed).
 * - Ignores TOTAL rows.
 * - Preserves raw grid and exports structured LocationEntry[] for packing.
 */

import { v4 as uuid } from 'uuid';
import type { TextItem, PageItems } from './text-items';
import type { LocationEntry, AreaEntry } from '../model/types';
import { assignLightNumbers } from '../model/locations';

export interface GridCell {
  rowIndex: number;
  colIndex: number;
  rowSpan: number;
  colSpan: number;
  bbox: { x: number; y: number; width: number; height: number };
  text: string;
}

export interface ExtractedTable {
  id: string;
  type: 'locations' | 'drivers' | 'revisions' | 'other';
  pageNumber: number;
  bbox: { x: number; y: number; width: number; height: number };
  rowCount: number;
  colCount: number;
  headers: string[];
  rawGrid: string[][];
  locations: LocationEntry[];
  areas: AreaEntry[];
}

export interface LineSeg {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

type Matrix = [number, number, number, number, number, number];

function multiplyMatrix(m1: Matrix, m2: Matrix): Matrix {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function transformPoint(p: { x: number; y: number }, m: Matrix): { x: number; y: number } {
  return {
    x: m[0] * p.x + m[2] * p.y + m[4],
    y: m[1] * p.x + m[3] * p.y + m[5],
  };
}

/**
 * Extract 2D line segments from pdf.js getOperatorList
 */
export function extractLineSegmentsFromOperatorList(opList: {
  fnArray: number[];
  argsArray: unknown[];
}): LineSeg[] {
  const lines: LineSeg[] = [];
  if (!opList || !opList.fnArray || !opList.argsArray) return lines;

  let currentMatrix: Matrix = [1, 0, 0, 1, 0, 0];
  const matrixStack: Matrix[] = [];
  let currentPoint = { x: 0, y: 0 };

  const fns = opList.fnArray;
  const args = opList.argsArray;

  for (let i = 0; i < fns.length; i++) {
    const fn = fns[i];
    const arg = args[i] as unknown[];

    if (fn === 10) {
      // OPS.save
      matrixStack.push([...currentMatrix] as Matrix);
    } else if (fn === 11) {
      // OPS.restore
      if (matrixStack.length > 0) {
        currentMatrix = matrixStack.pop()!;
      }
    } else if (fn === 12 && Array.isArray(arg) && arg.length >= 6) {
      // OPS.transform
      const m = arg as Matrix;
      currentMatrix = multiplyMatrix(currentMatrix, m);
    } else if (fn === 13 && Array.isArray(arg) && arg.length >= 2) {
      // OPS.moveTo
      currentPoint = transformPoint({ x: arg[0] as number, y: arg[1] as number }, currentMatrix);
    } else if (fn === 14 && Array.isArray(arg) && arg.length >= 2) {
      // OPS.lineTo
      const nextPoint = transformPoint({ x: arg[0] as number, y: arg[1] as number }, currentMatrix);
      lines.push({
        x1: currentPoint.x,
        y1: currentPoint.y,
        x2: nextPoint.x,
        y2: nextPoint.y,
      });
      currentPoint = nextPoint;
    } else if (fn === 19 && Array.isArray(arg) && arg.length >= 4) {
      // OPS.rectangle [x, y, w, h]
      const rx = arg[0] as number;
      const ry = arg[1] as number;
      const rw = arg[2] as number;
      const rh = arg[3] as number;
      const p1 = transformPoint({ x: rx, y: ry }, currentMatrix);
      const p2 = transformPoint({ x: rx + rw, y: ry }, currentMatrix);
      const p3 = transformPoint({ x: rx + rw, y: ry + rh }, currentMatrix);
      const p4 = transformPoint({ x: rx, y: ry + rh }, currentMatrix);
      lines.push({ x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y });
      lines.push({ x1: p2.x, y1: p2.y, x2: p3.x, y2: p3.y });
      lines.push({ x1: p3.x, y1: p3.y, x2: p4.x, y2: p4.y });
      lines.push({ x1: p4.x, y1: p4.y, x2: p1.x, y2: p1.y });
    } else if (fn === 91 && Array.isArray(arg) && arg.length >= 2) {
      // OPS.constructPath [subOps, subCoords]
      const subOps = arg[0] as number[];
      const coords = arg[1] as number[];
      if (Array.isArray(subOps) && Array.isArray(coords)) {
        let cIdx = 0;
        let subPoint = { ...currentPoint };
        for (const subOp of subOps) {
          if (subOp === 13 && cIdx + 1 < coords.length) {
            // moveTo
            const cx = Number(coords[cIdx++]) || 0;
            const cy = Number(coords[cIdx++]) || 0;
            subPoint = transformPoint({ x: cx, y: cy }, currentMatrix);
          } else if (subOp === 14 && cIdx + 1 < coords.length) {
            // lineTo
            const cx = Number(coords[cIdx++]) || 0;
            const cy = Number(coords[cIdx++]) || 0;
            const nextP = transformPoint({ x: cx, y: cy }, currentMatrix);
            lines.push({ x1: subPoint.x, y1: subPoint.y, x2: nextP.x, y2: nextP.y });
            subPoint = nextP;
          } else if (subOp === 19 && cIdx + 3 < coords.length) {
            // rectangle
            const rx = Number(coords[cIdx++]) || 0;
            const ry = Number(coords[cIdx++]) || 0;
            const rw = Number(coords[cIdx++]) || 0;
            const rh = Number(coords[cIdx++]) || 0;
            const p1 = transformPoint({ x: rx, y: ry }, currentMatrix);
            const p2 = transformPoint({ x: rx + rw, y: ry }, currentMatrix);
            const p3 = transformPoint({ x: rx + rw, y: ry + rh }, currentMatrix);
            const p4 = transformPoint({ x: rx, y: ry + rh }, currentMatrix);
            lines.push({ x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y });
            lines.push({ x1: p2.x, y1: p2.y, x2: p3.x, y2: p3.y });
            lines.push({ x1: p3.x, y1: p3.y, x2: p4.x, y2: p4.y });
            lines.push({ x1: p4.x, y1: p4.y, x2: p1.x, y2: p1.y });
          } else if (subOp === 15) {
            cIdx += 6; // curveTo
          } else if (subOp === 16 || subOp === 17) {
            cIdx += 4; // curveTo2, curveTo3
          }
        }
        currentPoint = subPoint;
      }
    }
  }

  return lines;
}

interface HLine {
  y: number;
  minX: number;
  maxX: number;
}

interface VLine {
  x: number;
  minY: number;
  maxY: number;
}

/**
 * Group lines into table clusters and build grid cell rectangles.
 */
function buildGridsFromLines(lines: LineSeg[]): Array<{
  bbox: { x: number; y: number; width: number; height: number };
  hLines: HLine[];
  vLines: VLine[];
  yLevels: number[];
  xLevels: number[];
}> {
  const hLines: HLine[] = [];
  const vLines: VLine[] = [];

  for (const l of lines) {
    const dx = Math.abs(l.x2 - l.x1);
    const dy = Math.abs(l.y2 - l.y1);
    const len = Math.sqrt(dx * dx + dy * dy);
    if (len < 5) continue; // skip noise (was 8 — too aggressive, drops thin cell dividers)

    if (dy <= 4 && dx >= 8) {
      // Horizontal line: widen slant tolerance from 2.5→4 to catch slightly rotated lines
      hLines.push({
        y: (l.y1 + l.y2) / 2,
        minX: Math.min(l.x1, l.x2),
        maxX: Math.max(l.x1, l.x2),
      });
    } else if (dx <= 4 && dy >= 5) {
      // Vertical line: widen slant tolerance from 2.5→4, min length from 8→5
      vLines.push({
        x: (l.x1 + l.x2) / 2,
        minY: Math.min(l.y1, l.y2),
        maxY: Math.max(l.y1, l.y2),
      });
    }
  }

  if (hLines.length < 2 || vLines.length < 2) return [];

  // Group intersecting H and V lines
  const clusters: Array<{ h: HLine[]; v: VLine[] }> = [];

  for (const h of hLines) {
    const intersectingV = vLines.filter(
      (v) =>
        v.x >= h.minX - 6 &&
        v.x <= h.maxX + 6 &&
        h.y >= v.minY - 6 &&
        h.y <= v.maxY + 6,
    );
    if (intersectingV.length === 0) continue;

    let matchedCluster: { h: HLine[]; v: VLine[] } | null = null;
    for (const c of clusters) {
      const sharesV = intersectingV.some((iv) => c.v.includes(iv));
      const closeY = c.h.some((ch) => Math.abs(ch.y - h.y) < 120);
      if (sharesV || closeY) {
        matchedCluster = c;
        break;
      }
    }

    if (!matchedCluster) {
      matchedCluster = { h: [h], v: [...intersectingV] };
      clusters.push(matchedCluster);
    } else {
      if (!matchedCluster.h.includes(h)) matchedCluster.h.push(h);
      for (const iv of intersectingV) {
        if (!matchedCluster.v.includes(iv)) matchedCluster.v.push(iv);
      }
    }
  }

  // Merge overlapping clusters
  const mergedClusters: Array<{ h: HLine[]; v: VLine[] }> = [];
  for (const c of clusters) {
    const existing = mergedClusters.find((mc) =>
      mc.h.some((h) => c.h.includes(h)) || mc.v.some((v) => c.v.includes(v)),
    );
    if (existing) {
      for (const h of c.h) if (!existing.h.includes(h)) existing.h.push(h);
      for (const v of c.v) if (!existing.v.includes(v)) existing.v.push(v);
    } else {
      mergedClusters.push(c);
    }
  }

  const results: Array<{
    bbox: { x: number; y: number; width: number; height: number };
    hLines: HLine[];
    vLines: VLine[];
    yLevels: number[];
    xLevels: number[];
  }> = [];

  for (const c of mergedClusters) {
    // Unique Y levels sorted high to low (PDF coordinates top to bottom)
    const rawY = c.h.map((h) => h.y).sort((a, b) => b - a);
    const yLevels: number[] = [];
    for (const y of rawY) {
      const lastY = yLevels[yLevels.length - 1];
      if (lastY === undefined || Math.abs(lastY - y) > 4) {
        yLevels.push(y);
      }
    }

    // Unique X levels sorted left to right
    const rawX = c.v.map((v) => v.x).sort((a, b) => a - b);
    const xLevels: number[] = [];
    for (const x of rawX) {
      const lastX = xLevels[xLevels.length - 1];
      if (lastX === undefined || Math.abs(lastX - x) > 4) {
        xLevels.push(x);
      }
    }

    // Must form at least a 2x2 grid (at least 3 horizontal lines and 3 vertical lines, or 2 rows and 2 cols)
    if (yLevels.length >= 2 && xLevels.length >= 2) {
      const minX = Math.min(...xLevels);
      const maxX = Math.max(...xLevels);
      const minY = Math.min(...yLevels);
      const maxY = Math.max(...yLevels);

      results.push({
        bbox: { x: minX, y: minY, width: maxX - minX, height: maxY - minY },
        hLines: c.h,
        vLines: c.v,
        yLevels,
        xLevels,
      });
    }
  }

  return results;
}

/**
 * Fallback: Build virtual table grid from aligned text columns when no vector lines exist.
 */
function buildGridFromAlignedText(items: TextItem[]): Array<{
  bbox: { x: number; y: number; width: number; height: number };
  rawGrid: string[][];
}> {
  if (items.length < 4) return [];

  // Group items by line (y coordinate tolerance 10px)
  const sorted = [...items].sort((a, b) => b.y - a.y);
  const lines: TextItem[][] = [];

  for (const it of sorted) {
    let placed = false;
    for (const line of lines) {
      const avgY = line.reduce((s, i) => s + i.y, 0) / line.length;
      if (Math.abs(it.y - avgY) <= 12) {
        line.push(it);
        placed = true;
        break;
      }
    }
    if (!placed) lines.push([it]);
  }

  // Merge multi-item continuation lines into the preceding line before filtering
  const mergedLines: TextItem[][] = [];
  for (const line of lines) {
    if (mergedLines.length > 0) {
      const prevLine = mergedLines[mergedLines.length - 1]!;
      const avgYPrev = prevLine.reduce((s, i) => s + i.y, 0) / prevLine.length;
      const avgYCurr = line.reduce((s, i) => s + i.y, 0) / line.length;
      const prevText = prevLine.map((i) => i.text.trim()).join(' ');
      const currText = line.map((i) => i.text.trim()).join(' ');

      const isNearby = Math.abs(avgYCurr - avgYPrev) <= 24;
      const unclosedParen = prevText.includes('(') && !prevText.includes(')');
      const trailingPunct = /[,/&\+\-]\s*$/.test(prevText);
      const startsWithContinuation = /^[\)&,\+\d\s]/.test(currText) || /^(?:and|&)\b/i.test(currText);
      const isSingleContinuation = line.length === 1 && Math.abs(avgYCurr - avgYPrev) <= 22;

      if (isNearby && (isSingleContinuation || unclosedParen || trailingPunct || startsWithContinuation)) {
        prevLine.push(...line);
        continue;
      }
    }
    mergedLines.push(line);
  }

  // Filter lines having at least 2 items
  const multiItemLines = mergedLines.filter((l) => l.length >= 2);
  if (multiItemLines.length < 2) return [];

  // Cluster X positions across lines
  const allX = multiItemLines.flatMap((l) => l.map((i) => i.x)).sort((a, b) => a - b);
  const xCols: number[] = [];
  for (const x of allX) {
    const lastColX = xCols[xCols.length - 1];
    if (lastColX === undefined || Math.abs(lastColX - x) > 30) {
      xCols.push(x);
    }
  }

  if (xCols.length < 2) return [];

  const rawGrid: string[][] = [];
  for (const line of multiItemLines) {
    const row: string[] = new Array(xCols.length).fill('');
    for (const it of line) {
      let closestCol = 0;
      let closestDist = Infinity;
      for (let c = 0; c < xCols.length; c++) {
        const colX = xCols[c];
        if (colX !== undefined) {
          const d = Math.abs(it.x - colX);
          if (d < closestDist) {
            closestDist = d;
            closestCol = c;
          }
        }
      }
      if (closestDist < 65) {
        row[closestCol] = (row[closestCol] ? row[closestCol] + ' ' : '') + it.text.trim();
      }
    }
    if (row.filter(Boolean).length >= 2) {
      rawGrid.push(row);
    }
  }

  if (rawGrid.length < 2) return [];

  const minX = Math.min(...items.map((i) => i.x));
  const maxX = Math.max(...items.map((i) => i.x + (i.width || 0)));
  const minY = Math.min(...items.map((i) => i.y));
  const maxY = Math.max(...items.map((i) => i.y + (i.height || 0)));

  return [{
    bbox: { x: minX, y: minY, width: maxX - minX, height: maxY - minY },
    rawGrid,
  }];
}

/**
 * Parse grid cells and handle merged cells (e.g. Floor spanning multiple rows).
 */
function buildCellRectangles(
  grid: {
    bbox: { x: number; y: number; width: number; height: number };
    hLines: HLine[];
    vLines: VLine[];
    yLevels: number[];
    xLevels: number[];
  },
  items: TextItem[],
): { rawGrid: string[][]; cells: GridCell[][] } {
  const { yLevels, xLevels, hLines } = grid;
  const numRows = yLevels.length - 1;
  const numCols = xLevels.length - 1;

  const rawGrid: string[][] = Array.from({ length: numRows }, () => new Array(numCols).fill(''));
  const cells: GridCell[][] = [];

  // Check rowSpan by testing if horizontal line exists between yLevels[r] and yLevels[r+1] for column c
  for (let c = 0; c < numCols; c++) {
    const colX1 = xLevels[c] ?? 0;
    const colX2 = xLevels[c + 1] ?? 0;

    let r = 0;
    while (r < numRows) {
      let span = 1;
      // Check if line below yLevels[r + span] exists in this column band
      while (r + span < numRows) {
        const testY = yLevels[r + span] ?? 0;
        const hasDivider = hLines.some(
          (h) =>
            Math.abs(h.y - testY) <= 3 &&
            h.minX <= colX1 + 5 &&
            h.maxX >= colX2 - 5,
        );
        if (!hasDivider) {
          span++;
        } else {
          break;
        }
      }

      const topY = yLevels[r] ?? 0;
      const botY = yLevels[r + span] ?? 0;

      // Assign text inside this cell bbox [colX1, botY, colX2, topY]
      const cellItems = items.filter((it) => {
        const cx = it.x + (it.width || 0) / 2;
        const cy = it.y + (it.height || 0) / 2;
        return cx >= colX1 - 5 && cx <= colX2 + 5 && cy >= botY - 5 && cy <= topY + 5;
      });

      // Sort items top-to-bottom, left-to-right
      cellItems.sort((a, b) => {
        if (Math.abs(a.y - b.y) > 4) return b.y - a.y;
        return a.x - b.x;
      });

      const cellText = cellItems.map((i) => i.text.trim()).filter(Boolean).join(' ');

      // Populate across all spanned rows so merged cell data propagates!
      for (let sr = 0; sr < span; sr++) {
        const targetRow = rawGrid[r + sr];
        if (targetRow) {
          targetRow[c] = cellText;
        }
      }

      r += span;
    }
  }

  return { rawGrid, cells };
}

/**
 * Classify table type by header words and cell content.
 */
/**
 * Classify table type strictly by header words.
 */
function classifyTableType(
  rawGrid: string[][],
): 'locations' | 'drivers' | 'revisions' | 'other' {
  if (rawGrid.length < 2) return 'other';

  const headerRow = (rawGrid[0] || []).map((s) => s.toLowerCase().trim());
  const headerText = headerRow.join(' ');

  // Revision table
  if (
    /rev|revision/i.test(headerText) &&
    /amendment|date|approval|status|by|desc/i.test(headerText)
  ) {
    return 'revisions';
  }

  // Driver schedule
  if (
    /driver|output|voltage|wattage|current|ma\b|dc\b/i.test(headerText)
  ) {
    return 'drivers';
  }

  // Reject title block / metadata block grids
  if (
    /approved|checked|drawn\s*by|stamp\s*space|tolerance|job\s*card|sheet\s*no|client/i.test(headerText)
  ) {
    return 'other';
  }

  // Locations table: header row MUST have Qty (or Sr No) and at least one location column
  const hasQty = headerRow.some((h) => /^(?:qty\.?|quantity|nos\.?|total\s*qty\.?|numbers?)$/i.test(h) || /^no\.?$/i.test(h));
  const hasSr = headerRow.some((h) => /^(?:sr\.?\s*no\.?|s\.?\s*no\.?|sl\.?\s*no\.?|item(?:\s*no\.?)?)$/i.test(h));
  const hasLoc = headerRow.some((h) =>
    /^(?:area|room|location|floor|level|zone|wing|block|sector|description|type|code|fixture\s*(?:type|code)|type\s*code|product\s*code|space|room\s*name|area\s*name)$/i.test(h)
  );

  if ((hasQty || hasSr) && hasLoc) {
    return 'locations';
  }

  return 'other';
}

/**
 * Convert raw location table grid into structured LocationEntry[] and AreaEntry[].
 * - Ignores TOTAL rows.
 * - Handles merged cells (propagated).
 * - Identifies Floor, Zone, Area, Qty, Type columns.
 */
function convertLocationsGrid(
  rawGrid: string[][],
  bbox: { x: number; y: number; width: number; height: number; pageNumber?: number },
  defaultType = '',
): { locations: LocationEntry[]; areas: AreaEntry[]; headers: string[] } {
  if (rawGrid.length < 2) return { locations: [], areas: [], headers: [] };

  // Detect header row index
  let headerRowIdx = 0;
  for (let r = 0; r < Math.min(3, rawGrid.length); r++) {
    const row = (rawGrid[r] || []).map((s) => s.toLowerCase().trim());
    const hasQty = row.some((h) => /^(?:qty\.?|quantity|nos\.?|total\s*qty\.?|numbers?)$/i.test(h) || /^no\.?$/i.test(h));
    const hasSr = row.some((h) => /^(?:sr\.?\s*no\.?|s\.?\s*no\.?|sl\.?\s*no\.?|item(?:\s*no\.?)?)$/i.test(h));
    const hasLoc = row.some((h) =>
      /^(?:area|room|location|floor|level|zone|wing|block|sector|description|type|code|fixture\s*(?:type|code)|type\s*code|product\s*code|space|room\s*name|area\s*name)$/i.test(h)
    );
    if ((hasQty || hasSr) && hasLoc) {
      headerRowIdx = r;
      break;
    }
  }

  const headers = rawGrid[headerRowIdx] || [];
  const colCount = headers.length;

  let floorCol = -1;
  let zoneCol = -1;
  let areaCol = -1;
  let qtyCol = -1;
  let typeCol = -1;
  let srCol = -1;

  // Identify columns from header text
  headers.forEach((h, idx) => {
    const t = h.toLowerCase().trim();
    if (/^(?:sr\.?\s*no\.?|s\.?\s*no\.?|sl\.?\s*no\.?|item(?:\s*no\.?)?)$/i.test(t)) {
      srCol = idx;
    } else if (/^(?:qty\.?|quantity|nos\.?|total\s*qty\.?|numbers?)$/i.test(t)) {
      qtyCol = idx;
    } else if (/^no\.?$/i.test(t)) {
      if (srCol === -1 && idx === 0) srCol = idx;
      else if (qtyCol === -1) qtyCol = idx;
    } else if (/^(?:floor|level|floor\s*level|fl\.?|storey|story)$/i.test(t)) {
      floorCol = idx;
    } else if (/^(?:zone|wing|block|sector)$/i.test(t)) {
      zoneCol = idx;
    } else if (/^(?:type|code|fixture\s*(?:type|code)|type\s*code|product\s*code|luminaire\s*type|tag)$/i.test(t)) {
      typeCol = idx;
    } else if (/^(?:area|room|location|area\s*name|room\s*name|space|description|place|dept\.?)$/i.test(t)) {
      areaCol = idx;
    }
  });

  // Infer missing columns from content if headers were ambiguous
  if (qtyCol === -1 || areaCol === -1) {
    for (let c = 0; c < colCount; c++) {
      if (c === floorCol || c === zoneCol || c === typeCol || c === srCol) continue;
      const vals = rawGrid.slice(headerRowIdx + 1).map((r) => r[c]?.trim() || '').filter(Boolean);
      const isNum = vals.length > 0 && vals.every((v) => /^\d+$/.test(v));
      if (isNum && qtyCol === -1) {
        qtyCol = c;
      } else if (!isNum && areaCol === -1) {
        areaCol = c;
      }
    }
  }

  const locations: LocationEntry[] = [];
  const areas: AreaEntry[] = [];

  let lastType = defaultType;
  let lastFloor = '';
  let lastZone = '';

  for (let r = headerRowIdx + 1; r < rawGrid.length; r++) {
    const row = rawGrid[r];
    if (!row || row.every((c) => !c.trim())) continue;

    // Ignore TOTAL rows comprehensively
    const rowText = row.join(' ').trim();
    if (
      /\b(?:total|grand\s*total|sub\s*total)\b/i.test(rowText) ||
      row.some((c) => /\b(?:total|grand\s*total|sub\s*total)\b/i.test(c.trim()))
    ) {
      continue;
    }

    let typeVal = typeCol >= 0 ? row[typeCol]?.trim() || '' : '';
    let floorVal = floorCol >= 0 ? row[floorCol]?.trim() || '' : '';
    let zoneVal = zoneCol >= 0 ? row[zoneCol]?.trim() || '' : '';
    let areaVal = areaCol >= 0 ? row[areaCol]?.trim() || '' : '';

    if (
      /\b(?:total|grand\s*total|sub\s*total)\b/i.test(areaVal) ||
      /\b(?:total|grand\s*total|sub\s*total)\b/i.test(floorVal) ||
      /\b(?:total|grand\s*total|sub\s*total)\b/i.test(typeVal)
    ) {
      continue;
    }

    const srVal = srCol >= 0 ? row[srCol]?.trim() || '' : '';
    const qtyStr = qtyCol >= 0 ? row[qtyCol]?.trim() || '' : '';
    const parsedQty = parseInt(qtyStr, 10);
    const hasParsedQty = !isNaN(parsedQty) && parsedQty > 0;

    // Check if current row is a multi-line wrapped continuation of previous row
    if (locations.length > 0) {
      const prevLoc = locations[locations.length - 1]!;
      const prevArea = areas[areas.length - 1]!;
      const prevAreaText = prevLoc.area || '';

      const unclosedParen = prevAreaText.includes('(') && !prevAreaText.includes(')');
      const trailingPunct = /[,/&\+\-]\s*$/.test(prevAreaText);
      const startsWithContinuation = /^[\)&,\+\d\s]/.test(areaVal) || /^(?:and|&)\b/i.test(areaVal);

      // If the table has a Serial Number column (srCol >= 0) and previous row had an SR number but this row does not:
      const prevRowHadSr = srCol >= 0 && r > headerRowIdx + 1 && /^\d+$/.test(rawGrid[r - 1]?.[srCol]?.trim() || '');
      const isMissingSrInNumberedTable = srCol >= 0 && prevRowHadSr && !/^\d+$/.test(srVal);

      const isTextContinuation = unclosedParen || (trailingPunct && startsWithContinuation) || (startsWithContinuation && !floorVal && !typeVal);

      if (isMissingSrInNumberedTable || isTextContinuation) {
        if (areaVal) {
          prevLoc.area = `${prevLoc.area || ''} ${areaVal}`.replace(/\s+/g, ' ').trim();
          prevArea.name = `${prevArea.name || ''} ${areaVal}`.replace(/\s+/g, ' ').trim();
          prevArea.area = prevLoc.area;
        }

        if (hasParsedQty) {
          prevLoc.qty = parsedQty;
          prevArea.qty = parsedQty;
        }

        if (!prevLoc.floor && prevLoc.area) {
          const fMatch = prevLoc.area.match(
            /^(?:(FF|SF|TF|\d+F|GF|BF|B\d+|LG|UG|BASEMENT|MEZZANINE|\d+(?:st|nd|rd|th)\s*Floor|Ground\s*Floor))(?:\s*[\:\-\(\[]|\s+)/i
          );
          if (fMatch && fMatch[1]) {
            prevLoc.floor = fMatch[1].trim().toUpperCase();
            prevArea.floor = prevLoc.floor;
          }
        }

        continue;
      }
    }

    // Common sense propagation for merged / grouped cells:
    if (typeVal) {
      lastType = typeVal;
    } else if (lastType) {
      typeVal = lastType;
    } else if (defaultType) {
      typeVal = defaultType;
    }

    if (floorVal) {
      lastFloor = floorVal;
    } else if (lastFloor && (areaVal || rowText)) {
      floorVal = lastFloor;
    }

    if (zoneVal) {
      lastZone = zoneVal;
    } else if (lastZone && (areaVal || rowText)) {
      zoneVal = lastZone;
    }

    // Infer floor from area prefix if no separate floor column
    if (!floorVal && areaVal) {
      const fMatch = areaVal.match(
        /^(?:(FF|SF|TF|\d+F|GF|BF|B\d+|LG|UG|BASEMENT|MEZZANINE|\d+(?:st|nd|rd|th)\s*Floor|Ground\s*Floor))(?:\s*[\:\-\(\[]|\s+)/i
      );
      if (fMatch && fMatch[1]) {
        floorVal = fMatch[1].trim().toUpperCase();
      }
    }

    // Infer zone from area if present
    if (!zoneVal && areaVal) {
      const zMatch = areaVal.match(/\b(?:Zone|Wing|Block|Sector)\s*([A-Za-z0-9\-]+)\b/i);
      if (zMatch && zMatch[1]) {
        zoneVal = zMatch[1].trim();
      }
    }

    // Ignore rows with no area, floor, or zone information
    if (!areaVal && !floorVal && !zoneVal) continue;
    // Reject legend/stamp phrases
    if (/stamp\s*space|lighting\s*india|approved\s*by|tolerance|diffuser|extrusion/i.test(areaVal)) continue;

    const qtyNum = isNaN(parsedQty) || parsedQty <= 0 ? (qtyStr || srCol >= 0 ? 1 : null) : parsedQty;

    // Clean up whitespace in areaVal
    areaVal = areaVal.replace(/\s+/g, ' ').trim();

    const locId = uuid();
    const locEntry: LocationEntry = {
      id: locId,
      type: typeVal,
      floor: floorVal,
      zone: zoneVal,
      area: areaVal,
      qty: qtyNum,
      status: 'verified',
      bbox: {
        ...bbox,
      },
      raw: {
        type: typeVal,
        floor: floorVal,
        zone: zoneVal,
        area: areaVal,
        qty: qtyStr,
      },
    };

    locations.push(locEntry);

    const parts = [
      (floorVal && floorVal !== '-') ? floorVal : '',
      (zoneVal && zoneVal !== '-') ? (zoneVal.toLowerCase().startsWith('zone') ? zoneVal : `Zone ${zoneVal}`) : '',
      (areaVal && areaVal !== '-') ? areaVal : '',
    ].filter(Boolean);
    areas.push({
      name: parts.join(' - ') || (areaVal && areaVal !== '-' ? areaVal : '-'),
      qty: qtyNum || 1,
      floor: floorVal || undefined,
      zone: zoneVal || undefined,
      area: areaVal || undefined,
      type: typeVal || undefined,
    });
  }

  return {
    locations: assignLightNumbers(locations),
    areas,
    headers,
  };
}

/**
 * Main Universal Table Reader function.
 * Call with text items + operator list for a page.
 */
export function extractTablesFromPage(
  page: PageItems,
  opList?: { fnArray: number[]; argsArray: unknown[] } | null,
  headerType = '',
): ExtractedTable[] {
  const lines = opList && opList.fnArray && opList.fnArray.length > 0
    ? extractLineSegmentsFromOperatorList(opList)
    : [];
  return extractTablesFromLines(page, lines, headerType);
}

/**
 * Same as extractTablesFromPage but accepts pre-extracted line segments, so
 * callers can drop the (very large) pdf.js operator list early.
 */
export function extractTablesFromLines(
  page: PageItems,
  lines: LineSeg[],
  headerType = '',
): ExtractedTable[] {
  const tables: ExtractedTable[] = [];

  // 1. Try vector line grid extraction first
  if (lines.length > 0) {
    const lineGrids = buildGridsFromLines(lines);

    for (const grid of lineGrids) {
      const { rawGrid } = buildCellRectangles(grid, page.items);
      if (rawGrid.length >= 2 && rawGrid[0] && rawGrid[0].length >= 2) {
        const tableType = classifyTableType(rawGrid);
        const { locations, areas, headers } = convertLocationsGrid(
          rawGrid,
          { ...grid.bbox, pageNumber: page.pageNumber },
          headerType,
        );

        tables.push({
          id: uuid(),
          type: tableType,
          pageNumber: page.pageNumber,
          bbox: grid.bbox,
          rowCount: rawGrid.length,
          colCount: rawGrid[0]?.length || 0,
          headers,
          rawGrid,
          locations,
          areas,
        });
      }
    }
  }

  // 2. If no vector line tables found, fall back to aligned text columns
  if (tables.length === 0) {
    const textGrids = buildGridFromAlignedText(page.items);
    for (const tg of textGrids) {
      const tableType = classifyTableType(tg.rawGrid);
      const { locations, areas, headers } = convertLocationsGrid(
        tg.rawGrid,
        { ...tg.bbox, pageNumber: page.pageNumber },
        headerType,
      );

      tables.push({
        id: uuid(),
        type: tableType,
        pageNumber: page.pageNumber,
        bbox: tg.bbox,
        rowCount: tg.rawGrid.length,
        colCount: tg.rawGrid[0]?.length || 0,
        headers,
        rawGrid: tg.rawGrid,
        locations,
        areas,
      });
    }
  }

  return tables;
}
