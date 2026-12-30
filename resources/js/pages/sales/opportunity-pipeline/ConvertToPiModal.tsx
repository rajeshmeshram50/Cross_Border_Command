import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import api from '../../../api';
import { useScrollLock } from '../../../hooks/useScrollLock';
import { MasterPopup, MasterPopupButton, MasterPopupCard, MasterPopupNote, MasterCheck, MasterIcon } from '../../../components/master-kit';

export const CONVERT_ICON = <><polyline points="17 1 21 5 17 9" /><path d="M3 11V9a4 4 0 0 1 4-4h14" /><polyline points="7 23 3 19 7 15" /><path d="M21 13v2a4 4 0 0 1-4 4H3" /></>;
const ico = (paths: ReactNode, stroke = 2.2) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths}</svg>
);
const ARROW = <><line x1="5" y1="12" x2="19" y2="12" /><polyline points="12 5 19 12 12 19" /></>;

function SumCell({ label, value, sub }: { label: string; value: string; sub?: string | null }) {
  return (
    <div className="cv2pi-t">
      <small>{label}</small>
      <b title={value}>{value}</b>
      {sub && <span title={sub}>{sub}</span>}
    </div>
  );
}

export type ConvertParty = { name: string; code?: string | null } | null;

export type ConvertToPiModalProps = {
  open: boolean;
  quotationId?: number | null;
  fromQuotation: string;
  quotationDate?: string;
  newPiCode: string | null;
  piDate: string;
  quotationValue: string;
  opp?: { code: string; date?: string } | null;
  customer?: ConvertParty;
  consignee?: ConvertParty;
  docType?: string | null;
  currency?: string | null;
  converting: boolean;
  onCancel: () => void;
  onConfirm: () => void;
};

export default function ConvertToPiModal(props: ConvertToPiModalProps) {
  return props.open ? <ConvertPopup {...props} /> : null;
}

function ConvertPopup({
  quotationId, fromQuotation, quotationDate, newPiCode, piDate, quotationValue,
  opp, customer, consignee, docType, currency, converting, onCancel, onConfirm,
}: ConvertToPiModalProps) {
  const [ok, setOk] = useState(false);
  const [lines, setLines] = useState<number | null>(null);

  useEffect(() => {
    if (!quotationId) return;
    let alive = true;
    api.get(`/sales/quotations/${quotationId}`)
      .then(({ data }) => { if (alive) setLines(Array.isArray(data?.data?.items) ? data.data.items.length : null); })
      .catch(() => { if (alive) setLines(null); });
    return () => { alive = false; };
  }, [quotationId]);

  const piCode = newPiCode ?? 'Auto-generated';
  const domestic = String(docType ?? '').trim() === 'Domestic';

  return (
    <MasterPopup
      size="narrow"
      width={900}
      formHeader
      busy={converting}
      icon={ico(CONVERT_ICON)}
      title={`Convert Quotation to PI · ${fromQuotation || '—'}`}
      sub={`Create proforma invoice ${piCode} — customer, products, pricing & terms carry over.`}
      onClose={onCancel}
      footerStart={<MasterPopupNote icon={MasterIcon.info()}>Converts to <b>{piCode}</b></MasterPopupNote>}
      footer={(
        <>
          <MasterPopupButton onClick={onCancel}>Cancel</MasterPopupButton>
          <MasterPopupButton primary busy={converting} disabled={!ok} onClick={onConfirm}>
            {!converting && ico(CONVERT_ICON, 2.3)}Convert to PI
          </MasterPopupButton>
        </>
      )}
    >
      <div className="mk-pop-form">
        <MasterPopupCard icon={ico(CONVERT_ICON)} title="Conversion Summary" sub="Review the details before converting">
          <div className="cv2pi-sum">
            <div className="cv2pi-flow">
              <div className="cv2pi-doc">
                <small>Quotation</small>
                <b title={fromQuotation}>{fromQuotation || '—'}</b>
                {quotationDate && <span>{quotationDate}</span>}
              </div>
              <span className="cv2pi-arr">{ico(ARROW, 2.4)}</span>
              <div className="cv2pi-doc is-pi">
                <small>Proforma Invoice</small>
                <b title={piCode}>{piCode}</b>
                <span>Draft · {piDate}</span>
              </div>
            </div>
            <div className="cv2pi-grid">
              <SumCell label="Opportunity ID" value={opp?.code || '—'} sub={opp?.code ? opp.date : 'Direct quotation'} />
              <SumCell label="Customer" value={customer?.name || '—'} sub={customer?.code} />
              <SumCell label="Consignee" value={consignee?.name || '—'} sub={consignee?.code} />
              <SumCell label="Document Type" value={domestic ? 'Domestic' : 'International'} sub={currency || (domestic ? 'INR' : null)} />
              <SumCell label="Products" value={lines == null ? '—' : String(lines)} sub="line items" />
              <SumCell label="Grand Total" value={quotationValue} sub="carried to PI" />
            </div>
            <div className="cv2pi-ok">
              <MasterCheck checked={ok} disabled={converting} onChange={setOk}>
                <b>I confirm the conversion</b>
                <small>A proforma invoice will be created from {fromQuotation || 'this quotation'} with the same customer, consignee, products, pricing and terms. The quotation can be converted only once.</small>
              </MasterCheck>
            </div>
          </div>
        </MasterPopupCard>
      </div>
      <style>{CONVERT_CSS}</style>
    </MasterPopup>
  );
}

