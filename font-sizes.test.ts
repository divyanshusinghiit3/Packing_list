import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

describe('Font Sizes Audit', () => {
  it('finds no text under 12px in any src component or style', () => {
    const SRC_DIR = path.resolve(__dirname, '../src');
    const sub12pxRegex = /text-\[(0|1|2|3|4|5|6|7|8|9|10|11)px\]/g;
    const cssSub12px = /font-size:\s*(0|1|2|3|4|5|6|7|8|9|10|11)px/g;

    const violations: string[] = [];

    function scanDir(dir: string) {
      const files = fs.readdirSync(dir);
      for (const f of files) {
        const full = path.join(dir, f);
        const stat = fs.statSync(full);
        if (stat.isDirectory()) {
          scanDir(full);
        } else if (f.endsWith('.tsx') || f.endsWith('.ts') || f.endsWith('.css')) {
          const content = fs.readFileSync(full, 'utf8');
          const lines = content.split('\n');
          lines.forEach((line, idx) => {
            if (sub12pxRegex.test(line)) {
              violations.push(`${full}:${idx + 1} -> ${line.trim()}`);
            }
            if (cssSub12px.test(line)) {
              violations.push(`${full}:${idx + 1} -> ${line.trim()}`);
            }
          });
        }
      }
    }

    scanDir(SRC_DIR);
    expect(violations).toEqual([]);
  });
});
