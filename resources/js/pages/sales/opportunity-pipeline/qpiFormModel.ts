export type BasicFormState = {
  docType: string; opportunity: string; opportunityDate: string;
  customer: string; consignee: string; bankName: string;
  currency: string; exchangeRate: string; incoTerm: string;
  portOfLoading: string; portOfDischarge: string; finalDestination: string;
  originCountry: string;
  stateCode: string;
  dispatchFrom: string;
  deliverTo: string;
  customerGstNo: string;

  oppId: number | null;
  customerId: number | null;
  consigneeId: number | null;
  bankAccountId: number | null;
};

export const EMPTY_BASIC: BasicFormState = {
  docType:         'International',
  opportunity:     '',
  opportunityDate: '',
  customer:        '',
  consignee:       '',
  bankName:        '',
  currency:        '',
  exchangeRate:    '',
  incoTerm:        '',
  portOfLoading:   '',
  portOfDischarge: '',
  finalDestination:'',
  originCountry:   '',
  stateCode:       '',
  dispatchFrom:    '',
  deliverTo:       '',
  customerGstNo:   '',
  oppId:           null,
  customerId:      null,
  consigneeId:     null,
  bankAccountId:   null,
};

export function seedBasicFromOpp(o: QpiInitialOpp): BasicFormState {
  const custLabel = o.customerCode && o.customerLabel
    ? `${o.customerCode} – ${o.customerLabel}`
    : (o.customerLabel ?? '');
  const consLabel = o.consigneeCode && o.consigneeLabel
    ? `${o.consigneeCode} – ${o.consigneeLabel}`
    : (o.consigneeLabel ?? '');
  return {
    ...EMPTY_BASIC,
    opportunity:     o.customerLabel ? `${o.oppCode} – ${o.customerLabel}` : o.oppCode,
    opportunityDate: o.oppDate ?? '',
    customer:        custLabel,
    customerId:      o.customerId ?? null,
    consignee:       consLabel,
    consigneeId:     o.consigneeId ?? null,
    oppId:           o.oppId,
  };
}

export type ProductRow = {
  id: number;
  productId: number | null;
  hsn: string | null;
  name: string;
  qty: number;
  rate: number;
  taxPct: number;
};

export type RemovedProduct = { row: ProductRow; at: number };

export type Charges = { shipping: number; packaging: number; other: number };
export const NO_CHARGES: Charges = { shipping: 0, packaging: 0, other: 0 };
export const CHARGE_FIELDS: { key: keyof Charges; label: string }[] = [
  { key: 'shipping', label: 'Shipping Charges' },
  { key: 'packaging', label: 'Packaging Charges' },
  { key: 'other', label: 'Other Charges' },
];
export const chargesTotal = (c: Charges) => (Number(c.shipping) || 0) + (Number(c.packaging) || 0) + (Number(c.other) || 0);

export function calcRow(p: ProductRow) {
  const sub = p.qty * p.rate;
  const taxUnit = p.rate * (p.taxPct / 100);
  const taxAmt = taxUnit * p.qty;
  const rateWithTax = p.rate * (1 + p.taxPct / 100);
  const amount = sub + taxAmt;
  return { sub, taxUnit, taxAmt, rateWithTax, amount };
}


const stateCodeOf = (label: string): string => {
  const v = (label || '').trim();
  if (!v) return '';
  const head = v.split(' – ')[0]?.trim() ?? '';
  return /^\d{1,2}$/.test(head) ? head : '';
};
const normStateCode = (code: string): string => {
  const t = (code || '').trim();
  return /^\d+$/.test(t) ? String(Number(t)) : '';
};
export const DEFAULT_HOME_STATE_CODE = '27';

export const TERMS_MAX_LEN = 8000;
export const QTY_RATE_MAX = 9999999999.9999;
export const AMOUNT_MAX = 999999999999.99;
export const TAX_PCT_MAX = 100;
export const TERMS_LIMIT_MSG = `Limit is ${TERMS_MAX_LEN} characters. Add more against the segment in the T&C master.`;

export const isIntraState = (stateCodeLabel: string, homeStateCode: string): boolean => {
  const party = normStateCode(stateCodeOf(stateCodeLabel));
  const home  = normStateCode(homeStateCode) || DEFAULT_HOME_STATE_CODE;
  if (!party) return true;
  return party === home;
};

type TaxSplit = {
  cgstP: number; sgstP: number; igstP: number;
  cgstA: number; sgstA: number; igstA: number;
  cgstAU: number; sgstAU: number; igstAU: number;
};
export function splitTax(p: ProductRow, intra: boolean): TaxSplit {
  const base = p.qty * p.rate;
  const gst = p.taxPct;
  const cgstP = intra ? gst / 2 : 0;
  const sgstP = intra ? gst / 2 : 0;
  const igstP = intra ? 0 : gst;
  return {
    cgstP, sgstP, igstP,
    cgstA: base * cgstP / 100,
    sgstA: base * sgstP / 100,
    igstA: base * igstP / 100,
    cgstAU: p.rate * cgstP / 100,
    sgstAU: p.rate * sgstP / 100,
    igstAU: p.rate * igstP / 100,
  };
}

export type QpiInitialOpp = {
  oppId:            number;
  oppCode:          string;
  oppDate?:         string;
  customerLabel?:   string;
  customerCode?:    string;
  customerId?:      number | null;
  consigneeLabel?:  string;
  consigneeCode?:   string;
  consigneeId?:     number | null;
};
