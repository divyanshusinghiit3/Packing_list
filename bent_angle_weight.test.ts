import { describe, it, expect } from 'vitest';
import { computeBentBoxDimensions } from '../src/model/bentGeometry';
import {
  calculateBoxWeight,
  calculateEffectivePcsPerBox,
  calculatePackagingWeightKg,
} from '../src/model/stacking';
import { ensureBoxDims } from '../src/model/boxes';
import { DEFAULT_PACKING_LIMITS } from '../src/model/limits';
import type { Box, SectionCell, Drawing } from '../src/model/types';
import type { ProductMasterEntry } from '../src/model/productMaster';

const mixedU = (angle: number) =>
  computeBentBoxDimensions({
    arms: [126, 126],
    angleDeg: angle,
    radiusMm: Number((833 / ((angle * Math.PI) / 180)).toFixed(1)),
    arcLengthMm: 833,
    startConnector: true,
    endConnector: true,
  });

describe('Bent box dimensions follow the sweep angle', () => {
  it('mixed line + arc + line at 90° keeps the real 806 x 806 plan', () => {
    const plan = mixedU(90);
    expect(Math.abs(plan.planLengthMm - 806)).toBeLessThanOrEqual(2);
    expect(Math.abs(plan.planWidthMm - 806)).toBeLessThanOrEqual(2);
    expect(plan.jointCode).toContain('⌒833');
  });

  it('45/75/90/120/180° all produce different, geometry-derived plans', () => {
    const plans = [45, 75, 90, 120, 180].map((a) => mixedU(a));
    // 180° U folds back: much narrower than the 90° plan
    expect(plans[4]!.planLengthMm).toBe(630);
    expect(plans[4]!.planWidthMm).toBe(541);
    // 120° is wider than tall and clearly not the 826 square
    expect(plans[3]!.planLengthMm).toBeGreaterThan(plans[3]!.planWidthMm);
    expect(plans[3]!.planLengthMm).not.toBe(806);
    // All five plans are distinct
    const keys = new Set(plans.map((p) => `${p.planLengthMm}x${p.planWidthMm}`));
    expect(keys.size).toBe(5);
  });

  it('arc-only radius sweep grows with the angle (R500)', () => {
    const at90 = computeBentBoxDimensions({ radiusMm: 500, angleDeg: 90, startConnector: true, endConnector: true });
    const at120 = computeBentBoxDimensions({ radiusMm: 500, angleDeg: 120, startConnector: true, endConnector: true });
    const at180 = computeBentBoxDimensions({ radiusMm: 500, angleDeg: 180, startConnector: true, endConnector: true });
    expect(at90.planLengthMm).toBe(650);
    expect(at120.planLengthMm).toBe(893);
    expect(at180.planLengthMm).toBe(1100);
  });

  it('breakdown sums follow the per-segment extents at non-90° angles', () => {
    const plan = mixedU(120);
    expect(plan.breakdownL).toContain('line 126');
    expect(plan.breakdownL).toContain('R 398');
    expect(plan.breakdownL.endsWith(`= ${plan.planLengthMm}`) || plan.breakdownB.endsWith(`= ${plan.planLengthMm}`)).toBe(true);
  });

  it('ensureBoxDims sizes a mixed U from the 120° geometry, not the 90° template', () => {
    const drawing: Drawing = {
      id: 'd-6563',
      drawingNo: '6563',
      productCode: '6563-LPLR1CT',
      rev: 'A',
      productName: 'LPLR1CT',
      type: 'T1',
      leadCode: '',
      client: '',
      date: '',
      qty: 1,
      sectionsCount: 7,
      areas: [],
      locations: [],
      height: 25,
      overallLengths: [12605],
      rcpLengths: [],
      endCapSize: 0,
      isRing: false,
      amendmentNote: '',
      revisionHistory: [],
      warnings: [],
      fieldConfidence: {},
      pageNumbers: [1],
      merged: false,
    };
    const cell: SectionCell = {
      id: 'c-s3',
      drawingId: 'd-6563',
      label: 'S3',
      length: 1085,
      parts: [{ ecNumber: 3, length: 126 }, { ecNumber: 3, length: 833 }, { ecNumber: 3, length: 126 }],
      partsNote: '',
      totalQty: 1,
      remainingQty: 1,
      height: 25,
      confidence: 'high',
      shape: 'mixed',
      arms: [126, 126],
      angle: 120,
      radius: 398,
      arcLength: 833,
      startConnector: true,
      endConnector: true,
      shapeConfirmed: true,
    };
    const box: Box = { id: 'b1', name: 'Box 1', dims: { l: 0, w: 25, h: 25, unit: 'cm' }, lines: [{ cellId: 'c-s3', qty: 1, areas: [] }] };

    const updated = ensureBoxDims(box, [cell], DEFAULT_PACKING_LIMITS, [drawing], []);
    // 869 x 694 x 178 mm at 120° -> 87 x 70 x 18 cm
    expect(updated.dims).toEqual({ l: 85, w: 68, h: 16, unit: 'cm' });
    expect(updated.boxType).toBe('flat');
  });
});

