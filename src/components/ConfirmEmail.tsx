import React, { useState } from 'react';
import { MailCheck } from 'lucide-react';
import { useAuth } from '../lib/authContext';
import { sendConfirmation } from '../lib/firebase';
import { primary, secondary } from './ui';

/** For people who joined with a password. Orion links an existing client account only to a confirmed email. */
export const ConfirmEmail: React.FC<{ email: string; children: React.ReactNode }> = ({ email, children }) => {
  const { refreshSession } = useAuth();
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    await sendConfirmation().then(() => setNote('Sent. Check your inbox and spam.'), () => setNote('Could not send it now. Wait a few minutes and try again.'));
    setBusy(false);
  };
  return (
    <section aria-label="Confirm your email" className="space-y-3 rounded-2xl border border-sky-300 bg-sky-50 p-4">
      <h2 className="flex items-center gap-2 font-display text-base font-bold text-[#0B1F3A]"><MailCheck className="h-4 w-4 shrink-0 text-[#0284C7]" />Confirm your email</h2>
      <p className="break-words text-sm text-slate-700">{children} Open the link we sent to <strong>{email}</strong>, then come back here.</p>
      {note && <p role="status" className="text-sm font-semibold text-[#0B1F3A]">{note}</p>}
      <div className="flex flex-wrap gap-2"><button type="button" disabled={busy} className={primary} onClick={async () => { setBusy(true); await refreshSession(); setNote('Not confirmed yet. Open the link in the email first.'); setBusy(false); }}>I have confirmed</button><button type="button" disabled={busy} className={secondary} onClick={() => void send()}>Send the link again</button></div>
    </section>
  );
};
