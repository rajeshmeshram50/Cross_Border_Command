import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { useToast } from '../../../contexts/ToastContext';
import { cvApi, type PageMeta, type TransferRow } from '../cvApi';
import { MasterPanel } from '../../../components/master-kit';
import { CvPage, CvStrip, CvTabsRow, StripBtn, errMsg } from '../shared';
import BackupModal, { type BackupInfo } from './BackupModal';
import ImportModal from './ImportModal';
import { HistoryCard, IR_I } from './irShared';

type Tab = 'import' | 'backup';
interface Hist { rows: TransferRow[]; meta: PageMeta | null; loading: boolean; error: string; page: number; q: string }
const EMPTY: Hist = { rows: [], meta: null, loading: true, error: '', page: 1, q: '' };

export default function ImportRecovery() {
  const [params] = useSearchParams();
  const navKey = useLocation().key;
  const qTab = params.get('tab');
  const [tab, setTab] = useState<Tab>(() => (qTab === 'backup' ? 'backup' : 'import'));
  useEffect(() => { if (qTab === 'import' || qTab === 'backup') setTab(qTab); }, [qTab, navKey]);
  // The backup and import dialogs open on /meta: read it now (once per session, cached), so a click
  // on Download backup does not wait for it when this is the first CredVault page opened.
  useEffect(() => { cvApi.meta().catch(() => undefined); }, []);
  const [imp, setImp] = useState<Hist>(EMPTY);
  const [bk, setBk] = useState<Hist>(EMPTY);
  const [info, setInfo] = useState<BackupInfo | null>(null);
  const [importing, setImporting] = useState(false);
  // The search box waits for a typing pause itself.
  const [dq, setQ] = useState('');
  const [dqBk, setQBk] = useState('');
  const [backingUp, setBackingUp] = useState(false);
  const toast = useToast();
  const impSeq = useRef(0);
  const bkSeq = useRef(0);
  const impPer = useRef(10);
  const bkPer = useRef(10);
  const impQ = useRef('');
  const bkQ = useRef('');

  const loadImports = useCallback((page: number) => {
    const my = ++impSeq.current;
    setImp(h => ({ ...h, loading: true, page }));
    const term = impQ.current;
    cvApi.imports(page, impPer.current, term)
      .then(r => { if (my === impSeq.current) setImp({ rows: r.data, meta: r.meta, loading: false, error: '', page, q: term }); })
      .catch(e => { if (my === impSeq.current) setImp(h => ({ ...h, loading: false, error: errMsg(e) })); });
  }, []);
  const loadBackups = useCallback((page: number) => {
    const my = ++bkSeq.current;
    setBk(h => ({ ...h, loading: true, page }));
    const term = bkQ.current;
    cvApi.backups(false, page, bkPer.current, term)
      .then(r => {
        if (my !== bkSeq.current) return;
        setBk({ rows: r.data, meta: r.meta, loading: false, error: '', page, q: term });
        setInfo({ scopes: r.scopes ?? [], columns: r.columns ?? null, lock_note: r.lock_note ?? '' });
      })
      .catch(e => { if (my === bkSeq.current) setBk(h => ({ ...h, loading: false, error: errMsg(e) })); });
  }, []);

  useEffect(() => { impQ.current = dq; loadImports(1); }, [dq, loadImports]);
  useEffect(() => { bkQ.current = dqBk; loadBackups(1); }, [dqBk, loadBackups]);

  const saved = (message: string) => {
    setImporting(false);
    setTab('import');
    toast.success(message);
    loadImports(1);
  };

  const isImport = tab === 'import';

  return (
    <CvPage className="ir-page tv-page">
      <CvStrip icon={IR_I.db} title="Import & Recovery"
        sub="Bring credentials into My Vault in bulk, and download password-locked backups whenever you need them."
        brief={{
          sub: 'Moving credentials in from a file, and keeping a protected copy of them outside CredVault.',
          steps: [
            { icon: IR_I.down, title: 'Download the Sample', desc: 'Pick a category and get its Excel or CSV sheet with the right columns.' },
            { icon: IR_I.up, title: 'Upload & Review', desc: 'Every row is checked for missing values, duplicates and weak passwords before anything is saved.' },
            { icon: IR_I.lock, title: 'Back Up Safely', desc: 'Download a backup and lock the Excel file with a password of your own.' },
            { icon: IR_I.hist, title: 'Track the History', desc: 'See who imported or downloaded what, when, and whether it was protected.' },
          ],
        }} />

      <MasterPanel>
        <CvTabsRow active={tab} onTab={k => setTab(k as Tab)} tabs={[
          { key: 'import', label: 'Import Bulk Credentials', icon: IR_I.up, count: imp.meta?.total ?? null },
          { key: 'backup', label: 'Download Credentials Backup', icon: IR_I.down, count: bk.meta?.total ?? null },
        ]}
          search={isImport ? dq : dqBk} onSearch={isImport ? setQ : setQBk}
          placeholder={isImport ? 'Search by import ID, file, format or who imported...' : 'Search by backup ID, format, scope, status or who downloaded...'}
          after={isImport
            ? <StripBtn icon={IR_I.up} onClick={() => setImporting(true)}>Import data</StripBtn>
            : <StripBtn icon={IR_I.down} onClick={() => setBackingUp(true)}>Download backup</StripBtn>} />
        {isImport ? (
          <HistoryCard key="import" kind="import" rows={imp.rows} meta={imp.meta} searching={!!dq} shimmer={imp.loading && imp.q !== dq}
            loading={imp.loading} error={imp.error} onPage={loadImports}
            onPageSize={n => { impPer.current = n; loadImports(1); }} />
        ) : (
          <HistoryCard key="backup" kind="backup" rows={bk.rows} meta={bk.meta} searching={!!dqBk} shimmer={bk.loading && bk.q !== dqBk}
            loading={bk.loading} error={bk.error} onPage={loadBackups}
            onPageSize={n => { bkPer.current = n; loadBackups(1); }} />
        )}
      </MasterPanel>

      {importing && <ImportModal onClose={() => setImporting(false)} onImported={saved} />}
      {backingUp && <BackupModal info={info} infoError={info ? '' : bk.error} infoLoading={bk.loading}
        onRetry={() => loadBackups(1)} onDone={() => loadBackups(1)} onClose={() => setBackingUp(false)} />}
    </CvPage>
  );
}
