import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CalendarDays, ClipboardCheck, ExternalLink, LayoutDashboard, LogOut, ShieldCheck, Waves } from 'lucide-react';
import { OrionCrest } from '../../components/BrandMark';
import { useAuth } from '../../lib/authContext';
import {
  completeTotpSignIn,
  enrolledSecondFactors,
  finishTotpEnrollment,
  signInStaffWithGoogle,
  startTotpEnrollment,
  type TotpEnrollment,
} from '../../lib/firebase';
import { useSurface } from '../../lib/surface';
import type { MultiFactorResolver } from 'firebase/auth';

const ROLE_CARDS: Record<string, { label: string; blurb: string; path: string; icon: React.ElementType }> = {
  coach: { label: 'Coach', blurb: 'Registers, slots, assessments and the calendar.', path: '/coach/register', icon: Waves },
  branch_finance_admin: { label: 'Branch & Finance Admin', blurb: 'Clients, payments, slots and attendance for your venue.', path: '/admin/today', icon: ClipboardCheck },
  general_manager: { label: 'General Manager', blurb: 'Approvals, assessments and operations across venues.', path: '/admin/today', icon: LayoutDashboard },
  owner: { label: 'Academy Owner', blurb: 'Exceptions, finance controls and payment settings.', path: '/admin', icon: LayoutDashboard },
  superadmin: { label: 'Superadmin', blurb: 'Every page, delegations and engineering directory.', path: '/superadmin', icon: ShieldCheck },
};
const PRIVILEGED = new Set(['branch_finance_admin', 'general_manager', 'owner', 'superadmin']);

const Shell: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="flex min-h-screen items-center justify-center bg-[#0B1F3A] p-4">
    <div className="w-full max-w-lg space-y-5 rounded-2xl bg-white p-6 shadow-2xl sm:p-8">
      <div className="flex items-center gap-3">
        <OrionCrest className="h-9 w-9" />
        <div>
          <h1 className="font-display text-xl font-bold text-[#0B1F3A]">Orion Staff Portal</h1>
          <p className="text-xs text-slate-500">Authorised personnel only. Activity is logged.</p>
        </div>
      </div>
      {children}
    </div>
  </div>
);

const MfaEnrol: React.FC<{ onDone: () => void }> = ({ onDone }) => {
  const [enrol, setEnrol] = useState<TotpEnrollment | null>(null);
  const [code, setCode] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const begin = async () => {
    setBusy(true); setErr(null);
    try { setEnrol(await startTotpEnrollment()); }
    catch (e) { setErr(e instanceof Error ? e.message : 'Could not start set-up. Sign out and in again, then retry.'); }
    finally { setBusy(false); }
  };
  const finish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!enrol) return;
    setBusy(true); setErr(null);
    try { await finishTotpEnrollment(enrol.secret, code); onDone(); }
    catch (e2) { setErr(e2 instanceof Error ? e2.message : 'That code was not accepted.'); }
    finally { setBusy(false); }
  };
  return (
    <div className="space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
      <div className="font-semibold">Set up your authenticator app</div>
      <p>Admin access needs a second step. Add Orion to an authenticator app (Google Authenticator, Microsoft Authenticator, Authy) once, then sign in again.</p>
      {!enrol ? (
        <button type="button" onClick={begin} disabled={busy} className="rounded-lg bg-[#0B1F3A] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? 'Preparing…' : 'Start set-up'}</button>
      ) : (
        <form onSubmit={finish} className="space-y-3">
          <p>On your phone, open the link below, or add an account manually with this key:</p>
          <a href={enrol.otpauthUrl} className="block break-all rounded-lg border border-amber-300 bg-white p-2 text-xs text-sky-800 underline">Open in authenticator app</a>
          <code className="block select-all break-all rounded-lg bg-white p-2 text-xs">{enrol.secretKey}</code>
          <label className="block text-xs font-semibold">Enter the 6-digit code it shows
            <input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono-num tracking-widest" />
          </label>
          <button type="submit" disabled={busy || code.length !== 6} className="rounded-lg bg-[#0B1F3A] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? 'Checking…' : 'Confirm'}</button>
        </form>
      )}
      {err && <p role="alert" className="text-rose-700">{err}</p>}
    </div>
  );
};

