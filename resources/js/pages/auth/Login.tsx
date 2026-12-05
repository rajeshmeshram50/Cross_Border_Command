import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAuth, type LoginOrg, type LoginResult } from '../../contexts/AuthContext';
import AuthCardLayout from '../../layouts/AuthCardLayout';
import { Loader2, Eye, EyeOff, Mail, Lock, ArrowRight, ScanFace } from 'lucide-react';
import { useToast } from '../../contexts/ToastContext';
import FaceLoginModal from '../../components/FaceLoginModal';

interface LoginProps {
  onForgotPassword?: () => void;
}

declare global {
  interface Window {
    google?: any;
  }
}

const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined;
const GOOGLE_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';
/* Fallback when the API sends no message with the account list. */
const DEFAULT_ORG_MESSAGE = 'This email is registered with more than one organization or branch. Choose which one to sign in to.';

export default function Login({ onForgotPassword }: LoginProps) {
  const { login, googleLogin, faceLogin, loading } = useAuth();
  // Face-login modal state. The modal handles its own email field + face
  // capture; we just pipe its result through AuthContext.faceLogin.
  const [faceOpen, setFaceOpen] = useState(false);
  const toast = useToast();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const googleBtnRef = useRef<HTMLDivElement>(null);
  const handleCredentialRef = useRef<(resp: { credential?: string }) => void>(() => {});
  // Account picker — shown when an email has accounts in more than one
  // organization or branch and the backend asks which one to sign in to.
  // `retry` re-runs the same login (password, Google or face) for that account.
  const [orgPrompt, setOrgPrompt] = useState<{ organizations: LoginOrg[]; message?: string; retry: (account: LoginOrg) => Promise<void> } | null>(null);
  /* WHICH organization is signing in, not merely THAT one is. (#19)
   *
   * A single boolean put the spinner on every row at once, so the dialog said
   * all of them were being signed into. The key identifies the chosen row;
   * null means idle, and every row stays disabled while one is in flight. */
  const [orgBusyKey, setOrgBusyKey] = useState<string | null>(null);
  const orgBusy = orgBusyKey !== null;
  /* The row the radio is on. Picking is now separate from signing in, so a
     mis-click no longer logs you into the wrong organization. */
  const [orgChoice, setOrgChoice] = useState(0);
  useEffect(() => { if (orgPrompt) setOrgChoice(0); }, [orgPrompt]);
  /* Signs in to the picked row. Keyed by row so the Continue button can show
     the spinner while every row stays disabled against a second submit. */
  const submitOrgChoice = async (i: number) => {
    const org = orgPrompt?.organizations[i];
    if (!org || orgBusy) return;
    setOrgBusyKey(`${org.client_id ?? 'null'}-${org.branch_id ?? 'null'}-${i}`);
    try { await orgPrompt.retry(org); } finally { setOrgBusyKey(null); }
  };

  /* Say WHY the user is looking at a login form they didn't ask for.
   *
   * api.ts writes `cbc_last_auth_error` whenever a 401 forces a logout — the
   * usual cause being a tab left idle until its token expired. Nothing read
   * that key, so the user was simply thrown back to /login mid-task with no
   * explanation, which reads as the app having crashed.
   *
   * Cleared on read: it explains THIS redirect only, and must not resurface on
   * the next manual visit to /login. Wrapped in try/catch because storage
   * access throws in private-browsing modes, and a diagnostic must never be
   * the thing that breaks sign-in. */
  useEffect(() => {
    let stale: string | null = null;
    try {
      stale = localStorage.getItem('cbc_last_auth_error');
      if (stale) localStorage.removeItem('cbc_last_auth_error');
    } catch { /* no storage — nothing to explain */ }
    if (!stale) return;
    toast.warning('Session expired', 'You were signed out for security. Please sign in again.');
    // toast identity is stable for the life of the provider; run once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Common handling for a final (non-org-prompt) login result.
  const applyResult = (result: LoginResult, failTitle: string) => {
    if (result.success) {
      setOrgPrompt(null);
      toast.success('Welcome back!', 'You have been logged in successfully');
    } else {
      toast.error(failTitle, result.error || 'Could not sign in');
    }
  };

  // Load Google Identity Services script once, initialize, and render the official Google button.
  useEffect(() => {
    if (!GOOGLE_CLIENT_ID) return;

    /* Width the button was last drawn at. The guard below is what stops the
       ResizeObserver from feeding itself: clearing the host collapses it to its
       44px min-height and Google's iframe grows it back, and ResizeObserver
       fires on HEIGHT as well as width — so an unguarded re-render triggered
       the next one and the page downloaded a fresh 56 kB button iframe, its
       avatar and its font on a loop until the tab was closed. */
    let lastWidth = -1;

    const renderBtn = (force = false) => {
      if (!window.google?.accounts?.id || !googleBtnRef.current) return;
      // Measured BEFORE clearing — the host is w-full, so this is the layout
      // width and does not depend on what is currently inside it.
      // Measured on the pill's wrapper: the host itself is sized to Google's
      // button and scaled up over the pill (below).
      const pill = googleBtnRef.current.parentElement ?? googleBtnRef.current;
      const measured = pill.offsetWidth;
      // Google button max width is 400; clamp here.
      const width = Math.min(Math.max(measured || 320, 200), 400);
      // Google's button is invisible and stretched over our own pill (see the
      // markup below), so it must cover the pill at any size: Google draws it
      // 200-400 x 40, and these factors scale it to the pill's box.
      const pillH = pill.offsetHeight || 44;
      googleBtnRef.current.style.setProperty('--kx-gw', `${width}px`);
      googleBtnRef.current.style.setProperty('--kx-gsx', String((measured || width) / width));
      googleBtnRef.current.style.setProperty('--kx-gsy', String(pillH / 40));
      // Nothing the button would be drawn differently for. Return before
      // touching the DOM, so this callback causes no resize of its own.
      if (!force && width === lastWidth) return;
      lastWidth = width;
      googleBtnRef.current.innerHTML = '';
      // Always the white 'outline' pill: the sign-in card is dark glass in
      // both themes now, and the design pairs a white Google pill with the
      // white Microsoft one beside it.
      window.google.accounts.id.renderButton(googleBtnRef.current, {
        type: 'standard',
        theme: 'outline',
        size: 'large',
        shape: 'pill',
        text: 'signin_with',
        logo_alignment: 'left',
        width,
      });
    };

    const init = () => {
      if (!window.google?.accounts?.id) return;
      window.google.accounts.id.initialize({
        client_id: GOOGLE_CLIENT_ID,
        callback: (resp: { credential?: string }) => handleCredentialRef.current(resp),
        ux_mode: 'popup',
        use_fedcm_for_prompt: false,
      });
      renderBtn();
    };

    if (window.google?.accounts?.id) {
      init();
    } else {
      const existing = document.querySelector<HTMLScriptElement>(`script[src="${GOOGLE_SCRIPT_SRC}"]`);
      if (existing) {
        existing.addEventListener('load', init);
      } else {
        const script = document.createElement('script');
        script.src = GOOGLE_SCRIPT_SRC;
        script.async = true;
        script.defer = true;
        script.onload = init;
        document.head.appendChild(script);
      }
    }

    // Re-render the Google button when its container width changes (responsive).
    const ro = googleBtnRef.current && 'ResizeObserver' in window
      ? new ResizeObserver(() => renderBtn())
      : null;
    if (ro && googleBtnRef.current) ro.observe(googleBtnRef.current.parentElement ?? googleBtnRef.current);
    return () => { ro?.disconnect(); };
  }, []);

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!email || !password) { toast.warning('Missing fields', 'Please enter email and password'); return; }
    const result = await login(email, password);
    if (result.needsOrgSelection) {
      setOrgPrompt({
        organizations: result.organizations || [],
        message: result.message,
        retry: async (account) => { applyResult(await login(email, password, account), 'Login Failed'); },
      });
      return;
    }
    applyResult(result, 'Login Failed');
  };

  // Updated each render so the GIS callback captures the latest closures.
  handleCredentialRef.current = async (resp) => {
    if (!resp?.credential) {
      toast.error('Google Sign-In', 'No credential returned from Google');
      return;
    }
    const credential = resp.credential;
    const result = await googleLogin(credential);
    if (result.needsOrgSelection) {
      setOrgPrompt({
        organizations: result.organizations || [],
        message: result.message,
        retry: async (account) => { applyResult(await googleLogin(credential, account), 'Google Sign-In Failed'); },
      });
      return;
    }
    applyResult(result, 'Google Sign-In Failed');
  };

  // Face sign-in: when the face matches accounts in several branches, close the
  // modal and let the same picker decide; the retry re-sends the captured face.
  const handleFaceSubmit = async (faceEmail: string, descriptor: number[]): Promise<LoginResult> => {
    const result = await faceLogin(faceEmail, descriptor);
    if (result.needsOrgSelection) {
      setOrgPrompt({
        organizations: result.organizations || [],
        message: result.message,
        retry: async (account) => { applyResult(await faceLogin(faceEmail, descriptor, account), 'Face Login Failed'); },
      });
    }
    return result;
  };

  return (
    <AuthCardLayout
      title="Welcome Back"
      subtitle="Access your unified enterprise workspace."
    >
      <form onSubmit={handleSubmit} className="kx-form">
        <label className="kx-field">
          <Mail className="kx-field-ico" strokeWidth={1.6} />
          <span className="kx-field-body">
            <span className="kx-field-label">Email ID</span>
            <input
              required
              type="email"
              autoComplete="username"
              className="kx-input"
              placeholder="you@company.com"
              value={email}
              onChange={e => setEmail(e.target.value)}
            />
          </span>
        </label>

        <label className="kx-field">
          <Lock className="kx-field-ico" strokeWidth={1.6} />
          <span className="kx-field-body">
            <span className="kx-field-label">Password</span>
            <input
              required
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              className="kx-input"
              placeholder="•••••••••"
              value={password}
              onChange={e => setPassword(e.target.value)}
            />
          </span>
          <button
            type="button"
            className="kx-eye"
            onClick={() => setShowPassword(s => !s)}
            aria-label={showPassword ? 'Hide password' : 'Show password'}
            tabIndex={-1}
          >
            {showPassword ? <EyeOff strokeWidth={1.8} /> : <Eye strokeWidth={1.8} />}
          </button>
        </label>

        <div className="kx-row">
          <label className="kx-remember">
            <input type="checkbox" defaultChecked />
            <span className="kx-check" aria-hidden>
              <svg viewBox="0 0 16 16" fill="none">
                <path d="M3.5 8.5l3 3 6-6" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </span>
            Remember Me
          </label>
          <button type="button" className="kx-link" onClick={onForgotPassword}>
            Forgot password?
          </button>
        </div>

        {/* Loading keeps the button at full colour and the same size: a light
            sweeps across it and a thin ring replaces the arrow. */}
        <button type="submit" className={`kx-submit${loading ? ' is-loading' : ''}`} disabled={loading} aria-busy={loading}>
          <span className="kx-submit-label">{loading ? 'Signing in' : 'Log In'}</span>
          {loading
            ? <span className="kx-spin" aria-hidden />
            : <ArrowRight className="kx-submit-arrow" strokeWidth={1.8} />}
        </button>
      </form>

      <div className="kx-or">OR CONTINUE WITH</div>

      <div className="kx-social">
        {GOOGLE_CLIENT_ID ? (
          /* Our pill is what shows, so it matches the Face pill at every zoom
             and screen size. Google's own button (an iframe) is laid invisibly
             over it and takes the click, so sign-in is Google's official flow.
             If Google never loads, the click reaches our pill instead. */
          <div className="kx-google-wrap">
            <button
              type="button"
              className="kx-social-btn"
              tabIndex={-1}
              onClick={() => toast.error('Google Sign-In', 'Google sign-in could not load. Check your connection, or allow third-party cookies for accounts.google.com, then refresh.')}
            >
              <GoogleGlyph />Sign in with Google
            </button>
            <div ref={googleBtnRef} className="cbc-google-btn kx-google" />
          </div>
        ) : (
          <button
            type="button"
            className="kx-social-btn"
            onClick={() => toast.info('Google Sign-In', 'Google sign-in is not configured for this environment.')}
          >
            <GoogleGlyph />Sign in with Google
          </button>
        )}
        {/* Face sign-in — the existing FaceLoginModal flow. */}
        <button type="button" className="kx-social-btn" onClick={() => setFaceOpen(true)}>
          <ScanFace className="kx-face-ico" strokeWidth={2} />Sign in with Face
        </button>
      </div>

      <FaceLoginModal
        open={faceOpen}
        onClose={() => setFaceOpen(false)}
        initialEmail={email}
        onSubmit={handleFaceSubmit}
      />

      {/* Portalled to <body>: the sign-in card is a backdrop-filter element,
          which becomes the containing block for fixed-position descendants —
          inside it the picker was pinned to the card, not the viewport. */}
      {orgPrompt && createPortal(
        <div
          className="kx-orgpick"
          role="dialog"
          aria-modal="true"
          aria-label="Select organization and branch"
          onClick={() => { if (!orgBusy) setOrgPrompt(null); }}
        >
          <section className="kx-orgpick__popup" onClick={e => e.stopPropagation()}>
            <header className="kx-orgpick__brand">
              <KxMark />
              <span className="kx-orgpick__word">KRYPTONE</span>
            </header>

            <div className="kx-orgpick__body">
              <aside className="kx-orgpick__aside">
                <KxTowers />
                <h2>Select Organization<br />&amp; Branch</h2>
                <p>{orgPrompt.message || DEFAULT_ORG_MESSAGE}</p>
                <div className="kx-orgpick__dots"><span /><span /></div>
              </aside>

              <div className="kx-orgpick__main">
                <div className="kx-orgpick__head">
                  <div className="kx-orgpick__headico"><BuildingIcon /></div>
                  <div className="kx-orgpick__headtxt">
                    <h2 id="kx-orgpick-title">Choose your organization / branch</h2>
                    <p>{orgPrompt.message || DEFAULT_ORG_MESSAGE}</p>
                  </div>
                </div>

                <div className="kx-orgpick__list" role="radiogroup" aria-labelledby="kx-orgpick-title">
                  {orgPrompt.organizations.map((org, i) => {
                    const key = `${org.client_id ?? 'null'}-${org.branch_id ?? 'null'}-${i}`;
                    const on = i === orgChoice;
                    const sub = org.branch_name
                      ? `Branch: ${org.branch_name}`
                      : (org.org_name && org.client_id != null ? 'Organization account' : null);
                    return (
                      <label
                        key={key}
                        className={`kx-orgpick__row${on ? ' is-on' : ''}`}
                        onDoubleClick={() => { if (!orgBusy) void submitOrgChoice(i); }}
                      >
                        <input
                          type="radio"
                          name="kx-orgpick-account"
                          className="kx-orgpick__radio"
                          checked={on}
                          disabled={orgBusy}
                          onChange={() => setOrgChoice(i)}
                        />
                        <div className="kx-orgpick__ico"><BuildingIcon /></div>
                        <div className="kx-orgpick__txt">
                          <div className="kx-orgpick__namerow">
                            <span className="kx-orgpick__org">{org.org_name || org.name}</span>
                            {org.is_new ? <span className="kx-orgpick__new">NEW</span> : null}
                          </div>
                          {sub ? <span className="kx-orgpick__sub">{sub}</span> : null}
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>

            <footer className="kx-orgpick__foot">
              <button
                type="button"
                disabled={orgBusy}
                onClick={() => setOrgPrompt(null)}
                className="kx-orgpick__btn kx-orgpick__btn--ghost"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={orgBusy || !orgPrompt.organizations.length}
                aria-busy={orgBusy}
                onClick={() => void submitOrgChoice(orgChoice)}
                className="kx-orgpick__btn kx-orgpick__btn--go"
              >
                {orgBusy ? <Loader2 size={19} className="animate-spin" /> : null}
                Continue
                {orgBusy ? null : <ArrowRight size={19} />}
              </button>
            </footer>
          </section>
        </div>,
        document.body
      )}
    </AuthCardLayout>
  );
}

/* The picker's artwork, drawn inline: the brand K, the office-tower
   illustration and the building glyph used by the heading and every row. */
function KxMark() {
  return (
    <svg className="kx-orgpick__mark" viewBox="0 0 48 48" aria-hidden>
      <defs>
        <linearGradient id="kxBrandGrad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#42ddff" />
          <stop offset="50%" stopColor="#238bff" />
          <stop offset="100%" stopColor="#793ef0" />
        </linearGradient>
      </defs>
      <path d="M5 10 Q5 4 11 4 H18 V21 L33 5 Q35 3 39 4 H46 L27 25 L46 44 H34 L18 29 V39 Q18 44 12 44 H11 Q5 44 5 38 Z" fill="url(#kxBrandGrad)" />
    </svg>
  );
}

function BuildingIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <g fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M2 22h20" />
        <path d="M4 22V10h5v12" />
        <path d="M9 22V3h10v19" />
        <path d="M19 22V12h3v10" />
        <path d="M12 6h1M15 6h1" />
        <path d="M12 9h1M15 9h1" />
        <path d="M12 12h1M15 12h1" />
        <path d="M12 15h1M15 15h1" />
        <path d="M12 18h1M15 18h1" />
        <path d="M6 13h1M6 16h1M6 19h1" />
      </g>
    </svg>
  );
}

function KxTowers() {
  return (
    <svg className="kx-orgpick__art" viewBox="0 0 200 185" aria-hidden>
      <defs>
        <linearGradient id="kxTowerFront" x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#269bff" /><stop offset="1" stopColor="#4149d8" />
        </linearGradient>
        <linearGradient id="kxTowerSide" x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#5b50eb" /><stop offset="1" stopColor="#252c87" />
        </linearGradient>
        <linearGradient id="kxTowerRoof" x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#72edff" /><stop offset="1" stopColor="#3c73ff" />
        </linearGradient>
        <radialGradient id="kxTowerGlow">
          <stop stopColor="#436dff" stopOpacity=".6" />
          <stop offset="1" stopColor="#436dff" stopOpacity="0" />
        </radialGradient>
      </defs>

      <ellipse cx="100" cy="100" rx="95" ry="80" fill="url(#kxTowerGlow)" />
      <ellipse cx="100" cy="161" rx="90" ry="22" fill="#303b99" stroke="#677dff" />

      <path d="M65 30 L100 12 L136 30 L100 48Z" fill="url(#kxTowerRoof)" stroke="#8eeaff" strokeWidth="1.5" />
      <path d="M65 30 L100 48 L100 158 L65 140Z" fill="url(#kxTowerFront)" />
      <path d="M100 48 L136 30 L136 140 L100 158Z" fill="url(#kxTowerSide)" />

      <g fill="#8beaff">
        <path d="M73 48l8 4v10l-8-4z" /><path d="M87 55l8 4v10l-8-4z" />
        <path d="M73 67l8 4v10l-8-4z" /><path d="M87 74l8 4v10l-8-4z" />
        <path d="M73 86l8 4v10l-8-4z" /><path d="M87 93l8 4v10l-8-4z" />
        <path d="M73 105l8 4v10l-8-4z" /><path d="M87 112l8 4v10l-8-4z" />
        <path d="M73 124l8 4v10l-8-4z" /><path d="M87 131l8 4v10l-8-4z" />
      </g>

      <path d="M110 62v20l5-2v-8l8 5 5-3 -9-7 9-12-6 3-7 10v-8z" fill="#d7e9ff" />

      <path d="M34 87L57 75L80 87L57 99Z" fill="#8eb4ff" />
      <path d="M34 87L57 99V166L34 154Z" fill="#248ef2" />
      <path d="M57 99L80 87V154L57 166Z" fill="#3b51d0" />

      <g fill="#8deaff">
        <path d="M40 103l7 4v9l-7-4z" /><path d="M40 119l7 4v9l-7-4z" /><path d="M40 135l7 4v9l-7-4z" />
        <path d="M64 108l8-4v9l-8 4z" /><path d="M64 124l8-4v9l-8 4z" /><path d="M64 140l8-4v9l-8 4z" />
      </g>

      <path d="M130 80L150 70L170 80L150 90Z" fill="#809cff" />
      <path d="M130 80L150 90V155L130 145Z" fill="#416cf3" />
      <path d="M150 90L170 80V145L150 155Z" fill="#3939aa" />

      <g fill="#9cddff">
        <path d="M135 96l8 4v9l-8-4z" /><path d="M135 112l8 4v9l-8-4z" /><path d="M135 128l8 4v9l-8-4z" />
        <path d="M156 99l8-4v9l-8 4z" /><path d="M156 115l8-4v9l-8 4z" /><path d="M156 131l8-4v9l-8 4z" />
      </g>

      <path d="M109 133l17-8v21l-17 9z" fill="#182257" stroke="#91b4ff" />

      <rect x="20" y="139" width="4" height="18" fill="#4a7182" />
      <ellipse cx="22" cy="133" rx="10" ry="15" fill="#388e99" />
      <ellipse cx="20" cy="128" rx="6" ry="9" fill="#58b8b5" />

      <rect x="179" y="139" width="4" height="18" fill="#4a7182" />
      <ellipse cx="181" cy="133" rx="10" ry="15" fill="#388e99" />
      <ellipse cx="179" cy="128" rx="6" ry="9" fill="#58b8b5" />
    </svg>
  );
}

/* Google's mark for the fallback sign-in pill, in its official colours. */
function GoogleGlyph() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden>
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}
