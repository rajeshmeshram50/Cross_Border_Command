import { useEffect, useMemo, useState } from 'react';
import api from '../../../api';
import { MasterPopup, MasterPopupButton, MasterPopupCard, MasterPopupNote, MasterRequiredMark, MasterField, MasterPicker } from '../../../components/master-kit';
import type { MasterPickOption } from '../../../components/master-kit/MasterPicker';

type Person = { key: string; name: string; email: string; role: string; dept: string; desig: string; branch: string; status?: string };
export type CtcApprovalInitial = { name?: string; email?: string; role?: string; status?: string };
export type CtcApprovalData = { approvers: { name: string; email: string; role: string; mandatory: boolean }[]; days: number; reminder: number };

const svg = (d: React.ReactNode, sw = 2.1) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round">{d}</svg>;
const I = {
  send: <><line x1="22" y1="2" x2="11" y2="13" /><polygon points="22 2 15 22 11 13 2 9 22 2" /></>,
  file: <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="8" y1="13" x2="16" y2="13" /><line x1="8" y1="17" x2="16" y2="17" /></>,
  users: <><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></>,
  dept: <><rect x="4" y="2" width="16" height="20" rx="2" /><line x1="9" y1="22" x2="9" y2="18" /><line x1="15" y1="22" x2="15" y2="18" /><line x1="8" y1="6" x2="8.01" y2="6" /><line x1="16" y1="6" x2="16.01" y2="6" /><line x1="8" y1="10" x2="8.01" y2="10" /><line x1="16" y1="10" x2="16.01" y2="10" /></>,
  user: <><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></>,
  shield: <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />,
  x: <><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></>,
};
const initials = (s: string) => (s || '').trim().split(/\s+/).map(w => w[0] || '').join('').slice(0, 2).toUpperCase() || '?';
const dmy = (iso?: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || ''); return m ? `${m[3]}/${m[2]}/${m[1]}` : ''; };
const keyOf = (name?: string, email?: string) => (email || name || '').trim().toLowerCase();

function fromRow(e: Record<string, unknown>): Person {
  const ut = String(e.user_type ?? '');
  const desig = e.designation ? String(e.designation) : '';
  const dept = e.department ? String(e.department) : '';
  const name = String(e.name ?? 'User');
  const email = String(e.email ?? '');
  return {
    key: keyOf(name, email), name, email, dept, desig,
    role: ut === 'branch_user' ? 'Director / CEO' : ut === 'client_admin' ? 'Client Administrator' : (desig || 'Employee'),
    branch: e.branch_name ? String(e.branch_name) : '',
  };
}

function Meta({ p }: { p: Person }) {
  const parts = [p.dept && [I.dept, p.dept], p.desig && [I.user, p.desig], p.branch && [I.shield, p.branch]].filter(Boolean) as [React.ReactNode, string][];
  if (!parts.length) parts.push([I.user, p.email || '—']);
  return (
    <span className="ctca-l2">
      {parts.map(([ic, tx], i) => <span key={i}>{i > 0 && <i />}{svg(ic, 2.2)}{tx}</span>)}
    </span>
  );
}

