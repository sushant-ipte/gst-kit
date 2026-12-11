import { describe, expect, it } from 'vitest';
import { calculateLine, creditNoteFor, ENGINE_VERSION, gstinCheckChar, type LineFailure, type LineInput, type LineResult } from '../src';

const gstin = (state: string, pan = 'ABCDE1234F', entity = '1') => {
  const f = `${state}${pan}${entity}Z`;
  return f + gstinCheckChar(f);
};
const MH = gstin('27');
const base: LineInput = { documentType: 'INVOICE', supplyType: 'GOODS', supplierGstin: MH, shipFromState: '27', shipToState: '27', hsn: '85171300', rateBp: 1800, quantity: 1, unitPrice: 118_00, priceMode: 'INCLUSIVE' };
const calc = (o: Partial<LineInput> = {}) => calculateLine({ ...base, ...o });
const ok = (r: LineResult | LineFailure): LineResult => {
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return r;
};
const bad = (r: LineResult | LineFailure): LineFailure => {
  if (r.ok) throw new Error('expected failure');
  return r;
};
const codes = (xs: { code: string }[]) => xs.map((x) => x.code);

describe('input validation (step 1)', () => {
  it.each([
    ['supplier GSTIN bad checksum', { supplierGstin: MH.slice(0, 14) + (MH[14] === 'A' ? 'B' : 'A') }, 'SUPPLIER_GSTIN_INVALID'],
    ['supplier GSTIN garbage', { supplierGstin: 'hello' }, 'SUPPLIER_GSTIN_INVALID'],
    ['HSN with letters', { hsn: '85A7' }, 'HSN_INVALID'],
    ['HSN one digit', { hsn: '8' }, 'HSN_INVALID'],
    ['HSN nine digits', { hsn: '851713001' }, 'HSN_INVALID'],
    ['quantity zero', { quantity: 0 }, 'QTY_INVALID'],
    ['quantity negative', { quantity: -2 }, 'QTY_INVALID'],
    ['quantity fractional', { quantity: 1.5 }, 'QTY_INVALID'],
    ['unit price fractional paise', { unitPrice: 10.5 }, 'AMOUNT_INVALID'],
    ['unit price negative', { unitPrice: -100 }, 'AMOUNT_INVALID'],
    ['discount NaN', { discount: Number.NaN }, 'AMOUNT_INVALID'],
    ['shipping fractional', { shipping: 0.1 }, 'AMOUNT_INVALID'],
    ['rate negative', { rateBp: -100 }, 'RATE_INVALID'],
    ['rate fractional bp', { rateBp: 12.5 }, 'RATE_INVALID'],
    ['rate above 100%', { rateBp: 10_001 }, 'RATE_INVALID'],
    ['rate NaN', { rateBp: Number.NaN }, 'RATE_INVALID'],
    ['cess negative', { cessBp: -1 }, 'CESS_INVALID'],
  ] as [string, Partial<LineInput>, string][])('%s → %s', (_n, o, code) => {
    const r = bad(calc(o));
    expect(codes(r.errors)).toContain(code);
    expect(r.engineVersion).toBe(ENGINE_VERSION);
    expect(r.steps).toEqual([expect.objectContaining({ key: 'inputs', result: 'Rejected' })]);
  });

  it('reports every input error at once', () => {
    const r = bad(calc({ hsn: 'x', quantity: 0, supplierGstin: 'bad', rateBp: -1 }));
    expect(codes(r.errors).sort()).toEqual(['HSN_INVALID', 'QTY_INVALID', 'RATE_INVALID', 'SUPPLIER_GSTIN_INVALID']);
  });

  it('accepts a 2-digit and an 8-digit HSN, and no HSN at all', () => {
    expect(calc({ hsn: '85' }).ok).toBe(true);
    expect(calc({ hsn: '85171300' }).ok).toBe(true);
    expect(calc({ hsn: undefined }).ok).toBe(true);
  });
});

describe('customer classification (step 2)', () => {
  it('valid GSTIN → B2B, normalised', () => {
    const c = gstin('27', 'PQRST6789K');
    const r = ok(calc({ customerGstin: ` ${c.toLowerCase()} ` }));
    expect(r).toMatchObject({ customerType: 'B2B', customerGstin: c });
  });
  it('invalid GSTIN → B2C with warning', () => {
    const r = ok(calc({ customerGstin: '27XXXXX0000X1Z1' }));
    expect(r.customerType).toBe('B2C');
    expect(codes(r.warnings)).toContain('CUSTOMER_GSTIN_INVALID');
  });
  it('blank GSTIN → B2C without warning', () => {
    const r = ok(calc({ customerGstin: '   ' }));
    expect(r.customerType).toBe('B2C');
    expect(r.warnings).toEqual([]);
  });
});

