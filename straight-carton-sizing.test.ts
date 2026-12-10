import { describe, expect, it } from 'vitest';
import { computeAutoPack } from '../src/model/autopack';
import { ensureBoxDims, suggestStraightCrossSectionCm } from '../src/model/boxes';
import { PROFILE_CATALOG } from '../src/config/profileCatalog';
import { checkProspectiveBoxLimits, validateBox } from '../src/model/boxValidation';
import { calculateLinearBoxDims } from '../src/model/stacking';

import { DEFAULT_PACKING_LIMITS } from '../src/model/limits';
import { SEED_PACKING_RULES } from '../src/model/packingRules';
import { INITIAL_PRODUCT_MASTER } from '../src/model/productMaster';
import { FIXTURE_CELLS, FIXTURE_DRAWINGS } from '../src/model/__fixtures__/sample';
import type { Box } from '../src/model/types';

/**
 * Regression guard for the straight-carton dimension complaints:
 * - a 6-piece, 2-section 6593 light pack is 216 x 25 x 25 cm (not 217 x 20 x 30)
 * - the section joint allowance is counted once, not once per piece and again
 *   when the carton length is calculated
 * - the 40 mm outer foam is a total per axis, so standard 25 x 25 cartons are
 *   used for 5-6 piece packs instead of odd 20 x 30 cartons
 */
