import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import './product-view.css';
import { useNavigate, useParams } from 'react-router-dom';
import api from '../../../../api';
import { resolveFileUrl } from '../../../../utils/resolveFileUrl';
import { useToast } from '../../../../contexts/ToastContext';
import { useAuth } from '../../../../contexts/AuthContext';
import Tooltip from '../../../../components/ui/Tooltip';
import AddProductModal from './AddProductModal';
import { readProductMasterBundle, writeProductMasterBundle } from './productBundleCache';


type AnyRec = Record<string, unknown>;

function formatProductCode(raw: string): string {
  const m = raw.match(/^(.*?)(\d+)\s*$/);
  if (!m) return raw;
  const prefix = m[1] || 'P-';
  return `${prefix}${m[2].padStart(3, '0')}`;
}

export type ProductDto = {
  id: number;
  product_code: string;
  name: string;
  generic_name: string | null;
  description: string | null;
  brand: string | null;
  haz_type: string | null;
  confidential_info: string | null;
  cold_chain?: boolean | null;
  cold_chain_temp_min?: string | number | null;
  cold_chain_temp_max?: string | number | null;
  primary_image: string | null;
  primary_image_url: string | null;
  secondary_images: string[] | null;
  secondary_images_url: string[] | null;
  base_price: string | number | null;
  gst_amount: string | number | null;
  total_price: string | number | null;
  mark_bottom: string | null;
  net_weight: string | number | null;
  gross_weight: string | number | null;
  length_cm: string | number | null;
  width_cm: string | number | null;
  height_cm: string | number | null;
  batch_no: string | null;
  serial_no: string | null;
  cat_no: string | null;
  lot_no: string | null;
  status: string;
  step_completed: number;
  segment: AnyRec | null;
  haz_class: AnyRec | null;
  uom: AnyRec | null;
  hsn: AnyRec | null;
  condition: AnyRec | null;
  packaging_material: AnyRec | null;
  gst_percentage: AnyRec | null;
  qc_records: AnyRec[];
  vendor_maps: AnyRec[];
  created_at?: string | null;
  updated_at?: string | null;
};

