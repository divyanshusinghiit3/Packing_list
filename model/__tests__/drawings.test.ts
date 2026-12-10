import { describe, it, expect } from 'vitest';
import { FIXTURE_DRAWINGS } from '../__fixtures__/sample';
import {
  normaliseDrawingNo,
  isDuplicateDrawingNo,
  findDrawingByNo,
  updateDrawingField,
  createBlankDrawing,
} from '../drawings';

describe('drawings', () => {
  describe('normaliseDrawingNo', () => {
    it('trims whitespace and lowercases', () => {
      expect(normaliseDrawingNo('  6593  ')).toBe('6593');
      expect(normaliseDrawingNo('ABC-123')).toBe('abc-123');
    });
  });

  describe('isDuplicateDrawingNo', () => {
    it('detects duplicate (case-insensitive)', () => {
      expect(isDuplicateDrawingNo('6593', FIXTURE_DRAWINGS)).toBe(true);
      expect(isDuplicateDrawingNo(' 6593 ', FIXTURE_DRAWINGS)).toBe(true);
    });

    it('returns false for non-existing number', () => {
      expect(isDuplicateDrawingNo('9999', FIXTURE_DRAWINGS)).toBe(false);
    });

    it('excludes own id when checking', () => {
      expect(
        isDuplicateDrawingNo('6593', FIXTURE_DRAWINGS, 'fix-draw-6593'),
      ).toBe(false);
    });

    it('blocks renaming to an existing number', () => {
      // Renaming 6595 to 6594 should be blocked
      expect(
        isDuplicateDrawingNo('6594', FIXTURE_DRAWINGS, 'fix-draw-6595'),
      ).toBe(true);
    });
  });

  describe('findDrawingByNo', () => {
    it('finds drawing by normalised number', () => {
      const d = findDrawingByNo('6594', FIXTURE_DRAWINGS);
      expect(d?.id).toBe('fix-draw-6594');
    });

    it('returns undefined for missing', () => {
      expect(findDrawingByNo('0000', FIXTURE_DRAWINGS)).toBeUndefined();
    });
  });

  describe('updateDrawingField', () => {
    it('returns a new object with updated field', () => {
      const d = FIXTURE_DRAWINGS[0]!;
      const updated = updateDrawingField(d, 'rev', 'B');
      expect(updated.rev).toBe('B');
      expect(updated.id).toBe(d.id);
      expect(d.rev).toBe('A'); // original unchanged
    });
  });

  describe('createBlankDrawing', () => {
    it('creates a drawing with empty fields and a unique id', () => {
      const d1 = createBlankDrawing();
      const d2 = createBlankDrawing();
      expect(d1.id).not.toBe(d2.id);
      expect(d1.drawingNo).toBe('');
      expect(d1.qty).toBe(0);
    });
  });
});
