/**
 * Extract positioned text items from fixture PDFs.
 * Run from project root: node tests/extract_items.mjs <pdf-path> [page-number]
 */
import { readFileSync, writeFileSync } from 'fs';
import { basename } from 'path';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';

const pdfPath = process.argv[2];
const pageFilter = process.argv[3] ? parseInt(process.argv[3]) : null;

if (!pdfPath) {
  console.error('Usage: node tests/extract_items.mjs <pdf-path> [page-number]');
  process.exit(1);
}

const data = new Uint8Array(readFileSync(pdfPath));
const pdf = await pdfjsLib.getDocument({ data, useSystemFonts: true }).promise;

console.log(`PDF: ${basename(pdfPath)}`);
console.log(`Total pages: ${pdf.numPages}`);

for (let p = 1; p <= pdf.numPages; p++) {
  if (pageFilter && p !== pageFilter) continue;
  
  const page = await pdf.getPage(p);
  const textContent = await page.getTextContent();
  const viewport = page.getViewport({ scale: 1.0 });
  
  const items = [];
  for (const item of textContent.items) {
    if (!('str' in item) || !item.str.trim()) continue;
    
    const tx = item.transform;
    const x = tx[4];
    const y = tx[5];
    const scaleX = tx[0];
    const skewY = tx[1];
    const rotation = Math.round(Math.atan2(skewY, scaleX) * 180 / Math.PI);
    
    items.push({
      t: item.str,
      x: Math.round(x * 10) / 10,
      y: Math.round(y * 10) / 10,
      w: Math.round(item.width * 10) / 10,
      h: Math.round(item.height * 10) / 10,
      r: rotation,
    });
  }
  
  // Sort by y descending (top to bottom in PDF coords), then x ascending
  items.sort((a, b) => b.y - a.y || a.x - b.x);
  
  console.log(`\n=== Page ${p} (${Math.round(viewport.width)}x${Math.round(viewport.height)}, ${items.length} items) ===`);
  for (const item of items) {
    const rotLabel = item.r !== 0 ? ` [rot:${item.r}°]` : '';
    console.log(`  (${item.x}, ${item.y}) w=${item.w}${rotLabel} "${item.t}"`);
  }
}

// Write JSON
const outName = basename(pdfPath, '.pdf') + '.items.json';
const allPages = [];
for (let p = 1; p <= pdf.numPages; p++) {
  if (pageFilter && p !== pageFilter) continue;
  const page = await pdf.getPage(p);
  const tc = await page.getTextContent();
  const vp = page.getViewport({ scale: 1.0 });
  const items = [];
  for (const item of tc.items) {
    if (!('str' in item) || !item.str.trim()) continue;
    const tx = item.transform;
    items.push({
      t: item.str, x: Math.round(tx[4]*10)/10, y: Math.round(tx[5]*10)/10,
      w: Math.round(item.width*10)/10, h: Math.round(item.height*10)/10,
      r: Math.round(Math.atan2(tx[1], tx[0])*180/Math.PI),
    });
  }
  items.sort((a, b) => b.y - a.y || a.x - b.x);
  allPages.push({ page: p, w: Math.round(vp.width), h: Math.round(vp.height), items });
}
writeFileSync(`tests/fixtures/${outName}`, JSON.stringify(allPages, null, 2));
console.log(`\nWrote tests/fixtures/${outName}`);

await pdf.destroy();
