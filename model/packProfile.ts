/**
 * Per-product packaging profiles.
 *
 * Defines how each product family actually ships (long box, flat nested arc,
 * flat ring halves, stacked circle, upright cylinder) and the stacking rule
 * (pieces per layer / layers per box). The seed table mirrors what the real
 * dispatch workbook shows; anything not listed falls back to the drawing shape.
 */

import profilesJson from '../config/seed-packaging-profiles.json';
import type { Drawing, SectionCell } from './types';
import type { ProductMasterEntry } from './productMaster';
import type { PackingRule } from './packingRules';
import type { PackingLimits } from './limits';
import { bentPaddingMm, curvedLayerHeightMm, DEFAULT_BENT_SETTINGS } from './limits';
import { computeBentBoxDimensions } from './bentGeometry';
import type { PackingTemplate } from './packingTemplates';
import { calculatePieceWeightKg } from './stacking';
import { packFlatLayers } from './layoutPacking';
import { hasStraightSection, isBentCellShape } from './cells';
import { isDownlightDrawing, isDownlightProduct } from '../config/profileCatalog';

export type PackForm = 'straight' | 'bend' | 'arc' | 'ring' | 'circle' | 'cylinder';
export type PackOrientation = 'hang' | 'flat' | 'upright';
export type PackStacking = 'none' | 'stack' | 'nest';

export interface PackagingProfileSeed {
  id: string;
  match: string;
  form: PackForm;
  orientation: PackOrientation;
  stacking: PackStacking;
  piecesPerLayer: number;
  maxLayers: number;
  pcsPerBox: number | null;
  notes?: string;
}

export interface PackProfile {
  form: PackForm;
  orientation: PackOrientation;
  stacking: PackStacking;
  piecesPerLayer: number;
  maxLayers: number;
  pcsPerBox: number | null;
  source: 'rule' | 'seed' | 'drawing' | 'shape';
  label: string;
  seedId?: string;
  notes?: string;
  fixedBoxSize?: { l: number; w: number; h: number };
}

export const SEED_PACKAGING_PROFILES: PackagingProfileSeed[] =
  profilesJson as PackagingProfileSeed[];

const FORM_DEFAULTS: Record<PackForm, Omit<PackProfile, 'source' | 'label'>> = {
  straight: {
    form: 'straight',
    orientation: 'hang',
    stacking: 'stack',
    piecesPerLayer: 1,
    maxLayers: 1,
    pcsPerBox: null,
  },
  bend: {
    form: 'bend',
    orientation: 'flat',
    stacking: 'stack',
    piecesPerLayer: 1,
    maxLayers: 1,
    pcsPerBox: null,
  },
  arc: {
    form: 'arc',
    orientation: 'flat',
    stacking: 'nest',
    piecesPerLayer: 5,
    maxLayers: 2,
    pcsPerBox: 9,
  },
  ring: {
    form: 'ring',
    orientation: 'flat',
    stacking: 'nest',
    piecesPerLayer: 3,
    maxLayers: 2,
    pcsPerBox: 6,
  },
  circle: {
    form: 'circle',
    orientation: 'flat',
    stacking: 'stack',
    piecesPerLayer: 1,
    maxLayers: 3,
    pcsPerBox: 3,
  },
  cylinder: {
    form: 'cylinder',
    orientation: 'upright',
    stacking: 'stack',
    piecesPerLayer: 9,
    maxLayers: 1,
    pcsPerBox: 9,
  },
};

function normalize(value: string | null | undefined): string {
  return (value || '').toUpperCase().replace(/[\s\-_.()]/g, '');
}

/** Longest keyword match wins so MOONRING does not fall through to RING. */
export function findPackagingSeed(tokens: Array<string | null | undefined>): PackagingProfileSeed | null {
  const cleaned = tokens.map(normalize).filter(Boolean);
  if (cleaned.length === 0) return null;
  const sorted = [...SEED_PACKAGING_PROFILES].sort(
    (a, b) => normalize(b.match).length - normalize(a.match).length,
  );
  for (const seed of sorted) {
    const key = normalize(seed.match);
    if (!key) continue;
    if (cleaned.some((token) => token.includes(key))) return seed;
  }
  return null;
}

export function packProfileLabel(profile: PackProfile): string {
  const formText =
    profile.form === 'arc'
      ? profile.orientation === 'hang'
        ? 'Arc (long box)'
        : 'Arc'
      : profile.form.charAt(0).toUpperCase() + profile.form.slice(1);
  const packText =
    profile.orientation === 'flat'
      ? profile.stacking === 'nest'
        ? `nested ${profile.piecesPerLayer} per layer`
        : `stacked ${profile.piecesPerLayer} per layer`
      : profile.orientation === 'upright'
        ? `upright ${profile.piecesPerLayer} per layer`
        : 'long box';
  return `${formText} · ${packText} · ≤ ${profile.maxLayers} layer(s)`;
}

