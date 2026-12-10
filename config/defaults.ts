/**
 * Application-wide defaults.
 * All tunable values that aren't design tokens live here so they
 * are easy to find and change in one place.
 */

export interface AppConfig {
  /** Default unit system for dimensions */
  dimensionUnit: 'mm' | 'cm' | 'in';

  /** Margin added to longest section length for box size suggestion (in dimensionUnit) */
  boxMargin: number;

  /** Volumetric weight divisor (e.g. 5000 for air, 6000 for sea). Empty = not configured. */
  volumetricDivisor: number | null;

  /** Freight cost rate per kg. Empty = not configured. */
  ratePerKg: number | null;

  /** Company name shown on exports */
  companyName: string;

  /** Auto-save interval in milliseconds */
  autoSaveIntervalMs: number;

  /** Default packing list number prefix */
  packingListPrefix: string;
}

export const DEFAULT_CONFIG: AppConfig = {
  dimensionUnit: 'mm',
  boxMargin: 50,
  volumetricDivisor: null,
  ratePerKg: null,
  companyName: 'Light Forms',
  autoSaveIntervalMs: 10_000,
  packingListPrefix: 'PL',
};
