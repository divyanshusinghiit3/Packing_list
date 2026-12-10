import productMasterJson from '../config/productMaster.json';
import type { Box, SectionCell, Drawing } from './types';
import { calculatePackagingWeightKg } from './stacking';
import type ExcelJS from 'exceljs';

export interface CustomFixedBoxSize {
  l: number;
  w: number;
  h: number;
}

export type ProductDataStatus = 'OK' | 'No weight' | 'No profile' | 'No profile + no weight';

export interface ProductMasterEntry {
  id: string;
  name: string;
  catName: string;
  webName: string;
  widthMm: number | null;
  heightMm: number | null;
  hasMultipleHeights: boolean;
  nominalLengthMm: number | null;
  actualLengthMm: number | null;
  kgPerNominalMetre: number | null;
  unitWeightKg?: number | null;
  confirmVariant: boolean;
  packFactor: number;
  driverKg: number;
  extraBoxKg: number;
  pcsPerBoxRuleCap: number | null;
  customFixedBoxSize: CustomFixedBoxSize | null;
  status: ProductDataStatus;
}

/** Initial product master loaded from bundled data */
export const INITIAL_PRODUCT_MASTER: ProductMasterEntry[] = productMasterJson as ProductMasterEntry[];

/** Clean / normalize product tokens: preserve word parens like (LARGE)/(DL-00002), strip revision tags and punctuation */
export function normalizeProductToken(val: string): string {
  return (val || '')
    .toLowerCase()
    .replace(/\([a-z](?:\.\d+)?\)/g, '')
    .replace(/\bslimline\s*1\.?25\b/g, 'sl125')
    .replace(/\bserpentine\s*[-–—_\s]*(40|50|60|90|100)\b/g, 'spt$1')
    .replace(/[()[\]øØ⌀\s\-_–—./]/g, '')
    .replace(/n0va/g, 'nova')
    .replace(/monfull/g, 'moonfull')
    .replace(/surafce/g, 'surface')
    .replace(/pendent/g, 'pendant')
    .replace(/pyxsis/g, 'pyxis')
    .replace(/tincan/g, 'tincan');
}

/** Match drawing product token against product master case-insensitively */
export function findProductInMaster(
  token: string,
  master: ProductMasterEntry[],
): ProductMasterEntry | null {
  if (!token) return null;
  const clean = normalizeProductToken(token);
  if (!clean) return null;

  // 1. Direct exact normalized match
  const exact = master.find((p) => {
    const cleanCat = normalizeProductToken(p.catName);
    const cleanWeb = normalizeProductToken(p.webName);
    const cleanName = normalizeProductToken(p.name);
    return (
      (cleanCat && cleanCat === clean) ||
      (cleanWeb && cleanWeb === clean) ||
      (cleanName && cleanName === clean)
    );
  });
  if (exact) return exact;

  // 2. Tokenized match (e.g. token is "6969-HBEAM-S-2400mm...", "3822_1372-DL-00001...", or "6881(A)_ARA_SMALL_59...")
  const stripped = token.replace(/^\d{4,5}(?:[-_]\d{4,5}|[-_]?\([A-Za-z0-9.]+\))?[-_\s]+/i, '');
  const subTokens = stripped.split(/[-–—_\s/()]+/).map((t) => normalizeProductToken(t)).filter(Boolean);
  for (const st of subTokens) {
    if (st.length >= 2) {
      const match = master.find((p) => {
        const cCat = normalizeProductToken(p.catName);
        const cWeb = normalizeProductToken(p.webName);
        const cName = normalizeProductToken(p.name);
        return (cCat && cCat === st) || (cWeb && cWeb === st) || (cName && cName === st);
      });
      if (match) return match;
    }
  }

  // 3. Longest-key Substring / Prefix match (e.g. "LPLD2.5" beats "LPL", "SPT60" beats "SPT")
  const ranked: Array<{ entry: ProductMasterEntry; keyLen: number }> = [];
  for (const p of master) {
    const cCat = normalizeProductToken(p.catName);
    const cWeb = normalizeProductToken(p.webName);
    const cName = normalizeProductToken(p.name);
    let bestLen = 0;
    for (const cand of [cCat, cWeb, cName]) {
      if (cand && cand.length >= 3 && clean.includes(cand) && cand.length > bestLen) {
        bestLen = cand.length;
      }
    }
    if (bestLen > 0) {
      ranked.push({ entry: p, keyLen: bestLen });
    }
  }
  if (ranked.length > 0) {
    ranked.sort((a, b) => b.keyLen - a.keyLen);
    return ranked[0]!.entry;
  }

  // 4. Series + size word fallback (e.g. "Carina-115-IP65" -> "CARINA LARGE 115", "NOVA(LARGE)" -> "NOVA LARGE 92")
  const words = new Set(
    token
      .toLowerCase()
      .replace(/[()[\]øØ⌀_\-./]+/g, ' ')
      .replace(/\bn0va\b/g, 'nova')
      .replace(/\bmonfull\b/g, 'moonfull')
      .split(/\s+/)
      .filter((w) => w.length >= 2),
  );
  let bestWordEntry: ProductMasterEntry | null = null;
  let bestWordScore = 0;
  for (const p of master) {
    const mWords = (p.name || p.catName || '')
      .toLowerCase()
      .replace(/[()[\]_\-./]+/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 2);
    if (mWords.length < 2) continue;
    const nums = mWords.filter((w) => /\d/.test(w));
    const head = mWords[0]!;
    if (!words.has(head)) continue;
    if (nums.length > 0 && !nums.every((n) => words.has(n))) continue;
    const hits = mWords.filter((w) => words.has(w)).length;
    if (hits >= 2 || (hits >= 1 && nums.length > 0)) {
      const score = hits * 10 + (nums.length > 0 ? 5 : 0);
      if (score > bestWordScore) {
        bestWordScore = score;
        bestWordEntry = p;
      }
    }
  }
  return bestWordEntry;
}

