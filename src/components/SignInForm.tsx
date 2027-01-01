import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Eye, EyeOff } from 'lucide-react';
import { createWithEmail, resetPassword, signInWithEmail } from '../lib/firebase';
import { EMAIL_RE } from '../shared/email';
import { inputCls, labelCls } from './ui';

const MIN_PASSWORD = 8;
/** What went wrong, in words. Never says whether an email has an account unless Firebase does. */
function explain(e: unknown): string {
  const code = (e as { code?: string })?.code ?? '';
  return ({
    'auth/email-already-in-use': 'This email already has an account. Sign in, or use "Forgot password".',
    'auth/invalid-credential': 'Wrong email or password. If you joined with Google, tap "Continue with Google".',
    'auth/wrong-password': 'Wrong email or password. If you joined with Google, tap "Continue with Google".',
    'auth/user-not-found': 'Wrong email or password. If you joined with Google, tap "Continue with Google".',
    'auth/user-disabled': 'This sign-in has been deactivated. Please contact Orion.',
    'auth/weak-password': 'Choose a stronger password.',
    'auth/password-does-not-meet-requirements': 'Choose a stronger password.',
    'auth/too-many-requests': 'Too many tries. Wait a few minutes, or reset your password.',
    'auth/network-request-failed': 'Could not connect. Check your internet and try again.',
    'auth/operation-not-allowed': 'Email sign-in is not switched on yet. Please contact Orion.',
  } as Record<string, string>)[code] ?? 'That did not work. Please try again.';
}

/** Sign in or sign up with any email and a password. */
export const SignInForm: React.FC = () => {
  const navigate = useNavigate();
  const [mode, setMode] = useState<'in' | 'up' | 'reset'>('in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const swap = (m: typeof mode) => { setMode(m); setMsg(null); setPassword(''); setAgain(''); };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const address = email.trim();
    if (!EMAIL_RE.test(address)) return setMsg({ ok: false, text: 'Enter a valid email address.' });
    if (mode === 'up' && password.length < MIN_PASSWORD) return setMsg({ ok: false, text: `Use at least ${MIN_PASSWORD} characters for the password.` });
    if (mode === 'up' && password !== again) return setMsg({ ok: false, text: 'The two passwords are not the same.' });
    setBusy(true); setMsg(null);
    try {
      if (mode === 'in') await signInWithEmail(address, password);
      else if (mode === 'up') { await createWithEmail(address, password); navigate('/parent/onboarding'); }
      else {
        await resetPassword(address);
        swap('in');
        setMsg({ ok: true, text: `If ${address} has an account, a link to set a new password is on its way. Check spam too.` });
      }
    } catch (err) { setMsg({ ok: false, text: explain(err) }); }
    setBusy(false);
  };
  const link = 'min-h-11 text-sm font-semibold text-[#0284C7]';
  const pass = (label: string, value: string, set: (v: string) => void, first: boolean) => (
    <label className={labelCls}>{label}
      <span className="relative block"><input type={show ? 'text' : 'password'} required autoComplete={mode === 'up' ? 'new-password' : 'current-password'} className={`${inputCls} pr-12`} value={value} onChange={(e) => set(e.target.value)} />
        {first && <button type="button" aria-label={show ? 'Hide password' : 'Show password'} onClick={() => setShow(!show)} className="absolute bottom-0 right-0 flex h-11 w-11 items-center justify-center text-slate-500">{show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</button>}</span>
    </label>
  );
  return (
    <form onSubmit={submit} noValidate className="space-y-3">
      <h2 className="font-display text-base font-bold text-[#0B1F3A]">{mode === 'in' ? 'Sign in with email' : mode === 'up' ? 'Create an account' : 'Reset your password'}</h2>
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`rounded-lg p-3 text-sm ${msg.ok ? 'bg-emerald-50 text-emerald-900' : 'bg-red-50 text-red-700'}`}>{msg.text}</p>}
      <label className={labelCls}>Email<input type="email" required autoComplete="email" autoCapitalize="none" autoCorrect="off" className={inputCls} value={email} onChange={(e) => setEmail(e.target.value)} /></label>
      {mode !== 'reset' && pass(mode === 'up' ? `Password (at least ${MIN_PASSWORD} characters)` : 'Password', password, setPassword, true)}
      {mode === 'up' && pass('Retype password', again, setAgain, false)}
      <button type="submit" disabled={busy} className="min-h-12 w-full rounded-xl bg-[#0B1F3A] text-sm font-semibold text-white disabled:opacity-40">{busy ? 'One moment…' : mode === 'in' ? 'Sign in' : mode === 'up' ? 'Create account' : 'Send me a link'}</button>
      <div className="flex flex-wrap justify-between gap-x-4">
        {mode === 'in' ? <><button type="button" className={link} onClick={() => swap('up')}>New here? Create an account</button><button type="button" className={link} onClick={() => swap('reset')}>Forgot password</button></>
          : <button type="button" className={link} onClick={() => swap('in')}>I already have an account</button>}
      </div>
    </form>
  );
};
