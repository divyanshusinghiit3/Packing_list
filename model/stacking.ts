import {
  straightOuterCm,
  snapStraightBucketMm,
  profileGapOptionsMm,
  preferredProfileGapMm,
  type PackingLimits,
} from './limits';
import { packCrossSection, findCrossSectionForPieces, crossSectionCapacity } from './layoutPacking';
import type { ProductMasterEntry } from './productMaster';
import type { SectionCell, Drawing, Box } from './types';
import { computeSectionJointAllowanceMm } from './cells';

export interface PieceStackInfo {
  cellId: string;
  drawingId: string;
  lengthMm: number;
  weightKg: number;
  widthMm: number | null;
  heightMm: number | null;
}

export interface StackingPlanResult {
  hasProfileData: boolean;
  stackCapacity: number;
  across: number;
  high: number;
  planDescription: string;
  fitsBox: boolean;
  innerSpaceMm: { w: number; h: number };
}

export interface BoxWeightResult {
  estimatedWeightKg: number;
  isFixtureOnly: boolean;
  actualWeightKg: number | null;
  displayWeightText: string;
  hasWeightData: boolean;
  packagingWeightKg: number;
  /** Net weight of the packed profiles (kg). */
  pieceWeightKg: number;
  /** Drivers / accessories packed with the profiles (kg). */
  driversWeightKg: number;
  /** Fixed extra box content (kg). */
  extraBoxWeightKg: number;
}

/**
 * Default board + foam tare. Dispatch weight is quoted on the fixture net
 * weight only, so packaging defaults to 0 kg/m² and is never added to the
 * box weight. The helper stays available if a job explicitly wants tare.
 */
export const DEFAULT_PACKAGING_KG_PER_M2 = 0;

/**
 * Packaging (carton + foam sheets) weight in kg from the outer surface area.
 * Real dispatch boxes sit around 0.8–0.9 kg/m² of board+foam; ignoring this
 * under-states every box by 1–3 kg and lets near-limit boxes ship overweight.
 */
export function calculatePackagingWeightKg(
  lCm: number,
  wCm: number,
  hCm: number,
  kgPerM2: number = DEFAULT_PACKAGING_KG_PER_M2,
): number {
  if (!(lCm > 0 && wCm > 0 && hCm > 0) || !(kgPerM2 > 0)) return 0;
  const L = lCm / 100;
  const W = wCm / 100;
  const H = hCm / 100;
  const areaM2 = 2 * (L * W + L * H + W * H);
  return Math.round(areaM2 * kgPerM2 * 100) / 100;
}

export interface EffectiveCapacityResult {
  effectivePcsPerBox: number;
  decidedBy: 'rule_cap' | 'stack_capacity' | 'max_weight' | 'none';
  decidedByText: string;
  ruleCap: number | null;
  stackCapacity: number;
  weightCapacity: number;
  estimatedPieceWeightKg: number;
}

/** Calculate actual piece length taking into account master actual vs nominal allowance */
export function calculatePieceLengthMm(
  cell: SectionCell,
  drawing: Drawing,
  product?: ProductMasterEntry | null,
  jointAllowanceMm: number = 0,
): number {
  let baseLength = cell.length || 0;
  if (drawing.sectionsCount === 1 && drawing.overallLengths && drawing.overallLengths.length > 0) {
    baseLength = drawing.overallLengths[0]!;
  }

  // Allowance: (Actual - Nominal) from master
  if (product && product.actualLengthMm && product.nominalLengthMm) {
    const diff = product.actualLengthMm - product.nominalLengthMm;
    if (diff > 0 && diff <= 50) {
      baseLength += diff;
    }
  }

  return baseLength + Math.max(0, jointAllowanceMm);
}

/** Calculate piece weight in kg (supports both fixed-unit fixtures and per-metre linear extrusions) */
export function calculatePieceWeightKg(
  pieceLengthMm: number,
  product?: ProductMasterEntry | null,
): number {
  if (!product) return 0;
  if (typeof product.unitWeightKg === 'number' && product.unitWeightKg > 0) {
    return product.unitWeightKg;
  }
  if (!product.kgPerNominalMetre || product.kgPerNominalMetre <= 0) {
    return 0;
  }
  const lengthM = pieceLengthMm / 1000;
  const factor = product.packFactor && product.packFactor > 0 ? product.packFactor : 1.0;
  return lengthM * product.kgPerNominalMetre * factor;
}

/** Calculate box weight estimate and actual */
export function calculateBoxWeight(
  box: Box,
  cells: SectionCell[],
  drawings: Drawing[],
  productMaster: ProductMasterEntry[],
  findProduct: (token: string, master: ProductMasterEntry[]) => ProductMasterEntry | null,
  limits?: Partial<PackingLimits> | null,
): BoxWeightResult {
  const cellMap = new Map<string, SectionCell>(cells.map((c) => [c.id, c]));
  const drawingMap = new Map<string, Drawing>(drawings.map((d) => [d.id, d]));
  const jointAllowanceByCell = computeSectionJointAllowanceMm(
    cells,
    limits?.jointConnectorMm ?? 60,
  );

  let totalPieceWeight = 0;
  let hasAnyWeightData = false;
  let isFixtureOnly = true;

  for (const line of box.lines) {
    const cell = cellMap.get(line.cellId);
    if (!cell) continue;
    const dwg = drawingMap.get(cell.drawingId);
    if (!dwg) continue;

    const prod = findProduct(dwg.productName || dwg.productCode, productMaster);
    const hasUnitWt = typeof prod?.unitWeightKg === 'number' && prod.unitWeightKg > 0;
    const hasPerM = Boolean(prod && prod.kgPerNominalMetre && prod.kgPerNominalMetre > 0);
    if (prod && (hasUnitWt || hasPerM)) {
      hasAnyWeightData = true;
      const pieceLen = calculatePieceLengthMm(
        cell,
        dwg,
        prod,
        jointAllowanceByCell.get(cell.id) ?? 0,
      );
      const pieceWt = calculatePieceWeightKg(pieceLen, prod);
      const qty = Math.max(0, line.qty || 0);
      totalPieceWeight += pieceWt * qty;

      if (prod.packFactor !== 1.0) {
        isFixtureOnly = false;
      }
    }
  }

  const packagingWeightKg = calculatePackagingWeightKg(
    box.dims?.l ?? 0,
    box.dims?.w ?? 0,
    box.dims?.h ?? 0,
    limits?.packagingKgPerM2 ?? DEFAULT_PACKAGING_KG_PER_M2,
  );
  if (packagingWeightKg > 0) isFixtureOnly = false;

  const estimatedWeightKg =
    Math.round((totalPieceWeight + packagingWeightKg) * 100) / 100;
  const actualWeightKg = typeof box.weight === 'number' && box.weight > 0 ? box.weight : null;

  const fixtureText = `fixtures ${totalPieceWeight.toFixed(2)} kg`;
  let displayWeightText = '';
  if (actualWeightKg !== null) {
    displayWeightText = `${actualWeightKg} kg (Est: ${estimatedWeightKg} kg · ${fixtureText})`;
  } else if (hasAnyWeightData) {
    displayWeightText = `Est: ${estimatedWeightKg} kg · ${fixtureText}`;
  } else {
    displayWeightText = 'Weight blank';
  }

  return {
    estimatedWeightKg,
    isFixtureOnly,
    actualWeightKg,
    displayWeightText,
    hasWeightData: hasAnyWeightData,
    packagingWeightKg,
    pieceWeightKg: Math.round(totalPieceWeight * 100) / 100,
    driversWeightKg: 0,
    extraBoxWeightKg: 0,
  };
}

