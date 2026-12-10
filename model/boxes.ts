/**
 * Box pure functions.
 */

import { v4 as uuid } from 'uuid';
import type { Box, BoxLine, SectionCell, Drawing } from './types';
import { DEFAULT_PACKING_LIMITS, straightOuterCm, snapStraightBucketMm, profileGapOptionsMm, preferredProfileGapMm, type PackingLimits } from './limits';
import type { ProductMasterEntry } from './productMaster';
import { findProductInMaster } from './productMaster';
import {
  classifyCellPacking,
  computeCombinedFlatBoxDims,
  computeCurvePiecePlan,
  derivePackProfile,
  type CurvePieceWithProfile,
} from './packProfile';
import { computeSectionJointAllowanceMm } from './cells';
import {
  calculateStraightStackCapacity,
  getStraightStandardCrossSectionsMm,
  straightCrossSectionRequiredMm,
  suggestPiecesCrossSectionCm,
} from './stacking';
import {
  isDownlightDrawing,
  getDownlightItemDimsMm,
  getProfileConnectorSizeMm,
  findProfileSpec,
  PROFILE_CATALOG,
  DOWNLIGHT_BOX_DIMS,
  type ProfileSpec,
} from '../config/profileCatalog';
import { findRuleForDrawing, SEED_PACKING_RULES, type PackingRule } from './packingRules';
import {
  suggestCompactBoxDimsForItems,
  type DownlightPackItem,
} from './downlightPacking';

/**
 * Foam pads at both ends of the longest extrusion: 40 mm each end = 80 mm.
 * Connector length is added separately, once, per packed joint.
 */
export const BOX_FOAM_ALLOWANCE_MM = 80;
/** Fallback extra room for the section-to-section connector when no profile is known. */
export const SECTION_JOINT_ALLOWANCE_MM = 50;

/**
 * Physical extrusion length (mm) including end caps and the section-to-section
 * connector (joint allowance, one per joint).
 */
export function getPieceLengthMm(
  cell: SectionCell,
  drawing: Drawing,
  jointAllowanceMm: number = 0,
): number {
  let length = cell.length;
  if (drawing.sectionsCount === 1) {
    // overallLengths already include both end caps, so never add them twice.
    const overall = drawing.overallLengths?.find((v) => v > 0);
    if (overall && overall > length) {
      length = overall;
    } else if (drawing.endCapSize && drawing.endCapSize > 0) {
      length += drawing.endCapSize * 2;
    }
  } else if (drawing.endCapSize && drawing.endCapSize > 0) {
    length += drawing.endCapSize;
  }
  return length + Math.max(0, jointAllowanceMm);
}

/**
 * Straight-box L in cm: longest extrusion + 80 mm foam (40 mm each end) plus
 * the section connector when the box carries a joint. Rounded up.
 */
export function suggestBoxLengthCm(
  longestExtrusionMm: number,
  jointAllowance: boolean | number = false,
): number {
  if (!(longestExtrusionMm > 0)) return 0;
  const jointMm =
    typeof jointAllowance === 'number'
      ? Math.max(0, jointAllowance)
      : jointAllowance
        ? SECTION_JOINT_ALLOWANCE_MM
        : 0;
  const allowance = BOX_FOAM_ALLOWANCE_MM + jointMm;
  return Math.ceil((longestExtrusionMm + allowance) / 10);
}

/**
 * Resolve section-to-section joint connector allowance (mm) per cell using
 * each drawing's profile catalog connector size (e.g. 50 mm vs 75 mm) and
 * placing each joint on the upstream straight section.
 */
export function computeBoxJointAllowanceMap(
  cells: SectionCell[],
  drawings: Drawing[] = [],
  defaultJointMm: number = 60,
  productMaster: ProductMasterEntry[] = [],
  profileCatalog: ProfileSpec[] = PROFILE_CATALOG,
): Map<string, number> {
  const result = new Map<string, number>();
  if (cells.length < 2) return result;
  const drawingMap = new Map(drawings.map((d) => [d.id, d]));
  const byDrawing = new Map<string, SectionCell[]>();
  for (const c of cells) {
    const list = byDrawing.get(c.drawingId) ?? [];
    list.push(c);
    byDrawing.set(c.drawingId, list);
  }
  for (const [drawingId, drawingCells] of byDrawing) {
    if (drawingCells.length < 2) continue;
    const dwg = drawingMap.get(drawingId);
    const prod = dwg ? findProductInMaster(dwg.productName || dwg.productCode, productMaster) : null;
    const connMm = dwg
      ? getProfileConnectorSizeMm(
          [dwg.productName, dwg.productCode, prod?.name].filter((t): t is string => Boolean(t)),
          defaultJointMm,
          profileCatalog,
        )
      : defaultJointMm;
    const perDrawing = computeSectionJointAllowanceMm(drawingCells, connMm);
    for (const [cellId, val] of perDrawing) {
      result.set(cellId, val);
    }
  }
  return result;
}

export type PackCapMode = 'straight' | 'downlight';

export interface PackCapResolution {
  /** Effective pieces per box, or null when no configured cap applies. */
  cap: number | null;
  userEdited: boolean;
  ruleCap: number | null;
  specCap: number | null;
  masterCap: number | null;
  rule?: PackingRule;
  profileSpec: ProfileSpec | null;
  source:
    | 'user-profile'
    | 'user-rule'
    | 'user-master'
    | 'min-rule-master'
    | 'rule'
    | 'master'
    | 'profile'
    | 'physical'
    | 'none';
}

