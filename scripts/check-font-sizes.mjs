import fs from 'node:fs';
import path from 'node:path';

const SRC_DIR = path.resolve('src');
const sub12pxRegex = /text-\[(0|1|2|3|4|5|6|7|8|9|10|11)px\]/g;
const cssSub12px = /font-size:\s*(0|1|2|3|4|5|6|7|8|9|10|11)px/g;

let violations = [];

function scanDir(dir) {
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
          violations.push({ file: full, line: idx + 1, content: line.trim() });
        }
        if (cssSub12px.test(line)) {
          violations.push({ file: full, line: idx + 1, content: line.trim() });
        }
      });
    }
  }
}

scanDir(SRC_DIR);

if (violations.length > 0) {
  console.error(`Found ${violations.length} font size violations under 12px:`);
  violations.forEach((v) => console.error(`  ${v.file}:${v.line} -> ${v.content}`));
  process.exit(1);
} else {
  console.log('✓ Font size check PASSED: No text under 12px found in src/ files.');
  process.exit(0);
}
