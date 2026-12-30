import { Fragment, Suspense, lazy, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { MasterIcon, MasterPopupButton } from '../master-kit';
import { MkPill, type MkTone } from '../master-kit/MasterCells';
import { useToast } from '../../contexts/ToastContext';
import { saveApiBlob } from '../../utils/downloadFile';
import { formatDmy } from '../../utils/formatDmy';
import { ESignRequest, ESignCard, ESignBulk, ESignDocCard, ESignVersions, ESignVersionRow, useSignerContacts, type ESignBox, type ESignBoxes } from '../../pages/clm/operations/CtcESignRequest';
import CtcSignatoryPicker, { type CtcSignContact, type CtcSignatoryParty } from '../../pages/clm/operations/CtcSignatoryPicker';
import '../../pages/clm/document-masters/clm-library.css';
import { VAULT_ICON } from './vaultIcons';
import { remindSignature, saveSignatureFile, type VaultSignFile } from './vaultSignActions';
import type { VaultDocBody, VaultDocParty, VaultDocSource } from './VaultDocEditor';
import VaultDeclineReason from './VaultDeclineReason';

const VaultDocEditor = lazy(() => import('./VaultDocEditor'));

export type VaultESignBox = ESignBox;
export type VaultESignDoc = {
  key: string;
  title: string;
  code?: string;
  kind: 'Trade Documents' | 'Agreements';
  tile: string;
  status: string;
  tone: MkTone;
  generated?: string;
  required?: boolean;
  roles: string[];
  placeholderParties?: VaultDocParty[];
  needsEmail: boolean;
  pickSigner?: boolean;
  blocked?: string;
  locked?: 'signed' | 'sent';
  resend?: boolean;
  sigId?: number;
  reminders?: number;
  fileStem?: string;
  preview?: () => Promise<Blob>;
  edit?: { load: () => Promise<VaultDocSource>; render: (body: VaultDocBody) => Promise<Blob> };
  word?: (body?: VaultDocBody) => Promise<Blob>;
};
export type VaultESignEdits = Record<string, VaultDocBody>;
export type VaultESignParty = { name: string; email?: string; kind: string; sourceType: string; sourceId?: string | number; isOrg?: boolean; sentTo?: VaultESignSigner };
export type VaultESignSigner = { name: string; email: string };
export type VaultESignRefs = {
  shipment?: string | null;
  shipmentDate?: string | null;
  opportunity?: string | null;
  opportunityDate?: string | null;
  customer?: { name?: string | null; code?: string | null } | null;
  consignee?: { name?: string | null; code?: string | null } | null;
};
export type VaultESignBoxes = Record<string, ESignBoxes>;

type Props = {
  vault: string;
  context?: string;
  refs: VaultESignRefs;
  docs: VaultESignDoc[];
  parties: Record<string, VaultESignParty>;
  active?: string;
  selected?: string[];
  pickContact?: boolean;
  zIndex?: number;
  onSend: (docs: VaultESignDoc[], signers: Record<string, VaultESignSigner>, boxes: VaultESignBoxes, edits: VaultESignEdits) => Promise<string>;
  onClose: () => void;
  onSent: () => void;
};

type DocVer = { v: number; body: VaultDocBody; at: number; note: string; draft: boolean };

const DL_MENU_H = 150;
const KINDS: VaultESignDoc['kind'][] = ['Trade Documents', 'Agreements'];
const TONE_STATE: Partial<Record<MkTone, string>> = { green: 'ok', amber: 'warn', crimson: 'dec', grey: 'dec' };

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const stamp = (t: number) => `${formatDmy(t)} ${new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false })}`;
const errText = (e: unknown) => (e as { response?: { data?: { message?: string } } })?.response?.data?.message ?? (e instanceof Error ? e.message : '');
const dmy = (v?: string | null) => (/^\d{4}-\d{2}-\d{2}/.test(v || '') ? formatDmy(v) : (v && v !== '—' ? v : undefined));

function BulkCheck({ checked, some, disabled, label, title, onChange }: { checked: boolean; some?: boolean; disabled?: boolean; label: string; title?: string; onChange: (on: boolean) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (ref.current) ref.current.indeterminate = !!some && !checked; }, [some, checked]);
  return <input ref={ref} type="checkbox" aria-label={label} title={title} checked={checked} disabled={disabled}
    onClick={e => e.stopPropagation()} onChange={e => onChange(e.target.checked)} />;
}