describe('place of supply (step 3)', () => {
  const KA = gstin('29', 'PQRST6789K');
  it('goods: where movement terminates', () => {
    expect(ok(calc({ shipToState: '29' })).placeOfSupply).toBe('29');
  });
  it('goods bill-to-ship-to with registered buyer: buyer GSTIN state', () => {
    const r = ok(calc({ customerGstin: KA, billToShipTo: true, shipToState: '33' }));
    expect(r.placeOfSupply).toBe('29');
    expect(r.explanation.join(' ')).toContain('s.10(1)(b)');
  });
  it('bill-to-ship-to without a buyer GSTIN falls back to delivery state', () => {
    expect(ok(calc({ billToShipTo: true, shipToState: '33' })).placeOfSupply).toBe('33');
  });
  it('goods without a delivery state → POS_UNKNOWN', () => {
    const r = bad(calc({ shipToState: null }));
    expect(codes(r.errors)).toEqual(['POS_UNKNOWN']);
    expect(r.steps.at(-1)).toMatchObject({ key: 'pos', result: 'Unknown' });
  });
  it('unknown state code → POS_UNKNOWN', () => {
    expect(codes(bad(calc({ shipToState: '99' })).errors)).toEqual(['POS_UNKNOWN']);
    expect(codes(bad(calc({ shipToState: '25' })).errors)).toEqual(['POS_UNKNOWN']);
  });
  it('services to registered recipient: recipient GSTIN state (s.12(2)(a))', () => {
    const r = ok(calc({ supplyType: 'SERVICES', hsn: '998314', customerGstin: KA, billToState: '33', shipFromState: null }));
    expect(r.placeOfSupply).toBe('29');
    expect(r.explanation.join(' ')).toContain('s.12(2)(a)');
  });
  it('services to unregistered: billing address', () => {
    expect(ok(calc({ supplyType: 'SERVICES', hsn: '998314', billToState: '07', shipFromState: null })).placeOfSupply).toBe('07');
  });
  it('services to unregistered without address: supplier state + POS_DEFAULTED', () => {
    const r = ok(calc({ supplyType: 'SERVICES', hsn: '998314', billToState: null, shipToState: '29', shipFromState: null }));
    expect(r.placeOfSupply).toBe('27');
    expect(codes(r.warnings)).toContain('POS_DEFAULTED');
  });
  it('export: outside India (96)', () => {
    const r = ok(calc({ zeroRated: 'EXPORT_WITH_PAYMENT', shipToState: null }));
    expect(r).toMatchObject({ placeOfSupply: '96', supplyKind: 'EXPORT' });
  });
  it('POS step names the state', () => {
    expect(ok(calc({ shipToState: '29' })).steps.find((s) => s.key === 'pos')!.result).toBe('29 Karnataka');
  });
});

describe('warnings', () => {
  it('goods shipped from a state other than the GSTIN state', () => {
    expect(codes(ok(calc({ shipFromState: '29' })).warnings)).toContain('SHIP_FROM_STATE_MISMATCH');
  });
  it('no ship-from warning for services', () => {
    expect(codes(ok(calc({ supplyType: 'SERVICES', hsn: '998314', shipFromState: '29', billToState: '27' })).warnings)).not.toContain('SHIP_FROM_STATE_MISMATCH');
  });
});

describe('rate (step 4)', () => {
  it('uses the rate supplied by the caller', () => {
    const r = ok(calc({ rateBp: 1200, priceMode: 'EXCLUSIVE', unitPrice: 100_00 }));
    expect(r).toMatchObject({ rateBp: 1200, cgst: 6_00, sgst: 6_00, taxability: 'TAXABLE' });
    expect(r.steps.find((s) => s.key === 'rate')!.result).toBe('12%');
  });
  it.each(['NIL_RATED', 'EXEMPT', 'NON_GST'] as const)('%s → 0 tax whatever the rate', (taxability) => {
    const r = ok(calc({ taxability, cessBp: 1200, priceMode: 'EXCLUSIVE', unitPrice: 100_00 }));
    expect(r).toMatchObject({ taxability, rateBp: 0, cessBp: 0, totalTax: 0, taxableValue: 100_00, lineTotal: 100_00 });
    expect(r.steps.find((s) => s.key === 'rate')!.result).toBe('0%');
  });
  it('a 0% taxable rate gives no tax', () => {
    expect(ok(calc({ rateBp: 0 }))).toMatchObject({ taxability: 'TAXABLE', totalTax: 0, taxableValue: 118_00 });
  });
});

