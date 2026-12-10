import { describe, it, expect } from 'vitest';
import {
  findProfileSpec,
  getProfileConnectorSizeMm,
  getProfilePcsPerBox,
  PROFILE_CATALOG,
} from '../src/config/profileCatalog';
import { SEED_PACKING_RULES } from '../src/model/packingRules';
import { computeAutoPack } from '../src/model/autopack';
import { INITIAL_PRODUCT_MASTER } from '../src/model/productMaster';
import { DEFAULT_PACKING_LIMITS } from '../src/model/limits';
import { validateBox } from '../src/model/boxValidation';
import { useStore } from '../src/store/store';
import type { Drawing, SectionCell } from '../src/model/types';

function makeStraightProfileDrawing(
  id: string,
  drawingNo: string,
  productName: string,
  productCode: string,
  qty: number,
  lengthMm: number = 1200,
): { drawing: Drawing; cell: SectionCell } {
  const drawing: Drawing = {
    id,
    drawingNo,
    productCode,
    productName,
    type: 'SM',
    leadCode: 'LC-1',
    client: 'Excel Spec Client',
    date: '2026-12-01',
    qty,
    rev: 'A',
    sectionsCount: 1,
    areas: [{ name: 'Main Floor', qty }],
    locations: [
      {
        id: `${id}-loc-1`,
        type: 'SM',
        floor: '1F',
        zone: 'Z1',
        area: 'Main Floor',
        qty,
        status: 'verified',
      },
    ],
    height: 50,
    overallLengths: [lengthMm],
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
    id: `${id}-c1`,
    drawingId: id,
    label: 'S1',
    length: lengthMm - 6,
    parts: [],
    partsNote: '',
    totalQty: qty,
    remainingQty: qty,
    height: 50,
    confidence: 'high',
    shape: 'straight',
  };
  return { drawing, cell };
}

