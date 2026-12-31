import { useMemo } from 'react';
import { MasterPicker, MasterIcon, type MasterPickOption } from '../../../components/master-kit';
import { sv } from '../core-masters/PartyListKit';
import { partyScopeBadge, type ConsigneeRow, type CustomerRow, type LoadedMasters } from './qpiMasters';

type Party = { code: string; company: string; type: string; state: string; country: string; contact: string };

const scopeOf = (country: string) => partyScopeBadge(country)?.text;
const inScope = (country: string, docType: string) => {
  const scope = scopeOf(country);
  return !scope || !docType || scope === docType;
};

const META_ICO = {
  type: sv(<><path d="M3 9l1-5h16l1 5" /><path d="M3 9h18v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z" /></>, 11, 2.2),
  place: MasterIcon.mapPin(11, 2.2),
  contact: MasterIcon.user(11, 2.2),
  copy: sv(<><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></>, 10, 2.2),
};

const partyOpt = (p: Party, group: string, keywords?: string | null): MasterPickOption => ({
  value: `${p.code} – ${p.company}`,
  title: p.company,
  code: p.code,
  group,
  keywords: keywords ?? undefined,
  meta: [
    { icon: META_ICO.type, text: p.type || '—' },
    { icon: META_ICO.place, text: [p.state, p.country].filter(Boolean).join(', ') || '—' },
    { icon: META_ICO.contact, text: p.contact || '—' },
  ],
});

export const initialsOf = (name: string) => name.split(/[\s—-]+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();

const withValue = (opts: MasterPickOption[], value: string) =>
  value && !opts.some(o => o.value === value) ? [...opts, { value, title: value }] : opts;

function PartyPicker({ noun, value, options, loading, disabled, placeholder, onPick }: {
  noun: string; value: string; options: MasterPickOption[]; loading: boolean; disabled?: boolean; placeholder: string;
  onPick: (value: string) => void;
}) {
  const picked = value ? options.find(o => o.value === value) : undefined;
  return (
    <MasterPicker
      single cards tick softCode keys showIcon codeFirst
      menuClassName="qpi-radio-menu"
      chipIcon={picked?.code ? initialsOf(picked.title) : undefined}
      menuMinWidth={720}
      menuStart
      noun={noun}
      groupTitle={`${noun[0].toUpperCase()}${noun.slice(1)}s`}
      placeholder={placeholder}
      searchPlaceholder="Search by name, code, category, country or contact…"
      options={withValue(options, value)}
      selected={value ? [value] : []}
      loading={loading}
      disabled={disabled}
      onChange={([v]) => { if (v) onPick(v); }}
    />
  );
}

export const isSameParty = (c: ConsigneeRow | undefined, customer: CustomerRow | null) =>
  !!c && !!customer && c.sameAsCustomer && c.customerDbId === customer.dbId;

export const partyRelLabel = (same: boolean) => (same ? 'Customer = Consignee · Same Party' : 'Customer ≠ Consignee · Different Parties');

export function QpiCustomerPicker({ value, masters, docType, onPick }: {
  value: string;
  masters: LoadedMasters;
  docType: string;
  onPick: (value: string) => void;
}) {
  const options = useMemo(() => {
    const rows = masters.customersRaw.filter(c => inScope(c.country, docType));
    return (['Domestic', 'International'] as const).flatMap(scope => rows
      .filter(c => (scopeOf(c.country) ?? (docType || 'Domestic')) === scope)
      .map(c => partyOpt(c, `${scope} Customers`, c.segment)));
  }, [masters.customersRaw, docType]);

  return (
    <PartyPicker noun="customer" value={value} options={options} loading={masters.loading}
      placeholder={docType ? `Select ${docType.toLowerCase()} customer` : 'Select customer'} onPick={onPick} />
  );
}

export function QpiConsigneePicker({ value, masters, customer, docType, onPick }: {
  value: string;
  masters: LoadedMasters;
  customer: CustomerRow | null;
  docType: string;
  onPick: (value: string) => void;
}) {
  const { options, mapped } = useMemo(() => {
    if (!customer) return { options: [] as MasterPickOption[], mapped: 0 };
    const mine = masters.consigneesRaw.filter(c => c.customerDbIds.includes(customer.dbId));
    const rows = mine.filter(c => inScope(c.country, docType));
    const opt = (c: ConsigneeRow, group: string): MasterPickOption => {
      const self = isSameParty(c, customer);
      const label = self
        ? `Same as this Customer – ${customer.code}`
        : c.sameAsCustomer ? (c.sourceCode ? `Same as Customer – ${c.sourceCode}` : 'Same as Customer') : null;
      return { ...partyOpt(c, group), tag: label ? { label, icon: META_ICO.copy, className: self ? 'qpi-tag-self' : 'qpi-tag-other' } : undefined };
    };
    const same = 'Same Party · Customer = Consignee';
    const other = `Different Parties · Customer ≠ Consignee — consignees of ${customer.company}`;
    return {
      options: [
        ...rows.filter(c => isSameParty(c, customer)).map(c => opt(c, same)),
        ...rows.filter(c => !isSameParty(c, customer)).map(c => opt(c, other)),
      ],
      mapped: mine.length,
    };
  }, [masters.consigneesRaw, customer, docType]);

  const empty = options.length === 0;
  const placeholder = !customer
    ? 'Select a customer first'
    : empty
      ? (mapped > 0 ? `No ${docType} consignee for ${customer.company}` : `No consignee mapped to ${customer.company}`)
      : 'Select Consignee';

  return (
    <PartyPicker noun="consignee" value={value} options={options} loading={masters.loading}
      disabled={!masters.loading && empty && !value} placeholder={placeholder} onPick={onPick} />
  );
}
