import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Card, CardBody, Modal, ModalBody } from 'reactstrap';
import { useNavigate, useParams, useLocation } from 'react-router-dom';
import { useToast } from '../../../contexts/ToastContext';
import Tooltip from '../../../components/ui/Tooltip';
import api from '../../../api';
import { prefetchKnownTokens } from './knownTokensCache';
import { MasterSelect } from '../../../components/ui/MasterSelect';
import { Shimmer } from '../../../components/ui/Shimmer';
import TemplateEditor from './TemplateEditor';
import { signerRoleLabel, isCeoSignerRole, SIGNER_ROLE_CEO } from '../../../utils/signerRoleLabel';
/* The CLM live previewer, pointed at the HR endpoint. It is engine-agnostic —
   POST a draft, paint the returned PDF with pdf.js — and duplicating it here
   would mean maintaining two copies of the same pdf.js plumbing. */
import LivePdfPreview from '../../clm/operations/CtcLivePreview';
import HeaderFooterPanel, {
  DEFAULT_HEADER, DEFAULT_FOOTER, FOOTER_TEXT_MAX,
  type HeaderConfig, type FooterConfig,
} from './HeaderFooterPanel';

// ── Types ────────────────────────────────────────────────────────────────────
export type EmployeeCategory = 'IT' | 'Non-IT' | 'Legal';
export type RoleType =
  | 'Director / CEO'
  | 'Head of Department (HOD)'
  | 'Team Leader'
  | 'Executive'
  | 'Employee'
  | 'Intern / Trainee';
export type DocStatus   = 'Draft' | 'Active' | 'Deprecated';
export type SigningMode = 'Sequential' | 'Parallel';

export interface SignerRow {
  role_id?: number | null;
  role_name?: string | null;
  designation_id?: number | null;
  designation_name?: string | null;
  action: string;
  days: number;
}

export interface TemplateRow {
  id: number;
  code: string;
  name: string;
  description: string | null;
  employee_category: EmployeeCategory;
  role_type: RoleType;
  doc_type: string | null;
  trigger_point_id: number | null;
  trigger_point?: { id: number; module_name: string } | null;
  version: string;
  is_mandatory: boolean;
  requires_signature: boolean;
  requires_manager_approval: boolean;
  include_in_audit: boolean;
  signing_mode: SigningMode;
  signers: SignerRow[] | null;
  editor_mode: 'web' | 'word';
  content_html: string | null;
  header_config: HeaderConfig | null;
  footer_config: FooterConfig | null;
  docx_path: string | null;
  docx_original_name: string | null;
  status: DocStatus;
  created_at: string;
  /** True while a signature run is Pending/In Progress — edit & deprecate are blocked. */
  out_for_signature?: boolean;
}

// ── Static option sets ───────────────────────────────────────────────────────
const CATEGORIES: { value: EmployeeCategory; label: string; icon: string }[] = [
  { value: 'IT',     label: 'IT Employee Documents', icon: 'ri-computer-line' },
  { value: 'Non-IT', label: 'Non-IT Operations',     icon: 'ri-building-line' },
  { value: 'Legal',  label: 'Legal Documents',       icon: 'ri-scales-3-line' },
];

// Designation levels — mirrors master_designations.level so the chip strip
// here always matches what the master shows. Keep these labels byte-identical
// to the controller's ROLE_TYPES constant.
/* `short` is display-only, for tight strips like the level tab rail. It is NOT
   a second name for the role: `value` is what the column stores and what the
   controller validates against, and `label` stays the full descriptive form for
   pickers, where there is room and the reader is choosing rather than scanning.
   Only HOD differs — "Head of Department (HOD)" is nearly three times the width
   of every other tab and pushed the rail onto a second line. The short form
   matches the controller's own ROLE_SHORT map, which already codes it HOD. */
export const ROLE_TYPES: { value: RoleType; label: string; short: string; icon: string; tone: { bg: string; fg: string; border: string } }[] = [
  { value: 'Director / CEO',           label: 'Director / CEO',           short: 'Director / CEO',   icon: 'ri-vip-crown-line', tone: { bg: '#fff7ed', fg: '#9a3412', border: '#fdba74' } },
  { value: 'Head of Department (HOD)', label: 'Head of Department (HOD)', short: 'HOD',              icon: 'ri-focus-2-line', tone: { bg: '#f5f3ff', fg: '#6d28d9', border: '#c4b5fd' } },
  { value: 'Team Leader',              label: 'Team Leader',              short: 'Team Leader',      icon: 'ri-team-line', tone: { bg: '#eff6ff', fg: '#1d4ed8', border: '#93c5fd' } },
  { value: 'Executive',                label: 'Executive',                short: 'Executive',        icon: 'ri-briefcase-line', tone: { bg: '#ecfdf5', fg: '#047857', border: '#6ee7b7' } },
  { value: 'Employee',                 label: 'Employee',                 short: 'Employee',         icon: 'ri-user-line', tone: { bg: '#dcfce7', fg: '#15803d', border: '#86efac' } },
  { value: 'Intern / Trainee',         label: 'Intern / Trainee',         short: 'Intern / Trainee', icon: 'ri-graduation-cap-line', tone: { bg: '#dbeafe', fg: '#1e40af', border: '#93c5fd' } },
];

/* Inline so the button keeps its own text colour — a spinner that hard-codes a
   colour reads wrong on the white ghost button and the gradient one alike. */
function Spin() {
  return (
    <span
      aria-hidden
      style={{
        width: 13, height: 13, display: 'inline-block', verticalAlign: '-2px',
        border: '2px solid currentColor', borderTopColor: 'transparent',
        borderRadius: '50%', animation: 'tplspin .7s linear infinite',
        marginRight: 6, opacity: .85,
      }}
    />
  );
}

const STEPS = [
  { key: 1, label: 'Basic Information',   sub: 'Define template details and applicability' },
  { key: 2, label: 'Lifecycle & Signing', sub: 'Configure lifecycle event and approval workflow' },
  { key: 3, label: 'Template Design',     sub: 'Create document content and add placeholders' },
];

/** Max length of a template name. Enforced on the input, in validateStep and by
 *  the API (`max:100` on HrDocumentTemplateController's store/update rules) —
 *  long names were breaking the template card and list layouts. */
const TEMPLATE_NAME_MAX = 100;
// Longest description on record is 65 chars, so this caps nothing that exists.
const DESCRIPTION_MAX = 500;
/** The icon tile every card header wears. Solid, not tinted: against the light
 *  header band the pale fill left the icon floating. */
const cardHeadTile: React.CSSProperties = {
  width: 36, height: 36, borderRadius: 10, flex: '0 0 auto',
  background: 'linear-gradient(135deg,#6366f1,#8b5cf6)', color: '#fff',
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
  fontSize: 17, boxShadow: '0 2px 6px rgba(99,102,241,.35)',
};

/** Signer rows shown before the list starts scrolling, and one row's height. */
const SIGNER_ROWS_VISIBLE = 3;
const SIGNER_ROW_H = 50;

// ── Form ─────────────────────────────────────────────────────────────────────
/** Letterhead identity of the logged-in user's branch, as returned by
 *  /hr-document-templates/last-branding. */
type OrgIdentity = { name: string; address: string; logo_path: string | null; logo_url: string | null };

/* Header/footer seeded from the user's OWN branch. Without this a first
   template opened with the literal words "Company Name" in the header and
   "Company Name Pvt. Ltd. | Confidential" in the footer — placeholder copy
   that reads as real letterhead and went out on documents unedited. Both stay
   fully editable; this only decides what they start as. */
/* When the logged-in user has no organisation name to seed from, the letterhead
 * falls back to the {{CompanyName}} TOKEN rather than to the placeholder words
 * "Company Name". (#113)
 *
 * org.name is branch name → client org name, so it is filled for every ordinary
 * user. It comes back empty for a super-admin, who belongs to no branch and no
 * client — and their template then stored the literal strings "Company Name"
 * and "Company Name Pvt. Ltd.  |  Confidential", which are plain text with
 * nothing to resolve. Every document generated from that template printed them
 * verbatim, and in Evidence Vault the footer read as "Company Name
 * Confidential" — placeholder copy presented as real letterhead.
 *
 * The token resolves per EMPLOYEE at generate time (legal entity → client org
 * name → the employee's own BRANCH — see HrGeneratedDocumentController), so a
 * template written by someone with no branch of their own still prints the
 * right name for whoever the document is about. That is the branch-name default
 * this ticket asks for, applied at the moment the answer is actually known. */
const COMPANY_TOKEN = '{{CompanyName}}';

function headerFromOrg(org: OrgIdentity): HeaderConfig {
  return {
    ...DEFAULT_HEADER,
    title: org.name || COMPANY_TOKEN,
    logo_path: org.logo_path ?? DEFAULT_HEADER.logo_path,
    logo_url:  org.logo_url  ?? DEFAULT_HEADER.logo_url,
  };
}

function footerFromOrg(org: OrgIdentity): FooterConfig {
  // Same "<name>  |  Confidential" shape either way, trimmed to the footer
  // strip's character budget so a long branch name can't overflow it.
  const text = `${org.name || COMPANY_TOKEN}  |  Confidential`;
  return { ...DEFAULT_FOOTER, text: text.slice(0, FOOTER_TEXT_MAX) };
}

