import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import api from '../../../api';
import { useToast } from '../../../contexts/ToastContext';
import { saveApiBlob } from '../../../utils/downloadFile';
import { Shimmer } from '../../../components/ui/Shimmer';
import Tooltip from '../../../components/ui/Tooltip';
import {
  MasterIcon, MasterPopup, MasterPopupButton, MasterPopupNote, MasterPopupCard, MasterPopupTableBox, MasterTable, MasterFormGrid, MasterStagesSkeleton,
  MkSr, MkEntity, MkLine, MkClip, MkTag, MkPill, MkBadge, MkSubLines, MkSubLine,
  type MasterColumn,
} from '../../../components/master-kit';
import { plural } from '../shared/clmShared';
import { CLM_ICON as ICON, ByLine, countOf, splitList } from '../shared/clmMasterList';
import { PARTY_HINTS, PARTY_LABELS, PARTY_SUPPLIER_GROUPS, PARTY_TITLES } from './tradeDocParty';
import '../shared/clm-wizard.css';
import './trade-doc-wizard.css';
import './clm-library.css';

export type ClmLibScope = 'domestic' | 'international';
export const SCOPE_WORD: Record<ClmLibScope, string> = { domestic: 'Domestic', international: 'International' };
export type ClmLibMeta = { scope_counts?: Partial<Record<ClmLibScope, number>> };
export type ClmLibSeg = { id: number; code: string; name: string; regulatory_status: 'highly' | 'less'; buyer_consignee?: 'allowed' | 'not_allowed'; rule_types?: string[] };
export type ClmDlKind = 'pdf' | 'docx';

export const CLM_LIB_LIST = { view: 'list' } as const;

export type DraftKey = 'trade' | 'agreement';
export type DraftLabels = { noun: string; word: string; area: string; typeLabel: string };
export const DRAFT_LABELS: Record<DraftKey, DraftLabels> = {
  trade: { noun: 'Trade Document', word: 'Document', area: 'Trade Documents', typeLabel: 'Trade Document Type' },
  agreement: { noun: 'Agreement', word: 'Agreement', area: 'Agreements', typeLabel: 'Agreement Type' },
};

const SUPPLIER_TYPES = PARTY_SUPPLIER_GROUPS.reduce((n, g) => n + g.items.length, 0);
const DL_MENU_H = 150;
const DL_ITEMS = [
  { kind: 'pdf', label: 'PDF Document', sub: 'Print-ready .pdf · A4', icon: ICON.pdf },
  { kind: 'docx', label: 'Word Document', sub: 'Editable .docx for MS Word', icon: ICON.word },
] as const;

const isSupplier = (v: string) => /^supplier/i.test(v);
const keyOf = (v?: string | null) => (v ?? '').trim().toLowerCase();

export function useClmSegments() {
  const [segments, setSegments] = useState<ClmLibSeg[]>([]);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    api.get<{ data: ClmLibSeg[] }>('/clm/segments', { params: { lite: 1 }, signal: ctrl.signal })
      .then(r => setSegments(r.data.data ?? []))
      .catch(() => {});
    return () => ctrl.abort();
  }, [tick]);
  const segByName = useMemo(() => new Map(segments.map(s => [keyOf(s.name), s])), [segments]);
  const reloadSegments = useCallback(() => setTick(t => t + 1), []);
  return { segments, segByName, reloadSegments };
}

export function useByName<T extends { name: string }>(rows: T[]) {
  return useMemo(() => {
    const map = new Map(rows.map(r => [keyOf(r.name), r]));
    return (name?: string | null) => (name ? map.get(keyOf(name)) : undefined);
  }, [rows]);
}

export const ClmLibTitleCell = ({ title, used, by }: { title: string; used: boolean; by?: string }) => (
  <div className="cdl-ent">
    <MkEntity size="lg" icon={ICON.type} title={title} fit
      extra={<MkPill tone={used ? 'green' : 'amber'} dot>{used ? 'Used' : 'Draft'}</MkPill>}>
      <ByLine verb="Drafted" name={by} />
    </MkEntity>
  </div>
);

