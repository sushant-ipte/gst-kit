/**
 * Format checks for HSN (goods) and SAC (services) codes. These only check the
 * shape of a code; they do not tell you whether the code exists or its rate.
 */

/** 2 to 8 digits: chapter (2), heading (4), sub-heading (6) or tariff item (8). */
export function isValidHsn(code: string): boolean {
  return /^[0-9]{2,8}$/.test(code);
}

/** A Services Accounting Code: 6 digits starting with 99. */
export function isValidSac(code: string): boolean {
  return /^99[0-9]{4}$/.test(code);
}
