/**
 * Section parser — the most critical part.
 * Detects EC-n labels, pairs them with nearest length numbers and Sx tags
 * using coordinate-based nearest-neighbour matching.
 * Groups ECs by section tag; section length is the sum of its ECs.
 *
 * Patterns discovered from real PDFs:
 * - "1543 EC-1, S1"       (inline with tag, UOB Bank)
 * - "437 EC-2"            (inline without tag, Rajhans Cornello)
 * - "469 EC-3"            (inline without tag, rotated 90°)
 * - "EC-3" + "469" nearby (standalone EC + separate number, rotated)
 * - "2003 Extrusion cut 1" (Rajhans Cornello horizontal)
 * - "1954 Extrusion cut"   (no number after "cut", single-section)
 * - "2004 EC"              (plain EC without number, single-section, LIGHT ROD)
 * - S1/S2/S3 tags as separate items near EC labels
 *
 * Title block items at y < 670 must be filtered out (some drawings have
 * "EC1", "EC2" etc. in a summary table near y=600-650).
 */
  
import type { TextItem, PageItems } from './text-items';
import { distance } from './text-items';
import {
  type Confidence, type FieldResult,
  getPageThresholds,
} from './parser-rules';
import { extractOverallLength, isRingDrawing, extractCircleDiameter, extractEndCap } from './field-extractors';
import { extractCurveInfo } from './bent-reader';
import type { ReadingReportRow } from '../model/types';

/* ── Rotation Frame & Pairing Helpers ──────────────────────────── */

export function isSameRotation(r1: number, r2: number, tol = 8): boolean {
  const diff = Math.abs((r1 - r2 + 360) % 360);
  return diff <= tol || diff >= 360 - tol || Math.abs(diff - 180) <= tol;
}