export default function VaultESignRequest(p: Props) {
  const toast = useToast();
  const roleKeys = Object.keys(p.parties);
  const sendable = (d: VaultESignDoc) => !d.blocked;
  const eligible = p.docs.filter(sendable);
  const { emails, lists: contactLists, ready: contactsReady } = useSignerContacts(roleKeys.map(k => ({ key: k, sourceType: p.parties[k].sourceType, sourceId: p.parties[k].sourceId, email: p.parties[k].email })));
  const [docKey, setDocKey] = useState(p.active ?? p.selected?.[0] ?? eligible[0]?.key ?? p.docs[0]?.key ?? '');
  const [bulk, setBulk] = useState<string[]>(() => (p.selected ?? []).filter(k => eligible.some(d => d.key === k)));
  const [allBoxes, setAllBoxes] = useState<VaultESignBoxes>({});
  const [sending, setSending] = useState(false);
  const [pickOpen, setPickOpen] = useState(false);
  const [acting, setActing] = useState<'remind' | VaultSignFile | null>(null);
  const [reminded, setReminded] = useState<Record<string, number>>({});
  const [vhOpen, setVhOpen] = useState(false);
  const [reasonOpen, setReasonOpen] = useState(false);
  const [verBusy, setVerBusy] = useState<number | null>(null);
  const [dlMenu, setDlMenu] = useState<{ v: number; top?: number; bottom?: number; right: number } | null>(null);
  const dlRef = useRef<HTMLDivElement | null>(null);
  const [vers, setVers] = useState<Record<string, DocVer[]>>({});
  const [viewV, setViewV] = useState<Record<string, number>>({});
  const [editing, setEditing] = useState<{ key: string; from: number; source: VaultDocSource } | null>(null);
  const [opening, setOpening] = useState(false);
  const srcCache = useRef(new Map<string, VaultDocSource>());

  const doc = p.docs.find(d => d.key === docKey) ?? p.docs[0];
  const editable = !!doc && sendable(doc);
  const versOf = (d: VaultESignDoc) => vers[d.key] ?? [];
  const latestOf = (d: VaultESignDoc) => { const l = versOf(d); return l.length ? l[l.length - 1].v : 1; };
  const draftOf = (d: VaultESignDoc) => versOf(d).find(x => x.draft);
  const docVers = doc ? versOf(doc) : [];
  const latestV = doc ? latestOf(doc) : 1;
  const draft = doc ? draftOf(doc) : undefined;
  const shownV = doc ? viewV[doc.key] ?? latestV : 1;
  const shownVer = docVers.find(x => x.v === shownV);
  const old = shownV !== latestV;
  const committed = [1, ...docVers.filter(x => !x.draft).map(x => x.v)];
  const latestCommitted = committed[committed.length - 1];
  const canPlace = editable && !old;
  const canEditDoc = editable && !!doc?.edit;
  const signersOf = (d: VaultESignDoc) => d.roles.filter(r => p.parties[r]).map(r => ({ ...p.parties[r], key: r }));
  const signers = doc ? signersOf(doc) : [];
  const boxes = (doc && allBoxes[doc.key]) ?? {};
  const setBoxes = (fn: (prev: ESignBoxes) => ESignBoxes) => setAllBoxes(all => ({ ...all, [docKey]: fn(all[docKey] ?? {}) }));

  useEffect(() => { setVhOpen(false); }, [docKey, shownV]);

  useEffect(() => {
    if (!dlMenu) return;
    const close = () => setDlMenu(null);
    window.addEventListener('resize', close);
    return () => window.removeEventListener('resize', close);
  }, [dlMenu]);

  const openDlMenu = (v: number, b: DOMRect) => {
    const right = Math.max(8, window.innerWidth - b.right);
    setDlMenu(m => (m?.v === v ? null : window.innerHeight - b.bottom < DL_MENU_H ? { v, bottom: window.innerHeight - b.top + 6, right } : { v, top: b.bottom + 6, right }));
  };

  const placedOn = (d: VaultESignDoc) => d.locked ? signersOf(d).length : signersOf(d).filter(s => (allBoxes[d.key]?.[s.key] ?? []).length).length;
  const noEmail = (d: VaultESignDoc) => (d.needsEmail && contactsReady ? signersOf(d).filter(s => !emails[s.key]) : []);
  const sameEmail = (d: VaultESignDoc) => {
    const mail = (k: string) => String(emails[k] || '').trim().toLowerCase();
    const own = signersOf(d).find(s => s.isOrg);
    return d.needsEmail && own && mail(own.key) ? signersOf(d).find(s => !s.isOrg && mail(s.key) === mail(own.key)) : undefined;
  };
  const reasonOf = (d: VaultESignDoc) => {
    if (d.blocked) return d.blocked;
    const dv = draftOf(d);
    if (dv) return `v${dv.v} is in review — mark it reviewed first`;
    const miss = noEmail(d);
    if (miss.length) return `No contact email for ${miss.map(s => s.name).join(', ')}`;
    const twin = sameEmail(d);
    if (twin) return `Our Organization and ${twin.name} have the same email`;
    const open = signersOf(d).length - placedOn(d);
    if (open > 0) return `${plural(open, 'signature field')} not placed`;
    return '';
  };
  const targets = bulk.length ? p.docs.filter(d => bulk.includes(d.key)) : (doc && editable ? [doc] : []);
  const readyCount = targets.filter(d => !reasonOf(d)).length;
  const ready = contactsReady && targets.length > 0 && readyCount === targets.length && !(!bulk.length && old);
  const startSend = () => { if (!ready) return; if (pickParties.length) setPickOpen(true); else void send(); };
  const placedCount = doc ? placedOn(doc) : 0;
  const locked = doc?.locked;
  const remindCount = doc ? (reminded[doc.key] ?? doc.reminders ?? 0) : 0;
  const single = !bulk.length;
  const missingEmail = doc ? noEmail(doc) : [];
  const twinEmail = doc ? sameEmail(doc) : undefined;
  const unplaced = signers.filter(s => !(boxes[s.key] ?? []).length);
  const fieldTotal = signers.reduce((n, s) => n + (boxes[s.key] ?? []).length, 0);
  const allOn = eligible.length > 0 && bulk.length === eligible.length;

  const toggleBulk = (k: string, on: boolean) => setBulk(prev => (on ? [...prev.filter(x => x !== k), k] : prev.filter(x => x !== k)));
  const contactOf = (k: string) => { const list = contactLists[k] ?? []; return list.find(c => c.is_primary && c.email) ?? list.find(c => c.email); };

  const pickRoles = p.pickContact ? Array.from(new Set(targets.filter(d => d.needsEmail || d.pickSigner).flatMap(d => d.roles))).filter(k => p.parties[k] && !p.parties[k].isOrg) : [];
  const pickParties: CtcSignatoryParty[] = pickRoles.map(k => {
    const s = p.parties[k];
    const list = (contactLists[k] ?? []).filter(c => c.name || c.email);
    const contacts: CtcSignContact[] = list.length
      ? list.map(c => ({ name: String(c.name || c.email || ''), title: c.designation || undefined, email: c.email ? String(c.email) : undefined, phone: c.phone ? String(c.phone) : undefined, primary: !!c.is_primary }))
      : s.email ? [{ name: s.name, email: s.email, primary: true }] : [];
    return { key: k, name: s.name, role: s.kind, code: s.sourceId !== undefined && s.sourceId !== null ? String(s.sourceId) : undefined, contacts };
  });
  const mailOf = (v?: string) => String(v || '').trim().toLowerCase();
  const ownKey = targets.flatMap(d => d.roles).find(k => p.parties[k]?.isOrg);
  const ownMail = ownKey ? mailOf(emails[ownKey]) : '';
  const pickLocked = Object.fromEntries(pickParties.flatMap(x => {
    const to = p.parties[x.key].sentTo;
    if (!to?.email || mailOf(to.email) === ownMail) return [];
    const exact = x.contacts.findIndex(c => mailOf(c.email) === mailOf(to.email) && mailOf(c.name) === mailOf(to.name));
    const at = exact >= 0 ? exact : x.contacts.findIndex(c => mailOf(c.email) === mailOf(to.email));
    return at >= 0 ? [[x.key, at]] : [];
  }));
  const pickInitial = Object.fromEntries(pickParties.flatMap(x => {
    if (pickLocked[x.key] !== undefined) return [[x.key, pickLocked[x.key]]];
    const main = x.contacts.findIndex(c => c.primary && c.email);
    const at = main >= 0 ? main : x.contacts.findIndex(c => c.email);
    return at >= 0 ? [[x.key, at]] : [];
  }));
  const sendPicked = (picked: Record<string, CtcSignContact>) => {
    const twin = ownMail ? pickParties.find(x => mailOf(picked[x.key]?.email) === ownMail) : undefined;
    if (twin) { toast.error('Select another contact', `Our Organization and ${twin.name} have the same email — each signer needs a different email.`); return; }
    void send(picked);
  };

  const send = async (picked: Record<string, CtcSignContact> = {}) => {
    if (sending || !ready) return;
    setSending(true);
    try {
      const signerMap = Object.fromEntries(roleKeys.map(k => [k, { name: picked[k]?.name || contactOf(k)?.name || p.parties[k].name, email: String(picked[k]?.email || emails[k] || '') }]));
      const edits: VaultESignEdits = Object.fromEntries(targets.flatMap(d => {
        const last = versOf(d).filter(x => !x.draft).pop();
        return last ? [[d.key, last.body]] : [];
      }));
      const msg = await p.onSend(targets, signerMap, allBoxes, edits);
      toast.success('Sent for signing', msg);
      setPickOpen(false);
      p.onSent();
    } catch (e) {
      toast.error('Could not send', errText(e) || 'Failed to send for signature.');
    } finally { setSending(false); }
  };

  const act = async (kind: 'remind' | VaultSignFile) => {
    if (!doc?.sigId || acting) return;
    setActing(kind);
    try {
      if (kind === 'remind') {
        const n = await remindSignature(doc.sigId);
        setReminded(m => ({ ...m, [doc.key]: n || remindCount + 1 }));
        toast.success('Reminder sent', `${doc.title} — the signer has been reminded.`);
      } else {
        await saveSignatureFile(doc.sigId, kind, doc.fileStem ?? 'document');
      }
    } catch (e) {
      toast.error(kind === 'remind' ? 'Could not send reminder' : kind === 'signed' ? 'Could not download the signed copy' : 'Could not download the certificate', errText(e) || 'Please try again.');
    } finally { setActing(null); }
  };

  const downloadVersion = async (v: number, kind: 'pdf' | 'docx' = 'pdf') => {
    const body = docVers.find(x => x.v === v)?.body;
    const word = doc?.word;
    const load = kind === 'docx' ? word && (() => word(body)) : body && doc?.edit ? () => doc.edit!.render(body) : doc?.preview;
    if (!doc || !load || verBusy !== null) return;
    setVerBusy(v);
    try {
      await saveApiBlob(await load(), `${doc.fileStem ?? 'document'}_v${v}.${kind}`, kind);
    } catch (e) {
      toast.error('Download failed', errText(e) || `Could not download ${doc.title} v${v}.`);
    } finally { setVerBusy(null); }
  };

  const showVersion = (v: number) => {
    if (!doc) return;
    setViewV(m => { const n = { ...m }; if (v === latestV) delete n[doc.key]; else n[doc.key] = v; return n; });
    setVhOpen(false);
  };
  const openEdit = async () => {
    if (!doc?.edit || !canEditDoc || opening) return;
    setVhOpen(false);
    setOpening(true);
    try {
      const src = srcCache.current.get(doc.key) ?? await doc.edit.load();
      srcCache.current.set(doc.key, src);
      const b = shownVer?.body;
      setEditing({ key: doc.key, from: shownV, source: b ? { ...src, content: b.content, header: b.header ?? src.header, footer: b.footer ?? src.footer } : src });
    } catch (e) {
      toast.error('Could not open the editor', errText(e) || `Could not load ${doc.title} for editing.`);
    } finally { setOpening(false); }
  };
  const saveEdit = (body: VaultDocBody | null) => {
    const ed = editing;
    if (!ed) return;
    setEditing(null);
    if (!body) { toast.info('No changes', `Nothing was edited — still on v${latestV}.`); return; }
    const full: VaultDocBody = { ...docVers.find(x => x.v === ed.from)?.body, ...body };
    const d = p.docs.find(x => x.key === ed.key);
    const note = ed.from !== latestV ? `Revised from v${ed.from}` : d?.status === 'Declined' ? 'Revised after decline' : 'Edited before sending';
    if (draft) {
      setVers(m => ({ ...m, [ed.key]: (m[ed.key] ?? []).map(x => (x.draft ? { ...x, body: full, at: Date.now(), note } : x)) }));
      toast.success(`v${draft.v} updated`, 'Still in review — mark it reviewed when done.');
    } else {
      const nv = latestV + 1;
      setVers(m => ({ ...m, [ed.key]: [...(m[ed.key] ?? []), { v: nv, body: full, at: Date.now(), note, draft: true }] }));
      toast.success(`Saved as v${nv} · in review`, 'Review it and mark it reviewed — it joins Version History after that.');
    }
    setViewV(m => { const n = { ...m }; delete n[ed.key]; return n; });
  };
  const markReviewed = () => {
    if (!doc || !draft) return;
    setVers(m => ({ ...m, [doc.key]: (m[doc.key] ?? []).map(x => (x.draft ? { ...x, draft: false } : x)) }));
    toast.success(`v${draft.v} reviewed`, 'Added to Version History — ready to send.');
  };
  const verNote = (v: number) => (v === 1 ? 'Initial version' : docVers.find(x => x.v === v)?.note ?? '');

  const need = targets.length - readyCount;
  const hint: ReactNode = !contactsReady ? 'Loading signing contacts…'
    : bulk.length ? <><b>{plural(bulk.length, 'document')} selected</b> for bulk send · {readyCount} ready{need ? <> · <b>{need}</b> need attention (see the cards on the left)</> : ' — all will be sent together'}.</>
    : !doc ? 'No document to send.'
    : locked === 'signed' ? <><b>{doc.title}</b> is signed by all parties — download the signed copy or the certificate of completion.</>
    : locked === 'sent' ? <><b>{doc.title}</b> is awaiting signature{remindCount > 0 && ` · ${plural(remindCount, 'reminder')} sent`} — you can send a reminder.</>
    : !editable ? <><b>{doc.title}</b> {doc.blocked}.</>
    : old ? <>You are viewing <b>v{shownV}</b>, an earlier version — switch to <b>v{latestV}</b> in Version History to send.</>
    : draft ? <><b>v{draft.v}</b> of <b>{doc.title}</b> is in review — mark it reviewed before sending.</>
    : missingEmail.some(s => s.isOrg) ? `No email on the branch record of ${missingEmail.find(s => s.isOrg)!.name} — add it in the branch first`
    : twinEmail ? <>Our Organization and <b>{twinEmail.name}</b> have the same email — each signer needs a different email.</>
    : missingEmail.length ? `No contact email for ${missingEmail.map(s => s.name).join(', ')} — add a contact person in the master first`
    : unplaced.length ? <>Place signature fields for <b>{unplaced.map(s => s.name).join(', ')}</b> on <b>{doc.title}</b>.</>
    : <>Ready — <b>{doc.title}</b> will be sent to {signers.map(s => s.name).join(', ')}.</>;

  const fieldsOnDoc = locked ? signers.length : fieldTotal;
  const r = p.refs;

  return (
    <ESignRequest
      ariaLabel="e-Signature Request"
      zIndex={p.zIndex}
      kicker={`${p.vault} Evidence Vault · ${p.context ?? 'Case to Case'}`}
      cards={<>
        <ESignCard icon={VAULT_ICON.truck} label="Shipment ID" value={r.shipment || undefined} sub={dmy(r.shipmentDate)} />
        <ESignCard icon={VAULT_ICON.target} label="Opportunity ID" value={r.opportunity || undefined} sub={dmy(r.opportunityDate)} />
        <ESignCard icon={VAULT_ICON.user} label="Customer" value={r.customer?.name || undefined} sub={r.customer?.code || undefined} />
        <ESignCard icon={VAULT_ICON.home} label="Consignee" value={r.consignee?.name || undefined} sub={r.consignee?.code || undefined} />
        <ESignCard icon={VAULT_ICON.file} label="Document" value={doc?.title} sub={doc ? [doc.code, `v${shownV}`].filter(Boolean).join(' · ') : undefined} />
        <ESignCard icon={VAULT_ICON.calendar} label="Generated Date" value={dmy(doc?.generated)} sub={doc ? (doc.required === false ? 'Not Necessary' : 'Necessary') : undefined} />
      </>}
      docs={<>
        {eligible.length > 0 && (
          <ESignBulk check={<BulkCheck label="Select every document that can be sent" checked={allOn} some={bulk.length > 0} onChange={on => setBulk(on ? eligible.map(d => d.key) : [])} />}
            note={bulk.length ? `${bulk.length} of ${eligible.length} eligible selected` : `${plural(eligible.length, 'unsent or declined document')} can be sent together`} />
        )}
        {KINDS.map(kind => {
          const list = p.docs.filter(d => d.kind === kind);
          if (!list.length) return null;
          return (
            <Fragment key={kind}>
              <div className="esr-sec">{kind} <em>{list.length}</em></div>
              {list.map(d => {
                const inBulk = bulk.includes(d.key);
                const why = inBulk ? reasonOf(d) : '';
                const needs = signersOf(d).length;
                return (
                  <ESignDocCard key={d.key} on={d.key === doc?.key} className={`evv-esr-doc${d.locked === 'signed' ? ' is-signed' : ''}`} onPick={() => setDocKey(d.key)}
                    check={<BulkCheck label={`Select ${d.title} for bulk send`} checked={inBulk} disabled={!sendable(d)}
                      title={sendable(d) ? (inBulk ? 'Remove from bulk send' : 'Add to bulk send') : `${d.title} ${d.blocked}`}
                      onChange={on => toggleBulk(d.key, on)} />}
                    tile={d.tile} title={d.title} code={d.code}
                    status={<MkPill dot tone={d.tone}>{d.status}</MkPill>}
                    chips={<><span title={draftOf(d) ? 'Version — in review' : 'Version'}>{VAULT_ICON.history}v{latestOf(d)}</span>{needs > 0 && <span title="Signature fields placed">{VAULT_ICON.pen}{placedOn(d)}/{needs}</span>}</>}
                    extra={inBulk && <span className={`evv-esr-bk${why ? ' is-bad' : ''}`}>{why ? VAULT_ICON.warning : VAULT_ICON.tick}{why || 'Ready to send'}</span>} />
                );
              })}
            </Fragment>
          );
        })}
      </>}
      preview={{
        key: `${docKey}:${shownV}:${shownVer?.at ?? 0}`,
        load: shownVer && doc?.edit ? () => doc.edit!.render(shownVer.body) : doc?.preview,
        onError: () => { if (doc) toast.error('Preview failed', doc.locked ? `Could not load ${doc.title} from Zoho Sign.` : `Could not render ${doc.title} v${shownV} for signing.`); },
        title: doc ? [doc.title, doc.code, `v${shownV}`].filter(Boolean).join(' · ') : '',
        version: `v${shownV}`,
        bodyClass: 'evv-esr-pvb',
        empty: <div className="esr-sheet__ld evv-esr-nopv">{VAULT_ICON.info}{locked ? `Couldn’t load the ${locked === 'signed' ? 'signed' : 'sent'} copy from Zoho Sign` : 'No preview available for this document'}</div>,
        banner: <>
          {locked && <div className="evv-esr-bar">{VAULT_ICON.lock}<span>{locked === 'signed' ? 'Signed document — read-only.' : 'Sent for signature — the document and its signature fields are locked.'}</span></div>}
          {!locked && editable && old && <div className="evv-esr-bar is-old">{VAULT_ICON.history}<span>Viewing <b>v{shownV}</b> ({verNote(shownV)}) — an earlier version. Use <b>Edit v{shownV}</b> to create a new version from it, or switch versions from <b>Version History</b>.</span></div>}
          {!locked && editable && !old && draft && (
            <div className="evv-esr-bar is-rev">{VAULT_ICON.warning}
              <span><b>v{draft.v}</b> is in review{fieldTotal > 0 && <> — check the <b>{plural(fieldTotal, 'signature field')}</b> carried over from v{draft.v - 1}</>}. Further edits update v{draft.v}; mark it reviewed to add it to Version History and enable sending.</span>
              <MasterPopupButton primary onClick={markReviewed}>{MasterIcon.check(13, 3)}Mark as reviewed</MasterPopupButton>
            </div>
          )}
        </>,
        actions: ({ pageCount, pdfReady }) => doc && (
          <div className="esr-pv__acts">
            <span className="esr-pill"><i />v{shownV} · Current</span>
            {draft && shownV === draft.v ? <span className="esr-pill evv-esr-rev"><i />In review</span> : shownV === latestCommitted && <span className="esr-pill is-ok"><i />Latest</span>}
            <ESignVersions count={committed.length} total={committed.length} open={vhOpen} setOpen={setVhOpen} keep={dlRef} menuClass="evv-esr-vhm">
              {[...committed].reverse().map(v => {
                const on = v === shownV;
                const ver = docVers.find(x => x.v === v);
                return (
                  <ESignVersionRow key={v} no={v} on={on} className="evv-esr-vi" label={`${verNote(v)} · ${doc.title}`}
                    pills={<>{locked === 'signed' && v === latestCommitted && <span className="esr-pill is-ok"><i />Signed</span>}{v === latestCommitted && <span className="esr-pill is-ok"><i />Latest</span>}</>}
                    meta={<>{VAULT_ICON.calendar}<span>{ver ? stamp(ver.at) : dmy(doc.generated) ?? 'Not generated yet'}</span>{on && pdfReady && <><i />{plural(pageCount, 'page')}</>}{on && <><i />{plural(fieldsOnDoc, 'field')}</>}</>}
                    dl={{ title: `Download Version ${v}`, disabled: verBusy !== null || !(ver ? doc.edit : doc.preview), busy: verBusy === v, menu: true, open: dlMenu?.v === v, onClick: e => openDlMenu(v, e.currentTarget.getBoundingClientRect()) }}
                    onPick={() => showVersion(v)} />
                );
              })}
            </ESignVersions>
            {doc.status === 'Declined' && doc.sigId && (
              <MasterPopupButton onClick={() => setReasonOpen(true)} title="Why the signer declined this document">{VAULT_ICON.reason}Declined Reason</MasterPopupButton>
            )}
            <MasterPopupButton primary busy={opening} disabled={!canEditDoc || opening} onClick={() => void openEdit()}
              title={canEditDoc ? (old ? `Edit v${shownV} to create a new version from it` : 'Edit the document content — saving creates a new version for review') : editable ? `${doc.title} is edited from its own page` : 'Only unsent or declined documents can be edited'}>
              {!opening && MasterIcon.edit(14)}{old ? `Edit v${shownV}` : 'Edit'}
            </MasterPopupButton>
          </div>
        ),
      }}
      signers={signers.map(s => ({
        key: s.key,
        name: s.name,
        isOrg: s.isOrg,
        role: s.kind,
        code: s.sourceId !== undefined && s.sourceId !== null ? String(s.sourceId) : undefined,
        title: emails[s.key] || s.name,
        lines: s.isOrg && emails[s.key] ? <span className="esr-party__em" title={emails[s.key]}>{MasterIcon.mail(12)}<span>{emails[s.key]}</span></span> : undefined,
        warn: missingEmail.some(m => m.key === s.key) ? (s.isOrg ? 'No email on the organisation (branch) record' : 'No contact email') : undefined,
      }))}
      boxes={boxes}
      setBoxes={setBoxes}
      canPlace={canPlace}
      hideLockedPlacement
      hero={{
        title: doc?.title ?? '',
        code: doc?.code,
        version: `v${shownV} · ${draft && shownV === draft.v ? 'In review' : 'Current'}`,
        status: <b className={`evv-esr-st is-${(doc && TONE_STATE[doc.tone]) || 'bad'}`}>{doc?.status}</b>,
        placed: placedCount,
      }}
      notice={<>
        {doc && !editable && (
          <div className="evv-esr-hint">{locked ? VAULT_ICON.lock : VAULT_ICON.info}<span>{locked ? `This document is ${locked === 'sent' ? 'sent for signature' : 'signed'} — its signature fields are locked.` : <><b>{doc.title}</b> {doc.blocked}.</>}</span></div>
        )}
        {doc && editable && old && (
          <div className="evv-esr-hint">{VAULT_ICON.history}<span>Viewing <b>v{shownV}</b>, an earlier version — switch to <b>v{latestV}</b> to place signature fields.</span></div>
        )}
      </>}
      noFieldText={canPlace ? undefined : editable ? 'Switch to the latest version to place fields' : locked === 'signed' ? 'Signed — the field is on the signed copy' : locked ? 'Field placed and locked in the sent document' : 'Fields can’t be placed on this document'}
      note={hint}
      noteClass={ready ? 'evv-esr-ok' : single && (missingEmail.length || twinEmail) ? 'is-x' : undefined}
      noteIcon={ready ? VAULT_ICON.tick : undefined}
      actions={() => (<>
        {single && locked === 'sent' && (
          <MasterPopupButton className="evv-esr-remind" busy={acting === 'remind'} disabled={!doc?.sigId || !!acting} onClick={() => void act('remind')}>
            {acting !== 'remind' && VAULT_ICON.bell}Send Reminder{remindCount > 0 && <span className="evv-esr-rc">{remindCount}</span>}
          </MasterPopupButton>
        )}
        {single && locked === 'signed' ? (<>
          <MasterPopupButton busy={acting === 'certificate'} disabled={!doc?.sigId || !!acting} onClick={() => void act('certificate')}>
            {acting !== 'certificate' && VAULT_ICON.award}Download Certificate
          </MasterPopupButton>
          <MasterPopupButton primary busy={acting === 'signed'} disabled={!doc?.sigId || !!acting} onClick={() => void act('signed')}>
            {acting !== 'signed' && VAULT_ICON.download}Download Signed Copy
          </MasterPopupButton>
        </>) : (
          <MasterPopupButton primary busy={sending} disabled={!ready || !!acting}
            onClick={startSend}
            title={ready ? 'Send via Zoho Sign' : !single ? 'Every selected document must be ready — see the cards on the left' : old ? `Switch to v${latestV} to send` : draft ? `Mark v${draft.v} as reviewed first` : locked === 'sent' ? 'Already sent — use Send Reminder' : doc && !editable ? `${doc.title} ${doc.blocked}` : 'Place a signature field for every signing party first'}>
            {!sending && VAULT_ICON.send}
            {sending ? 'Sending…' : !single ? <>Send Selected<span className="evv-esr-bc">{bulk.length}</span></> : doc?.resend ? 'Resend for Signature' : 'Send for Signature'}
          </MasterPopupButton>
        )}
      </>)}
      sending={sending}
      busy={!!acting}
      escapeOff={!!editing || opening || pickOpen}
      onEscape={() => { if (dlMenu) { setDlMenu(null); return true; } if (vhOpen) { setVhOpen(false); return true; } return false; }}
      onClose={p.onClose}>
      {editing && doc && editing.key === doc.key && (
        <Suspense fallback={null}>
          <VaultDocEditor vault={p.vault} title={doc.title} code={doc.code} kind={doc.kind} status={doc.status}
            from={editing.from} latest={editing.from === latestV} savesAs={draft ? draft.v : latestV + 1} updatesDraft={!!draft}
            source={editing.source} parties={doc.placeholderParties} onSave={saveEdit}
            onCancel={dirty => { setEditing(null); if (dirty) toast.info('Edits discarded', 'No new version was created.'); }} />
        </Suspense>
      )}
      {dlMenu && doc && createPortal(
        <div ref={dlRef}>
          <div className="cdl-dl-backdrop" style={{ zIndex: (p.zIndex ?? 9080) + 30 }} onClick={() => setDlMenu(null)} />
          <div className="cdl-dl-menu evv-dl" style={{ top: dlMenu.top, bottom: dlMenu.bottom, right: dlMenu.right, zIndex: (p.zIndex ?? 9080) + 31 }} role="menu">
            <div className="cdl-dl-menu__hd">Download Version {dlMenu.v}{draft && dlMenu.v === draft.v ? ' · in review' : ''}</div>
            <button type="button" role="menuitem" className="cdl-dl-item" onClick={() => { const v = dlMenu.v; setDlMenu(null); void downloadVersion(v); }}>
              <span className="cdl-dl-item__ic is-pdf">{VAULT_ICON.file}</span>
              <span className="cdl-dl-item__t"><b>PDF Document</b><small>Print-ready .pdf · A4</small></span>
            </button>
            <button type="button" role="menuitem" aria-disabled={!doc.word || undefined} className={doc.word ? 'cdl-dl-item' : 'cdl-dl-item is-off'}
              title={doc.word ? undefined : 'Word copy is available only before the document is sent'}
              onClick={() => { const v = dlMenu.v; setDlMenu(null); if (doc.word) void downloadVersion(v, 'docx'); else toast.info('Word copy not available', 'A sent or signed document can be downloaded as PDF only.'); }}>
              <span className="cdl-dl-item__ic is-docx">{VAULT_ICON.file}</span>
              <span className="cdl-dl-item__t"><b>Word Document</b><small>Editable .docx for MS Word</small></span>
            </button>
          </div>
        </div>,
        document.body,
      )}
      {reasonOpen && doc && (
        <VaultDeclineReason name={doc.title} code={doc.code} sigId={doc.sigId ?? null} optional={doc.required === false} agreement={doc.kind === 'Agreements'}
          context={r.shipment || r.opportunity} onClose={() => setReasonOpen(false)} onView={() => setReasonOpen(false)}
          onResend={ready ? () => { setReasonOpen(false); startSend(); } : undefined} />
      )}
      {pickOpen && (
        <CtcSignatoryPicker code={r.opportunity || r.shipment || ''} title={targets.length === 1 ? targets[0].title : `${targets.length} documents`} parties={pickParties} initial={pickInitial} locked={Object.keys(pickLocked)}
          busy={sending} zIndex={(p.zIndex ?? 9080) + 40} onClose={() => { if (!sending) setPickOpen(false); }} onSend={sendPicked} />
      )}
    </ESignRequest>
  );
}
