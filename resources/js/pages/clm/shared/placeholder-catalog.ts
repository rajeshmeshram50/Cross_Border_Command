export type PhGroup = 'customer' | 'consignee' | 'supplier' | 'product' | 'standard';
export type PhParty = Exclude<PhGroup, 'product' | 'standard'>;
export type PhField = { label: string; token: string; isSignature?: boolean };

const PARTY_FIELDS: { label: string; key: string }[] = [
  { label: 'Name',             key: 'name' },
  { label: 'Code',             key: 'code' },
  { label: 'Company',          key: 'company' },
  { label: 'Contact Person',   key: 'contact_person' },
  { label: 'Phone',            key: 'phone' },
  { label: 'Email',            key: 'email' },
  { label: 'GST',              key: 'gst' },
  { label: 'PAN',              key: 'pan' },
  { label: 'IEC',              key: 'iec' },
  { label: 'Bank Account',     key: 'bank_account' },
  { label: 'Country',          key: 'country' },
  { label: 'State',            key: 'state' },
  { label: 'City',             key: 'city' },
  { label: 'Address',          key: 'address' },
  { label: 'Zip Code',         key: 'zip_code' },
  { label: 'Delivery Address', key: 'delivery_address' },
];

const partyFields = (group: PhParty, nameLabel: string): PhField[] =>
  PARTY_FIELDS.map(f => ({
    label: f.key === 'name' ? `${nameLabel} Name` : f.key === 'code' ? `${nameLabel} Code` : f.label,
    token: `{{${group}.${f.key}}}`,
  }));

/** Case to Case only: {{ns.contact_designation}}, after Contact Person. Its contract saves a signing
    contact per counterparty, and only the CTC renders fill this token (other documents leave it empty). */
export const withContactDesignation = (fields: PhField[]): PhField[] => fields.flatMap(f => {
  const m = /^\{\{(customer|consignee|supplier)\.contact_person\}\}$/.exec(f.token);
  return m ? [f, { label: 'Contact Designation', token: `{{${m[1]}.contact_designation}}` }] : [f];
});

export const PH_FIELDS: Record<PhGroup, PhField[]> = {
  customer:  partyFields('customer', 'Customer'),
  consignee: partyFields('consignee', 'Consignee'),
  supplier:  partyFields('supplier', 'Supplier'),
  product: [
    { label: 'Product Code',        token: '{{product.code}}' },
    { label: 'Product Name',        token: '{{product.name}}' },
    { label: 'Product Segment',     token: '{{product.segment}}' },
    { label: 'Quantity',            token: '{{product.quantity}}' },
    { label: 'HSN/SAC Code',        token: '{{product.hsn_sac}}' },
    { label: 'Product Description', token: '{{product.description}}' },
    { label: 'Haz / Non-Haz',       token: '{{product.haz}}' },
  ],
  standard: [
    { label: 'Signature',    token: '{{signature}}', isSignature: true },
    { label: 'Company Name', token: '{{company_name}}' },
    { label: 'Company No',   token: '{{company_no}}' },
    { label: 'Email',        token: '{{email}}' },
    { label: 'Contact No',   token: '{{contact_no}}' },
    { label: 'Address',      token: '{{address}}' },
  ],
};

const TD_CELL = 'border:1px solid #cbd5e1;padding:6px 10px;';
const TH_CELL = `${TD_CELL}background:#f1f5f9;font-weight:700;text-align:left;`;

export type TableCol = { key: string; label: string; token: string; align?: 'right' };
export type ProductCol = TableCol;
export const PRODUCT_COLUMNS: TableCol[] = [
  { key: 'code',        label: 'Code',        token: '{{product.code}}' },
  { key: 'name',        label: 'Name',        token: '{{product.name}}' },
  { key: 'segment',     label: 'Segment',     token: '{{product.segment}}' },
  { key: 'quantity',    label: 'Quantity',    token: '{{product.quantity}}', align: 'right' },
  { key: 'hsn_sac',     label: 'HSN/SAC',     token: '{{product.hsn_sac}}' },
  { key: 'description', label: 'Description', token: '{{product.description}}' },
  { key: 'haz',         label: 'Haz/Non-Haz', token: '{{product.haz}}' },
];

export const SERVICE_COLUMNS: TableCol[] = [
  { key: 'code',              label: 'Code',              token: '{{service.code}}' },
  { key: 'name',              label: 'Name',              token: '{{service.name}}' },
  { key: 'type',              label: 'Service Type',      token: '{{service.type}}' },
  { key: 'classification',    label: 'Classification',    token: '{{service.classification}}' },
  { key: 'sac',               label: 'SAC',               token: '{{service.sac}}' },
  { key: 'billing_frequency', label: 'Billing Frequency', token: '{{service.billing_frequency}}' },
  { key: 'description',       label: 'Description',       token: '{{service.description}}' },
];

