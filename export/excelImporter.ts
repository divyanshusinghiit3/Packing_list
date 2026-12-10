/**
 * Excel re-importer.
 * Reads "_data" sheet (if present) or falls back to the visible "Packing List" table.
 * Returns a structured diff and a function to apply changes.
 */

import { v4 as uuid } from 'uuid';
import type { Drawing, SectionCell, Box, BoxLine, Pallet } from '../model/types';
import { createBlankDrawing } from '../model/drawings';
import { assignLightNumbers } from '../model/locations';

export interface ImportedBoxItem {
  drawingNo: string;
  jobCard: string;
  boxId: string;
  boxLabel: string;
  sectionId: string;
  sectionName: string;
  qty: number;
  remark: string;
  L: number;
  W: number;
  H: number;
  kg: number;
  boxNote: string;
  sectionTotal: number;
  sectionLength: number;
  sectionHeight: number;
  partsNote?: string;
  locationId?: string | null;
  lightNo?: string;
  origNo?: number;
  palletName?: string;
  palletId?: string;
}

export interface ImportedLocation {
  id?: string;
  drawingNo: string;
  type: string;
  floor: string;
  zone: string;
  area: string;
  qty: number | null;
  lightNo?: string;
}

export interface ImportPreview {
  boxes: number;
  items: number;
  added: number;
  changed: number;
  removed: number;
  rejected: Array<{ boxLabel: string; sectionName: string; reason: string }>;
  rows: ImportedBoxItem[];
  locations: ImportedLocation[];
  pallets?: Pallet[];
  jobCardNo?: string;
}

