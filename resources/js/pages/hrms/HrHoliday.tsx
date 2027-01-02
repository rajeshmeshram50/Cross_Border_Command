import { saveXlsx } from '../../utils/xlsxBoldHeader';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import LFM_CSS from '../../components/ui/MasterFilterModal.css?inline';
import { Col, Row, Modal, ModalBody } from 'reactstrap';
import FullPageLoader from '../../components/ui/FullPageLoader';
import BusyLabel from '../../components/ui/BusyLabel';
import { MasterSelect, MasterDatePicker, MasterFormStyles } from '../master/masterFormKit';
import { useToast } from '../../contexts/ToastContext';
import { useConfirm } from '../../contexts/ConfirmContext';
import api, { activeBranchParam, recallPage, rememberPage, pageEpoch } from '../../api';
import Tooltip from '../../components/ui/Tooltip';
import { ciSort } from '../../utils/tableSort';
import { bustAllMasterBundles } from '../../utils/bustMasterBundles';
import TruncText from '../../components/ui/TruncText';
import DataTable, { type DataTableColumn } from '../../components/ui/DataTable';
import SearchClear from '../../components/ui/SearchClear';
import '../../../css/recruitment.css';
import '../../../css/holiday-teal.css';
import { tealize } from '../../utils/tealize';

const HolTealCtx = createContext(false);

type HolidayType = 'Public' | 'Restricted' | 'Company' | 'Regional' | 'Optional';

interface HolidayGroup {
  id: number;
  code: string | null;
  name: string;
  description: string | null;
  status: string;
  holidays_count?: number;
  employees_count?: number;
}

interface HolidayRow {
  id: number;
  code: string | null;
  name: string;
  date: string;
  type: HolidayType;
  is_recurring: boolean;
  description: string | null;
  holiday_group_id: number | null;
  group?: { id: number; name: string } | null;
}

const TYPE_OPTIONS: { value: HolidayType; label: string }[] = [
  { value: 'Public',     label: 'Public Holiday' },
  { value: 'Restricted', label: 'Restricted Holiday' },
  { value: 'Company',    label: 'Company Closure' },
  { value: 'Regional',   label: 'Regional Holiday' },
  { value: 'Optional',   label: 'Optional Holiday' },
];

/* Light pastels read as bright chips on the dark page, so each type also
   carries a dark variant. The tones are applied INLINE on the pill, which is
   why this cannot be restated by a theme rule in CSS — the value has to be
   chosen per render instead. (#10) */
const TYPE_TONES: Record<string, { bg: string; fg: string }> = {
  Public:     { bg: '#dceefe', fg: '#0c63b0' },
  Restricted: { bg: '#fff1d6', fg: '#b66a00' },
  Company:    { bg: '#e6e0fd', fg: '#5b3ed6' },
  Regional:   { bg: '#d8f5e6', fg: '#0f8a4d' },
  Optional:   { bg: '#f1f1f4', fg: '#5b6270' },
};
/* Translucent grounds, not fixed darks: the pill then sits on whatever
   surface its row has rather than carrying its own panel. */
const TYPE_TONES_DARK: Record<string, { bg: string; fg: string }> = {
  Public:     { bg: 'rgba(59,130,246,0.18)',  fg: '#93c5fd' },
  Restricted: { bg: 'rgba(245,158,11,0.18)',  fg: '#fcd34d' },
  Company:    { bg: 'rgba(139,92,246,0.20)',  fg: '#c4b5fd' },
  Regional:   { bg: 'rgba(34,197,94,0.18)',   fg: '#86efac' },
  Optional:   { bg: 'rgba(148,163,184,0.20)', fg: '#cbd5e1' },
};
const isDarkTheme = () => {
  const el = document.documentElement;
  return el.getAttribute('data-bs-theme') === 'dark'
      || el.getAttribute('data-layout-mode') === 'dark';
};
/* Re-renders when the theme attribute flips, so switching theme repaints the
   pills without a reload. Same hook RegularizationApprovals uses. */
const useIsDark = () => {
  const [dark, setDark] = useState(isDarkTheme);
  useEffect(() => {
    const el = document.documentElement;
    const obs = new MutationObserver(() => setDark(isDarkTheme()));
    obs.observe(el, { attributes: true, attributeFilter: ['data-bs-theme', 'data-layout-mode'] });
    return () => obs.disconnect();
  }, []);
  return dark;
};
const PER_PAGE_KEY = 'cbc.hr.holidays.perPage.v1';

