import { createContext, useContext, useState, useEffect, useRef, type ReactNode } from 'react';
import type { AuthUser } from '../types';
import api from '../api';

/**
 * One account choice returned when an email has accounts in several
 * organizations or branches (emails are unique per branch). `name` is the
 * display label ("Org — Branch"); client_id + branch_id identify the account.
 */
export interface LoginOrg {
  client_id: number | null;
  branch_id?: number | null;
  org_name?: string;
  branch_name?: string | null;
  name: string;
  /** Organisation or branch created in the last 30 days — badged in the picker. */
  is_new?: boolean;
}
/** Request fields that pick one account — both keys are sent once a choice is made. */
export const accountParams = (account?: LoginOrg | null) =>
  account ? { client_id: account.client_id ?? null, branch_id: account.branch_id ?? null } : {};
/**
 * Login result. When the same email has more than one account, the API
 * returns needsOrgSelection + organizations instead of a token; the caller
 * shows a picker and retries the same login with the chosen account.
 */
export interface LoginResult {
  success: boolean;
  error?: string;
  needsOrgSelection?: boolean;
  organizations?: LoginOrg[];
  message?: string;
}

interface AuthCtx {
  user: AuthUser | null;
  loading: boolean;
  login: (email: string, password: string, account?: LoginOrg | null) => Promise<LoginResult>;
  googleLogin: (idToken: string, account?: LoginOrg | null) => Promise<LoginResult>;
  /** Face-based login: email + 128-d face descriptor → Sanctum token. */
  faceLogin: (email: string, descriptor: number[], account?: LoginOrg | null) => Promise<LoginResult>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
  // Toggle for tenant theme override. When false, the sidebar/topbar render
  // in default Velzon colors regardless of what the tenant has configured.
  // Persisted in localStorage so the choice survives reloads.
  tenantThemeEnabled: boolean;
  toggleTenantTheme: () => void;
}

const Ctx = createContext<AuthCtx>({
  user: null,
  loading: false,
  login: async () => ({ success: false }),
  googleLogin: async () => ({ success: false }),
  faceLogin: async () => ({ success: false }),
  logout: async () => {},
  refresh: async () => {},
  tenantThemeEnabled: true,
  toggleTenantTheme: () => {},
});

// Bump this when the shape of `cbc_user` changes in a way that stale caches break.
// When the stored version differs, we invalidate the cache and force a /me refresh.
// v3 — added `is_main_branch` flag (used for Permissions menu gating).
// v4 — added `client_logo` / `branch_logo` URLs (sidebar dynamic branding).
// v5 — added `primary_color` / `secondary_color` (tenant theme override).
// v6 — added `employee_id` (linked Employee row, used for expense-claim ownership).
// v7 — added `employee_code` (EMP-### string form, used for own-profile match).
// v8 — added `client_profile_photo` / `branch_profile_photo` (profile dropdown).
// v9 — added `user_profile_photo` (super_admin & non-tenant users own photo).
// v10 — added `employee_profile_photo` (passport-size photo from onboarding).
// v11 — added `client_logo_web` / `branch_logo_web` (screen-sized header logo).
//       Without the bump an already signed-in session keeps its cached user,
//       which has neither field, and goes on downloading the full-size logo
//       until the next login.
const USER_SCHEMA_VERSION = 11;

