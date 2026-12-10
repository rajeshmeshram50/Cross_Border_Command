import type { ReactNode } from 'react';
import Tooltip from '../../../../components/ui/Tooltip';
import { MasterSelect } from '../../../../components/ui/MasterSelect';

/* The Product form's field pieces (label + Auto chip + "+" quick-add, and the select box), shared
   with other P2P popups built on the same design (Service Map Supplier). product-form.css styles them. */

export type OptBadge = { text: string; tone?: 'green' | 'red' | 'gray' | 'violet'; title?: string; items?: (string | { text: string; reg?: string | null })[]; reg?: string | null };

export type Opt = string | { value: string; label: string; code?: string; badges?: OptBadge[] };

export function Field(props: {
  label: string;
  required?: boolean;
  addNew?: boolean;
  onAdd?: () => void;
  addTitle?: string;
  onEdit?: () => void;
  editTitle?: string;
  editDisabled?: boolean;
  icon?: ReactNode;
  error?: string;
  disabled?: boolean;
  labelExtra?: ReactNode;
  auto?: boolean;
  autoLabel?: string;
  children: ReactNode;
}) {
  return (
    <div className={`apm-field${props.error ? ' has-error' : ''}${props.disabled ? ' is-disabled' : ''}${props.auto ? ' is-auto' : ''}`}>
      <span className="apm-field-label">
        {props.label} {props.required && <span className="apm-req">*</span>}
        {props.auto && <span className="apm-auto-chip">{props.autoLabel ?? 'Auto'}</span>}
        {props.addNew && !props.disabled && (
          <Tooltip label={props.addTitle ?? `Add new ${props.label}`}>
            <button
              type="button"
              className="apm-field-plus"
              aria-label={props.addTitle ?? 'Add new option'}
              tabIndex={-1}
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); props.onAdd?.(); }}
            >
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>
            </button>
          </Tooltip>
        )}
        {props.onEdit && (
          <Tooltip label={props.editTitle ?? `Edit ${props.label}`}>
            <button
              type="button"
              className="apm-field-edit"
              aria-label={props.editTitle ?? `Edit ${props.label}`}
              tabIndex={-1}
              disabled={props.editDisabled}
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); props.onEdit?.(); }}
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" /><path d="M18.5 2.5a2.12 2.12 0 0 1 3 3L12 15l-4 1 1-4z" /></svg>
            </button>
          </Tooltip>
        )}
        {props.labelExtra && <span className="apm-field-label-extra">{props.labelExtra}</span>}
      </span>
      {props.icon ? (
        <div className="apm-master-field">
          {props.children}
        </div>
      ) : props.children}
      {props.error && (
        <span className="apm-field-error">
          <i className="ri-error-warning-line" /> {props.error}
        </span>
      )}
    </div>
  );
}

export function SelectInput(props: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  options: Opt[];
  disabled?: boolean;
  emptyText?: string;
}) {
  const normalized = props.options.map(o =>
    typeof o === 'string' ? { value: o, label: o } : o
  );
  return (
    <div className="apm-master-select">
      <MasterSelect
        value={props.value}
        options={normalized}
        placeholder={props.placeholder ?? 'Select'}
        onChange={props.onChange}
        disabled={props.disabled}
        emptyText={props.emptyText}
        // list exactly as wide as its field (long names end in "…"), so it never spills out of the popup
        fitWidth
        // the kit's teal menu (search box, hover, selected row) in every host, not only inside the Product popup
        menuClassName="mk-select-menu"
      />
    </div>
  );
}
