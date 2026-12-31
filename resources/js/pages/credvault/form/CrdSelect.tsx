import { MasterSelectField } from '../../../components/master-kit';

export interface CrdOption { value: string; label: string; dot?: string; disabled?: boolean; disabledReason?: string }

const NONE = '__crd_none__';
const BLANK = '__crd_blank__';
export default function CrdSelect({ id, value, options, onChange, placeholder = 'Select…', disabled, onBlocked, rich }: {
  id?: string; value: string; options: CrdOption[]; onChange: (v: string) => void; placeholder?: string; disabled?: boolean;
  rich?: boolean;
  onBlocked?: (o: { value: string; label: string }) => void;
}) {
  // An empty option is either the blank "Select…" row (box shows the placeholder) or a real choice such as "No rotation".
  const empty = options.find(o => o.value === '');
  const none = empty?.label === placeholder ? BLANK : NONE;
  const opts = options.map(o => ({ value: o.value === '' ? none : o.value, label: o.label, disabled: o.disabled, disabledReason: o.disabledReason }));
  const dots = options.some(o => o.dot);
  return (
    <div id={id} className="crd-ms">
      <MasterSelectField
        value={value === '' && empty && none === NONE ? NONE : value}
        options={opts}
        placeholder={placeholder}
        disabled={disabled}
        searchable={(rich && !dots) || opts.length > 8}
        menuClassName={`is-tick${dots ? ' crd-dots' : ''}`}
        onDisabledClick={onBlocked ? o => onBlocked({ value: o.value, label: o.label }) : undefined}
        onChange={v => onChange(v === none ? '' : v)}
      />
    </div>
  );
}
