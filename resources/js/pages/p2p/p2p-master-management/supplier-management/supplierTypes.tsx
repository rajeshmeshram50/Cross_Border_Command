import type { ReactNode } from 'react';
import Tooltip from '../../../../components/ui/Tooltip';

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