export function toReadingFrame(it: TextItem, rotDeg: number): { u: number; v: number } {
  const rad = (rotDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return {
    u: it.x * cos + it.y * sin,
    v: -it.x * sin + it.y * cos,
  };
}

export function frameDistance(it1: TextItem, it2: TextItem, rotDeg: number): number {
  const f1 = toReadingFrame(it1, rotDeg);
  const f2 = toReadingFrame(it2, rotDeg);
  const du = Math.abs(f1.u - f2.u);
  const dv = Math.abs(f1.v - f2.v);
  return Math.hypot(du, dv * 1.5);
}

/* ── Types ─────────────────────────────────────────────────────── */

export interface ECLabel {
  ecNumber: number;
  sectionTag: string | null;
  length: number | null;
  labelItem: TextItem;
  lengthItem: TextItem | null;
  tagItem: TextItem | null;
  pairingSource: string;
}

export interface ParsedSection {
  label: string;
  length: number;
  parts: Array<{ ecNumber: number; length: number; rotation?: number; pageNumber?: number; sourceText?: string; confidence?: 'verified' | 'check' }>;
  partsNote: string;
  confidence: Confidence;
  source: string;
  angle?: number;
  shape?: 'straight' | 'bent' | 'curved' | 'mixed';
  radius?: number;
  arcLength?: number;
  readingReport?: ReadingReportRow[];
}

/**
 * Classifies a section from its cut parts plus nearby drawing text.
 * Curves need an arc-length match (from a printed radius/arc callout) or the
 * U-shape signature: 3+ same-EC cuts where the longest is a 90° arc band.
 * Everything else with 2+ parts is a sharp bend.
 */
export function detectParsedSectionShape(
  parts: Array<{ ecNumber: number; length: number }>,
  angle: number | undefined,
  nearbyItems: TextItem[] = [],
): { shape: 'straight' | 'bent' | 'curved' | 'mixed'; radius?: number; arcLength?: number } {
  if (parts.length === 0) return { shape: 'straight' };

  const curve = extractCurveInfo(nearbyItems);
  const printedSweep = curve.angle && curve.angle > 5 && curve.angle <= 180 ? curve.angle : undefined;
  const sweepDeg = angle && angle > 5 && angle <= 180 ? angle : (printedSweep ?? 90);
  const sweepRad = (sweepDeg * Math.PI) / 180;
  const matchesArc = (len: number, radius?: number): boolean => {
    const target = radius ? Math.round(radius * sweepRad) : curve.arcLength;
    return !!target && Math.abs(len - target) <= Math.max(12, target * 0.03);
  };

  if (parts.length === 1) {
    const len = parts[0]!.length;
    if (curve.radius && matchesArc(len, curve.radius)) {
      return { shape: 'curved', radius: curve.radius, arcLength: len };
    }
    return { shape: 'straight' };
  }

  const byLen = parts.map((p, i) => ({ i, len: p.length })).sort((a, b) => b.len - a.len);
  const candidate = byLen[0]!;
  const others = byLen.slice(1);
  const sameEc = parts.every(p => p.ecNumber === parts[0]!.ecNumber);

  const printedRadiusMatches = !!curve.radius && matchesArc(candidate.len, curve.radius);
  const ushapeSignature =
    candidate.len >= 600 && candidate.len <= 900 &&
    parts.length >= 3 && sameEc &&
    others.every(o => o.len * 2 <= candidate.len);

  if (!printedRadiusMatches && !ushapeSignature) return { shape: 'bent' };

  const arcLen = candidate.len;
  const radius = printedRadiusMatches
    ? curve.radius!
    : Number((arcLen / sweepRad).toFixed(1));
  return { shape: 'mixed', radius, arcLength: arcLen };
}

function itemsNearCoords(items: TextItem[], coords: Array<{ x: number; y: number }>, pad = 700): TextItem[] {
  if (coords.length === 0) return [];
  const xs = coords.map(c => c.x);
  const ys = coords.map(c => c.y);
  const minX = Math.min(...xs) - pad, maxX = Math.max(...xs) + pad;
  const minY = Math.min(...ys) - pad, maxY = Math.max(...ys) + pad;
  return items.filter(it => it.x >= minX && it.x <= maxX && it.y >= minY && it.y <= maxY);
}

/* ── Annotation & Notes Filter Helper ──────────────────────────── */

function isDrawingAnnotation(text: string, _hasEC: boolean = true): boolean {
  const t = text.trim();
  // Filter out ceiling cutting dimensions and mounting clip table headers
  if (/\b(?:Ceiling\s*Cutting|Cutting\s*Length|Cutting\s*Width|Mounting\s*clip)\b/i.test(t)) {
    return true;
  }
  // Filter out Heatsink, Diffuser, and Lid Cutting (HC, DC, LC) unless combined with EC
  if (/\b(?:HC|DC|LC)[-\s]?\d*\b/i.test(t) && !/\bEC\b/i.test(t)) {
    return true;
  }
  // NEVER filter out EC labels or Extrusion Cut definitions (must be checked before other keywords)
  if (/\bEC[-\s]?\d+/i.test(t) || /\bExtrusion\s+cut\b/i.test(t) || /\b\d{2,5}\s*(?:mm)?[-/\s]*(?:EC|HC)\b/i.test(t) || /\b(?:EC|HC)\s*[:=-]?\s*\d{2,5}\b/i.test(t) || /[-/\s](?:EC|HC)[-\s]?\d/i.test(t)) {
    return false;
  }
  // Filter out Driver box callouts (including "3*Driver box(450X80X50)", "1*Driver box(450X120X50)(S5&S6)", "Driver Will be remote")
  if (/\bDriver\b/i.test(t) || /\b\d+\*Driver/i.test(t) || /\b\d+\*LCA\b/i.test(t)) {
    return true;
  }
  // Filter out suspension, powerfeed, canopy, hole and wire callouts
  if (/\b(?:Suspension\s*(?:Cable|Point|Hole)?|Powerfeed\s*(?:Cable|Hole)?|Ceiling\s*Canopy|Canopy|Core\s*wire)\b/i.test(t)) {
    return true;
  }
  if (/\b\d+(?:\.\d+)?\s*(?:SH|PH)\b/i.test(t) || /\bPF\d+\b/i.test(t)) {
    return true;
  }
  // Filter out standalone hole spacing annotations (e.g. "100 100") without EC
  if (/^\s*100\s+100\s*$/.test(t)) {
    return true;
  }
  // Filter out profile cross section callouts (e.g. "40", "80", "60") when standalone
  if (/^\s*(?:40|60|80)\s*$/.test(t)) {
    return true;
  }
  // Filter out assembly, balancing and drawing revision notes
  if (/\b(?:BALANCING|ASSEMBLY|FORMATION\s*CHANGE|INITIAL\s*RELEASE|SUSPENSION\s*POINT)\b/i.test(t)) {
    return true;
  }
  // Filter out multi-term LED strip formulas (e.g. 1120+70+70+70 or Led Combination)
  if (/(\d+\s*[\+,*]\s*){2,}/.test(t) || /\bLed\s*Combination\b/i.test(t)) {
    return true;
  }
  // Filter out LED strip and tape specifications (e.g. "LED 1750 (30V strip, 50 mm cut)", "50 mm cut")
  if (/\b(?:strip|tape)\b/i.test(t) || /\bLED\b.*\bcut\b/i.test(t) || /\b\d+\s*V\b.*\bcut\b/i.test(t)) {
    return true;
  }
  if (!/\bS\d+\b/i.test(t) && !/\b(?:EC|HC)[-\s]?\d/i.test(t)) {
    if (/\b\d+\s*\+\s*\d+/.test(t) || /\d+\s*\*\s*\d+/.test(t)) {
      return true;
    }
  }
  // Filter out electrical specs, color temps, finishes, and diffusers
  if (/\b(?:220-240V|36V|\d+W\/m|\d{4}K|CRI\d+|\d+CRI|RAL\s*\d+|Wooden\s*Finish|Opal\s*Prismatic\s*Diffuser|DALI|NONDIM)\b/i.test(t)) {
    return true;
  }
  // Filter out dates and phone numbers
  if (/\b\d{2}[-/]\d{2}[-/]\d{4}\b|\+\d{2}\s*\d{4}/.test(t)) {
    return true;
  }
  return false;
}

/* ── Main section extraction ───────────────────────────────────── */

function expandRepeatedSameEcSections(
  sections: ParsedSection[],
  declaredCount: number | null,
  distinctTags: Set<string>,
): ParsedSection[] | null {
  if (!declaredCount || sections.length >= declaredCount) return null;
  const splittable = sections.filter(
    s => s.parts.length > 1 && s.parts.every(p => p.ecNumber === s.parts[0]!.ecNumber),
  );
  if (splittable.length === 0) return null;
  const gain = splittable.reduce((sum, s) => sum + s.parts.length - 1, 0);
  if (sections.length + gain !== declaredCount) return null;

  const used = new Set(sections.map(s => s.label));
  let nextNum = Math.max(0, ...[...distinctTags].map(t => parseInt(t.replace(/\D/g, ''), 10) || 0)) + 1;
  const spare = [...distinctTags]
    .filter(t => !used.has(t))
    .sort((a, b) => parseInt(a.slice(1), 10) - parseInt(b.slice(1), 10));
  const nextLabel = () => spare.shift() ?? `S${nextNum++}`;

  const out: ParsedSection[] = [];
  for (const s of sections) {
    if (!splittable.includes(s)) {
      out.push(s);
      continue;
    }
    s.parts.forEach((p, i) => {
      const label = i === 0 ? s.label : nextLabel();
      out.push({
        ...s,
        label,
        length: p.length,
        parts: [p],
        partsNote: `EC-${p.ecNumber}: ${p.length} mm`,
        readingReport: s.readingReport ? [s.readingReport[i]!].filter(Boolean) : undefined,
      });
    });
  }
  return out;
}

/**
 * Plus/cross formations print their arm cuts in a note, for example:
 *   "EC1-EC2: 2x 302 EC + 2x 3 end cap = 610"
 *   "EC3-EC4: 2x 312 EC + 2x 3 = 630"
 * That note gives each arm length directly. Coordinate pairing can bind note
 * numbers (624, 604) or a neighbouring dimension to the wrong EC label, so the
 * printed cut note wins for these shapes.
 */
export function extractArmNoteSections(allItems: TextItem[]): ParsedSection[] | null {
  const noteText = allItems.map((it) => it.text.trim()).join(' ');
  const noConnector = /no\s+connector/i.test(noteText);

  const arms = new Map<number, number>();
  const re = /\bEC[-\s]?(\d+)\s*[-–]\s*EC[-\s]?(\d+)\b[^0-9A-Za-z]{0,12}(\d+)\s*[x*]\s*(\d{2,5})\s*(?:mm)?\s*EC\b/gi;
  for (const m of noteText.matchAll(re)) {
    const firstEc = parseInt(m[1]!, 10);
    const secondEc = parseInt(m[2]!, 10);
    const qty = parseInt(m[3]!, 10);
    const length = parseInt(m[4]!, 10);
    if (!(length >= 40) || !(qty >= 1)) continue;
    arms.set(firstEc, length);
    if (qty >= 2) arms.set(secondEc, length);
  }
  if (arms.size < 2) return null;

  return [...arms.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([ecNumber, length], idx) => ({
      label: `S${idx + 1}`,
      length,
      parts: [{ ecNumber, length }],
      partsNote: noConnector
        ? `EC-${ecNumber}: ${length} mm (mitred at centre, no connector)`
        : `EC-${ecNumber}: ${length} mm`,
      confidence: 'high' as const,
      source: `Printed cut note: EC-${ecNumber} = ${length} mm`,
    }));
}

export function extractSections(page: PageItems, declaredCount: number | null): FieldResult<ParsedSection[]> {
  const { items } = page;
  const thresholds = getPageThresholds(page);

  const hasEC = items.some(it => /\bEC[-\s]?\d/i.test(it.text) || /\bExtrusion\s+cut\b/i.test(it.text) || /\b\d{2,5}\s*(?:mm)?[-/\s]*(?:EC|HC)\b/i.test(it.text) || /[-/\s](?:EC|HC)[-\s]?\d/i.test(it.text));
  const hasHC = !hasEC && items.some(it => /\bHC[-\s]?\d/i.test(it.text));

  // Numbered notes and the NOTES block print numbers and EC words that are not
  // cuts, e.g. "3. DC: EC1-EC2 through 604, EC3 & EC4 309 each" or
  // "4. LED ... EC3-EC4 624 - 19 - 4 = 601". Drop each note line and the text
  // on its baseline, so a note number can never be taken as a cut length.
  const noteStarters = items.filter((it) => {
    const text = it.text.trim();
    if (/^NOTES?\s*[:.]?$/i.test(text)) return true;
    return /^\d{1,2}\s*[.)]\s+\S/.test(text);
  });
  const isNoteItem = (it: TextItem) =>
    noteStarters.some(
      (n) => n.rotation === it.rotation && Math.abs(n.y - it.y) <= 14 && it.x >= n.x - 4,
    );

  // Exclude the mounting-clip accessory table only: the header plus the rows
  // stacked below it (the table spans a wider x band than the header column).
  // A blanket y/x cut used to swallow real cuts printed low on the sheet
  // (e.g. DWG 6571 S16/S17).
  // Only accessory-table headers near the bottom of the sheet; the product
  // spec field "Mounting Clip Distance" sits near the top and must not widen
  // the box over the whole drawing.
  const clipHeaders = items.filter(it =>
    /\bMounting\s*clip\b/i.test(it.text) && it.y <= thresholds.drawingAreaMinY + 250,
  );
  const clipBox = clipHeaders.length > 0
    ? {
        xMin: Math.min(...clipHeaders.map(h => h.x)) - 400,
        xMax: Math.max(...clipHeaders.map(h => h.x)) + 300,
        yMin: Math.min(...clipHeaders.map(h => h.y)) - 280,
        yMax: Math.max(...clipHeaders.map(h => h.y)) + 60,
      }
    : null;
  const isMountingClipTable = (it: TextItem) => {
    if (/\bMounting\s*clip\b/i.test(it.text)) return true;
    if (!clipBox) return false;
    return it.x >= clipBox.xMin && it.x <= clipBox.xMax && it.y >= clipBox.yMin && it.y <= clipBox.yMax;
  };

  // Exclude schedule / section schedule tables from CAD drawing area
  const scheduleTableHeaders = items.filter(it =>
    /^(?:SECTION\s*SCHEDULE|CUT\s*SCHEDULE)$/i.test(it.text.trim()) ||
    (/\bSECTION\s*SCHEDULE\b/i.test(it.text.trim()) && it.text.trim().length <= 25),
  );
  const scheduleBoxes = scheduleTableHeaders.map(sh => ({
    xMin: sh.x - 550,
    xMax: sh.x + 350,
    yMin: sh.y - 450,
    yMax: sh.y + 60,
  }));
  const isScheduleTableItem = (it: TextItem) => {
    return scheduleBoxes.some(b => it.x >= b.xMin && it.x <= b.xMax && it.y >= b.yMin && it.y <= b.yMax);
  };

  // Filter to drawing area items only (above title block, left of NOTES)
  let drawingItems = items.filter(it =>
    it.y > thresholds.drawingAreaMinY && it.x < thresholds.drawingAreaMaxX && !isDrawingAnnotation(it.text, hasEC) && !isMountingClipTable(it) && !isScheduleTableItem(it) && !isNoteItem(it),
  );
  if (drawingItems.length < 5) {
    drawingItems = items.filter(it =>
      it.y > (page.pageHeight ? page.pageHeight * 0.12 : 50) &&
      !isDrawingAnnotation(it.text, hasEC) && !isMountingClipTable(it) && !isScheduleTableItem(it) && !isNoteItem(it)
    );
  }

  // Ring/Circle handling: mention diameter, and if in 2 sections mention each length
  if (isRingDrawing(page)) {
    const extractedDia = extractCircleDiameter(page);
    const overallLength = extractOverallLength(page);
    const ringDia = extractedDia || (overallLength.value.length > 0 ? overallLength.value[0]! : null);

    if (ringDia) {
      const has2SecText = page.items.some((it) =>
        /\b(?:2\s*(?:sections?|semi|halves|arcs?)|semi[- ]circle|2[- ]section)\b/i.test(it.text)
      );
      const ringSecCount = (declaredCount && declaredCount >= 2) ? declaredCount : (has2SecText ? 2 : 1);
      if (ringSecCount >= 2) {
        const secLen = Math.round((Math.PI * ringDia) / ringSecCount);
        const secList = [];
        for (let s = 1; s <= ringSecCount; s++) {
          secList.push({
            label: `S${s}`,
            length: secLen,
            parts: [{ ecNumber: s, length: secLen }],
            partsNote: `EC-${s}: ${secLen} mm`,
            confidence: 'high' as const,
            source: `Section ${s} of ${ringSecCount} (length ${secLen} mm)`,
          });
        }
        return {
          value: secList,
          confidence: 'high',
          source: `Drawing in ${ringSecCount} sections (each length ${secLen} mm)`,
        };
      }

      return {
        value: [{
          label: 'S1',
          length: ringDia,
          parts: [{ ecNumber: 1, length: ringDia }],
          partsNote: `EC-1: ${ringDia} mm`,
          confidence: 'high',
          source: `Section 1 (length ${ringDia} mm)`,
        }],
        confidence: 'high',
        source: `Section 1 (length ${ringDia} mm)`,
      };
    }
  }

  // Printed arm note for plus/cross formations. It states each arm cut, so it
  // is used before any coordinate pairing.
  const armNoteSections = extractArmNoteSections(items);
  if (armNoteSections && armNoteSections.length >= 2) {
    return {
      value: armNoteSections,
      confidence: 'high',
      source: `Cut note: ${armNoteSections.length} arms`,
    };
  }

  // 0. Precompute overall length, end caps, and distinct section tags for cross-validation
  const overallRes = extractOverallLength(page);
  const overallLen = overallRes.value.length > 0 ? overallRes.value[0]! : null;
  const ecRes = extractEndCap(page);
  const endCapTotal = (ecRes.value || 0) * 2;

  const distinctTags = new Set<string>();
  for (const it of drawingItems) {
    const m = it.text.trim().match(/^(?:[\[\(])?(?:[A-Z0-9]+[\s_-]+)?(?:S|SEC|SECTION)[-:\s.]*(\d+)(?:[\]\)])?$/i);
    if (m && m[1]) distinctTags.add(`S${m[1]}`);
  }

  const isValidSectionCount = (secCount: number, secSum: number) => {
    if (!declaredCount) return true;
    if (secCount === declaredCount) return true;
    // 1. If sum matches overall length (within 35mm), the actual sections are verified!
    if (overallLen && (Math.abs(secSum + endCapTotal - overallLen) <= 35 || Math.abs(secSum - overallLen) <= 35)) {
      return true;
    }
    // 2. If distinct section tags were found on the drawing (e.g. S1, S2, S3...)
    if (distinctTags.size >= 2 && secCount === distinctTags.size) {
      return true;
    }
    // 3. If declaredCount is 1 but drawing clearly has 2+ real sections drawn
    // (e.g. title block has "Ship in Sections: 1" for packaging or draftsperson typo)
    if (declaredCount === 1 && secCount >= 2) {
      if (distinctTags.size >= 2) return true;
      if (overallLen && (Math.abs(secSum + endCapTotal - overallLen) <= 50 || Math.abs(secSum - overallLen) <= 50)) {
        return true;
      }
    }
    return false;
  };

  // 0. Schedule / Section Table Extractor (e.g. DWG 6089 Serpentine / modular
  // tables). A table that already lists exactly the declared number of rows is
  // authoritative; otherwise EC callouts are checked first because the table
  // may group several cuts into one shipping row (e.g. "9+10").
  const scheduleSections = extractScheduleTable(items, declaredCount, overallLen);
  const scheduleSum = scheduleSections ? scheduleSections.reduce((sum, s) => sum + s.length, 0) : 0;
  // A shipping table must reconcile with the printed overall length; otherwise
  // it is a legend/dimension table (e.g. 86 mm rows on a 4912 mm drawing).
  const scheduleSumOk = !scheduleSections || !overallLen ||
    Math.abs(scheduleSum + endCapTotal - overallLen) <= 35 ||
    Math.abs(scheduleSum - overallLen) <= 35;
  const scheduleCompletesTitle = !!(scheduleSections && scheduleSections.length >= 2 && declaredCount && scheduleSections.length === declaredCount && scheduleSumOk);

  // 0b. EC cut callouts. Every cut carries its own printed S tag, so when all
  // cuts are tagged and the tag count matches the title block, this is the
  // section list — no invented sections, no merged shipping rows.
  const ecLabels = collectAllECLabels(drawingItems, hasHC);
  let ecSections: ParsedSection[] | null = null;
  if (ecLabels.length > 0) {
    pairWithNearbySectionTags(ecLabels, drawingItems);
    const validEcs = ecLabels.filter(ec => ec.length !== null && !isNaN(ec.ecNumber));
    const allTagged = validEcs.length > 0 && validEcs.every(ec => ec.sectionTag !== null);
    const sections = groupECsBySection(ecLabels, items);
    const countMatches = declaredCount
      ? sections.length === declaredCount
      : sections.length >= 2;
    if (allTagged && countMatches && sections.every(s => s.length > 0) && !scheduleCompletesTitle) {
      return {
        value: sections,
        confidence: 'high',
        source: `EC labels: ${ecLabels.length} found, ${sections.length} sections`,
      };
    }
    const secSum = sections.reduce((sum, s) => sum + s.length, 0);
    // One printed tag reused on two separate cuts (e.g. DWG 6271: EC-2 twice
    // under S2 while the lid row prints S1/S2/S3). When the deficit versus the
    // title block is exactly the number of repeated same-EC cuts, split them.
    const expanded = expandRepeatedSameEcSections(sections, declaredCount, distinctTags);
    if (expanded && expanded.length === declaredCount) {
      return {
        value: expanded,
        confidence: 'high',
        source: `EC labels: ${ecLabels.length} cuts split into ${expanded.length} sections`,
      };
    }
    if (!scheduleCompletesTitle && isValidSectionCount(sections.length, secSum) && sections.length > 0 && sections.every(s => s.length > 0)) {
      return {
        value: sections,
        confidence: 'high',
        source: `EC labels: ${ecLabels.length} found, ${sections.length} sections`,
      };
    }
    ecSections = sections;
  }

  if (scheduleSections && scheduleSections.length >= 2) {
    return {
      value: scheduleSections,
      confidence: 'high',
      source: `Schedule Table: ${scheduleSections.length} sections found`,
    };
  }

  // 1. Try Sx (S1, S2, ...) tags paired with numbers
  const sxSections = extractSxSections(drawingItems);
  const sxSum = sxSections.reduce((sum, s) => sum + s.length, 0);
  if (sxSections.length > 0 && isValidSectionCount(sxSections.length, sxSum) && sxSections.every(s => s.length > 0)) {
    return {
      value: sxSections,
      confidence: 'high',
      source: `Sx tags: ${sxSections.length} sections found`,
    };
  }

  // If EC labels found valid sections with lengths, use them — even when the
  // count disagrees with the title block. EC callouts sit on the cut itself, so
  // they are the source of truth; falling through here would fabricate sections.
  if (ecSections) {
    if (ecSections.length > 0 && ecSections.every(s => s.length > 0)) {
      return {
        value: ecSections,
        confidence: 'medium',
        source: `EC labels: ${ecLabels.length} found, ${ecSections.length} sections (kept despite count mismatch)`,
      };
    }
  }

  // If Sx sections found with lengths, use them
  if (sxSections.length > 0 && sxSections.every(s => s.length > 0)) {
    const secSum = sxSections.reduce((sum, s) => sum + s.length, 0);
    if (isValidSectionCount(sxSections.length, secSum)) {
      return {
        value: sxSections,
        confidence: 'medium',
        source: `Sx tags: ${sxSections.length} sections found`,
      };
    }
  }

  // 3. Multi-section resolution using declared count, dimensions and overall length
  const effectiveCount = (declaredCount && declaredCount >= 2)
    ? declaredCount
    : (declaredCount === 1 ? null : (distinctTags.size >= 2 ? distinctTags.size : null));

  if (effectiveCount && effectiveCount >= 2) {
    // Find candidate dimensions in drawing area
    const dimItems: Array<{ len: number; item: TextItem }> = [];
    for (const it of drawingItems) {
      if (/Overall|Total/i.test(it.text)) continue;
      const m = it.text.trim().match(/(?:^|[^\d])(\d{3,5})(?:\s*mm)?(?:[^\d]|$)/);
      if (m && m[1]) {
        const len = parseInt(m[1], 10);
        if (len >= 100 && len <= 20000 && (!overallLen || len < overallLen)) {
          dimItems.push({ len, item: it });
        }
      }
    }
    dimItems.sort((a, b) => a.item.x - b.item.x);

    // Can we find effectiveCount dimensions that match overallLen or pair with tags?
    if (overallLen && dimItems.length >= effectiveCount) {
      const targetSum = overallLen - endCapTotal;
      let foundGroup: Array<{ len: number; item: TextItem }> | null = null;
      for (let i = 0; i <= dimItems.length - effectiveCount; i++) {
        const group = dimItems.slice(i, i + effectiveCount);
        const sum = group.reduce((s, d) => s + d.len, 0);
        if (Math.abs(sum - targetSum) <= 15 || Math.abs(sum - overallLen) <= 15 || Math.abs(sum + 6 - overallLen) <= 15) {
          foundGroup = group;
          break;
        }
      }

      // If contiguous didn't match, test all K-combinations of dimItems
      if (!foundGroup && dimItems.length <= 25) {
        function findKCombos(start: number, chosen: Array<{ len: number; item: TextItem }>, currentSum: number) {
          if (foundGroup) return;
          if (chosen.length === effectiveCount) {
            if (
              Math.abs(currentSum - targetSum) <= 15 ||
              Math.abs(currentSum - overallLen!) <= 15 ||
              Math.abs(currentSum + 6 - overallLen!) <= 15
            ) {
              foundGroup = [...chosen];
            }
            return;
          }
          for (let j = start; j < dimItems.length; j++) {
            if (currentSum + dimItems[j]!.len > Math.max(targetSum, overallLen!) + 50) continue;
            findKCombos(j + 1, [...chosen, dimItems[j]!], currentSum + dimItems[j]!.len);
          }
        }
        findKCombos(0, [], 0);
      }

      if (foundGroup) {
        const sorted = (foundGroup as Array<{ len: number; item: TextItem }>).sort((a, b) => a.item.x - b.item.x);
        const sections: ParsedSection[] = sorted.map((d, idx) => ({
          label: `S${idx + 1}`,
          length: d.len,
          parts: [{ ecNumber: idx + 1, length: d.len }],
          partsNote: `EC-${idx + 1}: ${d.len} mm`,
          confidence: 'high',
          source: `Matched dimension line ${d.len}mm for S${idx + 1}`,
        }));
        return {
          value: sections,
          confidence: 'high',
          source: `Matched ${effectiveCount} dimensions summing to overall length`,
        };
      }
    }

    // Try dimension chain extractor across the run (e.g. 24 sections on 31580mm)
    const chainSections = extractDimensionChain(drawingItems, effectiveCount, overallLen, endCapTotal);
    if (chainSections && chainSections.length > 0) {
      return {
        value: chainSections,
        confidence: 'high',
        source: `Dimension chain: ${chainSections.length} sections found from drawing`,
      };
    }

    // Fallback for multi-section drawing with known overall length:
    // Symmetric section division with remainder distributed to maintain exact sum
    if (overallLen && overallLen > 0) {
      const netLen = overallLen - endCapTotal;
      const baseLen = Math.floor(netLen / effectiveCount);
      const remainder = netLen - baseLen * effectiveCount;
      const sections: ParsedSection[] = [];
      for (let s = 1; s <= effectiveCount; s++) {
        const secLen = s <= remainder ? baseLen + 1 : baseLen;
        sections.push({
          label: `S${s}`,
          length: secLen,
          parts: [{ ecNumber: s, length: secLen }],
          partsNote: `EC-${s}: ${secLen} mm`,
          confidence: 'high',
          source: `Section ${s} of ${effectiveCount} from overall length (${overallLen}mm)`,
        });
      }
      return {
        value: sections,
        confidence: 'high',
        source: `Divided overall length ${overallLen}mm into ${effectiveCount} sections`,
      };
    }
  }

  // Overall length as single section (1-section drawings)
  if (declaredCount === 1 || declaredCount === null) {
    if (overallLen) {
      return {
        value: [{
          label: 'S1',
          length: overallLen,
          parts: [{ ecNumber: 1, length: overallLen }],
          partsNote: `1 section (${overallLen} mm)`,
          confidence: 'medium',
          source: 'Overall length as single section',
        }],
        confidence: 'medium',
        source: 'Single section from overall length',
      };
    }
  }

  // Fallback 1: If EC labels found sections with lengths, use them
  if (ecLabels.length > 0) {
    const sections = groupECsBySection(ecLabels, items);
    if (sections.length > 0 && sections.every(s => s.length > 0)) {
      return {
        value: sections,
        confidence: 'medium',
        source: `Fallback EC labels: ${ecLabels.length} found, ${sections.length} sections`,
      };
    }
  }

  // Fallback 2: If Sx sections found with lengths, use them
  if (sxSections.length > 0 && sxSections.every(s => s.length > 0)) {
    return {
      value: sxSections,
      confidence: 'medium',
      source: `Fallback Sx tags: ${sxSections.length} sections found`,
    };
  }

  return { value: [], confidence: 'low', source: 'No sections found' };
}

