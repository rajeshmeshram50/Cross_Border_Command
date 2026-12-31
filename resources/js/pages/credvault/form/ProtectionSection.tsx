import { useEffect, useRef, useState, type ReactNode } from 'react';
import QRCode from 'qrcode';
import {
  MasterChoice, MasterChoices, MasterCodeInput, MasterCopyBar, MasterField, MasterInput, MasterPopupButton, MasterSwitchRow, MasterFieldNote,
  MasterFormGrid, MasterPersonLine, MasterPopupCard, MkPill, MkSpin,
} from '../../../components/master-kit';
import { Svg } from '../shared';
export const CP_I = {
  lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  admin: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M9 12l2 2 4-4"/>',
  mgr: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M16 11l2 2 4-4"/>',
  phone: '<rect x="5" y="2" width="14" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
  clock: '<circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/>',
  users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/>',
  mail: '<path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/>',
};

function StepToggle({ on, onChange, disabled, title }: { on: boolean; onChange: (v: boolean) => void; disabled?: boolean; title?: string }) {
  return <MasterSwitchRow on={on} text={on ? 'Required' : 'Off'} title={title} disabled={disabled} onChange={onChange} />;
}

/** Green "App linked" / amber "Not linked yet" / grey "off" pill. */
function StateChip({ tone, icon, children }: { tone: 'ok' | 'no' | 'off'; icon?: string; children: ReactNode }) {
  return <MkPill dot={!icon} tone={tone === 'ok' ? 'green' : tone === 'no' ? 'amber' : 'grey'} icon={icon && <Svg d={icon} />}>{children}</MkPill>;
}

function Row({ n, ico, t, d, extra, toggle, panel }: { n: number; ico: string; t: string; d: string; extra?: ReactNode; toggle?: ReactNode; panel?: ReactNode }) {
  return (
    <>
      <MasterPersonLine card avatar={<Svg d={ico} size={14} />} name={`${n}. ${t}`} sub={d} end={<>{extra}{toggle}</>} />
      {panel}
    </>
  );
}

export interface AuthState {
  secret: string | null; display: string; uri: string; loading: boolean; failed: string | null;
  linkedOnServer: boolean;
  verified: boolean;
  code: string;
  error: string;
}
export const AUTH_EMPTY: AuthState = { secret: null, display: '', uri: '', loading: false, failed: null, linkedOnServer: false, verified: false, code: '', error: '' };

export const authLinked = (a: AuthState) => a.linkedOnServer || a.verified;

export function AuthChip({ a }: { a: AuthState }) {
  const ok = authLinked(a);
  return <StateChip tone={ok ? 'ok' : 'no'} icon={ok ? CP_I.check : undefined}>{ok ? 'App linked' : 'Not linked yet'}</StateChip>;
}

/** The form keeps a code as one text, a space for each empty box. */
function Digits({ code, onCode, onEnter, bad, small }: { code: string; onCode: (c: string) => void; onEnter: () => void; bad: boolean; small?: boolean }) {
  return (
    <MasterCodeInput size={small ? 'sm' : 'md'} invalid={bad} value={code.padEnd(6, ' ').slice(0, 6).split('').map(d => d.trim())}
      onChange={v => onCode(v.map(d => d || ' ').join(''))} onEnter={onEnter} />
  );
}

export function CodeRow({ ico, title, label, code, onCode, onSubmit, btn, busy, error }: {
  ico: string; title: string; label: ReactNode; code: string; onCode: (c: string) => void; onSubmit: () => void; btn: string; busy?: boolean; error?: string;
}) {
  return (
    <>
      <MasterPersonLine avatar={<Svg d={ico} size={14} />} name={title} sub={label} />
      <div className="d-flex flex-wrap align-items-center gap-2">
        <Digits small code={code} onCode={onCode} onEnter={onSubmit} bad={!!error} />
        <MasterPopupButton primary busy={busy} onClick={onSubmit}><Svg d={CP_I.check} />{busy ? 'Checking…' : btn}</MasterPopupButton>
      </div>
      {error && <MasterFieldNote tone="error">{error}</MasterFieldNote>}
    </>
  );
}

const AUTH_APPS = ['Google Authenticator', 'Microsoft Authenticator', 'Authy', 'Zoho OneAuth', '1Password'];