export async function readExcelForImport(file: File): Promise<ImportPreview> {
  const { default: ExcelJS } = await import('exceljs');
  const buffer = await file.arrayBuffer();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);

  const rows: ImportedBoxItem[] = [];
  const importedPallets: Pallet[] = [];
  let foundJobCard = '';

  // Read Pallets sheet if present
  const palletsSheet = workbook.getWorksheet('Pallets');
  if (palletsSheet) {
    let pHdrFound = false;
    let colP = { name: 0, l: 0, b: 0, h: 0, weight: 0, boxes: 0, count: 0 };
    palletsSheet.eachRow((row) => {
      if (!pHdrFound) {
        row.eachCell((cell, col) => {
          const val = String(cell.value || '').trim().toLowerCase();
          if (val === 'pallet') colP.name = col;
          else if (val === 'l') colP.l = col;
          else if (val === 'b') colP.b = col;
          else if (val === 'h') colP.h = col;
          else if (val.includes('weight')) colP.weight = col;
          else if (val.includes('box') && !val.includes('count')) colP.boxes = col;
          else if (val.includes('count')) colP.count = col;
        });
        if (colP.name > 0 && (colP.l > 0 || colP.weight > 0 || colP.boxes > 0)) {
          pHdrFound = true;
        }
        return;
      }
      const v = (col: number) => {
        if (!col) return '';
        const cell = row.getCell(col);
        return cell.value !== null && cell.value !== undefined ? String(cell.value).trim() : '';
      };
      const pName = v(colP.name);
      if (!pName || pName.toLowerCase().includes('total') || pName.toLowerCase().includes('specification') || pName.toLowerCase().includes('packing')) return;
      const wStr = v(colP.weight).replace(/kg/i, '').trim();
      importedPallets.push({
        id: uuid(),
        name: pName,
        l: v(colP.l) === '-' ? '' : v(colP.l),
        b: v(colP.b) === '-' ? '' : v(colP.b),
        h: v(colP.h) === '-' ? '' : v(colP.h),
        weight: wStr === '-' ? '' : wStr,
        remarks: '',
        boxIds: [],
      });
    });
  }

  // Read Locations sheet
  const locSheet = workbook.getWorksheet('Locations');
  const importedLocations: ImportedLocation[] = [];
  if (locSheet) {
    let locHeaderFound = false;
    const colMap = { drawing: 1, type: 2, floor: 3, zone: 4, area: 5, qty: 6 };
    locSheet.eachRow((row) => {
      if (!locHeaderFound) {
        row.eachCell((cell, col) => {
          const val = String(cell.value || '').trim().toLowerCase();
          if (val.includes('drawing') || val.includes('drw')) colMap.drawing = col;
          else if (val === 'type') colMap.type = col;
          else if (val.includes('floor') || val.includes('level')) colMap.floor = col;
          else if (val.includes('zone')) colMap.zone = col;
          else if (val.includes('area') || val.includes('room') || val.includes('location')) colMap.area = col;
          else if (val.includes('qty') || val.includes('quantity') || val.includes('nos')) colMap.qty = col;
        });
        locHeaderFound = true;
        return;
      }
      const v = (col: number) => {
        const cell = row.getCell(col);
        return cell.value !== null && cell.value !== undefined ? String(cell.value).trim() : '';
      };
      const drwNo = v(colMap.drawing);
      if (!drwNo) return;
      const qStr = v(colMap.qty);
      const parsedQty = qStr !== '' ? parseFloat(qStr.replace(/[^\d.-]/g, '')) : null;
      importedLocations.push({
        drawingNo: drwNo,
        type: v(colMap.type),
        floor: v(colMap.floor),
        zone: v(colMap.zone),
        area: v(colMap.area),
        qty: parsedQty !== null && !isNaN(parsedQty) ? parsedQty : null,
      });
    });
  }

  // Try _data sheet first
  const dataSheet = workbook.getWorksheet('_data');
  if (dataSheet) {
    const dataLocations: ImportedLocation[] = [];
    dataSheet.eachRow((row, rowNum) => {
      if (rowNum === 1) return; // skip header
      const v = (col: number) => {
        const cell = row.getCell(col);
        return cell.value !== null && cell.value !== undefined ? String(cell.value) : '';
      };
      const recType = v(18);
      const locIdVal = v(24);
      const lightNoVal = v(25) || undefined;
      if (recType === 'location') {
        const qStr = v(23);
        const parsedQty = qStr !== '' ? parseFloat(qStr) : null;
        dataLocations.push({
          id: locIdVal || undefined,
          drawingNo: v(1),
          type: v(19),
          floor: v(20),
          zone: v(21),
          area: v(22),
          qty: parsedQty !== null && !isNaN(parsedQty) ? parsedQty : null,
          lightNo: lightNoVal,
        });
        return;
      }
      if (recType === 'pallet') {
        const palletId = v(26) || uuid();
        const palletName = v(27) || `Pallet ${importedPallets.length + 1}`;
        const pL = v(28) === '-' ? '' : v(28);
        const pB = v(29) === '-' ? '' : v(29);
        const pH = v(30) === '-' ? '' : v(30);
        const pWeight = v(31) === '-' ? '' : v(31);
        const pRemarks = v(32) === '-' ? '' : v(32);
        let boxIds: string[] = [];
        try {
          const rawBoxIds = v(33);
          if (rawBoxIds && rawBoxIds !== '-') {
            boxIds = JSON.parse(rawBoxIds);
          }
        } catch {}

        const existingP = importedPallets.find(
          (p) => p.name.toLowerCase() === palletName.toLowerCase() || p.id === palletId
        );
        if (existingP) {
          existingP.id = palletId;
          existingP.name = palletName;
          existingP.l = pL || existingP.l;
          existingP.b = pB || existingP.b;
          existingP.h = pH || existingP.h;
          existingP.weight = pWeight || existingP.weight;
          existingP.remarks = pRemarks || existingP.remarks;
          if (boxIds.length > 0) existingP.boxIds = boxIds;
        } else {
          importedPallets.push({
            id: palletId,
            name: palletName,
            l: pL,
            b: pB,
            h: pH,
            weight: pWeight,
            remarks: pRemarks,
            boxIds,
          });
        }
        return;
      }
      const n = (col: number) => parseFloat(v(col)) || 0;
      const jc = v(2);
      if (jc && !foundJobCard) foundJobCard = jc;

      const palletIdVal = v(26);
      const palletNameVal = v(27);
      const origNoStr = v(34);
      const parsedOrig = origNoStr && origNoStr !== '-' ? parseInt(origNoStr, 10) : undefined;

      rows.push({
        drawingNo: v(1),
        jobCard: jc,
        boxId: v(3),
        boxLabel: v(4),
        sectionId: v(5),
        sectionName: v(6),
        qty: n(7),
        remark: v(8),
        locationId: locIdVal || null,
        lightNo: lightNoVal,
        L: n(9),
        W: n(10),
        H: n(11),
        kg: n(12),
        boxNote: v(13),
        sectionTotal: n(14),
        sectionLength: n(15),
        sectionHeight: n(16),
        partsNote: v(17),
        palletId: palletIdVal && palletIdVal !== '-' ? palletIdVal : undefined,
        palletName: palletNameVal && palletNameVal !== '-' ? palletNameVal : undefined,
        origNo: !isNaN(parsedOrig as number) ? parsedOrig : undefined,
      });
    });

    if (dataLocations.length > 0) {
      if (importedLocations.length > 0) {
        for (const dl of dataLocations) {
          const matchVis = importedLocations.find(
            (il) =>
              il.drawingNo.toLowerCase() === dl.drawingNo.toLowerCase() &&
              il.type.toLowerCase() === dl.type.toLowerCase() &&
              il.floor.toLowerCase() === dl.floor.toLowerCase() &&
              il.zone.toLowerCase() === dl.zone.toLowerCase() &&
              il.area.toLowerCase() === dl.area.toLowerCase()
          );
          if (matchVis) {
            dl.qty = matchVis.qty;
          }
        }
      }
      importedLocations.splice(0, importedLocations.length, ...dataLocations);
    }
  } else {
    // Fallback: try to read "Packing List" visible rows
    const plSheet = workbook.getWorksheet('Packing List') || workbook.worksheets[0];
    if (!plSheet) throw new Error('No valid sheet found in workbook.');

    let currentBox = '';
    let currentBoxId = '';
    let currentPallet = '';
    let currentOrigNo: number | undefined = undefined;
    let currentDims = { L: 0, W: 0, H: 0 };
    let currentKg = 0;
    let headerFound = false;
    let colIdx = {
      pallet: 0,
      box: 1,
      origBox: 0,
      light: 2,
      drawing: 3,
      rev: 4,
      section: 5,
      length: 6,
      type: 7,
      floor: 8,
      zone: 9,
      area: 10,
      qty: 11,
      remarks: 12,
      dims: 0,
      weight: 0,
      height: 0,
      joints: 0,
    };

    plSheet.eachRow((row, rowNum) => {
      // Extract Job Card from title block if present
      row.eachCell((cell, colNum) => {
        const val = String(cell.value || '');
        if (val.includes('Job Card') && !foundJobCard) {
          const nextVal = row.getCell(colNum + 1).value || row.getCell(colNum + 2).value;
          if (nextVal) foundJobCard = String(nextVal).trim();
        }
      });

      // Detect header row
      const rowStrings: string[] = [];
      for (let c = 1; c <= 25; c++) {
        rowStrings.push(String(row.getCell(c).value || '').trim().toLowerCase());
      }

      if (!headerFound && rowStrings.some((s) => s.includes('section')) && rowStrings.some((s) => s.includes('qty'))) {
        headerFound = true;
        rowStrings.forEach((hdr, idx) => {
          const col = idx + 1;
          if (hdr === 'pallet') colIdx.pallet = col;
          else if (hdr.includes('orig')) colIdx.origBox = col;
          else if (hdr.includes('box')) colIdx.box = col;
          else if (hdr.includes('light')) colIdx.light = col;
          else if (hdr.includes('rev')) colIdx.rev = col;
          else if (hdr.includes('pallet dimension')) (colIdx as any).palletDims = col;
          else if (hdr.includes('pallet net')) (colIdx as any).palletNet = col;
          else if (hdr.includes('pallet gross')) (colIdx as any).palletGross = col;
          else if (hdr.includes('dimension')) colIdx.dims = col;
          else if (hdr.includes('weight')) colIdx.weight = col;
          else if (hdr.includes('section')) colIdx.section = col;
          else if (hdr.includes('type')) colIdx.type = col;
          else if (hdr.includes('length')) colIdx.length = col;
          else if (hdr.includes('height')) colIdx.height = col;
          else if (hdr.includes('joint') || hdr.includes('cut')) colIdx.joints = col;
          else if (hdr.includes('floor')) colIdx.floor = col;
          else if (hdr.includes('zone')) colIdx.zone = col;
          else if (hdr.includes('area')) colIdx.area = col;
          else if (hdr.includes('qty')) colIdx.qty = col;
          else if (hdr.includes('remark')) colIdx.remarks = col;
          else if (hdr.includes('drawing') || hdr.includes('drw') || hdr.includes('product')) colIdx.drawing = col;
        });
        return;
      }

      if (!headerFound) return;

      const v = (col: number) => {
        if (!col) return '';
        const cell = row.getCell(col);
        return cell.value !== null && cell.value !== undefined ? String(cell.value).trim() : '';
      };
      const n = (col: number) => parseFloat(v(col).replace(/[^\d.-]/g, '')) || 0;

      const rowText = rowStrings.join(' ');

      // Skip summary / sign-off / blank rows
      if (
        ['total', 'grand total', 'subtotal', 'sign-off', 'packed by', 'checked by', 'carrier', 'factory', 'remainder', 'dispatch summary'].some((h) =>
          rowText.includes(h)
        )
      ) {
        return;
      }

      const sectionName = v(colIdx.section);
      const qtyVal = n(colIdx.qty);

      // Must have a section or qty to be an item row (empty spacer rows are skipped)
      if (!sectionName || qtyVal <= 0) return;

      const palletCellVal = colIdx.pallet ? v(colIdx.pallet) : '';
      if (palletCellVal === '-') {
        currentPallet = '';
      } else if (palletCellVal && !palletCellVal.toLowerCase().includes('total')) {
        currentPallet = palletCellVal;
      }

      // Read box name from column (may be from a merged cell, so inherit from previous row)
      const boxCellVal = v(colIdx.box);
      if (boxCellVal && boxCellVal.toLowerCase().startsWith('box')) {
        currentBox = boxCellVal;
        currentBoxId = `imported-${rowNum}`;
      }

      const origBoxStr = colIdx.origBox ? v(colIdx.origBox) : '';
      if (origBoxStr && origBoxStr !== '-') {
        const origMatch = origBoxStr.match(/\d+/);
        if (origMatch) currentOrigNo = parseInt(origMatch[0], 10);
      }

      // Read dims and weight (may be merged, so inherit)
      const dimsStr = v(colIdx.dims);
      if (dimsStr && dimsStr !== '–') {
        const dimsMatch = dimsStr.match(/(\d+)\s*[x×]\s*(\d+)\s*[x×]\s*(\d+)/i);
        if (dimsMatch) {
          currentDims = {
            L: parseFloat(dimsMatch[1]!) || 0,
            W: parseFloat(dimsMatch[2]!) || 0,
            H: parseFloat(dimsMatch[3]!) || 0,
          };
        }
      }
      const weightVal = n(colIdx.weight);
      if (weightVal > 0) {
        currentKg = weightVal;
      }

      const boxLabel = currentBox || 'Box 1';
      const rem = v(colIdx.remarks);
      const jointsCol = colIdx.joints ? v(colIdx.joints) : '';
      const partsNote = jointsCol !== '–' && jointsCol !== '-' ? jointsCol : '';
      // Extract drawing no from the DRW NO. - PRODUCT CODE column
      const drwProductStr = colIdx.drawing ? v(colIdx.drawing) : '';
      let drawingNo = drwProductStr;
      if (drwProductStr.includes(' - ')) {
        drawingNo = drwProductStr.split(' - ')[0]!.trim();
      } else if (drwProductStr.match(/^(\d{3,6})-/)) {
        drawingNo = drwProductStr.match(/^(\d{3,6})/)![1]!;
      }

      const locLightNo = colIdx.light ? v(colIdx.light) : '';
      const locFloor = colIdx.floor ? v(colIdx.floor) : '';
      const locZone = colIdx.zone ? v(colIdx.zone) : '';
      const locArea = colIdx.area ? v(colIdx.area) : '';
      const locType = colIdx.type ? v(colIdx.type) : '';

      const cleanVal = (s: string) => (s === '-' || s === '–' ? '' : s);
      const cleanFloor = cleanVal(locFloor);
      const cleanZone = cleanVal(locZone);
      const cleanArea = cleanVal(locArea);
      const cleanType = cleanVal(locType);
      const cleanLightNo = cleanVal(locLightNo);

      if (drawingNo && (cleanFloor || cleanZone || cleanArea)) {
        const existingLoc = importedLocations.find(
          (il) =>
            il.drawingNo.toLowerCase() === drawingNo.toLowerCase() &&
            (il.floor || '').toLowerCase() === cleanFloor.toLowerCase() &&
            (il.zone || '').toLowerCase() === cleanZone.toLowerCase() &&
            (il.area || '').toLowerCase() === cleanArea.toLowerCase()
        );
        if (existingLoc) {
          if (existingLoc.qty !== null) existingLoc.qty += qtyVal;
        } else {
          importedLocations.push({
            drawingNo,
            type: cleanType,
            floor: cleanFloor,
            zone: cleanZone,
            area: cleanArea,
            qty: qtyVal,
            lightNo: cleanLightNo || undefined,
          });
        }
      }

      const locKey = (cleanFloor || cleanZone || cleanArea) ? `${cleanFloor}#${cleanZone}#${cleanArea}` : null;

      rows.push({
        drawingNo,
        jobCard: foundJobCard,
        boxId: currentBoxId || `box-${boxLabel}`,
        boxLabel,
        sectionId: '',
        sectionName,
        qty: qtyVal,
        remark: cleanVal(rem),
        locationId: locKey,
        lightNo: cleanLightNo || undefined,
        L: currentDims.L,
        W: currentDims.W,
        H: currentDims.H,
        kg: currentKg,
        boxNote: '',
        sectionTotal: 0,
        sectionLength: n(colIdx.length),
        sectionHeight: colIdx.height ? n(colIdx.height) : 0,
        partsNote,
        palletName: currentPallet || undefined,
        origNo: currentOrigNo,
      });
    });
  }

  // Compute preview stats
  const boxSet = new Set(rows.map((r) => r.boxLabel));
  return {
    boxes: boxSet.size,
    items: rows.length,
    added: 0,
    changed: 0,
    removed: 0,
    rejected: [],
    rows,
    locations: importedLocations,
    pallets: importedPallets,
    jobCardNo: foundJobCard,
  };
}

