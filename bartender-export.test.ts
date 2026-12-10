import { describe, it, expect } from 'vitest';
import ExcelJS from 'exceljs';
import { generateBartenderExcel } from '../src/export/excelExporter';
import { DEFAULT_CONFIG } from '../src/config/defaults';

describe('BarTender Excel Export', () => {
  it('generates Excel workbook with Sheet1 formatted cleanly without rows 1-4 metadata and full DRW-PRODUCT CODE', async () => {
    const mockDrawing: any = {
      id: 'd1',
      drawingNo: '6191',
      job: '1598',
      rev: 'A',
      productName: 'LPL1WGID',
      productCode: '6191-LPL1WGID-WM-23360mm-935-35W/M-DALI-113 (WOODEN)',
      type: '6t',
      leadCode: '1122',
      client: 'divyanshu',
      qty: 3,
      areas: [{ name: 'hi', qty: 2 }, { name: 'hall', qty: 1 }],
      locations: [
        {
          id: 'loc-1',
          type: '6t',
          floor: '3fh',
          zone: 'a',
          area: 'hi',
          qty: 2,
          status: 'verified',
        },
        {
          id: 'loc-2',
          type: '6t',
          floor: '3fh',
          zone: 'a',
          area: 'hall',
          qty: 1,
          status: 'verified',
        },
      ],
    };

    const mockCell: any = {
      id: 'c1',
      drawingId: 'd1',
      label: 'S1',
      totalQty: 3,
      packedQty: 3,
      remainingQty: 0,
      length: 1111,
      shape: 'straight',
    };

    const mockBox: any = {
      id: 'b1',
      name: 'BOX NO-1',
      boxType: 'straight',
      lines: [
        {
          cellId: 'c1',
          qty: 2,
          locationId: 'loc-1',
          remark: 'no',
        },
        {
          cellId: 'c1',
          qty: 1,
          locationId: 'loc-2',
          remark: '-',
        },
      ],
      dims: { l: 22, w: 44, h: 66 },
      weight: 21,
    };

    const blob = await generateBartenderExcel({
      drawings: [mockDrawing],
      cells: [mockCell],
      boxes: [mockBox],
      packingListNo: 'PL-TEST-01',
      config: DEFAULT_CONFIG,
    });

    expect(blob).toBeInstanceOf(Blob);

    // Read back workbook
    const arrayBuffer = await blob.arrayBuffer();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(arrayBuffer);

    expect(wb.worksheets.map((w) => w.name)).toEqual(['Sheet1']);
    const ws = wb.getWorksheet('Sheet1');
    expect(ws).toBeDefined();

    // Verify Rows 1-4 are completely empty per user BarTender template
    for (let r = 1; r <= 4; r++) {
      expect(ws?.getRow(r).getCell(1).value).toBeNull();
      expect(ws?.getRow(r).getCell(2).value).toBeNull();
    }

    // Verify header row (Row 5)
    const expectedHeaders = [
      'Box no.',
      'light no.',
      'code.',
      'rev',
      'section',
      'length',
      'type',
      'floor',
      'zone',
      'area',
      'qty',
      'remarks',
      'dim',
      'wt',
      'contents',
    ];
    for (let col = 1; col <= expectedHeaders.length; col++) {
      expect(ws?.getRow(5).getCell(col).value).toBe(expectedHeaders[col - 1]);
    }

    // Verify data row 1 (Row 6 represents Box 1 completely in one row)
    const r6 = ws?.getRow(6);
    expect(r6?.getCell(1).value).toBe(1); // Box no.
    expect(r6?.getCell(2).value).toBe('1-3'); // lights in box, compact range
    expect(r6?.getCell(3).value).toBe('• 6191-LPL1WGID-WM-23360mm-935-35W/M-DALI-113 (WOODEN)'); // code in bullet point in one cell
    expect(r6?.getCell(4).value).toBe('A'); // rev
    expect(r6?.getCell(5).value).toBe('S1'); // section
    expect(r6?.getCell(6).value).toBe(1111); // length
    expect(r6?.getCell(7).value).toBe('6t'); // type
    expect(r6?.getCell(8).value).toBe('3fh'); // floor
    expect(r6?.getCell(9).value).toBe('a'); // zone
    expect(r6?.getCell(10).value).toBe('hi, hall'); // area combined for box
    expect(r6?.getCell(11).value).toBe(3); // total qty for box (2 + 1)
    expect(r6?.getCell(12).value).toBe('no'); // remarks column
    expect(r6?.getCell(13).value).toBe('22*44*66'); // dim
    expect(r6?.getCell(14).value).toBe(21); // wt
    // Explicit section→light pairing on one comma-separated line.
    expect(r6?.getCell(15).value).toBe('S1 (Light 1-3)');

    // Row 7 is empty because there was only 1 box (1 row per box)
    const r7 = ws?.getRow(7);
    expect(r7?.getCell(1).value).toBeNull();
  });

  it('formats multiple codes in one cell for a box using bullet points with remarks', async () => {
    const mockDrawing1: any = {
      id: 'd1',
      drawingNo: '6727',
      productName: 'ARA SMALL 59',
      productCode: '6727-ARA-59',
      rev: 'A',
      type: 'Trim',
      locations: [{ id: 'loc-1', floor: '1F', zone: 'Z1', area: 'Reception' }],
    };
    const mockDrawing2: any = {
      id: 'd2',
      drawingNo: '6731',
      productName: 'NOVA MEDIUM 62 (MONOPOINT)',
      productCode: '6731-NOVA-62',
      rev: 'B',
      type: 'Surface',
      locations: [{ id: 'loc-2', floor: '1F', zone: 'Z2', area: 'Lounge' }],
    };

    const mockCell1: any = {
      id: 'c1',
      drawingId: 'd1',
      label: 'S1',
      length: 1000,
    };
    const mockCell2: any = {
      id: 'c2',
      drawingId: 'd2',
      label: 'S2',
      length: 1500,
    };

    const mockBox: any = {
      id: 'b1',
      name: 'Box 1',
      lines: [
        { cellId: 'c1', qty: 2, locationId: 'loc-1', remark: 'Handle with care' },
        { cellId: 'c2', qty: 3, locationId: 'loc-2', remark: 'Glass included' },
      ],
      note: 'Rush order',
      dims: { l: 160, w: 25, h: 25, unit: 'cm' },
      weight: 18,
    };

    const blob = await generateBartenderExcel({
      drawings: [mockDrawing1, mockDrawing2],
      cells: [mockCell1, mockCell2],
      boxes: [mockBox],
      packingListNo: 'PL-MULTI-01',
      config: DEFAULT_CONFIG,
    });

    const arrayBuffer = await blob.arrayBuffer();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(arrayBuffer);

    const ws = wb.getWorksheet('Sheet1');
    const r6 = ws?.getRow(6);

    // Box 1 must be exactly one row
    expect(r6?.getCell(1).value).toBe(1);

    // Code column must be in one cell with bullet points
    const codeVal = r6?.getCell(3).value as string;
    expect(codeVal).toBe('• 6727-ARA-59, • 6731-NOVA-62');
    expect(codeVal).not.toContain('\n');

    // Single comma-separated line per cell. Multi-drawing boxes qualify light
    // numbers by drawing and spell out each section→light pair in `contents`.
    expect(r6?.getCell(2).value).toBe('6727: 1-2, 6731: 1-3');
    expect(r6?.getCell(4).value).toBe('A, B');
    expect(r6?.getCell(5).value).toBe('6727 S1, 6731 S2');
    expect(r6?.getCell(6).value).toBe('1000, 1500');
    expect(r6?.getCell(10).value).toBe('Reception, Lounge');
    expect(r6?.getCell(11).value).toBe(5); // 2 + 3
    expect(r6?.getCell(15).value).toBe(
      '6727 S1 (Light 1-2), 6731 S2 (Light 1-3)',
    );

    // Remarks column includes box note and line remarks
    const remarksVal = r6?.getCell(12).value as string;
    expect(remarksVal).toContain('Rush order');
    expect(remarksVal).toContain('Handle with care');
    expect(remarksVal).toContain('Glass included');

    // Only 1 data row
    expect(ws?.getRow(7).getCell(1).value).toBeNull();
  });

  it('keeps a multi-section box on one row with comma-separated sections and lights', async () => {
    const drawing: any = {
      id: 'd1',
      drawingNo: '6791',
      productName: 'LPL2',
      productCode: '6791-LPL2-SM-31234mm-940-NON-DIM-30W/m-TBD',
      rev: 'A',
      type: 'SM',
      qty: 4,
      locations: [
        {
          id: 'loc-1',
          type: 'SM',
          floor: 'GF + FF',
          zone: '',
          area: 'Center Passage Area',
          qty: 4,
          status: 'verified',
        },
      ],
    };
    const cells = ['S1', 'S2', 'S3', 'S4'].map((label, i) => ({
      id: `c${i + 1}`,
      drawingId: 'd1',
      label,
      totalQty: 1,
      packedQty: 1,
      remainingQty: 0,
      length: i === 0 ? 2403 : 2402,
      shape: 'straight',
    })) as any[];
    const box: any = {
      id: 'b1',
      name: 'Box 1',
      boxType: 'straight',
      lines: cells.map((c) => ({ cellId: c.id, qty: 1, locationId: 'loc-1' })),
      dims: { l: 256, w: 25, h: 25, unit: 'cm' },
      weight: 29.67,
    };

    const blob = await generateBartenderExcel({
      drawings: [drawing],
      cells,
      boxes: [box],
      packingListNo: 'PL-ONE-ROW',
      config: DEFAULT_CONFIG,
    });

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await blob.arrayBuffer());
    const ws = wb.getWorksheet('Sheet1');
    const r6 = ws?.getRow(6);

    expect(r6?.getCell(1).value).toBe(1);
    expect(r6?.getCell(2).value).toBe(1); // one light feeds all four sections
    expect(r6?.getCell(5).value).toBe('S1, S2, S3, S4');
    expect(r6?.getCell(6).value).toBe('2403, 2402');
    expect(r6?.getCell(15).value).toBe(
      'S1 (Light 1), S2 (Light 1), S3 (Light 1), S4 (Light 1)',
    );
    expect(String(r6?.getCell(5).value)).not.toContain('\n');
    expect(String(r6?.getCell(15).value)).not.toContain('\n');

    // Still exactly one row for the box.
    expect(ws?.getRow(7).getCell(1).value).toBeNull();
  });

  it('reports one rev per drawing in a multi-drawing box (A, A, A)', async () => {
    const specs = [
      { id: 'd-6792', no: '6792', code: '6792-LPL2-SM-11468mm-940-NON-DIM-25W/m-TBD', rev: 'A', section: 'S5', length: 2253, loc: 'loc-1' },
      { id: 'd-6793', no: '6793', code: '6793-LPL2-SM-2960mm-940-NON-DIM-25W/m-TBD', rev: 'A', section: 'S1', length: 2954, loc: 'loc-2' },
      { id: 'd-6794', no: '6794', code: '6794-LPL2-S-1760mm-940-NON-DIM-25W/m-TBD', rev: 'A', section: 'S1', length: 1754, loc: 'loc-3' },
    ];
    const drawings = specs.map((s) => ({
      id: s.id,
      drawingNo: s.no,
      productName: 'LPL2',
      productCode: s.code,
      rev: s.rev,
      type: 'SM',
      qty: 1,
      locations: [
        { id: s.loc, type: 'SM', floor: '', zone: '', area: 'Other Areas', qty: 1, status: 'verified' },
      ],
    })) as any[];
    const cells = specs.map((s, i) => ({
      id: `c-${i}`,
      drawingId: s.id,
      label: s.section,
      totalQty: 1,
      packedQty: 1,
      remainingQty: 0,
      length: s.length,
      shape: 'straight',
    })) as any[];
    const box: any = {
      id: 'b1',
      name: 'Box 29',
      boxType: 'straight',
      lines: specs.map((s, i) => ({ cellId: `c-${i}`, qty: 1, locationId: s.loc })),
      dims: { l: 186, w: 25, h: 25, unit: 'cm' },
      weight: 30,
    };

    const blob = await generateBartenderExcel({
      drawings,
      cells,
      boxes: [box],
      packingListNo: 'PL-REVS',
      config: DEFAULT_CONFIG,
    });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await blob.arrayBuffer());
    const r6 = wb.getWorksheet('Sheet1')?.getRow(6);

    expect(r6?.getCell(4).value).toBe('A, A, A');
    expect(r6?.getCell(5).value).toBe('6792 S5, 6793 S1, 6794 S1');
    expect(r6?.getCell(6).value).toBe('2253, 2954, 1754');
    expect(r6?.getCell(2).value).toBe('6792: 1, 6793: 1, 6794: 1');
    expect(r6?.getCell(15).value).toBe(
      '6792 S5 (Light 1), 6793 S1 (Light 1), 6794 S1 (Light 1)',
    );
  });

  it('exports Pallet data to BarTender with Sheet1 (including pallet column) and Pallets worksheet', async () => {
    const mockDrawing: any = {
      id: 'd1',
      drawingNo: '6791',
      job: '1598',
      rev: 'B',
      productName: 'LPL2',
      productCode: '6791-LPL2-SM-31234mm-940-NON-DIM-30W/m-TBD',
      type: 'SM',
      leadCode: '1122',
      client: 'Associated Lighting Systems',
      qty: 1,
      areas: [{ name: 'Center', qty: 1 }],
      locations: [
        {
          id: 'loc-1',
          type: 'SM',
          floor: 'GF',
          zone: 'Z1',
          area: 'Center',
          qty: 1,
          status: 'verified',
        },
      ],
    };

    const mockCell1: any = {
      id: 'c1',
      drawingId: 'd1',
      label: 'S1',
      totalQty: 1,
      packedQty: 1,
      remainingQty: 0,
      length: 2403,
      shape: 'straight',
    };

    const mockBox1: any = {
      id: 'b1',
      name: 'Box 1',
      boxType: 'straight',
      lines: [{ cellId: 'c1', qty: 1, locationId: 'loc-1' }],
      dims: { l: 250, w: 25, h: 25, unit: 'cm' },
      weight: 20,
    };

    const mockPallet = {
      id: 'p1',
      name: 'Pallet 1',
      l: '120',
      b: '100',
      h: '160',
      weight: '150',
      remarks: 'Fragile',
      boxIds: ['b1'],
    };

    const blob = await generateBartenderExcel({
      drawings: [mockDrawing],
      cells: [mockCell1],
      boxes: [mockBox1],
      pallets: [mockPallet],
      packingListNo: 'PL-PALLET-01',
      config: DEFAULT_CONFIG,
    });

    const arrayBuffer = await blob.arrayBuffer();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(arrayBuffer);

    expect(wb.worksheets.map((w) => w.name)).toEqual(['Sheet1', 'Pallets']);

    // Check Sheet1 has 'pallet' column at 15
    const ws1 = wb.getWorksheet('Sheet1');
    expect(ws1?.getRow(5).getCell(15).value).toBe('pallet');
    expect(ws1?.getRow(6).getCell(15).value).toBe('Pallet 1');

    // Check Pallets worksheet
    const wsP = wb.getWorksheet('Pallets');
    expect(wsP).toBeDefined();
    expect(wsP?.getRow(5).getCell(1).value).toBe('Pallet no.');
    expect(wsP?.getRow(5).getCell(2).value).toBe('code.');
    expect(wsP?.getRow(5).getCell(3).value).toBe('boxes');
    expect(wsP?.getRow(5).getCell(4).value).toBe('box count');
    expect(wsP?.getRow(5).getCell(5).value).toBe('qty');
    expect(wsP?.getRow(5).getCell(6).value).toBe('dim');
    expect(wsP?.getRow(5).getCell(7).value).toBe('wt');
    expect(wsP?.getRow(5).getCell(8).value).toBe('remarks');

    const pr6 = wsP?.getRow(6);
    expect(pr6?.getCell(1).value).toBe(1); // Pallet no.
    expect(pr6?.getCell(2).value).toBe('• 6791-LPL2-SM-31234mm-940-NON-DIM-30W/m-TBD'); // pallet code bulleted
    expect(pr6?.getCell(3).value).toBe('1'); // boxes
    expect(pr6?.getCell(4).value).toBe(1); // box count
    expect(pr6?.getCell(5).value).toBe(1); // total qty
    expect(pr6?.getCell(6).value).toBe('120*100*160'); // dim
    expect(pr6?.getCell(7).value).toBe(150); // wt
    expect(pr6?.getCell(8).value).toBe('Fragile'); // remarks
  });

  it('exports only Pallets when onlyPallets option is set', async () => {
    const mockBox: any = {
      id: 'b1',
      name: 'Box 1',
      boxType: 'straight',
      lines: [],
      dims: { l: 200, w: 25, h: 25, unit: 'cm' },
      weight: 15,
    };
    const mockPallet = {
      id: 'p1',
      name: 'Pallet 1',
      l: '120',
      b: '100',
      h: '160',
      weight: '200',
      remarks: '',
      boxIds: ['b1'],
    };

    const blob = await generateBartenderExcel(
      {
        drawings: [],
        cells: [],
        boxes: [mockBox],
        pallets: [mockPallet],
        packingListNo: 'PL-PALLET-02',
        config: DEFAULT_CONFIG,
      },
      { onlyPallets: true }
    );

    const arrayBuffer = await blob.arrayBuffer();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(arrayBuffer);

    expect(wb.worksheets.map((w) => w.name)).toEqual(['Sheet1']);
    const ws = wb.getWorksheet('Sheet1');
    expect(ws?.getRow(5).getCell(1).value).toBe('Pallet no.');
    expect(ws?.getRow(6).getCell(1).value).toBe(1);
    expect(ws?.getRow(6).getCell(6).value).toBe('120*100*160');
  });
});