describe('Master Excel Profile Catalog Alignment & Delimiter/Case-Insensitive Matching', () => {
  it('matches every Excel row connectorSizeMm & pcsPerBox accurately', () => {
    const excelExpected: Array<[string, number | null, number | null]> = [
      ['Ara Cylinder 84 Surface', null, null],
      ['Ara Cylinder 84 Suspended', null, null],
      ['Ara Medium 84 Adjustable Round', null, 6],
      ['Ara Medium 84 Adjustable Round Trimless', null, 6],
      ['Ara Medium 84 Adjustable Square', null, 6],
      ['Ara Medium 84 Adjustable Square Trimless', null, 6],
      ['Ara Medium 84 Fixed Round', null, 6],
      ['Ara Medium 84 Fixed Round Trimless', null, 6],
      ['Ara Medium 84 Fixed Square', null, 6],
      ['Ara Medium 84 Fixed Square Trimless', null, 6],
      ['Ara small 59- Adjustable Round Trim', null, 36],
      ['Ara small 59 Fixed Round Trim', null, 36],
      ['ARCD', 75, 1],
      ['ARCR', 75, 1],
      ['BTP', 75, null],
      ['Carina Large 115 IP65', null, 16],
      ['Carina Small 86 IP65', null, 36],
      ['Clara Arch', null, 1],
      ['Clara Oval', null, 1],
      ['CML', 75, 4],
      ['Cosmo 100 Track Fixed', null, null],
      ['Cosmo 100 Track Pendent', null, null],
      ['CP SYSTEM', null, 2],
      ['FB', 75, 6],
      ['FB ( WITH DROP DIFFUSER)', 75, 6],
      ['FBH', 75, 3],
      ['FBH ( WITH DROP DIFFUSER)', 75, 3],
      ['FBRT', 75, 4],
      ['HBEAM', 75, 2],
      ['Indus 155', null, 1],
      ['KELLY', null, null],
      ['LC6', null, null],
      ['LCR6', null, null],
      ['LCR6T', null, null],
      ['Leo 99', null, 1],
      ['Light Rod 100', null, 1],
      ['Light Rod 80', null, 1],
      ['LP11', null, null],
      ['LP9', null, null],
      ['LP9 MONO', null, null],
      ['LPL1', 50, 2],
      ['LPL1C', 50, 4],
      ['LPL1CID', 50, 1],
      ['LPL1H', 50, 9],
      ['LPL1R', 50, 6],
      ['LPL1S', 50, 1],
      ['LPL1SASY', 50, 8],
      ['LPL1WGI', 50, 4],
      ['LPL1WGID', 50, 4],
      ['LPL2', 75, 4],
      ['LPL2.5', 75, 4],
      ['LPL2.5( WITH DROP DIFFUSER)', 75, 4],
      ['LPL2.5AB', 75, 1],
      ['LPL2.5WW', 75, 1],
      ['LPL2ID', 75, 2],
      ['LPL3.5', 75, 1],
      ['LPL6', 75, 1],
      ['LPLC', 75, 1],
      ['LPLD2.5', 75, 3],
      ['LPLDID2.5', 75, 2],
      ['LPLR', 75, 1],
      ['LPLR1CT', 50, 6],
      ['LPLR1FT', 50, 6],
      ['LPLR1GT', 50, 1],
      ['LPLR1WWT', 50, 1],
      ['LPLR3.5', null, null],
      ['LPLR3.5OA', 75, null],
      ['LPLR6', null, null],
      ['LPLR6T', null, null],
      ['LPLRC', 75, null],
      ['LPLRCT', 75, 1],
      ['LPLRT', 75, 1],
      ['LPLRT3.5', 75, 2],
      ['LPLRTGRID', 50, 2],
      ['LPLRWWT', null, null],
      ['LPLUU', 75, null],
      ['LPLW2.5UU', 75, null],
      ['LPMICRO-C', 50, 5],
      ['LPMICRO-R', 50, 7],
      ['LPMICRO-RT', 50, 1],
      ['LPMICRO-S', 50, 8],
      ['LPR2', 75, 3],
      ['LPR3', 75, 1],
      ['Lupus BeamSpot 114', null, null],
      ['Lupus BeamSpot 228', null, null],
      ['Lupus GlowLine 300', null, null],
      ['Lupus GlowLine 600', null, null],
      ['Lupus GlowLine 900', null, null],
      ['MICRO-HB', 75, 5],
      ['Moonfull 107', null, null],
      ['Moonfull 159', null, 18],
      ['MR (mooring)', 50, 1],
      ['MRR (mooring)', 50, null],
      ['Nova Large 91 Track', null, 20],
      ['Nova Medium 62 Surface', null, 24],
      ['Nova Medium 62 Suspended', null, 24],
      ['Nova Medium 62 Track', null, 24],
      ['Nova Micro 35 Track', null, null],
      ['Nova Micro 35 Track Pendent', null, null],
      ['Nova Micro 35 Twin Track', null, null],
      ['Nova Midi 55 Track', null, null],
      ['Nova Midi 55 Twin Track', null, null],
      ['Nova Mini 45 Track', null, 24],
      ['Nova Mini 45 Track Pendent', null, 24],
      ['Nova Mini 45 Twin Track', null, 24],
      ['Nova Small 50 Track', null, 16],
      ['Noventa 3.5', 75, 1],
      ['Orion 137 Surface', null, null],
      ['Orion 196 Surface', null, null],
      ['Orion 92 Surface', null, null],
      ['Pavo 80 IP65', null, 18],
      ['PLNDI', null, 1],
      ['PLNI', null, null],
      ['Pyxis 110', null, null],
      ['RLP1/3D', null, 9],
      ['SL1.25', 75, 1],
      ['TIncan 114 Rod Suspended', null, 9],
      ['Tincan 114 surface', null, 9],
      ['Tincan 114 Suspended', null, 9],
      ['TPL', 75, 4],
      ['TRAVA', 75, 1],
    ];

    for (const [name, expConn, expPcs] of excelExpected) {
      const spec = findProfileSpec(name);
      expect(spec, `Missing profile "${name}"`).not.toBeNull();
      expect(spec!.connectorSizeMm, `Wrong connector for "${name}"`).toBe(expConn);
      expect(spec!.pcsPerBox, `Wrong pcsPerBox for "${name}"`).toBe(expPcs);
    }
  });

  it('resolves mixed case and arbitrary delimiters (space, _, -, /, .) without suffix bleed', () => {
    const cases: Array<[string | string[], number | null, number]> = [
      ['lpl1_c', 50, 4],
      ['6727-Lpl1-C-1200mm-930-DAL', 50, 4],
      ['6727 lpl 1 c ww 12', 50, 4],
      // Noise tokens after LPL1 must NEVER bleed into LPL1C / LPL1R
      ['6727-LPL1-CW-930-DAL', 50, 2],
      ['6727-LPL1-RAL9016-1500mm', 50, 2],
      ['6727_lpl1_r_1500mm_ww', 50, 6],
      ['6727-LPL_1_SASY-2000mm-940', 50, 8],
      ['6727-LPL1_WGID-1200mm-ND', 50, 4],
      ['lp_micro_c', 50, 5],
      ['LP MICRO-R-1500mm', 50, 7],
      ['Lp-MiCrO_s-1200mm', 50, 8],
      ['6727-lpl_2_5-1200mm', 75, 4],
      ['LPL2.5_WITH_DROP_DIFFUSER-930', 75, 4],
      ['6727-fb_with_drop_diffuser-1200mm', 75, 6],
      ['fbh-with-drop-diffuser', 75, 3],
      ['rlp1_3d', 50, 9],
      ['6727-RLP1-3D-1200mm', 50, 9],
      ['sl_1_25', 75, 1],
      ['Noventa-3-5', 75, 1],
      ['6727-MR_MOORING-1200mm', 50, 1],
      ['6727-micro_hb-1200mm', 75, 5],
      ['Light_Rod_80-2000mm', 50, 1],
      ['tincan_114_rod_suspended', 50, 9],
      ['Pavo-80-IP65-930', 50, 18],
      // When productName was shortened to "LPL1" while productCode has "LPL1_R", picks most specific match!
      [['LPL1', '6727-LPL1_R-1500mm-930'], 50, 6],
    ];

    for (const [input, expectedConn, expectedPcs] of cases) {
      expect(getProfilePcsPerBox(input), `Wrong pcsPerBox for ${JSON.stringify(input)}`).toBe(expectedPcs);
      if (expectedConn !== null) {
        expect(getProfileConnectorSizeMm(input), `Wrong connector for ${JSON.stringify(input)}`).toBe(
          expectedConn,
        );
      }
    }
  });

  it('auto-packs straight drawings by geometry across delimiter & case styles', () => {
    // pcs/box is a soft factory hint: real lanes, cross-sections and weight
    // decide the cartons, so a job may use fewer boxes than the Excel cap.
    const scenarios: Array<[string, string, number]> = [
      ['lpl1_r', '9101-lpl1_r-1200mm-930', 12],
      ['lpl1 c', '9102-LPL1-C-1200mm-930', 8],
      ['LPL1', '9103-LPL1-CW-1200mm-930', 6],
      ['lp_micro_c', '9104-LP_MICRO_C-1200mm', 10],
      ['LPL1_WGID', '9105-LPL1-WGID-1200mm', 8],
      ['lplr1 ft', '9106-lplr1_ft-1200mm', 12],
      ['lplr1_ct', '9107-LPLR1-CT-1200mm', 12],
      ['micro_hb', '9108-MICRO-HB-1200mm', 10],
      ['rlp1_3d', '9109-rlp1_3d-1200mm', 9],
      ['lpl1_cid', '9110-lpl1_cid-1200mm', 3],
    ];

    for (let i = 0; i < scenarios.length; i++) {
      const [pName, pCode, qty] = scenarios[i]!;
      const { drawing, cell } = makeStraightProfileDrawing(
        `xl-dwg-${i}`,
        String(9101 + i),
        pName,
        pCode,
        qty,
      );
      const res = computeAutoPack({
        drawings: [drawing],
        cells: [cell],
        existingBoxes: [],
        rules: SEED_PACKING_RULES,
        productMaster: INITIAL_PRODUCT_MASTER,
        profileCatalog: PROFILE_CATALOG,
        limits: DEFAULT_PACKING_LIMITS,
      });
      expect(res.verification.passed, `Failed verification for ${pCode}`).toBe(true);
      const packedPcs = res.boxesToCreate.reduce(
        (sum, box) => sum + box.lines.reduce((s, l) => s + l.qty, 0),
        0,
      );
      expect(packedPcs, `Lost pieces for ${pCode}`).toBe(qty);
      for (const box of res.boxesToCreate) {
        expect(
          validateBox(
            box,
            [cell],
            [drawing],
            DEFAULT_PACKING_LIMITS,
            INITIAL_PRODUCT_MASTER,
            SEED_PACKING_RULES,
            PROFILE_CATALOG,
          ).errors,
          `Invalid geometry for ${pCode}`,
        ).toEqual([]);
      }
    }
  });

  it('honors uploaded/updated Profile Catalog changes over seed defaults and keeps custom overrides', () => {
    const { drawing, cell } = makeStraightProfileDrawing(
      'override-1',
      '9501',
      'LPL1R',
      '9501-LPL1R-1200mm',
      12,
    );
    const customCatalog = PROFILE_CATALOG.map((p) =>
      p.profile === 'LPL1R' ? { ...p, pcsPerBox: 12, userEdited: true } : p,
    );

    const res = computeAutoPack({
      drawings: [drawing],
      cells: [cell],
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      productMaster: INITIAL_PRODUCT_MASTER,
      profileCatalog: customCatalog,
      limits: DEFAULT_PACKING_LIMITS,
    });
    expect(res.verification.passed).toBe(true);
    expect(res.boxesToCreate).toHaveLength(1);
    expect(res.boxesToCreate[0]!.lines.reduce((s, l) => s + l.qty, 0)).toBe(12);

    // Verify store updateProfileSpec persists userEdited and resets cleanly
    useStore.getState().updateProfileSpec('LPL1R', { pcsPerBox: 10 });
    const updated = useStore.getState().profileCatalog.find((p) => p.profile === 'LPL1R');
    expect(updated?.pcsPerBox).toBe(10);
    expect(updated?.userEdited).toBe(true);
    useStore.getState().resetProfileCatalog();
  });
});
