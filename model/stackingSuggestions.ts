/**
 * Stacking and Fit Suggestions Engine.
 * 
 * Computes how many items/sections can fit in every manner:
 * - Normal orientation (linear lane stacking across × high)
 * - Rotated 90° orientation
 * - Flat nested layers (for curved, arc, and ring fixtures)
 * - Full circle flat stacked (for disc/circle fixtures)
 * - Upright cylinder grid (for downlights and spotlights)
 * - Weight-constrained maximum fit
 * - Factory historical trained standards from real dispatch data
 */

import type { SectionCell, Drawing } from './types';
import type { ProductMasterEntry } from './productMaster';
import { findProductInMaster } from './productMaster';
import type { PackingRule } from './packingRules';
import { findRuleForDrawing, extractProductFamily } from './packingRules';
import type { PackingLimits } from './limits';
import { DEFAULT_PACKING_LIMITS } from './limits';
import { calculatePieceWeightKg, calculatePackagingWeightKg } from './stacking';
import { derivePackProfile } from './packProfile';
import { getPieceLengthMm, suggestBoxLengthCm, suggestStraightCrossSectionCm } from './boxes';
import {
  findProfileSpec,
  getDownlightItemDimsMm,
  type ProfileSpec,
} from '../config/profileCatalog';
import {
  getDistinctOrientations,
  getFixedEnvelopeForItemMm,
  suggestCompactBoxDimsForItems,
} from './downlightPacking';
import trainedKnowledgeJson from '../config/trained-packing-knowledge.json';

export interface StackingManner {
  name: string;
  description: string;
  capacity: number;
  across?: number;
  high?: number;
  layers?: number;
  piecesPerLayer?: number;
  isOptimal: boolean;
  notes?: string;
}

export interface SectionFitSuggestion {
  family: string;
  productName: string;
  sectionLengthMm: number;
  pieceWeightKg: number;
  /** Main metric: maximum physical items that could fit in box */
  maxPhysicalFit: number;
  /** Maximum items before exceeding 25 kg weight limit */
  maxWeightFit: number;
  /** Safe recommended pieces per box */
  recommendedFit: number;
  /** Description of the recommended stacking */
  recommendedManner: string;
  /** Breakdown of every manner items can fit */
  allManners: StackingManner[];
  /** Suggested box dimensions (cm) */
  suggestedBoxDims: {
    l: number;
    w: number;
    h: number;
    unit: string;
    reason: string;
  };
  trainedStats?: {
    commonPcs: number[];
    medianPcs: number;
    maxObservedPcs: number;
    boxWidth: number;
    boxHeight: number;
  };
}

/**
 * Computes stacking capacity and fit suggestions in every manner for a section.
 */
