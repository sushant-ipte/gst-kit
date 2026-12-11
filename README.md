# gst-kit

Small, dependency-free TypeScript building blocks for Indian GST:

- **GSTIN validation**: format, state code and the mod-36 check character
- **State / UT codes and names**, including which UTs levy UTGST
- **Place of supply** (general rules for goods and services) and **intra- vs inter-state** detection
- **Paise-safe money helpers**: integer paise, exact rounding (half away from zero), strict rupee parsing
- **CGST / SGST / UTGST / IGST + cess split** for an invoice line at a rate **you** supply
- **HSN / SAC format checks**

It does **not** contain rate tables or an HSN-to-rate lookup, and it does not build returns
(GSTR-1/3B), e-invoices or reconciliations. You decide the rate; gst-kit does the arithmetic
and shows its working.

Ships as ESM and CommonJS with type declarations. No runtime dependencies. Node 18+ or any modern bundler.

```sh
npm install gst-kit
```

## Money model

Every amount is an integer number of **paise** (₹1 = 100). Every rate is an integer number of
**basis points** (18% = `1800`). No floating-point maths touches an amount.

```ts
import { toPaise, rupees } from 'gst-kit';

toPaise('1,234.50'); // 123450
toPaise(19.99);      // 1999
toPaise('1.005');    // throws RangeError: more than 2 decimals
rupees(123450);      // "₹1234.50"
```

## GSTIN

```ts
import { validateGstin, isValidGstin, gstinCheckChar } from 'gst-kit';

validateGstin(' 27aapfu0939f1zv ');
// { valid: true, normalized: '27AAPFU0939F1ZV', stateCode: '27', pan: 'AAPFU0939F' }

validateGstin('27AAPFU0939F1ZW'); // { valid: false, reason: 'CHECKSUM', ... }
isValidGstin('99AAPFU0939F1ZV');   // false (unknown state code)
gstinCheckChar('27AAPFU0939F1Z');  // 'V'
```

`reason` is one of `FORMAT`, `STATE_CODE` or `CHECKSUM`. A valid result means the GSTIN is
well-formed. It does not mean the registration exists or is active.

## States, place of supply, intra/inter-state

```ts
import { getState, stateName, supplyKind, isInterState, placeOfSupply, leviesUtgst } from 'gst-kit';

getState('29');              // { code: '29', name: 'Karnataka', ut: false }
leviesUtgst('04');           // true (Chandigarh: CGST + UTGST)
supplyKind('27', '27');      // 'INTRA_STATE'
supplyKind('27', '29');      // 'INTER_STATE'
isInterState('27', '27', 'SEZ_WITH_PAYMENT'); // true (SEZ supplies are always inter-state)

placeOfSupply({ supplyType: 'SERVICES', supplierState: '27', customerGstin: '29AAGCB7383J1Z4' });
// { placeOfSupply: '29', reason: 'Place of supply 29: location of registered recipient (s.12(2)(a) IGST Act)', defaulted: false }
```

`placeOfSupply` implements the general rules (IGST Act s.10 for goods, s.12(2) for services) plus
exports. Special service rules (s.12(3)–(14), s.13) are not modelled. For those, work out the state
yourself and pass it as `billToState`.

## Splitting tax

The low-level helper:

```ts
import { splitTax } from 'gst-kit';

splitTax({ amount: 1000_00, rateBp: 1800, interState: false });
// { taxableValue: 100000, cgst: 9000, sgst: 9000, utgst: 0, igst: 0, cess: 0, totalTax: 18000, total: 118000 }

splitTax({ amount: 1430_00, rateBp: 2800, cessBp: 1500, priceMode: 'INCLUSIVE', interState: true });
// { taxableValue: 100000, igst: 28000, cess: 15000, total: 143000, ... }
```

Rounding rules:

- Each component is rounded to the paisa, half away from zero.
- **Exclusive prices**: CGST and SGST/UTGST are each rounded on their own, so they are always equal.
- **Inclusive prices**: the taxable value is backed out at (GST + cess). The total tax is then
  exactly `price − taxable`. The last component (SGST/UTGST or IGST, or cess when the GST rate is 0)
  takes any 1-paisa rounding, so `taxable + tax === price` always holds.

## Calculating a whole invoice line

`calculateLine` validates the inputs, classifies the customer as B2B or B2C, works out the place of
supply, chooses CGST + SGST/UTGST or IGST, and returns the amounts with a step-by-step working.

```ts
import { calculateLine } from 'gst-kit';

const r = calculateLine({
  documentType: 'INVOICE',      // or 'CREDIT_NOTE' (amounts negated) / 'DEBIT_NOTE'
  supplyType: 'GOODS',
  supplierGstin: '27AAPFU0939F1ZV',
  customerGstin: '29AAGCB7383J1Z4',
  shipToState: '29',
  rateBp: 1800,                 // you choose the rate
  cessBp: 0,                    // optional
  hsn: '8517',                  // optional, format-checked only
  quantity: 2,
  unitPrice: 500_00,
  priceMode: 'EXCLUSIVE',
});

if (r.ok) {
  r.supplyKind;   // 'INTER_STATE'
  r.igst;         // 18000 (₹180.00)
  r.lineTotal;    // 118000
  r.steps;        // 9 human-readable steps: inputs → customer → pos → rate → supply → value → taxable → tax → total
} else {
  r.errors;       // [{ code: 'SUPPLIER_GSTIN_INVALID', message: '...' }, ...]
}
```

Other inputs: `discount`, `shipping` (taxed at the main item's rate, as a composite supply),
`billToState`, `billToShipTo`, `shipFromState`, `taxability` (`TAXABLE` | `NIL_RATED` | `EXEMPT` | `NON_GST`)
and `zeroRated` (`EXPORT_LUT` | `EXPORT_WITH_PAYMENT` | `SEZ_LUT` | `SEZ_WITH_PAYMENT`). Lines under LUT/bond
carry no tax.

Error codes: `SUPPLIER_GSTIN_INVALID`, `HSN_INVALID`, `QTY_INVALID`, `RATE_INVALID`, `CESS_INVALID`,
`AMOUNT_INVALID`, `POS_UNKNOWN`, `NEGATIVE_VALUE`.
Warning codes: `CUSTOMER_GSTIN_INVALID` (the customer is treated as B2C), `POS_DEFAULTED`, `SHIP_FROM_STATE_MISMATCH`.

`creditNoteFor(line, returnedQty)` builds a pro-rata credit-note line at the original rate.

## Disclaimer

This library does arithmetic and applies general rules. It is not tax advice. You are responsible
for the rate, the classification and the place of supply of every supply you invoice.

## Development

```sh
npm install
npm run check   # lint + typecheck + tests + build
```

## License

MIT © Sushant Ipte
