import { useEffect, useState, type DragEvent } from 'react';
import { useToast } from '../../../contexts/ToastContext';
import { cvApi, CvApiError, type ImportType } from '../cvApi';
import { MasterField, MasterFieldNote, MasterPopupButton, MasterPopupNote } from '../../../components/master-kit';
import { CvPopup, Svg, errMsg } from '../shared';
import CrdSelect from '../form/CrdSelect';
import { IR_I } from './irShared';
import { buildReview, type ImportReview } from './irReview';

const FMTS: [string, string, string][] = [['Excel', '.xlsx', IR_I.sheet], ['CSV', '.csv', IR_I.file]];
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
  const [over, setOver] = useState(false);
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

  const onDrop = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault(); setOver(false);
    const f = e.dataTransfer.files?.[0];
    if (f && !busy && category) read(f);
  };

  const locked = !category || busy;

  return (
    <CvPopup size="narrow" width={760} zIndex={1115} icon={IR_I.sheet} title="Import by category" busy={busy} onClose={onClose}
      sub="Pick the category of the credentials in your file, then upload its Excel or CSV sheet."
      footerStart={<MasterPopupNote icon={<Svg d={IR_I.lock} size={12} />}>Nothing is saved until you review the rows and press Save</MasterPopupNote>}
      footer={<MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>}>
      {!types && !typesErr ? (
        <div className="ir-cat-shim" role="status" aria-label="Loading categories">
          <i className="ir-cat-shim__lbl" />
          <i className="ir-cat-shim__sel" />
          <i className="ir-cat-shim__hint" />
          <i className="ir-cat-shim__drop" />
        </div>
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
          <div className="ir-cat-smp">
            <span>Need the {category.label} sheet? Download its sample — the “{category.sheet}” layout with two example rows:</span>
            <div className="ix-smp">
              {([['xlsx', 'Excel', IR_I.sheet], ['csv', 'CSV', IR_I.file]] as const).map(([k, l, ic]) => (
                <MasterPopupButton key={k} title={`Download the ${l} sample`} onClick={() => sample(k)}><Svg d={ic} />{l}</MasterPopupButton>
              ))}
            </div>
          </div>
        )}

        <label className={`ix-drop${busy ? ' is-busy' : ''}${over ? ' is-over' : ''}${!category ? ' is-off' : ''}`}
          onDragOver={e => { e.preventDefault(); if (category) setOver(true); }} onDragLeave={() => setOver(false)} onDrop={onDrop}>
          <input type="file" accept=".xlsx,.csv" disabled={locked}
            onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) read(f); }} />
          <span className="ix-drop__ico">{busy ? <span className="cp-spin" /> : <Svg d={IR_I.up} size={26} />}</span>
          <b>{busy ? `Checking your ${category?.label ?? ''} sheet…` : category ? `Import the ${category.label} Excel or CSV file` : 'Select a category first'}</b>
          <small>{category ? <>Drag &amp; drop it here, or <u>browse your computer</u> · up to {maxRows.toLocaleString('en-IN')} rows</> : 'The upload opens once a category is picked'}</small>
          {file && !busy && <span className="ir-cat-file"><Svg d={IR_I.file} size={11} />{file.name}</span>}
          <div className="ix-fmts">{FMTS.map(([l, x, ic]) => <span key={l}><Svg d={ic} size={11} />{l} <em>{x}</em></span>)}</div>
        </label>
        {fileErr && <div className="ir-cat-err ir-cat-err--file" role="alert"><Svg d={IR_I.warn} size={13} /><span>{fileErr}</span></div>}
      </>}
    </CvPopup>
  );
}