export function computeSectionFitSuggestions(
  cell: SectionCell,
  drawing: Drawing,
  options?: {
    productMaster?: ProductMasterEntry[];
    rules?: PackingRule[];
    limits?: PackingLimits;
    profileCatalog?: ProfileSpec[];
  },
): SectionFitSuggestion {
  const limits = options?.limits ?? DEFAULT_PACKING_LIMITS;
  const master = options?.productMaster ?? [];
  const rules = options?.rules ?? [];

  const family = extractProductFamily(drawing);
  const prod = findProductInMaster(drawing.productName || drawing.productCode || family, master);
  const rule = findRuleForDrawing(drawing, rules);
  const profileSpec = options?.profileCatalog
    ? findProfileSpec(
        [drawing.productName, drawing.productCode, family, prod?.name, prod?.catName].filter(
          (t): t is string => Boolean(t && t.trim()),
        ),
        options.profileCatalog,
      )
    : null;
  const effectiveRule: PackingRule | undefined =
    profileSpec?.pcsPerBox && profileSpec.pcsPerBox > 0 && (profileSpec.userEdited || !rule?.userEdited)
      ? rule
        ? { ...rule, pcsPerBox: profileSpec.pcsPerBox, userEdited: Boolean(profileSpec.userEdited || rule.userEdited) }
        : ({
            id: `spec-${profileSpec.profile}`,
            family: profileSpec.profile,
            pcsPerBox: profileSpec.pcsPerBox,
            boxWidth: 25,
            boxHeight: 25,
            margin: 10,
            keepSectionsTogether: true,
            driversInBox: true,
            userEdited: Boolean(profileSpec.userEdited),
          } as PackingRule)
      : rule;
  const profile = derivePackProfile({ drawing, product: prod, rule: effectiveRule, cells: [cell] });

  const lengthMm = getPieceLengthMm(cell, drawing);
  const pieceWeightKg = Math.round(calculatePieceWeightKg(lengthMm, prod) * 100) / 100;

  // Box dimensions
  const boxWCm = rule?.boxWidth ?? limits.boxWidthCm ?? 25;
  const boxHCm = rule?.boxHeight ?? limits.boxHeightCm ?? 25;
  const boxLCm = suggestBoxLengthCm(lengthMm, false);

  // The configured foam values are the TOTAL outer padding per axis (e.g.
  // 40 mm = 20 mm each side), so they are subtracted once — not twice. The
  // earlier 2* and the 25/30 mm clamps under-counted the usable space and made
  // the size tip suggest a larger carton than the packer actually needs.
  const gap = limits.gapBetweenPiecesMm && limits.gapBetweenPiecesMm > 0 ? limits.gapBetweenPiecesMm : 10;
  const sideFoam = limits.sideFoamMm && limits.sideFoamMm > 0 ? limits.sideFoamMm : 40;
  const topBottomFoam = limits.topBottomFoamMm && limits.topBottomFoamMm > 0 ? limits.topBottomFoamMm : sideFoam;

  const usableWMm = (boxWCm * 10) - sideFoam;
  const usableHMm = (boxHCm * 10) - topBottomFoam;

  const profileW = prod?.widthMm && prod.widthMm > 0 ? prod.widthMm : 40;
  const profileH = prod?.heightMm && prod.heightMm > 0 ? prod.heightMm : 40;

  // Tare weight
  const tareKg = calculatePackagingWeightKg(boxLCm, boxWCm, boxHCm, limits.packagingKgPerM2);
  const maxNetWeightKg = Math.max(1, (limits.maxBoxWeightKg || 25) - tareKg);
  const maxWeightFit = pieceWeightKg > 0
    ? Math.max(1, Math.floor(maxNetWeightKg / pieceWeightKg))
    : 999;

  // Check trained knowledge
  const trainedData = (trainedKnowledgeJson as Record<string, any>)[family.toUpperCase()] ||
    (trainedKnowledgeJson as Record<string, any>)[family.toUpperCase().replace(/[\s\-_]/g, '')];

  const allManners: StackingManner[] = [];

  // Manner 1: Linear Standard (Normal orientation)
  const acrossNormal = Math.max(1, Math.floor((usableWMm + gap) / (profileW + gap)));
  const highNormal = Math.max(1, Math.floor((usableHMm + gap) / (profileH + gap)));
  const normalStackCap = acrossNormal * highNormal;

  allManners.push({
    name: 'Standard Normal (Hang/Stack)',
    description: `${acrossNormal} across × ${highNormal} high`,
    capacity: normalStackCap,
    across: acrossNormal,
    high: highNormal,
    isOptimal: false,
    notes: `Cross-section in ${boxWCm}×${boxHCm} cm box with ${sideFoam}mm foam`,
  });

  // Manner 2: Linear Rotated 90°
  const acrossRotated = Math.max(1, Math.floor((usableWMm + gap) / (profileH + gap)));
  const highRotated = Math.max(1, Math.floor((usableHMm + gap) / (profileW + gap)));
  const rotatedStackCap = acrossRotated * highRotated;

  allManners.push({
    name: 'Turned 90° (Sideways)',
    description: `${acrossRotated} across × ${highRotated} high`,
    capacity: rotatedStackCap,
    across: acrossRotated,
    high: highRotated,
    isOptimal: false,
    notes: `Turned sideways in ${boxWCm}×${boxHCm} cm box`,
  });

  // Manner 3: Flat Nested (if arc or ring or bent)
  if (profile.form === 'arc' || profile.form === 'ring' || cell.shape === 'curved' || cell.shape === 'ring') {
    const nestLayers = profile.maxLayers || 2;
    const nestPerLayer = profile.piecesPerLayer || 5;
    const nestCap = nestLayers * nestPerLayer;
    allManners.push({
      name: 'Flat Nested',
      description: `${nestPerLayer} per layer × ${nestLayers} layer(s)`,
      capacity: nestCap,
      layers: nestLayers,
      piecesPerLayer: nestPerLayer,
      isOptimal: false,
      notes: 'Nested flat in shallow box with foam separation',
    });
  }

  // Manner 4: Circular Flat Stacked
  if (profile.form === 'circle' || drawing.isRing) {
    const circleLayers = profile.maxLayers || 3;
    const circlePerLayer = profile.piecesPerLayer || 1;
    const circleCap = circleLayers * circlePerLayer;
    allManners.push({
      name: 'Circular Stacked Flat',
      description: `${circlePerLayer} per layer × ${circleLayers} layer(s)`,
      capacity: circleCap,
      layers: circleLayers,
      piecesPerLayer: circlePerLayer,
      isOptimal: false,
      notes: 'Flat stacked disc in square box',
    });
  }

  // Manner 5: Upright Cylinder / Downlight 3D Grid
  const dlDims = getDownlightItemDimsMm(
    [drawing.productName, drawing.productCode, drawing.type, family].filter((t): t is string =>
      Boolean(t && t.trim()),
    ),
  );
  let dlSuggestedDims: { l: number; w: number; h: number; reason: string } | null = null;
  let dlOptimalFit: number | null = null;

  if (dlDims) {
    const itemBox = { l: dlDims.l, w: dlDims.w, h: dlDims.h };
    const orientations = getDistinctOrientations(itemBox);
    const fixedEnv = getFixedEnvelopeForItemMm(itemBox);
    const envL = fixedEnv.l;
    const envW = fixedEnv.w;
    const envH = fixedEnv.h;

    let bestMasterCap = 0;
    let bestMasterDesc = '';
    for (const [dx, dy, dz] of orientations) {
      const nx = Math.floor(envL / dx);
      const ny = Math.floor(envW / dy);
      const nz = Math.floor(envH / dz);
      const cap = nx * ny * nz;
      if (cap > bestMasterCap) {
        bestMasterCap = cap;
        bestMasterDesc = `${nx}×${ny}×${nz} (${dx}×${dy}×${dz}mm)`;
      }
    }

    if (bestMasterCap > 0) {
      allManners.push({
        name: 'Fixed Downlight Carton',
        description: `${bestMasterDesc} = ${bestMasterCap} pcs max`,
        capacity: bestMasterCap,
        isOptimal: false,
        notes: `Item size ${dlDims.l}×${dlDims.w}×${dlDims.h} mm in fixed ${Math.round(envL / 10)}×${Math.round(envW / 10)}×${Math.round(envH / 10)} cm box`,
      });
      dlOptimalFit = bestMasterCap;
    }

    const sampleQty = Math.min(Math.max(1, drawing.qty || 1), Math.max(1, bestMasterCap));
    const sampleItems = Array.from({ length: sampleQty }, (_, idx) => ({
      drawingId: drawing.id,
      drawingNo: drawing.drawingNo,
      family,
      profileLabel: dlDims.profile,
      locationId: '',
      lightNo: idx + 1,
      cellId: cell.id,
      sectionLabel: cell.label,
      areaTag: '',
      dimsMm: itemBox,
      weightKg: pieceWeightKg,
    }));
    const compact = suggestCompactBoxDimsForItems(sampleItems, fixedEnv);
    if (compact) {
      dlSuggestedDims = {
        l: compact.l,
        w: compact.w,
        h: compact.h,
        reason: `Fixed carton (${compact.fillPct}% filled for ${sampleQty} pcs)`,
      };
    }
  } else if (profile.form === 'cylinder') {
    const cylCap = (profile.piecesPerLayer || 9) * (profile.maxLayers || 1);
    allManners.push({
      name: 'Upright Grid',
      description: `${Math.round(Math.sqrt(cylCap))} × ${Math.round(Math.sqrt(cylCap))} grid upright`,
      capacity: cylCap,
      isOptimal: false,
      notes: 'Upright arrangement in partitioned box',
    });
  }

  // Manner 6: Weight Constrained Limit
  allManners.push({
    name: 'Weight Limit Bound',
    description: `Max ${maxWeightFit} pcs @ ${limits.maxBoxWeightKg || 25} kg box limit`,
    capacity: maxWeightFit,
    isOptimal: false,
    notes: `Piece weight ${pieceWeightKg} kg + ${tareKg.toFixed(1)} kg box tare`,
  });

  // Manner 7: Factory Historical Trained Standard
  if (trainedData) {
    const trainedCommon = trainedData.common_pcs_per_box?.[0]?.[0] || trainedData.median_pcs || 1;
    allManners.push({
      name: 'Factory Dispatch Standard',
      description: `${trainedCommon} pcs/box (trained on ${trainedData.count} jobs)`,
      capacity: trainedCommon,
      isOptimal: false,
      notes: `Observed range 1 to ${trainedData.max_observed_pcs} pcs per box`,
    });
  } else if (effectiveRule?.pcsPerBox) {
    allManners.push({
      name: 'Factory Rule Cap',
      description: `${effectiveRule.pcsPerBox} pcs/box configured rule`,
      capacity: effectiveRule.pcsPerBox,
      isOptimal: false,
      notes: 'From product family rule configuration',
    });
  }

  // Determine physical maximum fit (largest across physical manners)
  const physicalManners = allManners.filter(
    (m) =>
      m.name.includes('Standard') ||
      m.name.includes('Turned') ||
      m.name.includes('Flat') ||
      m.name.includes('Grid') ||
      m.name.includes('Circular') ||
      m.name.includes('3D Downlight') ||
      m.name.includes('Fixed Downlight'),
  );
  const maxPhysicalFit = Math.max(...physicalManners.map((m) => m.capacity), 1);

  // Determine recommended fit
  // User-edited Pcs/Box takes precedence directly; otherwise balanced min of rule/trained, stack, and weight.
  const isUserEditedCap = Boolean(effectiveRule?.userEdited || profileSpec?.userEdited);
  const explicitCap =
    profileSpec?.userEdited && profileSpec.pcsPerBox && profileSpec.pcsPerBox > 0
      ? profileSpec.pcsPerBox
      : effectiveRule?.pcsPerBox && effectiveRule.pcsPerBox > 0
        ? effectiveRule.pcsPerBox
        : profileSpec?.pcsPerBox && profileSpec.pcsPerBox > 0
          ? profileSpec.pcsPerBox
          : null;

  let recommendedCap = normalStackCap;
  if (isUserEditedCap && explicitCap !== null) {
    recommendedCap = explicitCap;
  } else if (dlOptimalFit !== null && dlOptimalFit > 0) {
    recommendedCap = explicitCap && explicitCap > 1
      ? explicitCap
      : dlOptimalFit;
  } else if (profile.form === 'arc' || profile.form === 'ring') {
    recommendedCap = profile.pcsPerBox || 6;
  } else if (profile.form === 'circle') {
    recommendedCap = profile.pcsPerBox || 2;
  } else if (profile.form === 'cylinder') {
    recommendedCap = profile.pcsPerBox || 9;
  } else if (effectiveRule?.pcsPerBox) {
    recommendedCap = effectiveRule.pcsPerBox;
  } else if (trainedData?.median_pcs && trainedData.median_pcs > 1) {
    recommendedCap = trainedData.median_pcs;
  } else if (trainedData?.common_pcs_per_box?.[0]?.[0] && trainedData.common_pcs_per_box[0][0] > 1) {
    recommendedCap = trainedData.common_pcs_per_box[0][0];
  }

  if (!isUserEditedCap) {
    // Cap by weight
    if (maxWeightFit < recommendedCap) {
      recommendedCap = maxWeightFit;
    }
    // Cap by physical space (for straight profiles that are not discrete downlights)
    if (!dlDims && maxPhysicalFit < recommendedCap && profile.form === 'straight') {
      recommendedCap = maxPhysicalFit;
    }
  }
  if (recommendedCap < 1) recommendedCap = 1;

  // Mark optimal manner
  let chosenManner = allManners[0]!;
  if (dlDims) {
    const dlManner = allManners.find((m) => m.name.includes('3D Downlight'));
    if (dlManner) chosenManner = dlManner;
  } else if (profile.form === 'arc' || profile.form === 'ring') {
    const flatManner = allManners.find((m) => m.name.includes('Flat'));
    if (flatManner) chosenManner = flatManner;
  } else if (profile.form === 'circle') {
    const circManner = allManners.find((m) => m.name.includes('Circular'));
    if (circManner) chosenManner = circManner;
  } else if (profile.form === 'cylinder') {
    const cylManner = allManners.find((m) => m.name.includes('Upright'));
    if (cylManner) chosenManner = cylManner;
  } else if (rotatedStackCap > normalStackCap) {
    const rotManner = allManners.find((m) => m.name.includes('Turned'));
    if (rotManner) chosenManner = rotManner;
  }
  chosenManner.isOptimal = true;

  const trainedStats = trainedData
    ? {
        commonPcs: (trainedData.common_pcs_per_box || []).map((p: any) => p[0]),
        medianPcs: trainedData.median_pcs,
        maxObservedPcs: trainedData.max_observed_pcs,
        boxWidth: trainedData.box_width || boxWCm,
        boxHeight: trainedData.box_height || boxHCm,
      }
    : undefined;

  // The tip must quote the carton the packer will use for this drawing: the
  // smallest factory carton for the pieces in a box, not a fixed 25 x 25.
  const tipPieces = Math.max(
    1,
    Math.min(recommendedCap, Math.max(1, cell.totalQty || 1)),
  );
  const tipCross = suggestStraightCrossSectionCm(
    profileW,
    profileH,
    tipPieces,
    limits,
    effectiveRule?.pcsPerBox ?? null,
    { standardCarton: { wCm: boxWCm, hCm: boxHCm }, totalPieces: tipPieces },
  );

  return {
    family,
    productName: drawing.productName || drawing.productCode || family,
    sectionLengthMm: lengthMm,
    pieceWeightKg,
    maxPhysicalFit,
    maxWeightFit,
    recommendedFit: recommendedCap,
    recommendedManner: dlSuggestedDims
      ? `${recommendedCap} pcs (${chosenManner.description}) -> ${dlSuggestedDims.l}×${dlSuggestedDims.w}×${dlSuggestedDims.h} cm box`
      : `${recommendedCap} pcs (${chosenManner.description}) in ${boxWCm}×${boxHCm} cm box`,
    allManners,
    suggestedBoxDims: dlSuggestedDims
      ? {
          l: dlSuggestedDims.l,
          w: dlSuggestedDims.w,
          h: dlSuggestedDims.h,
          unit: 'cm',
          reason: dlSuggestedDims.reason,
        }
      : {
          l: boxLCm,
          w: tipCross.wCm,
          h: tipCross.hCm,
          unit: 'cm',
          reason: `Length = ${lengthMm} mm piece + ${rule?.margin || 10} cm margin; ${tipCross.wCm} x ${tipCross.hCm} cm carton for ${tipPieces} pcs`,
        },
    trainedStats,
  };
}
