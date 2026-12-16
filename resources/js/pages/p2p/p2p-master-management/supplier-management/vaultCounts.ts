import type { VaultDoc } from './SupplierEvidenceVaultModal';

/* Supplier Evidence Vault counting rules (the server's vault_summary uses the same). Type-only import. */

/** A Standard document counts once a file is attached. */
export const isVaultDocUploaded = (d: VaultDoc) => !!(d.attachment_url || (d.attachment && d.attachment !== '—'));

/** A Case to Case document / agreement counts once it is signed (in the app or offline). */
export const isVaultDocSigned = (d: VaultDoc) => d.status === 'Signed' || (d.sig_state ?? '').toLowerCase() === 'completed';

/** Standard (KYC, DD, licences: uploaded) / Case to Case (deal documents and agreements: signed) tally. */
export type VaultTally = { done: number; total: number };
