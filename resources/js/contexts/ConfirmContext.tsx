import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, X, Loader2 } from 'lucide-react';

type ConfirmTone = 'danger' | 'warning' | 'info' | 'success' | 'teal';

interface ConfirmOptions {
  title?: string;
  message: ReactNode;
  /** Visual treatment for the icon + confirm button. Default: 'danger'. */
  tone?: ConfirmTone;
  confirmLabel?: ReactNode;
  cancelLabel?: string;
  /** Icon name from remixicon (without the `ri-` prefix). When omitted we
   *  pick a sensible default for the tone. An element (an svg) is shown as it is. */
  icon?: ReactNode;
  /* The work the confirm button starts. Given one, the dialog stays open and
     spins on that button until it settles, so a delete is never "gone" on
     screen while the row is still being removed on the server. */
  onConfirm?: () => unknown | Promise<unknown>;
  /** Shown on the confirm button while onConfirm runs. Default: "Working…". */
  busyLabel?: string;
}

type ConfirmFn = (opts: ConfirmOptions) => Promise<boolean>;

const Ctx = createContext<ConfirmFn | null>(null);

export function useConfirm(): ConfirmFn {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useConfirm must be used inside <ConfirmProvider>');
  return ctx;
}

// Style map for each tone — keeps the modal generic but visually tied to
// the action's severity. Danger = red, Warning = amber, Info = indigo,
// Success = teal. Mirrors the DeleteConfirmModal palette.
const TONE_STYLES: Record<ConfirmTone, { iconBg: string; iconBorder: string; iconColor: string; confirmGrad: string; confirmShadow: string }> = {
  danger:  { iconBg: '#fef2f2', iconBorder: '#fee2e2', iconColor: '#ef4444', confirmGrad: 'linear-gradient(135deg, #f06548, #ef4444)', confirmShadow: '0 4px 14px rgba(240,101,72,0.4)' },
  warning: { iconBg: '#fffbeb', iconBorder: '#fef3c7', iconColor: '#f59e0b', confirmGrad: 'linear-gradient(135deg, #f59e0b, #d97706)', confirmShadow: '0 4px 14px rgba(245,158,11,0.4)' },
  info:    { iconBg: '#eef2ff', iconBorder: '#e0e7ff', iconColor: '#6366f1', confirmGrad: 'linear-gradient(135deg, #7c5cfc, #6366f1)', confirmShadow: '0 4px 14px rgba(99,102,241,0.4)' },
  success: { iconBg: '#ecfdf5', iconBorder: '#d1fae5', iconColor: '#10b981', confirmGrad: 'linear-gradient(135deg, #10b981, #059669)', confirmShadow: '0 4px 14px rgba(16,185,129,0.4)' },
  /* CLM's own teal. The four tones above are semantic (danger / warning /
     info / success); this one exists so a dialog raised from a CLM screen
     carries that module's colour instead of reading as a generic indigo
     prompt dropped on a teal page. Additive — no existing caller changes. */
  teal:    { iconBg: '#ecfeff', iconBorder: '#a5f3fc', iconColor: '#0891b2', confirmGrad: 'linear-gradient(135deg, #06b6d4, #0891b2)', confirmShadow: '0 4px 14px rgba(8,145,178,0.40)' },
};

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [open, setOpen]   = useState(false);
  const [opts, setOpts]   = useState<ConfirmOptions>({ message: '' });
  const [busy, setBusy]   = useState(false);
  const optsRef = useRef<ConfirmOptions>({ message: '' });
  optsRef.current = opts;
  // Hold the pending resolver so confirm() can resolve once the user
  // clicks Confirm or Cancel (or hits Escape).
  const resolveRef = useRef<((v: boolean) => void) | null>(null);

  const confirm = useCallback<ConfirmFn>((options) => {
    setOpts(options);
    optsRef.current = options;
    setBusy(false);
    setOpen(true);
    return new Promise<boolean>(res => { resolveRef.current = res; });
  }, []);

  const finish = (v: boolean) => {
    resolveRef.current?.(v);
    resolveRef.current = null;
    setBusy(false);
    setOpen(false);
  };

  /* With an onConfirm, the press runs it first. The dialog is locked while it
     runs — no second press, no dismiss — and closes once it settles; a failure
     closes too, because the caller reports it in its own words. */
  const press = async () => {
    if (busy) return;
    if (!optsRef.current.onConfirm) { finish(true); return; }
    setBusy(true);
    try { await optsRef.current.onConfirm(); } catch { /* the caller says what went wrong */ }
    finish(true);
  };

  // Scroll lock — lock BOTH <html> and <body> while the confirm dialog is
  // open so the page behind can't scroll. Covers every confirm/delete dialog
  // app-wide since they all route through this provider.
  useEffect(() => {
    if (!open) return;
    const b = document.body.style.overflow;
    const h = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    return () => { document.body.style.overflow = b; document.documentElement.style.overflow = h; };
  }, [open]);

  const tone = opts.tone || 'danger';
  const palette = TONE_STYLES[tone];
  const title = opts.title ?? (tone === 'danger' ? 'Are you sure?' : 'Confirm');
  const confirmLabel = opts.confirmLabel ?? 'Confirm';
  const cancelLabel  = opts.cancelLabel  ?? 'Cancel';

  return (
    <Ctx.Provider value={confirm}>
      {children}
      {open && createPortal(
        <>
          <style>{`
            @keyframes cfm-fade-in { from { opacity: 0 } to { opacity: 1 } }
            @keyframes cfm-scale-in { from { opacity: 0; transform: scale(.92) } to { opacity: 1; transform: scale(1) } }
            .cfm-overlay {
              position: fixed; inset: 0;
              /* Above everything except the toaster.
                 This was 10050, chosen when the tallest overlay in the app was
                 about 6500. The app's layers have climbed a long way past that
                 since: the SPI box drawer is 11000, the evidence vaults 13000,
                 the CLM wizards 200000, the CTC dialogs 9999999, P2P detail
                 2800000 — so a confirm raised from inside any of them opened
                 BEHIND the thing that asked the question. Clicking Remove on a
                 box row looked like nothing happened.
                 It cannot be scoped: this is one component for the whole app,
                 so the number has to clear the tallest dialog. 2147483620 sits
                 just over the highest portalled dropdown (.spidd-panel,
                 2147483600) and just under the toaster (2147483647), which is
                 the one thing that should still be able to speak over a
                 confirm. A confirm is the most modal thing in the app; nothing
                 else belongs above it. */
              z-index: 2147483620;
              display: flex; align-items: center; justify-content: center;
              background: rgba(15, 23, 42, 0.45);
              backdrop-filter: blur(6px);
              -webkit-backdrop-filter: blur(6px);
              animation: cfm-fade-in .18s ease both;
            }
            .cfm-popup {
              /* 380 was tight for anything naming a record. A confirm almost
                 always quotes the thing it is about — a supplier, a document,
                 a box — and at 380 a long name wrapped to four lines and
                 pushed the actual question out of sight above it. */
              width: 440px;
              max-width: calc(100vw - 24px);
              background: #fff;
              border-radius: 16px;
              border: 1px solid rgba(15,23,42,0.08);
              box-shadow: 0 24px 60px rgba(15,23,42,0.25), 0 8px 20px rgba(15,23,42,0.12);
              overflow: hidden;
              animation: cfm-scale-in .22s cubic-bezier(.22,1,.36,1) both;
              position: relative;
            }
            .cfm-close {
              position: absolute; top: 12px; right: 12px;
              width: 26px; height: 26px; border-radius: 8px;
              background: transparent;
              border: 1px solid rgba(15,23,42,0.08);
              display: inline-flex; align-items: center; justify-content: center;
              color: #64748b; cursor: pointer;
              transition: all .15s ease;
            }
            .cfm-close:hover { color: #ef4444; border-color: rgba(239,68,68,0.35); background: rgba(239,68,68,0.06); }
            .cfm-body { padding: 22px 22px 16px; text-align: center; }
            .cfm-icon-wrap { display: flex; justify-content: center; margin-bottom: 12px; }
            .cfm-icon {
              width: 56px; height: 56px; border-radius: 50%;
              display: flex; align-items: center; justify-content: center;
              background: ${palette.iconBg};
              border: 2px solid ${palette.iconBorder};
              color: ${palette.iconColor};
            }
            .cfm-title {
              font-size: 16px; font-weight: 700; letter-spacing: -0.01em;
              color: #0f172a; margin: 0 0 8px;
            }
            .cfm-message {
              font-size: 13px; line-height: 1.5;
              color: #475569; margin: 0;
            }
            .cfm-message strong { color: #0f172a; }
            .cfm-actions { display: flex; gap: 8px; padding: 4px 18px 18px; }
            /* 40, the height every button in the app stands at. It was sized
               off 9px of padding, which landed around 37 and left the two
               buttons shorter than the controls on the screen behind them.
               box-sizing matters here: Cancel carries a 1px border and
               Confirm does not, so on content-box they would end at two
               different heights from the same rule. */
            /* Sized like the master-kit popup footer buttons (.mk-pop-btn):
               kit button height, 13px corners, 800 / 12px DM Sans. */
            .cfm-btn {
              flex: 1; border: none; border-radius: 13px;
              box-sizing: border-box; height: var(--mk-btn-h, 40px); min-height: var(--mk-btn-h, 40px);
              padding: 0 22px; font: 800 12px/1.5 var(--mk-font, 'DM Sans', sans-serif); white-space: nowrap;
              cursor: pointer; transition: all .18s ease;
              display: inline-flex; align-items: center; justify-content: center; gap: 6px;
            }
            /* Same as the kit popup footer: Cancel is the ghost button, the action the filled one (size, 800 / 12px). */
            .cfm-btn-cancel { background: #fff; color: #475569; border: 1px solid #e2e8f0; box-shadow: 0 1px 2px rgba(15, 23, 42, .06); }
            .cfm-btn-cancel:hover { background: #f8fafc; color: #334155; border-color: #cbd5e1; }
            .cfm-btn-confirm {
              background: ${palette.confirmGrad};
              color: #fff;
              box-shadow: ${palette.confirmShadow}, inset 0 1px 0 rgba(255,255,255,0.22);
            }
            .cfm-btn-confirm:hover:not(:disabled) {
              transform: translateY(-1px);
              filter: brightness(1.04);
            }
            /* While the work runs: nothing to press, and the button says so. */
            .cfm-btn:disabled { cursor: default; opacity: .75; }
            .cfm-close:disabled { opacity: .4; cursor: default; }
            @keyframes cfm-spin { to { transform: rotate(360deg) } }
            .cfm-spin { animation: cfm-spin .9s linear infinite; }
            [data-bs-theme="dark"] .cfm-popup,
            [data-layout-mode="dark"] .cfm-popup {
              background: #1f2937;
              border-color: rgba(255,255,255,0.08);
            }
            [data-bs-theme="dark"] .cfm-title,
            [data-layout-mode="dark"] .cfm-title { color: #f1f5f9; }
            [data-bs-theme="dark"] .cfm-message,
            [data-layout-mode="dark"] .cfm-message { color: #cbd5e1; }
            [data-bs-theme="dark"] .cfm-message strong,
            [data-layout-mode="dark"] .cfm-message strong { color: #f8fafc; }
            [data-bs-theme="dark"] .cfm-close,
            [data-layout-mode="dark"] .cfm-close { border-color: rgba(255,255,255,0.1); color: #94a3b8; }
            [data-bs-theme="dark"] .cfm-btn-cancel,
            [data-layout-mode="dark"] .cfm-btn-cancel {
              background: rgba(255,255,255,0.06); color: #e2e8f0; border-color: rgba(255,255,255,0.1);
            }
            [data-bs-theme="dark"] .cfm-btn-cancel:hover,
            [data-layout-mode="dark"] .cfm-btn-cancel:hover { background: rgba(255,255,255,0.1); }
          `}</style>
          <div className="cfm-overlay" onClick={e => { if (!busy && e.target === e.currentTarget) finish(false); }}>
            <div className="cfm-popup" role="alertdialog" aria-modal="true" aria-busy={busy} onClick={e => e.stopPropagation()}>
              <button type="button" className="cfm-close" onClick={() => finish(false)} aria-label="Close" disabled={busy}>
                <X size={13} />
              </button>
              <div className="cfm-body">
                <div className="cfm-icon-wrap">
                  <div className="cfm-icon">
                    {opts.icon && typeof opts.icon !== 'string' ? opts.icon : opts.icon
                      ? <i className={`ri-${opts.icon}`} style={{ fontSize: 24 }} />
                      : <AlertTriangle size={24} strokeWidth={2.2} />}
                  </div>
                </div>
                <h2 className="cfm-title">{title}</h2>
                <p className="cfm-message">{opts.message}</p>
              </div>
              <div className="cfm-actions">
                <button type="button" className="cfm-btn cfm-btn-cancel" onClick={() => finish(false)} disabled={busy}>
                  {cancelLabel}
                </button>
                <button type="button" className="cfm-btn cfm-btn-confirm" onClick={press} autoFocus disabled={busy}>
                  {busy && <Loader2 size={14} className="cfm-spin" />}
                  {busy ? (opts.busyLabel ?? 'Working…') : confirmLabel}
                </button>
              </div>
            </div>
          </div>
        </>,
        document.body
      )}
    </Ctx.Provider>
  );
}

// Re-exported for any consumer that wants to render a custom spinner alongside.
export { Loader2 };
