/**
 * Location-aware packing pure helper functions.
 */

import type { Drawing, Box, LocationEntry } from './types';

/** Get the declared quantity for a location entry (defaults to 1 if blank/null). */
export function getLocationQuantity(location: LocationEntry): number {
  if (typeof location.qty === 'number' && !isNaN(location.qty) && location.qty > 0) {
    return location.qty;
  }
  return 1;
}

/** Total units across all locations in a drawing (or drawing.qty if no locations). */
export function getDrawingLocationsTotal(drawing: Drawing): number {
  if (drawing.locations && drawing.locations.length > 0) {
    return drawing.locations.reduce((sum, loc) => sum + getLocationQuantity(loc), 0);
  }
  return drawing.qty || 1;
}

/** Get how many units of a given (location, section) have been packed across all boxes. */
export function getPackedQtyForLocationSection(
  boxes: Box[],
  cellId: string,
  locationId: string,
): number {
  let packed = 0;
  for (const box of (boxes || [])) {
    for (const line of (box?.lines || [])) {
      if (line.cellId === cellId && line.locationId === locationId) {
        packed += line.qty;
      }
    }
  }
  return packed;
}

/** Get remaining units of a given (location, section) available for packing. */
export function getRemainingQtyForLocationSection(
  location: LocationEntry,
  cellId: string,
  boxes: Box[],
): number {
  const total = getLocationQuantity(location);
  const packed = getPackedQtyForLocationSection(boxes, cellId, location.id);
  return Math.max(0, total - packed);
}

/** Format a descriptive location area tag (e.g. "9th - Zone A - Office 1") */
export function formatLocationTag(loc: LocationEntry): string {
  const parts = [
    (loc.floor && loc.floor !== '-') ? loc.floor : '',
    (loc.zone && loc.zone !== '-') ? (loc.zone.toLowerCase().startsWith('zone') ? loc.zone : `Zone ${loc.zone}`) : '',
    (loc.area && loc.area !== '-') ? loc.area : '',
  ].filter(Boolean);
  return parts.join(' - ') || (loc.area && loc.area !== '-' ? loc.area : '-');
}

/** Format unit numbers into range string, e.g. [1] -> "1", [1, 2, 3, 4] -> "1-4", [1, 2, 5] -> "1-2, 5" */
export function formatLightNo(unitNumbers?: number[] | null): string {
  if (!unitNumbers || unitNumbers.length === 0) return '-';
  const nums = Array.from(new Set(unitNumbers)).sort((a, b) => a - b);
  const ranges: string[] = [];
  let start = nums[0]!;
  let prev = start;

  for (let i = 1; i < nums.length; i++) {
    const cur = nums[i]!;
    if (cur === prev + 1) {
      prev = cur;
    } else {
      ranges.push(start === prev ? `${start}` : `${start}-${prev}`);
      start = cur;
      prev = cur;
    }
  }
  ranges.push(start === prev ? `${start}` : `${start}-${prev}`);
  return ranges.join(', ');
}

export const formatLightNoRange = formatLightNo;

export interface LiveLightAllocation {
  boxLineLights: Map<string, number[]>;
  locationLights: Map<string, number[]>;
}

/**
 * Live recomputes Light Numbers per drawing by box order.
 * - Walk boxes in box order (Box 1, Box 2...), items inside in item order.
 * - A light gets next number (1, 2, 3...) first time any section appears.
 * - Other sections of the same light (S2, S3...) reuse that number.
 * - Restart at 1 for every drawing.
 * - Pair sections by unit index: k-th unit of S1 & k-th unit of S2 at same location are same light.
 */
