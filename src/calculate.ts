import { validateGstin } from './gstin';
import { isValidHsn } from './hsn';
import { assertPaise, divRound, rupees, type BasisPoints, type Paise } from './money';
import { assertRate, MAX_CESS_BP, splitTax, type PriceMode } from './split';
import { stateName as nameOf } from './states';
import { isZeroRatedWithoutTax, leviesUtgst, placeOfSupply, supplyKind as kindOf, type SupplyKind, type SupplyType, type ZeroRatedMode } from './supply';

/** Bump whenever calculation logic changes. Returned with every result. */
export const ENGINE_VERSION = '1.0.0';

export type DocumentType = 'INVOICE' | 'CREDIT_NOTE' | 'DEBIT_NOTE';
/** How the supply is treated. Anything other than TAXABLE is charged at 0%. */
export type Taxability = 'TAXABLE' | 'NIL_RATED' | 'EXEMPT' | 'NON_GST';

export interface LineInput {
  documentType: DocumentType;
  supplyType: SupplyType;
  supplierGstin: string;
  /** State the goods physically leave from (warehouse). Goods only; used for a warning. */
  shipFromState?: string | null;
  customerGstin?: string | null;
  /** State where goods are delivered / movement terminates. */
  shipToState?: string | null;
  /** Billing address state (services to unregistered persons). */
  billToState?: string | null;
  /** s.10(1)(b) IGST Act: goods delivered to a third party on the registered buyer's direction. */
  billToShipTo?: boolean;
  zeroRated?: ZeroRatedMode;
  /** GST rate in basis points (1800 = 18%). You decide the rate; this library has no rate table. */
  rateBp: BasisPoints;
  /** Ad-valorem compensation cess in basis points. Default 0. */
  cessBp?: BasisPoints;
  /** Default `'TAXABLE'`. NIL_RATED / EXEMPT / NON_GST lines carry no tax whatever the rate. */
  taxability?: Taxability;
  /** Optional HSN/SAC code; format-checked only (2–8 digits). */
  hsn?: string;
  quantity: number;
  /** Per-unit price in paise. Inclusive or exclusive of tax per `priceMode`. */
  unitPrice: Paise;
  /** Total line discount in paise, same inclusivity as unitPrice. */
  discount?: Paise;
  /** Shipping charged to the customer. Composite supply: taxed at the principal supply's rate. */
  shipping?: Paise;
  priceMode: PriceMode;
}

export interface Issue {
  code: string;
  message: string;
}

/**
 * One step of the working, for reviewers. Built from the very values the
 * calculation uses, so the working can never disagree with the result.
 */
export interface TraceStep {
  key: 'inputs' | 'customer' | 'pos' | 'rate' | 'supply' | 'value' | 'taxable' | 'tax' | 'total';
  title: string;
  lines: string[];
  /** The step's outcome in one phrase. */
  result: string;
}

export interface LineResult {
  ok: true;
  engineVersion: string;
  customerType: 'B2B' | 'B2C';
  customerGstin: string | null;
  placeOfSupply: string;
  supplyKind: SupplyKind;
  taxability: Taxability;
  /** GST rate actually applied (0 for non-taxable or LUT zero-rated lines). */
  rateBp: BasisPoints;
  /** Cess rate actually applied. */
  cessBp: BasisPoints;
  /** Signed: negative for credit notes. */
  taxableValue: Paise;
  cgst: Paise;
  sgst: Paise;
  utgst: Paise;
  igst: Paise;
  cess: Paise;
  totalTax: Paise;
  lineTotal: Paise;
  explanation: string[];
  steps: TraceStep[];
  warnings: Issue[];
}

export interface LineFailure {
  ok: false;
  engineVersion: string;
  errors: Issue[];
  warnings: Issue[];
  explanation: string[];
  steps: TraceStep[];
}

const rs = (paise: number) => rupees(Math.round(paise));
/** An unrounded intermediate n/d paise, shown to 4 decimals of a rupee. */
const exact = (n: number, d: number) => `₹${(n / d / 100).toFixed(4)}`;
const pct = (bp: number) => `${bp / 100}%`;
const stateName = (code: string) => nameOf(code) ?? '?';
const rateError = (rate: number, label: string, max?: number): string | null => {
  try {
    assertRate(rate, label, max);
    return null;
  } catch (e) {
    return (e as Error).message;
  }
};

/**
 * Calculates GST for one invoice line at the rate you pass. Deterministic: the
 * same input always yields the same output.
 */
