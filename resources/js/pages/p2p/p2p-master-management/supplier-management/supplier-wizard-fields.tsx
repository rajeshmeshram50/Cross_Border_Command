/* Add / Edit Supplier wizard form pieces: the contact number input and Add Contact Person popup, the
   Supplier Type and Segment pickers, City, the locked-field wrapper, the stage header, the step
   skeletons and the step-3 product table. Moved out of AddVendorModal.tsx as is. */
import { useMemo, useState, type ReactNode } from 'react';
import { MasterInput, MkSr, MkDash, MkTag, MkCodeChip, MkActions, MkAction, MkRow } from '../../../../components/master-kit';
import SegmentBadge, { SegmentNameBadge } from '../../../../components/ui/SegmentBadge';
import { createPortal } from 'react-dom';
import { useConfirm } from '../../../../contexts/ConfirmContext';
import { Shimmer } from '../../../../components/ui/Shimmer';
import { formatProductCode } from '../../../../utils/formatProductCode';
import { FORM_NOTE, Field, MAP_ICO, MAP_ROW_ICO, MapFormFrame, usePickerPanel, type ProductMappingRow } from './supplier-map-kit';
import { ClippedName, type FieldErrs, KycTable, SectionCard, SVW_ICO, UploadField } from './supplier-wizard-ui';
import { sanitizeKycAlpha, sanitizeKycDesignation } from './SupplierKyc';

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

export const digitsOnly = (raw: string, max = 15): string => (raw || '').replace(/\D/g, '').slice(0, max);

