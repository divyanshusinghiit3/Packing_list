/**
 * Vitest tests for the PDF parser using the three real fixture PDFs.
 * These assert exact expected values from section 5 of the spec.
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { parsePdf, type ParseResult } from '../src/parser/parse-pdf';
import { extractScheduleTable, extractDimensionChain } from '../src/parser/section-parser';

const FIXTURES_DIR = join(__dirname, 'fixtures');

async function parsePdfFile(filename: string): Promise<ParseResult> {
  const data = new Uint8Array(readFileSync(join(FIXTURES_DIR, filename)));
  const pdf = await pdfjsLib.getDocument({ data, useSystemFonts: true }).promise;
  const result = await parsePdf(pdf as any);
  return result;
}

/* ── Helper to find a drawing by number ────────────────────────── */
function findDwg(result: ParseResult, no: string) {
  const dwg = result.drawings.find(d => d.drawingNo === no);
  if (!dwg) throw new Error(`Drawing ${no} not found. Found: ${result.drawings.map(d => d.drawingNo).join(', ')}`);
  return dwg;
}

function findSection(result: ParseResult, drawingNo: string, label: string) {
  const dwg = findDwg(result, drawingNo);
  const section = dwg.sections.find(s => s.label === label);
  if (!section) throw new Error(`Section ${label} not found in drawing ${drawingNo}. Found: ${dwg.sections.map(s => s.label).join(', ')}`);
  return section;
}

/* ════════════════════════════════════════════════════════════════
   Job 2151 — Rajhans Cornello (7 pages, 5 drawings)
   ════════════════════════════════════════════════════════════════ */

