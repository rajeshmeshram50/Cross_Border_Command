import { useEffect, useState } from 'react';
import api from '../../../api';
import { Shimmer } from '../../../components/ui/Shimmer';
import {
  MasterPopup, MasterPopupButton, MasterPopupNote, MasterMapCard, MasterIcon,
  MkSr, MkCode, MkEntity, MkLine, MkClip, MkPill, MkDash,
  type MasterColumn,
} from '../../../components/master-kit';
import { useAuth } from '../../../contexts/AuthContext';

export type ClmAuthority = {
  id: number; code: string; name: string; status?: string; description?: string | null;
  created_by?: number | null; creator?: { id: number; name: string } | null; created_by_name?: string | null;
};

export const AUTH_ICO = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="8" r="6" /><path d="M15.48 12.89 17 22l-5-3-5 3 1.52-9.11" /></svg>;

export const splitList = (s?: string | null) => String(s ?? '').split(',').map(x => x.trim()).filter(Boolean);

export const findAuth = (list: ClmAuthority[], token: string, name?: string) => {
  const t = token.trim().toLowerCase();
  const n = (name ?? '').trim().toLowerCase();
  return list.find(a => String(a.id) === token.trim())
    ?? list.find(a => a.name.trim().toLowerCase() === t || (!!n && a.name.trim().toLowerCase() === n));
};

const fullAuths = new Map<number, ClmAuthority>();

const matchAuth = (a: ClmAuthority, q: string) =>
  [a.code, a.name, a.description].some(v => String(v ?? '').toLowerCase().includes(q));

export default function ClmAuthListPopup({ code, docName, noun, tokens, names = [], authorities, zIndex, onClose }: {
  code: string; docName: string; noun: string; tokens: string[]; names?: string[]; authorities: ClmAuthority[]; zIndex?: number; onClose: () => void;
}) {
  const { user: authUser } = useAuth();
  const creatorName = (a: ClmAuthority) => a.creator?.name || a.created_by_name
    || (a.created_by != null && authUser && a.created_by === authUser.id ? authUser.name : '');
  const base: ClmAuthority[] = tokens.map((tok, i) => findAuth(authorities, tok, names[i])
    ?? { id: -(i + 1), code: '—', name: names[i] ?? tok });
  const [loadingBy, setLoadingBy] = useState(false);
  const missingKey = base.filter(a => a.id > 0 && !creatorName(a) && !fullAuths.has(a.id)).map(a => a.id).join(',');
  useEffect(() => {
    const need = base.filter(a => a.id > 0 && !creatorName(a) && !fullAuths.has(a.id));
    if (!need.length) return;
    let alive = true;
    setLoadingBy(true);
    Promise.all(need.map(a => api.get<{ data?: ClmAuthority[] }>('/clm/authorities', { params: { q: a.code, per_page: 50 } })
      .then(({ data }) => { const hit = data.data?.find(x => x.id === a.id); if (hit) fullAuths.set(a.id, hit); })
      .catch(() => undefined)))
      .finally(() => { if (alive) setLoadingBy(false); });
    return () => { alive = false; };
  }, [missingKey]);
  const list = base.map(a => fullAuths.get(a.id) ?? a);

  const columns = (start: number): MasterColumn<ClmAuthority>[] => [
    { key: 'sr', label: 'Sr. No', width: 60, render: (_a, i) => <MkSr n={start + i + 1} /> },
    { key: 'code', label: 'Authority ID', width: 120, render: a => <MkCode code={a.code} /> },
    { key: 'name', label: 'Authority', width: 320, align: 'left', indent: true,
      render: a => (
        <MkEntity title={a.name} maxChars={40}>
          {a.description && <MkLine><MkClip text={a.description} max={46} /></MkLine>}
        </MkEntity>
      ) },
    { key: 'by', label: 'Created By', width: 200, align: 'left',
      render: a => {
        const by = creatorName(a);
        if (!by && loadingBy && a.id > 0) return <Shimmer width={110} height={12} radius={4} />;
        return by
          ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 12.5 }}><span style={{ display: 'inline-flex', color: 'var(--mk-teal-700)' }}>{MasterIcon.user(12)}</span><MkClip text={by} max={24} /></span>
          : <MkDash />;
      } },
    { key: 'st', label: 'Status', width: 110,
      render: a => (a.status === 'inactive' ? <MkPill tone="grey" dot>Inactive</MkPill> : <MkPill tone="green" dot>Active</MkPill>) },
  ];

  return (
    <MasterPopup formHeader width={960} zIndex={zIndex} icon={AUTH_ICO}
      title={`Issuing Authorities · ${code}`}
      sub={`${docName} — ${list.length} issuing ${list.length === 1 ? 'authority' : 'authorities'}`}
      onClose={onClose}
      footerStart={<MasterPopupNote icon={MasterIcon.info()}>Read-only · edit from Edit {noun}</MasterPopupNote>}
      footer={<MasterPopupButton primary onClick={onClose}>Close</MasterPopupButton>}>
      <MasterMapCard icon={AUTH_ICO} cardTitle="Issuing Authorities"
        cardSub={<>Authorities that issue {docName}</>}
        rows={list} rowKey={a => a.id} columns={columns}
        searchPlaceholder="Search authority ID, name or description..." match={matchAuth} searchable={list.length > 5}
        unit="authorities"
        emptyTitle="No issuing authorities" />
    </MasterPopup>
  );
}
