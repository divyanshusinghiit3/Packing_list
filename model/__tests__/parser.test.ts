import { describe, it, expect } from 'vitest';
import {
  isDrawingPage,
  parseDrawingNo,
  parseRev,
  parseQty,
  parseSectionsCount,
  parseSections,
  parseAreas,
  parseLeadCode,
  parseClient,
  parsePage,
} from '../parser';

describe('parser', () => {
  describe('isDrawingPage', () => {
    it('returns true when text contains Qty', () => {
      expect(isDrawingPage('Some text Qty 2 more text')).toBe(true);
    });

    it('returns true when text contains Ship in Sections', () => {
      expect(isDrawingPage('Ship in 3 Sections')).toBe(true);
    });

    it('returns false for cover pages', () => {
      expect(isDrawingPage('Approval page tolerance sheet')).toBe(false);
    });
  });

  describe('parseDrawingNo', () => {
    it('extracts from DRW NO pattern', () => {
      expect(parseDrawingNo('DRW NO. 6593-LPLR1CT')).toBe('6593-LPLR1CT');
    });

    it('ignores stray leading digit', () => {
      expect(parseDrawingNo('DRW NO. 2 6593-LPLR1CT')).toBe('6593-LPLR1CT');
    });

    it('handles various formats', () => {
      expect(parseDrawingNo('DRW NO - Product Code: 6594-LPLR1CT')).toBe('6594-LPLR1CT');
    });

    it('returns empty for unparsable text', () => {
      expect(parseDrawingNo('no drawing number here')).toBe('');
    });
  });

  describe('parseRev', () => {
    it('extracts revision', () => {
      expect(parseRev('Rev: A')).toBe('A');
      expect(parseRev('Rev. B')).toBe('B');
      expect(parseRev('Rev C')).toBe('C');
    });
  });

  describe('parseQty', () => {
    it('extracts quantity', () => {
      expect(parseQty('Qty: 2')).toBe(2);
      expect(parseQty('Qty 3')).toBe(3);
      expect(parseQty('Quantity: 1')).toBe(1);
    });

    it('returns null when not found', () => {
      expect(parseQty('no quantity')).toBeNull();
    });
  });

  describe('parseSectionsCount', () => {
    it('extracts from Ship in N Sections', () => {
      expect(parseSectionsCount('Ship in 3 Sections')).toBe(3);
      expect(parseSectionsCount('Ship in 2 Section')).toBe(2);
    });

    it('returns null when not found', () => {
      expect(parseSectionsCount('no sections info')).toBeNull();
    });
  });

  describe('parseSections', () => {
    it('extracts section labels and lengths', () => {
      const text = 'S1 2003 S2 1953';
      const result = parseSections(text, 2);
      expect(result).toEqual([
        { label: 'S1', length: '2003' },
        { label: 'S2', length: '1953' },
      ]);
    });

    it('handles compound lengths', () => {
      const text = 'S2 437+469';
      const result = parseSections(text, 1);
      expect(result).toEqual([{ label: 'S2', length: '437+469' }]);
    });

    it('pads missing sections', () => {
      const result = parseSections('S1 2003', 3);
      expect(result.length).toBe(3);
      expect(result[1]!.label).toBe('S2');
      expect(result[1]!.length).toBe('');
    });
  });

  describe('parseAreas', () => {
    it('extracts area entries', () => {
      const text = 'Living Room x2';
      expect(parseAreas(text)).toEqual([{ name: 'Living Room', qty: 2 }]);
    });

    it('extracts multiple areas', () => {
      const text = 'Bedroom 1 x1\nBedroom 2 x1';
      const areas = parseAreas(text);
      expect(areas.length).toBe(2);
      expect(areas[0]).toEqual({ name: 'Bedroom 1', qty: 1 });
      expect(areas[1]).toEqual({ name: 'Bedroom 2', qty: 1 });
    });
  });

  describe('parseLeadCode', () => {
    it('extracts lead code', () => {
      expect(parseLeadCode('Lead Code: 2151')).toBe('2151');
    });
  });

  describe('parseClient', () => {
    it('extracts client name', () => {
      expect(
        parseClient('Client: Mr. Sanjeevbhai-Rajhans cornello'),
      ).toBe('Mr. Sanjeevbhai-Rajhans cornello');
    });
  });

  describe('parsePage', () => {
    it('extracts all fields from a complete page', () => {
      const text = `
DRW NO. 6593-LPLR1CT
Rev: A
Qty: 2
Ship in 2 Sections
S1 2003
S2 1953
Living Room x2
Lead Code: 2151
Client: Mr. Sanjeevbhai-Rajhans cornello
      `.trim();

      const result = parsePage(text);
      expect(result.drawingNo).toBe('6593-LPLR1CT');
      expect(result.rev).toBe('A');
      expect(result.qty).toBe(2);
      expect(result.sectionsCount).toBe(2);
      expect(result.sections.length).toBe(2);
      expect(result.areas.length).toBe(1);
      expect(result.leadCode).toBe('2151');
      expect(result.unparsedFields.length).toBe(0);
    });

    it('tracks unparsed fields', () => {
      const result = parsePage('just some random text');
      expect(result.unparsedFields.length).toBeGreaterThan(0);
      expect(result.unparsedFields).toContain('drawingNo');
      expect(result.unparsedFields).toContain('qty');
    });
  });
});
