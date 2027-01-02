import type { ReactNode } from 'react';
import { MasterIcon, MasterTable, MkActions, type MasterColumn } from '../../../components/master-kit';
import { Shimmer } from '../../../components/ui/Shimmer';
import { formatDmy } from '../../../utils/formatDmy';
import type { Lead, ServerLead } from './SalesLeadWorksheet';
import './salesOpportunities.css';

const I = MasterIcon;
export const LINE = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2.2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const;
const icon = (shape: ReactNode, size = 15) => <svg {...LINE} width={size} height={size}>{shape}</svg>;
export const BUBBLE = <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />;
export const svg = (children: ReactNode, size: number | null = null, sw = 2.2) => (
  <svg width={size ?? undefined} height={size ?? undefined} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);
export const initialsOf = (name: string) => name.trim().split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();
export const keyOf = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();
export const PULSE = <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />;

const LEAD_TYPE_LABEL: Record<string, string> = {
  BUY: 'Buy Lead', B: 'Buy Lead', P: 'PNS Call', W: 'Direct Enquiry', BIZ: 'Catalog-View Lead', WA: 'WhatsApp Enquiry',
};
export const leadTypeLabel = (t?: string | null) => LEAD_TYPE_LABEL[t ?? ''] ?? (t || 'Manual');

export const isSameParty = (consignee: { same_as_customer?: unknown; customer_id?: unknown } | null | undefined, customerId?: number | string | null) =>
  !!consignee?.same_as_customer && (consignee.customer_id == null || customerId == null || Number(consignee.customer_id) === Number(customerId));

const regionNames = new Intl.DisplayNames(['en'], { type: 'region' });
export const countryName = (iso: string) => (/^[A-Za-z]{2}$/.test(iso) ? regionNames.of(iso.toUpperCase()) ?? iso : iso);

const plainName = (name: string) => name.normalize('NFD').replace(/[^A-Za-z&]/g, '').toLowerCase().replace(/&/g, 'and').replace(/^saint/, 'st');
const ISO_ALIASES: Record<string, string> = {
  bruneidarussalam: 'BN', caboverde: 'CV', congo: 'CG', congodemocraticrepublicofthe: 'CD', hongkong: 'HK', koreanorth: 'KP', koreasouth: 'KR', macao: 'MO',
  myanmar: 'MM', palestinestateof: 'PS', russianfederation: 'RU', syrianarabrepublic: 'SY', turkey: 'TR', vietnam: 'VN', uae: 'AE', uk: 'GB', usa: 'US',
};
let isoByName: Map<string, string> | null = null;
export const countryIso = (name: string): string => {
  if (!name) return '';
  if (!isoByName) {
    isoByName = new Map(Object.entries(ISO_ALIASES));
    const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
    for (const a of letters) for (const b of letters) {
      const iso = a + b;
      const label = regionNames.of(iso);
      if (label && label !== iso && Intl.getCanonicalLocales(`und-${iso}`)[0] === `und-${iso}`) isoByName.set(plainName(label), iso);
    }
  }
  return isoByName.get(plainName(name)) ?? '';
};

export const toLead = (r: ServerLead): Lead => {
  const type = leadTypeLabel(r.query_type);
  const c = type === 'Manual' ? r.customer : null;
  const iso = (c && r.effective_country_iso) || r.sender_country_iso || '';
  const country = countryName(iso) || r.sender_country_name || '';
  return {
    id: r.id,
    oppId: r.opp_code,
    date: formatDmy(r.query_time ?? r.created_at),
    type,
    source: r.platform ?? '',
    ownerId: r.salesperson?.id ?? null,
    owner: r.salesperson?.name ?? '',
    ownerLine: [r.salesperson_primary_role, r.salesperson_designation].filter(Boolean).join(' · '),
    existing: !!c,
    mapped: !!r.customer,
    customerCode: c?.customer_code ?? '',
    customer: r.customer_removed ? '' : c?.company_name || r.sender_name || '',
    place: [c?.primary_address?.city || r.sender_city, country].filter(Boolean).join(', '),
    phone: r.sender_mobile ?? '',
    email: c?.primary_email || r.sender_email || '',
    company: r.customer_removed ? '' : c?.legal_name || r.sender_company || '',
    product: r.query_product_name ?? '',
    iso,
    country,
    status: r.disqualified ? 'disqualified' : r.qualified ? 'qualified' : 'new',
    whatsapp: r.whatsapp_status,
    waReason: r.whatsapp_reason ?? null,
    waProof: r.whatsapp_screenshot ?? null,
    stageId: Math.min(6, Math.max(1, Number(r.lead_stage_id) || 1)),
    keyOpportunity: !!r.key_opportunity,
    readOnly: !!r.read_only,
  };
};

