import { describe, it, expect } from 'vitest';
import { extractAreas } from '../field-extractors';
import type { PageItems, TextItem } from '../text-items';
import { parsePdf } from '../parse-pdf';

function makePage(pageNumber: number, items: Partial<TextItem>[]): PageItems {
  return {
    pageNumber,
    pageWidth: 3370,
    pageHeight: 2384,
    items: items.map((it) => ({
      text: it.text || '',
      x: it.x || 100,
      y: it.y || 1000,
      width: it.width || 50,
      height: it.height || 10,
      rotation: it.rotation || 0,
      fontName: 'Helvetica',
      pageNumber,
      ...it,
    })),
  };
}

describe('Lightforms Locations & Floor Wise Qty logic', () => {
  // Test 1: 6281 -> 7 rows with per-row Type
  it('6281 -> 7 rows with per-row Type', () => {
    const page = makePage(1, [
      // Top header strip
      { text: 'Type: MAIN', x: 200, y: 2300 },
      { text: 'Qty: 1', x: 500, y: 2300 },
      { text: 'DRW NO. - Product Code : 6281-LPL1SASY-SM-5052mm', x: 900, y: 2300 },

      // Table headers
      { text: 'Type', x: 2350, y: 1500 },
      { text: 'Floor', x: 2500, y: 1500 },
      { text: 'Zone', x: 2650, y: 1500 },
      { text: 'Area', x: 2750, y: 1500 },
      { text: 'Qty.', x: 2950, y: 1500 },

      // 7 rows with individual types
      { text: 'LK01', x: 2350, y: 1450 },
      { text: '9th Floor', x: 2500, y: 1450 },
      { text: 'A', x: 2650, y: 1450 },
      { text: 'Office-1', x: 2750, y: 1450 },
      { text: '1', x: 2950, y: 1450 },

      { text: 'LK02', x: 2350, y: 1400 },
      { text: 'B', x: 2650, y: 1400 },
      { text: 'Office-2', x: 2750, y: 1400 },
      { text: '2', x: 2950, y: 1400 },

      { text: 'LK03', x: 2350, y: 1350 },
      { text: 'Office-3', x: 2750, y: 1350 },
      { text: '1', x: 2950, y: 1350 },

      { text: 'LK04', x: 2350, y: 1300 },
      { text: '10th Floor', x: 2500, y: 1300 },
      { text: 'Lobby', x: 2750, y: 1300 },
      { text: '1', x: 2950, y: 1300 },

      { text: 'LK05', x: 2350, y: 1250 },
      { text: 'Corridor', x: 2750, y: 1250 },
      { text: '3', x: 2950, y: 1250 },

      { text: 'LK06', x: 2350, y: 1200 },
      { text: 'Pantry', x: 2750, y: 1200 },
      { text: '1', x: 2950, y: 1200 },

      { text: 'LK07', x: 2350, y: 1150 },
      { text: 'Breakout', x: 2750, y: 1150 },
      { text: '2', x: 2950, y: 1150 },

      // Total row to ignore
      { text: 'TOTAL', x: 2750, y: 1100 },
      { text: '11', x: 2950, y: 1100 },
    ]);

    const res = extractAreas(page, 'MAIN');
    expect(res.value.length).toBe(7);
    expect(res.value.map(r => r.type)).toEqual([
      'LK01', 'LK02', 'LK03', 'LK04', 'LK05', 'LK06', 'LK07',
    ]);
    // Check floor normalization: "9th Floor" -> "9th"
    expect(res.value[0]?.floor).toBe('9th');
    // Check area normalization: "Office-1" -> "Office - 1"
    expect(res.value[0]?.area).toBe('Office - 1');
    // Check raw preservation
    expect(res.value[0]?.raw?.floor).toBe('9th Floor');
    expect(res.value[0]?.raw?.area).toBe('Office-1');
  });

  // Test 2: 6234 -> 1 row, qty 8, Type LK01 from header
  it('6234 -> 1 row, qty 8, Type LK01 from header', () => {
    const page = makePage(1, [
      // Top header strip: Type: LK01, Qty: 8
      { text: 'Type: LK01', x: 200, y: 2300 },
      { text: 'Qty: 8', x: 500, y: 2300 },
      { text: 'DRW NO. - Product Code : 6234-LPL1SASY-SM', x: 900, y: 2300 },

      // Table headers WITHOUT Type column
      { text: 'Floor', x: 2500, y: 1500 },
      { text: 'Zone', x: 2650, y: 1500 },
      { text: 'Area', x: 2750, y: 1500 },
      { text: 'Qty.', x: 2950, y: 1500 },

      // 1 row with Qty 8 (example "Shelf Light", qty 8)
      { text: 'Ground', x: 2500, y: 1450 },
      { text: 'A', x: 2650, y: 1450 },
      { text: 'Shelf Light', x: 2750, y: 1450 },
      { text: '8', x: 2950, y: 1450 },

      // TOTAL row to ignore
      { text: 'TOTAL', x: 2750, y: 1400 },
      { text: '8', x: 2950, y: 1400 },
    ]);

    const res = extractAreas(page, 'LK01');
    expect(res.value.length).toBe(1);
    expect(res.value[0]?.qty).toBe(8);
    expect(res.value[0]?.type).toBe('LK01');
    expect(res.value[0]?.area).toBe('Shelf Light');
  });

  // Test 3: 6307 -> 45 rows, all taken from the pages after the drawing sheet and attached to 6307
  it('6307 -> 45 rows, all taken from the pages after the drawing sheet and attached to 6307', async () => {
    // Page 1: Drawing sheet with no area table
    const page1Items: Partial<TextItem>[] = [
      { text: 'Type: DL3C', x: 200, y: 2300 },
      { text: 'Qty: 45', x: 500, y: 2300 },
      { text: 'DRW NO. - Product Code : 6307-LPL1SASY-SM', x: 900, y: 2300 },
      { text: 'Ship in Sections: 2', x: 2400, y: 600 },
      { text: 'S1', x: 1000, y: 1200 },
      { text: '2000', x: 1000, y: 1180 },
      { text: 'S2', x: 1400, y: 1200 },
      { text: '1500', x: 1400, y: 1180 },
    ];

    // Helper to generate a continuation page with side-by-side tables
    const makeContinuationPageItems = (startRow: number, rowCount: number): Partial<TextItem>[] => {
      const items: Partial<TextItem>[] = [
        { text: 'Type: DL3C', x: 200, y: 2300 },
        { text: 'Qty: 45', x: 500, y: 2300 },
        { text: 'DRW NO. - Product Code : 6307-LPL1SASY-SM', x: 900, y: 2300 },

        // Table 1 (left side)
        { text: 'Floor', x: 400, y: 2000 },
        { text: 'Zone', x: 550, y: 2000 },
        { text: 'Area', x: 700, y: 2000 },
        { text: 'Qty.', x: 1000, y: 2000 },

        // Table 2 (right side)
        { text: 'Floor', x: 1800, y: 2000 },
        { text: 'Zone', x: 1950, y: 2000 },
        { text: 'Area', x: 2100, y: 2000 },
        { text: 'Qty.', x: 2400, y: 2000 },
      ];

      const half = Math.ceil(rowCount / 2);
      for (let r = 0; r < half; r++) {
        const rowNum = startRow + r;
        const y = 1950 - r * 30;
        items.push(
          { text: 'Floor 1', x: 400, y },
          { text: 'A', x: 550, y },
          { text: `Room-${rowNum}`, x: 700, y },
          { text: '1', x: 1000, y },
        );
      }

      for (let r = half; r < rowCount; r++) {
        const rowNum = startRow + r;
        const y = 1950 - (r - half) * 30;
        items.push(
          { text: 'Floor 2', x: 1800, y },
          { text: 'B', x: 1950, y },
          { text: `Room-${rowNum}`, x: 2100, y },
          { text: '1', x: 2400, y },
        );
      }

      return items;
    };

    // Page 2: Continuation sheet 1 with 25 rows
    const page2Items = makeContinuationPageItems(1, 25);
    // Page 3: Continuation sheet 2 with 20 rows
    const page3Items = makeContinuationPageItems(26, 20);

    const pages = [
      makePage(1, page1Items),
      makePage(2, page2Items),
      makePage(3, page3Items),
    ];

    // Mock pdfjs document
    const mockPdfDoc = {
      numPages: 3,
      getPage: async (p: number) => {
        const targetPage = pages[p - 1]!;
        return {
          getTextContent: async () => ({
            items: targetPage.items.map(it => ({
              str: it.text,
              transform: [1, 0, 0, 1, it.x, it.y],
              width: it.width,
              height: it.height,
            })),
          }),
          getViewport: () => ({ width: 3370, height: 2384 }),
        };
      },
    };

    const result = await parsePdf(mockPdfDoc as any);

    // Exactly one drawing created for 6307
    expect(result.drawings.length).toBe(1);
    const dwg6307 = result.drawings[0]!;
    expect(dwg6307.drawingNo).toBe('6307');

    // All 45 rows taken from pages after the drawing sheet and attached to 6307
    expect(dwg6307.areas.length).toBe(45);
    // Page order respected (pages 2 and 3)
    expect(dwg6307.pageNumbers).toContain(1);
    expect(dwg6307.pageNumbers).toContain(2);
    expect(dwg6307.pageNumbers).toContain(3);
  });

  // Test 4: 6311 -> floor "5th" filled into both rows
  it('6311 -> floor "5th" filled into both rows', () => {
    const page = makePage(1, [
      // Top header
      { text: 'Type: PENDANT', x: 200, y: 2300 },
      { text: 'Qty: 2', x: 500, y: 2300 },
      { text: 'DRW NO. - Product Code : 6311-LPL1SASY-SM', x: 900, y: 2300 },

      // Table Heading: "5th Floor"
      { text: '5th Floor', x: 2600, y: 1550 },

      // Column headers
      { text: 'Zone', x: 2500, y: 1500 },
      { text: 'Area', x: 2650, y: 1500 },
      { text: 'Qty.', x: 2900, y: 1500 },

      // Row 1
      { text: 'North', x: 2500, y: 1450 },
      { text: 'Meeting Room', x: 2650, y: 1450 },
      { text: '1', x: 2900, y: 1450 },

      // Row 2
      { text: 'South', x: 2500, y: 1400 },
      { text: 'Board Room', x: 2650, y: 1400 },
      { text: '1', x: 2900, y: 1400 },

      // TOTAL row
      { text: 'TOTAL', x: 2650, y: 1350 },
      { text: '2', x: 2900, y: 1350 },
    ]);

    const res = extractAreas(page, 'PENDANT');
    expect(res.value.length).toBe(2);
    // floor "5th" filled into both rows
    expect(res.value[0]?.floor).toBe('5th');
    expect(res.value[1]?.floor).toBe('5th');
  });
});