const DEFAULT_STRAIGHT_SECTIONS_MM = [150, 200, 250];

/** Returns sorted standard carton cross-section sizes in mm. */
export function getStraightStandardCrossSectionsMm(
  limits: Partial<PackingLimits> | null | undefined,
): number[] {
  const custom = limits?.straightStandardCrossSectionsMm;
  const list = Array.isArray(custom) && custom.length > 0
    ? custom.filter((v) => typeof v === 'number' && v > 0)
    : DEFAULT_STRAIGHT_SECTIONS_MM;
  const sorted = [...list].sort((a, b) => a - b);
  return sorted.length > 0 ? sorted : DEFAULT_STRAIGHT_SECTIONS_MM;
}

/**
 * Snap a required carton dimension up to the next standard cross-section.
 * 150 / 200 / 250 mm are the preferred sizes; anything larger grows in 50 mm
 * steps (300, 350, ...) so the carton is never undersized.
 */
export function snapStraightCrossSectionMm(
  requiredMm: number,
  limits: Partial<PackingLimits> | null | undefined,
): number {
  const req = Math.max(1, Math.ceil(requiredMm));
  const standards = getStraightStandardCrossSectionsMm(limits);
  const exact = standards.find((s) => s >= req - 0.5);
  if (exact !== undefined) return exact;
  return Math.ceil(req / 50) * 50;
}

/**
 * Foam + gaps required along one cross-section axis for `count` pieces.
 *
 * The configured foam value is the total outer padding on that axis (the shop
 * rule is 40 mm on each side = 80 mm total). The gap between adjacent profiles
 * is normally 30 mm but may be 20-40 mm; callers can pass an explicit gap when
 * they are evaluating a tight pack.
 */
export function straightCrossSectionRequiredMm(
  profileMm: number,
  count: number,
  limits: Partial<PackingLimits> | null | undefined,
  foamMm?: number,
  gapMm?: number,
): number {
  const outerFoam = Math.max(0, foamMm ?? limits?.sideFoamMm ?? 80);
  const gap = Math.max(
    0,
    gapMm ?? preferredProfileGapMm(limits),
  );
  const n = Math.max(0, Math.ceil(count || 0));
  if (n <= 0 || !(profileMm > 0)) return outerFoam;
  return outerFoam + n * profileMm + (n - 1) * gap;
}

export interface StraightStackCapacity {
  /** How many pieces fit across the carton width. */
  across: number;
  /** How many rows fit up the carton height. */
  high: number;
  /** Total pieces the cross-section can hold. */
  capacity: number;
  /** True when at least one piece fits with the configured foam. */
  fitsBox: boolean;
  /** Usable internal space after side foam (mm). */
  innerSpaceMm: { w: number; h: number };
  /** True when the profile was turned 90° to fit better. */
  isRotated: boolean;
}

/**
 * Cross-section capacity for straight (parallel) pieces with the real packing
 * foam: the configured value is the total outer padding per axis (shop rule
 * 40 mm each side = 80 mm total), plus 20-40 mm between adjacent pieces.
 *
 * Carton W/H are treated as the internal packing size, so the foam is the only
 * boundary allowance (board thickness is negligible at this scale).
 */
export function calculateStraightStackCapacity(
  profileW: number,
  profileH: number,
  boxWCm: number,
  boxHCm: number,
  limits: Partial<PackingLimits> | null | undefined,
  gapMm?: number,
): StraightStackCapacity {
  const outerW = Math.max(0, limits?.sideFoamMm ?? 80);
  const outerH = Math.max(0, limits?.topBottomFoamMm ?? outerW);
  const gap = Math.max(0, gapMm ?? preferredProfileGapMm(limits));
  const innerW = (boxWCm * 10) - outerW;
  const innerH = (boxHCm * 10) - outerH;

  const empty: StraightStackCapacity = {
    across: 0,
    high: 0,
    capacity: 0,
    fitsBox: false,
    innerSpaceMm: { w: innerW, h: innerH },
    isRotated: false,
  };

  if (!(profileW > 0) || !(profileH > 0) || innerW <= 0 || innerH <= 0) {
    return empty;
  }

  const lanes = (space: number, profile: number) =>
    space >= profile ? Math.floor((space + gap) / (profile + gap)) : 0;

  // Orientation 1: profile W across the box width.
  const across1 = Math.max(0, lanes(innerW, profileW));
  const high1 = Math.max(0, lanes(innerH, profileH));
  const cap1 = across1 * high1;

  // Orientation 2: profile turned 90°.
  const across2 = Math.max(0, lanes(innerW, profileH));
  const high2 = Math.max(0, lanes(innerH, profileW));
  const cap2 = across2 * high2;

  if (cap2 > cap1) {
    return {
      across: across2,
      high: high2,
      capacity: cap2,
      fitsBox: cap2 > 0,
      innerSpaceMm: { w: innerW, h: innerH },
      isRotated: true,
    };
  }

  return {
    across: across1,
    high: high1,
    capacity: cap1,
    fitsBox: cap1 > 0,
    innerSpaceMm: { w: innerW, h: innerH },
    isRotated: false,
  };
}

