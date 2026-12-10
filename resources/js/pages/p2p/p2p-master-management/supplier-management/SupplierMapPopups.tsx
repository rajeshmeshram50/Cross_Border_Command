/* Map Product / Map Service popups of Supplier Management (list, View drawer and wizard), the
   Supplier Info popup and the Add / Edit product-mapping form. Moved out of AddVendorModal.tsx as is;
   AddVendorModal re-exports them, so their callers and the CSS they rely on load exactly as before. */
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  MasterPopup, MasterPopupButton, MasterPopupNote, MasterPopupCard, MasterPopupTable, MasterInput,
  MasterPopupTableBox, MasterPopupEmpty, MasterTable, MasterPopupSearch, MasterPopupAction, MkSr, MkDash, MkPill, MkClip,
} from '../../../../components/master-kit';
import api from '../../../../api';
import { useToast } from '../../../../contexts/ToastContext';
import { useConfirm } from '../../../../contexts/ConfirmContext';
import { ShimmerTable } from '../../../../components/ui/Shimmer';
import { formatProductCode } from '../../../../utils/formatProductCode';
import { supplierTypeForBucket, type ServiceBucket } from './serviceMapping';
import { SVC_ICONS } from '../service-management/serviceIcons';
import {
  AddProductModal, EMPTY_MAPPING_DRAFT, Field, INR_FMT, MAP_ICO, MAP_PAGE_SIZE, MapChangesNote, MapFormFrame,
  MapPager, MapPopupFrame, MapSection, MappedProductsListCard, ProductPicker, SERVICE_BUCKET_LABEL, SVC_TYPE_BADGE,
  SelectInput, ServicePicker, auto, inrAmt, loadMappableProducts, mapActions, mapGstCell, mapSegCell, mapUomCell, money,
  recomputeMappingTotals, svcApiError, MAP_SVC_ROW_ICON, useMappedProductsPaging,
  type CurrencyOpt, type MappedServiceRow, type MappingPricing, type ProductMappingDraft, type ProductMappingOpt,
  type ProductMappingRow, type ServiceListRow, type ServiceMappingApiRow, type Setter,
} from './supplier-map-kit';

