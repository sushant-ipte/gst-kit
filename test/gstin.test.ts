import { describe, expect, it } from 'vitest';
import { gstinCheckChar, isSamePan, isValidGstin, validateGstin } from '../src';

// Sample GSTINs published in GST documentation and validator examples.
const KNOWN_VALID = ['27AAPFU0939F1ZV', '29AAGCB7383J1Z4', '37AADCB2230M2ZR'];

describe('validateGstin', () => {
  it.each(KNOWN_VALID)('%s is valid', (g) => {
    const r = validateGstin(g);
    expect(r).toEqual({ valid: true, normalized: g, stateCode: g.slice(0, 2), pan: g.slice(2, 12) });
    expect(gstinCheckChar(g.slice(0, 14))).toBe(g[14]);
    expect(isValidGstin(g)).toBe(true);
  });

  it('normalises case and whitespace', () => {
    expect(validateGstin('  27aapfu0939f1zv ')).toMatchObject({ valid: true, normalized: '27AAPFU0939F1ZV' });
  });

  it('every wrong check character fails with CHECKSUM', () => {
    for (const g of KNOWN_VALID) {
      for (const c of '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
        if (c === g[14]) continue;
        expect(validateGstin(g.slice(0, 14) + c).reason).toBe('CHECKSUM');
      }
    }
  });

  it('detects a single changed character and an adjacent transposition', () => {
    expect(validateGstin('27AAPFU0939F1ZV'.replace('0939', '0938')).reason).toBe('CHECKSUM');
    expect(validateGstin('27AAPFU0993F1ZV').reason).toBe('CHECKSUM');
  });

  it.each([
    ['29GGGGG1314R9Z6', 'CHECKSUM'],
    ['27AAPFU0939F1ZW', 'CHECKSUM'],
    ['', 'FORMAT'],
    ['27AAPFU0939F1Z', 'FORMAT'],
    ['27AAPFU0939F1ZVX', 'FORMAT'],
    ['27AAPFU0939F0ZV', 'FORMAT'], // entity number 0
    ['27AAPFU0939F1YV', 'FORMAT'], // 14th char must be Z
    ['2AAAPFU0939F1ZV', 'FORMAT'],
    ['27AAPF10939F1ZV', 'FORMAT'],
    ['99AAPFU0939F1ZV', 'STATE_CODE'],
    ['25AAPFU0939F1ZV', 'STATE_CODE'], // merged into 26 in 2020
  ])('%s → %s', (g, reason) => {
    expect(validateGstin(g)).toMatchObject({ valid: false, reason });
    expect(isValidGstin(g)).toBe(false);
  });

  it('survives null-ish input', () => {
    expect(validateGstin(undefined as unknown as string)).toMatchObject({ valid: false, reason: 'FORMAT' });
  });
});

describe('gstinCheckChar', () => {
  it('rejects input of the wrong length or alphabet', () => {
    expect(() => gstinCheckChar('27AAPFU0939F1')).toThrow(RangeError);
    expect(() => gstinCheckChar('27AAPFU0939F1-')).toThrow(RangeError);
  });
  it('builds a valid GSTIN for any state/PAN', () => {
    const f = '07ABCDE1234F2Z';
    expect(validateGstin(f + gstinCheckChar(f)).valid).toBe(true);
  });
});

describe('isSamePan', () => {
  it('compares the embedded PAN', () => {
    const other = '29AAPFU0939F2Z' + gstinCheckChar('29AAPFU0939F2Z');
    expect(isSamePan('27AAPFU0939F1ZV', other)).toBe(true);
    expect(isSamePan('27AAPFU0939F1ZV', '29AAGCB7383J1Z4')).toBe(false);
  });
});
