import { useEditor, EditorContent } from '@tiptap/react';
/* The full editor kit is SHARED with the CLM Case-to-Case editor rather than
   rebuilt here. CtcRichEditor already exports the extension list and the
   toolbar, so HR templates get tables, links, fonts, colours, highlight,
   find-and-replace, indents, legal numbering, line height, sub/superscript and
   the paste ceiling for free — and a fix to any of them lands on both screens
   at once instead of drifting apart.

   The local PageBreak node this file used to define is gone: ctcExtensions()
   ships an identical one (same node name, same class + data-page-break markup),
   and two nodes of the same name cannot coexist in one schema.

   PageFlow comes along in the list but is inert here — it early-returns unless
   the editor sits inside .ctcte-pageview, which is CTC's paged preview. */
import { ctcExtensions, CtcToolbar, CTC_EDITOR_CSS } from '../../clm/operations/CtcRichEditor';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import api from '../../../api';
import { prefetchKnownTokens, bustKnownTokens } from './knownTokensCache';
import { useToast } from '../../../contexts/ToastContext';
import CustomFieldModal, { CustomFieldFormPayload } from './CustomFieldModal';
import Tooltip from '../../../components/ui/Tooltip';
import SearchClear from '../../../components/ui/SearchClear';

// ── Placeholder catalogue ─────────────────────────────────────────────────────
// Grouped exactly the way the Keka reference UI does it. The labels are the
// human-readable copy that appears in the left sidebar; the `token` is what
// gets inserted at the caret (using the {{FieldName}} format). Signer tokens
// are augmented dynamically based on the configured signing workflow.
export type PlaceholderField = { label: string; token: string };
export type PlaceholderGroup = { id: string; label: string; fields: PlaceholderField[] };

export const STATIC_PLACEHOLDER_GROUPS: PlaceholderGroup[] = [
  { id: 'basic', label: 'Employee Basic Info', fields: [
    { label: 'First Name',     token: '{{FirstName}}' },
    { label: 'Middle Name',    token: '{{MiddleName}}' },
    { label: 'Last Name',      token: '{{LastName}}' },
    { label: 'Full Name',      token: '{{FullName}}' },
    { label: 'Display Name',   token: '{{DisplayName}}' },
    { label: 'Employee ID',    token: '{{EmployeeNumber}}' },
  ]},
  { id: 'contact', label: 'Employee Contact', fields: [
    { label: 'Email',          token: '{{Email}}' },
    { label: 'Mobile',         token: '{{Mobile}}' },
    { label: 'Address',        token: '{{Address}}' },
    { label: 'City',           token: '{{City}}' },
    { label: 'State',          token: '{{State}}' },
  ]},
  { id: 'job', label: 'Employee Job', fields: [
    /* "Job Title" removed (#40) — {{JobTitle}} and {{Designation}} both resolve
       to the employee's designation name, so the palette offered one value
       under two names and the author had to guess whether they differed.
       Dropped from the PALETTE only: the server still resolves {{JobTitle}},
       so templates already written against it keep rendering rather than
       printing the braces. */
    { label: 'Department',     token: '{{Department}}' },
    { label: 'Designation',    token: '{{Designation}}' },
    { label: 'Joining Date',   token: '{{JoiningDate}}' },
    { label: 'Reports To',     token: '{{ReportsTo}}' },
  ]},
  { id: 'salary', label: 'Salary', fields: [
    /* CTC is the ANNUAL figure on the employee record; Basic is the MONTHLY
       component off the active salary structure. Labelled so an author doesn't
       put both in one column and imply they share a period.

       {{HRA}} is no longer OFFERED (#29) — not every structure funds an HRA
       component, so the token printed a blank line on the employees that do
       not. It still RESOLVES in HrGeneratedDocumentController, so templates
       already carrying it keep working; it just cannot be inserted into a new
       one by mistake. */
    { label: 'CTC (annual)',   token: '{{CTC}}' },
    { label: 'Basic (monthly)',token: '{{Basic}}' },
  ]},
  { id: 'org', label: 'Organization', fields: [
    { label: 'Company Name',   token: '{{CompanyName}}' },
    { label: 'Company Address',token: '{{CompanyAddress}}' },
    /* Logo — {{CompanyLogo}} — is deliberately NOT offered here.
       The letterhead is set through the header zone (Edit Header) on the
       preview above, which is where authors expect to manage it and which
       controls placement and sizing; a second route to the same image in the
       body only duplicated it.
       HIDDEN, NOT REMOVED: the token still resolves everywhere it is used —
       preview, PDF, DOCX and the frozen signature copy — so the templates that
       already contain it keep rendering their logo. Deleting the resolver
       would blank the letterhead on every one of them. Restore this line to
       offer it again. */
  ]},
];

