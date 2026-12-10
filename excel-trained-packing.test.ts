import { describe, it, expect } from 'vitest';
import { computeAutoPack } from '../src/model/autopack';
import { SEED_PACKING_RULES } from '../src/model/packingRules';
import {
  INITIAL_PRODUCT_MASTER,
  findProductInMaster,
} from '../src/model/productMaster';
import { calculatePieceWeightKg, calculatePackagingWeightKg } from '../src/model/stacking';
import {
  derivePackProfile,
  extractParsedDiameterMm,
  classifyCellPacking,
  computeCurvePiecePlan,
  computeCombinedFlatBoxDims,
} from '../src/model/packProfile';
import { isDownlightProduct } from '../src/config/profileCatalog';
import { validateBox } from '../src/model/boxValidation';
import { DEFAULT_PACKING_LIMITS } from '../src/model/limits';
import type { Drawing, SectionCell } from '../src/model/types';

it('uses job 1986 bent cartons with room for the current foam and profile', () => {
  function bend(family: string, arms: number[], heightMm: number) {
    const { drawing, cells } = makeStraightDrawing('bend', '1', family, 1, [arms[0]! + arms[1]!, 2000]);
    const product = { ...findProductInMaster(family, INITIAL_PRODUCT_MASTER)!, heightMm, widthMm: 42 };
    const cell: SectionCell = { ...cells[0]!, shape: 'bent', arms, angle: 90 };
    const drawingCells = [cell, cells[1]!];
    const profile = derivePackProfile({ drawing, product, cells: drawingCells });
    return { plan: computeCurvePiecePlan(cell, drawing, product, profile, DEFAULT_PACKING_LIMITS, drawingCells),
      profile, profileWidthMm: 42 };
  }
  const first = bend('LPL1WGID', [1033, 515], 102);
  expect(computeCombinedFlatBoxDims(Array(4).fill(first), DEFAULT_PACKING_LIMITS))
    .toMatchObject({ l: 360, w: 73, h: 21 });
  expect(computeCombinedFlatBoxDims([bend('LPL1WGID', [1029, 518], 102),
    bend('LPL1', [1009, 520], 32)], DEFAULT_PACKING_LIMITS))
    .toMatchObject({ l: 120, w: 62, h: 23 });
});

function makeStraightDrawing(
  id: string,
  drawingNo: string,
  productName: string,
  qty: number,
  sectionLengths: number[],
  opts: Partial<Drawing> = {},
): { drawing: Drawing; cells: SectionCell[] } {
  const drawing: Drawing = {
    id,
    drawingNo,
    productCode: `${drawingNo}-${productName}`,
    productName,
    type: 'SM',
    leadCode: 'LC-1',
    client: 'Test Client',
    date: '2026-12-01',
    qty,
    rev: 'A',
    sectionsCount: sectionLengths.length,
    areas: [{ name: 'F1', qty }],
    locations: Array.from({ length: qty }, (_, i) => ({
      id: `${id}-loc-${i + 1}`,
      type: 'SM',
      floor: '1F',
      zone: 'Z1',
      area: `A${i + 1}`,
      qty: 1,
      lightNo: String(i + 1),
      status: 'verified' as const,
    })),
    height: 60,
    overallLengths: sectionLengths,
    rcpLengths: [],
    endCapSize: 5,
    isRing: false,
    amendmentNote: '',
    revisionHistory: [],
    warnings: [],
    fieldConfidence: {},
    pageNumbers: [1],
    merged: false,
    ...opts,
  };

  const cells: SectionCell[] = sectionLengths.map((len, idx) => ({
    id: `${id}-c${idx + 1}`,
    drawingId: id,
    label: `S${idx + 1}`,
    length: Math.max(100, len - 10),
    parts: [],
    partsNote: '',
    totalQty: qty,
    remainingQty: qty,
    height: 60,
    confidence: 'high' as const,
    shape: 'straight' as const,
  }));

  return { drawing, cells };
}

