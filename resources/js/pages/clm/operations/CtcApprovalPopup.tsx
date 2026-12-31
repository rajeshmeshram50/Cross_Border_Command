import { useEffect, useMemo, useState } from 'react';
import api from '../../../api';
import { useAuth } from '../../../contexts/AuthContext';
import { MasterPopup, MasterPopupButton, MasterPopupCard, MasterPopupNote, MasterIcon, MasterField, MasterPicker, MkClip } from '../../../components/master-kit';
import type { MasterPickOption } from '../../../components/master-kit/MasterPicker';

type Person = { key: string; name: string; email: string; role: string; dept: string; desig: string; branch: string; code?: string; status?: string };
export type CtcApprovalInitial = { name?: string; email?: string; role?: string; status?: string };
export type CtcApprovalData = { approvers: { name: string; email: string; role: string; mandatory: boolean }[]; days: number; reminder: number };

const svg = (d: React.ReactNode, sw = 2.1) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round">{d}</svg>;
const I = {
  send: <><line x1="22" y1="2" x2="11" y2="13" /><polygon points="22 2 15 22 11 13 2 9 22 2" /></>,
  file: <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="8" y1="13" x2="16" y2="13" /><line x1="8" y1="17" x2="16" y2="17" /></>,
  users: <><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></>,
  // Department: org chart · Designation: briefcase · Role: shield with a check.
  dept: <><rect x="9" y="2" width="6" height="5" rx="1" /><rect x="2" y="17" width="6" height="5" rx="1" /><rect x="16" y="17" width="6" height="5" rx="1" /><path d="M5 17v-3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v3" /><line x1="12" y1="7" x2="12" y2="13" /></>,
  desig: <><rect x="2" y="7" width="20" height="14" rx="2" /><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2" /><path d="M2 13h20" /></>,
  role: <><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /><polyline points="9 12 11 14 15 10" /></>,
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
  const code = String(e.emp_code ?? e.employee_code ?? '');
  // The employee's role (Employee Master primary role); until the API sends it, the user type stands in.
  const apiRole = e.role ? String(e.role) : '';
  return {
    key: keyOf(name, email), name, email, dept, desig, code,
    role: apiRole || (ut === 'branch_user' ? 'Director / CEO' : ut === 'client_admin' ? 'Client Administrator' : (desig || 'Employee')),
    branch: e.branch_name ? String(e.branch_name) : '',
  };
}

