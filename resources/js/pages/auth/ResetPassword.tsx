import { useState } from 'react';
import Input from '../../components/ui/Input';
import Button from '../../components/ui/Button';
import SuccessModal from '../../components/ui/SuccessModal';
import { AlertCircle, Loader2, ArrowLeft, Eye, EyeOff, Lock } from 'lucide-react';
import { useToast } from '../../contexts/ToastContext';
import api from '../../api';
import { accountParams, type LoginOrg } from '../../contexts/AuthContext';
import AuthCardLayout from '@/layouts/AuthCardLayout';

interface ResetPasswordProps {
  email: string;
  onPasswordReset?: () => void;
  onBackToLogin: () => void;
}

export default function ResetPassword({ email, onPasswordReset, onBackToLogin }: ResetPasswordProps) {
  const toast = useToast();
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [showSuccessModal, setShowSuccessModal] = useState(false);
  const [orgChoices, setOrgChoices] = useState<LoginOrg[] | null>(null);
  const [orgMessage, setOrgMessage] = useState<string>('');

  const validatePassword = (password: string): string[] => {
    const errors: string[] = [];
    if (password.length < 8) errors.push('At least 8 characters');
    if (!/[A-Z]/.test(password)) errors.push('One uppercase letter');
    if (!/[a-z]/.test(password)) errors.push('One lowercase letter');
    if (!/[0-9]/.test(password)) errors.push('One number');
    return errors;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!newPassword || !confirmPassword) {
      toast.warning('Missing fields', 'Please fill in all fields');
      return;
    }

    const passwordErrors = validatePassword(newPassword);
    if (passwordErrors.length > 0) {
      toast.warning('Weak password', `Password must contain: ${passwordErrors.join(', ')}`);
      return;
    }

    if (newPassword !== confirmPassword) {
      toast.warning('Mismatch', 'New password and confirm password do not match');
      return;
    }

    await submitReset();
  };

  // `account` is the organization / branch picked when the email has several accounts.
  const submitReset = async (account?: LoginOrg | null) => {
    setLoading(true);
    try {
      await api.post('/forgot-password/reset', {
        email,
        password: newPassword,
        password_confirmation: confirmPassword,
        ...accountParams(account),
      });
      setOrgChoices(null);
      setShowSuccessModal(true);
    } catch (err: any) {
      const data = err.response?.data;
      if (err.response?.status === 409 && data?.needs_org_selection) {
        setOrgChoices(data.organizations || []);
        setOrgMessage(data.message || '');
        return;
      }
      const msg = data?.message || 'Failed to reset password. Please try again.';
      if (data?.expired) {
        toast.error('Expired', 'Your session has expired. Please request a new code.');
      } else {
        toast.error('Error', msg);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleContinueClick = () => {
    setShowSuccessModal(false);
    onPasswordReset?.();
  };

  const passwordStrength = () => {
    if (!newPassword) return { level: 0, text: '' };
    const errors = validatePassword(newPassword);
    const strength = 4 - errors.length;
    const levels = ['', 'Weak', 'Fair', 'Good', 'Strong'];
    const colors = ['', 'bg-red-500', 'bg-orange-500', 'bg-yellow-500', 'bg-emerald-500'];
    return { level: strength, text: levels[strength], color: colors[strength] };
  };

  const strength = passwordStrength();


  return (
    <>
      {showSuccessModal && (
        <SuccessModal
          title="Successful"
          message="Congratulations! Your password has been changed. Click continue to login"
          buttonText="Continue"
          onContinue={handleContinueClick}
        />
      )}
      {orgChoices && (
        <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-black/40 backdrop-blur-sm p-4" onClick={() => { if (!loading) setOrgChoices(null); }}>
          <div className="w-full max-w-sm rounded-2xl bg-white shadow-2xl p-5" onClick={e => e.stopPropagation()}>
            <h3 className="text-[15px] font-bold text-slate-800 mb-1">Choose your organization / branch</h3>
            <p className="text-[12.5px] text-slate-500 mb-4">{orgMessage || 'This email is registered with more than one organization or branch. Pick which account to reset.'}</p>
            <div className="space-y-2">
              {orgChoices.map((org, i) => (
                <button
                  key={`${org.client_id ?? 'null'}-${org.branch_id ?? 'null'}-${i}`}
                  type="button"
                  disabled={loading}
                  onClick={() => submitReset(org)}
                  className="w-full text-left px-4 py-3 rounded-xl border border-slate-200 hover:border-primary hover:bg-primary/5 transition-all text-[13px] font-semibold text-slate-700 disabled:opacity-60 flex items-center justify-between gap-2"
                >
                  <span className="flex flex-col">
                    <span>{org.org_name || org.name}</span>
                    {org.branch_name
                      ? <span className="text-[11.5px] font-medium text-slate-500">Branch: {org.branch_name}</span>
                      : null}
                  </span>
                  {loading ? <Loader2 size={15} className="animate-spin text-slate-400" /> : null}
                </button>
              ))}
            </div>
            <button type="button" disabled={loading} onClick={() => setOrgChoices(null)} className="mt-4 w-full text-[12px] font-semibold text-slate-400 hover:text-slate-600 transition-colors bg-transparent border-0">Cancel</button>
          </div>
        </div>
      )}
      {/* icon too — Forgot and Verify OTP both pass one, and the layout
          renders it inline with the title, so without it this step's heading
          sat differently from the rest of the flow. */}
      <AuthCardLayout
        title="Set a new password"
        subtitle="Your new password must be different from previous ones."
        icon={<Lock size={18} />}
      >
        {/* Tighter rhythm (space-y-3, 44px inputs, no trailing margin) so the
            whole form fits a short screen; the card body scrolls once it
            does not, and that scroll cut the New Password label in half.
            ::-ms-reveal hides Edge's own eye beside ours - two eyes per field. */}
        <style>{`.rp-pw::-ms-reveal, .rp-pw::-ms-clear { display: none !important; width: 0; height: 0; }`}</style>
        <form onSubmit={handleSubmit} className="space-y-3 mb-1">
          <div className="flex flex-col gap-1">
            <label className="text-[14px] font-semibold text-primary-hover ml-1">
              New Password <span className="text-red-500">*</span>
            </label>
            <div className="relative">
              <input
                type={showPassword ? 'text' : 'password'}
                placeholder="••••••••"
                value={newPassword}
                onChange={e => setNewPassword(e.target.value)}
                className="rp-pw w-full h-11 px-4 pr-10 rounded-xl border-[1.5px] border-[#2f4fa3]/15 bg-white/70 text-[14px] text-[#1f2f5a] outline-none transition-all duration-200 focus:bg-white focus:border-[#2f4fa3]/60 focus:ring-4 focus:ring-[#2f4fa3]/10 placeholder:text-slate-400"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 transition-colors"
              >
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>

            {newPassword && (
              <div className="mt-1.5 space-y-1 px-1">
                <div className="flex items-center gap-2">
                  <div className="flex-1 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className={`h-full transition-all duration-300 ${strength.color}`}
                      style={{ width: `${(strength.level / 4) * 100}%` }}
                    />
                  </div>
                  <span className={`text-[10px] font-bold ${strength.level >= 3 ? 'text-emerald-600' : strength.level >= 2 ? 'text-orange-600' : 'text-red-600'}`}>
                    {strength.text}
                  </span>
                </div>
                {/* One compact row of chips instead of a four-line list, so the
                    card no longer scrolls. Same four rules, same checks; the
                    full wording stays on each chip's title. */}
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <span className="text-[10px] text-[#5e6b85] font-medium mr-0.5">Must contain:</span>
                  {([
                    ['At least 8 characters', '8+ chars'],
                    ['One uppercase letter', 'A–Z'],
                    ['One lowercase letter', 'a–z'],
                    ['One number', '0–9'],
                  ] as const).map(([rule, short]) => {
                    const ok = !validatePassword(newPassword).includes(rule);
                    return (
                      <span key={rule} title={rule}
                        className={`inline-flex items-center gap-1 px-2 py-[1px] rounded-full border text-[10px] leading-[16px] ${ok ? 'border-emerald-400/60 bg-emerald-500/10 text-emerald-600 font-semibold' : 'border-slate-300/60 text-slate-400'}`}>
                        {ok ? '✓' : '○'} {short}
                      </span>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-col gap-1">
            <label className="text-[14px] font-semibold text-primary-hover ml-1">
              Confirm Password <span className="text-red-500">*</span>
            </label>
            <div className="relative">
              <input
                type={showConfirmPassword ? 'text' : 'password'}
                placeholder="••••••••"
                value={confirmPassword}
                onChange={e => setConfirmPassword(e.target.value)}
                className="rp-pw w-full h-11 px-4 pr-10 rounded-xl border-[1.5px] border-[#2f4fa3]/15 bg-white/70 text-[14px] text-[#1f2f5a] outline-none transition-all duration-200 focus:bg-white focus:border-[#2f4fa3]/60 focus:ring-4 focus:ring-[#2f4fa3]/10 placeholder:text-slate-400"
              />
              <button
                type="button"
                onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 transition-colors"
              >
                {showConfirmPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>

            {confirmPassword && newPassword !== confirmPassword && (
              <span className="text-[11px] font-medium text-red-500 animate-in px-1 pt-1">Passwords do not match</span>
            )}
            {confirmPassword && newPassword === confirmPassword && (
              <span className="text-[11px] font-medium text-emerald-600 animate-in px-1 pt-1">Passwords match ✓</span>
            )}
          </div>

          <div className="pt-2">
            <button
              disabled={loading}
              className="w-full h-14 rounded-[999px] bg-primary text-white text-[15px] font-semibold shadow-lg shadow-primary/20 hover:bg-primary-hover hover:scale-[1.01] active:scale-[0.98] transition-all disabled:opacity-70 flex items-center justify-center gap-2"
              type="submit"
            >
              {loading ? <Loader2 size={18} className="animate-spin" /> : null}
              {loading ? 'Reseting...' : 'Reset Password'}
            </button>
          </div>
        </form>

        <button
          type="button"
          onClick={onBackToLogin}
          className="flex items-center justify-center gap-2 w-full text-[13px] font-bold text-primary hover:underline transition-all duration-200"
        >
          <ArrowLeft size={16} />
          Back to Login
        </button>
      </AuthCardLayout>
    </>
  );
}