/**
 * Derive how many pieces of a straight profile physically fit when the shop
 * has no configured pcs/box. Prefers the factory 25 x 25 cm carton (using the
 * same tight clearance as a full standard pack); oversized profiles are given
 * the smallest grown carton that stays hand-packable (<= 60 cm on W/H).
 */
export function derivePhysicalStraightCap(
  profileWidthMm: number,
  profileHeightMm: number,
  limits: PackingLimits = DEFAULT_PACKING_LIMITS,
  maxCap = 12,
): number {
  if (!(profileWidthMm > 0) || !(profileHeightMm > 0)) return 1;
  const heights = new Set<number>();
  for (let n = maxCap; n >= 2; n--) {
    const cross = suggestStraightCrossSectionCm(profileWidthMm, profileHeightMm, n, limits, n);
    if (cross.capacity < n) continue;
    if (cross.wCm <= 25 && cross.hCm <= 25) return n;
    heights.add(n);
  }
  for (let n = maxCap; n >= 2; n--) {
    if (!heights.has(n)) continue;
    const cross = suggestStraightCrossSectionCm(profileWidthMm, profileHeightMm, n, limits, n);
    if (cross.capacity >= n && cross.wCm <= 60 && cross.hCm <= 60) return n;
  }
  return 1;
}

function readConfiguredCaps(
  drawing: Drawing,
  product: ProductMasterEntry | null,
  rules: PackingRule[],
  profileCatalog: ProfileSpec[],
): Omit<PackCapResolution, 'cap' | 'source'> {
  const rule = findRuleForDrawing(drawing, rules);
  const tokens = [
    drawing.productName,
    drawing.productCode,
    product?.name,
    product?.catName,
    product?.webName,
  ].filter((t): t is string => Boolean(t && t.trim()));
  const profileSpec =
    findProfileSpec(tokens.slice(0, 2), profileCatalog) ??
    findProfileSpec(tokens, profileCatalog);

  const ruleCap =
    (drawing.sectionsCount || 1) === 1 && rule?.singleSectionPcsPerBox && rule.singleSectionPcsPerBox > 0
      ? rule.singleSectionPcsPerBox
      : rule?.pcsPerBox && rule.pcsPerBox > 0
        ? rule.pcsPerBox
        : null;
  const specCap = profileSpec?.pcsPerBox && profileSpec.pcsPerBox > 0 ? profileSpec.pcsPerBox : null;
  const masterCap = product?.pcsPerBoxRuleCap && product.pcsPerBoxRuleCap > 0 ? product.pcsPerBoxRuleCap : null;
  const userEdited = Boolean(
    profileSpec?.userEdited || rule?.userEdited || (product as any)?.pcsPerBoxUserEdited,
  );

  return { userEdited, ruleCap, specCap, masterCap, rule, profileSpec };
}

/**
 * Canonical pcs/box resolution shared by the packer, the verifier, box
 * validation and the UI. A single precedence stops the packer from filling
 * more pieces than the verifier accepts.
 *
 * Straight products use the tighter of the packing rule and the product
 * master cap (the profile catalog is only a fallback because old one-piece
 * catalog samples must not downgrade a real factory cap). Downlights trust
 * the profile/product carton cap over legacy extrusion rules.
 */
export function resolvePackCap(
  drawing: Drawing | undefined,
  product: ProductMasterEntry | null,
  rules: PackingRule[] = SEED_PACKING_RULES,
  profileCatalog: ProfileSpec[] = PROFILE_CATALOG,
  options: { mode?: PackCapMode; preferRuleOrCatalog?: boolean; limits?: PackingLimits } = {},
): PackCapResolution {
  if (!drawing) {
    return {
      cap: null,
      userEdited: false,
      ruleCap: null,
      specCap: null,
      masterCap: null,
      profileSpec: null,
      source: 'none',
    };
  }
  const { rule, profileSpec, ruleCap, specCap, masterCap, userEdited } = readConfiguredCaps(
    drawing,
    product,
    rules,
    profileCatalog,
  );
  const base = { userEdited, ruleCap, specCap, masterCap, rule, profileSpec };

  if (profileSpec?.userEdited && specCap !== null) {
    return { ...base, cap: specCap, source: 'user-profile' };
  }
  if (rule?.userEdited && ruleCap !== null) {
    return { ...base, cap: ruleCap, source: 'user-rule' };
  }
  if ((product as any)?.pcsPerBoxUserEdited && masterCap !== null) {
    return { ...base, cap: masterCap, source: 'user-master' };
  }

  if ((options.mode ?? 'straight') === 'downlight') {
    // A known profile or product means the legacy extrusion rule is stale
    // (e.g. PERSEUS 1/box, MOONFULL 2/box) and must not limit the carton.
    if (profileSpec !== null || product !== null) {
      // Unedited 1-pc profile samples are import artefacts (e.g. Indus 155):
      // let the product master or physical 3D capacity decide instead.
      if (specCap !== null && (profileSpec?.userEdited || specCap > 1)) {
        return { ...base, cap: specCap, source: 'profile' };
      }
      if (masterCap !== null) {
        return { ...base, cap: masterCap, source: 'master' };
      }
      return { ...base, cap: null, source: 'none' };
    }
    if (ruleCap !== null) return { ...base, cap: ruleCap, source: 'rule' };
    return { ...base, cap: null, source: 'none' };
  }

  if (options.preferRuleOrCatalog) {
    const cap = ruleCap ?? specCap ?? masterCap;
    return {
      ...base,
      cap,
      source: ruleCap !== null ? 'rule' : specCap !== null ? 'profile' : masterCap !== null ? 'master' : 'none',
    };
  }

  const configured = [ruleCap, masterCap].filter((v): v is number => v !== null);
  if (configured.length > 0) {
    const cap = Math.min(...configured);
    return {
      ...base,
      cap,
      source: configured.length > 1 ? 'min-rule-master' : ruleCap !== null ? 'rule' : 'master',
    };
  }
  if (specCap !== null) return { ...base, cap: specCap, source: 'profile' };
  if (product?.widthMm && product?.heightMm) {
    return {
      ...base,
      cap: derivePhysicalStraightCap(
        product.widthMm,
        product.heightMm,
        options.limits ?? DEFAULT_PACKING_LIMITS,
      ),
      source: 'physical',
    };
  }
  return { ...base, cap: null, source: 'none' };
}

