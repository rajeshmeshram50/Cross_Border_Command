import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import '../../p2p-common.css';
import '../../purchase-management/order/po-list/order.css';
import './service-management.css';
import WorklistPager from '../../../../components/ui/WorklistPager';
import Tooltip from '../../../../components/ui/Tooltip';
import { useToast } from '../../../../contexts/ToastContext';
import { useConfirm } from '../../../../contexts/ConfirmContext';
import { formatDmy } from '../../../../utils/formatDmy';
import api from '../../../../api';
import {
  subLabel, subOf, SVC_TYPES, tabOfKind,
  type MappedSupplier, type OtherType, type ServiceKind, type ServiceRecord, type ServiceTab,
} from './serviceData';
import {
  TAB_TO_TYPE, addServiceSupplier, apiError, fetchServiceDetail, fetchServiceList, fetchServiceSuppliers, segmentReg,
  repriced, rowToRecord, setServiceStatus, unmapServiceSupplier, updateServiceSupplier,
  type ServiceCounts,
} from './serviceApi';
import { SVC_ICONS } from './serviceIcons';
import ServiceTypeGate from './ServiceTypeGate';
import ServiceFormModal, { type ServiceFormInput } from './ServiceFormModal';
import ServiceSupplierModal from './ServiceSupplierModal';
import ServiceFilterDrawer, { defsFor, filterCount, type FilterKey, type ServiceFilters } from './ServiceFilterDrawer';
import { ShimServiceRows, type ShimCol } from './serviceLoading';

const PAGE_SIZE_OPTIONS = [10, 25, 50];

const bucketOf = (r: ServiceRecord | null) => {
  if (!r) return null;
  const tab = tabOfKind(r.kind);
  const classification = r.kind === 'soft' ? null : subOf(r);
  return { service_type: TAB_TO_TYPE[tab], classification };
};

const STEPS = [
  { no: '01', title: 'Create Service', desc: 'Define service name, code, scope and description.', icon: SVC_ICONS.tag },
  { no: '02', title: 'Service Classification', desc: 'Classify as Self-Consumable, Soft / Digital or Other Operational.', icon: SVC_ICONS.layers },
  { no: '03', title: 'SLA & Pricing Terms', desc: 'Set SLAs, billing cycle, renewal and pricing terms.', icon: SVC_ICONS.note },
  { no: '04', title: 'Supplier Mapping', desc: 'Link services with eligible service providers.', icon: SVC_ICONS.link },
];

const TABS: Array<{ key: ServiceTab; label: string; icon: ReactNode }> = [
  { key: 'material', label: SVC_TYPES.material.l, icon: SVC_ICONS.self },
  { key: 'soft', label: SVC_TYPES.soft.l, icon: SVC_ICONS.soft },
  { key: 'other', label: SVC_TYPES.other.l, icon: SVC_ICONS.other },
];

type ColKey =
  | 'sr' | 'code' | 'name' | 'desc' | 'otype' | 'kind' | 'category' | 'hsn' | 'provider'
  | 'segment' | 'delivery' | 'billing' | 'uom' | 'condition' | 'mapped' | 'action' | 'ctype';
type Col = { key: ColKey; header: string; width: number };

const C = {
  sr: { key: 'sr', header: 'Sr. No', width: 58 },
  code: { key: 'code', header: 'Service Code', width: 104 },
  name: { key: 'name', header: 'Service Name', width: 220 },
  desc: { key: 'desc', header: 'Service Description', width: 230 },
  hsn: { key: 'hsn', header: 'HSN / SAC Code', width: 120 },
  uom: { key: 'uom', header: 'UOM', width: 96 },
  mapped: { key: 'mapped', header: 'Mapped Supplier', width: 104 },
  action: { key: 'action', header: 'Action', width: 160 },
} satisfies Record<string, Col>;

