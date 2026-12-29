/** Small pieces shared by the planner's list, calendar and popups. */
import type { ReactNode } from 'react';
import {
  MasterFieldSkeleton, MasterFormGrid, MasterIcon, MasterPopup, MasterPopupCard, MasterSelectField, MkAction, MkActions, MkCode, MkPill,
} from '../../../../components/master-kit';
import { Shimmer } from '../../../../components/ui/Shimmer';
import { DAY_END, DAY_START, STATUS_TONE, TIME_STEP, dmy, doneWait, fromMin, hm12, isFinal, isOverdue, slot, toMin, type Meeting } from './meetingModel';

/** One status per meeting: a pending or postponed meeting whose end time has passed shows Overdue instead. */
export function StatusPill({ m, title }: { m: Meeting; title?: string }) {
  return isOverdue(m)
    ? <MkPill tone="red" dot title={title ?? `${m.status} · end time has passed`}>Overdue</MkPill>
    : <MkPill tone={STATUS_TONE[m.status]} dot title={title}>{m.status}</MkPill>;
}

/** Postponed meeting: the date it was moved from (last postpone entry). */
export function WasTag({ m }: { m: Meeting }) {
  const hist = m.notes.postponed ?? [];
  const last = hist[hist.length - 1];
  return m.status === 'Postponed' && last?.from
    ? <span className="mk-mt-tag" title="Postponed from">Was {dmy(last.from)}</span>
    : null;
}

/** Label / value tiles (details view and action popups). */
export function InfoGrid({ children }: { children: ReactNode }) {
  return <div className="mk-mt-info">{children}</div>;
}
export function InfoItem({ label, span, children }: { label: string; span?: 2 | 'full'; children?: ReactNode }) {
  const empty = children == null || children === '';
  return (
    <div className={`mk-mt-info__it${span === 2 ? ' is-s2' : span === 'full' ? ' is-full' : ''}`}>
      <span>{label}</span>
      <b>{empty ? <span className="mk-mt-nil">—</span> : children}</b>
    </div>
  );
}

/** The meeting at the top of the Complete / Postpone / Cancel popups. */
export function SummaryCard({ m, title = 'Meeting Summary' }: { m: Meeting; title?: string }) {
  const virt = m.mode === 'virtual';
  return (
    <MasterPopupCard icon={virt ? MasterIcon.video(null) : MasterIcon.mapPin(null)} title={title} sub={`${virt ? 'Virtual' : 'Physical'} meeting · ${m.code}`}>
      <InfoGrid>
        <InfoItem label="Meeting Code"><MkCode code={m.code} /></InfoItem>
        <InfoItem label="Opportunity ID">{m.oppId ? <MkCode code={m.oppId} /> : ''}</InfoItem>
        <InfoItem label="Status"><StatusPill m={m} /></InfoItem>
        <InfoItem label="Meeting With">{m.personName}</InfoItem>
        <InfoItem label={virt ? 'Platform' : 'Meeting Type'}>{m.platform}</InfoItem>
        <InfoItem label="Meeting Date">{dmy(m.date)}</InfoItem>
        <InfoItem label="Time">{slot(m)}</InfoItem>
        {virt
          ? <InfoItem label="Meeting Link" span={2}><span className="mk-mt-clip">{m.link}</span></InfoItem>
          : <InfoItem label="Place / Venue" span={2}>{m.venue}</InfoItem>}
      </InfoGrid>
    </MasterPopupCard>
  );
}

export type MeetingHandlers = {
  onView: (m: Meeting) => void; onEdit: (m: Meeting) => void; onDone: (m: Meeting) => void;
  onPost: (m: Meeting, toDate?: string) => void; onCancel: (m: Meeting) => void;
};

/** Why the meeting's actions are off: completed / cancelled, or `deny` (no permission, or not the owner); '' when they are on. */
export const lockLabel = (m: Meeting, deny: string) =>
  isFinal(m) ? `Locked — meeting is ${m.status.toLowerCase()}` : deny;

/** Edit · View · Complete · Postpone · Cancel. Completed / cancelled meetings keep View only.
 *  Complete waits for the meeting's start time (the API refuses it earlier). */
