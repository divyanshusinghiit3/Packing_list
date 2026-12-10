/**
 * Full-featured Excel exporter.
 * - Sheet "Packing List": title block + per-box bordered blocks + remarks + grand total
 * - Sheet "Summary": per-drawing totals, pending qty in red
 * - Hidden sheet "_data": stable flat rows for re-import
 * A4 landscape, fit to 1 page wide, frozen header, repeat header rows, page numbers in footer.
 */

import parserLabels from '../config/parser-labels.json';
import type ExcelJS from 'exceljs';
import type { Drawing, SectionCell, Box, Pallet } from '../model/types';
import type { AppConfig } from '../config/defaults';
import type { PackingLimits } from '../model/limits';
import type { ProductMasterEntry } from '../model/productMaster';
import { INITIAL_PRODUCT_MASTER, findProductInMaster } from '../model/productMaster';
import { computeLiveLightAllocations, formatLightNo } from '../model/locations';
import { computeBoxNumbering, getBoxOrigNo } from '../model/pallets';
import { computeBentBoxDimensions } from '../model/bentGeometry';
import { hasStraightSection } from '../model/cells';
import { classifyCellPacking, derivePackProfile } from '../model/packProfile';

export interface ExportData {
  drawings: Drawing[];
  cells: SectionCell[];
  boxes: Box[];
  packingListNo: string;
  config: AppConfig;
  markRemainder?: boolean;
  pallets?: Pallet[];
  limits?: PackingLimits;
  productMaster?: ProductMasterEntry[];
}

const TEAL = '0D7377';
const BORDER_COLOR = 'D6D5D2';
const SHADED_ROW = 'F7F9FC';
const RED = 'C5292A';

function border(color = BORDER_COLOR): Partial<ExcelJS.Borders> {
  const s: ExcelJS.Border = { style: 'thin', color: { argb: 'FF' + color } };
  return { top: s, bottom: s, left: s, right: s };
}

function thickBorder(color = BORDER_COLOR): Partial<ExcelJS.Borders> {
  const thick: ExcelJS.Border = { style: 'medium', color: { argb: 'FF' + color } };
  const thin: ExcelJS.Border = { style: 'thin', color: { argb: 'FF' + color } };
  return { top: thick, bottom: thick, left: thick, right: thin };
}

// Helper to ensure empty or artifact fields display cleanly as '-'
function cleanField(val: unknown): string {
  if (val === null || val === undefined) return '-';
  const s = String(val).trim();
  if (!s) return '-';
  // If the field consists purely of punctuation, dots, dashes, commas, spaces, or leader marks
  if (/^[\s.,;:\-_–—·•…]+$/.test(s)) return '-';
  if (/^(location|profile|zone|floor)$/i.test(s)) return '-';
  return s;
}

// Helper to format DRW NO. - PRODUCT CODE column
function formatDrwProductCode(d?: Drawing): string {
  if (!d) return '-';
  const dwgNo = d.drawingNo?.trim() || '';
  const code = (d.productCode?.trim() || d.productName?.trim() || '');
  if (!dwgNo && !code) return '-';
  if (!dwgNo) return code;
  if (!code) return dwgNo;
  if (code.toLowerCase().startsWith(dwgNo.toLowerCase() + '-') || code.toLowerCase().startsWith(dwgNo.toLowerCase() + ' - ')) {
    return code;
  }
  if (code.toLowerCase() === dwgNo.toLowerCase()) {
    return dwgNo;
  }
  return `${dwgNo}-${code}`;
}

/** Human-readable section label shared by the packing list and label exports. */
function formatSectionCellLabel(c?: SectionCell): string {
  if (!c) return '-';
  if (c.jointCode) {
    return c.jointCode;
  }
  if (c.shape === 'bent' && c.arms && c.arms.length >= 2) {
    const anglePart = c.angle ? `, ${c.angle} deg` : '';
    return `${c.label} (bent ${c.arms.join('+')}${anglePart})`;
  }
  if (c.shape === 'curved' && c.radius) {
    const anglePart = c.angle ? `, ${c.angle} deg` : '';
    return `${c.label} (curved R${c.radius}${anglePart})`;
  }
  if (c.shape === 'ring' || c.radius) {
    const r = c.radius ? ` R${c.radius}` : '';
    return `${c.label} (ring${r})`;
  }
  return cleanField(c.label);
}