function readCachedUser(): AuthUser | null {
  try {
    const saved = localStorage.getItem('cbc_user');
    const ver = parseInt(localStorage.getItem('cbc_user_v') || '0', 10);
    if (!saved) return null;
    if (ver !== USER_SCHEMA_VERSION) {
      // Old/unknown schema — drop the cache, let /me repopulate
      localStorage.removeItem('cbc_user');
      return null;
    }
    const parsed = JSON.parse(saved);
    // Sanity check — ensure required fields exist
    if (!parsed || typeof parsed !== 'object' || !parsed.id || !parsed.user_type) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeCachedUser(user: AuthUser | null) {
  if (user) {
    localStorage.setItem('cbc_user', JSON.stringify(user));
    localStorage.setItem('cbc_user_v', String(USER_SCHEMA_VERSION));
  } else {
    localStorage.removeItem('cbc_user');
    localStorage.removeItem('cbc_user_v');
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(() => readCachedUser());
  const [loading, setLoading] = useState(false);
  /* Tenant theme toggle, persisted across reloads. Defaults to OFF: everyone
     starts on the app's own palette and the brand is opted into, not out of.
     Only an explicit 'on' turns it on, so a missing or cleared key means off. */
  const [tenantThemeEnabled, setTenantThemeEnabled] = useState<boolean>(() => {
    try { return localStorage.getItem('cbc_tenant_theme') === 'on'; } catch { return false; }
  });
  const toggleTenantTheme = () => {
    setTenantThemeEnabled(prev => {
      const next = !prev;
      try { localStorage.setItem('cbc_tenant_theme', next ? 'on' : 'off'); } catch {}
      return next;
    });
  };

  const refresh = async () => {
    const token = localStorage.getItem('cbc_token');
    if (!token) return;
    try {
      const res = await api.get('/me');
      const freshUser = res.data;
      writeCachedUser(freshUser);
      setUser(freshUser);
    } catch {
      // Token invalid — force logout
      localStorage.removeItem('cbc_token');
      writeCachedUser(null);
      setUser(null);
    }
  };

  // Auto-refresh user data (permissions) on app mount if token is present.
  // This ensures clients see the latest permission grants even if their
  // localStorage has stale data from before new modules were added.
  useEffect(() => {
    const token = localStorage.getItem('cbc_token');
    if (!token) return;
    // Counts against the focus throttle too — a mount followed by the window
    // taking focus is one arrival, not two reasons to re-read the user.
    lastFocusRefreshAt.current = Date.now();
    refresh();
  }, []);

  // Also refresh when the tab regains focus (catches perms granted while
  // away). THROTTLED to once per 60s — without this, every alt-tab fires
  // /me, and on a flaky live server even a transient 401 would clear the
  // session and bounce the user to /login. With throttling, brief tab
  // hops don't fire /me at all; only after a real away period.
  /* The throttle timestamp lives in a ref, not in the effect.
   *
   * It used to be a plain `let` inside an effect keyed on [user] — and
   * refresh() calls setUser() with a freshly parsed object, so every /me
   * changed the user reference, re-ran the effect and reset the timestamp to
   * zero. The throttle could therefore never fire twice: each focus hit /me,
   * each /me rearmed it. What the comment describes as "once per 60s" was in
   * practice once per alt-tab, five 20 kB reads in a single visit to one
   * screen.
   *
   * A ref survives the re-run, so the window is real. */
  const lastFocusRefreshAt = useRef(0);

  useEffect(() => {
    const FOCUS_REFRESH_THROTTLE_MS = 60 * 1000;
    const onFocus = () => {
      const token = localStorage.getItem('cbc_token');
      if (!token || !user) return;
      const now = Date.now();
      if (now - lastFocusRefreshAt.current < FOCUS_REFRESH_THROTTLE_MS) return;
      lastFocusRefreshAt.current = now;
      refresh();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [user]);

  // Tenant theme — paint `:root` with the user's effective colors.
  //   PRIMARY   → sidebar background + topbar background (the big surfaces)
  //               + Bootstrap --vz-primary so buttons/links keep brand hue
  //   SECONDARY → active menu items (sidebar + sub-items + topnav)
  // Text colors on the primary surfaces are auto-flipped (light vs dark) based
  // on perceived luminance, otherwise dark-on-dark or light-on-light makes
  // labels unreadable. Logout / user change cleans up via the cleanup return.
  useEffect(() => {
    const root = document.documentElement;
    const TENANT_VARS = [
      // Primary surfaces
      '--vz-vertical-menu-bg',
      '--vz-header-bg',
      // Active accent
      '--vz-vertical-menu-item-active-color',
      '--vz-vertical-menu-item-active-bg',
      '--vz-vertical-menu-sub-item-active-color',
      '--vz-topnav-item-active-color',
      // Auto-contrast text on primary surfaces
      '--vz-vertical-menu-item-color',
      '--vz-vertical-menu-item-hover-color',
      '--vz-vertical-menu-sub-item-color',
      '--vz-vertical-menu-sub-item-hover-color',
      '--vz-vertical-menu-title-color',
      '--vz-header-item-color',
      // Bootstrap brand vars (buttons, links, focus rings)
      '--vz-primary',
      '--vz-primary-rgb',
      '--vz-link-color',
      '--vz-link-color-rgb',
      '--vz-link-hover-color',
      '--vz-secondary',
      '--vz-secondary-rgb',
    ];
    const clearTenantVars = () => TENANT_VARS.forEach(v => root.style.removeProperty(v));

    if (!tenantThemeEnabled || (!user?.primary_color && !user?.secondary_color)) {
      clearTenantVars();
      return;
    }

    const hexToRgb = (hex: string): { r: number; g: number; b: number } | null => {
      const m = /^#([0-9a-fA-F]{6})$/.exec(hex.trim());
      if (!m) return null;
      const n = parseInt(m[1], 16);
      return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
    };
    const rgbStr = (c: { r: number; g: number; b: number }) => `${c.r}, ${c.g}, ${c.b}`;

    if (user.primary_color) {
      const c = hexToRgb(user.primary_color);
      if (c) {
        // Brand hue for buttons / links / focus rings / active accents only.
        // We intentionally do NOT repaint the sidebar (`--vz-vertical-menu-bg`)
        // or topbar (`--vz-header-bg`) surfaces — brand mode should recolour the
        // ACTIVE menu item + accents (like the horizontal header), leaving the
        // big surfaces on the default theme. So the menu text colors are left
        // at their defaults too (they read against the default surface).
        root.style.setProperty('--vz-primary', user.primary_color);
        root.style.setProperty('--vz-primary-rgb', rgbStr(c));
        root.style.setProperty('--vz-link-color', user.primary_color);
        root.style.setProperty('--vz-link-color-rgb', rgbStr(c));
        root.style.setProperty('--vz-link-hover-color', user.primary_color);
      }
    }

    if (user.secondary_color) {
      const c = hexToRgb(user.secondary_color);
      if (c) {
        // Active-menu accent
        root.style.setProperty('--vz-vertical-menu-item-active-color', user.secondary_color);
        root.style.setProperty('--vz-vertical-menu-sub-item-active-color', user.secondary_color);
        root.style.setProperty('--vz-vertical-menu-item-active-bg', `rgba(${rgbStr(c)}, 0.12)`);
        root.style.setProperty('--vz-topnav-item-active-color', user.secondary_color);
        // Bootstrap secondary
        root.style.setProperty('--vz-secondary', user.secondary_color);
        root.style.setProperty('--vz-secondary-rgb', rgbStr(c));
      }
    }

    return clearTenantVars;
  }, [user?.primary_color, user?.secondary_color, tenantThemeEnabled]);

  // Maps a 409 "needs_org_selection" response into a LoginResult the caller
  // can use to render an organization picker. Returns null when the error
  // isn't an org-selection prompt (so the caller falls through to its normal
  // error handling).
  const orgSelectionResult = (err: any): LoginResult | null => {
    if (err.response?.status === 409 && err.response?.data?.needs_org_selection) {
      return {
        success: false,
        needsOrgSelection: true,
        organizations: err.response.data.organizations || [],
        message: err.response.data.message,
      };
    }
    return null;
  };

  const login = async (email: string, password: string, account?: LoginOrg | null) => {
    setLoading(true);
    try {
      const res = await api.post('/login', { email, password, ...accountParams(account) });
      const { token, user: userData } = res.data;
      localStorage.setItem('cbc_token', token);
      writeCachedUser(userData);
      setUser(userData);
      return { success: true };
    } catch (err: any) {
      const org = orgSelectionResult(err);
      if (org) return org;
      const msg = err.response?.data?.errors?.email?.[0]
        || err.response?.data?.message
        || 'Login failed';
      return { success: false, error: msg };
    } finally {
      setLoading(false);
    }
  };

  const googleLogin = async (idToken: string, account?: LoginOrg | null) => {
    setLoading(true);
    try {
      const res = await api.post('/google-login', { id_token: idToken, ...accountParams(account) });
      const { token, user: userData } = res.data;
      localStorage.setItem('cbc_token', token);
      writeCachedUser(userData);
      setUser(userData);
      return { success: true };
    } catch (err: any) {
      const org = orgSelectionResult(err);
      if (org) return org;
      const msg = err.response?.data?.message
        || err.response?.data?.errors?.id_token?.[0]
        || 'Google sign-in failed';
      return { success: false, error: msg };
    } finally {
      setLoading(false);
    }
  };

  const faceLogin = async (email: string, descriptor: number[], account?: LoginOrg | null) => {
    setLoading(true);
    try {
      const res = await api.post('/login/face', { email, descriptor, ...accountParams(account) });
      const { token, user: userData } = res.data;
      localStorage.setItem('cbc_token', token);
      writeCachedUser(userData);
      setUser(userData);
      return { success: true };
    } catch (err: any) {
      const org = orgSelectionResult(err);
      if (org) return org;
      const msg = err.response?.data?.errors?.email?.[0]
        || err.response?.data?.message
        || 'Face login failed';
      return { success: false, error: msg };
    } finally {
      setLoading(false);
    }
  };

  const logout = async () => {
    try {
      await api.post('/logout');
    } catch { /* ignore */ }
    localStorage.removeItem('cbc_token');
    // Clear any per-user state (branch selection etc.) for the user that just logged out
    if (user?.id) {
      try { localStorage.removeItem(`cbc_selected_branch_id_${user.id}`); } catch {}
    }
    writeCachedUser(null);
    setUser(null);
  };

  return <Ctx.Provider value={{ user, loading, login, googleLogin, faceLogin, logout, refresh, tenantThemeEnabled, toggleTenantTheme }}>{children}</Ctx.Provider>;
}

export const useAuth = () => useContext(Ctx);