describe('cess', () => {
  it('exclusive intra-state: CGST + SGST + cess', () => {
    const r = ok(calc({ rateBp: 2800, cessBp: 1500, priceMode: 'EXCLUSIVE', unitPrice: 1000_00 }));
    expect(r).toMatchObject({ cgst: 140_00, sgst: 140_00, cess: 150_00, totalTax: 430_00, lineTotal: 1430_00, cessBp: 1500 });
    expect(r.steps.find((s) => s.key === 'tax')!.lines.join(' ')).toContain('Cess');
  });
  it('inclusive inter-state: backs out at rate + cess', () => {
    expect(ok(calc({ rateBp: 2800, cessBp: 1500, unitPrice: 1430_00, shipToState: '29' }))).toMatchObject({ taxableValue: 1000_00, igst: 280_00, cess: 150_00, lineTotal: 1430_00 });
  });
  it('LUT zero-rated: no cess either', () => {
    expect(ok(calc({ zeroRated: 'EXPORT_LUT', cessBp: 1500 }))).toMatchObject({ cess: 0, totalTax: 0 });
  });
  it('credit note negates cess', () => {
    expect(ok(calc({ documentType: 'CREDIT_NOTE', rateBp: 2800, cessBp: 1500, priceMode: 'EXCLUSIVE', unitPrice: 1000_00 }))).toMatchObject({ cess: -150_00, lineTotal: -1430_00 });
  });
});

describe('supply kind and tax split (steps 5–8)', () => {
  it('intra-state, exclusive: CGST + SGST each half', () => {
    const r = ok(calc({ priceMode: 'EXCLUSIVE', unitPrice: 1000_00 }));
    expect(r).toMatchObject({ supplyKind: 'INTRA_STATE', taxableValue: 1000_00, cgst: 90_00, sgst: 90_00, utgst: 0, igst: 0, cess: 0, totalTax: 180_00, lineTotal: 1180_00 });
  });
  it('intra-state, inclusive: backs out the taxable value', () => {
    expect(ok(calc())).toMatchObject({ taxableValue: 100_00, cgst: 9_00, sgst: 9_00, lineTotal: 118_00 });
  });
  it('inter-state: IGST only', () => {
    expect(ok(calc({ shipToState: '29', priceMode: 'EXCLUSIVE', unitPrice: 1000_00 }))).toMatchObject({ supplyKind: 'INTER_STATE', igst: 180_00, cgst: 0, sgst: 0 });
  });
  it.each([['04', 'Chandigarh'], ['38', 'Ladakh'], ['26', 'DNH & DD'], ['35', 'A&N'], ['31', 'Lakshadweep']])('UT without legislature %s (%s) → CGST + UTGST', (st) => {
    const r = ok(calc({ supplierGstin: gstin(st), shipFromState: st, shipToState: st, priceMode: 'EXCLUSIVE', unitPrice: 1000_00 }));
    expect(r).toMatchObject({ cgst: 90_00, utgst: 90_00, sgst: 0, igst: 0 });
    expect(r.steps.find((s) => s.key === 'supply')!.result).toBe('CGST + UTGST');
  });
  it.each(['07', '34', '01'])('UT/state with legislature %s → SGST', (st) => {
    expect(ok(calc({ supplierGstin: gstin(st), shipFromState: st, shipToState: st, priceMode: 'EXCLUSIVE', unitPrice: 1000_00 }))).toMatchObject({ sgst: 90_00, utgst: 0 });
  });
  it('SEZ is inter-state even in the same state', () => {
    const r = ok(calc({ zeroRated: 'SEZ_WITH_PAYMENT', customerGstin: gstin('27', 'PQRST6789K'), priceMode: 'EXCLUSIVE', unitPrice: 1000_00 }));
    expect(r).toMatchObject({ supplyKind: 'SEZ', igst: 180_00, cgst: 0 });
  });
  it.each(['SEZ_LUT', 'EXPORT_LUT'] as const)('%s → zero-rated, no tax', (zr) => {
    const r = ok(calc({ zeroRated: zr, customerGstin: gstin('27', 'PQRST6789K'), priceMode: 'EXCLUSIVE', unitPrice: 1000_00 }));
    expect(r).toMatchObject({ rateBp: 0, totalTax: 0, taxableValue: 1000_00, taxability: 'TAXABLE' });
  });
  it('export with payment: IGST at the full rate', () => {
    expect(ok(calc({ zeroRated: 'EXPORT_WITH_PAYMENT', priceMode: 'EXCLUSIVE', unitPrice: 1000_00 }))).toMatchObject({ igst: 180_00 });
  });
  it('exclusive intra rounds CGST and SGST separately', () => {
    expect(ok(calc({ rateBp: 500, priceMode: 'EXCLUSIVE', unitPrice: 999_00 }))).toMatchObject({ cgst: 24_98, sgst: 24_98, totalTax: 49_96 });
  });
  it('inclusive intra: SGST absorbs the rounding so the total equals the price', () => {
    const r = ok(calc({ rateBp: 500, unitPrice: 999_99 }));
    expect(r.taxableValue + r.cgst + r.sgst).toBe(999_99);
    expect(Math.abs(r.cgst - r.sgst)).toBeLessThanOrEqual(1);
  });
});

