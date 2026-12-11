/**
 * GST state / UT codes as used in the first two digits of a GSTIN and in the
 * place-of-supply field of a tax invoice.
 *
 * `ut: true` marks Union Territories WITHOUT a legislature: intra-territory
 * supplies there attract CGST + UTGST instead of CGST + SGST. Delhi, Puducherry
 * and Jammu & Kashmir have legislatures and therefore levy SGST.
 */
export interface StateInfo {
  code: string;
  name: string;
  ut: boolean;
}

const STATES: readonly StateInfo[] = Object.freeze([
  { code: '01', name: 'Jammu and Kashmir', ut: false },
  { code: '02', name: 'Himachal Pradesh', ut: false },
  { code: '03', name: 'Punjab', ut: false },
  { code: '04', name: 'Chandigarh', ut: true },
  { code: '05', name: 'Uttarakhand', ut: false },
  { code: '06', name: 'Haryana', ut: false },
  { code: '07', name: 'Delhi', ut: false },
  { code: '08', name: 'Rajasthan', ut: false },
  { code: '09', name: 'Uttar Pradesh', ut: false },
  { code: '10', name: 'Bihar', ut: false },
  { code: '11', name: 'Sikkim', ut: false },
  { code: '12', name: 'Arunachal Pradesh', ut: false },
  { code: '13', name: 'Nagaland', ut: false },
  { code: '14', name: 'Manipur', ut: false },
  { code: '15', name: 'Mizoram', ut: false },
  { code: '16', name: 'Tripura', ut: false },
  { code: '17', name: 'Meghalaya', ut: false },
  { code: '18', name: 'Assam', ut: false },
  { code: '19', name: 'West Bengal', ut: false },
  { code: '20', name: 'Jharkhand', ut: false },
  { code: '21', name: 'Odisha', ut: false },
  { code: '22', name: 'Chhattisgarh', ut: false },
  { code: '23', name: 'Madhya Pradesh', ut: false },
  { code: '24', name: 'Gujarat', ut: false },
  { code: '26', name: 'Dadra and Nagar Haveli and Daman and Diu', ut: true },
  { code: '27', name: 'Maharashtra', ut: false },
  { code: '29', name: 'Karnataka', ut: false },
  { code: '30', name: 'Goa', ut: false },
  { code: '31', name: 'Lakshadweep', ut: true },
  { code: '32', name: 'Kerala', ut: false },
  { code: '33', name: 'Tamil Nadu', ut: false },
  { code: '34', name: 'Puducherry', ut: false },
  { code: '35', name: 'Andaman and Nicobar Islands', ut: true },
  { code: '36', name: 'Telangana', ut: false },
  { code: '37', name: 'Andhra Pradesh', ut: false },
  { code: '38', name: 'Ladakh', ut: true },
  { code: '97', name: 'Other Territory', ut: true },
].map((s) => Object.freeze(s)));

/** Pseudo place-of-supply for supplies to a place outside India (exports). */
export const FOREIGN_POS = '96';

const BY_CODE = new Map(STATES.map((s) => [s.code, s]));

/** Look up a state / UT by its 2-digit code. */
export function getState(code: string): StateInfo | undefined {
  return BY_CODE.get(code);
}

/** True for a code that a GSTIN or a domestic place of supply may carry. */
export function isValidStateCode(code: string): boolean {
  return BY_CODE.has(code);
}

/** Every state / UT, in code order. */
export function allStates(): readonly StateInfo[] {
  return STATES;
}

/** Display name for a code; `'Outside India'` for {@link FOREIGN_POS}, `undefined` if unknown. */
export function stateName(code: string): string | undefined {
  return code === FOREIGN_POS ? 'Outside India' : BY_CODE.get(code)?.name;
}
