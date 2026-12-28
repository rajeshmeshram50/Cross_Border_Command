import { useEffect, useState } from 'react';
import api from '../../api';
import { useToast } from '../../contexts/ToastContext';
import { MasterPopupButton, MasterPopupCard, MasterPopupNote } from '../master-kit/MasterPopup';
import { MasterIcon } from '../master-kit/MasterIcon';
import { VAULT_ICON } from './vaultIcons';
import { VaultPopFrame, VaultPopTile } from './VaultPopFrame';

type Signer = { name?: string | null; email?: string | null; status?: string | null };
type Attempt = { id: number; status?: string | null; created_at?: string | null; declined_at?: string | null };
type SigRow = {
  created_at?: string | null;
  declined_at?: string | null;
  decline_reason?: string | null;
  signers?: Signer[];
  attempts?: Attempt[];
};

type Props = {
  name: string;
  code?: string | null;
  sigId: number | null;
  optional: boolean;
  agreement: boolean;
  context?: string | null;
  onClose: () => void;
  onView?: () => void;
  onResend?: () => void;
};

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const two = (n: number) => String(n).padStart(2, '0');
const at = (v?: string | null) => { const t = v ? Date.parse(v) : NaN; return Number.isNaN(t) ? null : new Date(t); };
const dt = (d: Date | null) => (d ? `${two(d.getDate())} ${MON[d.getMonth()]} ${d.getFullYear()}` : '—');
const tm = (d: Date | null) => { if (!d) return ''; const h = d.getHours(); return `${two(h % 12 || 12)}:${two(d.getMinutes())} ${h >= 12 ? 'PM' : 'AM'}`; };
const errText = (e: unknown) => (e as { response?: { data?: { message?: string } } })?.response?.data?.message ?? (e instanceof Error ? e.message : '');
const isDeclined = (s?: string | null) => ['declined', 'rejected'].includes(String(s ?? '').toLowerCase());

export default function VaultDeclineReason(p: Props) {
  const toast = useToast();
  const [data, setData] = useState<SigRow | null>(null);
  const [loading, setLoading] = useState(!!p.sigId);

  useEffect(() => {
    if (!p.sigId) return;
    let alive = true;
    api.get(`/clm/signature-requests/${p.sigId}`)
      .then(r => { if (alive) setData((r.data?.data ?? null) as SigRow | null); })
      .catch(e => { if (alive) toast.error('Could not load the decline details', errText(e) || 'Please try again.'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [p.sigId]); // eslint-disable-line react-hooks/exhaustive-deps

  const code = p.code || null;
  const signers = data?.signers ?? [];
  const by = signers.filter(s => isDeclined(s.status));
  const names = (by.length ? by : signers).map(s => s.name || s.email).filter((x): x is string => !!x);
  const attempts = data?.attempts ?? [];
  const declines = Math.max(1, attempts.filter(a => isDeclined(a.status) || a.declined_at).length);
  const resends = Math.max(0, attempts.length - 1);
  const sentAt = at(data?.created_at);
  const declinedAt = at(data?.declined_at);
  const generated = attempts.map(a => at(a.created_at)).filter((x): x is Date => !!x).sort((a, b) => a.getTime() - b.getTime())[0] ?? sentAt;
  const wait = loading ? 'Loading…' : '—';
  const note = data?.decline_reason?.trim();

  return (
    <VaultPopFrame
      className="evv-dec"
      icon={VAULT_ICON.alert}
      title="Declined Reason"
      sub={[p.name, code && !p.name.includes(code) ? code : null, p.context].filter(Boolean).join(' · ')}
      badge={{ tone: 'dec', label: 'Declined' }}
      onClose={p.onClose}
      footerStart={<MasterPopupNote icon={VAULT_ICON.signed}>Audit trail · {code || p.name}</MasterPopupNote>}
      footer={p.onView || p.onResend ? <>
        {p.onView && <MasterPopupButton onClick={p.onView}>{MasterIcon.eye()}View Draft</MasterPopupButton>}
        {p.onResend && <MasterPopupButton primary onClick={p.onResend}>{VAULT_ICON.resend}Resend for Signature</MasterPopupButton>}
      </> : <MasterPopupButton onClick={p.onClose}>Close</MasterPopupButton>}
    >
      <MasterPopupCard icon={VAULT_ICON.file} title="Decline Details"
        sub={[p.agreement ? 'Agreement' : 'Trade Document', p.optional ? 'Not Necessary' : 'Necessary', generated ? `Generated ${dt(generated)}` : null].filter(Boolean).join(' · ')}>
        <div className="evv-trk-sum">
          <VaultPopTile icon={VAULT_ICON.user} label="Declined by" value={names.length ? names.join(', ') : wait} sub="Signatory" />
          <VaultPopTile icon={VAULT_ICON.calendar} label="Declined on" value={declinedAt ? dt(declinedAt) : wait} sub={tm(declinedAt)} />
          <VaultPopTile icon={VAULT_ICON.send} label="Sent on" value={sentAt ? dt(sentAt) : wait} sub={tm(sentAt)} />
          <VaultPopTile icon={VAULT_ICON.resend} label="Attempts" value={loading ? wait : String(declines + resends)} sub={loading ? '' : `${declines} declined`} />
        </div>
        <div className={note ? 'evv-dec-box' : 'evv-dec-box is-empty'}>
          {loading ? 'Loading the reason…' : note || 'The signer declined without leaving a reason.'}
        </div>
        <div className="evv-dec-next">
          {VAULT_ICON.resend}
          <span>Review the draft, make the requested correction and <b>Resend for Signature</b>. The signatory gets a fresh e-sign link and the decline stays in the audit trail.</span>
        </div>
      </MasterPopupCard>
    </VaultPopFrame>
  );
}
