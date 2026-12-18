/**
 * Product-level configuration for the Kaksha ERP API server.
 */
export const PRODUCT_NAME = 'Kaksha ERP';

/** Simulated latency is disabled on the Node API server and in tests. */
export const DEMO_LATENCY_MS = 0;

export const DEFAULT_LOCALE = 'en-IN';
export const DEFAULT_CURRENCY = 'INR';

export const LOCALE_OPTIONS = [
  { value: 'en-IN', label: 'English (India)' },
  { value: 'en-GB', label: 'English (United Kingdom)' },
  { value: 'en-US', label: 'English (United States)' },
];
export const CURRENCY_OPTIONS = [
  { value: 'INR', label: 'Indian rupee (INR)' },
  { value: 'USD', label: 'US dollar (USD)' },
  { value: 'GBP', label: 'Pound sterling (GBP)' },
  { value: 'AED', label: 'UAE dirham (AED)' },
];
