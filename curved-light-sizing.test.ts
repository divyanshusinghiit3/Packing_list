import { describe, it, expect } from 'vitest';
import type { Drawing, SectionCell } from '../src/model/types';
import type { ProductMasterEntry } from '../src/model/productMaster';
import { DEFAULT_PACKING_LIMITS } from '../src/model/limits';
import {
  classifyCellPacking,
  computeCombinedFlatBoxDims,
  computeCurvePiecePlan,
  computeFlatBoxDims,
  derivePackProfile,
  type CurvePiecePlan,
  type PackProfile,
} from '../src/model/packProfile';
import { computeAutoPack } from '../src/model/autopack';
import { SEED_PACKING_RULES } from '../src/model/packingRules';
import { INITIAL_PRODUCT_MASTER } from '../src/model/productMaster';
import { validateBox } from '../src/model/boxValidation';

const curveProduct = {
  id: 'p-curve',
  name: 'CURVE',
  widthMm: 35,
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

function planFor(
  drawing: Drawing,
  cell: SectionCell,
  cells: SectionCell[],
  product: ProductMasterEntry | null = curveProduct,
) {
  const profile = derivePackProfile({ drawing, product, cells });
  const plan = computeCurvePiecePlan(
    cell,
    drawing,
    product,
    profile,
    DEFAULT_PACKING_LIMITS,
    cells,
  );
  return { profile, plan };
}

describe('curved light box sizing', () => {
  it('treats a closed one-section ring as a flat stacked circle, not a nested half ring', () => {
    const drawing = makeDrawing({
      productName: 'MOONRING-1450',
      isRing: true,
      sectionsCount: 1,
      diameter: 1450,
    });
    const cell = makeCell({ shape: 'ring', radius: 725, arcLength: 4555, angle: 360 });
    const { profile, plan } = planFor(drawing, cell, [cell]);

    expect(profile.form).toBe('circle');
    expect(profile.piecesPerLayer).toBe(1);
    expect(classifyCellPacking(cell, drawing, profile)).toBe('circle');
    expect(plan.route).toBe('circle');
    expect(plan.planLengthMm).toBe(1550);
    expect(plan.planWidthMm).toBe(1550);

    const dims = computeFlatBoxDims([plan, plan, plan], profile, DEFAULT_PACKING_LIMITS);
    expect(dims.piecesPerLayer).toBe(1);
    expect(dims.layers).toBe(3);
    expect(dims.planLengthMm).toBe(1550);
    expect(dims.planWidthMm).toBe(1550);
    // 3 x 58 + 2 x 40 gap + 2 x 50 foam = 354 mm
    expect(dims.boxHeightMm).toBe(354);
  });

  it('nests split ring halves without inventing a 2.4 m long box', () => {
    const drawing = makeDrawing({
      productName: 'MOONRING-1450',
      isRing: true,
      sectionsCount: 2,
      diameter: 1450,
    });
    const c1 = makeCell({ shape: 'ring', radius: 725, arcLength: 2278, angle: 180 });
    const c2 = makeCell({ id: 'c-2', label: 'S2', shape: 'ring', radius: 725, arcLength: 2278, angle: 180 });
    const { profile, plan } = planFor(drawing, c1, [c1, c2]);

    expect(profile.form).toBe('ring');
    expect(classifyCellPacking(c1, drawing, profile)).toBe('ring');
    expect(plan.planLengthMm).toBe(1550);
    expect(plan.planWidthMm).toBe(825);

    const six = Array.from({ length: 6 }, (_, i) => (i % 2 === 0 ? plan : plan));
    const dims = computeFlatBoxDims(six, profile, DEFAULT_PACKING_LIMITS);
    expect(dims.piecesPerLayer).toBe(3);
    expect(dims.layers).toBe(2);
    expect(dims.planLengthMm).toBe(1550);
    expect(dims.planWidthMm).toBe(865);
  });

  it('derives the radius from the arc length when the drawing omits R and diameter', () => {
    const drawing = makeDrawing({
      productName: 'MOONRING',
      isRing: true,
      sectionsCount: 2,
    });
    const c1 = makeCell({ shape: 'ring', length: 2278, angle: 180 });
    const c2 = makeCell({ id: 'c-2', label: 'S2', shape: 'ring', length: 2278, angle: 180 });
    const { profile, plan } = planFor(drawing, c1, [c1, c2]);

    expect(plan.route).toBe('ring');
    expect(plan.planLengthMm).toBe(1550);
    expect(plan.planWidthMm).toBe(825);

    const six = Array.from({ length: 6 }, () => plan);
    const dims = computeFlatBoxDims(six, profile, DEFAULT_PACKING_LIMITS);
    expect(dims.planLengthMm).toBe(1550);
    expect(dims.planWidthMm).toBe(865);
  });

  it('treats a full ring length as a developed circumference when no diameter is printed', () => {
    const drawing = makeDrawing({
      productName: 'MOONRING',
      isRing: true,
      sectionsCount: 1,
    });
    const cell = makeCell({ shape: 'ring', length: 4555, angle: 360 });
    const { profile, plan } = planFor(drawing, cell, [cell]);

    expect(profile.form).toBe('circle');
    expect(plan.route).toBe('circle');
    expect(plan.planLengthMm).toBe(1550);
    expect(plan.planWidthMm).toBe(1550);
  });

  it('uses the drawing height as the stacked layer thickness, not a diameter stored in heightMm', () => {
    const drawing = makeDrawing({
      productName: 'MOONFULL-S-ø340mm',
      diameter: 340,
      height: 80,
      sectionsCount: 1,
    });
    const cell = makeCell({ shape: 'ring', length: 340, height: 80 });
    const { profile, plan } = planFor(drawing, cell, [cell]);

    expect(profile.form).toBe('circle');
    expect(plan.planLengthMm).toBe(440);
    expect(plan.profileHeightMm).toBe(80);

    const dims = computeFlatBoxDims([plan, plan], profile, DEFAULT_PACKING_LIMITS);
    expect(dims.layers).toBe(2);
    // 2 x 80 + 40 gap + 100 foam = 300 mm
    expect(dims.boxHeightMm).toBe(300);
  });

  it('keeps cylinders upright in a 3 x 3 grid with the fixture height per layer', () => {
    const drawing = makeDrawing({ productName: 'TINCAN-114', sectionsCount: 1 });
    const cell = makeCell({ shape: 'straight', length: 200, height: 200 });
    const tinProduct = { ...curveProduct, widthMm: 114, heightMm: 200 } as ProductMasterEntry;
    const { profile, plan } = planFor(drawing, cell, [cell], tinProduct);

    expect(profile.form).toBe('cylinder');
    expect(plan.route).toBe('cylinder');
    expect(plan.planLengthMm).toBe(154);
    expect(plan.profileHeightMm).toBe(200);

    const nine = Array.from({ length: 9 }, () => plan);
    const dims = computeFlatBoxDims(nine, profile, DEFAULT_PACKING_LIMITS);
    expect(dims.piecesPerLayer).toBe(9);
    expect(dims.layers).toBe(1);
    expect(dims.planLengthMm).toBe(3 * 154 + 2 * DEFAULT_PACKING_LIMITS.nestGapMm);
    expect(dims.boxHeightMm).toBe(200 + 100);
  });

  it('sizes a straight section in a mixed drawing as a long piece, not a two-arm bend', () => {
    const drawing = makeDrawing({ productName: 'LPLR1CT', sectionsCount: 2 });
    const straight = makeCell({ shape: 'straight', length: 1200 });
    const arc = makeCell({ id: 'c-2', label: 'S2', shape: 'curved', radius: 500, arcLength: 785 });
    const lplrProduct = { ...curveProduct, widthMm: 53, heightMm: 58 } as ProductMasterEntry;
    const { profile, plan } = planFor(drawing, straight, [straight, arc], lplrProduct);

    expect(profile.form).toBe('bend');
    expect(plan.route).toBe('straight');
    expect(plan.planLengthMm).toBe(1300);
    // 53 mm profile + 40 mm total outer foam (20 mm each side) = 93 mm.
    expect(plan.planWidthMm).toBe(93);
  });

  it('nests four half rings from mixed drawings in one 155 x 87 x 26 box', () => {
    const drawing = makeDrawing({
      productName: 'MOONRING-1450',
      productCode: 'MOONRING-1450',
      isRing: true,
      sectionsCount: 2,
      diameter: 1450,
    });
    const c1 = makeCell({ shape: 'ring', radius: 725, arcLength: 2278, angle: 180 });
    const c2 = makeCell({ id: 'c-2', label: 'S2', shape: 'ring', radius: 725, arcLength: 2278, angle: 180 });
    const { profile, plan } = planFor(drawing, c1, [c1, c2]);
    const combined = computeCombinedFlatBoxDims(
      Array.from({ length: 4 }, () => ({ plan, profile })),
      DEFAULT_PACKING_LIMITS,
    );

    expect(combined).toMatchObject({
      l: 155,
      w: 87,
      h: 26,
      piecesPerLayer: 3,
      layers: 2,
    });
  });

  it('keeps ARCR arcs in a long box while LPL1M arcs nest flat', () => {
    const arcDrawing = makeDrawing({ productName: 'ARCR-S-3260', sectionsCount: 1 });
    const arcCell = makeCell({ shape: 'curved', radius: 2000, arcLength: 3260 });
    const arc = planFor(arcDrawing, arcCell, [arcCell]);
    expect(arc.profile.form).toBe('arc');
    expect(arc.profile.orientation).toBe('hang');
    expect(arc.plan.route).toBe('straight');
    expect(arc.plan.planLengthMm).toBe(3360);

    const serpentineDrawing = makeDrawing({ productName: 'LPL1M-S-31580', sectionsCount: 3 });
    const cells = [
      makeCell({ id: 'c-1', shape: 'curved', radius: 600, arcLength: 800 }),
      makeCell({ id: 'c-2', shape: 'curved', radius: 900, arcLength: 900 }),
      makeCell({ id: 'c-3', shape: 'curved', radius: 1225, arcLength: 1000 }),
    ];
    const serpentine = planFor(serpentineDrawing, cells[0]!, cells);
    expect(serpentine.profile.form).toBe('arc');
    expect(serpentine.profile.orientation).toBe('flat');
    expect(serpentine.plan.route).toBe('arc');
    const dims = computeFlatBoxDims(
      Array.from({ length: 9 }, () => serpentine.plan),
      serpentine.profile,
      DEFAULT_PACKING_LIMITS,
    );
    expect(dims.piecesPerLayer).toBe(5);
    expect(dims.layers).toBe(2);
  });

  it('packs mixed flat shapes by real footprint when simple layers exceed the flat envelope', () => {
    const profile = {
      form: 'circle',
      stacking: 'stack',
      piecesPerLayer: 1,
    } as unknown as PackProfile;
    const makePlan = (route: CurvePiecePlan['route']): CurvePiecePlan => ({
      planLengthMm: 440,
      planWidthMm: 440,
      weightKg: 1,
      developedMm: 0,
      profileHeightMm: 58,
      route,
    });
    const entries = (['circle', 'arc', 'ring', 'cylinder'] as const).map((route) => ({
      plan: makePlan(route),
      profile,
    }));

    const dims = computeCombinedFlatBoxDims(entries, {
      ...DEFAULT_PACKING_LIMITS,
      flatMaxPlanSideMm: 1200,
      flatMaxHeightMm: 320,
    });

    // One shape per layer would be 4 x 58 + 3 x 40 + 100 = 452 mm high, over
    // the 320 mm flat limit. Four 440 mm footprints nest 2 x 2 in one layer.
    expect(dims).toMatchObject({ l: 90, w: 90, h: 16, layers: 1 });
    expect(dims.arrangement).toContain('Geometric');
  });
});

describe('curved light auto-pack end to end', () => {
  it('fits six identical bends from ONE drawing despite a standard four-piece linear carton rule', () => {
    const drawing = makeDrawing({ productName: 'SPT50', qty: 6 });
    const cell = makeCell({ shape: 'bent', length: 1200, arms: [700, 500], angle: 90,
      totalQty: 6, remainingQty: 6 });
    const options = { drawings: [drawing], cells: [cell], existingBoxes: [], rules: SEED_PACKING_RULES,
      productMaster: INITIAL_PRODUCT_MASTER, mergeLeftovers: false };
    const result = computeAutoPack(options);
    expect(result.verification.errors).toEqual([]);
    expect(result.boxesToCreate).toHaveLength(1);
    expect(result.boxesToCreate[0]!.lines[0]!.qty).toBe(6);
    const limited = computeAutoPack({ ...options, limits: { ...DEFAULT_PACKING_LIMITS, flatMaxPieces: 2 } });
    expect(limited.boxesToCreate.map(b => b.lines[0]!.qty)).toEqual([2, 2, 2]);
  });

  it('reverses a pair of right-angle sections with a full width plus clearance between return arms', () => {
    const drawing = makeDrawing();
    const cell = makeCell({ shape: 'bent', arms: [600, 400], angle: 90,
      startConnector: false, endConnector: false });
    const { plan, profile } = planFor(drawing, cell, [cell]);
    const dims = computeCombinedFlatBoxDims(Array(2).fill({ plan, profile, profileWidthMm: 35 }),
      { ...DEFAULT_PACKING_LIMITS, flatMaxHeightMm: 160 });
    // Padded single footprint 700 × 500; shift one return arm by 35 + 20.
    expect(dims).toMatchObject({ l: 70, w: 56, h: 16, layers: 1, planWidthMm: 555 });
    expect(dims.arrangement).toContain('180°');
  });

  it('fits a 750 ring inside a 1450 ring, but never treats a solid disc as an opening', () => {
    const entries = [1450, 750].map(diameter => {
      const drawing = makeDrawing({ isRing: true, diameter, productName: 'MOONRING' });
      const cell = makeCell({ shape: 'ring', angle: 360 });
      return planFor(drawing, cell, [cell]);
    });
    expect(computeCombinedFlatBoxDims(entries, DEFAULT_PACKING_LIMITS)).toMatchObject({
      l: 155, w: 155, h: 16, layers: 1,
    });
    const solid = { ...entries[0]!, plan: { ...entries[0]!.plan, ringInnerDiameterMm: undefined } };
    expect(computeCombinedFlatBoxDims([solid, entries[1]!], DEFAULT_PACKING_LIMITS).layers).toBe(2);
  });
  it('uses the 58 mm profile depth, not the 40 mm drawing field, for bend height', () => {
    // Screenshot case: a 443 x 408 mm bent fixture whose drawing prints 40 in
    // the height field. The carton is 45 x 41 x 16 cm (58 + 100 mm padding),
    // not 14 cm (40 + 100 mm).
    const drawing = makeDrawing({ productName: 'CURVE', sectionsCount: 1, height: 40 });
    const cell = makeCell({
      shape: 'bent',
      arms: [293, 258],
      angle: 90,
      startConnector: true,
      endConnector: true,
      height: 40,
    });
    const { profile, plan } = planFor(drawing, cell, [cell]);

    expect(profile.form).toBe('bend');
    expect(plan.route).toBe('bend');
    expect(plan.planLengthMm).toBe(443);
    expect(plan.planWidthMm).toBe(408);
    expect(plan.profileHeightMm).toBe(58);

    const dims = computeFlatBoxDims([plan], profile, DEFAULT_PACKING_LIMITS);
    expect({ l: dims.l, w: dims.w, h: dims.h }).toEqual({ l: 45, w: 41, h: 16 });
  });

  it.each([[308, 343], [343, 308]])('sizes the %i × %i mm bend consistently in either orientation', (a, b) => {
    const drawing = makeDrawing({ productName: 'CURVE', height: 40 });
    const product = { ...curveProduct, heightMm: 40 };
    const cell = makeCell({ shape: 'bent', arms: [a, b], length: a + b, angle: 90,
      startConnector: false, endConnector: false, height: 40 });
    const { profile, plan } = planFor(drawing, cell, [cell], product);
    const dims = computeFlatBoxDims([plan], profile, DEFAULT_PACKING_LIMITS);
    expect(dims).toMatchObject({ l: 45, w: 41, h: 16 });
    for (const geometryPacked of [true, false]) {
      const box = { id: 'box', name: 'Box', lines: [{ cellId: cell.id, qty: 1, areas: [] }], dims, geometryPacked };
      const validate = (width: number) => validateBox({ ...box, dims: { ...dims, w: width } },
        [cell], [drawing], DEFAULT_PACKING_LIMITS, [product]).errors.join(' ');
      expect(validate(41)).not.toContain('smaller than needed');
      expect(validate(30)).toContain('smaller than needed');
    }
  });

  it('combines two compatible curved boxes into one carton', () => {
    const makeRingDrawing = (id: string): Drawing =>
      makeDrawing({
        id,
        drawingNo: id.toUpperCase(),
        productName: 'MOONRING',
        productCode: 'MOONRING-1450',
        isRing: true,
        sectionsCount: 1,
        diameter: 1450,
        qty: 1,
      });
    const d1 = makeRingDrawing('d-a');
    const d2 = makeRingDrawing('d-b');
    const cells: SectionCell[] = [
      makeCell({
        id: 'a-1',
        drawingId: d1.id,
        shape: 'ring',
        radius: 725,
        arcLength: 4555,
        angle: 360,
        totalQty: 1,
        remainingQty: 1,
      }),
      makeCell({
        id: 'b-1',
        drawingId: d2.id,
        shape: 'ring',
        radius: 725,
        arcLength: 4555,
        angle: 360,
        totalQty: 1,
        remainingQty: 1,
      }),
    ];

    const res = computeAutoPack({
      drawings: [d1, d2],
      cells,
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      productMaster: INITIAL_PRODUCT_MASTER,
      limits: DEFAULT_PACKING_LIMITS,
    });

    expect(res.verification.passed).toBe(true);
    expect(res.boxesToCreate).toHaveLength(1);
    const box = res.boxesToCreate[0]!;
    expect(box.boxType).toBe('flat');
    const drawingIds = new Set(box.lines.map((l) => cells.find((c) => c.id === l.cellId)?.drawingId));
    expect(drawingIds).toEqual(new Set([d1.id, d2.id]));
  });

  it('combines half-ring lights from two drawings into one nested box', () => {
    const makeRingDrawing = (id: string): Drawing =>
      makeDrawing({
        id,
        drawingNo: id.toUpperCase(),
        productName: 'MOONRING',
        productCode: 'MOONRING-1450',
        isRing: true,
        sectionsCount: 2,
        diameter: 1450,
        qty: 1,
      });
    const d1 = makeRingDrawing('d-a');
    const d2 = makeRingDrawing('d-b');
    const makeHalf = (id: string, drawingId: string, label: string): SectionCell =>
      makeCell({
        id,
        drawingId,
        label,
        shape: 'ring',
        radius: 725,
        arcLength: 2278,
        angle: 180,
        totalQty: 1,
        remainingQty: 1,
      });
    const cells = [
      makeHalf('a-1', d1.id, 'S1'),
      makeHalf('a-2', d1.id, 'S2'),
      makeHalf('b-1', d2.id, 'S1'),
      makeHalf('b-2', d2.id, 'S2'),
    ];

    const res = computeAutoPack({
      drawings: [d1, d2],
      cells,
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      productMaster: INITIAL_PRODUCT_MASTER,
      limits: DEFAULT_PACKING_LIMITS,
    });

    expect(res.verification.passed).toBe(true);
    expect(res.boxesToCreate).toHaveLength(1);
    const box = res.boxesToCreate[0]!;
    expect(box.boxType).toBe('flat');
    expect(box.dims).toEqual({ l: 155, w: 87, h: 26, unit: 'cm' });
    const drawingIds = new Set(box.lines.map((l) => cells.find((c) => c.id === l.cellId)?.drawingId));
    expect(drawingIds).toEqual(new Set([d1.id, d2.id]));
  });

  it('combines 90-degree bent lights from two drawings into one box', () => {
    const makeBentDrawing = (id: string): Drawing =>
      makeDrawing({
        id,
        drawingNo: id.toUpperCase(),
        productName: 'SPT50',
        productCode: '6600-SPT50-90DEG',
        sectionsCount: 1,
        height: 70,
        qty: 3,
      });
    const makeBentCell = (id: string, drawingId: string): SectionCell =>
      makeCell({
        id,
        drawingId,
        label: 'S1',
        shape: 'bent',
        length: 1200,
        parts: [
          { ecNumber: 1, length: 700 },
          { ecNumber: 2, length: 500 },
        ],
        arms: [700, 500],
        angle: 90,
        height: 70,
        totalQty: 3,
        remainingQty: 3,
        startConnector: true,
        endConnector: true,
      });
    const d1 = makeBentDrawing('d-bent-a');
    const d2 = makeBentDrawing('d-bent-b');
    const cells = [makeBentCell('bent-a', d1.id), makeBentCell('bent-b', d2.id)];

    const res = computeAutoPack({
      drawings: [d1, d2],
      cells,
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      productMaster: INITIAL_PRODUCT_MASTER,
      limits: DEFAULT_PACKING_LIMITS,
    });

    expect(res.verification.passed).toBe(true);
    expect(res.boxesToCreate).toHaveLength(1);
    const box = res.boxesToCreate[0]!;
    expect(box.boxType).toBe('flat');
    expect(box.lines.reduce((sum, l) => sum + l.qty, 0)).toBe(6);
    const drawingIds = new Set(box.lines.map((l) => cells.find((c) => c.id === l.cellId)?.drawingId));
    expect(drawingIds).toEqual(new Set([d1.id, d2.id]));
  });

  it('auto-packs the 443 x 408 mm screenshot bend as 45 x 41 x 16 cm', () => {
    const drawing = makeDrawing({
      productName: 'CURVE',
      productCode: 'CURVE-443-408',
      sectionsCount: 1,
      height: 40,
      qty: 1,
    });
    const cell = makeCell({
      shape: 'bent',
      arms: [293, 258],
      angle: 90,
      startConnector: true,
      endConnector: true,
      height: 40,
      totalQty: 1,
      remainingQty: 1,
    });
    const res = computeAutoPack({
      drawings: [drawing],
      cells: [cell],
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      productMaster: INITIAL_PRODUCT_MASTER,
      limits: DEFAULT_PACKING_LIMITS,
    });

    expect(res.verification.passed).toBe(true);
    expect(res.boxesToCreate).toHaveLength(1);
    const box = res.boxesToCreate[0]!;
    expect(box.boxType).toBe('flat');
    // 443mm → 44.3cm → rounds to 44cm (nearest 10mm per spec), not 45cm
    expect(box.dims).toEqual({ l: 45, w: 41, h: 16, unit: 'cm' });
    expect(
      validateBox(box, [cell], [drawing], DEFAULT_PACKING_LIMITS, INITIAL_PRODUCT_MASTER).errors,
    ).toEqual([]);
  });

  it('auto-packs a full MOONRING as one flat stacked box', () => {
    const drawing = makeDrawing({
      productName: 'MOONRING',
      productCode: 'MOONRING-1450',
      isRing: true,
      sectionsCount: 1,
      diameter: 1450,
      qty: 3,
    });
    const cell = makeCell({
      shape: 'ring',
      radius: 725,
      arcLength: 4555,
      angle: 360,
      totalQty: 3,
      remainingQty: 3,
    });
    const res = computeAutoPack({
      drawings: [drawing],
      cells: [cell],
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      productMaster: INITIAL_PRODUCT_MASTER,
      limits: DEFAULT_PACKING_LIMITS,
    });

    expect(res.verification.passed).toBe(true);
    expect(res.boxesToCreate).toHaveLength(1);
    const box = res.boxesToCreate[0]!;
    expect(box.boxType).toBe('flat');
    expect(box.dims).toEqual({ l: 155, w: 155, h: 36, unit: 'cm' });
    expect(
      validateBox(
        box,
        [cell],
        [drawing],
        DEFAULT_PACKING_LIMITS,
        INITIAL_PRODUCT_MASTER,
      ).errors,
    ).toEqual([]);
  });

  it('auto-packs split MOONRING halves nested in one box', () => {
    const drawing = makeDrawing({
      productName: 'MOONRING',
      productCode: 'MOONRING-1450',
      isRing: true,
      sectionsCount: 2,
      diameter: 1450,
      qty: 3,
    });
    const c1 = makeCell({
      id: 'c-1',
      label: 'S1',
      shape: 'ring',
      radius: 725,
      arcLength: 2278,
      angle: 180,
      totalQty: 3,
      remainingQty: 3,
    });
    const c2 = makeCell({
      id: 'c-2',
      label: 'S2',
      shape: 'ring',
      radius: 725,
      arcLength: 2278,
      angle: 180,
      totalQty: 3,
      remainingQty: 3,
    });
    const res = computeAutoPack({
      drawings: [drawing],
      cells: [c1, c2],
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      productMaster: INITIAL_PRODUCT_MASTER,
      limits: DEFAULT_PACKING_LIMITS,
    });

    expect(res.verification.passed).toBe(true);
    expect(res.boxesToCreate).toHaveLength(1);
    const box = res.boxesToCreate[0]!;
    expect(box.boxType).toBe('flat');
    expect(box.dims).toEqual({ l: 157, w: 127, h: 26, unit: 'cm' }); // Workbook row 3786.
    expect(
      validateBox(
        box,
        [c1, c2],
        [drawing],
        DEFAULT_PACKING_LIMITS,
        INITIAL_PRODUCT_MASTER,
      ).errors,
    ).toEqual([]);
  });

  it('auto-packs MOONFULL 340 circles with the drawing height as layer thickness', () => {
    const drawing = makeDrawing({
      productName: 'MOONFULL-S-ø340mm',
      productCode: '6800-MOONFULL-S-ø340mm-930',
      sectionsCount: 1,
      diameter: 340,
      height: 80,
      qty: 2,
    });
    const cell = makeCell({
      shape: 'ring',
      length: 340,
      height: 80,
      totalQty: 2,
      remainingQty: 2,
    });
    const res = computeAutoPack({
      drawings: [drawing],
      cells: [cell],
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      productMaster: INITIAL_PRODUCT_MASTER,
      limits: DEFAULT_PACKING_LIMITS,
    });

    expect(res.verification.passed).toBe(true);
    expect(res.boxesToCreate).toHaveLength(1);
    const box = res.boxesToCreate[0]!;
    expect(box.dims).toEqual({ l: 44, w: 44, h: 30, unit: 'cm' });
    expect(
      validateBox(
        box,
        [cell],
        [drawing],
        DEFAULT_PACKING_LIMITS,
        INITIAL_PRODUCT_MASTER,
      ).errors,
    ).toEqual([]);
  });
});
