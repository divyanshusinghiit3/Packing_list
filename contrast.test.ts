import { describe, it, expect } from 'vitest';
// @ts-ignore
import { checkAllTokens } from '../scripts/check-contrast.mjs';

describe('WCAG Theme Contrast Verification', () => {
  it('ensures all text >= 4.5:1 and UI/borders/icons >= 3:1 in light and dark modes', () => {
    const { failures, results } = checkAllTokens();
    if (failures.length > 0) {
      console.error(failures);
    }
    expect(failures).toEqual([]);
    expect(results.length).toBeGreaterThan(20);
  });
});
