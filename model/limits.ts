import limitsJson from '../config/limits.json';
import type { ProductMasterEntry } from './productMaster';

export interface PackingLimits {
  maxBoxWeightKg: number;
  /** Allowed overweight tolerance (kg) above maxBoxWeightKg before hard-blocking. */
  weightToleranceKg: number;
  boxWidthCm: number;
  boxHeightCm: number;
  /** mm added to each inner cross-section dimension to get the outer carton size (capped at the max standard). */
  boxOuterToleranceMm: number;
  /** Total foam across the carton width: 20 mm each side = 40 mm. */
  sideFoamMm: number;
  /** Total foam across the carton height: 20 mm each side = 40 mm. */
  topBottomFoamMm: number;
  /** Nominal foam sheet between profiles. The packer may use 20-40 mm to fit efficiently. */
  gapBetweenPiecesMm: number;
  /** Standard straight-carton cross-sections (mm), smallest first. */
  straightStandardCrossSectionsMm: number[];
  inLineGapMm: number;
  laneCapacityMm: number;
  shortPieceThresholdMm: number;
  linearBoxMarginMm: number;
  connectorLengthMm: number;
  /** Connector length at every joint between two sections of one light (mm). */
  jointConnectorMm: number;
  nestGapMm: number;

  // Flat (bent/curved/ring) limits: NONE by default (null = orange "no limit set")
  flatMaxPlanSideMm: number | null;
  flatMaxHeightMm: number | null;
  flatMaxPieces: number | null;

  /**
   * Packaging (box board + foam) weight per m². Defaults to 0 because dispatch
   * weight is quoted on the fixture net weight only, not the carton tare.
   */
  packagingKgPerM2?: number;

  // Backwards compatibility aliases
  lengthMarginCm: number;
  wallThicknessMm: number;
  paddingPerPieceMm: number;
}

export interface BentSettings {
  foamMm: number;
  alwaysMm: number;
  connectorLengthMm: number;
  gapBetweenStackedMm: number;
  topBottomFoamMm: number;
  maxFlatBoxHeightMm: number | null;
  maxPlanLengthMm: number | null;
  maxPlanWidthMm: number | null;
  maxPieces: number | null;
  maxWeightKg: number;
  nestGapMm: number;
  mixDifferentBentShapes: boolean;
  mergeLeftoversAcrossDrawings: boolean;
  useSameEndAllowanceForStraight: boolean;
  defaultRadiusRef: 'outer' | 'centre' | 'inner';
  angleConvention: 'interior' | 'deflection';
}

export function straightOuterCm(innerCm: number, limits: PackingLimits): number {
  return innerCm === 15 || innerCm === 20
    ? innerCm + (limits.boxOuterToleranceMm ?? 10) / 10
    : innerCm;
}

export function straightInnerCm(outerCm: number, limits: PackingLimits): number {
  for (const inner of [15, 20]) {
    if (straightOuterCm(inner, limits) === outerCm) return inner;
  }
  return outerCm;
}

/**
 * Snap a raw required straight cross-section axis (mm) up to factory carton
 * buckets: <= 160 mm -> 160 mm (16 cm), 161..210 -> 210 mm (21 cm),
 * 211..250 -> 250 mm (25 cm), > 250 -> rounded up to whole cm.
 */
export function snapStraightBucketMm(requiredMm: number): number {
  const req = Math.max(1, Math.ceil(requiredMm));
  if (req <= 160) return 160;
  if (req <= 210) return 210;
  if (req <= 250) return 250;
  return Math.ceil(req / 10) * 10;
}

/** Foam between adjacent profiles may vary in this range. */
export const MIN_PROFILE_GAP_MM = 20;
export const MAX_PROFILE_GAP_MM = 40;