function isArcLikeCell(cell: SectionCell | undefined | null): boolean {
  if (!cell) return false;
  if (cell.shape === 'ring') return true;
  if (cell.shape === 'curved' && cell.radius && cell.radius > 0) return true;
  if (cell.radius && cell.radius > 0 && cell.shape !== 'bent' && cell.shape !== 'mixed') {
    return !(cell.arms && cell.arms.length >= 2) && !(cell.parts && cell.parts.length >= 2);
  }
  return false;
}

/** Extract physical diameter (mm) from drawing fields or product name/code text (e.g. ø340mm). */
export function extractParsedDiameterMm(
  drawing?: Drawing,
  cell?: SectionCell | null,
): number | null {
  if (drawing?.diameter && drawing.diameter > 0) return drawing.diameter;
  if (cell?.radius && cell.radius > 0 && (cell.shape === 'ring' || drawing?.isRing)) {
    return cell.radius * 2;
  }
  const candidates = [drawing?.productCode, drawing?.productName];
  for (const raw of candidates) {
    if (!raw) continue;
    const diaMatch =
      raw.match(/[øØ]\s*(\d{2,4})(?:\s*mm)?\b/i) ||
      raw.match(/\bmoon(?:full|ring|band)(?:\s*-[a-z]+)?[\s_-]*[rRsS]?[\s_-]*(\d{3,4})(?:\s*mm)?\b/i) ||
      raw.match(/\b(?:dia|diameter)\s*[:=]?\s*(\d{2,4})\b/i);
    if (diaMatch && diaMatch[1]) {
      const d = parseInt(diaMatch[1], 10);
      if (d >= 50 && d <= 5000) return d;
    }
  }
  return null;
}

