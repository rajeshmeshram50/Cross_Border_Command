import { useState, useRef, useEffect, useMemo } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { useTheme } from '../contexts/ThemeContext';
import { MENU_ITEMS, BRANCH_ONLY_MASTERS, CLIENT_TIER_MASTERS, isClientTierUser } from '../constants';
import type { MenuGroup, MenuItem } from '../types';
import Logo from '../components/Logo';
import BranchSwitcher from '../components/BranchSwitcher';
/* Named, not `import * as Icons`. A namespace import cannot be tree-shaken —
   the bundler cannot know which icon a runtime string will name — so the whole
   library landed in the entry chunk every user downloads. The dynamic menu
   lookup now goes through menuIcons, and the handful this file names directly
   are imported by name. */
import {
  AlertTriangle, Bell, CheckCircle, ChevronDown, Circle,
  LogOut, Maximize2, Minimize2, Moon, Sun, UserPlus,
} from 'lucide-react';
import { getMenuIcon as getIcon } from './menuIcons';

const Icons = {
  AlertTriangle, Bell, CheckCircle, ChevronDown, Circle,
  LogOut, Maximize2, Minimize2, Moon, Sun, UserPlus,
};

interface Props {
  current: string;
  onNavigate: (id: string) => void;
}

export default function TopNav({ current, onNavigate }: Props) {
  const { user, logout } = useAuth();
  const toast = useToast();
  const { theme, toggle } = useTheme();
  const [notifOpen, setNotifOpen] = useState(false);
  const [openParent, setOpenParent] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const isSuperAdmin = user?.user_type === 'super_admin';
  const perms = user?.permissions || {};
  const defaultSlugs = ['dashboard', 'profile', 'my-plan'];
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
    if (isSuperAdmin) return true;
    if (defaultSlugs.includes(id)) return true;
    // Permissions module isn't a plan-permission row — its visibility is purely
    // role-based. MENU_ITEMS already restricts it to client_admin + branch_user;
    // here we just bypass the perms check so branch users actually see it.
    if (id === 'permissions' && user?.user_type === 'branch_user') return true;
    // Sales Matrix rollout — surface every sales.* leaf to branch_user and
    // employee unconditionally so the menu shows during initial rollout. Once
    // per-leaf perms are wired up, delete this branch and revert to perms[id].
    if (id.startsWith('sales.') && (user?.user_type === 'branch_user' || user?.user_type === 'employee')) return true;
    // Central CLM rollout — same temporary bypass as Sales above so the new
    // top-level menu actually surfaces. Drop once per-leaf perms are wired.
    if (id.startsWith('clm.') && (user?.user_type === 'branch_user' || user?.user_type === 'employee')) return true;
    // Developers rollout — same temporary bypass as Sales/CLM so the new
    // top-level menu surfaces for tenant users. Drop once perms are wired.
    if (id.startsWith('developers.')) return true;
    if (planExpiredOrMissing) return false;
    return !!perms[id]?.can_view;
  };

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

  const navItems = useMemo(() => {
    if (!user) return [];
    const out: (MenuItem & { _filteredGroups?: MenuGroup[] })[] = [];
    MENU_ITEMS.forEach(m => {
      if (m.section || !m.id) return;
      if (!m.roles.includes(user.user_type)) return;
      if (m.groups) {
        const filteredGroups = filterGroups(m.groups, m.id);
        if (filteredGroups.length === 0) return;
        out.push({ ...m, _filteredGroups: filteredGroups });
        return;
      }
      if (!canView(m.id)) return;
      out.push(m);
    });
    return out;
  }, [user, perms, planExpiredOrMissing]);


  // Close dropdowns on outside click — uses `mousedown` (fires before React's synthetic
  // click) and skips targets tagged `data-dropdown-toggle` so clicking any toggle button
  // doesn't race-close the dropdown it just opened.
  useEffect(() => {
    if (!openParent && !notifOpen) return;
    const handler = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest('[data-dropdown-toggle]')) return;
      if (openParent && !target.closest('.topnav-parent')) setOpenParent(null);
      if (notifOpen  && !target.closest('.notif-wrap'))    setNotifOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [openParent, notifOpen]);

  if (!user) return null;

  return (
    <header className="h-14  bg-gradient-to-br from-slate-800 via-slate-900 to-zinc-900 flex items-center px-4 gap-0 flex-shrink-0 z-50 border-b border-white/[.04]">
      {/* Logo — compact for topnav */}
      <div className="mr-4 flex-shrink-0">
        <Logo variant="topnav" />
      </div>

      {/* Divider */}
      <div className="w-px h-7 bg-white/10 mx-2.5 flex-shrink-0" />

      {/* Nav Items */}
      <nav ref={menuRef} className="flex items-center gap-1 flex-1 min-w-0 overflow-x-auto">
        {navItems.map(m => {
          const Icon = getIcon(m.icon);
          const hasGroups = (m._filteredGroups?.length || 0) > 0;
          const parentActive = current === m.id || !!m._filteredGroups?.some(g => g.children.some(c => c.id === current));

          if (hasGroups) {
            const isOpen = openParent === m.id;
            return (
              <div key={m.id} className="relative topnav-parent flex-shrink-0">
                <button
                  data-dropdown-toggle
                  onClick={() => {
                    setOpenParent(prev => (prev === m.id ? null : m.id));
                    setNotifOpen(false);
                  }}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[12px] font-medium whitespace-nowrap transition-all duration-150 cursor-pointer ${
                    parentActive
                      ? 'topnav-active-pill text-white font-semibold'
                      : 'text-sidebar-text hover:bg-white/[.06] hover:text-slate-300'
                  }`}
                >
                  <Icon size={13} className={`flex-shrink-0 ${parentActive ? 'text-white' : 'text-sidebar-text/60'}`} />
                  <span className="hidden md:inline">{m.label}</span>
                  <Icons.ChevronDown size={12} className={`transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                </button>

                {isOpen && (
                  <div className="absolute top-full left-0 mt-2 w-[640px] bg-surface border border-border rounded-xl shadow-2xl z-[999] overflow-hidden animate-in max-h-[70vh] overflow-y-auto">
                    <div className="px-4 py-2.5 border-b border-border bg-primary/5 flex items-center gap-2">
                      <Icon size={14} className="text-primary" />
                      <span className="text-[12px] font-bold text-text">{m.label}</span>
                      <span className="ml-auto text-[10px] text-muted">
                        {m._filteredGroups!.reduce((s, g) => s + g.children.length, 0)} items
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2 p-3">
                      {m._filteredGroups!.map(group => {
                        const GIcon = getIcon(group.icon);
                        return (
                          <div key={group.id}>
                            <div className="flex items-center gap-1.5 px-2 py-1 border-b border-border/50 mb-1.5">
                              <GIcon size={11} className="text-primary" />
                              <span className="text-[10px] font-bold uppercase tracking-wide text-muted">
                                {group.label}
                              </span>
                              <span className="ml-auto text-[9px] bg-primary/10 text-primary px-1.5 rounded-full font-bold">
                                {group.children.length}
                              </span>
                            </div>
                            <div className="space-y-0.5">
                              {group.children.map(child => {
                                const CIcon = getIcon(child.icon);
                                const active = current === child.id;
                                return (
                                  <button
                                    key={child.id}
                                    onClick={() => { onNavigate(child.id); setOpenParent(null); }}
                                    className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-[11.5px] cursor-pointer transition-all ${
                                      active
                                        ? 'bg-primary text-white font-semibold'
                                        : 'text-text hover:bg-primary/10 hover:text-primary'
                                    }`}
                                  >
                                    <CIcon size={12} className={`flex-shrink-0 ${active ? 'text-white' : 'text-muted'}`} />
                                    <span className="truncate text-left">{child.label}</span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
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
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[12px] font-medium whitespace-nowrap flex-shrink-0 transition-all duration-150 cursor-pointer ${
                active
                  ? 'topnav-active-pill text-white font-semibold'
                  : 'text-sidebar-text hover:bg-white/[.06] hover:text-slate-300'
              }`}
            >
              <Icon size={13} className={`flex-shrink-0 ${active ? 'text-white' : 'text-sidebar-text/60'}`} />
              <span className="hidden md:inline">{m.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Right Actions */}
      <div className="flex items-center gap-1.5 flex-shrink-0 ml-2.5">
        {/* Branch Switcher */}
        <BranchSwitcher />

        {/* Fullscreen */}
        <button
          onClick={() => { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen(); }}
          title="Fullscreen"
          className="w-8 h-8 rounded-md border border-white/12 flex items-center justify-center text-white/60 hover:text-white hover:bg-white/[.06] hover:border-white/25 transition-all cursor-pointer"
        >
          {document.fullscreenElement ? <Icons.Minimize2 size={14} /> : <Icons.Maximize2 size={14} />}
        </button>

        {/* Dark Mode */}
        <button
          onClick={toggle}
          className="w-8 h-8 rounded-md border border-white/12 flex items-center justify-center text-white/60 hover:text-white hover:bg-white/[.06] hover:border-white/25 transition-all cursor-pointer"
        >
          {theme === 'dark' ? <Icons.Sun size={14} /> : <Icons.Moon size={14} />}
        </button>

        {/* Notifications */}
        <div className="relative notif-wrap">
          <button
            data-dropdown-toggle
            onClick={() => {
              setNotifOpen(v => !v);
              setOpenParent(null);
            }}
            className="relative w-8 h-8 rounded-md border border-white/12 flex items-center justify-center text-white/60 hover:text-white hover:bg-white/[.06] hover:border-white/25 transition-all cursor-pointer"
          >
            <Icons.Bell size={14} />
            <span className="absolute top-1.5 right-1.5 w-[5px] h-[5px] rounded-full bg-red-500 border border-sidebar" />
          </button>

          {/* Notification Dropdown */}
          {notifOpen && (
            <div className="absolute top-full right-0 mt-2 w-[340px] bg-surface border border-border rounded-xl shadow-2xl z-[999] overflow-hidden animate-in">
              <div className="px-4 py-3 border-b border-border flex items-center justify-between">
                <h4 className="text-sm font-bold text-text">Notifications</h4>
                <button className="text-[11px] font-semibold text-primary hover:underline cursor-pointer">Mark all read</button>
              </div>
              <div className="max-h-[300px] overflow-y-auto">
                {[
                  { icon: Icons.UserPlus, bg: 'bg-primary/10 text-primary', text: '<b>New client</b> Acme Corp registered', time: '2 minutes ago', unread: true },
                  { icon: Icons.CheckCircle, bg: 'bg-emerald-500/10 text-emerald-500', text: 'Branch <b>North Region</b> activated', time: '15 minutes ago', unread: true },
                  { icon: Icons.AlertTriangle, bg: 'bg-amber-500/10 text-amber-500', text: 'API usage at <b>85%</b> of limit', time: '1 hour ago', unread: false },
                ].map((n, i) => (
                  <div key={i} className={`flex gap-3 px-4 py-3 border-b border-border/50 cursor-pointer hover:bg-primary/5 transition-colors ${n.unread ? 'bg-sky-500/5' : ''}`}>
                    <div className={`w-9 h-9 rounded-full ${n.bg} flex items-center justify-center flex-shrink-0`}>
                      <n.icon size={16} />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-[12.5px] text-text leading-snug" dangerouslySetInnerHTML={{ __html: n.text }} />
                      <span className="text-[11px] text-muted mt-0.5 block">{n.time}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Profile */}
        <button
          onClick={() => onNavigate('profile')}
          className="flex items-center gap-1.5 py-1 px-1 pr-2.5 rounded-md border border-white/12 hover:bg-white/[.06] hover:border-white/20 transition-all cursor-pointer"
        >
          <div className="w-6 h-6 rounded-full bg-gradient-to-br from-violet-300 to-indigo-300 flex items-center justify-center text-[10px] font-bold text-primary flex-shrink-0">
            {user.initials}
          </div>
          <span className="text-[12px] font-semibold text-slate-200 hidden sm:block">{user.name.split(' ')[0]}</span>
        </button>

        {/* Logout */}
        <button
          onClick={() => { toast.info('Logged Out', 'You have been signed out'); logout(); }}
          className="w-8 h-8 rounded-md border border-red-500/20 bg-red-500/[.07] flex items-center justify-center text-red-400 hover:bg-red-500/20 hover:border-red-500/40 transition-all cursor-pointer"
          title="Logout"
        >
          <Icons.LogOut size={13} />
        </button>
      </div>
    </header>
  );
}
