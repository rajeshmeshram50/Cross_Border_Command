/** Month grid + side panel skeleton: while the calendar's code downloads and while its first month loads. */
import { Shimmer } from '../../../../components/ui/Shimmer';
import './MeetingCalendar.css';

export default function CalendarShimmer() {
  return (
    <div className="mk-cal-shim" aria-busy="true" aria-label="Loading calendar">
      <div className="mk-cal-shim__main">
        <div className="mk-cal-shim__bar">
          <Shimmer width={44} height={44} radius={13} />
          <div className="mk-cal-shim__ttl"><Shimmer width={150} height={16} /><Shimmer width={110} height={9} /></div>
          <Shimmer width={150} height={40} radius={12} />
          <div className="mk-cal-shim__chips">{[56, 76, 90, 90, 84, 78].map((w, i) => <Shimmer key={i} width={w} height={24} radius={999} />)}</div>
        </div>
        <div className="mk-cal-shim__grid">{Array.from({ length: 35 }, (_, i) => <Shimmer key={i} height="100%" radius={14} />)}</div>
      </div>
      <div className="mk-cal-shim__side">
        <Shimmer height={150} radius={18} />
        {[0, 1, 2].map(i => <Shimmer key={i} height={112} radius={14} />)}
        <Shimmer height={42} radius={13} />
      </div>
    </div>
  );
}