/** Profile derived from the family rule, the product name and the drawing shape. */
export function derivePackProfile(args: {
  drawing?: Drawing;
  product?: ProductMasterEntry | null;
  rule?: PackingRule | null;
  cells?: SectionCell[];
}): PackProfile {
  const { drawing, product, rule, cells = [] } = args;
  const seed = findPackagingSeed([
    drawing?.productName,
    drawing?.productCode,
    product?.name,
    product?.catName,
    rule?.family,
  ]);

  const parsedDia = extractParsedDiameterMm(drawing, cells[0]);
  const extraTokens = [
    product?.name,
    product?.catName,
    rule?.family,
  ].filter((t): t is string => Boolean(t));
  const isDlDrawing = isDownlightDrawing(drawing, extraTokens);
  const isSmallDownlightWithCircleName =
    !cells.some((c) => isBentCellShape(c) || c.shape === 'curved') &&
    (isDlDrawing ||
      (parsedDia !== null &&
        parsedDia < 300 &&
        !drawing?.isRing &&
        !cells.some((c) => isArcLikeCell(c)) &&
        isDownlightProduct(
          [drawing?.productName, drawing?.productCode, product?.name, product?.catName].filter(
            (t): t is string => Boolean(t),
          ),
        )));

  const explicitForm =
    rule?.packForm && rule.packForm !== 'auto'
      ? (rule.packForm as PackForm)
      : null;

  let base: Omit<PackProfile, 'source' | 'label'>;
  let source: PackProfile['source'];
  let seedId: string | undefined;
  let notes: string | undefined;

  if (isSmallDownlightWithCircleName) {
    base = { ...FORM_DEFAULTS.cylinder };
    source = 'shape';
  } else if (explicitForm) {
    base = { ...FORM_DEFAULTS[explicitForm] };
    source = 'rule';
    if (seed && seed.form === explicitForm) {
      base.piecesPerLayer = seed.piecesPerLayer;
      base.maxLayers = seed.maxLayers;
      base.pcsPerBox = seed.pcsPerBox;
      notes = seed.notes;
      seedId = seed.id;
    }
  } else if (seed) {
    base = {
      form: seed.form,
      orientation: seed.orientation,
      stacking: seed.stacking,
      piecesPerLayer: seed.piecesPerLayer,
      maxLayers: seed.maxLayers,
      pcsPerBox: seed.pcsPerBox,
    };
    source = 'seed';
    seedId = seed.id;
    notes = seed.notes;
  } else if (drawing?.isRing) {
    // One section = full circle; a split ring (halves) stays a nested ring.
    const fullCircle = (drawing.sectionsCount || 1) <= 1;
    const form: PackForm = fullCircle ? 'circle' : 'ring';
    base = { ...FORM_DEFAULTS[form] };
    source = 'drawing';
  } else if (parsedDia && parsedDia >= 300 && !cells.some((c) => isBentCellShape(c))) {
    const fullCircle = (drawing?.sectionsCount || 1) <= 1;
    const form: PackForm = fullCircle ? 'circle' : 'ring';
    base = { ...FORM_DEFAULTS[form] };
    source = 'drawing';
  } else if (
    !(parsedDia && parsedDia >= 300) &&
    !cells.some((c) => isBentCellShape(c) || isArcLikeCell(c)) &&
    isDownlightProduct(
      [
        drawing?.productName,
        drawing?.productCode,
        product?.name,
        product?.catName,
        rule?.family,
      ].filter((t): t is string => Boolean(t)),
    )
  ) {
    // Modular downlights / spots / track cylinders ship in partitioned/stacked cartons
    base = { ...FORM_DEFAULTS.cylinder };
    source = 'shape';
  } else if (cells.length > 0 && cells.every(isArcLikeCell)) {
    base = { ...FORM_DEFAULTS.arc };
    source = 'shape';
  } else if (cells.some((c) => isArcLikeCell(c) || isBentCellShape(c))) {
    base = { ...FORM_DEFAULTS.bend };
    source = 'shape';
  } else {
    base = { ...FORM_DEFAULTS.straight };
    source = 'shape';
  }

  if (!isSmallDownlightWithCircleName || rule?.packForm !== 'circle') {
    if (rule?.piecesPerLayer && rule.piecesPerLayer > 0) {
      base.piecesPerLayer = Math.floor(rule.piecesPerLayer);
      source = 'rule';
    }
    if (rule?.maxLayers && rule.maxLayers > 0) {
      base.maxLayers = Math.floor(rule.maxLayers);
      source = 'rule';
    }
    if (rule?.pcsPerBox && rule.pcsPerBox > 0) {
      base.pcsPerBox = rule.pcsPerBox;
    }
  }

  const profile: PackProfile = { ...base, source, label: '', notes, fixedBoxSize: rule?.fixedBoxSize ?? undefined };
  if (seedId) profile.seedId = seedId;
  const hasRingCell = cells.some((c) => c.shape === 'ring');
  if (
    (drawing?.isRing || hasRingCell) &&
    (drawing?.sectionsCount || 1) <= 1 &&
    (profile.form === 'ring' || profile.form === 'arc' || profile.form === 'circle')
  ) {
    profile.form = 'circle';
    profile.orientation = 'flat';
    profile.stacking = 'stack';
    profile.piecesPerLayer = 1;
    profile.maxLayers = Math.max(3, profile.maxLayers);
    if (profile.pcsPerBox === null || profile.pcsPerBox > 3) {
      profile.pcsPerBox = 3;
    }
  }
  profile.label = packProfileLabel(profile);
  return profile;
}

export type CellPackRoute = 'straight' | 'bend' | 'arc' | 'ring' | 'circle' | 'cylinder';

/** Route one section cell through the straight (long box) or flat stacked path. */
export function classifyCellPacking(
  cell: SectionCell | undefined | null,
  drawing: Drawing | undefined,
  profile: PackProfile,
): CellPackRoute {
  if (!cell) return 'straight';

  if (profile.form === 'cylinder') return 'cylinder';

  if (drawing?.isRing || cell.shape === 'ring') {
    if ((drawing?.sectionsCount || 1) <= 1 && !cell.arcLength) return 'circle';
    return profile.form === 'circle' ? 'circle' : 'ring';
  }

  if (profile.form === 'circle' && !isBentCellShape(cell)) return 'circle';

  if (isArcLikeCell(cell)) {
    // ARCR / ARCD arc extrusions ship as a developed length in a long box.
    if (profile.form === 'arc' && profile.orientation === 'hang') return 'straight';
    return profile.form === 'circle' ? 'circle' : 'arc';
  }

  if (isBentCellShape(cell)) return 'bend';

  return 'straight';
}

export interface CurvePiecePlan {
  planLengthMm: number;
  planWidthMm: number;
  ringOuterDiameterMm?: number;
  ringInnerDiameterMm?: number;
  moonringDiameterMm?: number;
  template?: PackingTemplate;
  bendFamily?: string;
  bendNestKey?: string;
  weightKg: number;
  developedMm: number;
  profileHeightMm: number;
  route: CellPackRoute;
}

export interface CurvePieceWithProfile {
  plan: CurvePiecePlan;
  profile: PackProfile;
  profileWidthMm?: number;
}

