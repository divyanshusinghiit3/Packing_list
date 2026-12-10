import { bentPaddingMm, DEFAULT_BENT_SETTINGS, type BentSettings } from './limits';
import { findMatchingTemplate, type PackingTemplate } from './packingTemplates';
import { calculatePackagingWeightKg } from './stacking';
import type { Segment } from './types';
import { getProfileConnectorSizeMm } from '../config/profileCatalog';

export type { Segment };

export interface Point2D {
  x: number;
  y: number;
}

export interface BoundingBox2D {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  width: number;
  height: number;
}

export interface JointTableRow {
  pos: string;
  interiorAngle: string;
  turn: string;
  dirDeg: number;
  connector: string;
  xContrib: number;
  yContrib: number;
}

// ---------------------------------------------------------------------------
// Step 3: Bent / Curved / Ring Helpers & Nesting
// ---------------------------------------------------------------------------

/**
 * Calculates plan dimensions for N nested identical L-pieces.
 * Each copy is offset by (profileWidthMm + nestGap) along the arms.
 */
export function computeNestedLPlan(
  arm1: number,
  arm2: number,
  profileW: number,
  nestGap: number,
  count: number,
  startConn: boolean = true,
  endConn: boolean = true,
  connLen: number = 50,
  foamMm: number = 50,
): { planLengthMm: number; planWidthMm: number } {
  const step = profileW + nestGap; // e.g. 53 + 20 = 73 mm
  const totalShift = (count - 1) * step;

  const baseDimX = arm1 + (startConn ? connLen : 0) + 2 * foamMm;
  const baseDimY = arm2 + (endConn ? connLen : 0) + 2 * foamMm;

  const dimX = baseDimX + totalShift;
  const dimY = baseDimY + totalShift;

  return {
    planLengthMm: Math.max(dimX, dimY),
    planWidthMm: Math.min(dimX, dimY),
  };
}

/**
 * Sampling an arc every 5 deg including 0/90/180/270 extremes.
 */
export function sampleArcPoints(
  radiusMm: number,
  sweepAngleDeg: number,
  startConn: boolean,
  endConn: boolean,
  connLenMm: number = 50,
): { points: Point2D[]; extendedPoints: Point2D[] } {
  const points: Point2D[] = [];
  const extendedPoints: Point2D[] = [];
  const R = radiusMm;

  // Sample every 5 deg up to sweepAngleDeg
  const stepDeg = 5;
  for (let deg = 0; deg <= sweepAngleDeg; deg += stepDeg) {
    const rad = (deg * Math.PI) / 180;
    points.push({ x: R * Math.cos(rad), y: R * Math.sin(rad) });
  }
  // Ensure the exact endpoint is included
  const endRad = (sweepAngleDeg * Math.PI) / 180;
  points.push({ x: R * Math.cos(endRad), y: R * Math.sin(endRad) });

  // Connectors along tangents
  if (startConn) {
    // Tangent at 0 deg is along -Y (or backwards along +Y)
    extendedPoints.push({ x: R, y: -connLenMm });
  }
  if (endConn) {
    const cosT = Math.cos(endRad);
    const sinT = Math.sin(endRad);
    // Tangent at end
    extendedPoints.push({
      x: R * cosT - sinT * connLenMm,
      y: R * sinT + cosT * connLenMm,
    });
  }

  return { points, extendedPoints };
}

/** Monotone Chain algorithm for 2D Convex Hull */
export function convexHull2D(points: Point2D[]): Point2D[] {
  if (points.length <= 2) return [...points];

  // Sort by x, then y
  const sorted = [...points].sort((a, b) => a.x === b.x ? a.y - b.y : a.x - b.x);

  // Cross product of OA and OB vectors: (A.x - O.x)*(B.y - O.y) - (A.y - O.y)*(B.x - O.x)
  const cross = (o: Point2D, a: Point2D, b: Point2D) =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

  // Lower hull
  const lower: Point2D[] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }

  // Upper hull
  const upper: Point2D[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i]!;
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }

  // Remove duplicate end points
  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

