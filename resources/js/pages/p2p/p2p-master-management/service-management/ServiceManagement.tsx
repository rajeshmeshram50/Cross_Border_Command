import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import './service-management.css';
import {
  MasterPage, MasterHeader, MasterHeaderButton, MasterPanel, MasterScrollArea, MasterToolbar, MasterTabs, MasterSubTabs, MasterFilterButton,
  MasterSearch, MasterTable, MasterListEmpty, MasterListEmptyAction, TableFooter,
  MkSr, MkCode, MkEntity, MkTag, MkStack, MkId, MkBadge, MkPill, MkCodeChip, MkLine, MkLineSep, MkTwoLine, MkClip, MkDash,
  MkCount, MkSwitch, MkActions, MkAction, MasterIcon,
  type MasterColumn,
} from '../../../../components/master-kit';
import { Shimmer } from '../../../../components/ui/Shimmer';
import Tooltip from '../../../../components/ui/Tooltip';
import { useToast } from '../../../../contexts/ToastContext';
import api from '../../../../api';
import {
  subLabel, subOf, SVC_TYPES, tabOfKind,
  type MappedSupplier, type OtherType, type ServiceKind, type ServiceRecord, type ServiceTab,
} from './serviceData';
import {
  TAB_TO_TYPE, addServiceSupplier, fetchServiceDetail, fetchServiceList, fetchServiceSuppliers, repriced,
  rowToRecord, setServiceStatus, unmapServiceSupplier, updateServiceSupplier, type ServiceCounts,
} from './serviceApi';
import { loadSegmentRows, segmentReg } from '../masterDataApi';
import { apiError } from '../../../../utils/apiError';
import { SVC_ICONS } from './serviceIcons';
import type { ServiceFormInput } from './ServiceFormModal';
import { lazyPage } from '../../../../utils/lazyPage';
import { useBodyClass } from '../../../../utils/useBodyClass';
import ServiceFilterDrawer, { defsFor, filterCount, type FilterKey, type ServiceFilters } from './ServiceFilterDrawer';

const ServiceTypeGate = lazyPage(() => import('./ServiceTypeGate'));
const ServiceFormModal = lazyPage(() => import('./ServiceFormModal'));
const ServiceSupplierModal = lazyPage(() => import('./ServiceSupplierModal'));

const PAGE_SIZE_OPTIONS = [10, 25, 50];

const bucketOf = (r: ServiceRecord | null) => {
  if (!r) return null;
  const tab = tabOfKind(r.kind);
  const classification = r.kind === 'soft' ? null : subOf(r);
  return { service_type: TAB_TO_TYPE[tab], classification, segment_id: r.segmentId };
};

const STEPS = [
  { title: 'Create Service', desc: 'Define service name, code, scope and description.', icon: MasterIcon.plus(16, 2.1) },
  { title: 'Service Classification', desc: 'Classify as Self-Consumable, Soft / Digital or Other Operational.', icon: MasterIcon.tag(16, 2.1) },
  { title: 'SLA & Pricing Terms', desc: 'Set SLAs, billing cycle, renewal and pricing terms.', icon: SVC_ICONS.note },
  { title: 'Supplier Mapping', desc: 'Link services with eligible service providers.', icon: SVC_ICONS.link },
];

const TABS: Array<{ key: ServiceTab; label: string; icon: ReactNode }> = [
  { key: 'material', label: SVC_TYPES.material.l, icon: SVC_ICONS.self },
  { key: 'soft', label: SVC_TYPES.soft.l, icon: SVC_ICONS.soft },
  { key: 'other', label: SVC_TYPES.other.l, icon: SVC_ICONS.other },
];

type ColKey =
  | 'sr' | 'code' | 'name' | 'desc' | 'kind' | 'category' | 'ctype' | 'hsn' | 'provider'
  | 'segment' | 'delivery' | 'billing' | 'uom' | 'condition' | 'mapped' | 'action';
type Col = { key: ColKey; label: string; width: number };

