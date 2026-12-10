/**
 * Script to verify WCAG contrast ratios for all token pairs in both themes.
 * Required:
 * - All text >= 4.5:1 against its background
 * - Borders/icons/UI components >= 3:1 against background
 */

function hexToRgb(hex) {
  let c = hex.replace('#', '').trim();
  if (c.length === 3) {
    c = c.split('').map(x => x + x).join('');
  }
  const num = parseInt(c, 16);
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

function parseColor(col, bg) {
  if (col.startsWith('#')) return hexToRgb(col);
  if (col.startsWith('rgba')) {
    const m = col.match(/rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)/);
    if (m) {
      const alpha = parseFloat(m[4]);
      const r = parseInt(m[1], 10);
      const g = parseInt(m[2], 10);
      const b = parseInt(m[3], 10);
      const bgRgb = bg ? parseColor(bg) : { r: 0, g: 0, b: 0 };
      // Blend over background
      return {
        r: Math.round(r * alpha + bgRgb.r * (1 - alpha)),
        g: Math.round(g * alpha + bgRgb.g * (1 - alpha)),
        b: Math.round(b * alpha + bgRgb.b * (1 - alpha)),
      };
    }
  }
  if (col.startsWith('rgb')) {
    const m = col.match(/rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)/);
    if (m) {
      return {
        r: parseInt(m[1], 10),
        g: parseInt(m[2], 10),
        b: parseInt(m[3], 10),
      };
    }
  }
  throw new Error(`Unsupported color format: ${col}`);
}

function relativeLuminance(rgb) {
  const [r, g, b] = [rgb.r, rgb.g, rgb.b].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(fgCol, bgCol) {
  const bgRgb = parseColor(bgCol);
  const fgRgb = parseColor(fgCol, bgCol);
  const l1 = relativeLuminance(fgRgb);
  const l2 = relativeLuminance(bgRgb);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

export const themes = {
  light: {
    page: '#F3F5F7',
    surface: '#FFFFFF',
    surface2: '#E2E8F0',
    border: '#CBD5E1',
    borderStrong: '#64748B',
    text: '#1E293B',
    textMuted: '#475569',
    primary: '#0B7A5C',
    onPrimary: '#FFFFFF',
    success: '#0B7A5C',
    warning: '#B45309',
    danger: '#B42318',
    tintPrimary: '#E7F3EF',
    tintSurface2: '#F1F5F9',
    tintSuccess: '#E7F3EF',
    tintWarning: '#FEF3C7',
    tintDanger: '#FEE2E2',
  },
  dark: {
    page: '#090D16',
    surface: '#111724',
    surface2: '#1A2234',
    border: '#2A384E',
    borderStrong: '#64748B',
    text: '#F8FAFC',
    textMuted: '#94A3B8',
    primary: '#0B7A5C',
    onPrimary: '#FFFFFF',
    success: '#34D399',
    warning: '#FBBF24',
    danger: '#F87171',
    tintPrimary: 'rgba(11, 122, 92, 0.25)',
    tintSurface2: 'rgba(255, 255, 255, 0.06)',
    tintSuccess: 'rgba(52, 211, 153, 0.16)',
    tintWarning: 'rgba(251, 191, 36, 0.16)',
    tintDanger: 'rgba(248, 113, 113, 0.16)',
  },
};

export function checkAllTokens() {
  const failures = [];
  const results = [];

  for (const [themeName, t] of Object.entries(themes)) {
    // 1. Text pairs (must be >= 4.5:1)
    const textPairs = [
      { name: 'text on page', fg: t.text, bg: t.page },
      { name: 'text on surface', fg: t.text, bg: t.surface },
      { name: 'text on surface2', fg: t.text, bg: t.surface2 },
      { name: 'textMuted on page', fg: t.textMuted, bg: t.page },
      { name: 'textMuted on surface', fg: t.textMuted, bg: t.surface },
      { name: 'textMuted on surface2', fg: t.textMuted, bg: t.surface2 },
      { name: 'onPrimary on primary', fg: t.onPrimary, bg: t.primary },
      { name: 'success text on surface', fg: t.success, bg: t.surface },
      { name: 'warning text on surface', fg: t.warning, bg: t.surface },
      { name: 'danger text on surface', fg: t.danger, bg: t.surface },
      { name: 'success text on tintSuccess', fg: t.success, bg: t.tintSuccess },
      { name: 'warning text on tintWarning', fg: t.warning, bg: t.tintWarning },
      { name: 'danger text on tintDanger', fg: t.danger, bg: t.tintDanger },
    ];

    for (const p of textPairs) {
      const ratio = contrastRatio(p.fg, p.bg);
      const pass = ratio >= 4.5;
      results.push({ theme: themeName, type: 'text', ...p, ratio: ratio.toFixed(2), pass });
      if (!pass) {
        failures.push(`${themeName} [text]: ${p.name} ratio ${ratio.toFixed(2)}:1 is below 4.5:1`);
      }
    }

    // 2. UI / Icon / Border pairs (must be >= 3:1)
    const uiPairs = [
      { name: 'primary component on surface', fg: t.primary, bg: t.surface },
      { name: 'primary component on page', fg: t.primary, bg: t.page },
      { name: 'borderStrong against surface', fg: t.borderStrong, bg: t.surface },
      { name: 'textMuted icon on surface', fg: t.textMuted, bg: t.surface },
    ];

    for (const p of uiPairs) {
      const ratio = contrastRatio(p.fg, p.bg);
      const pass = ratio >= 3.0;
      results.push({ theme: themeName, type: 'ui', ...p, ratio: ratio.toFixed(2), pass });
      if (!pass) {
        failures.push(`${themeName} [ui]: ${p.name} ratio ${ratio.toFixed(2)}:1 is below 3.0:1`);
      }
    }
  }

  return { failures, results };
}

if (import.meta.url.endsWith(process.argv[1]?.replace(/\\/g, '/')) || process.argv[1]?.includes('check-contrast')) {
  const { failures, results } = checkAllTokens();
  console.log(`Checking ${results.length} token pairs across light & dark themes...`);
  for (const r of results) {
    const symbol = r.pass ? '✓' : '✗';
    console.log(`  ${symbol} [${r.theme}] ${r.name}: ${r.ratio}:1 (${r.type >= 4.5 ? 'text' : 'ui'})`);
  }

  if (failures.length > 0) {
    console.error(`\nFAILED with ${failures.length} contrast violations:`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  } else {
    console.log(`\nALL CONTRAST CHECKS PASSED (Text >= 4.5:1, UI/Icons >= 3.0:1)`);
    process.exit(0);
  }
}
