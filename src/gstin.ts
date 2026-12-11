import { isValidStateCode } from './states';

const CHARSET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
// 2-digit state, 10-char PAN, entity number, 'Z' (default), check char.
const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export interface GstinCheck {
  valid: boolean;
  /** Trimmed and upper-cased input. */
  normalized: string;
  /** 2-digit state code (only when valid). */
  stateCode?: string;
  /** Embedded 10-character PAN (only when valid). */
  pan?: string;
  reason?: 'FORMAT' | 'STATE_CODE' | 'CHECKSUM';
}

/**
 * Computes the GSTIN check character over the first 14 characters
 * (Luhn mod 36 over the alphabet 0-9A-Z).
 */
export function gstinCheckChar(first14: string): string {
  const s = first14.toUpperCase();
  if (s.length !== 14) throw new RangeError(`Expected 14 characters, got ${s.length}`);
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const v = CHARSET.indexOf(s[i]);
    if (v < 0) throw new RangeError(`Invalid GSTIN character "${s[i]}"`);
    const product = v * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return CHARSET[(36 - (sum % 36)) % 36];
}

/**
 * Structural validation of a regular-taxpayer GSTIN: format, state code and
 * check character. This does NOT prove the registration exists or is active;
 * that needs a lookup against the GST network.
 */
export function validateGstin(input: string): GstinCheck {
  const normalized = (input ?? '').trim().toUpperCase();
  if (!GSTIN_PATTERN.test(normalized)) return { valid: false, normalized, reason: 'FORMAT' };
  const stateCode = normalized.slice(0, 2);
  if (!isValidStateCode(stateCode)) return { valid: false, normalized, reason: 'STATE_CODE' };
  if (gstinCheckChar(normalized.slice(0, 14)) !== normalized[14]) {
    return { valid: false, normalized, reason: 'CHECKSUM' };
  }
  return { valid: true, normalized, stateCode, pan: normalized.slice(2, 12) };
}

/** Boolean shorthand for {@link validateGstin}. */
export function isValidGstin(input: string): boolean {
  return validateGstin(input).valid;
}

/** Two GSTINs under the same PAN are "distinct persons" (s.25(4) CGST Act). */
export function isSamePan(a: string, b: string): boolean {
  return a.trim().toUpperCase().slice(2, 12) === b.trim().toUpperCase().slice(2, 12);
}
