import React, { useEffect, useState } from 'react';
import { CalendarClock } from 'lucide-react';
import { DAY_ORDER, DAY_SHORT, clock12, useCatalog } from '../lib/catalog';
import { authFetch } from '../lib/firebase';
import { todayInNairobi } from '../shared/slots';

interface Slot { id: number; branchId: number; dayOfWeek: number; startTime: string; status: string; kind: string; effectiveTo: string | null }
interface TrainingScheduleCardProps {
  compact?: boolean;
}

/** Staff only: training times, live from Slots. They must never appear on the public site. */
export function TrainingScheduleCard({ compact = false }: TrainingScheduleCardProps) {
  const catalog = useCatalog();
  const [schedule, setSchedule] = useState<Slot[]>([]);
  useEffect(() => {
    authFetch('/api/staff/slots').then((r) => (r.ok ? r.json() : null)).then((d) => {
      if (d) setSchedule((d.slots as Slot[]).filter((s) => s.status === 'active' && s.kind === 'regular' && (!s.effectiveTo || s.effectiveTo >= todayInNairobi())));
    }).catch(() => {});
  }, []);
  const recommended = catalog?.settings.recommendedSessionsPerWeek ?? 3;
  const venues = (catalog?.branches ?? []).map((b) => ({
    branch: b,
    days: DAY_ORDER.map((d) => ({
      d,
      slots: schedule
        .filter((s) => s.branchId === b.id && s.dayOfWeek === d)
        .sort((x, y) => x.startTime.localeCompare(y.startTime)),
    })).filter((x) => x.slots.length > 0),
  }));
  const any = venues.some((v) => v.days.length > 0);

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div className="max-w-2xl">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#0284C7]">
            <CalendarClock className="h-4 w-4 shrink-0" />
            <span>Training times</span>
          </div>
          <h3 className="mt-1.5 font-display text-lg font-bold text-[#0B1F3A] tracking-tight">
            We recommend {recommended} sessions a week
          </h3>
          {!compact && (
            <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
              Most swimmers progress fastest with{' '}
              <strong className="font-semibold text-[#0B1F3A]">{recommended} sessions per week</strong>.
              You can start with fewer and add sessions at any time.
            </p>
          )}
        </div>
      </div>

      {!any ? (
        <p className="mt-5 text-sm text-slate-500">Training times will be shared shortly.</p>
      ) : (
        <div className="mt-5 space-y-5">
          {venues.filter((v) => v.days.length > 0).map(({ branch, days }) => (
            <div key={branch.id}>
              <div className="text-xs font-semibold tracking-wide text-slate-500">{branch.name.toUpperCase()}</div>
              <div className="mt-2 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
                {days.map(({ d, slots }) => (
                  <div key={d} className="rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
                    <div className="text-xs font-semibold text-[#0B1F3A]">{DAY_SHORT[d]}</div>
                    {slots.map((s) => (
                      <div key={s.id} className="mt-0.5 font-mono-num text-sm font-bold text-[#0284C7]">
                        {clock12(s.startTime)}
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
