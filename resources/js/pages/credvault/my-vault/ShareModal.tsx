import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useToast } from '../../../contexts/ToastContext';
import { useBranchSwitcher } from '../../../contexts/BranchSwitcherContext';
import { cvApi, CvApiError, type CredentialDetail, type CredentialRow, type Loose, type Perm } from '../cvApi';
import {
  MasterChoice, MasterChoices, MasterDateField, MasterField, MasterFieldNote, MasterFieldSkeleton, MasterPopupButton, MasterPopupCard, MasterPopupInfo, MasterPopupInfoItem, MasterPopupNote, MasterTextarea, MkEntity, MkLine, MkTag,
} from '../../../components/master-kit';
import { Shimmer } from '../../../components/ui/Shimmer';
import { cap, CvPopup, errMsg, RiskFlag, Svg, useCvMeta } from '../shared';
import CrdSelect from '../form/CrdSelect';

export interface ShareModalProps {
  credentialId: number;
  previewRow?: CredentialRow;
  previewRecipients?: () => Promise<{ users: Loose[]; teams: Loose[] }>;
  onClose: () => void;
  onShared?: () => void;
}

const PERM_ICO: Record<Perm, string> = {
  use: 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14L21 3',
  view: 'eye',
  copy: 'copy',
  full: 'M13 2L3 14h9l-1 8 10-12h-9l1-8z',
};
const PERM_LV: Record<Perm, number> = { use: 0, view: 1, copy: 2, full: 3 };
const CAPS: [string, number][] = [
  ['Sign in / autofill', 0], ['See the password', 1], ['Copy the password', 2],
  ['Edit the credential', 3], ['Re-share with others', 3], ['Delete the credential', 3],
];
const TEAM_ICO = 'M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75M9 7a4 4 0 1 0 0 .01';
const CLOCK = 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM12 6v6l4 2';

const pad = (n: number) => String(n).padStart(2, '0');
const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const longDay = (d: Date) => d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

function endOf(dur: string): Date | null {
  if (dur === '0') return null;
  if (dur.startsWith('date:')) return new Date(`${dur.slice(5)}T23:59:00`);
  return new Date(Date.now() + +dur * 864e5);
}

const shimCard = (body: ReactNode, className: string) => (
  <MasterPopupCard icon={<Svg icon="share" />} title={<Shimmer width={130} height={12} />} sub={<Shimmer width={200} height={9} />} className={className}>{body}</MasterPopupCard>
);
function ShareShimmer() {
  return (
    <>
      <div className="sh-cred"><Shimmer width={240} height={34} radius={10} /></div>
      {shimCard(<><Shimmer width="100%" height={42} radius={12} /><MasterFieldSkeleton height={42} /></>, 'sh-c--rec')}
      {shimCard(<>
        <div className="sh-perms">{[0, 1, 2, 3].map(i => <Shimmer key={i} width="100%" height={56} radius={13} />)}</div>
        <Shimmer width="100%" height={42} radius={12} /><Shimmer width="100%" height={96} radius={12} />
      </>, 'sh-c--perm')}
      {shimCard(<MasterFieldSkeleton height={74} />, 'sh-c--why')}
    </>
  );
}

