import { useCallback, useEffect, useMemo, useState } from 'react';
import api from '../../../api';
import {
  MasterHeader, MasterHeaderButton, MasterIcon, MasterListEmpty, MasterPage, MasterPanel, MasterScrollArea, MasterSearch, MasterTable, MasterTabs, MasterToolbar,
  MkAction, MkActions, MkCode, MkDash, MkLine, MkPill, MkSr, MkStack, TableFooter, type MasterColumn, type MkTone,
} from '../../../components/master-kit';
import { useAuth } from '../../../contexts/AuthContext';
import { useToast } from '../../../contexts/ToastContext';
import { assertApiBlob, saveApiBlob } from '../../../utils/downloadFile';
import { formatDmy } from '../../../utils/formatDmy';
import { LeadTableSkeleton, SEARCH_ICON } from './leadMeta';
import { SigningTrackerModal } from './SigningTrackerModal';

type ApiSigner = { name?: string | null; email?: string | null; viewed_at?: string | null };
type ApiRow = {
  id: number; request_name?: string | null; document_names?: string[]; document_type?: string | null; status?: string | null; created_at?: string | null;
  signers?: ApiSigner[]; reminder_count?: number; signed_document_url?: string | null; signed_document_paths?: string[]; certificate_url?: string | null;
};
type Row = {
  id: number; code: string; type: string; recipients: string[]; status: string; sentAt: string | null; viewedAt: string | null;
  reminders: number; signed: boolean; certificate: boolean; search: string;
};
type Tab = 'all' | 'quotation' | 'proforma_invoice' | 'trade_doc' | 'agreement';

const I = MasterIcon;
const TYPES: Record<string, [label: string, tone: MkTone]> = {
  quotation: ['Quotation', 'cyan'], proforma_invoice: ['PI', 'sky'], trade_doc: ['Trade', 'amber'], agreement: ['Agreement', 'green'],
};
const STATUSES: Record<string, [label: string, tone: MkTone]> = {
  completed: ['Completed', 'green'], inprogress: ['Awaiting Sign', 'amber'], draft: ['Draft', 'sky'], declined: ['Declined', 'red'],
  recalled: ['Recalled', 'gold'], expired: ['Expired', 'grey'], superseded: ['Superseded', 'grey'],
};
const TABS: { key: Tab; label: string; icon: ReturnType<typeof I.list> }[] = [
  { key: 'all', label: 'All', icon: I.list(null) }, { key: 'quotation', label: 'Quotation', icon: I.file(null) }, { key: 'proforma_invoice', label: 'PI', icon: I.fileCheck(null) },
  { key: 'trade_doc', label: 'Trade', icon: I.globe(null) }, { key: 'agreement', label: 'Agreement', icon: I.handshake(null) },
];
const metaOf = (map: Record<string, [string, MkTone]>, key: string): [string, MkTone] => map[key] ?? [key || '—', 'grey'];
const errorText = (e: any, fallback: string) => e?.response?.data?.message ?? fallback;

const clock = (d: Date) => d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const dateText = (iso: string | null) => {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? `${formatDmy(d)} ${clock(d)}` : '';
};
const remindersText = (n: number) => (n > 0 ? `${n} reminder${n === 1 ? '' : 's'} sent` : '');

const dateCell = (iso: string | null) => {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return <MkDash />;
  return (
    <MkStack>
      <MkLine strong>{formatDmy(d)}</MkLine>
      <MkLine icon={I.clock(11)}>{clock(d)}</MkLine>
    </MkStack>
  );
};

