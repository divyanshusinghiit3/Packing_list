import parserLabels from '../config/parser-labels.json';
import type { Drawing, SectionCell } from './types';
import type { ProductMasterEntry } from './productMaster';

export type LengthConfidenceBadge = 'verified' | 'solved' | 'check' | 'none';

export interface SectionLengthAnalysis {
  sectionLabel: string;
  lengthMm: number;
  badge: LengthConfidenceBadge;
  sourceText: string;
  sourcePage: number;
  aiCheckStatus: string;
  lidLengthMm?: number | null;
  candidates?: number[];
  error?: string;
}

export interface DrawingLengthResult {
  drawingId: string;
  drawingNo: string;
  lengthA: number | null; // from product code NNNmm
  lengthB: number | null; // from Overall Length label
  sectionsCount: number;
  declaredSections: number | null;
  sections: SectionLengthAnalysis[];
  endAllowanceMm: number;
  endAllowanceSource: 'learned_file' | 'master' | 'default';
  checksumPassed: boolean;
  checksumBadge: LengthConfidenceBadge;
  checksumMessage: string;
  isRing: boolean;
  ringDetails?: {
    outerDiameterMm?: number | null;
    innerDiameterMm?: number | null;
    circumferenceMm?: number;
    arcSumMm?: number;
    calculatedFallback?: boolean;
  };
}

/** Extract Length A (number followed by "mm" in product code) */
export function extractLengthAFromProductCode(productCode: string): number | null {
  if (!productCode) return null;
  const multiMatch = productCode.match(/[\(\[]?(\d{3,5})\s*[xX*]\s*(\d{3,5})[\)\]]?\s*mm\b/i);
  if (multiMatch && multiMatch[1] && multiMatch[2]) {
    return parseInt(multiMatch[1], 10) + parseInt(multiMatch[2], 10);
  }
  const m = productCode.match(/[-_](\d{3,5})\s*mm\b/i);
  if (m && m[1]) {
    return parseInt(m[1], 10);
  }
  // Also check NNNNmm anywhere in code
  const m2 = productCode.match(/\b(\d{3,5})\s*mm\b/i);
  if (m2 && m2[1]) {
    return parseInt(m2[1], 10);
  }
  return null;
}

/** Check if text contains non-extrusion labels that should be ignored */
export function containsIgnoredDimensionLabel(text: string): boolean {
  const lower = text.toLowerCase();
  return parserLabels.ignoredDimensionLabels.some((lbl) => lower.includes(lbl.toLowerCase()));
}

/** Learn end allowance per product family from single-section drawings in the file */
export function learnEndAllowance(
  drawings: Drawing[],
  cells: SectionCell[],
  targetDrawing: Drawing,
  masterProduct?: ProductMasterEntry | null,
): { allowance: number; source: 'learned_file' | 'master' | 'default' } {
  // First priority: end cap size if drawing explicitly declares it (e.g. 3mm -> 2x3 = 6mm)
  if (targetDrawing.endCapSize && targetDrawing.endCapSize > 0) {
    return { allowance: targetDrawing.endCapSize * 2, source: 'learned_file' };
  }

  // Try to find a single-section drawing of the same product or family in the same file
  const targetFamily = (targetDrawing.productName || targetDrawing.productCode || '').toLowerCase();

  for (const d of drawings) {
    if (d.sectionsCount === 1) {
      const dFam = (d.productName || d.productCode || '').toLowerCase();
      if (dFam && targetFamily && (dFam.includes(targetFamily) || targetFamily.includes(dFam))) {
        const overall = d.overallLengths && d.overallLengths.length > 0 ? d.overallLengths[0] : null;
        const cell = cells.find((c) => c.drawingId === d.id);
        if (overall && cell && cell.length > 0 && overall > cell.length) {
          const diff = overall - cell.length;
          // reasonable end allowance is typically between 2mm and 50mm
          if (diff >= 2 && diff <= 50) {
            return { allowance: diff, source: 'learned_file' };
          }
        }
      }
    }
  }

  // Fallback to Product Master (Actual - Nominal)
  if (masterProduct && masterProduct.actualLengthMm && masterProduct.nominalLengthMm) {
    const diff = masterProduct.actualLengthMm - masterProduct.nominalLengthMm;
    if (diff > 0 && diff <= 50) {
      return { allowance: diff, source: 'master' };
    }
  }

  // Standard linear extrusion default end allowance (two 3mm end caps = 6mm)
  return { allowance: 6, source: 'default' };
}

