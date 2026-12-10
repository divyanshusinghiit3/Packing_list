/**
 * Extract all text items from all pages of all fixture PDFs.
 * Saves one JSON per PDF.
 */
import { readFileSync, writeFileSync, readdirSync } from 'fs';
import { join, basename } from 'path';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';

const fixturesDir = 'tests/fixtures';
const pdfFiles = readdirSync(fixturesDir).filter(f => f.endsWith('.pdf'));

for (const file of pdfFiles) {
  const pdfPath = join(fixturesDir, file);
  const data = new Uint8Array(readFileSync(pdfPath));
  const pdf = await pdfjsLib.getDocument({ data, useSystemFonts: true }).promise;
  
  console.log(`\n${'='.repeat(60)}`);
  console.log(`${file} — ${pdf.numPages} pages`);
  
  const allPages = [];
  
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const tc = await page.getTextContent();
    const vp = page.getViewport({ scale: 1.0 });
    
    const items = [];
    for (const item of tc.items) {
      if (!('str' in item) || !item.str.trim()) continue;
      const tx = item.transform;
      items.push({
        t: item.str,
        x: Math.round(tx[4] * 10) / 10,
        y: Math.round(tx[5] * 10) / 10,
        w: Math.round(item.width * 10) / 10,
        h: Math.round(item.height * 10) / 10,
        r: Math.round(Math.atan2(tx[1], tx[0]) * 180 / Math.PI),
      });
    }
    items.sort((a, b) => b.y - a.y || a.x - b.x);
    allPages.push({ page: p, w: Math.round(vp.width), h: Math.round(vp.height), items });
    
    // Quick summary
    const hasProductCode = items.some(i => i.t.includes('Product Code'));
    const hasSections = items.some(i => i.t.includes('Ship in Sections') || i.t.includes('Section'));
    const hasRCP = items.some(i => i.t.includes('RCP Length'));
    const hasTolerance = items.some(i => i.t.includes('General Tolerance'));
    const hasApproval = items.some(i => i.t.includes('Production Drawing approval'));
    
    let pageType = 'drawing';
    if (hasApproval) pageType = 'approval';
    else if (hasTolerance) pageType = 'tolerance';
    else if (hasRCP && !items.some(i => /EC-\d/.test(i.t) || /Extrusion cut/.test(i.t))) pageType = 'rcp';
    
    // Find drawing number
    const codeItem = items.find(i => /^\d{4}-/.test(i.t));
    const drawingNo = codeItem ? codeItem.t.match(/^(\d{4})/)?.[1] : 'N/A';
    
    console.log(`  Page ${p}: ${pageType} | dwg=${drawingNo} | ${items.length} items | productCode=${hasProductCode} sections=${hasSections} rcp=${hasRCP}`);
  }
  
  const outName = basename(file, '.pdf') + '.all_items.json';
  writeFileSync(join(fixturesDir, outName), JSON.stringify(allPages, null, 2));
  console.log(`  → ${outName}`);
}

console.log('\nDone.');