export const ClmLibTypeCell = ({ name, code, count }: { name?: string | null; code?: string; count: number }) => (
  <div className="cdl-ent">
    <MkEntity size="lg" icon={ICON.type} title={name || '—'} fit extra={code && <MkTag>{code}</MkTag>}>
      <MkLine teal icon={ICON.type}>{plural(count, 'record')} of this type</MkLine>
    </MkEntity>
  </div>
);

export function ClmLibSegmentCell({ segment, regulatory, segByName }: {
  segment?: string | null;
  regulatory?: 'highly' | 'less';
  segByName: Map<string, ClmLibSeg>;
}) {
  const list = splitList(segment);
  if (!list.length && !regulatory) return <span className="clp-none">—</span>;
  const seg = list[0] ? segByName.get(keyOf(list[0])) : undefined;
  const high = (seg?.regulatory_status ?? regulatory) === 'highly';
  return (
    <div className="cdl-seg tnc-kit">
      <MkEntity size="lg" icon={<>{ICON.seg}<i className={`tnc-ibadge ${high ? 'is-red' : 'is-green'}`} /></>}
        title={list[0] ?? 'All segments'} fit
        extra={<>
          {seg?.code && <span className="tnc-chip">{seg.code}</span>}
          {list.length > 1 && <Tooltip label={list.slice(1).join(', ')}><span className="tnc-more">+{list.length - 1}</span></Tooltip>}
        </>}>
        <MkSubLines>{[
          <MkSubLine icon={ICON.shield}>{high ? 'High Regulatory' : 'Low Regulatory'}</MkSubLine>,
          seg?.buyer_consignee ? <MkSubLine icon={ICON.user}>C≠C {seg.buyer_consignee === 'allowed' ? 'Allowed' : 'Not Allowed'}</MkSubLine> : null,
        ]}</MkSubLines>
      </MkEntity>
    </div>
  );
}

export function ClmLibPartyCell({ party, onMore }: { party?: string | null; onMore: () => void }) {
  const tokens = splitList(party);
  if (!tokens.length) return <span className="clp-none">—</span>;
  const supplier = tokens.some(isSupplier);
  const customers = tokens.filter(t => !isSupplier(t));
  const both = !supplier && customers.length > 1;
  const labels = supplier ? tokens.filter(isSupplier).map(v => PARTY_LABELS[v] ?? v)
    : both ? ['Customer & Consignee'] : customers.map(v => PARTY_LABELS[v] ?? v);
  const tag = supplier
    ? labels.length >= SUPPLIER_TYPES ? `All ${SUPPLIER_TYPES} categories` : countOf(labels.length, 'category', 'categories')
    : both ? 'Both parties' : 'Single party';
  const icon = supplier ? ICON.truck : both ? ICON.users : customers[0] === 'Consignee' ? ICON.home : ICON.user;
  return (
    <MkEntity size="lg" icon={icon} title={supplier ? 'Supplier Side' : 'Customer Side'} maxChars={20} extra={<MkTag>{tag}</MkTag>}>
      <MkLine teal icon={icon}>
        <MkClip text={labels.slice(0, 2).join(' · ')} max={30} />
        {labels.length > 2 && <MkBadge title={`View all ${labels.length} applicable parties`} onClick={onMore}>+{labels.length - 2}</MkBadge>}
      </MkLine>
    </MkEntity>
  );
}

