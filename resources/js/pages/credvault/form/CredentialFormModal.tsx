import { useEffect, useMemo, useState } from 'react';
import { MasterPopupButton, MasterPopupEmpty } from '../../../components/master-kit';
import { cvApi, recentDetail, rowHints, type CredentialDetail, type CredentialRow, type TypeDef } from '../cvApi';
import { CvPopup, RiskFlag, ShimCredForm, Svg, errMsg, useCvMeta } from '../shared';
import CredentialForm from './CredentialForm';
import TypePicker from './TypePicker';
import './form.css';

export interface CredentialFormProps {
  credentialId?: number;
  initialType?: string;
  critical?: boolean;
  prefillPassword?: string;
  scope?: 'personal' | 'team';
  departmentId?: number | null;
  previewRow?: CredentialRow;
  /** Detail already loaded for `credentialId` (e.g. by the view drawer): used instead of fetching it again. */
  initialDetail?: CredentialDetail;
  onClose: () => void;
  onSaved: (c: CredentialDetail) => void;
}

const SAMPLE_PW = ['', 'tally123', 'tallycloud2026', 'Tally@2026', 'Tq#9vL!m2Rx$8wPz'];

function previewDetail(row: CredentialRow, T: TypeDef): CredentialDetail {
  const loose = row as unknown as Record<string, unknown>;
  return {
    ...row,
    rotation_days: row.rotation_days ?? 90,
    can: row.can ? { ...row.can, edit_protection: true } : row.can,
    locked: false, updated_by: row.owner.name,
    fields: T.fields.filter(f => f.kind !== 'file').map(f => {
      const own = typeof loose[f.key] === 'string' ? loose[f.key] as string : null;
      const value = f.secret ? (row.has_password ? SAMPLE_PW[row.strength_level] || null : null)
        : own ?? (f.kind === 'url' ? row.url : null);
      return { key: f.key, label: f.label, kind: f.kind, value, masked: f.secret, has_value: f.secret ? row.has_password : !!value };
    }),
    recovery: { reg_email: null, reg_phone: null, has_recovery_key: false },
    notes: null, attachments: [],
    protection: row.risk === 'critical' ? {
      admin: row.lock_steps.includes('admin'), admin_user: null,
      manager: row.lock_steps.includes('manager'), manager_user: null,
      otp: row.lock_steps.includes('otp'), otp_linked: row.lock_steps.includes('otp'),
      policy: { admin: true, manager: true, otp: true },
    } : undefined,
  };
}

/* What the loaded form's header will show, known up front from the list row,
   so the header does not change once the detail arrives. */
interface WaitHead { T: TypeDef; noun: string; name: string; code: string; risk: string }

function Wait({ title, text, onClose, error, onRetry, head }: { title: string; text: string; onClose: () => void; error?: boolean; onRetry?: () => void; head?: WaitHead }) {
  const h = !error ? head : undefined;
  return (
    <CvPopup size="form" width={1240} icon={h ? h.T.icon : 'lock'} title={h ? `Edit ${h.noun}` : title} titleTag={h && <RiskFlag risk={h.risk} />} onClose={onClose}
      sub={h && <>Update <b>{h.name}</b> <b>{h.code}</b> — every field is pre-filled, change only what you need.</>}
      footer={<>
        <MasterPopupButton onClick={onClose}>Close</MasterPopupButton>
        {onRetry && <MasterPopupButton primary onClick={onRetry}>Try again</MasterPopupButton>}
      </>}>
      {error ? <MasterPopupEmpty icon={<Svg icon="lock" />} title="Could not open the form">{text}</MasterPopupEmpty> : <ShimCredForm />}
    </CvPopup>
  );
}

