import { Suspense, useState, type ReactNode } from 'react';
import { useAuth } from '../../../../contexts/AuthContext';
import { type ConsigneeRow } from './AddConsigneeModal';
import { type ConsigneeVaultTarget } from './ConsigneeEvidenceVaultModal';
import { ShimmerTable } from '../../../../components/ui/Shimmer';
import { isDomesticParty } from '../partyOrigin';
import { usePartyList, useAddLink, partyFilterGroups, partyFilterOptions, partyQuickFilters, type PartyFilterOptions, type PartyScope } from '../usePartyList';
import {
  P, sv, compliantOf, riskOf, isHighReg, parseDate,
  sinceBucket, SINCE_OPTS, CATEGORY_OPTS, FLAG_OPTS, PartyInfoPopup, contactsOf, type PartyContact, type Sec,
  sinceDates, waParam, loadPartyBundle, PartyExportButton, type Facet, partyColumns } from '../PartyListKit';
import {
  MasterPage, MasterHeader, MasterHeaderButton, MasterToolbar, MasterTabs, MasterFilterButton, MasterSearch,
  MasterPanel, MasterScrollArea, MasterTable, MasterListEmpty, TableFooter, MasterFilterDrawer,
  MkTag, MkStack, MkRow, MkTwoLine, MkPill, MkClip, MkLine, MkCount, MkActions, MkAction,
  type MasterColumn, type MasterFilterOption,
} from '../../../../components/master-kit';

// The two heavy consignee modals are code-split; they download on first open.
const AddConsigneeModal = lazyPage(() => import('./AddConsigneeModal'));
const ConsigneeEvidenceVaultModal = lazyPage(() => import('./ConsigneeEvidenceVaultModal'));
const ConsigneeCustomersModal = lazyPage(() => import('./ConsigneeCustomersModal'));
const ImportBulkConsignees = lazyPage(() => import('../customer/ImportBulkCustomers'));
import { lazyPage } from '../../../../utils/lazyPage';

/* Consignee list: Domestic / International tabs, filter drawer, search and a server-paged table. */

type Linked = NonNullable<ConsigneeRow['customers']>[number];

/* ── Row view model ── */
type Row = {
  c: ConsigneeRow;
  code: string; name: string; category: string; flag: string; risk: string;
  intl: boolean; state: string; country: string; iso: string; gst: string; zip: string;
  contact: string; phone: string; email: string; wa: boolean; contacts: PartyContact[];
  segs: { id: string; name: string; code: string; reg: 'hi' | 'lo' | null }[];
  compliant: 'Compliant' | 'Non Compliant';
  created: Date | null;
  same: boolean; mirror: Linked | null; linked: Linked[];
};
/* eslint-disable @typescript-eslint/no-explicit-any */
const toRow = (d: any): Row => {
  const c: ConsigneeRow = {
    id:             String(d.id ?? ''),
    db_id:          typeof d.db_id === 'number' ? d.db_id : undefined,
    customerId:     String(d.customer_code ?? d.customer_id ?? ''),
    customer_db_id: typeof d.customer_id === 'number' ? d.customer_id : undefined,
    customers:      Array.isArray(d.customers) ? d.customers : [],
    company:        d.company ?? '',
    segment:        d.segment ?? '',
    risk:           d.riskLevel ?? '',
    contact:        d.contact ?? '',
    email:          d.email ?? '',
    phone:          d.phone ?? '',
    country:        d.country ?? '',
    country_iso:    d.country_iso ?? null,
    countryDetail:  d.countryDetail ?? d.city ?? '',
    whatsapp:       d.whatsapp ?? null,
    same_as_customer: !!d.same_as_customer,
  };
  const flag = String(d.classification ?? '').trim();
  const risk = riskOf(d.riskLevel ?? d.risk);
  const segRows: { id?: number; name: string; code?: string | null; regulatory_status?: string | null }[] = Array.isArray(d.segments) ? d.segments : [];
  const segs = segRows.length
    ? segRows.map(s => ({ id: String(s.id ?? ''), name: s.name, code: s.code ?? '', reg: s.regulatory_status ? (isHighReg(s.regulatory_status) ? 'hi' as const : 'lo' as const) : null }))
    : String(d.segment ?? '').split(',').map((s: string) => s.trim()).filter(Boolean).map((name: string) => ({ id: '', name, code: '', reg: null }));
  const linked: Linked[] = c.customers ?? [];
  const same = !!c.same_as_customer;
  const mirror = same ? (linked.find(m => Number(m.id) === Number(c.customer_db_id)) ?? linked[0] ?? null) : null;
  const contacts = contactsOf(d);
  return {
    c,
    code: c.id, name: c.company || '—', category: d.type ?? '', flag, risk,
    intl: !isDomesticParty(c), state: d.state ?? '', country: c.country ?? '', iso: c.country_iso ?? '',
    gst: d.stateCode ?? d.state_code ?? d.primary_address?.state_code ?? '', zip: d.pin ?? '',
    contact: c.contact ?? '', phone: c.phone ?? '', email: c.email ?? '', wa: d.whatsapp === 'Yes', contacts,
    segs,
    compliant: compliantOf(flag, risk),
    created: parseDate(d.created_at ?? d.createdAt),
    same, mirror, linked,
  };
};

