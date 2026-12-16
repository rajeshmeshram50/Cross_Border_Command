/* Supplier wizard: the "previous stages" summary above Step 2 / 3 (what Step 1, then Step 2, captured). */
import { MasterPrevCell, MasterPrevGroup, MasterPrevStage, MasterPrevSummary } from '../../../../components/master-kit';
import { resolveFileUrl } from '../../../../utils/resolveFileUrl';
import type { BankRow, DueDiligenceRow, OwnerKycRow } from './SupplierKycTables';
import { fmtDMY } from './supplier-wizard-ui';

type Cell = {
  label: string;
  value: string;
  href?: string;
  suffix?: string;
  /** Columns the cell spans in the 4-column grid (4 = the whole row). */
  span?: 2 | 3 | 4;
};
type Group = { label: string; fields: Cell[] };
type Stage = { name: string; groups: Group[] };

/* Grid lines are 1px gaps, so a short row would leave a hole: the last cell stretches to the row end. */
const fillLastRow = (fields: Cell[]): Cell[] => {
  const out = fields.map(f => ({ ...f }));
  const widen = (f: Cell, by: number) => { f.span = Math.min(4, (f.span ?? 1) + by) as Cell['span']; };
  let col = 0;
  out.forEach((f, i) => {
    const w = f.span ?? 1;
    if (col > 0 && col + w > 4) { widen(out[i - 1], 4 - col); col = 0; }
    col = (col + w) % 4;
  });
  if (col > 0 && out.length) widen(out[out.length - 1], 4 - col);
  return out;
};
const dash = (v?: string | null) => v || '—';
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

export type SupplierStageSummaryProps = {
  step: number;
  open: boolean;
  onToggle: () => void;
  domestic: boolean;
  /** The supplier code, shown in Edit only. */
  editRef?: string;
  /** Step 1, as shown: labels already looked up from their options. */
  identity: {
    companyName: string; legalName: string; website: string; types: string; segments: string;
    category: string; riskLevel: string; behaviour: string; taxNumber: string;
  };
  address: { line: string; country: string; state: string; city: string; pinLabel: string; pin: string; mapLink: string };
  contacts: { names: string[]; name: string; designation: string; phone: string; email: string };
  mapping: { goods: boolean; service: boolean; productCount: number; productNames: string[]; services: string[] };
  /** Step 2: the first row of each table. */
  kyc: { bank?: BankRow; dd?: DueDiligenceRow; owner?: OwnerKycRow };
};

function identityStage(p: SupplierStageSummaryProps): Stage {
  const { identity: id, address: a, contacts: c, mapping: m } = p;
  const groups: Group[] = [
    {
      label: 'Basic Company Details', fields: [
        { label: 'Company Name', value: dash(id.companyName) },
        { label: 'Company Legal Name', value: dash(id.legalName) },
        { label: 'Company Website', value: dash(id.website) },
        { label: 'Supplier Type', value: dash(id.types) },
        { label: 'Supplier Segment', value: dash(id.segments) },
        { label: 'Supplier Category', value: dash(id.category) },
        { label: 'Risk Level', value: dash(id.riskLevel) },
        { label: 'Supplier Behaviour', value: dash(id.behaviour) },
        { label: p.domestic ? 'GST Number' : 'Tax Identification Number (TIN)', value: dash(id.taxNumber) },
        { label: 'Origin', value: p.domestic ? 'Domestic' : 'International' },
        ...(p.editRef !== undefined ? [{ label: 'Edit Reference', value: dash(p.editRef) }] : []),
      ],
    },
    {
      label: 'Supplier Address Details', fields: [
        { label: 'Registered Office Address', value: dash(a.line), span: 4 },
        { label: 'Country', value: dash(a.country) },
        { label: 'State', value: dash(a.state) },
        { label: 'City', value: dash(a.city) },
        { label: a.pinLabel, value: dash(a.pin) },
        { label: 'Google Location Link', value: dash(a.mapLink), href: a.mapLink || undefined, span: 3 },
      ],
    },
    {
      label: 'Contact Person Details', fields: [
        { label: 'Contact Persons', value: c.names.length ? `${c.names.length} added` : '—' },
        { label: 'Contact Person', value: c.name ? `${c.name}${c.designation ? ` · ${c.designation}` : ''}` : '—' },
        { label: 'Contact No', value: dash(c.phone) },
        { label: 'Email', value: dash(c.email) },
        { label: 'All Contact Persons', value: dash(c.names.join(', ')), span: 4 },
      ],
    },
  ];
  if (m.goods || m.service) {
    groups.push({
      label: 'Product & Service Mapping', fields: [
        ...(m.goods ? [{ label: 'Mapped Products', value: plural(m.productCount, 'product') }] : []),
        ...(m.service ? [{ label: 'Mapped Services', value: plural(m.services.length, 'service') }] : []),
        { label: 'Product / Service Names', value: dash([...m.productNames, ...m.services].join(', ')), span: 4 },
      ],
    });
  }
  return { name: 'Supplier Legal Identity', groups };
}

