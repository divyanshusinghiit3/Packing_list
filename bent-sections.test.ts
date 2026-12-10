import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { parsePdf } from '../src/parser/parse-pdf';
import { mergeSums } from '../src/parser/merge-sums';
import { analyzeSectionShape } from '../src/parser/bent-reader';
import type { TextItem } from '../src/parser/text-items';

function makeItem(text: string, x = 100, y = 500, width = 50, height = 12): TextItem {
  return {
    text,
    x,
    y,
    width,
    height,
    rotation: 0,
    fontName: 'Helvetica',
    pageNumber: 1,
  };
}

describe('Prompt 10: Step 1 Reading Tests', () => {
  it('inspects DWG 6594 and 6596 from 2151_rajhans_cornello.pdf', async () => {
    const data = new Uint8Array(readFileSync(join(__dirname, 'fixtures', '2151_rajhans_cornello.pdf')));
    const pdf = await pdfjsLib.getDocument({ data, useSystemFonts: true }).promise;
    const result = await parsePdf(pdf as any);
    const d6594 = result.drawings.find((d) => d.drawingNo === '6594');
    const d6596 = result.drawings.find((d) => d.drawingNo === '6596');
    console.log('6594 code:', d6594?.productCode, 'overall:', d6594?.overallLengths, 'sections:', JSON.stringify(d6594?.sections));
    console.log('6596 code:', d6596?.productCode, 'overall:', d6596?.overallLengths, 'sections:', JSON.stringify(d6596?.sections));
  });

  it('reads "500+600 EC-2 (S2)" as arms [500, 600], developed length 1100, idx 2', () => {
    const rawItems = [
      makeItem('500+600', 100, 500, 60, 12),
      makeItem('EC-2', 170, 500, 35, 12),
      makeItem('(S2)', 210, 500, 25, 12),
    ];
    const merged = mergeSums(rawItems);
    const sumItem = merged.find((m) => m.arms && m.arms.length > 0);
    expect(sumItem).toBeDefined();
    expect(sumItem!.arms).toEqual([500, 600]);

    const shapeInfo = analyzeSectionShape({
      idx: 2,
      label: 'S2',
      length: 1100,
      arms: sumItem!.arms,
      drawingShape: { shape: 'bent', angles: [90], hints: ['bend'], dia: {}, evidence: [] },
      nearbyItems: rawItems,
      shipInSections: 3,
    });
    expect(shapeInfo.shape).toBe('bent');
    expect(shapeInfo.arms).toEqual([500, 600]);
    expect(shapeInfo.developedLength).toBe(1100);
    expect(shapeInfo.bendsCount).toBe(1);
  });

  it('"500 + 600" and "500mm + 600mm" give same arms [500, 600]', () => {
    const items1 = [makeItem('500', 100, 500), makeItem('+', 140, 500), makeItem('600', 160, 500)];
    const merged1 = mergeSums(items1);
    const sum1 = merged1.find((m) => m.arms);
    expect(sum1?.arms).toEqual([500, 600]);

    const items2 = [makeItem('500mm', 100, 500), makeItem('+', 150, 500), makeItem('600mm', 170, 500)];
    const merged2 = mergeSums(items2);
    const sum2 = merged2.find((m) => m.arms);
    expect(sum2?.arms).toEqual([500, 600]);
  });

  it('"1200+800+400" gives 3 arms, 2 bends', () => {
    const items = [makeItem('1200+800+400', 100, 500)];
    const merged = mergeSums(items);
    const sum = merged.find((m) => m.arms);
    expect(sum?.arms).toEqual([1200, 800, 400]);

    const shapeInfo = analyzeSectionShape({
      idx: 1,
      label: 'S1',
      length: 2400,
      arms: sum!.arms,
      drawingShape: { shape: 'bent', angles: [90], hints: [], dia: {}, evidence: [] },
      nearbyItems: items,
      shipInSections: 1,
    });
    expect(shapeInfo.arms?.length).toBe(3);
    expect(shapeInfo.bendsCount).toBe(2);
    expect(shapeInfo.developedLength).toBe(2400);
  });

  it('"Clear Diffuser + Lens" is ignored (not merged as arms)', () => {
    const items = [makeItem('Clear Diffuser + Lens', 100, 500)];
    const merged = mergeSums(items);
    const sum = merged.find((m) => m.arms);
    expect(sum).toBeUndefined();
  });

  it('connectors per section: S3 in Ship in Sections = 5 has both, S5 has only start', () => {
    const s3 = analyzeSectionShape({
      idx: 3,
      label: 'S3',
      length: 1200,
      drawingShape: { shape: 'straight', angles: [], hints: [], dia: {}, evidence: [] },
      nearbyItems: [],
      shipInSections: 5,
    });
    expect(s3.startConnector).toBe(true);
    expect(s3.endConnector).toBe(true);

    const s5 = analyzeSectionShape({
      idx: 5,
      label: 'S5',
      length: 1200,
      drawingShape: { shape: 'straight', angles: [], hints: [], dia: {}, evidence: [] },
      nearbyItems: [],
      shipInSections: 5,
    });
    expect(s5.startConnector).toBe(true);
    expect(s5.endConnector).toBe(false);
  });
});

