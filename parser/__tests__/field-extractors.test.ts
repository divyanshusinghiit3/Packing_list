import { describe, it, expect } from 'vitest';
import {
  extractProductCode,
  extractType,
  extractAreas,
  extractSectionsCount,
  extractDrawingNo,
  extractProductName,
  extractHeight,
} from '../field-extractors';
import { extractSections } from '../section-parser';
import ExcelJS from 'exceljs';
import type { PageItems, TextItem } from '../text-items';
import { generatePackingListExcel } from '../../export/excelExporter';
import type { Drawing, SectionCell, Box } from '../../model/types';
import { DEFAULT_CONFIG } from '../../config/defaults';

function makePage(items: Partial<TextItem>[]): PageItems {
  return {
    pageNumber: 1,
    pageWidth: 3000,
    pageHeight: 2500,
    items: items.map((it) => ({
      text: it.text || '',
      x: it.x || 100,
      y: it.y || 1000,
      width: it.width || 50,
      height: it.height || 10,
      rotation: it.rotation || 0,
      fontName: 'Helvetica',
      pageNumber: 1,
      ...it,
    })),
  };
}

describe('field-extractors enhanced behavior', () => {
  describe('extractProductCode', () => {
    it('extracts full product code line from "DRW NO. - Product Code" label', () => {
      const page = makePage([
        {
          text: 'DRW NO. - Product Code : 6212-LPL1SASY-SM-5052mm-935-DALI-15W/m-RAL9016',
          x: 600,
          y: 2350,
          width: 500,
        },
      ]);
      const res = extractProductCode(page);
      expect(res.value).toBe('6212-LPL1SASY-SM-5052mm-935-DALI-15W/m-RAL9016');
      expect(res.confidence).toBe('high');
    });

    it('extracts product code from adjacent text item to the right of label', () => {
      const page = makePage([
        { text: 'DRW NO. - Product Code:', x: 500, y: 2350, width: 150 },
        { text: '6212-LPL1SASY-SM-5052mm-935-DALI-15W/m-RAL9016', x: 670, y: 2350, width: 350 },
      ]);
      const res = extractProductCode(page);
      expect(res.value).toBe('6212-LPL1SASY-SM-5052mm-935-DALI-15W/m-RAL9016');
    });
  });

  describe('extractType', () => {
    it('extracts type when Type label is present', () => {
      const page = makePage([
        { text: 'Type: LL06(C)', x: 100, y: 2350, width: 100 },
      ]);
      const res = extractType(page);
      expect(res.value).toBe('LL06(C)');
    });

    it('extracts type from value to right of Type label', () => {
      const page = makePage([
        { text: 'Type:', x: 100, y: 2350, width: 40 },
        { text: 'LL06(C)', x: 150, y: 2350, width: 60 },
      ]);
      const res = extractType(page);
      expect(res.value).toBe('LL06(C)');
    });

    it('does NOT extract type from product code when type is absent', () => {
      const page = makePage([
        {
          text: 'DRW NO. - Product Code : 6212-LPL1SASY-SM-5052mm-935-DALI-15W/m-RAL9016',
          x: 600,
          y: 2350,
          width: 500,
        },
      ]);
      const res = extractType(page);
      // Must NOT be LPL1SASY
      expect(res.value).toBe('');
    });
  });

  describe('extractAreas with Floor, Zone, Area, Qty table', () => {
    it('extracts multi-row floor wise qty table and handles inherited floors', () => {
      const page = makePage([
        // Header row at y = 1400
        { text: 'Floor', x: 2400, y: 1400, width: 50 },
        { text: 'Zone', x: 2500, y: 1400, width: 40 },
        { text: 'Area', x: 2600, y: 1400, width: 150 },
        { text: 'Qty.', x: 2850, y: 1400, width: 40 },

        // Row 1: 2nd floor, Zone 3, Conference Room - 1, qty 1
        { text: '2nd', x: 2400, y: 1350, width: 30 },
        { text: '3', x: 2500, y: 1350, width: 20 },
        { text: 'Conference Room - 1', x: 2600, y: 1350, width: 120 },
        { text: '1', x: 2850, y: 1350, width: 20 },

        // Row 2: inherited floor (blank), Zone 3, Conference Room - 2, qty 1
        { text: '3', x: 2500, y: 1300, width: 20 },
        { text: 'Conference Room - 2', x: 2600, y: 1300, width: 120 },
        { text: '1', x: 2850, y: 1300, width: 20 },

        // Row 3: 3rd floor, Zone 3, Conference Room - 1, qty 1
        { text: '3rd', x: 2400, y: 1250, width: 30 },
        { text: '3', x: 2500, y: 1250, width: 20 },
        { text: 'Conference Room - 1', x: 2600, y: 1250, width: 120 },
        { text: '1', x: 2850, y: 1250, width: 20 },

        // Total row (should be ignored)
        { text: 'TOTAL', x: 2600, y: 1100, width: 50 },
        { text: '3', x: 2850, y: 1100, width: 20 },
      ]);

      const res = extractAreas(page);
      expect(res.value.length).toBe(3);

      expect(res.value[0]).toEqual({
        name: '2nd - Zone 3 - Conference Room - 1',
        qty: 1,
        floor: '2nd',
        zone: '3',
        area: 'Conference Room - 1',
      });

      // Row 2 inherited floor 2nd
      expect(res.value[1]).toEqual({
        name: '2nd - Zone 3 - Conference Room - 2',
        qty: 1,
        floor: '2nd',
        zone: '3',
        area: 'Conference Room - 2',
      });

      // Row 3 updated to 3rd
      expect(res.value[2]).toEqual({
        name: '3rd - Zone 3 - Conference Room - 1',
        qty: 1,
        floor: '3rd',
        zone: '3',
        area: 'Conference Room - 1',
      });
    });

    it('extracts floor-only entries with quantity (e.g. Floor 1 qty 4, Floor 2 qty 5)', () => {
      const page = makePage([
        { text: 'Floor', x: 2400, y: 1400, width: 50 },
        { text: 'Qty', x: 2700, y: 1400, width: 40 },

        { text: 'Floor 1', x: 2400, y: 1350, width: 60 },
        { text: '4', x: 2700, y: 1350, width: 20 },

        { text: 'Floor 2', x: 2400, y: 1300, width: 60 },
        { text: '5', x: 2700, y: 1300, width: 20 },

        { text: 'Floor 3', x: 2400, y: 1250, width: 60 },
        { text: '3', x: 2700, y: 1250, width: 20 },
      ]);

      const res = extractAreas(page);
      expect(res.value.length).toBe(3);
      expect(res.value[0]?.name).toBe('Floor 1');
      expect(res.value[0]?.qty).toBe(4);
      expect(res.value[1]?.name).toBe('Floor 2');
      expect(res.value[1]?.qty).toBe(5);
      expect(res.value[2]?.name).toBe('Floor 3');
      expect(res.value[2]?.qty).toBe(3);
    });
  });

  describe('excelExporter with product code and removed items column', () => {
    it('generates Excel with new columns and without Item column', async () => {
      const drawing: Drawing = {
        id: 'dwg-1',
        drawingNo: '6212',
        productCode: '6212-LPL1SASY-SM-5052mm-935-DALI-15W/m-RAL9016',
        productName: 'LPL1SASY',
        type: 'LL06(C)',
        rev: 'B',
        client: 'Sales Force',
        leadCode: '1765',
        date: '27-07-2026',
        qty: 10,
        sectionsCount: 2,
        areas: [
          { name: 'Floor 1', qty: 4, floor: 'Floor 1' },
          { name: 'Floor 2', qty: 6, floor: 'Floor 2' },
        ],
        locations: [],
        height: null,
        overallLengths: [5052],
        rcpLengths: [],
        endCapSize: 3,
        isRing: false,
        amendmentNote: '',
        revisionHistory: [],
        warnings: [],
        fieldConfidence: {},
        pageNumbers: [1],
        merged: false,
      };

      const cell: SectionCell = {
        id: 'cell-1',
        drawingId: 'dwg-1',
        label: 'S1',
        length: 2523,
        parts: [{ ecNumber: 1, length: 2523 }],
        partsNote: '2523 EC-1',
        totalQty: 10,
        remainingQty: 6,
        height: null,
        confidence: 'high',
      };

      const box: Box = {
        id: 'box-1',
        name: 'Box 1',
        dims: { l: 260, w: 20, h: 20, unit: 'cm' },
        weight: 15,
        lines: [
          {
            cellId: 'cell-1',
            qty: 4,
            areas: ['Floor 1', 'Floor 1', 'Floor 1', 'Floor 1'],
            remark: 'Handle with care',
          },
        ],
      };

      const blob = await generatePackingListExcel({
        drawings: [drawing],
        cells: [cell],
        boxes: [box],
        packingListNo: 'PL-TEST-001',
        config: DEFAULT_CONFIG,
      });

      expect(blob).toBeDefined();
      expect(blob.size).toBeGreaterThan(1000);

      // Verify Excel contents match user reference layout
      const buffer = await blob.arrayBuffer();
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(buffer);
      const ws = wb.getWorksheet('Packing List')!;
      expect(ws).toBeDefined();

      // Check headers
      const headers: string[] = [];
      ws.getRow(8).eachCell(cell => headers.push(String(cell.value)));
      expect(headers).toEqual([
        'Box No.',
        'Light No.',
        'DRW NO. - PRODUCT CODE',
        'Rev',
        'Section',
        'Length mm',
        'Type',
        'Floor',
        'Zone',
        'Area',
        'Qty',
        'Remarks',
        'Dimensions (cm)',
        'Weight (kg)',
      ]);

      // Check row 9 DRW NO. - PRODUCT CODE value (6212-LPL1SASY...)
      const row9Code = ws.getRow(9).getCell(3).value;
      expect(row9Code).toBe('6212-LPL1SASY-SM-5052mm-935-DALI-15W/m-RAL9016');
    });
  });

  describe('extractSectionsCount with inline & title block patterns', () => {
    it('extracts count from inline "Ship in Sections: 2"', () => {
      const page = makePage([
        { text: 'Ship in Sections: 2', x: 1800, y: 300, width: 200 },
      ]);
      const res = extractSectionsCount(page);
      expect(res.value).toBe(2);
      expect(res.confidence).toBe('high');
    });

    it('extracts count when label and value are adjacent items', () => {
      const page = makePage([
        { text: 'Ship in Sections:', x: 1800, y: 300, width: 120 },
        { text: '2', x: 1930, y: 300, width: 30 },
      ]);
      const res = extractSectionsCount(page);
      expect(res.value).toBe(2);
    });

    it('extracts count from natural language "in 2 sections"', () => {
      const page = makePage([
        { text: 'Drawing in 2 sections', x: 500, y: 500, width: 200 },
      ]);
      const res = extractSectionsCount(page);
      expect(res.value).toBe(2);
    });
  });

  describe('Drawing 6765 (Littoria-2152) 2-section extraction', () => {
    it('accurately extracts 2 sections (S1=1473, S2=1473) and rejects LED notes', () => {
      const page = makePage([
        // Top header
        { text: 'Type:', x: 50, y: 2400, width: 80 },
        { text: 'Qty: 2', x: 300, y: 2400, width: 80 },
        { text: 'DRW NO. - Product Code : 6765-FB-R-2950mm-940-DALI-25W/m-RAL9016', x: 600, y: 2400, width: 600 },

        // Luminaire diagram
        { text: '1473', x: 400, y: 1600, width: 60 },
        { text: 'S1', x: 400, y: 1540, width: 30 },
        { text: '1473', x: 1000, y: 1600, width: 60 },
        { text: 'S2', x: 1000, y: 1540, width: 30 },
        { text: '2950 Overall Length', x: 700, y: 1450, width: 200 },
        { text: '2 End cap', x: 180, y: 1600, width: 80 },
        { text: '2 End cap', x: 1220, y: 1600, width: 80 },
        { text: '-0.5m Powerfeed Cable(*2)', x: 700, y: 1800, width: 150 },

        // LED pitch details
        { text: '50', x: 200, y: 1300, width: 30 },
        { text: '331', x: 300, y: 1300, width: 40 },
        { text: '331', x: 400, y: 1300, width: 40 },

        // Notes area on the right
        { text: 'NOTES:', x: 2000, y: 1200, width: 80 },
        { text: '1. Led Combination :', x: 2000, y: 1150, width: 150 },
        { text: '2. S1,S2: 1120+70+70+70+70+70', x: 2000, y: 1100, width: 220 },
        { text: 'EC- Extrusion cutting', x: 2500, y: 1150, width: 150 },
        { text: 'HC- Heatsink cutting', x: 2500, y: 1100, width: 150 },

        // Title block
        { text: 'Job/Client Name: Littoria-2152', x: 400, y: 400, width: 200 },
        { text: 'Lead Code: 2152', x: 400, y: 350, width: 120 },
        { text: 'Product Name: FB', x: 400, y: 300, width: 120 },
        { text: 'Ship in Sections: 2', x: 1800, y: 350, width: 160 },
        { text: 'Finish: RAL9016 (WHITE)', x: 1800, y: 400, width: 160 },
      ]);

      const countRes = extractSectionsCount(page);
      expect(countRes.value).toBe(2);

      const secRes = extractSections(page, countRes.value);
      expect(secRes.value.length).toBe(2);
      expect(secRes.value[0]!.label).toBe('S1');
      expect(secRes.value[0]!.length).toBe(1473);
      expect(secRes.value[1]!.label).toBe('S2');
      expect(secRes.value[1]!.length).toBe(1473);
    });
  });

  describe('Light_Rod / underscore-delimited drawing format', () => {
    it('extractDrawingNo handles Light_Rod_100 format in product code', () => {
      // Simulates a drawing whose product code header reads "Light_Rod_100-S-2015mm-840-NON DIM-32W/m-RAL9005"
      const page = makePage([
        { text: 'DRW NO. - Product Code :', x: 769, y: 2237, width: 300 },
        { text: 'Light_Rod_100-S-2015mm-840-NON DIM-32W/m-RAL9005', x: 1172, y: 2245, width: 500 },
        { text: 'Ship in Sections:', x: 2357, y: 359, width: 160 },
        { text: '1', x: 2632, y: 367, width: 20 },
        { text: 'Product Name:', x: 367, y: 367, width: 200 },
      ]);
      const result = extractDrawingNo(page);
      // Should parse "Light_Rod_100" as the drawing number (the first segment before hyphen)
      expect(result.value).toBe('Light_Rod_100');
      expect(result.confidence).toBe('high');
    });

    it('extractProductCode gets full code from Light_Rod format', () => {
      const page = makePage([
        { text: 'DRW NO. - Product Code :', x: 769, y: 2237, width: 300 },
        { text: 'Light_Rod_100-S-2015mm-840-NON DIM-32W/m-RAL9005', x: 1172, y: 2245, width: 500 },
      ]);
      const result = extractProductCode(page);
      expect(result.value).toContain('Light_Rod_100');
    });

    it('extractProductName normalises underscores to spaces', () => {
      // Product Name label is present but empty → fallback to Product Code token
      const page = makePage([
        { text: 'DRW NO. - Product Code :', x: 769, y: 2237, width: 300 },
        { text: 'Light_Rod_100-S-2015mm-840-NON DIM-32W/m-RAL9005', x: 1172, y: 2245, width: 500 },
        { text: 'Product Name:', x: 367, y: 367, width: 200 },
      ]);
      const result = extractProductName(page);
      // "Light_Rod_100" should become "Light Rod 100"
      expect(result.value).toBe('Light Rod 100');
    });

    it('extractHeight picks up profile size from Light Rod product name', () => {
      const page = makePage([
        { text: 'DRW NO. - Product Code :', x: 769, y: 2237, width: 300 },
        { text: 'Light_Rod_100-S-2015mm-840-NON DIM-32W/m-RAL9005', x: 1172, y: 2245, width: 500 },
        { text: 'Product Name:', x: 367, y: 367, width: 200 },
        { text: 'Light Rod 100', x: 612, y: 367, width: 200 },
      ]);
      const result = extractHeight(page);
      expect(result.value).toBe(100);
    });
  });
});
