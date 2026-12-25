import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useToast } from '../../../contexts/ToastContext';
import { cvApi, CvApiError, type Attachment, type CredentialDetail, type FieldDef, type Loose, type Meta, type Risk, type TypeDef } from '../cvApi';
import {
  MasterAutoInput, MasterDateField, MasterField, MasterFieldNote, MasterFile, MasterFormGrid, MasterInput, MasterPopupButton, MasterPopupCard, MasterPopupNote, MasterRequiredMark, MasterTextarea,
} from '../../../components/master-kit';
import ExpiryPicker from './ExpiryPicker';
import { CvPopup, CvSwitch, RiskFlag, Svg, bytes, copyText, errMsg } from '../shared';
import CrdSelect, { type CrdOption } from './CrdSelect';
import {
  DOMAIN_CHARS, HOLDER_CHARS, HOST_CHARS, PHONE_CHARS, STR_LBL, checkField, emailError, fieldMax, fieldSpan, fillRows, hasTwofaSwitch, phoneError,
  secretIsPassword, strengthOf,
} from './formHelpers';
import { quickPassword } from '../generator';
import {
  AUTH_EMPTY, AuthBox, CP_I, GMAIL_EMPTY, ProtectionBody, TwofaCard, TwofaPicker, authLinked,
  type AuthState, type GmailState, type ProtectionValue,
} from './ProtectionSection';

export interface FormInit {
  critical?: boolean; prefillPassword?: string; scope?: 'personal' | 'team'; departmentId?: number | null;
}

const SHIELD_CHECK = '<path d="M9 12l2 2 4-4M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>';
const EYE_OFF = '<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19M14.12 14.12a3 3 0 1 1-4.24-4.24M1 1l22 22"/>';
const KEEP = 'Leave blank to keep the saved value';

function normKey(k: string): string {
  if (k.startsWith('files.')) return 'fields.' + k.slice(6);
  if (/^attachments\.\d+$/.test(k) || k.startsWith('remove_attachments')) return 'attachments';
  if (k === 'totp_secret') return 'totp_code';
  return k;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const shiftDay = (iso: string, n: number) => {
  const [y, m, d] = iso.split('-').map(Number);
  const t = new Date(y, m - 1, d + n);
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
};
const isoOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const adultCutoff = () => {
  const t = new Date();
  const d = new Date(t.getFullYear() - 18, t.getMonth(), t.getDate());
  if (d.getMonth() !== t.getMonth()) d.setDate(0);
  return isoOf(d);
};
const dobError = (v: string) =>
  !ISO_DAY.test(v) ? null
    : v >= isoOf(new Date()) ? 'Date of birth cannot be today or a future date'
    : v > adultCutoff() ? 'You must be at least 18 years old' : null;

const expiryError = (issue: string, expiry: string) =>
  ISO_DAY.test(issue) && ISO_DAY.test(expiry) && expiry <= issue
    ? (expiry === issue ? 'Date of Expiry cannot be the same as the Date of Issue' : 'Date of Expiry must be later than the Date of Issue')
    : null;

type IdRule = { clean: (raw: string) => string; max: number; numeric?: boolean; ph?: string; error: (v: string) => string | null };
const oneSpace = (s: string) => s.replace(/^ +/, '').replace(/ {2,}/g, ' ');
const ID_RULES: Record<string, IdRule> = {
  driver: {
    clean: raw => oneSpace(raw.toUpperCase().replace(/[^A-Z0-9 ]/g, '')), max: 19,
    error: v => {
      const c = v.replace(/\s/g, '');
      if (!/^[A-Za-z0-9]+$/.test(c)) return 'License number can have letters and numbers only';
      if (c.length < 15 || c.length > 16) return 'License number must be 15–16 characters, e.g. MH12 20110012345';
      if (!/[A-Za-z]/.test(c) || !/\d/.test(c)) return 'License number must include both letters and numbers';
      return null;
    },
  },
  Aadhaar: {
    clean: raw => oneSpace(raw.replace(/[^\d ]/g, '')), max: 14, numeric: true, ph: 'e.g. 1234 5678 9012',
    error: v => {
      const c = v.replace(/\s/g, '');
      if (!/^\d+$/.test(c)) return 'Aadhaar number can have digits only';
      return c.length === 12 ? null : 'Aadhaar number must be exactly 12 digits';
    },
  },
  PAN: {
    clean: raw => raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10), max: 10, ph: 'e.g. ABCDE1234F',
    error: v => {
      if (!/^[A-Za-z0-9]+$/.test(v)) return 'PAN can have letters and numbers only';
      if (v.length !== 10) return 'PAN must be exactly 10 characters, e.g. ABCDE1234F';
      return /^[A-Z]{5}\d{4}[A-Z]$/i.test(v) ? null : 'PAN must be 5 letters, 4 digits and 1 letter, e.g. ABCDE1234F';
    },
  },
};
const idRuleFor = (type: string, key: string, idtype?: string): IdRule | null =>
  key !== 'number' ? null : type === 'driver' ? ID_RULES.driver : type === 'govid' && idtype ? ID_RULES[idtype] ?? null : null;

const Err = ({ msg }: { msg?: string }) => (msg ? <span className="cv-ferr">{msg}</span> : null);
const SPAN = ['', '', 'mk-span-2', 'mk-span-3', 'cv-full'];

type Item = { span: number; render: (cls: string) => ReactNode };
function Section({ ico, title, sub, items, after }: { ico: string; title: string; sub: string; after?: ReactNode; items: Item[] }) {
  const spans = fillRows(items.map(i => i.span));
  return (
    <MasterPopupCard icon={<Svg icon={ico} />} title={title} sub={sub}>
      <MasterFormGrid cols={4}>{items.map((it, i) => <Fragment key={i}>{it.render(SPAN[spans[i]] ?? '')}</Fragment>)}</MasterFormGrid>
      {after}
    </MasterPopupCard>
  );
}

const OTP_EMAIL_MSG = 'Enter a valid email address, e.g. name@company.com';
const otpEmailOk = (v: string) => !!v.trim() && !emailError(v);
const PROTECT_HINT ='Only the owner or a Vault Admin can change this.';

const fileIco = (n: string) => {
  const e = (n.split('.').pop() || '').toLowerCase();
  return /^(png|jpe?g|gif|webp)$/.test(e) ? 'img' : e === 'pdf' ? 'pdf' : /^(xlsx?|csv)$/.test(e) ? 'xls' : 'doc';
};

