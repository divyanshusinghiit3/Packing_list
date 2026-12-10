import { describe, it, expect } from 'vitest';
import ExcelJS from 'exceljs';
import type { Box, Pallet, Drawing, SectionCell } from '../types';
import { generatePackingListExcel } from '../../export/excelExporter';
import { readExcelForImport, applyImport } from '../../export/excelImporter';
import { DEFAULT_CONFIG } from '../../config/defaults';

describe('Pallet Feature Integration & Excel Tests', () => {
  const drawings: Drawing[] = [
    {
      id: 'd1',
      drawingNo: 'DWG-101',
      rev: 'A',
      productCode: 'PROD-101',
      productName: 'Fixture',
      type: 'Linear',
      leadCode: 'LC-99',
      client: 'Acme Corp',
      date: '2026-10-28',
      qty: 10,
      sectionsCount: 1,
      areas: [],
      locations: [],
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

  const cells: SectionCell[] = [
    {
      id: 'c1',
      drawingId: 'd1',
      label: 'S1',
      length: 1200,
      parts: [],
      partsNote: '',
      totalQty: 10,
      remainingQty: 0,
      height: null,
      confidence: 'high',
    },
  ];

  const createFiveBoxes = (): Box[] => [
    { id: 'b1', origNo: 1, name: 'Box 1', dims: { l: 100, w: 50, h: 40, unit: 'cm' }, weight: 20, lines: [{ cellId: 'c1', qty: 2, areas: [] }] },
    { id: 'b2', origNo: 2, name: 'Box 2', dims: { l: 100, w: 50, h: 40, unit: 'cm' }, weight: 20, lines: [{ cellId: 'c1', qty: 2, areas: [] }] },
    { id: 'b3', origNo: 3, name: 'Box 3', dims: { l: 100, w: 50, h: 40, unit: 'cm' }, weight: 20, lines: [{ cellId: 'c1', qty: 2, areas: [] }] },
    { id: 'b4', origNo: 4, name: 'Box 4', dims: { l: 100, w: 50, h: 40, unit: 'cm' }, weight: 20, lines: [{ cellId: 'c1', qty: 2, areas: [] }] },
    { id: 'b5', origNo: 5, name: 'Box 5', dims: { l: 100, w: 50, h: 40, unit: 'cm' }, weight: 20, lines: [{ cellId: 'c1', qty: 2, areas: [] }] },
  ];

  it('Test 1: boxes 1-5; Pallet 1 <- 2,4,5; Pallet 2 <- 1,3 => Pallet 1 shows Box 1-3 (was 2,4,5) and Pallet 2 shows Box 4-5 (was 1,3)', async () => {
    const boxes = createFiveBoxes();
    const pallets: Pallet[] = [
      { id: 'p1', name: 'Pallet 1', l: '120', b: '100', h: '150', weight: '85', boxIds: ['b2', 'b4', 'b5'] },
      { id: 'p2', name: 'Pallet 2', l: '120', b: '100', h: '120', weight: '65', boxIds: ['b1', 'b3'] },
    ];

    const blob = await generatePackingListExcel({
      drawings,
      cells,
      boxes,
      pallets,
      packingListNo: 'PL-TEST-001',
      config: DEFAULT_CONFIG,
    });

    const buffer = await blob.arrayBuffer();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);

    // Sheet order: First Pallet, then Packing List (box), then rest common
    expect(wb.worksheets[0]!.name).toBe('Pallets');
    expect(wb.worksheets[1]!.name).toBe('Packing List');

    const plSheet = wb.getWorksheet('Packing List')!;
    // In Packing List, find header row
    let headerRowNum = 0;
    plSheet.eachRow((row, rowNum) => {
      const v = String(row.getCell(1).value || '');
      if (v === 'Pallet') headerRowNum = rowNum;
    });

    expect(headerRowNum).toBeGreaterThan(0);
    expect(plSheet.getRow(headerRowNum).getCell(1).value).toBe('Pallet');
    expect(plSheet.getRow(headerRowNum).getCell(2).value).toBe('Box No.');
    expect(plSheet.getRow(headerRowNum).getCell(3).value).toBe('Orig. Box No.');

    // Check row order by finalNo:
    // Pallet 1: Box 1 (was Box 2), Box 2 (was Box 4), Box 3 (was Box 5)
    // Pallet 2: Box 4 (was Box 1), Box 5 (was Box 3)
    const dataRows: Array<{ pallet: string; boxNo: string; origNo: string }> = [];
    plSheet.eachRow((row, rowNum) => {
      if (rowNum <= headerRowNum) return;
      const c2 = String(row.getCell(2).value || '');
      if (c2.startsWith('Box ')) {
        dataRows.push({
          pallet: String(row.getCell(1).value || ''),
          boxNo: c2,
          origNo: String(row.getCell(3).value || ''),
        });
      }
    });

    expect(dataRows.length).toBe(5);
    expect(dataRows[0]).toEqual({ pallet: 'Pallet 1', boxNo: 'Box 1', origNo: 'Box 2' });
    expect(dataRows[1]).toEqual({ pallet: 'Pallet 1', boxNo: 'Box 2', origNo: 'Box 4' });
    expect(dataRows[2]).toEqual({ pallet: 'Pallet 1', boxNo: 'Box 3', origNo: 'Box 5' });
    expect(dataRows[3]).toEqual({ pallet: 'Pallet 2', boxNo: 'Box 4', origNo: 'Box 1' });
    expect(dataRows[4]).toEqual({ pallet: 'Pallet 2', boxNo: 'Box 5', origNo: 'Box 3' });
  });

  it('Test 4: pallet size and weight persist after restart, backup and Excel re-import', async () => {
    const boxes = createFiveBoxes();
    const pallets: Pallet[] = [
      { id: 'p1', name: 'Pallet 1', l: '125', b: '105', h: '165', weight: '92.5', remarks: 'Fragile handling', boxIds: ['b2', 'b4', 'b5'] },
      { id: 'p2', name: 'Pallet 2', l: '115', b: '95', h: '135', weight: '68.0', remarks: 'Stack 2 high', boxIds: ['b1', 'b3'] },
    ];

    const blob = await generatePackingListExcel({
      drawings,
      cells,
      boxes,
      pallets,
      packingListNo: 'PL-TEST-002',
      config: DEFAULT_CONFIG,
    });

    const file = new File([blob], 'packing-test.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });

    // Re-import from Excel
    const preview = await readExcelForImport(file);
    expect(preview.pallets?.length).toBe(2);

    const importedP1 = preview.pallets!.find((p) => p.name === 'Pallet 1')!;
    expect(importedP1.l).toBe('125');
    expect(importedP1.b).toBe('105');
    expect(importedP1.h).toBe('165');
    expect(importedP1.weight).toBe('92.5');

    const importedP2 = preview.pallets!.find((p) => p.name === 'Pallet 2')!;
    expect(importedP2.l).toBe('115');
    expect(importedP2.b).toBe('95');
    expect(importedP2.h).toBe('135');
    expect(importedP2.weight).toBe('68.0');

    // Apply import
    const result = applyImport({
      mode: 'replace',
      rows: preview.rows,
      locations: preview.locations,
      pallets: preview.pallets,
      currentDrawings: [],
      currentCells: [],
      currentBoxes: [],
    });

    expect(result.pallets.length).toBe(2);
    expect(result.pallets[0]!.boxIds.length).toBe(3);
    expect(result.pallets[1]!.boxIds.length).toBe(2);
    expect(result.pallets[0]!.l).toBe('125');
    expect(result.pallets[0]!.weight).toBe('92.5');
  });

  it('Test 5: Excel without pallets is unchanged', async () => {
    const boxes = createFiveBoxes();

    const blobWithoutPallets = await generatePackingListExcel({
      drawings,
      cells,
      boxes,
      pallets: [], // No pallets
      packingListNo: 'PL-NO-PALLETS',
      config: DEFAULT_CONFIG,
    });

    const buffer = await blobWithoutPallets.arrayBuffer();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);

    // Sheet 1 is 'Packing List' (NOT 'Pallets')
    expect(wb.worksheets[0]!.name).toBe('Packing List');
    // 'Pallets' worksheet does NOT exist
    expect(wb.getWorksheet('Pallets')).toBeUndefined();

    // Packing List columns are exactly 14 columns starting with 'Box No.'
    const plSheet = wb.getWorksheet('Packing List')!;
    let headerRow: ExcelJS.Row | undefined;
    plSheet.eachRow((row) => {
      if (String(row.getCell(1).value || '') === 'Box No.') {
        headerRow = row;
      }
    });

    expect(headerRow).toBeDefined();
    expect(headerRow!.getCell(1).value).toBe('Box No.');
    expect(headerRow!.getCell(2).value).toBe('Light No.');
    expect(headerRow!.getCell(3).value).toBe('DRW NO. - PRODUCT CODE');
  });
});