/* ── Filter drawer sections ── */
type SecKey = 'origin' | 'category' | 'segment' | 'flag' | 'customer' | 'links' | 'country' | 'state' | 'compliant' | 'wa' | 'since';
const linksOf = (r: Row) => r.linked.length === 0 ? 'Not linked' : r.linked.length === 1 ? 'Single customer' : 'Multiple customers';
const SECS: Sec<SecKey, Row>[] = [
  { key: 'origin', title: 'Consignee Origin', ico: P.copy, val: r => r.same ? 'Same as Customer' : 'Independent', opts: ['Same as Customer', 'Independent'] },
  { key: 'category', title: 'Consignee Category', ico: P.cat, val: r => r.category, seed: CATEGORY_OPTS },
  { key: 'segment', title: 'Consignee Segment', ico: P.grid, multi: true, val: r => r.segs.map(s => s.id) },
  { key: 'flag', title: 'Classification & Flags', ico: P.flag, val: r => r.flag, seed: FLAG_OPTS },
  { key: 'customer', title: 'Linked Customer', ico: P.users, multi: true, val: r => r.linked.map(m => String(m.id)) },
  { key: 'links', title: 'Linked Customers Count', ico: P.link, val: linksOf, opts: ['Single customer', 'Multiple customers', 'Not linked'] },
  { key: 'country', title: 'Country', ico: P.globe, val: r => r.country },
  { key: 'state', title: 'State / Region', ico: P.pin, val: r => r.state },
  { key: 'compliant', title: 'Compliant Status', ico: P.shieldOk, val: r => r.compliant, opts: ['Compliant', 'Non Compliant'] },
  { key: 'wa', title: 'WhatsApp', ico: P.wa, val: r => r.wa ? 'WhatsApp Enabled' : 'Not on WhatsApp', opts: ['WhatsApp Enabled', 'Not on WhatsApp'] },
  { key: 'since', title: 'Consignee Since', ico: P.cal, val: r => sinceBucket(r.created), opts: SINCE_OPTS },
];
const GRPS: { title: string; sub: string; keys: SecKey[]; ico: ReactNode }[] = [
  { title: 'Classification', sub: 'Origin, category, segment and account flag', keys: ['origin', 'category', 'segment', 'flag'], ico: P.grid },
  { title: 'Customer Linkage', sub: 'Which customers this consignee receives goods for', keys: ['customer', 'links'], ico: P.link },
  { title: 'Delivery Location', sub: 'Where goods are delivered', keys: ['country', 'state'], ico: P.pin },
  { title: 'Compliance & Engagement', sub: 'KYC status, WhatsApp reach and consignee age', keys: ['compliant', 'wa', 'since'], ico: P.shieldOk },
];
const PRESETS: { key: SecKey; vals: string[]; title: string; sub: string; ico: ReactNode }[] = [
  { key: 'origin', vals: ['Same as Customer'], title: 'Same as customer', sub: 'Profile copied from a customer', ico: P.copy },
  { key: 'links', vals: ['Multiple customers'], title: 'Shared consignees', sub: 'Linked to 2 or more customers', ico: P.users },
  { key: 'compliant', vals: ['Non Compliant'], title: 'Non compliant', sub: 'KYC pending or failed', ico: P.xCircle },
  { key: 'wa', vals: ['WhatsApp Enabled'], title: 'WhatsApp enabled', sub: 'Reachable on WhatsApp', ico: P.wa },
];
type Filt = Record<SecKey, string[]>;
const EMPTY_FILT = (): Filt => ({ origin: [], category: [], segment: [], flag: [], customer: [], links: [], country: [], state: [], compliant: [], wa: [], since: [] });

