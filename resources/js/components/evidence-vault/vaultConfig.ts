import type { VaultPartyKey } from '../../utils/vaultSignatureRows';

export type VaultParty = 'customer' | 'consignee' | 'supplier';

export interface VaultPartyConfig {
  party: VaultParty;
  noun: string;
  sigModel: 'Customer' | 'Consignee' | 'Vendor';
  tradeDocParty: VaultPartyKey;
  syncDealSignatures: boolean;
}

export const VAULT_PARTIES: Record<VaultParty, VaultPartyConfig> = {
  customer: { party: 'customer', noun: 'Customer', sigModel: 'Customer', tradeDocParty: 'buyer', syncDealSignatures: true },
  consignee: { party: 'consignee', noun: 'Consignee', sigModel: 'Consignee', tradeDocParty: 'consignee', syncDealSignatures: true },
  supplier: { party: 'supplier', noun: 'Supplier', sigModel: 'Vendor', tradeDocParty: 'supplier', syncDealSignatures: false },
};

export const vaultUrl = (party: VaultParty, ownerId: number) => `/segment-uploads/${party}/${ownerId}/vault`;

export const vaultUploadUrl = (party: VaultParty, ownerId: number) => `/segment-uploads/${party}/${ownerId}`;
