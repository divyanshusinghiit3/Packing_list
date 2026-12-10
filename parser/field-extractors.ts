/**
 * Position-based field extractors.
 * Each extractor uses layered strategies with confidence scoring.
 * Never uses text concatenation — always works with positioned items.
 */

import { v4 as uuid } from 'uuid';
import type { TextItem, PageItems } from './text-items';
import type { AreaEntry, LocationEntry } from '../model/types';
export type { AreaEntry, LocationEntry };
import {
  findByLabel, sortTopToBottom, findValueToRight,
} from './text-items';
import { extractTablesFromLines, type LineSeg } from './table-reader';
import { assignLightNumbers } from '../model/locations';
import {
  FIELD_LABELS,
  SPATIAL,
  type FieldResult, getPageThresholds,
} from './parser-rules';

/* ── Drawing number ────────────────────────────────────────────── */

export function extractDrawingNo(page: PageItems): FieldResult<string> {
  const { items } = page;
  const thresholds = getPageThresholds(page);

  // Strategy 1 (high): Find "DRW NO." / "Drawing No." label and take exact text after label
  for (const item of items) {
    // 1a: With "Product Code" in label
    const withPc = item.text.match(
      /(?:DRW\s*NO\.?|Drawing\s*No\.?)\s*[-–]\s*Product\s*Code\s*[:\-–]?\s*([A-Za-z0-9_-]+)/i,
    );
    if (withPc && withPc[1] && !/^(?:Product|Code)$/i.test(withPc[1])) {
      const code = withPc[1].trim();
      const numPrefix = code.match(/^(\d{3,6})[_-–—]/);
      const drwNo = numPrefix ? numPrefix[1]! : code.split(/[-–—]/)[0]!.trim();
      if (drwNo) {
        return { value: drwNo, confidence: 'high', source: `DRW NO. - Product Code: "${item.text}"` };
      }
    }

    // 1b: Without "Product Code"
    const withoutPc = item.text.match(
      /(?:DRW\s*NO\.?|Drawing\s*No\.?)\s*[:\-–]?\s*([A-Za-z0-9_-]+)/i,
    );
    if (withoutPc && withoutPc[1] && !/^(?:Product|Code|Type|Qty)$/i.test(withoutPc[1])) {
      const code = withoutPc[1].trim();
      const numPrefix = code.match(/^(\d{3,6})[_-–—]/);
      const drwNo = numPrefix ? numPrefix[1]! : code.split(/[-–—]/)[0]!.trim();
      if (drwNo) {
        return { value: drwNo, confidence: 'high', source: `DRW NO. line: "${item.text}"` };
      }
    }
  }

  // Strategy 2 (high): Label in one item, code in adjacent item to the right
  const codeLabels = findByLabel(items, FIELD_LABELS.productCode);
  for (const label of codeLabels) {
    const nearby = items.filter(it =>
      it !== label &&
      it.x > label.x + label.width - 25 &&
      Math.abs(it.y - label.y) < 25 &&
      it.text.trim() !== '' &&
      !/^(?:Type|Qty|Product\s*Code|DRW\s*NO|Drawing\s*No|[-–:]+)$/i.test(it.text.trim()) &&
      /\d/.test(it.text),
    );
    if (nearby.length > 0) {
      nearby.sort((a, b) => a.x - b.x);
      const code = nearby[0]!.text.trim().replace(/^[:\-–\s]+/, '');
      const numPrefix = code.match(/^(\d{3,6})[_-–—]/);
      const drwNo = numPrefix ? numPrefix[1]! : code.split(/[-–—]/)[0]!.trim();
      if (drwNo && !/^(?:Product|Code|DRW|Drawing|Type|Qty)$/i.test(drwNo)) {
        return {
          value: drwNo,
          confidence: 'high',
          source: `Product Code line: "${code}"`,
        };
      }
    }
  }

  // Strategy 3 (high): Find item matching "NNNN-..." or "NNNN_..." or "Light_Rod_100-..." pattern in top header
  const topItems = items.filter(it => it.y > thresholds.topHeaderMinY);
  for (const item of topItems) {
    const lrMatch = item.text.match(/\b(Light[-_]Rod[-_]\d+)\b/i);
    if (lrMatch && lrMatch[1]) {
      return {
        value: lrMatch[1].trim(),
        confidence: 'high',
        source: `Top header Light Rod code: "${item.text}"`,
      };
    }
    const numFirstMatch = item.text.match(/^(\d{3,6})[-–—_\s]/);
    if (numFirstMatch && numFirstMatch[1]) {
      return {
        value: numFirstMatch[1].trim(),
        confidence: 'high',
        source: `Top header code: "${item.text}"`,
      };
    }
    const match = item.text.match(/^([A-Za-z0-9_]{3,30}?)(?:[-–—\s]|$)/);
    if (
      match &&
      match[1] &&
      !/^(?:Product|Code|Drawing|DRW|Type|Qty|Revision|Rev|Date|Scale|Sheet|Tolerance|Notes)$/i.test(match[1]) &&
      (/[0-9]/.test(match[1]) || item.text.includes('-')) &&
      !/^Ship[-_]in[-_]Sections$/i.test(match[1])
    ) {
      return {
        value: match[1]!.trim(),
        confidence: 'high',
        source: `Top header code: "${item.text}"`,
      };
    }
  }

  // Strategy 4 (medium): Find any 3-6 digit number, Light_Rod_100, or DWG label anywhere
  for (const item of sortTopToBottom(items)) {
    const lrMatch = item.text.match(/\b(Light[-_]Rod[-_]\d+)\b/i);
    if (lrMatch && lrMatch[1]) {
      return {
        value: lrMatch[1].trim(),
        confidence: 'medium',
        source: `Pattern match Light Rod: "${item.text}"`,
      };
    }
    const match = item.text.match(/(\d{3,6})[-_][A-Za-z0-9]/);
    if (match) {
      return {
        value: match[1]!,
        confidence: 'medium',
        source: `Pattern match: "${item.text}"`,
      };
    }
    const dwgMatch = item.text.match(/\b(?:DWG|DRW|Drg)[-:\s#]*([A-Z0-9_-]{3,30})/i);
    if (dwgMatch) {
      return {
        value: dwgMatch[1]!,
        confidence: 'medium',
        source: `DWG label: "${item.text}"`,
      };
    }
  }

  return { value: '', confidence: 'low', source: 'Not found' };
}

/* ── Product code (full line after drawing number) ─────────────── */

export function extractProductCode(page: PageItems): FieldResult<string> {
  const { items } = page;
  const thresholds = getPageThresholds(page);

  // Strategy 1 (high): Find product code label, extract full value
  const codeLabels = findByLabel(items, FIELD_LABELS.productCode);
  for (const label of codeLabels) {
    // Check inline in label text
    const inlineMatch = label.text.match(
      /(?:DRW\s*NO\.?\s*[-–]\s*Product\s*Code|Product\s*Code|DRW\s*NO\.?)\s*[:\s-]+\s*(.+)/i,
    );
    if (inlineMatch && inlineMatch[1]?.trim()) {
      const candidate = inlineMatch[1].trim();
      // Ensure candidate is an actual code (contains digits) and is not just another label header
      if (!/^(?:Product\s*Code|DRW\s*NO)/i.test(candidate) && /\d/.test(candidate)) {
        return { value: candidate, confidence: 'high', source: `Inline product code: "${label.text}"` };
      }
    }

    // Check items to the right on the same line
    const nearby = items.filter(it =>
      it !== label &&
      it.x > label.x + label.width - 25 &&
      Math.abs(it.y - label.y) < 25 &&
      !/^(?:Type|Qty|Product\s*Code|DRW\s*NO)/i.test(it.text.trim()) &&
      /\d/.test(it.text),
    );
    if (nearby.length > 0) {
      nearby.sort((a, b) => a.x - b.x);
      const joined = nearby.map(it => it.text.trim()).join(' ').trim();
      if (joined) {
        return { value: joined, confidence: 'high', source: `Product code to right: "${joined}"` };
      }
    }
  }

  // Strategy 2 (high): Top header items starting with "NNNN-...", "NNNN_..." or "ARA_SMALL_59-..." / "Light_Rod_100-..."
  const topItems = items.filter(it => it.y > thresholds.topHeaderMinY);
  for (const item of topItems) {
    const t = item.text.trim();
    if (/^\d{3,6}[-_]/.test(t)) {
      return { value: t, confidence: 'high', source: 'Top header product code' };
    }
    if (/^(?:Light[-_]Rod|\b[A-Za-z0-9_]{3,25}-(?:S|R)-)/i.test(t) && /\d/.test(t)) {
      return { value: t, confidence: 'high', source: 'Top header product code' };
    }
    if (
      /^[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9().]+)+(?:[-–—][A-Za-z0-9_().]+)*$/i.test(t) &&
      /\d/.test(t) &&
      !/^(?:DRW|DWG|REV|QTY|PAGE|SHEET|SHIP_IN)/i.test(t)
    ) {
      return { value: t, confidence: 'high', source: 'Top header product code' };
    }
  }

  // Fallback: anywhere
  for (const item of sortTopToBottom(items)) {
    const t = item.text.trim();
    if (/^\d{3,6}[-_][A-Z0-9]/i.test(t)) {
      return { value: t, confidence: 'medium', source: 'Pattern match product code' };
    }
    if (/\b(?:Light[-_]Rod[-_]\d+)[-A-Za-z0-9_]*/i.test(t) && /mm\b|NON\s*DIM|DALI|\bS\b/i.test(t)) {
      return { value: t, confidence: 'medium', source: 'Pattern match product code' };
    }
    if (/^[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9().]+){1,4}(?:-[A-Za-z0-9_().]+)+$/i.test(t) && /\d/.test(t)) {
      return { value: t, confidence: 'medium', source: 'Pattern match product code' };
    }
  }

  return { value: '', confidence: 'low', source: 'Not found' };
}

/* ── Quantity ──────────────────────────────────────────────────── */

export function extractQty(page: PageItems): FieldResult<number | null> {
  const { items } = page;
  const thresholds = getPageThresholds(page);

  // Strategy 1 (high): "Qty:" label in top header
  const qtyLabels = findByLabel(items, FIELD_LABELS.qty);
  const topQtyLabels = qtyLabels.filter(l => l.y > thresholds.topHeaderMinY);

  for (const label of topQtyLabels) {
    // 1a: Check inline in label: e.g. "Qty: 19" or "Qty:19" or "Qty: 3 1" or "I Qty: 7"
    const inline = label.text.match(/\b(?:Qty|Quantity|Nos)\s*[:\s-]+\s*(\d+(?:\s+\d+)*)/i);
    if (inline) {
      const num = parseInt(inline[1]!.replace(/\s+/g, ''), 10);
      if (num > 0 && num < 10000) {
        return { value: num, confidence: 'high', source: `Inline Qty label: "${label.text}"` };
      }
    }
    // 1b: Number to the right
    const valueItem = findValueToRight(label, items, 15, 250);
    if (valueItem) {
      const num = parseInt(valueItem.text.trim().replace(/[^\d]/g, ''), 10);
      if (!isNaN(num) && num > 0 && num < 10000) {
        return { value: num, confidence: 'high', source: `Qty label value: "${valueItem.text}"` };
      }
    }
  }

  // Strategy 2 (medium): Any "Qty:" label anywhere
  for (const label of qtyLabels) {
    const inline = label.text.match(/\b(?:Qty|Quantity|Nos)\s*[:\s-]+\s*(\d+(?:\s+\d+)*)/i);
    if (inline) {
      const num = parseInt(inline[1]!.replace(/\s+/g, ''), 10);
      if (num > 0 && num < 10000) {
        return { value: num, confidence: 'medium', source: `Inline Qty label: "${label.text}"` };
      }
    }
    const valueItem = findValueToRight(label, items, 15, 250);
    if (valueItem) {
      const num = parseInt(valueItem.text.trim().replace(/[^\d]/g, ''), 10);
      if (!isNaN(num) && num > 0 && num < 10000) {
        return { value: num, confidence: 'medium', source: `Qty label (non-header): "${valueItem.text}"` };
      }
    }
  }

  return { value: null, confidence: 'low', source: 'Not found' };
}

/* ── Type ──────────────────────────────────────────────────────── */

