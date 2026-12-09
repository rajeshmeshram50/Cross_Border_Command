import { createContext, useContext, useState, useEffect, useRef, type ReactNode } from 'react';
import type { AuthUser } from '../types';
import api from '../api';

export interface LoginOrg {
  client_id: number | null;
  branch_id?: number | null;
  org_name?: string;
  branch_name?: string | null;
  name: string;
  is_new?: boolean;
}
export const accountParams = (account?: LoginOrg | null) =>
  account ? { client_id: account.client_id ?? null, branch_id: account.branch_id ?? null } : {};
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
  faceLogin: (email: string, descriptor: number[], account?: LoginOrg | null) => Promise<LoginResult>;
  logout: () => Promise<void>;
  refresh: (opts?: { maxAgeMs?: number }) => Promise<void>;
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

const USER_SCHEMA_VERSION = 11;

function readCachedUser(): AuthUser | null {
  try {
    const saved = localStorage.getItem('cbc_user');
    const ver = parseInt(localStorage.getItem('cbc_user_v') || '0', 10);
    if (!saved) return null;
    if (ver !== USER_SCHEMA_VERSION) {
      localStorage.removeItem('cbc_user');
      return null;
    }
    const parsed = JSON.parse(saved);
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

  const meInFlight = useRef<{ token: string; promise: Promise<void> } | null>(null);
  const meFetchedAt = useRef<{ token: string; at: number } | null>(null);

  const refresh = async (opts?: { maxAgeMs?: number }) => {
    const token = localStorage.getItem('cbc_token');
    if (!token) return;
    if (opts?.maxAgeMs != null) {
      if (meInFlight.current?.token === token) return meInFlight.current.promise;
      const last = meFetchedAt.current;
      if (last && last.token === token && Date.now() - last.at < opts.maxAgeMs) return;
    }
    const entry: { token: string; promise: Promise<void> } = { token, promise: Promise.resolve() };
    entry.promise = (async () => {
      try {
        const res = await api.get('/me');
        const freshUser = res.data;
        writeCachedUser(freshUser);
        setUser(freshUser);
        meFetchedAt.current = { token, at: Date.now() };
      } catch {
        localStorage.removeItem('cbc_token');
        writeCachedUser(null);
        setUser(null);
      } finally {
        if (meInFlight.current === entry) meInFlight.current = null;
      }
    })();
    meInFlight.current = entry;
    return entry.promise;
  };

  useEffect(() => {
    const token = localStorage.getItem('cbc_token');
    if (!token) return;
    lastFocusRefreshAt.current = Date.now();
    refresh({ maxAgeMs: 0 });
  }, []);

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

  useEffect(() => {
    const root = document.documentElement;
    const TENANT_VARS = [
      '--vz-vertical-menu-bg',
      '--vz-header-bg',
      '--vz-vertical-menu-item-active-color',
      '--vz-vertical-menu-item-active-bg',
      '--vz-vertical-menu-sub-item-active-color',
      '--vz-topnav-item-active-color',
      '--vz-vertical-menu-item-color',
      '--vz-vertical-menu-item-hover-color',
      '--vz-vertical-menu-sub-item-color',
      '--vz-vertical-menu-sub-item-hover-color',
      '--vz-vertical-menu-title-color',
      '--vz-header-item-color',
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
        root.style.setProperty('--vz-vertical-menu-item-active-color', user.secondary_color);
        root.style.setProperty('--vz-vertical-menu-sub-item-active-color', user.secondary_color);
        root.style.setProperty('--vz-vertical-menu-item-active-bg', `rgba(${rgbStr(c)}, 0.12)`);
        root.style.setProperty('--vz-topnav-item-active-color', user.secondary_color);
        root.style.setProperty('--vz-secondary', user.secondary_color);
        root.style.setProperty('--vz-secondary-rgb', rgbStr(c));
      }
    }

    return clearTenantVars;
  }, [user?.primary_color, user?.secondary_color, tenantThemeEnabled]);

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
      meFetchedAt.current = { token, at: Date.now() };
      lastFocusRefreshAt.current = Date.now();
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
      meFetchedAt.current = { token, at: Date.now() };
      lastFocusRefreshAt.current = Date.now();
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
      meFetchedAt.current = { token, at: Date.now() };
      lastFocusRefreshAt.current = Date.now();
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
    } catch {}
    localStorage.removeItem('cbc_token');
    if (user?.id) {
      try { localStorage.removeItem(`cbc_selected_branch_id_${user.id}`); } catch {}
    }
    writeCachedUser(null);
    setUser(null);
  };

  return <Ctx.Provider value={{ user, loading, login, googleLogin, faceLogin, logout, refresh, tenantThemeEnabled, toggleTenantTheme }}>{children}</Ctx.Provider>;
}

export const useAuth = () => useContext(Ctx);