export default function CtcApprovalPopup({ code, title, typeName, cpCount, effDate, version, mode = 'submit', initial, zIndex, onClose, onSubmit }: {
  code: string; title: string; typeName?: string; cpCount: number; effDate?: string; version?: number;
  mode?: 'submit' | 'resubmit'; initial?: CtcApprovalInitial[]; zIndex?: number;
  onClose: () => void; onSubmit: (data: CtcApprovalData) => Promise<boolean>;
}) {
  const resubmit = mode === 'resubmit';
  /* Only the drafter submits, and the backend refuses the drafter as an approver of their own agreement: keep them out of the list. */
  const { user } = useAuth();
  const meId = user?.id != null ? String(user.id) : '';
  const meEmail = String(user?.email ?? '').trim().toLowerCase();
  const seed = useMemo(() => (initial ?? []).filter(a => a.name || a.email).map(a => ({
    key: keyOf(a.name, a.email), name: String(a.name || a.email), email: String(a.email || ''),
    role: String(a.role || ''), dept: '', desig: '', branch: '', status: a.status,
  } as Person)), [initial]);
  /* A resubmit goes back to the approvers of the earlier round: they stay (cannot be removed), and new ones can be added. */
  const fixed = resubmit && seed.length > 0;
  const seedKeys = useMemo(() => new Set(seed.map(p => p.key)), [seed]);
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
        const fetched = rows
          .filter(r => !((meId && String(r.id ?? '') === meId) || (meEmail && String(r.email ?? '').trim().toLowerCase() === meEmail)))
          .map(fromRow);
        const have = new Map(fetched.map(p => [p.key, p]));
        setPeople([
          ...fetched.map(p => { const s = seed.find(x => x.key === p.key); return s ? { ...p, status: s.status } : p; }),
          ...seed.filter(s => !have.has(s.key)),
        ]);
      })
      .catch(() => { /* keep the seeded approvers */ })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [seed, meId, meEmail]);

  const byKey = new Map(people.map(p => [p.key, p]));
  const picked = sel.map(k => byKey.get(k)).filter((p): p is Person => !!p);
  const n = picked.length;

  const options: MasterPickOption[] = people.map(p => {
    const at = sel.indexOf(p.key);
    return {
      value: p.key, title: p.name, initials: initials(p.name),
      tag: at > -1 ? { label: `Approver ${at + 1}` } : undefined,
      status: p.status === 'approved' ? { label: 'Approved', ok: true } : p.status === 'rejected' ? { label: 'Rejected', ok: false } : undefined,
      code: p.code || undefined,
      // Always Department · Designation · Role, in the order the list heading names them ("—" when not set).
      meta: [{ icon: svg(I.dept, 2.2), text: p.dept || '—' }, { icon: svg(I.desig, 2.2), text: p.desig || '—' }, { icon: svg(I.role, 2.2), text: p.role || '—' }],
      keywords: [p.code, p.email, p.branch, p.role].filter(Boolean).join(' '),
      keep: fixed && seedKeys.has(p.key) ? 'Approver of the earlier round · cannot be removed' : undefined,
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
    <MasterPopup formHeader width={720} zIndex={zIndex} busy={busy} className="ctc-pop ctca"
      title={`${resubmit ? 'Resubmit for Approval' : 'Send for Internal Approval'} · ${code || 'New'}`}
      sub={fixed ? 'The revised draft goes back to the earlier approvers · you can add more' : resubmit ? 'Keep, remove or add internal approvers for the revised draft' : 'Select one or more internal approvers for this contract'}
      icon={svg(I.send, 2.2)} onClose={onClose}
      footerStart={<MasterPopupNote icon={MasterIcon.info()}>{fixed ? 'Earlier approvers stay · you can add new ones' : 'Fields marked * are required'}</MasterPopupNote>}
      footer={<>
        <MasterPopupButton onClick={onClose} disabled={busy}>Cancel</MasterPopupButton>
        <MasterPopupButton primary busy={busy} disabled={!n} onClick={submit}>{!busy && svg(I.send, 2.2)}{busy ? (resubmit ? 'Resubmitting…' : 'Sending…') : go}</MasterPopupButton>
      </>}>
      <div className="ctca-ctx">
        <span className="ctca-ctx__ic">{svg(I.file)}</span>
        <div className="ctca-ctx__t"><b><MkClip text={title || 'Untitled contract'} max={60} /></b><small><MkClip text={sub} max={80} /></small></div>
        {!!version && <span className="ctca-pill"><i />Contract V{version}</span>}
      </div>
      <MasterPopupCard icon={svg(I.users)} title="Select Internal Approvers"
        sub={fixed ? `${seed.length} from the earlier round (kept) · add more if needed · in approval order` : loading ? 'Loading internal approvers…' : `${people.length} internal approver${people.length === 1 ? '' : 's'} available · select one or more`}>
        <div className="ctca-card">
          <MasterField label="Internal Approvers" required error={tried && !n ? 'Select at least one internal approver' : undefined}>
            <MasterPicker options={options} selected={sel} onChange={setSel} loading={loading} noun="approver"
              tick flat snug softCode hideCount showCount chipCode pageSize={50} menuClassName="ctc-pick-menu" groupIcon={svg(I.users)} chipIcon={svg(I.users)}
              placeholder={loading ? 'Loading…' : (people.length ? 'Select internal approvers' : 'No internal approvers available')}
              emptyHint="Select one or more internal approvers to see them here, in approval order." emptyIcon={svg(I.users)}
              groupTitle="Active internal approvers · Employee Master" groupHint="Department · Designation · Role" searchPlaceholder="Search by name, code, department, designation or role…" />
          </MasterField>
        </div>
      </MasterPopupCard>
    </MasterPopup>
  );
}
