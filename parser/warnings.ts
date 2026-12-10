/**
 * Cross-check warnings — arithmetic checks as signals, never blocking.
 * Produces human-readable warning messages.
 */

import type { ParsedSection } from './section-parser';

export interface ParserWarning {
  type: 'section-count-mismatch' | 'length-missing' | 'qty-mismatch' |
        'length-sum-mismatch' | 'unknown-label' | 'no-drawing-number' |
        'empty-field';
  message: string;
  severity: 'info' | 'warning' | 'error';
}

/**
 * Check that the number of sections found matches the declared count.
 * A drawing whose sections split into more extrusion cuts may declare the cut
 * count instead of the shipped-section count; that is a match, not a miss.
 */
export function checkSectionCount(
  found: number,
  declared: number | null,
  sections?: ParsedSection[],
  multiAxis = false,
): ParserWarning | null {
  if (declared === null) return null;
  // A plus/cross formation ships as one fixture that is built from 4 arms, so
  // the arm count never matches the "ships in 1 section" note.
  if (multiAxis) return null;
  if (found !== declared) {
    if (sections && found < declared) {
      const ecNumbers = new Set<number>();
      for (const s of sections) {
        for (const p of s.parts ?? []) {
          if (typeof p.ecNumber === 'number') ecNumbers.add(p.ecNumber);
        }
      }
      if (ecNumbers.size === declared) return null;
    }
    return {
      type: 'section-count-mismatch',
      message: `Found ${found} section${found !== 1 ? 's' : ''} but drawing declares ${declared}. Check the section labels.`,
      severity: 'warning',
    };
  }
  return null;
}

/**
 * Check that no section has a missing (zero) length.
 */
export function checkMissingLengths(
  sections: ParsedSection[],
): ParserWarning[] {
  return sections
    .filter(s => s.length === 0)
    .map(s => ({
      type: 'length-missing' as const,
      message: `Section ${s.label} has no length. Enter it manually.`,
      severity: 'warning' as const,
    }));
}

/**
 * Check qty vs area table total.
 */
export function checkQtyVsAreas(
  qty: number | null,
  areaTotal: number,
): ParserWarning | null {
  if (qty === null || areaTotal === 0) return null;
  if (qty !== areaTotal) {
    return {
      type: 'qty-mismatch',
      message: `Drawing qty is ${qty} but area table totals ${areaTotal}. Verify the quantity.`,
      severity: 'warning',
    };
  }
  return null;
}

/**
 * Check that sum of section lengths + 2 end caps ≈ overall length.
 * Only for straight drawings (not rings or angled).
 */
export function checkLengthSum(
  sections: ParsedSection[],
  overallLength: number | null,
  endCapSize: number | null,
  isRing: boolean,
  multiAxis = false,
): ParserWarning | null {
  if (isRing || multiAxis || overallLength === null || overallLength === 0) return null;
  if (sections.length === 0) return null;

  const sectionSum = sections.reduce((sum, s) => sum + s.length, 0);
  const endCaps = endCapSize !== null ? endCapSize * 2 : 0;
  const total = sectionSum + endCaps;
  const diff = Math.abs(total - overallLength);

  if (diff > 12) {
    return {
      type: 'length-sum-mismatch',
      message: `Sections (${sectionSum}mm) + end caps (${endCaps}mm) = ${total}mm, but overall length is ${overallLength}mm (diff: ${diff}mm). Check section lengths.`,
      severity: 'warning',
    };
  }
  return null;
}

/**
 * Generate all warnings for a parsed drawing.
 */
export function generateWarnings(params: {
  sections: ParsedSection[];
  declaredSectionCount: number | null;
  qty: number | null;
  areaTotal: number;
  overallLength: number | null;
  endCapSize: number | null;
  isRing: boolean;
  drawingNo: string;
  emptyFields: string[];
  /** Plus/cross formation: two span lengths and multiple arms, not one run. */
  multiAxis?: boolean;
}): ParserWarning[] {
  const warnings: ParserWarning[] = [];

  const countWarn = checkSectionCount(
    params.sections.length,
    params.declaredSectionCount,
    params.sections,
    params.multiAxis,
  );
  if (countWarn) warnings.push(countWarn);

  warnings.push(...checkMissingLengths(params.sections));

  const qtyWarn = checkQtyVsAreas(params.qty, params.areaTotal);
  if (qtyWarn) warnings.push(qtyWarn);

  const lengthWarn = checkLengthSum(
    params.sections,
    params.overallLength,
    params.endCapSize,
    params.isRing,
    params.multiAxis,
  );
  if (lengthWarn) warnings.push(lengthWarn);

  if (!params.drawingNo) {
    warnings.push({
      type: 'no-drawing-number',
      message: 'No drawing number found. Please enter it manually.',
      severity: 'error',
    });
  }

  for (const field of params.emptyFields) {
    warnings.push({
      type: 'empty-field',
      message: `Could not read "${field}". Enter it manually.`,
      severity: 'info',
    });
  }

  return warnings;
}
