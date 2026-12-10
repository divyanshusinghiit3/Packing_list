/**
 * Geometry-first packing primitives.
 *
 * The old straight packer only used a single-row lane formula (across × high)
 * and a shelf packer. That is fine for one identical profile but wrong for the
 * mixed-profile cartons the factory actually builds: every piece keeps its own
 * W × H rectangle and the bundle must physically fit the carton cross-section
 * with 40 mm of foam on each side (80 mm total per axis) and a 20-40 mm gap
 * between adjacent profiles.
 *
 * This module provides:
 *  - a MaxRects 2D rectangle packer with optional 90° rotation and gaps,
 *  - geometric capacity (how many pieces really fit a given cross-section),
 *  - smallest-carton search over the factory carton buckets (16/21/25 cm, then
 *    whole-cm growth when the profile itself is larger),
 *  - a generic layer planner used by curved/flat stacking (footprints are
 *    packed independently of the straight lane model).
 */

export interface LayoutRect {
  id?: string;
  widthMm: number;
  heightMm: number;
  /** Allow the piece to be turned 90° inside the cross-section (default true). */
  allowRotate?: boolean;
}

export interface PlacedLayoutRect extends LayoutRect {
  xMm: number;
  yMm: number;
  placedWidthMm: number;
  placedHeightMm: number;
  rotated: boolean;
}

export interface CrossSectionLayout {
  fits: boolean;
  placed: PlacedLayoutRect[];
  unplaced: LayoutRect[];
  /** Extent actually used by the pieces (mm), excluding the outer foam. */
  usedWmm: number;
  usedHmm: number;
  /** Container size passed to the packer (mm). */
  containerWmm: number;
  containerHmm: number;
  gapMm: number;
}

export interface PackCrossSectionOptions {
  containerWmm: number;
  containerHmm: number;
  gapMm?: number;
  /** Allow individual/global 90° rotation. */
  allowRotate?: boolean;
}

interface FreeRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function intersects(a: FreeRect, b: FreeRect): boolean {
  return (
    a.x < b.x + b.w &&
    a.x + a.w > b.x &&
    a.y < b.y + b.h &&
    a.y + a.h > b.y
  );
}

function contains(a: FreeRect, b: FreeRect): boolean {
  return (
    b.x >= a.x &&
    b.y >= a.y &&
    b.x + b.w <= a.x + a.w &&
    b.y + b.h <= a.y + a.h
  );
}

/**
 * Split one free rectangle by a newly placed rectangle. Mirrors the classic
 * MaxRects split: left/right full-height slabs plus bottom/top slabs limited to
 * the horizontal overlap, so the four pieces never overlap each other.
 */
function splitFreeRect(free: FreeRect, used: FreeRect): FreeRect[] {
  if (!intersects(free, used)) return [free];
  const out: FreeRect[] = [];
  const freeRight = free.x + free.w;
  const freeBottom = free.y + free.h;
  const usedRight = used.x + used.w;
  const usedBottom = used.y + used.h;

  if (used.x > free.x) {
    out.push({ x: free.x, y: free.y, w: used.x - free.x, h: free.h });
  }
  if (usedRight < freeRight) {
    out.push({ x: usedRight, y: free.y, w: freeRight - usedRight, h: free.h });
  }
  const overlapX0 = Math.max(free.x, used.x);
  const overlapX1 = Math.min(freeRight, usedRight);
  if (overlapX1 > overlapX0) {
    if (used.y > free.y) {
      out.push({ x: overlapX0, y: free.y, w: overlapX1 - overlapX0, h: used.y - free.y });
    }
    if (usedBottom < freeBottom) {
      out.push({ x: overlapX0, y: usedBottom, w: overlapX1 - overlapX0, h: freeBottom - usedBottom });
    }
  }
  return out.filter((r) => r.w > 0.5 && r.h > 0.5);
}

function pruneFreeRects(rects: FreeRect[]): FreeRect[] {
  const kept: FreeRect[] = [];
  for (let i = 0; i < rects.length; i++) {
    const a = rects[i]!;
    let redundant = false;
    for (let j = 0; j < rects.length; j++) {
      if (i === j) continue;
      const b = rects[j]!;
      if (contains(b, a) && (!contains(a, b) || j < i)) {
        redundant = true;
        break;
      }
    }
    if (!redundant) kept.push(a);
  }
  return kept;
}

interface PlacementChoice {
  freeIndex: number;
  x: number;
  y: number;
  w: number;
  h: number;
  rotated: boolean;
  score: [number, number, number, number];
}

