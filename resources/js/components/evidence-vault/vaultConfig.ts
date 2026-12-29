import type { VaultPartyKey } from '../../utils/vaultSignatureRows';
import { dmon, parseDate } from '../../pages/sales/core-masters/PartyListKit';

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

export const VAULT_POPUP_Z = 11500;

export const vaultPopupOpen = () => !!document.querySelector('.mk-pop-ov, .qpi-trk-overlay, .cfm-overlay');

export const vaultDay = (v?: string | null) => dmon(parseDate(v)) || undefined;

export const vaultUrl = (party: VaultParty, ownerId: number) => `/segment-uploads/${party}/${ownerId}/vault`;

export const vaultUploadUrl = (party: VaultParty, ownerId: number) => `/segment-uploads/${party}/${ownerId}`;
