import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  Card, CardBody, CardHeader, Col, Row, Input, Label,
  Spinner, Form, FormFeedback,
} from 'reactstrap';
import api from '../../api';
import { useToast } from '../../contexts/ToastContext';
import { useConfirm } from '../../contexts/ConfirmContext';
import { useTheme } from '../../contexts/ThemeContext';
import { MasterSelect, MasterFormStyles } from '../master/masterFormKit';
import type { FieldDef } from '../master/masterConfigs';
import InlineSublist from '../../components/ui/InlineSublist';
import { MasterDatePicker } from '../../components/ui/MasterDatePicker';
import { MasterTimePicker } from '../../components/ui/MasterTimePicker';
import { validatePhone } from '../../utils/validatePhone';
import StagedFileField, { storedFileName, type SavedUpload } from '../../components/ui/StagedFileField';
import { Shimmer } from '../../components/ui/Shimmer';
import DeleteConfirmModal from '../../components/ui/DeleteConfirmModal';
import { readBranchFormBundle, writeBranchFormBundle, takeBranchEdit } from './branchFormBundleCache';

interface Props {
  onBack: () => void;
  editId?: number;
}

const empty = {
  name: '', code: '', email: '', phone: '', website: '',
  contact_person: '', branch_type: '', industry: '', description: '',
  sandwich_policy: 'no',
  lop_basis: 'basic',
  lop_divisor: 'calendar',
  late_mark_enabled: 'yes',
  late_mark_count: '3',
  late_mark_deduction: 'half_day',
  late_mark_consecutive: 'any',
  gst_number: '', pan_number: '', registration_number: '',
  gst_state_code: '', cin: '', iec: '',
  drug_license: '', pcpndt_no: '', aeo_code: '',
  one_star_file_no: '', one_star_udin_no: '',
  address: '', city: '', district: '', taluka: '', pincode: '',
  state: '', country: '',
  max_users: '0',
  established_at: '', status: 'active', notes: '',
  primary_color: '#4F46E5', secondary_color: '#10B981',
  user_name: '', user_email: '', user_phone: '',
  user_designation: '', user_password: '', user_password_confirmation: '',
  user_status: 'active',
};

type FormState = typeof empty;

const BRANCH_BANK_FIELD: FieldDef = {
  n: 'bank_accounts', l: 'Bank Accounts', t: 'sublist',
  subSingular: 'Bank Detail',
  subDesc: 'Bank accounts used for payroll, collections & expense tracking',
  subCardTitleField: 'bank_name',
  subCardSubtitleField: 'branch_name',
  subCardLines: ['account_number', 'ifsc_code', 'account_type'],
  subPrimaryFlagField: 'is_primary',
  subFields: [
    { n: 'bank_name', l: 'Bank Name', t: 'text', r: true, p: 'e.g. HDFC Bank',
      pattern: "^[A-Za-z][A-Za-z .&'()\\-]*$", patternMessage: 'Bank Name may only contain letters, spaces and . & \' ( ) -' },
    { n: 'branch_name', l: 'Branch Name', t: 'text', r: true, p: 'e.g. HINJAWADI branch',
      pattern: "^[A-Za-z][A-Za-z .&'()\\-]*$", patternMessage: 'Branch Name may only contain letters, spaces and . & \' ( ) -' },
    { n: 'account_number', l: 'Account Number', t: 'text', r: true, p: 'Full account number',
      pattern: '^[0-9]{9,18}$', patternMessage: 'Account Number must be 9 to 18 digits (numbers only).' },
    { n: 'ifsc_code', l: 'IFSC Code', t: 'text', r: true, p: 'e.g. HDFC0000001',
      pattern: '^[A-Za-z]{4}0[A-Za-z0-9]{6}$', patternMessage: 'Enter a valid 11-character IFSC code, e.g. HDFC0000001.' },
    { n: 'account_type', l: 'Account Type', t: 'select', opts: ['Current', 'Savings'] },
    { n: 'is_primary', l: 'Primary Account', t: 'select', opts: [{ value: 'No', label: 'No' }, { value: 'Yes', label: 'Yes' }] },
  ],
};

const FIELD_LABELS: Record<string, string> = {
  name: 'Branch Name',
  sandwich_policy: 'Sandwich Leave Policy',
  email: 'Branch Email',
  contact_person: 'Contact Person',
  phone: 'Branch Phone',
  website: 'Website',
  pincode: 'Pincode',
  gst_number: 'GST Number',
  pan_number: 'PAN Number',
  registration_number: 'Registration Number',
  gst_state_code: 'GST State Code',
  cin: 'CIN',
  iec: 'IEC',
  drug_license: 'Drug License',
  pcpndt_no: 'PCPNDT No',
  aeo_code: 'AEO Code',
  one_star_file_no: 'One Star File No',
  one_star_udin_no: 'One Star UDIN No',
  max_users: 'Max Users',
  user_name: 'User Full Name',
  user_email: 'User Email',
  user_phone: 'User Phone',
  user_password: 'Password',
  user_password_confirmation: 'Confirm Password',
};

const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;