/* GET /consignees/filter-options: the shared facets plus the mapped customers (value is the customer id). */
type FilterOptions = PartyFilterOptions & { customer?: Facet[] };

/* Linked-customer count, State / Region and Compliant Status have no API filter: when set (or a split
   "Consignee Since" pick), the list is read unpaged with the server filters and these are applied here. */
const CLIENT_KEYS: SecKey[] = ['links', 'state', 'compliant', 'since'];
const CLIENT_SECS = SECS.filter(s => CLIENT_KEYS.includes(s.key));
const needsClient = (f: Filt) => ['links', 'state', 'compliant'].some(k => f[k as SecKey].length > 0) || sinceDates(f.since) === null;
const serverParams = (f: Filt): Record<string, string | string[]> => {
  const same = f.origin.length === 1 ? (f.origin[0] === 'Same as Customer' ? 'yes' : 'no') : '';
  const wa = waParam(f.wa);
  return {
    ...(same ? { same_as_customer: same } : {}),
    ...(f.category.length ? { type: f.category } : {}),
    ...(f.segment.length ? { segment_ids: f.segment } : {}),
    ...(f.flag.length ? { classification: f.flag } : {}),
    ...(f.customer.length ? { customer_ids: f.customer } : {}),
    ...(f.country.length ? { country: f.country } : {}),
    ...(wa ? { whatsapp: wa } : {}),
    ...(sinceDates(f.since) ?? {}),
  };
};