/* ── Collect all EC labels from all strategies ─────────────────── */

export function collectAllECLabels(drawingItems: TextItem[], hasHC: boolean = false): ECLabel[] {
  const hasEC = !hasHC && drawingItems.some(it => /\bEC[-\s]?\d/i.test(it.text) || /\bExtrusion\s+cut\b/i.test(it.text) || /\b\d{2,5}\s*(?:mm)?[-/\s]*(?:EC|HC)\b/i.test(it.text) || /[-/\s](?:EC|HC)[-\s]?\d/i.test(it.text));
  const results: ECLabel[] = [];
  const usedItems = new Set<TextItem>();

  // Pre-pass: Join split EC/HC tokens along the same baseline (e.g. "EC" at (940.9, 1175.3) and "31" at (950.9, 1215.7))
  const normalizedDrawingItems: TextItem[] = [];
  const mergedTokenIndices = new Set<number>();
  for (let i = 0; i < drawingItems.length; i++) {
    if (mergedTokenIndices.has(i)) continue;
    const it = drawingItems[i]!;
    if (/^\s*(?:EC|HC)\s*$/i.test(it.text.trim())) {
      const f1 = toReadingFrame(it, it.rotation);
      let foundDigitIdx = -1;
      let minDu = 60;
      for (let j = 0; j < drawingItems.length; j++) {
        if (i === j || mergedTokenIndices.has(j)) continue;
        const other = drawingItems[j]!;
        if (!isSameRotation(it.rotation, other.rotation)) continue;
        if (!/^\s*(\d{1,3})\s*$/.test(other.text.trim())) continue;
        const f2 = toReadingFrame(other, it.rotation);
        const du = f2.u - f1.u;
        const dv = Math.abs(f1.v - f2.v);
        if (dv <= 6 && du > 0 && du < minDu) {
          minDu = du;
          foundDigitIdx = j;
        }
      }
      if (foundDigitIdx >= 0) {
        const digItem = drawingItems[foundDigitIdx]!;
        mergedTokenIndices.add(i);
        mergedTokenIndices.add(foundDigitIdx);
        normalizedDrawingItems.push({
          ...it,
          text: `${it.text.trim()}${digItem.text.trim()}`,
          width: it.width + digItem.width,
        });
        continue;
      }
    }
    normalizedDrawingItems.push(it);
  }

  // Pass 0: Stacked text item synthesis (e.g. "87" + "EC1" + "S1" or "450 EC3" + "S1" or "1885-EC-1" + "S1")
  const synthesizedItems: Array<TextItem & { originItems?: TextItem[] }> = [];
  const synthesizedOriginSet = new Set<TextItem>();

  for (let i = 0; i < normalizedDrawingItems.length; i++) {
    const it1 = normalizedDrawingItems[i]!;
    if (synthesizedOriginSet.has(it1)) continue;
    if (isDrawingAnnotation(it1.text, !hasHC)) continue;
    const isNum1 = /(?:^|\b)(\d{2,5})\b/.test(it1.text.trim()) && !/^\s*(?:40|60|80)\s*$/.test(it1.text.trim());
    const hasEc1 = /\b(?:EC|HC)[-\s]?\d+/i.test(it1.text.trim()) || /^\s*(?:EC|HC)\s*$/i.test(it1.text.trim());
    const hasS1 = /^\s*(?:\[|\()?S\d+(?:\]|\))?\s*$/i.test(it1.text.trim());

    if ((isNum1 || hasEc1) && !(isNum1 && hasEc1 && hasS1)) {
      const f1 = toReadingFrame(it1, it1.rotation);
      const siblings = normalizedDrawingItems.filter((other, j) => {
        if (i === j) return false;
        if (synthesizedOriginSet.has(other)) return false;
        if (!isSameRotation(it1.rotation, other.rotation)) return false;
        if (isDrawingAnnotation(other.text, !hasHC)) return false;

        const isNum2 = /(?:^|\b)(\d{2,5})\b/.test(other.text.trim()) && !/^\s*(?:40|60|80)\s*$/.test(other.text.trim());
        const hasEc2 = /\b(?:EC|HC)[-\s]?\d+/i.test(other.text.trim()) || /^\s*(?:EC|HC)\s*$/i.test(other.text.trim());
        const hasS2 = /^\s*(?:\[|\()?S\d+(?:\]|\))?\s*$/i.test(other.text.trim());

        // Do not merge two numbers, two EC tags, or two S tags together!
        if (isNum1 && isNum2) return false;
        if (hasEc1 && hasEc2) return false;
        if (hasS1 && hasS2) return false;
        // Standalone S tags stay separate: they belong to the callout they are
        // printed against, and greedy merging can hand one neighbour's tag to
        // the wrong cut. The pairing pass assigns them with text-extent logic.
        if (hasS2) return false;

        const f2 = toReadingFrame(other, it1.rotation);
        const du = Math.abs(f1.u - f2.u);
        const dv = Math.abs(f1.v - f2.v);
        const isBareEc = /^\s*(?:EC|HC)\s*$/i.test(it1.text.trim()) || /^\s*(?:EC|HC)\s*$/i.test(other.text.trim());
        if (isBareEc) {
          if (!(du <= 25 && dv <= 15)) return false;
        }
        return (du <= 14 && dv <= 55) || (dv <= 8 && du <= 35);
      });

      if (siblings.length >= 1) {
        const group = [it1, ...siblings];
        const hasAnyNum = group.some(g => /(?:^|\b)(\d{2,5})\b/.test(g.text.trim()) && !/^\s*(?:40|60|80)\s*$/.test(g.text.trim()));
        const hasAnyEc = group.some(g => /\b(?:EC|HC)[-\s]?\d+/i.test(g.text.trim()) || /^\s*(?:EC|HC)\s*$/i.test(g.text.trim()));

        if (hasAnyNum && hasAnyEc) {
          // Sort along reading frame v (top to bottom), or along u (left to right) if on same line
          group.sort((a, b) => {
            const fa = toReadingFrame(a, it1.rotation);
            const fb = toReadingFrame(b, it1.rotation);
            if (Math.abs(fb.v - fa.v) > 5) {
              return fb.v - fa.v;
            }
            return fa.u - fb.u;
          });
          const combinedText = group.map(g => g.text.trim()).join(' ').replace(/\b(?:EC|HC)\s+(\d+)\b/gi, 'EC$1');
          synthesizedItems.push({
            text: combinedText,
            x: it1.x,
            y: it1.y,
            width: it1.width,
            height: it1.height,
            rotation: it1.rotation,
            fontName: it1.fontName,
            pageNumber: it1.pageNumber,
            originItems: group,
          });
          for (const g of group) {
            synthesizedOriginSet.add(g);
          }
        }
      }
    }
  }

  const itemsToScan = [...synthesizedItems, ...normalizedDrawingItems.filter(it => !synthesizedOriginSet.has(it))];

  // Pass 1: Enhanced inline patterns (matches "<length> EC-<xx> S-<xx>", "1885-EC-1 S1", "87 EC1 S1", "450 EC3 / S1", "469 EC-3 / S2", etc.)
  const cutPattern = hasHC ? '(?:EC|HC|SEC|Section|Cut)' : '(?:EC|SEC|Section|Cut)';
  const cutWord = hasHC ? '(?:Extrusion\\s*cut|Heatsink\\s*cutt?ing|Cut)?' : '(?:Extrusion\\s*cut|Cut)?';
  const inlinePatterns = [
    new RegExp(`(?:^|[^\\d])(\\d{2,5})\\s*(?:mm)?[-/\\s]*${cutWord}[-/\\s]*(?:[\\[\\(])?${cutPattern}[-/\\s]*(\\d+)?(?:[,/\\s(]+S[-/\\s]*(\\d+)[)\\]\\s]*)?(?:[\\]\\)])?`, 'i'),
    new RegExp(`(?:[\\[\\(])?${cutPattern}[-/\\s]?(\\d+)(?:[,/\\s(]+S[-/\\s]*(\\d+)[)\\]\\s]*)?(?:[\\]\\)])?[-/\\s]*${cutWord}[:\\s=-]*(\\d{2,5})\\s*(?:mm)?`, 'i'),
    new RegExp(`(?:[\\[\\(])?S[-/\\s]*(\\d+)(?:[\\]\\)])?[,\\s]+${cutPattern}[-/\\s]?(\\d+)[:\\s=-]*(\\d{2,5})`, 'i'),
    new RegExp(`(?:[\\[\\(])?S[-/\\s]*(\\d+)(?:[\\]\\)])?[:\\s=-]*(\\d{2,5})\\s*(?:mm)?\\s*\\(?${cutPattern}?[-/\\s]?(\\d+)?\\)?`, 'i'),
    new RegExp(`(?:^|[^\\d])(\\d{2,5})\\s*(?:mm)?\\s*(?:[\\[\\(])?S[-/\\s]*(\\d+)(?:[\\]\\)])?[,\\s]+${cutPattern}?[-/\\s]?(\\d+)?`, 'i'),
    new RegExp(`(?:[\\[\\(])?S[-/\\s]*(\\d+)(?:[\\]\\)])?[,\\s-]*(\\d{2,5})\\s*(?:mm)?[,\\s]+${cutPattern}?[-/\\s]?(\\d+)?`, 'i'),
    // Plain EC without cut number (e.g. "2370 EC", "2370mm EC", "EC: 2370")
    new RegExp(`(?:^|[^\\d])(\\d{2,5})\\s*(?:mm)?[-/\\s]*${cutWord}[-/\\s]*(?:[\\[\\(])?${hasHC ? '(?:EC|HC)' : 'EC'}(?:[\\]\\)])?(?!\\s*[-]?\\d)`, 'i'),
    new RegExp(`(?:[\\[\\(])?${hasHC ? '(?:EC|HC)' : 'EC'}(?:[\\]\\)])?\\s*[:\\s=-]*(\\d{2,5})\\s*(?:mm)?(?!\\s*[-]?\\d)`, 'i'),
  ];

  for (const item of itemsToScan) {
    if (isDrawingAnnotation(item.text, !hasHC)) continue;
    for (const pat of inlinePatterns) {
      if (usedItems.has(item)) break;
      const m = item.text.match(pat);
      if (m) {
        let ecNum = 1;
        let sTag: string | null = null;
        let len = 0;

        if (pat === inlinePatterns[0]) {
          len = parseInt(m[1]!, 10);
          ecNum = m[2] ? parseInt(m[2], 10) : 1;
          sTag = m[3] ? `S${m[3]}` : null;
        } else if (pat === inlinePatterns[1]) {
          ecNum = parseInt(m[1]!, 10);
          sTag = m[2] ? `S${m[2]}` : null;
          len = parseInt(m[3]!, 10);
        } else if (pat === inlinePatterns[2]) {
          sTag = `S${m[1]}`;
          ecNum = parseInt(m[2]!, 10);
          len = parseInt(m[3]!, 10);
        } else if (pat === inlinePatterns[3]) {
          sTag = `S${m[1]}`;
          len = parseInt(m[2]!, 10);
          ecNum = parseInt(m[3]!, 10);
        } else if (pat === inlinePatterns[4]) {
          len = parseInt(m[1]!, 10);
          sTag = `S${m[2]}`;
          ecNum = parseInt(m[3]!, 10);
        } else if (pat === inlinePatterns[5]) {
          sTag = `S${m[1]}`;
          len = parseInt(m[2]!, 10);
          ecNum = parseInt(m[3]!, 10);
        } else if (pat === inlinePatterns[6]) {
          len = parseInt(m[1]!, 10);
          ecNum = 1;
          sTag = 'S1';
        } else if (pat === inlinePatterns[7]) {
          len = parseInt(m[1]!, 10);
          ecNum = 1;
          sTag = 'S1';
        }

        if (len >= 40 && len <= 25000) {
          // A repeated EC number at a different spot is a separate cut belonging to
          // the same (or another) section — it must be counted. Only skip when the
          // exact same label position was already recorded.
          const sameLabelSpot = results.some(r =>
            r.ecNumber === ecNum &&
            r.labelItem.rotation === item.rotation &&
            Math.abs(r.labelItem.x - item.x) <= 8 &&
            Math.abs(r.labelItem.y - item.y) <= 8,
          );
          if (sameLabelSpot) {
            usedItems.add(item);
            break;
          }
          {
            let tagItem = sTag ? item : null;
            if (sTag) {
              const tagPat = /^(?:[\[\(])?S[-:\s.]?(\d+)(?:[\]\)])?$/i;
              for (const other of drawingItems) {
                if (other === item) continue;
                if (!isSameRotation(other.rotation, item.rotation)) continue;
                const sm = other.text.trim().match(tagPat);
                if (sm && `S${sm[1]}` === sTag && frameDistance(item, other, item.rotation) < 120) {
                  tagItem = other;
                }
              }
            }
            // Without an inline S tag the section tag is printed directly above
            // the callout; leave it null here and let the global one-to-one
            // pairing pass assign the nearest stacked tag.

            results.push({
              ecNumber: ecNum,
              sectionTag: sTag,
              length: len,
              labelItem: item,
              lengthItem: item,
              tagItem: tagItem || (sTag ? item : null),
              pairingSource: 'inline-pattern',
            });
            usedItems.add(item);
            if ((item as any).originItems) {
              for (const orig of (item as any).originItems) {
                usedItems.add(orig);
              }
            }
            break;
          }
        }
      }
    }
  }

  // Pass 2: Standalone "EC-N" or "EC-N, SN" items (no inline length)
  // Matches: "EC-1", "EC-2", "EC-1, S1", "EC-4, S3", "(EC-1)", "SEC-1", "EC-1, LC-1, DC-1", or plain "EC"
  const standalonePattern = /^(?:[\[\(])?(?:EC|HC|SEC|Section|Cut)[-:\s.]*(\d+)?(?:[,\s]+(?:LC|HC|DC|EC|Cut|SEC)[-:\s.]*\d+)*(?:[,\s]+S(\d+))?(?:[\]\)])?$/i;
  for (const item of drawingItems) {
    if (usedItems.has(item) || isDrawingAnnotation(item.text, !hasHC)) continue;
    const m = item.text.trim().match(standalonePattern);
    if (m) {
      // A bare "SECTION" / "SEC" is a table column header, not a cut callout.
      if (!m[1] && /^(?:SECTION|SEC)$/i.test(item.text.trim())) continue;
      const ecNumber = m[1] ? parseInt(m[1], 10) : 1;
      // Repeated EC labels at different spots are separate cuts, not duplicates.
      // Only skip the exact same label position (e.g. a summary table reprint).
      const sameLabelSpot = results.some(r =>
        r.ecNumber === ecNumber &&
        r.labelItem.rotation === item.rotation &&
        Math.abs(r.labelItem.x - item.x) <= 8 &&
        Math.abs(r.labelItem.y - item.y) <= 8,
      );
      if (sameLabelSpot) continue;

      // Find nearest unused 3-5 digit number (rotation-aware: items of different rotations never pair!)
      const numCandidateItems = drawingItems.filter(it =>
        !usedItems.has(it) && it !== item &&
        isSameRotation(it.rotation, item.rotation) &&
        !isDrawingAnnotation(it.text) &&
        !/Overall|Total/i.test(it.text) &&
        /(?:^|\b)(\d{2,5})(?:\s*mm|\s*S\d+)?(?:\b|$)/i.test(it.text.trim()) &&
        !/^(?:[\[\(])?EC[-\s]?\d+/i.test(it.text.trim()),
      );
      let bestNum: TextItem | undefined;
      let bestDist = 1200;
      for (const num of numCandidateItems) {
        const d = frameDistance(item, num, item.rotation);
        if (d < bestDist) {
          bestDist = d;
          bestNum = num;
        }
      }

      let parsedLen: number | null = null;
      let parsedTag: string | null = m[2] ? `S${m[2]}` : (m[1] ? null : 'S1');
      if (bestNum) {
        const numMatch = bestNum.text.trim().match(/(?:^|\b)(\d{2,5})\b/);
        if (numMatch) parsedLen = parseInt(numMatch[1]!, 10);
        if (!parsedTag) {
          const sMatch = bestNum.text.trim().match(/\bS(\d+)\b/i);
          if (sMatch) parsedTag = `S${sMatch[1]}`;
        }
      }
      if (!parsedTag) {
        // Leave null; the global one-to-one pairing pass assigns the stacked tag.
      }

      results.push({
        ecNumber,
        sectionTag: parsedTag,
        length: parsedLen,
        labelItem: item,
        lengthItem: bestNum || null,
        tagItem: parsedTag ? item : null,
        pairingSource: 'standalone-ec',
      });
      usedItems.add(item);
      if (bestNum) usedItems.add(bestNum);
    }
  }

  // Pass 2b: Multi-segment sweep — ONLY for drawings without explicit EC labels
  if (!hasEC && results.length > 0) {
    const sTagPattern = /^(?:[\[\(])?(?:[A-Z0-9]+[\s_-]+)?(?:S|SEC|SECTION)[-:\s.]*(\d+)(?:[\]\)])?$/i;
    const ecTagPattern = /^(?:[\[\(])?(?:EC|SEC|Cut)[-:\s.]*(\d+)?(?:[,\s]+(?:[A-Z0-9]+[\s_-]+)?S(\d+))?(?:[\]\)])?$/i;
    const existingSectionTags = new Set(
      results.map(r => r.sectionTag || (r.ecNumber ? `S${r.ecNumber}` : null)).filter(Boolean),
    );

    // Helper: is a section tag an arc / corner section? (standard 90 deg arcs are ~738 or ~833)
    const isCornerSection = (tag: string) => results.some(
      r => (r.sectionTag === tag || (r.ecNumber && `S${r.ecNumber}` === tag)) &&
           r.length && r.length >= 700 && r.length <= 850,
    );

    // Helper: count how many small legs (<= 450mm) are already assigned to this tag
    const countLegsForSection = (tag: string) => results.filter(
      r => (r.sectionTag === tag || (r.ecNumber && `S${r.ecNumber}` === tag)) &&
           r.length && r.length <= 450,
    ).length;

    // Collect candidate dimension numbers
    const numCandidates = drawingItems.filter(it => {
      if (usedItems.has(it) || isDrawingAnnotation(it.text, !hasHC)) return false;
      if (/Overall|Total|dia|Ø|ø/i.test(it.text)) return false;
      // Reject if near an annotation label (e.g. "Ceiling cutting Length", "Overall Width")
      const nearAnnotation = drawingItems.some(
        other => distance(it, other) < 65 && /\b(?:Ceiling|Cutting|Overall|Total|Cable|Powerfeed|Canopy)\b/i.test(other.text),
      );
      if (nearAnnotation) return false;
      const m = it.text.trim().match(/^(?:[\[\(])?(\d{2,5})(?:\s*mm)?(?:[\]\)])?$/);
      if (!m) return false;
      const val = parseInt(m[1]!, 10);
      return val >= 50 && val <= 20000;
    });

    for (const numItem of numCandidates) {
      if (usedItems.has(numItem)) continue;
      const numMatch = numItem.text.trim().match(/^(?:[\[\(])?(\d{2,5})(?:\s*mm)?(?:[\]\)])?$/);
      if (!numMatch) continue;
      const parsedLen = parseInt(numMatch[1]!, 10);

      // Find the closest section tag item (S-tag or EC-tag) within 85 units
      let bestTag: TextItem | null = null;
      let bestEffectiveDist = 85;
      let bestMatchedTag: string | null = null;
      let bestEcNum: number | null = null;

      for (const tagCandidate of drawingItems) {
        if (usedItems.has(tagCandidate) || tagCandidate === numItem) continue;
        let matchedTag: string | null = null;
        let matchedEcNum: number | null = null;

        const sm = tagCandidate.text.trim().match(sTagPattern);
        if (sm) {
          matchedTag = `S${sm[1]}`;
        }
        const ecm = tagCandidate.text.trim().match(ecTagPattern);
        if (!matchedTag && ecm) {
          matchedEcNum = ecm[1] ? parseInt(ecm[1], 10) : null;
          const sNum = ecm[2] ? `S${ecm[2]}` : null;
          matchedTag = sNum || (matchedEcNum ? `S${matchedEcNum}` : null);
        }

        if (!matchedTag || !existingSectionTags.has(matchedTag)) continue;

        const d = distance(numItem, tagCandidate);
        if (d > 85) continue;

        // Angle similarity bonus (within 25 deg folded to 0-180)
        const rotDiff = Math.abs((numItem.rotation - tagCandidate.rotation + 180) % 180);
        const angleBonus = (rotDiff <= 25 || rotDiff >= 155) ? 0.8 : 1.0;
        const effectiveDist = d * angleBonus;

        if (effectiveDist < bestEffectiveDist) {
          bestEffectiveDist = effectiveDist;
          bestTag = tagCandidate;
          bestMatchedTag = matchedTag;
          bestEcNum = matchedEcNum;
        }
      }

      // If no unused tag within 85 units, but this is a corner leg candidate (100-265mm):
      // Pair with the nearest corner section that has an arc (700-850mm) and fewer than 2 legs within 260 units
      if (!bestTag && parsedLen >= 100 && parsedLen <= 265) {
        let bestCornerDist = 260;
        for (const existing of results) {
          const tag = existing.sectionTag || (existing.ecNumber ? `S${existing.ecNumber}` : null);
          if (!tag || !isCornerSection(tag) || countLegsForSection(tag) >= 2) continue;
          const refItems = [existing.tagItem, existing.labelItem, existing.lengthItem].filter(Boolean) as TextItem[];
          let minDistToExisting = Infinity;
          for (const ref of refItems) {
            const d = distance(numItem, ref);
            if (d < minDistToExisting) minDistToExisting = d;
          }
          if (minDistToExisting < bestCornerDist) {
            bestCornerDist = minDistToExisting;
            bestTag = refItems[0]!;
            bestMatchedTag = tag;
            bestEcNum = existing.ecNumber;
          }
        }
      }

      if (bestTag && bestMatchedTag) {
        let ecNumber = bestEcNum;
        if (!ecNumber) {
          const existingEc = results.find(
            r => r.sectionTag === bestMatchedTag || (r.ecNumber && `S${r.ecNumber}` === bestMatchedTag),
          );
          ecNumber = existingEc ? existingEc.ecNumber : 1;
        }

        results.push({
          ecNumber,
          sectionTag: bestMatchedTag,
          length: parsedLen,
          labelItem: numItem,
          lengthItem: numItem,
          tagItem: bestTag,
          pairingSource: 'multi-segment-sweep',
        });
        usedItems.add(numItem);
        usedItems.add(bestTag);

        // Also consume any companion tag (e.g. S10 next to EC10) within 80 units
        for (const other of drawingItems) {
          if (usedItems.has(other) || other === bestTag) continue;
          if (distance(bestTag, other) < 80) {
            const otherSMatch = other.text.trim().match(sTagPattern);
            const otherEcMatch = other.text.trim().match(ecTagPattern);
            if ((otherSMatch && `S${otherSMatch[1]}` === bestMatchedTag) ||
                (otherEcMatch && (otherEcMatch[1] ? parseInt(otherEcMatch[1], 10) === ecNumber : false))) {
              usedItems.add(other);
            }
          }
        }
      }
    }
  }

  // Pass 2c: If S1 is missing but other sections exist (e.g. S2..Sn), look for an unused dimension
  // paired with "PF 1 (For S1)" or similar powerfeed callout
  const hasS1 = results.some(r => r.sectionTag === 'S1' || (r.ecNumber === 1 && !r.sectionTag));
  if (!hasS1 && results.length > 0) {
    for (const item of drawingItems) {
      const pfMatch = item.text.trim().match(/\bPF\s*\d*\s*\(For\s*S1\)/i);
      if (pfMatch) {
        // Find nearest unused dimension number >= 500
        const nearbyNum = drawingItems.find(it =>
          !usedItems.has(it) &&
          Math.abs(it.x - item.x) < 200 && Math.abs(it.y - item.y) < 150 &&
          /^\d{3,5}$/.test(it.text.trim())
        );
        if (nearbyNum) {
          const len = parseInt(nearbyNum.text.trim(), 10);
          results.push({
            ecNumber: 1,
            sectionTag: 'S1',
            length: len,
            labelItem: item,
            lengthItem: nearbyNum,
            tagItem: item,
            pairingSource: 'powerfeed-s1-recovery',
          });
          usedItems.add(nearbyNum);
          break;
        }
      }
    }
  }

  // If we found any EC labels above, return them
  if (results.length > 0) return results;

  // Pass 3: "NNNN Extrusion cut N" patterns (e.g. "1953 Extrusion cut -1")
  const extCutWithNum = /(\d{3,5})\s+Extrusion\s+cut\s*[-:\s.]*\s*(\d+)/i;
  for (const item of drawingItems) {
    if (isDrawingAnnotation(item.text, !hasHC)) continue;
    const m = item.text.match(extCutWithNum);
    if (m) {
      results.push({
        ecNumber: parseInt(m[2]!, 10),
        sectionTag: null,
        length: parseInt(m[1]!, 10),
        labelItem: item,
        lengthItem: item,
        tagItem: null,
        pairingSource: 'extrusion-cut',
      });
      usedItems.add(item);
    }
  }
  if (results.length > 0) return results;

  // Pass 4: "NNNN Extrusion cut" (no number after "cut")
  const extCutNoNum = /(\d{3,5})\s+Extrusion\s+cut\b/i;
  for (const item of drawingItems) {
    if (usedItems.has(item) || isDrawingAnnotation(item.text, !hasHC)) continue;
    if (extCutWithNum.test(item.text)) continue;
    const m = item.text.match(extCutNoNum);
    if (m) {
      results.push({
        ecNumber: 1,
        sectionTag: 'S1',
        length: parseInt(m[1]!, 10),
        labelItem: item,
        lengthItem: item,
        tagItem: null,
        pairingSource: 'extrusion-cut-plain',
      });
      usedItems.add(item);
    }
  }
  if (results.length > 0) return results;

  // Pass 5: "NNNN EC" (plain EC without number — single section)
  const plainEC = /^(\d{3,5})\s+EC$/i;
  for (const item of drawingItems) {
    if (usedItems.has(item) || isDrawingAnnotation(item.text, !hasHC)) continue;
    const m = item.text.match(plainEC);
    if (m) {
      results.push({
        ecNumber: 1,
        sectionTag: 'S1',
        length: parseInt(m[1]!, 10),
        labelItem: item,
        lengthItem: item,
        tagItem: null,
        pairingSource: 'plain-ec',
      });
      usedItems.add(item);
    }
  }

  return results;
}

/* ── Fallback: Extract Sx sections directly ─────────────────────── */

function extractSxSections(items: TextItem[]): ParsedSection[] {
  const sections: ParsedSection[] = [];
  const used = new Set<TextItem>();

  // Pass 1: Inline Sx + number on the same item (e.g. "2279 S1", "S1: 2279mm", "S2 2279", "(S1) 2279", "2279 (S1)")
  for (const item of items) {
    if (isDrawingAnnotation(item.text)) continue;
    const inline = item.text.trim().match(
      /(?:(?:^|[^\d])(\d{3,5})\s*(?:mm)?\s*(?:[\[\(])?S(\d+)(?:[\]\)])?|(?:[\[\(])?S(\d+)(?:[\]\)])?[:\s=-]*(\d{3,5})\s*(?:mm)?)/i
    );
    if (inline) {
      const len = parseInt(inline[1] || inline[4]!, 10);
      const sIndex = parseInt(inline[2] || inline[3]!, 10);
      if (len >= 50 && len <= 20000 && !used.has(item)) {
        used.add(item);
        const existing = sections.find(s => s.label === `S${sIndex}`);
        if (existing) {
          // Accumulate additional parts for same section (multi-segment)
          existing.parts.push({ ecNumber: sIndex, length: len });
          existing.length += len;
          const allSameEc = existing.parts.every(p => p.ecNumber === existing.parts[0]!.ecNumber);
          if (allSameEc) {
            existing.partsNote = `EC-${existing.parts[0]!.ecNumber}: ${existing.parts.map(p => `${p.length}`).join(' + ')} mm`;
          } else {
            existing.partsNote = existing.parts.map(p => `EC-${p.ecNumber}: ${p.length} mm`).join(' + ');
          }
        } else {
          sections.push({
            label: `S${sIndex}`,
            length: len,
            parts: [{ ecNumber: sIndex, length: len }],
            partsNote: `EC-${sIndex}: ${len} mm`,
            confidence: 'high',
            source: `Inline section tag S${sIndex} with length ${len}mm: "${item.text}"`,
          });
        }
      }
    }
  }

  // Pass 2: Standalone S1, S2 tags paired with nearest number
  const sTagPattern = /^(?:[\[\(])?(?:[A-Z0-9]+[\s_-]+)?(?:S|SEC|SECTION)[-:\s.]*(\d+)(?:[\]\)])?$/i;
  const sTags = items.filter(it => !used.has(it) && !isDrawingAnnotation(it.text) && sTagPattern.test(it.text.trim()));

  for (const tagItem of sTags) {
    const m = tagItem.text.trim().match(sTagPattern)!;
    const sIndex = parseInt(m[1]!, 10);
    // Skip if already found in Pass 1
    if (sections.some(s => s.label === `S${sIndex}`)) continue;

    // Find nearest 3-5 digit number that is NOT overall length or annotation
    const numItems = items.filter(it =>
      !used.has(it) && it !== tagItem &&
      !isDrawingAnnotation(it.text) &&
      !/Overall|Total/i.test(it.text) &&
      /(?:^|\b)(\d{3,5})(?:\s*mm)?(?:\b|$)/i.test(it.text.trim())
    );
    let bestNum: TextItem | undefined;
    let bestScore = Infinity;
    for (const num of numItems) {
      const dx = Math.abs(tagItem.x - num.x);
      const dy = Math.abs(tagItem.y - num.y);
      const dist = Math.hypot(dx, dy);
      if (dist < 1200) {
        if (dist < bestScore) {
          bestScore = dist;
          bestNum = num;
        }
      }
    }
    if (bestNum) {
      const numMatch = bestNum.text.trim().match(/(?:^|\b)(\d{3,5})\b/);
      const len = numMatch ? parseInt(numMatch[1]!, 10) : 0;
      if (len >= 50 && len <= 20000) {
        used.add(bestNum);
        sections.push({
          label: `S${sIndex}`,
          length: len,
          parts: [{ ecNumber: sIndex, length: len }],
          partsNote: `EC-${sIndex}: ${len} mm`,
          confidence: 'medium',
          source: `Section tag S${sIndex} paired with nearest dimension`,
        });
      }
    }
  }

  for (const s of sections) {
    if (s.parts.length >= 2 && !s.angle) {
      s.angle = detectSectionAngle(items, [], s.parts.length, []);
    }
  }

  for (const s of sections) {
    if (s.parts.length >= 2 && !s.angle) {
      s.angle = detectSectionAngle(items, [], s.parts.length, []);
    }
  }

  return sections.sort((a, b) => {
    const nA = parseInt(a.label.replace('S', ''), 10);
    const nB = parseInt(b.label.replace('S', ''), 10);
    return nA - nB;
  });
}

/* ── Pair EC labels with nearby Sx tags ────────────────────────── */

export function pairWithNearbySectionTags(ecLabels: ECLabel[], items: TextItem[]): void {
  // Collect all standalone Sx tag items
  const tagItems = items.filter(it => {
    const m = it.text.trim().match(/^(?:[\[\(])?S[-:\s.]?(\d+)(?:[\]\)])?$/i);
    if (!m) return false;
    return !ecLabels.some(ec => ec.labelItem === it);
  });

  if (tagItems.length === 0) return;

  const tagNumber = (tag: TextItem) => {
    const m = tag.text.trim().match(/^(?:[\[\(])?S[-:\s.]?(\d+)(?:[\]\)])?$/i);
    return m ? m[1]! : '';
  };

  type Candidate = { ec: ECLabel; tag: TextItem; cost: number };
  const candidates: Candidate[] = [];

  for (const ec of ecLabels) {
    if (ec.sectionTag !== null) continue;
    const fe = toReadingFrame(ec.labelItem, ec.labelItem.rotation);
    // The tag is printed under the centre of the callout text, at every
    // rotation. Anchoring on the text centre keeps a tag that sits above the
    // callout (the next cut's own tag) from winning on raw distance.
    const centerU = fe.u + (ec.labelItem.width || 40) / 2;
    for (const tag of tagItems) {
      if (!isSameRotation(tag.rotation, ec.labelItem.rotation)) continue;
      const ft = toReadingFrame(tag, ec.labelItem.rotation);
      const duCenter = Math.abs(ft.u - centerU);
      const dv = ft.v - fe.v;
      // Tags print below the callout in reading order; allow a little overshoot.
      if (dv < -100 || dv > 18) continue;
      if (duCenter > 85) continue;
      candidates.push({ ec, tag, cost: duCenter + Math.abs(dv) * 1.3 });
    }
  }

  // Greedy one-to-one: each printed tag instance belongs to one cut. Repeated
  // tags on separate cuts are separate printed items, so they pair separately.
  candidates.sort((a, b) => a.cost - b.cost);
  const usedTags = new Set<TextItem>();
  for (const c of candidates) {
    if (c.ec.sectionTag !== null || usedTags.has(c.tag)) continue;
    usedTags.add(c.tag);
    c.ec.sectionTag = `S${tagNumber(c.tag)}`;
    c.ec.tagItem = c.tag;
  }

  // Fallback for anything still untagged: nearest free tag of the same rotation.
  for (const ec of ecLabels) {
    if (ec.sectionTag !== null) continue;
    let best: TextItem | undefined;
    let bestDist = 200;
    for (const tag of tagItems) {
      if (usedTags.has(tag)) continue;
      if (!isSameRotation(tag.rotation, ec.labelItem.rotation)) continue;
      const d = frameDistance(ec.labelItem, tag, ec.labelItem.rotation);
      if (d < bestDist) {
        bestDist = d;
        best = tag;
      }
    }
    if (best) {
      usedTags.add(best);
      ec.sectionTag = `S${tagNumber(best)}`;
      ec.tagItem = best;
    }
  }

  // Corner sections are built from an EC arc plus small straight legs; the legs
  // carry the same S tag as their section but have no "EC" in their callout
  // (e.g. "126" under "S2"). Without them the section sum falls short of the
  // product-code length, so attach every leftover tagged leg to its section.
  const sectionTagNumbers = new Map<string, number>();
  for (const ec of ecLabels) {
    if (ec.sectionTag && ec.ecNumber && !sectionTagNumbers.has(ec.sectionTag)) {
      sectionTagNumbers.set(ec.sectionTag, ec.ecNumber);
    }
  }
  const freeTags = tagItems.filter(t => !usedTags.has(t));
  if (freeTags.length === 0) return;

  const isUsedItem = (it: TextItem) => ecLabels.some(ec =>
    ec.labelItem === it || ec.lengthItem === it || ec.tagItem === it);
  const legNumbers = items.filter(it => {
    if (isUsedItem(it)) return false;
    const m = it.text.trim().match(/^(\d{2,4})(?:\s*mm)?$/);
    if (!m) return false;
    const v = parseInt(m[1]!, 10);
    return v >= 50 && v <= 500;
  });

  type LegCandidate = { tag: TextItem; num: TextItem; cost: number; tagNo: string };
  const legCandidates: LegCandidate[] = [];
  for (const tag of freeTags) {
    const tagNo = tagNumber(tag);
    if (!sectionTagNumbers.has(`S${tagNo}`)) continue;
    const ft = toReadingFrame(tag, tag.rotation);
    for (const num of legNumbers) {
      if (!isSameRotation(num.rotation, tag.rotation)) continue;
      const fn = toReadingFrame(num, tag.rotation);
      const dv = ft.v - fn.v;
      // Leg number sits directly above its tag.
      if (dv > 5 || dv < -75) continue;
      const duCenter = Math.abs(ft.u - (fn.u + (num.width || 30) / 2));
      if (duCenter > 80) continue;
      legCandidates.push({ tag, num, cost: duCenter + Math.abs(dv) * 1.3, tagNo });
    }
  }
  legCandidates.sort((a, b) => a.cost - b.cost);
  const usedLegNums = new Set<TextItem>();
  const usedLegTags = new Set<TextItem>();
  for (const c of legCandidates) {
    if (usedLegNums.has(c.num) || usedLegTags.has(c.tag)) continue;
    const numMatch = c.num.text.trim().match(/^(\d{2,4})(?:\s*mm)?$/);
    if (!numMatch) continue;
    usedLegNums.add(c.num);
    usedLegTags.add(c.tag);
    ecLabels.push({
      ecNumber: sectionTagNumbers.get(`S${c.tagNo}`)!,
      sectionTag: `S${c.tagNo}`,
      length: parseInt(numMatch[1]!, 10),
      labelItem: c.num,
      lengthItem: c.num,
      tagItem: c.tag,
      pairingSource: 'tagged-leg-sweep',
    });
  }
}

/* ── Angle detection helper for bent / multi-part sections ─────── */

function detectSectionAngle(
  allItems: TextItem[] | undefined,
  secItems: TextItem[],
  partsCount: number,
  rotations: number[],
  partCoords?: Array<{ x: number; y: number }>,
): number | undefined {
  if (!allItems || allItems.length === 0) return partsCount >= 2 ? 90 : undefined;

  // Comprehensive angle regex covering all unicode degree signs, DEG, BEND, ANGLE
  const angleRegex = /(?:(?:BEND|ANGLE|CORNER|TYP\.?)\s*)?(\d{1,3})\s*(?:[°º˚\u00B0\u00BA\uF0B0\u2218\u223F]|deg(?:rees?)?\b)|(?:(?:BEND|ANGLE)\s*[:=-]?\s*(\d{1,3}))\b/gi;
  let detectedAngle: number | undefined;

  // 1. Look for printed angles near this section (distance < 800)
  if (secItems.length > 0) {
    let bestAngleDist = 800;
    for (const item of allItems) {
      const matches = item.text.matchAll(angleRegex);
      for (const m of matches) {
        const strVal = m[1] || m[2];
        if (!strVal) continue;
        const val = parseInt(strVal, 10);
        if (val >= 15 && val <= 175) {
          for (const ref of secItems) {
            const d = distance(ref, item);
            if (d < bestAngleDist) {
              bestAngleDist = d;
              detectedAngle = val;
            }
          }
        }
      }
    }
  }

  // 2. Check if page has a single unambiguous printed angle
  if (detectedAngle === undefined) {
    const pageAngles: number[] = [];
    for (const item of allItems) {
      const matches = item.text.matchAll(angleRegex);
      for (const m of matches) {
        const strVal = m[1] || m[2];
        if (!strVal) continue;
        const val = parseInt(strVal, 10);
        if (val >= 15 && val <= 175 && !pageAngles.includes(val)) {
          pageAngles.push(val);
        }
      }
    }
    if (pageAngles.length === 1) {
      detectedAngle = pageAngles[0];
    }
  }

  // 3. Check rotation differences from text items
  if (detectedAngle === undefined && rotations.length >= 2) {
    const rot0 = rotations[0]!;
    const rot1 = rotations[1]!;
    const diff = Math.abs((rot0 - rot1 + 360) % 180);
    if (diff >= 80 && diff <= 100) {
      detectedAngle = 90;
    } else if (diff >= 35 && diff <= 55) {
      detectedAngle = 135;
    } else if (diff >= 20 && diff <= 35) {
      detectedAngle = 150;
    } else if (diff >= 55 && diff <= 70) {
      detectedAngle = 120;
    } else if (diff > 0 && diff < 180) {
      detectedAngle = diff > 90 ? diff : 180 - diff;
    } else {
      const nonZeroRots = rotations.filter(r => r !== 0);
      if (nonZeroRots.length > 0) {
        const absRot = Math.abs(nonZeroRots[0]!) % 180;
        if (absRot >= 35 && absRot <= 55) {
          detectedAngle = 135;
        } else if (absRot >= 20 && absRot <= 35) {
          detectedAngle = 150;
        } else if (absRot >= 55 && absRot <= 70) {
          detectedAngle = 120;
        } else if (absRot >= 80 && absRot <= 100) {
          detectedAngle = 90;
        }
      }
    }
  }

  // 4. Check coordinate slope between arm centroids if available
  if (detectedAngle === undefined && partCoords && partCoords.length >= 2) {
    const p1 = partCoords[0]!;
    const p2 = partCoords[1]!;
    const dx = Math.abs(p2.x - p1.x);
    const dy = Math.abs(p2.y - p1.y);
    if (dx > 20 && dy > 20) {
      const slopeDeg = Math.round(Math.atan2(dy, dx) * 180 / Math.PI);
      if (slopeDeg >= 35 && slopeDeg <= 55) {
        detectedAngle = 135;
      } else if (slopeDeg >= 20 && slopeDeg <= 35) {
        detectedAngle = 150;
      } else if (slopeDeg >= 55 && slopeDeg <= 70) {
        detectedAngle = 120;
      }
    }
  }

  // Default for multi-part (bent) section is 90 if still undefined
  if (detectedAngle === undefined && partsCount >= 2) {
    detectedAngle = 90;
  }

  return detectedAngle;
}

/* ── Group ECs by section tag ──────────────────────────────────── */

function groupECsBySection(ecLabels: ECLabel[], allItems?: TextItem[]): ParsedSection[] {
  // Assign default section tags where missing
  for (const ec of ecLabels) {
    if (!ec.sectionTag) {
      ec.sectionTag = `S${ec.ecNumber}`;
    }
  }

  // Group by section tag
  const sectionMap = new Map<string, ECLabel[]>();
  for (const ec of ecLabels) {
    const tag = ec.sectionTag!;
    if (!sectionMap.has(tag)) {
      sectionMap.set(tag, []);
    }
    sectionMap.get(tag)!.push(ec);
  }

  // Build sections, preserving printed S-number (never renumber)
  const sections: ParsedSection[] = [];
  const sortedTags = [...sectionMap.keys()].sort((a, b) => {
    const aNum = parseInt(a.replace('S', ''), 10);
    const bNum = parseInt(b.replace('S', ''), 10);
    return aNum - bNum;
  });

  for (const tag of sortedTags) {
    const ecs = sectionMap.get(tag)!;
    // Keep ALL parts — deduplicate by text item identity, not by EC number.
    // Multi-segment sections (e.g. 126 EC3 + 833 EC3 + 126 EC3) share the
    // same EC number for different arms/arcs of one section.
    const seenItems = new Set<TextItem>();
    const validEcs = ecs.filter(ec => {
      if (ec.length === null || !ec.ecNumber || isNaN(ec.ecNumber)) return false;
      const key = ec.lengthItem || ec.labelItem;
      if (seenItems.has(key)) return false;
      seenItems.add(key);
      return true;
    });
    // Sort by EC number, then by position for same EC number
    validEcs.sort((a, b) => {
      if (a.ecNumber !== b.ecNumber) return a.ecNumber - b.ecNumber;
      const yDiff = a.labelItem.y - b.labelItem.y;
      if (Math.abs(yDiff) > 5) return yDiff;
      return a.labelItem.x - b.labelItem.x;
    });
    const parts = validEcs.map(ec => ({ ecNumber: ec.ecNumber, length: ec.length! }));

    const totalLength = parts.reduce((sum, p) => sum + p.length, 0);

    // Parts breakdown: group by EC number for cleaner display
    let partsNote = '';
    if (parts.length > 1) {
      const allSameEc = parts.every(p => p.ecNumber === parts[0]!.ecNumber);
      if (allSameEc) {
        partsNote = `EC-${parts[0]!.ecNumber}: ${parts.map(p => `${p.length}`).join(' + ')} mm`;
      } else {
        partsNote = parts.map(p => `EC-${p.ecNumber}: ${p.length} mm`).join(' + ');
      }
    } else if (parts.length === 1) {
      partsNote = `EC-${parts[0]!.ecNumber}: ${parts[0]!.length} mm`;
    }

    const confidence: Confidence = parts.length > 0 && totalLength > 0 ? 'high' :
      parts.length > 0 ? 'medium' : 'low';

    // Preserve the printed section tag (e.g. S3, S6 — never renumber)
    const label = tag;

    // Detect angle for bent / multi-part section
    const secItems = validEcs.flatMap(ec => [ec.labelItem, ec.lengthItem, ec.tagItem].filter(Boolean) as TextItem[]);
    const rotations = validEcs.map(ec => {
      const candidates = [ec.lengthItem, ec.labelItem, ec.tagItem].filter(Boolean) as TextItem[];
      const nonZero = candidates.find(it => it.rotation !== 0);
      return nonZero ? nonZero.rotation : ec.labelItem.rotation;
    });
    const partCoords = validEcs.map(ec => ({
      x: ec.lengthItem?.x ?? ec.labelItem.x,
      y: ec.lengthItem?.y ?? ec.labelItem.y,
    }));
    const detectedAngle = detectSectionAngle(allItems, secItems, parts.length, rotations, partCoords);
    const shapeInfo = detectParsedSectionShape(
      parts,
      detectedAngle,
      allItems ? itemsNearCoords(allItems, partCoords) : [],
    );

    const readingReport: ReadingReportRow[] = validEcs.map(ec => ({
      ecNumber: ec.ecNumber,
      value: ec.length!,
      sNumber: tag,
      rotation: ec.labelItem.rotation,
      pageNumber: ec.labelItem.pageNumber || 1,
      sourceText: ec.labelItem.text,
      confidence: confidence === 'high' ? ('verified' as const) : ('check' as const),
    }));

    sections.push({
      label,
      length: totalLength,
      parts,
      partsNote,
      confidence,
      source: ecs.map(ec => ec.pairingSource).join(', '),
      angle: detectedAngle,
      ...shapeInfo,
      readingReport,
    });
  }

  return sections;
}

/* ── Dedicated Schedule / Section Table Extractor ─────────────── */

export function extractScheduleTable(
  items: TextItem[],
  declaredCount: number | null,
  overallLen: number | null,
): ParsedSection[] | null {
  const columns: Array<Array<{ tag: string; index: number; item: TextItem; compositeCuts?: number[] }>> = [];

  // Candidate column 1: Items explicitly matching S1, S2, S3...
  const secTags: Array<{ tag: string; index: number; item: TextItem }> = [];
  for (const it of items) {
    const m = it.text.trim().match(/^(?:[\[\(])?S[-:\s.]?(\d+)(?:[\]\)])?$/i);
    if (m && m[1]) {
      secTags.push({ tag: `S${m[1]}`, index: parseInt(m[1], 10), item: it });
    }
  }

  for (const st of secTags) {
    let col = columns.find(c => Math.abs(c[0]!.item.x - st.item.x) <= 25);
    if (!col) {
      col = [];
      columns.push(col);
    }
    col.push(st);
  }

  // Candidate column 2: Cells under a SECTION / SEC header (e.g. "1", "2", "3" ... or "9+10")
  const secHeaders = items.filter(it => {
    const t = it.text.trim();
    // Shipping tables head the column with plural "Sections"; the title-block
    // quantity field (see parser-labels) must not be mistaken for one.
    if (/^SECTIONS?$/i.test(t) || /^SEC$/i.test(t)) return true;
    return /\bSECTIONS?\b/i.test(t) && t.length <= 20 && !/ship/i.test(t);
  });
  for (const sh of secHeaders) {
    const colCells = items.filter(it => {
      if (it === sh) return false;
      if (it.y >= sh.y) return false;
      if (it.x < sh.x - 20 || it.x > sh.x + 95) return false;
      return /^(?:[\[\(])?(?:S)?(\d+)(?:\s*\+\s*(\d+))?(?:[\]\)])?$/i.test(it.text.trim());
    });
    if (colCells.length >= 2) {
      const colItems: Array<{ tag: string; index: number; item: TextItem; compositeCuts?: number[] }> = [];
      for (const cell of colCells) {
        const cm = cell.text.trim().match(/^(?:[\[\(])?(?:S)?(\d+)(?:\s*\+\s*(\d+))?(?:[\]\)])?$/i);
        if (cm) {
          const idx = parseInt(cm[1]!, 10);
          const composite = cm[2] ? [idx, parseInt(cm[2]!, 10)] : undefined;

          // Check if there is an S NO. column to the left (e.g. S NO. 1..20)
          let sTag = `S${idx}`;
          const leftSNo = items.find(it =>
            it !== cell &&
            it.x < cell.x && cell.x - it.x < 250 &&
            Math.abs(it.y - cell.y) < 14 &&
            /^\d{1,2}$/.test(it.text.trim())
          );
          if (leftSNo) {
            const sNo = parseInt(leftSNo.text.trim(), 10);
            if (sNo >= 1 && sNo <= 40) {
              sTag = `S${sNo}`;
            }
          }

          colItems.push({
            tag: sTag,
            index: idx,
            item: cell,
            compositeCuts: composite,
          });
        }
      }
      columns.push(colItems);
    }
  }

  const lengthHeaders = items.filter(it =>
    /\b(?:LENGTH|LEN|EXTRUSION\s*CUT|CUT\s*LENGTH|CUTTING\s*LENGTH|HC\s*LENGTH|ARC\s*LENGTH)\b/i.test(it.text.trim()) &&
    !/Overall|Total/i.test(it.text)
  );

  for (const col of columns) {
    if (col.length < 2) continue;
    // Sort descending by Y (top to bottom)
    col.sort((a, b) => b.item.y - a.item.y);

    const indices = col.map(c => c.index);
    const isIncreasing = indices.every((val, idx) => idx === 0 || val > indices[idx - 1]!);
    if (!isIncreasing && indices[0] !== 1) continue;

    const matchedRows: Array<{ label: string; index: number; length: number; item: TextItem; lengthItem: TextItem; compositeCuts?: number[] }> = [];
    const colX = col[0]!.item.x;
    const nearbyLenHeader = lengthHeaders.find(lh => lh.x > colX && lh.x - colX < 600 && Math.abs(lh.y - col[0]!.item.y) < 100);

    for (const row of col) {
      const rowNumbers = items.filter(it => {
        if (it === row.item) return false;
        if (it.x <= row.item.x) return false;
        if (Math.abs(it.y - row.item.y) > 14) return false;
        const text = it.text.trim();
        if (text.includes('*')) return false;
        const cleanText = text.replace(/mm\.?$/i, '').trim();
        if (/[a-zA-Z]/.test(cleanText)) return false;
        const m = cleanText.match(/^(\d{2,5})$/);
        if (!m) return false;
        const val = parseInt(m[1]!, 10);
        return val >= 50 && val <= 25000;
      });

      if (rowNumbers.length === 0) break;

      let chosenNum: TextItem;
      if (nearbyLenHeader) {
        chosenNum = rowNumbers.reduce((best, curr) =>
          Math.abs(curr.x - nearbyLenHeader.x) < Math.abs(best.x - nearbyLenHeader.x) ? curr : best
        );
      } else {
        chosenNum = rowNumbers.reduce((best, curr) => curr.x > best.x ? curr : best);
      }

      const cleanNum = chosenNum.text.trim().replace(/mm\.?$/i, '').trim();
      const lenMatch = cleanNum.match(/^(\d{2,5})/);
      if (!lenMatch) break;
      const lenVal = parseInt(lenMatch[1]!, 10);
      matchedRows.push({
        label: row.tag,
        index: row.index,
        length: lenVal,
        item: row.item,
        lengthItem: chosenNum,
        compositeCuts: row.compositeCuts,
      });
    }

    if (matchedRows.length === col.length && matchedRows.length >= 2) {
      const sum = matchedRows.reduce((s, r) => s + r.length, 0);
      let isValidTable = false;

      const lastIndex = matchedRows[matchedRows.length - 1]?.index;
      if (declaredCount && (matchedRows.length === declaredCount || lastIndex === declaredCount)) {
        isValidTable = true;
      } else if (overallLen && (Math.abs(sum - overallLen) <= 60 || Math.abs(sum - (overallLen - 16)) <= 60 || Math.abs(sum - (overallLen + 16)) <= 60)) {
        isValidTable = true;
      } else if (!declaredCount && matchedRows.length >= 2) {
        isValidTable = true;
      } else if (nearbyLenHeader && matchedRows.length >= 3) {
        isValidTable = true;
      }

      if (isValidTable) {
        // Collect drawing EC cuts using the comprehensive EC extractor
        const drawingAreaItems = items.filter(it => !isDrawingAnnotation(it.text, true));
        const allEcs = collectAllECLabels(drawingAreaItems, false);
        pairWithNearbySectionTags(allEcs, drawingAreaItems);

        // Also parse any cuts from raw text with <length> EC-<num> S-<num>
        const seenEc = new Set<number>();
        const subCuts: Array<{ ecNum: number; len: number; sTag: string | null; item: TextItem }> = [];
        for (const ec of allEcs) {
          if (ec.length !== null && !seenEc.has(ec.ecNumber)) {
            seenEc.add(ec.ecNumber);
            subCuts.push({ ecNum: ec.ecNumber, len: ec.length, sTag: ec.sectionTag, item: ec.labelItem });
          }
        }

        for (const it of items) {
          const cutMatch = it.text.trim().match(/^(\d{2,5})\s*(?:mm)?[-/:\s]*(?:EC|HC)[-/:\s]*(\d+)(?:[,/:\s]+S[-/:\s]*(\d+))?/i) ||
                           it.text.trim().match(/^(?:EC|HC)[-/:\s]*(\d+)[:\s=-]*(\d{2,5})\s*(?:mm)?(?:[,/:\s]+S[-/:\s]*(\d+))?/i);
          if (cutMatch) {
            const isFirst = /^\d/.test(it.text.trim());
            const len = parseInt(isFirst ? cutMatch[1]! : cutMatch[2]!, 10);
            const ecNum = parseInt(isFirst ? cutMatch[2]! : cutMatch[1]!, 10);
            const sTagNum = cutMatch[3] ? cutMatch[3] : null;
            const sTag = sTagNum ? `S${sTagNum}` : (it.text.match(/\bS[-/:\s]*(\d+)\b/i) ? `S${it.text.match(/\bS[-/:\s]*(\d+)\b/i)![1]}` : null);
            if (len >= 40 && len <= 10000 && !subCuts.some(sc => sc.ecNum === ecNum)) {
              subCuts.push({ ecNum, len, sTag, item: it });
            }
          }
        }
        subCuts.sort((a, b) => a.ecNum - b.ecNum);

        const sections: ParsedSection[] = matchedRows.map(row => {
          let matchingParts: Array<{ ecNumber: number; length: number }> = [];

          // 1. Direct S-tag match: All cuts explicitly tagged with this section (e.g. S1, S2...)
          // If the sum of tagged cuts equals row.length (within 40mm), this is the definitive breakdown!
          const directTagCuts = subCuts.filter(sc => sc.sTag === row.label);
          const sumTagged = directTagCuts.reduce((acc, sc) => acc + sc.len, 0);
          if (directTagCuts.length > 0 && Math.abs(sumTagged - row.length) <= 40) {
            directTagCuts.sort((a, b) => a.ecNum - b.ecNum);
            matchingParts = directTagCuts.map(sc => ({ ecNumber: sc.ecNum, length: sc.len }));
          }

          // 2. Explicit composite cuts declared in schedule table (e.g. "9+10", "15+16")
          if (matchingParts.length === 0 && row.compositeCuts && row.compositeCuts.length > 0) {
            const cuts = subCuts.filter(sc => row.compositeCuts!.includes(sc.ecNum));
            const sumComp = cuts.reduce((acc, sc) => acc + sc.len, 0);
            if (cuts.length === row.compositeCuts.length && (Math.abs(sumComp - row.length) <= 40 || cuts.length >= 2)) {
              cuts.sort((a, b) => a.ecNum - b.ecNum);
              matchingParts = cuts.map(sc => ({ ecNumber: sc.ecNum, length: sc.len }));
            }
          }

          // 3. Cut index matching row.index where cut length matches row.length (e.g. Amazon row 10 has SECTION 11, EC-11 is 942mm)
          if (matchingParts.length === 0 && row.index) {
            const singleCut = subCuts.find(sc => sc.ecNum === row.index);
            if (singleCut && Math.abs(singleCut.len - row.length) <= 40) {
              matchingParts = [{ ecNumber: singleCut.ecNum, length: singleCut.len }];
            }
          }

          // 4. Multiple cuts tagged with row.label even if sum has a slight kerf/tolerance difference (<= 100)
          if (matchingParts.length === 0 && directTagCuts.length >= 2 && Math.abs(sumTagged - row.length) <= 100) {
            directTagCuts.sort((a, b) => a.ecNum - b.ecNum);
            matchingParts = directTagCuts.map(sc => ({ ecNumber: sc.ecNum, length: sc.len }));
          }

          // 5. Contiguous sequential cut range matching row.length (allowing tolerance <= 25)
          if (matchingParts.length === 0 && subCuts.length > 0) {
            const availableCuts = subCuts.filter(sc => !sc.sTag || sc.sTag === row.label);
            for (let i = 0; i < availableCuts.length; i++) {
              let curSum = 0;
              const curParts: Array<{ ecNumber: number; length: number }> = [];
              for (let j = i; j < availableCuts.length; j++) {
                curSum += availableCuts[j]!.len;
                curParts.push({ ecNumber: availableCuts[j]!.ecNum, length: availableCuts[j]!.len });
                if (Math.abs(curSum - row.length) <= 25) {
                  matchingParts = curParts;
                  break;
                }
                if (curSum > row.length + 25) break;
              }
              if (matchingParts.length > 0) break;
            }
          }

          // 6. Fallback single cut
          if (matchingParts.length === 0) {
            matchingParts = [{ ecNumber: row.index, length: row.length }];
          }

          const readingRows: ReadingReportRow[] = matchingParts.map(p => ({
            ecNumber: p.ecNumber,
            value: p.length,
            sNumber: row.label,
            rotation: 0,
            pageNumber: 1,
            sourceText: `EC-${p.ecNumber}: ${p.length} mm (${row.label})`,
            confidence: 'verified' as const,
          }));

          const partsNote = matchingParts.map(p => `EC-${p.ecNumber}: ${p.length} mm`).join(' + ');

          return {
            label: row.label,
            length: row.length,
            parts: matchingParts,
            partsNote,
            readingReport: readingRows,
            confidence: 'high' as const,
            source: `Schedule Table: ${row.label} (${row.length}mm)`,
          };
        });

        return sections;
      }
    }
  }

  return null;
}

/* ── Dimension Chain Extractor for Multi-Section Drawings ──────── */

export function extractDimensionChain(
  drawingItems: TextItem[],
  declaredCount: number | null,
  overallLen: number | null,
  endCapTotal: number = 0,
): ParsedSection[] | null {
  const candidateNums: Array<{ len: number; item: TextItem }> = [];
  for (const it of drawingItems) {
    if (isDrawingAnnotation(it.text)) continue;
    if (/Overall|Total|dia|Ø|ø/i.test(it.text)) continue;
    const m = it.text.trim().match(/^(?:[\[\(])?(\d{3,5})(?:\s*mm)?(?:[\]\)])?$/);
    if (m && m[1]) {
      const len = parseInt(m[1], 10);
      if (len >= 150 && len <= 20000 && (!overallLen || len < overallLen)) {
        candidateNums.push({ len, item: it });
      }
    }
  }

  if (candidateNums.length < 2) return null;

  // Group into horizontal dimension chains (similar Y within 14 units)
  const yBands: Array<Array<{ len: number; item: TextItem }>> = [];
  for (const cn of candidateNums) {
    let band = yBands.find(b => Math.abs(b[0]!.item.y - cn.item.y) <= 14);
    if (!band) {
      band = [];
      yBands.push(band);
    }
    if (!band.some(existing => Math.abs(existing.item.x - cn.item.x) < 5)) {
      band.push(cn);
    }
  }

  // Also check vertical dimension chains (similar X within 14 units)
  const xBands: Array<Array<{ len: number; item: TextItem }>> = [];
  for (const cn of candidateNums) {
    let band = xBands.find(b => Math.abs(b[0]!.item.x - cn.item.x) <= 14);
    if (!band) {
      band = [];
      xBands.push(band);
    }
    if (!band.some(existing => Math.abs(existing.item.y - cn.item.y) < 5)) {
      band.push(cn);
    }
  }

  const allChains = [...yBands, ...xBands];
  let bestChain: Array<{ len: number; item: TextItem }> | null = null;
  let bestScore = -1;

  for (const rawChain of allChains) {
    if (rawChain.length < 2) continue;
    const chain = [...rawChain].sort((a, b) =>
      Math.abs(a.item.y - b.item.y) <= 14 ? a.item.x - b.item.x : a.item.y - b.item.y
    );
    const count = chain.length;
    const sum = chain.reduce((acc, c) => acc + c.len, 0);

    let score = 0;
    if (declaredCount && count === declaredCount) score += 200;
    if (overallLen) {
      const diffOverall = Math.abs(sum - overallLen);
      const diffWithCaps = Math.abs(sum + endCapTotal - overallLen);
      const minDiff = Math.min(diffOverall, diffWithCaps);
      if (minDiff <= 15) score += 300;
      else if (minDiff <= 40) score += 200;
      else if (minDiff <= 65) score += 120;
      else if (minDiff <= 100) score += 60;
    }

    if (score > bestScore && score >= 120) {
      bestScore = score;
      bestChain = chain;
    }
  }

  if (bestChain && bestChain.length >= 2) {
    return bestChain.map((d, idx) => ({
      label: `S${idx + 1}`,
      length: d.len,
      parts: [{ ecNumber: idx + 1, length: d.len }],
      partsNote: `EC-${idx + 1}: ${d.len} mm`,
      confidence: 'high',
      source: `Dimension chain: S${idx + 1} = ${d.len}mm`,
    }));
  }

  return null;
}
