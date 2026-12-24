/* Shared CTC types: contract version entries and counterparty signers. */

export type CtcVersion = { v: number; label: string; status: string; date: string; by: string };
export type CtcSigner = { name: string; email: string; role: string; contact: string; signed: boolean; signed_at: string | null; declined?: boolean; decline_reason?: string };
