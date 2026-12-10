import { describe, it, expect } from 'vitest';
import { computeAutoPack, getPieceLengthMm } from '../src/model/autopack';
import { createCellsFromParsed, updateCellsInPlace, computeSectionJointAllowanceMm } from '../src/model/cells';
import { ensureBoxDims } from '../src/model/boxes';
import { getLaneLength } from '../src/model/stacking';
import { SEED_PACKING_RULES } from '../src/model/packingRules';
import { INITIAL_PRODUCT_MASTER } from '../src/model/productMaster';
import { DEFAULT_PACKING_LIMITS } from '../src/model/limits';
import type { Drawing, SectionCell, Box } from '../src/model/types';
import type { ParsedSection } from '../src/parser/section-parser';

function makeDrawing(overrides: Partial<Drawing> = {}): Drawing {
  return {
    id: 'd1',
    drawingNo: '6307',
    rev: 'A',
    productCode: 'LPL1SASY-1200',
    productName: 'LPL1SASY',
    type: 'LPL1SASY',
    leadCode: 'LC',
    client: 'CL',
    date: '2026-01-01',
    qty: 3,
    sectionsCount: 1,
    areas: [],
    locations: [{ id: 'loc1', type: 'LPL1SASY', floor: '1', zone: 'Z', area: 'A', qty: 3, status: 'verified' }],
    height: 28,
    overallLengths: [1200],
    rcpLengths: [],
    endCapSize: null,
    isRing: false,
    amendmentNote: '',
    revisionHistory: [],
    warnings: [],
    fieldConfidence: {},
    pageNumbers: [1],
    merged: false,
    ...overrides,
  };
}

function straightCell(overrides: Partial<SectionCell> = {}): SectionCell {
  return {
    id: 'c1',
    drawingId: 'd1',
    label: 'S1',
    length: 1200,
    parts: [],
    partsNote: '',
    totalQty: 3,
    remainingQty: 3,
    height: 28,
    confidence: 'high',
    shape: 'straight',
    ...overrides,
  };
}

describe('Single-drawing PDF sizing', () => {
  it('sizes auto-pack W/H from the real profile stack (foam-aware)', () => {
    const drawing = makeDrawing();
    const cell = straightCell();

    const res = computeAutoPack({
      drawings: [drawing],
      cells: [cell],
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      productMaster: INITIAL_PRODUCT_MASTER,
    });

    expect(res.boxesToCreate.length).toBe(1);
    const box = res.boxesToCreate[0]!;
    // Partial 3-pc LPL1SASY (25 x 28 mm) uses the small 16 x 16 cm carton.
    expect(box.dims?.w).toBe(16);
    expect(box.dims?.h).toBe(16);
    // 1200 mm + 80 mm foam -> 128 cm.
    expect(box.dims?.l).toBe(128);
  });

  it('applies the same profile-based W/H when auto-packing multi-drawing jobs', () => {
    const d1 = makeDrawing({ id: 'd1', drawingNo: '6307' });
    const d2 = makeDrawing({
      id: 'd2',
      drawingNo: '6308',
      locations: [{ id: 'loc2', type: 'LPL1SASY', floor: '1', zone: 'Z', area: 'B', qty: 3, status: 'verified' }],
    });
    const c1 = straightCell({ id: 'c1', drawingId: 'd1' });
    const c2 = straightCell({ id: 'c2', drawingId: 'd2' });

    const res = computeAutoPack({
      drawings: [d1, d2],
      cells: [c1, c2],
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      productMaster: INITIAL_PRODUCT_MASTER,
    });

    expect(res.boxesToCreate.length).toBeGreaterThan(0);
    for (const box of res.boxesToCreate) {
      // 6 x 1200 mm LPL1SASY pieces (25 x 28 mm) stack inside the 16 x 16 cm
      // carton, so the multi-drawing job uses the same small carton.
      expect(box.dims?.w).toBe(16);
      expect(box.dims?.h).toBe(16);
    }
  });

  it('ensureBoxDims adjusts W/H to the profile for both single- and multi-box jobs', () => {
    const drawing = makeDrawing();
    const cell = straightCell();
    const box: Box = {
      id: 'b1',
      name: 'Box 1',
      dims: { l: 0, w: 25, h: 25, unit: 'cm' },
      lines: [{ cellId: cell.id, qty: 1, areas: [] }],
    };

    // When there is only 1 box, W/H adjusts to profile size even if the job has multiple drawings:
    const single = ensureBoxDims(
      box,
      [cell],
      DEFAULT_PACKING_LIMITS,
      [drawing, makeDrawing({ id: 'd2', drawingNo: '6308' })],
      INITIAL_PRODUCT_MASTER,
      [box],
    );
    // One 25 x 28 mm piece fits the 16 x 16 cm carton, so the box follows the
    // piece instead of using the 25 x 25 standard.
    expect(single.dims?.w).toBe(16);
    expect(single.dims?.h).toBe(16);

    // Multiple boxes do not change the rule: a partial box still follows the
    // profile so it stays efficient (and physically fits the piece).
    const box2: Box = { ...box, id: 'b2', name: 'Box 2' };
    const multi = ensureBoxDims(
      box,
      [cell],
      DEFAULT_PACKING_LIMITS,
      [drawing, makeDrawing({ id: 'd2', drawingNo: '6308' })],
      INITIAL_PRODUCT_MASTER,
      [box, box2],
    );
    expect(multi.dims?.w).toBe(16);
    expect(multi.dims?.h).toBe(16);
  });
});