export function AuthBox({ a, onRelink, onRetry, onCopyKey, onCode, onVerify, verifying }: {
  a: AuthState; onRelink: () => void; onRetry: () => void; onCopyKey: () => void;
  onCode: (c: string) => void; onVerify: () => void; verifying: boolean;
}) {
  const [svg, setSvg] = useState('');

  useEffect(() => {
    let on = true;
    if (!a.uri) { setSvg(''); return; }
    QRCode.toString(a.uri, { type: 'svg', width: 160, margin: 2, errorCorrectionLevel: 'M' }).then(s => { if (on) setSvg(s); }).catch(() => { if (on) setSvg(''); });
    return () => { on = false; };
  }, [a.uri]);

  if (authLinked(a)) {
    return (
      <MasterPersonLine card highlight avatar={<Svg d={CP_I.check} />} name="Authenticator app linked"
        sub={a.verified
          ? 'Code verified — the app is linked to this credential when you save. A 6-digit code will then be required each time it is revealed.'
          : 'A 6-digit code from your authenticator app will be required each time this credential is revealed.'}
        end={<MasterPopupButton onClick={onRelink}>Re-link app</MasterPopupButton>} />
    );
  }
  if (a.loading || (!a.secret && !a.failed)) {
    return <MasterFieldNote icon={<MkSpin />}>Preparing a setup key for your authenticator app…</MasterFieldNote>;
  }
  if (a.failed) {
    return (
      <MasterPersonLine card avatar={<Svg d={CP_I.phone} />} name="Could not prepare the setup key" sub={a.failed}
        end={<MasterPopupButton onClick={onRetry}>Try again</MasterPopupButton>} />
    );
  }

  const step = (n: number, h: string, t: ReactNode) => <MasterPersonLine avatar={n} name={h} sub={t} />;

  return (
    <MasterFormGrid cols={3}>
      <MasterPopupCard title="Scan with your app" sub="Works with any authenticator app"
        icon={<Svg d='<path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2"/><line x1="7" y1="12" x2="17" y2="12"/>' />}>
        <div className="d-flex flex-column align-items-center gap-2">
          <div dangerouslySetInnerHTML={{ __html: svg }} />
          <div className="d-flex flex-wrap justify-content-center gap-1">{AUTH_APPS.map(n => <MkPill key={n} icon={<Svg d={CP_I.check} sw={3} />}>{n}</MkPill>)}</div>
        </div>
      </MasterPopupCard>
      <MasterPopupCard icon={<Svg d={CP_I.phone} />} title="Link your authenticator app" sub="Three steps, once per credential">
        <div className="cv-pop">
          {step(1, 'Open your authenticator app', 'Tap + or Add account')}
          {step(2, 'Scan this QR code', 'Or choose “Enter a setup key” and type the key below')}
          {step(3, 'Enter the 6-digit code', 'The app shows a new code for Kryptone every 30 seconds — then press Verify & link')}
          <MasterCopyBar label="Setup key" value={a.display} onCopy={onCopyKey}
            icon={<Svg d='<circle cx="7.5" cy="15.5" r="4.5"/><path d="M10.7 12.3 21 2"/><path d="M17 6l3 3"/>' size={14} />} />
          <MasterFieldNote icon={<Svg d={CP_I.users} />}>Shared with a team? Scan this QR code on the phone of everyone who should be able to open this credential.</MasterFieldNote>
        </div>
      </MasterPopupCard>
      <MasterPopupCard icon={<Svg d={CP_I.check} />} title="Verify your app" sub="Enter the code shown in the app" fieldKey="totp_code">
        <div className="d-flex flex-column align-items-center gap-2">
          <Digits small code={a.code} onCode={onCode} onEnter={onVerify} bad={!!a.error} />
          <MasterPopupButton primary busy={verifying} onClick={onVerify}><Svg d={CP_I.check} />{verifying ? 'Checking…' : 'Verify & link'}</MasterPopupButton>
          {a.error && <MasterFieldNote tone="error">{a.error}</MasterFieldNote>}
          <MasterFieldNote icon={<Svg d={CP_I.clock} />}>Codes refresh every 30 seconds</MasterFieldNote>
        </div>
      </MasterPopupCard>
    </MasterFormGrid>
  );
}

export interface GmailState {
  token: string | null; sentTo: string; sending: boolean; wait: number;
  code: string; verifying: boolean; verified: boolean; error: string;
}
export const GMAIL_EMPTY: GmailState = { token: null, sentTo: '', sending: false, wait: 0, code: '', verifying: false, verified: false, error: '' };

