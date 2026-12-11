import type { ReactNode } from 'react';
import Tooltip from '../../../../components/ui/Tooltip';
import { MkSr, MkCodeChip, MkTag, MkBadge, MkDash } from '../../../../components/master-kit';

/* Supplier Type helpers for the list and View: kind, badge colour, group and Supplier Types popup rows. */

export function typeKind(type: string): 'material' | 'logistics' | 'services' {
  const t = (type || '').toLowerCase();
  /* Movement-of-goods types take the teal pill; 'ffd' (Freight Forwarding Division) catches "FFD / Transporter". */
  if (t.includes('logist') || t.includes('transport') || t.includes('ffd') || t.includes('freight')) return 'logistics';
  if (t.includes('service')) return 'services';
  return 'material';
}

/* Badge colour: material teal, FFD violet, services green / rose (trackable, consumable) / amber. */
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
const TYPE_GROUP: Record<TypeTone, string> = {
  mat: 'Material / Goods', ffd: 'FFD / Transporter', soft: 'Soft Service Provider',
  self: 'Self Consumable Service Provider', other: 'Other Operational Service Provider',
};
export const typeGroupOf = (type: string) => TYPE_GROUP[typeTone(type)];

/** Rows of the Supplier Types popup: Sr. No, the type pill, its group (cut at 25 characters, whole in the tooltip). */
export function supplierTypeRows(types: string[]): ReactNode[][] {
  const clip25 = (text: string) => (text.length > 25 ? <Tooltip label={text}><span>{text.slice(0, 25).trimEnd()}…</span></Tooltip> : text);
  return types.map((t, i) => [
    <MkSr n={i + 1} />,
    <span className={`sup-type sup-type--${typeTone(t)}`}><i />{t}</span>,
    clip25(typeGroupOf(t)),
  ]);
}

/** A supplier's segment, as the list and the View hold it. */
export type SupplierSegmentItem = { id?: number; name: string; code?: string | null; reg?: string | null };

/** The segment's code (SG-001): GET /vendors and GET /vendors/{id} send it on every segment. */
export const segmentCodeOf = (g: SupplierSegmentItem): string | null => g.code || null;

/** Rows of the Supplier Segments popup: Sr. No, Segment ID, Name, High / Low Regulatory. */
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