export type SignerLite = {
  role_name?: string | null;
  designation_name?: string | null;
  // Carries the wizard's action ("Sign" | "Approve" | "Review & Acknowledge").
  // The placeholder builder uses this to decide whether to emit a
  // {{SignerNSign}} token — signatures only make sense for Sign signers.
  action?: string | null;
};

// Loaded from /hr-custom-fields/known-tokens — the user-defined variables
// that complement the static employee tokens above. Rendered in the sidebar
// in its own group with an inline "+ Add new" footer.
type LoadedCustomField = { id: number; name: string; token: string; type: string; description: string | null };

// Pull every {{Token}} occurrence out of an HTML/text blob. Used to surface
// unknown tokens (the ones the user typed by hand and that aren't registered
// anywhere yet) so the editor can offer a one-click "Add as Custom Field" CTA.
function extractTokens(html: string): string[] {
  const out = new Set<string>();
  const re = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) out.add(m[1]);
  return Array.from(out);
}

// Signer{N}{Name|Designation|Date} is a positional pattern resolved at gen
// time — treat it as known even though it's not in any static list.
const SIGNER_TOKEN_RE = /^Signer\d+(Name|Designation|Date)$/i;

// Build per-signer placeholder rows from the workflow configured in step 2.
// Mirrors the right-hand "REQUIRED SIGNER VARIABLES" panel from the screenshot.
// Designation token is intentionally omitted — the wizard no longer captures
// a designation per signer (role + action + days are the only inputs).
export function buildSignerGroup(signers: SignerLite[]): PlaceholderGroup {
  const fields: PlaceholderField[] = [];
  signers.forEach((s, i) => {
    // Only Sign signers leave a footprint in the template body — Approve and
    // Review & Acknowledge signers just view the doc and click their action,
    // so surfacing Name / Date / Signature for them would be misleading
    // (those tokens would never get filled in).
    const action = (s.action || 'Sign').toString().toLowerCase();
    if (action !== 'sign') return;
    const n = i + 1;
    const roleLabel = s.role_name ? ` (${s.role_name})` : '';
    fields.push({ label: `Signer ${n} Name${roleLabel}`, token: `{{Signer${n}Name}}` });
    fields.push({ label: `Signer ${n} Date`,             token: `{{Signer${n}Date}}` });
    fields.push({ label: `Signer ${n} Signature`,        token: `{{Signer${n}Sign}}` });
  });
  return { id: 'signers', label: 'Workflow Signers', fields };
}

// ── Editor ───────────────────────────────────────────────────────────────────
/**
 * An explicit page break.
 *
 * Serialises to `<div class="page-break" data-page-break="true"></div>` — the
 * exact element the CLM editor emits, so both document engines recognise one
 * shape: `pdf/signed-document.blade.php` turns it into `page-break-after:
 * always`, and HrTemplateDocxRenderer rewrites it into a real Word page break
 * (PhpWord's HTML reader has no `div` node, so it has to become a styled `<p>`
 * before it reaches PhpWord).
 *
 * Being a plain div means older drafts round-trip untouched and the stored
 * contract (content_html = HTML string) is unchanged.
 */

