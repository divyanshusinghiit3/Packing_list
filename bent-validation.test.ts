import { describe, it, expect } from 'vitest';
import { validateBox } from '../src/model/boxValidation';
import { DEFAULT_PACKING_LIMITS } from '../src/model/limits';

describe('Bent Box Validation & Dimensions Harmony', () => {
  it('does not show false "smaller than needed" warning when box matches suggested dimensions', () => {
    const drawing: any = {
      id: 'd-bent-1',
      drawingNo: 'DWG-BENT-10',
      productCode: 'LPLR1CT',
      productName: 'LPLR1CT',
      qty: 2,
      sectionsCount: 1,
      locations: [{ id: 'loc-1', qty: 2, status: 'verified' }],
      areas: [{ name: 'A1', qty: 2 }],
    };

    const cell: any = {
      id: 'c-bent-1',
      drawingId: 'd-bent-1',
      label: 'S1',
      length: 1009,
      height: 35,
      shape: 'bent',
      arms: [1009, 520],
      angle: 90,
      startConnector: false,
      endConnector: false,
      totalQty: 2,
      remainingQty: 0,
      parts: [
        { ecNumber: 1, length: 1009 },
        { ecNumber: 1, length: 520 },
      ],
    };

    // Box has 2 pcs of this bent cell and dimensions 111 x 62 x 26 cm
    // (58 mm profile x 2 layers + 40 mm gap + 100 mm foam).
    const box: any = {
      id: 'b-10',
      name: 'Box 10',
      lines: [{ cellId: 'c-bent-1', qty: 2, locationId: 'loc-1' }],
      dims: { l: 111, w: 62, h: 26, unit: 'cm' },
    };

    const res = validateBox(box, [cell], [drawing], DEFAULT_PACKING_LIMITS, []);

    // Validation should NOT have "smaller than needed" error!
    const smallerThanNeededErr = res.errors.find((e) => e.includes('smaller than needed'));
    expect(smallerThanNeededErr).toBeUndefined();
  });

  it('correctly reports "smaller than needed" with matching plan dimensions when box is genuinely undersized', () => {
    const drawing: any = {
      id: 'd-bent-2',
      drawingNo: 'DWG-BENT-10',
      productCode: 'LPLR1CT',
      productName: 'LPLR1CT',
      qty: 2,
      sectionsCount: 1,
      locations: [{ id: 'loc-1', qty: 2, status: 'verified' }],
      areas: [{ name: 'A1', qty: 2 }],
    };

    const cell: any = {
      id: 'c-bent-2',
      drawingId: 'd-bent-2',
      label: 'S1',
      length: 1009,
      height: 35,
      shape: 'bent',
      arms: [1009, 520],
      angle: 90,
      startConnector: false,
      endConnector: false,
      totalQty: 2,
      remainingQty: 0,
    };

    // Box is 100 x 50 x 20 (smaller than 111 x 62 x 26)
    const box: any = {
      id: 'b-11',
      name: 'Box 11',
      lines: [{ cellId: 'c-bent-2', qty: 2, locationId: 'loc-1' }],
      dims: { l: 100, w: 50, h: 20, unit: 'cm' },
    };

    const res = validateBox(box, [cell], [drawing], DEFAULT_PACKING_LIMITS, []);
    const smallerThanNeededErr = res.errors.find((e) => e.includes('smaller than needed'));
    expect(smallerThanNeededErr).toBeDefined();
    expect(smallerThanNeededErr).toContain('111 × 62 × 26 cm');
  });
});
