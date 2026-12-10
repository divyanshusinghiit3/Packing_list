import { describe, it, expect } from 'vitest';
import type { Box, Drawing, SectionCell } from '../types';
import type { ProductMasterEntry } from '../productMaster';
import { ensureBoxDims, suggestStraightCrossSectionCm } from '../boxes';
import { validateBox } from '../boxValidation';
import { DEFAULT_PACKING_LIMITS } from '../limits';

const product = {
  id: 'p-1',
  name: 'PROFILE LIGHT',
  widthMm: 300,
  heightMm: 120,
  packFactor: 1,
  kgPerNominalMetre: 1,
} as ProductMasterEntry;

function makeDrawing(qty: number): Drawing {
  return {
    id: 'd-1',
    drawingNo: 'D-1',
    productCode: 'PROFILE',
    productName: 'PROFILE LIGHT',
    rev: 'A',
    type: 'T1',
    leadCode: '',
    client: '',
    date: '',
    qty,
    sectionsCount: 1,
    areas: [],
    locations: [],
    height: 120,
    overallLengths: [2000],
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
}

const cell: SectionCell = {
  id: 'c-1',
  drawingId: 'd-1',
  label: 'S1',
  length: 2000,
  parts: [],
  partsNote: '',
  totalQty: 1,
  remainingQty: 0,
  height: 120,
  confidence: 'high',
  shape: 'straight',
};

function makeBox(): Box {
  return {
    id: 'b-1',
    origNo: 1,
    name: 'Box 1',
    dims: { l: 0, w: 25, h: 25, unit: 'cm' },
    lines: [{ cellId: 'c-1', qty: 1, areas: [] }],
  };
}

describe('straight box sizing', () => {
  it('sizes L as piece + 80 mm foam and adjusts W/H to profile when 1 box', () => {
    const singleBox = makeBox();
    const box = ensureBoxDims(singleBox, [cell], DEFAULT_PACKING_LIMITS, [makeDrawing(1)], [product], [singleBox]);
    // 2000 mm piece + 80 mm end foam -> 208 cm. A 300 x 120 mm profile does
    // not fit 25 x 25, so the carton grows to 36 cm on one axis (300 mm + 40 mm
    // total foam fits inside 36 cm); the other axis stays standard.
    expect(box.dims).toEqual({ l: 208, w: 25, h: 36, unit: 'cm' });
  });

  it('sizes a multi-piece box for the whole stack, not just one profile', () => {
    const secondDrawing: Drawing = {
      ...makeDrawing(1),
      id: 'd-2',
      drawingNo: 'D-2',
      productName: 'OTHER',
    };
    const multiBox: Box = { ...makeBox(), lines: [{ cellId: 'c-1', qty: 2, areas: [] }] };

    // 1 box in workspace: W/H must hold both 300 x 120 mm profiles.
    const single = ensureBoxDims(
      multiBox,
      [cell],
      DEFAULT_PACKING_LIMITS,
      [makeDrawing(4), secondDrawing],
      [product],
      [multiBox],
    );
    // Two 300 x 120 mm profiles stack in the observed 36 x 38 factory carton:
    // 300 mm across and 120 + 20 + 120 = 260 mm high inside the 300 mm inner.
    expect(single.dims).toEqual({ l: 208, w: 36, h: 38, unit: 'cm' });

    // > 1 boxes in workspace: same profile-based sizing (a 300 mm profile
    // cannot fit a 25 x 25 cm cross-section just because other boxes exist).
    const secondBox: Box = { ...makeBox(), id: 'b-2', name: 'Box 2' };
    const multi = ensureBoxDims(
      multiBox,
      [cell],
      DEFAULT_PACKING_LIMITS,
      [makeDrawing(4), secondDrawing],
      [product],
      [multiBox, secondBox],
    );
    expect(multi.dims).toEqual({ l: 208, w: 36, h: 38, unit: 'cm' });
  });

  it('sizes partial packs to the smallest fitting carton and full pcs/box packs to 25 x 25', () => {
    const full = suggestStraightCrossSectionCm(55, 65, 4, DEFAULT_PACKING_LIMITS, 4);
    expect(full).toMatchObject({ wCm: 25, hCm: 25, usedStandard: true, pieces: 4 });

    // A partial pack gets the smallest factory carton that holds it.
    const partial = suggestStraightCrossSectionCm(55, 65, 2, DEFAULT_PACKING_LIMITS, 4);
    expect(partial).toMatchObject({ wCm: 16, hCm: 16, usedStandard: false });
    expect(partial.capacity).toBeGreaterThanOrEqual(2);

    // Over the configured cap: five 55 x 65 mm pieces fit the 24 x 24 carton
    // (3 across x 2 high), so the box does not jump to 25 x 25.
    const over = suggestStraightCrossSectionCm(55, 65, 5, DEFAULT_PACKING_LIMITS, 4);
    expect(over).toMatchObject({ wCm: 24, hCm: 24 });
    expect(over.capacity).toBeGreaterThanOrEqual(5);

    // No configured cap: two 55 x 65 pieces still get the small 16 x 16 carton.
    const unknownCap = suggestStraightCrossSectionCm(55, 65, 2, DEFAULT_PACKING_LIMITS, null);
    expect(unknownCap).toMatchObject({ wCm: 16, hCm: 16 });
  });

  it('sizes a 4 pcs/box LPL2 carton at the standard 25 x 25 cm cross-section', () => {
    const lpl2Product = {
      id: 'p-lpl2',
      name: 'LPL2',
      widthMm: 55,
      heightMm: 65,
      packFactor: 1,
      kgPerNominalMetre: 3,
      pcsPerBoxRuleCap: 4,
    } as ProductMasterEntry;
    const lpl2Drawing = {
      ...makeDrawing(4),
      id: 'd-lpl2',
      productName: 'LPL2',
      productCode: 'LPL2',
      sectionsCount: 1,
      overallLengths: [2500],
      height: 65,
    };
    const lpl2Cell = {
      ...cell,
      id: 'c-lpl2',
      drawingId: 'd-lpl2',
      length: 2500,
      height: 65,
    };
    const fourPcBox: Box = {
      ...makeBox(),
      id: 'b-lpl2',
      lines: [{ cellId: 'c-lpl2', qty: 4, areas: [] }],
    };

    const sized = ensureBoxDims(
      fourPcBox,
      [lpl2Cell],
      DEFAULT_PACKING_LIMITS,
      [lpl2Drawing],
      [lpl2Product],
      [fourPcBox],
    );
    // 2500 mm + 80 mm foam -> 258 cm; four profiles need the real 25 x 25 carton.
    expect(sized.dims).toEqual({ l: 258, w: 25, h: 25, unit: 'cm' });
  });

  it('sizes a partial 2-of-4 LPL2 pack to the smallest carton by dimensions', () => {
    const lpl2Product = {
      id: 'p-lpl2',
      name: 'LPL2',
      widthMm: 55,
      heightMm: 65,
      packFactor: 1,
      kgPerNominalMetre: 3,
      pcsPerBoxRuleCap: 4,
    } as ProductMasterEntry;
    const lpl2Drawing = {
      ...makeDrawing(4),
      id: 'd-lpl2',
      productName: 'LPL2',
      productCode: 'LPL2',
      sectionsCount: 1,
      overallLengths: [2500],
      height: 65,
    };
    const lpl2Cell = {
      ...cell,
      id: 'c-lpl2',
      drawingId: 'd-lpl2',
      length: 2500,
      height: 65,
    };
    const partialBox: Box = {
      ...makeBox(),
      id: 'b-lpl2',
      lines: [{ cellId: 'c-lpl2', qty: 2, areas: [] }],
    };

    const sized = ensureBoxDims(
      partialBox,
      [lpl2Cell],
      DEFAULT_PACKING_LIMITS,
      [lpl2Drawing],
      [lpl2Product],
      [partialBox],
    );
    expect(sized.dims).toEqual({ l: 258, w: 16, h: 16, unit: 'cm' });
  });

  it('sizes a single piece in the smallest carton that holds its profile', () => {
    const one = suggestStraightCrossSectionCm(55, 65, 1, DEFAULT_PACKING_LIMITS, 4);
    expect(one).toMatchObject({ wCm: 16, hCm: 16, pieces: 1 });
    expect(one.capacity).toBeGreaterThanOrEqual(1);
  });

  it('fits a full 4 pcs/box LPL1C pack in the standard 25 x 25 carton', () => {
    const lpl1cProduct = {
      id: 'p-lpl1c',
      name: 'LPL1C',
      widthMm: 50,
      heightMm: 71,
      packFactor: 1,
      kgPerNominalMetre: 3,
      pcsPerBoxRuleCap: 4,
    } as ProductMasterEntry;
    const lpl1cDrawing = {
      ...makeDrawing(4),
      id: 'd-lpl1c',
      productName: 'LPL1C',
      productCode: 'LPL1C',
      sectionsCount: 1,
      overallLengths: [1200],
      height: 71,
    };
    const lpl1cCell = {
      ...cell,
      id: 'c-lpl1c',
      drawingId: 'd-lpl1c',
      length: 1200,
      height: 71,
    };
    const fourPcBox: Box = {
      ...makeBox(),
      id: 'b-lpl1c',
      lines: [{ cellId: 'c-lpl1c', qty: 4, areas: [] }],
    };

    const sized = ensureBoxDims(
      fourPcBox,
      [lpl1cCell],
      DEFAULT_PACKING_LIMITS,
      [lpl1cDrawing],
      [lpl1cProduct],
      [fourPcBox],
    );
    // 2 across x 2 high fits the 25 x 25 carton at a 20 mm gap.
    expect(sized.dims).toEqual({ l: 128, w: 25, h: 25, unit: 'cm' });
  });

  it('sizes an over-cap 5 pcs box in the smallest carton that fits', () => {
    const over = suggestStraightCrossSectionCm(55, 65, 5, DEFAULT_PACKING_LIMITS, 4);
    expect(over).toMatchObject({ wCm: 24, hCm: 24 });
    expect(over.capacity).toBeGreaterThanOrEqual(5);
  });

  it('treats a full 4 pcs/box pack over 30 kg as a warning, not a red error', () => {
    const lpl2Product = {
      id: 'p-lpl2',
      name: 'LPL2',
      widthMm: 55,
      heightMm: 65,
      packFactor: 1,
      // 4 pcs x 2.5 m x 3.1 kg/m = 31 kg fixture, over the 30 kg guideline.
      kgPerNominalMetre: 3.1,
      pcsPerBoxRuleCap: 4,
      driverKg: 0,
      extraBoxKg: 0,
    } as ProductMasterEntry;
    const lpl2Drawing = {
      ...makeDrawing(4),
      id: 'd-lpl2',
      productName: 'LPL2',
      productCode: 'LPL2',
      sectionsCount: 1,
      overallLengths: [2500],
      height: 65,
    };
    const lpl2Cell = {
      ...cell,
      id: 'c-lpl2',
      drawingId: 'd-lpl2',
      length: 2500,
      height: 65,
    };
    const fullBox: Box = {
      ...makeBox(),
      id: 'b-lpl2',
      dims: { l: 260, w: 25, h: 25, unit: 'cm' },
      lines: [{ cellId: 'c-lpl2', qty: 4, areas: [] }],
    };

    const result = validateBox(
      fullBox,
      [lpl2Cell],
      [lpl2Drawing],
      DEFAULT_PACKING_LIMITS,
      [lpl2Product],
    );
    expect(result.isValid).toBe(true);
    expect(result.errors.some((e) => e.includes('Weight exceeded'))).toBe(false);
    expect(result.warnings.some((w) => /Over weight:.*30 kg/.test(w))).toBe(true);
  });

  it('keeps short L as an error but W/H overflow as a warning only', () => {
    const tooShort: Box = { ...makeBox(), dims: { l: 200, w: 25, h: 25, unit: 'cm' } };
    const vShort = validateBox(tooShort, [cell], [makeDrawing(1)], DEFAULT_PACKING_LIMITS, [product]);
    expect(vShort.isValid).toBe(false);
    expect(vShort.errors.some((e) => e.includes('Length exceeded'))).toBe(true);

    // A wider-than-standard carton is legitimate, not a warning.
    const tooWide: Box = { ...makeBox(), dims: { l: 210, w: 30, h: 25, unit: 'cm' } };
    const vWide = validateBox(tooWide, [cell], [makeDrawing(1)], DEFAULT_PACKING_LIMITS, [product]);
    expect(vWide.isValid).toBe(true);
    expect(vWide.warnings.some((w) => w.includes('Width exceeded'))).toBe(false);

    const tooNarrow: Box = { ...makeBox(), dims: { l: 210, w: 10, h: 25, unit: 'cm' } };
    const vNarrow = validateBox(tooNarrow, [cell], [makeDrawing(1)], DEFAULT_PACKING_LIMITS, [product]);
    expect(vNarrow.isValid).toBe(true);
    expect(vNarrow.warnings.some((w) => w.includes('Width smaller than item'))).toBe(true);
  });
});
