/**
 * 3D Downlight & Modular Fixture Stacking and Void-Space Mixing Engine.
 *
 * Uses exact 3D orthogonal bin packing with Floor-Restricted + Top-Clipped
 * Maximal Empty Cuboids so:
 *  - Every item physically satisfies box L x W x H dimensions with zero overlap.
 *  - Upper layers always rest cleanly on flat item tops below (no mid-air float).
 *  - Any remaining 3D void space inside an open box is packed with smaller
 *    compatible downlights across drawings.
 *  - Existing boxes can be analyzed for exact remaining void capacity.
 */

import { calculatePackagingWeightKg, DEFAULT_PACKAGING_KG_PER_M2 } from './stacking';

export interface Dims3D {
  l: number;
  w: number;
  h: number;
}

export interface DownlightPackItem {
  id?: string;
  drawingId: string;
  drawingNo: string;
  family: string;
  profileLabel: string;
  locationId: string;
  lightNo: number;
  cellId: string;
  sectionLabel: string;
  areaTag: string;
  dimsMm: Dims3D;
  weightKg: number;
  /** Target pieces per box from profile catalog or packing rule when provided. */
  pcsPerBox?: number | null;
  userEdited?: boolean;
}

export interface FreeSpaceCuboid {
  x: number;
  y: number;
  z: number;
  l: number;
  w: number;
  h: number;
}

export interface PlacedDownlightItem {
  item: DownlightPackItem;
  x: number;
  y: number;
  z: number;
  dx: number;
  dy: number;
  dz: number;
}

export interface PackedDownlightBox {
  placed: PlacedDownlightItem[];
  boundingMm: Dims3D;
  outerDimsCm: { l: number; w: number; h: number };
  totalWeightKg: number;
  itemsWeightKg: number;
  fillPct: number;
  voidVolumeMm3: number;
  freeSpaces: FreeSpaceCuboid[];
  layoutSummary: string;
}

/** Fixed standard downlight carton dimensions in cm & mm (60 x 60 x 16 cm). */
export const FIXED_DOWNLIGHT_CARTON_CM = { l: 60, w: 60, h: 16 } as const;
export const FIXED_DOWNLIGHT_CARTON_MM: Dims3D = { l: 600, w: 600, h: 160 };
/** Standard packing/manufacturing tolerance on fixed 60 x 60 x 16 cm downlight cartons (10-20 mm). */
export const DOWNLIGHT_TOLERANCE_MM = 20;

/** Master carton internal 3D placement envelope in mm (60 x 60 x 16 cm + 20 mm tolerance). */
export const DEFAULT_DOWNLIGHT_ENVELOPE_MM: Dims3D = {
  l: 600 + DOWNLIGHT_TOLERANCE_MM,
  w: 600 + DOWNLIGHT_TOLERANCE_MM,
  h: 160 + DOWNLIGHT_TOLERANCE_MM,
};

/**
 * Determine the fixed standard downlight carton envelope (mm) needed for placing an item.
 * Keeps fixed 60x60x16 cm (+10-20mm tolerance); extends L only for elongated fixtures > 620 mm.
 * Pass `nominal` to drop the tolerance padding (used to prefer a true 60x60x16 carton
 * whenever the pieces really fit without the tolerance allowance).
 */
export function getFixedEnvelopeForItemMm(dimsMm: Dims3D, nominal = false): Dims3D {
  const pad = nominal ? 0 : DOWNLIGHT_TOLERANCE_MM;
  const longest = Math.max(dimsMm.l, dimsMm.w, dimsMm.h);
  const shortest = Math.min(dimsMm.l, dimsMm.w, dimsMm.h);

  // Oversized length items (e.g. GlowLine 670mm / 970mm) keep W=60cm and H=16cm
  if (longest > FIXED_DOWNLIGHT_CARTON_MM.l + DOWNLIGHT_TOLERANCE_MM) {
    return {
      l: Math.ceil(longest / 10) * 10 + 10,
      w: FIXED_DOWNLIGHT_CARTON_MM.w,
      h: Math.max(FIXED_DOWNLIGHT_CARTON_MM.h + pad, shortest),
    };
  }

  // Standard items (<= 620 mm): allow internal height fit if nominal spec > 180 mm,
  // while final outer carton dims remain fixed at 60 x 60 x 16 cm unless grown.
  return {
    l: FIXED_DOWNLIGHT_CARTON_MM.l + pad,
    w: FIXED_DOWNLIGHT_CARTON_MM.w + pad,
    h: Math.max(FIXED_DOWNLIGHT_CARTON_MM.h + pad, shortest),
  };
}

/**
 * Resolve final carton dimensions (cm) from placed items & used bounding box.
 * The standard downlight carton stays 60 x 60 x 16 cm when the placed items
 * physically fit inside it (+20 mm tolerance). Taller/wider batches (e.g. 203 mm
 * cubes stacked two high) grow each axis just enough to cover the real bounding
 * box so a "60 x 60 x 16" label never hides an impossible pack.
 */
export function resolveFixedCartonDimsCm(
  placed: PlacedDownlightItem[],
  boundingMm: Dims3D,
): { l: number; w: number; h: number } {
  const maxAllowedStdMm = FIXED_DOWNLIGHT_CARTON_MM.l + DOWNLIGHT_TOLERANCE_MM;
  const itemLongest = Math.max(
    0,
    ...placed.flatMap((p) => [p.item.dimsMm.l, p.item.dimsMm.w, p.item.dimsMm.h]),
  );

  if (itemLongest > maxAllowedStdMm) {
    const realL = Math.max(boundingMm.l, boundingMm.w, itemLongest);
    let lCm = Math.max(FIXED_DOWNLIGHT_CARTON_CM.l, Math.ceil(realL / 10));
    if (itemLongest === realL && lCm * 10 === realL) {
      lCm += 1;
    }
    return {
      l: lCm,
      w: Math.max(
        FIXED_DOWNLIGHT_CARTON_CM.w,
        Math.ceil(Math.min(boundingMm.l, boundingMm.w) / 10),
      ),
      h: Math.max(FIXED_DOWNLIGHT_CARTON_CM.h, Math.ceil(boundingMm.h / 10)),
    };
  }

  const growCm = (usedMm: number, baseCm: number): number =>
    Math.max(baseCm, Math.ceil(usedMm / 10));

  return {
    l: growCm(boundingMm.l, FIXED_DOWNLIGHT_CARTON_CM.l),
    w: growCm(boundingMm.w, FIXED_DOWNLIGHT_CARTON_CM.w),
    h: growCm(boundingMm.h, FIXED_DOWNLIGHT_CARTON_CM.h),
  };
}

/** Generate all unique orthogonal rotations [dx, dy, dz] of a 3D box. */
export function getDistinctOrientations(dims: Dims3D): Array<[number, number, number]> {
  const { l, w, h } = dims;
  const raw: Array<[number, number, number]> = [
    [l, w, h],
    [w, l, h],
    [l, h, w],
    [h, l, w],
    [w, h, l],
    [h, w, l],
  ];
  const seen = new Set<string>();
  const unique: Array<[number, number, number]> = [];
  // Prefer flatter / wider-base orientations first (smallest Z height, then L >= W)
  raw.sort((a, b) => {
    if (a[2] !== b[2]) return a[2] - b[2];
    if (a[0] !== b[0]) return b[0] - a[0];
    return b[1] - a[1];
  });
  for (const o of raw) {
    const key = `${o[0]}x${o[1]}x${o[2]}`;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(o);
    }
  }
  return unique;
}

/**
 * Maximum number of identical cuboids that fit a box in a simple uniform grid.
 * Cheap (no 3D solver) and used to derive a physical pcs/box when no configured
 * cap exists, e.g. Moonfull 107: 5 x 5 x 1 = 25 pcs in a 60 x 60 x 16 carton.
 */