function choosePlacement(
  freeRects: FreeRect[],
  inflatedW: number,
  inflatedH: number,
  allowRotate: boolean,
): PlacementChoice | null {
  let best: PlacementChoice | null = null;
  const orientations: Array<{ w: number; h: number; rotated: boolean }> = [
    { w: inflatedW, h: inflatedH, rotated: false },
  ];
  if (allowRotate && Math.abs(inflatedW - inflatedH) > 0.01) {
    orientations.push({ w: inflatedH, h: inflatedW, rotated: true });
  }

  for (let i = 0; i < freeRects.length; i++) {
    const f = freeRects[i]!;
    for (const o of orientations) {
      if (o.w > f.w + 0.01 || o.h > f.h + 0.01) continue;
      const leftoverX = f.w - o.w;
      const leftoverY = f.h - o.h;
      // Bottom-left first (stable stacks), then best short-side fit.
      const score: [number, number, number, number] = [
        f.y,
        Math.min(leftoverX, leftoverY),
        f.x,
        Math.max(leftoverX, leftoverY),
      ];
      if (!best || compareTuple(score, best.score) < 0) {
        best = { freeIndex: i, x: f.x, y: f.y, w: o.w, h: o.h, rotated: o.rotated, score };
      }
    }
  }
  return best;
}

function compareTuple(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    if (av !== bv) return av - bv;
  }
  return 0;
}

type PackOrder = 'area' | 'height' | 'width' | 'maxSide' | 'minSide';

function sortForPacking(
  pieces: LayoutRect[],
  order: PackOrder,
  rotateAll: boolean,
): LayoutRect[] {
  const dims = (p: LayoutRect) =>
    rotateAll
      ? { w: p.heightMm, h: p.widthMm }
      : { w: p.widthMm, h: p.heightMm };
  return [...pieces].sort((a, b) => {
    const da = dims(a);
    const db = dims(b);
    if (order === 'height') return db.h - da.h || db.w - da.w;
    if (order === 'width') return db.w - da.w || db.h - da.h;
    if (order === 'maxSide') {
      return Math.max(db.w, db.h) - Math.max(da.w, da.h) || Math.min(db.w, db.h) - Math.min(da.w, da.h);
    }
    if (order === 'minSide') {
      return Math.min(db.w, db.h) - Math.min(da.w, da.h) || Math.max(db.w, db.h) - Math.max(da.w, da.h);
    }
    return db.w * db.h - da.w * da.h || Math.max(db.w, db.h) - Math.max(da.w, da.h);
  });
}

interface PackStrategy {
  order: PackOrder;
  rotateAll: boolean;
}

// The greedy MaxRects packer is order-sensitive. Trying a small set of
// deterministic orders (and a globally-rotated run) finds the compact
// arrangements the factory actually uses, such as 3 across x 2 high of a
// 53 x 58 profile rotated to 58 x 53 inside a 30 x 21 cm carton.
const PACK_STRATEGIES: PackStrategy[] = [
  { order: 'area', rotateAll: true },
  { order: 'area', rotateAll: false },
  { order: 'height', rotateAll: true },
  { order: 'height', rotateAll: false },
  { order: 'width', rotateAll: true },
  { order: 'width', rotateAll: false },
  { order: 'maxSide', rotateAll: true },
  { order: 'maxSide', rotateAll: false },
  { order: 'minSide', rotateAll: true },
  { order: 'minSide', rotateAll: false },
];

