import React, { useState } from 'react';
import { ContactCard } from '../../components/ContactCard';
import { OrionCrest } from '../../components/BrandMark';
import { useLiveRefresh } from '../../lib/api';
import { useAuth } from '../../lib/authContext';
import { authFetch } from '../../lib/firebase';
import { dateLabel } from '../../shared/billing';

/** Everything an inactive family sees, until Orion turns the account back on. */
export const InactiveAccount: React.FC<{ requestedOn: string | null }> = ({ requestedOn }) => {
  const { refreshSession, signOutUser } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useLiveRefresh(refreshSession); // opens by itself once Orion activates it
  const ask = async () => {
    setBusy(true); setError(null);
    try {
      const res = await authFetch('/api/parent/activation', { method: 'POST' });
      if (!res.ok) throw new Error((await res.json()).error || 'Could not send your request.');
      await refreshSession();
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not send your request.'); }
    setBusy(false);
  };
  return (
    <main className="mx-auto min-h-screen max-w-md space-y-4 bg-slate-50 px-4 py-10">
      <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 text-center">
        <OrionCrest className="mx-auto h-12 w-12" />
        <h1 className="font-display text-2xl font-bold text-[#0B1F3A]">Account inactive</h1>
        <p className="text-sm text-slate-700">Your details are safe. Ask Orion to activate your account and you can pick training days again.</p>
        {requestedOn ? <p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm font-semibold text-emerald-900">Request sent on {dateLabel(requestedOn)}. Orion will activate your account soon.</p>
          : <button type="button" disabled={busy} onClick={() => void ask()} className="min-h-12 w-full rounded-xl bg-[#0284C7] text-sm font-semibold text-white disabled:opacity-40">{busy ? 'Sending…' : 'Request activation'}</button>}
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <button type="button" onClick={() => void signOutUser()} className="min-h-11 text-sm font-semibold text-slate-600">Sign out</button>
      </section>
      <ContactCard />
    </main>
  );
};
