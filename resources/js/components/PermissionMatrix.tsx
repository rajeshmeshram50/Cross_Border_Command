import { useEffect, useMemo, useState, useRef, type ReactElement, type ReactNode } from 'react';
import { Badge, Button, Card, CardBody, Input, Spinner } from 'reactstrap';
import { resolveDependencies } from '../utils/moduleDependencies';

export interface PermModule {
  id: number;
  parent_id: number | null;
  name: string;
  slug: string;
  icon: string;
  is_default: boolean;
  sort_order: number;
  description?: string;
}

export type PermKey = 'can_view' | 'can_add' | 'can_edit' | 'can_delete' | 'can_export' | 'can_import' | 'can_approve';

/**
 * A matrix row. `is_auto` marks a row the dependency matrix granted rather than
 * one the operator ticked — it is NOT a permission, so it is deliberately kept
 * out of PermKey and never counted, rendered, or toggled as a column.
 *
 * The distinction has to be stored, not guessed: both kinds of row are usually
 * can_view-only, and inferring "this one was implied" collapses on mutually
 * dependent modules (Payroll requires Exit, Exit requires Payroll — each
 * explains the other, so every row looks implied and the seed set empties).
 */
export type PermRow = Record<PermKey, boolean> & { is_auto?: boolean };

// Every action below requires being able to see the module, so granting any of
// them implies can_view. Mirrors the backend rule in
// PermissionController::savePermissions — keep the two in sync.
const ACTION_KEYS: PermKey[] = ['can_add', 'can_edit', 'can_delete', 'can_export', 'can_import', 'can_approve'];

/** Force can_view on for any leaf row that has at least one action flag set. */
function withImpliedView(
  next: Record<number, PermRow>
): Record<number, PermRow> {
  const out: Record<number, PermRow> = {};
  for (const [id, row] of Object.entries(next)) {
    const merged = { ...row };
    if (ACTION_KEYS.some((k) => merged[k])) merged.can_view = true;
    out[Number(id)] = merged;
  }
  return out;
}

export const PERMS: { key: PermKey; label: string; icon: string; color: string }[] = [
  { key: 'can_view', label: 'View', icon: 'ri-eye-line', color: 'info' },
  { key: 'can_add', label: 'Add', icon: 'ri-add-line', color: 'success' },
  { key: 'can_edit', label: 'Edit', icon: 'ri-pencil-line', color: 'warning' },
  { key: 'can_delete', label: 'Delete', icon: 'ri-delete-bin-line', color: 'danger' },
  { key: 'can_export', label: 'Export', icon: 'ri-download-2-line', color: 'primary' },
  { key: 'can_import', label: 'Import', icon: 'ri-upload-2-line', color: 'secondary' },
  { key: 'can_approve', label: 'Approve', icon: 'ri-check-double-line', color: 'primary' },
];

// Unified navy accent for every leaf — icons still vary per module for identity,
// but colors are single-hue so the table isn't visually noisy.
const ACCENT = 'rgb(64, 81, 137)';

const LEAF_ICON: Record<string, string> = {
  'dashboard':   'ri-dashboard-2-fill',
  'clients':     'ri-building-fill',
  'branches':    'ri-git-branch-fill',
  'employees':   'ri-user-settings-fill',
  'plans':       'ri-bank-card-fill',
  'payments':    'ri-money-rupee-circle-fill',
  'permissions': 'ri-shield-check-fill',
  'profile':     'ri-account-circle-fill',
  'settings':    'ri-settings-3-fill',
  'my-plan':     'ri-calendar-schedule-fill',
};

const getLeafStyle = (slug: string): { color: string; icon: string } => {
  if (LEAF_ICON[slug]) return { color: ACCENT, icon: LEAF_ICON[slug] };
  if (slug.startsWith('master.')) return { color: ACCENT, icon: 'ri-folder-user-fill' };
  return { color: ACCENT, icon: 'ri-file-list-3-fill' };
};

export const emptyPerms = (): Record<PermKey, boolean> => ({
  can_view: false, can_add: false, can_edit: false, can_delete: false,
  can_export: false, can_import: false, can_approve: false,
});