export function uniformGridCapacityInBox(
  dimsMm: Dims3D,
  boxDimsCm: { l: number; w: number; h: number },
  toleranceMm: number = DOWNLIGHT_TOLERANCE_MM,
): number {
  if (boxDimsCm.l <= 0 || boxDimsCm.w <= 0 || boxDimsCm.h <= 0) return 0;
  const envelope: Dims3D = {
    l: boxDimsCm.l * 10 + toleranceMm,
    w: boxDimsCm.w * 10 + toleranceMm,
    h: boxDimsCm.h * 10 + toleranceMm,
  };
  let best = 0;
  for (const [dx, dy, dz] of getDistinctOrientations(dimsMm)) {
    const nx = Math.floor(envelope.l / dx);
    const ny = Math.floor(envelope.w / dy);
    const nz = Math.floor(envelope.h / dz);
    best = Math.max(best, nx * ny * nz);
  }
  return best;
}

function cuboidVolume(c: { l: number; w: number; h: number }): number {
  return Math.max(0, c.l) * Math.max(0, c.w) * Math.max(0, c.h);
}

function containsCuboid(outer: FreeSpaceCuboid, inner: FreeSpaceCuboid): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.z >= outer.z &&
    inner.x + inner.l <= outer.x + outer.l &&
    inner.y + inner.w <= outer.y + outer.w &&
    inner.z + inner.h <= outer.z + outer.h
  );
}

function pruneSubsumedCuboids(cuboids: FreeSpaceCuboid[]): FreeSpaceCuboid[] {
  const nonEmpty = cuboids.filter((c) => c.l > 0 && c.w > 0 && c.h > 0);
  // Sort larger volume first so subsumption check skips inner small boxes fast
  nonEmpty.sort((a, b) => cuboidVolume(b) - cuboidVolume(a));

  const kept: FreeSpaceCuboid[] = [];
  for (let i = 0; i < nonEmpty.length; i++) {
    const cand = nonEmpty[i]!;
    let subsumed = false;
    for (let j = 0; j < kept.length; j++) {
      if (containsCuboid(kept[j]!, cand)) {
        subsumed = true;
        break;
      }
    }
    if (!subsumed) {
      kept.push(cand);
    }
  }
  return kept;
}

/**
 * Merge adjacent upper-shelf free cuboids that share the exact same [z, z+h] band
 * and align cleanly along one horizontal axis. Allows multi-unit top layers to span
 * flat neighboring item tops cleanly without overhanging into empty air.
 */
function mergeAdjacentShelfCuboids(cuboids: FreeSpaceCuboid[]): FreeSpaceCuboid[] {
  const byZBand = new Map<string, FreeSpaceCuboid[]>();
  const floorOrOther: FreeSpaceCuboid[] = [];

  for (const c of cuboids) {
    if (c.z === 0) {
      floorOrOther.push(c);
    } else {
      const key = `${c.z}:${c.h}`;
      const list = byZBand.get(key) || [];
      list.push(c);
      byZBand.set(key, list);
    }
  }

  const mergedUpper: FreeSpaceCuboid[] = [];
  for (const list of byZBand.values()) {
    const working = [...list];
    let changed = true;
    let guard = 0;
    while (changed && guard < 40 && working.length <= 60) {
      changed = false;
      guard++;
      outerLoop: for (let i = 0; i < working.length; i++) {
        for (let j = i + 1; j < working.length; j++) {
          const a = working[i]!;
          const b = working[j]!;
          // Touching along X with identical Y span
          if (a.y === b.y && a.w === b.w) {
            if (a.x + a.l === b.x) {
              working.push({ x: a.x, y: a.y, z: a.z, l: a.l + b.l, w: a.w, h: a.h });
              changed = true;
              break outerLoop;
            }
            if (b.x + b.l === a.x) {
              working.push({ x: b.x, y: b.y, z: b.z, l: a.l + b.l, w: a.w, h: a.h });
              changed = true;
              break outerLoop;
            }
          }
          // Touching along Y with identical X span
          if (a.x === b.x && a.l === b.l) {
            if (a.y + a.w === b.y) {
              working.push({ x: a.x, y: a.y, z: a.z, l: a.l, w: a.w + b.w, h: a.h });
              changed = true;
              break outerLoop;
            }
            if (b.y + b.w === a.y) {
              working.push({ x: b.x, y: b.y, z: b.z, l: a.l, w: a.w + b.w, h: a.h });
              changed = true;
              break outerLoop;
            }
          }
        }
      }
      if (changed) {
        const deduped = pruneSubsumedCuboids(working);
        working.length = 0;
        working.push(...deduped);
      }
    }
    mergedUpper.push(...working);
  }

  return pruneSubsumedCuboids([...floorOrOther, ...mergedUpper]);
}

/**
 * Subtract placed item box P from every intersecting free space cuboid.
 * Upper +Z space is clipped strictly to P's XY footprint so nothing floats in air.
 */
export function subtractPlacedFromFreeSpaces(
  freeSpaces: FreeSpaceCuboid[],
  px: number,
  py: number,
  pz: number,
  dx: number,
  dy: number,
  dz: number,
): FreeSpaceCuboid[] {
  const px2 = px + dx;
  const py2 = py + dy;
  const pz2 = pz + dz;
  const nextSpaces: FreeSpaceCuboid[] = [];

  for (const f of freeSpaces) {
    const fx2 = f.x + f.l;
    const fy2 = f.y + f.w;
    const fz2 = f.z + f.h;

    const intersects =
      px < fx2 && px2 > f.x && py < fy2 && py2 > f.y && pz < fz2 && pz2 > f.z;

    if (!intersects) {
      nextSpaces.push(f);
      continue;
    }

    // Side remainders stay on f's existing base Z (preserves gravity support)
    if (px > f.x) {
      nextSpaces.push({ x: f.x, y: f.y, z: f.z, l: px - f.x, w: f.w, h: f.h });
    }
    if (px2 < fx2) {
      nextSpaces.push({ x: px2, y: f.y, z: f.z, l: fx2 - px2, w: f.w, h: f.h });
    }
    if (py > f.y) {
      nextSpaces.push({ x: f.x, y: f.y, z: f.z, l: f.l, w: py - f.y, h: f.h });
    }
    if (py2 < fy2) {
      nextSpaces.push({ x: f.x, y: py2, z: f.z, l: f.l, w: fy2 - py2, h: f.h });
    }
    // Below remainder
    if (pz > f.z) {
      nextSpaces.push({ x: f.x, y: f.y, z: f.z, l: f.l, w: f.w, h: pz - f.z });
    }
    // Above remainder clipped strictly to placed item's XY footprint
    if (pz2 < fz2) {
      const topX = Math.max(f.x, px);
      const topX2 = Math.min(fx2, px2);
      const topY = Math.max(f.y, py);
      const topY2 = Math.min(fy2, py2);
      if (topX2 > topX && topY2 > topY) {
        nextSpaces.push({
          x: topX,
          y: topY,
          z: pz2,
          l: topX2 - topX,
          w: topY2 - topY,
          h: fz2 - pz2,
        });
      }
    }
  }

  return mergeAdjacentShelfCuboids(nextSpaces);
}

interface PlacementCandidate {
  x: number;
  y: number;
  z: number;
  dx: number;
  dy: number;
  dz: number;
  score: number[];
}

function compareScores(a: number[], b: number[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i]! !== b[i]!) return a[i]! - b[i]!;
  }
  return 0;
}

/**
 * Find the best void-minimizing, gravity-supported placement for an item in freeSpaces.
 */
