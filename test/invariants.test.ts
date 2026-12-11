/**
 * Property checks over many generated lines (deterministic PRNG, so failures reproduce).
 */
import { describe, expect, it } from 'vitest';
import { allStates, calculateLine, getState, gstinCheckChar, rupees, type LineInput, type LineResult } from '../src';

function prng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// Arbitrary test rates, not a statement of any real schedule.
const RATES = [0, 25, 300, 500, 1200, 1800, 2800, 4000];
const CESS = [0, 100, 1200, 2200];
const STATES = allStates().filter((s) => s.code !== '97').map((s) => s.code);
const gstin = (st: string, pan: string) => {
  const f = `${st}${pan}1Z`;
  return f + gstinCheckChar(f);
};

function gen(rng: () => number): LineInput {
  const pick = <T>(a: readonly T[]) => a[Math.floor(rng() * a.length)];
  const supplier = pick(STATES);
  const services = rng() < 0.3;
  const registered = rng() < 0.4;
  const to = rng() < 0.5 ? supplier : pick(STATES);
  const unitPrice = Math.floor(rng() * 5_00_000_00);
  const quantity = 1 + Math.floor(rng() * 50);
  return {
    documentType: 'INVOICE',
    supplyType: services ? 'SERVICES' : 'GOODS',
    supplierGstin: gstin(supplier, 'ABCDE1234F'),
    shipFromState: services ? null : supplier,
    customerGstin: registered ? gstin(to, 'PQRST6789K') : null,
    shipToState: to,
    billToState: to,
    rateBp: pick(RATES),
    cessBp: rng() < 0.2 ? pick(CESS) : undefined,
    quantity,
    unitPrice,
    discount: rng() < 0.3 ? Math.floor(rng() * unitPrice * quantity * 0.5) : undefined,
    shipping: !services && rng() < 0.3 ? Math.floor(rng() * 500_00) : undefined,
    priceMode: rng() < 0.6 ? 'INCLUSIVE' : 'EXCLUSIVE',
    zeroRated: rng() < 0.05 ? pick(['EXPORT_LUT', 'EXPORT_WITH_PAYMENT'] as const) : 'NONE',
  };
}

const N = 1500;
const cases = (() => {
  const rng = prng(20261108);
  return Array.from({ length: N }, () => gen(rng));
})();
const ok = (i: LineInput) => {
  const r = calculateLine(i);
  if (!r.ok) throw new Error(`${JSON.stringify(i)} → ${JSON.stringify(r.errors)}`);
  return r as LineResult;
};
const gross = (i: LineInput) => i.quantity * i.unitPrice - (i.discount ?? 0) + (i.shipping ?? 0);

describe(`invariants over ${N} generated lines`, () => {
  it('every generated line calculates', () => {
    for (const i of cases) ok(i);
  });

  it('inclusive prices: taxable + tax == price charged, exactly', () => {
    for (const i of cases.filter((c) => c.priceMode === 'INCLUSIVE')) {
      const r = ok(i);
      expect(r.taxableValue + r.totalTax, JSON.stringify(i)).toBe(gross(i));
    }
  });

  it('exclusive prices: taxable == line value; GST within 1 paisa and cess within ½ paisa of exact', () => {
    for (const i of cases.filter((c) => c.priceMode === 'EXCLUSIVE')) {
      const r = ok(i);
      expect(r.taxableValue).toBe(gross(i));
      const gst = r.totalTax - r.cess;
      expect(Math.abs(gst - (r.taxableValue * r.rateBp) / 10_000)).toBeLessThanOrEqual(1);
      expect(Math.abs(r.cess - (r.taxableValue * r.cessBp) / 10_000)).toBeLessThanOrEqual(0.5);
    }
  });

  it('intra-state: no IGST; CGST equals the state share within 1 paisa; SGST xor UTGST', () => {
    for (const i of cases) {
      const r = ok(i);
      if (r.supplyKind !== 'INTRA_STATE') continue;
      expect(r.igst).toBe(0);
      expect(r.sgst === 0 || r.utgst === 0).toBe(true);
      expect(Math.abs(r.cgst - (r.sgst + r.utgst))).toBeLessThanOrEqual(1);
    }
  });

  it('inter-state / export: IGST only', () => {
    for (const i of cases) {
      const r = ok(i);
      if (r.supplyKind === 'INTRA_STATE') continue;
      expect(r.cgst + r.sgst + r.utgst).toBe(0);
      expect(r.igst).toBe(r.totalTax - r.cess);
    }
  });

  it('totals add up: totalTax = sum of taxes; lineTotal = taxable + totalTax; no negatives on invoices', () => {
    for (const i of cases) {
      const r = ok(i);
      expect(r.totalTax).toBe(r.cgst + r.sgst + r.utgst + r.igst + r.cess);
      expect(r.lineTotal).toBe(r.taxableValue + r.totalTax);
      for (const v of [r.taxableValue, r.cgst, r.sgst, r.utgst, r.igst, r.cess]) expect(v).toBeGreaterThanOrEqual(0);
    }
  });

  it('a credit note is the exact negative of the invoice', () => {
    for (const i of cases.slice(0, 500)) {
      const inv = ok(i);
      const cn = ok({ ...i, documentType: 'CREDIT_NOTE' });
      for (const k of ['taxableValue', 'cgst', 'sgst', 'utgst', 'igst', 'cess', 'totalTax', 'lineTotal'] as const) expect(cn[k]).toBe(inv[k] === 0 ? 0 : -inv[k]);
      expect(cn.placeOfSupply).toBe(inv.placeOfSupply);
    }
  });

  it('deterministic: same input, same output', () => {
    for (const i of cases.slice(0, 300)) expect(calculateLine({ ...i })).toEqual(calculateLine({ ...i }));
  });

  it('the working agrees with the numbers', () => {
    for (const i of cases) {
      const r = ok(i);
      const step = (k: string) => r.steps.find((s) => s.key === k)!.result;
      expect(r.steps.map((s) => s.key)).toEqual(['inputs', 'customer', 'pos', 'rate', 'supply', 'value', 'taxable', 'tax', 'total']);
      expect(step('customer')).toBe(r.customerType);
      expect(step('pos').startsWith(r.placeOfSupply)).toBe(true);
      expect(step('rate')).toBe(`${r.rateBp / 100}%`);
      expect(step('value')).toBe(rupees(gross(i)));
      expect(step('taxable')).toBe(rupees(r.taxableValue));
      expect(step('tax')).toBe(rupees(r.totalTax));
      expect(step('total')).toBe(rupees(r.lineTotal));
      const ut = getState(i.supplierGstin.slice(0, 2))!.ut;
      expect(step('supply')).toBe(r.supplyKind === 'INTRA_STATE' ? (ut ? 'CGST + UTGST' : 'CGST + SGST') : 'IGST');
      if (r.supplyKind === 'INTRA_STATE' && r.totalTax - r.cess > 1) expect(ut ? r.utgst > 0 && r.sgst === 0 : r.sgst > 0 && r.utgst === 0).toBe(true);
    }
  });

  it('a higher rate never gives less tax on the same exclusive value', () => {
    const rng = prng(7);
    for (let n = 0; n < 300; n++) {
      const v = Math.floor(rng() * 1e9);
      const taxes = RATES.map((rateBp) => ok({ ...cases[0], priceMode: 'EXCLUSIVE', quantity: 1, unitPrice: v, discount: undefined, shipping: undefined, cessBp: undefined, rateBp }).totalTax);
      for (let k = 1; k < taxes.length; k++) expect(taxes[k]).toBeGreaterThanOrEqual(taxes[k - 1]);
    }
  });
});
