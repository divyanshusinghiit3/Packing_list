import { describe, it, expect } from 'vitest';
import { extractSections } from '../src/parser/section-parser';
import type { TextItem, PageItems } from '../src/parser/text-items';

function makeItem(text: string, x: number, y: number, rotation = 0): TextItem {
  return {
    text,
    x,
    y,
    width: Math.max(20, text.length * 7),
    height: 12,
    rotation,
    fontName: 'Helvetica',
    pageNumber: 1,
  };
}

function pageOf(items: TextItem[]): PageItems {
  return { pageNumber: 1, pageWidth: 2000, pageHeight: 2000, items };
}

describe('Repeated EC / S numbers', () => {
  it('counts every repeated EC cut and sums parts into one section per S tag', () => {
    const items: TextItem[] = [
      // S1: EC-1 appears twice at different spots -> both cuts belong to S1
      makeItem('EC-1', 100, 900),
      makeItem('1200', 160, 900),
      makeItem('EC-1', 100, 700),
      makeItem('1500', 160, 700),
      // S2: one EC number reused for three parts of a U-bent section
      makeItem('EC-2', 100, 400),
      makeItem('126', 160, 400),
      makeItem('EC-2', 400, 400),
      makeItem('833', 460, 400),
      makeItem('EC-2', 700, 400),
      makeItem('126', 760, 400),
    ];

    const res = extractSections(pageOf(items), 2);
    const sections = res.value;
    const s1 = sections.find((s) => s.label === 'S1');
    const s2 = sections.find((s) => s.label === 'S2');

    expect(sections.length).toBe(2);
    expect(s1?.parts.map((p) => p.length)).toEqual([1500, 1200]);
    expect(s1?.length).toBe(2700);
    expect(s2?.parts.map((p) => p.length)).toEqual([126, 833, 126]);
    expect(s2?.length).toBe(1085);
  });

  it('separates two different S tags that share the same EC number', () => {
    const items: TextItem[] = [
      makeItem('EC-1', 100, 900),
      makeItem('650', 160, 900),
      makeItem('S1', 220, 900),
      makeItem('EC-1', 100, 600),
      makeItem('650', 160, 600),
      makeItem('S2', 220, 600),
    ];

    const res = extractSections(pageOf(items), 2);
    const sections = res.value;

    expect(sections.length).toBe(2);
    expect(sections.find((s) => s.label === 'S1')?.length).toBe(650);
    expect(sections.find((s) => s.label === 'S2')?.length).toBe(650);
  });
});
