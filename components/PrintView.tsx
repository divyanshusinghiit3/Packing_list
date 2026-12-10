import React from 'react';
import { useStore } from '../store/store';
import { Printer, ArrowLeft } from 'lucide-react';

interface PrintViewProps {
  onClose: () => void;
}

export const PrintView: React.FC<PrintViewProps> = ({ onClose }) => {
  const { drawings, cells, boxes, currentListName, config, jobCardNo } = useStore();

  const cellMap = new Map<string, (typeof cells)[0]>();
  for (const c of cells) cellMap.set(c.id, c);

  const drawingMap = new Map<string, (typeof drawings)[0]>();
  for (const d of drawings) drawingMap.set(d.id, d);

  const sample = drawings[0];
  const effectiveJobCard = jobCardNo || sample?.job || '–';
  const leadCode = sample?.leadCode || '–';
  const client = sample?.client || '–';
  const currentDate = new Date().toLocaleDateString('en-GB');

  const unpackedCells = cells.filter((c) => c.remainingQty > 0);

  return (
    <div className="min-h-screen bg-white text-black p-8 font-sans">
      {/* Screen toolbar (hidden in print) */}
      <div className="print:hidden max-w-4xl mx-auto mb-8 p-4 bg-gray-50 border border-gray-300 rounded-lg flex items-center justify-between">
        <button
          type="button"
          onClick={onClose}
          className="flex items-center gap-1.5 px-3 py-1.5 text-xs text-black bg-white border border-gray-300 rounded-md hover:bg-gray-100 cursor-pointer"
        >
          <ArrowLeft size={14} />
          <span>Back to App</span>
        </button>

        <div className="flex items-center gap-3">
          <span className="text-xs text-gray-600">A4 Landscape / Portrait Print Preview</span>
          <button
            type="button"
            onClick={() => window.print()}
            className="btn-base flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-600 rounded-md shadow-xs cursor-pointer"
          >
            <Printer size={14} />
            <span>Print Document</span>
          </button>
        </div>
      </div>

      {/* A4 Printable Document Container */}
      <div className="max-w-4xl mx-auto bg-white text-black">
        {/* Document Header */}
        <div className="border-b-2 border-black pb-4 mb-6">
          <div className="flex justify-between items-start">
            <div>
              <h1 className="text-2xl font-bold tracking-tight uppercase">
                {config.companyName || 'Light Forms'}
              </h1>
              <h2 className="text-xs font-semibold text-gray-700 tracking-wider uppercase mt-0.5">
                Production Dispatch Packing List
              </h2>
            </div>
            <div className="text-right font-mono text-xs">
              <div className="font-bold text-sm">{currentListName}</div>
              <div className="text-gray-600">Date: {currentDate}</div>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-4 mt-4 pt-3 border-t border-gray-300 text-xs">
            <div>
              <span className="font-semibold text-gray-600">Job Card No:</span>{' '}
              <span className="font-mono font-bold">{effectiveJobCard}</span>
            </div>
            <div>
              <span className="font-semibold text-gray-600">Lead Code:</span>{' '}
              <span className="font-mono font-bold">{leadCode}</span>
            </div>
            <div>
              <span className="font-semibold text-gray-600">Client:</span>{' '}
              <span className="font-bold">{client}</span>
            </div>
          </div>
        </div>

        {/* Boxes & Lines */}
        <div className="space-y-6">
          {boxes.map((box) => {
            if (box.lines.length === 0) return null;

            return (
              <div key={box.id} className="border border-black rounded-sm overflow-hidden page-break-inside-avoid">
                {/* Box Header Banner */}
                <div className="bg-gray-100 border-b border-black px-3 py-1.5 flex justify-between items-center text-xs">
                  <div>
                    <span className="font-bold font-mono text-sm">{box.name}</span>
                    {box.dims && (
                      <span className="font-normal font-sans text-gray-600 ml-2 text-xs">
                        ({box.dims.l}x{box.dims.w}x{box.dims.h} {box.dims.unit})
                      </span>
                    )}
                    {box.weight ? (
                      <span className="font-semibold font-sans text-gray-700 ml-2 text-xs">
                        · {box.weight} kg
                      </span>
                    ) : null}
                    {box.note && (
                      <span className="font-sans text-gray-600 ml-3 italic text-xs">
                        Note: {box.note}
                      </span>
                    )}
                  </div>
                  <div className="font-mono font-semibold text-xs">
                    {box.lines.reduce((s, l) => s + l.qty, 0)} units
                  </div>
                </div>

                {/* Table of items */}
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-gray-300 bg-gray-50 text-xs font-semibold text-gray-700">
                      <th className="py-1 px-3">Drawing No.</th>
                      <th className="py-1 px-3">Product</th>
                      <th className="py-1 px-3 text-center">Section</th>
                      <th className="py-1 px-3 text-right">Length</th>
                      <th className="py-1 px-3">Joints / Cuts</th>
                      <th className="py-1 px-3">Area / Room</th>
                      <th className="py-1 px-3">Remark</th>
                      <th className="py-1 px-3 text-right">Qty</th>
                    </tr>
                  </thead>
                  <tbody>
                    {box.lines.map((line) => {
                      const cell = cellMap.get(line.cellId);
                      const drawing = cell ? drawingMap.get(cell.drawingId) : undefined;
                      const joints = cell?.partsNote || (cell?.parts && cell.parts.length > 0 ? cell.parts.map(p => `EC-${p.ecNumber}: ${p.length}mm`).join(' + ') : '–');

                      return (
                        <tr key={line.cellId} className="border-b border-gray-200 last:border-b-0 font-mono text-xs">
                          <td className="py-1.5 px-3 font-bold">{drawing?.drawingNo || '–'}</td>
                          <td className="py-1.5 px-3 font-sans text-gray-800">{drawing?.productName || '–'}</td>
                          <td className="py-1.5 px-3 text-center font-bold">{cell?.label || '–'}</td>
                          <td className="py-1.5 px-3 text-right">{cell?.length ? `${cell.length}mm` : '–'}</td>
                          <td className="py-1.5 px-3 text-xs text-gray-700">{joints}</td>
                          <td className="py-1.5 px-3 font-sans">{line.areas.join(', ') || '–'}</td>
                          <td className="py-1.5 px-3 font-sans text-gray-600">{line.remark || '–'}</td>
                          <td className="py-1.5 px-3 text-right font-bold text-xs">{line.qty}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            );
          })}
        </div>

        {/* Unpacked Remainder Section */}
        {unpackedCells.length > 0 && (
          <div className="mt-8 border border-red-500 rounded-sm overflow-hidden page-break-inside-avoid">
            <div className="bg-red-50 text-red-900 border-b border-red-500 px-3 py-1.5 font-bold text-xs">
              UNPACKED ITEMS / REMAINING AT FACTORY ({unpackedCells.reduce((s, c) => s + c.remainingQty, 0)} units)
            </div>
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-red-200 bg-red-50/50 text-xs font-semibold text-red-800">
                  <th className="py-1 px-3">Drawing No.</th>
                  <th className="py-1 px-3">Section</th>
                  <th className="py-1 px-3 text-right">Length</th>
                  <th className="py-1 px-3">Joints / Cuts</th>
                  <th className="py-1 px-3 text-right">Remaining Qty</th>
                </tr>
              </thead>
              <tbody>
                {unpackedCells.map((c) => {
                  const drawing = drawingMap.get(c.drawingId);
                  const joints = c.partsNote || (c.parts && c.parts.length > 0 ? c.parts.map(p => `EC-${p.ecNumber}: ${p.length}mm`).join(' + ') : '–');
                  return (
                    <tr key={c.id} className="border-b border-red-100 last:border-b-0 font-mono text-xs text-red-700">
                      <td className="py-1 px-3 font-bold">{drawing?.drawingNo}</td>
                      <td className="py-1 px-3">{c.label}</td>
                      <td className="py-1 px-3 text-right">{c.length ? `${c.length}mm` : '–'}</td>
                      <td className="py-1 px-3 text-xs">{joints}</td>
                      <td className="py-1 px-3 text-right font-bold">{c.remainingQty}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Dispatch Sign-off Footer */}
        <div className="mt-12 pt-6 border-t-2 border-black grid grid-cols-3 gap-6 text-xs text-gray-700 page-break-inside-avoid">
          <div>
            <div className="font-semibold mb-6">Packed By:</div>
            <div className="border-b border-black w-48"></div>
          </div>
          <div>
            <div className="font-semibold mb-6">Checked By:</div>
            <div className="border-b border-black w-48"></div>
          </div>
          <div>
            <div className="font-semibold mb-6">Dispatch Date:</div>
            <div className="border-b border-black w-48"></div>
          </div>
        </div>
      </div>
    </div>
  );
};