/** Configured pcs/box for a straight product (canonical resolution). */
export function resolveStraightPackCap(
  drawing: Drawing | undefined,
  product: ProductMasterEntry | null,
  rules: PackingRule[] = SEED_PACKING_RULES,
  profileCatalog: ProfileSpec[] = PROFILE_CATALOG,
  limits: PackingLimits = DEFAULT_PACKING_LIMITS,
): number | null {
  return resolvePackCap(drawing, product, rules, profileCatalog, { mode: 'straight', limits }).cap;
}

export interface StraightCrossSectionSuggestion {
  /** Suggested carton width in cm. */
  wCm: number;
  /** Suggested carton height in cm. */
  hCm: number;
  /** Number of pieces the cross-section was sized for. */
  pieces: number;
  /** How many pieces fit in the suggested cross-section. */
  capacity: number;
  /** Pieces per row (across the width). */
  across: number;
  /** Rows stacked up the height. */
  high: number;
  /** True when the standard 25 x 25 cm carton was selected. */
  usedStandard: boolean;
  profileWmm: number;
  profileHmm: number;
  usedWmm?: number;
  usedHmm?: number;
}

export function resolveAutoPackStraightCrossSectionCm(
  profileWidthMm: number,
  profileHeightMm: number,
  laneOrPieceCount: number,
  totalPieces: number,
  limits: PackingLimits = DEFAULT_PACKING_LIMITS,
  standardPackCap: number | null = null,
  standardCarton?: { wCm: number; hCm: number } | null,
): StraightCrossSectionSuggestion {
  const cross = suggestStraightCrossSectionCm(
    profileWidthMm,
    profileHeightMm,
    laneOrPieceCount,
    limits,
    standardPackCap,
    { standardCarton, totalPieces },
  );
  if (!standardCarton || !(standardCarton.wCm > 0) || !(standardCarton.hCm > 0)) {
    return cross;
  }
  const stdW = standardCarton.wCm;
  const stdH = standardCarton.hCm;
  if (
    standardPackCap !== null &&
    standardPackCap > 0 &&
    laneOrPieceCount <= standardPackCap &&
    (cross.wCm > stdW || cross.hCm > stdH)
  ) {
    const factoryCheck = suggestStraightCrossSectionCm(
      profileWidthMm,
      profileHeightMm,
      standardPackCap,
      limits,
      standardPackCap,
      { standardCarton, totalPieces: standardPackCap },
    );
    if (factoryCheck.wCm <= stdW && factoryCheck.hCm <= stdH) {
      return {
        ...factoryCheck,
        pieces: Math.max(1, laneOrPieceCount),
      };
    }
  }
  return cross;
}

/**
 * Size the W x H cross-section of a straight (linear) carton for the number of
 * pieces actually in it.
 *
 * Real packing foam is included on both axes: 40 mm around the bundle plus
 * 40 mm between adjacent pieces. Dimensions snap up to standard cartons
 * (150 / 200 / 250 mm) so the result is a carton a factory can actually buy.
 *
 * A full configured pcs/box pack uses the standard 25 x 25 cm carton whenever
 * the whole stack fits (keeps one carton type per product). Partial and
 * over-cap boxes get the smallest standard cross-section that holds the
 * pieces; if the profile itself is larger than 25 cm the carton grows in
 * 50 mm steps instead of being clamped.
 *
 * Capacity is computed from the inner carton (15 / 20 / 25 cm). The returned
 * W/H are the outer carton sizes the packing list prints: 15 -> 16, 20 -> 21,
 * and 25 stays 25.
 */
export function suggestStraightCrossSectionCm(
  profileWidthMm: number,
  profileHeightMm: number,
  pieceCount: number,
  limits: PackingLimits = DEFAULT_PACKING_LIMITS,
  standardPackCap: number | null = null,
  options: {
    standardCarton?: { wCm: number; hCm: number } | null;
    totalPieces?: number;
  } = {},
): StraightCrossSectionSuggestion {
  const inner = fitStraightCrossSection(profileWidthMm, profileHeightMm, pieceCount, limits, standardPackCap, options);
  return inner.usedStandard
    ? { ...inner, wCm: straightOuterCm(inner.wCm, limits), hCm: straightOuterCm(inner.hCm, limits) }
    : inner;
}

