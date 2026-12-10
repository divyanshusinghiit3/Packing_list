/**
 * Packing Rules pure model and seed configurations.
 * Configured in Settings > Packing rules.
 */

import type { Drawing } from './types';

export interface BoxDimensionsCm {
  l: number;
  w: number;
  h: number;
}

/** How a product family actually ships. 'auto' derives it from the product/drawing. */
export type PackingForm = 'auto' | 'straight' | 'bend' | 'arc' | 'ring' | 'circle' | 'cylinder';

export interface PackingRule {
  id?: string;
  family: string;
  pcsPerBox: number;
  boxWidth: number;
  boxHeight: number;
  margin: number;
  keepSectionsTogether: boolean;
  driversInBox: boolean;
  fixedBoxSize?: BoxDimensionsCm | null;
  singleSectionPcsPerBox?: number | null;
  /** Override the derived packaging form for this family. */
  packForm?: PackingForm | null;
  /** Pieces nested/stacked in one flat layer (arcs, rings). */
  piecesPerLayer?: number | null;
  /** Maximum flat layers per box. */
  maxLayers?: number | null;
  /** True when explicitly modified or created by user in Settings. */
  userEdited?: boolean;
}

import seedRulesJson from '../config/seed-packing-rules.json';

/** Seed rules loaded from config file */
export const SEED_PACKING_RULES: PackingRule[] = (seedRulesJson as any[]).map((r, i) => ({
  id: r.id || `seed-${i + 1}`,
  family: r.family,
  pcsPerBox: r.pcsPerBox,
  boxWidth: r.boxWidth || 25,
  boxHeight: r.boxHeight || 25,
  margin: r.margin || 10,
  keepSectionsTogether: !!r.keepSectionsTogether,
  driversInBox: r.driversInBox !== false && r.driversShipInBox !== false,
  fixedBoxSize: r.fixedBoxSize || null,
  singleSectionPcsPerBox: r.singleSectionPcsPerBox || null,
  packForm: r.packForm || 'auto',
  piecesPerLayer: r.piecesPerLayer || null,
  maxLayers: r.maxLayers || null,
}));

/** Normalized uppercase string preserving token spaces for boundary-aware rule matching */
function normalizeSpacedUpper(val: string): string {
  return (val || '')
    .replace(/\bslimline\s*1\.?25\b/gi, 'SL1.25')
    .replace(/\bserpentine\s*[-–—_\s]*(40|50|60|90|100)\b/gi, 'SPT$1')
    .replace(/\bsurafce\b/gi, 'surface')
    .replace(/\bpendent\b/gi, 'pendant')
    .replace(/\bpyxsis\b/gi, 'pyxis')
    .replace(/\btin\s+can\b/gi, 'tincan')
    .toUpperCase()
    .replace(/[\s\-_.()/×+]+/g, ' ')
    .trim();
}

function doesRuleMatchTarget(rawTarget: string, cleanedRule: string): boolean {
  const spaced = normalizeSpacedUpper(rawTarget);
  if (!spaced) return false;

  let cleanedTarget = '';
  const origIdxOfCleaned: number[] = [];
  for (let i = 0; i < spaced.length; i++) {
    const ch = spaced[i]!;
    if (ch !== ' ') {
      cleanedTarget += ch;
      origIdxOfCleaned.push(i);
    }
  }

  const endsWithDigit = /\d$/.test(cleanedRule);
  const endsWithLetter = /[A-Z]$/.test(cleanedRule);
  const isShort = cleanedRule.length <= 4;
  let searchFrom = 0;
  while (searchFrom <= cleanedTarget.length - cleanedRule.length) {
    const idx = cleanedTarget.indexOf(cleanedRule, searchFrom);
    if (idx === -1) break;
    searchFrom = idx + 1;

    // Prevent numeric prefix collision (e.g. "TR6" matching "TR62" in "TR-62mm", "SPT40" matching "SPT400")
    const nextCleaned = cleanedTarget[idx + cleanedRule.length] || '';
    if (endsWithDigit && /\d/.test(nextCleaned)) {
      continue;
    }

    const origStart = origIdxOfCleaned[idx]!;
    const origEnd = origIdxOfCleaned[idx + cleanedRule.length - 1]!;
    const prevOrig = origStart > 0 ? spaced[origStart - 1]! : ' ';
    const nextOrig = origEnd + 1 < spaced.length ? spaced[origEnd + 1]! : ' ';
    const matchedSliceHadSpace = spaced.slice(origStart, origEnd + 1).includes(' ');

    // Prevent trailing letter bleeding into a following noise word across a delimiter (e.g. "LPL1-CW" matching "LPL1C")
    if (matchedSliceHadSpace && endsWithLetter && /[A-Z]/.test(nextOrig)) {
      continue;
    }

    if (isShort) {
      // Short codes (<= 4 chars, e.g. "FB", "TR6", "SPT") require a left token/digit boundary
      if (/[A-Z]/.test(prevOrig)) {
        continue;
      }
      if (!endsWithDigit && /[A-Z]/.test(nextOrig)) {
        continue;
      }
    }

    return true;
  }

  return false;
}