export default function TemplateFormPage() {
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const { id: routeId } = useParams<{ id?: string }>();
  const editingId = routeId ? Number(routeId) : null;

  const [editing, setEditing] = useState<TemplateRow | null>(null);
  const [step, setStep] = useState<number>(() => {
    const s = (location.state as { step?: number } | null)?.step;
    return typeof s === 'number' && s >= 1 && s <= 3 ? s : 1;
  });
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [bootstrapping, setBootstrapping] = useState(!!editingId);

  /* Warm the editor's merge-field tokens in the background the moment the wizard
     opens (step 1), so the Template Design step reads them from cache instead of
     fetching on its own mount — taking that request off the 2->3 move (#278).
     Fire-and-forget: step 1 never waits on it. */
  useEffect(() => { prefetchKnownTokens(); }, []);

  /* Each step is a different form in the same frame, and the frame did not
     move between them: filling Setup to the bottom and pressing Next opened
     Lifecycle & Signing already scrolled past its own first field, so the
     screen looked unchanged apart from the footer and the required "HR
     Lifecycle Event" was off the top of the viewport. (bug #19)

     The page root is scrolled to, rather than window.scrollTo(0,0), because
     this form has lived inside two different scrollers — the page and, on
     lg+, a height-capped shell — and scrollIntoView finds whichever one is
     actually scrolling. `block: 'start'` lands on the header card, so the
     step rail is the first thing read after the move.

     Skipped on the first render: arriving with `location.state.step` set (the
     list's "continue editing" route) should not yank a page the browser has
     already positioned. */
  const pageRef = useRef<HTMLDivElement | null>(null);
  const firstStepRender = useRef(true);
  useEffect(() => {
    if (firstStepRender.current) { firstStepRender.current = false; return; }
    const el = pageRef.current;
    if (!el) return;
    const reduced = typeof window !== 'undefined'
      && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
  }, [step]);

  // Step 1
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [code, setCode] = useState('');
  const [category, setCategory] = useState<EmployeeCategory>('IT');
  const [roleType, setRoleType] = useState<RoleType>('Intern / Trainee');
  const [isMandatory, setIsMandatory]   = useState(true);
  const [requiresSig, setRequiresSig]   = useState(true);
  const [requiresMgr, setRequiresMgr]   = useState(true);
  const [includeAudit, setIncludeAudit] = useState(true);

  // Step 2
  const [triggerPointId, setTriggerPointId] = useState<number | ''>('');
  const [signingMode, setSigningMode] = useState<SigningMode>('Sequential');
  const [signers, setSigners] = useState<SignerRow[]>([
    { role_id: null, designation_id: null, role_name: '', designation_name: '', action: 'Sign', days: 3 },
  ]);

  // Step 3
  const [editorMode, setEditorMode] = useState<'web' | 'word'>('web');
  const [contentHtml, setContentHtml] = useState<string>('');
  const [headerConfig, setHeaderConfig] = useState<HeaderConfig>(DEFAULT_HEADER);
  const [footerConfig, setFooterConfig] = useState<FooterConfig>(DEFAULT_FOOTER);
  const [uploadingDocx, setUploadingDocx] = useState(false);
  // Live PDF pane beside the web editor. Off by default — it renders a real
  // PDF on every (debounced) keystroke, so it is opt-in.
  const [livePreview, setLivePreview] = useState(false);
  // True when Step 3's header/footer was prefilled from the tenant's last
  // template (create only) — drives the "reused / start blank" hint.
  const [brandingFromLast, setBrandingFromLast] = useState(false);
  // The logged-in user's branch identity (name / address / logo), used to seed
  // the letterhead of a template that carries none of its own.
  const [orgIdentity, setOrgIdentity] = useState<OrgIdentity | null>(null);
  /* Set while the template has no letterhead of its own — either never saved
     with one, or still carrying the untouched "Company Name" placeholder copy.
     Such a template adopts the branch's name/logo once it loads. */
  const [headerUnset, setHeaderUnset] = useState(false);
  const [footerUnset, setFooterUnset] = useState(false);
  const [downloadingDocx, setDownloadingDocx] = useState(false);
  const docxRef = useRef<HTMLInputElement | null>(null);

  // Lookups
  const [triggerPoints, setTriggerPoints] = useState<Array<{ id: number; module_name: string; status: string }>>([]);
  // `roles` is kept around so the signing-flow preview can still resolve a
  // label for legacy rows that have `role_id` but no `role_name` set.
  // Designation lookup was dropped along with the designation column.
  const [roles, setRoles]                 = useState<Array<{ id: number; name: string }>>([]);
  const [loadError, setLoadError]         = useState<string | null>(null);

  // ── Load lookups (always — independent of edit-vs-create) ──────────────────
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        /* One call, narrowed to the fields these two dropdowns read:
           /master/roles alone shipped 508 kB of unused columns. (#90) */
        const res = await api
          .get('/master/bulk', { params: { keys: 'trigger_point,roles', fields: 'id,name,module_name,status' } })
          .catch(() => ({ data: { data: {} } }));
        if (cancelled) return;
        const masters     = (res.data as any)?.data ?? {};
        const tps: any[]  = Array.isArray(masters.trigger_point) ? masters.trigger_point : [];
        const rls: any[]  = Array.isArray(masters.roles)         ? masters.roles         : [];
        const isActive = (r: any) => !r.status || String(r.status).toLowerCase() === 'active';
        setTriggerPoints(tps.filter(isActive).map(r => ({ id: r.id, module_name: r.module_name, status: r.status })));
        setRoles(rls.filter(isActive).map(r => ({ id: r.id, name: r.name })));
      } catch { /* lookups are best-effort */ }
    })();
    return () => { cancelled = true; };
  }, []);

  // ── Load the template row (edit mode only) ─────────────────────────────────
  // Independent from lookups so a 403 on /master/roles can't suppress the
  // edit data. Errors surface inline so the user can see what went wrong
  // (the old version silently bounced back to the list).
  useEffect(() => {
    if (!editingId) { setBootstrapping(false); return; }
    let cancelled = false;
    (async () => {
      try {
        setLoadError(null);
        const { data: row } = await api.get<TemplateRow>(`/hr-document-templates/${editingId}`);
        if (cancelled) return;
        if (!row || typeof row !== 'object') {
          throw new Error('Empty response from /hr-document-templates/' + editingId);
        }
        setEditing(row);
        setName(row.name || '');
        setDescription(row.description || '');
        setCode(row.code || '');
        setCategory((row.employee_category as EmployeeCategory) || 'IT');
        setRoleType((row.role_type as RoleType) || 'Intern / Trainee');
        setIsMandatory(!!row.is_mandatory);
        setRequiresSig(!!row.requires_signature);
        setRequiresMgr(!!row.requires_manager_approval);
        setIncludeAudit(!!row.include_in_audit);
        setTriggerPointId(row.trigger_point_id ?? '');
        setSigningMode((row.signing_mode as SigningMode) || 'Sequential');

        // signers can come back as a JSON string (sqlite without cast, manual
        // DB edit, etc.) — be defensive so a stringified value doesn't blank
        // the wizard. Falls back to one empty row if parsing fails.
        let signerArr: SignerRow[] = [];
        const raw = row.signers as any;
        if (Array.isArray(raw)) signerArr = raw as SignerRow[];
        else if (typeof raw === 'string' && raw.trim()) {
          try { const parsed = JSON.parse(raw); if (Array.isArray(parsed)) signerArr = parsed; } catch { /* swallow */ }
        }
        setSigners(signerArr.length
          ? signerArr
          : [{ role_id: null, designation_id: null, role_name: '', designation_name: '', action: 'Sign', days: 3 }]);

        setEditorMode(row.editor_mode || 'web');
        setContentHtml(row.content_html || '');

        // Header / footer — merge over defaults so missing keys (older rows
        // saved before this column existed) still render correctly.
        setHeaderConfig({ ...DEFAULT_HEADER, ...(row.header_config || {}) } as HeaderConfig);
        setFooterConfig({ ...DEFAULT_FOOTER, ...(row.footer_config || {}) } as FooterConfig);
        /* A row saved with the shipped placeholder text ("Company Name") never
           had a letterhead chosen for it — the user just never opened the
           header/footer panel. Treat that as unset so it picks up the branch's
           real name, the same as a template that has no config at all. */
        setHeaderUnset(!row.header_config
          || ((row.header_config.title ?? '').trim() === DEFAULT_HEADER.title
              && !row.header_config.logo_path && !row.header_config.logo_url));
        setFooterUnset(!row.footer_config
          || (row.footer_config.text ?? '').trim() === DEFAULT_FOOTER.text.trim());
      } catch (err: any) {
        if (cancelled) return;
        const msg = err?.response?.data?.message
          || (err?.response?.status === 404 ? 'Template not found or you do not have access to it.'
              : err?.response?.status === 403 ? 'You do not have permission to view this template.'
              : err?.message || 'Could not load template');
        console.error('[doc-templates] load failed', editingId, err);
        setLoadError(msg);
        toast.error('Could not load template', msg);
      } finally {
        if (!cancelled) setBootstrapping(false);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingId]);

  // ── Prefill header/footer from the last template (create only) ────────────
  // Reuse the tenant's most recent letterhead so a new template doesn't require
  // re-uploading the logo / re-typing the footer every time. Still fully
  // editable, and resettable to blank via the Step 3 hint.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { data } = await api.get('/hr-document-templates/last-branding');
        if (cancelled || !data) return;
        const org: OrgIdentity | null = data.org?.name || data.org?.logo_url ? data.org : null;
        setOrgIdentity(org);
        // Copying the previous template's letterhead is a NEW-template
        // convenience; editing one must never have its saved design replaced.
        if (editingId) return;
        /* Previous template's letterhead wins — it is this tenant's real one,
           already adjusted. Only when there is none do we fall back to the
           branch's own name + logo. */
        if (data.header_config) {
          setHeaderConfig({ ...DEFAULT_HEADER, ...data.header_config } as HeaderConfig);
          setBrandingFromLast(true);
        } else if (org) {
          setHeaderConfig(headerFromOrg(org));
        }
        if (data.footer_config) {
          setFooterConfig({ ...DEFAULT_FOOTER, ...data.footer_config } as FooterConfig);
        } else if (org) {
          setFooterConfig(footerFromOrg(org));
        }
      } catch { /* no previous template — keep the blank defaults */ }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingId]);

  /* Sample values for the sidebar's Organization tokens, so the user can see
     WHOSE name/address/logo the placeholder will print before inserting it. */
  const orgTokenPreviews = useMemo(() => {
    if (!orgIdentity) return undefined;
    const out: Record<string, string> = {};
    if (orgIdentity.name)     out['{{CompanyName}}']    = orgIdentity.name;
    if (orgIdentity.address)  out['{{CompanyAddress}}'] = orgIdentity.address;
    if (orgIdentity.logo_url) out['{{CompanyLogo}}']    = 'your branch logo';
    return Object.keys(out).length ? out : undefined;
  }, [orgIdentity]);

  // ── Seed an empty letterhead from the branch ──────────────────────────────
  // Runs after both the template row and the org identity have landed (they
  // are fetched in parallel, so neither can seed on its own).
  useEffect(() => {
    if (!orgIdentity || !(orgIdentity.name || orgIdentity.logo_url)) return;
    if (headerUnset) { setHeaderConfig(headerFromOrg(orgIdentity)); setHeaderUnset(false); }
    if (footerUnset) { setFooterConfig(footerFromOrg(orgIdentity)); setFooterUnset(false); }
  }, [orgIdentity, headerUnset, footerUnset]);

  // ── Auto-preview the code when category/role change (create only) ─────────
  useEffect(() => {
    if (editingId) return;
    let cancelled = false;
    (async () => {
      try {
        const { data } = await api.get('/hr-document-templates/next-code', {
          params: { employee_category: category, role_type: roleType },
        });
        if (!cancelled) setCode(data?.code || '');
      } catch {
        if (!cancelled) setCode('');
      }
    })();
    return () => { cancelled = true; };
  }, [editingId, category, roleType]);

  // ── Validation ─────────────────────────────────────────────────────────────
  // Every "Sign" signer configured in Step 2 must have its {{SignerNSign}}
  // placeholder somewhere in the design — otherwise, at signing time the person
  // is in the workflow but has no spot to sign. Returns the signers still
  // missing a signature placeholder.
  const missingSignerSlots = (): string[] => {
    if (!requiresSig) return [];
    const html = contentHtml || '';
    const out: string[] = [];
    signers.forEach((s, i) => {
      if ((s.action || 'Sign').toString().toLowerCase() !== 'sign') return;
      const n = i + 1;
      if (!html.includes(`{{Signer${n}Sign}}`)) out.push(s.role_name?.trim() || `Signer ${n}`);
    });
    return out;
  };

  const validateStep = (s: number): boolean => {
    const e: Record<string, string> = {};
    if (s === 1) {
      if (!name.trim()) e.name = 'Template name is required';
      // Backstop for the maxLength on the input — a paste can still land a
      // longer value in some browsers, and an over-long name breaks the card
      // and list layouts downstream.
      else if (name.trim().length > TEMPLATE_NAME_MAX) e.name = `Template Name cannot exceed ${TEMPLATE_NAME_MAX} characters.`;
      if (!category) e.employee_category = 'Required';
      if (!roleType) e.role_type = 'Required';
    }
    if (s === 2) {
      if (!triggerPointId) e.trigger_point_id = 'Select a lifecycle event';
      // Signing workflow must have at least one signer with a role selected —
      // a blank signer row (the default) doesn't count. The form seeds one
      // empty row, so length alone isn't enough to guarantee a real role.
      if (requiresSig) {
        const hasRole = signers.some(s =>
          (s.role_name && s.role_name.trim() !== '')
          || s.role_id != null
          || (s.designation_name && s.designation_name.trim() !== '')
          || s.designation_id != null
        );
        if (!hasRole) e.signers = 'Add at least one signer and select its role';
      }
    }
    if (s === 3) {
      const missing = missingSignerSlots();
      if (missing.length) {
        e.signers_placeholders = `Add a signature placeholder for each signer in the design: ${missing.join(', ')}.`;
      }
    }
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const handleNext = () => { if (validateStep(step)) setStep(s => Math.min(STEPS.length, s + 1)); };
  const handleBack = () => setStep(s => Math.max(1, s - 1));

  // ── Save helpers ───────────────────────────────────────────────────────────
  const buildPayload = (status: DocStatus | null) => {
    const payload: Record<string, any> = {
      name: name.trim(),
      description,
      employee_category: category,
      role_type: roleType,
      // Document Type field was removed from step 1 — leave the column null on
      // create. Edits preserve whatever value already existed.
      ...(editing?.doc_type ? { doc_type: editing.doc_type } : {}),
      trigger_point_id: triggerPointId || null,
      is_mandatory: isMandatory ? 1 : 0,
      requires_signature: requiresSig ? 1 : 0,
      requires_manager_approval: requiresMgr ? 1 : 0,
      include_in_audit: includeAudit ? 1 : 0,
      signing_mode: signingMode,
      signers,
      editor_mode: editorMode,
      content_html: contentHtml,
      header_config: headerConfig,
      footer_config: footerConfig,
    };
    if (status) payload.status = status;
    return payload;
  };

  const handleSubmit = async (asDraft: boolean) => {
    /* A draft skips the checks for steps the user has not reached — that is what
       makes it a draft — but NOT the step they are standing on.
       Two reasons. It saved from an untouched step 2 with no trigger and no
       signers, which reads as nothing happening even though a toast says
       "saved". And the payload is built from the whole form, so that save wrote
       trigger_point_id: null and signers: [] over whatever the template already
       had — a draft save could quietly erase a finished signing workflow.
       Validating just the current step keeps partial work savable while making
       it impossible to save a step you have left blank.

       Steps 1-2 only. Step 3's rule is "every signer has a signature
       placeholder in the design", which is a completeness check for PUBLISHING
       — it protects no stored data, and applying it here blocked the exact
       thing a step-3 draft is for: parking an uploaded DOCX before the
       placeholders have been dropped in. */
    if (asDraft && step <= 2 && !validateStep(step)) return;
    if (!asDraft && !validateStep(1)) { setStep(1); return; }
    if (!asDraft && !validateStep(2)) { setStep(2); return; }
    // Block publishing a template whose signers have no signature spot in the
    // design — you'd configure a signer who then can't actually sign.
    if (!asDraft && !validateStep(3)) {
      setStep(3);
      const missing = missingSignerSlots();
      toast.error(
        'Add a signature spot for every signer',
        missing.length
          ? `Insert the signature placeholder for: ${missing.join(', ')}. Use the “Workflow Signers” panel to drop {{Signer N Sign}} into the design.`
          : 'Each signer needs a signature placeholder in the template design.',
      );
      return;
    }
    setSaving(true);
    try {
      const payload = buildPayload(asDraft ? 'Draft' : 'Active');
      const url = editing ? `/hr-document-templates/${editing.id}` : '/hr-document-templates';
      const { data } = editing
        ? await api.put(url, payload)
        : await api.post(url, payload);
      toast.success(asDraft ? 'Saved as draft' : (editing ? 'Template updated' : 'Template created'),
        `${data.code || data.id} saved.`);
      /* After a successful DRAFT create, swap to the edit URL so the DOCX
         download/upload buttons (which need a saved row) light up — the user
         is still working, they just now have a row to hang files off.
         `asDraft` is the part that was missing: without it this branch caught
         EVERY new template, so Publish saved the row, redirected to
         .../{id}/edit and left the user sitting on Step 3 of a wizard they had
         just finished. The list was unreachable except by pressing Back. */
      if (!editing && data?.id && asDraft) {
        navigate(`/hr/doc-templates/${data.id}/edit`, { replace: true, state: { step } });
        setEditing(data);
      } else if (!asDraft) {
        // Publish (new) or Update (existing) — the wizard is done, go to the list.
        navigate('/hr/doc-templates');
      }
      /* A draft save STAYS on the form. It used to navigate back to the list,
         so saving a draft from step 2 threw the user out of the wizard mid-edit
         — which reads as the form closing on you rather than saving. Only
         Publish / Update finishes and leaves. */
    } catch (err: any) {
      if (err?.response?.status === 422 && err?.response?.data?.errors) {
        const serverErrs = err.response.data.errors as Record<string, string | string[]>;
        const mapped: Record<string, string> = {};
        for (const k of Object.keys(serverErrs)) {
          const v = serverErrs[k];
          mapped[k] = Array.isArray(v) ? String(v[0]) : String(v);
        }
        setErrors(mapped);
        toast.error('Validation failed', 'Please fix the highlighted fields.');
      } else {
        toast.error('Could not save', err?.response?.data?.message || 'Please try again.');
      }
    } finally {
      setSaving(false);
    }
  };

  // ── DOCX actions ───────────────────────────────────────────────────────────
  // Make sure a server-side row exists so the DOCX has something to attach to.
  // If the template hasn't been saved yet, auto-create it as a Draft instead of
  // forcing the user to click "Save as Draft" first.
  const ensureSavedDraft = async (opts?: { skipNavigate?: boolean }): Promise<TemplateRow | null> => {
    // The backend needs at least the Step 1 basics to create/update a row.
    if (!validateStep(1)) {
      setStep(1);
      toast.error('Add the basics first', 'Fill in the template name, category and role before uploading a DOCX.');
      return null;
    }
    try {
      // Persist the CURRENT form state (incl. a just-uploaded header logo) so
      // the download/upload reflects what's on screen — previously this returned
      // the cached `editing` row, so a logo added after the last save never made
      // it into the rendered Word file. Pass no status to avoid downgrading an
      // Active template back to Draft on an existing row.
      if (editing) {
        const { data } = await api.put(`/hr-document-templates/${editing.id}`, buildPayload(null));
        setEditing(data);
        return data as TemplateRow;
      }
      const { data } = await api.post('/hr-document-templates', buildPayload('Draft'));
      setEditing(data);
      // NOTE: navigation to /edit is deliberately NOT done here when
      // skipNavigate is set. On a NEW template the first DOCX upload/download
      // calls this, and navigating immediately swaps the route param, which
      // re-runs the bootstrap fetch and resets contentHtml to empty WHILE the
      // upload is still in flight — clobbering the just-extracted content (the
      // "first upload shows nothing, second works" bug). Callers that pass
      // skipNavigate perform the navigation AFTER their operation completes.
      if (!opts?.skipNavigate) {
        navigate(`/hr/doc-templates/${data.id}/edit`, { replace: true, state: { step } });
      }
      return data as TemplateRow;
    } catch (err: any) {
      toast.error('Could not save draft', err?.response?.data?.message || 'Please try again.');
      return null;
    }
  };

  const downloadDocx = async () => {
    if (downloadingDocx) return;            // ignore repeat clicks while in flight
    // Flip the loader on FIRST so it covers the whole operation — the draft
    // auto-save (PUT) AND the blob download — and keeps the button disabled
    // so the user can't fire multiple download requests.
    setDownloadingDocx(true);
    // Whether we're on a brand-new (unsaved) template. If so, defer the
    // /edit navigation until AFTER the download so the mid-flight route change
    // can't reset the page (see ensureSavedDraft's skipNavigate note).
    const wasNew = !editing;
    let row;
    try {
      row = await ensureSavedDraft({ skipNavigate: true });
    } catch {
      setDownloadingDocx(false);
      return;
    }
    if (!row) { setDownloadingDocx(false); return; }
    try {
      const resp = await api.get(`/hr-document-templates/${row.id}/download`, { responseType: 'blob' });
      const url = URL.createObjectURL(new Blob([resp.data]));
      const a = document.createElement('a');
      a.href = url;
      a.download = `${row.code || 'template'}.docx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      if (wasNew) navigate(`/hr/doc-templates/${row.id}/edit`, { replace: true, state: { step } });
    } catch (err: any) {
      toast.error('Could not download', err?.response?.data?.message || 'Please try again.');
    } finally {
      setDownloadingDocx(false);
    }
  };

  const uploadDocx = async (file: File) => {
    // Flip the loader on FIRST so it covers the whole operation — the draft
    // auto-save (PUT) AND the upload/parse (POST) — not just the POST.
    setUploadingDocx(true);
    // New/unsaved template? Defer the /edit navigation until AFTER the upload.
    // Navigating first (the old behaviour) swapped the route param mid-upload,
    // re-ran the bootstrap fetch, and reset contentHtml to empty just as the
    // extracted content arrived — so the first upload showed nothing and only a
    // second upload (draft already existed → no navigation) worked. (QA)
    const wasNew = !editing;
    let row;
    try {
      row = await ensureSavedDraft({ skipNavigate: true });
    } catch {
      setUploadingDocx(false);
      return;
    }
    if (!row) { setUploadingDocx(false); return; }
    const fd = new FormData();
    fd.append('docx', file);
    try {
      const { data } = await api.post(`/hr-document-templates/${row.id}/upload-docx`, fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      // Upload replaces the BODY CONTENT only. Header / footer / logo are
      // managed in-app and are intentionally not touched by the Word round-trip,
      // so we deliberately do NOT read header_config / footer_config back here.
      setContentHtml(data.content_html || '');
      setEditorMode('word');
      setEditing(data);
      // content_extracted === false → the file was stored but its body couldn't
      // be read (kept the previous content), so tell the user rather than let
      // them think the upload silently did nothing.
      if (data.content_extracted === false) {
        toast.error('DOCX uploaded, but content could not be read',
          `${data.docx_original_name} was saved, but its text couldn't be extracted (it may use content controls, text boxes, or be image-only). The preview kept the previous content.`);
      } else {
        toast.success('Revised DOCX uploaded', `Imported ${data.docx_original_name}.`);
      }
      // Now that the upload has landed and content is set, move the URL to
      // /edit. The bootstrap re-fetch this triggers reads the row we just
      // saved (content already persisted), so it can't clobber anything.
      if (wasNew) navigate(`/hr/doc-templates/${row.id}/edit`, { replace: true, state: { step } });
    } catch (err: any) {
      toast.error('Could not upload', err?.response?.data?.message || 'Please try again.');
    } finally {
      setUploadingDocx(false);
    }
  };

  // ── Signer mutators ────────────────────────────────────────────────────────
  const addSigner = () => setSigners(arr => [...arr, { role_id: null, designation_id: null, role_name: '', designation_name: '', action: 'Sign', days: 3 }]);
  const updateSigner = (i: number, patch: Partial<SignerRow>) => setSigners(arr => arr.map((s, j) => j === i ? { ...s, ...patch } : s));
  const removeSigner = (i: number) => setSigners(arr => arr.filter((_, j) => j !== i));

  const previewSigners = useMemo(() => signers.map(s => ({
    label: signerRoleLabel(s.role_name) || (s.role_id ? roles.find(r => r.id === s.role_id)?.name : '') || 'Unassigned',
    action: s.action || 'Sign',
  })), [signers, roles]);

  // ── Render ─────────────────────────────────────────────────────────────────
  if (bootstrapping) {
    return (
      <div className="rec-page tpl-form-page">
        {/* Header bar shimmer. On a NEUTRAL surface, not the purple gradient —
            the shimmer's own light sheen washed out over the gradient and read
            as a broken header rather than a loading state. */}
        <Card className="mb-3" style={{ borderRadius: 14, overflow: 'hidden' }}>
          <div style={{ padding: '16px 22px', background: 'var(--vz-card-bg, #fff)', borderBottom: '1px solid #eef0f6' }}>
            <div className="d-flex align-items-center gap-3">
              <Shimmer width={44} height={44} radius={12} />
              <div className="flex-grow-1">
                <Shimmer height={18} width="38%" />
                <div style={{ height: 6 }} />
                <Shimmer height={11} width="22%" />
              </div>
            </div>
          </div>
          <CardBody>
            <div className="d-flex align-items-center gap-4 flex-wrap">
              {[0, 1, 2].map(i => (
                <div key={i} className="d-flex align-items-center gap-2">
                  <Shimmer width={30} height={30} radius={999} />
                  <Shimmer height={12} width={90} />
                </div>
              ))}
            </div>
          </CardBody>
        </Card>
        {/* Form body shimmer — a grid of label + field rows. */}
        <Card style={{ borderRadius: 14, position: 'relative' }}>
          <CardBody>
            <div className="row g-4">
              {Array.from({ length: 6 }).map((_, i) => (
                <div className="col-md-6" key={i}>
                  <Shimmer height={11} width="35%" />
                  <div style={{ height: 8 }} />
                  <Shimmer height={40} radius={8} />
                </div>
              ))}
              <div className="col-12">
                <Shimmer height={11} width="20%" />
                <div style={{ height: 8 }} />
                <Shimmer height={120} radius={10} />
              </div>
            </div>
          </CardBody>
        </Card>
      </div>
    );
  }

  // Fetched but failed — show the actual error so the user can see why the
  // form is empty (instead of silently rendering blank fields).
  if (editingId && !editing && loadError) {
    return (
      <div className="rec-page" style={{ padding: 24 }}>
        <Card>
          <CardBody>
            <div className="d-flex align-items-start gap-3">
              <i className="ri-error-warning-line" style={{ fontSize: 28, color: '#ef4444' }} />
              <div className="flex-grow-1">
                <h5 className="mb-1">Could not load template #{editingId}</h5>
                <div style={{ fontSize: 13, color: '#6b7280' }}>{loadError}</div>
              </div>
              <button type="button" onClick={() => navigate('/hr/doc-templates')}
                style={{ padding: '7px 14px', background: '#6366f1', border: 0, borderRadius: 8, color: '#fff', fontWeight: 600, cursor: 'pointer' }}>
                Back to list
              </button>
            </div>
          </CardBody>
        </Card>
      </div>
    );
  }

  return (
    <div className="rec-page tpl-form-page" ref={pageRef}>
      <TplFormDarkStyles />
      {/* Header bar — replaces the modal's gradient strip */}
      <Card className="mb-3" style={{ borderRadius: 14, overflow: 'hidden' }}>
        <div style={{ padding: '16px 22px', background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 60%, #a855f7 100%)' }}>
          <div className="d-flex align-items-center justify-content-between gap-3 flex-wrap">
            <div className="d-flex align-items-center gap-3 min-w-0">
              <span style={{ width: 38, height: 38, borderRadius: 11, background: 'rgba(255,255,255,0.18)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                <i className="ri-file-text-line" style={{ fontSize: 19, color: '#fff' }} />
              </span>
              <div>
                <h4 className="fw-bold mb-0" style={{ fontFamily: 'var(--font-sans)', fontSize: 17, lineHeight: 1.2, color: '#fff' }}>{editing ? 'Edit Template' : 'Add New Template'}</h4>
                {/* Fixed: what the module is for. The step and its own
                    subtitle are the stepper's whole job, just below. */}
                <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.85)' }}>
                  Manage standardized documents and workflows across the employee lifecycle
                </div>
              </div>
            </div>
            {/* Back sits on the RIGHT, with the step pill — the left of the bar
                is the page's identity (icon, title, step count) and an escape
                hatch wedged in front of it read as part of that title. */}
            <div className="d-flex align-items-center gap-2 flex-shrink-0">
              {/* The step name is already in the subtitle and again in the
                  stepper below; a third copy beside Back said nothing. */}
              {/* The shared .frm-cstrip-back pill (resources/css/app.css), same as
                  Trigger Point Master and the other masters — a labelled button
                  rather than a bare arrow, so the way out of a 3-step wizard is
                  readable rather than guessed. Sized down to sit beside the step
                  pill in this narrower gradient bar. */}
              <Tooltip label="Back to templates">
                <button type="button" className="frm-cstrip-back tpl-head-back"
                  onClick={() => navigate('/hr/doc-templates')}>
                  <i className="ri-arrow-left-line" />
                  Back
                </button>
              </Tooltip>
            </div>
          </div>
        </div>

        {/* Step indicator */}
        <div className="tpl-step-strip" style={{ padding: '14px 22px', background: '#fff' }}>
          {/* Half the row (6 of 12) on wide screens: stretched over the full
              width the rails grew longer than the steps they join. */}
          <div className="tpl-stepper d-flex align-items-center" style={{ gap: 0, width: '50%', minWidth: 560 }}>
            {STEPS.map((s, i) => {
              const active = step === s.key;
              const done = step > s.key;
              return (
                <Fragment key={s.key}>
                  <button type="button"
                    onClick={() => { if (done || active) setStep(s.key); }}
                    disabled={!done && !active}
                    className={`tpl-step-btn d-inline-flex align-items-center${active ? ' is-active' : done ? ' is-done' : ' is-todo'}`}
                    style={{ gap: 10, padding: '4px 6px', border: 0, background: 'transparent', flexShrink: 0,
                      color: active ? '#4338ca' : (done ? '#6366f1' : '#9ca3af'),
                      cursor: (done || active) ? 'pointer' : 'default' }}>
                    <span className={`tpl-step-circle${active ? ' is-active' : done ? ' is-done' : ' is-todo'}`}
                      style={{ width: 30, height: 30, borderRadius: '50%', flexShrink: 0,
                      background: active ? '#4338ca' : (done ? '#6366f1' : '#eef2f7'),
                      color: (active || done) ? '#fff' : '#94a3b8',
                      border: active ? '3px solid #c7d2fe' : 'none',
                      boxShadow: active ? '0 2px 6px rgba(67,56,202,.35)' : 'none',
                      display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                      fontSize: 12.5, fontWeight: 700 }}>
                      {done ? <i className="ri-check-line" /> : s.key}
                    </span>
                    <div style={{ textAlign: 'left' }}>
                      <div style={{ fontSize: 13, fontWeight: 700, lineHeight: 1.15 }}>{s.label}</div>
                      <div style={{ fontSize: 11, opacity: 0.75, lineHeight: 1.2 }}>{s.sub}</div>
                    </div>
                  </button>
                  {i < STEPS.length - 1 && (
                    /* The rail takes whatever is left, so the three steps sit
                       evenly across the strip and the rail reaches the next
                       circle. Filled once the step it leaves is done. */
                    <div aria-hidden style={{ flex: '1 1 auto', minWidth: 24, height: 2, margin: '0 14px',
                      borderRadius: 2, background: done ? '#6366f1' : '#e5e7eb' }} />
                  )}
                </Fragment>
              );
            })}
          </div>
        </div>
      </Card>

      {/* Body */}
      <Card style={{ borderRadius: 14 }}>
        {/* Less air on top: the stepper card sits directly above, and Step 03
            opens on its own titled header, so 22px left a visible gap between
            two things that read as one stack. */}
        <CardBody style={{ padding: '12px 22px 22px' }}>
          {step === 1 && (
            <Step1
              name={name} setName={setName}
              description={description} setDescription={setDescription}
              code={code}
              category={category} setCategory={setCategory}
              roleType={roleType} setRoleType={setRoleType}
              isMandatory={isMandatory} setIsMandatory={setIsMandatory}
              requiresSig={requiresSig} setRequiresSig={setRequiresSig}
              requiresMgr={requiresMgr} setRequiresMgr={setRequiresMgr}
              includeAudit={includeAudit} setIncludeAudit={setIncludeAudit}
              errors={errors}
            />
          )}
          {step === 2 && (
            <Step2
              triggerPoints={triggerPoints}
              triggerPointId={triggerPointId} setTriggerPointId={setTriggerPointId}
              signingMode={signingMode} setSigningMode={setSigningMode}
              signers={signers}
              addSigner={addSigner} updateSigner={updateSigner} removeSigner={removeSigner}
              previewSigners={previewSigners}
              errors={errors}
              setup={{ name, code, description, category, roleType, isMandatory, requiresSig, requiresMgr, includeAudit }}
            />
          )}
          {step === 3 && (
            <Step3
              editorMode={editorMode} setEditorMode={setEditorMode}
              contentHtml={contentHtml} setContentHtml={setContentHtml}
              headerConfig={headerConfig} setHeaderConfig={setHeaderConfig}
              footerConfig={footerConfig} setFooterConfig={setFooterConfig}
              signers={signers}
              slotError={errors.signers_placeholders}
              editingId={editing?.id || null}
              docxRef={docxRef}
              onDownloadDocx={downloadDocx}
              onUploadDocx={uploadDocx}
              uploadingDocx={uploadingDocx}
              downloadingDocx={downloadingDocx}
              brandingFromLast={brandingFromLast}
              tokenPreviews={orgTokenPreviews}
              livePreview={livePreview} setLivePreview={setLivePreview}
              /* Resets to THIS branch's letterhead rather than the shipped
                 "Company Name" copy — that placeholder is never what the user
                 wants, and it used to be one click away from going out. */
              onResetBranding={() => {
                const org = orgIdentity && (orgIdentity.name || orgIdentity.logo_url) ? orgIdentity : null;
                setHeaderConfig(org ? headerFromOrg(org) : DEFAULT_HEADER);
                setFooterConfig(org ? footerFromOrg(org) : DEFAULT_FOOTER);
                setBrandingFromLast(false);
              }}
            />
          )}
        </CardBody>

        {/* While a save is in flight nothing on this page is clickable.
            Disabling the footer buttons alone was not enough: the form fields,
            the step tabs and the signer rows all stayed live, so a value could
            be changed after the payload had been built and the user would be
            looking at a form that no longer matched what was being written. */}
        {/* The scrim and its pill are classed, not inline-styled, for the same
            reason .tpl-btn-ghost is (CBC #46): an inline declaration cannot be
            reached by the dark-theme rules below, so a white veil over a white
            card stayed white over the dark one. */}
        {saving && (
          <div className="tpl-saving-veil">
            <div className="tpl-saving-pill">
              <Spin /> Saving…
            </div>
          </div>
        )}

        {/* Footer */}
        <div className="tpl-form-footer" style={{ padding: 14, borderTop: '1px solid #e5e7eb', background: '#f9fafb', display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 8, borderRadius: '0 0 14px 14px' }}>
          {/* Save as Draft sits WITH the other actions, not opposite them: it
              is one of the ways out of this form, and a lone button on the far
              left read as a different kind of control. (#188) */}
          <div className="d-flex gap-2 align-items-center">
            <button type="button" onClick={() => handleSubmit(true)} disabled={saving}
              className="tpl-btn-ghost"
              style={{ height: 40, padding: '0 16px', borderRadius: 8, fontSize: 12.5, fontWeight: 600, cursor: 'pointer' }}>
              {saving ? <><Spin /> Saving…</> : <><i className="ri-draft-line me-1" /> Save as Draft</>}
            </button>
            <button type="button" onClick={() => navigate('/hr/doc-templates')} disabled={saving}
              className="tpl-btn-ghost"
              /* Palette lives in .tpl-btn-ghost — see the dark-mode note there. */
              style={{ height: 40, padding: '0 16px', borderRadius: 8, fontSize: 12.5, fontWeight: 600, cursor: 'pointer' }}>
              Cancel
            </button>
            <button type="button" onClick={handleBack} disabled={step === 1 || saving}
              className="tpl-btn-ghost"
              style={{ height: 40, padding: '0 16px', borderRadius: 8, fontSize: 12.5, fontWeight: 600, cursor: step === 1 ? 'default' : 'pointer' }}>
              ← Back
            </button>
            {step < STEPS.length ? (
              <button type="button" onClick={handleNext} disabled={saving}
                className="tpl-btn-next"
                style={{ height: 40, padding: '0 18px', borderRadius: 8, fontSize: 12.5, fontWeight: 600, cursor: 'pointer' }}>
                Next →
              </button>
            ) : (
              <button type="button" onClick={() => handleSubmit(false)} disabled={saving}
                className="tpl-btn-publish"
                style={{ padding: '8px 18px', borderRadius: 8, fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>
                {saving ? <><Spin /> Saving…</> : (editing ? 'Update Template' : 'Publish Template')}
              </button>
            )}
          </div>
        </div>
      </Card>
    </div>
  );
}

/* ── Step 1 — Setup ────────────────────────────────────────────────────────── */
function Step1(props: {
  name: string; setName: (v: string) => void;
  description: string; setDescription: (v: string) => void;
  code: string;
  category: EmployeeCategory; setCategory: (v: EmployeeCategory) => void;
  roleType: RoleType; setRoleType: (v: RoleType) => void;
  isMandatory: boolean; setIsMandatory: (v: boolean) => void;
  requiresSig: boolean; setRequiresSig: (v: boolean) => void;
  requiresMgr: boolean; setRequiresMgr: (v: boolean) => void;
  includeAudit: boolean; setIncludeAudit: (v: boolean) => void;
  errors: Record<string, string>;
}) {
  return (
    <>
      {/* Employee category — full-width band, three cards across. */}
      <section className="tpl-section" style={sectionStyle}>
        <SectionHead icon="ri-group-2-line" n={1} title="Employee Category"
          sub="Select the category for which this template will be applicable." />
        <div className="row g-2">
          {CATEGORIES.map(c => (
            <div key={c.value} className="col-md-4">
              <PickCard icon={c.icon} label={c.label}
                active={props.category === c.value}
                onClick={() => props.setCategory(c.value)} />
            </div>
          ))}
        </div>
      </section>

      {/* Role / designation — full-width band, six levels across. */}
      <section className="tpl-section" style={sectionStyle}>
        <SectionHead icon="ri-shield-user-line" n={2} title="Role / Designation Type"
          sub="Select the role or designation type for this template." />
        <div className="row g-2">
          {ROLE_TYPES.map(r => (
            <div key={r.value} className="col-lg-2 col-md-4 col-sm-6">
              <PickCard icon={r.icon} label={r.label} compact
                active={props.roleType === r.value}
                onClick={() => props.setRoleType(r.value)} />
            </div>
          ))}
        </div>
        {props.errors.role_type && <div style={errMsg}>{props.errors.role_type}</div>}
      </section>

      {/* Bottom row — two columns: basic info (left) + settings (right). The
          row uses align-items: stretch so both cards rise to the same height. */}
      <div className="row g-2 align-items-stretch">
        <div className="col-lg-7">
          <section className="tpl-section" style={{ ...sectionStyle, marginBottom: 0, height: '100%' }}>
            <SectionHead icon="ri-file-text-line" n={3} title="Basic Information"
              sub="Provide the basic details for this HR template." />
            <div className="mb-2 row g-2 tpl-name-code">
              <div className="col-md-6">
                <label className="tpl-field-label" style={fieldLabel}>Template Name <span style={req}>*</span></label>
                {/* Hard-capped at 100 chars: maxLength blocks typing past it, and
                    the slice covers a paste that overshoots. */}
                <input type="text" value={props.name}
                  onChange={e => props.setName(e.target.value.slice(0, TEMPLATE_NAME_MAX))}
                  maxLength={TEMPLATE_NAME_MAX}
                  placeholder="e.g. Internship Offer Letter (November)"
                  className="tpl-input"
                  style={inputStyle(!!props.errors.name)} />
                <div className="d-flex align-items-center justify-content-between gap-2" style={{ marginTop: 4 }}>
                  <div>{props.errors.name && <div style={{ ...errMsg, marginTop: 0 }}>{props.errors.name}</div>}</div>
                  <div className="tpl-hint" style={{ fontSize: 11, color: props.name.length >= TEMPLATE_NAME_MAX ? '#dc2626' : '#9ca3af' }}>
                    {props.name.length}/{TEMPLATE_NAME_MAX}
                  </div>
                </div>
              </div>
              <div className="col-md-6">
                <label className="tpl-field-label" style={fieldLabel}>Template Code <span style={req}>*</span></label>
                <input type="text" value={props.code} readOnly
                  className="tpl-code-field"
                  style={{ ...inputStyle(false), background: '#f1f5ff', color: '#4338ca', fontFamily: 'monospace', fontWeight: 700, border: '1px solid #dbe1fb' }} />
                <div className="tpl-hint" style={{ fontSize: 11, color: '#9ca3af', marginTop: 4 }}>Auto-generated per category + role.</div>
              </div>
            </div>
            <div>
              <label className="tpl-field-label" style={fieldLabel}>Description</label>
              <textarea value={props.description}
                onChange={e => props.setDescription(e.target.value.slice(0, DESCRIPTION_MAX))}
                maxLength={DESCRIPTION_MAX}
                placeholder="Short note describing when this template is used…"
                rows={4} className="tpl-input" style={{ ...inputStyle(false), resize: 'vertical', minHeight: 88 }} />
              <div className="tpl-hint d-flex justify-content-end" style={{ fontSize: 11, marginTop: 4, color: props.description.length >= DESCRIPTION_MAX ? '#dc2626' : '#9ca3af' }}>
                {props.description.length}/{DESCRIPTION_MAX}
              </div>
            </div>
          </section>
        </div>

        <div className="col-lg-5">
          <section className="tpl-section" style={{ ...sectionStyle, marginBottom: 0, height: '100%' }}>
            <SectionHead icon="ri-settings-4-line" n={4} title="Settings"
              sub="Configure additional settings for this template." />
            <Toggle icon="ri-file-list-3-line" on={props.isMandatory}  setOn={props.setIsMandatory}  title="Mandatory Document"          sub="Must be completed as part of onboarding/offboarding." />
            <Toggle icon="ri-quill-pen-line"   on={props.requiresSig}  setOn={props.setRequiresSig}  title="Requires Employee Signature" sub="Digital or physical signature required." />
            <Toggle icon="ri-user-follow-line" on={props.requiresMgr}  setOn={props.setRequiresMgr}  title="Requires Manager Approval"   sub="Manager must review and approve before sending." />
            <Toggle icon="ri-history-line"     on={props.includeAudit} setOn={props.setIncludeAudit} title="Include in Audit Trail"      sub="Track all generation and signing events." />
          </section>
        </div>
      </div>
    </>
  );
}

/* Every Step 01 section opens the same way: a tile, a numbered title and one
   line saying what the section is for. */
function SectionHead({ icon, n, title, sub, required }: { icon: string; n: number; title: string; sub: string; required?: boolean }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 9 }}>
      <span style={{ ...cardHeadTile, width: 30, height: 30, borderRadius: 9, fontSize: 15 }}>
        <i className={icon} />
      </span>
      <div style={{ minWidth: 0 }}>
        {/* The class matters: the colour below is an inline style, which dark
            mode cannot reach, so in dark the numbered title ("1. Employee
            Category", "3. Basic Information") was near-black ink on a dark
            card — present but unreadable. `.tpl-card-head-title` is the hook
            the dark block already uses for exactly this. */}
        <div className="tpl-card-head-title" style={{ fontFamily: 'var(--font-sans)', fontSize: 13.5, fontWeight: 700, color: '#111827', lineHeight: 1.25 }}>
          {n}. {title} {required && <span style={req}>*</span>}
        </div>
        <div style={{ fontSize: 11.5, color: '#9ca3af' }}>{sub}</div>
      </div>
    </div>
  );
}

/* A choice card: icon left, label, and the state on the right where the eye
   ends up. The old card stacked them centred, so with six across the labels
   wrapped and nothing showed which was chosen except a tint. */
function PickCard({ icon, label, active, onClick, compact }: { icon: string; label: string; active: boolean; onClick: () => void; compact?: boolean }) {
  return (
    <button type="button" onClick={onClick}
      className={`tpl-pick-card${active ? ' is-active' : ''}`}
      style={{
        width: '100%', padding: compact ? '8px 10px' : '9px 12px', borderRadius: 10,
        display: 'flex', alignItems: 'center', gap: compact ? 8 : 10, textAlign: 'left',
        border: '1.5px solid ' + (active ? '#6366f1' : '#e5e7eb'),
        background: active ? '#eef2ff' : '#fff',
        cursor: 'pointer', transition: 'all .15s ease',
      }}>
      <span className="tpl-pick-card-tile" style={{
        width: compact ? 26 : 28, height: compact ? 26 : 28, borderRadius: 8, flex: '0 0 auto',
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        fontSize: compact ? 15 : 17,
        background: active ? '#e0e7ff' : '#f1f5f9', color: active ? '#4338ca' : '#64748b',
      }}>
        <i className={icon} />
      </span>
      <span className="tpl-pick-card-label" style={{ flex: 1, minWidth: 0, fontWeight: 700, fontSize: compact ? 11.5 : 13, color: active ? '#4338ca' : '#374151', lineHeight: 1.25 }}>{label}</span>
      {active
        ? <i className="ri-checkbox-circle-fill" style={{ fontSize: 16, color: '#4f46e5', flex: '0 0 auto' }} />
        : <span style={{ width: 14, height: 14, borderRadius: '50%', border: '1.5px solid #d1d5db', flex: '0 0 auto' }} />}
    </button>
  );
}

function Toggle({ on, setOn, title, sub, icon }: { on: boolean; setOn: (v: boolean) => void; title: string; sub: string; icon: string }) {
  return (
    <label className="tpl-toggle" style={{ display: 'flex', alignItems: 'flex-start', gap: 9, padding: '8px 10px', border: '1px solid #e5e7eb', borderRadius: 8, marginBottom: 6, background: '#fff', cursor: 'pointer' }}>
      <input type="checkbox" checked={on} onChange={e => setOn(e.target.checked)}
        style={{ width: 17, height: 17, marginTop: 2, accentColor: '#6366f1', flex: '0 0 auto' }} />
      {/* Classed, not just inline-styled: the lavender fill is a white patch in
          dark mode and an inline style is unreachable from CSS without a hook. */}
      <span className="tpl-toggle-tile" style={{ width: 27, height: 27, borderRadius: 8, background: '#f5f3ff', color: '#6366f1', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 15, flex: '0 0 auto' }}>
        <i className={icon} />
      </span>
      <div style={{ minWidth: 0 }}>
        <div className="tpl-toggle-title" style={{ fontFamily: 'var(--font-sans)', fontSize: 13, fontWeight: 700, color: '#374151' }}>{title}</div>
        <div className="tpl-toggle-sub" style={{ fontSize: 11.5, color: '#6b7280', lineHeight: 1.4 }}>{sub}</div>
      </div>
    </label>
  );
}

/* ── Step 2 — Lifecycle & Signing ──────────────────────────────────────────── */
function Step2(props: {
  triggerPoints: Array<{ id: number; module_name: string; status: string }>;
  triggerPointId: number | ''; setTriggerPointId: (v: number | '') => void;
  signingMode: SigningMode; setSigningMode: (v: SigningMode) => void;
  signers: SignerRow[];
  addSigner: () => void;
  updateSigner: (i: number, patch: Partial<SignerRow>) => void;
  removeSigner: (i: number) => void;
  previewSigners: { label: string; action: string }[];
  errors: Record<string, string>;
  /* Step 01's answers, read-only. The step used one narrow column and left
     the rest of a wide screen blank, and what was decided on the step before
     is exactly what you need in view while choosing a trigger and signers. */
  setup: {
    name: string; code: string; description: string; category: string;
    roleType: string; isMandatory: boolean;
    requiresSig: boolean; requiresMgr: boolean; includeAudit: boolean;
  };
}) {
  const triggerOptions = props.triggerPoints.map(tp => ({ value: String(tp.id), label: tp.module_name }));

  // Fixed signer-role catalogue — three canonical roles used across every
  // template, independent of the (much larger) master_roles table. Storing
  // them as `role_name` strings keeps the signers JSON portable across
  // tenants that don't share the same master_roles ids.
  //
  // Self-healing: a template saved under an earlier UI may carry role names
  // outside this trio (e.g. a name pulled from master_roles, or a legacy
  // action label). Pull those values off the live signers list and add them
  // as extra options so the dropdown shows the saved value instead of going
  // blank. Marking them "(legacy)" nudges the admin to migrate.
  const CANONICAL_ROLES   = ['Reporting Manager', SIGNER_ROLE_CEO, 'Employee'];
  const CANONICAL_ACTIONS = ['Sign', 'Review & Acknowledge', 'Approve'];

  /* A template saved before the CEO slot was renamed still stores the old
     string. It is the SAME slot — SignerResolver matches on 'ceo' either way —
     so it must not fall through to the "(legacy)" branch below and show the
     wording this ticket is about. */
  const extraRoles = Array.from(new Set(
    props.signers.map(s => (s.role_name || '').trim())
      .filter(v => v && !CANONICAL_ROLES.includes(v) && !isCeoSignerRole(v))
  ));
  const extraActions = Array.from(new Set(
    props.signers.map(s => (s.action || '').trim()).filter(v => v && !CANONICAL_ACTIONS.includes(v))
  ));

  const roleOptions = [
    ...CANONICAL_ROLES.map(v => ({ value: v, label: v })),
    ...extraRoles.map(v => ({ value: v, label: `${v} (legacy)` })),
  ];
  const actionOptions = [
    ...CANONICAL_ACTIONS.map(v => ({ value: v, label: v })),
    ...extraActions.map(v => ({ value: v, label: `${v} (legacy)` })),
  ];

  return (
    /* Two columns: Setup's answers on the left, this step's work on the right.
       One select used to stretch the full width of a wide monitor, so the step
       read as empty however much was on it. */
    <div className="row g-3">
      {/* Setup, as Step 01 left it. Read-only — Back is how any of it changes;
          a second place to edit the same fields is how two screens disagree. */}

      <div className="col-xl-4">
        {/* #50: this card was the one section on the page with no class, so
            every dark rule below missed it and the step stayed a white slab on
            a dark page. Classed like its neighbours now. */}
        <section className="tpl-section tpl-summary-card" style={{ ...sectionStyle, position: 'sticky', top: 12, padding: 0, overflow: 'hidden', background: '#fff' }}>
          {/* Ruled off from the body, as the step cards above it are. */}
          <header className="tpl-summary-head" style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 14px', borderBottom: '1px solid #e9e7f5', background: '#f5f3ff' }}>
            <span style={cardHeadTile}>
              <i className="ri-file-text-line" />
            </span>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div className="tpl-card-head-title" style={{ fontFamily: 'var(--font-sans)', fontSize: 14.5, fontWeight: 700, color: '#111827', lineHeight: 1.25 }}>Summary</div>
              <div style={{ fontSize: 11.5, color: '#9ca3af' }}>{STEPS[0].label} · {STEPS[0].sub}</div>
            </div>
          </header>

          <div style={{ padding: 14 }}>
            {([
              ['ri-price-tag-3-line', 'Template Name', props.setup.name || '—', false],
              ['ri-hashtag', 'Template Code', props.setup.code || 'Generated on save', !!props.setup.code],
              /* The same icons Setup put on the cards, so the chosen option is
                 recognisable here without reading the label. */
              [CATEGORIES.find(c => c.value === props.setup.category)?.icon || 'ri-apps-2-line',
                'Category', props.setup.category || '—', false],
              [ROLE_TYPES.find(r => r.value === props.setup.roleType)?.icon || 'ri-user-line',
                'Role', props.setup.roleType || '—', false],
            ] as [string, string, string, boolean][]).map(([icon, label, value, accent]) => (
              <div key={label} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 0' }}>
                <i className={`${icon} tpl-sum-icon`} style={{ fontSize: 15, color: '#9ca3af', flex: '0 0 18px' }} />
                <span className="tpl-sum-label" style={{ fontSize: 12.5, color: '#6b7280', flex: '0 0 110px' }}>{label}</span>
                <span className={`tpl-sum-value${accent ? ' is-accent' : ''}${value === '—' || value === 'Generated on save' ? ' is-empty' : ''}`} style={{
                  fontSize: 13, minWidth: 0, wordBreak: 'break-word',
                  fontWeight: value === '—' || value === 'Generated on save' ? 600 : 800,
                  color: value === '—' || value === 'Generated on save' ? '#9ca3af' : (accent ? '#4f46e5' : '#111827'),
                  ...(accent ? { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', letterSpacing: 0.2 } : {}),
                }}>{value}</span>
              </div>
            ))}

            <div className="tpl-sum-rule" style={{ borderTop: '1px solid #f1f0fa', margin: '9px 0 12px' }} />

            <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 10 }}>
              <i className="ri-shield-check-line tpl-sum-icon" style={{ fontSize: 15, color: '#6b7280' }} />
              <span className="tpl-sum-subhead" style={{ fontSize: 12.5, fontWeight: 800, color: '#374151' }}>Applicable Rules</span>
            </div>
            <div className="d-flex flex-wrap" style={{ gap: 7 }}>
              {([
                ['Mandatory', props.setup.isMandatory],
                ['Signature', props.setup.requiresSig],
                ['Manager approval', props.setup.requiresMgr],
                ['Audit trail', props.setup.includeAudit],
              ] as [string, boolean][]).map(([label, on]) => (
                <span key={label} className={`tpl-rule-chip${on ? ' is-on' : ''}`} style={{
                  fontSize: 11.5, fontWeight: 700, padding: '5px 11px', borderRadius: 8,
                  background: on ? '#ecfdf5' : '#f9fafb',
                  color: on ? '#047857' : '#9ca3af',
                  border: '1px solid ' + (on ? '#a7f3d0' : '#e5e7eb'),
                }}>
                  <i className={on ? 'ri-check-line' : 'ri-close-line'} style={{ marginRight: 4 }} />{label}
                </span>
              ))}
            </div>

            {/* Step 01's description, read-only. It is the one Setup field the
                summary had no row for, and the card had the room. */}
            <div className="tpl-sum-rule" style={{ borderTop: '1px solid #f1f0fa', margin: '12px 0' }} />
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 8 }}>
              <i className="ri-file-text-line tpl-sum-icon" style={{ fontSize: 15, color: '#6b7280' }} />
              <span className="tpl-sum-subhead" style={{ fontSize: 12.5, fontWeight: 800, color: '#374151' }}>Description</span>
            </div>
            {/* #51: the dark rule below already gave this box white text, but it
                was sitting on the unclassed (still white) Summary card, so the
                description typed in Step 1 was white on white — present, and
                unreadable. The card is themed now; the empty-state line keeps
                its own, dimmer ink so a real description still reads louder
                than the placeholder. */}
            <div className={`tpl-summary-desc${props.setup.description ? '' : ' is-empty'}`} style={{
              fontSize: 12.5, lineHeight: 1.6, whiteSpace: 'pre-wrap', wordBreak: 'break-word',
              padding: '10px 12px', borderRadius: 10, background: '#fafaff', border: '1px solid #f1f0fa',
              color: props.setup.description ? '#374151' : '#9ca3af',
              fontStyle: props.setup.description ? 'normal' : 'italic',
            }}>
              {props.setup.description || 'No description was added in Basic Information.'}
            </div>

            {(props.setup.roleType || props.setup.category) && (
              <div className="tpl-note" style={{ display: 'flex', gap: 9, marginTop: 12, padding: '10px 12px', borderRadius: 10, background: '#eff6ff', border: '1px solid #dbeafe' }}>
                <i className="ri-information-line tpl-note-icon" style={{ fontSize: 15, color: '#2563eb', flex: '0 0 auto', marginTop: 1 }} />
                <div>
                  <div className="tpl-note-title" style={{ fontSize: 12, fontWeight: 800, color: '#1d4ed8', marginBottom: 2 }}>Template Information</div>
                  <div className="tpl-note-text" style={{ fontSize: 11.5, color: '#3b5bdb', lineHeight: 1.5 }}>
                    Used for HR processes related to {props.setup.roleType || 'any'} roles
                    {props.setup.category ? ` in the ${props.setup.category} department.` : '.'}
                  </div>
                </div>
              </div>
            )}
          </div>
        </section>
      </div>

      <div className="col-xl-8">
      {/* Lifecycle event */}
      <section className="tpl-section" style={{ ...sectionStyle, background: '#fff', padding: 0, overflow: 'hidden' }}>
        {/* Headed like the Summary card beside it, so the two read as a pair. */}
        <header className="tpl-summary-head" style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 14px', borderBottom: '1px solid #e9e7f5', background: '#f5f3ff' }}>
          <span style={cardHeadTile}>
            <i className="ri-calendar-event-line" />
          </span>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="tpl-card-head-title" style={{ fontFamily: 'var(--font-sans)', fontSize: 14.5, fontWeight: 700, color: '#111827', lineHeight: 1.25 }}>
              HR Lifecycle Event <span style={req}>*</span>
            </div>
            <div style={{ fontSize: 11.5, color: '#9ca3af' }}>The event that puts this template in front of an employee</div>
          </div>
        </header>

        <div style={{ padding: 14 }}>
          <div style={{ maxWidth: 340 }}>
            <MasterSelect
              value={props.triggerPointId ? String(props.triggerPointId) : ''}
              onChange={(v) => props.setTriggerPointId(v ? Number(v) : '')}
              options={triggerOptions}
              placeholder="— Select trigger —"
              invalid={!!props.errors.trigger_point_id}
            />
            {props.errors.trigger_point_id && <div style={errMsg}>{props.errors.trigger_point_id}</div>}
          </div>
          {/* Same note box as the Summary card's Template Information. */}
          <div className="tpl-note" style={{ display: 'flex', gap: 9, marginTop: 12, padding: '10px 12px', borderRadius: 10, background: '#eff6ff', border: '1px solid #dbeafe' }}>
            <i className="ri-information-line tpl-note-icon" style={{ fontSize: 15, color: '#2563eb', flex: '0 0 auto', marginTop: 1 }} />
            <div>
              <div className="tpl-note-title" style={{ fontSize: 12, fontWeight: 800, color: '#1d4ed8', marginBottom: 2 }}>Lifecycle Information</div>
              <div className="tpl-note-text" style={{ fontSize: 11.5, color: '#3b5bdb', lineHeight: 1.5 }}>
                When in an employee's lifecycle this template is offered.
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Signing workflow */}
      <section className="tpl-sign-card" style={{ borderRadius: 12, marginBottom: 16, overflow: 'hidden', border: '1px solid #e5e7eb' }}>
        <div className="tpl-summary-head" style={{ padding: '10px 14px', background: '#f5f3ff', borderBottom: '1px solid #e9e7f5', color: '#111827', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <div className="d-flex align-items-center" style={{ gap: 12 }}>
            <span style={cardHeadTile}><i className="ri-shield-check-line" /></span>
            <div style={{ minWidth: 0 }}>
              <div className="tpl-card-head-title" style={{ fontFamily: 'var(--font-sans)', fontSize: 14.5, fontWeight: 700, lineHeight: 1.25 }}>Signing Workflow</div>
              <div style={{ fontSize: 11.5, color: '#9ca3af' }}>Who signs this document, and in what order</div>
            </div>
          </div>
          {/* Captioned: on its own the dropdown read as a filter rather than
              as the thing deciding whether signers go one after another. */}
          <div className="d-flex align-items-center gap-2 flex-shrink-0">
            <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: 0.4, textTransform: 'uppercase', color: '#6b7280' }}>Order</span>
            <div style={{ minWidth: 150 }}>
              <MasterSelect
                value={props.signingMode}
                onChange={(v) => props.setSigningMode(v as SigningMode)}
                options={[{ value: 'Sequential', label: 'Sequential' }, { value: 'Parallel', label: 'Parallel' }]}
              />
            </div>
          </div>
        </div>

        <div className="tpl-sign-body" style={{ padding: 12, background: '#fff' }}>
          <div className="tpl-sign-header" style={{ display: 'grid', gridTemplateColumns: '52px 1.6fr 1.2fr 100px 36px', gap: 10, padding: '0 6px 8px', fontSize: 11, fontWeight: 800, color: '#6b7280', textTransform: 'uppercase' }}>
            <div>Sr No</div><div>Role / Position <span style={{ color: '#ef4444' }}>*</span></div><div>Action</div><div>Days</div><div />
          </div>
          {/* Three rows, then scroll: six signers made the card taller than the
              screen and pushed Add Signer and the flow preview out of sight. */}
          <div className="tpl-sign-rows" style={props.signers.length > SIGNER_ROWS_VISIBLE
            ? { maxHeight: SIGNER_ROWS_VISIBLE * SIGNER_ROW_H, overflowY: 'auto', paddingRight: 4 }
            : undefined}>
          {props.signers.map((s, i) => (
            <div key={i} style={{ display: 'grid', gridTemplateColumns: '52px 1.6fr 1.2fr 100px 36px', gap: 10, padding: '6px', alignItems: 'center',
              borderBottom: i < props.signers.length - 1 ? '1px solid #f1f0fa' : 0 }}>
              <span className="tpl-sign-num" style={{ width: 28, height: 28, borderRadius: '50%', background: '#6366f1', color: '#fff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 700 }}>{i + 1}</span>
              {/* Role is now a free-text string (not an id) — three canonical
                  options drive the value, and we mirror it into role_name so
                  the signing-flow preview + payload stay in sync. */}
              <MasterSelect
                /* Normalised, so a template still storing the CEO slot's old
                   name matches the option instead of showing blank. Saving
                   then writes the current spelling, which is the migration. */
                value={signerRoleLabel(s.role_name) || ''}
                onChange={(v) => props.updateSigner(i, { role_id: null, role_name: v })}
                options={roleOptions}
                placeholder="— Select Role —"
              />
              <MasterSelect
                value={s.action}
                onChange={(v) => props.updateSigner(i, { action: v })}
                options={actionOptions}
              />
              <input type="number" min={0} max={365} value={s.days}
                onChange={e => props.updateSigner(i, { days: Number(e.target.value) || 0 })}
                className="tpl-input"
                style={inputStyle(false)} />
              <button type="button" onClick={() => props.removeSigner(i)} title="Remove"
                className="tpl-sign-remove d-inline-flex align-items-center justify-content-center"
                style={{ width: 30, height: 30, flexShrink: 0, border: 0, borderRadius: 10, background: 'linear-gradient(135deg, #a78bfa 0%, #8b5cf6 38%, #7c3aed 70%, #6d28d9 100%)', color: '#fff', cursor: 'pointer', fontSize: 15, boxShadow: '0 4px 12px rgba(124,58,237,.4), 0 1px 0 rgba(255,255,255,.4) inset, 0 -2px 6px rgba(91,33,182,.3) inset' }}>
                <i className="ri-delete-bin-line" />
              </button>
            </div>
          ))}
          </div>
          {props.errors.signers && <div style={{ ...errMsg, padding: '0 6px' }}>{props.errors.signers}</div>}

          <button type="button" onClick={props.addSigner}
            className="tpl-add-signer"
            style={{ marginTop: 8, width: '100%', padding: 10, borderRadius: 8, border: '1px dashed #c7d2fe', background: '#fafaff', color: '#4338ca', fontWeight: 700, cursor: 'pointer' }}>
            <i className="ri-add-line me-1" /> Add Signer
          </button>
        </div>

        {/* Preview. The caption sits beside the chips rather than above them:
            one signer used to get a band as tall as the table it summarises. */}
        {props.previewSigners.length > 0 && (
          <div className="tpl-sign-preview d-flex align-items-center flex-wrap" style={{ padding: '10px 14px', background: '#faf5ff', borderTop: '1px solid #e5e7eb', gap: 10 }}>
            <div className="tpl-sign-preview-label" style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: 800, color: '#374151' }}><i className="ri-group-line" style={{ fontSize: 15, color: '#6b7280' }} />Signing Flow</div>
            <div className="d-flex align-items-center flex-wrap" style={{ gap: 6 }}>
              {props.previewSigners.map((p, i) => (
                <div key={i} className="d-flex align-items-center" style={{ gap: 6 }}>
                  <div className="tpl-sign-preview-pill" style={{ padding: '6px 12px', background: '#dcfce7', border: '1px solid #bbf7d0', borderRadius: 8, fontSize: 12.5, fontWeight: 700, color: '#15803d' }}>
                    <span style={{ display: 'inline-flex', width: 18, height: 18, borderRadius: '50%', background: '#16a34a', color: '#fff', alignItems: 'center', justifyContent: 'center', marginRight: 6, fontSize: 10 }}>{i + 1}</span>
                    {p.label}
                    <div style={{ fontSize: 10.5, fontWeight: 500, color: '#16a34a' }}>{p.action}</div>
                  </div>
                  {i < props.previewSigners.length - 1 && <i className="ri-arrow-right-line tpl-sign-arrow" style={{ color: '#9ca3af' }} />}
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
      </div>

    </div>
  );
}

/* ── Step 3 — Template Design ──────────────────────────────────────────────── */
function Step3(props: {
  editorMode: 'web' | 'word'; setEditorMode: (v: 'web' | 'word') => void;
  contentHtml: string; setContentHtml: (v: string) => void;
  headerConfig: HeaderConfig; setHeaderConfig: (v: HeaderConfig) => void;
  footerConfig: FooterConfig; setFooterConfig: (v: FooterConfig) => void;
  signers: SignerRow[];
  slotError?: string;
  editingId: number | null;
  docxRef: React.RefObject<HTMLInputElement | null>;
  onDownloadDocx: () => void;
  onUploadDocx: (f: File) => void;
  uploadingDocx: boolean;
  downloadingDocx: boolean;
  brandingFromLast?: boolean;
  onResetBranding?: () => void;
  tokenPreviews?: Record<string, string>;
  livePreview: boolean; setLivePreview: (v: boolean) => void;
}) {
  // A half of the mode switch. Fixed min-width so the pair never re-measures
  // when the selection moves.
  const segBtn = (active: boolean): React.CSSProperties => ({
    display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
    minWidth: 118, padding: '6px 14px', border: 0, borderRadius: 8,
    background: active ? '#fff' : 'transparent',
    color: active ? '#4338ca' : '#6b7280',
    fontWeight: 700, fontSize: 12.5, cursor: 'pointer',
    boxShadow: active ? '0 1px 3px rgba(17,24,39,.12)' : 'none',
    transition: 'background .15s ease, color .15s ease',
  });
  const tabBtn = (active: boolean): React.CSSProperties => ({
    padding: '7px 16px', border: '1px solid ' + (active ? '#6366f1' : '#e5e7eb'),
    background: active ? '#6366f1' : '#fff', color: active ? '#fff' : '#374151',
    borderRadius: 8, fontWeight: 700, fontSize: 13, cursor: 'pointer',
  });

  // Full-screen Web Editor — lifts the editor into a fixed overlay so there's
  // far more room to type. Esc exits. This is the ONLY addition to Step 3; the
  // rest of the UI is unchanged.
  const [fullscreen, setFullscreen] = useState(false);
  /* #52: the DOCX round-trip belongs with the other view actions in the strip
     under the card head, where Web Editor keeps Live PDF / Full Screen — it is
     the same kind of control and the strip sat empty in Word mode. The
     step-by-step explanation moves behind a Guide button, so the instructions
     are there when wanted without standing between the user and the two
     buttons they came for. */
  const [guideOpen, setGuideOpen] = useState(false);
  useEffect(() => {
    if (!fullscreen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setFullscreen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fullscreen]);
  // Frosted-glass action button for the full-screen purple header bar.
  const frostBtn: React.CSSProperties = {
    display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 12px',
    background: 'rgba(255,255,255,0.16)', border: '1px solid rgba(255,255,255,0.35)',
    color: '#fff', borderRadius: 8, fontWeight: 700, fontSize: 12, cursor: 'pointer',
  };

  return (
    <>
      {/* The "Header & footer reused from your last template" strip was removed
          per request — the reuse still happens (it just isn't announced). */}
      {/* Headed like the cards in Step 02: the step says what it is on the left
          and which editor is in use on the right. The two view actions get
          their own strip below, next to the note they qualify, rather than
          riding along in the switch and disappearing with it. */}
      <div className="tpl-section" style={{ ...sectionStyle, padding: 0, background: '#fff', overflow: 'hidden', marginBottom: 12 }}>
        <div className="tpl-summary-head" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, padding: '10px 14px', background: '#f5f3ff', borderBottom: '1px solid #e9e7f5' }}>
          <div className="d-flex align-items-center" style={{ gap: 12 }}>
            <span style={cardHeadTile}><i className="ri-layout-4-line" /></span>
            <div style={{ minWidth: 0 }}>
              <div className="tpl-card-head-title" style={{ fontFamily: 'var(--font-sans)', fontSize: 14.5, fontWeight: 700, color: '#111827', lineHeight: 1.25 }}>Template Design</div>
              <div style={{ fontSize: 11.5, color: '#9ca3af' }}>{STEPS[2].sub}</div>
            </div>
          </div>
          {/* WHICH editor. A segmented switch, so the pair keeps its shape
              whichever half is chosen. */}
          <div className="tpl-editor-seg" style={{ display: 'inline-flex', gap: 3, padding: 3, borderRadius: 10, background: '#eceafa', border: '1px solid #e0ddf5' }}>
            <button type="button" className={`tpl-editor-segbtn${props.editorMode === 'web'  ? ' is-active' : ''}`} style={segBtn(props.editorMode === 'web')}  onClick={() => props.setEditorMode('web')}><i className="ri-global-line me-1" />Web Editor</button>
            <button type="button" className={`tpl-editor-segbtn${props.editorMode === 'word' ? ' is-active' : ''}`} style={segBtn(props.editorMode === 'word')} onClick={() => props.setEditorMode('word')}><i className="ri-file-word-2-line me-1" />MS Word</button>
          </div>
        </div>

        <div className="d-flex align-items-center justify-content-between flex-wrap" style={{ gap: 10, padding: '9px 14px' }}>
          {/* One titled section PER MODE, not one row serving both. The two tabs
              are two different workflows — compose in place, or round-trip
              through Word — and the row under the switch is where each one
              should name itself and say how it works. Shared markup made it a
              strip of buttons whose note belonged to neither. */}
          <div className="tpl-flow" style={{ minWidth: 0 }}>
            <div className="tpl-flow-title" style={{ fontSize: 11, fontWeight: 800, color: '#6b7280', textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 2 }}>
              {props.editorMode === 'word' ? 'MS Word Workflow' : 'Web Editor Workflow'}
            </div>
            <div className="tpl-help" style={{ fontSize: 11.5, color: '#6b7280' }}>
              <i className="ri-information-line me-1" />
              {props.editorMode === 'word'
                ? 'Download the body as a .docx, edit it in Word, then upload it back — the header, logo and footer stay managed here and are never touched.'
                : 'Header and footer have fixed heights — click any zone in the preview to edit logo / text / styling.'}
            </div>
          </div>
          {/* The editor is a scrolling div, not a paginated engine, so it can only
              hint at where a page ends. Live PDF renders the draft through the same
              DomPDF pipeline the download uses and shows the real A4 pages. */}
          {props.editorMode === 'word' && (
            <div className="d-flex flex-wrap" style={{ gap: 8 }}>
              <button type="button" className="tpl-editor-tab" style={tabBtn(false)}
                title="How the MS Word round-trip works"
                onClick={() => setGuideOpen(true)}>
                <i className="ri-book-open-line me-1" />Guide
              </button>
              <button type="button" onClick={props.onDownloadDocx}
                className="tpl-word-dl-btn" disabled={props.downloadingDocx || props.uploadingDocx}
                title="Download the body content as a .docx to edit in Word"
                style={{ ...tabBtn(false), background: '#1f2937', color: '#fff', border: 0, cursor: (props.downloadingDocx || props.uploadingDocx) ? 'wait' : 'pointer', opacity: (props.downloadingDocx || props.uploadingDocx) ? 0.7 : 1 }}>
                {props.downloadingDocx
                  ? <><span className="spinner-border spinner-border-sm me-1" role="status" aria-hidden="true" /> Generating…</>
                  : <><i className="ri-download-2-line me-1" /> Download DOCX</>}
              </button>
              <input ref={props.docxRef} type="file" accept=".doc,.docx" style={{ display: 'none' }}
                disabled={props.uploadingDocx}
                onChange={(e) => { const f = e.target.files?.[0]; if (f) props.onUploadDocx(f); e.currentTarget.value = ''; }} />
              <button type="button" onClick={() => props.docxRef.current?.click()}
                className="tpl-word-up-btn" disabled={props.uploadingDocx}
                title="Upload the revised .docx — it replaces the body content only"
                style={{ ...tabBtn(false), background: '#dcfce7', color: '#15803d', border: '1px solid #bbf7d0', cursor: props.uploadingDocx ? 'wait' : 'pointer', opacity: props.uploadingDocx ? 0.7 : 1 }}>
                {props.uploadingDocx
                  ? <><span className="spinner-border spinner-border-sm me-1" role="status" aria-hidden="true" /> Uploading &amp; processing…</>
                  : <><i className="ri-upload-2-line me-1" /> Upload Revised DOCX</>}
              </button>
            </div>
          )}
          {props.editorMode === 'web' && (
            <div className="d-flex" style={{ gap: 8 }}>
              <button type="button" className={`tpl-editor-tab${props.livePreview ? ' is-active' : ''}`} style={tabBtn(props.livePreview)}
                title="Render the draft as a real PDF — true A4 pages, the actual header/footer, and where each page break lands"
                onClick={() => props.setLivePreview(!props.livePreview)}>
                <i className="ri-file-pdf-2-line me-1" />Live PDF
              </button>
              <button type="button" className="tpl-editor-tab" style={tabBtn(false)}
                title="Open the editor full screen for more room to type (Esc to exit)"
                onClick={() => setFullscreen(true)}>
                <i className="ri-fullscreen-line me-1" />Full Screen
              </button>
            </div>
          )}
        </div>
      </div>

      {props.slotError && (
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, padding: '10px 14px', marginBottom: 12, background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 10, color: '#b91c1c', fontSize: 12.5 }}>
          <i className="ri-error-warning-line" style={{ marginTop: 1 }} />
          <span>{props.slotError} <strong>Drop the signature placeholder from the “Workflow Signers” panel into the document.</strong></span>
        </div>
      )}

      {props.editorMode === 'web' && (
        // When fullscreen, the Web Editor is lifted into a fixed overlay with a
        // purple header bar; the .tpl-editor-root height is overridden there so
        // it fills the screen. Otherwise this wrapper is an inert plain div.
        <div className={fullscreen ? 'tpl-fs-overlay' : undefined}>
          {fullscreen && (
            <div className="tpl-fs-bar" style={{
              display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap',
              padding: '12px 14px', flexShrink: 0,
              background: 'radial-gradient(rgba(255,255,255,.16) 1.1px, transparent 1.1px), linear-gradient(118deg,#4C1D95 0%,#6D28D9 40%,#7C3AED 75%,#8B5CF6 100%)',
              backgroundSize: '14px 14px, auto',
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ width: 30, height: 30, borderRadius: 9, background: 'rgba(255,255,255,.18)', border: '1.5px solid rgba(255,255,255,.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <i className="ri-layout-2-line" style={{ color: '#fff', fontSize: 15 }} />
                </span>
                <div>
                  <div style={{ fontSize: 8, fontWeight: 800, letterSpacing: '.15em', textTransform: 'uppercase', color: 'rgba(255,255,255,.6)' }}>Stage 03</div>
                  <div style={{ fontSize: 13, fontWeight: 800, color: '#fff' }}>Template Design</div>
                  <div style={{ fontSize: 9, fontWeight: 500, color: 'rgba(255,255,255,.65)' }}>Write or paste your document content below</div>
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <button type="button" style={frostBtn} onClick={() => props.setLivePreview(!props.livePreview)}>
                  <i className="ri-file-pdf-2-line" />{props.livePreview ? 'Hide Preview' : 'Live Preview'}
                </button>
                <button type="button" style={frostBtn} onClick={() => setFullscreen(false)}>
                  <i className="ri-fullscreen-exit-line" />Exit Full Screen
                </button>
              </div>
            </div>
          )}
        {/* The preview is positioned OUT OF FLOW on purpose.
           As a normal flex item it sized itself to its own content — the
           rendered page stack, which is as long as the document — and since a
           flex line is as tall as its tallest item, the preview grew the row
           and ran far past the footer band instead of matching it.
           `align-self: stretch` cannot fix that: it stretches an auto-height
           item to the LINE, but the line is already the item's own content
           height. Taking it out of flow leaves the left column as the only
           thing setting the row height, and top/bottom: 0 pins the preview to
           exactly that — ending level with the footer strip. */}
        <div className={fullscreen ? 'tpl-fs-body' : undefined} style={{ display: 'flex', gap: 12, alignItems: 'stretch', position: 'relative', flex: fullscreen ? 1 : undefined, minHeight: fullscreen ? 0 : undefined }}>
          <div style={{
            flex: '1 1 auto', minWidth: 0,
            /* Reserve the column the out-of-flow preview sits in.
               max() mirrors the preview’s OWN width rule below (34%, floored at
               320px). Reserving a flat 34% did not: once the container fell
               under ~940px the preview stopped shrinking at its 320px floor
               while the reservation kept shrinking with the percentage, so the
               preview — which is absolutely positioned and therefore paints on
               top — sat over the right edge of the editor and clipped the
               header. The two numbers have to be the same number. */
            marginRight: props.livePreview ? 'calc(max(34%, 320px) + 12px)' : undefined,
          }}>
            {/* The page shell wraps the EDITOR COLUMN, not the whole editor.
                Nesting it the other way round put the placeholder sidebar
                inside the document page, so the header zone — and the
                draggable logo with it — stretched across the tool panel
                instead of sitting on the page. The left 240px is now purely
                the placeholder list; the header, body and footer line up with
                the document. */}
            <TemplateEditor
              value={props.contentHtml} onChange={props.setContentHtml} signers={props.signers}
              tokenPreviews={props.tokenPreviews}
              pageWrapper={(editorColumn) => (
                <HeaderFooterPanel
                  header={props.headerConfig} setHeader={props.setHeaderConfig}
                  footer={props.footerConfig} setFooter={props.setFooterConfig}
                  fillHeight
                >
                  {editorColumn}
                </HeaderFooterPanel>
              )}
            />
          </div>

          {props.livePreview && (
            <div style={{
              position: 'absolute', top: 0, right: 0, bottom: 0,
              width: '34%', minWidth: 320,
              display: 'flex', minHeight: 0,
              border: '1px solid var(--vz-border-color)', borderRadius: 10, overflow: 'hidden',
            }}>
              {/* top/bottom: 0 makes this box's height definite, which is what
                  the previewer's own height:100% resolves against — a document
                  longer than the box scrolls inside it. */}
              <div style={{ flex: 1, minWidth: 0, minHeight: 0, overflow: 'hidden' }}>
                <LivePdfPreview
                  endpoint="/hr-document-templates/preview-live"
                  contractId={props.editingId}
                  content={props.contentHtml}
                  headerConfig={props.headerConfig as unknown as Record<string, unknown>}
                  footerConfig={props.footerConfig as unknown as Record<string, unknown>}
                  /* The preview re-renders when ASKED (↻ or Ctrl+S), not on a
                     900ms pause in typing. (#25) Every other caller of this
                     panel — CLM agreements, trade documents, Case-to-Case —
                     already passes this; Document Templates was the one left
                     auto-rendering, so an author editing a paragraph was
                     interrupted by a full PDF render every time they paused.
                     The panel marks itself stale and waits. */
                  manualRefresh
                />
              </div>
            </div>
          )}
        </div>
        </div>
      )}

      {props.editorMode === 'word' && (
        <>
          {/* #52: the detail the strip's Guide button opens. Everything that
              used to sit on the card as a numbered list is here, plus the parts
              people kept having to be told: what survives the round trip, that
              placeholders must keep their braces, and that the upload replaces
              the body rather than appending to it. */}
          <Modal isOpen={guideOpen} toggle={() => setGuideOpen(false)} centered size="lg" contentClassName="border-0 tpl-guide-modal">
            <ModalBody className="p-0" style={{ borderRadius: 14, overflow: 'hidden' }}>
              <div className="tpl-guide-head" style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 16px', background: 'linear-gradient(118deg,#4C1D95 0%,#6D28D9 45%,#7C3AED 100%)', color: '#fff' }}>
                <span style={{ width: 32, height: 32, borderRadius: 8, background: 'rgba(255,255,255,0.18)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <i className="ri-book-open-line" style={{ fontSize: 16 }} />
                </span>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: 15, fontWeight: 800, lineHeight: 1.2 }}>MS Word Workflow Guide</div>
                  <div style={{ fontSize: 11.5, color: 'rgba(255,255,255,0.85)' }}>Editing this template in Word and bringing it back</div>
                </div>
                <button type="button" onClick={() => setGuideOpen(false)} aria-label="Close"
                  style={{ background: 'rgba(255,255,255,0.18)', border: 0, color: '#fff', borderRadius: 8, width: 32, height: 32, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, cursor: 'pointer' }}>
                  <i className="ri-close-line" style={{ fontSize: 18 }} />
                </button>
              </div>

              <div className="tpl-guide-body" style={{ padding: 16 }}>
                <ol className="tpl-word-list" style={{ paddingLeft: 18, fontSize: 13, color: '#374151', lineHeight: 1.8, marginBottom: 14 }}>
                  <li><strong>Download DOCX</strong> — the generated file holds the body content only. The header, logo and footer are managed on this screen and are deliberately left out.</li>
                  <li><strong>Edit in Word</strong> — add tables, formatting and signature blocks as you would in any document.</li>
                  <li><strong>Upload Revised DOCX</strong> — this <em>replaces</em> the body content with what you uploaded; it does not append to it. The header and footer are untouched.</li>
                </ol>

                <div className="tpl-guide-note" style={{ display: 'flex', gap: 9, padding: '10px 12px', borderRadius: 10, background: '#eff6ff', border: '1px solid #dbeafe', marginBottom: 10 }}>
                  <i className="ri-information-line" style={{ fontSize: 15, color: '#2563eb', flex: '0 0 auto', marginTop: 1 }} />
                  <div>
                    <div className="tpl-guide-note-title" style={{ fontSize: 12, fontWeight: 800, color: '#1d4ed8', marginBottom: 2 }}>Placeholders</div>
                    <div className="tpl-guide-note-text" style={{ fontSize: 11.5, color: '#3b5bdb', lineHeight: 1.5 }}>
                      Keep tokens such as <code>{'{{CompanyName}}'}</code> exactly as they are, braces included. Word’s autocorrect can turn straight braces or quotes into curly ones, which stops a token being recognised when the document is generated.
                    </div>
                  </div>
                </div>

                <div className="tpl-guide-note tpl-guide-note--warn" style={{ display: 'flex', gap: 9, padding: '10px 12px', borderRadius: 10, background: '#fef3c7', border: '1px solid #fde68a' }}>
                  <i className="ri-error-warning-line" style={{ fontSize: 15, color: '#b45309', flex: '0 0 auto', marginTop: 1 }} />
                  <div>
                    <div className="tpl-guide-warn-title" style={{ fontSize: 12, fontWeight: 800, color: '#92400e', marginBottom: 2 }}>Before you download</div>
                    <div className="tpl-guide-warn-text" style={{ fontSize: 11.5, color: '#92400e', lineHeight: 1.5 }}>
                      Downloading or uploading saves this template as a draft first, so template name, category and role must already be filled in on Step 1. Switching back to the Web Editor keeps whatever the last upload produced.
                    </div>
                  </div>
                </div>
              </div>

              <div className="tpl-guide-foot" style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, padding: '10px 16px', borderTop: '1px solid #e5e7eb' }}>
                <button type="button" onClick={() => setGuideOpen(false)}
                  style={{ padding: '7px 16px', background: '#4f46e5', color: '#fff', border: 0, borderRadius: 8, fontSize: 12.5, fontWeight: 700, cursor: 'pointer' }}>
                  Got it
                </button>
              </div>
            </ModalBody>
          </Modal>

          {/* The draft-autosave warning, and only on a template that has not
              been saved yet. The "Latest uploaded: <file>" strip that used to
              sit here is gone: the uploaded body is already visible in the
              preview directly below, so naming the file added a row without
              adding an answer. */}
          {/* Everything else this card used to hold now lives in the titled MS
              Word Workflow row above it — heading, round-trip sentence, Guide
              button — or has gone entirely (the upload veil, #26; the "Latest
              uploaded" strip). One notice is left, and it needs no card of its
              own around it. */}
          {!props.editingId && (
            <div className="tpl-word-warn" style={{ fontSize: 11.5, color: '#b45309', background: '#fef3c7', border: '1px solid #fde68a', padding: '8px 12px', borderRadius: 10, marginBottom: 16 }}>
              <i className="ri-information-line me-1" />Downloading or uploading a DOCX will auto-save this template as a draft first (template name, category and role are required).
            </div>
          )}

          {/* Page preview — read-only render of the latest content with the
              fixed header/footer wrapped around it. Useful so the user can
              verify the uploaded DOCX content came through correctly. */}
          <div className="tpl-preview-label" style={{ fontSize: 11.5, fontWeight: 800, color: '#6366f1', textTransform: 'uppercase', letterSpacing: 0.4, margin: '4px 4px 8px' }}>Preview</div>
          <div className="tpl-preview-wrap" style={{ position: 'relative' }}>
            {props.uploadingDocx && (
              <div className="tpl-upload-veil" style={{
                position: 'absolute', inset: 0, zIndex: 20, borderRadius: 12,
                background: 'rgba(255,255,255,0.78)', backdropFilter: 'blur(1px)',
                display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 10,
              }}>
                <span className="spinner-border text-success" role="status" aria-hidden="true" />
                <div className="tpl-veil-title" style={{ fontSize: 13, fontWeight: 700, color: '#15803d' }}>Updating preview…</div>
                <div className="tpl-veil-sub" style={{ fontSize: 11.5, color: '#6b7280' }}>Rendering revised content</div>
              </div>
            )}
            <HeaderFooterPanel
              header={props.headerConfig} setHeader={props.setHeaderConfig}
              footer={props.footerConfig} setFooter={props.setFooterConfig}
              readOnly
            >
              <div className="tpl-readonly-preview tpl-readonly-body"
                style={{ fontSize: 13.5, lineHeight: 1.6, color: '#374151', minHeight: 260 }}
                // The HTML originates from PhpWord's docxToHtml (server-controlled) +
                // the Tiptap editor's getHTML (sanitised by ProseMirror), so dangerous
                // dangerouslySetInnerHTML is acceptable here.
                dangerouslySetInnerHTML={{ __html: props.contentHtml || '<p style="color:#9ca3af;font-style:italic;">No content yet — download the DOCX, edit it in Word, then upload it back to preview here.</p>' }}
              />
            </HeaderFooterPanel>
          </div>
        </>
      )}
    </>
  );
}

/* ── Small style helpers ───────────────────────────────────────────────────── */
/* marginBottom is the gap BETWEEN section cards, so it follows the page's 8px
   rhythm. `padding` is the breathing room INSIDE a card, around form fields —
   a different measurement with a different job, left at 18 so the fields do
   not crowd their own border. */
const sectionStyle: React.CSSProperties = { border: '1px solid #e5e7eb', borderRadius: 12, padding: 12, marginBottom: 10, background: '#fafaff' };
const sectionLabel: React.CSSProperties = { fontSize: 11.5, fontWeight: 800, letterSpacing: 0.4, color: '#6366f1', textTransform: 'uppercase', marginBottom: 12 };
const fieldLabel: React.CSSProperties = { fontSize: 11.5, fontWeight: 800, letterSpacing: 0.4, color: '#6b7280', textTransform: 'uppercase', marginBottom: 6, display: 'block' };
const req: React.CSSProperties = { color: '#ef4444' };
// Step 02's read-only summary of Step 01.
const sumKey: React.CSSProperties = { margin: 0, fontWeight: 700, color: '#6b7280', whiteSpace: 'nowrap' };
const sumVal: React.CSSProperties = { margin: 0, fontWeight: 600, color: '#111827' };
function inputStyle(error: boolean): React.CSSProperties {
  return {
    width: '100%', padding: '8px 12px', borderRadius: 8,
    border: '1px solid ' + (error ? '#ef4444' : '#e5e7eb'),
    fontSize: 13.5, background: '#fff', lineHeight: 1.4,
  };
}
const errMsg: React.CSSProperties = { fontSize: 11.5, color: '#ef4444', marginTop: 4 };

/* Dark-theme overrides for the Add / Edit Template wizard. Page is scoped via
   .tpl-form-page so the rules don't leak to other pages. Inline styles are
   beaten with !important; semantically-meaningful brand colors (purple
   gradients, status pills) stay intact under either theme. */
function TplFormDarkStyles() {
  return (
    <style>{`
      @keyframes tplspin { to { transform: rotate(360deg); } }

      /* ── One 8px rhythm, matching the templates list ─────────────────────
         Scoped with :has so only this page moves. The app-wide .page-content
         is shared by every screen, and its TOP padding is the clearance under
         the fixed topbar rather than decoration, so that one is left alone. */
      .page-content:has(.tpl-form-page) { padding-left: 8px; padding-right: 8px; padding-bottom: 8px; }

      /* Velzon's grid reads --vz-gutter-*, not the Bootstrap names; without it
         the cards would sit 12px inside an 8px frame. */
      .page-content:has(.tpl-form-page) > .row { --vz-gutter-x: 8px; --bs-gutter-x: 8px; }

      /* Header card to body card. Was Bootstrap's mb-3 (16px), twice the gap
         between the sections inside. */
      .tpl-form-page > .card { margin-bottom: 8px !important; }

      /* On the purple hero, keep the full shared .frm-cstrip-back size (the step
         pill that forced the old shrink is gone); just border it to read on purple. */
      .tpl-form-page .tpl-head-back { box-sizing: border-box; height: 40px; border-color: rgba(255,255,255,.55); font-size: 12.5px; }
      /* The header gradient is purple in BOTH themes, so the back pill stays the
         same white-on-purple here — the card-bg override painted a grey box on
         the purple strip in dark mode. */
      [data-bs-theme="dark"] .tpl-form-page .tpl-head-back,
      [data-layout-mode="dark"] .tpl-form-page .tpl-head-back { background: #fff; color: #6d28d9; border-color: rgba(255,255,255,.55); }
      [data-bs-theme="dark"] .tpl-form-page .tpl-head-back:hover,
      [data-layout-mode="dark"] .tpl-form-page .tpl-head-back:hover { background: #f5f3ff; border-color: #c4b5fd; }

      /* Light bands that would glare on dark: the Summary head and the rule
         between signer rows. */
      [data-bs-theme="dark"] .tpl-form-page .tpl-summary-head {
        background: rgba(255,255,255,0.04) !important;
        border-bottom-color: var(--vz-border-color) !important;
        color: rgba(255,255,255,0.85) !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-card-head-title {
        color: rgba(255,255,255,0.88) !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-summary-desc {
        background: rgba(255,255,255,0.04) !important;
        border-color: var(--vz-border-color) !important;
        color: rgba(255,255,255,0.78) !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-summary-desc.is-empty {
        color: rgba(255,255,255,0.42) !important;
      }
      /* #50: Step 2 was still wearing its light palette on a dark page. The
         card itself was unclassed (fixed above); everything inside it sets its
         colour inline, so each piece needs an important override to let go of
         the ink it was painted with for white. */
      [data-bs-theme="dark"] .tpl-form-page .tpl-summary-card {
        background: rgba(124,92,252,0.06) !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-sum-icon {
        color: rgba(255,255,255,0.45) !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-sum-label {
        color: rgba(255,255,255,0.55) !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-sum-subhead {
        color: rgba(255,255,255,0.82) !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-sum-value {
        color: rgba(255,255,255,0.90) !important;
      }
      /* The code value keeps its accent, lifted to read on dark. */
      [data-bs-theme="dark"] .tpl-form-page .tpl-sum-value.is-accent {
        color: #a5b4fc !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-sum-value.is-empty {
        color: rgba(255,255,255,0.40) !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-sum-rule {
        border-top-color: rgba(255,255,255,0.08) !important;
      }
      /* Rule chips: the "on" green and the "off" grey both came from the light
         palette, where off was near-white. */
      [data-bs-theme="dark"] .tpl-form-page .tpl-rule-chip {
        background: rgba(255,255,255,0.05) !important;
        border-color: rgba(255,255,255,0.10) !important;
        color: rgba(255,255,255,0.45) !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-rule-chip.is-on {
        background: rgba(16,185,129,0.14) !important;
        border-color: rgba(16,185,129,0.38) !important;
        color: #6ee7b7 !important;
      }
      /* The pale-blue note boxes (Template / Lifecycle Information). */
      [data-bs-theme="dark"] .tpl-form-page .tpl-note {
        background: rgba(59,130,246,0.10) !important;
        border-color: rgba(59,130,246,0.30) !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-note-icon,
      [data-bs-theme="dark"] .tpl-form-page .tpl-note-title {
        color: #93c5fd !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-note-text {
        color: rgba(191,219,254,0.85) !important;
      }

      [data-bs-theme="dark"] .tpl-form-page .tpl-sign-rows > div {
        border-bottom-color: rgba(255,255,255,0.07) !important;
      }

      /* The 50% / 560px stepper cannot hold on a narrow card. */
      @media (max-width: 991.98px) {
        .tpl-form-page .tpl-stepper { width: 100% !important; min-width: 0 !important; }
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-step-strip {
        background: var(--vz-card-bg) !important;
        border-top: 1px solid var(--vz-border-color);
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-step-btn.is-todo {
        color: rgba(255,255,255,0.45) !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-step-btn.is-done {
        color: #a5b4fc !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-step-btn.is-active {
        color: #c4b5fd !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-step-circle.is-todo {
        background: rgba(255,255,255,0.10) !important;
        color: rgba(255,255,255,0.55) !important;
      }

      [data-bs-theme="dark"] .tpl-form-page .tpl-section {
        background: rgba(124,92,252,0.06) !important;
        border-color: var(--vz-border-color) !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-section code {
        background: rgba(255,255,255,0.08); color: #fbbf24;
        padding: 1px 6px; border-radius: 4px;
      }

      [data-bs-theme="dark"] .tpl-form-page .tpl-field-label {
        color: rgba(255,255,255,0.55) !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-help,
      [data-bs-theme="dark"] .tpl-form-page .tpl-hint {
        color: rgba(255,255,255,0.50) !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-input {
        background: var(--vz-card-bg) !important;
        border-color: var(--vz-border-color) !important;
        color: var(--vz-body-color) !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-input::placeholder {
        color: rgba(255,255,255,0.40) !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-code-field {
        background: rgba(245,158,11,0.12) !important;
        color: #fbbf24 !important;
        border-color: rgba(245,158,11,0.35) !important;
      }

      [data-bs-theme="dark"] .tpl-form-page .tpl-pick-card {
        background: var(--vz-card-bg) !important;
        border-color: var(--vz-border-color) !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-pick-card.is-active {
        background: rgba(99,102,241,0.18) !important;
        border-color: rgba(124,92,252,0.55) !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-pick-card .tpl-pick-card-label {
        color: rgba(255,255,255,0.75) !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-pick-card.is-active .tpl-pick-card-label {
        color: #c4b5fd !important;
      }
      /* The icon tile: its light-theme fills read as white patches on dark. */
      [data-bs-theme="dark"] .tpl-form-page .tpl-pick-card-tile {
        background: rgba(255,255,255,0.06) !important;
        color: rgba(255,255,255,0.7) !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-pick-card.is-active .tpl-pick-card-tile {
        background: rgba(99,102,241,0.28) !important;
        color: #c4b5fd !important;
      }

      [data-bs-theme="dark"] .tpl-form-page .tpl-toggle {
        background: var(--vz-card-bg) !important;
        border-color: var(--vz-border-color) !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-toggle-title {
        color: rgba(255,255,255,0.90) !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-toggle-sub {
        color: rgba(255,255,255,0.55) !important;
      }
      /* Same treatment as the pick-card tile above — the lavender fill is the
         one light patch left in the Settings column. */
      [data-bs-theme="dark"] .tpl-form-page .tpl-toggle-tile {
        background: rgba(99,102,241,0.22) !important;
        color: #c4b5fd !important;
      }

      [data-bs-theme="dark"] .tpl-form-page .tpl-sign-card {
        border-color: var(--vz-border-color) !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-sign-body {
        background: var(--vz-card-bg) !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-sign-header {
        color: rgba(255,255,255,0.55) !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-add-signer {
        background: rgba(99,102,241,0.10) !important;
        border-color: rgba(124,92,252,0.40) !important;
        color: #c4b5fd !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-sign-remove {
        background: linear-gradient(135deg,#f06548,#ff7a5c) !important;
        color: #fff !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-sign-preview {
        background: rgba(124,92,252,0.10) !important;
        border-top-color: var(--vz-border-color) !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-sign-preview-label {
        color: rgba(255,255,255,0.55) !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-sign-preview-pill {
        background: rgba(34,197,94,0.18) !important;
        border-color: rgba(34,197,94,0.40) !important;
        color: #6ee7b7 !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-sign-arrow {
        color: rgba(255,255,255,0.40) !important;
      }

      /* The mode switch: a light trough with a white knob, neither of which
         survives the dark page as-is. */
      [data-bs-theme="dark"] .tpl-form-page .tpl-editor-seg {
        background: rgba(255,255,255,0.05) !important;
        border-color: var(--vz-border-color) !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-editor-segbtn {
        color: rgba(255,255,255,0.6) !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-editor-segbtn.is-active {
        background: rgba(99,102,241,0.30) !important;
        color: #c4b5fd !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-editor-div {
        background: var(--vz-border-color) !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-editor-tab:not(.is-active) {
        background: var(--vz-card-bg) !important;
        border-color: var(--vz-border-color) !important;
        color: var(--vz-body-color) !important;
      }

      /* ── Full-screen Web Editor overlay ──────────────────────────────────
         Fixed over the whole viewport (above the fixed topbar); the editor
         row's capped height is overridden so it fills the screen. */
      .tpl-fs-overlay {
        position: fixed; inset: 0; z-index: 1080;
        display: flex; flex-direction: column;
        padding: 12px 16px 16px;
        background: #f1f5f9;
      }
      [data-bs-theme="dark"] .tpl-fs-overlay { background: var(--vz-body-bg, #16191c); }
      .tpl-fs-overlay .tpl-fs-bar { border-radius: 12px; margin-bottom: 10px; }
      .tpl-fs-overlay .tpl-fs-body { flex: 1; min-height: 0; }
      /* Beat the inline height on .tpl-editor-root so the editor fills the
         overlay (purple bar + padding ≈ 90px). */
      .tpl-fs-overlay .tpl-editor-root {
        height: calc(100vh - 92px) !important;
        min-height: 0 !important;
      }

      [data-bs-theme="dark"] .tpl-form-page .tpl-word-card {
        background: var(--vz-card-bg) !important;
        border-color: var(--vz-border-color) !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-word-title {
        color: rgba(255,255,255,0.55) !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-word-list {
        color: rgba(255,255,255,0.80) !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-word-dl-btn {
        background: rgba(255,255,255,0.10) !important;
        color: #fff !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-word-up-btn {
        background: rgba(34,197,94,0.18) !important;
        color: #6ee7b7 !important;
        border-color: rgba(34,197,94,0.40) !important;
      }
      /* #52: the lead line that replaced the numbered list, the Guide button,
         and the Guide dialog itself — which is portaled to <body>, so it is
         keyed on its own class rather than on .tpl-form-page. */
      [data-bs-theme="dark"] .tpl-form-page .tpl-word-lead {
        color: rgba(255,255,255,0.78) !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-word-guide-btn {
        background: rgba(99,102,241,0.18) !important;
        color: #a5b4fc !important;
        border-color: rgba(99,102,241,0.40) !important;
      }
      [data-bs-theme="dark"] .tpl-guide-modal {
        background: var(--vz-card-bg) !important;
      }
      [data-bs-theme="dark"] .tpl-guide-modal .tpl-word-list {
        color: rgba(255,255,255,0.80) !important;
      }
      [data-bs-theme="dark"] .tpl-guide-modal .tpl-guide-note:first-of-type {
        background: rgba(59,130,246,0.10) !important;
        border-color: rgba(59,130,246,0.30) !important;
      }
      [data-bs-theme="dark"] .tpl-guide-modal .tpl-guide-note-icon,
      [data-bs-theme="dark"] .tpl-guide-modal .tpl-guide-note-title {
        color: #93c5fd !important;
      }
      [data-bs-theme="dark"] .tpl-guide-modal .tpl-guide-note-text {
        color: rgba(191,219,254,0.85) !important;
      }
      [data-bs-theme="dark"] .tpl-guide-modal .tpl-guide-note--warn {
        background: rgba(245,158,11,0.14) !important;
        border-color: rgba(245,158,11,0.35) !important;
      }
      [data-bs-theme="dark"] .tpl-guide-modal .tpl-guide-warn-title,
      [data-bs-theme="dark"] .tpl-guide-modal .tpl-guide-warn-text {
        color: #fbbf24 !important;
      }
      [data-bs-theme="dark"] .tpl-guide-modal .tpl-guide-foot {
        border-top-color: var(--vz-border-color) !important;
      }
      [data-bs-theme="dark"] .tpl-guide-modal code {
        background: rgba(255,255,255,0.08); color: #fbbf24;
        padding: 1px 6px; border-radius: 4px;
      }

      [data-bs-theme="dark"] .tpl-form-page .tpl-word-warn {
        background: rgba(245,158,11,0.14) !important;
        color: #fbbf24 !important;
        border-color: rgba(245,158,11,0.35) !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-docx-info {
        background: var(--vz-secondary-bg) !important;
        border-color: var(--vz-border-color) !important;
        color: rgba(255,255,255,0.80) !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-preview-label {
        color: #c4b5fd !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-readonly-body {
        color: rgba(255,255,255,0.85) !important;
      }
      /* Upload loader veil — dark surface + lighter text so it doesn't flash
         white over the dark card/preview. */
      [data-bs-theme="dark"] .tpl-form-page .tpl-upload-veil {
        background: rgba(17,24,39,0.82) !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-upload-veil .tpl-veil-title {
        color: #6ee7b7 !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-upload-veil .tpl-veil-sub {
        color: rgba(255,255,255,0.62) !important;
      }

      /* Save-in-flight scrim. Light: a white wash that fades the form behind
         the pill. Dark: the same gesture built the other way round — the wash
         darkens instead of lightening, and the pill becomes the card surface,
         because a white chip on a white haze was the only light object left on
         the page while a save was running (bug #18). */
      .tpl-form-page .tpl-saving-veil {
        position: absolute; inset: 0; z-index: 20;
        display: flex; align-items: center; justify-content: center;
        cursor: wait;
        background: rgba(255,255,255,.55);
        backdrop-filter: blur(1px);
      }
      .tpl-form-page .tpl-saving-pill {
        display: inline-flex; align-items: center; gap: 9px;
        padding: 9px 16px; border-radius: 10px;
        font-size: 12.5px; font-weight: 700;
        background: #fff;
        border: 1px solid #e5e7eb;
        box-shadow: 0 6px 20px rgba(16,24,40,.10);
        color: #4338ca;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-saving-veil,
      [data-layout-mode="dark"] .tpl-form-page .tpl-saving-veil {
        background: rgba(17,24,39,0.62) !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-saving-pill,
      [data-layout-mode="dark"] .tpl-form-page .tpl-saving-pill {
        background: var(--vz-card-bg) !important;
        border-color: var(--vz-border-color) !important;
        box-shadow: 0 6px 20px rgba(0,0,0,.45) !important;
        color: #c4b5fd !important;
      }

      [data-bs-theme="dark"] .tpl-form-page .tpl-form-footer {
        background: var(--vz-secondary-bg) !important;
        border-top-color: var(--vz-border-color) !important;
      }
      /* Both dark attributes. The rule was bound to [data-bs-theme] alone, so
         under the [data-layout-mode="dark"] variant nothing matched and the
         buttons kept the inline light palette they used to carry — Cancel and
         Back sat as two white chips on the dark footer. (CBC #46)
         The fill/border/text are now on the class rather than inline, so a
         stylesheet can actually reach them without needing !important to beat
         an inline declaration. */
      .tpl-form-page .tpl-btn-ghost {
        background: #fff;
        border: 1px solid #d1d5db;
        color: #374151;
      }
      .tpl-form-page .tpl-btn-ghost:disabled { color: #9ca3af; cursor: default; }

      /* Hover, on every footer button (QA #123). */
      .tpl-form-page .tpl-btn-ghost,
      .tpl-form-page .tpl-btn-next,
      .tpl-form-page .tpl-btn-publish {
        transition: background .15s ease, border-color .15s ease, color .15s ease,
                    box-shadow .15s ease, transform .15s ease, filter .15s ease;
      }
      .tpl-form-page .tpl-btn-ghost:hover:not(:disabled) {
        background: #f3f4f6;
        border-color: #9ca3af;
        color: #111827;
      }
      .tpl-form-page .tpl-btn-next {
        background: #6366f1; color: #fff; border: 0;
      }
      .tpl-form-page .tpl-btn-next:hover:not(:disabled) {
        background: #4f46e5;
        box-shadow: 0 6px 16px rgba(99, 102, 241, .35);
        transform: translateY(-1px);
      }
      .tpl-form-page .tpl-btn-publish {
        background: linear-gradient(135deg, #6366f1, #8b5cf6); color: #fff; border: 0;
      }
      .tpl-form-page .tpl-btn-publish:hover:not(:disabled) {
        filter: brightness(1.06);
        box-shadow: 0 6px 16px rgba(124, 92, 252, .38);
        transform: translateY(-1px);
      }
      /* Saving is a disabled state these two spend real time in, so it has
         to read as inert rather than merely unhovered. */
      .tpl-form-page .tpl-btn-next:disabled,
      .tpl-form-page .tpl-btn-publish:disabled {
        opacity: .6; cursor: default; transform: none; box-shadow: none; filter: none;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-btn-ghost,
      [data-layout-mode="dark"] .tpl-form-page .tpl-btn-ghost {
        background: var(--vz-card-bg) !important;
        border-color: var(--vz-border-color) !important;
        color: var(--vz-body-color) !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-btn-ghost:hover:not(:disabled),
      [data-layout-mode="dark"] .tpl-form-page .tpl-btn-ghost:hover:not(:disabled) {
        background: color-mix(in srgb, #fff 8%, var(--vz-card-bg)) !important;
        border-color: color-mix(in srgb, #fff 22%, var(--vz-border-color)) !important;
      }
      [data-bs-theme="dark"] .tpl-form-page .tpl-btn-ghost:disabled,
      [data-layout-mode="dark"] .tpl-form-page .tpl-btn-ghost:disabled {
        color: var(--vz-secondary-color) !important;
        opacity: 0.65;
      }
    `}</style>
  );
}
