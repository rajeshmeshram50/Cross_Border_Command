/** MasterDetails: label / value rows for a view drawer or popup, the secret box above them, and person rows. */
import type { ReactNode } from 'react';
import './MasterDetails.css';

const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ');

/** White card of MasterDetail rows. `title`: heading of a nested group. */
export function MasterDetails({ title, icon, children }: { title?: ReactNode; icon?: ReactNode; children: ReactNode }) {
  const card = <div className="mk-dts">{children}</div>;
  return title ? <section className="mk-dts-sec"><b className="mk-dts-sec__t">{icon}{title}</b>{card}</section> : card;
}

/** One row. No value shows `empty` ("Not added") and hides the actions. */
export function MasterDetail({ label, actions, empty = 'Not added', children }: {
  label: string;
  /** MasterIconButton after the value. */
  actions?: ReactNode; empty?: string; children?: ReactNode;
}) {
  const none = children == null || children === '' || children === false;
  return (
    <div className="mk-dt">
      <span className="mk-dt__l">{label}</span>
      <span className="mk-dt__v">{none ? <i className="mk-dt__none">{empty}</i> : <>{children}{actions}</>}</span>
    </div>
  );
}

/** Value of a MasterDetail. `masked`: hidden secret; `multiline`: keeps line breaks; `href`: link in a new tab. */
export function MasterDetailText({ masked, multiline, href, children }: { masked?: boolean; multiline?: boolean; href?: string; children: ReactNode }) {
  if (href) return <a className="mk-dt__a" href={href} target="_blank" rel="noopener noreferrer">{children}</a>;
  return <b className={cx('mk-dt__b', masked && 'is-mask', multiline && 'is-multi')}>{children}</b>;
}

/** Small grey text after a value ("by Asha Verma"). */
export function MasterDetailNote({ children }: { children: ReactNode }) {
  return <small className="mk-dt__sub">{children}</small>;
}

/** Highlighted box for the record's main secret (password, PIN). `danger`: red, for a critical record. */
export function MasterSecretBox({ icon, label, value, shown, wrap, danger, note, actions }: {
  icon: ReactNode; label: string;
  /** The secret, or its dots while hidden. */
  value: string; shown?: boolean; danger?: boolean;
  /** Show the whole value on several lines instead of cutting it with "…". */
  wrap?: boolean;
  /** Line under the box. */
  note?: ReactNode;
  /** MasterIconButton size="md". */
  actions?: ReactNode;
}) {
  return (
    <>
      <div className={cx('mk-secret', danger && 'is-danger')}>
        <span className="mk-secret__ico">{icon}</span>
        <span className="mk-secret__t"><small>{label}</small><b className={cx(shown && 'is-shown', wrap && 'is-wrap')}>{value}</b></span>
        {actions}
      </div>
      {note && <div className="mk-secret__note">{note}</div>}
    </>
  );
}

/** Initials tile with a name and a small line. Inline by default; `card`: a bordered row with `end` on the right. */
export function MasterPersonLine({ avatar, name, sub, end, card, highlight }: {
  /** Initials or an icon. */
  avatar: ReactNode; name: ReactNode; sub?: ReactNode; end?: ReactNode; card?: boolean; highlight?: boolean;
}) {
  return (
    <div className={cx('mk-pl', card && 'is-card', highlight && 'is-hi')}>
      <span className="mk-pl__av">{avatar}</span>
      <span className="mk-pl__t"><b>{name}</b>{sub && <small>{sub}</small>}</span>
      {end}
    </div>
  );
}