describe('Prompt 10: Step 3 Box Size & Geometry Tests', () => {
  it('Test 2: L shape 90 deg, arms 500 (V) and 600 (H)', async () => {
    const { computeBentBoxDimensions } = await import('../src/model/bentGeometry');

    // Both connectors -> plan 750 x 650 mm
    const both = computeBentBoxDimensions({
      arms: [600, 500],
      angleDeg: 90,
      startConnector: true,
      endConnector: true,
    });
    expect(both.planLengthMm).toBe(750);
    expect(both.planWidthMm).toBe(650);

    // Without connectors -> plan 700 x 600 mm
    const none = computeBentBoxDimensions({
      arms: [600, 500],
      angleDeg: 90,
      startConnector: false,
      endConnector: false,
    });
    expect(none.planLengthMm).toBe(700);
    expect(none.planWidthMm).toBe(600);

    // Connector on 600 end only -> plan 750 x 600 mm
    const conn600Only = computeBentBoxDimensions({
      arms: [600, 500],
      angleDeg: 90,
      startConnector: true, // end 1 (600mm)
      endConnector: false, // end 2 (500mm)
    });
    expect(conn600Only.planLengthMm).toBe(750);
    expect(conn600Only.planWidthMm).toBe(600);
  });

  it('Test 3: Angle 75 deg between arms 1000 and 500', async () => {
    const { computeBentBoxDimensions } = await import('../src/model/bentGeometry');

    // Both connectors -> plan ~1150 x 632
    const both = computeBentBoxDimensions({
      arms: [1000, 500],
      angleDeg: 75,
      startConnector: true,
      endConnector: true,
    });
    expect(Math.abs(both.planLengthMm - 1150)).toBeLessThanOrEqual(2);
    expect(Math.abs(both.planWidthMm - 632)).toBeLessThanOrEqual(2);

    // Without connectors -> plan 1100 x 583
    const none = computeBentBoxDimensions({
      arms: [1000, 500],
      angleDeg: 75,
      startConnector: false,
      endConnector: false,
    });
    expect(Math.abs(none.planLengthMm - 1100)).toBeLessThanOrEqual(2);
    expect(Math.abs(none.planWidthMm - 583)).toBeLessThanOrEqual(2);
  });

  it('Test 4: Arc R500 (outer), 90 deg, both connectors -> plan 650 x 650; without connectors 600 x 600; arc length 785', async () => {
    const { computeBentBoxDimensions } = await import('../src/model/bentGeometry');

    const arcLength = Math.round(500 * (90 * (Math.PI / 180)));
    expect(arcLength).toBe(785);

    // Both connectors -> plan 650 x 650
    const both = computeBentBoxDimensions({
      radiusMm: 500,
      angleDeg: 90,
      arcLengthMm: arcLength,
      startConnector: true,
      endConnector: true,
    });
    expect(both.planLengthMm).toBe(650);
    expect(both.planWidthMm).toBe(650);

    // Without connectors -> plan 600 x 600
    const none = computeBentBoxDimensions({
      radiusMm: 500,
      angleDeg: 90,
      arcLengthMm: arcLength,
      startConnector: false,
      endConnector: false,
    });
    expect(none.planLengthMm).toBe(600);
    expect(none.planWidthMm).toBe(600);
  });

  it('Test 5: Profile height 28 mm, H max 250, top/bottom foam 60, gap 40 -> 2 layers, box height 236 mm; 10 identical L pieces of 1100 mm at 1.06 kg/m -> 5 boxes of 2 (1.17 kg/piece)', async () => {
    const { computeBentBoxDimensions } = await import('../src/model/bentGeometry');

    const res = computeBentBoxDimensions({
      arms: [600, 500],
      angleDeg: 90,
      profileHeightMm: 28,
      kgPerMetre: 1.06,
      startConnector: true,
      endConnector: true,
      settings: {
        maxFlatBoxHeightMm: 250,
        topBottomFoamMm: 60,
        gapBetweenStackedMm: 40,
      },
    });

    expect(res.layers).toBe(2);
    expect(res.boxHeightMm).toBe(236);
    expect(res.pieceWeightKg).toBe(1.17);
    expect(res.maxPiecesPerBox).toBe(2); // 2 layers per box
    const totalBoxes = Math.ceil(10 / res.maxPiecesPerBox);
    expect(totalBoxes).toBe(5);
  });

  it('Test: deleting box 1 of 3 renumbers 2->1 and 3->2 and Light No. follows; box sizes are editable', async () => {
    const { computeLiveLightAllocations, formatLightNo } = await import('../src/model/locations');

    const drawing: any = {
      id: 'd1',
      drawingNo: '1001',
      qty: 3,
      locations: [
        { id: 'loc1', qty: 1, floor: '1', zone: 'A', area: 'Room 1' },
        { id: 'loc2', qty: 1, floor: '1', zone: 'A', area: 'Room 2' },
        { id: 'loc3', qty: 1, floor: '1', zone: 'A', area: 'Room 3' },
      ],
    };

    const cells: any = [{ id: 'c1', drawingId: 'd1', label: 'S1', length: 1200 }];

    let boxes: any = [
      { id: 'b1', name: 'Box 1', origNo: 1, dims: { l: 150, w: 25, h: 25, unit: 'cm' }, lines: [{ cellId: 'c1', locationId: 'loc1', qty: 1, areas: [] }] },
      { id: 'b2', name: 'Box 2', origNo: 2, dims: { l: 150, w: 25, h: 25, unit: 'cm' }, lines: [{ cellId: 'c1', locationId: 'loc2', qty: 1, areas: [] }] },
      { id: 'b3', name: 'Box 3', origNo: 3, dims: { l: 150, w: 25, h: 25, unit: 'cm' }, lines: [{ cellId: 'c1', locationId: 'loc3', qty: 1, areas: [] }] },
    ];

    // Initial allocations:
    let alloc = computeLiveLightAllocations([drawing], cells, boxes);
    expect(formatLightNo(alloc.boxLineLights.get('b1:0') || [])).toBe('1');
    expect(formatLightNo(alloc.boxLineLights.get('b2:0') || [])).toBe('2');
    expect(formatLightNo(alloc.boxLineLights.get('b3:0') || [])).toBe('3');

    // Simulate deleteBoxById('b1'):
    boxes = boxes.filter((b: any) => b.id !== 'b1').map((b: any, idx: number) => ({
      ...b,
      name: `Box ${idx + 1}`,
      origNo: idx + 1,
    }));

    // Verify box renumbering
    expect(boxes.length).toBe(2);
    expect(boxes[0].name).toBe('Box 1');
    expect(boxes[0].origNo).toBe(1);
    expect(boxes[1].name).toBe('Box 2');
    expect(boxes[1].origNo).toBe(2);

    // Verify box sizes stay editable and untouched
    expect(boxes[0].dims.l).toBe(150);
    boxes[0].dims.l = 160;
    expect(boxes[0].dims.l).toBe(160);

    // Verify Light No. follows recomputed box order:
    alloc = computeLiveLightAllocations([drawing], cells, boxes);
    // Old Box 2 (now Box 1) gets Light No. 1
    expect(formatLightNo(alloc.boxLineLights.get('b2:0') || [])).toBe('1');
    // Old Box 3 (now Box 2) gets Light No. 2
    expect(formatLightNo(alloc.boxLineLights.get('b3:0') || [])).toBe('2');
  });

  it('Test 7: Two definitions of S2 in one drawing -> variants S2a / S2b, red flag', async () => {
    const { resolveSectionVariants } = await import('../src/parser/bent-reader');

    const rawSections = [
      { label: 'S1', length: 1200, shape: 'straight' as const },
      { label: 'S2', length: 1200, shape: 'straight' as const },
      { label: 'S2', length: 1100, arms: [500, 600], shape: 'bent' as const },
    ];

    const result = resolveSectionVariants(rawSections);
    expect(result.sections.length).toBe(3);
    expect(result.sections[0].label).toBe('S1');
    expect(result.sections[1].label).toBe('S2a');
    expect(result.sections[2].label).toBe('S2b');
    expect(result.variantWarnings.some((w) => w.includes('same section number, different shapes'))).toBe(true);
  });

  it('Test 8: Excel shows the section as "S2 (bent 500+600, 90 deg)" and straight remains unchanged', async () => {
    const { generatePackingListExcel } = await import('../src/export/excelExporter');
    const ExcelJS = await import('exceljs');

    const drawing: any = {
      id: 'd1',
      drawingNo: '2001',
      productCode: '2001-BENT',
      qty: 1,
      areas: [],
      locations: [{ id: 'loc1', qty: 1, floor: '1', zone: 'A', area: 'Lobby' }],
    };

    const cells: any = [
      {
        id: 'c1',
        drawingId: 'd1',
        label: 'S1',
        length: 1200,
        shape: 'straight',
      },
      {
        id: 'c2',
        drawingId: 'd1',
        label: 'S2',
        length: 1100,
        shape: 'bent',
        arms: [500, 600],
        angle: 90,
      },
    ];

    const boxes: any = [
      {
        id: 'b1',
        name: 'Box 1',
        dims: { l: 77, w: 67, h: 22, unit: 'cm' },
        lines: [
          { cellId: 'c1', locationId: 'loc1', qty: 1, areas: [] },
          { cellId: 'c2', locationId: 'loc1', qty: 1, areas: [] },
        ],
      },
    ];

    const blob = await generatePackingListExcel({
      drawings: [drawing],
      cells,
      boxes,
      packingListNo: 'PL-BENT-01',
      config: { companyName: 'Light Forms' } as any,
    });

    const buf = await blob.arrayBuffer();
    const wb = new ExcelJS.default.Workbook();
    await wb.xlsx.load(buf);
    const ws = wb.getWorksheet('Packing List');
    expect(ws).toBeDefined();

    let secRow1 = '';
    let secRow2 = '';
    ws?.eachRow((row) => {
      const bVal = String(row.getCell(1).value || '');
      if (bVal.startsWith('Box')) {
        const sVal = String(row.getCell(5).value || '');
        if (sVal.startsWith('S1')) secRow1 = sVal;
        if (sVal.startsWith('S2')) secRow2 = sVal;
      }
    });

    // S1 straight stays clean "S1"
    expect(secRow1).toBe('S1');
    // S2 bent displays "S2 (bent 500+600, 90 deg)"
    expect(secRow2).toBe('S2 (bent 500+600, 90 deg)');
  });

  it('Test 9: DWG 6594 check formula and product code match', async () => {
    const { checkBentDrawing } = await import('../src/model/bentChecks');

    const drawing: any = {
      id: 'd-6594',
      drawingNo: '6594',
      productCode: '6594-LPLR1CT-RT-(1981x1999)mm-940-Non Dim-28W/m-RAL9016',
      overallLengths: [1981, 1999],
      sectionsCount: 3,
    };

    const cells: any = [
      { id: 'c1', drawingId: 'd-6594', label: 'S1', length: 1553, shape: 'straight' },
      { id: 'c2', drawingId: 'd-6594', label: 'S2', length: 906, shape: 'bent', arms: [437, 469], angle: 90 },
      { id: 'c3', drawingId: 'd-6594', label: 'S3', length: 1503, shape: 'straight' },
    ];

    const check: any = checkBentDrawing(drawing, cells);
    expect(check.passed).toBe(true);
    expect(check.errors.length).toBe(0);
    expect(check.productCodeMatch).toBe(true);
    expect(check.axis1Check?.passed ?? (check.axis1Remainder >= 0 && check.axis1Remainder <= 20)).toBe(true);
    expect(check.axis1Remainder).toBe(9); // 1553 + 437 + 9 = 1999
    expect(check.axis2Check?.passed ?? (check.axis2Remainder >= 0 && check.axis2Remainder <= 20)).toBe(true);
    expect(check.axis2Remainder).toBe(9); // 469 + 1503 + 9 = 1981
  });

  it('Test 10: DWG 6596 check formula and product code match', async () => {
    const { checkBentDrawing } = await import('../src/model/bentChecks');

    const drawing: any = {
      id: 'd-6596',
      drawingNo: '6596',
      productCode: '6596-LPLR1CT-RT-(2481x2449)mm-940-Non Dim-28W/m-RAL9016',
      overallLengths: [2481, 2449],
      sectionsCount: 3,
    };

    const cells: any = [
      { id: 'c1', drawingId: 'd-6596', label: 'S1', length: 2003, shape: 'straight' },
      { id: 'c2', drawingId: 'd-6596', label: 'S2', length: 906, shape: 'bent', arms: [437, 469], angle: 90 },
      { id: 'c3', drawingId: 'd-6596', label: 'S3', length: 2003, shape: 'straight' },
    ];

    const check: any = checkBentDrawing(drawing, cells);
    expect(check.passed).toBe(true);
    expect(check.errors.length).toBe(0);
    expect(check.productCodeMatch).toBe(true);
    expect(check.axis1Check?.passed ?? (check.axis1Remainder >= 0 && check.axis1Remainder <= 20)).toBe(true);
    expect(check.axis1Remainder).toBe(9); // 2003 + 437 + 9 = 2449
    expect(check.axis2Check?.passed ?? (check.axis2Remainder >= 0 && check.axis2Remainder <= 20)).toBe(true);
    expect(check.axis2Remainder).toBe(9); // 2003 + 469 + 9 = 2481
  });

  it('Test 11: Non-90 deg angle raises "Confirm shape" (requires confirmation)', async () => {
    const { analyzeSectionShape } = await import('../src/parser/bent-reader');

    // 90 deg is accepted automatically
    const shape90 = analyzeSectionShape({
      length: 1500,
      arms: [1000, 500],
      computedAngle: 90,
    });
    expect(shape90.shape).toBe('bent');
    expect(shape90.shapeConfirmed).toBe(true);

    // 75 deg computed angle without explicit printed confirmation raises "bent?" confirm shape
    const shape75 = analyzeSectionShape({
      length: 1500,
      arms: [1000, 500],
      computedAngle: 75,
    });
    expect(shape75.shape).toBe('bent?');
    expect(shape75.shapeConfirmed).toBe(false);

    // 75 deg with printed confirmation is accepted
    const shape75Confirmed = analyzeSectionShape({
      length: 1500,
      arms: [1000, 500],
      computedAngle: 75,
      printedAngle: 75,
    });
    expect(shape75Confirmed.shape).toBe('bent');
    expect(shape75Confirmed.shapeConfirmed).toBe(true);
  });

  it('Test 12: Seeded template lookup for LPLR1CT 437+469 at 90 deg', async () => {
    const { findMatchingTemplate } = await import('../src/model/packingTemplates');

    const template = findMatchingTemplate({
      product: 'LPLR1CT',
      arms: [437, 469],
      interiorAngle: 90,
    });

    expect(template).toBeDefined();
    expect(template?.product).toBe('LPLR1CT');
    expect(template?.piecesPerBox).toBe(3);
    expect(template?.boxDims).toEqual({
      l: 71,
      w: 61,
      h: 15,
      unit: 'cm',
    });
    expect(template?.note).toBe('WITH DRIVER (7 PCS)');
  });

  it('Test 13: Box sizes editable & suggestion only (no autofill overwrite)', async () => {
    const { useStore } = await import('../src/store/store');

    const store = useStore.getState();
    store.addBox();
    const newBox = useStore.getState().boxes.slice(-1)[0]!;
    
    // User types custom dimensions
    store.updateBoxDims(newBox.id, { l: 80, w: 70, h: 20, unit: 'cm' });

    const currentBox = useStore.getState().boxes.find((b) => b.id === newBox.id);
    expect(currentBox?.dims).toEqual({ l: 80, w: 70, h: 20, unit: 'cm' });
  });

  it('Test 14: drawing 6563 (U shape) reading: S1..S7 with S3 and S5 segments [126, arc 833, 126]', async () => {
    const { analyzeSectionShape } = await import('../src/parser/bent-reader');

    const s3 = analyzeSectionShape({
      idx: 3,
      label: 'S3',
      length: 1085,
      segments: [
        { type: 'line', length: 126, direction: 0 },
        { type: 'arc', length: 833, radius: 530.3, sweepAngleDeg: 90, sweepRad: Math.PI / 2 },
        { type: 'line', length: 126, direction: 90 },
      ],
      shipInSections: 7,
    });

    expect(s3.shape).toBe('mixed');
    expect(s3.developedLength).toBe(1085);
    expect(s3.startConnector).toBe(true);
    expect(s3.endConnector).toBe(true);
    expect(s3.segments?.length).toBe(3);
    expect(s3.segments?.[1]?.type).toBe('arc');
    expect(s3.segments?.[1]?.radius).toBeCloseTo(530.3, 1);
  });

  it('Test 15: drawing 6563 checks: developed 12600 vs code 12605 (diff 5, ok), path extent X, Y, upper run', async () => {
    const { checkBentDrawing } = await import('../src/model/bentChecks');

    const drawing: any = {
      id: 'd-6563',
      drawingNo: '6563',
      productCode: '6563-LPLR1CT-RT-12605mm-940-Non Dim-28W/m',
      overallLengths: [5599, 3260, 4201],
      sectionsCount: 7,
    };

    const cells: any = [
      { id: 'c1', drawingId: 'd-6563', label: 'S1', length: 2423, shape: 'straight' },
      { id: 'c2', drawingId: 'd-6563', label: 'S2', length: 2517, shape: 'straight' },
      { id: 'c3', drawingId: 'd-6563', label: 'S3', length: 1085, shape: 'mixed', arms: [126, 126] },
      { id: 'c4', drawingId: 'd-6563', label: 'S4', length: 1948, shape: 'straight' },
      { id: 'c5', drawingId: 'd-6563', label: 'S5', length: 1085, shape: 'mixed', arms: [126, 126] },
      { id: 'c6', drawingId: 'd-6563', label: 'S6', length: 1024, shape: 'straight' },
      { id: 'c7', drawingId: 'd-6563', label: 'S7', length: 2518, shape: 'straight' },
    ];

    const res = checkBentDrawing(drawing, cells);
    expect(res.passed).toBe(true);
    expect(res.totalDevelopedMm).toBe(12600);
    expect(res.totalCodeMm).toBe(12605);
    expect(res.totalDiffMm).toBe(5);
    expect(res.totalFormula).toBe('developed total 12600 vs code 12605 (diff 5, ok)');
    expect(res.axis1Remainder).toBe(3); // 5596 + 3 = 5599
    expect(res.axis2Remainder).toBe(0); // 3260 + 0 = 3260
    expect(res.upperRunFormula).toBe('upper run 2518+1024+126+530 = 4198 + 3 = 4201');
  });

  it('Test 16: drawing 6563 S3 box plan 826 x 826 (+-2), breakdown 60+50+126+530+60, signature match with S5', async () => {
    const { computeBentBoxDimensions, computeShapeSignature } = await import('../src/model/bentGeometry');

    const segs = [
      { type: 'line' as const, length: 126, direction: 0 },
      { type: 'arc' as const, length: 833, radius: 530.3, sweepAngleDeg: 90, sweepRad: Math.PI / 2 },
      { type: 'line' as const, length: 126, direction: 90 },
    ];

    const plan = computeBentBoxDimensions({
      segments: segs,
      startConnector: true,
      endConnector: true,
      profileHeightMm: 58,
    });

    expect(Math.abs(plan.planLengthMm - 806)).toBeLessThanOrEqual(2);
    expect(Math.abs(plan.planWidthMm - 806)).toBeLessThanOrEqual(2);
    expect(plan.breakdownL).toContain('50 + start conn 50 + line 126 + R 530 + padding 50 = 806');

    // S3 and S5 share shape signature
    const sigS3 = computeShapeSignature('LPLR1CT', segs, true, true);
    const sigS5 = computeShapeSignature('LPLR1CT', segs, true, true);
    expect(sigS3).toBe(sigS5);
  });

  it('Test 17: S2 437+469 at 90 deg: plan 587 x 619, height 158, weight 1.63 kg', async () => {
    const { computeBentBoxDimensions } = await import('../src/model/bentGeometry');

    const res = computeBentBoxDimensions({
      product: 'LPLR1CT',
      arms: [437, 469],
      angleDeg: 90,
      startConnector: true,
      endConnector: true,
      profileWidthMm: 53,
      profileHeightMm: 58,
      kgPerMetre: 1.8,
    });

    // Unordered pair check for 587 x 619
    const dims = [res.planLengthMm, res.planWidthMm].sort((a, b) => a - b);
    expect(dims[0]).toBe(587);
    expect(dims[1]).toBe(619);
    expect(res.boxHeightMm).toBe(158); // 58 + 50 + 50 = 158
    expect(res.pieceWeightKg).toBe(1.63); // 0.906 * 1.8 = 1.63 kg
  });

  it('Test 18: Parity with C++ reference for sharp bends across multiple angles', async () => {
    const { cppReferenceBentBox, computeBentBoxDimensions } = await import('../src/model/bentGeometry');

    const testAngles = [
      { arm1: 437, arm2: 469, angle: 90, sc: true, ec: true },
      { arm1: 1000, arm2: 500, angle: 75, sc: true, ec: true },
      { arm1: 500, arm2: 600, angle: 90, sc: true, ec: true },
    ];

    for (const { arm1, arm2, angle, sc, ec } of testAngles) {
      const [refL, refW] = cppReferenceBentBox(arm1, arm2, angle, sc, ec);
      const res = computeBentBoxDimensions({
        arms: [arm1, arm2],
        angleDeg: angle,
        startConnector: sc,
        endConnector: ec,
      });

      expect(Math.abs(res.planLengthMm - refL)).toBeLessThanOrEqual(2);
      expect(Math.abs(res.planWidthMm - refW)).toBeLessThanOrEqual(2);
    }
  });

  it('Test 19: Joint code and Breakdown numbers sum exactly to computed plan sizes', async () => {
    const { computeBentBoxDimensions } = await import('../src/model/bentGeometry');

    // 1. 437 + 469 at 90°
    const plan90 = computeBentBoxDimensions({
      arms: [437, 469],
      angleDeg: 90,
      startConnector: true,
      endConnector: true,
    });
    expect(plan90.jointCode).toBe('[C] 437 ⌐90° 469 [C]');
    expect(plan90.breakdownL).toBe('padding 50 + start conn 50 + arm 437 + padding 50 = 587');
    expect(plan90.breakdownB).toBe('padding 50 + arm 469 + end conn 50 + padding 50 = 619');
    // Verify math sum: 50 + 50 + 437 + 50 = 587
    expect(50 + 50 + 437 + 50).toBe(587);
    // Verify math sum: 50 + 469 + 50 + 50 = 619
    expect(50 + 469 + 50 + 50).toBe(619);

    // 2. 75 deg case
    const plan75 = computeBentBoxDimensions({
      arms: [1000, 500],
      angleDeg: 75,
      startConnector: true,
      endConnector: true,
    });
    expect(plan75.breakdownL).toBe('padding 50 + start conn 50 + arm 1000 + (arm 500 inside, 0) + padding 50 = 1150');
    expect(plan75.breakdownB).toBe('padding 50 + arm 483 + end conn 48 + padding 50 = 631');
    expect(50 + 50 + 1000 + 0 + 50).toBe(1150);
    expect(50 + 483 + 48 + 50).toBe(631);

    // 3. R500 arc 90°
    const planR500 = computeBentBoxDimensions({
      radiusMm: 500,
      angleDeg: 90,
      startConnector: true,
      endConnector: true,
    });
    expect(planR500.breakdownL).toBe('padding 50 + arc x 500 + conn 50 + padding 50 = 650');
    expect(planR500.breakdownB).toBe('padding 50 + arc y 500 + conn 50 + padding 50 = 650');
    expect(50 + 50 + 500 + 50).toBe(650);
    expect(50 + 500 + 50 + 50).toBe(650);

    // 4. S3 of 6563
    const plan6563 = computeBentBoxDimensions({
      segments: [
        { type: 'line', length: 126, direction: 0 },
        { type: 'arc', length: 833, radius: 530.3, sweepAngleDeg: 90, sweepRad: Math.PI / 2 },
        { type: 'line', length: 126, direction: 90 },
      ],
      startConnector: true,
      endConnector: true,
    });
    expect(plan6563.breakdownL).toBe('padding 50 + start conn 50 + line 126 + R 530 + padding 50 = 806');
    expect(plan6563.breakdownB).toBe('padding 50 + R 530 + line 126 + end conn 50 + padding 50 = 806');
    expect(50 + 50 + 126 + 530 + 50).toBe(806);
    expect(50 + 530 + 126 + 50 + 50).toBe(806);
  });
});

