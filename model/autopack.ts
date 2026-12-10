import { straightOuterCm, curvedLayerHeightMm, bentPaddingMm } from './limits';
import { computeCombinedFlatBoxDims, type PackProfile } from './packProfile';
/**
 * Deterministic Auto-Pack Algorithm.
 * Implements pure deterministic packing based on product family rules.
 * No AI, pure reproducible business logic.
 */

import { v4 as uuid } from 'uuid';
import type { Drawing, SectionCell, Box, BoxLine, LocationEntry } from './types';
import {
  type PackingRule,
  findRuleForDrawing,
  cleanFamilyKey,
  extractProductFamily,
} from './packingRules';
import {
  getLocationQuantity,
  getDrawingLocationsTotal,
  formatLocationTag,
  getPackedQtyForLocationSection,
} from './locations';
import type { ProductMasterEntry } from './productMaster';
import { findProductInMaster } from './productMaster';
import type { PackingLimits } from './limits';
import { DEFAULT_PACKING_LIMITS, DEFAULT_BENT_SETTINGS } from './limits';
import {
  calculateStraightStackCapacity,
  calculateEffectivePcsPerBox,
  calculatePackagingWeightKg,
  getLaneLength,
  packLinearUnitsIntoBoxes,
  suggestPiecesCrossSectionCm,
  type LanePiece,
} from './stacking';
import { computeBentBoxDimensions } from './bentGeometry';
import {
  computeBoxJointAllowanceMap,
  getPieceLengthMm,
  resolveAutoPackStraightCrossSectionCm,
  resolvePackCap,
  resolveStraightPackCap,
  suggestBoxLengthCm,
  verifiedLaneLengths,
} from './boxes';
export { getPieceLengthMm } from './boxes';
import { computeSectionJointAllowanceMm, hasStraightSection } from './cells';
import {
  classifyCellPacking,
  computeCurvePiecePlan,
  computeFlatBoxDims,
  derivePackProfile,
  extractParsedDiameterMm,
  type CurvePiecePlan,
} from './packProfile';
import {
  getProfileConnectorSizeMm,
  getProfilePcsPerBox,
  getDownlightItemDimsMm,
  isDownlightProduct,
  isDownlightDrawing,
  findProfileSpec,
  PROFILE_CATALOG,
  DOWNLIGHT_BOX_DIMS,
  type ProfileSpec,
} from '../config/profileCatalog';
import {
  packDownlightPool,
  suggestCompactBoxDimsForItems,
  canFitItemsInBox3D,
  uniformGridCapacityInBox,
  validateDownlightBoxAllocation,
  getFixedEnvelopeForItemMm,
  FIXED_DOWNLIGHT_CARTON_CM,
  type DownlightPackItem,
} from './downlightPacking';
import { calculatePieceWeightKg } from './stacking';
import allowedProfilePairs from '../config/allowedProfilePairs.json';

/**
 * Profile pairs that have actually shared a carton in the factory packing
 * lists. Used to gate cross-family straight-box merges: same-family pieces may
 * always share, different families only when the pair is in this list.
 */
const ALLOWED_MIXED_FAMILY_PAIRS = new Set(
  (allowedProfilePairs as Array<[string, string, number]>).map(([a, b]) => {
    const ka = cleanFamilyKey(a);
    const kb = cleanFamilyKey(b);
    return ka <= kb ? `${ka}|${kb}` : `${kb}|${ka}`;
  }),
);

function canAddFamilyToStraightBin(
  familiesInBin: Set<string>,
  family: string,
): boolean {
  const key = cleanFamilyKey(family);
  if (!key || familiesInBin.size === 0 || familiesInBin.has(key)) return true;
  for (const other of familiesInBin) {
    const pair = key <= other ? `${key}|${other}` : `${other}|${key}`;
    if (!ALLOWED_MIXED_FAMILY_PAIRS.has(pair)) return false;
  }
  return true;
}

export interface AutoPackOptions {
  drawings: Drawing[];
  cells: SectionCell[];
  existingBoxes: Box[];
  rules: PackingRule[];
  mergeLeftovers?: boolean; // default true
  repackAll?: boolean;      // default false
  productMaster?: ProductMasterEntry[];
  limits?: PackingLimits;
  profileCatalog?: ProfileSpec[];
}

export interface DrawingPackSummary {
  drawing: Drawing;
  rule?: PackingRule;
  family: string;
  totalLights: number;
  sectionsPerLight: number;
  totalPieces: number;
  boxesCount: number;
  fullBoxesCount: number;
  leftoverPieces: number;
  boxDimsSummary: string;
  warning?: string;
}

export interface AutoPackVerification {
  passed: boolean;
  errors: string[];
  totalPackedPieces: number;
  totalDeclaredPieces: number;
  totalBoxesCreated: number;
}

export interface AutoPackResult {
  boxesToCreate: Box[];
  keptBoxes: Box[];
  removedBoxIds: string[];
  reportLines: string[];
  warnings: Array<{ drawingNo: string; family: string; message: string }>;
  summaries: DrawingPackSummary[];
  verification: AutoPackVerification;
}