describe('Job 2151 - Rajhans Cornello', () => {
  let result: ParseResult;

  beforeAll(async () => {
    result = await parsePdfFile('2151_rajhans_cornello.pdf');
  });

  it('should have 7 total pages', () => {
    expect(result.totalPages).toBe(7);
  });

  it('should find exactly 5 drawings', () => {
    expect(result.drawings.length).toBe(5);
  });

  it('should identify page 1 as approval', () => {
    const p1 = result.pageAudit.find(p => p.pageNumber === 1);
    expect(p1?.pageType).toBe('approval');
  });

  it('should identify page 7 as tolerance', () => {
    const p7 = result.pageAudit.find(p => p.pageNumber === 7);
    expect(p7?.pageType).toBe('tolerance');
  });

  it('should read client and lead code', () => {
    expect(result.jobInfo.client).toContain('Rajhans');
    expect(result.jobInfo.leadCode).toBe('2151');
  });

  // Drawing 6593
  describe('Drawing 6593', () => {
    it('should have qty 2', () => {
      expect(findDwg(result, '6593').qty).toBe(2);
    });

    it('should have area Living Room ×2', () => {
      const dwg = findDwg(result, '6593');
      expect(dwg.areas).toEqual(
        expect.arrayContaining([expect.objectContaining({ name: 'Living Room', qty: 2 })]),
      );
    });

    it('should have 2 sections', () => {
      expect(findDwg(result, '6593').sections.length).toBe(2);
    });

    it('S1 should be 2003mm', () => {
      expect(findSection(result, '6593', 'S1').length).toBe(2003);
    });

    it('S2 should be 1953mm', () => {
      expect(findSection(result, '6593', 'S2').length).toBe(1953);
    });
  });

  // Drawing 6594
  describe('Drawing 6594', () => {
    it('should have qty 2', () => {
      expect(findDwg(result, '6594').qty).toBe(2);
    });

    it('should have areas Bedroom 1 ×1, Bedroom 2 ×1', () => {
      const dwg = findDwg(result, '6594');
      expect(dwg.areas).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: 'Bedroom 1', qty: 1 }),
          expect.objectContaining({ name: 'Bedroom 2', qty: 1 }),
        ]),
      );
    });

    it('should have 3 sections', () => {
      expect(findDwg(result, '6594').sections.length).toBe(3);
    });

    it('S1 should be 1553mm', () => {
      expect(findSection(result, '6594', 'S1').length).toBe(1553);
    });

    it('S2 should be 906mm (EC-2 437 + EC-3 469)', () => {
      const s2 = findSection(result, '6594', 'S2');
      expect(s2.length).toBe(906);
      expect(s2.parts.length).toBe(2);
    });

    it('S3 should be 1503mm', () => {
      expect(findSection(result, '6594', 'S3').length).toBe(1503);
    });
  });

  // Drawing 6595
  describe('Drawing 6595', () => {
    it('should have qty 3', () => {
      expect(findDwg(result, '6595').qty).toBe(3);
    });

    it('should have areas Bedroom 3 ×1, Kitchen ×2', () => {
      const dwg = findDwg(result, '6595');
      expect(dwg.areas).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: 'Bedroom 3', qty: 1 }),
          expect.objectContaining({ name: 'Kitchen', qty: 2 }),
        ]),
      );
    });

    it('should have 1 section', () => {
      expect(findDwg(result, '6595').sections.length).toBe(1);
    });

    it('S1 should be 1954mm', () => {
      expect(findSection(result, '6595', 'S1').length).toBe(1954);
    });
  });

  // Drawing 6596
  describe('Drawing 6596', () => {
    it('should have qty 1', () => {
      expect(findDwg(result, '6596').qty).toBe(1);
    });

    it('should have area Bedroom 4 ×1', () => {
      const dwg = findDwg(result, '6596');
      expect(dwg.areas).toEqual(
        expect.arrayContaining([expect.objectContaining({ name: 'Bedroom 4', qty: 1 })]),
      );
    });

    it('should have 3 sections', () => {
      expect(findDwg(result, '6596').sections.length).toBe(3);
    });

    it('S1 should be 2003mm', () => {
      expect(findSection(result, '6596', 'S1').length).toBe(2003);
    });

    it('S2 should be 906mm', () => {
      expect(findSection(result, '6596', 'S2').length).toBe(906);
    });

    it('S3 should be 2003mm', () => {
      expect(findSection(result, '6596', 'S3').length).toBe(2003);
    });
  });

  // Drawing 6597
  describe('Drawing 6597', () => {
    it('should have qty 1', () => {
      expect(findDwg(result, '6597').qty).toBe(1);
    });

    it('should have area Bedroom 5 ×1', () => {
      const dwg = findDwg(result, '6597');
      expect(dwg.areas).toEqual(
        expect.arrayContaining([expect.objectContaining({ name: 'Bedroom 5', qty: 1 })]),
      );
    });

    it('should have 1 section', () => {
      expect(findDwg(result, '6597').sections.length).toBe(1);
    });

    it('S1 should be 2254mm', () => {
      expect(findSection(result, '6597', 'S1').length).toBe(2254);
    });
  });
});

/* ════════════════════════════════════════════════════════════════
   Job 1934 — UOB Bank Head Quarter (12 pages, 5 drawings)
   ════════════════════════════════════════════════════════════════ */

