/* Add / Edit Supplier form fields: Supplier Type picker (kit MasterPicker), contact-number check, locked field, City field, Step 1 skeletons. */
import { useMemo } from 'react';
import { MasterInput, MasterFieldSkeleton, MasterField, MasterIcon, MasterPicker, type MasterPickOption } from '../../../../components/master-kit';
import { Shimmer } from '../../../../components/ui/Shimmer';
import { SectionCard } from './supplier-wizard-ui';

export function validateContactNumber(value: string, label = 'Contact No', isIndia = false): string {
  const v = (value ?? '').trim();
  if (!v) return '';
  if (!/^\d+$/.test(v))           return `${label} must contain digits only (no spaces, +, or punctuation)`;
  if (isIndia) {
    if (v.length !== 10)          return `${label} must be exactly 10 digits (after +91) — you entered ${v.length}`;
    if (!/^[6-9]/.test(v))        return `${label} must start with 6, 7, 8 or 9 — Indian mobile numbers do not begin with ${v[0]}`;
    return '';
  }
  if (v.length < 7 || v.length > 15) return `${label} must be 7 to 15 digits`;
  return '';
}

/** `off`: shown but not selectable yet (a supplier that already has it can still untick it). */
export type SupplierTypeOpt = { value: string; label: string; off?: boolean };
export type SupplierTypeNode = SupplierTypeOpt | { group: string; items: SupplierTypeOpt[] };
export const SUPPLIER_TYPE_TREE: SupplierTypeNode[] = [
  { value: 'Material/ Goods',       label: 'Material/ Goods' },
  { value: 'FFD/ Transporter',      label: 'FFD/ Transporter', off: true },
  { value: 'Soft Service Provider', label: 'Soft Service Provider' },
  { group: 'Self Consumable Service Provider', items: [
    { value: 'Trackable Services',  label: 'Trackable Services' },
    { value: 'Consumable Services', label: 'Consumable Services' },
  ] },
  { group: 'Other Operational Service Provider', items: [
    { value: 'Professional Services', label: 'Professional Services' },
    { value: 'Utility Services',      label: 'Utility Services' },
    { value: 'Facility Services',     label: 'Facility Services' },
    { value: 'Maintenance Services',  label: 'Maintenance Services' },
    { value: 'Outsourcing Services',  label: 'Outsourcing Services' },
  ] },
];
export const SUPPLIER_TYPE_OPTS: { value: string; label: string }[] =
  SUPPLIER_TYPE_TREE.flatMap(n => 'group' in n ? n.items : [n]);

/** The primary contact as sent with the address (POST /vendors/{id}/step/contacts). */
export type PrimaryContactInput = {
  name: string;
  designation: string;
  phone: string;
  email: string;
  whatsapp: boolean;
  file: File | null;
  attachmentPath?: string;
};

export function Step1ContactSkeleton() {
  return (
    <>
      <SectionCard stacked icon={MasterIcon.userPlus(14)} title="Contact Persons Details" subtitle="Points of contact for this supplier"
        headerAction={<Shimmer width={194} height={40} radius={11} />}>
        <div className="avm-skel-tbl" aria-hidden>
          {[0, 1, 2].map(r => (
            <div key={r} className={`avm-skel-tbl-row${r === 0 ? ' is-head' : ''}`}>
              {[30, 70, 60, 54, 72, 40, 48, 44].map((w, c) => <Shimmer key={c} width={`${r === 0 ? Math.min(w, 56) : w}%`} height={r === 0 ? 9 : 12} radius={4} />)}
            </div>
          ))}
        </div>
      </SectionCard>
    </>
  );
}

export function Step1IdentitySkeleton() {
  return (
    <>
      <SectionCard icon={<i className="ri-home-line" />} title="Basic Company Details" subtitle="Supplier identity, type, and risk classification">
        <div className="avm-grid-3">
          {[52, 62, 46, 50, 58, 40, 56, 60, 64].map((w, i) => <MasterFieldSkeleton key={i} label={w} />)}
        </div>
      </SectionCard>
      <SectionCard icon={<i className="ri-map-pin-line" />} title="Supplier Address Details" subtitle="Registered office and location">
        <div className="avm-grid-1"><MasterFieldSkeleton label={28} /></div>
        <div className="avm-grid-4">
          {[42, 38, 52, 30].map((w, i) => <MasterFieldSkeleton key={i} label={w} />)}
        </div>
        <div className="avm-grid-2">
          {[46, 40].map((w, i) => <MasterFieldSkeleton key={i} label={w} />)}
        </div>
      </SectionCard>
    </>
  );
}

export function LockField({ locked, onLockClick, children }: { locked: boolean; onLockClick: () => void; children: React.ReactNode }) {
  if (!locked) return <>{children}</>;
  return (
    <div className="avm-lockwrap" onClick={onLockClick} title="Locked — this supplier is mapped to a Purchase Order">
      <div className="avm-lockwrap-inner">{children}</div>
    </div>
  );
}

const TYPE_ICO = MasterIcon.tag(null);
const typeOptions = (held: Record<string, string> | undefined, picked: string[]): MasterPickOption[] => {
  const opt = (o: SupplierTypeOpt, group?: string): MasterPickOption => {
    const reason = held?.[o.value] && picked.includes(o.value) ? held[o.value] : o.off ? 'Not available yet' : undefined;
    return { value: o.value, title: o.label, ...(group ? { group } : {}), ...(reason ? { off: reason } : {}) };
  };
  return SUPPLIER_TYPE_TREE.flatMap(n => ('group' in n ? n.items.map(o => opt(o, n.group)) : [opt(n)]));
};

export function SupplierTypeSelect(props: {
  value: string[]; onChange: (v: string[]) => void; disabled?: boolean;
  /** Picked types that cannot be unticked (they serve a mapped service): type id -> the reason shown on hover. */
  held?: Record<string, string>;
  onHeldClick?: (value: string) => void;
}) {
  const { value, onChange, held } = props;
  const options = useMemo(() => typeOptions(held, value), [held, value]);
  const pick = (next: string[]) => {
    const dropped = value.filter(v => held?.[v] && !next.includes(v));
    if (dropped.length === 1 && next.length === value.length - 1) props.onHeldClick?.(dropped[0]);
    onChange(dropped.length ? [...next, ...dropped] : next);
  };
  return (
    <MasterPicker
      options={options}
      selected={value}
      onChange={pick}
      placeholder="Select Supplier Type"
      groupTitle="Supplier types · pick one or more"
      groupIcon={TYPE_ICO}
      chipIcon={TYPE_ICO}
      hideCount
      flat
      footer
      snug
      searchable={false}
      rowIcon={false}
      disabled={props.disabled}
      noun="supplier type"
    />
  );
}

export function CityField(props: { value: string; error?: string; onChange: (v: string) => void }) {
  return (
    <MasterField label="City" required error={props.error}>
      <MasterInput
        placeholder="e.g. Pune"
        value={props.value}
        maxLength={60}
        onChange={e => props.onChange(e.target.value)}
      />
    </MasterField>
  );
}

