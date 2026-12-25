import { useState } from 'react';
import { useToast } from '../../../contexts/ToastContext';
import { cvApi, CvApiError, type Loose } from '../cvApi';
import { MasterChoice, MasterChoices, MasterField, MasterFieldNote, MasterFormGrid, MasterInput, MasterPopupAction, MasterPopupButton, MasterPopupCard, MasterPopupNote } from '../../../components/master-kit';
import { CvPopup, CvSwitch, Svg, errMsg, useCvMeta } from '../shared';
import { IR_I } from './irShared';

type Fmt = 'xlsx' | 'csv';
type Scope = 'mine' | 'team' | 'all';
const FMTS: [Fmt, string, string, string, string][] = [
  ['xlsx', 'Excel', '.xlsx', 'Opens in Excel & Google Sheets', IR_I.sheet],
  ['csv', 'CSV', '.csv', 'For other password managers', IR_I.file],
];
const SCOPES: [Scope, string, string, string][] = [
  ['mine', 'My Vault', 'Credentials you own', IR_I.user],
  ['team', 'Team Vault', 'Shared with your teams', IR_I.team],
  ['all', 'All vaults', 'Everything you manage', IR_I.db],
];
const LV = ['none', 'weak', 'fair', 'good', 'strong'];
const LBL = ['', 'Weak', 'Fair', 'Good', 'Strong'];

function pwScore(p: string): number {
  if (!p) return 0;
  let s = 0;
  if (p.length >= 8) s++;
  if (/[a-z]/.test(p) && /[A-Z]/.test(p)) s++;
  if (/\d/.test(p)) s++;
  if (/[^A-Za-z0-9]/.test(p)) s++;
  if (p.length < 8) s = Math.min(s, 1);
  if (p.length >= 14 && s === 3) s = 4;
  return Math.max(1, s);
}

export interface BackupInfo { scopes: Loose[]; columns: Loose | null; lock_note: string }

