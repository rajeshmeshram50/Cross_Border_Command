import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Loader2 } from 'lucide-react';
import Tooltip from './Tooltip';

interface Props {
  open: boolean;
  clientName?: string;
  itemName?: string;
  title?: string;
  subMessage?: string;
  onClose: () => void;
  onConfirm: () => void;
  loading?: boolean;
  /** Verb in the "Delete <strong>X</strong>?" line. Defaults to "Delete".
   *  Use "Mark Inactive", "Archive", "Disable", etc. to reuse this
   *  destructive-confirmation pattern for non-delete actions. */
  actionVerb?: string;
  /** Label on the confirm button (idle state). Defaults to "Delete". */
  confirmLabel?: string;
  /** Label on the confirm button while `loading` is true. Defaults to "Deleting...". */
  confirmingLabel?: string;
  /** Icon class for the confirm button glyph. Defaults to "ri-delete-bin-line". */
  confirmIcon?: string;
  /** Shown over the popup while `loading` (e.g. the masters' saving overlay). */
  loadingOverlay?: React.ReactNode;
  className?: string;
}

export default function DeleteConfirmModal({
  open, clientName, itemName: itemNameProp, title, subMessage, onClose, onConfirm, loading = false,
  actionVerb = 'Delete',
  confirmLabel = 'Delete',
  confirmingLabel = 'Deleting...',
  confirmIcon = 'ri-delete-bin-line',
  loadingOverlay,
  className,
}: Props) {
  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape' && !loading) onClose(); };
    if (open) document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [open, onClose, loading]);

  // Scroll lock — lock BOTH <html> and <body> while open so the page behind
  // can't scroll. Shared component, so this fixes every usage app-wide.
  useEffect(() => {
    if (!open) return;
    const b = document.body.style.overflow;
    const h = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    return () => { document.body.style.overflow = b; document.documentElement.style.overflow = h; };
  }, [open]);

  if (!open) return null;

  const rawName = itemNameProp ?? clientName;
  // Long names (e.g. a pasted product name) blow out the centered dialog — cap
  // the shown name and reveal the full value on hover.
  const nameTooLong = !!rawName && rawName.length > 40;
  const itemName = rawName ? `"${nameTooLong ? rawName.slice(0, 40) + '…' : rawName}"` : 'this item';
  const resolvedTitle = title ?? 'Delete Client';
  const resolvedSub = subMessage ?? 'This action cannot be undone. All branches, users, and data will be permanently removed.';

  return createPortal(
    <>
      <style>{`
        @keyframes dcm-scale-in {
          from { opacity: 0; transform: scale(.92); }
          to { opacity: 1; transform: scale(1); }
        }
        @keyframes dcm-fade-in {
          from { opacity: 0; }
          to { opacity: 1; }
        }
        .dcm-overlay {
          position: fixed;
          inset: 0;
          /* Sits above every in-app modal — including the Add Customer
             modal at z-index 10000 — so the confirm popup is never
             trapped behind the modal that triggered it. */
          z-index: 11050;
          display: flex;
          align-items: center;
          justify-content: center;
          background: rgba(15, 23, 42, 0.45);
          backdrop-filter: blur(6px);
          -webkit-backdrop-filter: blur(6px);
          animation: dcm-fade-in .18s ease both;
        }
        .dcm-popup {
          width: 360px;
          max-width: calc(100vw - 24px);
          background: #fff;
          border-radius: 16px;
          border: 1px solid rgba(15,23,42,0.08);
          box-shadow: 0 24px 60px rgba(15,23,42,0.25), 0 8px 20px rgba(15,23,42,0.12);
          overflow: hidden;
          animation: dcm-scale-in .22s cubic-bezier(.22,1,.36,1) both;
          position: relative;
        }
        .dcm-body {
          padding: 22px 22px 16px;
          text-align: center;
        }
        .dcm-icon-wrap {
          display: flex;
          justify-content: center;
          margin-bottom: 12px;
        }
        .dcm-icon {
          width: 56px;
          height: 56px;
          border-radius: 50%;
          background: #fef2f2;
          border: 2px solid #fee2e2;
          display: flex;
          align-items: center;
          justify-content: center;
          color: #ef4444;
        }
        .dcm-title {
          font-size: 16px;
          font-weight: 700;
          letter-spacing: -0.01em;
          color: #0f172a;
          margin: 0 0 6px;
        }
        .dcm-message {
          font-size: 13px;
          line-height: 1.5;
          color: #475569;
          margin: 0 0 4px;
        }
        .dcm-message strong { color: #0f172a; }
        .dcm-sub {
          font-size: 12px;
          line-height: 1.45;
          color: #94a3b8;
          margin: 4px 0 0;
        }
        .dcm-actions {
          display: flex;
          gap: 8px;
          padding: 4px 18px 18px;
        }
        .dcm-btn {
          flex: 1;
          border: none;
          border-radius: 999px;
          padding: 9px 18px;
          font-size: 13px;
          font-weight: 600;
          cursor: pointer;
          transition: all .18s ease;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 6px;
        }
        .dcm-btn:disabled { opacity: 0.6; cursor: not-allowed; }
        .dcm-btn-cancel {
          background: #f3f4f6;
          color: #374151;
          border: 1px solid #e5e7eb;
        }
        .dcm-btn-cancel:hover:not(:disabled) {
          background: #e5e7eb;
          border-color: #cbd5e1;
          color: #1f2937;
          transform: translateY(-1px);
          box-shadow: 0 4px 12px rgba(15,23,42,0.12);
        }
        .dcm-btn-cancel:active:not(:disabled) {
          transform: translateY(0);
          box-shadow: 0 2px 6px rgba(15,23,42,0.10);
        }
        .dcm-btn-confirm {
          background: linear-gradient(135deg, #f06548, #ef4444);
          color: #fff;
          box-shadow: 0 4px 14px rgba(240,101,72,0.4), inset 0 1px 0 rgba(255,255,255,0.22);
        }
        .dcm-btn-confirm:hover:not(:disabled) {
          transform: translateY(-1px);
          box-shadow: 0 8px 20px rgba(240,101,72,0.55), inset 0 1px 0 rgba(255,255,255,0.3);
        }
        [data-bs-theme="dark"] .dcm-popup,
        [data-layout-mode="dark"] .dcm-popup {
          background: #1f2937;
          border-color: rgba(255,255,255,0.08);
        }
        [data-bs-theme="dark"] .dcm-title,
        [data-layout-mode="dark"] .dcm-title { color: #f1f5f9; }
        [data-bs-theme="dark"] .dcm-message,
        [data-layout-mode="dark"] .dcm-message { color: #cbd5e1; }
        [data-bs-theme="dark"] .dcm-message strong,
        [data-layout-mode="dark"] .dcm-message strong { color: #f8fafc; }
        [data-bs-theme="dark"] .dcm-sub,
        [data-layout-mode="dark"] .dcm-sub { color: #64748b; }
        [data-bs-theme="dark"] .dcm-icon,
        [data-layout-mode="dark"] .dcm-icon {
          background: rgba(239,68,68,0.12);
          border-color: rgba(239,68,68,0.25);
        }
        [data-bs-theme="dark"] .dcm-btn-cancel,
        [data-layout-mode="dark"] .dcm-btn-cancel {
          background: rgba(255,255,255,0.06);
          color: #e2e8f0;
          border-color: rgba(255,255,255,0.1);
        }
        [data-bs-theme="dark"] .dcm-btn-cancel:hover:not(:disabled),
        [data-layout-mode="dark"] .dcm-btn-cancel:hover:not(:disabled) {
          background: rgba(255,255,255,0.14);
          border-color: rgba(255,255,255,0.25);
          color: #f8fafc;
          transform: translateY(-1px);
          box-shadow: 0 4px 14px rgba(0,0,0,0.35);
        }
        [data-bs-theme="dark"] .dcm-btn-cancel:active:not(:disabled),
        [data-layout-mode="dark"] .dcm-btn-cancel:active:not(:disabled) {
          transform: translateY(0);
          box-shadow: 0 2px 6px rgba(0,0,0,0.3);
        }
      `}</style>
      {/* Backdrop click does NOT close the dialog — a destructive
          confirmation should require an explicit Cancel / X / Esc. */}
      <div className={className ? `dcm-overlay ${className}` : 'dcm-overlay'}>
        <div className="dcm-popup">
          {/* No top-right X — the Cancel button below is the single
              dismissal path. Two close affordances on a destructive
              dialog were redundant. */}

          <div className="dcm-body">
            <div className="dcm-icon-wrap">
              <div className="dcm-icon">
                <AlertTriangle size={24} strokeWidth={2.2} />
              </div>
            </div>

            <h2 className="dcm-title">{resolvedTitle}</h2>

            <p className="dcm-message" style={{ overflowWrap: 'anywhere' }}>
              {actionVerb} {nameTooLong && rawName
                ? <Tooltip label={rawName}><strong>{itemName}</strong></Tooltip>
                : <strong>{itemName}</strong>}?
            </p>
            <p className="dcm-sub">
              {resolvedSub}
            </p>
          </div>

          <div className="dcm-actions">
            <button type="button" className="dcm-btn dcm-btn-cancel" onClick={onClose} disabled={loading}>
              Cancel
            </button>
            <button type="button" className="dcm-btn dcm-btn-confirm" onClick={onConfirm} disabled={loading}>
              {loading ? (
                <>
                  <Loader2 size={14} className="animate-spin" />
                  {confirmingLabel}
                </>
              ) : (
                <>
                  <i className={confirmIcon} style={{ fontSize: 13 }} />
                  {confirmLabel}
                </>
              )}
            </button>
          </div>
          {loading && loadingOverlay}
        </div>
      </div>
    </>,
    document.body
  );
}
