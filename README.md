# Packing List Creator – Light Forms

A web application designed for the packing and dispatch team of Light Forms lighting factory. It accepts combined production drawing PDFs, creates section cells for each section, enables drag-and-drop packing into custom boxes, calculates box lengths and freight estimates, and exports formatted Excel packing lists and A4 print sheets.

---

## 1. How to Run

### Development Server
```bash
npm install
npm run dev
```
Open `http://localhost:5173` in your browser.

### Running Automated Tests
```bash
npm run test
```
To run tests in watch mode during development:
```bash
npm run test:watch
```

### Building for Production
```bash
npm run build
npm run preview
```

---

## 2. How to Add a Parser Field

The PDF parsing logic is located in `src/model/parser.ts`. To add extraction for a new field:

1. **Define the Field in Types** (`src/model/types.ts`):
   - Add the property to `Drawing` and `ParsedDrawing` interfaces (e.g. `finish?: string`).

2. **Add a Parsing Function** (`src/model/parser.ts`):
   - Write a pure extraction function using regex:
     ```typescript
     export function parseFinish(text: string): string {
       const match = text.match(/\bFinish\s*[:=]?\s*([A-Za-z0-9\-]+)/i);
       return match && match[1] ? match[1].trim() : '';
     }
     ```

3. **Wire into `parsePage`** (`src/model/parser.ts`):
   - Call the function inside `parsePage(text: string)`.
   - If the value is empty, append to `unparsedFields.push('finish')` so the UI automatically highlights the field in amber for manual packer input.

4. **Add a Unit Test** (`src/model/__tests__/parser.test.ts`):
   - Add test cases covering present, missing, and malformed field strings.

5. **Expose in Review and Drawing Card UI**:
   - `src/components/ReviewView.tsx` will display and allow editing of the extracted field.
   - `src/components/DrawingCard.tsx` will display and allow inline editing on the drawing card.

---

## 3. How to Change the Excel Template

The Excel exporter is **100% driven by ONE file**: `src/export/template.config.ts`.
You can change the company title, header fields, column order, column widths, and table columns without modifying any export code.

### Template Config: `src/export/template.config.ts`
```typescript
export const TEMPLATE_CONFIG: ExportTemplateConfig = {
  sheetName: 'Packing List',
  companyName: 'Light Forms',
  title: 'PRODUCTION PACKING LIST',
  headers: [
    { key: 'leadCode', label: 'Lead Code' },
    { key: 'client', label: 'Client' },
    { key: 'packingListNo', label: 'Packing List No.' },
    { key: 'date', label: 'Date' },
  ],
  columns: [
    { key: 'boxName', header: 'Box No.', width: 14, align: 'left' },
    { key: 'drawingNo', header: 'Drawing No.', width: 18, align: 'left' },
    { key: 'productName', header: 'Product', width: 22, align: 'left' },
    { key: 'sectionLabel', header: 'Section', width: 12, align: 'center' },
    { key: 'sectionLength', header: 'Length (mm)', width: 16, align: 'right' },
    { key: 'area', header: 'Area', width: 24, align: 'left' },
    { key: 'qty', header: 'Qty', width: 10, align: 'right' },
    { key: 'remarks', header: 'Remarks', width: 20, align: 'left' },
  ],
};
```

- To **change column titles or widths**: edit the `header` or `width` property in `columns`.
- To **reorder columns**: reorder items in the `columns` array.
- To **add new metadata fields**: add entries to the `headers` array.

---

## 4. BarTender Label Export

`Export for BarTender (.xlsx)` writes **one row per box** to `Sheet1` (rows 1-4 empty, headers on row 5). Every cell is a **single comma-separated line** — never one item per line. When a box contains more than one drawing or section:

- `section` becomes e.g. `S1, S2, S3, S4` or `6792 S5, 6793 S1, 6794 S1`.
- `rev` lists one rev per drawing, in the same order: e.g. `A, A, B` for three drawings. It is not collapsed to a single `A`.
- `light no.` becomes e.g. `1` (deduplicated) or `6727: 1-2, 6731: 1-3` for multiple drawings. The drawing prefix is required because light numbers restart at 1 for every drawing.
- `length` becomes e.g. `2403, 2402`, aligned with the section order.
- `code.` bullets are ordered to match the section/drawing order.
- `contents` (last column) spells out the full pairing explicitly, still on one line:
  `S1 (Light 1), S2 (Light 1), S3 (Light 1), S4 (Light 1)`

A single-drawing, single-section box still exports the compact values (`S1`, `1-2`, `1111`). Pallet labels are unchanged and use the separate `Pallets` sheet.

## 5. Test Results Summary

Automated tests are located in `/src/model/__tests__` and execute with Vitest.

### Test Suites & Status:
- `src/model/__tests__/parser.test.ts` (21 tests) — **PASS**
  - Text extraction, drawing number parsing, leading digit removal, revision parsing, quantity parsing, section counts, area rows, lead codes, client names, unparsed field tracking.
- `src/model/__tests__/areas.test.ts` (7 tests) — **PASS**
  - Ordered room/area allocation across packed units, multiple areas, boundary limits.
- `src/model/__tests__/boxes.test.ts` (14 tests) — **PASS**
  - Sequential naming (`Box 1`, `Box 2`...), line addition, line quantity decrement/increment, line transfer between boxes, box deletion returning quantities to cells.
- `src/model/__tests__/cells.test.ts` (13 tests) — **PASS**
  - One cell per section per drawing (not per unit), compound lengths (`437+469`), safe decrement/increment, underflow/overflow prevention.
- `src/model/__tests__/drawings.test.ts` (9 tests) — **PASS**
  - Drawing creation, normalized case-insensitive uniqueness check, duplicate detection.
- `src/model/__tests__/validation.test.ts` (9 tests) — **PASS**
  - Uniqueness validation, boxed quantity detection, unpacked item summaries, all-packed export validation.
- `src/model/__tests__/freight.test.ts` (9 tests) — **PASS**
  - Longest section + configurable margin box length suggestions, volumetric weight formulas (`mm`, `cm`, `in`), chargeable weight, freight rate calculations, aggregation.
- `src/model/__tests__/phase1.test.ts` (5 tests) — **PASS**
  - Full fixture integration verification (5 drawings, 17 units), dragging S1 of 6594 twice giving `x0` and box line `6594 | S1 | x2`, duplicate PDF import protection, live rename blocking, section line separation without merging across drawing numbers.

**Total: 8 test files, 87 unit and integration tests — 87 PASSED, 0 FAILED.**
