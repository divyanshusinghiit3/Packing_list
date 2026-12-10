import { describe, it, expect } from 'vitest';
import {
  calculateLinearCrossSectionLanes,
  getLaneLength,
  packLinearUnitsIntoBoxes,
} from '../src/model/stacking';
import { DEFAULT_PACKING_LIMITS, type PackingLimits } from '../src/model/limits';
import {
  computeBentBoxDimensions,
  computeNestedLPlan,
} from '../src/model/bentGeometry';
import { validateBox } from '../src/model/boxValidation';
import type { Box, SectionCell, Drawing } from '../src/model/types';
import { computeAutoPack } from '../src/model/autopack';
import { SEED_PACKING_RULES } from '../src/model/packingRules';

describe('STACKING + BOX SIZE ENGINE TESTS', () => {
  // Test 1: lanes: profile 25 x 28 with foam 60 (total per axis), gap 40, limit 250 -> 9 lanes; 97 x 83 -> 1; 53 x 58 -> 4
  it('lanes: profile 25 x 28 with foam 60, gap 40, limit 250 -> 9 lanes; 97 x 83 -> 1; 53 x 58 -> 4', () => {
    const limits: PackingLimits = {
      ...DEFAULT_PACKING_LIMITS,
      boxWidthCm: 25,
      boxHeightCm: 25,
      sideFoamMm: 60,
      topBottomFoamMm: 60,
      gapBetweenPiecesMm: 40,
    };

    const res25x28 = calculateLinearCrossSectionLanes(25, 28, limits);
    expect(res25x28.totalLanes).toBe(9);

    const res97x83 = calculateLinearCrossSectionLanes(97, 83, limits);
    expect(res97x83.totalLanes).toBe(1);

    const res53x58 = calculateLinearCrossSectionLanes(53, 58, limits);
    expect(res53x58.totalLanes).toBe(4);
  });

  // Test 2: pieces 1200, 900, 900, 800, 700 -> two lanes [1200, 900] = 2120 and [900, 800, 700] = 2440 in one box; two 1200 pieces -> two separate lanes
  it('pieces 1200, 900, 900, 800, 700 -> two lanes [1200, 900] = 2120 and [900, 800, 700] = 2440 in one box; two 1200 pieces -> two separate lanes', () => {
    const limits: PackingLimits = {
      ...DEFAULT_PACKING_LIMITS,
      laneCapacityMm: 2600,
      inLineGapMm: 20,
      shortPieceThresholdMm: 1000,
      maxBoxWeightKg: 25,
    };

    const pieces = [1200, 900, 900, 800, 700];
    const units = pieces.map((len, idx) => ({
      pieces: [{ id: `p${idx}`, lengthMm: len, weightKg: 1 }],
      longestPieceMm: len,
      totalWeightKg: 1,
    }));

    // Pack into a box with K=2 or 4 lanes
    const packed = packLinearUnitsIntoBoxes(units, 2, 25, 28, false, limits, null);
    expect(packed.length).toBe(1); // All in one box

    const box = packed[0]!;
    expect(box.lanes.length).toBe(2);

    const lane1 = box.lanes[0]!;
    const lane2 = box.lanes[1]!;

    const lane1Lens = lane1.pieces.map((p) => p.lengthMm);
    const lane2Lens = lane2.pieces.map((p) => p.lengthMm);

    expect(lane1Lens).toEqual([1200, 900]);
    expect(getLaneLength(lane1.pieces, 20)).toBe(2120);

    expect(lane2Lens).toEqual([900, 800, 700]);
    expect(getLaneLength(lane2.pieces, 20)).toBe(2440);

    // Two 1200 pieces -> two separate lanes
    const unitsTwo1200 = [
      { pieces: [{ lengthMm: 1200, weightKg: 1 }], longestPieceMm: 1200, totalWeightKg: 1 },
      { pieces: [{ lengthMm: 1200, weightKg: 1 }], longestPieceMm: 1200, totalWeightKg: 1 },
    ];
    const packedTwo1200 = packLinearUnitsIntoBoxes(unitsTwo1200, 2, 25, 28, false, limits, null);
    expect(packedTwo1200[0]!.lanes.length).toBe(2);
    expect(packedTwo1200[0]!.lanes[0]!.pieces.length).toBe(1);
    expect(packedTwo1200[0]!.lanes[1]!.pieces.length).toBe(1);
  });

  // Test 3: L 90 deg arms 437 and 469, both connectors -> plan 587 x 619
  it('L 90 deg arms 437 and 469, both connectors -> plan 587 x 619', () => {
    const res = computeBentBoxDimensions({
      product: 'LPLR1CT',
      arms: [437, 469],
      angleDeg: 90,
      startConnector: true,
      endConnector: true,
    });

    const dims = [res.planLengthMm, res.planWidthMm].sort((a, b) => a - b);
    expect(dims).toEqual([587, 619]);
  });

  // Test 4: 75 deg between arms 1000 and 500, both connectors -> plan 1150 x 631 (the rotated rectangle is under 3% smaller, so the axis-aligned one is kept)
  it('75 deg between arms 1000 and 500, both connectors -> plan 1150 x 631', () => {
    const res = computeBentBoxDimensions({
      product: 'LPLR1CT',
      arms: [1000, 500],
      angleDeg: 75,
      startConnector: true,
      endConnector: true,
    });

    const dims = [res.planLengthMm, res.planWidthMm].sort((a, b) => a - b);
    expect(dims).toEqual([631, 1150]);
  });

  // Test 5: two and three nested L pieces (437 + 469, profile 53, nest gap 20) -> plans 660 x 692 and 733 x 765
  it('two and three nested L pieces (437 + 469, profile 53, nest gap 20) -> plans 660 x 692 and 733 x 765', () => {
    const two = computeNestedLPlan(437, 469, 53, 20, 2, true, true);
    const twoDims = [two.planLengthMm, two.planWidthMm].sort((a, b) => a - b);
    expect(twoDims).toEqual([660, 692]);

    const three = computeNestedLPlan(437, 469, 53, 20, 3, true, true);
    const threeDims = [three.planLengthMm, three.planWidthMm].sort((a, b) => a - b);
    expect(threeDims).toEqual([733, 765]);
  });

  // Test 6: arc R500, 90 deg, both connectors -> 650 x 650
  it('arc R500, 90 deg, both connectors -> 650 x 650', () => {
    const res = computeBentBoxDimensions({
      product: 'LPLR1CT',
      radiusMm: 500,
      angleDeg: 90,
      startConnector: true,
      endConnector: true,
    });

    expect(res.planLengthMm).toBe(650);
    expect(res.planWidthMm).toBe(650);
  });

  // Test 7: a flat box has no W/H limit error; a linear box with W above 25 cm shows red "Dim exceed"
  it('a flat box has no W/H limit error; a linear box with W above 25 cm shows red "Dim exceed"', () => {
    const limits = DEFAULT_PACKING_LIMITS;

    const dummyDrawing: Drawing = {
      id: 'd1',
      drawingNo: 'D1',
      rev: '0',
      productCode: 'LPL1SASY',
      productName: 'LPL1SASY',
      type: 'A',
      leadCode: 'LC',
      client: 'CL',
      date: '2026-01-01',
      qty: 1,
      sectionsCount: 1,
      areas: [],
      locations: [],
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
    };

    const linearCell: SectionCell = {
      id: 'c1',
      drawingId: 'd1',
      label: 'S1',
      length: 1200,
      parts: [],
      partsNote: '',
      totalQty: 1,
      remainingQty: 0,
      height: 28,
      confidence: 'high',
      shape: 'straight',
    };

    const bentCell: SectionCell = {
      id: 'c2',
      drawingId: 'd1',
      label: 'S2',
      length: 906,
      parts: [],
      partsNote: '',
      totalQty: 1,
      remainingQty: 0,
      height: 58,
      confidence: 'high',
      shape: 'bent',
      arms: [437, 469],
      angle: 90,
      startConnector: true,
      endConnector: true,
      shapeConfirmed: true,
    };

    // Linear box with W = 30 cm (> 25 cm limit)
    const linearBox: Box = {
      id: 'b-linear',
      name: 'Box 1',
      dims: { l: 150, w: 30, h: 25, unit: 'cm' },
      lines: [{ cellId: 'c1', qty: 1, areas: [] }],
    };

    const linearVal = validateBox(linearBox, [linearCell], [dummyDrawing], limits, []);
    expect(linearVal.errors.some((e) => e.includes('Dim exceed'))).toBe(true);

    // Flat box with W = 70 cm (larger than 25 cm, but flat has no W/H limits by default)
    const flatBox: Box = {
      id: 'b-flat',
      name: 'Box 2',
      dims: { l: 75, w: 70, h: 20, unit: 'cm' },
      lines: [{ cellId: 'c2', qty: 1, areas: [] }],
    };

    const flatVal = validateBox(flatBox, [bentCell], [dummyDrawing], limits, []);
    expect(flatVal.errors.some((e) => e.includes('Dim exceed') && e.includes('Width'))).toBe(false);
    expect(flatVal.errors.some((e) => e.includes('Dim exceed') && e.includes('Height'))).toBe(false);
  });

  // Test 8: straight-only drawings still pass all golden tests; auto-pack twice packs nothing the second time
  it('auto-pack twice packs nothing the second time', () => {
    const drawing: Drawing = {
      id: 'd-test',
      drawingNo: '9999',
      rev: '0',
      productCode: 'LPL1SASY',
      productName: 'LPL1SASY',
      type: 'A',
      leadCode: 'LC',
      client: 'CL',
      date: '2026-01-01',
      qty: 8,
      sectionsCount: 1,
      areas: [],
      locations: [
        {
          id: 'loc-1',
          type: 'A',
          floor: '1',
          zone: 'Z',
          area: 'Test',
          qty: 8,
          status: 'verified',
        },
      ],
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
    };

    const cell: SectionCell = {
      id: 'cell-test',
      drawingId: 'd-test',
      label: 'S1',
      length: 1200,
      parts: [],
      partsNote: '',
      totalQty: 8,
      remainingQty: 8,
      height: 28,
      confidence: 'high',
      shape: 'straight',
    };

    // First auto-pack run
    const result1 = computeAutoPack({
      drawings: [drawing],
      cells: [cell],
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
    });

    expect(result1.boxesToCreate.length).toBeGreaterThan(0);

    // Second auto-pack run passing the created boxes as existingBoxes
    const result2 = computeAutoPack({
      drawings: [drawing],
      cells: [cell],
      existingBoxes: result1.boxesToCreate,
      rules: SEED_PACKING_RULES,
    });

    expect(result2.boxesToCreate.length).toBe(0);
  });
});

