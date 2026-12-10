import type { Box, SectionCell, Drawing } from './types';
import type { PackingLimits } from './limits';
import { getEffectiveLimitsForProduct, DEFAULT_BENT_SETTINGS, getWeightPolicy, curvedLayerHeightMm, bentPaddingMm } from './limits';
import type { ProductMasterEntry } from './productMaster';
import { findProductInMaster } from './productMaster';
import {
  calculateBoxWeight,
  calculateSameProfileStacking,
  canFitInStandardCarton,
  fitsPiecesInCrossSection,
} from './stacking';
import {
  BOX_FOAM_ALLOWANCE_MM,
  computeBoxJointAllowanceMap,
  getPieceLengthMm,
  suggestBoxLengthCm,
  suggestStraightCrossSectionCm,
  estimateStraightLaneCount,
  verifiedLaneLengths,
  addToBoxLine,
  resolvePackCap,
} from './boxes';
import { hasStraightSection } from './cells';
import { computeBentBoxDimensions } from './bentGeometry';
import {
  classifyCellPacking,
  computeCurvePiecePlan,
  computeCombinedFlatBoxDims,
  derivePackProfile,
  type CurvePieceWithProfile,
} from './packProfile';
import {
  isDownlightDrawing,
  getDownlightItemDimsMm,
  PROFILE_CATALOG,
  DOWNLIGHT_BOX_DIMS,
  DOWNLIGHT_TOLERANCE_MIN_CM,
  DOWNLIGHT_TOLERANCE_MAX_CM,
  type ProfileSpec,
} from '../config/profileCatalog';
import {
  validateDownlightBoxAllocation,
  type DownlightPackItem,
} from './downlightPacking';
import { findRuleForDrawing, SEED_PACKING_RULES, type PackingRule } from './packingRules';

interface ResolvedCapInfo {
  cap: number | null;
  userEdited: boolean;
  rule?: PackingRule;
  profileSpec: ProfileSpec | null;
}

function resolveEffectiveCapForDrawing(
  dwg: Drawing | undefined,
  prod: ProductMasterEntry | null,
  rules: PackingRule[],
  profileCatalog: ProfileSpec[],
  preferRuleOrCatalog = false,
): ResolvedCapInfo {
  if (!dwg) return { cap: null, userEdited: false, profileSpec: null };
  const tokens = [dwg.productName, dwg.productCode, prod?.name, prod?.catName, prod?.webName].filter(
    (t): t is string => Boolean(t && t.trim()),
  );
  // Downlights must not inherit stale extrusion caps (e.g. MOONFULL 2/box);
  // the canonical resolver prefers the profile/product carton cap for them.
  const resolved = resolvePackCap(dwg, prod, rules, profileCatalog, {
    mode: isDownlightDrawing(dwg, tokens) ? 'downlight' : 'straight',
    preferRuleOrCatalog,
  });
  return {
    cap: resolved.cap,
    userEdited: resolved.userEdited,
    rule: resolved.rule,
    profileSpec: resolved.profileSpec,
  };
}

export interface BoxValidationResult {
  boxId: string;
  boxName: string;
  boxType: 'straight' | 'curve' | 'flat';
  isValid: boolean;
  errors: string[];
  warnings: string[];
  estimatedWeightKg: number;
  actualWeightKg: number | null;
  longestPieceCm: number;
  stackPlan: string;
  isSmallerThanNeeded?: boolean;
}

