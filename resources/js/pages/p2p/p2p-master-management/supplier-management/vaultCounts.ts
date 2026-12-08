import type { VaultDoc } from './SupplierEvidenceVaultModal';

/* How the Supplier Evidence Vault counts documents. The Supplier View reads the same tallies from the
   server (GET /vendors/{id}?include=vault_summary), counted by these rules. Type-only import: the
   vault's code is not pulled in. */

/** A Standard document counts once a file is attached. */
export const isVaultDocUploaded = (d: VaultDoc) => !!(d.attachment_url || (d.attachment && d.attachment !== '—'));

/** A Case to Case document / agreement counts once it is signed (in the app or offline). */
export const isVaultDocSigned = (d: VaultDoc) => d.status === 'Signed' || (d.sig_state ?? '').toLowerCase() === 'completed';

/** Standard (KYC, DD, licences: uploaded) / Case to Case (deal documents and agreements: signed) tally. */
export type VaultTally = { done: number; total: number };