function fitStraightCrossSection(
  profileWidthMm: number,
  profileHeightMm: number,
  pieceCount: number,
  limits: PackingLimits,
  standardPackCap: number | null,
  options: {
    standardCarton?: { wCm: number; hCm: number } | null;
    totalPieces?: number;
  } = {},
): StraightCrossSectionSuggestion {
  const pieces = Math.max(1, Math.ceil(pieceCount || 1));
  const totalPieces = Math.max(pieces, Math.ceil(options.totalPieces ?? pieces));
  const profileW = Math.max(0, profileWidthMm || 0);
  const profileH = Math.max(0, profileHeightMm || 0);
  const optStdW = options.standardCarton?.wCm && options.standardCarton.wCm > 0 ? options.standardCarton.wCm : null;
  const optStdH = options.standardCarton?.hCm && options.standardCarton.hCm > 0 ? options.standardCarton.hCm : null;
  const stdW = Math.max(1, optStdW ?? limits.boxWidthCm ?? 25);
  const stdH = Math.max(1, optStdH ?? limits.boxHeightCm ?? 25);


  if (!(profileW > 0) || !(profileH > 0)) {
    const isFull =
      standardPackCap !== null &&
      standardPackCap > 0 &&
      (pieces === standardPackCap || totalPieces >= standardPackCap);
    const sideFoam = limits.sideFoamMm ?? 80;
    const topBottomFoam = limits.topBottomFoamMm ?? 80;
    if (
      isFull &&
      (!(profileW > 0) || profileW <= stdW * 10 - sideFoam) &&
      (!(profileH > 0) || profileH <= stdH * 10 - topBottomFoam)
    ) {
      return {
        wCm: stdW,
        hCm: stdH,
        pieces,
        capacity: Math.max(pieces, totalPieces),
        across: 1,
        high: 1,
        usedStandard: true,
        profileWmm: profileW,
        profileHmm: profileH,
      };
    }
    // Missing profile data: keep the known axis profile-sized (plus foam, snapped
    // to 16/21/25 cm buckets) and fall back to standard on the unknown axis.
    const wCm = profileW > 0
      ? snapStraightBucketMm(profileW + sideFoam) / 10
      : stdW;
    const hCm = profileH > 0
      ? snapStraightBucketMm(profileH + topBottomFoam) / 10
      : stdH;
    return {
      wCm,
      hCm,
      pieces,
      capacity: Number.POSITIVE_INFINITY,
      across: pieces === 1 ? 1 : 0,
      high: pieces === 1 ? 1 : 0,
      usedStandard: !(profileW > 0) && !(profileH > 0),
      profileWmm: profileW,
      profileHmm: profileH,
    };
  }

  // A configured pcs/box pack that satisfies its target keeps the factory-standard
  // 25 x 25 cm carton whenever the whole stack physically fits with the real
  // 40 mm-per-side foam and a 20-40 mm profile gap.
  const isFullStandardPack =
    standardPackCap !== null &&
    standardPackCap > 0 &&
    (pieces === standardPackCap || totalPieces === standardPackCap);
  let standardResult: StraightCrossSectionSuggestion | null = null;
  if (isFullStandardPack) {
    const fullPackGap = preferredProfileGapMm(limits);
    let bestGapDistance = Infinity;
    for (const gap of profileGapOptionsMm(limits)) {
      const standard = calculateStraightStackCapacity(
        profileW,
        profileH,
        stdW,
        stdH,
        limits,
        gap,
      );
      if (standard.fitsBox && standard.capacity >= pieces) {
        const distance = Math.abs(gap - fullPackGap);
        if (distance < bestGapDistance) {
          bestGapDistance = distance;
          // Remember the matching pack so the caller sees the real arrangement.
          standardResult = {
            wCm: stdW,
            hCm: stdH,
            pieces,
            capacity: standard.capacity,
            across: standard.across,
            high: standard.high,
            usedStandard: true,
            profileWmm: profileW,
            profileHmm: profileH,
          };
        }
      }
    }
  }
  if (standardResult) return standardResult;

  // Compute W/H directly from the profile dimensions + pieces + foam/gaps
  // whenever pcs/box is not satisfied (or when the pack exceeds 25 x 25).
  interface Candidate {
    wMm: number;
    hMm: number;
    across: number;
    high: number;
    capacity: number;
    rotated: boolean;
    withinStandardMax: boolean;
    gapDistance: number;
  }

  const standardMaxMm = Math.max(...getStraightStandardCrossSectionsMm(limits));
  const preferredGap = preferredProfileGapMm(limits);
  const orientations = profileW === profileH
    ? [{ w: profileW, h: profileH, rotated: false }]
    : [
        { w: profileW, h: profileH, rotated: false },
        { w: profileH, h: profileW, rotated: true },
      ];

  // Prefer standard-size cartons, reject long strips, then take the smallest
  // footprint with the fewest empty slots. This avoids returning a 55 x 15 cm
  // strip when a 35 x 25 cm carton holds the same five pieces.
  const MAX_ASPECT = 2.5;
  const aspect = (c: Candidate) => Math.max(c.wMm, c.hMm) / Math.min(c.wMm, c.hMm);
  const better = (a: Candidate, b: Candidate): boolean => {
    if (a.withinStandardMax !== b.withinStandardMax) return a.withinStandardMax;
    const ratioA = aspect(a);
    const ratioB = aspect(b);
    const stripA = ratioA > MAX_ASPECT;
    const stripB = ratioB > MAX_ASPECT;
    if (stripA !== stripB) return !stripA;
    // Keep the carton's width aligned with the profile width: comparing the
    // footprint (and empty slots) before the row count avoids picking a rotated
    // carton whose W is smaller than the profile, which would then raise a
    // false "profile does not fit" warning.
    const areaA = a.wMm * a.hMm;
    const areaB = b.wMm * b.hMm;
    if (areaA !== areaB) return areaA < areaB;
    const emptyA = a.across * a.high - pieces;
    const emptyB = b.across * b.high - pieces;
    if (emptyA !== emptyB) return emptyA < emptyB;
    const maxA = Math.max(a.wMm, a.hMm);
    const maxB = Math.max(b.wMm, b.hMm);
    if (maxA !== maxB) return maxA < maxB;
    if (a.gapDistance !== b.gapDistance) return a.gapDistance < b.gapDistance;
    if (pieces > 1) {
      // Multi-piece straight cartons pack flat (W >= H) with the shorter
      // profile side across so stacked rows stay compact and stable.
      const flatA = a.wMm >= a.hMm;
      const flatB = b.wMm >= b.hMm;
      if (flatA !== flatB) return flatA;
      if (a.across !== b.across) return a.across > b.across;
      if (a.rotated !== b.rotated) return !a.rotated;
      return a.wMm > b.wMm;
    }
    if (a.rotated !== b.rotated) return !a.rotated;
    return a.wMm < b.wMm;
  };

  let best: Candidate | null = null;
  for (const gap of profileGapOptionsMm(limits)) {
    const gapDistance = Math.abs(gap - preferredGap);
    for (const orientation of orientations) {
      for (let across = 1; across <= pieces; across++) {
        const high = Math.ceil(pieces / across);
        const reqW = straightCrossSectionRequiredMm(
          orientation.w,
          across,
          limits,
          limits.sideFoamMm,
          gap,
        );
        const reqH = straightCrossSectionRequiredMm(
          orientation.h,
          high,
          limits,
          limits.topBottomFoamMm,
          gap,
        );
        const wMm = snapStraightBucketMm(reqW);
        const hMm = snapStraightBucketMm(reqH);
        const capacity = calculateStraightStackCapacity(
          orientation.w,
          orientation.h,
          wMm / 10,
          hMm / 10,
          limits,
          gap,
        );
        if (!capacity.fitsBox || capacity.capacity < pieces) continue;

        const candidate: Candidate = {
          wMm,
          hMm,
          across: capacity.across,
          high: capacity.high,
          capacity: capacity.capacity,
          rotated: orientation.rotated,
          withinStandardMax: wMm <= standardMaxMm + 0.5 && hMm <= standardMaxMm + 0.5,
          gapDistance,
        };
        if (!best || better(candidate, best)) best = candidate;
      }
    }
  }

  if (best) {
    return {
      wCm: Math.max(1, Math.ceil(best.wMm / 10)),
      hCm: Math.max(1, Math.ceil(best.hMm / 10)),
      pieces,
      capacity: best.capacity,
      across: best.across,
      high: best.high,
      usedStandard: false,
      profileWmm: profileW,
      profileHmm: profileH,
      usedWmm: best.rotated ? profileH : profileW,
      usedHmm: best.rotated ? profileW : profileH,
    };
  }

  // Safety fallback: never return a carton that is smaller than the pieces.
  // One piece across, all pieces stacked up, with the real foam and gaps.
  const fallbackWmm = snapStraightBucketMm(
    straightCrossSectionRequiredMm(profileW, 1, limits, limits.sideFoamMm),
  );
  const fallbackHmm = snapStraightBucketMm(
    straightCrossSectionRequiredMm(profileH, pieces, limits, limits.topBottomFoamMm),
  );
  return {
    wCm: Math.max(1, Math.ceil(fallbackWmm / 10)),
    hCm: Math.max(1, Math.ceil(fallbackHmm / 10)),
    pieces,
    capacity: pieces,
    across: 1,
    high: pieces,
    usedStandard: false,
    profileWmm: profileW,
    profileHmm: profileH,
  };
}

