import { useEffect, useMemo, useRef, useState } from 'react';
import { MasterIcon, MkClip } from '../master-kit';
import { useToast } from '../../contexts/ToastContext';
import HeaderFooterPanel, { DEFAULT_HEADER, DEFAULT_FOOTER, formatPageNumber, type HeaderConfig, type FooterConfig } from '../../pages/hrms/doc-templates/HeaderFooterPanel';
import { useCtcEditor, useCtcPageCount, CtcEditorContent, DEFAULT_MARGINS, type CtcMargins } from '../../pages/clm/operations/CtcRichEditor';
import ClmDocEditor, { type ClmDocChip } from '../../pages/clm/shared/doc-editor/ClmDocEditor';
import { DEFAULT_PAGE_SETUP, clmPageSize, type ClmPageSetup } from '../../pages/clm/shared/doc-editor/ClmDocChrome';
import ClmPlaceholderPanel from '../../pages/clm/shared/doc-editor/ClmPlaceholderPanel';
import ClmClausePicker from '../../pages/clm/shared/doc-editor/ClmClausePicker';
import { clmUploadedLogo } from '../../pages/clm/shared/doc-editor/clmHeaderLogo';
import { PH_FIELDS, placeholderAccess } from '../../pages/clm/shared/placeholder-catalog';
import { expandParty } from '../../pages/clm/document-masters/tradeDocParty';
import '../../pages/clm/document-masters/trade-doc-wizard.css';
import { VAULT_ICON } from './vaultIcons';

export type VaultDocParty = 'customer' | 'consignee';
export type VaultDocBody = { content: string; header?: HeaderConfig; footer?: FooterConfig };
export type VaultDocSource = { content: string; header: HeaderConfig; footer: FooterConfig; party?: string | null; code?: string | null };

type Props = {
  vault: string;
  title: string;
  code?: string;
  kind: 'Trade Documents' | 'Agreements';
  status: string;
  from: number;
  latest: boolean;
  savesAs: number;
  updatesDraft: boolean;
  source: VaultDocSource;
  parties?: VaultDocParty[];
  onCancel: (dirty: boolean) => void;
  onSave: (body: VaultDocBody | null) => void;
};

const PH_GROUP = { customer: 'Customer', consignee: 'Consignee', supplier: 'Supplier', standard: 'Standard' } as const;

export const vaultDocSource = (row: { code?: string | null; content?: string | null; header_config?: Partial<HeaderConfig> | null; footer_config?: Partial<FooterConfig> | null; party?: string | null } | undefined): VaultDocSource => ({
  content: String(row?.content ?? ''),
  header: clmUploadedLogo({ ...DEFAULT_HEADER, ...(row?.header_config || {}) } as HeaderConfig),
  footer: { ...DEFAULT_FOOTER, ...(row?.footer_config || {}) } as FooterConfig,
  party: row?.party ?? null,
  code: row?.code ?? null,
});

