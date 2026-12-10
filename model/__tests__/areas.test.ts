import { describe, it, expect } from 'vitest';
import { expandAreas, getAreaForUnit, getAreasForPacking } from '../areas';

describe('areas', () => {
  describe('expandAreas', () => {
    it('expands area entries into flat list', () => {
      expect(
        expandAreas([
          { name: 'Bedroom 1', qty: 1 },
          { name: 'Bedroom 2', qty: 1 },
        ]),
      ).toEqual(['Bedroom 1', 'Bedroom 2']);
    });

    it('repeats names for qty > 1', () => {
      expect(
        expandAreas([
          { name: 'Bedroom 3', qty: 1 },
          { name: 'Kitchen', qty: 2 },
        ]),
      ).toEqual(['Bedroom 3', 'Kitchen', 'Kitchen']);
    });

    it('handles Living Room x2', () => {
      expect(expandAreas([{ name: 'Living Room', qty: 2 }])).toEqual([
        'Living Room',
        'Living Room',
      ]);
    });
  });

  describe('getAreaForUnit', () => {
    const areas = [
      { name: 'Bedroom 1', qty: 1 },
      { name: 'Bedroom 2', qty: 1 },
    ];

    it('returns correct area for unit index', () => {
      expect(getAreaForUnit(areas, 0)).toBe('Bedroom 1');
      expect(getAreaForUnit(areas, 1)).toBe('Bedroom 2');
    });

    it('returns empty string for out-of-range index', () => {
      expect(getAreaForUnit(areas, 2)).toBe('');
    });
  });

  describe('getAreasForPacking', () => {
    it('returns sequential areas starting from alreadyPacked', () => {
      const areas = [
        { name: 'Bedroom 3', qty: 1 },
        { name: 'Kitchen', qty: 2 },
      ];
      // Already packed 0, packing 1
      expect(getAreasForPacking(areas, 0, 1)).toEqual(['Bedroom 3']);
      // Already packed 1, packing 2
      expect(getAreasForPacking(areas, 1, 2)).toEqual(['Kitchen', 'Kitchen']);
    });

    it('handles packing all at once', () => {
      const areas = [{ name: 'Living Room', qty: 2 }];
      expect(getAreasForPacking(areas, 0, 2)).toEqual([
        'Living Room',
        'Living Room',
      ]);
    });
  });
});