export function findBestPlacement(
  freeSpaces: FreeSpaceCuboid[],
  itemDims: Dims3D,
  currentBounding: Dims3D,
): PlacementCandidate | null {
  const orientations = getDistinctOrientations(itemDims);
  const curVol = cuboidVolume(currentBounding);
  let best: PlacementCandidate | null = null;

  for (const f of freeSpaces) {
    for (const [dx, dy, dz] of orientations) {
      if (dx <= f.l && dy <= f.w && dz <= f.h) {
        const newL = Math.max(currentBounding.l, f.x + dx);
        const newW = Math.max(currentBounding.w, f.y + dy);
        const newH = Math.max(currentBounding.h, f.z + dz);
        const newVol = newL * newW * newH;

        const heightGrowth = currentBounding.h > 0 ? Math.max(0, newH - currentBounding.h) : 0;
        const volGrowth = newVol - curVol;
        const xyFootprint = dx * dy;
        const minSlack = Math.min(f.l - dx, f.w - dy, f.h - dz);
        // When another layer cannot fit above dz in free cuboid f, prefer minimal XY footprint
        // (e.g. 120x120x140 upright in a 160mm-tall box -> 5x5=25 instead of 5x4=20).
        const minEdge = Math.min(itemDims.l, itemDims.w, itemDims.h);
        const topRemainderUseless = f.h - dz < minEdge;

        const score = [
          volGrowth,
          heightGrowth,
          f.z,
          topRemainderUseless ? xyFootprint : dz * 1000,
          minSlack,
          f.y * 10000 + f.x,
        ];

        if (!best || compareScores(score, best.score) < 0) {
          best = { x: f.x, y: f.y, z: f.z, dx, dy, dz, score };
        }
      }
    }
  }

  return best;
}

export interface FixedBoxPackResult {
  fitsAll: boolean;
  placed: PlacedDownlightItem[];
  unplaced: DownlightPackItem[];
  freeSpaces: FreeSpaceCuboid[];
  boundingMm: Dims3D;
  fillPct: number;
  voidVolumeMm3: number;
}

/**
 * Pack as many items as physically fit inside a fixed-dimension container (mm).
 * Optionally starts from an already-populated free-space state.
 */
export function packItemsIntoFixedBox3D(
  items: DownlightPackItem[],
  containerMm: Dims3D,
  sortItems: boolean = true,
  useVoidPlacement: boolean = false,
): FixedBoxPackResult {
  const ordered = sortItems
    ? [...items].sort((a, b) => {
        const volDiff = cuboidVolume(b.dimsMm) - cuboidVolume(a.dimsMm);
        if (volDiff !== 0) return volDiff;
        const maxEdgeDiff =
          Math.max(b.dimsMm.l, b.dimsMm.w, b.dimsMm.h) -
          Math.max(a.dimsMm.l, a.dimsMm.w, a.dimsMm.h);
        if (maxEdgeDiff !== 0) return maxEdgeDiff;
        if (a.drawingNo !== b.drawingNo) return a.drawingNo.localeCompare(b.drawingNo);
        return a.lightNo - b.lightNo;
      })
    : [...items];

  let freeSpaces: FreeSpaceCuboid[] = [
    { x: 0, y: 0, z: 0, l: containerMm.l, w: containerMm.w, h: containerMm.h },
  ];
  const placed: PlacedDownlightItem[] = [];
  const unplaced: DownlightPackItem[] = [];
  const curBounding: Dims3D = { l: 0, w: 0, h: 0 };

  for (const item of ordered) {
    const candidate = useVoidPlacement
      ? findBestVoidPlacement(freeSpaces, item.dimsMm)
      : findBestPlacement(freeSpaces, item.dimsMm, curBounding);
    if (!candidate) {
      unplaced.push(item);
      continue;
    }

    placed.push({
      item,
      x: candidate.x,
      y: candidate.y,
      z: candidate.z,
      dx: candidate.dx,
      dy: candidate.dy,
      dz: candidate.dz,
    });
    curBounding.l = Math.max(curBounding.l, candidate.x + candidate.dx);
    curBounding.w = Math.max(curBounding.w, candidate.y + candidate.dy);
    curBounding.h = Math.max(curBounding.h, candidate.z + candidate.dz);

    freeSpaces = subtractPlacedFromFreeSpaces(
      freeSpaces,
      candidate.x,
      candidate.y,
      candidate.z,
      candidate.dx,
      candidate.dy,
      candidate.dz,
    );
  }

  const totalContainerVol = Math.max(1, cuboidVolume(containerMm));
  const usedItemsVol = placed.reduce((s, p) => s + cuboidVolume(p.item.dimsMm), 0);
  const voidVolumeMm3 = Math.max(0, totalContainerVol - usedItemsVol);
  const fillPct = Math.min(100, Math.round((usedItemsVol / totalContainerVol) * 100));

  return {
    fitsAll: unplaced.length === 0,
    placed,
    unplaced,
    freeSpaces,
    boundingMm: curBounding,
    fillPct,
    voidVolumeMm3,
  };
}

/**
 * Check if a list of items physically fits inside a box with given cm dimensions.
 */
export function canFitItemsInBox3D(
  items: DownlightPackItem[],
  boxDimsCm: { l: number; w: number; h: number },
  toleranceMm: number = DOWNLIGHT_TOLERANCE_MM,
): boolean {
  if (items.length === 0) return true;
  if (boxDimsCm.l <= 0 || boxDimsCm.w <= 0 || boxDimsCm.h <= 0) return false;

  const containers: Dims3D[] = [
    {
      l: boxDimsCm.l * 10 + toleranceMm,
      w: boxDimsCm.w * 10 + toleranceMm,
      h: boxDimsCm.h * 10 + toleranceMm,
    },
    {
      l: boxDimsCm.w * 10 + toleranceMm,
      w: boxDimsCm.l * 10 + toleranceMm,
      h: boxDimsCm.h * 10 + toleranceMm,
    },
  ];

  // Try fixed-container greedy 3D packing (both volume-growth and void-grid modes) and uniform grid
  for (const container of containers) {
    if (packItemsIntoFixedBox3D(items, container, true, false).fitsAll) {
      return true;
    }
    if (packItemsIntoFixedBox3D(items, container, true, true).fitsAll) {
      return true;
    }
    if (tryUniformGridFit(items, container)) {
      return true;
    }
  }

  // Fallback: run unrestricted pool packer and check if the tight produced carton fits within boxDimsCm
  const longestItemEdge = Math.max(
    ...items.flatMap((it) => [it.dimsMm.l, it.dimsMm.w, it.dimsMm.h]),
  );
  const geomItems = items.map((it) => (it.pcsPerBox ? { ...it, pcsPerBox: null } : it));
  const masterPooled = packDownlightPool(geomItems, {
    allowMixing: true,
    maxEnvelopeMm: {
      l: Math.max(DEFAULT_DOWNLIGHT_ENVELOPE_MM.l, longestItemEdge),
      w: DEFAULT_DOWNLIGHT_ENVELOPE_MM.w,
      h: Math.max(DEFAULT_DOWNLIGHT_ENVELOPE_MM.h, ...items.map((it) => Math.min(it.dimsMm.l, it.dimsMm.w, it.dimsMm.h))),
    },
    maxBoxWeightKg: Number.POSITIVE_INFINITY,
  });
  if (masterPooled.length === 1) {
    const bb = masterPooled[0]!.boundingMm;
    const limL = boxDimsCm.l * 10 + toleranceMm;
    const limW = boxDimsCm.w * 10 + toleranceMm;
    const limH = boxDimsCm.h * 10 + toleranceMm;
    if (
      ((bb.l <= limL && bb.w <= limW) || (bb.w <= limL && bb.l <= limW)) &&
      bb.h <= limH
    ) {
      return true;
    }
  }

  return false;
}

export interface DownlightBoxValidation {
  fits: boolean;
  oversized: boolean;
  planText: string;
  reason?: string;
}

/**
 * Shared validation helper for fixed 60 x 60 x 16 cm downlight cartons (+-10-20 mm tolerance)
 * and extended linear fixtures (> 620 mm). Checks dimension bounds, pcs/box share, and 3D cuboid fit.
 */
