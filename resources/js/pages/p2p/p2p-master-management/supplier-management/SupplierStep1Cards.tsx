/* Supplier Step 1, Identification tab: the two cards, "Basic Company Details" and "Supplier Address Details".
 * The cards only show the fields and report changes (onChange.<field>); AddVendorModal holds the values and
 * decides what a change does (cleaning, clearing errors, the segment rules). */
import { useState, type ComponentProps } from 'react';
import { MasterField, MasterInput, MasterSelectField } from '../../../../components/master-kit';
import { SegmentTypeBadge } from '../../../../components/ui/SegmentBadge';
import { useToast } from '../../../../contexts/ToastContext';
import type { SegDocType } from '../../../../hooks/useRuledSegments';
import { TIN_MAX } from '../../../../utils/fieldValidators';
import { SegmentPicker } from './supplier-map-kit';
import { CityField, LockField, SupplierTypeSelect } from './supplier-wizard-fields';
import { SectionCard, type FieldErrs } from './supplier-wizard-ui';

type Opt = { value: string; label: string; disabled?: boolean; disabledReason?: string };

/** Company and Legal Name: the longest name the cleaners keep. */
export const COMPANY_NAME_MAX = 100;

/* ── Basic Company Details ── */

export type CompanyCardProps = {
  values: {
    companyName: string; legalName: string; types: string[]; website: string; segment: string[];
    riskLevel: string; behaviour: string; category: string; taxNumber: string;
  };
  errors: FieldErrs;
  /** International: the tax field is the TIN (required); domestic: the GST Number (required when GST applies). */
  international: boolean;
  gstApplies: boolean;
  options: {
    segments: ComponentProps<typeof SegmentPicker>['options'];
    riskLevels: Opt[];
    behaviours: Opt[];
    categories: Opt[];
  };
  segmentPicker: {
    /** Segments that cannot be added (no document rule for this supplier), and the hint shown on them. */
    disabledIds: string[];
    disabledHint: string;
    /** Segment id -> the origins its DCP rule covers (the DOM / INT badges). */
    typesById: Map<string, Set<SegDocType>>;
    addLoading: boolean;
    onAdd: () => void;
  };
  locks: {
    /** Supplier Type fixed (on a PO or invoice); picked types that serve a mapped service, with the reason. */
    type: boolean;
    heldTypes: Record<string, string>;
    /** GST / TIN fixed (the supplier is on a PO). */
    tax: boolean;
    onTypeLockClick: () => void;
    onTaxLockClick: () => void;
  };
  onChange: {
    companyName: (raw: string) => void;
    legalName: (raw: string) => void;
    types: (types: string[]) => void;
    website: (value: string) => void;
    segment: (ids: string[]) => void;
    riskLevel: (value: string) => void;
    behaviour: (value: string) => void;
    category: (value: string) => void;
    taxNumber: (raw: string) => void;
  };
};

/** The DOM / INT rule badges after a segment's name; a segment with both shows "+2" until clicked. */
function useSegmentRuleBadges(typesById: Map<string, Set<SegDocType>>) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const expand = (id: string) => setExpanded(prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  return (id: string) => {
    const t = typesById.get(String(id));
    if (!t || t.size === 0) return null;
    const intl = <SegmentTypeBadge tag="INT" title="International rule" />;
    const dom = <SegmentTypeBadge tag="DOM" title="Domestic rule" />;
    if (t.has('international') && t.has('domestic')) {
      return expanded.has(String(id))
        ? <>{intl}{dom}</>
        : <SegmentTypeBadge tag="+2" title="Both International & Domestic — click to show" onClick={e => { e.stopPropagation(); expand(String(id)); }} />;
    }
    return t.has('international') ? intl : dom;
  };
}

