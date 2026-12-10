import { describe, expect, it } from 'vitest';
import {
  bentPaddingMm,
  DEFAULT_BENT_SETTINGS,
  DEFAULT_PACKING_LIMITS,
  straightInnerCm,
  straightOuterCm,
} from '../src/model/limits';
import { suggestStraightCrossSectionCm } from '../src/model/boxes';
import { computeBentBoxDimensions } from '../src/model/bentGeometry';

/**
 * Outer carton dimensions and the factory foam rule.
 *
 * The packing list stores OUTER carton sizes. Standard straight cartons are
 * 15, 20 and 25 cm inside; 15 and 20 gain the 10 mm outer tolerance (16 and
 * 21 cm), while 25 x 25 is already the outer size the factory uses.
 *
 * Bent / curved boxes get 40 mm of foam at each end (80 mm total) plus 20 mm
 * of tolerance on every axis, i.e. 100 mm total padding per axis, in plan and
 * in height.
 */
describe('outer carton dimensions', () => {
  it('maps 15 -> 16, 20 -> 21 and keeps 25 unchanged', () => {
    expect(straightOuterCm(15, DEFAULT_PACKING_LIMITS)).toBe(16);
    expect(straightOuterCm(20, DEFAULT_PACKING_LIMITS)).toBe(21);
    expect(straightOuterCm(25, DEFAULT_PACKING_LIMITS)).toBe(25);

    // Capacity checks convert the stored outer size back to the inner carton.
    expect(straightInnerCm(16, DEFAULT_PACKING_LIMITS)).toBe(15);
    expect(straightInnerCm(21, DEFAULT_PACKING_LIMITS)).toBe(20);
    expect(straightInnerCm(25, DEFAULT_PACKING_LIMITS)).toBe(25);
  });

  it('sizes a full LPL2 pack to 25 x 25 and partial packs to the smallest carton', () => {
    // Two 55 x 65 pieces fit the 16 x 16 carton side by side.
    const partial = suggestStraightCrossSectionCm(55, 65, 2, DEFAULT_PACKING_LIMITS, 4);
    expect(partial).toMatchObject({ wCm: 16, hCm: 16 });

    // A full 4 pcs/box pack keeps the factory-standard 25 x 25 carton.
    const full = suggestStraightCrossSectionCm(55, 65, 4, DEFAULT_PACKING_LIMITS, 4);
    expect(full).toMatchObject({ wCm: 25, hCm: 25, usedStandard: true });

    // Three pieces fit the 21 x 21 carton, so they do not use 25 x 25.
    const threeSquare = suggestStraightCrossSectionCm(55, 65, 3, DEFAULT_PACKING_LIMITS, 4);
    expect(threeSquare).toMatchObject({ wCm: 21, hCm: 21 });
  });

  it('uses 40 + 40 mm foam plus 20 mm tolerance per bent/curved axis', () => {
    // 2 x 40 foam + 20 tolerance = 100 mm total, i.e. 50 mm per side.
    expect(bentPaddingMm(DEFAULT_BENT_SETTINGS)).toBe(100);
    expect(bentPaddingMm(DEFAULT_BENT_SETTINGS, true)).toBe(100);

    const bend = computeBentBoxDimensions({
      arms: [500, 600],
      angleDeg: 90,
      startConnector: true,
      endConnector: true,
    });
    // 600 + 50 connector + 50 padding per side = 750; 500 + 50 + 100 = 650.
    expect(bend.planLengthMm).toBe(750);
    expect(bend.planWidthMm).toBe(650);
    expect((bend.breakdownL.match(/padding 50/g) ?? []).length).toBe(2);
    expect((bend.breakdownB.match(/padding 50/g) ?? []).length).toBe(2);
    expect(`${bend.breakdownL} ${bend.breakdownB}`).toContain('= 750');
    expect(`${bend.breakdownL} ${bend.breakdownB}`).toContain('= 650');
  });
});