describe('Excel-Trained Auto-Pack, Weight & Geometry Rules (_$Packing List -CURRENT.xlsx)', () => {
  it('resolves Sheet6 product weights and longest-match master keys without substring collisions', () => {
    const lpld = findProductInMaster('LPLD2.5-1800', INITIAL_PRODUCT_MASTER);
    expect(lpld).not.toBeNull();
    expect(lpld!.name.toUpperCase()).toContain('LPLD2.5');
    expect(lpld!.kgPerNominalMetre).toBe(3.2);

    const spt60 = findProductInMaster('SPT60_SURFACE_1200', INITIAL_PRODUCT_MASTER);
    expect(spt60).not.toBeNull();
    expect(`${spt60!.name} ${spt60!.webName || ''}`.toUpperCase()).toContain('SPT60');
    expect(spt60!.kgPerNominalMetre).toBe(2.7);

    const lpl1c = findProductInMaster('LPL1C-1500', INITIAL_PRODUCT_MASTER);
    expect(lpl1c).not.toBeNull();
    expect(lpl1c!.kgPerNominalMetre).toBe(3.0);

    // Fixed-unit downlight weight stays independent of extrusion length
    const dl1 = findProductInMaster('DL-00001-WF-12W', INITIAL_PRODUCT_MASTER);
    expect(dl1).not.toBeNull();
    const dl1W140 = calculatePieceWeightKg(140, dl1);
    const dl1W200 = calculatePieceWeightKg(200, dl1);
    expect(dl1W140).toBe(dl1W200);
    expect(dl1W140).toBeCloseTo(0.46, 2);

    const tincan = findProductInMaster('Tincan 114 Surface', INITIAL_PRODUCT_MASTER);
    expect(tincan).not.toBeNull();
    expect(calculatePieceWeightKg(200, tincan)).toBeCloseTo(1.36, 2);
  });

  it('packs odd-multiple 2-section lights by real geometry instead of the observed pcs/box cap', () => {
    // 6 lights x 2 sections = 12 pcs of LPLD2.5 (observed rule cap 3 pcs/box).
    // Geometry allows 3 lanes of 2 pieces per carton, so pcs/box must not force
    // four 3-pc boxes when two full cartons physically carry all 12 pieces.
    const { drawing, cells } = makeStraightDrawing('d-uob', '6722', 'LPLD2.5', 6, [1200, 1200]);
    const res = computeAutoPack({
      drawings: [drawing],
      cells,
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      productMaster: INITIAL_PRODUCT_MASTER,
      limits: DEFAULT_PACKING_LIMITS,
    });

    expect(res.verification.passed).toBe(true);
    expect(res.boxesToCreate).toHaveLength(2);
    expect(
      res.boxesToCreate.reduce((s, b) => s + b.lines.reduce((ls, l) => ls + l.qty, 0), 0),
    ).toBe(12);
    for (const box of res.boxesToCreate) {
      const pcs = box.lines.reduce((s, l) => s + l.qty, 0);
      // Two 25 x 25 cartons carry all 12 pieces; lanes fill greedily, so the
      // split is 7 + 5.
      expect(pcs).toBeGreaterThanOrEqual(5);
      expect(pcs).toBeLessThanOrEqual(7);
      expect(
        validateBox(box, cells, [drawing], DEFAULT_PACKING_LIMITS, INITIAL_PRODUCT_MASTER).errors,
      ).toEqual([]);
    }

    // Single 2-section light (totalPieces 2 <= 3) stays together in 1 box
    const single = makeStraightDrawing('d-uob1', '6722S', 'LPLD2.5', 1, [1200, 1200]);
    const singleRes = computeAutoPack({
      drawings: [single.drawing],
      cells: single.cells,
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      productMaster: INITIAL_PRODUCT_MASTER,
      limits: DEFAULT_PACKING_LIMITS,
    });
    expect(singleRes.boxesToCreate).toHaveLength(1);
    expect(singleRes.boxesToCreate[0]!.lines.reduce((s, l) => s + l.qty, 0)).toBe(2);
  });

  it('keeps one-section short lights in small cartons instead of splicing different lights end-to-end', () => {
    // Light Rod 80 travels four pieces per carton (5508: 4 pcs of 521 mm in a
    // 118 x 25 x 25 carton). The four lanes fit the 21 x 21 carton, so the box
    // follows the real lane stack. Different lights are never spliced into one
    // long lane.
    const lr80Run = makeStraightDrawing('d-lr80', '6401', 'LIGHT ROD 80', 12, [521]);
    const lr80Res = computeAutoPack({
      drawings: [lr80Run.drawing],
      cells: lr80Run.cells,
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      productMaster: INITIAL_PRODUCT_MASTER,
      limits: DEFAULT_PACKING_LIMITS,
    });
    expect(lr80Res.verification.passed).toBe(true);
    expect(lr80Res.boxesToCreate).toHaveLength(3);
    for (const box of lr80Res.boxesToCreate) {
      expect(box.lines.reduce((s, l) => s + l.qty, 0)).toBe(4);
      expect(box.dims).toMatchObject({ w: 21, h: 21 });
      expect(
        validateBox(
          box,
          lr80Run.cells,
          [lr80Run.drawing],
          DEFAULT_PACKING_LIMITS,
          INITIAL_PRODUCT_MASTER,
        ).errors,
      ).toEqual([]);
    }

    // 12 short 521 mm LPL1R pieces (35x55, pcs/box=6) pack end-to-end cleanly inside compact lanes
    const shortRun = makeStraightDrawing('d-lpl1r-short', '6403', 'LPL1R', 12, [521]);
    const shortRes = computeAutoPack({
      drawings: [shortRun.drawing],
      cells: shortRun.cells,
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      productMaster: INITIAL_PRODUCT_MASTER,
      limits: DEFAULT_PACKING_LIMITS,
    });

    expect(shortRes.verification.passed).toBe(true);
    expect(shortRes.boxesToCreate.length).toBeLessThanOrEqual(2);
    expect(
      shortRes.boxesToCreate.reduce((s, b) => s + b.lines.reduce((ls, l) => ls + l.qty, 0), 0),
    ).toBe(12);
    for (const box of shortRes.boxesToCreate) {
      expect(validateBox(box, shortRun.cells, [shortRun.drawing], DEFAULT_PACKING_LIMITS, INITIAL_PRODUCT_MASTER).errors).toEqual([]);
    }

    // Heterogeneous lengths [2400, 1100] x 6 = 12 pcs of LPL1SASY. Geometry
    // packs the long sections into their own lanes and pairs the short ones,
    // so one long carton carries all 12 pieces instead of splitting bands.
    const mixedLen = makeStraightDrawing('d-lpl1-mix', '6402', 'LPL1SASY', 6, [2400, 1100]);
    const mixedRes = computeAutoPack({
      drawings: [mixedLen.drawing],
      cells: mixedLen.cells,
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      productMaster: INITIAL_PRODUCT_MASTER,
      limits: DEFAULT_PACKING_LIMITS,
    });

    expect(mixedRes.verification.passed).toBe(true);
    // Smaller cartons carry fewer lanes, so the 12 pieces use two compact boxes
    // instead of one padded 25 x 25 carton.
    expect(mixedRes.boxesToCreate.length).toBeLessThanOrEqual(2);
    expect(
      mixedRes.boxesToCreate.reduce((s, b) => s + b.lines.reduce((ls, l) => ls + l.qty, 0), 0),
    ).toBe(12);
    const mixedBox = mixedRes.boxesToCreate.find((b) => (b.dims?.l ?? 0) >= 245);
    expect(mixedBox).toBeTruthy();
    for (const box of mixedRes.boxesToCreate) {
      expect(
        validateBox(
          box,
          mixedLen.cells,
          [mixedLen.drawing],
          DEFAULT_PACKING_LIMITS,
          INITIAL_PRODUCT_MASTER,
        ).errors,
      ).toEqual([]);
    }
  });

  it('sizes 4 LPL1SASY sections cleanly to the smallest fitting carton when partial (cap 8)', () => {
    const lf52 = makeStraightDrawing('d-lf52', '6199', 'LPL1SASY', 1, [2560, 2560, 2560, 2560], {
      qty: 4,
      sectionsCount: 1,
      overallLengths: [2560],
      endCapSize: null,
    });
    const res = computeAutoPack({
      drawings: [lf52.drawing],
      cells: lf52.cells,
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      productMaster: INITIAL_PRODUCT_MASTER,
      limits: DEFAULT_PACKING_LIMITS,
    });

    expect(res.boxesToCreate).toHaveLength(1);
    const box = res.boxesToCreate[0]!;
    // Four LPL1SASY sections fit the small 16 x 16 carton, so a partial pack
    // does not use the 25 x 25 standard.
    expect(box.dims?.w).toBe(16);
    expect(box.dims?.h).toBe(16);
    expect(box.dims?.l).toBeGreaterThanOrEqual(260);
    expect(box.lines.reduce((s, l) => s + l.qty, 0)).toBe(4);
    expect(validateBox(box, lf52.cells, [lf52.drawing], DEFAULT_PACKING_LIMITS, INITIAL_PRODUCT_MASTER).isValid).toBe(true);
  });

  it('consolidates only cross-family straight leftovers observed together in the real packing list', () => {
    // LPLD2.5 + LPLRT is a real manual pair (17 cartons observed); LPLD2.5 +
    // LPL1SASY never shares a carton in the packing list and must stay split.
    const d1 = makeStraightDrawing('d-cf1', '6501', 'LPLD2.5', 1, [1800]);
    const d2 = makeStraightDrawing('d-cf2', '6502', 'LPLRT', 1, [1750]);

    const unmerged = computeAutoPack({
      drawings: [d1.drawing, d2.drawing],
      cells: [...d1.cells, ...d2.cells],
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      productMaster: INITIAL_PRODUCT_MASTER,
      mergeLeftovers: false,
      limits: DEFAULT_PACKING_LIMITS,
    });
    expect(unmerged.boxesToCreate).toHaveLength(2);

    const merged = computeAutoPack({
      drawings: [d1.drawing, d2.drawing],
      cells: [...d1.cells, ...d2.cells],
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      productMaster: INITIAL_PRODUCT_MASTER,
      mergeLeftovers: true,
      limits: DEFAULT_PACKING_LIMITS,
    });
    expect(merged.verification.passed).toBe(true);
    expect(merged.boxesToCreate).toHaveLength(1);
    // LPLD2.5 (63 x 80) + LPLRT (97 x 83) stack in an L-shape inside the
    // 21 x 21 carton, so the pair is not padded up to 25 x 25.
    expect(merged.boxesToCreate[0]!.dims).toMatchObject({ w: 21, h: 21 });
    expect(merged.boxesToCreate[0]!.lines.reduce((s, l) => s + l.qty, 0)).toBe(2);
    expect(
      validateBox(merged.boxesToCreate[0]!, [...d1.cells, ...d2.cells], [d1.drawing, d2.drawing], DEFAULT_PACKING_LIMITS, INITIAL_PRODUCT_MASTER).errors,
    ).toEqual([]);
  });

  it('routes MOONFULL-S-ø340mm as a circle while keeping Moonfull 107/159 as downlights', () => {
    const circleDwg: Drawing = {
      id: 'd-mf340',
      drawingNo: '6800',
      productCode: '6800-MOONFULL-S-ø340mm-930',
      productName: 'MOONFULL-S-ø340mm',
      type: 'SM',
      leadCode: 'LC',
      client: 'Test',
      date: '2026-12-01',
      qty: 2,
      rev: 'A',
      sectionsCount: 1,
      areas: [{ name: 'F1', qty: 2 }],
      locations: [
        { id: 'mf-l1', type: 'SM', floor: '1F', zone: 'Z1', area: 'A1', qty: 2, status: 'verified' },
      ],
      height: 80,
      overallLengths: [],
      rcpLengths: [],
      diameter: null,
      endCapSize: null,
      isRing: false,
      amendmentNote: '',
      revisionHistory: [],
      warnings: [],
      fieldConfidence: {},
      pageNumbers: [1],
      merged: false,
    };
    const circleCell: SectionCell = {
      id: 'c-mf340',
      drawingId: 'd-mf340',
      label: 'S1',
      length: 340,
      parts: [],
      partsNote: '',
      totalQty: 2,
      remainingQty: 2,
      height: 80,
      confidence: 'high',
      shape: 'ring',
    };

    expect(extractParsedDiameterMm(circleDwg, circleCell)).toBe(340);
    const profCircle = derivePackProfile({
      drawing: circleDwg,
      cells: [circleCell],
      rule: SEED_PACKING_RULES.find((r) => r.family === 'MOONFULL'),
    });
    expect(profCircle.form).toBe('circle');
    expect(classifyCellPacking(circleCell, circleDwg, profCircle)).toBe('circle');

    const resCircle = computeAutoPack({
      drawings: [circleDwg],
      cells: [circleCell],
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      productMaster: INITIAL_PRODUCT_MASTER,
      limits: DEFAULT_PACKING_LIMITS,
    });
    expect(resCircle.verification.passed).toBe(true);
    expect(resCircle.boxesToCreate).toHaveLength(1);
    const cDims = resCircle.boxesToCreate[0]!.dims!;
    expect(cDims.l).toBe(44);
    expect(cDims.l).toBeLessThanOrEqual(47);
    expect(cDims.w).toBe(44);
    expect(cDims.w).toBeLessThanOrEqual(47);

    // Moonfull 159 remains a cylinder downlight with 18/box catalog cap
    const mf159Dwg: Drawing = {
      ...circleDwg,
      id: 'd-mf159',
      drawingNo: '5468',
      productCode: '5468-Moonfull 159-RT-Ø159mm',
      productName: 'Moonfull 159',
      type: 'DL',
      qty: 6,
      locations: [{ id: 'mf159-l1', type: 'DL', floor: '1F', zone: 'Z1', area: 'A1', qty: 6, status: 'verified' }],
    };
    const mf159Cell: SectionCell = {
      ...circleCell,
      id: 'c-mf159',
      drawingId: 'd-mf159',
      length: 159,
      totalQty: 6,
      remainingQty: 6,
      shape: 'straight',
    };
    expect(isDownlightProduct(['Moonfull 159'])).toBe(true);
    const prof159 = derivePackProfile({
      drawing: mf159Dwg,
      cells: [mf159Cell],
      rule: SEED_PACKING_RULES.find((r) => r.family === 'MOONFULL 159'),
    });
    expect(prof159.form).toBe('cylinder');
  });

  it('nests multi-piece 90-degree bent lights horizontally instead of 1 piece per box', () => {
    const bentDwg: Drawing = {
      id: 'd-bent6',
      drawingNo: '6600',
      productCode: '6600-SPT50-90DEG',
      productName: 'SPT50',
      type: 'RC',
      leadCode: 'LC',
      client: 'Test',
      date: '2026-12-01',
      qty: 6,
      rev: 'A',
      sectionsCount: 1,
      areas: [{ name: 'F1', qty: 6 }],
      locations: [
        { id: 'b6-l1', type: 'RC', floor: '1F', zone: 'Z1', area: 'A1', qty: 6, status: 'verified' },
      ],
      height: 70,
      overallLengths: [1200],
      rcpLengths: [],
      endCapSize: 5,
      isRing: false,
      amendmentNote: '',
      revisionHistory: [],
      warnings: [],
      fieldConfidence: {},
      pageNumbers: [1],
      merged: false,
    };
    const bentCell: SectionCell = {
      id: 'c-bent6',
      drawingId: 'd-bent6',
      label: 'S1',
      length: 1200,
      parts: [{ ecNumber: 1, length: 700 }, { ecNumber: 2, length: 500 }],
      arms: [700, 500],
      angle: 90,
      partsNote: '',
      totalQty: 6,
      remainingQty: 6,
      height: 70,
      confidence: 'high',
      shape: 'bent',
      startConnector: true,
      endConnector: true,
    };

    const res = computeAutoPack({
      drawings: [bentDwg],
      cells: [bentCell],
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      productMaster: INITIAL_PRODUCT_MASTER,
      limits: DEFAULT_PACKING_LIMITS,
    });

    expect(res.verification.passed).toBe(true);
    // Horizontally nests 3 per layer -> 2 boxes instead of 6 single-piece boxes
    expect(res.boxesToCreate.length).toBeLessThanOrEqual(2);
    for (const box of res.boxesToCreate) {
      expect(box.boxType).toBe('flat');
      expect(validateBox(box, [bentCell], [bentDwg], DEFAULT_PACKING_LIMITS, INITIAL_PRODUCT_MASTER).errors).toEqual([]);
    }
  });

  it('enforces the 25 kg weight ceiling on heavy downlight batches', () => {
    const heavyDlDwg: Drawing = {
      id: 'd-heavy-dl',
      drawingNo: '6227',
      productCode: '6227-Carina Adjustable-RT-129mm',
      productName: 'Carina Adjustable',
      type: 'DL',
      leadCode: 'LC',
      client: 'Test',
      date: '2026-12-01',
      qty: 30,
      rev: 'A',
      sectionsCount: 1,
      areas: [{ name: 'F1', qty: 30 }],
      locations: [
        { id: 'hdl-l1', type: 'DL', floor: '1F', zone: 'Z1', area: 'A1', qty: 30, status: 'verified' },
      ],
      height: 140,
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
    };
    const heavyDlCell: SectionCell = {
      id: 'c-heavy-dl',
      drawingId: 'd-heavy-dl',
      label: 'S1',
      length: 140,
      parts: [],
      partsNote: '',
      totalQty: 30,
      remainingQty: 30,
      height: 140,
      confidence: 'high',
      shape: 'straight',
    };

    // Simulate a heavy 2.1 kg unit variant in productMaster so weight cap (< 12 pcs) overrides 18-pc box cap
    const heavyMaster = [
      {
        id: 'pm-heavy-carina',
        name: 'CARINA ADJUSTABLE',
        catName: 'CARINA ADJUSTABLE',
        webName: 'CARINA ADJUSTABLE',
        widthMm: 120,
        heightMm: 140,
        hasMultipleHeights: false,
        nominalLengthMm: 1000,
        actualLengthMm: 1000,
        kgPerNominalMetre: 15.0,
        unitWeightKg: 2.1,
        confirmVariant: false,
        packFactor: 1,
        driverKg: 0.2,
        extraBoxKg: 0,
        pcsPerBoxRuleCap: 18,
        customFixedBoxSize: null,
        status: 'OK' as const,
      },
    ];

    const res = computeAutoPack({
      drawings: [heavyDlDwg],
      cells: [heavyDlCell],
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      productMaster: heavyMaster,
      limits: DEFAULT_PACKING_LIMITS,
    });

    expect(res.verification.passed).toBe(true);
    expect(res.boxesToCreate.length).toBeGreaterThanOrEqual(3);
    const tare = calculatePackagingWeightKg(60, 60, 16, DEFAULT_PACKING_LIMITS.packagingKgPerM2);
    for (const box of res.boxesToCreate) {
      const qtyInBox = box.lines.reduce((s, l) => s + l.qty, 0);
      expect(qtyInBox * 2.1 + tare).toBeLessThanOrEqual(DEFAULT_PACKING_LIMITS.maxBoxWeightKg);
    }
  });

  it('merges same-family straight leftovers (6307 + 6309 + 6234) by real cross-section without splitting multi-section lights', () => {
    // Mirrors SalesForce Bangalore BOX-110: 5 pcs of single-sec 1760mm + 1 light (2 secs: 1683, 1403)
    const d6307 = makeStraightDrawing('d-6307', '6307', 'LPL1SASY', 5, [1760]);
    const d6309 = makeStraightDrawing('d-6309', '6309', 'LPL1SASY', 1, [1683, 1403]);
    // Also add 8 pcs of LPMICRO-C so cross-family pool exists
    const d6234 = makeStraightDrawing('d-6234', '6234', 'LPMICRO-C', 3, [1210]);

    const res = computeAutoPack({
      drawings: [d6307.drawing, d6309.drawing, d6234.drawing],
      cells: [...d6307.cells, ...d6309.cells, ...d6234.cells],
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      mergeLeftovers: true,
      productMaster: INITIAL_PRODUCT_MASTER,
      limits: DEFAULT_PACKING_LIMITS,
    });

    expect(res.verification.passed).toBe(true);
    // 6309 S1 & S2 must remain together in the same box; the real 21x21
    // cross-section also accepts the 6307 and LPMICRO pieces.
    const boxWith6309 = res.boxesToCreate.filter((b) =>
      b.lines.some((l) => l.cellId === d6309.cells[0]!.id || l.cellId === d6309.cells[1]!.id),
    );
    expect(boxWith6309).toHaveLength(1);
    const mergedBox = boxWith6309[0]!;
    expect(mergedBox.lines.some((l) => l.cellId === d6309.cells[0]!.id)).toBe(true);
    expect(mergedBox.lines.some((l) => l.cellId === d6309.cells[1]!.id)).toBe(true);
    // The last one-piece remainder always rides in this carton when the real
    // profile geometry and the weight limit allow it, so all 10 pieces share
    // one box and no single-piece carton ships on its own.
    expect(mergedBox.lines.reduce((s, l) => s + l.qty, 0)).toBe(10);
    expect(mergedBox.dims?.w).toBeLessThanOrEqual(25);
    expect(mergedBox.dims?.h).toBeLessThanOrEqual(25);
    expect(
      validateBox(
        mergedBox,
        [...d6307.cells, ...d6309.cells, ...d6234.cells],
        [d6307.drawing, d6309.drawing, d6234.drawing],
        DEFAULT_PACKING_LIMITS,
        INITIAL_PRODUCT_MASTER,
      ).errors,
    ).toEqual([]);
  });

  it('combines long and short same-family straight pieces by geometry without pcs/box caps', () => {
    // One 2954 mm + one 1754 mm + six 1885 mm LPL1SASY sections all fit the
    // standard 25 x 25 carton: eight lanes of 25 x 28 mm inside 170 x 170 mm.
    const dLong = makeStraightDrawing('d-lpl2-long', '6793', 'LPL1SASY', 1, [2954]);
    const dShort = makeStraightDrawing('d-lpl2-short', '6794', 'LPL1SASY', 1, [1754]);
    const dLpl1m = makeStraightDrawing('d-lpl1m', '6430', 'LPL1SASY', 6, [1885]);

    const res = computeAutoPack({
      drawings: [dLong.drawing, dShort.drawing, dLpl1m.drawing],
      cells: [...dLong.cells, ...dShort.cells, ...dLpl1m.cells],
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      mergeLeftovers: true,
      productMaster: INITIAL_PRODUCT_MASTER,
      limits: DEFAULT_PACKING_LIMITS,
    });

    expect(res.verification.passed).toBe(true);
    expect(res.boxesToCreate).toHaveLength(1);
    const combined = res.boxesToCreate[0]!;
    expect(combined.lines.reduce((s, l) => s + l.qty, 0)).toBe(8);
    expect(combined.dims).toMatchObject({ l: 304, w: 16, h: 16 });
    expect(
      validateBox(
        combined,
        [...dLong.cells, ...dShort.cells, ...dLpl1m.cells],
        [dLong.drawing, dShort.drawing, dLpl1m.drawing],
        DEFAULT_PACKING_LIMITS,
        INITIAL_PRODUCT_MASTER,
      ).errors,
    ).toEqual([]);
  });

  it('packs LUCERNA 595x595 panels in 71x71x26, SERPENTINE 60 2pcs/25x25, and matches Slimline 1.25 + Serpentine 40 aliases', () => {
    expect(findProductInMaster('SLIMLINE 1.25', INITIAL_PRODUCT_MASTER)?.name).toBe('SL1.25');
    expect(findProductInMaster('SERPENTINE 40', INITIAL_PRODUCT_MASTER)?.name).toBe('SPT40');
    expect(findProductInMaster('SERPENTINE 60', INITIAL_PRODUCT_MASTER)?.pcsPerBoxRuleCap).toBe(2);

    const lucerna1 = makeStraightDrawing('d-luc1', '6533', 'LUCERNA-R', 3, [595]);
    const lucerna2 = makeStraightDrawing('d-luc2', '6534', 'LUCERNA-R', 1, [595]);
    const spt60 = makeStraightDrawing('d-spt60', '6561', 'SERPENTINE 60', 2, [2798]);

    const res = computeAutoPack({
      drawings: [lucerna1.drawing, lucerna2.drawing, spt60.drawing],
      cells: [...lucerna1.cells, ...lucerna2.cells, ...spt60.cells],
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      mergeLeftovers: true,
      productMaster: INITIAL_PRODUCT_MASTER,
      limits: DEFAULT_PACKING_LIMITS,
    });

    expect(res.verification.passed).toBe(true);
    const lucernaBoxes = res.boxesToCreate.filter((b) =>
      b.lines.some((l) => l.cellId === lucerna1.cells[0]!.id || l.cellId === lucerna2.cells[0]!.id),
    );
    expect(lucernaBoxes).toHaveLength(1);
    expect(lucernaBoxes[0]!.dims).toEqual({ l: 71, w: 71, h: 26, unit: 'cm' });
    expect(lucernaBoxes[0]!.lines.reduce((s, l) => s + l.qty, 0)).toBe(4);
    expect(
      validateBox(
        lucernaBoxes[0]!,
        [...lucerna1.cells, ...lucerna2.cells],
        [lucerna1.drawing, lucerna2.drawing],
        DEFAULT_PACKING_LIMITS,
        INITIAL_PRODUCT_MASTER,
      ).errors,
    ).toEqual([]);

    const sptBoxes = res.boxesToCreate.filter((b) => b.lines.some((l) => l.cellId === spt60.cells[0]!.id));
    expect(sptBoxes).toHaveLength(1);
    expect(sptBoxes[0]!.dims).toMatchObject({ w: 25, h: 25 });
    expect(
      validateBox(
        sptBoxes[0]!,
        spt60.cells,
        [spt60.drawing],
        DEFAULT_PACKING_LIMITS,
        INITIAL_PRODUCT_MASTER,
      ).errors,
    ).toEqual([]);
  });

  it('packs unseen Product Master drawings without seed rules, merges mixed straight leftovers by slot fraction, and packs SLIMLINE 1.25 multi-piece', () => {
    // 1. Product in INITIAL_PRODUCT_MASTER with no dedicated rule -> synthesized rule packs instead of skipping
    const noSeedProd = makeStraightDrawing('d-noseed', '7001', 'TPL', 4, [1500]);
    const customRules = SEED_PACKING_RULES.filter((r) => !/TPL/i.test(r.family));
    const resNoSeed = computeAutoPack({
      drawings: [noSeedProd.drawing],
      cells: noSeedProd.cells,
      existingBoxes: [],
      rules: customRules,
      productMaster: INITIAL_PRODUCT_MASTER,
      limits: DEFAULT_PACKING_LIMITS,
    });
    expect(resNoSeed.verification.passed).toBe(true);
    expect(resNoSeed.warnings).toHaveLength(0);
    expect(resNoSeed.boxesToCreate).toHaveLength(1);
    expect(
      validateBox(resNoSeed.boxesToCreate[0]!, noSeedProd.cells, [noSeedProd.drawing], DEFAULT_PACKING_LIMITS, INITIAL_PRODUCT_MASTER).errors,
    ).toEqual([]);

    // 2. SLIMLINE 1.25 (33 x 85.5 mm) packs 3/box + short <1000mm end-to-end instead of 1/box
    const slShort = makeStraightDrawing('d-sl-short', '7002', 'SLIMLINE 1.25', 6, [904]);
    const resSl = computeAutoPack({
      drawings: [slShort.drawing],
      cells: slShort.cells,
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      productMaster: INITIAL_PRODUCT_MASTER,
      limits: DEFAULT_PACKING_LIMITS,
    });
    expect(resSl.verification.passed).toBe(true);
    expect(resSl.boxesToCreate.length).toBeLessThanOrEqual(2);
    for (const b of resSl.boxesToCreate) {
      expect(validateBox(b, slShort.cells, [slShort.drawing], DEFAULT_PACKING_LIMITS, INITIAL_PRODUCT_MASTER).errors).toEqual([]);
    }

    // 3. Cross-family mixing: 2 LPL1SASY (2/8) + 3 LPMICRO-S (3/8) + 1 LPMICRO-C (1/5) = 6 pcs (> min cap 5, slotSum=0.825 <= 1.0) -> 1 box
    const d1 = makeStraightDrawing('d-mix-a', '7003', 'LPL1SASY', 2, [1500]);
    const d2 = makeStraightDrawing('d-mix-b', '7004', 'LPMICRO-S', 3, [1420]);
    const d3 = makeStraightDrawing('d-mix-c', '7005', 'LPMICRO-C', 1, [1200]);
    const mixRes = computeAutoPack({
      drawings: [d1.drawing, d2.drawing, d3.drawing],
      cells: [...d1.cells, ...d2.cells, ...d3.cells],
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      mergeLeftovers: true,
      productMaster: INITIAL_PRODUCT_MASTER,
      limits: DEFAULT_PACKING_LIMITS,
    });
    expect(mixRes.verification.passed).toBe(true);
    expect(mixRes.boxesToCreate).toHaveLength(1);
    expect(mixRes.boxesToCreate[0]!.dims?.w).toBeLessThanOrEqual(25);
    expect(mixRes.boxesToCreate[0]!.dims?.h).toBeLessThanOrEqual(25);
    expect(
      validateBox(
        mixRes.boxesToCreate[0]!,
        [...d1.cells, ...d2.cells, ...d3.cells],
        [d1.drawing, d2.drawing, d3.drawing],
        DEFAULT_PACKING_LIMITS,
        INITIAL_PRODUCT_MASTER,
      ).errors,
    ).toEqual([]);
  });
});
