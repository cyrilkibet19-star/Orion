import React, { useState } from 'react';
import { ShieldCheck, Lock } from 'lucide-react';
import { useAuth } from '../lib/authContext';
import { OrionCrest } from './BrandMark';

export const MfaGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { session, verifyMfa, switchRole } = useAuth();
  const [code, setCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!session) return null;
  if (session.activeRole === 'superadmin' || session.user.mfaVerified) {
    return <>{children}</>;
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await verifyMfa(code);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0B1F3A] flex items-center justify-center p-6">
      <div className="w-full max-w-md rounded-2xl bg-white p-8 border border-slate-200 shadow-2xl">
        <div className="flex items-center gap-3">
          <OrionCrest className="h-9 w-9 shrink-0" />
          <div>
            <h1 className="text-xl font-bold text-[#0B1F3A] tracking-tight">
              Staff Multi-Factor Verification
            </h1>
            <p className="text-xs text-slate-500">
              Mandatory security gate for {session.activeRole.replace('_', ' ')} access
            </p>
          </div>
        </div>

        <div className="mt-6 rounded-xl bg-slate-50 border border-slate-200 p-4 text-sm text-slate-700 leading-relaxed">
          <div className="flex items-start gap-2.5">
            <ShieldCheck className="h-5 w-5 text-[#0284C7] shrink-0 mt-0.5" />
            <div>
              Privileged academy records, medical files, and M-Pesa verification require a verified
              6-digit authenticator token.
              <div className="mt-1.5 text-xs text-slate-500">
                Staff accounts sign in with an authenticator app. If you are seeing this screen,
                sign out and sign in again on the staff portal, entering your authenticator code when
                asked.
              </div>
            </div>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label htmlFor="mfa-code" className="block text-sm font-medium text-slate-700">
              6-Digit Authenticator Code
            </label>
            <div className="mt-1.5 relative">
              <Lock className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                id="mfa-code"
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="654321"
                className="w-full rounded-lg border border-slate-300 bg-white pl-10 pr-4 py-2.5 text-base font-mono-num tracking-[0.3em] text-[#0B1F3A] focus:border-[#0284C7] focus:outline-none focus:ring-2 focus:ring-[#0284C7]/20"
                required
              />
            </div>
          </div>

          {error && (
            <div className="rounded-lg bg-red-50 border border-red-200 px-3.5 py-2.5 text-sm text-red-700">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting || code.length !== 6}
            className="w-full rounded-lg bg-[#0284C7] py-2.5 px-4 text-sm font-semibold text-white hover:bg-[#0369A1] disabled:opacity-50 transition-colors"
          >
            {submitting ? 'Verifying...' : 'Verify & Unlock Console'}
          </button>

          <button
            type="button"
            onClick={() => switchRole('parent')}
            className="w-full rounded-lg border border-slate-200 py-2 px-4 text-xs font-medium text-slate-600 hover:bg-slate-50 transition-colors"
          >
            Return to Parent Portal
          </button>
        </form>
      </div>
    </div>
  );
};
