import { useEffect, useState, type ReactNode } from 'react';
import api from '../../../../../api';
import { MasterDetail, MasterDetails, MasterIcon, MasterPopup, MasterPopupButton, MkCodeChip, MkPill } from '../../../../../components/master-kit';
import { Shimmer } from '../../../../../components/ui/Shimmer';
import { useToast } from '../../../../../contexts/ToastContext';
import { formatDmy } from '../../../../../utils/formatDmy';

type RfqDetails = {
  id: number;
  procurement_date: string | null;
  status: string;
  created_at: string;
  lead?: { opp_code?: string | null; unique_query_id?: string | null; query_time?: string | null; created_at?: string | null } | null;
  assignee?: { name: string | null } | null;
  creator?: { name: string | null } | null;
  products?: unknown[];
  vendor_count?: number;
};

export const rfqCode = (id: number) => `PROC-${String(id).padStart(3, '0')}`;

export default function ProcurementDetailsModal({ procurementId, onClose }: { procurementId: number; onClose: () => void }) {
  const toast = useToast();
  const [details, setDetails] = useState<RfqDetails | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let live = true;
    api.get<{ data: RfqDetails }>(`/procurements/${procurementId}`)
      .then(({ data }) => { if (live) setDetails(data.data ?? null); })
      .catch(() => { if (live) toast.error('Load failed', 'Could not fetch the RFQ details'); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [procurementId, toast]);

  const d = details;
  const done = (d?.status ?? '').toLowerCase() === 'done';
  const rows: [string, ReactNode][] = [
    ['Opportunity ID', d && (d.lead?.opp_code ?? d.lead?.unique_query_id)],
    ['Opportunity Date', d && formatDmy(d.lead?.query_time ?? d.lead?.created_at)],
    ['RFQ ID', d && <MkCodeChip>{rfqCode(d.id)}</MkCodeChip>],
    ['RFQ Date', d && formatDmy(d.created_at)],
    ['RFQ TAT', d && formatDmy(d.procurement_date)],
    ['Created By', d?.creator?.name],
    ['Assigned To', d?.assignee?.name],
    ['RFQ Status', d && <MkPill tone={done ? 'green' : 'cyan'} dot>{done ? 'Completed' : 'In Progress'}</MkPill>],
    ['Product Count', d && String(d.products?.length ?? 0)],
    ['Supplier Count', d && String(d.vendor_count ?? 0)],
  ];

  return (
    <MasterPopup formHeader width={640} icon={MasterIcon.file(22, 2)} title={`RFQ Details · ${rfqCode(procurementId)}`} sub="Read-only view of this RFQ." onClose={onClose}
      footer={<MasterPopupButton onClick={onClose}>Close</MasterPopupButton>}>
      <MasterDetails>
        {rows.map(([label, value]) => (
          <MasterDetail key={label} label={label} empty="—">{loading ? <Shimmer width={140} height={12} radius={4} /> : value}</MasterDetail>
        ))}
      </MasterDetails>
    </MasterPopup>
  );
}
