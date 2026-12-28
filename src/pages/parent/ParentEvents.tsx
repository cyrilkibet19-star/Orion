import { apiUrl, useLiveRefresh } from '../../lib/api';
import React, { useCallback, useEffect, useState } from 'react';
import { Calendar, MapPin, ShieldCheck } from 'lucide-react';
import { authFetch } from '../../lib/firebase';

interface GalaEvent {
  id: number;
  title: string;
  eventType: string;
  eventDate: string;
  venue: string;
  eligibleProgrammes: string;
  minAge: number;
  maxAge: number;
  feeKes: number;
  transportNotes: string;
  capacity: number;
  registeredCount: number;
  description?: string;
}

interface Swimmer {
  id: number;
  firstName: string;
  lastName: string;
  dob: string;
}

interface Registration {
  id: number;
  eventId: number;
  swimmerId: number;
  swimmerName: string;
  paymentStatus: string;
}

export default function ParentEvents() {
  const [events, setEvents] = useState<GalaEvent[]>([]);
  const [swimmers, setSwimmers] = useState<Swimmer[]>([]);
  const [registrations, setRegistrations] = useState<Registration[]>([]);
  const [selectedSwimmer, setSelectedSwimmer] = useState<Record<number, number>>({});
  const [consents, setConsents] = useState<Record<number, boolean>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [cat, ov] = await Promise.all([
      fetch(apiUrl('/api/public/catalog')).then((r) => r.json()),
      authFetch('/api/parent/overview').then((r) => r.json()),
    ]);
    setEvents(cat.events ?? []);
    setSwimmers(ov.swimmers ?? []);
    setRegistrations(ov.registrations ?? []);
  }, []);

  useEffect(() => {
    load().catch(() => {});
  }, [load]);
  useLiveRefresh(() => load().catch(() => {}));

  const handleRegister = async (eventId: number) => {
    setError(null);
    setNotice(null);
    const swimmerId = selectedSwimmer[eventId] ?? swimmers[0]?.id;
    if (!swimmerId) {
      setError('No swimmer available to register.');
      return;
    }
    try {
      const res = await authFetch('/api/parent/events/register', {
        method: 'POST',
        body: JSON.stringify({
          eventId,
          swimmerId,
          consentSigned: Boolean(consents[eventId]),
        }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Registration failed');
      setNotice(
        `Registered ${d.registration.swimmerName}. Invoice ${d.invoice.invoiceNumber} added to Payments.`,
      );
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to register swimmer');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#0B1F3A] tracking-tight">
          Galas, Camps &amp; Swim Clinics
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Age-eligible events with transport notes, event-specific consent, and unified ledger
          billing.
        </p>
      </div>

      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {notice}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {events.length === 0 && (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center text-sm text-slate-600">
          No galas or camps are open right now. New events appear here as soon as the academy publishes them.
        </div>
      )}
      <div className="grid md:grid-cols-2 gap-6">
        {events.map((ev) => {
          const evRegs = registrations.filter((r) => r.eventId === ev.id);
          return (
            <div key={ev.id} className="rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="text-xs text-slate-500">
                    {ev.eventType.toUpperCase()} · Ages {ev.minAge}–{ev.maxAge} ·{' '}
                    {ev.registeredCount}/{ev.capacity} spots
                  </div>
                  <h2 className="mt-1 font-display text-xl font-bold text-[#0B1F3A]">{ev.title}</h2>
                </div>
                <div className="font-mono-num text-base font-bold text-[#0284C7] shrink-0">
                  {ev.feeKes === 0 ? 'Free' : `KES ${ev.feeKes.toLocaleString()}`}
                </div>
              </div>
              {ev.description && <p className="text-sm text-slate-600">{ev.description}</p>}

              <div className="space-y-1.5 text-xs text-slate-600">
                <div className="flex items-center gap-2">
                  <Calendar className="h-3.5 w-3.5 text-[#0284C7]" /> {ev.eventDate}
                </div>
                <div className="flex items-center gap-2">
                  <MapPin className="h-3.5 w-3.5 text-[#0284C7]" /> {ev.venue}
                </div>
                <div>Eligible programmes: {ev.eligibleProgrammes}</div>
                {ev.transportNotes && (
                  <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5 text-slate-700">
                    {ev.transportNotes}
                  </div>
                )}
              </div>

              {evRegs.length > 0 && (
                <div className="text-xs text-emerald-700 font-medium">
                  Registered: {evRegs.map((r) => `${r.swimmerName} (${r.paymentStatus})`).join(', ')}
                </div>
              )}

              <div className="pt-3 border-t border-slate-100 space-y-3">
                <select
                  value={selectedSwimmer[ev.id] ?? swimmers[0]?.id ?? ''}
                  onChange={(e) =>
                    setSelectedSwimmer((p) => ({ ...p, [ev.id]: Number(e.target.value) }))
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                >
                  {swimmers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.firstName} {s.lastName} (DOB {s.dob})
                    </option>
                  ))}
                </select>

                <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(consents[ev.id])}
                    onChange={(e) => setConsents((p) => ({ ...p, [ev.id]: e.target.checked }))}
                    className="mt-0.5 accent-[#0284C7]"
                  />
                  <span>
                    <ShieldCheck className="inline h-3.5 w-3.5 text-[#0284C7] mr-1" />I grant
                    event-specific medical &amp; travel consent for {ev.title}.
                  </span>
                </label>

                <button
                  type="button"
                  onClick={() => handleRegister(ev.id)}
                  className="w-full rounded-xl bg-[#0284C7] py-2.5 text-xs font-semibold text-white hover:bg-[#0369A1]"
                >
                  Register &amp; Invoice Ledger
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