export function MappedServicesPopup(props: {
  vendorId: number;
  bucket: ServiceBucket;
  international: boolean;
  /** Popup close; not used when `inline`. */
  onClose?: () => void;
  onChanged?: () => void;
  code?: string;
  name?: string;
  /** Only the card (the Supplier View drawer), not the Map popup around it. */
  inline?: boolean;
  /** Reports the mapped count once loaded and after every change. */
  onCount?: (n: number) => void;
}) {
  const toast = useToast();
  const confirm = useConfirm();
  const { vendorId } = props;
  const [serverKind, setServerKind] = useState<{ bucket: ServiceBucket | null; international: boolean } | null>(null);
  const bucket: ServiceBucket = serverKind?.bucket ?? props.bucket;
  const international = serverKind ? serverKind.international : props.international;
  const servesNone = serverKind !== null && serverKind.bucket === null;
  /* Map Service picker: GET /vendors/{id}/mappable-services - every type of the supplier, unmapped only
     (the server decides). Read each time the form opens; null while loading. */
  const [mappable, setMappable] = useState<ServiceListRow[] | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [rows, setRows] = useState<MappedServiceRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState('');

  const [formOpen, setFormOpen] = useState(false);
  const [serviceId, setServiceId] = useState('');
  const [price, setPrice] = useState('');
  const [currency, setCurrency] = useState('');
  const [rate, setRate] = useState('');
  const [remarks, setRemarks] = useState('');
  const [tried, setTried] = useState(false);
  const [currencies, setCurrencies] = useState<CurrencyOpt[]>([]);

  /* One call: each live mapping carries its service's SAC, segment, UOM and regulatory level (?status=active). */
  const load = useCallback(async () => {
    try {
      const mapRes = await api.get<{
        data?: ServiceMappingApiRow[];
        meta?: { supplier_service_type?: ServiceBucket['serviceType'] | null; supplier_classification?: string | null; origin?: string | null };
      }>(`/vendors/${vendorId}/service-mappings`, { params: { status: 'active' } });
      const meta = mapRes.data?.meta;
      const kind = {
        bucket: meta?.supplier_service_type
          ? { serviceType: meta.supplier_service_type, classification: meta.supplier_classification ?? null }
          : null,
        international: meta?.origin === 'international',
      };
      setServerKind(kind);
      const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
      setRows((mapRes.data?.data ?? [])
        .filter(m => (m.status ?? 'active') === 'active')
        .map((m): MappedServiceRow => ({
          mapId: Number(m.id), serviceId: Number(m.service_id),
          code: m.service_code || '—', name: m.service_name || '—',
          hsn: m.hsn_code || '—',
          origin: m.origin === 'international' ? 'international' : 'domestic',
          currency: m.currency || 'INR', price: num(m.price),
          exchangeRate: m.exchange_rate != null ? num(m.exchange_rate) : null,
          gstPercentage: num(m.gst_percentage), gstAmount: num(m.gst_amount),
          total: num(m.total_amount), inr: num(m.inr_amount ?? m.total_amount), remarks: m.remarks ?? '',
          category: m.category || '', segment: m.segment || '', uom: m.uom || '',
          segmentCode: m.segment_code || '',
          segmentReg: m.segment_regulatory_status ?? null,
          tds: m.tds_percentage == null || m.tds_percentage === '' ? null : num(m.tds_percentage),
          serviceType: m.service_type ?? kind.bucket?.serviceType ?? null,
        })));
      setFailed(false);
    } catch {
      setFailed(true);
      setRows([]);
      toast.error('Load failed', 'Could not load the services for this supplier.');
    }
  }, [vendorId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, [load]);
  const onCount = props.onCount;
  useEffect(() => { if (rows) onCount?.(rows.length); }, [rows, onCount]);

  useEffect(() => {
    if (!international) return;
    api.get<{ currencies?: CurrencyOpt[] }>('/p2p/services/master-bundle')
      .then(r => setCurrencies((r.data?.currencies ?? []).filter(c => c.code && c.code.toUpperCase() !== 'INR')))
      .catch(() => setCurrencies([]));
  }, [international]);

  const haystacks = useMemo(() => {
    const amounts = (n: number) => Number.isFinite(n) ? [String(n), n.toFixed(2), INR_FMT.format(n), inrAmt(n)] : [];
    return (rows ?? []).map(r => [
      r.name, r.code, r.hsn, money(r.price, r.currency),
      ...amounts(r.price), ...amounts(r.gstAmount), ...amounts(r.total), ...amounts(r.inr),
      `${Number(r.gstPercentage.toFixed(2))}%`,
    ].map(v => String(v ?? '').toLowerCase()).join('\u0001'));
  }, [rows]);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (rows ?? []).filter((_, i) => !q || haystacks[i].includes(q));
  }, [rows, haystacks, search]);
  /* 5 rows a page (Figma upx); a new search starts again at page 1. */
  const [svcPage, setSvcPage] = useState(1);
  useEffect(() => { setSvcPage(1); }, [search]);
  const svcPages = Math.max(1, Math.ceil(filtered.length / MAP_PAGE_SIZE));
  const svcPageNo = Math.min(svcPage, svcPages);
  const svcStart = (svcPageNo - 1) * MAP_PAGE_SIZE;
  const svcRows = filtered.slice(svcStart, svcStart + MAP_PAGE_SIZE);

  const mapped = useMemo(() => new Set((rows ?? []).map(r => r.serviceId)), [rows]);
  const editRow = editingId != null ? (rows ?? []).find(r => r.mapId === editingId) ?? null : null;
  /* Unmapped services; in Edit the row's own service is added on top, so another one can be picked and the
     original picked back. */
  const pickable = useMemo(() => {
    const free = (mappable ?? []).filter(s => !mapped.has(s.id));
    if (!editRow) return free;
    const own: ServiceListRow = {
      id: editRow.serviceId, code: editRow.code, name: editRow.name, category: editRow.category || null,
      hsn_code: editRow.hsn !== '—' ? editRow.hsn : null, gst_percentage: editRow.gstPercentage,
      segment: editRow.segment || null, uom: editRow.uom || null, service_type: editRow.serviceType,
      segment_code: editRow.segmentCode || null, segment_regulatory_status: editRow.segmentReg, tds_percentage: editRow.tds,
    };
    return [own, ...free];
  }, [mappable, mapped, editRow]);
  const picked = pickable.find(s => String(s.id) === serviceId) ?? null;
  /* Edit with another service picked: saved as "map the new one, then unmap the old one" (see save). */
  const swapped = !!editRow && serviceId !== String(editRow.serviceId);

  const p = Number(price) || 0;
  const gstPct = Number(picked?.gst_percentage ?? editRow?.gstPercentage ?? 0);
  const gstAmt = international ? 0 : Math.round(p * gstPct) / 100;
  const total = Math.round((p + gstAmt) * 100) / 100;
  const fx = Number(rate) || 0;

  const errs = {
    service: !serviceId ? 'Select a service' : '',
    price: !(p > 0) ? 'Enter a price greater than 0' : '',
    currency: international && !currency ? 'Select the supplier’s currency' : '',
    rate: international && !(fx > 0) ? 'Enter the exchange rate (₹ per unit)' : '',
    gst: !international && (!editRow || swapped) && picked && picked.gst_percentage == null ? 'This service has no GST % yet — set it in Service Management first' : '',
  };
  const err = (k: keyof typeof errs) => (tried ? errs[k] || undefined : undefined);

  const loadMappable = async () => {
    setMappable(null);
    type Row = {
      service_id: number; service_code?: string | null; service_name?: string | null; hsn_sac_code?: string | null;
      service_type?: ServiceBucket['serviceType'] | null; category?: string | null;
      gst_percentage?: number | string | null; status?: string | null;
      segment?: string | null; segment_code?: string | null; segment_regulatory_status?: string | null;
      uom?: string | null; tds_percentage?: number | string | null;
    };
    try {
      /* One call: each row carries its own SAC, GST, segment, UOM and TDS, for every service type. */
      const res = await api.get<{ data?: Row[] }>(`/vendors/${vendorId}/mappable-services`, { params: { limit: 200 } });
      setMappable((res.data?.data ?? []).map((r): ServiceListRow => ({
        id: Number(r.service_id), code: r.service_code ?? '', name: r.service_name ?? '',
        category: r.category ?? null, hsn_code: r.hsn_sac_code ?? null,
        gst_percentage: r.gst_percentage != null ? Number(r.gst_percentage) : null, status: r.status ?? undefined,
        service_type: r.service_type ?? null,
        segment: r.segment ?? null, uom: r.uom ?? null, segment_code: r.segment_code ?? null,
        segment_regulatory_status: r.segment_regulatory_status ?? null, tds_percentage: r.tds_percentage ?? null,
      })));
    } catch {
      setMappable([]);
      toast.error('Load failed', 'Could not load the services this supplier can map.');
    }
  };

  const openForm = () => {
    setEditingId(null);
    setServiceId(''); setPrice(''); setRemarks(''); setTried(false);
    setCurrency(''); setRate('');
    setFormOpen(true);
    void loadMappable();
  };
  const openEdit = (r: MappedServiceRow) => {
    setEditingId(r.mapId);
    setServiceId(String(r.serviceId)); setPrice(String(r.price)); setRemarks(r.remarks); setTried(false);
    setCurrency(r.origin === 'international' ? r.currency.toUpperCase() : '');
    setRate(r.exchangeRate != null ? String(r.exchangeRate) : '');
    setFormOpen(true);
    void loadMappable();   // the other services it can be switched to
  };
  const closeForm = () => { setFormOpen(false); setEditingId(null); };

  const unmap = async (r: MappedServiceRow) => {
    const ok = await confirm({
      title: 'Unmap this service?',
      message: `${r.name} will no longer be mapped to this supplier. You can map it again later.`,
      confirmLabel: 'Unmap',
      cancelLabel: 'Cancel',
      tone: 'danger',
      icon: 'delete-bin-line',
    });
    if (!ok) return;
    setBusyId(r.mapId);
    try {
      await api.delete(`/vendors/${vendorId}/service-mappings/${r.mapId}`);
      toast.success('Service unmapped', `${r.name} is no longer mapped to this supplier.`);
      await load();
      props.onChanged?.();
    } catch (e) {
      toast.error('Could not unmap the service', svcApiError(e, 'Please try again.'));
    } finally { setBusyId(null); }
  };
  const pickCurrency = (c: string) => {
    setCurrency(c);
    const r = currencies.find(x => x.code.toUpperCase() === c)?.exchange_rate;
    setRate(r != null && Number(r) > 0 ? String(Number(r)) : '');
  };

  const save = async () => {
    setTried(true);
    if (Object.values(errs).some(Boolean)) {
      toast.warning('Fill in the service details', Object.values(errs).filter(Boolean)[0]);
      return;
    }
    try {
      if (editRow && !swapped) {
        await api.patch(`/vendors/${vendorId}/service-mappings/${editRow.mapId}`, {
          price: p,
          ...(international ? { currency, exchange_rate: fx } : {}),
          remarks: remarks.trim() || null,
        });
        toast.success('Service updated', `${editRow.name} has been updated for this supplier.`);
      } else {
        /* One row: GST comes from the service on the server; international sends currency + rate. */
        const res = await api.post<{ data?: { id?: number | string } }>(`/vendors/${vendorId}/service-mappings`, {
          service_id: Number(serviceId),
          price: p,
          ...(international ? { currency, exchange_rate: fx } : {}),
          remarks: remarks.trim() || null,
        });
        if (editRow) {
          /* Another service picked in Edit: the update API cannot change a mapping's service, so the new one is
             mapped and then the old one unmapped. If the old one cannot go, the new mapping is taken back so
             nothing changes, and the server's reason is shown. */
          try {
            await api.delete(`/vendors/${vendorId}/service-mappings/${editRow.mapId}`);
          } catch (delErr) {
            const newId = res.data?.data?.id;
            if (newId != null) await api.delete(`/vendors/${vendorId}/service-mappings/${newId}`).catch(() => undefined);
            throw delErr;
          }
          toast.success('Service updated', `${editRow.name} was replaced by ${picked?.name ?? 'the new service'} for this supplier.`);
        } else {
          toast.success('Service mapped', `${picked?.name ?? 'The service'} is now mapped to this supplier.`);
        }
      }
      closeForm();
      setSearch('');
      await load();
      props.onChanged?.();
    } catch (e) {
      toast.error(editRow ? 'Could not update the service' : 'Could not map the service', svcApiError(e, 'Please try again.'));
    }
  };

  // The card's note names the supplier type ("Trackable Services", Figma), else the bucket.
  const bucketLabel = supplierTypeForBucket(bucket.serviceType, bucket.classification) ?? SERVICE_BUCKET_LABEL[bucket.serviceType];

  const card = (
    <MapCard
      icon={SVC_ICONS.wrench}
      title="Mapped Services"
      count={rows?.length ?? 0}
      sub={bucketLabel}
      search={search}
      onSearch={setSearch}
      placeholder="Search service, code, SAC or segment…"
      action={(
        <MasterPopupAction onClick={openForm} disabled={rows === null || servesNone}
          title={servesNone ? 'This supplier’s type does not supply services' : undefined}>
          {MAP_ICO.plus}Map Service
        </MasterPopupAction>
      )}
    >
      {rows === null ? (
        <MasterPopupTableBox><ShimmerTable rows={5} cols={9} /></MasterPopupTableBox>
      ) : rows.length === 0 ? (
        <MasterPopupEmpty icon={SVC_ICONS.wrench} title="No services mapped yet">
          {failed ? 'Could not load the services. Close and open this popup to try again.'
            : servesNone ? 'This supplier’s type does not supply services, so no service can be mapped.'
            : <>Use <em>Map Service</em> to link the services this supplier can deliver for <em>{bucketLabel}</em>.</>}
        </MasterPopupEmpty>
      ) : filtered.length === 0 ? (
        <MasterPopupEmpty>No mapped services match "{search.trim()}".</MasterPopupEmpty>
      ) : (<>
        <MasterPopupTableBox>
          <MasterTable<(typeof svcRows)[number]> className="sup-map-tbl" rows={svcRows} rowKey={r => r.mapId} empty="" columns={[
            { key: 'sr', label: 'Sr. No', width: 56, render: (_r, i) => <MkSr n={svcStart + i + 1} /> },
            { key: 'svc', label: 'Service', width: 260, align: 'left', render: r => {
              const intl = r.origin === 'international';
              return (
                <div className="prd-lp">
                  <span className="prd-lthumb sup-map-svc-ico">{MAP_SVC_ROW_ICON}</span>
                  <div className="prd-lpi">
                    <b><MkClip text={r.name} max={20} /></b>
                    {r.category && <span className="sup-map-svc-sub" title={r.category}>{r.category}</span>}
                    <span className="prd-lpi-meta">
                      <span className="prd-lpi-code">{r.code}</span>
                      <span>SAC <em>{r.hsn}</em></span><i />
                      {intl ? <span><em>{r.currency}</em> pricing</span> : <span>GST <em>{Number(r.gstPercentage.toFixed(2))}%</em></span>}
                      {r.tds != null && <><i /><span>TDS <em>{Number(r.tds.toFixed(2))}%</em></span></>}
                    </span>
                  </div>
                </div>
              );
            } },
            { key: 'type', label: 'Service Type', width: 195, render: r => {
              const type = r.serviceType ? SVC_TYPE_BADGE[r.serviceType] : null;
              return type ? <span className={`sup-map-svctype sup-map-svctype--${type.tone}`}><i />{type.label}</span> : <MkDash />;
            } },
            { key: 'seg', label: 'Segment', width: 170, render: r => mapSegCell(r.segment, r.segmentCode, r.segmentReg) },
            { key: 'uom', label: 'UOM', width: 70, render: r => mapUomCell(r.uom) },
            { key: 'price', label: 'Price', width: 100, render: r => <span className="sup-map-amt">{money(r.price, r.currency)}</span> },
            { key: 'gst', label: 'GST (%)', width: 95, render: r => (r.origin === 'international' ? <MkPill tone="grey">No GST</MkPill> : mapGstCell(r.gstPercentage, r.gstAmount)) },
            { key: 'tot', label: 'Total Cost', width: 110, render: r => (r.origin === 'international'
              ? <><b className="sup-map-tot">{money(r.total, r.currency)}</b><small className="sup-map-gv">≈ {inrAmt(r.inr)}</small></>
              : <b className="sup-map-tot">{inrAmt(r.inr)}</b>) },
            { key: 'act', label: 'Action', width: 96, render: r => mapActions(busyId !== null, () => openEdit(r), () => { void unmap(r); }, 'service') },
          ]} />
        </MasterPopupTableBox>
        <MapPager unit={filtered.length === 1 ? 'service' : 'services'} total={filtered.length} page={svcPageNo} onPage={setSvcPage} />
      </>)}
    </MapCard>
  );

  return (
    <>
      {props.inline ? card : (
        <MapPopupFrame
          title={props.code ? `Map Services · ${props.code}` : 'Map Services'}
          sub={`${props.name ? `${props.name} — ` : ''}link services this supplier can deliver.`}
          icon={SVC_ICONS.wrench}
          busy={busyId !== null}
          onClose={() => props.onClose?.()}
          footerStart={<MapChangesNote code={props.code} />}
        >
          {card}
        </MapPopupFrame>
      )}

      {formOpen && (
        <MapFormFrame
          title={editRow ? 'Edit Mapped Service' : 'Map Service'}
          sub={<>Link a service with purchase price &amp; GST for {props.name ? <b>{props.name}</b> : 'this supplier'}</>}
          icon={SVC_ICONS.wrench}
          saveLabel={editRow ? 'Update Service' : 'Save Service'}
          onClose={closeForm}
          onSave={save}
        >
          <MapSection icon={SVC_ICONS.wrench} title="Service Details" note="Pick a service — code, SAC, type and GST fill in automatically">
            <div className="avm-grid-3">
              <div className="sup-map-span">
                <Field label="Service Name" required error={err('service')}>
                  {/* In Edit the row's own service is pre-selected and another one can be picked. */}
                  <ServicePicker value={serviceId} onChange={setServiceId}
                    services={pickable} typeName={bucketLabel}
                    placeholder={mappable === null ? 'Loading services…' : 'Select Service Name'}
                    disabled={mappable === null}
                    emptyText={`No unmapped service in ${bucketLabel}${bucket.classification ? ` (${bucket.classification})` : ''} — add one in Service Management.`} />
                </Field>
              </div>
              <Field label="Service Code">{auto(picked?.code ?? editRow?.code ?? '', 'Auto-fills from service')}</Field>
              <Field label="HSN / SAC Code">{auto(picked?.hsn_code ?? (editRow && editRow.hsn !== '—' ? editRow.hsn : ''), 'Auto-fills from service')}</Field>
              {/* Empty until a service is picked (Figma); then the supplier's service type. */}
              <Field label="Service Type">{auto(editRow && !swapped ? (editRow.category || bucketLabel) : picked ? bucketLabel : '', 'Auto-fills from service')}</Field>
            </div>
          </MapSection>
          <MapSection icon={international ? MAP_ICO.globe : MAP_ICO.rupee}
            title={international ? 'Pricing & Exchange Rate' : 'Pricing & GST'}
            note={international ? 'Enter the price in the supplier’s currency — the ₹ value is calculated' : 'Enter the purchase price — GST amount and total are calculated'}>
            {international ? (
              <div className="avm-grid-4">
                <Field label="Currency" required error={err('currency')}>
                  <SelectInput value={currency} onChange={pickCurrency} placeholder="Select Currency"
                    options={currencies.map(c => ({ value: c.code.toUpperCase(), label: c.name ? `${c.code.toUpperCase()} · ${c.name}` : c.code.toUpperCase() }))} />
                </Field>
                <Field label={`Price${currency ? ` (${currency})` : ''}`} required error={err('price')}>
                  <MasterInput type="number" min="0" step="0.01" placeholder="Enter price" value={price} onChange={e => setPrice(e.target.value)} />
                </Field>
                <Field label="Exchange Rate (₹)" required error={err('rate')}>
                  <MasterInput type="number" min="0" step="0.0001" placeholder="₹ per unit" value={rate} onChange={e => setRate(e.target.value)} />
                </Field>
                <Field label="₹ Value">{auto(p && fx ? inrAmt(Math.round(total * fx * 100) / 100) : '', 'Auto-computed')}</Field>
              </div>
            ) : (
              <div className="avm-grid-4">
                <Field label="Purchase Price (₹)" required error={err('price')}>
                  <MasterInput type="number" min="0" step="0.01" placeholder="Enter purchase price" value={price} onChange={e => setPrice(e.target.value)} />
                </Field>
                <Field label="GST %" error={err('gst')}>{auto((picked && picked.gst_percentage != null) || editRow ? String(gstPct) : '', 'From service')}</Field>
                <Field label="GST Amount (₹)">{auto((picked || editRow) && p ? gstAmt.toFixed(2) : '', 'Auto-computed')}</Field>
                <Field label="Total Amount (₹)">{auto((picked || editRow) && p ? total.toFixed(2) : '', 'Auto-computed')}</Field>
              </div>
            )}
          </MapSection>
        </MapFormFrame>
      )}
    </>
  );
}

