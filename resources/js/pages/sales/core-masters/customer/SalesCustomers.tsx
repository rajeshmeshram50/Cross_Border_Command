import { Suspense, useRef, useState, type ReactNode } from 'react';
import './SalesCustomers.css';
import { useToast } from '../../../../contexts/ToastContext';
import { useAuth } from '../../../../contexts/AuthContext';
import { type EditCustomer } from './AddCustomerModal';
import { type CustomerLite } from './CustomerConsigneesModal';
import { type CustomerVaultTarget } from './CustomerEvidenceVaultModal';
import { ShimmerTable } from '../../../../components/ui/Shimmer';
import AddCustomerModalShimmer from './AddCustomerModalShimmer';
import CustomerOriginPicker, { type CustomerOrigin } from './CustomerOriginPicker';
import { useWritesWhileOpen } from '../../../../hooks/useWritesWhileOpen';
import { usePartyList, useAddLink, partyFilterGroups, partyFilterOptions, partyQuickFilters, type PartyFilterOptions, type PartyScope } from '../usePartyList';
import { isDomesticParty } from '../partyOrigin';
import {
  P, sv, KEY_ACCOUNTS, compliantOf, riskOf, isHighReg, parseDate,
  sinceBucket, SINCE_OPTS, CATEGORY_OPTS, FLAG_OPTS, PartyInfoPopup, contactsOf, type PartyContact, type Sec,
  sinceDates, waParam, loadPartyBundle, PartyExportButton, type Facet, partyColumns, usePartyDocsPending } from '../PartyListKit';
import {
  MasterPage, MasterHeader, MasterHeaderButton, MasterToolbar, MasterTabs, MasterFilterButton, MasterSearch,
  MasterPanel, MasterScrollArea, MasterTable, MasterListEmpty, TableFooter, MasterFilterDrawer,
  MkPill, MkDash, MkCount, MkActions, MkAction, MasterIcon,
  type MasterColumn, type MkTone,
} from '../../../../components/master-kit';
import { lazyPage } from '../../../../utils/lazyPage';

const AddCustomerModal = lazyPage(() => import('./AddCustomerModal'));
const CustomerConsigneesModal = lazyPage(() => import('./CustomerConsigneesModal'));
const CustomerEvidenceVaultModal = lazyPage(() => import('./CustomerEvidenceVaultModal'));
const ImportBulkCustomers = lazyPage(() => import('./ImportBulkCustomers'));

/* Customer list: Domestic / International tabs, filter drawer, search and a server-paged table.
   Compliant status has no API field: it is derived client-side (compliantOf). */

type Address = { cp_name?: string | null; cp_contact?: string | null; cp_email?: string | null; cp_designation?: string | null; type?: string | null };
type Customer = {
  id: string; db_id?: number;
  company: string; type: string | null; segment: string | null;
  segments?: { id: number; code?: string | null; name: string; regulatory_status?: string | null }[];
  classification?: string | null; riskLevel?: string | null;
  country: string | null; country_iso?: string | null; state?: string | null; stateCode?: string | null; pin?: string | null; city?: string | null;
  contact: string | null; cpDesig?: string | null; phone: string | null; email: string | null;
  whatsapp: 'Yes' | 'No' | null; consignees: number;
  locations?: Address[]; contacts?: Address[];
  origin?: 'domestic' | 'international' | null;
  created_at?: string | null; createdAt?: string | null;
};

/* ── Row view model ── */
type Row = {
  c: Customer;
  code: string; name: string; category: string; flag: string; risk: string;
  intl: boolean; state: string; country: string; iso: string; gst: string; zip: string;
  contact: string; phone: string; email: string; wa: boolean; contacts: PartyContact[];
  segs: { name: string; code: string; reg: 'hi' | 'lo' | null }[];
  compliant: 'Compliant' | 'Non Compliant';
  created: Date | null; consignees: number;
};
const toRow = (c: Customer): Row => {
  const flag = (c.classification ?? '').trim();
  const risk = riskOf(c.riskLevel);
  const segs = c.segments?.length
    ? c.segments.map(s => ({ name: s.name, code: s.code ?? '', reg: s.regulatory_status ? (isHighReg(s.regulatory_status) ? 'hi' as const : 'lo' as const) : null }))
    : String(c.segment ?? '').split(',').map(s => s.trim()).filter(Boolean).map(name => ({ name, code: '', reg: null }));
  const contacts = contactsOf(c);
  return {
    c,
    code: c.id, name: c.company || '—', category: c.type ?? '', flag, risk,
    intl: c.origin ? c.origin === 'international' : !isDomesticParty(c), state: c.state ?? '', country: c.country ?? '', iso: c.country_iso ?? '',
    gst: c.stateCode ?? '', zip: c.pin ?? '',
    contact: c.contact ?? '', phone: c.phone ?? '', email: c.email ?? '', wa: c.whatsapp === 'Yes', contacts,
    segs,
    compliant: compliantOf(flag, risk),
    created: parseDate(c.created_at ?? c.createdAt),
    consignees: Number(c.consignees ?? 0),
  };
};