/** Robust dimension parsing helper */
export function parseDimension(val: any): { val: number | null; isDia: boolean; multiple: boolean } {
  if (val === null || val === undefined) return { val: null, isDia: false, multiple: false };
  const str = String(val).trim();
  if (!str || str.toLowerCase() === 'n') return { val: null, isDia: false, multiple: false };

  const diaMatch = str.match(/Dia[-\s]*(\d+(?:\.\d+)?)/i);
  if (diaMatch && diaMatch[1]) {
    return { val: parseFloat(diaMatch[1]), isDia: true, multiple: false };
  }

  const parts = str.split(/[\/\n]/).map((s) => s.replace(/mm/i, '').trim()).filter(Boolean);
  const nums = parts.map((p) => parseFloat(p)).filter((n) => !isNaN(n));
  if (nums.length === 0) return { val: null, isDia: false, multiple: false };
  if (nums.length > 1) {
    return { val: Math.max(...nums), isDia: false, multiple: true };
  }
  return { val: nums[0]!, isDia: false, multiple: false };
}

/** Robust weight parsing helper */
export function parseWeight(val: any): { weight: number | null; confirmVariant: boolean } {
  if (val === null || val === undefined) return { weight: null, confirmVariant: false };
  const str = String(val).trim();
  if (!str || str.toLowerCase() === 'n') return { weight: null, confirmVariant: false };

  const hasNote = /[()a-zA-Z]/.test(str) || str.includes('\n');
  const m = str.match(/(\d+(?:\.\d+)?)/);
  if (!m || !m[1]) return { weight: null, confirmVariant: false };
  return { weight: parseFloat(m[1]), confirmVariant: hasNote };
}

/** Robust length parsing helper */
export function parseLength(val: any): number | null {
  if (val === null || val === undefined) return null;
  const str = String(val).trim();
  if (!str || str.toLowerCase() === 'n') return null;
  const m = str.match(/(\d+(?:\.\d+)?)/);
  return m && m[1] ? parseFloat(m[1]) : null;
}

/** Compute status based on profile dimensions and weight */
export function computeProductDataStatus(
  width: number | null,
  height: number | null,
  weight: number | null,
): ProductDataStatus {
  const hasProfile = width !== null && height !== null && width > 0 && height > 0;
  const hasWeight = weight !== null && weight > 0;
  if (hasProfile && hasWeight) return 'OK';
  if (hasProfile && !hasWeight) return 'No weight';
  if (!hasProfile && hasWeight) return 'No profile';
  return 'No profile + no weight';
}

/** Parse an ExcelJS workbook representing the Product Master sheet */
export function parseProductMasterFromWorkbook(workbook: ExcelJS.Workbook): ProductMasterEntry[] {
  const sheet = workbook.getWorksheet(1);
  if (!sheet) return [];

  const products: ProductMasterEntry[] = [];

  for (let r = 2; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r).values as any[];
    if (!row) continue;

    const catName = row[2] ? String(row[2]).trim() : '';
    const webName = row[3] ? String(row[3]).trim() : '';
    const name = catName || webName;
    if (!name || name === 'MINI' || name === 'Sr. No.') continue;

    const wRes = parseDimension(row[5]);
    const hRes = parseDimension(row[6]);
    let width = wRes.val;
    let height = hRes.val;
    const hasMultipleHeights = hRes.multiple;

    if (wRes.isDia && height === null) {
      height = width;
    }

    const nominalLength = parseLength(row[7]);
    const actualLength = parseLength(row[8]);
    const wtRes = parseWeight(row[9]);

    const status = computeProductDataStatus(width, height, wtRes.weight);

    products.push({
      id: `pm-${products.length + 1}`,
      name,
      catName,
      webName,
      widthMm: width,
      heightMm: height,
      hasMultipleHeights,
      nominalLengthMm: nominalLength,
      actualLengthMm: actualLength,
      kgPerNominalMetre: wtRes.weight,
      confirmVariant: wtRes.confirmVariant,
      packFactor: 1.0,
      driverKg: 0,
      extraBoxKg: 0,
      pcsPerBoxRuleCap: null,
      customFixedBoxSize: null,
      status,
    });
  }

  return products;
}

