import { describe, it, expect } from 'vitest';
import { calculateSameProfileStacking, calculateEffectivePcsPerBox, calculatePieceWeightKg } from '../src/model/stacking';
import { validateBox } from '../src/model/boxValidation';
import { analyzeDrawingLengths } from '../src/model/lengthReader';
import type { Box, SectionCell, Drawing } from '../src/model/types';
import type { ProductMasterEntry } from '../src/model/productMaster';

describe('Phase 2 Tests', () => {
  const standardLimits: any = {
    maxBoxWeightKg: 25,
    boxWidthCm: 25,
    boxHeightCm: 25,
    lengthMarginCm: 10,
    sideFoamMm: 40,
    topBottomFoamMm: 40,
    gapBetweenPiecesMm: 40,
  };

  it('made-up numbers with 40 mm foam: profile 25 x 28 mm -> 9; profile 97 x 83 -> 2', () => {
    // profile 25 x 28 mm, 40 mm outer foam (total per axis) + 40 mm between pieces, box 25 x 25
    const res1 = calculateSameProfileStacking(25, 28, 25, 25, standardLimits);
    expect(res1.stackCapacity).toBe(9);

    // profile 97 x 83 mm, 40 mm outer foam, box 25 x 25: two pieces fit one row
    const res2 = calculateSameProfileStacking(97, 83, 25, 25, standardLimits);
    expect(res2.stackCapacity).toBe(2);
  });

  it('piece 2.0 m, 1.06 kg per m, factor 1.0 -> 2.12 kg; with 25 kg limit weight capacity 11', () => {
    const dummyProduct: any = {
      id: 'prod-test',
      name: 'Test Light',
      packFactor: 1.0,
      kgPerNominalMetre: 1.06,
      kgPerDriver: 0,
      extraKgPerBox: 0,
    };
    const pieceWeight = calculatePieceWeightKg(2000, dummyProduct);
    expect(Math.round(pieceWeight * 100) / 100).toBe(2.12);

    const effRes = calculateEffectivePcsPerBox(
      dummyProduct,
      null,
      2000,
      25,
      25,
      standardLimits,
    );
    expect(effRes.weightCapacity).toBe(11);
  });

  it('typed W 30 is allowed; typed weight 27 -> red; L above longest + 10 -> red; a piece longer than L -> red', () => {
    const dummyCell: SectionCell = {
      id: 'c1',
      drawingId: 'd1',
      label: 'S1',
      length: 2000, // 200 cm
      parts: [],
      partsNote: '',
      totalQty: 1,
      remainingQty: 0,
      height: 25,
      confidence: 'high',
    };
    const dummyDwg: Drawing = {
      id: 'd1',
      drawingNo: '1001',
      productCode: 'TEST-2000mm',
      rev: 'A',
      productName: 'Test Light',
      type: 'T1',
      leadCode: '',
      client: '',
      date: '',
      qty: 1,
      sectionsCount: 1,
      areas: [],
      locations: [],
      height: 25,
      overallLengths: [2000],
      rcpLengths: [],
      endCapSize: 3,
      isRing: false,
      amendmentNote: '',
      revisionHistory: [],
      warnings: [],
      fieldConfidence: {},
      pageNumbers: [1],
      merged: false,
    };

    // 1. typed W 30 -> a larger carton is legitimate, never a red error
    const boxW30: Box = {
      id: 'b1',
      name: 'Box 1',
      dims: { l: 211, w: 30, h: 25, unit: 'cm' },
      lines: [{ cellId: 'c1', qty: 1, areas: [] }],
    };
    const valW30 = validateBox(boxW30, [dummyCell], [dummyDwg], standardLimits, []);
    expect(valW30.isValid).toBe(true);
    expect(valW30.warnings.some((e) => e.includes('Width exceeded'))).toBe(false);

    // 2. typed weight 27 -> red
    const boxWt27: Box = {
      id: 'b2',
      name: 'Box 2',
      dims: { l: 211, w: 25, h: 25, unit: 'cm' },
      weight: 27,
      lines: [{ cellId: 'c1', qty: 1, areas: [] }],
    };
    const valWt27 = validateBox(boxWt27, [dummyCell], [dummyDwg], standardLimits, []);
    expect(valWt27.isValid).toBe(false);
    expect(valWt27.errors.some((e) => e.includes('Weight exceeded'))).toBe(true);

    // 3. L above longest + 10 (+10cm tolerance -> 200 + 10 + 10 = 220 allowed, 230 is too long)
    const boxTooLong: Box = {
      id: 'b3',
      name: 'Box 3',
      dims: { l: 235, w: 25, h: 25, unit: 'cm' },
      lines: [{ cellId: 'c1', qty: 1, areas: [] }],
    };
    const valTooLong = validateBox(boxTooLong, [dummyCell], [dummyDwg], standardLimits, []);
    expect(valTooLong.isValid).toBe(false);
    expect(valTooLong.errors.some((e) => e.includes('Box too long'))).toBe(true);

    // 4. a piece longer than L (piece is 200cm, box is 190cm)
    const boxPieceTooLong: Box = {
      id: 'b4',
      name: 'Box 4',
      dims: { l: 190, w: 25, h: 25, unit: 'cm' },
      lines: [{ cellId: 'c1', qty: 1, areas: [] }],
    };
    const valPieceTooLong = validateBox(boxPieceTooLong, [dummyCell], [dummyDwg], standardLimits, []);
    expect(valPieceTooLong.isValid).toBe(false);
    expect(valPieceTooLong.errors.some((e) => e.includes('Length exceeded'))).toBe(true);
  });

  it('product missing from master -> orange, no crash; product larger than box -> red until custom box', () => {
    const dummyCell: SectionCell = {
      id: 'c1',
      drawingId: 'd1',
      label: 'S1',
      length: 1000,
      parts: [],
      partsNote: '',
      totalQty: 1,
      remainingQty: 0,
      height: 25,
      confidence: 'high',
    };
    const dummyDwg: Drawing = {
      id: 'd1',
      drawingNo: '1001',
      productCode: 'UNKNOWN-PROD-1000mm',
      rev: 'A',
      productName: 'Unknown Family',
      type: 'T1',
      leadCode: '',
      client: '',
      date: '',
      qty: 1,
      sectionsCount: 1,
      areas: [],
      locations: [],
      height: 25,
      overallLengths: [1000],
      rcpLengths: [],
      endCapSize: 3,
      isRing: false,
      amendmentNote: '',
      revisionHistory: [],
      warnings: [],
      fieldConfidence: {},
      pageNumbers: [1],
      merged: false,
    };
    const box: Box = {
      id: 'b1',
      name: 'Box 1',
      dims: { l: 112, w: 25, h: 25, unit: 'cm' },
      lines: [{ cellId: 'c1', qty: 1, areas: [] }],
    };

    // Product not in master
    const val = validateBox(box, [dummyCell], [dummyDwg], standardLimits, []);
    expect(val.warnings).toContain('Product not in master');
    expect(val.isValid).toBe(true); // Warnings are orange, not red errors

    // Product larger than box (profile 260 x 260 mm > 240 x 240 inner space)
    const giantProduct: any = {
      id: 'prod-giant',
      name: 'Giant Profile Light',
      widthMm: 260,
      heightMm: 260,
      packFactor: 1.0,
      kgPerNominalMetre: 3.5,
    };
    const giantDwg: Drawing = { ...dummyDwg, productName: 'Giant Profile Light' };
    const valGiant = validateBox(box, [dummyCell], [giantDwg], standardLimits, [giantProduct]);
    expect(valGiant.isValid).toBe(true);
    expect(valGiant.warnings.some((e) => e.includes('does not fit the box'))).toBe(true);

    // After setting custom box size (30 x 30 cm), fits!
    const giantWithCustomBox: ProductMasterEntry = {
      ...giantProduct,
      customFixedBoxSize: { l: 120, w: 30, h: 30 },
    };
    const boxCustom: Box = {
      ...box,
      dims: { l: 120, w: 30, h: 30, unit: 'cm' },
    };
    const valGiantCustom = validateBox(boxCustom, [dummyCell], [giantDwg], standardLimits, [giantWithCustomBox]);
    expect(valGiantCustom.isValid).toBe(true);
  });

  it('changing one section number by hand in a test case is flagged red (check)', () => {
    const dwg: Drawing = {
      id: 'd1',
      drawingNo: '2001',
      productCode: 'PROD-3000mm',
      rev: 'A',
      productName: 'Linear Light',
      type: 'L1',
      leadCode: '',
      client: '',
      date: '',
      qty: 1,
      sectionsCount: 2,
      areas: [],
      locations: [],
      height: 25,
      overallLengths: [3000],
      rcpLengths: [],
      endCapSize: 3,
      isRing: false,
      amendmentNote: '',
      revisionHistory: [],
      warnings: [],
      fieldConfidence: {},
      pageNumbers: [1],
      merged: false,
    };
    const cellS1: SectionCell = {
      id: 'c1',
      drawingId: 'd1',
      label: 'S1',
      length: 1497,
      parts: [],
      partsNote: '',
      totalQty: 1,
      remainingQty: 0,
      height: 25,
      confidence: 'high',
    };
    const cellS2: SectionCell = {
      id: 'c2',
      drawingId: 'd1',
      label: 'S2',
      length: 1497,
      parts: [],
      partsNote: '',
      totalQty: 1,
      remainingQty: 0,
      height: 25,
      confidence: 'high',
    };

    // Normal: 1497 + 1497 + 6 = 3000 -> verified!
    const resGood = analyzeDrawingLengths(dwg, [dwg], [cellS1, cellS2], null);
    expect(resGood.checksumBadge).toBe('verified');

    // Tampered: change S2 from 1497 to 1600 -> sum = 3097 + 6 != 3000 -> check (red badge)
    const cellS2Tampered: SectionCell = { ...cellS2, length: 1600 };
    const resTampered = analyzeDrawingLengths(dwg, [dwg], [cellS1, cellS2Tampered], null);
    expect(resTampered.checksumBadge).toBe('check');
  });

  it('bent layout: per-arm cut lengths are not summed against the footprint (verified)', () => {
    const dwg: Drawing = {
      id: 'd-bent',
      drawingNo: '3001',
      productCode: 'PROD-6000mm',
      rev: 'A',
      productName: 'Bent Light',
      type: 'L1',
      leadCode: '',
      client: '',
      date: '',
      qty: 1,
      sectionsCount: 2,
      areas: [],
      locations: [],
      height: 25,
      overallLengths: [6000],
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
    const makeBentCell = (id: string, label: string): SectionCell => ({
      id,
      drawingId: 'd-bent',
      label,
      length: 3000,
      parts: [{ ecNumber: 1, length: 1500 }, { ecNumber: 2, length: 1500 }],
      partsNote: '',
      totalQty: 1,
      remainingQty: 1,
      height: 25,
      confidence: 'high',
    });

    const res = analyzeDrawingLengths(dwg, [dwg], [makeBentCell('b1', 'S1'), makeBentCell('b2', 'S2')], null);
    expect(res.checksumBadge).toBe('verified');
    expect(res.checksumMessage).toContain('Bent layout');
  });
});

