import { describe, it, expect } from 'vitest';
import { computeAutoPack } from '../src/model/autopack';
import { SEED_PACKING_RULES } from '../src/model/packingRules';
import { INITIAL_PRODUCT_MASTER } from '../src/model/productMaster';
import { DEFAULT_PACKING_LIMITS } from '../src/model/limits';
import { PROFILE_CATALOG } from '../src/config/profileCatalog';
import {
  FIXED_DOWNLIGHT_CARTON_CM,
  canFitItemsInBox3D,
  type DownlightPackItem,
} from '../src/model/downlightPacking';
import type { Drawing, SectionCell } from '../src/model/types';

function makeStraight(
  name: string,
  qty: number,
  lengthMm: number,
  heightMm = 60,
): { drawing: Drawing; cells: SectionCell[] } {
  const id = `straight-${name.replace(/\W+/g, '-')}-${lengthMm}`;
  const drawing: Drawing = {
    id,
    drawingNo: name,
    productCode: name,
    productName: name,
    type: 'SM',
    leadCode: '',
    client: '',
    date: '',
    qty,
    rev: 'A',
    sectionsCount: 1,
    areas: [{ name: 'F1', qty }],
    locations: Array.from({ length: qty }, (_, i) => ({
      id: `${id}-loc-${i + 1}`,
      type: 'SM',
      floor: '1F',
      zone: 'Z1',
      area: 'A1',
      qty: 1,
      lightNo: String(i + 1),
      status: 'verified' as const,
    })),
    height: heightMm,
    overallLengths: [lengthMm],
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
  const cells: SectionCell[] = [
    {
      id: `${id}-c1`,
      drawingId: id,
      label: 'S1',
      length: Math.max(100, lengthMm - 10),
      parts: [],
      partsNote: '',
      totalQty: qty,
      remainingQty: qty,
      height: heightMm,
      confidence: 'high',
      shape: 'straight',
    },
  ];
  return { drawing, cells };
}

function makeDownlight(
  name: string,
  qty: number,
  dimsMm: { l: number; w: number; h: number },
): { drawing: Drawing; cells: SectionCell[] } {
  const id = `dl-${name.replace(/\W+/g, '-')}`;
  const drawing: Drawing = {
    id,
    drawingNo: name,
    productCode: name,
    productName: name,
    type: 'DL',
    leadCode: '',
    client: '',
    date: '',
    qty,
    rev: 'A',
    sectionsCount: 1,
    areas: [{ name: 'F1', qty }],
    locations: Array.from({ length: qty }, (_, i) => ({
      id: `${id}-loc-${i + 1}`,
      type: 'DL',
      floor: '1F',
      zone: 'Z1',
      area: 'A1',
      qty: 1,
      lightNo: String(i + 1),
      status: 'verified' as const,
    })),
    height: dimsMm.h,
    overallLengths: [Math.max(dimsMm.l, dimsMm.w, dimsMm.h)],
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
  const cells: SectionCell[] = [
    {
      id: `${id}-c1`,
      drawingId: id,
      label: 'S1',
      length: Math.max(dimsMm.l, dimsMm.w, dimsMm.h),
      parts: [],
      partsNote: '',
      totalQty: qty,
      remainingQty: qty,
      height: dimsMm.h,
      confidence: 'high',
      shape: 'straight',
    },
  ];
  return { drawing, cells };
}

function runPack(
  drawing: Drawing,
  cells: SectionCell[],
): ReturnType<typeof computeAutoPack> {
  return computeAutoPack({
    drawings: [drawing],
    cells,
    existingBoxes: [],
    rules: SEED_PACKING_RULES,
    productMaster: INITIAL_PRODUCT_MASTER,
    profileCatalog: PROFILE_CATALOG,
    limits: DEFAULT_PACKING_LIMITS,
  });
}

const boxPcs = (res: ReturnType<typeof computeAutoPack>) =>
  res.boxesToCreate.map((b) => b.lines.reduce((s, l) => s + l.qty, 0));

describe('canonical auto-pack caps and physical downlight cartons', () => {
  it('combines straight single-section profiles up to the real 25 x 25 capacity (pcs/box caps are soft)', () => {
    // SUPER PLANE: the rule says 1 and the master says 6, but neither limits
    // the physical stack. Twelve 45 x 55 mm pieces fit the 25 x 25 cm carton
    // (4 across x 3 high), the same dense pack the factory list shows (up to
    // 11 pcs in a 161 x 25 x 25 carton), so they travel in one 108 cm box.
    const superPlane = makeStraight('SUPER PLANE', 12, 1000);
    const spRes = runPack(superPlane.drawing, superPlane.cells);
    expect(boxPcs(spRes)).toEqual([12]);
    for (const box of spRes.boxesToCreate) {
      expect(box.dims).toMatchObject({ l: 108, w: 25, h: 25 });
    }
    expect(spRes.verification.passed).toBe(true);

    // RAYCOVE: 30 x 30 mm pieces travel 16 together in 8 lanes. Eight lanes
    // fit the 21 x 21 carton, so the box follows the lanes, not 25 x 25.
    const raycove = makeStraight('RAYCOVE', 16, 1000);
    const rcRes = runPack(raycove.drawing, raycove.cells);
    expect(boxPcs(rcRes)).toEqual([16]);
    for (const box of rcRes.boxesToCreate) {
      expect(box.dims).toMatchObject({ l: 108, w: 21, h: 21 });
    }
    expect(rcRes.verification.passed).toBe(true);

    // SPT60: six 60 x 80 mm pieces fit the 21 x 25 carton (3 across x 2 high),
    // so a partial pack does not need the 25 x 25 standard.
    const spt60 = makeStraight('SPT60', 6, 1050);
    const sptRes = runPack(spt60.drawing, spt60.cells);
    expect(boxPcs(sptRes)).toEqual([6]);
    for (const box of sptRes.boxesToCreate) {
      expect(box.dims).toMatchObject({ l: 113, w: 21, h: 25 });
    }
    expect(sptRes.verification.passed).toBe(true);
  });

  it('uses product master caps for Perseus and physical capacity for Moonfull 107', () => {
    const perseus = makeDownlight('Perseus', 30, { l: 120, w: 120, h: 140 });
    const pRes = runPack(perseus.drawing, perseus.cells);
    expect(boxPcs(pRes)).toEqual([16, 14]);
    expect(pRes.boxesToCreate.every((b) => b.dims?.h === 16)).toBe(true);
    expect(pRes.verification.passed).toBe(true);

    // Moonfull 107 has no configured cap; 25 of its 120x120x140 mm fixtures
    // physically fit one 60x60x16 layer, so the packer must not fall back to
    // the stale MOONFULL rule cap of 2.
    const moon107 = makeDownlight('Moonfull 107', 30, { l: 120, w: 120, h: 140 });
    const mRes = runPack(moon107.drawing, moon107.cells);
    expect(boxPcs(mRes)).toEqual([25, 5]);
    expect(mRes.verification.passed).toBe(true);
  });

  it('grows 60x60 cartons for 203 mm fixtures instead of claiming 16 cm height', () => {
    const fixtures203: DownlightPackItem[] = Array.from({ length: 18 }, (_, i) => ({
      id: `dl203-${i}`,
      drawingId: 'dl203',
      drawingNo: '203',
      family: 'Moonfull 159',
      profileLabel: 'Moonfull 159',
      locationId: '',
      lightNo: i + 1,
      cellId: 'dl203-c1',
      sectionLabel: 'S1',
      areaTag: '',
      dimsMm: { l: 203, w: 203, h: 203 },
      weightKg: 0.6,
    }));
    expect(canFitItemsInBox3D(fixtures203, FIXED_DOWNLIGHT_CARTON_CM, 0)).toBe(false);

    const moon159 = makeDownlight('Moonfull 159', 30, { l: 203, w: 203, h: 203 });
    const res = runPack(moon159.drawing, moon159.cells);
    expect(boxPcs(res)).toEqual([18, 9, 3]);
    for (const box of res.boxesToCreate) {
      expect(box.dims?.h).toBeGreaterThanOrEqual(21);
      expect(box.dims?.l).toBeLessThanOrEqual(62);
      expect(box.dims?.w).toBeLessThanOrEqual(62);
    }
    expect(res.verification.passed).toBe(true);

    const tincan = makeDownlight('Tincan 114 Surface', 30, { l: 203, w: 203, h: 203 });
    const tRes = runPack(tincan.drawing, tincan.cells);
    expect(boxPcs(tRes)).toEqual([9, 9, 9, 3]);
    expect(tRes.boxesToCreate.every((b) => (b.dims?.h ?? 0) >= 21)).toBe(true);
    expect(tRes.verification.passed).toBe(true);
  });

  it('packs MOONFULL – MF flat as 2+2 instead of 3+1', () => {
    const mf = makeStraight('MOONFULL – MF', 4, 340, 120);
    const res = runPack(mf.drawing, mf.cells);
    expect(boxPcs(res)).toEqual([2, 2]);
    expect(res.boxesToCreate.every((b) => b.boxType === 'flat')).toBe(true);
    expect(res.verification.passed).toBe(true);
  });
});