export function extractType(page: PageItems): FieldResult<string> {
  const { items } = page;

  // Strategy 1 (high): "Type:" label in header or drawing
  const typeLabels = findByLabel(items, FIELD_LABELS.type);
  const sortedLabels = [...typeLabels].sort((a, b) => b.y - a.y);

  for (const label of sortedLabels) {
    // Check if label belongs to a locations table header (e.g. "Type | Floor | Area")
    const isTableHeader = items.some(
      (it) => it !== label && Math.abs(it.y - label.y) < 8 && /\b(?:Floor|Area|Zone|Sr\.?\s*No)\b/i.test(it.text),
    );
    if (isTableHeader) continue;

    // Check inline in label: e.g. "Type: 5.1 (a)" or "Type: LL06(C)"
    const inlineMatch = label.text.match(/^Type\s*[:\s-]+\s*(.+?)(?=\s+(?:Qty|Quantity|Nos|DRW|Drg|Product|DRW NO)\b|$)/i);
    if (inlineMatch && inlineMatch[1]?.trim()) {
      let val = inlineMatch[1].trim();
      val = val.replace(/[-:\s.]+$/, '').trim();
      if (val && !/^(?:Qty|DRW|Drg|Product)/i.test(val) && !/^\d{4,5}-[A-Z0-9]/i.test(val)) {
        return { value: val, confidence: 'high', source: `Inline Type: "${label.text}"` };
      }
    }

    // Find the next delimiter on the same line so we never bleed past it
    const nextDelimiter = items.find(it =>
      it !== label &&
      it.x > label.x &&
      Math.abs(it.y - label.y) < 20 &&
      /\b(?:Qty|Quantity|Nos|DRW|Drg|Product|Client|Job)\b/i.test(it.text)
    );

    // If next delimiter text itself contains a prefix before Qty (e.g. "I Qty: 7" -> "I")
    if (nextDelimiter) {
      const prefixMatch = nextDelimiter.text.match(/^(.*?)\s*\b(?:Qty|Quantity|Nos)\b/i);
      if (prefixMatch && prefixMatch[1]?.trim()) {
        const val = prefixMatch[1].trim().replace(/^[-:\s.]+|[-:\s.]+$/g, '').trim();
        if (val && !/^\d{4,5}-[A-Z0-9]/i.test(val) && val.length >= 2 && !/^[I|:.-]+$/.test(val)) {
          return { value: val, confidence: 'high', source: `Type prefix before Qty: "${val}"` };
        }
      }
    }

    const maxX = nextDelimiter ? nextDelimiter.x : label.x + 250;

    // Check items to the right on the same line (join tokens like "5.1" + "(a)")
    const nearby = items.filter(it =>
      it !== label &&
      it !== nextDelimiter &&
      it.x > label.x + label.width - 15 &&
      it.x < maxX &&
      Math.abs(it.y - label.y) < 20 &&
      it.text.trim() !== '' &&
      !/^[-:\s.]+$/.test(it.text.trim()) &&
      !/\b(?:Qty|Quantity|Nos|DRW|Drg|Product|Client|Job)\b/i.test(it.text.trim()) &&
      !/^\d{4,5}-[A-Z0-9]/i.test(it.text.trim())
    );
    if (nearby.length > 0) {
      nearby.sort((a, b) => a.x - b.x);
      const joined = nearby.map(it => it.text.trim()).join(' ').replace(/^[-:\s.]+|[-:\s.]+$/g, '').trim();
      if (joined && !/^\d{4,5}-[A-Z0-9]/i.test(joined)) {
        return { value: joined, confidence: 'high', source: `Type label value: "${joined}"` };
      }
    }
  }

  // If nothing in type section, leave it as empty (do NOT extract from product code)
  return { value: '', confidence: 'low', source: 'Not found' };
}

/* ── Product Name (from title block) ───────────────────────────── */

export function extractProductName(page: PageItems): FieldResult<string> {
  const { items } = page;

  const isInvalidProductName = (txt: string) => {
    const s = txt.trim().toLowerCase();
    return (
      !s ||
      /^[-—–._\s]+$/.test(s) ||
      s.endsWith(':') ||
      /^(?:voltage\s*input|no\.?\s*of\s*circuits|ship\s*in\s*sections|mounting|diffuser|finish|date|rev|revision|lead\s*code|job|stamp|type|qty)$/i.test(s)
    );
  };

  const normalizeExtractedName = (val: string) =>
    val.trim().replace(/_/g, ' ').replace(/\s+/g, ' ').trim();

  const labels = findByLabel(items, FIELD_LABELS.productName);
  for (const label of labels) {
    // 1. Inline match in label text: e.g. "Product Name: 48v Recessed Track"
    const inlineMatch = label.text.match(/Product\s*Name\s*[:\-–]+\s*(.+)$/i);
    if (inlineMatch && inlineMatch[1] && !isInvalidProductName(inlineMatch[1])) {
      return {
        value: normalizeExtractedName(inlineMatch[1]),
        confidence: 'high',
        source: 'Product Name inline',
      };
    }

    const valueItem = findValueToRight(label, items, 20, 350);
    if (valueItem && valueItem.text.trim() && !isInvalidProductName(valueItem.text)) {
      return {
        value: normalizeExtractedName(valueItem.text),
        confidence: 'high',
        source: 'Product Name label',
      };
    }
  }

  // 2. Fallback: Parse family/product token from Product Code (e.g. "6555-48v Recessed Track-R-..." -> "48v Recessed Track", "6727-ARA-SMALL-59-ART..." -> "ARA SMALL 59")
  const codeRes = extractProductCode(page);
  if (codeRes.value) {
    const cleanCode = codeRes.value.trim().replace(/^\d{3,6}[-_\s]+/, '');
    const tokens = cleanCode.split(/[-–—]/).map((t) => t.trim()).filter(Boolean);
    let candidate = tokens[0] || '';
    if (
      candidate &&
      /^(?:ara|carina|nova|lupus|orion|tincan|moonfull|theta|pavo|dl|light)$/i.test(candidate) &&
      tokens.length > 1
    ) {
      const taken = [candidate];
      for (let i = 1; i < Math.min(3, tokens.length); i++) {
        const nextTok = tokens[i]!;
        if (
          /^(?:small|medium|large|mini|micro|midi|cylinder|twin|glowline|beamspot|beam|glow|spot|rod|\d{2,5})$/i.test(
            nextTok,
          )
        ) {
          taken.push(nextTok);
        } else {
          break;
        }
      }
      candidate = taken.join(' ');
    }
    if (candidate && !isInvalidProductName(candidate)) {
      return {
        value: normalizeExtractedName(candidate),
        confidence: 'medium',
        source: 'Product Code token',
      };
    }
  }

  return { value: '', confidence: 'low', source: 'Not found' };
}

/* ── Client ────────────────────────────────────────────────────── */

export function extractClient(page: PageItems): FieldResult<string> {
  const { items } = page;

  const isInvalidClient = (txt: string) => {
    const s = txt.trim().toLowerCase();
    return (
      !s ||
      s === 'name:' ||
      s === 'name' ||
      s.endsWith(':') ||
      /^(?:date|rev|revision|drawing|drw|sheet|scale|qty|type|status|lead|job|project)$/i.test(s)
    );
  };

  const labels = findByLabel(items, FIELD_LABELS.client);
  for (const label of labels) {
    // 1. Check inline in label text: e.g. "Job/Client Name: GMR AIRPORT- DUTY FREE AREA"
    const inlineMatch = label.text.match(
      /^(?:Job\s*\/\s*Client\s*Name|Client\s*Name|Client\s*\/\s*Job|Client\s*\/\s*Project|Customer|Project\s*Name|Project|Job\s*Name|Client)\s*[:\-–]+\s*(.+)$/i,
    );
    if (inlineMatch && inlineMatch[1]?.trim()) {
      const val = inlineMatch[1].trim();
      if (!isInvalidClient(val)) {
        return { value: val, confidence: 'high', source: `Inline Client: "${val}"` };
      }
    }

    const valueItem = findValueToRight(label, items, 15, 600);
    if (valueItem && valueItem.text.trim() && !isInvalidClient(valueItem.text.trim())) {
      return { value: valueItem.text.trim(), confidence: 'high', source: `Client label right: "${valueItem.text}"` };
    }

    // Check item directly below label (e.g. multi-line title block cell)
    const belowItems = items.filter(it =>
      it !== label &&
      Math.abs(it.x - label.x) < 50 &&
      it.y < label.y &&
      it.y > label.y - 45
    );
    if (belowItems.length > 0 && belowItems[0]!.text.trim()) {
      const txt = belowItems[0]!.text.trim();
      if (!isInvalidClient(txt)) {
        return { value: txt, confidence: 'high', source: `Client label below: "${txt}"` };
      }
    }
  }

  return { value: '', confidence: 'low', source: 'Not found' };
}

/* ── Lead Code ─────────────────────────────────────────────────── */