function kycStage({ kyc: { bank, dd, owner }, domestic }: SupplierStageSummaryProps): Stage | null {
  const groups: Group[] = [];
  if (bank) {
    groups.push({
      label: 'Bank Details', fields: [
        { label: 'Bank Name', value: dash(bank.bankName) },
        { label: 'Branch', value: dash(bank.branchName) },
        { label: 'Account Number', value: dash(bank.accountNumber) },
        { label: domestic ? 'IFSC Code' : 'SWIFT / BIC', value: dash(bank.ifsc) },
      ],
    });
  }
  if (dd) {
    const fileLabel = dd.fileName || (dd.existingPath ? dd.existingPath.split('/').pop() ?? '' : '');
    const href = dd.existingUrl || (dd.existingPath ? resolveFileUrl(dd.existingPath) : (dd.file ? URL.createObjectURL(dd.file) : ''));
    groups.push({
      label: 'Company Due Diligence', fields: [{
        label: dd.documentName || 'Document',
        value: dash(fileLabel),
        href: href || undefined,
        suffix: dd.expiry && dd.expiry !== 'N/A' ? `(Validity: ${dd.expiry})` : undefined,
      }],
    });
  }
  if (owner) {
    groups.push({
      label: 'Owner KYC', fields: [
        { label: 'Document Name', value: dash(owner.documentName) },
        { label: 'Issuing Authority', value: dash(owner.issuingAuthority) },
        { label: 'Document Number', value: dash(owner.documentNumber) },
        { label: 'Issue Date', value: fmtDMY(owner.issueDate) },
      ],
    });
  }
  return groups.length ? { name: 'Standard Documentation', groups } : null;
}

/** Step 1 from Step 2 on; Step 2 too from Step 3 on. Nothing on Step 1. */
export default function SupplierStageSummary(props: SupplierStageSummaryProps) {
  if (props.step <= 1) return null;
  const kyc = props.step > 2 ? kycStage(props) : null;
  const stages = [identityStage(props), ...(kyc ? [kyc] : [])];
  return (
    <MasterPrevSummary className="svw-prev" open={props.open} onToggle={props.onToggle} done={stages.length}>
      {stages.map((st, si) => (
        <MasterPrevStage key={st.name} num={si + 1} title={st.name}>
          {st.groups.map(g => (
            <MasterPrevGroup key={g.label} title={g.label}>
              {fillLastRow(g.fields).map((f, j) => (
                <MasterPrevCell key={`${f.label}-${j}`} label={f.label} value={f.value} href={f.href} suffix={f.suffix} span={f.span} />
              ))}
            </MasterPrevGroup>
          ))}
        </MasterPrevStage>
      ))}
    </MasterPrevSummary>
  );
}
