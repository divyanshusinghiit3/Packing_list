/**
 * Page classifier — determines if a page is a drawing, RCP, approval,
 * tolerance chart, or unknown.
 */

import type { PageItems } from './text-items';
import { findByLabel } from './text-items';
import { FIELD_LABELS, NON_DRAWING_MARKERS } from './parser-rules';

export type PageType = 'drawing' | 'rcp' | 'approval' | 'tolerance' | 'unknown';

export interface PageClassification {
  pageNumber: number;
  type: PageType;
  reason: string;
  drawingNo: string | null;
  hasText: boolean;
}

export function classifyPage(page: PageItems): PageClassification {
  const { items, pageNumber } = page;

  // No text at all
  if (items.length === 0) {
    return {
      pageNumber,
      type: 'unknown',
      reason: 'No text content (scanned or blank page)',
      drawingNo: null,
      hasText: false,
    };
  }

  const allText = items.map(i => i.text).join(' ');

  // Check for non-drawing markers
  for (const marker of NON_DRAWING_MARKERS.approval) {
    if (allText.includes(marker)) {
      return {
        pageNumber,
        type: 'approval',
        reason: `Contains "${marker}"`,
        drawingNo: null,
        hasText: true,
      };
    }
  }

  for (const marker of NON_DRAWING_MARKERS.tolerance) {
    if (allText.includes(marker)) {
      return {
        pageNumber,
        type: 'tolerance',
        reason: `Contains "${marker}"`,
        drawingNo: null,
        hasText: true,
      };
    }
  }

  // Find drawing number
  let drawingNo: string | null = null;
  for (const item of items) {
    const m1 = item.text.match(/^(\d{3,6})[-_\s]/);
    if (m1) {
      drawingNo = m1[1]!;
      break;
    }
    const m2 = item.text.match(/\b(?:DWG|DRW|Drg|Drawing)[-:\s#]*([A-Z0-9_-]{3,30})/i);
    if (m2) {
      drawingNo = m2[1]!;
      break;
    }
    const m3 = item.text.match(/\b(Light[-_]Rod[-_]\d+)\b/i);
    if (m3) {
      drawingNo = m3[1]!;
      break;
    }
    const m4 = item.text.trim().match(/^([A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)+)(?:[-–—\s]|$)/);
    if (m4 && /\d/.test(m4[1]!) && !/^(?:DRW|DWG|REV|QTY|PAGE|SHEET|SHIP_IN)/i.test(m4[1]!)) {
      drawingNo = m4[1]!;
      break;
    }
  }

  // Check for Product Code label
  const hasProductCode = findByLabel(items, FIELD_LABELS.productCode).length > 0;
  const hasShipInSections = findByLabel(items, FIELD_LABELS.shipInSections).length > 0;
  const hasRCPLength = allText.includes('RCP Length');
  const hasECLabels = /(?:EC|HC)[-\s]?\d+/i.test(allText) ||
    /(?:Extrusion|Heatsink)\s+[Cc]ut/i.test(allText) ||
    /\b\d{2,5}\s*(?:mm)?[-/\s_]*(?:EC|HC)\b/i.test(allText) ||
    /\b(?:EC|HC)\s*[:=-]?\s*\d{2,5}\b/i.test(allText) ||
    /Ceiling\s*Cutting/i.test(allText) ||
    /\bOverall\s*Length\b/i.test(allText) ||
    /\bLight[-_\s]?Rod\b/i.test(allText) ||
    /\bS[1-9]\b/.test(allText);

  // RCP page: has Product Code, has RCP Length, but NO EC labels or Extrusion cut labels
  if (hasProductCode && hasRCPLength && !hasECLabels) {
    return {
      pageNumber,
      type: 'rcp',
      reason: 'Has Product Code + RCP Length but no section cuts',
      drawingNo,
      hasText: true,
    };
  }

  // Drawing page: has Product Code, OR has section cuts, OR has both Ship in Sections and drawing number
  if (hasProductCode || hasECLabels || (hasShipInSections && drawingNo)) {
    return {
      pageNumber,
      type: 'drawing',
      reason: hasProductCode
        ? 'Has Product Code label'
        : hasECLabels
          ? 'Has section / cut markers'
          : 'Has Ship in Sections + drawing number',
      drawingNo,
      hasText: true,
    };
  }

  // If it has a drawing number or significant text but doesn't match other criteria,
  // still classify as drawing to never silently drop
  if (drawingNo || items.length >= 8) {
    return {
      pageNumber,
      type: 'drawing',
      reason: drawingNo ? 'Has drawing number pattern' : 'Has drawing content text',
      drawingNo,
      hasText: true,
    };
  }

  return {
    pageNumber,
    type: 'unknown',
    reason: 'No drawing indicators found',
    drawingNo: null,
    hasText: true,
  };
}
