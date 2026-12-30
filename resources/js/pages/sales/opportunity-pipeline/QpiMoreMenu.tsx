import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { MasterIcon } from '../../../components/master-kit';
import { sv } from '../core-masters/PartyListKit';
import { VAULT_ICON } from '../../../components/evidence-vault/vaultIcons';
import { saveSignatureFile, signFileStem, type VaultSignFile } from '../../../components/evidence-vault/vaultSignActions';
import { saveBlob } from '../../../utils/downloadFile';
import { type AnchorRect, QPI_ICO, type MenuExtra } from './qpiConfig';
import { fetchSalesPdf, openPdf, type SalesDocKind } from './salesDocActions';

async function openSalesPdf(
  kind: SalesDocKind,
  payload: Record<string, unknown>,
  withSignature: boolean,
  mode: 'view' | 'download',
  preOpenedWindow: Window | null,
): Promise<void> {
  const blob = await fetchSalesPdf(kind, payload.id, withSignature);
  if (mode === 'view') { openPdf(blob, preOpenedWindow); return; }
  const code = (payload.piNo as string | undefined) ?? ((payload.id as number | undefined)?.toString() ?? 'document');
  const label = kind === 'quotation' ? 'Quotation' : 'PI';
  saveBlob(blob, `${label}-${code.replace(/[^A-Za-z0-9_-]/g, '_')}-${withSignature ? 'signed' : 'unsigned'}.pdf`);
}

type MenuRow = { key: string; icon: ReactNode; label: string; sub: string; ok?: boolean; disabled?: boolean; title?: string; run: () => void };

export function MoreOptionsMenu({ rect, kind, payload, sigId, docCode, onClose, onError, onBusyChange, extra }: {
  rect: AnchorRect;
  kind: SalesDocKind;
  payload: Record<string, unknown>;
  sigId: number | null;
  docCode: string;
  onClose: () => void;
  onError: (msg: string) => void;
  onBusyChange?: (busy: boolean) => void;
  extra?: MenuExtra[];
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  useEffect(() => { onBusyChange?.(busy !== null); }, [busy, onBusyChange]);
  useEffect(() => () => { onBusyChange?.(false); }, [onBusyChange]);

  useLayoutEffect(() => {
    const place = () => {
      const menuW = menuRef.current?.offsetWidth ?? 340;
      const menuH = menuRef.current?.offsetHeight ?? 90;
      let top  = rect.bottom + 8;
      let left = rect.right - menuW;
      if (top + menuH > window.innerHeight - 12) top = Math.max(12, rect.top - 8 - menuH);
      if (left < 12) left = 12;
      if (left + menuW > window.innerWidth - 12) left = window.innerWidth - menuW - 12;
      setPos({ top, left });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [rect]);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Node;
      if (menuRef.current?.contains(t)) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    const onScroll = () => onClose();
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [onClose]);

  const run = (key: string, job: () => Promise<unknown>) => {
    setBusy(key);
    job()
      .then(() => onClose())
      .catch((err: any) => onError(err?.response?.data?.message || err?.message || 'Could not prepare the document'))
      .finally(() => setBusy(null));
  };
  const pdf = (key: string, mode: 'view' | 'download', withSignature: boolean) => () => {
    const win = mode === 'view' ? window.open('', '_blank') : null;
    run(key, () => openSalesPdf(kind, payload, withSignature, mode, win).catch((err) => { win?.close(); throw err; }));
  };
  const signed = sigId != null;
  const vaultFile = (key: string, file: VaultSignFile) => () => {
    if (sigId != null) run(key, () => saveSignatureFile(sigId, file, signFileStem(docCode)));
  };
  const eye = MasterIcon.eye(15);
  const dl = MasterIcon.download(15);
  const rows: (MenuRow | null)[] = kind === 'quotation' ? [
    { key: 'view', icon: eye, label: 'View Quotation', sub: 'Preview the document', run: pdf('view', 'view', false) },
    null,
    { key: 'dl', icon: dl, label: 'Download Quotation', sub: 'Save as PDF', run: pdf('dl', 'download', false) },
    ...(extra ?? []).flatMap((x): (MenuRow | null)[] => [null, { key: x.key, icon: x.icon, label: x.label, sub: x.sub, title: x.title, disabled: x.disabled, run: () => { onClose(); x.onClick(); } }]),
  ] : [
    { key: 'view-sig', icon: eye, ok: true, label: 'View With Signature', sub: 'Signed & stamped copy', run: pdf('view-sig', 'view', true) },
    { key: 'view', icon: eye, label: 'View Without Signature', sub: 'Unsigned copy', run: pdf('view', 'view', false) },
    null,
    { key: 'dl-sig', icon: dl, ok: true, label: 'Download With Signature', sub: 'PDF · signed & stamped', run: pdf('dl-sig', 'download', true) },
    { key: 'dl', icon: dl, label: 'Download Without Signature', sub: 'PDF · unsigned', run: pdf('dl', 'download', false) },
    null,
    { key: 'cert', icon: VAULT_ICON.award, ok: true, label: 'Download Certificate', sub: signed ? 'Certificate of completion' : 'Available once signed', disabled: !signed, run: vaultFile('cert', 'certificate') },
    { key: 'signed', icon: dl, ok: true, label: 'Download Signed PI', sub: signed ? 'e-signed copy with audit trail' : 'Available once signed', disabled: !signed, run: vaultFile('signed', 'signed') },
  ];

  return createPortal(
    <div ref={menuRef} className="qpi-moremenu" role="menu" style={pos ? { top: pos.top, left: pos.left } : { top: -9999, left: -9999 }}>
      <div className="qpi-moremenu-hd">
        {sv(QPI_ICO.quotation, 15)}
        <div><b>{kind === 'quotation' ? 'Quotation Document' : 'Proforma Invoice'}</b><small>{docCode}</small></div>
      </div>
      {rows.map((r, i) => (r ? (
        <button key={r.key} type="button" role="menuitem" className={r.ok ? 'qpi-moremenu-item is-ok' : 'qpi-moremenu-item'} title={r.title} disabled={busy !== null || r.disabled} onClick={r.run}>
          <span className="qpi-moremenu-ic">{busy === r.key ? <span className="qpi-moremenu-spinner" /> : r.icon}</span>
          <span className="qpi-moremenu-t"><b>{r.label}</b><small>{r.sub}</small></span>
        </button>
      ) : <div key={`sep-${i}`} className="qpi-moremenu-sep" />))}
    </div>,
    document.body
  );
}