export default function CtcApprovalPopup({ code, title, typeName, cpCount, effDate, version, mode = 'submit', initial, zIndex, onClose, onSubmit }: {
  code: string; title: string; typeName?: string; cpCount: number; effDate?: string; version?: number;
  mode?: 'submit' | 'resubmit'; initial?: CtcApprovalInitial[]; zIndex?: number;
  onClose: () => void; onSubmit: (data: CtcApprovalData) => Promise<boolean>;
}) {
  const resubmit = mode === 'resubmit';
  const seed = useMemo(() => (initial ?? []).filter(a => a.name || a.email).map(a => ({
    key: keyOf(a.name, a.email), name: String(a.name || a.email), email: String(a.email || ''),
    role: String(a.role || ''), dept: '', desig: '', branch: '', status: a.status,
  } as Person)), [initial]);
  const [people, setPeople] = useState<Person[]>(seed);
  const [loading, setLoading] = useState(true);
  const [sel, setSel] = useState<string[]>(() => seed.map(p => p.key));
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);

  useEffect(() => {
    let alive = true;
    api.get('/clm/ctc-contracts/approver-candidates')
      .then(res => {
        if (!alive) return;
        const rows = (res.data?.data ?? (Array.isArray(res.data) ? res.data : [])) as Record<string, unknown>[];
        const fetched = rows.map(fromRow);
        const have = new Map(fetched.map(p => [p.key, p]));
        setPeople([
          ...fetched.map(p => { const s = seed.find(x => x.key === p.key); return s ? { ...p, status: s.status } : p; }),
          ...seed.filter(s => !have.has(s.key)),
        ]);
      })
      .catch(() => { /* keep the seeded approvers */ })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [seed]);

  const byKey = new Map(people.map(p => [p.key, p]));
  const picked = sel.map(k => byKey.get(k)).filter((p): p is Person => !!p);
  const n = picked.length;

  const options: MasterPickOption[] = people.map(p => {
    const at = sel.indexOf(p.key);
    return {
      value: p.key, title: p.name, initials: initials(p.name),
      tag: at > -1 ? { label: `Approver ${at + 1}` } : undefined,
      meta: [{ icon: svg(I.dept, 2.2), text: p.dept || null }, { icon: svg(I.user, 2.2), text: p.desig || null }, { icon: svg(I.shield, 2.2), text: p.role || null }],
      keywords: [p.email, p.branch, p.role].filter(Boolean).join(' '),
    };
  });

  const submit = async () => {
    setTried(true);
    if (!n || busy) return;
    setBusy(true);
    const ok = await onSubmit({
      approvers: picked.map(p => ({ name: p.name, email: p.email, role: p.role, mandatory: false })),
      days: 7, reminder: 5,
    });
    if (!ok) setBusy(false);
  };

  const sub = [typeName, `${cpCount} counterpart${cpCount === 1 ? 'y' : 'ies'}`, effDate ? `from ${dmy(effDate)}` : ''].filter(Boolean).join(' · ');
  const go = resubmit ? (n > 1 ? `Resubmit to ${n} Approvers` : 'Resubmit for Approval') : (n > 1 ? `Send to ${n} Approvers` : 'Send for Approval');

  return (
    <MasterPopup formHeader width={720} zIndex={zIndex} busy={busy} className="ctca"
      title={`${resubmit ? 'Resubmit for Approval' : 'Send for Internal Approval'} · ${code || 'New'}`}
      sub={resubmit ? 'Keep, remove or add internal approvers for the revised draft' : 'Select one or more internal approvers for this contract'}
      icon={svg(I.send, 2.2)} onClose={onClose}
      footerStart={<MasterPopupNote>Fields marked <MasterRequiredMark /> are required</MasterPopupNote>}
      footer={<>
        <MasterPopupButton onClick={onClose} disabled={busy}>Cancel</MasterPopupButton>
        <MasterPopupButton primary busy={busy} disabled={!n} onClick={submit}>{!busy && svg(I.send, 2.2)}{busy ? (resubmit ? 'Resubmitting…' : 'Sending…') : go}</MasterPopupButton>
      </>}>
      <div className="ctca-ctx">
        <span className="ctca-ctx__ic">{svg(I.file)}</span>
        <div className="ctca-ctx__t"><b title={title}>{title || 'Untitled contract'}</b><small>{sub}</small></div>
        {!!version && <span className="ctca-pill"><i />Contract V{version}</span>}
      </div>
      <MasterPopupCard icon={svg(I.users)} title="Select Internal Approvers"
        sub={loading ? 'Loading internal approvers…' : `${people.length} internal approver${people.length === 1 ? '' : 's'} available · select one or more`}>
        <div className="ctca-card">
          <MasterField label="Internal Approvers" required error={tried && !n ? 'Select at least one internal approver' : undefined}>
            <MasterPicker options={options} selected={sel} onChange={setSel} loading={loading} noun="approver"
              placeholder={loading ? 'Loading…' : (people.length ? 'Select internal approvers' : 'No internal approvers available')}
              groupTitle="Internal approvers" searchPlaceholder="Search by name, department, designation or role…" />
          </MasterField>
          {n > 0 && (
            <div className="ctca-picked">
              <div className="ctca-sh"><b>{n} approver{n === 1 ? '' : 's'} selected</b><button type="button" className="ctca-clr" onClick={() => setSel([])} disabled={busy}>Clear all</button></div>
              <div className="ctca-sel">
                {picked.map((p, i) => (
                  <div key={p.key} className="ctca-row">
                    <span className="ctca-av">{initials(p.name)}</span>
                    <div className="ctca-row__b">
                      <span className="ctca-n">
                        <b>{p.name}</b>
                        <em className="ctca-ord">Approver {i + 1}</em>
                        {p.status === 'approved' && <em className="ctca-st is-ok">Approved</em>}
                        {p.status === 'rejected' && <em className="ctca-st is-x">Rejected</em>}
                      </span>
                      <Meta p={p} />
                    </div>
                    <button type="button" className="ctca-rm" title="Remove" aria-label={`Remove ${p.name}`} disabled={busy}
                      onClick={() => setSel(s => s.filter(k => k !== p.key))}>{svg(I.x, 2.4)}</button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </MasterPopupCard>
    </MasterPopup>
  );
}