/** Clean string for matching: strip hyphens, spaces, underscores, parens, standardize common variants */
export function cleanFamilyKey(val: string): string {
  return normalizeSpacedUpper(val).replace(/\s+/g, '');
}

/** Extract the suspected product family from a drawing for display / rule creation */
export function extractProductFamily(drawing: Drawing): string {
  const cleanDisplay = (s: string) => s.trim().replace(/_/g, ' ').replace(/\s+/g, ' ').trim();

  // If drawing has productName, check that
  const pName = (drawing.productName || '').trim();
  if (pName && !/^(?:PENDANT|SURFACE|RECESSED|LINEAR|FIXTURE|CUSTOM|DRAWING)$/i.test(pName)) {
    // Normalize underscores to spaces (e.g. "ara_small_59" -> "ara small 59", "Light_Rod_100" -> "Light Rod 100")
    return cleanDisplay(pName);
  }

  // Check product code
  const pCode = (drawing.productCode || '').trim();
  if (pCode) {
    const strippedCode = pCode.replace(/^\d{3,6}[-_\s]+/, '');
    if (strippedCode && strippedCode !== pCode) {
      const segs = strippedCode.split(/[-–—]/).map((s) => s.trim()).filter(Boolean);
      const firstSeg = segs[0] || '';
      if (
        firstSeg &&
        /^(?:ara|carina|nova|lupus|orion|tincan|moonfull|theta|pavo|dl|light)$/i.test(firstSeg) &&
        segs.length > 1
      ) {
        const taken = [firstSeg];
        for (let i = 1; i < Math.min(3, segs.length); i++) {
          if (
            /^(?:small|medium|large|mini|micro|midi|cylinder|twin|glowline|beamspot|beam|glow|spot|rod|\d{2,5})$/i.test(
              segs[i]!,
            )
          ) {
            taken.push(segs[i]!);
          } else {
            break;
          }
        }
        return cleanDisplay(taken.join(' '));
      }
      if (firstSeg) return cleanDisplay(firstSeg);
    }
    const parts = pCode.split('-');
    if (parts.length > 1 && parts[1]) {
      return cleanDisplay(parts[1]);
    }
    const bareSeg = pCode.split(/[-–—]/)[0]?.trim();
    if (bareSeg && /[A-Za-z]/.test(bareSeg)) {
      return cleanDisplay(bareSeg);
    }
  }

  // Check drawingNo — may be in Light_Rod_100 or ara_small_59 format
  const drw = (drawing.drawingNo || '').trim();
  if (/^[A-Za-z].*_/.test(drw)) {
    return cleanDisplay(drw);
  }
  const drwParts = drw.split('-');
  if (drwParts.length > 1 && drwParts[1]) {
    return cleanDisplay(drwParts[1]);
  }

  return pName ? cleanDisplay(pName) : (drw ? cleanDisplay(drw) : 'Unknown');
}

/**
 * Match a drawing to a packing rule.
 * Match order prioritises longer family names first (e.g. LPLRT3.5 before LPLRT).
 * Matches product name inside the DRW NO. text, product code, or product name (case-insensitive).
 */
