import { useEffect, useMemo, type Dispatch, type SetStateAction } from 'react';
import api from '../../../api';
import { MasterFormGrid, MasterField, MasterInput, MasterPicker, MasterAutoInput, MasterIcon } from '../../../components/master-kit';
import { currencyCode } from './qpiConfig';
import type { BasicFormState } from './qpiFormModel';
import { type MasterOpt, type LeadRow, type CustomerRow, type LoadedMasters } from './qpiMasters';
import { QpiOpportunityPicker } from './QpiOpportunityPicker';
import { QpiConsigneePicker, QpiCustomerPicker, partyRelLabel, isSameParty, initialsOf } from './QpiPartyPicker';
import { CCY_SYMBOL } from '../../../utils/currency';
import { sv } from '../core-masters/PartyListKit';

const REQUIRED = 'This field is required';

export const labelCode = (label: string) => (label || '').split(' – ')[0]?.trim() ?? '';
function QpiAuto({ label, value, sub, placeholder, tile }: { label: string; value?: string; sub?: string; placeholder?: string; tile?: boolean }) {
  if (!value || !sub) return <MasterAutoInput label={label} value={value ?? ''} placeholder={placeholder} />;
  return (
    <div className="qpi-auto" title={`${value} · ${sub}`}>
      <MasterAutoInput label={label} value={`${value} · ${sub}`} />
      <span className={`qpi-auto__v${tile ? ' is-code1' : ''}`} aria-hidden="true">{tile && <span className="mk-pick__one-ic">{initialsOf(value)}</span>}<b>{value}</b><span className="mk-pick__code is-soft">{sub}</span></span>
    </div>
  );
}
const DOC_TYPE_OPTS: MasterOpt[] = [{ value: 'International', label: 'International' }, { value: 'Domestic', label: 'Domestic' }];

function QpiSelect({ value, options, onChange, placeholder, groupTitle, noun, loading, searchable = true }: {
  value: string;
  options: MasterOpt[];
  onChange: (v: string) => void;
  placeholder: string;
  groupTitle: string;
  noun: string;
  loading?: boolean;
  searchable?: boolean;
}) {
  return (
    <MasterPicker
      options={options.map(o => ({ value: o.value, title: o.label }))}
      selected={value ? [value] : []}
      onChange={(v) => onChange(v[0] ?? '')}
      single
      flat
      hideCount
      rowIcon={false}
      searchable={searchable}
      loading={loading}
      placeholder={placeholder}
      groupTitle={groupTitle}
      noun={noun}
    />
  );
}

const ANCHOR = sv(<><circle cx="12" cy="5" r="3" /><line x1="12" y1="22" x2="12" y2="8" /><path d="M5 12H2a10 10 0 0 0 20 0h-3" /></>, 13, 2.2);
const PIN = MasterIcon.mapPin();

/** Port dropdown (anchor icon, code first, search): Port of Loading and Port of Discharge, here and in Create Shipment ID. */
export function QpiPortPicker({ value, options, loading, onChange, groupTitle = 'Ports of loading' }: { value: string; options: MasterOpt[]; loading?: boolean; onChange: (v: string) => void; groupTitle?: string }) {
  const opts = useMemo(() => options.map(o => {
    const [code, ...rest] = o.label.split(' – ');
    const meta = [{ icon: PIN, text: o.sub || 'Address not added' }];
    const base = { value: o.value, icon: ANCHOR, meta, keywords: o.sub, group: groupTitle };
    return rest.length ? { ...base, title: rest.join(' – '), code } : { ...base, title: o.label };
  }), [options, groupTitle]);
  return (
    <MasterPicker
      single cards tick keys softCode showIcon codeFirst
      menuClassName="qpi-radio-menu"
      options={opts}
      selected={value ? [value] : []}
      onChange={(v) => onChange(v[0] ?? '')}
      loading={loading}
      placeholder="Select port"
      groupTitle={groupTitle}
      noun="port"
      searchPlaceholder="Search by port code, name or location…"
    />
  );
}

