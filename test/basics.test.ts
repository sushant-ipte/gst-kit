import { describe, expect, it } from 'vitest';
import {
  allStates, divRound, FOREIGN_POS, getState, isInterState, isValidHsn, isValidSac, isValidStateCode, leviesUtgst,
  mulDivRound, placeOfSupply, rupees, splitTax, stateName, supplyKind, taxableFromInclusive, taxOn, toPaise,
} from '../src';

describe('states', () => {
  it('has 37 codes, unique, sorted', () => {
    const codes = allStates().map((s) => s.code);
    expect(codes).toHaveLength(37);
    expect(new Set(codes).size).toBe(37);
    expect([...codes].sort()).toEqual(codes);
  });
  it('names and UT flags', () => {
    expect(getState('27')).toEqual({ code: '27', name: 'Maharashtra', ut: false });
    expect(stateName(FOREIGN_POS)).toBe('Outside India');
    expect(stateName('00')).toBeUndefined();
    expect(isValidStateCode('25')).toBe(false);
    expect(leviesUtgst('04')).toBe(true);
    expect(leviesUtgst('07')).toBe(false);
  });
  it('state list is frozen', () => {
    expect(Object.isFrozen(allStates())).toBe(true);
    expect(Object.isFrozen(allStates()[0])).toBe(true);
  });
});

describe('hsn / sac format', () => {
  it.each(['85', '8517', '851713', '85171300'])('HSN %s ok', (c) => expect(isValidHsn(c)).toBe(true));
  it.each(['8', '851713001', '85A7', '', ' 8517'])('HSN %j rejected', (c) => expect(isValidHsn(c)).toBe(false));
  it('SAC', () => {
    expect(isValidSac('998314')).toBe(true);
    expect(isValidSac('988314')).toBe(false);
    expect(isValidSac('99831')).toBe(false);
  });
});

describe('money', () => {
  it('divRound rounds half away from zero, never -0', () => {
    expect(divRound(5, 2)).toBe(3);
    expect(divRound(-5, 2)).toBe(-3);
    expect(divRound(4, 3)).toBe(1);
    expect(Object.is(divRound(-1, 3), 0)).toBe(true);
    expect(divRound(7, -2)).toBe(-4);
    expect(() => divRound(1, 0)).toThrow(RangeError);
  });
  it('mulDivRound is exact beyond 2^53 intermediates', () => {
    expect(mulDivRound(9_000_000_000_000, 1800, 10_000)).toBe(1_620_000_000_000);
    expect(() => mulDivRound(Number.MAX_SAFE_INTEGER, 10, 1)).toThrow(RangeError);
  });
  it('taxOn / taxableFromInclusive', () => {
    expect(taxOn(1000_00, 1800)).toBe(180_00);
    expect(taxableFromInclusive(118_00, 1800)).toBe(100_00);
  });
  it('rupees formats paise', () => {
    expect(rupees(123456)).toBe('₹1234.56');
    expect(rupees(-5)).toBe('-₹0.05');
    expect(rupees(0)).toBe('₹0.00');
  });
  it.each([
    ['1,234.5', 123450], ['0.05', 5], ['-10', -1000], [' 7 ', 700], [19.99, 1999], [0.1, 10],
  ] as [string | number, number][])('toPaise(%j) = %d', (v, p) => expect(toPaise(v)).toBe(p));
  it.each(['1.005', 'abc', '', '1e3', '.5', 0.1 + 0.2])('toPaise(%j) throws', (v) => expect(() => toPaise(v)).toThrow(RangeError));
});

describe('supply kind', () => {
  it('intra vs inter', () => {
    expect(supplyKind('27', '27')).toBe('INTRA_STATE');
    expect(supplyKind('27', '29')).toBe('INTER_STATE');
    expect(supplyKind('27', '27', 'SEZ_LUT')).toBe('SEZ');
    expect(supplyKind('27', FOREIGN_POS)).toBe('EXPORT');
    expect(isInterState('27', '27')).toBe(false);
    expect(isInterState('27', '27', 'SEZ_WITH_PAYMENT')).toBe(true);
  });
  it('placeOfSupply returns null for an unknown state', () => {
    expect(placeOfSupply({ supplyType: 'GOODS', supplierState: '27', shipToState: '99' }).placeOfSupply).toBeNull();
    expect(placeOfSupply({ supplyType: 'SERVICES', supplierState: '27' })).toMatchObject({ placeOfSupply: '27', defaulted: true });
  });
});

describe('splitTax', () => {
  it('intra-state exclusive', () => {
    expect(splitTax({ amount: 1000_00, rateBp: 1800, interState: false })).toEqual({
      taxableValue: 1000_00, cgst: 90_00, sgst: 90_00, utgst: 0, igst: 0, cess: 0, totalTax: 180_00, total: 1180_00,
    });
  });
  it('UT without legislature → UTGST', () => {
    expect(splitTax({ amount: 1000_00, rateBp: 1800, interState: false, unionTerritory: true })).toMatchObject({ cgst: 90_00, utgst: 90_00, sgst: 0 });
  });
  it('inter-state exclusive with cess', () => {
    expect(splitTax({ amount: 1000_00, rateBp: 2800, cessBp: 1500, interState: true })).toMatchObject({ igst: 280_00, cess: 150_00, totalTax: 430_00, total: 1430_00 });
  });
  it('inclusive with cess: total equals the price exactly', () => {
    const r = splitTax({ amount: 1430_00, rateBp: 2800, cessBp: 1500, priceMode: 'INCLUSIVE', interState: false });
    expect(r).toMatchObject({ taxableValue: 1000_00, cgst: 140_00, sgst: 140_00, cess: 150_00, total: 1430_00 });
  });
  it('inclusive, cess only: cess absorbs rounding', () => {
    const r = splitTax({ amount: 999_99, rateBp: 0, cessBp: 1200, priceMode: 'INCLUSIVE', interState: true });
    expect(r.igst).toBe(0);
    expect(r.taxableValue + r.cess).toBe(999_99);
  });
  it('tiny inclusive amounts never produce negative components', () => {
    for (let a = 0; a < 500; a++) {
      for (const [rate, cess] of [[25, 0], [300, 0], [1800, 1200], [2800, 29000], [0, 100]]) {
        for (const interState of [true, false]) {
          const r = splitTax({ amount: a, rateBp: rate, cessBp: cess, priceMode: 'INCLUSIVE', interState });
          expect(r.total).toBe(a);
          for (const v of [r.taxableValue, r.cgst, r.sgst, r.igst, r.cess]) expect(v).toBeGreaterThanOrEqual(0);
        }
      }
    }
  });
  it.each([
    [{ amount: -1, rateBp: 1800 }],
    [{ amount: 1.5, rateBp: 1800 }],
    [{ amount: 100, rateBp: -1 }],
    [{ amount: 100, rateBp: 10_001 }],
    [{ amount: 100, rateBp: 12.5 }],
    [{ amount: 100, rateBp: 1800, cessBp: 100_001 }],
  ])('rejects %j', (o) => expect(() => splitTax({ interState: true, ...o })).toThrow(RangeError));
});