const C = {
  sr: { key: 'sr', label: 'Sr. No', width: 50 },
  code: { key: 'code', label: 'Service Code', width: 96 },
  name: { key: 'name', label: 'Service Name', width: 210 },
  desc: { key: 'desc', label: 'Service Description', width: 190 },
  hsn: { key: 'hsn', label: 'HSN / SAC Code', width: 104 },
  provider: { key: 'provider', label: 'Service Provider / Brand', width: 130 },
  segment: { key: 'segment', label: 'Service Segment', width: 130 },
  uom: { key: 'uom', label: 'UOM', width: 64 },
  mapped: { key: 'mapped', label: 'Mapped Suppliers', width: 92 },
  action: { key: 'action', label: 'Action', width: 160 },
} satisfies Record<string, Col>;

const COLUMNS: Record<ServiceTab, Col[]> = {
  material: [
    C.sr, C.code, C.name, C.desc, { key: 'kind', label: 'Service Category', width: 130 }, C.hsn,
    C.provider, C.segment, C.uom, { key: 'condition', label: 'Condition', width: 124 }, C.mapped, C.action,
  ],
  soft: [
    C.sr, C.code, C.name, C.desc, { key: 'category', label: 'Service Category', width: 140 }, C.hsn,
    C.provider, C.segment, { key: 'delivery', label: 'Service Delivery Type', width: 120 }, C.uom, C.mapped, C.action,
  ],
  other: [
    C.sr, C.code, C.name, C.desc, { key: 'ctype', label: 'Service Category / Type', width: 150 }, C.hsn,
    { key: 'provider', label: 'Service Provider / Vendor', width: 130 }, C.segment,
    { key: 'billing', label: 'Billing Frequency', width: 104 }, C.uom, C.mapped, C.action,
  ],
};
const LEFT: ColKey[] = ['name', 'desc'];

const TAB_SCOPED: FilterKey[] = ['category', 'stype'];

const subsFor = (tab: ServiceTab, sub: string, f: ServiceFilters) => {
  const allSubs = SVC_TYPES[tab].subs.map(s => s.k).filter(k => k !== 'all');
  const picked = (f.stype ?? []).filter(k => allSubs.includes(k));
  return sub !== 'all'
    ? (picked.length && !picked.includes(sub) ? [] : [sub])
    : (picked.length && picked.length < allSubs.length ? picked : ['all']);
};

const isBlank = (v?: string) => !v || /^select\b/i.test(v.trim());
const descCell = (v: string | undefined) => (isBlank(v)
  ? <MkDash />
  : <Tooltip label={v!}><span className="svl-desc">{v}</span></Tooltip>);
const textCell = (v: string | undefined) => (isBlank(v) ? <MkDash /> : <MkTwoLine center title={<MkClip text={v!} max={16} />} />);
const dmy = (iso?: string) => {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString('en-GB') : undefined;
};
const tag = (v: string | undefined) => (isBlank(v) ? <MkDash /> : <MkTag title={v}>{v}</MkTag>);