/** Create a new box with a sequential name, immutable origNo, and default dims. */
export function createBox(existingBoxes: Box[], nextOrigNo?: number): Box {
  const num = nextOrigNo ?? (
    existingBoxes.length > 0
      ? Math.max(0, ...existingBoxes.map((b) => b.origNo ?? 0)) + 1
      : 1
  );
  return {
    id: uuid(),
    origNo: num,
    name: `Box ${num}`,
    dims: { l: 0, w: 25, h: 25, unit: 'cm' },
    lines: [],
  };
}

/** Ensure box has proper L x W x H dimensions based on its contents and packing limits */
/** Ignore a saved lane layout if the box contents have since changed. */
export function verifiedLaneLengths(
  box: Box,
  cells: SectionCell[],
  drawings: Drawing[],
  gap: number,
  jointAllowanceByCell?: Map<string, number>,
): number[] {
  if (!box.laneDescriptions?.length || box.boxType === 'flat') return [];
  const jointMap =
    jointAllowanceByCell ??
    computeBoxJointAllowanceMap(cells, drawings, DEFAULT_PACKING_LIMITS.jointConnectorMm);
  const remainingBare = new Map<number, number>();
  const remainingJoined = new Map<number, number>();
  const joinedPair = new Map<number, number>();
  const barePair = new Map<number, number>();

  for (const line of box.lines) {
    const cell = cells.find((c) => c.id === line.cellId);
    const drawing = drawings.find((d) => d.id === cell?.drawingId);
    if (!cell || !drawing) return [];
    const bare = getPieceLengthMm(cell, drawing);
    const joined = getPieceLengthMm(cell, drawing, jointMap.get(cell.id) ?? 0);
    remainingBare.set(bare, (remainingBare.get(bare) ?? 0) + line.qty);
    remainingJoined.set(joined, (remainingJoined.get(joined) ?? 0) + line.qty);
    if (joined !== bare) {
      joinedPair.set(bare, joined);
      barePair.set(joined, bare);
    }
  }
  const lanes: number[] = [];
  for (const description of box.laneDescriptions) {
    const match = description.match(/^Lane \d+: \[([\d., ]+)\]/);
    if (!match) return [];
    const lengths = match[1]!.split(',').map(Number);
    let total = gap * (lengths.length - 1);
    for (const length of lengths) {
      if (length <= 0) return [];
      const countBare = remainingBare.get(length) ?? 0;
      const countJoined = remainingJoined.get(length) ?? 0;
      let physicalLength = length;
      if (countBare > 0) {
        remainingBare.set(length, countBare - 1);
        const j = joinedPair.get(length) ?? length;
        remainingJoined.set(j, Math.max(0, (remainingJoined.get(j) ?? 1) - 1));
        physicalLength = j;
      } else if (countJoined > 0) {
        remainingJoined.set(length, countJoined - 1);
        const b = barePair.get(length) ?? length;
        remainingBare.set(b, Math.max(0, (remainingBare.get(b) ?? 1) - 1));
      } else {
        return [];
      }
      total += physicalLength;
    }
    lanes.push(total);
  }
  return Array.from(remainingBare.values()).some((qty) => qty !== 0) ? [] : lanes;
}