const CONVERT_CSS = `
.cv2pi-sum { display: flex; flex-direction: column; gap: 8px; }
.cv2pi-flow { display: flex; align-items: center; gap: 14px; }
.cv2pi-doc { flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; gap: 6px; padding: 12px 16px; border: 1px solid #d7eef4; border-radius: 14px; background: #f6fcfe; }
.cv2pi-doc.is-pi { border-color: transparent; background: linear-gradient(135deg, #0e7490 0, #0891b2 60%, #22d3ee 100%); box-shadow: 0 10px 22px -12px rgba(8,145,178,.6); }
.cv2pi-doc small { font-size: 9.5px; font-weight: 800; line-height: 1; letter-spacing: .08em; text-transform: uppercase; color: #0e7490; }
.cv2pi-doc b { overflow: hidden; font-size: 14px; font-weight: 800; line-height: 1.2; white-space: nowrap; text-overflow: ellipsis; color: #0c2c3a; }
.cv2pi-doc span { font-size: 10.5px; font-weight: 500; line-height: 1.2; color: #6a869c; }
.cv2pi-doc.is-pi :is(small, span) { color: rgba(255,255,255,.85); }
.cv2pi-doc.is-pi b { color: #fff; }
.cv2pi-arr { flex: 0 0 38px; width: 38px; height: 38px; border: 1px solid #bfe9f1; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; color: #0891b2; background: #fff; box-shadow: 0 4px 12px -4px rgba(8,145,178,.4); }
.cv2pi-arr svg { width: 16px; height: 16px; }
.cv2pi-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); overflow: hidden; border: 1px solid #e2eef3; border-radius: 14px; background: #fff; }
.cv2pi-t { min-width: 0; display: flex; flex-direction: column; gap: 5px; padding: 11px 14px; border-right: 1px solid #eef5f8; border-bottom: 1px solid #eef5f8; }
.cv2pi-t:nth-child(3n) { border-right: 0; }
.cv2pi-t:nth-child(n+4) { border-bottom: 0; }
.cv2pi-t small { font-size: 9.5px; font-weight: 800; line-height: 1; letter-spacing: .08em; text-transform: uppercase; color: #0e7490; }
.cv2pi-t b { overflow: hidden; font-size: 12.5px; font-weight: 800; line-height: 1.25; white-space: nowrap; text-overflow: ellipsis; color: #0c2c3a; }
.cv2pi-t span { overflow: hidden; font-size: 10.5px; font-weight: 500; line-height: 1.2; white-space: nowrap; text-overflow: ellipsis; color: #6a869c; }
.cv2pi-ok .mk-check { align-items: flex-start; padding: 12px 14px; border: 1px dashed #9fe1ee; border-radius: 14px; background: linear-gradient(135deg, #f0fdff, #e3f7fb); }
.cv2pi-ok .mk-check > span:last-child { display: flex; flex-direction: column; gap: 6px; }
.cv2pi-ok b { font-size: 12.5px; font-weight: 800; line-height: 1.2; color: #0c2c3a; }
.cv2pi-ok small { font-size: 11px; font-weight: 500; line-height: 1.4; color: #4a6b7c; }
[data-bs-theme="dark"] .cv2pi-doc { border-color: rgba(34,211,238,.18); background: rgba(255,255,255,.03); }
[data-bs-theme="dark"] .cv2pi-doc.is-pi { border-color: transparent; background: linear-gradient(135deg, #0e7490 0, #0891b2 60%, #22d3ee 100%); }
[data-bs-theme="dark"] .cv2pi-doc small { color: #67e8f9; }
[data-bs-theme="dark"] .cv2pi-doc b { color: #e2e8f0; }
[data-bs-theme="dark"] .cv2pi-doc span { color: #94a3b8; }
[data-bs-theme="dark"] .cv2pi-doc.is-pi :is(small, span) { color: rgba(255,255,255,.85); }
[data-bs-theme="dark"] .cv2pi-doc.is-pi b { color: #fff; }
[data-bs-theme="dark"] .cv2pi-arr { border-color: rgba(34,211,238,.3); color: #67e8f9; background: rgba(255,255,255,.04); }
[data-bs-theme="dark"] .cv2pi-grid { border-color: rgba(34,211,238,.18); background: rgba(255,255,255,.02); }
[data-bs-theme="dark"] .cv2pi-t { border-color: rgba(34,211,238,.1); }
[data-bs-theme="dark"] .cv2pi-t small { color: #67e8f9; }
[data-bs-theme="dark"] .cv2pi-t b { color: #e2e8f0; }
[data-bs-theme="dark"] .cv2pi-t span { color: #94a3b8; }
[data-bs-theme="dark"] .cv2pi-ok .mk-check { border-color: rgba(34,211,238,.35); background: rgba(34,211,238,.08); }
[data-bs-theme="dark"] .cv2pi-ok b { color: #e2e8f0; }
[data-bs-theme="dark"] .cv2pi-ok small { color: #94a3b8; }
`;