export function validateDownlightBoxAllocation(
  items: DownlightPackItem[],
  boxDimsCm: { l: number; w: number; h: number },
): DownlightBoxValidation {
  const stdPlanText = `${FIXED_DOWNLIGHT_CARTON_CM.l} × ${FIXED_DOWNLIGHT_CARTON_CM.w} × ${FIXED_DOWNLIGHT_CARTON_CM.h} cm`;
  if (items.length === 0) {
    return { fits: true, oversized: false, planText: stdPlanText };
  }

  const longestItemMm = Math.max(
    ...items.flatMap((it) => [it.dimsMm.l, it.dimsMm.w, it.dimsMm.h]),
  );
  const tolCm = DOWNLIGHT_TOLERANCE_MM / 10; // 2 cm (20 mm)
  const minStdL = FIXED_DOWNLIGHT_CARTON_CM.l - tolCm; // 58
  const minStdW = FIXED_DOWNLIGHT_CARTON_CM.w - tolCm; // 58
  const minStdH = FIXED_DOWNLIGHT_CARTON_CM.h - tolCm; // 14
  const maxStdL = FIXED_DOWNLIGHT_CARTON_CM.l + tolCm; // 62
  const maxStdW = FIXED_DOWNLIGHT_CARTON_CM.w + tolCm; // 62
  const maxStdH = FIXED_DOWNLIGHT_CARTON_CM.h + tolCm; // 18

  if (longestItemMm > FIXED_DOWNLIGHT_CARTON_MM.l + DOWNLIGHT_TOLERANCE_MM) {
    const suggested = suggestCompactBoxDimsForItems(items);
    const planText = suggested ? `${suggested.l} × ${suggested.w} × ${suggested.h} cm` : 'larger carton';
    const fits = canFitItemsInBox3D(items, boxDimsCm, DOWNLIGHT_TOLERANCE_MM);
    const maxAllowL = Math.max(maxStdL, (suggested?.l ?? maxStdL) + 5);
    const maxAllowW = Math.max(maxStdW, (suggested?.w ?? maxStdW) + 5);
    const maxAllowH = Math.max(maxStdH, (suggested?.h ?? maxStdH) + 5);
    const oversized = fits && (boxDimsCm.l > maxAllowL || boxDimsCm.w > maxAllowW || boxDimsCm.h > maxAllowH);
    return {
      fits,
      oversized,
      planText,
      reason: fits ? undefined : `smaller than needed (downlight 3D fit needs approx ${planText})`,
    };
  }

  const underStdMin =
    (boxDimsCm.l > 0 && boxDimsCm.l < minStdL) ||
    (boxDimsCm.w > 0 && boxDimsCm.w < minStdW) ||
    (boxDimsCm.h > 0 && boxDimsCm.h < minStdH);
  if (underStdMin) {
    return {
      fits: false,
      oversized: false,
      planText: stdPlanText,
      reason: `smaller than needed (downlight box needs approx ${stdPlanText})`,
    };
  }

  const fits = canFitItemsInBox3D(items, boxDimsCm, DOWNLIGHT_TOLERANCE_MM);
  if (!fits) {
    return {
      fits: false,
      oversized: false,
      planText: stdPlanText,
      reason: `smaller than needed (downlight 3D fit needs approx ${stdPlanText})`,
    };
  }

  const allHaveCap = items.every(
    (it) => it.pcsPerBox != null && (it.pcsPerBox > 1 || (it.userEdited && it.pcsPerBox > 0)),
  );
  if (allHaveCap) {
    const share = items.reduce((acc, it) => acc + 1 / it.pcsPerBox!, 0);
    if (share > 1.0 + 1e-6) {
      return {
        fits: false,
        oversized: false,
        planText: stdPlanText,
        reason: `Downlight capacity exceeded (more pieces than allowed per ${stdPlanText} box)`,
      };
    }
    const oversized = isNecessarilyGrownBox(boxDimsCm, items);
    return { fits: true, oversized, planText: stdPlanText };
  }

  const oversized = isNecessarilyGrownBox(boxDimsCm, items);
  return {
    fits,
    oversized,
    planText: stdPlanText,
    reason: fits ? undefined : `smaller than needed (downlight 3D fit needs approx ${stdPlanText})`,
  };
}

/**
 * A carton bigger than the standard 60x60x16 is only reported as oversize when
 * it exceeds what these pieces physically require (+20 mm). Cartons that grew
 * just enough for tall/wide fixtures are correctly labelled, not penalised.
 */
function isNecessarilyGrownBox(
  boxDimsCm: { l: number; w: number; h: number },
  items: DownlightPackItem[],
): boolean {
  const tolCm = DOWNLIGHT_TOLERANCE_MM / 10;
  const maxStdL = FIXED_DOWNLIGHT_CARTON_CM.l + tolCm;
  const maxStdW = FIXED_DOWNLIGHT_CARTON_CM.w + tolCm;
  const maxStdH = FIXED_DOWNLIGHT_CARTON_CM.h + tolCm;
  if (boxDimsCm.l <= maxStdL && boxDimsCm.w <= maxStdW && boxDimsCm.h <= maxStdH) {
    return false;
  }
  const required = suggestCompactBoxDimsForItems(items);
  if (!required) return true;
  return (
    boxDimsCm.l > Math.max(maxStdL, required.l + tolCm) ||
    boxDimsCm.w > Math.max(maxStdW, required.w + tolCm) ||
    boxDimsCm.h > Math.max(maxStdH, required.h + tolCm)
  );
}

/**
 * Find placement inside an already-bounded void space maximizing local grid fill
 * so repeated items pack cleanly row-by-row without fragmenting the cuboid.
 */
function findBestVoidPlacement(
  freeSpaces: FreeSpaceCuboid[],
  itemDims: Dims3D,
  cornerFirst: boolean = false,
  preferNarrowFootprintX: boolean = false,
): PlacementCandidate | null {
  const orientations = getDistinctOrientations(itemDims);
  const minEdge = Math.min(itemDims.l, itemDims.w, itemDims.h);
  let best: PlacementCandidate | null = null;

  for (const f of freeSpaces) {
    for (const [dx, dy, dz] of orientations) {
      if (dx <= f.l && dy <= f.w && dz <= f.h) {
        const nx = Math.floor(f.l / dx);
        const ny = Math.floor(f.w / dy);
        const nz = Math.floor(f.h / dz);
        const gridFit = nx * ny * nz;
        const minSlack = Math.min(f.l - dx, f.w - dy, f.h - dz);
        const heightPriority = f.h - dz < minEdge ? dx * dy : dz;

        const score = cornerFirst
          ? [f.z, f.y, f.x, heightPriority, preferNarrowFootprintX ? dx : -dx, minSlack]
          : [f.z, -gridFit, f.y, f.x, minSlack];

        if (!best || compareScores(score, best.score) < 0) {
          best = { x: f.x, y: f.y, z: f.z, dx, dy, dz, score };
        }
      }
    }
  }

  return best;
}

/**
 * Count how many additional units of `candidateDims` can physically fit in `freeSpaces`.
 */
export function countFitInVoidSpace(
  freeSpaces: FreeSpaceCuboid[],
  candidateDims: Dims3D,
  maxCount: number = 64,
): number {
  if (freeSpaces.length === 0) return 0;
  let spaces = freeSpaces.map((f) => ({ ...f }));
  let count = 0;

  while (count < maxCount) {
    const cand = findBestVoidPlacement(spaces, candidateDims);
    if (!cand) break;
    count++;
    spaces = subtractPlacedFromFreeSpaces(
      spaces,
      cand.x,
      cand.y,
      cand.z,
      cand.dx,
      cand.dy,
      cand.dz,
    );
  }
  return count;
}

