/**
 * Main PDF parser orchestrator.
 * File → pages → classified → extracted → merged → ParsedDrawing[]
 * 
 * This is the entry point for the parser. It uses pdf.js to read
 * each page, classifies it, extracts fields using position-based
 * strategies, merges two-page drawings, and produces structured data.
 */

import type { PageItems } from './text-items';
import { extractTextItems } from './text-items';
import { classifyPage, type PageClassification, type PageType } from './page-classifier';
import {
  extractDrawingNo, extractProductCode, extractQty, extractType,
  extractProductName, extractClient, extractLeadCode, extractRev,
  extractSectionsCount, extractOverallLength, extractRcpLength,
  extractHeight, extractEndCap, extractAreas, extractRevisionTable,
  extractDate, extractJobCard, isRingDrawing, extractCircleDiameter,
  extractDriverSpec, extractSuspensionCallout,
  type AreaEntry, type RevisionEntry, type LocationEntry,
} from './field-extractors';
import { extractSections, type ParsedSection } from './section-parser';
import { extractLineSegmentsFromOperatorList, type LineSeg } from './table-reader';
import { generateWarnings, type ParserWarning } from './warnings';
import type { FieldResult, Confidence } from './parser-rules';

/* ── Output types ──────────────────────────────────────────────── */

export interface ParsedDrawing {
  /** 4-digit drawing number */
  drawingNo: string;
  /** Optional job card number */
  job?: string;
  /** Full product code line */
  productCode: string;
  /** Revision letter */
  rev: string;
  /** Product name from title block */
  productName: string;
  /** Type (e.g. DL3C(OF)) */
  type: string;
  /** Lead code */
  leadCode: string;
  /** Client/job name */
  client: string;
  /** Date from title block */
  date: string;
  /** Quantity */
  qty: number | null;
  /** Declared section count from "Ship in Sections" */
  declaredSectionCount: number | null;
  /** Section count (alias for declaredSectionCount) */
  sectionsCount?: number | null;
  /** Parsed sections */
  sections: ParsedSection[];
  /** Area entries from Floor/Area/Qty table */
  areas: AreaEntry[];
  /** Locations entries from Floor/Area/Qty table */
  locations: LocationEntry[];
  /** Height (from rotated number) */
  height: number | null;
  /** Overall length(s) */
  overallLengths: number[];
  /** RCP length(s) */
  rcpLengths: number[];
  /** End cap size */
  endCapSize: number | null;
  /** Whether this is a ring/circular drawing */
  isRing: boolean;
  /** Section table lists ARC LENGTH (developed lengths of a bent/serpentine run) */
  sectionsAreArcLengths?: boolean;
  /** Circle/ring diameter in mm */
  diameter?: number | null;
  /** Amendment note (latest from revision table) */
  amendmentNote: string;
  /** Full revision history */
  revisionHistory: RevisionEntry[];
  /** Parser warnings */
  warnings: ParserWarning[];
  /** Confidence scores per field */
  fieldConfidence: Record<string, { confidence: Confidence; source: string }>;
  /** Page numbers this drawing spans */
  pageNumbers: number[];
  /** Whether this drawing was merged from multiple pages */
  merged: boolean;
  /** Flag indicating sheets of same drawing disagree on revision */
  revDisagreement?: boolean;
  /** Optional legacy fields */
  unparsedFields?: string[];
  rawText?: string;
  driverSpec?: string;
  suspensionCallout?: string;
}

export interface PageAuditEntry {
  pageNumber: number;
  pageType: PageType;
  drawingNo: string | null;
  summary: string;
  merged: boolean;
  hasText: boolean;
  tablesFound?: number;
  sectionsFound?: number;
  declaredSections?: number | null;
  locationRows?: number;
  flags?: string[];
}

export interface ParseResult {
  drawings: ParsedDrawing[];
  pageAudit: PageAuditEntry[];
  totalPages: number;
  errors: string[];
  /** Job-level metadata (from first drawing's title block) */
  jobInfo: {
    client: string;
    leadCode: string;
    jobCard: string;
  };
}

/* ── Main parse function ───────────────────────────────────────── */

/**
 * Parse a PDF file into structured drawing data.
 * @param pdfDocument - A pdf.js PDFDocumentProxy
 * @param onProgress - Progress callback (current page, total pages)
 */
