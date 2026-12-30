import { useEffect, useState } from 'react';
import { useToast } from '../../../contexts/ToastContext';
import { Shimmer } from '../../../components/ui/Shimmer';
import { cvApi, CvApiError, type ImportType } from '../cvApi';
import {
  MasterField, MasterFieldNote, MasterPopupButton, MasterPopupNote, MasterFieldSkeleton, MasterPersonLine, MasterDropzone,
} from '../../../components/master-kit';
import { CvPopup, Svg, errMsg } from '../shared';
import CrdSelect from '../form/CrdSelect';
import { IR_I } from './irShared';
import { buildReview, type ImportReview } from './irReview';

const EXTS = ['xlsx', 'csv'];

export default function ImportCategoryModal({ initialFile, onClose, onReviewed }: {
  initialFile?: File | null; onClose: () => void; onReviewed: (review: ImportReview) => void;
}) {
  const toast = useToast();
  const [types, setTypes] = useState<ImportType[] | null>(null);
  const [maxRows, setMaxRows] = useState(2000);
  const [typesErr, setTypesErr] = useState('');
  const [type, setType] = useState('');
  const [file, setFile] = useState<File | null>(initialFile ?? null);
  const [fileErr, setFileErr] = useState('');
  const [busy, setBusy] = useState(false);
  const category = types?.find(c => c.key === type) ?? null;

  const loadTypes = () => {
    setTypesErr('');
    cvApi.importTypes()
      .then(r => { setTypes(r.data); setMaxRows(r.meta?.max_rows ?? 2000); })
      .catch(e => setTypesErr(errMsg(e)));
  };
  useEffect(loadTypes, []);

  const read = async (f: File, cat: ImportType | null = category) => {
    setFileErr('');
    if (!EXTS.includes((f.name.split('.').pop() ?? '').toLowerCase())) {
      setFileErr(`“${f.name}” is not a supported file. Use Excel (.xlsx) or CSV (.csv).`);
      return;
    }
    setFile(f);
    if (!cat) return;
    setBusy(true);
    try {
      const preview = await cvApi.importPreviewTyped(cat.key, f);
      onReviewed(buildReview(cat, preview));
    } catch (e) {
      setFileErr(e instanceof CvApiError ? (e.field('file') ?? e.field('type') ?? e.message) : errMsg(e));
      setBusy(false);
    }
  };

  const pick = (key: string) => {
    setType(key);
    const cat = types?.find(c => c.key === key) ?? null;
    if (file && cat && !busy) read(file, cat);
  };

  const sample = async (fmt: 'xlsx' | 'csv') => {
    if (!category) return;
    try {
      await cvApi.importSample(fmt, category.key);
      toast.success(`${category.label} sample downloaded`, 'Fill it in and upload it here');
    } catch (e) { toast.error('Could not download the sample', errMsg(e)); }
  };

  const locked = !category || busy;

  return (
    <CvPopup size="narrow" width={760} zIndex={1115} icon={IR_I.sheet} title="Import by category" busy={busy} onClose={onClose}
      sub="Pick the category of the credentials in your file, then upload its Excel or CSV sheet."
      footerStart={<MasterPopupNote icon={<Svg d={IR_I.lock} size={12} />}>Nothing is saved until you review the rows and press Save</MasterPopupNote>}
      footer={<MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>}>
      {!types && !typesErr ? (
        <div role="status" aria-label="Loading categories"><MasterFieldSkeleton height={42} /><Shimmer height={64} radius={14} /></div>
      ) : <>
        <MasterField label="Category" required>
          <CrdSelect id="ir-cat" value={type} disabled={busy || !types}
            placeholder={types ? 'Select the category you want to import' : typesErr ? 'Could not load the categories' : 'Loading categories…'}
            options={(types ?? []).map(c => ({ value: c.key, label: `${c.label} — ${c.group}` }))} onChange={pick} />
          {typesErr
            ? <MasterFieldNote tone="error">{typesErr} <MasterPopupButton onClick={loadTypes}>Retry</MasterPopupButton></MasterFieldNote>
            : <MasterFieldNote>The same {types?.length ?? 25} categories as the Add credential form. Every row in the file is checked as that category's form checks it.</MasterFieldNote>}
        </MasterField>

        {category && (
          <MasterPersonLine card avatar={<Svg d={IR_I.sheet} />} name={`Need the ${category.label} sheet?`} sub={`Download its sample: the “${category.sheet}” layout with two example rows.`}
            end={([['xlsx', 'Excel', IR_I.sheet], ['csv', 'CSV', IR_I.file]] as const).map(([k, l, ic]) => (
              <MasterPopupButton key={k} title={`Download the ${l} sample`} onClick={() => sample(k)}><Svg d={ic} />{l}</MasterPopupButton>
            ))} />
        )}

        <MasterDropzone accept={EXTS} multiple={false} disabled={locked} onFiles={f => read(f[0])}
          title={busy ? `Checking your ${category?.label ?? ''} sheet…` : category ? `Import the ${category.label} Excel or CSV file` : 'Select a category first'}
          sub={file && !busy ? file.name : category ? `Drag & drop it here, or click to browse · .xlsx or .csv, up to ${maxRows.toLocaleString('en-IN')} rows` : 'The upload opens once a category is picked'} />
        {fileErr && <div role="alert"><MasterFieldNote tone="error" icon={<Svg d={IR_I.warn} />}>{fileErr}</MasterFieldNote></div>}
      </>}
    </CvPopup>
  );
}