export function ensureBoxDims(
  box: Box,
  allCells: SectionCell[],
  packingLimits?: Partial<PackingLimits> | null,
  allDrawings?: Drawing[],
  productMaster?: ProductMasterEntry[],
  _allBoxes?: Box[],
  rules?: PackingRule[],
  profileCatalog?: ProfileSpec[],
): Box {
  if (box.dimsManual && box.dims) return box;
  if ((box.geometryPacked || box.isMixedDownlight) && box.dims && box.dims.l > 0) {
    return box;
  }
  const limits: PackingLimits = { ...DEFAULT_PACKING_LIMITS, ...(packingLimits ?? {}) };

  // Flat forms (arcs, rings, circles, cylinders and bends) use the packaging
  // profile so the box follows real nesting/stacking, not the long-box rule.
  const firstCell = allCells.find((c) => box.lines.some((l) => l.cellId === c.id));
  if (firstCell) {
    const flatPieces: CurvePieceWithProfile[] = [];
    for (const line of box.lines) {
      const cell = allCells.find((c) => c.id === line.cellId);
      if (!cell) continue;
      const cellDrawing = allDrawings?.find((d) => d.id === cell.drawingId);
      const cellProduct = cellDrawing
        ? findProductInMaster(cellDrawing.productName || cellDrawing.productCode, productMaster ?? [])
        : null;
      const cellCells = allCells.filter((c) => c.drawingId === cell.drawingId);
      const cellProfile = derivePackProfile({
        drawing: cellDrawing,
        product: cellProduct,
        rule: cellDrawing ? findRuleForDrawing(cellDrawing, rules ?? SEED_PACKING_RULES) : undefined,
        cells: cellCells,
      });
      if (classifyCellPacking(cell, cellDrawing, cellProfile) === 'straight') continue;
      const plan = computeCurvePiecePlan(cell, cellDrawing!, cellProduct, cellProfile, limits, cellCells);
      for (let q = 0; q < Math.max(1, line.qty); q++) flatPieces.push({ plan, profile: cellProfile, profileWidthMm: cellProduct?.widthMm ?? undefined });
    }

    if (flatPieces.length > 0) {
      // Check if this box holds downlight / modular fixtures
      const dlPackItems: DownlightPackItem[] = [];
      let hasAnyDownlight = false;
      for (const line of box.lines) {
        const cell = allCells.find((c) => c.id === line.cellId);
        if (!cell) continue;
        const cellDrawing = allDrawings?.find((d) => d.id === cell.drawingId);
        if (!cellDrawing) continue;
        const tokens = [
          cellDrawing.productName,
          cellDrawing.productCode,
        ].filter((t): t is string => Boolean(t && t.trim()));
        if (!box.geometryPacked && isDownlightDrawing(cellDrawing, tokens)) {
          hasAnyDownlight = true;
          const itemDims = getDownlightItemDimsMm(tokens);
          if (itemDims) {
            for (let q = 0; q < Math.max(1, line.qty); q++) {
              dlPackItems.push({
                drawingId: cellDrawing.id,
                drawingNo: cellDrawing.drawingNo,
                family: cellDrawing.productName || cellDrawing.productCode,
                profileLabel: itemDims.profile,
                locationId: line.locationId || '',
                lightNo: q + 1,
                cellId: cell.id,
                sectionLabel: cell.label,
                areaTag: '',
                dimsMm: { l: itemDims.l, w: itemDims.w, h: itemDims.h },
                weightKg: 0,
              });
            }
          }
        }
      }

      if (hasAnyDownlight && dlPackItems.length > 0) {
        const compact = suggestCompactBoxDimsForItems(dlPackItems);
        if (compact) {
          return {
            ...box,
            boxType: 'flat',
            dims: { l: compact.l, w: compact.w, h: compact.h, unit: 'cm' },
          };
        }
      } else if (hasAnyDownlight) {
        return {
          ...box,
          boxType: 'flat',
          dims: {
            l: DOWNLIGHT_BOX_DIMS.l,
            w: DOWNLIGHT_BOX_DIMS.w,
            h: DOWNLIGHT_BOX_DIMS.h,
            unit: 'cm',
          },
        };
      }

      const dims = computeCombinedFlatBoxDims(flatPieces, limits);
      return {
        ...box,
        boxType: 'flat',
        dims: { l: dims.l, w: dims.w, h: dims.h, unit: 'cm' },
      };
    }
  }

  const primaryDrawing = firstCell
    ? allDrawings?.find((d) => d.id === firstCell.drawingId)
    : undefined;
  const primaryProduct = primaryDrawing
    ? findProductInMaster(primaryDrawing.productName || primaryDrawing.productCode, productMaster ?? [])
    : null;
  const standardPackCap = resolveStraightPackCap(
    primaryDrawing,
    primaryProduct,
    rules,
    profileCatalog,
  );

  const defW = packingLimits?.boxWidthCm ?? 25;
  const defH = packingLimits?.boxHeightCm ?? 25;

  // Box contains no flat pieces (or is empty).
  // W/H are always recomputed from the actual straight stack below. L only
  // grows, except for a box that was previously flat.
  const wasFlat = box.boxType === 'flat';

  const jointAllowanceByCell = computeBoxJointAllowanceMap(
    allCells,
    allDrawings ?? [],
    packingLimits?.jointConnectorMm ?? 60,
    productMaster ?? [],
    profileCatalog ?? PROFILE_CATALOG,
  );

  const drawingMap = new Map<string, Drawing>();
  for (const d of allDrawings ?? []) drawingMap.set(d.id, d);

  let longestMm = 0;
  let sectionJointMm = 0;
  let maxProfileWMm = 0;
  let maxProfileHMm = 0;
  let customFixedBox: { l: number; w: number; h: number } | null = null;
  let totalUnits = 0;
  let factoryW = 0;
  let factoryH = 0;
  const crossPieces: Array<{ widthMm: number; heightMm: number }> = [];
  const profileShapeKeys = new Set<string>();

  for (const line of box.lines) {
    const lineQty = Math.max(0, line.qty || 0);
    totalUnits += lineQty;
    const c = allCells.find((cell) => cell.id === line.cellId);
    if (!c) continue;
    const jointMm = jointAllowanceByCell.get(c.id) ?? 0;
    if (jointMm > sectionJointMm) sectionJointMm = jointMm;
    const drawing = drawingMap.get(c.drawingId);
    const extrusionMm = drawing ? getPieceLengthMm(c, drawing) : c.length || 0;
    if (extrusionMm > longestMm) longestMm = extrusionMm;

    const lineRule = drawing ? findRuleForDrawing(drawing, rules ?? SEED_PACKING_RULES) : undefined;
    if (lineRule) {
      factoryW = Math.max(factoryW, lineRule.boxWidth || 0);
      factoryH = Math.max(factoryH, lineRule.boxHeight || 0);
    }

    const prod = drawing
      ? findProductInMaster(drawing.productName || drawing.productCode, productMaster ?? [])
      : null;

    if (prod?.customFixedBoxSize && !customFixedBox) {
      customFixedBox = prod.customFixedBoxSize;
    }

    const pW = prod?.customFixedBoxSize?.w
      ? prod.customFixedBoxSize.w * 10
      : (prod?.widthMm && prod.widthMm > 0 ? prod.widthMm : 0);

    const pH = prod?.customFixedBoxSize?.h
      ? prod.customFixedBoxSize.h * 10
      : (prod?.heightMm && prod.heightMm > 0
          ? prod.heightMm
          : (drawing?.height && drawing.height > 0
              ? drawing.height
              : (c.height && c.height > 0 ? c.height : 0)));

    if (pW > maxProfileWMm) maxProfileWMm = pW;
    if (pH > maxProfileHMm) maxProfileHMm = pH;
    if (pW > 0 && pH > 0) {
      profileShapeKeys.add(`${pW}x${pH}`);
      for (let q = 0; q < Math.max(1, lineQty); q++) {
        crossPieces.push({ widthMm: pW, heightMm: pH });
      }
    }
  }

  if (longestMm > 0) {
    // L = longest physical lane/piece + 80 mm end foam (40 each end). Lane
    // lengths already carry each section connector once; a piece without a
    // lane gets its connector added here.
    const lanes = verifiedLaneLengths(
      box,
      allCells,
      allDrawings ?? [],
      limits.inLineGapMm ?? 20,
      jointAllowanceByCell,
    );
    const longestPhysicalMm = Math.max(
      longestMm + (lanes.length > 0 ? 0 : sectionJointMm),
      ...lanes,
    );
    const suggestedL = suggestBoxLengthCm(longestPhysicalMm, 0);
    const currentL = box.dims?.l || 0;
    const l = customFixedBox?.l
      ? Math.max(suggestedL, customFixedBox.l)
      : (wasFlat || currentL === 0 || currentL < suggestedL ? suggestedL : currentL);

    let w: number;
    let h: number;

    if (customFixedBox) {
      w = customFixedBox.w;
      h = customFixedBox.h;
    } else if (profileShapeKeys.size > 1) {
      // A box with different profiles is packed as a real mixed cross-section:
      // each piece keeps its own W x H, with 40 mm foam per side and a 20-40 mm
      // gap. The smallest factory carton that actually holds them wins.
      const mixed = suggestPiecesCrossSectionCm(crossPieces, limits);
      if (mixed) {
        w = mixed.wCm;
        h = mixed.hCm;
      } else {
        const cross = resolveAutoPackStraightCrossSectionCm(
          maxProfileWMm,
          maxProfileHMm,
          lanes.length || Math.max(1, totalUnits),
          Math.max(1, totalUnits),
          limits,
          standardPackCap,
          factoryW > 0 && factoryH > 0 ? { wCm: factoryW, hCm: factoryH } : null,
        );
        w = cross.wCm;
        h = cross.hCm;
      }
    } else {
      const cross = resolveAutoPackStraightCrossSectionCm(
        maxProfileWMm,
        maxProfileHMm,
        lanes.length || Math.max(1, totalUnits),
        Math.max(1, totalUnits),
        limits,
        standardPackCap,
        factoryW > 0 && factoryH > 0 ? { wCm: factoryW, hCm: factoryH } : null,
      );
      w = cross.wCm;
      h = cross.hCm;
    }

    return {
      ...box,
      boxType: customFixedBox && customFixedBox.w >= 40 ? 'flat' : 'straight',
      dims: { l, w, h, unit: 'cm' },
    };
  }

  return {
    ...box,
    boxType: 'straight',
    dims: {
      l: 0,
      w: defW,
      h: defH,
      unit: 'cm',
    },
  };
}

