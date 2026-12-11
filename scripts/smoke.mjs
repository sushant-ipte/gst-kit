// Checks the built package from both module systems, using the README examples.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const esm = await import('gst-kit');
const cjs = require('gst-kit');

for (const [name, g] of [['esm', esm], ['cjs', cjs]]) {
  assert.equal(g.toPaise('1,234.50'), 123450, name);
  assert.equal(g.rupees(123450), '₹1234.50', name);
  assert.deepEqual(g.validateGstin(' 27aapfu0939f1zv '), { valid: true, normalized: '27AAPFU0939F1ZV', stateCode: '27', pan: 'AAPFU0939F' });
  assert.equal(g.validateGstin('27AAPFU0939F1ZW').reason, 'CHECKSUM');
  assert.equal(g.isValidGstin('99AAPFU0939F1ZV'), false);
  assert.equal(g.gstinCheckChar('27AAPFU0939F1Z'), 'V');
  assert.equal(g.leviesUtgst('04'), true);
  assert.equal(g.supplyKind('27', '29'), 'INTER_STATE');
  assert.equal(g.isInterState('27', '27', 'SEZ_WITH_PAYMENT'), true);
  assert.equal(g.placeOfSupply({ supplyType: 'SERVICES', supplierState: '27', customerGstin: '29AAGCB7383J1Z4' }).placeOfSupply, '29');
  assert.deepEqual(g.splitTax({ amount: 100000, rateBp: 1800, interState: false }), { taxableValue: 100000, cgst: 9000, sgst: 9000, utgst: 0, igst: 0, cess: 0, totalTax: 18000, total: 118000 });
  assert.deepEqual(
    g.splitTax({ amount: 143000, rateBp: 2800, cessBp: 1500, priceMode: 'INCLUSIVE', interState: true }),
    { taxableValue: 100000, cgst: 0, sgst: 0, utgst: 0, igst: 28000, cess: 15000, totalTax: 43000, total: 143000 },
  );
  const r = g.calculateLine({
    documentType: 'INVOICE', supplyType: 'GOODS', supplierGstin: '27AAPFU0939F1ZV', customerGstin: '29AAGCB7383J1Z4',
    shipToState: '29', rateBp: 1800, cessBp: 0, hsn: '8517', quantity: 2, unitPrice: 50000, priceMode: 'EXCLUSIVE',
  });
  assert.ok(r.ok);
  assert.equal(r.supplyKind, 'INTER_STATE');
  assert.equal(r.igst, 18000);
  assert.equal(r.lineTotal, 118000);
  assert.equal(r.steps.length, 9);
}
process.stdout.write('smoke: esm + cjs OK\n');