export type TableKind = 'product' | 'service';
export const TABLE_COLUMNS: Record<TableKind, TableCol[]> = { product: PRODUCT_COLUMNS, service: SERVICE_COLUMNS };
export const PRODUCT_TABLE_MARKER = /\{\{\s*product\.sr\s*\}\}/;
export const SERVICE_TABLE_MARKER = /\{\{\s*service\.sr\s*\}\}/;
export const TABLE_MARKER: Record<TableKind, RegExp> = { product: PRODUCT_TABLE_MARKER, service: SERVICE_TABLE_MARKER };

export function buildTableHtml(kind: TableKind, keys: string[]): string {
  const cols = TABLE_COLUMNS[kind].filter(c => keys.includes(c.key));
  const th = (txt: string, right?: boolean) => `<th style="${TH_CELL}${right ? 'text-align:right;' : ''}">${txt}</th>`;
  const td = (content: string, right?: boolean) => `<td style="${TD_CELL}${right ? 'text-align:right;' : ''}">${content}</td>`;
  const head = th('#') + cols.map(c => th(c.label, c.align === 'right')).join('');
  const body = td(`{{${kind}.sr}}`) + cols.map(c => td(c.token, c.align === 'right')).join('');
  return `<table style="width:100%;border-collapse:collapse;margin:10px 0;font-size:13px;">`
    + `<thead><tr>${head}</tr></thead><tbody><tr>${body}</tr></tbody></table>`;
}

export const buildProductTableHtml = (keys: string[]) => buildTableHtml('product', keys);

export function replaceTableHtml(kind: TableKind, documentHtml: string, newTableHtml: string): string | null {
  try {
    const doc  = new DOMParser().parseFromString(`<div id="cbc-root">${documentHtml}</div>`, 'text/html');
    const root = doc.getElementById('cbc-root');
    if (!root) return null;
    const target = Array.from(root.querySelectorAll('table'))
      .find(t => TABLE_MARKER[kind].test(t.innerHTML));
    if (!target) return null;
    const holder = doc.createElement('div');
    holder.innerHTML = newTableHtml;
    const fresh = holder.firstElementChild;
    if (!fresh) return null;
    target.replaceWith(fresh);
    return root.innerHTML;
  } catch {
    return null;
  }
}

export const replaceProductTableHtml = (documentHtml: string, newTableHtml: string) => replaceTableHtml('product', documentHtml, newTableHtml);

export function columnsInTable(kind: TableKind, documentHtml: string): string[] | null {
  if (!TABLE_MARKER[kind].test(documentHtml)) return null;
  const found = TABLE_COLUMNS[kind]
    .filter(c => new RegExp(`\\{\\{\\s*${kind}\\.${c.key}\\s*\\}\\}`).test(documentHtml))
    .map(c => c.key);
  return found.length ? found : null;
}

export const columnsInExistingTable = (documentHtml: string) => columnsInTable('product', documentHtml);

export type PhAccess = Record<PhParty | TableKind, boolean> & { party: string };

const GOODS_SUPPLIERS = new Set(['Supplier-Material / Goods', 'Supplier-FFD / Transporter']);

export function placeholderAccess(parties: Iterable<string>): PhAccess {
  const list = [...parties];
  const supplierList = list.filter(p => p.toLowerCase().startsWith('supplier'));
  const suppliers = supplierList.length;
  const customer = list.includes('Buyer');
  const consignee = list.includes('Consignee');
  const party = suppliers
    ? `${suppliers} supplier ${suppliers === 1 ? 'category' : 'categories'}`
    : customer && consignee ? 'Customer & Consignee' : customer ? 'Customer' : consignee ? 'Consignee' : '';
  const product = !suppliers || supplierList.some(p => GOODS_SUPPLIERS.has(p));
  const service = supplierList.some(p => !GOODS_SUPPLIERS.has(p));
  return { customer, consignee, supplier: suppliers > 0, product, service, party };
}

export const allowedPartiesOf = (a: PhAccess): string[] | undefined => {
  const out = (['customer', 'consignee', 'supplier'] as PhParty[]).filter(k => a[k]);
  return out.length ? out : undefined;
};

export function tokensIn(html: string): Set<string> {
  const out = new Set<string>();
  const re = /\{\{\s*([\w.]+)\s*\}\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) out.add(`{{${m[1]}}}`);
  return out;
}