export function formWithOpportunity(form: BasicFormState, oppValue: string, providedRow: LeadRow | null | undefined, masters: LoadedMasters): BasicFormState {
  const code = labelCode(oppValue);
  const row  = providedRow ?? masters.opportunitiesRaw.find(o => o.opp_code === code);
  if (!row) return { ...form, opportunity: oppValue, oppId: null };

  let nextCustomer  = form.customer;
  let nextConsignee = form.consignee;
  let nextCurrency  = form.currency;
  let nextCustomerId: number | null  = form.customerId;
  let nextConsigneeId: number | null = form.consigneeId;
  let nextGstNo     = form.customerGstNo;
  let nextStateCode = form.stateCode;

  const custRow = (row.customerDbId != null
    ? masters.customersRaw.find(c => c.dbId === row.customerDbId)
    : null)
    ?? masters.customersRaw.find(c =>
      c.company && row.sender_company &&
      c.company.trim().toLowerCase() === row.sender_company.trim().toLowerCase());

  if (custRow) {
    nextCustomer    = `${custRow.code} – ${custRow.company}`;
    nextCustomerId  = custRow.dbId;
    if (custRow.currency) nextCurrency = custRow.currency;
    nextGstNo     = custRow.gstNumber;
    nextStateCode = custRow.stateCode;
  }

  if (row.currency) nextCurrency = row.currency;

  if (row.consigneeDbId != null) {
    const conRow = masters.consigneesRaw.find(c => c.dbId === row.consigneeDbId);
    if (conRow) {
      nextConsignee   = `${conRow.code} – ${conRow.company}`;
      nextConsigneeId = conRow.dbId;
    }
  } else if (custRow) {
    const mine = masters.consigneesRaw.filter(c => c.customerDbIds.includes(custRow.dbId));
    if (mine.length === 1) {
      nextConsignee   = `${mine[0].code} – ${mine[0].company}`;
      nextConsigneeId = mine[0].dbId;
    } else if (mine.length === 0) {
      nextConsignee   = '';
      nextConsigneeId = null;
    }
  }

  return {
    ...form,
    opportunity:     oppValue,
    opportunityDate: row.date || form.opportunityDate,
    customer:        nextCustomer,
    customerId:      nextCustomerId,
    consignee:       nextConsignee,
    consigneeId:     nextConsigneeId,
    currency:        nextCurrency,
    originCountry:   row.sender_country || form.originCountry,
    oppId:           row.leadId ?? form.oppId,
    customerGstNo:   nextGstNo,
    stateCode:       nextStateCode,
  };
}