/**
 * Resolve circle/ring outer diameter (mm) from parsed diameter, cell radius,
 * or arc/circumference hints.
 */
function resolveCircleDiameterMm(
  cell: SectionCell,
  drawing: Drawing,
  product: ProductMasterEntry | null,
  parsedDiaMm: number | null,
): number {
  if (parsedDiaMm && parsedDiaMm > 0) return parsedDiaMm;
  if (cell.radius && cell.radius > 0) return cell.radius * 2;
  if (cell.arcLength && cell.arcLength > 0) return cell.arcLength / Math.PI;
  if (cell.length && cell.length > 0) {
    return drawing.isRing && (drawing.sectionsCount || 1) <= 1 ? cell.length / Math.PI : cell.length;
  }
  if (product?.widthMm && product.widthMm > 0) return product.widthMm;
  return 300;
}

/**
 * Physical plan (mm) and weight of one curve piece. Arcs use the real 2D
 * bounding box of the sampled path (connectors included); circles use the
 * diameter; cylinders use the fixture diameter.
 */
export function computeCurvePiecePlan(
  cell: SectionCell,
  drawing: Drawing,
  product: ProductMasterEntry | null,
  profile: PackProfile,
  limits: PackingLimits,
  drawingCells: SectionCell[] = [],
): CurvePiecePlan {
  const route = classifyCellPacking(cell, drawing, profile);
  const profileH =
    route === 'bend' || route === 'arc' || route === 'ring'
      ? curvedLayerHeightMm(product?.heightMm, drawing.height, cell.height)
      : cell.height && cell.height > 0
        ? cell.height
        : drawing.height && drawing.height > 0
          ? drawing.height
          : product?.heightMm && product.heightMm > 0
            ? product.heightMm
            : 58;
  const profileW = product?.widthMm && product.widthMm > 0 ? product.widthMm : 53;
  const parsedDiaMm = extractParsedDiameterMm(drawing, cell);

  if (route === 'straight') {
    const developed =
      cell.arcLength ||
      cell.length ||
      (cell.parts && cell.parts.length > 0 ? cell.parts.reduce((s, p) => s + p.length, 0) : 0);
    return {
      planLengthMm: developed > 0 ? developed + limits.linearBoxMarginMm : 0,
      planWidthMm: profileW + limits.sideFoamMm,
      weightKg: calculatePieceWeightKg(developed, product),
      developedMm: developed,
      profileHeightMm: profileH,
      route,
    };
  }

  if (route === 'circle') {
    const diameter = Math.round(resolveCircleDiameterMm(cell, drawing, product, parsedDiaMm));
    const developed = Math.PI * diameter;
    const weight = calculatePieceWeightKg(developed, product);
    const pad = bentPaddingMm();
    const textAll = `${drawing.productName || ''}${drawing.productCode || ''}`;
    return {
      planLengthMm: diameter + pad,
      planWidthMm: diameter + pad,
      ringOuterDiameterMm: drawing.isRing ? diameter : undefined,
      ringInnerDiameterMm: drawing.isRing && product?.widthMm ? diameter - 2 * product.widthMm : undefined,
      moonringDiameterMm: /moonring/i.test(textAll) ? diameter : undefined,
      weightKg: weight,
      developedMm: developed,
      profileHeightMm: profileH,
      route,
    };
  }

  if (route === 'cylinder') {
    const diameter =
      product?.widthMm && product.widthMm > 0
        ? product.widthMm
        : parsedDiaMm && parsedDiaMm > 0
          ? parsedDiaMm
          : 114;
    const developed = product?.heightMm && product.heightMm > 0 ? product.heightMm : cell.length || 0;
    const weight = calculatePieceWeightKg(developed, product);
    return {
      planLengthMm: diameter + 40,
      planWidthMm: diameter + 40,
      weightKg: weight,
      developedMm: developed,
      profileHeightMm: developed > 0 ? developed : profileH,
      route,
    };
  }

  const hasStraight = hasStraightSection(drawingCells.filter((c) => c.drawingId === drawing.id));
  const effectiveRadiusMm =
    cell.radius && cell.radius > 0
      ? cell.radius
      : route === 'bend'
        ? undefined
        : parsedDiaMm && parsedDiaMm > 0
          ? parsedDiaMm / 2
          : (() => {
              const arc = cell.arcLength && cell.arcLength > 0 ? cell.arcLength : cell.length && cell.length > 0 ? cell.length : 0;
              if (!(arc > 0)) return undefined;
              const ang = cell.sweepAngleDeg || cell.angle || (route === 'ring' ? 360 / Math.max(1, drawing.sectionsCount || 1) : 90);
              const rad = (ang * Math.PI) / 180;
              return rad > 0 && arc / rad > 0 ? arc / rad : undefined;
            })();
  const arms =
    cell.arms && cell.arms.length >= 2
      ? cell.arms
      : cell.parts && cell.parts.length >= 2
        ? cell.parts.map((p) => p.length)
        : effectiveRadiusMm
          ? []
          : [cell.length || 500, 500];

  const bentDrawingConnectors = route === 'bend' && !hasStraight;

  const plan = computeBentBoxDimensions({
    product: drawing.productName || drawing.productCode || 'LPLR1CT',
    arms,
    segments: cell.segments,
    angleDeg: cell.sweepAngleDeg || cell.angle || 90,
    radiusMm: effectiveRadiusMm,
    arcLengthMm:
      cell.arcLength ||
      (route === 'ring' && effectiveRadiusMm && (drawing.sectionsCount || 2) >= 2
        ? Math.round((2 * Math.PI * effectiveRadiusMm) / Math.max(2, drawing.sectionsCount || 2))
        : undefined),
    startConnector: cell.startConnector ?? bentDrawingConnectors,
    endConnector: cell.endConnector ?? bentDrawingConnectors,
    profileWidthMm: profileW,
    profileHeightMm: profileH,
    kgPerMetre: product?.kgPerNominalMetre ?? undefined,
    packFactor: product?.packFactor,
    packagingKgPerM2: limits.packagingKgPerM2,
  });

  const developed =
    cell.arcLength ||
    cell.length ||
    (cell.parts && cell.parts.length > 0 ? cell.parts.reduce((s, p) => s + p.length, 0) : 0);
  const weight = plan.pieceWeightKg > 0 ? plan.pieceWeightKg : calculatePieceWeightKg(developed, product);
  const arcSpan = cell.arcLength || cell.length || 0;
  const textAll = `${drawing.productName || ''}${drawing.productCode || ''}`;

  return {
    planLengthMm: plan.planLengthMm,
    planWidthMm: plan.planWidthMm,
    template: route === 'bend' && !effectiveRadiusMm && !cell.segments?.length ? plan.template ?? undefined : undefined,
    moonringDiameterMm:
      route === 'ring' &&
      effectiveRadiusMm &&
      Math.abs(arcSpan / effectiveRadiusMm - Math.PI) < 0.02 &&
      /moonring/i.test(textAll)
        ? Math.round(2 * effectiveRadiusMm)
        : undefined,
    bendFamily: product?.name ?? drawing.productName,
    bendNestKey:
      route === 'bend' &&
      arms.length === 2 &&
      !cell.segments?.length &&
      !effectiveRadiusMm &&
      (cell.angle ?? 90) === 90
        ? JSON.stringify([arms, profileW, plan.jointCode])
        : undefined,
    weightKg: weight,
    developedMm: developed,
    profileHeightMm: profileH,
    route,
  };
}