export function computeShapeSignature(
  product: string,
  segments: Segment[] | undefined,
  startConnector: boolean,
  endConnector: boolean,
  interiorAngle = 90,
): string {
  const jc = computeJointCode({
    segments,
    interiorAngle,
    startConnector,
    endConnector,
  });
  return `${product}|${jc}`;
}

/**
 * Builds standard Joint Code according to Section 2b:
 * e.g. "[C] 437 ⌐90° 469 [C]", "[C] 1000 ⌐75° 500 [C]", "[C] 126 ⌒833(R530/90°) 126 [C]", "[C] R500 ⌒90° [C]"
 */
export function computeJointCode(params: {
  arms?: number[];
  interiorAngle?: number;
  radiusMm?: number;
  sweepAngleDeg?: number;
  startConnector: boolean;
  endConnector: boolean;
  segments?: Segment[];
}): string {
  const startMark = params.startConnector ? '[C]' : '[ ]';
  const endMark = params.endConnector ? '[C]' : '[ ]';

  if (params.segments && params.segments.length > 0) {
    const tokens: string[] = [];
    for (const s of params.segments) {
      if (s.type === 'line') {
        tokens.push(`${Math.round(s.length)}`);
      } else if (s.type === 'arc') {
        const r = s.radius ? `R${Math.round(s.radius)}` : '';
        const sw =
          s.sweepAngleDeg ??
          (s.sweepRad
            ? Math.round((Math.abs(s.sweepRad) * 180) / Math.PI)
            : s.radius && s.radius > 0
              ? Math.round((s.length / s.radius) * (180 / Math.PI))
              : 90);
        tokens.push(`⌒${Math.round(s.length)}(${r}/${sw}°)`);
      } else if (s.type === 'sharp') {
        const angle = s.interiorAngle === undefined ? 180 - (s.turn || 90) : s.interiorAngle;
        tokens.push(`⌐${Math.round(angle)}°`);
      }
    }
    return `${startMark} ${tokens.join(' ')} ${endMark}`;
  }

  if (params.radiusMm && params.radiusMm > 0) {
    const sw = params.sweepAngleDeg || 90;
    return `${startMark} R${params.radiusMm} ⌒${sw}° ${endMark}`;
  }

  const arms = params.arms || [500, 600];
  const interior = params.interiorAngle === undefined ? 90 : params.interiorAngle;
  if (arms.length <= 1) {
    return `${startMark} ${arms[0] || 0} ${endMark}`;
  }
  return `${startMark} ${arms.join(` ⌐${interior}° `)} ${endMark}`;
}

export interface BentBoxPlanResult {
  planLengthMm: number;
  planWidthMm: number;
  layers: number;
  boxHeightMm: number;
  pieceWeightKg: number;
  maxPiecesPerBox: number;
  outlineBbox: BoundingBox2D;
  extendedBbox: BoundingBox2D;
  howLine: string;
  jointCode: string;
  breakdownL: string;
  breakdownB: string;
  jointTable: JointTableRow[];
  template: PackingTemplate | null;
  templateComparison?: {
    actualL: number;
    actualW: number;
    actualH: number;
    computedL: number;
    computedW: number;
    computedH: number;
    diffPercent: number;
    warning?: string;
  };
  nestedPlan: {
    pieces: number;
    planLengthMm: number;
    planWidthMm: number;
    heightMm: number;
  };
}

/**
 * Calculates full box geometry and weight limits for bent, mixed, or curved sections.
 */