/** Validate a box against all limits and rules */
export function validateBox(
  box: Box,
  cells: SectionCell[],
  drawings: Drawing[],
  limits: PackingLimits,
  productMaster: ProductMasterEntry[],
  rules: PackingRule[] = SEED_PACKING_RULES,
  profileCatalog: ProfileSpec[] = PROFILE_CATALOG,
): BoxValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  const cellMap = new Map<string, SectionCell>(cells.map((c) => [c.id, c]));
  const drawingMap = new Map<string, Drawing>(drawings.map((d) => [d.id, d]));

  // Packaging profile for the box (boxes never mix drawings per the drag guard).
  const firstBoxCell = box.lines
    .map((l) => cellMap.get(l.cellId))
    .find((c): c is SectionCell => Boolean(c));
  const firstBoxDrawing = firstBoxCell ? drawingMap.get(firstBoxCell.drawingId) : undefined;
  const firstBoxCells = firstBoxDrawing
    ? cells.filter((c) => c.drawingId === firstBoxDrawing.id)
    : [];
  const boxProfile = derivePackProfile({
    drawing: firstBoxDrawing,
    product: firstBoxDrawing
      ? findProductInMaster(firstBoxDrawing.productName || firstBoxDrawing.productCode, productMaster)
      : null,
    rule: firstBoxDrawing ? findRuleForDrawing(firstBoxDrawing, rules) : undefined,
    cells: firstBoxCells,
  });

  let longestPieceMm = 0;
  let primaryProduct: ProductMasterEntry | null = null;
  let hasMissingProduct = false;
  let hasNoProfile = false;
  let hasNoWeight = false;
  let hasConfirmVariant = false;
  let stackPlan = '';

  const boxL = box.dims?.l || 0;
  const boxW = box.dims?.w || limits.boxWidthCm;
  const boxH = box.dims?.h || limits.boxHeightCm;

  let hasStraightPieces = false;
  let hasBentPieces = false;
  let firstBentCell: SectionCell | null = null;

  // W/H stay at the standard 25 x 25 cap; only profile-fit problems are shown,
  // and they are warnings rather than blocking errors.
  let itemWidthMm = 0;
  let itemHeightMm = 0;
  const boxDrawingIds = new Set(
    box.lines
      .map((l) => cellMap.get(l.cellId)?.drawingId)
      .filter((id): id is string => Boolean(id)),
  );
  const jointAllowanceByCell = computeBoxJointAllowanceMap(
    boxDrawingIds.size > 0 ? cells.filter((c) => boxDrawingIds.has(c.drawingId)) : [],
    boxDrawingIds.size > 0 ? drawings.filter((d) => boxDrawingIds.has(d.id)) : [],
    limits.jointConnectorMm ?? 60,
    productMaster,
    profileCatalog,
  );
  let hasUserEditedCap = false;

  for (const line of box.lines) {
    const cell = cellMap.get(line.cellId);
    if (!cell) continue;
    const dwg = drawingMap.get(cell.drawingId);
    if (!dwg) continue;

    const isBent = classifyCellPacking(cell, dwg, boxProfile) !== 'straight';

    if (isBent) {
      hasBentPieces = true;
      if (!firstBentCell) firstBentCell = cell;

      if (cell.shapeConfirmed === false) {
        errors.push('shape not confirmed');
      }
      if ((cell as any).angleAmbiguous) {
        errors.push('angle ambiguous');
      }
      if ((cell as any).bendDirectionUnconfirmed) {
        errors.push('bend direction unconfirmed');
      }
    } else {
      hasStraightPieces = true;
    }

    const prod = findProductInMaster(dwg.productName || dwg.productCode, productMaster);
    if (resolveEffectiveCapForDrawing(dwg, prod, rules, profileCatalog).userEdited) {
      hasUserEditedCap = true;
    }

    if (!prod) {
      hasMissingProduct = true;
    } else {
      if (!primaryProduct) primaryProduct = prod;

      if (!prod.kgPerNominalMetre || prod.kgPerNominalMetre <= 0) {
        hasNoWeight = true;
      }
      if (!prod.widthMm || !prod.heightMm || prod.widthMm <= 0 || prod.heightMm <= 0) {
        hasNoProfile = true;
      }
      if (prod.confirmVariant) {
        hasConfirmVariant = true;
      }
    }

    const prodW = prod?.widthMm && prod.widthMm > 0 ? prod.widthMm : 0;
    const prodH = prod?.heightMm && prod.heightMm > 0 ? prod.heightMm : 0;
    if (prodW > itemWidthMm) itemWidthMm = prodW;
    if (prodH > itemHeightMm) itemHeightMm = prodH;

    // The connector allowance belongs to the section that carries the joint,
    // not to every piece in the carton. Use the real per-cell joint here so a
    // long single-section piece is not padded just because a shorter section
    // beside it is jointed.
    const pieceLen = getPieceLengthMm(cell, dwg, jointAllowanceByCell.get(cell.id) ?? 0);
    if (pieceLen > longestPieceMm) {
      longestPieceMm = pieceLen;
    }
  }

  // Standard manufacturer pack size for this box. When a box holds no more
  // than its configured pcs/box (e.g. an LPL2 carton of 4 pcs), the gross
  // weight is a normal factory-pack weight and is reported as an advisory
  // warning rather than a blocking error.
  const firstBoxCapInfo = resolveEffectiveCapForDrawing(
    firstBoxDrawing,
    primaryProduct,
    rules,
    profileCatalog,
  );
  const standardPackCap = firstBoxCapInfo.cap !== null && firstBoxCapInfo.cap > 0
    ? firstBoxCapInfo.cap
    : primaryProduct?.pcsPerBoxRuleCap && primaryProduct.pcsPerBoxRuleCap > 0
      ? primaryProduct.pcsPerBoxRuleCap
      : null;
  const totalBoxUnits = box.lines.reduce((sum, line) => sum + Math.max(0, line.qty || 0), 0);
  // A full multi-piece factory pack (e.g. 4 pcs/box) is a designed carton,
  // even when its gross weight is above the configured weight guideline. Partial
  // or over-filled boxes keep the blocking weight error.
  const isStandardFullPack =
    standardPackCap !== null && standardPackCap > 1 && totalBoxUnits === standardPackCap;

  // Determine box type
  const boxType: 'straight' | 'flat' = (box as any).boxType === 'flat' || hasBentPieces
    ? 'flat'
    : 'straight';

  // 1. Segregation check: bent/curved pieces cannot share a box with straight pieces
  if (hasStraightPieces && hasBentPieces) {
    errors.push('bent/curved pieces cannot share a box with straight pieces');
  }

  const laneLengthsMm = verifiedLaneLengths(
    box,
    cells,
    drawings,
    limits.inLineGapMm ?? 20,
    jointAllowanceByCell,
  );
  const hasLaneLayout = laneLengthsMm.length > 0;
  const longestLaneOrPieceMm = hasLaneLayout
    ? Math.max(longestPieceMm, ...laneLengthsMm)
    : longestPieceMm;

  const longestPieceCm = Math.ceil(longestLaneOrPieceMm / 10);
  // Piece/lane lengths already carry their section connector once, so only the
  // 80 mm end foam is added here.
  const lengthAllowanceMm = BOX_FOAM_ALLOWANCE_MM;
  const requiredLengthMm = longestLaneOrPieceMm + lengthAllowanceMm;
  const requiredLengthCm = suggestBoxLengthCm(longestLaneOrPieceMm, 0);
  const effectiveLimits = getEffectiveLimitsForProduct(limits, primaryProduct);

  if (boxType === 'straight') {
    // LINEAR BOX LIMITS (W and H = 25 cm apply here ONLY)
    if (boxL > 0 && longestLaneOrPieceMm > 0 && requiredLengthMm > (boxL * 10) + 5) {
      errors.push(
        `Dim exceed: Length exceeded: piece ${longestPieceCm} cm + ${lengthAllowanceMm / 10} cm foam/joint (needs ${requiredLengthCm} cm) > box L ${boxL} cm`,
      );
    }

    if (boxL > 0 && longestLaneOrPieceMm > 0) {
      if (primaryProduct?.customFixedBoxSize) {
        const maxAllowedL = primaryProduct.customFixedBoxSize.l + 10;
        if (boxL > maxAllowedL) {
          errors.push(
            `Dim exceed: Box too long: L ${boxL} cm > custom box L ${primaryProduct.customFixedBoxSize.l} cm`,
          );
        }
      } else {
        const maxAllowedCm = requiredLengthCm + effectiveLimits.lengthMarginCm;
        if (boxL > maxAllowedCm) {
          errors.push(
            `Dim exceed: Box too long: L ${boxL} cm > piece ${longestPieceCm} cm + ${lengthAllowanceMm / 10} cm allowance (max ${maxAllowedCm} cm)`,
          );
        }
      }
    }

    // Width / Height stay at the 25 x 25 cap. Anything that does not fit is a
    // warning, never a blocking error.
    if (!hasUserEditedCap && itemWidthMm > 0 && boxW * 10 < itemWidthMm - 0.5) {
      warnings.push(
        `Width smaller than item: ${boxW} cm < ${(itemWidthMm / 10).toFixed(1)} cm — profile does not fit the box`,
      );
    }
    if (!hasUserEditedCap && itemHeightMm > 0 && boxH * 10 < itemHeightMm - 0.5) {
      warnings.push(
        `Height smaller than item: ${boxH} cm < ${(itemHeightMm / 10).toFixed(1)} cm — profile does not fit the box`,
      );
    }
    // A larger-than-standard carton is legitimate (the stack may need it), so
    // only flag a carton that is physically too small for the profile.

    // Profile fit & stacking capacity check (when end-to-end lanes are active, check lanes used vs cross-section cap)
    const totalUnits = hasLaneLayout
      ? laneLengthsMm.length
      : box.lines.reduce((sum, l) => sum + (l.qty || 0), 0);
    const distinctProducts = new Set(
      box.lines
        .map((l) => {
          const c = cellMap.get(l.cellId);
          const d = c ? drawingMap.get(c.drawingId) : undefined;
          return d ? (findProductInMaster(d.productName || d.productCode, productMaster)?.id || d.productName) : '';
        })
        .filter(Boolean),
    );
    const isMixedStraightBox = distinctProducts.size > 1;

    if (isMixedStraightBox) {
      // Mixed straight boxes: validate with the real per-piece cross-section
      // fit (each piece keeps its own profile, 40 mm foam per side, 20-40 mm
      // gap) instead of the conservative slot fraction. When the box carries a
      // verified lane layout, pieces sharing a lane occupy one cross-section
      // slot, so validate the lane envelopes rather than every piece.
      const laneRects =
        hasLaneLayout &&
        box.laneProfiles &&
        box.laneProfiles.length === laneLengthsMm.length
          ? box.laneProfiles
          : null;
      let mixedFit: { fits: boolean; rows: number; across: number };
      if (laneRects) {
        mixedFit = fitsPiecesInCrossSection(laneRects, boxW, boxH, effectiveLimits);
      } else {
        const mixedPieces: Array<{ widthMm: number; heightMm: number }> = [];
        for (const l of box.lines) {
          const c = cellMap.get(l.cellId);
          const d = c ? drawingMap.get(c.drawingId) : undefined;
          const p = d ? findProductInMaster(d.productName || d.productCode, productMaster) : null;
          if (!p || !p.widthMm || !p.heightMm) continue;
          const n = Math.max(0, l.qty || 0);
          for (let q = 0; q < n; q++) {
            mixedPieces.push({ widthMm: p.widthMm, heightMm: p.heightMm });
          }
        }
        mixedFit = fitsPiecesInCrossSection(mixedPieces, boxW, boxH, effectiveLimits);
      }
      if (!mixedFit.fits) {
        errors.push(`Stacking capacity exceeded: mixed straight items exceed ${boxW}x${boxH} cross-section capacity`);
      } else {
        stackPlan = `${mixedFit.rows} rows × ${mixedFit.across} across`;
      }
    } else if (
      (firstBoxCapInfo.userEdited && firstBoxCapInfo.cap && firstBoxCapInfo.cap > 0) ||
      (primaryProduct?.customFixedBoxSize &&
        boxL >= primaryProduct.customFixedBoxSize.l &&
        boxW >= primaryProduct.customFixedBoxSize.w &&
        boxH >= primaryProduct.customFixedBoxSize.h &&
        standardPackCap &&
        standardPackCap > 0)
    ) {
      const cap =
        firstBoxCapInfo.userEdited && firstBoxCapInfo.cap && firstBoxCapInfo.cap > 0
          ? firstBoxCapInfo.cap
          : standardPackCap!;
      stackPlan = `${cap} pcs/box (custom)`;
      if (totalUnits > cap) {
        errors.push(
          `Stacking capacity exceeded: ${totalUnits} ${hasLaneLayout ? 'lanes' : 'pcs'} in box > configured cap ${cap}`,
        );
      }
    } else if (primaryProduct && primaryProduct.widthMm && primaryProduct.heightMm) {
      // Physical fit is checked with the real per-piece rectangles, not the
      // conservative lane grid: several pieces can share a carton through mixed
      // rows even when `across x high` says only one fits.
      const pieces: Array<{ widthMm: number; heightMm: number }> = [];
      for (const l of box.lines) {
        const c = cellMap.get(l.cellId);
        const d = c ? drawingMap.get(c.drawingId) : undefined;
        const p = d ? findProductInMaster(d.productName || d.productCode, productMaster) : null;
        const w = p?.widthMm && p.widthMm > 0 ? p.widthMm : primaryProduct.widthMm!;
        const h = p?.heightMm && p.heightMm > 0 ? p.heightMm : primaryProduct.heightMm!;
        for (let q = 0; q < Math.max(0, l.qty || 0); q++) {
          pieces.push({ widthMm: w, heightMm: h });
        }
      }
      const stackRes = calculateSameProfileStacking(
        primaryProduct.widthMm,
        primaryProduct.heightMm,
        boxW,
        boxH,
        effectiveLimits,
      );
      const cap = standardPackCap !== null && standardPackCap > 0 ? standardPackCap : null;
      // A physically valid stack is allowed even when the lane formula is
      // pessimistic. Geometry-packed cartons were sized from the real stack, so
      // an observed pcs/box value must not re-block them; user-edited caps were
      // already enforced by the branch above.
      const maxAllowed = cap !== null && !box.geometryPacked ? cap : Infinity;

      // A profile that cannot fit the carton at all is a packing warning, not
      // a blocking capacity error: the operator can still grow the carton.
      const profileFitsIndividually =
        pieces.length === 0 ||
        pieces.every((p) => fitsPiecesInCrossSection([p], boxW, boxH, effectiveLimits).fits);
      if (!profileFitsIndividually) {
        warnings.push(
          `Profile does not fit the box cross-section: ${primaryProduct.widthMm} x ${primaryProduct.heightMm} mm needs a larger carton than ${boxW} x ${boxH} cm`,
        );
      } else {
        // End-to-end lanes occupy one cross-section slot each, regardless of
        // how many pieces are stacked along the box length. Counting every
        // piece against the cross-section made valid multi-piece lanes look
        // over-capacity. Boxes without a saved lane layout still take one slot
        // per lane, not one slot per piece.
        const laneSlots = hasLaneLayout
          ? laneLengthsMm.length
          : estimateStraightLaneCount(box, cells, drawings, effectiveLimits);
        const fitPieces = Array.from({ length: Math.max(1, laneSlots) }, () => ({
          widthMm: primaryProduct.widthMm!,
          heightMm: primaryProduct.heightMm!,
        }));
        const fit = fitsPiecesInCrossSection(fitPieces, boxW, boxH, effectiveLimits);
        if (!fit.fits) {
          const reportedCap = Math.max(1, stackRes.stackCapacity || 0);
          errors.push(
            `Stacking capacity exceeded: ${totalUnits} ${hasLaneLayout ? 'lanes' : 'pcs'} in box > max capacity ${reportedCap} (${stackRes.planDescription})`,
          );
        } else if (totalUnits > maxAllowed) {
          errors.push(
            `Stacking capacity exceeded: ${totalUnits} ${hasLaneLayout ? 'lanes' : 'pcs'} in box > max capacity ${maxAllowed} (${stackRes.planDescription})`,
          );
        } else {
          stackPlan = `${fit.rows} rows × ${fit.across} across`;
        }
      }
    } else if (firstBoxCapInfo.cap && totalUnits > firstBoxCapInfo.cap && primaryProduct?.pcsPerBoxRuleCap) {
      errors.push(
        `Stacking capacity exceeded: ${totalUnits} ${hasLaneLayout ? 'lanes' : 'pcs'} in box > rule cap ${primaryProduct.pcsPerBoxRuleCap}`,
      );
    }

    if (
      !hasUserEditedCap &&
      itemWidthMm === 0 &&
      itemHeightMm === 0 &&
      primaryProduct &&
      primaryProduct.widthMm &&
      primaryProduct.heightMm &&
      !canFitInStandardCarton(primaryProduct.widthMm, primaryProduct.heightMm, effectiveLimits).fitsBox &&
      !primaryProduct.customFixedBoxSize
    ) {
      warnings.push('profile does not fit the box');
    }
  } else {
    // FLAT BOX LIMITS (NONE by default)
    const hasFlatLimits =
      effectiveLimits.flatMaxPlanSideMm !== null ||
      effectiveLimits.flatMaxHeightMm !== null ||
      effectiveLimits.flatMaxPieces !== null;

    if (hasFlatLimits) {
      if (effectiveLimits.flatMaxPlanSideMm !== null) {
        const maxSideMm = Math.max(boxW * 10, boxL * 10);
        if (maxSideMm > effectiveLimits.flatMaxPlanSideMm) {
          errors.push(
            `Flat box plan side exceeded: ${(maxSideMm / 10).toFixed(1)} cm > limit ${effectiveLimits.flatMaxPlanSideMm / 10} cm`,
          );
        }
      }
      if (effectiveLimits.flatMaxHeightMm !== null && boxH * 10 > effectiveLimits.flatMaxHeightMm) {
        errors.push(
          `Flat box height exceeded: ${boxH} cm > limit ${effectiveLimits.flatMaxHeightMm / 10} cm`,
        );
      }
      if (effectiveLimits.flatMaxPieces !== null) {
        const flatTotalUnits = box.lines.reduce((sum, l) => sum + (l.qty || 0), 0);
        if (flatTotalUnits > effectiveLimits.flatMaxPieces) {
          errors.push(
            `Stacking capacity exceeded: ${flatTotalUnits} pcs in flat box > max ${effectiveLimits.flatMaxPieces} pcs`,
          );
        }
      }
    }

    // Check if flat box contains downlight / modular fixtures (approx 60x60x16 cm, tolerance 10-20mm)
    const dlPackItems: DownlightPackItem[] = [];
    let hasDownlights = false;
    let dlUserEdited = false;
    for (const line of box.lines) {
      const cell = cellMap.get(line.cellId);
      const dwg = cell ? drawingMap.get(cell.drawingId) : undefined;
      if (!dwg) continue;
      const tokens = [dwg.productName, dwg.productCode].filter(
        (t): t is string => Boolean(t && t.trim()),
      );
      if (!isDownlightDrawing(dwg, tokens)) continue;
      hasDownlights = true;

      const prod = findProductInMaster(dwg.productName || dwg.productCode, productMaster);
      const capInfo = resolveEffectiveCapForDrawing(dwg, prod, rules, profileCatalog, true);
      if (capInfo.userEdited) dlUserEdited = true;

      const itemDims = getDownlightItemDimsMm(tokens);
      if (itemDims) {
        const itemCap =
          capInfo.cap !== null && (capInfo.userEdited || capInfo.cap > 1)
            ? capInfo.cap
            : null;
        for (let q = 0; q < Math.max(1, line.qty || 1); q++) {
          dlPackItems.push({
            drawingId: dwg.id,
            drawingNo: dwg.drawingNo,
            family: dwg.productName || dwg.productCode,
            profileLabel: itemDims.profile,
            locationId: line.locationId || '',
            lightNo: q + 1,
            cellId: cell!.id,
            sectionLabel: cell!.label,
            areaTag: '',
            dimsMm: { l: itemDims.l, w: itemDims.w, h: itemDims.h },
            weightKg: 0,
            pcsPerBox: itemCap,
            userEdited: capInfo.userEdited,
          });
        }
      }
    }

    const isBendRoute = firstBentCell
      ? classifyCellPacking(firstBentCell, drawingMap.get(firstBentCell.drawingId), boxProfile) === 'bend'
      : false;

    const bentDwgCount = new Set(
      box.lines.map((l) => cellMap.get(l.cellId)?.drawingId).filter(Boolean),
    ).size;
    if (hasDownlights && box.dims && dlPackItems.length > 0) {
      const dlCheck = validateDownlightBoxAllocation(dlPackItems, box.dims);
      if (!dlCheck.fits) {
        errors.push(dlCheck.reason || `smaller than needed (downlight box needs approx ${dlCheck.planText})`);
      } else if (dlCheck.oversized && !dlUserEdited) {
        warnings.push(`box oversize (> +20 mm over downlight box ${dlCheck.planText})`);
      }
    } else if (hasDownlights && box.dims) {
      const minL = DOWNLIGHT_TOLERANCE_MIN_CM.l;
      const minW = DOWNLIGHT_TOLERANCE_MIN_CM.w;
      const minH = DOWNLIGHT_TOLERANCE_MIN_CM.h;
      const maxL = DOWNLIGHT_TOLERANCE_MAX_CM.l;
      const maxW = DOWNLIGHT_TOLERANCE_MAX_CM.w;
      const maxH = DOWNLIGHT_TOLERANCE_MAX_CM.h;
      const planText = `${DOWNLIGHT_BOX_DIMS.l} × ${DOWNLIGHT_BOX_DIMS.w} × ${DOWNLIGHT_BOX_DIMS.h} cm`;

      if (
        (box.dims.l > 0 && box.dims.l < minL) ||
        (box.dims.w > 0 && box.dims.w < minW) ||
        (box.dims.h > 0 && box.dims.h < minH)
      ) {
        errors.push(`smaller than needed (downlight box needs approx ${planText})`);
      } else if (
        !dlUserEdited &&
        (box.dims.l > maxL || box.dims.w > maxW || box.dims.h > maxH)
      ) {
        warnings.push(`box oversize (> +20 mm over downlight box ${planText})`);
      }
    } else if (!hasDownlights && firstBentCell && box.dims) {
      let validatedByBentRoute = false;
      if (isBendRoute && (!box.geometryPacked || bentDwgCount === 1)) {
        const dwg = drawingMap.get(firstBentCell.drawingId);
        const prod = dwg ? findProductInMaster(dwg.productName || dwg.productCode, productMaster) : null;
        const drawingCellList = cells.filter((c) => c.drawingId === firstBentCell.drawingId);
        const drawingHasStraight = hasStraightSection(drawingCellList);
        const defaultConn = !drawingHasStraight;

        let totalBentPieces = 0;
        for (const line of box.lines) {
          const c = cellMap.get(line.cellId);
          const d = c ? drawingMap.get(c.drawingId) : undefined;
          if (c && classifyCellPacking(c, d, boxProfile) === 'bend') {
            totalBentPieces += Math.max(1, line.qty || 1);
          }
        }

        const effectiveArms =
          firstBentCell.arms && firstBentCell.arms.length >= 2
            ? firstBentCell.arms
            : firstBentCell.parts && firstBentCell.parts.length >= 2
              ? firstBentCell.parts.map((p) => p.length)
              : firstBentCell.radius
                ? []
                : [firstBentCell.length, 500];

        const profH = curvedLayerHeightMm(prod?.heightMm, dwg?.height, firstBentCell.height);
        const bentRes = computeBentBoxDimensions({
          product: dwg?.productName || dwg?.productCode || 'LPLR1CT',
          arms: effectiveArms,
          segments: firstBentCell.segments,
          angleDeg: firstBentCell.angle || 90,
          radiusMm: firstBentCell.radius,
          arcLengthMm: firstBentCell.arcLength,
          startConnector: firstBentCell.startConnector ?? defaultConn,
          endConnector: firstBentCell.endConnector ?? defaultConn,
          totalPieces: Math.max(1, totalBentPieces),
          profileWidthMm: prod?.widthMm ?? undefined,
          profileHeightMm: profH,
          kgPerMetre: prod?.kgPerNominalMetre ?? undefined,
          packFactor: prod?.packFactor,
          packagingKgPerM2: effectiveLimits?.packagingKgPerM2,
        });

        if (bentRes && (!box.geometryPacked || Boolean(bentRes.template))) {
          validatedByBentRoute = true;
          const minL = bentRes.template ? bentRes.template.boxDims.l : Math.ceil(bentRes.planLengthMm / 10);
          const minW = bentRes.template ? bentRes.template.boxDims.w : Math.ceil(bentRes.planWidthMm / 10);
          const minH = bentRes.template
            ? totalBentPieces <= bentRes.template.piecesPerBox
              ? Math.max(
                  bentRes.template.boxDims.h,
                  Math.ceil((profH + bentPaddingMm(DEFAULT_BENT_SETTINGS, true)) / 10),
                )
              : Math.max(bentRes.template.boxDims.h, Math.ceil(bentRes.boxHeightMm / 10))
            : Math.ceil(bentRes.boxHeightMm / 10);
          const planText = `${minL} × ${minW} × ${minH} cm (${bentRes.layers} layer(s))`;

          // Also allow diagonally nested open 2-arm bends (2-3 pcs per horizontal layer)
          let fitsNestedPlan = false;
          let matchedNestDims = { l: minL, w: minW, h: minH };
          if (
            !bentRes.template &&
            effectiveArms.length >= 2 &&
            !firstBentCell.radius &&
            totalBentPieces >= 2
          ) {
            const profW = prod?.widthMm && prod.widthMm > 0 ? prod.widthMm : 53;
            const stepMm = Math.round((profW + 20) / Math.SQRT2);
            const singleL = Math.max(bentRes.planLengthMm, bentRes.planWidthMm);
            const singleW = Math.min(bentRes.planLengthMm, bentRes.planWidthMm);

            for (let perLayer = 2; perLayer <= Math.min(3, totalBentPieces); perLayer++) {
              const reqNestL = Math.ceil((singleL + (perLayer - 1) * stepMm) / 10);
              const reqNestW = Math.ceil((singleW + (perLayer - 1) * stepMm) / 10);
              const nestLayers = Math.ceil(totalBentPieces / perLayer);
              const reqNestH = Math.ceil(
                (nestLayers * profH +
                  (nestLayers - 1) * DEFAULT_BENT_SETTINGS.gapBetweenStackedMm +
                  bentPaddingMm(DEFAULT_BENT_SETTINGS, true)) /
                  10,
              );
              const fitsFootprint =
                ((box.dims.l === 0 || box.dims.l >= reqNestL) &&
                  (box.dims.w === 0 || box.dims.w >= reqNestW)) ||
                ((box.dims.l === 0 || box.dims.l >= reqNestW) &&
                  (box.dims.w === 0 || box.dims.w >= reqNestL));
              if (fitsFootprint && (box.dims.h === 0 || box.dims.h >= reqNestH)) {
                fitsNestedPlan = true;
                matchedNestDims = { l: reqNestL, w: reqNestW, h: reqNestH };
                break;
              }
            }
          }

          const refL = fitsNestedPlan ? matchedNestDims.l : minL;
          const refW = fitsNestedPlan ? matchedNestDims.w : minW;
          const refH = fitsNestedPlan ? matchedNestDims.h : minH;

          if (
            !fitsNestedPlan &&
            ((box.dims.l > 0 && box.dims.l < minL) ||
              (box.dims.w > 0 && box.dims.w < minW) ||
              (box.dims.h > 0 && box.dims.h < minH))
          ) {
            errors.push(`smaller than needed (plan needs ${planText})`);
          } else if (
            !hasUserEditedCap &&
            ((box.dims.l > refL + 10) || (box.dims.w > refW + 10) || (box.dims.h > refH + 10))
          ) {
            warnings.push(`box oversize (> +100 mm over plan ${planText})`);
          }
        }
      }

      if (!validatedByBentRoute) {
        const flatPieces: CurvePieceWithProfile[] = [];
        for (const line of box.lines) {
          const cell = cellMap.get(line.cellId);
          if (!cell) continue;
          const dwg = drawingMap.get(cell.drawingId);
          if (!dwg) continue;
          const drawingCellList = cells.filter((c) => c.drawingId === cell.drawingId);
          const prod = findProductInMaster(dwg.productName || dwg.productCode, productMaster);
          const cellProfile = derivePackProfile({
            drawing: dwg,
            product: prod,
            rule: findRuleForDrawing(dwg, rules),
            cells: drawingCellList,
          });
          if (classifyCellPacking(cell, dwg, cellProfile) === 'straight') continue;
          const plan = computeCurvePiecePlan(
            cell,
            dwg,
            prod,
            cellProfile,
            effectiveLimits,
            drawingCellList,
          );
          for (let q = 0; q < Math.max(1, line.qty); q++) {
            flatPieces.push({ plan, profile: cellProfile, profileWidthMm: prod?.widthMm ?? undefined });
          }
        }

        if (flatPieces.length > 0) {
          const flatDims = computeCombinedFlatBoxDims(flatPieces, effectiveLimits);
          const minL = flatDims.planLengthMm / 10;
          const minW = flatDims.planWidthMm / 10;
          const minH = flatDims.boxHeightMm / 10;
          const tolCm = 10; // +100 mm tolerance
          const planText = `${minL.toFixed(1)} × ${minW.toFixed(1)} × ${minH.toFixed(1)} cm (${flatDims.piecesPerLayer}/layer, ${flatDims.layers} layer(s))`;

          if (
            (box.dims.l > 0 && box.dims.l < minL - 0.05) ||
            (box.dims.w > 0 && box.dims.w < minW - 0.05) ||
            (box.dims.h > 0 && box.dims.h < minH - 0.05)
          ) {
            errors.push(`smaller than needed (plan needs ${planText})`);
          } else if (
            !hasUserEditedCap &&
            ((box.dims.l > minL + tolCm) || (box.dims.w > minW + tolCm) || (box.dims.h > minH + tolCm))
          ) {
            // Stock boxes are often larger than the plan; warn, don't block.
            warnings.push(`box oversize (> +100 mm over plan ${planText})`);
          }
        }
      }
    }
  }

  // Weight calculation and validation (nominal cap + tolerance)
  const wtRes = calculateBoxWeight(box, cells, drawings, productMaster, findProductInMaster, effectiveLimits);
  const effectiveWeight = wtRes.actualWeightKg !== null ? wtRes.actualWeightKg : wtRes.estimatedWeightKg;

  const roundedEffectiveWeight = Math.round(effectiveWeight * 100) / 100;
  const weightPolicy = getWeightPolicy(effectiveLimits);
  const withinUserEditedCap =
    hasUserEditedCap &&
    (firstBoxCapInfo.cap === null || firstBoxCapInfo.cap <= 0 || totalBoxUnits <= firstBoxCapInfo.cap);
  if (roundedEffectiveWeight > weightPolicy.limitKg && !withinUserEditedCap) {
    if (isStandardFullPack) {
      // A designed factory pack (e.g. 4 pcs/box) stays advisory, never red.
      warnings.push(
        `Over weight: ${roundedEffectiveWeight.toFixed(1)} / ${weightPolicy.limitKg} kg`,
      );
    } else if (roundedEffectiveWeight > weightPolicy.hardLimitKg) {
      errors.push(
        `Weight exceeded: ${roundedEffectiveWeight.toFixed(2)} kg > ${weightPolicy.hardLimitKg} kg limit`,
      );
    } else {
      warnings.push(
        `Weight ${roundedEffectiveWeight.toFixed(1)} kg`,
      );
    }
  }

  // Warnings (orange): suppressed when the user explicitly configured Pcs/Box for items in this box
  if (!hasUserEditedCap) {
    if (hasMissingProduct) {
      warnings.push('Product not in master');
    }
    if (hasNoWeight) {
      warnings.push('no weight data');
    }
    if (hasNoProfile) {
      warnings.push('no profile data');
    }
    if (hasConfirmVariant) {
      warnings.push('confirm variant');
    }
  }

  return {
    boxId: box.id,
    boxName: box.name,
    boxType,
    isValid: errors.length === 0,
    errors,
    warnings,
    estimatedWeightKg: wtRes.estimatedWeightKg,
    actualWeightKg: wtRes.actualWeightKg,
    longestPieceCm,
    stackPlan,
  };
}