const toRow = (d: ApiRow): Row => {
  const signers = Array.isArray(d.signers) ? d.signers : [];
  const code = String(d.request_name ?? d.document_names?.[0] ?? `#${d.id}`);
  const type = d.document_type ?? '';
  const status = String(d.status ?? '').toLowerCase();
  const recipients = [...new Set(signers.map(s => s.email ?? s.name ?? '').filter(Boolean))];
  const sentAt = d.created_at ?? null;
  const viewedAt = signers.map(s => s.viewed_at).filter((v): v is string => !!v).sort()[0] ?? null;
  const reminders = Number(d.reminder_count ?? 0);
  return {
    id: Number(d.id), code, type, recipients, status, sentAt, viewedAt,
    reminders, signed: !!(d.signed_document_url || d.signed_document_paths?.length), certificate: !!d.certificate_url,
    search: [code, metaOf(TYPES, type)[0], status, metaOf(STATUSES, status)[0], remindersText(reminders), dateText(sentAt), viewedAt ? dateText(viewedAt) : 'not opened', ...recipients].join(' ').toLowerCase(),
  };
};

export default function SalesSignTracker() {
  const { user } = useAuth();
  const canEdit = user?.user_type === 'super_admin' || !!user?.permissions?.['sales.sign_tracker']?.can_edit;
  const toast = useToast();
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<Tab>('all');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [acting, setActing] = useState<{ id: number; key: string } | null>(null);
  const [tracking, setTracking] = useState<{ sigId: number; code: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get<{ data?: ApiRow[] }>('/clm/signature-requests', { params: { sync: 1 } });
      setRows((Array.isArray(data?.data) ? data.data : []).map(toRow));
      setFailed(false);
    } catch (e) {
      toast.error('Failed to load', errorText(e, 'Could not load signed documents.'));
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [toast]);
  useEffect(() => { void load(); }, [load]);

  const act = async (id: number, key: string, title: string, fallback: string, work: () => Promise<void>) => {
    if (acting) return;
    setActing({ id, key });
    try {
      await work();
    } catch (e) {
      toast.error(title, errorText(e, fallback));
    } finally {
      setActing(null);
    }
  };
  const file = (id: number, path: string) => api.get<Blob>(`/clm/signature-requests/${id}/${path}`, { responseType: 'blob' }).then(r => r.data);
  const viewSigned = (r: Row) => act(r.id, 'view', 'Open failed', 'The signed PDF is not available yet.', async () => {
    const blob = await file(r.id, 'view-file/0');
    await assertApiBlob(blob, 'pdf');
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank', 'noopener,noreferrer');
    window.setTimeout(() => URL.revokeObjectURL(url), 60000);
  });
  const download = (r: Row, kind: 'signed' | 'certificate') => act(r.id, kind, 'Download failed', 'This file is not available yet.', async () => {
    const blob = await file(r.id, kind === 'signed' ? 'download-file/0' : 'certificate');
    await saveApiBlob(blob, `${(r.code || `sig-${r.id}`).replace(/[^a-z0-9\-_.]/gi, '_')}_${kind}.pdf`, 'pdf');
  });
  const remind = (r: Row) => act(r.id, 'remind', 'Reminder failed', 'Could not send the reminder.', async () => {
    await api.post(`/clm/signature-requests/${r.id}/remind`);
    toast.success('Reminder sent', 'The signer has been reminded.');
    void load();
  });

  const found = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter(r => (tab === 'all' || r.type === tab) && (!q || r.search.includes(q)));
  }, [rows, search, tab]);
  const current = Math.min(page, Math.max(1, Math.ceil(found.length / pageSize)));
  const start = (current - 1) * pageSize;
  const first = loading && !rows.length;

  const columns: MasterColumn<Row>[] = [
    { key: 'sr', label: 'Sr. No', width: 66, render: (_, i) => <MkSr n={start + i + 1} /> },
    { key: 'code', label: 'Document Name', width: 240, grow: true, align: 'left', render: r => <MkCode code={r.code} /> },
    { key: 'type', label: 'Type', width: 120, render: r => { const [label, tone] = metaOf(TYPES, r.type); return <MkPill tone={tone}>{label}</MkPill>; } },
    { key: 'to', label: 'Recipients', width: 260, grow: true, render: r => (r.recipients.length ? <MkStack>{r.recipients.map(x => <MkLine key={x} icon={I.mail(11)} title={x}>{x}</MkLine>)}</MkStack> : <MkDash />) },
    {
      key: 'status', label: 'Status', width: 150, render: r => {
        const [label, tone] = metaOf(STATUSES, r.status);
        return <MkStack><MkPill tone={tone} dot>{label}</MkPill>{r.reminders > 0 && <MkLine>{remindersText(r.reminders)}</MkLine>}</MkStack>;
      },
    },
    { key: 'sent', label: 'Sent On', width: 130, render: r => dateCell(r.sentAt) },
    { key: 'viewed', label: 'Viewed On', width: 130, render: r => (r.viewedAt ? dateCell(r.viewedAt) : <MkPill tone="grey" dot>Not opened</MkPill>) },
    {
      key: 'act', label: 'Actions', width: 260, render: r => {
        const waiting = r.status === 'inprogress';
        const props = (key: string, off: boolean) => ({ busy: acting?.id === r.id && acting.key === key, disabled: off || !!acting });
        return (
          <MkActions>
            <MkAction icon={I.eye(15)} label="View signed PDF" {...props('view', !r.signed)} onClick={() => void viewSigned(r)} />
            <MkAction icon={I.download(15)} label="Download signed PDF" {...props('signed', !r.signed)} onClick={() => void download(r, 'signed')} />
            <MkAction icon={I.fileCheck(15)} label="Download completion certificate" {...props('certificate', !r.certificate)} onClick={() => void download(r, 'certificate')} />
            <MkAction icon={I.send(15)} label={!canEdit ? 'You do not have permission to send reminders' : waiting ? 'Send signing reminder' : 'Reminders apply only while awaiting signature'} {...props('remind', !waiting || !canEdit)} onClick={() => void remind(r)} />
            <MkAction icon={I.clock(15)} label="Track signing activity" disabled={!!acting} onClick={() => setTracking({ sigId: r.id, code: r.code })} />
          </MkActions>
        );
      },
    },
  ];

  return (
    <MasterPage>
      <MasterHeader icon={I.fileCheck(17, 2.2)} title="Sign Document Tracker" subtitle="Track every Quotation, PI, Trade Document and Agreement sent for e-signature from your branch."
        actions={<MasterHeaderButton busy={loading} onClick={() => void load()}>{loading ? <i className="mk-spin" aria-hidden="true" /> : I.replace(13)}{loading ? 'Refreshing…' : 'Refresh'}</MasterHeaderButton>} />
      <MasterPanel>
        <MasterToolbar tabs={<MasterTabs<Tab> ariaLabel="Document type" value={tab} onChange={t => { setTab(t); setPage(1); }}
          tabs={TABS.map(t => ({ ...t, count: first ? null : t.key === 'all' ? rows.length : rows.filter(r => r.type === t.key).length }))} />}>
          <MasterSearch name="sign-tracker-search" value={search} onSearch={v => { setSearch(v); setPage(1); }} placeholder="Search by name, recipient, type or status..." />
        </MasterToolbar>
        <MasterScrollArea followHeader>
          {first ? <LeadTableSkeleton rows={pageSize} columns={columns} /> : !found.length ? (
            <MasterListEmpty icon={failed ? I.warning(30) : search ? SEARCH_ICON : I.fileCheck(30)} title={failed ? 'Documents could not be loaded' : search ? 'No documents match your search' : tab === 'all' ? 'No documents sent for signature yet' : 'No documents of this type sent for signature'}>
              {failed ? 'Press Refresh to try again.' : search ? 'Try a different name, recipient or status.' : 'Documents appear here once they are sent for e-signature.'}
            </MasterListEmpty>
          ) : <MasterTable columns={columns} rows={found.slice(start, start + pageSize)} rowKey={r => r.id} empty="" />}
        </MasterScrollArea>
        <TableFooter unit={found.length === 1 ? 'document' : 'documents'} total={found.length} page={current} pageSize={pageSize} pageSizeOptions={[10, 25, 50]}
          onPage={setPage} onPageSize={n => { setPageSize(n); setPage(1); }} loading={first} />
      </MasterPanel>
      {tracking && <SigningTrackerModal {...tracking} onClose={() => { setTracking(null); void load(); }} />}
    </MasterPage>
  );
}
