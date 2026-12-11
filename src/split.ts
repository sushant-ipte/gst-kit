import { assertPaise, mulDivRound, taxableFromInclusive, type BasisPoints, type Paise } from './money';

/** Highest GST rate accepted (100%). */
export const MAX_RATE_BP = 10_000;
/** Highest ad-valorem cess rate accepted (1000%). */
export const MAX_CESS_BP = 100_000;

export type PriceMode = 'INCLUSIVE' | 'EXCLUSIVE';

export interface SplitInput {
  /** Line value in paise; inclusive or exclusive of tax per `priceMode`. */
  amount: Paise;
  /** GST rate in basis points (1800 = 18%), supplied by the caller. */
  rateBp: BasisPoints;
  /** Ad-valorem compensation cess in basis points. Default 0. */
  cessBp?: BasisPoints;
  /** Default `'EXCLUSIVE'`. */
  priceMode?: PriceMode;
  /** Intra-state → CGST + SGST/UTGST; inter-state → IGST. */
  interState: boolean;
  /** Intra-state supply in a UT without legislature → UTGST instead of SGST. */
  unionTerritory?: boolean;
}

export interface TaxSplit {
  taxableValue: Paise;
  cgst: Paise;
  sgst: Paise;
  utgst: Paise;
  igst: Paise;
  cess: Paise;
  /** cgst + sgst + utgst + igst + cess */
  totalTax: Paise;
  /** taxableValue + totalTax */
  total: Paise;
}

/** Throws a RangeError unless the rate is an integer number of basis points in [0, max]. */
export function assertRate(rateBp: number, label = 'rateBp', max = MAX_RATE_BP): void {
  if (!Number.isInteger(rateBp) || rateBp < 0 || rateBp > max) {
    throw new RangeError(`${label} must be an integer number of basis points between 0 and ${max}, got ${rateBp}`);
  }
}

/**
 * Split one line's tax into CGST / SGST / UTGST / IGST and cess, at a rate the
 * caller supplies. Every component is rounded to the paisa, half away from zero.
 *
 * - Exclusive prices: each component is rounded on its own, so intra-state CGST
 *   always equals SGST/UTGST.
 * - Inclusive prices: the taxable value is backed out at (rate + cess), and the
 *   last component (SGST/UTGST, IGST, or cess when the GST rate is 0) absorbs
 *   any 1-paisa rounding so that taxable + tax equals the price exactly.
 *
 * Negative amounts (credit notes) are not accepted; negate the result instead.
 */
export function splitTax(input: SplitInput): TaxSplit {
  const { amount, rateBp, interState } = input;
  const cessBp = input.cessBp ?? 0;
  const mode = input.priceMode ?? 'EXCLUSIVE';
  assertPaise(amount, 'amount');
  if (amount < 0) throw new RangeError('amount must not be negative');
  assertRate(rateBp);
  assertRate(cessBp, 'cessBp', MAX_CESS_BP);

  const taxable = mode === 'INCLUSIVE' ? taxableFromInclusive(amount, rateBp + cessBp) : amount;
  let halfGst = mulDivRound(taxable, rateBp, 20_000);
  let cess = mulDivRound(taxable, cessBp, 10_000);
  let gst: number;
  if (mode === 'EXCLUSIVE') gst = interState ? mulDivRound(taxable, rateBp, 10_000) : 2 * halfGst;
  else {
    // Share out exactly (price − taxable). Capping each rounded part at what is
    // left keeps every component >= 0 even for amounts of a few paise.
    const total = amount - taxable;
    if (rateBp === 0) cess = total;
    else cess = Math.min(cess, total);
    gst = total - cess;
    halfGst = Math.min(halfGst, gst);
  }

  let cgst = 0, sgst = 0, utgst = 0, igst = 0;
  if (interState) igst = gst;
  else {
    cgst = halfGst;
    if (input.unionTerritory) utgst = gst - cgst;
    else sgst = gst - cgst;
  }
  const totalTax = gst + cess;
  return { taxableValue: taxable, cgst, sgst, utgst, igst, cess, totalTax, total: taxable + totalTax };
}
