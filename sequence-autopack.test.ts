import { describe, it, expect } from 'vitest';
import { computeAutoPack } from '../src/model/autopack';
import { SEED_PACKING_RULES as DEFAULT_PACKING_RULES } from '../src/model/packingRules';
import { DEFAULT_PACKING_LIMITS } from '../src/model/limits';
import {
  findProfileSpec,
  getProfileConnectorSizeMm,
  getProfilePcsPerBox,
} from '../src/config/profileCatalog';

describe('Profile Catalog & Connector Sizes', () => {
  it('correctly maps connector size and pcs/box according to user specifications', () => {
    // LPL2: 75mm connector, 4 pcs/box
    const lpl2Spec = findProfileSpec('LPL2');
    expect(lpl2Spec).toBeDefined();
    expect(lpl2Spec?.connectorSizeMm).toBe(75);
    expect(lpl2Spec?.pcsPerBox).toBe(4);

    // From drawing code 6791-LPL2-SM...
    expect(getProfileConnectorSizeMm('6791-LPL2-SM-31234mm-940-NON-DIM-30W/m-TBD')).toBe(75);
    expect(getProfilePcsPerBox('6791-LPL2-SM-31234mm-940-NON-DIM-30W/m-TBD')).toBe(4);

    // LPL1: 50mm connector, 2 pcs/box
    const lpl1Spec = findProfileSpec('LPL1');
    expect(lpl1Spec).toBeDefined();
    expect(lpl1Spec?.connectorSizeMm).toBe(50);
    expect(lpl1Spec?.pcsPerBox).toBe(2);

    // FB: 75mm connector, 6 pcs/box
    const fbSpec = findProfileSpec('FB');
    expect(fbSpec).toBeDefined();
    expect(fbSpec?.connectorSizeMm).toBe(75);
    expect(fbSpec?.pcsPerBox).toBe(6);

    // HBEAM: 75mm connector, 2 pcs/box
    const hbeamSpec = findProfileSpec('HBEAM');
    expect(hbeamSpec).toBeDefined();
    expect(hbeamSpec?.connectorSizeMm).toBe(75);
    expect(hbeamSpec?.pcsPerBox).toBe(2);

    // Nova Mini 45 Track: 24 pcs/box
    expect(getProfilePcsPerBox('Nova Mini 45 Track')).toBe(24);
  });
});

describe('Sequence-wise Auto Packing', () => {
  it('packs in sequence light by light: 4 sections of 4 qty with box capacity 4 -> box 1 gets light 1 (S1, S2, S3, S4), box 2 gets light 2, etc.', () => {
    const drawing: any = {
      id: 'd1',
      drawingNo: '6791',
      productCode: '6791-LPL2-SM-31234mm',
      productName: 'LPL2',
      qty: 4,
      sectionsCount: 4,
      locations: [
        {
          id: 'loc-1',
          type: 'SM',
          floor: 'GF',
          zone: 'Z1',
          area: 'Center',
          qty: 4,
          status: 'verified',
        },
      ],
      areas: [{ name: 'Center', qty: 4 }],
    };

    const cells: any = [
      { id: 'c1', drawingId: 'd1', label: 'S1', length: 2400, totalQty: 4, packedQty: 0, remainingQty: 4, shape: 'straight' },
      { id: 'c2', drawingId: 'd1', label: 'S2', length: 2400, totalQty: 4, packedQty: 0, remainingQty: 4, shape: 'straight' },
      { id: 'c3', drawingId: 'd1', label: 'S3', length: 2400, totalQty: 4, packedQty: 0, remainingQty: 4, shape: 'straight' },
      { id: 'c4', drawingId: 'd1', label: 'S4', length: 2400, totalQty: 4, packedQty: 0, remainingQty: 4, shape: 'straight' },
    ];

    const res = computeAutoPack({
      drawings: [drawing],
      cells,
      existingBoxes: [],
      rules: DEFAULT_PACKING_RULES,
      limits: DEFAULT_PACKING_LIMITS,
      mergeLeftovers: true,
    });

    // We have 4 lights * 4 sections = 16 pieces. Box capacity for LPL2 is 4 pcs.
    // Result should be exactly 4 boxes, each containing exactly 1 complete light (S1, S2, S3, S4)!
    expect(res.boxesToCreate.length).toBe(4);

    for (let bIdx = 0; bIdx < 4; bIdx++) {
      const box = res.boxesToCreate[bIdx]!;
      // Each box has 4 lines (or 4 pieces), 1 of S1, 1 of S2, 1 of S3, 1 of S4
      const labels = box.lines.map(l => cells.find((c: any) => c.id === l.cellId)?.label);
      expect(labels).toEqual(['S1', 'S2', 'S3', 'S4']);
      for (const line of box.lines) {
        expect(line.qty).toBe(1);
      }
    }
  });

  it('packs sequentially section-by-section when sections per light exceed box capacity', () => {
    // E.g. 1 light with 6 sections (S1..S6), box capacity 4
    const drawing: any = {
      id: 'd2',
      drawingNo: '6792',
      productCode: '6792-LPL2-SM-12000mm',
      productName: 'LPL2', // 4 pcs per box
      qty: 1,
      sectionsCount: 6,
      locations: [{ id: 'loc-1', qty: 1, status: 'verified' }],
      areas: [{ name: 'A1', qty: 1 }],
    };

    const cells: any = [
      { id: 'c1', drawingId: 'd2', label: 'S1', length: 2000, totalQty: 1, packedQty: 0, remainingQty: 1, shape: 'straight' },
      { id: 'c2', drawingId: 'd2', label: 'S2', length: 2000, totalQty: 1, packedQty: 0, remainingQty: 1, shape: 'straight' },
      { id: 'c3', drawingId: 'd2', label: 'S3', length: 2000, totalQty: 1, packedQty: 0, remainingQty: 1, shape: 'straight' },
      { id: 'c4', drawingId: 'd2', label: 'S4', length: 2000, totalQty: 1, packedQty: 0, remainingQty: 1, shape: 'straight' },
      { id: 'c5', drawingId: 'd2', label: 'S5', length: 2000, totalQty: 1, packedQty: 0, remainingQty: 1, shape: 'straight' },
      { id: 'c6', drawingId: 'd2', label: 'S6', length: 2000, totalQty: 1, packedQty: 0, remainingQty: 1, shape: 'straight' },
    ];

    const res = computeAutoPack({
      drawings: [drawing],
      cells,
      existingBoxes: [],
      rules: DEFAULT_PACKING_RULES,
      limits: DEFAULT_PACKING_LIMITS,
      mergeLeftovers: true,
    });

    expect(res.boxesToCreate.length).toBe(2);
    // Box 1 gets S1, S2, S3, S4 in sequence
    const b1Labels = res.boxesToCreate[0]!.lines.map(l => cells.find((c: any) => c.id === l.cellId)?.label);
    expect(b1Labels).toEqual(['S1', 'S2', 'S3', 'S4']);
    // Box 2 gets S5, S6 in sequence
    const b2Labels = res.boxesToCreate[1]!.lines.map(l => cells.find((c: any) => c.id === l.cellId)?.label);
    expect(b2Labels).toEqual(['S5', 'S6']);
  });
});