/** JSON export / import */
export function exportProductMasterToJson(master: ProductMasterEntry[]): string {
  return JSON.stringify(master, null, 2);
}

export function importProductMasterFromJson(jsonStr: string): ProductMasterEntry[] {
  const parsed = JSON.parse(jsonStr);
  if (!Array.isArray(parsed)) throw new Error('Invalid JSON: expected array of products');
  return parsed.map((p, idx) => ({
    id: p.id || `pm-${idx + 1}`,
    name: p.name || 'Unknown',
    catName: p.catName || '',
    webName: p.webName || '',
    widthMm: typeof p.widthMm === 'number' ? p.widthMm : null,
    heightMm: typeof p.heightMm === 'number' ? p.heightMm : null,
    hasMultipleHeights: !!p.hasMultipleHeights,
    nominalLengthMm: typeof p.nominalLengthMm === 'number' ? p.nominalLengthMm : null,
    actualLengthMm: typeof p.actualLengthMm === 'number' ? p.actualLengthMm : null,
    kgPerNominalMetre: typeof p.kgPerNominalMetre === 'number' ? p.kgPerNominalMetre : null,
    confirmVariant: !!p.confirmVariant,
    packFactor: typeof p.packFactor === 'number' && p.packFactor > 0 ? p.packFactor : 1.0,
    driverKg: typeof p.driverKg === 'number' ? p.driverKg : 0,
    extraBoxKg: typeof p.extraBoxKg === 'number' ? p.extraBoxKg : 0,
    pcsPerBoxRuleCap: typeof p.pcsPerBoxRuleCap === 'number' ? p.pcsPerBoxRuleCap : null,
    customFixedBoxSize: p.customFixedBoxSize || null,
    status: p.status || computeProductDataStatus(p.widthMm, p.heightMm, p.kgPerNominalMetre),
  }));
}

/**
 * Calibration:
 * When the user types an actual weight on a box that holds one product only,
 * calculate median ratio of actual / (fixture + packaging) estimate.
 * Packaging is subtracted so it is not baked into the product pack factor.
 */
export function computeProductCalibration(
  product: ProductMasterEntry,
  boxes: Box[],
  cells: SectionCell[],
  drawings: Drawing[],
): { medianFactor: number; count: number } | null {
  if (!product.kgPerNominalMetre || product.kgPerNominalMetre <= 0) return null;

  const ratios: number[] = [];
  const cellMap = new Map<string, SectionCell>(cells.map((c) => [c.id, c]));
  const drawingMap = new Map<string, Drawing>(drawings.map((d) => [d.id, d]));

  for (const box of boxes) {
    if (!box.weight || box.weight <= 0) continue;
    if (!box.lines || box.lines.length === 0) continue;

    // Check if box holds only this product
    let onlyThisProduct = true;
    let fixtureOnlyWeight = 0;

    for (const line of box.lines) {
      const cell = cellMap.get(line.cellId);
      if (!cell) continue;
      const dwg = drawingMap.get(cell.drawingId);
      if (!dwg) continue;

      const matched = findProductInMaster(dwg.productName || dwg.productCode, [product]);
      if (!matched || matched.id !== product.id) {
        onlyThisProduct = false;
        break;
      }

      // Piece length in meters
      const pieceLenM = (cell.length || 0) / 1000;
      const lineWeight = (line.qty || 1) * pieceLenM * product.kgPerNominalMetre;
      fixtureOnlyWeight += lineWeight;
    }

    if (onlyThisProduct && fixtureOnlyWeight > 0) {
      const tareKg = calculatePackagingWeightKg(box.dims?.l ?? 0, box.dims?.w ?? 0, box.dims?.h ?? 0);
      ratios.push(box.weight / (fixtureOnlyWeight + tareKg));
    }
  }

  if (ratios.length === 0) return null;

  ratios.sort((a, b) => a - b);
  const mid = Math.floor(ratios.length / 2);
  const median = ratios.length % 2 === 0
    ? (ratios[mid - 1]! + ratios[mid]!) / 2
    : ratios[mid]!;

  return {
    medianFactor: Math.round(median * 1000) / 1000,
    count: ratios.length,
  };
}