/** Extract driver count N per light from driver spec */
export function getDriversPerLight(drawing: Drawing): number {
  const spec = (drawing.driverSpec || '').trim();
  if (!spec) return 0;

  // If explicitly N/A
  if (/^N\s*\/\s*A$/i.test(spec) || /[:]\s*N\s*\/\s*A\b/i.test(spec)) {
    return 0;
  }

  // Match e.g. "DALI (2x LL50SE)", "DALI (2*LC 75W)", "(1x ...)"
  const match = spec.match(/\(?\s*(\d+)\s*[xX*]\s*[A-Za-z0-9_\/ ]+/i);
  if (match && match[1]) {
    const n = parseInt(match[1], 10);
    return isNaN(n) ? 0 : n;
  }

  // Match e.g. "1x", "2x" anywhere
  const simpleMatch = spec.match(/\b(\d+)\s*[xX*]\b/);
  if (simpleMatch && simpleMatch[1]) {
    const n = parseInt(simpleMatch[1], 10);
    return isNaN(n) ? 0 : n;
  }

  return 0;
}

/**
 * Extract suspension points per light.
 * Recognized callouts like "3x2mtr SP", "4 x Suspension Points".
 * If unrecognized or absent, returns null (never invent counts).
 */
export function getSuspensionPointsPerLight(
  drawing: Drawing,
): { points: number | null; rawCallout?: string } {
  const callout = (drawing.suspensionCallout || '').trim();
  if (!callout) {
    return { points: null };
  }

  // E.g. "3x2mtr SP", "2x1.5m SP", "4 x 2mtr SP"
  const m1 = callout.match(/\b(\d+)\s*[xX*]\s*(?:\d+(?:\.\d+)?\s*(?:mtr|m|meter)?[.\s]*)?SP\b/i);
  if (m1 && m1[1]) {
    const pts = parseInt(m1[1], 10);
    if (!isNaN(pts) && pts > 0) return { points: pts, rawCallout: callout };
  }

  // E.g. "4 x Suspension Points", "6 X Suspension Points", "13 x Suspension Points"
  const m2 = callout.match(/\b(\d+)\s*[xX*]\s*Suspension\s*Points?\b/i);
  if (m2 && m2[1]) {
    const pts = parseInt(m2[1], 10);
    if (!isNaN(pts) && pts > 0) return { points: pts, rawCallout: callout };
  }

  return { points: null, rawCallout: callout };
}

interface PieceItem {
  drawingId: string;
  drawingNo: string;
  family: string;
  locationId: string;
  lightNo: number; // sequential 1..N
  cellId: string;
  sectionLabel: string;
  lengthMm: number;
  areaTag: string;
}

interface IntermediateBox {
  drawingId?: string;
  drawingNo?: string;
  family: string;
  pieces: PieceItem[];
  isLeftover: boolean;
  rule: PackingRule;
  resolvedCap?: number;
  decidedByText?: string;
  boxType?: 'straight' | 'flat';
  dims?: { l: number; w: number; h: number; unit: string };
  laneDescriptions?: string[];
  laneProfiles?: Array<{ widthMm: number; heightMm: number }>;
  fillPct?: number;
  isMixedDownlight?: boolean;
  geometryPacked?: boolean;
}

/** Pieces per flat box: min of rule cap, profile packing rule and weight. */
function computeFlatCapacity(
  pieces: PieceItem[],
  plans: Map<string, CurvePiecePlan>,
  profile: ReturnType<typeof derivePackProfile>,
  limits: PackingLimits,
  ruleCap: number,
): number {
  const formCap = profile.pcsPerBox ?? Number.POSITIVE_INFINITY;
  const layerCap = Math.max(1, profile.piecesPerLayer * profile.maxLayers);
  const base = Math.max(1, Math.min(ruleCap, formCap, layerCap));

  if (!(limits.maxBoxWeightKg > 0)) return base;

  const samplePlans = [...pieces]
    .sort(
      (a, b) =>
        (plans.get(b.cellId)?.planLengthMm ?? 0) - (plans.get(a.cellId)?.planLengthMm ?? 0),
    )
    .slice(0, Math.max(1, Math.min(base, profile.piecesPerLayer)))
    .map((p) => plans.get(p.cellId))
    .filter(Boolean) as CurvePiecePlan[];
  if (samplePlans.length === 0) return base;

  const sampleDims = computeFlatBoxDims(samplePlans, profile, limits);
  const tare = calculatePackagingWeightKg(
    sampleDims.l,
    sampleDims.w,
    sampleDims.h,
    limits.packagingKgPerM2,
  );

  let maxPieceKg = 0;
  for (const p of pieces) {
    const w = plans.get(p.cellId)?.weightKg ?? 0;
    if (w > maxPieceKg) maxPieceKg = w;
  }
  if (maxPieceKg <= 0) return base;

  const weightCap = Math.max(1, Math.floor((limits.maxBoxWeightKg - tare) / maxPieceKg));
  return Math.max(1, Math.min(base, weightCap));
}

function computePieceWeightWithDriverKg(
  lengthMm: number,
  _drawing: Drawing | undefined,
  masterProd: ProductMasterEntry | null,
): number {
  if (!masterProd) return 0;
  return calculatePieceWeightKg(lengthMm, masterProd);
}

function getBoxLinearLengthCm(
  box: IntermediateBox,
  rule: PackingRule,
): number {
  if (box.dims) return box.dims.l;
  if (rule.fixedBoxSize) return rule.fixedBoxSize.l;
  let longestMm = 0;
  for (const p of box.pieces) {
    if (p.lengthMm > longestMm) longestMm = p.lengthMm;
  }
  return suggestBoxLengthCm(longestMm, 0);
}

/**
 * Evaluate end-to-end short-piece lane packing and length-band grouping against
 * a sequential baseline, adopting it only when it reduces box count or total carton length.
 */
function optimizeStraightLinearBoxes(args: {
  allPieces: PieceItem[];
  baselineBoxes: IntermediateBox[];
  drawing: Drawing;
  straightSectionsCount: number;
  rule: PackingRule;
  masterProd: ProductMasterEntry | null;
  limits: PackingLimits;
  baseRuleCap: number;
  effectivePcsPerBox: number;
  decidedByText: string;
  jointAllowanceByCell: Map<string, number>;
}): IntermediateBox[] {
  const {
    allPieces,
    baselineBoxes,
    drawing,
    straightSectionsCount,
    rule,
    masterProd,
    limits,
    baseRuleCap,
    effectivePcsPerBox,
    decidedByText,
  } = args;

  const isSinglePieceLock =
    straightSectionsCount === 1 &&
    Boolean(rule.singleSectionPcsPerBox && rule.singleSectionPcsPerBox === 1);
  const shortThreshold = limits.shortPieceThresholdMm ?? 1000;
  const lengths = allPieces.map((p) => p.lengthMm);
  const minLen = Math.min(...lengths);
  const maxLen = Math.max(...lengths);

  if (
    rule.fixedBoxSize ||
    isSinglePieceLock ||
    allPieces.length <= 1 ||
    (effectivePcsPerBox <= 1 && maxLen >= shortThreshold) ||
    (allPieces.length <= effectivePcsPerBox && minLen >= shortThreshold) ||
    (maxLen >= shortThreshold && maxLen - minLen < 400)
  ) {
    return baselineBoxes;
  }

  const boxW = rule.boxWidth || limits.boxWidthCm;
  const boxH = rule.boxHeight || limits.boxHeightCm;
  const inLineGap = limits.inLineGapMm ?? 20;
  const laneCap = limits.laneCapacityMm ?? 2600;
  const driversPerPieceKg = 0;

  // Compute safe upper lane count across WxH for the shortest piece band
  const capAtMinLen =
    minLen < maxLen
      ? calculateEffectivePcsPerBox(masterProd, baseRuleCap, minLen, boxW, boxH, limits, {
          boxLCm: suggestBoxLengthCm(minLen, 0),
          driversPerPieceKg,
          packagingKgPerM2: limits.packagingKgPerM2,
        }).effectivePcsPerBox
      : effectivePcsPerBox;
  const channelsK = Math.max(effectivePcsPerBox, capAtMinLen);

  const units = allPieces.map((p) => ({
    pieces: [{ lengthMm: p.lengthMm, pieceItem: p } as LanePiece],
    longestPieceMm: p.lengthMm,
    totalWeightKg: computePieceWeightWithDriverKg(p.lengthMm, drawing, masterProd),
  }));

  const maxTareKg =
    limits.maxBoxWeightKg > 0
      ? calculatePackagingWeightKg(
          Math.min(laneCap, maxLen + 80) / 10 + 10,
          boxW,
          boxH,
          limits.packagingKgPerM2,
        )
      : 0;
  const effectiveLaneLimits: PackingLimits =
    limits.maxBoxWeightKg > 0
      ? { ...limits, maxBoxWeightKg: Math.max(2, limits.maxBoxWeightKg - maxTareKg) }
      : limits;

  const packed = packLinearUnitsIntoBoxes(
    units,
    channelsK,
    masterProd?.widthMm || 50,
    masterProd?.heightMm || 50,
    false,
    effectiveLaneLimits,
    rule.pcsPerBox > 0 ? Math.max(effectivePcsPerBox, rule.pcsPerBox) : null,
  );

  const optimizedBoxes: IntermediateBox[] = [];
  for (const pb of packed) {
    const activeLanes = pb.lanes.filter((l) => l.pieces.length > 0);
    const pbPieces: PieceItem[] = [];
    const laneDescriptions: string[] = [];
    let longestLaneMm = 0;
    let hasInlineStack = false;

    for (let i = 0; i < activeLanes.length; i++) {
      const lane = activeLanes[i]!;
      if (lane.pieces.length > 1) hasInlineStack = true;
      const laneLen = getLaneLength(lane.pieces, inLineGap);
      if (laneLen > longestLaneMm) longestLaneMm = laneLen;
      laneDescriptions.push(
        `Lane ${i + 1}: [${lane.pieces.map((lp) => lp.lengthMm).join(', ')}] = ${laneLen} mm`,
      );
      for (const lp of lane.pieces) {
        pbPieces.push(lp.pieceItem as PieceItem);
      }
    }

    if (pbPieces.length === 0) continue;
    const maxSingleInBox = Math.max(...pbPieces.map((p) => p.lengthMm));
    const lCm = suggestBoxLengthCm(longestLaneMm, 0);
    const tareKg = calculatePackagingWeightKg(lCm, boxW, boxH, limits.packagingKgPerM2);
    const totalPiecesWeightKg = pbPieces.reduce(
      (s, p) => s + computePieceWeightWithDriverKg(p.lengthMm, drawing, masterProd),
      0,
    );

    if (
      limits.maxBoxWeightKg > 0 &&
      pbPieces.length > 1 &&
      totalPiecesWeightKg + tareKg > limits.maxBoxWeightKg + 0.05
    ) {
      return baselineBoxes;
    }

    const boxCapAtMaxLen = calculateEffectivePcsPerBox(
      masterProd,
      baseRuleCap,
      maxSingleInBox,
      boxW,
      boxH,
      limits,
      {
        boxLCm: lCm,
        driversPerPieceKg,
        packagingKgPerM2: limits.packagingKgPerM2,
      },
    ).effectivePcsPerBox;

    if (!hasInlineStack && pbPieces.length > boxCapAtMaxLen) {
      return baselineBoxes;
    }

    const isLeftover = hasInlineStack
      ? activeLanes.length < effectivePcsPerBox
      : pbPieces.length < boxCapAtMaxLen;

    // The carton cross-section follows the real number of lanes in this box,
    // not a fixed 25 x 25. A 9-lane pack needs 31 x 31; a 2-lane pack stays
    // 25 x 25 for long pieces. Sizing it here keeps the packer from leaving a
    // box that is too small for its own contents.
    const laneCount = Math.max(1, activeLanes.length);
    const laneCross = resolveAutoPackStraightCrossSectionCm(
      masterProd?.widthMm || 50,
      masterProd?.heightMm || 50,
      laneCount,
      Math.max(laneCount, pbPieces.length),
      limits,
      effectivePcsPerBox,
      boxW > 0 && boxH > 0 ? { wCm: boxW, hCm: boxH } : null,
    );

    optimizedBoxes.push({
      drawingId: drawing.id,
      drawingNo: drawing.drawingNo,
      family: rule.family,
      pieces: pbPieces,
      isLeftover,
      rule,
      decidedByText: hasInlineStack
        ? `end-to-end lane packing (${activeLanes.length}/${channelsK} lanes)`
        : maxLen - minLen >= 400
          ? `length-grouped packing (${boxCapAtMaxLen} pcs cap)`
          : decidedByText,
      boxType: 'straight',
      dims: hasInlineStack
        ? { l: lCm, w: laneCross.wCm, h: laneCross.hCm, unit: 'cm' }
        : undefined,
      laneDescriptions: hasInlineStack ? laneDescriptions : undefined,
    });
  }

  const baseLenSum = baselineBoxes.reduce(
    (s, b) => s + getBoxLinearLengthCm(b, rule),
    0,
  );
  const optLenSum = optimizedBoxes.reduce(
    (s, b) => s + getBoxLinearLengthCm(b, rule),
    0,
  );

  if (
    optimizedBoxes.length < baselineBoxes.length ||
    (optimizedBoxes.length === baselineBoxes.length && optLenSum < baseLenSum)
  ) {
    return optimizedBoxes;
  }
  return baselineBoxes;
}

/**
 * A straight box may be re-combined by geometry unless its carton is prescribed
 * (fixed size) or a user explicitly edited the rule. pcs/box caps are deliberately
 * NOT a criterion here.
 */
function canGeometryCombineStraightBox(ib: IntermediateBox): boolean {
  return (
    ib.boxType !== 'flat' &&
    !ib.isMixedDownlight &&
    !ib.rule.userEdited &&
    !ib.rule.fixedBoxSize &&
    !/downlight/i.test(ib.decidedByText ?? '')
  );
}

/**
 * Final weight guard: split any box whose fixtures weigh more than the box
 * weight limit. The lane packer already aims at maxBoxWeightKg (30 kg), but
 * some routes (merged leftovers, templates, nested bends) can still end above
 * it. This pass keeps every box inside the 29-31 kg band.
 */
function splitBoxesOverWeight(
  boxes: IntermediateBox[],
  drawingMap: Map<string, Drawing>,
  productMaster: ProductMasterEntry[],
  limits: PackingLimits,
): IntermediateBox[] {
  const maxKg = Number(limits.maxBoxWeightKg);
  if (!(maxKg > 0)) return boxes;

  const weightCache = new Map<string, number>();
  const pieceWeight = (p: PieceItem): number => {
    const cached = weightCache.get(p.cellId);
    if (cached !== undefined) return cached;
    const dwg = drawingMap.get(p.drawingId);
    const prod = findProductInMaster(
      dwg?.productName || dwg?.productCode || p.family,
      productMaster,
    );
    const w = computePieceWeightWithDriverKg(p.lengthMm, dwg, prod);
    weightCache.set(p.cellId, w);
    return w;
  };

  const out: IntermediateBox[] = [];
  for (const box of boxes) {
    if (box.pieces.length <= 1) {
      out.push(box);
      continue;
    }
    const total = box.pieces.reduce((sum, p) => sum + pieceWeight(p), 0);
    if (total <= maxKg + 0.001) {
      out.push(box);
      continue;
    }

    // Fixed cartons (downlights, flat bends) keep their size; straight cartons
    // are resized from their new piece count downstream.
    const keepDims = box.isMixedDownlight || box.boxType === 'flat';
    const groups: PieceItem[][] = [];
    let current: PieceItem[] = [];
    let currentKg = 0;
    for (const p of box.pieces) {
      const w = pieceWeight(p);
      if (current.length > 0 && currentKg + w > maxKg + 0.001) {
        groups.push(current);
        current = [];
        currentKg = 0;
      }
      current.push(p);
      currentKg += w;
    }
    if (current.length > 0) groups.push(current);

    for (const pieces of groups) {
      out.push({
        ...box,
        pieces,
        isLeftover: pieces.length < box.pieces.length,
        decidedByText: box.decidedByText
          ? `${box.decidedByText} · weight split`
          : 'weight split',
        dims: keepDims ? box.dims : undefined,
        laneDescriptions: keepDims ? box.laneDescriptions : undefined,
        laneProfiles: keepDims ? box.laneProfiles : undefined,
        geometryPacked: keepDims ? box.geometryPacked : false,
      });
    }
  }
  return out;
}

/**
 * Last mile: a carton that carries only a small remainder (one or two pieces)
 * is wasteful. Put those pieces into an existing straight carton whenever the
 * real profile geometry, the smallest factory carton, the lane length and the
 * 30 kg weight limit allow it. The family pair list is not a gate here: a
 * remainder always rides with a carton that physically holds it.
 */
function absorbSmallStraightBoxes(args: {
  boxes: IntermediateBox[];
  drawingMap: Map<string, Drawing>;
  productMaster: ProductMasterEntry[];
  limits: PackingLimits;
}): IntermediateBox[] {
  const { drawingMap, productMaster, limits } = args;
  if (args.boxes.length < 2) return args.boxes;

  const maxKg = Number(limits.maxBoxWeightKg);
  const grossLimit =
    maxKg > 0 ? maxKg + (limits.weightToleranceKg ?? 0) : Number.POSITIVE_INFINITY;
  const gapMm = limits.inLineGapMm ?? 20;
  const laneCapMm = limits.laneCapacityMm ?? 2600;
  const maxSideCm = 71;

  const productCache = new Map<string, ProductMasterEntry | null>();
  const profileCache = new Map<string, { widthMm: number; heightMm: number } | null>();
  const weightCache = new Map<PieceItem, number>();
  const lightKeyOf = (p: PieceItem): string =>
    `${p.drawingId}:${p.locationId}:${p.lightNo}`;

  const productOf = (drawingId: string): ProductMasterEntry | null => {
    if (productCache.has(drawingId)) return productCache.get(drawingId) ?? null;
    const d = drawingMap.get(drawingId);
    const prod = d ? findProductInMaster(d.productName || d.productCode, productMaster) : null;
    productCache.set(drawingId, prod);
    return prod;
  };
  const profileOf = (p: PieceItem): { widthMm: number; heightMm: number } | null => {
    if (profileCache.has(p.drawingId)) return profileCache.get(p.drawingId) ?? null;
    const d = drawingMap.get(p.drawingId);
    const prod = productOf(p.drawingId);
    if (!d || prod?.customFixedBoxSize) {
      profileCache.set(p.drawingId, null);
      return null;
    }
    const widthMm = prod?.widthMm && prod.widthMm > 0 ? prod.widthMm : 0;
    const heightMm =
      prod?.heightMm && prod.heightMm > 0 ? prod.heightMm : (d.height ?? 0);
    const profile = widthMm > 0 && heightMm > 0 ? { widthMm, heightMm } : null;
    profileCache.set(p.drawingId, profile);
    return profile;
  };
  const weightOf = (p: PieceItem): number => {
    const cached = weightCache.get(p);
    if (cached !== undefined) return cached;
    const kg = computePieceWeightWithDriverKg(
      p.lengthMm,
      drawingMap.get(p.drawingId),
      productOf(p.drawingId),
    );
    weightCache.set(p, kg);
    return kg;
  };

  const lanesFor = (pieces: PieceItem[]) => {
    const lanes: Array<{ pieces: PieceItem[]; lenMm: number; widthMm: number; heightMm: number }> = [];
    for (const p of pieces) {
      const profile = profileOf(p);
      if (!profile) return null;
      const key = lightKeyOf(p);
      let lane = lanes.find(
        (l) =>
          l.pieces.some((q) => lightKeyOf(q) === key) &&
          l.lenMm + gapMm + p.lengthMm <= laneCapMm,
      );
      if (!lane) {
        lane = { pieces: [], lenMm: 0, widthMm: 0, heightMm: 0 };
        lanes.push(lane);
      }
      lane.lenMm =
        lane.pieces.length === 0 ? p.lengthMm : lane.lenMm + gapMm + p.lengthMm;
      lane.pieces.push(p);
      lane.widthMm = Math.max(lane.widthMm, profile.widthMm);
      lane.heightMm = Math.max(lane.heightMm, profile.heightMm);
    }
    return lanes;
  };

  const evaluate = (pieces: PieceItem[]) => {
    const lanes = lanesFor(pieces);
    if (!lanes) return null;
    const reps = lanes.map((l) => ({ widthMm: l.widthMm, heightMm: l.heightMm }));
    const distinct = new Set(reps.map((r) => `${r.widthMm}x${r.heightMm}`));
    let standardPackCap: number | null = null;
    if (distinct.size === 1) {
      const prod = productOf(pieces[0]!.drawingId);
      if (prod?.pcsPerBoxRuleCap && prod.pcsPerBoxRuleCap > 0) {
        standardPackCap = prod.pcsPerBoxRuleCap;
      }
    }
    const carton = suggestPiecesCrossSectionCm(reps, limits, standardPackCap);
    if (!carton || Math.max(carton.wCm, carton.hCm) > maxSideCm) return null;
    const longestLaneMm = Math.max(...lanes.map((l) => l.lenMm));
    const lCm = suggestBoxLengthCm(longestLaneMm, 0);
    const tareKg = calculatePackagingWeightKg(
      lCm,
      carton.wCm,
      carton.hCm,
      limits.packagingKgPerM2,
    );
    const netKg = pieces.reduce((s, p) => s + weightOf(p), 0);
    const grossKg = netKg + tareKg;
    if (Number.isFinite(grossLimit) && grossKg > grossLimit) return null;
    return { lanes, lCm, wCm: carton.wCm, hCm: carton.hCm, grossKg };
  };

  const eligible = (b: IntermediateBox): boolean =>
    b.boxType !== 'flat' &&
    !b.isMixedDownlight &&
    !b.rule.fixedBoxSize &&
    !b.rule.userEdited &&
    b.pieces.length > 0;

  let boxes = args.boxes.slice();
  let mergedAny = true;
  while (mergedAny) {
    mergedAny = false;
    // Smallest remainder first, so a lone piece always finds a home before a
    // two-piece box takes the space.
    const order = boxes
      .map((b, i) => ({ b, i }))
      .filter(({ b }) => eligible(b) && b.pieces.length <= 2)
      .sort((x, y) => x.b.pieces.length - y.b.pieces.length);

    for (const { b: small, i: smallIdx } of order) {
      if (!boxes.includes(small)) continue;
      let best: { idx: number; evaluation: NonNullable<ReturnType<typeof evaluate>> } | null = null;
      for (let j = 0; j < boxes.length; j++) {
        if (j === smallIdx) continue;
        const target = boxes[j]!;
        if (!eligible(target)) continue;
        if ((target.rule.driversInBox !== false) !== (small.rule.driversInBox !== false)) continue;
        const pieces = [...target.pieces, ...small.pieces];
        const evaluation = evaluate(pieces);
        if (!evaluation) continue;
        const volume = evaluation.lCm * evaluation.wCm * evaluation.hCm;
        if (!best || volume < best.evaluation.lCm * best.evaluation.wCm * best.evaluation.hCm) {
          best = { idx: j, evaluation };
        }
      }
      if (!best) continue;
      const target = boxes[best.idx]!;
      const drawingIds = new Set([...target.pieces, ...small.pieces].map((p) => p.drawingId));
      const singleDrwId = drawingIds.size === 1 ? Array.from(drawingIds)[0] : undefined;
      const families = Array.from(new Set([...target.pieces, ...small.pieces].map((p) => p.family)));
      boxes[best.idx] = {
        ...target,
        drawingId: singleDrwId,
        drawingNo: singleDrwId ? drawingMap.get(singleDrwId)?.drawingNo : undefined,
        family: families.join(' + '),
        pieces: [...target.pieces, ...small.pieces],
        isLeftover: false,
        decidedByText: `${target.decidedByText || 'straight carton'} · remainder absorbed`,
        dims: {
          l: best.evaluation.lCm,
          w: best.evaluation.wCm,
          h: best.evaluation.hCm,
          unit: 'cm',
        },
        laneDescriptions: best.evaluation.lanes.map(
          (l, idx) =>
            `Lane ${idx + 1}: [${l.pieces.map((p) => p.lengthMm).join(', ')}] = ${l.lenMm} mm`,
        ),
        laneProfiles: best.evaluation.lanes.map((l) => ({
          widthMm: l.widthMm,
          heightMm: l.heightMm,
        })),
        geometryPacked: true,
      };
      boxes = boxes.filter((b) => b !== small);
      mergedAny = true;
      break;
    }
  }
  return boxes;
}

/**
 * Consolidate same-family and compatible cross-family straight leftovers into standard
 * cross-section cartons while honoring piece weights, tare, and physical lane limits.
 */
function consolidateLeftoverBoxes(args: {
  leftoverBoxes: IntermediateBox[];
  /** Full + leftover straight boxes. When supplied, all of them can be re-combined. */
  allStraightBoxes?: IntermediateBox[];
  drawingMap: Map<string, Drawing>;
  productMaster: ProductMasterEntry[];
  limits: PackingLimits;
}): IntermediateBox[] {
  const {
    leftoverBoxes,
    drawingMap,
    productMaster,
    limits,
  } = args;

  const result: IntermediateBox[] = [];
  const flatBoxes = leftoverBoxes.filter(
    (lb) => lb.boxType === 'flat' || (!lb.boxType && Boolean(lb.dims)),
  );
  const straightBoxes = leftoverBoxes.filter((lb) => !flatBoxes.includes(lb));

  // 1. Flat leftover boxes: keep downlights/fixed sizes separate; consolidate identical small bent or template leftovers
  const flatBuckets = new Map<string, IntermediateBox[]>();
  const templateBuckets = new Map<string, IntermediateBox[]>();
  for (const fb of flatBoxes) {
    if (
      fb.isMixedDownlight ||
      !fb.dims ||
      fb.decidedByText?.includes('downlight') ||
      fb.rule.fixedBoxSize
    ) {
      result.push(fb);
      continue;
    }
    if (fb.decidedByText?.includes('template')) {
      const tplKey = [
        cleanFamilyKey(fb.family),
        fb.rule.driversInBox !== false ? 'd1' : 'd0',
        fb.dims.l,
        fb.dims.w,
      ].join(':');
      const list = templateBuckets.get(tplKey) || [];
      list.push(fb);
      templateBuckets.set(tplKey, list);
      continue;
    }
    const key = [
      cleanFamilyKey(fb.family),
      fb.rule.driversInBox !== false ? 'd1' : 'd0',
      Math.round(fb.dims.l / 2) * 2,
      Math.round(fb.dims.w / 2) * 2,
    ].join(':');
    const list = flatBuckets.get(key) || [];
    list.push(fb);
    flatBuckets.set(key, list);
  }

  for (const group of templateBuckets.values()) {
    if (group.length <= 1) {
      result.push(...group);
      continue;
    }
    const sampleRule = group[0]!.rule;
    const tplCap = Math.max(1, ...group.map((g) => g.resolvedCap ?? sampleRule.pcsPerBox ?? 3));
    const maxL = Math.max(...group.map((g) => g.dims!.l));
    const maxW = Math.max(...group.map((g) => g.dims!.w));
    const maxH = Math.max(...group.map((g) => g.dims!.h));
    const combinedPieces = group.flatMap((g) => g.pieces);
    const tplBins: Array<{ pieces: PieceItem[]; weightKg: number }> = [];

    for (const p of combinedPieces) {
      const drw = drawingMap.get(p.drawingId);
      const prod = findProductInMaster(drw?.productName || drw?.productCode || p.family, productMaster);
      const pw = computePieceWeightWithDriverKg(p.lengthMm, drw, prod);
      let placed = false;
      for (const bin of tplBins) {
        if (bin.pieces.length >= tplCap) continue;
        const tare = calculatePackagingWeightKg(maxL, maxW, maxH, limits.packagingKgPerM2);
        if (limits.maxBoxWeightKg <= 0 || bin.weightKg + pw + tare <= limits.maxBoxWeightKg) {
          bin.pieces.push(p);
          bin.weightKg += pw;
          placed = true;
          break;
        }
      }
      if (!placed) tplBins.push({ pieces: [p], weightKg: pw });
    }

    if (tplBins.length < group.length) {
      for (const bin of tplBins) {
        const drwIds = new Set(bin.pieces.map((p) => p.drawingId));
        const singleDrwId = drwIds.size === 1 ? Array.from(drwIds)[0] : undefined;
        result.push({
          drawingId: singleDrwId,
          drawingNo: singleDrwId ? drawingMap.get(singleDrwId)?.drawingNo : undefined,
          family: sampleRule.family,
          pieces: bin.pieces,
          isLeftover: bin.pieces.length < tplCap,
          rule: sampleRule,
          resolvedCap: tplCap,
          decidedByText: 'actual box template',
          boxType: 'flat',
          dims: { l: maxL, w: maxW, h: maxH, unit: 'cm' },
        });
      }
    } else {
      result.push(...group);
    }
  }

  const flatGapMm = DEFAULT_BENT_SETTINGS.gapBetweenStackedMm;
  const flatTopBottomMm = DEFAULT_BENT_SETTINGS.topBottomFoamMm * 2;
  const maxFlatHeightMm = Math.max(DEFAULT_BENT_SETTINGS.maxFlatBoxHeightMm ?? 250, 300);

  for (const group of flatBuckets.values()) {
    if (group.length <= 1) {
      result.push(...group);
      continue;
    }
    const sampleRule = group[0]!.rule;
    const cap = Math.max(2, sampleRule.pcsPerBox || 3);
    const maxL = Math.max(...group.map((g) => g.dims!.l));
    const maxW = Math.max(...group.map((g) => g.dims!.w));
    const singleProd = (() => {
      const drw = group[0]!.drawingId ? drawingMap.get(group[0]!.drawingId!) : undefined;
      return findProductInMaster(drw?.productName || drw?.productCode || sampleRule.family, productMaster);
    })();
    const profH = singleProd?.heightMm && singleProd.heightMm > 0 ? singleProd.heightMm : 58;
    const maxLayersByHeight = Math.max(
      1,
      Math.floor((maxFlatHeightMm - flatTopBottomMm + flatGapMm) / (profH + flatGapMm)),
    );
    const combinedPieces = group.flatMap((g) => g.pieces);
    const bins: Array<{ pieces: PieceItem[]; weightKg: number }> = [];

    for (const p of combinedPieces) {
      const drw = drawingMap.get(p.drawingId);
      const prod = findProductInMaster(drw?.productName || drw?.productCode || p.family, productMaster);
      const pw = computePieceWeightWithDriverKg(p.lengthMm, drw, prod);
      let placed = false;
      for (const bin of bins) {
        if (bin.pieces.length >= Math.min(cap, maxLayersByHeight)) continue;
        const candCount = bin.pieces.length + 1;
        const candH = Math.ceil((candCount * profH + (candCount - 1) * flatGapMm + flatTopBottomMm) / 10);
        const tare = calculatePackagingWeightKg(maxL, maxW, candH, limits.packagingKgPerM2);
        if (limits.maxBoxWeightKg <= 0 || bin.weightKg + pw + tare <= limits.maxBoxWeightKg) {
          bin.pieces.push(p);
          bin.weightKg += pw;
          placed = true;
          break;
        }
      }
      if (!placed) {
        bins.push({ pieces: [p], weightKg: pw });
      }
    }

    if (bins.length < group.length) {
      for (const bin of bins) {
        const layers = bin.pieces.length;
        const hCm = Math.ceil((layers * profH + (layers - 1) * flatGapMm + flatTopBottomMm) / 10);
        const drwIds = new Set(bin.pieces.map((p) => p.drawingId));
        const singleDrwId = drwIds.size === 1 ? Array.from(drwIds)[0] : undefined;
        result.push({
          drawingId: singleDrwId,
          drawingNo: singleDrwId ? drawingMap.get(singleDrwId)?.drawingNo : undefined,
          family: sampleRule.family,
          pieces: bin.pieces,
          isLeftover: layers < cap,
          rule: sampleRule,
          decidedByText: `consolidated flat bent leftover (${layers} layer${layers > 1 ? 's' : ''})`,
          boxType: 'flat',
          dims: { l: maxL, w: maxW, h: hCm, unit: 'cm' },
        });
      }
    } else {
      result.push(...group);
    }
  }

  // 2. Straight cartons are combined from real profile cross-sections.
  // pcs/box is intentionally NOT a criterion: if the pieces physically fit the
  // cross-section, share lanes within the lane length limit, and stay under the
  // weight limit, they can travel in the same carton.
  const straightPool =
    args.allStraightBoxes && args.allStraightBoxes.length > 0
      ? args.allStraightBoxes
      : straightBoxes;

  const gapMm = limits.inLineGapMm ?? 20;
  const laneCapMm = limits.laneCapacityMm ?? 2600;
  // A combined straight carton may grow when the real stack needs it, but not
  // without bound: beyond this it is more sensible to keep separate cartons.
  const maxCombineSideCm = 71;
  const maxGrossKg =
    limits.maxBoxWeightKg > 0
      ? limits.maxBoxWeightKg + (limits.weightToleranceKg ?? 0)
      : Number.POSITIVE_INFINITY;

  const productCache = new Map<string, ProductMasterEntry | null>();
  const profileCache = new Map<string, { widthMm: number; heightMm: number } | null>();
  const resolveProduct = (drawingId: string): ProductMasterEntry | null => {
    if (productCache.has(drawingId)) return productCache.get(drawingId) ?? null;
    const d = drawingMap.get(drawingId);
    const prod = d
      ? findProductInMaster(d.productName || d.productCode, productMaster)
      : null;
    productCache.set(drawingId, prod);
    return prod;
  };
  const resolvePieceProfile = (
    p: PieceItem,
  ): { widthMm: number; heightMm: number } | null => {
    if (profileCache.has(p.drawingId)) return profileCache.get(p.drawingId) ?? null;
    const d = drawingMap.get(p.drawingId);
    const prod = resolveProduct(p.drawingId);
    if (!d || prod?.customFixedBoxSize) {
      profileCache.set(p.drawingId, null);
      return null;
    }
    const widthMm = prod?.widthMm && prod.widthMm > 0 ? prod.widthMm : 0;
    const heightMm =
      prod?.heightMm && prod.heightMm > 0 ? prod.heightMm : (d.height ?? 0);
    const profile =
      widthMm > 0 && heightMm > 0 ? { widthMm, heightMm } : null;
    profileCache.set(p.drawingId, profile);
    return profile;
  };
  const pieceWeightKg = (p: PieceItem): number =>
    computePieceWeightWithDriverKg(p.lengthMm, drawingMap.get(p.drawingId), resolveProduct(p.drawingId));

  const mergeableStraight: IntermediateBox[] = [];
  const fixedPanelBoxes: IntermediateBox[] = [];
  const untouchedStraight: IntermediateBox[] = [];
  for (const lb of straightPool) {
    if (!canGeometryCombineStraightBox(lb) || lb.pieces.length === 0) {
      const fixed = lb.rule.fixedBoxSize;
      // Large fixed cartons (e.g. LUCERNA 71x71x26 panel cartons) still pool
      // identical pieces into the prescribed carton.
      if (fixed && Math.max(fixed.l, fixed.w) >= 40) {
        fixedPanelBoxes.push(lb);
      } else {
        untouchedStraight.push(lb);
      }
      continue;
    }
    if (lb.pieces.every((p) => resolvePieceProfile(p) !== null)) {
      mergeableStraight.push(lb);
    } else {
      untouchedStraight.push(lb);
    }
  }

  const fixedPanelGroups = new Map<string, IntermediateBox[]>();
  for (const fb of fixedPanelBoxes) {
    const fixed = fb.rule.fixedBoxSize!;
    const key = [
      cleanFamilyKey(fb.family),
      fixed.l,
      fixed.w,
      fixed.h,
      fb.rule.driversInBox !== false ? 'd1' : 'd0',
    ].join(':');
    const list = fixedPanelGroups.get(key) || [];
    list.push(fb);
    fixedPanelGroups.set(key, list);
  }
  for (const group of fixedPanelGroups.values()) {
    if (group.length <= 1) {
      result.push(...group);
      continue;
    }
    const sampleRule = group[0]!.rule;
    const fixed = sampleRule.fixedBoxSize!;
    const cap = Math.max(
      1,
      ...group.map((g) => g.resolvedCap ?? g.rule.pcsPerBox ?? 1),
    );
    const tareKg = calculatePackagingWeightKg(
      fixed.l,
      fixed.w,
      fixed.h,
      limits.packagingKgPerM2,
    );
    const bins: Array<{ pieces: PieceItem[]; weightKg: number }> = [];
    for (const p of group.flatMap((g) => g.pieces)) {
      const pw = pieceWeightKg(p);
      let placed = false;
      for (const bin of bins) {
        if (bin.pieces.length >= cap) continue;
        if (
          Number.isFinite(maxGrossKg) &&
          bin.weightKg + pw + tareKg > maxGrossKg
        ) {
          continue;
        }
        bin.pieces.push(p);
        bin.weightKg += pw;
        placed = true;
        break;
      }
      if (!placed) bins.push({ pieces: [p], weightKg: pw });
    }
    if (bins.length < group.length) {
      for (const bin of bins) {
        const drawingIds = new Set(bin.pieces.map((p) => p.drawingId));
        const singleDrwId =
          drawingIds.size === 1 ? Array.from(drawingIds)[0] : undefined;
        result.push({
          drawingId: singleDrwId,
          drawingNo: singleDrwId ? drawingMap.get(singleDrwId)?.drawingNo : undefined,
          family: sampleRule.family,
          pieces: bin.pieces,
          isLeftover: false,
          rule: sampleRule,
          resolvedCap: cap,
          decidedByText: 'fixed carton consolidation',
          boxType: 'flat',
          dims: { ...fixed, unit: 'cm' },
          geometryPacked: true,
        });
      }
    } else {
      result.push(...group);
    }
  }

  result.push(...untouchedStraight);

  interface StraightUnit {
    pieces: PieceItem[];
    longestMm: number;
    weightKg: number;
    rule: PackingRule;
  }
  interface StraightLane {
    pieces: PieceItem[];
    lenMm: number;
    widthMm: number;
    heightMm: number;
  }
  interface StraightBin {
    units: StraightUnit[];
    weightKg: number;
    lCm: number;
    wCm: number;
    hCm: number;
  }

  const lightKeyOf = (p: PieceItem): string =>
    `${p.drawingId}:${p.locationId}:${p.lightNo}`;

  /**
   * Place pieces into end-to-end lanes. Sections of one light prefer the same
   * lane; every other piece fills the first lane with length room. Each lane's
   * required cross-section is the max W x H of the pieces it carries.
   */
  const buildLanes = (pieces: PieceItem[]): StraightLane[] | null => {
    const lanes: StraightLane[] = [];
    for (const p of pieces) {
      const profile = resolvePieceProfile(p);
      if (!profile) return null;
      const key = lightKeyOf(p);
      // Sections of one light may travel end-to-end in the same lane. Different
      // lights are packed side by side, never spliced into one long lane: real
      // cartons follow the longest physical section, not the sum of separate
      // fixtures.
      let lane = lanes.find(
        (l) =>
          l.pieces.some((q) => lightKeyOf(q) === key) &&
          l.lenMm + gapMm + p.lengthMm <= laneCapMm,
      );
      if (!lane) {
        lane = { pieces: [], lenMm: 0, widthMm: 0, heightMm: 0 };
        lanes.push(lane);
      }
      lane.lenMm =
        lane.pieces.length === 0 ? p.lengthMm : lane.lenMm + gapMm + p.lengthMm;
      lane.pieces.push(p);
      lane.widthMm = Math.max(lane.widthMm, profile.widthMm);
      lane.heightMm = Math.max(lane.heightMm, profile.heightMm);
    }
    return lanes;
  };

  const cartonForLanes = (
    lanes: StraightLane[],
  ): { wCm: number; hCm: number } | null => {
    const reps = lanes.map((l) => ({ widthMm: l.widthMm, heightMm: l.heightMm }));
    // Smallest real factory carton that holds every lane. The carton follows
    // the piece count, so two lanes may use 16 x 16 and nine lanes grow to
    // 31 x 31. 25 x 25 is used only when the stack needs it.
    const suggested = suggestPiecesCrossSectionCm(reps, limits);
    if (!suggested) return null;
    if (Math.max(suggested.wCm, suggested.hCm) > maxCombineSideCm) return null;
    return { wCm: suggested.wCm, hCm: suggested.hCm };
  };

  const evaluateStraightBin = (bin: StraightBin | null, unit: StraightUnit) => {
    const pieces = bin
      ? [...bin.units.flatMap((u) => u.pieces), ...unit.pieces]
      : unit.pieces;
    const lanes = buildLanes(pieces);
    if (!lanes) return null;
    const carton = cartonForLanes(lanes);
    if (!carton) return null;
    const longestLaneMm = Math.max(...lanes.map((l) => l.lenMm));
    const lCm = suggestBoxLengthCm(longestLaneMm, 0);
    const tareKg = calculatePackagingWeightKg(
      lCm,
      carton.wCm,
      carton.hCm,
      limits.packagingKgPerM2,
    );
    const grossKg = (bin?.weightKg ?? 0) + unit.weightKg + tareKg;
    if (Number.isFinite(maxGrossKg) && grossKg > maxGrossKg) return null;
    return {
      lanes,
      lCm,
      wCm: carton.wCm,
      hCm: carton.hCm,
      grossKg,
      volume: lCm * carton.wCm * carton.hCm,
    };
  };

  const packStraightPool = (pool: IntermediateBox[]): IntermediateBox[] => {
    const units: StraightUnit[] = [];
    for (const lb of pool) {
      const keepWhole = Boolean(lb.rule.keepSectionsTogether) && lb.pieces.length > 1;
      const groups: PieceItem[][] = [];
      if (keepWhole) {
        const byLight = new Map<string, PieceItem[]>();
        for (const p of lb.pieces) {
          const k = lightKeyOf(p);
          const g = byLight.get(k) || [];
          g.push(p);
          byLight.set(k, g);
        }
        groups.push(...byLight.values());
      } else {
        for (const p of lb.pieces) groups.push([p]);
      }
      for (const grp of groups) {
        units.push({
          pieces: grp,
          longestMm: Math.max(...grp.map((p) => p.lengthMm)),
          weightKg: grp.reduce((s, p) => s + pieceWeightKg(p), 0),
          rule: lb.rule,
        });
      }
    }
    if (units.length <= 1) return pool;

    units.sort(
      (a, b) =>
        b.longestMm - a.longestMm ||
        b.pieces.length - a.pieces.length ||
        b.weightKg - a.weightKg,
    );

    const bins: StraightBin[] = [];
    for (const unit of units) {
      const soloUnit = evaluateStraightBin(null, unit);
      let best:
        | {
            bin: StraightBin;
            evaluation: NonNullable<ReturnType<typeof evaluateStraightBin>>;
          }
        | null = null;
      for (const bin of bins) {
        // Cheap weight pre-check before any geometry work.
        if (
          Number.isFinite(maxGrossKg) &&
          bin.weightKg + unit.weightKg >= maxGrossKg
        ) {
          continue;
        }
        // Cross-family mixing only when that exact pair appears in the real
        // packing lists. Same-family pieces may always share; cross-family only
        // for observed pairs from the packing-list analysis.
        const familiesInBin = new Set(
          bin.units
            .flatMap((u) => u.pieces.map((p) => cleanFamilyKey(p.family)))
            .filter(Boolean),
        );
        const unitFamilies = new Set(
          unit.pieces.map((p) => cleanFamilyKey(p.family)).filter(Boolean),
        );
        if (
          !Array.from(unitFamilies).every((f) =>
            canAddFamilyToStraightBin(familiesInBin, f),
          )
        ) {
          continue;
        }
        if (Math.max(bin.wCm, bin.hCm) > maxCombineSideCm) continue;
        const evaluation = evaluateStraightBin(bin, unit);
        if (!evaluation) continue;

        // The profile names do not decide anything here: any profiles may share
        // as long as their real W x H x L fit the carton. The only economic
        // guard is board: never grow a carton so much that the merged box uses
        // more cardboard than the two boxes it replaces. Example: two ARCR
        // lights already fit 25 x 25 each, so forcing them into one 41 x 41
        // carton is worse. Two different slim profiles that share a 25 x 25
        // carton are always accepted. Short samples keep the 71 x 51 catch-all.
        const combinedPieces = [
          ...bin.units.flatMap((u) => u.pieces),
          ...unit.pieces,
        ];
        const allShort = combinedPieces.every((p) => p.lengthMm <= 300);
        const separateVolume =
          bin.lCm * bin.wCm * bin.hCm +
          (soloUnit ? soloUnit.volume : Number.POSITIVE_INFINITY);
        if (!allShort && evaluation.volume > separateVolume + 1e-6) continue;
        if (Math.max(evaluation.wCm, evaluation.hCm) > maxCombineSideCm) {
          continue;
        }
        if (!best || evaluation.volume < best.evaluation.volume - 1e-6) {
          best = { bin, evaluation };
        }
      }
      if (best) {
        best.bin.units.push(unit);
        best.bin.weightKg = best.evaluation.grossKg;
        best.bin.lCm = best.evaluation.lCm;
        best.bin.wCm = best.evaluation.wCm;
        best.bin.hCm = best.evaluation.hCm;
        continue;
      }
      if (!soloUnit) return pool;
      bins.push({
        units: [unit],
        weightKg: soloUnit.grossKg,
        lCm: soloUnit.lCm,
        wCm: soloUnit.wCm,
        hCm: soloUnit.hCm,
      });
    }

    // Greedy placement depends on order: a later unit may fit an earlier bin
    // only after another bin was created. Re-check every pair once more so the
    // final result does not depend on which profile happened to be sorted
    // first. Merging still obeys the real cross-section, weight, and board-use
    // rules above.
    const tryMergeBins = (a: StraightBin, b: StraightBin): StraightBin | null => {
      const pieces = [
        ...a.units.flatMap((u) => u.pieces),
        ...b.units.flatMap((u) => u.pieces),
      ];
      const lanes = buildLanes(pieces);
      if (!lanes) return null;
      const carton = cartonForLanes(lanes);
      if (!carton) return null;
      if (Math.max(carton.wCm, carton.hCm) > maxCombineSideCm) return null;
      const longestLaneMm = Math.max(...lanes.map((l) => l.lenMm));
      const lCm = suggestBoxLengthCm(longestLaneMm, 0);
      const netKg = [...a.units, ...b.units].reduce((s, u) => s + u.weightKg, 0);
      const tareKg = calculatePackagingWeightKg(
        lCm,
        carton.wCm,
        carton.hCm,
        limits.packagingKgPerM2,
      );
      const grossKg = netKg + tareKg;
      if (Number.isFinite(maxGrossKg) && grossKg > maxGrossKg) return null;
      const allShort = pieces.every((p) => p.lengthMm <= 300);
      const separateVolume =
        a.lCm * a.wCm * a.hCm + b.lCm * b.wCm * b.hCm;
      if (!allShort && lCm * carton.wCm * carton.hCm > separateVolume + 1e-6) {
        return null;
      }
      return {
        units: [...a.units, ...b.units],
        weightKg: grossKg,
        lCm,
        wCm: carton.wCm,
        hCm: carton.hCm,
      };
    };

    let mergedSomething = true;
    while (mergedSomething) {
      mergedSomething = false;
      for (let i = 0; i < bins.length && !mergedSomething; i++) {
        for (let j = i + 1; j < bins.length && !mergedSomething; j++) {
          const merged = tryMergeBins(bins[i]!, bins[j]!);
          if (!merged) continue;
          bins.splice(j, 1);
          bins[i] = merged;
          mergedSomething = true;
        }
      }
    }

    if (bins.length >= pool.length) return pool;

    const rebuilt: IntermediateBox[] = [];
    for (const bin of bins) {
      const pieces = bin.units.flatMap((u) => u.pieces);
      const lanes = buildLanes(pieces);
      if (!lanes) return pool;
      const longestLaneMm = Math.max(...lanes.map((l) => l.lenMm));
      const carton = cartonForLanes(lanes);
      if (!carton) return pool;
      const drawingIds = new Set(pieces.map((p) => p.drawingId));
      const singleDrwId =
        drawingIds.size === 1 ? Array.from(drawingIds)[0] : undefined;
      const families = Array.from(new Set(pieces.map((p) => p.family)));
      rebuilt.push({
        drawingId: singleDrwId,
        drawingNo: singleDrwId ? drawingMap.get(singleDrwId)?.drawingNo : undefined,
        family: families.join(' + '),
        pieces,
        isLeftover: false,
        rule: bin.units[0]!.rule,
        decidedByText:
          families.length > 1
            ? `geometry combination (${lanes.length} lanes, mixed family)`
            : `geometry combination (${lanes.length} lanes)`,
        boxType: 'straight',
        dims: {
          l: suggestBoxLengthCm(longestLaneMm, 0),
          w: carton.wCm,
          h: carton.hCm,
          unit: 'cm',
        },
        laneDescriptions: lanes.map(
          (l, idx) =>
            `Lane ${idx + 1}: [${l.pieces.map((p) => p.lengthMm).join(', ')}] = ${l.lenMm} mm`,
        ),
        laneProfiles: lanes.map((l) => ({
          widthMm: l.widthMm,
          heightMm: l.heightMm,
        })),
        geometryPacked: true,
      });
    }
    return rebuilt.length > 0 ? rebuilt : pool;
  };

  // Driver handling must stay consistent inside one carton, so combine those
  // pools separately. Everything else is free to mix by real geometry.
  const straightPools = new Map<string, IntermediateBox[]>();
  for (const lb of mergeableStraight) {
    const key = lb.rule.driversInBox !== false ? 'drivers' : 'no-drivers';
    const list = straightPools.get(key) || [];
    list.push(lb);
    straightPools.set(key, list);
  }
  for (const pool of straightPools.values()) {
    if (pool.length >= 2) {
      result.push(...packStraightPool(pool));
    } else {
      result.push(...pool);
    }
  }

  return result;
}

/**
 * Pure deterministic auto-pack computation.
 */

interface FlatBoxPieceMeta {
  plan: CurvePiecePlan;
  drawing: Drawing;
  profile: PackProfile;
  profileWidthMm?: number;
  weightKg: number;
  driverKg: number;
  extraKg: number;
  manualCap?: number;
}

function rebalanceFlatBoxes(args: {
  mixDrawings: boolean;
  resolvedRules: Map<string, PackingRule>;
  boxes: IntermediateBox[];
  drawingMap: Map<string, Drawing>;
  cells: SectionCell[];
  rules: PackingRule[];
  productMaster: ProductMasterEntry[];
  limits: PackingLimits;
}): IntermediateBox[] {
  const { boxes, drawingMap, cells, rules, productMaster, limits } = args;
  const cellMap = new Map(cells.map((c) => [c.id, c]));
  const cellsByDrawing = new Map<string, SectionCell[]>();
  for (const c of cells) {
    const list = cellsByDrawing.get(c.drawingId);
    if (list) list.push(c);
    else cellsByDrawing.set(c.drawingId, [c]);
  }
  const metaCache = new Map<string, FlatBoxPieceMeta | null>();

  const getMeta = (p: PieceItem): FlatBoxPieceMeta | null => {
    if (metaCache.has(p.cellId)) return metaCache.get(p.cellId) ?? null;
    const cell = cellMap.get(p.cellId);
    const drw = cell ? drawingMap.get(cell.drawingId) : undefined;
    if (!cell || !drw) {
      metaCache.set(p.cellId, null);
      return null;
    }
    const prod = findProductInMaster(drw.productName || drw.productCode, productMaster);
    const dwgCells = cellsByDrawing.get(drw.id) ?? [];
    const rule = args.resolvedRules.get(drw.id) ?? findRuleForDrawing(drw, rules);
    const profile = derivePackProfile({ drawing: drw, product: prod, rule, cells: dwgCells });
    const kind = classifyCellPacking(cell, drw, profile);
    if (kind === 'straight' || kind === 'cylinder') {
      metaCache.set(p.cellId, null);
      return null;
    }
    const plan = computeCurvePiecePlan(cell, drw, prod, profile, limits, dwgCells);
    const prodWt = calculatePieceWeightKg(plan.developedMm, prod);
    const meta: FlatBoxPieceMeta = {
      plan,
      drawing: drw,
      profile,
      profileWidthMm: prod?.widthMm ?? undefined,
      weightKg: Math.max(plan.weightKg, prodWt),
      driverKg: 0,
      extraKg: 0,
      // Observed pcs/box values do not cap a geometry-valid flat stack. Only an
      // explicitly user-edited cap stays a hard seal.
      manualCap: rule?.userEdited
        ? (drw.sectionsCount === 1 && rule.singleSectionPcsPerBox) || rule.pcsPerBox
        : undefined,
    };
    metaCache.set(p.cellId, meta);
    return meta;
  };

  const canPackFlat = (ib: IntermediateBox): boolean => {
    if (
      ib.boxType !== 'flat' ||
      ib.isMixedDownlight ||
      (ib.rule.fixedBoxSize && !ib.geometryPacked) ||
      !ib.pieces.length ||
      /template|downlight/i.test(ib.decidedByText ?? '')
    ) {
      return false;
    }
    return ib.pieces.every((p) => getMeta(p) !== null);
  };

  const evaluatePieces = (pieces: PieceItem[]) => {
    if (pieces.length === 0 || (limits.flatMaxPieces && pieces.length > limits.flatMaxPieces)) return null;
    const metas = pieces.map(getMeta);
    if (metas.some((m) => !m)) return null;
    if (metas.some((m) => m?.manualCap && pieces.length > m.manualCap)) return null;

    let netWeightKg = metas.reduce((sum, m) => sum + (m?.weightKg ?? 0), 0);
    netWeightKg += Math.max(...metas.map((m) => m!.extraKg));
    const seenLights = new Set<string>();
    pieces.forEach((p, idx) => {
      const k = JSON.stringify([p.drawingId, p.locationId, p.lightNo]);
      if (!seenLights.has(k)) {
        netWeightKg += metas[idx]!.driverKg;
        seenLights.add(k);
      }
    });

    const dims = computeCombinedFlatBoxDims(
      metas.map((m) => ({ plan: m!.plan, profile: m!.profile, profileWidthMm: m!.profileWidthMm })),
      limits,
    );
    if (dims.l <= 0 || dims.w <= 0 || dims.h <= 0) return null;

    for (const m of metas) {
      const fixed = args.resolvedRules.get(m!.drawing.id)?.fixedBoxSize;
      if (!fixed) continue;
      const maxFixed = Math.max(fixed.l, fixed.w);
      const minFixed = Math.min(fixed.l, fixed.w);
      if (dims.l > maxFixed || dims.w > minFixed || dims.h > fixed.h) return null;
    }

    const maxPlanL = limits.flatMaxPlanSideMm ?? DEFAULT_BENT_SETTINGS.maxPlanLengthMm ?? Number.POSITIVE_INFINITY;
    const maxPlanW = limits.flatMaxPlanSideMm ?? DEFAULT_BENT_SETTINGS.maxPlanWidthMm ?? 1600;
    const maxPlanH = limits.flatMaxHeightMm ?? DEFAULT_BENT_SETTINGS.maxFlatBoxHeightMm ?? 600;
    if (!((dims.l * 10 <= maxPlanL && dims.w * 10 <= maxPlanW) || (dims.l * 10 <= maxPlanW && dims.w * 10 <= maxPlanL))) {
      return null;
    }
    if (dims.h * 10 > maxPlanH) return null;

    const maxGrossKg = limits.maxBoxWeightKg > 0 ? limits.maxBoxWeightKg + (limits.weightToleranceKg ?? 0) : Number.POSITIVE_INFINITY;
    const tareKg = calculatePackagingWeightKg(dims.l, dims.w, dims.h, limits.packagingKgPerM2);
    if (netWeightKg + tareKg > maxGrossKg) return null;

    return {
      l: dims.l,
      w: dims.w,
      h: dims.h,
      unit: 'cm' as const,
      volumeMm3: dims.l * dims.w * dims.h * 1000,
      weightKg: netWeightKg + tareKg,
    };
  };

  const candidates = boxes.filter(canPackFlat);
  if (!candidates.length) return boxes;
  const untouched = boxes.filter((b) => !candidates.includes(b));

  const sortedCandidates = [...candidates].sort((a, b) => {
    const volA = (a.dims?.l ?? 0) * (a.dims?.w ?? 0) * (a.dims?.h ?? 0);
    const volB = (b.dims?.l ?? 0) * (b.dims?.w ?? 0) * (b.dims?.h ?? 0);
    return volB - volA;
  });

  const lightGroups = new Map<string, IntermediateBox>();
  for (const ib of sortedCandidates) {
    for (const p of ib.pieces) {
      const lk = JSON.stringify([p.drawingId, p.locationId, p.lightNo]);
      const grp = lightGroups.get(lk);
      if (grp) grp.pieces.push(p);
      else lightGroups.set(lk, { ...ib, pieces: [p] });
    }
  }

  const bins: Array<{
    boxes: IntermediateBox[];
    pieces: PieceItem[];
    dims: NonNullable<ReturnType<typeof evaluatePieces>>;
    sealed: boolean;
  }> = [];

  const getMinManualCap = (pcs: PieceItem[]) => {
    const caps = pcs.map((p) => getMeta(p)?.manualCap).filter((c): c is number => typeof c === 'number' && c > 0);
    return caps.length ? Math.min(...caps) : Number.POSITIVE_INFINITY;
  };
  const isSealed = (pcs: PieceItem[]) => pcs.length >= getMinManualCap(pcs);

  const units = Array.from(lightGroups.values()).flatMap((ib) =>
    ib.pieces.length === 1 || evaluatePieces(ib.pieces)
      ? [ib]
      : ib.pieces.map((p) => ({ ...ib, pieces: [p] })),
  );

  for (const unit of units) {
    let bestBin: (typeof bins)[number] | null = null;
    let bestEval: ReturnType<typeof evaluatePieces> = null;
    for (const bin of bins) {
      if (bin.sealed || (!args.mixDrawings && unit.pieces[0]!.drawingId !== bin.pieces[0]!.drawingId)) {
        continue;
      }
      const ev = evaluatePieces([...bin.pieces, ...unit.pieces]);
      if (ev && (!bestEval || ev.volumeMm3 < bestEval.volumeMm3 - 1 || (Math.abs(ev.volumeMm3 - bestEval.volumeMm3) <= 1 && ev.h < bestEval.h))) {
        bestBin = bin;
        bestEval = ev;
      }
    }
    if (bestBin && bestEval) {
      bestBin.boxes.push(unit);
      bestBin.pieces.push(...unit.pieces);
      bestBin.dims = bestEval;
      bestBin.sealed = isSealed(bestBin.pieces);
      continue;
    }

    const soloEval = evaluatePieces(unit.pieces);
    if (!soloEval) {
      const soloDims = computeCombinedFlatBoxDims(
        unit.pieces.map((p) => {
          const m = getMeta(p)!;
          return { plan: m.plan, profile: m.profile, profileWidthMm: m.profileWidthMm };
        }),
        limits,
      );
      untouched.push({
        ...unit,
        geometryPacked: true,
        dims: { l: soloDims.l, w: soloDims.w, h: soloDims.h, unit: 'cm' },
      });
      continue;
    }

    bins.push({
      boxes: [unit],
      pieces: [...unit.pieces],
      dims: soloEval,
      sealed: isSealed(unit.pieces),
    });
  }

  // Even distribution: greedy filling can leave one carton nearly full and the
  // last one almost empty (e.g. 3 + 1). Move pieces between bins while the move
  // is physically valid and reduces total carton volume, so evenly sized flat
  // cartons are preferred (2 + 2 instead of 3 + 1).
  if (bins.length > 1) {
    for (let pass = 0; pass < 8; pass++) {
      let moved = false;
      for (let i = 0; i < bins.length && !moved; i++) {
        for (let j = 0; j < bins.length; j++) {
          if (i === j) continue;
          if (bins[i]!.pieces.length - bins[j]!.pieces.length <= 1) continue;
          const piece = bins[i]!.pieces[bins[i]!.pieces.length - 1]!;
          const sourcePieces = bins[i]!.pieces.slice(0, -1);
          const targetPieces = [...bins[j]!.pieces, piece];
          const sourceEval = sourcePieces.length > 0 ? evaluatePieces(sourcePieces) : null;
          const targetEval = evaluatePieces(targetPieces);
          if (!sourceEval || !targetEval) continue;
          const oldVolume = bins[i]!.dims.volumeMm3 + bins[j]!.dims.volumeMm3;
          const newVolume = sourceEval.volumeMm3 + targetEval.volumeMm3;
          // Equal total volume is still a win: even cartons handle better and
          // match factory packing sheets, so only reject actual growth.
          if (newVolume > oldVolume + 1) continue;
          bins[i]!.pieces = sourcePieces;
          bins[i]!.dims = sourceEval;
          bins[j]!.pieces = targetPieces;
          bins[j]!.dims = targetEval;
          moved = true;
          break;
        }
      }
      if (!moved) break;
    }
  }

  const rebuilt: IntermediateBox[] = [];
  for (const bin of bins) {
    const drwIds = new Set(bin.pieces.map((p) => p.drawingId));
    const fams = Array.from(new Set(bin.pieces.map((p) => p.family)));
    const singleDrwId = drwIds.size === 1 ? Array.from(drwIds)[0] : undefined;
    rebuilt.push({
      geometryPacked: true,
      drawingId: singleDrwId,
      drawingNo: singleDrwId ? drawingMap.get(singleDrwId)?.drawingNo : undefined,
      family: fams.join(' + '),
      pieces: bin.pieces,
      isLeftover: false,
      rule: bin.boxes[0]!.rule,
      decidedByText: `flat layout for ${bin.pieces.length} pcs`,
      boxType: 'flat',
      dims: { l: bin.dims.l, w: bin.dims.w, h: bin.dims.h, unit: 'cm' },
    });
  }

  return [...untouched, ...rebuilt];
}

export function computeAutoPack(options: AutoPackOptions): AutoPackResult {
  const {
    drawings,
    cells,
    existingBoxes = [],
    rules,
    mergeLeftovers = true,
    repackAll = false,
    limits = DEFAULT_PACKING_LIMITS,
    productMaster = [],
    profileCatalog,
  } = options;

  const drawingMap = new Map<string, Drawing>(drawings.map((d) => [d.id, d]));
  const cellsByDrawingId = new Map<string, SectionCell[]>();
  for (const c of cells) {
    const list = cellsByDrawingId.get(c.drawingId);
    if (list) list.push(c);
    else cellsByDrawingId.set(c.drawingId, [c]);
  }
  // One product and one pcs/box lookup per drawing instead of per piece.
  const productByDrawing = new Map<string, ProductMasterEntry | null>();
  const packCapByDrawing = new Map<string, number | null>();
  const getDrawingProduct = (d: Drawing): ProductMasterEntry | null => {
    if (!productByDrawing.has(d.id)) {
      productByDrawing.set(
        d.id,
        findProductInMaster(d.productName || d.productCode, productMaster),
      );
    }
    return productByDrawing.get(d.id) ?? null;
  };
  const getDrawingPackCap = (d: Drawing): number | null => {
    if (!packCapByDrawing.has(d.id)) {
      packCapByDrawing.set(
        d.id,
        resolveStraightPackCap(d, getDrawingProduct(d), rules, profileCatalog ?? PROFILE_CATALOG),
      );
    }
    return packCapByDrawing.get(d.id) ?? null;
  };

  // 1. Drop empty untouched placeholder boxes (e.g. default empty Box 1) and handle "Re-pack all"
  const keptBoxes: Box[] = [];
  const removedBoxIds: string[] = [];

  const isUntouchedEmptyBox = (b: Box): boolean =>
    b.lines.length === 0 &&
    !b.isComplete &&
    !(b.note && b.note.trim()) &&
    !(b.accessories && b.accessories.trim());

  for (const b of existingBoxes) {
    if (isUntouchedEmptyBox(b)) {
      removedBoxIds.push(b.id);
      continue;
    }
    if (repackAll) {
      if (b.isComplete) {
        keptBoxes.push(b);
      } else {
        removedBoxIds.push(b.id);
      }
    } else {
      keptBoxes.push(b);
    }
  }

  const warnings: Array<{ drawingNo: string; family: string; message: string }> = [];
  const summaries: DrawingPackSummary[] = [];

  // Group boxes to be created
  const fullBoxes: IntermediateBox[] = [];
  const leftoverBoxes: IntermediateBox[] = [];
  const downlightPool: Array<{
    item: DownlightPackItem;
    piece: PieceItem;
    rule: PackingRule;
  }> = [];

  // Track next Box number
  let nextBoxNum = keptBoxes.length > 0
    ? Math.max(0, ...keptBoxes.map((b) => {
      if (b.origNo !== undefined && b.origNo !== null) return b.origNo;
      const m = (b.name || '').match(/\d+/);
      return m ? parseInt(m[0], 10) : 0;
    })) + 1
    : 1;

  for (const drawing of drawings) {
    const drawingCells = cellsByDrawingId.get(drawing.id) ?? [];
    if (drawingCells.length === 0) continue;

    const family = extractProductFamily(drawing);
    const explicitRule = findRuleForDrawing(drawing, rules);
    let rule = explicitRule;

    const searchTokens = [
      drawing.productName,
      family,
      drawing.productCode,
      drawing.drawingNo,
    ].filter((t): t is string => Boolean(t && t.trim()));

    const parsedCircleDia = extractParsedDiameterMm(drawing, drawingCells[0]);
    const hasCurvedOrBentInDwg = drawingCells.some(
      (c) => c.shape === 'curved' || c.shape === 'ring' || c.shape === 'bent' || (c.radius && c.radius > 0),
    );
    const isTypeMarkedDownlight =
      /^dl\d*$/i.test((drawing.type || '').trim()) &&
      !hasCurvedOrBentInDwg &&
      drawingCells.every((c) => (c.length || 0) <= 350);
    const dlDrawing = isDownlightDrawing(drawing, searchTokens);
    const matchedProfileSpec = findProfileSpec(searchTokens, profileCatalog);
    const masterProdEarly = findProductInMaster(drawing.productName || drawing.productCode, productMaster);
    const downlightDims =
      dlDrawing || (!(parsedCircleDia && parsedCircleDia >= 300) && !drawing.isRing)
        ? getDownlightItemDimsMm(searchTokens)
        : null;

    const isDl =
      dlDrawing ||
      (!(parsedCircleDia && parsedCircleDia >= 300) &&
        !drawing.isRing &&
        (isDownlightProduct(searchTokens) || Boolean(downlightDims) || isTypeMarkedDownlight));
    const profileCap =
      matchedProfileSpec?.pcsPerBox !== undefined && matchedProfileSpec?.pcsPerBox !== null
        ? matchedProfileSpec.pcsPerBox
        : getProfilePcsPerBox(searchTokens, profileCatalog);

    // Bundled seed rules honor updated Profile Specifications / uploaded Excel unless explicitly user-edited,
    // only when the catalog match is at least as specific as the rule family (so "LPL1" never overwrites "LPL1M"),
    // and never let an unedited 1-pc catalog sample downgrade a profile whose master physical cap is >= 2.
    const isSpecAtLeastAsSpecific = Boolean(
      matchedProfileSpec &&
      rule &&
      cleanFamilyKey(matchedProfileSpec.profile).length >= cleanFamilyKey(rule.family).length,
    );
    const allowCatalogCap = Boolean(
      matchedProfileSpec?.userEdited ||
      profileCap === null ||
      profileCap > 1 ||
      !masterProdEarly?.pcsPerBoxRuleCap ||
      masterProdEarly.pcsPerBoxRuleCap <= 1,
    );
    if (
      rule &&
      profileCap !== null &&
      allowCatalogCap &&
      ((matchedProfileSpec?.userEdited && profileCap > 0) ||
        (isSpecAtLeastAsSpecific &&
          rule.id &&
          /^(?:rule|seed)-/i.test(rule.id) &&
          !rule.userEdited &&
          (!isDl || !downlightDims || profileCap > 1))) &&
      (rule.pcsPerBox !== profileCap || (rule.singleSectionPcsPerBox ?? profileCap) !== profileCap)
    ) {
      rule = {
        ...rule,
        pcsPerBox: profileCap,
        singleSectionPcsPerBox: profileCap,
        userEdited: Boolean(rule.userEdited || matchedProfileSpec?.userEdited),
      };
    }

    if (!rule) {
      const hasCurvedOrBent = hasCurvedOrBentInDwg;

      if (profileCap !== null && allowCatalogCap && (!isDl || !downlightDims || profileCap > 1)) {
        const dlBoxSize = downlightDims
          ? suggestCompactBoxDimsForItems([
              {
                drawingId: drawing.id,
                drawingNo: drawing.drawingNo,
                family,
                profileLabel: downlightDims.profile,
                locationId: '',
                lightNo: 1,
                cellId: '',
                sectionLabel: 'S1',
                areaTag: '',
                dimsMm: { l: downlightDims.l, w: downlightDims.w, h: downlightDims.h },
                weightKg: 0,
              },
            ])
          : null;
        rule = {
          family,
          pcsPerBox: profileCap,
          boxWidth: dlBoxSize ? dlBoxSize.w : isDl ? 60 : (limits.boxWidthCm || 25),
          boxHeight: dlBoxSize ? dlBoxSize.h : isDl ? 16 : (limits.boxHeightCm || 25),
          fixedBoxSize: isDl
            ? dlBoxSize
              ? { l: dlBoxSize.l, w: dlBoxSize.w, h: dlBoxSize.h }
              : { l: 60, w: 60, h: 16 }
            : undefined,
          margin: 10,
          keepSectionsTogether: true,
          driversInBox: true,
        };
      } else if (isDl) {
        // Compute max physical pcs that fit inside the fixed downlight carton (60x60x16 cm, or stepped fixed size for >160/600mm items)
        let derivedCap = 16;
        let fixedBoxCm: { l: number; w: number; h: number } = { ...FIXED_DOWNLIGHT_CARTON_CM };
        if (downlightDims) {
          const fixedEnv = getFixedEnvelopeForItemMm(downlightDims);
          const dlMaxEdge = Math.max(downlightDims.l, downlightDims.w, downlightDims.h);
          if (dlMaxEdge > 620) {
            fixedBoxCm = {
              l: Math.round(fixedEnv.l / 10),
              w: FIXED_DOWNLIGHT_CARTON_CM.w,
              h: FIXED_DOWNLIGHT_CARTON_CM.h,
            };
          }
          const itemVol = Math.max(1, downlightDims.l * downlightDims.w * downlightDims.h);
          const envVol = fixedEnv.l * fixedEnv.w * fixedEnv.h;
          const approxMax = Math.max(1, Math.min(36, Math.floor(envVol / itemVol)));
          // Exact 3D verification inside the fixed carton
          derivedCap = 1;
          for (let tryCount = approxMax; tryCount >= 1; tryCount--) {
            const sample = Array.from({ length: tryCount }, (_, i) => ({
              drawingId: drawing.id,
              drawingNo: drawing.drawingNo,
              family,
              profileLabel: downlightDims.profile,
              locationId: '',
              lightNo: i + 1,
              cellId: '',
              sectionLabel: 'S1',
              areaTag: '',
              dimsMm: { l: downlightDims.l, w: downlightDims.w, h: downlightDims.h },
              weightKg: 0,
            }));
            if (canFitItemsInBox3D(sample, fixedBoxCm, 0)) {
              derivedCap = tryCount;
              break;
            }
          }
        }
        rule = {
          family,
          pcsPerBox: derivedCap,
          boxWidth: fixedBoxCm.w,
          boxHeight: fixedBoxCm.h,
          fixedBoxSize: fixedBoxCm,
          margin: 10,
          keepSectionsTogether: true,
          driversInBox: true,
        };
      } else if (hasCurvedOrBent) {
        rule = {
          family,
          pcsPerBox: 4,
          boxWidth: limits.boxWidthCm || 25,
          boxHeight: limits.boxHeightCm || 25,
          margin: 10,
          keepSectionsTogether: true,
          driversInBox: true,
        };
      } else if (masterProdEarly) {
        const capFromMaster =
          masterProdEarly.pcsPerBoxRuleCap && masterProdEarly.pcsPerBoxRuleCap > 0
            ? masterProdEarly.pcsPerBoxRuleCap
            : masterProdEarly.widthMm && masterProdEarly.heightMm
              ? Math.max(
                  1,
                  Math.min(
                    12,
                    calculateStraightStackCapacity(
                      masterProdEarly.widthMm,
                      masterProdEarly.heightMm,
                      limits.boxWidthCm || 25,
                      limits.boxHeightCm || 25,
                      limits,
                    ).capacity || 1,
                  ),
                )
              : 4;
        rule = {
          family: masterProdEarly.name || family,
          pcsPerBox: capFromMaster,
          singleSectionPcsPerBox: capFromMaster,
          boxWidth: limits.boxWidthCm || 25,
          boxHeight: limits.boxHeightCm || 25,
          fixedBoxSize: masterProdEarly.customFixedBoxSize ?? undefined,
          margin: 10,
          keepSectionsTogether: false,
          driversInBox: true,
        };
      } else {
        warnings.push({
          drawingNo: drawing.drawingNo,
          family,
          message: `No packing rule for ${family}`,
        });
        continue;
      }
    }

    const sectionsCount = drawingCells.length;
    // One connector at every joint between sections; in mixed drawings it is
    // carried by the straight section, never by the bend/curve.
    // Connector size is resolved dynamically per profile catalog (e.g. 75mm vs 50mm).
    const profileConnSize = getProfileConnectorSizeMm(
      searchTokens,
      limits.jointConnectorMm,
      profileCatalog,
    );
    const jointAllowanceByCell = computeSectionJointAllowanceMm(
      drawingCells,
      profileConnSize,
    );
    const drawingHasStraight = hasStraightSection(drawingCells);
    const locs: LocationEntry[] = drawing.locations && drawing.locations.length > 0
      ? drawing.locations
      : [
        {
          id: `loc-default-${drawing.id}`,
          type: drawing.type || '-',
          floor: '-',
          zone: '-',
          area: '-',
          qty: drawing.qty || 1,
          status: 'verified',
        },
      ];

    // Determine lights and their pieces
    // Order lights in floor-table order (1..N)
    const lights: Array<{
      lightNo: number;
      locationId: string;
      areaTag: string;
      pieces: PieceItem[];
    }> = [];

    let currentLightNo = 1;

    for (const loc of locs) {
      const locQty = getLocationQuantity(loc);
      const areaTag = formatLocationTag(loc);

      for (let u = 0; u < locQty; u++) {
        const lightNo = currentLightNo++;

        // Check which sections for this unit (u) are already packed in keptBoxes
        const piecesForThisLight: PieceItem[] = [];

        for (const cell of drawingCells) {
          const alreadyPacked = getPackedQtyForLocationSection(keptBoxes, cell.id, loc.id);
          // Units 0 .. alreadyPacked - 1 are already packed
          if (u >= alreadyPacked) {
            piecesForThisLight.push({
              drawingId: drawing.id,
              drawingNo: drawing.drawingNo,
              family: rule.family,
              locationId: loc.id,
              lightNo,
              cellId: cell.id,
              sectionLabel: cell.label,
              lengthMm: getPieceLengthMm(
                cell,
                drawing,
                jointAllowanceByCell.get(cell.id) ?? 0,
              ),
              areaTag,
            });
          }
        }

        if (piecesForThisLight.length > 0) {
          lights.push({
            lightNo,
            locationId: loc.id,
            areaTag,
            pieces: piecesForThisLight,
          });
        }
      }
    }

    const totalRemainingPieces = lights.reduce((s, l) => s + l.pieces.length, 0);
    if (totalRemainingPieces === 0) {
      summaries.push({
        drawing,
        rule,
        family: rule.family,
        totalLights: getDrawingLocationsTotal(drawing),
        sectionsPerLight: sectionsCount,
        totalPieces: 0,
        boxesCount: 0,
        fullBoxesCount: 0,
        leftoverPieces: 0,
        boxDimsSummary: 'Already packed',
      });
      continue;
    }

    const masterProd = findProductInMaster(drawing.productName || drawing.productCode, productMaster);
    // The connector lives on the section that carries the joint. Using the
    // longest *physical* piece avoids overstating a long single-section light
    // just because a shorter section beside it has a connector.
    const longestPieceMm = drawingCells.reduce(
      (m, c) => Math.max(m, getPieceLengthMm(c, drawing, jointAllowanceByCell.get(c.id) ?? 0)),
      0,
    );
    const defaultCap = 4;
    const baseRuleCap =
      resolveStraightPackCap(drawing, masterProd, rules, profileCatalog ?? PROFILE_CATALOG) ??
      (sectionsCount === 1 && rule.singleSectionPcsPerBox && rule.singleSectionPcsPerBox > 0
        ? rule.singleSectionPcsPerBox
        : rule.pcsPerBox || defaultCap);
    const drawingProfile = derivePackProfile({ drawing, product: masterProd, rule, cells: drawingCells });
    const nominalW = rule.boxWidth || limits.boxWidthCm;
    const nominalH = rule.boxHeight || limits.boxHeightCm;
    const estLengthCm = suggestBoxLengthCm(longestPieceMm, 0);
    const driversPerPieceKg = 0;
    const capRes = calculateEffectivePcsPerBox(
      masterProd ? { ...masterProd, pcsPerBoxRuleCap: null } : null,
      baseRuleCap,
      longestPieceMm,
      nominalW,
      nominalH,
      limits,
      {
        boxLCm: estLengthCm,
        driversPerPieceKg,
        packagingKgPerM2: limits.packagingKgPerM2,
        ignoreStackCapacity: true,
      },
    );
    const effectivePcsPerBox =
      rule.userEdited || matchedProfileSpec?.userEdited
        ? Math.max(
            1,
            capRes.weightCapacity < Number.POSITIVE_INFINITY
              ? Math.min(baseRuleCap, Math.max(1, capRes.weightCapacity))
              : baseRuleCap,
          )
        : capRes.effectivePcsPerBox;

    const drawingFullBoxes: IntermediateBox[] = [];
    let drawingLeftoverBox: IntermediateBox | null = null;
    const totalUnpackedPieces = totalRemainingPieces;
    const routeByCell = new Map<string, string>();
    for (const c of drawingCells) routeByCell.set(c.id, classifyCellPacking(c, drawing, drawingProfile));

    const straightLights: typeof lights = [];
    const bentLights: typeof lights = [];
    const nestedLights: typeof lights = [];
    for (const light of lights) {
      const sPieces: PieceItem[] = [];
      const bPieces: PieceItem[] = [];
      const nPieces: PieceItem[] = [];

      for (const p of light.pieces) {
        const route = routeByCell.get(p.cellId);
        if (route === 'bend') {
          bPieces.push(p);
        } else if (route === 'arc' || route === 'ring' || route === 'circle' || route === 'cylinder') {
          nPieces.push(p);
        } else {
          sPieces.push(p);
        }
      }
      if (sPieces.length > 0) straightLights.push({ ...light, pieces: sPieces });
      if (bPieces.length > 0) bentLights.push({ ...light, pieces: bPieces });
      if (nPieces.length > 0) nestedLights.push({ ...light, pieces: nPieces });
    }

    const straightSectionsCount = drawingCells.filter(
      (c) => (routeByCell.get(c.id) ?? 'straight') === 'straight',
    ).length;

    if (straightLights.length > 0) {
      const allStraightPieces: PieceItem[] = [];
      for (const light of straightLights) {
        allStraightPieces.push(...light.pieces);
      }
      // Keep complete lights together only when they fill a box evenly or fit in 1 box;
      // otherwise pack light-by-light sequentially so odd caps (e.g. 3/box on 2-section lights) don't waste a slot.
      const keepTogether =
        straightSectionsCount > 0 &&
        straightSectionsCount <= effectivePcsPerBox &&
        (effectivePcsPerBox % straightSectionsCount === 0 ||
          allStraightPieces.length <= effectivePcsPerBox);

      const baselineStraightBoxes: IntermediateBox[] = [];

      if (keepTogether) {
        const maxLightsPerBox = Math.max(1, Math.floor(effectivePcsPerBox / straightSectionsCount));
        const targetPcsPerBox = maxLightsPerBox * straightSectionsCount;

        let currentBoxPieces: PieceItem[] = [];
        let currentLightsCount = 0;

        for (const light of straightLights) {
          if (currentLightsCount >= maxLightsPerBox) {
            baselineStraightBoxes.push({
              drawingId: drawing.id,
              drawingNo: drawing.drawingNo,
              family: rule.family,
              pieces: currentBoxPieces,
              isLeftover: false,
              rule,
              decidedByText: capRes.decidedByText,
              boxType: 'straight',
            });
            currentBoxPieces = [];
            currentLightsCount = 0;
          }

          currentBoxPieces.push(...light.pieces);
          currentLightsCount++;
        }

        if (currentBoxPieces.length > 0) {
          baselineStraightBoxes.push({
            drawingId: drawing.id,
            drawingNo: drawing.drawingNo,
            family: rule.family,
            pieces: currentBoxPieces,
            isLeftover: currentBoxPieces.length !== targetPcsPerBox,
            rule,
            decidedByText: capRes.decidedByText,
            boxType: 'straight',
          });
        }
      } else {
        const leftoverPieces: PieceItem[] = [];

        for (const light of straightLights) {
          const lightPieces = [...light.pieces];
          while (lightPieces.length >= effectivePcsPerBox) {
            const chunk = lightPieces.splice(0, effectivePcsPerBox);
            baselineStraightBoxes.push({
              drawingId: drawing.id,
              drawingNo: drawing.drawingNo,
              family: rule.family,
              pieces: chunk,
              isLeftover: false,
              rule,
              decidedByText: capRes.decidedByText,
              boxType: 'straight',
            });
          }
          if (lightPieces.length > 0) {
            leftoverPieces.push(...lightPieces);
          }
        }

        while (leftoverPieces.length >= effectivePcsPerBox) {
          const chunk = leftoverPieces.splice(0, effectivePcsPerBox);
          baselineStraightBoxes.push({
            drawingId: drawing.id,
            drawingNo: drawing.drawingNo,
            family: rule.family,
            pieces: chunk,
            isLeftover: false,
            rule,
            decidedByText: capRes.decidedByText,
            boxType: 'straight',
          });
        }

        if (leftoverPieces.length > 0) {
          baselineStraightBoxes.push({
            drawingId: drawing.id,
            drawingNo: drawing.drawingNo,
            family: rule.family,
            pieces: leftoverPieces,
            isLeftover: true,
            rule,
            decidedByText: capRes.decidedByText,
            boxType: 'straight',
          });
        }
      }

      const finalStraightBoxes = optimizeStraightLinearBoxes({
        allPieces: allStraightPieces,
        baselineBoxes: baselineStraightBoxes,
        drawing,
        straightSectionsCount,
        rule,
        masterProd,
        limits,
        baseRuleCap,
        effectivePcsPerBox,
        decidedByText: capRes.decidedByText,
        jointAllowanceByCell,
      });

      const resolvedBoxes = finalStraightBoxes.map((b) => ({
        ...b,
        resolvedCap: b.resolvedCap ?? effectivePcsPerBox,
      }));
      const straightLeftovers: IntermediateBox[] = [];
      for (const b of resolvedBoxes) {
        if (b.isLeftover) {
          straightLeftovers.push(b);
        } else {
          drawingFullBoxes.push(b);
        }
      }
      if (straightLeftovers.length > 0) {
        drawingLeftoverBox = straightLeftovers.pop()!;
        if (straightLeftovers.length > 0) {
          leftoverBoxes.push(...straightLeftovers);
        }
      }
    }

    // Pack bent pieces in sequence light by light into flat boxes
    if (bentLights.length > 0) {
      const firstBentCell = drawingCells.find((c) => (routeByCell.get(c.id) ?? '') === 'bend') || drawingCells[0];
      const effectiveArms = firstBentCell?.arms && firstBentCell.arms.length >= 2
        ? firstBentCell.arms
        : firstBentCell?.parts && firstBentCell.parts.length >= 2
          ? firstBentCell.parts.map((p) => p.length)
          : firstBentCell?.radius
            ? []
            : [firstBentCell?.length || 500, 500];

      const bentPlan = computeBentBoxDimensions({
        product: drawing.productName || drawing.productCode || 'LPLR1CT',
        arms: effectiveArms,
        segments: firstBentCell?.segments,
        angleDeg: firstBentCell?.angle || 90,
        radiusMm: firstBentCell?.radius,
        arcLengthMm: firstBentCell?.arcLength,
        startConnector: firstBentCell?.startConnector ?? !drawingHasStraight,
        endConnector: firstBentCell?.endConnector ?? !drawingHasStraight,
        profileWidthMm: masterProd?.widthMm ?? undefined,
        profileHeightMm: masterProd?.heightMm ?? undefined,
        kgPerMetre: masterProd?.kgPerNominalMetre ?? undefined,
        packFactor: masterProd?.packFactor,
        packagingKgPerM2: limits.packagingKgPerM2,
      });

      const totalBentPieces = bentLights.reduce((s, l) => s + l.pieces.length, 0);
      const profW = masterProd?.widthMm && masterProd.widthMm > 0 ? masterProd.widthMm : 53;
      const profH = curvedLayerHeightMm(masterProd?.heightMm, drawing.height, firstBentCell?.height);
      const topBottomMm = bentPaddingMm(DEFAULT_BENT_SETTINGS, true);
      const stackGapMm = DEFAULT_BENT_SETTINGS.gapBetweenStackedMm;
      const bisectorStepMm = Math.round((profW + 20) / Math.SQRT2);

      let bentCap = bentPlan.template ? bentPlan.template.piecesPerBox : (profileCap || bentPlan.maxPiecesPerBox);
      let perLayerNest = 1;
      let layersForBent = bentPlan.layers;
      let decidedBentText = bentPlan.template ? 'actual box template' : 'computed bent plan';

      if (!bentPlan.template && totalBentPieces >= 2) {
        const ruleUpperCap = explicitRule
          ? rule.pcsPerBox
          : (profileCap || Number.POSITIVE_INFINITY);
        const maxPerLayerCandidate = Math.min(3, totalBentPieces, ruleUpperCap);

        // Open 2-arm angular bends can nest 2-3 pieces horizontally on 1 layer
        if (effectiveArms.length >= 2 && !firstBentCell?.radius && bentPlan.nestedPlan && maxPerLayerCandidate >= 2) {
          for (let k = maxPerLayerCandidate; k >= 2; k--) {
            const nestLMm = bentPlan.planLengthMm + (k - 1) * bisectorStepMm;
            const nestWMm = bentPlan.planWidthMm + (k - 1) * bisectorStepMm;
            const nestHMm = profH + topBottomMm;
            const lCm = Math.ceil(nestLMm / 10);
            const wCm = Math.ceil(nestWMm / 10);
            const hCm = Math.ceil(nestHMm / 10);
            const tare = calculatePackagingWeightKg(lCm, wCm, hCm, limits.packagingKgPerM2);
            const totalW = k * bentPlan.pieceWeightKg + tare;
            if (
              nestLMm <= 2500 &&
              nestWMm <= 1600 &&
              (limits.maxBoxWeightKg <= 0 || totalW <= limits.maxBoxWeightKg)
            ) {
              perLayerNest = k;
              layersForBent = 1;
              bentCap = k;
              decidedBentText = `nested ${k}/layer bent plan`;
              break;
            }
          }
        }

        if (perLayerNest === 1) {
          const maxFlatH = DEFAULT_BENT_SETTINGS.maxFlatBoxHeightMm ?? 250;
          const heightLayers = Math.max(
            1,
            Math.floor((maxFlatH - topBottomMm + stackGapMm) / (profH + stackGapMm)),
          );
          const lCm = Math.ceil(bentPlan.planLengthMm / 10);
          const wCm = Math.ceil(bentPlan.planWidthMm / 10);
          const singleTare = calculatePackagingWeightKg(
            lCm,
            wCm,
            Math.ceil(bentPlan.boxHeightMm / 10),
            limits.packagingKgPerM2,
          );
          const weightCap =
            bentPlan.pieceWeightKg > 0 && limits.maxBoxWeightKg > 0
              ? Math.max(1, Math.floor((limits.maxBoxWeightKg - singleTare) / bentPlan.pieceWeightKg))
              : heightLayers;
          layersForBent = Math.max(
            1,
            Math.min(heightLayers, weightCap, Number.isFinite(ruleUpperCap) ? ruleUpperCap : heightLayers),
          );
          bentCap = layersForBent;
        }
      }

      const bentDimsForCount = (pcsCount: number) => {
        if (bentPlan.template) {
          return {
            l: bentPlan.template.boxDims.l,
            w: bentPlan.template.boxDims.w,
            h: Math.max(bentPlan.template.boxDims.h, Math.ceil((profH + topBottomMm) / 10)),
            unit: 'cm',
          };
        }
        if (totalBentPieces === 1 && pcsCount <= 1) {
          return {
            l: Math.ceil(bentPlan.planLengthMm / 10),
            w: Math.ceil(bentPlan.planWidthMm / 10),
            h: Math.ceil(bentPlan.boxHeightMm / 10),
            unit: 'cm',
          };
        }
        const inLayer = perLayerNest > 1 ? Math.min(perLayerNest, Math.max(1, pcsCount)) : 1;
        const layersUsed = perLayerNest > 1
          ? Math.max(1, Math.ceil(pcsCount / perLayerNest))
          : Math.max(1, Math.min(layersForBent, pcsCount));
        const lMm = bentPlan.planLengthMm + (inLayer - 1) * bisectorStepMm;
        const wMm = bentPlan.planWidthMm + (inLayer - 1) * bisectorStepMm;
        const hMm = layersUsed * profH + (layersUsed - 1) * stackGapMm + topBottomMm;
        return {
          l: Math.ceil(lMm / 10),
          w: Math.ceil(wMm / 10),
          h: Math.ceil(hMm / 10),
          unit: 'cm',
        };
      };

      const bentSectionsPerLight = bentLights[0]?.pieces.length || 1;
      const keepBentTogether =
        bentSectionsPerLight > 0 &&
        bentSectionsPerLight <= bentCap &&
        (bentCap % bentSectionsPerLight === 0 || totalBentPieces <= bentCap);

      if (keepBentTogether) {
        const maxLightsPerBox = Math.max(1, Math.floor(bentCap / bentSectionsPerLight));
        const targetPcsPerBox = maxLightsPerBox * bentSectionsPerLight;

        let currentBoxPieces: PieceItem[] = [];
        let currentLightsCount = 0;

        for (const light of bentLights) {
          if (currentLightsCount >= maxLightsPerBox) {
            drawingFullBoxes.push({
              drawingId: drawing.id,
              drawingNo: drawing.drawingNo,
              family: rule.family,
              pieces: currentBoxPieces,
              isLeftover: false,
              rule,
              resolvedCap: bentCap,
              decidedByText: decidedBentText,
              boxType: 'flat',
              dims: bentDimsForCount(currentBoxPieces.length),
            });
            currentBoxPieces = [];
            currentLightsCount = 0;
          }

          currentBoxPieces.push(...light.pieces);
          currentLightsCount++;
        }

        if (currentBoxPieces.length > 0) {
          if (currentBoxPieces.length === targetPcsPerBox) {
            drawingFullBoxes.push({
              drawingId: drawing.id,
              drawingNo: drawing.drawingNo,
              family: rule.family,
              pieces: currentBoxPieces,
              isLeftover: false,
              rule,
              resolvedCap: bentCap,
              decidedByText: decidedBentText,
              boxType: 'flat',
              dims: bentDimsForCount(currentBoxPieces.length),
            });
          } else {
            leftoverBoxes.push({
              drawingId: drawing.id,
              drawingNo: drawing.drawingNo,
              family: rule.family,
              pieces: currentBoxPieces,
              isLeftover: true,
              rule,
              resolvedCap: bentCap,
              decidedByText: decidedBentText,
              boxType: 'flat',
              dims: bentDimsForCount(currentBoxPieces.length),
            });
          }
        }
      } else {
        const leftoverPieces: PieceItem[] = [];
        for (const light of bentLights) {
          const lightPieces = [...light.pieces];
          while (lightPieces.length >= bentCap) {
            const chunk = lightPieces.splice(0, bentCap);
            drawingFullBoxes.push({
              drawingId: drawing.id,
              drawingNo: drawing.drawingNo,
              family: rule.family,
              pieces: chunk,
              isLeftover: false,
              rule,
              resolvedCap: bentCap,
              decidedByText: decidedBentText,
              boxType: 'flat',
              dims: bentDimsForCount(chunk.length),
            });
          }
          if (lightPieces.length > 0) {
            leftoverPieces.push(...lightPieces);
          }
        }

        while (leftoverPieces.length >= bentCap) {
          const chunk = leftoverPieces.splice(0, bentCap);
          drawingFullBoxes.push({
            drawingId: drawing.id,
            drawingNo: drawing.drawingNo,
            family: rule.family,
            pieces: chunk,
            isLeftover: false,
            rule,
            resolvedCap: bentCap,
            decidedByText: decidedBentText,
            boxType: 'flat',
            dims: bentDimsForCount(chunk.length),
          });
        }

        if (leftoverPieces.length > 0) {
          leftoverBoxes.push({
            drawingId: drawing.id,
            drawingNo: drawing.drawingNo,
            family: rule.family,
            pieces: leftoverPieces,
            isLeftover: true,
            rule,
            resolvedCap: bentCap,
            decidedByText: decidedBentText,
            boxType: 'flat',
            dims: bentDimsForCount(leftoverPieces.length),
          });
        }
      }
    }
    // Pack arcs / rings / circles / cylinders / downlights into flat nested boxes in sequence
    let pooledDownlightLeftovers = 0;
    if (nestedLights.length > 0) {
      const isDownlight =
        dlDrawing ||
        (!(parsedCircleDia && parsedCircleDia >= 300) &&
          !drawing.isRing &&
          (isDownlightProduct(searchTokens) || Boolean(downlightDims) || isTypeMarkedDownlight));

      if (isDownlight) {
        const effectiveDlDims = downlightDims ?? {
          profile: family || rule.family,
          l: Math.min(300, Math.max(80, masterProd?.widthMm || 120)),
          w: Math.min(300, Math.max(80, masterProd?.widthMm || 120)),
          h: Math.min(300, Math.max(80, masterProd?.heightMm || drawing.height || 140)),
        };
        const perPieceWeightKg = masterProd
          ? calculatePieceWeightKg(effectiveDlDims.h || drawing.height || 140, masterProd)
          : 0;
        const dlTareKg = calculatePackagingWeightKg(
          DOWNLIGHT_BOX_DIMS.l,
          DOWNLIGHT_BOX_DIMS.w,
          DOWNLIGHT_BOX_DIMS.h,
          limits.packagingKgPerM2,
        );
        const configuredDlCap = resolvePackCap(
          drawing,
          masterProd,
          rules,
          profileCatalog ?? PROFILE_CATALOG,
          { mode: 'downlight', limits },
        ).cap;
        const physicalStdCap = downlightDims
          ? uniformGridCapacityInBox(downlightDims, FIXED_DOWNLIGHT_CARTON_CM)
          : 0;
        const physicalLayeredCap = downlightDims
          ? uniformGridCapacityInBox(downlightDims, {
              l: FIXED_DOWNLIGHT_CARTON_CM.l,
              w: FIXED_DOWNLIGHT_CARTON_CM.w,
              h: 42,
            })
          : 0;
        const physicalCap = Math.min(
          36,
          Math.max(physicalStdCap > 1 ? physicalStdCap : 0, physicalLayeredCap),
        );
        const rawDownlightCap =
          configuredDlCap ?? (physicalCap > 0 ? physicalCap : 16);
        const downlightCap =
          perPieceWeightKg > 0 && limits.maxBoxWeightKg > 0
            ? Math.max(
                1,
                Math.min(
                  rawDownlightCap,
                  Math.floor(Math.max(0, limits.maxBoxWeightKg - dlTareKg) / perPieceWeightKg),
                ),
              )
            : rawDownlightCap;

        const allNestedPieces: PieceItem[] = [];
        for (const light of nestedLights) {
          allNestedPieces.push(...light.pieces);
        }

        if (downlightDims || (effectiveDlDims.l <= 300 && effectiveDlDims.w <= 300 && effectiveDlDims.h <= 300)) {
          // 3D Downlight & Void-Space Mixing Pipeline
          const makePackItem = (p: PieceItem, idx: number): DownlightPackItem => ({
            id: `${p.drawingId}:${p.cellId}:${p.locationId}:${p.lightNo}:${idx}`,
            drawingId: p.drawingId,
            drawingNo: p.drawingNo,
            family: p.family,
            profileLabel: effectiveDlDims.profile,
            locationId: p.locationId,
            lightNo: p.lightNo,
            cellId: p.cellId,
            sectionLabel: p.sectionLabel,
            areaTag: p.areaTag,
            dimsMm: { l: effectiveDlDims.l, w: effectiveDlDims.w, h: effectiveDlDims.h },
            weightKg: perPieceWeightKg,
            pcsPerBox: downlightCap,
          });

          // Emit dedicated full boxes when pieces meet full-box capacity (and respect weight cap if known)
          const remainingForPool: PieceItem[] = [];
          for (let start = 0; start < allNestedPieces.length; start += downlightCap) {
            const slice = allNestedPieces.slice(start, start + downlightCap);
            if (slice.length === downlightCap) {
              const dlSlice = slice.map((p, i) => makePackItem(p, start + i));
              const isExtendedDl =
                Math.max(effectiveDlDims.l, effectiveDlDims.w, effectiveDlDims.h) > 620;
              const compact = suggestCompactBoxDimsForItems(
                dlSlice,
                isExtendedDl
                  ? { l: Math.max(effectiveDlDims.l, effectiveDlDims.w, effectiveDlDims.h) + 20, w: 600, h: 160 }
                  : { l: 620, w: 620, h: 420 },
              );
              const dims = compact
                ? { l: compact.l, w: compact.w, h: compact.h, unit: 'cm' }
                : { l: DOWNLIGHT_BOX_DIMS.l, w: DOWNLIGHT_BOX_DIMS.w, h: DOWNLIGHT_BOX_DIMS.h, unit: 'cm' };
              drawingFullBoxes.push({
                drawingId: drawing.id,
                drawingNo: drawing.drawingNo,
                family: rule.family,
                pieces: slice,
                isLeftover: false,
                rule,
                decidedByText: compact
                  ? `${compact.layoutSummary} (${dims.l}x${dims.w}x${dims.h} cm)`
                  : 'downlight 3D box',
                boxType: 'flat',
                dims,
                fillPct: compact?.fillPct,
                laneDescriptions: compact
                  ? [`${compact.fillPct}% filled`]
                  : undefined,
              });
            } else {
              remainingForPool.push(...slice);
            }
          }

          if (remainingForPool.length > 0) {
            pooledDownlightLeftovers += remainingForPool.length;
            remainingForPool.forEach((p, idx) => {
              downlightPool.push({
                item: makePackItem(p, idx),
                piece: p,
                rule,
              });
            });
          }
        } else {
          // Generic downlights without known 3D dimensions: approx 60x60x16 cm standard box
          const downlightBoxDims = {
            l: DOWNLIGHT_BOX_DIMS.l,
            w: DOWNLIGHT_BOX_DIMS.w,
            h: DOWNLIGHT_BOX_DIMS.h,
            unit: 'cm',
          };

          let curDownlight: PieceItem[] = [];
          for (const p of allNestedPieces) {
            if (curDownlight.length >= downlightCap) {
              drawingFullBoxes.push({
                drawingId: drawing.id,
                drawingNo: drawing.drawingNo,
                family: rule.family,
                pieces: curDownlight,
                isLeftover: false,
                rule,
                decidedByText: 'downlight standard box 60x60x16 cm',
                boxType: 'flat',
                dims: downlightBoxDims,
              });
              curDownlight = [];
            }
            curDownlight.push(p);
          }

          if (curDownlight.length > 0) {
            if (curDownlight.length >= downlightCap) {
              drawingFullBoxes.push({
                drawingId: drawing.id,
                drawingNo: drawing.drawingNo,
                family: rule.family,
                pieces: curDownlight,
                isLeftover: false,
                rule,
                decidedByText: 'downlight standard box 60x60x16 cm',
                boxType: 'flat',
                dims: downlightBoxDims,
              });
            } else {
              leftoverBoxes.push({
                drawingId: drawing.id,
                drawingNo: drawing.drawingNo,
                family: rule.family,
                pieces: curDownlight,
                isLeftover: true,
                rule,
                decidedByText: 'downlight standard box 60x60x16 cm',
                boxType: 'flat',
                dims: downlightBoxDims,
              });
            }
          }
        }
      } else {
        // Real curved / arc / ring / circle fixtures
        const planByCellId = new Map<string, CurvePiecePlan>();
        for (const cell of drawingCells) {
          const route = routeByCell.get(cell.id);
          if (!route || route === 'straight' || route === 'bend') continue;
          planByCellId.set(
            cell.id,
            computeCurvePiecePlan(cell, drawing, masterProd, drawingProfile, limits, drawingCells),
          );
        }

        const allNestedPieces: PieceItem[] = [];
        for (const light of nestedLights) {
          allNestedPieces.push(...light.pieces);
        }

        const flatCap = computeFlatCapacity(
          allNestedPieces,
          planByCellId,
          drawingProfile,
          limits,
          baseRuleCap,
        );

        const buildFlatBox = (pieces: PieceItem[], isLeftover: boolean): IntermediateBox => {
          const plans = pieces
            .map((p) => planByCellId.get(p.cellId))
            .filter(Boolean) as CurvePiecePlan[];
          const flatDims = computeFlatBoxDims(plans, drawingProfile, limits);
          return {
            drawingId: drawing.id,
            drawingNo: drawing.drawingNo,
            family: rule.family,
            pieces,
            isLeftover,
            rule,
            decidedByText: `${drawingProfile.form} ${drawingProfile.stacking}: ${flatDims.piecesPerLayer}/layer x ${flatDims.layers} layer(s)`,
            boxType: 'flat',
            dims: { l: flatDims.l, w: flatDims.w, h: flatDims.h, unit: 'cm' },
          };
        };

        const nestedSectionsPerLight = nestedLights[0]?.pieces.length || 1;
        const keepNestedTogether = nestedSectionsPerLight > 0 && nestedSectionsPerLight <= flatCap;

        if (keepNestedTogether) {
          const maxLightsPerBox = Math.max(1, Math.floor(flatCap / nestedSectionsPerLight));
          const targetPcsPerBox = maxLightsPerBox * nestedSectionsPerLight;

          let curNested: PieceItem[] = [];
          let curLightsCount = 0;

          for (const light of nestedLights) {
            if (curLightsCount >= maxLightsPerBox) {
              drawingFullBoxes.push(buildFlatBox(curNested, false));
              curNested = [];
              curLightsCount = 0;
            }
            curNested.push(...light.pieces);
            curLightsCount++;
          }

          if (curNested.length > 0) {
            if (curNested.length === targetPcsPerBox) {
              drawingFullBoxes.push(buildFlatBox(curNested, false));
            } else {
              leftoverBoxes.push(buildFlatBox(curNested, true));
            }
          }
        } else {
          const leftoverPieces: PieceItem[] = [];
          for (const light of nestedLights) {
            const lightPieces = [...light.pieces];
            while (lightPieces.length >= flatCap) {
              const chunk = lightPieces.splice(0, flatCap);
              drawingFullBoxes.push(buildFlatBox(chunk, false));
            }
            if (lightPieces.length > 0) {
              leftoverPieces.push(...lightPieces);
            }
          }

          while (leftoverPieces.length >= flatCap) {
            const chunk = leftoverPieces.splice(0, flatCap);
            drawingFullBoxes.push(buildFlatBox(chunk, false));
          }

          if (leftoverPieces.length > 0) {
            leftoverBoxes.push(buildFlatBox(leftoverPieces, true));
          }
        }
      }
    }

    fullBoxes.push(...drawingFullBoxes);
    if (drawingLeftoverBox) {
      leftoverBoxes.push(drawingLeftoverBox);
    }

    const totalCreatedForDrawing = drawingFullBoxes.length + (drawingLeftoverBox ? 1 : 0);
    const leftoverPiecesCount =
      (drawingLeftoverBox ? drawingLeftoverBox.pieces.length : 0) + pooledDownlightLeftovers;
    const firstComputedDims =
      drawingFullBoxes.find((b) => b.dims)?.dims ?? drawingLeftoverBox?.dims;

    summaries.push({
      drawing,
      rule,
      family: rule.family,
      totalLights: getDrawingLocationsTotal(drawing),
      sectionsPerLight: sectionsCount,
      totalPieces: totalUnpackedPieces,
      boxesCount: totalCreatedForDrawing,
      fullBoxesCount: drawingFullBoxes.length,
      leftoverPieces: leftoverPiecesCount,
      boxDimsSummary: firstComputedDims
        ? `${firstComputedDims.l}x${firstComputedDims.w}x${firstComputedDims.h}`
        : rule.fixedBoxSize
          ? `${rule.fixedBoxSize.l}x${rule.fixedBoxSize.w}x${rule.fixedBoxSize.h}`
          : `${rule.boxWidth}x${rule.boxHeight}`,
    });
  }

  // 2. Handle Leftovers Merging across drawings of the SAME family + 3D Mixed Downlight Void-Space Packing
  // Straight boxes are re-combined from real geometry, so full boxes participate
  // too: a pcs/box cap never blocks a physically valid shared carton.
  const isStraightIntermediateBox = (b: IntermediateBox): boolean =>
    b.boxType !== 'flat' && !b.isMixedDownlight;
  const straightForMerge = [...fullBoxes, ...leftoverBoxes].filter(
    isStraightIntermediateBox,
  );
  const fullBoxesForFinal = mergeLeftovers
    ? fullBoxes.filter((b) => !isStraightIntermediateBox(b))
    : fullBoxes;
  const finalIntermediateBoxes: IntermediateBox[] = [...fullBoxesForFinal];

  if (downlightPool.length > 0) {
    const pieceByItemId = new Map<string, { piece: PieceItem; rule: PackingRule }>();
    for (const entry of downlightPool) {
      if (entry.item.id) {
        pieceByItemId.set(entry.item.id, { piece: entry.piece, rule: entry.rule });
      }
    }

    const packedDownlightBoxes = packDownlightPool(
      downlightPool.map((d) => d.item),
      {
        allowMixing: mergeLeftovers,
        maxBoxWeightKg: limits.maxBoxWeightKg,
        packagingKgPerM2: limits.packagingKgPerM2,
      },
    );

    const summaryByDrawingId = new Map<string, DrawingPackSummary>(
      summaries.map((s) => [s.drawing.id, s]),
    );
    const extraBoxesByDrawing = new Map<string, Array<{ dims: string; isMixed: boolean }>>();

    for (const pdb of packedDownlightBoxes) {
      const boxPieces: PieceItem[] = [];
      let primaryRule = downlightPool[0]?.rule || rules[0]!;
      const drawingIdsInBox = new Set<string>();
      const famDisplayByKey = new Map<string, string>();

      for (const placed of pdb.placed) {
        const ref = placed.item.id ? pieceByItemId.get(placed.item.id) : undefined;
        if (ref) {
          boxPieces.push(ref.piece);
          primaryRule = ref.rule;
          drawingIdsInBox.add(ref.piece.drawingId);
          const fk = cleanFamilyKey(ref.piece.family);
          if (fk && !famDisplayByKey.has(fk)) famDisplayByKey.set(fk, ref.piece.family);
        }
      }

      if (boxPieces.length === 0) continue;

      const isSingleDrawing = drawingIdsInBox.size === 1;
      const singleDrwId = isSingleDrawing ? Array.from(drawingIdsInBox)[0] : undefined;
      const isMixed = famDisplayByKey.size > 1 || drawingIdsInBox.size > 1;
      const dimsStr = `${pdb.outerDimsCm.l}x${pdb.outerDimsCm.w}x${pdb.outerDimsCm.h}`;

      const placedLinesSummary = (() => {
        const counts = new Map<string, { label: string; qty: number }>();
        for (const p of pdb.placed) {
          const fk = cleanFamilyKey(p.item.family || p.item.profileLabel);
          const prev = counts.get(fk);
          if (prev) {
            prev.qty += 1;
          } else {
            counts.set(fk, { label: p.item.family, qty: 1 });
          }
        }
        return Array.from(counts.values())
          .map((c) => `${c.label} ×${c.qty}`)
          .join(' + ');
      })();

      finalIntermediateBoxes.push({
        drawingId: singleDrwId,
        drawingNo: singleDrwId ? drawingMap.get(singleDrwId)?.drawingNo : undefined,
        family: isMixed ? Array.from(famDisplayByKey.values()).join(' + ') : primaryRule.family,
        pieces: boxPieces,
        isLeftover: pdb.fillPct < 85,
        rule: primaryRule,
        decidedByText: `${pdb.layoutSummary} (${dimsStr} cm)`,
        boxType: 'flat',
        dims: { l: pdb.outerDimsCm.l, w: pdb.outerDimsCm.w, h: pdb.outerDimsCm.h, unit: 'cm' },
        fillPct: pdb.fillPct,
        isMixedDownlight: isMixed,
        laneDescriptions: [
          `${placedLinesSummary}`,
          `${pdb.fillPct}% filled`,
        ],
      });

      for (const dId of drawingIdsInBox) {
        const list = extraBoxesByDrawing.get(dId) || [];
        list.push({ dims: dimsStr, isMixed });
        extraBoxesByDrawing.set(dId, list);
      }
    }

    for (const [dId, boxInfos] of extraBoxesByDrawing.entries()) {
      const sum = summaryByDrawingId.get(dId);
      if (sum) {
        sum.boxesCount += boxInfos.length;
        if (sum.fullBoxesCount === 0 && boxInfos.length > 0) {
          const first = boxInfos[0]!;
          sum.boxDimsSummary = first.isMixed ? `${first.dims} (mixed)` : first.dims;
        }
      }
    }
  }

  if (mergeLeftovers) {
    finalIntermediateBoxes.push(
      ...consolidateLeftoverBoxes({
        leftoverBoxes,
        allStraightBoxes: straightForMerge,
        drawingMap,
        productMaster,
        limits,
      }),
    );
  } else {
    finalIntermediateBoxes.push(...leftoverBoxes);
  }

  const finalBoxesAfterMixing = rebalanceFlatBoxes({
    mixDrawings: mergeLeftovers,
    resolvedRules: new Map(summaries.flatMap((s) => (s.rule ? [[s.drawing.id, s.rule] as const] : []))),
    boxes: finalIntermediateBoxes,
    drawingMap,
    cells,
    rules,
    productMaster,
    limits,
  });

  // Final weight guarantee, after every merge/consolidation route.
  const weightSafeBoxes = splitBoxesOverWeight(
    finalBoxesAfterMixing,
    drawingMap,
    productMaster,
    limits,
  );

  // A one-piece or two-piece remainder must not ship alone when its pieces fit
  // an existing straight carton. This pass runs after the weight split, because
  // the split itself creates the small remainders (an over-weight carton is cut
  // into groups, and the last group can hold a single piece). It also works when
  // the per-drawing pools, driver split or family pair list kept boxes apart.
  // The pass checks gross weight (30 kg + tolerance), so it never undoes the
  // weight guarantee above.
  const absorbedBoxes = mergeLeftovers
    ? absorbSmallStraightBoxes({
        boxes: weightSafeBoxes,
        drawingMap,
        productMaster,
        limits,
      })
    : weightSafeBoxes;

  // 3. Build concrete Box instances
  const createdBoxes: Box[] = [];
  const reportLines: string[] = [];
  const drawingToLastBox = new Map<string, Box>();

  for (const ib of absorbedBoxes) {
    const boxNum = nextBoxNum++;
    const rule = ib.rule;
    let dims: { l: number; w: number; h: number; unit: string };

    let longestMm = 0;
    for (const p of ib.pieces) {
      if (p.lengthMm > longestMm) longestMm = p.lengthMm;
    }

    if (ib.geometryPacked && ib.dims) {
      // Geometry-combined cartons already carry their exact physical size.
      dims = ib.dims;
    } else if (ib.dims && ib.boxType === 'flat') {
      dims = ib.dims;
    } else if (rule.fixedBoxSize) {
      dims = {
        l: rule.fixedBoxSize.l,
        w: rule.fixedBoxSize.w,
        h: rule.fixedBoxSize.h,
        unit: 'cm',
      };
    } else {
      // L = longest physical piece/lane + 80 mm end foam (40 each end).
      // Piece lengths already carry their section connector once.
      const lengthCm = ib.dims?.l ?? suggestBoxLengthCm(longestMm, 0);

      let maxPW = 0;
      let maxPH = 0;
      let packCap: number | null = null;
      let customFixed: { w: number; h: number } | null = null;
      const seenDrawings = new Set(ib.pieces.map((p) => p.drawingId));

      // One lookup per drawing, not per piece.
      for (const dId of seenDrawings) {
        const d = drawingMap.get(dId);
        if (!d) continue;
        const prod = getDrawingProduct(d);
        if (!packCap) {
          packCap = getDrawingPackCap(d);
        }
        if (prod?.customFixedBoxSize && !customFixed) {
          customFixed = prod.customFixedBoxSize;
        }
        const pw = prod?.customFixedBoxSize?.w
          ? prod.customFixedBoxSize.w * 10
          : (prod?.widthMm ?? 0);
        const ph = prod?.customFixedBoxSize?.h
          ? prod.customFixedBoxSize.h * 10
          : (prod?.heightMm ?? d.height ?? 0);
        if (pw > maxPW) maxPW = pw;
        if (ph > maxPH) maxPH = ph;
      }

      let w: number;
      let h: number;
      if (customFixed) {
        w = customFixed.w;
        h = customFixed.h;
      } else if (seenDrawings.size > 1) {
        const stdW = rule.boxWidth > 0 ? rule.boxWidth : (limits.boxWidthCm || 25);
        const stdH = rule.boxHeight > 0 ? rule.boxHeight : (limits.boxHeightCm || 25);
        const totalBoxPieces = Math.max(1, ib.pieces.length);

        // A merged box holds products with different profiles. Pack the real
        // mixed cross-section: each piece keeps its own W x H, 40 mm foam per
        // side, and a 20-40 mm gap. This finds combinations that a single
        // "widest profile" grid cannot (e.g. a 63 mm and a 25 mm profile side
        // by side in 21 x 16 cm instead of needlessly using 25 x 16 cm).
        const crossPieces = ib.pieces
          .map((p) => {
            const d = drawingMap.get(p.drawingId);
            const prod = d ? getDrawingProduct(d) : null;
            const pw = prod?.widthMm && prod.widthMm > 0 ? prod.widthMm : 0;
            const ph =
              prod?.heightMm && prod.heightMm > 0
                ? prod.heightMm
                : d?.height && d.height > 0
                  ? d.height
                  : 0;
            return { widthMm: pw, heightMm: ph };
          })
          .filter((p) => p.widthMm > 0 && p.heightMm > 0);

        const mixed = suggestPiecesCrossSectionCm(crossPieces, limits);
        if (mixed) {
          w = mixed.wCm;
          h = mixed.hCm;
        } else if (maxPW > 0 && maxPH > 0) {
          const cross = resolveAutoPackStraightCrossSectionCm(
            maxPW,
            maxPH,
            totalBoxPieces,
            totalBoxPieces,
            limits,
            ib.resolvedCap ?? packCap,
            rule.boxWidth > 0 && rule.boxHeight > 0 ? { wCm: stdW, hCm: stdH } : null,
          );
          w = cross.wCm;
          h = cross.hCm;
        } else {
          w = straightOuterCm(stdW, limits);
          h = straightOuterCm(stdH, limits);
        }
      } else if (maxPW > 0 && maxPH > 0) {
        const totalBoxPieces = Math.max(1, ib.pieces.length);
        const effCap = ib.resolvedCap ?? packCap;
        const stdW = rule.boxWidth > 0 ? rule.boxWidth : limits.boxWidthCm;
        const stdH = rule.boxHeight > 0 ? rule.boxHeight : limits.boxHeightCm;
        const cross = resolveAutoPackStraightCrossSectionCm(
          maxPW,
          maxPH,
          ib.laneDescriptions?.length || totalBoxPieces,
          totalBoxPieces,
          limits,
          effCap,
          rule.boxWidth > 0 && rule.boxHeight > 0 ? { wCm: stdW, hCm: stdH } : null,
        );
        w = cross.wCm;
        h = cross.hCm;
      } else {
        // No product profile data (e.g. a manual pack): keep the rule carton.
        w = straightOuterCm(rule.boxWidth || limits.boxWidthCm, limits);
        h = straightOuterCm(rule.boxHeight || limits.boxHeightCm, limits);
      }

      dims = {
        l: lengthCm,
        w,
        h,
        unit: 'cm',
      };
    }

    // Build BoxLines
    // Group pieces by cellId and locationId, keeping area tags
    const lineMap = new Map<string, { cellId: string; locationId: string; qty: number; areas: string[] }>();

    for (const p of ib.pieces) {
      const lineKey = `${p.cellId}:${p.locationId}`;
      const existingLine = lineMap.get(lineKey);
      if (existingLine) {
        existingLine.qty += 1;
        existingLine.areas.push(p.areaTag);
      } else {
        lineMap.set(lineKey, {
          cellId: p.cellId,
          locationId: p.locationId,
          qty: 1,
          areas: [p.areaTag],
        });
      }
    }

    const lines: BoxLine[] = Array.from(lineMap.values()).map((l) => ({
      cellId: l.cellId,
      locationId: l.locationId,
      qty: l.qty,
      areas: l.areas,
    }));

    // Drivers in box note (keep drivers noted with fixture box; never create separate driver boxes):
    // Count distinct lights in this box per drawing
    let boxNote: string | undefined = undefined;
    {
      const drawingLights = new Map<string, Set<number>>();
      for (const p of ib.pieces) {
        const s = drawingLights.get(p.drawingId) || new Set<number>();
        s.add(p.lightNo);
        drawingLights.set(p.drawingId, s);
      }

      let totalDriversInBox = 0;
      for (const [drwId, lightsSet] of drawingLights.entries()) {
        const drw = drawingMap.get(drwId);
        if (drw) {
          const nPerLight = getDriversPerLight(drw);
          totalDriversInBox += lightsSet.size * nPerLight;
        }
      }

      if (totalDriversInBox > 0) {
        boxNote = `WITH DRIVER (${totalDriversInBox} PCS)`;
      }
    }

    const newBox: Box = {
      id: uuid(),
      origNo: boxNum,
      name: `Box ${boxNum}`,
      dims,
      lines,
      weight: undefined, // Leave weight empty (never invent)
      note: boxNote,
      boxType: ib.boxType || 'straight',
      geometryPacked: ib.geometryPacked,
      laneDescriptions: ib.laneDescriptions,
      laneProfiles: ib.laneProfiles,
      fillPct: ib.fillPct,
      isMixedDownlight: ib.isMixedDownlight,
    };

    createdBoxes.push(newBox);

    // Track last box for each drawing
    for (const p of ib.pieces) {
      drawingToLastBox.set(p.drawingId, newBox);
    }

    // Auto-pack report: one line per box with the reason
    const pcsCount = ib.pieces.length;
    const isMergedLeftover = !ib.drawingId;
    const reasonText = ib.decidedByText ? ` (Decided by: ${ib.decidedByText})` : '';
    const desc = ib.isMixedDownlight
      ? `${pcsCount} pcs (mixed downlights: ${ib.family}) -> ${dims.l}x${dims.w}x${dims.h}${reasonText}`
      : isMergedLeftover
        ? `${pcsCount} pcs (merged leftover), ${ib.family || rule.family}, longest ${Math.round(longestMm)} mm -> ${dims.l}x${dims.w}x${dims.h}${reasonText}`
        : rule.fixedBoxSize && !ib.dims
          ? `${pcsCount} pcs, ${rule.family}, fixed size -> ${dims.l}x${dims.w}x${dims.h}${reasonText}`
          : `${pcsCount} pcs, ${rule.family}, longest ${Math.round(longestMm)} mm -> ${dims.l}x${dims.w}x${dims.h}${reasonText}`;

    reportLines.push(desc);
  }

  // 4. Attach Accessories line to the LAST box of each drawing (never raise red-flag warning)
  for (const [drawingId, lastBox] of drawingToLastBox.entries()) {
    const drawing = drawingMap.get(drawingId);
    if (!drawing) continue;

    const { points } = getSuspensionPointsPerLight(drawing);
    const totalLights = drawing.locations && drawing.locations.length > 0
      ? getDrawingLocationsTotal(drawing)
      : (drawing.qty || 1);

    if (points !== null && points > 0) {
      const count = points * totalLights;
      lastBox.accessories = `Suspension wire: ${count}, Stud: ${count}, Gitti screw: ${count}`;
    }
    lastBox.accessoriesWarning = false;
  }

  const resolvedRulesByDrawing = new Map<string, PackingRule>();
  for (const s of summaries) {
    if (s.rule) resolvedRulesByDrawing.set(s.drawing.id, s.rule);
  }

  // 5. Verify result
  const verification = verifyAutoPack(
    drawings,
    cells,
    [...keptBoxes, ...createdBoxes],
    rules,
    resolvedRulesByDrawing,
    profileCatalog,
    limits,
    productMaster,
  );

  return {
    boxesToCreate: createdBoxes,
    keptBoxes,
    removedBoxIds,
    reportLines,
    warnings,
    summaries,
    verification,
  };
}

/**
 * Verify auto-pack guarantees:
 * - Every unit packed exactly once
 * - Per drawing packed = sum of location qty x sections
 * - No box above pcs/box
 * Any mismatch recorded in errors array.
 */
export function verifyAutoPack(
  drawings: Drawing[],
  cells: SectionCell[],
  allBoxes: Box[],
  rules: PackingRule[],
  resolvedRulesByDrawing?: Map<string, PackingRule>,
  profileCatalog: ProfileSpec[] = PROFILE_CATALOG,
  limits: PackingLimits = DEFAULT_PACKING_LIMITS,
  productMaster: ProductMasterEntry[] = [],
): AutoPackVerification {
  const errors: string[] = [];
  const cellMap = new Map<string, SectionCell>(cells.map((c) => [c.id, c]));
  const drawingById = new Map(drawings.map((d) => [d.id, d]));
  const cellsByDrawingId = new Map<string, SectionCell[]>();
  for (const c of cells) {
    const list = cellsByDrawingId.get(c.drawingId);
    if (list) list.push(c);
    else cellsByDrawingId.set(c.drawingId, [c]);
  }
  // Lane descriptions carry the physical (connector-included) piece lengths, so
  // verify them with the same catalog-aware joint map the packer used.
  const jointAllowanceByCell = computeBoxJointAllowanceMap(
    cells,
    drawings,
    limits.jointConnectorMm ?? 60,
    productMaster,
    profileCatalog,
  );

  // One scan of every box line gives the packed count per drawing and per
  // (section, location). The old code rescanned all boxes for each drawing row.
  const packedByDrawingId = new Map<string, number>();
  const packedByCellLocation = new Map<string, number>();
  for (const box of allBoxes) {
    for (const line of box.lines) {
      const c = cellMap.get(line.cellId);
      if (!c) continue;
      packedByDrawingId.set(c.drawingId, (packedByDrawingId.get(c.drawingId) || 0) + line.qty);
      const key = `${line.cellId}:${line.locationId}`;
      packedByCellLocation.set(key, (packedByCellLocation.get(key) || 0) + line.qty);
    }
  }

  let totalPackedPieces = 0;
  let totalDeclaredPieces = 0;

  // 1. Verify per box: no box above pcs/box (and mixed 3D downlight boxes physically satisfy dimensions)
  for (const box of allBoxes) {
    const boxPieces = box.lines.reduce((sum, l) => sum + l.qty, 0);
    // Find drawings in this box and piece count per drawing
    const piecesByDrawingId = new Map<string, number>();
    const dlItemsInBox: DownlightPackItem[] = [];
    for (const line of box.lines) {
      const c = cellMap.get(line.cellId);
      if (!c) continue;
      piecesByDrawingId.set(c.drawingId, (piecesByDrawingId.get(c.drawingId) || 0) + line.qty);
      const d = drawingById.get(c.drawingId);
      if (d) {
        const toks = [d.productName, d.productCode].filter((t): t is string => Boolean(t));
        const dlDims = getDownlightItemDimsMm(toks);
        if (!box.geometryPacked && dlDims && isDownlightDrawing(d, toks)) {
          const prod = findProductInMaster(d.productName || d.productCode, productMaster);
          let dlCap = resolvePackCap(d, prod, rules, profileCatalog, {
            mode: 'downlight',
            limits,
          }).cap;
          if (dlCap === null) {
            const stdCap = uniformGridCapacityInBox(dlDims, FIXED_DOWNLIGHT_CARTON_CM);
            const layeredCap = uniformGridCapacityInBox(dlDims, {
              l: FIXED_DOWNLIGHT_CARTON_CM.l,
              w: FIXED_DOWNLIGHT_CARTON_CM.w,
              h: 42,
            });
            const physicalCap = Math.min(36, Math.max(stdCap > 1 ? stdCap : 0, layeredCap));
            if (physicalCap > 0) dlCap = physicalCap;
          }
          for (let q = 0; q < line.qty; q++) {
            dlItemsInBox.push({
              drawingId: d.id,
              drawingNo: d.drawingNo,
              family: d.productName || d.productCode,
              profileLabel: dlDims.profile,
              locationId: line.locationId || '',
              lightNo: q + 1,
              cellId: c.id,
              sectionLabel: c.label,
              areaTag: '',
              dimsMm: { l: dlDims.l, w: dlDims.w, h: dlDims.h },
              weightKg: 0,
              pcsPerBox: dlCap,
            });
          }
        }
      }
    }

    if (dlItemsInBox.length > 0 && box.dims) {
      const dlCheck = validateDownlightBoxAllocation(dlItemsInBox, box.dims);
      if (!dlCheck.fits) {
        errors.push(
          `Box "${box.name}" (${box.dims.l}x${box.dims.w}x${box.dims.h} cm) cannot physically fit its ${dlItemsInBox.length} downlight pieces.`,
        );
      }
    }

    const verifiedLanes =
      box.laneDescriptions && box.laneDescriptions.length > 0
        ? verifiedLaneLengths(
            box,
            cells,
            drawings,
            limits.inLineGapMm ?? 20,
            jointAllowanceByCell,
          )
        : [];
    const usesValidLaneLayout = verifiedLanes.length > 0;

    for (const [dId, drwPiecesInBox] of piecesByDrawingId.entries()) {
      const drw = drawingById.get(dId);
      if (drw) {
        const rule = resolvedRulesByDrawing?.get(drw.id) ?? findRuleForDrawing(drw, rules);
        if (rule && (!box.geometryPacked || rule.userEdited)) {
          const ruleMax = (drw.sectionsCount === 1 && rule.singleSectionPcsPerBox)
            ? rule.singleSectionPcsPerBox
            : rule.pcsPerBox;
          const drwTokens = [drw.productName, drw.productCode].filter(
            (t): t is string => Boolean(t),
          );
          const drwProd = findProductInMaster(drw.productName || drw.productCode, productMaster);
          const isDlDrawing = isDownlightDrawing(drw, drwTokens);
          let maxAllowed = resolvePackCap(drw, drwProd, rules, profileCatalog, {
            mode: isDlDrawing ? 'downlight' : 'straight',
            limits,
          }).cap;
          if (maxAllowed === null && isDlDrawing) {
            const dims = getDownlightItemDimsMm(drwTokens);
            if (dims) {
              const stdCap = uniformGridCapacityInBox(dims, FIXED_DOWNLIGHT_CARTON_CM);
              const layeredCap = uniformGridCapacityInBox(dims, {
                l: FIXED_DOWNLIGHT_CARTON_CM.l,
                w: FIXED_DOWNLIGHT_CARTON_CM.w,
                h: 42,
              });
              const physicalCap = Math.min(36, Math.max(stdCap > 1 ? stdCap : 0, layeredCap));
              if (physicalCap > 0) maxAllowed = physicalCap;
            }
          }
          if (maxAllowed === null) maxAllowed = ruleMax;
          const countToCompare = usesValidLaneLayout
            ? verifiedLanes.length
            : piecesByDrawingId.size > 1
              ? drwPiecesInBox
              : boxPieces;
          if (!usesValidLaneLayout && countToCompare > maxAllowed) {
            errors.push(
              `Box "${box.name}" contains ${countToCompare} pieces, exceeding rule maximum of ${maxAllowed} for ${rule.family}.`,
            );
          } else if (usesValidLaneLayout && piecesByDrawingId.size === 1 && verifiedLanes.length > maxAllowed) {
            errors.push(
              `Box "${box.name}" uses ${verifiedLanes.length} lanes, exceeding rule maximum of ${maxAllowed} for ${rule.family}.`,
            );
          }
        }
      }
    }
  }

  // 2. Verify per drawing with rule: packed = sum of location qty x sections
  for (const drawing of drawings) {
    const rule = resolvedRulesByDrawing?.get(drawing.id) ?? findRuleForDrawing(drawing, rules);
    if (!rule) continue; // skipped drawings not verified as full

    const drawingCells = cellsByDrawingId.get(drawing.id) ?? [];
    const sectionsCount = drawingCells.length;
    const locsTotal = getDrawingLocationsTotal(drawing);
    const expectedDrawingPieces = locsTotal * sectionsCount;
    totalDeclaredPieces += expectedDrawingPieces;

    const drawingPackedPieces = packedByDrawingId.get(drawing.id) ?? 0;
    totalPackedPieces += drawingPackedPieces;

    if (drawingPackedPieces !== expectedDrawingPieces) {
      errors.push(
        `Drawing ${drawing.drawingNo}: packed pieces (${drawingPackedPieces}) does not match expected (${expectedDrawingPieces} = ${locsTotal} lights x ${sectionsCount} sections).`,
      );
    }

    // Check each location row
    const locs = drawing.locations && drawing.locations.length > 0 ? drawing.locations : [];
    for (const loc of locs) {
      const q = getLocationQuantity(loc);
      for (const cell of drawingCells) {
        const packed = packedByCellLocation.get(`${cell.id}:${loc.id}`) ?? 0;
        if (packed > q) {
          errors.push(
            `Drawing ${drawing.drawingNo}, Location "${formatLocationTag(loc)}", Section ${cell.label}: packed ${packed} exceeds declared ${q}.`,
          );
        }
      }
    }
  }

  return {
    passed: errors.length === 0,
    errors,
    totalPackedPieces,
    totalDeclaredPieces,
    totalBoxesCreated: allBoxes.length,
  };
}