export interface CrossSectionPiece {
  widthMm: number;
  heightMm: number;
}

/**
 * Physical fit check for a mixed set of straight pieces in one carton
 * cross-section. Uses a real shelf packer with each piece's own profile
 * dimensions, 40 mm outer foam per side (80 mm total) and a variable 20-40 mm
 * gap between profiles.
 */
export function fitsPiecesInCrossSection(
  pieces: CrossSectionPiece[],
  boxWCm: number,
  boxHCm: number,
  limits: Partial<PackingLimits> | null | undefined,
  gapMm?: number,
): { fits: boolean; rows: number; across: number; gapMm: number } {
  const outerW = Math.max(0, limits?.sideFoamMm ?? 80);
  const outerH = Math.max(0, limits?.topBottomFoamMm ?? outerW);
  const innerW = boxWCm * 10 - outerW;
  const innerH = boxHCm * 10 - outerH;
  const usable = pieces.filter((p) => p.widthMm > 0 && p.heightMm > 0);
  if (usable.length === 0) return { fits: true, rows: 0, across: 0, gapMm: 0 };
  if (innerW <= 0 || innerH <= 0) return { fits: false, rows: 0, across: 0, gapMm: 0 };


  // Try the widest foam gap first so the reported gap is the one that really
  // fits; falling back to 20 mm only when the stack genuinely needs it.
  const gaps =
    gapMm !== undefined
      ? [gapMm]
      : [...profileGapOptionsMm(limits)].sort((a, b) => b - a);
  // A carton can be laid with either side across; evaluate both orientations.
  const orientations: Array<[number, number]> = [
    [innerW, innerH],
    [innerH, innerW],
  ];
  for (const gap of gaps) {
    for (const [cw, ch] of orientations) {
      const res = packCrossSection(usable, {
        containerWmm: cw,
        containerHmm: ch,
        gapMm: gap,
      });
      if (res.fits) {
        const counts = new Map<number, number>();
        for (const p of res.placed) {
          const key = Math.round(p.yMm);
          counts.set(key, (counts.get(key) || 0) + 1);
        }
        return {
          fits: true,
          rows: counts.size,
          across: Math.max(0, ...counts.values()),
          gapMm: gap,
        };
      }
    }
  }
  return { fits: false, rows: 0, across: 0, gapMm: 0 };
}

export interface PiecesCrossSectionSuggestion {
  wCm: number;
  hCm: number;
  gapMm: number;
  rows: number;
  across: number;
  usedWmm: number;
  usedHmm: number;
}

/**
 * Carton cross-sections the factory actually uses, printed sizes in cm.
 *
 * These are the cross-sections observed in _$Packing List -CURRENT.xlsx
 * (width x height of the carton). They are tried from the smallest area up, so
 * the carton follows the real piece count: one or two small pieces get a
 * 16 x 16 or 21 x 21 carton, not the 25 x 25 standard. The standard 25 x 25
 * carton is still in the list, so a full pack that needs it gets it. This
 * avoids inventing arbitrary sizes such as 27 x 21 while still allowing the
 * flat 17 x 62, 24 x 60, 33 x 45 and 71 x 51 cartons the factory really buys.
 */
const OBSERVED_FACTORY_CARTON_CROSS_SECTIONS_CM: ReadonlyArray<{
  wCm: number;
  hCm: number;
}> = [
  { wCm: 24, hCm: 24 },
  { wCm: 21, hCm: 21 },
  { wCm: 16, hCm: 16 },
  { wCm: 31, hCm: 31 },
  { wCm: 41, hCm: 41 },
  { wCm: 51, hCm: 51 },
  { wCm: 16, hCm: 25 },
  { wCm: 21, hCm: 25 },
  { wCm: 25, hCm: 26 },
  { wCm: 25, hCm: 33 },
  { wCm: 25, hCm: 36 },
  { wCm: 33, hCm: 43 },
  { wCm: 33, hCm: 44 },
  { wCm: 36, hCm: 38 },
  { wCm: 33, hCm: 45 },
  { wCm: 34, hCm: 48 },
  { wCm: 33, hCm: 48 },
  { wCm: 35, hCm: 48 },
  { wCm: 34, hCm: 49 },
  { wCm: 35, hCm: 49 },
  { wCm: 21, hCm: 51 },
  { wCm: 25, hCm: 51 },
  { wCm: 30, hCm: 51 },
  { wCm: 31, hCm: 51 },
  { wCm: 35, hCm: 51 },
  { wCm: 36, hCm: 51 },
  { wCm: 41, hCm: 43 },
  { wCm: 41, hCm: 51 },
  { wCm: 32, hCm: 53 },
  { wCm: 25, hCm: 60 },
  { wCm: 24, hCm: 60 },
  { wCm: 40, hCm: 61 },
  { wCm: 17, hCm: 61 },
  { wCm: 17, hCm: 62 },
  { wCm: 16, hCm: 62 },
  { wCm: 36, hCm: 63 },
  { wCm: 21, hCm: 65 },
  { wCm: 25, hCm: 65 },
  { wCm: 25, hCm: 66 },
  { wCm: 26, hCm: 66 },
  { wCm: 26, hCm: 67 },
  { wCm: 36, hCm: 67 },
  { wCm: 51, hCm: 71 },
  { wCm: 21, hCm: 71 },
  { wCm: 24, hCm: 71 },
  { wCm: 71, hCm: 21 },
  { wCm: 71, hCm: 51 },
  { wCm: 18, hCm: 120 },
  { wCm: 34, hCm: 100 },
  { wCm: 34, hCm: 131 },
];