export function calculateLine(input: LineInput): LineResult | LineFailure {
  const explanation: string[] = [];
  const warnings: Issue[] = [];
  const errors: Issue[] = [];
  const steps: TraceStep[] = [];
  const step = (key: TraceStep['key'], title: string, result: string, lines: string[]) => steps.push({ key, title, result, lines });
  const fail = (): LineFailure => ({ ok: false, engineVersion: ENGINE_VERSION, errors, warnings, explanation, steps });

  // ---- 1. Validate inputs --------------------------------------------------
  const supplier = validateGstin(input.supplierGstin);
  if (!supplier.valid) errors.push({ code: 'SUPPLIER_GSTIN_INVALID', message: `Supplier GSTIN ${input.supplierGstin} is invalid (${supplier.reason})` });
  if (input.hsn !== undefined && !isValidHsn(input.hsn)) errors.push({ code: 'HSN_INVALID', message: `HSN/SAC "${input.hsn}" is not 2–8 digits` });
  if (!Number.isInteger(input.quantity) || input.quantity <= 0) errors.push({ code: 'QTY_INVALID', message: 'Quantity must be a positive integer' });
  const rErr = rateError(input.rateBp, 'rateBp');
  if (rErr) errors.push({ code: 'RATE_INVALID', message: rErr });
  const cErr = rateError(input.cessBp ?? 0, 'cessBp', MAX_CESS_BP);
  if (cErr) errors.push({ code: 'CESS_INVALID', message: cErr });
  const amounts: [number, string][] = [[input.unitPrice, 'unitPrice'], [input.discount ?? 0, 'discount'], [input.shipping ?? 0, 'shipping']];
  for (const [v, label] of amounts) {
    try {
      assertPaise(v, label);
      if (v < 0) throw new RangeError(`${label} must not be negative`);
    } catch (e) {
      errors.push({ code: 'AMOUNT_INVALID', message: (e as Error).message });
    }
  }
  if (errors.length) {
    step('inputs', 'Check the inputs', 'Rejected', errors.map((e) => e.message));
    return fail();
  }
  const supplierState = supplier.stateCode!;
  step('inputs', 'Check the inputs', 'OK', [
    `Supplier GSTIN ${supplier.normalized}: format and check digit valid → registered in ${supplierState} ${stateName(supplierState)}`,
    `${input.hsn ? `HSN/SAC ${input.hsn} · ` : ''}${input.supplyType === 'GOODS' ? 'goods' : 'services'} · ${input.documentType.replace('_', ' ').toLowerCase()}`,
    `Quantity ${input.quantity} × ${rs(input.unitPrice)} (${input.priceMode === 'INCLUSIVE' ? 'price includes tax' : 'price excludes tax'})${input.discount ? `, discount ${rs(input.discount)}` : ''}${input.shipping ? `, shipping ${rs(input.shipping)}` : ''}`,
  ]);

  if (input.supplyType === 'GOODS' && input.shipFromState && input.shipFromState !== supplierState) {
    warnings.push({
      code: 'SHIP_FROM_STATE_MISMATCH',
      message: `Goods ship from state ${input.shipFromState} but supplier GSTIN is registered in ${supplierState}`,
    });
  }

  // ---- 2. Customer classification -----------------------------------------
  let customerGstin: string | null = null;
  if (input.customerGstin?.trim()) {
    const c = validateGstin(input.customerGstin);
    if (c.valid) customerGstin = c.normalized;
    else warnings.push({ code: 'CUSTOMER_GSTIN_INVALID', message: `Customer GSTIN ${input.customerGstin} failed validation (${c.reason}); treated as B2C` });
  }
  const customerType = customerGstin ? 'B2B' : 'B2C';
  explanation.push(customerGstin ? `B2B: valid customer GSTIN ${customerGstin}` : 'B2C: no valid customer GSTIN');
  step('customer', 'Registered or unregistered customer', customerType, [
    customerGstin
      ? `Customer GSTIN ${customerGstin} is valid → registered (B2B)`
      : input.customerGstin?.trim()
        ? `Customer GSTIN ${input.customerGstin} is NOT valid → treated as unregistered (B2C)`
        : 'No customer GSTIN → unregistered (B2C)',
  ]);

  // ---- 3. Place of supply ---------------------------------------------------
  const zr = input.zeroRated ?? 'NONE';
  const where = placeOfSupply({ ...input, supplierState, customerGstin, zeroRated: zr });
  explanation.push(where.reason);
  if (where.defaulted) warnings.push({ code: 'POS_DEFAULTED', message: 'No recipient address; place of supply defaulted to supplier location' });
  const pos = where.placeOfSupply;
  if (!pos) {
    errors.push({ code: 'POS_UNKNOWN', message: `Cannot determine a valid place of supply (${where.reason})` });
    step('pos', 'Place of supply', 'Unknown', [where.reason, errors[errors.length - 1].message]);
    return fail();
  }
  step('pos', 'Place of supply', `${pos} ${stateName(pos)}`, [where.reason.replace(/^Place of supply [^:]*: /, `${pos} ${stateName(pos)} because: `)]);

  // ---- 4. Rate (supplied by the caller) -------------------------------------
  const taxability = input.taxability ?? 'TAXABLE';
  const noTax = taxability !== 'TAXABLE' || isZeroRatedWithoutTax(zr);
  const rateBp = noTax ? 0 : input.rateBp;
  const cessBp = noTax ? 0 : (input.cessBp ?? 0);
  explanation.push(`Rate ${pct(input.rateBp)}${input.cessBp ? ` + cess ${pct(input.cessBp)}` : ''} (${taxability}), as supplied`);
  const rateLines = [`Rate supplied: GST ${pct(input.rateBp)}${input.cessBp ? `, cess ${pct(input.cessBp)}` : ''}`];
  if (taxability !== 'TAXABLE') rateLines.push(`${taxability.replace('_', ' ')} → tax rate used: 0%`);
  if (isZeroRatedWithoutTax(zr)) {
    explanation.push('Zero-rated under LUT/bond: no IGST charged');
    rateLines.push(`${zr === 'EXPORT_LUT' ? 'Export' : 'SEZ supply'} under LUT/bond → zero-rated, tax rate used: 0%`);
  }
  step('rate', 'GST rate', pct(rateBp), rateLines);

  // ---- 5. Supply kind -------------------------------------------------------
  const supplyKind = kindOf(supplierState, pos, zr);
  explanation.push(
    supplyKind === 'INTRA_STATE'
      ? `Intra-state: supplier state ${supplierState} = POS ${pos}`
      : `Inter-state (${supplyKind}): supplier state ${supplierState}, POS ${pos}`,
  );
  const ut = leviesUtgst(supplierState);
  step('supply', 'Intra-state or inter-state', supplyKind === 'INTRA_STATE' ? (ut ? 'CGST + UTGST' : 'CGST + SGST') : 'IGST', [
    supplyKind === 'INTRA_STATE'
      ? `Supplier state ${supplierState} = place of supply ${pos} → intra-state → ${ut ? `CGST + UTGST (${stateName(supplierState)} is a UT without legislature)` : 'CGST + SGST'}, each at half the rate`
      : supplyKind === 'SEZ'
        ? 'Supply to an SEZ is always inter-state (s.7(5)(b) IGST Act) → IGST'
        : supplyKind === 'EXPORT'
          ? 'Export is inter-state (s.7(5)(a) IGST Act) → IGST'
          : `Supplier state ${supplierState} ≠ place of supply ${pos} → inter-state → IGST at the full rate`,
  ]);

  // ---- 6. Amounts -----------------------------------------------------------
  const gross = input.quantity * input.unitPrice - (input.discount ?? 0) + (input.shipping ?? 0);
  if (!Number.isSafeInteger(gross)) {
    errors.push({ code: 'AMOUNT_INVALID', message: 'Line value is outside the safe integer range' });
    return fail();
  }
  if (gross < 0) {
    errors.push({ code: 'NEGATIVE_VALUE', message: 'Discount exceeds line value' });
    return fail();
  }
  step('value', 'Line value', rs(gross), [
    `${input.quantity} × ${rs(input.unitPrice)} = ${rs(input.quantity * input.unitPrice)}`,
    ...(input.discount ? [`− discount ${rs(input.discount)}`] : []),
    ...(input.shipping ? [`+ shipping ${rs(input.shipping)} (composite supply: taxed at the main item's rate)`] : []),
    `= ${rs(gross)} ${input.priceMode === 'INCLUSIVE' ? '(includes tax)' : '(before tax)'}`,
  ]);

  const t = splitTax({ amount: gross, rateBp, cessBp, priceMode: input.priceMode, interState: supplyKind !== 'INTRA_STATE', unionTerritory: ut });
  const taxable = t.taxableValue;
  const allRate = rateBp + cessBp;
  step('taxable', 'Taxable value', rs(taxable),
    input.priceMode === 'INCLUSIVE'
      ? [`Price includes tax, so back it out: ${rs(gross)} × 100 ÷ (100 + ${allRate / 100}) = ${exact(gross * 10_000, 10_000 + allRate)}`, `Rounded to the paisa (half away from zero) → ${rs(taxable)}`]
      : [`Price excludes tax → taxable value = line value = ${rs(taxable)}`]);
  if (input.priceMode === 'INCLUSIVE') explanation.push(`Tax-inclusive ${rupees(gross)} → taxable ${rupees(taxable)}`);

  const half = rateBp / 200;
  const taxLines: string[] = [];
  if (allRate === 0) taxLines.push('Rate is 0% → no tax');
  else if (rateBp > 0 && supplyKind === 'INTRA_STATE') {
    const st = ut ? 'UTGST' : 'SGST';
    const stateShare = t.sgst + t.utgst;
    taxLines.push(`CGST = ${rs(taxable)} × ${half}% = ${exact(taxable * rateBp, 20_000)} → ${rs(t.cgst)}`);
    if (input.priceMode === 'INCLUSIVE')
      taxLines.push(`Total GST = price − taxable − cess = ${rs(gross)} − ${rs(taxable)} − ${rs(t.cess)} = ${rs(t.cgst + stateShare)}`, `${st} = total GST − CGST = ${rs(t.cgst + stateShare)} − ${rs(t.cgst)} = ${rs(stateShare)} (so the invoice total stays exactly ${rs(gross)}; any 1-paisa rounding lands here)`);
    else taxLines.push(`${st} = ${rs(taxable)} × ${half}% = ${exact(taxable * rateBp, 20_000)} → ${rs(stateShare)}`);
  } else if (rateBp > 0 && input.priceMode === 'INCLUSIVE') {
    taxLines.push(`IGST = price − taxable − cess = ${rs(gross)} − ${rs(taxable)} − ${rs(t.cess)} = ${rs(t.igst)}`, `(check: ${rs(taxable)} × ${rateBp / 100}% = ${exact(taxable * rateBp, 10_000)})`);
  } else if (rateBp > 0) taxLines.push(`IGST = ${rs(taxable)} × ${rateBp / 100}% = ${exact(taxable * rateBp, 10_000)} → ${rs(t.igst)}`);
  if (cessBp > 0) taxLines.push(`Cess = ${rs(taxable)} × ${cessBp / 100}% = ${exact(taxable * cessBp, 10_000)} → ${rs(t.cess)}`);
  if (allRate) taxLines.push('Each tax is rounded to the paisa separately, half away from zero');
  step('tax', 'Tax amounts', rs(t.totalTax), taxLines);

  const sign = input.documentType === 'CREDIT_NOTE' ? -1 : 1;
  const s = (v: number) => (v === 0 ? 0 : sign * v);
  if (sign < 0) explanation.push('Credit note: amounts reduce outward liability');
  step('total', 'Line total', rs(sign * t.total), [
    `${rs(taxable)} taxable + ${rs(t.totalTax)} tax = ${rs(t.total)}`,
    ...(sign < 0 ? ['Credit note → shown as negative: reduces your output tax'] : []),
  ]);

  return {
    ok: true,
    engineVersion: ENGINE_VERSION,
    customerType,
    customerGstin,
    placeOfSupply: pos,
    supplyKind,
    taxability,
    rateBp,
    cessBp,
    taxableValue: s(taxable),
    cgst: s(t.cgst),
    sgst: s(t.sgst),
    utgst: s(t.utgst),
    igst: s(t.igst),
    cess: s(t.cess),
    totalTax: s(t.totalTax),
    lineTotal: s(t.total),
    explanation,
    steps,
    warnings,
  };
}

/** Build a credit-note line for a (partial) return of an original invoice line, at the original rate. */
export function creditNoteFor(original: LineInput, returnedQuantity: number): LineInput {
  if (!Number.isInteger(returnedQuantity) || returnedQuantity <= 0) throw new RangeError('Returned quantity must be a positive integer');
  if (returnedQuantity > original.quantity) throw new RangeError('Returned quantity exceeds invoiced quantity');
  const fraction = (v: number | undefined) => (v ? divRound(v * returnedQuantity, original.quantity) : 0);
  return {
    ...original,
    documentType: 'CREDIT_NOTE',
    quantity: returnedQuantity,
    discount: fraction(original.discount),
    shipping: fraction(original.shipping),
  };
}
