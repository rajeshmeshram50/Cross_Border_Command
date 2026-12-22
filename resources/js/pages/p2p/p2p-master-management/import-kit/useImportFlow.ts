/* The bulk-import flow shared by every module (Product, Supplier, Customer / Consignee):
   download template → pick file → check rows → review → error report → import.
   The module supplies only what differs: its template download, its row check, its import call,
   its error report and the row counts; this hook owns the state, the locks and the messages.

   One action at a time: while a download, check, error report or import runs, the others wait.
   Remove file and Cancel stay usable during a check: they cancel it. */
import { useRef, useState } from 'react';
import { useToast } from '../../../../contexts/ToastContext';
import { saveBlob } from '../../../../utils/downloadFile';
import { importFileProblem, plural } from './ImportBulkPopup';

type Phase = 'idle' | 'checking' | 'checked' | 'importing';

/** Row counts of the checked file (null: nothing checked yet). */
export type ImportCounts = { total: number; valid: number; invalid: number } | null;

/** What a check or import step can tell the flow while it runs. */
export type ImportCheckContext = {
  /** False once a newer file was picked or the file was removed: drop this result. */
  isCurrent: () => boolean;
  /** The rows were read in the browser; the server dry run starts now (status text changes). */
  serverStage: () => void;
};

export function useImportFlow(o: {
  /** One row's noun, lower case ("product", "supplier", "customer"). */
  noun: string;
  counts: ImportCounts;
  /** Downloads the template; returns the success toast's text. Throws when it fails. */
  downloadTemplate: () => Promise<string>;
  /** Checks a picked file and stores its rows. Throw an Error with the message to show for a file problem. */
  check: (file: File, ctx: ImportCheckContext) => Promise<void>;
  /** Clears the module's checked rows (new file, Remove, scope change). */
  resetRows: () => void;
  /** Imports the file (skipInvalid: save the valid rows, skip the rest); returns the server's count and message.
      keepOpen: the popup stays open after the import, so rows the server refused can still be read and reported. */
  runImport: (file: File, skipInvalid: boolean) => Promise<{ imported?: number; message?: string; keepOpen?: boolean }>;
  /** A failed import: updates the module's rows; returns the toast message, or a file problem to show on the file. */
  importFailed: (e: unknown) => { message?: string; fileError?: string };
  /** Toast text after an import when the server sends no message. */
  importedNote: string;
  /** The error report file of the checked rows. */
  errorReport: () => { blob: Blob; name: string };
  onImported?: () => void;
  onClose: () => void;
}) {
  const toast = useToast();
  const [downloaded, setDownloaded] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [fileErr, setFileErr] = useState('');
  const [phase, setPhase] = useState<Phase>('idle');
  const [serverCheck, setServerCheck] = useState(false);
  const reqRef = useRef(0);

  const valid = o.counts?.valid ?? 0;
  const invalid = o.counts?.invalid ?? 0;
  const checking = phase === 'checking';
  const importing = phase === 'importing';
  const busy = checking || importing;
  /** Download, error report or import running: close, Cancel, Remove and the other actions wait. */
  const locked = downloading || reporting || importing;

  const reset = () => { reqRef.current++; setFileErr(''); setPhase('idle'); setServerCheck(false); o.resetRows(); };
  const clear = () => { reset(); setFile(null); };

  const download = async () => {
    if (locked || busy) return;
    setDownloading(true);
    try {
      toast.success('Template downloaded', await o.downloadTemplate());
      setDownloaded(true);
    } catch (e) {
      toast.error('Template not downloaded', (e as { userMessage?: string } | null)?.userMessage || 'Please try again.');
    } finally {
      setDownloading(false);
    }
  };

  const pick = (f: File) => {
    if (locked) return;
    reset();
    setFile(f);
    const problem = importFileProblem(f);
    if (problem) { setFileErr(problem); return; }
    const req = reqRef.current;
    const isCurrent = () => req === reqRef.current;
    setPhase('checking');
    o.check(f, { isCurrent, serverStage: () => { if (isCurrent()) setServerCheck(true); } })
      .then(() => { if (isCurrent()) setPhase('checked'); })
      .catch((e: unknown) => {
        if (!isCurrent()) return;
        o.resetRows();
        setFileErr(e instanceof Error && e.message ? e.message : 'The file could not be checked. Please try again.');
        setPhase('idle');
      })
      .finally(() => { if (isCurrent()) setServerCheck(false); });
  };

  const errorReport = async () => {
    if (!o.counts || locked || busy) return;
    setReporting(true);
    const started = Date.now();
    try {
      await new Promise(r => setTimeout(r, 0));   // let the spinner paint before the work starts
      const { blob, name } = o.errorReport();
      saveBlob(blob, name);
    } catch {
      toast.error('Error report not downloaded', 'Please try again.');
    } finally {
      const left = 500 - (Date.now() - started);   // keep the spinner visible briefly so the click is seen
      if (left > 0) await new Promise(r => setTimeout(r, left));
      setReporting(false);
    }
  };

  const importNow = async () => {
    if (!file || !valid || locked || busy || fileErr) return;
    setPhase('importing');
    try {
      const done = await o.runImport(file, invalid > 0);
      toast.success(`${plural(done.imported ?? valid, o.noun)} imported`, done.message ?? o.importedNote);
      o.onImported?.();
      if (done.keepOpen) { setPhase('checked'); return; }
      o.onClose();
    } catch (e) {
      const fail = o.importFailed(e);
      if (fail.fileError) { setFileErr(fail.fileError); setPhase('idle'); }
      else setPhase('checked');
      toast.error('Nothing imported', fail.fileError || fail.message || 'Please try again.');
    }
  };

  const checkText = serverCheck ? 'Checking with the server…' : 'Checking file…';
  const status = checking ? { cls: ' ibp-st--cur', txt: checkText }
    : importing ? { cls: ' ibp-st--cur', txt: 'Importing…' }
    : fileErr ? { cls: ' ibp-st--bad', txt: 'File not accepted' }
    : o.counts ? { cls: !valid ? ' ibp-st--bad' : invalid ? ' ibp-st--warn' : ' ibp-st--ok', txt: `${valid} ready${invalid ? ` · ${invalid} skipped` : ''}` }
    : { cls: '', txt: 'Awaiting file' };
  const fileLine = checking ? (serverCheck ? 'checking with the server…' : 'checking every row…')
    : fileErr || (o.counts ? `${plural(o.counts.total, `${o.noun} row`)} read` : '');

  return {
    downloaded,
    /** A file is picked: switching Domestic / International would drop it, so the scope waits while busy. */
    scopeLocked: locked || busy,
    /** Scope changed: its template and check differ, so Step 1 and Step 2 start again. */
    restart: () => { clear(); setDownloaded(false); },
    /** Spread into ImportBulkPopup. */
    popup: {
      onClose: o.onClose,
      locked,
      downloaded,
      downloading,
      onDownload: () => { void download(); },
      file,
      fileErr,
      busy,
      fileLine,
      status,
      checked: !!o.counts,
      valid,
      invalid,
      onPick: pick,
      onClear: clear,
      onErrorReport: () => { void errorReport(); },
      reporting,
      onImport: () => { void importNow(); },
      importing,
      importDisabled: !o.counts || !valid || busy || locked || !!fileErr,
    },
  };
}

/** A CSV file (with BOM, so Excel reads UTF-8) from rows of cells; quotes cells that need it. */
export function csvBlob(rows: unknown[][]): Blob {
  const q = (v: unknown) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return new Blob(['﻿' + rows.map(r => r.map(q).join(',')).join('\r\n')], { type: 'text/csv' });
}

/** Error report of checked rows: Row, every column as read, Errors (rows with errors only). */
export function importErrorCsv<R extends { line: number; v: Record<string, string>; issues: string[] }>(
  rows: R[], cols: { k: string; h: string }[],
): Blob {
  return csvBlob([
    ['Row', ...cols.map(c => c.h), 'Errors'],
    ...rows.filter(r => r.issues.length).map(r => [r.line, ...cols.map(c => r.v[c.k]), r.issues.join('; ')]),
  ]);
}
