import { describe, it, expect } from 'vitest';
import type { PageItems } from '../text-items';
import { extractSectionsCount, extractOverallLength } from '../field-extractors';
import { extractSections } from '../section-parser';
import { analyzeDrawingLengths } from '../../model/lengthReader';

function makePage(items: Array<{ text: string; x?: number; y?: number; width?: number }>): PageItems {
  return {
    pageNumber: 1,
    pageWidth: 3508,
    pageHeight: 2480,
    items: items.map((it, idx) => ({
      text: it.text,
      x: it.x ?? 100,
      y: it.y ?? 1000 + idx * 20,
      width: it.width ?? 100,
      height: 12,
      fontName: 'Arial',
      rotation: 0,
      pageNumber: 1,
    })),
  };
}

describe('DWG 6462 investigation', () => {
  it('tests extraction with DWG 6462 items', () => {
    const page = makePage([
      { text: 'Type:', x: 60, y: 2400 },
      { text: 'Qty: 12', x: 200, y: 2400 },
      { text: 'DRW NO. - Product Code : 6462-FB-S-2400mm-940-DALI-30W/m(UP)-RAL9016', x: 600, y: 2400 },

      { text: '3 End Cap', x: 300, y: 1800 },
      { text: '2370 EC', x: 1000, y: 1800 },
      { text: '2376 Overall Length', x: 1000, y: 1750 },
      { text: '3 End Cap', x: 1700, y: 1800 },

      { text: '1155 Suspension Distance', x: 800, y: 1650 },
      { text: '1155 Suspension Distance', x: 1300, y: 1650 },

      { text: 'Top View', x: 1000, y: 1550 },
      { text: '1102 HC-1', x: 800, y: 1450 },
      { text: '1102 HC-2', x: 1300, y: 1450 },

      { text: 'NOTES:', x: 2500, y: 1000 },
      { text: 'EC- Extrusion cutting', x: 2500, y: 950 },
      { text: 'HC- Heatsink cuttting', x: 2500, y: 900 },
      { text: 'DC- Diffuser cutting', x: 2500, y: 850 },
      { text: 'LC- Lid Cutting', x: 2500, y: 800 },

      { text: 'Job/Client Name: Mr. Manoj Khemka Residence', x: 400, y: 400 },
      { text: 'Lead Code: 2052', x: 400, y: 350 },
      { text: 'Product Name: FB', x: 400, y: 300 },
      { text: 'Ship in Sections: 1', x: 2200, y: 350 },
      { text: 'Finish: RAL9016 (WHITE)', x: 2200, y: 400 },
    ]);

    const countRes = extractSectionsCount(page);
    console.log('COUNT RES:', countRes);

    const secRes = extractSections(page, countRes.value);
    console.log('SEC RES:', secRes);

    expect(countRes.value).toBe(1);
    expect(secRes.value.length).toBe(1);
    expect(secRes.value[0]!.length).toBe(2370);

    const overallRes = extractOverallLength(page);
    expect(overallRes.value[0]).toBe(2376);

    // Test length analysis
    const drawing = {
      id: 'dwg-6462',
      drawingNo: '6462',
      productCode: '6462-FB-S-2400mm-940-DALI-30W/m(UP)-RAL9016',
      productName: 'FB',
      sectionsCount: countRes.value,
      overallLengths: overallRes.value,
      qty: 12,
      areas: [],
      isRing: false,
    } as any;

    const cell = {
      id: 'c1',
      drawingId: 'dwg-6462',
      label: 'S1',
      length: secRes.value[0]!.length,
      parts: secRes.value[0]!.parts,
      partsNote: secRes.value[0]!.partsNote,
      totalQty: 12,
      remainingQty: 12,
      height: 42,
      confidence: 'high' as const,
      type: 'FB',
      area: '',
    };

    const lenAnalysis = analyzeDrawingLengths(drawing, [drawing], [cell]);
    console.log('LENGTH ANALYSIS:', lenAnalysis);

    expect(lenAnalysis.checksumBadge).toBe('verified');
    expect(lenAnalysis.checksumPassed).toBe(true);
    expect(lenAnalysis.lengthA).toBe(2400);
    expect(lenAnalysis.lengthB).toBe(2376);
    expect(lenAnalysis.sections[0]!.lengthMm).toBe(2370);
  });
});