function validateWebsite(raw: string): string {
  const v = raw.trim();
  if (/\s/.test(v)) return 'Website cannot contain spaces';
  if (v.length > 500) return 'Website is too long (max 500 characters)';

  const stripped = v.replace(/^https?:\/\//i, '');
  if (/^(ftp|file|javascript|mailto):/i.test(v)) {
    return 'Website must start with http:// or https://';
  }

  const re = /^(www\.)?([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(\/[^\s]*)?$/i;
  if (!re.test(stripped)) {
    return 'Enter a valid website like www.example.com or https://example.com';
  }
  return '';
}

const PW_RULES = [
  'At least 8 characters',
  'One uppercase letter',
  'One lowercase letter',
  'One number',
] as const;

const CLEARABLE_USER_FIELDS = ['user_phone', 'user_designation'] as const;

function validatePasswordRules(password: string): string[] {
  const errors: string[] = [];
  if (password.length < 8) errors.push('At least 8 characters');
  if (!/[A-Z]/.test(password)) errors.push('One uppercase letter');
  if (!/[a-z]/.test(password)) errors.push('One lowercase letter');
  if (!/[0-9]/.test(password)) errors.push('One number');
  return errors;
}

function computePasswordStrength(pw: string) {
  if (!pw) return { level: 0, text: '', color: '', barColor: '' };
  const errors = validatePasswordRules(pw);
  const level = 4 - errors.length;
  const levels = ['', 'Weak', 'Fair', 'Good', 'Strong'];
  const barColors = ['', '#ef4444', '#f97316', '#eab308', '#10b981'];
  const textColors = ['', 'text-danger', 'text-warning', 'text-warning', 'text-success'];
  return { level, text: levels[level], color: textColors[level], barColor: barColors[level] };
}

function validateBranchForm(form: FormState, isEdit: boolean, stateGstCode?: string): Record<string, string> {
  const e: Record<string, string> = {};

  if (!form.name?.trim()) {
    e.name = 'Branch name is required';
  } else if (form.name.trim().length < 2) {
    e.name = 'Branch name must be at least 2 characters';
  } else if (form.name.trim().length > 100) {
    e.name = 'Branch name cannot exceed 100 characters';
  }

  if (form.sandwich_policy !== 'yes' && form.sandwich_policy !== 'no') {
    e.sandwich_policy = 'Choose whether this branch follows the sandwich leave policy';
  }

  if (!form.email?.trim()) {
    e.email = 'Branch email is required';
  } else if (form.email) {
    if (!EMAIL_RE.test(form.email.trim())) {
      e.email = 'Enter a valid email like: branch@company.com (a domain ending such as .com is required)';
    } else if (form.email.length > 100) {
      e.email = 'Email is too long (max 100 characters)';
    }
  }

  if (form.contact_person?.trim()) {
    const cp = form.contact_person.trim();
    if (cp.length < 2) {
      e.contact_person = 'Contact person must be at least 2 characters';
    } else if (cp.length > 255) {
      e.contact_person = 'Contact person cannot exceed 255 characters';
    }
  }

  if (!form.phone?.trim()) {
    e.phone = 'Branch phone is required';
  } else if (!/^[+\d\s\-()]+$/.test(form.phone)) {
    e.phone = 'Phone may only contain digits, spaces, +, -, ( and )';
  } else {
    const digits = form.phone.replace(/\D/g, '');
    if (digits.length < 7 || digits.length > 13) {
      e.phone = `Phone must be 7–13 digits (you entered ${digits.length})`;
    }
  }

  if (form.website) {
    const err = validateWebsite(form.website);
    if (err) e.website = err;
  }

  if (form.pincode) {
    if (!/^\d{6}$/.test(form.pincode)) {
      e.pincode = `Pincode must be exactly 6 digits (you entered ${form.pincode.length})`;
    } else if (/^0/.test(form.pincode)) {
      e.pincode = 'Pincode cannot start with 0';
    }
  }

  if (!form.gst_number?.trim())          e.gst_number = 'GST Number is required';
  if (!form.pan_number?.trim())          e.pan_number = 'PAN Number is required';
  if (!form.registration_number?.trim()) e.registration_number = 'Registration Number is required';
  if (!form.gst_state_code?.trim())      e.gst_state_code = 'GST State Code is required';
  if (!form.cin?.trim())                 e.cin = 'CIN is required';
  if (!form.iec?.trim())                 e.iec = 'IEC is required';

  if (form.country === 'India') {
    if (form.gst_number) {
      if (form.gst_number.length !== 15) {
        e.gst_number = `GSTIN must be exactly 15 characters (you entered ${form.gst_number.length})`;
      } else if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/.test(form.gst_number)) {
        e.gst_number = 'Invalid GSTIN format. Example: 27AADCI6120M1ZH';
      }
    }
    if (form.pan_number) {
      if (form.pan_number.length !== 10) {
        e.pan_number = `PAN must be exactly 10 characters (you entered ${form.pan_number.length})`;
      } else if (!/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(form.pan_number)) {
        e.pan_number = 'Invalid PAN format. Example: AADCI6120M (5 letters + 4 digits + 1 letter)';
      }
    }

    if (form.gst_number && form.pan_number && !e.gst_number && !e.pan_number) {
      const embeddedPan = form.gst_number.slice(2, 12);
      if (embeddedPan !== form.pan_number.trim()) {
        e.pan_number = `PAN inside the GSTIN is ${embeddedPan} — a GSTIN's characters 3-12 are the PAN of the same entity, so these must match`;
      }
    }

    if (form.gst_number && !e.gst_number && stateGstCode
        && form.gst_number.slice(0, 2) !== stateGstCode) {
      e.gst_number = `This GSTIN is registered in state code ${form.gst_number.slice(0, 2)}, but the address state is ${form.state} (${stateGstCode})`;
    }

    if (form.gst_state_code && !/^\d{2}$/.test(form.gst_state_code.trim())) {
      e.gst_state_code = 'GST State Code must be exactly 2 digits. Example: 27 for Maharashtra';
    } else if (
      form.gst_state_code && form.gst_number && !e.gst_number
      && form.gst_state_code.trim() !== form.gst_number.slice(0, 2)
    ) {
      e.gst_state_code = `GST State Code must match the first two digits of the GSTIN (${form.gst_number.slice(0, 2)})`;
    } else if (
      form.gst_state_code && stateGstCode && form.gst_state_code.trim() !== stateGstCode
    ) {
      e.gst_state_code = `GST State Code for ${form.state} is ${stateGstCode}, not ${form.gst_state_code.trim()}`;
    }
  }

  if (form.max_users) {
    const n = parseInt(form.max_users);
    if (isNaN(n)) {
      e.max_users = 'Max users must be a number';
    } else if (n < 0) {
      e.max_users = 'Max users cannot be negative';
    } else if (n > 10000) {
      e.max_users = 'Max users seems too high (limit 10,000)';
    }
  }

  if (form.user_email?.trim()) {
    if (!EMAIL_RE.test(form.user_email.trim())) {
      e.user_email = 'Enter a valid email like: admin@company.com (a domain ending such as .com is required)';
    }
  } else {
    e.user_email = 'Admin email is required';
  }

  const NAME_RE = /^[A-Za-z ]+$/;
  if (!form.user_name?.trim()) {
    e.user_name = 'Admin user name is required';
  } else if (!NAME_RE.test(form.user_name.trim())) {
    e.user_name = 'Full name may contain letters and spaces only';
  } else if (form.user_name.trim().length < 2) {
    e.user_name = 'Admin name must be at least 2 characters';
  } else if (form.user_name.trim().length > 100) {
    e.user_name = 'Admin name cannot exceed 100 characters';
  }

  if (!isEdit) {
    if (!form.user_password) {
      e.user_password = 'Password is required';
    } else if (form.user_password.length > 64) {
      e.user_password = 'Password cannot exceed 64 characters';
    } else {
      const errs = validatePasswordRules(form.user_password);
      if (errs.length) e.user_password = errs.join(', ');
    }
  } else if (form.user_password) {
    const errs = validatePasswordRules(form.user_password);
    if (errs.length) e.user_password = errs.join(', ');
  }

  if (form.user_phone) {
    const err = validatePhone(form.user_phone, form.country || 'India', 'Admin phone');
    if (err) e.user_phone = err;
  }

  if (form.user_password && form.user_password !== form.user_password_confirmation) {
    e.user_password_confirmation = 'Passwords do not match';
  }

  return e;
}

const SECTION_STYLE: Record<string, { gradTint: string; border: string; iconGrad: string; pillBg: string; pillText: string; pillBorder: string; iconShadow: string }> = {
  A: { gradTint: 'linear-gradient(135deg, rgba(99,102,241,0.10), rgba(99,102,241,0.02))', border: 'rgba(99,102,241,0.20)',  iconGrad: 'linear-gradient(135deg, #6366f1, #8b5cf6)', pillBg: 'rgba(99,102,241,0.15)', pillText: '#6366f1', pillBorder: 'rgba(99,102,241,0.30)', iconShadow: '0 4px 12px rgba(99,102,241,0.40), inset 0 1px 0 rgba(255,255,255,0.22)' },
  B: { gradTint: 'linear-gradient(135deg, rgba(14,165,233,0.10), rgba(14,165,233,0.02))', border: 'rgba(14,165,233,0.20)',  iconGrad: 'linear-gradient(135deg, #0ea5e9, #38bdf8)', pillBg: 'rgba(14,165,233,0.15)', pillText: '#0ea5e9', pillBorder: 'rgba(14,165,233,0.30)', iconShadow: '0 4px 12px rgba(14,165,233,0.40), inset 0 1px 0 rgba(255,255,255,0.22)' },
  C: { gradTint: 'linear-gradient(135deg, rgba(245,158,11,0.10), rgba(245,158,11,0.02))', border: 'rgba(245,158,11,0.22)',  iconGrad: 'linear-gradient(135deg, #f59e0b, #f7b84b)', pillBg: 'rgba(245,158,11,0.15)', pillText: '#d97a08', pillBorder: 'rgba(245,158,11,0.30)', iconShadow: '0 4px 12px rgba(245,158,11,0.40), inset 0 1px 0 rgba(255,255,255,0.22)' },
  D: { gradTint: 'linear-gradient(135deg, rgba(16,185,129,0.10), rgba(16,185,129,0.02))', border: 'rgba(16,185,129,0.20)',  iconGrad: 'linear-gradient(135deg, #10b981, #14c9b1)', pillBg: 'rgba(16,185,129,0.15)', pillText: '#10b981', pillBorder: 'rgba(16,185,129,0.30)', iconShadow: '0 4px 12px rgba(16,185,129,0.40), inset 0 1px 0 rgba(255,255,255,0.22)' },
  E: { gradTint: 'linear-gradient(135deg, rgba(139,92,246,0.10), rgba(139,92,246,0.02))', border: 'rgba(139,92,246,0.20)',  iconGrad: 'linear-gradient(135deg, #8b5cf6, #a78bfa)', pillBg: 'rgba(139,92,246,0.15)', pillText: '#8b5cf6', pillBorder: 'rgba(139,92,246,0.30)', iconShadow: '0 4px 12px rgba(139,92,246,0.40), inset 0 1px 0 rgba(255,255,255,0.22)' },
  F: { gradTint: 'linear-gradient(135deg, rgba(100,116,139,0.10), rgba(100,116,139,0.02))', border: 'rgba(100,116,139,0.20)', iconGrad: 'linear-gradient(135deg, #64748b, #94a3b8)', pillBg: 'rgba(100,116,139,0.15)', pillText: '#475569', pillBorder: 'rgba(100,116,139,0.30)', iconShadow: '0 4px 12px rgba(100,116,139,0.40), inset 0 1px 0 rgba(255,255,255,0.22)' },
};

const css = {
  label: {
    fontSize: '11.5px', fontWeight: 600, letterSpacing: '0.01em',
    marginBottom: '5px', display: 'flex', alignItems: 'center', gap: '5px',
    color: 'var(--vz-body-color)',
  } as React.CSSProperties,
  input: {
    fontSize: '13px', padding: '7px 11px', height: '38px',
    borderRadius: '10px',
  } as React.CSSProperties,
  textarea: {
    fontSize: '13px', padding: '8px 11px', borderRadius: '10px',
  } as React.CSSProperties,
  ddToggle: {
    fontSize: '13px', height: '38px', padding: '0 11px',
    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
    width: '100%', textAlign: 'left' as const, background: 'var(--vz-card-bg)',
    borderRadius: '10px',
  } as React.CSSProperties,
  ddMenu: {
    fontSize: '13px', minWidth: '100%', padding: '5px 0',
    boxShadow: '0 8px 22px rgba(0,0,0,0.12)', borderRadius: '8px',
    border: '1px solid var(--vz-border-color)',
  } as React.CSSProperties,
  ddItem: {
    fontSize: '12.5px', padding: '6px 12px', cursor: 'pointer',
  } as React.CSSProperties,
  alert: {
    fontSize: '12px', padding: '8px 12px', marginBottom: '12px',
    display: 'flex', alignItems: 'center', gap: '8px', borderRadius: '8px',
  } as React.CSSProperties,
  cardBody: { padding: '16px 18px' } as React.CSSProperties,
  formFeedback: { fontSize: '10.5px', marginTop: '3px' } as React.CSSProperties,
  small: {
    fontSize: '10.5px', color: 'var(--vz-secondary-color)', marginTop: '3px', display: 'block',
  } as React.CSSProperties,
};

export default function BranchForm({ onBack, editId }: Props) {
  const isEdit = !!editId;
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const [form, setForm] = useState<FormState>(empty);
  const toast = useToast();
  const confirm = useConfirm();
  const [saving, setSaving] = useState(false);
  const [loadingData, setLoadingData] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showPasswordConfirm, setShowPasswordConfirm] = useState(false);
  const [showInactiveConfirm, setShowInactiveConfirm] = useState(false);
  const [originalUserPassword, setOriginalUserPassword] = useState('');
  const [serverErrors, setServerErrors] = useState<Record<string, string[]>>({});
  const [validationErrors, setValidationErrors] = useState<Record<string, string>>({});
  const touchedRef = useRef<Record<string, boolean>>({});

  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  const [savedLogo, setSavedLogo] = useState<SavedUpload>(null);
  const [savedProfilePhoto, setSavedProfilePhoto] = useState<SavedUpload>(null);
  const [savedSignature, setSavedSignature] = useState<SavedUpload>(null);
  type Shift = { name: string; start: string; end: string };
  const blankShift = (): Shift => ({ name: '', start: '', end: '' });
  const isOvernightShift = (s: Shift) => !!s.start && !!s.end && s.end <= s.start;
  const [shifts, setShifts] = useState<Shift[]>([blankShift()]);
  type ShiftErr = { name?: boolean; start?: boolean; end?: boolean };
  const [shiftErrors, setShiftErrors] = useState<Record<number, ShiftErr>>({});
  const [lateMarkError, setLateMarkError] = useState('');
  const [shiftUsage, setShiftUsage] = useState<Record<string, number>>({});
  const usageFor = (name: string) => {
    const key = (name || '').trim().toLowerCase();
    if (!key) return 0;
    const hit = Object.entries(shiftUsage).find(([n]) => n.trim().toLowerCase() === key);
    return hit ? hit[1] : 0;
  };
  const addShift    = () => setShifts(s => [...s, blankShift()]);
  const dropShiftRow = (i: number) => setShifts(s => {
    const next = s.filter((_, j) => j !== i);
    return next.length ? next : [blankShift()];
  });
  const removeShift = async (i: number) => {
    const sh = shifts[i];
    const named = sh?.name.trim();

    const used = usageFor(named || '');
    if (used > 0) {
      await confirm({
        title: 'Shift is in use',
        message: `"${named}" is assigned to ${used} employee${used === 1 ? '' : 's'} in this branch. Move them to another shift before removing it.`,
        tone: 'danger',
        confirmLabel: 'OK',
        cancelLabel: '',
      });
      return;
    }

    const ok = await confirm({
      title: 'Remove shift?',
      message: named
        ? `Remove the "${named}" shift? Employees can no longer be assigned to it.`
        : 'Remove this shift row?',
      tone: 'danger',
      confirmLabel: 'Remove',
      cancelLabel: 'Cancel',
    });
    if (!ok) return;
    dropShiftRow(i);
  };
  const updateShift = (i: number, key: keyof Shift, val: string) => {
    setShifts(s => s.map((row, j) => j === i ? { ...row, [key]: val } : row));
    if (val) setShiftErrors(e => {
      if (!e[i]?.[key]) return e;
      const next = { ...e, [i]: { ...e[i], [key]: false } };
      return next;
    });
  };
  const validateShifts = (): Record<number, ShiftErr> => {
    const errs: Record<number, ShiftErr> = {};
    shifts.forEach((s, i) => {
      const touched = !!(s.name.trim() || s.start || s.end);
      if (!touched) return;
      const e: ShiftErr = {};
      if (!s.name.trim()) e.name = true;
      if (!s.start)       e.start = true;
      if (!s.end)         e.end = true;
      if (e.name || e.start || e.end) errs[i] = e;
    });
    if (!shifts.some(s => s.name.trim() && s.start && s.end)) {
      const first = shifts[0];
      errs[0] = {
        name:  !first?.name.trim(),
        start: !first?.start,
        end:   !first?.end,
      };
    }
    return errs;
  };
  const [bankAccounts, setBankAccounts] = useState<any[]>([]);
  const [bankError, setBankError] = useState('');
  const [profilePhotoFile, setProfilePhotoFile] = useState<File | null>(null);
  const [profilePhotoPreview, setProfilePhotoPreview] = useState<string | null>(null);
  const [signatureFile, setSignatureFile] = useState<File | null>(null);
  const [signaturePreview, setSignaturePreview] = useState<string | null>(null);

  const handleLogoChange = (file: File | null, inputEl?: HTMLInputElement) => {
    if (file) {
      const okTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/svg+xml'];
      if (!okTypes.includes(file.type)) {
        toast.error('Invalid logo', 'Logo must be PNG, JPG, WebP or SVG.');
        if (inputEl) inputEl.value = '';
        return;
      }
      if (file.size > 2 * 1024 * 1024) {
        toast.error('Logo too large', 'Logo must be 2MB or smaller.');
        if (inputEl) inputEl.value = '';
        return;
      }
    }
    setLogoFile(file);
    if (file) {
      const r = new FileReader();
      r.onload = ev => setLogoPreview(ev.target?.result as string);
      r.readAsDataURL(file);
    } else {
      setLogoPreview(savedLogo?.url || null);
    }
  };

  const handleProfilePhotoChange = (file: File | null, inputEl?: HTMLInputElement) => {
    if (file) {
      const okTypes = ['image/jpeg', 'image/png'];
      if (!okTypes.includes(file.type)) {
        toast.error('Invalid photo', 'Profile photo must be JPG or PNG.');
        if (inputEl) inputEl.value = '';
        return;
      }
      if (file.size > 2 * 1024 * 1024) {
        toast.error('Photo too large', 'Profile photo must be 2MB or smaller.');
        if (inputEl) inputEl.value = '';
        return;
      }
    }
    setProfilePhotoFile(file);
    if (file) {
      const r = new FileReader();
      r.onload = ev => setProfilePhotoPreview(ev.target?.result as string);
      r.readAsDataURL(file);
    } else {
      setProfilePhotoPreview(savedProfilePhoto?.url || null);
    }
  };

  const handleSignatureChange = (file: File | null, inputEl?: HTMLInputElement) => {
    if (file) {
      const okTypes = ['image/jpeg', 'image/png', 'image/webp'];
      if (!okTypes.includes(file.type)) {
        toast.error('Invalid signature', 'Signature must be PNG, JPG, or WebP.');
        if (inputEl) inputEl.value = '';
        return;
      }
      if (file.size > 2 * 1024 * 1024) {
        toast.error('Signature too large', 'Signature image must be 2MB or smaller.');
        if (inputEl) inputEl.value = '';
        return;
      }
    }
    setSignatureFile(file);
    if (file) {
      const r = new FileReader();
      r.onload = ev => setSignaturePreview(ev.target?.result as string);
      r.readAsDataURL(file);
    } else {
      setSignaturePreview(savedSignature?.url || null);
    }
  };

  const [ddBranchType, setDdBranchType] = useState(false);
  const [ddStatus,     setDdStatus]     = useState(false);
  const [ddState,      setDdState]      = useState(false);
  const [ddCountry,    setDdCountry]    = useState(false);
  const [ddUserStatus, setDdUserStatus] = useState(false);

  const [countries, setCountries] = useState<Array<{ id: number; name: string; iso_code: string; status: string }>>([]);
  const [statesAll, setStatesAll] = useState<Array<{ id: number; country_id: string; name: string; status: string }>>([]);
  const [stateCodes, setStateCodes] = useState<Array<{ state_id: string; state_code: string }>>([]);
  const [loadingLookups, setLoadingLookups] = useState(true);

  const [codeLoading, setCodeLoading] = useState(!isEdit);

  useEffect(() => {
    type Bundle = {
      countries: Array<{ id: number; name: string; iso_code: string; status: string }>;
      states: Array<{ id: number; country_id: string; name: string; status: string }>;
      state_codes?: Array<{ state_id: string; state_code: string }>;
      next_code?: string;
      prefix?: string;
    };

    const hydrateMasters = (b: Pick<Bundle, 'countries' | 'states' | 'state_codes'>) => {
      setCountries(Array.isArray(b.countries) ? b.countries : []);
      setStatesAll(Array.isArray(b.states) ? b.states : []);
      setStateCodes(Array.isArray(b.state_codes) ? b.state_codes : []);
    };

    const cachedRaw = readBranchFormBundle<Pick<Bundle, 'countries' | 'states' | 'state_codes'>>();
    const cached = cachedRaw && Array.isArray(cachedRaw.state_codes) ? cachedRaw : null;
    if (cached) {
      hydrateMasters(cached);
      setLoadingLookups(false);
      if (isEdit) { setCodeLoading(false); return; }
      api.get<{ code?: string }>('/branches/next-code')
        .then(res => {
          const code = res.data?.code;
          if (code) setForm(prev => (prev.code ? prev : { ...prev, code }));
        })
        .catch(() => {})
        .finally(() => setCodeLoading(false));
      return;
    }

    api.get<Bundle>('/branches/form-bundle')
      .then(res => {
        hydrateMasters(res.data);
        writeBranchFormBundle({
          countries: res.data.countries,
          states: res.data.states,
          state_codes: res.data.state_codes ?? [],
        });
        if (!isEdit && res.data.next_code) {
          setForm(prev => (prev.code ? prev : { ...prev, code: res.data.next_code! }));
        }
      })
      .catch(() => {})
      .finally(() => { setLoadingLookups(false); setCodeLoading(false); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEdit]);

  // Branch Email and the branch user's email are one address: typing in either fills the other.
  const set = useCallback((key: keyof FormState, val: string) => {
    const keys: (keyof FormState)[] = key === 'email' || key === 'user_email' ? ['email', 'user_email'] : [key];
    setForm(f => (keys.every(k => f[k] === val) ? f : { ...f, ...Object.fromEntries(keys.map(k => [k, val])) }));
    setValidationErrors(e => { if (!keys.some(k => e[k])) return e; const n = { ...e }; keys.forEach(k => delete n[k]); return n; });
  }, []);

  const countryOptions = useMemo(
    () => countries
      .filter(c => String(c.status ?? 'Active').toLowerCase() === 'active')
      .map(c => ({ label: c.name, value: c.name })),
    [countries]
  );

  const stateOptions = useMemo(() => {
    if (!form.country || countries.length === 0) return [];
    const selected = countries.find(c => c.name === form.country);
    if (!selected) return [];
    return statesAll
      .filter(s => Number(s.country_id) === selected.id)
      .filter(s => String(s.status ?? 'Active').toLowerCase() === 'active')
      .map(s => ({ label: s.name, value: s.name }));
  }, [form.country, countries, statesAll]);

  const selectedStateGstCode = useMemo(() => {
    if (!form.state || stateCodes.length === 0) return undefined;
    const state = statesAll.find(s => s.name === form.state);
    if (!state) return undefined;
    const row = stateCodes.find(c => String(c.state_id) === String(state.id));
    const code = String(row?.state_code ?? '').trim();
    return code ? code.padStart(2, '0') : undefined;
  }, [form.state, statesAll, stateCodes]);

  const pwStrength = useMemo(() => computePasswordStrength(form.user_password || ''), [form.user_password]);

  useEffect(() => {
    if (!form.state) return;
    if (stateOptions.length === 0) return;
    if (!stateOptions.some(o => o.value === form.state)) {
      setForm(f => ({ ...f, state: '' }));
    }
  }, [form.country, stateOptions, form.state]);

  const touch = useCallback((key: string) => {
    touchedRef.current[key] = true;
    setForm(current => {
      const liveErrors = validateBranchForm(current, isEdit, selectedStateGstCode);
      setValidationErrors(prev => {
        const next = { ...prev };
        Object.keys(touchedRef.current).forEach(k => { if (liveErrors[k]) next[k] = liveErrors[k]; else delete next[k]; });
        return next;
      });
      return current;
    });
  }, [isEdit, selectedStateGstCode]);

  useEffect(() => {
    if (!touchedRef.current.gst_number && !touchedRef.current.gst_state_code) return;
    const liveErrors = validateBranchForm(form, isEdit, selectedStateGstCode);
    setValidationErrors(prev => {
      const next = { ...prev };
      Object.keys(touchedRef.current).forEach(k => { if (liveErrors[k]) next[k] = liveErrors[k]; else delete next[k]; });
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedStateGstCode]);

  const fieldError = useCallback((key: string) => serverErrors[key]?.[0] || validationErrors[key], [serverErrors, validationErrors]);
  const fieldInvalid = (key: string) => !!fieldError(key);

  useEffect(() => {
    if (!editId) return;
    setLoadingData(true);
    (takeBranchEdit<any>(editId) ?? api.get(`/branches/${editId}`)).then((res: any) => {
      const b = res.data.branch;
      setShiftUsage(res.data.shift_usage || {});
      const u = res.data.branch_user;
      const rawLate = typeof b.late_mark_policy === 'string'
        ? (() => { try { return JSON.parse(b.late_mark_policy); } catch { return null; } })()
        : b.late_mark_policy;
      setForm({
        name: b.name || '', code: b.code || '', email: b.email || '',
        phone: b.phone || '', website: b.website || '',
        contact_person: b.contact_person || '', branch_type: b.branch_type || '',
        sandwich_policy: b.sandwich_policy ? 'yes' : 'no',
        lop_basis:   (b.lop_policy as any)?.basis   === 'gross'   ? 'gross'   : 'basic',
        lop_divisor: (b.lop_policy as any)?.divisor === 'working' ? 'working' : 'calendar',
        late_mark_enabled: rawLate && rawLate.enabled === false ? 'no' : 'yes',
        late_mark_count: String(rawLate?.count ?? 3),
        late_mark_deduction: rawLate?.deduction === 'full_day' ? 'full_day' : 'half_day',
        late_mark_consecutive: rawLate?.consecutive ? 'consecutive' : 'any',
        industry: b.industry || '', description: b.description || '',
        gst_number: b.gst_number || '', pan_number: b.pan_number || '',
        registration_number: b.registration_number || '',
        gst_state_code:   b.gst_state_code   || '',
        cin:              b.cin              || '',
        iec:              b.iec              || '',
        drug_license:     b.drug_license     || '',
        pcpndt_no:        b.pcpndt_no        || '',
        aeo_code:         b.aeo_code         || '',
        one_star_file_no: b.one_star_file_no || '',
        one_star_udin_no: b.one_star_udin_no || '',
        address: b.address || '', city: b.city || '',
        district: b.district || '', taluka: b.taluka || '',
        pincode: b.pincode || '', state: b.state || '', country: b.country || '',
        max_users: String(b.max_users ?? 0),
        established_at: b.established_at || '', status: b.status || 'active',
        notes: b.notes || '',
        primary_color: b.primary_color || '#4F46E5',
        secondary_color: b.secondary_color || '#10B981',
        user_name: u?.name || '', user_email: u?.email || '',
        user_phone: u?.phone || '', user_designation: u?.designation || '',
        user_password: u?.password_plain || '',
        user_password_confirmation: u?.password_plain || '',
        user_status: u?.status || 'active',
      });
      setOriginalUserPassword(u?.password_plain || '');
      if (u?.password_plain) setShowPassword(true);
      const rawShifts = typeof b.shifts === 'string'
        ? (() => { try { return JSON.parse(b.shifts); } catch { return []; } })()
        : b.shifts;
      if (Array.isArray(rawShifts) && rawShifts.length) {
        setShifts(rawShifts.map((s: any) => ({ name: s?.name || '', start: s?.start || '', end: s?.end || '' })));
      }
      const rawBanks = typeof b.bank_accounts === 'string'
        ? (() => { try { return JSON.parse(b.bank_accounts); } catch { return []; } })()
        : b.bank_accounts;
      if (Array.isArray(rawBanks)) setBankAccounts(rawBanks);
      const savedLogoUrl  = b.logo_url || b.logo || '';
      const savedPhotoUrl = b.profile_photo_url || b.profile_photo || '';
      const savedSignUrl  = b.signature_url || b.signature_path_url || b.signature_path || '';
      if (savedLogoUrl) {
        setLogoPreview(savedLogoUrl);
        setSavedLogo({ url: savedLogoUrl, name: storedFileName(b.logo || savedLogoUrl) });
      }
      if (savedPhotoUrl) {
        setProfilePhotoPreview(savedPhotoUrl);
        setSavedProfilePhoto({ url: savedPhotoUrl, name: storedFileName(b.profile_photo || savedPhotoUrl) });
      }
      if (savedSignUrl) {
        setSignaturePreview(savedSignUrl);
        setSavedSignature({ url: savedSignUrl, name: storedFileName(b.signature_path || savedSignUrl) });
      }
    }).catch(() => {}).finally(() => setLoadingData(false));
  }, [editId]);

  const focusFirstError = (errs: Record<string, string | string[]>) => {
    const keys = Object.keys(errs);
    if (!keys.length) return;
    for (const k of keys) {
      const el = document.querySelector<HTMLElement>(`[name="${k}"], #branch-field-${k}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        setTimeout(() => { try { (el as HTMLInputElement).focus?.(); } catch {} }, 350);
        return;
      }
    }
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const allKeys = Object.keys(empty) as (keyof FormState)[];
    allKeys.forEach(k => { touchedRef.current[k] = true; });
    const errs = validateBranchForm(form, isEdit, selectedStateGstCode);
    if (Object.keys(errs).length) {
      setValidationErrors(errs);
      const missing = Object.keys(errs).slice(0, 3).map(k => FIELD_LABELS[k] || k).join(', ');
      const more = Object.keys(errs).length > 3 ? ` +${Object.keys(errs).length - 3} more` : '';
      toast.error('Fix these fields', `${missing}${more}`);
      focusFirstError(errs);
      return;
    }
    const shErrs = validateShifts();
    if (Object.keys(shErrs).length) {
      setShiftErrors(shErrs);
      const noneAtAll = !shifts.some(s => s.name.trim() || s.start || s.end);
      toast.error(
        noneAtAll ? 'Shift required' : 'Incomplete shift',
        noneAtAll
          ? 'Every branch needs at least one shift — add a name, start time and end time.'
          : 'Each shift needs a name, start time and end time.',
      );
      return;
    }
    setShiftErrors({});
    if (!bankAccounts.some(b => String(b?.bank_name || '').trim())) {
      toast.error('Bank details required', 'Add at least one bank account for this branch.');
      document.querySelector('[data-branch-banks]')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setBankError('Add at least one bank account.');
      return;
    }
    setBankError('');
    if (form.late_mark_enabled !== 'no') {
      const n = parseInt(form.late_mark_count, 10);
      if (!String(form.late_mark_count).trim() || isNaN(n) || n < 1 || n > 31) {
        setLateMarkError('Enter how many late marks trigger a deduction (1–31).');
        toast.error('Late Mark Policy', 'Enter the late marks count, or set "Deduct for Late Marks" to No.');
        return;
      }
    }
    setLateMarkError('');
    setServerErrors({}); setSaving(true);
    try {
      const payload: Record<string, any> = { ...form };
      delete payload.user_password_confirmation;
      if (isEdit && form.user_password === originalUserPassword) {
        payload.user_password = null;
      }
      Object.keys(payload).forEach(k => { if (payload[k] === '') payload[k] = null; });
      payload.max_users = parseInt(form.max_users) || 0;
      if (form.sandwich_policy === 'yes' || form.sandwich_policy === 'no') {
        payload.sandwich_policy = form.sandwich_policy === 'yes' ? 1 : 0;
      }
      payload.lop_basis   = form.lop_basis;
      payload.lop_divisor = form.lop_divisor;
      const cleanShifts = shifts
        .filter(s => (s.name || '').trim())
        .map(s => ({ name: s.name.trim(), start: s.start, end: s.end }));
      const cleanBanks = bankAccounts.filter(b => String(b?.bank_name || '').trim());
      const latePolicy = {
        enabled: form.late_mark_enabled !== 'no',
        count: Math.min(31, Math.max(1, parseInt(form.late_mark_count, 10) || 3)),
        deduction: form.late_mark_deduction === 'full_day' ? 'full_day' : 'half_day',
        consecutive: form.late_mark_consecutive === 'consecutive',
      };
      delete payload.late_mark_enabled;
      delete payload.late_mark_count;
      delete payload.late_mark_deduction;
      delete payload.late_mark_consecutive;

      if (isEdit) {
        if (logoFile || profilePhotoFile || signatureFile) {
          const fd = new FormData();
          Object.keys(payload).forEach(k => { if (payload[k] !== null && payload[k] !== undefined) fd.append(k, String(payload[k])); });
          CLEARABLE_USER_FIELDS.forEach(k => { if (payload[k] === null) fd.append(k, ''); });
          fd.append('shifts', JSON.stringify(cleanShifts));
          fd.append('bank_accounts', JSON.stringify(cleanBanks));
          fd.append('late_mark_policy', JSON.stringify(latePolicy));
          if (logoFile)         fd.append('logo', logoFile);
          if (profilePhotoFile) fd.append('profile_photo', profilePhotoFile);
          if (signatureFile)    fd.append('signature_path', signatureFile);
          await api.post(`/branches/${editId}?_method=PUT`, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
        } else {
          await api.put(`/branches/${editId}`, { ...payload, shifts: cleanShifts, bank_accounts: cleanBanks, late_mark_policy: latePolicy });
        }
        toast.success('Branch Updated', 'Branch details have been updated successfully');
      } else {
        let createRes;
        if (logoFile || profilePhotoFile || signatureFile) {
          const fd = new FormData();
          Object.keys(payload).forEach(k => { if (payload[k] !== null && payload[k] !== undefined) fd.append(k, String(payload[k])); });
          fd.append('shifts', JSON.stringify(cleanShifts));
          fd.append('bank_accounts', JSON.stringify(cleanBanks));
          fd.append('late_mark_policy', JSON.stringify(latePolicy));
          if (logoFile)         fd.append('logo', logoFile);
          if (profilePhotoFile) fd.append('profile_photo', profilePhotoFile);
          if (signatureFile)    fd.append('signature_path', signatureFile);
          createRes = await api.post('/branches', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
        } else {
          createRes = await api.post('/branches', { ...payload, shifts: cleanShifts, bank_accounts: cleanBanks, late_mark_policy: latePolicy });
        }
        toast.success('Branch Created', 'New branch has been created with login credentials');
        const mailWarning = createRes?.data?.mail_warning;
        if (mailWarning) {
          toast.warning('Welcome email not sent', String(mailWarning));
        }
      }
      setTimeout(() => onBack(), 1200);
    } catch (err: any) {
      const status = err.response?.status;
      const data = err.response?.data || {};
      const svErrs = data.errors || {};
      const hasFieldErrors = Object.keys(svErrs).length > 0;

      if (status === 422 && hasFieldErrors) {
        setServerErrors(svErrs);
        const keys = Object.keys(svErrs);
        const missing = keys.slice(0, 3).map(k => FIELD_LABELS[k] || k).join(', ');
        const more = keys.length > 3 ? ` +${keys.length - 3} more` : '';
        toast.error('Fix these fields', `${missing}${more}`);
        focusFirstError(svErrs);
      } else if (status === 422 || status === 403 || status === 409) {
        const msg = data.message || 'Request was rejected by the server.';
        setServerErrors({ general: [msg] });
        toast.error('Cannot save', msg);
        try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch {}
      } else {
        toast.error('Error', data.message || 'Something went wrong');
      }
    } finally { setSaving(false); }
  };

  const handleReset = () => {
    setForm(empty); setValidationErrors({}); touchedRef.current = {};
    setLogoFile(null); setLogoPreview(null); setSavedLogo(null);
    setShifts([blankShift()]); setShiftErrors({});
    if (!isEdit) {
      setCodeLoading(true);
      api.get<{ code?: string }>('/branches/next-code')
        .then(res => { if (res.data?.code) setForm(f => ({ ...f, code: res.data.code! })); })
        .catch(() => {})
        .finally(() => setCodeLoading(false));
    }
  };

  if (loadingData || loadingLookups) return (
    <div className="p-3">
      <div
        style={{
          background: 'var(--shim-card-bg, #fff)',
          border: '1px solid var(--shim-border, #e5e7eb)',
          borderRadius: 16,
          padding: 24,
          marginBottom: 16,
          display: 'flex', alignItems: 'center', gap: 18,
        }}
      >
        <Shimmer width={64} height={64} radius={14} />
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <Shimmer width={220} height={18} />
          <Shimmer width={320} height={12} />
        </div>
        <Shimmer width={120} height={36} radius={10} />
      </div>
      {Array.from({ length: 4 }).map((_, sectionIdx) => (
        <div
          key={sectionIdx}
          style={{
            background: 'var(--shim-card-bg, #fff)',
            border: '1px solid var(--shim-border, #e5e7eb)',
            borderRadius: 16,
            padding: 20,
            marginBottom: 14,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
            <Shimmer width={32} height={32} radius={8} />
            <Shimmer width={180} height={14} />
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
              gap: 14,
            }}
          >
            {Array.from({ length: 6 }).map((__, fieldIdx) => (
              <div key={fieldIdx} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <Shimmer width={`${50 + (fieldIdx % 4) * 10}%`} height={10} />
                <Shimmer width="100%" height={38} radius={8} />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );

  const SelectDD = (props: {
    isOpen?: boolean;
    toggle?: () => void;
    value: string;
    placeholder?: string;
    options: { label: string; value: string }[];
    fieldKey: string;
    dotColor?: boolean;
  }) => {
    const { value, placeholder = 'Select', options, fieldKey } = props;
    const invalid = fieldInvalid(fieldKey);
    return (
      <>
        <MasterSelect
          value={value}
          placeholder={placeholder}
          options={options}
          invalid={invalid}
          onChange={val => { set(fieldKey as keyof FormState, val); touch(fieldKey); }}
        />
        {invalid && (
          <div style={{ fontSize: '10.5px', color: '#f06548', marginTop: '2px' }}>
            {fieldError(fieldKey)}
          </div>
        )}
      </>
    );
  };

  const SectionHeader = ({ icon, title, subtitle, badge }: { icon: string; title: string; subtitle?: string; badge: string }) => {
    const s = SECTION_STYLE[badge] || SECTION_STYLE.A;
    return (
      <div
        className="section-head-premium"
        style={{
          background: s.gradTint,
          border: `1px solid ${s.border}`,
        }}
      >
        <span
          className="head-icon"
          style={{
            background: s.iconGrad,
            boxShadow: s.iconShadow,
          }}
        >
          <i className={icon} style={{ fontSize: 15 }} />
        </span>
        <div className="min-w-0 flex-grow-1">
          <div className="fw-bold text-uppercase" style={{ fontSize: 11, letterSpacing: '0.07em', lineHeight: 1.2, color: 'var(--vz-heading-color, var(--vz-body-color))' }}>
            {title}
          </div>
          {subtitle && (
            <div style={{ fontSize: 10.5, color: 'var(--vz-secondary-color)', marginTop: 1 }}>
              {subtitle}
            </div>
          )}
        </div>
      </div>
    );
  };

  const Lbl = ({ children }: { children: React.ReactNode }) => (
    <Label style={css.label}>{children}</Label>
  );

  const ThemedDatePicker = ({
    value, onChange, placeholder, minDate,
  }: { value: string; onChange: (v: string) => void; placeholder?: string; minDate?: string }) => {
    const [open, setOpen] = useState(false);
    const [viewDate, setViewDate] = useState(() => value ? new Date(value) : new Date());
    const wrapRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
      if (!open) return;
      const handler = (e: MouseEvent) => {
        if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
      };
      const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
      document.addEventListener('mousedown', handler);
      document.addEventListener('keydown', key);
      return () => {
        document.removeEventListener('mousedown', handler);
        document.removeEventListener('keydown', key);
      };
    }, [open]);

    const pad = (n: number) => String(n).padStart(2, '0');
    const fmt = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const minD = minDate ? new Date(minDate) : null;
    const today = new Date();
    const selected = value ? new Date(value) : null;
    const display = value
      ? new Date(value).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
      : '';

    const year = viewDate.getFullYear();
    const month = viewDate.getMonth();
    const firstDow = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();

    const prev = () => setViewDate(new Date(year, month - 1, 1));
    const next = () => setViewDate(new Date(year, month + 1, 1));

    const sameDay = (a: Date | null, b: Date | null) =>
      !!a && !!b && a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

    return (
      <div ref={wrapRef} style={{ position: 'relative' }}>
        <div
          role="button"
          tabIndex={0}
          onClick={() => setOpen(o => !o)}
          onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen(o => !o); } }}
          style={{
            ...css.input,
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            cursor: 'pointer',
            border: `1px solid ${open ? '#6a5acd' : 'var(--vz-border-color)'}`,
            background: 'var(--vz-card-bg)',
            transition: 'border-color .15s ease, box-shadow .15s ease',
            boxShadow: open ? '0 0 0 3px rgba(106,90,205,0.15)' : 'none',
            userSelect: 'none',
          }}
        >
          <span style={{ flex: 1, color: value ? 'var(--vz-heading-color, var(--vz-body-color))' : 'var(--vz-secondary-color)', fontWeight: value ? 500 : 400 }}>
            {display || (placeholder || 'dd-mm-yyyy')}
          </span>
          {value && (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onChange(''); }}
              className="btn p-0 d-inline-flex align-items-center justify-content-center text-muted"
              style={{ border: 'none', background: 'transparent', fontSize: 14 }}
              title="Clear"
            >
              <i className="ri-close-line" />
            </button>
          )}
          <i className="ri-calendar-line" style={{ color: '#6a5acd', fontSize: 16 }} />
        </div>

        {open && (
          <div
            style={{
              position: 'absolute',
              top: 'calc(100% + 5px)',
              left: 0,
              minWidth: 240,
              maxWidth: 240,
              background: 'var(--vz-card-bg)',
              border: '1px solid var(--vz-border-color)',
              borderRadius: 12,
              boxShadow: '0 12px 32px rgba(0,0,0,0.16)',
              padding: 10,
              zIndex: 1050,
            }}
          >
            <div className="d-flex align-items-center justify-content-between mb-1">
              <button
                type="button"
                onClick={prev}
                className="btn p-0 d-inline-flex align-items-center justify-content-center"
                style={{ width: 24, height: 24, borderRadius: 6, background: 'var(--vz-secondary-bg)', border: '1px solid var(--vz-border-color)' }}
              >
                <i className="ri-arrow-left-s-line" style={{ fontSize: 13 }} />
              </button>
              <div className="fw-bold" style={{ fontSize: 12, color: 'var(--vz-heading-color, var(--vz-body-color))' }}>
                {viewDate.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}
              </div>
              <button
                type="button"
                onClick={next}
                className="btn p-0 d-inline-flex align-items-center justify-content-center"
                style={{ width: 24, height: 24, borderRadius: 6, background: 'var(--vz-secondary-bg)', border: '1px solid var(--vz-border-color)' }}
              >
                <i className="ri-arrow-right-s-line" style={{ fontSize: 13 }} />
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 2, marginBottom: 2 }}>
              {['Su','Mo','Tu','We','Th','Fr','Sa'].map(d => (
                <div key={d} className="text-center" style={{ fontSize: 9.5, fontWeight: 700, color: 'var(--vz-secondary-color)', padding: '2px 0', letterSpacing: '0.03em' }}>
                  {d}
                </div>
              ))}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 2 }}>
              {Array.from({ length: firstDow }).map((_, i) => <div key={`blank-${i}`} />)}
              {Array.from({ length: daysInMonth }).map((_, i) => {
                const day = i + 1;
                const d = new Date(year, month, day);
                const isToday = sameDay(today, d);
                const isSelected = sameDay(selected, d);
                const disabled = minD ? d < new Date(minD.getFullYear(), minD.getMonth(), minD.getDate()) : false;
                return (
                  <button
                    key={day}
                    type="button"
                    disabled={disabled}
                    onClick={() => { onChange(fmt(d)); setOpen(false); }}
                    className="btn p-0 d-inline-flex align-items-center justify-content-center"
                    style={{
                      height: 26,
                      borderRadius: 6,
                      fontSize: 11.5,
                      fontWeight: isSelected ? 700 : 500,
                      background: isSelected
                        ? 'linear-gradient(135deg, #6a5acd, #a78bfa)'
                        : isToday
                        ? 'rgba(106,90,205,0.12)'
                        : 'transparent',
                      color: isSelected
                        ? '#fff'
                        : isToday
                        ? '#6a5acd'
                        : disabled
                        ? 'var(--vz-secondary-color)'
                        : 'var(--vz-heading-color, var(--vz-body-color))',
                      border: 'none',
                      boxShadow: isSelected ? '0 3px 8px rgba(106,90,205,0.3)' : 'none',
                      opacity: disabled ? 0.35 : 1,
                      cursor: disabled ? 'not-allowed' : 'pointer',
                    }}
                  >
                    {day}
                  </button>
                );
              })}
            </div>

            <div
              className="d-flex justify-content-between align-items-center pt-1 mt-1"
              style={{ borderTop: '1px solid var(--vz-border-color)' }}
            >
              <button
                type="button"
                onClick={() => { onChange(''); setOpen(false); }}
                className="btn p-0"
                style={{ fontSize: 10.5, fontWeight: 600, color: 'var(--vz-secondary-color)', border: 'none', background: 'transparent' }}
              >
                <i className="ri-close-line me-1" />Clear
              </button>
              <button
                type="button"
                onClick={() => { onChange(fmt(today)); setViewDate(today); setOpen(false); }}
                className="btn p-0 d-inline-flex align-items-center gap-1"
                style={{ fontSize: 10.5, fontWeight: 700, color: '#6a5acd', border: 'none', background: 'transparent' }}
              >
                <i className="ri-focus-2-line" />Today
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      <MasterFormStyles />
      <style>{`
        .stylish-label {
          font-size: 11.5px;
          font-weight: 600;
          letter-spacing: 0.01em;
          color: var(--vz-body-color);
          margin-bottom: 5px;
          display: flex;
          align-items: center;
          gap: 5px;
        }
        .stylish-label i { font-size: 13px; }
        .bf-wrap .form-control,
        .bf-wrap .form-select,
        .bf-wrap .dropdown-toggle.btn-light {
          border: 1px solid var(--vz-border-color);
          transition: border-color .18s ease, box-shadow .18s ease, background .18s ease;
          background: var(--vz-card-bg);
        }
        .bf-wrap .form-control,
        .bf-wrap .form-select,
        .bf-wrap .dropdown-toggle.btn-light,
        .bf-wrap .input-group-sm > .form-control,
        .bf-wrap .input-group-sm > .input-group-text,
        .bf-wrap .input-group > .input-group-text {
          height: 38px;
          min-height: 38px;
          padding-top: 7px;
          padding-bottom: 7px;
          font-size: 13px;
          line-height: 1.4;
          border-radius: 10px;
        }
        .bf-wrap textarea.form-control {
          height: auto;
          min-height: 56px;
          border-radius: 10px;
        }
        .bf-wrap .input-group > .input-group-text:first-child {
          border-top-left-radius: 10px;
          border-bottom-left-radius: 10px;
        }
        .bf-wrap .input-group > .form-control:last-child {
          border-top-right-radius: 10px;
          border-bottom-right-radius: 10px;
        }
        .bf-wrap .form-control:hover,
        .bf-wrap .form-select:hover,
        .bf-wrap .dropdown-toggle.btn-light:hover {
          border-color: rgba(99,102,241,0.45);
        }
        .bf-wrap .form-control:focus,
        .bf-wrap .form-select:focus,
        .bf-wrap .dropdown-toggle.btn-light:focus,
        .bf-wrap .show > .dropdown-toggle.btn-light {
          border-color: #6366f1;
          box-shadow: 0 0 0 3px rgba(99,102,241,0.15);
        }
        .bf-wrap .form-control.is-invalid,
        .bf-wrap .form-control.is-invalid:focus {
          border-color: #f06548;
          box-shadow: 0 0 0 3px rgba(240,101,72,0.15);
        }
        .section-head-premium {
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 10px 12px;
          border-radius: 10px;
          margin-bottom: 14px;
        }
        .section-head-premium .head-icon {
          width: 30px; height: 30px;
          border-radius: 8px;
          display: flex; align-items: center; justify-content: center;
          color: #fff;
          flex-shrink: 0;
        }
      `}</style>

      <div className="bf-wrap">

      {serverErrors.general && (() => {
        const msg = serverErrors.general[0] || '';
        const isPlanLimit = /plan|limit|upgrade|allowed/i.test(msg);
        return (
          <div
            style={{
              ...css.alert,
              flexDirection: 'column',
              alignItems: 'stretch',
              padding: '14px 16px',
              gap: 10,
              background: isPlanLimit
                ? 'linear-gradient(135deg, rgba(247,184,75,0.12), rgba(245,158,11,0.05))'
                : 'linear-gradient(135deg, rgba(240,101,72,0.10), rgba(255,158,124,0.05))',
              border: isPlanLimit ? '1px solid rgba(245,158,11,0.35)' : '1px solid rgba(240,101,72,0.30)',
              borderLeft: isPlanLimit ? '4px solid #f59e0b' : '4px solid #f06548',
              color: 'inherit',
            }}
          >
            <div className="d-flex align-items-start gap-2">
              <span
                className="d-inline-flex align-items-center justify-content-center rounded-circle flex-shrink-0"
                style={{
                  width: 32,
                  height: 32,
                  background: isPlanLimit
                    ? 'linear-gradient(135deg,#f59e0b,#fbbf24)'
                    : 'linear-gradient(135deg,#f06548,#ff9e7c)',
                  boxShadow: isPlanLimit
                    ? '0 3px 10px rgba(245,158,11,0.35)'
                    : '0 3px 10px rgba(240,101,72,0.35)',
                }}
              >
                <i
                  className={isPlanLimit ? 'ri-vip-crown-line' : 'ri-error-warning-line'}
                  style={{ color: '#fff', fontSize: 16 }}
                />
              </span>
              <div className="flex-grow-1 min-w-0">
                <div style={{ fontSize: 13.5, fontWeight: 700, color: isPlanLimit ? '#d97a08' : '#f06548', marginBottom: 2 }}>
                  {isPlanLimit ? 'Plan limit reached' : 'Cannot save branch'}
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--vz-body-color)', lineHeight: 1.5 }}>
                  {msg}
                </div>
              </div>
            </div>
            {isPlanLimit && (
              <div className="d-flex flex-wrap gap-2 ps-md-5">
                <button
                  type="button"
                  className="btn btn-sm rounded-pill px-3 d-inline-flex align-items-center gap-1"
                  onClick={() => { try { window.location.href = '/plans'; } catch {} }}
                  style={{
                    background: 'linear-gradient(135deg,#f59e0b,#fbbf24)',
                    color: '#fff',
                    border: 'none',
                    fontSize: 12,
                    fontWeight: 600,
                    boxShadow: '0 4px 12px rgba(245,158,11,0.32)',
                  }}
                >
                  <i className="ri-arrow-up-circle-line" />
                  Upgrade Plan
                </button>
                <button
                  type="button"
                  className="btn btn-sm rounded-pill px-3"
                  onClick={() => onBack()}
                  style={{
                    background: 'transparent',
                    color: 'var(--vz-body-color)',
                    border: '1px solid var(--vz-border-color)',
                    fontSize: 12,
                    fontWeight: 600,
                  }}
                >
                  Back to Branches
                </button>
              </div>
            )}
          </div>
        );
      })()}

      {Object.keys(serverErrors).filter(k => k !== 'general').length > 0 && (
        <div
          style={{
            ...css.alert,
            flexDirection: 'column',
            alignItems: 'stretch',
            background: 'linear-gradient(135deg, rgba(240,101,72,0.08), rgba(255,158,124,0.04))',
            border: '1px solid rgba(240,101,72,0.30)',
            borderLeft: '4px solid #f06548',
            color: 'inherit',
          }}
        >
          <div className="d-flex align-items-center gap-2 mb-2">
            <span
              className="d-inline-flex align-items-center justify-content-center rounded-circle flex-shrink-0"
              style={{ width: 26, height: 26, background: 'linear-gradient(135deg,#f06548,#ff9e7c)', boxShadow: '0 3px 8px rgba(240,101,72,0.3)' }}
            >
              <i className="ri-error-warning-line" style={{ color: '#fff', fontSize: 13 }} />
            </span>
            <strong style={{ color: '#f06548', fontSize: 13.5 }}>
              Please fix the following {Object.keys(serverErrors).filter(k => k !== 'general').length} field{Object.keys(serverErrors).filter(k => k !== 'general').length === 1 ? '' : 's'}:
            </strong>
          </div>
          <ul className="mb-0 ps-4" style={{ fontSize: 12.5, lineHeight: 1.6 }}>
            {Object.entries(serverErrors)
              .filter(([k]) => k !== 'general')
              .map(([key, msgs]) => (
                <li key={key}>
                  <button
                    type="button"
                    onClick={() => focusFirstError({ [key]: '' })}
                    className="btn btn-link p-0 align-baseline text-decoration-none"
                    style={{ color: '#f06548', fontWeight: 600 }}
                  >
                    {FIELD_LABELS[key] || key}
                  </button>
                  <span className="text-muted"> — </span>
                  <span>{Array.isArray(msgs) ? msgs[0] : String(msgs)}</span>
                </li>
              ))}
          </ul>
        </div>
      )}

      <Form onSubmit={handleSubmit}>
        <Card
          className="shadow-sm border-0 mb-3"
          style={{ borderRadius: 20, overflow: 'hidden', boxShadow: '0 4px 24px rgba(64,81,137,0.08)' }}
        >
          <CardHeader
            style={{
              padding: '14px 18px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              borderBottom: '1px solid var(--vz-border-color)',
              background: 'var(--vz-card-bg, #ffffff)',
            }}
          >
            <div className="d-flex align-items-center gap-3">
              <span
                className="d-inline-flex align-items-center justify-content-center rounded-3 flex-shrink-0"
                style={{
                  width: 44, height: 44,
                  background: 'linear-gradient(135deg, #405189 0%, #6691e7 100%)',
                  boxShadow: '0 6px 16px rgba(64,81,137,0.28)',
                }}
              >
                <i className={isEdit ? 'ri-edit-2-line' : 'ri-git-branch-line'} style={{ color: '#fff', fontSize: 20 }} />
              </span>
              <div className="min-w-0">
                <h6 className="mb-0 fw-bold" style={{ fontSize: 15 }}>{isEdit ? 'Edit Branch' : 'Add New Branch'}</h6>
                <div className="text-muted" style={{ fontSize: 12, marginTop: 2 }}>
                  {isEdit ? 'Update branch office details' : 'Create a new branch office'}
                </div>
              </div>
            </div>
            <div className="d-flex align-items-center gap-2 flex-shrink-0">
              <span
                className="rounded-pill fw-bold"
                style={{
                  fontSize: 11,
                  padding: '4px 10px',
                  letterSpacing: '0.06em',
                  background: isEdit
                    ? 'linear-gradient(135deg, #0ab39c 0%, #30d5b5 100%)'
                    : 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)',
                  color: '#fff',
                  boxShadow: isEdit
                    ? '0 4px 10px rgba(10,179,156,0.28)'
                    : '0 4px 10px rgba(99,102,241,0.28)',
                  display: 'inline-flex', alignItems: 'center', gap: 6,
                }}
              >
                <i className={isEdit ? 'ri-edit-2-fill' : 'ri-add-circle-fill'} style={{ fontSize: 12 }} />
                {isEdit ? 'Edit Mode' : 'New Branch'}
              </span>
              <button type="button" className="frm-cstrip-back" onClick={onBack}>
                <i className="ri-arrow-left-line" />
                Back
              </button>
            </div>
          </CardHeader>

          <CardBody style={css.cardBody}>

            <SectionHeader icon="ri-git-branch-line" title="Branch Details" badge="A" />
            <Row className="g-2 mb-3">
              <Col md={4}>
                <Lbl>Branch Name <span className="text-danger">*</span></Lbl>
                <Input name="name" style={css.input} value={form.name} invalid={fieldInvalid('name')} maxLength={100}
                  onChange={e => set('name', e.target.value)} onBlur={() => touch('name')}
                  placeholder="e.g., Head Office" />
                <FormFeedback style={css.formFeedback}>{fieldError('name')}</FormFeedback>
              </Col>
              <Col md={4}>
                <Lbl>
                  Branch Code
                  {!isEdit && (
                    <span style={{ fontSize: 10.5, fontWeight: 600, color: '#7c5cfc', marginLeft: 6, padding: '1px 7px', borderRadius: 999, background: 'rgba(124,92,252,0.10)', border: '1px solid rgba(124,92,252,0.25)' }}>
                      auto-assigned
                    </span>
                  )}
                </Lbl>
                {codeLoading ? (
                  <Shimmer height={38} radius={10} />
                ) : (
                <Input
                  readOnly
                  style={{
                    ...css.input,
                    background: isDark ? 'rgba(124,92,252,0.14)' : '#f5f1ff',
                    color: isDark ? '#b9a8ff' : '#5a3fd1',
                    borderColor: isDark ? 'rgba(124,92,252,0.35)' : 'rgba(124,92,252,0.30)',
                    fontWeight: 600,
                    letterSpacing: '0.02em',
                    cursor: 'not-allowed',
                  }}
                  value={form.code}
                  placeholder={isEdit ? '' : 'Assigned on save'}
                  maxLength={20}
                  title="Branch code is auto-assigned and cannot be edited"
                />
                )}
              </Col>
              <Col md={4}>
                <Lbl>Branch Type</Lbl>
                <SelectDD
                  isOpen={ddBranchType} toggle={() => setDdBranchType(o => !o)}
                  value={form.branch_type} placeholder="Select type" fieldKey="branch_type"
                  options={[
                    { label: 'Company',   value: 'company' },
                    { label: 'Division',  value: 'division' },
                    { label: 'Factory',   value: 'factory' },
                    { label: 'Warehouse', value: 'warehouse' },
                  ]}
                />
              </Col>
              <Col md={4}>
                <Lbl>Industry</Lbl>
                <Input style={css.input} value={form.industry} onChange={e => set('industry', e.target.value)}
                  placeholder="e.g., Manufacturing" />
              </Col>
              <Col md={4}>
                <Lbl>Contact Person</Lbl>
                <Input name="contact_person" style={css.input} value={form.contact_person}
                  invalid={fieldInvalid('contact_person')}
                  onChange={e => set('contact_person', e.target.value)} onBlur={() => touch('contact_person')}
                  placeholder="Name of contact person" />
                <FormFeedback style={css.formFeedback}>{fieldError('contact_person')}</FormFeedback>
              </Col>
              <Col md={4}>
                <Lbl>Status</Lbl>
                <MasterSelect
                  value={form.status}
                  placeholder="Select"
                  invalid={fieldInvalid('status')}
                  options={[
                    { label: 'Active',   value: 'active' },
                    { label: 'Inactive', value: 'inactive' },
                  ]}
                  onChange={val => {
                    if (val === 'inactive' && form.status === 'active') {
                      setShowInactiveConfirm(true);
                      return;
                    }
                    set('status', val);
                    touch('status');
                  }}
                />
                {fieldInvalid('status') && (
                  <div style={{ fontSize: '10.5px', color: '#f06548', marginTop: '2px' }}>
                    {fieldError('status')}
                  </div>
                )}
              </Col>
              <Col md={4}>
                <Lbl>Email <span className="text-danger">*</span></Lbl>
                <Input name="email" style={css.input} type="email" value={form.email} invalid={fieldInvalid('email')}
                  onChange={e => set('email', e.target.value.toLowerCase())} onBlur={() => touch('email')}
                  placeholder="branch@company.com" />
                <FormFeedback style={css.formFeedback}>{fieldError('email')}</FormFeedback>
              </Col>
              <Col md={4}>
                <Lbl>Phone <span className="text-danger">*</span></Lbl>
                <Input name="phone" style={css.input} type="tel" value={form.phone} invalid={fieldInvalid('phone')}
                  onChange={e => set('phone', e.target.value)} onBlur={() => touch('phone')}
                  placeholder="+91 9876543210" />
                <FormFeedback style={css.formFeedback}>{fieldError('phone')}</FormFeedback>
              </Col>
              <Col md={4}>
                <Lbl>Website</Lbl>
                <Input name="website" style={css.input} type="text" value={form.website}
                  invalid={fieldInvalid('website')}
                  onChange={e => set('website', e.target.value)} onBlur={() => touch('website')}
                  placeholder="www.branch.com or https://branch.com" />
                <FormFeedback style={css.formFeedback}>{fieldError('website')}</FormFeedback>
              </Col>
              <Col md={8}>
                <Lbl>Description</Lbl>
                <Input style={css.textarea} type="textarea" rows={2} value={form.description}
                  onChange={e => set('description', e.target.value)}
                  placeholder="Short description of this branch..." />
              </Col>
              <Col md={4}>
                <Lbl>Branch Logo</Lbl>
                <div className="d-flex gap-2 align-items-center">
                  {logoPreview && <img src={logoPreview} alt="logo" style={{ width: 40, height: 40, objectFit: 'cover', borderRadius: '6px', border: '1px solid rgba(128,128,128,0.2)', flexShrink: 0 }} />}
                  <Input style={{ fontSize: '12.5px' }} type="file" accept="image/jpeg,image/png,image/webp,image/svg+xml" onChange={e => handleLogoChange(e.target.files?.[0] || null, e.target as HTMLInputElement)} />
                </div>
                <small style={css.small}>PNG, JPG, WebP, SVG &middot; Recommended 200&times;400 px &middot; Max 2 MB &middot; Falls back to client logo if blank</small>
              </Col>
              <Col md={4}>
                <Lbl>Profile Photo</Lbl>
                <div className="d-flex gap-2 align-items-center">
                  {profilePhotoPreview && <img src={profilePhotoPreview} alt="profile" style={{ width: 40, height: 40, objectFit: 'cover', borderRadius: '50%', border: '1px solid rgba(128,128,128,0.2)', flexShrink: 0 }} />}
                  <Input style={{ fontSize: '12.5px' }} type="file" accept="image/jpeg,image/png" onChange={e => handleProfilePhotoChange(e.target.files?.[0] || null, e.target as HTMLInputElement)} />
                </div>
                <small style={css.small}>JPG, PNG &middot; Square 200&times;200 px recommended &middot; Max 2 MB</small>
              </Col>
              <Col md={4}>
                <Lbl>Authorized Signatory (Stamp &amp; Signature)</Lbl>
                <div className="d-flex gap-2 align-items-center">
                  {signaturePreview && <img src={signaturePreview} alt="signature" style={{ width: 60, height: 40, objectFit: 'contain', borderRadius: '6px', border: '1px solid rgba(128,128,128,0.2)', background: '#ffffff', padding: '2px', flexShrink: 0 }} />}
                  <Input style={{ fontSize: '12.5px' }} type="file" accept="image/jpeg,image/png,image/webp" onChange={e => handleSignatureChange(e.target.files?.[0] || null, e.target as HTMLInputElement)} />
                </div>
                <small style={css.small}>PNG (transparent bg) preferred &middot; Appears on signed Quotation / PI PDFs &middot; Max 2 MB</small>
              </Col>
              <Col md={6}>
                <Lbl>Primary Color</Lbl>
                <div className="d-flex gap-2">
                  <Input type="color" value={form.primary_color} onChange={e => set('primary_color', e.target.value)}
                    style={{ width: 36, height: 32, padding: '2px', borderRadius: '5px', cursor: 'pointer' }} />
                  <Input style={{ ...css.input, fontFamily: 'monospace', fontSize: '12px' }} value={form.primary_color} onChange={e => set('primary_color', e.target.value)} />
                </div>
              </Col>
              <Col md={6}>
                <Lbl>Secondary Color</Lbl>
                <div className="d-flex gap-2">
                  <Input type="color" value={form.secondary_color} onChange={e => set('secondary_color', e.target.value)}
                    style={{ width: 36, height: 32, padding: '2px', borderRadius: '5px', cursor: 'pointer' }} />
                  <Input style={{ ...css.input, fontFamily: 'monospace', fontSize: '12px' }} value={form.secondary_color} onChange={e => set('secondary_color', e.target.value)} />
                </div>
              </Col>
            </Row>

            <SectionHeader icon="ri-time-line" title="Shift Details" badge="B" />
            <div className="mb-3" style={{ border: '1px solid var(--vz-border-color)', borderRadius: 12, padding: '14px 16px', background: 'var(--vz-light, rgba(0,0,0,0.015))' }}>
              {shifts.map((sh, i) => (
                <div key={i} style={{ display: 'flex', alignItems: 'flex-end', gap: 8, marginBottom: 8 }}>
                  <div style={{ flex: '1 1 auto', minWidth: 0 }}>
                    {i === 0 && <Lbl>Shift Name <span style={{ color: '#dc2626' }}>*</span></Lbl>}
                    <Input style={css.input} placeholder="e.g. Morning Shift" value={sh.name}
                      invalid={!!shiftErrors[i]?.name}
                      onChange={e => updateShift(i, 'name', e.target.value)} />
                  </div>
                  <div style={{ flex: '0 0 170px' }}>
                    {i === 0 && <Lbl>Start Time <span style={{ color: '#dc2626' }}>*</span></Lbl>}
                    <MasterTimePicker value={sh.start} showNow={false} hour12
                      invalid={!!shiftErrors[i]?.start}
                      onChange={v => updateShift(i, 'start', v)} />
                  </div>
                  <div style={{ flex: '0 0 190px' }}>
                    {i === 0 && <Lbl>End Time <span style={{ color: '#dc2626' }}>*</span></Lbl>}
                    <MasterTimePicker value={sh.end} showNow={false} hour12
                      invalid={!!shiftErrors[i]?.end}
                      onChange={v => updateShift(i, 'end', v)} />
                  </div>
                  {(() => {
                    const used = usageFor(sh.name);
                    return (
                      <button
                        type="button"
                        onClick={() => removeShift(i)}
                        disabled={used > 0}
                        title={used > 0
                          ? `In use by ${used} employee${used === 1 ? '' : 's'} — reassign them before removing this shift`
                          : 'Remove shift'}
                        style={{
                          width: 38, height: 38, borderRadius: 10, flexShrink: 0, fontSize: 16,
                          display: 'flex', alignItems: 'center', justifyContent: 'center',
                          border: `1px solid ${used > 0 ? 'var(--vz-border-color)' : 'rgba(220,38,38,0.3)'}`,
                          background: used > 0 ? 'transparent' : 'rgba(220,38,38,0.06)',
                          color: used > 0 ? 'var(--vz-secondary-color)' : '#dc2626',
                          cursor: used > 0 ? 'not-allowed' : 'pointer',
                          opacity: used > 0 ? 0.55 : 1,
                        }}
                      >
                        <i className={used > 0 ? 'ri-lock-line' : 'ri-delete-bin-line'} />
                      </button>
                    );
                  })()}
                  {i === shifts.length - 1 && (
                    <button type="button" onClick={addShift} title="Add shift"
                      style={{ height: 38, padding: '0 14px', borderRadius: 10, border: '1px dashed rgba(79,70,229,0.55)', background: 'rgba(79,70,229,0.06)', color: '#4F46E5', fontSize: 12.5, fontWeight: 600, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap', flexShrink: 0 }}>
                      <i className="ri-add-line" /> Add Shift
                    </button>
                  )}
                </div>
              ))}
            </div>

            {(() => {
              const enabled = form.late_mark_enabled !== 'no';
              const count   = Math.min(31, Math.max(1, parseInt(form.late_mark_count, 10) || 3));
              const perCut  = form.late_mark_deduction === 'full_day' ? 1 : 0.5;
              const consecutive = form.late_mark_consecutive === 'consecutive';

              return (
                <div className="mb-3" style={{ border: '1px solid var(--vz-border-color)', borderRadius: 12, padding: '14px 16px', background: 'var(--vz-light, rgba(0,0,0,0.015))' }}>
                  <div className="fw-semibold mb-1" style={{ fontSize: 12.5 }}>
                    <i className="ri-timer-flash-line me-1" /> Late Mark Policy
                  </div>
                  <div className="text-muted mb-3" style={{ fontSize: 11.5 }}>
                    How many late marks cost how much pay in this branch. Applied by payroll on every run.
                  </div>

                  <Row className="g-3">
                    <Col md={enabled ? 3 : 12}>
                      <Lbl>Deduct for Late Marks <span style={{ color: '#dc2626' }}>*</span></Lbl>
                      <Input type="select" style={css.input} value={form.late_mark_enabled}
                        onChange={e => {
                          set('late_mark_enabled', e.target.value);
                          if (e.target.value === 'yes' && !String(form.late_mark_count).trim()) {
                            set('late_mark_count', '3');
                          }
                          setLateMarkError('');
                        }}>
                        <option value="yes">Yes</option>
                        <option value="no">No</option>
                      </Input>
                    </Col>
                    {enabled && (
                      <>
                        <Col md={3}>
                          <Lbl>Late Marks Count <span style={{ color: '#dc2626' }}>*</span></Lbl>
                          <Input type="number" min={1} max={31} style={css.input}
                            invalid={!!lateMarkError}
                            placeholder="e.g. 3"
                            value={form.late_mark_count}
                            onChange={e => { set('late_mark_count', e.target.value); setLateMarkError(''); }} />
                          <div className={lateMarkError ? 'text-danger' : 'text-muted'} style={{ fontSize: 11 }}>
                            {lateMarkError || 'Number of late marks that trigger one deduction.'}
                          </div>
                        </Col>
                        <Col md={3}>
                          <Lbl>Counting <span style={{ color: '#dc2626' }}>*</span></Lbl>
                          <Input type="select" style={css.input}
                            value={form.late_mark_consecutive}
                            onChange={e => set('late_mark_consecutive', e.target.value)}>
                            <option value="any">Any {count} in the period</option>
                            <option value="consecutive">{count} in a row (consecutive)</option>
                          </Input>
                          <div className="text-muted" style={{ fontSize: 11 }}>
                            {consecutive
                              ? `Only ${count} late marks in a row are cut; a punctual day resets the run.`
                              : `Any ${count} late marks across the period are cut.`}
                          </div>
                        </Col>
                        <Col md={3}>
                          <Lbl>Leave Cut <span style={{ color: '#dc2626' }}>*</span></Lbl>
                          <Input type="select" style={css.input}
                            value={form.late_mark_deduction}
                            onChange={e => set('late_mark_deduction', e.target.value)}>
                            <option value="half_day">Half Day (0.5)</option>
                            <option value="full_day">Full Day (1)</option>
                          </Input>
                          <div className="text-muted" style={{ fontSize: 11 }}>How much is cut each time that count is reached.</div>
                        </Col>
                      </>
                    )}
                  </Row>

                  <div className="mt-3" style={{ fontSize: 11.5, borderTop: '1px dashed var(--vz-border-color)', paddingTop: 10 }}>
                    {enabled ? (
                      <span>
                        <span className="fw-semibold">Example:</span>{' '}
                        {count}{consecutive ? ' consecutive' : ''} late marks = <span className="fw-semibold">{perCut === 1 ? '1 day' : 'half day'}</span> cut,{' '}
                        {count * 2}{consecutive ? ' in a row' : ''} = <span className="fw-semibold">{perCut * 2} day{perCut * 2 === 1 ? '' : 's'}</span> cut.{' '}
                        {consecutive
                          ? `A run shorter than ${count} in a row costs nothing; a punctual day resets the run.`
                          : `Fewer than ${count} late marks in the period cost nothing.`}
                      </span>
                    ) : (
                      <span className="text-muted">
                        No pay is cut for late marks. They are still counted and shown to HR on the payroll row.
                      </span>
                    )}
                  </div>
                </div>
              );
            })()}

            {(() => {
              const val     = form.sandwich_policy;
              const invalid = fieldInvalid('sandwich_policy');

              const choice = (value: 'yes' | 'no', title: string) => {
                const on = val === value;
                return (
                  <div
                    role="radio"
                    aria-checked={on}
                    tabIndex={0}
                    onClick={() => { set('sandwich_policy', value); touch('sandwich_policy'); }}
                    onKeyDown={ev => {
                      if (ev.key === ' ' || ev.key === 'Enter') {
                        ev.preventDefault();
                        set('sandwich_policy', value);
                        touch('sandwich_policy');
                      }
                    }}
                    style={{
                      display: 'flex', alignItems: 'flex-start', gap: 9,
                      border: `1.5px solid ${on ? '#4F46E5' : 'var(--vz-border-color)'}`,
                      background: on ? 'rgba(79,70,229,0.06)' : 'var(--vz-card-bg)',
                      borderRadius: 10, padding: '10px 12px', cursor: 'pointer',
                      transition: 'border-color .15s ease, background .15s ease',
                      height: '100%',
                    }}
                  >
                    <span
                      style={{
                        width: 15, height: 15, borderRadius: '50%', marginTop: 1, flexShrink: 0,
                        border: `1.5px solid ${on ? '#4F46E5' : 'var(--vz-border-color)'}`,
                        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                      }}
                    >
                      {on && <span style={{ width: 7, height: 7, borderRadius: '50%', background: '#4F46E5' }} />}
                    </span>
                    <span className="fw-semibold min-w-0" style={{ fontSize: 12.5 }}>{title}</span>
                  </div>
                );
              };

              return (
                <div
                  className="mb-3"
                  style={{
                    border: `1px solid ${invalid ? '#f06548' : 'var(--vz-border-color)'}`,
                    borderRadius: 12, padding: '14px 16px',
                    background: 'var(--vz-light, rgba(0,0,0,0.015))',
                  }}
                >
                  <div className="d-flex align-items-start gap-3">
                    <span
                      className="d-inline-flex align-items-center justify-content-center flex-shrink-0"
                      style={{
                        width: 34, height: 34, borderRadius: 9,
                        background: 'rgba(79,70,229,0.10)', color: '#4F46E5', fontSize: 17,
                      }}
                    >
                      <i className="ri-calendar-check-line" />
                    </span>
                    <div className="min-w-0">
                      <div className="fw-semibold" style={{ fontSize: 13 }}>
                        Sandwich Leave Policy <span style={{ color: '#f06548' }}>*</span>
                      </div>
                      <div className="text-muted" style={{ fontSize: 11.5, marginTop: 2 }}>
                        Deducts a week-off or holiday that falls between two leave days.
                      </div>
                    </div>
                  </div>

                  <Row className="g-2" style={{ marginTop: 2, marginLeft: 29 }}>
                    <Col md={6}>{choice('yes', 'Applicable')}</Col>
                    <Col md={6}>{choice('no', 'Not Applicable')}</Col>
                  </Row>

                  {invalid && (
                    <div style={{ fontSize: 10.5, color: '#f06548', marginTop: 6, marginLeft: 45 }}>
                      {fieldError('sandwich_policy')}
                    </div>
                  )}
                </div>
              );
            })()}

            {(() => {
              const opt = (
                field: 'lop_basis' | 'lop_divisor',
                value: string,
                title: string,
                sub: string,
                disabled = false,
              ) => {
                const on = (form as any)[field] === value;
                return (
                  <div
                    role="radio"
                    aria-checked={on}
                    aria-disabled={disabled}
                    tabIndex={disabled ? -1 : 0}
                    onClick={() => { if (!disabled) set(field, value); }}
                    onKeyDown={ev => {
                      if (disabled) return;
                      if (ev.key === ' ' || ev.key === 'Enter') { ev.preventDefault(); set(field, value); }
                    }}
                    style={{
                      display: 'flex', alignItems: 'flex-start', gap: 9,
                      border: `1.5px solid ${on ? '#4F46E5' : 'var(--vz-border-color)'}`,
                      background: on ? 'rgba(79,70,229,0.06)' : 'var(--vz-card-bg)',
                      borderRadius: 10, padding: '10px 12px', cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.5 : 1, filter: disabled ? 'grayscale(1)' : undefined,
                      transition: 'border-color .15s ease, background .15s ease',
                      height: '100%',
                    }}
                  >
                    <span
                      style={{
                        width: 15, height: 15, borderRadius: '50%', marginTop: 1, flexShrink: 0,
                        border: `1.5px solid ${on ? '#4F46E5' : 'var(--vz-border-color)'}`,
                        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                      }}
                    >
                      {on && <span style={{ width: 7, height: 7, borderRadius: '50%', background: '#4F46E5' }} />}
                    </span>
                    <div className="min-w-0">
                      <div className="fw-semibold" style={{ fontSize: 12.5 }}>{title}</div>
                      <div className="text-muted" style={{ fontSize: 11, marginTop: 1 }}>{sub}</div>
                    </div>
                  </div>
                );
              };

              const gross = 30000;
              const basic = gross / 2;
              const amount = form.lop_basis === 'gross' ? gross : basic;
              const days   = form.lop_divisor === 'working' ? 26 : 30;
              const perDay = Math.round(amount / days);

              return (
                <div
                  style={{
                    border: '1px solid var(--vz-border-color)',
                    borderRadius: 12,
                    padding: '12px 14px',
                    marginBottom: 14,
                    background: 'var(--vz-card-bg)',
                  }}
                >
                  <div className="d-flex align-items-start gap-3">
                    <span
                      className="d-inline-flex align-items-center justify-content-center flex-shrink-0"
                      style={{
                        width: 30, height: 30, borderRadius: 9,
                        background: 'rgba(79,70,229,0.10)', color: '#4F46E5',
                      }}
                    >
                      <i className="ri-money-rupee-circle-line" style={{ fontSize: 15 }} />
                    </span>
                    <div className="min-w-0">
                      <div className="fw-semibold" style={{ fontSize: 13 }}>Loss of Pay Calculation</div>
                      <div className="text-muted" style={{ fontSize: 11.5, marginTop: 2 }}>
                        How an unpaid day is priced for everyone in this branch. Applies to
                        payroll and to full &amp; final settlements.
                      </div>
                    </div>
                  </div>

                  <Row className="g-2" style={{ marginTop: 8, marginLeft: 29 }}>
                    <Col md={6}>{opt('lop_basis', 'basic', 'Charge on Basic', 'Allowances are not deducted')}</Col>
                    <Col md={6}>{opt('lop_basis', 'gross', 'Charge on Monthly Gross', 'Deducts what a day actually earns', true)}</Col>
                    <Col md={6}>{opt('lop_divisor', 'calendar', 'Divide by Calendar Days', 'All days of the month')}</Col>
                    <Col md={6}>{opt('lop_divisor', 'working', 'Divide by Working Days', 'Excludes week-offs and holidays', true)}</Col>
                  </Row>

                  <div
                    className="text-muted"
                    style={{ fontSize: 11.5, marginTop: 8, marginLeft: 29 }}
                  >
                    On a ₹{gross.toLocaleString('en-IN')} monthly gross with a 50% basic, one
                    LOP day costs{' '}
                    <span className="fw-semibold" style={{ color: '#4F46E5' }}>
                      ₹{perDay.toLocaleString('en-IN')}
                    </span>{' '}
                    ({form.lop_basis === 'gross' ? 'gross' : 'basic'} ÷ {days}{' '}
                    {form.lop_divisor === 'working' ? 'working' : 'calendar'} days).
                  </div>
                </div>
              );
            })()}

            <SectionHeader icon="ri-group-line" title="Limits" badge="C" />
            <Row className="g-2 mb-3">
              <Col md={6}>
                <Lbl>Max Users (0 = unlimited)</Lbl>
                <Input name="max_users" style={css.input} type="number" min={0} value={form.max_users}
                  invalid={fieldInvalid('max_users')}
                  onChange={e => set('max_users', e.target.value)} onBlur={() => touch('max_users')} />
                <FormFeedback style={css.formFeedback}>{fieldError('max_users')}</FormFeedback>
              </Col>
              <Col md={4}>
                <Lbl>Established Date</Lbl>
                <div style={{ maxWidth: 240 }}>
                  <MasterDatePicker
                    value={form.established_at}
                    onChange={v => set('established_at', v)}
                    placeholder="Select date"
                    maxDate={new Date().toISOString().slice(0, 10)}
                  />
                </div>
              </Col>
            </Row>

            <SectionHeader icon="ri-map-pin-line" title="Address Details" badge="D" />
            <Row className="g-2 mb-3">
              <Col xs={12}>
                <Lbl>Street Address</Lbl>
                <Input style={css.textarea} type="textarea" rows={1} value={form.address}
                  onChange={e => set('address', e.target.value)}
                  placeholder="Plot No, Street, Landmark..." />
              </Col>
              <Col md={4}>
                <Lbl>Country</Lbl>
                <SelectDD
                  isOpen={ddCountry} toggle={() => setDdCountry(o => !o)}
                  value={form.country} placeholder="Select country" fieldKey="country"
                  options={countryOptions}
                />
              </Col>
              <Col md={4}>
                <Lbl>State</Lbl>
                <SelectDD
                  isOpen={ddState} toggle={() => setDdState(o => !o)}
                  value={form.state}
                  placeholder={form.country ? (stateOptions.length ? 'Select state' : 'No states for this country') : 'Pick a country first'}
                  fieldKey="state"
                  options={stateOptions}
                />
              </Col>
              <Col md={4}>
                <Lbl>City</Lbl>
                <Input style={css.input} value={form.city} maxLength={100} onChange={e => set('city', e.target.value)}
                  placeholder="e.g., Mumbai" />
              </Col>
              <Col md={4}>
                <Lbl>District</Lbl>
                <Input style={css.input} value={form.district} maxLength={100} onChange={e => set('district', e.target.value)}
                  placeholder="e.g., Mumbai" />
              </Col>
              <Col md={4}>
                <Lbl>Taluka</Lbl>
                <Input style={css.input} value={form.taluka} maxLength={100} onChange={e => set('taluka', e.target.value)} />
              </Col>
              <Col md={4}>
                <Lbl>Pincode</Lbl>
                <Input name="pincode" style={css.input} value={form.pincode} invalid={fieldInvalid('pincode')} maxLength={6}
                  onChange={e => set('pincode', e.target.value)} onBlur={() => touch('pincode')}
                  placeholder="400001" />
                <FormFeedback style={css.formFeedback}>{fieldError('pincode')}</FormFeedback>
              </Col>
            </Row>

            <SectionHeader icon="ri-file-text-line" title="Legal & Registration" badge="E" />
            <Row className="g-2 mb-3">
              <Col md={4}>
                <Lbl>GST Number <span className="text-danger">*</span></Lbl>
                <Input name="gst_number" style={css.input} value={form.gst_number} invalid={fieldInvalid('gst_number')} maxLength={15}
                  onChange={e => set('gst_number', e.target.value.toUpperCase())} onBlur={() => touch('gst_number')}
                  placeholder="27AABCU9603R1ZM" />
                <FormFeedback style={css.formFeedback}>{fieldError('gst_number')}</FormFeedback>
              </Col>
              <Col md={4}>
                <Lbl>PAN Number <span className="text-danger">*</span></Lbl>
                <Input name="pan_number" style={css.input} value={form.pan_number} invalid={fieldInvalid('pan_number')} maxLength={10}
                  onChange={e => set('pan_number', e.target.value.toUpperCase())} onBlur={() => touch('pan_number')}
                  placeholder="AABCU9603R" />
                <FormFeedback style={css.formFeedback}>{fieldError('pan_number')}</FormFeedback>
              </Col>
              <Col md={4}>
                <Lbl>Registration Number <span className="text-danger">*</span></Lbl>
                <Input name="registration_number" style={css.input} value={form.registration_number}
                  invalid={fieldInvalid('registration_number')}
                  onChange={e => set('registration_number', e.target.value)} onBlur={() => touch('registration_number')}
                  placeholder="REG-XXXX-XXXX" />
                <FormFeedback style={css.formFeedback}>{fieldError('registration_number')}</FormFeedback>
              </Col>

              <Col md={4}>
                <Lbl>GST State Code <span className="text-danger">*</span></Lbl>
                <Input name="gst_state_code" style={css.input} value={form.gst_state_code}
                  invalid={fieldInvalid('gst_state_code')}
                  onChange={e => set('gst_state_code', e.target.value.toUpperCase())}
                  onBlur={() => touch('gst_state_code')}
                  maxLength={10} placeholder="27" />
                <FormFeedback style={css.formFeedback}>{fieldError('gst_state_code')}</FormFeedback>
              </Col>
              <Col md={4}>
                <Lbl>CIN <span className="text-danger">*</span></Lbl>
                <Input name="cin" style={css.input} value={form.cin}
                  invalid={fieldInvalid('cin')}
                  onChange={e => set('cin', e.target.value.toUpperCase())}
                  onBlur={() => touch('cin')}
                  maxLength={30} placeholder="U85100PN2014PTC152252" />
                <FormFeedback style={css.formFeedback}>{fieldError('cin')}</FormFeedback>
              </Col>
              <Col md={4}>
                <Lbl>IEC <span className="text-danger">*</span></Lbl>
                <Input name="iec" style={css.input} value={form.iec}
                  invalid={fieldInvalid('iec')}
                  onChange={e => set('iec', e.target.value.toUpperCase())}
                  onBlur={() => touch('iec')}
                  maxLength={30} placeholder="3114017398" />
                <FormFeedback style={css.formFeedback}>{fieldError('iec')}</FormFeedback>
              </Col>
              <Col md={4}>
                <Lbl>Drug License</Lbl>
                <Input style={css.input} value={form.drug_license}
                  onChange={e => set('drug_license', e.target.value)}
                  maxLength={60} placeholder="Optional" />
              </Col>
              <Col md={4}>
                <Lbl>PCPNDT No</Lbl>
                <Input style={css.input} value={form.pcpndt_no}
                  onChange={e => set('pcpndt_no', e.target.value)}
                  maxLength={60} placeholder="Optional" />
              </Col>
              <Col md={4}>
                <Lbl>AEO Code</Lbl>
                <Input style={css.input} value={form.aeo_code}
                  onChange={e => set('aeo_code', e.target.value.toUpperCase())}
                  maxLength={60} placeholder="Optional" />
              </Col>
              <Col md={6}>
                <Lbl>One Star Export House — File No</Lbl>
                <Input style={css.input} value={form.one_star_file_no}
                  onChange={e => set('one_star_file_no', e.target.value)}
                  maxLength={60} placeholder="Optional" />
              </Col>
              <Col md={6}>
                <Lbl>One Star Export House — UDIN No</Lbl>
                <Input style={css.input} value={form.one_star_udin_no}
                  onChange={e => set('one_star_udin_no', e.target.value)}
                  maxLength={60} placeholder="Optional" />
              </Col>

              <Col xs={12} className="mt-2" data-branch-banks>
                <Lbl>Bank Accounts <span className="text-danger">*</span></Lbl>
                <div className="text-muted mb-2" style={{ fontSize: 11.5 }}>
                  {BRANCH_BANK_FIELD.subDesc}
                </div>
                <InlineSublist
                  field={BRANCH_BANK_FIELD}
                  value={bankAccounts}
                  onChange={(v: any[]) => { setBankAccounts(v); if (bankError) setBankError(''); }}
                  viewOnly={false}
                />
                {bankError && (
                  <div className="text-danger mt-1" style={{ fontSize: 11.5 }}>
                    <i className="ri-error-warning-line me-1" />{bankError}
                  </div>
                )}
              </Col>
            </Row>

            <SectionHeader icon="ri-user-line" title="Branch User Credentials (Required)" badge="F" />
            <Row className="g-2 mb-3">
              <Col md={4}>
                <Lbl>Full Name <span className="text-danger">*</span></Lbl>
                <Input name="user_name" style={css.input} value={form.user_name} invalid={fieldInvalid('user_name')}
                  onChange={e => set('user_name', e.target.value)} onBlur={() => touch('user_name')}
                  placeholder="User full name" />
                <FormFeedback style={css.formFeedback}>{fieldError('user_name')}</FormFeedback>
              </Col>
              <Col md={4}>
                <Lbl>Email <span className="text-danger">*</span></Lbl>
                <Input name="user_email" style={css.input} type="email" value={form.user_email} invalid={fieldInvalid('user_email')}
                  onChange={e => set('user_email', e.target.value.toLowerCase())} onBlur={() => touch('user_email')}
                  placeholder="user@branch.com" />
                <FormFeedback style={css.formFeedback}>{fieldError('user_email')}</FormFeedback>
              </Col>
              <Col md={4}>
                <Lbl>Phone</Lbl>
                <Input name="user_phone" style={css.input} type="tel" value={form.user_phone}
                  invalid={fieldInvalid('user_phone')}
                  onChange={e => set('user_phone', e.target.value)} onBlur={() => touch('user_phone')}
                  placeholder="+91 9876543210" />
                <FormFeedback style={css.formFeedback}>{fieldError('user_phone')}</FormFeedback>
              </Col>
              <Col md={4}>
                <Lbl>Designation</Lbl>
                <Input style={css.input} value={form.user_designation}
                  onChange={e => set('user_designation', e.target.value)}
                  placeholder="Branch Manager" />
              </Col>
              <Col md={4}>
                <Lbl>Password {!isEdit && <span className="text-danger">*</span>}</Lbl>
                <div style={{ position: 'relative' }}>
                  <Input
                    name="user_password"
                    style={{ ...css.input, paddingRight: 36 }}
                    type={showPassword ? 'text' : 'password'}
                    value={form.user_password}
                    invalid={fieldInvalid('user_password')}
                    autoComplete="new-password"
                    onChange={e => set('user_password', e.target.value)}
                    onBlur={() => touch('user_password')}
                    placeholder={isEdit ? 'Enter new password to change' : 'Minimum 8 characters'}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(s => !s)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="btn btn-link p-0 position-absolute"
                    style={{
                      top: '50%', right: 10, transform: 'translateY(-50%)',
                      color: 'var(--vz-secondary-color)', textDecoration: 'none',
                      lineHeight: 1, fontSize: 16,
                    }}
                  >
                    <i className={showPassword ? 'ri-eye-off-line' : 'ri-eye-line'} />
                  </button>
                </div>
                <FormFeedback style={css.formFeedback}>{fieldError('user_password')}</FormFeedback>
                {isEdit && (
                  <small style={{ ...css.small, color: originalUserPassword ? '#10b981' : '#f59e0b', marginTop: 4, display: 'block' }}>
                    {originalUserPassword
                      ? <><i className="ri-shield-check-line" style={{ marginRight: 4 }} />Original password loaded — click the eye to view.</>
                      : <><i className="ri-information-line" style={{ marginRight: 4 }} />Stored before password recovery was enabled. Set a new password to make it visible on next edit.</>}
                  </small>
                )}
                {form.user_password && (
                  <div className="mt-2">
                    <div className="d-flex align-items-center gap-2 mb-1">
                      <div style={{ flex: 1, height: 6, background: 'var(--vz-secondary-bg)', borderRadius: 999, overflow: 'hidden' }}>
                        <div style={{
                          width: `${(pwStrength.level / 4) * 100}%`,
                          height: '100%',
                          background: pwStrength.barColor,
                          transition: 'width .25s ease, background .25s ease',
                        }} />
                      </div>
                      <span className={`fs-11 fw-bold ${pwStrength.color}`} style={{ minWidth: 44, textAlign: 'right' }}>
                        {pwStrength.text}
                      </span>
                    </div>
                    <ul className="list-unstyled mb-0 mt-2" style={{ fontSize: 11 }}>
                      {PW_RULES.map(rule => {
                        const passed = !validatePasswordRules(form.user_password).includes(rule);
                        return (
                          <li key={rule} className={`d-inline-flex align-items-center gap-1 me-3 ${passed ? 'text-success fw-semibold' : 'text-muted'}`}>
                            <i className={passed ? 'ri-checkbox-circle-fill' : 'ri-checkbox-blank-circle-line'} style={{ fontSize: 12 }} />
                            {rule}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
              </Col>
              <Col md={4}>
                <Lbl>Confirm Password {!isEdit && <span className="text-danger">*</span>}</Lbl>
                <div style={{ position: 'relative' }}>
                  <Input
                    name="user_password_confirmation"
                    style={{ ...css.input, paddingRight: 36 }}
                    type={showPasswordConfirm ? 'text' : 'password'}
                    value={form.user_password_confirmation}
                    invalid={fieldInvalid('user_password_confirmation')}
                    autoComplete="new-password"
                    onChange={e => set('user_password_confirmation', e.target.value)}
                    onBlur={() => touch('user_password_confirmation')}
                    placeholder="Re-enter password"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPasswordConfirm(s => !s)}
                    aria-label={showPasswordConfirm ? 'Hide password' : 'Show password'}
                    className="btn btn-link p-0 position-absolute"
                    style={{
                      top: '50%', right: 10, transform: 'translateY(-50%)',
                      color: 'var(--vz-secondary-color)', textDecoration: 'none',
                      lineHeight: 1, fontSize: 16,
                    }}
                  >
                    <i className={showPasswordConfirm ? 'ri-eye-off-line' : 'ri-eye-line'} />
                  </button>
                </div>
                {form.user_password_confirmation && (
                  <div className="mt-2 d-inline-flex align-items-center gap-1 fs-11 fw-semibold">
                    {form.user_password === form.user_password_confirmation ? (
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
              <Col md={4}>
                <Lbl>User Status</Lbl>
                <SelectDD
                  isOpen={ddUserStatus} toggle={() => setDdUserStatus(o => !o)}
                  value={form.user_status} fieldKey="user_status" dotColor
                  options={[
                    { label: 'Active',   value: 'active' },
                    { label: 'Inactive', value: 'inactive' },
                  ]}
                />
              </Col>
            </Row>

            <SectionHeader icon="ri-sticky-note-line" title="Notes" badge="G" />
            <Row className="g-2 mb-3">
              <Col xs={12}>
                <Lbl>Internal Notes</Lbl>
                <Input style={css.textarea} type="textarea" rows={2} value={form.notes}
                  onChange={e => set('notes', e.target.value)}
                  placeholder="Any internal notes about this branch..." />
              </Col>
            </Row>

            <div
              className="d-flex justify-content-between align-items-center mt-3 px-3 py-2 rounded-3 flex-wrap gap-2"
              style={{
                background: 'var(--vz-card-bg)',
                border: '1px solid var(--vz-border-color)',
                boxShadow: '0 -4px 12px rgba(15,23,42,0.04)',
              }}
            >
              {/* min-width 0 all the way down: a long branch name (one unbroken
                  word) used to size this block to its full text, overflow the
                  card and drop the buttons to a second row. Now it is cut with
                  an ellipsis; the full name is on hover. */}
              <div className="d-flex align-items-center gap-2" style={{ flex: '1 1 240px', minWidth: 0 }}>
                <div
                  className="d-inline-flex align-items-center justify-content-center rounded-2 flex-shrink-0"
                  style={{
                    width: 32, height: 32,
                    background: 'linear-gradient(135deg, #6366f1, #8b5cf6)',
                    boxShadow: '0 3px 10px rgba(99,102,241,0.40), inset 0 1px 0 rgba(255,255,255,0.22)',
                  }}
                >
                  <i className="ri-information-line" style={{ color: '#fff', fontSize: 14 }} />
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    className="fw-semibold"
                    title={form.name || undefined}
                    style={{ fontSize: 12.5, color: 'var(--vz-heading-color, var(--vz-body-color))', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
                  >
                    {isEdit ? 'Review changes before saving' : 'Ready to create branch'}
                    {form.name && <> · <span style={{ color: '#6366f1' }}>{form.name}</span></>}
                  </div>
                  <div className="text-muted" style={{ fontSize: 10.5 }}>
                    {Object.keys(validationErrors).length > 0
                      ? `${Object.keys(validationErrors).length} field${Object.keys(validationErrors).length === 1 ? '' : 's'} need attention`
                      : 'All required fields are validated on save'}
                  </div>
                </div>
              </div>
              <div className="d-flex gap-2 flex-shrink-0">
                <button
                  type="button"
                  onClick={onBack}
                  className="btn d-inline-flex align-items-center gap-1 rounded-pill fw-semibold"
                  style={{
                    padding: '7px 16px',
                    fontSize: 12.5,
                    background: 'var(--vz-secondary-bg)',
                    color: 'var(--vz-body-color)',
                    border: '1px solid var(--vz-border-color)',
                    transition: 'all .18s ease',
                  }}
                  onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.borderColor = 'var(--vz-secondary-color)'; }}
                  onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.borderColor = 'var(--vz-border-color)'; }}
                >
                  <i className="ri-arrow-left-line" />Cancel
                </button>
                {!isEdit && (
                  <button
                    type="button"
                    onClick={handleReset}
                    className="btn d-inline-flex align-items-center gap-1 rounded-pill fw-semibold"
                    style={{
                      padding: '7px 16px',
                      fontSize: 12.5,
                      background: 'rgba(245,158,11,0.10)',
                      color: '#f59e0b',
                      border: '1px solid rgba(245,158,11,0.30)',
                      transition: 'all .18s ease',
                    }}
                    onMouseEnter={e => {
                      const el = e.currentTarget as HTMLButtonElement;
                      el.style.background = '#f59e0b';
                      el.style.color = '#fff';
                      el.style.boxShadow = '0 6px 14px rgba(245,158,11,0.45)';
                    }}
                    onMouseLeave={e => {
                      const el = e.currentTarget as HTMLButtonElement;
                      el.style.background = 'rgba(245,158,11,0.10)';
                      el.style.color = '#f59e0b';
                      el.style.boxShadow = 'none';
                    }}
                  >
                    <i className="ri-restart-line" />Reset
                  </button>
                )}
                <button
                  type="submit"
                  disabled={saving}
                  className="btn d-inline-flex align-items-center gap-1 rounded-pill fw-semibold"
                  style={{
                    padding: '7px 20px',
                    fontSize: 13,
                    background: 'linear-gradient(135deg, #6366f1, #8b5cf6)',
                    color: '#fff',
                    border: 'none',
                    boxShadow: '0 6px 18px rgba(99,102,241,0.45), inset 0 1px 0 rgba(255,255,255,0.22)',
                    transition: 'all .18s ease',
                    opacity: saving ? 0.7 : 1,
                    minWidth: 160,
                  }}
                  onMouseEnter={e => {
                    if (saving) return;
                    const el = e.currentTarget as HTMLButtonElement;
                    el.style.boxShadow = '0 10px 26px rgba(99,102,241,0.60), inset 0 1px 0 rgba(255,255,255,0.30)';
                    el.style.transform = 'translateY(-1px)';
                  }}
                  onMouseLeave={e => {
                    const el = e.currentTarget as HTMLButtonElement;
                    el.style.boxShadow = '0 6px 18px rgba(99,102,241,0.45), inset 0 1px 0 rgba(255,255,255,0.22)';
                    el.style.transform = 'translateY(0)';
                  }}
                >
                  {saving ? <Spinner size="sm" /> : <i className={isEdit ? 'ri-check-double-line' : 'ri-save-line'} />}
                  {saving ? 'Saving...' : isEdit ? 'Update Branch' : 'Create Branch'}
                </button>
              </div>
            </div>

          </CardBody>
        </Card>
      </Form>
      </div>

      <DeleteConfirmModal
        open={showInactiveConfirm}
        itemName={form.name || 'this branch'}
        title="Set Branch Inactive?"
        actionVerb="Set inactive"
        confirmLabel="Inactive"
        confirmIcon="ri-forbid-line"
        subMessage="Inactive branches disappear from rollups, their login users are disabled, and sub-branch employees lose access. You can re-activate later from the Branches list."
        onClose={() => setShowInactiveConfirm(false)}
        onConfirm={() => {
          set('status', 'inactive');
          touch('status');
          setShowInactiveConfirm(false);
        }}
      />
    </>
  );
}