export function computeBentBoxDimensions(params: {
  product?: string;
  arms?: number[];
  angleDeg?: number;
  radiusMm?: number;
  arcLengthMm?: number;
  segments?: Segment[];
  startConnector: boolean;
  endConnector: boolean;
  profileWidthMm?: number;
  profileHeightMm?: number;
  totalPieces?: number;
  kgPerMetre?: number;
  packFactor?: number;
  packagingKgPerM2?: number;
  settings?: Partial<BentSettings>;
}): BentBoxPlanResult {
  const {
    product = 'LPLR1CT',
    arms = [500, 600],
    angleDeg = 90,
    radiusMm,
    arcLengthMm,
    segments,
    startConnector,
    endConnector,
    profileWidthMm = 53,
    profileHeightMm = 58,
    kgPerMetre = 1.8,
    packFactor = 1.0,
    packagingKgPerM2 = 0.85,
    settings: userSettings = {},
  } = params;

  const settings: BentSettings = {
    ...DEFAULT_BENT_SETTINGS,
    ...userSettings,
  };

  const sideMarginMm = bentPaddingMm(settings) / 2;
  const connLenMm = userSettings.connectorLengthMm ?? getProfileConnectorSizeMm(product, settings.connectorLengthMm);

  let effectiveSegments: Segment[] | undefined =
    segments && segments.length > 0 ? segments : undefined;

  const explicitArms = params.arms;
  if (!effectiveSegments && radiusMm && radiusMm > 0 && explicitArms && explicitArms.length === 2) {
    const sweepDeg = angleDeg && angleDeg > 0 ? angleDeg : 90;
    const sweepRad = (sweepDeg * Math.PI) / 180;
    const arcLen = arcLengthMm && arcLengthMm > 0 ? arcLengthMm : Math.round(radiusMm * sweepRad);
    effectiveSegments = [
      { type: 'line', length: explicitArms[0]!, direction: 0 },
      { type: 'arc', length: arcLen, radius: radiusMm, sweepAngleDeg: sweepDeg, sweepRad },
      { type: 'line', length: explicitArms[1]! },
    ];
  }

  const jointCode = computeJointCode({
    arms,
    interiorAngle: angleDeg,
    radiusMm,
    sweepAngleDeg: angleDeg,
    segments: effectiveSegments,
    startConnector,
    endConnector,
  });

  const points: Point2D[] = [];
  const extendedPoints: Point2D[] = [];
  const jointTable: JointTableRow[] = [];
  const segExtents: Array<{ xExt: number; yExt: number; xLabel: string; yLabel: string }> = [];
  let finalPathAngleRad = 0;
  let arcSweepDeg: number | undefined;

  if (effectiveSegments && effectiveSegments.length > 0) {
    let currentX = 0;
    let currentY = 0;
    let currentAngle = 0;
    points.push({ x: currentX, y: currentY });
    if (startConnector) {
      extendedPoints.push({ x: currentX - connLenMm, y: currentY });
    }

    for (let sIdx = 0; sIdx < effectiveSegments.length; sIdx++) {
      const seg = effectiveSegments[sIdx]!;
      if (seg.type === 'line') {
        if (seg.direction !== undefined) {
          currentAngle = (seg.direction * Math.PI) / 180;
        }
        const dx = seg.length * Math.cos(currentAngle);
        const dy = seg.length * Math.sin(currentAngle);
        const xExt = Math.abs(dx);
        const yExt = Math.abs(dy);
        currentX += dx;
        currentY += dy;
        points.push({ x: currentX, y: currentY });
        const nearFull = (v: number) => Math.abs(v - seg.length) < 1;
        segExtents.push({
          xExt,
          yExt,
          xLabel: nearFull(xExt) ? `line ${Math.round(seg.length)}` : `line ${Math.round(seg.length)} proj ${Math.round(xExt)}`,
          yLabel: nearFull(yExt) ? `line ${Math.round(seg.length)}` : `line ${Math.round(seg.length)} proj ${Math.round(yExt)}`,
        });

        jointTable.push({
          pos: `Line ${sIdx + 1}`,
          interiorAngle: '-',
          turn: '-',
          dirDeg: Math.round((currentAngle * 180) / Math.PI),
          connector:
            sIdx === 0 && startConnector
              ? `Yes (${connLenMm}mm)`
              : sIdx === effectiveSegments.length - 1 && endConnector
                ? `Yes (${connLenMm}mm)`
                : 'No',
          xContrib: Math.round(xExt),
          yContrib: Math.round(yExt),
        });
      } else if (seg.type === 'arc') {
        const sweepFromDeg =
          seg.sweepAngleDeg !== undefined && seg.sweepAngleDeg !== 0
            ? (seg.sweepAngleDeg * Math.PI) / 180
            : undefined;
        const sweep =
          seg.sweepRad !== undefined && seg.sweepRad !== 0
            ? seg.sweepRad
            : sweepFromDeg ?? (seg.radius && seg.radius > 0 ? seg.length / seg.radius : Math.PI / 2);
        const absSweep = Math.abs(sweep);
        const sweepDeg = Math.round((absSweep * 180) / Math.PI);
        const R =
          seg.radius && seg.radius > 0
            ? seg.radius
            : absSweep > 1e-6
              ? seg.length / absSweep
              : 530.3;

        const startPX = currentX;
        const startPY = currentY;
        const centerX = currentX;
        const centerY = currentY + R;

        let minPX = startPX;
        let maxPX = startPX;
        let minPY = startPY;
        let maxPY = startPY;

        const steps = Math.max(8, Math.min(360, sweepDeg));
        for (let i = 1; i <= steps; i++) {
          const t = (sweep * i) / steps;
          const px = centerX + R * Math.sin(t);
          const py = centerY - R * Math.cos(t);
          points.push({ x: px, y: py });
          if (px < minPX) minPX = px;
          if (px > maxPX) maxPX = px;
          if (py < minPY) minPY = py;
          if (py > maxPY) maxPY = py;
        }

        const arcXExt = maxPX - minPX;
        const arcYExt = maxPY - minPY;
        currentX = centerX + R * Math.sin(sweep);
        currentY = centerY - R * Math.cos(sweep);
        currentAngle += sweep;

        const rRounded = Math.round(R);
        const sameSpan = Math.abs(arcXExt - arcYExt) < 1;
        segExtents.push({
          xExt: arcXExt,
          yExt: arcYExt,
          xLabel: sameSpan ? `R ${rRounded}` : `R ${rRounded} proj ${Math.round(arcXExt)}`,
          yLabel: sameSpan ? `R ${rRounded}` : `R ${rRounded} proj ${Math.round(arcYExt)}`,
        });

        jointTable.push({
          pos: `Arc ${sIdx + 1}`,
          interiorAngle: `${sweepDeg}°`,
          turn: `${180 - sweepDeg}°`,
          dirDeg: Math.round((currentAngle * 180) / Math.PI),
          connector: 'No',
          xContrib: Math.round(arcXExt),
          yContrib: Math.round(arcYExt),
        });
      } else if (seg.type === 'sharp') {
        const turnDeg = seg.turn ?? 180 - (seg.interiorAngle ?? 90);
        currentAngle += (turnDeg * Math.PI) / 180;
      }
    }
    finalPathAngleRad = currentAngle;

    if (endConnector) {
      extendedPoints.push({
        x: currentX + connLenMm * Math.cos(currentAngle),
        y: currentY + connLenMm * Math.sin(currentAngle),
      });
    }
  } else if (radiusMm && radiusMm > 0) {
    const R = radiusMm;
    const sweepAngleDeg =
      arcLengthMm && arcLengthMm > 0
        ? (arcLengthMm / R) * (180 / Math.PI)
        : angleDeg || 90;
    const sweepRad = sweepAngleDeg * (Math.PI / 180);
    arcSweepDeg = sweepAngleDeg;

    const steps = Math.max(36, Math.min(360, Math.ceil(sweepAngleDeg)));
    for (let i = 0; i <= steps; i++) {
      const theta = (sweepRad * i) / steps;
      points.push({ x: R * Math.cos(theta), y: R * Math.sin(theta) });
    }

    if (startConnector) {
      extendedPoints.push({ x: R, y: -connLenMm });
    }
    if (endConnector) {
      const cosT = Math.cos(sweepRad);
      const sinT = Math.sin(sweepRad);
      extendedPoints.push({
        x: R * cosT - sinT * connLenMm,
        y: R * sinT + cosT * connLenMm,
      });
    }
    jointTable.push({
      pos: 'Start',
      interiorAngle: '-',
      turn: '-',
      dirDeg: 0,
      connector: startConnector ? `Yes (${connLenMm}mm)` : 'No',
      xContrib: R,
      yContrib: startConnector ? connLenMm : 0,
    });
    jointTable.push({
      pos: 'Arc End',
      interiorAngle: `${sweepAngleDeg}°`,
      turn: `${180 - sweepAngleDeg}°`,
      dirDeg: sweepAngleDeg,
      connector: endConnector ? `Yes (${connLenMm}mm)` : 'No',
      xContrib: endConnector ? connLenMm : 0,
      yContrib: R,
    });
  } else {
    const effectiveArms = arms && arms.length >= 2 ? arms : [arms?.[0] || 500, 500];
    let curX = 0;
    let curY = 0;
    let curDir = 0;
    points.push({ x: curX, y: curY });
    if (startConnector) {
      extendedPoints.push({ x: curX - connLenMm, y: curY });
    }
    jointTable.push({
      pos: 'Start End',
      interiorAngle: '-',
      turn: '-',
      dirDeg: 0,
      connector: startConnector ? `Yes (${connLenMm}mm)` : 'No',
      xContrib: (startConnector ? connLenMm : 0) + effectiveArms[0]!,
      yContrib: 0,
    });

    curX += effectiveArms[0]!;
    points.push({ x: curX, y: curY });

    const turnRad = ((180 - angleDeg) * Math.PI) / 180;
    for (let i = 1; i < effectiveArms.length; i++) {
      const len = effectiveArms[i]!;
      const sign = effectiveArms.length > 2 && i % 2 === 0 ? -1 : 1;
      curDir += sign * turnRad;
      const vx = Math.cos(curDir);
      const vy = Math.sin(curDir);
      curX += len * vx;
      curY += len * vy;
      points.push({ x: curX, y: curY });
      const isLast = i === effectiveArms.length - 1;
      jointTable.push({
        pos: `Joint ${i}`,
        interiorAngle: `${angleDeg}°`,
        turn: `${180 - angleDeg}°`,
        dirDeg: Math.round((curDir * 180) / Math.PI),
        connector: isLast && endConnector ? `Yes (${connLenMm}mm)` : 'No',
        xContrib: Math.round(len * Math.abs(vx)),
        yContrib: Math.round(len * Math.abs(vy)) + (isLast && endConnector ? Math.round(connLenMm * Math.abs(vy)) : 0),
      });
    }
    if (endConnector) {
      extendedPoints.push({
        x: curX + connLenMm * Math.cos(curDir),
        y: curY + connLenMm * Math.sin(curDir),
      });
    }
  }

  const allX = points.map((p) => p.x);
  const allY = points.map((p) => p.y);
  const outlineBbox: BoundingBox2D = {
    minX: Math.min(...allX),
    maxX: Math.max(...allX),
    minY: Math.min(...allY),
    maxY: Math.max(...allY),
    width: Math.max(...allX) - Math.min(...allX),
    height: Math.max(...allY) - Math.min(...allY),
  };

  const extX = [...allX, ...extendedPoints.map((p) => p.x)];
  const extY = [...allY, ...extendedPoints.map((p) => p.y)];
  const extendedBbox: BoundingBox2D = {
    minX: Math.min(...extX),
    maxX: Math.max(...extX),
    minY: Math.min(...extY),
    maxY: Math.max(...extY),
    width: Math.max(...extX) - Math.min(...extX),
    height: Math.max(...extY) - Math.min(...extY),
  };

  let dimX = Math.round(extendedBbox.width + 2 * sideMarginMm);
  let dimY = Math.round(extendedBbox.height + 2 * sideMarginMm);

  const topBottomMm = bentPaddingMm(settings, true) / 2;
  const layerGapMm = settings.gapBetweenStackedMm;
  const maxHeightMm = settings.maxFlatBoxHeightMm ?? 250;
  const maxLayersByHeight = Math.floor((maxHeightMm - 2 * topBottomMm + layerGapMm) / (profileHeightMm + layerGapMm));
  const layers = params.totalPieces && params.totalPieces > 0
    ? Math.ceil(params.totalPieces / 1)
    : Math.max(maxLayersByHeight, 1);
  const boxHeightMm = layers * profileHeightMm + (layers - 1) * layerGapMm + 2 * topBottomMm;

  const totalLenMm =
    effectiveSegments && effectiveSegments.length > 0
      ? effectiveSegments.reduce((sum, s) => sum + s.length, 0)
      : arms && arms.length > 0
        ? arms.reduce((sum, a) => sum + a, 0)
        : arcLengthMm || 1100;
  const pieceWeightKg = Number(((totalLenMm / 1000) * kgPerMetre * packFactor).toFixed(2));
  const boxWeightKg = calculatePackagingWeightKg(dimX / 10, dimY / 10, boxHeightMm / 10, packagingKgPerM2);
  const maxByWeight = pieceWeightKg > 0 ? Math.floor(Math.max(0, settings.maxWeightKg - boxWeightKg) / pieceWeightKg) : layers;
  const maxPiecesPerBox = Math.max(1, Math.min(layers, maxByWeight));

  let breakdownL = '';
  let breakdownB = '';

  if (effectiveSegments && effectiveSegments.length > 0) {
    const startConnX = startConnector && Math.abs(Math.cos(0)) > 0.01;
    const startConnY = startConnector && Math.abs(Math.sin(0)) > 0.01;
    const endConnX = endConnector && Math.abs(Math.cos(finalPathAngleRad)) > 0.01;
    const endConnY = endConnector && Math.abs(Math.sin(finalPathAngleRad)) > 0.01;
    const partsL: string[] = [`padding ${sideMarginMm}`];
    const partsB: string[] = [`padding ${sideMarginMm}`];
    if (startConnX) partsL.push(`start conn ${connLenMm}`);
    if (startConnY) partsB.push(`start conn ${connLenMm}`);
    for (const se of segExtents) {
      if (se.xExt > 0.5) partsL.push(se.xLabel);
      if (se.yExt > 0.5) partsB.push(se.yLabel);
    }
    if (endConnX) partsL.push(`end conn ${connLenMm}`);
    if (endConnY) partsB.push(`end conn ${connLenMm}`);
    partsL.push(`padding ${sideMarginMm}`);
    partsB.push(`padding ${sideMarginMm}`);
    breakdownL = `${partsL.join(' + ')} = ${dimX}`;
    breakdownB = `${partsB.join(' + ')} = ${dimY}`;
  } else if (radiusMm && radiusMm > 0) {
    const rawW = Math.round(outlineBbox.width);
    const rawH = Math.round(outlineBbox.height);
    const connW = Math.max(0, Math.round(extendedBbox.width - outlineBbox.width));
    const connH = Math.max(0, Math.round(extendedBbox.height - outlineBbox.height));
    const pL: string[] = [`padding ${sideMarginMm}`, `arc x ${rawW}`];
    if (connW > 0) pL.push(`conn ${connW}`);
    pL.push(`padding ${sideMarginMm}`);
    const pB: string[] = [`padding ${sideMarginMm}`, `arc y ${rawH}`];
    if (connH > 0) pB.push(`conn ${connH}`);
    pB.push(`padding ${sideMarginMm}`);
    breakdownL = `${pL.join(' + ')} = ${dimX}`;
    breakdownB = `${pB.join(' + ')} = ${dimY}`;
  } else if (angleDeg !== 90 && arms && arms.length >= 2) {
    const arm1 = arms[0]!;
    const arm2 = arms[1]!;
    const turnRad = ((180 - angleDeg) * Math.PI) / 180;
    const vx = Math.cos(turnRad);
    const vy = Math.sin(turnRad);
    const endConnMm = endConnector ? connLenMm : 0;
    const arm2ProjX = Math.round(arm2 * Math.abs(vx));
    const arm2ProjY = Math.round(arm2 * Math.abs(vy));
    const endConnProjX = Math.round(endConnMm * Math.abs(vx));
    const endConnProjY = Math.round(endConnMm * Math.abs(vy));
    dimX = Math.round(extendedBbox.width + 2 * sideMarginMm);
    dimY = Math.round(extendedBbox.height + 2 * sideMarginMm);
    if (vx < 0) {
      breakdownL = `padding ${sideMarginMm} + ${startConnector ? `start conn ${connLenMm} + ` : ''}arm ${arm1} + (arm ${arm2} inside, 0) + padding ${sideMarginMm} = ${dimX}`;
      breakdownB = `padding ${sideMarginMm} + arm ${arm2ProjY} + ${endConnector ? `end conn ${endConnProjY} + ` : ''}padding ${sideMarginMm} = ${dimY}`;
    } else {
      breakdownL = `padding ${sideMarginMm} + ${startConnector ? `start conn ${connLenMm} + ` : ''}arm ${arm1} + arm proj ${arm2ProjX} + ${endConnector ? `end conn ${endConnProjX} + ` : ''}padding ${sideMarginMm} = ${dimX}`;
      breakdownB = `padding ${sideMarginMm} + arm proj ${arm2ProjY} + ${endConnector ? `end conn ${endConnProjY} + ` : ''}padding ${sideMarginMm} = ${dimY}`;
    }
  } else {
    const arm1 = arms[0] || 437;
    const arm2 = arms[1] || 469;
    const startConnText = startConnector ? `start conn ${connLenMm} + ` : '';
    const endConnText = endConnector ? `end conn ${connLenMm} + ` : '';
    breakdownL = `padding ${sideMarginMm} + ${startConnText}arm ${arm1} + padding ${sideMarginMm} = ${dimX}`;
    breakdownB = `padding ${sideMarginMm} + arm ${arm2} + ${endConnText}padding ${sideMarginMm} = ${dimY}`;
  }

  const planLengthMm = Math.max(dimX, dimY);
  const planWidthMm = Math.min(dimX, dimY);

  const howLine = effectiveSegments
    ? `plan ${dimX} x ${dimY} = ${breakdownL.replace(/^padding \d+ \+ /, '').replace(/ \+ padding \d+ = .*$/, '')}+${2 * sideMarginMm}, ${breakdownB.replace(/^padding \d+ \+ /, '').replace(/ \+ padding \d+ = .*$/, '')}+${2 * sideMarginMm} (${jointCode}); ${layers} layer`
    : radiusMm && radiusMm > 0
      ? `R${Math.round(radiusMm)} arc ${Math.round(arcSweepDeg ?? angleDeg)}° → plan ${dimX} x ${dimY} = ${Math.round(outlineBbox.width)}+${2 * sideMarginMm}, ${Math.round(outlineBbox.height)}+${2 * sideMarginMm}; ${layers} layer`
      : angleDeg === 90
        ? `plan ${dimX} x ${dimY} = ${arms[0] || ''}+${startConnector ? connLenMm : 0}+${2 * sideMarginMm}, ${arms[1] || ''}+${endConnector ? connLenMm : 0}+${2 * sideMarginMm}; ${layers} layer`
        : `plan ${dimX} x ${dimY} = ${dimX - 2 * sideMarginMm}+${2 * sideMarginMm}, ${dimY - 2 * sideMarginMm}+${2 * sideMarginMm} (${angleDeg}° bend); ${layers} layer`;

  const nestGap = 20;
  const bisectorStep = Math.round((profileWidthMm + nestGap) / Math.SQRT2);
  const nested3PiecesPlanL = dimX + 2 * bisectorStep;
  const nested3PiecesPlanW = dimY + 2 * bisectorStep;

  const template = findMatchingTemplate({
    product,
    jointCode,
    arms,
    interiorAngle: angleDeg,
    startConnector,
    endConnector,
  });

  let templateComparison: BentBoxPlanResult['templateComparison'];
  if (template) {
    const actualL = template.boxDims.l * 10;
    const actualW = template.boxDims.w * 10;
    const actualH = template.boxDims.h * 10;
    const diffL = Math.abs(actualL - planLengthMm) / planLengthMm;
    const diffW = Math.abs(actualW - planWidthMm) / planWidthMm;
    const diffH = Math.abs(actualH - boxHeightMm) / boxHeightMm;
    const maxDiff = Math.max(diffL, diffW, diffH);
    const diffPercent = Math.round(maxDiff * 100);

    templateComparison = {
      actualL,
      actualW,
      actualH,
      computedL: planLengthMm,
      computedW: planWidthMm,
      computedH: boxHeightMm,
      diffPercent,
      warning: diffPercent > 10 ? `Template differs by ${diffPercent}% from computed size` : undefined,
    };
  }

  return {
    planLengthMm,
    planWidthMm,
    layers,
    boxHeightMm,
    pieceWeightKg,
    maxPiecesPerBox: template ? template.piecesPerBox : maxPiecesPerBox,
    outlineBbox,
    extendedBbox,
    howLine,
    jointCode,
    breakdownL,
    breakdownB,
    jointTable,
    template,
    templateComparison,
    nestedPlan: {
      pieces: 3,
      planLengthMm: nested3PiecesPlanL,
      planWidthMm: nested3PiecesPlanW,
      heightMm: profileHeightMm + 2 * topBottomMm,
    },
  };
}

