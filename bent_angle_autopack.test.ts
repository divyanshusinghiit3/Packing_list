import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { parsePdf } from '../src/parser/parse-pdf';
import { createDrawingFromParsed } from '../src/model/drawings';
import { createCellsFromParsed } from '../src/model/cells';
import { computeAutoPack } from '../src/model/autopack';
import { SEED_PACKING_RULES } from '../src/model/packingRules';
import { INITIAL_PRODUCT_MASTER } from '../src/model/productMaster';

describe('Verify Angle and Auto-Pack Logic', () => {
  it('verifies 135 deg detection for DWG 6543 & 6544 in 1934_uob_bank_hq.pdf', async () => {
    const data = new Uint8Array(readFileSync(join(__dirname, 'fixtures', '1934_uob_bank_hq.pdf')));
    const pdf = await pdfjsLib.getDocument({ data, useSystemFonts: true }).promise;
    const res = await parsePdf(pdf as any);

    const dwg6543 = res.drawings.find(d => d.drawingNo === '6543')!;
    const s2_6543 = dwg6543.sections.find(s => s.parts.length > 1)!;
    expect(s2_6543.angle).toBe(135);

    const dwg6544 = res.drawings.find(d => d.drawingNo === '6544')!;
    console.log('DWG 6544 sections:', dwg6544.sections.map(s => ({
      label: s.label,
      len: s.length,
      parts: s.parts,
      angle: s.angle
    })));
    const s5_6544 = dwg6544.sections.find(s => s.parts.length > 1)!;
    expect(s5_6544.angle).toBe(135);
    console.log('DWG 6544 bent section S5 angle:', s5_6544.angle);
    expect(s5_6544.angle).toBe(135);

    const drawing6543 = createDrawingFromParsed(dwg6543);
    const cells6543 = createCellsFromParsed(drawing6543, dwg6543.sections);
    const bentCell6543 = cells6543.find(c => c.label === s2_6543.label)!;
    console.log('Cell 6543 angle:', bentCell6543.angle);
    expect(bentCell6543.angle).toBe(135);

    const packRes = computeAutoPack({
      drawings: [drawing6543],
      cells: cells6543,
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
    });
    console.log('Boxes created for 6543:', packRes.boxesToCreate.length);
    const flatBox = packRes.boxesToCreate.find(b => b.boxType === 'flat');
    console.log('Flat box dims for 6543 (135 deg):', flatBox?.dims);
    expect(flatBox).toBeDefined();
    // DWG 6543 has straight sections S1/S3, so S2 gets NO connectors per Step 3 rule -> 138 x 52 x 16 cm
    expect(flatBox?.dims?.l).toBe(138);
    expect(flatBox?.dims?.w).toBe(52);
  });

  it('verifies DWG 6594 produces flat box with template dims in 2151_rajhans_cornello.pdf', async () => {
    const data = new Uint8Array(readFileSync(join(__dirname, 'fixtures', '2151_rajhans_cornello.pdf')));
    const pdf = await pdfjsLib.getDocument({ data, useSystemFonts: true }).promise;
    const res = await parsePdf(pdf as any);

    const parsed6594 = res.drawings.find(d => d.drawingNo === '6594')!;
    const drawing6594 = createDrawingFromParsed(parsed6594);
    const cells6594 = createCellsFromParsed(drawing6594, parsed6594.sections);

    const bentCell = cells6594.find(c => c.label === 'S2')!;
    console.log('DWG 6594 bent cell S2 angle:', bentCell.angle);
    expect(bentCell.angle).toBe(90);

    const packRes = computeAutoPack({
      drawings: [drawing6594],
      productMaster: INITIAL_PRODUCT_MASTER,
      cells: cells6594,
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
    });
    console.log('Boxes created for 6594:', packRes.boxesToCreate.length);
    expect(packRes.boxesToCreate.length).toBeGreaterThan(0);
    const flatBox = packRes.boxesToCreate.find(b => b.boxType === 'flat');
    console.log('Flat box for 6594 template dims:', flatBox?.dims);
    expect(flatBox).toBeDefined();
    expect(flatBox?.dims?.l).toBe(71);
    expect(flatBox?.dims?.w).toBe(61);
    // The historic carton was 15 cm. The current 58 mm profile + 100 mm
    // padding needs 16 cm even with both pieces packed in a single layer.
    expect(flatBox?.dims?.h).toBe(16);
  });
});