/** Try uniform 3D grid fit if all items share identical dimensions. */
function tryUniformGridFit(
  items: DownlightPackItem[],
  maxEnvelopeMm: Dims3D,
): { placed: PlacedDownlightItem[]; boundingMm: Dims3D; gridDesc: string } | null {
  if (items.length === 0) return null;
  const first = items[0]!.dimsMm;
  const allSame = items.every(
    (it) => it.dimsMm.l === first.l && it.dimsMm.w === first.w && it.dimsMm.h === first.h,
  );
  if (!allSame) return null;

  const count = items.length;
  const orientations = getDistinctOrientations(first);

  let bestChoice: {
    dx: number;
    dy: number;
    dz: number;
    nx: number;
    ny: number;
    nz: number;
    bound: Dims3D;
    vol: number;
  } | null = null;

  for (const [dx, dy, dz] of orientations) {
    const maxNx = Math.floor(maxEnvelopeMm.l / dx);
    const maxNy = Math.floor(maxEnvelopeMm.w / dy);
    const maxNz = Math.floor(maxEnvelopeMm.h / dz);
    if (maxNx * maxNy * maxNz < count) continue;

    for (let nz = 1; nz <= maxNz; nz++) {
      for (let ny = 1; ny <= maxNy; ny++) {
        const nx = Math.ceil(count / (ny * nz));
        if (nx > maxNx) continue;
        const lUsed = nx * dx;
        const wUsed = ny * dy;
        const hUsed = nz * dz;
        const boundL = Math.max(lUsed, wUsed);
        const boundW = Math.min(lUsed, wUsed);
        const vol = lUsed * wUsed * hUsed;
        const waste = nx * ny * nz - count;

        const isBetter =
          !bestChoice ||
          vol < bestChoice.vol ||
          (vol === bestChoice.vol && waste < bestChoice.nx * bestChoice.ny * bestChoice.nz - count) ||
          (vol === bestChoice.vol && hUsed < bestChoice.bound.h);

        if (isBetter) {
          bestChoice = {
            dx,
            dy,
            dz,
            nx,
            ny,
            nz,
            bound: { l: boundL, w: boundW, h: hUsed },
            vol,
          };
        }
      }
    }
  }

  if (!bestChoice) return null;

  const { dx, dy, dz, nx, ny } = bestChoice;
  const placed: PlacedDownlightItem[] = [];
  for (let idx = 0; idx < count; idx++) {
    const k = Math.floor(idx / (nx * ny));
    const rem = idx % (nx * ny);
    const j = Math.floor(rem / nx);
    const i = rem % nx;
    placed.push({
      item: items[idx]!,
      x: i * dx,
      y: j * dy,
      z: k * dz,
      dx,
      dy,
      dz,
    });
  }

  const realL = Math.max(...placed.map((p) => p.x + p.dx));
  const realW = Math.max(...placed.map((p) => p.y + p.dy));
  const realH = Math.max(...placed.map((p) => p.z + p.dz));

  return {
    placed,
    boundingMm: { l: realL, w: realW, h: realH },
    gridDesc: `${Math.min(count, nx)}×${Math.min(Math.ceil(count / nx), ny)}×${Math.ceil(count / (nx * ny))} (${dx}×${dy}×${dz}mm)`,
  };
}

/**
 * Compute fixed standard downlight carton dimensions (cm) for a set of items.
 * Standard items always receive fixed 60 x 60 x 16 cm; oversized or multi-layer
 * full batches step cleanly on the fixed 60/61 cm base while satisfying 3D dims.
 */
export function suggestCompactBoxDimsForItems(
  items: DownlightPackItem[],
  maxEnvelopeMm: Dims3D = FIXED_DOWNLIGHT_CARTON_MM,
): { l: number; w: number; h: number; fillPct: number; layoutSummary: string } | null {
  if (items.length === 0) return null;

  const firstEnvelope = getFixedEnvelopeForItemMm(items[0]!.dimsMm);
  const baseEnvelope: Dims3D = items.reduce(
    (acc, it) => {
      const env = getFixedEnvelopeForItemMm(it.dimsMm);
      return {
        l: Math.max(acc.l, env.l),
        w: Math.max(acc.w, env.w),
        h: Math.max(acc.h, env.h),
      };
    },
    firstEnvelope,
  );

  // Respect larger caller-provided envelope (e.g. multi-layer full batch up to 42cm tall)
  const targetEnvelope: Dims3D = {
    l: Math.max(baseEnvelope.l, Math.min(maxEnvelopeMm.l, 610)),
    w: Math.max(baseEnvelope.w, Math.min(maxEnvelopeMm.w, 610)),
    h: Math.max(baseEnvelope.h, maxEnvelopeMm.h),
  };

  // First try fitting inside the 1-layer fixed carton (60x60x16, or 61x61x21, or 98x60x16)
  const singleLayerGrid = tryUniformGridFit(items, baseEnvelope);
  if (singleLayerGrid) {
    const fixedDims = resolveFixedCartonDimsCm(singleLayerGrid.placed, singleLayerGrid.boundingMm);
    const usedVol = items.reduce((s, it) => s + cuboidVolume(it.dimsMm), 0);
    const boxVol = Math.max(1, fixedDims.l * 10 * fixedDims.w * 10 * fixedDims.h * 10);
    return {
      l: fixedDims.l,
      w: fixedDims.w,
      h: fixedDims.h,
      fillPct: Math.min(100, Math.round((usedVol / boxVol) * 100)),
      layoutSummary: `${items.length} pcs (${fixedDims.l}×${fixedDims.w}×${fixedDims.h} cm)`,
    };
  }

  // Try multi-layer uniform grid (e.g. 36 pcs Ara small 59 or 24 pcs Nova Medium 62 in fixed 60x60 base)
  const multiGrid = tryUniformGridFit(items, targetEnvelope);
  if (multiGrid) {
    const fixedDims = resolveFixedCartonDimsCm(multiGrid.placed, multiGrid.boundingMm);
    const usedVol = items.reduce((s, it) => s + cuboidVolume(it.dimsMm), 0);
    const boxVol = Math.max(1, fixedDims.l * 10 * fixedDims.w * 10 * fixedDims.h * 10);
    return {
      l: fixedDims.l,
      w: fixedDims.w,
      h: fixedDims.h,
      fillPct: Math.min(100, Math.round((usedVol / boxVol) * 100)),
      layoutSummary: `${items.length} pcs (${fixedDims.l}×${fixedDims.w}×${fixedDims.h} cm)`,
    };
  }

  // Mixed items: test the nominal standard 60x60x16 carton first (no tolerance
  // inflation), then the +20 mm envelope, then allow height expansion if needed.
  const candidateEnvelopes: Dims3D[] = [
    { ...FIXED_DOWNLIGHT_CARTON_MM },
    baseEnvelope,
    { l: baseEnvelope.w, w: baseEnvelope.l, h: baseEnvelope.h },
    targetEnvelope,
    { l: targetEnvelope.l, w: targetEnvelope.w, h: targetEnvelope.h * 2 },
  ];

  let bestRes: FixedBoxPackResult | null = null;
  for (const env of candidateEnvelopes) {
    for (const useVoid of [true, false]) {
      const res = packItemsIntoFixedBox3D(items, env, true, useVoid);
      if (res.fitsAll) {
        bestRes = res;
        break;
      }
    }
    if (bestRes) break;
  }

  if (!bestRes) {
    const maxEdge = Math.max(
      1,
      ...items.flatMap((it) => [it.dimsMm.l, it.dimsMm.w, it.dimsMm.h]),
    );
    const guaranteedEnvelope: Dims3D = {
      l: Math.max(targetEnvelope.l, maxEdge * items.length),
      w: Math.max(targetEnvelope.w, maxEdge),
      h: Math.max(targetEnvelope.h, maxEdge),
    };
    for (const useVoid of [true, false]) {
      const res = packItemsIntoFixedBox3D(items, guaranteedEnvelope, true, useVoid);
      if (res.fitsAll) {
        bestRes = res;
        break;
      }
    }
  }

  // Never return a carton label for a partial pack: the dimensions must describe
  // every piece that is claimed to be inside the box.
  if (!bestRes || bestRes.placed.length !== items.length) return null;

  const fixedDims = resolveFixedCartonDimsCm(bestRes.placed, bestRes.boundingMm);
  const usedVol = bestRes.placed.reduce((s, p) => s + cuboidVolume(p.item.dimsMm), 0);
  const fixedVol = Math.max(1, fixedDims.l * 10 * fixedDims.w * 10 * fixedDims.h * 10);

  const familySet = Array.from(new Set(bestRes.placed.map((p) => p.item.family)));
  return {
    l: fixedDims.l,
    w: fixedDims.w,
    h: fixedDims.h,
    fillPct: Math.min(100, Math.round((usedVol / fixedVol) * 100)),
    layoutSummary:
      familySet.length > 1
        ? `Mixed (${familySet.length} types, ${bestRes.placed.length} pcs)`
        : `${bestRes.placed.length} pcs (${fixedDims.l}×${fixedDims.w}×${fixedDims.h} cm)`,
  };
}

