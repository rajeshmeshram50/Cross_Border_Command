import type { ReactNode } from 'react';
import Tooltip from '../../../../components/ui/Tooltip';
import { MasterField, MasterSelectField } from '../../../../components/master-kit';

/* Product form fields on the kit MasterField / MasterSelectField, shared with the Map Supplier form. */

export type OptBadge = { text: string; tone?: 'green' | 'red' | 'gray' | 'violet' | 'cyan'; title?: string; items?: (string | { text: string; reg?: string | null })[]; reg?: string | null; pillText?: string; listOutline?: boolean };

export type Opt = string | { value: string; label: string; code?: string; badges?: OptBadge[]; disabled?: boolean; disabledReason?: string };

export function Field(props: {
  label: string;
  required?: boolean;
  addNew?: boolean;
  onAdd?: () => void;
  addTitle?: string;
  onEdit?: () => void;
  editTitle?: string;
  editDisabled?: boolean;
  error?: string;
  labelExtra?: ReactNode;
  /** A value the form fills itself: an "Auto" (or autoLabel) chip after the label and a locked box. */
  auto?: boolean;
  autoLabel?: string;
  children: ReactNode;
}) {
  return (
    <MasterField label={props.label} required={props.required} error={props.error} className={props.auto ? 'apm-f is-auto' : 'apm-f'}
      onAdd={props.addNew ? props.onAdd : undefined} addTitle={props.addTitle}
      extra={<>
        {props.auto && <span className="apm-auto-chip">{props.autoLabel ?? 'Auto'}</span>}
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
        {props.labelExtra &&<span className="apm-field-label-extra">{props.labelExtra}</span>}
      </>}>
      {props.children}
    </MasterField>
  );
}

export function SelectInput(props: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  options: Opt[];
  disabled?: boolean;
  emptyText?: string;
  /** Extra class on the portalled menu, for a screen's own menu rows. */
  menuClassName?: string;
  /** Server search: gets the typed text; `options` are already the matches. */
  onSearchChange?: (q: string) => void;
  loading?: boolean;
}) {
  const normalized = props.options.map(o =>
    typeof o === 'string' ? { value: o, label: o } : o
  );
  return (
    <MasterSelectField
      value={props.value}
      options={normalized}
      placeholder={props.placeholder ?? 'Select'}
      searchPlaceholder={props.searchPlaceholder}
      onChange={props.onChange}
      disabled={props.disabled}
      emptyText={props.emptyText}
      menuClassName={props.menuClassName}
      onSearchChange={props.onSearchChange}
      loading={props.loading}
      // menu as wide as its field so it never spills out of the popup
      fitWidth
    />
  );
}
