import Tooltip from '../../../components/ui/Tooltip';
import { MkPill, MkAction, type MkTone } from '../../../components/master-kit';
import { P, sv, isHighReg, parseDate, type PartyListRow, type PartyContact } from '../../sales/core-masters/PartyListKit';
import './clm-profile-table.css';

export type CpProg = { d: number; t: number };
export type CpCovKey = 'kyc' | 'dd' | 'tl' | 'td' | 'agr';
export const COV_WIDTH: Record<CpCovKey, number> = { kyc: 70, dd: 70, tl: 70, td: 74, agr: 78 };

export type CpContact = {
  name?: string | null; designation?: string | null; type?: string | null;
  phone?: string | null; email?: string | null; whatsapp?: string | null;
  city?: string | null; state?: string | null; pin?: string | null; country?: string | null;
};

export type CpSeg = { code?: string | null; name: string; regulatory_status?: string | null };

export type CpProfile = {
  created_at?: string | null; state?: string | null; pin?: string | null; state_code?: string | null; iso?: string | null;
  phone?: string | null; email?: string | null; whatsapp?: string | null;
  contacts?: CpContact[]; segs?: CpSeg[]; compliance_status?: string | null;
};

export type CpParty = CpProfile & {
  id: string; db_id?: number; name: string; seg: string[] | string; country: string;
  contact?: string | null; city?: string | null; type?: string | null;
  kyc: CpProg; dd: CpProg; tl: CpProg; td: CpProg; agr: CpProg; ship: number;
};

const done = (p: CpProg) => p.d >= p.t;
const clean = (v?: string | null) => {
  const s = String(v ?? '').trim();
  return s === '—' ? '' : s;
};
const segNames = (seg: string[] | string) => (Array.isArray(seg) ? seg : seg.split(',')).map((s) => s.trim()).filter(Boolean);
const isYes = (v?: string | null) => clean(v).toLowerCase() === 'yes';
const toContact = (c: CpContact): PartyContact => ({
  name: clean(c.name), desig: clean(c.designation), atype: clean(c.type),
  city: clean(c.city), state: clean(c.state), country: clean(c.country), zip: clean(c.pin),
  phone: clean(c.phone), email: clean(c.email), wa: isYes(c.whatsapp),
});

export function toPartyRow(p: CpParty, statusOf: (name?: string | null) => string | null): PartyListRow {
  const country = clean(p.country);
  const segs = p.segs?.length
    ? p.segs.map((g) => ({ name: g.name, code: clean(g.code), reg: g.regulatory_status ? (isHighReg(g.regulatory_status) ? 'hi' as const : 'lo' as const) : null }))
    : segNames(p.seg).map((name) => {
      const st = statusOf(name);
      return { name, code: '', reg: st === 'highly' ? 'hi' as const : st === 'less' ? 'lo' as const : null };
    });
  const status = clean(p.compliance_status);
  return {
    code: p.id, name: p.name || '—', category: clean(p.type), flag: '',
    intl: country.toLowerCase() !== 'india', created: parseDate(p.created_at),
    state: clean(p.state) || clean(p.city), country, iso: clean(p.iso), gst: clean(p.state_code), zip: clean(p.pin),
    contact: clean(p.contact), phone: clean(p.phone), email: clean(p.email), wa: isYes(p.whatsapp),
    contacts: (p.contacts ?? []).map(toContact).filter((c) => c.name),
    segs,
    compliant: status === 'Compliant' || status === 'Non Compliant' ? status : done(p.kyc) && done(p.dd) && done(p.tl) ? 'Compliant' : 'Non Compliant',
  };
}

type CovState = 'ok' | 'warn' | 'bad' | 'na';
const COV_TONE: Record<CovState, MkTone> = { ok: 'green', warn: 'amber', bad: 'red', na: 'grey' };

export function CovCell({ p }: { p: CpProg }) {
  const pct = p.t > 0 ? Math.round((p.d / p.t) * 100) : 0;
  const state: CovState = p.t === 0 ? 'na' : pct === 100 ? 'ok' : pct > 0 ? 'warn' : 'bad';
  return (
    <Tooltip label={`${p.d} of ${p.t} completed`}>
      <span className={`ccp-cov is-${state}`}>
        <MkPill tone={COV_TONE[state]}><span>{p.d}<small>/{p.t}</small></span></MkPill>
        <span className="ccp-cov__bar"><b style={{ width: `${pct}%` }} /></span>
        <span className="ccp-cov__pc">{pct}%</span>
      </span>
    </Tooltip>
  );
}

export function VaultAction({ tip, disabled, onClick }: { tip: string; disabled?: boolean; onClick: () => void }) {
  return (
    <Tooltip label={tip}>
      <span className="ccp-act">
        <MkAction showLabel icon={sv(P.shield, 13)} label="Evidence Vault" disabled={disabled} onClick={onClick} />
      </span>
    </Tooltip>
  );
}
