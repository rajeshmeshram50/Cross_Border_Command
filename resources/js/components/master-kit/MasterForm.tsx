/**
 * MasterForm: frame of the big master forms: Overlay > Box > (header, stages, Body, footer).
 * Size per form via --mk-form-w / -h / -max-h / -pad / -r / -z on the form's own class.
 */
import type { ComponentPropsWithRef } from 'react';
import './MasterPopup.css';
import './MasterForm.css';

const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ');

/** Page veil. `bare`: no tint/blur (only the form's popups show). `instant`: no open animation. */
export function MasterFormOverlay({ bare, instant, className, ...rest }: ComponentPropsWithRef<'div'> & { bare?: boolean; instant?: boolean }) {
  return <div {...rest} className={cx('mk-form-ov', bare && 'is-bare', instant && 'is-instant', className)} />;
}

/** Form box; only the body scrolls. */
export function MasterFormBox({ className, ...rest }: ComponentPropsWithRef<'div'>) {
  return <div role="dialog" aria-modal="true" {...rest} className={cx('mk-form', className)} />;
}

/** Scrolling body. */
export function MasterFormBody({ className, ...rest }: ComponentPropsWithRef<'div'>) {
  return <div {...rest} className={cx('mk-form-bd', className)} />;
}