function packOnce(
  pieces: LayoutRect[],
  containerWmm: number,
  containerHmm: number,
  gap: number,
  allowRotate: boolean,
  strategy: PackStrategy,
): CrossSectionLayout {
  const cw = containerWmm;
  const ch = containerHmm;
  // Inflated container: +1 gap so the last right/top piece still fits.
  let freeRects: FreeRect[] = [{ x: 0, y: 0, w: cw + gap, h: ch + gap }];
  const placed: PlacedLayoutRect[] = [];
  const unplaced: LayoutRect[] = [];

  for (const piece of sortForPacking(pieces, strategy.order, strategy.rotateAll)) {
    if (!(piece.widthMm > 0) || !(piece.heightMm > 0)) {
      unplaced.push(piece);
      continue;
    }
    const baseW = strategy.rotateAll ? piece.heightMm : piece.widthMm;
    const baseH = strategy.rotateAll ? piece.widthMm : piece.heightMm;
    const pieceRotate = strategy.rotateAll
      ? false
      : piece.allowRotate !== false && allowRotate;
    const inflatedW = baseW + gap;
    const inflatedH = baseH + gap;
    const choice = choosePlacement(freeRects, inflatedW, inflatedH, pieceRotate);
    if (!choice) {
      unplaced.push(piece);
      continue;
    }

    const used: FreeRect = { x: choice.x, y: choice.y, w: choice.w, h: choice.h };
    const next: FreeRect[] = [];
    for (const f of freeRects) next.push(...splitFreeRect(f, used));
    freeRects = pruneFreeRects(next);

    const placedWidthMm = choice.rotated ? baseH : baseW;
    const placedHeightMm = choice.rotated ? baseW : baseH;
    // `rotated` is relative to the original piece, not to a globally rotated
    // strategy run (where the canvas axes were swapped).
    const rotated = strategy.rotateAll ? !choice.rotated : choice.rotated;
    placed.push({
      ...piece,
      xMm: choice.x,
      yMm: choice.y,
      placedWidthMm,
      placedHeightMm,
      rotated,
    });
  }

  const usedWmm = placed.reduce((m, p) => Math.max(m, p.xMm + p.placedWidthMm), 0);
  const usedHmm = placed.reduce((m, p) => Math.max(m, p.yMm + p.placedHeightMm), 0);
  return {
    fits: unplaced.length === 0,
    placed,
    unplaced,
    usedWmm,
    usedHmm,
    containerWmm: cw,
    containerHmm: ch,
    gapMm: gap,
  };
}

/**
 * Pack rectangles into a cross-section.
 *
 * `containerWmm/Hmm` describe the usable inner area after outer foam. A gap is
 * enforced between adjacent pieces by packing each rectangle inflated by the
 * gap (the right/top edge gap is clipped by the container, so pieces always
 * finish inside the real inner area).
 *
 * Several deterministic MaxRects strategies are evaluated because a single
 * greedy order can miss a valid (and much more compact) arrangement. The first
 * full fit wins; otherwise the strategy that places the most pieces wins.
 */
export function packCrossSection(
  pieces: LayoutRect[],
  options: PackCrossSectionOptions,
): CrossSectionLayout {
  const gap = Math.max(0, options.gapMm ?? 30);
  const allowRotate = options.allowRotate !== false;
  const cw = Math.max(0, options.containerWmm);
  const ch = Math.max(0, options.containerHmm);
  const empty: CrossSectionLayout = {
    fits: pieces.length === 0,
    placed: [],
    unplaced: [...pieces],
    usedWmm: 0,
    usedHmm: 0,
    containerWmm: cw,
    containerHmm: ch,
    gapMm: gap,
  };
  if (pieces.length === 0) return empty;
  if (cw <= 0 || ch <= 0) return empty;

  let best: CrossSectionLayout | null = null;
  for (const strategy of PACK_STRATEGIES) {
    const res = packOnce(pieces, cw, ch, gap, allowRotate, strategy);
    if (res.fits) return res;
    if (
      !best ||
      res.placed.length > best.placed.length ||
      (res.placed.length === best.placed.length &&
        res.usedWmm * res.usedHmm < best.usedWmm * best.usedHmm - 1e-6)
    ) {
      best = res;
    }
  }
  return best ?? empty;
}

/**
 * How many identical pieces physically fit a cross-section. The search uses
 * the real rectangle packer, so it captures mixed row arrangements that a plain
 * lane formula misses. Gaps are tried from the per-call value (or the configured
 * range) and the best result wins.
 */
