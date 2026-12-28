/**
 * MasterForm: frame of the big master forms: Overlay > Box > (header, stages, Body, footer).
 * Size per form via --mk-form-w / -h / -max-h / -pad / -r / -z on the form's own class.
 */
import { createContext, useCallback, useContext, useEffect, useState, type ComponentPropsWithRef } from 'react';
import { MasterSelectLazyMenu } from '../ui/MasterSelect';
import { usePopupSwap } from './usePopupSwap';
import './MasterPopup.css';
import './MasterForm.css';

const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ');

const FormLockCtx = createContext<(delta: 1 | -1) => void>(() => {});

/** Page veil. `bare`: no tint/blur (only the form's popups show). `instant`: no open animation.
 *  While a child holds useMasterFormLock (e.g. a "+" quick-add loading its master), the form goes inert. */
export function MasterFormOverlay({ bare, instant, className, ref, ...rest }: ComponentPropsWithRef<'div'> & { bare?: boolean; instant?: boolean }) {
  const setOv = usePopupSwap(ref);
  const [locks, setLocks] = useState(0);
  const lock = useCallback((d: 1 | -1) => setLocks(n => Math.max(0, n + d)), []);
  return (
    <FormLockCtx.Provider value={lock}>
      <MasterSelectLazyMenu.Provider value>
        <div {...rest} ref={setOv} className={cx('mk-form-ov', bare && 'is-bare', instant && 'is-instant', locks > 0 && 'is-locked', className)}
          inert={locks > 0 || undefined} aria-busy={locks > 0 || undefined} />
      </MasterSelectLazyMenu.Provider>
    </FormLockCtx.Provider>
  );
}

/** Freezes the surrounding MasterFormOverlay while `busy`; a no-op outside one. */
export function useMasterFormLock(busy: boolean) {
  const lock = useContext(FormLockCtx);
  useEffect(() => {
    if (!busy) return;
    lock(1);
    return () => lock(-1);
  }, [busy, lock]);
}

/** Suspense fallback for a popup opened from inside a form: holds the form lock while its chunk downloads. */
export function MasterFormWait() {
  useMasterFormLock(true);
  return null;
}

/** Form box; only the body scrolls. */
export function MasterFormBox({ className, ...rest }: ComponentPropsWithRef<'div'>) {
  return <div role="dialog" aria-modal="true" {...rest} className={cx('mk-form', className)} />;
}

/** Scrolling body. */
export function MasterFormBody({ className, ...rest }: ComponentPropsWithRef<'div'>) {
  return <div {...rest} className={cx('mk-form-bd', className)} />;
}
