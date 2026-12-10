import { describe, it, expect } from 'vitest';
import { FIXTURE_CELLS, FIXTURE_DRAWINGS, FIXTURE_EXPECTED } from '../__fixtures__/sample';
import {
  createDefaultCells,
  decrementCellQty,
  incrementCellQty,
  isCellFullyPacked,
  totalRemainingUnits,
  totalUnits,
  cellsForDrawing,
} from '../cells';

describe('cells', () => {
  describe('fixture integrity', () => {
    it('has the expected number of cells', () => {
      expect(FIXTURE_CELLS.length).toBe(FIXTURE_EXPECTED.cellCount);
    });

    it('has the expected total units', () => {
      expect(totalUnits(FIXTURE_CELLS)).toBe(FIXTURE_EXPECTED.totalUnits);
    });

    it('starts with all units remaining', () => {
      expect(totalRemainingUnits(FIXTURE_CELLS)).toBe(FIXTURE_EXPECTED.totalUnits);
    });
  });

  describe('createDefaultCells', () => {
    it('creates the right number of cells from sectionsCount', () => {
      const drawing = FIXTURE_DRAWINGS[1]!; // 6594: 3 sections
      const cells = createDefaultCells(drawing);
      expect(cells.length).toBe(3);
      expect(cells[0]!.label).toBe('S1');
      expect(cells[1]!.label).toBe('S2');
      expect(cells[2]!.label).toBe('S3');
      expect(cells[0]!.totalQty).toBe(2);
    });
  });

  describe('decrementCellQty', () => {
    it('decrements by 1 by default', () => {
      const cell = FIXTURE_CELLS[2]!; // 6594-S1, qty 2
      const updated = decrementCellQty(cell);
      expect(updated.remainingQty).toBe(1);
    });

    it('decrements by N', () => {
      const cell = FIXTURE_CELLS[2]!; // 6594-S1, qty 2
      const updated = decrementCellQty(cell, 2);
      expect(updated.remainingQty).toBe(0);
    });

    it('throws on underflow', () => {
      const cell = { ...FIXTURE_CELLS[2]!, remainingQty: 0 };
      expect(() => decrementCellQty(cell)).toThrow();
    });
  });

  describe('incrementCellQty', () => {
    it('increments remaining (return from box)', () => {
      const cell = { ...FIXTURE_CELLS[2]!, remainingQty: 0 };
      const updated = incrementCellQty(cell);
      expect(updated.remainingQty).toBe(1);
    });

    it('throws on overflow', () => {
      const cell = FIXTURE_CELLS[2]!; // already at max
      expect(() => incrementCellQty(cell)).toThrow();
    });
  });

  describe('isCellFullyPacked', () => {
    it('returns true when remaining is 0', () => {
      const cell = { ...FIXTURE_CELLS[2]!, remainingQty: 0 };
      expect(isCellFullyPacked(cell)).toBe(true);
    });

    it('returns false when remaining > 0', () => {
      expect(isCellFullyPacked(FIXTURE_CELLS[2]!)).toBe(false);
    });
  });

  describe('cellsForDrawing', () => {
    it('returns only cells for a specific drawing', () => {
      const cells = cellsForDrawing(FIXTURE_CELLS, 'fix-draw-6594');
      expect(cells.length).toBe(3);
      expect(cells.every((c) => c.drawingId === 'fix-draw-6594')).toBe(true);
    });
  });

  describe('drag S1 of 6594 twice', () => {
    it('gives x0 remaining and a fully packed cell', () => {
      const cell = FIXTURE_CELLS[2]!; // 6594-S1, qty 2
      const after1 = decrementCellQty(cell);
      expect(after1.remainingQty).toBe(1);
      const after2 = decrementCellQty(after1);
      expect(after2.remainingQty).toBe(0);
      expect(isCellFullyPacked(after2)).toBe(true);
    });
  });
});