export interface DownlightPoolOptions {
  maxEnvelopeMm?: Dims3D;
  maxBoxWeightKg?: number;
  packagingKgPerM2?: number;
  allowMixing?: boolean;
  /** Use the exact 60x60x16 envelope without the +20 mm tolerance padding. */
  nominalEnvelope?: boolean;
}

interface OpenCartonState {
  envelope: Dims3D;
  freeSpaces: FreeSpaceCuboid[];
  placed: PlacedDownlightItem[];
  boundingMm: Dims3D;
  itemsWeightKg: number;
  capacityUsed: number;
  allowedMix: boolean;
  familyKey: string;
}

function normalizeDownlightFamilyKey(val: string): string {
  return (val || '').toLowerCase().replace(/[\s\-_.]+/g, '');
}

function finalizeCarton(carton: OpenCartonState, packagingKgPerM2: number): PackedDownlightBox {
  const { placed, boundingMm, itemsWeightKg } = carton;
  const swapXY = boundingMm.w > boundingMm.l;
  const realL = swapXY ? boundingMm.w : boundingMm.l;
  const realW = swapXY ? boundingMm.l : boundingMm.w;
  const realH = boundingMm.h;

  const outerDimsCm = resolveFixedCartonDimsCm(placed, { l: realL, w: realW, h: realH });
  const { l: lCm, w: wCm, h: hCm } = outerDimsCm;

  const tareKg = calculatePackagingWeightKg(lCm, wCm, hCm, packagingKgPerM2);
  const totalWeightKg = Math.round((itemsWeightKg + tareKg) * 100) / 100;

  const fixedContainerMm = { l: lCm * 10, w: wCm * 10, h: hCm * 10 };
  const freeSpaces = subtractManyFromContainer(placed, fixedContainerMm, swapXY);
  const containerVol = Math.max(1, cuboidVolume(fixedContainerMm));
  const usedVol = placed.reduce((s, p) => s + cuboidVolume(p.item.dimsMm), 0);
  const voidVolumeMm3 = Math.max(0, containerVol - usedVol);
  const fillPct = Math.min(100, Math.round((usedVol / containerVol) * 100));

  const seenFamilyKeys = new Map<string, string>();
  for (const p of placed) {
    const key = normalizeDownlightFamilyKey(p.item.family || p.item.profileLabel);
    if (key && !seenFamilyKeys.has(key)) {
      seenFamilyKeys.set(key, p.item.family);
    }
  }
  const distinctFamilies = Array.from(seenFamilyKeys.values());
  const layoutSummary =
    distinctFamilies.length > 1
      ? `Mixed (${distinctFamilies.length} types, ${placed.length} pcs)`
      : `${distinctFamilies[0] || 'Downlight'} · ${placed.length} pcs`;

  return {
    placed,
    boundingMm: { l: realL, w: realW, h: realH },
    outerDimsCm,
    totalWeightKg,
    itemsWeightKg,
    fillPct,
    voidVolumeMm3,
    freeSpaces,
    layoutSummary,
  };
}

function subtractManyFromContainer(
  placed: PlacedDownlightItem[],
  containerMm: Dims3D,
  swapXY: boolean,
): FreeSpaceCuboid[] {
  let spaces: FreeSpaceCuboid[] = [
    { x: 0, y: 0, z: 0, l: containerMm.l, w: containerMm.w, h: containerMm.h },
  ];
  for (const p of placed) {
    const px = swapXY ? p.y : p.x;
    const py = swapXY ? p.x : p.y;
    const dx = swapXY ? p.dy : p.dx;
    const dy = swapXY ? p.dx : p.dy;
    spaces = subtractPlacedFromFreeSpaces(spaces, px, py, p.z, dx, dy, p.dz);
  }
  return spaces;
}

type PoolPlacementMode = 'void' | 'compact' | 'strip_narrow' | 'strip_wide';

function selectPoolCandidate(
  freeSpaces: FreeSpaceCuboid[],
  itemDims: Dims3D,
  currentBounding: Dims3D,
  mode: PoolPlacementMode,
): PlacementCandidate | null {
  if (mode === 'compact') {
    return findBestPlacement(freeSpaces, itemDims, currentBounding);
  }
  if (mode === 'strip_narrow') {
    return findBestVoidPlacement(freeSpaces, itemDims, true, true);
  }
  if (mode === 'strip_wide') {
    return findBestVoidPlacement(freeSpaces, itemDims, true, false);
  }
  return findBestVoidPlacement(freeSpaces, itemDims, false, false);
}

