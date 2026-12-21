import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import api from '../../../api';
import { useToast } from '../../../contexts/ToastContext';
import { loadFailed, plural, usePagedList } from '../shared/clmShared';
import { Shimmer } from '../../../components/ui/Shimmer';
import MasterBackButton from '../../../components/ui/MasterBackButton';
import Tooltip from '../../../components/ui/Tooltip';
import {
  MasterPage, MasterHeader, MasterHeaderButton, MasterPanel, MasterToolbar, MasterTabs, MasterSearch,
  MasterScrollArea, MasterTable, MasterListEmpty, MasterListEmptyAction, TableFooter, MasterIcon,
  MasterPopup, MasterPopupButton, MasterPopupCard, MasterPopupNote, MasterFormGrid, MasterField, MasterInput, MasterAutoInput,
  MasterTextarea, MasterSelectField, MasterStages, MasterPrevSummary, MasterPrevStage, MasterPrevGroup, MasterPrevCell,
  MkSr, MkCode, MkEntity, MkClip, MkLine, MkTag, MkPill, MkSwitch, MkActions, MkAction,
  type MasterColumn, type MasterStageItem,
} from '../../../components/master-kit';
import './clause-library.css';
import '../shared/clm-wizard.css';

const CLAUSE_TYPES_URL   = '/clm/clause-types';
const CLAUSE_LIBRARY_URL = '/clm/clause-library';

function nextSeqCode(codes: string[], prefix: string): string {
  const taken = new Set(codes);
  const re = new RegExp(`^${prefix}-(\\d+)$`);
  let maxN = 0;
  for (const c of codes) {
    const m = re.exec(c);
    if (m) { const n = parseInt(m[1], 10); if (n > maxN) maxN = n; }
  }
  let n = maxN, code: string;
  do { n++; code = `${prefix}-${String(n).padStart(3, '0')}`; } while (taken.has(code));
  return code;
}

const capitalizeFirst = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

type Creator = { creator?: { name?: string | null } | null; created_by_name?: string };
type ClType = Creator & {
  id: number; code: string; name: string; in_use?: number;
  status?: string; created_at?: string;
};
type ClLib = Creator & {
  id: number; code: string; clause_type: string; name: string; party: string; clause_status: string; content: string | null;
  status?: string; created_at?: string; has_content?: boolean; content_preview?: string | null;
};
type ClauseSave = Pick<ClLib, 'clause_type' | 'name' | 'party' | 'clause_status'> & { content?: string };
type RowStatus = 'active' | 'inactive';
const creatorOf = (r: Creator) => r.creator?.name || r.created_by_name || undefined;
const shownCode = (code: string) => code.replace(/^CLT-/i, 'CT-').replace(/^CL-/i, 'CLS-');
const storedSearch = (q: string) => q.replace(/\bCLS(?=-|\d|$)/gi, 'CL').replace(/\bCT(?=-\d|\d)/gi, 'CLT').replace(/\bCT-$/i, 'CLT-');
type Tab = 'types' | 'lib';
type FormState = { kind: 'type'; row: ClType | null } | { kind: 'lib'; row: ClLib | null } | null;

