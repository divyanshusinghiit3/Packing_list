export interface PackingTemplate {
  id: string;
  product: string;
  jointCode: string;
  arms: number[];
  interiorAngle: number;
  startConnector: boolean;
  endConnector: boolean;
  piecesPerBox: number;
  boxDims: {
    l: number; // cm
    w: number; // cm
    h: number; // cm
    unit: string;
  };
  note?: string;
  source: 'actual_box';
}

/**
 * Seeded templates learned from real boxes.
 * Template 1: LPLR1CT, arms 437+469 at 90°, connectors at both ends -> 3 pieces per box, 610 x 710 x 150 mm (7 drivers inside).
 */
export const SEEDED_TEMPLATES: PackingTemplate[] = [
  {
    id: 'tpl-lplr1ct-437-469-90',
    product: 'LPLR1CT',
    jointCode: '[C] 437 ⌐90° 469 [C]',
    arms: [437, 469],
    interiorAngle: 90,
    startConnector: true,
    endConnector: true,
    piecesPerBox: 3,
    boxDims: {
      l: 71, // 710 mm
      w: 61, // 610 mm
      h: 15, // 150 mm
      unit: 'cm',
    },
    note: 'WITH DRIVER (7 PCS)',
    source: 'actual_box',
  },
];

const STORAGE_KEY = 'packing_templates_store';

export function loadTemplates(): PackingTemplate[] {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    }
  } catch {
    // Fallback to seeded
  }
  return [...SEEDED_TEMPLATES];
}

export function saveTemplate(tpl: PackingTemplate): void {
  const current = loadTemplates();
  const filtered = current.filter((t) => t.id !== tpl.id && t.jointCode !== tpl.jointCode);
  filtered.push(tpl);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(filtered));
    }
  } catch {
    // Ignore storage errors in test/sandbox
  }
}

/**
 * Look up template by product and shape signature / joint code.
 * Angles match within ±1°, lengths exactly.
 */
export function findMatchingTemplate(params: {
  product?: string;
  jointCode?: string;
  arms?: number[];
  interiorAngle?: number;
  startConnector?: boolean;
  endConnector?: boolean;
}): PackingTemplate | null {
  const templates = loadTemplates();
  const cleanProd = (params.product || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();

  for (const t of templates) {
    const tProd = t.product.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
    const prodMatch = !cleanProd || !tProd || cleanProd.includes(tProd) || tProd.includes(cleanProd);
    if (!prodMatch) continue;

    // Direct joint code match
    if (params.jointCode && t.jointCode === params.jointCode) {
      return t;
    }

    // Parametric match: lengths exact (unordered or ordered), angle within ±1°
    if (params.arms && t.arms) {
      const sameOrder =
        t.arms.length === params.arms.length &&
        t.arms.every((a, i) => Math.abs(a - params.arms![i]!) <= 1);
      const reverseOrder =
        t.arms.length === params.arms.length &&
        [...t.arms].reverse().every((a, i) => Math.abs(a - params.arms![i]!) <= 1);
      if (
        (sameOrder || reverseOrder) &&
        (params.interiorAngle === undefined || Math.abs((params.interiorAngle || 90) - t.interiorAngle) <= 1)
      ) {
        return t;
      }
    }
  }
  return null;
}