export type ConversionBlockedModalProps = {
  open: boolean;
  fromQuotation: string;
  existingPiCode: string;
  existingPiDate?: string | null;
  existingPiFromQuotation?: string | null;
  onClose: () => void;
  onViewExistingPi: () => void;
};

export function ConversionBlockedModal({
  open,
  fromQuotation,
  existingPiCode,
  existingPiDate,
  existingPiFromQuotation,
  onClose,
  onViewExistingPi,
}: ConversionBlockedModalProps) {
  useScrollLock(open, '.cv2pi-backdrop');
  if (!open) return null;

  return createPortal(
    <div className="cv2pi-backdrop" onClick={onClose}>
      <style>{SCOPED_CSS}</style>
      <div className="cv2pi-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="cv2pi-head cv2pi-head-danger">
          <div className="cv2pi-head-left">
            <div className="cv2pi-head-icon"><i className="ri-error-warning-line" /></div>
            <div>
              <div className="cv2pi-title">Conversion Not Allowed</div>
              <div className="cv2pi-sub">Only one PI is permitted per lead</div>
            </div>
          </div>
          <button type="button" className="cv2pi-close" onClick={onClose} aria-label="Close">
            <i className="ri-close-line" />
          </button>
        </div>

        <div className="cv2pi-body">
          <div className="cv2pi-alert">
            <div className="cv2pi-alert-title">
              <i className="ri-error-warning-line" /> A Proforma Invoice already exists for this lead.
            </div>
            <div className="cv2pi-alert-line">
              PI <strong>{existingPiCode}</strong>
              {existingPiDate ? <> was created on <strong>{existingPiDate}</strong></> : null}
              {existingPiFromQuotation ? <> from quotation <strong>{existingPiFromQuotation}</strong></> : null}.
            </div>
          </div>

          <p className="cv2pi-block-hint">
            To create a new Proforma Invoice from <strong>{fromQuotation}</strong>, you can{' '}
            <strong>edit the existing PI</strong> from the Proforma Invoice tab.
          </p>
        </div>

        <div className="cv2pi-foot">
          <button type="button" className="cv2pi-cancel" onClick={onClose}>Close</button>
          <button type="button" className="cv2pi-confirm cv2pi-confirm-danger" onClick={onViewExistingPi}>
            View Existing PI <i className="ri-arrow-right-line" />
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

const SCOPED_CSS = `
.cv2pi-backdrop {
  position: fixed; inset: 0; z-index: 1080;
  background: rgba(15,23,42,0.55);
  backdrop-filter: blur(2px);
  display: flex; align-items: center; justify-content: center;
  padding: 20px;
}
.cv2pi-modal {
  width: 100%; max-width: 540px;
  background: var(--vz-card-bg, #fff);
  border-radius: 18px;
  overflow: hidden;
  position: relative;
  box-shadow: 0 24px 60px rgba(0,0,0,0.35);
  font-family: inherit;
  animation: cv2pi-pop .18s ease;
}

@keyframes cv2pi-pop { from { opacity: 0; transform: translateY(8px) scale(.98); } to { opacity: 1; transform: none; } }

.cv2pi-head {
  display: flex; align-items: center; justify-content: space-between;
  gap: 12px;
  padding: 16px 18px;
  background: linear-gradient(120deg, #0d9488 0%, #0f766e 55%, #115e59 100%);
  color: #fff;
}
.cv2pi-head-left { display: flex; align-items: center; gap: 12px; }
.cv2pi-head-icon {
  width: 38px; height: 38px; border-radius: 10px;
  display: inline-flex; align-items: center; justify-content: center;
  background: rgba(255,255,255,0.18);
  font-size: 18px;
}
.cv2pi-title { font-size: 16px; font-weight: 800; line-height: 1.2; }
.cv2pi-sub { font-size: 12px; opacity: 0.9; margin-top: 2px; }
.cv2pi-close {
  width: 40px; height: 40px; border-radius: 10px;
  border: 0; background: rgba(255,255,255,0.16); color: #fff;
  display: inline-flex; align-items: center; justify-content: center;
  font-size: 18px; cursor: pointer; flex-shrink: 0;
  transition: background .15s ease;
}
.cv2pi-close:hover:not(:disabled) { background: rgba(255,255,255,0.30); }
.cv2pi-close:disabled { opacity: .5; cursor: not-allowed; }

.cv2pi-body { padding: 18px; }
.cv2pi-foot {
  display: flex; align-items: center; justify-content: flex-end; gap: 10px;
  padding: 14px 18px;
  border-top: 1px solid var(--vz-border-color, #e5e7eb);
}
.cv2pi-cancel {
  height: 40px; padding: 0 18px;
  border-radius: 10px;
  border: 1px solid var(--vz-border-color, #d1d5db);
  background: var(--vz-card-bg, #fff);
  color: var(--vz-body-color, #374151);
  font-size: 11.5px; font-weight: 700; cursor: pointer;
  transition: background .15s ease;
}
.cv2pi-cancel:hover:not(:disabled) { background: var(--vz-light, #f3f4f6); }
.cv2pi-cancel:disabled { opacity: .6; cursor: not-allowed; }
.cv2pi-confirm {
  display: inline-flex; align-items: center; gap: 7px;
  height: 40px; padding: 0 20px;
  border-radius: 10px; border: 0;
  background: linear-gradient(135deg, #0d9488, #0f766e);
  color: #fff; font-size: 11.5px; font-weight: 700; cursor: pointer;
  box-shadow: 0 6px 16px rgba(13,148,136,0.35);
  transition: transform .15s ease, box-shadow .15s ease, background .15s ease;
}
.cv2pi-confirm:hover:not(:disabled) { transform: translateY(-1px); box-shadow: 0 9px 22px rgba(13,148,136,0.45); }
.cv2pi-confirm:disabled { opacity: .75; cursor: not-allowed; box-shadow: none; }
.cv2pi-confirm i { font-size: 15px; }

.cv2pi-head-danger { background: linear-gradient(120deg, #dc2626 0%, #b91c1c 60%, #991b1b 100%); }
.cv2pi-alert {
  background: #fef2f2;
  border: 1px solid #fecaca;
  border-left: 4px solid #ef4444;
  border-radius: 10px;
  padding: 12px 14px;
}
.cv2pi-alert-title {
  display: flex; align-items: center; gap: 7px;
  font-size: 13px; font-weight: 800; color: #b91c1c; margin-bottom: 6px;
}
.cv2pi-alert-title i { font-size: 15px; }
.cv2pi-alert-line { font-size: 12.5px; line-height: 1.55; color: #7f1d1d; }
.cv2pi-alert-line strong { color: #b91c1c; }
.cv2pi-block-hint {
  margin: 14px 0 0;
  font-size: 12.5px; line-height: 1.6;
  color: var(--vz-secondary-color, #475569);
}
.cv2pi-block-hint strong { color: var(--vz-body-color, #1e293b); }
.cv2pi-confirm-danger {
  background: linear-gradient(135deg, #dc2626, #b91c1c);
  box-shadow: 0 6px 16px rgba(220,38,38,0.35);
}
.cv2pi-confirm-danger:hover:not(:disabled) { box-shadow: 0 9px 22px rgba(220,38,38,0.45); }

[data-bs-theme="dark"] .cv2pi-modal,
[data-layout-mode="dark"] .cv2pi-modal { background: #211f2e; box-shadow: 0 24px 60px rgba(0,0,0,0.6); }
[data-bs-theme="dark"] .cv2pi-foot,
[data-layout-mode="dark"] .cv2pi-foot { border-top-color: rgba(255,255,255,0.08); }
[data-bs-theme="dark"] .cv2pi-cancel,
[data-layout-mode="dark"] .cv2pi-cancel { background: rgba(255,255,255,0.06); color: #cbd5e1; border-color: rgba(255,255,255,0.14); }
[data-bs-theme="dark"] .cv2pi-cancel:hover:not(:disabled),
[data-layout-mode="dark"] .cv2pi-cancel:hover:not(:disabled) { background: rgba(255,255,255,0.12); }
[data-bs-theme="dark"] .cv2pi-block-hint,
[data-layout-mode="dark"] .cv2pi-block-hint { color: #cbd5e1; }
[data-bs-theme="dark"] .cv2pi-block-hint strong,
[data-layout-mode="dark"] .cv2pi-block-hint strong { color: #f1f5f9; }
[data-bs-theme="dark"] .cv2pi-alert,
[data-layout-mode="dark"] .cv2pi-alert { background: rgba(220,38,38,0.12); border-color: rgba(248,113,113,0.30); border-left-color: #ef4444; }
[data-bs-theme="dark"] .cv2pi-alert-title,
[data-layout-mode="dark"] .cv2pi-alert-title { color: #fca5a5; }
[data-bs-theme="dark"] .cv2pi-alert-line,
[data-layout-mode="dark"] .cv2pi-alert-line { color: #fecaca; }
[data-bs-theme="dark"] .cv2pi-alert-line strong,
[data-layout-mode="dark"] .cv2pi-alert-line strong { color: #fca5a5; }
`;