export async function parsePdf(
  pdfDocument: { numPages: number; getPage: (n: number) => Promise<unknown> },
  onProgress?: (current: number, total: number) => void,
): Promise<ParseResult> {
  const totalPages = pdfDocument.numPages;
  const errors: string[] = [];
  const pageDataList: Array<{
    page: PageItems;
    classification: PageClassification;
    getLines: (() => Promise<LineSeg[] | null>) | null;
  }> = [];

  // Phase 1: Extract text items and classify every page. Text extraction runs in
  // a small parallel pool because pdf.js queues page work on its worker. The
  // operator list is not fetched here; each page carries a lazy loader that phase 2
  // only calls when the text-grid table cannot be reconciled with the drawing.
  const CONCURRENCY = Math.min(4, totalPages);
  const slots: Array<{
    page: PageItems;
    classification: PageClassification;
    getLines: (() => Promise<LineSeg[] | null>) | null;
  } | null> = new Array(totalPages).fill(null);

  let nextPage = 1;
  let completedPages = 0;

  const processPage = async (p: number) => {
    try {
      const pdfPage = await pdfDocument.getPage(p) as {
        getTextContent: () => Promise<{ items: Array<Record<string, unknown>> }>;
        getViewport: (opts: { scale: number }) => { width: number; height: number };
        getOperatorList?: () => Promise<{ fnArray: number[]; argsArray: unknown[] }>;
      };
      const textContent = await pdfPage.getTextContent();
      const viewport = pdfPage.getViewport({ scale: 1.0 });

      const pageItems = extractTextItems(textContent, p, viewport);
      const classification = classifyPage(pageItems);

      let getLines: (() => Promise<LineSeg[] | null>) | null = null;
      const getOperatorList = pdfPage.getOperatorList;
      const canReadLines =
        (classification.type === 'drawing' || classification.type === 'rcp') && !!getOperatorList;
      if (canReadLines && getOperatorList) {
        getLines = async () => {
          try {
            const opList = await getOperatorList.call(pdfPage);
            return extractLineSegmentsFromOperatorList(opList);
          } catch {
            return null;
          }
        };
      }

      slots[p - 1] = { page: pageItems, classification, getLines };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`Page ${p}: ${msg}`);
      slots[p - 1] = {
        page: { pageNumber: p, pageWidth: 0, pageHeight: 0, items: [] },
        classification: {
          pageNumber: p, type: 'unknown', reason: `Error: ${msg}`,
          drawingNo: null, hasText: false,
        },
        getLines: null,
      };
    } finally {
      completedPages++;
      if (onProgress) onProgress(completedPages, totalPages);
    }
  };

  const workers = Array.from({ length: CONCURRENCY }, async () => {
    while (true) {
      const p = nextPage++;
      if (p > totalPages) return;
      await processPage(p);
    }
  });
  await Promise.all(workers);

  for (const slot of slots) {
    if (slot) pageDataList.push(slot);
  }

  // Phase 2: Extract fields from drawing pages
  const rawDrawings = new Map<string, {
    drawing: ParsedDrawing;
    fabricationPage: PageItems | null;
    rcpPage: PageItems | null;
  }>();

  const pageStats = new Map<number, {
    drawingNo: string | null;
    tablesFound: number;
    sectionsFound: number;
    declaredSections: number | null;
    locationRows: number;
    flags: string[];
  }>();

  let unnamedCounter = 0;

  for (const { page, classification, getLines } of pageDataList) {
    if (classification.type !== 'drawing' && classification.type !== 'rcp') continue;

    // Extract drawing number
    const drawingNoResult = extractDrawingNo(page);
    let drawingNo = drawingNoResult.value;

    // If no drawing number, use PAGE-n
    if (!drawingNo) {
      unnamedCounter++;
      drawingNo = `PAGE-${page.pageNumber}`;
    }

    // Cover/notes pages misclassify as drawings and yield word-like numbers
    // ("Packing", "Quality", "format"). A real drawing number always contains
    // a digit, so anything else is a text page.
    if (classification.type === 'drawing' && !drawingNoResult.value) continue;
    if (classification.type === 'drawing' && !/\d/.test(drawingNo)) continue;

    // Check if this is a continuation / second page for an existing drawing
    if (rawDrawings.has(drawingNo)) {
      const existing = rawDrawings.get(drawingNo)!;

      // Check for revision disagreement between sheets of the same drawing
      const contRev = extractRev(page);
      if (
        contRev.value &&
        contRev.value !== '-' &&
        existing.drawing.rev &&
        existing.drawing.rev !== '-' &&
        contRev.value.trim().toLowerCase() !== existing.drawing.rev.trim().toLowerCase()
      ) {
        existing.drawing.revDisagreement = true;
        existing.drawing.warnings.push({
          type: 'empty-field',
          message: `Sheet ${page.pageNumber} revision (${contRev.value}) disagrees with drawing sheet (${existing.drawing.rev}); using ${existing.drawing.rev}`,
          severity: 'error',
        });
      }

      // Re-extract sections from this continuation page if it has better EC labels
      // (e.g. Amazon drawing: page 2 is title block/schedule, page 3 is the actual drawing with EC labels)
      const contSectionsResult = extractSections(page, existing.drawing.declaredSectionCount);
      if (page.items.some(it => /^ARC\s*LENGTH$/i.test(it.text.trim()))) {
        existing.drawing.sectionsAreArcLengths = true;
      }
      if (contSectionsResult.value.length > 0) {
        const isFallback = contSectionsResult.source.includes('overall length') ||
                           contSectionsResult.source.includes('Symmetric division') ||
                           contSectionsResult.confidence === 'low';
        const existingHasReal = existing.drawing.fieldConfidence['sections']?.confidence === 'high' &&
                                !existing.drawing.fieldConfidence['sections']?.source.includes('overall length');
        const contHasRealLengths = contSectionsResult.value.some(s => s.parts.length > 0 && s.parts[0]?.length !== undefined);
        const existingIsSymmetric = existing.drawing.sections.length >= 2 &&
          existing.drawing.sections.every(s => Math.abs(s.length - existing.drawing.sections[0]!.length) <= 1);
        const contHasDifferentLengths = contSectionsResult.value.some((s, i) => {
          const existingSec = existing.drawing.sections[i];
          return existingSec && Math.abs(s.length - existingSec.length) > 5;
        });

        // Page 8 may hold the real EC cuts while a detail sheet with sparse
        // dimension chains yields plausible-looking but wrong tags. Keep the
        // sheet whose sums reconcile with the drawing's overall length.
        const sumOf = (secs: typeof contSectionsResult.value) =>
          secs.reduce((t, s) => t + s.length, 0);
        const distToOverall = (sum: number) => {
          const candidates = [existing.drawing.overallLengths, existing.drawing.rcpLengths]
            .flat().filter((n) => n > 0);
          // Product code carries the developed length ("...-23360mm-...");
          // it is the printed total the cuts must reconcile with.
          const codeLen = (existing.drawing.productCode || '').match(/\b(\d{4,6})\s*mm\b/i);
          if (codeLen) candidates.push(parseInt(codeLen[1]!, 10));
          return candidates.length === 0
            ? Number.POSITIVE_INFINITY
            : Math.min(...candidates.map((t) => Math.abs(sum - t)));
        };
        const candSum = sumOf(contSectionsResult.value);
        const existingSum = sumOf(existing.drawing.sections);
        const tolFor = (sum: number) => Math.max(10, sum * 0.005);
        const existingReconciles =
          existing.drawing.sections.length > 0 &&
          distToOverall(existingSum) <= tolFor(existingSum);
        const candReconciles = distToOverall(candSum) <= tolFor(candSum);
        const existingSource = existing.drawing.fieldConfidence['sections']?.source || '';
        const existingIsFallback =
          /overall length|Symmetric division|Divided overall/i.test(existingSource) ||
          existing.drawing.fieldConfidence['sections']?.confidence === 'low';
        const keepExisting =
          !existingIsFallback &&
          existingReconciles && !candReconciles &&
          existing.drawing.sections.length === contSectionsResult.value.length;

        // Replace sections if: continuation page is NOT a fallback AND has real lengths AND (existing has no real sections, or is symmetric fallback, or continuation is schedule/better)
        if (!isFallback && contHasRealLengths && !keepExisting && (!existingHasReal || existingIsSymmetric || contHasDifferentLengths || existing.drawing.sections.length !== contSectionsResult.value.length)) {
          existing.drawing.sections = contSectionsResult.value;
          existing.drawing.fieldConfidence['sections'] = {
            confidence: contSectionsResult.confidence,
            source: contSectionsResult.source + ` (from page ${page.pageNumber})`,
          };
        }
      }

      // Collect any Floor Wise Qty tables from this continuation page in page order
      const continuationAreas = await extractAreasLazy(page, existing.drawing.type, existing.drawing.qty, getLines);
      const contLocCount = continuationAreas.locations?.length || 0;
      const contTables = continuationAreas.tablesFound ?? (contLocCount > 0 ? 1 : 0);
      const contFlags: string[] = ['Continuation page'];
      if (existing.drawing.revDisagreement) {
        contFlags.push('Rev disagreement (sheet mismatch)');
      }
      if (continuationAreas.locations?.some((l) => l.status === 'check')) {
        contFlags.push('Check row (engine disagreement)');
      }

      if (continuationAreas.value.length > 0 || (continuationAreas.locations && continuationAreas.locations.length > 0)) {
        const currentLocs = existing.drawing.locations || [];
        const isDuplicateTable =
          currentLocs.length > 0 &&
          continuationAreas.locations &&
          continuationAreas.locations.length === currentLocs.length &&
          continuationAreas.locations.every((cLoc, idx) => {
            const eLoc = currentLocs[idx];
            return (
              eLoc &&
              eLoc.type === cLoc.type &&
              eLoc.floor === cLoc.floor &&
              eLoc.zone === cLoc.zone &&
              eLoc.area === cLoc.area &&
              eLoc.qty === cLoc.qty
            );
          });

        if (isDuplicateTable) {
          contFlags.push('Duplicate table skipped');
        } else {
          // If existing drawing only has a default fallback row, replace it with real continuation locations
          if (existing.drawing.locations.length === 1 && existing.drawing.locations[0]?.id.startsWith('loc-default-')) {
            existing.drawing.locations = [];
            existing.drawing.areas = [];
          }

          existing.drawing.areas.push(...continuationAreas.value);
          if (continuationAreas.locations) {
            if (!existing.drawing.locations) existing.drawing.locations = [];
            for (const cLoc of continuationAreas.locations) {
              const dup = existing.drawing.locations.some(
                (eLoc) =>
                  eLoc.type === cLoc.type &&
                  eLoc.floor === cLoc.floor &&
                  eLoc.zone === cLoc.zone &&
                  eLoc.area === cLoc.area &&
                  eLoc.qty === cLoc.qty,
              );
              if (!dup || classification.type !== 'rcp') {
                existing.drawing.locations.push(cLoc);
              }
            }
          }
        }
        if (!existing.drawing.pageNumbers.includes(page.pageNumber)) {
          existing.drawing.pageNumbers.push(page.pageNumber);
        }
        if (!existing.drawing.driverSpec) {
          const cDriver = extractDriverSpec(page);
          if (cDriver.value) existing.drawing.driverSpec = cDriver.value;
        }
        if (!existing.drawing.suspensionCallout) {
          const cSusp = extractSuspensionCallout(page);
          if (cSusp.value) existing.drawing.suspensionCallout = cSusp.value;
        }
        existing.drawing.merged = true;
      }

      if (classification.type === 'rcp' || existing.fabricationPage !== null) {
        // This is an RCP page — merge RCP lengths
        existing.rcpPage = page;
        const rcpResult = extractRcpLength(page);
        if (rcpResult.value.length > 0) {
          existing.drawing.rcpLengths = rcpResult.value;
          existing.drawing.fieldConfidence['rcpLengths'] = {
            confidence: rcpResult.confidence,
            source: rcpResult.source,
          };
        }
        if (!existing.drawing.pageNumbers.includes(page.pageNumber)) {
          existing.drawing.pageNumbers.push(page.pageNumber);
        }
        if (!existing.drawing.driverSpec) {
          const cDriver = extractDriverSpec(page);
          if (cDriver.value) existing.drawing.driverSpec = cDriver.value;
        }
        if (!existing.drawing.suspensionCallout) {
          const cSusp = extractSuspensionCallout(page);
          if (cSusp.value) existing.drawing.suspensionCallout = cSusp.value;
        }
        existing.drawing.merged = true;
      }

      pageStats.set(page.pageNumber, {
        drawingNo,
        tablesFound: contTables,
        sectionsFound: 0,
        declaredSections: null,
        locationRows: contLocCount,
        flags: contFlags,
      });

      continue;
    }

    // Extract all fields
    const drawing = await extractAllFields(page, drawingNo, drawingNoResult, getLines);
    rawDrawings.set(drawingNo, {
      drawing,
      fabricationPage: page,
      rcpPage: null,
    });

    const statFlags: string[] = [];
    if (drawing.declaredSectionCount !== null && drawing.declaredSectionCount !== undefined && drawing.declaredSectionCount !== drawing.sections.length) {
      statFlags.push(`Mismatch (${drawing.sections.length} vs ${drawing.declaredSectionCount} ship)`);
    }
    if (drawing.locations.some((l) => l.status === 'check')) {
      statFlags.push('Check row (engine disagreement)');
    }
    if (drawing.locations.length === 0) {
      statFlags.push('Empty table fallback');
    }
    pageStats.set(page.pageNumber, {
      drawingNo,
      tablesFound: (drawing.areas.length > 0 || drawing.locations.length > 0) ? 1 : 0,
      sectionsFound: drawing.sections.length,
      declaredSections: drawing.declaredSectionCount ?? null,
      locationRows: drawing.locations.length,
      flags: statFlags,
    });
  }

  // Phase 3: Build page audit
  const pageAudit: PageAuditEntry[] = [];
  const mergedPages = new Set<number>();

  for (const entry of rawDrawings.values()) {
    if (entry.drawing.merged) {
      for (let idx = 1; idx < entry.drawing.pageNumbers.length; idx++) {
        mergedPages.add(entry.drawing.pageNumbers[idx]!);
      }
    }
  }

  for (const { page, classification } of pageDataList) {
    const isMerged = mergedPages.has(page.pageNumber);
    let summary = '';

    switch (classification.type) {
      case 'approval':
        summary = 'Approval page (not a drawing)';
        break;
      case 'tolerance':
        summary = 'General Tolerance Chart (not a drawing)';
        break;
      case 'drawing': {
        const dwg = [...rawDrawings.values()].find(d =>
          d.drawing.pageNumbers.includes(page.pageNumber) && !isMerged,
        );
        if (dwg) {
          const d = dwg.drawing;
          const sectionSummary = d.sections.length > 0
            ? d.sections.map(s => `${s.label} ${s.length}`).join(', ')
            : 'no sections';
          summary = `${d.drawingNo} · qty ${d.qty} · ${d.sections.length} section${d.sections.length !== 1 ? 's' : ''}: ${sectionSummary}`;
        } else {
          summary = `Drawing page (merged into previous)`;
        }
        break;
      }
      case 'rcp':
        summary = isMerged
          ? `RCP page (merged into ${classification.drawingNo || 'previous drawing'})`
          : `RCP page${classification.drawingNo ? ` for ${classification.drawingNo}` : ''}`;
        break;
      default:
        summary = classification.reason;
    }

    const stat = pageStats.get(page.pageNumber);
    let tablesFound = stat?.tablesFound ?? 0;
    let sectionsFound = stat?.sectionsFound ?? 0;
    let declaredSections = stat?.declaredSections ?? null;
    let locationRows = stat?.locationRows ?? 0;
    let flags = [...(stat?.flags ?? [])];

    if (!stat && (classification.type === 'drawing' || classification.type === 'rcp')) {
      const dwg = [...rawDrawings.values()].find(d =>
        d.drawing.pageNumbers.includes(page.pageNumber),
      );
      if (dwg) {
        const d = dwg.drawing;
        sectionsFound = d.sections.length;
        declaredSections = d.declaredSectionCount ?? null;
        locationRows = d.locations.length;
        tablesFound = (d.areas.length > 0 || d.locations.length > 0) ? 1 : 0;
        if (d.declaredSectionCount !== null && d.declaredSectionCount !== undefined && d.declaredSectionCount !== d.sections.length) {
          flags.push(`Mismatch (${d.sections.length} vs ${d.declaredSectionCount} ship)`);
        }
        if (d.locations.some(l => l.status === 'check')) {
          flags.push('Check row (engine disagreement)');
        }
      }
    }

    pageAudit.push({
      pageNumber: page.pageNumber,
      pageType: classification.type,
      drawingNo: stat?.drawingNo || classification.drawingNo,
      summary,
      merged: isMerged,
      hasText: classification.hasText,
      tablesFound,
      sectionsFound,
      declaredSections,
      locationRows,
      flags,
    });
  }

  // Phase 4: Collect results & apply empty table fallback
  for (const entry of rawDrawings.values()) {
    const d = entry.drawing;
    if (!d.locations || d.locations.length === 0) {
      const defaultQty = (d.qty !== null && d.qty !== undefined && d.qty > 0) ? d.qty : 1;
      d.locations = [
        {
          id: `loc-default-${d.drawingNo}-1`,
          type: d.type || '-',
          floor: '-',
          zone: '-',
          area: '-',
          qty: defaultQty,
          status: 'verified',
        },
      ];
      if (!d.areas || d.areas.length === 0) {
        d.areas = [
          {
            name: '-',
            qty: defaultQty,
          },
        ];
      }
      const primaryPage = d.pageNumbers[0];
      const audit = pageAudit.find((a) => a.pageNumber === primaryPage);
      if (audit) {
        audit.locationRows = 1;
        if (!audit.flags) audit.flags = [];
        if (!audit.flags.includes('Empty table fallback')) {
          audit.flags.push('Empty table fallback');
        }
      }
    }
  }

  const drawings = [...rawDrawings.values()].map(r => r.drawing);

  // Extract job info from drawings
  const jobCardFound = drawings.find(d => d.job)?.job || '';
  const jobInfo = {
    client: drawings[0]?.client || '',
    leadCode: drawings[0]?.leadCode || '',
    jobCard: jobCardFound,
  };

  return {
    drawings,
    pageAudit,
    totalPages,
    errors,
    jobInfo,
  };
}