describe('straight carton dimensions', () => {
  const drawing6593 = FIXTURE_DRAWINGS.find((d) => d.drawingNo === '6593')!;
  const cells6593 = FIXTURE_CELLS.filter((c) => c.drawingId === drawing6593.id);

  function boxFor(qtyPerCell: number): Box {
    return {
      id: 'b-1',
      name: 'Box 1',
      dims: { l: 0, w: 25, h: 25, unit: 'cm' },
      lines: cells6593.map((c) => ({ cellId: c.id, qty: qtyPerCell, areas: [] })),
    };
  }

  it('sizes the screenshot case (6593, 6 pcs, 2003/1953 mm) as 214 x 25 x 25 cm', () => {
    const drawing = { ...drawing6593, qty: 3, sectionsCount: 2 };
    const res = computeAutoPack({
      drawings: [drawing],
      cells: cells6593,
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      productMaster: INITIAL_PRODUCT_MASTER,
      limits: DEFAULT_PACKING_LIMITS,
    });

    expect(res.boxesToCreate).toHaveLength(1);
    const box = res.boxesToCreate[0]!;
    expect(box.dims).toEqual({ l: 214, w: 25, h: 25, unit: 'cm' });
    expect(box.lines.reduce((sum, l) => sum + l.qty, 0)).toBe(6);
    expect(validateBox(box, cells6593, [drawing], DEFAULT_PACKING_LIMITS, INITIAL_PRODUCT_MASTER).isValid).toBe(true);
  });

  it('does not double-count the joint allowance in ensureBoxDims', () => {
    const sized = ensureBoxDims(
      boxFor(2),
      cells6593,
      DEFAULT_PACKING_LIMITS,
      [drawing6593],
      INITIAL_PRODUCT_MASTER,
      [],
      SEED_PACKING_RULES,
    );
    // 2003 mm longest section + 80 mm end foam + 50 mm joint = 214 cm.
    // Four 53 x 58 mm pieces fit the compact 21 x 21 cm carton, so the box is
    // not padded out to the 25 x 25 standard.
    expect(sized.dims).toEqual({ l: 214, w: 21, h: 21, unit: 'cm' });
  });

  it('keeps the full 6-pc pack at 25 x 25 and sizes the 5-pc partial pack down', () => {
    // Five 53 x 58 mm pieces fit the 24 x 24 carton (3 across x 2 high), which
    // is more compact than a tall 16 x 25 carton.
    const partial5 = suggestStraightCrossSectionCm(53, 58, 5, DEFAULT_PACKING_LIMITS, 6);
    expect(partial5).toMatchObject({ wCm: 24, hCm: 24 });
    expect(partial5.capacity).toBeGreaterThanOrEqual(5);

    // A full 6 pcs/box pack keeps the factory-standard 25 x 25 carton.
    const full6 = suggestStraightCrossSectionCm(53, 58, 6, DEFAULT_PACKING_LIMITS, 6);
    expect(full6).toMatchObject({ wCm: 25, hCm: 25, usedStandard: true });
    expect(full6.capacity).toBeGreaterThanOrEqual(6);
  });

  it('uses 16 x 16 for a two-piece 55 x 65 partial pack', () => {
    const p2 = suggestStraightCrossSectionCm(55, 65, 2, DEFAULT_PACKING_LIMITS, 4);
    expect(p2).toMatchObject({ wCm: 16, hCm: 16 });
  });

  it('sizes partial LPL1M and LPL1C packs down to the smallest fitting carton', () => {
    const lpl1m = INITIAL_PRODUCT_MASTER.find((p) => p.name.toUpperCase() === 'LPL1M')!;
    const partialLpl1m = suggestStraightCrossSectionCm(
      lpl1m.widthMm!,
      lpl1m.heightMm!,
      2,
      DEFAULT_PACKING_LIMITS,
      8,
    );
    // One short light does not need 25 x 25: two pieces fit 16 x 16.
    expect(partialLpl1m).toMatchObject({ wCm: 16, hCm: 16, across: 2, high: 1 });
    expect(suggestStraightCrossSectionCm(35, 25, 2, DEFAULT_PACKING_LIMITS, 8)).toMatchObject({
      wCm: 16,
      hCm: 16,
    });

    const partialLpl1c2 = suggestStraightCrossSectionCm(50, 71, 2, DEFAULT_PACKING_LIMITS, 4);
    expect(partialLpl1c2).toMatchObject({ wCm: 16, hCm: 16 });

    // Three 50 x 71 pieces need the 21 x 21 carton.
    const partialLpl1c3 = suggestStraightCrossSectionCm(50, 71, 3, DEFAULT_PACKING_LIMITS, 4);
    expect(partialLpl1c3).toMatchObject({ wCm: 21, hCm: 21 });

    // A full 8 pcs/box pack keeps the factory-standard 25 x 25 carton.
    const fullLpl1m = suggestStraightCrossSectionCm(
      lpl1m.widthMm!,
      lpl1m.heightMm!,
      8,
      DEFAULT_PACKING_LIMITS,
      8,
    );
    expect(fullLpl1m).toMatchObject({ wCm: 25, hCm: 25, usedStandard: true });
    const partial2 = suggestStraightCrossSectionCm(55, 65, 2, DEFAULT_PACKING_LIMITS, 4);
    expect(partial2).toMatchObject({ wCm: 16, hCm: 16 });
  });

  it('uses profile catalog connector size (75 mm for LPL2 multi-section) when sizing box length', () => {
    const lpl2Product = INITIAL_PRODUCT_MASTER.find((p) => p.name.toUpperCase() === 'LPL2')!;
    const dwg = {
      ...drawing6593,
      id: 'd-lpl2-conn',
      drawingNo: '6799',
      productName: 'LPL2',
      productCode: '6799-LPL2-SM',
      qty: 1,
      sectionsCount: 2,
      overallLengths: [1500, 1400],
      height: 65,
    };
    const s1 = { ...cells6593[0]!, id: 'c-lpl2-s1', drawingId: dwg.id, label: 'S1', length: 1500, totalQty: 1, remainingQty: 0 };
    const s2 = { ...cells6593[0]!, id: 'c-lpl2-s2', drawingId: dwg.id, label: 'S2', length: 1400, totalQty: 1, remainingQty: 0 };
    const box: Box = {
      id: 'b-lpl2-conn',
      name: 'Box 1',
      dims: { l: 0, w: 25, h: 25, unit: 'cm' },
      lines: [{ cellId: s1.id, qty: 1, areas: [] }],
    };

    const sized = ensureBoxDims(
      box,
      [s1, s2],
      DEFAULT_PACKING_LIMITS,
      [dwg],
      [lpl2Product],
      [box],
      SEED_PACKING_RULES,
      PROFILE_CATALOG,
    );
    // 1500 + 80 mm end foam + 75 LPL2 connector = 1655 mm -> 166 cm.
    expect(sized.dims?.l).toBe(166);
  });

  it('heals stale 4-pc LPL2 box dims (including 1-lane multi-piece) to 25 x 25 without blocking weight errors', () => {
    const lpl2Product = INITIAL_PRODUCT_MASTER.find((p) => p.name.toUpperCase() === 'LPL2')!;
    const dwg = {
      ...drawing6593,
      id: 'd-lpl2-reg',
      drawingNo: '6791',
      productName: 'LPL2',
      productCode: '6791-LPL2-SM-2440mm',
      qty: 4,
      sectionsCount: 1,
      overallLengths: [2440],
      height: 65,
    };
    const cell = {
      ...cells6593[0]!,
      id: 'c-lpl2-reg',
      drawingId: dwg.id,
      label: 'S1',
      length: 2440,
      height: 65,
      totalQty: 4,
      remainingQty: 0,
    };
    const staleBox: Box = {
      id: 'b-lpl2-stale',
      name: 'Box 1',
      dims: { l: 254, w: 6, h: 7, unit: 'cm' },
      lines: [{ cellId: cell.id, qty: 4, areas: [] }],
    };

    const healed = ensureBoxDims(
      staleBox,
      [cell],
      DEFAULT_PACKING_LIMITS,
      [dwg],
      [lpl2Product],
      [staleBox],
      SEED_PACKING_RULES,
      PROFILE_CATALOG,
    );
    expect(healed.dims).toEqual({ l: 254, w: 25, h: 25, unit: 'cm' });

    const singleLaneCell = { ...cell, id: 'c-lpl2-lane', length: 600 };
    const singleLaneStale: Box = {
      id: 'b-lpl2-1lane',
      name: 'Box 2',
      dims: { l: 256, w: 6, h: 7, unit: 'cm' },
      laneDescriptions: ['Lane 1: [600, 600, 600, 600] = 2460 mm'],
      lines: [{ cellId: singleLaneCell.id, qty: 4, areas: [] }],
    };
    const healedLane = ensureBoxDims(
      singleLaneStale,
      [singleLaneCell],
      DEFAULT_PACKING_LIMITS,
      [{ ...dwg, overallLengths: [600] }],
      [lpl2Product],
      [singleLaneStale],
      SEED_PACKING_RULES,
      PROFILE_CATALOG,
    );
    expect(healedLane.dims).toEqual({ l: 256, w: 25, h: 25, unit: 'cm' });

    const validation = validateBox(
      healed,
      [cell],
      [dwg],
      DEFAULT_PACKING_LIMITS,
      [lpl2Product],
      SEED_PACKING_RULES,
      PROFILE_CATALOG,
    );
    expect(validation.isValid).toBe(true);
    expect(validation.errors).toEqual([]);

    const linearDims = calculateLinearBoxDims(
      [{ totalLengthMm: 2020, pieces: [{ drawingId: dwg.id, cellId: cell.id, lengthMm: 1000, weightKg: 3 }, { drawingId: dwg.id, cellId: cell.id, lengthMm: 1000, weightKg: 3 }] }],
      55,
      65,
      DEFAULT_PACKING_LIMITS,
      false,
      undefined,
      2,
    );
    expect(linearDims.w).toBe(25);
    expect(linearDims.h).toBe(25);
  });

  it('suppresses weight and stacking errors/warnings when pcs/box is explicitly edited in profileCatalog', () => {
    const lpl2Product = INITIAL_PRODUCT_MASTER.find((p) => p.name.toUpperCase() === 'LPL2')!;
    const editedCatalog = PROFILE_CATALOG.map((p) =>
      p.profile === 'LPL2' ? { ...p, pcsPerBox: 6, userEdited: true } : p,
    );
    const dwg = {
      ...drawing6593,
      id: 'd-lpl2-edit',
      drawingNo: '6792',
      productName: 'LPL2',
      productCode: '6792-LPL2-SM-2500mm',
      qty: 6,
      sectionsCount: 1,
      overallLengths: [2500],
      height: 65,
    };
    const cell = {
      ...cells6593[0]!,
      id: 'c-lpl2-edit',
      drawingId: dwg.id,
      label: 'S1',
      length: 2500,
      height: 65,
      totalQty: 6,
      remainingQty: 2,
    };
    const box4: Box = {
      id: 'b-lpl2-edit',
      name: 'Box 1',
      dims: { l: 260, w: 25, h: 25, unit: 'cm' },
      lines: [{ cellId: cell.id, qty: 4, areas: [] }],
    };

    const prospective = checkProspectiveBoxLimits(
      box4,
      cell,
      2,
      [cell],
      [dwg],
      DEFAULT_PACKING_LIMITS,
      [lpl2Product],
      SEED_PACKING_RULES,
      editedCatalog,
    );
    expect(prospective.wouldExceed).toBe(false);
    expect(prospective.violations).toEqual([]);
    expect(prospective.warnings).toEqual([]);

    const box6: Box = {
      ...box4,
      lines: [{ cellId: cell.id, qty: 6, areas: [] }],
    };
    const validation = validateBox(
      box6,
      [cell],
      [dwg],
      DEFAULT_PACKING_LIMITS,
      [lpl2Product],
      SEED_PACKING_RULES,
      editedCatalog,
    );
    expect(validation.isValid).toBe(true);
    expect(validation.errors).toEqual([]);
    expect(validation.warnings).toEqual([]);
  });
});