export function CompanyDetailsCard({ values: v, errors, international, gstApplies, options, segmentPicker, locks, onChange }: CompanyCardProps) {
  const toast = useToast();
  const segmentBadges = useSegmentRuleBadges(segmentPicker.typesById);
  return (
    <SectionCard icon={<i className="ri-home-line" />} title="Basic Company Details" subtitle="Supplier identity, type, and risk classification">
      <div className="avm-grid-3">
        <MasterField label="Company Name" required error={errors.companyName}>
          <MasterInput placeholder="e.g. ABC Logistics" value={v.companyName} maxLength={COMPANY_NAME_MAX} onChange={e => onChange.companyName(e.target.value)} />
        </MasterField>
        <MasterField label="Company Legal Name" required error={errors.legalName}>
          <MasterInput placeholder="ABC Logistics Pvt Ltd" value={v.legalName} maxLength={COMPANY_NAME_MAX} onChange={e => onChange.legalName(e.target.value)} />
        </MasterField>
        <MasterField label="Supplier Type" required error={errors.vendorType} badge="Multi-select">
          <LockField locked={locks.type} onLockClick={locks.onTypeLockClick}>
            <SupplierTypeSelect
              value={v.types}
              held={locks.heldTypes}
              onHeldClick={t => toast.warning('Cannot remove Supplier Type', `${locks.heldTypes[t]}.`)}
              onChange={onChange.types}
              invalid={!!errors.vendorType}
              disabled={locks.type}
            />
          </LockField>
        </MasterField>
      </div>
      <div className="avm-grid-3">
        <MasterField label="Company Website" error={errors.website}>
          <MasterInput placeholder="https://abclogistics.com" value={v.website} onChange={e => onChange.website(e.target.value)} />
        </MasterField>
        <MasterField label="Supplier Segment" required addLoading={segmentPicker.addLoading} onAdd={segmentPicker.onAdd} error={errors.segment} badge="Multi-select">
          <SegmentPicker
            value={v.segment}
            options={options.segments}
            placeholder="Select Segment"
            invalid={!!errors.segment}
            disabledValues={segmentPicker.disabledIds}
            disabledHint={segmentPicker.disabledHint}
            extraBadges={segmentBadges}
            onChange={onChange.segment}
          />
        </MasterField>
        <MasterField label="Risk Level" required error={errors.riskLevel}>
          <MasterSelectField value={v.riskLevel} onChange={onChange.riskLevel} placeholder="Select" options={options.riskLevels} />
        </MasterField>
      </div>
      <div className="avm-grid-3">
        <MasterField label="Supplier Behaviour" required error={errors.vendorBehaviour}>
          <MasterSelectField value={v.behaviour} onChange={onChange.behaviour} placeholder="Select" options={options.behaviours} />
        </MasterField>
        <MasterField label="Supplier Category">
          <MasterSelectField value={v.category} onChange={onChange.category} placeholder="Select" options={options.categories} />
        </MasterField>
        <MasterField label={international ? 'Tax Identification Number (TIN)' : 'GST Number'} required={international || gstApplies} error={errors.gstNumber}>
          <LockField locked={locks.tax} onLockClick={locks.onTaxLockClick}>
            <MasterInput
              placeholder={international ? 'e.g. GB 123456789 / 01' : 'e.g. 27AADCI6120M1ZH'}
              value={v.taxNumber}
              maxLength={international ? TIN_MAX : 15}
              disabled={locks.tax || (!international && !gstApplies)}
              onChange={e => onChange.taxNumber(e.target.value)}
            />
          </LockField>
        </MasterField>
      </div>
    </SectionCard>
  );
}

/* ── Supplier Address Details ── */

export type AddressCardProps = {
  values: { registeredOffice: string; country: string; state: string; city: string; pincode: string; googleLocation: string };
  errors: FieldErrs;
  international: boolean;
  /** "PIN Code" (India) or "ZIP Code". */
  pinLabel: string;
  options: { countries: Opt[]; countryPlaceholder: string; states: Opt[] };
  locks: {
    /** Country and State fixed (the supplier is on a PO). */
    state: boolean;
    /** Country fixed by the Domestic / International choice. */
    countryScope: boolean;
    onStateLockClick: () => void;
    onScopeLockClick: () => void;
  };
  onChange: {
    registeredOffice: (raw: string) => void;
    country: (id: string) => void;
    state: (id: string) => void;
    city: (raw: string) => void;
    pincode: (raw: string) => void;
    googleLocation: (value: string) => void;
  };
};

export function AddressDetailsCard({ values: v, errors, international, pinLabel, options, locks, onChange }: AddressCardProps) {
  const countryLocked = locks.state || locks.countryScope;
  return (
    <SectionCard icon={<i className="ri-map-pin-line" />} title="Supplier Address Details" subtitle="Registered office and location">
      <div className="avm-grid-1">
        <MasterField label="Registered Office Address" required error={errors.registeredOffice}>
          <MasterInput placeholder="Plot 21, Industrial Area" value={v.registeredOffice} maxLength={200} onChange={e => onChange.registeredOffice(e.target.value)} />
        </MasterField>
      </div>
      <div className="avm-grid-4">
        <MasterField label="Country" required error={errors.country}>
          <LockField locked={countryLocked} onLockClick={locks.state ? locks.onStateLockClick : locks.onScopeLockClick}>
            <MasterSelectField value={v.country} onChange={onChange.country} placeholder={options.countryPlaceholder} options={options.countries} disabled={countryLocked} />
          </LockField>
        </MasterField>
        <MasterField label="State" required error={errors.state}>
          <LockField locked={locks.state} onLockClick={locks.onStateLockClick}>
            <MasterSelectField
              value={v.state}
              onChange={onChange.state}
              placeholder={v.country ? 'Select State' : 'Select country first'}
              options={options.states}
              disabled={!v.country || locks.state}
            />
          </LockField>
        </MasterField>
        <CityField value={v.city} error={errors.city} onChange={onChange.city} />
        <MasterField label={pinLabel} error={errors.pincode}>
          <MasterInput
            placeholder={international ? 'e.g. 10001 or SW1A 1AA' : 'e.g. 400001'}
            value={v.pincode}
            inputMode={international ? 'text' : 'numeric'}
            maxLength={international ? 10 : 6}
            onChange={e => onChange.pincode(e.target.value)}
          />
        </MasterField>
      </div>
      <div className="avm-grid-1">
        <MasterField label="Google Location Link" error={errors.googleLocation}>
          <MasterInput placeholder="Paste the Google Maps link — e.g. https://maps.app.goo.gl/…" value={v.googleLocation} maxLength={1000} onChange={e => onChange.googleLocation(e.target.value)} />
        </MasterField>
      </div>
    </SectionCard>
  );
}