/* ── Filter drawer sections ── */
type SecKey = 'category' | 'segment' | 'flag' | 'risk' | 'country' | 'state' | 'compliant' | 'wa' | 'since';
const SECS: Sec<SecKey, Row>[] = [
  { key: 'category', title: 'Customer Category', ico: P.cat, val: r => r.category, seed: CATEGORY_OPTS },
  { key: 'segment', title: 'Customer Segment', ico: P.grid, multi: true, val: r => r.segs.map(s => s.name) },
  { key: 'flag', title: 'Classification & Flags', ico: P.flag, val: r => r.flag, seed: FLAG_OPTS },
  { key: 'risk', title: 'Risk Level', ico: P.warn, val: r => r.risk ? `${r.risk} Risk` : '', opts: ['Low Risk', 'Medium Risk', 'High Risk'] },
  { key: 'country', title: 'Country', ico: P.globe, val: r => r.country },
  { key: 'state', title: 'State / Region', ico: P.pin, val: r => r.state },
  { key: 'compliant', title: 'Compliant Status', ico: P.shieldOk, val: r => r.compliant, opts: ['Compliant', 'Non Compliant'] },
  { key: 'wa', title: 'WhatsApp', ico: P.wa, val: r => r.wa ? 'WhatsApp Enabled' : 'Not on WhatsApp', opts: ['WhatsApp Enabled', 'Not on WhatsApp'] },
  { key: 'since', title: 'Customer Since', ico: P.cal, val: r => sinceBucket(r.created), opts: SINCE_OPTS },
];
const GRPS: { title: string; sub: string; keys: SecKey[]; ico: ReactNode }[] = [
  { title: 'Classification', sub: 'Category, segment, account flag and risk', keys: ['category', 'segment', 'flag', 'risk'], ico: P.grid },
  { title: 'Location', sub: 'Where the customer is based', keys: ['country', 'state'], ico: P.pin },
  { title: 'Compliance & Engagement', sub: 'KYC status, WhatsApp reach and customer age', keys: ['compliant', 'wa', 'since'], ico: P.shieldOk },
];
const PRESETS: { key: SecKey; vals: string[]; title: string; sub: string; ico: ReactNode }[] = [
  { key: 'flag', vals: KEY_ACCOUNTS, title: 'Key accounts', sub: 'VIP, Premium & Strategic', ico: P.star },
  { key: 'risk', vals: ['High Risk'], title: 'High risk only', sub: 'Customers flagged high risk', ico: P.warn },
  { key: 'compliant', vals: ['Non Compliant'], title: 'Non compliant', sub: 'KYC pending or failed', ico: P.xCircle },
  { key: 'wa', vals: ['WhatsApp Enabled'], title: 'WhatsApp enabled', sub: 'Reachable on WhatsApp', ico: P.wa },
];
type Filt = Record<SecKey, string[]>;
const EMPTY_FILT = (): Filt => ({ category: [], segment: [], flag: [], risk: [], country: [], state: [], compliant: [], wa: [], since: [] });

/* GET /customers/filter-options: the shared facets plus the stored risk levels. */
type FilterOptions = PartyFilterOptions & { risk_level?: Facet[] };

/* State / Region and Compliant Status have no API filter: when set (or a split "Customer Since" pick),
   the list is read unpaged with the server filters and these are applied here. */