export default function StaffPortal() {
  const { firebaseUser, authLoading, session, sessionError, switchRole, signOutUser } = useAuth();
  const { clientUrl } = useSurface();
  const navigate = useNavigate();
  const [resolver, setResolver] = useState<MultiFactorResolver | null>(null);
  const [code, setCode] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [enrolled, setEnrolled] = useState(false);

  const signIn = async () => {
    setBusy(true); setErr(null);
    try {
      const r = await signInStaffWithGoogle();
      if (r.status === 'mfa_required') setResolver(r.resolver);
    } catch (e) { setErr(e instanceof Error ? e.message : 'Sign-in failed.'); }
    finally { setBusy(false); }
  };
  const submitCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resolver) return;
    setBusy(true); setErr(null);
    try { await completeTotpSignIn(resolver, code); setResolver(null); setCode(''); }
    catch (e2) { setErr(e2 instanceof Error ? e2.message : 'That code was not accepted.'); }
    finally { setBusy(false); }
  };

  if (authLoading) return <Shell><p className="text-sm text-slate-500">Loading…</p></Shell>;

  if (!firebaseUser) {
    return (
      <Shell>
        {resolver ? (
          <form onSubmit={submitCode} className="space-y-4">
            <p className="text-sm text-slate-700">Enter the 6-digit code from your authenticator app.</p>
            <input autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} aria-label="Authenticator code"
              className="w-full rounded-xl border border-slate-300 px-4 py-3 text-center font-mono-num text-2xl tracking-[0.5em]" />
            <button type="submit" disabled={busy || code.length !== 6} className="w-full rounded-xl bg-[#0284C7] py-3 text-sm font-semibold text-white disabled:opacity-50">{busy ? 'Verifying…' : 'Verify and sign in'}</button>
            {err && <p role="alert" className="text-sm text-rose-700">{err}</p>}
          </form>
        ) : (
          <div className="space-y-4">
            <p className="text-sm text-slate-600">Sign in with your Orion staff Google account.</p>
            <button type="button" onClick={signIn} disabled={busy} className="w-full rounded-xl bg-[#0284C7] py-3 text-sm font-semibold text-white hover:bg-[#0369A1] disabled:opacity-50">{busy ? 'Opening Google…' : 'Continue with Google'}</button>
            {err && <p role="alert" className="text-sm text-rose-700">{err}</p>}
          </div>
        )}
      </Shell>
    );
  }

  if (sessionError) return <Shell><p role="alert" className="text-sm text-rose-700">{sessionError}</p><button type="button" onClick={signOutUser} className="text-sm font-semibold text-[#0284C7]">Sign out</button></Shell>;
  if (!session) return <Shell><p className="text-sm text-slate-500">Preparing your workspace…</p></Shell>;

  const staffRoles = Array.from(new Set(session.memberships.map((m) => m.role))).filter((r) => r !== 'parent' && ROLE_CARDS[r]);
  if (staffRoles.length === 0) {
    return (
      <Shell>
        <p className="text-sm text-slate-700">This Google account is not registered for staff access. If you should have access, ask the academy owner to invite you.</p>
        <button type="button" onClick={signOutUser} className="flex items-center gap-2 text-sm font-semibold text-[#0284C7]"><LogOut className="h-4 w-4" />Sign out</button>
      </Shell>
    );
  }

  const needsMfa = staffRoles.some((r) => PRIVILEGED.has(r)) && !session.user.mfaVerified;
  const open = async (role: string) => {
    setBusy(true); setErr(null);
    try { await switchRole(role); navigate(ROLE_CARDS[role]!.path); }
    catch (e) { setErr(e instanceof Error ? e.message : 'Could not open that workspace.'); }
    finally { setBusy(false); }
  };

  return (
    <Shell>
      <div className="flex items-center justify-between text-sm"><span className="truncate text-slate-600">{session.user.email}</span>
        <button type="button" onClick={signOutUser} className="flex shrink-0 items-center gap-1 font-semibold text-slate-500 hover:text-slate-900"><LogOut className="h-4 w-4" />Sign out</button></div>
      {needsMfa && (enrolledSecondFactors() > 0 || enrolled ? (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
          <div className="font-semibold">Second step needed</div>
          <p className="mt-1">Sign out, then sign in again and enter your authenticator code. Admin workspaces open once that is done.</p>
          <button type="button" onClick={signOutUser} className="mt-3 rounded-lg bg-[#0B1F3A] px-4 py-2 text-sm font-semibold text-white">Sign out and continue</button>
        </div>
      ) : <MfaEnrol onDone={() => setEnrolled(true)} />)}
      <div className="space-y-2">
        <h2 className="text-xs font-bold uppercase tracking-wide text-slate-500">Open a workspace</h2>
        {staffRoles.map((r) => {
          const c = ROLE_CARDS[r]!;
          const Icon = c.icon;
          const locked = PRIVILEGED.has(r) && needsMfa;
          return (
            <button key={r} type="button" disabled={busy || locked} onClick={() => open(r)} className="flex w-full items-center gap-3 rounded-xl border border-slate-200 p-3 text-left hover:border-[#0284C7] hover:bg-sky-50/40 disabled:opacity-50">
              <span className="rounded-lg bg-[#0B1F3A] p-2 text-white"><Icon className="h-5 w-5" /></span>
              <span><span className="block text-sm font-bold text-[#0B1F3A]">{c.label}</span><span className="block text-xs text-slate-500">{locked ? 'Complete the second step first.' : c.blurb}</span></span>
            </button>
          );
        })}
      </div>
      {err && <p role="alert" className="text-sm text-rose-700">{err}</p>}
      <div className="flex flex-wrap gap-4 border-t border-slate-100 pt-3 text-xs font-semibold text-[#0284C7]">
        <Link to="/coach/register" className="flex items-center gap-1"><ClipboardCheck className="h-3.5 w-3.5" />Take a register</Link>
        <Link to="/admin/calendar" className="flex items-center gap-1"><CalendarDays className="h-3.5 w-3.5" />Calendar</Link>
        {clientUrl && <a href={clientUrl} className="ml-auto flex items-center gap-1"><ExternalLink className="h-3.5 w-3.5" />Client portal</a>}
      </div>
    </Shell>
  );
}
