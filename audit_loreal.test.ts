import { describe, it } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { parsePdf } from '../src/parser/parse-pdf';

describe('Audit Loreal Hyderabad Drawings', () => {
  it('analyzes every page of Loreal PDF', async () => {
    const filePath = join(__dirname, 'fixtures', 'Loreal Hyderabad REV A COMBINED DRAWINGS(08-09-2026) (1).PDF');
    const data = new Uint8Array(readFileSync(filePath));
    const pdf = await pdfjsLib.getDocument({ data, useSystemFonts: true }).promise;
    console.log(`Total pages in Loreal PDF: ${pdf.numPages}`);

    const res = await parsePdf(pdf as any);
    console.log(`Extracted drawings count: ${res.drawings.length}`);

    let perfectCount = 0;
    let linearOrModularCount = 0;
    const mismatches: any[] = [];
    const nonLinear: any[] = [];

    for (let i = 0; i < res.drawings.length; i++) {
      const dwg = res.drawings[i]!;
      const pages = dwg.pageNumbers ? dwg.pageNumbers.join(',') : String(i + 1);
      const dwgNo = dwg.drawingNo;
      const prodCode = dwg.productCode || '';
      
      // Look for length in product code: e.g. -12605mm-, -16786mm.-, -2554-, -1004-
      // Avoid matching -940- or -4000K- or -35W- or DL-
      let expectedLength: number | null = null;
      const mLen = prodCode.match(/-(\d{3,5})mm(?:\.|\b)/i) || prodCode.match(/-[SRTMHP]-(\d{3,5})(?:-|$)/i);
      if (mLen && mLen[1]) {
        expectedLength = parseInt(mLen[1], 10);
      }
      
      // If product code is downlight or spotlight like DL-00001, NOVA Ø62, THETA (210x115), TINCAN Ø114, LUCERNA (610x610)
      const isSpotOrPanel = /DL-\d|NOVA|THETA|TINCAN|LUCERNA|LU3ERNA|SL1\.25/i.test(prodCode);
      
      const sections = dwg.sections;
      const sectionSum = sections.reduce((sum, s) => sum + s.length, 0);
      
      // End caps in product code
      const diff = expectedLength !== null ? expectedLength - sectionSum : null;
      
      // A match is either exact sum, or expectedLength - sectionSum is between -2 and 10mm (for 2x 2mm, 3mm, 4mm, 5mm end caps)
      const isMatch = expectedLength !== null && diff !== null && diff >= -4 && diff <= 10;
      
      if (!isSpotOrPanel && expectedLength !== null) {
        linearOrModularCount++;
        if (isMatch) {
          perfectCount++;
          console.log(`[MATCH] Page ${pages} | DWG ${dwgNo} | Expected: ${expectedLength}mm | Parsed: ${sectionSum}mm (diff: ${diff}) | Secs (${sections.length}): ${sections.map(s => `${s.label}:${s.length}`).join(', ')}`);
        } else {
          mismatches.push({
            page: pages,
            dwgNo,
            prodCode,
            expectedLength,
            sectionSum,
            diff,
            overallLengths: dwg.overallLengths,
            sections: sections.map(s => `${s.label}:${s.length}${s.parts && s.parts.length > 1 ? `(${s.parts.map(p => p.length).join('+')})` : ''}`).join(', '),
          });
        }
      } else {
        nonLinear.push({ page: pages, dwgNo, prodCode, sections: sections.length });
      }
    }

    console.log(`\n========================================`);
    console.log(`LOREAL AUDIT SUMMARY:`);
    console.log(`Total Linear/Modular profiles with length: ${linearOrModularCount}`);
    console.log(`Perfect Matches: ${perfectCount} / ${linearOrModularCount} (${Math.round(perfectCount/linearOrModularCount*100)}%)`);
    console.log(`Mismatches to Investigate: ${mismatches.length}`);
    console.log(`Non-linear / Downlights / Panels / Tracks: ${nonLinear.length}`);
    console.log(`========================================\n`);

    if (mismatches.length > 0) {
      console.log(`MISMATCH DETAILS:`);
      for (const m of mismatches) {
        console.log(`- Page ${m.page} | DWG ${m.dwgNo} | Expected: ${m.expectedLength} mm | Parsed Sum: ${m.sectionSum} mm (diff: ${m.diff})`);
        console.log(`  Code: ${m.prodCode}`);
        console.log(`  OverallLengths: ${m.overallLengths}`);
        console.log(`  Sections: ${m.sections}`);
      }
    }
  }, 120000);
});