export interface TwofaPickerProps {
  method: 'google' | 'email'; readOnly: boolean; authBox: ReactNode;
  /** The chosen method's code is verified: freeze the choice (as in read-only), keep its details below. */
  locked?: boolean;
  onMethod: (m: 'google' | 'email') => void;
  gmail: string; gmailOk: boolean; gmailErr?: string; onGmail: (v: string) => void;
  gm: GmailState; onSend: () => void; onGmCode: (c: string) => void; onGmVerify: () => void;
}

export function TwofaCard({ chip, ...p }: TwofaPickerProps & { chip: { ok: boolean; text: string } }) {
  const { method, readOnly } = p;
  return (
    <>
      <MasterPersonLine card avatar={<Svg d={CP_I.admin} size={14} />} name="Two-factor authentication on Kryptone"
        sub="Each time someone opens this credential or copies its password, Kryptone asks for a 6-digit code — from an authenticator app or sent to Gmail."
        end={readOnly
          ? <StateChip tone="ok" icon={CP_I.lock}>{method === 'email' ? 'Gmail' : 'Authenticator app'} · selected</StateChip>
          : <StateChip tone={chip.ok ? 'ok' : 'no'} icon={chip.ok ? CP_I.check : undefined}>{chip.text}</StateChip>} />
      <TwofaPicker {...p} />
    </>
  );
}

export function TwofaPicker({ method, readOnly, locked, authBox, onMethod, gmail, gmailOk, gmailErr, onGmail, gm, onSend, onGmCode, onGmVerify }: TwofaPickerProps) {
  const frozen = readOnly || !!locked;
  const step = (n: number, h: string, t: ReactNode) => <MasterPersonLine avatar={n} name={h} sub={t} />;
  const opts: { m: 'google' | 'email'; t: string; d: string; ro: string; ico: string }[] = [
    { m: 'google', t: 'Authenticator app', d: 'Scan a QR code once — Google / Microsoft Authenticator, Authy …', ro: 'Code from the linked authenticator app', ico: CP_I.phone },
    { m: 'email', t: 'Gmail', d: 'A 6-digit code is emailed to a Gmail address each time', ro: 'Code emailed to a Gmail address', ico: CP_I.mail },
  ];
  return (
    <>
      <MasterField label={frozen ? 'Code method' : 'How should Kryptone ask for the code?'}>
        <MasterChoices>
          {opts.map(o => {
            const on = o.m === method;
            return (
              <MasterChoice key={o.m} icon={<Svg d={o.ico} />} tag={frozen && on ? 'Selected' : undefined} title={o.t} desc={frozen ? o.ro : o.d}
                selected={on} disabled={frozen && !on} onSelect={() => { if (!on && !frozen) onMethod(o.m); }} />
            );
          })}
        </MasterChoices>
      </MasterField>
      {!readOnly && method === 'google' && authBox}
      {!readOnly && method === 'email' && (
        <MasterFormGrid cols={2}>
          <MasterPopupCard icon={<Svg d={CP_I.mail} />} title="Gmail" sub="The inbox that receives the codes">
            <div className="cv-pop">
              <MasterField label="Gmail address" required icon={<Svg icon="mail" size={14} />} error={gmailErr} fieldKey="twofa_email">
                <div className="d-flex gap-2">
                  <MasterInput id="k2Gmail" type="email" lowercase placeholder="name@company.com" autoComplete="off" maxLength={191}
                    value={gmail} onChange={e => onGmail(e.target.value)} />
                  {!gm.verified && (
                    <MasterPopupButton busy={gm.sending} onClick={onSend} disabled={!gmailOk || gm.wait > 0}>
                      {gm.sending ? 'Sending…' : gm.wait > 0 ? `Resend in ${gm.wait}s` : gm.token ? 'Resend code' : 'Send code'}
                    </MasterPopupButton>
                  )}
                </div>
              </MasterField>
              {gm.verified ? (
                <MasterFieldNote tone="ok" icon={<Svg d={CP_I.check} />}>Gmail verified — {gm.sentTo} is linked when you save.</MasterFieldNote>
              ) : gm.token && (
                <div className="cv-pop" data-field="email_otp_code">
                  <CodeRow ico={CP_I.mail} title="Verify Gmail" label={`Code sent to ${gm.sentTo}`} code={gm.code} onCode={onGmCode} onSubmit={onGmVerify}
                    btn="Verify" busy={gm.verifying} error={gm.error} />
                </div>
              )}
            </div>
          </MasterPopupCard>
          <MasterPopupCard icon={<Svg d={CP_I.lock} />} title="How it works" sub="What happens each time it is opened">
            <div className="cv-pop">
              {step(1, 'Someone opens or copies this credential', 'Kryptone sends a 6-digit code to this Gmail inbox')}
              {step(2, 'They enter the code', 'It works once and expires after 5 minutes')}
              {step(3, 'The credential opens for 5 minutes', 'Every code sent and used is logged')}
              <MasterFieldNote icon={<Svg d={CP_I.users} />}>Shared with a team? Use a Gmail inbox everyone who opens this credential can read.</MasterFieldNote>
            </div>
          </MasterPopupCard>
        </MasterFormGrid>
      )}
    </>
  );
}

