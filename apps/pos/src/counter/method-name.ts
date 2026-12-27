import type { CheckoutSettings } from '../db/checkout';

/** A payment method's name on this counter, a hidden one's too (W2-69, D-177); its code until the settings are here. */
export const methodNameIn = (settings: CheckoutSettings | null, code: string): string =>
  settings?.known.find((x) => x.code === code)?.name ?? code;
