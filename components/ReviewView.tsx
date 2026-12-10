import React from 'react';
import { useStore } from '../store/store';
import { Check, AlertTriangle, ArrowLeft, Trash2, Plus } from 'lucide-react';
import { validateDrawingNoUnique } from '../model/validation';

export const ReviewView: React.FC = () => {
  const {
    parsedDrawings,
    updateParsedDrawing,
    confirmImport,
    setView,
    setParsedDrawings,
    drawings: existingDrawings,
  } = useStore();

  const handleRemove = (index: number) => {
    const updated = parsedDrawings.filter((_, i) => i !== index);
    setParsedDrawings(updated);
    if (updated.length === 0) {
      setView('upload');
    }
  };

  const handleAddArea = (index: number) => {
    const current = parsedDrawings[index];
    if (!current) return;
    const areas = [...current.areas, { name: 'Area', qty: 1 }];
    const unparsed = (current.unparsedFields || []).filter((f: string) => f !== 'areas');
    updateParsedDrawing(index, { areas, unparsedFields: unparsed });
  };

  const handleUpdateArea = (
    drawingIndex: number,
    areaIndex: number,
    field: 'name' | 'qty',
    value: string | number,
  ) => {
    const current = parsedDrawings[drawingIndex];
    if (!current) return;
    const currentArea = current.areas[areaIndex];
    if (!currentArea) return;
    const areas = [...current.areas];
    areas[areaIndex] = {
      name: field === 'name' ? String(value) : currentArea.name,
      qty: field === 'qty' ? Number(value) || 1 : currentArea.qty,
    };
    updateParsedDrawing(drawingIndex, { areas });
  };

  const handleRemoveArea = (drawingIndex: number, areaIndex: number) => {
    const current = parsedDrawings[drawingIndex];
    if (!current) return;
    const areas = current.areas.filter((_: unknown, i: number) => i !== areaIndex);
    updateParsedDrawing(drawingIndex, { areas });
  };

  // Validation: Every drawing must have a non-empty, unique drawingNo
  const validationErrors: string[] = [];
  parsedDrawings.forEach((pd, idx) => {
    if (!pd.drawingNo.trim()) {
      validationErrors.push(`Drawing #${idx + 1} is missing a Drawing Number.`);
    } else {
      const dupCheck = validateDrawingNoUnique(pd.drawingNo, existingDrawings);
      if (!dupCheck.valid) {
        validationErrors.push(`Drawing #${idx + 1} (${pd.drawingNo}): ${dupCheck.message}`);
      }
      // Check duplicate among parsedDrawings
      const internalDup = parsedDrawings.some(
        (other, otherIdx) =>
          otherIdx !== idx &&
          other.drawingNo.trim().toLowerCase() === pd.drawingNo.trim().toLowerCase(),
      );
      if (internalDup) {
        validationErrors.push(`Drawing #${idx + 1} (${pd.drawingNo}) is duplicated in this batch.`);
      }
    }
    if (pd.qty === null || pd.qty <= 0) {
      validationErrors.push(`Drawing ${pd.drawingNo || `#${idx + 1}`} is missing valid Quantity.`);
    }
  });

  const canConfirm = validationErrors.length === 0 && parsedDrawings.length > 0;

  return (
    <div className="max-w-6xl mx-auto px-4 py-8">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 mb-6 border-b border-token">
        <div>
          <h1 className="text-xl font-bold text-main">Review Extracted Drawing Data</h1>
          <p className="text-xs text-muted mt-0.5">
            Review parsed values from your PDF. Fields requiring manual entry are highlighted in amber.
            Cells will be generated upon confirmation.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setView('upload')}
            className="btn-base flex items-center gap-1.5 px-3.5 py-1.5 text-xs text-muted hover:text-main hover:bg-surface-2 rounded-lg border border-token transition-colors cursor-pointer"
          >
            <ArrowLeft size={15} />
            <span>Back to Upload</span>
          </button>

          <button
            type="button"
            disabled={!canConfirm}
            onClick={confirmImport}
            className="btn-base flex items-center gap-2 px-4 py-1.5 bg-primary-token hover:opacity-90 disabled:opacity-40 text-on-primary rounded-lg text-xs font-semibold transition-opacity shadow-sm cursor-pointer"
          >
            <Check size={15} />
            <span>Confirm & Generate Cells ({parsedDrawings.length} drawings)</span>
          </button>
        </div>
      </div>

      {/* Validation warning banner */}
      {validationErrors.length > 0 && (
        <div className="mb-6 p-4 bg-tint-warning border border-amber-500/40 rounded-xl text-xs text-amber-800 dark:text-amber-300">
          <div className="font-semibold flex items-center gap-2 mb-1.5">
            <AlertTriangle size={16} />
            <span>Please resolve the following required fields before proceeding:</span>
          </div>
          <ul className="list-disc list-inside space-y-1 ml-2">
            {validationErrors.map((err, i) => (
              <li key={i}>{err}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Extracted Drawings Cards */}
      <div className="space-y-4">
        {parsedDrawings.map((drawing, idx) => {
          const isMissingNo = !drawing.drawingNo.trim();
          const isMissingQty = drawing.qty === null || drawing.qty <= 0;
          const isMissingSections = !drawing.sectionsCount || drawing.sectionsCount <= 0;

          return (
            <div
              key={idx}
              className="bg-surface border border-token rounded-xl p-5 shadow-sm space-y-4 text-main"
            >
              <div className="flex items-center justify-between pb-3 border-b border-token">
                <div className="flex items-center gap-3">
                  <span className="text-xs font-bold text-muted font-mono">#{idx + 1}</span>
                  <div className="flex items-center gap-2">
                    <label className="col-header text-muted">DRW NO:</label>
                    <input
                      type="text"
                      placeholder="e.g. 6594"
                      value={drawing.drawingNo}
                      onChange={(e) => {
                        const val = e.target.value;
                        const unparsed = (drawing.unparsedFields || []).filter((f: string) => f !== 'drawingNo');
                        updateParsedDrawing(idx, { drawingNo: val, unparsedFields: unparsed });
                      }}
                      className={`input-base font-mono text-sm font-bold px-2.5 py-1 ${
                        isMissingNo
                          ? 'border-amber-500 bg-tint-warning focus:ring-1 focus:ring-amber-500'
                          : ''
                      }`}
                    />
                  </div>

                  <div className="flex items-center gap-2">
                    <label className="col-header text-muted">Rev:</label>
                    <input
                      type="text"
                      placeholder="A"
                      value={drawing.rev}
                      onChange={(e) => updateParsedDrawing(idx, { rev: e.target.value })}
                      className="input-base font-mono text-xs w-16 px-2 py-1"
                    />
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => handleRemove(idx)}
                  className="text-muted hover:text-rose-600 p-2 rounded-lg hover:bg-surface-2 transition-colors cursor-pointer"
                  title="Remove this drawing"
                >
                  <Trash2 size={16} />
                </button>
              </div>

              {/* Grid of details */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
                <div>
                  <label className="col-header text-muted block mb-1">Product Name</label>
                  <input
                    type="text"
                    placeholder="Product code"
                    value={drawing.productName}
                    onChange={(e) => updateParsedDrawing(idx, { productName: e.target.value })}
                    className="input-base w-full px-2.5 py-1.5"
                  />
                </div>

                <div>
                  <label className="col-header text-muted block mb-1">Quantity (Units)</label>
                  <input
                    type="number"
                    min="1"
                    placeholder="1"
                    value={drawing.qty ?? ''}
                    onChange={(e) => {
                      const val = e.target.value ? parseInt(e.target.value, 10) : null;
                      const unparsed = (drawing.unparsedFields || []).filter((f: string) => f !== 'qty');
                      updateParsedDrawing(idx, { qty: val, unparsedFields: unparsed });
                    }}
                    className={`input-base w-full font-mono font-bold px-2.5 py-1.5 ${
                      isMissingQty
                        ? 'border-amber-500 bg-tint-warning'
                        : ''
                    }`}
                  />
                </div>

                <div>
                  <label className="col-header text-muted block mb-1">Ship in Sections</label>
                  <input
                    type="number"
                    min="1"
                    placeholder="1"
                    value={drawing.sectionsCount ?? ''}
                    onChange={(e) => {
                      const val = e.target.value ? parseInt(e.target.value, 10) : null;
                      const unparsed = (drawing.unparsedFields || []).filter((f: string) => f !== 'sectionsCount');
                      updateParsedDrawing(idx, { sectionsCount: val, unparsedFields: unparsed });
                    }}
                    className={`input-base w-full font-mono px-2.5 py-1.5 ${
                      isMissingSections
                        ? 'border-amber-500 bg-tint-warning'
                        : ''
                    }`}
                  />
                </div>

                <div>
                  <label className="col-header text-muted block mb-1">Lead Code</label>
                  <input
                    type="text"
                    placeholder="Lead Code"
                    value={drawing.leadCode}
                    onChange={(e) => updateParsedDrawing(idx, { leadCode: e.target.value })}
                    className="input-base w-full font-mono px-2.5 py-1.5"
                  />
                </div>
              </div>

              {/* Client & Areas */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs pt-2">
                <div>
                  <label className="col-header text-muted block mb-1">Client</label>
                  <input
                    type="text"
                    placeholder="Client Name"
                    value={drawing.client}
                    onChange={(e) => updateParsedDrawing(idx, { client: e.target.value })}
                    className="input-base w-full px-2.5 py-1.5"
                  />
                </div>

                {/* Areas Table */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="col-header text-muted">Area Allocations</label>
                    <button
                      type="button"
                      onClick={() => handleAddArea(idx)}
                      className="inline-flex items-center gap-1 text-xs text-primary-token hover:underline font-semibold cursor-pointer"
                    >
                      <Plus size={14} />
                      <span>Add Area</span>
                    </button>
                  </div>

                  {drawing.areas.length === 0 ? (
                    <div className="text-xs text-muted italic py-1">
                      No specific areas parsed. Click &quot;Add Area&quot; to assign rooms.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {drawing.areas.map((area: { name: string; qty: number }, aIdx: number) => (
                        <div key={aIdx} className="flex items-center gap-2">
                          <input
                            type="text"
                            placeholder="e.g. Bedroom 1"
                            value={area.name}
                            onChange={(e) => handleUpdateArea(idx, aIdx, 'name', e.target.value)}
                            className="input-base flex-1 px-2.5 py-1 text-xs"
                          />
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs text-muted">x</span>
                            <input
                              type="number"
                              min="1"
                              value={area.qty}
                              onChange={(e) => handleUpdateArea(idx, aIdx, 'qty', e.target.value)}
                              className="input-base w-16 font-mono px-2 py-1 text-xs"
                            />
                          </div>
                          <button
                            type="button"
                            onClick={() => handleRemoveArea(idx, aIdx)}
                            className="text-muted hover:text-rose-600 p-1.5 rounded-md hover:bg-surface-2 transition-colors cursor-pointer"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
