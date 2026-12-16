import { useState, useEffect } from 'react';
import { Card, CardBody, Button, Spinner, Alert } from 'reactstrap';
import api from '../../api';
import { RETIRED_MASTER_PERM_SLUGS, dropEmptiedParents, withSupplierWording } from '../../constants';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import BusyOverlay from '../../components/ui/BusyOverlay';
import PermissionMatrix, {
  extractLeafPermissions,
  emptyPerms,
  type PermKey,
  type PermModule,
  type PermRow,
} from '../../components/PermissionMatrix';
import { ShimmerPermissions } from '../../components/ui/Shimmer';

// Same hidden slugs ClientPermissions hides — these are tenant/admin-level
// modules that don't apply to a single employee.
const HIDDEN_SLUGS = new Set(['clients', 'plans', 'payments', 'settings', 'permissions', 'master.organization_types']);

// Temporarily hidden from this page — the modules still exist and keep any permissions already
// granted (they are carried through every save unchanged). To show one again, comment out its line.
const TEMP_HIDDEN_SLUGS = new Set<string>([
  'inventory',   // Inventory Management System
  'dev-tools',   // Dev Tools
  ...RETIRED_MASTER_PERM_SLUGS,   // masters with no card on the Master Control Center
]);

// EmployeeRow is duplicated here so this page has zero hard dependency on the
// HR module's internal types — keeps it usable from any caller.
export interface EmployeePermsTarget {
  id: string;          // EMP-1063 — display identifier; not used to address the backend.
  name: string;
  email: string;
  initials?: string;
  accent?: string;
  department?: string;
  designation?: string;
  primaryRole?: string;
  ancillaryRole?: string | string[] | null;
  manager?: string;
  // Backend identifiers — required for permission save to target the correct
  // user. `user_id` is the FK to the login account; `_raw` is the original
  // ApiEmployee shape smuggled through by HrEmployees apiToRow().
  user_id?: number;
  _raw?: { user_id?: number | null } & Record<string, any>;
}

interface Props {
  employeeId: string;
  employee?: EmployeePermsTarget;
  onBack: () => void;
}