export interface ArmVectorOrAngle {
  x?: number;
  y?: number;
  angleDeg?: number;
}

export function measureArmGeometry(
  dir1Deg: number,
  dir2Deg: number,
  opts?: { printedAngle?: number },
): { measuredAngle: number; status: 'ok' | 'angle_mismatch'; warning?: string } {
  const diff = Math.abs(((dir2Deg - dir1Deg) % 360 + 360) % 360);
  const measuredAngle = diff > 180 ? 360 - diff : diff;
  if (opts?.printedAngle !== undefined && Math.abs(measuredAngle - opts.printedAngle) > 1) {
    return {
      measuredAngle,
      status: 'angle_mismatch',
      warning: `angle mismatch: measured ${measuredAngle}° vs printed ${opts.printedAngle}°`,
    };
  }
  return { measuredAngle, status: 'ok' };
}

export function classifyUZShape(turns: Array<'left' | 'right' | number>): 'U' | 'Z' | 'other' {
  if (turns.length < 2) return 'other';
  const sign = (v: 'left' | 'right' | number) => (typeof v === 'string' ? (v === 'left' ? 1 : -1) : Math.sign(v));
  const s1 = sign(turns[0]!);
  const s2 = sign(turns[1]!);
  if (s1 === 0 || s2 === 0) return 'other';
  return s1 === s2 ? 'U' : 'Z';
}

export function checkBoxTolerance(
  typedMm: number,
  minMm: number,
  toleranceMm = 50,
): { valid: boolean; error?: string } {
  if (typedMm < minMm) {
    return { valid: false, error: `smaller than needed: ${typedMm} mm < min ${minMm} mm` };
  }
  if (typedMm > minMm + toleranceMm) {
    return { valid: false, error: `oversize: ${typedMm} mm > max ${minMm + toleranceMm} mm` };
  }
  return { valid: true };
}

export function computeAutoFillDimension(minMm: number, _toleranceMm = 50): number {
  return Math.ceil(minMm / 10) * 10;
}

export function cppReferenceBentBox(
  arm1: number,
  arm2: number,
  angleDeg: number,
  startConnector = true,
  endConnector = true,
  connLenMm = 50,
  _paddingEachSideMm = 50,
): [number, number] {
  const res = computeBentBoxDimensions({
    arms: [arm1, arm2],
    angleDeg,
    startConnector,
    endConnector,
    settings: { connectorLengthMm: connLenMm, foamMm: 40, alwaysMm: 20 },
  });
  return [res.planLengthMm, res.planWidthMm];
}
