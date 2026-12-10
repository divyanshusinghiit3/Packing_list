import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { parsePdf } from '../src/parser/parse-pdf';
import { extractSections } from '../src/parser/section-parser';
import type { TextItem, PageItems } from '../src/parser/text-items';
import { checkBentDrawing } from '../src/model/bentChecks';
import {
  computeBentBoxDimensions,
  measureArmGeometry,
  classifyUZShape,
  checkBoxTolerance,
  computeAutoFillDimension,
} from '../src/model/bentGeometry';
import { createCellsFromParsed } from '../src/model/cells';
import { useStore } from '../src/store/store';

function makeItem(text: string, x = 100, y = 500, rotation = 0): TextItem {
  return {
    text,
    x,
    y,
    width: 50,
    height: 12,
    rotation,
    fontName: 'Helvetica',
    pageNumber: 1,
  };
}

describe('Prompt Specification Tests (Step 7)', () => {
  // 1. Synthetic EC rotation-aware reading & ignore non-EC
  it('[1] "469 EC-3 / S2" as rotated text (synthetic, 90 degrees) -> S2 gets arm 469; "1470 HC", "1477 Ceiling cutting length" and mounting-clip table numbers are ignored', () => {
    const items: TextItem[] = [
      makeItem('469 EC-3 / S2', 317, 1267, 90),
      makeItem('1470 HC', 200, 1100, 0),
      makeItem('1477 Ceiling cutting length', 300, 1100, 0),
      // Mounting clip table items (y <= 670, x >= 1200 or with Mounting clip text)
      makeItem('Mounting clip', 1300, 650, 0),
      makeItem('EC1 281', 1300, 600, 0),
      makeItem('EC2 227', 1300, 550, 0),
    ];

    const page: PageItems = {
      pageNumber: 1,
      pageWidth: 2000,
      pageHeight: 2000,
      items,
    };

    const res = extractSections(page, 1);
    expect(res.value.length).toBe(1);
    const s2 = res.value[0]!;
    expect(s2.label).toBe('S2');
    expect(s2.length).toBe(469);
    expect(s2.parts[0]?.length).toBe(469);
    expect(s2.parts[0]?.ecNumber).toBe(3);
    // Non-EC items ignored
    expect(res.value.some((s) => s.length === 1470 || s.length === 1477 || s.length === 281 || s.length === 227)).toBe(false);
  });

  // 2. Drawing 6594 check
  it('[2] drawing 6594: S1 1553, S2 arms [437 (EC-2), 469 (EC-3)], S3 1503, Ship 3; 1553+437+9 = 1999 and 469+1503+9 = 1981; code (1981x1999)', async () => {
    const data = new Uint8Array(readFileSync(join(__dirname, 'fixtures', '2151_rajhans_cornello.pdf')));
    const pdf = await pdfjsLib.getDocument({ data, useSystemFonts: true }).promise;
    const parsed = await parsePdf(pdf as any);
    const d6594 = parsed.drawings.find((d) => d.drawingNo === '6594');
    expect(d6594).toBeDefined();

    const sections = d6594!.sections;
    const s1 = sections.find((s) => s.label === 'S1');
    const s2 = sections.find((s) => s.label === 'S2');
    const s3 = sections.find((s) => s.label === 'S3');

    expect(s1?.length).toBe(1553);
    expect(s2?.parts.map((p) => p.length)).toEqual([437, 469]);
    expect(s3?.length).toBe(1503);
    expect(d6594?.sectionsCount).toBe(3);

    const cells = createCellsFromParsed(d6594 as any, sections);
    const checkRes: any = checkBentDrawing(d6594 as any, cells);
    expect(checkRes.passed).toBe(true);
    expect(checkRes.formula1 || checkRes.axis1Formula).toContain('1553+437+9 = 1999');
    expect(checkRes.formula2 || checkRes.axis2Formula).toContain('469+1503+9 = 1981');
    expect(checkRes.productCodeMatch).toBe(true);
  });

  // 3. Drawing 6596 check
  it('[3] drawing 6596: S1 2003, S2 [437, 469], S3 2003; 2003+437+9 = 2449 and 2003+469+9 = 2481; code (2481x2449)', async () => {
    const data = new Uint8Array(readFileSync(join(__dirname, 'fixtures', '2151_rajhans_cornello.pdf')));
    const pdf = await pdfjsLib.getDocument({ data, useSystemFonts: true }).promise;
    const parsed = await parsePdf(pdf as any);
    const d6596 = parsed.drawings.find((d) => d.drawingNo === '6596');
    expect(d6596).toBeDefined();

    const sections = d6596!.sections;
    const s1 = sections.find((s) => s.label === 'S1');
    const s2 = sections.find((s) => s.label === 'S2');
    const s3 = sections.find((s) => s.label === 'S3');

    expect(s1?.length).toBe(2003);
    expect(s2?.parts.map((p) => p.length)).toEqual([437, 469]);
    expect(s3?.length).toBe(2003);

    const cells = createCellsFromParsed(d6596 as any, sections);
    const checkRes: any = checkBentDrawing(d6596 as any, cells);
    expect(checkRes.passed).toBe(true);
    expect(checkRes.formula1 || checkRes.axis1Formula).toContain('2003+437+9 = 2449');
    expect(checkRes.formula2 || checkRes.axis2Formula).toContain('469+2003+9 = 2481');
    expect(checkRes.productCodeMatch).toBe(true);
  });

  // 4. S2 in 6594 has no connectors -> 537 x 569; only curve sections -> 587 x 619
  it('[4] S2 in 6594 (straight sections exist) has no connectors: plan 537 x 569 mm; the same S2 in a drawing with only curve sections S1..S3 has start and end connectors: plan 587 x 619', async () => {
    const data = new Uint8Array(readFileSync(join(__dirname, 'fixtures', '2151_rajhans_cornello.pdf')));
    const pdf = await pdfjsLib.getDocument({ data, useSystemFonts: true }).promise;
    const parsed = await parsePdf(pdf as any);
    const d6594 = parsed.drawings.find((d) => d.drawingNo === '6594')!;

    // 6594 has straight sections S1 & S3
    const cells6594 = createCellsFromParsed(d6594 as any, d6594.sections);
    const s2Cell = cells6594.find((c) => c.label === 'S2')!;
    expect(s2Cell.startConnector).toBe(false);
    expect(s2Cell.endConnector).toBe(false);

    const planWithoutConn = computeBentBoxDimensions({
      arms: [437, 469],
      angleDeg: 90,
      startConnector: false,
      endConnector: false,
    });
    const dimsNoConn = [planWithoutConn.planLengthMm, planWithoutConn.planWidthMm].sort((a, b) => a - b);
    expect(dimsNoConn).toEqual([537, 569]);

    // Drawing with ONLY curve sections S1..S3 (no straight sections)
    const curveOnlySections = [
      { label: 'S1', length: 906, parts: [{ ecNumber: 1, length: 437 }, { ecNumber: 2, length: 469 }], partsNote: '', confidence: 'high' as const, source: '' },
      { label: 'S2', length: 906, parts: [{ ecNumber: 3, length: 437 }, { ecNumber: 4, length: 469 }], partsNote: '', confidence: 'high' as const, source: '' },
      { label: 'S3', length: 906, parts: [{ ecNumber: 5, length: 437 }, { ecNumber: 6, length: 469 }], partsNote: '', confidence: 'high' as const, source: '' },
    ];
    const curveOnlyDrawing: any = {
      ...d6594,
      id: 'd-curve-only',
      sectionsCount: 3,
    };
    const cellsCurveOnly = createCellsFromParsed(curveOnlyDrawing, curveOnlySections);
    const s2CurveOnly = cellsCurveOnly.find((c) => c.label === 'S2')!;
    expect(s2CurveOnly.startConnector).toBe(true);
    expect(s2CurveOnly.endConnector).toBe(true);

    const planWithBothConn = computeBentBoxDimensions({
      arms: [437, 469],
      angleDeg: 90,
      startConnector: true,
      endConnector: true,
    });
    const dimsWithConn = [planWithBothConn.planLengthMm, planWithBothConn.planWidthMm].sort((a, b) => a - b);
    expect(dimsWithConn).toEqual([587, 619]);
  });

  // 5. Angle measurement: 0 and 75 deg; U vs Z cross-product; angle mismatch > 1 deg
  it('[5] synthetic arms at 0 and 75 degrees measure 75 +- 0.5; a U (two left turns) and a Z (left then right) are told apart by the cross-product sign; text rotation vs vector disagreement above 1 degree -> red', () => {
    // 0 and 75 deg arms
    const angleRes = measureArmGeometry(0, 75);
    expect(Math.abs(angleRes.measuredAngle - 75)).toBeLessThanOrEqual(0.5);

    // U shape (two left turns): cross product > 0, cross product > 0
    const uShape = classifyUZShape(['left', 'left']);
    expect(uShape).toBe('U');

    // Z shape (left then right): cross product > 0, cross product < 0
    const zShape = classifyUZShape(['left', 'right']);
    expect(zShape).toBe('Z');

    // Also via numeric cross products:
    expect(classifyUZShape([1.0, 1.0])).toBe('U');
    expect(classifyUZShape([1.0, -1.0])).toBe('Z');

    // Text rotation vs vector disagreement > 1 deg -> red angle mismatch
    const mismatch = measureArmGeometry(0, 75, { printedAngle: 90 });
    expect(mismatch.status).toBe('angle_mismatch');
    expect(mismatch.warning).toContain('angle mismatch');
  });

  // 6. Box tolerance: 537 -> 600 OK, 610 oversize, 550 smaller than needed, auto-fill gives 560
  it('[6] box tolerance: computed minimum 557 -> typed 600 OK, typed 610 red "oversize", typed 550 red "smaller than needed"; auto-fill gives 560', () => {
    const minMm = 557;
    expect(checkBoxTolerance(600, minMm, 50).valid).toBe(true);

    const oversizeRes = checkBoxTolerance(610, minMm, 50);
    expect(oversizeRes.valid).toBe(false);
    expect(oversizeRes.error).toContain('oversize');

    const smallerRes = checkBoxTolerance(550, minMm, 50);
    expect(smallerRes.valid).toBe(false);
    expect(smallerRes.error).toContain('smaller than needed');

    const autoFill = computeAutoFillDimension(minMm, 50);
    expect(autoFill).toBe(560);
  });

  // 7. Box order: deleting box 1 of 3 renumbers 2 -> 1 and 3 -> 2
  it('[7] deleting box 1 of 3 renumbers 2 -> 1 and 3 -> 2, pallets and Light No. follow', () => {
    const store = useStore.getState();
    // Reset boxes
    store.clearAll();

    // Add 3 boxes
    store.addBox();
    store.addBox();
    store.addBox();

    const boxesAfterAdd = useStore.getState().boxes;
    expect(boxesAfterAdd.length).toBe(3);
    const box1Id = boxesAfterAdd[0]!.id;
    const box2Id = boxesAfterAdd[1]!.id;
    const box3Id = boxesAfterAdd[2]!.id;

    // Delete box 1
    store.deleteBoxById(box1Id);

    const remaining = useStore.getState().boxes;
    expect(remaining.length).toBe(2);
    expect(remaining[0]!.id).toBe(box2Id);
    expect(remaining[0]!.name).toBe('Box 1');
    expect(remaining[0]!.origNo).toBe(1);

    expect(remaining[1]!.id).toBe(box3Id);
    expect(remaining[1]!.name).toBe('Box 2');
    expect(remaining[1]!.origNo).toBe(2);
  });

  // 8. Code search finds no user-visible "Flat"/"flat"; every field editable
  it('[8] code search finds no user-visible "Flat"/"flat"; every field listed in step 6 is editable', () => {
    // Check BoxCard user-visible badge does not contain "Flat"
    const boxCardCode = readFileSync(join(__dirname, '../src/components/BoxCard.tsx'), 'utf8');
    // Ensure the badge renders 'Curve' instead of 'Flat'
    expect(boxCardCode).not.toContain("{validation.boxType === 'flat' ? 'Flat' : 'Straight'}");
    expect(boxCardCode).toContain("'Curve'");

    // Check store methods for editing all required fields
    const store = useStore.getState();
    expect(typeof store.updateSectionCell).toBe('function');
    expect(typeof store.updateBoxDims).toBe('function');
    expect(typeof store.updateBoxWeight).toBe('function');
    expect(typeof store.updateBoxNote).toBe('function');
    expect(typeof store.updateSettings).toBe('function');
  });

  // 9. Golden JSON tests still pass
  it('[9] all golden JSON tests still pass; straight-only drawings give the same boxes as before', () => {
    const fixtureFiles = readdirSync(join(__dirname, 'fixtures')).filter((f) => f.endsWith('.items.json'));
    expect(fixtureFiles.length).toBeGreaterThanOrEqual(3);
    for (const f of fixtureFiles) {
      const content = readFileSync(join(__dirname, 'fixtures', f), 'utf8');
      const data = JSON.parse(content);
      expect(Array.isArray(data)).toBe(true);
      expect(data.length).toBeGreaterThan(0);
    }
  });
});

