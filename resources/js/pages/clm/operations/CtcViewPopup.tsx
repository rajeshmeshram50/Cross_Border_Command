import { useState } from 'react';
import { MasterPopup, MasterPopupButton, MasterPopupNote, MasterIcon, MkClip } from '../../../components/master-kit';
import api from '../../../api';
import { useToast } from '../../../contexts/ToastContext';
import { clmBlobProblem } from '../shared/clmShared';
import { IC, dashDate, fromIso, saveBlob, sentStamp, useDetail, CtcDownloadMenu, type Party, type Detail } from './ctcListKit';
import './ctc.css';

export type CtcViewPopupProps = {
  /** The contract detail already loaded by the list (its View button showed the spinner); fetched here when missing. */
  preloaded?: Detail | null;
  code: string;
  title: string;
  dbId: number;
  type?: string;
  typeCode?: string;
  from?: string;
  to?: string;
  org?: string;
  createdBy?: string;
  onShare?: () => void;
  onEdit?: () => void;
  onClarify?: () => void;
  onReject?: () => void;
  onApprove?: () => void;
  approving?: boolean;
  approver?: boolean;
  rejectedNote?: string;
  rejectedBy?: string;
  zIndex?: number;
  onClose: () => void;
};

const esc = (s: unknown): string => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const cap = (s?: string): string => (s ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() : '');

const PAPER_CSS = `
*{box-sizing:border-box}
html,body{margin:0}
body{padding:16px;background:linear-gradient(180deg,#f2fbfd,#e8f6fa);font:400 13px/1.7 'DM Sans',system-ui,sans-serif;color:#1f2937}
.paper{position:relative;max-width:760px;min-height:calc(100vh - 32px);margin:0 auto;padding:44px 52px 36px;display:flex;flex-direction:column;background:#fff;box-shadow:0 1px 3px rgba(15,40,60,.08),0 10px 28px -14px rgba(15,40,60,.28)}
.head{text-align:center;padding-bottom:16px;margin-bottom:18px;border-bottom:1px solid #d7eef4}
.eye{font:800 9.5px/1 'DM Sans',sans-serif;letter-spacing:.14em;text-transform:uppercase;color:#0891b2}
.head h1{margin:8px 0 12px;overflow-wrap:anywhere;font:800 20px/1.25 'DM Sans',sans-serif;color:#0c4a6e}
.meta{display:grid;grid-template-columns:repeat(4,1fr);border:1px solid #d7eef4;border-radius:10px;overflow:hidden;text-align:left;background:#f8fdfe}
.meta>div{padding:8px 10px;display:flex;flex-direction:column;gap:4px;min-width:0}
.meta>div+div{border-left:1px solid #d7eef4}
.meta small,.parties>small{font:800 8.5px/1 'DM Sans',sans-serif;letter-spacing:.09em;text-transform:uppercase;color:#64808c}
.meta b{font:700 12px/1.2 'DM Sans',sans-serif;color:#0c4a6e;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.parties{margin-top:12px;text-align:left;display:flex;flex-direction:column;gap:6px}
.pty{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12.5px;line-height:1.4}
.pty em{font-style:normal;width:20px;height:20px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;background:#ecfeff;border:1px solid #a5e6f1;color:#0e7490;font:800 9px/1 'DM Sans',sans-serif}
.pty b{font-weight:800;color:#0c4a6e}
.pty span{font:700 10.5px/1 'DM Sans',sans-serif;color:#0e7490}
.pty .loc{color:#5b7a88;font-weight:600}
.pty i{color:#5b7a88}
.body{overflow-wrap:anywhere}
.body h1{font:800 17px/1.3 'DM Sans',sans-serif;color:#0c4a6e;margin:18px 0 8px}
.body h2,.body h3{font:800 15px/1.3 'DM Sans',sans-serif;color:#0c4a6e;margin:16px 0 8px}
.body p{margin:0 0 10px}
.body ol,.body ul{padding-left:22px;margin:0 0 10px}
.body li::marker{color:#0891b2;font-weight:700}
.body img{max-width:100%}
.body table{width:100%;border-collapse:collapse;margin:8px 0 14px;font-size:12px}
.body td,.body th{border:1px solid #d6e6ec;padding:6px 8px;text-align:left}
.body th{background:#f0fbfd;color:#0c4a6e;font-weight:800;font-size:11px}
.end{display:flex;align-items:center;gap:10px;margin-top:auto;padding-top:24px;font:800 9px/1 'DM Sans',sans-serif;letter-spacing:.12em;text-transform:uppercase;color:#8aa6b1}
.end span{flex:1;height:1px;background:#e2eef2}
.sheet{min-height:1040px;padding:56px 60px 48px;border:1px solid #e3f1f5}
.sheet .body>:first-child{margin-top:0}
.pgl{display:flex;align-items:center;gap:6px;width:max-content;height:24px;margin:12px auto 22px;padding:0 11px 0 9px;border:1px solid #d7eef4;border-radius:999px;background:#fff;font:800 11px/1 'DM Sans',sans-serif;color:#0e7490}
.pgl:last-child{margin-bottom:6px}
.pgl i{width:6px;height:6px;border-radius:50%;background:#0891b2;box-shadow:0 0 0 2px #fff,0 0 0 3.5px #a5e6f1}
@media (max-width:640px){.paper{padding:28px 22px}.meta{grid-template-columns:1fr 1fr}.meta>div:nth-child(3){border-left:0}.meta>div:nth-child(n+3){border-top:1px solid #d7eef4}}
`;

