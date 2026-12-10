import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { parsePdf } from '../src/parser/parse-pdf';

describe('DWG 6791-6794 Section Extraction', () => {
  it('extracts all 4 drawings accurately with parsePdf', async () => {
    const pdfPath = join(__dirname, 'fixtures/6791-6794.pdf');
    const data = new Uint8Array(readFileSync(pdfPath));
    const pdf = await pdfjsLib.getDocument({ data, useSystemFonts: true }).promise;
    const res = await parsePdf(pdf as any);

    expect(res.drawings.length).toBe(4);

    // DWG 6791: 13 sections (S1=2403, S2..S12=2402, S13=2403)
    const d6791 = res.drawings.find(d => d.drawingNo === '6791');
    expect(d6791).toBeDefined();
    expect(d6791!.sections.length).toBe(13);
    expect(d6791!.sections[0]!.length).toBe(2403);
    expect(d6791!.sections[0]!.partsNote).toBe('EC-1: 2403 mm');
    for (let i = 1; i <= 11; i++) {
      expect(d6791!.sections[i]!.length).toBe(2402);
      expect(d6791!.sections[i]!.label).toBe(`S${i + 1}`);
    }
    expect(d6791!.sections[12]!.length).toBe(2403);
    expect(d6791!.sections[12]!.label).toBe('S13');

    // DWG 6792: 5 sections (S1=2303, S2..S4=2302, S5=2253)
    const d6792 = res.drawings.find(d => d.drawingNo === '6792');
    expect(d6792).toBeDefined();
    expect(d6792!.sections.length).toBe(5);
    expect(d6792!.sections[0]!.length).toBe(2303);
    expect(d6792!.sections[1]!.length).toBe(2302);
    expect(d6792!.sections[2]!.length).toBe(2302);
    expect(d6792!.sections[3]!.length).toBe(2302);
    expect(d6792!.sections[4]!.length).toBe(2253);

    // DWG 6793: 1 section (S1=2954)
    const d6793 = res.drawings.find(d => d.drawingNo === '6793');
    expect(d6793).toBeDefined();
    expect(d6793!.sections.length).toBe(1);
    expect(d6793!.sections[0]!.length).toBe(2954);

    // DWG 6794: 1 section (S1=1754)
    const d6794 = res.drawings.find(d => d.drawingNo === '6794');
    expect(d6794).toBeDefined();
    expect(d6794!.sections.length).toBe(1);
    expect(d6794!.sections[0]!.length).toBe(1754);
  });
});
