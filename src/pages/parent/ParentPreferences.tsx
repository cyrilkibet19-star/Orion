import React, { useEffect, useState } from 'react';
import { authFetch } from '../../lib/firebase';

export default function ParentPreferences() {
  const [preferredChannel, setPreferredChannel] = useState('whatsapp');
  const [whatsappOptIn, setWhatsappOptIn] = useState(true);
  const [smsOptIn, setSmsOptIn] = useState(true);
  const [emailOptIn, setEmailOptIn] = useState(true);
  const [quietHoursStart, setQuietHoursStart] = useState('21:00');
  const [quietHoursEnd, setQuietHoursEnd] = useState('07:00');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    authFetch('/api/parent/overview')
      .then((r) => r.json())
      .then((d) => {
        if (d.preferences) {
          setPreferredChannel(d.preferences.preferredChannel);
          setWhatsappOptIn(d.preferences.whatsappOptIn);
          setSmsOptIn(d.preferences.smsOptIn);
          setEmailOptIn(d.preferences.emailOptIn);
          setQuietHoursStart(d.preferences.quietHoursStart);
          setQuietHoursEnd(d.preferences.quietHoursEnd);
        }
      })
      .catch(() => {});
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaved(false);
    const res = await authFetch('/api/parent/preferences', {
      method: 'PUT',
      body: JSON.stringify({
        preferredChannel,
        whatsappOptIn,
        smsOptIn,
        emailOptIn,
        quietHoursStart,
        quietHoursEnd,
      }),
    });
    if (res.ok) setSaved(true);
  };

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#0B1F3A] tracking-tight">
          Communication Preferences
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Choose WhatsApp/SMS-first delivery for pool schedule changes, gala alerts, and payment
          receipts.
        </p>
      </div>

      <form
        onSubmit={handleSave}
        className="rounded-2xl border border-slate-200 bg-white p-6 space-y-5"
      >
        <div>
          <label className="block text-xs font-semibold text-slate-700">Primary Channel</label>
          <div className="mt-2 grid grid-cols-3 gap-2">
            {['whatsapp', 'sms', 'email'].map((ch) => (
              <button
                key={ch}
                type="button"
                onClick={() => setPreferredChannel(ch)}
                className={`rounded-xl border py-2.5 text-xs font-semibold capitalize ${
                  preferredChannel === ch
                    ? 'border-[#0284C7] bg-sky-50 text-[#0284C7]'
                    : 'border-slate-200 text-slate-600'
                }`}
              >
                {ch}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-3 pt-2 border-t border-slate-100">
          <label className="flex items-center justify-between text-sm text-slate-700">
            <span>WhatsApp Pool Updates &amp; Receipts</span>
            <input
              type="checkbox"
              checked={whatsappOptIn}
              onChange={(e) => setWhatsappOptIn(e.target.checked)}
              className="h-4 w-4 accent-[#0284C7]"
            />
          </label>
          <label className="flex items-center justify-between text-sm text-slate-700">
            <span>SMS Emergency Deck Closures</span>
            <input
              type="checkbox"
              checked={smsOptIn}
              onChange={(e) => setSmsOptIn(e.target.checked)}
              className="h-4 w-4 accent-[#0284C7]"
            />
          </label>
          <label className="flex items-center justify-between text-sm text-slate-700">
            <span>Email Monthly Statements</span>
            <input
              type="checkbox"
              checked={emailOptIn}
              onChange={(e) => setEmailOptIn(e.target.checked)}
              className="h-4 w-4 accent-[#0284C7]"
            />
          </label>
        </div>

        <div className="grid grid-cols-2 gap-4 pt-2 border-t border-slate-100">
          <div>
            <label className="block text-xs font-medium text-slate-700">Quiet Hours Start</label>
            <input
              type="time"
              value={quietHoursStart}
              onChange={(e) => setQuietHoursStart(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700">Quiet Hours End</label>
            <input
              type="time"
              value={quietHoursEnd}
              onChange={(e) => setQuietHoursEnd(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
            />
          </div>
        </div>

        {saved && (
          <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs text-emerald-800">
            Preferences saved to your household profile.
          </div>
        )}

        <button
          type="submit"
          className="rounded-xl bg-[#0B1F3A] px-5 py-2.5 text-xs font-semibold text-white hover:bg-slate-900"
        >
          Save Preferences
        </button>
      </form>
    </div>
  );
}