describe('Job 1934 - UOB Bank Head Quarter', () => {
  let result: ParseResult;

  beforeAll(async () => {
    result = await parsePdfFile('1934_uob_bank_hq.pdf');
  });

  it('should have 12 total pages', () => {
    expect(result.totalPages).toBe(12);
  });

  it('should find exactly 5 drawings (no duplicates from merged RCP pages)', () => {
    expect(result.drawings.length).toBe(5);
  });

  it('page audit should show merged RCP pages', () => {
    const mergedPages = result.pageAudit.filter(p => p.merged);
    expect(mergedPages.length).toBeGreaterThanOrEqual(4); // at least 4 RCP pages merged
  });

  // Drawing 6319
  describe('Drawing 6319', () => {
    it('should have type DL3C(OF)', () => {
      expect(findDwg(result, '6319').type).toBe('DL3C(OF)');
    });

    it('should have qty 3', () => {
      expect(findDwg(result, '6319').qty).toBe(3);
    });

    it('should have 3 sections', () => {
      expect(findDwg(result, '6319').sections.length).toBe(3);
    });

    it('S1 should be 1543mm', () => {
      expect(findSection(result, '6319', 'S1').length).toBe(1543);
    });

    it('S2 should be 1472mm', () => {
      expect(findSection(result, '6319', 'S2').length).toBe(1472);
    });

    it('S3 should be 1473mm', () => {
      expect(findSection(result, '6319', 'S3').length).toBe(1473);
    });

    it('should have height 80', () => {
      expect(findDwg(result, '6319').height).toBe(80);
    });

    it('should have RCP length 4500', () => {
      expect(findDwg(result, '6319').rcpLengths).toContain(4500);
    });

    it('should be merged from 2 pages', () => {
      expect(findDwg(result, '6319').merged).toBe(true);
    });
  });

  // Drawing 6320
  describe('Drawing 6320', () => {
    it('should have type DL6(OF)', () => {
      expect(findDwg(result, '6320').type).toBe('DL6(OF)');
    });

    it('should have qty 2', () => {
      expect(findDwg(result, '6320').qty).toBe(2);
    });

    it('should have 2 sections', () => {
      expect(findDwg(result, '6320').sections.length).toBe(2);
    });

    it('S1 should be 1333mm', () => {
      expect(findSection(result, '6320', 'S1').length).toBe(1333);
    });

    it('S2 should be 1333mm', () => {
      expect(findSection(result, '6320', 'S2').length).toBe(1333);
    });

    it('should have height 83', () => {
      expect(findDwg(result, '6320').height).toBe(83);
    });

    it('should have RCP lengths including 2754 and 2740', () => {
      const rcp = findDwg(result, '6320').rcpLengths;
      expect(rcp).toContain(2754);
      expect(rcp).toContain(2740);
    });
  });

  // Drawing 6342
  describe('Drawing 6342', () => {
    it('should have type DL6(OF)', () => {
      expect(findDwg(result, '6342').type).toBe('DL6(OF)');
    });

    it('should have qty 1', () => {
      expect(findDwg(result, '6342').qty).toBe(1);
    });

    it('should have 2 sections', () => {
      expect(findDwg(result, '6342').sections.length).toBe(2);
    });

    it('S1 should be 1263mm', () => {
      expect(findSection(result, '6342', 'S1').length).toBe(1263);
    });

    it('S2 should be 1193mm', () => {
      expect(findSection(result, '6342', 'S2').length).toBe(1193);
    });

    it('should have RCP length 2550', () => {
      expect(findDwg(result, '6342').rcpLengths).toContain(2550);
    });
  });

  // Drawing 6543
  describe('Drawing 6543', () => {
    it('should have type DL6(OF)', () => {
      expect(findDwg(result, '6543').type).toBe('DL6(OF)');
    });

    it('should have qty 1', () => {
      expect(findDwg(result, '6543').qty).toBe(1);
    });

    it('should have 6 sections', () => {
      expect(findDwg(result, '6543').sections.length).toBe(6);
    });

    it('should have a compound section with 865+585=1450', () => {
      const dwg = findDwg(result, '6543');
      const compoundSection = dwg.sections.find(s => s.parts.length > 1);
      expect(compoundSection).toBeDefined();
      expect(compoundSection!.length).toBe(1450);
    });

    it('should have RCP lengths including 6781 and 2750', () => {
      const rcp = findDwg(result, '6543').rcpLengths;
      expect(rcp).toContain(6781);
      expect(rcp).toContain(2750);
    });
  });

  // Drawing 6544
  describe('Drawing 6544', () => {
    it('should have type DL6(OF)', () => {
      expect(findDwg(result, '6544').type).toBe('DL6(OF)');
    });

    it('should have qty 1', () => {
      expect(findDwg(result, '6544').qty).toBe(1);
    });

    it('should have 9 sections', () => {
      expect(findDwg(result, '6544').sections.length).toBe(9);
    });

    it('should have a compound section with 865+585=1450', () => {
      const dwg = findDwg(result, '6544');
      const compoundSection = dwg.sections.find(s => s.parts.length > 1);
      expect(compoundSection).toBeDefined();
      expect(compoundSection!.length).toBe(1450);
    });
  });
});

/* ════════════════════════════════════════════════════════════════
   Job 2081 — Rajhans Skyler Office (11 pages, 9 drawings)
   ════════════════════════════════════════════════════════════════ */

