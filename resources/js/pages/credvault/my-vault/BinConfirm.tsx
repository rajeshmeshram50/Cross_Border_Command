import { useState } from 'react';
import { useToast } from '../../../contexts/ToastContext';
import { cvApi, type CredentialRow } from '../cvApi';
import { ConfirmModal, errMsg, useCvMeta } from '../shared';

export interface BinConfirmProps {
  row: Pick<CredentialRow, 'id' | 'code' | 'name' | 'type' | 'type_label' | 'url' | 'risk' | 'scope' | 'access' | 'active_shares'>;
  onClose: () => void;
  onDone: () => void;
}

const BIN = '<path d="M3 6h18M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>';
const PT_GONE = '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="18" y1="8" x2="23" y2="13"/><line x1="23" y1="8" x2="18" y2="13"/>';
const PT_RESTORE = '<polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/>';
const PT_CLOCK = '<circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/>';

export default function BinConfirm({ row, onClose, onDone }: BinConfirmProps) {
  const toast = useToast();
  const { meta, typeOf } = useCvMeta();
  const [busy, setBusy] = useState(false);
  const shared = row.access?.via === 'share';

  const go = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await cvApi.remove(row.id, row.risk === 'critical');
      toast.warning(r.message);
      onDone();
    } catch (e) {
      toast.error(shared ? 'Could not remove it' : 'Could not move it to the bin', errMsg(e));
      setBusy(false);
    }
  };

  const cred = { icon: typeOf(row.type)?.icon, name: row.name, code: row.code, meta: row.type_label + (row.url ? ` · ${row.url}` : ''), risk: row.risk };

  if (shared) {
    return (
      <ConfirmModal
        danger
        title="Remove from your vault?"
        sub="The original stays with its owner"
        icon={BIN}
        cred={cred}
        ackLabel="I understand and want to remove it."
        confirmLabel="Remove"
        confirmIcon={BIN}
        busy={busy}
        busyLabel="Removing…"
        onConfirm={go}
        onClose={onClose}
      />
    );
  }

  const critical = row.risk === 'critical';
  const days = (critical ? meta?.bin_days?.critical : meta?.bin_days?.normal) ?? meta?.policy.bin_days ?? 30;
  const until = new Date(Date.now() + days * 864e5).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  const sh = row.active_shares;

  return (
    <ConfirmModal
      danger
      title="Move to Recycle Bin"
      sub={`You can restore it any time within ${days} days`}
      icon={BIN}
      cred={cred}
      points={[
        {
          icon: PT_GONE,
          title: `Removed from ${critical ? 'Critical' : row.scope === 'team' ? 'Team' : 'My'} Vault`,
          text: sh ? `Access for ${sh} shared ${sh === 1 ? 'person' : 'people'} is paused` : 'It will no longer appear in any list',
        },
        { icon: PT_RESTORE, title: `Restorable for ${days} days`, text: critical
          ? 'From the Recycle Bin, by the Branch Admin only, with all its details'
          : 'From the Recycle Bin, with all its details' },
        { icon: PT_CLOCK, title: `Permanently deleted on ${until}`, text: 'Unless you restore it before then', amber: true },
      ]}
      ackLabel={<>Yes, move <b>{row.name}</b> to the recycle bin</>}
      confirmLabel="Move to Bin"
      confirmIcon={BIN}
      busy={busy}
      busyLabel="Moving to Bin…"
      onConfirm={go}
      onClose={onClose}
    />
  );
}