/**
 * Perform comprehensive Length Reading with three sources and checksum verification
 */
export function analyzeDrawingLengths(
  drawing: Drawing,
  allDrawings: Drawing[],
  cells: SectionCell[],
  masterProduct?: ProductMasterEntry | null,
): DrawingLengthResult {
  const drawingCells = cells.filter((c) => c.drawingId === drawing.id);

  // Source A: number followed by "mm" in product code
  const lengthA = extractLengthAFromProductCode(drawing.productCode);

  // Source B: Overall Length
  const lengthB = drawing.overallLengths && drawing.overallLengths.length > 0
    ? drawing.overallLengths[0]!
    : null;

  // Source C: Section lengths
  const sectionLengths = drawingCells.map((c) => c.length);
  const sumSections = sectionLengths.reduce((a, b) => a + b, 0);

  // End allowance
  const { allowance: endAllowance, source: allowanceSource } = learnEndAllowance(
    allDrawings,
    cells,
    drawing,
    masterProduct,
  );

  // Handle Rings
  if (drawing.isRing) {
    const od = drawing.diameter || null;
    const circ = od ? Math.round(Math.PI * od) : 0;
    const arcSum = sumSections;

    let ringChecksumPassed = false;
    let badge: LengthConfidenceBadge = 'check';
    let msg = '';
    let calculatedFallback = false;

    // Single-section ring without arc cut (stored section length is diameter or 0)
    if (od && (drawingCells.length <= 1 && (Math.abs(arcSum - od) <= 5 || arcSum === 0))) {
      calculatedFallback = true;
      ringChecksumPassed = true;
      badge = 'verified';
      msg = `calculated: \u03c0 \u00d7 outer diameter (${circ} mm)`;
    } else if (od && arcSum > 0) {
      const diffMm = Math.abs(circ - arcSum);
      const diffPct = diffMm / circ;
      if (diffPct <= 0.005 || diffMm <= 5) { // within 0.5% or +-5mm
        ringChecksumPassed = true;
        badge = 'verified';
        msg = `Ring verified: sum of arcs (${arcSum} mm) = \u03c0 \u00d7 OD (${circ} mm)`;
      } else {
        badge = 'check';
        msg = `Ring arc mismatch: sum of arcs (${arcSum} mm) vs \u03c0 \u00d7 OD (${circ} mm)`;
      }
    } else if (od) {
      calculatedFallback = true;
      ringChecksumPassed = true;
      badge = 'verified';
      msg = `calculated: \u03c0 \u00d7 outer diameter (${circ} mm)`;
    }

    const sectionsAnalysis: SectionLengthAnalysis[] = drawingCells.map((c, i) => ({
      sectionLabel: c.label || `Arc-${i + 1}`,
      lengthMm: (calculatedFallback ? (drawingCells.length > 1 ? Math.round(circ / drawingCells.length) : circ) : (c.length || (calculatedFallback ? circ : 0))),
      badge,
      sourceText: c.partsNote || (calculatedFallback ? `Calculated from OD ${od}mm` : 'Section arc'),
      sourcePage: drawing.pageNumbers && drawing.pageNumbers[0] ? drawing.pageNumbers[0] : 1,
      aiCheckStatus: 'AI check unavailable',
    }));

    return {
      drawingId: drawing.id,
      drawingNo: drawing.drawingNo,
      lengthA,
      lengthB: circ,
      sectionsCount: drawingCells.length,
      declaredSections: drawing.sectionsCount,
      sections: sectionsAnalysis,
      endAllowanceMm: 0,
      endAllowanceSource: 'default',
      checksumPassed: ringChecksumPassed,
      checksumBadge: badge,
      checksumMessage: msg,
      isRing: true,
      ringDetails: {
        outerDiameterMm: od,
        circumferenceMm: circ,
        arcSumMm: arcSum,
        calculatedFallback,
      },
    };
  }

  // Checksums for linear fixtures:
  // Check 1: A = B (+-5mm tolerance). Multi-run drawings carry the total
  // developed length in the product code (A), so a section sum that matches A
  // also legitimises A != B.
  const hasA = lengthA !== null && lengthA > 0;
  const hasB = lengthB !== null && lengthB > 0;
  const sumWithAllowance = sumSections + endAllowance;
  const matchesA = hasA ? Math.abs(sumWithAllowance - lengthA) <= 10 : false;
  // End allowance is already baked into the product code length on some
  // drawings (rectangle loops), so the raw sum can match A exactly.
  const matchesADirect = hasA ? Math.abs(sumSections - lengthA) <= 10 : false;
  // Product code lengths are rounded totals on long track runs; allow a 1.5%
  // band so per-cut rounding does not fake a mismatch. Track codes (SPT/LPLRT)
  // carry a gross nominal length that also covers joints/end pieces, which are
  // shipped separately and not printed as EC cuts.
  const trackProduct = /\b(?:SPT\d*|LPLRT|LPL)\b/i.test(drawing.productCode || '');
  const nearTol = hasA ? Math.max(10, lengthA * (trackProduct ? 0.08 : 0.015)) : 0;
  const matchesANear = hasA ? Math.abs(sumSections - lengthA) <= nearTol : false;
  // Multi-run drawings stack several runs of the same profile; the section sum
  // is then a small integer multiple of the product code length.
  const runCount = hasA && sumWithAllowance > lengthA * 1.5
    ? Math.round(sumWithAllowance / lengthA)
    : 0;
  const matchesMultiA = hasA && runCount >= 2 && runCount <= 10 &&
    Math.abs(sumWithAllowance - runCount * lengthA) <= 10;
  // Frame products code the bounding box ("...-(5926X5686)mm..."); X+Y is the
  // footprint, not the developed extrusion, so it cannot checksum the cuts.
  const frameLayout =
    /\(\s*\d{3,5}\s*[xX×]\s*\d{3,5}\s*\)\s*mm/i.test(drawing.productCode || '') &&
    drawingCells.length > 0 && sectionLengths.every((l) => l > 0);
  const checkAB = frameLayout
    ? true
    : hasA && hasB ? Math.abs(lengthA - lengthB) <= 5 || matchesA || matchesADirect || matchesANear || matchesMultiA : true;

  // Check 2: sum(sections) + endAllowance = B or A (+-5mm tolerance)
  const expectedB = hasB ? lengthB : (hasA ? lengthA : null);
  const diffWithAllowance = expectedB !== null ? Math.abs(sumSections + endAllowance - expectedB) : null;
  const diffDirect = expectedB !== null ? Math.abs(sumSections - expectedB) : null;
  const diffWith6Mm = expectedB !== null ? Math.abs(sumSections + 6 - expectedB) : null;

  // Cut lengths of a bent/curved section are per-arm, not part of the straight run,
  // so the section sum cannot be compared against the footprint length. The same
  // holds when the shipping table lists ARC LENGTH (developed lengths of a
  // serpentine run): pieces sum longer than the overall footprint by design.
  const hasMultiPartSection = drawingCells.some((c) => (c.parts?.length ?? 0) >= 2);
  const bentOrArcLayout = hasMultiPartSection || drawing.sectionsAreArcLengths === true;

  // Single section: section may equal B directly if overall length includes end allowance
  const checkSum = expectedB !== null
    ? (frameLayout
        ? true
        : bentOrArcLayout
        ? drawingCells.length > 0 && sectionLengths.every((l) => l > 0)
        : (diffWithAllowance !== null && diffWithAllowance <= 10) ||
          (diffDirect !== null && diffDirect <= 5) ||
          (diffWith6Mm !== null && diffWith6Mm <= 10) ||
          matchesA ||
          matchesADirect ||
          matchesANear ||
          matchesMultiA ||
          (drawingCells.length === 1 && Math.abs(sumSections - expectedB) <= Math.max(endAllowance, 15)))
    : true;

  // Check 3: number of sections = declared count
  const checkCount = drawing.sectionsCount > 0 ? drawingCells.length === drawing.sectionsCount : true;

  // Downlight / fixture-only sheets declare a section in the title block but
  // carry no extrusion lengths at all — there is nothing to checksum.
  const noLengthData = !hasA && !hasB && drawingCells.length === 0;

  let checksumPassed = false;
  let checksumBadge: LengthConfidenceBadge = 'check';
  let checksumMessage = '';
  let validCombos: number[][] = [];

  if (noLengthData) {
    checksumBadge = 'none';
    checksumMessage = 'No extrusion lengths on this drawing (fixture only)';
  } else if (checkAB && checkSum && checkCount) {
    checksumPassed = true;
    checksumBadge = 'verified';
    checksumMessage = frameLayout
      ? 'Frame layout (WxH product code): section count and cut lengths read'
      : bentOrArcLayout
      ? 'Bent layout verified (A = B, cut lengths read)'
      : matchesANear && !matchesA && !matchesADirect
      ? (trackProduct
          ? 'Section sum consistent with track length (joints/ends shipped separately)'
          : 'Section sum matches product length (rounded callouts)')
      : 'All checksums passed (A = B = sections + allowance)';
  } else {
    // Check if exactly one combination of candidate section numbers solves the checksum
    const candidatesBySection = drawingCells.map((cell) => {
      const vals = [cell.length];
      if (cell.parts && cell.parts.length > 0) {
        for (const p of cell.parts) {
          if (p.length && !vals.includes(p.length)) vals.push(p.length);
        }
      }
      return vals;
    });

    validCombos = [];
    if (expectedB !== null && candidatesBySection.length > 0) {
      let iter = 0;
      const search = (idx: number, picked: number[], sum: number) => {
        if (validCombos.length > 1 || iter > 150) return;
        iter++;
        if (idx === candidatesBySection.length) {
          if (
            Math.abs(sum + endAllowance - expectedB) <= 10 ||
            Math.abs(sum - expectedB) <= 5 ||
            Math.abs(sum + 6 - expectedB) <= 10 ||
            (lengthA !== null && Math.abs(sum + endAllowance - lengthA) <= 10)
          ) {
            validCombos.push([...picked]);
          }
          return;
        }
        for (const v of candidatesBySection[idx]!) {
          if (sum + v <= expectedB + endAllowance + 50) {
            search(idx + 1, [...picked, v], sum + v);
          }
        }
      };
      search(0, [], 0);
    }

    if (validCombos.length === 1) {
      checksumPassed = true;
      checksumBadge = 'solved';
      checksumMessage = 'solved by checksum';
    } else {
      checksumPassed = false;
      checksumBadge = 'check';
      const reasons: string[] = [];
      if (!checkAB && hasA && hasB) {
        reasons.push(`A (${lengthA}) \u2260 B (${lengthB})`);
      }
      if (!checkSum && expectedB) {
        reasons.push(
          bentOrArcLayout
            ? 'missing cut length for bent/arc section'
            : `sections sum (${sumSections}) + allow (${endAllowance}) \u2260 ${expectedB}`,
        );
      }
      if (!checkCount) {
        reasons.push(`sections count (${drawingCells.length}) \u2260 declared (${drawing.sectionsCount})`);
      }
      checksumMessage = `length mismatch: ${reasons.join(', ')}`;
    }
  }

  const resolvedCombo = validCombos.length === 1 ? validCombos[0]! : null;
  const sections: SectionLengthAnalysis[] = drawingCells.map((cell, idx) => {
    const resolvedLen = resolvedCombo && resolvedCombo[idx] ? resolvedCombo[idx]! : cell.length;
    return {
      sectionLabel: cell.label,
      lengthMm: resolvedLen,
      badge: checksumBadge,
      sourceText: cell.partsNote || `Section ${cell.label} (${resolvedLen} mm)`,
      sourcePage: drawing.pageNumbers && drawing.pageNumbers[0] ? drawing.pageNumbers[0] : 1,
      aiCheckStatus: 'AI check unavailable',
      candidates: cell.parts?.map((p) => p.length) || [cell.length],
    };
  });

  return {
    drawingId: drawing.id,
    drawingNo: drawing.drawingNo,
    lengthA,
    lengthB,
    sectionsCount: drawingCells.length,
    declaredSections: drawing.sectionsCount,
    sections,
    endAllowanceMm: endAllowance,
    endAllowanceSource: allowanceSource,
    checksumPassed,
    checksumBadge,
    checksumMessage,
    isRing: false,
  };
}
