/**
 * Single source of truth for the Excel Packing List export template.
 * Modifying this file changes the exported layout, headers, and columns
 * without touching any other code.
 */

export interface HeaderFieldConfig {
  key: string;
  label: string;
}

export interface ColumnConfig {
  key:
    | 'boxName'
    | 'drawingNo'
    | 'productName'
    | 'sectionLabel'
    | 'sectionLength'
    | 'area'
    | 'qty'
    | 'remarks';
  header: string;
  width: number;
  align?: 'left' | 'center' | 'right';
}

export interface ExportTemplateConfig {
  sheetName: string;
  companyName: string;
  title: string;
  headers: HeaderFieldConfig[];
  columns: ColumnConfig[];
}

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