describe('line value (step 6)', () => {
  it('quantity × price − discount + shipping', () => {
    const r = ok(calc({ priceMode: 'EXCLUSIVE', quantity: 3, unitPrice: 100_00, discount: 50_00, shipping: 20_00 }));
    expect(r.taxableValue).toBe(270_00);
    expect(r.steps.find((s) => s.key === 'value')!.lines.join(' ')).toMatch(/discount[\s\S]*shipping/);
  });
  it('discount larger than the value → NEGATIVE_VALUE', () => {
    expect(codes(bad(calc({ unitPrice: 10_00, discount: 11_00 })).errors)).toEqual(['NEGATIVE_VALUE']);
  });
  it('discount equal to value → zero line', () => {
    expect(ok(calc({ unitPrice: 10_00, discount: 10_00 }))).toMatchObject({ taxableValue: 0, totalTax: 0, lineTotal: 0 });
  });
  it('line value beyond the safe integer range → AMOUNT_INVALID', () => {
    expect(codes(bad(calc({ quantity: 1_000_000, unitPrice: Number.MAX_SAFE_INTEGER - 1 })).errors)).toEqual(['AMOUNT_INVALID']);
  });
});

describe('credit notes', () => {
  it('amounts are negated, no negative zero', () => {
    const r = ok(calc({ documentType: 'CREDIT_NOTE', shipToState: '29' }));
    expect(r).toMatchObject({ taxableValue: -100_00, igst: -18_00, totalTax: -18_00, lineTotal: -118_00 });
    expect(Object.is(r.cgst, 0)).toBe(true);
    expect(r.steps.find((s) => s.key === 'total')!.result).toBe('-₹118.00');
  });
  it('debit notes are positive', () => {
    expect(ok(calc({ documentType: 'DEBIT_NOTE' })).lineTotal).toBe(118_00);
  });
  it('creditNoteFor: pro-rata discount/shipping, same rate', () => {
    const orig: LineInput = { ...base, quantity: 4, unitPrice: 100_00, discount: 40_00, shipping: 10_00 };
    const cn = creditNoteFor(orig, 1);
    expect(cn).toMatchObject({ documentType: 'CREDIT_NOTE', quantity: 1, discount: 10_00, shipping: 2_50, rateBp: orig.rateBp });
    const full = ok(calculateLine(creditNoteFor(orig, 4)));
    expect(full.lineTotal).toBe(-ok(calculateLine(orig)).lineTotal);
  });
  it('creditNoteFor: no discount/shipping stays 0; over-return or bad quantity throws', () => {
    expect(creditNoteFor(base, 1)).toMatchObject({ discount: 0, shipping: 0 });
    expect(() => creditNoteFor(base, 2)).toThrow(RangeError);
    expect(() => creditNoteFor(base, 0)).toThrow(RangeError);
  });
});

describe('result shape', () => {
  it('carries engine version and a 9-step working', () => {
    const r = ok(calc());
    expect(r).toMatchObject({ ok: true, engineVersion: ENGINE_VERSION });
    expect(r.steps).toHaveLength(9);
    expect(r.explanation.length).toBeGreaterThanOrEqual(4);
  });
  it('is deterministic', () => {
    expect(calc({ shipToState: '29', discount: 3_33 })).toEqual(calc({ shipToState: '29', discount: 3_33 }));
  });
});