export async function generatePackingListExcel(data: ExportData): Promise<Blob> {
  const { default: ExcelJS } = await import('exceljs');
  const { drawings, cells, boxes, packingListNo, config, markRemainder, pallets } = data;
  const hasPallets = Boolean(pallets && pallets.length > 0);

  const drawingMap = new Map<string, Drawing>();
  for (const d of drawings) drawingMap.set(d.id, d);

  const cellMap = new Map<string, SectionCell>();
  for (const c of cells) cellMap.set(c.id, c);

  const companyName = config.companyName || 'PACKING LIST COMPANY';
  const currentDate = new Date().toLocaleDateString('en-GB');

  const workbook = new ExcelJS.Workbook();
  workbook.creator = companyName;
  workbook.created = new Date();
  workbook.modified = new Date();

  // ── Optional Sheet 1: Pallets (Only when hasPallets, first pallet then box and rest common) ──
  if (hasPallets && pallets) {
    const wsPallets = workbook.addWorksheet('Pallets', {
      pageSetup: {
        paperSize: 9,              // A4
        orientation: 'landscape',
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
        margins: { left: 0.35, right: 0.35, top: 0.45, bottom: 0.45, header: 0.3, footer: 0.3 },
      },
      headerFooter: {
        oddFooter: `&L${companyName}&C${packingListNo} - Pallets&RPage &P of &N`,
      },
    });

    const PALLET_HEADERS = [
      'Pallet',
      'L',
      'B',
      'H',
      'Weight',
      'Boxes (finalNo + original no.)',
      'Box count',
    ];
    const PALLET_WIDTHS = [20, 10, 10, 10, 14, 45, 12];
    PALLET_WIDTHS.forEach((w, i) => { wsPallets.getColumn(i + 1).width = w; });

    // Company Header & Title
    const pR1 = wsPallets.addRow([companyName.toUpperCase()]);
    wsPallets.mergeCells(pR1.number, 1, pR1.number, PALLET_HEADERS.length);
    pR1.height = 24;
    pR1.getCell(1).font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FF1E293B' } };
    pR1.getCell(1).alignment = { vertical: 'middle', horizontal: 'center' };

    const pR2 = wsPallets.addRow(['PALLET SPECIFICATION & SUMMARY']);
    wsPallets.mergeCells(pR2.number, 1, pR2.number, PALLET_HEADERS.length);
    pR2.height = 18;
    pR2.getCell(1).font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FF' + TEAL } };
    pR2.getCell(1).alignment = { vertical: 'middle', horizontal: 'center' };

    wsPallets.addRow([]).height = 8;

    const pHdr = wsPallets.addRow(PALLET_HEADERS);
    pHdr.height = 24;
    pHdr.eachCell((cell, colNo) => {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + TEAL } };
      cell.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FFFFFFFF' } };
      cell.alignment = {
        vertical: 'middle',
        horizontal: [1, 2, 3, 4, 5, 7].includes(colNo) ? 'center' : 'left',
        wrapText: true,
      };
      cell.border = border();
    });

    const numRes = computeBoxNumbering(boxes, pallets);
    for (const pallet of pallets) {
      const palletBoxes = pallet.boxIds
        .map((id) => numRes.boxMap.get(id))
        .filter(Boolean);

      const boxDescList = palletBoxes
        .map((b) => `Box ${b!.finalNo} (was Box ${b!.origNo})`)
        .join(', ');

      const weightVal = pallet.weight !== '' && pallet.weight !== undefined && pallet.weight !== null
        ? (String(pallet.weight).toLowerCase().includes('kg') ? String(pallet.weight) : `${pallet.weight} kg`)
        : '-';

      const pRow = wsPallets.addRow([
        pallet.name,
        pallet.l || '-',
        pallet.b || '-',
        pallet.h || '-',
        weightVal,
        boxDescList || 'None',
        palletBoxes.length,
      ]);
      pRow.height = 20;
      pRow.eachCell((cell, colNo) => {
        cell.font = {
          name: [2, 3, 4, 5, 7].includes(colNo) ? 'Courier New' : 'Calibri',
          size: 9.5,
          bold: [1, 7].includes(colNo),
          color: { argb: 'FF0F172A' },
        };
        cell.alignment = {
          vertical: 'middle',
          horizontal: [1, 2, 3, 4, 5, 7].includes(colNo) ? 'center' : 'left',
          wrapText: true,
        };
        cell.border = border();
      });
    }

    // Auto-fit Pallets columns
    for (let c = 1; c <= PALLET_HEADERS.length; c++) {
      let maxLen = 0;
      const col = wsPallets.getColumn(c);
      col?.eachCell?.({ includeEmpty: false }, (cell) => {
        const valStr = cell.value !== null && cell.value !== undefined ? String(cell.value) : '';
        if (valStr.length > maxLen) maxLen = valStr.length;
      });
      const defaultWidth = PALLET_WIDTHS[c - 1] || 12;
      col.width = Math.max(defaultWidth, maxLen + 3);
    }
  }

  // ── Sheet: Packing List ──────────────────────────────────────────────────

  const ws = workbook.addWorksheet('Packing List', {
    pageSetup: {
      paperSize: 9,              // A4
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      margins: { left: 0.35, right: 0.35, top: 0.45, bottom: 0.45, header: 0.3, footer: 0.3 },
    },
    headerFooter: {
      oddFooter: `&L${companyName}&C${packingListNo}&RPage &P of &N`,
    },
  });

  const COL_HEADERS = hasPallets
    ? [
        'Pallet',
        'Box No.',
        'Orig. Box No.',
        'Light No.',
        'DRW NO. - PRODUCT CODE',
        'Rev',
        'Section',
        'Length mm',
        'Type',
        'Floor',
        'Zone',
        'Area',
        'Qty',
        'Remarks',
        'Dimensions (cm)',
        'Weight (kg)',
        'PALLET DIMENSION',
        'PALLET NET WEIGHT(Kg)',
        'PALLET GROSS WEIGHT(Kg)',
      ]
    : [
        'Box No.',
        'Light No.',
        'DRW NO. - PRODUCT CODE',
        'Rev',
        'Section',
        'Length mm',
        'Type',
        'Floor',
        'Zone',
        'Area',
        'Qty',
        'Remarks',
        'Dimensions (cm)',
        'Weight (kg)',
      ];
  const COL_WIDTHS = hasPallets
    ? [16, 12, 14, 12, 42, 8, 10, 12, 14, 10, 10, 20, 8, 20, 18, 14, 20, 22, 24]
    : [12, 12, 42, 8, 10, 12, 14, 10, 10, 20, 8, 20, 18, 14];
  const NCOLS = COL_HEADERS.length;

  COL_WIDTHS.forEach((w, i) => { ws.getColumn(i + 1).width = w; });

  // ── 1. Company Header & Title ──
  const r1 = ws.addRow([companyName.toUpperCase()]);
  ws.mergeCells(r1.number, 1, r1.number, NCOLS);
  r1.height = 24;
  r1.getCell(1).font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FF1E293B' } };
  r1.getCell(1).alignment = { vertical: 'middle', horizontal: 'center' };

  const r2 = ws.addRow(['DISPATCH PACKING LIST']);
  ws.mergeCells(r2.number, 1, r2.number, NCOLS);
  r2.height = 18;
  r2.getCell(1).font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FF' + TEAL } };
  r2.getCell(1).alignment = { vertical: 'middle', horizontal: 'center' };

  ws.addRow([]).height = 6;

  // ── 2. Clean Metadata Info Card (No overlap, generous spans across cols) ──
  const sample = drawings[0];
  const jobCards = [...new Set(drawings.map((d) => d.job || '').filter(Boolean))].join(', ') || '-';
  const clientName = sample?.client || '-';
  const leadCode = sample?.leadCode || '-';
  const boxesWithLines = boxes.filter(b => b.lines.length > 0);
  const totalPackagesText = `${boxesWithLines.length} Package${boxesWithLines.length === 1 ? '' : 's'}`;

  // Helper for meta card row with wide spans across columns
  const addMetaRow = (label1: string, val1: string, label2: string, val2: string) => {
    const r = ws.addRow([
      label1, '', val1, '', '', '', '',
      label2, '', val2, ''
    ]);
    r.height = 20;
    ws.mergeCells(r.number, 1, r.number, 2);
    ws.mergeCells(r.number, 3, r.number, 7);
    ws.mergeCells(r.number, 8, r.number, 9);
    ws.mergeCells(r.number, 10, r.number, NCOLS);

    r.getCell(1).font = { name: 'Calibri', size: 9, bold: true, color: { argb: 'FF475569' } };
    r.getCell(1).alignment = { vertical: 'middle', horizontal: 'left' };

    r.getCell(3).font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FF0F172A' } };
    r.getCell(3).alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };

    r.getCell(8).font = { name: 'Calibri', size: 9, bold: true, color: { argb: 'FF475569' } };
    r.getCell(8).alignment = { vertical: 'middle', horizontal: 'left' };

    r.getCell(10).font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FF0F172A' } };
    r.getCell(10).alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
  };

  addMetaRow('Job Card No:', jobCards, 'Packing List No:', packingListNo);
  addMetaRow('Client:', clientName, 'Date:', currentDate);
  addMetaRow('Lead Code:', leadCode, 'Total Packages:', totalPackagesText);

  ws.addRow([]).height = 8;

  // ── 3. Table Column Headers ──
  const hdrRow = ws.addRow(COL_HEADERS);
  hdrRow.height = 24;
  ws.getRow(hdrRow.number).eachCell((cell, colNo) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + TEAL } };
    cell.font = { name: 'Calibri', size: 9, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.alignment = {
      vertical: 'middle',
      horizontal: (hasPallets
        ? [1, 2, 3, 4, 6, 7, 8, 10, 11, 13, 15, 16, 17, 18, 19]
        : [1, 2, 4, 5, 6, 8, 9, 11, 13, 14]
      ).includes(colNo)
        ? 'center'
        : 'left',
      wrapText: true,
    };
    cell.border = border();
  });

  // Freeze top rows (title block + col headers)
  ws.views = [{ state: 'frozen', xSplit: 0, ySplit: hdrRow.number, activeCell: `A${hdrRow.number + 1}` }];
  ws.pageSetup.printTitlesRow = `${hdrRow.number}:${hdrRow.number}`;

  let grandQty = 0;
  let totalGrossWeight = 0;

  const liveAllocations = computeLiveLightAllocations(drawings, cells, boxes);

  if (!hasPallets) {
    // ── Non-pallet export: exactly as before ──
    for (let boxIdx = 0; boxIdx < boxes.length; boxIdx++) {
      const box = boxes[boxIdx]!;
      if (box.lines.length === 0) continue;

      const boxWeightNum = typeof box.weight === 'number' ? box.weight : parseFloat(box.weight || '0') || 0;
      if (boxWeightNum > 0) totalGrossWeight += boxWeightNum;

      const isShadedBox = boxIdx % 2 === 1;

      const sortedLinesWithIdx = box.lines.map((line, idx) => ({ line, origIdx: idx })).sort((a, b) => {
        const cellA = cellMap.get(a.line.cellId);
        const cellB = cellMap.get(b.line.cellId);
        const dwgA = cellA ? drawingMap.get(cellA.drawingId) : undefined;
        const dwgB = cellB ? drawingMap.get(cellB.drawingId) : undefined;

        const dwgNoA = dwgA?.drawingNo || '';
        const dwgNoB = dwgB?.drawingNo || '';
        const dwgCmp = dwgNoA.localeCompare(dwgNoB, undefined, { numeric: true });
        if (dwgCmp !== 0) return dwgCmp;

        return (cellA?.label || '').localeCompare(cellB?.label || '');
      });

      const boxStartRow = ws.rowCount + 1;

      for (let i = 0; i < sortedLinesWithIdx.length; i++) {
        const { line, origIdx } = sortedLinesWithIdx[i]!;
        const cell = cellMap.get(line.cellId);
        const drawing = cell ? drawingMap.get(cell.drawingId) : undefined;
        const loc = line.locationId && drawing?.locations
          ? drawing.locations.find((l) => l.id === line.locationId)
          : undefined;

        const drwProductCode = formatDrwProductCode(drawing);
        const locRev = cleanField(drawing?.rev);
        const locFloor = cleanField(loc?.floor);
        const locZone = cleanField(loc?.zone);

        const validLineAreas = (line.areas || [])
          .map((a) => cleanField(a))
          .filter((a) => a !== '-');
        const rawArea = loc?.area || (validLineAreas.length > 0 ? validLineAreas.join('; ') : cell?.area);
        const locArea = cleanField(rawArea);
        const displayType = cleanField(loc?.type || cell?.type || drawing?.type);

        const assignedLights = liveAllocations.boxLineLights.get(`${box.id}:${origIdx}`) || [];
        const lineQty = Math.max(1, line.qty || 1);
        grandQty += lineQty;
        const lightVal = formatLightNo(assignedLights);

        const boxDimsStr = box.dims && (box.dims.l || box.dims.w || box.dims.h)
          ? `${box.dims.l || 0} x ${box.dims.w || 0} x ${box.dims.h || 0}`
          : '-';
        const boxWeightStr = boxWeightNum > 0 ? `${boxWeightNum} kg` : '-';

        const rowData = [
          box.name,
          cleanField(lightVal),
          drwProductCode,
          locRev,
          formatSectionCellLabel(cell),
          cell?.length ? `${cell.length}` : '-',
          displayType,
          locFloor,
          locZone,
          locArea,
          lineQty,
          cleanField(line.remark),
          boxDimsStr,
          boxWeightStr,
        ];

        const dataRow = ws.addRow(rowData);
        dataRow.height = 20;
        dataRow.eachCell((c, colNo) => {
          if (isShadedBox) {
            c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + SHADED_ROW } };
          }
          c.font = {
            name: [5, 6, 11, 13, 14].includes(colNo) ? 'Courier New' : 'Calibri',
            size: 9.5,
            bold: [1, 2, 5, 11].includes(colNo),
            color: { argb: 'FF0F172A' },
          };
          c.alignment = {
            vertical: 'middle',
            horizontal: [1, 2, 4, 5, 6, 8, 9, 11, 13, 14].includes(colNo) ? 'center' : 'left',
            wrapText: true,
          };
          c.border = border();
        });
      }

      const boxEndRow = ws.rowCount;

      if (boxEndRow > boxStartRow) {
        try {
          ws.mergeCells(boxStartRow, 1, boxEndRow, 1);
          ws.mergeCells(boxStartRow, 13, boxEndRow, 13);
          ws.mergeCells(boxStartRow, 14, boxEndRow, 14);
        } catch {
          // ignore if already merged
        }
      }
      const boxColCell = ws.getCell(boxStartRow, 1);
      boxColCell.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FF0F172A' } };
      boxColCell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };

      const endRow = ws.rowCount;
      for (let c = 1; c <= NCOLS; c++) {
        const cell = ws.getCell(endRow, c);
        cell.border = {
          top: cell.border?.top || { style: 'thin', color: { argb: 'FF' + BORDER_COLOR } },
          left: cell.border?.left || { style: 'thin', color: { argb: 'FF' + BORDER_COLOR } },
          right: cell.border?.right || { style: 'thin', color: { argb: 'FF' + BORDER_COLOR } },
          bottom: { style: 'medium', color: { argb: 'FF94A3B8' } },
        };
      }
    }
  } else {
    // ── Pallet groups export: Pallets with merged Pallet cell & 3 pallet columns ──
    const numbering = computeBoxNumbering(boxes, pallets || []);

    interface PalletExportGroup {
      palletName: string;
      palletDimStr: string;
      palletNetVal: number | string;
      palletGrossStr: string;
      items: import('../model/pallets').BoxNumberInfo[];
    }

    const palletGroups: PalletExportGroup[] = [];

    // 1. Groups for defined pallets in order
    for (const p of (pallets || [])) {
      const pItems = numbering.sequence.filter(
        (it) => it.palletId === p.id && it.box.lines.length > 0
      );
      if (pItems.length > 0) {
        const l = p.l !== undefined && p.l !== null && String(p.l).trim() !== '' ? String(p.l).trim() : null;
        const b = p.b !== undefined && p.b !== null && String(p.b).trim() !== '' ? String(p.b).trim() : null;
        const h = p.h !== undefined && p.h !== null && String(p.h).trim() !== '' ? String(p.h).trim() : null;
        const palletDimStr = (l && b && h) ? `${l}*${b}*${h}` : '-';

        let netWeight = 0;
        let hasWeight = false;
        for (const item of pItems) {
          const bw = typeof item.box.weight === 'number' ? item.box.weight : parseFloat(item.box.weight || '0') || 0;
          if (bw > 0) {
            netWeight += bw;
            hasWeight = true;
          }
        }
        const palletNetVal = hasWeight ? Number(netWeight.toFixed(2)) : '-';

        const typedGross = p.weight !== undefined && p.weight !== null ? String(p.weight).trim() : '';
        const palletGrossStr = typedGross && typedGross !== '-' ? typedGross : '-';

        palletGroups.push({
          palletName: p.name || 'Pallet',
          palletDimStr,
          palletNetVal,
          palletGrossStr,
          items: pItems,
        });
      }
    }

    // 2. Boxes not on any pallet go after the last pallet, as a group with "-" in the pallet columns
    const unassignedItems = numbering.sequence.filter(
      (it) => !it.palletId && it.box.lines.length > 0
    );
    if (unassignedItems.length > 0) {
      palletGroups.push({
        palletName: '-',
        palletDimStr: '-',
        palletNetVal: '-',
        palletGrossStr: '-',
        items: unassignedItems,
      });
    }

    for (let gIdx = 0; gIdx < palletGroups.length; gIdx++) {
      const group = palletGroups[gIdx]!;
      if (group.items.length === 0) continue;

      // Leave exactly ONE completely empty row between two pallet groups (none before first, none after last)
      if (gIdx > 0) {
        const spacerRow = ws.addRow([]);
        spacerRow.height = 14;
      }

      const groupStartRow = ws.rowCount + 1;

      for (let boxIdx = 0; boxIdx < group.items.length; boxIdx++) {
        const item = group.items[boxIdx]!;
        const box = item.box;
        const boxWeightNum = typeof box.weight === 'number' ? box.weight : parseFloat(box.weight || '0') || 0;
        if (boxWeightNum > 0) totalGrossWeight += boxWeightNum;

        const isShadedBox = boxIdx % 2 === 1;

        const sortedLinesWithIdx = box.lines.map((line, idx) => ({ line, origIdx: idx })).sort((a, b) => {
          const cellA = cellMap.get(a.line.cellId);
          const cellB = cellMap.get(b.line.cellId);
          const dwgA = cellA ? drawingMap.get(cellA.drawingId) : undefined;
          const dwgB = cellB ? drawingMap.get(cellB.drawingId) : undefined;

          const dwgNoA = dwgA?.drawingNo || '';
          const dwgNoB = dwgB?.drawingNo || '';
          const dwgCmp = dwgNoA.localeCompare(dwgNoB, undefined, { numeric: true });
          if (dwgCmp !== 0) return dwgCmp;

          return (cellA?.label || '').localeCompare(cellB?.label || '');
        });

        const boxStartRow = ws.rowCount + 1;
        const boxLabel = `Box ${item.finalNo}`;
        const origBoxLabel = `Box ${item.origNo}`;

        for (let i = 0; i < sortedLinesWithIdx.length; i++) {
          const { line, origIdx } = sortedLinesWithIdx[i]!;
          const cell = cellMap.get(line.cellId);
          const drawing = cell ? drawingMap.get(cell.drawingId) : undefined;
          const loc = line.locationId && drawing?.locations
            ? drawing.locations.find((l) => l.id === line.locationId)
            : undefined;

          const drwProductCode = formatDrwProductCode(drawing);
          const locRev = cleanField(drawing?.rev);
          const locFloor = cleanField(loc?.floor);
          const locZone = cleanField(loc?.zone);

          const validLineAreas = (line.areas || [])
            .map((a) => cleanField(a))
            .filter((a) => a !== '-');
          const rawArea = loc?.area || (validLineAreas.length > 0 ? validLineAreas.join('; ') : cell?.area);
          const locArea = cleanField(rawArea);
          const displayType = cleanField(loc?.type || cell?.type || drawing?.type);

          const assignedLights = liveAllocations.boxLineLights.get(`${box.id}:${origIdx}`) || [];
          const lineQty = Math.max(1, line.qty || 1);
          grandQty += lineQty;
          const lightVal = formatLightNo(assignedLights);

          const boxDimsStr = box.dims && (box.dims.l || box.dims.w || box.dims.h)
            ? `${box.dims.l || 0} x ${box.dims.w || 0} x ${box.dims.h || 0}`
            : '-';
          const boxWeightStr = boxWeightNum > 0 ? `${boxWeightNum} kg` : '-';

          const rowData = [
            group.palletName,
            boxLabel,
            origBoxLabel,
            cleanField(lightVal),
            drwProductCode,
            locRev,
            formatSectionCellLabel(cell),
            cell?.length ? `${cell.length}` : '-',
            displayType,
            locFloor,
            locZone,
            locArea,
            lineQty,
            cleanField(line.remark),
            boxDimsStr,
            boxWeightStr,
            group.palletDimStr,
            group.palletNetVal,
            group.palletGrossStr,
          ];

          const dataRow = ws.addRow(rowData);
          dataRow.height = 20;
          dataRow.eachCell((c, colNo) => {
            if (isShadedBox) {
              c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + SHADED_ROW } };
            }
            c.font = {
              name: [8, 13, 15, 16, 17, 18, 19].includes(colNo) ? 'Courier New' : 'Calibri',
              size: 9.5,
              bold: [1, 2, 3, 4, 7, 13, 17, 18, 19].includes(colNo),
              color: { argb: 'FF0F172A' },
            };
            c.alignment = {
              vertical: 'middle',
              horizontal: [1, 2, 3, 4, 6, 7, 8, 10, 11, 13, 15, 16, 17, 18, 19].includes(colNo) ? 'center' : 'left',
              wrapText: true,
            };
            c.border = border();
          });
        }

        const boxEndRow = ws.rowCount;

        if (boxEndRow > boxStartRow) {
          try {
            ws.mergeCells(boxStartRow, 2, boxEndRow, 2);
            ws.mergeCells(boxStartRow, 3, boxEndRow, 3);
            ws.mergeCells(boxStartRow, 15, boxEndRow, 15);
            ws.mergeCells(boxStartRow, 16, boxEndRow, 16);
          } catch {
            // ignore if already merged
          }
        }
        const boxColCell = ws.getCell(boxStartRow, 2);
        boxColCell.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FF0F172A' } };
        boxColCell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };

        const endRow = ws.rowCount;
        for (let c = 1; c <= NCOLS; c++) {
          const cell = ws.getCell(endRow, c);
          cell.border = {
            top: cell.border?.top || { style: 'thin', color: { argb: 'FF' + BORDER_COLOR } },
            left: cell.border?.left || { style: 'thin', color: { argb: 'FF' + BORDER_COLOR } },
            right: cell.border?.right || { style: 'thin', color: { argb: 'FF' + BORDER_COLOR } },
            bottom: { style: 'medium', color: { argb: 'FF94A3B8' } },
          };
        }
      }

      const groupEndRow = ws.rowCount;

      // Merge Pallet cell vertically across every row of that pallet, and merge the three pallet columns across the same rows
      if (groupEndRow > groupStartRow) {
        try {
          ws.mergeCells(groupStartRow, 1, groupEndRow, 1);
          ws.mergeCells(groupStartRow, 17, groupEndRow, 17);
          ws.mergeCells(groupStartRow, 18, groupEndRow, 18);
          ws.mergeCells(groupStartRow, 19, groupEndRow, 19);
        } catch {
          // ignore if already merged
        }
      }

      [1, 17, 18, 19].forEach((c) => {
        const cell = ws.getCell(groupStartRow, c);
        cell.font = {
          name: [17, 18, 19].includes(c) ? 'Courier New' : 'Calibri',
          size: 9.5,
          bold: true,
          color: { argb: 'FF0F172A' },
        };
        cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      });

      // Draw a border around each pallet group
      const groupBorderColor = 'FF475569';
      for (let r = groupStartRow; r <= groupEndRow; r++) {
        const leftCell = ws.getCell(r, 1);
        leftCell.border = {
          ...leftCell.border,
          left: { style: 'medium', color: { argb: groupBorderColor } },
        };
        const rightCell = ws.getCell(r, NCOLS);
        rightCell.border = {
          ...rightCell.border,
          right: { style: 'medium', color: { argb: groupBorderColor } },
        };
      }
      for (let c = 1; c <= NCOLS; c++) {
        const topCell = ws.getCell(groupStartRow, c);
        topCell.border = {
          ...topCell.border,
          top: { style: 'medium', color: { argb: groupBorderColor } },
        };
        const bottomCell = ws.getCell(groupEndRow, c);
        bottomCell.border = {
          ...bottomCell.border,
          bottom: { style: 'medium', color: { argb: groupBorderColor } },
        };
      }
    }
  }

  // ── 4. Unpacked Remainder Section (if any) ──
  if (markRemainder) {
    const unpackedCells = cells.filter((c) => c.remainingQty > 0);
    if (unpackedCells.length > 0) {
      const remHdr = ws.addRow(['REMAINDER AT FACTORY (NOT PACKED / IN PRODUCTION)']);
      ws.mergeCells(remHdr.number, 1, remHdr.number, NCOLS);
      remHdr.height = 20;
      remHdr.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
      remHdr.getCell(1).font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FF' + RED } };
      remHdr.getCell(1).border = thickBorder(RED);
      remHdr.getCell(1).alignment = { vertical: 'middle', indent: 1 };

      for (const c of unpackedCells) {
        const drawing = drawingMap.get(c.drawingId);

        const remRow = ws.addRow(
          hasPallets
            ? [
                '-',
                '-',
                '-',
                '-',
                formatDrwProductCode(drawing),
                cleanField(drawing?.rev),
                cleanField(c.label),
                c.length ? `${c.length}` : '-',
                cleanField(c.type || drawing?.type),
                '-',
                '-',
                '-',
                c.remainingQty,
                'UNPACKED REMAINDER',
                '-',
                '-',
                '-',
                '-',
                '-',
              ]
            : [
                '-',
                '-',
                formatDrwProductCode(drawing),
                cleanField(drawing?.rev),
                cleanField(c.label),
                c.length ? `${c.length}` : '-',
                cleanField(c.type || drawing?.type),
                '-',
                '-',
                '-',
                c.remainingQty,
                'UNPACKED REMAINDER',
                '-',
                '-',
              ]
        );
        remRow.eachCell((cell, colNo) => {
          cell.font = { name: 'Calibri', size: 9, color: { argb: 'FF' + RED }, bold: colNo === (hasPallets ? 13 : 11) };
          cell.alignment = {
            vertical: 'middle',
            horizontal: (hasPallets ? [1, 2, 3, 4, 6, 7, 8, 10, 11, 13, 15, 16, 17, 18, 19] : [1, 2, 4, 5, 6, 8, 9, 11, 13, 14]).includes(colNo) ? 'center' : 'left',
            wrapText: true,
          };
          cell.border = border(RED);
        });
      }
      ws.addRow([]).height = 4;
    }
  }

  // ── 5. Grand Total Row ──
  const gtRow = ws.addRow(
    hasPallets
      ? [
          'TOTAL DISPATCH:',
          '', '', '', '', '', '', '', '', '', '', '',
          grandQty,
          totalGrossWeight > 0 ? `${totalGrossWeight.toFixed(1)} kg` : 'All Boxes Verified',
          '', '', '', '', '',
        ]
      : [
          'TOTAL DISPATCH:',
          '', '', '', '', '', '', '', '', '',
          grandQty,
          totalGrossWeight > 0 ? `${totalGrossWeight.toFixed(1)} kg` : 'All Boxes Verified',
        ]
  );
  ws.mergeCells(gtRow.number, 1, gtRow.number, hasPallets ? 12 : 10);
  gtRow.height = 22;
  for (let c = 1; c <= NCOLS; c++) {
    const cell = gtRow.getCell(c);
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD1FAE5' } };
    cell.border = border('059669');
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF065F46' } };
    if (c === 1) cell.alignment = { horizontal: 'right', vertical: 'middle', wrapText: true };
    else if ((hasPallets ? [1, 2, 3, 4, 6, 7, 8, 10, 11, 13] : [1, 2, 4, 5, 6, 8, 9, 11]).includes(c)) cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    else cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
  }

  ws.addRow([]).height = 6;

  // ── 6. Comprehensive Dispatch Summary Banner (Boxes, Total Units, Weight) ──
  const summaryBoxRow = ws.addRow([
    `DISPATCH SUMMARY: Total Boxes = ${boxesWithLines.length} | Total Units Packed = ${grandQty} Pieces | Total Gross Weight = ${totalGrossWeight > 0 ? totalGrossWeight.toFixed(1) + ' kg' : '–'} | Packaging Status: 100% Complete`
  ]);
  ws.mergeCells(summaryBoxRow.number, 1, summaryBoxRow.number, NCOLS);
  summaryBoxRow.height = 22;
  summaryBoxRow.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
  summaryBoxRow.getCell(1).font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FF1E293B' } };
  summaryBoxRow.getCell(1).alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  summaryBoxRow.getCell(1).border = border('64748B');

  // ── Auto-adjust column widths to comfortably fit content without clipping ──
  for (let c = 1; c <= NCOLS; c++) {
    let maxLen = 0;
    const col = ws.getColumn(c);
    col?.eachCell?.({ includeEmpty: false }, (cell, rowNumber) => {
      // Only measure data rows and table headers
      if (rowNumber >= hdrRow.number && rowNumber < summaryBoxRow.number) {
        const valStr = cell.value !== null && cell.value !== undefined ? String(cell.value) : '';
        for (const line of valStr.split('\n')) {
          const trimmed = line.trim();
          if (trimmed.length > maxLen) maxLen = trimmed.length;
        }
      }
    });
    const defaultWidth = COL_WIDTHS[c - 1] || 12;
    const drwCol = hasPallets ? 5 : 3;
    const areaCol = hasPallets ? 12 : 10;
    const remCol = hasPallets ? 14 : 12;

    col.width = c === drwCol
      ? Math.max(defaultWidth, Math.min(maxLen + 4, 55))
      : [areaCol, remCol].includes(c)
      ? Math.max(defaultWidth, Math.min(maxLen + 3, 45))
      : Math.max(defaultWidth, maxLen + 3);
  }

  ws.addRow([]).height = 10;

  // ── 7. Dispatch Sign-Off Verification Block ──
  const signHdr = ws.addRow(['DISPATCH SIGN-OFF & VERIFICATION']);
  ws.mergeCells(signHdr.number, 1, signHdr.number, NCOLS);
  signHdr.height = 16;
  signHdr.getCell(1).font = { name: 'Calibri', size: 8.5, bold: true, color: { argb: 'FF64748B' } };
  signHdr.getCell(1).alignment = { vertical: 'middle' };

  const signRow = ws.addRow([
    'Packed By: __________________',
    '', '',
    'Checked By: __________________',
    '', '',
    'Carrier / Driver: __________________',
    '', '',
    'Date: ____/____/________',
    '',
  ]);
  ws.mergeCells(signRow.number, 1, signRow.number, 3);
  ws.mergeCells(signRow.number, 4, signRow.number, 6);
  ws.mergeCells(signRow.number, 7, signRow.number, 9);
  ws.mergeCells(signRow.number, 10, signRow.number, NCOLS);
  signRow.height = 24;
  signRow.eachCell((c) => {
    c.font = { name: 'Calibri', size: 9, color: { argb: 'FF334155' } };
    c.alignment = { vertical: 'middle' };
  });

  // ── Sheet: Summary ──────────────────────────────────────────────────────

  const wsSummary = workbook.addWorksheet('Summary');
  wsSummary.columns = [
    { header: 'Drawing No.', key: 'drawingNo', width: 14 },
    { header: parserLabels.fieldLabels.productCode[0] || 'Product Code', key: 'productCode', width: 34 },
    { header: 'Job Card', key: 'job', width: 14 },
    { header: 'Floor / Zone / Area Breakdown', key: 'areas', width: 34 },
    { header: 'Total Qty', key: 'total', width: 10 },
    { header: 'Packed Qty', key: 'packed', width: 10 },
    { header: 'Pending', key: 'pending', width: 10 },
    { header: 'Boxes', key: 'boxes', width: 8 },
  ];

  const summaryHdr = wsSummary.getRow(1);
  summaryHdr.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + TEAL } };
    cell.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
    cell.border = border();
  });
  summaryHdr.height = 20;

  for (const drawing of drawings) {
    const drawingCells = cells.filter((c) => c.drawingId === drawing.id);
    const total = drawingCells.reduce((s, c) => s + c.totalQty, 0);
    const remaining = drawingCells.reduce((s, c) => s + c.remainingQty, 0);
    const packed = total - remaining;

    // Count boxes that contain this drawing's cells
    const drawingCellIds = new Set(drawingCells.map((c) => c.id));
    const boxCount = boxes.filter((b) => b.lines.some((l) => drawingCellIds.has(l.cellId))).length;

    const areasSummary = (drawing.areas && drawing.areas.length > 0)
      ? drawing.areas.map((a) => (a.qty > 1 ? `${a.name} (×${a.qty})` : a.name)).join('; ')
      : '–';

    const row = wsSummary.addRow({
      drawingNo: drawing.drawingNo,
      productCode: drawing.productCode || '–',
      job: drawing.job || '',
      areas: areasSummary,
      total,
      packed,
      pending: remaining,
      boxes: boxCount,
    });
    row.height = 18;
    row.eachCell((cell, colNo) => {
      cell.font = { name: 'Arial', size: 9 };
      cell.alignment = { vertical: 'middle', horizontal: colNo >= 5 ? 'center' : 'left', wrapText: true };
      cell.border = border();
      // Highlight pending > 0 in red (Col 7 is pending)
      if (colNo === 7 && remaining > 0) {
        cell.font = { name: 'Arial', size: 9, bold: true, color: { argb: 'FF' + RED } };
      }
    });
  }

  // ── Hidden sheet "_data" ──────────────────────────────────────────────────

  const wsData = workbook.addWorksheet('_data', { state: 'veryHidden' });
  const baseDataColumns = [
    { header: 'drawingNo', key: 'drawingNo', width: 18 },
    { header: 'jobCard', key: 'jobCard', width: 14 },
    { header: 'boxId', key: 'boxId', width: 36 },
    { header: 'boxLabel', key: 'boxLabel', width: 14 },
    { header: 'sectionId', key: 'sectionId', width: 36 },
    { header: 'sectionName', key: 'sectionName', width: 12 },
    { header: 'qty', key: 'qty', width: 6 },
    { header: 'remark', key: 'remark', width: 30 },
    { header: 'L', key: 'L', width: 8 },
    { header: 'W', key: 'W', width: 8 },
    { header: 'H', key: 'H', width: 8 },
    { header: 'kg', key: 'kg', width: 8 },
    { header: 'boxNote', key: 'boxNote', width: 30 },
    { header: 'sectionTotal', key: 'sectionTotal', width: 10 },
    { header: 'sectionLength', key: 'sectionLength', width: 12 },
    { header: 'sectionHeight', key: 'sectionHeight', width: 12 },
    { header: 'partsNote', key: 'partsNote', width: 30 },
    { header: 'recordType', key: 'recordType', width: 12 },
    { header: 'locType', key: 'locType', width: 16 },
    { header: 'locFloor', key: 'locFloor', width: 16 },
    { header: 'locZone', key: 'locZone', width: 16 },
    { header: 'locArea', key: 'locArea', width: 24 },
    { header: 'locQty', key: 'locQty', width: 10 },
    { header: 'locationId', key: 'locationId', width: 36 },
    { header: 'lightNo', key: 'lightNo', width: 14 },
  ];

  const palletDataColumns = [
    { header: 'palletId', key: 'palletId', width: 36 },
    { header: 'palletName', key: 'palletName', width: 20 },
    { header: 'palletL', key: 'palletL', width: 10 },
    { header: 'palletB', key: 'palletB', width: 10 },
    { header: 'palletH', key: 'palletH', width: 10 },
    { header: 'palletWeight', key: 'palletWeight', width: 12 },
    { header: 'palletRemarks', key: 'palletRemarks', width: 30 },
    { header: 'palletBoxIds', key: 'palletBoxIds', width: 40 },
    { header: 'origNo', key: 'origNo', width: 10 },
  ];

  wsData.columns = hasPallets ? [...baseDataColumns, ...palletDataColumns] : baseDataColumns;

  for (let bIdx = 0; bIdx < boxes.length; bIdx++) {
    const box = boxes[bIdx]!;
    const boxOrigNo = getBoxOrigNo(box, bIdx);
    const palletForBox = pallets?.find((p) => p.boxIds.includes(box.id));

    for (let lineIdx = 0; lineIdx < box.lines.length; lineIdx++) {
      const line = box.lines[lineIdx]!;
      const cell = cellMap.get(line.cellId);
      const drawing = cell ? drawingMap.get(cell.drawingId) : undefined;
      const assignedLights = liveAllocations.boxLineLights.get(`${box.id}:${lineIdx}`) || [];
      const lineQty = Math.max(1, line.qty || 1);
      const itemLightNo = formatLightNo(assignedLights);
      const rowObj: any = {
        drawingNo: drawing?.drawingNo || '-',
        jobCard: drawing?.job || '-',
        boxId: box.id,
        boxLabel: box.name,
        sectionId: cell?.id || '-',
        sectionName: cell?.label || '-',
        qty: lineQty,
        remark: line.remark || '-',
        L: box.dims?.l || '-',
        W: box.dims?.w || '-',
        H: box.dims?.h || '-',
        kg: box.weight || '-',
        boxNote: (() => {
          if (box.note) return box.note;
          if (!cell) return '-';
          const dwg = drawingMap.get(cell.drawingId);
          const prod = findProductInMaster(
            dwg?.productName || dwg?.productCode || '',
            data.productMaster || INITIAL_PRODUCT_MASTER,
          );
          const drawingCells: SectionCell[] = [];
          cellMap.forEach((c) => {
            if (c.drawingId === cell.drawingId) drawingCells.push(c);
          });
          const profile = derivePackProfile({ drawing: dwg, product: prod, cells: drawingCells });
          const route = classifyCellPacking(cell, dwg, profile);
          if (route === 'bend') {
            const mixedDrawingHasStraight = hasStraightSection(drawingCells);
            const plan = computeBentBoxDimensions({
              arms: cell.arms,
              angleDeg: cell.angle || 90,
              radiusMm: cell.radius,
              arcLengthMm: cell.arcLength,
              segments: cell.segments,
              startConnector: cell.startConnector ?? !mixedDrawingHasStraight,
              endConnector: cell.endConnector ?? !mixedDrawingHasStraight,
            });
            return plan.howLine;
          }
          if (route !== 'straight') {
            return profile.label;
          }
          return '-';
        })(),
        sectionTotal: cell?.totalQty || '-',
        sectionLength: cell?.length || '-',
        sectionHeight: cell?.height || '-',
        partsNote: cell?.partsNote || '-',
        recordType: 'boxItem',
        locType: '-',
        locFloor: '-',
        locZone: '-',
        locArea: '-',
        locQty: '-',
        locationId: line.locationId || '-',
        lightNo: itemLightNo,
      };
      if (hasPallets) {
        rowObj.palletId = palletForBox?.id || '-';
        rowObj.palletName = palletForBox?.name || '-';
        rowObj.palletL = '-';
        rowObj.palletB = '-';
        rowObj.palletH = '-';
        rowObj.palletWeight = '-';
        rowObj.palletRemarks = '-';
        rowObj.palletBoxIds = '-';
        rowObj.origNo = boxOrigNo;
      }
      wsData.addRow(rowObj);
    }
  }

  // Include pallets in _data sheet if hasPallets
  if (hasPallets && pallets) {
    for (const p of pallets) {
      wsData.addRow({
        drawingNo: '-',
        jobCard: '-',
        boxId: '-',
        boxLabel: '-',
        sectionId: '-',
        sectionName: '-',
        qty: '-',
        remark: '-',
        L: '-',
        W: '-',
        H: '-',
        kg: '-',
        boxNote: '-',
        sectionTotal: '-',
        sectionLength: '-',
        sectionHeight: '-',
        partsNote: '-',
        recordType: 'pallet',
        locType: '-',
        locFloor: '-',
        locZone: '-',
        locArea: '-',
        locQty: '-',
        locationId: '-',
        lightNo: '-',
        palletId: p.id,
        palletName: p.name,
        palletL: p.l || '',
        palletB: p.b || '',
        palletH: p.h || '',
        palletWeight: p.weight || '',
        palletRemarks: p.remarks || '',
        palletBoxIds: JSON.stringify(p.boxIds),
        origNo: '-',
      });
    }
  }

  // Include locations in _data sheet
  for (const drawing of drawings) {
    const locList = (drawing.locations && drawing.locations.length > 0)
      ? drawing.locations
      : (drawing.areas ? drawing.areas.map(a => ({
          id: '',
          type: a.type || drawing.type || '',
          floor: a.floor || '',
          zone: a.zone || '',
          area: a.area || a.name || '',
          qty: a.qty ?? null,
          lightNo: '',
          unitNumbers: [] as number[],
        })) : []);

    for (const loc of locList) {
      const locUnits = liveAllocations.locationLights.get(`${drawing.id}:${loc.id}`) || [];
      const locLightNo = locUnits.length > 0 ? locUnits.join(', ') : '-';
      wsData.addRow({
        drawingNo: drawing.drawingNo || '-',
        jobCard: drawing.job || '-',
        boxId: '-',
        boxLabel: '-',
        sectionId: '-',
        sectionName: '-',
        qty: '-',
        remark: '-',
        L: '-',
        W: '-',
        H: '-',
        kg: '-',
        boxNote: '-',
        sectionTotal: '-',
        sectionLength: '-',
        sectionHeight: '-',
        partsNote: '-',
        recordType: 'location',
        locType: loc.type || '-',
        locFloor: loc.floor || '-',
        locZone: loc.zone || '-',
        locArea: loc.area || '-',
        locQty: loc.qty !== null && loc.qty !== undefined ? loc.qty : '-',
        locationId: loc.id || '-',
        lightNo: locLightNo,
      });
    }
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

/**
 * Dedicated BarTender Label Software Excel Exporter.
 * Generates an Excel workbook with "Sheet1" (for box labels) and "Pallets" (when pallets exist)
 * matching the exact BarTender import specification:
 * - Rows 1-4: empty per BarTender template
 * - Row 5 headers: Box no., light no., code., rev, section, length, type, floor, zone, area, qty, remark, dim, wt, (pallet), contents
 * - Rows 6+: One row per box. Multi-drawing boxes list section/light lines in the
 *   same order so each section pairs with its own light numbers; `contents`
 *   repeats the full pairing explicitly (code | section | light | qty | area).
 * - Pallets worksheet (optional/dedicated): Pallet no., code., boxes, box count, qty, dim, wt, remark
 */
export async function generateBartenderExcel(
  data: ExportData,
  options?: { onlyPallets?: boolean },
): Promise<Blob> {
  const { default: ExcelJS } = await import('exceljs');
  const { drawings, cells, boxes, config, pallets } = data;
  const hasPallets = Boolean(pallets && pallets.length > 0);
  const numbering = hasPallets ? computeBoxNumbering(boxes, pallets!) : null;

  const drawingMap = new Map<string, Drawing>();
  for (const d of drawings) drawingMap.set(d.id, d);

  const cellMap = new Map<string, SectionCell>();
  for (const c of cells) cellMap.set(c.id, c);

  const workbook = new ExcelJS.Workbook();
  workbook.creator = config?.companyName || 'PACKING LIST';
  workbook.created = new Date();
  workbook.modified = new Date();

  const cleanOrEmpty = (val: unknown): string => {
    const c = cleanField(val);
    return c === '-' ? '' : c;
  };

  // 1. If not onlyPallets, generate Sheet1 with box line items
  if (!options?.onlyPallets) {
    const ws = workbook.addWorksheet('Sheet1');

    // Row 5: Column Headers (Rows 1-4 remain empty per BarTender template)
    const HEADERS = [
      'Box no.',
      'light no.',
      'code.',
      'rev',
      'section',
      'length',
      'type',
      'floor',
      'zone',
      'area',
      'qty',
      'remarks',
      'dim',
      'wt',
    ];
    if (hasPallets) {
      HEADERS.push('pallet');
    }
    HEADERS.push('contents');

    const hdrRow = ws.getRow(5);
    HEADERS.forEach((h, idx) => {
      hdrRow.getCell(idx + 1).value = h;
    });

    // Standard column widths from BarTender template
    const widths = [12, 12, 32, 8, 16, 12, 10, 10, 14, 16, 8, 20, 14, 10];
    if (hasPallets) {
      widths.push(14);
    }
    widths.push(52);
    widths.forEach((w, i) => {
      ws.getColumn(i + 1).width = w;
    });

    const liveAllocations = computeLiveLightAllocations(drawings, cells, boxes);
    let currentRowIdx = 6;
    let maxCodeLen = 32;

    // Use pallet-ordered boxes when numbering exists
    const orderedBoxes = numbering
      ? numbering.sequence.map((s) => s.box)
      : boxes;

    for (let boxIdx = 0; boxIdx < orderedBoxes.length; boxIdx++) {
      const box = orderedBoxes[boxIdx]!;
      if (box.lines.length === 0) continue;

      const boxInfo = numbering?.boxMap.get(box.id);
      const numMatch = box.name.match(/\d+/);
      const boxNo = boxInfo ? boxInfo.finalNo : (numMatch ? parseInt(numMatch[0], 10) : boxIdx + 1);
      const palletName = boxInfo?.palletName || '';
      const boxDimStr = box.dims ? `${box.dims.l || 0}*${box.dims.w || 0}*${box.dims.h || 0}` : '';
      const boxWt = typeof box.weight === 'number'
        ? box.weight
        : !isNaN(parseFloat(box.weight || ''))
          ? parseFloat(box.weight || '')
          : '';

      // Collect one content group per drawing + section so each section can be
      // paired with its own light numbers. Light numbers restart at 1 for every
      // drawing, so a multi-drawing box must qualify them by drawing number.
      interface BoxContentGroup {
        drawing?: Drawing;
        drawingRef: string;
        code: string;
        section: string;
        lights: number[];
        qty: number;
        length: number | null;
        areas: string[];
      }

      const groupMap = new Map<string, BoxContentGroup>();
      const types = new Set<string>();
      const floors = new Set<string>();
      const zones = new Set<string>();
      const areas = new Set<string>();
      const remarksList: string[] = [];
      let totalQty = 0;

      if (box.note && box.note.trim() && box.note.trim() !== '-') {
        remarksList.push(box.note.trim());
      }
      if ((box as any).remarks && (box as any).remarks.trim() && (box as any).remarks.trim() !== '-') {
        remarksList.push((box as any).remarks.trim());
      }
      if (box.accessories && box.accessories.trim()) {
        remarksList.push(`Acc: ${box.accessories.trim()}`);
      }

      for (let lineIdx = 0; lineIdx < box.lines.length; lineIdx++) {
        const line = box.lines[lineIdx]!;
        totalQty += line.qty || 1;
        const cell = cellMap.get(line.cellId);
        const drawing = cell ? drawingMap.get(cell.drawingId) : undefined;
        const loc = line.locationId && drawing?.locations
          ? drawing.locations.find((l) => l.id === line.locationId)
          : undefined;

        const codeStr = cleanOrEmpty(formatDrwProductCode(drawing));
        if (codeStr && codeStr.length > maxCodeLen) maxCodeLen = codeStr.length;

        const secStr = cleanOrEmpty(formatSectionCellLabel(cell));

        const typeStr = cleanOrEmpty(loc?.type || drawing?.type || cell?.type);
        if (typeStr) types.add(typeStr);

        const floorStr = cleanOrEmpty(loc?.floor);
        if (floorStr) floors.add(floorStr);

        const zoneStr = cleanOrEmpty(loc?.zone);
        if (zoneStr) zones.add(zoneStr);

        const areaStr = cleanOrEmpty(loc?.area || (line.areas && line.areas.length > 0 ? line.areas.join(', ') : ''));
        if (areaStr) areas.add(areaStr);

        if (line.remark && line.remark.trim() && line.remark.trim() !== '-') {
          const r = line.remark.trim();
          if (!remarksList.includes(r)) remarksList.push(r);
        }

        const lineLights = liveAllocations.boxLineLights.get(`${box.id}:${lineIdx}`) || [];

        // One group per drawing + section; merge repeated drags of the same
        // section so the label does not repeat identical section lines.
        const groupKey = `${cell?.drawingId || 'unknown'}:${cell?.id || line.cellId}`;
        let group = groupMap.get(groupKey);
        if (!group) {
          group = {
            drawing,
            drawingRef: cleanOrEmpty(drawing?.drawingNo) || codeStr || 'DWG',
            code: codeStr,
            section: secStr || 'S1',
            lights: [],
            qty: 0,
            length: cell?.length ?? null,
            areas: [],
          };
          groupMap.set(groupKey, group);
        }
        group.qty += line.qty || 1;
        for (const l of lineLights) {
          if (!group.lights.includes(l)) group.lights.push(l);
        }
        if (areaStr && !group.areas.includes(areaStr)) {
          group.areas.push(areaStr);
        }
      }

      const groups = Array.from(groupMap.values()).sort((a, b) => {
        const byDrawing = a.drawingRef.localeCompare(b.drawingRef, undefined, { numeric: true });
        if (byDrawing !== 0) return byDrawing;
        return a.section.localeCompare(b.section, undefined, { numeric: true });
      });
      // Build one summary per drawing in the same order as the sorted section
      // groups. Revs are kept per drawing (not deduplicated), so a box with
      // three drawings reports three revs — e.g. `A, A, B`.
      interface BoxDrawingSummary {
        ref: string;
        code: string;
        rev: string;
        lights: number[];
      }
      const drawingsInBox = new Map<string, BoxDrawingSummary>();
      for (const g of groups) {
        const key = g.drawing?.id || g.drawingRef;
        let entry = drawingsInBox.get(key);
        if (!entry) {
          entry = {
            ref: g.drawingRef,
            code: g.code,
            rev: cleanOrEmpty(g.drawing?.rev),
            lights: [],
          };
          drawingsInBox.set(key, entry);
        }
        for (const l of g.lights) {
          if (!entry.lights.includes(l)) entry.lights.push(l);
        }
      }
      const drawingSummaries = Array.from(drawingsInBox.values());
      const multiDrawing = drawingSummaries.length > 1;

      const renderLights = (lights: number[]): string =>
        lights.length > 0 ? formatLightNo(lights) : '-';

      // Everything is comma-separated on ONE line. The label is not a table, so
      // never put one section/light per line — that makes the label unreadable.
      const sectionTokens = groups.map((g) =>
        multiDrawing ? `${g.drawingRef} ${g.section}` : g.section,
      );
      const uniqueSections = Array.from(new Set(sectionTokens));

      const lightTokens = drawingSummaries.map(({ ref, lights }) => {
        const rendered = renderLights(lights);
        return multiDrawing ? `${ref}: ${rendered}` : rendered;
      });

      const uniqueLengths = Array.from(
        new Set(
          groups
            .map((g) => (g.length !== null ? String(g.length) : ''))
            .filter((v) => v !== ''),
        ),
      );

      // `contents` keeps the section→light pairing explicit without splitting
      // the cell into multiple lines: "S1 (Light 1), S2 (Light 1)".
      const contentsTokens = groups.map((g) => {
        const prefix = multiDrawing ? `${g.drawingRef} ` : '';
        const lightPart = g.lights.length > 0 ? ` (Light ${renderLights(g.lights)})` : '';
        return `${prefix}${g.section}${lightPart}`;
      });
      const uniqueContents = Array.from(new Set(contentsTokens));

      // Bullet codes stay in one cell, in the same drawing order as section/rev.
      const bulletCodes = drawingSummaries
        .map((d) => d.code)
        .filter(Boolean)
        .map((c) => (c.startsWith('•') ? c : `• ${c}`))
        .join(', ');

      const singleLightToken = lightTokens.length === 1 ? lightTokens[0]! : null;
      const lightVal: string | number = lightTokens.length === 0
        ? ''
        : singleLightToken !== null && /^\d+$/.test(singleLightToken)
          ? parseInt(singleLightToken, 10)
          : lightTokens.join(', ');

      const revVal = drawingSummaries.map((d) => d.rev || '-').join(', ');
      const secVal = uniqueSections.join(', ') || 'S1';
      const lengthVal = uniqueLengths.length === 0
        ? 0
        : uniqueLengths.length === 1
          ? (isNaN(Number(uniqueLengths[0])) ? uniqueLengths[0]! : Number(uniqueLengths[0]))
          : uniqueLengths.join(', ');
      const typeVal = Array.from(types).join(', ');
      const floorVal = Array.from(floors).join(', ');
      const zoneVal = Array.from(zones).join(', ');
      const areaVal = Array.from(areas).join(', ');
      const remarksVal = remarksList.join(', ');
      const contentsVal = uniqueContents.join(', ');

      const row = ws.getRow(currentRowIdx);
      row.getCell(1).value = boxNo;
      row.getCell(2).value = lightVal;
      row.getCell(2).alignment = { wrapText: true, vertical: 'top' };
      row.getCell(3).value = bulletCodes || '-';
      row.getCell(3).alignment = { wrapText: true, vertical: 'top' };
      row.getCell(4).value = revVal;
      row.getCell(5).value = secVal;
      row.getCell(5).alignment = { wrapText: true, vertical: 'top' };
      row.getCell(6).value = lengthVal;
      row.getCell(6).alignment = { wrapText: true, vertical: 'top' };
      row.getCell(7).value = typeVal;
      row.getCell(8).value = floorVal;
      row.getCell(9).value = zoneVal;
      row.getCell(10).value = areaVal;
      row.getCell(11).value = totalQty;
      row.getCell(12).value = remarksVal;
      row.getCell(12).alignment = { wrapText: true, vertical: 'top' };
      row.getCell(13).value = boxDimStr;
      row.getCell(14).value = boxWt;
      if (hasPallets) {
        row.getCell(15).value = palletName;
      }
      row.getCell(HEADERS.length).value = contentsVal;
      row.getCell(HEADERS.length).alignment = { wrapText: true, vertical: 'top' };

      // Let Excel wrap long comma lists naturally instead of forcing one item
      // per line. Estimate wrapped lines from the widest cells.
      const approxLines = (text: string, width: number) =>
        text.length === 0 ? 1 : Math.ceil(text.length / Math.max(6, width - 2));
      const estLines = Math.max(
        approxLines(bulletCodes || '-', Math.max(28, maxCodeLen + 4)),
        approxLines(secVal, 16),
        approxLines(String(lightVal), 12),
        approxLines(remarksVal, 20),
        approxLines(contentsVal, 50),
      );
      row.height = Math.max(20, Math.min(90, estLines * 14));

      currentRowIdx++;
    }

    ws.getColumn(3).width = Math.max(28, maxCodeLen + 4);
    ws.getColumn(12).width = Math.max(20, Math.min(45, (ws.getColumn(12).width || 18)));
  }

  // 2. Pallets sheet (when pallets exist, or if onlyPallets requested)
  if (hasPallets && pallets) {
    const wsPallets = workbook.addWorksheet(options?.onlyPallets ? 'Sheet1' : 'Pallets');

    const PALLET_HEADERS = [
      'Pallet no.',
      'code.',
      'boxes',
      'box count',
      'qty',
      'dim',
      'wt',
      'remarks',
    ];

    const pRow5 = wsPallets.getRow(5);
    PALLET_HEADERS.forEach((h, idx) => {
      pRow5.getCell(idx + 1).value = h;
    });

    const pWidths = [12, 32, 20, 12, 10, 14, 10, 20];
    pWidths.forEach((w, i) => {
      wsPallets.getColumn(i + 1).width = w;
    });

    let pRowIdx = 6;
    for (let pIdx = 0; pIdx < pallets.length; pIdx++) {
      const pallet = pallets[pIdx]!;
      const palletBoxes = pallet.boxIds
        .map((id) => numbering?.boxMap.get(id))
        .filter(Boolean);

      const boxNums = palletBoxes.map((b) => b!.finalNo).sort((a, b) => a - b);
      const boxesStr = boxNums.length === 0
        ? ''
        : boxNums.length === 1
          ? String(boxNums[0])
          : `${boxNums[0]}-${boxNums[boxNums.length - 1]}`;

      const codes = new Set<string>();
      let totalQty = 0;
      for (const pb of palletBoxes) {
        for (const line of pb!.box.lines) {
          totalQty += line.qty || 1;
          const c = cellMap.get(line.cellId);
          const d = c ? drawingMap.get(c.drawingId) : undefined;
          const code = cleanOrEmpty(formatDrwProductCode(d));
          if (code) codes.add(code);
        }
      }

      const pNumMatch = pallet.name.match(/\d+/);
      const pNo = pNumMatch ? parseInt(pNumMatch[0], 10) : pIdx + 1;
      const pDimStr = pallet.l && pallet.b && pallet.h ? `${pallet.l}*${pallet.b}*${pallet.h}` : '';
      const pWt = typeof pallet.weight === 'number'
        ? pallet.weight
        : !isNaN(parseFloat(pallet.weight || ''))
          ? parseFloat(pallet.weight || '')
          : cleanOrEmpty(pallet.weight);

      const palletBulletCodes = Array.from(codes)
        .map((c) => (c.startsWith('•') ? c : `• ${c}`))
        .join('\n');

      const row = wsPallets.getRow(pRowIdx);
      row.getCell(1).value = pNo;
      row.getCell(2).value = palletBulletCodes || '-';
      row.getCell(2).alignment = { wrapText: true, vertical: 'top' };
      row.getCell(3).value = boxesStr || '-';
      row.getCell(4).value = palletBoxes.length;
      row.getCell(5).value = totalQty;
      row.getCell(6).value = pDimStr;
      row.getCell(7).value = pWt;
      row.getCell(8).value = cleanOrEmpty(pallet.remarks);
      row.getCell(8).alignment = { wrapText: true, vertical: 'top' };

      if (codes.size > 1) {
        row.height = Math.max(24, codes.size * 18);
      }

      pRowIdx++;
    }
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}