function runDownlightPoolStrategy(
  sorted: DownlightPackItem[],
  options: DownlightPoolOptions,
  mode: PoolPlacementMode,
): PackedDownlightBox[] {
  const maxBoxWeightKg = options.maxBoxWeightKg ?? 25;
  const packagingKgPerM2 = options.packagingKgPerM2 ?? DEFAULT_PACKAGING_KG_PER_M2;
  const allowMixing = options.allowMixing !== false;

  const openCartons: OpenCartonState[] = [];

  for (const item of sorted) {
    const itemCapShare =
      item.pcsPerBox && item.pcsPerBox > 0 ? 1 / item.pcsPerBox : 0;
    const itemFamKey = normalizeDownlightFamilyKey(item.family);
    const itemVolMm3 = cuboidVolume(item.dimsMm);
    let bestCarton: OpenCartonState | null = null;
    let bestPlacement: PlacementCandidate | null = null;

    // 1. Try fitting into the void space of existing open fixed cartons
    for (const carton of openCartons) {
      if (
        !allowMixing &&
        normalizeDownlightFamilyKey(carton.familyKey) !== itemFamKey
      ) {
        continue;
      }

      // Strictly respect provided pcsPerBox capacity share inside mixed/pool cartons
      if (itemCapShare > 0 && carton.capacityUsed + itemCapShare > 1.0 + 1e-6) {
        continue;
      }

      const cand = selectPoolCandidate(carton.freeSpaces, item.dimsMm, carton.boundingMm, mode);
      if (!cand) continue;

      // When mixing distinct luminaire families inside one carton, reserve realistic
      // partition & driver clearance (volume <= 62%, base floor <= 76% of envelope).
      if (carton.placed.length > 0) {
        const distinctOtherFam = carton.placed.some(
          (p) => normalizeDownlightFamilyKey(p.item.family) !== itemFamKey,
        );
        if (distinctOtherFam) {
          const envVol = Math.max(1, carton.envelope.l * carton.envelope.w * carton.envelope.h);
          const envFloor = Math.max(1, carton.envelope.l * carton.envelope.w);
          const placedVol = carton.placed.reduce((s, p) => s + cuboidVolume(p.item.dimsMm), 0);
          const placedFloor = carton.placed.reduce(
            (s, p) => s + (p.z === 0 ? p.dx * p.dy : 0),
            0,
          );
          const itemFloor = cand.z === 0 ? cand.dx * cand.dy : 0;
          if (
            (placedVol + itemVolMm3) / envVol > 0.62 ||
            (placedFloor + itemFloor) / envFloor > 0.76
          ) {
            continue;
          }
        }
      }

      // Weight check (against fixed carton dimensions)
      if (item.weightKg > 0 && carton.placed.length > 0) {
        const fixedEnvelopeCm = {
          l: Math.round(carton.envelope.l / 10),
          w: Math.round(carton.envelope.w / 10),
          h: Math.round(carton.envelope.h / 10),
        };
        const tareKg = calculatePackagingWeightKg(
          fixedEnvelopeCm.l,
          fixedEnvelopeCm.w,
          fixedEnvelopeCm.h,
          packagingKgPerM2,
        );
        if (carton.itemsWeightKg + item.weightKg + tareKg > maxBoxWeightKg) {
          continue;
        }
      }

      if (!bestPlacement || compareScores(cand.score, bestPlacement.score) < 0) {
        bestCarton = carton;
        bestPlacement = cand;
      }
    }

    if (bestCarton && bestPlacement) {
      bestCarton.placed.push({
        item,
        x: bestPlacement.x,
        y: bestPlacement.y,
        z: bestPlacement.z,
        dx: bestPlacement.dx,
        dy: bestPlacement.dy,
        dz: bestPlacement.dz,
      });
      bestCarton.boundingMm.l = Math.max(bestCarton.boundingMm.l, bestPlacement.x + bestPlacement.dx);
      bestCarton.boundingMm.w = Math.max(bestCarton.boundingMm.w, bestPlacement.y + bestPlacement.dy);
      bestCarton.boundingMm.h = Math.max(bestCarton.boundingMm.h, bestPlacement.z + bestPlacement.dz);
      bestCarton.itemsWeightKg += item.weightKg;
      bestCarton.capacityUsed += itemCapShare;
      bestCarton.freeSpaces = subtractPlacedFromFreeSpaces(
        bestCarton.freeSpaces,
        bestPlacement.x,
        bestPlacement.y,
        bestPlacement.z,
        bestPlacement.dx,
        bestPlacement.dy,
        bestPlacement.dz,
      );
      continue;
    }

    // 2. Open a new fixed downlight carton sized cleanly for this item
    const itemEnv = getFixedEnvelopeForItemMm(item.dimsMm, options.nominalEnvelope === true);
    const newEnv: Dims3D = options.maxEnvelopeMm
      ? {
          l: Math.max(options.maxEnvelopeMm.l, itemEnv.l),
          w: Math.max(options.maxEnvelopeMm.w, itemEnv.w),
          h: Math.max(options.maxEnvelopeMm.h, itemEnv.h),
        }
      : itemEnv;

    const initFree: FreeSpaceCuboid[] = [
      { x: 0, y: 0, z: 0, l: newEnv.l, w: newEnv.w, h: newEnv.h },
    ];
    const cand = selectPoolCandidate(initFree, item.dimsMm, { l: 0, w: 0, h: 0 }, mode);
    if (!cand) continue;

    const newCarton: OpenCartonState = {
      envelope: newEnv,
      freeSpaces: subtractPlacedFromFreeSpaces(
        initFree,
        cand.x,
        cand.y,
        cand.z,
        cand.dx,
        cand.dy,
        cand.dz,
      ),
      placed: [
        {
          item,
          x: cand.x,
          y: cand.y,
          z: cand.z,
          dx: cand.dx,
          dy: cand.dy,
          dz: cand.dz,
        },
      ],
      boundingMm: { l: cand.dx, w: cand.dy, h: cand.dz },
      itemsWeightKg: item.weightKg,
      capacityUsed: itemCapShare,
      allowedMix: allowMixing,
      familyKey: item.family,
    };
    openCartons.push(newCarton);
  }

  return openCartons.map((carton) => finalizeCarton(carton, packagingKgPerM2));
}

/**
 * Pack a pool of downlight items into fixed standard 3D cartons (60x60x16 cm).
 * When `allowMixing` is true, remaining items fill void spaces inside open cartons
 * across drawings before opening another carton.
 */
export function packDownlightPool(
  items: DownlightPackItem[],
  options: DownlightPoolOptions = {},
): PackedDownlightBox[] {
  if (items.length === 0) return [];

  const sortByVolume = [...items].sort((a, b) => {
    const volDiff = cuboidVolume(b.dimsMm) - cuboidVolume(a.dimsMm);
    if (volDiff !== 0) return volDiff;
    const maxA = Math.max(a.dimsMm.l, a.dimsMm.w, a.dimsMm.h);
    const maxB = Math.max(b.dimsMm.l, b.dimsMm.w, b.dimsMm.h);
    if (maxB !== maxA) return maxB - maxA;
    if (a.drawingId !== b.drawingId) return a.drawingId.localeCompare(b.drawingId);
    return a.lightNo - b.lightNo;
  });

  const sortByLongest = [...items].sort((a, b) => {
    const maxDiff =
      Math.max(b.dimsMm.l, b.dimsMm.w, b.dimsMm.h) -
      Math.max(a.dimsMm.l, a.dimsMm.w, a.dimsMm.h);
    if (maxDiff !== 0) return maxDiff;
    const volDiff = cuboidVolume(b.dimsMm) - cuboidVolume(a.dimsMm);
    if (volDiff !== 0) return volDiff;
    if (a.drawingId !== b.drawingId) return a.drawingId.localeCompare(b.drawingId);
    return a.lightNo - b.lightNo;
  });

  const dimsKey = (d: Dims3D) => [d.l, d.w, d.h].sort((a, b) => a - b).join('x');

  const packWholeGroupsCandidate = (nominal: boolean): PackedDownlightBox[] => {
    const baseOptions = nominal ? { ...options, nominalEnvelope: true } : options;
    // 1. Group items by normalized family + sorted geometry so full batches pack cleanly first.
    const familyBuckets = new Map<string, DownlightPackItem[]>();
    for (const it of sortByVolume) {
      const k = `${normalizeDownlightFamilyKey(it.family)}|${dimsKey(it.dimsMm)}`;
      const list = familyBuckets.get(k);
      if (list) list.push(it);
      else familyBuckets.set(k, [it]);
    }

    const lockedBoxes: PackedDownlightBox[] = [];
    const partialGroups: Array<{ items: DownlightPackItem[]; dimsSig: string }> = [];

    for (const bucketItems of familyBuckets.values()) {
      const famBoxes = runDownlightPoolStrategy(
        bucketItems,
        { ...baseOptions, allowMixing: false },
        'compact',
      );
      for (const bx of famBoxes) {
        const bxItems = bx.placed.map((p) => p.item);
        const capUsed = bxItems.reduce(
          (s, it) => s + (it.pcsPerBox && it.pcsPerBox > 0 ? 1 / it.pcsPerBox : 0),
          0,
        );
        const firstBxItem = bxItems[0];
        if (!firstBxItem) continue;
        if (capUsed >= 1.0 - 1e-6 || bx.fillPct >= 80) {
          lockedBoxes.push(bx);
        } else {
          partialGroups.push({
            items: bxItems,
            dimsSig: dimsKey(firstBxItem.dimsMm),
          });
        }
      }
    }

    if (partialGroups.length === 0) return lockedBoxes;

    // 2. First merge partial batches with identical luminaire footprint/height (e.g. two 120x120x140 families).
    const sameDimsMerged: Array<{ items: DownlightPackItem[]; dimsSig: string }> = [];
    const sortedForDimsMerge = [...partialGroups].sort((a, b) => b.items.length - a.items.length);
    for (const grp of sortedForDimsMerge) {
      let merged = false;
      for (const target of sameDimsMerged) {
        if (target.dimsSig !== grp.dimsSig) continue;
        const combined = [...target.items, ...grp.items];
        const trial = runDownlightPoolStrategy(
          combined,
          { ...baseOptions, allowMixing: true },
          'compact',
        );
        if (trial.length === 1) {
          target.items = combined;
          merged = true;
          break;
        }
      }
      if (!merged) {
        sameDimsMerged.push({ items: [...grp.items], dimsSig: grp.dimsSig });
      }
    }

    // 3. Consolidate remaining whole groups across shapes only if an entire batch fits cleanly in one box.
    const consolidated: Array<{ items: DownlightPackItem[]; box: PackedDownlightBox }> = [];
    const ascendingBatches = [...sameDimsMerged].sort((a, b) => a.items.length - b.items.length);
    for (const batch of ascendingBatches) {
      let placedIntoExisting = false;
      for (const target of consolidated) {
        const combined = [...target.items, ...batch.items];
        const trial = runDownlightPoolStrategy(
          combined,
          { ...baseOptions, allowMixing: true },
          'compact',
        );
        const firstTrial = trial[0];
        if (trial.length === 1 && firstTrial) {
          target.items = combined;
          target.box = firstTrial;
          placedIntoExisting = true;
          break;
        }
      }
      if (!placedIntoExisting) {
        const [solo] = runDownlightPoolStrategy(
          batch.items,
          { ...baseOptions, allowMixing: true },
          'compact',
        );
        if (solo) {
          consolidated.push({ items: [...batch.items], box: solo });
        }
      }
    }

    return [...lockedBoxes, ...consolidated.map((c) => c.box)];
  };

  const nominalOptions: DownlightPoolOptions | null = options.maxEnvelopeMm
    ? null
    : { ...options, nominalEnvelope: true };

  const candidates = [
    runDownlightPoolStrategy(sortByVolume, options, 'void'),
    runDownlightPoolStrategy(sortByVolume, options, 'compact'),
    runDownlightPoolStrategy(sortByLongest, options, 'void'),
    runDownlightPoolStrategy(sortByVolume, options, 'strip_narrow'),
    runDownlightPoolStrategy(sortByVolume, options, 'strip_wide'),
    ...(nominalOptions
      ? [
          runDownlightPoolStrategy(sortByVolume, nominalOptions, 'void'),
          runDownlightPoolStrategy(sortByVolume, nominalOptions, 'compact'),
        ]
      : []),
    ...(options.allowMixing !== false
      ? [
          packWholeGroupsCandidate(false),
          ...(nominalOptions ? [packWholeGroupsCandidate(true)] : []),
        ]
      : []),
  ];

  const distinctDimsSlots = (arr: PackedDownlightBox[]) =>
    arr.reduce((sum, bx) => {
      const s = new Set(bx.placed.map((p) => dimsKey(p.item.dimsMm)));
      return sum + s.size;
    }, 0);

  const distinctFamilySlots = (arr: PackedDownlightBox[]) =>
    arr.reduce((sum, bx) => {
      const s = new Set(bx.placed.map((p) => normalizeDownlightFamilyKey(p.item.family)));
      return sum + s.size;
    }, 0);

  const avgFill = (arr: PackedDownlightBox[]) =>
    arr.reduce((s, b) => s + b.fillPct, 0) / Math.max(1, arr.length);

  // Pick fewest cartons; on a tie prefer fewer mixed geometries, fewer split families, then highest avg fill.
  return candidates.reduce((best, cur) => {
    if (cur.length !== best.length) {
      return cur.length < best.length ? cur : best;
    }
    const curDims = distinctDimsSlots(cur);
    const bestDims = distinctDimsSlots(best);
    if (curDims !== bestDims) {
      return curDims < bestDims ? cur : best;
    }
    const curFams = distinctFamilySlots(cur);
    const bestFams = distinctFamilySlots(best);
    if (curFams !== bestFams) {
      return curFams < bestFams ? cur : best;
    }
    return avgFill(cur) > avgFill(best) ? cur : best;
  });
}