export function MeetingActions({ m, deny, h }: { m: Meeting; deny: string; h: MeetingHandlers }) {
  const lock = lockLabel(m, deny);
  const early = lock ? '' : doneWait(m);
  return (
    /* A click on a locked (disabled) button runs nothing on the button but still bubbles to the row / agenda item,
       which would open the View popup. Clicks inside the action buttons stay here: a locked button does nothing. */
    <span className="mk-mt-acts" onClick={e => e.stopPropagation()}><MkActions>
      <MkAction icon={MasterIcon.edit(null)} label={lock || 'Edit Meeting'} disabled={!!lock} onClick={() => h.onEdit(m)} />
      <MkAction soft icon={MasterIcon.eyeWide(null)} label="View Meeting Details" onClick={() => h.onView(m)} />
      <MkAction soft icon={MasterIcon.checkCircle(null)} label={lock || early || 'Mark as Completed'} disabled={!!(lock || early)} onClick={() => h.onDone(m)} />
      <MkAction soft icon={MasterIcon.postpone(null)} label={lock || 'Postpone Meeting'} disabled={!!lock} onClick={() => h.onPost(m)} />
      <MkAction soft icon={MasterIcon.xCircle(null)} label={lock || 'Cancel Meeting'} disabled={!!lock} onClick={() => h.onCancel(m)} />
    </MkActions></span>
  );
}

/** The shared time picker in the planner's 15-minute, 12-hour, teal form. */
/** Every 15-minute slot of the working day (prototype times(): 07:00 AM – 09:00 PM). */
const SLOTS = (() => {
  const out: string[] = [];
  for (let t = toMin(DAY_START); t <= toMin(DAY_END); t += TIME_STEP) out.push(fromMin(t));
  return out;
})();

/** Prototype time dropdown: a plain list of slots; slots outside min/max are shown but can't be picked. */
export function TimeField({ value, onChange, invalid, minTime, maxTime = DAY_END, placeholder }: {
  value: string; onChange: (v: string) => void; invalid?: boolean; minTime?: string; maxTime?: string; placeholder: string;
}) {
  const lo = minTime ? toMin(minTime) : 0;
  const hi = toMin(maxTime);
  const options = SLOTS.map(t => {
    const off = toMin(t) < lo || toMin(t) > hi;
    // The selected slot is blocked too when it is out of range (a saved time that has passed): it still shows in the field.
    return { value: t, label: hm12(t), disabled: off, disabledReason: off ? 'Not available for this date' : undefined };
  });
  if (value && !SLOTS.includes(value)) {
    const off = toMin(value) < lo || toMin(value) > hi;
    options.unshift({ value, label: hm12(value), disabled: off, disabledReason: off ? 'Not available for this date' : undefined });
  }
  return <MasterSelectField value={value} options={options} onChange={onChange} invalid={invalid} placeholder={placeholder} searchable={false} />;
}

/** Prototype "mode / link" option card: filled icon, title + description, round check on the right. */
export function ModeChoices({ children }: { children: ReactNode }) {
  return <div className="mk-mt-chs" role="radiogroup">{children}</div>;
}

export function ModeChoice({ icon, title, desc, tag, selected, disabled, onSelect }: {
  icon: ReactNode; title: string; desc: string; tag?: string; selected: boolean; disabled?: boolean; onSelect: () => void;
}) {
  return (
    <button type="button" role="radio" aria-checked={selected} disabled={disabled}
      className={`mk-mt-ch${selected ? ' is-on' : ''}`} onClick={onSelect}>
      <span className="mk-mt-ch__ic">{icon}</span>
      <span className="mk-mt-ch__t"><b>{title}{tag && <i className="mk-mt-ch__tag">{tag}</i>}</b><small>{desc}</small></span>
      <span className="mk-mt-ch__ck">{MasterIcon.check(12, 3)}</span>
    </button>
  );
}

/* Platform marks (list + details); the tone picks the icon tile colour. */
const PLATFORM_ICON: Record<string, [keyof typeof MasterIcon, string]> = {
  'Google Meet': ['video', 'gm'], 'Microsoft Teams': ['users', 'tm'], Zoom: ['videoAlt', 'zm'],
  Webex: ['globe', 'wx'], Skype: ['chat', 'sk'], 'WhatsApp Video': ['phone', 'wa'],
};
export const platformIcon = (p: string): [ReactNode, string] => {
  const hit = PLATFORM_ICON[p];
  return hit ? [MasterIcon[hit[0]](15, 2.2), hit[1]] : [MasterIcon.link(15), 'ot'];
};

