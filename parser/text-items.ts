/**
 * Positioned text item extraction from pdf.js.
 * Each item has x, y, rotation, width, height and text.
 * This is the foundation for position-based parsing.
 */

export interface TextItem {
  /** The text content */
  text: string;
  /** X coordinate (transform[4]) */
  x: number;
  /** Y coordinate (transform[5]) — PDF coords, 0 at bottom */
  y: number;
  /** Text width in PDF units */
  width: number;
  /** Text height in PDF units */
  height: number;
  /** Rotation in degrees (0 = horizontal, 90 = vertical bottom-to-top) */
  rotation: number;
  /** Font name from pdf.js */
  fontName: string;
  /** Original page number */
  pageNumber: number;
  /** Arm lengths for bent sections (e.g. [500, 600]) */
  arms?: number[];
}

export interface PageItems {
  pageNumber: number;
  pageWidth: number;
  pageHeight: number;
  items: TextItem[];
}

/**
 * Extract positioned text items from a single pdf.js page.
 */
export function extractTextItems(
  textContent: { items: Array<Record<string, unknown>> },
  pageNumber: number,
  viewport: { width: number; height: number },
): PageItems {
  const rawItems: TextItem[] = [];

  for (const raw of textContent.items) {
    if (!('str' in raw) || typeof raw.str !== 'string' || !raw.str.trim()) continue;

    const transform = raw.transform as number[];
    if (!transform || transform.length < 6) continue;

    const scaleX = transform[0]!;
    const skewY = transform[1]!;
    const x = transform[4]!;
    const y = transform[5]!;
    const rotation = Math.round(Math.atan2(skewY, scaleX) * 180 / Math.PI);

    rawItems.push({
      text: raw.str,
      x: Math.round(x * 10) / 10,
      y: Math.round(y * 10) / 10,
      width: Math.round(((raw.width as number) || 0) * 10) / 10,
      height: Math.round(((raw.height as number) || 0) * 10) / 10,
      rotation,
      fontName: (raw.fontName as string) || '',
      pageNumber,
    });
  }

  const items = mergeTouchingGlyphs(rawItems);

  return {
    pageNumber,
    pageWidth: Math.round(viewport.width),
    pageHeight: Math.round(viewport.height),
    items,
  };
}

/**
 * Merge horizontally/vertically touching glyph fragments into coherent text items.
 * In CAD-generated PDFs, characters and digits are frequently split into separate
 * text items with 0 or micro-kerning gaps (<= 2.5pt).
 */
export function mergeTouchingGlyphs(items: TextItem[]): TextItem[] {
  if (items.length <= 1) return items;

  // Sort primarily top-to-bottom (PDF y descending), then left-to-right (x ascending)
  const sorted = [...items].sort((a, b) => {
    if (Math.abs(b.y - a.y) > 1.5) return b.y - a.y;
    return a.x - b.x;
  });

  const merged: TextItem[] = [];

  for (const curr of sorted) {
    if (merged.length === 0) {
      merged.push({ ...curr });
      continue;
    }

    const prev = merged[merged.length - 1]!;

    // Horizontal text (rotation 0 or ~0)
    if (Math.abs(prev.rotation) <= 5 && Math.abs(curr.rotation) <= 5 && Math.abs(prev.y - curr.y) <= 1.2) {
      const prevRight = prev.x + prev.width;
      const gap = curr.x - prevRight;

      // Touching or slightly overlapping glyph fragments (<= 2.5pt gap)
      if (gap >= -3.0 && gap <= 2.5) {
        prev.text = prev.text + curr.text;
        prev.width = Math.round((Math.max(prevRight, curr.x + curr.width) - prev.x) * 10) / 10;
        prev.height = Math.max(prev.height, curr.height);
        continue;
      }
    }

    // Vertical text (rotation ~90 or ~270)
    if (Math.abs(Math.abs(prev.rotation) - 90) <= 5 && Math.abs(Math.abs(curr.rotation) - 90) <= 5 && Math.abs(prev.x - curr.x) <= 1.2) {
      const prevTop = prev.y + prev.height;
      const gap = curr.y - prevTop;

      if (gap >= -3.0 && gap <= 2.5) {
        prev.text = prev.text + curr.text;
        prev.height = Math.round((Math.max(prevTop, curr.y + curr.height) - prev.y) * 10) / 10;
        prev.width = Math.max(prev.width, curr.width);
        continue;
      }
    }

    merged.push({ ...curr });
  }

  return merged;
}