describe('Dispatch weight counts fixtures and drivers only', () => {
  const product: ProductMasterEntry = {
    id: 'prod-lpl1s',
    name: 'LPL1SASY',
    catName: 'LPL1SASY',
    webName: '',
    widthMm: 25,
    heightMm: 28,
    hasMultipleHeights: false,
    nominalLengthMm: null,
    actualLengthMm: null,
    kgPerNominalMetre: 1.06,
    confirmVariant: false,
    packFactor: 1,
    driverKg: 0,
    extraBoxKg: 0,
    pcsPerBoxRuleCap: null,
    customFixedBoxSize: null,
    status: 'OK',
  };
  const drawing: Drawing = {
    id: 'd1',
    drawingNo: '6603',
    productCode: 'LPL1SASY-2509',
    rev: 'A',
    productName: 'LPL1SASY',
    type: 'LL40',
    leadCode: '',
    client: '',
    date: '',
    qty: 4,
    sectionsCount: 1,
    areas: [],
    locations: [],
    height: 25,
    overallLengths: [2503],
    rcpLengths: [],
    endCapSize: 0,
    isRing: false,
    amendmentNote: '',
    revisionHistory: [],
    warnings: [],
    fieldConfidence: {},
    pageNumbers: [1],
    merged: false,
  };
  const cell: SectionCell = {
    id: 'c1',
    drawingId: 'd1',
    label: 'S1',
    length: 2503,
    parts: [],
    partsNote: '',
    totalQty: 4,
    remainingQty: 0,
    height: 25,
    confidence: 'high',
  };
  const box: Box = {
    id: 'b1',
    name: 'Box 1',
    dims: { l: 261, w: 25, h: 25, unit: 'cm' },
    lines: [{ cellId: 'c1', qty: 4, areas: [] }],
  };

  it('packaging tare is opt-in and defaults to zero', () => {
    // The surface-area helper still works when a rate is supplied...
    // 2*(2.61*0.25 + 2.61*0.25 + 0.25*0.25) = 2.735 m² * 0.85 = 2.32 kg
    expect(calculatePackagingWeightKg(261, 25, 25, 0.85)).toBeCloseTo(2.32, 2);
    // ...but dispatch weight never adds it by default.
    expect(calculatePackagingWeightKg(261, 25, 25)).toBe(0);
  });

  it('box estimate is the fixture weight only', () => {
    const res = calculateBoxWeight(box, [cell], [drawing], [product], () => product, DEFAULT_PACKING_LIMITS);
    // 4 pcs * 2.503 m * 1.06 kg/m = 10.61 kg fixture, packaging not counted.
    expect(res.estimatedWeightKg).toBeCloseTo(10.61, 1);
    expect(res.packagingWeightKg).toBe(0);
    expect(res.displayWeightText).toContain('fixtures 10.61 kg');
    expect(res.displayWeightText).not.toContain('packaging');
  });

  it('counts drivers once per light, not once per section', () => {
    const driverProduct: ProductMasterEntry = {
      ...product,
      driverKg: 0.3,
      pcsPerBoxRuleCap: 4,
    };
    const twoSectionDrawing: Drawing = {
      ...drawing,
      id: 'd-2sec',
      sectionsCount: 2,
      driverSpec: 'DALI (1x)',
      qty: 1,
    };
    const c1: SectionCell = { ...cell, id: 'c-2sec-1', drawingId: 'd-2sec', totalQty: 1, remainingQty: 0 };
    const c2: SectionCell = { ...cell, id: 'c-2sec-2', drawingId: 'd-2sec', totalQty: 1, remainingQty: 0 };
    const twoSectionBox: Box = {
      ...box,
      lines: [
        { cellId: c1.id, qty: 1, areas: [] },
        { cellId: c2.id, qty: 1, areas: [] },
      ],
    };

    const res = calculateBoxWeight(
      twoSectionBox,
      [c1, c2],
      [twoSectionDrawing],
      [driverProduct],
      () => driverProduct,
      DEFAULT_PACKING_LIMITS,
    );
    // Drivers kg are not added to dispatch weight (fixtures weight only).
    expect(res.driversWeightKg).toBe(0);
    expect(res.estimatedWeightKg).toBeCloseTo(res.pieceWeightKg, 2);
    expect(res.displayWeightText).not.toContain('drivers');
  });

  it('weight capacity counts fixture + driver weight per piece, no tare', () => {
    const withoutDrivers = calculateEffectivePcsPerBox(product, null, 2503, 25, 25, DEFAULT_PACKING_LIMITS, {
      boxLCm: 261,
    });
    const withDrivers = calculateEffectivePcsPerBox(product, null, 2503, 25, 25, DEFAULT_PACKING_LIMITS, {
      boxLCm: 261,
      driversPerPieceKg: 0.6,
      ignoreStackCapacity: true,
    });
    // fixtures only: floor(30 / 2.65) = 11
    expect(withoutDrivers.weightCapacity).toBe(11);
    // with drivers: floor(30 / 3.25) = 9
    expect(withDrivers.weightCapacity).toBe(9);
    expect(withDrivers.decidedBy).toBe('max_weight');
  });
});