export default function ShareModal({ credentialId, previewRow, previewRecipients, onClose, onShared }: ShareModalProps) {
  const toast = useToast();
  const { selectedBranchId } = useBranchSwitcher();
  const { meta, typeOf } = useCvMeta();
  const [cred, setCred] = useState<CredentialDetail | null>(null);
  const [people, setPeople] = useState<{ users: Loose[]; teams: Loose[] } | null>(null);
  const [type, setType] = useState<'user' | 'team'>('user');
  const [who, setWho] = useState('');
  const [perm, setPerm] = useState<Perm>('view');
  const [dur, setDur] = useState('7');
  const [reason, setReason] = useState('');
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const crit = cred?.risk === 'critical';
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    let on = true;
    const load = previewRow && previewRecipients
      ? Promise.all([Promise.resolve(previewRow as unknown as CredentialDetail), previewRecipients()])
      : Promise.all([cvApi.show(credentialId), cvApi.recipients()]);
    load
      .then(([c, r]) => { if (on) { setCred(c); setPeople(r); } })
      .catch(e => { if (on) { toast.error('Could not open sharing', errMsg(e)); closeRef.current(); } });
    return () => { on = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [credentialId, toast]);

  const ready = !!cred && !!meta;
  useEffect(() => {
    if (!cred || !meta) return;
    if (cred.risk === 'critical' && !meta.policy.share_critical) {
      toast.warning('Sharing critical credentials is turned off by the CredVault policy');
      closeRef.current();
      return;
    }
    setPerm(cred.risk === 'critical' ? 'use' : 'view');
    const durs = meta.share_durations;
    setDur(durs.some(d => d.days === 7) ? '7' : String(durs.find(d => d.days !== null)?.days ?? 0));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  const sharers = cred?.access?.shared_by ?? [];
  const blocked = useMemo(() => new Set([cred?.owner?.id, ...(cred?.access?.shared_by ?? []).map(s => s.id)].filter(Boolean).map(String)), [cred]);
  const options = useMemo(() => (type === 'user'
    ? (people?.users ?? []).filter(u => !blocked.has(String(u.id))).map(u => ({ id: String(u.id), label: `${u.name}${u.designation ? ` — ${u.designation}` : u.email ? ` — ${u.email}` : ''}` }))
    : (people?.teams ?? []).map(t => ({ id: String(t.id), label: `${t.name} — Team · ${t.members} members` }))), [people, type, blocked]);

  const existing = useMemo(() => (who ? (cred?.shares ?? []).find(s => s.recipient.type === type && String(s.recipient.id) === who
    && (s.state === 'active' || s.state === 'soon')) ?? null : null), [cred, type, who]);
  const end = endOf(dur);
  const permDef = meta?.permissions.find(p => p.key === perm);
  const clr = (k: string) => setErrs(p => { if (!p[k]) return p; const n = { ...p }; delete n[k]; return n; });

  const save = async () => {
    if (!cred || !meta || busy) return;
    const e: Record<string, string> = {};
    if (!who) e.who = 'Select who to share with';
    if (meta.policy.share_reason && reason.trim().length < 5) e.reason = 'Give a reason (at least 5 characters)';
    if (crit && !end) e.dur = 'A critical credential must be shared with an end date.';
    setErrs(e);
    if (Object.keys(e).length) { toast.warning('Please complete the highlighted fields'); return; }

    const body: Loose = { recipient_type: type, recipient_id: +who, permission: perm, reason: reason.trim() || undefined };
    // A team share emails only the members of the branch the popup counted them in.
    if (type === 'team' && selectedBranchId) body.branch_id = selectedBranchId;
    if (dur.startsWith('date:')) body.expires_at = dur.slice(5);
    else if (dur !== '0') body.duration_days = +dur;

    if (previewRow) {
      toast.info('Design preview', 'Team Vault is on dummy data - the credential was not shared.');
      onClose();
      return;
    }
    setBusy(true);
    try {
      const r = await cvApi.share(cred.id, body);
      toast.success(r.message, `${cred.name} · ${r.data.permission_label}`);
      const mail = r.data.mail;
      if (mail && (mail.status === 'failed' || mail.status === 'partly_sent')) {
        toast.warning('Shared, but the email did not reach everyone', `${mail.failed} of ${mail.recipients} email${mail.recipients === 1 ? '' : 's'} could not be sent. The share is saved.`);
      }
      onShared?.();
      onClose();
    } catch (err) {
      if (err instanceof CvApiError && Object.keys(err.errors).length) {
        const f = (k: string) => err.field(k);
        setErrs({
          ...(f('recipient_id') || f('recipient_type') ? { who: (f('recipient_id') || f('recipient_type'))! } : {}),
          ...(f('permission') ? { perm: f('permission')! } : {}),
          ...(f('expires_at') || f('duration_days') ? { dur: (f('expires_at') || f('duration_days'))! } : {}),
          ...(f('reason') ? { reason: f('reason')! } : {}),
        });
      }
      toast.error('Could not share', errMsg(err));
    } finally {
      setBusy(false);
    }
  };

  const T = cred ? typeOf(cred.type) : undefined;
  const lv = PERM_LV[perm];

  return (
    <CvPopup size="form" width={1120} icon="share" title="Share Credential" busy={busy} onClose={onClose} bodyClass="sh-box"
      sub="Control who can access this credential, how, and for how long."
      footerStart={<MasterPopupNote icon={<Svg icon="shield" size={12} />}>Every share is audit-logged and can be revoked any time</MasterPopupNote>}
      footer={<>
        <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
        <MasterPopupButton primary busy={busy} onClick={save} disabled={!cred || !meta}>
          <Svg icon="share" />{busy ? (existing ? 'Updating…' : 'Sharing…') : existing ? 'Update Share' : 'Share Credential'}
        </MasterPopupButton>
      </>}>
      <div className="sh-body">
        {!cred || !meta ? (
          <ShareShimmer />
        ) : (
          <>
            <div className="sh-cred">
              <MkEntity icon={<Svg icon={T?.icon ?? 'lock'} />} title={cred.name}><MkLine><MkTag>{cred.code}</MkTag>{cred.type_label}{cred.username ? ` · ${cred.username}` : ''}</MkLine></MkEntity>
              <RiskFlag risk={cred.risk} />
            </div>

            <MasterPopupCard icon={<Svg icon="user" />} title="Recipient" sub="A person or a whole team inside your organisation" className="sh-c--rec">
              <div className="sh-row">
                <div className="gp-seg sh-type">
                  <button type="button" data-h40="skip" className={type === 'user' ? 'is-on' : ''} onClick={() => { setType('user'); setWho(''); }}><Svg icon="user" size={12} />Individual</button>
                  <button type="button" data-h40="skip" className={type === 'team' ? 'is-on' : ''} onClick={() => { setType('team'); setWho(''); }}><Svg icon={TEAM_ICO} size={12} />Team</button>
                </div>
              </div>
              <MasterField label="Share With" required error={errs.who} fieldKey="who">
                <CrdSelect id="crdF_shwho" value={who} options={options.map(x => ({ value: x.id, label: x.label }))}
                  placeholder={`Select ${type === 'team' ? 'a team' : 'a person'}…`} onChange={v => { setWho(v); clr('who'); }} />
                {existing && !errs.who && (
                  <span className="crd-hint sh-existing" role="status">
                    Already shared with {existing.recipient.name ?? 'them'} — {existing.permission_label}
                    {existing.expires_at ? `, until ${new Date(existing.expires_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}` : ', no expiry'}.
                    {' '}Saving updates this share; it does not add a second one.
                  </span>
                )}
                {type === 'user' && sharers.length > 0 && !errs.who && (
                  <MasterFieldNote>{sharers.map(s => s.name).join(', ')} shared this with you, so they are not in the list — it can't be shared back.</MasterFieldNote>
                )}
                {!options.length && <MasterFieldNote>{type === 'team' ? 'No teams with members yet.' : 'No other active users in your branch.'}</MasterFieldNote>}
              </MasterField>
              <div className="sh-note"><Svg icon="shield" size={12} />External sharing is off by policy — use Secure Send or Vendor access for outsiders.</div>
            </MasterPopupCard>

            <MasterPopupCard icon={<Svg icon="key" />} title="Permission & Duration" sub={crit ? 'Critical credential — Full Access and No expiry are disabled' : 'What the recipient can do, and until when'} className="sh-c--perm">
              <MasterChoices>
                {meta.permissions.map(p => {
                  const dis = crit && p.key === 'full';
                  return (
                    <MasterChoice key={p.key} icon={<Svg icon={PERM_ICO[p.key]} />} title={p.label} desc={dis ? 'Not allowed for Critical credentials' : p.description}
                      selected={perm === p.key} disabled={dis} onSelect={() => { setPerm(p.key); clr('perm'); }} />
                  );
                })}
              </MasterChoices>
              {errs.perm && <span className="cv-ferr">{errs.perm}</span>}
              <div className="sh-durrow">
                <span className="gp-len__top"><b>Access Duration</b></span>
                <div className="gp-seg sh-dur">
                  {meta.share_durations.map(d => {
                    const k = String(d.days ?? 0);
                    const dis = crit && !d.critical_allowed;
                    return (
                      <button key={k} type="button" data-h40="skip" className={dur === k ? 'is-on' : ''} disabled={dis}
                        title={dis ? 'Critical credentials must expire' : undefined} onClick={() => { setDur(k); clr('dur'); }}>{d.label}</button>
                    );
                  })}
                </div>
                <div className="sh-date">
                  <MasterDateField popupClassName="crd-cal" value={dur.startsWith('date:') ? dur.slice(5) : ''} minDate={isoDay(new Date(Date.now() + 864e5))}
                    placeholder="Pick an end date" invalid={!!errs.dur} onChange={v => { if (v) { setDur(`date:${v}`); clr('dur'); } }} />
                </div>
              </div>
              {errs.dur && <span className="cv-ferr">{errs.dur}</span>}
              <MasterPopupInfo title="What the recipient can do">
                <div className="sh-caps">
                  {CAPS.map(([l, need]) => <MasterPopupInfoItem key={l} tone={lv >= need ? 'ok' : 'no'} label={lv >= need ? 'Yes' : 'No'}>{l}</MasterPopupInfoItem>)}
                </div>
              </MasterPopupInfo>
              <div className="sh-exp">
                <Svg icon={CLOCK} size={13} />
                <span>
                  <b>{permDef?.label ?? cap(perm)}</b> access {end
                    ? <>until <b>{longDay(end)}</b>, then revoked automatically</>
                    : <>with <b>no expiry</b> — revoke it any time from Shared By Me</>}.
                </span>
              </div>
            </MasterPopupCard>

            <MasterPopupCard icon={<Svg icon="note" />} title="Reason for Sharing" sub="The reason is recorded in the audit log" className="sh-c--why">
              <MasterField label="Reason for Sharing" required={meta.policy.share_reason} error={errs.reason} fieldKey="reason" count={{ len: reason.length, max: 500 }}>
                <MasterTextarea id="shReason" rows={3} maxLength={500} placeholder="Why is this credential being shared?"
                  value={reason} onChange={e => { setReason(e.target.value); clr('reason'); }} />
              </MasterField>
            </MasterPopupCard>
          </>
        )}
      </div>
    </CvPopup>
  );
}
