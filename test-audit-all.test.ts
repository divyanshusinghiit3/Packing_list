import { describe, it } from 'vitest';
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { parsePdf } from '../src/parser/parse-pdf';
import { createDrawingFromParsed } from '../src/model/drawings';
import { createCellsFromParsed } from '../src/model/cells';
import { analyzeDrawingLengths } from '../src/model/lengthReader';
import { INITIAL_PRODUCT_MASTER, findProductInMaster } from '../src/model/productMaster';

interface Failure {
  file: string;
  dwg: string;
  kind: 'count' | 'checksum' | 'locations';
  detail: string;
}

describe('Reading accuracy scoreboard', () => {
  it('scores section count, length checksum and location quantity agreement across all fixtures', async () => {
    const fixtureDir = join(__dirname, 'fixtures');
    const files = readdirSync(fixtureDir).filter(f => f.endsWith('.pdf')).sort();

    const totals = {
      drawings: 0,
      countOk: 0,
      countNA: 0,
      countStale: 0,
      checksumOk: 0,
      locOk: 0,
      locNA: 0,
      allOk: 0,
    };
    const failures: Failure[] = [];
    const notes: string[] = [];

    console.log('\n| File | Pages | Drawings | Count OK | Checksum OK | Locations OK | Reading score |');
    console.log('|---|---|---|---|---|---|---|');

    for (const filename of files) {
      const data = new Uint8Array(readFileSync(join(fixtureDir, filename)));
      const pdf = await pdfjsLib.getDocument({ data, useSystemFonts: true }).promise;
      const res = await parsePdf(pdf as any);
      const drawings = res.drawings.map(d => createDrawingFromParsed(d));
      const cells = [];
      for (let i = 0; i < res.drawings.length; i++) {
        cells.push(...createCellsFromParsed(drawings[i]!, res.drawings[i]!.sections));
      }

      let countOk = 0;
      let countNA = 0;
      let countStale = 0;
      let checksumOk = 0;
      let locOk = 0;
      let locNA = 0;
      let allOk = 0;

      for (let i = 0; i < res.drawings.length; i++) {
        const pd = res.drawings[i]!;
        const dwg = drawings[i]!;

        const declared = pd.declaredSectionCount ?? null;
        const found = pd.sections.length;

        const prod = findProductInMaster(dwg.productName || dwg.productCode, INITIAL_PRODUCT_MASTER);
        const analysis = analyzeDrawingLengths(dwg, drawings, cells, prod);
        const checksumPass = analysis.checksumBadge !== 'check';

        // Extra sections that reconcile with A/B mean the title-block count is stale.
        // Fewer sections than declared is fine when the declared number equals the
        // extrusion-cut count: the title block counts cuts, not shipped sections.
        const countPass = declared === null || declared === found;
        const ecNumbers = new Set<number>();
        for (const s of pd.sections) {
          for (const p of s.parts ?? []) {
            if (typeof p.ecNumber === 'number') ecNumbers.add(p.ecNumber);
          }
        }
        const isStale = !countPass && checksumPass && (
          found > declared || ecNumbers.size === declared
        );
        if (declared === null) countNA++;
        if (countPass) countOk++;
        else if (isStale) {
          countStale++;
          notes.push(
            `[count] ${filename} DWG ${pd.drawingNo}: read ${found} sections vs title block ${declared}; geometry reconciles (declared number is not the shipped-section count)`,
          );
        } else {
          failures.push({
            file: filename,
            dwg: pd.drawingNo,
            kind: 'count',
            detail: `found ${found} sections, title block declares ${declared} [${pd.sections.map(s => s.label).join(', ')}]`,
          });
        }

        if (checksumPass) checksumOk++;
        else {
          failures.push({
            file: filename,
            dwg: pd.drawingNo,
            kind: 'checksum',
            detail: `${analysis.checksumMessage} [A=${analysis.lengthA ?? '-'} B=${analysis.lengthB ?? '-'} sections=${analysis.sections.map(s => `${s.sectionLabel}:${s.lengthMm}`).join('+')}]`,
          });
        }

        const realLocs = pd.locations.filter(l => !l.id.startsWith('loc-default-'));
        const tableFound = realLocs.length > 0;
        const locQty = realLocs.reduce((sum, l) => sum + (typeof l.qty === 'number' ? l.qty : 0), 0);
        const locPass = !tableFound ? null : locQty === pd.qty;
        if (!tableFound) locNA++;
        else if (locPass) locOk++;
        else {
          failures.push({
            file: filename,
            dwg: pd.drawingNo,
            kind: 'locations',
            detail: `table qty ${locQty} vs drawing qty ${pd.qty} across ${realLocs.length} row(s) [${realLocs.map(l => `${l.floor || '-'}/${l.zone || '-'}/${l.area || '-'}=${l.qty ?? '-'}`).join(', ')}]`,
          });
        }

        const allPass = (countPass || isStale) && checksumPass && locPass !== false;
        if (allPass) allOk++;

        totals.drawings++;
        totals.countOk += countPass ? 1 : 0;
        totals.countNA += declared === null ? 1 : 0;
        totals.countStale += isStale ? 1 : 0;
        totals.checksumOk += checksumPass ? 1 : 0;
        totals.locOk += locPass ? 1 : 0;
        totals.locNA += tableFound ? 0 : 1;
        totals.allOk += allPass ? 1 : 0;
      }

      const n = res.drawings.length;
      console.log(
        `| ${filename} | ${res.totalPages} | ${n} | ${countOk}/${n}${countStale ? ` +${countStale} stale` : ''}${countNA ? ` (${countNA} n/a)` : ''} | ${checksumOk}/${n} | ${locOk}/${n}${locNA ? ` (${locNA} n/a)` : ''} | ${allOk}/${n} |`,
      );
    }

    console.log(
      `\nTOTAL: ${totals.drawings} drawings | count ${totals.countOk} ok (+${totals.countStale} stale title block, ${totals.countNA} n/a) | checksum ${totals.checksumOk} ok | locations ${totals.locOk} ok (${totals.locNA} n/a) | full pass ${totals.allOk}/${totals.drawings}`,
    );

    if (notes.length > 0) {
      console.log('\nNOTES:');
      for (const n of notes) console.log(`- ${n}`);
    }

    if (failures.length > 0) {
      console.log('\nFAILURE DETAIL:');
      for (const f of failures) {
        console.log(`- [${f.kind}] ${f.file} DWG ${f.dwg}: ${f.detail}`);
      }
    }
  }, 300000);
});
