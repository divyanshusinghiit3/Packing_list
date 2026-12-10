import { describe, it, expect } from 'vitest';
import { computeSectionFitSuggestions } from '../stackingSuggestions';
import type { SectionCell, Drawing } from '../types';
import { SEED_PACKING_RULES } from '../packingRules';
import { INITIAL_PRODUCT_MASTER } from '../productMaster';
import { DEFAULT_PACKING_LIMITS } from '../limits';

describe('Stacking & Fit Suggestions', () => {
  const dummyDrawing: Drawing = {
    id: 'dwg-1',
    drawingNo: 'DWG-101',
    rev: 'A',
    productCode: 'LPL1SASY-2000',
    productName: 'LPL1SASY',
    type: 'Pendant',
    leadCode: 'LC1',
    client: 'Client A',
    date: '2026-01-01',
    qty: 10,
    sectionsCount: 1,
    areas: [],
    locations: [],
    height: 80,
    overallLengths: [2000],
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

  const dummyCell: SectionCell = {
    id: 'cell-1',
    drawingId: 'dwg-1',
    label: 'S1',
    length: 2000,
    parts: [],
    partsNote: '',
    totalQty: 10,
    remainingQty: 10,
    height: 80,
    confidence: 'high',
  };

  it('computes stacking suggestions in every manner for linear profile', () => {
    const res = computeSectionFitSuggestions(dummyCell, dummyDrawing, {
      productMaster: INITIAL_PRODUCT_MASTER,
      rules: SEED_PACKING_RULES,
      limits: DEFAULT_PACKING_LIMITS,
    });

    expect(res.family).toBe('LPL1SASY');
    expect(res.sectionLengthMm).toBe(2000);
    expect(res.maxPhysicalFit).toBeGreaterThan(0);
    expect(res.maxWeightFit).toBeGreaterThan(0);
    expect(res.recommendedFit).toBeGreaterThan(0);
    expect(res.allManners.length).toBeGreaterThanOrEqual(4);

    const standardManner = res.allManners.find((m) => m.name.includes('Standard'));
    expect(standardManner).toBeDefined();
    expect(standardManner!.capacity).toBeGreaterThan(0);

    const rotatedManner = res.allManners.find((m) => m.name.includes('Turned'));
    expect(rotatedManner).toBeDefined();
    expect(rotatedManner!.capacity).toBeGreaterThan(0);

    const weightManner = res.allManners.find((m) => m.name.includes('Weight'));
    expect(weightManner).toBeDefined();

    expect(res.suggestedBoxDims.l).toBeGreaterThanOrEqual(200);
  });

  it('computes flat nested manner for curved / arc fixtures', () => {
    const arcDrawing: Drawing = {
      ...dummyDrawing,
      productName: 'LPL1M',
      productCode: 'LPL1M-S-2500',
    };
    const arcCell: SectionCell = {
      ...dummyCell,
      shape: 'curved',
      radius: 1200,
      length: 1500,
    };

    const res = computeSectionFitSuggestions(arcCell, arcDrawing, {
      productMaster: INITIAL_PRODUCT_MASTER,
      rules: SEED_PACKING_RULES,
      limits: DEFAULT_PACKING_LIMITS,
    });

    const flatManner = res.allManners.find((m) => m.name.includes('Flat Nested'));
    expect(flatManner).toBeDefined();
    expect(flatManner!.layers).toBeDefined();
    expect(flatManner!.piecesPerLayer).toBeDefined();
  });

  it('uses trained factory data when available', () => {
    const sptDrawing: Drawing = {
      ...dummyDrawing,
      productName: 'SPT60',
      productCode: 'SPT60-RT-1050',
    };

    const res = computeSectionFitSuggestions(dummyCell, sptDrawing, {
      productMaster: INITIAL_PRODUCT_MASTER,
      rules: SEED_PACKING_RULES,
      limits: DEFAULT_PACKING_LIMITS,
    });

    expect(res.trainedStats).toBeDefined();
    expect(res.trainedStats?.medianPcs).toBe(3);
  });
});