export interface ApplyImportOptions {
  mode: 'merge' | 'replace';
  rows: ImportedBoxItem[];
  locations?: ImportedLocation[];
  pallets?: Pallet[];
  currentDrawings: Drawing[];
  currentCells: SectionCell[];
  currentBoxes: Box[];
  currentPallets?: Pallet[];
}

export interface ApplyImportResult {
  drawings: Drawing[];
  cells: SectionCell[];
  boxes: Box[];
  pallets: Pallet[];
  added: number;
  changed: number;
  removed: number;
  rejected: Array<{ boxLabel: string; sectionName: string; reason: string }>;
  jobCardNo?: string;
}

export function applyImport(opts: ApplyImportOptions): ApplyImportResult {
  const { mode, rows, currentDrawings, currentCells, currentBoxes } = opts;

  const newDrawings = structuredClone(currentDrawings) as Drawing[];
  const newCells = structuredClone(currentCells) as SectionCell[];
  let newBoxes = mode === 'replace' ? [] : (structuredClone(currentBoxes) as Box[]);

  const rejected: ApplyImportResult['rejected'] = [];
  let added = 0;
  let changed = 0;

  // Group rows by boxId/boxLabel
  const boxGroups = new Map<string, ImportedBoxItem[]>();
  for (const row of rows) {
    const key = row.boxId || row.boxLabel;
    const arr = boxGroups.get(key) || [];
    arr.push(row);
    boxGroups.set(key, arr);
  }

  for (const [boxKey, items] of boxGroups) {
    const firstItem = items[0]!;
    // Find or create box
    let box = newBoxes.find((b) => b.id === boxKey || b.name === firstItem.boxLabel);

    if (!box) {
      // Create new box
      let orig = firstItem.origNo;
      if (orig === undefined || orig === null) {
        const m = (firstItem.boxLabel || '').match(/\d+/);
        orig = m ? parseInt(m[0], 10) : undefined;
      }
      box = {
        id: boxKey || `imported-${Date.now()}-${Math.random()}`,
        name: firstItem.boxLabel,
        lines: [],
        dims: firstItem.L ? { l: firstItem.L, w: firstItem.W, h: firstItem.H, unit: 'cm' } : undefined,
        weight: firstItem.kg || undefined,
        note: firstItem.boxNote || undefined,
        origNo: orig,
      };
      newBoxes.push(box);
      added++;
    } else {
      if (firstItem.origNo !== undefined && box.origNo === undefined) {
        box.origNo = firstItem.origNo;
      }
      // Update box dims/weight/note if provided
      if (firstItem.L) {
        box.dims = { l: firstItem.L, w: firstItem.W, h: firstItem.H, unit: 'cm' };
        box.weight = firstItem.kg || undefined;
      }
      if (firstItem.boxNote) box.note = firstItem.boxNote;
      changed++;
    }

    // Process items into box lines
    // In merge mode, preserve existing lines in the box
    const newLines: BoxLine[] = mode === 'replace' ? [] : [...(box.lines || [])];
    const touchedLines = new Set<BoxLine>();
    for (const item of items) {
      if (!item.drawingNo || !item.sectionName || item.qty <= 0) continue;

      // Find matching cell
      let matchCell = newCells.find((c) => {
        if (item.sectionId && c.id === item.sectionId) return true;
        const drawing = newDrawings.find((d) => d.id === c.drawingId);
        return (
          drawing &&
          drawing.drawingNo.toLowerCase() === item.drawingNo.toLowerCase() &&
          c.label.toLowerCase() === item.sectionName.toLowerCase()
        );
      });

      // Create drawing/cell if missing
      if (!matchCell) {
        let drawing = newDrawings.find(
          (d) => d.drawingNo.toLowerCase() === item.drawingNo.toLowerCase(),
        );
        if (!drawing) {
          drawing = {
            ...createBlankDrawing(),
            id: `imported-${Date.now()}-${Math.random()}`,
            drawingNo: item.drawingNo,
            job: item.jobCard || '',
            qty: item.sectionTotal || item.qty,
            sectionsCount: 1,
            areas: [],
            locations: [],
          };
          newDrawings.push(drawing);
        }

        matchCell = {
          id: item.sectionId || `imported-cell-${Date.now()}-${Math.random()}`,
          drawingId: drawing.id,
          label: item.sectionName,
          length: item.sectionLength || 0,
          parts: [],
          partsNote: item.partsNote || '',
          totalQty: item.sectionTotal || item.qty,
          remainingQty: 0, // Imported items are packed, not remaining
          height: item.sectionHeight || null,
          confidence: 'low' as const,
          type: '',
          area: '',
        };
        newCells.push(matchCell);
        added++;
      } else {
        if (item.partsNote && !matchCell.partsNote) {
          matchCell.partsNote = item.partsNote;
        }
        // Validate: packed qty must not exceed section total
        if (item.qty > matchCell.totalQty) {
          rejected.push({
            boxLabel: item.boxLabel,
            sectionName: item.sectionName,
            reason: `Qty ${item.qty} exceeds section total ${matchCell.totalQty}`,
          });
          continue;
        }
        // Update remark/qty
        changed++;
      }

      const drawing = newDrawings.find((d) => d.id === matchCell!.drawingId || d.drawingNo.toLowerCase() === item.drawingNo.toLowerCase());
      const matchLoc = drawing?.locations?.find((l: any) =>
        (item.locationId && l.id === item.locationId) ||
        (item.locationId && `${l.floor || ''}#${l.zone || ''}#${l.area || ''}`.toLowerCase() === item.locationId.toLowerCase())
      );
      const effectiveLocId = matchLoc ? matchLoc.id : (item.locationId || null);

      // Check if line exists in this box
      const existingLine = newLines.find(
        (l) => l.cellId === matchCell!.id && (l.locationId ?? null) === (effectiveLocId ?? null)
      );
      if (existingLine) {
        if (!touchedLines.has(existingLine)) {
          existingLine.qty = item.qty;
          touchedLines.add(existingLine);
        } else {
          existingLine.qty += item.qty;
        }
        existingLine.remark = item.remark || existingLine.remark;
        if (effectiveLocId) existingLine.locationId = effectiveLocId;
      } else {
        const newLine: BoxLine = {
          cellId: matchCell.id,
          qty: item.qty,
          areas: [],
          remark: item.remark || '',
          locationId: effectiveLocId,
          lightNo: item.lightNo,
        };
        touchedLines.add(newLine);
        newLines.push(newLine);
      }
    }

    // Replace box lines with imported lines
    box.lines = newLines;
  }

  // Process imported locations
  if (opts.locations && opts.locations.length > 0) {
    const locGroups = new Map<string, ImportedLocation[]>();
    for (const loc of opts.locations) {
      const key = loc.drawingNo.trim().toLowerCase();
      const arr = locGroups.get(key) || [];
      arr.push(loc);
      locGroups.set(key, arr);
    }

    for (const drawing of newDrawings) {
      const key = drawing.drawingNo.trim().toLowerCase();
      if (locGroups.has(key)) {
        const importedLocs = locGroups.get(key)!;
        drawing.locations = assignLightNumbers(importedLocs.map((l) => {
          const existingLoc = drawing.locations?.find(
            (el) =>
              (l.id && el.id === l.id) ||
              (el.floor === l.floor && el.zone === l.zone && el.area === l.area && el.type === l.type)
          );
          const locId = l.id || existingLoc?.id || uuid();
          return {
            id: locId,
            type: l.type,
            floor: l.floor,
            zone: l.zone,
            area: l.area,
            qty: l.qty,
            lightNo: l.lightNo || existingLoc?.lightNo,
            unitNumbers: existingLoc?.unitNumbers,
            raw: {
              type: l.type || undefined,
              floor: l.floor || undefined,
              zone: l.zone || undefined,
              area: l.area || undefined,
              qty: l.qty !== null ? String(l.qty) : undefined,
            },
          };
        }));
        drawing.areas = drawing.locations.map((l) => ({
          name: [l.floor, l.zone ? `Zone ${l.zone}` : '', l.area].filter(Boolean).join(' - ') || l.area || '-',
          qty: l.qty !== null && l.qty > 0 ? l.qty : 1,
          floor: l.floor || undefined,
          zone: l.zone || undefined,
          area: l.area || undefined,
          type: l.type || undefined,
        }));
        changed++;
        locGroups.delete(key);
      }
    }

    // Any drawings in imported locations that don't exist yet
    for (const [key, locs] of locGroups) {
      const drwNo = locs[0]?.drawingNo || key;
      const newDwg: Drawing = {
        ...createBlankDrawing(),
        drawingNo: drwNo,
        qty: locs.reduce((s, l) => s + (l.qty || 1), 0) || 1,
        locations: assignLightNumbers(locs.map((l) => ({
          id: l.id || uuid(),
          type: l.type,
          floor: l.floor,
          zone: l.zone,
          area: l.area,
          qty: l.qty,
          lightNo: l.lightNo,
        }))),
        areas: locs.map((l) => ({
          name: [l.floor, l.zone ? `Zone ${l.zone}` : '', l.area].filter(Boolean).join(' - ') || l.area || '-',
          qty: l.qty !== null && l.qty > 0 ? l.qty : 1,
          floor: l.floor || undefined,
          zone: l.zone || undefined,
          area: l.area || undefined,
          type: l.type || undefined,
        })),
      };
      newDrawings.push(newDwg);
      added++;
    }
  }

  // Recalculate remaining qty for all cells
  // Sum packed across ALL boxes for each cell
  const packedTotals = new Map<string, number>();
  for (const box of newBoxes) {
    for (const line of box.lines) {
      packedTotals.set(line.cellId, (packedTotals.get(line.cellId) || 0) + line.qty);
    }
  }
  for (const cell of newCells) {
    const packed = packedTotals.get(cell.id) || 0;
    cell.remainingQty = Math.max(0, cell.totalQty - packed);
  }

  let finalPallets: Pallet[] = [];
  if (opts.pallets && opts.pallets.length > 0) {
    finalPallets = structuredClone(opts.pallets);
  } else if (mode === 'merge' && opts.currentPallets && opts.currentPallets.length > 0) {
    finalPallets = structuredClone(opts.currentPallets);
  }

  // Assign boxes to pallets based on palletName or palletId in imported rows
  for (const [boxKey, items] of boxGroups) {
    const firstItem = items[0]!;
    const box = newBoxes.find((b) => b.id === boxKey || b.name === firstItem.boxLabel);
    if (!box) continue;

    const pName = items.find((it) => it.palletName)?.palletName;
    const pId = items.find((it) => it.palletId)?.palletId;
    if (pName || pId) {
      let target = finalPallets.find((p) => (pId && p.id === pId) || (pName && p.name.toLowerCase() === pName.toLowerCase()));
      if (!target && pName && pName !== '-') {
        target = {
          id: pId || uuid(),
          name: pName,
          l: '',
          b: '',
          h: '',
          weight: '',
          remarks: '',
          boxIds: [],
        };
        finalPallets.push(target);
      }
      if (target && !target.boxIds.includes(box.id)) {
        target.boxIds.push(box.id);
      }
    }
  }

  // Ensure no box is in more than one pallet and dead IDs are pruned
  const assigned = new Set<string>();
  for (const p of finalPallets) {
    p.boxIds = p.boxIds.filter((id) => {
      if (assigned.has(id)) return false;
      const exists = newBoxes.some((b) => b.id === id);
      if (exists) {
        assigned.add(id);
        return true;
      }
      return false;
    });
  }

  const jobCard = rows.find(r => r.jobCard)?.jobCard || '';

  return {
    drawings: newDrawings,
    cells: newCells,
    boxes: newBoxes,
    pallets: finalPallets,
    added,
    changed,
    removed: 0,
    rejected,
    jobCardNo: jobCard,
  };
}
