import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Card, CardBody, Col, Row, Input, Label, Spinner, Form } from 'reactstrap';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import api from '../api';
import { validatePhone } from '../utils/validatePhone';
import { resolveFileUrl } from '../utils/resolveFileUrl';
import StagedFileField, { storedFileName } from '../components/ui/StagedFileField';
import { ShimmerProfile } from '../components/ui/Shimmer';
import ImageCropperModal from '../components/ui/ImageCropperModal';

export default function Profile() {
  const { user, logout, refresh } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  // Opened straight from the profile menu on a fresh load there is no history
  // to go back to, and navigate(-1) would leave the app — fall back home.
  const goBack = () => {
    if (location.key && location.key !== 'default') navigate(-1);
    else navigate('/dashboard');
  };
  // Shimmer on every visit — the auth context keeps `user` hydrated
  // across navigations, so without this the profile page would flash
  // straight in with no loading state. Toggle true for the first paint
  // (and during the mount-time /me refresh) so the shimmer is visible.
  const [pageLoading, setPageLoading] = useState(true);
  const [changingPw, setChangingPw] = useState(false);
  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [showAllPerms, setShowAllPerms] = useState(false);

  // ── Personal Information (editable) ──
  const [profileName,        setProfileName]        = useState('');
  const [profilePhone,       setProfilePhone]       = useState('');
  const [profileDesignation, setProfileDesignation] = useState('');
  const [savingProfile,      setSavingProfile]      = useState(false);
  // Profile photo lives on the tenant (client/branch) row but is exposed to
  // the user as part of their personal info. New file is held in memory until
  // Save; preview is a data URL when staged, or the saved URL otherwise.
  const [profilePhotoFile,    setProfilePhotoFile]    = useState<File | null>(null);
  const [profilePhotoPreview, setProfilePhotoPreview] = useState<string | null>(null);
  // Cropper modal state — the data URL the user just picked + open flag.
  const [cropOpen, setCropOpen] = useState(false);
  const [cropSrc,  setCropSrc]  = useState<string | null>(null);
  // The name of the file the user actually picked. The cropper replaces it
  // with a generated square JPEG, so without this the field would show
  // "profile-1755764812345.jpg" instead of what they chose.
  const [profilePhotoPickedName, setProfilePhotoPickedName] = useState('');

  // ── Branding section (logo + colors) — tenant users only ──
  const [brandPrimary,   setBrandPrimary]   = useState<string>('#4F46E5');
  const [brandSecondary, setBrandSecondary] = useState<string>('#10B981');
  const [brandLogoFile,  setBrandLogoFile]  = useState<File | null>(null);
  const [brandLogoPreview, setBrandLogoPreview] = useState<string | null>(null);
  const [savingBrand, setSavingBrand] = useState(false);

  // Initialize the branding form from the current /me values once we know
  // them. Re-syncs whenever the user object changes (e.g. after refresh()).
  // MUST run in useEffect — calling setState during render causes infinite loops.
  useEffect(() => {
    if (!user) return;
    if (user.primary_color)   setBrandPrimary(user.primary_color);
    if (user.secondary_color) setBrandSecondary(user.secondary_color);
    const logo = user.branch_logo || user.client_logo || null;
    if (logo) setBrandLogoPreview(resolveFileUrl(logo));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.primary_color, user?.secondary_color, user?.branch_logo, user?.client_logo]);

  // Refresh /me on mount so the page always reflects the latest server
  // state (designation, photo, etc.). Show the shimmer for the duration
  // of the round-trip — bottoms out at a tiny minimum so even a fast
  // cached response gives the user a clear "loading" cue.
  useEffect(() => {
    let cancelled = false;
    const started = Date.now();
    const MIN_MS = 450;
    (async () => {
      try {
        await refresh();
      } finally {
        const elapsed = Date.now() - started;
        const wait = Math.max(0, MIN_MS - elapsed);
        window.setTimeout(() => {
          if (!cancelled) setPageLoading(false);
        }, wait);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync the personal-info form whenever /me reloads.
  useEffect(() => {
    if (!user) return;
    setProfileName(user.name || '');
    setProfilePhone(user.phone || '');
    setProfileDesignation(user.designation || '');
    // Existing photo: employee passport photo first (most personal), then
    // tenant row (branch > client), then the user-row photo. Don't clobber a
    // freshly-staged file the user hasn't saved yet. Backend returns
    // `/storage/...` relative paths — resolveFileUrl prefixes the API origin.
    const photo = user.employee_profile_photo
      || user.branch_profile_photo
      || user.client_profile_photo
      || user.user_profile_photo
      || null;
    const resolved = photo ? resolveFileUrl(photo) : null;
    setProfilePhotoPreview(prev => (profilePhotoFile ? prev : resolved));
  }, [user?.name, user?.phone, user?.designation, user?.employee_profile_photo, user?.branch_profile_photo, user?.client_profile_photo, user?.user_profile_photo]);

  if (pageLoading || !user) return <ShimmerProfile />;

  // Restore the currently-saved photo (resolved to a fetchable URL).
  const restoreSavedProfilePhoto = () => {
    const saved = user?.employee_profile_photo
      || user?.branch_profile_photo
      || user?.client_profile_photo
      || user?.user_profile_photo
      || null;
    setProfilePhotoPreview(saved ? resolveFileUrl(saved) : null);
  };

  // Lightweight pre-cropper sanity check — only catches non-images, files
  // too big to load, and unreadable formats. Aspect ratio is now solved by
  // the WhatsApp-style cropper, so we don't reject portrait/landscape inputs.
  const validateProfilePhoto = (file: File): string | null => {
    const MAX_BYTES = 4 * 1024 * 1024;
    const OK_TYPES  = ['image/jpeg', 'image/png', 'image/webp'];
    if (!OK_TYPES.includes(file.type)) return 'Use a PNG, JPG or WebP file.';
    if (file.size > MAX_BYTES)         return `Photo is larger than 4 MB (got ${(file.size / 1024 / 1024).toFixed(1)} MB).`;
    return null;
  };

  // Two-stage flow:
  //   1. user picks file  → validate basics → open cropper with source data URL
  //   2. user adjusts crop → confirm → produces a square JPEG Blob → stage as the
  //      pending profile photo (preview updates; Save Changes uploads it).
  const handleProfilePhotoChange = (file: File | null) => {
    if (!file) {
      setProfilePhotoFile(null);
      setProfilePhotoPickedName('');
      restoreSavedProfilePhoto();
      return;
    }
    const err = validateProfilePhoto(file);
    if (err) {
      toast.error('Invalid Photo', err);
      return;
    }
    setProfilePhotoPickedName(file.name);
    const r = new FileReader();
    r.onload = ev => {
      setCropSrc(ev.target?.result as string);
      setCropOpen(true);
    };
    r.readAsDataURL(file);
  };

  const handleCropConfirm = (blob: Blob) => {
    /* Name the cropped JPEG after the file the user picked. The server keeps
       the uploaded name, so this is what the field will show as the current
       photo once it is saved — "passport-photo.jpg" rather than a timestamp. */
    const base = profilePhotoPickedName.replace(/\.[^.]+$/, '').trim() || 'profile';
    const file = new File([blob], `${base}.jpg`, { type: 'image/jpeg' });
    setProfilePhotoFile(file);
    const r = new FileReader();
    r.onload = ev => setProfilePhotoPreview(ev.target?.result as string);
    r.readAsDataURL(blob);
    setCropOpen(false);
    setCropSrc(null);
  };

  // Logo validation rules — relaxed so common company logos (Coca-Cola
  // square wordmarks, Nike-style 2:1, plus the wider 3:1 IGC reference)
  // all pass. Anything too tall (portrait) is still rejected because the
  // brand mark renders into a horizontal sidebar/topbar slot.
  //   • size    ≤ 2 MB
  //   • type    png / jpg / webp / svg
  //   • width   ≥ 120 px
  //   • height  ≥ 40 px
  //   • ratio   0.8 : 1 … 6 : 1   (allow near-square through wide; block portrait)
  // SVGs skip dimension checks — they're vector.
  const validateLogo = (file: File): Promise<string | null> =>
    new Promise(resolve => {
      const MAX_BYTES   = 2 * 1024 * 1024;
      const MIN_WIDTH   = 120;
      const MIN_HEIGHT  = 40;
      const MIN_RATIO   = 0.8;
      const MAX_RATIO   = 6;
      const OK_TYPES    = ['image/jpeg', 'image/png', 'image/webp', 'image/svg+xml'];

      if (!OK_TYPES.includes(file.type)) {
        resolve('Use a PNG, JPG, WebP or SVG file.');
        return;
      }
      if (file.size > MAX_BYTES) {
        resolve(`Logo is larger than 2 MB (got ${(file.size / 1024 / 1024).toFixed(1)} MB).`);
        return;
      }
      if (file.type === 'image/svg+xml') { resolve(null); return; }

      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        const { naturalWidth: w, naturalHeight: h } = img;
        if (w < MIN_WIDTH || h < MIN_HEIGHT) {
          resolve(`Logo is too small (${w}×${h}). Use at least ${MIN_WIDTH}×${MIN_HEIGHT}.`);
          return;
        }
        const ratio = w / h;
        if (ratio < MIN_RATIO || ratio > MAX_RATIO) {
          resolve(`Logo aspect ratio is ${ratio.toFixed(2)}:1 — use a horizontal logo (recommended ~3:1, e.g. 600×200).`);
          return;
        }
        resolve(null);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        resolve('Could not read this image file.');
      };
      img.src = url;
    });

  const handleBrandLogoChange = async (file: File | null) => {
    if (!file) {
      setBrandLogoFile(null);
      const saved = user.branch_logo || user.client_logo || null;
      setBrandLogoPreview(saved ? resolveFileUrl(saved) : null);
      return;
    }
    const err = await validateLogo(file);
    if (err) {
      toast.error('Invalid Logo', err);
      return;
    }
    setBrandLogoFile(file);
    const r = new FileReader();
    r.onload = ev => setBrandLogoPreview(ev.target?.result as string);
    r.readAsDataURL(file);
  };

  const handleSaveBranding = async () => {
    setSavingBrand(true);
    try {
      const fd = new FormData();
      if (brandPrimary)   fd.append('primary_color', brandPrimary);
      if (brandSecondary) fd.append('secondary_color', brandSecondary);
      if (brandLogoFile)  fd.append('logo', brandLogoFile);
      await api.post('/me/branding', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      await refresh();
      setBrandLogoFile(null);
      toast.success('Branding Saved', 'Your logo and colors are live across the app');
    } catch (err: any) {
      toast.error('Save Failed', err.response?.data?.message || 'Could not save branding');
    } finally {
      setSavingBrand(false);
    }
  };

  /* What is already stored for each upload field: where to fetch it and what
     to call it. Uploads keep the file name the user picked, so the basename of
     the stored path is a meaningful label. A staged (not yet saved) file wins
     over it until Save or Cancel. */
  const savedBrandLogoPath = user?.branch_logo || user?.client_logo || null;
  const savedBrandLogo = savedBrandLogoPath
    ? { url: resolveFileUrl(savedBrandLogoPath), name: storedFileName(savedBrandLogoPath) }
    : null;

  const savedProfilePhotoPath = user?.employee_profile_photo
    || user?.branch_profile_photo
    || user?.client_profile_photo
    || user?.user_profile_photo
    || null;
  const savedProfilePhoto = savedProfilePhotoPath
    ? { url: resolveFileUrl(savedProfilePhotoPath), name: storedFileName(savedProfilePhotoPath) }
    : null;
  const roleLabels: Record<string, string> = {
    super_admin: 'Super Administrator',
    client_admin: 'Client Administrator',
    branch_user: 'Branch User',
    client_user: 'Client User',
  };
  const roleShort: Record<string, string> = {
    super_admin: 'Super Admin',
    client_admin: 'Client Admin',
    branch_user: 'Branch User',
    client_user: 'Client User',
  };

  const isSuperAdmin = user.user_type === 'super_admin';
  const isBranchUser = user.user_type === 'branch_user';
  const isEmployee   = user.user_type === 'employee';

  const validatePassword = (password: string): string[] => {
    const errors: string[] = [];
    if (password.length < 8) errors.push('At least 8 characters');
    if (!/[A-Z]/.test(password)) errors.push('One uppercase letter');
    if (!/[a-z]/.test(password)) errors.push('One lowercase letter');
    if (!/[0-9]/.test(password)) errors.push('One number');
    return errors;
  };

  const passwordStrength = () => {
    if (!newPw) return { level: 0, text: '', color: '', barColor: '' };
    const errors = validatePassword(newPw);
    const level = 4 - errors.length;
    const levels = ['', 'Weak', 'Fair', 'Good', 'Strong'];
    const barColors = ['', '#ef4444', '#f97316', '#eab308', '#10b981'];
    const textColors = ['', 'text-danger', 'text-warning', 'text-warning', 'text-success'];
    return { level, text: levels[level], color: textColors[level], barColor: barColors[level] };
  };
  const strength = passwordStrength();

  const handleSaveProfile = async () => {
    const name = profileName.trim();
    if (!name) { toast.warning('Required', 'Full name cannot be empty'); return; }
    if (name.length < 2) { toast.warning('Too short', 'Full name must be at least 2 characters'); return; }
    // Reject names made only of symbols/hyphens (e.g. "-------") — must have a letter.
    if (!/[A-Za-z]/.test(name)) { toast.warning('Invalid name', 'Full name must contain letters, not only symbols'); return; }
    if (profilePhone) {
      // Same country-aware validation used by BranchForm — falls back to the
      // generic E.164 check (7–15 digits) when the user has no country on
      // their /me record.
      const userCountry = (user as any).country || '';
      const phoneErr = validatePhone(profilePhone, userCountry, 'Phone');
      if (phoneErr) {
        toast.warning('Invalid phone', phoneErr);
        return;
      }
    }
    setSavingProfile(true);
    try {
      // Use multipart whenever a photo is staged; backend accepts both shapes.
      if (profilePhotoFile) {
        const fd = new FormData();
        fd.append('name', name);
        if (profilePhone)       fd.append('phone', profilePhone);
        if (profileDesignation) fd.append('designation', profileDesignation);
        fd.append('profile_photo', profilePhotoFile);
        await api.post('/me/profile', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      } else {
        await api.post('/me/profile', {
          name,
          phone: profilePhone || null,
          designation: profileDesignation || null,
        });
      }
      await refresh();
      setProfilePhotoFile(null);
      toast.success('Updated', 'Your profile has been saved');
    } catch (err: any) {
      const data = err.response?.data;
      const fieldErrs = data?.errors ? Object.values(data.errors).flat().join(' ') : '';
      toast.error('Failed', fieldErrs || data?.message || 'Could not save profile');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleChangePassword = async () => {
    if (!currentPw) { toast.warning('Required', 'Enter your current password'); return; }
    const pwErrors = validatePassword(newPw);
    if (pwErrors.length > 0) {
      toast.warning('Weak Password', `Password must contain: ${pwErrors.join(', ')}`);
      return;
    }
    if (newPw !== confirmPw) { toast.warning('Mismatch', 'Passwords do not match'); return; }
    setChangingPw(true);
    try {
      await api.post('/change-password', { current_password: currentPw, password: newPw, password_confirmation: confirmPw });
      toast.success('Updated', 'Password changed successfully');
      setCurrentPw(''); setNewPw(''); setConfirmPw('');
    } catch (err: any) {
      toast.error('Failed', err.response?.data?.message || 'Could not change password');
    } finally { setChangingPw(false); }
  };

  const cardStyle: React.CSSProperties = {
    borderRadius: 20,
    border: '1px solid var(--vz-border-color)',
    boxShadow: '0 4px 24px rgba(64,81,137,0.08), 0 1px 2px rgba(64,81,137,0.04)',
    background: 'var(--vz-card-bg)',
    overflow: 'hidden',
  };

  const GRAD_PRIMARY = 'linear-gradient(135deg, #405189 0%, #6691e7 100%)';
  const GRAD_SUCCESS = 'linear-gradient(135deg, #0ab39c 0%, #30d5b5 100%)';
  const GRAD_DANGER  = 'linear-gradient(135deg, #f06548 0%, #ff9e7c 100%)';
  const GRAD_INFO    = 'linear-gradient(135deg, #299cdb 0%, #5fc8ff 100%)';
  const GRAD_PURPLE  = 'linear-gradient(135deg, #6a5acd 0%, #a78bfa 100%)';

  const SectionHeader = ({ title, gradient, icon, action }: { title: string; gradient: string; icon: string; action?: React.ReactNode }) => (
    <div className="d-flex align-items-center gap-2 mb-3">
      <span
        className="d-inline-flex align-items-center justify-content-center rounded-3"
        style={{ width: 36, height: 36, background: gradient, boxShadow: '0 4px 10px rgba(64,81,137,0.2)' }}
      >
        <i className={icon} style={{ color: '#fff', fontSize: 16 }} />
      </span>
      <h5 className="card-title mb-0 flex-grow-1">{title}</h5>
      {action}
    </div>
  );

  const infoItems = [
    { icon: 'ri-mail-fill',       label: 'Email',        value: user.email,                                                                    color: 'primary' },
    { icon: 'ri-phone-fill',      label: 'Phone',        value: user.phone || 'Not set',                                                       color: 'success' },
    { icon: 'ri-briefcase-fill',  label: 'Designation',  value: user.designation || (isSuperAdmin ? 'Platform Administrator' : 'Not set'),     color: 'warning' },
    ...(!isSuperAdmin ? [{ icon: 'ri-building-fill',   label: 'Organization', value: user.client_name || 'N/A', color: 'info' }] : []),
    ...(isBranchUser  ? [{ icon: 'ri-git-branch-fill', label: 'Branch',       value: user.branch_name || 'N/A', color: 'info' }] : []),
    { icon: 'ri-earth-fill',      label: 'Timezone',     value: 'Asia/Kolkata (IST)',                                                          color: 'secondary' },
  ];

  const plan = user.plan;
  const hasPlan = !!(plan && plan.has_plan);

  // Gradient map for colored text-masked icons
  const iconGradient: Record<string, string> = {
    primary:   GRAD_PRIMARY,
    success:   GRAD_SUCCESS,
    warning:   'linear-gradient(135deg, #f7b84b 0%, #ffd58c 100%)',
    info:      GRAD_INFO,
    danger:    GRAD_DANGER,
    secondary: 'linear-gradient(135deg, #6e7891 0%, #a0a9bd 100%)',
  };

  // ── Individual card definitions ───────────────────────────────
  const accountInfoCard = (
    <Card className="h-100 mb-0" style={cardStyle}>
      <CardBody className="d-flex flex-column">
        <SectionHeader
          title="Account Info"
          gradient={GRAD_PRIMARY}
          icon="ri-information-line"
          action={(
            <button
              type="button"
              className="btn btn-sm btn-soft-danger rounded-pill d-inline-flex align-items-center gap-1"
              onClick={logout}
              title="Logout"
            >
              <i className="ri-logout-box-r-line"></i>
              <span className="fw-semibold">Logout</span>
            </button>
          )}
        />
        <style>{`
          .acct-info-row {
            border-radius: 12px;
            transition: background .18s ease, transform .18s ease;
          }
          .acct-info-row:hover {
            background: var(--vz-secondary-bg);
            transform: translateX(2px);
          }
          .acct-info-label {
            font-size: 10.5px;
            font-weight: 700;
            letter-spacing: 0.1em;
            color: var(--vz-secondary-color);
            text-transform: uppercase;
            margin-bottom: 3px;
          }
          .acct-info-value {
            font-size: 14.5px;
            font-weight: 700;
            color: var(--vz-heading-color, var(--vz-body-color));
            line-height: 1.25;
          }
        `}</style>
        <div className="vstack gap-1 flex-grow-1">
          {infoItems.map(item => (
            <div
              key={item.label}
              className="d-flex align-items-center gap-3 px-2 py-2 acct-info-row"
            >
              <span
                className="d-inline-flex align-items-center justify-content-center flex-shrink-0"
                style={{ width: 40, height: 40 }}
              >
                <i
                  className={item.icon}
                  style={{
                    fontSize: 28,
                    lineHeight: 1,
                    background: iconGradient[item.color],
                    WebkitBackgroundClip: 'text',
                    backgroundClip: 'text',
                    WebkitTextFillColor: 'transparent',
                    color: 'transparent',
                  }}
                />
              </span>
              <div className="flex-grow-1 min-w-0">
                <p className="acct-info-label mb-0">{item.label}</p>
                <div className="acct-info-value text-truncate" title={item.value}>{item.value}</div>
              </div>
            </div>
          ))}
        </div>
      </CardBody>
    </Card>
  );

  const subscriptionCard = hasPlan ? (
    <Card className="h-100 mb-0" style={cardStyle}>
      <CardBody className="d-flex flex-column">
        <SectionHeader
          title="Subscription"
          gradient={GRAD_SUCCESS}
          icon="ri-bank-card-line"
          action={(
            <span
              className={`badge rounded-pill border border-${plan!.expired ? 'danger' : 'success'} text-${plan!.expired ? 'danger' : 'success'} text-uppercase fw-semibold fs-10 px-2 py-1 d-inline-flex align-items-center gap-1`}
            >
              <span className={`bg-${plan!.expired ? 'danger' : 'success'} rounded-circle`} style={{ width: 6, height: 6 }} />
              {plan!.expired ? 'Expired' : 'Active'}
            </span>
          )}
        />
        <div
          className="flex-grow-1 d-flex flex-column align-items-center justify-content-center text-center rounded-3 p-3"
          style={{
            background: 'linear-gradient(180deg, rgba(10,179,156,0.08) 0%, rgba(48,213,181,0.03) 100%)',
            border: '1px solid rgba(10,179,156,0.18)',
          }}
        >
          <span
            className="d-inline-flex align-items-center justify-content-center rounded-circle mb-2"
            style={{
              width: 64,
              height: 64,
              background: GRAD_SUCCESS,
              boxShadow: '0 10px 24px rgba(10,179,156,0.35), inset 0 1px 0 rgba(255,255,255,0.22)',
            }}
          >
            <i className="ri-vip-crown-line" style={{ color: '#fff', fontSize: 30 }}></i>
          </span>
          <p className="text-muted fs-11 text-uppercase fw-semibold mb-1" style={{ letterSpacing: '0.06em' }}>Current Plan</p>
          <h5 className="mb-2 fw-bold">{plan!.plan_name || 'Active Plan'}</h5>
          {plan!.expires_at && (() => {
            // Days until expiry — drives the urgency color of the highlight.
            const today = new Date(); today.setHours(0, 0, 0, 0);
            const expiry = new Date(plan!.expires_at + 'T00:00:00');
            const daysLeft = Math.ceil((expiry.getTime() - today.getTime()) / 86400000);
            const fmt = expiry.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });

            const tone = plan!.expired ? 'danger'
              : daysLeft <= 7      ? 'danger'
              : daysLeft <= 30     ? 'warning'
              : 'success';
            const palette: Record<string, { rgb: string; text: string; icon: string }> = {
              danger:  { rgb: '240,101,72', text: '#fff', icon: 'ri-alarm-warning-fill' },
              warning: { rgb: '245,158,11', text: '#fff', icon: 'ri-time-line' },
              success: { rgb: '10,179,156', text: '#fff', icon: 'ri-calendar-check-line' },
            };
            const p = palette[tone];

            const label = plan!.expired
              ? 'Plan expired'
              : daysLeft <= 0
                ? `Expires today · ${fmt}`
                : `Expires in ${daysLeft} day${daysLeft === 1 ? '' : 's'} · ${fmt}`;

            return (
              <>
                {/* Pulse animation keyframe scoped via inline style+class. */}
                <style>{`
                  @keyframes profile-expiry-pulse {
                    0%   { box-shadow: 0 0 0 0 rgba(${p.rgb},0.55), 0 8px 22px rgba(${p.rgb},0.45); }
                    70%  { box-shadow: 0 0 0 12px rgba(${p.rgb},0.00), 0 8px 22px rgba(${p.rgb},0.45); }
                    100% { box-shadow: 0 0 0 0 rgba(${p.rgb},0.00), 0 8px 22px rgba(${p.rgb},0.45); }
                  }
                  .profile-expiry-pill { animation: profile-expiry-pulse 1.8s ease-out infinite; }
                `}</style>
                <span
                  className="profile-expiry-pill d-inline-flex align-items-center gap-2 rounded-pill fw-bold"
                  style={{
                    padding: '8px 18px',
                    fontSize: 13,
                    background: `linear-gradient(135deg, rgb(${p.rgb}), rgba(${p.rgb},0.85))`,
                    color: p.text,
                    letterSpacing: '0.02em',
                    border: 'none',
                    textShadow: '0 1px 2px rgba(0,0,0,0.18)',
                  }}
                >
                  <i className={p.icon} style={{ fontSize: 16 }} />
                  {label}
                </span>
              </>
            );
          })()}
        </div>
      </CardBody>
    </Card>
  ) : null;

  const platformAccessCard = isSuperAdmin ? (
    <Card className="h-100 mb-0" style={cardStyle}>
      <CardBody>
        <SectionHeader title="Platform Access" gradient={GRAD_PRIMARY} icon="ri-shield-star-line" />
        <div
          className="d-flex align-items-center gap-3 p-2 mb-1"
          style={{
            borderRadius: 14,
            background: 'linear-gradient(135deg, rgba(64,81,137,0.08), rgba(102,145,231,0.04))',
            border: '1px solid var(--vz-border-color)',
          }}
        >
          <span
            className="d-inline-flex align-items-center justify-content-center rounded-circle text-white"
            style={{ width: 30, height: 30, background: GRAD_PRIMARY, boxShadow: '0 4px 10px rgba(64,81,137,0.3)' }}
          >
            <i className="ri-shield-keyhole-fill" style={{ fontSize: 14 }}></i>
          </span>
          <div className="flex-grow-1 min-w-0">
            <h6 className="mb-1 text-truncate">Super Administrator</h6>
            <p className="text-muted mb-0 fs-12">Full platform-wide privileges</p>
          </div>
        </div>
        <div className="vstack gap-2 mt-2">
          {[
            { label: 'Clients & Billing',     icon: 'ri-building-4-line' },
            { label: 'Plans & Payments',      icon: 'ri-money-rupee-circle-line' },
            { label: 'Permissions & Roles',   icon: 'ri-shield-check-line' },
            { label: 'Master Data & Reports', icon: 'ri-database-2-line' },
          ].map(item => (
            <div
              key={item.label}
              className="d-flex align-items-center gap-2 px-3 py-2"
              style={{
                borderRadius: 10,
                background: 'var(--vz-secondary-bg)',
                border: '1px solid var(--vz-border-color)',
              }}
            >
              <span
                className="d-inline-flex align-items-center justify-content-center rounded-circle bg-success-subtle text-success flex-shrink-0"
                style={{ width: 24, height: 24 }}
              >
                <i className="ri-check-line" style={{ fontSize: 12 }} />
              </span>
              <i className={`${item.icon} text-muted`} style={{ fontSize: 14 }}></i>
              <span className="fs-13 fw-medium flex-grow-1">{item.label}</span>
            </div>
          ))}
        </div>
      </CardBody>
    </Card>
  ) : null;

  const personalInfoCard = (
    <Card className="pf-wrap h-100 mb-0" style={cardStyle}>
      <CardBody className="d-flex flex-column">
        <SectionHeader title="Personal Information" gradient={GRAD_PRIMARY} icon="ri-user-settings-line" />
        <Form onSubmit={(e) => { e.preventDefault(); handleSaveProfile(); }} className="d-flex flex-column flex-grow-1">
          <div className="d-flex align-items-center gap-3 mb-3">
              {profilePhotoPreview ? (
                <img
                  src={profilePhotoPreview}
                  alt="profile"
                  className="rounded-circle"
                  style={{ width: 64, height: 64, objectFit: 'cover', border: '2px solid var(--vz-border-color)' }}
                />
              ) : (
                <div
                  className="rounded-circle d-inline-flex align-items-center justify-content-center text-muted"
                  style={{ width: 64, height: 64, background: 'var(--vz-secondary-bg)', border: '2px solid var(--vz-border-color)', fontSize: 24 }}
                >
                  <i className="ri-user-line" />
                </div>
              )}
              {/* Label and the rules on the left, the control on the right —
                  the picker used to sit under its own label in the middle of
                  the row, out of line with every other action on the page. */}
              <div className="flex-grow-1 min-w-0">
                <Label className="pf-label mb-1">Profile Photo</Label>
                <small className="text-muted d-block" style={{ fontSize: 11 }}>
                  JPG, PNG, WebP — Max 4MB · you'll be able to crop &amp; zoom after picking
                </small>
              </div>
              <div className="pf-photo-pick ms-auto flex-shrink-0">
                <StagedFileField
                  accept="image/jpeg,image/png,image/webp"
                  staged={profilePhotoFile}
                  stagedName={profilePhotoPickedName}
                  saved={savedProfilePhoto}
                  onPick={file => handleProfilePhotoChange(file)}
                  onClear={() => handleProfilePhotoChange(null)}
                  fontSize={12}
                  /* One button, like the employee profile's photo card: the
                     avatar beside it already shows the current photo, so the
                     file name and a Download of that same image add nothing. */
                  pickOnly
                />
              </div>
            </div>
          <Row className="g-2">
            <Col md={6}>
              <Label className="pf-label">Full Name <span className="text-danger">*</span></Label>
              <Input value={profileName} onChange={e => setProfileName(e.target.value)} placeholder="Your full name" />
            </Col>
            <Col md={6}>
              <Label className="pf-label">
                Email
                <i className="ri-lock-line" style={{ fontSize: 11, opacity: 0.6 }} />
              </Label>
              <Input type="email" defaultValue={user.email} disabled />
            </Col>
            <Col md={6}>
              <Label className="pf-label">Phone</Label>
              <Input value={profilePhone} onChange={e => setProfilePhone(e.target.value)} placeholder="+91 98765 43210" />
            </Col>
            <Col md={6}>
              <Label className="pf-label">Designation</Label>
              <Input value={profileDesignation} onChange={e => setProfileDesignation(e.target.value)} placeholder="e.g., Manager" />
            </Col>
          </Row>
          <div className="d-flex justify-content-end align-items-center mt-auto pt-3 flex-wrap gap-2">
            <button
              type="submit"
              disabled={savingProfile}
              className="btn d-inline-flex align-items-center gap-1 rounded-pill fw-semibold"
              style={{
                padding: '0 20px',
                height: 40,
                fontSize: 12.5,
                background: GRAD_PRIMARY,
                color: '#fff',
                border: 'none',
                boxShadow: '0 6px 18px rgba(64,81,137,0.45), inset 0 1px 0 rgba(255,255,255,0.22)',
                transition: 'all .18s ease',
                opacity: savingProfile ? 0.7 : 1,
                minWidth: 150,
              }}
              onMouseEnter={e => {
                if (savingProfile) return;
                const el = e.currentTarget as HTMLButtonElement;
                el.style.boxShadow = '0 10px 26px rgba(64,81,137,0.60), inset 0 1px 0 rgba(255,255,255,0.30)';
                el.style.transform = 'translateY(-1px)';
              }}
              onMouseLeave={e => {
                const el = e.currentTarget as HTMLButtonElement;
                el.style.boxShadow = '0 6px 18px rgba(64,81,137,0.45), inset 0 1px 0 rgba(255,255,255,0.22)';
                el.style.transform = 'translateY(0)';
              }}
            >
              {savingProfile ? <Spinner size="sm" /> : <i className="ri-save-line" />}
              {savingProfile ? 'Saving…' : 'Save Changes'}
            </button>
          </div>
        </Form>
      </CardBody>
    </Card>
  );

  const changePasswordCard = (
    <Card className="pf-wrap h-100 mb-0" style={cardStyle}>
      <CardBody className="d-flex flex-column">
        <SectionHeader title="Change Password" gradient={GRAD_DANGER} icon="ri-lock-password-line" />
        <div
          className="d-flex align-items-center gap-2 mb-3 px-3 py-2"
          style={{
            background: 'linear-gradient(135deg, rgba(41,156,219,0.08), rgba(95,200,255,0.04))',
            border: '1px solid rgba(41,156,219,0.25)',
            borderRadius: 12,
            color: 'var(--vz-heading-color, var(--vz-body-color))',
            fontSize: 13,
          }}
        >
          <span
            className="d-inline-flex align-items-center justify-content-center rounded-circle flex-shrink-0"
            style={{ width: 26, height: 26, background: GRAD_INFO, boxShadow: '0 2px 6px rgba(41,156,219,0.35)' }}
          >
            <i className="ri-shield-keyhole-line" style={{ color: '#fff', fontSize: 12 }}></i>
          </span>
          <div>Choose a strong password with at least 8 characters, including uppercase, lowercase, and a number.</div>
        </div>
        <Form onSubmit={(e) => { e.preventDefault(); handleChangePassword(); }} className="d-flex flex-column flex-grow-1">
          <Row className="g-2">
            <Col md={12}>
              <Label className="pf-label">Current Password <span className="text-danger">*</span></Label>
              <Input type="password" value={currentPw} onChange={e => setCurrentPw(e.target.value)} placeholder="Enter current password" />
            </Col>
            <Col md={6}>
              <Label className="pf-label">New Password <span className="text-danger">*</span></Label>
              <Input type="password" value={newPw} onChange={e => setNewPw(e.target.value)} placeholder="Minimum 8 characters" />
              {newPw && (
                <div className="mt-2">
                  <div className="d-flex align-items-center gap-2 mb-1">
                    <div
                      style={{
                        flex: 1,
                        height: 6,
                        background: 'var(--vz-secondary-bg)',
                        borderRadius: 999,
                        overflow: 'hidden',
                      }}
                    >
                      <div
                        style={{
                          width: `${(strength.level / 4) * 100}%`,
                          height: '100%',
                          background: strength.barColor,
                          transition: 'width .25s ease, background .25s ease',
                        }}
                      />
                    </div>
                    <span className={`fs-11 fw-bold ${strength.color}`} style={{ minWidth: 44, textAlign: 'right' }}>
                      {strength.text}
                    </span>
                  </div>
                  <ul className="list-unstyled mb-0 mt-2" style={{ fontSize: 11 }}>
                    {[
                      'At least 8 characters',
                      'One uppercase letter',
                      'One lowercase letter',
                      'One number',
                    ].map(rule => {
                      const passed = !validatePassword(newPw).includes(rule);
                      return (
                        <li
                          key={rule}
                          className={`d-inline-flex align-items-center gap-1 me-3 ${passed ? 'text-success fw-semibold' : 'text-muted'}`}
                        >
                          <i className={passed ? 'ri-checkbox-circle-fill' : 'ri-checkbox-blank-circle-line'} style={{ fontSize: 12 }} />
                          {rule}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </Col>
            <Col md={6}>
              <Label className="pf-label">Confirm New Password <span className="text-danger">*</span></Label>
              <Input type="password" value={confirmPw} onChange={e => setConfirmPw(e.target.value)} placeholder="Re-enter password" />
              {confirmPw && (
                <div className="mt-2 d-inline-flex align-items-center gap-1 fs-11 fw-semibold">
                  {newPw === confirmPw ? (
                    <span className="text-success d-inline-flex align-items-center gap-1">
                      <i className="ri-checkbox-circle-fill" style={{ fontSize: 12 }}></i>
                      Passwords match
                    </span>
                  ) : (
                    <span className="text-danger d-inline-flex align-items-center gap-1">
                      <i className="ri-close-circle-fill" style={{ fontSize: 12 }}></i>
                      Passwords do not match
                    </span>
                  )}
                </div>
              )}
            </Col>
          </Row>
          <div className="d-flex justify-content-end align-items-center mt-auto pt-3 flex-wrap gap-2">
            <button
              type="submit"
              disabled={changingPw}
              className="btn d-inline-flex align-items-center gap-1 rounded-pill fw-semibold"
              style={{
                padding: '0 20px',
                height: 40,
                fontSize: 12.5,
                background: GRAD_DANGER,
                color: '#fff',
                border: 'none',
                boxShadow: '0 6px 18px rgba(240,101,72,0.45), inset 0 1px 0 rgba(255,255,255,0.22)',
                transition: 'all .18s ease',
                opacity: changingPw ? 0.7 : 1,
                minWidth: 150,
              }}
              onMouseEnter={e => {
                if (changingPw) return;
                const el = e.currentTarget as HTMLButtonElement;
                el.style.boxShadow = '0 10px 26px rgba(240,101,72,0.60), inset 0 1px 0 rgba(255,255,255,0.30)';
                el.style.transform = 'translateY(-1px)';
              }}
              onMouseLeave={e => {
                const el = e.currentTarget as HTMLButtonElement;
                el.style.boxShadow = '0 6px 18px rgba(240,101,72,0.45), inset 0 1px 0 rgba(255,255,255,0.22)';
                el.style.transform = 'translateY(0)';
              }}
            >
              {changingPw ? <Spinner size="sm" /> : <i className="ri-lock-password-line" />}
              {changingPw ? 'Updating...' : 'Change Password'}
            </button>
          </div>
        </Form>
      </CardBody>
    </Card>
  );

  // ── Pair cards by natural height for visual balance ─────────
  // Super admin: compact pair (Account Info + Personal Info) | tall pair (Platform Access + Change Password)
  // Client/Branch with plan: compact pair (Subscription + Personal Info) | tall pair (Account Info + Change Password)
  // Client/Branch without plan: Account Info + Personal Info, then Change Password full width
  let row1LeftCard: React.ReactNode;
  let row2LeftCard: React.ReactNode;

  if (isSuperAdmin) {
    row1LeftCard = accountInfoCard;
    row2LeftCard = platformAccessCard;
  } else if (hasPlan && !isBranchUser && !isEmployee) {
    // Subscription card is for client_admin (who manages the plan) only.
    // Branch users and employees never see the subscription block — they
    // can't act on it anyway.
    row1LeftCard = subscriptionCard;
    row2LeftCard = accountInfoCard;
  } else {
    row1LeftCard = accountInfoCard;
    row2LeftCard = null;
  }

  // While the /me payload is still loading the user object is null —
  // render the ShimmerProfile placeholder so the page doesn't flash
  // empty cards or a generic spinner before the data shows up.
  if (!user) {
    return <ShimmerProfile />;
  }

  return (
    /* One wrapper, and it is load-bearing. app.css zeroes the gutters on the
       page's OUTERMOST row so content sits flush at the 8px page edge; the
       side effect, documented there as #213, is that two cards sharing that
       row end up touching. This div puts every row one level deeper, so
       Bootstrap's gutters work again and .pf-page below can set them to the
       page's own 8px. The rows carry no spacing utilities now — the rhythm is
       declared once, in CSS, instead of per row in the markup. */
    <div className="pf-page">
      {/* ── Hero banner ── */}
      <Card className="overflow-hidden mb-0 border-0" style={{ borderRadius: 20 }}>
        <div
          className="position-relative overflow-hidden"
          style={{
            background: 'linear-gradient(135deg, #405189 0%, #4a63a8 45%, #6691e7 100%)',
            padding: '34px 28px 24px',
          }}
        >
          <div
            className="position-absolute top-0 start-0 w-100 h-100"
            style={{
              backgroundImage: 'radial-gradient(circle at 20% 20%, rgba(255,255,255,0.15) 0%, transparent 40%), radial-gradient(circle at 85% 80%, rgba(10,179,156,0.22) 0%, transparent 45%)',
              pointerEvents: 'none',
            }}
          />
          {/* QA #20 — the profile is reachable from anywhere (profile menu,
              deep link), so it needs its own way out. */}
          <button
            type="button"
            onClick={goBack}
            className="pf-close d-inline-flex align-items-center justify-content-center"
            aria-label="Close"
            title="Back"
          >
            <i className="ri-close-line" style={{ fontSize: 17 }} />
          </button>

          <Row className="g-4 align-items-center position-relative">
            <Col xs="auto">
              {(() => {
                // Hero avatar prefers a staged-but-unsaved upload, then the
                // saved tenant photo (branch wins over client), and finally
                // falls back to the gradient initials chip for super_admin or
                // tenants without a photo.
                const heroSrc = profilePhotoPreview
                  || user.employee_profile_photo
                  || user.branch_profile_photo
                  || user.client_profile_photo
                  || user.user_profile_photo
                  || null;
                return heroSrc ? (
                  <img
                    src={heroSrc}
                    alt=""
                    className="rounded-circle"
                    style={{
                      width: 96, height: 96, objectFit: 'cover',
                      background: '#fff',
                      padding: 3,
                      border: '3px solid rgba(255,255,255,0.3)',
                      boxShadow: '0 8px 24px rgba(0,0,0,0.28)',
                    }}
                  />
                ) : (
                  <div
                    className="rounded-circle fw-bold d-flex align-items-center justify-content-center"
                    style={{
                      width: 96, height: 96, fontSize: 34,
                      background: 'linear-gradient(135deg,rgba(255,255,255,0.28),rgba(255,255,255,0.08))',
                      color: '#fff',
                      border: '3px solid rgba(255,255,255,0.3)',
                      backdropFilter: 'blur(6px)',
                      boxShadow: '0 8px 24px rgba(0,0,0,0.28)',
                    }}
                  >
                    {user.initials}
                  </div>
                );
              })()}
            </Col>

            <Col className="min-w-0">
              <h3 className="text-white mb-1 fw-semibold">{user.name}</h3>
              <p className="mb-2" style={{ color: 'rgba(255,255,255,0.85)' }}>
                <i className="ri-shield-keyhole-line align-bottom me-1"></i>
                {roleLabels[user.user_type] || user.user_type}
              </p>
              <div className="d-flex gap-3 flex-wrap" style={{ color: 'rgba(255,255,255,0.75)', fontSize: 13 }}>
                {user.email && (
                  <div>
                    <i className="ri-mail-line me-1 fs-16 align-middle" style={{ color: 'rgba(255,255,255,0.9)' }}></i>
                    {user.email}
                  </div>
                )}
                {user.client_name && (
                  <div>
                    <i className="ri-building-line me-1 fs-16 align-middle" style={{ color: 'rgba(255,255,255,0.9)' }}></i>
                    {user.client_name}
                  </div>
                )}
                {user.branch_name && (
                  <div>
                    <i className="ri-git-branch-line me-1 fs-16 align-middle" style={{ color: 'rgba(255,255,255,0.9)' }}></i>
                    {user.branch_name}
                  </div>
                )}
              </div>
            </Col>

            {/* Hero stat pills */}
            <Col xs="12" lg="auto">
              <div className="pf-pills d-flex gap-2 flex-wrap align-items-center justify-content-lg-end">
                <div
                  className="text-center px-3 py-2"
                  style={{
                    background: 'rgba(255,255,255,0.12)',
                    border: '1px solid rgba(255,255,255,0.2)',
                    borderRadius: 14,
                    backdropFilter: 'blur(6px)',
                    minWidth: 130,
                  }}
                >
                  <p className="fs-11 mb-1 text-uppercase fw-semibold" style={{ color: 'rgba(255,255,255,0.75)', letterSpacing: '0.06em' }}>Role</p>
                  <h6 className="text-white mb-0 fw-bold lh-1">{roleShort[user.user_type] || user.user_type}</h6>
                </div>
                {/* Status card removed — the user is literally signed in
                    and viewing their own profile, so "Status: Active"
                    was a tautology that took header space without
                    communicating anything actionable. Inactive accounts
                    can't reach this page anyway (auth middleware blocks
                    sign-in), so the chip never showed any other value. */}
                {/* Plan pill is hidden for branch_user and employee — only
                    super_admin / client_admin (who actually manage the
                    subscription) see plan info on their own profile. */}
                {plan && plan.has_plan && plan.plan_name && !isBranchUser && !isEmployee && (
                  <div
                    className="text-center px-3 py-2 d-flex flex-column justify-content-center"
                    style={{
                      background: 'rgba(255,255,255,0.12)',
                      border: '1px solid rgba(255,255,255,0.2)',
                      borderRadius: 14,
                      backdropFilter: 'blur(6px)',
                      minWidth: 120,
                    }}
                  >
                    <p className="fs-11 mb-1 text-uppercase fw-semibold" style={{ color: 'rgba(255,255,255,0.75)', letterSpacing: '0.06em' }}>Plan</p>
                    <h6 className="text-white mb-0 fw-bold lh-1 d-inline-flex align-items-center justify-content-center gap-1">
                      <i className="ri-vip-crown-line" style={{ fontSize: 14 }} />
                      {plan.plan_name}
                    </h6>
                  </div>
                )}
              </div>
            </Col>
          </Row>
        </div>
      </Card>

      {/* ── Shared form styles (Personal Information + Change Password) ── */}
      <style>{`
        /* ── Fields: the HRMS recipe ────────────────────────────────────────
           .pf-label carried no CSS at all, so the labels rendered as plain
           Bootstrap ones and the inputs as stock .form-control — a different
           field from the one the employee and supplier forms use on the very
           next screen. These are .emp-label / .emp-input from recruitment.css,
           repeated here rather than imported: that sheet is the HR bundle and
           this page is in the admin one. */
        .pf-label {
          display: block;
          font-size: 10.5px; font-weight: 700;
          letter-spacing: 0.06em; text-transform: uppercase;
          color: #5a3fd1;
          margin-bottom: 5px;
        }
        [data-bs-theme="dark"] .pf-label { color: #c4b5fd; }
        .pf-page .form-control,
        .pf-page .form-select {
          background: #fff;
          border: 1px solid #e5e7eb;
          border-radius: 8px;
          padding: 9px 11px;
          font-size: 13px;
          /* The employee form's inputs are bare <input class="emp-input">, so
             they take the browser's normal line-height. These are reactstrap
             <Input>, i.e. .form-control, which forces 1.5 — same padding, a
             taller box. Pinned so both pages render the same field. */
          line-height: 1.2;
          color: #1f2937;
          transition: border-color .15s ease, box-shadow .15s ease;
        }
        .pf-page .form-control::placeholder { color: #9ca3af; }
        .pf-page .form-control:focus,
        .pf-page .form-select:focus {
          outline: none;
          border-color: #10b981;
          box-shadow: 0 0 0 3px rgba(16,185,129,0.15);
        }
        .pf-page .form-control:disabled,
        .pf-page .form-control[readonly] {
          background: #f9fafb; color: #6b7280; cursor: not-allowed;
        }
        [data-bs-theme="dark"] .pf-page .form-control,
        [data-bs-theme="dark"] .pf-page .form-select {
          background: #1c2531;
          border-color: var(--vz-border-color);
          color: var(--vz-body-color);
        }
        [data-bs-theme="dark"] .pf-page .form-control::placeholder { color: var(--vz-secondary-color); }
        /* One button size across the page. They had drifted to three: 13px
           set inline on Save Changes / Change Password / Save Branding, 12px
           via .fs-12 on the Logout and permissions pills, and Bootstrap's own
           14px on the photo picker, which never set a size at all. 12.5px is
           the size the employee profile uses for the same controls. (#215)
           Not !important: the three inline 13px were changed at source, and a
           button that genuinely needs its own size should still be able to
           ask for one. */
        .pf-page .btn { font-size: 12.5px; }
        /* The picker sits at the right end of the photo row. */
        .pf-photo-pick { max-width: 320px; }
        /* Re-upload is a SECONDARY action next to Save Changes, so it is the
           page's primary colour outlined rather than filled — btn-soft-primary
           washed out to a pale tint on the white card and read as disabled. */
        .pf-page .sff-pick-btn {
          background: #fff;
          color: #405189;
          border: 1px solid rgba(64, 81, 137, .35);
          box-shadow: none;
          transition: background .15s ease, border-color .15s ease;
        }
        .pf-page .sff-pick-btn:hover,
        .pf-page .sff-pick-btn:focus-visible {
          background: #f3f6fd;
          border-color: #405189;
          color: #405189;
        }
        [data-bs-theme="dark"] .pf-page .sff-pick-btn {
          background: var(--vz-card-bg);
          color: #9db4ea;
          border-color: rgba(157, 180, 234, .35);
        }

        /* ── One gap on this page: 8px ──────────────────────────────────────
           The page's own edge is 8px (.page-content), so every gap inside it is
           8px too and the whole thing reads on one grid. Before this, the side
           gutters were 8px, the vertical gaps 16px, and the two cards sharing a
           row had NO gap at all — they touched, which is the #213 side effect
           noted in app.css.
           Vertical gutter is pinned to 0 on purpose. Bootstrap spends it as a
           negative margin on the row plus matching padding on the columns, so
           between two sibling rows it cancels to nothing and an explicit margin
           has to fight it. With it at 0, the margin below is the only number in
           play and it means exactly what it says. */
        /* --vz-, not --bs-. The Velzon build renames Bootstrap's gutter
           variables, so a row here reads --vz-gutter-x and ignores the Bootstrap
           name entirely — set the wrong one and the row silently keeps the 1.5rem
           default. Both are set so the rule survives either build. */
        .pf-page > .row {
          --vz-gutter-x: 8px;
          --vz-gutter-y: 0;
          --bs-gutter-x: 8px;
          --bs-gutter-y: 0;
        }
        /* 8px between consecutive VISIBLE blocks. The style tag is skipped on
           BOTH sides, because the page's own style element renders nothing:
           with the adjacent-sibling form it absorbed one gap and then handed
           the block after it a margin, and the paired reset that zeroed the
           element after the style assumed the style came first.
           It does not — the hero banner is the
           first child and the <style> the second — so that reset was zeroing
           ROW 1's margin and the hero sat flush against the cards below it.
           The general-sibling form is order-independent: the first visible block
           has no non-style sibling before it, so it takes no top margin wherever
           the <style> ends up. */
        .pf-page > *:not(style) ~ *:not(style) { margin-top: 8px; }

        /* Sits on the hero gradient, so it is glass rather than a Bootstrap
           button — same treatment as the stat pills below it. */
        .pf-close {
          position: absolute;
          top: 12px;
          /* Lines up with the banner's own 28px gutter, so its right edge sits
             flush with the Role pill below it. */
          right: 28px;
          z-index: 2;
          width: 30px;
          height: 30px;
          color: #fff;
          background: rgba(255, 255, 255, 0.16);
          border: 1px solid rgba(255, 255, 255, 0.28);
          border-radius: 999px;
          backdrop-filter: blur(6px);
          transition: background 0.15s ease, transform 0.15s ease;
        }
        .pf-close:hover  { background: rgba(255, 255, 255, 0.30); }
        .pf-close:active { transform: translateY(1px); }

        /* Clear the close button's column so the Role pill ends before it
           starts, instead of sitting directly underneath. */
        @media (min-width: 992px) {
          .pf-pills { padding-right: 44px; }
        }
        /* Below xl the pairs stack, so the gap that was horizontal becomes
           vertical — same 8px. */
        @media (max-width: 1199.98px) {
          .pf-page > .row > [class*="col"] + [class*="col"] { margin-top: 8px; }
        }

        /* 10.5px, matching .pf-label above — this rule is more specific, so it
           was the one on screen and the two had drifted apart. (#214) */
        .pf-wrap .pf-label {
          font-size: 10.5px;
          font-weight: 600;
          letter-spacing: 0.01em;
          margin-bottom: 5px;
          display: flex;
          align-items: center;
          gap: 5px;
          color: var(--vz-body-color);
        }
        .pf-wrap .form-control {
          font-size: 13px;
          padding: 7px 11px;
          height: 34px;
          border-radius: 6px;
          border: 1px solid var(--vz-border-color);
          background: var(--vz-card-bg);
          transition: border-color .18s ease, box-shadow .18s ease;
        }
        .pf-wrap .form-control:hover:not(:disabled):not([readonly]) {
          border-color: rgba(99,102,241,0.45);
        }
        .pf-wrap .form-control:focus {
          border-color: #6366f1;
          box-shadow: 0 0 0 3px rgba(99,102,241,0.15);
        }
        .pf-wrap .form-control.is-invalid,
        .pf-wrap .form-control.is-invalid:focus {
          border-color: #f06548;
          box-shadow: 0 0 0 3px rgba(240,101,72,0.15);
        }
        .pf-wrap .form-control:disabled,
        .pf-wrap .form-control[readonly] {
          background: var(--vz-secondary-bg);
          color: var(--vz-secondary-color);
          cursor: not-allowed;
        }
      `}</style>

      {/* ── Row 1: compact pair ── */}
      <Row className="align-items-stretch">
        <Col xl={4}>{row1LeftCard}</Col>
        <Col xl={8}>{personalInfoCard}</Col>
      </Row>

      {/* ── Row 2: tall pair (or Change Password full width if no left card) ── */}
      {row2LeftCard ? (
        <Row className="align-items-stretch">
          <Col xl={4}>{row2LeftCard}</Col>
          <Col xl={8}>{changePasswordCard}</Col>
        </Row>
      ) : (
        <Row>
          <Col xs={12}>{changePasswordCard}</Col>
        </Row>
      )}

      {/* ── Branding (tenant users only; employees excluded) ── */}
      {!isSuperAdmin && !isEmployee && (
        <Row>
          <Col xs={12}>
            <Card className="mb-0" style={cardStyle}>
              <CardBody>
                <SectionHeader
                  title={isBranchUser ? 'Branch Branding' : 'Organization Branding'}
                  gradient={GRAD_INFO}
                  icon="ri-palette-line"
                  action={
                    <span className="badge rounded-pill fw-semibold fs-11 px-2 py-1" style={{ background: 'rgba(41,156,219,0.12)', color: '#299cdb' }}>
                      Live preview
                    </span>
                  }
                />
                <p className="text-muted fs-12 mb-3">
                  {isBranchUser
                    ? 'These colors and logo apply to your branch when its users sign in. Leave blank to inherit from the parent client.'
                    : 'Your client-wide brand. Sidebar + topbar background uses Primary; active menu items use Secondary. Branches can override these for their own users.'}
                </p>

                <Row className="g-3 align-items-start">
                  {/* Logo upload */}
                  <Col md={4}>
                    <Label className="fs-12 fw-semibold mb-2">Logo</Label>
                    <div className="d-flex align-items-center gap-3 p-2 rounded-3" style={{ background: 'var(--vz-secondary-bg)', border: '1px dashed var(--vz-border-color)' }}>
                      <div
                        className="d-flex align-items-center justify-content-center flex-shrink-0"
                        style={{ width: 56, height: 56, borderRadius: 10, background: '#fff', border: '1px solid var(--vz-border-color)', overflow: 'hidden' }}
                      >
                        {brandLogoPreview ? (
                          <img src={brandLogoPreview} alt="logo preview" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
                        ) : (
                          <i className="ri-image-line" style={{ fontSize: 22, color: 'var(--vz-secondary-color)' }} />
                        )}
                      </div>
                      <div className="flex-grow-1 min-w-0">
                        <StagedFileField
                          accept="image/jpeg,image/png,image/webp,image/svg+xml"
                          staged={brandLogoFile}
                          saved={savedBrandLogo}
                          onPick={file => handleBrandLogoChange(file)}
                          onClear={() => handleBrandLogoChange(null)}
                          fontSize={12}
                        />
                        <small className="text-muted d-block mt-1" style={{ fontSize: 10.5 }}>
                          PNG, JPG, SVG — max 2MB · recommended 600×200 (horizontal, ~3:1)
                        </small>
                      </div>
                    </div>
                  </Col>

                  {/* Primary color */}
                  <Col md={4}>
                    <Label className="fs-12 fw-semibold mb-2">Primary Color</Label>
                    <div className="d-flex gap-2 align-items-center">
                      <Input type="color" value={brandPrimary} onChange={e => setBrandPrimary(e.target.value)}
                        style={{ width: 44, height: 38, padding: 2, borderRadius: 6, cursor: 'pointer' }} />
                      <Input value={brandPrimary} onChange={e => setBrandPrimary(e.target.value)}
                        style={{ fontFamily: 'monospace', fontSize: 13 }} placeholder="#4F46E5" />
                    </div>
                    <small className="text-muted d-block mt-1" style={{ fontSize: 10.5 }}>Sidebar + topbar background</small>
                  </Col>

                  {/* Secondary color */}
                  <Col md={4}>
                    <Label className="fs-12 fw-semibold mb-2">Secondary Color</Label>
                    <div className="d-flex gap-2 align-items-center">
                      <Input type="color" value={brandSecondary} onChange={e => setBrandSecondary(e.target.value)}
                        style={{ width: 44, height: 38, padding: 2, borderRadius: 6, cursor: 'pointer' }} />
                      <Input value={brandSecondary} onChange={e => setBrandSecondary(e.target.value)}
                        style={{ fontFamily: 'monospace', fontSize: 13 }} placeholder="#10B981" />
                    </div>
                    <small className="text-muted d-block mt-1" style={{ fontSize: 10.5 }}>Active menu accent</small>
                  </Col>
                </Row>

                {/* Live mini-preview — framed inside a labelled container
                    so the brand-coloured bar reads as an intentional
                    preview, not a stray blue rectangle dropped into the
                    section. In dark mode the previous "background:
                    brandPrimary" flat row looked like a random blue
                    glitch; the new wrapper carries a small "LIVE
                    PREVIEW" caption + a theme-aware outline that frames
                    the colour swatch underneath. */}
                <div
                  className="mt-3 rounded-3"
                  style={{
                    border: '1px solid var(--vz-border-color)',
                    background: 'var(--vz-secondary-bg)',
                    padding: 10,
                  }}
                >
                  <div
                    className="d-flex align-items-center gap-2 mb-2"
                    style={{ paddingInline: 4 }}
                  >
                    <i className="ri-eye-line" style={{ color: 'var(--vz-secondary-color)', fontSize: 13 }} />
                    <span style={{
                      fontSize: 10, fontWeight: 800, letterSpacing: '0.08em',
                      textTransform: 'uppercase', color: 'var(--vz-secondary-color)',
                    }}>
                      Live Preview
                    </span>
                  </div>
                  <div
                    className="p-3 rounded-2 d-flex align-items-center gap-3 flex-wrap"
                    style={{
                      background: brandPrimary,
                      // Subtle bright inner ring lifts the swatch off the
                      // secondary-bg container in dark mode so it stops
                      // reading as a flat blue bar bleeding into the card.
                      boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.12), 0 4px 12px rgba(0,0,0,0.18)',
                    }}
                  >
                    <span style={{ fontSize: 11, fontWeight: 700, color: '#fff', opacity: 0.85, letterSpacing: '0.05em', textTransform: 'uppercase' }}>Topbar</span>
                    <span className="px-2 py-1 rounded-2" style={{ background: 'rgba(255,255,255,0.18)', color: '#fff', fontSize: 12, fontWeight: 600 }}>Topbar / Sidebar</span>
                    <span className="px-2 py-1 rounded-2" style={{ background: brandSecondary, color: '#fff', fontSize: 12, fontWeight: 700 }}>Active Menu</span>
                  </div>
                </div>

                <div className="d-flex justify-content-end mt-3">
                  <button type="button" onClick={handleSaveBranding} disabled={savingBrand}
                    className="btn btn-primary d-inline-flex align-items-center gap-2"
                    style={{ background: GRAD_INFO, border: 'none', borderRadius: 10, padding: '0 18px', height: 40, fontWeight: 600, fontSize: 12.5, boxShadow: '0 4px 12px rgba(41,156,219,0.28)' }}>
                    {savingBrand ? <><Spinner size="sm" /> Saving…</> : <><i className="ri-save-line" /> Save Branding</>}
                  </button>
                </div>
              </CardBody>
            </Card>
          </Col>
        </Row>
      )}

      {/* ── Row 3: Permissions (full width) ── */}
      {!isSuperAdmin && user.permissions && Object.keys(user.permissions).length > 0 && (
        <Row>
          <Col xs={12}>
            <Card className="mb-0" style={cardStyle}>
              <CardBody>
                <SectionHeader
                  title="Your Permissions"
                  gradient={GRAD_PURPLE}
                  icon="ri-shield-check-line"
                  action={(() => {
                    const totalModules = Object.keys(user.permissions).length;
                    return (
                      <div className="d-inline-flex align-items-center gap-2">
                        <span className="badge rounded-pill fw-semibold fs-11 px-2 py-1" style={{ background: 'rgba(106,90,205,0.12)', color: '#6a5acd' }}>
                          {totalModules} {totalModules === 1 ? 'module' : 'modules'}
                        </span>
                        {totalModules > 5 && (
                          <button
                            type="button"
                            onClick={() => setShowAllPerms(v => !v)}
                            className="btn btn-sm rounded-pill d-inline-flex align-items-center gap-1 fw-semibold"
                            style={{
                              background: showAllPerms ? 'rgba(106,90,205,0.12)' : 'linear-gradient(135deg, #6a5acd 0%, #a78bfa 100%)',
                              color: showAllPerms ? '#6a5acd' : '#fff',
                              border: 'none',
                              padding: '4px 12px',
                              boxShadow: showAllPerms ? 'none' : '0 4px 10px rgba(106,90,205,0.28)',
                            }}
                          >
                            <i className={showAllPerms ? 'ri-arrow-up-s-line' : 'ri-arrow-down-s-line'}></i>
                            {showAllPerms ? 'View Less' : 'View More'}
                          </button>
                        )}
                      </div>
                    );
                  })()}
                />
                <p className="text-muted fs-12 mb-3">Modules you have access to and the actions you can perform.</p>
                <style>{`
                  .perm-grid {
                    display: grid;
                    gap: 8px;
                    grid-template-columns: repeat(1, minmax(0, 1fr));
                  }
                  @media (min-width: 576px)  { .perm-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
                  @media (min-width: 992px)  { .perm-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
                  @media (min-width: 1200px) { .perm-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
                  @media (min-width: 1400px) { .perm-grid { grid-template-columns: repeat(5, minmax(0, 1fr)); } }
                `}</style>
                <div className="perm-grid">
                  {(showAllPerms
                    ? Object.entries(user.permissions as Record<string, Record<string, boolean>>)
                    : Object.entries(user.permissions as Record<string, Record<string, boolean>>).slice(0, 5)
                  ).map(([slug, perms]) => {
                    const entries = Object.entries(perms);
                    const enabled = entries.filter(([, v]) => v).length;
                    const total = entries.length;
                    const allOn = enabled === total && total > 0;
                    const someOn = enabled > 0 && enabled < total;
                    const avatarBg = allOn ? GRAD_SUCCESS : someOn ? GRAD_PURPLE : 'var(--vz-secondary-bg)';
                    const avatarColor = (allOn || someOn) ? '#fff' : 'var(--vz-secondary-color)';
                    const tileBorder = allOn ? '1px solid rgba(10,179,156,0.25)' : someOn ? '1px solid rgba(106,90,205,0.2)' : '1px solid var(--vz-border-color)';

                    const permMeta: Record<string, { icon: string; label: string; color: string }> = {
                      can_view:    { icon: 'ri-eye-line',          label: 'View',    color: 'success' },
                      can_add:     { icon: 'ri-add-line',          label: 'Add',     color: 'primary' },
                      can_edit:    { icon: 'ri-pencil-line',       label: 'Edit',    color: 'warning' },
                      can_delete:  { icon: 'ri-delete-bin-line',   label: 'Delete',  color: 'danger'  },
                      can_export:  { icon: 'ri-download-2-line',   label: 'Export',  color: 'info'    },
                      can_import:  { icon: 'ri-upload-2-line',     label: 'Import',  color: 'info'    },
                      can_approve: { icon: 'ri-check-double-line', label: 'Approve', color: 'success' },
                    };

                    return (
                      <div
                        key={slug}
                        className="p-3"
                        style={{
                          borderRadius: 14,
                          background: 'var(--vz-secondary-bg)',
                          border: tileBorder,
                        }}
                      >
                        <div className="d-flex align-items-center gap-2 mb-3">
                          <span
                            className="d-inline-flex align-items-center justify-content-center rounded-2 fw-bold flex-shrink-0"
                            style={{ width: 36, height: 36, background: avatarBg, color: avatarColor, fontSize: 14, boxShadow: (allOn || someOn) ? '0 3px 8px rgba(0,0,0,0.12)' : 'none' }}
                          >
                            {slug.charAt(0).toUpperCase()}
                          </span>
                          <div className="flex-grow-1 min-w-0">
                            <div className="fs-13 fw-bold text-capitalize text-truncate">{slug.replace(/-/g, ' ')}</div>
                            <div className="fs-11 d-inline-flex align-items-center gap-1">
                              <span className={allOn ? 'text-success fw-semibold' : someOn ? 'fw-semibold' : 'text-muted'} style={someOn ? { color: '#6a5acd' } : undefined}>
                                {enabled}
                              </span>
                              <span className="text-muted">of {total} enabled</span>
                            </div>
                          </div>
                        </div>
                        <div className="d-flex flex-wrap gap-1">
                          {entries.map(([key, val]) => {
                            const meta = permMeta[key];
                            if (!meta) return null;
                            const tint =
                              meta.color === 'primary' ? 'rgba(64,81,137,0.12)'  :
                              meta.color === 'danger'  ? 'rgba(240,101,72,0.12)' :
                              meta.color === 'success' ? 'rgba(10,179,156,0.12)' :
                              meta.color === 'info'    ? 'rgba(41,156,219,0.12)' :
                              meta.color === 'warning' ? 'rgba(247,184,75,0.14)' :
                              'var(--vz-secondary-bg)';
                            const borderCol =
                              meta.color === 'primary' ? 'rgba(64,81,137,0.35)'  :
                              meta.color === 'danger'  ? 'rgba(240,101,72,0.35)' :
                              meta.color === 'success' ? 'rgba(10,179,156,0.35)' :
                              meta.color === 'info'    ? 'rgba(41,156,219,0.35)' :
                              meta.color === 'warning' ? 'rgba(247,184,75,0.40)' :
                              'var(--vz-border-color)';
                            const enabledStyle: React.CSSProperties = {
                              width: 30, height: 30, borderRadius: 8,
                              background: tint,
                              border: `1px solid ${borderCol}`,
                              color: `var(--vz-${meta.color})`,
                              transition: 'all .15s ease',
                            };
                            const disabledStyle: React.CSSProperties = {
                              width: 30, height: 30, borderRadius: 8,
                              background: 'var(--vz-secondary-bg)',
                              border: '1px dashed var(--vz-border-color)',
                              color: 'var(--vz-secondary-color)',
                              opacity: 0.55,
                              transition: 'all .15s ease',
                            };
                            return (
                              <span
                                key={key}
                                data-tooltip={`${meta.label} ${val ? 'enabled' : 'disabled'}`}
                                aria-label={`${meta.label} ${val ? 'enabled' : 'disabled'}`}
                                className="d-inline-flex align-items-center justify-content-center position-relative"
                                style={val ? enabledStyle : disabledStyle}
                              >
                                <i className={meta.icon} style={{ fontSize: 14 }}></i>
                                {!val && (
                                  <span
                                    aria-hidden="true"
                                    className="position-absolute top-0 end-0 d-inline-flex align-items-center justify-content-center rounded-circle"
                                    style={{
                                      width: 11, height: 11,
                                      transform: 'translate(30%, -30%)',
                                      background: 'var(--vz-card-bg)',
                                      border: '1px solid var(--vz-border-color)',
                                      color: 'var(--vz-secondary-color)',
                                      fontSize: 9,
                                      lineHeight: 1,
                                    }}
                                  >
                                    <i className="ri-close-line" />
                                  </span>
                                )}
                              </span>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </CardBody>
            </Card>
          </Col>
        </Row>
      )}

      {/* WhatsApp/Instagram-style square crop dialog for the profile photo.
          Confirming produces a 512×512 JPEG that gets staged as the pending
          upload — Save Changes posts it via the existing handleSaveProfile. */}
      <ImageCropperModal
        open={cropOpen}
        src={cropSrc}
        aspect={1}
        cropShape="round"
        outputSize={512}
        title="Adjust profile photo"
        onCancel={() => { setCropOpen(false); setCropSrc(null); }}
        onConfirm={handleCropConfirm}
      />
    </div>
  );
}
