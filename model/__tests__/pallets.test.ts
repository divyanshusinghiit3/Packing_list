import { describe, it, expect } from 'vitest';
import type { Box, Pallet } from '../types';
import {
  computeBoxNumbering,
  removeBoxFromPalletModel,
  movePalletModel,
  calculatePalletBoxWeightSum,
} from '../pallets';
import { computeLiveLightAllocations } from '../locations';

describe('Pallets Feature Logic', () => {
  // Setup boxes 1 to 5
  const createMockBoxes = (): Box[] => [
    { id: 'b1', origNo: 1, name: 'Box 1', lines: [] },
    { id: 'b2', origNo: 2, name: 'Box 2', lines: [] },
    { id: 'b3', origNo: 3, name: 'Box 3', lines: [] },
    { id: 'b4', origNo: 4, name: 'Box 4', lines: [] },
    { id: 'b5', origNo: 5, name: 'Box 5', lines: [] },
  ];

  it('boxes 1-5; Pallet 1 <- 2,4,5; Pallet 2 <- 1,3 => Pallet 1 shows Box 1-3 (was 2,4,5) and Pallet 2 shows Box 4-5 (was 1,3)', () => {
    const boxes = createMockBoxes();
    const pallet1: Pallet = {
      id: 'p1',
      name: 'Pallet 1',
      boxIds: ['b2', 'b4', 'b5'],
    };
    const pallet2: Pallet = {
      id: 'p2',
      name: 'Pallet 2',
      boxIds: ['b1', 'b3'],
    };

    const numbering = computeBoxNumbering(boxes, [pallet1, pallet2]);

    // Pallet 1 boxes
    const p1_b2 = numbering.boxMap.get('b2')!;
    const p1_b4 = numbering.boxMap.get('b4')!;
    const p1_b5 = numbering.boxMap.get('b5')!;

    expect(p1_b2.finalNo).toBe(1);
    expect(p1_b2.origNo).toBe(2);

    expect(p1_b4.finalNo).toBe(2);
    expect(p1_b4.origNo).toBe(4);

    expect(p1_b5.finalNo).toBe(3);
    expect(p1_b5.origNo).toBe(5);

    // Pallet 2 boxes
    const p2_b1 = numbering.boxMap.get('b1')!;
    const p2_b3 = numbering.boxMap.get('b3')!;

    expect(p2_b1.finalNo).toBe(4);
    expect(p2_b1.origNo).toBe(1);

    expect(p2_b3.finalNo).toBe(5);
    expect(p2_b3.origNo).toBe(3);
  });

  it('removing a box from a pallet re-sequences the numbers and the original number is still visible', () => {
    const boxes = createMockBoxes();
    let pallets: Pallet[] = [
      { id: 'p1', name: 'Pallet 1', boxIds: ['b2', 'b4', 'b5'] },
      { id: 'p2', name: 'Pallet 2', boxIds: ['b1', 'b3'] },
    ];

    // Remove box 4 (b4) from Pallet 1
    pallets = removeBoxFromPalletModel(pallets, 'p1', 'b4');
    expect(pallets[0]?.boxIds).toEqual(['b2', 'b5']);

    const numbering = computeBoxNumbering(boxes, pallets);

    // Now Pallet 1 has b2 (final 1, orig 2), b5 (final 2, orig 5)
    expect(numbering.boxMap.get('b2')!.finalNo).toBe(1);
    expect(numbering.boxMap.get('b2')!.origNo).toBe(2);

    expect(numbering.boxMap.get('b5')!.finalNo).toBe(2);
    expect(numbering.boxMap.get('b5')!.origNo).toBe(5);

    // Pallet 2 has b1 (final 3, orig 1), b3 (final 4, orig 3)
    expect(numbering.boxMap.get('b1')!.finalNo).toBe(3);
    expect(numbering.boxMap.get('b1')!.origNo).toBe(1);

    expect(numbering.boxMap.get('b3')!.finalNo).toBe(4);
    expect(numbering.boxMap.get('b3')!.origNo).toBe(3);

    // Unassigned b4 comes last: final 5, orig 4
    expect(numbering.boxMap.get('b4')!.finalNo).toBe(5);
    expect(numbering.boxMap.get('b4')!.origNo).toBe(4);
  });

  it('adding a 6th box or deleting a box updates both panes', () => {
    let boxes = createMockBoxes();
    const pallets: Pallet[] = [
      { id: 'p1', name: 'Pallet 1', boxIds: ['b2', 'b4', 'b5'] },
      { id: 'p2', name: 'Pallet 2', boxIds: ['b1', 'b3'] },
    ];

    // Add a 6th box
    boxes.push({ id: 'b6', origNo: 6, name: 'Box 6', lines: [] });

    let numbering = computeBoxNumbering(boxes, pallets);
    expect(numbering.sequence.length).toBe(6);
    expect(numbering.boxMap.get('b6')!.finalNo).toBe(6);
    expect(numbering.boxMap.get('b6')!.origNo).toBe(6);

    // Delete a box, e.g. b4 (orig 4)
    boxes = boxes.filter((b) => b.id !== 'b4');
    numbering = computeBoxNumbering(boxes, pallets);
    expect(numbering.sequence.length).toBe(5);
    // b2 is final 1, b5 is final 2
    expect(numbering.boxMap.get('b2')!.finalNo).toBe(1);
    expect(numbering.boxMap.get('b5')!.finalNo).toBe(2);
  });

  it('reordering pallets renumbers everything instantly', () => {
    const boxes = createMockBoxes();
    let pallets: Pallet[] = [
      { id: 'p1', name: 'Pallet 1', boxIds: ['b2', 'b4', 'b5'] },
      { id: 'p2', name: 'Pallet 2', boxIds: ['b1', 'b3'] },
    ];

    // Move Pallet 2 up (swap Pallet 1 and Pallet 2)
    pallets = movePalletModel(pallets, 'p2', 'up');
    expect(pallets[0]?.id).toBe('p2');
    expect(pallets[1]?.id).toBe('p1');

    const numbering = computeBoxNumbering(boxes, pallets);
    // Now Pallet 2 boxes come first: b1 -> 1, b3 -> 2
    expect(numbering.boxMap.get('b1')!.finalNo).toBe(1);
    expect(numbering.boxMap.get('b3')!.finalNo).toBe(2);

    // Pallet 1 boxes come next: b2 -> 3, b4 -> 4, b5 -> 5
    expect(numbering.boxMap.get('b2')!.finalNo).toBe(3);
    expect(numbering.boxMap.get('b4')!.finalNo).toBe(4);
    expect(numbering.boxMap.get('b5')!.finalNo).toBe(5);
  });

  it('sum of box weights calculates accurately and does not overwrite typed weight', () => {
    const boxes: Box[] = [
      { id: 'b1', origNo: 1, name: 'Box 1', weight: 12.5, lines: [] },
      { id: 'b2', origNo: 2, name: 'Box 2', weight: 15.3, lines: [] },
      { id: 'b3', origNo: 3, name: 'Box 3', lines: [] },
    ];
    const pallet: Pallet = {
      id: 'p1',
      name: 'Pallet 1',
      weight: 35, // user typed value
      boxIds: ['b1', 'b2'],
    };

    const sum = calculatePalletBoxWeightSum(pallet, boxes);
    expect(sum).toBe(27.8);
    // Pallet typed weight remains 35
    expect(pallet.weight).toBe(35);
  });

  it('Light No. follows origNo order regardless of pallet order', () => {
    const drawings = [
      {
        id: 'd1',
        drawingNo: 'DWG-1',
        rev: 'A',
        productCode: '',
        productName: 'Fixture',
        type: '',
        leadCode: '',
        client: '',
        date: '',
        qty: 2,
        sectionsCount: 1,
        areas: [],
        locations: [
          { id: 'loc1', type: '', floor: '', zone: '', area: 'R1', qty: 2 },
        ],
        height: null,
        overallLengths: [],
        rcpLengths: [],
        endCapSize: null,
        isRing: false,
        amendmentNote: '',
        revisionHistory: [],
        warnings: [],
        fieldConfidence: {},
        pageNumbers: [1],
        merged: false,
      },
    ];
    const cells = [
      {
        id: 'c1',
        drawingId: 'd1',
        label: 'S1',
        length: 1200,
        parts: [],
        partsNote: '',
        totalQty: 2,
        remainingQty: 0,
        height: null,
        confidence: 'high' as const,
      },
    ];
    // Box 1 has 1 unit, Box 2 has 1 unit
    const boxes: Box[] = [
      {
        id: 'b2',
        origNo: 2,
        name: 'Box 2',
        lines: [{ cellId: 'c1', qty: 1, areas: [], locationId: 'loc1' }],
      },
      {
        id: 'b1',
        origNo: 1,
        name: 'Box 1',
        lines: [{ cellId: 'c1', qty: 1, areas: [], locationId: 'loc1' }],
      },
    ];

    // Even if boxes array is passed in as [b2, b1], Light No follows origNo (b1 gets Light 1, b2 gets Light 2)
    const alloc = computeLiveLightAllocations(drawings, cells, boxes);
    expect(alloc.boxLineLights.get('b1:0')).toEqual([1]);
    expect(alloc.boxLineLights.get('b2:0')).toEqual([2]);
  });
});