export function findRuleForDrawing(
  drawing: Drawing,
  rules: PackingRule[],
): PackingRule | undefined {
  if (!rules || rules.length === 0) return undefined;

  // Sort rules with longer family names first to avoid sub-string collisions
  const sortedRules = [...rules].sort(
    (a, b) => cleanFamilyKey(b.family).length - cleanFamilyKey(a.family).length,
  );

  const targets = [
    drawing.drawingNo || '',
    drawing.productCode || '',
    drawing.productName || '',
  ];

  for (const rule of sortedRules) {
    const cleanedRule = cleanFamilyKey(rule.family);
    if (!cleanedRule) continue;

    for (const target of targets) {
      if (doesRuleMatchTarget(target, cleanedRule)) {
        return rule;
      }
    }
  }

  return undefined;
}

/** Export rules to JSON string */
export function exportPackingRulesToJson(rules: PackingRule[]): string {
  return JSON.stringify(rules, null, 2);
}

/** Import rules from JSON string with validation */
export function importPackingRulesFromJson(
  jsonStr: string,
): { success: boolean; rules?: PackingRule[]; error?: string } {
  try {
    const parsed = JSON.parse(jsonStr);
    if (!Array.isArray(parsed)) {
      return { success: false, error: 'Expected an array of packing rules.' };
    }

    const validated: PackingRule[] = [];
    for (let i = 0; i < parsed.length; i++) {
      const item = parsed[i];
      if (!item || typeof item !== 'object') {
        return { success: false, error: `Item ${i + 1} is not an object.` };
      }
      const family = typeof item.family === 'string' ? item.family.trim() : '';
      if (!family) {
        return { success: false, error: `Item ${i + 1} is missing a product family.` };
      }
      const pcsPerBox = Number(item.pcsPerBox);
      if (isNaN(pcsPerBox) || pcsPerBox <= 0) {
        return { success: false, error: `Rule "${family}" must have pcsPerBox > 0.` };
      }
      const boxWidth = Number(item.boxWidth) || 25;
      const boxHeight = Number(item.boxHeight) || 25;
      const margin = typeof item.margin === 'number' ? item.margin : 10;
      const keepSectionsTogether = Boolean(item.keepSectionsTogether);
      const driversInBox = item.driversInBox !== undefined ? Boolean(item.driversInBox) : true;

      let fixedBoxSize: BoxDimensionsCm | null = null;
      if (item.fixedBoxSize && typeof item.fixedBoxSize === 'object') {
        const l = Number(item.fixedBoxSize.l) || 0;
        const w = Number(item.fixedBoxSize.w) || 0;
        const h = Number(item.fixedBoxSize.h) || 0;
        if (l > 0 && w > 0 && h > 0) {
          fixedBoxSize = { l, w, h };
        }
      }

      const singleSectionPcsPerBox =
        typeof item.singleSectionPcsPerBox === 'number' && item.singleSectionPcsPerBox > 0
          ? item.singleSectionPcsPerBox
          : null;

      const allowedForms: PackingForm[] = ['auto', 'straight', 'bend', 'arc', 'ring', 'circle', 'cylinder'];
      const packForm = allowedForms.includes(item.packForm) ? item.packForm : 'auto';
      const piecesPerLayer =
        typeof item.piecesPerLayer === 'number' && item.piecesPerLayer > 0
          ? Math.floor(item.piecesPerLayer)
          : null;
      const maxLayers =
        typeof item.maxLayers === 'number' && item.maxLayers > 0
          ? Math.floor(item.maxLayers)
          : null;

      validated.push({
        family,
        pcsPerBox,
        boxWidth,
        boxHeight,
        margin,
        keepSectionsTogether,
        driversInBox,
        fixedBoxSize,
        singleSectionPcsPerBox,
        packForm,
        piecesPerLayer,
        maxLayers,
      });
    }

    return { success: true, rules: validated };
  } catch (err: any) {
    return { success: false, error: `Invalid JSON: ${err?.message || 'Parse error'}` };
  }
}
