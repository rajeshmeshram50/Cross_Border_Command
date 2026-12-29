import { useState } from 'react';
import { useToast } from '../../../contexts/ToastContext';
import { cvApi, CvApiError } from '../cvApi';
import {
  MasterPopupButton, MasterPopupNote, MasterPopupTableBox, MkClip, MkLine, MkPill, MkSr, MkTag, MkTwoLine, type MasterColumn,
} from '../../../components/master-kit';
import { CvEmpty, CvPopup, CvTable, CvTabsRow, StrengthCell, Svg, errMsg } from '../shared';
import { IR_I } from './irShared';
import type { ImportReview } from './irReview';

const STR_LEVEL: Record<string, number> = { Weak: 1, Fair: 2, Good: 3, Strong: 4 };

type Accepted = ImportReview['accepted'][number];
type Discarded = ImportReview['discarded'][number];
const LEAD: MasterColumn<{ row: number }>[] = [
  { key: 'sr', label: 'Sr. No', width: 64, render: (_r, i) => <MkSr n={i + 1} /> },
  { key: 'row', label: 'Sheet Row', width: 100, render: r => <MkTag>Row {r.row}</MkTag> },
];
const nameCol = <T extends { name?: string | null }>(width: number): MasterColumn<T> => ({
  key: 'name', label: 'Credential Name', width, align: 'left', render: r => (r.name ? <MkTwoLine title={<MkClip text={r.name} max={36} />} /> : <MkLine>Untitled</MkLine>),
});
const ACCEPTED: MasterColumn<Accepted>[] = [
  ...LEAD, nameCol(260),
  { key: 'str', label: 'Strength', width: 170, render: r => (r.strength
      ? <StrengthCell row={{ has_password: true, strength: r.strength, strength_level: STR_LEVEL[r.strength] ?? 1 }} />
      : <MkPill dot tone="grey" title="This category's main secret is not a password, so it has no strength">No password</MkPill>) },
  { key: 'check', label: 'Check', width: 320, render: r => (
      <div className="ir-flags">
        {r.weak && <MkPill dot tone="crimson">Weak password</MkPill>}
        {r.notes.map(n => <MkPill dot key={n} tone="amber" title={n}>{n}</MkPill>)}
        {!r.weak && !r.notes.length && <MkPill tone="green" icon={<Svg d={IR_I.tick} />}>Ready</MkPill>}
      </div>
    ) },
];
const DISCARDED: MasterColumn<Discarded>[] = [
  ...LEAD, nameCol(280),
  { key: 'why', label: 'Why it was discarded', width: 460, align: 'left',
    render: r => <ul className="ir-why">{r.reasons.map((x, k) => <li key={`${x.field}-${k}`}>{x.label ? <b>{x.label}:</b> : null} {x.message}</li>)}</ul> },
];

type Tab = 'accepted' | 'discarded';

export default function ImportReviewModal({ review, onBack, onExpired, onSaved }: {
  review: ImportReview; onBack: () => void;
  onExpired: () => void;
  onSaved: (message: string) => void;
}) {
  const toast = useToast();
  const [tab, setTab] = useState<Tab>('accepted');
  const [busy, setBusy] = useState(false);
  const { category, accepted, discarded } = review;
  const weak = accepted.filter(r => r.weak).length;

  const save = async () => {
    if (busy || !accepted.length) return;
    setBusy(true);
    try {
      const r = await cvApi.importRun({ token: review.token, rows: accepted.map(x => x.index), duplicates: 'skip' });
      onSaved(r.message);
    } catch (e) {
      setBusy(false);
      if (e instanceof CvApiError && e.status === 410) {
        toast.error('This review has expired', 'Upload the file again to import it.');
        onExpired();
        return;
      }
      toast.error('Could not import', errMsg(e));
    }
  };

  return (
    <CvPopup size="wide" icon={IR_I.check} title={`Review ${category.label} import`} busy={busy} onClose={onBack}
      sub={`${review.fileName}${review.sheet ? ` · “${review.sheet}” tab` : ''} · ${accepted.length + discarded.length} rows checked · accepted rows are saved to My Vault`}
      footerStart={<MasterPopupNote icon={<Svg d={IR_I.lock} size={12} />}>{accepted.length} will be saved · {discarded.length} discarded{weak ? ` · ${weak} with weak passwords` : ''}</MasterPopupNote>}
      footer={<>
        <MasterPopupButton onClick={onBack}>Back</MasterPopupButton>
        <MasterPopupButton primary busy={busy} disabled={!accepted.length} onClick={save}>{busy ? 'Saving…' : `Save ${accepted.length} Record${accepted.length === 1 ? '' : 's'}`}</MasterPopupButton>
      </>}>
      <CvTabsRow active={tab} onTab={k => setTab(k as Tab)} tabs={[
        { key: 'accepted', label: 'Accepted Records', icon: IR_I.check, count: accepted.length },
        { key: 'discarded', label: 'Discarded Records', icon: IR_I.warn, count: discarded.length },
      ]} />

      {review.ignoredColumns.length > 0 && (
        <div className="ix-note"><Svg d={IR_I.warn} size={13} />
          <span>Columns not in the {category.label} layout were ignored: {review.ignoredColumns.join(', ')}.</span>
          </div>
      )}

      <div className="ir-rev-list">
        <MasterPopupTableBox>
          {tab === 'accepted'
            ? <CvTable columns={ACCEPTED} rows={accepted} rowKey={r => r.row} loading={false} empty={<CvEmpty icon={IR_I.warn} title="No row can be imported" sub="See Discarded Records for the reasons." />} />
            : <CvTable columns={DISCARDED} rows={discarded} rowKey={r => r.row} loading={false} empty={<CvEmpty icon={IR_I.check} title="Every row was accepted" sub="Nothing was discarded." />} />}
        </MasterPopupTableBox>
        </div>
    </CvPopup>
  );
}
