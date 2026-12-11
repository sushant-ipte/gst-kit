/**
 * All money is integer paise. Rates are integer basis points (1800 = 18%).
 * No floating-point arithmetic touches an amount.
 */
export type Paise = number;
export type BasisPoints = number;

/** Throws a RangeError unless `v` is a safe integer. */
export function assertPaise(v: number, label = 'amount'): void {
  if (!Number.isSafeInteger(v)) throw new RangeError(`${label} must be an integer number of paise, got ${v}`);
}

const toSafe = (b: bigint, what: string): number => {
  const n = Number(b);
  if (!Number.isSafeInteger(n)) throw new RangeError(`${what} is outside the safe integer range`);
  return n === 0 ? 0 : n; // never -0
};

/** numerator / denominator for integers, rounded half away from zero. Never returns -0. */
export function divRound(numerator: number, denominator: number): number {
  return mulDivRound(numerator, 1, denominator);
}

/**
 * a × b / d for integers, rounded half away from zero, computed exactly
 * (BigInt) so large amounts never lose precision.
 */
export function mulDivRound(a: number, b: number, d: number): number {
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || !Number.isSafeInteger(d)) {
    throw new RangeError('mulDivRound needs safe integers');
  }
  if (d === 0) throw new RangeError('Division by zero');
  const n = BigInt(a) * BigInt(b);
  const den = BigInt(d);
  const negative = n < 0n !== den < 0n;
  const absN = n < 0n ? -n : n;
  const absD = den < 0n ? -den : den;
  const q = (2n * absN + absD) / (2n * absD);
  return toSafe(negative ? -q : q, 'Result');
}

/** Tax on a taxable value at a rate, rounded to the paisa. */
export function taxOn(taxable: Paise, rate: BasisPoints): Paise {
  return mulDivRound(taxable, rate, 10_000);
}

/** Back out the taxable value from a tax-inclusive amount at a total rate (GST + cess). */
export function taxableFromInclusive(inclusive: Paise, totalRate: BasisPoints): Paise {
  return mulDivRound(inclusive, 10_000, 10_000 + totalRate);
}

/** Format paise as rupees, e.g. 123456 → "₹1234.56", -5 → "-₹0.05". */
export function rupees(paise: Paise): string {
  const sign = paise < 0 ? '-' : '';
  const abs = Math.abs(paise);
  return `${sign}₹${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

/**
 * Parse a rupee amount into paise without floating-point error.
 * Accepts numbers or strings like "1,234.5", "-10", "0.05". More than two
 * decimal places is an error rather than a silent rounding.
 */
export function toPaise(value: string | number): Paise {
  const text = typeof value === 'number' ? String(value) : value.trim().replace(/,/g, '');
  const m = /^(-)?(\d+)(?:\.(\d{1,2}))?$/.exec(text);
  if (!m) throw new RangeError(`Not a rupee amount with at most 2 decimals: "${value}"`);
  const p = BigInt(m[2]) * 100n + BigInt((m[3] ?? '').padEnd(2, '0'));
  return toSafe(m[1] ? -p : p, 'Amount');
}