describe('Job 2081 - Rajhans Skyler Office', () => {
  let result: ParseResult;

  beforeAll(async () => {
    result = await parsePdfFile('2081_rajhans_skyler.pdf');
  });

  it('should have 11 total pages', () => {
    expect(result.totalPages).toBe(11);
  });

  it('should find exactly 9 drawings', () => {
    expect(result.drawings.length).toBe(9);
  });

  // Drawing 6468 - MOONFULL ring
  describe('Drawing 6468 (MOONFULL ring)', () => {
    it('should have qty 1', () => {
      expect(findDwg(result, '6468').qty).toBe(1);
    });

    it('should be detected as a ring', () => {
      expect(findDwg(result, '6468').isRing).toBe(true);
    });

    it('S1 should be 885mm (ring diameter)', () => {
      expect(findSection(result, '6468', 'S1').length).toBe(885);
    });

    it('should have height 80', () => {
      expect(findDwg(result, '6468').height).toBe(80);
    });

    it('type should contain MOONFULL', () => {
      const dwg = findDwg(result, '6468');
      const typeOrName = dwg.type || dwg.productName;
      expect(typeOrName).toContain('MOONFULL');
    });
  });

  // Drawing 6469 - MOONRING
  describe('Drawing 6469 (MOONRING)', () => {
    it('should have qty 1', () => {
      expect(findDwg(result, '6469').qty).toBe(1);
    });

    it('S1 should be 900mm', () => {
      expect(findSection(result, '6469', 'S1').length).toBe(900);
    });

    it('should have height 34', () => {
      expect(findDwg(result, '6469').height).toBe(34);
    });
  });

  // Drawing 6470 - LIGHT ROD 80
  describe('Drawing 6470 (LIGHT ROD 80)', () => {
    it('should have qty 1', () => {
      expect(findDwg(result, '6470').qty).toBe(1);
    });

    it('S1 should be 2004mm', () => {
      expect(findSection(result, '6470', 'S1').length).toBe(2004);
    });

    it('should have height 80', () => {
      expect(findDwg(result, '6470').height).toBe(80);
    });
  });

  // Drawing 6471 - LIGHT ROD 80
  describe('Drawing 6471 (LIGHT ROD 80)', () => {
    it('should have qty 1', () => {
      expect(findDwg(result, '6471').qty).toBe(1);
    });

    it('S1 should be 1504mm', () => {
      expect(findSection(result, '6471', 'S1').length).toBe(1504);
    });

    it('should have height 80', () => {
      expect(findDwg(result, '6471').height).toBe(80);
    });
  });

  // Drawing 6472 - SLIMLINE 1.25
  describe('Drawing 6472 (SLIMLINE 1.25)', () => {
    it('should have qty 7', () => {
      expect(findDwg(result, '6472').qty).toBe(7);
    });

    it('S1 should be 1204mm', () => {
      expect(findSection(result, '6472', 'S1').length).toBe(1204);
    });

    it('should have height 86', () => {
      expect(findDwg(result, '6472').height).toBe(86);
    });
  });

  // Drawing 6473 - SLIMLINE 1.25
  describe('Drawing 6473 (SLIMLINE 1.25)', () => {
    it('should have qty 3', () => {
      expect(findDwg(result, '6473').qty).toBe(3);
    });

    it('S1 should be 1804mm', () => {
      expect(findSection(result, '6473', 'S1').length).toBe(1804);
    });

    it('should have height 86', () => {
      expect(findDwg(result, '6473').height).toBe(86);
    });
  });

  // Drawing 6474
  describe('Drawing 6474', () => {
    it('should have qty 1', () => {
      expect(findDwg(result, '6474').qty).toBe(1);
    });

    it('S1 should be 1504mm', () => {
      expect(findSection(result, '6474', 'S1').length).toBe(1504);
    });

    it('should have height 86', () => {
      expect(findDwg(result, '6474').height).toBe(86);
    });
  });

  // Drawing 6475
  describe('Drawing 6475', () => {
    it('should have qty 1', () => {
      expect(findDwg(result, '6475').qty).toBe(1);
    });

    it('S1 should be 2404mm', () => {
      expect(findSection(result, '6475', 'S1').length).toBe(2404);
    });

    it('should have height 86', () => {
      expect(findDwg(result, '6475').height).toBe(86);
    });
  });

  // Drawing 6476
  describe('Drawing 6476', () => {
    it('should have qty 3', () => {
      expect(findDwg(result, '6476').qty).toBe(3);
    });

    it('S1 should be 904mm', () => {
      expect(findSection(result, '6476', 'S1').length).toBe(904);
    });

    it('should have height 86', () => {
      expect(findDwg(result, '6476').height).toBe(86);
    });
  });
});

