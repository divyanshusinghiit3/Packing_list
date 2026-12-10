import { describe, it, expect } from 'vitest';
import type { Drawing, SectionCell } from '../types';
import type { ProductMasterEntry } from '../productMaster';
import type { PackingRule } from '../packingRules';
import { DEFAULT_PACKING_LIMITS } from '../limits';
import {
  classifyCellPacking,
  computeCurvePiecePlan,
  computeFlatBoxDims,
  derivePackProfile,
  findPackagingSeed,
} from '../packProfile';

const product = {
  id: 'p-curve',
  name: 'CURVE',
  widthMm: 53,
  heightMm: 58,
  packFactor: 1,
  kgPerNominalMetre: 1,
} as ProductMasterEntry;

function makeDrawing(overrides: Partial<Drawing> = {}): Drawing {
  return {
    id: 'd-1',
    drawingNo: 'D-1',
    productCode: 'PROFILE',
    productName: 'PROFILE',
    rev: 'A',
    type: 'T1',
    leadCode: '',
    client: '',
    date: '',
    qty: 1,
    sectionsCount: 1,
    areas: [],
    locations: [],
    height: 58,
    overallLengths: [],
    rcpLengths: [],
    endCapSize: null,
    isRing: false,
    amendmentNote: '',
    revisionHistory: [],
    warnings: [],
    fieldConfidence: {},
    pageNumbers: [1],
    merged: false,
    ...overrides,
  } as Drawing;
}

function makeCell(overrides: Partial<SectionCell> = {}): SectionCell {
  return {
    id: 'c-1',
    drawingId: 'd-1',
    label: 'S1',
    length: 1000,
    parts: [],
    partsNote: '',
    totalQty: 1,
    remainingQty: 0,
    height: 58,
    confidence: 'high',
    shape: 'straight',
    ...overrides,
  };
}

describe('packaging profiles', () => {
  it('longest seed keyword wins (MOONRING is not generic RING)', () => {
    expect(findPackagingSeed(['MOONRING'])?.id).toBe('pk-moonring');
    expect(findPackagingSeed(['RING'])?.id).toBe('pk-ring');
    expect(findPackagingSeed(['LPL1M-S-31580'])?.id).toBe('pk-lpl1m');
  });

  it('ARCR arcs hang in a long box instead of a flat nested box', () => {
    const drawing = makeDrawing({ productName: 'ARCR-S-3260', productCode: 'ARCR' });
    const cell = makeCell({ shape: 'curved', radius: 2000, arcLength: 3260 });
    const profile = derivePackProfile({ drawing, product, cells: [cell] });
    expect(profile.form).toBe('arc');
    expect(profile.orientation).toBe('hang');
    expect(classifyCellPacking(cell, drawing, profile)).toBe('straight');
  });

  it('LPL1M serpentine packs 5 per layer, 2 layers, webbing the short side', () => {
    const drawing = makeDrawing({ productName: 'LPL1M-S-31580', sectionsCount: 3 });
    const cells = [
      makeCell({ id: 'c-1', shape: 'curved', radius: 600, arcLength: 800 }),
      makeCell({ id: 'c-2', shape: 'curved', radius: 900, arcLength: 900 }),
      makeCell({ id: 'c-3', shape: 'curved', radius: 1225, arcLength: 1000 }),
    ];
    const profile = derivePackProfile({ drawing, product, cells });
    expect(profile.form).toBe('arc');
    expect(profile.orientation).toBe('flat');
    expect(profile.stacking).toBe('nest');

    const plans = cells.map((c) =>
      computeCurvePiecePlan(c, drawing, product, profile, DEFAULT_PACKING_LIMITS, cells),
    );
    expect(plans.every((p) => p.route === 'arc')).toBe(true);

    const nine = Array.from({ length: 9 }, (_, i) => plans[i % plans.length]!);
    const dims = computeFlatBoxDims(nine, profile, DEFAULT_PACKING_LIMITS);
    expect(dims.piecesPerLayer).toBe(5);
    expect(dims.layers).toBe(2);

    const maxW = Math.max(...nine.map((p) => p.planWidthMm));
    expect(dims.planWidthMm).toBe(maxW + 4 * DEFAULT_PACKING_LIMITS.nestGapMm);
    expect(dims.boxHeightMm).toBe(2 * 58 + 40 + 100);
  });

  it('MOONFULL / MOONRING circles and rings route to flat plans', () => {
    const circleDrawing = makeDrawing({ productName: 'MOONFULL-900', diameter: 900 });
    const circleCell = makeCell({ shape: 'curved', radius: 450, arcLength: 2827 });
    const circleProfile = derivePackProfile({ drawing: circleDrawing, product, cells: [circleCell] });
    expect(circleProfile.form).toBe('circle');
    const circlePlan = computeCurvePiecePlan(
      circleCell,
      circleDrawing,
      product,
      circleProfile,
      DEFAULT_PACKING_LIMITS,
      [circleCell],
    );
    expect(circlePlan.route).toBe('circle');
    expect(circlePlan.planLengthMm).toBe(1000);

    const ringDrawing = makeDrawing({
      productName: 'MOONRING-1450',
      isRing: true,
      sectionsCount: 2,
      diameter: 1450,
    });
    const ringCell = makeCell({ shape: 'ring', radius: 725, arcLength: 2278, angle: 180 });
    const ringProfile = derivePackProfile({ drawing: ringDrawing, product, cells: [ringCell] });
    expect(ringProfile.form).toBe('ring');
    expect(classifyCellPacking(ringCell, ringDrawing, ringProfile)).toBe('ring');
  });

  it('TINCAN cylinders stand upright in a 3 x 3 grid', () => {
    const drawing = makeDrawing({ productName: 'TINCAN-114' });
    const cell = makeCell({ shape: 'straight', length: 200 });
    const tinProduct = { ...product, widthMm: 114, heightMm: 200 } as ProductMasterEntry;
    const profile = derivePackProfile({ drawing, product: tinProduct, cells: [cell] });
    expect(profile.form).toBe('cylinder');

    const plan = computeCurvePiecePlan(
      cell,
      drawing,
      tinProduct,
      profile,
      DEFAULT_PACKING_LIMITS,
      [cell],
    );
    expect(plan.route).toBe('cylinder');

    const nine = Array.from({ length: 9 }, () => plan);
    const dims = computeFlatBoxDims(nine, profile, DEFAULT_PACKING_LIMITS);
    expect(dims.piecesPerLayer).toBe(9);
    expect(dims.layers).toBe(1);
    expect(dims.planLengthMm).toBe(3 * (114 + 40) + 2 * DEFAULT_PACKING_LIMITS.nestGapMm);
  });

  it('family rule overlays form, pieces per layer and layers', () => {
    const drawing = makeDrawing({ productName: 'CUSTOM' });
    const cell = makeCell({ shape: 'curved', radius: 500, arcLength: 785 });
    const rule = {
      family: 'CUSTOM',
      pcsPerBox: 8,
      boxWidth: 25,
      boxHeight: 25,
      margin: 10,
      keepSectionsTogether: true,
      driversInBox: true,
      fixedBoxSize: null,
      singleSectionPcsPerBox: null,
      packForm: 'circle',
      piecesPerLayer: 2,
      maxLayers: 4,
    } as PackingRule;
    const profile = derivePackProfile({ drawing, product, rule, cells: [cell] });
    expect(profile.form).toBe('circle');
    expect(profile.piecesPerLayer).toBe(2);
    expect(profile.maxLayers).toBe(4);
    expect(profile.source).toBe('rule');
  });
});
