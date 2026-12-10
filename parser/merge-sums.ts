import type { TextItem } from './text-items';

// Matches sum of lengths: "500+600", "500 + 600", "500mm+600mm", "1200+800+400"
// A plain "+" between words ("Clear Diffuser + Lens") will NEVER match.
const SUM_RE = /(?<![\d.])(\d{2,5}(?:\.\d+)?)\s*(?:mm)?\s*(?:\+\s*(\d{2,5}(?:\.\d+)?)\s*(?:mm)?)+(?![\d.])/gi;

/**
 * Port of merge_sums from reference_reader.py:
 * Merges '500', '+', '600' (or '500+600', '500mm + 600mm') into ONE word carrying the arm list.
 */
export function mergeSums(items: TextItem[]): TextItem[] {
  if (!items || items.length === 0) return [];

  // Group items into horizontal lines based on cy
  const sorted = [...items].sort((a, b) => {
    const cyA = a.y + a.height / 2;
    const cyB = b.y + b.height / 2;
    return cyA - cyB;
  });

  const lines: Array<{ cy: number; items: TextItem[] }> = [];
  for (const item of sorted) {
    const cy = item.y + item.height / 2;
    const h = Math.max(item.height, 1);
    if (lines.length > 0 && Math.abs(cy - lines[lines.length - 1]!.cy) <= 0.6 * h) {
      lines[lines.length - 1]!.items.push(item);
    } else {
      lines.push({ cy, items: [item] });
    }
  }

  const out: TextItem[] = [];

  for (const ln of lines) {
    ln.items.sort((a, b) => a.x - b.x);

    let fullText = '';
    const spans: Array<{ start: number; end: number; item: TextItem }> = [];

    for (const item of ln.items) {
      if (fullText.length > 0) fullText += ' ';
      const start = fullText.length;
      fullText += item.text;
      const end = fullText.length;
      spans.push({ start, end, item });
    }

    const usedItems = new Set<TextItem>();
    const mergedItems: TextItem[] = [];
    const leftoverItems: TextItem[] = [];

    SUM_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = SUM_RE.exec(fullText)) !== null) {
      const matchStart = match.index;
      const matchEnd = match.index + match[0].length;

      const numMatches = match[0].match(/\d{2,5}(?:\.\d+)?/g);
      if (!numMatches || numMatches.length < 2) continue;

      const arms = numMatches.map((n) => parseFloat(n)).filter((n) => !isNaN(n));
      if (arms.length < 2) continue;

      const coveredSpans = spans.filter((s) => s.start < matchEnd && s.end > matchStart);
      if (coveredSpans.length === 0) continue;

      const coveredItems = coveredSpans.map((s) => s.item);
      for (const item of coveredItems) {
        usedItems.add(item);
      }

      const minX = Math.min(...coveredItems.map((it) => it.x));
      const maxX = Math.max(...coveredItems.map((it) => it.x + it.width));
      const minY = Math.min(...coveredItems.map((it) => it.y));
      const maxY = Math.max(...coveredItems.map((it) => it.y + it.height));

      mergedItems.push({
        text: arms.join('+'),
        arms,
        x: minX,
        y: minY,
        width: Math.max(maxX - minX, 10),
        height: Math.max(maxY - minY, 10),
        rotation: coveredItems[0]?.rotation || 0,
        fontName: coveredItems[0]?.fontName || 'Helvetica',
        pageNumber: coveredItems[0]?.pageNumber || 1,
      });

      // Check if any covered item had trailing text outside the match (e.g. "500+600 EC-2 (S2)")
      for (const span of coveredSpans) {
        if (span.end > matchEnd + 1) {
          const trailingText = span.item.text.slice(matchEnd - span.start).trim();
          if (trailingText) {
            leftoverItems.push({
              text: trailingText,
              x: maxX,
              y: span.item.y,
              width: span.item.width,
              height: span.item.height,
              rotation: span.item.rotation,
              fontName: span.item.fontName,
              pageNumber: span.item.pageNumber,
            });
          }
        }
        if (span.start < matchStart - 1) {
          const leadingText = span.item.text.slice(0, matchStart - span.start).trim();
          if (leadingText) {
            leftoverItems.push({
              text: leadingText,
              x: span.item.x,
              y: span.item.y,
              width: span.item.width,
              height: span.item.height,
              rotation: span.item.rotation,
              fontName: span.item.fontName,
              pageNumber: span.item.pageNumber,
            });
          }
        }
      }
    }

    for (const item of ln.items) {
      if (!usedItems.has(item)) {
        out.push(item);
      }
    }
    out.push(...mergedItems);
    out.push(...leftoverItems);
  }

  return out;
}