export function crossSectionCapacity(
  widthMm: number,
  heightMm: number,
  containerWmm: number,
  containerHmm: number,
  gapOptionsMm: number[] = [30],
  allowRotate = true,
): number {
  if (!(widthMm > 0) || !(heightMm > 0) || containerWmm <= 0 || containerHmm <= 0) return 0;
  let best = 0;

  // A carton is symmetric in plan: a 21 x 16 cm carton may be packed with 16 cm
  // across and 21 cm high. The mixed-row packer can find arrangements that only
  // exist in the swapped orientation, so evaluate both.
  const orientations: Array<[number, number]> = [
    [containerWmm, containerHmm],
    [containerHmm, containerWmm],
  ];
  for (const [cw, ch] of orientations) {
    if (!(cw > 0) || !(ch > 0)) continue;
    for (const gap of gapOptionsMm) {
      const g = Math.max(0, gap);
      const inflatedW = widthMm + g;
      const inflatedH = heightMm + g;
      // Loose upper bound based on area; binary search is monotonic in practice.
      const areaBound = ((cw + g) * (ch + g)) / (inflatedW * inflatedH);
      let lo = 1;
      let hi = Math.max(1, Math.min(500, Math.ceil(areaBound) + 2));
      let localBest = 0;
      while (lo <= hi) {
        const mid = Math.floor((lo + hi) / 2);
        const pieces = Array.from({ length: mid }, () => ({
          widthMm,
          heightMm,
          allowRotate,
        }));
        const res = packCrossSection(pieces, {
          containerWmm: cw,
          containerHmm: ch,
          gapMm: g,
          allowRotate,
        });
        if (res.fits) {
          localBest = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      if (localBest > best) best = localBest;
    }
  }
  return best;
}

export interface CrossSectionCandidate {
  wCm: number;
  hCm: number;
  gapMm: number;
  placed: PlacedLayoutRect[];
  unplaced: LayoutRect[];
  usedWmm: number;
  usedHmm: number;
  usedStandard: boolean;
  capacity: number;
}

export interface FindCrossSectionOptions {
  /** Total foam across width / height (default 80 each). */
  foamWMm?: number;
  foamHMm?: number;
  /** Gap values the packer may use; defaults to [20, 30, 40]. */
  gapOptionsMm?: number[];
  /** Nominal gap to prefer when several cartons tie (default 30). */
  preferredGapMm?: number;
  /** Factory carton buckets (mm), smallest first. Default [150, 200, 250]. */
  standardCrossSectionsMm?: number[];
  /** Maximum carton side to consider (mm). Default 1200. */
  maxSideMm?: number;
  allowRotate?: boolean;
}

function outerCm(mm: number): number {
  const cm = Math.max(1, Math.ceil(mm / 10 - 1e-9));
  // Printed factory sizes: 15 -> 16, 20 -> 21, everything else as-is.
  return cm === 15 ? 16 : cm === 20 ? 21 : cm;
}

function snapBucket(requiredMm: number, standards: number[]): number {
  const req = Math.max(1, Math.ceil(requiredMm - 1e-9));
  const std = standards.find((s) => s >= req);
  if (std !== undefined) return std;
  return Math.ceil(req / 10) * 10;
}

function candidateOuterSizes(
  standards: number[],
  foamW: number,
  foamH: number,
  maxPieceSide: number,
  totalAreaMm2: number,
  maxSideMm: number,
): Array<{ w: number; h: number }> {
  const sizes = new Set<string>();
  const add = (w: number, h: number) => {
    if (w <= 0 || h <= 0) return;
    if (w > maxSideMm || h > maxSideMm) return;
    // Prefer W >= H so the long profile side lies across the carton.
    const ww = Math.max(w, h);
    const hh = Math.min(w, h);
    sizes.add(`${ww}x${hh}`);
  };

  for (const s of standards) {
    add(s, s);
    for (const t of standards) add(s, t);
  }

  const minW = snapBucket(maxPieceSide + foamW, standards);
  add(minW, minW);
  add(minW, snapBucket(Math.ceil(Math.sqrt(totalAreaMm2)) + foamH, standards));

  // Whole-cm growth for large profiles / batches: 26..maxSide.
  const growthLimit = Math.min(maxSideMm, Math.max(260, minW + 200));
  for (let w = 260; w <= growthLimit; w += 10) {
    add(w, 160);
    add(w, 210);
    add(w, 250);
    add(w, snapBucket(Math.ceil(Math.sqrt(totalAreaMm2)) + foamH, standards));
  }
  return Array.from(sizes).map((s) => {
    const [w, h] = s.split('x').map(Number);
    return { w: w!, h: h! };
  });
}

/**
 * Find the smallest factory carton cross-section that physically holds every
 * piece. Standard 16/21/25 cm buckets are preferred; the carton only grows past
 * 25 cm when a piece (plus foam) genuinely cannot fit.
 */
export function findCrossSectionForPieces(
  pieces: LayoutRect[],
  options: FindCrossSectionOptions = {},
): CrossSectionCandidate | null {
  const usable = pieces.filter((p) => p.widthMm > 0 && p.heightMm > 0);
  if (usable.length === 0) return null;

  const foamW = Math.max(0, options.foamWMm ?? 80);
  const foamH = Math.max(0, options.foamHMm ?? 80);
  const gaps = options.gapOptionsMm && options.gapOptionsMm.length > 0
    ? [...new Set(options.gapOptionsMm)].sort((a, b) => a - b)
    : [20, 30, 40];
  const preferredGap = options.preferredGapMm ?? 30;
  const standards = (options.standardCrossSectionsMm && options.standardCrossSectionsMm.length > 0
    ? [...options.standardCrossSectionsMm]
    : [160, 210, 250]
  ).sort((a, b) => a - b);
  const maxSideMm = Math.max(160, options.maxSideMm ?? 1200);
  const allowRotate = options.allowRotate !== false;

  const maxPieceSide = Math.max(...usable.map((p) => Math.max(p.widthMm, p.heightMm)));
  const totalAreaMm2 = usable.reduce((s, p) => s + p.widthMm * p.heightMm, 0);

  // Shop practice: a mixed-profile carton that contains a large profile never
  // uses the 16 x 16 size.
  const distinctProfiles = new Set(usable.map((p) => `${p.widthMm}x${p.heightMm}`));
  const mixed = distinctProfiles.size > 1;
  const hasLargeProfile = usable.some((p) => Math.max(p.widthMm, p.heightMm) > 50);
  const blockSmallMixed = mixed && hasLargeProfile;

  let best: (CrossSectionCandidate & { area: number; maxSide: number; standardRank: number; gapDistance: number }) | null = null;

  for (const size of candidateOuterSizes(standards, foamW, foamH, maxPieceSide, totalAreaMm2, maxSideMm)) {
    if (blockSmallMixed && Math.max(size.w, size.h) < 210) continue;
    const innerW = size.w - foamW;
    const innerH = size.h - foamH;
    if (innerW <= 0 || innerH <= 0) continue;
    for (const gap of gaps) {
      for (const swap of [false, true]) {
        const res = packCrossSection(usable, {
          containerWmm: swap ? innerH : innerW,
          containerHmm: swap ? innerW : innerH,
          gapMm: gap,
          allowRotate,
        });
        if (!res.fits) continue;
        const outerW = size.w;
        const outerH = size.h;
        const area = outerW * outerH;
        const maxSide = Math.max(outerW, outerH);
        const usedStandard = standards.includes(outerW) && standards.includes(outerH);
        const gapDistance = Math.abs(gap - preferredGap);
        const candidate = {
          wCm: outerCm(outerW),
          hCm: outerCm(outerH),
          gapMm: gap,
          placed: res.placed,
          unplaced: res.unplaced,
          usedWmm: res.usedWmm,
          usedHmm: res.usedHmm,
          usedStandard,
          capacity: usable.length,
          area,
          maxSide,
          standardRank: usedStandard ? 0 : 1,
          gapDistance,
        };
       

        if (
          !best ||
          candidate.area < best.area - 1e-6 ||
          (Math.abs(candidate.area - best.area) <= 1e-6 &&
            candidate.maxSide < best.maxSide - 1e-6) ||
          (Math.abs(candidate.area - best.area) <= 1e-6 &&
            Math.abs(candidate.maxSide - best.maxSide) <= 1e-6 &&
            candidate.standardRank < best.standardRank) ||
          (Math.abs(candidate.area - best.area) <= 1e-6 &&
            Math.abs(candidate.maxSide - best.maxSide) <= 1e-6 &&
            candidate.standardRank === best.standardRank &&
            candidate.gapDistance < best.gapDistance)
        ) {
          best = candidate;
        }
      }
    }
  }

  if (!best) return null;
  const { area: _a, maxSide: _m, standardRank: _s, gapDistance: _g, ...result } = best;
  return result;
}

/**
 * Generic layer planner for curved / flat items.
 *
 * Each item is reduced to a plan footprint (L × W) and a stack height. The
 * planner packs footprints into layers using the same 2D rectangle packer
 * (curves therefore do not depend on the straight across/high lane model), then
 * sums the layer heights plus foam/gaps.
 */
export interface FlatStackItem {
  footprintLmm: number;
  footprintWmm: number;
  heightMm: number;
  allowRotate?: boolean;
}

export interface FlatStackPlan {
  planLmm: number;
  planWmm: number;
  heightMm: number;
  layers: number;
  piecesPerLayer: number[];
  placements: PlacedLayoutRect[][];
}

export interface FlatStackOptions {
  /** Outer padding around the plan and top/bottom (mm). */
  planPaddingMm?: number;
  heightPaddingMm?: number;
  /** Gap between adjacent pieces in a layer (mm). */
  gapMm?: number;
  /** Gap between stacked layers (mm). */
  layerGapMm?: number;
  /** Candidate plan containers (mm). */
  maxPlanLmm?: number;
  maxPlanWmm?: number;
  /** Reject candidate stacks taller than this (mm). */
  maxHeightMm?: number;
}

/**
 * Pack flat items into the fewest layers that fit a sensible plan envelope.
 * Returns null when a single footprint cannot fit the envelope.
 */
export function packFlatLayers(
  items: FlatStackItem[],
  options: FlatStackOptions = {},
): FlatStackPlan | null {
  if (items.length === 0) return null;

  const planPad = Math.max(0, options.planPaddingMm ?? 80);
  const heightPad = Math.max(0, options.heightPaddingMm ?? 80);
  const gap = Math.max(0, options.gapMm ?? 20);
  const layerGap = Math.max(0, options.layerGapMm ?? 40);
  const maxL = Math.max(100, options.maxPlanLmm ?? 3000);
  const maxW = Math.max(100, options.maxPlanWmm ?? 1600);
  const maxResultHeight = options.maxHeightMm && options.maxHeightMm > 0
    ? options.maxHeightMm
    : Number.POSITIVE_INFINITY;

  const sorted = [...items].sort((a, b) => {
    const areaDiff = b.footprintLmm * b.footprintWmm - a.footprintLmm * a.footprintWmm;
    if (areaDiff !== 0) return areaDiff;
    return b.heightMm - a.heightMm;
  });
  // Footprints can repeat with different stack heights, so identify each
  // physical item by identity instead of matching on L x W alone.
  const itemIds = new Map(sorted.map((item, index) => [item, `i${index}`]));

  const maxItemL = Math.max(...sorted.map((i) => i.footprintLmm));
  const maxItemW = Math.max(...sorted.map((i) => i.footprintWmm));

  let best: FlatStackPlan | null = null;
  const maxContainerL = Math.min(maxL - planPad, Math.max(maxItemL, sorted.reduce((s, i) => s + i.footprintLmm, 0)));
  const maxContainerW = Math.min(maxW - planPad, Math.max(maxItemW, sorted.reduce((s, i) => s + i.footprintWmm, 0)));

  for (let containerW = Math.max(maxItemW, 160); containerW <= maxContainerW; containerW += 20) {
    for (const containerL of [Math.max(maxItemL, containerW), maxContainerL]) {
      if (containerL < maxItemL || containerL < containerW) continue;
      const layers: PlacedLayoutRect[][] = [];
      let remaining = [...sorted];
      let guard = 0;
      while (remaining.length > 0 && guard++ < 200) {
        const res = packCrossSection(
          remaining.map((i) => ({
            id: itemIds.get(i),
            widthMm: i.footprintLmm,
            heightMm: i.footprintWmm,
            allowRotate: i.allowRotate !== false,
          })),
          { containerWmm: containerL, containerHmm: containerW, gapMm: gap },
        );
        if (res.placed.length === 0) break;
        layers.push(res.placed);
        // Remove one occurrence per placed rect; the id keeps duplicate
        // footprints with different heights distinct.
        const pool = [...remaining];
        for (const p of res.placed) {
          const idx = pool.findIndex((i) => itemIds.get(i) === p.id);
          if (idx >= 0) pool.splice(idx, 1);
        }
        remaining = pool;
      }
      if (remaining.length > 0) continue;

      const layerHeights = layers.map((layer) => {
        const heights = layer.map((p) => {
          const idx = sorted.findIndex((i) => itemIds.get(i) === p.id);
          return idx >= 0 ? sorted[idx]!.heightMm : 0;
        });
        return Math.max(0, ...heights);
      });
      const height =
        layerHeights.reduce((s, h) => s + h, 0) +
        Math.max(0, layers.length - 1) * layerGap +
        heightPad;
      const planL = containerL + planPad;
      const planW = containerW + planPad;
      if (planL > maxL || planW > maxW) continue;
      if (height > maxResultHeight) continue;
      const volume = planL * planW * height;
      const bestVol = best ? best.planLmm * best.planWmm * best.heightMm : Number.POSITIVE_INFINITY;
      if (
        !best ||
        volume < bestVol - 1 ||
        (Math.abs(volume - bestVol) <= 1 && height < best.heightMm)
      ) {
        best = {
          planLmm: Math.max(planL, planW),
          planWmm: Math.min(planL, planW),
          heightMm: height,
          layers: layers.length,
          piecesPerLayer: layers.map((l) => l.length),
          placements: layers,
        };
      }
    }
  }
  return best;
}