export default function TemplateEditor({
  value,
  onChange,
  signers,
  tokenPreviews,
  pageWrapper = (node) => node,
}: {
  value: string;
  onChange: (html: string) => void;
  signers: SignerLite[];
  /* What a token will actually print, keyed by token ('{{CompanyName}}').
     Only the organisation tokens have one today — they resolve off the
     logged-in user's branch, and seeing the real name/address before
     inserting is the difference between trusting the placeholder and
     hard-typing the company name into the body. */
  tokenPreviews?: Record<string, string>;
  /* Wraps the EDITOR COLUMN only — the caller passes the header/footer page
     shell through here instead of nesting the whole component inside it.
     Defaults to identity, so a caller that wants no page shell renders the
     bare editor and nothing changes for it. */
  pageWrapper?: (node: ReactNode) => ReactNode;
}) {
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({ basic: true, signers: true, custom: true });

  // Custom Fields — loaded once on mount; reloaded after the inline modal
  // saves a new field so the new {{Token}} disappears from "unknown" and
  // shows up in the sidebar group.
  const [customFields, setCustomFields] = useState<LoadedCustomField[]>([]);
  const [inlineModalOpen, setInlineModalOpen] = useState(false);
  const [inlinePrefill, setInlinePrefill] = useState<string>('');

  const loadCustomFields = async () => {
    // Served from the cache the wizard warmed on step 1 (#278); fetches only if
    // it wasn't prefetched or has expired.
    const data = await prefetchKnownTokens();
    setCustomFields(Array.isArray(data?.custom_fields) ? data.custom_fields : []);
  };
  useEffect(() => { loadCustomFields(); }, []);

  const editor = useEditor({
    extensions: ctcExtensions({
      /* Same 1,000,000-character ceiling the CTC editor enforces. This editor
         had none, so a large paste went straight through to PHPWord. */
      onLimit: (attempted, max) => toast.error(
        'Too much content',
        `That paste is ${attempted.toLocaleString()} characters — the template limit is ${max.toLocaleString()}.`,
      ),
    }),
    content: value || '<p></p>',
    onUpdate({ editor }) { onChange(editor.getHTML()); },
  });

  // Keep the editor in sync when the wizard switches edit targets (the
  // parent passes a fresh `value` and we hydrate the editor once per change).
  const lastSyncedRef = useRef<string>(value);
  useEffect(() => {
    if (!editor) return;
    if (value !== lastSyncedRef.current && value !== editor.getHTML()) {
      // Tiptap v3: second arg is options; `emitUpdate: false` suppresses the
      // onUpdate callback so this hydration doesn't bounce back through onChange.
      editor.commands.setContent(value || '<p></p>', { emitUpdate: false });
      lastSyncedRef.current = value;
    }
  }, [value, editor]);

  const customGroup = useMemo<PlaceholderGroup>(() => ({
    id: 'custom',
    label: 'Custom Fields',
    fields: customFields.map(c => ({
      label: c.name + (c.type ? ` · ${c.type}` : ''),
      token: c.token,
    })),
  }), [customFields]);

  const groups = useMemo<PlaceholderGroup[]>(() => {
    const signerGroup = buildSignerGroup(signers);
    return [...STATIC_PLACEHOLDER_GROUPS, signerGroup, customGroup];
  }, [signers, customGroup]);

  const filteredGroups = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return groups;
    return groups
      .map(g => ({ ...g, fields: g.fields.filter(f => f.label.toLowerCase().includes(needle) || f.token.toLowerCase().includes(needle)) }))
      .filter(g => g.fields.length > 0);
  }, [groups, search]);

  // The flat set of every token name the editor recognises. Used to compute
  // "unknown" tokens — anything {{X}} the user typed by hand that doesn't
  // map to an employee field, a signer slot, or a registered custom field.
  const knownNameSet = useMemo(() => {
    const set = new Set<string>();
    const addToken = (tok: string) => {
      const m = tok.match(/^\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}$/);
      if (m) set.add(m[1].toLowerCase());
    };
    STATIC_PLACEHOLDER_GROUPS.forEach(g => g.fields.forEach(f => addToken(f.token)));
    buildSignerGroup(signers).fields.forEach(f => addToken(f.token));
    customFields.forEach(c => set.add(c.name.toLowerCase()));
    return set;
  }, [signers, customFields]);

  const unknownTokens = useMemo(() => {
    return extractTokens(value || '')
      .filter(t => !knownNameSet.has(t.toLowerCase()) && !SIGNER_TOKEN_RE.test(t));
  }, [value, knownNameSet]);

  const insertToken = (token: string) => {
    if (!editor) return;
    editor.chain().focus().insertContent(token + ' ').run();
  };

  // Copy the raw {{Token}} to the clipboard so the user can paste it into a
  // Word doc, an email, or anywhere outside this editor. Falls back to a
  // hidden textarea on browsers that don't expose navigator.clipboard
  // (older Safari / non-secure contexts).
  const copyToken = async (token: string) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(token);
      } else {
        const ta = document.createElement('textarea');
        ta.value = token;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      toast.success('Copied', `${token} copied to clipboard.`);
    } catch {
      toast.error('Could not copy', 'Clipboard access was blocked — copy manually.');
    }
  };

  const handleAddCustomField = async (payload: CustomFieldFormPayload) => {
    try {
      await api.post('/hr-custom-fields', payload);
      toast.success('Custom field added', `{{${payload.name}}} is now available.`);
      setInlineModalOpen(false);
      setInlinePrefill('');
      bustKnownTokens();   // the new field must land in the cached token list
      loadCustomFields();
    } catch (err: any) {
      const msg = err?.response?.data?.message
        || err?.response?.data?.errors?.name?.[0]
        || 'Please try again.';
      toast.error('Could not add', msg);
    }
  };

  if (!editor) return <div style={{ padding: 16 }}>Loading editor…</div>;

  return (
    /* One definite height for the row, not a min/max per column.
       The two sides used to size themselves: the sidebar grew to its field list
       (up to 560) while the editor sat at its 360 minimum, so an empty template
       showed a tall sidebar beside a short draft — and as you typed, the draft
       grew past it. Neither ever matched the other.
       With a fixed row height both columns are exactly as tall as the row and
       each scrolls its own overflow, so the pair never moves again. */
    <div
      className="tpl-editor-root"
      style={{
        display: 'grid',
        gridTemplateColumns: '240px 1fr',
        /* minmax(0, 1fr), NOT the implicit `auto` row.
           An auto row stretches UP to fill a definite container but never
           shrinks BELOW its content, so the row grew to the sidebar's full field
           list, the 620px container overflowed, and the sidebar's height:100%
           resolved to that same tall value — nothing overflowed it, so it never
           produced a scrollbar. minmax(0, 1fr) lets the row be clamped, which is
           what makes the panels scroll instead of the page.
           (Same family as the min-width:0 flex trap noted in DataTable.css.) */
        gridTemplateRows: 'minmax(0, 1fr)',
        gap: 16,
        /* Viewport-aware so a short window does not push the panels below the
           fold — their scrollbars are unreachable down there. */
        height: 'min(620px, calc(100vh - 220px))',
        minHeight: 380,
      }}
    >
      {/* Left sidebar — placeholder fields */}
      <div className="tpl-sidebar" style={{ border: '1px solid #e5e7eb', borderRadius: 10, padding: 10, background: '#fff', height: '100%', overflowY: 'auto', overflowX: 'hidden', minWidth: 0 }}>
        {/* The panel opened straight onto a search box with nothing saying what
            was being searched. Now that it sits OUTSIDE the document page it
            reads as its own tool, so it names itself. */}
        <div className="tpl-sidebar-title" style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8, paddingBottom: 8, borderBottom: '1px solid #f1f5f9' }}>
          <i className="ri-braces-line" style={{ fontSize: 14, color: '#6366f1' }} />
          <span style={{ fontSize: 12, fontWeight: 800, letterSpacing: '.02em', color: '#312e81', textTransform: 'uppercase' }}>Placeholders</span>
        </div>
        <div className="ui-search-abs" style={{ position: 'relative', marginBottom: 10 }}>
          <i className="ri-search-line tpl-search-icon" style={{ position: 'absolute', left: 8, top: '50%', transform: 'translateY(-50%)', color: '#9ca3af', fontSize: 13 }} />
          <input
            type="text"
            className="tpl-search"
            value={search}
            onChange={e => setSearch(e.target.value)}
            autoComplete="off"
            placeholder="Search placeholders…"
            style={{ width: '100%', padding: '6px 8px 6px 26px', fontSize: 12.5, border: '1px solid #e5e7eb', borderRadius: 6 }}
          />
          <SearchClear show={search} onClear={() => { setSearch(''); }} />
        </div>
        {filteredGroups.map(g => {
          const open = openGroups[g.id] !== false;
          return (
            <div key={g.id} style={{ marginBottom: 6 }}>
              <button
                type="button"
                className="tpl-group-header"
                onClick={() => setOpenGroups(s => ({ ...s, [g.id]: !open }))}
                style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '5px 6px', background: '#f9fafb', border: 0, borderRadius: 6, fontSize: 11, fontWeight: 800, letterSpacing: 0.4, color: '#6b7280', textTransform: 'uppercase', cursor: 'pointer' }}
              >
                <span>{g.label}</span>
                <i className={open ? 'ri-arrow-down-s-line' : 'ri-arrow-right-s-line'} />
              </button>
              {open && (
                <div style={{ paddingLeft: 4, marginTop: 4 }}>
                  {g.fields.length === 0 && g.id === 'custom' && (
                    <div className="tpl-empty" style={{ fontSize: 11.5, color: '#9ca3af', padding: '4px 6px', fontStyle: 'italic' }}>
                      No custom fields yet — add one below.
                    </div>
                  )}
                  {g.fields.map(f => (
                    <div key={f.token} className="tpl-token-row">
                      {/* Shared Tooltip, not the native `title`: these rows are
                          exactly where a name gets clipped, and a themed pill
                          that appears straight away beats the OS box that waits
                          a second and ignores dark mode. Carries the FULL label
                          and token, since both may be truncated on screen. */}
                      <Tooltip label={`Click to insert, or drag into the document — ${f.token}`}>
                        <button
                          type="button"
                          className="tpl-token-btn"
                          onClick={() => insertToken(f.token)}
                          /* Draggable as well as clickable. (#31) Clicking
                             inserts at the caret, which is wrong when the
                             caret is not where you want the token — dragging
                             puts it exactly where it is dropped. ProseMirror
                             handles a text/plain drop natively and inserts at
                             the drop position, so no drop handler is needed on
                             the editor side. */
                          draggable
                          onDragStart={(e) => {
                            e.dataTransfer.setData('text/plain', f.token + ' ');
                            e.dataTransfer.effectAllowed = 'copy';
                          }}
                          /* No native `title`: the <Tooltip> wrapper above already
                             shows a pill, and a title made the native-title bridge
                             render a SECOND pill that collided with it over the
                             variable list. */
                        >
                          <span className="tpl-token-label">{f.label}</span>
                          <span className="tpl-token-pill">{f.token}</span>
                        </button>
                      </Tooltip>
                      <Tooltip label={`Copy ${f.token}`}>
                        <button
                          type="button"
                          className="tpl-token-copy"
                          onClick={() => copyToken(f.token)}
                          aria-label={`Copy ${f.token}`}
                        >
                          <i className="ri-file-copy-line" />
                        </button>
                      </Tooltip>
                    </div>
                  ))}
                  {g.id === 'custom' && (
                    <button
                      type="button"
                      className="tpl-add-cf"
                      onClick={() => { setInlinePrefill(''); setInlineModalOpen(true); }}
                      style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 6, padding: '6px 6px', background: '#fafaff', border: '1px dashed #c7d2fe', borderRadius: 6, cursor: 'pointer', fontSize: 11.5, fontWeight: 700, color: '#4338ca' }}
                    >
                      <i className="ri-add-line" /> Add Custom Field
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Right — editor + toolbar, optionally inside the page shell.

          pageWrapper exists so the header/footer PAGE wraps only this column.
          It used to be the other way round: TemplateForm nested the whole
          editor (sidebar included) inside HeaderFooterPanel, so the document's
          header zone spanned the placeholder list too and the draggable LOGO
          landed above the sidebar rather than on the page it belongs to.
          Passing the shell down as a wrapper keeps the left 240px strictly a
          tool panel and the right column strictly the document. */}
      {pageWrapper(
      <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0, height: '100%' }}>
        {unknownTokens.length > 0 && (
          <div className="tpl-unknown-banner" style={{ marginBottom: 8, padding: '8px 12px', borderRadius: 10, background: '#fffbeb', border: '1px solid #fde68a', display: 'flex', alignItems: 'flex-start', gap: 8, flexWrap: 'wrap' }}>
            <i className="ri-error-warning-line tpl-unknown-icon" style={{ fontSize: 16, color: '#b45309', marginTop: 2 }} />
            <div style={{ flex: 1, minWidth: 200 }}>
              <div className="tpl-unknown-title" style={{ fontSize: 12, fontWeight: 700, color: '#92400e', marginBottom: 4 }}>
{unknownTokens.length} placeholder{unknownTokens.length === 1 ? '' : 's'} won't fill in the generated document
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {unknownTokens.map(tok => (
                  <Tooltip key={tok} label={`{{${tok}}} matches no field — fix the spelling, or click to register it as a Custom Field`}>
                  <button
                    type="button"
                    className="tpl-unknown-chip"
                    onClick={() => { setInlinePrefill(tok); setInlineModalOpen(true); }}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '3px 9px', borderRadius: 999, border: '1px solid #fcd34d', background: '#fef3c7', cursor: 'pointer', fontSize: 11.5, fontWeight: 700, color: '#92400e', fontFamily: 'monospace' }}
                  >
                    <span>{`{{${tok}}}`}</span>
                    <i className="ri-add-circle-line" style={{ fontSize: 14 }} />
                  </button>
                  </Tooltip>
                ))}
              </div>
              <div className="tpl-unknown-hint" style={{ fontSize: 11, color: '#92400e', opacity: 0.85, marginTop: 4 }}>
                These tokens don’t match any field, so they print as-is in the document. Fix the spelling using a token from the left, or click one to register it as a Custom Field.
              </div>
            </div>
          </div>
        )}

        {/* The SHARED toolbar — the same component the CLM Case-to-Case editor
            renders, so both screens expose the identical control set and a fix
            to any control lands on both. Replaces the three-button (Bold /
            Italic / Underline) strip this file used to draw by hand.

            CTC_EDITOR_CSS MUST travel with it: CtcToolbar carries no styles of
            its own, it renders .ctcte-* class names that live in that sheet.
            Without it every control collapses into a bare unstyled column —
            the toolbar renders, it just has no layout. The three CLM editors
            (Agreement, T&C, Trade Document) each drop the same <style> tag.

            The wrapper carries the BOX only — border, top corners, clipping —
            and no layout: .ctcte-toolbar supplies its own flex row. Without it
            the strip ran full-bleed, because the surface below is drawn with
            borderTop:none and rounded bottom corners on the assumption that a
            bordered toolbar closes the box above it. flexShrink:0 stops the
            column's flex sizing from squeezing the strip when the editor grows;
            overflow:hidden makes the toolbar's own background respect the
            rounded top corners. */}
        <style>{CTC_EDITOR_CSS}</style>
        <div
          style={{
            border: '1px solid #e5e7eb',
            borderBottom: 'none',
            borderRadius: '10px 10px 0 0',
            overflow: 'hidden',
            flexShrink: 0,
          }}
        >
          <CtcToolbar editor={editor} hideColor />
        </div>

        <div
          className="tpl-editor-surface"
          onMouseDown={(e) => {
            if (!editor) return;
            if ((e.target as HTMLElement).closest('.ProseMirror')) return;
            e.preventDefault();
            editor.chain().focus('end').run();
          }}
          /* flex:1 + minHeight:0 — the surface takes whatever the toolbar (and
             the unknown-token banner, when it shows) leaves, so the column ends
             flush with the sidebar however tall those are. A minHeight would
             re-introduce the mismatch the moment the banner appeared. */
          /* Tighter inset on every side — 14/18 was leaving a visible margin
             the document itself does not have, so the editable area read as
             narrower than the page it represents. */
          style={{ border: '1px solid #e5e7eb', borderTop: 'none', borderRadius: '0 0 10px 10px', padding: '8px 10px', background: '#fff', flex: 1, minHeight: 0, overflowY: 'auto' }}
        >
          <EditorContent editor={editor} />
        </div>

        <style>{`
          /* ── Light-mode base ────────────────────────────────────────────── */
          /* Stretch the EditorContent wrapper AND the ProseMirror so the
             editable fills the surface — otherwise .ProseMirror is only as tall
             as its text and the empty area below is dead to clicks and to the
             I-beam cursor. */
          .tpl-editor-surface > div { height: 100%; }
          .tpl-editor-surface { cursor: text; }
          .tpl-editor-surface .ProseMirror { outline: none; min-height: 100%; height: 100%; font-size: 14px; line-height: 1.6; }
          .tpl-editor-surface .ProseMirror p { margin: 0 0 8px 0; }
          /* Cell padding for tables imported from Word. The DOCX → HTML
             converter used to stamp it on every cell; it is stated once here,
             as it now is in the PDF template. */
          .tpl-editor-surface .ProseMirror td,
          .tpl-editor-surface .ProseMirror th { padding: 6px 8px; vertical-align: top; }
          /* Page break — invisible in the output, a labelled dashed rule here so
             the author can see where the next page starts. */
          .tpl-editor-surface .ProseMirror div.page-break {
            position: relative; height: 0; margin: 18px 0 26px;
            border-top: 2px dashed #a5b4fc;
          }
          .tpl-editor-surface .ProseMirror div.page-break::after {
            content: 'Page break';
            position: absolute; top: -9px; left: 50%; transform: translateX(-50%);
            background: #eef2ff; color: #4338ca;
            font-size: 9.5px; font-weight: 800; letter-spacing: .04em;
            padding: 1px 8px; border-radius: 999px; border: 1px solid #c7d2fe;
          }
          .tpl-editor-surface .ProseMirror div.page-break.ProseMirror-selectednode { border-top-color: #6d28d9; }
          .tpl-editor-surface .ProseMirror p.is-editor-empty:first-child::before {
            content: 'Start typing your template here…';
            color: #9ca3af; pointer-events: none; height: 0; float: left;
          }

          /* Token row — split into an insert-button + a small copy action.
             The insert button takes the full remaining width so clicking the
             label area still drops the token at the cursor; the copy icon
             stays subtle until hovered. */
          .tpl-editor-root .tpl-token-row {
            display: flex; align-items: stretch; gap: 4px;
            border-radius: 6px;
          }
          .tpl-editor-root .tpl-token-row:hover .tpl-token-copy { opacity: 1; }
          .tpl-editor-root .tpl-token-btn {
            flex: 1 1 auto; min-width: 0;
            display: flex; align-items: center; justify-content: space-between;
            gap: 8px; padding: 5px 6px;
            background: transparent; border: 0; border-radius: 6px;
            cursor: pointer; font-size: 12px;
            transition: background 120ms ease;
          }
          .tpl-editor-root .tpl-token-btn:hover { background: #f3f4f6; }
          /* The chip is draggable, so say so with the cursor — otherwise the
             only hint is a tooltip nobody waits for. (#31) */
          .tpl-editor-root .tpl-token-btn { cursor: grab; }
          .tpl-editor-root .tpl-token-btn:active { cursor: grabbing; }
          /* The label gives way first: it is prose and reads fine clipped, while
             the token is what you came to copy. */
          .tpl-editor-root .tpl-token-label {
            flex: 1 1 auto; min-width: 0;
            color: #374151; text-align: left;
            overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
          }
          /* flex-shrink was 0 here, so a long custom-field token (users name
             these anything) could not be clipped — it pushed straight through
             the sidebar's right edge and put a horizontal scrollbar under the
             whole panel. It may shrink now, but only after the label has, and
             never below 40% of the row so it stays readable. Full token is on
             the row's tooltip either way. */
          .tpl-editor-root .tpl-token-pill {
            font-size: 10.5px; font-family: monospace;
            color: #6366f1; background: #eef2ff;
            padding: 1px 5px; border-radius: 4px; white-space: nowrap;
            flex: 0 1 auto; min-width: 40%;
            overflow: hidden; text-overflow: ellipsis;
          }
          .tpl-editor-root .tpl-token-copy {
            width: 26px; flex-shrink: 0;
            display: inline-flex; align-items: center; justify-content: center;
            background: transparent; border: 0; border-radius: 6px;
            color: #6366f1; font-size: 13px;
            cursor: pointer;
            opacity: 0.45;
            transition: opacity 120ms ease, background 120ms ease, color 120ms ease;
          }
          .tpl-editor-root .tpl-token-copy:hover {
            background: #eef2ff; color: #4338ca; opacity: 1;
          }

          /* Sidebar interaction polish (light) */
          .tpl-editor-root .tpl-add-cf:hover { background: #f5f3ff !important; border-color: #a5b4fc !important; }

          /* ── Dark-mode parity ───────────────────────────────────────────── */
          [data-bs-theme="dark"] .tpl-editor-root .tpl-sidebar,
          [data-layout-mode="dark"] .tpl-editor-root .tpl-sidebar {
            background: #1f2937 !important;
            border-color: rgba(255, 255, 255, 0.08) !important;
          }
          [data-bs-theme="dark"] .tpl-editor-root .tpl-search,
          [data-layout-mode="dark"] .tpl-editor-root .tpl-search {
            background: #0f172a !important;
            border-color: rgba(255, 255, 255, 0.10) !important;
            color: #f1f5f9 !important;
          }
          [data-bs-theme="dark"] .tpl-editor-root .tpl-search::placeholder,
          [data-layout-mode="dark"] .tpl-editor-root .tpl-search::placeholder { color: rgba(255, 255, 255, 0.40) !important; }
          [data-bs-theme="dark"] .tpl-editor-root .tpl-search-icon,
          [data-layout-mode="dark"] .tpl-editor-root .tpl-search-icon { color: rgba(255, 255, 255, 0.55) !important; }

          [data-bs-theme="dark"] .tpl-editor-root .tpl-group-header,
          [data-layout-mode="dark"] .tpl-editor-root .tpl-group-header {
            background: rgba(99, 102, 241, 0.10) !important;
            color: rgba(255, 255, 255, 0.65) !important;
          }
          [data-bs-theme="dark"] .tpl-editor-root .tpl-token-btn:hover,
          [data-layout-mode="dark"] .tpl-editor-root .tpl-token-btn:hover {
            background: rgba(99, 102, 241, 0.12) !important;
          }
          [data-bs-theme="dark"] .tpl-editor-root .tpl-token-label,
          [data-layout-mode="dark"] .tpl-editor-root .tpl-token-label { color: #e5e7eb !important; }
          [data-bs-theme="dark"] .tpl-editor-root .tpl-token-pill,
          [data-layout-mode="dark"] .tpl-editor-root .tpl-token-pill {
            background: rgba(99, 102, 241, 0.20) !important;
            color: #c7d2fe !important;
          }
          [data-bs-theme="dark"] .tpl-editor-root .tpl-token-copy,
          [data-layout-mode="dark"] .tpl-editor-root .tpl-token-copy {
            color: #a5b4fc !important;
          }
          [data-bs-theme="dark"] .tpl-editor-root .tpl-token-copy:hover,
          [data-layout-mode="dark"] .tpl-editor-root .tpl-token-copy:hover {
            background: rgba(99, 102, 241, 0.20) !important;
            color: #e0e7ff !important;
          }
          [data-bs-theme="dark"] .tpl-editor-root .tpl-empty,
          [data-layout-mode="dark"] .tpl-editor-root .tpl-empty { color: rgba(255, 255, 255, 0.45) !important; }

          [data-bs-theme="dark"] .tpl-editor-root .tpl-add-cf,
          [data-layout-mode="dark"] .tpl-editor-root .tpl-add-cf {
            background: rgba(99, 102, 241, 0.10) !important;
            border-color: rgba(99, 102, 241, 0.45) !important;
            color: #c7d2fe !important;
          }
          [data-bs-theme="dark"] .tpl-editor-root .tpl-add-cf:hover,
          [data-layout-mode="dark"] .tpl-editor-root .tpl-add-cf:hover {
            background: rgba(99, 102, 241, 0.20) !important;
          }

          /* Unknown-tokens banner — violet-tinted dark variant */
          [data-bs-theme="dark"] .tpl-editor-root .tpl-unknown-banner,
          [data-layout-mode="dark"] .tpl-editor-root .tpl-unknown-banner {
            background: rgba(251, 191, 36, 0.10) !important;
            border-color: rgba(251, 191, 36, 0.35) !important;
          }
          [data-bs-theme="dark"] .tpl-editor-root .tpl-unknown-icon,
          [data-bs-theme="dark"] .tpl-editor-root .tpl-unknown-title,
          [data-bs-theme="dark"] .tpl-editor-root .tpl-unknown-hint,
          [data-layout-mode="dark"] .tpl-editor-root .tpl-unknown-icon,
          [data-layout-mode="dark"] .tpl-editor-root .tpl-unknown-title,
          [data-layout-mode="dark"] .tpl-editor-root .tpl-unknown-hint { color: #fcd34d !important; }
          [data-bs-theme="dark"] .tpl-editor-root .tpl-unknown-chip,
          [data-layout-mode="dark"] .tpl-editor-root .tpl-unknown-chip {
            background: rgba(251, 191, 36, 0.18) !important;
            border-color: rgba(251, 191, 36, 0.45) !important;
            color: #fde68a !important;
          }

          /* Toolbar shell + select */
          [data-bs-theme="dark"] .tpl-editor-root .tpl-toolbar,
          [data-layout-mode="dark"] .tpl-editor-root .tpl-toolbar {
            background: #111827 !important;
            border-color: rgba(255, 255, 255, 0.08) !important;
          }
          [data-bs-theme="dark"] .tpl-editor-root .tpl-toolbar-divider,
          [data-layout-mode="dark"] .tpl-editor-root .tpl-toolbar-divider {
            background: rgba(255, 255, 255, 0.10) !important;
          }
          [data-bs-theme="dark"] .tpl-editor-root .tpl-toolbar-select,
          [data-layout-mode="dark"] .tpl-editor-root .tpl-toolbar-select {
            background: #1f2937 !important;
            border-color: rgba(255, 255, 255, 0.10) !important;
            color: #e5e7eb !important;
          }
          /* All toolbar buttons — both active and inactive variants */
          [data-bs-theme="dark"] .tpl-editor-root .tpl-toolbar button,
          [data-layout-mode="dark"] .tpl-editor-root .tpl-toolbar button {
            background: #1f2937 !important;
            border-color: rgba(255, 255, 255, 0.10) !important;
            color: #e5e7eb !important;
          }
          [data-bs-theme="dark"] .tpl-editor-root .tpl-toolbar button:hover,
          [data-layout-mode="dark"] .tpl-editor-root .tpl-toolbar button:hover {
            background: rgba(99, 102, 241, 0.18) !important;
            border-color: rgba(99, 102, 241, 0.45) !important;
          }
          /* Active variant — keep the indigo signal, just darker */
          [data-bs-theme="dark"] .tpl-editor-root .tpl-toolbar button[style*="rgb(238, 242, 255)"],
          [data-bs-theme="dark"] .tpl-editor-root .tpl-toolbar button[style*="#eef2ff"],
          [data-layout-mode="dark"] .tpl-editor-root .tpl-toolbar button[style*="rgb(238, 242, 255)"],
          [data-layout-mode="dark"] .tpl-editor-root .tpl-toolbar button[style*="#eef2ff"] {
            background: rgba(99, 102, 241, 0.25) !important;
            border-color: #818cf8 !important;
            color: #c7d2fe !important;
          }

          /* Editor surface itself */
          [data-bs-theme="dark"] .tpl-editor-surface,
          [data-layout-mode="dark"] .tpl-editor-surface {
            background: #0f172a !important;
            border-color: rgba(255, 255, 255, 0.08) !important;
          }
          [data-bs-theme="dark"] .tpl-editor-surface .ProseMirror,
          [data-layout-mode="dark"] .tpl-editor-surface .ProseMirror { color: #e5e7eb; }
          [data-bs-theme="dark"] .tpl-editor-surface .ProseMirror p.is-editor-empty:first-child::before,
          [data-layout-mode="dark"] .tpl-editor-surface .ProseMirror p.is-editor-empty:first-child::before {
            color: rgba(255, 255, 255, 0.35);
          }
        `}</style>
      </div>)}

      {inlineModalOpen && (
        <CustomFieldModal
          initial={null}
          prefillName={inlinePrefill}
          onClose={() => { setInlineModalOpen(false); setInlinePrefill(''); }}
          onSave={handleAddCustomField}
        />
      )}
    </div>
  );
}
