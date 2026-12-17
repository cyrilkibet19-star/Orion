import React from 'react';
import { CalendarClock } from 'lucide-react';

export const WEEKLY_TRAINING_SLOTS = [
  { day: 'Monday', shortDay: 'Mon', time: '4:30 PM' },
  { day: 'Tuesday', shortDay: 'Tue', time: '4:30 PM' },
  { day: 'Thursday', shortDay: 'Thu', time: '4:30 PM' },
  { day: 'Friday', shortDay: 'Fri', time: '4:30 PM' },
  { day: 'Saturday', shortDay: 'Sat', time: '9:30 AM' },
] as const;

interface TrainingScheduleCardProps {
  compact?: boolean;
}

export function TrainingScheduleCard({ compact = false }: TrainingScheduleCardProps) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div className="max-w-2xl">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#0284C7]">
            <CalendarClock className="h-4 w-4 shrink-0" />
            <span>Important: Training Commitment · Minimum 3 Sessions / Week</span>
          </div>
          <h3 className="mt-1.5 font-display text-lg font-bold text-[#0B1F3A] tracking-tight">
            Three Weekly Training Sessions Required
          </h3>
          {!compact && (
            <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
              Parents are requested to organise schedules so swimmers attend at least{' '}
              <strong className="font-semibold text-[#0B1F3A]">
                three training sessions per week
              </strong>{' '}
              to fast-track physical conditioning, technical development, and overall competition
              readiness.
            </p>
          )}
        </div>
        <div className="text-left sm:text-right shrink-0">
          <div className="font-mono-num text-xl font-bold text-[#0B1F3A]">3+ / wk</div>
          <div className="text-xs text-slate-500">5 deck windows available</div>
        </div>
      </div>

      <div className="mt-5 grid grid-cols-2 sm:grid-cols-5 gap-2.5">
        {WEEKLY_TRAINING_SLOTS.map((slot) => (
          <div
            key={slot.day}
            className="rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5"
          >
            <div className="text-xs font-semibold text-[#0B1F3A]">{slot.day}</div>
            <div className="mt-0.5 font-mono-num text-sm font-bold text-[#0284C7]">
              {slot.time}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
