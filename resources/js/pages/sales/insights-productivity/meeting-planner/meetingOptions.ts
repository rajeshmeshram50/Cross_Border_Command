/**
 * The dropdown lists from GET /sales/meetings/options (platforms, meeting types, cancel and postpone
 * reasons). Loaded once per page visit and shared by the planner and the lead's Add Meeting dialog;
 * a failed load is dropped so the next popup tries again.
 */
import { useEffect, useState } from 'react';
import { meetingsApi, type MeetingOptions } from '../salesTodoApi';

let optionsReq: Promise<MeetingOptions> | null = null;
let optionsCache: MeetingOptions | null = null;

export const loadMeetingOptions = () => {
  optionsReq ??= meetingsApi.options()
    .then(o => (optionsCache = o))
    .catch(e => { optionsReq = null; throw e; });
  return optionsReq;
};

/** { options, loading, failed } for the platform / meeting type / reason dropdowns. */
export function useMeetingOptions() {
  const [options, setOptions] = useState<MeetingOptions | null>(optionsCache);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (optionsCache) return;
    let live = true;
    loadMeetingOptions().then(o => { if (live) setOptions(o); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, []);
  return { options, loading: !options && !failed, failed };
}

/** Empty-list text for a dropdown whose options did not load. */
export const OPTIONS_FAILED = 'Could not load the options. Close and open the popup to try again.';
