import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

// Check 2151_rajhans_cornello.pdf - list ALL drawing numbers
const data = new Uint8Array(readFileSync(join(__dirname, 'fixtures', '2151_rajhans_cornello.pdf')));
const doc = await pdfjs.getDocument({ data, useSystemFonts: true }).promise;
console.log('2151_rajhans_cornello.pdf:', doc.numPages, 'pages');

for (let p = 1; p <= doc.numPages; p++) {
  const page = await doc.getPage(p);
  const tc = await page.getTextContent();
  const texts = tc.items.filter(i => i.str && i.str.trim());
  
  // Look for DRW NO pattern or 4-digit numbers that could be drawing numbers  
  const drwNos = [];
  for (const item of texts) {
    const m = item.str.match(/\b(6\d{3})\b/);
    if (m) drwNos.push(m[1]);
  }
  const unique = [...new Set(drwNos)];
  if (unique.length > 0) {
    console.log('Page', p, ':', unique.join(', '));
  }
  
  // Also check for SPT60 or 12605 or WSx patterns  
  const allStr = texts.map(i => i.str).join(' ');
  if (allStr.includes('SPT60') || allStr.includes('WS2') || allStr.includes('12605')) {
    console.log('  >>> SPT60/WS2/12605 found on page', p);
  }
}

// Also check salesforce_bangalore_v4.pdf
const data2 = new Uint8Array(readFileSync(join(__dirname, 'fixtures', 'salesforce_bangalore_v4.pdf')));
const doc2 = await pdfjs.getDocument({ data: data2, useSystemFonts: true }).promise;
console.log('\nsalesforce_bangalore_v4.pdf:', doc2.numPages, 'pages');
for (let p = 1; p <= doc2.numPages; p++) {
  const page = await doc2.getPage(p);
  const tc = await page.getTextContent();
  const texts = tc.items.filter(i => i.str && i.str.trim());
  const allStr = texts.map(i => i.str).join(' ');
  if (allStr.includes('SPT60') || allStr.includes('WS2') || allStr.includes('12605') || allStr.includes('6563')) {
    console.log('Page', p, ': SPT60/WS2/12605/6563 found');
  }
}
