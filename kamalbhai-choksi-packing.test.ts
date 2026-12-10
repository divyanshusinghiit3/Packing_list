import { describe, it, expect } from 'vitest';
import { computeAutoPack } from '../src/model/autopack';
import { INITIAL_PRODUCT_MASTER } from '../src/model/productMaster';
import { SEED_PACKING_RULES } from '../src/model/packingRules';
import { DEFAULT_PACKING_LIMITS } from '../src/model/limits';
import type { Drawing, SectionCell } from '../src/model/types';

/**
 * Regression for job 1989 (Mr. Kamalbhai Choksi's Residence). The shop packs
 * the 30 straight/bent sections into 6 boxes. The packer used to make 8,
 * because the weight split ran after the remainder absorption and left three
 * one-piece cartons behind.
 */

interface CellSpec {
  label: string;
  length: number;
  height: number;
  shape?: 'straight' | 'bent';
  arms?: number[];
}

interface Spec {
  no: string;
  family: 'LPL1M' | 'LPL1C';
  height: number;
  cells: CellSpec[];
}

const SPECS: Spec[] = [
  { no: '6045', family: 'LPL1M', height: 37, cells: [{ label: 'S1', length: 1453, height: 37 }, { label: 'S2', length: 1403, height: 37 }] },
  { no: '6046', family: 'LPL1M', height: 37, cells: [{ label: 'S1', length: 2503, height: 37 }, { label: 'S2', length: 903, height: 37 }] },
  {
    no: '6047',
    family: 'LPL1M',
    height: 37,
    cells: [
      { label: 'S1', length: 1630, height: 37, shape: 'bent', arms: [1221, 409] },
      { label: 'S2', length: 2502, height: 37 },
      { label: 'S3', length: 2353, height: 37 },
    ],
  },
  { no: '6048', family: 'LPL1M', height: 37, cells: [{ label: 'S1', length: 1629, height: 37 }] },
  { no: '6049', family: 'LPL1M', height: 37, cells: [{ label: 'S1', length: 2354, height: 37 }] },
  { no: '6050', family: 'LPL1M', height: 37, cells: [{ label: 'S1', length: 2503, height: 37 }, { label: 'S2', length: 1703, height: 37 }] },
  { no: '6051', family: 'LPL1M', height: 37, cells: [{ label: 'S1', length: 2503, height: 37 }, { label: 'S2', length: 1053, height: 37 }] },
  { no: '6052', family: 'LPL1M', height: 37, cells: [{ label: 'S1', length: 2054, height: 37 }] },
  {
    no: '6053',
    family: 'LPL1M',
    height: 37,
    cells: [
      { label: 'S1', length: 2379, height: 37 },
      { label: 'S2', length: 2502, height: 37 },
      { label: 'S3', length: 829, height: 37, shape: 'bent', arms: [420, 409] },
      { label: 'S4', length: 2502, height: 37 },
      { label: 'S5', length: 1203, height: 37 },
    ],
  },
  { no: '6054', family: 'LPL1C', height: 71, cells: [{ label: 'S1', length: 2553, height: 71 }, { label: 'S2', length: 2553, height: 71 }] },
  {
    no: '6055',
    family: 'LPL1C',
    height: 71,
    cells: [
      { label: 'S1', length: 2503, height: 71 },
      { label: 'S2', length: 1752, height: 71 },
      { label: 'S3', length: 1703, height: 71 },
    ],
  },
  { no: '6056', family: 'LPL1C', height: 71, cells: [{ label: 'S1', length: 1454, height: 71 }] },
  { no: '6057', family: 'LPL1C', height: 71, cells: [{ label: 'S1', length: 1304, height: 71 }] },
  { no: '6058', family: 'LPL1C', height: 71, cells: [{ label: 'S1', length: 2654, height: 71 }] },
  { no: '6059', family: 'LPL1C', height: 71, cells: [{ label: 'S1', length: 1654, height: 71 }] },
  { no: '6060', family: 'LPL1C', height: 71, cells: [{ label: 'S1', length: 2553, height: 71 }, { label: 'S2', length: 1253, height: 71 }] },
];

function build() {
  const drawings: Drawing[] = [];
  const cells: SectionCell[] = [];
  for (const spec of SPECS) {
    const drawingId = `d-${spec.no}`;
    const locId = `loc-${spec.no}`;
    const drawing: Drawing = {
      id: drawingId,
      drawingNo: spec.no,
      rev: 'A',
      productCode: `${spec.no}-${spec.family}-SM`,
      productName: spec.family,
      type: spec.family === 'LPL1M' ? 'L7' : 'L5',
      leadCode: '1989',
      client: "Mr. Kamalbhai Choksi's Residence",
      date: '10/12/2026',
      qty: 1,
      sectionsCount: spec.cells.length,
      areas: [],
      locations: [
        { id: locId, type: '-', floor: 'FF', zone: '-', area: spec.no, qty: 1, status: 'verified' },
      ],
      height: spec.height,
      overallLengths: spec.cells.map((c) => c.length),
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
    drawings.push(drawing);
    for (const c of spec.cells) {
      cells.push({
        id: `c-${spec.no}-${c.label}`,
        drawingId,
        label: c.label,
        length: c.length,
        parts: [],
        partsNote: '',
        totalQty: 1,
        remainingQty: 0,
        height: c.height,
        confidence: 'high',
        shape: c.shape ?? 'straight',
        arms: c.arms,
        angle: c.arms ? 90 : undefined,
      });
    }
  }
  return { drawings, cells };
}

describe('Kamalbhai Choksi job 1989 packing', () => {
  it('packs all 30 pieces into 6 boxes with no lone straight piece', () => {
    const { drawings, cells } = build();
    const res = computeAutoPack({
      drawings,
      cells,
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      mergeLeftovers: true,
      productMaster: INITIAL_PRODUCT_MASTER,
      limits: DEFAULT_PACKING_LIMITS,
    });

    const boxes = res.boxesToCreate.map((b) => ({
      pcs: b.lines.reduce((s, l) => s + l.qty, 0),
      boxType: b.boxType,
    }));

    expect(boxes.reduce((s, b) => s + b.pcs, 0)).toBe(30);
    expect(boxes.length).toBe(6);
    // Only the flat bent carton may hold fewer than 3 pieces; a straight
    // carton must not ship with one or two pieces while other cartons have room.
    for (const b of boxes) {
      if (b.boxType === 'flat') continue;
      expect(b.pcs).toBeGreaterThanOrEqual(3);
    }
  });
});