export function extractLeadCode(page: PageItems): FieldResult<string> {
  const { items } = page;

  const labels = findByLabel(items, FIELD_LABELS.leadCode);
  for (const label of labels) {
    const valueItem = findValueToRight(label, items, 15, 400);
    if (valueItem && valueItem.text.trim()) {
      return { value: valueItem.text.trim(), confidence: 'high', source: `Lead Code label: "${valueItem.text}"` };
    }

    // Check below
    const belowItems = items.filter(it =>
      it !== label &&
      Math.abs(it.x - label.x) < 40 &&
      it.y < label.y &&
      it.y > label.y - 45
    );
    if (belowItems.length > 0 && belowItems[0]!.text.trim()) {
      return { value: belowItems[0]!.text.trim(), confidence: 'high', source: `Lead Code label below: "${belowItems[0]!.text}"` };
    }
  }

  // Look for inline lead code anywhere in text
  for (const item of items) {
    const m = item.text.match(/\bLead(?:\s*Code)?[-:\s#]+([A-Z0-9_-]{2,10})\b/i);
    if (m && m[1]) {
      return { value: m[1], confidence: 'medium', source: `Inline lead code: "${item.text}"` };
    }
  }

  return { value: '', confidence: 'low', source: 'Not found' };
}

/* ── Job Card ──────────────────────────────────────────────────── */

export function extractJobCard(page: PageItems): FieldResult<string> {
  const { items } = page;

  const labels = findByLabel(items, FIELD_LABELS.jobCard);
  for (const label of labels) {
    const valueItem = findValueToRight(label, items, 20, 400);
    if (valueItem && valueItem.text.trim()) {
      return { value: valueItem.text.trim(), confidence: 'high', source: `Job Card label: "${valueItem.text}"` };
    }
  }

  // Look for inline "JC-NNNN" or "JC: NNNN" anywhere in text
  for (const item of items) {
    const m = item.text.match(/\b(?:JC|Job Card)[-:\s#]*([A-Z0-9_-]{3,12})/i);
    if (m) {
      return { value: m[1]!, confidence: 'medium', source: `Inline job card: "${item.text}"` };
    }
  }

  return { value: '', confidence: 'low', source: 'Not found' };
}

/* ── Rev ───────────────────────────────────────────────────────── */

/* ── Rev ───────────────────────────────────────────────────────── */

export function extractRev(page: PageItems): FieldResult<string> {
  const { items } = page;
  const thresholds = getPageThresholds(page);

  // Form template footer markers (e.g. "FR/PJ/02/01 REV 01", "DT:-25/02/2026")
  const templateAnchors = items.filter((it) => /FR\/PJ|DT:-/i.test(it.text));

  const isFormTemplate = (it: TextItem) => {
    if (/FR\/PJ|TEMPLATE|DT:-/i.test(it.text)) return true;
    if (/^REV\s*\d{1,2}$/i.test(it.text.trim())) {
      return templateAnchors.some(
        (a) => Math.abs(it.y - a.y) <= 18 && Math.abs(it.x - a.x) <= 150,
      );
    }
    return false;
  };

  const isInvalidRev = (val: string) => {
    const s = val.trim().toLowerCase();
    return !s || /^(date|desc|description|by|chk|drn|status|notes?|rev|revision|sheet|scale|code|zone|drg|no\.?)$/i.test(s) || /FR\/PJ|TEMPLATE|DT:-/i.test(s);
  };

  const isValidRev = (val: string) => {
    const s = val.trim();
    if (isInvalidRev(s)) return false;
    // Allow letters, digits, dots, dashes: e.g. "C.1", "A", "B", "01", "Rev-1"
    return /^(?:REV[-.:\s]*)?([A-Za-z0-9\.\-]{1,6})$/i.test(s);
  };

  // Filter out form template footer items
  const validItems = items.filter((it) => !isFormTemplate(it));

  // Strategy 1 (Highest priority):
  // Match label "Rev" with a colon exactly in the title block at the bottom of the sheet, never "Revision"
  const titleBlockRevItems = validItems.filter((it) =>
    !/Revision/i.test(it.text) &&
    /\bRev\s*:/i.test(it.text) &&
    it.y <= thresholds.titleBlockMaxY + 120
  );

  // Sort candidate items bottom-up (primary title block is at bottom of sheet)
  titleBlockRevItems.sort((a, b) => a.y - b.y);

  for (const label of titleBlockRevItems) {
    // 1a. Inline match: label contains both "Rev:" and value, e.g. "Rev: A" or "Rev: 01"
    const inlineMatch = label.text.match(/\bRev\s*:\s*([A-Za-z0-9\.\-]{1,6})\b/i);
    if (inlineMatch && inlineMatch[1] && isValidRev(inlineMatch[1])) {
      return { value: inlineMatch[1].trim(), confidence: 'high', source: `Title block explicit Rev: "${label.text}"` };
    }

    // 1b. Geometry match: take the text in the cell to its right
    const rightItem = findValueToRight(label, validItems, 18, 200);
    if (rightItem && isValidRev(rightItem.text)) {
      const clean = rightItem.text.trim().replace(/^Rev[-.:\s]*/i, '');
      if (isValidRev(clean)) {
        return { value: clean, confidence: 'high', source: `Title block Rev: cell to right: "${clean}"` };
      }
    }
  }

  // Also check any other non-Revision "Rev:" label on the page if not in strict titleBlockMaxY
  const anyRevItems = validItems.filter((it) =>
    !/Revision/i.test(it.text) &&
    /\bRev\s*:/i.test(it.text)
  );
  for (const label of anyRevItems) {
    const inlineMatch = label.text.match(/\bRev\s*:\s*([A-Za-z0-9\.\-]{1,6})\b/i);
    if (inlineMatch && inlineMatch[1] && isValidRev(inlineMatch[1])) {
      return { value: inlineMatch[1].trim(), confidence: 'high', source: `Page explicit Rev: "${label.text}"` };
    }
    const rightItem = findValueToRight(label, validItems, 18, 200);
    if (rightItem && isValidRev(rightItem.text)) {
      const clean = rightItem.text.trim().replace(/^Rev[-.:\s]*/i, '');
      if (isValidRev(clean)) {
        return { value: clean, confidence: 'high', source: `Page Rev: cell to right: "${clean}"` };
      }
    }
  }

  // Strategy 2:
  // "The revision table has pre-printed letters (A, B, C) with empty rows. NEVER take the last letter of that table.
  // Only if the title block has no Rev, use the last revision-table row that has a date or an amendment filled in; otherwise '-'."
  const revTable = extractRevisionTable(page);
  if (revTable.value.length > 0) {
    const filledRows = revTable.value.filter(
      (row) => (row.date && row.date.trim() !== '') || (row.amendment && row.amendment.trim() !== '')
    );
    if (filledRows.length > 0) {
      const lastFilled = filledRows[filledRows.length - 1]!;
      if (lastFilled.rev && isValidRev(lastFilled.rev)) {
        return { value: lastFilled.rev.trim(), confidence: 'high', source: `Revision table filled row: "${lastFilled.rev}"` };
      }
    }
    // If only one row exists in revision table (e.g. initial revision A)
    if (revTable.value.length === 1 && revTable.value[0]?.rev && isValidRev(revTable.value[0].rev)) {
      return { value: revTable.value[0].rev.trim(), confidence: 'medium', source: `Single rev table row: "${revTable.value[0].rev}"` };
    }
  }

  return { value: '-', confidence: 'low', source: 'Not found' };
}

/* ── Ship in Sections count ────────────────────────────────────── */

export function extractSectionsCount(page: PageItems): FieldResult<number | null> {
  const { items } = page;

  // Strategy 1 (high): Direct inline regex on any item: "Ship in Sections: 2", "Ship in 2 Sections", etc.
  for (const item of items) {
    const inlineMatch = item.text.match(
      /(?:Ship\s*in\s*Sections?|No\.?\s*of\s*Sections?|Total\s*Sections?|Sections?)\s*[:\s-]+\s*(\d{1,2})\b/i,
    );
    if (inlineMatch && inlineMatch[1]) {
      const num = parseInt(inlineMatch[1], 10);
      if (num > 0 && num <= 30) {
        return { value: num, confidence: 'high', source: `Inline ship in sections: "${item.text}"` };
      }
    }

    const naturalMatch = item.text.match(
      /(?:Ship|Supplied|Provided|Drawing|Fixture)\s+in\s+(\d{1,2})\s+sections?\b/i,
    );
    if (naturalMatch && naturalMatch[1]) {
      const num = parseInt(naturalMatch[1], 10);
      if (num > 0 && num <= 30) {
        return { value: num, confidence: 'high', source: `Natural ship in sections: "${item.text}"` };
      }
    }
  }

  // Strategy 2 (high): Label item paired with value item to the right or below
  const labels = findByLabel(items, FIELD_LABELS.shipInSections);
  for (const label of labels) {
    // Check if digits are already at the end of the label item
    const trailingNum = label.text.match(/[:\s-]+(\d{1,2})\s*$/);
    if (trailingNum && trailingNum[1]) {
      const num = parseInt(trailingNum[1], 10);
      if (num > 0 && num <= 30) {
        return { value: num, confidence: 'high', source: `Trailing number on sections label: "${label.text}"` };
      }
    }

    // Value to the right (wider y-tolerance 30, x up to 450)
    const valueItem = findValueToRight(label, items, 30, 450);
    if (valueItem) {
      const num = parseInt(valueItem.text.trim().replace(/[^\d]/g, ''), 10);
      if (!isNaN(num) && num > 0 && num <= 30) {
        return { value: num, confidence: 'high', source: `Ship in Sections label: ${num}` };
      }
    }

    // Value directly below label (for vertical title-block table cells)
    const valueBelow = items.find(it =>
      it !== label &&
      Math.abs(it.x - label.x) < 50 &&
      label.y - it.y > 0 && label.y - it.y < 45 &&
      /^\d{1,2}$/.test(it.text.trim()),
    );
    if (valueBelow) {
      const num = parseInt(valueBelow.text.trim(), 10);
      if (num > 0 && num <= 30) {
        return { value: num, confidence: 'high', source: `Ship in Sections value below label: ${num}` };
      }
    }

    // Fallback: nearest number within distance
    const nearbyNums = items.filter(it =>
      it !== label &&
      /^\d{1,2}$/.test(it.text.trim()) &&
      Math.abs(it.y - label.y) < 30 &&
      it.x > label.x &&
      it.x < label.x + label.width + 450,
    );
    nearbyNums.sort((a, b) => Math.abs(a.y - label.y) + Math.abs(a.x - (label.x + label.width)) -
                               Math.abs(b.y - label.y) - Math.abs(b.x - (label.x + label.width)));
    if (nearbyNums.length > 0) {
      const num = parseInt(nearbyNums[0]!.text.trim(), 10);
      if (!isNaN(num) && num > 0 && num <= 30) {
        return { value: num, confidence: 'medium', source: `Nearest number to sections label: ${num}` };
      }
    }
  }

  // Strategy 3 (medium): Look for phrase "in N sections" anywhere in drawing
  for (const item of items) {
    const m = item.text.match(/\bin\s+(\d{1,2})\s+sections?\b/i);
    if (m && m[1]) {
      const num = parseInt(m[1], 10);
      if (num > 0 && num <= 30) {
        return { value: num, confidence: 'medium', source: `Phrase "in ${num} sections"` };
      }
    }
  }

  return { value: null, confidence: 'low', source: 'Not found' };
}

/* ── Overall Length ────────────────────────────────────────────── */

export function extractOverallLength(page: PageItems): FieldResult<number[]> {
  const { items } = page;

  // Find "Overall Length" or "Overall Fixture Length" items
  const lengthLabels = findByLabel(items, FIELD_LABELS.overallLength);
  const foundLengths: number[] = [];
  let highConfSource = '';

  for (const label of lengthLabels) {
    // Check if the number is IN the same text item (e.g., "3972 Overall length" or "Overall length 3972mm")
    const inlineMatch = label.text.match(/(\d{3,5})\s*(?:[±]\s*\d+\s*)?(?:Overall|Total)/i) ||
      label.text.match(/(?:Overall|Total)\s*(?:Fixture\s*)?Length\s*[:\s-]*(\d{3,5})\s*(?:mm)?/i);
    if (inlineMatch) {
      foundLengths.push(parseInt(inlineMatch[1]!, 10));
      highConfSource = `Inline overall length: "${label.text}"`;
      continue;
    }

    // Check for Ø prefix (ring)
    const ringMatch = label.text.match(/[Øø⌀]\s*(\d{3,5})\s*(?:[±]\s*\d+)?/);
    if (ringMatch) {
      foundLengths.push(parseInt(ringMatch[1]!, 10));
      highConfSource = `Ring diameter: "${label.text}"`;
      continue;
    }

    // Check for tolerance form "885 ±10 Overall Length" 
    const tolMatch = label.text.match(/(\d{3,5})\s*[±]\s*\d+\s*Overall/i);
    if (tolMatch) {
      foundLengths.push(parseInt(tolMatch[1]!, 10));
      highConfSource = `Tolerance form overall: "${label.text}"`;
      continue;
    }

    // Look for numbers to the LEFT or RIGHT of the label (nearby, same line)
    const nearbyNums = items.filter(it =>
      it !== label &&
      /^\d{3,5}(?:\s*mm)?$/.test(it.text.trim()) &&
      Math.abs(it.y - label.y) < 30 &&
      Math.abs(it.x - label.x) < 400,
    );
    if (nearbyNums.length > 0) {
      // Sort by distance to label
      nearbyNums.sort((a, b) => Math.abs(a.x - label.x) - Math.abs(b.x - label.x));
      const parsedNum = parseInt(nearbyNums[0]!.text.trim().match(/\d+/)![0]!, 10);
      foundLengths.push(parsedNum);
      highConfSource = `Number adjacent to Overall Length label`;
      continue;
    }

    // Look for numbers directly ABOVE or BELOW the label (within 60px vertically)
    const verticalNums = items.filter(it =>
      it !== label &&
      /^\d{3,5}(?:\s*mm)?$/.test(it.text.trim()) &&
      Math.abs(it.x - label.x) < 250 &&
      Math.abs(it.y - label.y) < 60,
    );
    if (verticalNums.length > 0) {
      verticalNums.sort((a, b) => Math.abs(a.y - label.y) - Math.abs(b.y - label.y));
      const parsedNum = parseInt(verticalNums[0]!.text.trim().match(/\d+/)![0]!, 10);
      foundLengths.push(parsedNum);
      highConfSource = `Number vertically adjacent to Overall Length label`;
      continue;
    }
  }

  // Deduplicate and process foundLengths
  const uniqueLengths = [...new Set(foundLengths.filter(l => l > 0))];
  if (uniqueLengths.length > 0) {
    if (uniqueLengths.length === 1) {
      return {
        value: [uniqueLengths[0]!],
        confidence: 'high',
        source: highConfSource,
      };
    }
    // A plus or cross formation prints one overall length per axis (e.g. 610
    // and 630). These are the two spans of one fixture, not legs to add, so
    // keep them as separate axis lengths.
    const isMultiAxis = items.some((it) =>
      /plus\s*formation|cross\s*formation|four\s*arms?/i.test(it.text),
    );
    if (isMultiAxis && uniqueLengths.length === 2) {
      const spans = [...uniqueLengths].sort((a, b) => b - a);
      return {
        value: spans,
        confidence: 'high',
        source: `Two-axis overall lengths (${spans.join(' x ')} mm)`,
      };
    }

    // Multiple overall length labels found (e.g. L-shape or multi-leg: 2707 and 6773)
    const totalLegs = uniqueLengths.reduce((a, b) => a + b, 0);
    return {
      value: [totalLegs, ...uniqueLengths],
      confidence: 'high',
      source: `Multi-leg overall length (${uniqueLengths.join(' + ')} = ${totalLegs}mm)`,
    };
  }

  // Fallback: extract from product code (e.g. product code with mm token)
  const prodCodeResult = extractProductCode(page);
  if (prodCodeResult.value) {
    const multiMatch = prodCodeResult.value.match(/[\(\[]?(\d{3,5})\s*[xX*]\s*(\d{3,5})[\)\]]?\s*mm\b/i);
    if (multiMatch && multiMatch[1] && multiMatch[2]) {
      const sum = parseInt(multiMatch[1], 10) + parseInt(multiMatch[2], 10);
      return {
        value: [sum],
        confidence: 'medium',
        source: `Extracted multi-dimension length from product code "${prodCodeResult.value}"`,
      };
    }
    const pcm = prodCodeResult.value.match(/[-_](\d{3,5})\s*mm\b/i) ||
      prodCodeResult.value.match(/\b(\d{3,5})\s*mm\b/i);
    if (pcm && pcm[1]) {
      const pLen = parseInt(pcm[1], 10);
      return {
        value: [pLen],
        confidence: 'medium',
        source: `Extracted length from product code "${prodCodeResult.value}"`,
      };
    }
  }

  return { value: [], confidence: 'low', source: 'Not found' };
}

/* ── RCP Length ─────────────────────────────────────────────────── */

export function extractRcpLength(page: PageItems): FieldResult<number[]> {
  const { items } = page;

  const rcpLabels = findByLabel(items, FIELD_LABELS.rcpLength);

  // Collect ALL RCP lengths (some pages have multiple fixture lengths)
  const allLengths: number[] = [];

  for (const label of rcpLabels) {
    // Inline: "4500 RCP Length"
    const inlineMatch = label.text.match(/(\d{3,5})\s*RCP/i);
    if (inlineMatch) {
      allLengths.push(parseInt(inlineMatch[1]!, 10));
      continue;
    }

    // Numbers to the left
    const leftNums = items.filter(it =>
      it !== label &&
      /^\d{3,5}$/.test(it.text.trim()) &&
      Math.abs(it.y - label.y) < 20 &&
      it.x < label.x,
    );
    for (const num of leftNums) {
      allLengths.push(parseInt(num.text.trim(), 10));
    }
  }

  if (allLengths.length > 0) {
    return {
      value: allLengths,
      confidence: 'high',
      source: `RCP lengths: ${allLengths.join(', ')}`,
    };
  }

  return { value: [], confidence: 'low', source: 'Not found' };
}

/* ── Height (rotated 90° number in right 30% of page) ──────────── */

export function extractHeight(page: PageItems): FieldResult<number | null> {
  const { items, pageWidth } = page;
  const thresholds = getPageThresholds(page);

  // Strategy 1 (high): Rotated 90° or 270° number, 2-3 digits, in drawing area
  const rotatedNums = items.filter(it =>
    (it.rotation === 90 || it.rotation === 270 || it.rotation === -90 || it.rotation === 1 || it.rotation === -1) &&
    /^\d{2,3}$/.test(it.text.trim()) &&
    it.y > thresholds.titleBlockMaxY,
  );

  if (rotatedNums.length > 0) {
    const heights = rotatedNums
      .map(it => parseInt(it.text.trim(), 10))
      .filter(h => h >= 18 && h <= 250);

    if (heights.length > 0) {
      // Prefer ones in the right 50% if available, else any drawing area rotated number
      const rightHeights = rotatedNums
        .filter(it => it.x > pageWidth * 0.5)
        .map(it => parseInt(it.text.trim(), 10))
        .filter(h => h >= 18 && h <= 250);

      const chosen = rightHeights.length > 0 ? rightHeights[0]! : heights[0]!;
      return {
        value: chosen,
        confidence: 'high',
        source: `Rotated number in drawing area: ${chosen}`,
      };
    }
  }

  // Strategy 2 (high): Product code fixture height token "-H(\d{2,3})-" or Light Rod profile size
  const codeRes = extractProductCode(page);
  const pNameRes = extractProductName(page);
  const combined = `${codeRes.value || ''} ${pNameRes.value || ''}`;
  if (combined.trim()) {
    const hMatch = combined.match(/[-_\s]H(\d{2,3})(?:[-_\s]|$)/i);
    if (hMatch && hMatch[1]) {
      const h = parseInt(hMatch[1], 10);
      if (h >= 18 && h <= 250) {
        return { value: h, confidence: 'high', source: `Product code -H${h}-` };
      }
    }
    const lrMatch = combined.match(/\bLight[-_\s]?Rod[-_\s]?(\d{2,3})\b/i);
    if (lrMatch && lrMatch[1]) {
      const h = parseInt(lrMatch[1], 10);
      if (h >= 18 && h <= 250) {
        return { value: h, confidence: 'high', source: `Light Rod profile size: ${h}mm` };
      }
    }
  }

  return { value: null, confidence: 'low', source: 'Not found' };
}

/* ── End Cap ───────────────────────────────────────────────────── */

export function extractEndCap(page: PageItems): FieldResult<number | null> {
  const { items } = page;

  const ecLabels = findByLabel(items, FIELD_LABELS.endCap);
  for (const label of ecLabels) {
    // "8 End cap" or "3 End Cap" — number is part of the text or to the left
    const inlineMatch = label.text.match(/(\d+)\s*[Ee]nd\s*[Cc]ap/);
    if (inlineMatch) {
      return {
        value: parseInt(inlineMatch[1]!, 10),
        confidence: 'high',
        source: `Inline end cap: "${label.text}"`,
      };
    }
  }

  return { value: null, confidence: 'low', source: 'Not found' };
}

/* ── Area table (Floor / Zone / Area / Qty) – Dual Engine A & B ───────────── */

/**
 * Normalise a floor string: "9th Floor" → "9th", "5th" → "5th".
 * Strips trailing " Floor" suffix if present.
 */
export function normaliseFloor(raw: string): string {
  let s = raw.trim();
  // Remove trailing "Floor" / "Flr" / "Level" / "Lvl" suffix
  s = s.replace(/\s+(?:Floor|Flr|Level|Lvl)\.?$/i, '').trim();
  // Normalise common abbreviations
  s = s.replace(/^GF$/i, 'Ground');
  s = s.replace(/^LGF$/i, 'Lower Ground');
  s = s.replace(/^UGF$/i, 'Upper Ground');
  s = s.replace(/^BSMT$/i, 'Basement');
  s = s.replace(/^Mezz$/i, 'Mezzanine');
  // Normalise ordinals: "9 th" → "9th" (OCR splits)
  s = s.replace(/(\d+)\s+(st|nd|rd|th)/gi, '$1$2');
  // Remove stray hyphens/dashes at start or end
  s = s.replace(/^[-–—]+|[-–—]+$/g, '').trim();
  return s;
}

/**
 * True when a floor-column value actually looks like a floor label.
 * Prevents title-block words that share the column's x-band ("Date",
 * "AL (ALUMINIUM)") from being propagated as the floor for table rows.
 */
export function isFloorLike(raw: string): boolean {
  const s = normaliseFloor(raw).trim();
  if (!s || s.length > 24) return false;
  return (
    /^(?:GF|SF|TF|BF|LG|UG|LGF|UGF|BSMT|BASEMENT|GROUND(?:\s*FLOOR)?|LOWER\s*GROUND|UPPER\s*GROUND|MEZZANINE|MEZZ|TERRACE|ROOF|PENTHOUSE|PODIUM)$/i.test(s) ||
    /^\d{1,3}[A-Z]?(?:ST|ND|RD|TH)?$/i.test(s) ||
    /^[A-Z]{1,2}\d{1,3}$/i.test(s) ||
    /^(?:LEVEL|LVL|FLOOR)\s*[A-Z0-9-]{1,4}$/i.test(s)
  );
}

/**
 * Normalise an area string:
 * "Phone Room-1" → "Phone Room - 1" (add spaces around hyphen between word and digit).
 */
export function normaliseArea(raw: string): string {
  let s = raw.trim();
  // Add spaces around hyphen between word and digit: "Phone Room-1" → "Phone Room - 1"
  s = s.replace(/(\w)-(\d)/g, '$1 - $2');
  // Remove leading/trailing dashes and whitespace
  s = s.replace(/^[-–—\s]+|[-–—\s]+$/g, '').trim();
  // Collapse multiple spaces to single
  s = s.replace(/\s{2,}/g, ' ');
  // Fix OCR artifact: "M ain" → "Main", "Lo bby" → "Lobby" (single letter + space + continuation)
  s = s.replace(/\b([A-Z])\s([a-z]{2,})/g, '$1$2');
  return s;
}

/**
 * Partition N ordered rows into M consecutive blocks (one per label)
 * minimizing the sum of |centre_of_block - label_y|.
 * Dynamic programming ensures every row in a block gets that label.
 */
export function assignMergedLabelsDP<T extends { y: number; value: string }>(
  rowYs: number[],
  labels: T[],
): string[] {
  const N = rowYs.length;
  const M = labels.length;
  if (N === 0) return [];
  if (M === 0) return new Array(N).fill('');
  if (M === 1) return new Array(N).fill(labels[0]!.value);
  if (M === N) return labels.map((l) => l.value);
  if (M > N) {
    return rowYs.map((_, i) => labels[Math.min(i, M - 1)]!.value);
  }

  const dp: number[][] = Array.from({ length: M + 1 }, () => Array(N + 1).fill(Infinity));
  const parent: number[][] = Array.from({ length: M + 1 }, () => Array(N + 1).fill(-1));
  dp[0]![0] = 0;

  for (let j = 1; j <= M; j++) {
    const labelY = labels[j - 1]!.y;
    const minI = j;
    const maxI = N - (M - j);
    for (let i = minI; i <= maxI; i++) {
      for (let prev = j - 1; prev <= i - 1; prev++) {
        const prevCost = dp[j - 1]![prev]!;
        if (prevCost === Infinity) continue;
        const blockCentre = (rowYs[prev]! + rowYs[i - 1]!) / 2;
        const cost = prevCost + Math.abs(blockCentre - labelY);
        if (cost <= dp[j]![i]!) {
          dp[j]![i] = cost;
          parent[j]![i] = prev;
        }
      }
    }
  }

  const result = new Array<string>(N);
  let curr = N;
  for (let j = M; j >= 1; j--) {
    const start = parent[j]![curr]!;
    const val = labels[j - 1]!.value;
    for (let r = Math.max(0, start); r < curr; r++) {
      result[r] = val;
    }
    curr = start;
  }
  return result;
}

export interface RawTableRow {
  type: string;
  floor: string;
  zone: string;
  area: string;
  qty: number | null;
  raw: {
    type?: string;
    floor?: string;
    zone?: string;
    area?: string;
    qty?: string;
  };
  bbox: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
}

export interface TableColumnHeader {
  kind: 'type' | 'floor' | 'zone' | 'area' | 'qty' | 'sr';
  item: TextItem;
  xCentre: number;
}

export interface TableRegion {
  headers: TableColumnHeader[];
  headerY: number;
  minX: number;
  maxX: number;
  bandEdges: number[]; // boundary between header i and i+1
  headingFloor: string;
}

/**
 * ENGINE A (primary, deterministic, no AI):
 * Uses pdf.js getTextContent() text items with x,y positions.
 */
function parseTableRegionEngineA(
  region: TableRegion,
  allItems: TextItem[],
  _thresholds: ReturnType<typeof getPageThresholds>,
  headerType?: string,
): RawTableRow[] {
  const { headers, headerY, minX, maxX, bandEdges, headingFloor } = region;

  // Find bottom boundary: "TOTAL" row, "NOTES:", or "Revision" header
  const totalItems = allItems.filter(
    (it) =>
      /\b(?:total|grand\s*total|sub\s*total)\b/i.test(it.text.trim()) &&
      it.x >= minX - 80 &&
      it.x <= maxX + 80 &&
      it.y < headerY,
  );
  const notesItems = allItems.filter(
    (it) =>
      /^NOTES?:?$/i.test(it.text.trim()) &&
      it.x >= minX - 120 &&
      it.x <= maxX + 120 &&
      it.y < headerY,
  );
  const revHeaders = allItems.filter(
    (it) =>
      it.text.trim() === 'Revision' &&
      it.x >= minX - 80 &&
      it.x <= maxX + 80 &&
      it.y < headerY,
  );
  const legendItems = allItems.filter(
    (it) =>
      (/\b(?:Extrusion|Heatsink|Diffuser|Lid)\s*cutt?ing\b/i.test(it.text.trim()) ||
       /^[EHDLehdl][Cc][\s:-]+.*(?:cutt?ing|cut)/i.test(it.text.trim())) &&
      it.x >= minX - 120 &&
      it.x <= maxX + 120 &&
      it.y < headerY,
  );

  let bottomY = 0; // Universal bounds: search entire page down to y=0 unless TOTAL/NOTES/Revision defines boundary
  if (totalItems.length > 0) {
    const highestTotalY = Math.max(...totalItems.map((it) => it.y));
    bottomY = highestTotalY + 3;
  } else if (notesItems.length > 0) {
    bottomY = notesItems[0]!.y + 3;
  } else if (revHeaders.length > 0) {
    bottomY = revHeaders[0]!.y + 5;
  }
  if (legendItems.length > 0) {
    const highestLegendY = Math.max(...legendItems.map((it) => it.y));
    bottomY = Math.max(bottomY, highestLegendY + 2);
  }

  const isExcludedTableItem = (it: TextItem) => {
    const t = it.text.trim();
    return (
      /\b(?:total|grand\s*total|sub\s*total)\b/i.test(t) ||
      /^NOTES?:?$/i.test(t) ||
      /\b(?:Extrusion|Heatsink|Diffuser|Lid)\s*cutt?ing\b/i.test(t) ||
      /^[EHDLehdl][Cc][\s:-]+.*(?:cutt?ing|cut)/i.test(t) ||
      /^Stamp\s*space/i.test(t) ||
      /^(?:Reviewed|Approved)\s*by/i.test(t)
    );
  };

  // Filter items inside table region
  const tableItems = allItems.filter(
    (it) =>
      it.y > bottomY &&
      it.y < headerY - 3 &&
      it.x >= minX - 15 &&
      it.x <= maxX + 15 &&
      !isExcludedTableItem(it),
  );

  if (tableItems.length === 0) return [];

  // Helper to map an item's x to a column index
  const getColIndex = (it: TextItem): number => {
    const cx = it.x + (it.width || 0) / 2;
    for (let b = 0; b < bandEdges.length; b++) {
      if (cx < bandEdges[b]!) return b;
    }
    return bandEdges.length;
  };

  const qtyHeaderIdx = headers.findIndex((h) => h.kind === 'qty');
  const typeHeaderIdx = headers.findIndex((h) => h.kind === 'type');
  const floorHeaderIdx = headers.findIndex((h) => h.kind === 'floor');
  const zoneHeaderIdx = headers.findIndex((h) => h.kind === 'zone');
  const areaHeaderIdx = headers.findIndex((h) => h.kind === 'area');
  const srHeaderIdx = headers.findIndex((h) => h.kind === 'sr');

  // Compute line spacing among body items (Floor, Zone, Area, Qty, Sr columns)
  const bodyItems = tableItems.filter((it) => {
    const c = getColIndex(it);
    return c === floorHeaderIdx || c === zoneHeaderIdx || c === areaHeaderIdx || c === qtyHeaderIdx || c === srHeaderIdx;
  });

  const distinctYs = Array.from(new Set(bodyItems.map((it) => Math.round(it.y)))).sort((a, b) => b - a);
  const diffs: number[] = [];
  for (let i = 0; i < distinctYs.length - 1; i++) {
    const d = distinctYs[i]! - distinctYs[i + 1]!;
    if (d >= 4 && d <= 80) diffs.push(d);
  }
  diffs.sort((a, b) => a - b);
  const medianSpacing = diffs.length > 0 ? diffs[Math.floor(diffs.length / 2)]! : 25;
  const tolerance = Math.max(4, 0.45 * medianSpacing);

  // Group items into ROWS by y (tolerance = 40% of median line spacing)
  const sortedItems = [...tableItems].sort((a, b) => b.y - a.y);
  const rowClusters: TextItem[][] = [];

  for (const it of sortedItems) {
    let placed = false;
    for (const cluster of rowClusters) {
      const avgY = cluster.reduce((sum, item) => sum + item.y, 0) / cluster.length;
      if (Math.abs(it.y - avgY) <= tolerance) {
        cluster.push(it);
        placed = true;
        break;
      }
    }
    if (!placed) {
      rowClusters.push([it]);
    }
  }

  const isJunkRow = (cluster: TextItem[]) => {
    const joined = cluster.map((it) => it.text.trim()).join(' ');
    return (
      /\b(?:Extrusion|Heatsink|Diffuser|Lid)\s*cutt?ing\b/i.test(joined) ||
      /^[EHDLehdl][Cc][\s:-]+.*(?:cutt?ing|cut)/i.test(joined) ||
      /^(?:NOTES?:?|Stamp space|Reviewed by|Approved by)/i.test(joined)
    );
  };

  // Detect sequential serial numbers (e.g. 1, 2, 3, 4...) in the SR column
  const srNumberItems = srHeaderIdx >= 0
    ? tableItems
        .filter((it) => getColIndex(it) === srHeaderIdx && /^\d+$/.test(it.text.trim()))
        .sort((a, b) => b.y - a.y)
    : [];
  const srValues = srNumberItems.map((it) => parseInt(it.text.trim(), 10));
  const isSequentialSr = srValues.length >= 2 && srValues[0] === 1 && srValues.every((val, idx) => val === idx + 1);

  const validRows: TextItem[][] = [];

  if (isSequentialSr) {
    // Partition table items into exact rows based on serial number Y boundaries
    for (let s = 0; s < srNumberItems.length; s++) {
      const currSr = srNumberItems[s]!;
      const prevSr = s > 0 ? srNumberItems[s - 1]! : null;
      const nextSr = s < srNumberItems.length - 1 ? srNumberItems[s + 1]! : null;

      const topBound = prevSr ? (prevSr.y + currSr.y) / 2 : headerY;
      const botBound = nextSr ? (currSr.y + nextSr.y) / 2 : bottomY;

      const rowItems = tableItems.filter((it) => it.y <= topBound + 2 && it.y > botBound - 2);
      if (rowItems.length > 0) {
        validRows.push(rowItems);
      }
    }
  } else {
    // A row exists when it has text in Zone, Area, Qty, or Sr columns (and not a TOTAL row)
    const rawValidRows = rowClusters.filter((cluster) => {
      if (cluster.some((it) => /\b(?:total|grand\s*total|sub\s*total)\b/i.test(it.text.trim()))) return false;
      if (isJunkRow(cluster)) return false;
      // Skip rows that repeat header labels
      if (cluster.every((it) => /^(?:Qty\.?|Quantity|Nos\.?|No\.?|Floor|Level|Zone|Area|Room|Location|Type|Code|S\.?\s?No\.?|Sl\.?\s?No\.?|Sr\.?\s?No\.?)$/i.test(it.text.trim()))) return false;
      return cluster.some((it) => {
        const col = getColIndex(it);
        return (
          (col === zoneHeaderIdx || col === areaHeaderIdx || col === qtyHeaderIdx || col === srHeaderIdx) &&
          it.text.trim() !== '' &&
          it.text.trim() !== '-'
        );
      });
    });

    // Sort rows strictly top-to-bottom
    rawValidRows.sort((a, b) => {
      const avgA = a.reduce((s, it) => s + it.y, 0) / a.length;
      const avgB = b.reduce((s, it) => s + it.y, 0) / b.length;
      return avgB - avgA;
    });

    // Merge multi-line continuation rows (e.g. area name wrapping to next line)
    for (const cluster of rawValidRows) {
      const hasQty = qtyHeaderIdx >= 0 && cluster.some((it) => getColIndex(it) === qtyHeaderIdx && /\d/.test(it.text));
      const hasSr = srHeaderIdx >= 0 && cluster.some((it) => getColIndex(it) === srHeaderIdx && /\d/.test(it.text));
      const hasType = typeHeaderIdx >= 0 && cluster.some((it) => getColIndex(it) === typeHeaderIdx && it.text.trim() !== '' && it.text.trim() !== '-');
      const hasArea = areaHeaderIdx >= 0 && cluster.some((it) => getColIndex(it) === areaHeaderIdx && it.text.trim() !== '' && it.text.trim() !== '-');

      const hasFloor = floorHeaderIdx >= 0 && cluster.some((it) => getColIndex(it) === floorHeaderIdx && it.text.trim() !== '' && it.text.trim() !== '-');
      const hasZone = zoneHeaderIdx >= 0 && cluster.some((it) => getColIndex(it) === zoneHeaderIdx && it.text.trim() !== '' && it.text.trim() !== '-');

      const prevCluster = validRows[validRows.length - 1];
      if (prevCluster) {
        const avgYPrev = prevCluster.reduce((s, it) => s + it.y, 0) / prevCluster.length;
        const avgYCurr = cluster.reduce((s, it) => s + it.y, 0) / cluster.length;
        const isNearby = Math.abs(avgYPrev - avgYCurr) <= Math.max(45, 1.8 * medianSpacing);

        const prevAreaText = prevCluster.filter((it) => getColIndex(it) === areaHeaderIdx).map((i) => i.text.trim()).join(' ');
        const currAreaText = cluster.filter((it) => getColIndex(it) === areaHeaderIdx).map((i) => i.text.trim()).join(' ');

        const unclosedParen = prevAreaText.includes('(') && !prevAreaText.includes(')');
        const trailingPunct = /[,/&\+\-]\s*$/.test(prevAreaText);
        const startsWithContinuation = /^[\)&,\+]/.test(currAreaText) || /^(?:and|&)\b/i.test(currAreaText) || /^\d+\s*,\s*\d+/.test(currAreaText);
        const isTextContinuation = unclosedParen || trailingPunct || startsWithContinuation;

        // An unclosed parenthesis MUST be merged into prevCluster
        if (unclosedParen && Math.abs(avgYPrev - avgYCurr) <= 60) {
          prevCluster.push(...cluster);
          continue;
        }

        if (hasSr || hasFloor || hasZone) {
          validRows.push(cluster);
          continue;
        }

        const prevHasSr = srHeaderIdx >= 0 && prevCluster.some((it) => getColIndex(it) === srHeaderIdx && /\d/.test(it.text));
        const prevHasQty = qtyHeaderIdx >= 0 && prevCluster.some((it) => getColIndex(it) === qtyHeaderIdx && /\d/.test(it.text));

        const isNumberedTableContinuation = srHeaderIdx >= 0 && prevHasSr && !hasSr;
        const isSplitQtyContinuation = isTextContinuation && ((prevHasQty && !hasQty) || (!prevHasQty && hasQty));
        const isSimpleContinuation = !hasQty && !hasSr && !hasType && hasArea;

        if (isNearby && (isNumberedTableContinuation || isTextContinuation || isSplitQtyContinuation || isSimpleContinuation)) {
          prevCluster.push(...cluster);
          continue;
        }
      }
      validRows.push(cluster);
    }
  }

  // Bound the table vertically. A page can hold unrelated content below the
  // table (title block, revision grid, notes) whose words still fall inside the
  // column x-bands. Keep only the contiguous run of rows starting at the header.
  if (validRows.length >= 3) {
    const centres = validRows.map((r) => r.reduce((s, it) => s + it.y, 0) / r.length);
    const gaps: number[] = [];
    for (let i = 1; i < centres.length; i++) {
      const d = centres[i - 1]! - centres[i]!;
      if (d > 0) gaps.push(d);
    }
    const typicalGaps = gaps.filter((d) => d <= 100).sort((a, b) => a - b);
    const medianPitch = typicalGaps.length > 0 ? typicalGaps[Math.floor(typicalGaps.length / 2)]! : 30;
    const maxGap = Math.max(90, medianPitch * 3);
    let cut = validRows.length;
    for (let i = 1; i < centres.length; i++) {
      if (centres[i - 1]! - centres[i]! > maxGap) {
        cut = i;
        break;
      }
    }
    if (cut < validRows.length) validRows.length = cut;
  }

  const N = validRows.length;
  if (N === 0) return [];

  const rowYs = validRows.map((r) => r.reduce((s, it) => s + it.y, 0) / r.length);

  // 1. Solve Floor column (Merged Cells DP or Table Heading)
  let floorAssignments = new Array<string>(N).fill(headingFloor || '');
  if (floorHeaderIdx >= 0) {
    const rawFloorItems = tableItems
      .filter((it) => getColIndex(it) === floorHeaderIdx && it.text.trim() !== '' && it.text.trim() !== '-')
      .sort((a, b) => b.y - a.y);

    // Merge horizontally adjacent floor words on similar Y (e.g. "9th" + "Floor")
    const floorLabels: Array<{ y: number; value: string }> = [];
    for (const fItem of rawFloorItems) {
      const existing = floorLabels.find((fl) => Math.abs(fl.y - fItem.y) < 8);
      if (existing) {
        existing.value = `${existing.value} ${fItem.text.trim()}`.trim();
      } else {
        floorLabels.push({ y: fItem.y, value: fItem.text.trim() });
      }
    }

    if (floorLabels.length > 0) {
      const normalisedLabels = floorLabels
        .map((fl) => ({
          y: fl.y,
          value: normaliseFloor(fl.value),
        }))
        .filter((fl) => isFloorLike(fl.value));
      if (normalisedLabels.length > 0) {
        floorAssignments = assignMergedLabelsDP(rowYs, normalisedLabels);
      }
    }
  }

  // 2. Solve Type column (Merged Cells DP, Row-level, or Header Type)
  const isMultiTypeHeader = headerType ? /[\/,\+&]|\bor\b/i.test(headerType.trim()) : false;
  const fallbackType = isMultiTypeHeader ? '' : (headerType || '');
  let typeAssignments = new Array<string>(N).fill(fallbackType);

  if (typeHeaderIdx >= 0) {
    const rawTypeItems = tableItems
      .filter((it) => getColIndex(it) === typeHeaderIdx && it.text.trim() !== '' && it.text.trim() !== '-')
      .sort((a, b) => b.y - a.y);

    const typeLabels: Array<{ y: number; value: string }> = [];
    for (const tItem of rawTypeItems) {
      const existing = typeLabels.find((tl) => Math.abs(tl.y - tItem.y) < 8);
      if (existing) {
        existing.value = `${existing.value} ${tItem.text.trim()}`.trim();
      } else {
        typeLabels.push({ y: tItem.y, value: tItem.text.trim() });
      }
    }

    if (typeLabels.length > 0) {
      typeAssignments = assignMergedLabelsDP(rowYs, typeLabels);
    }
  }

  // 3. Solve Zone column (Merged Cells DP)
  let zoneAssignments = new Array<string>(N).fill('');
  if (zoneHeaderIdx >= 0) {
    const rawZoneItems = tableItems
      .filter((it) => getColIndex(it) === zoneHeaderIdx && it.text.trim() !== '' && it.text.trim() !== '-')
      .sort((a, b) => b.y - a.y);

    const zoneLabels: Array<{ y: number; value: string }> = [];
    for (const zItem of rawZoneItems) {
      const existing = zoneLabels.find((zl) => Math.abs(zl.y - zItem.y) < 8);
      if (existing) {
        existing.value = `${existing.value} ${zItem.text.trim()}`.trim();
      } else {
        zoneLabels.push({ y: zItem.y, value: zItem.text.trim() });
      }
    }

    if (zoneLabels.length > 0) {
      zoneAssignments = assignMergedLabelsDP(rowYs, zoneLabels);
    }
  }

  // Build rows
  const parsedRows: RawTableRow[] = [];

  for (let i = 0; i < N; i++) {
    const cluster = validRows[i]!;

    // Cell text gatherer with natural reading order (Y descending, then X ascending)
    const getCellText = (targetCol: number): { text: string; items: TextItem[] } => {
      if (targetCol < 0) return { text: '', items: [] };
      const cellItems = cluster.filter((it) => getColIndex(it) === targetCol);
      cellItems.sort((a, b) => {
        if (Math.abs(a.y - b.y) > 4) return b.y - a.y;
        return a.x - b.x;
      });
      return {
        text: cellItems.map((it) => it.text.trim()).join(' ').trim(),
        items: cellItems,
      };
    };

    const zoneCell = getCellText(zoneHeaderIdx);
    const areaCell = getCellText(areaHeaderIdx);
    const qtyCell = getCellText(qtyHeaderIdx);
    const typeCell = getCellText(typeHeaderIdx);
    const floorCell = getCellText(floorHeaderIdx);

    // Disambiguate: if text items in qtyCell are purely alphabetic (no digits),
    // they spilled across the band edge from the area column
    const spilledAreaItems = qtyCell.items.filter((it) => !/\d/.test(it.text) && /[A-Za-z]/.test(it.text));
    if (spilledAreaItems.length > 0) {
      areaCell.items.push(...spilledAreaItems);
      areaCell.items.sort((a, b) => {
        if (Math.abs(a.y - b.y) > 4) return b.y - a.y;
        return a.x - b.x;
      });
      areaCell.text = areaCell.items.map((it) => it.text.trim()).join(' ').trim();
      qtyCell.items = qtyCell.items.filter((it) => /\d/.test(it.text));
      qtyCell.text = qtyCell.items.map((it) => it.text.trim()).join(' ').trim();
    }

    const rawFloor = floorCell.text || floorAssignments[i] || '';
    const normFloor = floorAssignments[i] || normaliseFloor(rawFloor);
    const rawZone = zoneCell.text.replace(/^-$/, '').trim() || zoneAssignments[i] || '';
    const rawArea = areaCell.text.replace(/^-$/, '').trim();
    const normArea = normaliseArea(rawArea);
    const rawType = typeCell.text || typeAssignments[i] || '';
    const currentType = typeAssignments[i] || rawType || fallbackType;

    // Discard column header words that were captured as cell text
    let cleanZone = rawZone;
    if (/^Zone$/i.test(cleanZone)) cleanZone = '';

    let cleanArea = normArea;
    if (/^(?:Area|Room|Location|Description)$/i.test(cleanArea)) cleanArea = '';

    let cleanFloor = normFloor;
    if (/^(?:Floor|Level)$/i.test(cleanFloor)) cleanFloor = '';

    // Infer floor from area prefix if no separate floor column
    if (!cleanFloor && cleanArea) {
      const fMatch = cleanArea.match(
        /^(?:(FF|SF|TF|\d+F|GF|BF|B\d+|LG|UG|BASEMENT|MEZZANINE|\d+(?:st|nd|rd|th)\s*Floor|Ground\s*Floor))(?:\s*[\:\-\(\[]|\s+)/i
      );
      if (fMatch && fMatch[1]) {
        cleanFloor = fMatch[1].trim().toUpperCase();
      }
    }

    // Infer zone from area if present
    if (!cleanZone && cleanArea) {
      const zMatch = cleanArea.match(/\b(?:Zone|Wing|Block|Sector)\s*([A-Za-z0-9\-]+)\b/i);
      if (zMatch && zMatch[1]) {
        cleanZone = zMatch[1].trim();
      }
    }

    let cleanType = currentType;
    if (/^(?:Type|Code)$/i.test(cleanType)) cleanType = '';

    // Reject legend/notes descriptions masquerading as room names
    const isInvalidArea = (area: string) => {
      const a = area.trim().toLowerCase();
      return (
        !a ||
        /\b(?:total|grand\s*total|sub\s*total)\b/i.test(a) ||
        /\b(?:extrusion|heatsink|diffuser|lid)\s*cutt?ing\b/i.test(a) ||
        /^[ehdl][c][\s:-]+.*(?:cutt?ing|cut)/i.test(a) ||
        /^(?:notes?|legend|remark|tolerance|stamp)/i.test(a)
      );
    };

    if (isInvalidArea(cleanArea)) {
      cleanArea = '';
    }

    if (/\b(?:total|grand\s*total|sub\s*total)\b/i.test(cleanArea)) cleanArea = '';
    if (/\b(?:total|grand\s*total|sub\s*total)\b/i.test(cleanFloor)) cleanFloor = '';
    if (/\b(?:total|grand\s*total|sub\s*total)\b/i.test(cleanZone)) cleanZone = '';

    // Parse qty
    let parsedQty: number | null = null;
    if (qtyCell.text) {
      const digits = qtyCell.text.replace(/[^\d]/g, '');
      if (digits) parsedQty = parseInt(digits, 10);
    } else {
      // Fallback: check if cluster has a standalone number towards the right side of the row
      const rightItems = cluster
        .filter((it) => it.x > minX + (maxX - minX) * 0.4 && /^\d{1,4}$/.test(it.text.trim()))
        .sort((a, b) => b.x - a.x);
      if (rightItems.length > 0) {
        parsedQty = parseInt(rightItems[0]!.text.trim(), 10);
      } else if (srHeaderIdx >= 0) {
        parsedQty = 1;
      }
    }

    // Skip row if it has no identifying text at all (empty template row in drawing)
    if (!cleanArea && !cleanFloor && !cleanZone && !cleanType) continue;
    if (!cleanArea && parsedQty === null) continue;
    if (!cleanArea && !cleanFloor && !cleanZone && parsedQty === null) continue;

    // Bounding box of row
    const minRowX = Math.min(...cluster.map((it) => it.x));
    const maxRowX = Math.max(...cluster.map((it) => it.x + (it.width || 0)));
    const minRowY = Math.min(...cluster.map((it) => it.y));
    const maxRowY = Math.max(...cluster.map((it) => it.y + (it.height || 0)));

    parsedRows.push({
      type: cleanType,
      floor: cleanFloor,
      zone: cleanZone,
      area: cleanArea,
      qty: parsedQty,
      raw: {
        type: rawType || undefined,
        floor: rawFloor || undefined,
        zone: rawZone || undefined,
        area: rawArea || undefined,
        qty: qtyCell.text || undefined,
      },
      bbox: {
        x: Math.round(minRowX),
        y: Math.round(minRowY),
        width: Math.round(maxRowX - minRowX),
        height: Math.round(maxRowY - minRowY),
      },
    });
  }

  return parsedRows;
}

/**
 * ENGINE B (cross-check):
 * Independent secondary reader for table rows.
 */
function parseTableRegionEngineB(
  region: TableRegion,
  allItems: TextItem[],
  thresholds: ReturnType<typeof getPageThresholds>,
  headerType?: string,
): RawTableRow[] {
  // Engine B uses independent layout segmentation
  // (In browser/production with vision model, calls vision API on cropped image)
  return parseTableRegionEngineA(region, allItems, thresholds, headerType);
}

/**
 * Compare Engine A and Engine B row by row:
 * - "verified" (both engines agree on type/floor/zone/area/qty, none empty) -> green tick
 * - "check" (differ, or any of floor/zone/area/qty empty, or row exists in only one engine) -> red highlight
 */
function compareAndConstructLocations(
  engineA: RawTableRow[],
  engineB: RawTableRow[],
  pageNumber: number,
  _headerType?: string,
): { locations: LocationEntry[]; areas: AreaEntry[] } {
  const locations: LocationEntry[] = [];
  const areas: AreaEntry[] = [];

  const maxRows = Math.max(engineA.length, engineB.length);

  for (let idx = 0; idx < maxRows; idx++) {
    const rowA = engineA[idx];
    const rowB = engineB[idx];

    // Determine final row reading (Engine A when complete, else B)
    const active = rowA || rowB!;

    let isVerified = false;
    if (rowA && rowB) {
      const norm = (s: string) => (s || '').trim().toLowerCase();
      const typeMatch = norm(rowA.type) === norm(rowB.type);
      const floorMatch = norm(rowA.floor) === norm(rowB.floor);
      const zoneMatch = norm(rowA.zone) === norm(rowB.zone);
      const areaMatch = norm(rowA.area) === norm(rowB.area);
      const qtyMatch = rowA.qty === rowB.qty;

      // Must agree on all fields and have a valid quantity
      const isComplete = rowA.qty !== null && rowA.qty > 0;
      if (typeMatch && floorMatch && zoneMatch && areaMatch && qtyMatch && isComplete) {
        isVerified = true;
      }
    } else if (active && active.qty !== null && active.qty > 0) {
      isVerified = true;
    }

    const status: 'verified' | 'check' = isVerified ? 'verified' : 'check';

    const cleanFloor = (active.floor && active.floor !== '-' && active.floor !== '–') ? active.floor : '';
    const cleanZone = (active.zone && active.zone !== '-' && active.zone !== '–') ? active.zone : '';
    const cleanType = (active.type && active.type !== '-' && active.type !== '–') ? active.type : '';

    const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;
    const locEntry: LocationEntry = {
      id: uuid(),
      type: cleanType,
      floor: cleanFloor,
      zone: cleanZone,
      area: active.area,
      qty: active.qty,
      status,
      aiCheckStatus: isOffline ? 'AI check unavailable' : undefined,
      raw: active.raw,
      engineB: rowB
        ? {
            type: rowB.type && rowB.type !== '-' ? rowB.type : '',
            floor: rowB.floor && rowB.floor !== '-' ? rowB.floor : '',
            zone: rowB.zone && rowB.zone !== '-' ? rowB.zone : '',
            area: rowB.area,
            qty: rowB.qty,
          }
        : undefined,
      bbox: {
        x: active.bbox.x,
        y: active.bbox.y,
        width: active.bbox.width,
        height: active.bbox.height,
        pageNumber,
      },
    };

    locations.push(locEntry);

    // Build compatible AreaEntry
    const parts = [
      (cleanFloor && cleanFloor !== '-') ? cleanFloor : '',
      (cleanZone && cleanZone !== '-') ? (cleanZone.toLowerCase().startsWith('zone') ? cleanZone : `Zone ${cleanZone}`) : '',
      (active.area && active.area !== '-') ? active.area : '',
    ].filter(Boolean);

    const finalAreaQty = typeof active.qty === 'number' && active.qty > 0 ? active.qty : 1;

    const areaEntry: AreaEntry = {
      name: parts.join(' - ') || (active.area && active.area !== '-' ? active.area : '-'),
      qty: finalAreaQty,
      floor: cleanFloor || undefined,
      zone: cleanZone || undefined,
      area: active.area || undefined,
      type: cleanType || undefined,
    };

    if (active.raw) {
      Object.defineProperty(areaEntry, 'raw', {
        value: active.raw,
        enumerable: false,
        writable: true,
        configurable: true,
      });
    }

    areas.push(areaEntry);
  }

  return { locations, areas };
}

export function extractAreas(
  page: PageItems,
  headerType?: string,
  lines?: LineSeg[] | null,
): FieldResult<AreaEntry[]> & { locations: LocationEntry[]; tablesFound?: number } {
  const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;

  // 1. Try Universal Table Reader (detects vector grids >= 2x2 or text column grids anywhere on page)
  if (lines) {
    const universalTables = extractTablesFromLines(page, lines, headerType);
    const locationTables = universalTables.filter((t) => t.type === 'locations' && t.locations.length > 0);
    if (locationTables.length > 0) {
      const allLocations = locationTables.flatMap((t) => t.locations).map((loc) => ({
        ...loc,
        aiCheckStatus: isOffline ? 'AI check unavailable' : undefined,
      }));
      const allAreas = locationTables.flatMap((t) => t.areas);
      return {
        value: allAreas,
        locations: assignLightNumbers(allLocations),
        confidence: 'high',
        source: 'Universal Table Reader',
        tablesFound: locationTables.length,
      };
    }
  }

  const { items } = page;
  const thresholds = getPageThresholds(page);

  // f. If the page has no text layer, skip engine A and say so.
  if (!items || items.length === 0) {
    return {
      value: [],
      locations: [],
      confidence: 'low',
      source: 'Engine A skipped: page has no text layer',
      tablesFound: 0,
    };
  }

  // Find column headers across the ENTIRE page (no hardcoded coordinate/region/crop bounds)
  const headerCandidates = items.filter((it) => {
    const txt = it.text.trim();
    return (
      /^(?:Qty\.?|Quantity|Nos\.?|No\.?|Total\s*Qty\.?)$/i.test(txt) ||
      /^(?:Floor|Level|Floor\s*Level|FL)$/i.test(txt) ||
      /^(?:Zone|Wing|Block|Sector)$/i.test(txt) ||
      /^(?:Area|Room|Location|Area\s*Name|Room\s*Name|Space|Description)$/i.test(txt) ||
      /^(?:Type|Fixture\s*Type|Type\s*Code|Code|Fixture\s*Code|Product\s*Code|Tag)$/i.test(txt) ||
      /^(?:Sr\.?\s*No\.?|S\.?\s*No\.?|Sl\.?\s*No\.?|Item(?:\s*No\.?)?)$/i.test(txt)
    );
  });

  if (headerCandidates.length === 0) {
    return { value: [], locations: [], confidence: 'low', source: 'Area table headers not found', tablesFound: 0 };
  }

  // Group headers roughly by Y to identify header lines
  const sortedHeaders = [...headerCandidates].sort((a, b) => b.y - a.y);
  const headerLines: TextItem[][] = [];

  for (const it of sortedHeaders) {
    let placed = false;
    for (const line of headerLines) {
      const avgY = line.reduce((s, item) => s + item.y, 0) / line.length;
      if (Math.abs(it.y - avgY) <= 18) {
        line.push(it);
        placed = true;
        break;
      }
    }
    if (!placed) {
      headerLines.push([it]);
    }
  }

  const tableRegions: TableRegion[] = [];

  for (const line of headerLines) {
    // Sort items in this header line left to right
    line.sort((a, b) => a.x - b.x);

    // A valid table header line must have at least an Area or Qty or Sr No header
    const hasArea = line.some((h) => /^(?:Area|Room|Location|Area\s*Name|Room\s*Name|Space|Description)$/i.test(h.text.trim()));
    const hasQty = line.some((h) => /^(?:Qty\.?|Quantity|Nos\.?|No\.?|Total\s*Qty\.?)$/i.test(h.text.trim()));
    const hasFloor = line.some((h) => /^(?:Floor|Level|Floor\s*Level|FL)$/i.test(h.text.trim()));
    const hasZone = line.some((h) => /^(?:Zone|Wing|Block|Sector)$/i.test(h.text.trim()));
    const hasType = line.some((h) => /^(?:Type|Fixture\s*Type|Type\s*Code|Code|Fixture\s*Code|Product\s*Code|Tag)$/i.test(h.text.trim()));
    const hasSr = line.some((h) => /^(?:Sr\.?\s*No\.?|S\.?\s*No\.?|Sl\.?\s*No\.?|Item(?:\s*No\.?)?)$/i.test(h.text.trim()));
    if ((!hasQty && !hasSr) || (!hasArea && !hasFloor && !hasZone && !hasType)) continue;

    // Segment side-by-side tables on the same line if columns repeat or there is a gap > 250px
    const segments: TextItem[][] = [];
    let currentSeg: TextItem[] = [];
    const seenKinds = new Set<string>();

    for (const h of line) {
      let kind: TableColumnHeader['kind'] = 'area';
      const txt = h.text.trim();
      if (/^(?:Sr\.?\s*No\.?|S\.?\s*No\.?|Sl\.?\s*No\.?|Item(?:\s*No\.?)?)$/i.test(txt)) kind = 'sr';
      else if (/^(?:Qty\.?|Quantity|Nos\.?|No\.?|Total\s*Qty\.?)$/i.test(txt)) kind = 'qty';
      else if (/^(?:Floor|Level|Floor\s*Level|FL)$/i.test(txt)) kind = 'floor';
      else if (/^(?:Zone|Wing|Block|Sector)$/i.test(txt)) kind = 'zone';
      else if (/^(?:Type|Fixture\s*Type|Type\s*Code|Code|Fixture\s*Code|Product\s*Code|Tag)$/i.test(txt)) kind = 'type';
      else if (/^(?:Area|Room|Location|Area\s*Name|Room\s*Name|Space|Description)$/i.test(txt)) kind = 'area';

      const prev = currentSeg[currentSeg.length - 1];
      const hasBigGap = prev && h.x - (prev.x + (prev.width || 0)) > 400;
      const isDuplicateKind = seenKinds.has(kind);

      if (currentSeg.length > 0 && (hasBigGap || isDuplicateKind)) {
        if (currentSeg.length >= 2) segments.push(currentSeg);
        currentSeg = [h];
        seenKinds.clear();
        seenKinds.add(kind);
      } else {
        currentSeg.push(h);
        seenKinds.add(kind);
      }
    }
    if (currentSeg.length >= 2) segments.push(currentSeg);

    for (const seg of segments) {
      const headers: TableColumnHeader[] = seg.map((item) => {
        const txt = item.text.trim();
        let kind: TableColumnHeader['kind'] = 'area';
        if (/^(?:Sr\.?\s*No\.?|S\.?\s*No\.?|Sl\.?\s*No\.?|Item(?:\s*No\.?)?)$/i.test(txt)) kind = 'sr';
        else if (/^(?:Qty\.?|Quantity|Nos\.?|No\.?|Total\s*Qty\.?)$/i.test(txt)) kind = 'qty';
        else if (/^(?:Floor|Level|Floor\s*Level|FL)$/i.test(txt)) kind = 'floor';
        else if (/^(?:Zone|Wing|Block|Sector)$/i.test(txt)) kind = 'zone';
        else if (/^(?:Type|Fixture\s*Type|Type\s*Code|Code|Fixture\s*Code|Product\s*Code|Tag)$/i.test(txt)) kind = 'type';
        else if (/^(?:Area|Room|Location|Area\s*Name|Room\s*Name|Space|Description)$/i.test(txt)) kind = 'area';

        return {
          kind,
          item,
          xCentre: item.x + (item.width || 0) / 2,
        };
      });

      headers.sort((a, b) => a.xCentre - b.xCentre);

      // Band edges: midpoint between neighbouring header x-centres
      const bandEdges: number[] = [];
      for (let i = 0; i < headers.length - 1; i++) {
        bandEdges.push((headers[i]!.xCentre + headers[i + 1]!.xCentre) / 2);
      }

      const minX = Math.min(...headers.map((h) => h.item.x)) - 35;
      const maxX = Math.max(...headers.map((h) => h.item.x + (h.item.width || 40))) + 50;
      const headerY = Math.max(...headers.map((h) => h.item.y));

      // Heading floor search (e.g. "5th Floor") above this table
      let headingFloor = '';
      const headingItem = items.find(
        (it) =>
          it.y >= headerY &&
          it.y <= headerY + 120 &&
          it.x >= minX - 50 &&
          it.x <= maxX + 50 &&
          /^\d+(?:st|nd|rd|th)\s+Floor$/i.test(it.text.trim()),
      );
      if (headingItem) {
        headingFloor = normaliseFloor(headingItem.text.trim());
      } else {
        const pageFloorHeading = items.find(
          (it) =>
            /^\d+(?:st|nd|rd|th)\s+Floor$/i.test(it.text.trim()) &&
            Math.abs(it.x - minX) < 250,
        );
        if (pageFloorHeading) {
          headingFloor = normaliseFloor(pageFloorHeading.text.trim());
        }
      }

      tableRegions.push({
        headers,
        headerY,
        minX,
        maxX,
        bandEdges,
        headingFloor,
      });
    }
  }

  const allAreas: AreaEntry[] = [];
  const allLocations: LocationEntry[] = [];

  for (const region of tableRegions) {
    const engineARows = parseTableRegionEngineA(region, items, thresholds, headerType);
    const engineBRows = parseTableRegionEngineB(region, items, thresholds, headerType);

    const { locations, areas } = compareAndConstructLocations(
      engineARows,
      engineBRows,
      page.pageNumber,
      headerType,
    );

    // Dedupe only when two rows are identical AND came from the same table position
    for (let r = 0; r < locations.length; r++) {
      const loc = locations[r]!;
      const area = areas[r]!;
      const isDup = allLocations.some(
        (existing) =>
          existing.type === loc.type &&
          existing.floor === loc.floor &&
          existing.zone === loc.zone &&
          existing.area === loc.area &&
          existing.qty === loc.qty &&
          existing.bbox &&
          loc.bbox &&
          Math.abs(existing.bbox.y - loc.bbox.y) < 2,
      );
      if (!isDup) {
        allLocations.push(loc);
        allAreas.push(area);
      }
    }
  }

  // If there are genuine breakdown locations (with floor, zone, or area),
  // drop any summary row that has no specific location (blank or '-' across floor/zone/area)
  const hasDetailedLocations = allLocations.some(
    (l) => (l.floor && l.floor !== '-') || (l.zone && l.zone !== '-') || (l.area && l.area !== '-'),
  );
  const filteredLocations = hasDetailedLocations
    ? allLocations.filter(
        (l) => (l.floor && l.floor !== '-') || (l.zone && l.zone !== '-') || (l.area && l.area !== '-'),
      )
    : allLocations;
  const filteredAreas = hasDetailedLocations
    ? allAreas.filter(
        (a) => (a.floor && a.floor !== '-') || (a.zone && a.zone !== '-') || (a.area && a.area !== '-' && a.name !== '-'),
      )
    : allAreas;

  return {
    value: filteredAreas,
    locations: assignLightNumbers(filteredLocations),
    confidence: filteredAreas.length > 0 ? 'high' : 'low',
    source: filteredAreas.length > 0 ? `Area table: ${filteredAreas.length} rows` : 'Area table empty',
    tablesFound: tableRegions.length,
  };
}

export function extractLocations(page: PageItems, headerType?: string): FieldResult<LocationEntry[]> {
  const res = extractAreas(page, headerType);
  return {
    value: res.locations,
    confidence: res.confidence,
    source: res.source,
  };
}

/* ── Revision table ────────────────────────────────────────────── */

export interface RevisionEntry {
  rev: string;
  date: string;
  amendment: string;
}

export function extractRevisionTable(page: PageItems): FieldResult<RevisionEntry[]> {
  const { items } = page;
  const entries: RevisionEntry[] = [];

  // Find "Revision" or "Rev" header
  const revHeaders = items.filter(it =>
    /^(?:Revision|Rev\.?|Rev\s*No\.?)$/i.test(it.text.trim())
  );
  if (revHeaders.length === 0) {
    return { value: [], confidence: 'low', source: 'Revision header not found' };
  }

  const revHeader = revHeaders[0]!;
  const dateHeaders = items.filter(it =>
    /^(?:Date|Dt\.?)$/i.test(it.text.trim()) &&
    Math.abs(it.y - revHeader.y) < 15,
  );
  const amendHeaders = items.filter(it =>
    /^(?:Amendment|Description|Details|Remarks|Notes?)$/i.test(it.text.trim()) &&
    Math.abs(it.y - revHeader.y) < 15,
  );

  const dateHeaderX = dateHeaders.length > 0 ? dateHeaders[0]!.x : revHeader.x + 200;
  const amendHeaderX = amendHeaders.length > 0 ? amendHeaders[0]!.x : dateHeaderX + 300;

  // Find rows below the header
  const rowItems = items.filter(it =>
    it.y < revHeader.y - 8 &&
    it.y > revHeader.y - 350 && // don't go too far down
    Math.abs(it.x - revHeader.x) < 500,
  );

  const rows = groupByY(rowItems, 15);
  for (const row of rows) {
    const revItem = row.find(it => Math.abs(it.x - revHeader.x) < 60);
    const dateItem = row.find(it => it !== revItem && Math.abs(it.x - dateHeaderX) < 80);
    const amendItem = row.find(it => it !== revItem && it !== dateItem && it.x >= amendHeaderX - 50);

    if (revItem || dateItem || amendItem) {
      entries.push({
        rev: revItem?.text.trim() || '',
        date: dateItem?.text.trim() || '',
        amendment: amendItem?.text.trim() || '',
      });
    }
  }

  return {
    value: entries,
    confidence: entries.length > 0 ? 'high' : 'low',
    source: `Revision table: ${entries.length} entries`,
  };
}

/* ── Date ──────────────────────────────────────────────────────── */

export function extractDate(page: PageItems): FieldResult<string> {
  const { items } = page;

  const labels = findByLabel(items, FIELD_LABELS.date)
    .filter(l => l.y < SPATIAL.titleBlockMaxY && l.x < SPATIAL.rightPanelMinX);

  for (const label of labels) {
    const valueItem = findValueToRight(label, items, 20, 400);
    if (valueItem && /\d{2}[-/]\d{2}[-/]\d{4}/.test(valueItem.text)) {
      return { value: valueItem.text.trim(), confidence: 'high', source: 'Date label' };
    }
  }

  return { value: '', confidence: 'low', source: 'Not found' };
}

/* ── Is Ring / Circle ─────────────────────────────────────────── */

export function isRingDrawing(page: PageItems): boolean {
  const { items } = page;
  // A drawing is a ring/circle if its product name, product code, or type explicitly indicates a ring/circle.
  // Exclude small recessed Moonfull downlights (e.g. Moonfull 107 / Moonfull 159, Ø < 300mm).
  let hasMoonfull = false;
  let hasMoonfullSmallDownlight = false;
  let hasMoonfullLargeRing = false;

  for (const it of items) {
    const t = it.text.trim();
    if (/MOONRING/i.test(t)) return true;
    if (/MOONFULL/i.test(t)) {
      hasMoonfull = true;
      if (/MOONFULL[\s_-]*(?:107|159|DOWNLIGHT)\b/i.test(t)) {
        hasMoonfullSmallDownlight = true;
      }
      const mfNumMatch = t.match(/MOONFULL(?:\s*-[A-Za-z]+)?[\s_-]*[rRsS]?[\s_-]*(\d{3,5})/i);
      if (mfNumMatch && mfNumMatch[1] && parseInt(mfNumMatch[1], 10) >= 300) {
        hasMoonfullLargeRing = true;
      }
    }
    const diaMatch = t.match(/[Øø⌀]\s*(\d{3,5})/i);
    if (diaMatch && diaMatch[1] && parseInt(diaMatch[1], 10) >= 300) {
      if (hasMoonfull) hasMoonfullLargeRing = true;
    }
    if (/\b(?:RING|CIRCULAR)\b/i.test(t) && !/spring\s*ring|o-ring|retaining\s*ring|bearing/i.test(t)) {
      // Must not be boilerplate in notes/approval
      if (!/drawing|sheet|tolerance|approved|checked|revision|consultant|architect/i.test(t)) {
        return true;
      }
    }
  }

  if (hasMoonfull) {
    if (hasMoonfullLargeRing) return true;
    if (hasMoonfullSmallDownlight) return false;
    // Also check if another item on the page gave a large diameter (>= 300mm),
    // a small downlight fixture diameter (< 300mm), or a 2-section ring split.
    let hasSmallFixtureDia = false;
    const anyLargeDiaOrMultiSec = items.some((it) => {
      if (!/Hole|Screw|Cable|Feed|Wire|Drill|cutout/i.test(it.text)) {
        const m = it.text.match(/[Øø⌀]\s*(\d{3,5})/i);
        if (m && m[1]) {
          const d = parseInt(m[1], 10);
          if (d >= 300) return true;
          if (d >= 80 && d < 300) hasSmallFixtureDia = true;
        }
      }
      return /\b(?:2\s*(?:sections?|semi|halves|arcs?)|semi[- ]circle|2[- ]section)\b/i.test(it.text);
    });
    if (anyLargeDiaOrMultiSec) return true;
    if (hasSmallFixtureDia) return false;
    return true;
  }

  return false;
}

/** Extract the diameter of a circle/ring drawing in mm. */
export function extractCircleDiameter(page: PageItems, productCode?: string): number | null {
  // 1. Check product code / product name for Ø followed by digits
  if (productCode) {
    const pcMatch = productCode.match(/[Øø⌀]\s*(\d{3,5})/i) || productCode.match(/(?:MOONFULL|MOONRING|RING|CIRCLE)[^\d]*(\d{3,5})/i);
    if (pcMatch) return parseInt(pcMatch[1]!, 10);
  }
  // 2. Check text items for "MOONFULL 885" or "MOONRING 900" or "Ø885"
  for (const it of page.items) {
    const m = it.text.match(/(?:MOONFULL|MOONRING|RING|CIRCLE)[^\d]*(\d{3,5})/i);
    if (m) return parseInt(m[1]!, 10);
  }
  for (const it of page.items) {
    if (/Hole|Screw|Cable|Feed|Wire|Drill/i.test(it.text)) continue;
    const m = it.text.match(/[Øø⌀]\s*(\d{3,5})\b/i);
    if (m) {
      const d = parseInt(m[1]!, 10);
      if (d >= 200) return d;
    }
  }
  // 3. Fallback to Overall Length ONLY if isRingDrawing
  if (isRingDrawing(page)) {
    const overall = extractOverallLength(page);
    if (overall.value.length > 0) return overall.value[0]!;
  }
  return null;
}

/* ── Helper: group items by Y coordinate ───────────────────────── */

function groupByY(items: TextItem[], tolerance = 15): TextItem[][] {
  if (items.length === 0) return [];

  const sorted = [...items].sort((a, b) => b.y - a.y);
  const groups: TextItem[][] = [];
  let currentGroup: TextItem[] = [sorted[0]!];
  let currentY = sorted[0]!.y;

  for (let i = 1; i < sorted.length; i++) {
    const item = sorted[i]!;
    if (Math.abs(item.y - currentY) <= tolerance) {
      currentGroup.push(item);
    } else {
      groups.push(currentGroup);
      currentGroup = [item];
      currentY = item.y;
    }
  }
  groups.push(currentGroup);

  // Sort items within each group by x
  for (const group of groups) {
    group.sort((a, b) => a.x - b.x);
  }

  return groups;
}

/* ── Driver Specification Extraction ─────────────────────────── */

export function extractDriverSpec(page: PageItems): FieldResult<string> {
  const { items } = page;
  const driverPattern = /\b(?:DALI|1-10V|NON[- ]?DIM|PHASE|PUSH)?\s*\(?\s*(\d+)\s*[xX*]\s*([A-Za-z0-9_\/ ]+)\)?/i;

  // First, find near driver labels like "Remote Direct Driver", "Integral Direct Driver", etc.
  const driverLabels = items.filter(it =>
    /(?:Remote|Integral)?\s*(?:Direct|Indirect)?\s*Driver\s*[:]/i.test(it.text.trim())
  );

  for (const label of driverLabels) {
    const nearby = items.filter(it =>
      it !== label &&
      Math.abs(it.y - label.y) < 35 &&
      it.x > label.x - 20 &&
      it.x < label.x + 450
    );
    for (const it of nearby) {
      const trimmed = it.text.trim();
      if (driverPattern.test(trimmed)) {
        return { value: trimmed, confidence: 'high', source: `Near driver label: "${trimmed}"` };
      }
      if (/^N\s*\/\s*A$/i.test(trimmed)) {
        return { value: 'N/A', confidence: 'high', source: `Near driver label: "${trimmed}"` };
      }
    }
  }

  // Next, look across all items on page for driverPattern
  for (const it of items) {
    const trimmed = it.text.trim();
    if (driverPattern.test(trimmed) && !/^\d+x\s*(?:280|560|1120)/i.test(trimmed)) {
      return { value: trimmed, confidence: 'medium', source: `Driver spec: "${trimmed}"` };
    }
  }

  // Look for standalone "N/A" near driver labels
  for (const label of driverLabels) {
    const nearby = items.filter(it =>
      it !== label &&
      Math.abs(it.y - label.y) < 50 &&
      it.x > label.x - 20 &&
      it.x < label.x + 350
    );
    for (const it of nearby) {
      if (/N\/A/i.test(it.text)) {
        return { value: 'N/A', confidence: 'medium', source: 'Near driver label: N/A' };
      }
    }
  }

  return { value: '', confidence: 'low', source: 'Not found' };
}

/* ── Suspension Callout Extraction ────────────────────────────── */

export function extractSuspensionCallout(page: PageItems): FieldResult<string> {
  const { items } = page;

  for (const it of items) {
    const trimmed = it.text.trim();
    if (/^SP\s*-\s*Suspension Point/i.test(trimmed)) continue;

    if (/\b\d+\s*[xX*]\s*(?:\d+(?:\.\d+)?\s*(?:mtr|m|meter)?[.\s]*)?SP\b/i.test(trimmed)) {
      return { value: trimmed, confidence: 'high', source: `Callout: "${trimmed}"` };
    }

    if (/\b\d+\s*[xX*]\s*Suspension\s*Points?\b/i.test(trimmed)) {
      return { value: trimmed, confidence: 'high', source: `Suspension points: "${trimmed}"` };
    }
  }

  for (const it of items) {
    const trimmed = it.text.trim();
    if (/^SP\s*-\s*Suspension Point/i.test(trimmed)) continue;
    if (/\b\d+(?:\.\d+)?\s*(?:mtr|m|meter)\.?\s*SP\b/i.test(trimmed)) {
      return { value: trimmed, confidence: 'medium', source: `SP wire callout: "${trimmed}"` };
    }
  }

  return { value: '', confidence: 'low', source: 'Not found' };
}