// ── icons (stroke = currentColor) ───────────────────────────────────────────
const svg = (d: ReactNode, size = 15, w = 2.2) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>
);
const I = {
  tag: (s = 15) => svg(<><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" /><line x1="7" y1="7" x2="7.01" y2="7" /></>, s),
  edit: () => svg(<><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" /></>, 13),
  userPlus: (s = 13) => svg(<><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><line x1="19" y1="8" x2="19" y2="14" /><line x1="22" y1="11" x2="16" y2="11" /></>, s),
  x: () => svg(<><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></>, 15, 2.6),
  box: (s = 15) => svg(<><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" /><polyline points="3.27 6.96 12 12.01 20.73 6.96" /><line x1="12" y1="22.08" x2="12" y2="12" /></>, s),
  chart: () => svg(<><path d="M3 3v18h18" /><path d="M7 15l4-4 3 3 5-6" /></>),
  chevL: (s = 14) => svg(<polyline points="15 18 9 12 15 6" />, s, 2.6),
  chevR: (s = 14) => svg(<polyline points="9 18 15 12 9 6" />, s, 2.6),
  hash: () => svg(<><line x1="4" y1="9" x2="20" y2="9" /><line x1="4" y1="15" x2="20" y2="15" /><line x1="10" y1="3" x2="8" y2="21" /><line x1="16" y1="3" x2="14" y2="21" /></>, 13),
  shield: () => svg(<><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /><polyline points="9 12 11 14 15 10" /></>, 13),
  alert: () => svg(<><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" /><line x1="12" y1="9" x2="12" y2="13" /><line x1="12" y1="17" x2="12.01" y2="17" /></>, 13),
  snow: () => svg(<><line x1="12" y1="2" x2="12" y2="22" /><line x1="4.93" y1="4.93" x2="19.07" y2="19.07" /><line x1="2" y1="12" x2="22" y2="12" /><line x1="4.93" y1="19.07" x2="19.07" y2="4.93" /></>, 13),
  hex: () => svg(<path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />, 13),
  cart: (s = 15) => svg(<><circle cx="9" cy="21" r="1.4" /><circle cx="19" cy="21" r="1.4" /><path d="M2.5 3h2.2l2.6 12.6a1.6 1.6 0 0 0 1.6 1.3h8.7a1.6 1.6 0 0 0 1.6-1.25l1.6-7.55H6" /></>, s),
  heart: () => svg(<path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />),
  userCheck: () => svg(<><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><polyline points="16 11 18 13 22 9" /></>, 12),
  file: () => svg(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="16" y1="13" x2="8" y2="13" /><line x1="16" y1="17" x2="8" y2="17" /></>, 14),
  users: () => svg(<><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></>, 14),
  lines: () => svg(<><line x1="21" y1="6" x2="3" y2="6" /><line x1="21" y1="12" x2="3" y2="12" /><line x1="15" y1="18" x2="3" y2="18" /></>, 12, 2.4),
  lock: () => svg(<><rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></>, 12),
  wrench: () => svg(<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />, 12),
};

type MainTab = 'details' | 'inventory' | 'purchase' | 'sold' | 'suppliers';
type SubTab = 'desc' | 'conf' | 'make';
const MAIN_TABS: { k: MainTab; label: string; ico: ReactNode }[] = [
  { k: 'details', label: 'Product Details', ico: I.file() },
  { k: 'inventory', label: 'Inventory Details', ico: I.box(14) },
  { k: 'purchase', label: 'Purchase History', ico: I.cart(14) },
  { k: 'sold', label: 'Sold History', ico: I.tag(14) },
  { k: 'suppliers', label: 'Product Suppliers', ico: I.users() },
];
const SUB_TABS: { k: SubTab; label: string; title: string; ico: ReactNode }[] = [
  { k: 'desc', label: 'Product Description', title: 'Product Printable Description', ico: I.lines() },
  { k: 'conf', label: 'Confidential Info', title: 'Confidential Info', ico: I.lock() },
  { k: 'make', label: 'Make / Brand / Specifications', title: 'Make / Brand / Specifications', ico: I.wrench() },
];

// ── Product Suppliers tab (reference pvi-sec / pvs table) ──
type VendorLoc = { state: string; country: string; city: string; category: string };
type BundleVendor = { id: number | string; state?: string | null; country?: string | null; city?: string | null; supplier_category?: string | null };

// Supplier category badge (reference po-supcat) — same categories and labels as
// the Supplier list (vendors.supplier_category).
const SUP_CAT: Record<string, { label: string; cls: string; ico: ReactNode }> = {
  star: { label: 'Star Supplier', cls: 'is-star', ico: svg(<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />, 9, 2.4) },
  general: { label: 'General Supplier', cls: 'is-reg', ico: svg(<polyline points="20 6 9 17 4 12" />, 9, 3) },
  high_risk: { label: 'High Risk Supplier', cls: 'is-high', ico: svg(<><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" /><line x1="12" y1="9" x2="12" y2="13" /></>, 9, 2.4) },
  blacklisted: { label: 'Blacklisted Supplier', cls: 'is-black', ico: svg(<><circle cx="12" cy="12" r="10" /><line x1="4.93" y1="4.93" x2="19.07" y2="19.07" /></>, 9, 2.4) },
};
const inr = (v: unknown) => `₹${Number(v ?? 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmtSupCode = (raw: string) => {
  const m = raw.match(/^(.*?)(\d+)\s*$/);
  return m ? `${m[1] || 'S-'}${m[2].padStart(3, '0')}` : raw;
};
const IcoPhone = () => svg(<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />, 11);
const IcoMail = () => svg(<><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z" /><polyline points="22,6 12,13 2,6" /></>, 11);
const IcoFlagSm = () => svg(<><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" /><line x1="4" y1="22" x2="4" y2="15" /></>, 11);
const IcoGlobeSm = () => svg(<><circle cx="12" cy="12" r="9" /><line x1="3" y1="12" x2="21" y2="12" /><path d="M12 3a15 15 0 0 1 0 18 15 15 0 0 1 0-18z" /></>, 11);

function SuppliersTab(props: { maps: AnyRec[]; canMap: boolean; onMap: () => void }) {
  const { maps } = props;
  const [loc, setLoc] = useState<Record<string, VendorLoc>>({});
  // State / country live on the supplier, not the mapping: read them from the
  // cached product master bundle (fetched once if the cache is cold).
  useEffect(() => {
    if (!maps.length) return;
    let alive = true;
    const apply = (rows?: BundleVendor[] | null) => {
      if (!alive || !rows) return;
      const m: Record<string, VendorLoc> = {};
      rows.forEach(r => { m[String(r.id)] = { state: r.state ?? '', country: r.country ?? '', city: r.city ?? '', category: String(r.supplier_category ?? '').toLowerCase() }; });
      setLoc(m);
    };
    const cached = readProductMasterBundle<{ vendors?: BundleVendor[] }>();
    if (cached?.vendors) apply(cached.vendors);
    else api.get<{ vendors?: BundleVendor[] }>('/products/master-bundle').then(r => { writeProductMasterBundle(r.data); apply(r.data?.vendors); }).catch(() => {});
    return () => { alive = false; };
  }, [maps.length]);

  return (
    <div className="pvx-sup">
      <section className="pvx-sec">
        <div className="pvx-sec__hd">
          <span className="pvx-sec__ico">{I.userPlus(15)}</span>
          <div className="pvx-sec__t">
            <b>Mapped Product Suppliers <span className="pvx-badge">{maps.length}</span></b>
            <small>Suppliers who can supply this product, with price &amp; GST.</small>
          </div>
          {props.canMap && (
            <button type="button" className="pvx-sec__add" onClick={props.onMap}>
              {svg(<><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></>, 13, 2.6)}Map Supplier
            </button>
          )}
        </div>
        {maps.length === 0 ? (
          <div className="pvx-sup-empty">
            <span className="pvx-sup-empty__ico">{I.userPlus(22)}</span>
            <b>No suppliers mapped yet</b>
            <small>Use <em>Map Supplier</em> to link a Domestic supplier (price with GST) or an International supplier (price in its currency).</small>
          </div>
        ) : (
          <div className="pvx-tblwrap">
            <table className="pvx-tbl">
              <thead>
                <tr>
                  <th>Sr. No</th><th>Supplier</th><th>Supplier<br />Origin</th><th className="l">Location</th><th className="l">Contact Person</th>
                  <th>Price</th><th>GST (%)</th><th>GST<br />Value</th><th>Total<br />Cost</th><th>PO&apos;s<br />Raised</th><th>Last PO /<br />Price</th>
                </tr>
              </thead>
              <tbody>
                {maps.map((v, i) => {
                  const intl = v.origin === 'international';
                  const code = String((v.vendor as AnyRec | null)?.vendor_code ?? v.vendor_code ?? '');
                  const l = loc[String(v.vendor_id ?? '')];
                  const place = l ? (intl ? (l.city || l.country) : l.state) : '';
                  const country = l ? (intl ? (l.city ? l.country : '') : (l.country || 'India')) : '';
                  const cur = intl ? String(v.currency_code ?? '') : '';
                  const amt = (x: unknown) => (intl ? `${cur} ${Number(x ?? 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : inr(x));
                  return (
                    <tr key={String(v.id)}>
                      <td><span className="pvx-sr">{i + 1}</span></td>
                      <td>
                        <div className="pvx-psup">
                          {(() => {
                            const nm = String(v.vendor_name || '—');
                            return nm.length > 25
                              ? <Tooltip label={nm}><b>{`${nm.slice(0, 25)}…`}</b></Tooltip>
                              : <b>{nm}</b>;
                          })()}
                          {code && <small>{fmtSupCode(code)}</small>}
                          {(() => {
                            // Category comes from the mapping's supplier (when the API sends it) or the supplier bundle.
                            const key = String((v.vendor as AnyRec | null)?.supplier_category ?? l?.category ?? '').toLowerCase();
                            const cat = SUP_CAT[key];
                            return cat ? <span className={`pvx-supcat ${cat.cls}`}>{cat.ico}{cat.label}</span> : null;
                          })()}
                        </div>
                      </td>
                      <td>
                        <span className={`pvx-org${intl ? ' is-intl' : ''}`}>{intl ? <IcoGlobeSm /> : <IcoFlagSm />}{intl ? 'International' : 'Domestic'}</span>
                      </td>
                      <td className="l">
                        <div className="pvx-loc">
                          <div className="pvx-loc__c">{place ? <><b>{place}</b>{country ? `, ${country}` : ''}</> : <b>—</b>}</div>
                          {intl && <div className="pvx-loc__g"><em>GST not applicable</em></div>}
                        </div>
                      </td>
                      <td className="l">
                        <div className="pvx-ct">
                          <b>{String(v.contact_person || '—')}</b>
                          {v.contact_no ? <span><IcoPhone />{String(v.contact_no)}</span> : null}
                          {v.email ? <span><IcoMail /><a href={`mailto:${String(v.email)}`} title={String(v.email)}>{String(v.email)}</a></span> : null}
                        </div>
                      </td>
                      <td><span className="pvx-amt">{amt(v.purchase_price)}</span></td>
                      <td>{intl ? <span className="pvx-nogst">No GST</span> : <span className="pvx-gst">{String(Number(Number(v.gst_percentage ?? 0).toFixed(2)))}%</span>}</td>
                      <td><span className="pvx-amt">{intl ? '—' : inr(v.gst_amount)}</span></td>
                      <td><span className="pvx-amt is-tot">{amt(v.total_amount)}</span></td>
                      <td><span className="pvx-dash">—</span></td>
                      <td><span className="pvx-dash">—</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

// ── Inventory / Purchase / Sold History: frozen until those modules feed data
//    (reference pvsd "not sold yet" card, reused with each tab's own flow). ──
const FLOW_ARROW = svg(<><line x1="5" y1="12" x2="19" y2="12" /><polyline points="13 6 19 12 13 18" /></>, 14);
const FROZEN: Record<'inventory' | 'purchase' | 'sold', {
  ico: ReactNode; title: string; text: (ref: ReactNode) => ReactNode; chips: (uom: string) => string[];
  steps: { ico: ReactNode; t: string; s: string }[];
}> = {
  inventory: {
    ico: I.box(30),
    title: 'No stock in inventory yet',
    text: ref => <>No stock has been received or put away for {ref}. Once goods are received, stock will appear here by warehouse, zone, rack and shelf.</>,
    chips: uom => [`0 ${uom} Received`, `0 ${uom} Available`, '0 Locations'],
    steps: [
      { ico: svg(<><polyline points="22 12 16 12 14 15 10 15 8 12 2 12" /><path d="M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" /></>, 14), t: 'GRN Received', s: 'Goods received from supplier' },
      { ico: svg(<><rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" /><rect x="14" y="14" width="7" height="7" /><rect x="3" y="14" width="7" height="7" /></>, 14), t: 'Putaway', s: 'Stored in a rack and shelf' },
      { ico: I.box(14), t: 'Available Stock', s: 'Ready to issue' },
    ],
  },
  purchase: {
    ico: I.cart(30),
    title: 'This product is not purchased yet',
    text: ref => <>No purchase order, GRN or inspection has been recorded for {ref}. Once it is purchased, every PO will appear here with supplier, quantity, price and GRN details.</>,
    chips: uom => ['0 Purchase Orders', '0 GRNs', `0 ${uom} Received`],
    steps: [
      { ico: I.file(), t: 'Purchase Order', s: 'Order raised to supplier' },
      { ico: svg(<><polyline points="22 12 16 12 14 15 10 15 8 12 2 12" /><path d="M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" /></>, 14), t: 'GRN', s: 'Goods received & checked' },
      { ico: svg(<><rect x="2" y="5" width="20" height="14" rx="2" /><line x1="2" y1="10" x2="22" y2="10" /></>, 14), t: 'Supplier Invoice', s: 'Billed by the supplier' },
    ],
  },
  sold: {
    ico: I.tag(30),
    title: 'This product is not sold yet',
    text: ref => <>No sales order, invoice or dispatch has been recorded for {ref}. Once it is sold, every sale will appear here with customer, quantity, price and invoice details.</>,
    chips: uom => ['0 Sales Orders', '0 Invoices', `0 ${uom} Dispatched`],
    steps: [
      { ico: I.file(), t: 'Sales Order', s: 'Customer order raised' },
      { ico: svg(<><rect x="1" y="3" width="15" height="13" /><polygon points="16 8 20 8 23 11 23 16 16 16 16 8" /><circle cx="5.5" cy="18.5" r="2.5" /><circle cx="18.5" cy="18.5" r="2.5" /></>, 14), t: 'Dispatch', s: 'Stock issued from warehouse' },
      { ico: svg(<><rect x="2" y="5" width="20" height="14" rx="2" /><line x1="2" y1="10" x2="22" y2="10" /></>, 14), t: 'Sales Invoice', s: 'Billed to the customer' },
    ],
  },
};

function FrozenTab({ kind, code, name, uom }: { kind: keyof typeof FROZEN; code: string; name: string; uom: string }) {
  const f = FROZEN[kind];
  return (
    <div className="pvx-frz">
      <div className="pvx-frz__card">
        <div className="pvx-frz__art">
          <span className="pvx-frz__ring pvx-frz__ring--1" /><span className="pvx-frz__ring pvx-frz__ring--2" />
          <span className="pvx-frz__ico">{f.ico}</span>
          <span className="pvx-frz__badge">{svg(<><circle cx="12" cy="12" r="9" /><line x1="8" y1="12" x2="16" y2="12" /></>, 12)}</span>
        </div>
        <h3>{f.title}</h3>
        <p>{f.text(<b>{code} · {name}</b>)}</p>
        <div className="pvx-frz__chips">{f.chips(uom).map(c => <span key={c}><i />{c}</span>)}</div>
        <div className="pvx-frz__flow">
          {f.steps.map((st, i) => (
            <div key={st.t} className="pvx-frz__stepwrap">
              {i > 0 && <span className="pvx-frz__arrow">{FLOW_ARROW}</span>}
              <div className="pvx-frz__step"><span className="pvx-frz__step-ico">{st.ico}</span><b>{st.t}</b><small>{st.s}</small></div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

const Empty = ({ ico, title }: { ico: ReactNode; title: string }) => (
  <div className="pvx-empty">
    <span className="pvx-empty__ico">{ico}</span>
    <b>{title}</b>
    <small>Content will appear here</small>
  </div>
);

export default function ProductView(props: { productId?: number; onClose?: () => void; preview?: ProductDto; readOnly?: boolean } = {}) {
  const params = useParams<{ id: string }>();
  const id = props.productId != null ? String(props.productId) : params.id;
  const navigate = useNavigate();
  const goBack = () => { if (props.onClose) props.onClose(); else navigate('/products'); };
  const toast = useToast();
  const { user } = useAuth();
  const dept = (user?.department || '').trim().toLowerCase();
  const isSalesDept    = dept === 'sales';
  const isPurchaseDept = dept === 'purchase';

  const [product, setProduct] = useState<ProductDto | null>(props.preview ?? null);
  const [loading, setLoading] = useState(!props.preview);
  const [tab, setTab] = useState<MainTab>('details');
  const [sub, setSub] = useState<SubTab>('desc');
  const [leftOpen, setLeftOpen] = useState(true);
  const [activeImg, setActiveImg] = useState(0);
  const [editOpen, setEditOpen] = useState(false);
  const [qty, setQty] = useState(1);
  const [supplierOnly, setSupplierOnly] = useState(false);

  const load = useCallback(async (silent = false) => {
    if (!id || props.preview) return;
    if (!silent) setLoading(true);
    try {
      const res = await api.get<ProductDto>(`/products/${id}`);
      setProduct(res.data);
      setActiveImg(0);
    } catch {
      toast.error('Not Found', 'Product not available');
      goBack();
    } finally {
      if (!silent) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, props.preview]);

  useEffect(() => { void load(); }, [load]);

  const images = useMemo(() => {
    if (!product) return [] as string[];
    const list: (string | null | undefined)[] = [
      product.primary_image_url ?? product.primary_image,
      ...((product.secondary_images_url ?? product.secondary_images ?? []) as string[]),
    ];
    return list
      .map(p => (typeof p === 'string' && p.startsWith('blob:') ? '' : p))
      .map(p => (p ? resolveFileUrl(p) : ''))
      .filter((s): s is string => Boolean(s));
  }, [product]);

  const go = (i: number) => setActiveImg(images.length ? (i + images.length) % images.length : 0);

  // Auto-slide: next image every 5 s, looping. The timer restarts on every change (so a manual
  // arrow / thumbnail click gets a fresh 5 s), pauses while the pointer is on the main image and
  // skips while the browser tab is hidden.
  const [galHover, setGalHover] = useState(false);
  useEffect(() => {
    if (images.length < 2 || galHover) return;
    const t = window.setInterval(() => {
      if (document.visibilityState === 'visible') setActiveImg(i => (i + 1) % images.length);
    }, 5000);
    return () => window.clearInterval(t);
  }, [activeImg, images.length, galHover]);

  if (loading) {
    return (
      <div className="pvx-root" aria-busy="true" aria-live="polite">
        <div className="pvx-strip"><span className="pvx-shim" style={{ width: 38, height: 38, borderRadius: 12 }} /><span className="pvx-shim" style={{ width: 320, height: 14 }} /></div>
        <div className="pvx-main">
          <section className="pvx-col pvx-col--left">
            <div className="pvx-col__hd"><span className="pvx-shim" style={{ width: 34, height: 34, borderRadius: 10 }} /><span className="pvx-shim" style={{ width: 150, height: 12 }} /></div>
            <div className="pvx-col__body pvx-col__body--l">
              <span className="pvx-shim" style={{ width: '100%', aspectRatio: '1 / 1', borderRadius: 16 }} />
              <div className="pvx-thumbs">{[0, 1, 2, 3].map(i => <span key={i} className="pvx-shim" style={{ aspectRatio: '1 / 1', borderRadius: 12 }} />)}</div>
              <span className="pvx-shim" style={{ width: '70%', height: 16 }} />
              <span className="pvx-shim" style={{ width: '100%', height: 150, borderRadius: 16 }} />
            </div>
          </section>
          <section className="pvx-col pvx-col--right">
            <div className="pvx-col__hd"><span className="pvx-shim" style={{ width: 34, height: 34, borderRadius: 10 }} /><span className="pvx-shim" style={{ width: 260, height: 12 }} /></div>
            <div className="pvx-rtop"><span className="pvx-shim" style={{ width: 860, maxWidth: '100%', height: 54, borderRadius: 16 }} /></div>
            <div className="pvx-pane">{['96%', '90%', '72%', '94%', '60%'].map((w, i) => <span key={i} className="pvx-shim" style={{ width: w, height: 12, marginBottom: 12 }} />)}</div>
          </section>
        </div>
      </div>
    );
  }
  if (!product) return null;

  const code = formatProductCode(product.product_code);
  const supCount = product.vendor_maps.length;
  const isActive = supCount > 0;
  const isHaz = String(product.haz_type ?? '').toLowerCase() === 'haz';
  const hazClassName = (product.haz_class?.name as string) ?? '';
  const segmentName = (product.segment?.title as string) ?? '—';
  const uomTitle = (product.uom?.title as string) ?? '';
  const uomShort = (product.uom?.short_code as string) ?? '';
  const uomName = uomTitle || uomShort || '—';
  const hsnCode = (product.hsn?.hsn_code as string) ?? '—';
  const packagingName = (product.packaging_material?.title as string) ?? '—';
  const gstPct = Number(product.gst_percentage?.percentage ?? 0);
  const gstPctStr = String(Number(gstPct.toFixed(2)));
  const hasTemp = product.cold_chain_temp_min != null && product.cold_chain_temp_max != null;
  const coldText = !product.cold_chain ? 'Not required' : (hasTemp ? `${Number(product.cold_chain_temp_min)} to ${Number(product.cold_chain_temp_max)} °C` : 'Required');

  const money = (v: string | number | null | undefined) =>
    v == null || v === '' ? '—' : `₹${Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

  // Header sub line: generic name and segment are cut at 40 characters; the full line shows in a tooltip.
  const SUB_MAX = 40;
  const cut40 = (s: string) => (s.length > SUB_MAX ? `${s.slice(0, SUB_MAX).trimEnd()}…` : s);
  const subParts = [String(product.generic_name ?? '').trim(), segmentName !== '—' ? segmentName.trim() : '', hsnCode !== '—' ? `HSN ${hsnCode}` : ''].filter(Boolean);
  const subFull = subParts.join(' · ');
  const subLine = subParts.map((p, i) => (i < 2 ? cut40(p) : p)).join(' · ');
  const canAct = !props.preview && !props.readOnly;

  const spec: { k: string; v: string; ico: ReactNode; tone?: 'mono' | 'ok' | 'na' | 'warn' }[] = [
    { k: 'HSN / SAC Code', v: hsnCode, ico: I.hash(), tone: 'mono' },
    { k: 'Segment', v: segmentName, ico: I.tag(13) },
    { k: 'Haz / Non Haz', v: isHaz ? (hazClassName ? `Hazardous: ${hazClassName}` : 'Hazardous') : 'Non-Hazardous', ico: isHaz ? I.alert() : I.shield(), tone: isHaz ? 'warn' : 'ok' },
    { k: 'Cold Chain', v: coldText, ico: I.snow(), tone: product.cold_chain ? undefined : 'na' },
    { k: 'UOM', v: uomName, ico: I.hex() },
    { k: 'Packaging Material', v: packagingName, ico: I.box(13) },
  ];

  const subText = sub === 'desc' ? product.description : sub === 'conf' ? product.confidential_info : product.brand;
  const subDef = SUB_TABS.find(s => s.k === sub)!;

  return (
    <div className="pvx-root">
      {/* ── header strip ── */}
      <div className="pvx-strip">
        <span className="pvx-strip__accent" /><span className="pvx-strip__glow" /><span className="pvx-strip__sheen" />
        <div className="pvx-strip__left">
          <span className="pvx-av">{I.tag(16)}{isActive && <i className="pvx-av__dot" />}</span>
          <div className="pvx-strip__txt">
            <Tooltip label={`${code} | ${product.name}`} position="bottom">
              <div className="pvx-strip__title">{code} <span className="pvx-strip__sep">|</span> {product.name}</div>
            </Tooltip>
            {subLine && (subLine !== subFull
              ? <Tooltip label={subFull} position="bottom" maxWidth={420}><div className="pvx-strip__sub">{subLine}</div></Tooltip>
              : <div className="pvx-strip__sub">{subLine}</div>)}
          </div>
        </div>
        <div className="pvx-strip__acts">
          {canAct && (
            <button type="button" className="pvx-act" onClick={() => { setSupplierOnly(false); setEditOpen(true); }}>
              <span className="pvx-act__sheen" />{I.edit()}Edit Product
            </button>
          )}
          {canAct && !isSalesDept && (
            <button type="button" className="pvx-act" onClick={() => { setSupplierOnly(true); setEditOpen(true); }}>
              <span className="pvx-act__sheen" />{I.userPlus()}Map Supplier
            </button>
          )}
          <Tooltip label="Close">
            <button type="button" className="pvx-x" onClick={goBack} aria-label="Close product view">{I.x()}</button>
          </Tooltip>
        </div>
      </div>

      <div className="pvx-main">
        {/* ── left: Core Product Details ── */}
        <section className={`pvx-col pvx-col--left${leftOpen ? '' : ' is-collapsed'}`}>
          <button type="button" className="pvx-col__hd pvx-col__hd--btn" onClick={() => setLeftOpen(o => !o)} aria-expanded={leftOpen}>
            <span className="pvx-col__ico">{I.box()}</span>
            <span className="pvx-col__title">Core Product Details</span>
            <span className="pvx-col__chev">{I.chevL()}</span>
          </button>
          <div className="pvx-col__body pvx-col__body--l">
            <div className="pvx-gal">
              <div className="pvx-gal__main" onMouseEnter={() => setGalHover(true)} onMouseLeave={() => setGalHover(false)}>
                {images.length > 0
                  ? <img src={images[activeImg]} alt={product.name} />
                  : <span className="pvx-gal__empty">{I.box(42)}</span>}
                <span className={`pvx-gal__st${isActive ? ' is-on' : ''}`}><i />{isActive ? 'Active' : 'Inactive'}</span>
                {images.length > 1 && (
                  <>
                    <button type="button" className="pvx-gal__nav pvx-gal__nav--l" aria-label="Previous image" onClick={() => go(activeImg - 1)}>{I.chevL(16)}</button>
                    <button type="button" className="pvx-gal__nav pvx-gal__nav--r" aria-label="Next image" onClick={() => go(activeImg + 1)}>{I.chevR(16)}</button>
                  </>
                )}
                {images.length > 0 && <span className="pvx-gal__count">{activeImg + 1} / {images.length}</span>}
              </div>
              {images.length > 1 && (
                <div className="pvx-thumbs">
                  {images.map((src, i) => (
                    <button key={i} type="button" className={`pvx-thumb${i === activeImg ? ' is-on' : ''}`} aria-label={`Image ${i + 1}`} onClick={() => setActiveImg(i)}>
                      <img src={src} alt="" />
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="pvx-pi">
              <div className="pvx-pi__title">
                <Tooltip label={product.name}><h2 className="pvx-pi__name">{product.name}</h2></Tooltip>
                {product.generic_name && <span className="pvx-pi__gen">{I.tag(12)}<span>{product.generic_name}</span></span>}
              </div>

              <div className="pvx-spec">
                {spec.map(s => (
                  <Tooltip key={s.k} label={`${s.k}: ${s.v}`}>
                    <div className={`pvx-spec__t${s.tone ? ` is-${s.tone}` : ''}`}>
                      <span className="pvx-spec__i">{s.ico}</span>
                      <span className="pvx-spec__x"><small>{s.k}</small><b>{s.v}</b></span>
                    </div>
                  </Tooltip>
                ))}
              </div>

              {isPurchaseDept ? (
                <button type="button" className="pvx-price pvx-price--locked" onClick={() => toast.warning('Access denied', "You don't have permission for this.")}>
                  {I.lock()}<span>Tap to view price</span>
                </button>
              ) : (
                <div className="pvx-price">
                  <div className="pvx-price__main"><span className="pvx-price__amt">{money(product.base_price)}</span>{uomName !== '—' && <span className="pvx-price__per">/ {uomName}</span>}</div>
                  <div className="pvx-price__brk"><span>Base {money(product.base_price)}</span><i /><span>GST {gstPctStr}% · {money(product.gst_amount)}</span></div>
                  <div className="pvx-price__tot"><span>Total incl. GST</span><b>{money(product.total_price)}</b></div>
                </div>
              )}

              {!props.readOnly && (
                <div className="pvx-buy">
                  <div className="pvx-qty" role="group" aria-label="Quantity">
                    <button type="button" aria-label="Decrease quantity" onClick={() => setQty(q => Math.max(1, q - 1))}>−</button>
                    <input value={qty} inputMode="numeric" aria-label="Quantity" onChange={e => setQty(Math.max(1, Number(e.target.value.replace(/[^0-9]/g, '')) || 1))} />
                    <button type="button" aria-label="Increase quantity" onClick={() => setQty(q => q + 1)}>+</button>
                  </div>
                  <button type="button" className="pvx-cart" onClick={() => toast.success('Cart', `${product.name} added to cart`)}>{I.cart()}Add to Cart</button>
                  <Tooltip label="Add to Wishlist">
                    <button type="button" className="pvx-wish" aria-label="Add to Wishlist" onClick={() => toast.info('Wishlist', `${product.name} added to wishlist`)}>{I.heart()}</button>
                  </Tooltip>
                </div>
              )}

              <div className={`pvx-note${supCount ? '' : ' is-none'}`}>
                <span className="pvx-note__ico">{I.userCheck()}</span>
                {supCount ? <>Available from <b>{supCount} mapped supplier{supCount !== 1 ? 's' : ''}</b></> : <>No supplier mapped yet</>}
              </div>
            </div>
          </div>
        </section>

        {/* ── right: Product Summary & Transaction History ── */}
        <section className="pvx-col pvx-col--right">
          <div className="pvx-col__hd">
            <span className="pvx-col__ico">{I.chart()}</span>
            <span className="pvx-col__title">Product Summary &amp; Transaction History</span>
          </div>
          <div className="pvx-col__body">
            <div className="pvx-rtop">
              <div className="pvx-tabs" role="tablist">
                {MAIN_TABS.map(t => {
                  // Sales department: supplier mapping is not theirs - the tab stays visible but frozen.
                  const locked = t.k === 'suppliers' && isSalesDept;
                  const btn = (
                    <button key={t.k} type="button" role="tab" aria-selected={tab === t.k} aria-disabled={locked || undefined} disabled={locked}
                      className={`pvx-tab${tab === t.k ? ' is-active' : ''}${locked ? ' is-locked' : ''}`} onClick={() => { if (!locked) setTab(t.k); }}>
                      <span className="pvx-tab__ico">{t.ico}</span>
                      <span>{t.label}</span>
                      {t.k === 'suppliers' && (locked
                        ? <span className="pvx-tab__lock" aria-hidden="true"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></svg></span>
                        : <span className="pvx-tab__c">{supCount}</span>)}
                    </button>
                  );
                  return locked ? <Tooltip key={t.k} label="Product Suppliers is not available for the Sales department">{btn}</Tooltip> : btn;
                })}
              </div>
              {tab === 'details' && (
                <div className="pvx-subtabs" role="tablist">
                  {SUB_TABS.map(s => (
                    <button key={s.k} type="button" role="tab" aria-selected={sub === s.k} className={`pvx-subtab${sub === s.k ? ' is-active' : ''}`} onClick={() => setSub(s.k)}>
                      <span className="pvx-subtab__ico">{s.ico}</span>{s.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="pvx-pane">
              {tab === 'details' && (subText
                ? (
                  <div className="pvx-txtblk">
                    <div className="pvx-txtblk__l">{subDef.title}</div>
                    <div className="pvx-txtblk__t">{subText}</div>
                  </div>
                )
                : <Empty ico={subDef.ico} title={subDef.label} />)}
              {tab === 'suppliers' && (
                <SuppliersTab
                  maps={product.vendor_maps}
                  canMap={canAct && !isSalesDept}
                  onMap={() => { setSupplierOnly(true); setEditOpen(true); }}
                />
              )}
              {(tab === 'inventory' || tab === 'purchase' || tab === 'sold') && (
                <FrozenTab kind={tab} code={code} name={product.name} uom={uomName !== '—' ? uomName : 'Units'} />
              )}
            </div>
          </div>
        </section>
      </div>

      {editOpen && (
        <AddProductModal
          productId={product.id}
          initialProduct={product}
          supplierOnly={supplierOnly}
          onClose={() => { setEditOpen(false); setSupplierOnly(false); }}
          onSaved={(_pid, finalised) => {
            void load(true);
            if (finalised) setEditOpen(false);
          }}
        />
      )}
    </div>
  );
}