export default function EmployeePermissions({ employeeId, employee, onBack }: Props) {
  const toast = useToast();
  const { user: authUser } = useAuth();
  const isSuperAdmin = authUser?.user_type === 'super_admin';
  const [modules, setModules] = useState<PermModule[]>([]);
  const [matrix, setMatrix] = useState<Record<number, PermRow>>({});
  // TEMP_HIDDEN_SLUGS modules: not rendered or counted, but their loaded values are re-sent on save
  // (a user save replaces all of that user's rows, so leaving them out would revoke them).
  const [hiddenModules, setHiddenModules] = useState<PermModule[]>([]);
  const [hiddenMatrix, setHiddenMatrix] = useState<Record<number, PermRow>>({});
  // Granter's own perms — used to disable checkboxes for flags they can't pass
  // down. Without this, the UI lets you toggle anything and the save call
  // surprises you with a 422 from PermissionController:208 ("you cannot grant
  // a permission that you don't have"). Mirrors Permissions.tsx.
  const [myPerms, setMyPerms] = useState<Record<string, Record<PermKey, boolean>> | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // The backend permission API targets the LOGIN user id (users.id), not
  // the employee row id. Source priority:
  //   1) employee.user_id            — explicit field if caller set it
  //   2) employee._raw.user_id       — what HrEmployees.apiToRow() smuggles
  //   3) digit-strip of the URL slug — last-resort fallback for legacy
  //      mock pages that pass numeric ids in the URL.
  // Without (1) or (2) the save call hits the wrong user and the backend
  // rejects with "You can only assign permissions to users you manage".
  const numericId = Number(
    employee?.user_id
      ?? employee?._raw?.user_id
      ?? String(employeeId).replace(/\D/g, '')
  );

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    (async () => {
      try {
        /* One request, not three. The module list, the employee's grants and the
           admin's own grants were three parallel calls, each paying the request
           floor (~6s on the server as three sequential awaits originally). The
           bundle pays the floor once and returns all three; mapped back to the
           same shapes so the parsing below is unchanged. (A super-admin needs no
           "mine"; the server returns mine: null for them.) */
        const { data: bundle } = await api.get(`/permissions/bundle/${numericId}`);
        const modRes = { data: bundle.modules ?? [] };
        const permRes = bundle.target ? { data: bundle.target } : null;
        const meRes = (authUser && !isSuperAdmin && bundle.mine) ? { data: bundle.mine } : null;

        const all: PermModule[] = withSupplierWording((modRes.data as PermModule[]).filter(m => !HIDDEN_SLUGS.has(m.slug)));
        const mods = dropEmptiedParents(all, all.filter(mod => !TEMP_HIDDEN_SLUGS.has(mod.slug)));
        const hidMods = all.filter(mod => TEMP_HIDDEN_SLUGS.has(mod.slug));
        const m: Record<number, PermRow> = {};
        mods.forEach(mod => { m[mod.id] = emptyPerms(); });
        const hm: Record<number, PermRow> = {};
        hidMods.forEach(mod => { hm[mod.id] = emptyPerms(); });

        if (permRes) {
          {
            const perms = permRes.data?.permissions || [];
            perms.forEach((p: any) => {
              const target = m[p.module_id] ? m : hm[p.module_id] ? hm : null;
              if (target) {
                target[p.module_id] = {
                  can_view: !!p.can_view, can_add: !!p.can_add, can_edit: !!p.can_edit,
                  can_delete: !!p.can_delete, can_export: !!p.can_export,
                  can_import: !!p.can_import, can_approve: !!p.can_approve,
            is_auto: !!p.is_auto,
                };
              }
            });
          } /* a null permRes means the employee is not yet a backend user */
        }

        // Load granter's own perms for client-side masking. Super_admin
        // bypasses (grantableBy stays null → all checkboxes enabled).
        if (meRes) {
          {
            const grants: Record<string, Record<PermKey, boolean>> = {};
            (meRes.data?.permissions || []).forEach((p: any) => {
              if (p.module) {
                grants[p.module.slug] = {
                  can_view: !!p.can_view, can_add: !!p.can_add, can_edit: !!p.can_edit,
                  can_delete: !!p.can_delete, can_export: !!p.can_export,
                  can_import: !!p.can_import, can_approve: !!p.can_approve,
                };
              }
            });
            if (!cancelled) setMyPerms(grants);
          } /* a null meRes means super admin, or the read failed - the backend still validates */
        }

        if (!cancelled) {
          setModules(mods);
          setMatrix(m);
          setHiddenModules(hidMods);
          setHiddenMatrix(hm);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [numericId, authUser?.id, isSuperAdmin]);

  const handleSave = async () => {
    if (!numericId) {
      toast.error('Cannot save', `${employee?.name || employeeId} is not linked to a backend user yet.`);
      return;
    }
    setSaving(true);
    try {
      // Strip any flag the granter doesn't have themselves. Defence-in-depth
      // on top of the disabled checkboxes in PermissionMatrix — without this,
      // legacy matrix state (e.g. a flag that USED to be grantable) would 422
      // on save. Same pattern as Permissions.tsx:114-137.
      // A user save replaces all of the user's rows: the temporarily hidden modules ride along unchanged.
      const saveModules = [...modules, ...hiddenModules];
      const raw = extractLeafPermissions(saveModules, { ...hiddenMatrix, ...matrix });
      const moduleSlugById = new Map(saveModules.map(m => [m.id, m.slug]));
      const permissions = myPerms === null
        ? raw
        : raw.map(p => {
            const slug = moduleSlugById.get(p.module_id);
            const grantable = (slug && myPerms[slug]) || ({} as Record<PermKey, boolean>);
            return {
              module_id: p.module_id,
              can_view:    p.can_view    && !!grantable.can_view,
              can_add:     p.can_add     && !!grantable.can_add,
              can_edit:    p.can_edit    && !!grantable.can_edit,
              can_delete:  p.can_delete  && !!grantable.can_delete,
              can_export:  p.can_export  && !!grantable.can_export,
              can_import:  p.can_import  && !!grantable.can_import,
              can_approve: p.can_approve && !!grantable.can_approve,
            };
          });
      const res = await api.post(`/permissions/user/${numericId}`, { permissions });
      toast.success('Saved', `${res.data?.saved_count || permissions.length} permissions updated for ${employee?.name || employeeId}`);
    } catch (err: any) {
      toast.error('Error', err.response?.data?.message || 'Failed to save permissions');
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <ShimmerPermissions />;

  const initials = employee?.initials
    || (employee?.name ? employee.name.split(' ').map(p => p[0]).slice(0, 2).join('').toUpperCase() : 'EM');
  const accent = employee?.accent || '#7c5cfc';

  return (
    <>
      {!employee && (
        <Alert color="warning">
          <i className="ri-alert-line me-1"></i>
          Employee details not provided — only the ID ({employeeId}) is available. Some surface info may be missing.
        </Alert>
      )}

      {/* Compact employee + permissions header.
          Slim hero on top (title + breadcrumb + save).
          One identity row below: avatar dominates left; on the right are name/ID/status,
          email, and inline meta chips (Dept · Desig · Primary · Ancillary · Manager). */}
      <Card
        className="shadow-sm mb-2 overflow-hidden ep-perm-card"
        style={{ borderRadius: 14, border: 'none' }}
      >
        <style>{`
          /* Deep blue hero — solid corporate navy palette
             (#000066 → #00008b). Subtle dotted texture overlay only. */
          .ep-perm-card {
            position: relative;
            color: #fff;
            background: linear-gradient(120deg, #000066 0%, #00008b 100%);
            box-shadow: 0 8px 26px rgba(0,0,102,0.30);
          }
          .ep-perm-card::before {
            content: ''; position: absolute; inset: 0;
            background-image: radial-gradient(rgba(255,255,255,0.06) 1px, transparent 1px);
            background-size: 16px 16px;
            opacity: 0.30; pointer-events: none;
          }
          .ep-perm-card > * { position: relative; z-index: 1; }

          /* Translucent chip — colour driven by per-chip CSS vars below. */
          .ep-chip {
            display: inline-flex; align-items: center; gap: 5px;
            padding: 2px 9px; border-radius: 999px;
            background: var(--chip-bg, rgba(255,255,255,0.06));
            border: 1px solid var(--chip-border, rgba(255,255,255,0.14));
            font-size: 12px; line-height: 1.3; max-width: 100%; min-width: 0;
          }
          .ep-chip i { font-size: 13px; color: var(--chip-fg, rgba(255,255,255,0.80)); flex-shrink: 0; }
          .ep-chip-label { color: rgba(255,255,255,0.60); font-weight: 500; flex-shrink: 0; }
          .ep-chip-value { color: var(--chip-fg, #fff); font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
          .ep-chip-value-pill {
            display: inline-flex; align-items: center;
            padding: 1px 8px; border-radius: 999px;
            background: var(--chip-pill-bg, rgba(255,255,255,0.12));
            color: var(--chip-fg, #fff);
            border: 1px solid var(--chip-border, rgba(255,255,255,0.25));
            font-weight: 600; font-size: 11.5px; margin-right: 4px;
          }
          .ep-chip-value-pill:last-child { margin-right: 0; }
          .ep-chip-empty { color: rgba(255,255,255,0.40); font-weight: 500; }

          /* Both header buttons live here rather than in inline styles, because
             inline styles cannot carry :hover — the two controls had no hover
             feedback at all, so neither looked clickable. */
          .ep-hdr-btn {
            display: inline-flex; align-items: center; justify-content: center; gap: 8px;
            height: 34px; padding: 0 15px; border-radius: 9px;
            font-size: 12.5px; font-weight: 700; white-space: nowrap;
            cursor: pointer;
            transition: background .15s ease, border-color .15s ease, transform .15s ease, box-shadow .15s ease;
          }
          .ep-hdr-btn:active { transform: translateY(0); }

          /* A 12%-white fill on a navy header is barely a shade off the
             background, so the button dissolved into the strip. A solid outline
             is what makes it read as a control at all; the fill only supports it. */
          .ep-back-btn {
            background: rgba(255,255,255,0.14);
            border: 1.5px solid rgba(255,255,255,0.60);
            color: #fff;
          }
          .ep-back-btn:hover {
            background: rgba(255,255,255,0.28);
            border-color: #fff;
            color: #fff;
            transform: translateY(-1px);
          }

          /* Square dismiss control — the hero's only action now. */
          .ep-close-btn {
            width: 34px; padding: 0;
            background: rgba(255,255,255,0.14);
            border: 1.5px solid rgba(255,255,255,0.60);
            color: #fff;
          }
          .ep-close-btn:hover {
            background: rgba(255,255,255,0.28);
            border-color: #fff;
            transform: translateY(-1px);
          }

          .ep-save-btn {
            background: #fff; color: #0c1740; border: 1.5px solid #fff;
            box-shadow: 0 4px 14px rgba(0,0,0,0.35);
          }
          .ep-save-btn:hover:not(:disabled) {
            background: #fff; color: #0c1740;
            transform: translateY(-1px);
            box-shadow: 0 8px 20px rgba(0,0,0,0.45);
          }
          .ep-save-btn:disabled { opacity: 0.7; cursor: not-allowed; }

          /* The footer's Save — identical geometry to the header's, filled
             violet because it sits on a light surface instead of navy. */
          .ep-save-btn--solid {
            background: linear-gradient(135deg, #a855f7 0%, #9333ea 60%, #7c3aed 100%);
            color: #fff; border: 1.5px solid transparent;
            box-shadow: 0 6px 16px rgba(147,51,234,0.35);
          }
          .ep-save-btn--solid:hover:not(:disabled) {
            color: #fff;
            transform: translateY(-1px);
            box-shadow: 0 10px 22px rgba(147,51,234,0.45);
          }
          .ep-save-btn--solid:disabled { opacity: 0.7; cursor: not-allowed; }
        `}</style>

        {/* Profile hero — identity leads, the Save/Back actions stay on the right.
            The old "Manage Permissions" title + breadcrumb row was dropped; the
            employee's own details are the header now. */}
        <div
          className="d-flex gap-3 align-items-start justify-content-between flex-wrap"
          style={{ padding: '14px 18px' }}
        >
          <div className="d-flex gap-2 align-items-center min-w-0 flex-grow-1">
          <div
            className="d-flex align-items-center justify-content-center text-white fw-bold flex-shrink-0"
            style={{
              width: 42, height: 42, fontSize: 15,
              borderRadius: 11,
              background: `linear-gradient(135deg, ${accent}, ${accent}cc)`,
              boxShadow: `0 8px 22px ${accent}55, 0 0 0 2px rgba(255,255,255,0.14)`,
            }}
          >
            {initials}
          </div>

          <div className="flex-grow-1 min-w-0">
            {/* Name + ID + Active + email — inline */}
            <div className="d-flex align-items-center gap-2 flex-wrap">
              <h5 className="mb-0 fw-bold text-white" style={{ letterSpacing: '-0.01em', fontSize: 16 }}>
                {employee?.name || employeeId}
              </h5>
              <span
                className="d-inline-flex align-items-center fw-semibold font-monospace"
                style={{
                  fontSize: 11,
                  padding: '2px 8px',
                  borderRadius: 999,
                  background: 'rgba(99,102,241,0.20)',
                  color: '#c7d2fe',
                  border: '1px solid rgba(99,102,241,0.40)',
                }}
              >
                {employeeId}
              </span>
              <span
                className="d-inline-flex align-items-center gap-1 fw-semibold"
                style={{
                  fontSize: 10.5,
                  padding: '2px 8px',
                  borderRadius: 999,
                  background: 'rgba(34,197,94,0.18)',
                  color: '#86efac',
                  border: '1px solid rgba(34,197,94,0.40)',
                }}
              >
                <span style={{ width: 5, height: 5, borderRadius: '50%', background: '#22c55e', boxShadow: '0 0 6px rgba(34,197,94,0.85)' }} />
                Active
              </span>
              {employee?.email && (
                <a
                  href={`mailto:${employee.email}`}
                  className="text-decoration-none d-inline-flex align-items-center gap-1"
                  style={{ fontSize: 12, color: 'rgba(255,255,255,0.70)' }}
                >
                  <i className="ri-mail-line" style={{ fontSize: 13 }} />
                  {employee.email}
                </a>
              )}
            </div>

            {/* Meta chips — Department · Designation · Primary Role · Ancillary Role · Manager.
                Each chip uses a translucent accent matching the EmployeeProfile pill style. */}
            {(() => {
              /* A chip's text, whichever shape the employee arrived in.
               *
               * Reached from the employee list, `employee` is that list's row:
               * department, designation and the roles are already strings.
               * Opened by URL — a refresh, a pasted link, a bookmark — the
               * route wrapper fetches /employees/{id} instead and hands over
               * the raw record, where those same fields are {id, name, code}.
               * Rendering one of those put "Objects are not valid as a React
               * child" on the screen: the page could be walked into but never
               * reloaded. */
              const chipText = (v: unknown): string => {
                if (v === null || v === undefined) return '';
                if (typeof v === 'object') {
                  const o = v as Record<string, unknown>;
                  return String(o.name ?? o.title ?? o.label ?? o.code ?? '');
                }
                return String(v);
              };
              const rawAncillary = Array.isArray(employee?.ancillaryRole)
                ? (employee?.ancillaryRole as unknown[])
                : (employee?.ancillaryRole ? [employee.ancillaryRole as unknown] : []);
              const ancillaryList = rawAncillary.map(chipText).filter(Boolean);
              const chips = [
                { label: 'Department',     value: chipText(employee?.department),             icon: 'ri-building-2-line',  fg: '#93c5fd', bg: 'rgba(59,130,246,0.14)',  border: 'rgba(59,130,246,0.40)',  pillBg: 'rgba(59,130,246,0.22)' },
                { label: 'Designation',    value: chipText(employee?.designation),            icon: 'ri-briefcase-line',   fg: '#fcd34d', bg: 'rgba(245,158,11,0.14)',  border: 'rgba(245,158,11,0.40)',  pillBg: 'rgba(245,158,11,0.22)' },
                { label: 'Primary Role',   value: chipText(employee?.primaryRole),            icon: 'ri-user-star-line',   fg: '#99f6e4', bg: 'rgba(20,184,166,0.14)',  border: 'rgba(20,184,166,0.40)',  pillBg: 'rgba(20,184,166,0.22)' },
                { label: 'Ancillary Role', value: ancillaryList.length ? ancillaryList : null, icon: 'ri-team-line',        fg: '#e9d5ff', bg: 'rgba(168,85,247,0.14)',  border: 'rgba(168,85,247,0.40)',  pillBg: 'rgba(168,85,247,0.22)' },
                { label: 'Manager',        value: chipText(employee?.manager),                icon: 'ri-user-shared-line', fg: '#fbcfe8', bg: 'rgba(244,114,182,0.14)', border: 'rgba(244,114,182,0.40)', pillBg: 'rgba(244,114,182,0.22)' },
              ];
              return (
                <div className="d-flex flex-wrap gap-2 mt-1">
                  {chips.map(c => (
                    <span
                      key={c.label}
                      className="ep-chip"
                      style={{
                        ['--chip-fg' as any]: c.fg,
                        ['--chip-bg' as any]: c.bg,
                        ['--chip-border' as any]: c.border,
                        ['--chip-pill-bg' as any]: c.pillBg,
                      }}
                    >
                      <i className={c.icon} />
                      <span className="ep-chip-label">{c.label}:</span>
                      {Array.isArray(c.value) ? (
                        c.value.length === 0
                          ? <span className="ep-chip-empty">—</span>
                          : c.value.map(v => (
                              <span key={v} className="ep-chip-value-pill">{v}</span>
                            ))
                      ) : (
                        <span className="ep-chip-value">{c.value || <span className="ep-chip-empty">—</span>}</span>
                      )}
                    </span>
                  ))}
                </div>
              );
            })()}
          </div>
          </div>
          {/* Close only — Save lives in the footer bar, so the hero carries just
              the dismiss control (ticket: drop Save here, Back → close icon). */}
          <div className="d-flex align-items-start flex-shrink-0">
            <button
              type="button"
              onClick={onBack}
              className="ep-hdr-btn ep-close-btn flex-shrink-0"
              title="Close"
              aria-label="Close"
            >
              <i className="ri-close-line" style={{ fontSize: 20 }} />
            </button>
          </div>
        </div>
      </Card>

      {/* The matrix (rows 2 and 3) is closed while the save is in flight, so a
          tick cannot slip in behind a request already sent — BusyOverlay takes
          the pointer events with it (see .busy-content.is-busy). */}
      <BusyOverlay busy={saving} label="Saving permissions…">
        <PermissionMatrix
          modules={modules}
          matrix={matrix}
          onChange={setMatrix}
          grantableBy={isSuperAdmin ? null : myPerms}
          footer={
            /* Save bar — flush at the bottom of the table card, a top-border
               divider from the grid, symmetric padding above and below. */
            <div className="border-top bg-light-subtle d-flex justify-content-between align-items-center flex-wrap gap-2 px-3 py-3">
              <span className="text-muted fs-13">
                <i className="ri-edit-box-line me-1 text-primary"></i>
                Editing: <strong className="text-dark">{employee?.name || employeeId}</strong>
              </span>
              <button
                type="button"
                className="ep-hdr-btn ep-save-btn--solid"
                onClick={handleSave}
                disabled={saving}
                style={{ minWidth: 180 }}
              >
                {saving ? (
                  <>
                    <Spinner size="sm" type="border" className="text-white" style={{ width: '1rem', height: '1rem', borderWidth: 2 }} />
                    <span>Saving...</span>
                  </>
                ) : (
                  <>
                    <i className="ri-shield-check-line" style={{ fontSize: 16 }}></i>
                    Save Permissions
                  </>
                )}
              </button>
            </div>
          }
        />
      </BusyOverlay>
    </>
  );
}
