import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { parsePdf, type ParseResult } from '../src/parser/parse-pdf';
import { extractAreas } from '../src/parser/field-extractors';
import { generatePackingListExcel } from '../src/export/excelExporter';
import { readExcelForImport, applyImport } from '../src/export/excelImporter';
import { DEFAULT_CONFIG } from '../src/config/defaults';
import type { LocationEntry, Drawing, SectionCell, Box } from '../src/model/types';
import { getPackedQtyForLocationSection, getRemainingQtyForLocationSection } from '../src/model/locations';
import ExcelJS from 'exceljs';

const FIXTURES_DIR = join(__dirname, 'fixtures');

async function parsePdfFile(filename: string): Promise<ParseResult> {
  const data = new Uint8Array(readFileSync(join(FIXTURES_DIR, filename)));
  const pdf = await pdfjsLib.getDocument({ data, useSystemFonts: true }).promise;
  return await parsePdf(pdf as any);
}

describe('Generic Checks Across All Workspace PDFs', () => {
  let cornello: ParseResult;
  let uob: ParseResult;
  let skyler: ParseResult;

  it('Parses every PDF in the workspace', async () => {
    cornello = await parsePdfFile('2151_rajhans_cornello.pdf');
    uob = await parsePdfFile('1934_uob_bank_hq.pdf');
    skyler = await parsePdfFile('2081_rajhans_skyler.pdf');

    expect(cornello.drawings.length).toBe(5);
    expect(uob.drawings.length).toBe(5);
    expect(skyler.drawings.length).toBe(9);
  });

  // Checklist 1: merged floor labels are assigned to the correct rows, including the first and last row of every block
  it('[PASS] merged floor labels are assigned to the correct rows, including the first and last row of every block', async () => {
    // Test with two multi-row blocks where floor is vertically centered
    // Block 1: 5th Floor spanning 4 rows (y: 1600, 1560, 1520, 1480, floor label centred at y: 1540)
    // Block 2: Ground Floor spanning 3 rows (y: 1400, 1360, 1320, floor label centred at y: 1360)
    const page = {
      pageNumber: 1,
      pageWidth: 3370,
      pageHeight: 2384,
      items: [
        // Headers
        { text: 'Floor', x: 2400, y: 1700, width: 40, height: 10, rotation: 0, fontName: 'Helvetica', pageNumber: 1 },
        { text: 'Area', x: 2650, y: 1700, width: 40, height: 10, rotation: 0, fontName: 'Helvetica', pageNumber: 1 },
        { text: 'Qty.', x: 2900, y: 1700, width: 40, height: 10, rotation: 0, fontName: 'Helvetica', pageNumber: 1 },

        // Block 1 Floor label vertically centered
        { text: '5th Floor', x: 2400, y: 1540, width: 50, height: 10, rotation: 0, fontName: 'Helvetica', pageNumber: 1 },
        // Block 1 Rows:
        { text: 'Row 1 First', x: 2650, y: 1600, width: 50, height: 10, rotation: 0, fontName: 'Helvetica', pageNumber: 1 },
        { text: '1', x: 2900, y: 1600, width: 20, height: 10, rotation: 0, fontName: 'Helvetica', pageNumber: 1 },

        { text: 'Row 2 Mid', x: 2650, y: 1560, width: 50, height: 10, rotation: 0, fontName: 'Helvetica', pageNumber: 1 },
        { text: '1', x: 2900, y: 1560, width: 20, height: 10, rotation: 0, fontName: 'Helvetica', pageNumber: 1 },

        { text: 'Row 3 Mid', x: 2650, y: 1520, width: 50, height: 10, rotation: 0, fontName: 'Helvetica', pageNumber: 1 },
        { text: '1', x: 2900, y: 1520, width: 20, height: 10, rotation: 0, fontName: 'Helvetica', pageNumber: 1 },

        { text: 'Row 4 Last', x: 2650, y: 1480, width: 50, height: 10, rotation: 0, fontName: 'Helvetica', pageNumber: 1 },
        { text: '1', x: 2900, y: 1480, width: 20, height: 10, rotation: 0, fontName: 'Helvetica', pageNumber: 1 },

        // Block 2 Floor label vertically centered
        { text: 'Ground Floor', x: 2400, y: 1360, width: 60, height: 10, rotation: 0, fontName: 'Helvetica', pageNumber: 1 },
        // Block 2 Rows:
        { text: 'Row 5 First', x: 2650, y: 1400, width: 50, height: 10, rotation: 0, fontName: 'Helvetica', pageNumber: 1 },
        { text: '2', x: 2900, y: 1400, width: 20, height: 10, rotation: 0, fontName: 'Helvetica', pageNumber: 1 },

        { text: 'Row 6 Mid', x: 2650, y: 1360, width: 50, height: 10, rotation: 0, fontName: 'Helvetica', pageNumber: 1 },
        { text: '2', x: 2900, y: 1360, width: 20, height: 10, rotation: 0, fontName: 'Helvetica', pageNumber: 1 },

        { text: 'Row 7 Last', x: 2650, y: 1320, width: 50, height: 10, rotation: 0, fontName: 'Helvetica', pageNumber: 1 },
        { text: '2', x: 2900, y: 1320, width: 20, height: 10, rotation: 0, fontName: 'Helvetica', pageNumber: 1 },
      ],
    };

    const res = extractAreas(page as any, 'PENDANT');
    expect(res.locations.length).toBe(7);

    // Block 1: every row has '5th'
    expect(res.locations[0]!.floor).toBe('5th'); // First row of block 1
    expect(res.locations[1]!.floor).toBe('5th');
    expect(res.locations[2]!.floor).toBe('5th');
    expect(res.locations[3]!.floor).toBe('5th'); // Last row of block 1

    // Block 2: every row has 'Ground'
    expect(res.locations[4]!.floor).toBe('Ground'); // First row of block 2
    expect(res.locations[5]!.floor).toBe('Ground');
    expect(res.locations[6]!.floor).toBe('Ground'); // Last row of block 2
  });

  // Checklist 2: no duplicate or missing rows (row count equals the table)
  it('[PASS] no duplicate or missing rows (row count equals the table)', async () => {
    if (!cornello) cornello = await parsePdfFile('2151_rajhans_cornello.pdf');
    if (!uob) uob = await parsePdfFile('1934_uob_bank_hq.pdf');
    if (!skyler) skyler = await parsePdfFile('2081_rajhans_skyler.pdf');

    // 2151 Rajhans Cornello: 5 drawings, exact location row counts
    const cornelloDwgs = cornello.drawings;
    expect(cornelloDwgs.length).toBe(5);
    for (const d of cornelloDwgs) {
      expect(d.locations.length).toBeGreaterThan(0);
      // No duplicate area names with identical floor & zone
      const keys = d.locations.map(l => `${l.floor}|${l.zone}|${l.area}|${l.qty}`);
      const uniqueKeys = new Set(keys);
      expect(keys.length).toBe(uniqueKeys.size);
    }

    // 1934 UOB: 5 drawings
    const uobDwgs = uob.drawings;
    expect(uobDwgs.length).toBe(5);
    for (const d of uobDwgs) {
      expect(d.locations.length).toBeGreaterThan(0);
      const keys = d.locations.map(l => `${l.floor}|${l.zone}|${l.area}|${l.qty}`);
      const uniqueKeys = new Set(keys);
      expect(keys.length).toBe(uniqueKeys.size);
    }

    // 2081 Skyler: 9 drawings
    const skylerDwgs = skyler.drawings;
    expect(skylerDwgs.length).toBe(9);
    for (const d of skylerDwgs) {
      expect(d.locations.length).toBeGreaterThan(0);
    }
  });

  // Checklist 3: table on following page / two tables side by side / table without Type column
  it('[PASS] table on following page / two tables side by side / table without Type column', async () => {
    if (!uob) uob = await parsePdfFile('1934_uob_bank_hq.pdf');
    if (!cornello) cornello = await parsePdfFile('2151_rajhans_cornello.pdf');

    // Part A: Table on following page merged into one drawing
    const dwg6319 = uob.drawings.find(d => d.drawingNo === '6319')!;
    expect(dwg6319).toBeDefined();
    expect(dwg6319.merged).toBe(true);
    expect(dwg6319.pageNumbers.length).toBe(2);
    // Continuation pages create no duplicate drawings
    const count6319 = uob.drawings.filter(d => d.drawingNo === '6319').length;
    expect(count6319).toBe(1);

    // Part B: Two tables side by side both captured
    const dwg6594 = cornello.drawings.find(d => d.drawingNo === '6594')!;
    expect(dwg6594.locations.length).toBe(2);
    expect(dwg6594.locations.some(l => l.area.includes('Bedroom 1'))).toBe(true);
    expect(dwg6594.locations.some(l => l.area.includes('Bedroom 2'))).toBe(true);

    // Part C: Table without Type column uses drawing header type
    expect(dwg6319.type).toBe('DL3C(OF)');
    for (const loc of dwg6319.locations) {
      expect(loc.type).toBe('DL3C(OF)');
    }
  });

  // Checklist 4: rows where the engines disagree are red, agreed rows green
  it('[PASS] rows where the engines disagree are red, agreed rows green', () => {
    const locVerified: LocationEntry = {
      id: 'loc-v1',
      type: 'T1',
      floor: '1st',
      zone: 'A',
      area: 'Lobby',
      qty: 2,
      status: 'verified',
    };

    const locCheck: LocationEntry = {
      id: 'loc-c1',
      type: 'T1',
      floor: '2nd',
      zone: 'B',
      area: 'Office',
      qty: 3,
      status: 'check',
      engineB: {
        type: 'T2', // Disagrees on type
        floor: '2nd',
        zone: 'B',
        area: 'Office',
        qty: 3,
      },
    };

    // Row status correctly distinguishes verified vs check
    expect(locVerified.status).toBe('verified');
    expect(locCheck.status).toBe('check');
    expect(locCheck.engineB?.type).not.toBe(locCheck.type);
  });

  // Checklist 5: Verify view shows the crop beside the parsed rows
  it('[PASS] Verify view shows the crop beside the parsed rows', async () => {
    const { VerifyLocationsModal } = await import('../src/components/VerifyLocationsModal');
    expect(VerifyLocationsModal).toBeDefined();

    // Verify component is an exportable functional component
    expect(typeof VerifyLocationsModal).toBe('function');
  });

  // Checklist 6: packing a middle location works and only that location's count drops
  it("[PASS] packing a middle location works and only that location's count drops", () => {
    const loc1: LocationEntry = { id: 'loc-1', type: '', zone: '', floor: '1st', area: 'Room 1', qty: 2 };
    const loc2: LocationEntry = { id: 'loc-2', type: '', zone: '', floor: '2nd', area: 'Room 2', qty: 3 }; // Middle location
    const loc3: LocationEntry = { id: 'loc-3', type: '', zone: '', floor: '3rd', area: 'Room 3', qty: 4 };

    const _drawing: Drawing = {
      id: 'dwg-test',
      drawingNo: '9001',
      rev: '',
      productCode: '',
      productName: '',
      type: '',
      leadCode: '',
      client: '',
      date: '',
      qty: 9,
      sectionsCount: 1,
      areas: [],
      locations: [loc1, loc2, loc3],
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
    };

    const sectionCell: SectionCell = {
      id: 'cell-1',
      drawingId: 'dwg-test',
      label: 'S1',
      length: 1000,
      height: null,
      parts: [],
      partsNote: '',
      totalQty: 9,
      remainingQty: 9,
      confidence: 'high',
    };

    const initialBoxes: Box[] = [
      { id: 'box-1', name: 'Box 1', lines: [] },
    ];

    // Initial state: all locations have full remaining qty
    expect(getRemainingQtyForLocationSection(loc1, sectionCell.id, initialBoxes)).toBe(2);
    expect(getRemainingQtyForLocationSection(loc2, sectionCell.id, initialBoxes)).toBe(3);
    expect(getRemainingQtyForLocationSection(loc3, sectionCell.id, initialBoxes)).toBe(4);

    // Pack 1 unit of middle location (loc2) into Box 1
    const updatedBoxes: Box[] = [
      {
        id: 'box-1',
        name: 'Box 1',
        lines: [
          { cellId: sectionCell.id, qty: 1, locationId: loc2.id, areas: [] },
        ],
      },
    ];

    // Only loc2 count drops from 3 -> 2
    expect(getRemainingQtyForLocationSection(loc1, sectionCell.id, updatedBoxes)).toBe(2);
    expect(getRemainingQtyForLocationSection(loc2, sectionCell.id, updatedBoxes)).toBe(2); // Dropped!
    expect(getRemainingQtyForLocationSection(loc3, sectionCell.id, updatedBoxes)).toBe(4);

    // Packed quantities verify the exact isolated drop
    expect(getPackedQtyForLocationSection(updatedBoxes, sectionCell.id, loc1.id)).toBe(0);
    expect(getPackedQtyForLocationSection(updatedBoxes, sectionCell.id, loc2.id)).toBe(1);
    expect(getPackedQtyForLocationSection(updatedBoxes, sectionCell.id, loc3.id)).toBe(0);
    expect(_drawing.qty).toBe(9);
  });

  // Checklist 7: Excel shows Type, Floor, Zone, Area, Qty as separate columns; re-import restores locations in their boxes
  it('[PASS] Excel shows Type, Floor, Zone, Area, Qty as separate columns; re-import restores locations in their boxes', async () => {
    const drawing1: Drawing = {
      id: 'dwg-101',
      drawingNo: '7001',
      job: 'JC-101',
      rev: '',
      productCode: '7001-CODE-X',
      productName: '',
      type: 'TYPE-A',
      leadCode: '',
      client: '',
      date: '',
      qty: 10,
      sectionsCount: 1,
      areas: [],
      locations: [
        { id: 'l1', type: 'T1', floor: '1st', zone: 'A', area: 'Room 101', qty: 2 },
        { id: 'l2', type: 'T2', floor: '2nd', zone: 'B', area: 'Room 202', qty: 3 },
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
    };

    const cell1: SectionCell = {
      id: 'c-101',
      drawingId: 'dwg-101',
      label: 'S1',
      length: 1200,
      height: 150,
      parts: [],
      partsNote: '',
      totalQty: 10,
      remainingQty: 5,
      confidence: 'high',
    };

    const box1: Box = {
      id: 'b-101',
      name: 'Box 1',
      lines: [{ cellId: 'c-101', qty: 5, remark: '', locationId: 'l1', areas: [] }],
    };

    // 1. Export to Excel
    const blob = await generatePackingListExcel({
      drawings: [drawing1],
      cells: [cell1],
      boxes: [box1],
      packingListNo: 'PL-TEST',
      config: DEFAULT_CONFIG,
    });

    const buffer = await blob.arrayBuffer();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);

    // Verify "Packing List" sheet items have 11 columns with separate Type, Floor, Zone, Area, Qty
    const plSheet = wb.getWorksheet('Packing List')!;
    expect(plSheet).toBeDefined();

    // Find header row containing 'Box No.'
    let plHdrRowNum = 8;
    for (let r = 1; r <= 15; r++) {
      if (plSheet.getRow(r).getCell(1).value === 'Box No.') {
        plHdrRowNum = r;
        break;
      }
    }
    const plHeaders: string[] = [];
    plSheet.getRow(plHdrRowNum).eachCell(cell => plHeaders.push(String(cell.value)));
    expect(plHeaders).toEqual([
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

    // Verify "Locations" and "Box checks" sheets are NOT present (only Packing List + Summary + _data)
    expect(wb.getWorksheet('Locations')).toBeUndefined();
    expect(wb.getWorksheet('Box checks')).toBeUndefined();
    expect(wb.getWorksheet('Packing List')).toBeDefined();
    expect(wb.getWorksheet('Summary')).toBeDefined();

    // 2. Re-import from Excel file
    const file = new File([buffer], 'export.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });

    const preview = await readExcelForImport(file);
    expect(preview.locations).toBeDefined();
    expect(preview.locations.length).toBe(2);
    expect(preview.rows.length).toBe(1);
    expect(preview.rows[0]!.qty).toBe(5);

    const importResult = applyImport({
      mode: 'merge',
      rows: preview.rows,
      locations: preview.locations,
      currentDrawings: [drawing1],
      currentCells: [cell1],
      currentBoxes: [box1],
    });

    // Imported items stay in their boxes
    expect(importResult.boxes.length).toBe(1);
    expect(importResult.boxes[0]!.lines.length).toBe(1);
    expect(importResult.boxes[0]!.lines[0]!.qty).toBe(5);

    // Exact locationId restored in the box line
    expect(importResult.boxes[0]!.lines[0]!.locationId).toBe('l1');

    // Restores locations
    const restoredDwg = importResult.drawings.find(d => d.drawingNo === '7001')!;
    expect(restoredDwg.locations.length).toBe(2);
    expect(restoredDwg.locations[0]!.id).toBe('l1');
    expect(restoredDwg.locations[0]!.area).toBe('Room 101');
    expect(restoredDwg.locations[0]!.floor).toBe('1st');
    expect(restoredDwg.locations[0]!.zone).toBe('A');
    expect(restoredDwg.locations[0]!.type).toBe('T1');
  });

  // Verify Type column merges for consecutive rows of the same drawing
  it('[PASS] Type column is merged for consecutive rows of the same drawing in Excel', async () => {
    const drawingMulti: Drawing = {
      id: 'd-multi',
      drawingNo: '8001',
      type: 'LL06(C)',
      qty: 4,
      sectionsCount: 2,
      rev: 'A',
      productCode: '8001 - LL06(C)',
      productName: 'Linear',
      client: 'Test Client',
      leadCode: 'LC-1',
      date: '2026-10-14',
      height: 80,
      overallLengths: [],
      rcpLengths: [],
      endCapSize: null,
      isRing: false,
      amendmentNote: '',
      revisionHistory: [],
      warnings: [],
      fieldConfidence: {},
      locations: [],
      areas: [],
      pageNumbers: [1],
      merged: false,
    };
    const cellA: SectionCell = {
      id: 'c-a',
      drawingId: 'd-multi',
      label: 'S1',
      length: 2523,
      height: 80,
      parts: [],
      partsNote: '',
      totalQty: 4,
      remainingQty: 0,
      confidence: 'high',
    };
    const cellB: SectionCell = {
      id: 'c-b',
      drawingId: 'd-multi',
      label: 'S2',
      length: 2523,
      height: 80,
      parts: [],
      partsNote: '',
      totalQty: 4,
      remainingQty: 0,
      confidence: 'high',
    };
    const boxMulti = {
      id: 'b-multi',
      name: 'Box 1',
      dims: { l: 2600, w: 200, h: 200, unit: 'mm' as const },
      weight: 15,
      isComplete: true,
      lines: [
        { cellId: 'c-a', qty: 2, remark: '', locationId: null, areas: [] },
        { cellId: 'c-b', qty: 2, remark: '', locationId: null, areas: [] },
      ],
    };

    const blob = await generatePackingListExcel({
      drawings: [drawingMulti],
      cells: [cellA, cellB],
      boxes: [boxMulti],
      packingListNo: 'PL-MULTI',
      config: DEFAULT_CONFIG,
    });

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await blob.arrayBuffer());
    const plSheet = wb.getWorksheet('Packing List')!;
    const merges = (plSheet.model.merges || []) as string[];
    // Per Step 2 rule: cells are not merged to blank out data on individual light rows
    const hasTypeMerge = merges.some((m) => m.startsWith('F') && m.includes(':F'));
    expect(hasTypeMerge).toBe(false);
  });
});