/** Contact number (Figma: one plain box). Digits only - 10 for an Indian supplier, up to 15 otherwise. */
export function ContactNoInput(props: { value: string; onChange: (next: string) => void; isIndia: boolean }) {
  const max = props.isIndia ? 10 : 15;
  return (
    <MasterInput
      type="tel"
      placeholder="Enter contact number"
      inputMode="numeric"
      maxLength={max}
      value={props.value}
      onChange={e => props.onChange(digitsOnly(e.target.value, max))}
    />
  );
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

export type ContactDraft = {
  name: string;
  designation: string;
  phone: string;
  email: string;
  whatsapp: boolean;
  attachmentName: string;
  attachmentFile?: File | null;
  attachmentPath?: string;
  attachmentUrl?: string;
};
export function ContactAddPopup(props: {
  draft: ContactDraft;
  setDraft: (next: ContactDraft) => void;
  onClose: () => void;
  /** Resolves with the server's field errors when it refused the save. */
  onSave: () => void | Promise<void | FieldErrs>;
  /** Editing a saved contact: "Edit Contact Person" / "Update Contact". */
  isEdit?: boolean;
  isIndia?: boolean;
  supplierName?: string;
}) {
  const { draft, setDraft, onClose, onSave, isEdit, isIndia = false } = props;
  const confirm = useConfirm();
  const set = <K extends keyof ContactDraft>(k: K, v: ContactDraft[K]) => setDraft({ ...draft, [k]: v });
  const [errors, setErrors] = useState<{ name?: string; designation?: string; phone?: string; email?: string }>({});
  const handleNameChange = (raw: string) => {
    const { cleaned, error } = sanitizeKycAlpha(raw, 60);
    setDraft({ ...draft, name: cleaned });
    setErrors(prev => ({ ...prev, name: error }));
  };
  const handleDesignationChange = (raw: string) => {
    const { cleaned, error } = sanitizeKycDesignation(raw, 60);
    setDraft({ ...draft, designation: cleaned });
    setErrors(prev => ({ ...prev, designation: error }));
  };
  /* Required fields are checked first; nothing is saved until they are filled. */
  const save = async () => {
    const errs: typeof errors = { ...errors };
    errs.name        = draft.name.trim()        ? errs.name        : 'Contact Person Name is required';
    errs.designation = draft.designation.trim() ? errs.designation : 'Designation is required';
    errs.phone       = draft.phone.trim()       ? undefined        : 'Contact No is required';
    errs.email       = draft.email.trim()       ? undefined        : 'Email is required';
    setErrors(errs);
    if (Object.values(errs).some(Boolean)) return;
    const serverErrs = await onSave();
    if (serverErrs && Object.keys(serverErrs).length) setErrors(prev => ({ ...prev, ...serverErrs }));
  };
  const pickCard = async (f: File | null) => {
    if (!f && (draft.attachmentFile || draft.attachmentPath)) {
      const ok = await confirm({
        title: 'Remove Attachment?',
        message: 'This attachment will be removed from this contact person. It is deleted for good once you save.',
        confirmLabel: 'Remove',
        cancelLabel: 'Cancel',
        tone: 'danger',
        icon: 'delete-bin-line',
      });
      if (!ok) return;
    }
    setDraft({ ...draft, attachmentFile: f, attachmentName: f?.name ?? '', attachmentPath: f ? draft.attachmentPath : undefined });
  };
  /* Figma: Contact Person Details (name, designation, number / email, WhatsApp) and Business Card. */
  return (
    <MapFormFrame
      wide
      title={isEdit ? 'Edit Contact Person' : 'Add Contact Person'}
      sub={`${isEdit ? 'Update this' : 'Add a'} point of contact for ${props.supplierName ?? 'this supplier'}`}
      icon={SVW_ICO.addUser}
      saveLabel={isEdit ? 'Update Contact' : 'Save Contact'}
      note={FORM_NOTE.required}
      onClose={onClose}
      onSave={save}
    >
      <SectionCard icon={SVW_ICO.user} title="Contact Person Details" subtitle="Name, designation and how to reach this person">
        <div className="avm-grid-3">
          <Field label="Contact Person Name" required error={errors.name}>
            <MasterInput placeholder="Enter name" value={draft.name} maxLength={60} onChange={e => handleNameChange(e.target.value)} />
          </Field>
          <Field label="Designation" required error={errors.designation}>
            <MasterInput placeholder="Enter designation" value={draft.designation} maxLength={60} onChange={e => handleDesignationChange(e.target.value)} />
          </Field>
          <Field label="Contact No" required error={errors.phone}>
            <ContactNoInput value={draft.phone} isIndia={isIndia} onChange={(v) => { set('phone', v); setErrors(prev => ({ ...prev, phone: undefined })); }} />
          </Field>
          <Field label="Email" required error={errors.email}>
            <MasterInput placeholder="Enter email" value={draft.email} onChange={e => { set('email', e.target.value.toLowerCase()); setErrors(prev => ({ ...prev, email: undefined })); }} />
          </Field>
          <Field label="WhatsApp Enabled?">
            <button type="button" role="switch" aria-checked={draft.whatsapp} className={`avm-wa-switch${draft.whatsapp ? ' is-on' : ''}`} onClick={() => set('whatsapp', !draft.whatsapp)}>
              <span className="avm-wa-switch__track"><span className="avm-wa-switch__knob" /></span>
              <span className="avm-wa-switch__lbl">{draft.whatsapp ? 'Enabled' : 'Disabled'}</span>
            </button>
          </Field>
        </div>
      </SectionCard>
      <SectionCard icon={SVW_ICO.clip} title="Business Card" subtitle="Optional — attach the contact person’s business card">
        <Field label="Attachment (Business Card)" hint="Optional">
          <UploadField
            file={draft.attachmentFile ?? null}
            existingPath={draft.attachmentFile ? undefined : draft.attachmentPath}
            existingUrl={draft.attachmentFile ? undefined : draft.attachmentUrl}
            existingName={draft.attachmentFile ? undefined : (draft.attachmentName || undefined)}
            onPick={pickCard}
            prompt="Click to upload business card"
            camera={{ title: 'Take a photo of the business card', subject: 'business card', namePrefix: 'business-card' }}
          />
        </Field>
      </SectionCard>
    </MapFormFrame>
  );
}

/** "Durgesh Urkude" -> "DU" (the contact row's avatar). */
export const initialsOf = (name: string) =>
  name.trim().split(/\s+/).map(w => w[0] ?? '').join('').slice(0, 2).toUpperCase() || '?';

/** One stage card of the wizard (Figma sf-stage-card): current = teal, done = green with a tick. */
export function WizardStage(props: { n: number; title: string; sub: string; current: number; icon: ReactNode }) {
  const done = props.current > props.n;
  const current = props.current === props.n;
  return (
    <div className={`svw-stage${current ? ' is-current' : ''}${done ? ' is-done' : ''}`}>
      <div className="svw-stage-ico">
        {done ? SVW_ICO.check : props.icon}
        <span className="svw-stage-num">{done ? '✓' : props.n}</span>
      </div>
      <div className="svw-stage-txt">
        <div className="svw-stage-name">{props.title}</div>
        <div className="svw-stage-desc">{props.sub}</div>
      </div>
      {current && <span className="svw-stage-flag">In Progress</span>}
      {done && <span className="svw-stage-flag svw-stage-flag--done">Completed</span>}
    </div>
  );
}

export function SkelField({ label = 60 }: { label?: number }) {
  return (
    <div className="mk-f">
      <Shimmer width={`${label}%`} height={10} radius={4} />
      <Shimmer width="100%" height={38} radius={10} />
    </div>
  );
}

export function Step1ContactSkeleton() {
  return (
    <>
      <SectionCard stacked icon={SVW_ICO.addUserSm} title="Contact Persons Details" subtitle="Points of contact for this supplier"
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
          {[52, 62, 46, 50, 58, 40, 56, 60, 64].map((w, i) => <SkelField key={i} label={w} />)}
        </div>
      </SectionCard>
      <SectionCard icon={<i className="ri-map-pin-line" />} title="Supplier Address Details" subtitle="Registered office and location">
        <div className="avm-grid-2" style={{ gridTemplateColumns: '1fr' }}><SkelField label={28} /></div>
        <div className="avm-grid-4">
          {[42, 38, 52, 30].map((w, i) => <SkelField key={i} label={w} />)}
        </div>
        <div className="avm-grid-2">
          {[46, 40].map((w, i) => <SkelField key={i} label={w} />)}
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

/* Supplier Type (Figma sfTypeOpen / sfTypeRender / sfTypePaint): the Segment picker's trigger, panel and
   rows - checkboxes, group headings with indented sub-types, "N selected" with Clear / Done. The trigger
   shows the first two picks as plain tags and "+N" for the rest. */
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

/** Products step table (wizard step 3, kept for the product-mapping integration): price, GST and total per product. */
export function ProductMappingTable(props: { rows: ProductMappingRow[]; onRemove: (id: string) => void; onEdit?: (id: string) => void; busy?: boolean; readOnly?: boolean; allowRemove?: boolean; srOffset?: number }) {
  const money = (n: number) => <span className="avm-num">₹{n.toFixed(2)}</span>;
  return (
    <KycTable<ProductMappingRow> rows={props.rows} rowKey={r => r.id}
      empty={props.readOnly
        ? 'No products mapped to this supplier yet.'
        : 'No products mapped yet. Use “+ Add More Products” to link this supplier to one or more products.'}
      columns={[
        { key: 'sr', label: 'Sr No', width: 60, render: (_r, i) => <MkSr n={(props.srOffset ?? 0) + i + 1} pad /> },
        { key: 'name', label: 'Product', width: 180, align: 'left', render: r => <ClippedName text={r.productName} /> },
        { key: 'code', label: 'Code', width: 120, render: r => <MkCodeChip>{formatProductCode(r.productCode) || r.productCode}</MkCodeChip> },
        { key: 'hsn', label: 'HSN/SAC', width: 100, render: r => r.hsnSacCode ? <span className="svw-mono">{r.hsnSacCode}</span> : <MkDash /> },
        { key: 'seg', label: 'Segment', width: 200, render: r => {
          if (!r.segment) return <MkDash />;
          const name = r.segment.split(' · ')[0];
          return (
            <MkRow>
              <MkTag title={name}>{name}</MkTag>
              {r.segmentReg ? <SegmentBadge status={r.segmentReg} /> : <SegmentNameBadge name={name} style={{ marginLeft: 0 }} />}
            </MkRow>
          );
        } },
        { key: 'price', label: 'Price (₹)', width: 100, render: r => money(r.purchasePrice) },
        { key: 'gstp', label: 'GST %', width: 80, render: r => Number.isFinite(r.gstPercentage) ? `${r.gstPercentage.toFixed(2)}%` : <MkDash /> },
        { key: 'gst', label: 'GST (₹)', width: 100, render: r => money(r.gstAmount) },
        { key: 'total', label: 'Total (₹)', width: 110, render: r => <b>{money(r.totalAmount)}</b> },
        !props.readOnly && { key: 'act', label: 'Actions', width: 100, render: r => (
          <MkActions>
            {props.onEdit && <MkAction label="Edit product" icon={MAP_ROW_ICO.edit} disabled={props.busy} onClick={() => props.onEdit?.(r.id)} />}
            {props.allowRemove !== false && <MkAction soft label="Remove product" icon={MAP_ROW_ICO.bin} disabled={props.busy} onClick={() => props.onRemove(r.id)} />}
          </MkActions>
        ) },
      ]} />
  );
}

export function CityField(props: { value: string; error?: string; onChange: (v: string) => void }) {
  return (
    <Field label="City" required error={props.error}>
      <MasterInput
        placeholder="e.g. Pune"
        value={props.value}
        maxLength={60}
        onChange={e => props.onChange(e.target.value)}
      />
    </Field>
  );
}

/* Supplier Segment picker (Figma sfSegOpen / sfSegRender / sfSegPaint): the Product Name picker's trigger
   and panel, multi-select - a checkbox, code chip, name and regulatory badge per row, "N selected" with
   Clear / Done at the foot. The trigger shows the first two picks as tags and "+N" for the rest. */
export type SegmentPickOpt = { value: string; label: string; code?: string; reg?: string };
export const SEG_PANEL_MAX_H = 340;
export const SEG_PANEL_MIN_W = 420;
export const SEG_TAGS_SHOWN = 2;
export const isHighReg = (reg?: string) => (reg ?? '').toLowerCase().startsWith('high');

export function SegmentPicker(props: {
  value: string[];
  options: SegmentPickOpt[];
  onChange: (value: string[]) => void;
  placeholder: string;
  /** Segments that cannot be added (no matching document rule); a picked one can still be removed. */
  disabledValues?: string[];
  disabledHint?: string;
  /** Extra badges after the name (the Domestic / International rule tags). */
  extraBadges?: (value: string) => ReactNode;
  invalid?: boolean;
}) {
  const { open, pos, trigRef, panelRef, show, close } = usePickerPanel(SEG_PANEL_MAX_H, SEG_PANEL_MIN_W);
  const [q, setQ] = useState('');
  const picked = useMemo(() => new Set(props.value), [props.value]);
  const blocked = useMemo(() => new Set(props.disabledValues ?? []), [props.disabledValues]);
  const chosen = useMemo(() => {
    const byValue = new Map(props.options.map(o => [o.value, o]));
    return props.value.map(v => byValue.get(v)).filter((o): o is SegmentPickOpt => !!o);
  }, [props.options, props.value]);

  const s = q.trim().toLowerCase();
  const list = useMemo(
    () => (s ? props.options.filter(o => `${o.code ?? ''} ${o.label}`.toLowerCase().includes(s)) : props.options),
    [props.options, s]);

  const toggleOpt = (v: string) => {
    if (picked.has(v)) props.onChange(props.value.filter(x => x !== v));
    else if (!blocked.has(v)) props.onChange([...props.value, v]);
  };

  return (
    <>
      <button ref={trigRef} type="button" className={`sup-pick sup-seg${open ? ' is-open' : ''}${props.invalid ? ' is-invalid' : ''}`}
        onClick={() => { if (open) close(); else { setQ(''); show(); } }} aria-haspopup="listbox" aria-expanded={open}>
        {chosen.length === 0 ? <span className="sup-pick__ph">{props.placeholder}</span> : (
          <span className="sup-pick__val">
            {chosen.slice(0, SEG_TAGS_SHOWN).map(o => (
              <span key={o.value} className="sup-seg__tag" title={o.label}>{o.code && <b>{o.code}</b>}<span>{o.label}</span></span>
            ))}
            {chosen.length > SEG_TAGS_SHOWN && <span className="sup-seg__more">+{chosen.length - SEG_TAGS_SHOWN}</span>}
          </span>
        )}
        <span className="sup-pick__chev" aria-hidden>{MAP_ICO.chev}</span>
      </button>
      {open && pos && createPortal((
        <div ref={panelRef} className="sup-pick-panel" style={{ ...pos, maxHeight: SEG_PANEL_MAX_H }}>
          <label className="sup-pick-panel__search">
            {MAP_ICO.search}
            <input type="text" autoFocus autoComplete="off" placeholder="Search segment ID or name" aria-label="Search segments"
              value={q} onChange={e => setQ(e.target.value)} />
          </label>
          <div className="sup-pick-panel__list" role="listbox" aria-multiselectable="true">
            {list.length === 0 ? (
              <div className="sup-pick-panel__empty">{s ? 'No segments match' : 'No segments yet'}</div>
            ) : <>
              <div className="sup-seg-grp">Segments</div>
              {list.map(o => {
                const on = picked.has(o.value);
                const off = !on && blocked.has(o.value);
                return (
                  <button key={o.value} type="button" role="option" aria-selected={on} aria-disabled={off || undefined}
                    className={`sup-seg-opt${on ? ' is-on' : ''}${off ? ' is-off' : ''}`}
                    title={off && props.disabledHint ? `${o.label} — ${props.disabledHint}` : undefined}
                    onClick={() => toggleOpt(o.value)}>
                    <span className="sup-seg-box">{MAP_ICO.check}</span>
                    {o.code && <span className="sup-seg-code">{o.code}</span>}
                    <span className="sup-seg-opt__t">{o.label}</span>
                    {props.extraBadges?.(o.value)}
                    {o.reg && <span className={`sup-seg-reg ${isHighReg(o.reg) ? 'is-hi' : 'is-lo'}`}>{isHighReg(o.reg) ? 'High' : 'Low'} Regulatory</span>}
                  </button>
                );
              })}
            </>}
          </div>
          <div className="sup-seg-ft">
            <span>{props.value.length} selected</span>
            <button type="button" className="sup-seg-ft__clr" onClick={() => props.onChange([])} disabled={props.value.length === 0}>Clear</button>
            <button type="button" className="sup-seg-ft__done" onClick={() => close(true)}>Done</button>
          </div>
        </div>
      ), document.body)}
    </>
  );
}
