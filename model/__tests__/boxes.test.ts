import { describe, it, expect } from 'vitest';
import type { Drawing, SectionCell } from '../types';
import {
  createBox,
  addToBoxLine,
  removeFromBoxLine,
  moveLineBetweenBoxes,
  deleteBox,
  boxUnitCount,
  longestSectionInBox,
  ensureBoxDims,
} from '../boxes';

describe('boxes', () => {
  describe('createBox', () => {
    it('creates Box 1, Box 2, etc.', () => {
      const b1 = createBox([]);
      expect(b1.name).toBe('Box 1');
      const b2 = createBox([b1]);
      expect(b2.name).toBe('Box 2');
    });

    it('starts with empty lines', () => {
      const b = createBox([]);
      expect(b.lines).toEqual([]);
    });
  });

  describe('addToBoxLine', () => {
    it('creates a new line if cell not in box', () => {
      const box = createBox([]);
      const updated = addToBoxLine(box, 'cell-1', 1, ['Living Room']);
      expect(updated.lines.length).toBe(1);
      expect(updated.lines[0]).toEqual({
        cellId: 'cell-1',
        qty: 1,
        areas: ['Living Room'],
      });
    });

    it('increments existing line qty', () => {
      const box = createBox([]);
      const step1 = addToBoxLine(box, 'cell-1', 1, ['Living Room']);
      const step2 = addToBoxLine(step1, 'cell-1', 1, ['Living Room']);
      expect(step2.lines.length).toBe(1);
      expect(step2.lines[0]!.qty).toBe(2);
    });

    it('S1 of 6594 and S1 of 6595 make two separate lines', () => {
      const box = createBox([]);
      const step1 = addToBoxLine(box, 'cell-6594-S1', 1, ['Bedroom 1']);
      const step2 = addToBoxLine(step1, 'cell-6595-S1', 1, ['Bedroom 3']);
      expect(step2.lines.length).toBe(2);
      expect(step2.lines[0]!.cellId).toBe('cell-6594-S1');
      expect(step2.lines[1]!.cellId).toBe('cell-6595-S1');
    });
  });

  describe('removeFromBoxLine', () => {
    it('decrements qty and removes areas from end', () => {
      let box = createBox([]);
      box = addToBoxLine(box, 'cell-1', 2, ['Room A', 'Room B']);
      const { box: updated, removedAreas } = removeFromBoxLine(box, 'cell-1', 1);
      expect(updated.lines[0]!.qty).toBe(1);
      expect(updated.lines[0]!.areas).toEqual(['Room A']);
      expect(removedAreas).toEqual(['Room B']);
    });

    it('removes the line entirely when qty reaches 0', () => {
      let box = createBox([]);
      box = addToBoxLine(box, 'cell-1', 1, ['Room A']);
      const { box: updated } = removeFromBoxLine(box, 'cell-1', 1);
      expect(updated.lines.length).toBe(0);
    });

    it('throws when line does not exist', () => {
      const box = createBox([]);
      expect(() => removeFromBoxLine(box, 'cell-x', 1)).toThrow();
    });
  });

  describe('moveLineBetweenBoxes', () => {
    it('transfers units from source to target', () => {
      let box1 = createBox([]);
      box1 = addToBoxLine(box1, 'cell-1', 2, ['A', 'B']);
      const box2 = createBox([box1]);

      const { source, target } = moveLineBetweenBoxes(box1, box2, 'cell-1', 1);
      expect(source.lines[0]!.qty).toBe(1);
      expect(target.lines[0]!.qty).toBe(1);
      expect(target.lines[0]!.areas).toEqual(['B']);
    });
  });

  describe('deleteBox', () => {
    it('returns all cell-qty pairs for restoration', () => {
      let box = createBox([]);
      box = addToBoxLine(box, 'cell-1', 2, ['A', 'B']);
      box = addToBoxLine(box, 'cell-2', 1, ['C']);
      const toRestore = deleteBox(box);
      expect(toRestore).toEqual([
        { cellId: 'cell-1', qty: 2 },
        { cellId: 'cell-2', qty: 1 },
      ]);
    });
  });

  describe('boxUnitCount', () => {
    it('sums all line quantities', () => {
      let box = createBox([]);
      box = addToBoxLine(box, 'cell-1', 2, ['A', 'B']);
      box = addToBoxLine(box, 'cell-2', 3, ['C', 'D', 'E']);
      expect(boxUnitCount(box)).toBe(5);
    });
  });

  describe('longestSectionInBox', () => {
    it('returns the longest simple length', () => {
      const cellLengths = new Map([
        ['cell-1', '2003'],
        ['cell-2', '1553'],
      ]);
      let box = createBox([]);
      box = addToBoxLine(box, 'cell-1', 1, []);
      box = addToBoxLine(box, 'cell-2', 1, []);
      expect(longestSectionInBox(box, cellLengths)).toBe(2003);
    });

    it('handles compound lengths like 437+469', () => {
      const cellLengths = new Map([
        ['cell-1', '437+469'],
        ['cell-2', '500'],
      ]);
      let box = createBox([]);
      box = addToBoxLine(box, 'cell-1', 1, []);
      box = addToBoxLine(box, 'cell-2', 1, []);
      expect(longestSectionInBox(box, cellLengths)).toBe(906);
    });
  });

  describe('dragging S1 of 6594 twice creates correct box line', () => {
    it('produces qty 2 line', () => {
      let box = createBox([]);
      box = addToBoxLine(box, 'fix-cell-6594-S1', 1, ['Bedroom 1']);
      box = addToBoxLine(box, 'fix-cell-6594-S1', 1, ['Bedroom 2']);
      expect(box.lines.length).toBe(1);
      expect(box.lines[0]!.qty).toBe(2);
      expect(box.lines[0]!.areas).toEqual(['Bedroom 1', 'Bedroom 2']);
    });
  });

  describe('ensureBoxDims reversion when curved piece is added then removed', () => {
    it('reverts flat dimensions back to straight standard 25x25 profile when curved piece is removed', () => {
      const straightDrawing = {
        id: 'dwg-straight',
        drawingNo: '1001',
        qty: 1,
        sectionsCount: 1,
        productName: 'LPL1SASY',
        productCode: 'LPL1SASY',
      } as unknown as Drawing;
      const straightCell = {
        id: 'cell-straight',
        drawingId: 'dwg-straight',
        label: 'S1',
        length: 1200,
        totalQty: 1,
        remainingQty: 0,
      } as unknown as SectionCell;

      const curvedDrawing = {
        id: 'dwg-curved',
        drawingNo: '1002',
        qty: 1,
        sectionsCount: 1,
        productName: 'LPL1R',
        productCode: 'LPL1R',
      } as unknown as Drawing;
      const curvedCell = {
        id: 'cell-curved',
        drawingId: 'dwg-curved',
        label: 'S1',
        length: 1500,
        shape: 'curved',
        radius: 1000,
        arcLength: 1570,
        totalQty: 1,
        remainingQty: 0,
      } as unknown as SectionCell;

      const allCells = [straightCell, curvedCell];
      const allDrawings = [straightDrawing, curvedDrawing];

      // 1. Box with straight piece: dimensions should be straight (128 x 25 x 25)
      let box = createBox([]);
      box = addToBoxLine(box, straightCell.id, 1, []);
      box = ensureBoxDims(box, allCells, null, allDrawings);
      expect(box.boxType).toBe('straight');
      expect(box.dims?.w).toBe(25);
      expect(box.dims?.h).toBe(25);
      expect(box.dims?.l).toBe(128);

      // 2. Mistakenly enter curved piece: box becomes flat with large width
      box = addToBoxLine(box, curvedCell.id, 1, []);
      box = ensureBoxDims(box, allCells, null, allDrawings);
      expect(box.boxType).toBe('flat');
      expect(box.dims?.w).toBeGreaterThan(25);

      // 3. Remove curved piece: box MUST revert back to straight profile (128 x 25 x 25 cm)
      const { box: boxAfterRemoval } = removeFromBoxLine(box, curvedCell.id, 1);
      const revertedBox = ensureBoxDims(boxAfterRemoval, allCells, null, allDrawings);
      expect(revertedBox.boxType).toBe('straight');
      expect(revertedBox.dims?.w).toBe(25);
      expect(revertedBox.dims?.h).toBe(25);
      expect(revertedBox.dims?.l).toBe(128);

      // 4. If straight piece is also removed (box becomes empty), resets to 0 x 25 x 25
      const { box: emptyBox } = removeFromBoxLine(revertedBox, straightCell.id, 1);
      const resetBox = ensureBoxDims(emptyBox, allCells, null, allDrawings);
      expect(resetBox.boxType).toBe('straight');
      expect(resetBox.dims?.w).toBe(25);
      expect(resetBox.dims?.h).toBe(25);
      expect(resetBox.dims?.l).toBe(0);
    });
  });
});