export const LEAD_TYPE_ICON: Record<string, ReactNode> = {
  'Buy Lead': icon(<><circle cx="9" cy="21" r="1" /><circle cx="20" cy="21" r="1" /><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6" /></>, 11),
  'Direct Enquiry': icon(BUBBLE),
  'Catalog-View Lead': icon(<><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" /><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" /></>),
  'PNS Call': I.phone(11),
  'WhatsApp Enquiry': I.chat(11),
  Manual: I.edit(11),
};
export const LEAD_SOURCE_ICON: Record<string, ReactNode> = {
  healthcare: icon(PULSE),
  purvee: icon(<><path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z" /><line x1="3" y1="6" x2="21" y2="6" /><path d="M16 10a4 4 0 0 1-8 0" /></>),
  vortex: icon(<><path d="M21 12a9 9 0 1 1-6.22-8.56" /><path d="M16 12a4 4 0 1 1-4-4" /></>),
  offline: I.home(12),
};

export const SEARCH_ICON = (
  <svg width={30} height={30} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
  </svg>
);

export const whatsAppIcon = (size = 16) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
    <path fill="currentColor" stroke="none" d="M17.47 14.38c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.65.07-.3-.15-1.26-.46-2.4-1.47-.89-.79-1.49-1.77-1.66-2.07-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.08-.15-.67-1.62-.92-2.22-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.79.37-.27.3-1.04 1.02-1.04 2.48s1.07 2.88 1.21 3.08c.15.2 2.1 3.2 5.08 4.49.71.31 1.26.49 1.69.63.71.23 1.36.2 1.87.12.57-.09 1.76-.72 2.01-1.41.25-.7.25-1.29.17-1.41-.07-.12-.27-.2-.57-.35z" />
    <path fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinejoin="round" d="M12.04 2.5a9.43 9.43 0 0 0-8.12 14.21L2.6 21.4l4.82-1.27A9.43 9.43 0 1 0 12.04 2.5z" />
  </svg>
);

const nth = <T,>(list: T[], i: number) => list[i % list.length];
const bar = (width: number | string, height = 10, radius = 5) => <Shimmer width={width} height={height} radius={radius} className="so-sk-line" />;
const skEntity = (i: number, sub = true) => (
  <div className="so-sk-row">{bar(36, 36, 11)}<div className="so-sk-left">{bar(nth(['78%', '62%', '70%'], i), 11)}{sub && bar(nth(['56%', '68%', '48%'], i), 9)}</div></div>
);
const skMid = (node: ReactNode) => <div className="so-sk-mid">{node}</div>;
const skCell = (key: string, width: number, i: number, left: boolean): ReactNode => {
  switch (key) {
    case 'tick': case 'chk': return skMid(bar(18, 18, 6));
    case 'sr': return skMid(bar(26, 26, 8));
    case 'id': case 'code': case 'no': case 'opp': case 'source': return <div className="so-sk-stack">{bar(78, 21, 7)}{bar(62, 9)}</div>;
    case 'type': return <div className="so-sk-stack">{bar(nth([122, 86, 106], i), 24, 12)}{bar(nth([74, 60, 68], i), 16)}</div>;
    case 'segment': case 'seg': return <div className="so-sk-stack">{bar(nth([84, 68, 76], i), 21, 7)}{bar(nth([72, 64, 80], i), 18, 9)}</div>;
    case 'owner': case 'customer': case 'consignee': case 'person': case 'manager': case 'product': case 'name': case 'creator': case 'loc': return skEntity(i);
    case 'contact': case 'doc': return <div className="so-sk-left">{bar(nth(['58%', '64%', '54%'], i))}{bar(nth(['76%', '84%', '70%'], i))}</div>;
    case 'country': return <div className="so-sk-row">{bar(36, 36, 11)}{bar(nth([62, 44, 76], i), 11)}{bar(29, 24, 12)}</div>;
    case 'pi': case 'shipment': return skMid(bar(nth([92, 84], i), 21, 7));
    case 'status': case 'state': case 'haz': case 'cold': case 'flag': case 'comp': case 'mode': case 'early': case 'relation': case 'zoho': case 'signing': case 'req': case 'currency':
      return skMid(bar(nth(['78%', '66%', '72%'], i), 24, 12));
    case 'decision': case 'quoted': case 'pdf': case 'file': return skMid(bar('86%', 34, 10));
    case 'stage': return <div className="so-sk-stage">{bar(40, 40, 20)}<div className="so-sk-left so-gap5">{bar(62, 8)}{bar(nth([108, 92, 120], i), 11)}{bar(nth([84, 76, 92], i), 24, 12)}</div></div>;
    case 'leads': return <div className="so-sk-mid">{bar(44, 24, 12)}</div>;
    case 'act': case 'acts': case 'action': return <MkActions>{Array.from({ length: width >= 240 ? 5 : width >= 200 ? 4 : 1 }, (_, n) => <Shimmer key={n} width={40} height={40} radius={10} className="so-noshrink" />)}</MkActions>;
    default: return left ? bar(nth(['78%', '64%', '86%'], i)) : skMid(bar(nth(['64%', '52%', '70%'], i)));
  }
};
export function LeadTableSkeleton<R>({ columns, rows }: { columns: MasterColumn<R>[]; rows: number }) {
  const cols = columns.map(c => ({ ...c, render: (_: number, i: number) => skCell(c.key, c.width, i, c.align === 'left') })) as MasterColumn<number>[];
  return (
    <div aria-busy="true" aria-label="Loading">
      <MasterTable columns={cols} rows={Array.from({ length: Math.max(1, rows) }, (_, i) => i)} rowKey={n => n} empty="" />
    </div>
  );
}