export function computeLiveLightAllocations(
  drawings: Drawing[],
  cells: import('./types').SectionCell[],
  boxes: Box[],
): LiveLightAllocation {
  const cellMap = new Map<string, import('./types').SectionCell>(cells.map((c) => [c.id, c]));
  const boxLineLights = new Map<string, number[]>();
  const locationLights = new Map<string, number[]>();

  for (const drawing of drawings) {
    let nextLightNo = 1;
    const unitLightMap = new Map<string, number>();
    const sectionLocPackedCount = new Map<string, number>();

    const getOrig = (b: Box, i: number) => {
      if (b.origNo !== undefined && b.origNo !== null) return b.origNo;
      const m = (b.name || '').match(/\d+/);
      return m ? parseInt(m[0], 10) : (i + 1);
    };
    const boxesSortedByOrig = [...boxes].sort((a, b) => getOrig(a, boxes.indexOf(a)) - getOrig(b, boxes.indexOf(b)));

    for (const box of boxesSortedByOrig) {
      for (let lineIdx = 0; lineIdx < box.lines.length; lineIdx++) {
        const line = box.lines[lineIdx]!;
        const cell = cellMap.get(line.cellId);
        if (!cell || cell.drawingId !== drawing.id) continue;

        const locId = line.locationId || '__default__';
        const secLocKey = `${locId}#${cell.id}`;
        const prevPacked = sectionLocPackedCount.get(secLocKey) || 0;
        const lineQty = line.qty || 0;

        const assignedForThisLine: number[] = [];

        for (let u = 0; u < lineQty; u++) {
          const unitIndex = prevPacked + u;
          const lightKey = `${locId}#${unitIndex}`;
          let lightNo = unitLightMap.get(lightKey);
          if (lightNo === undefined) {
            lightNo = nextLightNo++;
            unitLightMap.set(lightKey, lightNo);
          }
          assignedForThisLine.push(lightNo);
        }

        sectionLocPackedCount.set(secLocKey, prevPacked + lineQty);
        boxLineLights.set(`${box.id}:${lineIdx}`, assignedForThisLine);
      }
    }

    const locs = drawing.locations && drawing.locations.length > 0 ? drawing.locations : [];
    for (const loc of locs) {
      const locId = loc.id;
      const q = getLocationQuantity(loc);
      const locUnits: number[] = [];
      for (let u = 0; u < q; u++) {
        const lightNo = unitLightMap.get(`${locId}#${u}`);
        if (lightNo !== undefined) {
          locUnits.push(lightNo);
        }
      }
      locUnits.sort((a, b) => a - b);
      locationLights.set(`${drawing.id}:${locId}`, locUnits);
    }
  }

  return { boxLineLights, locationLights };
}

/**
 * Assigns or maintains stable per-unit light numbers for location rows in a drawing.
 * - Per drawing, numbers start at 1.
 * - A row with qty q takes q consecutive numbers.
 * - Existing unitNumbers are preserved (stable).
 * - New rows continue after the highest existing unit number.
 * - If forceRenumber is true, numbers all rows sequentially from 1.
 */
export function assignLightNumbers(
  locations: LocationEntry[],
  forceRenumber = false,
): LocationEntry[] {
  if (!locations || locations.length === 0) return [];

  if (forceRenumber) {
    let nextNum = 1;
    return locations.map((loc) => {
      const q = getLocationQuantity(loc);
      const unitNumbers: number[] = [];
      for (let i = 0; i < q; i++) {
        unitNumbers.push(nextNum++);
      }
      return {
        ...loc,
        unitNumbers,
        lightNo: formatLightNo(unitNumbers),
      };
    });
  }

  // Find the highest existing unit number among assigned locations
  let maxNum = 0;
  for (const loc of locations) {
    if (loc.unitNumbers && loc.unitNumbers.length > 0) {
      for (const n of loc.unitNumbers) {
        if (typeof n === 'number' && !isNaN(n) && n > maxNum) {
          maxNum = n;
        }
      }
    }
  }

  return locations.map((loc) => {
    const q = getLocationQuantity(loc);
    let unitNumbers = loc.unitNumbers;

    if (!unitNumbers || unitNumbers.length === 0) {
      unitNumbers = [];
      for (let i = 0; i < q; i++) {
        maxNum++;
        unitNumbers.push(maxNum);
      }
    } else if (unitNumbers.length !== q) {
      // If qty changed, keep starting number or continue
      const start = unitNumbers[0] || (maxNum + 1);
      unitNumbers = [];
      for (let i = 0; i < q; i++) {
        unitNumbers.push(start + i);
      }
      const highestInRow = Math.max(...unitNumbers);
      if (highestInRow > maxNum) maxNum = highestInRow;
    }

    return {
      ...loc,
      unitNumbers,
      lightNo: formatLightNo(unitNumbers),
    };
  });
}