export const FACTORY_CARTON_CROSS_SECTIONS_CM: ReadonlyArray<{
  wCm: number;
  hCm: number;
}> = [
  ...OBSERVED_FACTORY_CARTON_CROSS_SECTIONS_CM,
  { wCm: 25, hCm: 25 },
].sort((a, b) => {
  // Compact cartons first: smallest longest side, then smallest area. A 2-piece
  // pack is checked against 16 x 16 and 21 x 21 before the 25 x 25 standard,
  // and a near-square carton wins over a tall narrow one of the same area.
  const sideA = Math.max(a.wCm, a.hCm);
  const sideB = Math.max(b.wCm, b.hCm);
  if (sideA !== sideB) return sideA - sideB;
  return a.wCm * a.hCm - b.wCm * b.hCm;
});

/**
 * Snap a real straight-piece stack to a factory carton. Returns null only when
 * even the largest observed carton cannot hold the stack, so the caller can
 * keep the boxes separate instead of inventing a bigger size.
 */
export function findFactoryCrossSectionForPieces(
  pieces: CrossSectionPiece[],
  limits: Partial<PackingLimits> | null | undefined,
  standardPackCap?: number | null,
): PiecesCrossSectionSuggestion | null {
  const usable = pieces.filter((p) => p.widthMm > 0 && p.heightMm > 0);
  if (usable.length === 0) return null;

  // Shop practice: a carton that mixes two different profiles never uses the
  // 16 x 16 size, even when the geometry would fit. 16 x 16 is reserved for a
  // single (small) profile. Mixed profiles start at 21 x 21.
  const distinctProfiles = new Set(usable.map((p) => `${p.widthMm}x${p.heightMm}`));
  const mixed = distinctProfiles.size > 1;
  // 16 x 16 is only forbidden for mixed sets that contain a large profile
  // (height/width above 50 mm). Small-profile mixes may still use 16 x 16.
  const hasLargeProfile = usable.some((p) => Math.max(p.widthMm, p.heightMm) > 50);
  const blockSmallMixed = mixed && hasLargeProfile;

  // A full configured pcs/box pack keeps the factory standard carton (25 x 25)
  // instead of shrinking to the smallest geometry fit.
  const fullPack =
    standardPackCap !== null &&
    standardPackCap !== undefined &&
    standardPackCap > 0 &&
    usable.length === standardPackCap;

  const foamWMm = Math.max(0, limits?.sideFoamMm ?? 80);
  const foamHMm = Math.max(0, limits?.topBottomFoamMm ?? foamWMm);
  for (const size of FACTORY_CARTON_CROSS_SECTIONS_CM) {
    if (blockSmallMixed && Math.max(size.wCm, size.hCm) < 21) continue;
    if (fullPack && (size.wCm < 25 || size.hCm < 25)) continue;
    const fit = fitsPiecesInCrossSection(usable, size.wCm, size.hCm, limits);
    if (!fit.fits) continue;
    return {
      wCm: size.wCm,
      hCm: size.hCm,
      gapMm: fit.gapMm,
      rows: fit.rows,
      across: fit.across,
      usedWmm: Math.max(1, size.wCm * 10 - foamWMm),
      usedHmm: Math.max(1, size.hCm * 10 - foamHMm),
    };
  }
  return null;
}

/**
 * Smallest factory carton that physically holds a small bundle of straight
 * pieces. Used for a single short light, where the shop does not need the
 * 25 x 25 cm carton (16 x 16 or 21 x 21 is enough). Cartons are tried from the
 * smallest area up, so the box follows the piece count and profile size.
 */
export function findSmallestFactoryCrossSectionForPieces(
  pieces: CrossSectionPiece[],
  limits: Partial<PackingLimits> | null | undefined,
): PiecesCrossSectionSuggestion | null {
  const usable = pieces.filter((p) => p.widthMm > 0 && p.heightMm > 0);
  if (usable.length === 0) return null;

  const distinctProfiles = new Set(usable.map((p) => `${p.widthMm}x${p.heightMm}`));
  const mixed = distinctProfiles.size > 1;
  // 16 x 16 is only forbidden for mixed sets that contain a large profile
  // (height/width above 50 mm). Small-profile mixes may still use 16 x 16.
  const hasLargeProfile = usable.some((p) => Math.max(p.widthMm, p.heightMm) > 50);
  const blockSmallMixed = mixed && hasLargeProfile;

  const foamWMm = Math.max(0, limits?.sideFoamMm ?? 80);
  const foamHMm = Math.max(0, limits?.topBottomFoamMm ?? foamWMm);
  const sizes = [...FACTORY_CARTON_CROSS_SECTIONS_CM];
  for (const size of sizes) {
    if (blockSmallMixed && Math.max(size.wCm, size.hCm) < 21) continue;
    const fit = fitsPiecesInCrossSection(usable, size.wCm, size.hCm, limits);
    if (!fit.fits) continue;
    return {
      wCm: size.wCm,
      hCm: size.hCm,
      gapMm: fit.gapMm,
      rows: fit.rows,
      across: fit.across,
      usedWmm: Math.max(1, size.wCm * 10 - foamWMm),
      usedHmm: Math.max(1, size.hCm * 10 - foamHMm),
    };
  }
  return null;
}

/**
 * Smallest factory carton that physically holds a mixed set of straight pieces.
 * Every piece keeps its own profile rectangle; the real 2D packer enforces the
 * 80 mm total foam per axis and a 20-40 mm gap between adjacent profiles. The
 * result is snapped to a carton the factory can actually buy (16/21/25 cm, then
 * whole-centimetre growth only when a piece genuinely needs it).
 */