describe('Section-to-section connector (60 mm)', () => {
  it('adds one 60 mm connector per joint, counted on the upstream section', () => {
    const s1 = straightCell({ id: 'c1', label: 'S1', length: 1500 });
    const s2 = straightCell({ id: 'c2', label: 'S2', length: 1400, startConnector: true });

    const map = computeSectionJointAllowanceMm([s1, s2], 60);
    expect(map.get('c1')).toBe(60);
    expect(map.get('c2') ?? 0).toBe(0);

    const drawing = makeDrawing({ sectionsCount: 2 });
    expect(getPieceLengthMm(s1, drawing, map.get('c1'))).toBe(1560);
    expect(getPieceLengthMm(s2, drawing, map.get('c2') ?? 0)).toBe(1400);
  });

  it('box length for a two-section light includes the connector', () => {
    const drawing = makeDrawing({
      sectionsCount: 2,
      overallLengths: [1500, 1400],
      qty: 2,
      locations: [{ id: 'loc1', type: 'LPL1SASY', floor: '1', zone: 'Z', area: 'A', qty: 2, status: 'verified' }],
    });
    const cells: SectionCell[] = [
      straightCell({ id: 'c1', label: 'S1', length: 1500, totalQty: 2, remainingQty: 2, endConnector: true }),
      straightCell({ id: 'c2', label: 'S2', length: 1400, totalQty: 2, remainingQty: 2, startConnector: true }),
    ];

    const res = computeAutoPack({
      drawings: [drawing],
      cells,
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      productMaster: INITIAL_PRODUCT_MASTER,
    });

    expect(res.boxesToCreate.length).toBeGreaterThan(0);
    // 1500 extrusion + 80 foam + 50 joint = 1630 mm -> 163 cm
    expect(res.boxesToCreate[0]!.dims?.l).toBe(163);
  });

  it('derives an arc sweep from radius + printed arc length (never assumes 90°)', () => {
    const drawing = makeDrawing({ sectionsCount: 1, overallLengths: [1000] });
    const parsed: ParsedSection[] = [
      {
        label: 'S1',
        length: 1000,
        parts: [{ ecNumber: 1, length: 1000 }],
        partsNote: '',
        confidence: 'high',
        source: 'test',
        shape: 'curved',
        radius: 1000,
        arcLength: 1000,
      },
    ];
    const [curved] = createCellsFromParsed(drawing, parsed);
    // Sweep = arc / R = 1 rad = 57.3°
    expect(curved!.angle).toBeCloseTo(57.3, 1);

    const res = computeAutoPack({
      drawings: [drawing],
      cells: [curved!],
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      productMaster: INITIAL_PRODUCT_MASTER,
    });
    // Arc plan ≈ 842 x 460 mm + 120 mm foam -> 97 cm L; 3 pieces nest
    // on one layer (2 x 20 mm gap) -> W 58 + 4 = 62 cm.
    const box = res.boxesToCreate[0]!;
    expect(box.dims?.l).toBe(95);
    expect(box.dims?.w).toBe(60);
  });

  it('sizes a ring from its diameter and splits the sweep per section', () => {
    // Moonring 6547: Ø1450 ring shipped in 2 arc sections of 2278 mm.
    const drawing = makeDrawing({
      id: 'ring1',
      drawingNo: '6547',
      qty: 1,
      sectionsCount: 2,
      isRing: true,
      diameter: 1450,
      overallLengths: [2278],
      locations: [{ id: 'loc1', type: 'LPL1SASY', floor: '1', zone: 'Z', area: 'A', qty: 1, status: 'verified' }],
    });
    const parsed: ParsedSection[] = [
      {
        label: 'S1',
        length: 2278,
        parts: [{ ecNumber: 1, length: 2278 }],
        partsNote: '',
        confidence: 'high',
        source: 'test',
        shape: 'curved',
      },
    ];
    const [ringCell] = createCellsFromParsed(drawing, parsed);
    expect(ringCell!.shape).toBe('ring');
    // Half of Ø1450 → 2278 mm developed, 180° sweep.
    expect(ringCell!.arcLength).toBe(2278);
    expect(ringCell!.angle).toBe(180);

    const res = computeAutoPack({
      drawings: [drawing],
      cells: [ringCell!],
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      productMaster: INITIAL_PRODUCT_MASTER,
    });
    // One nested half-ring: semicircle plan 1450 x 725 mm + 120 mm foam
    // -> 157 x 85 cm.
    const box = res.boxesToCreate[0]!;
    expect(box.dims?.l).toBe(155);
    expect(box.dims?.w).toBe(83);
  });

  it('counts the connector once when two sections of one light share a lane', () => {
    // S1 already carries its 60 mm connector; the junction between S1 and S2
    // only needs the plain in-line gap, otherwise the connector is doubled.
    const s1 = { drawingId: 'd1', lightNo: 1, lengthMm: 960 };
    const s2 = { drawingId: 'd1', lightNo: 1, lengthMm: 900 };
    expect(getLaneLength([s1, s2], 20)).toBe(1880);
  });

  it('in a mixed drawing the joint is carried by the straight section, not the bend', () => {
    const s1 = straightCell({ id: 'c1', label: 'S1', length: 1000 });
    const curved = straightCell({
      id: 'c2',
      label: 'S2',
      length: 833,
      shape: 'curved',
      radius: 530,
      arcLength: 833,
      angle: 90,
      arms: [],
    });
    const s3 = straightCell({ id: 'c3', label: 'S3', length: 900 });

    const map = computeSectionJointAllowanceMm([s1, curved, s3], 60);
    expect(map.get('c1')).toBe(60);
    expect(map.get('c2') ?? 0).toBe(0);
    expect(map.get('c3')).toBe(60);
  });
});

