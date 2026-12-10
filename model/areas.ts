import type { AreaEntry } from './types';

/**
 * Expands area entries into a flat sequence of area names, one per unit.
 * E.g. [{ name: 'Kitchen', qty: 2 }, { name: 'Hall', qty: 1 }] -> ['Kitchen', 'Kitchen', 'Hall']
 */
export function expandAreas(areas: AreaEntry[]): string[] {
  return areas.flatMap((a) => Array.from({ length: a.qty }, () => a.name));
}

/**
 * Returns the area name for a specific 0-based unit index.
 */
export function getAreaForUnit(areas: AreaEntry[], unitIndex: number): string {
  return expandAreas(areas)[unitIndex] ?? '';
}

/**
 * Consumes `qty` consecutive area tags starting at `startIndex`.
 */
export function getAreasForPacking(
  areas: AreaEntry[],
  startIndex: number,
  qty: number,
): string[] {
  const result: string[] = [];
  for (let i = 0; i < qty; i++) {
    result.push(getAreaForUnit(areas, startIndex + i));
  }
  return result;
}
