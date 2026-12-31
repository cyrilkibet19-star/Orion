import React, { useEffect, useState } from 'react';
import { BellRing } from 'lucide-react';
import { canPush, syncPush, turnOffPush, turnOnPush } from '../lib/push';
import { usePWAInstall } from '../lib/pwa';

/** Turns alerts on or off for this phone. With `quiet`, shows only while there is something to turn on. */
export const PhoneAlerts: React.FC<{ pushKey: string | null; quiet?: boolean }> = ({ pushKey, quiet }) => {
  const { isIOS, isInstalled } = usePWAInstall();
  const [on, setOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { syncPush().then(setOn, () => setOn(false)); }, []);
  if (!pushKey || on === null || (quiet && (on || (canPush() && Notification.permission === 'denied')))) return null;
  const needsHome = !canPush() && isIOS && !isInstalled;
  if (!canPush() && !needsHome) return quiet ? null : <p className="text-sm text-slate-600">This browser cannot show phone alerts. Your notifications are still listed here.</p>;
  const flip = async () => {
    setBusy(true); setError(null);
    try { if (on) { await turnOffPush(); setOn(false); } else { await turnOnPush(pushKey); setOn(true); } } catch (e) { setError(e instanceof Error ? e.message : 'Could not change phone alerts.'); }
    setBusy(false);
  };
  return (
    <section aria-label="Phone alerts" className="rounded-2xl border border-sky-300 bg-sky-50 p-4">
      <h2 className="flex items-center gap-2 font-display text-base font-bold text-[#0B1F3A]"><BellRing className="h-4 w-4 text-[#0284C7]" />{on ? 'Phone alerts are on' : 'Get alerts on this phone'}</h2>
      {needsHome ? <p className="mt-1 text-sm text-slate-700">On an iPhone, first tap Share, then Add to Home Screen. Open Orion from there and turn alerts on.</p> : (
        <>
          {!on && <p className="mt-1 text-sm text-slate-700">Know about training, galas, changes and payments even when the app is closed.</p>}
          {error && <p role="alert" className="mt-1 text-sm text-red-700">{error}</p>}
          <button type="button" disabled={busy} onClick={() => void flip()} className={`mt-3 min-h-12 w-full rounded-xl text-sm font-semibold disabled:opacity-40 ${on ? 'border border-slate-300 bg-white text-slate-700' : 'bg-[#0284C7] text-white'}`}>{busy ? 'One moment…' : on ? 'Turn off' : 'Turn on alerts'}</button>
        </>
      )}
    </section>
  );
};