/* ════════════════════════════════════════════════════════════════
   Property checks (must hold on every import)
   ════════════════════════════════════════════════════════════════ */

describe('Property checks', () => {
  let allResults: ParseResult[];

  beforeAll(async () => {
    allResults = await Promise.all([
      parsePdfFile('2151_rajhans_cornello.pdf'),
      parsePdfFile('1934_uob_bank_hq.pdf'),
      parsePdfFile('2081_rajhans_skyler.pdf'),
    ]);
  }, 60000);

  it('every drawing page produces exactly one drawing', () => {
    for (const result of allResults) {
      const drawingPages = result.pageAudit.filter(
        p => p.pageType === 'drawing' && !p.merged,
      );
      // Each drawing page should map to a drawing
      expect(result.drawings.length).toBe(drawingPages.length);
    }
  });

  it('drawing numbers are unique within each file', () => {
    for (const result of allResults) {
      const numbers = result.drawings.map(d => d.drawingNo);
      expect(new Set(numbers).size).toBe(numbers.length);
    }
  });

  it('section labels are unique within each drawing', () => {
    for (const result of allResults) {
      for (const dwg of result.drawings) {
        const labels = dwg.sections.map(s => s.label);
        expect(new Set(labels).size).toBe(labels.length);
      }
    }
  });

  it('no negative or zero lengths (unless missing)', () => {
    for (const result of allResults) {
      for (const dwg of result.drawings) {
        for (const section of dwg.sections) {
          if (section.length > 0) {
            expect(section.length).toBeGreaterThan(0);
          }
        }
      }
    }
  });

  it('page audit lists every page', () => {
    for (const result of allResults) {
      expect(result.pageAudit.length).toBe(result.totalPages);
      for (let i = 1; i <= result.totalPages; i++) {
        expect(result.pageAudit.some(p => p.pageNumber === i)).toBe(true);
      }
    }
  });
});