/** Find or create a line in a box for a given cell and location. Returns updated box. */
export function addToBoxLine(
  box: Box,
  cellId: string,
  qty: number,
  areas: string[],
  locationId?: string | null,
  remark?: string,
): Box {
  const normLoc = locationId !== undefined ? (locationId ?? null) : undefined;
  const existingIdx = box.lines.findIndex((l) =>
    l.cellId === cellId && (normLoc === undefined || (l.locationId ?? null) === normLoc)
  );
  let newLines: BoxLine[];

  if (existingIdx >= 0) {
    newLines = box.lines.map((line, i) => {
      if (i !== existingIdx) return line;
      const updated: BoxLine = {
        ...line,
        qty: line.qty + qty,
        areas: [...(line.areas || []), ...areas],
      };
      if (locationId !== undefined) updated.locationId = locationId;
      if (remark !== undefined) updated.remark = remark;
      return updated;
    });
  } else {
    const newLine: BoxLine = { cellId, qty, areas };
    if (locationId !== undefined) newLine.locationId = locationId;
    if (remark !== undefined) newLine.remark = remark;
    newLines = [...box.lines, newLine];
  }

  return { ...box, lines: newLines };
}

/** Remove qty from a box line. If qty reaches 0, remove the line. Returns updated box. */
export function removeFromBoxLine(
  box: Box,
  cellId: string,
  qty: number,
  locationId?: string | null,
): { box: Box; removedAreas: string[] } {
  const normLoc = locationId !== undefined ? (locationId ?? null) : undefined;
  const lineIdx = box.lines.findIndex((l) =>
    l.cellId === cellId && (normLoc === undefined || (l.locationId ?? null) === normLoc)
  );
  if (lineIdx < 0) {
    throw new Error(`No line for cell ${cellId} in box ${box.name}`);
  }

  const line = box.lines[lineIdx]!;
  if (qty > line.qty) {
    throw new Error(
      `Cannot remove ${qty} from line with qty ${line.qty}`,
    );
  }

  // Remove areas from the end (last packed, first returned)
  const removedAreas = line.areas.slice(line.areas.length - qty);
  const remainingAreas = line.areas.slice(0, line.areas.length - qty);
  const newQty = line.qty - qty;

  let newLines: BoxLine[];
  if (newQty === 0) {
    newLines = box.lines.filter((_, i) => i !== lineIdx);
  } else {
    newLines = box.lines.map((l, i) => {
      if (i !== lineIdx) return l;
      return { ...l, qty: newQty, areas: remainingAreas };
    });
  }

  return { box: { ...box, lines: newLines }, removedAreas };
}

