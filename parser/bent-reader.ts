import type { TextItem } from './text-items';
import type { Segment } from '../model/types';

export type FixtureShape = 'straight' | 'bent' | 'curved' | 'mixed' | 'ring' | 'bent?';

export interface ShapeAnalysis {
  shape: FixtureShape;
  angles: number[];
  hints: string[];
  dia: { inner?: number; outer?: number };
  evidence: string[];
  bends?: Record<number | string, number>;
}

export interface SectionShapeInfo {
  shape: FixtureShape;
  segments?: Segment[];
  arms?: number[];
  developedLength: number;
  bendsCount: number;
  angle?: number;
  angleStated: boolean;
  radius?: number;
  arcLength?: number;
  sweepAngleDeg?: number;
  radiusRef: 'outer' | 'centre' | 'inner' | 'centre-line';
  radiusAssumed: boolean;
  startConnector: boolean;
  endConnector: boolean;
  connectorSource: string;
  evidence: string[];
  variant?: string;
  isAmbiguous: boolean; // true if bent? needs user confirmation
  shapeConfirmed: boolean;
}

/**
 * Checks whether a text item or dimension is an arc label.
 */
export function isArcLabel(text: string, rotation = 0): boolean {
  if (/[⌒\u2312]/.test(text) || /\b(?:Arc|Radius)\b/i.test(text)) {
    return true;
  }
  const normRot = Math.abs(rotation) % 90;
  if (normRot > 5 && normRot < 85) {
    return true;
  }
  return false;
}

/**
 * Extracts angles (e.g. "90°", "90 deg", "75 deg") from text items.
 * Never from ring drawings.
 */
export function extractAngles(items: TextItem[] = [], isRing = false): number[] {
  if (isRing || !items) return [];
  const angles = new Set<number>();
  for (const it of items) {
    const matches = it.text.matchAll(/(\d{1,3})\s*(?:°|deg(?:rees?)?\b)/gi);
    for (const m of matches) {
      const val = parseInt(m[1]!, 10);
      if (val > 0 && val <= 360) {
        angles.add(val);
      }
    }
  }
  return Array.from(angles).sort((a, b) => a - b);
}

/**
 * Extracts radius and curve information (e.g. "R500", "R=500", "Radius 500", "Arc")
 */
export function extractCurveInfo(items: TextItem[] = []): {
  radius?: number;
  arcLength?: number;
  angle?: number;
  evidence: string[];
} {
  let radius: number | undefined;
  let arcLength: number | undefined;
  let angle: number | undefined;
  const evidence: string[] = [];

  for (const it of items) {
    const rMatch = it.text.match(/\b(?:R\s*=?\s*|Radius\s*=?\s*)(\d{2,5})\b/i);
    if (rMatch) {
      radius = parseInt(rMatch[1]!, 10);
      evidence.push(it.text);
    }
    const arcMatch = it.text.match(/\bArc\s*(?:Length\s*)?=?\s*(\d{2,5})\b/i);
    if (arcMatch) {
      arcLength = parseInt(arcMatch[1]!, 10);
      evidence.push(it.text);
    }
    const degMatch = it.text.match(/(\d{1,3})\s*(?:°|deg(?:rees?)?\b)/i);
    if (degMatch) {
      angle = parseInt(degMatch[1]!, 10);
      evidence.push(it.text);
    }
  }

  // If we have radius and angle, calculate arc length: R * angle (radians)
  if (radius && angle && !arcLength) {
    arcLength = Math.round(radius * (angle * (Math.PI / 180)));
  }
  // If we have radius and arcLength, calculate angle: arcLength / R in degrees
  else if (radius && arcLength && !angle) {
    angle = Math.round((arcLength / radius) * (180 / Math.PI));
  } else if (arcLength && !radius && (!angle || angle === 90)) {
    // If arcLength and 90° sweep, R = arcLength / (pi/2)
    radius = Number((arcLength / (Math.PI / 2)).toFixed(1));
    angle = 90;
  }

  return { radius, arcLength, angle, evidence };
}

/**
 * Port of read_connectors from reference_reader.py:
 * Checks printed connectors and compares with Ship in Sections - 1
 */