/** The draft split at the editor's page breaks (<div class="page-break" data-page-break>), one chunk per sheet. */
const PAGE_BREAK = /<div\b[^>]*(?:class="[^"]*\bpage-break\b[^"]*"|data-page-break)[^>]*>\s*<\/div>/gi;
const pagesOf = (html: string): string[] => {
  const parts = html.split(PAGE_BREAK).filter(x => x.replace(/<[^>]+>|&nbsp;|\s/g, '') !== '' || /<(img|table)\b/i.test(x));
  return parts.length ? parts : [html];
};

const partyHtml = (p: Party, i: number): string => {
  const tag = [cap(p.badge), p.source_id].filter(Boolean).join(' · ');
  const loc = [p.city, p.state, p.country].filter((x, k, arr) => x && arr.indexOf(x) === k).join(', ');
  return `<div class="pty"><em>${i + 1}</em><b>${esc(p.name || '—')}</b>${tag ? `<span>${esc(tag)}</span>` : ''}${loc ? `<span class="loc">${esc(loc)}</span>` : ''}${p.referred ? `<i>hereinafter referred to as “${esc(p.referred)}”</i>` : ''}</div>`;
};

export default function CtcViewPopup(p: CtcViewPopupProps) {
  const toast = useToast();
  const { detail, error } = useDetail(p.dbId, p.preloaded);
  const [menu, setMenu] = useState<{ left: number; top: number } | null>(null);
  const [busy, setBusy] = useState(false);

  const d = detail ?? {};
  const body = detail ? (d.content_preview || d.content || '') : '';
  const vers = d.versions ?? [];
  const version = vers.filter(v => (v.status || '').toLowerCase() === 'under review').length || (vers.length ? 1 : 0);
  const latest = vers.length ? Math.max(...vers.map(v => Number(v.v) || 0)) : 0;
  const approvers = d.approvers ?? [];
  const is = (s: string) => approvers.filter(a => String(a.status ?? '').toLowerCase() === s).length;
  const ok = is('approved'), rej = is('rejected');
  const clars = d.clarifications ?? [];
  const wait = clars.filter(c => !c.response).length;
  const fresh = clars.filter(c => c.response && !c.resolved).length;
  const type = (p.type && p.type !== '—' ? p.type : d.agreement_type) || '';
  const from = d.eff_date ? dashDate(fromIso(d.eff_date) || d.eff_date) : dashDate(p.from);
  const to = d.end_date ? dashDate(fromIso(d.end_date) || d.end_date) : dashDate(p.to);
  const org = p.org && p.org !== '—' ? p.org : (d.org_name || '');
  const by = d.created_by_name || p.createdBy || '—';
  const sentOn = (sentStamp(d.submitted_at) ?? '').split(' ').slice(0, 3).join('-');
  const phrase = !approvers.length ? '' : rej ? 'rejected by an internal approver' : ok === approvers.length ? 'fully approved' : 'pending internal approval';
  const deciding = !!(p.onApprove || p.onReject);
  // Long titles are cut at 40 characters with the full title in a tooltip, as in the CTC drawers.
  const rest = !detail ? ''
    : p.approver ? ` — sent by ${by}${sentOn ? ` on ${sentOn}` : ''} for your internal approval.`
    : sentOn ? ` — sent for internal approval on ${sentOn}${approvers.length ? ` · ${ok} of ${approvers.length} approved · ${phrase}` : ''}.`
      : ' — not sent for internal approval yet.';
  const sub = <><MkClip text={p.title} max={40} />{rest}</>;

  const head = `<div class="head"><span class="eye">${esc([type, p.typeCode].filter(Boolean).join(' · ') || 'Contract')}</span><h1>${esc(p.title)}</h1>
<div class="meta"><div><small>Contract No.</small><b>${esc(p.code)}${version ? ` · V${version}` : ''}</b></div><div><small>Effective From</small><b>${esc(from)}</b></div><div><small>End Date</small><b>${esc(to)}</b></div><div><small>Drafted By</small><b>${esc(by)}</b></div></div>
<div class="parties"><small>Parties to this contract</small>${org ? `<div class="pty"><em>●</em><b>${esc(org)}</b><span>Our Organization</span></div>` : ''}${(d.counterparties ?? []).map(partyHtml).join('')}</div></div>`;
  // One paper sheet per page, as in the prototype: the heading on the first, "End of contract" on the last.
  const pages = pagesOf(body);
  const sheets = pages.map((chunk, i) => `<article class="paper sheet">${i === 0 ? head : ''}<div class="body">${chunk}</div>${i === pages.length - 1 ? `<div class="end"><span></span>End of contract · ${esc(p.code)}<span></span></div>` : ''}</article><div class="pgl"><i></i>Page ${i + 1} of ${pages.length}</div>`).join('');
  const doc = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=DM+Sans:opsz,wght@9..40,100..1000&display=swap"><style>${PAPER_CSS}</style></head><body>${sheets}</body></html>`;

  const download = async (kind: 'pdf' | 'docx') => {
    setMenu(null);
    if (busy) return;
    if (!latest) { toast.info('Not available', 'This contract has no saved version to download yet.'); return; }
    setBusy(true);
    try {
      const res = await api.get<Blob>(`/clm/ctc-contracts/${p.dbId}/versions/${latest}/download`, {
        responseType: 'blob', params: kind === 'docx' ? { format: 'docx' } : undefined,
      });
      saveBlob(res.data, `${p.code}.${kind}`);
      toast.success('Download started', `${p.code} · ${kind === 'docx' ? 'Word' : 'PDF'}`);
    } catch (e) {
      toast.error('Download failed', await clmBlobProblem(e, 'Could not generate the contract file.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <MasterPopup
      formHeader
      width={840}
      className="ctc-pop ctc-vwp"
      zIndex={p.zIndex}
      busy={p.approving}
      icon={IC.doc}
      title={`View Contract · ${p.code}`}
      sub={sub}
      onClose={p.onClose}
      footerStart={<MasterPopupNote icon={MasterIcon.info()}>View only · {p.code}</MasterPopupNote>}
      footer={(
        <>
          {p.onShare && clars.length > 0 && (
            <MasterPopupButton className="ctc-vw__btn is-has" onClick={p.onShare}
              title={`${clars.length} clarification${clars.length === 1 ? '' : 's'} · ${wait} awaiting your response`}>
              {IC.bubble}Share Response<span className="ctc-vw__ct">{wait || clars.length}</span><i className="ctc-vw__new" />
            </MasterPopupButton>
          )}
          {p.onClarify && (
            <MasterPopupButton className={`ctc-vw__btn${clars.length ? ' is-has' : ''}`} onClick={p.onClarify}
              title={clars.length ? `${clars.length} clarification${clars.length === 1 ? '' : 's'} · ${wait} awaiting a response` : 'Raise a clarification'}>
              {IC.bubble}{clars.length ? <>Clarifications<span className="ctc-vw__ct">{clars.length}</span>{fresh > 0 && <i className="ctc-vw__new" />}</> : 'Raise Clarification'}
            </MasterPopupButton>
          )}
          {!deciding && <MasterPopupButton className="ctc-vw__btn" busy={busy} disabled={!detail}
            onClick={e => { const b = e.currentTarget.getBoundingClientRect(); setMenu(m => (m ? null : { left: Math.max(8, b.right - 250), top: Math.max(8, b.top - 150) })); }}>
            {!busy && MasterIcon.download()}Download
          </MasterPopupButton>}
          {p.onEdit && <MasterPopupButton primary className="ctc-vw__btn" onClick={p.onEdit}>{MasterIcon.edit()}Edit CTC Contract</MasterPopupButton>}
          {p.onReject && <MasterPopupButton className="ctc-vw__btn" onClick={p.onReject}>{IC.ban}Reject</MasterPopupButton>}
          {p.onApprove && <MasterPopupButton primary className="ctc-vw__btn" busy={p.approving} onClick={p.onApprove}>{!p.approving && MasterIcon.check()}Approve Contract</MasterPopupButton>}
          {p.approver && !deciding && <MasterPopupButton primary className="ctc-vw__btn" onClick={p.onClose}>Close</MasterPopupButton>}
        </>
      )}
    >
      {p.rejectedNote != null && (
        <div className="ctc-vw__rej">{IC.ban}<b>{p.rejectedBy ? `Rejected by ${p.rejectedBy}` : 'You rejected this contract'}</b>{p.rejectedNote && <span title={p.rejectedNote}>“{p.rejectedNote}”</span>}</div>
      )}
      <div className="ctc-vw">
        {error ? (
          <div className="aws-view__msg is-err">{error}</div>
        ) : !detail ? (
          <div className="aws-view__msg">Loading the contract…</div>
        ) : !body.trim() ? (
          <div className="aws-view__msg">This contract has no saved draft yet.</div>
        ) : (
          <iframe className="ctc-vw__doc" title={`Contract ${p.code}`} sandbox="" srcDoc={doc} />
        )}
      </div>
      {menu && (
        <CtcDownloadMenu heading={`Download ${p.code}`} left={menu.left} top={menu.top}
          onPdf={() => void download('pdf')} onWord={() => void download('docx')} onClose={() => setMenu(null)} />
      )}
    </MasterPopup>
  );
}
