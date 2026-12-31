import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useToast } from '../../../contexts/ToastContext';
import { cvApi, CvApiError, rowHints, takeUnlockedHandoff, type AuditEvent, type CredentialDetail, type DetailField, type PageMeta } from '../cvApi';
import UnlockModal from '../critical/UnlockModal';
import {
  MasterDetail, MasterDetailNote, MasterDetails, MasterDetailText, MasterFileList, MasterFileRow, MasterIcon, MasterIconButton, MasterMiniLabel,
  MasterPersonLine, MasterPopupButton, MasterPopupEmpty, MasterSecretBox, MasterTimeline, MasterTimelineItem, MasterViewButton, MasterViewDrawer,
  MasterViewStatus, MkPill, type MkTone,
} from '../../../components/master-kit';
import { Shimmer } from '../../../components/ui/Shimmer';
import { bytes, cap, ConfirmModal, copyText, CvPopup, errMsg, fmtDay, fmtTime, IC, RiskFlag, StrengthCell, Svg, useCvMeta } from '../shared';
import BinConfirm from './BinConfirm';

export type ViewSource = Pick<typeof cvApi, 'show' | 'activity' | 'reveal' | 'event' | 'attachment'>;

export interface ViewDrawerProps {
  credentialId: number;
  onClose: () => void;
  onChanged?: () => void;
  /** `detail` is the drawer's own copy (same GET, still fresh) so the edit form can skip fetching it again. */
  onEdit?: (id: number, detail?: CredentialDetail) => void;
  onShare?: (id: number) => void;
  source?: ViewSource;
  fieldLabels?: boolean;
}

type Tab = 'overview' | 'details' | 'access' | 'activity';

/** How long the drawer's loaded detail may be handed to the edit form instead of a second GET. */
const REUSE_MS = 120_000;

/** The panel's width in px: a credential is short, so it does not take the kit's 85% of the screen. */
const WIDTH = 700;

/**
 * Only hand the drawer's copy to the edit form when the server would still give the same answer:
 * loaded recently, and — for a protected (Critical) credential — its unlock window has not ended
 * (or it opens directly, with no expiry). Otherwise the form fetches it fresh, exactly as before.
 */
function reusable(d: CredentialDetail, loadedAt: number): boolean {
  if (Date.now() - loadedAt >= REUSE_MS) return false;
  if (d.locked) return false;
  if (!d.protected) return true;
  const u = d.unlock;
  if (u?.state !== 'open') return false;
  return !u.expires_at || new Date(u.expires_at).getTime() - Date.now() > 30_000;
}

const I = {
  launch: 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14L21 3',
  bin: 'M3 6h18M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z',
  clock: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM12 6v6l4 2',
  edit: 'M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z',
  shieldOk: 'M9 12l2 2 4-4M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z',
  eyeOff: 'M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19M14.12 14.12a3 3 0 1 1-4.24-4.24M1 1l22 22',
};
const ACT_ICO: Record<string, string> = {
  view: 'eye', reveal: 'eye', copy: 'copy', launch: I.launch, share: 'share', revoke: 'share',
  create: 'plus', update: I.edit, edit: I.edit, bin: I.bin, restore: 'M1 4v6h6M3.51 15a9 9 0 1 0 2.13-9.36L1 10',
  request: 'lock', approve: 'check', reject: 'x', unlock: 'lock', lock: 'lock',
};
const VIA_LABEL: Record<string, string> = {
  owner: 'Owner · Full control', admin: 'Admin · Team access', branch: 'Branch Admin · Team access', manager: 'Manager · Team access',
  hod: 'HOD · Team access', team: 'Team access', branch_team: 'Branch team · View after approval',
  branch_critical: 'Branch · View after approval', share: 'Shared access',
  oversee: 'Reporting manager · View only',
};

const dt = (iso?: string | null) => (iso ? `${fmtDay(iso)}, ${fmtTime(iso)}` : '—');
const mask = (n = 10, max = 14) => '•'.repeat(Math.min(max, n));
const launchUrl = (u?: string | null) =>
  u && /^(https?:\/\/|[\w-]+(\.[\w-]+)+(\/|$))/i.test(u) && !/\s/.test(u) && !u.includes('*') ? (/^https?:/i.test(u) ? u : `https://${u}`) : '';

