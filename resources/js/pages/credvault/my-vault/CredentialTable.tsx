import type { ReactNode } from 'react';
import { MasterListEmptyAction, MkActions, MkClip, MkCode, MkDash, MkId, MkSr, type MasterColumn } from '../../../components/master-kit';
import type { CredentialRow } from '../cvApi';
import {
  ActBtn, CategoryCell, CvEmpty, CvTable, DateCell, fmtDate, IC, NameCell, OwnerCell, RiskFlag, StrengthCell, TwofaCell, useCvMeta,
} from '../shared';

export interface CredentialTableProps {
  rows: CredentialRow[];
  startIndex: number;
  loading: boolean;
  emptyTitle: string;
  emptySub: string;
  onAdd?: () => void;
  onEdit?: (row: CredentialRow) => void;
  onShare?: (row: CredentialRow) => void;
  onView?: (row: CredentialRow) => void;
  onCopy?: (row: CredentialRow) => void;
  onDelete?: (row: CredentialRow) => void;
  actions?: (row: CredentialRow) => ReactNode;
  extra?: { header: string; cell: (row: CredentialRow) => ReactNode };
  critical?: boolean;
  secretLabels?: boolean;
}

const USER_SHOWN = 12;

export default function CredentialTable({ rows, startIndex, loading, emptyTitle, emptySub, onAdd, onEdit, onShare, onView, onCopy, onDelete, actions, extra, critical = false, secretLabels = false }: CredentialTableProps) {
  const { typeOf } = useCvMeta();
  const secLabel = (type: string) => {
    const t = typeOf(type);
    return t?.fields.find(f => f.key === t.sec)?.label ?? 'Password';
  };
  const columns: MasterColumn<CredentialRow>[] = [
    { key: 'sr', label: 'Sr. No', width: 56, render: (_r, i) => <MkSr n={startIndex + i + 1} /> },
    { key: 'code', label: 'Credential ID', width: 100, render: r => <MkCode code={critical ? r.critical_code ?? r.code : r.code} date={fmtDate(r.created_at)} /> },
    { key: 'name', label: 'Credential Name', width: 206, align: 'left', render: r => <NameCell row={r} typeIcon={typeOf(r.type)?.icon} /> },
    { key: 'category', label: 'Category', width: 130, render: r => <CategoryCell label={r.type_label} group={r.category_group} /> },
    { key: 'username', label: 'Username', width: 112, render: r => (r.username ? <MkId><MkClip text={r.username} max={USER_SHOWN} /></MkId> : <MkDash />) },
    { key: 'owner', label: 'Owner', width: 160, align: 'left', render: r => <OwnerCell row={r} /> },
    { key: 'risk', label: 'Risk', width: 96, render: r => <RiskFlag risk={r.risk} /> },
    { key: 'strength', label: 'Strength', width: 144, render: r => <StrengthCell row={r} /> },
    { key: 'twofa', label: '2FA', width: 96, render: r => <TwofaCell twofa={r.twofa} type={typeOf(r.type)} /> },
    { key: 'updated', label: 'Last Updated', width: 104, render: r => <DateCell iso={r.updated_at} /> },
    ...(extra ? [{ key: 'extra', label: extra.header, width: 156, render: extra.cell }] : []),
    {
      key: 'act', label: 'Action', width: actions ? 152 : onShare ? 240 : 198,
      render: r => (
        <MkActions>
          {actions ? actions(r) : (
            <>
              <ActBtn icon={IC.edit} title="Edit" tone="edit" disabled={!r.can?.edit} onClick={() => onEdit?.(r)} />
              {onShare && <ActBtn icon={IC.share} title="Share" disabled={!r.can?.share} onClick={() => onShare(r)} />}
              <ActBtn icon={IC.view} disabled={r.access === null}
                title={r.access === null ? 'Personal credential — only its owner, or someone they share it with, can open it' : 'View'}
                onClick={() => onView?.(r)} />
              <ActBtn icon={IC.copy} title={secretLabels ? `Copy ${secLabel(r.type)}` : 'Copy Password'} disabled={!r.can?.copy} onClick={() => onCopy?.(r)} />
              <ActBtn icon={IC.del} title={r.can?.remove ? 'Remove from your vault' : 'Move to Bin'} disabled={!(r.can?.delete || r.can?.remove)} onClick={() => onDelete?.(r)} />
            </>
          )}
        </MkActions>
      ),
    },
  ];

  return (
    <CvTable columns={columns} rows={rows} rowKey={r => r.id} loading={loading}
      empty={<CvEmpty title={emptyTitle} sub={emptySub} action={onAdd && <MasterListEmptyAction onClick={onAdd}>Add Credential</MasterListEmptyAction>} />} />
  );
}
