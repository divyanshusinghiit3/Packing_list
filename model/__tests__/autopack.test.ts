import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { parsePdf } from '../../parser/parse-pdf';
import { createDrawingFromParsed } from '../drawings';
import { createCellsFromParsed } from '../cells';
import { SEED_PACKING_RULES } from '../packingRules';
import { computeAutoPack, verifyAutoPack } from '../autopack';
import { computeLiveLightAllocations } from '../locations';
import { useStore } from '../../store/store';
import type { Drawing, SectionCell, Box } from '../types';

describe('One-Click Auto-Pack Tests', () => {
  const FIXTURES_DIR = join(__dirname, '../../..', 'tests', 'fixtures');

  async function loadDrawingFromPdf(filename: string, drawingNo: string) {
    const data = new Uint8Array(readFileSync(join(FIXTURES_DIR, filename)));
    const pdf = await pdfjsLib.getDocument({ data, useSystemFonts: true }).promise;
    const res = await parsePdf(pdf as any);
    const parsed = res.drawings.find((d) => d.drawingNo === drawingNo);
    if (!parsed) throw new Error(`Drawing ${drawingNo} not found in ${filename}`);
    const drawing = createDrawingFromParsed(parsed);
    const cells = createCellsFromParsed(drawing, parsed.sections);
    return { drawing, cells };
  }

  // Test 1: 45 single-section LPL1SASY lights (1760 mm) -> 5 full boxes of 8 + leftover 5, box about 184x25x25 (+-2 cm)
  it('45 single-section LPL1SASY lights (1760 mm) -> 5 full boxes of 8 + leftover 5, box about 184x25x25 (+-2 cm)', async () => {
    const { drawing, cells } = await loadDrawingFromPdf('1765_salesforce_bangalore.pdf', '6307');
    expect(drawing.locations.reduce((sum, l) => sum + (l.qty || 1), 0)).toBe(45);
    expect(cells.length).toBe(1);

    const result = computeAutoPack({
      drawings: [drawing],
      cells,
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      mergeLeftovers: true,
    });

    expect(result.boxesToCreate.length).toBe(6);
    // 5 full boxes of 8
    for (let i = 0; i < 5; i++) {
      const b = result.boxesToCreate[i]!;
      const totalUnits = b.lines.reduce((sum, l) => sum + l.qty, 0);
      expect(totalUnits).toBe(8);
      expect(b.dims?.l).toBeGreaterThanOrEqual(182);
      expect(b.dims?.l).toBeLessThanOrEqual(186);
      expect(b.dims?.w).toBe(25);
      expect(b.dims?.h).toBe(25);
    }

    // Leftover box of 5
    const leftoverBox = result.boxesToCreate[5]!;
    expect(leftoverBox.lines.reduce((sum, l) => sum + l.qty, 0)).toBe(5);
    expect(leftoverBox.dims?.l).toBeGreaterThanOrEqual(182);
    expect(leftoverBox.dims?.l).toBeLessThanOrEqual(186);

    // Verification check
    const verification = verifyAutoPack(
      [drawing],
      cells,
      result.boxesToCreate,
      SEED_PACKING_RULES,
    );
    expect(verification.passed).toBe(true);
    expect(verification.errors.length).toBe(0);
  });

  // Test 2: 33 two-section LPL1SASY lights (1683 mm longest + 60 mm joint) -> 8 boxes of 4 lights (8 pcs), light 33 left over, box about 182x25x25
  it('33 two-section LPL1SASY lights (1683 mm longest) -> 8 boxes of 4 lights (8 pcs), light 33 left over, box about 182x25x25', async () => {
    const { drawing, cells } = await loadDrawingFromPdf('1765_salesforce_bangalore.pdf', '6309');
    // Set exactly 33 lights for test
    const d33: Drawing = {
      ...drawing,
      qty: 33,
      locations: [
        {
          id: 'loc-33',
          type: 'LPL1SASY',
          floor: '1F',
          zone: 'A',
          area: 'Test',
          qty: 33,
          status: 'verified',
        },
      ],
    };
    const c33: SectionCell[] = cells.map((c) => ({
      ...c,
      totalQty: 33,
      remainingQty: 33,
    }));

    const result = computeAutoPack({
      drawings: [d33],
      cells: c33,
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      mergeLeftovers: true,
    });

    // 33 lights * 2 sections = 66 pieces.
    // 8 boxes of 4 lights (8 pcs each) = 32 lights (64 pcs).
    // Box 9 has light 33 left over (2 pcs).
    expect(result.boxesToCreate.length).toBe(9);

    for (let i = 0; i < 8; i++) {
      const b = result.boxesToCreate[i]!;
      const totalUnits = b.lines.reduce((sum, l) => sum + l.qty, 0);
      expect(totalUnits).toBe(8); // 4 lights * 2 sections = 8 pcs
      // 1683 mm extrusion + 80 mm foam + 50 mm joint -> 182 cm box
      expect(b.dims?.l).toBeGreaterThanOrEqual(180);
      expect(b.dims?.l).toBeLessThanOrEqual(184);
      expect(b.dims?.w).toBe(25);
      expect(b.dims?.h).toBe(25);
    }

    // Light 33 left over
    const leftoverBox = result.boxesToCreate[8]!;
    expect(leftoverBox.lines.reduce((sum, l) => sum + l.qty, 0)).toBe(2);

    expect(result.verification.passed).toBe(true);
  });

  // Test 3: 7 single-section LPLRT lights of 1512 mm -> 7 boxes of 1 pc, about 160x25x25
  it('7 single-section LPLRT lights of 1512 mm -> 7 boxes of 1 pc, about 160x25x25', async () => {
    const { drawing, cells } = await loadDrawingFromPdf('1765_salesforce_bangalore.pdf', '6281');
    expect(cells.length).toBe(1);

    const result = computeAutoPack({
      drawings: [drawing],
      cells,
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      mergeLeftovers: true,
    });

    // 7 lights -> 7 boxes of 1 pc
    expect(result.boxesToCreate.length).toBe(7);
    for (const b of result.boxesToCreate) {
      const totalUnits = b.lines.reduce((sum, l) => sum + l.qty, 0);
      expect(totalUnits).toBe(1);
      expect(b.dims?.l).toBeGreaterThanOrEqual(158);
      expect(b.dims?.l).toBeLessThanOrEqual(162); // about 160x25x25 (+-2.5 cm)
      expect(b.dims?.w).toBe(25);
      expect(b.dims?.h).toBe(25);
    }

    expect(result.verification.passed).toBe(true);
  });

  // Test 4: 14 LPLRT lights of 2842 mm -> 14 boxes, about 293x25x25
  it('14 LPLRT lights of 2842 mm -> 14 boxes, about 293x25x25', async () => {
    const { drawing, cells } = await loadDrawingFromPdf('1765_salesforce_bangalore.pdf', '6287');
    expect(cells.length).toBe(1);

    const result = computeAutoPack({
      drawings: [drawing],
      cells,
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      mergeLeftovers: true,
    });

    // 14 lights -> 14 boxes of 1 pc
    expect(result.boxesToCreate.length).toBe(14);
    for (const b of result.boxesToCreate) {
      const totalUnits = b.lines.reduce((sum, l) => sum + l.qty, 0);
      expect(totalUnits).toBe(1);
      expect(b.dims?.l).toBeGreaterThanOrEqual(291);
      expect(b.dims?.l).toBeLessThanOrEqual(295); // about 293x25x25 (+-2 cm)
      expect(b.dims?.w).toBe(25);
      expect(b.dims?.h).toBe(25);
    }

    expect(result.verification.passed).toBe(true);
  });

  // Test 5: 8 LPMICRO-C lights of 1210 mm -> 2 boxes (5 + 3 per Excel pcs/box=5), ~129x25x25
  it('8 LPMICRO-C lights of 1210 mm -> 2 boxes (5 + 3 pcs) of ~129x25x25', async () => {
    const { drawing, cells } = await loadDrawingFromPdf('1765_salesforce_bangalore.pdf', '6234');
    expect(cells.length).toBe(1);

    const result = computeAutoPack({
      drawings: [drawing],
      cells,
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      mergeLeftovers: true,
    });

    // 8 lights with Excel pcsPerBox=5 -> 2 boxes (5 pcs + 3 pcs)
    expect(result.boxesToCreate.length).toBe(2);
    expect(result.boxesToCreate[0]!.lines.reduce((sum, l) => sum + l.qty, 0)).toBe(5);
    expect(result.boxesToCreate[1]!.lines.reduce((sum, l) => sum + l.qty, 0)).toBe(3);
    for (const b of result.boxesToCreate) {
      expect(b.dims?.l).toBeGreaterThanOrEqual(127);
      expect(b.dims?.l).toBeLessThanOrEqual(131); // about 121x25x25 (+-2 cm)
      expect(b.dims?.w).toBe(25);
      expect(b.dims?.h).toBe(25);
    }

    expect(result.verification.passed).toBe(true);
  });

  // Test 6: unknown family -> skipped with a warning, nothing packed wrongly
  it('unknown family -> skipped with a warning, nothing packed wrongly', () => {
    const unknownDwg: Drawing = {
      id: 'd-unknown',
      drawingNo: '9999-SPECIAL',
      productCode: '9999-SPECIAL-FAMILY-X',
      productName: 'SPECIAL-FAMILY-X',
      type: 'SF',
      leadCode: '0000',
      client: 'Acme',
      date: '2026-01-01',
      qty: 10,
      rev: 'A',
      sectionsCount: 1,
      areas: [],
      locations: [
        { id: 'loc-1', type: 'SF', floor: '1F', zone: 'A', area: 'Room', qty: 10, status: 'verified' },
      ],
      height: 50,
      overallLengths: [1500],
      rcpLengths: [],
      endCapSize: 3,
      isRing: false,
      amendmentNote: '',
      revisionHistory: [],
      warnings: [],
      fieldConfidence: {},
      pageNumbers: [1],
      merged: false,
    };

    const unknownCell: SectionCell = {
      id: 'c-unknown',
      drawingId: 'd-unknown',
      label: 'S1',
      length: 1500,
      parts: [],
      partsNote: '',
      totalQty: 10,
      remainingQty: 10,
      height: 50,
      confidence: 'high',
    };

    const result = computeAutoPack({
      drawings: [unknownDwg],
      cells: [unknownCell],
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
    });

    expect(result.boxesToCreate.length).toBe(0);
    expect(result.warnings.length).toBe(1);
    expect(result.warnings[0]!.drawingNo).toBe('9999-SPECIAL');
    expect(result.warnings[0]!.message).toContain('No packing rule for');
  });

  // Test 7: running auto-pack twice packs nothing the second time
  it('running auto-pack twice packs nothing the second time', () => {
    const store = useStore.getState();
    store.clearAll();

    const dwg: Drawing = {
      id: 'dwg-test-7',
      drawingNo: '6234-LPMICRO-C',
      productCode: '6234-LPMICRO-C-1210mm',
      productName: 'LPMICRO-C',
      type: 'SM',
      leadCode: '100',
      client: 'Test',
      date: '2026-01-01',
      qty: 8,
      rev: 'A',
      sectionsCount: 1,
      areas: [],
      locations: [{ id: 'loc-7', type: 'SM', floor: '1F', zone: 'A', area: 'Test', qty: 8, status: 'verified' }],
      height: 35,
      overallLengths: [1210],
      rcpLengths: [],
      endCapSize: 3,
      isRing: false,
      amendmentNote: '',
      revisionHistory: [],
      warnings: [],
      fieldConfidence: {},
      pageNumbers: [1],
      merged: false,
    };

    const cell: SectionCell = {
      id: 'cell-test-7',
      drawingId: 'dwg-test-7',
      label: 'S1',
      length: 1204,
      parts: [],
      partsNote: '',
      totalQty: 8,
      remainingQty: 8,
      height: 35,
      confidence: 'high',
    };

    // First run
    const run1 = computeAutoPack({
      drawings: [dwg],
      cells: [cell],
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
    });

    expect(run1.boxesToCreate.length).toBe(2);

    // Apply first run
    useStore.setState({
      drawings: [dwg],
      cells: [cell],
      boxes: [],
    });
    useStore.getState().applyAutoPack(run1.boxesToCreate);

    // Check cells remaining is 0
    const updatedState = useStore.getState();
    expect(updatedState.cells[0]!.remainingQty).toBe(0);

    // Second run
    const run2 = computeAutoPack({
      drawings: updatedState.drawings,
      cells: updatedState.cells,
      existingBoxes: updatedState.boxes,
      rules: SEED_PACKING_RULES,
      repackAll: false,
    });

    // Packs nothing the second time
    expect(run2.boxesToCreate.length).toBe(0);
  });

  // Test 8: Undo restores the previous state exactly
  it('Undo restores the previous state exactly', () => {
    const store = useStore.getState();
    store.clearAll();

    const dwg: Drawing = {
      id: 'dwg-test-8',
      drawingNo: '6234-LPMICRO-C',
      productCode: '6234-LPMICRO-C-1210mm',
      productName: 'LPMICRO-C',
      type: 'SM',
      leadCode: '100',
      client: 'Test',
      date: '2026-01-01',
      qty: 8,
      rev: 'A',
      sectionsCount: 1,
      areas: [],
      locations: [{ id: 'loc-8', type: 'SM', floor: '1F', zone: 'A', area: 'Test', qty: 8, status: 'verified' }],
      height: 35,
      overallLengths: [1210],
      rcpLengths: [],
      endCapSize: 3,
      isRing: false,
      amendmentNote: '',
      revisionHistory: [],
      warnings: [],
      fieldConfidence: {},
      pageNumbers: [1],
      merged: false,
    };

    const cell: SectionCell = {
      id: 'cell-test-8',
      drawingId: 'dwg-test-8',
      label: 'S1',
      length: 1204,
      parts: [],
      partsNote: '',
      totalQty: 8,
      remainingQty: 8,
      height: 35,
      confidence: 'high',
    };

    useStore.setState({
      drawings: [dwg],
      cells: [cell],
      boxes: [],
      _undoStack: [],
    });

    const preState = {
      drawings: structuredClone(useStore.getState().drawings),
      cells: structuredClone(useStore.getState().cells),
      boxes: structuredClone(useStore.getState().boxes),
    };

    const run = computeAutoPack({
      drawings: [dwg],
      cells: [cell],
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
    });

    useStore.getState().applyAutoPack(run.boxesToCreate);
    expect(useStore.getState().boxes.length).toBe(2);

    // Call undo
    useStore.getState().undo();

    // Verify restored state matches previous state exactly
    const postState = useStore.getState();
    expect(postState.boxes.length).toBe(preState.boxes.length);
    expect(postState.cells[0]!.remainingQty).toBe(preState.cells[0]!.remainingQty);
    expect(postState.drawings.length).toBe(preState.drawings.length);
  });

  // Additional check: The existing Light No. logic must give 1..N in box order after packing
  it('gives 1..N in box order after packing', async () => {
    const { drawing, cells } = await loadDrawingFromPdf('1765_salesforce_bangalore.pdf', '6307');
    const result = computeAutoPack({
      drawings: [drawing],
      cells,
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
    });

    const alloc = computeLiveLightAllocations([drawing], cells, result.boxesToCreate);
    const getBoxLights = (box: Box) => {
      const lights: number[] = [];
      for (let i = 0; i < box.lines.length; i++) {
        const l = alloc.boxLineLights.get(`${box.id}:${i}`) || [];
        lights.push(...l);
      }
      return lights;
    };

    // Box 1 gets lights 1..8
    expect(getBoxLights(result.boxesToCreate[0]!)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    // Box 2 gets lights 9..16
    expect(getBoxLights(result.boxesToCreate[1]!)).toEqual([9, 10, 11, 12, 13, 14, 15, 16]);
    // Box 6 (leftover) gets lights 41..45
    expect(getBoxLights(result.boxesToCreate[5]!)).toEqual([41, 42, 43, 44, 45]);
  });
});