export interface VoidSpaceFitReport {
  boxContainerMm: Dims3D;
  fillPct: number;
  voidPct: number;
  voidVolumeCm3: number;
  freeSpaces: FreeSpaceCuboid[];
  fitsByStandardSize: Array<{
    label: string;
    dimsMm: Dims3D;
    additionalFitCount: number;
  }>;
  fitsForBoxItems: Array<{
    profile: string;
    dimsMm: Dims3D;
    additionalFitCount: number;
  }>;
}

const STANDARD_DOWNLIGHT_DIM_GROUPS: Array<{ label: string; dimsMm: Dims3D }> = [
  { label: '120×120×140 mm (Ara small / Carina / Orion 92 / Pyxis)', dimsMm: { l: 120, w: 120, h: 140 } },
  { label: '160×160×140 mm (Indus 155 / Nova Small)', dimsMm: { l: 160, w: 160, h: 140 } },
  { label: '100×230×120 mm (Nova Track/Surface / Ara Cyl)', dimsMm: { l: 100, w: 230, h: 120 } },
  { label: '203×203×203 mm (Ara Medium / Moonfull 159 / Tincan)', dimsMm: { l: 203, w: 203, h: 203 } },
  { label: '65×65×410 mm (Lupus BeamSpot / GlowLine 300 / Pendent)', dimsMm: { l: 65, w: 65, h: 410 } },
];

/**
 * Given already-packed items and a box's outer dimensions (cm), analyze exact
 * remaining void space and how many more products fit inside it.
 */
export function analyzeContainerVoidSpace(
  packedItems: DownlightPackItem[],
  boxDimsCm: { l: number; w: number; h: number },
): VoidSpaceFitReport | null {
  if (packedItems.length === 0 || boxDimsCm.l <= 0 || boxDimsCm.w <= 0 || boxDimsCm.h <= 0) {
    return null;
  }

  const containerMm: Dims3D = {
    l: Math.round(boxDimsCm.l * 10),
    w: Math.round(boxDimsCm.w * 10),
    h: Math.round(boxDimsCm.h * 10),
  };

  const allHaveCap = packedItems.every((it) => it.pcsPerBox && it.pcsPerBox > 0);
  const capShare = allHaveCap
    ? packedItems.reduce((s, it) => s + 1 / (it.pcsPerBox as number), 0)
    : 0;
  if (allHaveCap && capShare >= 1.0 - 1e-6) {
    return {
      boxContainerMm: containerMm,
      fillPct: 100,
      voidPct: 0,
      voidVolumeCm3: 0,
      freeSpaces: [],
      fitsByStandardSize: [],
      fitsForBoxItems: packedItems.reduce<
        Array<{ profile: string; dimsMm: Dims3D; additionalFitCount: number }>
      >((acc, it) => {
        if (!acc.some((x) => x.profile === it.profileLabel)) {
          acc.push({ profile: it.profileLabel, dimsMm: it.dimsMm, additionalFitCount: 0 });
        }
        return acc;
      }, []),
    };
  }

  let packRes = packItemsIntoFixedBox3D(packedItems, containerMm, true, true);
  if (!packRes.fitsAll) {
    const swappedContainer: Dims3D = { l: containerMm.w, w: containerMm.l, h: containerMm.h };
    const swappedRes = packItemsIntoFixedBox3D(packedItems, swappedContainer, true, true);
    if (swappedRes.fitsAll) packRes = swappedRes;
  }

  const freeSpaces = packRes.freeSpaces;
  const fitsByStandardSize = STANDARD_DOWNLIGHT_DIM_GROUPS.map((grp) => ({
    label: grp.label,
    dimsMm: grp.dimsMm,
    additionalFitCount: countFitInVoidSpace(freeSpaces, grp.dimsMm, 48),
  })).filter((x) => x.additionalFitCount > 0);

  // Deduplicate item profiles already in the box
  const seenProfiles = new Set<string>();
  const fitsForBoxItems: Array<{ profile: string; dimsMm: Dims3D; additionalFitCount: number }> = [];
  for (const it of packedItems) {
    const key = `${it.profileLabel}|${it.dimsMm.l}x${it.dimsMm.w}x${it.dimsMm.h}`;
    if (seenProfiles.has(key)) continue;
    seenProfiles.add(key);
    const additionalFitCount = countFitInVoidSpace(freeSpaces, it.dimsMm, 48);
    fitsForBoxItems.push({
      profile: it.profileLabel,
      dimsMm: it.dimsMm,
      additionalFitCount,
    });
  }

  return {
    boxContainerMm: containerMm,
    fillPct: packRes.fillPct,
    voidPct: Math.max(0, 100 - packRes.fillPct),
    voidVolumeCm3: Math.round(packRes.voidVolumeMm3 / 1000),
    freeSpaces,
    fitsByStandardSize,
    fitsForBoxItems,
  };
}