const PROVIDER_BRAND: Col = { key: 'provider', header: 'Service Provider / Brand', width: 170 };
const SEGMENT: Col = { key: 'segment', header: 'Service Segment', width: 150 };
const MAPPED: Col = { ...C.mapped, header: 'Mapped Suppliers', width: 130 };
const COLUMNS: Record<ServiceTab, Col[]> = {
  material: [
    C.sr, C.code, C.name, C.desc, { key: 'kind', header: 'Service Category', width: 116 }, C.hsn,
    PROVIDER_BRAND, SEGMENT, C.uom, { key: 'condition', header: 'Condition', width: 130 }, MAPPED, C.action,
  ],
  soft: [
    C.sr, C.code, C.name, C.desc, { key: 'category', header: 'Service Category', width: 170 }, C.hsn,
    PROVIDER_BRAND, SEGMENT, { key: 'delivery', header: 'Service Delivery Type', width: 140 }, C.uom, MAPPED, C.action,
  ],
  other: [
    C.sr, C.code, C.name, C.desc, { key: 'ctype', header: 'Service Category / Type', width: 180 }, C.hsn,
    { key: 'provider', header: 'Service Provider / Vendor', width: 170 }, SEGMENT,
    { key: 'billing', header: 'Billing Frequency', width: 120 }, C.uom, MAPPED, C.action,
  ],
};

const SHIM_OF: Record<ColKey, ShimCol> = {
  sr: 'sr', code: 'code', name: 'name', desc: 'desc', otype: 'pill', kind: 'pill', category: 'pill', ctype: 'ctype', hsn: 'idpill',
  provider: 'text', segment: 'segment', delivery: 'text', billing: 'text', uom: 'text', condition: 'pill',
  mapped: 'mapped', action: 'action',
};

const TAB_SCOPED: FilterKey[] = ['category', 'stype'];

const isBlank = (v?: string) => !v || /^select\b/i.test(v.trim());

const clip = (v: string | undefined, cls: string) => (isBlank(v)
  ? <span className="ord-dash">—</span>
  : <Tooltip label={v!}><span className={`${cls} svm-clamp`}>{v}</span></Tooltip>);
const clipBadge = (v: string | undefined, cls = 'svm-badge') => (isBlank(v)
  ? <span className="ord-dash">—</span>
  : <Tooltip label={v!}><span className={cls}><span className="svm-clamp">{v}</span></span></Tooltip>);

