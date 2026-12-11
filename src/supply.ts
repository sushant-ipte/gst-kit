import { FOREIGN_POS, getState, isValidStateCode } from './states';

export type SupplyType = 'GOODS' | 'SERVICES';
export type ZeroRatedMode = 'NONE' | 'EXPORT_WITH_PAYMENT' | 'EXPORT_LUT' | 'SEZ_WITH_PAYMENT' | 'SEZ_LUT';
export type SupplyKind = 'INTRA_STATE' | 'INTER_STATE' | 'EXPORT' | 'SEZ';

export const isExport = (zr: ZeroRatedMode = 'NONE'): boolean => zr === 'EXPORT_LUT' || zr === 'EXPORT_WITH_PAYMENT';
export const isSez = (zr: ZeroRatedMode = 'NONE'): boolean => zr === 'SEZ_LUT' || zr === 'SEZ_WITH_PAYMENT';
/** Zero-rated under a Letter of Undertaking / bond: no tax is charged. */
export const isZeroRatedWithoutTax = (zr: ZeroRatedMode = 'NONE'): boolean => zr === 'EXPORT_LUT' || zr === 'SEZ_LUT';

/**
 * Intra- vs inter-state for a domestic supply: same state code on both sides
 * means intra-state (CGST + SGST/UTGST), otherwise inter-state (IGST).
 * Exports and SEZ supplies are always inter-state (s.7(5) IGST Act).
 */
export function supplyKind(supplierState: string, placeOfSupply: string, zeroRated: ZeroRatedMode = 'NONE'): SupplyKind {
  if (isExport(zeroRated) || placeOfSupply === FOREIGN_POS) return 'EXPORT';
  if (isSez(zeroRated)) return 'SEZ';
  return supplierState === placeOfSupply ? 'INTRA_STATE' : 'INTER_STATE';
}

/** True when the supply attracts IGST rather than CGST + SGST/UTGST. */
export function isInterState(supplierState: string, placeOfSupply: string, zeroRated: ZeroRatedMode = 'NONE'): boolean {
  return supplyKind(supplierState, placeOfSupply, zeroRated) !== 'INTRA_STATE';
}

/** True when an intra-state supply in this state attracts UTGST instead of SGST. */
export function leviesUtgst(stateCode: string): boolean {
  return getState(stateCode)?.ut ?? false;
}

export interface PlaceOfSupplyInput {
  supplyType: SupplyType;
  /** State code of the supplier's registration. */
  supplierState: string;
  /** Normalised, already validated customer GSTIN, or null for an unregistered customer. */
  customerGstin?: string | null;
  /** State where goods are delivered / movement terminates. */
  shipToState?: string | null;
  /** Billing address state (services to unregistered persons). */
  billToState?: string | null;
  /** s.10(1)(b) IGST Act: goods delivered to a third party on the registered buyer's direction. */
  billToShipTo?: boolean;
  zeroRated?: ZeroRatedMode;
}

export interface PlaceOfSupplyResult {
  /** 2-digit state code, {@link FOREIGN_POS} for exports, or null when it cannot be determined. */
  placeOfSupply: string | null;
  /** One sentence explaining the rule applied. */
  reason: string;
  /** True when no recipient address was given and the supplier's state was used. */
  defaulted: boolean;
}

/**
 * Place of supply under the general rules of the IGST Act for goods (s.10) and
 * services (s.12(2)). Special services rules (s.12(3)–(14), s.13) are not
 * modelled; pass the state yourself via `billToState` in those cases.
 */
export function placeOfSupply(input: PlaceOfSupplyInput): PlaceOfSupplyResult {
  let pos: string | null | undefined;
  let reason: string;
  let defaulted = false;
  const buyer = input.customerGstin?.trim() || null;
  if (isExport(input.zeroRated)) {
    pos = FOREIGN_POS;
    reason = 'Place of supply: outside India (export)';
  } else if (input.supplyType === 'GOODS') {
    if (input.billToShipTo && buyer) {
      pos = buyer.slice(0, 2);
      reason = `Place of supply ${pos}: bill-to-ship-to, principal place of business of buyer (s.10(1)(b) IGST Act)`;
    } else {
      pos = input.shipToState;
      reason = `Place of supply ${pos ?? '?'}: where movement of goods terminates (s.10(1)(a) IGST Act)`;
    }
  } else if (buyer) {
    pos = buyer.slice(0, 2);
    reason = `Place of supply ${pos}: location of registered recipient (s.12(2)(a) IGST Act)`;
  } else {
    defaulted = !input.billToState;
    pos = input.billToState || input.supplierState;
    reason = `Place of supply ${pos}: ${defaulted ? 'location of supplier (no recipient address)' : 'recipient address on record'} (s.12(2)(b) IGST Act)`;
  }
  const valid = !!pos && (pos === FOREIGN_POS || isValidStateCode(pos));
  return { placeOfSupply: valid ? pos! : null, reason, defaulted };
}
