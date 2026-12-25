import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { MENU_ITEMS, SUPER_ADMIN_MASTERS, BRANCH_ONLY_MASTERS, CLIENT_TIER_MASTERS, isClientTierUser } from '../constants';
import type { MenuGroup, MenuItem } from '../types';
import Avatar from '../components/ui/Avatar';
import Logo from '../components/Logo';
import { LogOut, Maximize2, Minimize2, Moon, Sun, Bell, ChevronsLeft, ChevronsRight, ChevronDown, ChevronRight } from 'lucide-react';
import { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useTheme } from '../contexts/ThemeContext';
/* getIcon used to read off `import * as Icons from 'lucide-react'`, which
   pulls the whole library into the bundle — a namespace import cannot be
   tree-shaken, because the bundler cannot know which icon a runtime string
   will name. menuIcons names the ones the menu actually uses. */
import { getMenuIcon as getIcon } from './menuIcons';

// Curved tree-branch connector — replaces the flat dash / circle markers on
// nested submenu rows so the hierarchy reads as an L-shaped elbow.
function Curve({ size = 11, className = '' }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 12 12" fill="none" aria-hidden="true" className={className}>
      <path d="M 2 1 L 2 6 Q 2 9.5, 5.5 9.5 L 10 9.5" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" fill="none" />
    </svg>
  );
}

interface Props {
  current: string;
  onNavigate: (id: string) => void;
  collapsed: boolean;
  onToggle?: () => void;
}