export interface ProtectionValue {
  admin: boolean; manager: boolean; otp: boolean;
}

export function ProtectionBody({ v, set, policy, hasMain, twofaOn, mainChip, auth, authBox, picker, errors }: {
  v: ProtectionValue; set: (p: Partial<ProtectionValue>) => void;
  policy: { admin: boolean; manager: boolean; otp: boolean };
  hasMain: boolean; twofaOn: boolean;
  mainChip: { ok: boolean; text: string };
  auth: AuthState; authBox: ReactNode;
  picker?: ReactNode;
  errors: Record<string, string>;
}) {
  const off = 'Turned off by the CredVault policy';
  const linkChip = <StateChip tone={mainChip.ok ? 'ok' : 'no'} icon={mainChip.ok ? CP_I.check : undefined}>{mainChip.text}</StateChip>;
  const step3Chip = hasMain ? (twofaOn ? linkChip : <StateChip tone="off">2FA field is off</StateChip>)
    : !v.otp ? null : picker ? linkChip : <AuthChip a={auth} />;

  return (
    <div className="cv-pop mk-span-full">
      <div data-field="lock_admin">
        <Row n={1} ico={CP_I.admin} t="Request access to Vault Admin"
          d="The Vault Admin for this credential's branch (the Branch Admin) must approve, with a reason and a time window. Resolved when access is requested."
          toggle={<StepToggle on={v.admin && policy.admin} disabled={!policy.admin} title={policy.admin ? undefined : off} onChange={x => set({ admin: x })} />} />
      </div>
      <div data-field="lock_manager">
        <Row n={2} ico={CP_I.mgr} t="Request approval from Manager"
          d="After the Vault Admin approves, the requester's own reporting manager must also approve. Resolved per requester when access is requested."
          toggle={<StepToggle on={v.manager && policy.manager} disabled={!policy.manager} title={policy.manager ? undefined : off} onChange={x => set({ manager: x })} />} />
      </div>
      {hasMain ? (
        <Row n={3} ico={CP_I.phone} t="2FA — Authenticator app or Gmail"
          d="Uses the “2FA” field in this form — switch it on and choose an authenticator app or Gmail. A 6-digit code is then needed before this credential opens."
          extra={step3Chip} />
      ) : (
        <Row n={3} ico={CP_I.phone} t={picker ? '2FA — Authenticator app or Gmail' : '2FA — Authenticator app'}
          d={picker
            ? 'A 6-digit code — from an authenticator app or sent to Gmail — is needed before the credential opens. Choose one below.'
            : 'A 6-digit code from Google / Microsoft Authenticator is needed before the credential opens. Link the app below.'}
          extra={step3Chip}
          toggle={<StepToggle on={v.otp && policy.otp} disabled={!policy.otp} title={policy.otp ? undefined : off} onChange={x => set({ otp: x })} />}
          panel={v.otp && policy.otp ? (picker ?? authBox) : null} />
      )}
      {(errors.lock_admin || errors.lock_admin_user_id || errors.lock_manager_user_id) && (
        <MasterFieldNote tone="error">{errors.lock_admin || errors.lock_admin_user_id || errors.lock_manager_user_id}</MasterFieldNote>
      )}
      <MasterFieldNote icon={<Svg d={CP_I.lock} />}>
        Steps run in this order every time someone tries to reveal or copy this credential. Access locks again when the approved window ends.
      </MasterFieldNote>
    </div>
  );
}
