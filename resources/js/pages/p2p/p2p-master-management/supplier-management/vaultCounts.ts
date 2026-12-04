import type { VaultData, VaultDoc } from './SupplierEvidenceVaultModal';

/* How the Supplier Evidence Vault counts documents - shared by the vault and the Supplier View, so
   both always show the same numbers. Type-only import: the vault's code is not pulled in. */

/** A Standard document counts once a file is attached. */
export const isVaultDocUploaded = (d: VaultDoc) => !!(d.attachment_url || (d.attachment && d.attachment !== '—'));

/** A Case to Case document / agreement counts once it is signed (in the app or offline). */
export const isVaultDocSigned = (d: VaultDoc) => d.status === 'Signed' || (d.sig_state ?? '').toLowerCase() === 'completed';

export type VaultTally = { done: number; total: number };

/** Standard (KYC, DD, licences: uploaded) and Case to Case (every deal's documents and agreements: signed). */
export function vaultLegalCounts(vault: VaultData): { standard: VaultTally; caseToCase: VaultTally } {
  const standard = [...vault.company_dd, ...vault.owner_kyc, ...vault.trade_licenses];
  const deals = [...(vault.vendor_with_shipment ?? []), ...(vault.vendor_without_shipment ?? [])];
  const caseDocs = deals.flatMap(r => [...(r.docs ?? []), ...(r.agreements ?? [])]);
  return {
    standard: { done: standard.filter(isVaultDocUploaded).length, total: standard.length },
    caseToCase: { done: caseDocs.filter(isVaultDocSigned).length, total: caseDocs.length },
  };
}