export default function Sidebar({ current, onNavigate, collapsed, onToggle }: Props) {
  const { user, logout } = useAuth();
  const toast = useToast();
  const { theme, toggle: themeToggle } = useTheme();
  const [, setFsState] = useState(false);
  const [openParents, setOpenParents] = useState<Record<string, boolean>>({});
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  // Floating popout menu shown beside a parent icon when the sidebar is
  // collapsed. Portal-rendered so it escapes the aside's overflow/clip.
  const [popout, setPopout] = useState<{ id: string; top: number; left: number } | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelPopoutClose = () => {
    if (closeTimerRef.current) { clearTimeout(closeTimerRef.current); closeTimerRef.current = null; }
  };
  const openPopout = (id: string, anchor: HTMLElement) => {
    cancelPopoutClose();
    const r = anchor.getBoundingClientRect();
    setPopout({ id, top: r.top, left: r.right + 6 });
  };
  const schedulePopoutClose = () => {
    cancelPopoutClose();
    closeTimerRef.current = setTimeout(() => setPopout(null), 180);
  };
  const closePopout = () => { cancelPopoutClose(); setPopout(null); };
  // Auto-close popout when sidebar expands (the inline tree replaces it).
  useEffect(() => { if (!collapsed) closePopout(); }, [collapsed]);
  useEffect(() => () => cancelPopoutClose(), []);

  useEffect(() => {
    const h = () => setFsState(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', h);
    return () => document.removeEventListener('fullscreenchange', h);
  }, []);

  const isSuperAdmin = user?.user_type === 'super_admin';
  const perms = user?.permissions || {};
  const defaultSlugs = ['dashboard', 'profile', 'my-plan'];
  // Any non-super tenant user — client_admin, client_user, branch_user, or
  // employee. They all inherit the organization's plan, so when the plan
  // lapses they all lose access in the same way.
  const isTenantUser = user?.user_type === 'client_admin'
    || user?.user_type === 'client_user'
    || user?.user_type === 'branch_user'
    || user?.user_type === 'employee';
  const planExpiredOrMissing = isTenantUser && user?.plan && (!user.plan.has_plan || user.plan.expired);

  const canView = (id: string) => {
    if (!id) return false;
    /* Branch-level masters — each branch heads its own departments and keeps
       its own roles — so the client tier does not carry them. */
    if (BRANCH_ONLY_MASTERS.has(id)
      && (user?.user_type === 'client_admin' || user?.user_type === 'client_user')) return false;
    if (isSuperAdmin) {
      if (id.startsWith('master.')) return SUPER_ADMIN_MASTERS.has(id);
      return true;
    }
    if (defaultSlugs.includes(id)) return true;
    // Permissions module isn't a plan-permission row — its visibility is purely
    // role-based. MENU_ITEMS already restricts it to client_admin + branch_user;
    // here we just bypass the perms check so branch users actually see it.
    if (id === 'permissions' && user?.user_type === 'branch_user') return true;
    // Sales Matrix rollout — surface every sales.* leaf to branch_user and
    // employee unconditionally so the menu shows during initial rollout. Once
    // per-leaf perms are wired up, delete this branch and revert to perms[id].
    if (id.startsWith('sales.') && (user?.user_type === 'branch_user' || user?.user_type === 'employee')) return true;
    // Central CLM rollout — same temporary bypass as Sales above. Drop this
    // branch once per-leaf perms are wired and tested.
    if (id.startsWith('clm.') && (user?.user_type === 'branch_user' || user?.user_type === 'employee')) return true;
    // Developers rollout — same temporary bypass as Sales/CLM.
    if (id.startsWith('developers.')) return true;
    if (planExpiredOrMissing) return false;
    return !!perms[id]?.can_view;
  };

  // Filter groups/children by permission; keep only groups with at least one visible child
  /* The Master menu of a client admin / client user lists only CLIENT_TIER_MASTERS.
     Matched on the Master menu only: clm.kyc, hr.holiday etc. are also leaves of the
     CLM / HRMS menus, which stay as they are. */
  const filterGroups = (groups: MenuGroup[] | undefined, menuId?: string): MenuGroup[] => {
    if (!groups) return [];
    const clientMasters = menuId === 'master' && isClientTierUser(user?.user_type);
    return groups
      .map(g => ({ ...g, children: g.children.filter(c => (!clientMasters || CLIENT_TIER_MASTERS.has(c.id)) && canView(c.id)) }))
      .filter(g => g.children.length > 0);
  };

  // Compute visible items, attaching filtered groups for parents
  const items = useMemo(() => {
    if (!user) return [];
    const out: (MenuItem & { _filteredGroups?: MenuGroup[] })[] = [];
    MENU_ITEMS.forEach(m => {
      if (!m.roles.includes(user.user_type)) return;
      if (m.section) { out.push(m); return; }
      if (m.groups) {
        const filteredGroups = filterGroups(m.groups, m.id);
        if (filteredGroups.length === 0) return; // hide parent with no visible children
        out.push({ ...m, _filteredGroups: filteredGroups });
        return;
      }
      if (!canView(m.id)) return;
      out.push(m);
    });
    // Drop empty section headers (section with no visible item before next section)
    return out.filter((m, i, arr) => {
      if (!m.section) return true;
      const next = arr[i + 1];
      return next && !next.section;
    });
  }, [user, perms, planExpiredOrMissing]);

  // True when `current` is the parent itself OR any descendant of it.
  // Prefix match catches deep / unmapped child ids like `hr.employee_profile`
  // (sub-routes that don't have a dedicated leaf in the sidebar but still
  // belong to the HR module). Falls back to the child-id list match for
  // ids that don't follow the `parent.leaf` dot convention.
  const isDescendantOf = (parent: MenuItem & { _filteredGroups?: MenuGroup[] }, cur: string) => {
    if (!cur) return false;
    if (cur === parent.id) return true;
    if (cur.startsWith(parent.id + '.')) return true;
    return !!parent._filteredGroups?.some(g => g.children.some(c => c.id === cur));
  };

  // Auto-open parent containing the current page
  useEffect(() => {
    const parent = items.find(m => isDescendantOf(m, current));
    if (parent && !openParents[parent.id]) {
      setOpenParents(prev => ({ ...prev, [parent.id]: true }));
    }
  }, [current, items]);

  if (!user) return null;

  const toggleParent = (id: string) => setOpenParents(p => ({ ...p, [id]: !p[id] }));
  const toggleGroup = (id: string) => setOpenGroups(p => ({ ...p, [id]: !p[id] }));

  return (
    <aside className={`${collapsed ? 'w-16' : 'w-[230px]'} bg-gradient-to-br from-slate-900/85 via-slate-900/80 to-zinc-950/85 backdrop-blur-2xl border-r border-white/[.06] shadow-[inset_-1px_0_0_rgba(255,255,255,.02)] flex flex-col flex-shrink-0 transition-all duration-300 z-50 h-full overflow-hidden`}>
      <div className="px-4 py-3 border-b border-white/[.06] flex items-center justify-between">
        <Logo variant={collapsed ? 'sidebarCollapsed' : 'sidebar'} />
        {onToggle && (
          <button onClick={onToggle} title={collapsed ? 'Expand' : 'Collapse'}
            className="w-6 h-6 rounded-md flex items-center justify-center text-white/30 hover:text-white hover:bg-white/10 transition-all cursor-pointer flex-shrink-0">
            {collapsed ? <ChevronsRight size={14} /> : <ChevronsLeft size={14} />}
          </button>
        )}
      </div>

      <nav className="flex-1 overflow-y-auto py-2 px-1.5 space-y-0.5">
        {items.map((m, i) => {
          if (m.section) {
            return !collapsed ? (
              <div key={`s-${i}`} className="px-2.5 pt-4 pb-1 text-[9px] font-bold tracking-[.08em] uppercase text-white/[.18]">
                {m.section}
              </div>
            ) : <div key={`s-${i}`} className="h-4" />;
          }

          const Icon = getIcon(m.icon);
          const hasGroups = (m._filteredGroups?.length || 0) > 0;
          const parentActive = isDescendantOf(m, current);
          const parentOpen = !!openParents[m.id];

          if (hasGroups) {
            // Parent with submenu (e.g. Master). When collapsed, hover/click
            // opens a floating popout (rendered via portal at the bottom).
            const popoutOpen = popout?.id === m.id;
            return (
              <div key={m.id}>
                <button
                  onClick={(e) => collapsed ? openPopout(m.id, e.currentTarget) : toggleParent(m.id)}
                  onMouseEnter={(e) => { if (collapsed) openPopout(m.id, e.currentTarget); }}
                  onMouseLeave={() => { if (collapsed) schedulePopoutClose(); }}
                  title={collapsed ? m.label : undefined}
                  className={`w-full flex items-center gap-2 px-2.5 py-[7px] rounded-lg text-[12.5px] font-medium cursor-pointer transition-all duration-150 whitespace-nowrap ${
                    parentActive
                      ? 'bg-white/[.06] text-white font-semibold ring-1 ring-primary/25'
                      : popoutOpen
                        ? 'bg-white/[.05] text-white'
                        : 'text-sidebar-text hover:bg-white/[.06] hover:text-slate-300'
                  }`}
                >
                  <Icon size={14} className={`flex-shrink-0 ${parentActive ? 'opacity-100 text-primary' : 'opacity-50'}`} />
                  {!collapsed && <span className="flex-1 text-left">{m.label}</span>}
                  {!collapsed && (parentOpen ? <ChevronDown size={13} className="opacity-50" /> : <ChevronRight size={13} className="opacity-50" />)}
                </button>
                {!collapsed && parentOpen && (
                  <div className="ml-2 mt-0.5 border-l border-white/[.08] pl-1.5 space-y-0.5">
                    {m._filteredGroups!.map(group => {
                      const groupOpen = openGroups[group.id] !== false; // default open
                      // Same prefix-tolerant match as parentActive so a
                      // sub-route under hr.employee still highlights both
                      // the "HR Core" group label and the "HR" parent.
                      const activeInGroup = group.children.some(c => c.id === current || current.startsWith(c.id + '.'));
                      return (
                        <div key={group.id}>
                          <button
                            onClick={() => toggleGroup(group.id)}
                            className={`w-full flex items-center gap-1.5 px-2 py-[5px] rounded-md text-[11px] font-semibold uppercase tracking-wide cursor-pointer transition-colors ${
                              activeInGroup ? 'text-primary' : 'text-white/40 hover:text-white/70'
                            }`}
                          >
                            <Curve size={11} className="flex-shrink-0 opacity-70" />
                            <span className="flex-1 text-left truncate">{group.label}</span>
                            <span className="text-[9px] bg-white/10 px-1.5 rounded-full leading-[14px]">{group.children.length}</span>
                            {groupOpen ? <ChevronDown size={11} className="opacity-40" /> : <ChevronRight size={11} className="opacity-40" />}
                          </button>
                          {groupOpen && (
                            <div className="space-y-0.5 mt-0.5 mb-1">
                              {group.children.map(child => {
                                // Prefix match so deeper SPA routes like
                                // /hr/employees/42/profile still light up
                                // the "Employee" leaf, not just /hr/employees.
                                const active = current === child.id || current.startsWith(child.id + '.');
                                return (
                                  <button
                                    key={child.id}
                                    onClick={() => onNavigate(child.id)}
                                    className={`w-full flex items-center gap-2 px-2.5 py-[5px] rounded-full text-[11.5px] cursor-pointer transition-all duration-150 ${
                                      active
                                        ? 'bg-gradient-to-r from-primary to-primary/80 text-white font-semibold shadow-[0_0_14px_-3px] shadow-primary/70 ring-1 ring-primary/30'
                                        : 'text-white/60 hover:bg-white/[.06] hover:text-slate-200'
                                    }`}
                                  >
                                    <Curve size={11} className={`flex-shrink-0 ${active ? 'opacity-100' : 'opacity-60'}`} />
                                    <span className="truncate">{child.label}</span>
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          }

          const active = current === m.id;
          return (
            <button
              key={m.id}
              onClick={() => onNavigate(m.id)}
              title={collapsed ? m.label : undefined}
              className={`w-full flex items-center gap-2 px-2.5 py-[7px] rounded-full text-[12.5px] font-medium cursor-pointer transition-all duration-150 whitespace-nowrap ${
                active
                  ? 'text-white font-semibold ring-1 ring-white/10'
                  : 'text-sidebar-text hover:bg-white/[.06] hover:text-slate-300 hover:translate-x-0.5'
              }`}
              style={active ? {
                // Velzon brand blue gradient — same palette used by the
                // Master / Legal Entities header. Softer than the previous
                // saturated violet primary.
                backgroundImage: 'linear-gradient(120deg, #405189 0%, #6691e7 100%)',
                boxShadow: '0 6px 18px -4px rgba(64,81,137,0.55)',
              } : undefined}
            >
              <Icon size={14} className={`flex-shrink-0 ${active ? 'opacity-100' : 'opacity-50'}`} />
              {!collapsed && <span>{m.label}</span>}
              {!collapsed && m.badge && (
                <span className="ml-auto bg-red-500 text-white text-[9.5px] font-bold px-1.5 py-0.5 rounded-full leading-none">{m.badge}</span>
              )}
            </button>
          );
        })}

        <button
          onClick={() => { toast.info('Logged Out', 'You have been signed out'); logout(); }}
          className="w-full flex items-center gap-2 px-2.5 py-[7px] rounded-lg text-[12.5px] font-medium text-red-400 hover:bg-red-500/10 transition-colors mt-4 cursor-pointer"
        >
          <LogOut size={14} className="opacity-70" />
          {!collapsed && <span>Logout</span>}
        </button>
      </nav>

      <div className="p-3 border-t border-white/[.05] space-y-2">
        {/* Controls Row */}
        <div className={`flex items-center ${collapsed ? 'flex-col gap-2' : 'gap-1.5 px-1'}`}>
          <button onClick={() => { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen(); }}
            title="Fullscreen"
            className="w-7 h-7 rounded-md border border-white/10 flex items-center justify-center text-sidebar-text hover:text-white hover:bg-white/10 transition-all cursor-pointer">
            {document.fullscreenElement ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          </button>
          <button onClick={themeToggle}
            title={theme === 'dark' ? 'Light Mode' : 'Dark Mode'}
            className="w-7 h-7 rounded-md border border-white/10 flex items-center justify-center text-sidebar-text hover:text-white hover:bg-white/10 transition-all cursor-pointer">
            {theme === 'dark' ? <Sun size={13} /> : <Moon size={13} />}
          </button>
          <button title="Notifications"
            className="relative w-7 h-7 rounded-md border border-white/10 flex items-center justify-center text-sidebar-text hover:text-white hover:bg-white/10 transition-all cursor-pointer">
            <Bell size={13} />
            <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-red-500" />
          </button>
        </div>

        {/* Profile Row — gradient-ringed avatar + online dot, gradient name, dedupe
            when the display name equals the role label (super admin case). */}
        {(() => {
          const roleLabel = user.user_type.replace(/_/g, ' ');
          const nameMatchesRole = user.name.trim().toLowerCase() === roleLabel.toLowerCase();
          return (
            <div
              className="group flex items-center gap-2.5 px-2 py-2 rounded-xl cursor-pointer transition-all duration-200 hover:-translate-y-px"
              style={{
                backgroundImage: 'linear-gradient(135deg, rgba(64,81,137,0.14), rgba(10,179,156,0.12))',
                border: '1px solid rgba(255,255,255,0.08)',
              }}
              onClick={() => onNavigate('profile')}
              onMouseEnter={(e) => { (e.currentTarget as HTMLDivElement).style.boxShadow = '0 6px 18px rgba(64,81,137,0.25)'; }}
              onMouseLeave={(e) => { (e.currentTarget as HTMLDivElement).style.boxShadow = 'none'; }}
            >
              <span className="relative inline-flex rounded-full p-[2px] flex-shrink-0" style={{ backgroundImage: 'linear-gradient(135deg,#405189,#0ab39c)' }}>
                <span className="rounded-full p-[1.5px] bg-sidebar">
                  <Avatar initials={user.initials} size="sm" />
                </span>
                <span className="absolute bottom-[1px] right-[1px] w-2 h-2 rounded-full bg-emerald-500 ring-[1.5px] ring-sidebar" />
              </span>
              {!collapsed && (
                <div className="flex-1 min-w-0">
                  <div
                    className="text-[12.5px] font-bold truncate leading-tight"
                    style={{
                      backgroundImage: 'linear-gradient(135deg,#e2ecff,#a6efe0)',
                      WebkitBackgroundClip: 'text',
                      WebkitTextFillColor: 'transparent',
                      backgroundClip: 'text',
                    }}
                  >
                    {user.name}
                  </div>
                  {!nameMatchesRole && (
                    <div className="text-[9.5px] text-sidebar-text uppercase tracking-wide mt-[1px] truncate">
                      {roleLabel}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })()}
      </div>

      {/* Floating popout — children of a collapsed parent. Portal-rendered so
          the aside's overflow doesn't clip it. */}
      {collapsed && popout && (() => {
        const parent = items.find(m => m.id === popout.id) as (MenuItem & { _filteredGroups?: MenuGroup[] }) | undefined;
        if (!parent || !parent._filteredGroups?.length) return null;
        return createPortal(
          <div
            onMouseEnter={cancelPopoutClose}
            onMouseLeave={schedulePopoutClose}
            style={{ position: 'fixed', top: popout.top, left: popout.left }}
            className="min-w-[210px] max-w-[260px] max-h-[70vh] overflow-y-auto bg-slate-900/95 backdrop-blur-2xl border border-white/[.08] rounded-xl shadow-[0_20px_50px_-12px_rgba(0,0,0,0.6)] py-2 z-[60]"
          >
            <div className="px-3 pb-1.5 mb-1 border-b border-white/[.06] text-[10.5px] font-bold uppercase tracking-wider text-white/45">
              {parent.label}
            </div>
            {parent._filteredGroups.map(group => (
              <div key={group.id} className="px-1.5 pb-1">
                <div className="px-2 pt-1.5 pb-0.5 text-[9.5px] font-semibold uppercase tracking-wider text-white/35">
                  {group.label}
                </div>
                {group.children.map(child => {
                  const active = current === child.id || current.startsWith(child.id + '.');
                  return (
                    <button
                      key={child.id}
                      onClick={() => { onNavigate(child.id); closePopout(); }}
                      className={`w-full flex items-center gap-2 px-2.5 py-[6px] rounded-full text-[12px] cursor-pointer transition-all duration-150 ${
                        active
                          ? 'bg-gradient-to-r from-primary to-primary/80 text-white font-semibold shadow-[0_0_14px_-3px] shadow-primary/70 ring-1 ring-primary/30'
                          : 'text-white/65 hover:bg-white/[.07] hover:text-white'
                      }`}
                    >
                      <Curve size={12} className={`flex-shrink-0 ${active ? 'opacity-100' : 'opacity-60'}`} />
                      <span className="truncate">{child.label}</span>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>,
          document.body
        );
      })()}
    </aside>
  );
}
