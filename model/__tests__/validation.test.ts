import { describe, it, expect } from 'vitest';
import { FIXTURE_DRAWINGS, FIXTURE_CELLS } from '../__fixtures__/sample';
import type { Drawing, SectionCell } from '../types';
import type { ProductMasterEntry } from '../productMaster';
import { DEFAULT_PACKING_LIMITS } from '../limits';
import {
  validateDrawingNoUnique,
  hasBoxedQuantity,
  getAllUnpacked,
  validateAllPacked,
} from '../validation';
import { addToBoxLine, createBox } from '../boxes';
import { checkProspectiveBoxLimits, validateBox } from '../boxValidation';

describe('validation', () => {
  describe('validateDrawingNoUnique', () => {
    it('accepts unique number', () => {
      const result = validateDrawingNoUnique('9999', FIXTURE_DRAWINGS);
      expect(result.valid).toBe(true);
    });

    it('rejects duplicate number', () => {
      const result = validateDrawingNoUnique('6594', FIXTURE_DRAWINGS);
      expect(result.valid).toBe(false);
    });

    it('rejects empty string', () => {
      const result = validateDrawingNoUnique('', FIXTURE_DRAWINGS);
      expect(result.valid).toBe(false);
    });

    it('accepts own id when editing', () => {
      const result = validateDrawingNoUnique(
        '6594',
        FIXTURE_DRAWINGS,
        'fix-draw-6594',
      );
      expect(result.valid).toBe(true);
    });
  });

  describe('hasBoxedQuantity', () => {
    it('returns false with no boxes', () => {
      expect(hasBoxedQuantity('fix-draw-6594', FIXTURE_CELLS, [])).toBe(false);
    });

    it('returns true when items are boxed', () => {
      let box = createBox([]);
      box = addToBoxLine(box, 'fix-cell-6594-S1', 1, ['Bedroom 1']);
      expect(
        hasBoxedQuantity('fix-draw-6594', FIXTURE_CELLS, [box]),
      ).toBe(true);
    });
  });

  describe('getAllUnpacked', () => {
    it('returns all drawings when nothing is packed', () => {
      const unpacked = getAllUnpacked(FIXTURE_DRAWINGS, FIXTURE_CELLS);
      expect(unpacked.length).toBe(FIXTURE_DRAWINGS.length);
    });
  });

  describe('validateAllPacked', () => {
    it('returns not all packed for fresh cells', () => {
      const result = validateAllPacked(FIXTURE_CELLS);
      expect(result.allPacked).toBe(false);
      expect(result.totalRemaining).toBe(17);
    });

    it('returns all packed when all remaining is 0', () => {
      const zeroed = FIXTURE_CELLS.map((c) => ({ ...c, remainingQty: 0 }));
      const result = validateAllPacked(zeroed);
      expect(result.allPacked).toBe(true);
      expect(result.totalRemaining).toBe(0);
    });
  });

  describe('checkProspectiveBoxLimits & real-time warnings', () => {
    const straightDrawing = {
      id: 'dwg-1',
      drawingNo: 'D-01',
      qty: 1,
      sectionsCount: 1,
      productName: 'LPL1SASY',
      productCode: 'LPL1SASY',
    } as unknown as Drawing;
    const straightCell = {
      id: 'c-1',
      drawingId: 'dwg-1',
      label: 'S1',
      length: 1500,
      totalQty: 20,
      remainingQty: 20,
    } as unknown as SectionCell;
    const curvedDrawing = {
      id: 'dwg-2',
      drawingNo: 'D-02',
      qty: 1,
      sectionsCount: 1,
      productName: 'LPL1R',
      productCode: 'LPL1R',
    } as unknown as Drawing;
    const curvedCell = {
      id: 'c-2',
      drawingId: 'dwg-2',
      label: 'S1',
      length: 1200,
      shape: 'curved',
      radius: 900,
      arcLength: 1400,
      totalQty: 5,
      remainingQty: 5,
    } as unknown as SectionCell;
    const productMaster = [
      {
        id: 'p-1',
        name: 'LPL1SASY',
        widthMm: 48,
        heightMm: 88,
        kgPerNominalMetre: 3.5,
        pcsPerBoxRuleCap: 8,
      },
    ] as unknown as ProductMasterEntry[];

    it('detects shape conflict when curved item is entered into box with straight items', () => {
      let box = createBox([]);
      box = addToBoxLine(box, straightCell.id, 1, []);

      const check = checkProspectiveBoxLimits(
        box,
        curvedCell,
        1,
        [straightCell, curvedCell],
        [straightDrawing, curvedDrawing],
        DEFAULT_PACKING_LIMITS,
        productMaster,
      );

      expect(check.wouldExceed).toBe(true);
      expect(check.violations.some((v) => v.includes('Shape conflict'))).toBe(true);
    });

    it('detects stacking capacity exceeded when entering more pieces than allowed', () => {
      let box = createBox([]);
      box = addToBoxLine(box, straightCell.id, 7, []);

      // Adding 3 more when cap is 8 brings total to 10 > 8
      const check = checkProspectiveBoxLimits(
        box,
        straightCell,
        3,
        [straightCell],
        [straightDrawing],
        DEFAULT_PACKING_LIMITS,
        productMaster,
      );

      expect(check.wouldExceed).toBe(true);
      expect(check.violations.some((v) => v.includes('Stacking limit exceeded'))).toBe(true);
    });

    it('allows the 4th piece of a 4 pcs/box pack even when the carton is still at its pre-resize size', () => {
      const lpl2Product = {
        id: 'p-lpl2',
        name: 'LPL2',
        widthMm: 55,
        heightMm: 65,
        kgPerNominalMetre: 3,
        pcsPerBoxRuleCap: 4,
        driverKg: 0,
        extraBoxKg: 0,
      } as unknown as ProductMasterEntry;
      const lpl2Drawing = {
        id: 'dwg-lpl2',
        drawingNo: 'D-LPL2',
        qty: 4,
        sectionsCount: 1,
        productName: 'LPL2',
        productCode: 'LPL2',
        height: 65,
        overallLengths: [2500],
      } as unknown as Drawing;
      const lpl2Cell = {
        id: 'c-lpl2',
        drawingId: 'dwg-lpl2',
        label: 'S1',
        length: 2500,
        height: 65,
        totalQty: 4,
        remainingQty: 1,
      } as unknown as SectionCell;

      // Box was sized for 3 pieces (9 x 14 cm). Adding the 4th must be judged
      // against the 25 x 25 cm carton it will become, not this stale size.
      let box = createBox([]);
      box = { ...box, dims: { l: 260, w: 9, h: 14, unit: 'cm' } };
      box = addToBoxLine(box, lpl2Cell.id, 3, []);

      const check = checkProspectiveBoxLimits(
        box,
        lpl2Cell,
        1,
        [lpl2Cell],
        [lpl2Drawing],
        DEFAULT_PACKING_LIMITS,
        [lpl2Product],
      );

      expect(check.violations.some((v) => v.includes('Stacking limit exceeded'))).toBe(false);
      expect(check.wouldExceed).toBe(false);
    });

    it('detects weight limit exceeded when total weight exceeds 30 kg + tolerance', () => {
      let box = createBox([]);
      // 1.5m * 3.5 kg/m = 5.25 kg per piece. 6 pieces = 31.5 kg > 31 kg (30 + 1 tolerance)
      box = addToBoxLine(box, straightCell.id, 4, []);

      const check = checkProspectiveBoxLimits(
        box,
        straightCell,
        2,
        [straightCell],
        [straightDrawing],
        DEFAULT_PACKING_LIMITS,
        productMaster,
      );

      expect(check.wouldExceed).toBe(true);
      expect(check.violations.some((v) => v.includes('Weight limit exceeded'))).toBe(true);
    });

    it('validateBox reports stacking capacity exceeded on over-packed box', () => {
      let box = createBox([]);
      box = addToBoxLine(box, straightCell.id, 12, []);

      const validation = validateBox(
        box,
        [straightCell],
        [straightDrawing],
        DEFAULT_PACKING_LIMITS,
        productMaster,
      );

      expect(validation.isValid).toBe(false);
      expect(validation.errors.some((e) => e.includes('Stacking capacity exceeded'))).toBe(true);
    });
  });
});
