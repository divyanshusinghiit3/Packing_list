import type { Box, SectionCell } from './types';

/**
 * Parses a length string (including compound forms like "437+469") into millimetres.
 */
export function parseLengthValue(raw?: string | number | null): number {
  if (typeof raw === 'number') return isFinite(raw) ? raw : 0;
  if (!raw) return 0;
  const trimmed = String(raw).trim();
  if (!trimmed) return 0;
  const parts = trimmed.split('+').map((p) => parseFloat(p.trim()));
  let sum = 0;
  for (const val of parts) {
    if (!isNaN(val) && isFinite(val)) sum += val;
  }
  return sum;
}

/**
 * Suggests a straight box length (mm) from the longest section in a box plus margin.
 */
export function suggestBoxLength(
  box: Box,
  cells: SectionCell[],
  marginMm = 50,
): number | null {
  if (!box.lines || box.lines.length === 0) return null;
  const cellMap = new Map(cells.map((c) => [c.id, c]));
  let maxLen = 0;
  for (const line of box.lines) {
    const cell = cellMap.get(line.cellId);
    if (!cell) continue;
    const len = parseLengthValue(cell.length as unknown as string | number);
    if (len > maxLen) maxLen = len;
  }
  return maxLen > 0 ? maxLen + marginMm : null;
}

export interface FreightCalculation {
  volumetricWeight: number | null;
  chargeableWeight: number | null;
  estimatedCost: number | null;
}

export function calculateBoxFreight(
  dims: Box['dims'] | undefined | null,
  actualWeightKg: number | null | undefined,
  volumetricDivisor: number | null | undefined,
  ratePerKg: number | null | undefined,
): FreightCalculation {
  if (!dims || dims.l <= 0 || dims.w <= 0 || dims.h <= 0 || !volumetricDivisor || volumetricDivisor <= 0) {
    return {
      volumetricWeight: null,
      chargeableWeight: actualWeightKg ?? null,
      estimatedCost: null,
    };
  }

  let volWeight = 0;
  const unit = dims.unit.toLowerCase();
  if (unit === 'mm') {
    volWeight = (dims.l * dims.w * dims.h) / (volumetricDivisor * 1000);
  } else if (unit === 'cm') {
    volWeight = (dims.l * dims.w * dims.h) / volumetricDivisor;
  } else if (unit === 'in') {
    volWeight = (dims.l * dims.w * dims.h * 16.387064) / volumetricDivisor;
  } else {
    volWeight = (dims.l * dims.w * dims.h) / volumetricDivisor;
  }

  volWeight = Math.round(volWeight * 100) / 100;
  const chargeable = Math.max(actualWeightKg ?? 0, volWeight);
  let cost: number | null = null;
  if (ratePerKg && ratePerKg > 0) {
    cost = Math.round(chargeable * ratePerKg * 100) / 100;
  }

  return {
    volumetricWeight: volWeight,
    chargeableWeight: chargeable,
    estimatedCost: cost,
  };
}

export interface TotalFreightSummary {
  totalVolumetricWeight: number | null;
  totalChargeableWeight: number | null;
  totalCost: number | null;
}

export function calculateTotalFreight(
  boxes: Box[],
  volumetricDivisor: number | null | undefined,
  ratePerKg: number | null | undefined,
): TotalFreightSummary {
  let hasData = false;
  let totalVol = 0;
  let totalChargeable = 0;
  let totalCost: number | null = null;

  for (const box of boxes) {
    if (!box.dims) continue;
    const res = calculateBoxFreight(box.dims, box.weight ?? null, volumetricDivisor, ratePerKg);
    if (res.volumetricWeight !== null) {
      hasData = true;
      totalVol += res.volumetricWeight;
      totalChargeable += res.chargeableWeight || 0;
      if (res.estimatedCost !== null) {
        totalCost = (totalCost ?? 0) + res.estimatedCost;
      }
    }
  }

  if (!hasData) {
    return {
      totalVolumetricWeight: null,
      totalChargeableWeight: null,
      totalCost: null,
    };
  }

  return {
    totalVolumetricWeight: Math.round(totalVol * 100) / 100,
    totalChargeableWeight: Math.round(totalChargeable * 100) / 100,
    totalCost: totalCost === null ? null : Math.round(totalCost * 100) / 100,
  };
}
