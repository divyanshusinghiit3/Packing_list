/**
 * PDF text extraction utility using pdfjs-dist.
 * Delegates to the position-based parser engine in /src/parser.
 */

import { parsePdf } from '../parser/parse-pdf';
import type { ParsedDrawing, PageAuditEntry } from '../parser/parse-pdf';
import type * as PdfJs from 'pdfjs-dist';

/**
 * pdf.js is a large dependency (~1 MB) that is only needed once the user
 * actually opens a PDF. Load it on demand so the app shell starts fast.
 */
let pdfjsPromise: Promise<typeof PdfJs> | null = null;

function loadPdfJs(): Promise<typeof PdfJs> {
  if (!pdfjsPromise) {
    pdfjsPromise = import('pdfjs-dist').then((pdfjsLib) => {
      if (typeof window !== 'undefined' && 'Worker' in window) {
        try {
          pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
            'pdfjs-dist/build/pdf.worker.min.mjs',
            import.meta.url,
          ).toString();
        } catch {
          // Fallback: worker runs on main thread
          pdfjsLib.GlobalWorkerOptions.workerSrc = '';
        }
      }
      return pdfjsLib;
    });
  }
  return pdfjsPromise;
}

export interface ExtractResult {
  parsedDrawings: ParsedDrawing[];
  totalPages: number;
  drawingPagesCount: number;
  skippedPagesCount: number;
  pageAudit: PageAuditEntry[];
  jobInfo: { client: string; leadCode: string; jobCard?: string };
  errors: string[];
}

/**
 * Extract and parse drawing data from an ArrayBuffer or File using the position-based engine
 */
export async function extractDrawingsFromPdf(
  data: ArrayBuffer | Uint8Array,
  onProgress?: (current: number, total: number) => void,
): Promise<ExtractResult> {
  let pdf: PdfJs.PDFDocumentProxy;
  try {
    const pdfjsLib = await loadPdfJs();
    const loadingTask = pdfjsLib.getDocument({
      data,
      useSystemFonts: true,
    });
    pdf = await loadingTask.promise;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Failed to read PDF file: ${msg}. Make sure this is a valid PDF.`);
  }

  const result = await parsePdf(pdf, onProgress);
  const drawingPagesCount = result.pageAudit.filter(
    (p) => p.pageType === 'drawing' || p.pageType === 'rcp',
  ).length;
  const skippedPagesCount = result.pageAudit.filter(
    (p) => p.pageType !== 'drawing' && p.pageType !== 'rcp',
  ).length;

  if (result.drawings.length === 0) {
    throw new Error(
      `No production drawing pages found in this PDF (${result.totalPages} page${result.totalPages === 1 ? '' : 's'} inspected).`,
    );
  }

  return {
    parsedDrawings: result.drawings,
    totalPages: result.totalPages,
    drawingPagesCount,
    skippedPagesCount,
    pageAudit: result.pageAudit,
    jobInfo: result.jobInfo,
    errors: result.errors,
  };
}