export default function VaultDocEditor(p: Props) {
  const toast = useToast();
  const [content, setContent] = useState(p.source.content);
  const [header, setHeader] = useState<HeaderConfig>(p.source.header);
  const [footer, setFooter] = useState<FooterConfig>(p.source.footer);
  const [margins, setMargins] = useState<CtcMargins>(DEFAULT_MARGINS);
  const [pageSetup, setPageSetup] = useState<ClmPageSetup>(DEFAULT_PAGE_SETUP);
  const [viewOnly, setViewOnly] = useState(false);
  const [hfRequest, setHfRequest] = useState<{ zone: 'header' | 'footer'; n: number }>();
  const [clauseOpen, setClauseOpen] = useState(false);
  const base = useRef<string | null>(null);
  const ed = useCtcEditor({ value: p.source.content, onChange: html => setContent(html) });
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);
  const editor = mounted && ed.editor && !ed.editor.isDestroyed ? ed.editor : null;
  const pageTotal = useCtcPageCount(editor);
  useEffect(() => { if (editor && base.current === null) base.current = editor.getHTML(); }, [editor]);
  const sendTo = p.parties?.join(',');
  const access = useMemo(() => placeholderAccess(sendTo
    ? sendTo.split(',').map(k => (k === 'consignee' ? 'Consignee' : 'Buyer'))
    : (p.source.party ?? 'Buyer').split(',').map(s => s.trim()).filter(Boolean).flatMap(expandParty)), [sendTo, p.source.party]);
  const agreement = p.kind === 'Agreements';
  const libUrl = agreement ? '/clm/agreement-library' : '/clm/trade-doc-library';

  const hfOf = (h: HeaderConfig, f: FooterConfig) => JSON.stringify([h, f]);
  const hfStart = useMemo(() => hfOf(p.source.header, p.source.footer), [p.source]);
  const body = (): VaultDocBody => {
    const html = editor?.getHTML() ?? content;
    return hfOf(header, footer) === hfStart ? { content: html } : { content: html, header, footer };
  };
  const dirty = () => (editor?.getHTML() ?? content) !== (base.current ?? p.source.content) || hfOf(header, footer) !== hfStart;
  const guard = (fn: () => void) => { if (viewOnly) toast.info('Switch to Editing mode first'); else fn(); };

  const chips: ClmDocChip[] = [
    { icon: VAULT_ICON.file, label: 'Document', value: p.title, sub: p.kind },
    { icon: VAULT_ICON.tag, label: 'Document No.', value: p.code || p.source.code || null },
    { icon: VAULT_ICON.history, label: 'Editing From', value: `v${p.from}`, sub: p.latest ? 'Latest version' : 'Older version' },
    { icon: VAULT_ICON.pen, label: 'Saves As', value: `v${p.savesAs}`, sub: p.updatesDraft ? 'Updates the version in review' : 'New version', accent: true },
    { icon: VAULT_ICON.flag, label: 'Status', value: p.status },
  ];

  return (
    <ClmDocEditor
      eyebrow={`${p.vault} Evidence Vault · ${p.status === 'Declined' ? 'Edit Declined Document' : 'Edit Document'}`}
      title={`Edit ${p.title}`}
      sub={[p.code || p.source.code, `v${p.from}`].filter(Boolean).join(' · ')}
      chips={chips}
      editor={editor}
      actions={{
        placeholders: () => [
          ...(['customer', 'consignee', 'supplier'] as const).filter(k => access[k]).map(k => ({ group: PH_GROUP[k], items: PH_FIELDS[k] })),
          { group: PH_GROUP.standard, items: PH_FIELDS.standard },
        ],
        onInsertToken: token => guard(() => ed.insertText(token)),
        onHeaderFooter: zone => { if (!viewOnly) setHfRequest(r => ({ zone, n: (r?.n ?? 0) + 1 })); },
        onRemoveHeaderFooter: zone => guard(() => {
          if (zone === 'header') setHeader(h => ({ ...h, show_title: false, show_logo: false }));
          else setFooter(f => ({ ...f, text: '', show_page_number: false }));
        }),
        onPageNumbers: () => guard(() => {
          setFooter(f => ({ ...f, show_page_number: true }));
          setHfRequest(r => ({ zone: 'footer', n: (r?.n ?? 0) + 1 }));
        }),
        onModeChange: setViewOnly,
        hf: () => ({
          logo: header.show_logo ? header.logo_url : null,
          logoH: header.logo_height,
          header: header.show_title ? [header.title, header.subtitle] : [],
          footer: [footer.text || ''],
          pageNumber: footer.show_page_number,
        }),
        page: { setup: pageSetup, margins, onChange: (st, m) => { setPageSetup(st); setMargins(m); } },
        printTitle: p.title,
        pageLabel: (n, total) => formatPageNumber(footer.page_number_format, n, total),
      }}
      paneIcon={MasterIcon.edit(22, 2)}
      paneActions={(
        <button type="button" className="cde-act" disabled={viewOnly} onMouseDown={e => e.preventDefault()} onClick={() => setClauseOpen(true)}>
          {VAULT_ICON.book}Clause Library
        </button>
      )}
      side={{
        icon: MasterIcon.tag(16),
        title: 'Document Placeholders',
        sub: 'Click a placeholder to insert it at the cursor',
        body: (
          <div className="evv-ph">
            <ClmPlaceholderPanel
              access={access}
              detailsLabel={agreement ? 'Agreement Basic Details' : 'Document Basic Details'}
              content={content}
              onInsertText={t => guard(() => ed.insertText(t))}
              onInsertHtml={h => guard(() => ed.insertHTML(h))}
              onReplaceHtml={html => guard(() => { ed.setHTML(html); setContent(html); })}
            />
          </div>
        ),
      }}
      ruler={{ margins, onChange: setMargins }}
      note={<>Saving makes <b>v{p.savesAs}</b> of <b><MkClip text={p.title} max={36} /></b> for review — only this send uses it, the library document is untouched.</>}
      blockKeys={clauseOpen}
      returnLabel={p.updatesDraft ? `Save changes to v${p.savesAs}` : `Save as v${p.savesAs}`}
      onCancel={() => p.onCancel(dirty())}
      onReturn={() => p.onSave(dirty() ? body() : null)}
      onSaveShortcut={() => { if (dirty()) p.onSave(body()); }}
    >
      <div className="clm-editor-split">
        <div className="tdw-editor-scroll">
          <HeaderFooterPanel
            header={header} setHeader={setHeader}
            footer={footer} setFooter={setFooter}
            uploadLogoEndpoint={`${libUrl}/upload-header-logo`}
            pageWidth={clmPageSize(pageSetup).w}
            pageMargins={{ left: margins.left, right: margins.right }}
            pageColor={pageSetup.bg}
            readOnly={viewOnly}
            onSave={viewOnly ? undefined : async () => { p.onSave(dirty() ? body() : null); return true; }}
            hfRequest={hfRequest}
            pageTotal={pageTotal}
            pageChrome
            pageScope
            minimizable
            skin="clm"
          >
            <div className="tdw-editor">
              {!editor && <div className="tdw-editor-wait"><span className="mk-spin" aria-hidden="true" /><span>Preparing editor…</span></div>}
              <CtcEditorContent editor={editor} pageView margins={margins} footerText={footer.text || ''} />
            </div>
          </HeaderFooterPanel>
        </div>
      </div>
      {clauseOpen && <ClmClausePicker docCode={p.code || p.source.code || undefined} docKind={agreement ? 'agreement' : 'trade document'} documentHtml={editor?.getHTML() ?? content} onClose={() => setClauseOpen(false)} onInsert={ed.insertHTML} />}
    </ClmDocEditor>
  );
}