export function readConnectorsCount(items: TextItem[]): { count: number | null; text: string }[] {
  const found: { count: number | null; text: string }[] = [];
  for (let i = 0; i < items.length; i++) {
    const w = items[i]!;
    if (!w.text.toLowerCase().startsWith('connector')) continue;

    let best: { dist: number; cnt: number } | null = null;
    for (let j = 0; j < items.length; j++) {
      if (i === j) continue;
      const x = items[j]!;
      if (!(x.y < w.y + w.height + 25 && x.y + x.height > w.y - 25 && Math.abs(x.x - w.x) <= 700)) continue;

      let cnt: number | null = null;
      const m = x.text.match(/^(\d+)\s*x/i);
      if (m) {
        cnt = parseInt(m[1]!, 10);
      } else if (/^\d+$/.test(x.text)) {
        const nxt = items.find((y) => y !== x && Math.abs(y.y - x.y) <= 10 && y.x >= x.x + x.width && y.x - (x.x + x.width) <= 20);
        if (nxt && nxt.text.toLowerCase() === 'x') {
          cnt = parseInt(x.text, 10);
        }
      }

      if (cnt !== null) {
        const d = Math.abs(x.x - w.x);
        if (!best || d < best.dist) {
          best = { dist: d, cnt };
        }
      }
    }

    const lineItems = items.filter((y) => Math.abs(y.y - w.y) <= 15 && Math.abs(y.x - w.x) < 300);
    lineItems.sort((a, b) => a.x - b.x);
    found.push({
      count: best ? best.cnt : null,
      text: lineItems.map((y) => y.text).join(' '),
    });
  }
  return found;
}

/**
 * Port of read_shape from reference_reader.py:
 * Detects whether drawing has ring, bent?, or straight shape.
 */
export function readShape(items: TextItem[]): ShapeAnalysis {
  const txt = items.map((w) => w.text).join(' ');
  const ring = Boolean(/Dia\.?/i.test(txt) && (/Inner/i.test(txt) || /Outer/i.test(txt)));

  const angles = extractAngles(items, ring);

  const rawHints = Array.from(txt.matchAll(/\b(?:corner|bend|bent|curved|curvilinear|radius|angled)\b/gi)).map((m) =>
    m[0].toLowerCase(),
  );
  let hints = Array.from(new Set(rawHints));
  if (/Tolerance/i.test(txt) && /Chart/i.test(txt)) {
    hints = hints.filter((h) => h !== 'curvilinear' && h !== 'angled');
  }

  const dia: { inner?: number; outer?: number } = {};
  for (const lab of ['Inner', 'Outer'] as const) {
    const m = new RegExp(`${lab}\\s*Dia\\.?\\s*[^\\d]{0,3}(\\d{3,5})`, 'i').exec(txt);
    if (m && m[1]) {
      dia[lab.toLowerCase() as 'inner' | 'outer'] = parseInt(m[1], 10);
    }
  }

  let shape: FixtureShape = 'straight';
  if (ring) {
    shape = 'ring';
  } else if (angles.length > 0 || hints.length > 0) {
    shape = 'bent?';
  }

  const evidence: string[] = [];
  if (angles.length > 0) evidence.push(`angles: ${angles.map((a) => `${a}°`).join(', ')}`);
  if (hints.length > 0) evidence.push(`hints: ${hints.join(', ')}`);
  if (dia.outer) evidence.push(`Outer Dia: ${dia.outer}mm`);
  if (dia.inner) evidence.push(`Inner Dia: ${dia.inner}mm`);

  return { shape, angles, hints, dia, evidence };
}

/**
 * Resolves per-section shape details, arm lengths, segments, angles, curves and connectors.
 */