/* ── Field extraction for a single drawing page ────────────────── */

/**
 * Try the text-grid table first; only pull the page's operator list (vector
 * lines) when no text table reconciles with the drawing quantity.
 */
async function extractAreasLazy(
  page: PageItems,
  type: string,
  qty: number | null,
  getLines: (() => Promise<LineSeg[] | null>) | null,
): Promise<ReturnType<typeof extractAreas>> {
  const textAreas = extractAreas(page, type, []);
  const locs = textAreas.locations ?? [];
  const qtySum = locs.reduce((sum, l) => sum + (typeof l.qty === 'number' ? l.qty : 0), 0);
  const textSource = textAreas.source ?? '';
  const textTableComplete =
    (textSource === 'Universal Table Reader' || textSource.startsWith('Area table: ')) &&
    locs.length > 0 &&
    (qty === null || qty <= 0 || qtySum === qty);

  if (textTableComplete || !getLines) return textAreas;

  const lines = await getLines();
  if (!lines || lines.length === 0) return textAreas;
  return extractAreas(page, type, lines);
}

async function extractAllFields(
  page: PageItems,
  drawingNo: string,
  drawingNoResult: FieldResult<string>,
  getLines?: (() => Promise<LineSeg[] | null>) | null,
): Promise<ParsedDrawing> {
  const fieldConfidence: Record<string, { confidence: Confidence; source: string }> = {};

  fieldConfidence['drawingNo'] = { confidence: drawingNoResult.confidence, source: drawingNoResult.source };

  const productCode = extractProductCode(page);
  // A product code must start with its own drawing number. When the code found
  // starts with a different number (a misread digit or a neighbour's code),
  // use the code on the sheet that carries this drawing number.
  let productCodeValue = productCode.value;
  const codeLead = productCodeValue.match(/^(\d{3,6})[-_]/);
  if (codeLead && codeLead[1] && codeLead[1] !== drawingNo) {
    const codeWithDrawingNo = new RegExp(`^${drawingNo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[-_][A-Za-z0-9]`);
    const matched = page.items
      .map((it) => it.text.trim())
      .find((text) => codeWithDrawingNo.test(text));
    if (matched) productCodeValue = matched;
  }
  fieldConfidence['productCode'] = { confidence: productCode.confidence, source: productCode.source };

  const qty = extractQty(page);
  fieldConfidence['qty'] = { confidence: qty.confidence, source: qty.source };

  const type = extractType(page);
  fieldConfidence['type'] = { confidence: type.confidence, source: type.source };

  const productName = extractProductName(page);
  fieldConfidence['productName'] = { confidence: productName.confidence, source: productName.source };

  const client = extractClient(page);
  fieldConfidence['client'] = { confidence: client.confidence, source: client.source };

  const leadCode = extractLeadCode(page);
  fieldConfidence['leadCode'] = { confidence: leadCode.confidence, source: leadCode.source };

  const rev = extractRev(page);
  fieldConfidence['rev'] = { confidence: rev.confidence, source: rev.source };

  const date = extractDate(page);
  fieldConfidence['date'] = { confidence: date.confidence, source: date.source };

  const sectionsCount = extractSectionsCount(page);
  fieldConfidence['sectionsCount'] = { confidence: sectionsCount.confidence, source: sectionsCount.source };

  const sections = extractSections(page, sectionsCount.value);
  fieldConfidence['sections'] = { confidence: sections.confidence, source: sections.source };

  const areas = await extractAreasLazy(page, type.value, qty.value, getLines ?? null);
  fieldConfidence['areas'] = { confidence: areas.confidence, source: areas.source };

  const height = extractHeight(page);
  fieldConfidence['height'] = { confidence: height.confidence, source: height.source };

  const overallLength = extractOverallLength(page);
  fieldConfidence['overallLength'] = { confidence: overallLength.confidence, source: overallLength.source };

  const rcpLength = extractRcpLength(page);
  fieldConfidence['rcpLengths'] = { confidence: rcpLength.confidence, source: rcpLength.source };

  const endCap = extractEndCap(page);
  fieldConfidence['endCap'] = { confidence: endCap.confidence, source: endCap.source };

  const driverSpec = extractDriverSpec(page);
  fieldConfidence['driverSpec'] = { confidence: driverSpec.confidence, source: driverSpec.source };

  const suspensionCallout = extractSuspensionCallout(page);
  fieldConfidence['suspensionCallout'] = { confidence: suspensionCallout.confidence, source: suspensionCallout.source };

  const revisionTable = extractRevisionTable(page);
  fieldConfidence['revisionHistory'] = { confidence: revisionTable.confidence, source: revisionTable.source };

  const ring = isRingDrawing(page);

  // Latest amendment note
  const revEntries = revisionTable.value;
  const latestAmendment = revEntries.length > 0
    ? revEntries[revEntries.length - 1]!.amendment
    : '';

  // Area total for cross-check
  const areaTotal = areas.value.reduce((sum, a) => sum + a.qty, 0);

  // Empty fields list for warnings
  const emptyFields: string[] = [];
  if (!type.value) emptyFields.push('type');
  if (qty.value === null) emptyFields.push('qty');
  if (!client.value) emptyFields.push('client');
  if (!leadCode.value) emptyFields.push('leadCode');

  const jobCard = extractJobCard(page);
  if (jobCard.value) {
    fieldConfidence['job'] = { confidence: jobCard.confidence, source: jobCard.source };
  }

  // A shipping table headed "ARC LENGTH" lists developed lengths of a bent or
  // serpentine run; their sum legitimately exceeds the overall footprint.
  const sectionsAreArcLengths = page.items.some(it => /^ARC\s*LENGTH$/i.test(it.text.trim()));

  // A plus/cross formation prints two overall lengths (one per axis) and its
  // arms never sum to either span. Do not apply the single-run checks there.
  const multiAxis =
    overallLength.value.length >= 2 &&
    page.items.some((it) =>
      /plus\s*formation|cross\s*formation|four\s*arms?/i.test(it.text),
    );

  const warnings = generateWarnings({
    sections: sections.value,
    declaredSectionCount: sectionsCount.value,
    qty: qty.value,
    areaTotal,
    overallLength: overallLength.value.length > 0 ? overallLength.value[0]! : null,
    endCapSize: endCap.value,
    isRing: ring,
    drawingNo,
    emptyFields,
    multiAxis,
  });

  return {
    drawingNo,
    job: jobCard.value || undefined,
    productCode: productCodeValue,
    rev: rev.value || (revisionTable.value.length > 0 ? revisionTable.value[revisionTable.value.length - 1]?.rev || '' : ''),
    productName: productName.value,
    type: type.value || areas.locations?.find((l) => l.type)?.type || '',
    leadCode: leadCode.value,
    client: client.value,
    date: date.value,
    qty: qty.value ?? 0,
    declaredSectionCount: sectionsCount.value,
    sectionsCount: sectionsCount.value,
    sections: sections.value,
    areas: areas.value,
    locations: areas.locations || [],
    height: height.value,
    overallLengths: overallLength.value,
    rcpLengths: rcpLength.value,
    endCapSize: endCap.value,
    isRing: ring,
    sectionsAreArcLengths: sectionsAreArcLengths || undefined,
    diameter: ring ? extractCircleDiameter(page, productCode.value) : null,
    amendmentNote: latestAmendment,
    revisionHistory: revisionTable.value,
    warnings,
    fieldConfidence,
    pageNumbers: [page.pageNumber],
    merged: false,
    driverSpec: driverSpec.value || undefined,
    suspensionCallout: suspensionCallout.value || undefined,
  };
}