/* ── Spatial query helpers ─────────────────────────────────────── */

/** Euclidean distance between two points. */
export function distance(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2);
}

/** Check if two items are on approximately the same line (y-tolerance). */
export function sameLine(a: TextItem, b: TextItem, tolerance = 15): boolean {
  return Math.abs(a.y - b.y) <= tolerance;
}

/** Find items whose text matches a pattern. */
export function findByPattern(items: TextItem[], pattern: RegExp): TextItem[] {
  return items.filter(item => pattern.test(item.text));
}

/** Find items whose text includes any of the given strings (case-insensitive). */
export function findByLabel(items: TextItem[], labels: readonly string[]): TextItem[] {
  const lowerLabels = labels.map((l) => l.toLowerCase());
  return items.filter((item) => {
    const lowerText = item.text.toLowerCase();
    return lowerLabels.some((label) => lowerText.includes(label));
  });
}

/** Find the nearest item to a reference, optionally filtering by a predicate. */
export function findNearest(
  ref: { x: number; y: number },
  candidates: TextItem[],
  filter?: (item: TextItem) => boolean,
): TextItem | undefined {
  let best: TextItem | undefined;
  let bestDist = Infinity;
  for (const item of candidates) {
    if (filter && !filter(item)) continue;
    const d = distance(ref, item);
    if (d < bestDist) {
      bestDist = d;
      best = item;
    }
  }
  return best;
}

/**
 * Find the nearest item TO THE RIGHT of a reference on approximately the same line.
 * Used for label → value pairing (e.g., label → value).
 */
export function findValueToRight(
  labelItem: TextItem,
  items: TextItem[],
  yTolerance = 20,
  maxXDistance = 500,
): TextItem | undefined {
  const candidates = items.filter(item =>
    item !== labelItem &&
    item.x > labelItem.x + labelItem.width - 10 &&
    item.x < labelItem.x + labelItem.width + maxXDistance &&
    Math.abs(item.y - labelItem.y) <= yTolerance,
  );
  if (candidates.length === 0) return undefined;
  // Return the closest one to the right
  candidates.sort((a, b) => a.x - b.x);
  return candidates[0];
}

/**
 * Find all items in a spatial region.
 */
export function findInRegion(
  items: TextItem[],
  minX: number, maxX: number,
  minY: number, maxY: number,
): TextItem[] {
  return items.filter(item =>
    item.x >= minX && item.x <= maxX &&
    item.y >= minY && item.y <= maxY,
  );
}

/**
 * Find items that are purely numeric (3–5 digit numbers).
 * Used for section length detection.
 */
export function findNumericItems(items: TextItem[], minDigits = 3, maxDigits = 5): TextItem[] {
  const pattern = new RegExp(`^\\d{${minDigits},${maxDigits}}$`);
  return items.filter(item => pattern.test(item.text.trim()));
}

/**
 * Sort items top-to-bottom, left-to-right (in PDF coordinate space,
 * higher Y = higher on page).
 */
export function sortTopToBottom(items: TextItem[]): TextItem[] {
  return [...items].sort((a, b) => b.y - a.y || a.x - b.x);
}

/**
 * Get all text concatenated (for fallback regex matching).
 */
export function getAllText(items: TextItem[]): string {
  return sortTopToBottom(items).map(i => i.text).join(' ');
}