const TYPE_ICON: Record<string, keyof typeof MasterIcon> = {
  'Client Office Visit': 'officeVisit', 'Our Office Meeting': 'home', 'Site / Factory Visit': 'factory',
  'Product Demo': 'monitor', 'Trade Show / Exhibition': 'booth', 'Business Lunch / Dinner': 'coffee',
  'Negotiation Meeting': 'handshake',
};
export const typeIcon = (t: string): ReactNode => MasterIcon[TYPE_ICON[t] ?? 'mapPin'](15, 2.2);

/* ── Popup loading state ──
   Shown while a popup's code loads (first open only), like the Customers form's skeleton: the same frame,
   size and title as the real popup, with shimmer cards, fields and footer buttons in place of the content. */
export type PopupKind = 'add' | 'edit' | 'view' | 'done' | 'post' | 'cancel';

const SK_ICON = <Shimmer width={30} height={30} radius={9} />;
function SkCard({ fields, cols = 3, tiles }: { fields?: number; cols?: 1 | 2 | 3; tiles?: number }) {
  return (
    <MasterPopupCard icon={SK_ICON} title={<Shimmer height={11} width={160} radius={4} />} sub={<Shimmer height={9} width={230} radius={4} />}>
      {tiles ? (
        <div className="mk-mt-info" aria-hidden="true">
          {Array.from({ length: tiles }, (_, i) => <Shimmer key={i} height={52} radius={11} />)}
        </div>
      ) : (
        <MasterFormGrid cols={cols}>{Array.from({ length: fields ?? 3 }, (_, i) => <MasterFieldSkeleton key={i} />)}</MasterFormGrid>
      )}
    </MasterPopupCard>
  );
}

export function MeetingPopupShimmer({ kind, m, onClose }: { kind: PopupKind; m?: Meeting; onClose: () => void }) {
  const virt = m ? m.mode === 'virtual' : true;
  const modeIcon = virt ? MasterIcon.video(null) : MasterIcon.mapPin(null);
  const btns = (n: number) => <>{Array.from({ length: n }, (_, i) => <Shimmer key={i} width={i === n - 1 ? 150 : 96} height={40} radius={12} />)}</>;
  const common = { busy: true, onClose, sub: 'Loading…', footer: btns(2) };

  if (kind === 'add') {
    return (
      <MasterPopup {...common} size="medium" formHeader width={860} className="mk-mt-pop" icon={MasterIcon.calendarPlus(null)} title="Add Meeting">
        <div className="mk-mt-chs" aria-hidden="true"><Shimmer height={96} radius={14} /><Shimmer height={96} radius={14} /></div>
      </MasterPopup>
    );
  }
  if (kind === 'edit') {
    return (
      <MasterPopup {...common} size="form" width={860} className="mk-mt-pop" icon={modeIcon} title={`Edit ${virt ? 'Virtual' : 'Physical'} Meeting · ${m?.code ?? ''}`}>
        <SkCard fields={3} />
        <SkCard fields={6} />
      </MasterPopup>
    );
  }
  if (kind === 'view') {
    return (
      <MasterPopup {...common} size="form" width={860} className="mk-mt-pop" icon={modeIcon} title={`Meeting Details · ${m?.code ?? ''}`} footer={btns(1)}>
        {/* Same first card as the popup: 6 tiles with an Opportunity ID, 3 (the person) without */}
        <SkCard tiles={m?.oppId ? 6 : 3} />
        <SkCard tiles={9} />
      </MasterPopup>
    );
  }
  const act = {
    done: { width: 720, icon: MasterIcon.check(null), title: `Mark ${m?.code ?? ''} as Completed?`, cls: 'mk-mt-pop mk-mt-act', cols: 1 as const, fields: 1 },
    post: { width: 760, icon: MasterIcon.postpone(null), title: `Postpone Meeting ${m?.code ?? ''}`, cls: 'mk-mt-pop mk-mt-act', cols: 3 as const, fields: 5 },
    cancel: { width: 720, icon: MasterIcon.xCircle(null), title: `Cancel Meeting ${m?.code ?? ''}?`, cls: 'mk-mt-pop mk-mt-act mk-mt-red', cols: 1 as const, fields: 2 },
  }[kind];
  return (
    <MasterPopup {...common} size="medium" formHeader width={act.width} className={act.cls} icon={act.icon} title={act.title}>
      <SkCard tiles={8} />
      <SkCard fields={act.fields} cols={act.cols} />
    </MasterPopup>
  );
}