export function suggestPiecesCrossSectionCm(
  pieces: CrossSectionPiece[],
  limits: Partial<PackingLimits> | null | undefined,
  standardPackCap?: number | null,
): PiecesCrossSectionSuggestion | null {
  const usable = pieces.filter((p) => p.widthMm > 0 && p.heightMm > 0);
  if (usable.length === 0) return null;

  // Factory practice first: 25 x 25 whenever the stack fits, then only the
  // carton sizes actually seen on the packing lists. This stops the packer from
  // emitting arbitrary small sizes such as 21 x 16 for a normal 25 x 25 product.
  const factory = findFactoryCrossSectionForPieces(usable, limits, standardPackCap);
  if (factory) return factory;

  const outerW = Math.max(0, limits?.sideFoamMm ?? 80);
  const outerH = Math.max(0, limits?.topBottomFoamMm ?? outerW);
  const gaps = profileGapOptionsMm(limits);
  // The configured list describes the factory's printed buckets (15/20/25 cm).
  // Internally the packer works in effective packing sizes (160/210/250 mm),
  // which is why 15 -> 16 and 20 -> 21 are preserved on output.
  const standards = getStraightStandardCrossSectionsMm(limits).map((mm) =>
    mm === 150 ? 160 : mm === 200 ? 210 : mm,
  );
  const result = findCrossSectionForPieces(usable, {
    foamWMm: outerW,
    foamHMm: outerH,
    gapOptionsMm: gaps,
    preferredGapMm: preferredProfileGapMm(limits),
    standardCrossSectionsMm: standards,
    maxSideMm: 1200,
  });
  if (!result) return null;

  const counts = new Map<number, number>();
  for (const p of result.placed) {
    const key = Math.round(p.yMm);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return {
    wCm: result.wCm,
    hCm: result.hCm,
    gapMm: result.gapMm,
    rows: counts.size,
    across: Math.max(0, ...counts.values()),
    usedWmm: result.usedWmm,
    usedHmm: result.usedHmm,
  };
}

/**
 * Maximum number of identical straight profiles that physically fit a carton
 * cross-section. Uses the real rectangle packer over the allowed gap range so
 * mixed row arrangements (e.g. 2 x 50 mm + 2 x 71 mm) are counted correctly.
 */
export function geometricCrossSectionCapacity(
  profileW: number,
  profileH: number,
  boxWCm: number,
  boxHCm: number,
  limits: Partial<PackingLimits> | null | undefined,
  gapMm?: number,
): number {
  const outerW = Math.max(0, limits?.sideFoamMm ?? 80);
  const outerH = Math.max(0, limits?.topBottomFoamMm ?? outerW);
  const innerW = boxWCm * 10 - outerW;
  const innerH = boxHCm * 10 - outerH;
  if (!(profileW > 0) || !(profileH > 0) || innerW <= 0 || innerH <= 0) return 0;
  // Capacity/planning honours the configured nominal gap. Sizing and validation
  // pass an explicit gap (or explore the 20-40 mm range themselves) when the
  // packer may use thinner foam to make a carton fit.
  const gaps = gapMm !== undefined ? [gapMm] : [preferredProfileGapMm(limits)];
  return crossSectionCapacity(profileW, profileH, innerW, innerH, gaps);
}

/** Calculate stacking capacity and plan for same profile */
export function calculateSameProfileStacking(
  profileW: number,
  profileH: number,
  boxWCm: number,
  boxHCm: number,
  limits: PackingLimits,
  gapMm?: number,
): StackingPlanResult {
  if (!(profileW > 0) || !(profileH > 0)) {
    return {
      hasProfileData: false,
      stackCapacity: Infinity,
      across: 0,
      high: 0,
      planDescription: 'no profile data',
      fitsBox: true,
      innerSpaceMm: { w: boxWCm * 10, h: boxHCm * 10 },
    };
  }

  const res = calculateStraightStackCapacity(profileW, profileH, boxWCm, boxHCm, limits, gapMm);
  // Lane maths is a lower bound for identical profiles (it only counts a full
  // grid). The rectangle packer also finds mixed row arrangements, so capacity
  // is the best physical fit over the allowed 20-40 mm gap range.
  const geometric = geometricCrossSectionCapacity(profileW, profileH, boxWCm, boxHCm, limits, gapMm);
  const capacity = Math.max(res.fitsBox ? res.capacity : 0, geometric);
  return {
    hasProfileData: true,
    stackCapacity: capacity,
    across: res.across,
    high: res.high,
    planDescription: res.fitsBox
      ? `${res.across} across \u00d7 ${res.high} high`
      : capacity > 0
        ? `${capacity} pcs (mixed rows)`
        : 'profile does not fit',
    fitsBox: capacity > 0,
    innerSpaceMm: res.innerSpaceMm,
  };
}

export interface EffectiveCapacityExtra {
  /** Expected box length (cm) — used to estimate packaging weight. */
  boxLCm?: number;
  /** Driver weight carried by each piece (kg). */
  driversPerPieceKg?: number;
  /** Override for packaging weight per m². */
  packagingKgPerM2?: number;
  /**
   * Planning mode: the carton cross-section is sized from the pieces, so the
   * nominal 25 x 25 stack capacity must not shrink a configured pcs/box cap.
   */
  ignoreStackCapacity?: boolean;
}

/** Calculate effective pieces per box using the 3 limits */
export function calculateEffectivePcsPerBox(
  product: ProductMasterEntry | null,
  ruleCap: number | null,
  pieceLengthMm: number,
  boxWCm: number,
  boxHCm: number,
  limits: PackingLimits,
  extra?: EffectiveCapacityExtra,
): EffectiveCapacityResult {
  // 1. Stack capacity
  let stackCapacity = Infinity;
  if (product && product.widthMm && product.heightMm) {
    const stackRes = calculateSameProfileStacking(
      product.widthMm,
      product.heightMm,
      boxWCm,
      boxHCm,
      limits,
    );
    stackCapacity = stackRes.stackCapacity > 0 ? stackRes.stackCapacity : 1;
  }

  // 2. Weight capacity — fixture weight only. Carton/foam tare is not counted.
  const pieceWeight = calculatePieceWeightKg(pieceLengthMm, product);
  const driversPerPieceKg = extra?.driversPerPieceKg ?? 0;
  const perPieceKg = pieceWeight + driversPerPieceKg;
  let weightCapacity = Infinity;
  if (perPieceKg > 0) {
    weightCapacity = Math.floor(limits.maxBoxWeightKg / perPieceKg);
    if (weightCapacity < 1) weightCapacity = 1; // a single piece that alone breaks weight still gets its own box
  }

  // 3. Rule cap
  const effectiveRuleCap = product?.pcsPerBoxRuleCap ?? ruleCap;

  const validCaps: Array<{ cap: number; reason: 'rule_cap' | 'stack_capacity' | 'max_weight' }> = [];
  if (effectiveRuleCap !== null && effectiveRuleCap > 0) {
    validCaps.push({ cap: effectiveRuleCap, reason: 'rule_cap' });
  }
  if (!extra?.ignoreStackCapacity && stackCapacity !== Infinity && stackCapacity > 0) {
    validCaps.push({ cap: stackCapacity, reason: 'stack_capacity' });
  }
  if (weightCapacity !== Infinity && weightCapacity > 0) {
    validCaps.push({ cap: weightCapacity, reason: 'max_weight' });
  }

  if (validCaps.length === 0) {
    return {
      effectivePcsPerBox: 8,
      decidedBy: 'none',
      decidedByText: 'default (8 pcs)',
      ruleCap: effectiveRuleCap,
      stackCapacity,
      weightCapacity,
      estimatedPieceWeightKg: pieceWeight,
    };
  }

  validCaps.sort((a, b) => a.cap - b.cap);
  const smallest = validCaps[0]!;

  let decidedByText = '';
  if (smallest.reason === 'max_weight') {
    decidedByText = `max weight (${smallest.cap} pcs)`;
  } else if (smallest.reason === 'stack_capacity') {
    decidedByText = `stack capacity (${smallest.cap} pcs)`;
  } else {
    decidedByText = `rule cap (${smallest.cap} pcs)`;
  }

  return {
    effectivePcsPerBox: smallest.cap,
    decidedBy: smallest.reason,
    decidedByText,
    ruleCap: effectiveRuleCap,
    stackCapacity,
    weightCapacity,
    estimatedPieceWeightKg: pieceWeight,
  };
}

// ---------------------------------------------------------------------------
// Step 2: Linear Boxes (Lane Stacking & Box Sizing Engine)
// ---------------------------------------------------------------------------

export interface LinearLanesResult {
  across: number;
  high: number;
  totalLanes: number;
  isRotated: boolean;
  fitsBox: boolean;
}

/** Calculate cross-section lanes K = across * high for a linear profile */
export function calculateLinearCrossSectionLanes(
  profileW: number,
  profileH: number,
  limits: PackingLimits,
): LinearLanesResult {
  const wMax = (limits.boxWidthCm ?? 25) * 10;
  const hMax = (limits.boxHeightCm ?? 25) * 10;
  const sideFoam = limits.sideFoamMm ?? 80;
  const topBottomFoam = limits.topBottomFoamMm ?? 80;

  // Foam is the total outer padding per axis (e.g. 250 - 80 = 170 mm).
  const uw = wMax - sideFoam;
  const uh = hMax - topBottomFoam;

  if (profileW <= 0 || profileH <= 0 || uw <= 0 || uh <= 0) {
    return { across: 0, high: 0, totalLanes: 0, isRotated: false, fitsBox: false };
  }

  const preferredGap = preferredProfileGapMm(limits);
  const gap = Math.max(0, preferredGap);
  // The nominal gap (configured 20-40 mm, default 30) is what capacity is
  // quoted against; tighter gaps are only used by the box-sizing search.
  // Orientation 1 (normal: w along W, h along H)
  const across1 = Math.floor((uw + gap) / (profileW + gap));
  const high1 = Math.floor((uh + gap) / (profileH + gap));
  const k1 = Math.max(0, across1) * Math.max(0, high1);

  // Orientation 2 (turned 90 deg: h along W, w along H)
  const across2 = Math.floor((uw + gap) / (profileH + gap));
  const high2 = Math.floor((uh + gap) / (profileW + gap));
  const k2 = Math.max(0, across2) * Math.max(0, high2);

  const candidate: LinearLanesResult =
    k1 >= k2 && k1 > 0
      ? { across: across1, high: high1, totalLanes: k1, isRotated: false, fitsBox: true }
      : k2 > 0
        ? { across: across2, high: high2, totalLanes: k2, isRotated: true, fitsBox: true }
        : { across: 0, high: 0, totalLanes: 0, isRotated: false, fitsBox: false };

  return candidate;
}

export const canFitInStandardCarton = calculateLinearCrossSectionLanes;

export interface LanePiece {
  id?: string;
  cellId?: string;
  drawingId?: string;
  locationId?: string;
  lightNo?: number;
  lengthMm: number;
  weightKg?: number;
  label?: string;
  areaTag?: string;
  [key: string]: any;
}

export interface LinearLane {
  pieces: LanePiece[];
  totalLengthMm: number;
}

/**
 * Lane length in mm. The 60 mm section connector is already carried by the
 * packed piece length, so lane junctions only need the plain in-line gap —
 * adding it here too would double-count it.
 */
export function getLaneLength(
  pieces: LanePiece[],
  inLineGap: number = 20,
): number {
  if (pieces.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < pieces.length; i++) {
    sum += pieces[i]!.lengthMm;
    if (i < pieces.length - 1) sum += inLineGap;
  }
  return sum;
}

export function canAddPieceToLane(
  lane: LinearLane,
  pieceLengthMm: number,
  limits: PackingLimits,
): boolean {
  const laneCapacity = limits.laneCapacityMm ?? 2600;
  const inLineGap = limits.inLineGapMm ?? 20;
  const shortThreshold = limits.shortPieceThresholdMm ?? 1000;

  // A lane may hold at most ONE piece >= 1000 mm; any number of pieces < 1000 mm
  if (pieceLengthMm >= shortThreshold) {
    const hasLongPiece = lane.pieces.some((p) => p.lengthMm >= shortThreshold);
    if (hasLongPiece) return false;
  }

  const currentLen = getLaneLength(lane.pieces, inLineGap);
  const newLen = lane.pieces.length === 0
    ? pieceLengthMm
    : currentLen + inLineGap + pieceLengthMm;

  return newLen <= laneCapacity;
}

export interface LinearBoxDimsResult {
  l: number;
  w: number;
  h: number;
  unit: string;
  lanesUsed: number;
  fillPct: number;
  laneDescriptions: string[];
}

export function calculateLinearBoxDims(
  lanes: LinearLane[],
  profileW: number,
  profileH: number,
  limits: PackingLimits,
  isRotated: boolean = false,
  ruleMarginMm?: number,
  standardPackCap: number | null = null,
): LinearBoxDimsResult {
  const activeLanes = lanes.filter((l) => l.pieces.length > 0);
  const lanesUsed = activeLanes.length;
  // No extra length margin: straight boxes end at the rounded-up piece length.
  const marginMm = ruleMarginMm ?? 0;
  const sideFoam = limits.sideFoamMm ?? 80;
  const topBottomFoam = limits.topBottomFoamMm ?? 80;
  const gaps = profileGapOptionsMm(limits);
  const preferredGap = preferredProfileGapMm(limits);
  const maxW = (limits.boxWidthCm ?? 25) * 10;
  const maxH = (limits.boxHeightCm ?? 25) * 10;
  const inLineGap = limits.inLineGapMm ?? 20;
  const laneCapacity = limits.laneCapacityMm ?? 2600;

  const laneDescriptions = activeLanes.map((lane, idx) => {
    const len = getLaneLength(lane.pieces, inLineGap);
    const pcsStr = lane.pieces.map((p) => p.lengthMm).join(', ');
    return `Lane ${idx + 1}: [${pcsStr}] = ${len} mm`;
  });

  if (lanesUsed === 0) {
    return {
      l: 0,
      w: Math.ceil(maxW / 10),
      h: Math.ceil(maxH / 10),
      unit: 'cm',
      lanesUsed: 0,
      fillPct: 0,
      laneDescriptions: [],
    };
  }

  const longestLaneMm = Math.max(
    ...activeLanes.map((l) => getLaneLength(l.pieces, inLineGap)),
  );
  const boxLMm = longestLaneMm + marginMm;

  let effW = profileW;
  let effH = profileH;
  if (isRotated) {
    effW = profileH;
    effH = profileW;
  }

  let bestW = maxW;
  let bestH = maxH;
  let minArea = Infinity;
  let bestStrip = true;
  let bestMaxSide = Infinity;

  const totalPieces = activeLanes.reduce((sum, lane) => sum + lane.pieces.length, 0);
  const isFullStandardPack =
    standardPackCap !== null &&
    standardPackCap > 0 &&
    (lanesUsed === standardPackCap || totalPieces === standardPackCap);
  const stdWCm = Math.max(1, maxW / 10);
  const stdHCm = Math.max(1, maxH / 10);

  let usedCarton = false;
  let bestGapDistance = Infinity;
  if (isFullStandardPack) {
    for (const gap of gaps) {
      const standardFit = calculateStraightStackCapacity(
        profileW,
        profileH,
        stdWCm,
        stdHCm,
        limits,
        gap,
      );
      if (standardFit.fitsBox && standardFit.capacity >= lanesUsed) {
        const distance = Math.abs(gap - preferredGap);
        if (!usedCarton || distance < bestGapDistance) {
          bestW = straightOuterCm(stdWCm, limits) * 10;
          bestH = straightOuterCm(stdHCm, limits) * 10;
          usedCarton = true;
          bestGapDistance = distance;
        }
      }
    }
  }

  if (!usedCarton && effW > 0 && effH > 0) {
    const MAX_ASPECT = 2.5;
    let bestFlat = false;
    const laneOrientations = effW === effH
      ? [{ ow: effW, oh: effH }]
      : [{ ow: effW, oh: effH }, { ow: effH, oh: effW }];
    // Partial packs size W/H directly from the profile stack + foam/gaps.
    // A 20 mm gap is allowed when it avoids a bigger carton; otherwise the
    // configured nominal gap is preferred.
    for (const gap of gaps) {
      const gapDistance = Math.abs(gap - preferredGap);
      for (const { ow, oh } of laneOrientations) {
        for (let a = 1; a <= lanesUsed; a++) {
          const h = Math.ceil(lanesUsed / a);
          const curW = snapStraightBucketMm(a * ow + (a - 1) * gap + sideFoam);
          const curH = snapStraightBucketMm(h * oh + (h - 1) * gap + topBottomFoam);
          const area = curW * curH;
          const ratio = Math.max(curW, curH) / Math.min(curW, curH);
          const isStrip = ratio > MAX_ASPECT;
          const maxSide = Math.max(curW, curH);
          const curFlat = curW >= curH;
          if (
            (bestStrip && !isStrip) ||
            (bestStrip === isStrip && area < minArea) ||
            (bestStrip === isStrip && area === minArea && maxSide < bestMaxSide) ||
            (bestStrip === isStrip && area === minArea && maxSide === bestMaxSide && curFlat && !bestFlat) ||
            (bestStrip === isStrip &&
              area === minArea &&
              maxSide === bestMaxSide &&
              curFlat === bestFlat &&
              gapDistance < bestGapDistance)
          ) {
            bestStrip = isStrip;
            minArea = area;
            bestMaxSide = maxSide;
            bestFlat = curFlat;
            bestGapDistance = gapDistance;
            bestW = curW;
            bestH = curH;
          }
        }
      }
    }
  }

  const totalPiecesLength = activeLanes.reduce(
    (sum, lane) => sum + lane.pieces.reduce((s, p) => s + p.lengthMm, 0),
    0
  );
  const fillPct = lanesUsed > 0 ? Math.round((totalPiecesLength / (lanesUsed * laneCapacity)) * 100) : 0;

  return {
    l: Math.ceil(boxLMm / 10),
    w: Math.ceil(bestW / 10),
    h: Math.ceil(bestH / 10),
    unit: 'cm',
    lanesUsed,
    fillPct,
    laneDescriptions,
  };
}

export interface PackedLinearBox {
  lanes: LinearLane[];
  totalPieces: number;
  totalWeightKg: number;
  dims: LinearBoxDimsResult;
}

/**
 * Deterministic packing of linear units into boxes with K lanes.
 * Sort units by longest piece descending, place each in best-fitting lane (least remaining length).
 */
export function packLinearUnitsIntoBoxes(
  units: Array<{
    pieces: LanePiece[];
    longestPieceMm: number;
    totalWeightKg: number;
  }>,
  totalLanesK: number,
  profileW: number,
  profileH: number,
  isRotated: boolean,
  limits: PackingLimits,
  ruleCap: number | null,
  ruleMarginMm?: number,
): PackedLinearBox[] {
  const K = Math.max(1, totalLanesK);
  const laneCapacity = limits.laneCapacityMm ?? 2600;
  const inLineGap = limits.inLineGapMm ?? 20;
  const maxWeight = limits.maxBoxWeightKg ?? 25;

  // Sort units by longest piece descending
  const sortedUnits = [...units].sort((a, b) => b.longestPieceMm - a.longestPieceMm);

  const effectiveK =
    ruleCap !== null && ruleCap > 0 ? Math.min(K, ruleCap) : K;

  const boxes: Array<{
    lanes: LinearLane[];
    totalPieces: number;
    totalWeightKg: number;
  }> = [];

  function tryPlaceInBox(
    box: { lanes: LinearLane[]; totalPieces: number; totalWeightKg: number },
    unit: { pieces: LanePiece[]; longestPieceMm: number; totalWeightKg: number },
  ): boolean {
    // Check max weight (allow if box currently has 0 pieces)
    if (box.totalPieces > 0 && box.totalWeightKg + unit.totalWeightKg > maxWeight) {
      return false;
    }

    // Try to find distinct lanes for each piece in unit
    // If unit.pieces.length === 1:
    if (unit.pieces.length === 1) {
      const p = unit.pieces[0]!;
      let bestLaneIdx = -1;
      let minRemainingLen = Infinity;
      let isNewLane = false;

      // Check existing lanes (stacking a short piece end-to-end consumes 0 new cross-section lanes)
      for (let i = 0; i < box.lanes.length; i++) {
        const lane = box.lanes[i]!;
        if (canAddPieceToLane(lane, p.lengthMm, limits)) {
          const newLen = lane.pieces.length === 0
            ? p.lengthMm
            : getLaneLength([...lane.pieces, p], inLineGap);
          const rem = laneCapacity - newLen;
          if (rem < minRemainingLen) {
            minRemainingLen = rem;
            bestLaneIdx = i;
            isNewLane = false;
          }
        }
      }

      // Check if we can open an empty lane in this box (capped by effectiveK = min(K, ruleCap))
      if (box.lanes.length < effectiveK) {
        const rem = laneCapacity - p.lengthMm;
        // Prefer existing lane unless new lane gives strictly smaller remaining length (rare)
        if (rem < minRemainingLen || bestLaneIdx === -1) {
          minRemainingLen = rem;
          bestLaneIdx = box.lanes.length;
          isNewLane = true;
        }
      }

      if (bestLaneIdx === -1) return false;

      if (isNewLane) {
        box.lanes.push({
          pieces: [p],
          totalLengthMm: p.lengthMm,
        });
      } else {
        const lane = box.lanes[bestLaneIdx]!;
        lane.pieces.push(p);
        lane.totalLengthMm = getLaneLength(lane.pieces, inLineGap);
      }
      box.totalPieces += 1;
      box.totalWeightKg += unit.totalWeightKg;
      return true;
    }

    // Unit has multiple pieces (whole light together: all its pieces in one box, different lanes)
    if (unit.pieces.length > effectiveK) {
      // More pieces than allowed lanes in a box
      return false;
    }

    // Temporary copy of lanes to check fit
    const tempLanes = box.lanes.map((l) => ({
      pieces: [...l.pieces],
      totalLengthMm: l.totalLengthMm,
    }));
    const availableLanesCount = effectiveK;
    const assignedLaneIndices = new Set<number>();

    // For each piece in unit (sorted descending by length)
    const unitPiecesSorted = [...unit.pieces].sort((a, b) => b.lengthMm - a.lengthMm);

    for (const p of unitPiecesSorted) {
      let bestLaneIdx = -1;
      let minRemainingLen = Infinity;
      let isNewLane = false;

      for (let i = 0; i < tempLanes.length; i++) {
        if (assignedLaneIndices.has(i)) continue;
        const lane = tempLanes[i]!;
        if (canAddPieceToLane(lane, p.lengthMm, limits)) {
          const newLen = lane.pieces.length === 0
            ? p.lengthMm
            : getLaneLength([...lane.pieces, p], inLineGap);
          const rem = laneCapacity - newLen;
          if (rem < minRemainingLen) {
            minRemainingLen = rem;
            bestLaneIdx = i;
            isNewLane = false;
          }
        }
      }

      if (tempLanes.length < availableLanesCount && (bestLaneIdx === -1 || (laneCapacity - p.lengthMm) < minRemainingLen)) {
        if (!assignedLaneIndices.has(tempLanes.length)) {
          minRemainingLen = laneCapacity - p.lengthMm;
          bestLaneIdx = tempLanes.length;
          isNewLane = true;
        }
      }

      if (bestLaneIdx === -1) {
        return false; // Could not fit all pieces of this light in different lanes
      }

      if (isNewLane) {
        tempLanes.push({ pieces: [p], totalLengthMm: p.lengthMm });
        assignedLaneIndices.add(bestLaneIdx);
      } else {
        tempLanes[bestLaneIdx]!.pieces.push(p);
        tempLanes[bestLaneIdx]!.totalLengthMm = getLaneLength(
          tempLanes[bestLaneIdx]!.pieces,
          inLineGap,
        );
        assignedLaneIndices.add(bestLaneIdx);
      }
    }

    // All pieces fitted! Commit tempLanes
    box.lanes = tempLanes;
    box.totalPieces += unit.pieces.length;
    box.totalWeightKg += unit.totalWeightKg;
    return true;
  }

  for (const unit of sortedUnits) {
    let placed = false;
    for (const b of boxes) {
      if (tryPlaceInBox(b, unit)) {
        placed = true;
        break;
      }
    }
    if (!placed) {
      // Open new box
      const newBox = {
        lanes: [] as LinearLane[],
        totalPieces: 0,
        totalWeightKg: 0,
      };
      const ok = tryPlaceInBox(newBox, unit);
      if (ok) {
        boxes.push(newBox);
      } else {
        // If single oversized piece doesn't fit in a standard lane, place in standalone box lane anyway
        newBox.lanes.push({
          pieces: unit.pieces,
          totalLengthMm: getLaneLength(unit.pieces, inLineGap),
        });
        newBox.totalPieces = unit.pieces.length;
        newBox.totalWeightKg = unit.totalWeightKg;
        boxes.push(newBox);
      }
    }
  }

  return boxes.map((b) => ({
    lanes: b.lanes,
    totalPieces: b.totalPieces,
    totalWeightKg: b.totalWeightKg,
    dims: calculateLinearBoxDims(b.lanes, profileW, profileH, limits, isRotated, ruleMarginMm, ruleCap),
  }));
}
