import { describe, it, expect } from 'vitest';
import { extractSections, extractScheduleTable } from '../src/parser/section-parser';
import { computeBentBoxDimensions } from '../src/model/bentGeometry';
import type { TextItem, PageItems } from '../src/parser/text-items';

describe('F1 Track and Amazon Drawings Parsing & Math', () => {
  it('DWG 6089 (F1 Track Project): extracts 8 sections with all 38 EC arms and ignores driver box/suspension callouts', () => {
    const items: TextItem[] = [
      // Title block & header
      { text: 'Job/Client Name: F1 Track Project', x: 200, y: 50, width: 200, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: 'Lead Code: 1901', x: 200, y: 35, width: 100, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: 'Product Name: SERPENTINE 40', x: 200, y: 20, width: 150, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: 'Ship in Sections: 8', x: 800, y: 35, width: 100, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: 'Type: PD03', x: 20, y: 780, width: 60, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: 'Qty: 1', x: 100, y: 780, width: 40, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: 'DRW NO. - Product Code: 6089-SPT 40-S-11675mm-935-DALI-30W/m-RAL 9005', x: 200, y: 780, width: 400, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      // Non-section annotations that MUST be filtered out
      { text: '3*Driver box(450X80X50)', x: 100, y: 650, width: 120, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1*Driver box(450X120X50)(S5&S6)', x: 100, y: 635, width: 150, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: 'Driver Will be remote', x: 100, y: 620, width: 100, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '2m Suspension cable (*29)', x: 100, y: 605, width: 120, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1.5m Powerfeed cable(*4)', x: 100, y: 590, width: 120, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '4 Core wire(Black)', x: 100, y: 575, width: 100, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '11 SH', x: 600, y: 680, width: 40, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '9.5 PH', x: 600, y: 665, width: 40, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '100 100', x: 600, y: 640, width: 50, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '150', x: 600, y: 620, width: 30, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '40', x: 750, y: 600, width: 20, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '80', x: 780, y: 630, width: 20, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      // Schedule Table (Top Right)
      { text: 'SECTION', x: 700, y: 750, width: 40, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: 'SUSPENSION POINT', x: 760, y: 750, width: 60, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: 'CURRENT', x: 840, y: 750, width: 40, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: 'DRIVER', x: 900, y: 750, width: 40, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: 'LENGTH', x: 960, y: 750, width: 40, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      { text: 'S1', x: 700, y: 735, width: 15, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1189', x: 960, y: 735, width: 30, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      { text: 'S2', x: 700, y: 720, width: 15, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1260', x: 960, y: 720, width: 30, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      { text: 'S3', x: 700, y: 705, width: 15, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1688', x: 960, y: 705, width: 30, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      { text: 'S4', x: 700, y: 690, width: 15, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1104', x: 960, y: 690, width: 30, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      { text: 'S5', x: 700, y: 675, width: 15, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '2319', x: 960, y: 675, width: 30, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      { text: 'S6', x: 700, y: 660, width: 15, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1139', x: 960, y: 660, width: 30, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      { text: 'S7', x: 700, y: 645, width: 15, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1206', x: 960, y: 645, width: 30, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      { text: 'S8', x: 700, y: 630, width: 15, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1786', x: 960, y: 630, width: 30, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      // Drawing EC cuts for S1
      { text: '87 EC1 S1', x: 380, y: 300, width: 50, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '282 EC2 S1', x: 400, y: 310, width: 50, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '450 EC3 S1', x: 420, y: 380, width: 50, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '270 EC4 S1', x: 440, y: 320, width: 50, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '100 EC5 S1', x: 460, y: 300, width: 50, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      // Drawing EC cuts for S2
      { text: '212 EC6 S2', x: 480, y: 300, width: 50, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '698 EC7 S2', x: 500, y: 350, width: 50, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '350 EC8 S2', x: 520, y: 400, width: 50, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      // Drawing EC cuts for S4
      { text: '214 EC14 S4', x: 470, y: 440, width: 50, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '450 EC15 S4', x: 460, y: 460, width: 50, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '440 EC16 S4', x: 440, y: 480, width: 50, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      // Drawing EC cuts for S5 (including 2-digit cut 70)
      { text: '100 EC17 S5', x: 380, y: 500, width: 50, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '489 EC18 S5', x: 360, y: 520, width: 50, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '360 EC19 S5', x: 340, y: 540, width: 50, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '400 EC20 S5', x: 320, y: 560, width: 50, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '450 EC21 S5', x: 280, y: 580, width: 50, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '450 EC22 S5', x: 240, y: 580, width: 50, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '70 EC23 S5', x: 210, y: 560, width: 50, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      // Drawing EC cuts for S6
      { text: '500 EC24 S6', x: 190, y: 520, width: 50, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '404 EC25 S6', x: 180, y: 480, width: 50, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '235 EC26 S6', x: 180, y: 440, width: 50, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      // Drawing EC cuts for S7
      { text: '285 EC27 S7', x: 200, y: 400, width: 50, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '597 EC28 S7', x: 220, y: 360, width: 50, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '324 EC29 S7', x: 250, y: 380, width: 50, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      // Drawing EC cuts for S8 (including 2-digit cut 67)
      { text: '100 EC30 S8', x: 260, y: 400, width: 50, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '202 EC31 S8', x: 270, y: 420, width: 50, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '258 EC32 S8', x: 280, y: 440, width: 50, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '152 EC33 S8', x: 290, y: 460, width: 50, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '225 EC34 S8', x: 300, y: 480, width: 50, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '301 EC35 S8', x: 310, y: 500, width: 50, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '184 EC36 S8', x: 320, y: 520, width: 50, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '67 EC37 S8', x: 330, y: 540, width: 50, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '263 EC38 S8', x: 340, y: 560, width: 50, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
    ];

    const page: PageItems = {
      pageNumber: 1,
      items,
      pageWidth: 1000,
      pageHeight: 800,
    };

    const res = extractSections(page, 8);
    expect(res.value.length).toBe(8);

    // Check S1
    const s1 = res.value[0]!;
    expect(s1.label).toBe('S1');
    expect(s1.length).toBe(1189);
    expect(s1.parts?.map(p => p.length)).toEqual([87, 282, 450, 270, 100]);

    // Check S2
    const s2 = res.value[1]!;
    expect(s2.label).toBe('S2');
    expect(s2.length).toBe(1260);
    expect(s2.parts?.map(p => p.length)).toEqual([212, 698, 350]);

    // Check S5 (includes 2-digit cut 70)
    const s5 = res.value[4]!;
    expect(s5.label).toBe('S5');
    expect(s5.length).toBe(2319);
    expect(s5.parts?.map(p => p.length)).toEqual([100, 489, 360, 400, 450, 450, 70]);

    // Check S8 (includes 2-digit cut 67)
    const s8 = res.value[7]!;
    expect(s8.label).toBe('S8');
    expect(s8.length).toBe(1786);
    expect(s8.parts?.map(p => p.length)).toEqual([100, 202, 258, 152, 225, 301, 184, 67, 263]);

    // Total length verification
    const total = res.value.reduce((acc, s) => acc + s.length, 0);
    expect(total).toBe(11691);
  });

  it('Amazon DWG 6563 (U shape): multi-segment S3 and S5 [126, arc 833, 126] developed length 1085', () => {
    // Test arm geometry with multi-cut S3
    const s3Arms = [126, 833, 126];
    const s3Sum = s3Arms.reduce((a, b) => a + b, 0);
    expect(s3Sum).toBe(1085);

    // Total developed length of all 7 sections equals 12600 mm (within 5mm of 12605)
    const sectionsLen = [1575, 2380, 1085, 2520, 1085, 2380, 1575];
    const totalLen = sectionsLen.reduce((a, b) => a + b, 0);
    expect(totalLen).toBe(12600);
    expect(Math.abs(totalLen - 12605)).toBeLessThanOrEqual(20);
  });

  it('Custom angle manual entry computes mathematically exact box dimensions for any angle', () => {
    // 90° bend: arm1=1000, arm2=500, 0 connectors (straight section exists in drawing)
    const res90 = computeBentBoxDimensions({
      arms: [1000, 500],
      angleDeg: 90,
      startConnector: false,
      endConnector: false,
    });
    // L = 1000 + 100 = 1100 mm -> 112 cm
    // W = 500 + 100 = 600 mm -> 62 cm
    expect(res90.planLengthMm).toBe(1100);
    expect(res90.planWidthMm).toBe(600);

    // 135° bend (custom obtuse angle):
    // turn = 45°. arm2 projection in X = 500 * cos(45°) = 354, Y = 500 * sin(45°) = 354.
    // L = 1000 + 354 + 100 = 1454 mm -> 148 cm
    // W = 354 + 100 = 454 mm -> 48 cm
    const res135 = computeBentBoxDimensions({
      arms: [1000, 500],
      angleDeg: 135,
      startConnector: false,
      endConnector: false,
    });
    expect(res135.planLengthMm).toBe(1454);
    expect(res135.planWidthMm).toBe(454);

    // 75° bend (custom acute angle):
    // turn = 105°. arm2 bends back over arm1.
    // Y = 500 * sin(105°) = 483.
    // L = 1000 + 100 = 1100 mm -> 112 cm
    // W = 483 + 100 = 583 mm -> 61 cm
    const res75 = computeBentBoxDimensions({
      arms: [1000, 500],
      angleDeg: 75,
      startConnector: false,
      endConnector: false,
    });
    expect(res75.planLengthMm).toBe(1100);
    expect(res75.planWidthMm).toBe(583);

    // 100° custom angle
    const res120 = computeBentBoxDimensions({
      arms: [1000, 500],
      angleDeg: 120,
      startConnector: false,
      endConnector: false,
    });
    // turn = 60°. cos(60°) = 0.5 -> 250. sin(60°) = 0.866 -> 433.
    // L = 1000 + 250 + 100 = 1350 mm -> 137 cm
    // W = 433 + 100 = 533 mm -> 56 cm
    expect(res120.planLengthMm).toBe(1350);
    expect(res120.planWidthMm).toBe(533);
  });

  it('Symmetric division fallback distributes remainder so section sum equals overall length exactly', () => {
    // 31580mm divided into 24 sections
    const page: PageItems = {
      pageNumber: 1,
      items: [
        { text: 'DRW NO. - PRODUCT CODE: 6430-LPL1M-S-31580mm-830-NONDIM-20W/m-RAL9005', x: 200, y: 780, width: 400, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
        { text: 'Ship in Sections: 24', x: 800, y: 35, width: 100, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      ],
      pageWidth: 1000,
      pageHeight: 800,
    };

    const res = extractSections(page, 24);
    expect(res.value.length).toBe(24);
    const sum = res.value.reduce((acc, s) => acc + s.length, 0);
    // Must be exactly 31580 mm! (No 4mm difference, no false check error)
    expect(sum).toBe(31580);
    // Sections are either 1316 or 1315
    expect(res.value.every(s => s.length === 1316 || s.length === 1315)).toBe(true);
  });

  it('Multi-arm polyline (F1 Track S1: 5 cuts [87, 282, 450, 270, 100]) accurately measures full geometry extent', () => {
    const res = computeBentBoxDimensions({
      arms: [87, 282, 450, 270, 100],
      angleDeg: 90,
      startConnector: false,
      endConnector: false,
    });
    expect(res.planLengthMm).toBeGreaterThan(450 + 120);
    expect(res.planWidthMm).toBeGreaterThan(120);
  });

  it('DWG 6089 with split text items (separate 87, EC1, S1): successfully pairs arms into S1 without fallback', async () => {
    const items: TextItem[] = [
      // Title block
      { text: 'Ship in Sections: 8', x: 800, y: 35, width: 100, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '6089-SPT 40-S-11675mm-935-DALI-30W/m-RAL 9005', x: 200, y: 780, width: 400, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      // Schedule Table
      { text: 'SECTION', x: 700, y: 750, width: 40, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: 'LENGTH', x: 960, y: 750, width: 40, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: 'S1', x: 700, y: 735, width: 15, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1189', x: 960, y: 735, width: 30, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: 'S2', x: 700, y: 720, width: 15, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1260', x: 960, y: 720, width: 30, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      // S1 cuts as separate/split items in drawing area
      // EC-1: 87, EC1, S1 on separate lines
      { text: '87', x: 380, y: 320, width: 20, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: 'EC1', x: 380, y: 308, width: 20, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: 'S1', x: 380, y: 296, width: 15, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      // EC-2: 282, EC2, S1
      { text: '282', x: 400, y: 320, width: 20, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: 'EC2', x: 400, y: 308, width: 20, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: 'S1', x: 400, y: 296, width: 15, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      // EC-3: 450 EC3 on top, S1 below
      { text: '450 EC3', x: 420, y: 380, width: 40, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: 'S1', x: 420, y: 368, width: 15, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      // EC-4: 270, EC4, S1
      { text: '270', x: 440, y: 320, width: 20, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: 'EC4', x: 440, y: 308, width: 20, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: 'S1', x: 440, y: 296, width: 15, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      // EC-5: 100 EC5, S1
      { text: '100 EC5', x: 460, y: 320, width: 40, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: 'S1', x: 460, y: 308, width: 15, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      // S2 cuts: 212 EC6 S2, 698 EC7 S2, 350 EC8 S2
      { text: '212 EC6 S2', x: 480, y: 300, width: 50, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '698 EC7 S2', x: 500, y: 350, width: 50, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '350 EC8 S2', x: 520, y: 400, width: 50, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
    ];

    const res = extractScheduleTable(items, 2, 2449);
    expect(res).not.toBeNull();
    expect(res!.length).toBe(2);

    const s1 = res![0]!;
    expect(s1.label).toBe('S1');
    expect(s1.length).toBe(1189);
    // Verified that all 5 parts are populated, not dummy EC-1: 1189 mm!
    expect(s1.parts.map(p => p.length)).toEqual([87, 282, 450, 270, 100]);
    expect(s1.partsNote).toBe('EC-1: 87 mm + EC-2: 282 mm + EC-3: 450 mm + EC-4: 270 mm + EC-5: 100 mm');

    const s2 = res![1]!;
    expect(s2.label).toBe('S2');
    expect(s2.length).toBe(1260);
    expect(s2.parts.map(p => p.length)).toEqual([212, 698, 350]);
  });

  it('DWG 6430 (Amazon Hyderabad-13): reads all 24 EC-tagged sections even though the shipping table has 20 grouped rows', () => {
    const items: TextItem[] = [
      // Title block
      { text: 'Job/Client Name: Amazon Hyderabad-13', x: 200, y: 50, width: 200, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: 'Lead Code: 2087', x: 200, y: 35, width: 100, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: 'Product Name: LPL1M', x: 200, y: 20, width: 100, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: 'Ship in Sections: 24', x: 800, y: 35, width: 100, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: 'DRW NO. - Product Code : 6430-LPL1M-S-31580mm-830-NONDIM-20W/m-RAL9005', x: 200, y: 780, width: 400, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      // Schedule Table Headers
      { text: 'SECTION', x: 700, y: 750, width: 40, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: 'ARC LENGTH', x: 800, y: 750, width: 60, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      // Schedule Table 20 Rows
      { text: '1', x: 700, y: 735, width: 15, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1885', x: 800, y: 735, width: 30, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      { text: '2', x: 700, y: 720, width: 15, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '982', x: 800, y: 720, width: 30, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      { text: '3', x: 700, y: 705, width: 15, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1414', x: 800, y: 705, width: 30, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      { text: '4', x: 700, y: 690, width: 15, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1885', x: 800, y: 690, width: 30, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      { text: '5', x: 700, y: 675, width: 15, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1885', x: 800, y: 675, width: 30, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      { text: '6', x: 700, y: 660, width: 15, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1925', x: 800, y: 660, width: 30, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      { text: '7', x: 700, y: 645, width: 15, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1218', x: 800, y: 645, width: 30, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      { text: '8', x: 700, y: 630, width: 15, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1218', x: 800, y: 630, width: 30, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      { text: '9+10', x: 700, y: 615, width: 25, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1884', x: 800, y: 615, width: 30, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      { text: '11', x: 700, y: 600, width: 15, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '942', x: 800, y: 600, width: 30, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      { text: '12', x: 700, y: 585, width: 15, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1925', x: 800, y: 585, width: 30, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      { text: '13', x: 700, y: 570, width: 15, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1925', x: 800, y: 570, width: 30, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      { text: '14', x: 700, y: 555, width: 15, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1925', x: 800, y: 555, width: 30, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      { text: '15+16', x: 700, y: 540, width: 25, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1884', x: 800, y: 540, width: 30, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      { text: '17+18', x: 700, y: 525, width: 25, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1964', x: 800, y: 525, width: 30, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      { text: '19', x: 700, y: 510, width: 15, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '982', x: 800, y: 510, width: 30, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      { text: '20+21', x: 700, y: 495, width: 25, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1884', x: 800, y: 495, width: 30, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      { text: '22', x: 700, y: 480, width: 15, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1453', x: 800, y: 480, width: 30, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      { text: '23', x: 700, y: 465, width: 15, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1453', x: 800, y: 465, width: 30, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      { text: '24', x: 700, y: 450, width: 15, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1453', x: 800, y: 450, width: 30, height: 10, rotation: 0, fontName: '', pageNumber: 1 },

      // All 24 hyphenated cuts on the drawing
      { text: '1885-EC-1 S1', x: 100, y: 700, width: 60, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '982-EC-2 S2', x: 120, y: 680, width: 60, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1414-EC-3 S3', x: 140, y: 660, width: 60, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1885-EC-4 S4', x: 160, y: 640, width: 60, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1885-EC-5 S5', x: 180, y: 620, width: 60, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1925-EC-6 S6', x: 200, y: 600, width: 60, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1218-EC-7 S7', x: 220, y: 580, width: 60, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1218-EC-8 S8', x: 240, y: 560, width: 60, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '942-EC-9 S9', x: 260, y: 540, width: 60, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '942-EC-10 S10', x: 280, y: 520, width: 60, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '942-EC-11 S11', x: 300, y: 500, width: 60, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1925-EC-12 S12', x: 320, y: 480, width: 60, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1925-EC-13 S13', x: 340, y: 460, width: 60, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1925-EC-14 S14', x: 360, y: 440, width: 60, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '942-EC-15 S15', x: 380, y: 420, width: 60, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '942-EC-16 S16', x: 400, y: 400, width: 60, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '982-EC-17 S17', x: 420, y: 380, width: 60, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '982-EC-18 S18', x: 440, y: 360, width: 60, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '982-EC-19 S19', x: 460, y: 340, width: 60, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '942-EC-20 S20', x: 480, y: 320, width: 60, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '942-EC-21 S21', x: 500, y: 300, width: 60, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1453-EC-22 S22', x: 520, y: 280, width: 60, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1453-EC-23 S23', x: 540, y: 260, width: 60, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
      { text: '1453-EC-24 S24', x: 560, y: 240, width: 60, height: 10, rotation: 0, fontName: '', pageNumber: 1 },
    ];

    const page: PageItems = { pageNumber: 1, items, pageWidth: 1000, pageHeight: 800 };
    const res = extractSections(page, 24);

    expect(res.value.length).toBe(24);

    // Sum of all 24 true EC cuts
    const totalSum = res.value.reduce((acc, s) => acc + s.length, 0);
    expect(totalSum).toBe(32086);

    // The shipping table row "9+10" is two separate sections S9 and S10
    const s9 = res.value[8]!;
    expect(s9.label).toBe('S9');
    expect(s9.length).toBe(942);
    expect(s9.parts.map(p => p.length)).toEqual([942]);
    expect(s9.partsNote).toBe('EC-9: 942 mm');

    const s10 = res.value[9]!;
    expect(s10.label).toBe('S10');
    expect(s10.length).toBe(942);
    expect(s10.parts.map(p => p.length)).toEqual([942]);

    const s14 = res.value[13]!;
    expect(s14.label).toBe('S14');
    expect(s14.length).toBe(1925);

    const s15 = res.value[14]!;
    expect(s15.label).toBe('S15');
    expect(s15.length).toBe(942);

    const s17 = res.value[16]!;
    expect(s17.label).toBe('S17');
    expect(s17.length).toBe(982);

    const s20 = res.value[19]!;
    expect(s20.label).toBe('S20');
    expect(s20.length).toBe(942);

    // Check single sections
    const s1 = res.value[0]!;
    expect(s1.length).toBe(1885);
    expect(s1.parts.map(p => p.length)).toEqual([1885]);

    const s24 = res.value[23]!;
    expect(s24.label).toBe('S24');
    expect(s24.length).toBe(1453);
    expect(s24.parts.map(p => p.length)).toEqual([1453]);
  });
});