export function BasicForm(props: {
  form: BasicFormState; setForm: Dispatch<SetStateAction<BasicFormState>>;
  masters: LoadedMasters;
  errors?: Set<string>;
  clearError?: (k: string) => void;
  lockParty?: boolean;
  lockConsignee?: boolean;
  lockDocType?: boolean;
  direct?: boolean;
}) {
  const { form, setForm, masters, errors, clearError, lockParty, lockConsignee, lockDocType, direct } = props;
  const errorOf = (k: string) => (errors?.has(k) ? REQUIRED : undefined);
  const set = <K extends keyof BasicFormState>(k: K, v: BasicFormState[K]) => {
    setForm({ ...form, [k]: v });
    if (v && clearError) clearError(k as string);
  };

  const withCurrent = (opts: MasterOpt[], value: string): MasterOpt[] =>
    value && !opts.find(o => o.value === value) ? [...opts, { value, label: value }] : opts;


  const selectedCustomerRow = useMemo<CustomerRow | null>(() => {
    if (!form.customer) return null;
    const code = labelCode(form.customer);
    return masters.customersRaw.find(c => c.code === code) ?? null;
  }, [form.customer, masters.customersRaw]);


  const isIndiaCountry = (c?: string | null): boolean => {
    const v = (c ?? '').trim().toLowerCase();
    return v === 'india' || v === 'in' || v === 'ind';
  };
  const custCountry = (
    (form.customerId != null ? masters.customersRaw.find(c => c.dbId === form.customerId) : null)
      ?? selectedCustomerRow
  )?.country?.trim() ?? '';
  const forcedDocType: 'International' | 'Domestic' | null =
    custCountry === '' ? null : (isIndiaCountry(custCountry) ? 'Domestic' : 'International');
  useEffect(() => {
    if (lockDocType || !forcedDocType) return;
    setForm(f => (f.docType === forcedDocType ? f : { ...f, docType: forcedDocType }));
  }, [forcedDocType, lockDocType, setForm]);


  const onOpportunityChange = (oppValue: string, providedRow?: LeadRow | null) => {
    const next = formWithOpportunity(form, oppValue, providedRow, masters);
    setForm(next);
    if (next.oppId != null && next.stateCode) clearError?.('stateCode');
  };

  const onCustomerChange = (custValue: string) => {
    const cust = masters.customersRaw.find(c => c.code === labelCode(custValue));
    let nextOpportunity = form.opportunity;
    let nextConsignee   = form.consignee;
    let nextCurrency    = form.currency;
    let nextOppId: number | null       = form.oppId;
    let nextConsigneeId: number | null = form.consigneeId;
    let nextGstNo     = '';
    let nextStateCode = '';

    if (cust) {
      if (cust.currency) nextCurrency = cust.currency;

      nextGstNo     = cust.gstNumber;
      nextStateCode = cust.stateCode;

      const oppRow = masters.opportunitiesRaw.find(o => o.opp_code === labelCode(form.opportunity));
      const oppMatches = oppRow && (
        oppRow.customerDbId === cust.dbId ||
        (oppRow.sender_company && oppRow.sender_company.trim().toLowerCase() === cust.company.trim().toLowerCase())
      );
      if (oppRow && !oppMatches) { nextOpportunity = ''; nextOppId = null; }

      const mine = masters.consigneesRaw.filter(c => c.customerDbIds.includes(cust.dbId));
      const stillValid = mine.find(c => `${c.code} – ${c.company}` === form.consignee);
      if (mine.length === 1) {
        nextConsignee   = `${mine[0].code} – ${mine[0].company}`;
        nextConsigneeId = mine[0].dbId;
      } else if (!stillValid) {
        nextConsignee   = '';
        nextConsigneeId = null;
      } else {
        nextConsigneeId = stillValid.dbId;
      }
    }

    setForm({
      ...form,
      customer:      custValue,
      customerId:    cust?.dbId ?? null,
      opportunity:   nextOpportunity,
      oppId:         nextOppId,
      consignee:     nextConsignee,
      consigneeId:   nextConsigneeId,
      currency:      nextCurrency,
      customerGstNo: nextGstNo,
      stateCode:     nextStateCode,
    });
    if (nextStateCode) clearError?.('stateCode');
  };

  const onConsigneeChange = (v: string) => {
    const c = masters.consigneesRaw.find(c => `${c.code} – ${c.company}` === v);
    const deliverTo = c && form.docType === 'Domestic' ? [c.company, c.state].filter(Boolean).join(', ') : form.deliverTo;
    setForm({ ...form, consignee: v, consigneeId: c?.dbId ?? null, deliverTo });
  };
  const onDocTypeChange = (v: string) => {
    if (!v || v === form.docType) return;
    const keepCustomer = forcedDocType == null || forcedDocType === v;
    setForm(keepCustomer ? { ...form, docType: v } : {
      ...form, docType: v, customer: '', customerId: null, consignee: '', consigneeId: null,
      customerGstNo: '', stateCode: '', deliverTo: '',
    });
  };
  const onBankChange = (v: string) => {
    const b = masters.banksRaw.find(b => b.label === v);
    setForm({ ...form, bankName: v, bankAccountId: b?.dbId ?? null });
  };

  useEffect(() => {
    if (masters.loading || !form.customerId) return;
    if (form.customerGstNo && form.stateCode) return;
    const cust = masters.customersRaw.find(c => c.dbId === form.customerId);
    if (!cust) return;
    setForm(f => ({
      ...f,
      customerGstNo: f.customerGstNo || cust.gstNumber,
      stateCode:     f.stateCode     || cust.stateCode,
    }));
  }, [masters.loading, masters.customersRaw, form.customerId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!form.oppId) return;
    let cancelled = false;
    api.get<{ status: boolean; data: Array<any> }>(`/sales/leads/${form.oppId}/products`)
      .then(({ data }) => {
        if (cancelled) return;
        const rows = Array.isArray(data?.data) ? data.data : [];
        const ccy = rows.map((r: any) => r.currency).find((c: any) => c);
        if (ccy) setForm((f) => ({ ...f, currency: ccy }));
      })
      .catch(() => {  });
    return () => { cancelled = true; };
  }, [form.oppId]); // eslint-disable-line react-hooks/exhaustive-deps

  const isDomestic = form.docType === 'Domestic';
  const oppCode = labelCode(form.opportunity);
  const docTypeAuto = lockDocType || (!direct && forcedDocType != null);
  const customerAuto = lockParty && !!form.customer;
  const ccy = isDomestic ? 'INR' : direct && !form.customerId ? '' : currencyCode(form.currency);
  const currencyAuto = isDomestic || !!form.opportunity || !form.customerId || !!ccy;
  const ccySign = CCY_SYMBOL[ccy]?.trim() !== ccy ? CCY_SYMBOL[ccy]?.trim() : undefined;
  const consigneeName = form.consignee.split(' – ').slice(1).join(' – ') || form.consignee;
  const pickedConsignee = form.consignee ? masters.consigneesRaw.find(c => `${c.code} – ${c.company}` === form.consignee) : undefined;
  const sameParty = pickedConsignee && selectedCustomerRow ? isSameParty(pickedConsignee, selectedCustomerRow) : null;

  return (
    <MasterFormGrid cols={4}>
      {!direct && (
        <MasterField label="Opportunity ID & Date">
          {lockParty ? (
            <QpiAuto label="Opportunity" value={oppCode} sub={form.opportunityDate} placeholder="No opportunity" />
          ) : (
            <QpiOpportunityPicker
              value={form.opportunity}
              masters={masters}
              customerId={form.customerId}
              docType={form.docType === 'International' || form.docType === 'Domestic' ? form.docType : undefined}
              onPick={(pick) => { if (pick) onOpportunityChange(pick.value, pick.row); }}
            />
          )}
        </MasterField>
      )}

      <MasterField label="Document Type" required={!docTypeAuto}>
        {docTypeAuto ? (
          <MasterAutoInput label="Document Type" value={form.docType} />
        ) : (
          <QpiSelect
            value={form.docType}
            searchable={false}
            placeholder="Select document type"
            groupTitle="Document types"
            noun="document type"
            options={DOC_TYPE_OPTS}
            onChange={onDocTypeChange}
          />
        )}
      </MasterField>

      <MasterField label="Customer" required={!customerAuto} error={errorOf('customer')}>
        {customerAuto ? (
          <QpiAuto label="Customer" value={selectedCustomerRow?.company ?? form.customer} sub={selectedCustomerRow?.code} />
        ) : (
          <QpiCustomerPicker
            value={form.customer}
            masters={masters}
            docType={form.docType}
            onPick={(v) => { onCustomerChange(v); if (v) clearError?.('customer'); }}
          />
        )}
      </MasterField>

      <MasterField label="Currency" required={!currencyAuto}>
        {currencyAuto ? (
          <QpiAuto label="Currency" value={ccy} sub={ccySign} placeholder={direct ? 'Auto from customer' : 'Auto from the opportunity'} />
        ) : (
          <QpiSelect
            key={`cur-${masters.currencies.length}`}
            value={form.currency}
            loading={masters.loading}
            placeholder="Select currency"
            groupTitle="Currencies"
            noun="currency"
            options={withCurrent(masters.currencies.filter((o) => currencyCode(o.value) !== 'INR'), form.currency)}
            onChange={(v) => set('currency', v)}
          />
        )}
      </MasterField>

      <MasterField label="Consignee" required={!lockConsignee} error={errorOf('consignee')} className={sameParty == null ? undefined : sameParty ? 'qpi-f-rel qpi-f-same' : 'qpi-f-rel'}
        extra={sameParty == null ? undefined : <span className="mk-f__badge" title={partyRelLabel(sameParty)}>{partyRelLabel(sameParty)}</span>}>
        {lockConsignee ? (
          <QpiAuto label="Consignee" value={consigneeName} sub={labelCode(form.consignee)} tile />
        ) : (
          <QpiConsigneePicker
            value={form.consignee}
            masters={masters}
            customer={selectedCustomerRow}
            docType={form.docType}
            onPick={(v) => { onConsigneeChange(v); if (v) clearError?.('consignee'); }}
          />
        )}
      </MasterField>

      <MasterField label="Bank" required error={errorOf('bankName')}>
        <QpiSelect
          key={`bank-${masters.banks.length}`}
          value={form.bankName}
          loading={masters.loading}
          placeholder="Select bank"
          groupTitle="Bank accounts"
          noun="bank"
          options={withCurrent(masters.banks, form.bankName)}
          onChange={(v) => { onBankChange(v); if (v) clearError?.('bankName'); }}
        />
      </MasterField>

      {isDomestic ? (
        <>
          <MasterField label="Customer GST Number">
            <MasterAutoInput label="Customer GST Number" value={form.customerGstNo.toUpperCase()}
              placeholder={form.customerId ? 'No GST number on this customer' : 'Auto from customer'} />
          </MasterField>
          <MasterField label="Dispatch From" required error={errorOf('dispatchFrom')}>
            <MasterInput value={form.dispatchFrom} maxLength={255} placeholder="Dispatch location / address"
              onChange={(e) => set('dispatchFrom', e.target.value)} />
          </MasterField>
          <MasterField label="Deliver To" required error={errorOf('deliverTo')}>
            <MasterInput value={form.deliverTo} maxLength={255} placeholder="Delivery address"
              onChange={(e) => set('deliverTo', e.target.value)} />
          </MasterField>
        </>
      ) : (
        <>
          <MasterField label={ccy ? `Exchange Rate (₹ per ${ccy})` : 'Exchange Rate'} required error={errorOf('exchangeRate')}>
            <MasterInput value={form.exchangeRate} inputMode="decimal" placeholder="0.00"
              onChange={(e) => {
                let v = e.target.value.replace(/[^0-9.]/g, '');
                const dot = v.indexOf('.');
                if (dot !== -1) v = v.slice(0, dot + 1) + v.slice(dot + 1).replace(/\./g, '');
                set('exchangeRate', v);
              }} />
          </MasterField>
          <MasterField label="INCO Term" required error={errorOf('incoTerm')}>
            <QpiSelect
              key={`inco-${masters.incoterms.length}`}
              value={form.incoTerm}
              loading={masters.loading}
              placeholder="Select INCO term"
              groupTitle="INCO terms"
              noun="INCO term"
              options={withCurrent(masters.incoterms, form.incoTerm)}
              onChange={(v) => set('incoTerm', v)}
            />
          </MasterField>
          <MasterField label="Port of Loading" required error={errorOf('portOfLoading')}>
            <QpiPortPicker
              value={form.portOfLoading}
              loading={masters.loading}
              options={withCurrent(masters.ports, form.portOfLoading)}
              onChange={(v) => set('portOfLoading', v)}
            />
          </MasterField>
          <MasterField label="Port of Discharge" required error={errorOf('portOfDischarge')}>
            <QpiPortPicker
              value={form.portOfDischarge}
              loading={masters.loading}
              groupTitle="Ports of discharge"
              options={withCurrent(masters.dischargePorts, form.portOfDischarge)}
              onChange={(v) => set('portOfDischarge', v)}
            />
          </MasterField>
          <MasterField label="Final Destination" required error={errorOf('finalDestination')}>
            <MasterInput value={form.finalDestination} maxLength={100} placeholder="City, Country"
              onChange={(e) => { const v = e.target.value; set('finalDestination', v.charAt(0).toUpperCase() + v.slice(1)); }} />
          </MasterField>
          <MasterField label="Country of Origin" required error={errorOf('originCountry')}>
            <QpiSelect
              key={`oc-${masters.countries.length}`}
              value={form.originCountry}
              loading={masters.loading}
              placeholder="Select country"
              groupTitle="Countries"
              noun="country"
              options={withCurrent(masters.countries, form.originCountry)}
              onChange={(v) => set('originCountry', v)}
            />
          </MasterField>
        </>
      )}
    </MasterFormGrid>
  );
}
