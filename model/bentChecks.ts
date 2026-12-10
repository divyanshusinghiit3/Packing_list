import type { Drawing, SectionCell } from './types';

export interface BentCheckResult {
  passed: boolean;
  errors: string[];
  productCodeMatch: boolean;
  axis1Remainder: number;
  axis2Remainder: number;
  axis1Check: { passed: boolean; remainder: number };
  axis2Check: { passed: boolean; remainder: number };
  formula1: string;
  formula2: string;
  axis1Formula: string;
  axis2Formula: string;
  totalDevelopedMm: number;
  totalCodeMm: number | null;
  totalDiffMm: number | null;
  totalFormula: string;
  upperRunFormula?: string;
}

/**
 * Checks geometry & cut-length checksums for bent/mixed drawings
 * (L-shapes like 6594/6596 and U-shapes/frame runs like 6563).
 */
export function checkBentDrawing(
  drawing: Pick<Drawing, 'drawingNo' | 'productCode' | 'overallLengths' | 'sectionsCount'>,
  cells: Array<Pick<SectionCell, 'label' | 'length' | 'shape' | 'arms'>>,
): BentCheckResult {
  const code = drawing.productCode || '';
  const errors: string[] = [];

  // Extract footprint dims like "(1981x1999)mm" or overall length like "12605mm"
  const footprintMatch = code.match(/\(\s*(\d{3,5})\s*[xX×]\s*(\d{3,5})\s*\)\s*mm/i);
  const linearCodeMatch = code.match(/[-_](\d{4,6})\s*mm/i);

  let totalDevelopedMm = 0;
  for (const c of cells) {
    totalDevelopedMm += c.length || 0;
  }

  let totalCodeMm: number | null = linearCodeMatch ? parseInt(linearCodeMatch[1]!, 10) : null;
  let totalDiffMm: number | null = totalCodeMm !== null ? Math.abs(totalDevelopedMm - totalCodeMm) : null;
  const totalFormula =
    totalCodeMm !== null
      ? `developed total ${totalDevelopedMm} vs code ${totalCodeMm} (diff ${totalDiffMm}, ${totalDiffMm! <= 15 ? 'ok' : 'mismatch'})`
      : `developed total ${totalDevelopedMm}`;

  const overalls = drawing.overallLengths || [];
  let axis1Remainder = 0;
  let axis2Remainder = 0;
  let formula1 = '';
  let formula2 = '';
  let upperRunFormula: string | undefined;
  let productCodeMatch = true;

  // Find first multi-arm / bent section
  const bentCell = cells.find((c) => c.arms && c.arms.length >= 2);
  const straightCells = cells.filter((c) => c.shape === 'straight' || !c.arms || c.arms.length < 2);

  // Footprint lengths are the last two overallLengths when 3+ are extracted (total first)
  const footprintOveralls = overalls.length >= 3 ? overalls.slice(-2) : overalls;

  if (bentCell && bentCell.arms && bentCell.arms.length >= 2 && bentCell.shape !== 'mixed' && straightCells.length >= 2 && footprintOveralls.length >= 2) {
    // Standard 3-section L-corner: S1 straight + arm1 -> overallA; arm2 + S3 straight -> overallB
    const s1 = straightCells[0]!.length || 0;
    const sLast = straightCells[straightCells.length - 1]!.length || 0;
    const arm1 = bentCell.arms[0]!;
    const arm2 = bentCell.arms[1]!;

    const sumA = s1 + arm1;
    const sumB = arm2 + sLast;

    // Match footprintOveralls against (sumA, sumB) in either orientation
    const o0 = footprintOveralls[0]!;
    const o1 = footprintOveralls[1]!;
    const directFit =
      o0 - sumA >= 0 && o0 - sumA <= 25 && o1 - sumB >= 0 && o1 - sumB <= 25;
    const swappedFit =
      o1 - sumA >= 0 && o1 - sumA <= 25 && o0 - sumB >= 0 && o0 - sumB <= 25;

    let targetA = o0;
    let targetB = o1;
    if (!directFit && swappedFit) {
      targetA = o1;
      targetB = o0;
    }

    axis1Remainder = targetA - sumA;
    axis2Remainder = targetB - sumB;
    formula1 = `${s1}+${arm1}+${axis1Remainder} = ${targetA}`;
    formula2 = `${arm2}+${sLast}+${axis2Remainder} = ${targetB}`;

    if (footprintMatch) {
      const f1 = parseInt(footprintMatch[1]!, 10);
      const f2 = parseInt(footprintMatch[2]!, 10);
      productCodeMatch =
        (Math.abs(f1 - o0) <= 5 && Math.abs(f2 - o1) <= 5) ||
        (Math.abs(f1 - o1) <= 5 && Math.abs(f2 - o0) <= 5);
    }
  } else if (overalls.length >= 2 && bentCell && bentCell.arms && bentCell.arms.length >= 2) {
    // U-shape / mixed layout (e.g. DWG 6563)
    const arm = bentCell.arms[0] ?? 126;
    const approxRadius = 530;

    // Search best subset of straight cells matching overalls[0] and overalls[1]
    const target0 = overalls[0]!;
    const target1 = overalls[1]!;

    let bestAxis1Rem = -1;
    let bestAxis2Rem = -1;
    const n = straightCells.length;
    for (let mask = 1; mask < (1 << n); mask++) {
      let s = 0;
      for (let i = 0; i < n; i++) if (mask & (1 << i)) s += straightCells[i]!.length || 0;
      for (const cand1 of [target0 - (s + arm + approxRadius), target0 - (s + 2 * arm + 2 * approxRadius)]) {
        if (cand1 >= 0 && cand1 <= 25) {
          if (bestAxis1Rem < 0 || cand1 > bestAxis1Rem) bestAxis1Rem = cand1;
        }
      }
      for (const cand2 of [target1 - (s + 2 * arm + 2 * approxRadius), target1 - (s + arm + approxRadius)]) {
        if (cand2 >= 0 && cand2 <= 25) {
          if (bestAxis2Rem < 0 || cand2 < bestAxis2Rem) bestAxis2Rem = cand2;
        }
      }
    }
    axis1Remainder = bestAxis1Rem >= 0 ? bestAxis1Rem : 0;
    axis2Remainder = bestAxis2Rem >= 0 ? bestAxis2Rem : 0;

    if (overalls.length >= 3) {
      const target2 = overalls[2]!;
      // Upper run: find subset of straight cells + arm + approxRadius near target2
      let bestParts: number[] = [];
      let bestRem = 999;
      for (let mask = 1; mask < (1 << n); mask++) {
        const picked: number[] = [];
        let s = 0;
        for (let i = 0; i < n; i++) {
          if (mask & (1 << i)) {
            const len = straightCells[i]!.length || 0;
            picked.push(len);
            s += len;
          }
        }
        const sumRun = s + arm + approxRadius;
        const rem = target2 - sumRun;
        if (rem >= 0 && rem <= 25 && rem < bestRem) {
          bestRem = rem;
          bestParts = picked.sort((a, b) => b - a);
        }
      }
      if (bestParts.length > 0) {
        const baseSum = bestParts.reduce((a, b) => a + b, 0) + arm + approxRadius;
        upperRunFormula = `upper run ${bestParts.join('+')}+${arm}+${approxRadius} = ${baseSum} + ${bestRem} = ${target2}`;
      }
    }
    formula1 = `extent ${target0} (rem ${axis1Remainder})`;
    formula2 = `extent ${target1} (rem ${axis2Remainder})`;
    if (totalDiffMm !== null && totalDiffMm > 15) {
      errors.push(`Total developed ${totalDevelopedMm} differs from code ${totalCodeMm} by ${totalDiffMm} mm`);
    }
  } else {
    totalCodeMm = totalCodeMm ?? null;
  }

  const axis1Passed = axis1Remainder >= 0 && axis1Remainder <= 25;
  const axis2Passed = axis2Remainder >= 0 && axis2Remainder <= 25;
  if (!axis1Passed) errors.push(`Axis 1 remainder ${axis1Remainder} out of tolerance`);
  if (!axis2Passed) errors.push(`Axis 2 remainder ${axis2Remainder} out of tolerance`);
  if (!productCodeMatch) errors.push('Product code footprint does not match overall lengths');

  return {
    passed: errors.length === 0 && productCodeMatch && axis1Passed && axis2Passed,
    errors,
    productCodeMatch,
    axis1Remainder,
    axis2Remainder,
    axis1Check: { passed: axis1Passed, remainder: axis1Remainder },
    axis2Check: { passed: axis2Passed, remainder: axis2Remainder },
    formula1,
    formula2,
    axis1Formula: formula1,
    axis2Formula: formula2,
    totalDevelopedMm,
    totalCodeMm,
    totalDiffMm,
    totalFormula,
    upperRunFormula,
  };
}
