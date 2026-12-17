/* Add / Edit Supplier form fields: Supplier Type picker and its list, contact-number check, locked field, City field, Step 1 skeletons. */
import { useMemo } from 'react';
import { MasterInput, MasterFieldSkeleton, MasterField, MasterIcon } from '../../../../components/master-kit';
import { createPortal } from 'react-dom';
import { Shimmer } from '../../../../components/ui/Shimmer';
import { MAP_ICO, SEG_TAGS_SHOWN, usePickerPanel } from './supplier-map-kit';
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

/* Supplier Type picker: the Segment picker's panel with grouped, indented sub-types. */
export const TYPE_PANEL_MAX_H = 400;
export const TYPE_PANEL_MIN_W = 300;

export function SupplierTypeSelect(props: {
  value: string[]; onChange: (v: string[]) => void; invalid?: boolean; disabled?: boolean;
  /** Picked types that cannot be unticked (they serve a mapped service): type id -> the reason shown on hover. */
  held?: Record<string, string>;
  onHeldClick?: (value: string) => void;
}) {
  const { value, onChange, held } = props;
  const { open, pos, trigRef, panelRef, show, close } = usePickerPanel(TYPE_PANEL_MAX_H, TYPE_PANEL_MIN_W);
  const picked = useMemo(() => new Set(value), [value]);
  const isHeld = (v: string) => !!held?.[v] && picked.has(v);
  const labelOf = (v: string) => SUPPLIER_TYPE_OPTS.find(o => o.value === v)?.label ?? v;
  const toggleOpt = (v: string) => onChange(picked.has(v) ? value.filter(x => x !== v) : [...value, v]);
  const kept = value.filter(isHeld);

  const opt = (o: SupplierTypeOpt, sub: boolean) => {
    const on = picked.has(o.value);
    const off = !!o.off && !on;
    const lock = isHeld(o.value);
    return (
      <button key={o.value} type="button" role="option" aria-selected={on} aria-disabled={off || lock || undefined}
        title={off ? 'Not available yet' : lock ? held![o.value] : undefined}
        className={`sup-seg-opt${sub ? ' is-sub' : ''}${on ? ' is-on' : ''}${off ? ' is-off' : ''}${lock ? ' is-held' : ''}`}
        onClick={() => { if (lock) props.onHeldClick?.(o.value); else if (!off) toggleOpt(o.value); }}>
        <span className="sup-seg-box">{MAP_ICO.check}</span>
        <span className="sup-seg-opt__t">{o.label}</span>
      </button>
    );
  };

  return (
    <>
      <button ref={trigRef} type="button" className={`sup-pick sup-seg${open ? ' is-open' : ''}${props.invalid ? ' is-invalid' : ''}`}
        disabled={props.disabled} onClick={() => (open ? close() : show())} aria-haspopup="listbox" aria-expanded={open}>
        {value.length === 0 ? <span className="sup-pick__ph">Select Supplier Type</span> : (
          <span className="sup-pick__val">
            {value.slice(0, SEG_TAGS_SHOWN).map(v => <span key={v} className="sup-seg__tag" title={labelOf(v)}><span>{labelOf(v)}</span></span>)}
            {value.length > SEG_TAGS_SHOWN && <span className="sup-seg__more">+{value.length - SEG_TAGS_SHOWN}</span>}
          </span>
        )}
        <span className="sup-pick__chev" aria-hidden>{MAP_ICO.chev}</span>
      </button>
      {open && pos && createPortal((
        <div ref={panelRef} className="sup-pick-panel" style={{ ...pos, maxHeight: TYPE_PANEL_MAX_H }}>
          <div className="sup-pick-panel__list" role="listbox" aria-label="Supplier Type" aria-multiselectable="true">
            {SUPPLIER_TYPE_TREE.map(n => 'group' in n ? (
              <div key={n.group} role="group" aria-label={n.group}>
                <div className="sup-seg-grp">{n.group}</div>
                {n.items.map(o => opt(o, true))}
              </div>
            ) : opt(n, false))}
          </div>
          <div className="sup-seg-ft">
            <span>{value.length} selected</span>
            <button type="button" className="sup-seg-ft__clr" onClick={() => onChange(kept)} disabled={value.length === kept.length}>Clear</button>
            <button type="button" className="sup-seg-ft__done" onClick={() => close(true)}>Done</button>
          </div>
        </div>
      ), document.body)}
    </>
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

