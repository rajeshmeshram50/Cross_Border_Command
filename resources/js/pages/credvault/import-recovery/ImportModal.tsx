import { useRef, useState } from 'react';
import { useToast } from '../../../contexts/ToastContext';
import { cvApi } from '../cvApi';
import {
  MasterPopupAction, MasterPopupButton, MasterPopupCard, MasterPopupNote, MasterPersonLine, MasterDropzone, MasterFieldNote, MkRow, MkTag, MkPill,
} from '../../../components/master-kit';
import { CvPopup, Svg, errMsg } from '../shared';
import { IR_I } from './irShared';
import ImportCategoryModal from './ImportCategoryModal';
import ImportReviewModal from './ImportReviewModal';
import type { ImportReview } from './irReview';

const COLS = ['name', 'url', 'username', 'password', 'category', 'notes'];

export default function ImportModal({ onClose, onImported }: { onClose: () => void; onImported: (message: string) => void }) {
  const toast = useToast();
  const drop = useRef<HTMLButtonElement>(null);
  const [cat, setCat] = useState<{ file: File | null } | null>(null);
  const [review, setReview] = useState<ImportReview | null>(null);

  const sample = async (fmt: 'xlsx' | 'csv') => {
    try {
      await cvApi.importSample(fmt);
      toast.success('Sample file downloaded', 'Fill it in and upload it here');
    } catch (e) { toast.error('Could not download the sample', errMsg(e)); }
  };

  return (
    <>
      <CvPopup size="wide" icon={IR_I.up} title="Import data" onClose={onClose}
        sub="Bring credentials into My Vault in bulk from an Excel or CSV file."
        footerStart={<MasterPopupNote icon={<Svg d={IR_I.lock} size={12} />}>Nothing is saved until every row has been checked</MasterPopupNote>}
        footer={<MasterPopupButton onClick={onClose}>Close</MasterPopupButton>}>
        <MasterPersonLine card avatar="1" name="Download the sample file" sub="It already has the right columns and two example rows."
          end={([['xlsx', 'Excel', IR_I.sheet], ['csv', 'CSV', IR_I.file]] as const).map(([k, l, ic]) => (
            <MasterPopupAction key={k} soft title={`Download the ${l} sample`} onClick={() => sample(k)}><Svg d={ic} size={14} />{l}<Svg d={IR_I.down} size={12} /></MasterPopupAction>
          ))} />
        <MasterPersonLine card avatar="2" name="Fill in your credentials" sub="One credential per row. Keep the first row (column names) as it is; name and password are required."
          end={<MkRow>{COLS.map(c => <MkTag key={c}>{c}</MkTag>)}</MkRow>} />
        <MasterPersonLine card avatar="3" name="Upload & review" sub="Every row is checked for duplicates and weak passwords before anything is saved."
          end={<MkPill icon={<Svg d={IR_I.lock} />}>My Vault · Personal</MkPill>} />

        <MasterPopupCard icon={<Svg d={IR_I.up} />} title="Upload file" sub="Excel or CSV — up to 2,000 rows">
          <MasterDropzone title="Drag & drop your file here" sub="Or click to browse: Excel (.xlsx) or CSV (.csv). You pick its category next."
            onFiles={f => setCat({ file: f[0] ?? null })} menu={{ ref: drop, open: !!cat, onToggle: () => setCat({ file: null }) }} />
          <MasterFieldNote icon={<Svg d={IR_I.globe} />}>Moving from a browser or password manager? Upload its CSV export as it is — Chrome, Edge, Firefox, LastPass, 1Password, Bitwarden and KeePass are recognised automatically.</MasterFieldNote>
        </MasterPopupCard>
      </CvPopup>
      {cat && <ImportCategoryModal initialFile={cat.file} onClose={() => setCat(null)}
        onReviewed={r => { setCat(null); setReview(r); }} />}
      {review && <ImportReviewModal review={review} onBack={() => setReview(null)}
        onExpired={() => { setReview(null); setCat({ file: null }); }}
        onSaved={m => { setReview(null); onImported(m); }} />}
    </>
  );
}