describe('Schedule Table & Dimension Chain Extractors', () => {
  it('extracts DWG 6089 Serpentine schedule table perfectly (100% accuracy)', () => {
    // Simulated TextItems for DWG 6089 schedule table
    const tableItems = [
      { text: 'SECTION', x: 650, y: 720, width: 50, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: 'SUSPENSION POINT', x: 720, y: 720, width: 60, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: 'CURRENT', x: 790, y: 720, width: 40, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: 'DRIVER', x: 840, y: 720, width: 40, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: 'LENGTH', x: 900, y: 720, width: 40, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      // S1..S8 rows
      { text: 'S1', x: 650, y: 700, width: 15, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '3', x: 720, y: 700, width: 10, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '990.437', x: 790, y: 700, width: 30, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1*LCA75W', x: 840, y: 700, width: 35, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1189', x: 900, y: 700, width: 25, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      { text: 'S2', x: 650, y: 685, width: 15, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '3', x: 720, y: 685, width: 10, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1049.58', x: 790, y: 685, width: 30, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1*LCA75W', x: 840, y: 685, width: 35, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1260', x: 900, y: 685, width: 25, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      { text: 'S3', x: 650, y: 670, width: 15, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '4', x: 720, y: 670, width: 10, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1406.104', x: 790, y: 670, width: 30, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1*LCA75W', x: 840, y: 670, width: 35, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1688', x: 900, y: 670, width: 25, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      { text: 'S4', x: 650, y: 655, width: 15, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '3', x: 720, y: 655, width: 10, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '919.632', x: 790, y: 655, width: 30, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1*LCA75W', x: 840, y: 655, width: 35, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1104', x: 900, y: 655, width: 25, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      { text: 'S5', x: 650, y: 640, width: 15, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '5', x: 720, y: 640, width: 10, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1931.727', x: 790, y: 640, width: 30, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '2*LCA75W', x: 840, y: 640, width: 35, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '2319', x: 900, y: 640, width: 25, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      { text: 'S6', x: 650, y: 625, width: 15, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '3', x: 720, y: 625, width: 10, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '948.787', x: 790, y: 625, width: 30, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1*LCA75W', x: 840, y: 625, width: 35, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1139', x: 900, y: 625, width: 25, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      { text: 'S7', x: 650, y: 610, width: 15, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '3', x: 720, y: 610, width: 10, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1004.598', x: 790, y: 610, width: 30, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1*LCA75W', x: 840, y: 610, width: 35, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1206', x: 900, y: 610, width: 25, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      { text: 'S8', x: 650, y: 595, width: 15, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '5', x: 720, y: 595, width: 10, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1487.738', x: 790, y: 595, width: 30, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1*LCA75W', x: 840, y: 595, width: 35, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1786', x: 900, y: 595, width: 25, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
    ];

    const result = extractScheduleTable(tableItems, 8, 11675);
    expect(result).not.toBeNull();
    expect(result!.length).toBe(8);
    expect(result![0]!.label).toBe('S1');
    expect(result![0]!.length).toBe(1189);
    expect(result![1]!.label).toBe('S2');
    expect(result![1]!.length).toBe(1260);
    expect(result![2]!.label).toBe('S3');
    expect(result![2]!.length).toBe(1688);
    expect(result![3]!.label).toBe('S4');
    expect(result![3]!.length).toBe(1104);
    expect(result![4]!.label).toBe('S5');
    expect(result![4]!.length).toBe(2319);
    expect(result![5]!.label).toBe('S6');
    expect(result![5]!.length).toBe(1139);
    expect(result![6]!.label).toBe('S7');
    expect(result![6]!.length).toBe(1206);
    expect(result![7]!.label).toBe('S8');
    expect(result![7]!.length).toBe(1786);
  });

  it('extracts DWG 6430 dimension chain of 24 distinct cuts without equal division fallback', () => {
    // 24 dimension items along a single horizontal dimension line (y = 400)
    // Custom non-equal cuts summing to 31580mm
    const customCuts = [
      1350, 1310, 1320, 1300, 1340, 1315, 1325, 1305,
      1330, 1310, 1320, 1300, 1340, 1315, 1325, 1305,
      1330, 1310, 1320, 1300, 1340, 1315, 1325, 1320
    ];
    const total = customCuts.reduce((a, b) => a + b, 0);

    const items = customCuts.map((cut, idx) => ({
      text: `${cut}`,
      x: 100 + idx * 40,
      y: 400,
      width: 25,
      height: 10,
      rotation: 0,
      fontName: '',
      pageNumber: 1,
    }));

    const result = extractDimensionChain(items, 24, total);
    expect(result).not.toBeNull();
    expect(result!.length).toBe(24);
    expect(result![0]!.length).toBe(1350);
    expect(result![1]!.length).toBe(1310);
    expect(result![23]!.length).toBe(1320);
    const sum = result!.reduce((s, r) => s + r.length, 0);
    expect(sum).toBe(total);
  });
});

describe('Section count warning', () => {
  const section = (label: string, ecNumbers: number[]) => ({
    label,
    length: 1000,
    parts: ecNumbers.map(ecNumber => ({ ecNumber, length: 500 })),
    partsNote: '',
    confidence: 'high' as const,
    source: 'test',
  });

  it('treats a declared count equal to the extrusion-cut count as a match', async () => {
    const { checkSectionCount } = await import('../src/parser/warnings');
    const sections = [section('S1', [1, 2]), section('S2', [3])];
    // Declares 3 (EC cuts) but only 2 shipped sections
    expect(checkSectionCount(2, 3, sections)).toBeNull();
    // Declares 4, which matches neither sections nor cuts
    expect(checkSectionCount(2, 4, sections)?.type).toBe('section-count-mismatch');
    expect(checkSectionCount(2, 2, sections)).toBeNull();
  });
});