/** Nominal gap requested by the settings (clamped to the usable 20-40 mm band). */
export function preferredProfileGapMm(
  limits: Partial<PackingLimits> | null | undefined,
): number {
  const configured = Number(limits?.gapBetweenPiecesMm);
  if (!Number.isFinite(configured) || configured <= 0) return 10;
  if (configured < MIN_PROFILE_GAP_MM || configured > MAX_PROFILE_GAP_MM) return configured;
  return Math.min(MAX_PROFILE_GAP_MM, Math.max(MIN_PROFILE_GAP_MM, configured));
}

/**
 * Gaps the packer may use between adjacent profiles. The physical foam can be
 * anywhere from 20 to 40 mm, so tight packs use 20 mm and normal packs use the
 * configured nominal value; 40 mm stays available for oversized/show packs.
 * A custom value outside the band is honoured exactly.
 */
export function profileGapOptionsMm(
  limits: Partial<PackingLimits> | null | undefined,
): number[] {
  const configured = Number(limits?.gapBetweenPiecesMm);
  if (!Number.isFinite(configured) || configured <= 0) {
    return [MIN_PROFILE_GAP_MM, 30, MAX_PROFILE_GAP_MM];
  }
  if (configured < MIN_PROFILE_GAP_MM || configured > MAX_PROFILE_GAP_MM) {
    return [configured];
  }
  return Array.from(new Set([MIN_PROFILE_GAP_MM, configured, MAX_PROFILE_GAP_MM])).sort(
    (a, b) => a - b,
  );
}

export function bentPaddingMm(settings = DEFAULT_BENT_SETTINGS, vertical = false): number {
  const foam = vertical ? settings.topBottomFoamMm : settings.foamMm;
  return 2 * foam + settings.alwaysMm;
}

/**
 * Stacking thickness of a bent/curved extrusion.
 *
 * Drawings often print a 40 mm profile width in the field that is labelled
 * "height". Using that as the layer thickness produced a 14 cm box
 * (40 + 100 mm foam) instead of the correct 16 cm box (58 + 100 mm).
 * Extrusion profiles therefore never use less than the 58 mm standard depth.
 * Heights above 250 mm are not profile depths (they are diameters or overall
 * fixture sizes) and are ignored.
 */
export function curvedLayerHeightMm(...candidates: Array<number | null | undefined>): number {
  const masterHeight = candidates[0];
  if (masterHeight && masterHeight > 0 && masterHeight <= 250) return Math.max(58, masterHeight);
  let height = 0;
  for (const value of candidates) {
    if (typeof value !== 'number' || !Number.isFinite(value)) continue;
    if (value < 1 || value > 250) continue;
    if (value > height) height = value;
  }
  return Math.max(height, 58);
}

export const DEFAULT_PACKING_LIMITS: PackingLimits = {
  maxBoxWeightKg: limitsJson.maxBoxWeightKg ?? 25,
  weightToleranceKg: (limitsJson as any).weightToleranceKg ?? 1,
  boxWidthCm: limitsJson.boxWidthCm ?? 25,
  boxHeightCm: limitsJson.boxHeightCm ?? 25,
  boxOuterToleranceMm: (limitsJson as any).boxOuterToleranceMm ?? 10,
  sideFoamMm: (limitsJson as any).sideFoamMm ?? 40,
  topBottomFoamMm: (limitsJson as any).topBottomFoamMm ?? 40,
  gapBetweenPiecesMm: (limitsJson as any).gapBetweenPiecesMm ?? 10,
  straightStandardCrossSectionsMm:
    Array.isArray((limitsJson as any).straightStandardCrossSectionsMm) &&
    (limitsJson as any).straightStandardCrossSectionsMm.length > 0
      ? ((limitsJson as any).straightStandardCrossSectionsMm as number[])
          .filter((v) => typeof v === 'number' && v > 0)
          .sort((a, b) => a - b)
      : [150, 200, 250],
  inLineGapMm: (limitsJson as any).inLineGapMm ?? 20,
  laneCapacityMm: (limitsJson as any).laneCapacityMm ?? 2600,
  shortPieceThresholdMm: (limitsJson as any).shortPieceThresholdMm ?? 1000,
  linearBoxMarginMm: (limitsJson as any).linearBoxMarginMm ?? 100,
  connectorLengthMm: (limitsJson as any).connectorLengthMm ?? 50,
  jointConnectorMm: (limitsJson as any).sectionJointConnectorMm ?? 60,
  nestGapMm: (limitsJson as any).nestGapMm ?? 20,
  flatMaxPlanSideMm: (limitsJson as any).flatMaxPlanSideMm ?? null,
  flatMaxHeightMm: (limitsJson as any).flatMaxHeightMm ?? null,
  flatMaxPieces: (limitsJson as any).flatMaxPieces ?? null,
  packagingKgPerM2: (limitsJson as any).packagingKgPerM2 ?? 0,
  lengthMarginCm: limitsJson.lengthMarginCm ?? 10,
  wallThicknessMm: limitsJson.wallThicknessMm ?? 5,
  paddingPerPieceMm: limitsJson.paddingPerPieceMm ?? 10,
};

