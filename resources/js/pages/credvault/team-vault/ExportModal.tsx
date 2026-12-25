import { useEffect, useMemo, useState } from 'react';
import { useToast } from '../../../contexts/ToastContext';
import { cvApi, CvApiError, type ExportSelection } from '../cvApi';
import { MasterChoice, MasterChoices, MasterField, MasterFieldNote, MasterInput, MasterPopupAction, MasterPopupButton, MasterPopupCard, MasterPopupNote } from '../../../components/master-kit';
import { Shimmer } from '../../../components/ui/Shimmer';
import { CvPopup, CvSwitch, errMsg, Svg } from '../shared';
import { TV_IC } from './tvShared';

/**
 * Team Vault · "Export Credentials" popup: exports what the table lists (its tab,
 * department and search), narrowed to the ticked categories (counts from
 * /exports/preview), as CSV, with or without notes and passwords. Readable passwords take
 * the risk acknowledgement and the account password; the server builds the
 * file and logs the export.
 */

const FOLDER = '<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>';
const SUM = '<path d="M9 11l3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>';
const FILE = '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6"/>';
const CSV = '<path d="M3 3h18v18H3zM3 9h18M3 15h18M9 3v18"/>';
const WARN = '<path d="M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4M12 17h.01"/>';

interface Group { group: string; count: number }

function ExportShimmer() {
  return (
    <>
      {[4, 2].map(n => (
        <MasterPopupCard key={n} icon={<Svg d={FILE} />} title={<Shimmer width={130} height={12} />} sub={<Shimmer width={200} height={9} />}>
          <div className="ex-cats">{Array.from({ length: n }, (_, i) => <Shimmer key={i} width={n === 2 ? '100%' : 88 + i * 12} height={n === 2 ? 56 : 34} radius={10} />)}</div>
        </MasterPopupCard>
      ))}
    </>
  );
}