export default function SalesConsignee() {
  const { user } = useAuth();
  const isSuperAdmin = user?.user_type === 'super_admin';
  const perm = user?.permissions?.['sales.consignee'];
  const canView = isSuperAdmin || !!perm?.can_view;
  const canAdd  = isSuperAdmin || !!perm?.can_add;
  const canEdit = isSuperAdmin || !!perm?.can_edit;

  const [listPop, setListPop] = useState<{ row: Row; kind: 'seg' | 'contact' } | null>(null);

  const [addOpen, setAddOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [editing, setEditing] = useState<ConsigneeRow | null>(null);
  const [vaultTarget, setVaultTarget] = useState<ConsigneeVaultTarget | null>(null);
  // Consignee whose "Linked Customers" popup is open.
  const [mappedTarget, setMappedTarget] = useState<ConsigneeRow | null>(null);

  /* Every popup and the filter drawer on this page are kit pieces: they lock the page themselves. */

  const list = usePartyList<Row, SecKey, FilterOptions>({
    endpoint: '/consignees',
    toRow, secs: SECS, emptyFilt: EMPTY_FILT,
    serverParams, needsClient, clientSecs: CLIENT_SECS,
    canView,
    loadError: 'Failed to load consignees',
    // Prefetch the form's chunk so Add / Edit Consignee opens straight into the form.
    warm: () => { import('./AddConsigneeModal').catch(() => { }); void loadPartyBundle(); },
  });
  const { scope, rows, total, loading, page, pageSize, nFilt, drawer } = list;
  const st = (page - 1) * pageSize;

  /* Filter drawer: a draft's match count is one count-only request; Show Results applies it on page 1.
     Linked Customer lists the mapped customers by name (code); the other fields are the shared ones. */
  const optionsFor = (k: SecKey): MasterFilterOption[] => (k === 'customer'
    ? (drawer.opts?.customer ?? [])
      .map(c => ({ value: String(c.value), label: c.code ? `${c.label} (${c.code})` : c.label }))
      .sort((a, b) => a.label.localeCompare(b.label))
    : partyFilterOptions(k, SECS, drawer.opts, drawer.stateOpts));
  const filterGroups = partyFilterGroups(GRPS, SECS, optionsFor, drawer.optsLoading);
  const quickFilters = partyQuickFilters(PRESETS);

  const openAdd = () => { setEditing(null); setAddOpen(true); };
  useAddLink(canAdd, openAdd);
  const openVault = (c: ConsigneeRow) => setVaultTarget({
    id: c.id,
    db_id: c.db_id,
    company: c.company,
    risk: c.risk,
    segment: c.segment,
    country: c.country,
    contact: c.contact,
    contactCity: c.countryDetail,
    customerId: c.customerId,
    // Every mapped customer, for the header's "C-208 +2" badge.
    customers: c.customers,
    /* A mirrored consignee gets a hand-off card, not the vault; the row already has what the card needs. */
    sameAsCustomer: c.same_as_customer,
    mirrorCustomer: c.same_as_customer
      ? ((c.customers ?? []).find((m: any) => Number(m?.id) === Number(c.customer_db_id)) ?? null)
      : null,
  });

  if (!canView) {
    return (
      <MasterPage>
        <MasterHeader icon={sv(P.truck, 17)} title="No access"
          subtitle="You don't have permission to view Consignees. Ask your branch admin to grant View on Sales Matrix → Consignee." />
      </MasterPage>
    );
  }

  /* The columns both lists share come from PartyListKit; this page adds Consignee Origin, Linked Customers and Action. */
  const col = partyColumns<Row>({ noun: 'Consignee', icon: sv(P.truck, 15), start: st, widths: { seg: 125, flag: 140, loc: 210 }, onMore: (row, kind) => setListPop({ row, kind }) });
  const columns: MasterColumn<Row>[] = [
    col.sr, col.code, col.name,
    {
      /* Same as Customer (profile copied from a customer) or Independent (own details). */
      key: 'origin', label: 'Consignee Origin', width: 150,
      render: r => (r.same && r.mirror ? (
        <MkStack>
          <MkPill tone="aqua" icon={sv(P.copy, 11)} title={`Profile copied from customer ${r.mirror.name ?? ''} (${r.mirror.code ?? ''})`}>Same as Customer</MkPill>
          <MkTwoLine title={<MkClip text={r.mirror.name || '—'} max={20} />} />
          {(r.mirror.code || r.mirror.type) && (
            <MkRow>
              {r.mirror.code && <MkTag>{r.mirror.code}</MkTag>}
              {r.mirror.type && <MkLine>{r.mirror.type}</MkLine>}
            </MkRow>
          )}
        </MkStack>
      ) : (
        <MkStack>
          <MkPill tone="grey" icon={sv(P.user, 11)} title="Consignee created with its own details">Independent</MkPill>
          <MkTwoLine title="New Consignee Profile" />
          <MkLine>Own details &amp; documents</MkLine>
        </MkStack>
      )),
    },
    col.seg, col.flag, col.loc, col.contact, col.comp,
    {
      key: 'linked', label: 'Linked Customers', width: 105,
      render: r => (
        <MkCount value={r.linked.length} onClick={() => setMappedTarget(r.c)}
          label={r.linked.length ? `${r.linked.length} customer${r.linked.length === 1 ? '' : 's'} linked — click to view` : 'No customers linked'} />
      ),
    },
    {
      key: 'act', label: 'Action', width: 234,
      render: r => (
        <MkActions>
          {canEdit && <MkAction icon={sv(P.edit, 14)} label="Edit Consignee" onClick={() => { setEditing(r.c); setAddOpen(true); }} />}
          <MkAction soft icon={sv(P.link, 14)} label="Link Customer" onClick={() => setMappedTarget(r.c)} />
          <MkAction showLabel icon={sv(P.shield, 13)} label="Evidence Vault" onClick={() => openVault(r.c)} />
        </MkActions>
      ),
    },
  ];

  return (
    <MasterPage>
      <MasterHeader
        icon={sv(P.truck, 17)}
        title="Consignee Management"
        subtitle="Create and manage consignees with delivery addresses, customer linkage, compliance verification, and shipping readiness for dispatch."
        actions={
          <>
            {canAdd && <MasterHeaderButton ghost onClick={() => setImportOpen(true)}>{sv(P.upload, 14, 2.4)}Import Bulk Consignees</MasterHeaderButton>}
            {canView && <PartyExportButton base="/consignees" noun="Consignee" total={total} getParams={list.exportParams} />}
            {canAdd && <MasterHeaderButton onClick={openAdd}>{sv(P.plus, 13, 2.8)}Add Consignee</MasterHeaderButton>}
          </>
        }
        brief={{
          label: 'Consignee Management',
          subtitle: 'Manage consignee master records, link them to customers, verify delivery addresses and compliance, and set shipping preferences to ensure dispatch and delivery readiness.',
          icon: sv(P.truck, 13, 2.4),
          steps: STEPS.map(x => ({ icon: sv(x.ico, 11, 2.4), title: x.name, desc: x.desc })),
        }}
      />

      <MasterPanel>
        <MasterToolbar
          tabs={(
            <MasterTabs<PartyScope>
              ariaLabel="Consignee scope"
              value={scope}
              onChange={list.switchScope}
              tabs={[
                { key: 'international', label: 'International Consignee', icon: sv(P.globe, 15), count: list.originCounts.international },
                { key: 'domestic', label: 'Domestic Consignee', icon: sv(P.home, 15), count: list.originCounts.domestic },
              ]}
            />
          )}
        >
          <MasterFilterButton count={nFilt} onClick={() => drawer.setOpen(true)} title="Filter consignees" />
          <MasterSearch
            name="consignee-list-search"
            value={list.needle}
            onSearch={list.onSearch}
            placeholder="Search by consignee code, name, linked customer, category, segment, state, country, contact, phone or email..."
            result={`${total} result${total === 1 ? '' : 's'}`}
          />
        </MasterToolbar>

        <MasterScrollArea>
          {loading ? (
            /* As many shimmer rows as the list shows now (a full page at first), so the page height does not jump. */
            <ShimmerTable rows={rows.length ? Math.min(pageSize, rows.length) : pageSize} cols={11} />
          ) : rows.length === 0 ? (
            <MasterListEmpty icon={sv(scope === 'international' ? P.globe : P.home, 30)}
              title={list.needle || nFilt ? 'No consignees match' : `No ${scope} consignees set up yet`}>
              {list.needle || nFilt
                ? <>Try another name, code, linked customer, segment, contact or place, or clear the search and filters.</>
                : <>{scope === 'international' ? 'Consignees based outside India' : 'Consignees based in India'} will appear here once they are onboarded.{canAdd && <> Use <b>Add Consignee</b> to create the first one.</>}</>}
            </MasterListEmpty>
          ) : (
            <MasterTable columns={columns} rows={rows} rowKey={(r, i) => r.code + i} empty="No consignees match your search." />
          )}
        </MasterScrollArea>
        {/* Pinned under the rows: only the rows scroll, the pager stays at the bottom of the screen. */}
        <TableFooter unit={total === 1 ? 'consignee' : 'consignees'} total={total} page={page} pageSize={pageSize} onPage={list.setPage} onPageSize={list.onPageSize} loading={loading && rows.length === 0} />
      </MasterPanel>

      <MasterFilterDrawer
        open={drawer.open}
        onClose={() => drawer.setOpen(false)}
        title="Filter Consignees"
        scopeLabel="Domestic + International Consignees"
        total={drawer.scopeTotal}
        applied={list.filt}
        resultCount={total}
        onApply={drawer.apply}
        countFor={drawer.countFor}
        quick={quickFilters}
        groups={filterGroups}
      />

      {/* "+N more" segments / "+N" contacts popup. */}
      {listPop && (
        <PartyInfoPopup
          kind={listPop.kind} who="Consignee" code={listPop.row.code} name={listPop.row.name} domestic={!listPop.row.intl}
          segs={listPop.row.segs} contacts={listPop.row.contacts} onClose={() => setListPop(null)}
        />
      )}

      {addOpen && (
        <Suspense fallback={null}>
          <AddConsigneeModal
            open={addOpen}
            consignee={editing}
            onClose={() => { setAddOpen(false); setEditing(null); }}
            onSaved={() => { list.reload(); }}
          />
        </Suspense>
      )}

      {!!vaultTarget && (
        <Suspense fallback={null}>
          <ConsigneeEvidenceVaultModal
            open={!!vaultTarget}
            consignee={vaultTarget}
            onClose={() => setVaultTarget(null)}
          />
        </Suspense>
      )}

      {!!mappedTarget && (
        <Suspense fallback={null}>
          <ConsigneeCustomersModal
            open={!!mappedTarget}
            consignee={mappedTarget}
            onClose={() => setMappedTarget(null)}
            onChanged={() => list.reload()}
          />
        </Suspense>
      )}

      {importOpen && (
        <Suspense fallback={null}>
          <ImportBulkConsignees
            open={importOpen}
            party="consignee"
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
  { name: 'Consignee Registration', desc: 'Create consignee profiles and receiving-party details.', ico: P.userPlus },
  { name: 'Customer Linkage', desc: 'Link each consignee to its customer and sales orders.', ico: P.link },
  { name: 'Delivery Address Verification', desc: 'Verify delivery locations, ports and contact points.', ico: P.pin },
  { name: 'Compliance & Documentation', desc: 'Verify consignee KYC, licences and import documents.', ico: P.shieldChk },
  { name: 'Shipping Readiness', desc: 'Approve consignees for dispatch and delivery.', ico: P.checkCircle },
];