const partyColumns = (sup: boolean): MasterColumn<string>[] => [
  { key: 'sr', label: 'Sr. No', width: 70, render: (_v, i) => <MkSr n={i + 1} /> },
  { key: 'party', label: sup ? 'Supplier Category' : 'Party', width: 300, grow: true, align: 'left', indent: true,
    render: v => (
      <MkEntity icon={isSupplier(v) ? ICON.truck : v === 'Consignee' ? ICON.home : ICON.user} title={PARTY_TITLES[v] ?? PARTY_LABELS[v] ?? v} fit>
        {PARTY_HINTS[v] && <MkLine><MkClip text={PARTY_HINTS[v]} max={44} /></MkLine>}
      </MkEntity>
    ) },
  { key: 'side', label: 'Side', width: 140,
    render: v => <MkPill tone="cyan" dot>{isSupplier(v) ? 'Supplier' : 'Customer'} side</MkPill> },
];

function ClmHeadSub({ name, count }: { name: string; count: string }) {
  const ref = useRef<HTMLElement | null>(null);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => setCut(el.scrollWidth > el.clientWidth + 1);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [name]);
  return (
    <span className="cdl-hsub">
      <Tooltip label={name} disabled={!cut}><span ref={ref} className="cdl-hsub__n">{name}</span></Tooltip>
      <span className="cdl-hsub__c">— {count}</span>
    </span>
  );
}

export function ClmLibPartyPopup({ code, title, party, editLabel, onClose }: {
  code: string; title: string; party?: string | null; editLabel: string; onClose: () => void;
}) {
  const tokens = splitList(party);
  const sup = tokens.some(isSupplier);
  return (
    <MasterPopup width={680} icon={ICON.users} className="cdl-pp"
      title={`Applicable Parties · ${code}`}
      sub={<ClmHeadSub name={title} count={sup ? countOf(tokens.length, 'supplier category', 'supplier categories') : countOf(tokens.length, 'party', 'parties')} />}
      onClose={onClose}
      footerStart={<MasterPopupNote icon={MasterIcon.info()}>Read-only · change from {editLabel}</MasterPopupNote>}
      footer={<MasterPopupButton primary onClick={onClose}>Close</MasterPopupButton>}>
      <MasterPopupCard icon={sup ? ICON.truck : ICON.users} title={sup ? 'Supplier Categories' : 'Customer Side Parties'} count={tokens.length}>
        <MasterPopupTableBox>
          <MasterTable columns={partyColumns(sup)} rows={tokens} rowKey={v => v} maxRows={5} empty="No applicable parties" />
        </MasterPopupTableBox>
      </MasterPopupCard>
    </MasterPopup>
  );
}

export function useClmDownload<R extends { id: number }>({ heading, url, fileName }: {
  heading: string;
  url: (id: number, kind: ClmDlKind) => string;
  fileName: (row: R, kind: ClmDlKind) => string;
}) {
  const toast = useToast();
  const [menu, setMenu] = useState<{ row: R; top?: number; bottom?: number; right: number } | null>(null);
  const [busy, setBusy] = useState<{ id: number; kind: ClmDlKind } | null>(null);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    document.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
      document.removeEventListener('keydown', onKey);
    };
  }, [menu]);

  const open = (row: R) => {
    const b = (document.activeElement as HTMLElement | null)?.getBoundingClientRect();
    if (!b) return;
    const right = Math.max(8, window.innerWidth - b.right);
    setMenu(window.innerHeight - b.bottom < DL_MENU_H + 14
      ? { row, bottom: window.innerHeight - b.top + 6, right }
      : { row, top: b.bottom + 6, right });
  };

  const download = async (row: R, kind: ClmDlKind) => {
    if (busy) return;
    setBusy({ id: row.id, kind });
    try {
      const resp = await api.get(url(row.id, kind), { responseType: 'blob' });
      await saveApiBlob(resp.data as Blob, fileName(row, kind), kind);
    } catch (e: any) {
      let msg = typeof e?.message === 'string' && !e?.response ? e.message : 'Please try again.';
      const blob = e?.response?.data;
      if (blob instanceof Blob) { try { const j = JSON.parse(await blob.text()); if (j?.message) msg = j.message; } catch { /* keep msg */ } }
      toast.error('Download failed', msg);
    } finally {
      setBusy(null);
    }
  };

  const node = busy ? createPortal(<div className="cdl-dl-lock" aria-hidden="true" />, document.body) : menu && createPortal(
    <>
      <div className="cdl-dl-backdrop" onClick={() => setMenu(null)} />
      <div className="cdl-dl-menu" style={{ top: menu.top, bottom: menu.bottom, right: menu.right }} role="menu">
        <div className="cdl-dl-menu__hd">{heading}</div>
        {DL_ITEMS.map(it => (
          <button key={it.kind} type="button" role="menuitem" className="cdl-dl-item"
            onClick={() => { const row = menu.row; setMenu(null); void download(row, it.kind); }}>
            <span className={`cdl-dl-item__ic is-${it.kind}`}>{it.icon}</span>
            <span className="cdl-dl-item__t"><b>{it.label}</b><small>{it.sub}</small></span>
          </button>
        ))}
      </div>
    </>,
    document.body,
  );

  return { busyId: busy?.id ?? null, open, node };
}