export const DEFAULT_BENT_SETTINGS: BentSettings = {
  foamMm: (limitsJson as any).bentFoamMm ?? 40,
  alwaysMm: (limitsJson as any).bentAlwaysMm ?? 20,
  connectorLengthMm: (limitsJson as any).bentConnectorLengthMm ?? 50,
  gapBetweenStackedMm: (limitsJson as any).bentGapBetweenStackedMm ?? 40,
  topBottomFoamMm: (limitsJson as any).bentTopBottomFoamMm ?? 40,
  maxFlatBoxHeightMm: (limitsJson as any).bentMaxFlatBoxHeightMm ?? null,
  maxPlanLengthMm: (limitsJson as any).bentMaxPlanLengthMm ?? null,
  maxPlanWidthMm: (limitsJson as any).bentMaxPlanWidthMm ?? null,
  maxPieces: (limitsJson as any).flatMaxPieces ?? null,
  maxWeightKg: (limitsJson as any).maxBoxWeightKg ?? 30,
  nestGapMm: (limitsJson as any).nestGapMm ?? 20,
  mixDifferentBentShapes: (limitsJson as any).mixDifferentBentShapes ?? false,
  mergeLeftoversAcrossDrawings: (limitsJson as any).mergeLeftoversAcrossDrawings ?? true,
  useSameEndAllowanceForStraight: (limitsJson as any).useSameEndAllowanceForStraight ?? false,
  defaultRadiusRef: ((limitsJson as any).defaultRadiusRef as any) ?? 'centre',
  angleConvention: ((limitsJson as any).angleConvention as any) ?? 'interior',
};

/** Weight limit + allowed tolerance for a box. */
export interface WeightPolicy {
  /** Nominal maximum gross weight (kg). */
  limitKg: number;
  /** Allowed tolerance above the nominal limit (kg). */
  toleranceKg: number;
  /** Weight above this is a hard violation (unless it is a standard full pack). */
  hardLimitKg: number;
}

export function getWeightPolicy(limits: PackingLimits): WeightPolicy {
  const limitKg = Math.max(0, Number(limits.maxBoxWeightKg) || 0);
  const toleranceKg = Math.max(0, Number(limits.weightToleranceKg ?? 1) || 0);
  return { limitKg, toleranceKg, hardLimitKg: limitKg + toleranceKg };
}

/** Get effective limits for a product, taking custom fixed box size and per-product overrides into account */
export function getEffectiveLimitsForProduct(
  limits: PackingLimits,
  product?: ProductMasterEntry | null,
): PackingLimits {
  if (!product) return limits;
  const effective = { ...limits };
  if (product.customFixedBoxSize) {
    effective.boxWidthCm = product.customFixedBoxSize.w;
    effective.boxHeightCm = product.customFixedBoxSize.h;
  }
  if ((product as any).maxBoxWeightKg) {
    effective.maxBoxWeightKg = (product as any).maxBoxWeightKg;
  }
  if ((product as any).laneCapacityMm) {
    effective.laneCapacityMm = (product as any).laneCapacityMm;
  }
  return effective;
}