const MONTH_ABBR =['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const WEEKDAYS = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];

function formatDate(raw: any): string {
  if (raw == null || raw === '') return '—';
  const d = new Date(String(raw));
  if (isNaN(d.getTime())) return String(raw);
  const dd = String(d.getDate()).padStart(2, '0');
  return `${dd}-${MONTH_ABBR[d.getMonth()]}-${d.getFullYear()}`;
}
function weekdayName(raw: any): string {
  if (!raw) return '—';
  const d = new Date(String(raw));
  if (isNaN(d.getTime())) return '—';
  return WEEKDAYS[d.getDay()];
}

export default function HrHoliday({ variant = 'violet' }: { variant?: 'violet' | 'teal' } = {}) {
  const teal = variant === 'teal';
  useEffect(() => {
    if (!teal) return;
    document.body.classList.add('hol-teal');
    return () => document.body.classList.remove('hol-teal');
  }, [teal]);
  const toast = useToast();
  const confirmDialog = useConfirm();

  const [rows, setRows] = useState<HolidayRow[]>([]);
  const [groups, setGroups] = useState<HolidayGroup[]>([]);
  const [years, setYears] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const debouncedRef = useRef('');
  useEffect(() => {
    const t = window.setTimeout(() => {
      const next = search.trim();
      if (next === debouncedRef.current) return;
      debouncedRef.current = next;
      setDebouncedSearch(next);
      setPage(0);
    }, 350);
    return () => window.clearTimeout(t);
  }, [search]);
  const [typeFilter, setTypeFilter] = useState<string[]>([]);
  const [yearFilter, setYearFilter] = useState<string[]>([]);
  /* A list, because the popup allows more than one group (QA 8). Empty is
     this filter's way of saying All. */
  const [groupFilter, setGroupFilter] = useState<string[]>([]);
  // Group / Type / Year moved out of the toolbar into one Filter popup, the
  // Leave Management pattern. Three selects were the whole reason this
  // toolbar could not hold a single line.
  const [filterOpen, setFilterOpen] = useState(false);
  const activeFilterCount = groupFilter.length + typeFilter.length + yearFilter.length;

  const [page, setPage] = useState(0);
  const [perPage, setPerPage] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(PER_PAGE_KEY));
      return Number.isFinite(saved) && saved > 0 && saved <= 200 ? saved : 10;
    } catch {
      return 10;
    }
  });
  useEffect(() => {
    try { localStorage.setItem(PER_PAGE_KEY, String(perPage)); } catch {}
  }, [perPage]);

  const [total, setTotal] = useState(0);
  const reqRef = useRef(0);

  const [createOpen, setCreateOpen] = useState(false);
  const [editingRow, setEditingRow] = useState<HolidayRow | null>(null);
  const [manageGroupsOpen, setManageGroupsOpen] = useState(false);

  const fileRef = useRef<HTMLInputElement | null>(null);
  const [importing, setImporting] = useState(false);

  const fetchGroups = async () => {
    try {
      const res = await api.get('/holiday-groups');
      setGroups(Array.isArray(res.data) ? res.data : []);
    } catch { setGroups([]); }
  };

  /* The year options do not change with the page, filter or search, only
     when holidays are added, changed or removed. Once they are here the list
     is asked for without them; refreshAll() (after any save, delete or
     import) asks for them again. */
  const yearsLoadedRef = useRef(false);
  /* The groups ride along with the list (?with_groups=1) when they are due:
     on opening and after refreshAll(). One request instead of two sent at the
     same moment. Cleared only once they have arrived, so a request superseded
     by a newer one does not lose them; a server that does not send them is
     detected and they are asked for separately. */
  const groupsDueRef = useRef(true);
  const fetchHolidays = useCallback(async () => {
    const token = ++reqRef.current;
    /* Page memory (api.ts): the same page and filters answered under a minute
       ago (and the groups and year options with them) are painted at once; the
       request below still refreshes them. */
    const memKey = 'hol:list:' + JSON.stringify([page, perPage, debouncedSearch, typeFilter, yearFilter, groupFilter]);
    const seen = recallPage<any>(memKey);
    const seenGroups = groupsDueRef.current ? recallPage<any[]>('hol:groups') : undefined;
    const seenYears  = !yearsLoadedRef.current ? recallPage<any[]>('hol:years') : undefined;
    if (seenGroups) setGroups(seenGroups);
    if (seenYears) setYears(seenYears.map((y: any) => String(y)));
    if (seen) {
      setRows(seen.data);
      setTotal(seen.total);
      setLoading(false);
    } else {
      setLoading(true);
    }
    const sentAt = pageEpoch();
    try {
      const res = await api.get('/holidays', {
        params: {
          page: page + 1,
          per_page: perPage,
          ...(debouncedSearch ? { search: debouncedSearch } : {}),
          ...(typeFilter.length ? { type: typeFilter.join(',') } : {}),
          ...(yearFilter.length ? { year: yearFilter.join(',') } : {}),
          ...(groupFilter.length ? { holiday_group_id: groupFilter.join(',') } : {}),
          ...(yearsLoadedRef.current ? { skip_years: 1 } : {}),
          ...(groupsDueRef.current ? { with_groups: 1 } : {}),
        },
      });
      const body = res.data ?? {};
      if (Array.isArray(body.groups)) rememberPage('hol:groups', body.groups, sentAt);
      if (Array.isArray(body.years))  rememberPage('hol:years', body.years, sentAt);
      rememberPage(memKey, {
        data: Array.isArray(body.data) ? body.data : (Array.isArray(body) ? body : []),
        total: Number(body.total ?? (Array.isArray(body) ? body.length : 0)) || 0,
      }, sentAt);
      const askedGroups = !!res.config?.params?.with_groups;
      if (askedGroups && groupsDueRef.current) {
        if (Array.isArray(body.groups)) { setGroups(body.groups); groupsDueRef.current = false; }
        else { groupsDueRef.current = false; fetchGroups(); }
      }
      if (token !== reqRef.current) return;
      if (Array.isArray(body.years)) yearsLoadedRef.current = true;
      setRows(Array.isArray(body.data) ? body.data : (Array.isArray(body) ? body : []));
      setTotal(Number(body.total ?? (Array.isArray(body) ? body.length : 0)) || 0);
      if (Array.isArray(body.years)) setYears(body.years.map((y: any) => String(y)));
    } catch (err: any) {
      // The groups came with the list; if the list failed, ask for them on their own.
      if (groupsDueRef.current) { groupsDueRef.current = false; fetchGroups(); }
      if (token !== reqRef.current) return;
      toast.error('Could not load holidays', err?.response?.data?.message || 'Please try again.');
      setRows([]);
      setTotal(0);
    } finally {
      if (token === reqRef.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, perPage, debouncedSearch, typeFilter.join(','), yearFilter.join(','), groupFilter.join(',')]);

  const refreshAll = () => { yearsLoadedRef.current = false; groupsDueRef.current = true; fetchHolidays(); };

  useEffect(() => { fetchHolidays(); }, [fetchHolidays]);

  const groupName = (id: number | null | undefined) =>
    id ? (groups.find(g => g.id === id)?.name || '—') : '—';

  const inUseGroupIds = useMemo(
    () => new Set(groups.filter(g => (g.employees_count ?? 0) > 0).map(g => g.id)),
    [groups],
  );

  const applyFilter = (set: (v: string) => void) => (v: string) => { set(v); setPage(0); };

  const dark = useIsDark();
  const columns = useMemo<DataTableColumn<HolidayRow>[]>(() => [
    {
      header: 'Holiday ID',
      id: 'code',
      accessorFn: (r: HolidayRow) => r.code || `HOL-${r.id}`,

      sortingFn: (a, b, id) => String(a.getValue(id)).localeCompare(String(b.getValue(id)), undefined, { numeric: true, sensitivity: 'base' }),
      meta: { width: 138 },
      cell: info => <span className="rec-id-pill">{String(info.getValue() ?? '')}</span>,
    },
    {
      header: 'Holiday Name',
      accessorKey: 'name',
      sortingFn: ciSort,
      meta: { width: 250, wrap: true },
      cell: info => {
        const r = info.row.original;

        const clip = {
          maxWidth: '100%',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap' as const,
        };
        return (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
              <Tooltip label={r.name}>
                <div className="fw-bold fs-13" style={clip}>{r.name}</div>
              </Tooltip>
            </div>
          </>
        );
      },
    },
    {

      header: 'Description',
      accessorKey: 'description',
      sortingFn: ciSort,
      meta: { width: 260, wrap: true },
      cell: info => {
        const d = info.row.original.description;
        if (!d) return <span className="text-muted">—</span>;
        return (
          <Tooltip label={d}>
            <div
              className="text-muted"
              style={{ maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 12 }}
            >
              {d}
            </div>
          </Tooltip>
        );
      },
    },
    {
      header: 'Group',
      id: 'group',
      accessorFn: (r: HolidayRow) => (r.holiday_group_id ? (r.group?.name || groupName(r.holiday_group_id)) : ''),
      sortingFn: ciSort,
      meta: { width: 176, align: 'center' },
      cell: info => {
        const r = info.row.original;
        return r.holiday_group_id
          ? (
            <span className="rec-pill" style={{ background: 'rgba(56,189,248,0.16)', color: '#0284c7', maxWidth: '100%' }}>
              <TruncText text={r.group?.name || groupName(r.holiday_group_id) || ''} max={18} clip />
            </span>
          )
          : <span className="text-muted">Ungrouped</span>;
      },
    },
    {

      header: 'Date',
      accessorKey: 'date',
      meta: { width: 138, align: 'center' },
      cell: info => <span className="rec-date">{formatDate(info.row.original.date)}</span>,
    },
    {
      header: 'Day',
      id: 'day',
      accessorFn: (r: HolidayRow) => weekdayName(r.date),
      meta: { width: 113, align: 'center' },
      cell: info => <span className="text-muted">{weekdayName(info.row.original.date)}</span>,
    },
    {
      header: 'Type',
      accessorKey: 'type',
      sortingFn: ciSort,
      meta: { width: 151, align: 'center' },
      cell: info => {
        const t = info.row.original.type;
        const palette = dark ? TYPE_TONES_DARK : TYPE_TONES;
        const tone = palette[t] || palette.Public;
        return <span className="rec-pill" style={{ background: tone.bg, color: tone.fg, ['--pill-fg' as any]: tone.fg }}>{t}</span>;
      },
    },
    {
      header: () => <div className="text-center">Actions</div>,
      id: '__actions',
      enableSorting: false,
      meta: { width: 113, align: 'center' },
      cell: info => {
        const r = info.row.original;

        const delLocked = r.holiday_group_id != null && inUseGroupIds.has(r.holiday_group_id);
        return (
          <div className="rec-row-actions justify-content-center">
            <Tooltip label="Edit">
              <button type="button" className="hr-act hr-act--edit" aria-label="Edit"
                onClick={() => { setEditingRow(r); setCreateOpen(true); }}>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" /></svg>
              </button>
            </Tooltip>
            <Tooltip label={delLocked ? 'Group is assigned to employees — can’t delete' : 'Delete'}>
              <button type="button" className="hr-act" aria-label="Delete" aria-disabled={delLocked}
                onClick={() => { if (delLocked) return; handleDelete(r); }}
                style={delLocked ? { opacity: 0.4, cursor: 'not-allowed' } : undefined}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /><path d="M10 11v6M14 11v6" /><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" /></svg>
              </button>
            </Tooltip>
          </div>
        );
      },
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [inUseGroupIds, groups, dark]);

  /* Only a single picked group can pre-fill a new holiday's group; with
     several filtered at once there is no one answer. */
  const targetGroupId = groupFilter.length === 1 ? Number(groupFilter[0]) : null;

  const handleDelete = async (row: HolidayRow) => {
    const ok = await confirmDialog({
      title: 'Delete holiday?',
      message: <>Delete <strong>{row.name}</strong> ({formatDate(row.date)})? This cannot be undone.</>,
      tone: 'danger',
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      icon: 'delete-bin-line',
    });
    if (!ok) return;
    try {
      await api.delete(`/holidays/${row.id}`);
      toast.success('Deleted', `${row.name} removed.`);
      refreshAll();
    } catch (err: any) {
      const data = err?.response?.data;
      const msg = data?.errors?.holiday_group_id?.[0] || data?.message || 'Please try again.';
      toast.error('Could not delete', msg);
    }
  };

  const downloadTemplate = async () => {
    const XLSX = await import('xlsx');

    const sampleGroup = groups[0]?.name || 'Indian Employees';
    const sample = [
      { Name: 'Republic Day',           Date: '2026-01-26', Type: 'Public',   Recurring: 'Yes', Group: sampleGroup, Description: 'National holiday' },
      { Name: 'Holi',                   Date: '2026-03-04', Type: 'Regional',  Recurring: 'No',  Group: sampleGroup, Description: '' },
      { Name: 'Company Foundation Day', Date: '2026-08-12', Type: 'Company',   Recurring: 'Yes', Group: sampleGroup, Description: 'Office closed' },
    ];
    const ws = XLSX.utils.json_to_sheet(sample);
    ws['!cols'] = [{ wch: 26 }, { wch: 14 }, { wch: 14 }, { wch: 12 }, { wch: 22 }, { wch: 30 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Holidays');
    void saveXlsx(XLSX, wb, 'Holiday_Import_Template.xlsx');
    toast.success('Template downloaded', 'Fill in the Holidays sheet and import it.');
  };

  const handleFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (fileRef.current) fileRef.current.value = '';
    if (!file) return;

    setImporting(true);
    try {
      const buf = await file.arrayBuffer();
      const XLSX = await import('xlsx');
      const wb = XLSX.read(buf, { type: 'array' });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const json: any[] = XLSX.utils.sheet_to_json(sheet, { defval: '' });

      if (!json.length) {
        toast.error('Empty file', 'No rows found in the first sheet.');
        return;
      }

      const pick = (obj: any, keys: string[]) => {
        for (const k of Object.keys(obj)) {
          if (keys.includes(k.trim().toLowerCase())) return obj[k];
        }
        return '';
      };
      const rowsToSend = json.map(r => ({
        name: String(pick(r, ['name', 'holiday', 'holiday name', 'title']) || '').trim(),
        date: typeof pick(r, ['date', 'holiday date']) === 'number'
          ? pick(r, ['date', 'holiday date'])
          : String(pick(r, ['date', 'holiday date']) || '').trim(),
        type: String(pick(r, ['type', 'category']) || 'Public').trim(),
        is_recurring: /^(y|yes|true|1)$/i.test(String(pick(r, ['recurring', 'is_recurring', 'repeats']) || '').trim()),
        group: String(pick(r, ['group', 'holiday group', 'group name']) || '').trim(),
        description: String(pick(r, ['description', 'note', 'notes', 'remark', 'remarks']) || '').trim(),
      }));

      /* The list this page is showing rides along as `refresh`, so the import's
         own reply carries the refreshed page and the groups; re-reading both
         afterwards was two more requests before the new rows appeared. The
         active branch is added the way the API client adds it to every GET. */
      const { data } = await api.post('/holidays/import', {
        rows: rowsToSend,
        holiday_group_id: targetGroupId,
        refresh: {
          page: page + 1,
          per_page: perPage,
          ...(debouncedSearch ? { search: debouncedSearch } : {}),
          ...(typeFilter.length ? { type: typeFilter.join(',') } : {}),
          ...(yearFilter.length ? { year: yearFilter.join(',') } : {}),
          ...(groupFilter.length ? { holiday_group_id: groupFilter.join(',') } : {}),
          ...activeBranchParam(),
        },
      });
      const errCount = Array.isArray(data?.errors) ? data.errors.length : 0;
      if (errCount > 0) {
        const first = data.errors.slice(0, 3).map((x: any) => `Row ${x.row}: ${x.message}`).join('  •  ');
        toast.error(`Imported ${data.created}, ${errCount} row(s) skipped`, first);
      } else {
        toast.success('Import complete', data?.message || `${data?.created || 0} holiday(s) added.`);
      }
      const fresh = data?.holidays;
      if (fresh && Array.isArray(fresh.data) && Array.isArray(data?.groups)) {
        reqRef.current++;                       // nothing still in flight may overwrite this
        setRows(fresh.data);
        setTotal(Number(fresh.total ?? fresh.data.length) || 0);
        if (Array.isArray(fresh.years)) { setYears(fresh.years.map((y: any) => String(y))); yearsLoadedRef.current = true; }
        setGroups(data.groups);
        setLoading(false);
      } else {
        refreshAll();                           // an older server, or no access to the list
      }
    } catch (err: any) {
      toast.error('Import failed', err?.response?.data?.message || 'Could not read or upload the file.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <HolTealCtx.Provider value={teal}>
      <MasterFormStyles />
      <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" style={{ display: 'none' }} onChange={handleFilePicked} />
      <Row>
        <Col xs={12}>
          <div className="rec-page holiday-page">
            <style>{(teal ? tealize : (c: string) => c)(`

              .holiday-page .rec-list-frame{
                background: linear-gradient(180deg,#ffffff 0%, #fcfbff 100%);
                border: 1px solid #efeafd;
                border-radius: 18px;
                box-shadow: 0 12px 32px rgba(124,58,237,.08), 0 2px 6px rgba(17,24,39,.04);
                overflow: hidden;
              }
              .holiday-page .rec-req-filter-row{
                padding: 16px 16px 14px;
                border-bottom: 1px solid #f1ecfb;
                margin-bottom: 0;
                background: linear-gradient(180deg,#faf8ff, #ffffff);
              }
              .holiday-page .rec-list-scroll{ overflow-x: auto; }

              .holiday-page .rec-list-table tbody td{
                border-bottom: 1px solid #f4f0fc;
                vertical-align: middle;
              }
              .holiday-page .rec-list-table tbody tr{ transition: background .16s ease, box-shadow .16s ease; }
              .holiday-page .rec-list-table tbody tr:nth-child(even){ background: #fcfaff; }
              .holiday-page .rec-list-table tbody tr:hover{
                background: linear-gradient(90deg,#f6f1ff,#fbf9ff);
                box-shadow: inset 3px 0 0 #7c3aed;
              }

              .holiday-page .rec-id-pill{
                background: linear-gradient(135deg,#efe9fe,#e6ddfc);
                color: #6d28d9;
                border: 1px solid #ddd0f7;
                font-weight: 800;
                letter-spacing: .02em;
                border-radius: 8px;
                padding: 4px 10px;
                font-size: 11.5px;
              }

              .holiday-page .rec-act{ transition: transform .12s ease, background .15s ease; }
              .holiday-page .rec-act:hover{ transform: translateY(-1px); }

              @media (max-width: 992px){
                .holiday-page .rec-req-filter-row{ gap: 8px; }
                .holiday-page .hol-actions{ margin-left: 0 !important; width: 100%; justify-content: flex-start; flex-wrap: wrap; }
              }
              @media (max-width: 640px){
                .holiday-page .hol-filter{ flex: 1 1 calc(50% - 8px); }
                .holiday-page .hol-filter .hol-filter-sel{ min-width: 0 !important; width: 100%; flex: 1; }
              }

              [data-bs-theme="dark"] .holiday-page .rec-list-frame{
                background: linear-gradient(180deg, rgba(124,58,237,.07), rgba(124,58,237,.02));
                border-color: rgba(167,139,250,.18);
                box-shadow: 0 12px 32px rgba(0,0,0,.38);
              }
              [data-bs-theme="dark"] .holiday-page .rec-req-filter-row{
                background: linear-gradient(180deg, rgba(124,58,237,.06), transparent);
                border-bottom-color: rgba(167,139,250,.16);
              }

              [data-bs-theme="dark"] .holiday-page .rec-list-table tbody td{ border-bottom-color: rgba(255,255,255,.05); }
              [data-bs-theme="dark"] .holiday-page .rec-list-table tbody tr:nth-child(even){ background: rgba(255,255,255,.02); }
              [data-bs-theme="dark"] .holiday-page .rec-list-table tbody tr:hover{
                background: rgba(124,58,237,.13);
                box-shadow: inset 3px 0 0 #a78bfa;
              }
              [data-bs-theme="dark"] .holiday-page .rec-id-pill{
                background: rgba(124,58,237,.18);
                color: #c4b5fd;
                border-color: rgba(167,139,250,.28);
              }
            `)}</style>
            <div className="frm-cstrip hr-cstrip mb-3">
              <span className="frm-cstrip-accent" />
              <div className="frm-cstrip-left">
                <div className="frm-cstrip-icon"><i className="ri-calendar-event-line" /></div>
                <div className="min-w-0">
                  <div className="d-flex align-items-center gap-2 flex-wrap">
                    <span className="frm-cstrip-title">Holiday Calendar</span>
                  </div>
                  <div className="frm-cstrip-sub">
                    Create holiday groups (e.g. “Indian Employees”), add holidays to them, then assign a group to each employee
                  </div>
                </div>
              </div>
              {/* Page actions ride INSIDE the strip, as on Candidate Management
                  (#54). They were in the DataTable toolbar, which left that row
                  carrying filters and actions together and read as a different
                  component from every other HRMS page. Filters stay below. */}
              <div className="cand-actions d-flex align-items-center gap-2 flex-wrap flex-shrink-0">
                <Tooltip label="Download Excel template">
                  <button type="button" className="cand-pill-btn cand-pill-btn--blue" onClick={downloadTemplate}>
                    <i className="ri-download-2-line" />Template
                  </button>
                </Tooltip>
                <Tooltip label="Import holidays from a filled-in Excel template — download the template first if you have not">
                  <button type="button" className="cand-pill-btn cand-pill-btn--green" onClick={() => fileRef.current?.click()} disabled={importing}>
                    <BusyLabel busy={importing} icon="ri-file-excel-2-line" busyText="Importing…">Import Excel</BusyLabel>
                  </button>
                </Tooltip>
                <Tooltip label="Create & manage holiday groups — add a group here first, then assign holidays to it">
                  <button type="button" className="cand-pill-btn cand-pill-btn--violet" onClick={() => setManageGroupsOpen(true)}>
                    <i className="ri-folder-add-line" />Groups
                  </button>
                </Tooltip>
                <Tooltip label="Add a single holiday to a group">
                  <button type="button" className="cand-pill-btn cand-pill-btn--primary" onClick={() => { setEditingRow(null); setCreateOpen(true); }}>
                    <i className="ri-add-line" />Add Holiday
                  </button>
                </Tooltip>
              </div>
            </div>

            <DataTable<HolidayRow>
              title="Holiday List"
              subtitle="Holidays in the selected groups and year"
              data={rows}
              columns={columns}
              serial
              accent={teal ? 'teal' : 'violet'}

              /* Fill to the footer with real rows, like Employees and Leave:
                 the page size becomes however many the height holds (QA #71),
                 floored at 10 so a short window shows 10 rows (card runs past
                 the fold, page scrolls) instead of collapsing to a few.
                 fillToFooter stretches the card to 8px above the footer instead
                 of stopping at the row count — the leftover gap the fitted
                 height left below it is gone; a near-full last row may sit just
                 under the footer, which is fine. */
              fitToViewport
              autoFitRows
              fillToFooter
              minAutoRows={10}
              minWidth={1395}
              loading={loading}
              serverPagination={{
                total,
                pageIndex: page,
                onPageChange: setPage,
                onPageSizeChange: setPerPage,
              }}
              searchValue={search}
              onSearchChange={setSearch}
              searchPlaceholder="Search holidays…"
              emptyMessage={
                <>
                  <i className="ri-calendar-2-line d-block mb-2" style={{ fontSize: 32, opacity: 0.4 }} />
                  {(search.trim() || typeFilter.length || yearFilter.length || groupFilter.length)
                    ? 'No holidays match your filters'
                    : 'No holidays yet — click Add Holiday or Import Excel to get started'}
                </>
              }
              activeFilterCount={activeFilterCount}
              onFilterClick={() => setFilterOpen(true)}
            />
          </div>
        </Col>
      </Row>

      <HolidayModal
        isOpen={createOpen}
        editing={editingRow}
        groups={groups}
        defaultGroupId={targetGroupId}
        onClose={() => { setCreateOpen(false); setEditingRow(null); }}
        onSaved={() => { setCreateOpen(false); setEditingRow(null); refreshAll(); }}
      />

      <ManageGroupsModal
        isOpen={manageGroupsOpen}
        groups={groups}
        onClose={() => setManageGroupsOpen(false)}
        onChanged={refreshAll}
      />

      <HolidayFilterModal
        open={filterOpen}
        onClose={() => setFilterOpen(false)}
        initial={{ group: groupFilter, type: typeFilter, year: yearFilter }}
        groupOptions={groups.map(g => ({ value: String(g.id), label: g.name }))}
        typeOptions={TYPE_OPTIONS.map(t => ({ value: t.value, label: t.label }))}
        yearOptions={years.map(y => ({ value: y, label: y }))}
        onApply={(f) => { setGroupFilter(f.group); setTypeFilter(f.type); setYearFilter(f.year); setPage(0); }}
      />
    </HolTealCtx.Provider>
  );
}

function HolidayModal({
  isOpen, editing, groups, defaultGroupId, onClose, onSaved,
}: {
  isOpen: boolean;
  editing: HolidayRow | null;
  groups: HolidayGroup[];
  defaultGroupId: number | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();

  const [name, setName] = useState('');
  const [date, setDate] = useState('');
  const [type, setType] = useState<HolidayType | ''>('');
  const [groupId, setGroupId] = useState('');

  const [isRecurring, setIsRecurring] = useState(false);
  const [description, setDescription] = useState('');

  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const minDateStr = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }, []);

  const groupOptions = useMemo(
    () => groups
      .filter(g => g.status === 'Active' || String(g.id) === groupId)
      .map(g => ({ value: String(g.id), label: g.name })),
    [groups, groupId],
  );

  useEffect(() => {
    if (!isOpen) return;
    setErrors({});
    setSaving(false);
    if (editing) {
      setName(editing.name || '');
      setDate((editing.date || '').slice(0, 10));
      setType(editing.type || '');
      setGroupId(editing.holiday_group_id ? String(editing.holiday_group_id) : '');
      setIsRecurring(!!editing.is_recurring);
      setDescription(editing.description || '');
    } else {
      setName(''); setDate(''); setType('');
      setGroupId(defaultGroupId ? String(defaultGroupId) : '');
      setIsRecurring(false); setDescription('');
    }
  }, [isOpen, editing?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSubmit = async () => {
    const local: Record<string, string> = {};
    if (!name.trim()) local.name = 'Holiday name is required';

    else if (!/^(?=.*\p{L})[\p{L}\p{N} .'\-]+$/u.test(name.trim()))
      local.name = 'Holiday name must include at least one letter — numbers alone are not a valid name';
    if (!groupId) local.group = 'Holiday group is required';
    if (!type) local.type = 'Type is required';
    if (!date) local.date = 'Date is required';
    if (Object.keys(local).length) { setErrors(local); return; }

    setSaving(true);
    try {
      const payload = {
        name: name.trim(), date, type,
        holiday_group_id: groupId ? Number(groupId) : null,
        is_recurring: isRecurring,
        description: description.trim() || null,
      };
      if (editing) {
        await api.put(`/holidays/${editing.id}`, payload);
        toast.success('Holiday updated', `${name.trim()} saved.`);
      } else {
        await api.post('/holidays', payload);
        toast.success('Holiday added', `${name.trim()} saved.`);
      }
      /* Not just the group list: the Employee form hides groups with no days
         in them, so adding the FIRST holiday to a group is what makes that
         group selectable there. */
      bustAllMasterBundles();
      onSaved();
    } catch (err: any) {
      if (err?.response?.status === 422 && err?.response?.data?.errors) {
        const serverErrs = err.response.data.errors as Record<string, string | string[]>;
        const mapped: Record<string, string> = {};
        for (const k of Object.keys(serverErrs)) {
          const v = serverErrs[k];
          mapped[k] = Array.isArray(v) ? String(v[0]) : String(v);
        }
        setErrors(mapped);
        toast.error('Validation failed', 'Please fix the highlighted fields.');
      } else {
        toast.error('Could not save', err?.response?.data?.message || 'Please try again.');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal isOpen={isOpen} toggle={onClose} centered size="lg" backdrop="static" keyboard={false}
      modalClassName="rec-form-modal master-modal hrms-modal" contentClassName="rec-form-content border-0">
      <ModalBody className="p-0" >
        <div className="rec-form-header" style={{ padding: '14px 22px 12px' }}>
          <div className="d-flex align-items-center justify-content-between gap-3">
            <div className="d-flex align-items-center gap-2">
              <span style={{ width: 38, height: 38, borderRadius: 10, background: 'rgba(255,255,255,0.18)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                <i className="ri-calendar-event-line" style={{ fontSize: 16, color: '#fff' }} />
              </span>
              <div>
                <h5 className="fw-bold mb-0" style={{ color: '#fff', fontSize: 17, lineHeight: 1.2 }}>{editing ? 'Edit Holiday' : 'Add Holiday'}</h5>
                <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.85)', marginTop: 1 }}>Manage a company holiday date</div>
              </div>
            </div>
            <button type="button" onClick={onClose} disabled={saving} aria-label="Close"
              className="rec-close-btn d-inline-flex align-items-center justify-content-center"
              style={{ opacity: saving ? 0.5 : 1, cursor: saving ? 'not-allowed' : 'pointer' }}>
              <i className="ri-close-line" />
            </button>
          </div>
        </div>

        {saving && <FullPageLoader label="Saving…" />}
        <div style={{ padding: '18px 20px', maxHeight: '70vh', overflowY: 'auto' }}>
          <Row className="g-3">
            <Col md={6}>
              <label className="rec-form-label">Holiday Name<span className="req">*</span></label>

              <input type="text" className={`rec-input${errors.name ? ' is-invalid' : ''}`} placeholder="e.g. Republic Day"
                value={name} onChange={e => setName(e.target.value.replace(/[^a-zA-Z0-9 .'\-]/g, ''))} maxLength={191}
                disabled={saving} />
              {errors.name && <div className="rec-error"><i className="ri-error-warning-line" />{errors.name}</div>}
            </Col>

            <Col md={6}>
              <label className="rec-form-label">
                Holiday Group<span className="req">*</span>
                <span className="text-muted" style={{ fontWeight: 400, fontSize: 10.5, marginLeft: 6, textTransform: 'none', letterSpacing: 0 }}>(The group decides which employees get this holiday.)</span>
              </label>
              <MasterSelect value={groupId} onChange={(v) => { setGroupId(v); setErrors(e => ({ ...e, group: '' })); }}
                options={groupOptions} invalid={!!errors.group} disabled={saving}
                placeholder={groupOptions.length ? 'Select group' : 'No active groups — create one via Groups'} />
              {errors.group && <div className="rec-error"><i className="ri-error-warning-line" />{errors.group}</div>}
            </Col>

            <Col md={6}>
              <label className="rec-form-label">Type<span className="req">*</span></label>
              <MasterSelect value={type} onChange={(v) => { setType(v as HolidayType); setErrors(e => ({ ...e, type: '' })); }}
                options={TYPE_OPTIONS} invalid={!!errors.type} disabled={saving} placeholder="Select type" />
              {errors.type && <div className="rec-error"><i className="ri-error-warning-line" />{errors.type}</div>}
            </Col>

            <Col md={6}>
              <label className="rec-form-label">Date<span className="req">*</span></label>
              <MasterDatePicker value={date} onChange={setDate} invalid={!!errors.date} minDate={minDateStr} disabled={saving} />
              {date && <div className="text-muted mt-1" style={{ fontSize: 11.5 }}>{weekdayName(date)}</div>}
              {errors.date && <div className="rec-error"><i className="ri-error-warning-line" />{errors.date}</div>}
            </Col>

            <Col md={12}>
              <label className="rec-form-label">Description</label>
              <textarea className="rec-input" rows={2} placeholder="Optional note shown to employees"
                value={description} onChange={e => setDescription(e.target.value)} maxLength={1000} style={{ resize: 'vertical' }}
                disabled={saving} />
            </Col>
          </Row>
        </div>

        <div style={{ padding: '16px 24px', borderTop: '1px solid var(--vz-border-color, #e5e7eb)', display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="rec-btn-primary" onClick={handleSubmit} disabled={saving}>
            <BusyLabel busy={saving} icon="ri-save-line">{editing ? 'Update Holiday' : 'Save Holiday'}</BusyLabel>
          </button>
        </div>
      </ModalBody>
    </Modal>
  );
}

function ManageGroupsModal({
  isOpen, groups, onClose, onChanged,
}: {
  isOpen: boolean;
  groups: HolidayGroup[];
  onClose: () => void;
  onChanged: () => void;
}) {
  const teal = useContext(HolTealCtx);
  const toast = useToast();
  const confirmDialog = useConfirm();
  const [editing, setEditing] = useState<HolidayGroup | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [status, setStatus] = useState('Active');
  const [saving, setSaving] = useState(false);
  const [nameErr, setNameErr] = useState('');

  const [formOpen, setFormOpen] = useState(false);


  useEffect(() => {
    if (!isOpen) { setEditing(null); setName(''); setDescription(''); setStatus('Active'); setNameErr(''); setFormOpen(false); }
  }, [isOpen]);

  const startEdit = (g: HolidayGroup) => {
    setEditing(g); setName(g.name); setDescription(g.description || ''); setStatus(g.status || 'Active'); setNameErr('');
    setFormOpen(true);
  };
  const resetForm = () => { setEditing(null); setName(''); setDescription(''); setStatus('Active'); setNameErr(''); };
  const openAdd = () => { resetForm(); setFormOpen(true); };
  const closeForm = () => { resetForm(); setFormOpen(false); };

  const save = async () => {
    if (!name.trim()) { setNameErr('Group name is required'); return; }

    if (!/^(?=.*\p{L})[\p{L}\p{N} \-]+$/u.test(name.trim())) {
      setNameErr('Group name must include at least one letter — numbers alone are not a valid name');
      return;
    }
    setSaving(true);
    try {
      const payload = { name: name.trim(), description: description.trim() || null, status };
      if (editing) {
        await api.put(`/holiday-groups/${editing.id}`, payload);
        toast.success('Group updated', `${name.trim()} saved.`);
      } else {
        await api.post('/holiday-groups', payload);
        toast.success('Group created', `${name.trim()} added.`);
      }
      resetForm();
      setFormOpen(false);
      /* The Employee form's Holiday List dropdown reads a cached bundle; a
         group added here was invisible there until its TTL ran out. (QA #280) */
      bustAllMasterBundles();
      onChanged();
    } catch (err: any) {
      if (err?.response?.status === 422 && err?.response?.data?.errors?.name) {
        setNameErr(String(err.response.data.errors.name[0]));
      } else {
        toast.error('Could not save group', err?.response?.data?.message || 'Please try again.');
      }
    } finally {
      setSaving(false);
    }
  };

  const remove = async (g: HolidayGroup) => {
    const ok = await confirmDialog({
      title: 'Delete group?',
      message: <>Delete group <strong>{g.name}</strong>? Its holidays are kept but become ungrouped. A group that is still assigned to employees can’t be deleted — reassign them first.</>,
      tone: 'danger',
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      icon: 'delete-bin-line',
    });
    if (!ok) return;
    try {
      await api.delete(`/holiday-groups/${g.id}`);
      toast.success('Group deleted', `${g.name} removed.`);
      if (editing?.id === g.id) resetForm();
      onChanged();
    } catch (err: any) {
      const data = err?.response?.data;
      const msg = data?.errors?.group?.[0] || data?.message || 'Please try again.';
      toast.error('Could not delete', msg);
    }
  };

  /* The same column shape the page's own table uses, so the popup reads as
     one of the module's tables rather than a bespoke list. Sr No comes from
     <DataTable serial>, and the pager rides inside the card. (Holiday #125) */
  const groupColumns = useMemo<DataTableColumn<HolidayGroup>[]>(() => [
    {
      header: 'Code',
      id: 'code',
      accessorFn: (g: HolidayGroup) => g.code || `HGRP-${g.id}`,
      meta: { width: 120 },
      cell: info => <span className="rec-id-pill">{String(info.getValue() ?? '')}</span>,
    },
    {
      header: 'Group Name',
      accessorKey: 'name',
      sortingFn: ciSort,
      meta: { wrap: true },
      cell: info => {
        const g = info.row.original;
        /* Cut at a character budget rather than clamped to two lines: the
           clamp kept the text in the cell but let a long name take twice the
           height of every other row. (Holiday #5) */
        return <TruncText text={g.name} max={34} className="fw-bold fs-13 d-block" clip />;
      },
    },
    {
      /* Its own column rather than a second line under the name: the row was
         carrying two sizes of text in one cell while the space between Group
         Name and Holidays sat empty. */
      header: 'Description',
      accessorKey: 'description',
      sortingFn: ciSort,
      meta: { wrap: true },
      cell: info => {
        const d = info.row.original.description;
        return d
          ? <TruncText text={d} max={60} className="text-muted fs-13 d-block" clip />
          : <span className="text-muted">—</span>;
      },
    },
    {
      header: 'Holidays',
      id: 'holidays',
      accessorFn: (g: HolidayGroup) => g.holidays_count ?? 0,
      meta: { width: 100, align: 'center' },
      cell: info => <span className="fs-13">{String(info.getValue() ?? 0)}</span>,
    },
    {
      header: 'Actions',
      id: 'actions',
      enableSorting: false,
      meta: { width: 110, align: 'center' },
      cell: info => {
        const g = info.row.original;
        const inUse = (g.employees_count ?? 0) > 0;
        return (
          <div className="rec-row-actions justify-content-center">
            <Tooltip label="Edit"><button type="button" className="hr-act hr-act--edit" onClick={() => startEdit(g)}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" /></svg>
            </button></Tooltip>
            <Tooltip label={inUse ? `Assigned to ${g.employees_count} employee${g.employees_count === 1 ? '' : 's'} — reassign them first` : 'Delete'}>
              <button type="button" className="hr-act" aria-disabled={inUse}
                onClick={() => { if (inUse) return; remove(g); }}
                style={inUse ? { opacity: 0.4, cursor: 'not-allowed' } : undefined}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /><path d="M10 11v6M14 11v6" /><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" /></svg>
              </button>
            </Tooltip>
          </div>
        );
      },
    },
  ], [startEdit, remove]);

  return (
    <Modal isOpen={isOpen} toggle={onClose} centered size="lg" backdrop="static" keyboard={false}
      modalClassName="rec-form-modal master-modal hrms-modal" contentClassName="rec-form-content border-0">
      <ModalBody className="p-0" >
        <div className="rec-form-header" style={{ padding: '14px 22px 12px' }}>
          <div className="d-flex align-items-center justify-content-between gap-3">
            <div className="d-flex align-items-center gap-2">
              <span style={{ width: 38, height: 38, borderRadius: 10, background: 'rgba(255,255,255,0.18)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                <i className="ri-folder-settings-line" style={{ fontSize: 16, color: '#fff' }} />
              </span>
              <div>
                <h5 className="fw-bold mb-0" style={{ color: '#fff', fontSize: 17, lineHeight: 1.2 }}>Holiday Groups</h5>
                <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.85)', marginTop: 1 }}>Holiday lists you assign to employees</div>
              </div>
            </div>
            <div className="d-flex align-items-center gap-2">
              {/* Translucent white chip, like the × beside it — this was a
                  near-solid white fill (rgba(255,255,255,0.92)) with violet
                  text, which on the dark page read as a light slab pasted onto
                  the header rather than a control belonging to it. The header
                  is the same violet gradient in both themes, so one treatment
                  serves both. (CBC #4) */}
              <button
                type="button"
                onClick={openAdd}
                className="hol-grp-add-btn"
              >
                <i className="ri-add-line" style={{ fontSize: 14 }} /> Add Group
              </button>
              <button type="button" onClick={onClose} style={{ background: 'rgba(255,255,255,0.18)', border: 0, color: '#fff', borderRadius: 8, width: 32, height: 32 }}>
                <i className="ri-close-line" style={{ fontSize: 18 }} />
              </button>
            </div>
          </div>
        </div>

        <div style={{ padding: '16px 20px', maxHeight: '70vh', overflowY: 'auto' }}>

          <DataTable<HolidayGroup>
            data={groups}
            columns={groupColumns}
            /* The toolbar has no tabs, so without these the search floats alone
               on the right. Says what the ROWS are — the popup header above
               already says what the screen is for. */
            title="Groups"
            subtitle="Each one holds its own holiday list"
            serial={{ header: 'Sr No' }}
            accent={teal ? 'teal' : 'violet'}
            minWidth={620}
            emptyMessage="No groups yet — click “Add Group” to create one."
          />
        </div>

        <Modal isOpen={formOpen} toggle={closeForm} centered backdrop="static" keyboard={false}
          zIndex={1060} modalClassName="rec-form-modal master-modal hrms-modal" contentClassName="rec-form-content border-0"
          style={{ maxWidth: 540, width: '94vw' }}>
          <ModalBody className="p-0" >
            <div className="rec-form-header" style={{ padding: '14px 22px 12px' }}>
              <div className="d-flex align-items-center justify-content-between">
                <h5 className="fw-bold mb-0" style={{ color: '#fff', fontSize: 17 }}>{editing ? 'Edit Group' : 'Add Group'}</h5>
                <button type="button" onClick={closeForm} disabled={saving} aria-label="Close"
                  className="rec-close-btn d-inline-flex align-items-center justify-content-center"
                  style={{ opacity: saving ? 0.5 : 1, cursor: saving ? 'not-allowed' : 'pointer' }}>
                  <i className="ri-close-line" />
                </button>
              </div>
            </div>
            {saving && <FullPageLoader label="Saving…" />}
            <div style={{ padding: '18px 20px' }}>
              <Row className="g-3">
                <Col md={12}>
                  <label className="rec-form-label">Group Name<span className="req">*</span></label>
                  <input type="text" className={`rec-input${nameErr ? ' is-invalid' : ''}`} placeholder="e.g. Indian Employees"
                    value={name} onChange={e => { setName(e.target.value); setNameErr(''); }} maxLength={191} autoFocus
                    disabled={saving} />
                  {nameErr && <div className="rec-error"><i className="ri-error-warning-line" />{nameErr}</div>}
                </Col>
                <Col md={12}>
                  <label className="rec-form-label">Description</label>
                  <input type="text" className="rec-input" placeholder="Optional" value={description} onChange={e => setDescription(e.target.value)} maxLength={1000}
                    disabled={saving} />
                </Col>
              </Row>
            </div>
            <div style={{ padding: '16px 24px', borderTop: '1px solid var(--vz-border-color, #e5e7eb)', display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="rec-btn-ghost" onClick={closeForm} disabled={saving}>Cancel</button>
              <button type="button" className="rec-btn-primary" onClick={save} disabled={saving}>
                <BusyLabel busy={saving} icon={editing ? 'ri-save-line' : 'ri-add-line'}>{editing ? 'Update Group' : 'Save Group'}</BusyLabel>
              </button>
            </div>
          </ModalBody>
        </Modal>
      </ModalBody>
    </Modal>
  );
}

/* ── Filter popup ─────────────────────────────────────────────────────────
 * Same two-pane shell as Leave Management's Filter Leaves (left menu picks a
 * facet, right pane lists its options), on the shared LFM_CSS sheet. Facets:
 * Group / Type / Year, each single-select, where "no selection" means All.
 * Commits a draft on Apply so the list reloads once, not once per select. */
type HolidayFacetKey = 'group' | 'type' | 'year';
/* `group` is a list — that facet allows several groups at once (QA 8);
   type and year stay single-select. */
export type HolidayFilterValues = { group: string[]; type: string[]; year: string[] };

const HOLIDAY_FACET_ICONS: Record<HolidayFacetKey, ReactNode> = {
  group: (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" />
    </svg>
  ),
  type: (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="18" height="18" rx="3" /><polyline points="8 12 11 15 16 9" />
    </svg>
  ),
  year: (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="17" rx="2.5" /><line x1="3" y1="9" x2="21" y2="9" />
      <line x1="8" y1="2" x2="8" y2="6" /><line x1="16" y1="2" x2="16" y2="6" />
    </svg>
  ),
};

export function HolidayFilterModal({
  open, onClose, onApply, initial, groupOptions, typeOptions, yearOptions,
}: {
  open: boolean;
  onClose: () => void;
  onApply: (f: HolidayFilterValues) => void;
  initial: HolidayFilterValues;
  groupOptions: { value: string; label: string }[];
  typeOptions: { value: string; label: string }[];
  yearOptions: { value: string; label: string }[];
}) {
  const teal = useContext(HolTealCtx);
  const [active, setActive] = useState<HolidayFacetKey>('group');
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState<HolidayFilterValues>(initial);

  useEffect(() => {
    if (open) { setDraft(initial); setActive('group'); setSearch(''); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initial]);

  // Scroll lock on both <html> and <body> while open.
  useEffect(() => {
    if (!open) return;
    const b = document.body.style.overflow;
    const h = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    return () => { document.body.style.overflow = b; document.documentElement.style.overflow = h; };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [open, onClose]);

  if (!open) return null;

  const FACETS: { key: HolidayFacetKey; label: string }[] = [
    { key: 'group', label: 'Group' },
    { key: 'type',  label: 'Type' },
    { key: 'year',  label: 'Year' },
  ];
  const optsFor = (k: HolidayFacetKey) =>
    (k === 'group' ? groupOptions : k === 'type' ? typeOptions : yearOptions)
      // Drop any 'All' sentinel — an empty selection already means All.
      .filter(o => o.value !== 'All');

  // All three facets are multi-select now — an empty array means "All", so a
  // facet nobody touched counts 0 (no stray "1 selected" badge).
  const facetCount = (k: HolidayFacetKey) => draft[k].length;
  const selectedCount = FACETS.reduce((n, f) => n + facetCount(f.key), 0);
  const isChecked = (value: string) => draft[active].includes(value);
  // Re-clicking a chosen option removes it from the selection.
  const pick = (value: string) => setDraft(prev => ({
    ...prev,
    [active]: prev[active].includes(value)
      ? prev[active].filter(v => v !== value)
      : [...prev[active], value],
  }));

  const currentList = optsFor(active);
  const searched = search.trim()
    ? currentList.filter(o => o.label.toLowerCase().includes(search.toLowerCase()))
    : currentList;

  const onApplyClick = () => { onApply(draft); onClose(); };
  const onReset = () => {
    const cleared: HolidayFilterValues = { group: [], type: [], year: [] };
    setDraft(cleared);
    onApply(cleared);
  };

  return createPortal((
    <div className="lfm-backdrop lfm-purple">
      <style>{teal ? tealize(LFM_CSS) : LFM_CSS}</style>
      <div className="lfm-modal">
        <div className="lfm-head">
          <div className="lfm-head-left">
            <div className="lfm-head-ico">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="4" y1="6" x2="20" y2="6" /><line x1="6" y1="12" x2="18" y2="12" /><line x1="9" y1="18" x2="15" y2="18" />
              </svg>
            </div>
            <div>
              <div className="lfm-head-title">Filter Holidays</div>
              <div className="lfm-head-sub">Select filters to narrow down results</div>
            </div>
          </div>
          {selectedCount > 0 && <span className="lfm-head-count">{selectedCount} selected</span>}
          <button className="lfm-close" onClick={onClose} aria-label="Close">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        <div className="lfm-body">
          <div className="lfm-left">
            <div className="lfm-left-label">FILTER BY</div>
            <div className="lfm-menu">
              {FACETS.map(f => {
                const count = facetCount(f.key);
                return (
                  <button
                    type="button"
                    key={f.key}
                    className={`lfm-menu-item ${active === f.key ? 'on' : ''}`}
                    onClick={() => { setActive(f.key); setSearch(''); }}
                  >
                    <span className="lfm-menu-ico">{HOLIDAY_FACET_ICONS[f.key]}</span>
                    <span className="lfm-menu-label">{f.label}</span>
                    {count > 0 && <span className="lfm-menu-count" aria-hidden="true">{count}</span>}
                  </button>
                );
              })}
            </div>
            <div className="lfm-left-foot">
              <button className="lfm-btn lfm-btn-primary" onClick={onApplyClick}>Apply Filter</button>
              <button className="lfm-btn-reset" onClick={onReset}>Reset All</button>
            </div>
          </div>

          <div className="lfm-right">
            <div className="lfm-search-wrap ui-search-abs">
              <svg className="lfm-search-ico" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
              <input
                className="lfm-search"
                autoComplete="off"
                placeholder={`Search ${FACETS.find(f => f.key === active)?.label.toLowerCase()}…`}
                value={search}
                onChange={e => setSearch(e.target.value)}
              />
              <SearchClear show={search} onClear={() => { setSearch(''); }} />
            </div>

            <div className="lfm-options">
              {searched.length === 0 ? (
                <div className="lfm-empty">No options available</div>
              ) : (
                searched.map(opt => {
                  const checked = isChecked(opt.value);
                  return (
                    <label key={opt.value} className={`lfm-card ${checked ? 'on' : ''}`}>
                      <input
                        type="checkbox"
                        name={`holiday-facet-${active}`}
                        checked={checked}
                        readOnly
                        onClick={() => pick(opt.value)}
                      />
                      <span className="lfm-check" aria-hidden="true">
                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
                          <polyline points="20 6 9 17 4 12" />
                        </svg>
                      </span>
                      <span className="lfm-card-label">
                        <span className="lfm-card-name">{opt.label}</span>
                      </span>
                    </label>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  ), document.body);
}
