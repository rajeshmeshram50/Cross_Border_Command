/**
 * Display label for a signing-workflow role.
 *
 * The CEO slot has always resolved to the BRANCH's admin — SignerResolver
 * tests for 'ceo' before 'client', so the document goes to the admin of the
 * branch the employee works in, and only falls back to the client admin when
 * that branch has none. Each branch here is its own company, so that is the
 * correct behaviour; the stored role string just never said so. It read
 * "Client (CEO)" on the template dropdown and under every signer in the
 * onboarding stepper, which told the reader the client signs. (QA #75, #173)
 *
 * The role is stored as a free string inside the signers JSON of every
 * template and every signature run, so the old value is still on disk in
 * tenants that have been running a while. Mapping it here fixes the display
 * everywhere at once and needs no migration — and SignerResolver matches on
 * 'ceo', so old and new strings resolve to the same person either way.
 */

/** What a CEO signer slot is called now. */
export const SIGNER_ROLE_CEO = 'Branch (CEO)';

/** Superseded spellings of the CEO slot, lowercased for comparison. */
const CEO_ALIASES = ['client (ceo)', 'ceo', 'client ceo'];

/** True when this stored role is the CEO slot, whatever it was called. */
export function isCeoSignerRole(role: string | null | undefined): boolean {
  return CEO_ALIASES.includes(String(role ?? '').trim().toLowerCase());
}

/** The label to show for a stored role. Non-CEO roles are returned unchanged. */
export function signerRoleLabel(role: string | null | undefined): string {
  const raw = String(role ?? '').trim();
  return isCeoSignerRole(raw) ? SIGNER_ROLE_CEO : raw;
}
