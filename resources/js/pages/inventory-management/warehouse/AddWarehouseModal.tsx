import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useScrollLock } from '../../../hooks/useScrollLock';
import { resolveFileUrl } from '../../../utils/resolveFileUrl';
import { downloadFile, saveBlob } from '../../../utils/downloadFile';
import { useToast } from '../../../contexts/ToastContext';
import { useBranchSwitcher } from '../../../contexts/BranchSwitcherContext';
import '../../p2p/p2p-detail.css';
import '../../p2p/purchase-management/order/create-po/create-po.css';
import './warehouse-master.css';
import { Field, EditSelect } from '../../p2p/purchase-management/order/create-po/form-fields';
import { AreaUnitPicker, AREA_LABEL, areaText, convertTyped, fromSqft, toSqft, type AreaUnit } from '../area-unit';
import {
  WarehouseApiError, warehouseApi,
  type LookupOption, type Warehouse, type WarehousePayload, type WarehouseType,
} from './warehouse-data';
const CameraCaptureModal = lazy(() =>
  import('../../p2p/purchase-management/order/physical-inspection/CameraCaptureModal'));

const Ico = (d: ReactNode, size = 14) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>
);
const IcoWarehouse = (p: { size?: number }) => Ico(
  <><path d="M3 21V9l9-6 9 6v12" /><path d="M9 21v-7h6v7" /><line x1="3" y1="21" x2="21" y2="21" /></>,
  p.size ?? 14,
);
const IcoPin = () => Ico(
  <><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" /><circle cx="12" cy="10" r="3" /></>, 14,
);
const IcoUser = () => Ico(
  <><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></>, 14,
);
const IcoClip = () => Ico(
  <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />, 14,
);
const IcoX = (p: { size?: number }) => Ico(
  <><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></>, p.size ?? 16,
);
const IcoCheck = () => Ico(<polyline points="20 6 9 17 4 12" />, 14);
const IcoEye = () => Ico(
  <><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7z" /><circle cx="12" cy="12" r="3" /></>, 13,
);
const IcoDown = () => Ico(
  <><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" />
    <line x1="12" y1="15" x2="12" y2="3" /></>, 13,
);
const IcoInfo = () => Ico(
  <><circle cx="12" cy="12" r="10" /><line x1="12" y1="8" x2="12" y2="12" />
    <line x1="12" y1="16" x2="12.01" y2="16" /></>, 13,
);
const ICON_UPLOAD = Ico(
  <><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="17 8 12 3 7 8" />
    <line x1="12" y1="3" x2="12" y2="15" /></>, 15,
);
const ICON_CAMERA = Ico(
  <><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
    <circle cx="12" cy="13" r="4" /></>, 15,
);

const TYPE_LABEL: Record<WarehouseType, string> = {
  own: 'Own Warehouse',
  tpl: 'Third-Party Warehouse',
};
const TYPE_OPTIONS = [TYPE_LABEL.own, TYPE_LABEL.tpl];

interface Draft {
  type: string;
  name: string;
  area: string;
  address: string;
  country: string;
  state: string;
  city: string;
  pin: string;
  map: string;
  contact: string;
  mobile: string;
  email: string;
  card: string;
}

const EMPTY: Draft = {
  type: '', name: '', area: '', address: '', country: 'India', state: '',
  city: '', pin: '', map: '', contact: '', mobile: '', email: '', card: '',
};

const FIELD_FOR: Record<string, keyof Draft> = {
  wh_name: 'name', wh_type: 'type', area_sqft: 'area', address: 'address', country_id: 'country',
  state_id: 'state', state_name: 'state', city: 'city', pincode: 'pin', map_url: 'map',
  contact_person: 'contact', contact_dial: 'mobile', contact_mobile: 'mobile', contact_email: 'email', card: 'card',
};

/* Field names as the form labels them, so the save toast can say WHICH field
   is wrong instead of a bare count (CS-939 #9). */
