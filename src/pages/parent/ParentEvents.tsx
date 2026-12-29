import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Calendar, Clock, MapPin } from 'lucide-react';
import { authFetch } from '../../lib/firebase';
import { apiUrl, useLiveRefresh } from '../../lib/api';
import { DAY_SHORT } from '../../lib/catalog';
import { Flyer, daysText, eventPrice, eventWhen, sessionTime, typeLabel, type PublicEvent } from '../../components/Events';
import { fieldCls, labelCls } from '../../components/SwimmerFields';
import { dateLabel } from '../../shared/billing';
import { dayOfWeekOf } from '../../shared/slots';

interface Swimmer { id: number; firstName: string; lastName: string }
interface Registration { id: number; eventId: number; swimmerId: number; swimmerName: string; sessionName: string; datesJson: string[]; paymentStatus: string }
const PAID: Record<string, string> = { paid: 'paid', unpaid: 'to be paid', free: 'free' };

export default function ParentEvents() {
  const [events, setEvents] = useState<PublicEvent[] | null>(null);
  const [swimmers, setSwimmers] = useState<Swimmer[]>([]);
  const [regs, setRegs] = useState<Registration[]>([]);
  const [open, setOpen] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [cat, ov] = await Promise.all([fetch(apiUrl('/api/public/catalog')).then((r) => r.json()), authFetch('/api/parent/overview').then((r) => r.json())]);
    setEvents(cat.events ?? []);
    setSwimmers(ov.swimmers ?? []);
    setRegs(ov.registrations ?? []);
  }, []);
  useEffect(() => { load().catch(() => setEvents([])); }, [load]);
  useLiveRefresh(() => load().catch(() => {}));

  return (
    <div className="space-y-5">
      <h1 className="font-display text-2xl font-bold tracking-tight text-[#0B1F3A]">Galas, camps and trips</h1>
      {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">{notice} <Link to="/parent/payments" className="font-semibold underline">Payments</Link></p>}
      {events === null && <div className="h-40 animate-pulse rounded-2xl bg-slate-200" />}
      {events?.length === 0 && <p className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-600">Nothing is open right now. New events appear here as soon as Orion adds them.</p>}
      <div className="grid gap-4 md:grid-cols-2">
        {(events ?? []).map((ev) => {
          const mine = regs.filter((r) => r.eventId === ev.id);
          return (
            <article key={ev.id} className="space-y-3 self-start rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
              <div>
                <p className="text-xs font-semibold text-[#0284C7]">{typeLabel(ev.eventType)}</p>
                <h2 className="font-display text-xl font-bold text-[#0B1F3A]">{ev.title}</h2>
                <p className="mt-1 text-sm font-bold text-[#0B1F3A]">{eventPrice(ev)}</p>
              </div>
              <Flyer url={ev.flyerUrl} title={ev.title} />
              <ul className="space-y-1.5 text-sm text-slate-700">
                <li className="flex gap-2"><Calendar className="mt-0.5 h-4 w-4 shrink-0 text-[#0284C7]" />{eventWhen(ev)}{ev.eventType === 'camp' && ev.trainingDays.length > 0 ? `, ${daysText(ev.trainingDays)}` : ''}</li>
                {ev.sessionsJson.map((s) => <li key={s.name} className="flex gap-2"><Clock className="mt-0.5 h-4 w-4 shrink-0 text-[#0284C7]" />{sessionTime(s)}</li>)}
                {ev.venue && <li className="flex gap-2"><MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[#0284C7]" />{ev.venue}</li>}
              </ul>
              {ev.description && <p className="whitespace-pre-wrap text-sm text-slate-600">{ev.description}</p>}
              {ev.transportNotes && <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700">Transport: {ev.transportNotes}</p>}
              <p className="text-xs text-slate-500">Ages {ev.minAge} to {ev.maxAge}. {ev.eligibleProgrammes}.</p>
              {mine.map((r) => <p key={r.id} className="text-sm font-semibold text-emerald-700">{r.swimmerName} is in{r.sessionName && ev.sessionsJson.length > 1 ? `, ${r.sessionName}` : ''}{r.datesJson.length > 0 && ev.eventType === 'camp' ? `, ${r.datesJson.length} day${r.datesJson.length === 1 ? '' : 's'}` : ''} ({PAID[r.paymentStatus] ?? r.paymentStatus})</p>)}
              {open === ev.id
                ? <Register ev={ev} swimmers={swimmers} regs={mine} onCancel={() => setOpen(null)} onDone={async (m) => { setOpen(null); setNotice(m); window.scrollTo({ top: 0 }); await load(); }} />
                : <button type="button" onClick={() => { setNotice(null); setOpen(ev.id); }} disabled={swimmers.length === 0} className="min-h-12 w-full rounded-xl bg-[#0284C7] text-sm font-semibold text-white disabled:opacity-40">{swimmers.length === 0 ? 'Add a swimmer first' : mine.length ? 'Register another' : 'Register'}</button>}
            </article>
          );
        })}
      </div>
    </div>
  );
}

const Register: React.FC<{ ev: PublicEvent; swimmers: Swimmer[]; regs: Registration[]; onCancel: () => void; onDone: (msg: string) => Promise<void> }> = ({ ev, swimmers, regs, onCancel, onDone }) => {
  const isCamp = ev.eventType === 'camp' && (ev.weeks?.length ?? 0) > 0;
  const [swimmerId, setSwimmer] = useState(swimmers.find((s) => !regs.some((r) => r.swimmerId === s.id))?.id ?? swimmers[0]!.id);
  const [sessionName, setSession] = useState(ev.sessionsJson[0]?.name ?? '');
  const [weeks, setWeeks] = useState<string[]>([]);
  const [dates, setDates] = useState<string[]>([]);
  const [consent, setConsent] = useState(false);
  const [price, setPrice] = useState<{ total: number | null; error: string | null }>({ total: isCamp ? null : ev.feeKes, error: null });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const full = ev.sessionsJson.find((s) => s.name === sessionName)?.fullDates ?? [];
  const body = { eventId: ev.id, swimmerId, sessionName, weeks, dates };
  const key = JSON.stringify(body);
  const latest = useRef('');
  useEffect(() => {
    latest.current = key;
    if (!isCamp) return;
    if (weeks.length + dates.length === 0) { setPrice({ total: null, error: null }); return; }
    authFetch('/api/parent/events/quote', { method: 'POST', body: key }).then(async (r) => {
      const d = await r.json();
      if (latest.current === key) setPrice(r.ok ? { total: d.totalKes, error: null } : { total: null, error: d.error });
    }).catch(() => {});
  }, [key, isCamp, weeks.length, dates.length]);
  const flip = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  const submit = async () => {
    setBusy(true); setError(null);
    try {
      const res = await authFetch('/api/parent/events/register', { method: 'POST', body: JSON.stringify({ ...body, consentSigned: consent, expectedTotalKes: price.total }) });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Could not register.');
      await onDone(`${d.registration.swimmerName} is registered for ${ev.title}.${d.invoice ? ` KES ${d.invoice.amountKes.toLocaleString()} is on your balance.` : ''}`);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not register.'); setBusy(false); }
  };
  const chip = (on: boolean) => `min-h-11 rounded-lg border px-3 text-sm font-semibold disabled:opacity-40 ${on ? 'border-[#0284C7] bg-sky-50 text-[#0369A1]' : 'border-slate-300 bg-white text-slate-700'}`;

  return (
    <div className="space-y-4 rounded-xl border border-sky-200 bg-sky-50/40 p-3">
      <label className={labelCls}>Swimmer
        <select className={fieldCls} value={swimmerId} onChange={(e) => setSwimmer(Number(e.target.value))}>{swimmers.map((s) => <option key={s.id} value={s.id}>{s.firstName} {s.lastName}</option>)}</select>
      </label>
      {ev.sessionsJson.length > 1 && (
        <fieldset><legend className={labelCls}>Session</legend>
          <div className="mt-1 grid gap-2">{ev.sessionsJson.map((s) => <button key={s.name} type="button" aria-pressed={sessionName === s.name} onClick={() => { setSession(s.name); setWeeks([]); setDates([]); }} className={chip(sessionName === s.name)}>{sessionTime(s)}</button>)}</div>
        </fieldset>
      )}
      {isCamp && ev.weeks!.map((w, i) => (
        <fieldset key={w.monday} className="space-y-2">
          <legend className={labelCls}>Week {i + 1}, from {dateLabel(w.dates[0]!)}</legend>
          <button type="button" aria-pressed={weeks.includes(w.monday)} disabled={w.dates.some((d) => full.includes(d))} onClick={() => { setWeeks(flip(weeks, w.monday)); setDates(dates.filter((d) => !w.dates.includes(d))); }} className={`${chip(weeks.includes(w.monday))} w-full`}>Whole week</button>
          {!weeks.includes(w.monday) && (
            <div className="flex flex-wrap gap-2">{w.dates.map((d) => <button key={d} type="button" aria-pressed={dates.includes(d)} disabled={full.includes(d)} onClick={() => setDates(flip(dates, d))} className={chip(dates.includes(d))}>{DAY_SHORT[dayOfWeekOf(d)]} {Number(d.slice(8))}{full.includes(d) ? ' full' : ''}</button>)}</div>
          )}
        </fieldset>
      ))}
      <label className="flex min-h-11 items-start gap-3 text-sm text-slate-700">
        <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-[#0284C7]" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
        I agree to my swimmer taking part, including travel and first aid if needed.
      </label>
      {price.error && <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{price.error}</p>}
      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={onCancel} className="min-h-12 rounded-xl border border-slate-300 bg-white px-5 text-sm font-semibold text-slate-700">Cancel</button>
        <button type="button" disabled={busy || !consent || price.total === null} onClick={submit} className="min-h-12 flex-1 rounded-xl bg-[#0284C7] px-3 text-sm font-semibold text-white disabled:opacity-40">{busy ? 'Registering…' : price.total === null ? 'Choose days' : price.total === 0 ? 'Register, free' : `Register, KES ${price.total.toLocaleString()}`}</button>
      </div>
    </div>
  );
};
