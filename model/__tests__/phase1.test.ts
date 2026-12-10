import { describe, it, expect } from 'vitest';
import { FIXTURE_DRAWINGS, FIXTURE_CELLS } from '../__fixtures__/sample';
import { isDuplicateDrawingNo } from '../drawings';
import { decrementCellQty } from '../cells';
import { createBox, addToBoxLine } from '../boxes';
import { validateDrawingNoUnique } from '../validation';

describe('Phase 1 Core Flow Integration Tests', () => {
  it('fixture has 5 drawings and 17 total units', () => {
    expect(FIXTURE_DRAWINGS.length).toBe(5);

    // Total units: sum of totalQty across all cells
    const totalUnits = FIXTURE_CELLS.reduce((sum, c) => sum + c.totalQty, 0);
    expect(totalUnits).toBe(17);
  });

  it('dragging S1 of 6594 twice gives x0 and box line 6594 | S1 | x2', () => {
    const s1Cell = FIXTURE_CELLS.find((c) => c.id === 'fix-cell-6594-S1')!;
    expect(s1Cell.remainingQty).toBe(2);

    let cell = decrementCellQty(s1Cell, 1);
    expect(cell.remainingQty).toBe(1);

    cell = decrementCellQty(cell, 1);
    expect(cell.remainingQty).toBe(0);

    let box = createBox([]);
    box = addToBoxLine(box, s1Cell.id, 1, ['Bedroom 1']);
    box = addToBoxLine(box, s1Cell.id, 1, ['Bedroom 2']);

    expect(box.lines.length).toBe(1);
    expect(box.lines[0]!.cellId).toBe(s1Cell.id);
    expect(box.lines[0]!.qty).toBe(2);
    expect(box.lines[0]!.areas).toEqual(['Bedroom 1', 'Bedroom 2']);
  });

  it('importing fixture twice adds nothing (duplicate drawing detection)', () => {
    const existing = [...FIXTURE_DRAWINGS];
    for (const d of FIXTURE_DRAWINGS) {
      expect(isDuplicateDrawingNo(d.drawingNo, existing)).toBe(true);
    }
  });

  it('renaming 6595 to 6594 is blocked by validation', () => {
    const d6595 = FIXTURE_DRAWINGS.find((d) => d.drawingNo === '6595')!;
    const validation = validateDrawingNoUnique('6594', FIXTURE_DRAWINGS, d6595.id);
    expect(validation.valid).toBe(false);
    expect(validation.message).toContain('already exists');
  });

  it('S1 of 6594 and S1 of 6595 in one box make two separate lines (no mixing)', () => {
    const cell6594 = FIXTURE_CELLS.find((c) => c.id === 'fix-cell-6594-S1')!;
    const cell6595 = FIXTURE_CELLS.find((c) => c.id === 'fix-cell-6595-S1')!;

    let box = createBox([]);
    box = addToBoxLine(box, cell6594.id, 1, ['Bedroom 1']);
    box = addToBoxLine(box, cell6595.id, 1, ['Bedroom 3']);

    expect(box.lines.length).toBe(2);
    expect(box.lines[0]!.cellId).toBe(cell6594.id);
    expect(box.lines[0]!.qty).toBe(1);
    expect(box.lines[1]!.cellId).toBe(cell6595.id);
    expect(box.lines[1]!.qty).toBe(1);
  });
});