function Badge({ tone = 'cyan', children, dot }: { tone?: MkTone; children: ReactNode; dot?: boolean }) {
  return <MkPill tone={tone} dot={dot}>{children}</MkPill>;
}

export default function ViewDrawer({ credentialId, onClose, onChanged, onEdit, onShare, source = cvApi, fieldLabels = false }: ViewDrawerProps) {
  const api = source;
  const toast = useToast();
  const { typeOf, meta } = useCvMeta();
  const [d, setD] = useState<CredentialDetail | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('overview');
  const [shown, setShown] = useState<Record<string, string>>({});
  const [peek, setPeek] = useState<Set<string>>(new Set());
  const [acts, setActs] = useState<{ rows: AuditEvent[]; meta: PageMeta | null; loading: boolean }>({ rows: [], meta: null, loading: true });
  const [binAsk, setBinAsk] = useState(false);
  const [launchAsk, setLaunchAsk] = useState(false);
  const [dlKey, setDlKey] = useState<string | null>(null);
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const viewed = useRef(false);
  const actSeq = useRef(0);
  const loadedAt = useRef(0);

  const loadActivity = useCallback(async (page = 1) => {
    const seq = ++actSeq.current;
    setActs(a => ({ ...a, loading: true }));
    try {
      const r = await api.activity(credentialId, page);
      if (seq !== actSeq.current) return;
      setActs(a => ({ rows: page === 1 ? r.data : [...a.rows, ...r.data], meta: r.meta, loading: false }));
    } catch {
      if (seq === actSeq.current) setActs(a => ({ ...a, loading: false }));
    }
  }, [credentialId, api]);

  const load = useCallback(async () => {
    // The list row already says whether this credential has lock steps. Without any it can never
    // open locked (the API's `locked` is only ever true for protected ones), so its activity is
    // read alongside the detail instead of after it. Protected / unknown ones keep the old order.
    const hint = rowHints.get(credentialId);
    // Opened by "Full details" in the unlock dialog: its unlocked detail is used as is, and
    // the activity is read at once (was: the detail again, then the activity after it).
    const handed = api === cvApi ? takeUnlockedHandoff(credentialId) : null;
    const early = api === cvApi && (!!handed || (!!hint && !hint.protected));
    if (early) loadActivity(1);
    try {
      // Protected / unknown ones: the detail brings the first activity page along when it is
      // not locked (was: the activity read after the detail came back, a second request).
      let along: { data: AuditEvent[]; meta: PageMeta } | null = null;
      let c: CredentialDetail;
      if (handed) c = handed;
      else if (!early && api === cvApi) ({ detail: c, activity: along } = await cvApi.showWithActivity(credentialId));
      else c = await api.show(credentialId);
      loadedAt.current = Date.now();
      setD(c);
      setFailed(null);
      if (!c.locked) {
        if (!viewed.current) { viewed.current = true; api.event(credentialId, 'view').catch(() => {}); }
        if (!early) {
          if (along) {
            actSeq.current++;   // an older activity read still on the wire must not overwrite this page
            setActs({ rows: along.data, meta: along.meta, loading: false });
          } else loadActivity(1);
        }
      }
    } catch (e) {
      setFailed(errMsg(e));
    }
  }, [credentialId, loadActivity, api]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const t = timers.current;
    return () => { Object.values(t).forEach(clearTimeout); };
  }, []);
  // Escape belongs to a popup that is open over the drawer (bin, launch).
  const close = useCallback(() => { if (!document.querySelector('.mk-pop-ov')) onClose(); }, [onClose]);

  if (failed) {
    return (
      <CvPopup size="narrow" icon="lock" title="Credential" onClose={onClose} footer={<MasterPopupButton onClick={onClose}>Close</MasterPopupButton>}>
        <MasterPopupEmpty icon={<Svg icon="lock" />} title="Could not open this credential">{failed}</MasterPopupEmpty>
      </CvPopup>
    );
  }
  if (!d) {
    const row = rowHints.get(credentialId);
    const T0 = typeOf(row?.type);
    return (
      <MasterViewDrawer stacked className="mk-std" icon={T0 ? <Svg icon={T0.icon} size={24} /> : <Svg icon="lock" size={24} />} code={row?.code ?? '…'} title={row?.name ?? 'Opening credential…'}
        chips={row && <MasterViewStatus glass>{row.code}</MasterViewStatus>}
        footerMeta={null} width={WIDTH} onClose={onClose}>
        <div className="cvx"><div className="vd-pane" role="status" aria-label="Opening credential">
          <Shimmer width="100%" height={64} radius={16} /><Shimmer width="100%" height={360} radius={16} />
        </div></div>
      </MasterViewDrawer>
    );
  }
  if (d.locked) {
    return <UnlockModal credentialId={credentialId} initialDetail={d} onClose={onClose} onChanged={onChanged} onFullDetails={() => { setD(null); load(); }} />;
  }

  const T = typeOf(d.type);
  const crit = d.risk === 'critical';
  const can = d.can;
  const fields = d.fields ?? [];
  const secF: DetailField | undefined = fields.find(f => f.key === T?.sec && f.masked) ?? fields.find(f => f.masked);
  const hasSec = !!secF?.has_value;
  const url = launchUrl(d.url);
  const hasActs = !!(fieldLabels || url || hasSec || (can?.share && onShare) || can?.delete || can?.remove);
  const launchTo = url || fields.map(f => (f.kind === 'url' && !f.masked ? launchUrl(f.value) : '')).find(Boolean) || '';
  const launchRisky = d.risk === 'high' || d.risk === 'critical';
  const shared = d.access?.via === 'share';
  const vault = shared ? 'Shared with you' : d.scope === 'team' ? 'Team vault' : 'Personal vault';
  const detF = fields.filter(f => f.has_value);
  const shares = d.shares ?? [];
  const extras = T?.extras;
  const hasXt = !!extras && (extras.reg_email || extras.reg_phone || extras.recovery_key || extras.attachments);
  const permLabel = meta?.permissions.find(p => p.key === d.access?.permission)?.label ?? cap(d.access?.permission);

  const hideLater = (key: string, secs: number) => {
    clearTimeout(timers.current[key]);
    timers.current[key] = setTimeout(() => setShown(s => { const n = { ...s }; delete n[key]; return n; }), secs * 1000);
  };
  const lockedErr = (e: unknown) => {
    if (e instanceof CvApiError && e.status === 423) { setD(null); load(); }
    toast.error('Not allowed', errMsg(e));
  };
  const reveal = async (key: string) => {
    if (shown[key] !== undefined) { setShown(s => { const n = { ...s }; delete n[key]; return n; }); clearTimeout(timers.current[key]); return; }
    try {
      const r = await api.reveal(d.id, 'reveal', key);
      setShown(s => ({ ...s, [key]: r.value }));
      hideLater(key, r.hide_after_seconds || 30);
      loadActivity(1);
    } catch (e) { lockedErr(e); }
  };
  const copySecret = async (key: string) => {
    try {
      const r = await api.reveal(d.id, 'copy', key);
      await copyText(r.value, r.clear_clipboard_after);
      if (fieldLabels) toast.success(`${r.label} copied`, r.clear_clipboard_after ? `The clipboard clears in ${r.clear_clipboard_after} seconds.` : undefined);
      else toast.success('Copied to clipboard', r.clear_clipboard_after ? `${r.label} · clears in ${r.clear_clipboard_after}s` : r.label);
      loadActivity(1);
    } catch (e) { lockedErr(e); }
  };
  const copyPlain = async (value: string, field?: string, label?: string) => {
    try {
      await copyText(value);
      toast.success(fieldLabels && label ? `${label} copied` : 'Copied to clipboard');
      if (field) api.event(d.id, 'copy', field).then(() => loadActivity(1)).catch(() => {});
    } catch { toast.error('Could not copy', 'Your browser blocked clipboard access.'); }
  };
  const openLaunch = () => {
    if (!launchTo) return;
    window.open(launchTo, '_blank', 'noopener,noreferrer');
    api.event(d.id, 'launch').then(() => loadActivity(1)).catch(() => {});
  };
  const launch = () => { if (launchRisky) setLaunchAsk(true); else openLaunch(); };
  const download = async (key: string) => {
    if (dlKey) return;
    setDlKey(key);
    try { await api.attachment(d.id, key); loadActivity(1); } catch (e) { toast.error('Could not download the file', errMsg(e)); }
    finally { setDlKey(null); }
  };
  const copyBtn = (fn: () => void, label = '') => <MasterIconButton icon={<Svg icon="copy" size={13} />} label={`Copy ${label}`.trim()} onClick={fn} />;
  const dlBtn = (key: string, name: string) => (
    <MasterIconButton icon={<Svg icon={IC.download} size={13} />} label={dlKey === key ? 'Downloading…' : `Download ${name}`} busy={dlKey === key} disabled={!!dlKey} onClick={() => download(key)} />
  );
  const revealBtn = (key: string, allowed: boolean, size?: 'md') => (
    <MasterIconButton size={size} on={shown[key] !== undefined} disabled={!allowed} icon={<Svg icon={shown[key] !== undefined ? I.eyeOff : 'eye'} size={13} />}
      label={allowed ? (shown[key] !== undefined ? 'Hide' : crit ? 'Reveal (logged)' : 'Reveal') : 'Your access is Use Only'} onClick={() => reveal(key)} />
  );
  const kv = (label: string, value: ReactNode, actions?: ReactNode) => <MasterDetail key={label} label={label} actions={actions}>{value}</MasterDetail>;

  const fieldValue = (f: DetailField) => {
    if (f.masked) {
      return (
        <>
          <MasterDetailText masked>{shown[f.key] ?? mask(12)}</MasterDetailText>
          {revealBtn(f.key, !!can?.reveal)}
          {can?.copy && copyBtn(() => copySecret(f.key), f.label)}
        </>
      );
    }
    const v = f.value ?? '';
    if (crit && f.secret && f.kind !== 'file' && v) {
      const on = peek.has(f.key);
      return (
        <>
          <MasterDetailText masked={!on} multiline={on && f.kind === 'textarea'}>{on ? v : mask(12)}</MasterDetailText>
          <MasterIconButton icon={<Svg icon={on ? I.eyeOff : 'eye'} size={13} />} label={on ? `Hide ${f.label}` : `Show ${f.label}`} on={on}
            onClick={() => setPeek(s => { const n = new Set(s); if (on) n.delete(f.key); else n.add(f.key); return n; })} />
          {copyBtn(() => copyPlain(v, f.key, f.label), f.label)}
        </>
      );
    }
    if (f.kind === 'file') {
      return (
        <>
          <b>{v}</b>
          {f.attachment_key && dlBtn(f.attachment_key, v)}
        </>
      );
    }
    const link = f.kind === 'url' ? launchUrl(v) : '';
    return (
      <>
        <MasterDetailText href={link || undefined} multiline={f.kind === 'textarea'}>
          {f.kind === 'date' && /^\d{4}-\d\d-\d\d$/.test(v) ? fmtDay(`${v}T00:00:00`) : v}
        </MasterDetailText>
        {copyBtn(() => copyPlain(v, f.key, f.label), f.label)}
      </>
    );
  };

  const tabs: [Tab, string, string, number | null | false][] = [
    ['overview', 'Overview', I.grid, false],
    ['details', `${d.type_label} Details`, T?.icon ?? 'lock', detF.length],
    ['access', 'Access', 'share', 1 + shares.length],
    ['activity', 'Activity', I.clock, acts.meta?.total ?? null],
  ];

  let body: ReactNode;
  if (tab === 'overview') {
    const due = d.next_rotation_due;
    const left = due ? Math.ceil((new Date(due).getTime() - Date.now()) / 864e5) : 0;
    const plain = fields.filter(f => !f.masked && f.kind !== 'file' && f.value && (f.value === d.url || f.value === d.username));
    body = (
      <>
        {hasSec && secF && (
          <MasterSecretBox danger={crit} icon={<Svg icon="key" size={16} />} label={secF.label} value={shown[secF.key] ?? mask(18, 18)} shown={shown[secF.key] !== undefined}
            note={crit && <><Svg icon="shield" size={12} />Critical credential — handle with care. Reveals and copies are recorded in Activity.</>}
            actions={<>
              {revealBtn(secF.key, !!can?.reveal, 'md')}
              {can?.copy && <MasterIconButton size="md" icon={<Svg icon="copy" size={13} />} label={`Copy ${secF.label}`} onClick={() => copySecret(secF.key)} />}
            </>} />
        )}
        <MasterDetails>
          {kv('Credential ID', <Badge>{d.code}</Badge>)}
          {kv('Type', d.type_label)}
          {kv('Category', d.category_group)}
          {plain.map(f => kv(f.label,
            <MasterDetailText href={f.kind === 'url' && url ? url : undefined}>{f.value}</MasterDetailText>,
            copyBtn(() => copyPlain(f.value!, f.key, f.label), f.label)))}
          {kv('Vault', <Badge>{vault}</Badge>)}
          {kv('Owner', (
            <MasterPersonLine avatar={d.owner.initials} name={d.owner.is_me ? 'You' : d.owner.name} sub={shared ? 'Shared this credential with you' : 'Credential owner'} />
          ))}
          {kv('Your access', <Badge>{d.access?.via === 'share' ? `${VIA_LABEL.share} · ${permLabel}` : VIA_LABEL[d.access?.via ?? 'owner'] ?? 'Access'}</Badge>)}
          {kv('Risk level', <RiskFlag risk={d.risk} />)}
          {d.has_password && kv('Password strength', (
            <StrengthCell row={d} />
          ))}
          {d.twofa !== 'na' && kv('Two-factor (2FA)', d.twofa === 'yes' ? <Badge tone="green" dot>Enabled</Badge> : <Badge tone="grey" dot>Disabled</Badge>)}
          {d.has_password && kv('Password rotation', d.rotation_days ? <b>Every {d.rotation_days} days</b> : <Badge tone="grey">Not set</Badge>)}
          {due && kv('Next rotation due', (
            <>
              <b>{fmtDay(due)}</b>
              {left < 0 ? <Badge tone="crimson" dot>Overdue by {-left} days</Badge> : <Badge tone={left <= 15 ? 'amber' : 'green'} dot>in {left} days</Badge>}
            </>
          ))}
          {kv('Last updated', <><b>{dt(d.updated_at)}</b><MasterDetailNote>by {d.updated_by ?? d.owner.name ?? '—'}</MasterDetailNote></>)}
          {kv('Notes', d.notes && <MasterDetailText multiline>{d.notes}</MasterDetailText>)}
        </MasterDetails>
      </>
    );
  } else if (tab === 'details') {
    const rec = d.recovery;
    const att = d.attachments ?? [];
    body = (
      <>
        {detF.length ? (
          <MasterDetails>
            {detF.map(f => <MasterDetail key={f.key} label={f.label}>{fieldValue(f)}</MasterDetail>)}
          </MasterDetails>
        ) : (
          <MasterPopupEmpty icon={<Svg icon={T?.icon ?? 'lock'} size={20} />} title="No details added">Edit this credential to add {d.type_label} details.</MasterPopupEmpty>
        )}
        {hasXt && (
          <MasterDetails boxed title={<>Recovery &amp; Proof</>} icon={<Svg icon={I.shieldOk} size={13} />}
            foot={extras?.attachments && (
              <>
                <MasterMiniLabel>Attachments · {att.length}</MasterMiniLabel>
                {att.length ? (
                  <MasterFileList>
                    {att.map(f => <MasterFileRow key={f.key} name={f.name} meta={`${bytes(f.size)}${f.at ? ` · ${fmtDay(f.at)}` : ''}`} actions={dlBtn(f.key, f.name)} />)}
                  </MasterFileList>
                ) : <MasterDetailNote none>No files attached — edit the credential to add proof</MasterDetailNote>}
              </>
            )}>
            {extras?.reg_email && kv('Registered email', rec?.reg_email ? <b>{rec.reg_email}</b> : '', copyBtn(() => copyPlain(rec!.reg_email!, 'reg_email', 'Registered email'), 'Registered email'))}
            {extras?.reg_phone && kv('Registered phone', rec?.reg_phone ? <b>{rec.reg_phone}</b> : '', copyBtn(() => copyPlain(rec!.reg_phone!, 'reg_phone', 'Registered phone'), 'Registered phone'))}
            {extras?.recovery_key && kv('Secret / recovery key', rec?.has_recovery_key ? <MasterDetailText masked>{shown.recovery_key ?? mask(14)}</MasterDetailText> : '', (
              <>{revealBtn('recovery_key', !!can?.reveal)}{can?.copy && copyBtn(() => copySecret('recovery_key'), 'Recovery key')}</>
            ))}
          </MasterDetails>
        )}
      </>
    );
  } else if (tab === 'access') {
    body = (
      <>
        <MasterPersonLine card highlight avatar={d.owner.initials} name={d.owner.is_me ? `${d.owner.name ?? 'You'} (You)` : d.owner.name} sub="Credential owner" end={<Badge>Owner · Full control</Badge>} />
        {shared && !d.shares && (
          <MasterPersonLine card avatar={meta ? meta.me.name.split(/\s+/).map(p => p[0]).slice(0, 2).join('').toUpperCase() : 'Y'} name="You" sub={`Shared with you by ${d.owner.name}`} end={<Badge>{permLabel}</Badge>} />
        )}
        {shares.length ? shares.map(s => (
          <MasterPersonLine key={s.id} card name={s.recipient.branch ?? s.recipient.name} end={<Badge>{s.permission_label}</Badge>}
            avatar={s.recipient.type === 'team' ? MasterIcon.users(13) : s.recipient.initials}
            sub={`${s.recipient.branch ? `${s.recipient.name} · ` : ''}${s.expires_at ? `Until ${fmtDay(s.expires_at)}` : 'No expiry'}${s.reason ? ` · ${s.reason}` : ''}`} />
        )) : !shared && (
          <MasterPopupEmpty icon={<Svg icon="share" size={20} />} title="Not shared yet"
            action={can?.share && onShare && <MasterViewButton primary onClick={() => onShare(d.id)}><Svg icon="share" size={14} />Share credential</MasterViewButton>}>
            Only the owner has access to this credential.
          </MasterPopupEmpty>
        )}
      </>
    );
  } else {
    body = acts.loading && !acts.rows.length ? (
      <MasterTimeline plain>{Array.from({ length: 5 }, (_, i) => <Shimmer key={i} width="100%" height={56} radius={12} />)}</MasterTimeline>
    ) : acts.rows.length ? (
      <>
        <MasterTimeline plain>
          {acts.rows.map(a => (
            <MasterTimelineItem key={a.id} icon={<Svg icon={ACT_ICO[a.action] ?? I.clock} size={14} />} title={a.detail || a.label} by={a.actor.is_me ? 'You' : a.actor.name} at={dt(a.at)} />
          ))}
        </MasterTimeline>
        {acts.meta && acts.meta.current_page < acts.meta.last_page && (
          <MasterViewButton disabled={acts.loading} onClick={() => loadActivity(acts.meta!.current_page + 1)}>
            {acts.loading ? 'Loading…' : 'Load more'}
          </MasterViewButton>
        )}
      </>
    ) : (
      <MasterPopupEmpty icon={<Svg icon={I.clock} size={20} />} title="No activity yet">Views, reveals, copies and changes appear here.</MasterPopupEmpty>
    );
  }

  return (
    <>
      <MasterViewDrawer<Tab> stacked className="mk-std" icon={<Svg icon={T?.icon ?? 'lock'} size={24} />} code={d.code} title={d.name}
        subline={url ? <a className="vd-link" href={url} target="_blank" rel="noopener noreferrer" onClick={() => api.event(d.id, 'launch').catch(() => {})}>{d.url}</a> : `${d.type_label} · ${d.category_group}`}
        chips={<>
          <MasterViewStatus glass>{d.code}</MasterViewStatus>
          <MasterViewStatus glass>{d.type_label}</MasterViewStatus>
          <MasterViewStatus glass tone={d.risk === 'low' ? 'ok' : d.risk === 'medium' ? 'warn' : d.risk === 'high' ? 'high' : 'bad'}>{cap(d.risk)} risk</MasterViewStatus>
          <MasterViewStatus glass>{vault}</MasterViewStatus>
        </>}
        tabs={tabs.map(([key, label, ico, count]) => ({ key, label, count, icon: <Svg icon={ico} size={13} /> }))} tab={tab} onTab={setTab}
        footerIcon={<Svg icon="shield" size={14} />} footerMeta={`Updated ${dt(d.updated_at)}`} width={WIDTH}
        onClose={close}
        panels={hasActs && <div className="vd-acts">
          {(fieldLabels || url) && (
            <MasterViewButton primary disabled={!launchTo} onClick={fieldLabels ? launch : openLaunch}
              title={launchTo ? `Open ${launchTo}${fieldLabels && launchRisky ? ` (asks first — ${cap(d.risk)} risk)` : ''}` : `No website or link is saved for this ${d.type_label}`}>
              <Svg icon={I.launch} size={14} />Launch
            </MasterViewButton>
          )}
          {hasSec && secF && (
            <>
              <MasterViewButton disabled={!can?.reveal} title={can?.reveal ? undefined : 'Your access is Use Only'} onClick={() => { setTab('overview'); reveal(secF.key); }}>
                <Svg icon={shown[secF.key] !== undefined ? I.eyeOff : 'eye'} size={14} />{shown[secF.key] !== undefined ? 'Hide' : 'Reveal'}
              </MasterViewButton>
              <MasterViewButton disabled={!can?.copy} title={can?.copy ? undefined : 'Your access does not allow copying'} onClick={() => copySecret(secF.key)}>
                <Svg icon="copy" size={14} />Copy {secF.label}
              </MasterViewButton>
            </>
          )}
          {can?.share && onShare && <MasterViewButton onClick={() => onShare(d.id)}><Svg icon="share" size={14} />Share</MasterViewButton>}
          {(can?.delete || can?.remove) && (
            <MasterViewButton className="is-del" title={can?.remove ? 'Remove from your vault' : 'Move to Bin'} aria-label={can?.remove ? 'Remove from your vault' : 'Move to Bin'} onClick={() => setBinAsk(true)}><Svg icon={I.bin} size={14} /></MasterViewButton>
          )}
        </div>}
        actions={can?.edit && onEdit && (
          <MasterViewButton primary onClick={() => onEdit(d.id, reusable(d, loadedAt.current) ? d : undefined)}><Svg icon={I.edit} size={13} />Edit Credential</MasterViewButton>
        )}>
        <div className="cvx"><div className="vd-pane">{body}</div></div>
      </MasterViewDrawer>
      {binAsk && (
        <BinConfirm row={d} onClose={() => setBinAsk(false)} onDone={() => { setBinAsk(false); onChanged?.(); onClose(); }} />
      )}
      {launchAsk && (
        <ConfirmModal
          icon={`<path d="${I.launch}"/>`}
          title={`Open this ${cap(d.risk)} risk credential?`}
          sub="The site opens in a new tab and the launch is recorded in the activity log."
          cred={{ icon: T?.icon, name: d.name, code: d.code, meta: d.type_label, risk: d.risk }}
          points={[
            { icon: `<path d="${I.launch}"/>`, title: 'Opens', text: <b>{launchTo}</b> },
            { icon: IC.shield, title: `${cap(d.risk)} risk`, text: 'Check you are on the right site before you sign in with these details.' },
          ]}
          confirmLabel="Open site"
          confirmIcon={`<path d="${I.launch}"/>`}
          onConfirm={() => { setLaunchAsk(false); openLaunch(); }}
          onClose={() => setLaunchAsk(false)}
        />
      )}
    </>
  );
}