/** Tri-state checkbox — shows indeterminate when 0 < on < total. */
function TriStateCheckbox({
  on, total, disabled, onToggle, title,
}: {
  on: number; total: number; disabled: boolean;
  onToggle: () => void; title: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = on > 0 && on < total;
  }, [on, total]);
  return (
    <div className="form-check d-flex justify-content-center m-0">
      <input
        ref={ref}
        type="checkbox"
        className="form-check-input"
        style={{ width: '0.95rem', height: '0.95rem', cursor: disabled ? 'not-allowed' : 'pointer' }}
        checked={total > 0 && on === total}
        onChange={onToggle}
        disabled={disabled}
        title={title}
      />
    </div>
  );
}

interface Props {
  modules: PermModule[];
  matrix: Record<number, PermRow>;
  onChange: (next: Record<number, PermRow>) => void;
  /** If provided, disables checkboxes user can't grant (keyed by module slug). Pass null for super admin. */
  grantableBy?: Record<string, Record<PermKey, boolean>> | null;
  loading?: boolean;
  /** Auto-expand all Master category parents by default */
  autoExpandMasterCategories?: boolean;
  /** Rendered inside the table card, below the grid — keeps the save bar in the
   *  same card as the table instead of a separate one. */
  footer?: ReactNode;
}

