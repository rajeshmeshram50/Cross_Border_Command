import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import api from '../../api';
import { useToast } from '../../contexts/ToastContext';
import { mergeTradeDocuments, overlayShipmentSigStatus, signatureRequestsToVaultDocs, syncDealSignatures, type SigReqRow } from '../../utils/vaultSignatureRows';
import { vaultUrl, type VaultPartyConfig } from './vaultConfig';
import { EMPTY_VAULT, type VaultData, type VaultDoc, type VaultShipmentDoc } from './vaultTypes';

const errorText = (e: unknown, fallback: string): string =>
  (e as { response?: { data?: { message?: string } } })?.response?.data?.message ?? fallback;

const dealDocs = (d: VaultData['shipment_agreements'][number]): VaultShipmentDoc[] => [
  ...(d.trade_docs_buyer ?? []), ...(d.trade_docs_consignee ?? []),
  ...(d.agreements_buyer ?? []), ...(d.agreements_consignee ?? []),
];

const isWaiting = (doc: VaultShipmentDoc): boolean => {
  const state = String(doc.sig_state ?? '').toLowerCase();
  return state ? state === 'inprogress' : String(doc.status ?? '').toLowerCase() === 'pending';
};

export function useVaultData({ config, ownerId, open, data, supplierType }: {
  config: VaultPartyConfig;
  ownerId: number | null | undefined;
  open: boolean;
  data?: VaultData | null;
  supplierType?: string | null;
}) {
  const toast = useToast();
  const { party, sigModel, tradeDocParty } = config;
  const [live, setLive] = useState<VaultData | null>(null);
  const [loading, setLoading] = useState(false);
  const [signatureRows, setSignatureRows] = useState<SigReqRow[]>([]);

  const fetchSignatures = useCallback((id: number) => api.get('/clm/signature-requests', {
    params: { party_id: id, model_name: sigModel, sync: 1 },
  }).then(r => (Array.isArray(r.data?.data) ? (r.data.data as SigReqRow[]) : [])), [sigModel]);

  const reload = useCallback(() => {
    if (!ownerId) return Promise.resolve();
    setLoading(true);
    return api.get(vaultUrl(party, ownerId))
      .then(r => { setLive((r.data?.data ?? null) as VaultData | null); })
      .catch(e => toast.error('Could not refresh the vault', errorText(e, 'Please reopen the vault.')))
      .finally(() => setLoading(false));
  }, [party, ownerId, toast]);

  const reloadSignatures = useCallback(() => {
    if (!ownerId) return Promise.resolve();
    return fetchSignatures(ownerId).then(setSignatureRows).catch(() => {});
  }, [ownerId, fetchSignatures]);

  const applyUpload = useCallback((vault: VaultData | null | undefined) => {
    if (vault) { setLive(vault); return Promise.resolve(); }
    return reload();
  }, [reload]);

  useEffect(() => {
    if (!open || !ownerId || data) { setLive(null); return; }
    let cancelled = false;
    setLoading(true);
    api.get(vaultUrl(party, ownerId))
      .then(r => { if (!cancelled) setLive((r.data?.data ?? null) as VaultData | null); })
      .catch(e => {
        if (cancelled) return;
        setLive(null);
        toast.error('Could not load the vault', errorText(e, 'Please close it and try again.'));
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [open, party, ownerId, data, toast]);

  useEffect(() => {
    if (!open || !ownerId) { setSignatureRows([]); return; }
    let cancelled = false;
    fetchSignatures(ownerId)
      .then(rows => { if (!cancelled) setSignatureRows(rows); })
      .catch(() => { if (!cancelled) setSignatureRows([]); });
    return () => { cancelled = true; };
  }, [open, ownerId, fetchSignatures]);

  const dealSyncKey = useRef('');
  useEffect(() => {
    const deals = live?.shipment_agreements ?? [];
    if (!config.syncDealSignatures || !open || !ownerId || deals.length === 0) return;
    const openIds: number[] = [];
    const leadIds: number[] = [];
    for (const deal of deals) {
      const waiting = dealDocs(deal)
        .filter(isWaiting)
        .map(doc => Number(doc.signature_request_id ?? doc.sig_req_id ?? 0))
        .filter(id => id > 0);
      if (waiting.length === 0) continue;
      leadIds.push(Number(deal.id));
      openIds.push(...waiting);
    }
    const key = `${ownerId}:${openIds.sort((a, b) => a - b).join(',')}`;
    if (openIds.length === 0 || dealSyncKey.current === key) return;
    dealSyncKey.current = key;
    let cancelled = false;
    void syncDealSignatures(
      leadId => api.get('/clm/signature-requests', { params: { lead_id: leadId, sync: 1 } })
        .then(r => (Array.isArray(r.data?.data) ? (r.data.data as SigReqRow[]) : [])),
      leadIds,
      openIds,
    ).then(({ rows, settled }) => {
      if (cancelled || rows.length === 0) return;
      setSignatureRows(cur => {
        const byId = new Map(cur.map(r => [Number(r.id), r]));
        rows.forEach(r => byId.set(Number(r.id), r));
        return Array.from(byId.values());
      });
      if (settled) void reload();
    });
    return () => { cancelled = true; };
  }, [config.syncDealSignatures, open, ownerId, live, reload]);

  const remind = useCallback(async (doc: VaultDoc) => {
    if (!doc.signature_request_id) return;
    try {
      await api.post(`/clm/signature-requests/${doc.signature_request_id}/remind`);
      toast.success('Reminder sent', 'The signer has been reminded to sign this document.');
      await reloadSignatures();
    } catch (e) {
      toast.error('Could not send reminder', errorText(e, 'The reminder could not be sent.'));
    }
  }, [reloadSignatures, toast]);

  const vault = useMemo<VaultData | null>(() => {
    if (!open) return null;
    const base = data ?? live ?? EMPTY_VAULT;
    const tradeDocs = mergeTradeDocuments(
      base.trade_documents,
      signatureRequestsToVaultDocs(signatureRows),
      tradeDocParty,
      supplierType,
    ) as unknown as VaultDoc[];
    return {
      ...base,
      trade_documents: tradeDocs,
      shipment_agreements: overlayShipmentSigStatus(base.shipment_agreements ?? [], signatureRows),
    };
  }, [open, data, live, signatureRows, tradeDocParty, supplierType]);

  return { vault, loading, signatureRows, reload, reloadSignatures, applyUpload, remind };
}
