import { describe, it, expect } from 'vitest';
import {
  parseLengthValue,
  suggestBoxLength,
  calculateBoxFreight,
  calculateTotalFreight,
} from '../freight';
import type { Box, SectionCell } from '../types';

describe('freight and box sizing', () => {
  describe('parseLengthValue', () => {
    it('parses single number string', () => {
      expect(parseLengthValue('2003')).toBe(2003);
    });

    it('parses compound length string', () => {
      expect(parseLengthValue('437+469')).toBe(906);
    });

    it('returns 0 for empty or invalid', () => {
      expect(parseLengthValue('')).toBe(0);
      expect(parseLengthValue(undefined)).toBe(0);
    });
  });

  describe('suggestBoxLength', () => {
    const testCells: SectionCell[] = [
      { id: 'c1', drawingId: 'd1', label: 'S1', length: 1500, totalQty: 1, remainingQty: 0, parts: [], partsNote: '', height: null, confidence: 'high' },
      { id: 'c2', drawingId: 'd1', label: 'S2', length: 2100, totalQty: 1, remainingQty: 0, parts: [], partsNote: '', height: null, confidence: 'high' },
    ];

    it('suggests longest section length + margin', () => {
      const box: Box = {
        id: 'b1',
        name: 'Box 1',
        lines: [
          { cellId: 'c1', qty: 1, areas: [] },
          { cellId: 'c2', qty: 1, areas: [] },
        ],
      };
      // Max length is 2100. With 50mm margin => 2150.
      expect(suggestBoxLength(box, testCells, 50)).toBe(2150);
      expect(suggestBoxLength(box, testCells, 100)).toBe(2200);
    });

    it('returns null if box is empty', () => {
      const emptyBox: Box = { id: 'b2', name: 'Box 2', lines: [] };
      expect(suggestBoxLength(emptyBox, testCells)).toBeNull();
    });
  });

  describe('calculateBoxFreight', () => {
    it('returns nulls when divisor is not configured', () => {
      const res = calculateBoxFreight({ l: 1000, w: 200, h: 200, unit: 'mm' }, null, null, null);
      expect(res.volumetricWeight).toBeNull();
    });

    it('calculates volumetric weight in mm correctly', () => {
      // 2000mm x 200mm x 200mm = 80,000,000 mm³ = 80,000 cm³.
      // Divisor 5000 => 80000 / 5000 = 16.0 kg
      const res = calculateBoxFreight({ l: 2000, w: 200, h: 200, unit: 'mm' }, null, 5000, 2.5);
      expect(res.volumetricWeight).toBe(16);
      expect(res.chargeableWeight).toBe(16);
      expect(res.estimatedCost).toBe(40); // 16 * 2.5 = 40
    });

    it('respects actual weight if higher than volumetric', () => {
      const res = calculateBoxFreight({ l: 1000, w: 100, h: 100, unit: 'mm' }, 20, 5000, 3.0);
      // Vol = 1000*100*100 / (5000*1000) = 2.0 kg.
      // Actual is 20 kg => Chargeable = 20 kg.
      expect(res.chargeableWeight).toBe(20);
      expect(res.estimatedCost).toBe(60);
    });
  });

  describe('calculateTotalFreight', () => {
    it('aggregates across boxes', () => {
      const boxes: Box[] = [
        {
          id: 'b1',
          name: 'Box 1',
          dims: { l: 2000, w: 200, h: 200, unit: 'mm' },
          lines: [],
        },
        {
          id: 'b2',
          name: 'Box 2',
          dims: { l: 2000, w: 200, h: 200, unit: 'mm' },
          lines: [],
        },
      ];
      const total = calculateTotalFreight(boxes, 5000, 2.0);
      expect(total.totalVolumetricWeight).toBe(32);
      expect(total.totalCost).toBe(64);
    });
  });
});