export function ClmDraftSkeleton({ kind, code, onClose }: { kind: DraftKey; code: string | null; onClose: () => void }) {
  const l = DRAFT_LABELS[kind];
  const field = (key: number, className?: string) => (
    <div key={key} className={className ? `cdl-sk__f ${className}` : 'cdl-sk__f'}><Shimmer width={key % 2 ? '35%' : '45%'} height={10} /><Shimmer height={42} radius={12} /></div>
  );
  const line = (w1: number | string, w2: number | string) => (
    <div className="cdl-sk__f cdl-sk__grow"><Shimmer width={w1} height={11} /><Shimmer width={w2} height={9} /></div>
  );
  const card = (key: number, kind: 'c' | 's') => (
    <div key={key} className={`tdwz-card tdwz-card--${kind} cdl-sk__card`}><Shimmer width={32} height={32} radius={10} />{line('60%', '80%')}</div>
  );
  const section = (cards: number, kind: 'c' | 's', grid: string) => (
    <section className="tdwz-sec">
      <header className="tdwz-sec__hd"><Shimmer width={32} height={32} radius={10} />{line(110, 260)}</header>
      <div className={grid}>{Array.from({ length: cards }, (_, i) => card(i, kind))}</div>
    </section>
  );
  return (
    <MasterPopup size="form" width={1240} icon={ICON.lib} className="tdwz"
      title={code ? `Edit ${l.noun} · ${code}` : `Draft New ${l.noun}`}
      sub={`Step 1 of 2 · ${l.word} details & applicable parties`}
      onClose={onClose}
      footerStart={<Shimmer width={260} height={30} radius={999} />}
      footer={<>
        <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
        <MasterPopupButton primary disabled>{MasterIcon.save()}Save &amp; Next{MasterIcon.chevronRight()}</MasterPopupButton>
      </>}>
      <MasterStagesSkeleton className="clm-stages" />
      <div className="cdl-sk" role="status" aria-label="Opening the editor">
        <MasterPopupCard icon={ICON.doc} title={`${l.noun} Details`} subInline
          sub={`Pick the ${l.typeLabel.toLowerCase()}, document type and segment — then name the draft`}>
          <MasterFormGrid cols={3}>
            {[0, 1, 2, 3, 4, 5].map(i => field(i))}
            {field(6, 'tdwz-span3')}
          </MasterFormGrid>
        </MasterPopupCard>
        <MasterPopupCard icon={ICON.users} title="Applicable Parties" subInline
          sub="Choose either the customer side or supplier categories — not both">
          <div className="tdwz-parties">
            {section(3, 'c', 'tdwz-cust')}
            {section(10, 's', 'tdwz-sup')}
          </div>
        </MasterPopupCard>
      </div>
    </MasterPopup>
  );
}
