import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import fs from 'fs';
import path from 'path';

const dirs = [
  'C:/Users/shiva/Downloads',
  'C:/Users/shiva/OneDrive/Desktop/Pack',
  'C:/Users/shiva/OneDrive/Desktop/Pack/tests/fixtures',
  'C:/Users/shiva/OneDrive/Desktop/light forms'
];

for (const dir of dirs) {
  if (!fs.existsSync(dir)) continue;
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.pdf') || f.endsWith('.PDF'));
  for (const f of files) {
    try {
      const data = new Uint8Array(fs.readFileSync(path.join(dir, f)));
      const doc = await pdfjsLib.getDocument({ data }).promise;
      for (let i = 1; i <= doc.numPages; i++) {
        const page = await doc.getPage(i);
        const text = await page.getTextContent();
        const str = text.items.map(it => it.str).join(' ');
        for (const target of ['6281', '6234', '6307', '6311']) {
          if (str.includes(target)) {
            console.log('FOUND ' + target + ' in ' + dir + '/' + f + ' page ' + i);
          }
        }
      }
    } catch(e) {}
  }
}
console.log('Search complete.');
