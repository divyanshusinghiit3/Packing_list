import { describe, it, expect } from 'vitest';
import { ensureBoxDims, suggestStraightCrossSectionCm, suggestBoxLengthCm } from '../src/model/boxes';
import { INITIAL_PRODUCT_MASTER } from '../src/model/productMaster';
import { calculateBoxWeight } from '../src/model/stacking';
import { validateBox } from '../src/model/boxValidation';
import { DEFAULT_PACKING_LIMITS } from '../src/model/limits';
import type { Box, Drawing, SectionCell } from '../src/model/types';
import type { ProductMasterEntry } from '../src/model/productMaster';

/**
 * Regression guard for the real factory carton practice derived from
 * `_$Packing List -CURRENT.xlsx`:
 * - a full pcs/box pack uses the 25 x 25 cm standard carton, while a partial
 *   pack uses the smallest factory carton that holds its pieces (16 x 16,
 *   21 x 21, 24 x 24);
 * - length is the longest piece + ~80 mm (40 mm each end);
 * - dispatch weight is the fixture weight only (no carton/packaging tare).
 */
describe('historical carton practice', () => {
  it('uses 25 x 25 for 4 x LPL2 (never 30 x 30)', () => {
    const sized = suggestStraightCrossSectionCm(55, 65, 4, DEFAULT_PACKING_LIMITS, 4);
    expect(sized).toMatchObject({ wCm: 25, hCm: 25, usedStandard: true });
    expect(sized.capacity).toBeGreaterThanOrEqual(4);
  });

  it('uses 25 x 25 for 8 x LPL1SASY and 21 x 21 for a 3 x LPL2.5 partial pack', () => {
    expect(suggestStraightCrossSectionCm(25, 28, 8, DEFAULT_PACKING_LIMITS, 8)).toMatchObject({
      wCm: 25,
      hCm: 25,
      usedStandard: true,
    });
    // Three 63 x 80 mm pieces fit the 21 x 21 carton, so the box is not padded
    // out to the 25 x 25 standard.
    expect(suggestStraightCrossSectionCm(63, 80, 3, DEFAULT_PACKING_LIMITS, 4)).toMatchObject({
      wCm: 21,
      hCm: 21,
    });
  });

  it('keeps 25 x 25 when four pieces share two lanes at cap=4 and shrinks a two-piece pack', () => {
    const fourPiecesTwoLanes = suggestStraightCrossSectionCm(
      25,
      28,
      2,
      DEFAULT_PACKING_LIMITS,
      4,
      { standardCarton: { wCm: 25, hCm: 25 }, totalPieces: 4 },
    );
    expect(fourPiecesTwoLanes).toMatchObject({ wCm: 25, hCm: 25, usedStandard: true });

    // A 2-piece box is not a full pack, so it takes the 16 x 16 carton.
    const twoPieces = suggestStraightCrossSectionCm(
      25,
      28,
      2,
      DEFAULT_PACKING_LIMITS,
      8,
      { standardCarton: { wCm: 25, hCm: 25 }, totalPieces: 2 },
    );
    expect(twoPieces).toMatchObject({ wCm: 16, hCm: 16 });
  });

  it('sizes a single small piece in the smallest carton that holds it', () => {
    expect(suggestStraightCrossSectionCm(25, 28, 1, DEFAULT_PACKING_LIMITS, 8)).toMatchObject({
      wCm: 16,
      hCm: 16,
    });
  });

  it('sizes partial multi-piece packs to the smallest fitting carton', () => {
    const partial = suggestStraightCrossSectionCm(55, 65, 2, DEFAULT_PACKING_LIMITS, 4);
    // Two pieces of 55 x 65 mm fit the 16 x 16 carton side by side.
    expect(partial).toMatchObject({ wCm: 16, hCm: 16 });
    expect(partial.capacity).toBeGreaterThanOrEqual(2);

    expect(
      suggestStraightCrossSectionCm(25, 28, 2, DEFAULT_PACKING_LIMITS, 8),
    ).toMatchObject({ wCm: 16, hCm: 16 });
  });

  it('adds 80 mm of end foam to the carton length', () => {
    // 2500 mm extrusion + 80 mm end foam (40 mm each end) -> 258 cm.
    expect(suggestBoxLengthCm(2500)).toBe(258);
    expect(suggestBoxLengthCm(1200)).toBe(128);
  });

  it('auto-sizes a 4 x LPL2 carton to 25 x 25 cm using the real product master', () => {
    const drawing = {
      id: 'd-lpl2',
      drawingNo: 'D-LPL2',
      productCode: 'LPL2',
      productName: 'LPL2',
      rev: 'A',
      type: 'T1',
      leadCode: '',
      client: '',
      date: '',
      qty: 4,
      sectionsCount: 1,
      areas: [],
      locations: [],
      height: 65,
      overallLengths: [2500],
      rcpLengths: [],
      endCapSize: null,
      isRing: false,
      amendmentNote: '',
      revisionHistory: [],
      warnings: [],
      fieldConfidence: {},
      pageNumbers: [1],
      merged: false,
    } as Drawing;
    const cell: SectionCell = {
      id: 'c-lpl2',
      drawingId: 'd-lpl2',
      label: 'S1',
      length: 2500,
      parts: [],
      partsNote: '',
      totalQty: 4,
      remainingQty: 0,
      height: 65,
      confidence: 'high',
      shape: 'straight',
    };
    const box: Box = {
      id: 'b-lpl2',
      name: 'Box 1',
      dims: { l: 0, w: 25, h: 25, unit: 'cm' },
      lines: [{ cellId: 'c-lpl2', qty: 4, areas: [] }],
    };

    const sized = ensureBoxDims(box, [cell], DEFAULT_PACKING_LIMITS, [drawing], INITIAL_PRODUCT_MASTER, [box]);
    expect(sized.dims?.w).toBe(25);
    expect(sized.dims?.h).toBe(25);
    // 2500 mm + 80 mm end foam -> 258 cm.
    expect(sized.dims?.l).toBe(258);
  });

  it('reports fixture weight only, with no packaging added', () => {
    const product: ProductMasterEntry = {
      id: 'p-lpl2',
      name: 'LPL2',
      catName: 'LPL2',
      webName: '',
      widthMm: 55,
      heightMm: 65,
      hasMultipleHeights: false,
      nominalLengthMm: 1000,
      actualLengthMm: 1010,
      kgPerNominalMetre: 3,
      confirmVariant: false,
      packFactor: 1,
      driverKg: 0,
      extraBoxKg: 0,
      pcsPerBoxRuleCap: 4,
      customFixedBoxSize: null,
      status: 'OK',
    };
    const drawing = {
      id: 'd-lpl2',
      drawingNo: 'D-LPL2',
      productCode: 'LPL2',
      productName: 'LPL2',
      rev: 'A',
      type: 'T1',
      leadCode: '',
      client: '',
      date: '',
      qty: 4,
      sectionsCount: 1,
      areas: [],
      locations: [],
      height: 65,
      overallLengths: [2500],
      rcpLengths: [],
      endCapSize: null,
      isRing: false,
      amendmentNote: '',
      revisionHistory: [],
      warnings: [],
      fieldConfidence: {},
      pageNumbers: [1],
      merged: false,
    } as Drawing;
    const cell: SectionCell = {
      id: 'c-lpl2',
      drawingId: 'd-lpl2',
      label: 'S1',
      length: 2500,
      parts: [],
      partsNote: '',
      totalQty: 4,
      remainingQty: 0,
      height: 65,
      confidence: 'high',
      shape: 'straight',
    };
    const box: Box = {
      id: 'b-lpl2',
      name: 'Box 1',
      dims: { l: 260, w: 25, h: 25, unit: 'cm' },
      lines: [{ cellId: 'c-lpl2', qty: 4, areas: [] }],
    };

    const res = calculateBoxWeight(box, [cell], [drawing], [product], () => product, DEFAULT_PACKING_LIMITS);
    // 4 pcs * (2.5 m + 10 mm actual allowance) * 3.0 kg/m = 30.12 kg fixture.
    expect(res.estimatedWeightKg).toBeCloseTo(30.12, 2);
    expect(res.packagingWeightKg).toBe(0);
    expect(res.displayWeightText).toContain('fixtures 30.12 kg');
    expect(res.displayWeightText).not.toContain('packaging');

    // A full 4 pcs/box pack at 30.12 kg is a normal factory pack: amber note,
    // not a red error.
    const validation = validateBox(
      box,
      [cell],
      [drawing],
      DEFAULT_PACKING_LIMITS,
      [product],
    );
    expect(validation.isValid).toBe(true);
    expect(validation.errors.some((e) => e.includes('Weight exceeded'))).toBe(false);
    expect(validation.warnings.some((w) => /Over weight:/.test(w))).toBe(true);
  });
});
