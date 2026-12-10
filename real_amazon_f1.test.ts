import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { parsePdf } from '../src/parser/parse-pdf';

describe('Real PDF Inspection for Amazon 2087 and F1 Track', () => {
  it('inspects Amazon Hyderabad 2087 PDF', async () => {
    const pdfPath = path.join(__dirname, 'fixtures/2087_amazon_hyderabad.pdf');
    if (!fs.existsSync(pdfPath)) {
      console.log('Amazon PDF fixture not found at', pdfPath);
      return;
    }
    const data = new Uint8Array(fs.readFileSync(pdfPath));
    const pdf = await pdfjsLib.getDocument({ data, useSystemFonts: true }).promise;
    
    // Dump page 3 (the actual drawing page)
    const page3 = await pdf.getPage(3);
    const content3 = await page3.getTextContent();
    const viewport3 = page3.getViewport({ scale: 1.0 });
    const { extractTextItems } = await import('../src/parser/text-items');
    const { classifyPage } = await import('../src/parser/page-classifier');
    const pageItems3 = extractTextItems(content3, 3, viewport3);
    const cls3 = classifyPage(pageItems3);
    console.log(`Page 3: type=${cls3.type}, dwg=${cls3.drawingNo}, total items=${pageItems3.items.length}`);
    
    // Show all items that might be EC labels or lengths
    for (const it of pageItems3.items) {
      if (/EC|S\d|^\d{3,4}$/i.test(it.text.trim())) {
        console.log(`  TEXT="${it.text.trim()}" x=${it.x.toFixed(1)} y=${it.y.toFixed(1)} rot=${it.rotation}`);
      }
    }

    // Print schedule table items on Page 3 of Amazon (x >= 2000, y >= 1000)
    const tableItems = pageItems3.items.filter(it => it.x >= 2000 && it.y >= 1000);
    console.log('AMAZON PAGE 3 TABLE ITEMS:');
    for (const it of tableItems) {
      console.log(`  "${it.text}" at (${it.x.toFixed(1)}, ${it.y.toFixed(1)})`);
    }

    // Debug extractScheduleTable for Amazon Page 3
    const { extractScheduleTable, extractSections } = await import('../src/parser/section-parser');
    const { extractSectionsCount } = await import('../src/parser/field-extractors');
    console.log('ITEMS NEAR SHIP IN SECTIONS ON P3:');
    for (const it of pageItems3.items) {
      if (Math.abs(it.y - 359.1) < 40 && it.x > 2300) {
        console.log(`  "${it.text}" at (${it.x.toFixed(1)}, ${it.y.toFixed(1)})`);
      }
    }
    const secCountP3 = extractSectionsCount(pageItems3);
    console.log('AMAZON P3 extractSectionsCount:', secCountP3);
    const schedP3 = extractScheduleTable(pageItems3.items, secCountP3.value, 31580);
    console.log('AMAZON P3 extractScheduleTable:', schedP3 ? `Found ${schedP3.length} rows` : 'NULL');
    if (schedP3) {
      for (const s of schedP3) {
        console.log(`  TABLE ${s.label}: len=${s.length}, note=${s.partsNote}, parts=${JSON.stringify(s.parts)}`);
      }
    }
    const extSecP3 = extractSections(pageItems3, secCountP3.value);
    console.log('AMAZON P3 extractSections:', extSecP3.confidence, extSecP3.source, `count=${extSecP3.value.length}`);

    const parsed = await parsePdf(pdf as any);
    const d6430 = parsed.drawings.find(d => d.drawingNo === '6430');
    expect(d6430).toBeDefined();
    // Title block: "Ship in Sections: 24" and the drawing prints S1..S24, one
    // EC cut each. The shipping table groups 9+10, 15+16, 17+18, 20+21 into
    // single rows (20 rows) — the EC callouts must win.
    expect(d6430!.sections.length).toBe(24);
    expect(d6430!.sections.map(s => s.label)).toEqual(Array.from({ length: 24 }, (_, i) => `S${i + 1}`));
    expect(d6430!.sections[0]!.length).toBe(1885);
    expect(d6430!.sections[0]!.partsNote).toBe('EC-1: 1885 mm');
    expect(d6430!.sections[2]!.length).toBe(1414);
    expect(d6430!.sections[6]!.length).toBe(1218);
    expect(d6430!.sections[6]!.partsNote).toBe('EC-7: 1218 mm');

    const expectedCuts: Array<[number, number]> = [
      [1, 1885], [2, 982], [3, 1414], [4, 1885], [5, 1885], [6, 1925],
      [7, 1218], [8, 1218], [9, 942], [10, 942], [11, 942], [12, 1925],
      [13, 1925], [14, 1925], [15, 942], [16, 942], [17, 982], [18, 982],
      [19, 982], [20, 942], [21, 942], [22, 1453], [23, 1453], [24, 1453],
    ];
    d6430!.sections.forEach((sec, i) => {
      const [ec, len] = expectedCuts[i]!;
      expect(sec.label).toBe(`S${ec}`);
      expect(sec.length).toBe(len);
      expect(sec.parts.map(p => p.ecNumber)).toEqual([ec]);
      expect(sec.partsNote).toBe(`EC-${ec}: ${len} mm`);
    });
  });

  it('inspects F1 Track PDF', async () => {
    const pdfPath = path.join(__dirname, 'fixtures/f1_track_project.pdf');
    if (!fs.existsSync(pdfPath)) {
      console.log('F1 Track PDF fixture not found at', pdfPath);
      return;
    }
    const data = new Uint8Array(fs.readFileSync(pdfPath));
    const pdf = await pdfjsLib.getDocument({ data, useSystemFonts: true }).promise;
    
    const page3 = await pdf.getPage(3);
    const content3 = await page3.getTextContent();
    const viewport3 = page3.getViewport({ scale: 1.0 });
    const { extractTextItems } = await import('../src/parser/text-items');
    const p3Items = extractTextItems(content3, 3, viewport3);
    
    // Check S1 cuts in F1 Track Page 3
    console.log('F1 TRACK S1 ALL NEARBY ITEMS:');
    for (const it of p3Items.items) {
      if (it.x >= 1200 && it.x <= 1600 && it.y >= 850 && it.y <= 1100) {
        console.log(`  "${it.text}" at (${it.x.toFixed(1)}, ${it.y.toFixed(1)}) rot=${it.rotation}`);
      }
    }
    const s3Related = p3Items.items.filter(it => /EC(?:9|10|11|12|13)|S3\b|700|150|628|160|50\b/i.test(it.text));
    console.log('S3 RELATED ITEMS:');
    for (const it of s3Related) {
      console.log(`  "${it.text}" at (${it.x.toFixed(1)}, ${it.y.toFixed(1)}) rot=${it.rotation}`);
    }
    // Print all items in S8 region (x between 700 and 1300, y between 900 and 1500)
    const s8BoxItems = p3Items.items.filter(it => it.x >= 700 && it.x <= 1300 && it.y >= 900 && it.y <= 1500);
    console.log('ALL S8 BOX ITEMS:');
    for (const it of s8BoxItems) {
      console.log(`  "${it.text}" at (${it.x.toFixed(1)}, ${it.y.toFixed(1)}) rot=${it.rotation}`);
    }

    const { getPageThresholds } = await import('../src/parser/parser-rules');
    const { collectAllECLabels, extractSections, extractScheduleTable } = await import('../src/parser/section-parser');
    const th = getPageThresholds(p3Items);
    const drwItems = p3Items.items.filter(it => it.y > th.drawingAreaMinY && it.x < th.drawingAreaMaxX);
    const ecs = collectAllECLabels(drwItems, false);
    console.log('=== COLLECT ALL EC LABELS ON DWG 6089 ===');
    console.log('Total ECs collected:', ecs.length);
    for (const ec of ecs) {
      console.log(`  EC${ec.ecNumber}: len=${ec.length}, tag=${ec.sectionTag}, src=${ec.pairingSource}`);
    }
    const sched = extractScheduleTable(p3Items.items, 8, 11675);
    console.log('=== EXTRACT SCHEDULE TABLE RESULT ===', sched ? `Found ${sched.length}` : 'null');
    if (sched) {
      for (const s of sched) {
        console.log(`  SCHED ${s.label}: len=${s.length}, note=${s.partsNote}, parts=${JSON.stringify(s.parts)}, src=${s.source}`);
      }
    }
    // Print any item matching 1189, 1260, 1688, etc.
    console.log('F1 TRACK DWG 6089 TABLE ITEMS (x >= 2200, y >= 1800):');
    for (const it of p3Items.items) {
      if (it.x >= 2200 && it.y >= 1800) {
        console.log(`  "${it.text}" at (${it.x.toFixed(1)}, ${it.y.toFixed(1)}) rot=${it.rotation}`);
      }
    }
    const extSec = extractSections(p3Items, 8);
    console.log('=== EXTRACT SECTIONS RESULT ===', extSec.confidence, extSec.source, `len=${extSec.value.length}`);
    for (const s of extSec.value) {
      console.log(`  EXT ${s.label}: len=${s.length}, note=${s.partsNote}, parts=${JSON.stringify(s.parts)}`);
    }

    const parsedF1 = await parsePdf(pdf as any);
    const d6089 = parsedF1.drawings.find(d => d.drawingNo === '6089');
    expect(d6089).toBeDefined();
    expect(d6089!.sections.length).toBe(8);
    // S1: 5 cuts summing to 1189
    expect(d6089!.sections[0]!.label).toBe('S1');
    expect(d6089!.sections[0]!.length).toBe(1189);
    expect(d6089!.sections[0]!.parts.map(p => p.length)).toEqual([87, 282, 450, 270, 100]);
    expect(d6089!.sections[0]!.partsNote).toBe('EC-1: 87 mm + EC-2: 282 mm + EC-3: 450 mm + EC-4: 270 mm + EC-5: 100 mm');
    // S2: 3 cuts summing to 1260
    expect(d6089!.sections[1]!.label).toBe('S2');
    expect(d6089!.sections[1]!.length).toBe(1260);
    expect(d6089!.sections[1]!.parts.map(p => p.length)).toEqual([212, 698, 350]);
    expect(d6089!.sections[1]!.partsNote).toBe('EC-6: 212 mm + EC-7: 698 mm + EC-8: 350 mm');
    // S3: 5 cuts summing to 1688
    expect(d6089!.sections[2]!.label).toBe('S3');
    expect(d6089!.sections[2]!.length).toBe(1688);
    expect(d6089!.sections[2]!.parts.map(p => p.length)).toEqual([700, 150, 50, 628, 160]);
    // S4: 3 cuts summing to 1104
    expect(d6089!.sections[3]!.label).toBe('S4');
    expect(d6089!.sections[3]!.length).toBe(1104);
    expect(d6089!.sections[3]!.parts.map(p => p.length)).toEqual([214, 450, 440]);
    // S5: 7 cuts summing to 2319
    expect(d6089!.sections[4]!.label).toBe('S5');
    expect(d6089!.sections[4]!.length).toBe(2319);
    expect(d6089!.sections[4]!.parts.map(p => p.length)).toEqual([100, 489, 360, 400, 450, 450, 70]);
    // S6: 3 cuts summing to 1139
    expect(d6089!.sections[5]!.label).toBe('S6');
    expect(d6089!.sections[5]!.length).toBe(1139);
    expect(d6089!.sections[5]!.parts.map(p => p.length)).toEqual([500, 404, 235]);
    // S7: 3 cuts summing to 1206
    expect(d6089!.sections[6]!.label).toBe('S7');
    expect(d6089!.sections[6]!.length).toBe(1206);
    expect(d6089!.sections[6]!.parts.map(p => p.length)).toEqual([235, 597, 374]);
    // S8: 9 cuts summing to 1786
    expect(d6089!.sections[7]!.label).toBe('S8');
    expect(d6089!.sections[7]!.length).toBe(1786);
    expect(d6089!.sections[7]!.parts.map(p => p.length)).toEqual([100, 258, 202, 152, 225, 301, 184, 263, 87]);

    // Total cuts across all 8 sections in DWG 6089: 5+3+5+3+7+3+3+9 = 38
    const totalCuts = d6089!.sections.reduce((sum, s) => sum + s.parts.length, 0);
    expect(totalCuts).toBe(38);
  });
});