/** Move a line (or part of it) from one box to another. */
export function moveLineBetweenBoxes(
  sourceBox: Box,
  targetBox: Box,
  cellId: string,
  qty: number,
  locationId?: string | null,
): { source: Box; target: Box } {
  const { box: updatedSource, removedAreas } = removeFromBoxLine(sourceBox, cellId, qty, locationId);
  const updatedTarget = addToBoxLine(targetBox, cellId, qty, removedAreas, locationId);
  return { source: updatedSource, target: updatedTarget };
}

/** Delete a box, returning all line info for restoring cell quantities. */
export function deleteBox(box: Box): Array<{ cellId: string; qty: number; locationId?: string | null }> {
  return box.lines.map((l) => {
    const res: { cellId: string; qty: number; locationId?: string | null } = {
      cellId: l.cellId,
      qty: l.qty,
    };
    if (l.locationId !== undefined) res.locationId = l.locationId;
    return res;
  });
}

/** Get total unit count in a box. */
export function boxUnitCount(box: Box): number {
  return box.lines.reduce((sum, l) => sum + l.qty, 0);
}

/** Check if any items from a specific drawing are in a box. */
export function hasDrawingInBox(box: Box, drawingId: string, cellDrawingMap: Map<string, string>): boolean {
  return box.lines.some((l) => cellDrawingMap.get(l.cellId) === drawingId);
}

/** Check if any items from a drawing are boxed across all boxes. */
export function isDrawingBoxed(
  drawingId: string,
  boxes: Box[],
  cellDrawingMap: Map<string, string>,
): boolean {
  return boxes.some((b) => hasDrawingInBox(b, drawingId, cellDrawingMap));
}

/** Get the maximum numeric section length in a box (for size suggestion). */
export function longestSectionInBox(
  box: Box,
  cellLengthMap: Map<string, string>,
): number {
  let max = 0;
  for (const line of box.lines) {
    const lengthStr = cellLengthMap.get(line.cellId) ?? '';
    // Handle compound lengths like "437+469"
    const parts = lengthStr.split('+').map((s) => parseFloat(s.trim()));
    const total = parts.reduce((sum, p) => sum + (isNaN(p) ? 0 : p), 0);
    if (total > max) max = total;
  }
  return max;
}
