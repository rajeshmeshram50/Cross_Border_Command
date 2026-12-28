/*
| Search text for a date a list shows, so the search box finds a row by its date whatever way
| the date is typed. The server-side lists use App\\Support\\ClmDateSearch for the same thing.
*/

const FULL_MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

/**
 * A shown date ("20 Nov 2026", "20 Nov 2026 14:30", "2026-11-20" or an ISO timestamp) in every
 * form a search may be typed in: 20 nov 2026, 20-nov-2026, 20/11/2026, 20-11-2026, 20.11.2026,
 * 2026-11-20, 20-nov, nov-2026, 11/2026, november. A timestamp is read in local time, as the
 * lists show it. Anything else comes back as it is.
 */
export const dateSearchText = (s?: string | null): string => {
  if (!s || s === '—') return '';
  let d: number, m: number, y: number;
  const dmy = /(\d{1,2})[\s-]+([A-Za-z]{3,9})[\s-]+(\d{4})/.exec(s);
  const ymd = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (dmy) {
    d = +dmy[1]; y = +dmy[3];
    m = FULL_MONTHS.findIndex(f => f.startsWith(dmy[2].toLowerCase())) + 1;
  } else if (ymd && /T\d{2}:\d{2}/.test(s)) {
    const t = new Date(s);
    if (Number.isNaN(t.getTime())) return s;
    d = t.getDate(); m = t.getMonth() + 1; y = t.getFullYear();
  } else if (ymd) {
    y = +ymd[1]; m = +ymd[2]; d = +ymd[3];
  } else return s;
  if (m < 1) return s;
  const dd = String(d).padStart(2, '0'), mm = String(m).padStart(2, '0'), mon = FULL_MONTHS[m - 1].slice(0, 3);
  return [s, `${dd} ${mon} ${y}`, `${dd}-${mon}-${y}`, `${d}-${mon}-${y}`, `${dd}/${mm}/${y}`, `${dd}-${mm}-${y}`, `${dd}.${mm}.${y}`,
    `${y}-${mm}-${dd}`, `${dd}-${mon}`, `${mon}-${y}`, `${mon} ${y}`, `${mm}/${y}`, `${mm}-${y}`, FULL_MONTHS[m - 1]].join(' | ');
};