export default function CredentialForm({ meta, T, detail, init, preview = false, onClose, onSaved, onChangeType }: {
  meta: Meta; T: TypeDef; detail: CredentialDetail | null; init: FormInit;
  preview?: boolean;
  onClose: () => void; onSaved: (c: CredentialDetail) => void; onChangeType?: () => void;
}) {
  const toast = useToast();
  const pol = meta.policy;
  const editing = !!detail;
  const locked = editing && !detail!.fields;
  const canProtect = !editing || !!detail!.can?.edit_protection;
  const isPw = secretIsPassword(T);
  const toggleField = T.fields.find(f => f.key === 'twofa' && f.kind === 'toggle');
  const ex = T.extras;
  const dField = useMemo(() => new Map((detail?.fields ?? []).map(f => [f.key, f])), [detail]);
  const prefillKey = !editing && init.prefillPassword
    ? (T.fields.find(f => f.kind === 'password') ?? T.fields.find(f => f.kind === 'secret'))?.key ?? null
    : null;
  const startCritical = !editing && !!init.critical;

  const [vals, setVals] = useState<Record<string, string>>(() => {
    const v: Record<string, string> = {};
    T.fields.forEach(f => {
      if (f.kind === 'file') return;
      if (f.kind === 'toggle') v[f.key] = detail?.twofa === 'yes' ? 'yes' : 'no';
      else v[f.key] = detail ? (detail.all_values?.[f.key] ?? (!f.secret || preview ? dField.get(f.key)?.value : null) ?? '') : '';
    });
    if (prefillKey) v[prefillKey] = init.prefillPassword!;
    return v;
  });
  const [name, setName] = useState(detail?.name ?? '');
  const [risk, setRisk] = useState<Risk>(detail?.risk ?? (init.critical ? 'critical' : T.risk === 'critical' ? 'high' : T.risk));
  const [rotation, setRotation] = useState(detail ? String(detail.rotation_days ?? '') : String(pol.rotation_default ?? ''));
  const [twofa, setTwofa] = useState(detail?.twofa === 'yes');
  const [notes, setNotes] = useState(detail?.notes ?? '');
  const [regEmail, setRegEmail] = useState(detail?.recovery?.reg_email ?? '');
  const [regPhone, setRegPhone] = useState(detail?.recovery?.reg_phone ?? '');
  const [rkey, setRkey] = useState(detail?.all_values?.recovery_key ?? detail?.recovery?.recovery_key ?? '');
  const scope: 'personal' | 'team' = detail?.scope ?? init.scope ?? 'personal';
  const deptId = String(detail?.department?.id ?? init.departmentId ?? meta.me.department_id ?? '');
  const [fieldFiles, setFieldFiles] = useState<Record<string, File>>({});
  const [attNew, setAttNew] = useState<{ file: File; url: string }[]>([]);
  const [attKeep, setAttKeep] = useState<Attachment[]>(detail?.attachments ?? []);
  const [attRemoved, setAttRemoved] = useState<string[]>([]);
  const [shown, setShown] = useState<Set<string>>(() => new Set(prefillKey ? [prefillKey] : []));
  const [generated, setGenerated] = useState<Set<string>>(() => new Set(prefillKey ? [prefillKey] : []));
  // Critical Vault: bumps on every Generate click so the spin + field flash replay each time.
  const [genTick, setGenTick] = useState(0);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [code, setCode] = useState(detail?.code ?? '');

  const wasCritical = detail?.vault === 'critical';
  const inCritical = !!init.critical || wasCritical;
  const richSel = !!init.critical || init.scope === 'team';
  const P = detail?.protection;
  const [prot, setProt] = useState<ProtectionValue>(() => ({
    admin: wasCritical && P ? P.admin : true,
    manager: wasCritical && P ? P.manager : true,
    otp: wasCritical && P ? P.otp : true,
  }));
  const policyGate = { admin: pol.cp_admin, manager: pol.cp_manager, otp: pol.cp_otp };

  const twofaOn = T.twofa ? twofa : toggleField ? vals.twofa === 'yes' : false;
  const critical = inCritical;
  const twofaLocks = critical && hasTwofaSwitch(T);
  const needAuth = critical && canProtect && (twofaLocks ? twofaOn : prot.otp && pol.cp_otp);
  const [auth, setAuth] = useState<AuthState>(() => ({ ...AUTH_EMPTY, linkedOnServer: !!(P?.otp && P?.otp_linked) }));
  const [method, setMethod] = useState<'google' | 'email'>(P?.otp_method === 'email' ? 'email' : 'google');
  const [gmail, setGmail] = useState(P?.otp_email ?? '');
  const gmailOk = otpEmailOk(gmail);
  const [gm, setGm] = useState<GmailState>(GMAIL_EMPTY);
  const [verifying, setVerifying] = useState(false);
  const verifiedAt = useRef(0);

  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const t = setTimeout(() => bodyRef.current?.querySelector<HTMLInputElement>('[data-field="name"] input')?.focus(), 30);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    if (editing) return;
    let on = true;
    cvApi.nextCode(!!init.critical).then(c => { if (on) setCode(c); }).catch(() => { if (on) setCode('Auto'); });
    return () => { on = false; };
  }, [editing]);

  useEffect(() => {
    if (prefillKey === null && init.prefillPassword && !editing) {
      toast.warning(`${T.label} has no password field — generated password not used`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fetchSecret = () => {
    setAuth(a => ({ ...a, loading: true, failed: null }));
    const label = `${code && code !== 'Auto' ? code : 'Credential'}${name.trim() ? ' · ' + name.trim() : ''}`;
    cvApi.newAuthenticator(label)
      .then(d => setAuth(a => ({ ...a, loading: false, secret: d.secret, display: d.secret_display, uri: d.otpauth_uri, code: '', error: '' })))
      .catch(e => setAuth(a => ({ ...a, loading: false, failed: errMsg(e, 'Could not prepare a setup key.') })));
  };
  useEffect(() => {
    if (needAuth && method === 'google' && !authLinked(auth) && !auth.secret && !auth.loading && !auth.failed) fetchSecret();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needAuth, method, auth.linkedOnServer, auth.verified, auth.secret, auth.loading, auth.failed]);

  const attUrls = useRef<{ url: string }[]>([]);
  attUrls.current = attNew;
  useEffect(() => () => attUrls.current.forEach(a => URL.revokeObjectURL(a.url)), []);

  const snap = (): Record<string, string> => {
    const s: Record<string, string> = {
      name, risk, rotation_days: rotation, twofa: String(twofa), notes, reg_email: regEmail, reg_phone: regPhone,
      recovery_key: rkey, scope, department_id: scope === 'team' ? deptId : '',
      attachments: `${attNew.length}/${attRemoved.length}`,
      lock_admin: String(prot.admin), lock_manager: String(prot.manager), lock_otp: String(prot.otp),
      totp_code: String(auth.verified), twofa_email: `${method}|${gmail.trim()}`,
    };
    T.fields.forEach(f => { s['fields.' + f.key] = f.kind === 'file' ? (fieldFiles[f.key]?.name ?? '') : (vals[f.key] ?? ''); });
    return s;
  };
  const orig = useRef<Record<string, string> | null>(null);
  const now = snap();
  if (!orig.current) orig.current = now;
  const changed = (k: string) => editing && orig.current![k] !== now[k];
  const changedCount = editing ? Object.keys(now).filter(k => orig.current![k] !== now[k]).length : 0;
  const dirty = Object.keys(now).some(k => orig.current![k] !== now[k]);

  const clr = (k: string) => setErrors(e => { if (!e[k]) return e; const n = { ...e }; delete n[k]; return n; });
  const setVal = (k: string, v: string) => { setVals(s => ({ ...s, [k]: v })); clr('fields.' + k); };
  /* What every field of the form passes to MasterField: its key, error, grid width and the "Edited" mark. */
  const ff = (k: string, cls = '', extra = '') => ({ fieldKey: k, error: errors[k], className: `${cls}${extra}${changed(k) ? ' is-edited' : ''}` });
  const jump = (k: string) => {
    const el = bodyRef.current?.querySelector(`[data-field="${CSS.escape(k)}"]`);
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };
  const copyField = (v: string, label?: string) => {
    if (!v) { toast.warning('Nothing to copy yet'); return; }
    copyText(v).then(() => toast.success(label && !inCritical ? `${label} copied` : 'Copied to clipboard')).catch(() => toast.error('Could not copy — your browser blocked the clipboard'));
  };

  const fieldItem = (f: FieldDef) => {
    const k = 'fields.' + f.key;
    const span = fieldSpan(f);
    const had = !!dField.get(f.key)?.has_value || locked;
    const keep = editing && f.secret && had;
    const idRule = idRuleFor(T.key, f.key, vals.idtype);
    const ph = keep ? KEEP : (idRule?.ph ?? f.placeholder ?? '');
    const mono = f.mono ? ' crd-mono' : '';
    const val = vals[f.key] ?? '';
    const onText = (raw: string) => {
      const v = f.key === 'acno' ? raw.replace(/\D/g, '').slice(0, 18)
        : f.key === 'cardno' ? raw.replace(/\D/g, '').slice(0, 19)
        : idRule ? idRule.clean(raw)
        : f.key === 'host' ? HOST_CHARS(raw)
        : f.key === 'holder' ? HOLDER_CHARS(raw)
        : f.key === 'domain' && T.key === 'cert' ? DOMAIN_CHARS(raw)
        : f.kind === 'tel' ? PHONE_CHARS(raw) : f.upper ? raw.toUpperCase() : raw;
      setVal(f.key, v);
      if (errors[k] && (f.kind === 'email' || f.kind === 'tel')) {
        const m = v.trim() ? checkField(f, v.trim(), true) : null;
        if (m) setErrors(e => ({ ...e, [k]: m }));
      }
    };
    const onLeave = () => {
      const v = (vals[f.key] ?? '').trim();
      const m = !v ? null
        : f.kind === 'email' || f.kind === 'tel' || f.key === 'host' || (f.key === 'domain' && T.key === 'cert') ? checkField(f, v, true)
        : idRule ? idRule.error(v) : null;
      if (m) setErrors(e => ({ ...e, [k]: m }));
    };
    const req = f.required && (!inCritical || !(editing && had && (f.secret || f.kind === 'file')));

    return {
      span,
      render: (cls: string) => {
        if (f.kind === 'toggle') {
          const on = val === 'yes';
          return (
            <MasterField {...ff(k, cls)} label={f.label} required={f.required}>
              <CvSwitch on={on} text={on ? 'Enabled' : 'Disabled'} disabled={!canProtect} title={canProtect ? undefined : PROTECT_HINT} onChange={v => setVal(f.key, v ? 'yes' : 'no')} />
            </MasterField>
          );
        }
        if (f.kind === 'file') {
          const picked = fieldFiles[f.key];
          const existing = dField.get(f.key)?.value;
          return (
            <MasterField {...ff(k, cls)} label={f.label} required={req}>
              <MasterFile file={picked ?? null} existingName={existing || undefined} types={meta.file_types.file_fields} maxMb={meta.file_types.max_mb}
                placeholder={f.placeholder || undefined} noDelete={!picked}
                onPick={file => { setFieldFiles(s => { const n = { ...s }; if (file) n[f.key] = file; else delete n[f.key]; return n; }); clr(k); }} />
            </MasterField>
          );
        }
        let ctl: ReactNode;
        let meter: ReactNode = null;
        let wrapCls = '';
        if (f.kind === 'select') {
          ctl = (
            <CrdSelect id={`crdF_${f.key}`} value={val} onChange={v => setVal(f.key, v)}
              options={[{ value: '', label: 'Select…' }, ...(f.options ?? []).map(o => ({ value: o, label: o }))]} rich={richSel} />
          );
        } else if (f.kind === 'textarea') {
          const eye = !!f.secret;
          const vis = eye && shown.has(f.key);
          if (eye) wrapCls = 'crd-pw crd-pw--ta';
          ctl = (
            <>
              <MasterTextarea id={`crdF_${f.key}`} className={`${mono}${f.secret && !vis ? ' crd-secret-ta' : ''}${eye ? ' crd-pw__in' : ''}`} rows={3} value={val}
                placeholder={ph} maxLength={fieldMax(f)} autoComplete="off" onChange={e => onText(e.target.value)} />
              {eye && (
                <span className="crd-pw__btns">
                  <button type="button" data-h40="skip" className={`crd-pw__b${vis ? ' is-on' : ''}`} title={vis ? `Hide ${f.label}` : `Show ${f.label}`}
                    onClick={() => setShown(s => { const n = new Set(s); if (vis) n.delete(f.key); else n.add(f.key); return n; })}>
                    <Svg icon={vis ? undefined : 'eye'} d={vis ? EYE_OFF : undefined} size={14} />
                  </button>
                  <button type="button" data-h40="skip" className="crd-pw__b" title={`Copy ${f.label}`} onClick={() => copyField(val, f.label)}><Svg icon="copy" size={14} /></button>
                </span>
              )}
            </>
          );
        } else if (f.kind === 'password' || f.kind === 'secret') {
          const vis = shown.has(f.key);
          wrapCls = 'crd-pw';
          ctl = (
            <>
              <MasterInput id={`crdF_${f.key}`} type={vis ? 'text' : 'password'}
                className={`${mono} crd-pw__in${f.kind === 'password' ? ' crd-pw__in--3' : ''}${f.kind === 'password' && inCritical && genTick ? ` crd-gen-flash${genTick % 2}` : ''}`}
                value={f.key === 'cardno' ? val.replace(/(\d{4})(?=\d)/g, '$1 ') : val} placeholder={ph}
                maxLength={f.key === 'acno' ? 18 : f.key === 'cardno' ? 23 : idRule ? idRule.max : fieldMax(f)} autoComplete="new-password"
                inputMode={f.key === 'acno' || f.key === 'cardno' || idRule?.numeric ? 'numeric' : undefined}
                onBlur={onLeave}
                onChange={e => { onText(e.target.value); if (generated.has(f.key)) setGenerated(g => { const n = new Set(g); n.delete(f.key); return n; }); }} />
              <span className="crd-pw__btns">
                <button type="button" data-h40="skip" className={`crd-pw__b${vis ? ' is-on' : ''}`} title={vis ? 'Hide' : 'Show / hide'}
                  onClick={() => setShown(s => { const n = new Set(s); if (vis) n.delete(f.key); else n.add(f.key); return n; })}>
                  <Svg icon={vis ? undefined : 'eye'} d={vis ? EYE_OFF : undefined} size={14} />
                </button>
                <button type="button" data-h40="skip" className="crd-pw__b" title={inCritical ? 'Copy' : `Copy ${f.label}`} onClick={() => copyField(val, f.label)}><Svg icon="copy" size={14} /></button>
                {f.kind === 'password' && (
                  <button type="button" data-h40="skip" className="crd-pw__b crd-pw__b--gen" title="Generate a strong password"
                    onClick={() => {
                      setVal(f.key, quickPassword());
                      setShown(s => new Set(s).add(f.key));
                      setGenerated(g => new Set(g).add(f.key));
                      if (inCritical) { setGenTick(t => t + 1); toast.success('New strong password generated'); }
                    }}>
                    {inCritical
                      // keyed so the spin restarts on every click
                      ? <span key={genTick} className={`crd-gen-ico${genTick ? ' is-spin' : ''}`}><Svg icon="gen" size={14} sw={2.4} /></span>
                      : <Svg icon="gen" size={14} sw={2.4} />}
                  </button>
                )}
              </span>
            </>
          );
          if (f.kind === 'password') {
            const sc = strengthOf(val);
            meter = (
              <div className="mv-meter crd-meter" data-s={sc}>
                <div className="mv-meter__bars"><i /><i /><i /><i /></div>
                <span className="mv-meter__lbl">{sc ? STR_LBL[sc] : 'Strength'}</span>
              </div>
            );
          }
        } else if (f.kind === 'date') {
          const paired = !inCritical && T.fields.some(x => x.key === 'issue') && T.fields.some(x => x.key === 'expiry')
            && (f.key === 'issue' || f.key === 'expiry');
          const other = paired ? vals[f.key === 'issue' ? 'expiry' : 'issue'] ?? '' : '';
          const bound = ISO_DAY.test(other) ? shiftDay(other, f.key === 'issue' ? -1 : 1) : undefined;
          const dob = !inCritical && f.key === 'dob';
          ctl = <MasterDateField value={val} placeholder={ph || 'Select date'} invalid={!!errors[k]} popupClassName="crd-cal"
            minDate={paired && f.key === 'expiry' ? bound : undefined}
            maxDate={dob ? adultCutoff() : paired && f.key === 'issue' ? bound : undefined}
            onChange={v => {
              onText(v);
              if (dob) { const m = dobError(v); if (m) setErrors(e => ({ ...e, [k]: m })); return; }
              if (!paired) return;
              const issue = f.key === 'issue' ? v : other, expiry = f.key === 'expiry' ? v : other;
              const m = expiryError(issue, expiry);
              if (m) setErrors(e => ({ ...e, 'fields.expiry': m })); else clr('fields.expiry');
            }} />;
        } else if (f.key === 'exp' && !inCritical) {
          ctl = <ExpiryPicker id={`crdF_${f.key}`} value={val} placeholder={ph} onChange={onText} onBlur={onLeave} />;
        } else {
          ctl = (
            <MasterInput id={`crdF_${f.key}`} type={f.kind} className={mono} value={val} placeholder={ph}
              maxLength={f.kind === 'tel' ? 16 : f.kind === 'email' ? 191 : fieldMax(f)} autoComplete="off"
              inputMode={f.kind === 'tel' ? 'tel' : f.kind === 'email' ? 'email' : undefined}
              onChange={e => onText(e.target.value)} onBlur={onLeave} />
          );
        }
        return (
          <MasterField {...ff(k, cls, generated.has(f.key) ? ' gp-filled' : '')} label={f.label} required={req}
            badge={generated.has(f.key) && f.key === prefillKey ? 'Generated' : undefined}>
            {wrapCls ? <div className={wrapCls}>{ctl}</div> : ctl}
            {meter}
          </MasterField>
        );
      },
    };
  };

  const frozen = (label: string, value: string): Item => ({
    span: 1, render: cls => <MasterField label={label} className={cls}><MasterAutoInput value={value} label={label} /></MasterField>,
  });

  const selItem = (k: string, lbl: string, req: boolean, value: string, options: CrdOption[], onChange: (v: string) => void, span = 1, lockedSel = false,
    onBlocked?: (o: { value: string; label: string }) => void) => ({
    span,
      render: (cls: string) => (
        <MasterField {...ff(k, cls)} label={lbl} required={req}>
          <CrdSelect id={`crdF_${k}`} value={value} options={options} onChange={v => { onChange(v); clr(k); }} disabled={lockedSel} onBlocked={onBlocked} rich={richSel} />
          {lockedSel && <MasterFieldNote>{PROTECT_HINT}</MasterFieldNote>}
        </MasterField>
    ),
  });

  const s1: Item[] = [
    frozen('Credential ID', code || '…'),
    {
      span: 1,
      render: (cls: string) => (
        <MasterField {...ff('name', cls)} label="Credential Name" required>
          <MasterInput value={name} maxLength={150} autoComplete="off" placeholder={`e.g. ${T.key === 'login' ? 'Zoho Books Admin' : `${T.label} — ${T.key === 'bank' ? 'ICICI Current A/c' : 'Main'}`}`}
            onChange={e => { setName(e.target.value); clr('name'); }} />
        </MasterField>
      ),
    },
    frozen('Credential Category', T.label),
    frozen('Owner', editing ? (detail!.owner.is_me ? meta.me.name : detail!.owner.name ?? '—') : meta.me.name),
  ];

  const maxAtt = meta.file_types.max_attachments;
  const attCount = attKeep.length + attNew.length;
  const addFiles = (list: FileList | null) => {
    if (!list) return;
    clr('attachments');
    let count = attCount;
    const next: { file: File; url: string }[] = [];
    let err = '';
    Array.from(list).forEach(f => {
      if (count >= maxAtt) { err = `You can attach up to ${maxAtt} files`; return; }
      if (f.size > meta.file_types.max_mb * 1048576) { err = `“${f.name}” is larger than ${meta.file_types.max_mb} MB`; return; }
      const ext = (f.name.split('.').pop() || '').toLowerCase();
      if (!meta.file_types.attachments.includes(ext)) { err = `“${f.name}” is not a supported file type`; return; }
      if ([...attNew.map(a => a.file), ...next.map(a => a.file)].some(x => x.name === f.name && x.size === f.size)) return;
      next.push({ file: f, url: URL.createObjectURL(f) });
      count++;
    });
    if (next.length) setAttNew(a => [...a, ...next]);
    if (err) { setErrors(e => ({ ...e, attachments: err })); toast.warning(err); }
  };
  const xtItems: Item[] = [];
  const xtInp = (k: string, lbl: string, type: string, ph: string, span: number, hint: string, value: string, set: (v: string) => void) => ({
    span,
    render: (cls: string) => (
      <MasterField {...ff(k, cls)} label={lbl} hint="Optional">
        <MasterInput type={type} value={value} placeholder={ph} autoComplete="off"
            maxLength={type === 'tel' ? 16 : 191} inputMode={type === 'tel' ? 'tel' : 'email'}
            onChange={e => {
              let v = type === 'tel' ? PHONE_CHARS(e.target.value) : e.target.value;
              v = type === 'tel' ? v.replace(/^\s+/, '').replace(/\s{2,}/g, ' ') : v.replace(/\s/g, '');
              set(v);
              const m = errors[k] && v.trim() ? (type === 'tel' ? phoneError(v) : emailError(v)) : null;
              if (m) setErrors(x => ({ ...x, [k]: m })); else clr(k);
            }}
            onBlur={() => {
              const v = value.trim();
              const m = v ? (type === 'tel' ? phoneError(v) : emailError(v)) : null;
              if (m) setErrors(e => ({ ...e, [k]: m }));
            }} />
        <MasterFieldNote>{hint}</MasterFieldNote>
      </MasterField>
    ),
  });
  if (ex.reg_email) xtItems.push(xtInp('reg_email', 'Registered Email', 'email', 'e.g. accounts@inorbvict.com', 2, 'The email this account is registered with', regEmail, setRegEmail));
  if (ex.reg_phone) xtItems.push(xtInp('reg_phone', 'Registered Phone', 'tel', '+91 98200 11223', ex.reg_email ? 2 : 4,
    T.key === 'email' ? 'Phone linked to this mailbox for sign-in codes' : 'Mobile number that receives OTPs for this account', regPhone, setRegPhone));
  if (ex.recovery_key) {
    const vis = shown.has('_rkey');
    xtItems.push({
      span: 4,
      render: (cls) => (
        <MasterField {...ff('recovery_key', cls)} label="Secret / Recovery Key" hint="Optional">
          <div className="crd-pw">
            <MasterInput type={vis ? 'text' : 'password'} className="crd-pw__in crd-mono" value={rkey} autoComplete="new-password"
              placeholder={editing && (detail!.recovery?.has_recovery_key || locked) ? KEEP : 'Recovery key, backup code or security answer'}
              maxLength={500} onChange={e => { setRkey(e.target.value); clr('recovery_key'); }} />
            <span className="crd-pw__btns">
              <button type="button" data-h40="skip" className={`crd-pw__b${vis ? ' is-on' : ''}`} title={vis ? 'Hide' : 'Show / hide'}
                onClick={() => setShown(s => { const n = new Set(s); if (vis) n.delete('_rkey'); else n.add('_rkey'); return n; })}>
                <Svg icon={vis ? undefined : 'eye'} d={vis ? EYE_OFF : undefined} size={14} />
              </button>
              <button type="button" data-h40="skip" className="crd-pw__b" title={inCritical ? 'Copy' : 'Copy recovery key'} onClick={() => copyField(rkey, 'Recovery key')}><Svg icon="copy" size={14} /></button>
            </span>
          </div>
          <MasterFieldNote icon={<Svg icon="shield" />}>Use this to get back into the account if the password is forgotten. It is encrypted like the password and every reveal is logged.</MasterFieldNote>
        </MasterField>
      ),
    });
  }
  if (ex.attachments) {
    xtItems.push({
      span: 4,
      render: () => (
        <MasterField {...ff('attachments', 'cv-full')} label="Attachments" hint={attCount ? `${attCount} of ${maxAtt} files` : `Optional · up to ${maxAtt} files`}>
          <label className="crd-att"
            onDragOver={e => { e.preventDefault(); e.currentTarget.classList.add('is-over'); }}
            onDragLeave={e => e.currentTarget.classList.remove('is-over')}
            onDrop={e => { e.preventDefault(); e.currentTarget.classList.remove('is-over'); addFiles(e.dataTransfer.files); }}>
            <input type="file" multiple accept={meta.file_types.attachments.map(x => '.' + x).join(',')}
              onChange={e => { addFiles(e.target.files); e.target.value = ''; }} />
            <span className="crd-att__ico"><Svg icon="up" size={16} /></span>
            <span className="crd-att__t">
              <b>Drop files or click to attach proof</b>
              <small>Screenshots, account letters, invoices or agreements · PDF, image, Word or Excel · up to {meta.file_types.max_mb} MB each</small>
            </span>
          </label>
          <div className="crd-att__list">
            {attKeep.map(a => {
              const k = fileIco(a.name);
              return (
                <div key={a.key} className={`crd-att__f crd-att__f--${k}`}>
                  <span className="crd-att__fi">{k.toUpperCase()}</span>
                  <div><b title={a.name}>{a.name}</b><small>{bytes(a.size)} · saved</small></div>
                  <button type="button" className="crd-att__b" title="Download"
                    onClick={() => cvApi.attachment(detail!.id, a.key).catch(e => toast.error('Download failed', errMsg(e)))}>
                    <Svg icon="eye" size={13} />
                  </button>
                  <button type="button" data-h40="skip" className="crd-att__b crd-att__b--x" title="Remove"
                    onClick={() => { setAttKeep(l => l.filter(x => x.key !== a.key)); setAttRemoved(r => [...r, a.key]); }}>
                    <Svg icon="x" size={12} sw={2.6} />
                  </button>
                </div>
              );
            })}
            {attNew.map((a, i) => {
              const k = fileIco(a.file.name);
              return (
                <div key={a.url} className={`crd-att__f crd-att__f--${k}`}>
                  <span className="crd-att__fi">{k.toUpperCase()}</span>
                  <div><b title={a.file.name}>{a.file.name}</b><small>{bytes(a.file.size)}</small></div>
                  <a className="crd-att__b" href={a.url} target="_blank" rel="noopener noreferrer" title="Open"><Svg icon="eye" size={13} /></a>
                  <button type="button" data-h40="skip" className="crd-att__b crd-att__b--x" title="Remove"
                    onClick={() => { URL.revokeObjectURL(a.url); setAttNew(l => l.filter((_, j) => j !== i)); }}>
                    <Svg icon="x" size={12} sw={2.6} />
                  </button>
                </div>
              );
            })}
          </div>
        </MasterField>
      ),
    });
  }
  const xtParts: string[] = [];
  if (ex.reg_email || ex.reg_phone) xtParts.push('registered ' + (ex.reg_email ? 'email and phone' : 'phone'));
  if (ex.recovery_key) xtParts.push('a recovery key');
  if (ex.attachments) xtParts.push('supporting files');
  const xtSub = 'Optional — ' + xtParts.join(', ').replace(/, ([^,]*)$/, ' and $1') + ' for this ' + T.label.toLowerCase();

  const nSec = 1 + (T.twofa ? 1 : 0) + (isPw ? 1 : 0);
  const s3: Item[] = [
    selItem('risk', 'Risk Level', true, risk,
      meta.risks
        .filter(r => (inCritical ? true : r.key !== 'critical'))
        .map(r => ({ value: r.key, label: r.label, dot: r.key })),
      v => setRisk(v as Risk), 1, !canProtect),
  ];
  if (isPw) {
    s3.push(selItem('rotation_days', 'Password Rotation', false, rotation,
      meta.rotations.map(r => ({ value: String(r.days ?? ''), label: r.label })), setRotation));
  }
  if (T.twofa) {
    s3.push({
      span: 1,
      render: (cls) => (
        <MasterField {...ff('twofa', cls)} label="2FA">
          <CvSwitch on={twofa} text={twofa ? 'Enabled' : 'Disabled'} disabled={!canProtect} title={canProtect ? undefined : PROTECT_HINT} onChange={v => { setTwofa(v); clr('twofa'); }} />
        </MasterField>
      ),
    });
  }
  if (T.key !== 'note') {
    const sp = (4 - nSec) || 4;
    s3.push({
      span: sp,
      render: (cls) => (
        <MasterField {...ff('notes', cls)} label="Remark">
          <MasterTextarea className="crd-ta--notes" rows={1} value={notes} maxLength={5000}
            placeholder={locked ? KEEP : 'Add a remark…'} onChange={e => { setNotes(e.target.value); clr('notes'); }} />
        </MasterField>
      ),
    });
  }
  const secBits = ['risk level'];
  if (isPw) secBits.push('password rotation');
  if (T.twofa) secBits.push('2FA');
  secBits.push('remark');
  const secSub = secBits.slice(0, -1).join(', ').replace(/^./, c => c.toUpperCase()) + ' and ' + secBits[secBits.length - 1] + ' for this ' + T.label.toLowerCase();

  const verifyCode = async (): Promise<boolean> => {
    const c6 = auth.code.replace(/\s/g, '');
    if (!auth.secret) return false;
    if (c6.length !== 6) { setAuth(a => ({ ...a, error: 'Enter the 6-digit code shown in your authenticator app.' })); return false; }
    setVerifying(true);
    try {
      await cvApi.verifyAuthenticator(auth.secret, c6);
    } catch (e) {
      setAuth(a => ({ ...a, error: errMsg(e, 'That code is incorrect or expired. Check your app and try again.') }));
      return false;
    } finally {
      setVerifying(false);
    }
    verifiedAt.current = Date.now();
    setAuth(a => ({ ...a, verified: true, error: '' }));
    clr('totp_code');
    return true;
  };
  const sendGmailCode = async () => {
    if (!gmailOk) { setErrors(e => ({ ...e, twofa_email: OTP_EMAIL_MSG })); return; }
    setGm(g => ({ ...g, sending: true, error: '' }));
    try {
      const d = await cvApi.emailSetupSend(gmail.trim().toLowerCase(), name.trim() || undefined);
      setGm({ ...GMAIL_EMPTY, token: d.token, sentTo: d.sent_to, wait: d.resend_in });
      toast.success(`Code sent to ${d.sent_to}`);
    } catch (e) {
      setGm(g => ({ ...g, sending: false }));
      setErrors(x => ({ ...x, twofa_email: errMsg(e, 'Could not send the code.') }));
    }
  };
  const verifyGmailCode = async () => {
    const c6 = gm.code.replace(/\s/g, '');
    if (!gm.token) return;
    if (c6.length !== 6) { setGm(g => ({ ...g, error: 'Enter the 6-digit code from the email.' })); return; }
    setGm(g => ({ ...g, verifying: true, error: '' }));
    try {
      const d = await cvApi.emailSetupVerify(gm.token, c6);
      setGm(g => ({ ...g, verifying: false, verified: true, sentTo: d.sent_to }));
      clr('email_otp_code');
    } catch (e) {
      setGm(g => ({ ...g, verifying: false, code: '', error: errMsg(e, 'Incorrect or expired code.') }));
    }
  };
  useEffect(() => {
    if (gm.wait <= 0) return;
    const t = setTimeout(() => setGm(g => ({ ...g, wait: Math.max(0, g.wait - 1) })), 1000);
    return () => clearTimeout(t);
  }, [gm.wait]);

  const authBox = (
    <AuthBox a={auth} verifying={verifying}
      onCode={c => setAuth(a => ({ ...a, code: c, error: '' }))}
      onVerify={() => { verifyCode().then(ok => { if (ok) toast.success('Authenticator app verified', 'It is linked to this credential when you save.'); }); }}
      onRelink={() => setAuth({ ...AUTH_EMPTY })}
      onRetry={fetchSecret}
      onCopyKey={() => { if (auth.secret) copyText(auth.secret).then(() => toast.success('Setup key copied')).catch(() => toast.error('Could not copy')); }} />
  );
  const twofaReadOnly = editing && auth.linkedOnServer;
  const twofaChip = method === 'email'
    ? { ok: gm.verified, text: gm.verified ? 'Gmail verified' : gm.token ? 'Enter the code' : 'Gmail needed' }
    : { ok: authLinked(auth), text: authLinked(auth) ? 'App linked' : 'Scan to link' };
  // Critical Vault: once the chosen method's code is verified, the Authenticator / Gmail choice freezes.
  // Changing the Gmail address or re-linking the app clears the verification, which unfreezes it.
  const twofaLocked = critical && !twofaReadOnly && (method === 'email' ? gm.verified : auth.verified);
  const pickerProps = {
    method, readOnly: twofaReadOnly, locked: twofaLocked, authBox,
    onMethod: (m: 'google' | 'email') => { setMethod(m); clr('twofa_email'); },
    gmail, gmailOk, gmailErr: errors.twofa_email,
    onGmail: (v: string) => { setGmail(v); setGm(GMAIL_EMPTY); if (otpEmailOk(v)) clr('twofa_email'); },
    gm, onSend: sendGmailCode, onGmCode: (c: string) => setGm(g => ({ ...g, code: c, error: '' })), onGmVerify: verifyGmailCode,
  };
  const twofaCard = twofaLocks && canProtect && twofaOn ? <TwofaCard {...pickerProps} chip={twofaChip} /> : null;
  const step3Picker = !twofaLocks ? <TwofaPicker {...pickerProps} /> : undefined;

  const save = async () => {
    if (savingRef.current) return;
    savingRef.current = true;
    try { await submit(); } finally { savingRef.current = false; }
  };
  const submit = async () => {
    if (editing && !changedCount && !attNew.length && !attRemoved.length) { toast.info('No changes to update'); return; }
    const errs: Record<string, string> = {};
    const check = (k: string) => !editing || changed(k);
    if (!name.trim()) errs.name = 'Enter a name for this credential';
    else if (name.trim().length < 2) errs.name = 'The name needs at least 2 characters';
    else if (!/[\p{L}\p{N}]/u.test(name)) errs.name = 'The name must include at least one letter or number';
    if (!risk) errs.risk = 'Select the risk level';
    T.fields.forEach(f => {
      const k = 'fields.' + f.key;
      if (f.kind === 'toggle') return;
      if (f.kind === 'file') {
        const had = !!dField.get(f.key)?.has_value || locked;
        if (f.required && !fieldFiles[f.key] && !had) errs[k] = `Upload ${f.label.toLowerCase()}`;
        return;
      }
      if (!check(k)) return;
      const v = (vals[f.key] ?? '').trim();
      const had = !!dField.get(f.key)?.has_value || locked;
      if (!v) {
        if (f.required && !(editing && f.secret && had)) errs[k] = `${f.kind === 'select' ? 'Select' : 'Enter'} ${f.label.toLowerCase()}`;
        return;
      }
      const m = checkField(f, v, true);
      if (m) errs[k] = m;
      else if (T.key === 'login' && f.key === 'username' && [...v].length < 3) errs[k] = 'Username must be at least 3 characters';
      else if (idRuleFor(T.key, f.key, vals.idtype)) {
        const e = idRuleFor(T.key, f.key, vals.idtype)!.error(v);
        if (e) errs[k] = e;
      }
      else if (f.key === 'dob' && dobError(v)) errs[k] = dobError(v)!;
      else if (f.key === 'expiry' && T.fields.some(x => x.key === 'issue')) {
        const e = expiryError((vals.issue ?? '').trim(), v);
        if (e) errs[k] = e;
      }
    });
    const regEmailErr = ex.reg_email && regEmail.trim() ? emailError(regEmail) : null;
    if (regEmailErr) errs.reg_email = regEmailErr;
    const regPhoneErr = ex.reg_phone && regPhone.trim() ? phoneError(regPhone) : null;
    if (regPhoneErr) errs.reg_phone = regPhoneErr;
    if (ex.recovery_key && check('recovery_key') && rkey.trim() && rkey.trim().length < 4) errs.recovery_key = 'The recovery key looks too short';
    if (canProtect && scope === 'team' && !deptId) {
      toast.warning('Pick a team in Team Vault first', 'A team credential needs a department — open that team in Team Vault and add it there.');
      return;
    }

    const firstOf = (e: Record<string, string>) => Object.keys(e)[0];
    if (Object.keys(errs).length) {
      setErrors(errs);
      const first = firstOf(errs);
      jump(first);
      const only = Object.keys(errs).length === 1;
      toast.warning(only ? 'Can’t save yet' : 'Please complete the highlighted fields', errs[first]);
      return;
    }

    let sendTotp = false;
    let sendGmail = false;
    const toGmail = () => setTimeout(() => {
      const f = bodyRef.current?.querySelector<HTMLInputElement>('#k2Gmail');
      f?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      f?.focus({ preventScroll: true });
    }, 30);
    if (needAuth && !auth.linkedOnServer && method === 'email') {
      if (!gmailOk) {
        setErrors({ twofa_email: OTP_EMAIL_MSG });
        toast.warning('Add a valid email address for the 2FA code');
        toGmail();
        return;
      }
      if (!gm.verified || !gm.token) {
        if (gm.token) setGm(g => ({ ...g, error: g.error || 'Enter the code from the email and press Verify.' }));
        else setErrors({ twofa_email: 'Send a code to this Gmail and verify it, or turn 2FA off.' });
        toast.warning('Verify the Gmail address to save');
        toGmail();
        return;
      }
      sendGmail = true;
    } else if (needAuth && !auth.linkedOnServer) {
      let ok = auth.verified;
      if (auth.secret && auth.code.replace(/\s/g, '').length === 6 && !ok) ok = await verifyCode();
      if (!ok) {
        if (!auth.error) setAuth(a => ({ ...a, error: 'Scan the QR code and verify a code to link your authenticator app, or turn 2FA off.' }));
        toast.warning('Link your authenticator app to save');
        bodyRef.current?.querySelector('.k2-code')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
        return;
      }
      if (Date.now() - verifiedAt.current > 25000) {
        setAuth(a => ({ ...a, verified: false, code: '', error: 'That code has expired. Enter the current 6-digit code from your app, then save again.' }));
        toast.warning('Enter a fresh authenticator code to save');
        setTimeout(() => {
          const box = bodyRef.current?.querySelector('.k2-code');
          box?.scrollIntoView({ block: 'center', behavior: 'smooth' });
          box?.querySelector<HTMLInputElement>('input.cp-d')?.focus({ preventScroll: true });
        }, 30);
        return;
      }
      sendTotp = true;
    }
    const lockAdmin = prot.admin;
    const lockManager = prot.manager;
    const lockOtp = twofaLocks ? twofaOn : prot.otp && pol.cp_otp;
    if (critical && canProtect && !lockAdmin && !lockManager && !lockOtp) {
      toast.warning('Turn on at least one protection step for a critical credential');
      bodyRef.current?.querySelector('#cpSec')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }

    const body: Record<string, unknown> = {};
    const put = (k: string, v: unknown, snapKey = k) => { if (!editing || changed(snapKey)) body[k] = v; };
    if (!editing) body.type = T.key;
    put('name', name.trim());
    put('risk', risk);
    if (isPw) put('rotation_days', rotation ? Number(rotation) : null);
    if (T.twofa) put('twofa', twofa);
    if (T.key !== 'note') put('notes', notes.trim() || null);
    const fields: Record<string, string> = {};
    T.fields.forEach(f => {
      if (f.kind === 'file') return;
      const v = f.kind === 'toggle' ? (vals[f.key] ?? 'no') : (vals[f.key] ?? '').trim();
      if (editing) {
        if (!changed('fields.' + f.key)) return;
        if (f.secret && !v) return;
        fields[f.key] = v;
      } else if (v) fields[f.key] = v;
    });
    if (Object.keys(fields).length) body.fields = fields;
    if (ex.reg_email) put('reg_email', regEmail.trim() || null);
    if (ex.reg_phone) put('reg_phone', regPhone.trim() || null);
    if (ex.recovery_key && rkey.trim() && (!editing || changed('recovery_key'))) body.recovery_key = rkey.trim();
    if (canProtect) {
      put('scope', scope);
      if (scope === 'team') put('department_id', deptId ? Number(deptId) : null, 'department_id');
      else if (editing && changed('scope')) body.department_id = null;
      if (critical) {
        put('lock_admin', lockAdmin);
        put('lock_manager', lockManager);
        put('lock_otp', lockOtp);
        put('lock_admin_user_id', null, 'lock_admin');
        put('lock_manager_user_id', null, 'lock_manager');
      }
    }
    if (sendTotp && auth.secret) {
      body.twofa_method = 'google';
      body.totp_secret = auth.secret;
      body.totp_code = auth.code.replace(/\s/g, '');
    }
    if (sendGmail) {
      body.twofa_method = 'email';
      body.twofa_email = gmail.trim().toLowerCase();
      body.email_otp_token = gm.token;
    }
    if (attRemoved.length) body.remove_attachments = attRemoved;

    const files = Object.entries(fieldFiles);
    let payload: Loose | FormData = body;
    if (files.length || attNew.length) {
      const fd = new FormData();
      Object.entries(body).forEach(([k, v]) => {
        if (v === null || v === undefined) fd.append(k, '');
        else if (typeof v === 'boolean') fd.append(k, v ? '1' : '0');
        else if (Array.isArray(v)) v.forEach(x => fd.append(`${k}[]`, String(x)));
        else if (typeof v === 'object') Object.entries(v as Record<string, string>).forEach(([k2, v2]) => fd.append(`${k}[${k2}]`, v2));
        else fd.append(k, String(v));
      });
      files.forEach(([k, f]) => fd.append(`files[${k}]`, f));
      attNew.forEach(a => fd.append('attachments[]', a.file));
      payload = fd;
    }

    if (preview) {
      toast.info('Design preview', 'This page is on dummy data - the changes were not saved.');
      onClose();
      return;
    }

    setSaving(true);
    try {
      // light: every onSaved() caller reloads its own list, and only code / name / health are read here.
      const r = editing ? await cvApi.update(detail!.id, payload, inCritical, true) : await cvApi.create(payload, inCritical, true);
      toast.success(`${r.data.code} · ${r.data.name} ${editing ? 'updated' : 'added'}`, r.message);
      onSaved(r.data);
    } catch (e) {
      if (e instanceof CvApiError && Object.keys(e.errors).length) {
        const mapped: Record<string, string> = {};
        Object.entries(e.errors).forEach(([k, m]) => { const n = normKey(k); if (!mapped[n]) mapped[n] = m[0]; });
        if (mapped.totp_code) setAuth(a => ({ ...a, verified: false, error: mapped.totp_code }));
        if (mapped.email_otp_code) setGm(g => ({ ...g, verified: false, code: '', error: mapped.email_otp_code }));
        setErrors(mapped);
        const first = firstOf(mapped);
        if (first === 'totp_code') bodyRef.current?.querySelector('.cp-auth')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
        else jump(first);
        toast.warning('Please complete the highlighted fields', e.message);
      } else {
        toast.error(editing ? 'Could not update the credential' : 'Could not save the credential', errMsg(e));
      }
    } finally {
      setSaving(false);
    }
  };

  const typeItems = T.fields.map(fieldItem);
  const l = T.label.toLowerCase();
  // Critical Vault: a type already named "... Credentials" (e.g. "API Credentials") must not
  // become "API Credentials Credentials", and the subtitle keeps acronyms and the right article
  // ("Save an API credential", not "Save a api credentials").
  const endsInCred = /\bcredentials?$/i.test(T.label);
  const formNoun = inCritical && endsInCred ? T.label : `${T.label} Credentials`;
  const subNoun = T.label.replace(/\bcredentials$/i, 'credential')
    .split(' ').map(w => (w.length > 1 && w === w.toUpperCase() ? w : w.toLowerCase())).join(' ');
  const subPhrase = inCritical ? `${/^[aeiou]/i.test(subNoun) ? 'an' : 'a'} ${subNoun}` : `a ${l}`;
  const updated = detail?.updated_at
    ? new Date(detail.updated_at).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    : '—';

  return (
    <CvPopup size="form" width={1240} icon={T.icon} title={`${editing ? 'Edit' : 'Add'} ${formNoun}`} titleTag={<RiskFlag risk={risk} />} busy={saving} onClose={onClose}
      sub={editing
        ? <>Update <b>{detail!.name}</b> <b>{detail!.code}</b> — every field is pre-filled, change only what you need.</>
        : <>Save {subPhrase} securely in your vault with its details, risk level and remark.</>}
      footerStart={editing
        ? <MasterPopupNote icon={<Svg d={CP_I.clock} size={12} />}>Last updated {updated} <b>{changedCount ? `${changedCount} field${changedCount === 1 ? '' : 's'} changed` : 'No changes yet'}</b></MasterPopupNote>
        : <MasterPopupNote>Adding a {T.label} to {inCritical ? 'Critical Vault' : canProtect && scope === 'team' ? 'Team Vault' : 'My Vault'} · fields marked <MasterRequiredMark /> are required</MasterPopupNote>}
      footer={<>
        {!editing && onChangeType && <MasterPopupButton onClick={onChangeType}><Svg icon="swap" />Change type</MasterPopupButton>}
        <MasterPopupButton onClick={onClose}>Close</MasterPopupButton>
        <MasterPopupButton primary busy={saving} onClick={save} disabled={editing && !changedCount && !attNew.length && !attRemoved.length}
          title={editing && !changedCount && !attNew.length && !attRemoved.length ? 'Change a field to update this credential' : undefined}>
          <Svg icon="check" sw={2.6} />{saving ? (editing ? 'Updating…' : 'Saving…') : editing ? 'Update Credential' : 'Save Credential'}
        </MasterPopupButton>
      </>}>
      <div className="cv-pop" ref={bodyRef}>
        {locked && (
          <div className="cv-form-note">
            <Svg d={CP_I.lock} size={14} />
            <span>This credential is locked, so its details are not shown. Anything you leave untouched keeps its saved value — fill in only what you want to change.</span>
          </div>
        )}
        <Section ico="lock" title="Credential Details" sub={`ID, name and category of this ${l} credential`} items={s1} />
        <Section ico={T.icon} title={`${T.label} Details`} sub={`${T.description || `Only the fields a ${l} needs`} — only what a ${l} needs`}
          items={typeItems} after={T.twofa ? undefined : twofaCard} />
        {xtItems.length > 0 && <Section ico={SHIELD_CHECK} title="Recovery & Proof" sub={xtSub} items={xtItems} />}
        <Section ico="shield" title="Security Details" sub={secSub} items={s3} after={T.twofa ? twofaCard : undefined} />
        {critical && canProtect && (
          <div id="cpSec">
            <Section ico="lock" title="Critical Access Protection" sub="Locks this credential behind approvals and 2FA — applied every time it is revealed"
              items={[{
                span: 4,
                render: () => (
                  <ProtectionBody key="cp" v={prot} policy={policyGate} hasMain={twofaLocks} twofaOn={twofaOn} mainChip={twofaChip}
                    set={p => { setProt(s => ({ ...s, ...p })); clr('lock_admin'); }}
                    auth={auth} authBox={authBox} picker={step3Picker} errors={errors} />
                ),
              }]} />
          </div>
        )}
      </div>
    </CvPopup>
  );
}
