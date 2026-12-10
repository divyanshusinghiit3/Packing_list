import { describe, it, expect } from 'vitest';
import ExcelJS from 'exceljs';
import { generatePackingListExcel } from '../src/export/excelExporter';
import { readExcelForImport } from '../src/export/excelImporter';
import { extractRev } from '../src/parser/field-extractors';
import { createBlankDrawing, createCustomDrawing } from '../src/model/drawings';
import { createCellsForDrawing } from '../src/model/cells';
import { DEFAULT_CONFIG } from '../src/config/defaults';
import type { Box, Pallet, SectionCell, Drawing } from '../src/model/types';

describe('Fixes Verification for 4 Items & 6 Checklist Tests', () => {
  const drawing: Drawing = {
    ...createBlankDrawing(),
    id: 'd1',
    drawingNo: 'DWG-001',
    productCode: 'PROD-001',
    rev: 'A',
    qty: 10,
    locations: [
      { id: 'loc1', type: '-', floor: '1st', zone: 'A', area: 'Room 101', qty: 10, status: 'verified' },
    ],
  };

  const cells: SectionCell[] = [
    {
      id: 'c1',
      drawingId: 'd1',
      label: 'S1',
      length: 2400,
      parts: [],
      partsNote: '',
      totalQty: 10,
      remainingQty: 0,
      height: 75,
      confidence: 'high',
      type: 'Linear',
    },
  ];

  it('1. 2 pallets with several boxes: pallet cell and the three pallet columns merged across each pallet rows, one empty row between the pallets', async () => {
    const boxes: Box[] = [
      { id: 'b1', origNo: 1, name: 'Box 1', dims: { l: 100, w: 50, h: 40, unit: 'cm' }, weight: 20, lines: [{ cellId: 'c1', qty: 2, areas: [] }] },
      { id: 'b2', origNo: 2, name: 'Box 2', dims: { l: 100, w: 50, h: 40, unit: 'cm' }, weight: 25, lines: [{ cellId: 'c1', qty: 2, areas: [] }] },
      { id: 'b3', origNo: 3, name: 'Box 3', dims: { l: 100, w: 50, h: 40, unit: 'cm' }, weight: 30, lines: [{ cellId: 'c1', qty: 2, areas: [] }] },
      { id: 'b4', origNo: 4, name: 'Box 4', dims: { l: 100, w: 50, h: 40, unit: 'cm' }, weight: 35, lines: [{ cellId: 'c1', qty: 2, areas: [] }] },
    ];

    const pallets: Pallet[] = [
      { id: 'p1', name: 'Pallet 1', l: '277', b: '86', h: '75', weight: '500', boxIds: ['b1', 'b2'] },
      { id: 'p2', name: 'Pallet 2', l: '200', b: '80', h: '70', weight: '450', boxIds: ['b3', 'b4'] },
    ];

    const blob = await generatePackingListExcel({
      drawings: [drawing],
      cells,
      boxes,
      pallets,
      packingListNo: 'PL-TEST-002',
      config: DEFAULT_CONFIG,
    });

    const buffer = await blob.arrayBuffer();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);
    const ws = wb.getWorksheet('Packing List')!;

    // Find headers on row 8
    const hdrRow = ws.getRow(8);
    expect(hdrRow.getCell(1).value).toBe('Pallet');
    expect(hdrRow.getCell(16).value).toBe('Weight (kg)');
    expect(hdrRow.getCell(17).value).toBe('PALLET DIMENSION');
    expect(hdrRow.getCell(18).value).toBe('PALLET NET WEIGHT(Kg)');
    expect(hdrRow.getCell(19).value).toBe('PALLET GROSS WEIGHT(Kg)');

    // Pallet 1 has boxes b1 and b2 -> row 9 and row 10
    expect(ws.getCell('A9').value).toBe('Pallet 1');
    expect(ws.getCell('Q9').value).toBe('277*86*75');
    expect(ws.getCell('R9').value).toBe(45); // 20 + 25 = 45
    expect(ws.getCell('S9').value).toBe('500');

    // Row 11 is the empty spacer row between pallets
    const spacerRow = ws.getRow(11);
    const spacerVals = spacerRow.values as any[];
    const isSpacerEmpty = !spacerVals || spacerVals.filter(Boolean).length === 0;
    expect(isSpacerEmpty).toBe(true);

    // Pallet 2 starts at row 12 -> b3 and b4 -> row 12 and 13
    expect(ws.getCell('A12').value).toBe('Pallet 2');
    expect(ws.getCell('Q12').value).toBe('200*80*70');
    expect(ws.getCell('R12').value).toBe(65); // 30 + 35 = 65
    expect(ws.getCell('S12').value).toBe('450');

    // Merging check:
    // Pallet 1 rows: 9 to 10 (col 1, 17, 18, 19 merged)
    // Pallet 2 rows: 12 to 13 (col 1, 17, 18, 19 merged)
    const merges = Object.keys((ws as any)._merges);
    expect(merges.some(m => m === 'A9:A10' || m.includes('A9'))).toBe(true);
    expect(merges.some(m => m === 'Q9:Q10' || m.includes('Q9'))).toBe(true);
    expect(merges.some(m => m === 'R9:R10' || m.includes('R9'))).toBe(true);
    expect(merges.some(m => m === 'S9:S10' || m.includes('S9'))).toBe(true);

    expect(merges.some(m => m === 'A12:A13' || m.includes('A12'))).toBe(true);
    expect(merges.some(m => m === 'Q12:Q13' || m.includes('Q12'))).toBe(true);
    expect(merges.some(m => m === 'R12:R13' || m.includes('R12'))).toBe(true);
    expect(merges.some(m => m === 'S12:S13' || m.includes('S12'))).toBe(true);
  });

  it('2. net weight = sum of box kg, gross = typed pallet weight, dimension looks like 277*86*75', async () => {
    const boxes: Box[] = [
      { id: 'b1', origNo: 1, name: 'Box 1', dims: { l: 100, w: 50, h: 40, unit: 'cm' }, weight: 12.5, lines: [{ cellId: 'c1', qty: 2, areas: [] }] },
      { id: 'b2', origNo: 2, name: 'Box 2', dims: { l: 100, w: 50, h: 40, unit: 'cm' }, weight: 17.5, lines: [{ cellId: 'c1', qty: 2, areas: [] }] },
    ];
    const pallets: Pallet[] = [
      { id: 'p1', name: 'Pallet 1', l: '277', b: '86', h: '75', weight: '250', boxIds: ['b1', 'b2'] },
    ];

    const blob = await generatePackingListExcel({
      drawings: [drawing],
      cells,
      boxes,
      pallets,
      packingListNo: 'PL-TEST-003',
      config: DEFAULT_CONFIG,
    });

    const buffer = await blob.arrayBuffer();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);
    const ws = wb.getWorksheet('Packing List')!;

    // Dimension: 277*86*75
    expect(ws.getCell('Q9').value).toBe('277*86*75');
    // Net weight: 12.5 + 17.5 = 30
    expect(ws.getCell('R9').value).toBe(30);
    // Gross weight: typed weight '250'
    expect(ws.getCell('S9').value).toBe('250');
  });

  it('3. re-import of that Excel restores the pallets and boxes', async () => {
    const boxes: Box[] = [
      { id: 'b1', origNo: 1, name: 'Box 1', dims: { l: 100, w: 50, h: 40, unit: 'cm' }, weight: 20, lines: [{ cellId: 'c1', qty: 2, areas: [] }] },
      { id: 'b2', origNo: 2, name: 'Box 2', dims: { l: 100, w: 50, h: 40, unit: 'cm' }, weight: 25, lines: [{ cellId: 'c1', qty: 2, areas: [] }] },
    ];
    const pallets: Pallet[] = [
      { id: 'p1', name: 'Pallet 1', l: '277', b: '86', h: '75', weight: '500', remarks: 'Fragile', boxIds: ['b1', 'b2'] },
    ];

    const blob = await generatePackingListExcel({
      drawings: [drawing],
      cells,
      boxes,
      pallets,
      packingListNo: 'PL-TEST-004',
      config: DEFAULT_CONFIG,
    });

    const arrayBuf = await blob.arrayBuffer();
    const file = {
      arrayBuffer: async () => arrayBuf,
      name: 'packing-list.xlsx',
    } as unknown as File;

    const imported = await readExcelForImport(file);
    expect(imported.pallets).toBeDefined();
    expect(imported.pallets!.length).toBeGreaterThanOrEqual(1);

    const impP1 = imported.pallets!.find(p => p.name === 'Pallet 1');
    expect(impP1).toBeDefined();
    expect(impP1!.l).toBe('277');
    expect(impP1!.b).toBe('86');
    expect(impP1!.h).toBe('75');
    expect(impP1!.weight).toBe('500');
    expect(imported.rows.length).toBeGreaterThanOrEqual(2);
  });

  it('4. a sheet whose revision table lists A, B, C but only A is filled and whose title block says Rev: A gives Rev A', () => {
    const pageItems: any = {
      pageNumber: 1,
      width: 800,
      height: 600,
      items: [
        // Title block: label "Rev:" and value "A"
        { text: 'Rev:', x: 600, y: 50, width: 30, height: 12 },
        { text: 'A', x: 635, y: 50, width: 10, height: 12 },
        // Revision table header
        { text: 'Rev', x: 100, y: 500, width: 25, height: 12 },
        { text: 'Date', x: 200, y: 500, width: 25, height: 12 },
        { text: 'Amendment', x: 350, y: 500, width: 60, height: 12 },
        // Row 1: A is filled
        { text: 'A', x: 100, y: 480, width: 10, height: 12 },
        { text: '12/03/2026', x: 200, y: 480, width: 60, height: 12 },
        { text: 'Initial Release', x: 350, y: 480, width: 80, height: 12 },
        // Row 2: B is pre-printed with empty date and empty amendment
        { text: 'B', x: 100, y: 460, width: 10, height: 12 },
        // Row 3: C is pre-printed with empty date and empty amendment
        { text: 'C', x: 100, y: 440, width: 10, height: 12 },
      ],
    };

    const res = extractRev(pageItems);
    expect(res.value).toBe('A');

    // Also test when title block has no Rev: label at all
    const pageWithoutTitleBlockRev: any = {
      pageNumber: 1,
      width: 800,
      height: 600,
      items: [
        // Revision table header
        { text: 'Rev', x: 100, y: 500, width: 25, height: 12 },
        { text: 'Date', x: 200, y: 500, width: 25, height: 12 },
        { text: 'Amendment', x: 350, y: 500, width: 60, height: 12 },
        // Row 1: A is filled
        { text: 'A', x: 100, y: 480, width: 10, height: 12 },
        { text: '12/03/2026', x: 200, y: 480, width: 60, height: 12 },
        { text: 'Initial Release', x: 350, y: 480, width: 80, height: 12 },
        // Row 2: B is pre-printed with empty date and empty amendment
        { text: 'B', x: 100, y: 460, width: 10, height: 12 },
        // Row 3: C is pre-printed with empty date and empty amendment
        { text: 'C', x: 100, y: 440, width: 10, height: 12 },
      ],
    };

    const res2 = extractRev(pageWithoutTitleBlockRev);
    // MUST NOT take C (the last letter); MUST take A (last filled row)
    expect(res2.value).toBe('A');
  });

  it('5. a drawing with no type/floor/zone/area gives "-" in all of them, never "Location" or "Profile"', async () => {
    const dwg = createCustomDrawing({
      drawingNo: 'DWG-999',
      qty: 1,
      type: '',
    });

    // Check drawing model fields
    expect(dwg.type).toBe('-');
    expect(dwg.areas[0]!.name).toBe('-');

    const cellList = createCellsForDrawing(dwg, [{ label: 'S1', length: 1500 }]);
    expect(cellList[0]!.type).toBe('-');

    const box: Box = {
      id: 'b1',
      name: 'Box 1',
      lines: [{ cellId: cellList[0]!.id, qty: 1, areas: [] }],
    };

    const blob = await generatePackingListExcel({
      drawings: [dwg],
      cells: cellList,
      boxes: [box],
      packingListNo: 'PL-TEST-005',
      config: DEFAULT_CONFIG,
    });

    const buffer = await blob.arrayBuffer();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);
    const ws = wb.getWorksheet('Packing List')!;

    // Check row 9 (first data row)
    // Box No (col 1), Light No (col 2), DRW (col 3), Rev (col 4), Section (col 5), Length (col 6), Type (col 7), Floor (col 8), Zone (col 9), Area (col 10)
    const typeVal = String(ws.getCell(9, 7).value);
    const floorVal = String(ws.getCell(9, 8).value);
    const zoneVal = String(ws.getCell(9, 9).value);
    const areaVal = String(ws.getCell(9, 10).value);

    expect(typeVal).toBe('-');
    expect(floorVal).toBe('-');
    expect(zoneVal).toBe('-');
    expect(areaVal).toBe('-');

    expect(typeVal).not.toContain('Profile');
    expect(areaVal).not.toContain('Location');
    expect(zoneVal).not.toBe('Zone');
  });

  it('6. Excel without pallets is unchanged', async () => {
    const box: Box = {
      id: 'b1',
      name: 'Box 1',
      lines: [{ cellId: 'c1', qty: 2, areas: [] }],
    };

    const blob = await generatePackingListExcel({
      drawings: [drawing],
      cells,
      boxes: [box],
      pallets: [],
      packingListNo: 'PL-TEST-006',
      config: DEFAULT_CONFIG,
    });

    const buffer = await blob.arrayBuffer();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);
    const ws = wb.getWorksheet('Packing List')!;

    // Must have exactly 14 columns
    const hdrRow = ws.getRow(8);
    expect(hdrRow.getCell(1).value).toBe('Box No.');
    expect(hdrRow.getCell(14).value).toBe('Weight (kg)');
    expect(hdrRow.getCell(15).value).toBeNull();

    // Pallets sheet should not exist
    expect(wb.getWorksheet('Pallets')).toBeUndefined();
  });
});