export default function ExportModal({ selection, teamName, onClose, preview = false, loadPreview = cvApi.exportPreview }: {
  /** The table's tab and filters: the export holds exactly what the table lists. */
  selection: ExportSelection;
  /** The open department, for the subtitle. */
  teamName?: string;
  onClose: () => void;
  /** Design preview (dummy data): the popup works, Export downloads nothing. */
  preview?: boolean;
  /** Where the category counts come from (Team Vault passes its tvData). */
  loadPreview?: (sel: ExportSelection) => Promise<{ groups?: Group[] }>;
}) {
  const { tab, department_id, q } = selection;
  const toast = useToast();
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [cats, setCats] = useState<Record<string, boolean>>({});
  const fmt = 'csv';
  const notes = true;   // no longer a choice in the popup — notes are always exported
  const [pw, setPw] = useState(false);
  const [ack, setAck] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<CvApiError | null>(null);

  useEffect(() => {
    let on = true;
    loadPreview({ tab, department_id, q }).then(d => {
      if (!on) return;
      const g: Group[] = (d.groups ?? []).filter((x: Group) => x.count > 0);
      setGroups(g);
      setCats(Object.fromEntries(g.map(x => [x.group, true])));
    }).catch(e => { if (on) setLoadErr(errMsg(e)); });
    return () => { on = false; };
  // loadPreview is fixed for the popup's life.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, department_id, q]);

  const all = useMemo(() => (groups ?? []).reduce((a, g) => a + g.count, 0), [groups]);
  const sel = useMemo(() => (groups ?? []).reduce((a, g) => a + (cats[g.group] ? g.count : 0), 0), [groups, cats]);
  const allOn = (groups ?? []).every(g => cats[g.group]);
  // Readable passwords need the risk tick and, on live data, the account password (the server checks it).
  const ok = sel > 0 && (!pw || (ack && (preview || password.length > 0))) && !busy;

  const setAll = (on: boolean) => setCats(Object.fromEntries((groups ?? []).map(g => [g.group, on])));

  const run = async () => {
    if (!ok) return;
    if (preview) {
      toast.info('Design preview', `Team Vault is on dummy data - ${sel} credential${sel === 1 ? '' : 's'} would be exported as ${fmt.toUpperCase()}; nothing was downloaded.`);
      onClose();
      return;
    }
    setBusy(true); setErr(null);
    try {
      const f = await cvApi.exportRun({
        tab,
        ...(department_id ? { department_id } : {}),
        ...(q ? { q } : {}),
        groups: (groups ?? []).filter(g => cats[g.group]).map(g => g.group),
        format: fmt,
        include_notes: notes,
        include_passwords: pw,
        ...(pw ? { acknowledge: ack, account_password: password } : {}),
      });
      const n = Number(f.headers['x-credvault-count'] ?? sel);
      const withheld = Number(f.headers['x-credvault-withheld'] ?? 0);
      toast.success(`${n} credential${n === 1 ? '' : 's'} exported as ${fmt.toUpperCase()}`, f.name);
      if (pw && withheld > 0) {
        toast.info('Protected secrets withheld', `${withheld} protected credential${withheld === 1 ? '' : 's'} open only through an unlock, so the file shows a placeholder.`);
      }
      onClose();
    } catch (e) {
      const ce = e instanceof CvApiError ? e : new CvApiError(errMsg(e));
      setErr(ce);
      if (!Object.keys(ce.errors).length || ce.status !== 422) toast.error('Export failed', ce.message);
    } finally { setBusy(false); }
  };

  const fieldErr = (k: string) => err?.field(k);
  const otherErr = err && err.status === 422 ? (fieldErr('groups') || fieldErr('format') || fieldErr('tab')) : undefined;


  return (
    <CvPopup size="narrow" width={760} icon={TV_IC.download} title="Export Credentials" busy={busy} onClose={onClose} bodyClass="ex-box"
      sub={`Download ${tab === 'mine' ? 'your credentials' : `${teamName ? `${teamName} ` : ''}team credentials`}${q ? ` matching “${q}”` : ''} as a file.`}
      footerStart={<MasterPopupNote icon={<Svg icon="lock" size={12} />}>Every export is recorded in the audit log</MasterPopupNote>}
      footer={<>
        <MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>
        <MasterPopupButton primary busy={busy} disabled={!ok} onClick={run}>
          <Svg d={TV_IC.download} />{busy ? 'Exporting…' : !groups && !loadErr ? 'Loading…' : `Export ${sel} Credential${sel === 1 ? '' : 's'}`}
        </MasterPopupButton>
      </>}>
      {!groups && !loadErr ? <ExportShimmer /> : <>
        <MasterPopupCard icon={<Svg d={FOLDER} size={14} sw={2.1} />} title="What to export" sub="Choose the categories to include" actions={<>{groups && groups.length > 0 && (
          <MasterPopupAction onClick={() => setAll(!allOn)}>{allOn ? 'Clear all' : 'Select all'}</MasterPopupAction>
        )}</>}>
          {loadErr || !groups ? (
            <div className="ex-sum"><Svg d={WARN} size={14} sw={2.1} /><span>{loadErr}</span></div>
          ) : groups.length === 0 ? (
            <div className="ex-sum"><Svg d={SUM} size={14} sw={2.1} /><span>{q ? `No credentials match “${q}”.` : tab === 'mine' ? 'You have no credentials to export yet.' : 'There are no team credentials to export yet.'}</span></div>
          ) : (
            <>
              <div className="ex-cats">
                {groups.map(g => (
                  <button key={g.group} type="button" data-h40="skip" className={`ex-cat${cats[g.group] ? ' is-on' : ''}`}
                    onClick={() => setCats(c => ({ ...c, [g.group]: !c[g.group] }))}>
                    <span className="ex-cat__box"><Svg icon="check" size={10} sw={3.2} /></span><b>{g.group}</b><i>{g.count}</i>
                  </button>
                ))}
              </div>
              <div className="ex-sum"><Svg d={SUM} size={14} sw={2.1} /><span><b>{sel}</b> of {all} credentials selected</span></div>
              {otherErr && <span className="cv-ferr">{otherErr}</span>}
            </>
          )}
        </MasterPopupCard>

        <MasterPopupCard icon={<Svg d={FILE} size={14} sw={2.1} />} title={<>File format &amp; contents</>} sub="A CSV file · choose what each row contains">
          {/* CSV only (JSON removed on request); the one option spans the row. */}
          <div className="cv-ch1">
            <MasterChoices>
              <MasterChoice icon={<Svg d={CSV} />} tag=".csv" title="CSV" desc="Opens in Excel or Sheets" selected onSelect={() => { }} />
            </MasterChoices>
          </div>
          {/* "Include notes" removed on request: notes stay in the file (include_notes: true, as the
              old default), and Include passwords spans the row on its own. */}
          <CvSwitch on={pw} text="Include passwords" sub="Exported as plain, readable text" onChange={v => { setPw(v); setAck(false); setPassword(''); setErr(null); }} />
          {pw && (
            <>
              <div className="ex-warn">
                <span className="ex-warn__ico"><Svg d={WARN} size={15} sw={2.1} /></span>
                <div><b>Passwords will be readable by anyone with the file</b><span>Store it safely and delete it once you are done.{!preview && ' Protected credentials are written as a placeholder.'}</span></div>
              </div>
              <label className="dl-ack ex-ack">
                <input type="checkbox" checked={ack} onChange={e => setAck(e.target.checked)} />
                <span className="dl-ack__box"><Svg icon="check" size={11} sw={3.2} /></span>
                <span>I understand the risk and want to export passwords.</span>
              </label>
              {fieldErr('acknowledge') && <span className="cv-ferr">{fieldErr('acknowledge')}</span>}
              {!preview && (
                <MasterField label="Account password" required error={fieldErr('account_password')} className="ex-pw">
                        {/* The browser fills a saved login's username into the nearest text box before a password
                            field; without this hidden one it landed in the Team Details search (as in BackupModal). */}
                        <input type="text" name="username" autoComplete="username" tabIndex={-1} aria-hidden="true" className="ir-ac-trap" />
                  <MasterInput type="password" autoComplete="current-password" placeholder="Enter your login password to confirm" value={password}
                          onChange={e => setPassword(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') run(); }} />
                  {/* QA #11: say WHICH password. The placeholder vanishes as soon as the browser autofills. */}
                  <MasterFieldNote icon={<Svg icon="lock" />}>This is your login password, the one you sign in to the app with, not a vault or credential password.</MasterFieldNote>
                </MasterField>
              )}
            </>
          )}
        </MasterPopupCard>
      </>}
    </CvPopup>
  );
}