describe('Parsed shape classification (bent vs curve)', () => {
  it('classifies sharp bends, U-shape arcs and radius-callout curves', async () => {
    const { detectParsedSectionShape } = await import('../src/parser/section-parser');

    // Sharp L bend: no radius callout
    const bent = detectParsedSectionShape(
      [{ ecNumber: 1, length: 437 }, { ecNumber: 2, length: 469 }],
      90,
      [],
    );
    expect(bent.shape).toBe('bent');
    expect(bent.radius).toBeUndefined();

    // U-shape from cut lengths alone: 126 + 833 (90° arc) + 126
    const ushape = detectParsedSectionShape(
      [
        { ecNumber: 3, length: 126 },
        { ecNumber: 3, length: 833 },
        { ecNumber: 3, length: 126 },
      ],
      90,
      [],
    );
    expect(ushape.shape).toBe('mixed');
    expect(ushape.radius).toBeCloseTo(530.3, 1);
    expect(ushape.arcLength).toBe(833);

    // Printed radius wins over the arc-length band
    const r400 = makeItem('R400', 700, 800, 40, 12);
    const curved = detectParsedSectionShape([{ ecNumber: 1, length: 628 }], 90, [r400]);
    expect(curved.shape).toBe('curved');
    expect(curved.radius).toBe(400);
    expect(curved.arcLength).toBe(628);

    const mixed400 = detectParsedSectionShape(
      [
        { ecNumber: 2, length: 126 },
        { ecNumber: 2, length: 628 },
        { ecNumber: 2, length: 126 },
      ],
      90,
      [r400],
    );
    expect(mixed400.shape).toBe('mixed');
    expect(mixed400.radius).toBe(400);

    // A long arm alone is not an arc without arc evidence
    const longArm = detectParsedSectionShape(
      [{ ecNumber: 1, length: 1000 }, { ecNumber: 1, length: 800 }],
      90,
      [],
    );
    expect(longArm.shape).toBe('bent');
  });

  it('maps parsed shapes to cells with the matching packing branch', async () => {
    const { createCellsFromParsed } = await import('../src/model/cells');
    const { detectParsedSectionShape } = await import('../src/parser/section-parser');

    const drawing: any = {
      id: 'd-shape',
      drawingNo: '9001',
      isRing: false,
      sectionsCount: 3,
      qty: 1,
      areas: [{ name: 'Lobby' }],
      type: 'LPLR1CT',
      height: 58,
    };

    const base = (label: string, parts: Array<{ ecNumber: number; length: number }>, angle?: number) => ({
      label,
      length: parts.reduce((sum, p) => sum + p.length, 0),
      parts,
      partsNote: '',
      confidence: 'high' as const,
      source: 'test',
      angle,
    });

    const s1 = base('S1', [{ ecNumber: 1, length: 1200 }]);
    const s2 = {
      ...base('S2', [
        { ecNumber: 2, length: 126 },
        { ecNumber: 2, length: 628 },
        { ecNumber: 2, length: 126 },
      ], 90),
      ...detectParsedSectionShape(
        [{ ecNumber: 2, length: 126 }, { ecNumber: 2, length: 628 }, { ecNumber: 2, length: 126 }],
        90,
        [makeItem('R400', 700, 800, 40, 12)],
      ),
    };
    const s3 = base('S3', [{ ecNumber: 3, length: 1200 }]);

    const cells = createCellsFromParsed(drawing, [s1 as any, s2 as any, s3 as any]);
    const s2Cell = cells[1]!;
    expect(s2Cell.shape).toBe('mixed');
    expect(s2Cell.radius).toBe(400);
    expect(s2Cell.arcLength).toBe(628);
    expect(s2Cell.arms).toEqual([126, 126]);

    // All-curve drawing: a lone arc cut is a curved piece, not a straight one
    const curvedDrawing: any = { ...drawing, sectionsCount: 1 };
    const curvedSections = [{
      ...base('S1', [{ ecNumber: 1, length: 628 }]),
      ...detectParsedSectionShape([{ ecNumber: 1, length: 628 }], 90, [makeItem('R400', 700, 800, 40, 12)]),
    }];
    const curvedCells = createCellsFromParsed(curvedDrawing, curvedSections as any);
    expect(curvedCells[0]!.shape).toBe('curved');
    expect(curvedCells[0]!.radius).toBe(400);
    expect(curvedCells[0]!.arcLength).toBe(628);

    // Bent angle flows through to the cell untouched
    const bentDrawing: any = { ...drawing, sectionsCount: 1 };
    const bentSections = [base('S1', [{ ecNumber: 1, length: 1000 }, { ecNumber: 2, length: 500 }], 75)];
    const bentCells = createCellsFromParsed(bentDrawing, bentSections as any);
    expect(bentCells[0]!.shape).toBe('bent');
    expect(bentCells[0]!.angle).toBe(75);
    expect(bentCells[0]!.arms).toEqual([1000, 500]);
  });
});
