import { describe, expect, it } from 'vitest';
import { INITIAL_PRODUCT_MASTER } from '../productMaster';
import { suggestStraightCrossSectionCm } from '../boxes';
import { calculateSameProfileStacking } from '../stacking';
import { DEFAULT_PACKING_LIMITS } from '../limits';

/**
 * Guard that the straight-box cross-section rule is profile-agnostic:
 * every configured width/height, every quantity up to and over its pcs/box
 * cap, must produce a carton that physically fits and follows the cap rule.
 */
describe('straight cross-section sizing sweep', () => {
  it('fits every configured profile at every quantity up to and over its cap', () => {
    const failures: string[] = [];

    for (const product of INITIAL_PRODUCT_MASTER) {
      const profileW = product.widthMm || 0;
      const profileH = product.heightMm || 0;
      if (!profileW || !profileH) continue;

      const cap =
        product.pcsPerBoxRuleCap && product.pcsPerBoxRuleCap > 0
          ? product.pcsPerBoxRuleCap
          : null;
      const maxQty = (cap ?? 4) + 1;

      for (let qty = 1; qty <= maxQty; qty++) {
        const label = `${product.name} ${profileW}x${profileH} qty ${qty}/${cap ?? '?'}`;
        const sized = suggestStraightCrossSectionCm(
          profileW,
          profileH,
          qty,
          DEFAULT_PACKING_LIMITS,
          cap,
        );

        if (sized.wCm <= 0 || sized.hCm <= 0) {
          failures.push(`${label}: non-positive dims ${sized.wCm}x${sized.hCm}`);
          continue;
        }
        // A carton is symmetric: a long narrow profile may travel rotated
        // (e.g. 210 x 26 mm in a 15 x 25 cm carton). Compare sorted sides.
        const boxShortMm = Math.min(sized.wCm, sized.hCm) * 10;
        const boxLongMm = Math.max(sized.wCm, sized.hCm) * 10;
        const profileShortMm = Math.min(profileW, profileH);
        const profileLongMm = Math.max(profileW, profileH);
        if (boxShortMm < profileShortMm) {
          failures.push(
            `${label}: short side ${boxShortMm} mm < profile short side ${profileShortMm} mm`,
          );
        }
        if (boxLongMm < profileLongMm) {
          failures.push(
            `${label}: long side ${boxLongMm} mm < profile long side ${profileLongMm} mm`,
          );
        }

        if (qty > 1) {
          const evalLimits =
            cap !== null && cap > 1 && qty === cap && sized.usedStandard
              ? {
                  ...DEFAULT_PACKING_LIMITS,
                  sideFoamMm: 40,
                  topBottomFoamMm: 40,
                  gapBetweenPiecesMm: 10,
                }
              : DEFAULT_PACKING_LIMITS;
          const result = calculateSameProfileStacking(
            profileW,
            profileH,
            sized.wCm,
            sized.hCm,
            evalLimits,
            sized.gapMm,
          );
          if (result.hasProfileData && result.stackCapacity < qty) {
            failures.push(
              `${label}: capacity ${result.stackCapacity} < ${qty} (${sized.wCm}x${sized.hCm}, ${result.planDescription})`,
            );
          }
        }

        // A 1 pc/box profile keeps its snug profile carton (cap 1 is not a
        // multi-piece standard pack).
        if (cap !== null && cap > 1 && qty === cap) {
          const standard = calculateSameProfileStacking(
            profileW,
            profileH,
            25,
            25,
            DEFAULT_PACKING_LIMITS,
          );
          if (standard.fitsBox && standard.stackCapacity >= qty && !sized.usedStandard) {
            failures.push(`${label}: full pack did not use the standard carton`);
          }
        }
        // Partial packs follow the same factory practice: use 25 x 25 whenever
        // the stack fits, so no "partial pack" rejection here.
      }
    }

    expect(failures).toEqual([]);
  }, 60_000);
});
