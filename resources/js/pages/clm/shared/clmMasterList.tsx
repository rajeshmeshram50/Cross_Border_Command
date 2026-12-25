import { useState, type ReactNode } from 'react';
import api from '../../../api';
import { useToast } from '../../../contexts/ToastContext';
import { MasterIcon, MkClip, MkLine } from '../../../components/master-kit';

const svg = (children: ReactNode) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);

export const CLM_ICON = {
  page: svg(<><path d="M12 2l8.66 5v10L12 22l-8.66-5V7z" /></>),
  type: svg(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="8" y1="13" x2="16" y2="13" /><line x1="8" y1="17" x2="13" y2="17" /></>),
  lib: svg(<><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" /><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" /></>),
  doc: svg(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /></>),
  seg: svg(<><rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" /><rect x="14" y="14" width="7" height="7" /><rect x="3" y="14" width="7" height="7" /></>),
  user: svg(<><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></>),
  home: svg(<><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><polyline points="9 22 9 12 15 12 15 22" /></>),
  users: svg(<><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></>),
  truck: svg(<><rect x="1" y="3" width="15" height="13" /><polygon points="16 8 20 8 23 11 23 16 16 16 16 8" /><circle cx="5.5" cy="18.5" r="2.5" /><circle cx="18.5" cy="18.5" r="2.5" /></>),
  globe: svg(<><circle cx="12" cy="12" r="10" /><line x1="2" y1="12" x2="22" y2="12" /><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" /></>),
  pdf: svg(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><path d="M9 15h1.5a1.5 1.5 0 0 0 0-3H9v6" /></>),
  word: svg(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><polyline points="8 12 9.5 18 12 14 14.5 18 16 12" /></>),
  shield: svg(<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />),
  filePlus: <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="12" y1="12" x2="12" y2="18" /><line x1="9" y1="15" x2="15" y2="15" /></svg>,
};

type Creator = { creator?: { name?: string | null } | null; created_by_name?: string | null };

export const creatorOf = (r: Creator) => r.creator?.name || r.created_by_name || undefined;
export const isInactive = (r: { status?: string }) => (r.status ?? 'active').toLowerCase() === 'inactive';
export const countOf = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
export const splitList = (v?: string | null) => (v ?? '').split(',').map(s => s.trim()).filter(Boolean);

export const ByLine = ({ verb, name }: { verb: string; name?: string }) => (
  <MkLine teal icon={MasterIcon.user()}>{verb} by {name ? <MkClip text={name} max={22} /> : '—'}</MkLine>
);

export type ClmRowStatus = 'active' | 'inactive';

export function useClmRowStatus<K extends string>({ url, noun, code = c => c, onChanged }: {
  url: (kind: K) => string;
  noun: (kind: K) => string;
  code?: (stored: string) => string;
  onChanged?: (kind: K, id: number, next: ClmRowStatus) => void;
}) {
  const toast = useToast();
  const [now, setNow] = useState<Record<string, ClmRowStatus>>({});
  const [busy, setBusy] = useState<string | null>(null);

  const statusOf = (kind: K, r: { id: number; status?: string }): ClmRowStatus =>
    now[`${kind}:${r.id}`] ?? (isInactive(r) ? 'inactive' : 'active');

  const toggle = async (kind: K, r: { id: number; code: string; status?: string }) => {
    if (busy) return;
    const key = `${kind}:${r.id}`;
    const next: ClmRowStatus = statusOf(kind, r) === 'active' ? 'inactive' : 'active';
    const shown = code(r.code);
    setBusy(key);
    try {
      await api.put(`${url(kind)}/${r.id}`, { status: next });
      setNow(m => ({ ...m, [key]: next }));
      onChanged?.(kind, r.id, next);
      toast.success(`${noun(kind)} ${shown} ${next === 'active' ? 'activated' : 'deactivated'}`);
    } catch (e: any) {
      toast.error(`Could not ${next === 'active' ? 'activate' : 'deactivate'} ${shown}`, e?.response?.data?.message ?? 'Please try again.');
    } finally {
      setBusy(null);
    }
  };

  return { statusOf, toggle, busy };
}