export default function ServiceManagement() {
  const toast = useToast();
  const confirm = useConfirm();

  const [rows, setRows] = useState<ServiceRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState<ServiceCounts | null>(null);
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const reload = useCallback(() => setReloadKey(k => k + 1), []);
  const [briefOpen, setBriefOpen] = useState(false);
  const [tab, setTab] = useState<ServiceTab>('material');
  const [subs, setSubs] = useState<Record<ServiceTab, string>>({ material: 'all', soft: 'all', other: 'all' });
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const [gateOpen, setGateOpen] = useState(false);
  const [formFor, setFormFor] = useState<ServiceFormInput | null>(null);
  const [mapFor, setMapFor] = useState<ServiceRecord | null>(null);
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
    api.get<{ data?: Array<{ name?: string; code?: string; regulatory_status?: string }> }>('/clm/segments')
      .then(res => {
        const map: Record<string, SegInfo> = {};
        (res.data?.data ?? []).forEach(sg => {
          if (!sg.name) return;
          map[sg.name.trim().toLowerCase()] = { code: sg.code ?? '', reg: segmentReg(sg.regulatory_status) === 'highly' ? 'High' : 'Low' };
        });
        setSegInfo(map);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedQuery(query.trim()), 350);
    return () => window.clearTimeout(t);
  }, [query]);

  useEffect(() => {
    const ctrl = new AbortController();
    setLoading(true);
    const allSubs = SVC_TYPES[tab].subs.map(s => s.k).filter(k => k !== 'all');
    const picked = (filters.stype ?? []).filter(k => allSubs.includes(k));
    const subsWanted = sub !== 'all'
      ? (picked.length && !picked.includes(sub) ? [] : [sub])
      : (picked.length && picked.length < allSubs.length ? picked : ['all']);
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

  const tabCounts: Record<ServiceTab, number> = {
    material: counts?.self_consumable?.total ?? 0,
    soft: counts?.soft_digital?.total ?? 0,
    other: counts?.other_operational?.total ?? 0,
  };
  const typeCounts = counts?.[TAB_TO_TYPE[tab]];
  const subCounts: Record<string, number> = { ...(typeCounts ?? {}), all: typeCounts?.total ?? 0 };

  const pageSafe = page;
  const start = (pageSafe - 1) * pageSize;
  const pageRows = rows;
  const shownTotal = total;
  const listLoading = loading;
  const columns = COLUMNS[tab];
  const tableWidth = columns.reduce((w, c) => w + c.width, 0);

  const selectTab = (k: ServiceTab) => { setTab(k); setPage(1); };
  const selectSub = (k: string) => { setSubs(s => ({ ...s, [tab]: k })); setPage(1); };

  const chooseType = useCallback((kind: ServiceKind, otype?: OtherType) => {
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
    if (r.id == null) { setFormFor({ kind: r.kind, record: r, code: r.code }); return; }
    setFormKey(k => k + 1);
    setFormFor({ kind: r.kind, record: r, code: r.code, loading: true });
    try {
      const d = await fetchServiceDetail(r.id);
      setFormKey(k => k + 1);
      setFormFor(cur => (cur && cur.loading && cur.code === r.code ? {
        kind: d.record.kind, record: d.record, code: d.record.code,
        attachmentIds: d.attachmentIds, attachments: d.attachments, hasPrimaryImage: d.hasPrimaryImage, images: d.images,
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
    if (svc.id == null) {
      setRows(prev => prev.map(r => (r.code === svc.code ? { ...r, suppliers: next } : r)));
      setMapFor({ ...svc, suppliers: next });
      return;
    }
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
    } catch { }
    setMapBusy(false);
    reload();
  };

  const openMap = async (r: ServiceRecord) => {
    if (r.id == null) { setMapFor(r); return; }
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
    if (r.status === 'draft') return;
    const next = r.status ? r.status !== 'active' : !r.active;
    const ok = await confirm({
      title: next ? 'Activate service?' : 'Deactivate service?',
      message: next
        ? <>Service <strong>{r.code}</strong> — {r.vals.name} will be active again and can be edited and mapped to suppliers.</>
        : <>Service <strong>{r.code}</strong> — {r.vals.name} will be marked inactive. It stays in the list, but it can’t be edited or mapped to suppliers until it’s activated again.</>,
      tone: next ? 'teal' : 'warning',
      confirmLabel: next ? 'Activate' : 'Deactivate',
      icon: next ? 'checkbox-circle-line' : 'forbid-line',
    });
    if (!ok) return;
    if (r.id == null) {
      setRows(prev => prev.map(x => (x.code === r.code ? { ...x, active: next } : x)));
      toast.success(`Service ${r.code} ${next ? 'activated' : 'deactivated'}`, r.vals.name);
      return;
    }
    try {
      await setServiceStatus(r.id, next ? 'active' : 'inactive');
      toast.success(`Service ${r.code} ${next ? 'activated' : 'deactivated'}`, r.vals.name);
      reload();
    } catch (e) {
      toast.error(`Could not ${next ? 'activate' : 'deactivate'} ${r.code}`, apiError(e, 'Please try again.'));
    }
  };

  const subTabs = SVC_TYPES[tab].subs;
  const curSubLabel = sub === 'all'
    ? SVC_TYPES[tab].l
    : `${subTabs.find(s => s.k === sub)?.l ?? ''} services`;

  return (
    <div className="spi-root ord-page spi-list svm-page">
      <div className="spi-head">
        <div className="spi-head-left">
          <div className="spi-head-icon">{SVC_ICONS.wrench}</div>
          <div>
            <div className="spi-head-title">Service Management</div>
            <div className="spi-head-sub">
              Manage the service catalogue, service classification, SLA &amp; pricing terms, and supplier mapping for service procurement.
            </div>
          </div>
        </div>
        <button type="button" className="spi-head-btn" onClick={() => setGateOpen(true)}>
          {SVC_ICONS.plus} Add Service
        </button>
      </div>

      <div className={`spi-bref ${briefOpen ? '' : 'is-collapsed'}`}>
        <div className="spi-bref-head" onClick={() => setBriefOpen(o => !o)}>
          <div className="spi-bref-ico">{SVC_ICONS.maintenance}</div>
          <div className="spi-bref-mid">
            <div className="spi-bref-row">
              <div className="spi-bref-label">Service Management</div>
              <div className="spi-bref-sep" />
              <div className="spi-bref-title">What We Are Doing Here</div>
            </div>
            <div className="spi-bref-sub">
              Creating services, classifying them, setting SLA &amp; pricing terms, and mapping service providers for procurement.
            </div>
          </div>
          <div className="spi-bref-toggle">{SVC_ICONS.chevron}</div>
        </div>
        <div className="spi-bref-body">
          {STEPS.map(step => (
            <div className="spi-step" key={step.no}>
              <div className="spi-step-top">
                <span className="spi-step-ico">{step.icon}</span>
                <span className="spi-step-num">STEP {step.no}</span>
              </div>
              <div className="spi-step-title">{step.title}</div>
              <div className="spi-step-desc">{step.desc}</div>
            </div>
          ))}
        </div>
      </div>

      <div className="spi-card ord-list">
        <div className="spi-segrow">
          <div className="spi-seg" role="tablist" aria-label="Service type">
            {TABS.map(t => (
              <button key={t.key} type="button" role="tab" aria-selected={tab === t.key}
                className={`spi-seg-btn${tab === t.key ? ' is-active' : ''}`} onClick={() => selectTab(t.key)}>
                <span className="spi-seg-ico">{t.icon}</span>
                {t.label}
                <span className="spi-seg-c">{tabCounts[t.key]}</span>
              </button>
            ))}
          </div>

          <div className="svm-tools">
          <Tooltip label={nFilters ? `${nFilters} filter${nFilters > 1 ? 's' : ''} applied` : 'Filter services'}>
            <button type="button" className={`svm-fbtn${nFilters ? ' is-on' : ''}`} aria-label="Filter services" onClick={() => setDrawerOpen(true)}>
              <span className="svm-fbtn__ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><line x1="4" y1="21" x2="4" y2="14" /><line x1="4" y1="10" x2="4" y2="3" /><line x1="12" y1="21" x2="12" y2="12" /><line x1="12" y1="8" x2="12" y2="3" /><line x1="20" y1="21" x2="20" y2="16" /><line x1="20" y1="12" x2="20" y2="3" /><line x1="1" y1="14" x2="7" y2="14" /><line x1="9" y1="8" x2="15" y2="8" /><line x1="17" y1="16" x2="23" y2="16" /></svg></span>
              <span className="svm-fbtn__t">Filters</span>
              {nFilters > 0 && <span className="svm-fbtn__n">{nFilters}</span>}
            </button>
          </Tooltip>
          <form role="search" autoComplete="off" noValidate className="cv-search-form" onSubmit={e => e.preventDefault()}>
            <div className="bst-search parch-search whm-main-search">
              {SVC_ICONS.search}
              <input type="search" name="svm-search" value={query} onChange={e => { setQuery(e.target.value); setPage(1); }}
                placeholder="Search by service ID, name, category or supplier..." aria-label="Search services"
                autoComplete="off" autoCorrect="off" spellCheck={false} />
              {query ? (
                <button type="button" className="bst-search-clear" onClick={() => { setQuery(''); setPage(1); }} aria-label="Clear search">
                  {SVC_ICONS.x}
                </button>
              ) : null}
            </div>
          </form>
          </div>
        </div>

        {subTabs.length > 0 && (
          <div className="spi-sub">
            <div className="spi-subtabs" role="tablist" aria-label="Classification">
              <button type="button" role="tab" aria-selected={sub === 'all'}
                className={`spi-subtab ${sub === 'all' ? 'is-active' : ''}`} onClick={() => selectSub('all')}>
                {SVC_ICONS.all} All {SVC_TYPES[tab].l}
                <span className="spi-subtab-c">{subCounts.all ?? 0}</span>
              </button>
              {subTabs.map(s => (
                <button key={s.k} type="button" role="tab" aria-selected={sub === s.k}
                  className={`spi-subtab ${sub === s.k ? 'is-active' : ''}`} onClick={() => selectSub(s.k)}>
                  {SVC_ICONS[s.k as keyof typeof SVC_ICONS]} {tab === 'material' ? s.full : `${s.l} Services`}
                  <span className="spi-subtab-c">{subCounts[s.k] ?? 0}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="tvc-list">
          <div className="whm-tblwrap">
            <table className={`whm-tbl mv-tbl svm-table${pageRows.length === 0 ? ' is-empty' : ''}`} style={{ minWidth: Math.max(1180, tableWidth) }}>
              <colgroup>{columns.map(c => <col key={c.key} style={{ width: c.width }} />)}</colgroup>
              <thead>
                <tr>{columns.map((c, i) => <th key={c.key} className={`mv-th-${i}`} data-col={c.key} scope="col">{c.header}</th>)}</tr>
              </thead>
              <tbody>
                {listLoading ? (
                  <ShimServiceRows cols={columns.map(c => SHIM_OF[c.key])} rows={Math.min(pageSize, 8)} />
                ) : pageRows.length === 0 ? (
                  <tr>
                    <td colSpan={columns.length} className="mv-empty">
                      <div className="mv-empty__box">
                        <div className="mv-empty__ico">{SVC_ICONS.wrench}</div>
                        <div className="mv-empty__t">
                          {filtering ? 'No services match these filters' : query.trim() ? 'No services match your search' : `No ${curSubLabel.replace(/^All /, '').toLowerCase()} yet`}
                        </div>
                        <div className="mv-empty__s">{filtering
                          ? 'Change or clear the filters to see more services.'
                          : query.trim()
                          ? 'Try a different code, name, category or supplier.'
                          : 'Services added with Add Service will be listed here.'}</div>
                      </div>
                    </td>
                  </tr>
                ) : pageRows.map((r, i) => (
                  <tr key={r.id ?? r.code} className={r.active ? undefined : 'is-off'}>
                    {columns.map(c => (
                      <td key={c.key} data-col={c.key}>{renderCell(c.key, r, start + i, { edit, map: openMap, toggle: toggleActive }, segInfo)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <WorklistPager
          className="wl-teal"
          total={shownTotal}
          page={pageSafe}
          pageSize={pageSize}
          onPage={setPage}
          onPageSize={(n) => { setPageSize(n); setPage(1); }}
          pageSizeOptions={PAGE_SIZE_OPTIONS}
        />
      </div>

      {drawerOpen && (
        <ServiceFilterDrawer
          tab={tab}
          sub={sub}
          subCounts={subCounts}
          results={total}
          loading={loading}
          filters={filters}
          onChange={next => { setFilters(next); setPage(1); }}
          onClose={() => setDrawerOpen(false)}
        />
      )}
      {gateOpen && <ServiceTypeGate onClose={() => setGateOpen(false)} onChoose={chooseType} />}

      {formFor && (
        <ServiceFormModal key={formKey} input={formFor} onClose={() => { setFormFor(null); reload(); }} onSubmit={submitForm} />
      )}

      {mapFor && (
        <ServiceSupplierModal
          code={mapFor.code}
          serviceName={mapFor.vals.name}
          defaultGst={mapFor.vals.gstPct}
          suppliers={mapFor.suppliers}
          onClose={() => setMapFor(null)}
          onChange={saveMap}
          loading={mapLoading}
          busy={mapBusy}
          bucket={bucketOf(mapFor)}
        />
      )}
    </div>
  );
}

type Actions = {
  edit: (r: ServiceRecord) => void;
  map: (r: ServiceRecord) => void;
  toggle: (r: ServiceRecord) => void;
};

type SegInfo = { code: string; reg: 'High' | 'Low' };

function renderCell(key: ColKey, r: ServiceRecord, index: number, act: Actions, segs: Record<string, SegInfo>): ReactNode {
  const v = r.vals;
  const tab = tabOfKind(r.kind);
  const sub = subOf(r);
  switch (key) {
    case 'sr':
      return <span className="ord-srnum">{index + 1}</span>;
    case 'code':
      return (
        <div className="ord-idcell">
          <span className="ord-idpill">{r.code}</span>
          <span className="ord-idcell__date">{formatDmy(r.created)}</span>
        </div>
      );
    case 'name':
      return (
        <div className="svm-name">
          <span className="svm-name-ico">{SVC_ICONS[(r.kind === 'other' ? sub : r.kind === 'soft' ? 'soft' : r.kind) as keyof typeof SVC_ICONS]}</span>
          <span className="svm-name-txt">
            <Tooltip label={v.name}><span className="svm-name-main">{v.name}</span></Tooltip>
            <span className="svm-tax">
              <span>GST {v.gstPct != null ? <em>{Number(v.gstPct)}%</em> : <em className="is-na">—</em>}</span>
              <i aria-hidden="true" />
              <span>TDS <em>0%</em></span>
            </span>
          </span>
        </div>
      );
    case 'desc':
      return v.desc
        ? <Tooltip label={v.desc}><span className="svm-desc">{v.desc}</span></Tooltip>
        : <span className="ord-dash">—</span>;
    case 'kind':
    case 'otype': {
      const tone = sub === 'trackable' || sub === 'professional' || sub === 'facility' || sub === 'outsourcing' ? 'cyan' : 'teal';
      return (
        <span className={`svm-kind svm-kind--${tone}`}>
          {SVC_ICONS[sub as keyof typeof SVC_ICONS]} {subLabel(tab, sub)}
        </span>
      );
    }
    case 'category':
      return clipBadge(v.category);
    case 'ctype':
      return (
        <div className="svm-ctype">
          {clipBadge(v.category)}
          <span className="svm-ctype__t">{subLabel(tab, sub) || '—'}</span>
        </div>
      );
    case 'hsn':
      return clipBadge(v.hsn, 'ord-idpill svm-hsn');
    case 'provider':
      return clip(tab === 'material' ? v.make : v.provider, 'svm-strong');
    case 'segment': {
      if (isBlank(v.segment)) return <span className="ord-dash">—</span>;
      const info = segs[v.segment!.trim().toLowerCase()];
      return (
        <div className="svm-segc">
          {clipBadge(v.segment)}
          {info?.code && <b className="svm-segc__id">{info.code}</b>}
          {info && (
            <span className={`svm-reg ${info.reg === 'High' ? 'is-hi' : 'is-lo'}`}><i />{info.reg} Regulatory</span>
          )}
        </div>
      );
    }
    case 'delivery':
      return clip(v.delivery, 'svm-plain');
    case 'billing':
      return clip(v.billing, 'svm-plain');
    case 'uom':
      return clip(v.uom, 'svm-plain');
    case 'condition':
      return v.condition
        ? <span className={`svm-flag svm-flag--fit${v.condition === 'New' ? ' svm-flag--yes' : ''}`} title={v.condition}><i /><span className="svm-flag-t">{v.condition}</span></span>
        : <span className="ord-dash">—</span>;
    case 'mapped': {
      const n = r.suppliersCount ?? r.suppliers.length;
      return (
        <Tooltip label={n ? `Mapped Suppliers: ${n}` : "No suppliers mapped yet — use the Map Suppliers button in Action"}>
          <button type="button" className={`svm-cnt${n ? '' : ' is-zero'}`} disabled={!r.active || n === 0} onClick={() => act.map(r)} aria-label={`${n} mapped suppliers`}>
            {n}
          </button>
        </Tooltip>
      );
    }
    case 'action':
      return (
        <span className="whm-acts">
          <Tooltip label={r.active ? `Edit ${r.code}` : 'Activate this service to edit it'}>
            <button type="button" className="whm-act whm-act--edit" aria-label={`Edit ${r.code}`} disabled={!r.active} onClick={() => act.edit(r)}>
              {SVC_ICONS.edit}
            </button>
          </Tooltip>
          <Tooltip label={r.active ? `Map suppliers to ${r.code}` : 'Activate this service to map suppliers'}>
            <button type="button" className="whm-act" aria-label={`Map suppliers to ${r.code}`} disabled={!r.active} onClick={() => act.map(r)}>
              {SVC_ICONS.mapUser}
            </button>
          </Tooltip>
          <Tooltip label={r.status === 'draft'
            ? 'Draft — map suppliers (Stage 2) to activate'
            : r.active ? 'Active — click to deactivate' : 'Inactive — click to activate'}>
            <button type="button" className={`whm-toggle${(r.status ? r.status === 'active' : r.active) ? ' is-on' : ''}`}
              role="switch" aria-checked={r.status ? r.status === 'active' : r.active} aria-label={`Toggle status of ${r.code}`}
              disabled={r.status === 'draft'} onClick={() => act.toggle(r)}>
              <span />
            </button>
          </Tooltip>
        </span>
      );
    default:
      return null;
  }
}
