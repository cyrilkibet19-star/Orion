import React, { useCallback, useEffect, useState } from 'react';
import { authFetch } from '../../lib/firebase';
import { useAuth } from '../../lib/authContext';

interface AdminEventsData {
  events: Array<{
    id: number;
    title: string;
    eventType: string;
    eventDate: string;
    venue: string;
    eligibleProgrammes: string;
    feeKes: number;
    registeredCount: number;
    capacity: number;
  }>;
  registrations: Array<{
    id: number;
    eventId: number;
    swimmerName: string;
    paymentStatus: string;
  }>;
}

export default function AdminEvents() {
  const { selectedBranchId } = useAuth();
  const [data, setData] = useState<AdminEventsData | null>(null);
  const [title, setTitle] = useState('');
  const [eventDate, setEventDate] = useState('2027-02-14');
  const [venue, setVenue] = useState('Maasai Schools Swimming Pool, Kerarapon');
  const [feeKes, setFeeKes] = useState('4500');
  const [transportNotes, setTransportNotes] = useState('Team bus departs 07:00 AM');

  const load = useCallback(async () => {
    const res = await authFetch('/api/admin/events');
    const d = await res.json();
    if (res.ok) setData(d);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await authFetch('/api/admin/events', {
      method: 'POST',
      body: JSON.stringify({
        branchId: selectedBranchId || 1,
        title,
        eventType: 'gala',
        eventDate,
        venue,
        eligibleProgrammes: 'All Programmes',
        minAge: 5,
        maxAge: 18,
        feeKes: Number(feeKes),
        transportNotes,
        capacity: 50,
      }),
    });
    if (res.ok) {
      setTitle('');
      await load();
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#0B1F3A] tracking-tight">
          Events, Galas &amp; Camps Admin
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Publish galas or holiday swim clinics with eligibility rules and transport logistics.
        </p>
      </div>

      <form
        onSubmit={handleCreate}
        className="rounded-2xl border border-slate-200 bg-white p-5 grid sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end"
      >
        <input
          required
          placeholder="Event title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
        />
        <input
          type="date"
          value={eventDate}
          onChange={(e) => setEventDate(e.target.value)}
          className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
        />
        <input
          placeholder="Venue"
          value={venue}
          onChange={(e) => setVenue(e.target.value)}
          className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
        />
        <input
          type="number"
          placeholder="Fee KES"
          value={feeKes}
          onChange={(e) => setFeeKes(e.target.value)}
          className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono-num"
        />
        <button
          type="submit"
          className="rounded-lg bg-[#0B1F3A] py-2 px-4 text-xs font-semibold text-white"
        >
          Create Event
        </button>
        <input
          placeholder="Transport & accommodation notes"
          value={transportNotes}
          onChange={(e) => setTransportNotes(e.target.value)}
          className="sm:col-span-2 lg:col-span-5 rounded-lg border border-slate-300 px-3 py-2 text-xs"
        />
      </form>

      <div className="grid md:grid-cols-2 gap-4">
        {(data?.events ?? []).map((ev) => {
          const regs = (data?.registrations ?? []).filter((r) => r.eventId === ev.id);
          return (
            <div key={ev.id} className="rounded-2xl border border-slate-200 bg-white p-5 space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>{ev.eventDate} · {ev.venue}</span>
                <span className="font-mono-num font-semibold text-[#0284C7]">
                  KES {ev.feeKes.toLocaleString()}
                </span>
              </div>
              <h2 className="font-display text-lg font-bold text-[#0B1F3A]">{ev.title}</h2>
              <div className="text-xs text-slate-600">
                Registered: {ev.registeredCount} / {ev.capacity}
                {regs.length > 0 && ` (${regs.map((r) => r.swimmerName).join(', ')})`}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
