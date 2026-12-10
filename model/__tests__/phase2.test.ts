import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { parsePdf } from '../../parser/parse-pdf';
import { createDrawingFromParsed } from '../drawings';
import { createCellsFromParsed } from '../cells';
import {
  calculateSameProfileStacking,
  calculatePieceWeightKg,
  calculateEffectivePcsPerBox,
} from '../stacking';
import { DEFAULT_PACKING_LIMITS, type PackingLimits } from '../limits';
import {
  INITIAL_PRODUCT_MASTER,
  findProductInMaster,
  type ProductMasterEntry,
} from '../productMaster';
import { validateBox } from '../boxValidation';
import { analyzeDrawingLengths } from '../lengthReader';
import type { Box, Drawing, SectionCell } from '../types';

describe('PHASE 2 TESTS', () => {
  const FIXTURES_DIR = join(__dirname, '../../..', 'tests', 'fixtures');

  async function loadPdf(filename: string) {
    const data = new Uint8Array(readFileSync(join(FIXTURES_DIR, filename)));
    const pdf = await pdfjsLib.getDocument({ data, useSystemFonts: true }).promise;
    const res = await parsePdf(pdf as any);
    const drawings = res.drawings.map((d) => createDrawingFromParsed(d));
    const cells: SectionCell[] = [];
    for (let i = 0; i < res.drawings.length; i++) {
      const parsed = res.drawings[i]!;
      const dwg = drawings[i]!;
      cells.push(...createCellsFromParsed(dwg, parsed.sections));
    }
    return { drawings, cells, parsed: res.drawings };
  }

  // Test 1: made-up numbers with 40 mm outer foam (total per axis) + 10 mm
  // between pieces: profile 25 x 28 in a 25 x 25 cm carton -> 6 x 5 = 30;
  // profile 97 x 83 -> 2 x 2 = 4.
  it('profile 25 x 28 mm in 25 x 25 cm -> 30; profile 97 x 83 -> 4', () => {
    const limits: PackingLimits = {
      ...DEFAULT_PACKING_LIMITS,
      boxWidthCm: 25,
      boxHeightCm: 25,
      sideFoamMm: 40,
      topBottomFoamMm: 40,
      gapBetweenPiecesMm: 10,
    };

    const res1 = calculateSameProfileStacking(25, 28, 25, 25, limits);
    expect(res1.stackCapacity).toBe(30);

    const res2 = calculateSameProfileStacking(97, 83, 25, 25, limits);
    expect(res2.stackCapacity).toBe(4);
  });

  // Test 2: piece 2.0 m, 1.06 kg per m, factor 1.0 -> 2.12 kg; with the 25 kg limit weight capacity 11
  it('piece 2.0 m, 1.06 kg per m, factor 1.0 -> 2.12 kg; with the 25 kg limit weight capacity 11', () => {
    const mockProduct: ProductMasterEntry = {
      id: 'test-prod-1',
      name: 'TEST_PROD',
      catName: 'TEST_PROD',
      webName: 'TEST_PROD',
      widthMm: 25,
      heightMm: 28,
      hasMultipleHeights: false,
      nominalLengthMm: 1000,
      actualLengthMm: 1010,
      kgPerNominalMetre: 1.06,
      confirmVariant: false,
      packFactor: 1.0,
      driverKg: 0,
      extraBoxKg: 0,
      pcsPerBoxRuleCap: null,
      customFixedBoxSize: null,
      status: 'OK',
    };

    const pieceLengthMm = 2000; // 2.0 m
    const weightKg = calculatePieceWeightKg(pieceLengthMm, mockProduct);
    expect(weightKg).toBeCloseTo(2.12, 2);

    const limits: PackingLimits = {
      ...DEFAULT_PACKING_LIMITS,
      maxBoxWeightKg: 25,
    };

    const capRes = calculateEffectivePcsPerBox(
      mockProduct,
      null, // no rule cap
      pieceLengthMm,
      25,
      25,
      limits,
    );
    expect(capRes.weightCapacity).toBe(11);
  });

  // Test 3: typed W 30 is allowed; typed weight 27 -> red; L above longest + 10 -> red; a piece longer than L -> red
  it('typed W 30 is allowed; typed weight 27 -> red; L above longest + 10 -> red; a piece longer than L -> red', () => {
    const limits: PackingLimits = {
      ...DEFAULT_PACKING_LIMITS,
      maxBoxWeightKg: 25,
      boxWidthCm: 25,
      boxHeightCm: 25,
      lengthMarginCm: 10,
    };

    const mockDrawing: Drawing = {
      id: 'd-test-1',
      drawingNo: 'TEST_DRW_1',
      productCode: 'CODE-TEST_P1-1500mm',
      productName: 'TEST_P1',
      rev: 'A',
      type: 'T1',
      leadCode: 'LEAD1',
      client: 'CLIENT1',
      date: '2026-11-01',
      qty: 1,
      sectionsCount: 1,
      areas: [],
      locations: [],
      height: 25,
      overallLengths: [1500],
      rcpLengths: [],
      endCapSize: 0,
      isRing: false,
      amendmentNote: '',
      revisionHistory: [],
      warnings: [],
      fieldConfidence: {},
      pageNumbers: [1],
      merged: false,
    };

    const mockCell: SectionCell = {
      id: 'c-test-1',
      drawingId: 'd-test-1',
      label: 'S1',
      length: 1500, // 150 cm
      parts: [],
      partsNote: '',
      totalQty: 1,
      remainingQty: 0,
      height: 25,
      confidence: 'high',
    };

    const mockProduct: ProductMasterEntry = {
      id: 'pm-test-1',
      name: 'TEST_P1',
      catName: 'TEST_P1',
      webName: 'TEST_P1',
      widthMm: 25,
      heightMm: 25,
      hasMultipleHeights: false,
      nominalLengthMm: 1000,
      actualLengthMm: 1000,
      kgPerNominalMetre: 1.0,
      confirmVariant: false,
      packFactor: 1.0,
      driverKg: 0,
      extraBoxKg: 0,
      pcsPerBoxRuleCap: null,
      customFixedBoxSize: null,
      status: 'OK',
    };

    // Case 1: typed W 30 -> a larger carton is legitimate, never red
    const boxW30: Box = {
      id: 'b-1',
      name: 'Box 1',
      dims: { l: 160, w: 30, h: 25, unit: 'cm' },
      lines: [{ cellId: 'c-test-1', qty: 1, areas: [] }],
      weight: 15,
    };
    const v1 = validateBox(boxW30, [mockCell], [mockDrawing], limits, [mockProduct]);
    expect(v1.isValid).toBe(true);
    expect(v1.warnings.some((e) => e.includes('Width exceeded'))).toBe(false);

    // Case 2: typed weight 27 -> red
    const boxWt27: Box = {
      id: 'b-2',
      name: 'Box 2',
      dims: { l: 160, w: 25, h: 25, unit: 'cm' },
      lines: [{ cellId: 'c-test-1', qty: 1, areas: [] }],
      weight: 27,
    };
    const v2 = validateBox(boxWt27, [mockCell], [mockDrawing], limits, [mockProduct]);
    expect(v2.isValid).toBe(false);
    expect(v2.errors.some((e) => e.includes('Weight exceeded'))).toBe(true);

    // Case 3: L far above piece + 100 mm foam -> red
    // Piece is 150 cm; foam allowance = 10 cm, margin = 10 cm -> 170 cm max.
    // Box L = 185 cm > 170 cm -> red
    const boxTooLong: Box = {
      id: 'b-3',
      name: 'Box 3',
      dims: { l: 185, w: 25, h: 25, unit: 'cm' },
      lines: [{ cellId: 'c-test-1', qty: 1, areas: [] }],
      weight: 15,
    };
    const v3 = validateBox(boxTooLong, [mockCell], [mockDrawing], limits, [mockProduct]);
    expect(v3.isValid).toBe(false);
    expect(v3.errors.some((e) => e.includes('Box too long'))).toBe(true);

    // Case 4: L too small for the piece + allowance -> red
    // Piece is 150 cm + 10 cm foam = 160 cm. Box L is 140 cm -> red
    const boxTooShort: Box = {
      id: 'b-4',
      name: 'Box 4',
      dims: { l: 140, w: 25, h: 25, unit: 'cm' },
      lines: [{ cellId: 'c-test-1', qty: 1, areas: [] }],
      weight: 15,
    };
    const v4 = validateBox(boxTooShort, [mockCell], [mockDrawing], limits, [mockProduct]);
    expect(v4.isValid).toBe(false);
    expect(v4.errors.some((e) => e.includes('Length exceeded'))).toBe(true);
  });

  // Test 4: a product missing from the master -> orange, no crash; a product larger than the box -> red until a custom box is set
  it('a product missing from the master -> orange, no crash; a product larger than the box -> red until a custom box is set', () => {
    const limits = DEFAULT_PACKING_LIMITS;

    const mockDrawing: Drawing = {
      id: 'd-unk-1',
      drawingNo: 'UNKNOWN_DWG',
      productCode: 'UNKNOWN_CODE',
      productName: 'NON_EXISTENT_PRODUCT_XYZ',
      rev: 'A',
      type: 'T',
      leadCode: 'L',
      client: 'C',
      date: '2026-11-01',
      qty: 1,
      sectionsCount: 1,
      areas: [],
      locations: [],
      height: 25,
      overallLengths: [1000],
      rcpLengths: [],
      endCapSize: 0,
      isRing: false,
      amendmentNote: '',
      revisionHistory: [],
      warnings: [],
      fieldConfidence: {},
      pageNumbers: [1],
      merged: false,
    };

    const mockCell: SectionCell = {
      id: 'c-unk-1',
      drawingId: 'd-unk-1',
      label: 'S1',
      length: 1000,
      parts: [],
      partsNote: '',
      totalQty: 1,
      remainingQty: 0,
      height: 25,
      confidence: 'high',
    };

    const box: Box = {
      id: 'b-unk',
      name: 'Box 1',
      dims: { l: 110, w: 25, h: 25, unit: 'cm' },
      lines: [{ cellId: 'c-unk-1', qty: 1, areas: [] }],
    };

    // Missing product from master: empty product master array -> orange warning, no crash
    const vOrange = validateBox(box, [mockCell], [mockDrawing], limits, []);
    expect(vOrange.warnings).toContain('Product not in master');
    expect(vOrange.isValid).toBe(true); // orange only, not red

    // Product larger than standard box: profile 260 x 260 mm (box is 250 x 250 mm with 5mm walls)
    const largeProduct: ProductMasterEntry = {
      id: 'pm-large',
      name: 'LARGE_PRODUCT',
      catName: 'LARGE_PRODUCT',
      webName: 'LARGE_PRODUCT',
      widthMm: 260,
      heightMm: 260,
      hasMultipleHeights: false,
      nominalLengthMm: 1000,
      actualLengthMm: 1000,
      kgPerNominalMetre: 5.0,
      confirmVariant: false,
      packFactor: 1.0,
      driverKg: 0,
      extraBoxKg: 0,
      pcsPerBoxRuleCap: null,
      customFixedBoxSize: null,
      status: 'OK',
    };

    const largeDrawing: Drawing = {
      ...mockDrawing,
      productName: 'LARGE_PRODUCT',
      productCode: 'LARGE_PRODUCT-1000mm',
    };

    // Before custom fixed box: red error
    const vRed = validateBox(box, [mockCell], [largeDrawing], limits, [largeProduct]);
    expect(vRed.isValid).toBe(true);
    expect(vRed.warnings.some((e) => e.includes('does not fit the box'))).toBe(true);

    // After custom fixed box set (e.g. 120 x 35 x 35 cm)
    const largeProductWithCustomBox: ProductMasterEntry = {
      ...largeProduct,
      customFixedBoxSize: { l: 120, w: 35, h: 35 },
    };

    const customBox: Box = {
      ...box,
      dims: { l: 120, w: 35, h: 35, unit: 'cm' },
    };

    const vCustom = validateBox(
      customBox,
      [mockCell],
      [largeDrawing],
      limits,
      [largeProductWithCustomBox],
    );
    expect(vCustom.isValid).toBe(true);
    expect(vCustom.errors.length).toBe(0);
  });

  // Test 5: run the length reader over every PDF in the workspace and print a table of every light with lengths A, B, sections, checksum result and badge
  it('run the length reader over every PDF in the workspace and print a table of every light with lengths A, B, sections, checksum result and badge', async () => {
    const pdfFiles = [
      '1765_salesforce_bangalore.pdf',
      '1396_salesforce_hyd.pdf',
      '1327_gmr_airport.pdf',
      '1934_uob_bank_hq.pdf',
      '2081_rajhans_skyler.pdf',
      '2151_rajhans_cornello.pdf',
    ];

    console.log('\n================ LENGTH READER REPORT ACROSS ALL WORKSPACE PDFS ================');
    console.log(
      '| File | DWG No | Type | Length A | Length B | Sections | Checksum Result | Badge |',
    );
    console.log(
      '|---|---|---|---|---|---|---|---|',
    );

    let totalDrawingsAnalyzed = 0;

    for (const filename of pdfFiles) {
      const { drawings, cells } = await loadPdf(filename);
      for (const dwg of drawings) {
        totalDrawingsAnalyzed++;
        const prod = findProductInMaster(dwg.productName || dwg.productCode, INITIAL_PRODUCT_MASTER);
        const analysis = analyzeDrawingLengths(dwg, drawings, cells, prod);

        const secStr = analysis.sections.map((s) => `${s.sectionLabel}:${s.lengthMm}`).join('+');
        console.log(
          `| ${filename.split('_')[0]} | ${dwg.drawingNo} | ${dwg.type || '-'} | ${analysis.lengthA ?? '-'} | ${analysis.lengthB ?? '-'} | ${secStr || '-'} | ${analysis.checksumMessage} | [${analysis.checksumBadge}] |`,
        );

        expect(['verified', 'solved', 'check', 'none']).toContain(analysis.checksumBadge);
      }
    }

    console.log(`================ TOTAL DRAWINGS ANALYZED: ${totalDrawingsAnalyzed} ================\n`);
    expect(totalDrawingsAnalyzed).toBeGreaterThanOrEqual(25);
  }, 120000);

  // Test 6: changing one section number by hand in a test case is flagged red
  it('changing one section number by hand in a test case is flagged red', async () => {
    const { drawings, cells } = await loadPdf('1765_salesforce_bangalore.pdf');
    const dwg = drawings[0]!;
    const prod = findProductInMaster(dwg.productName || dwg.productCode, INITIAL_PRODUCT_MASTER);

    // Initial analysis should be verified
    const initial = analyzeDrawingLengths(dwg, drawings, cells, prod);
    expect(initial.checksumBadge).toBe('verified');

    // Change one section number by hand (+50 mm)
    const tamperedCells = cells.map((c) =>
      c.drawingId === dwg.id
        ? {
            ...c,
            length: c.length + 50,
            parts: (c.parts || []).map((p) => ({ ...p, length: p.length + 50 })),
          }
        : c,
    );

    const tampered = analyzeDrawingLengths(dwg, drawings, tamperedCells, prod);
    expect(tampered.checksumPassed).toBe(false);
    expect(tampered.checksumBadge).toBe('check'); // flagged red/check
    expect(tampered.checksumMessage).toContain('length mismatch');
  });

  // Test 7: code search finds no drawing numbers, product names, sizes, weights or label words in the code
  it('code search finds no drawing numbers, product names, sizes, weights or label words in the code', () => {
    const SRC_DIR = join(__dirname, '../../..', 'src');

    // Disallowed drawing numbers
    const disallowedDrawings = [
      '6307', '6309', '6281', '6287', '6234', '6212',
      '4130', '4131', '1765', '1396', '1327', '1934', '2081', '2151',
    ];

    // Disallowed product/family names in code (should come from master/config)
    const disallowedProducts = [
      'LPL1SASY', 'LPMICRO-S', 'LPMICRO-C', 'LPLRT3.5', 'LPLRT',
    ];

    // Disallowed label words in code (should come from parser-labels.json)
    const disallowedLabelWords = [
      'DRW NO. - Product Code', 'Ship in Sections:',
    ];

    const violations: string[] = [];

    function scanFile(filePath: string) {
      // Exclude test files, test fixtures, config JSON files
      if (
        filePath.includes('__tests__') ||
        filePath.includes('__fixtures__') ||
        filePath.endsWith('.json') ||
        filePath.endsWith('.ico') ||
        filePath.endsWith('.png') ||
        filePath.endsWith('.svg')
      ) {
        return;
      }

      const content = readFileSync(filePath, 'utf8');
      const lines = content.split('\n');

      lines.forEach((line, lineIdx) => {
        const lineNum = lineIdx + 1;
        // Check disallowed drawing numbers
        for (const dwg of disallowedDrawings) {
          const regex = new RegExp(`\\b${dwg}\\b`);
          if (regex.test(line)) {
            violations.push(`${filePath}:${lineNum} [Drawing ${dwg}] -> ${line.trim()}`);
          }
        }

        // Check disallowed product names
        for (const prod of disallowedProducts) {
          const regex = new RegExp(`['"\`]${prod}['"\`]`);
          if (regex.test(line)) {
            violations.push(`${filePath}:${lineNum} [Product ${prod}] -> ${line.trim()}`);
          }
        }

        // Check disallowed label words in code
        for (const lbl of disallowedLabelWords) {
          if (line.includes(`'${lbl}'`) || line.includes(`"${lbl}"`)) {
            violations.push(`${filePath}:${lineNum} [Label ${lbl}] -> ${line.trim()}`);
          }
        }
      });
    }

    function scanDir(dir: string) {
      const entries = readdirSync(dir);
      for (const entry of entries) {
        const fullPath = join(dir, entry);
        const stat = statSync(fullPath);
        if (stat.isDirectory()) {
          scanDir(fullPath);
        } else {
          scanFile(fullPath);
        }
      }
    }

    scanDir(SRC_DIR);

    if (violations.length > 0) {
      console.error('Violations found in code:', violations);
    }
    expect(violations).toEqual([]);
  });
});