const CLIENT_SECS = SECS.filter(s => s.key === 'state' || s.key === 'compliant' || s.key === 'since');
const needsClient = (f: Filt) => f.state.length > 0 || f.compliant.length > 0 || sinceDates(f.since) === null;
/** The /customers params for the drawer filters. Risk labels ("High Risk") go out as the stored values. */
const serverParams = (f: Filt, riskValues: string[]): Record<string, string | string[]> => {
  const risks = f.risk.flatMap(label => {
    const hit = riskValues.filter(v => `${riskOf(v)} Risk` === label);
    return hit.length ? hit : [label.replace(/ Risk$/, '')];
  });
  const wa = waParam(f.wa);
  return {
    ...(f.category.length ? { type: f.category } : {}),
    ...(f.segment.length ? { segment_ids: f.segment } : {}),
    ...(f.flag.length ? { classification: f.flag } : {}),
    ...(risks.length ? { risk_level: risks } : {}),
    ...(f.country.length ? { country: f.country } : {}),
    ...(wa ? { whatsapp: wa } : {}),
    ...(sinceDates(f.since) ?? {}),
  };
};

/* Flag kind -> kit pill tone. */
const RISK_TONE: Record<string, MkTone> = { High: 'red', Medium: 'amber', Low: 'green' };

