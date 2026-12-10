import React, { useState } from 'react';
import { useDraggable } from '@dnd-kit/core';
import type { SectionCell } from '../model/types';
import { useStore } from '../store/store';
import { Check, Edit2, GripVertical, CheckCircle2, X } from 'lucide-react';

interface SectionCellItemProps {
  cell: SectionCell;
  drawingNo: string;
  type?: string;
  area?: string;
  isSelected?: boolean;
  onToggleSelect?: (e: React.MouseEvent) => void;
}

// Generate a deterministic soft pastel tint from drawing number for visual isolation
function getDrawingColorTint(dwgNo: string): { bg: string; text: string; border: string } {
  let hash = 0;
  for (let i = 0; i < dwgNo.length; i++) {
    hash = dwgNo.charCodeAt(i) + ((hash << 5) - hash);
  }
  const hues = [190, 215, 260, 160, 35, 330];
  const hue = hues[Math.abs(hash) % hues.length];
  return {
    bg: `hsl(${hue}, 45%, 96%)`,
    text: `hsl(${hue}, 70%, 25%)`,
    border: `hsl(${hue}, 40%, 82%)`,
  };
}

export const SectionCellItem: React.FC<SectionCellItemProps> = ({
  cell,
  drawingNo,
  type,
  area,
  isSelected = false,
  onToggleSelect,
}) => {
  const { packCell, boxes, updateSectionCell } = useStore();
  const isFullyPacked = cell.remainingQty === 0;

  const [isEditing, setIsEditing] = useState(false);
  const [editLabel, setEditLabel] = useState(cell.label);
  const [editLength, setEditLength] = useState(String(cell.length || ''));

  const tint = getDrawingColorTint(drawingNo);

  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `cell-${cell.id}`,
    disabled: isFullyPacked || isEditing,
    data: {
      type: 'cell',
      cellId: cell.id,
      drawingId: cell.drawingId,
      drawingNo,
      label: cell.label,
      length: cell.length,
      remainingQty: cell.remainingQty,
      cellType: cell.type || type,
      area: cell.area || area,
    },
  });

  const handleQuickPack = (e: React.MouseEvent, boxId: string) => {
    e.stopPropagation();
    packCell(cell.id, boxId, e.altKey ? cell.remainingQty : 1);
  };

  const handleSaveEdit = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (editLabel.trim()) {
      updateSectionCell(cell.id, {
        label: editLabel.trim(),
        length: parseFloat(editLength) || 0,
      });
    }
    setIsEditing(false);
  };

  const handleCancelEdit = (e: React.MouseEvent) => {
    e.stopPropagation();
    setEditLabel(cell.label);
    setEditLength(String(cell.length || ''));
    setIsEditing(false);
  };

  const displayType = cell.type || type;
  const displayArea = cell.area || area;

  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...(!isFullyPacked && !isEditing ? listeners : {})}
      onClick={!isEditing ? onToggleSelect : undefined}
      className={`relative select-none border rounded-[6px] p-3 transition-all duration-150 flex flex-col justify-between ${
        isFullyPacked
          ? 'bg-surface-2 border-token text-muted opacity-60 cursor-default'
          : isDragging
            ? 'opacity-30 border-primary bg-tint-primary shadow-md'
            : isSelected
              ? 'border-primary ring-2 ring-primary/40 bg-surface cursor-grab active:cursor-grabbing shadow-sm'
              : 'border-token bg-surface hover:border-primary hover:shadow-sm cursor-grab active:cursor-grabbing'
      }`}
    >
      {/* Top: Isolated Drawing No & Section details */}
      <div className="flex items-start justify-between gap-1.5 mb-2">
        <div className="flex flex-col gap-1 min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            {/* Drawing Number Badge with Visual Isolation Tint */}
            <span
              style={{
                backgroundColor: tint.bg,
                color: tint.text,
                borderColor: tint.border,
              }}
              className="font-mono text-xs font-bold px-2 py-0.5 rounded-[3px] border shadow-2xs truncate max-w-[120px]"
              title={`Drawing: ${drawingNo}`}
            >
              {drawingNo}
            </span>

            {/* Section Label (Editable) */}
            {isEditing ? (
              <input
                type="text"
                value={editLabel}
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => setEditLabel(e.target.value)}
                className="font-mono text-xs font-bold w-12 px-1.5 py-0.5 border border-primary rounded-[2px] bg-surface text-main"
              />
            ) : (
              <span className="font-mono text-xs font-bold px-1.5 py-0.5 bg-surface-2 border border-token rounded-[3px] text-primary-token">
                {cell.label}
              </span>
            )}

            {/* Length (Editable) */}
            {isEditing ? (
              <input
                type="text"
                value={editLength}
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => setEditLength(e.target.value)}
                placeholder="Length"
                className="font-mono text-xs w-16 px-1.5 py-0.5 border border-primary rounded-[2px] bg-surface text-main"
              />
            ) : (
              cell.length > 0 ? (
                <span className="font-mono text-xs text-muted bg-surface-2 px-1.5 py-0.5 rounded-[2px] border border-token">
                  {cell.length}mm
                </span>
              ) : null
            )}

            {cell.partsNote && (
              <span
                className="text-xs font-mono text-primary-token bg-tint-primary px-2 py-0.5 rounded-[2px] border border-primary/20 truncate max-w-[180px]"
                title={`Parts: ${cell.partsNote}`}
              >
                {cell.partsNote}
              </span>
            )}
          </div>

          {/* Type & Area Badges */}
          <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
            {displayType && (
              <span className="text-xs text-muted px-2 py-0.5 bg-surface-2 rounded-[2px] border border-token">
                {displayType}
              </span>
            )}
            {displayArea && (
              <span className="text-xs text-primary-token px-2 py-0.5 bg-tint-primary rounded-[2px] border border-primary/20 truncate max-w-[120px]">
                {displayArea}
              </span>
            )}
          </div>
        </div>

        {/* Edit Button */}
        <div className="flex items-center gap-1 shrink-0">
          {isEditing ? (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={handleSaveEdit}
                className="p-1.5 bg-primary-token text-on-primary rounded-[2px]"
                title="Save section details"
              >
                <Check size={14} />
              </button>
              <button
                type="button"
                onClick={handleCancelEdit}
                className="p-1.5 text-muted hover:bg-surface-2 rounded-[2px]"
                title="Cancel"
              >
                <X size={14} />
              </button>
            </div>
          ) : (
            !isFullyPacked && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setIsEditing(true);
                }}
                className="p-1.5 text-muted hover:text-main hover:bg-surface-2 rounded-[2px] transition-colors"
                title="Edit section label or length"
              >
                <Edit2 size={14} />
              </button>
            )
          )}
        </div>
      </div>

      {/* Bottom: Quantity Status & Drag Indicator */}
      <div className="flex items-center justify-between mt-2 pt-2 border-t border-token">
        {/* Status text */}
        {isFullyPacked ? (
          <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
            <CheckCircle2 size={14} />
            <span>Already in box</span>
          </div>
        ) : (
          <div className="flex items-center gap-1.5 text-xs text-muted">
            <GripVertical size={14} className="text-muted" />
            <span>{cell.remainingQty} of {cell.totalQty} available</span>
          </div>
        )}

        {/* Quantity Badge */}
        <div
          className={`font-mono text-xs font-bold px-2.5 py-0.5 rounded-[3px] border shadow-2xs transition-colors ${
            isFullyPacked
              ? 'bg-surface-2 text-muted border-token'
              : 'bg-primary-token text-on-primary border-primary'
          }`}
          title={isFullyPacked ? '0 remaining (fully packed)' : `${cell.remainingQty} units available to pack`}
        >
          {isFullyPacked ? 'x0' : `x${cell.remainingQty}`}
        </div>
      </div>

      {/* Quick Pack Option (Touch / Click Accessible) */}
      {!isFullyPacked && boxes.length > 0 && (
        <div className="mt-2 pt-1.5 border-t border-dashed border-token flex items-center justify-between text-xs">
          <span className="text-muted text-xs">Pack 1 into:</span>
          <div className="flex items-center gap-1 flex-wrap">
            {boxes.slice(0, 3).map((box) => (
              <button
                key={box.id}
                type="button"
                onClick={(e) => handleQuickPack(e, box.id)}
                title={`Pack 1 unit into ${box.name} (Hold Alt to pack all ${cell.remainingQty})`}
                className="px-2 py-1 bg-surface-2 hover:bg-primary-token hover:text-on-primary rounded-[3px] text-xs font-mono border border-token transition-colors"
              >
                +{box.name.replace(/Box\s*/i, 'B')}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