export default function CredentialFormModal({ credentialId, initialType, critical, prefillPassword, scope, departmentId, previewRow, initialDetail, onClose, onSaved }: CredentialFormProps) {
  const { meta, typeOf, error: metaFailed, reload: reloadMeta } = useCvMeta();
  const [typeKey, setTypeKey] = useState<string | null>(credentialId ? null : initialType ?? null);
  const [detail, setDetail] = useState<CredentialDetail | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const retryMeta = () => { setRetrying(true); reloadMeta().finally(() => setRetrying(false)); };

  const previewT = previewRow ? typeOf(previewRow.type) : null;
  const preview = useMemo(() => (previewRow && previewT ? previewDetail(previewRow, previewT) : null), [previewRow, previewT]);
  useEffect(() => { if (preview) { setDetail(preview); setTypeKey(preview.type); } }, [preview]);

  useEffect(() => {
    if (!credentialId || previewRow) return;
    setFailed(null);
    // Detail handed in, or fetched moments ago by the view drawer this Edit was clicked from.
    const ready = initialDetail && initialDetail.id === credentialId ? initialDetail : recentDetail(credentialId);
    if (ready) {
      if (ready.can && !ready.can.edit) setFailed('Only the owner, a Vault Admin or someone with Full Access can edit this credential.');
      else { setDetail(ready); setTypeKey(ready.type); }
      return;
    }
    let on = true;
    setDetail(null);
    cvApi.show(credentialId)
      .then(d => {
        if (!on) return;
        if (d.can && !d.can.edit) setFailed('Only the owner, a Vault Admin or someone with Full Access can edit this credential.');
        else { setDetail(d); setTypeKey(d.type); }
      })
      .catch(e => { if (on) setFailed(errMsg(e)); });
    return () => { on = false; };
  }, [credentialId]);

  // A new credential: ask for its next code while the type picker is still open,
  // so the form already has it when a type is picked (the form's own request reuses this one).
  useEffect(() => { if (!credentialId) cvApi.prefetchNextCode(!!critical); }, [credentialId, critical]);

  const T = typeOf(typeKey);
  const title = credentialId ? 'Edit Credential' : 'Add Credential';

  // Header for the loading state, built the same way CredentialForm builds its own.
  const hint = credentialId ? rowHints.get(credentialId) : undefined;
  const hintT = hint ? typeOf(hint.type) : null;
  const head: WaitHead | undefined = hint && hintT ? {
    T: hintT,
    noun: (critical || !!hint.critical_code) && /\bcredentials?$/i.test(hintT.label) ? hintT.label : `${hintT.label} Credentials`,
    name: hint.name, code: hint.code, risk: hint.risk,
  } : undefined;

  if (failed) return <Wait title={title} text={failed} onClose={onClose} error />;
  // A new credential with no type chosen opens on the type picker: show that
  // picker straight away, shimmering until the types arrive, so the popup
  // opens in its final shape and fills in place — no form-shaped loader that
  // is then swapped for a different box. An error still falls through to Wait.
  if (!meta && !credentialId && !typeKey && !(metaFailed && !retrying)) {
    return <TypePicker meta={null} onPick={setTypeKey} onClose={onClose} />;
  }
  if (!meta) {
    const err = retrying ? null : metaFailed;
    return <Wait title={title} text={err ?? 'Loading credential types…'} onClose={onClose} error={!!err} onRetry={err ? retryMeta : undefined} head={head} />;
  }
  if (credentialId && !detail) return <Wait title={title} text="Loading the credential…" onClose={onClose} head={head} />;
  if (credentialId && !T) return <Wait title={title} text={`This credential's type (${typeKey}) is no longer offered.`} onClose={onClose} error />;
  if (!T) return <TypePicker meta={meta} onPick={setTypeKey} onClose={onClose} />;
  return (
    <CredentialForm key={`${T.key}:${detail?.id ?? 'new'}`} meta={meta} T={T} detail={detail} preview={!!previewRow}
      init={{ critical, prefillPassword, scope, departmentId }}
      onClose={onClose} onSaved={onSaved}
      onChangeType={credentialId ? undefined : () => setTypeKey(null)} />
  );
}