const FIELD_LABEL: Record<keyof Draft, string> = {
  name: 'Warehouse Name', type: 'Warehouse Type', area: 'Area', address: 'Warehouse Address',
  country: 'Country', state: 'State', city: 'City', pin: 'Pin Code', map: 'Google Location Link',
  contact: 'Contact Person', mobile: 'Mobile Number', email: 'Email', card: 'Attachment',
};


function validate(d: Draft, hasStates: boolean, minArea = 0, u: AreaUnit = 'sqft'): Partial<Record<keyof Draft, string>> {
  const e: Partial<Record<keyof Draft, string>> = {};
  const india = d.country === 'India';
  if (!d.type) e.type = 'Select the warehouse type';
  if (!d.name.trim()) e.name = 'Enter the warehouse name';
  // d.area is in the picked unit; minArea (zones' total) is in sq ft.
  const sqft = toSqft(Number(d.area), u);
  if (!(sqft > 0)) e.area = 'Enter the warehouse area';
  // CS-939: the area may grow or shrink, but not below what the zones hold.
  // Compared at the unit's own rounding, so the shown minimum itself passes.
  else if (minArea > 0 && Number(d.area) < (u === 'sqft' ? minArea : fromSqft(minArea, u))) e.area = `Area cannot be less than ${areaText(minArea, u)} already allocated to zones`;
  if (!d.address.trim()) e.address = 'Enter the warehouse address';
  if (!d.country) e.country = 'Select the country';
  if (!d.state.trim()) e.state = hasStates ? 'Select the state' : 'Enter the state';
  const city = d.city.trim();
  if (!city) e.city = 'Enter the city';
  else if (!/^\p{L}[\p{L}\p{M}\s.'(),-]*$/u.test(city)) e.city = 'City must contain letters only — no numbers or symbols';
  const pin = d.pin.trim();
  if (!pin) e.pin = 'Enter the pin code';
  else if (india && !/^[1-9]\d{5}$/.test(pin)) e.pin = 'Pin code must be 6 digits';
  const contact = d.contact.trim();
  if (!contact) e.contact = 'Enter the contact person’s name';
  else if (!/^\p{L}[\p{L}\p{M}\s.'-]*$/u.test(contact)) e.contact = 'Contact person must contain letters only — no numbers or symbols';
  const mobile = d.mobile.replace(/[\s-]/g, '');
  if (!mobile) e.mobile = 'Enter the mobile number';
  /* India is the one country whose numbering this form actually knows: a
     +91 mobile is ten digits and starts 6-9. Everywhere else the form has no
     dial code and no national format to check against, so it only asks for a
     plausible length - 7 covers the shortest national numbers, 13 the longest
     with a country code typed in. 6-15 let a 15-digit number through, which
     is longer than E.164 allows for the whole number including its code. */
  /* Two messages, because the rule has two halves and one message could only
     ever name one of them. "3534534345" IS ten digits, so being told to enter
     a valid 10-digit number reads as though the form cannot count - and from
     the outside it looks like the starting-digit rule was never written
     (CS-939 #9). The length is checked first so the message names the problem
     the user can see; only once the length is right does the first digit
     become the thing that is wrong. */
  else if (india && !/^\d{10}$/.test(mobile)) e.mobile = `Mobile Number must be exactly 10 digits (after +91) — you entered ${mobile.length}`;
  else if (india && !/^[6-9]/.test(mobile)) e.mobile = `Mobile Number must start with 6, 7, 8 or 9 — Indian mobile numbers do not begin with ${mobile[0]}`;
  else if (!india && !/^\d{7,13}$/.test(mobile)) e.mobile = 'Enter a mobile number of 7 to 13 digits';
  if (!d.email.trim()) e.email = 'Enter the email address';
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email.trim())) e.email = 'Enter a valid email address';
  if (d.map.trim() && !/^https?:\/\/\S+$/i.test(d.map.trim())) e.map = 'Enter a valid link starting with https://';
  return e;
}

export default function AddWarehouseModal({ warehouse, onClose, onSaved }: {
  warehouse?: Warehouse;
  onClose: () => void;
  onSaved?: (warehouse: Warehouse) => void;
}) {
  const editing = !!warehouse;
  /* The location settles once the first zone is built: the address is not a
     label — the goods are physically in that city, under that state's tax
     code, and they do not move because a dropdown changed.

     The AREA stays editable (CS-939), floored at what the zones already claim,
     since a zone is allocated against it. The server refuses both
     (WarehouseController::guardSettled / guardArea); this says so before the
     form is sent rather than after. */
  const zoneCount = editing ? (warehouse!.zones ?? 0) : 0;
  const settled = zoneCount > 0;
  const allocatedArea = editing ? (warehouse!.zonesArea ?? 0) : 0;
  /* Said ONCE, when the field is touched — not standing under all four.
     The same sentence printed four times reads as four problems, and it pushes
     the form apart while saying nothing the user asked. A locked control that
     answers when you click it is quieter and arrives at the moment the question
     is actually being asked. */
  const lockedNote = () => toast.info(
    'Settled once zones exist',
    zoneCount + (zoneCount === 1 ? ' zone is' : ' zones are')
      + ' allocated against this warehouse, so its location can no longer change.'
      + ' Remove the zones first, or raise a new warehouse.',
  );
  const toast = useToast();
  useScrollLock(true, '.whm-addmdl');

  const [d, setD] = useState<Draft>(() => (warehouse
    ? {
      type: TYPE_LABEL[warehouse.type], name: warehouse.name, area: String(warehouse.area),
      address: warehouse.address, country: warehouse.country, state: warehouse.state,
      city: warehouse.city, pin: warehouse.pin, map: warehouse.map,
      contact: warehouse.contact, mobile: warehouse.mobile.replace(/^\+91\s*/, ''),
      email: warehouse.email, card: warehouse.cardName ?? '',
    }
    : EMPTY));
  const set = (p: Partial<Draft>) => setD(prev => ({ ...prev, ...p }));
  // The unit d.area is typed in; an existing warehouse opens in Sq. Ft, as stored.
  const [areaUnit, setAreaUnit] = useState<AreaUnit>('sqft');
  const changeAreaUnit = (next: AreaUnit) => {
    setD(prev => ({ ...prev, area: convertTyped(prev.area, areaUnit, next) }));
    setAreaUnit(next);
  };

  const [cardFile, setCardFile] = useState<File | null>(null);
  /* CS-939: an attachment could be removed but never looked at. Two cases
     and they resolve differently - a file just picked exists only in the
     browser and is previewed from a blob URL, while one already saved comes
     back as a storage path and goes through resolveFileUrl. The blob is
     revoked when it changes or the dialog closes: an object URL pins the
     whole file in memory until it is released. */
  const cardHref = useMemo(
    () => (cardFile ? URL.createObjectURL(cardFile) : resolveFileUrl(warehouse?.cardUrl)),
    [cardFile, warehouse?.cardUrl],
  );
  useEffect(() => {
    if (!cardFile) return;
    return () => URL.revokeObjectURL(cardHref);
  }, [cardFile, cardHref]);
  const downloadCard = async () => {
    const name = d.card || 'attachment';
    if (cardFile || !warehouse?.apiId) return downloadFile(cardHref, name);
    try {
      saveBlob(await warehouseApi.card(warehouse.apiId), name);
    } catch {
      void downloadFile(cardHref, name);
    }
  };
  const [saving, setSaving] = useState(false);
  const { selectedBranchId } = useBranchSwitcher();

  const [countries, setCountries] = useState<LookupOption[]>([]);
  useEffect(() => {
    warehouseApi.countries().then(setCountries).catch(() => {
      toast.error('Could not load countries', 'Close the form and open it again.');
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const countryId = useMemo(
    () => countries.find(c => c.name === d.country)?.id
      ?? (warehouse && warehouse.country === d.country ? warehouse.countryId ?? undefined : undefined),
    [countries, d.country, warehouse],
  );

  const [states, setStates] = useState<LookupOption[]>([]);
  const [statesFor, setStatesFor] = useState<number | null>(null);
  useEffect(() => {
    if (!countryId) { setStates([]); setStatesFor(null); return; }
    let live = true;
    warehouseApi.states(countryId)
      .then(list => { if (live) { setStates(list); setStatesFor(countryId); } })
      .catch(() => { if (live) { setStates([]); setStatesFor(countryId); } });
    return () => { live = false; };
  }, [countryId]);
  const hasStates = states.length > 0;
  /* The country is chosen but its states have not landed yet. The save
     already refused this case and raised "Still loading states" (CS-939
     #12) - but a refusal after the click is a dead end: the user did the
     right thing and got told off for it. Stated once here so the button can
     be unavailable while it is true, and the toast is left only for the
     race between the click and the response. */
  const statesLoading = !!countryId && statesFor !== countryId;

  const [errors, setErrors] = useState<Partial<Record<keyof Draft, string>>>({});
  const clear = (k: keyof Draft) => setErrors(e => (e[k] ? { ...e, [k]: undefined } : e));

  const cardRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  /* The attachment field, so the menu can be placed against it. */
  const dropRef = useRef<HTMLDivElement>(null);
  const [pickAt, setPickAt] = useState<{ top: number; left: number; width: number } | null>(null);

  /* Below the field when there is room, above it when there is not — in a
     dialog this close to the bottom of the screen, there often is not. */
  const openPicker = () => {
    const r = dropRef.current?.getBoundingClientRect();
    if (!r) return;
    const H = 158;
    const below = r.bottom + 6 + H <= window.innerHeight - 12;
    setPickAt({
      top: below ? r.bottom + 6 : Math.max(12, r.top - H - 6),
      left: r.left,
      width: Math.min(320, Math.max(268, r.width)),
    });
  };

  /* A portalled menu does not travel with its field, so it closes rather than
     drifting away from it. */
  useEffect(() => {
    if (!pickAt) return;
    const close = () => setPickAt(null);
    const onDown = (e: MouseEvent) => {
      const t = e.target as Element | null;
      if (t?.closest?.('.arf-att') || (t && dropRef.current?.contains(t))) return;
      close();
    };
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    document.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
      document.removeEventListener('mousedown', onDown);
    };
  }, [pickAt]);
  const [camOpen, setCamOpen] = useState(false);

  useEffect(() => { cardRef.current?.focus(); }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || saving) return;
      /* The menu and the camera close first — Escape should back out one
         layer at a time, not throw the whole form away. */
      if (pickAt) { setPickAt(null); return; }
      if (camOpen) return;
      onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, pickAt, camOpen, saving]);

  const [nextCode, setNextCode] = useState<string | null>(null);
  useEffect(() => {
    if (editing) return;
    let live = true;
    warehouseApi.nextCode()
      .then(code => { if (live) setNextCode(code || 'Assigned on save'); })
      .catch(() => { if (live) setNextCode('Assigned on save'); });
    return () => { live = false; };
  }, [editing]);

  const id = editing ? warehouse!.id : (nextCode ?? 'Loading…');
  const india = d.country === 'India';

  const save = async () => {
    if (saving) return;
    /* Until the country's states arrive, hasStates is false and the state
       would go up as free text with no id — moving the warehouse off the
       States master, or tripping "State cannot be changed" on one with zones. */
    if (countryId && statesFor !== countryId) {
      toast.error('Still loading states', 'Try again in a moment.');
      return;
    }
    const e = validate(d, hasStates, allocatedArea, areaUnit);
    if (!e.country && !countryId) e.country = 'Select the country';
    const stateId = hasStates ? states.find(x => x.name === d.state)?.id : undefined;
    if (!e.state && hasStates && !stateId) e.state = 'Select the state';
    setErrors(e);
    const bad = (Object.keys(e) as (keyof Draft)[]).filter(k => e[k]);
    if (bad.length) {
      /* One bad field: name it and give its exact message. Several: name them
         all - "each one is marked below" told the user nothing about what. */
      if (bad.length === 1) toast.error(`Check ${FIELD_LABEL[bad[0]]}`, e[bad[0]]!);
      else toast.error(`${bad.length} fields need attention`, bad.map(k => FIELD_LABEL[k]).join(', '));
      document.querySelector('.whm-addmdl .cpf-err')
        ?.closest('.spi-dt-field')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }
    const payload: WarehousePayload = {
      wh_name: d.name.trim(),
      wh_type: d.type === TYPE_LABEL.tpl ? 'tpl' : 'own',
      // Always sent in sq ft; an area at the zones' minimum sends that exact figure.
      area_sqft: areaUnit === 'sqft'
        ? Number(d.area)
        : allocatedArea > 0 && Number(d.area) === fromSqft(allocatedArea, areaUnit)
          ? allocatedArea
          : Math.round(toSqft(Number(d.area), areaUnit) * 100) / 100,
      address: d.address.trim(),
      country_id: countryId!,
      state_id: stateId ?? null,
      state_name: stateId ? null : d.state.trim(),
      city: d.city.trim(),
      pincode: d.pin.trim(),
      map_url: d.map.trim() || null,
      contact_person: d.contact.trim(),
      /* No dial code outside India. It used to carry the stored one forward,
         so a warehouse edited from India to elsewhere kept +91 against a
         number that was no longer Indian. */
      contact_dial: india ? '+91' : null,
      contact_mobile: d.mobile.replace(/[\s-]/g, ''),
      contact_email: d.email.trim(),
      card: cardFile,
      // A POST gets no branch from the Axios interceptor; the server needs one.
      ...(editing ? {} : { branch_id: selectedBranchId }),
    };

    setSaving(true);
    try {
      const saved = editing && warehouse!.apiId
        ? await warehouseApi.update(warehouse!.apiId, payload)
        : await warehouseApi.create(payload);
      toast.success(`${saved.id} · ${saved.name} ${editing ? 'updated' : 'added'}`);
      onSaved?.(saved);
      onClose();
    } catch (err) {
      if (err instanceof WarehouseApiError) {
        const next: Partial<Record<keyof Draft, string>> = {};
        for (const [k, msgs] of Object.entries(err.fieldErrors)) {
          const f = FIELD_FOR[k];
          if (f && !next[f]) next[f] = msgs[0];
        }
        setErrors(next);
        toast.error(editing ? 'Could not update the warehouse' : 'Could not create the warehouse',
          Object.values(next)[0] ?? err.message);
      } else {
        toast.error('Could not save the warehouse', 'Please try again.');
      }
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    /* No backdrop-click close. The form holds unsaved input, and a stray
       click outside it must not throw that away — the dialog closes only
       through the X or Cancel. */
    <div className="spi-mdl-backdrop whm-backdrop">
      <div
        className="spi-mdl whm-addmdl"
        role="dialog" aria-modal="true" aria-labelledby="whm-add-title"
        tabIndex={-1} ref={cardRef}
      >
        {/* CS-939: the save had no visible loader, and the form stayed live
            while the request ran. Escape, Cancel and a second submit were
            already guarded one by one - but the fields, the close X and
            anything added later were not. One sheet over the dialog settles
            all of them and is the loader at the same time. */}
        {saving && (
          <div className="whm-saving" role="status" aria-live="polite">
            <span className="whm-saving__box">
              <span className="whm-saving__spin" aria-hidden />
              {editing ? 'Updating…' : 'Saving…'}
            </span>
          </div>
        )}
        <div className="spi-mdl-head">
          <div className="spi-mdl-head-left">
            <div className="spi-mdl-head-ico"><IcoWarehouse size={22} /></div>
            <div>
              <div className="spi-mdl-title" id="whm-add-title">
                {editing ? 'Edit Warehouse' : 'Add Warehouse'}
              </div>
              <div className="spi-mdl-sub">
                {editing
                  ? `Update the location, ownership type and contact details of ${id}.`
                  : 'Create a warehouse record with its location, ownership type and contact details.'}
              </div>
            </div>
          </div>
          <button type="button" className="spi-mdl-x" onClick={onClose} aria-label="Close"
            disabled={saving} title={saving ? 'Saving — please wait' : undefined}><IcoX /></button>
        </div>

        {/* inert, not only a veil over the top (CS-939 #10). The sheet stops
            clicks that land ON it, but the Warehouse Type menu is portalled
            to document.body - outside the dialog, so outside anything drawn
            inside it - and once open it took clicks the veil never saw.
            inert takes the whole subtree out of reach: no pointer, no focus,
            no keyboard, so the trigger cannot open the menu to begin with.
            The veil stays; it is what SHOWS the form is busy. */}
        <div className={`spi-mdl-body whm-addbody${window.location.pathname.startsWith('/master/') ? ' whm-mc' : ''}`} inert={saving}>

          <Card icon={<IcoWarehouse />} title="Warehouse Details">
            <Field label="Warehouse ID" hint="Generated automatically">
              <div className="whm-auto">
                <input className="spi-dt-inp" value={id} readOnly />
                <span className="whm-auto__tag">AUTO</span>
              </div>
            </Field>
            <Field label="Warehouse Type" req error={errors.type}>
              <EditSelect
                value={d.type} options={TYPE_OPTIONS} invalid={!!errors.type}
                placeholder="Select warehouse type"
                onChange={v => { set({ type: v }); clear('type'); }}
              />
            </Field>
            <Field label="Warehouse Name" req error={errors.name}>
              <input
                className={`spi-dt-inp${errors.name ? ' is-invalid' : ''}`}
                placeholder="e.g. Mumbai Central Warehouse" maxLength={120}
                value={d.name} onChange={e => { set({ name: e.target.value }); clear('name'); }}
              />
            </Field>
            <Field
              label={`Warehouse Area (${AREA_LABEL[areaUnit]})`} req error={errors.area}
              hint={allocatedArea > 0 ? `${areaText(allocatedArea, areaUnit)} allocated to zones — the area cannot go below this.` : undefined}
            >
              <div className="whm-suf">
                <input
                  className={`spi-dt-inp${errors.area ? ' is-invalid' : ''}`}
                  type="number" min={0} step="any"
                  placeholder={areaUnit === 'sqm' ? 'e.g. 2,320' : areaUnit === 'sqcm' ? 'e.g. 2,32,25,000' : 'e.g. 25000'}
                  value={d.area} onChange={e => { set({ area: e.target.value }); clear('area'); }}
                />
                <AreaUnitPicker value={areaUnit} onChange={u => { changeAreaUnit(u); clear('area'); }} />
              </div>
            </Field>
          </Card>

          <Card icon={<IcoPin />} title="Location Details">
            <Field label="Warehouse Address" req full error={errors.address}>
              <textarea
                className={`spi-dt-textarea whm-ta${errors.address ? ' is-invalid' : ''}`}
                rows={1} placeholder="Building, street, area / industrial estate" maxLength={255}
                value={d.address} onChange={e => { set({ address: e.target.value }); clear('address'); }}
              />
            </Field>
            <Field label="Country" req error={errors.country}>
              <EditSelect
                value={d.country} options={countries.map(c => c.name)} invalid={!!errors.country}
                placeholder={countries.length ? 'Select country' : 'Loading countries…'}
                readOnly={settled} onLockedClick={settled ? lockedNote : undefined}
                onChange={v => { set({ country: v, state: v === d.country ? d.state : '' }); clear('country'); clear('state'); }}
              />
            </Field>
            <Field
              label={hasStates || statesFor !== countryId ? 'State' : 'State / Province'} req error={errors.state}
              hint={!hasStates && statesFor === countryId && countryId ? 'No states are listed for this country — type it.' : undefined}
            >
              {hasStates || statesFor !== countryId ? (
                <EditSelect
                  value={d.state} options={states.map(x => x.name)} invalid={!!errors.state}
                  placeholder={countryId ? (statesFor === countryId ? 'Select state' : 'Loading states…') : 'Choose a country first'}
                  readOnly={!hasStates || settled}
                  onLockedClick={settled ? lockedNote : undefined}
                  onChange={v => { set({ state: v }); clear('state'); }}
                />
              ) : (
                <input
                  className={`spi-dt-inp${errors.state ? ' is-invalid' : ''}`}
                  placeholder="State or province" maxLength={100}
                  readOnly={settled} onClick={settled ? lockedNote : undefined}
                  value={d.state} onChange={e => { set({ state: e.target.value }); clear('state'); }}
                />
              )}
            </Field>
            <Field label="City" req error={errors.city}>
              <input
                className={`spi-dt-inp${errors.city ? ' is-invalid' : ''}${settled ? ' is-locked' : ''}`}
                placeholder="e.g. Mumbai" maxLength={80}
                readOnly={settled} onClick={settled ? lockedNote : undefined}
                value={d.city} onChange={e => { set({ city: e.target.value }); clear('city'); }}
              />
            </Field>
            <Field label={india ? 'Pin Code' : 'Postal Code'} req error={errors.pin}>
              <input
                className={`spi-dt-inp${errors.pin ? ' is-invalid' : ''}`}
                placeholder={india ? '6-digit pin code' : 'Postal code'}
                maxLength={india ? 6 : 12} inputMode="numeric"
                value={d.pin}
                onChange={e => {
                  const v = india ? e.target.value.replace(/\D/g, '') : e.target.value;
                  set({ pin: v }); clear('pin');
                }}
              />
            </Field>
            <Field label="Google Location Link" full error={errors.map}
              hint="Paste the Google Maps share link of the warehouse">
              <input
                className={`spi-dt-inp${errors.map ? ' is-invalid' : ''}`}
                type="url" placeholder="https://maps.google.com/..." maxLength={500}
                value={d.map} onChange={e => { set({ map: e.target.value }); clear('map'); }}
              />
            </Field>
          </Card>

          <Card icon={<IcoUser />} title="Contact Person Details">
            <Field label="Contact Person" req error={errors.contact}>
              <input
                className={`spi-dt-inp${errors.contact ? ' is-invalid' : ''}`}
                placeholder="Full name" maxLength={80}
                value={d.contact} onChange={e => { set({ contact: e.target.value }); clear('contact'); }}
              />
            </Field>
            <Field label="Mobile Number" req error={errors.mobile}>
              {/* The prefix box is India's, not every country's. Elsewhere it
                  showed a bare '+' against a number with no code in it, which
                  read as a country code the user had failed to fill in. */}
              <div className={india ? 'whm-pre' : undefined}>
                {india && <span>+91</span>}
                <input
                  className={`spi-dt-inp${errors.mobile ? ' is-invalid' : ''}`}
                  type="tel" inputMode="numeric" maxLength={india ? 10 : 13}
                  placeholder={india ? '10-digit mobile number' : '7 to 13 digits'}
                  value={d.mobile}
                  onChange={e => { set({ mobile: e.target.value.replace(/\D/g, '') }); clear('mobile'); }}
                />
              </div>
            </Field>
            <Field label="Email" req error={errors.email}>
              <input
                className={`spi-dt-inp${errors.email ? ' is-invalid' : ''}`}
                type="email" placeholder="name@company.com" maxLength={120}
                value={d.email} onChange={e => { set({ email: e.target.value.replace(/\s/g, '').toLowerCase() }); clear('email'); }}
              />
            </Field>
            <Field label="Attachment (Business Card)" hint="JPG, PNG or PDF · up to 5 MB" error={errors.card}>
              <div className={`whm-file${d.card ? ' has-file' : ''}`} ref={dropRef}>
                <span className="whm-file__ico"><IcoClip /></span>
                <button type="button" className="whm-file__txt" onClick={() => (pickAt ? setPickAt(null) : openPicker())}
                  title={d.card || 'Add the contact’s business card'}>
                  {d.card || 'Upload business card'}
                </button>
                {cardHref && (
                  <>
                    {/* target=_blank with rel, so a PDF or an image opens in
                        the browser's own viewer rather than replacing the
                        form - the dialog holds unsaved input. */}
                    <a className="whm-file__act" href={cardHref} target="_blank" rel="noopener noreferrer"
                      title="View attachment" aria-label="View attachment"><IcoEye /></a>
                    {/* Not a plain <a download>: the browser ignores that on a
                        cross-origin URL or an inline-served file and just opens
                        it (CS-939 #16). A saved card comes through the API,
                        since on the server it sits on Azure with no CORS; a
                        file just picked is a blob: URL and saves as it is. */}
                    <a className="whm-file__act" href={cardHref} download={d.card || 'attachment'}
                      onClick={ev => { ev.preventDefault(); void downloadCard(); }}
                      title="Download attachment" aria-label="Download attachment"><IcoDown /></a>
                  </>
                )}
                {cardFile && (
                  <button type="button" className="whm-file__x" aria-label="Remove file"
                    onClick={() => { setCardFile(null); set({ card: warehouse?.cardName ?? '' }); }}>
                    <IcoX size={12} />
                  </button>
                )}
                {/* Portalled and positioned from the field's own rect, the way
                    Add Payment's attachment menu is. Absolute placement inside
                    the field looked right until the dialog's body scrolled
                    under it, at which point the menu stayed with the page and
                    the field moved. */}
                {pickAt && createPortal(
                  <div className="arf-att" role="menu"
                    style={{ top: pickAt.top, left: pickAt.left, width: pickAt.width }}>
                    <div className="arf-att__hd">Add attachment</div>
                    <button type="button" className="arf-att__opt" role="menuitem"
                      onClick={() => { setPickAt(null); fileRef.current?.click(); }}>
                      <span className="arf-att__ico">{ICON_UPLOAD}</span>
                      <span><b>Upload file</b><i>Choose from this device</i></span>
                    </button>
                    <button type="button" className="arf-att__opt" role="menuitem"
                      onClick={() => { setPickAt(null); setCamOpen(true); }}>
                      <span className="arf-att__ico arf-att__ico--cam">{ICON_CAMERA}</span>
                      <span><b>Take photo</b><i>Capture with the camera</i></span>
                    </button>
                  </div>,
                  document.body,
                )}
                <input
                  ref={fileRef} type="file" accept="image/*,.pdf" hidden
                  onChange={e => {
                    const f = e.target.files?.[0];
                    if (f && f.size > 5 * 1024 * 1024) {
                      toast.error('That file is too large', `${f.name} is over the 5 MB limit.`);
                    } else if (f) {
                      setCardFile(f);
                      set({ card: f.name });
                      clear('card');
                    }
                    e.target.value = '';
                  }}
                />
              </div>
            </Field>
          </Card>
        </div>

        <div className="spi-mdl-foot">
          <span className="whm-footnote"><IcoInfo /> Fields marked * are required</span>
          <div className="spi-mdl-foot-btns">
            <button type="button" className="spi-mdl-cancel" onClick={onClose} disabled={saving}>Cancel</button>
            <button type="button" className="spi-mdl-confirm" onClick={() => void save()}
              disabled={saving || statesLoading}
              title={statesLoading ? 'Loading the states for this country…' : undefined}>
              {saving || statesLoading ? <span className="whm-btnspin" aria-hidden /> : <IcoCheck />}
              {saving ? 'Saving…' : statesLoading ? 'Loading states…' : editing ? 'Update Warehouse' : 'Save Warehouse'}
            </button>
          </div>
        </div>
      </div>

      {camOpen && (
        <Suspense fallback={null}>
          <CameraCaptureModal
            title="Photograph the business card"
            subject="Business card"
            namePrefix="business-card"
            max={1}
            onAttach={shots => {
              if (shots[0]) { setCardFile(shots[0]); set({ card: shots[0].name }); clear('card'); }
              setCamOpen(false);
            }}
            onClose={() => setCamOpen(false)}
          />
        </Suspense>
      )}
    </div>,
    document.body,
  );
}

function Card({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <div className="whm-card">
      <div className="whm-sec">
        <span className="whm-sec__ico">{icon}</span>
        <b>{title}</b>
      </div>
      <div className="spi-dt-grid4">{children}</div>
    </div>
  );
}
