import { describe, it, expect } from 'vitest';
import {
  PROFILE_CATALOG,
  isDownlightProduct,
  isDownlightDrawing,
  getDownlightItemDimsMm,
  getProfilePcsPerBox,
  findProfileSpec,
  canonicalizeProductText,
} from '../src/config/profileCatalog';
import {
  extractProductFamily,
  SEED_PACKING_RULES,
} from '../src/model/packingRules';
import {
  INITIAL_PRODUCT_MASTER,
  findProductInMaster,
} from '../src/model/productMaster';
import {
  packDownlightPool,
  canFitItemsInBox3D,
  analyzeContainerVoidSpace,
  suggestCompactBoxDimsForItems,
  type DownlightPackItem,
} from '../src/model/downlightPacking';
import { computeAutoPack } from '../src/model/autopack';
import {
  validateBox,
  validateAllBoxes,
  checkProspectiveBoxLimits,
} from '../src/model/boxValidation';
import { computeSectionFitSuggestions } from '../src/model/stackingSuggestions';
import { ensureBoxDims } from '../src/model/boxes';
import { DEFAULT_PACKING_LIMITS } from '../src/model/limits';
import { useStore } from '../src/store/store';
import {
  extractDrawingNo,
  extractProductCode,
  extractProductName,
  isRingDrawing,
} from '../src/parser/field-extractors';
import type { PageItems } from '../src/parser/text-items';
import type { Drawing, SectionCell } from '../src/model/types';

function makeDownlightDrawing(
  id: string,
  drawingNo: string,
  productName: string,
  qty: number,
  productCode?: string,
): { drawing: Drawing; cell: SectionCell } {
  const drawing: Drawing = {
    id,
    drawingNo,
    productCode: productCode || `${drawingNo}-${productName}`,
    productName,
    type: 'DL',
    leadCode: 'LC-1',
    client: 'Test Client',
    date: '2026-12-01',
    qty,
    rev: 'A',
    sectionsCount: 1,
    areas: [{ name: 'Floor 1', qty }],
    locations: Array.from({ length: qty }, (_, i) => ({
      id: `${id}-loc-${i + 1}`,
      type: 'DL',
      floor: '1F',
      zone: 'Z1',
      area: `Area ${i + 1}`,
      qty: 1,
      lightNo: String(i + 1),
      status: 'verified' as const,
    })),
    height: null,
    overallLengths: [],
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
    id: `${id}-c1`,
    drawingId: id,
    label: 'S1',
    length: 140,
    parts: [],
    partsNote: '',
    totalQty: qty,
    remainingQty: qty,
    height: 140,
    confidence: 'high',
    shape: 'straight',
  };

  return { drawing, cell };
}