export default function BackupModal({ info, infoError = '', infoLoading = false, onRetry, onDone, onClose }: {
  info: BackupInfo | null;
  infoError?: string; infoLoading?: boolean; onRetry?: () => void;
  onDone: () => void;
  onClose: () => void;
}) {
  const toast = useToast();
  const { meta } = useCvMeta();
  const [fmt, setFmt] = useState<Fmt>('xlsx');
  const [scope, setScope] = useState<Scope>('mine');
  const [withPw, setWithPw] = useState(true);
  const [lock, setLock] = useState(true);
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [acct, setAcct] = useState('');
  const [show, setShow] = useState<Record<string, boolean>>({});
  const [err, setErr] = useState<CvApiError | null>(null);
  const [busy, setBusy] = useState(false);

  const F = FMTS.find(f => f[0] === fmt)!;
  const canLock = fmt === 'xlsx';
  const locked = lock && canLock;
  const countOf = (k: Scope): number | null => {
    const s = info?.scopes.find(x => x.scope === k);
    return s ? Number(s.count) : null;
  };
  const n = countOf(scope);
  const scopeLabel = SCOPES.find(x => x[0] === scope)?.[1] ?? 'this vault';
  const emptyMsg = n === 0 ? `0 credentials found in ${scopeLabel} — there is nothing to download. Choose another vault.` : null;
  const score = pwScore(pw);
  const ferr = (k: string) => err?.field(k);
  const clearErr = () => setErr(null);

  const create = async () => {
    setErr(null);
    if (emptyMsg) { toast.warning(`Can't download an empty backup`, emptyMsg); return; }
    if (!locked && withPw && !acct) { setErr(new CvApiError('Enter your account password to download readable passwords.', 422, { account_password: ['Enter your account password to download readable passwords.'] })); return; }
    if (locked && pw.length < 8) { setErr(new CvApiError('Choose a password of at least 8 characters.', 422, { password: ['Choose a password of at least 8 characters.'] })); return; }
    setBusy(true);
    try {
      const r = await cvApi.backup({
        format: fmt, scope, include_passwords: withPw, lock: locked,
        ...(locked ? { password: pw, password_confirmation: pw2 } : withPw ? { account_password: acct } : {}),
      });
      const code = r.headers['x-credvault-code'] ?? '';
      const items = Number(r.headers['x-credvault-items'] ?? n ?? 0);
      const withheld = Number(r.headers['x-credvault-withheld'] ?? 0);
      toast.success(`${code ? `${code} · ` : ''}${items} credentials downloaded as ${F[1]}${locked ? ' · password locked' : ''}`,
        withheld ? `${withheld} protected secret${withheld > 1 ? 's were' : ' was'} left out — they open through an unlock, not a file.` : undefined);
      setPw(''); setPw2(''); setAcct('');
      onDone();
      onClose();
    } catch (e) {
      const ae = e instanceof CvApiError ? e : new CvApiError(errMsg(e));
      if (ae.field('password_confirmation')) ae.message = 'The two passwords don’t match. This attempt was recorded.';
      setErr(ae);
      setBusy(false);
      onDone();
    }
  };
  const pwInput = (k: string, placeholder: string, autoComplete: string, value: string, set: (v: string) => void) => (
    <div className="crd-pw">
      <MasterInput className="crd-pw__in" type={show[k] ? 'text' : 'password'} placeholder={placeholder} autoComplete={autoComplete} value={value}
        onChange={e => { set(e.target.value); clearErr(); }} />
      <span className="crd-pw__btns">
        <button type="button" data-h40="skip" className="crd-pw__b" aria-label={show[k] ? 'Hide' : 'Show'} onClick={() => setShow(s => ({ ...s, [k]: !s[k] }))}>
          <Svg d={show[k] ? IR_I.eyeoff : IR_I.eye} size={14} />
        </button>
      </span>
    </div>
  );

  return (
    <CvPopup size="narrow" width={760} icon={IR_I.db} title="Download backup" busy={busy} onClose={onClose}
      sub="Choose the format, the vault and how to protect the file."
      footerStart={<MasterPopupNote icon={<Svg d={IR_I.hist} size={12} />}>Every download is recorded in the backup history and in Audit Logs</MasterPopupNote>}
      footer={<>
        <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
        <MasterPopupButton primary busy={busy} onClick={create} disabled={n === null} aria-disabled={!!emptyMsg || undefined} title={emptyMsg ?? undefined}>
          <Svg d={IR_I.down} />{busy ? 'Preparing…' : `Download ${F[1]} Backup${locked ? ' · Locked' : ''}`}
        </MasterPopupButton>
      </>}>
      <form className="cv-pop" autoComplete="off" noValidate onSubmit={e => e.preventDefault()}>
        <input type="text" name="username" autoComplete="username" tabIndex={-1} aria-hidden="true" className="ir-ac-trap" />
        <MasterPopupCard icon={<Svg d={IR_I.file} />} title="Choose a format" sub="The file type you want to download">
          <MasterChoices>
            {FMTS.map(f => (
              <MasterChoice key={f[0]} icon={<Svg d={f[4]} />} tag={f[2]} title={f[1]} desc={f[3]} selected={fmt === f[0]} onSelect={() => { setFmt(f[0]); clearErr(); }} />
            ))}
          </MasterChoices>
          {ferr('format') && <span className="cv-ferr">{ferr('format')}</span>}
        </MasterPopupCard>
        <MasterPopupCard icon={<Svg d={IR_I.db} />} title="Choose what to include" sub="Pick the vault and whether passwords are in the file">
          <div className="cv-ch3">
            <MasterChoices>
              {SCOPES.map(s => {
                const c = countOf(s[0]);
                return (
                  <MasterChoice key={s[0]} icon={<Svg d={s[3]} />} title={s[1]} desc={c === null ? s[2] : `${c} credentials`} selected={scope === s[0]} onSelect={() => { setScope(s[0]); clearErr(); }} />
                );
              })}
            </MasterChoices>
          </div>
          {emptyMsg
            ? <div className="ix-note is-warn ix-empty-scope" role="alert"><Svg d={IR_I.warn} size={13} /><span>{emptyMsg}</span></div>
            : ferr('scope') && <span className="cv-ferr">{ferr('scope')}</span>}
          <CvSwitch on={withPw} text="Include passwords" sub={withPw ? 'Passwords are written into the file' : 'Only names, usernames and links — no passwords'}
            onChange={v => { setWithPw(v); clearErr(); }} />
        </MasterPopupCard>
        <MasterPopupCard icon={<Svg d={IR_I.lock} />} title="Lock the file with a password" sub="Anyone opening the backup will be asked for it">
          <CvSwitch on={locked} disabled={!canLock} text={locked ? 'Password lock is on' : 'Password lock is off'}
            sub={!canLock ? 'A CSV file can’t hold a password — choose Excel to lock the backup' : locked ? 'The Excel file itself is locked — Excel asks for this password when it opens' : 'The file can be opened by anyone who has it'}
            onChange={v => { setLock(v); clearErr(); }} />
          {ferr('lock') && <span className="cv-ferr">{ferr('lock')}</span>}

          {locked ? (
            <>
              <MasterFormGrid cols={2}>
                <MasterField label="Backup password" required error={ferr('password')}>
                  {pwInput('pw', 'At least 8 characters', 'new-password', pw, setPw)}
                <div className={`ix-meter ix-meter--${LV[score]}`}><div><i /><i /><i /><i /></div><span>{pw ? (meta?.strengths?.[score] ?? LBL[score]) : 'Use 8+ characters with letters, numbers & symbols'}</span></div>
                </MasterField>
                <MasterField label="Confirm password" required error={ferr('password_confirmation')}>
                  {pwInput('pw2', 'Type it again', 'new-password', pw2, setPw2)}
                  {pw2 && <MasterFieldNote tone={pw2 === pw ? 'ok' : 'error'}>{pw2 === pw ? 'Passwords match' : 'Passwords don’t match'}</MasterFieldNote>}
                </MasterField>
              </MasterFormGrid>
            <div className="ix-note"><Svg d={IR_I.warn} size={13} /><span>Keep this password safe — CredVault does not store it, so a lost password cannot be recovered.</span></div>
            </>
          ) : (
            <>
              <div className="ix-note is-warn"><Svg d={IR_I.warn} size={13} /><span>{withPw ? 'Without a lock, the passwords in this file can be read by anyone who gets it.' : 'This file has no passwords, but it still lists your accounts and usernames.'}</span></div>
              {withPw && (
                <MasterField label="Your account password" required error={ferr('account_password')}>
                  {pwInput('acct', 'Confirm it’s you to download readable passwords', 'current-password', acct, setAcct)}
                </MasterField>
              )}
            </>
          )}
        </MasterPopupCard>
        {err && <div className="ir-err">{err.message}</div>}
        {!info && infoError && (
          <div className="ir-err">
            Could not load the backup options — {infoError}{' '}
            {onRetry && <MasterPopupAction busy={infoLoading} onClick={onRetry}>{infoLoading ? 'Retrying…' : 'Retry'}</MasterPopupAction>}
          </div>
        )}
      </form>
    </CvPopup>
  );
}