/** A Map card (Figma svf-suphead + its table): the kit card - icon, title + count, the note under it, the
    search (once there is something to search) and the card's action. Also the Supplier View's Purchase Orders card. */
export function MapCard(props: {
  icon: ReactNode;
  title: string;
  count: number;
  sub: string;
  search: string;
  onSearch: (v: string) => void;
  placeholder: string;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const searchable = props.count > 0 || !!props.search;
  return (
    <MasterPopupCard className={props.className} icon={props.icon} title={props.title} count={props.count || undefined} sub={props.sub}
      actions={(searchable || props.action) ? <>
        {searchable && <MasterPopupSearch value={props.search} onChange={props.onSearch} placeholder={props.placeholder} />}
        {props.action}
      </> : undefined}>
      {props.children}
    </MasterPopupCard>
  );
}

export function MappedProductsViewPopup(props: {
  vendorId: number;
  code: string;
  name: string;
  segments?: string[];
  /** Popup close; not used when `inline`. */
  onClose?: () => void;
  onChanged?: () => void;
  /** Only the card (the Supplier View drawer), not the Map popup around it. */
  inline?: boolean;
  /** Reports the mapped count once loaded and after every change. */
  onCount?: (n: number) => void;
  /** Hands back the mapped rows once loaded and after every change (the wizard keeps its copy in step). */
  onRowsChange?: (rows: ProductMappingRow[]) => void;
}) {
  const toast = useToast();
  const confirm = useConfirm();
  const [rows, setRows] = useState<ProductMappingRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  // Search only: the Map popup lists every mapped product (no pager; the table scrolls).
  const paging = useMappedProductsPaging(rows, MAP_PAGE_SIZE);

  const [mapOpen,     setMapOpen]     = useState(false);
  const [mapEditingId, setMapEditingId] = useState<string | null>(null);
  const [mapDraft,    setMapDraft]    = useState<ProductMappingDraft>(EMPTY_MAPPING_DRAFT);
  const [productOpts, setProductOpts] = useState<ProductMappingOpt[]>([]);
  const [saving,      setSaving]      = useState(false);

  const [newProductOpen, setNewProductOpen] = useState(false);
  const [newProductId,   setNewProductId]   = useState<number | null>(null);
  const [newProductBusy, setNewProductBusy] = useState(false);
  const [pricing, setPricing] = useState<MappingPricing | null>(null);

  /* Each load takes a number; only the newest may fill the table, so a slow answer for an earlier
     supplier (or one that lands after the popup closed) never overwrites the current list. */
  const loadSeq = useRef(0);
  const loadMappings = async (): Promise<ProductMappingRow[]> => {
    const seq = ++loadSeq.current;
    const isCurrent = () => seq === loadSeq.current;
    type ApiRow = {
      id: number; product_id?: number | null;
      product_code?: string | null; product_name?: string | null;
      hsn_sac_code?: string | null; segment?: string | null; segment_regulatory_status?: string | null; batch_serial_lot?: string | null;
      purchase_price?: number | string | null; gst_percentage?: number | string | null;
      gst_amount?: number | string | null; total_amount?: number | string | null;
      currency?: string | null; inr_amount?: number | string | null;
      /* Not sent yet (VendorController::productMappings) - shown as soon as they are. */
      generic_name?: string | null; primary_image_url?: string | null; haz_type?: string | null;
      hazardous_class?: string | null; uom?: string | null; segment_code?: string | null;
    };
    try {
      const res = await api.get<{ data?: ApiRow[] }>(`/vendors/${props.vendorId}/product-mappings`);
      const list = Array.isArray(res.data) ? res.data as ApiRow[] : (res.data?.data ?? []);
      const mapped: ProductMappingRow[] = list.map(m => ({
        id: String(m.id),
        productId: m.product_id ?? null,
        productCode: m.product_code ?? '',
        productName: m.product_name ?? '—',
        hsnSacCode: m.hsn_sac_code ?? '',
        segment: m.segment ?? '',
        segmentReg: m.segment_regulatory_status ?? null,
        batchSerialLot: m.batch_serial_lot ?? '',
        purchasePrice: Number(m.purchase_price ?? 0),
        gstPercentage: Number(m.gst_percentage ?? 0),
        gstAmount: Number(m.gst_amount ?? 0),
        totalAmount: Number(m.total_amount ?? 0),
        genericName: m.generic_name ?? '',
        imageUrl: m.primary_image_url ?? '',
        hazardous: m.haz_type ? !/non/i.test(m.haz_type) : null,
        hazardClass: m.hazardous_class ?? '',
        uom: m.uom ?? '',
        segmentCode: m.segment_code ?? '',
        currency: m.currency || 'INR',
        inr: Number(m.inr_amount ?? m.total_amount ?? 0),
      }));
      if (isCurrent()) {
        setRows(mapped);
        setFailed(false);
      }
      return mapped;
    } catch {
      if (isCurrent()) {
        setFailed(true);
        setRows([]);
        toast.error('Load failed', 'Could not load the mapped products for this supplier.');
      }
      return [];
    }
  };

  useEffect(() => {
    void loadMappings();
    // Cleanup (another supplier, or the popup closed): the load still in flight is no longer current.
    return () => { loadSeq.current++; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.vendorId]);
  const { onCount, onRowsChange } = props;
  useEffect(() => { if (rows) { onCount?.(rows.length); onRowsChange?.(rows); } }, [rows, onCount, onRowsChange]);

  /* The server already limits the list to this supplier's segments and leaves out mapped products. Editing a
     row adds that row's own product back on top, so it stays pickable while another product is tried. */
  const editingRow = mapEditingId ? (rows ?? []).find(r => r.id === mapEditingId) ?? null : null;
  const mappableOpts = useMemo(() => {
    const row = editingRow;
    if (!row || row.productId == null || productOpts.some(o => o.value === String(row.productId))) return productOpts;
    const code = formatProductCode(row.productCode) || row.productCode;
    return [{
      value: String(row.productId), label: `${code} — ${row.productName}`.replace(/^ — /, ''), code: row.productCode,
      name: row.productName, hsn: row.hsnSacCode, segment: row.segment, segmentId: null,
      basePrice: '', gstPercentage: String(row.gstPercentage ?? ''), genericName: row.genericName, imageUrl: row.imageUrl,
    }, ...productOpts];
  }, [productOpts, editingRow]);

  /* Read again after every map / unmap: the server's list changes with them. */
  const ensureProductOpts = async () => {
    if (productOpts.length) return;
    try { const r = await loadMappableProducts(props.vendorId); setProductOpts(r.opts); setPricing(r.pricing); }
    catch { toast.error('Load failed', 'Could not load the product list.'); }
  };

  const openMapForm = async () => {
    setMapEditingId(null);
    setMapDraft(EMPTY_MAPPING_DRAFT);
    setMapOpen(true);
    await ensureProductOpts();
  };

  const openEditForm = async (rowId: string) => {
    const row = (rows ?? []).find(r => r.id === rowId);
    if (!row) return;
    setMapEditingId(rowId);
    setMapDraft({
      productId:      row.productId != null ? String(row.productId) : '',
      productCode:    row.productCode,
      productName:    row.productName,
      hsnSacCode:     row.hsnSacCode,
      segment:        row.segment,
      batchSerialLot: row.batchSerialLot,
      purchasePrice:  String(row.purchasePrice ?? ''),
      gstPercentage:  String(row.gstPercentage ?? ''),
      gstAmount:      String(row.gstAmount ?? ''),
      totalAmount:    String(row.totalAmount ?? ''),
    });
    setMapOpen(true);
    await ensureProductOpts();
  };

  const reloadProductOpts = async (newId: number) => {
    setNewProductBusy(true);
    try {
      const { opts, pricing: p } = await loadMappableProducts(props.vendorId);
      setProductOpts(opts);
      setPricing(p);
      const fresh = opts.find(o => o.value === String(newId));
      if (!fresh) {
        toast.info('Not in the list yet', `The product was saved, but it isn't in one of ${props.code}'s segments, so it can't be mapped here.`);
        return;
      }
      toast.success('Product created', `Select ${fresh.name || 'it'} in Product Name to map it.`);
    } catch {
      toast.error('Could not refresh', 'The product was saved — reopen this form to select it.');
    } finally { setNewProductBusy(false); }
  };

  const onMapProductChange = (productIdStr: string) => {
    const picked = mappableOpts.find(p => p.value === productIdStr);
    setMapDraft(d => recomputeMappingTotals({
      ...d,
      productId:     productIdStr,
      productCode:   picked?.code ?? '',
      productName:   picked?.name ?? '',
      hsnSacCode:    picked?.hsn  ?? '',
      segment:       picked?.segment ?? '',
      // An overseas supplier charges no GST (the server saves 0).
      gstPercentage: pricing ? '0' : picked?.gstPercentage ?? d.gstPercentage,
    }));
  };

  const saveMapping = async () => {
    if (!mapDraft.productId)      { toast.error('Missing field', 'Pick a Product Name'); return; }
    if (!mapDraft.purchasePrice)  { toast.error('Missing field', 'Enter a Purchase Price'); return; }
    setSaving(true);
    try {
      /* One row at a time: add = POST, edit = PATCH (price / batch). The server takes GST from the product and,
         for an international supplier, the currency and rate from its masters. */
      const body = { purchase_price: Number(mapDraft.purchasePrice || 0), batch_serial_lot: mapDraft.batchSerialLot || null };
      const old = editingRow;
      const swapped = !!old && String(old.productId ?? '') !== mapDraft.productId;
      if (old && !swapped) await api.patch(`/vendors/${props.vendorId}/product-mappings/${old.id}`, body);
      else {
        const res = await api.post<{ data?: { id: number | string }[] }>(`/vendors/${props.vendorId}/product-mappings`, { product_id: Number(mapDraft.productId), ...body });
        /* Another product picked in Edit: the update API cannot change a mapping's product, so the new product
           is mapped and then the old mapping removed. When the old one cannot go (e.g. it is on a Purchase
           Order), the new mapping is taken back so nothing changes, and the server's reason is shown. */
        if (old && swapped) {
          try {
            await api.delete(`/vendors/${props.vendorId}/product-mappings/${old.id}`);
          } catch (delErr) {
            const newId = res.data?.data?.[0]?.id;
            if (newId != null) await api.delete(`/vendors/${props.vendorId}/product-mappings/${newId}`).catch(() => undefined);
            throw delErr;
          }
        }
      }
      setProductOpts([]);
      setMapOpen(false);
      setMapEditingId(null);
      await loadMappings();
      props.onChanged?.();
      toast.success(
        old ? 'Mapping updated' : 'Product mapped',
        swapped && old
          ? `${old.productName || 'The product'} was replaced by ${mapDraft.productName || 'the new product'} for ${props.code}.`
          : old
            ? `${mapDraft.productName || 'Product'} has been updated for ${props.code}.`
            : `${mapDraft.productName || 'Product'} is now linked to ${props.code}.`,
      );
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message || 'Could not save the product mapping';
      toast.error('Save failed', msg);
    } finally { setSaving(false); }
  };

  /* Unmap (the Figma's Delete): DELETE this one row. The server refuses (422, its message is shown) when the
     product is on one of this supplier's Purchase Orders. */
  const unmapProduct = async (row: ProductMappingRow) => {
    const ok = await confirm({
      title: 'Unmap this product?',
      message: `${row.productName} will no longer be linked to ${props.code}.`,
      confirmLabel: 'Unmap',
      cancelLabel: 'Cancel',
      tone: 'danger',
      icon: 'delete-bin-line',
    });
    if (!ok) return;
    setSaving(true);
    try {
      await api.delete(`/vendors/${props.vendorId}/product-mappings/${row.id}`);
      setProductOpts([]);
      await loadMappings();
      props.onChanged?.();
      toast.success('Product unmapped', `${row.productName} is no longer linked to ${props.code}.`);
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message || 'Could not unmap the product';
      toast.error('Unmap failed', msg);
    } finally { setSaving(false); }
  };

  const card = (
    <MapCard
      icon={MAP_ICO.tag}
      title="Mapped Products"
      count={rows?.length ?? 0}
      sub="Material / Goods this supplier can supply"
      search={paging.search}
      onSearch={paging.setSearch}
      placeholder="Search product, code, HSN or segment…"
      action={<MasterPopupAction onClick={openMapForm} disabled={saving}>{MAP_ICO.plus}Map Product</MasterPopupAction>}
    >
      {rows === null ? (
        <MasterPopupTableBox><ShimmerTable rows={5} cols={9} /></MasterPopupTableBox>
      ) : (
        <MappedProductsListCard
          paging={paging}
          onEdit={openEditForm}
          onUnmap={row => { void unmapProduct(row); }}
          busy={saving}
          empty={failed
            ? 'Could not load the mapped products. Close and try again.'
            : rows.length === 0 ? <>Use <em>Map Product</em> to link the <em>Material / Goods</em> this supplier can supply, with price &amp; GST.</> : null}
        />
      )}
    </MapCard>
  );

  return (
    <>
    {props.inline ? card : (
      <MapPopupFrame
        title={`Map Products · ${props.code}`}
        sub={`${props.name} — link products this supplier can supply.`}
        icon={MAP_ICO.tag}
        busy={saving}
        onClose={() => props.onClose?.()}
        footerStart={<MapChangesNote code={props.code} />}
      >
        {card}
      </MapPopupFrame>
    )}

    {newProductOpen && (
      <Suspense fallback={null}>
        <style>{'.apm-backdrop{z-index:1120;}.apm-sup-overlay:not(.sup-map-ov){z-index:1125;}.apm-gst-overlay{z-index:1180;}'}</style>
        <AddProductModal
          productId={newProductId}
          hideSupplierMapping
          onClose={() => { setNewProductOpen(false); setNewProductId(null); }}
          onSaved={(productId, finalised) => {
            if (!finalised) { setNewProductId(productId); return; }
            setNewProductOpen(false);
            setNewProductId(null);
            void reloadProductOpts(productId);
          }}
        />
      </Suspense>
    )}

    {mapOpen && (
      <AddProductMappingPopup
        supplierName={props.name}
        optsLoaded
        draft={mapDraft}
        setDraft={setMapDraft}
        productOpts={mappableOpts}
        pricing={pricing}
        onProductChange={onMapProductChange}
        recompute={recomputeMappingTotals}
        editing={mapEditingId !== null}
        onAddProduct={mapEditingId === null ? () => setNewProductOpen(true) : undefined}
        addingProduct={newProductBusy}
        onClose={() => { setMapOpen(false); setMapEditingId(null); }}
        onSave={saveMapping}
      />
    )}
    </>
  );
}

/** A supplier with both a goods type and a service type (Figma slMapOpen, both books): one Map popup
    with the Mapped Products card and the Mapped Services card, each saving on its own as in its own popup. */
export function MappedProductsServicesPopup(props: {
  vendorId: number;
  code: string;
  name: string;
  segments?: string[];
  bucket: ServiceBucket;
  international: boolean;
  onClose: () => void;
  onChanged?: () => void;
  /** The mapped products after every change (the wizard keeps its copy in step). */
  onProductRowsChange?: (rows: ProductMappingRow[]) => void;
}) {
  return (
    <MapPopupFrame
      title={`Map Products & Services · ${props.code}`}
      sub={`${props.name} — link products and services this supplier can supply.`}
      icon={SVC_ICONS.mapUser}
      onClose={props.onClose}
      footerStart={<MapChangesNote code={props.code} />}
    >
      <div className="sup-map-both">
        <MappedProductsViewPopup inline vendorId={props.vendorId} code={props.code} name={props.name}
          segments={props.segments} onChanged={props.onChanged} onRowsChange={props.onProductRowsChange} />
        <MappedServicesPopup inline vendorId={props.vendorId} bucket={props.bucket} international={props.international}
          code={props.code} name={props.name} onChanged={props.onChanged} />
      </div>
    </MapPopupFrame>
  );
}

/** A read-only list about one supplier (Figma slListModal: Supplier Types, Supplier Segments) on the
    Map popup frame: one card with a count and a table, "Read-only" note, Close. */
/** Read-only "+N" list (Supplier Types / Segments) from the Supplier list and the View popup: the Master
 *  Kit popup and table (as the Customer list's "+N" popups). The table keeps .sup-info-tbl so the supplier
 *  type pills keep their colours. */
export function SupplierInfoPopup(props: {
  title: string;
  sub: string;
  icon: 'tag' | 'layers';
  cardTitle: string;
  head: string[];
  rows: ReactNode[][];
  /** Text columns left-aligned (all but Sr. No) - the Supplier Types / Segments lists. */
  alignLeft?: boolean;
  onClose: () => void;
}) {
  const icon = props.icon === 'tag' ? MAP_ICO.tag : MAP_ICO.layers;
  return (
    <MasterPopup size="narrow" width={760} icon={icon} title={props.title} sub={props.sub} onClose={props.onClose}
      footerStart={<MasterPopupNote icon={MAP_ICO.info}>Read-only · edit from Edit Supplier</MasterPopupNote>}
      footer={<MasterPopupButton primary onClick={props.onClose}>Close</MasterPopupButton>}>
      <MasterPopupCard icon={icon} title={props.cardTitle} count={props.rows.length}>
        <div className="sup-info-tbl">
          <MasterPopupTable alignLeft={props.alignLeft} maxRows={5} head={props.head} rows={props.rows} />
        </div>
      </MasterPopupCard>
    </MasterPopup>
  );
}

export function AddProductMappingPopup(props: {
  draft: ProductMappingDraft;
  setDraft: Setter<ProductMappingDraft>;
  productOpts: ProductMappingOpt[];
  onProductChange: (productIdStr: string) => void;
  recompute: (d: ProductMappingDraft) => ProductMappingDraft;
  onClose: () => void;
  onSave: () => void | Promise<void>;
  onAddProduct?: () => void;
  addingProduct?: boolean;
  optsLoaded?: boolean;
  editing?: boolean;
  /** Shown in the subtitle ("…for <supplier>"). */
  supplierName?: string;
  /** An international supplier: priced in its currency, no GST (as the server saves it). */
  pricing?: MappingPricing | null;
}) {
  const { draft, setDraft, productOpts, onProductChange, recompute, onClose, onSave, pricing } = props;
  const cur = pricing ? pricing.currency : '₹';
  const totalNum = parseFloat(draft.totalAmount);
  const inrNote = pricing?.rate && Number.isFinite(totalNum) ? ` · ≈ ${inrAmt(totalNum * pricing.rate)}` : '';
  /* Figma sfOpenProductForm: Product Details (name, then code / HSN / segment) and Pricing & GST (4 across). */
  return (
    <MapFormFrame
      title={props.editing ? 'Edit Mapped Product' : 'Map Product'}
      sub={<>Link a product with purchase price &amp; GST for {props.supplierName ? <b>{props.supplierName}</b> : 'this supplier'}</>}
      icon={MAP_ICO.box}
      saveLabel={props.editing ? 'Save Changes' : 'Save Product'}
      onClose={onClose}
      onSave={onSave}
    >
      <MapSection icon={MAP_ICO.box} title="Product Details" note="Pick a product — code, HSN / SAC, segment and GST fill in automatically">
        <div className="avm-grid-3">
          <div className="sup-map-span">
            <Field label="Product Name" required addNew={!!props.onAddProduct && !props.editing} addLoading={props.addingProduct} onAdd={props.onAddProduct}>
              <ProductPicker
                value={draft.productId}
                onChange={onProductChange}
                placeholder={props.optsLoaded ? 'Select Product Name' : 'Loading products…'}
                options={productOpts}
                disabled={!props.optsLoaded}
                emptyText="No product in this supplier’s segments — use + to create one."
              />
            </Field>
          </div>
          <Field label="Product Code">{auto(formatProductCode(draft.productCode) || draft.productCode, 'Auto-fills from product')}</Field>
          <Field label="HSN / SAC Code">{auto(draft.hsnSacCode, 'Auto-fills from product')}</Field>
          <Field label="Segment">{auto(draft.segment, 'Auto-fills from product')}</Field>
        </div>
      </MapSection>
      <MapSection icon={MAP_ICO.rupee} title="Pricing & GST" note={pricing
        ? `Price in ${pricing.currency} — no GST from an overseas supplier${pricing.rate ? ` · 1 ${pricing.currency} = ${inrAmt(pricing.rate)}` : ''}${inrNote}`
        : 'Enter the purchase price — GST amount and total are calculated'}>
        <div className="avm-grid-4">
          <Field label={`Purchase Price (${cur})`} required>
            <div className={`avm-rs${cur.length > 1 ? ' is-code' : ''}`}>
              <span className="avm-rs-sym" aria-hidden>{cur}</span>
              <MasterInput type="number" min="0" step="0.01" placeholder="Enter purchase price" value={draft.purchasePrice} onChange={e => setDraft(recompute({ ...draft, purchasePrice: e.target.value }))} />
            </div>
          </Field>
          <Field label="GST %">
            {pricing
              ? auto('Not charged', '', 'An overseas supplier charges no GST')
              : auto(draft.gstPercentage ? `${draft.gstPercentage}%` : '', 'From product', "GST % comes from the product's Sales Config — not editable here")}
          </Field>
          <Field label={`GST Amount (${cur})`}>{auto(draft.gstAmount, 'Auto-computed')}</Field>
          <Field label={`Total Amount (${cur})`}>{auto(draft.totalAmount, 'Auto-computed')}</Field>
        </div>
      </MapSection>
    </MapFormFrame>
  );
}