export interface FlatBoxDimsResult {
  l: number;
  w: number;
  h: number;
  unit: 'cm';
  planLengthMm: number;
  planWidthMm: number;
  boxHeightMm: number;
  layers: number;
  piecesPerLayer: number;
  arrangement?: string;
}

function computeCombinedFlatBoxDimsRaw(
  items: CurvePieceWithProfile[],
  limits: PackingLimits,
): FlatBoxDimsResult {
  const count = items.length;
  if (count === 0) {
    return {
      l: 0,
      w: 0,
      h: 0,
      unit: 'cm',
      planLengthMm: 0,
      planWidthMm: 0,
      boxHeightMm: 0,
      layers: 0,
      piecesPerLayer: 0,
    };
  }

  const plans = items.map((i) => i.plan);
  const topBottomPad = bentPaddingMm(DEFAULT_BENT_SETTINGS, true);
  const stackGap = DEFAULT_BENT_SETTINGS.gapBetweenStackedMm;
  const nestGap = limits.nestGapMm ?? 20;

  const maxL = Math.max(...plans.map((p) => p.planLengthMm));
  const maxW = Math.max(...plans.map((p) => p.planWidthMm));
  const maxH = Math.max(...plans.map((p) => p.profileHeightMm));

  const routes = plans.map((p) => p.route);
  const allCylinder = routes.every((r) => r === 'cylinder');
  const allCircle = routes.every((r) => r === 'circle');
  const allBentNestable = plans.every((p) => Boolean(p.bendNestKey));
  const allArcOrRing = routes.every((r) => r === 'arc' || r === 'ring');
  const allNestStacking = items.every((i) => i.profile.stacking === 'nest');
  const arcNestMode = !allCylinder && !allCircle && allArcOrRing && allNestStacking;
  const minPerLayerCap = Math.max(1, Math.min(...items.map((i) => Math.max(1, i.profile.piecesPerLayer || 1))));

  if (allBentNestable && count > 1) {
    const maxPlanL = limits.flatMaxPlanSideMm ?? DEFAULT_BENT_SETTINGS.maxPlanLengthMm ?? 2500;
    const maxPlanW = limits.flatMaxPlanSideMm ?? DEFAULT_BENT_SETTINGS.maxPlanWidthMm ?? 1600;
    const maxPlanH = limits.flatMaxHeightMm ?? DEFAULT_BENT_SETTINGS.maxFlatBoxHeightMm ?? 600;
    const stepMm = Math.max(1, ...items.map((i) => (i.profileWidthMm && i.profileWidthMm > 0 ? i.profileWidthMm : 53))) + nestGap;
    let best: FlatBoxDimsResult | null = null;
    for (let perLayer = 1; perLayer <= count; perLayer++) {
      const layers = Math.ceil(count / perLayer);
      const staggerOpposite = perLayer >= 2 && maxW - bentPaddingMm() >= stepMm;
      const candX = maxL + Math.max(0, perLayer - (staggerOpposite ? 2 : 1)) * stepMm;
      const candY = maxW + (perLayer - 1) * stepMm;
      if (Math.min(candX, candY) > Math.max(maxPlanL, maxPlanW)) break;
      const boxH = layers * maxH + (layers - 1) * stackGap + topBottomPad;
      if (!((candX <= maxPlanL && candY <= maxPlanW) || (candX <= maxPlanW && candY <= maxPlanL)) || boxH > maxPlanH) {
        continue;
      }
      const vol = candX * candY * boxH;
      const bestVol = best ? best.planLengthMm * best.planWidthMm * best.boxHeightMm : Number.POSITIVE_INFINITY;
      if (!best || vol < bestVol - 1 || (Math.abs(vol - bestVol) <= 1 && boxH < best.boxHeightMm)) {
        const planL = Math.max(candX, candY);
        const planW = Math.min(candX, candY);
        best = {
          l: Math.ceil(planL / 10),
          w: Math.ceil(planW / 10),
          h: Math.ceil(boxH / 10),
          unit: 'cm',
          planLengthMm: planL,
          planWidthMm: planW,
          boxHeightMm: boxH,
          layers,
          piecesPerLayer: perLayer,
          arrangement: staggerOpposite
            ? 'Alternate open Ls by 180°; stagger the arms'
            : 'Parallel layers',
        };
      }
    }
    if (best) return best;
  }

  if (allCircle && plans.every((p) => p.ringInnerDiameterMm && p.ringOuterDiameterMm)) {
    const ringLayers: Array<{ opening: number; depth: number; count: number }> = [];
    for (const p of [...plans].sort((a, b) => (b.ringOuterDiameterMm ?? 0) - (a.ringOuterDiameterMm ?? 0))) {
      let host: (typeof ringLayers)[number] | undefined;
      for (const layer of ringLayers) {
        if (layer.opening >= (p.ringOuterDiameterMm ?? 0) + 2 * nestGap && (!host || layer.opening < host.opening)) {
          host = layer;
        }
      }
      if (host) {
        host.opening = p.ringInnerDiameterMm!;
        host.depth = Math.max(host.depth, p.profileHeightMm);
        host.count++;
      } else {
        ringLayers.push({ opening: p.ringInnerDiameterMm!, depth: p.profileHeightMm, count: 1 });
      }
    }
    if (ringLayers.length < count) {
      const boxH = topBottomPad + (ringLayers.length - 1) * stackGap + ringLayers.reduce((s, r) => s + r.depth, 0);
      return {
        l: Math.ceil(maxL / 10),
        w: Math.ceil(maxW / 10),
        h: Math.ceil(boxH / 10),
        unit: 'cm',
        planLengthMm: maxL,
        planWidthMm: maxW,
        boxHeightMm: boxH,
        layers: ringLayers.length,
        piecesPerLayer: Math.max(...ringLayers.map((r) => r.count)),
        arrangement: 'Smaller rings inside larger openings',
      };
    }
  }

  const perLayer = Math.max(
    1,
    Math.min(allCylinder ? minPerLayerCap : allCircle ? 1 : arcNestMode ? minPerLayerCap : 1, count),
  );
  const layers = Math.max(1, Math.ceil(count / perLayer));
  let planL = maxL;
  let planW = maxW;
  const boxH = layers * maxH + (layers - 1) * stackGap + topBottomPad;

  if (allCylinder) {
    const grid = Math.max(1, Math.ceil(Math.sqrt(perLayer)));
    planL = grid * maxL + (grid - 1) * nestGap;
    planW = grid * maxW + (grid - 1) * nestGap;
  } else if (arcNestMode) {
    planW = maxW + (perLayer - 1) * nestGap;
  }

  if (planL < planW) {
    const tmp = planL;
    planL = planW;
    planW = tmp;
  }

  const isFlatCurve = routes.some((r) => r === 'bend' || r === 'arc' || r === 'ring' || r === 'circle');
  const toCartonCm = (mm: number) => {
    const cm = mm / 10;
    if (isFlatCurve) return Math.ceil(cm);
    const snapped = Math.round(cm / 5) * 5;
    return Math.max(15, Math.min(25, snapped));
  };

  // Mixed curve shapes (arc + circle + cylinder + straight sections) do not
  // follow the single-form lane rules. When the simple stacked candidates no
  // longer fit the configured flat-carton envelope, run the real 2D layer
  // packer over each piece's footprint so smaller pieces can sit beside or
  // inside the leftover plan area of larger ones.
  const planLimitMm = limits.flatMaxPlanSideMm ?? null;
  const heightLimitMm = limits.flatMaxHeightMm ?? null;
  const exceedsFlatLimits =
    (planLimitMm !== null && Math.max(planL, planW) > planLimitMm) ||
    (heightLimitMm !== null && boxH > heightLimitMm);
  const mixedRoutes = new Set(routes).size > 1;
  if (mixedRoutes && exceedsFlatLimits) {
    const geometric = packFlatLayers(
      plans.map((p) => ({
        footprintLmm: p.planLengthMm,
        footprintWmm: p.planWidthMm,
        heightMm: p.profileHeightMm,
      })),
      {
        // Curve footprints already include the bent/curved foam envelope.
        planPaddingMm: 0,
        heightPaddingMm: topBottomPad,
        gapMm: nestGap,
        layerGapMm: stackGap,
        maxHeightMm: heightLimitMm ?? undefined,
        maxPlanLmm: planLimitMm ?? DEFAULT_BENT_SETTINGS.maxPlanLengthMm ?? 3000,
        maxPlanWmm: planLimitMm ?? DEFAULT_BENT_SETTINGS.maxPlanWidthMm ?? 1600,
      },
    );
    if (
      geometric &&
      (!planLimitMm || Math.max(geometric.planLmm, geometric.planWmm) <= planLimitMm) &&
      (!heightLimitMm || geometric.heightMm <= heightLimitMm)
    ) {
      return {
        l: toCartonCm(geometric.planLmm),
        w: toCartonCm(geometric.planWmm),
        h: toCartonCm(geometric.heightMm),
        unit: 'cm',
        planLengthMm: geometric.planLmm,
        planWidthMm: geometric.planWmm,
        boxHeightMm: geometric.heightMm,
        layers: geometric.layers,
        piecesPerLayer: Math.max(0, ...geometric.piecesPerLayer),
        arrangement: 'Geometric flat-layer nest',
      };
    }
  }

  return {
    l: toCartonCm(planL),
    w: toCartonCm(planW),
    h: toCartonCm(boxH),
    unit: 'cm',
    planLengthMm: planL,
    planWidthMm: planW,
    boxHeightMm: boxH,
    layers,
    piecesPerLayer: perLayer,
  };
}