describe('Downlight 3D Dimensions, Underscore Name Normalization & Mixture Void-Space Packing', () => {
  it('resolves all 41 downlight/track/cylinder product specs and typo/delimiter variants accurately', () => {
    const cases: Array<[string, number, number, number]> = [
      ['Ara Medium 84 Adjustable Round Trimless', 203, 203, 203],
      ['Ara Medium 84 Adjustable Round', 203, 203, 203],
      ['Ara Medium 84 Adjustable Square Trimless', 203, 203, 203],
      ['Ara Medium 84 Adjustable Square', 203, 203, 203],
      ['Ara Medium 84 Fixed Round Trimless', 203, 203, 203],
      ['Ara Medium 84 Fixed Round', 203, 203, 203],
      ['Ara Medium 84 Fixed Square Trimless', 203, 203, 203],
      ['Ara Medium 84 Fixed Square', 203, 203, 203],
      ['Ara small 59- Adjustable Round Trim', 120, 120, 140],
      ['Ara small 59 Fixed Round Trim', 120, 120, 140],
      ['Carina Large 115 IP65', 120, 120, 140],
      ['Carina Small 86 IP65', 120, 120, 140],
      ['Indus 155', 160, 160, 140],
      ['Leo 99', 120, 120, 140],
      ['Lupus BeamSpot 114', 65, 65, 410],
      ['Lupus BeamSpot 228', 65, 65, 410],
      ['Lupus GlowLine 300', 65, 65, 410],
      ['Lupus GlowLine 600', 65, 65, 670],
      ['Lupus GlowLine 900', 65, 65, 970],
      ['Nova Large 91 Track', 203, 203, 203],
      ['Nova Medium 62 Surface', 100, 230, 120],
      ['Nova Medium 62 Suspended', 100, 230, 120],
      ['Nova Medium 62 Track', 100, 230, 120],
      ['Nova Micro 35 Track Pendent', 65, 65, 410],
      ['Nova Micro 35 Track', 100, 230, 120],
      ['Nova Midi 55 Track', 100, 230, 120],
      ['Nova Mini 45 Track Pendent', 65, 65, 410],
      ['Nova Mini 45 Track', 100, 230, 120],
      ['Nova Small 50 Track', 100, 230, 120],
      ['Nova Small 50 Surface', 160, 160, 140],
      ['Pyxis 110', 120, 120, 140],
      ['Ara Cylinder 84 Surface', 100, 230, 120],
      ['Ara Cylinder 84 Suspended', 100, 230, 120],
      ['Moonfull 107', 120, 120, 140],
      ['Moonfull 159', 203, 203, 203],
      ['Orion 92 Surafce', 120, 120, 140],
      ['Orion 137 Surface', 203, 203, 203],
      ['Orion 196 Surface', 203, 203, 203],
      ['Tincan 114 Rod Suspended', 203, 203, 203],
      ['Tincan 114 Surface', 203, 203, 203],
      ['Tincan 114 Suspended', 203, 203, 203],
    ];

    for (const [name, l, w, h] of cases) {
      const dims = getDownlightItemDimsMm(name);
      expect(dims, `Missing dimensions for "${name}"`).not.toBeNull();
      expect([dims!.l, dims!.w, dims!.h], `Wrong dims for "${name}"`).toEqual([l, w, h]);
      expect(isDownlightProduct(name), `Not flagged as downlight: "${name}"`).toBe(true);
    }
  });

  it('treats ARA_SMALL_59, ara_small, and suffixed codes identically to Ara small 59', () => {
    expect(canonicalizeProductText('ARA_SMALL_59')).toBe('ara small 59');
    expect(canonicalizeProductText('ara_small')).toBe('ara small');
    expect(isDownlightProduct('ARA_SMALL_59')).toBe(true);
    expect(isDownlightProduct('6727-ARA_SMALL_59-WH-930-DALI-12W')).toBe(true);
    expect(isDownlightProduct('6727_ara_small_59')).toBe(true);
    expect(isDownlightProduct('leo_99')).toBe(true);
    expect(isDownlightProduct('orion_92_surafce')).toBe(true);
    expect(isDownlightProduct('nova_medium_62_track')).toBe(true);
    expect(isDownlightProduct('lupus_glowline_900')).toBe(true);

    expect(getProfilePcsPerBox('ARA_SMALL_59')).toBe(36);
    expect(getProfilePcsPerBox('6727-ARA_SMALL_59-WH-930-DALI-12W')).toBe(36);
    expect(getProfilePcsPerBox('ara_small')).toBe(36);

    const dimsUpper = getDownlightItemDimsMm('6727-ARA_SMALL_59-WH-930-DALI-12W');
    expect(dimsUpper).toEqual({
      profile: 'Ara small 59- Adjustable Round Trim',
      l: 120,
      w: 120,
      h: 140,
    });
    expect(getDownlightItemDimsMm('ara_small')).toEqual(dimsUpper);
    expect(getDownlightItemDimsMm('orion_92_surafce')?.l).toBe(120);

    // Parser normalization of underscore product names (both numbered and bare top-header codes)
    const page: PageItems = {
      pageNumber: 1,
      pageWidth: 3000,
      pageHeight: 2400,
      items: [
        {
          text: 'DRW NO. - Product Code : 6727_ara_small_59-ADJ-930',
          x: 500,
          y: 2300,
          width: 400,
          height: 12,
          rotation: 0,
          fontName: 'Helvetica',
          pageNumber: 1,
        },
      ],
    };
    expect(extractDrawingNo(page).value).toBe('6727');
    expect(extractProductCode(page).value).toBe('6727_ara_small_59-ADJ-930');
    expect(extractProductName(page).value).toBe('ara small 59');

    const bareHeaderPage: PageItems = {
      pageNumber: 1,
      pageWidth: 3000,
      pageHeight: 2400,
      items: [
        {
          text: 'ARA_SMALL_59-WH-930-DALI',
          x: 500,
          y: 2300,
          width: 400,
          height: 12,
          rotation: 0,
          fontName: 'Helvetica',
          pageNumber: 1,
        },
      ],
    };
    expect(extractDrawingNo(bareHeaderPage).value).toBe('ARA_SMALL_59');
    expect(extractProductCode(bareHeaderPage).value).toBe('ARA_SMALL_59-WH-930-DALI');

    const { drawing: dBareCode } = makeDownlightDrawing('d-bare', '7000', '', 4, 'ARA_SMALL_59');
    expect(extractProductFamily(dBareCode)).toBe('ARA SMALL 59');

    const { drawing } = makeDownlightDrawing('d-u', '6727', 'ara_small_59', 4);
    expect(extractProductFamily(drawing)).toBe('ara small 59');
  });

  it('uses 60x60 downlight cartons with a 16 cm base, growing only when the real 3D stack needs it', () => {
    // 5x Ara small 59 (120x120x140) -> fixed 60x60x16 cm, NOT an odd small box like 60x12x14
    const araSmall = makeDownlightDrawing('d-s59', '7000', 'ARA_SMALL_59', 5);
    const resSmall = computeAutoPack({
      drawings: [araSmall.drawing],
      cells: [araSmall.cell],
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      limits: DEFAULT_PACKING_LIMITS,
    });
    expect(resSmall.boxesToCreate).toHaveLength(1);
    expect(resSmall.boxesToCreate[0]!.dims).toEqual({ l: 60, w: 60, h: 16, unit: 'cm' });

    // 6x Ara Medium 84 (203x203x203) physically need > 16 cm of height,
    // so the 60x60 base grows just enough instead of claiming 60x60x16.
    const araMed = makeDownlightDrawing('d-m84', '7001', 'Ara Medium 84 Fixed Round', 6);
    const resMed = computeAutoPack({
      drawings: [araMed.drawing],
      cells: [araMed.cell],
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      limits: DEFAULT_PACKING_LIMITS,
    });
    expect(resMed.boxesToCreate).toHaveLength(1);
    const medBox = resMed.boxesToCreate[0]!;
    expect(medBox.dims!.l).toBeLessThanOrEqual(62);
    expect(medBox.dims!.w).toBeLessThanOrEqual(62);
    expect(medBox.dims!.h).toBeGreaterThanOrEqual(21);
    expect(resMed.verification.passed).toBe(true);
    expect(
      validateBox(medBox, [araMed.cell], [araMed.drawing], DEFAULT_PACKING_LIMITS, []).errors,
    ).toEqual([]);

    // 4x Lupus GlowLine 900 (65x65x970) -> fixed width 60, fixed height 16, stepped length 98 cm
    const lupus900 = makeDownlightDrawing('d-l900', '7002', 'Lupus GlowLine 900', 4);
    const resLupus = computeAutoPack({
      drawings: [lupus900.drawing],
      cells: [lupus900.cell],
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      limits: DEFAULT_PACKING_LIMITS,
    });
    expect(resLupus.boxesToCreate).toHaveLength(1);
    const lupusBox = resLupus.boxesToCreate[0]!;
    expect(lupusBox.dims).toEqual({ l: 98, w: 60, h: 16, unit: 'cm' });
    expect(
      validateBox(lupusBox, [lupus900.cell], [lupus900.drawing], DEFAULT_PACKING_LIMITS, []).errors,
    ).toEqual([]);
  });

  it('mixes partial downlight drawings into void space left instead of opening separate mostly-empty boxes', () => {
    // 6 different downlight products in partial quantities
    const d1 = makeDownlightDrawing('d1', '7101', 'Ara Medium 84 Fixed Round', 2); // 2 x 203x203x203
    const d2 = makeDownlightDrawing('d2', '7102', 'ara_small', 6); // 6 x 120x120x140
    const d3 = makeDownlightDrawing('d3', '7103', 'Carina Small 86 IP65', 5); // 5 x 120x120x140
    const d4 = makeDownlightDrawing('d4', '7104', 'Nova Medium 62 Track', 4); // 4 x 100x230x120
    const d5 = makeDownlightDrawing('d5', '7105', 'Indus 155', 2); // 2 x 160x160x140
    const d6 = makeDownlightDrawing('d6', '7106', 'Orion 92 Surafce', 3); // 3 x 120x120x140

    const drawings = [d1.drawing, d2.drawing, d3.drawing, d4.drawing, d5.drawing, d6.drawing];
    const cells = [d1.cell, d2.cell, d3.cell, d4.cell, d5.cell, d6.cell];

    // With mixing disabled: 6 separate boxes
    const unmixed = computeAutoPack({
      drawings,
      cells,
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      mergeLeftovers: false,
      limits: DEFAULT_PACKING_LIMITS,
    });
    expect(unmixed.boxesToCreate.length).toBe(6);

    // With mixing enabled: packs across drawings into fixed cartons via remaining void space (<= 2 boxes!)
    const mixed = computeAutoPack({
      drawings,
      cells,
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      mergeLeftovers: true,
      limits: DEFAULT_PACKING_LIMITS,
    });

    expect(mixed.boxesToCreate.length).toBeLessThanOrEqual(2);
    expect(mixed.verification.errors).toEqual([]);
    expect(mixed.verification.passed).toBe(true);

    // 20-piece mismatched 5-drawing downlight pool consolidates from 5 boxes down to 2 fixed 60x60x16 cm boxes
    const stdDrawings = [d2.drawing, d3.drawing, d4.drawing, d5.drawing, d6.drawing];
    const stdCells = [d2.cell, d3.cell, d4.cell, d5.cell, d6.cell];
    const stdMixed = computeAutoPack({
      drawings: stdDrawings,
      cells: stdCells,
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      mergeLeftovers: true,
      limits: DEFAULT_PACKING_LIMITS,
    });
    expect(stdMixed.boxesToCreate.length).toBeLessThanOrEqual(2);
    for (const box of stdMixed.boxesToCreate) {
      expect(box.dims).toEqual({ l: 60, w: 60, h: 16, unit: 'cm' });
    }

    // 14-piece mixed batch (4 drawings) fits completely into ONE fixed 60x60x16 cm carton
    const fit14Drawings = [
      makeDownlightDrawing('f2', '7202', 'ara_small', 4),
      makeDownlightDrawing('f3', '7203', 'Carina Small 86 IP65', 4),
      makeDownlightDrawing('f4', '7204', 'Nova Medium 62 Track', 4),
      makeDownlightDrawing('f5', '7205', 'Indus 155', 2),
    ];
    const singleMixed = computeAutoPack({
      drawings: fit14Drawings.map((x) => x.drawing),
      cells: fit14Drawings.map((x) => x.cell),
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      mergeLeftovers: true,
      limits: DEFAULT_PACKING_LIMITS,
    });
    expect(singleMixed.boxesToCreate).toHaveLength(1);
    expect(singleMixed.boxesToCreate[0]!.dims).toEqual({ l: 60, w: 60, h: 16, unit: 'cm' });
    expect(singleMixed.boxesToCreate[0]!.lines.reduce((s, l) => s + l.qty, 0)).toBe(14);

    const packedTotal = mixed.boxesToCreate.reduce(
      (sum, b) => sum + b.lines.reduce((s, l) => s + l.qty, 0),
      0,
    );
    expect(packedTotal).toBe(22);

    // Every created box physically passes validateBox (dimensions fit verified)
    for (const box of mixed.boxesToCreate) {
      const val = validateBox(box, cells, drawings, DEFAULT_PACKING_LIMITS, []);
      expect(val.errors).toEqual([]);
    }
  });

  it('verifies non-overlapping gravity-supported 3D placements and computes exact remaining void capacity', () => {
    const items: DownlightPackItem[] = [
      ...Array.from({ length: 5 }, (_, i) => ({
        id: `a-${i}`,
        drawingId: 'd-ara',
        drawingNo: '8001',
        family: 'Ara small 59',
        profileLabel: 'Ara small 59 Fixed Round Trim',
        locationId: 'loc-1',
        lightNo: i + 1,
        cellId: 'c1',
        sectionLabel: 'S1',
        areaTag: 'F1',
        dimsMm: { l: 120, w: 120, h: 140 },
        weightKg: 0,
      })),
    ];

    // In a 60x60x16 cm carton, 5 units occupy 1 row (120x600), leaving 480x600 = 20 more slots of 120x120x140!
    const report = analyzeContainerVoidSpace(items, { l: 60, w: 60, h: 16 });
    expect(report).not.toBeNull();
    expect(report!.voidPct).toBeGreaterThan(70);
    const sameSizeFit = report!.fitsForBoxItems[0]!;
    expect(sameSizeFit.additionalFitCount).toBe(20);

    // Check pool placements never overlap each other
    const poolItems: DownlightPackItem[] = [
      ...items,
      ...Array.from({ length: 3 }, (_, i) => ({
        id: `m-${i}`,
        drawingId: 'd-med',
        drawingNo: '8002',
        family: 'Ara Medium 84',
        profileLabel: 'Ara Medium 84 Fixed Round',
        locationId: 'loc-2',
        lightNo: i + 1,
        cellId: 'c2',
        sectionLabel: 'S1',
        areaTag: 'F1',
        dimsMm: { l: 203, w: 203, h: 203 },
        weightKg: 0,
      })),
    ];
    const packed = packDownlightPool(poolItems, { allowMixing: true });
    expect(packed.length).toBe(1);
    const placed = packed[0]!.placed;
    expect(placed.length).toBe(8);

    // Pairwise 3D AABB intersection check (strictly non-overlapping)
    for (let i = 0; i < placed.length; i++) {
      for (let j = i + 1; j < placed.length; j++) {
        const a = placed[i]!;
        const b = placed[j]!;
        const overlapX = a.x < b.x + b.dx && a.x + a.dx > b.x;
        const overlapY = a.y < b.y + b.dy && a.y + a.dy > b.y;
        const overlapZ = a.z < b.z + b.dz && a.z + a.dz > b.z;
        expect(overlapX && overlapY && overlapZ).toBe(false);
      }
    }
    expect(canFitItemsInBox3D(poolItems, packed[0]!.outerDimsCm)).toBe(true);

    // ensureBoxDims sizes manual mixed box via 3D packing instead of straight 25x25
    const dAra = makeDownlightDrawing('d-ara', '8001', 'ara_small', 5);
    const dMed = makeDownlightDrawing('d-med', '8002', 'Ara Medium 84 Fixed Round', 2);
    const manualBox = ensureBoxDims(
      {
        id: 'b-man',
        name: 'Box 1',
        lines: [
          { cellId: dAra.cell.id, qty: 5, areas: [] },
          { cellId: dMed.cell.id, qty: 2, areas: [] },
        ],
      },
      [dAra.cell, dMed.cell],
      DEFAULT_PACKING_LIMITS,
      [dAra.drawing, dMed.drawing],
      [],
    );
    expect(manualBox.boxType).toBe('flat');
    expect(manualBox.dims).toEqual({ l: 60, w: 60, h: 21, unit: 'cm' });
    const suggestedMixed = suggestCompactBoxDimsForItems(poolItems)!;
    expect([suggestedMixed.l, suggestedMixed.w, suggestedMixed.h]).toEqual([60, 60, 21]);
  });

  it('resolves all case/delimiter/abbreviation/electrical-suffix variants and mixes leftovers into carton void space', () => {
    // User-reported format & lowercase / mixed-case / typo / parenthetical / double-prefix variants across families
    const variantCases: Array<[string, number, number, number]> = [
      ['6727-ARA_SMALL_59-ART-WW-12-TUN(2765)-WW-DAL', 120, 120, 140],
      ['6727-ara_small_59-art-ww-12-tun(2765)-ww-dal', 120, 120, 140],
      ['6727-aRa_sMaLl_59-ART-WW-12-TUN(2765)-WW-DAL', 120, 120, 140],
      ['6727-ARA-SMALL-59-FRT-WW-12-DAL', 120, 120, 140],
      ['AraSmall59-ART-930-DAL', 120, 120, 140],
      ['ARA_59_ART_WW_12', 120, 120, 140],
      ['6728-ara_med_84-fst-ww-18-930-dal', 203, 203, 203],
      ['6729-CARINA_LG_115-IP65-930-DAL', 120, 120, 140],
      ['carina-115-ww-nd', 120, 120, 140],
      ['CARINA_SM_86-IP65-940', 120, 120, 140],
      ['tincan-114mm-930-dal', 203, 203, 203],
      ['TIncan 114 Rod Suspended', 203, 203, 203],
      ['tin_can_114_sus', 203, 203, 203],
      ['orion-137mm-sur', 203, 203, 203],
      ['ORION_196mm_SURFACE', 203, 203, 203],
      ['LUPUS-GLOWLINE-900mm-930-DAL', 65, 65, 970],
      ['lupus_glow_line_600_ww_dal', 65, 65, 670],
      ['nova_medium_62_trk_ww', 100, 230, 120],
      ['Nova MEDIUM-TR-62mm', 100, 230, 120],
      ['3233-N0VA(LARGE)-Ø91mm', 203, 203, 203],
      ['3259-NOVA(MEDIUM)-Ø62mm', 100, 230, 120],
      ['NOVA-SMALL-50-SUR-930', 160, 160, 140],
      ['moonfull-159mm-930-dali', 203, 203, 203],
      ['leo_ø99mm_wh_930', 120, 120, 140],
      ['DL_00001_WF_12W', 120, 120, 140],
      ['3696_(a)- DL-00001- WB-14', 120, 120, 140],
      ['3220-1158-SCORPIUS-(DL-00002)', 120, 120, 140],
      ['dl00003-930-dal', 160, 160, 140],
    ];

    for (const [code, l, w, h] of variantCases) {
      const dims = getDownlightItemDimsMm(code);
      expect(dims, `Failed dims lookup for "${code}"`).not.toBeNull();
      expect([dims!.l, dims!.w, dims!.h], `Wrong dims for "${code}"`).toEqual([l, w, h]);
      expect(isDownlightProduct(code), `Not recognized as downlight: "${code}"`).toBe(true);
    }

    expect(getProfilePcsPerBox('6727-aRa_sMaLl_59-ART-WW-12-TUN(2765)-WW-DAL')).toBe(36);
    expect(getProfilePcsPerBox('Nova MEDIUM-TR-62mm')).toBe(24);
    expect(getProfilePcsPerBox('3233-N0VA(LARGE)-Ø91mm')).toBe(20);
    expect(getProfilePcsPerBox('CARINA_LARGE_115-IP65-930-DAL')).toBe(16);
    expect(getProfilePcsPerBox('ara_med_84-fst-ww')).toBe(6);

    // Bare top-header with parenthetical TUN(2765) still parses cleanly
    const parensHeaderPage: PageItems = {
      pageNumber: 1,
      pageWidth: 3000,
      pageHeight: 2400,
      items: [
        {
          text: 'ARA_SMALL_59-ART-WW-12-TUN(2765)-WW-DAL',
          x: 500,
          y: 2300,
          width: 450,
          height: 12,
          rotation: 0,
          fontName: 'Helvetica',
          pageNumber: 1,
        },
      ],
    };
    expect(extractProductCode(parensHeaderPage).value).toBe('ARA_SMALL_59-ART-WW-12-TUN(2765)-WW-DAL');
    expect(extractProductName(parensHeaderPage).value.toLowerCase()).toBe('ara small 59');

    // Hyphenated multi-word downlight code keeps full family name instead of "ARA"
    const hyphenHeaderPage: PageItems = {
      pageNumber: 1,
      pageWidth: 3000,
      pageHeight: 2400,
      items: [
        {
          text: '6727-ARA-SMALL-59-ART-WW-12-TUN(2765)-WW-DAL',
          x: 500,
          y: 2300,
          width: 450,
          height: 12,
          rotation: 0,
          fontName: 'Helvetica',
          pageNumber: 1,
        },
      ],
    };
    expect(extractProductName(hyphenHeaderPage).value.toLowerCase()).toBe('ara small 59');

    // Mixture scenario with full Carina (16/16): full Carina box MUST stay at 16 pcs (never over-stuffed past pcsPerBox),
    // while leftover 4 Ara + 5 Nova merge into 1 mixed leftover box -> 3 boxes total.
    const dwg6727 = makeDownlightDrawing(
      'dl-6727',
      '6727',
      'aRa_sMaLl_59',
      40,
      '6727-aRa_sMaLl_59-ART-WW-12-TUN(2765)-WW-DAL',
    );
    dwg6727.drawing.type = 'DL1';
    const dwgCarina = makeDownlightDrawing(
      'dl-6728',
      '6728',
      'CARINA_LARGE_115-IP65-930-DAL',
      16,
      '6728-CARINA_LARGE_115-IP65-930-DAL',
    );
    const dwgNova = makeDownlightDrawing(
      'dl-6729',
      '6729',
      'Nova MEDIUM-TR-62mm',
      5,
      '6729-Nova MEDIUM-TR-62mm-ww-dal',
    );
    const allDwgs = [dwg6727.drawing, dwgCarina.drawing, dwgNova.drawing];
    const allCells = [dwg6727.cell, dwgCarina.cell, dwgNova.cell];

    const res = computeAutoPack({
      drawings: allDwgs,
      cells: allCells,
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      mergeLeftovers: true,
      limits: DEFAULT_PACKING_LIMITS,
    });

    expect(res.verification.passed).toBe(true);
    expect(res.warnings).toEqual([]);
    expect(res.boxesToCreate).toHaveLength(3);
    const cellDrawingMap = new Map(allCells.map((c) => [c.id, c.drawingId]));
    const carinaBox = res.boxesToCreate.find((b) =>
      b.lines.some((l) => cellDrawingMap.get(l.cellId) === 'dl-6728'),
    );
    const carinaTotalPcs = carinaBox?.lines.reduce((s, l) => s + l.qty, 0);
    expect(carinaTotalPcs).toBe(16);
    expect(res.boxesToCreate.some((b) => b.isMixedDownlight)).toBe(true);
    for (const b of res.boxesToCreate) {
      expect(validateBox(b, allCells, allDwgs, DEFAULT_PACKING_LIMITS, []).errors).toEqual([]);
    }
  });

  it('strictly enforces pcsPerBox shares across mixed leftover downlight cartons', () => {
    // 1) Partial Carina (8/16) + leftover Ara (4/36) + Nova (4/24): 8/16 + 4/36 + 4/24 = 0.778 <= 1.0 (leaves driver/divider clearance) -> 2 cartons total
    const ara40 = makeDownlightDrawing(
      'dl-ara-40',
      '7101',
      'aRa_sMaLl_59',
      40,
      '7101-aRa_sMaLl_59-ART-WW-12-DAL',
    );
    const carina8 = makeDownlightDrawing(
      'dl-car-8',
      '7102',
      'CARINA_LARGE_115-IP65-930-DAL',
      8,
      '7102-CARINA_LARGE_115-IP65-930-DAL',
    );
    const nova4 = makeDownlightDrawing(
      'dl-nov-4',
      '7103',
      'Nova MEDIUM-TR-62mm',
      4,
      '7103-Nova MEDIUM-TR-62mm',
    );

    const resPartial = computeAutoPack({
      drawings: [ara40.drawing, carina8.drawing, nova4.drawing],
      cells: [ara40.cell, carina8.cell, nova4.cell],
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      mergeLeftovers: true,
      limits: DEFAULT_PACKING_LIMITS,
    });
    expect(resPartial.verification.passed).toBe(true);
    expect(resPartial.boxesToCreate).toHaveLength(2);
    const mixedPartial = resPartial.boxesToCreate.find((b) => b.isMixedDownlight);
    expect(mixedPartial?.lines.reduce((s, l) => s + l.qty, 0)).toBe(16);

    // 2) Ara Medium 84 (cap 6) qty 5 (5/6) + Carina 115 (cap 16) qty 10 (10/16):
    // Combined share = 5/6 + 10/16 = 1.458 > 1.0 -> at most 2 Carina join the 5 Ara Medium (5/6 + 2/16 = 0.958 <= 1.0),
    // and the remaining 8 Carina go into a 2nd carton!
    const araMed5 = makeDownlightDrawing(
      'dl-aramed-5',
      '7201',
      'Ara Medium 84 Fixed Square Trimless',
      5,
      '7201-Ara_Medium_84-FST-930',
    );
    const carina10b = makeDownlightDrawing(
      'dl-car-10b',
      '7202',
      'Carina Large 115 IP65',
      10,
      '7202-Carina_Large_115-IP65',
    );

    const resCapSplit = computeAutoPack({
      drawings: [araMed5.drawing, carina10b.drawing],
      cells: [araMed5.cell, carina10b.cell],
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      mergeLeftovers: true,
      limits: DEFAULT_PACKING_LIMITS,
    });
    expect(resCapSplit.verification.passed).toBe(true);
    expect(resCapSplit.boxesToCreate).toHaveLength(2);
    const capByCell = new Map([
      [araMed5.cell.id, 6],
      [carina10b.cell.id, 16],
    ]);
    for (const b of resCapSplit.boxesToCreate) {
      const share = b.lines.reduce((acc, l) => {
        const cap = capByCell.get(l.cellId) ?? 16;
        return acc + l.qty / cap;
      }, 0);
      expect(share).toBeLessThanOrEqual(1.0 + 1e-6);
      expect(
        validateBox(
          b,
          [araMed5.cell, carina10b.cell],
          [araMed5.drawing, carina10b.drawing],
          DEFAULT_PACKING_LIMITS,
          [],
        ).errors,
      ).toEqual([]);
    }
  });

  it('classifies recessed MOONFULL 159 as a downlight (never Curve 28x28x227) and grows its carton with zero warnings', () => {
    const moonfullPage: PageItems = {
      pageNumber: 1,
      pageWidth: 3000,
      pageHeight: 2400,
      items: [
        {
          text: 'DRW NO. - Product Code : 6729-MOONFULL_159-WW-17-940-PR-DAL',
          x: 600,
          y: 2300,
          width: 700,
          height: 14,
          rotation: 0,
          fontName: 'Helvetica',
          pageNumber: 1,
        },
        {
          text: 'Product Name: MOONFULL 159',
          x: 400,
          y: 200,
          width: 400,
          height: 12,
          rotation: 0,
          fontName: 'Helvetica',
          pageNumber: 1,
        },
        {
          text: 'Ship in Sections: 1',
          x: 2200,
          y: 200,
          width: 250,
          height: 12,
          rotation: 0,
          fontName: 'Helvetica',
          pageNumber: 1,
        },
      ],
    };
    expect(isRingDrawing(moonfullPage)).toBe(false);

    const largeRingPage: PageItems = {
      pageNumber: 2,
      pageWidth: 3000,
      pageHeight: 2400,
      items: [
        {
          text: 'DRW NO. - Product Code : 8801-MOONFULL_900-WW-45-930-DAL',
          x: 600,
          y: 2300,
          width: 700,
          height: 14,
          rotation: 0,
          fontName: 'Helvetica',
          pageNumber: 2,
        },
        {
          text: 'Product Name: MOONFULL 900 RING',
          x: 400,
          y: 200,
          width: 400,
          height: 12,
          rotation: 0,
          fontName: 'Helvetica',
          pageNumber: 2,
        },
      ],
    };
    expect(isRingDrawing(largeRingPage)).toBe(true);

    // Even if legacy saved state marked MOONFULL 159 as isRing: true, isDownlightDrawing heals it
    const dlMoon = makeDownlightDrawing(
      'dl-moon-159',
      '6729',
      'MOONFULL 159',
      9,
      '6729-MOONFULL_159-WW-17-940-PR-DAL',
    );
    dlMoon.drawing.type = 'DL3';
    dlMoon.drawing.isRing = true;
    dlMoon.drawing.height = 60;
    dlMoon.cell.length = 159;
    dlMoon.cell.height = 60;

    expect(isDownlightDrawing(dlMoon.drawing)).toBe(true);

    const res = computeAutoPack({
      drawings: [dlMoon.drawing],
      cells: [dlMoon.cell],
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      productMaster: INITIAL_PRODUCT_MASTER,
      profileCatalog: PROFILE_CATALOG,
      mergeLeftovers: true,
      limits: DEFAULT_PACKING_LIMITS,
    });
    expect(res.verification.passed).toBe(true);
    expect(res.boxesToCreate).toHaveLength(1);
    const created = res.boxesToCreate[0]!;
    expect(created).toBeDefined();
    // Nine 203 mm fixtures cannot physically stack inside a 16 cm-high carton:
    // the 60x60 base grows just enough (61x61x21) instead of mislabelling.
    expect(created.dims).toEqual({ l: 61, w: 61, h: 21, unit: 'cm' });

    for (const dims of [
      { l: 61, w: 61, h: 21, unit: 'cm' as const },
      { l: 62, w: 62, h: 22, unit: 'cm' as const },
    ]) {
      const check = validateBox(
        {
          id: 'check-moon',
          origNo: 5,
          name: created.name,
          boxType: created.boxType,
          lines: created.lines,
          dims,
        },
        [dlMoon.cell],
        [dlMoon.drawing],
        DEFAULT_PACKING_LIMITS,
        INITIAL_PRODUCT_MASTER,
        SEED_PACKING_RULES,
        PROFILE_CATALOG,
      );
      expect(check.errors).toEqual([]);
      expect(check.warnings).toEqual([]);
    }
  });

  it('splits NOVA_MEDIUM_62-SM from same-footprint recessed pair (ARA_SMALL_59 + CARINA_SMALL_86) and fixes downlight fit suggestions & full-box void', () => {
    const ara = makeDownlightDrawing(
      'dl-mix-ara',
      '6727',
      'ARA SMALL 59',
      40,
      '6727-ARA_SMALL_59-ART-WW-12-TUN(2765)-WW-DAL',
    );
    const moon = makeDownlightDrawing(
      'dl-mix-moon',
      '6729',
      'MOONFULL 159',
      9,
      '6729-MOONFULL_159-WW-17-940-PR-DAL',
    );
    const carina = makeDownlightDrawing(
      'dl-mix-carina',
      '6730',
      'CARINA SMALL 86 IP65',
      6,
      '6730-CARINA_SMALL_86_IP65-WW-8-930-WW-DAL',
    );
    const nova = makeDownlightDrawing(
      'dl-mix-nova',
      '6731',
      'NOVA MEDIUM 62',
      7,
      '6731-NOVA_MEDIUM_62-SM-WW-8-930-WW-DAL',
    );

    // SM after "MEDIUM 62" must map to surface (230x100x120), NOT small, and resolve master weight (0.44 kg)
    expect(getDownlightItemDimsMm(['NOVA_MEDIUM_62-SM'])?.profile).toBe('Nova Medium 62 Surface');
    const novaSpec = findProfileSpec(['6731-NOVA_MEDIUM_62-SM-WW-8-930-WW-DAL']);
    expect(novaSpec?.pcsPerBox).toBe(24);
    expect(findProductInMaster('NOVA MEDIUM 62', INITIAL_PRODUCT_MASTER)?.unitWeightKg).toBe(0.44);

    // Explicitly verify mixed-group separation: 4 Ara + 6 Carina + 7 Nova must NOT over-cram into 1 box
    const allDwgs = [ara.drawing, moon.drawing, carina.drawing, nova.drawing];
    const allCells = [ara.cell, moon.cell, carina.cell, nova.cell];

    const res = computeAutoPack({
      drawings: allDwgs,
      cells: allCells,
      existingBoxes: [],
      rules: SEED_PACKING_RULES,
      productMaster: INITIAL_PRODUCT_MASTER,
      profileCatalog: PROFILE_CATALOG,
      mergeLeftovers: true,
      limits: DEFAULT_PACKING_LIMITS,
    });
    expect(res.verification.passed).toBe(true);
    expect(res.boxesToCreate).toHaveLength(4);

    // Find the box containing the 6 Carina pieces: it should pair ONLY with the 4 leftover Ara pieces (matching BOX-4)
    const boxWithCarina = res.boxesToCreate.find((b) =>
      b.lines.some((l) => l.cellId === carina.cell.id),
    );
    expect(boxWithCarina).toBeDefined();
    const araQtyInCarinaBox = boxWithCarina!.lines
      .filter((l) => l.cellId === ara.cell.id)
      .reduce((s, l) => s + l.qty, 0);
    const carinaQtyInCarinaBox = boxWithCarina!.lines
      .filter((l) => l.cellId === carina.cell.id)
      .reduce((s, l) => s + l.qty, 0);
    expect(carinaQtyInCarinaBox).toBe(6);
    expect(araQtyInCarinaBox).toBe(4);
    expect(boxWithCarina!.lines.some((l) => l.cellId === nova.cell.id)).toBe(false);

    // Nova Medium 62-SM stays clean in its own 60x60x16 carton (7 pcs total across locations)
    const boxWithNova = res.boxesToCreate.find((b) =>
      b.lines.some((l) => l.cellId === nova.cell.id),
    );
    expect(boxWithNova).toBeDefined();
    expect(boxWithNova!.lines.every((l) => l.cellId === nova.cell.id)).toBe(true);
    expect(boxWithNova!.lines.reduce((s, l) => s + l.qty, 0)).toBe(7);

    for (const b of res.boxesToCreate) {
      expect(
        validateBox(
          b,
          allCells,
          allDwgs,
          DEFAULT_PACKING_LIMITS,
          INITIAL_PRODUCT_MASTER,
          SEED_PACKING_RULES,
          PROFILE_CATALOG,
        ).errors,
      ).toEqual([]);
    }

    // Section fit suggestions use explicit Excel/catalog caps instead of clamping down to geometric sub-grid
    const araSug = computeSectionFitSuggestions(ara.cell, ara.drawing, {
      productMaster: INITIAL_PRODUCT_MASTER,
      rules: SEED_PACKING_RULES,
      limits: DEFAULT_PACKING_LIMITS,
      profileCatalog: PROFILE_CATALOG,
    });
    expect(araSug.recommendedFit).toBe(36);

    const novaSug = computeSectionFitSuggestions(nova.cell, nova.drawing, {
      productMaster: INITIAL_PRODUCT_MASTER,
      rules: SEED_PACKING_RULES,
      limits: DEFAULT_PACKING_LIMITS,
      profileCatalog: PROFILE_CATALOG,
    });
    expect(novaSug.recommendedFit).toBe(24);

    // Full 36/36 Ara carton reports 100% filled and 0 additional pieces
    const fullAraItems: DownlightPackItem[] = Array.from({ length: 36 }, (_, idx) => ({
      drawingId: ara.drawing.id,
      drawingNo: ara.drawing.drawingNo,
      family: 'Ara small 59',
      profileLabel: 'Ara small 59',
      locationId: '',
      lightNo: idx + 1,
      cellId: ara.cell.id,
      sectionLabel: 'S1',
      areaTag: '',
      dimsMm: { l: 120, w: 120, h: 140 },
      weightKg: 0.3,
      pcsPerBox: 36,
    }));
    const fullVoid = analyzeContainerVoidSpace(fullAraItems, { l: 60, w: 60, h: 16 });
    expect(fullVoid?.fillPct).toBe(100);
    expect(fullVoid?.voidPct).toBe(0);
    expect(fullVoid?.fitsForBoxItems.every((f) => f.additionalFitCount === 0)).toBe(true);
  });

  it('heals stale downlight backup state and supports in-app Pcs/box edits with zero warnings or errors', () => {
    const prevState = useStore.getState();
    try {
      // 1) Import backup JSON containing stale isRing: true + wrong 28x28x227 Curve dims for MOONFULL 159
      const dlMoon = makeDownlightDrawing(
        'dl-edit-moon',
        '6729',
        'MOONFULL 159',
        12,
        '6729-MOONFULL_159-WW-17-940-PR-DAL',
      );
      dlMoon.drawing.isRing = true;
      dlMoon.drawing.type = 'DL3';
      dlMoon.cell.shape = 'curved';

      const backupPayload = JSON.stringify({
        drawings: [dlMoon.drawing],
        cells: [dlMoon.cell],
        boxes: [
          {
            id: 'stale-b6',
            origNo: 6,
            name: 'Box 6',
            dims: { l: 28, w: 28, h: 227, unit: 'cm' },
            lines: [
              {
                cellId: dlMoon.cell.id,
                qty: 9,
                areas: [],
              },
            ],
          },
        ],
        currentListName: 'Test Job',
      });

      const importRes = useStore.getState().importBackupJson(backupPayload);
      expect(importRes.success).toBe(true);

      const imported = useStore.getState();
      expect(imported.drawings[0]?.isRing).toBe(false);
      expect(imported.cells[0]?.shape).toBe('straight');
      expect(imported.boxes[0]?.dims).toEqual({ l: 61, w: 61, h: 21, unit: 'cm' });

      // 2) Edit Pcs/box directly via store setDrawingPcsPerBox (e.g. change to 25 pcs/box for testing > default 18)
      useStore.getState().setDrawingPcsPerBox(dlMoon.drawing.id, 25);
      const updated = useStore.getState();

      // Update Box 6 to pack 12 pcs (within user-edited 25 pcs/box) and verify zero warnings/errors
      const baseBox = updated.boxes[0]!;
      const baseLine = baseBox.lines[0]!;
      const editedBox = {
        ...baseBox,
        dims: { l: 61, w: 61, h: 41, unit: 'cm' as const },
        lines: [{ ...baseLine, qty: 12 }],
      };
      const allChecks = validateAllBoxes(
        [editedBox],
        updated.cells,
        updated.drawings,
        updated.packingLimits,
        updated.productMaster,
        updated.packingRules,
        updated.profileCatalog,
      );
      expect(allChecks).toHaveLength(1);
      expect(allChecks[0]?.errors).toEqual([]);
      expect(allChecks[0]?.warnings).toEqual([]);

      // Prospective add check (+13 pcs -> total 25 pcs matching edited cap) produces zero violations
      const prospective = checkProspectiveBoxLimits(
        editedBox,
        updated.cells[0]!,
        13,
        updated.cells,
        updated.drawings,
        updated.packingLimits,
        updated.productMaster,
        updated.packingRules,
        updated.profileCatalog,
      );
      expect(prospective.wouldExceed).toBe(false);
      expect(prospective.violations).toEqual([]);
      expect(prospective.maxStackCapacity).toBe(25);

      // Suggestions reflect the user-edited Pcs/box directly
      const editedSug = computeSectionFitSuggestions(updated.cells[0]!, updated.drawings[0]!, {
        productMaster: updated.productMaster,
        rules: updated.packingRules,
        limits: updated.packingLimits,
        profileCatalog: updated.profileCatalog,
      });
      expect(editedSug.recommendedFit).toBe(25);

      // Reset to 12 and verify Auto-pack packs 12 pcs into 1 box with zero warnings
      useStore.getState().setDrawingPcsPerBox(dlMoon.drawing.id, 12);
      const afterReset = useStore.getState();
      const autoRes = computeAutoPack({
        drawings: afterReset.drawings,
        cells: afterReset.cells,
        existingBoxes: [],
        rules: afterReset.packingRules,
        productMaster: afterReset.productMaster,
        profileCatalog: afterReset.profileCatalog,
        mergeLeftovers: true,
        limits: afterReset.packingLimits,
      });
      expect(autoRes.verification.passed).toBe(true);
      expect(autoRes.boxesToCreate).toHaveLength(1);
      expect(autoRes.boxesToCreate[0]?.lines.reduce((s, l) => s + l.qty, 0)).toBe(12);
    } finally {
      useStore.setState({
        drawings: prevState.drawings,
        cells: prevState.cells,
        boxes: prevState.boxes,
        packingRules: prevState.packingRules,
        profileCatalog: prevState.profileCatalog,
        productMaster: prevState.productMaster,
        packingLimits: prevState.packingLimits,
        currentListName: prevState.currentListName,
      });
    }
  });

  it('drops empty untouched Box 1 on auto-pack, skips red flags & separate driver boxes, and grows the downlight carton when needed', () => {
    // 1) Empty untouched Box 1 should NOT remain 0 pcs while auto-pack creates Box 2+
    const dwg = makeDownlightDrawing('dl-fix-1', '9001', 'ara_small_59', 36);
    dwg.drawing.driverSpec = 'DALI (1x)';
    const emptyBox1 = {
      id: 'empty-b1',
      origNo: 1,
      name: 'Box 1',
      dims: { l: 0, w: 25, h: 25, unit: 'cm' },
      lines: [],
    };
    const sepDriverRules = [
      ...SEED_PACKING_RULES,
      {
        id: 'sep-drv-rule',
        family: 'ara small 59',
        pcsPerBox: 36,
        boxWidth: 60,
        boxHeight: 16,
        margin: 10,
        keepSectionsTogether: true,
        driversInBox: false, // Even if false, never create an extra "(Drivers)" box
      },
    ];

    const res = computeAutoPack({
      drawings: [dwg.drawing],
      cells: [dwg.cell],
      existingBoxes: [emptyBox1],
      rules: sepDriverRules,
      mergeLeftovers: true,
      repackAll: false,
      limits: DEFAULT_PACKING_LIMITS,
    });

    expect(res.keptBoxes).toHaveLength(0);
    expect(res.removedBoxIds).toContain('empty-b1');
    expect(res.boxesToCreate).toHaveLength(1);
    const created = res.boxesToCreate[0]!;
    expect(created.name).toBe('Box 1');
    expect(created.origNo).toBe(1);
    expect(created.dims).toEqual({ l: 60, w: 60, h: 36, unit: 'cm' });
    // No Red Flag warning when callout unrecognized, and no separate "(Drivers)" box
    expect(created.accessoriesWarning).toBe(false);
    expect(res.boxesToCreate.some((b) => b.name.includes('Drivers'))).toBe(false);
    expect(created.note).toBe('WITH DRIVER (36 PCS)');

    // Also verify store.applyAutoPack removes empty untouched Box 1 (no 0-pc Box 1 stranded)
    useStore.getState().clearAll();
    useStore.setState({
      drawings: [dwg.drawing],
      cells: [dwg.cell],
      boxes: [emptyBox1],
      nextBoxOrigNo: 2,
    });
    useStore.getState().applyAutoPack(res.boxesToCreate, false);
    const storeBoxes = useStore.getState().boxes;
    expect(storeBoxes).toHaveLength(1);
    expect(storeBoxes[0]!.name).toBe('Box 1');
    expect(storeBoxes[0]!.lines.reduce((s, l) => s + l.qty, 0)).toBe(36);
    useStore.getState().clearAll();

    // 2) Non-empty Box 1 is kept untouched
    const partialDwg = makeDownlightDrawing('dl-fix-2', '9002', 'ara_small_59', 10);
    const packedBox1 = {
      id: 'packed-b1',
      origNo: 1,
      name: 'Box 1',
      dims: { l: 60, w: 60, h: 16, unit: 'cm' },
      lines: [{ cellId: partialDwg.cell.id, locationId: 'dl-fix-2-loc-1', qty: 2, areas: [] }],
    };
    const resKeepPacked = computeAutoPack({
      drawings: [partialDwg.drawing],
      cells: [partialDwg.cell],
      existingBoxes: [packedBox1],
      rules: SEED_PACKING_RULES,
      mergeLeftovers: true,
      repackAll: false,
      limits: DEFAULT_PACKING_LIMITS,
    });
    expect(resKeepPacked.keptBoxes).toHaveLength(1);
    expect(resKeepPacked.boxesToCreate[0]!.name).toBe('Box 2');

    // 3) 60x60x16 cm validation accepts 10-20 mm tolerance (58-62 x 58-62 x 14-18)
    // for the 25 pcs that physically fit one layer, and rejects undersize/over-cap cartons.
    const valExact = validateBox(
      { id: 'v1', name: 'Box 1', dims: { l: 60, w: 60, h: 16, unit: 'cm' }, lines: [{ cellId: dwg.cell.id, qty: 25, areas: [] }] },
      [dwg.cell],
      [dwg.drawing],
      DEFAULT_PACKING_LIMITS,
      [],
    );
    expect(valExact.errors).toEqual([]);
    expect(valExact.warnings.filter((w) => w.includes('oversize'))).toEqual([]);

    const valMinTol = validateBox(
      { id: 'v2', name: 'Box 2', dims: { l: 58, w: 58, h: 14, unit: 'cm' }, lines: [{ cellId: dwg.cell.id, qty: 25, areas: [] }] },
      [dwg.cell],
      [dwg.drawing],
      DEFAULT_PACKING_LIMITS,
      [],
    );
    expect(valMinTol.errors).toEqual([]);

    const valMaxTol = validateBox(
      { id: 'v3', name: 'Box 3', dims: { l: 62, w: 62, h: 18, unit: 'cm' }, lines: [{ cellId: dwg.cell.id, qty: 25, areas: [] }] },
      [dwg.cell],
      [dwg.drawing],
      DEFAULT_PACKING_LIMITS,
      [],
    );
    expect(valMaxTol.errors).toEqual([]);
    expect(valMaxTol.warnings.filter((w) => w.includes('oversize'))).toEqual([]);

    const valUnderTol = validateBox(
      { id: 'v4', name: 'Box 4', dims: { l: 55, w: 55, h: 12, unit: 'cm' }, lines: [{ cellId: dwg.cell.id, qty: 25, areas: [] }] },
      [dwg.cell],
      [dwg.drawing],
      DEFAULT_PACKING_LIMITS,
      [],
    );
    expect(valUnderTol.errors.some((e) => e.includes('smaller than needed'))).toBe(true);

    const valOverCap = validateBox(
      { id: 'v5', name: 'Box 5', dims: { l: 60, w: 60, h: 16, unit: 'cm' }, lines: [{ cellId: dwg.cell.id, qty: 37, areas: [] }] },
      [dwg.cell],
      [dwg.drawing],
      DEFAULT_PACKING_LIMITS,
      [],
    );
    expect(
      valOverCap.errors.some(
        (e) =>
          e.includes('capacity exceeded') ||
          e.includes('cannot physically fit') ||
          e.includes('smaller than needed'),
      ),
    ).toBe(true);
  });
});
