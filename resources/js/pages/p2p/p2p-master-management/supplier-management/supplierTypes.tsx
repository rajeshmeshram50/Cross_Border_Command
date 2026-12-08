import type { ReactNode } from 'react';
import Tooltip from '../../../../components/ui/Tooltip';
import { MkSr, MkCodeChip, MkTag, MkBadge, MkDash } from '../../../../components/master-kit';
import { readVendorMasterBundle } from './vendorBundleCache';

/* Supplier Type helpers shared by the Supplier list and the Supplier View: the type's kind and badge
   colour, its group, and the rows of the Supplier Types popup. */

export function typeKind(type: string): 'material' | 'logistics' | 'services' {
  const t = (type || '').toLowerCase();
  /* Movement-of-goods types all take the teal pill Figma gives Logistics.
     Matching 'logist' alone meant "FFD / Transporter" — a type tenants create
     themselves — matched nothing and fell through to the material default, so
     it rendered violet and was indistinguishable from Material / Goods.
     'ffd' = Freight Forwarding Division. */
  if (t.includes('logist') || t.includes('transport') || t.includes('ffd') || t.includes('freight')) return 'logistics';
  if (t.includes('service')) return 'services';
  return 'material';
}

/* Supplier Type badge colour (Figma SL_SVC_GROUP): material teal, FFD violet, and the service
   types green (soft), rose (trackable / consumable) or amber (every other service). */
export type TypeTone = 'mat' | 'ffd' | 'soft' | 'self' | 'other';
const SERVICE_TONE: Record<string, TypeTone> = {
  'soft service provider': 'soft',
  'trackable services': 'self',
  'consumable services': 'self',
};
export function typeTone(type: string): TypeTone {
  const kind = typeKind(type);
  if (kind === 'logistics') return 'ffd';
  if (kind === 'services') return SERVICE_TONE[type.trim().toLowerCase()] ?? 'other';
  return 'mat';
}
/** The type's group for the Supplier Types popup (Figma slTypeGroup). */
const TYPE_GROUP: Record<TypeTone, string> = {
  mat: 'Material / Goods', ffd: 'FFD / Transporter', soft: 'Soft Service Provider',
  self: 'Self Consumable Service Provider', other: 'Other Operational Service Provider',
};
export const typeGroupOf = (type: string) => TYPE_GROUP[typeTone(type)];

/** Rows of the Supplier Types popup: Sr. No, the type pill, its group (cut at 25 characters, whole in the tooltip). */
export function supplierTypeRows(types: string[]): ReactNode[][] {
  const clip25 = (text: string) => (text.length > 25 ? <Tooltip label={text}><span>{text.slice(0, 25).trimEnd()}…</span></Tooltip> : text);
  return types.map((t, i) => [
    <span className="prd-sr">{i + 1}</span>,
    <span className={`sup-type sup-type--${typeTone(t)}`}><i />{t}</span>,
    clip25(typeGroupOf(t)),
  ]);
}

/** A supplier's segment, as the list and the View hold it. */
export type SupplierSegmentItem = { id?: number; name: string; code?: string | null; reg?: string | null };

/* The list API sends a segment's id and name but not its code (SG-001); the supplier master bundle (cached by
   the Supplier page) has it. The lookup is built from the bundle and rebuilt when it lacks an id - a segment
   added after it was built (the form's quick-add refreshes the bundle) - at most once every few seconds, so a
   segment with no code does not re-read the bundle on every row. */
const SEG_CODES_RETRY_MS = 3000;
let segmentCodeMap = new Map<number, string>();
let segmentCodesAt = 0;
const readSegmentCodes = () => {
  const bundle = readVendorMasterBundle<{ segments?: { id: number; code?: string | null }[] }>();
  segmentCodeMap = new Map((bundle?.segments ?? []).filter(s => s.code).map(s => [s.id, String(s.code)]));
  segmentCodesAt = Date.now();
};
const segmentCodeById = (id: number): string | undefined => {
  if (!segmentCodeMap.has(id) && Date.now() - segmentCodesAt > SEG_CODES_RETRY_MS) readSegmentCodes();
  return segmentCodeMap.get(id);
};
/** The segment's code: its own, else the master's (null when neither has one). */
export const segmentCodeOf = (g: SupplierSegmentItem): string | null =>
  g.code || (g.id != null ? segmentCodeById(g.id) : undefined) || null;

/** Rows of the Supplier Segments popup (kit cells, as Customer's segment popup): Sr. No, Segment ID,
    Segment Name, High / Low Regulatory. */
export function supplierSegmentRows(items: SupplierSegmentItem[]): ReactNode[][] {
  return items.map((g, i) => {
    const high = (g.reg ?? '').trim().toLowerCase().startsWith('high');
    const code = segmentCodeOf(g);
    return [
      <MkSr n={i + 1} />,
      code ? <MkCodeChip>{code}</MkCodeChip> : <MkDash />,
      <MkTag title={g.name}>{g.name}</MkTag>,
      g.reg ? <MkBadge tone={high ? 'crimson' : 'green'} dot>{high ? 'High' : 'Low'} Regulatory</MkBadge> : <MkDash />,
    ];
  });
}