const svg = (children: ReactNode) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);
const ICON = {
  clause: svg(<><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" /><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" /><line x1="9" y1="7" x2="16" y2="7" /><line x1="9" y1="11" x2="14" y2="11" /></>),
  type: svg(<><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" /><line x1="7" y1="7" x2="7.01" y2="7" /></>),
  filePlus: <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="12" y1="12" x2="12" y2="18" /><line x1="9" y1="15" x2="15" y2="15" /></svg>,
  lines: svg(<><line x1="4" y1="6" x2="20" y2="6" /><line x1="4" y1="10" x2="20" y2="10" /><line x1="4" y1="14" x2="16" y2="14" /><line x1="4" y1="18" x2="12" y2="18" /></>),
};

const shortDate = (iso?: string) => {
  if (!iso) return undefined;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return undefined;
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
};

const htmlText = (html: string) => new DOMParser().parseFromString(html, 'text/html').body.textContent ?? '';

const previewText = (html: string | null) =>
  htmlText(String(html ?? '').slice(0, 4000).replace(/<(br|\/p|\/div|\/li|\/h[1-6])>/gi, ' ')).replace(/\s+/g, ' ').trim();

const CreatedBy = ({ name }: { name?: string }) => (
  <MkLine teal icon={MasterIcon.user()}>Created by {name ? <MkClip text={name} max={24} /> : '—'}</MkLine>
);

export default function ClmClauseLibraryPage() {
  const toast = useToast();
  const [tab, setTab] = useState<Tab>('lib');
  const [types, setTypes] = useState<ClType[]>([]);
  const [typesLoaded, setTypesLoaded] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const reload = useCallback(() => setReloadKey(k => k + 1), []);
  const [form, setForm] = useState<FormState>(null);
  const clauseCodes = useRef<string[]>([]);
  const keepClauseCodes = useCallback((codes: string[]) => { clauseCodes.current = codes; }, []);

  useEffect(() => {
    api.get<{ data: ClType[] }>(CLAUSE_TYPES_URL)
      .then(r => { setTypes(r.data.data ?? []); setTypesLoaded(true); })
      .catch(e => loadFailed(toast, 'clause types', e));
  }, [reloadKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const typeByName = useMemo(() => new Map(types.map(t => [t.name.trim().toLowerCase(), t])), [types]);
  const [counts, setCounts] = useState<Record<Tab, { base: number | null; now: number | null }>>({
    types: { base: null, now: null }, lib: { base: null, now: null },
  });
  const reportTotal = useCallback((k: Tab, total: number, searching: boolean) => {
    setCounts(c => ({ ...c, [k]: { base: searching ? c[k].base : total, now: total } }));
  }, []);
  const reportTypes = useCallback((n: number, q: boolean) => reportTotal('types', n, q), [reportTotal]);
  const reportLib = useCallback((n: number, q: boolean) => reportTotal('lib', n, q), [reportTotal]);
  const countFor = (k: Tab) => (k === tab ? counts[k].now : counts[k].base) ?? (k === 'types' && typesLoaded ? types.length : null);

  const [statusNow, setStatusNow] = useState<Record<string, RowStatus>>({});
  const [statusBusy, setStatusBusy] = useState<string | null>(null);
  const statusOf = (kind: 'type' | 'lib', r: { id: number; status?: string }): RowStatus =>
    statusNow[`${kind}:${r.id}`] ?? ((r.status ?? 'active').toLowerCase() === 'inactive' ? 'inactive' : 'active');
  const toggleStatus = async (kind: 'type' | 'lib', r: { id: number; code: string; status?: string }) => {
    const key = `${kind}:${r.id}`;
    if (statusBusy) return;
    const next: RowStatus = statusOf(kind, r) === 'active' ? 'inactive' : 'active';
    const noun = kind === 'type' ? 'Clause type' : 'Clause';
    setStatusBusy(key);
    try {
      await api.put(`${kind === 'type' ? CLAUSE_TYPES_URL : CLAUSE_LIBRARY_URL}/${r.id}`, { status: next });
      setStatusNow(m => ({ ...m, [key]: next }));
      toast.success(`${noun} ${shownCode(r.code)} ${next === 'active' ? 'activated' : 'deactivated'}`);
      reload();
    } catch (e: any) {
      toast.error(`Could not ${next === 'active' ? 'activate' : 'deactivate'} ${shownCode(r.code)}`, e?.response?.data?.message ?? 'Please try again.');
    } finally {
      setStatusBusy(null);
    }
  };

  const writeType = async (name: string, id?: number) => {
    try {
      if (id) await api.put(`${CLAUSE_TYPES_URL}/${id}`, { name });
      else    await api.post(CLAUSE_TYPES_URL, { name });
      toast.success(id ? 'Clause type updated' : 'Clause type created', name);
      reload();
    } catch (e: any) {
      const inlineMsg = e?.response?.data?.errors?.name?.[0] ?? e?.response?.data?.message;
      if (!inlineMsg) toast.error('Save failed', 'Could not save the clause type');
      throw e;
    }
  };

  const saveType = async (name: string, id?: number) => {
    await writeType(name, id);
    setForm(null);
    if (!id) setTab('types');
  };

  const saveClause = async (f: ClauseSave, id?: number) => {
    try {
      if (id) await api.put(`${CLAUSE_LIBRARY_URL}/${id}`, f);
      else    await api.post(CLAUSE_LIBRARY_URL, f);
      toast.success(id ? 'Clause updated' : 'Clause created', f.name);
      setForm(null);
      if (!id) setTab('lib');
      reload();
    } catch (e: any) {
      const status = e?.response?.status;
      if (status !== 409 && status !== 422) toast.error('Save failed', e?.response?.data?.message ?? 'Could not save');
      throw e;
    }
  };

  const tabs = (
    <MasterTabs<Tab>
      ariaLabel="Clause Library"
      value={tab}
      onChange={setTab}
      tabs={[
        { key: 'types', label: 'Clause Types', icon: ICON.type, count: countFor('types') },
        { key: 'lib', label: 'Clause Library', icon: ICON.clause, count: countFor('lib') },
      ]}
    />
  );

  const typeColumns = (start: number): MasterColumn<ClType>[] => [
    { key: 'sr', label: 'Sr. No', width: 64, render: (_, i) => <MkSr n={start + i + 1} /> },
    { key: 'code', label: 'Clause Type ID', width: 140, render: r => <MkCode code={shownCode(r.code)} date={shortDate(r.created_at)} /> },
    {
      key: 'type', label: 'Clause Type', width: 850, align: 'left', indent: true,
      render: r => (
        <MkEntity size="lg" icon={ICON.type} title={r.name} maxChars={60}
          extra={<MkPill tone="cyan" dot>{plural(r.in_use ?? 0, 'clause')}</MkPill>}>
          <CreatedBy name={creatorOf(r)} />
        </MkEntity>
      ),
    },
    {
      key: 'act', label: 'Action', width: 126,
      render: r => {
        const used = (r.in_use ?? 0) > 0;
        return (
          <MkActions>
            <MkAction
              icon={MasterIcon.edit(null)}
              label={used ? `Used by ${plural(r.in_use ?? 0, 'clause')} — can't edit` : 'Edit Clause Type'}
              onClick={() => used
                ? toast.warning('Clause type in use', `Used by ${plural(r.in_use ?? 0, 'clause')} in the Clause Library. Remove or reassign them first.`)
                : setForm({ kind: 'type', row: r })}
            />
            <MkSwitch on={statusOf('type', r) === 'active'} label={statusOf('type', r) === 'active' ? 'Active' : 'Inactive'}
              busy={statusBusy === `type:${r.id}`} onClick={() => toggleStatus('type', r)} />
          </MkActions>
        );
      },
    },
  ];

  const clauseColumns = (start: number): MasterColumn<ClLib>[] => [
    { key: 'sr', label: 'Sr. No', width: 64, render: (_, i) => <MkSr n={start + i + 1} /> },
    { key: 'code', label: 'Clause ID', width: 116, render: r => <MkCode code={shownCode(r.code)} date={shortDate(r.created_at)} /> },
    {
      key: 'name', label: 'Clause Name', width: 290, align: 'left', indent: true,
      render: r => (
        <MkEntity size="lg" icon={ICON.clause} title={r.name || 'Untitled clause'} maxChars={32}>
          <CreatedBy name={creatorOf(r)} />
        </MkEntity>
      ),
    },
    {
      key: 'type', label: 'Clause Type', width: 250, align: 'left', indent: true,
      render: r => {
        const t = typeByName.get(r.clause_type.trim().toLowerCase());
        return (
          <MkEntity size="lg" icon={ICON.type} title={r.clause_type} maxChars={22} extra={t && <MkTag>{shownCode(t.code)}</MkTag>}>
            <MkLine icon={ICON.clause}>{plural(t?.in_use ?? 0, 'clause')} in this type</MkLine>
          </MkEntity>
        );
      },
    },
    {
      key: 'content', label: 'Clause Content', width: 380, align: 'left',
      render: r => {
        const text = previewText(r.content ?? r.content_preview ?? null);
        return text
          ? <Tooltip label={text.length > 600 ? `${text.slice(0, 600)}…` : text}><div className="cll-preview">{text}</div></Tooltip>
          : <span className="cll-none">{r.has_content ? 'Content saved' : 'No content yet'}</span>;
      },
    },
    {
      key: 'act', label: 'Action', width: 148,
      render: r => (
        <MkActions>
          <MkAction icon={MasterIcon.edit(null)} label="Edit Clause" onClick={() => setForm({ kind: 'lib', row: r })} />
          <MkSwitch on={statusOf('lib', r) === 'active'} label={statusOf('lib', r) === 'active' ? 'Active' : 'Inactive'}
            busy={statusBusy === `lib:${r.id}`} onClick={() => toggleStatus('lib', r)} />
        </MkActions>
      ),
    },
  ];

  return (
    <MasterPage>
      <MasterHeader
        icon={ICON.clause}
        title="Clause Library"
        subtitle="Store reusable legal clauses with versions to draft agreements faster and consistently."
        actions={<>
          <MasterBackButton />
          <MasterHeaderButton onClick={() => setForm({ kind: 'type', row: null })}>{ICON.filePlus}Add Clause Type</MasterHeaderButton>
          <MasterHeaderButton onClick={() => setForm({ kind: 'lib', row: null })}>{MasterIcon.plus(13, 2.8)}Add Clauses</MasterHeaderButton>
        </>}
      />

      {tab === 'types' ? (
        <ClausePane<ClType>
          key="types"
          endpoint={CLAUSE_TYPES_URL}
          reloadKey={reloadKey}
          tabs={tabs}
          columns={typeColumns}
          isOff={r => statusOf('type', r) === 'inactive'}
          searchName="clause-type-search"
          placeholder="Search by clause type ID or clause type..."
          unit={['clause type', 'clause types']}
          emptyIcon={ICON.type}
          addLabel="Add Clause Type"
          onAdd={() => setForm({ kind: 'type', row: null })}
          onTotal={reportTypes}
        />
      ) : (
        <ClausePane<ClLib>
          key="lib"
          endpoint={CLAUSE_LIBRARY_URL}
          reloadKey={reloadKey}
          tabs={tabs}
          columns={clauseColumns}
          isOff={r => statusOf('lib', r) === 'inactive'}
          searchName="clause-library-search"
          placeholder="Search by clause ID, clause name, clause type or content..."
          unit={['clause', 'clauses']}
          emptyIcon={ICON.clause}
          addLabel="Add Clauses"
          onAdd={() => setForm({ kind: 'lib', row: null })}
          onFirstPage={keepClauseCodes}
          onTotal={reportLib}
        />
      )}

      {form?.kind === 'type' && (
        <ClauseTypeModal
          existing={form.row}
          code={shownCode(form.row?.code ?? nextSeqCode(types.map(t => t.code), 'CLT'))}
          types={types}
          onClose={() => setForm(null)}
          onSave={name => saveType(name, form.row?.id)}
        />
      )}
      {form?.kind === 'lib' && (
        <ClauseLibModal
          existing={form.row}
          types={types}
          nextCode={shownCode(nextSeqCode(clauseCodes.current, 'CL'))}
          onCreateType={name => writeType(name)}
          onClose={() => setForm(null)}
          onSave={f => saveClause(f, form.row?.id)}
        />
      )}
    </MasterPage>
  );
}

function ClausePane<R extends { id: number; code: string }>({
  endpoint, reloadKey, tabs, columns, isOff, searchName, placeholder, unit, emptyIcon, addLabel, onAdd, onFirstPage, onTotal,
}: {
  endpoint: string;
  reloadKey: number;
  tabs: ReactNode;
  columns: (start: number) => MasterColumn<R>[];
  isOff: (row: R) => boolean;
  searchName: string;
  placeholder: string;
  unit: [string, string];
  emptyIcon: ReactNode;
  addLabel: string;
  onAdd: () => void;
  onFirstPage?: (codes: string[]) => void;
  onTotal?: (total: number, searching: boolean) => void;
}) {
  const { rows, total, booted, replacing, search, setSearch, page, setPage, rpp, setRpp } = usePagedList<R>(endpoint, reloadKey);
  const [box, setBox] = useState(search);

  useEffect(() => {
    if (page === 1 && rows.length) onFirstPage?.(rows.map(r => r.code));
  }, [page, rows, onFirstPage]);

  useEffect(() => {
    if (booted && !replacing) onTotal?.(total, !!search);
  }, [booted, replacing, total, search, onTotal]);

  const start = (page - 1) * rpp;
  const cols = columns(start);
  const shimmer = !booted || replacing;
  const shimCols: MasterColumn<number>[] = cols.map(({ key, label, width, align, indent }) => ({
    key, label, width, align, indent,
    render: () => <Shimmer width={align === 'left' ? '80%' : '60%'} height={12} className="cll-shim" />,
  }));

  return (
    <MasterPanel>
      <MasterToolbar tabs={tabs}>
        <MasterSearch name={searchName} value={box} onSearch={v => { setBox(v); setSearch(storedSearch(v)); }} placeholder={placeholder} />
      </MasterToolbar>

      <MasterScrollArea>
        {shimmer ? (
          <MasterTable columns={shimCols} rows={Array.from({ length: rpp }, (_, i) => i)} rowKey={i => i} className="cll-tbl is-shim" empty="" />
        ) : rows.length === 0 ? (
          <MasterListEmpty icon={emptyIcon} title={search ? `No ${unit[1]} match` : `No ${unit[1]} yet`}>
            {search
              ? 'Try a different search.'
              : <>Use <MasterListEmptyAction onClick={onAdd}>{addLabel}</MasterListEmptyAction> to create the first one.</>}
          </MasterListEmpty>
        ) : (
          <MasterTable columns={cols} rows={rows} rowKey={r => r.id} rowClassName={r => (isOff(r) ? 'is-off' : undefined)} className="cll-tbl" empty="" />
        )}
      </MasterScrollArea>

      <TableFooter
        unit={total === 1 ? unit[0] : unit[1]}
        total={total}
        page={page}
        pageSize={rpp}
        onPage={setPage}
        onPageSize={n => { setRpp(n); setPage(1); }}
        loading={!booted}
      />
    </MasterPanel>
  );
}

const CLAUSE_MAX = 150000;
const CLAUSE_NEAR = 135000;
const CLAUSE_HTML_MAX = 262144;
const CLAUSE_PLACEHOLDER = 'e.g.\n1. Each party shall keep confidential all information received from the other party…\n2. This obligation shall survive termination for a period of three (3) years…\n3. The receiving party may disclose information if required by law…';

const CLAUSE_KEEP_PLACEHOLDER = 'Leave this empty to keep the saved clause text.\nType the full clause here only to replace it.';

const WIZARD_STEPS: MasterStageItem[] = [
  { title: 'Clause Details', sub: 'Clause ID, clause type & clause name', icon: ICON.clause },
  { title: 'Clause Content', sub: 'Full clause text — up to 1,50,000 characters', icon: ICON.lines },
];

const inr = (n: number) => n.toLocaleString('en-IN');

const htmlToText = (html: string | null) => (html
  ? htmlText(html.replace(/\r?\n/g, '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|h[1-6]|blockquote)>/gi, '\n'))
    .replace(/\u00a0/g, ' ').replace(/\n+$/, '')
  : '');

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const textToHtml = (text: string) => text.split('\n').map(l => (l.trim() ? `<p>${escapeHtml(l)}</p>` : '<p><br></p>')).join('');

type ClauseErrors = { type?: string; name?: string; content?: string };

function ClauseLibModal({ existing, types, nextCode, onCreateType, onClose, onSave }: {
  existing: ClLib | null;
  types: ClType[];
  nextCode: string;
  onCreateType: (name: string) => Promise<void>;
  onClose: () => void;
  onSave: (f: ClauseSave) => Promise<void>;
}) {
  const toast = useToast();
  const initialText = useMemo(() => htmlToText(existing?.content ?? null), [existing]);
  const textUnloaded = !!existing && existing.content == null;
  const [step, setStep] = useState<1 | 2>(1);
  const [type, setType] = useState(existing?.clause_type ?? '');
  const [name, setName] = useState(existing?.name ?? '');
  const [text, setText] = useState(initialText);
  const [errors, setErrors] = useState<ClauseErrors>({});
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);
  const [typeAdd, setTypeAdd] = useState(false);
  const [prevOpen, setPrevOpen] = useState(true);
  const code = shownCode(existing?.code ?? nextCode);

  const typeOptions = useMemo(() => {
    const active = types.filter(t => (t.status ?? 'active').toLowerCase() !== 'inactive');
    const opts = active.map(t => ({ value: t.name, label: t.name }));
    if (type && !active.some(t => t.name === type)) opts.push({ value: type, label: type });
    return opts;
  }, [types, type]);

  const words = useMemo(() => (text.trim() ? text.trim().split(/\s+/).length : 0), [text]);

  const clear = (k: keyof ClauseErrors) => setErrors(p => (p[k] ? { ...p, [k]: undefined } : p));

  const goNext = async () => {
    if (checking) return;
    const next: ClauseErrors = {
      type: type ? undefined : 'Select a clause type',
      name: name.trim() ? undefined : 'Enter a clause name',
    };
    setErrors(next);
    if (next.type || next.name) return;
    const key = name.trim().replace(/\s+/g, ' ').toLowerCase();
    if (existing && key === existing.name.trim().toLowerCase()) { setStep(2); return; }
    setChecking(true);
    try {
      const { data } = await api.get<{ data?: { id: number; name: string }[] }>(CLAUSE_LIBRARY_URL, { params: { q: name.trim(), per_page: 50 } });
      const taken = (data.data ?? []).some(r => r.id !== existing?.id && r.name.trim().toLowerCase() === key);
      if (taken) { setErrors({ name: 'A clause with this name already exists.' }); return; }
      setStep(2);
    } catch {
      setStep(2);
    } finally {
      setChecking(false);
    }
  };

  const submit = async () => {
    if (!text.trim() && !textUnloaded) { setErrors({ content: 'Enter the clause content' }); return; }
    const cleanName = name.trim().replace(/\s+/g, ' ');
    const textChanged = textUnloaded ? !!text.trim() : text !== initialText;
    if (textChanged && textToHtml(text).length > CLAUSE_HTML_MAX) {
      setErrors({ content: 'The clause is too long once saved with its line breaks. Shorten it or join some short lines.' });
      return;
    }
    if (existing && !textChanged && cleanName === existing.name && type === existing.clause_type) {
      toast.info('Nothing changed', 'Update a field to save the clause');
      return;
    }
    setSaving(true);
    try {
      await onSave({
        clause_type: type,
        name: cleanName,
        party: existing?.party ?? '',
        clause_status: existing?.clause_status ?? 'Active',
        ...(existing && !textChanged ? {} : { content: textToHtml(text) }),
      });
    } catch (e: any) {
      const apiErrors = e?.response?.data?.errors ?? {};
      const dupName = e?.response?.status === 409 ? e.response.data?.message : undefined;
      const next: ClauseErrors = { type: apiErrors.clause_type?.[0], name: apiErrors.name?.[0] ?? dupName, content: apiErrors.content?.[0] };
      setErrors(next);
      if (next.type || next.name) setStep(1);
    } finally {
      setSaving(false);
    }
  };

  const status = !existing ? 'New Clause' : (existing.status ?? 'active').toLowerCase() === 'inactive' ? 'Inactive' : 'Active';

  return (
    <>
      <MasterPopup size="form" width={1180} icon={ICON.clause} className="cll-wiz"
        title={existing ? `Edit Clause · ${code}` : 'Add Clause'}
        sub={step === 1 ? 'Step 1 of 2 · Clause ID, clause type & clause name' : 'Step 2 of 2 · Write the clause content'}
        busy={saving}
        onClose={onClose}
        footerStart={<MasterPopupNote icon={MasterIcon.info()}>{step === 1 ? 'Clause ID is generated automatically' : 'Up to 1,50,000 characters · line breaks are kept'}</MasterPopupNote>}
        footer={step === 1 ? (
          <>
            <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
            <MasterPopupButton primary busy={checking} onClick={() => void goNext()}>Save &amp; Next{MasterIcon.chevronRight()}</MasterPopupButton>
          </>
        ) : (
          <>
            <MasterPopupButton onClick={() => setStep(1)}>{MasterIcon.chevronLeft()}Previous</MasterPopupButton>
            <MasterPopupButton primary busy={saving} onClick={() => void submit()}>{MasterIcon.check()}{existing ? 'Update Clause' : 'Submit Clause'}</MasterPopupButton>
          </>
        )}>
        <MasterStages className="clm-stages" steps={WIZARD_STEPS} current={step} reached={existing ? 2 : step} onGoto={n => (n === 1 ? setStep(1) : void goNext())} />

        {step === 1 ? (
          <MasterPopupCard icon={ICON.clause} title="Clause Details" sub="Clause ID is generated automatically — pick the clause type and name the clause">
            <MasterFormGrid cols={3}>
              <MasterField label="Clause ID">
                <MasterAutoInput value={code} label="Clause ID" />
              </MasterField>
              <MasterField label="Clause Type" error={errors.type} onAdd={() => setTypeAdd(true)} addTitle="Add new clause type">
                <MasterSelectField value={type} invalid={!!errors.type} placeholder="Select clause type" options={typeOptions}
                  searchable={typeOptions.length > 7} fitWidth
                  onChange={v => { setType(v); clear('type'); }} />
              </MasterField>
              <MasterField label="Clause Name" error={errors.name}>
                <MasterInput autoFocus={!existing} maxLength={255} value={name} placeholder="e.g. Mutual Confidentiality — 3 Years"
                  onChange={e => { setName(capitalizeFirst(e.target.value)); clear('name'); }}
                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void goNext(); } }} />
              </MasterField>
            </MasterFormGrid>
          </MasterPopupCard>
        ) : (
          <>
            <MasterPrevSummary open={prevOpen} onToggle={() => setPrevOpen(o => !o)} done={1}>
              <MasterPrevStage num={1} title="Clause Details">
                <MasterPrevGroup title="Clause Details">
                  <MasterPrevCell label="Clause ID" value={code} />
                  <MasterPrevCell label="Clause Type" value={type} />
                  <MasterPrevCell label="Clause Name" value={name.trim()} />
                  <MasterPrevCell label="Clause Status" value={status} />
                </MasterPrevGroup>
              </MasterPrevStage>
            </MasterPrevSummary>

            <MasterPopupCard icon={ICON.lines} title="Clause Content" invalid={!!errors.content}
              sub="Paste or type the complete clause — numbering and line breaks are kept as entered"
              actions={<>
                <MkPill tone="cyan" dot>{inr(words)} {words === 1 ? 'word' : 'words'}</MkPill>
                <MkPill tone={text.length > CLAUSE_NEAR ? 'amber' : 'cyan'} dot>{inr(text.length)} / {inr(CLAUSE_MAX)} characters</MkPill>
              </>}>
              <MasterField label="" error={errors.content}>
                <MasterTextarea className="cll-ta" aria-label="Clause content" autoFocus maxLength={CLAUSE_MAX} spellCheck
                  value={text} placeholder={textUnloaded ? CLAUSE_KEEP_PLACEHOLDER : CLAUSE_PLACEHOLDER}
                  onChange={e => { setText(e.target.value); clear('content'); }} />
              </MasterField>
            </MasterPopupCard>
          </>
        )}
      </MasterPopup>

      {typeAdd && (
        <ClauseTypeModal
          existing={null}
          code={shownCode(nextSeqCode(types.map(t => t.code), 'CLT'))}
          types={types}
          onClose={() => setTypeAdd(false)}
          onSave={async newName => {
            await onCreateType(newName);
            setType(newName);
            clear('type');
            setTypeAdd(false);
          }}
        />
      )}
    </>
  );
}

function ClauseTypeModal({ existing, code, types, onClose, onSave }: {
  existing: ClType | null;
  code: string;
  types: ClType[];
  onClose: () => void;
  onSave: (name: string) => Promise<void>;
}) {
  const [name, setName] = useState(existing?.name ?? '');
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);

  const save = async () => {
    const value = name.trim().replace(/\s+/g, ' ');
    if (!value) { setErr('Enter a clause type'); return; }
    const key = value.toLowerCase();
    if (types.some(t => t.id !== existing?.id && t.name.trim().toLowerCase() === key)) {
      setErr('This clause type already exists');
      return;
    }
    setSaving(true);
    try {
      await onSave(value);
    } catch (e: any) {
      const apiErr = e?.response?.data?.errors?.name?.[0] ?? e?.response?.data?.message;
      if (apiErr) setErr(apiErr);
    } finally {
      setSaving(false);
    }
  };

  return (
    <MasterPopup
      size="form"
      width={760}
      icon={ICON.type}
      title={existing ? `Edit Clause Type · ${code}` : 'Add Clause Type'}
      sub={existing ? 'Update the clause type name' : 'Define a clause type used to group reusable legal clauses'}
      busy={saving}
      onClose={onClose}
      footerStart={<MasterPopupNote icon={MasterIcon.info()}>Fields marked AUTO are generated and locked</MasterPopupNote>}
      footer={<>
        <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
        <MasterPopupButton primary busy={saving} onClick={() => void save()}>
          {MasterIcon.check()}{existing ? 'Update Clause Type' : 'Save Clause Type'}
        </MasterPopupButton>
      </>}
    >
      <MasterPopupCard icon={ICON.type} title="Clause Type Details" sub="ID is generated automatically — name the clause type">
        <MasterFormGrid cols={2}>
          <MasterField label="Clause Type ID">
            <MasterAutoInput value={code} label="Clause Type ID" />
          </MasterField>
          <MasterField label="Clause Type" required error={err}>
            <MasterInput
              autoFocus={!existing}
              maxLength={100}
              value={name}
              placeholder="e.g. Confidentiality, Indemnity, Force Majeure"
              onChange={e => { setName(capitalizeFirst(e.target.value)); setErr(''); }}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void save(); } }}
            />
          </MasterField>
        </MasterFormGrid>
      </MasterPopupCard>
    </MasterPopup>
  );
}