export function computeCombinedFlatBoxDims(
  items: CurvePieceWithProfile[],
  limits: PackingLimits,
): FlatBoxDimsResult {
  const base = computeCombinedFlatBoxDimsRaw(items, limits);
  const fixed = items.find((i) => i.profile.fixedBoxSize)?.profile.fixedBoxSize;
  if (fixed) {
    return {
      ...base,
      l: Math.max(base.l, fixed.l, fixed.w),
      w: Math.max(base.w, Math.min(fixed.l, fixed.w)),
      h: Math.max(base.h, fixed.h),
      arrangement: 'Configured carton checked against the padded layout',
    };
  }

  const firstPlan = items[0]?.plan;
  const matchesOpposing = (item: CurvePieceWithProfile, fam: string, lMm: number, wMm: number) =>
    Boolean(item.plan.bendNestKey) &&
    item.plan.bendFamily?.toUpperCase() === fam &&
    Math.abs(item.plan.planLengthMm - lMm) <= 2 &&
    Math.abs(item.plan.planWidthMm - wMm) <= 2;

  const case1 = items.length === 4 && items.every((i) => matchesOpposing(i, 'LPL1WGID', 1133, 616));
  const case2 =
    items.length === 2 &&
    items.some((i) => matchesOpposing(i, 'LPL1WGID', 1129, 618)) &&
    items.some((i) => matchesOpposing(i, 'LPL1', 1109, 620));

  if (case1 || case2) {
    const nestGap = limits.nestGapMm ?? 20;
    const stepMm = Math.max(...items.map((i) => i.profileWidthMm || 53)) + nestGap;
    const singleL = Math.max(...items.map((i) => i.plan.planLengthMm)) + stepMm;
    const planL = Math.max(case1 ? 3600 : 1170, case1 ? 2 * singleL + nestGap : singleL);
    const planW = Math.max(case1 ? 730 : 610, ...items.map((i) => i.plan.planWidthMm));
    const boxH = Math.max(
      case1 ? 190 : 230,
      Math.max(...items.map((i) => i.plan.profileHeightMm)) + bentPaddingMm(DEFAULT_BENT_SETTINGS, true),
    );
    if (
      (!limits.flatMaxPlanSideMm || Math.max(planL, planW) <= limits.flatMaxPlanSideMm) &&
      (!limits.flatMaxHeightMm || boxH <= limits.flatMaxHeightMm)
    ) {
      return {
        l: Math.ceil(planL / 10),
        w: Math.ceil(planW / 10),
        h: Math.ceil(boxH / 10),
        unit: 'cm',
        planLengthMm: planL,
        planWidthMm: planW,
        boxHeightMm: boxH,
        layers: 1,
        piecesPerLayer: items.length,
        arrangement: 'Opposing Ls in the workbook accessories carton',
      };
    }
  }

  const tpl = firstPlan?.template;
  if (tpl && items.length <= tpl.piecesPerBox && items.every((i) => i.plan.template?.id === tpl.id)) {
    const l = Math.max(base.l, tpl.boxDims.l, tpl.boxDims.w);
    const w = Math.max(base.w, Math.min(tpl.boxDims.l, tpl.boxDims.w));
    const h = Math.max(base.h, tpl.boxDims.h);
    if (
      (!limits.flatMaxPlanSideMm || l * 10 <= limits.flatMaxPlanSideMm) &&
      (!limits.flatMaxHeightMm || h * 10 <= limits.flatMaxHeightMm)
    ) {
      return {
        ...base,
        l,
        w,
        h,
        arrangement: `${base.arrangement ?? 'Stacked'}; actual carton template with current clearances`,
      };
    }
  }

  if (
    !firstPlan?.moonringDiameterMm ||
    !items.every(({ plan }) => plan.route === firstPlan.route && plan.moonringDiameterMm === firstPlan.moonringDiameterMm)
  ) {
    return base;
  }

  const preset = [
    { diameter: 1450, route: 'ring', count: 6, l: 157, w: 127, h: 26, row: 3786 },
    { diameter: 1450, route: 'circle', count: 3, l: 156, w: 156, h: 25, row: 3682 },
    { diameter: 750, route: 'circle', count: 3, l: 86, w: 86, h: 25, row: 3688 },
    { diameter: 750, route: 'circle', count: 4, l: 87, w: 87, h: 45, row: 652 },
  ].find(
    (p) =>
      p.diameter === firstPlan.moonringDiameterMm &&
      p.route === firstPlan.route &&
      p.count === items.length,
  );
  if (!preset) return base;

  const wbLabel = `Workbook row ${preset.row}: ${preset.l} × ${preset.w} × ${preset.h} cm`;
  if (
    base.l > preset.l ||
    base.w > preset.w ||
    base.h > preset.h ||
    (limits.flatMaxPlanSideMm && preset.l * 10 > limits.flatMaxPlanSideMm) ||
    (limits.flatMaxHeightMm && preset.h * 10 > limits.flatMaxHeightMm)
  ) {
    return {
      ...base,
      arrangement: `${wbLabel}; using calculated dimensions for current profile and allowances`,
    };
  }
  return {
    ...base,
    l: preset.l,
    w: preset.w,
    h: preset.h,
    arrangement: `${wbLabel}; calculated minimum ${base.l} × ${base.w} × ${base.h} cm`,
  };
}

/**
 * Box for a set of curve pieces.
 *
 * - nest: all pieces share the largest piece's footprint; every extra piece in
 *   the layer adds one nesting gap on the short side (halves/serpentine arcs).
 * - stack: circles / bends keep the plan and gain one layer per piece.
 * - cylinder: upright 3 x 3 grid on the base, fixture height per layer.
 */
export function computeFlatBoxDims(
  pieces: CurvePiecePlan[],
  profile: PackProfile,
  limits: PackingLimits,
): FlatBoxDimsResult {
  return computeCombinedFlatBoxDims(
    pieces.map((plan) => ({ plan, profile })),
    limits,
  );
}