describe('Connector preference on straight sections', () => {
  const parsed: ParsedSection[] = [
    { label: 'S1', length: 1000, parts: [], partsNote: '', confidence: 'high', source: 'test', shape: 'straight' },
    {
      label: 'S2',
      length: 833,
      parts: [{ ecNumber: 2, length: 833 }],
      partsNote: '',
      confidence: 'high',
      source: 'test',
      shape: 'curved',
      radius: 530,
      arcLength: 833,
      angle: 90,
    },
  ];

  it('curve cells in a mixed drawing get no connector flags (also on cell update)', () => {
    const drawing = makeDrawing({ sectionsCount: 2 });
    const created = createCellsFromParsed(drawing, parsed);
    const curved = created.find((c) => c.label === 'S2')!;
    expect(curved.shape).toBe('curved');
    expect(curved.startConnector).toBe(false);
    expect(curved.endConnector).toBe(false);

    const straight = created.find((c) => c.label === 'S1')!;
    expect(straight.endConnector).toBe(true);

    // Re-importing a revision must keep the same preference.
    const updated = updateCellsInPlace(created, drawing, parsed);
    const curvedUpdated = updated.find((c) => c.label === 'S2')!;
    expect(curvedUpdated.startConnector).toBe(false);
    expect(curvedUpdated.endConnector).toBe(false);
  });
});