/** Validate all boxes in the workspace */
export function validateAllBoxes(
  boxes: Box[],
  cells: SectionCell[],
  drawings: Drawing[],
  limits: PackingLimits,
  productMaster: ProductMasterEntry[],
  rules: PackingRule[] = SEED_PACKING_RULES,
  profileCatalog: ProfileSpec[] = PROFILE_CATALOG,
): BoxValidationResult[] {
  return boxes.map((box) => validateBox(box, cells, drawings, limits, productMaster, rules, profileCatalog));
}

export interface ProspectiveLimitCheck {
  wouldExceed: boolean;
  violations: string[];
  /** Advisory notes (e.g. standard-package weight) that should not block packing. */
  warnings: string[];
  projectedWeightKg: number;
  projectedTotalPcs: number;
  maxStackCapacity: number | null;
  maxWeightKg: number;
}

/**
 * Prospective check before adding an item into a box.
 * Calculates all parameters (shape segregation, weight, stacking capacity, length)
 * and returns whether any limit is exceeded along with human-readable violation messages.
 */
export function checkProspectiveBoxLimits(
  box: Box,
  cellToAdd: SectionCell,
  qtyToAdd: number,
  allCells: SectionCell[],
  allDrawings: Drawing[],
  limits: PackingLimits,
  productMaster: ProductMasterEntry[],
  rules: PackingRule[] = SEED_PACKING_RULES,
  profileCatalog: ProfileSpec[] = PROFILE_CATALOG,
): ProspectiveLimitCheck {
  const violations: string[] = [];
  const warnings: string[] = [];
  const cellMap = new Map<string, SectionCell>(allCells.map((c) => [c.id, c]));
  const drawingMap = new Map<string, Drawing>(allDrawings.map((d) => [d.id, d]));

  const addDwg = drawingMap.get(cellToAdd.drawingId);
  const addProd = addDwg
    ? findProductInMaster(addDwg.productName || addDwg.productCode, productMaster)
    : null;
  const effectiveLimits = getEffectiveLimitsForProduct(limits, addProd);

  // 1. Shape segregation check
  let hasExistingStraight = false;
  let hasExistingBent = false;
  let currentTotalUnits = 0;

  for (const line of box.lines) {
    currentTotalUnits += line.qty || 0;
    const c = cellMap.get(line.cellId);
    if (!c) continue;
    const d = drawingMap.get(c.drawingId);
    if (!d) continue;
    const p = findProductInMaster(d.productName || d.productCode, productMaster);
    const prof = derivePackProfile({
      drawing: d,
      product: p,
      rule: findRuleForDrawing(d, rules),
      cells: [c],
    });
    const isBent = classifyCellPacking(c, d, prof) !== 'straight';
    if (isBent) hasExistingBent = true;
    else hasExistingStraight = true;
  }

  const incomingProfile = derivePackProfile({
    drawing: addDwg,
    product: addProd,
    rule: addDwg ? findRuleForDrawing(addDwg, rules) : undefined,
    cells: [cellToAdd],
  });
  const incomingIsBent = addDwg ? classifyCellPacking(cellToAdd, addDwg, incomingProfile) !== 'straight' : false;

  if (incomingIsBent && hasExistingStraight) {
    violations.push('Shape conflict: curved/bent fixtures cannot share a box with straight extrusions!');
  } else if (!incomingIsBent && hasExistingBent) {
    violations.push('Shape conflict: straight extrusions cannot share a box with curved fixtures!');
  }

  const projectedTotalUnits = currentTotalUnits + qtyToAdd;
  const addCapInfo = resolveEffectiveCapForDrawing(addDwg, addProd, rules, profileCatalog, incomingIsBent);
  const standardPackCap = addCapInfo.cap !== null && addCapInfo.cap > 0
    ? addCapInfo.cap
    : addProd?.pcsPerBoxRuleCap && addProd.pcsPerBoxRuleCap > 0
      ? addProd.pcsPerBoxRuleCap
      : null;
  const capForUserEdit = addCapInfo.cap !== null && addCapInfo.cap > 0 ? addCapInfo.cap : null;
  const withinUserEditedCap =
    addCapInfo.userEdited && (capForUserEdit === null || projectedTotalUnits <= capForUserEdit);
  const isStandardFullPack =
    standardPackCap !== null && standardPackCap > 1 && projectedTotalUnits === standardPackCap;

  // 2. Prospective weight calculation
  const prospectiveBox = addToBoxLine(box, cellToAdd.id, qtyToAdd, []);
  const wtRes = calculateBoxWeight(
    prospectiveBox,
    allCells,
    allDrawings,
    productMaster,
    findProductInMaster,
    effectiveLimits,
  );
  const projectedWeight = wtRes.actualWeightKg !== null ? wtRes.actualWeightKg : wtRes.estimatedWeightKg;
  const roundedWeight = Math.round(projectedWeight * 100) / 100;

  const weightPolicy = getWeightPolicy(effectiveLimits);
  if (roundedWeight > weightPolicy.limitKg && !withinUserEditedCap) {
    const overTolerance = roundedWeight > weightPolicy.hardLimitKg;
    if (isStandardFullPack) {
      warnings.push(
        `Weight will be ${roundedWeight.toFixed(2)} kg — above the ${weightPolicy.limitKg} kg guideline for a standard ${standardPackCap} pcs/box pack (tolerance +${weightPolicy.toleranceKg} kg)`,
      );
    } else if (overTolerance) {
      violations.push(
        `Weight limit exceeded: total weight will be ${roundedWeight.toFixed(2)} kg (exceeds ${weightPolicy.hardLimitKg} kg = ${weightPolicy.limitKg} kg + ${weightPolicy.toleranceKg} kg tolerance)`,
      );
    } else {
      warnings.push(
        `Weight will be ${roundedWeight.toFixed(2)} kg — within the +${weightPolicy.toleranceKg} kg tolerance above the ${weightPolicy.limitKg} kg limit`,
      );
    }
  }

  // 3. Stacking capacity check. The box is auto-resized after packing (see
  // ensureBoxDims), so evaluate the capacity of the carton it will become —
  // not the stale smaller carton from the previous piece.
  let maxStackCapacity: number | null = null;

  if (incomingIsBent) {
    maxStackCapacity = addCapInfo.cap && addCapInfo.cap > 0 ? addCapInfo.cap : null;
  } else {
    const boxW = box.dims?.w || effectiveLimits.boxWidthCm;
    const boxH = box.dims?.h || effectiveLimits.boxHeightCm;
    const currentStack = calculateSameProfileStacking(
      addProd?.widthMm ?? 0,
      addProd?.heightMm ?? 0,
      boxW,
      boxH,
      effectiveLimits,
    );
    const target = addProd?.customFixedBoxSize
      ? { wCm: addProd.customFixedBoxSize.w, hCm: addProd.customFixedBoxSize.h }
      : suggestStraightCrossSectionCm(
          addProd?.widthMm ?? 0,
          addProd?.heightMm ?? 0,
          projectedTotalUnits,
          effectiveLimits,
          standardPackCap,
          { totalPieces: projectedTotalUnits },
        );
    const finalStack = calculateSameProfileStacking(
      addProd?.widthMm ?? 0,
      addProd?.heightMm ?? 0,
      target.wCm,
      target.hCm,
      effectiveLimits,
    );
    const physicalCapacity = Math.max(currentStack.stackCapacity, finalStack.stackCapacity);
    const cap = standardPackCap && standardPackCap > 0 ? standardPackCap : null;

    if (addCapInfo.userEdited && cap !== null) {
      maxStackCapacity = cap;
    } else if (cap !== null) {
      maxStackCapacity = physicalCapacity === Infinity ? cap : Math.min(cap, physicalCapacity);
    } else if (physicalCapacity !== Infinity) {
      maxStackCapacity = physicalCapacity;
    }
  }

  if (maxStackCapacity !== null && projectedTotalUnits > maxStackCapacity) {
    violations.push(
      `Stacking limit exceeded: box capacity is ${maxStackCapacity} pcs (adding ${qtyToAdd} brings total to ${projectedTotalUnits} pcs)`,
    );
  }

  // 4. Length check (if box already has length set)
  if (!incomingIsBent && addDwg && box.dims?.l && box.dims.l > 0) {
    const pieceMm = getPieceLengthMm(cellToAdd, addDwg);
    // Use the same joint map as validateBox: the allowance lives on one
    // section of the drawing, not on a cell property (which is never set).
    const jointByCell = computeBoxJointAllowanceMap(
      allCells,
      allDrawings,
      limits.jointConnectorMm ?? 60,
      productMaster,
      profileCatalog,
    );
    const jointMm = jointByCell.get(cellToAdd.id) ?? 0;
    const reqMm = pieceMm + BOX_FOAM_ALLOWANCE_MM + jointMm;
    const reqCm = suggestBoxLengthCm(pieceMm, jointMm);
    if (reqMm > (box.dims.l * 10) + 5) {
      violations.push(
        `Length exceeded: piece needs ${reqCm} cm box (current box L is ${box.dims.l} cm)`,
      );
    }
  }

  return {
    wouldExceed: violations.length > 0,
    violations,
    warnings,
    projectedWeightKg: roundedWeight,
    projectedTotalPcs: projectedTotalUnits,
    maxStackCapacity,
    maxWeightKg: effectiveLimits.maxBoxWeightKg,
  };
}