import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'fs';
import {
  importProfileCatalogFromExcel,
  exportProfileCatalogToExcel,
  getProfileConnectorSizeMm,
  getProfilePcsPerBox,
  type ProfileSpec,
} from '../src/config/profileCatalog';

describe('Profile Catalog Excel Import & Export', () => {
  it('exports and re-imports profile catalog faithfully', async () => {
    const testCatalog: ProfileSpec[] = [
      { profile: 'LPL1', connectorSizeMm: 50, pcsPerBox: 8 },
      { profile: 'ARCUS', connectorSizeMm: 75, pcsPerBox: 4 },
      { profile: 'MOONFULL', connectorSizeMm: null, pcsPerBox: 2 },
    ];

    const blob = await exportProfileCatalogToExcel(testCatalog);
    expect(blob).toBeInstanceOf(Blob);

    const buffer = await blob.arrayBuffer();
    const res = await importProfileCatalogFromExcel(buffer);

    expect(res.success).toBe(true);
    expect(res.catalog).toBeDefined();
    expect(res.count).toBe(3);

    const lpl1 = res.catalog?.find((p) => p.profile === 'LPL1');
    expect(lpl1?.connectorSizeMm).toBe(50);
    expect(lpl1?.pcsPerBox).toBe(8);

    const arcus = res.catalog?.find((p) => p.profile === 'ARCUS');
    expect(arcus?.connectorSizeMm).toBe(75);
    expect(arcus?.pcsPerBox).toBe(4);

    const moonfull = res.catalog?.find((p) => p.profile === 'MOONFULL');
    expect(moonfull?.connectorSizeMm).toBeNull();
    expect(moonfull?.pcsPerBox).toBe(2);
  });

  it('correctly reads user uploaded PACKING_PER.xlsx if present on disk', async () => {
    const uploadedPath =
      'C:/Users/shiva/.gemini/antigravity/brain/6d8655c5-2d9f-439a-87cb-1fcca4b04af2/.user_uploaded/media_1796013356788_5f9e0ca1.xlsx';

    if (existsSync(uploadedPath)) {
      const buf = readFileSync(uploadedPath);
      const res = await importProfileCatalogFromExcel(buf);
      expect(res.success).toBe(true);
      expect(res.catalog).toBeDefined();
      expect(res.catalog!.length).toBeGreaterThan(50);

      // Verify specific known entries from PACKING_PER.xlsx
      const arcd = res.catalog?.find((p) => p.profile.toUpperCase() === 'ARCD');
      expect(arcd).toBeDefined();
      expect(arcd?.connectorSizeMm).toBe(75);

      const lpl1 = res.catalog?.find((p) => p.profile.toUpperCase() === 'LPL1');
      expect(lpl1).toBeDefined();
      expect(lpl1?.connectorSizeMm).toBe(50);
      expect(lpl1?.pcsPerBox).toBe(2);
    }
  });

  it('allows dynamic lookup with custom active catalog override', () => {
    const customCatalog: ProfileSpec[] = [
      { profile: 'CUSTOM_TEST_PROFILE', connectorSizeMm: 75, pcsPerBox: 12 },
    ];

    expect(getProfileConnectorSizeMm('CUSTOM_TEST_PROFILE', 50, customCatalog)).toBe(75);
    expect(getProfilePcsPerBox('CUSTOM_TEST_PROFILE', customCatalog)).toBe(12);

    // Fallback to default when not in customCatalog
    expect(getProfileConnectorSizeMm('UNKNOWN_PROFILE', 50, customCatalog)).toBe(50);
    expect(getProfilePcsPerBox('UNKNOWN_PROFILE', customCatalog)).toBeNull();
  });

  it('matches base families and monopoint variants to catalog profile capacities', () => {
    // Exact profile names in catalog have suffixes like "Fixed Round Trim", "Surface", etc.
    // Base families from drawings should resolve cleanly:
    expect(getProfilePcsPerBox('ARA SMALL 59')).toBe(36);
    expect(getProfilePcsPerBox('Ara small 59 Fixed Round Trim')).toBe(36);
    expect(getProfilePcsPerBox('NOVA MEDIUM 62 (MONOPOINT)')).toBe(24);
    expect(getProfilePcsPerBox('Nova Medium 62 Surface')).toBe(24);
    expect(getProfilePcsPerBox('ARA MEDIUM 84')).toBe(6);
    expect(getProfilePcsPerBox('Nova Mini 45')).toBe(24);
    expect(getProfilePcsPerBox('Carina Small 86')).toBe(36);
    expect(getProfilePcsPerBox('Moonfull 159')).toBe(18);

    // Supports candidate array lookup (e.g. from drawing properties)
    expect(getProfilePcsPerBox(['6727', 'ARA SMALL 59', 'Unknown'])).toBe(36);
    expect(getProfilePcsPerBox(['6731', 'NOVA MEDIUM 62 (MONOPOINT)'])).toBe(24);
  });
});
