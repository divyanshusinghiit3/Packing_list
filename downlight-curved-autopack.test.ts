import { describe, it, expect } from 'vitest';
import { computeAutoPack } from '../src/model/autopack';
import { validateBox } from '../src/model/boxValidation';
import { DEFAULT_PACKING_LIMITS } from '../src/model/limits';
import { DOWNLIGHT_BOX_DIMS } from '../src/config/profileCatalog';

describe('Downlight & Curved/Arc AutoPack and Validation', () => {
  it('auto-packs downlight units into standard 60 x 60 x 16 cm boxes', () => {
    const drawing: any = {
      id: 'd-dl-1',
      drawingNo: 'DWG-DL-01',
      productCode: 'MOONFULL-DOWNLIGHT-30W',
      productName: 'Moonfull Downlight',
      qty: 4,
      sectionsCount: 1,
      locations: [
        { id: 'loc-1', lightNo: '1', qty: 1, status: 'verified' },
        { id: 'loc-2', lightNo: '2', qty: 1, status: 'verified' },
        { id: 'loc-3', lightNo: '3', qty: 1, status: 'verified' },
        { id: 'loc-4', lightNo: '4', qty: 1, status: 'verified' },
      ],
      areas: [{ name: 'Lobby', qty: 4 }],
    };

    const cell: any = {
      id: 'c-dl-1',
      drawingId: 'd-dl-1',
      label: 'S1',
      shape: 'curved',
      radius: 300,
      arcLength: 1884,
      length: 1884,
      height: 120,
      totalQty: 4,
      remainingQty: 4,
    };

    const res = computeAutoPack({
      drawings: [drawing],
      cells: [cell],
      existingBoxes: [],
      limits: DEFAULT_PACKING_LIMITS,
    } as any);

    expect(res.boxesToCreate.length).toBeGreaterThan(0);
    for (const b of res.boxesToCreate) {
      expect(b.dims?.l).toBe(DOWNLIGHT_BOX_DIMS.l);
      expect(b.dims?.w).toBe(DOWNLIGHT_BOX_DIMS.w);
      expect(b.dims?.h).toBe(DOWNLIGHT_BOX_DIMS.h);
      expect(b.boxType).toBe('flat');

      // Validate box against validation rules
      const val = validateBox(b, [cell], [drawing], DEFAULT_PACKING_LIMITS, []);
      const smallerErr = val.errors.find((e) => e.includes('smaller than needed'));
      expect(smallerErr).toBeUndefined();
    }
  });

  it('validates downlight box with 10-20mm tolerance without false errors or warnings', () => {
    const drawing: any = {
      id: 'd-dl-2',
      drawingNo: 'DWG-DL-02',
      productCode: 'DL-ARA-CYLINDER',
      qty: 2,
      locations: [{ id: 'loc-1', lightNo: '1', qty: 2, status: 'verified' }],
    };

    const cell: any = {
      id: 'c-dl-2',
      drawingId: 'd-dl-2',
      label: 'S1',
      shape: 'curved',
      radius: 200,
      length: 1256,
      height: 100,
      totalQty: 2,
      remainingQty: 0,
    };

    // Standard 60 x 60 x 16 box
    const stdBox: any = {
      id: 'b-dl-std',
      name: 'Box 1',
      lines: [{ cellId: 'c-dl-2', qty: 2, locationId: 'loc-1' }],
      dims: { l: 60, w: 60, h: 16, unit: 'cm' },
    };
    const stdVal = validateBox(stdBox, [cell], [drawing], DEFAULT_PACKING_LIMITS, []);
    expect(stdVal.errors.filter((e) => e.includes('downlight'))).toHaveLength(0);

    // Box at tolerance limit: 58 x 58 x 14 (allowed without error)
    const minBox: any = {
      id: 'b-dl-min',
      name: 'Box 2',
      lines: [{ cellId: 'c-dl-2', qty: 2, locationId: 'loc-1' }],
      dims: { l: 58, w: 58, h: 14, unit: 'cm' },
    };
    const minVal = validateBox(minBox, [cell], [drawing], DEFAULT_PACKING_LIMITS, []);
    expect(minVal.errors.filter((e) => e.includes('downlight'))).toHaveLength(0);

    // Box at upper tolerance limit: 62 x 62 x 18 (allowed without warning)
    const maxBox: any = {
      id: 'b-dl-max',
      name: 'Box 3',
      lines: [{ cellId: 'c-dl-2', qty: 2, locationId: 'loc-1' }],
      dims: { l: 62, w: 62, h: 18, unit: 'cm' },
    };
    const maxVal = validateBox(maxBox, [cell], [drawing], DEFAULT_PACKING_LIMITS, []);
    expect(maxVal.warnings.filter((e) => e.includes('downlight'))).toHaveLength(0);

    // Box below minimum (e.g. 50 x 50 x 10) should fail
    const tooSmallBox: any = {
      id: 'b-dl-small',
      name: 'Box 4',
      lines: [{ cellId: 'c-dl-2', qty: 2, locationId: 'loc-1' }],
      dims: { l: 50, w: 50, h: 10, unit: 'cm' },
    };
    const smallVal = validateBox(tooSmallBox, [cell], [drawing], DEFAULT_PACKING_LIMITS, []);
    expect(smallVal.errors.some((e) => e.includes('downlight box needs approx'))).toBe(true);
  });

  it('packs curved and arc sections sequence-wise light by light without mixing lights out of order', () => {
    // 2 units of a curved fixture (e.g. Arc ring with 2 segments: S1 and S2)
    const drawing: any = {
      id: 'd-arc-1',
      drawingNo: 'DWG-ARC-01',
      productCode: 'ARCUS-SUSPENDED',
      productName: 'Arcus Suspended',
      qty: 2,
      sectionsCount: 2,
      locations: [
        { id: 'loc-1', lightNo: '1', qty: 1, status: 'verified' },
        { id: 'loc-2', lightNo: '2', qty: 1, status: 'verified' },
      ],
      areas: [{ name: 'Atrium', qty: 2 }],
    };

    const cell1: any = {
      id: 'c-arc-s1',
      drawingId: 'd-arc-1',
      label: 'S1',
      shape: 'curved',
      radius: 1000,
      arcLength: 1570,
      length: 1570,
      totalQty: 2,
      remainingQty: 2,
    };

    const cell2: any = {
      id: 'c-arc-s2',
      drawingId: 'd-arc-1',
      label: 'S2',
      shape: 'curved',
      radius: 1000,
      arcLength: 1570,
      length: 1570,
      totalQty: 2,
      remainingQty: 2,
    };

    const res = computeAutoPack({
      drawings: [drawing],
      cells: [cell1, cell2],
      existingBoxes: [],
      limits: DEFAULT_PACKING_LIMITS,
    } as any);

    expect(res.boxesToCreate.length).toBeGreaterThanOrEqual(1);

    // If both fit in Box 1, verify Light 1 (S1, S2) is packed first, followed by Light 2
    const firstBox = res.boxesToCreate[0]!;
    const lightNos = firstBox.lines.map((l) => l.lightNo);
    
    // Check that sections from the same light stay together
    if (lightNos.includes('1') && lightNos.includes('2')) {
      const idxL1 = lightNos.lastIndexOf('1');
      const idxL2 = lightNos.indexOf('2');
      expect(idxL1).toBeLessThan(idxL2);
    }
  });

  it('automatically resolves ARA SMALL 59 and NOVA MEDIUM 62 (MONOPOINT) capacities without skipping', () => {
    const drawingAra: any = {
      id: 'd-6727',
      drawingNo: '6727',
      productName: 'ARA SMALL 59',
      productCode: '6727',
      qty: 36,
      sectionsCount: 1,
      locations: Array.from({ length: 36 }, (_, i) => ({
        id: `loc-ara-${i + 1}`,
        lightNo: `${i + 1}`,
        qty: 1,
        status: 'verified',
      })),
    };

    const cellAra: any = {
      id: 'c-ara-1',
      drawingId: 'd-6727',
      label: 'S1',
      shape: 'straight',
      length: 100,
      totalQty: 36,
      remainingQty: 36,
    };

    const drawingNova: any = {
      id: 'd-6731',
      drawingNo: '6731',
      productName: 'NOVA MEDIUM 62 (MONOPOINT)',
      productCode: '6731',
      qty: 24,
      sectionsCount: 1,
      locations: Array.from({ length: 24 }, (_, i) => ({
        id: `loc-nova-${i + 1}`,
        lightNo: `${i + 1}`,
        qty: 1,
        status: 'verified',
      })),
    };

    const cellNova: any = {
      id: 'c-nova-1',
      drawingId: 'd-6731',
      label: 'S1',
      shape: 'straight',
      length: 150,
      totalQty: 24,
      remainingQty: 24,
    };

    const res = computeAutoPack({
      drawings: [drawingAra, drawingNova],
      cells: [cellAra, cellNova],
      existingBoxes: [],
      rules: [], // No explicit user rule provided!
      limits: DEFAULT_PACKING_LIMITS,
    } as any);

    // Verify no "No packing rule" warnings
    expect(res.warnings).toEqual([]);

    // Verify 6727 and 6731 are both packed
    const summaryAra = res.summaries.find((s) => s.drawing.id === 'd-6727');
    expect(summaryAra).toBeDefined();
    expect(summaryAra?.warning).toBeUndefined();
    expect(summaryAra?.rule?.pcsPerBox).toBe(36);
    expect(summaryAra?.boxesCount).toBe(1);

    const summaryNova = res.summaries.find((s) => s.drawing.id === 'd-6731');
    expect(summaryNova).toBeDefined();
    expect(summaryNova?.warning).toBeUndefined();
    expect(summaryNova?.rule?.pcsPerBox).toBe(24);
    expect(summaryNova?.boxesCount).toBe(1);

    expect(res.boxesToCreate.length).toBe(2);
  });
});