export default function SalesCustomers() {
  const toast = useToast();
  const { user } = useAuth();
  const isSuperAdmin = user?.user_type === 'super_admin';
  const customerPerm = user?.permissions?.['sales.customers'];
  const canView = isSuperAdmin || !!customerPerm?.can_view;
  const canAdd  = isSuperAdmin || !!customerPerm?.can_add;
  const canEdit = isSuperAdmin || !!customerPerm?.can_edit;

  const [listPop, setListPop] = useState<{ row: Row; kind: 'seg' | 'contact' } | null>(null);
  const closeListPop = () => setListPop(null);

  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState<EditCustomer | null>(null);
  /* Add Customer: the Domestic / International picker first (its own small module), then the form. */
  const [originOpen, setOriginOpen] = useState(false);
  const [addOrigin, setAddOrigin] = useState<CustomerOrigin | null>(null);
  const [mapTarget, setMapTarget] = useState<CustomerLite | null>(null);
  /* Map Consignee (or a form opened from it) changed something: closing it reloads the list only then. */
  const mapWroteRef = useWritesWhileOpen(!!mapTarget);
  const [vaultTarget, setVaultTarget] = useState<CustomerVaultTarget | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  /* Add Customer: the origin picker first; the form's chunk starts downloading at once. */
  const openAdd = () => { setEditing(null); setOriginOpen(true); import('./AddCustomerModal').catch(() => { }); };
  useAddLink(canAdd, openAdd);
  /* The filter drawer and the "+N more" popup lock the page behind them themselves. */

  /* The stored risk-level values the drawer's labels ("High Risk") map to; read with the drawer options. */
  const riskValuesRef = useRef<string[]>([]);
  const list = usePartyList<Row, SecKey, FilterOptions>({
    endpoint: '/customers',
    baseParams: { tab: 'all' },
    toRow, secs: SECS, emptyFilt: EMPTY_FILT,
    serverParams: f => serverParams(f, riskValuesRef.current),
    needsClient, clientSecs: CLIENT_SECS,
    canView,
    loadError: 'Failed to load customers',
    onOptions: o => { riskValuesRef.current = (o.risk_level ?? []).map(x => String(x.value)); },
    // Prefetch the form's chunk so Add Customer opens straight into the form, not the loading shell.
    warm: () => { import('./AddCustomerModal').catch(() => { }); void loadPartyBundle(); },
  });
  const { scope, rows: listRows, total, loading, page, pageSize, nFilt, drawer } = list;
  const { rows, loading: docsLoading } = usePartyDocsPending('customer', listRows);
  const st = (page - 1) * pageSize;

  /* Filter drawer: a draft's match count is one count-only request; Show Results applies it on page 1. */
  const filterGroups = partyFilterGroups(GRPS, SECS, k => partyFilterOptions(k, SECS, drawer.opts, drawer.stateOpts), drawer.optsLoading);
  const quickFilters = partyQuickFilters(PRESETS);

  const openEdit = (c: Customer) => { setEditing(c as unknown as EditCustomer); setAddOpen(true); };
  const openMap = (c: Customer) => {
    if (!c.db_id) { toast.info('Save customer first', 'Map Consignee needs a saved customer record.'); return; }
    setMapTarget({ id: c.id, db_id: c.db_id, company: c.company, country: c.country ?? '' });
  };
  const openVault = (c: Customer) => setVaultTarget({
    id: c.id, db_id: c.db_id, company: c.company, type: c.type ?? '', segment: c.segment ?? '',
    country: c.country ?? '', contact: c.contact ?? '', contactCity: c.city ?? undefined, risk: c.riskLevel ?? undefined,
    flag: c.classification ?? '', phone: c.phone ?? '',
  });

  if (!canView) {
    return (
      <MasterPage>
        <MasterHeader icon={sv(P.users, 17)} title="No access"
          subtitle="You don't have permission to view Customers. Ask your branch admin to grant View on Sales Matrix → Customers." />
      </MasterPage>
    );
  }

  /* The columns both lists share come from PartyListKit; this page adds Risk Level, Mapped Consignees and Action. */
  const col = partyColumns<Row>({ noun: 'Customer', icon: MasterIcon.building(15, 2.2), start: st, widths: { seg: 128, flag: 108, loc: 204 }, onMore: (row, kind) => setListPop({ row, kind }) });
  const columns: MasterColumn<Row>[] = [
    col.sr, col.code, col.name, col.seg, col.flag,
    { key: 'risk', label: 'Risk Level', width: 110, render: r => (r.risk ? <MkPill tone={RISK_TONE[r.risk] ?? 'green'} dot>{r.risk} Risk</MkPill> : <MkDash />) },
    col.loc, col.contact, col.comp,
    {
      key: 'cons', label: 'Mapped Consignees', width: 90,
      render: r => (
        <MkCount value={r.consignees} onClick={() => openMap(r.c)}
          label={r.consignees ? `${r.consignees} consignee${r.consignees === 1 ? '' : 's'} mapped — click to view` : 'No consignees mapped'} />
      ),
    },
    {
      key: 'act', label: 'Action', width: 252,
      render: r => (
        <MkActions>
          {canEdit && <MkAction icon={MasterIcon.edit(14)} label="Edit Customer" onClick={() => openEdit(r.c)} />}
          <MkAction soft icon={sv(P.truck, 14)} label={`Map Consignee${r.consignees ? ` · ${r.consignees} mapped` : ''}`} onClick={() => openMap(r.c)} />
          <MkAction showLabel icon={sv(P.shield, 13)} label="Evidence Vault" onClick={() => openVault(r.c)} />
        </MkActions>
      ),
    },
  ];

  return (
    <MasterPage className="pty-grad">
      <MasterHeader
        icon={sv(P.users, 17)}
        title="Customer Management"
        subtitle="Create and manage customers with KYC, compliance verification, consignee mapping, and commercial terms for quotation and sales readiness."
        actions={
          <>
            {canAdd && <MasterHeaderButton ghost onClick={() => setImportOpen(true)}>{MasterIcon.upload(14, 2.4)}Import Bulk Customers</MasterHeaderButton>}
            {canView && <PartyExportButton base="/customers" noun="Customer" total={total} getParams={list.exportParams} />}
            {canAdd && <MasterHeaderButton onClick={openAdd}>{MasterIcon.plus(13, 2.8)}Add Customer</MasterHeaderButton>}
          </>
        }
        brief={{
          label: 'Customer Management',
          subtitle: 'Register customers, classify them by category and risk, map addresses and contact persons, and verify KYC and due diligence to keep every customer compliant and sales-ready.',
          icon: sv(P.users, 13, 2.4),
          steps: STEPS.map(x => ({ icon: sv(x.ico, 11, 2.4), title: x.name, desc: x.desc })),
        }}
      />

      <MasterPanel>
        <MasterToolbar
          tabs={(
            <MasterTabs<PartyScope>
              ariaLabel="Customer scope"
              value={scope}
              onChange={list.switchScope}
              tabs={[
                { key: 'international', label: 'International Customer', icon: sv(P.globe, 15), count: list.originCounts.international },
                { key: 'domestic', label: 'Domestic Customer', icon: MasterIcon.home(15, 2.2), count: list.originCounts.domestic },
              ]}
            />
          )}
        >
          <MasterFilterButton count={nFilt} onClick={() => drawer.setOpen(true)} title="Filter customers" />
          <MasterSearch
            name="customer-list-search"
            value={list.needle}
            onSearch={list.onSearch}
            placeholder="Search by customer code, name, category, segment, state, country, contact, phone or email..."
          />
        </MasterToolbar>

        <MasterScrollArea>
          {loading || docsLoading ? (
            /* As many shimmer rows as the list shows now (a full page at first), so the page height does not jump. */
            <ShimmerTable rows={rows.length ? Math.min(pageSize, rows.length) : pageSize} cols={11} />
          ) : rows.length === 0 ? (
            /* Nothing to list: the empty card (search / filters, or no customers yet). */
            <MasterListEmpty icon={sv(scope === 'international' ? P.globe : P.home, 30)}
              title={list.needle || nFilt ? 'No customers match' : `No ${scope} customers set up yet`}>
              {list.needle || nFilt
                ? <>Try another name, code, segment, contact or place, or clear the search and filters.</>
                : <>{scope === 'international' ? 'Customers based outside India' : 'Customers based in India'} will appear here once they are onboarded. Use <b>Add Customer</b> to create the first one.</>}
            </MasterListEmpty>
          ) : (
            <MasterTable
              columns={columns}
              rows={rows}
              rowKey={(r, i) => r.code + i}
              empty={nFilt ? 'No customers match the selected filters.' : 'No customers match your search.'}
            />
          )}
        </MasterScrollArea>
        {/* Pinned under the rows: only the rows scroll, the pager stays at the bottom of the screen. */}
        <TableFooter unit={total === 1 ? 'customer' : 'customers'} total={total} page={page} pageSize={pageSize} onPage={list.setPage} onPageSize={list.onPageSize} loading={loading && rows.length === 0} />
      </MasterPanel>

      <MasterFilterDrawer
        open={drawer.open}
        onClose={() => drawer.setOpen(false)}
        title="Filter Customers"
        scopeLabel="Domestic + International Customers"
        total={drawer.scopeTotal}
        applied={list.filt}
        resultCount={total}
        onApply={drawer.apply}
        quick={quickFilters}
        groups={filterGroups}
      />

      {/* "+N more" segments / "+N" contacts - read-only list. */}
      {listPop && (
        <PartyInfoPopup
          kind={listPop.kind} who="Customer" code={listPop.row.code} name={listPop.row.name} domestic={!listPop.row.intl}
          segs={listPop.row.segs} contacts={listPop.row.contacts} onClose={closeListPop}
        />
      )}

      {originOpen && (
        <CustomerOriginPicker
          onCancel={() => setOriginOpen(false)}
          onContinue={(o) => { setOriginOpen(false); setAddOrigin(o); setEditing(null); setAddOpen(true); }}
        />
      )}

      {addOpen && (
        <Suspense fallback={<AddCustomerModalShimmer title={editing ? `Edit Customer — ${editing.id || editing.company}` : 'Add Customer'} />}>
          <AddCustomerModal
            open={addOpen}
            customer={editing}
            initialOrigin={editing ? null : addOrigin}
            onClose={() => { setAddOpen(false); setEditing(null); setAddOrigin(null); }}
            onSaved={() => { list.reload(); toast.success(editing ? 'Customer updated' : 'Customer added'); }}
          />
        </Suspense>
      )}

      {!!mapTarget && (
        <Suspense fallback={null}>
          <CustomerConsigneesModal open={!!mapTarget} customer={mapTarget} onClose={() => { setMapTarget(null); if (mapWroteRef.current) list.reload(); }} />
        </Suspense>
      )}

      {!!vaultTarget && (
        <Suspense fallback={null}>
          <CustomerEvidenceVaultModal open={!!vaultTarget} customer={vaultTarget} onClose={() => setVaultTarget(null)} />
        </Suspense>
      )}

      {importOpen && (
        <Suspense fallback={null}>
          <ImportBulkCustomers
            open={importOpen}
            onClose={() => setImportOpen(false)}
            initialScope={scope}
            onImported={list.reload}
          />
        </Suspense>
      )}

    </MasterPage>
  );
}

const STEPS: { name: string; desc: string; ico: ReactNode }[] = [
  { name: 'Customer Registration', desc: 'Capture company identity, website and GST / TIN details.', ico: P.userPlus },
  { name: 'Classification & Risk Profiling', desc: 'Set category, segments, account flags and risk level.', ico: P.flag },
  { name: 'Address & Contact Persons', desc: 'Add billing, shipping and office addresses with contacts.', ico: P.pin },
  { name: 'KYC & Due Diligence', desc: 'Upload and verify KYC, due diligence and trade licence.', ico: P.shieldChk },
  { name: 'Compliance & Evidence Vault', desc: 'Track compliant status and keep verified records.', ico: P.checkCircle },
];