export function analyzeSectionShape(params: {
  idx?: number;
  label?: string;
  length: number;
  arms?: number[];
  segments?: Segment[];
  computedAngle?: number;
  printedAngle?: number;
  drawingShape?: ShapeAnalysis;
  nearbyItems?: TextItem[];
  shipInSections?: number | null;
  defaultRadiusRef?: 'outer' | 'centre' | 'inner' | 'centre-line';
}): SectionShapeInfo {
  const {
    idx = 1,
    label = 'S1',
    length,
    arms,
    segments: rawSegments,
    computedAngle,
    printedAngle,
    drawingShape = { shape: 'straight', angles: [], hints: [], dia: {}, evidence: [] },
    nearbyItems = [],
    shipInSections,
    defaultRadiusRef = 'centre-line',
  } = params;

  const evidence: string[] = [label];
  const curveInfo = extractCurveInfo(nearbyItems);
  const sectionAngles = extractAngles(nearbyItems, drawingShape.shape === 'ring');

  let shape: FixtureShape = 'straight';
  let bendsCount = 0;
  let developedLength = length;
  let angle: number | undefined;
  let angleStated = false;
  let shapeConfirmed = true;
  let builtSegments: Segment[] | undefined = rawSegments;

  // 1. Check if explicit segments provided (e.g. S3 of 6563: line 126, arc 833, line 126)
  if (builtSegments && builtSegments.length > 0) {
    developedLength = builtSegments.reduce((sum, s) => sum + s.length, 0);
    const hasLine = builtSegments.some((s) => s.type === 'line');
    const hasArc = builtSegments.some((s) => s.type === 'arc');
    const hasSharp = builtSegments.some((s) => s.type === 'sharp');

    if (hasLine && hasArc) {
      shape = 'mixed';
    } else if (hasArc) {
      shape = 'curved';
    } else if (hasSharp || hasLine) {
      shape = 'bent';
    }
    bendsCount = builtSegments.filter((s) => s.type === 'sharp' || s.type === 'arc').length;
    shapeConfirmed = true;
  }
  // 2. Check if section has arms (>= 2)
  else if (arms && arms.length >= 2) {
    bendsCount = arms.length - 1;
    developedLength = arms.reduce((a, b) => a + b, 0);
    evidence.push(`arms: [${arms.join(', ')}]`);

    const explicitPrinted = printedAngle ?? (sectionAngles.length > 0 ? sectionAngles[0] : (drawingShape.angles.length === 1 ? drawingShape.angles[0] : undefined));

    if (explicitPrinted !== undefined) {
      angle = explicitPrinted;
      angleStated = true;
      shape = 'bent';
      shapeConfirmed = true;
      evidence.push(`printed angle: ${angle}°`);
    } else if (computedAngle === 90) {
      angle = 90;
      angleStated = true;
      shape = 'bent';
      shapeConfirmed = true;
      evidence.push(`computed angle: 90°`);
    } else if (computedAngle !== undefined) {
      angle = computedAngle;
      angleStated = false;
      shape = 'bent?';
      shapeConfirmed = false;
      evidence.push(`computed angle unconfirmed: ${computedAngle}°`);
    } else {
      shape = 'bent';
      angleStated = false;
      shapeConfirmed = true;
    }

    builtSegments = [
      { type: 'line', length: arms[0]!, direction: 0 },
      { type: 'sharp', length: 0, interiorAngle: angle || 90, turn: 180 - (angle || 90) },
      { type: 'line', length: arms[1]!, direction: Math.round(180 - (angle || 90)) },
    ];
  } else if (curveInfo.radius) {
    shape = 'curved';
    evidence.push(...curveInfo.evidence);
    shapeConfirmed = true;
    builtSegments = [
      {
        type: 'arc',
        length: curveInfo.arcLength || Math.round(curveInfo.radius * Math.PI / 2),
        radius: curveInfo.radius,
        sweepAngleDeg: curveInfo.angle || 90,
        sweepRad: ((curveInfo.angle || 90) * Math.PI) / 180,
      },
    ];
  } else if (drawingShape.shape === 'ring') {
    shape = 'ring';
    shapeConfirmed = true;
  } else if (drawingShape.shape === 'bent?') {
    shape = 'bent?';
    shapeConfirmed = false;
  }

  // Connectors:
  // start connector iff idx > 1
  // end connector iff idx < Ship in Sections
  const ship = shipInSections ?? 1;
  const startConnector = idx > 1;
  const endConnector = idx < ship;
  const connectorSource = 'inferred from section no.';

  const isAmbiguous = shape === 'bent?' && (!arms || arms.length < 2) && !curveInfo.radius;

  return {
    shape,
    segments: builtSegments,
    arms,
    developedLength,
    bendsCount,
    angle,
    angleStated,
    radius: curveInfo.radius,
    arcLength: curveInfo.arcLength,
    sweepAngleDeg: curveInfo.angle || 90,
    radiusRef: defaultRadiusRef,
    radiusAssumed: true,
    startConnector,
    endConnector,
    connectorSource,
    evidence,
    isAmbiguous,
    shapeConfirmed,
  };
}

/**
 * Detects multiple definitions of the same section number in one drawing
 * (e.g. S2 = 1200 and S2 = 500+600).
 * Splits them into variants "S2a / S2b" and flags red "same section number, different shapes".
 */
export function resolveSectionVariants(sections: Array<{
  label: string;
  idx?: number;
  length: number;
  arms?: number[];
  shape?: FixtureShape;
  parts?: any[];
  [key: string]: any;
}>): {
  sections: Array<any>;
  variantWarnings: string[];
} {
  const groups = new Map<string, Array<any>>();
  for (const sec of sections) {
    const baseKey = (sec.label || 'S1').replace(/[a-z]$/i, '');
    if (!groups.has(baseKey)) groups.set(baseKey, []);
    groups.get(baseKey)!.push(sec);
  }

  const out: Array<any> = [];
  const variantWarnings: string[] = [];

  for (const [baseKey, list] of groups.entries()) {
    if (list.length === 1) {
      out.push(list[0]);
    } else {
      const distinct = new Set(list.map((s) => `${s.shape || 'straight'}-${s.length}-${(s.arms || []).join('+')}`));
      if (distinct.size > 1) {
        variantWarnings.push(`same section number, different shapes (${baseKey}: ${list.length} variants)`);
        list.forEach((sec, idx) => {
          const letter = String.fromCharCode(97 + idx); // 'a', 'b', ...
          out.push({
            ...sec,
            label: `${baseKey}${letter}`,
            variant: letter,
            variantBase: baseKey,
            hasVariantConflict: true,
          });
        });
      } else {
        out.push(...list);
      }
    }
  }

  return { sections: out, variantWarnings };
}
