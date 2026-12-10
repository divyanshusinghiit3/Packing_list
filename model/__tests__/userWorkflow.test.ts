import { describe, it, expect } from 'vitest';
import {
  createCustomDrawing,
  isDuplicateDrawingNo,
} from '../drawings';
import {
  createCellsForDrawing,
  decrementCellQty,
  incrementCellQty,
  isCellFullyPacked,
  updateCellField,
  addCellToDrawing,
} from '../cells';
import {
  createBox,
  addToBoxLine,
  removeFromBoxLine,
} from '../boxes';

describe('User Workflow: Drawing creation, cell quantity decrement, box packing & isolation', () => {
  it('1. Creates a drawing with unique drawing number, type, area, and quantity 4', () => {
    const drawing1 = createCustomDrawing({
      drawingNo: 'DWG-4001',
      rev: 'A',
      productName: 'Linear Architectural Profile',
      type: 'Extruded Profile',
      qty: 4,
      areas: [{ name: 'Ground Floor Lobby', qty: 4 }],
    });

    expect(drawing1.drawingNo).toBe('DWG-4001');
    expect(drawing1.qty).toBe(4);
    expect(drawing1.type).toBe('Extruded Profile');
    expect(drawing1.areas[0]!.name).toBe('Ground Floor Lobby');

    // Duplicate check prevents using same drawing number
    const isDup = isDuplicateDrawingNo('dwg-4001', [drawing1]);
    expect(isDup).toBe(true);

    const isDifferent = isDuplicateDrawingNo('DWG-4002', [drawing1]);
    expect(isDifferent).toBe(false);
  });

  it('2. Creates each and every cell for each section with initial quantity 4', () => {
    const drawing = createCustomDrawing({
      drawingNo: 'DWG-4001',
      qty: 4,
      type: 'Profile',
      areas: [{ name: 'Zone A', qty: 4 }],
    });

    const sections = [
      { label: 'S1', length: '2400' },
      { label: 'S2', length: '2400' },
      { label: 'S3', length: '1800' },
      { label: 'S4', length: '1200' },
    ];

    const cells = createCellsForDrawing(drawing, sections);

    expect(cells).toHaveLength(4);
    expect(cells.map((c: { label: string }) => c.label)).toEqual(['S1', 'S2', 'S3', 'S4']);
    expect(cells.map((c: { length: number }) => c.length)).toEqual([2400, 2400, 1800, 1200]);

    // All cells must have totalQty 4 and remainingQty 4
    for (const cell of cells) {
      expect(cell.totalQty).toBe(4);
      expect(cell.remainingQty).toBe(4);
      expect(cell.type).toBe('Profile');
      expect(cell.area).toBe('Zone A');
      expect(isCellFullyPacked(cell)).toBe(false);
    }
  });

  it('3. Dragging/packing cell into box decrements quantity (4 -> 3 -> 2 -> 1 -> 0) and disables when fully packed', () => {
    const drawing = createCustomDrawing({
      drawingNo: 'DWG-4001',
      qty: 4,
      type: 'Profile',
    });

    let cellS1 = createCellsForDrawing(drawing, [{ label: 'S1', length: '2400' }])[0]!;
    expect(cellS1.remainingQty).toBe(4);

    let box1 = createBox([]);
    expect(box1.name).toBe('Box 1');
    expect(box1.lines).toHaveLength(0);

    // Pack 1 unit (simulates first drag & drop)
    cellS1 = decrementCellQty(cellS1, 1);
    box1 = addToBoxLine(box1, cellS1.id, 1, ['Zone A']);

    expect(cellS1.remainingQty).toBe(3);
    expect(box1.lines[0]!.qty).toBe(1);
    expect(isCellFullyPacked(cellS1)).toBe(false);

    // Pack second unit
    cellS1 = decrementCellQty(cellS1, 1);
    box1 = addToBoxLine(box1, cellS1.id, 1, ['Zone A']);

    expect(cellS1.remainingQty).toBe(2);
    expect(box1.lines[0]!.qty).toBe(2);
    expect(isCellFullyPacked(cellS1)).toBe(false);

    // Pack third unit
    cellS1 = decrementCellQty(cellS1, 1);
    box1 = addToBoxLine(box1, cellS1.id, 1, ['Zone A']);

    expect(cellS1.remainingQty).toBe(1);
    expect(box1.lines[0]!.qty).toBe(3);
    expect(isCellFullyPacked(cellS1)).toBe(false);

    // Pack fourth unit (all units packed)
    cellS1 = decrementCellQty(cellS1, 1);
    box1 = addToBoxLine(box1, cellS1.id, 1, ['Zone A']);

    expect(cellS1.remainingQty).toBe(0);
    expect(box1.lines[0]!.qty).toBe(4);
    // Cell is now fully packed (disabled in UI)
    expect(isCellFullyPacked(cellS1)).toBe(true);

    // Underflow guard: cannot pack more than remaining
    expect(() => decrementCellQty(cellS1, 1)).toThrow();
  });

  it('4. Unpacking from box returns quantity to cell (0 -> 1) and re-enables cell', () => {
    const drawing = createCustomDrawing({
      drawingNo: 'DWG-4001',
      qty: 1, // Single quantity test
      type: 'Bracket',
    });

    let cell = createCellsForDrawing(drawing, [{ label: 'S1', length: '500' }])[0]!;
    let box = createBox([]);

    // Pack 1 unit: cell goes to 0 (disabled)
    cell = decrementCellQty(cell, 1);
    box = addToBoxLine(box, cell.id, 1, []);
    expect(cell.remainingQty).toBe(0);
    expect(isCellFullyPacked(cell)).toBe(true);

    // Unpack from box: returns 1 unit to cell
    const { box: updatedBox } = removeFromBoxLine(box, cell.id, 1);
    cell = incrementCellQty(cell, 1);

    expect(cell.remainingQty).toBe(1);
    expect(isCellFullyPacked(cell)).toBe(false); // Re-enabled
    expect(updatedBox.lines).toHaveLength(0); // Line removed when qty is 0
  });

  it('5. Allows editing cell label and length, and dynamically adding sections', () => {
    const drawing = createCustomDrawing({
      drawingNo: 'DWG-4001',
      qty: 4,
      type: 'Profile',
      sectionsCount: 1,
    });

    let cell = createCellsForDrawing(drawing, [{ label: 'S1', length: 2400 }])[0]!;

    // Edit cell length
    cell = updateCellField(cell, 'length', 2550);
    expect(cell.length).toBe(2550);

    // Edit cell label
    cell = updateCellField(cell, 'label', 'Front Section');
    expect(cell.label).toBe('Front Section');

    // Add a new cell to drawing
    const newCell = addCellToDrawing(drawing, 'S2', 1800);
    expect(newCell.label).toBe('S2');
    expect(newCell.length).toBe(1800);
    expect(newCell.totalQty).toBe(4);
    expect(newCell.remainingQty).toBe(4);
  });

  it('6. Strict Drawing Number isolation: sections from distinct drawings never mix or merge in boxes', () => {
    const drawingA = createCustomDrawing({ drawingNo: 'DWG-A', qty: 2 });
    const drawingB = createCustomDrawing({ drawingNo: 'DWG-B', qty: 2 });

    const [cellA] = createCellsForDrawing(drawingA, [{ label: 'S1', length: '2000' }]);
    const [cellB] = createCellsForDrawing(drawingB, [{ label: 'S1', length: '2000' }]);

    let box = createBox([]);
    // Pack 1 of DWG-A S1
    box = addToBoxLine(box, cellA!.id, 1, ['Area 1']);
    // Pack 1 of DWG-B S1
    box = addToBoxLine(box, cellB!.id, 1, ['Area 2']);

    // They must be two distinct lines because their cellIds differ
    expect(box.lines).toHaveLength(2);
    expect(box.lines[0]!.cellId).toBe(cellA!.id);
    expect(box.lines[1]!.cellId).toBe(cellB!.id);
  });
});