export default function PermissionMatrix({
  modules,
  matrix,
  onChange,
  grantableBy = null,
  loading = false,
  autoExpandMasterCategories = true,
  footer,
}: Props) {
  const [expanded, setExpanded] = useState<Record<number, boolean>>({});

  /* Size the grid so the PAGE itself does not scroll — only the grid does.
   *
   * Two nested scrollers is what makes a long list feel laggy here: the wheel
   * hands its delta to whichever one is under the pointer, the page and the
   * grid take turns moving, and the header slides while the rows do not.
   *
   * So the height is derived from the page scroller rather than the window:
   * everything above the grid, plus everything below it (the Save bar, the
   * footer), is subtracted from the scroller's visible height and the grid
   * takes the rest. Measuring against the window instead is wrong the moment
   * the page happens to be scrolled — the grid comes out too tall and leaves
   * the page scrolling as well, which is the state this replaces.
   *
   * Measured, not hard-coded: the three pages that render this matrix
   * (employee, client, standalone) each put a different amount of heading
   * above it. */
  const gridRef = useRef<HTMLDivElement | null>(null);
  const [gridH, setGridH] = useState(0);
  useEffect(() => {
    const scrollerOf = (node: HTMLElement): HTMLElement => {
      for (let p = node.parentElement; p; p = p.parentElement) {
        const oy = getComputedStyle(p).overflowY;
        if (oy === 'auto' || oy === 'scroll') return p;
      }
      return document.scrollingElement as HTMLElement || document.documentElement;
    };
    const fit = () => {
      const el = gridRef.current;
      if (!el) return;
      const sc = scrollerOf(el);
      // Offsets taken through the scroller's own box so they hold whatever the
      // current scroll position is.
      const above = el.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop;
      // `below` is what sits under the grid inside the scroller. It is read off
      // the current layout, so the sum must balance exactly: subtracting any
      // extra margin here would take another slice off the grid on every single
      // refit instead of settling on one height.
      const below = Math.max(0, sc.scrollHeight - (above + el.offsetHeight));
      setGridH(Math.max(320, Math.floor(sc.clientHeight - above - below)));
    };
    // Twice: the first pass settles the grid, the second reads the layout it
    // produced (a shorter grid can drop a scrollbar and reflow what is below).
    const run = () => { fit(); requestAnimationFrame(fit); };
    run();
    window.addEventListener('resize', run);
    return () => window.removeEventListener('resize', run);
  }, [loading, modules.length]);

  // Build tree
  const tree = useMemo(() => {
    const byId = new Map<number, PermModule>();
    const children = new Map<number | null, PermModule[]>();
    modules.forEach(m => byId.set(m.id, m));
    modules.forEach(m => {
      const key = m.parent_id ?? null;
      if (!children.has(key)) children.set(key, []);
      children.get(key)!.push(m);
    });
    children.forEach(arr => arr.sort((a, b) => a.sort_order - b.sort_order));
    const roots = modules
      .filter(m => !m.parent_id || !byId.has(m.parent_id))
      .sort((a, b) => a.sort_order - b.sort_order);
    return { byId, children, roots };
  }, [modules]);

  // Auto-expand
  useEffect(() => {
    if (modules.length === 0) return;
    const next: Record<number, boolean> = {};
    // Master root auto-expands only when category auto-expand is on; pages
    // that want a fully-collapsed matrix pass autoExpandMasterCategories={false}.
    tree.roots.forEach(r => { next[r.id] = autoExpandMasterCategories && r.slug === 'master'; });
    if (autoExpandMasterCategories) {
      modules.forEach(m => {
        if (m.slug.startsWith('master.') && tree.children.has(m.id)) next[m.id] = true;
      });
    }
    setExpanded(prev => ({ ...next, ...prev }));
  }, [modules, tree, autoExpandMasterCategories]);

  const isLeaf = (m: PermModule) => !tree.children.has(m.id);
  const leaves = useMemo(() => modules.filter(isLeaf), [modules, tree]);

  const isPermAllowed = (slug: string, key: PermKey) => {
    if (!grantableBy) return true;
    if (grantableBy[slug] === undefined) return false;
    return !!grantableBy[slug][key];
  };

  const getDescendantLeaves = (parentId: number): PermModule[] => {
    const out: PermModule[] = [];
    const stack: number[] = [parentId];
    while (stack.length) {
      const id = stack.pop()!;
      const kids = tree.children.get(id) || [];
      kids.forEach(k => {
        if (isLeaf(k)) out.push(k);
        else stack.push(k.id);
      });
    }
    return out;
  };

  const bySlug = useMemo(() => {
    const map = new Map<string, PermModule>();
    modules.forEach(m => map.set(m.slug, m));
    return map;
  }, [modules]);

  /**
   * Which modules are currently pulled in as dependencies, and by whom.
   * Keyed by module id → names of the modules that require it. Drives both the
   * auto-tick in emit() and the read-only lock on the View checkbox.
   */
  const dependencyCauses = useMemo(() => {
    const explicitSlugs: string[] = [];
    leaves.forEach(m => {
      const row = matrix[m.id];
      if (!row || row.is_auto) return;
      if (PERMS.some(p => row[p.key])) explicitSlugs.push(m.slug);
    });
    const resolved = resolveDependencies(explicitSlugs);
    const out: Record<number, string[]> = {};
    Object.entries(resolved).forEach(([slug, causes]) => {
      const mod = bySlug.get(slug);
      if (!mod || !isLeaf(mod)) return;
      out[mod.id] = causes.map(c => bySlug.get(c)?.name || c);
    });
    return out;
  }, [leaves, matrix, bySlug, tree]);

  /**
   * Force can_view on for every module the ticked ones depend on (HRMS
   * dependency matrix). Only view is implied — a feeder screen never inherits
   * action flags — and anything the granter can't grant is skipped, same as
   * every other cell.
   */
  const withDependencyViews = (
    next: Record<number, PermRow>
  ): Record<number, PermRow> => {
    const explicitSlugs: string[] = [];
    leaves.forEach(m => {
      const row = next[m.id];
      if (!row || row.is_auto) return;
      if (PERMS.some(p => row[p.key])) explicitSlugs.push(m.slug);
    });

    const required = new Set(Object.keys(resolveDependencies(explicitSlugs)));
    const out = { ...next };

    required.forEach(slug => {
      const mod = bySlug.get(slug);
      if (!mod || !isLeaf(mod)) return;
      if (!isPermAllowed(mod.slug, 'can_view')) return;
      const existing = out[mod.id];
      // An explicit grant outranks an implied one — don't demote it to auto,
      // or its action flags would be swept away by the cleanup below.
      if (existing && existing.is_auto === false && PERMS.some(p => existing[p.key])) return;
      out[mod.id] = { ...(existing || emptyPerms()), can_view: true, is_auto: true };
    });

    // Release auto rows nothing requires any more, so unticking the module that
    // pulled a feeder in takes the feeder with it instead of letting the grant
    // grow monotonically.
    leaves.forEach(m => {
      const row = out[m.id];
      if (!row?.is_auto) return;
      if (required.has(m.slug)) return;
      out[m.id] = { ...emptyPerms(), is_auto: false };
    });

    return out;
  };

  // All matrix mutations funnel through emit() so the "action implies view"
  // and "module implies its dependencies" invariants are enforced no matter
  // which control changed (single cell, row, column, branch, or Select-All).
  const emit = (next: Record<number, PermRow>) =>
    onChange(withDependencyViews(withImpliedView(next)));

  // Rows saved before the dependency matrix existed (or edited straight in the
  // DB) can violate the invariants. Normalise once the modules + saved matrix
  // have loaded so what's on screen is what a save would store.
  useEffect(() => {
    if (modules.length === 0 || Object.keys(matrix).length === 0) return;
    const normalized = withDependencyViews(withImpliedView(matrix));
    const changed = Object.keys(normalized).some(id =>
      PERMS.some(p => !!normalized[Number(id)][p.key] !== !!matrix[Number(id)]?.[p.key])
      || !!normalized[Number(id)].is_auto !== !!matrix[Number(id)]?.is_auto
    );
    if (changed) onChange(normalized);
  }, [modules, matrix]);

  const toggle = (modId: number, key: PermKey) => {
    const mod = tree.byId.get(modId);
    if (!mod || !isPermAllowed(mod.slug, key)) return;
    // Touching a cell by hand makes the row the operator's own, so it seeds the
    // dependency walk from here on instead of being treated as implied.
    emit({
      ...matrix,
      [modId]: { ...(matrix[modId] || emptyPerms()), [key]: !(matrix[modId]?.[key]), is_auto: false },
    });
  };

  /** Toggle all 7 permissions on/off for a single leaf row. */
  const toggleRow = (modId: number) => {
    const mod = tree.byId.get(modId);
    if (!mod) return;
    const current = matrix[modId] || emptyPerms();
    const allowedKeys = PERMS.filter(p => isPermAllowed(mod.slug, p.key)).map(p => p.key);
    if (allowedKeys.length === 0) return;
    const allOn = allowedKeys.every(k => current[k]);
    const nextRow: PermRow = { ...current, is_auto: false };
    allowedKeys.forEach(k => { nextRow[k] = !allOn; });
    emit({ ...matrix, [modId]: nextRow });
  };

  /** Row state — how many of 7 perms are granted for this leaf. */
  const rowSummary = (modId: number) => {
    const row = matrix[modId] || emptyPerms();
    const on = PERMS.filter(p => row[p.key]).length;
    return { on, total: PERMS.length };
  };

  const toggleBranch = (parentId: number, key: PermKey) => {
    const desc = getDescendantLeaves(parentId);
    if (desc.length === 0) return;
    const allOn = desc.every(m => matrix[m.id]?.[key]);
    const next = { ...matrix };
    desc.forEach(m => {
      if (!isPermAllowed(m.slug, key)) return;
      next[m.id] = { ...(next[m.id] || emptyPerms()), [key]: !allOn, is_auto: false };
    });
    emit(next);
  };

  /** Toggle ALL perms × ALL descendant leaves under a parent. */
  const toggleBranchAll = (parentId: number) => {
    const desc = getDescendantLeaves(parentId);
    if (desc.length === 0) return;
    const totalSlots: [PermModule, PermKey][] = [];
    desc.forEach(m => PERMS.forEach(p => {
      if (isPermAllowed(m.slug, p.key)) totalSlots.push([m, p.key]);
    }));
    if (totalSlots.length === 0) return;
    const allOn = totalSlots.every(([m, k]) => matrix[m.id]?.[k]);
    const next = { ...matrix };
    totalSlots.forEach(([m, k]) => {
      next[m.id] = { ...(next[m.id] || emptyPerms()), [k]: !allOn, is_auto: false };
    });
    emit(next);
  };

  const branchAllSummary = (parentId: number) => {
    const desc = getDescendantLeaves(parentId);
    let on = 0, total = 0;
    desc.forEach(m => PERMS.forEach(p => {
      if (!isPermAllowed(m.slug, p.key)) return;
      total++;
      if (matrix[m.id]?.[p.key]) on++;
    }));
    return { on, total };
  };

  const toggleColumn = (key: PermKey) => {
    const allOn = leaves.every(m => matrix[m.id]?.[key]);
    const next = { ...matrix };
    leaves.forEach(m => {
      if (!isPermAllowed(m.slug, key)) return;
      next[m.id] = { ...(next[m.id] || emptyPerms()), [key]: !allOn, is_auto: false };
    });
    emit(next);
  };

  const selectAll = (val: boolean) => {
    const next: Record<number, PermRow> = {};
    leaves.forEach(m => {
      next[m.id] = { is_auto: false } as PermRow;
      PERMS.forEach(p => {
        next[m.id][p.key] = val && isPermAllowed(m.slug, p.key);
      });
    });
    emit(next);
  };

  const totalChecks = leaves.reduce((s, m) => s + PERMS.filter(p => matrix[m.id]?.[p.key]).length, 0);
  const maxChecks = leaves.length * PERMS.length;

  const branchSummary = (parentId: number, key: PermKey) => {
    const desc = getDescendantLeaves(parentId);
    const on = desc.filter(m => matrix[m.id]?.[key]).length;
    return { on, total: desc.length };
  };

  const toggleExpand = (id: number) => setExpanded(prev => ({ ...prev, [id]: !prev[id] }));

  const renderRow = (mod: PermModule, depth: number): ReactElement[] => {
    const rows: ReactElement[] = [];
    const hasChildren = tree.children.has(mod.id);
    const rowPerms = matrix[mod.id] || emptyPerms();
    const isOpen = !!expanded[mod.id];

    if (hasChildren) {
      const { on: branchOn, total: branchTotal } = branchAllSummary(mod.id);
      const branchAllOn = branchTotal > 0 && branchOn === branchTotal;
      rows.push(
        <tr key={mod.id}>
          <td className="py-2" style={{ paddingLeft: `${0.75 + depth * 1.75}rem` }}>
            <div className="d-flex align-items-center gap-2 min-w-0">








              <button
                type="button"
                className="btn btn-sm p-0 border-0 bg-transparent"
                onClick={() => toggleExpand(mod.id)}
                style={{ width: 20, height: 20 }}
              >
                <i className={`ri-arrow-${isOpen ? 'down' : 'right'}-s-line fs-16 text-muted`}></i>
              </button>
              <div className="avatar-xs">
                <span className="avatar-title rounded fs-4 perm-mod-ico">
                  <i className={`ri-folder${isOpen ? '-open' : ''}-fill`}></i>
                </span>
              </div>
              <div className="min-w-0">
                <strong className="d-block text-truncate" title={mod.name}>{mod.name}</strong>
                {mod.description && <div className="text-muted fs-11 text-truncate" title={mod.description}>{mod.description}</div>}
              </div>
              <Badge
                pill
                className="ms-2"
                style={{ background: ACCENT, color: '#fff' }}
              >
                {(tree.children.get(mod.id) || []).length}
              </Badge>
            </div>
          </td>
          <td className="text-center py-2">
            <TriStateCheckbox
              on={branchOn}
              total={branchTotal}
              disabled={branchTotal === 0}
              onToggle={() => toggleBranchAll(mod.id)}
              title={branchAllOn ? `Clear all perms for ${mod.name}` : `Grant all perms for ${mod.name}`}
            />
          </td>
          {PERMS.map(p => {
            const { on, total } = branchSummary(mod.id, p.key);
            const allOn = total > 0 && on === total;
            const partial = on > 0 && on < total;
            return (
              <td key={p.key} className="text-center py-2">
                <button
                  type="button"
                  onClick={() => toggleBranch(mod.id, p.key)}
                  title={`${on} / ${total} on`}
                  className={`btn btn-sm rounded-pill px-2 py-0 fw-bold ${allOn ? 'btn-soft-success'
                      : partial ? 'btn-soft-warning'
                        : 'btn-soft-secondary'
                    }`}
                  style={{ fontSize: 11.5, minWidth: 46 }}
                >
                  {on}/{total}
                </button>
              </td>
            );
          })}
        </tr>
      );
      if (isOpen) {
        (tree.children.get(mod.id) || []).forEach(child => {
          rows.push(...renderRow(child, depth + 1));
        });
      }
    } else {
      const { on: rowOn, total: rowTotal } = rowSummary(mod.id);
      const rowAllOn = rowOn === rowTotal;
      const rowAllowedCount = PERMS.filter(p => isPermAllowed(mod.slug, p.key)).length;
      const requiredBy = dependencyCauses[mod.id] || [];
      const leafStyle = getLeafStyle(mod.slug);
      rows.push(
        <tr
          key={mod.id}
          className="perm-leaf-row"
        >
          <td className="py-2" style={{ paddingLeft: `${0.75 + depth * 2.75}rem` }}>
            <div className="d-flex align-items-center gap-2">







              <div className="avatar-xs">
                <span className="avatar-title rounded fs-4 perm-mod-ico">
                  <i className={leafStyle.icon}></i>
                </span>
              </div>
              <strong>{mod.name}</strong>
              {mod.is_default && (
                <Badge
                  pill
                  className="text-uppercase ms-1"
                  style={{ background: ACCENT, color: '#fff' }}
                >
                  Default
                </Badge>
              )}
              {requiredBy.length > 0 && !mod.is_default && (
                <Badge
                  pill
                  color="warning"
                  className="ms-1 fw-normal"
                  title={`Auto-granted View because it is required by: ${requiredBy.join(', ')}`}
                >
                  Required by {requiredBy.length === 1 ? requiredBy[0] : `${requiredBy.length} modules`}
                </Badge>
              )}
            </div>
          </td>
          <td className="text-center py-2">
            <TriStateCheckbox
              on={mod.is_default ? rowTotal : rowOn}
              total={rowTotal}
              disabled={rowAllowedCount === 0 || mod.is_default}
              onToggle={() => toggleRow(mod.id)}
              title={mod.is_default
                ? 'Default module — automatically granted to every user'
                : (rowAllOn ? 'Clear all permissions for this row' : 'Grant all permissions for this row')}
            />
          </td>
          {(() => {
            // View is locked ON whenever this row has any action flag set —
            // every action implies visibility, so it can't be unchecked while
            // an action is granted. Untick the actions first to free it.
            const anyActionOn = ACTION_KEYS.some(k => !!rowPerms[k]);
            // …and locked ON while another granted module depends on this one
            // (HRMS dependency matrix): unticking it would leave that module's
            // dropdowns and lookups broken. Untick the dependent module first.
            const lockedByDependency = requiredBy.length > 0 && !mod.is_default
              && isPermAllowed(mod.slug, 'can_view');
            return PERMS.map(p => {
              const lockedByAction = p.key === 'can_view'
                && (anyActionOn || lockedByDependency) && !mod.is_default;
              // Default modules (Dashboard, Profile) are auto-granted to every user
              // by SubscriptionController.activatePlan(). Lock the checkboxes so they
              // appear checked and read-only — toggling them off would be misleading
              // since the next plan activation re-grants them.
              const disabled = mod.is_default || !isPermAllowed(mod.slug, p.key) || lockedByAction;
              const checked = mod.is_default ? true : (lockedByAction ? true : !!rowPerms[p.key]);
              const title = mod.is_default
                ? 'Default module — automatically granted'
                : lockedByAction
                  ? (anyActionOn
                    ? 'View is required by Add / Edit / Delete / Export / Import / Approve'
                    : `View is required by ${requiredBy.join(', ')}`)
                  : undefined;
              return (
                <td key={p.key} className="text-center py-2">
                  <div className="form-check d-flex justify-content-center m-0">
                    <Input
                      type="checkbox"
                      className="form-check-input"
                      style={{ width: '1.15rem', height: '1.15rem', cursor: disabled ? 'not-allowed' : 'pointer' }}
                      checked={checked}
                      onChange={() => toggle(mod.id, p.key)}
                      disabled={disabled}
                      title={title}
                    />
                  </div>
                </td>
              );
            });
          })()}
        </tr>
      );
    }
    return rows;
  };

  return (
    <>
      {/* Row 2 — the Manage Permission section bar, as its own card. 8px below,
          matching the hero gap above it. */}
      <Card className="shadow-sm mb-2">
      <CardBody style={{ background: 'var(--vz-secondary-bg)', padding: '10px 18px', borderRadius: 'inherit' }}>
        {/* Three columns so the bar never breaks when it runs out of width:
            identity (left), the actions stacked in two rows (centre), the
            enabled count (right). The centre wraps within itself instead of
            spilling the count onto its own line. */}
        <div className="pm-qa-bar">
          {/* Col 1 — section identity: icon chip, title, one-line subtitle. */}
          <div className="pm-qa-identity">
            <span className="pm-qa-ico"><i className="ri-shield-keyhole-line"></i></span>
            <div>
              <div className="pm-qa-title">Manage Permission</div>
              <div className="pm-qa-sub">Grant or revoke module access</div>
            </div>
          </div>

          {/* Col 2 — two rows: Selection + View on top, Permissions below. */}
          <div className="pm-qa-actions">
            <div className="pm-qa-actions-row">
              <div className="d-inline-flex align-items-center gap-2">
                <span className="pm-qa-label">Selection</span>
                <Button color="light" size="sm" className="rounded-pill px-3 border" onClick={() => selectAll(true)}>
                  <i className="ri-checkbox-multiple-line me-1 align-bottom text-primary"></i> Select All
                </Button>
                <Button color="light" size="sm" className="rounded-pill px-3 border" onClick={() => selectAll(false)}>
                  <i className="ri-checkbox-multiple-blank-line me-1 align-bottom text-secondary"></i> Deselect All
                </Button>
              </div>

              <span className="vr mx-1 opacity-50"></span>

              <div className="d-inline-flex align-items-center gap-2">
                <span className="pm-qa-label">View</span>
                <Button
                  color="light" size="sm" className="rounded-pill px-3 border"
                  onClick={() => {
                    const next: Record<number, boolean> = {};
                    modules.forEach(m => { if (tree.children.has(m.id)) next[m.id] = true; });
                    setExpanded(next);
                  }}
                >
                  <i className="ri-expand-up-down-line me-1 align-bottom text-info"></i> Expand All
                </Button>
                <Button color="light" size="sm" className="rounded-pill px-3 border" onClick={() => setExpanded({})}>
                  <i className="ri-contract-up-down-line me-1 align-bottom text-muted"></i> Collapse All
                </Button>
              </div>
            </div>

            <div className="pm-qa-actions-row">
              <span className="pm-qa-label">Permissions</span>
              {PERMS.map(p => (
                <Button
                  key={p.key}
                  color="light"
                  size="sm"
                  className="rounded-pill px-3 border"
                  onClick={() => toggleColumn(p.key)}
                >
                  <i className={`${p.icon} me-1 align-bottom text-${p.color}`}></i>
                  <span className="text-muted">{p.label}</span>
                </Button>
              ))}
            </div>
          </div>

          {/* Col 3 — enabled count. */}
          <span className="pm-qa-count pm-qa-count--col">
            <i className="ri-shield-check-line"></i>
            <strong>{totalChecks}</strong>{' / '}{maxChecks}
            <span className="pm-qa-count-label">enabled</span>
          </span>
        </div>
      </CardBody>
      </Card>

      {/* Row 3 — the permission matrix table, direct on the card (no inner
          padded/bordered box). overflow-hidden clips the grid and footer to
          the card's rounded corners. */}
      <Card className="shadow-sm overflow-hidden">
        <style>{`
          .perm-matrix-table .form-check-input:checked {
            background-color: ${ACCENT};
            border-color: ${ACCENT};
          }
          .perm-matrix-table .form-check-input:indeterminate {
            background-color: ${ACCENT};
            border-color: ${ACCENT};
          }
          /* The column labels stay put while the grid scrolls. Backgrounds go
             on the cells, not the row: a sticky <th> paints its own background
             and a background set on the <tr> shows through as transparent. */
          .perm-matrix-table thead th {
            position: sticky;
            top: 0;
            z-index: 2;
            background: var(--vz-secondary-bg);
            box-shadow: inset 0 -2px 0 var(--vz-primary);
          }
        `}</style>
        <div
          ref={gridRef}
          className="table-responsive perm-matrix-table"
          style={{
            /* maxHeight only — the grid shrinks to its content when short (so the
               footer sits right under the last row, no empty gap), and caps +
               scrolls when the expanded table is tall (~8,500px) instead of
               stretching the page behind a page-length scroll. */
            maxHeight: gridH ? `${gridH}px` : undefined,
            overflowY: 'auto',
            overflowX: 'auto',
          }}
        >
          {loading ? (
            /* Permission matrix shimmer — mirrors the table's actual
             * column layout (Module / All / Add / Read / Edit / Delete
             * / Approve / Reject / Export) so the user gets a clear
             * preview of the grid that's about to render. Previously
             * this showed a small centered spinner that gave no hint
             * of the data structure — the page felt blank during the
             * ~300ms fetch after picking a branch/user. */
            <table className="table align-middle table-nowrap mb-0">
              <thead>
                <tr style={{ background: 'var(--vz-secondary-bg)' }}>
                  {Array.from({ length: 9 }).map((_, i) => (
                    <th key={i} className="py-3" style={{ width: i === 0 ? '34%' : '8%' }}>
                      <div
                        className="shimmer"
                        style={{
                          height: 12,
                          width: i === 0 ? '60%' : '40%',
                          borderRadius: 6,
                          marginInline: i === 0 ? 12 : 'auto',
                        }}
                      />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {Array.from({ length: 6 }).map((_, rowIdx) => (
                  <tr key={rowIdx} style={{ borderTop: '1px solid var(--vz-border-color)' }}>
                    <td className="ps-3 py-3">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <div className="shimmer" style={{ width: 28, height: 28, borderRadius: 8 }} />
                        <div className="shimmer" style={{ width: 140, height: 12, borderRadius: 6 }} />
                      </div>
                    </td>
                    {Array.from({ length: 8 }).map((__, cellIdx) => (
                      <td key={cellIdx} className="text-center py-3">
                        <div className="shimmer mx-auto" style={{ width: 16, height: 16, borderRadius: 4 }} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            // Fixed layout so the %-width columns fit the container exactly —
            // auto layout + table-nowrap let long names push the table wider,
            // showing a horizontal scrollbar that read as a gap above the footer.
            <table className="table align-middle table-nowrap table-hover mb-0" style={{ tableLayout: 'fixed', width: '100%' }}>
              <thead>
                <tr style={{
                  background: 'var(--vz-secondary-bg)',
                  borderBottom: '2px solid var(--vz-primary)',
                }}>
                  <th className="ps-3 py-3 fw-bold text-uppercase align-items-center fs-11" style={{ width: '34%', color: 'var(--vz-primary)', letterSpacing: '0.04em' }}>
                    Module
                  </th>
                  {/* `justify-content-center` on the inner flex, not just
                      `text-center` on the th. The div is a block filling the
                      cell and its children default to flex-start, so the
                      icon + label sat hard LEFT while the checkboxes below were
                      centred — every column header read as offset from its own
                      column. text-align does nothing to flex children. */}
                  <th className="text-center py-3" style={{ width: '8%' }}>
                    <div className="d-flex flex-row align-items-center justify-content-center gap-1">
                      <i className="ri-checkbox-multiple-line fs-14" style={{ color: 'var(--vz-primary)' }}></i>
                      <span className="fs-11 fw-bold text-uppercase" style={{ color: 'var(--vz-primary)', letterSpacing: '0.05em' }}>All</span>
                    </div>
                  </th>
                  {PERMS.map(p => (
                    <th key={p.key} className="text-center py-3" style={{ width: `${58 / PERMS.length}%` }}>
                      <div className="d-flex flex-row align-items-center justify-content-center gap-1">
                        <i className={`${p.icon} fs-14`} style={{ color: 'var(--vz-primary)' }}></i>
                        <span className="fs-11 fw-bold text-uppercase" style={{ color: 'var(--vz-primary)', letterSpacing: '0.05em' }}>{p.label}</span>
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {tree.roots.flatMap(root => renderRow(root, 0))}
              </tbody>
            </table>
          )}
        </div>
      {footer}
      </Card>
    </>
  );
}

/**
 * Helper: returns only leaf module ids.
 * Call when building the save payload — parents should never have permission rows.
 */
export function extractLeafPermissions(
  modules: PermModule[],
  matrix: Record<number, PermRow>
) {
  const byId = new Map<number, PermModule>();
  const childrenMap = new Map<number | null, PermModule[]>();
  modules.forEach(m => byId.set(m.id, m));
  modules.forEach(m => {
    const key = m.parent_id ?? null;
    if (!childrenMap.has(key)) childrenMap.set(key, []);
    childrenMap.get(key)!.push(m);
  });
  const isLeaf = (m: PermModule) => !childrenMap.has(m.id);
  return modules.filter(isLeaf).map(m => {
    // Default modules (Dashboard, Profile) are always-on. Force every flag true so
    // the saved row matches what the UI shows as locked-checked.
    if (m.is_default) {
      return {
        module_id: m.id,
        can_view: true, can_add: true, can_edit: true, can_delete: true,
        can_export: true, can_import: true, can_approve: true,
        is_auto: false,
      };
    }
    const row = matrix[m.id] || emptyPerms();
    // is_auto rides along so the backend knows which rows are the operator's
    // own ticks and can seed the dependency walk from those alone.
    return { module_id: m.id, ...row, is_auto: !!(row as PermRow).is_auto };
  });
}