export default function ServiceManagement() {
  useBodyClass('svm-page-on');
  const toast = useToast();

  const [rows, setRows] = useState<ServiceRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState<ServiceCounts | null>(null);
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const reload = useCallback(() => setReloadKey(k => k + 1), []);
  const [tab, setTab] = useState<ServiceTab>('material');
  const [subs, setSubs] = useState<Record<ServiceTab, string>>({ material: 'all', soft: 'all', other: 'all' });
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const [gateOpen, setGateOpen] = useState(false);
  const [formFor, setFormFor] = useState<ServiceFormInput | null>(null);
  const [mapFor, setMapFor] = useState<ServiceRecord | null>(null);
  const [statusBusy, setStatusBusy] = useState<string | null>(null);
  const [mapLoading, setMapLoading] = useState(false);
  const [mapBusy, setMapBusy] = useState(false);
  const [formKey, setFormKey] = useState(0);

  const sub = subs[tab];

  const [shared, setShared] = useState<ServiceFilters>({});
  const [perTab, setPerTab] = useState<Record<ServiceTab, ServiceFilters>>({ material: {}, soft: {}, other: {} });
  const filters = useMemo(() => {
    const merged: ServiceFilters = { ...shared, ...perTab[tab] };
    const keys = new Set<FilterKey>(defsFor(tab).map(d => d.k));
    return Object.fromEntries(Object.entries(merged).filter(([k, v]) => keys.has(k as FilterKey) && v?.length)) as ServiceFilters;
  }, [shared, perTab, tab]);
  const setFilters = (next: ServiceFilters) => {
    const clean = Object.fromEntries(Object.entries(next).filter(([, v]) => v?.length)) as ServiceFilters;
    if (!Object.keys(clean).length) {
      setShared({});
      setPerTab({ material: {}, soft: {}, other: {} });
      return;
    }
    const own: ServiceFilters = {};
    const rest: ServiceFilters = { ...shared };
    defsFor(tab).forEach(d => {
      if (TAB_SCOPED.includes(d.k)) { if (clean[d.k]) own[d.k] = clean[d.k]; }
      else if (clean[d.k]) rest[d.k] = clean[d.k];
      else delete rest[d.k];
    });
    setShared(rest);
    setPerTab(p => ({ ...p, [tab]: own }));
  };
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [segInfo, setSegInfo] = useState<Record<string, SegInfo>>({});
  const nFilters = filterCount(filters);
  const filtering = nFilters > 0;

  useEffect(() => {
    loadSegmentRows(true)
      .then(rows => {
        const map: Record<string, SegInfo> = {};
        rows.forEach(sg => {
          if (!sg.name) return;
          map[sg.name.trim().toLowerCase()] = { code: sg.code ?? '', reg: segmentReg(sg.regulatory_status) === 'highly' ? 'High' : 'Low' };
        });
        setSegInfo(map);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    setLoading(true);
    const subsWanted = subsFor(tab, sub, filters);
    const one = (s: string, pg: number, per: number) => fetchServiceList({ tab, sub: s, q: debouncedQuery, page: pg, perPage: per, filters }, ctrl.signal);
    const load = async (): Promise<{ list: ServiceRecord[]; total: number; counts: ServiceCounts | null; last: number }> => {
      if (subsWanted.length === 1) {
        const res = await one(subsWanted[0], page, pageSize);
        return { list: (res.data ?? []).map(rowToRecord), total: Number(res.total) || 0, counts: res.counts ?? null, last: Math.max(1, Number(res.last_page) || 1) };
      }
      const seed = await one(sub, 1, 1);
      const merged: ServiceRecord[] = [];
      for (const s of subsWanted) {
        for (let pg = 1; pg <= 50; pg++) {
          const res = await one(s, pg, 200);
          merged.push(...(res.data ?? []).map(rowToRecord));
          if (pg >= (Number(res.last_page) || 1)) break;
        }
      }
      merged.sort((a, b) => new Date(b.created).getTime() - new Date(a.created).getTime());
      const from = (page - 1) * pageSize;
      return { list: merged.slice(from, from + pageSize), total: merged.length, counts: seed.counts ?? null, last: Math.max(1, Math.ceil(merged.length / pageSize)) };
    };
    load()
      .then(r => {
        setRows(r.list);
        setTotal(r.total);
        setCounts(r.counts);
        if (page > r.last) setPage(r.last);
      })
      .catch(e => {
        if (ctrl.signal.aborted) return;
        setRows([]);
        setTotal(0);
        toast.error('Could not load services', apiError(e, 'Please refresh and try again.'));
      })
      .finally(() => { if (!ctrl.signal.aborted) setLoading(false); });
    return () => ctrl.abort();
  }, [tab, sub, debouncedQuery, page, pageSize, filters, reloadKey, toast]);

  const countFor = async (draft: ServiceFilters) => {
    const f = Object.fromEntries(Object.entries(draft).filter(([, v]) => v?.length)) as ServiceFilters;
    const totals = await Promise.all(subsFor(tab, sub, f).map(s =>
      fetchServiceList({ tab, sub: s, q: debouncedQuery, page: 1, perPage: 1, filters: f }).then(r => Number(r.total) || 0)));
    return totals.reduce((a, b) => a + b, 0);
  };

  const typeCounts = counts?.[TAB_TO_TYPE[tab]];
  const subCounts: Record<string, number> = { ...(typeCounts ?? {}) };
  const subKeys = SVC_TYPES[tab].subs.map(s => s.k).filter(k => k !== 'all');
  const typePicked = (filters.stype ?? []).filter(k => subKeys.includes(k));
  if (typePicked.length) subKeys.forEach(k => { if (!typePicked.includes(k)) subCounts[k] = 0; });
  subCounts.all = typePicked.length
    ? typePicked.reduce((n, k) => n + (subCounts[k] ?? 0), 0)
    : typeCounts?.total ?? 0;
  const tabCounts: Record<ServiceTab, number> = {
    material: counts?.self_consumable?.total ?? 0,
    soft: counts?.soft_digital?.total ?? 0,
    other: counts?.other_operational?.total ?? 0,
    [tab]: subCounts.all,
  };

  const start = (page - 1) * pageSize;

  const selectTab = (k: ServiceTab) => { setTab(k); setPage(1); };
  const selectSub = (k: string) => { setSubs(s => ({ ...s, [tab]: k })); setPage(1); };

  const formChangedRef = useRef(false);
  const chooseType = useCallback((kind: ServiceKind, otype?: OtherType) => {
    formChangedRef.current = false;
    setGateOpen(false);
    setFormKey(k => k + 1);
    setFormFor({ kind, otype, code: '…', loading: true });
    api.get<{ code?: string }>('/p2p/services/next-code')
      .then(res => res.data?.code || 'SVC-NEW')
      .catch(() => 'SVC-NEW')
      .then(code => {
        setFormKey(k => k + 1);
        setFormFor(cur => (cur && cur.loading && !cur.record ? { kind, otype, code, instant: true } : cur));
      });
  }, []);

  const edit = async (r: ServiceRecord) => {
    formChangedRef.current = false;
    setFormKey(k => k + 1);
    setFormFor({ kind: r.kind, record: r, code: r.code, loading: true });
    try {
      const d = await fetchServiceDetail(r.id);
      setFormKey(k => k + 1);
      setFormFor(cur => (cur && cur.loading && cur.code === r.code ? {
        kind: d.record.kind, record: d.record, code: d.record.code,
        attachments: d.attachments, images: d.images,
        instant: true,
      } : cur));
    } catch (e) {
      setFormFor(null);
      toast.error(`Could not open ${r.code}`, apiError(e, 'Please try again.'));
    }
  };

  const submitForm = (rec: ServiceRecord, isEdit: boolean) => {
    const t = tabOfKind(rec.kind);
    setTab(t);
    if (!isEdit) { setSubs(s => ({ ...s, [t]: 'all' })); setPage(1); }
    setFormFor(null);
    reload();
    toast.success(`Service ${rec.code} ${isEdit ? 'updated' : 'created'}`, rec.vals.name);
  };

  const saveMap = async (next: MappedSupplier[]) => {
    if (!mapFor) return;
    const svc = mapFor;
    const nextKeys = new Set(next.map(s => s.mapId ?? `new-${s.vendorId}`));
    const removed = svc.suppliers.filter(s => s.mapId != null && !nextKeys.has(s.mapId));
    const added = next.filter(s => s.mapId == null);
    const changed = repriced(svc.suppliers, next);
    setMapFor({ ...svc, suppliers: next });
    setMapBusy(true);
    try {
      for (const s of removed) await unmapServiceSupplier(svc.id, s.mapId!);
      for (const s of changed) await updateServiceSupplier(svc.id, s);
      for (const s of added) await addServiceSupplier(svc.id, s);
    } catch (e) {
      toast.error('Could not save the supplier change', apiError(e, 'Please try again.'));
    }
    try {
      const fresh = await fetchServiceSuppliers(svc.id);
      setMapFor(cur => (cur && cur.id === svc.id ? { ...cur, suppliers: fresh } : cur));
    } catch {}
    setMapBusy(false);
    reload();
  };

  const unmapNow = async (s: MappedSupplier): Promise<boolean> => {
    if (!mapFor || s.mapId == null) return false;
    const { id, code } = mapFor;
    try {
      await unmapServiceSupplier(id, s.mapId);
    } catch (e) {
      toast.error('Could not unmap the supplier', apiError(e, 'Please try again.'));
      return false;
    }
    setMapFor(cur => (cur && cur.id === id ? { ...cur, suppliers: cur.suppliers.filter(x => x.mapId !== s.mapId) } : cur));
    toast.success('Supplier unmapped', `${s.name} removed from ${code}`);
    reload();
    return true;
  };

  const openMap = async (r: ServiceRecord) => {
    setMapFor({ ...r, suppliers: [] });
    setMapLoading(true);
    try {
      const d = await fetchServiceDetail(r.id);
      setMapFor(cur => (cur && cur.id === r.id
        ? { ...r, suppliers: d.record.suppliers, vals: { ...r.vals, gstPct: d.record.vals.gstPct, gstId: d.record.vals.gstId } }
        : cur));
    } catch (e) {
      setMapFor(null);
      toast.error('Could not load mapped suppliers', apiError(e, 'Please try again.'));
    } finally {
      setMapLoading(false);
    }
  };

  const toggleActive = async (r: ServiceRecord) => {
    if (r.status === 'draft' || statusBusy) return;
    const next = r.status !== 'active';
    setStatusBusy(r.code);
    try {
      await setServiceStatus(r.id, next ? 'active' : 'inactive');
      toast.success(`Service ${r.code} ${next ? 'activated' : 'deactivated'}`, r.vals.name);
      setRows(prev => prev.map(x => (x.code === r.code ? { ...x, status: next ? 'active' : 'inactive', active: next } : x)));
      reload();
    } catch (e) {
      toast.error(`Could not ${next ? 'activate' : 'deactivate'} ${r.code}`, apiError(e, 'Please try again.'));
    } finally {
      setStatusBusy(null);
    }
  };

  const subTabs = SVC_TYPES[tab].subs;
  const tabIcon = SVC_ICONS[tab === 'material' ? 'self' : tab];
  const curSubLabel = sub === 'all'
    ? SVC_TYPES[tab].l
    : `${subTabs.find(s => s.k === sub)?.l ?? ''} services`;
  const needle = debouncedQuery;

  const columns: MasterColumn<ServiceRecord>[] = COLUMNS[tab].map(c => ({
    key: c.key, label: c.label, width: c.width,
    align: LEFT.includes(c.key) ? 'left' : undefined,
    indent: c.key === 'name',
    render: (r: ServiceRecord, i: number) => renderCell(c.key, r, start + i, { edit, map: openMap, toggle: toggleActive, busyCode: statusBusy }, segInfo),
  }));

  const shimmerColumns: MasterColumn<number>[] = columns.map(c => ({ ...c, render: () => SHIMMER_CELLS[c.key as ColKey] }));

  return (
    <MasterPage className="svm-page">
      <MasterHeader
        icon={SVC_ICONS.wrench}
        title="Service Management"
        subtitle="Manage the service catalogue, service classification, SLA & pricing terms, and supplier mapping for service procurement."
        actions={<MasterHeaderButton onClick={() => { setGateOpen(true); import('./ServiceFormModal').catch(() => { }); }}>{MasterIcon.plus(13, 2.6)}Add Service</MasterHeaderButton>}
        brief={{
          label: 'Service Management',
          subtitle: 'Creating services, classifying them, setting SLA & pricing terms, and mapping service providers for procurement.',
          icon: SVC_ICONS.maintenance,
          steps: STEPS,
        }}
      />

      <MasterPanel>
        <MasterToolbar
          tabs={(
            <MasterTabs<ServiceTab>
              ariaLabel="Service type"
              value={tab}
              onChange={selectTab}
              tabs={TABS.map(t => ({ ...t, count: tabCounts[t.key] }))}
            />
          )}
        >
          <MasterFilterButton count={nFilters} onClick={() => setDrawerOpen(true)} title="Filter services" />
          <MasterSearch
            name="service-list-search"
            value={debouncedQuery}
            onSearch={v => { setDebouncedQuery(v); setPage(1); }}
            placeholder="Search by service ID, name, segment ID, date or supplier..."
          />
        </MasterToolbar>

        {subTabs.length > 0 && (
          <MasterSubTabs<string>
            list
            ariaLabel="Classification"
            value={sub}
            onChange={selectSub}
            tabs={[
              { key: 'all', label: `All ${SVC_TYPES[tab].l}`, icon: tabIcon, count: subCounts.all ?? 0 },
              ...subTabs.map(s => ({
                key: s.k,
                label: tab === 'material' ? s.full : `${s.l} Services`,
                icon: SVC_ICONS[s.k as keyof typeof SVC_ICONS],
                count: subCounts[s.k] ?? 0,
              })),
            ]}
          />
        )}

        <MasterScrollArea>
          {loading ? (
            <MasterTable
              columns={shimmerColumns}
              rows={Array.from({ length: Math.min(pageSize, rows.length || 8) }, (_, i) => i)}
              rowKey={i => i}
              className="svm-tbl"
              empty=""
            />
          ) : rows.length === 0 ? (
            <MasterListEmpty icon={sub === 'all' ? tabIcon : SVC_ICONS[sub as keyof typeof SVC_ICONS]}
              title={filtering ? 'No services match these filters' : needle ? 'No services match your search' : `No ${curSubLabel.replace(/^All /, '').toLowerCase()} yet`}>
              {filtering
                ? <>Change or clear the filters to see more services.</>
                : needle
                ? <>Try a different code, name, category or supplier.</>
                : <>Services added with <MasterListEmptyAction onClick={() => setGateOpen(true)}>Add Service</MasterListEmptyAction> will be listed here.</>}
            </MasterListEmpty>
          ) : (
            <MasterTable
              columns={columns}
              rows={rows}
              rowKey={r => r.id}
              rowClassName={r => (r.active ? undefined : 'is-off')}
              className="svm-tbl"
              empty=""
            />
          )}
        </MasterScrollArea>
        <TableFooter unit={total === 1 ? 'service' : 'services'}
          total={total}
          page={page}
          pageSize={pageSize}
          onPage={setPage}
          onPageSize={n => { setPageSize(n); setPage(1); }}
          pageSizeOptions={PAGE_SIZE_OPTIONS}
          loading={loading && rows.length === 0}
        />
      </MasterPanel>

      <ServiceFilterDrawer
        open={drawerOpen}
        tab={tab}
        total={typeCounts?.total ?? 0}
        results={total}
        filters={filters}
        onApply={next => { setFilters(next); setPage(1); }}
        countFor={countFor}
        onClose={() => setDrawerOpen(false)}
      />
      {gateOpen && <Suspense fallback={null}><ServiceTypeGate onClose={() => setGateOpen(false)} onChoose={chooseType} /></Suspense>}

      {formFor && (
        <Suspense fallback={null}>
          <ServiceFormModal key={formKey} input={formFor} onSubmit={submitForm}
            onChanged={() => { formChangedRef.current = true; }}
            onClose={() => { setFormFor(null); if (formChangedRef.current) reload(); }} />
        </Suspense>
      )}

      {mapFor && (
        <Suspense fallback={null}>
        <ServiceSupplierModal
          code={mapFor.code}
          serviceName={mapFor.vals.name}
          defaultGst={mapFor.vals.gstPct}
          suppliers={mapFor.suppliers}
          onClose={() => setMapFor(null)}
          onChange={saveMap}
          onUnmap={unmapNow}
          loading={mapLoading}
          busy={mapBusy}
          bucket={bucketOf(mapFor)}
        />
        </Suspense>
      )}
    </MasterPage>
  );
}

const shimmerText = <MkStack><Shimmer width={76} height={12} /></MkStack>;
const shimmerPill = <MkStack><Shimmer width={96} height={24} radius={999} /></MkStack>;
const shimmerTag = <MkStack><Shimmer width={90} height={20} /></MkStack>;

const SHIMMER_CELLS: Record<ColKey, ReactNode> = {
  sr: <MkStack><Shimmer width={26} height={26} /></MkStack>,
  code: <MkStack><Shimmer width={72} height={20} /><Shimmer width={56} height={10} /></MkStack>,
  name: (
    <div className="mk-entity">
      <Shimmer width={32} height={32} radius={10} style={{ flexShrink: 0 }} />
      <div className="mk-body"><Shimmer width="85%" height={12} /><Shimmer width="60%" height={10} /></div>
    </div>
  ),
  desc: <div className="mk-body"><Shimmer width="95%" height={11} style={{ marginBottom: 5 }} /><Shimmer width="65%" height={11} /></div>,
  kind: shimmerPill,
  category: shimmerTag,
  ctype: <MkStack><Shimmer width={90} height={20} /><Shimmer width={70} height={10} /></MkStack>,
  hsn: <MkStack><Shimmer width={64} height={20} /></MkStack>,
  provider: shimmerText,
  segment: <MkStack><Shimmer width={90} height={24} /><Shimmer width={48} height={13} /><Shimmer width={104} height={24} radius={999} /></MkStack>,
  delivery: shimmerText,
  billing: shimmerText,
  uom: <MkStack><Shimmer width={36} height={12} /></MkStack>,
  condition: <MkStack><Shimmer width={62} height={24} radius={999} /></MkStack>,
  mapped: <MkStack><Shimmer width={40} height={40} radius={10} /></MkStack>,
  action: <MkActions><Shimmer width={40} height={40} radius={10} /><Shimmer width={40} height={40} radius={10} /><Shimmer width={44} height={24} radius={999} /></MkActions>,
};

type Actions = {
  edit: (r: ServiceRecord) => void;
  map: (r: ServiceRecord) => void;
  toggle: (r: ServiceRecord) => void;
  busyCode: string | null;
};

type SegInfo = { code: string; reg: 'High' | 'Low' };

function renderCell(key: ColKey, r: ServiceRecord, index: number, act: Actions, segs: Record<string, SegInfo>): ReactNode {
  const v = r.vals;
  const tab = tabOfKind(r.kind);
  const sub = subOf(r);
  switch (key) {
    case 'sr':
      return <MkSr n={index + 1} />;
    case 'code':
      return <MkCode code={r.code} date={dmy(r.created)} dateTitle="Service created on" />;
    case 'name':
      return (
        <MkEntity icon={SVC_ICONS[(r.kind === 'other' ? sub : r.kind === 'soft' ? 'soft' : r.kind) as keyof typeof SVC_ICONS]}
          title={v.name || '—'} maxChars={20}
          extra={r.active ? undefined : <MkBadge tone="red" dot>Inactive</MkBadge>}>
          <MkLine kv><em>GST</em>{v.gstPct != null ? `${Number(v.gstPct)}%` : '—'}<MkLineSep /><em>TDS</em>0%</MkLine>
        </MkEntity>
      );
    case 'desc':
      return descCell(v.desc);
    case 'kind': {
      const tone = sub === 'trackable' ? 'cyan' : 'mint';
      return <MkPill tone={tone} icon={SVC_ICONS[sub as keyof typeof SVC_ICONS]}>{subLabel(tab, sub)}</MkPill>;
    }
    case 'category':
      return tag(v.category);
    case 'ctype':
      return (
        <MkStack>
          {tag(v.category)}
          <MkLine>{subLabel(tab, sub) || '—'}</MkLine>
        </MkStack>
      );
    case 'hsn':
      return isBlank(v.hsn) ? <MkDash /> : <MkCodeChip>{v.hsn}</MkCodeChip>;
    case 'provider': {
      const name = tab === 'material' ? v.make : v.provider;
      return textCell(name);
    }
    case 'segment': {
      if (isBlank(v.segment)) return <MkDash />;
      const info = segs[v.segment!.trim().toLowerCase()];
      return (
        <MkStack>
          <MkTag title={v.segment}>{v.segment}</MkTag>
          {info?.code && <MkId>{info.code}</MkId>}
          {info && <MkPill tone={info.reg === 'High' ? 'red' : 'green'} dot>{info.reg} Regulatory</MkPill>}
        </MkStack>
      );
    }
    case 'delivery':
      return textCell(v.delivery);
    case 'billing':
      return textCell(v.billing);
    case 'uom':
      return textCell(v.uom);
    case 'condition':
      return v.condition ? <MkPill tone={v.condition === 'New' ? 'teal' : 'grey'} dot>{v.condition}</MkPill> : <MkDash />;
    case 'mapped': {
      const n = r.suppliersCount ?? r.suppliers.length;
      return (
        <MkCount value={n} disabled={!r.active} onClick={() => act.map(r)}
          label={!r.active ? 'Activate this service to map suppliers' : n ? `Mapped Suppliers: ${n}` : 'No suppliers mapped yet — click to map suppliers'} />
      );
    }
    case 'action': {
      const on = r.status === 'active';
      return (
        <MkActions>
          <MkAction icon={MasterIcon.edit()} label={r.active ? `Edit ${r.code}` : 'Activate this service to edit it'} disabled={!r.active || act.busyCode === r.code} onClick={() => act.edit(r)} />
          <MkAction soft icon={MasterIcon.userPlus()} label={r.active ? `Map suppliers to ${r.code}` : 'Activate this service to map suppliers'} disabled={!r.active || act.busyCode === r.code} onClick={() => act.map(r)} />
          <MkSwitch on={on} busy={act.busyCode === r.code} disabled={r.status === 'draft' || !!act.busyCode} onClick={() => act.toggle(r)}
            label={r.status === 'draft' ? 'Draft — map suppliers (Stage 2) to activate' : on ? 'Active — click to deactivate' : 'Inactive — click to activate'} />
        </MkActions>
      );
    }
    default:
      return null;
  }
}
