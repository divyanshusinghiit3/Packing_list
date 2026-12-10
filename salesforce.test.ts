import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { parsePdf } from '../src/parser/parse-pdf';
import { computeLiveLightAllocations } from '../src/model/locations';
import { extractAreas, extractRev } from '../src/parser/field-extractors';
import { extractTablesFromPage } from '../src/parser/table-reader';
import type { PageItems, TextItem } from '../src/parser/text-items';

function makePage(items: Partial<TextItem>[]): PageItems {
  return {
    pageNumber: 1,
    pageWidth: 800,
    pageHeight: 700,
    items: items.map((it) => ({
      text: it.text || '',
      x: it.x || 0,
      y: it.y || 0,
      width: it.width || 40,
      height: it.height || 10,
      rotation: it.rotation || 0,
      fontName: 'Helvetica',
      pageNumber: 1,
      ...it,
    })),
  };
}

describe('Salesforce 1396 Self Test', () => {
  it('inspect drawings in 1396', async () => {
    const data = new Uint8Array(readFileSync(join(__dirname, 'fixtures', '1396_salesforce_hyd.pdf')));
    const pdf = await pdfjsLib.getDocument({ data, useSystemFonts: true }).promise;
    const result = await parsePdf(pdf as any);
    console.log('--- 1396 DRAWINGS ---');
    console.log('Total drawings:', result.drawings.length);
    for (const d of result.drawings) {
      console.log(`DRW ${d.drawingNo}: ${d.locations.length} location rows, header qty: ${d.qty}, sections: ${d.sections.length}`);
    }
  });

  it('stops the location table at the table bottom (4130: 26 rows/qty, 4131: 1 row)', async () => {
    const data = new Uint8Array(readFileSync(join(__dirname, 'fixtures', '1396_salesforce_hyd.pdf')));
    const pdf = await pdfjsLib.getDocument({ data, useSystemFonts: true }).promise;
    const result = await parsePdf(pdf as any);

    const d4130 = result.drawings.find(d => d.drawingNo === '4130');
    expect(d4130).toBeDefined();
    expect(d4130!.locations.length).toBe(26);
    expect(d4130!.locations.reduce((sum, l) => sum + (l.qty ?? 0), 0)).toBe(26);

    const d4131 = result.drawings.find(d => d.drawingNo === '4131');
    expect(d4131).toBeDefined();
    expect(d4131!.locations.length).toBe(1);
  });

  it('inspect drawings in 1765', async () => {
    const data = new Uint8Array(readFileSync(join(__dirname, 'fixtures', '1765_salesforce_bangalore.pdf')));
    const pdf = await pdfjsLib.getDocument({ data, useSystemFonts: true }).promise;
    const result = await parsePdf(pdf as any);
    console.log('--- 1765 DRAWINGS ---');
    console.log('Total drawings:', result.drawings.length);
    for (const d of result.drawings) {
      console.log(`DRW ${d.drawingNo}: ${d.locations.length} location rows, header qty: ${d.qty}, sections: ${d.sections.length}`);
    }
  });

  it('inspect drawings in 2081', async () => {
    const data = new Uint8Array(readFileSync(join(__dirname, 'fixtures', '2081_rajhans_skyler.pdf')));
    const pdf = await pdfjsLib.getDocument({ data, useSystemFonts: true }).promise;
    const result = await parsePdf(pdf as any);
    console.log('--- 2081 DRAWINGS ---');
    console.log('Total drawings:', result.drawings.length);
    for (const d of result.drawings) {
      console.log(`DRW ${d.drawingNo}: ${d.locations.length} location rows, header qty: ${d.qty}, sections: ${d.sections.length}`);
    }
  });

  it('inspect drawings in 1327', async () => {
    const data = new Uint8Array(readFileSync(join(__dirname, 'fixtures', '1327_gmr_airport.pdf')));
    const pdf = await pdfjsLib.getDocument({ data, useSystemFonts: true }).promise;
    const result = await parsePdf(pdf as any);
    console.log('--- 1327 DRAWINGS ---');
    console.log('Total drawings:', result.drawings.length);
    for (const d of result.drawings) {
      console.log(`DRW ${d.drawingNo}: ${d.locations.length} location rows, header qty: ${d.qty}, sections: ${d.sections.length}`);
    }
  });

  it('verifies Step 1 Light No logic', () => {
    const drawing1: any = {
      id: 'd1',
      drawingNo: '6212',
      qty: 4,
      locations: [
        { id: 'loc1', qty: 2, floor: '1st', zone: 'A', area: 'Room 1' },
        { id: 'loc2', qty: 2, floor: '1st', zone: 'B', area: 'Room 2' },
      ],
    };
    const cells1: any = [
      { id: 'c1', drawingId: 'd1', label: 'S1' },
      { id: 'c2', drawingId: 'd1', label: 'S2' },
    ];
    // Box 1 packs 2 lights of loc1 (S1 qty 2, S2 qty 2)
    // Box 2 packs 2 lights of loc2 (S1 qty 2, S2 qty 2)
    const boxes: any = [
      {
        id: 'b1',
        name: 'Box 1',
        lines: [
          { cellId: 'c1', locationId: 'loc1', qty: 2, areas: [] },
          { cellId: 'c2', locationId: 'loc1', qty: 2, areas: [] },
        ],
      },
      {
        id: 'b2',
        name: 'Box 2',
        lines: [
          { cellId: 'c1', locationId: 'loc2', qty: 2, areas: [] },
          { cellId: 'c2', locationId: 'loc2', qty: 2, areas: [] },
        ],
      },
    ];

    const alloc = computeLiveLightAllocations([drawing1], cells1, boxes);
    // Box 1 lines get lights [1, 2]
    expect(alloc.boxLineLights.get('b1:0')).toEqual([1, 2]);
    expect(alloc.boxLineLights.get('b1:1')).toEqual([1, 2]);
    // Box 2 lines get lights [3, 4]
    expect(alloc.boxLineLights.get('b2:0')).toEqual([3, 4]);
    expect(alloc.boxLineLights.get('b2:1')).toEqual([3, 4]);
    // Location 1 has lights [1, 2], Location 2 has lights [3, 4]
    expect(alloc.locationLights.get('d1:loc1')).toEqual([1, 2]);
    expect(alloc.locationLights.get('d1:loc2')).toEqual([3, 4]);
  });

  it('verifies Step 2 Excel Export & Import round-trip', async () => {
    const { generatePackingListExcel } = await import('../src/export/excelExporter');
    const { readExcelForImport, applyImport } = await import('../src/export/excelImporter');
    const ExcelJS = (await import('exceljs')).default;

    const drawing: any = {
      id: 'd1',
      drawingNo: '6212',
      productCode: 'LPL1SASY-1200',
      rev: 'B',
      type: 'LK01',
      qty: 2,
      locations: [
        { id: 'loc1', qty: 2, floor: '1st', zone: 'A', area: 'Room 1', type: 'LK01' },
      ],
      areas: [],
    };
    const cells: any = [
      { id: 'c1', drawingId: 'd1', label: 'S1', length: 1200, totalQty: 2, remainingQty: 0 },
      { id: 'c2', drawingId: 'd1', label: 'S2', length: 1500, totalQty: 2, remainingQty: 0 },
    ];
    // Box 1 packs 2 lights of S1 and S2
    const boxes: any = [
      {
        id: 'b1',
        name: 'Box 1',
        lines: [
          { cellId: 'c1', locationId: 'loc1', qty: 2, areas: [] },
          { cellId: 'c2', locationId: 'loc1', qty: 2, areas: [] },
        ],
      },
    ];

    const blob = await generatePackingListExcel({
      drawings: [drawing],
      cells,
      boxes,
      packingListNo: 'PL-TEST-001',
      config: { companyName: 'Light Forms' } as any,
    });
    const buf = await blob.arrayBuffer();

    // Inspect the generated workbook
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    const ws = wb.getWorksheet('Packing List');
    expect(ws).toBeDefined();

    // Check header row: Box No. | Light No. | DRW NO. - PRODUCT CODE | Rev | Section | Length mm | Type | Floor | Zone | Area | Qty | Remarks
    // Find header row index
    let headerRowIdx = -1;
    ws?.eachRow((row, rowNum) => {
      if (row.getCell(1).value === 'Box No.') headerRowIdx = rowNum;
    });
    expect(headerRowIdx).toBeGreaterThan(0);
    const hRow = ws!.getRow(headerRowIdx);
    expect(hRow.getCell(1).value).toBe('Box No.');
    expect(hRow.getCell(2).value).toBe('Light No.');
    expect(hRow.getCell(3).value).toBe('DRW NO. - PRODUCT CODE');
    expect(hRow.getCell(4).value).toBe('Rev');
    expect(hRow.getCell(5).value).toBe('Section');
    expect(hRow.getCell(6).value).toBe('Length mm');
    expect(hRow.getCell(7).value).toBe('Type');
    expect(hRow.getCell(8).value).toBe('Floor');
    expect(hRow.getCell(9).value).toBe('Zone');
    expect(hRow.getCell(10).value).toBe('Area');
    expect(hRow.getCell(11).value).toBe('Qty');
    expect(hRow.getCell(12).value).toBe('Remarks');
    expect(hRow.getCell(13).value).toBe('Dimensions (cm)');
    expect(hRow.getCell(14).value).toBe('Weight (kg)');

    // Box 1 has S1 qty 2 and S2 qty 2 -> range format rows (Light No "1-2" and Qty 2)
    const dataRows: any[] = [];
    for (let r = headerRowIdx + 1; r <= ws!.rowCount; r++) {
      const row = ws!.getRow(r);
      const bVal = String(row.getCell(1).value || '');
      const c11 = row.getCell(11).value;
      if (bVal.startsWith('Box') && typeof c11 === 'number' && c11 > 0) {
        dataRows.push({
          box: row.getCell(1).value,
          light: row.getCell(2).value,
          drw: row.getCell(3).value,
          rev: row.getCell(4).value,
          sec: row.getCell(5).value,
          len: row.getCell(6).value,
          type: row.getCell(7).value,
          qty: row.getCell(11).value,
        });
      }
    }
    expect(dataRows.length).toBe(2);
    // Row 1: S1 (lights 1-2, qty 2)
    expect(dataRows[0].light).toBe('1-2');
    expect(dataRows[0].sec).toBe('S1');
    expect(dataRows[0].qty).toBe(2);

    // Row 2: S2 (lights 1-2, qty 2)
    expect(dataRows[1].light).toBe('1-2');
    expect(dataRows[1].sec).toBe('S2');
    expect(dataRows[1].qty).toBe(2);

    // Verify import back
    const file = new File([buf], 'test.xlsx');
    const preview = await readExcelForImport(file);
    const applied = applyImport({
      mode: 'replace',
      rows: preview.rows,
      locations: preview.locations,
      currentDrawings: [drawing],
      currentCells: cells,
      currentBoxes: boxes,
    });
    // Box 1 should be reconstituted with line quantities 2
    expect(applied.boxes.length).toBe(1);
    expect(applied.boxes[0]!.lines.length).toBe(2);
    expect(applied.boxes[0]!.lines[0]!.qty).toBe(2);
    expect(applied.boxes[0]!.lines[1]!.qty).toBe(2);
  });

  it('Step 3: verifies workspace sample PDFs dictionary against 1765 and 1327', async () => {
    const data1765 = new Uint8Array(readFileSync(join(__dirname, 'fixtures', '1765_salesforce_bangalore.pdf')));
    const pdf1765 = await pdfjsLib.getDocument({ data: data1765, useSystemFonts: true }).promise;
    const res1765 = await parsePdf(pdf1765 as any);

    const data1327 = new Uint8Array(readFileSync(join(__dirname, 'fixtures', '1327_gmr_airport.pdf')));
    const pdf1327 = await pdfjsLib.getDocument({ data: data1327, useSystemFonts: true }).promise;
    const res1327 = await parsePdf(pdf1327 as any);

    const allDrawings = [...res1765.drawings, ...res1327.drawings];
    const drwMap = new Map<string, (typeof allDrawings)[0]>();
    for (const d of allDrawings) {
      drwMap.set(d.drawingNo, d);
    }

    const EXPECTED_DICTIONARY: Record<string, { rows: number; qty?: number }> = {
      '6212': { rows: 10 },
      '6231': { rows: 2 },
      '6281': { rows: 7 },
      '6287': { rows: 14 },
      '6307': { rows: 45 },
      '6308': { rows: 1 },
      '6309': { rows: 37 },
      '6310': { rows: 35 },
      '6311': { rows: 2 },
      '6312': { rows: 2 },
      '6313': { rows: 1 },
      '6314': { rows: 2 },
      '6315': { rows: 15 },
      '6316': { rows: 1 },
      '6317': { rows: 1 },
      '6232': { rows: 2 },
      '6233': { rows: 1 },
      '6234': { rows: 1, qty: 8 },
      '6235': { rows: 1 },
      '6547': { rows: 1, qty: 19 },
      '6548': { rows: 1, qty: 15 },
    };

    const results: string[] = [];
    for (const [drwNo, expected] of Object.entries(EXPECTED_DICTIONARY)) {
      const d = drwMap.get(drwNo);
      expect(d, `Drawing ${drwNo} should be found`).toBeDefined();
      const locRows = d!.locations.length;
      expect(locRows, `Drawing ${drwNo} location rows count`).toBe(expected.rows);
      if (expected.qty !== undefined) {
        expect(d!.qty, `Drawing ${drwNo} header qty`).toBe(expected.qty);
      }
      results.push(`${drwNo}: PASS (${locRows} rows${expected.qty ? `, qty ${d!.qty}` : ''})`);
    }
    console.log('--- SELF-TEST RESULTS ---\n' + results.join('\n'));
  });

  it('reads Sr No / Code / Area / Qty table with multi-line area and ignores Total row', () => {
    // Simulated page text items matching user's image:
    // Headers at y = 600:
    // Sr No. (x: 50), Code (x: 120), Area (x: 250), Qty (x: 450)
    // Row 1 (y = 560): 1 | DL4 | OFFICE TOILET | 2
    // Row 2 (y = 520, 508): 2 | DL4 | DAUGHTER'S ROOM \n TOILET | 2
    // Row 3 (y = 470): 3 | DL4 | MASTER TOILET | 2
    // Row 4 (y = 430): Total | 6
    const page = makePage([
      { text: 'Sr No.', x: 50, y: 600, width: 40, height: 10 },
      { text: 'Code', x: 120, y: 600, width: 35, height: 10 },
      { text: 'Area', x: 250, y: 600, width: 40, height: 10 },
      { text: 'Qty', x: 450, y: 600, width: 25, height: 10 },

      // Row 1
      { text: '1', x: 50, y: 560, width: 10, height: 10 },
      { text: 'DL4', x: 120, y: 560, width: 25, height: 10 },
      { text: 'OFFICE TOILET', x: 250, y: 560, width: 80, height: 10 },
      { text: '2', x: 450, y: 560, width: 10, height: 10 },

      // Row 2: multi-line wrapped area
      { text: '2', x: 50, y: 520, width: 10, height: 10 },
      { text: 'DL4', x: 120, y: 520, width: 25, height: 10 },
      { text: "DAUGHTER'S ROOM", x: 250, y: 520, width: 95, height: 10 },
      { text: 'TOILET', x: 250, y: 508, width: 40, height: 10 },
      { text: '2', x: 450, y: 520, width: 10, height: 10 },

      // Row 3
      { text: '3', x: 50, y: 470, width: 10, height: 10 },
      { text: 'DL4', x: 120, y: 470, width: 25, height: 10 },
      { text: 'MASTER TOILET', x: 250, y: 470, width: 80, height: 10 },
      { text: '2', x: 450, y: 470, width: 10, height: 10 },

      // Total Row (must be ignored)
      { text: 'Total', x: 250, y: 430, width: 35, height: 10 },
      { text: '6', x: 450, y: 430, width: 10, height: 10 },
    ]);

    const res = extractAreas(page);
    expect(res.locations.length).toBe(3);
    expect(res.locations[0]!.type).toBe('DL4');
    expect(res.locations[0]!.area).toBe('OFFICE TOILET');
    expect(res.locations[0]!.qty).toBe(2);

    expect(res.locations[1]!.type).toBe('DL4');
    expect(res.locations[1]!.area).toBe("DAUGHTER'S ROOM TOILET");
    expect(res.locations[1]!.qty).toBe(2);

    expect(res.locations[2]!.type).toBe('DL4');
    expect(res.locations[2]!.area).toBe('MASTER TOILET');
    expect(res.locations[2]!.qty).toBe(2);
  });

  it('handles merged Type and Zone cells across multiple rows and ignores Total row', () => {
    // Floor: 1st Floor, Zone: A (merged across 2 rows), Type: DL1 (merged across 2 rows)
    const page = makePage([
      { text: 'Floor', x: 50, y: 600, width: 35, height: 10 },
      { text: 'Zone', x: 120, y: 600, width: 35, height: 10 },
      { text: 'Type', x: 200, y: 600, width: 35, height: 10 },
      { text: 'Area', x: 300, y: 600, width: 35, height: 10 },
      { text: 'Qty', x: 450, y: 600, width: 25, height: 10 },

      // Row 1
      { text: '1st Floor', x: 50, y: 550, width: 50, height: 10 },
      { text: 'A', x: 120, y: 535, width: 15, height: 10 }, // vertically centered merged label
      { text: 'DL1', x: 200, y: 535, width: 25, height: 10 }, // vertically centered merged label
      { text: 'Executive Suite Room', x: 300, y: 550, width: 100, height: 10 },
      { text: '1', x: 450, y: 550, width: 10, height: 10 },

      // Row 2 (inherits 1st Floor, Zone A, Type DL1)
      { text: 'Conference Hall Main', x: 300, y: 520, width: 110, height: 10 },
      { text: '3', x: 450, y: 520, width: 10, height: 10 },

      // Total Row
      { text: 'Grand Total', x: 300, y: 480, width: 60, height: 10 },
      { text: '4', x: 450, y: 480, width: 10, height: 10 },
    ]);

    const res = extractAreas(page);
    expect(res.locations.length).toBe(2);
    expect(res.locations[0]!.floor).toBe('1st');
    expect(res.locations[0]!.zone).toBe('A');
    expect(res.locations[0]!.type).toBe('DL1');
    expect(res.locations[0]!.area).toBe('Executive Suite Room');
    expect(res.locations[0]!.qty).toBe(1);

    expect(res.locations[1]!.floor).toBe('1st');
    expect(res.locations[1]!.zone).toBe('A');
    expect(res.locations[1]!.type).toBe('DL1');
    expect(res.locations[1]!.area).toBe('Conference Hall Main');
    expect(res.locations[1]!.qty).toBe(3);
  });

  it('reads user SRNO / TYPE / AREA / QUANTITY table with multi-line wrapped cells and infers Floor', () => {
    // SRNO (x: 50), TYPE (x: 100), AREA (x: 200), QUANTITY (x: 450)
    const page = makePage([
      { text: 'SRNO', x: 50, y: 600, width: 30, height: 10 },
      { text: 'TYPE', x: 100, y: 600, width: 30, height: 10 },
      { text: 'AREA', x: 200, y: 600, width: 40, height: 10 },
      { text: 'QUANTITY', x: 450, y: 600, width: 50, height: 10 },

      // Row 1: 1 | L7 | FF (Left Side Work Station) | 1
      { text: '1', x: 50, y: 560, width: 10, height: 10 },
      { text: 'L7', x: 100, y: 560, width: 20, height: 10 },
      { text: 'FF (Left Side Work Station)', x: 200, y: 560, width: 140, height: 10 },
      { text: '1', x: 450, y: 560, width: 10, height: 10 },

      // Row 2: 2 | L7 | FF (Right Side Work Station) | 2
      { text: '2', x: 50, y: 530, width: 10, height: 10 },
      { text: 'L7', x: 100, y: 530, width: 20, height: 10 },
      { text: 'FF (Right Side Work Station)', x: 200, y: 530, width: 140, height: 10 },
      { text: '2', x: 450, y: 530, width: 10, height: 10 },

      // Row 3: 3 | L7 | SF (Left Side Work Station) | 2
      { text: '3', x: 50, y: 500, width: 10, height: 10 },
      { text: 'L7', x: 100, y: 500, width: 20, height: 10 },
      { text: 'SF (Left Side Work Station)', x: 200, y: 500, width: 140, height: 10 },
      { text: '2', x: 450, y: 500, width: 10, height: 10 },

      // Row 4: 4 | L7 | SF (Right Side Work Station) | 2
      { text: '4', x: 50, y: 470, width: 10, height: 10 },
      { text: 'L7', x: 100, y: 470, width: 20, height: 10 },
      { text: 'SF (Right Side Work Station)', x: 200, y: 470, width: 140, height: 10 },
      { text: '2', x: 450, y: 470, width: 10, height: 10 },

      // Row 5: 5 | L7 | 3F (Right Side Cubicle Cabin 3, \n 4, 5, & 6 And Work Station) | 2
      // Wrapped across two lines!
      { text: '5', x: 50, y: 435, width: 10, height: 10 },
      { text: 'L7', x: 100, y: 435, width: 20, height: 10 },
      { text: '3F (Right Side Cubicle Cabin 3,', x: 200, y: 442, width: 150, height: 10 },
      { text: '4, 5, & 6 And Work Station)', x: 200, y: 428, width: 140, height: 10 },
      { text: '2', x: 450, y: 428, width: 10, height: 10 },

      // Row 6: 6 | L7 | 4F (Right Side Workstation) | 1
      { text: '6', x: 50, y: 395, width: 10, height: 10 },
      { text: 'L7', x: 100, y: 395, width: 20, height: 10 },
      { text: '4F (Right Side Workstation)', x: 200, y: 395, width: 140, height: 10 },
      { text: '1', x: 450, y: 395, width: 10, height: 10 },

      // Total Row: TOTAL | 10
      { text: 'TOTAL', x: 200, y: 360, width: 40, height: 10 },
      { text: '10', x: 450, y: 360, width: 15, height: 10 },
    ]);

    const res = extractAreas(page);
    expect(res.locations.length).toBe(6);

    expect(res.locations[0]!.type).toBe('L7');
    expect(res.locations[0]!.floor).toBe('FF');
    expect(res.locations[0]!.qty).toBe(1);

    expect(res.locations[1]!.type).toBe('L7');
    expect(res.locations[1]!.floor).toBe('FF');
    expect(res.locations[1]!.qty).toBe(2);

    expect(res.locations[2]!.type).toBe('L7');
    expect(res.locations[2]!.floor).toBe('SF');
    expect(res.locations[2]!.qty).toBe(2);

    expect(res.locations[3]!.type).toBe('L7');
    expect(res.locations[3]!.floor).toBe('SF');
    expect(res.locations[3]!.qty).toBe(2);

    // Row 5 must be properly merged
    expect(res.locations[4]!.type).toBe('L7');
    expect(res.locations[4]!.floor).toBe('3F');
    expect(res.locations[4]!.area).toBe('3F (Right Side Cubicle Cabin 3, 4, 5, & 6 And Work Station)');
    expect(res.locations[4]!.qty).toBe(2);

    expect(res.locations[5]!.type).toBe('L7');
    expect(res.locations[5]!.floor).toBe('4F');
    expect(res.locations[5]!.qty).toBe(1);
  });

  it('correctly parses Drawing 6252: extracts Rev C.1 (ignores template Rev 01) and 4 rows (Qty 5)', () => {
    // Top right table:
    // SRNO | TYPE | AREA | QUANTITY
    // 1 | L7 | FF (Left Side Work Station) | 1
    // 2 | L7 | SF (Right Side Work Station) | 1
    // 3 | L7 | 3F (Right Side Cubicle Cabin 3, \n 4, 5, & 6 And Work Station) | 1
    // 4 | L7 | 3F (Left Side Cubicle Cabin 1, 2 \n & Work Station) | 2
    // TOTAL | 5
    const page = makePage([
      // Title block items
      { text: 'Rev: C.1', x: 150, y: 100, width: 60, height: 10 },
      // Template footer that must be ignored
      { text: 'FR/PJ/02/01 REV 01', x: 50, y: 30, width: 100, height: 10 },

      // Table headers
      { text: 'SRNO', x: 700, y: 700, width: 30, height: 10 },
      { text: 'TYPE', x: 740, y: 700, width: 30, height: 10 },
      { text: 'AREA', x: 800, y: 700, width: 50, height: 10 },
      { text: 'QUANTITY', x: 960, y: 700, width: 50, height: 10 },

      // Row 1: 1 | L7 | FF (Left Side Work Station) | 1
      { text: '1', x: 700, y: 660, width: 10, height: 10 },
      { text: 'L7', x: 740, y: 660, width: 20, height: 10 },
      { text: 'FF (Left Side Work Station)', x: 800, y: 660, width: 140, height: 10 },
      { text: '1', x: 960, y: 660, width: 10, height: 10 },

      // Row 2: 2 | L7 | SF (Right Side Work Station) | 1
      { text: '2', x: 700, y: 620, width: 10, height: 10 },
      { text: 'L7', x: 740, y: 620, width: 20, height: 10 },
      { text: 'SF (Right Side Work Station)', x: 800, y: 620, width: 140, height: 10 },
      { text: '1', x: 960, y: 620, width: 10, height: 10 },

      // Row 3: 3 | L7 | 3F (Right Side Cubicle Cabin 3, \n 4, 5, & 6 And Work Station) | 1
      { text: '3', x: 700, y: 565, width: 10, height: 10 },
      { text: 'L7', x: 740, y: 565, width: 20, height: 10 },
      { text: '3F (Right Side Cubicle Cabin 3,', x: 800, y: 575, width: 150, height: 10 },
      { text: '4, 5, & 6 And Work Station)', x: 800, y: 555, width: 140, height: 10 },
      { text: '1', x: 960, y: 555, width: 10, height: 10 },

      // Row 4: 4 | L7 | 3F (Left Side Cubicle Cabin 1, 2 \n & Work Station) | 2
      { text: '4', x: 700, y: 510, width: 10, height: 10 },
      { text: 'L7', x: 740, y: 510, width: 20, height: 10 },
      { text: '3F (Left Side Cubicle Cabin 1, 2', x: 800, y: 520, width: 150, height: 10 },
      { text: '& Work Station)', x: 800, y: 500, width: 100, height: 10 },
      { text: '2', x: 960, y: 500, width: 10, height: 10 },

      // Total Row: TOTAL | 5
      { text: 'TOTAL', x: 800, y: 460, width: 40, height: 10 },
      { text: '5', x: 960, y: 460, width: 10, height: 10 },
    ]);

    // 1. Verify Rev C.1 extraction (must NOT be '01')
    const revRes = extractRev(page);
    expect(revRes.value).toBe('C.1');

    // 2. Verify Table extraction: EXACTLY 4 rows, total Qty 5
    const areaRes = extractAreas(page);
    expect(areaRes.locations.length).toBe(4);

    const totalQty = areaRes.locations.reduce((sum, l) => sum + (l.qty || 0), 0);
    expect(totalQty).toBe(5);

    expect(areaRes.locations[0]!.floor).toBe('FF');
    expect(areaRes.locations[0]!.qty).toBe(1);

    expect(areaRes.locations[1]!.floor).toBe('SF');
    expect(areaRes.locations[1]!.qty).toBe(1);

    expect(areaRes.locations[2]!.floor).toBe('3F');
    expect(areaRes.locations[2]!.area).toBe('3F (Right Side Cubicle Cabin 3, 4, 5, & 6 And Work Station)');
    expect(areaRes.locations[2]!.qty).toBe(1);

    expect(areaRes.locations[3]!.floor).toBe('3F');
    expect(areaRes.locations[3]!.area).toBe('3F (Left Side Cubicle Cabin 1, 2 & Work Station)');
    expect(areaRes.locations[3]!.qty).toBe(2);

    // 3. Verify Universal Table Reader fallback directly
    const uTables = extractTablesFromPage(page, null);
    const locTables = uTables.filter(t => t.type === 'locations' && t.locations.length > 0);
    expect(locTables.length).toBeGreaterThanOrEqual(1);
    expect(locTables[0]!.locations.length).toBe(4);
    const uTotalQty = locTables[0]!.locations.reduce((sum, l) => sum + (l.qty || 0), 0);
    expect(uTotalQty).toBe(5);
  });
});
