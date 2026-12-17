import React, { useCallback, useEffect, useState } from 'react';
import { authFetch } from '../../lib/firebase';
import { useAuth } from '../../lib/authContext';
import { TrainingScheduleCard } from '../../components/TrainingScheduleCard';

interface TrainingData {
  groups: Array<{
    id: number;
    branchId: number;
    programmeId: number;
    name: string;
    coachName: string;
    scheduleDay: string;
    scheduleTime: string;
    laneInfo: string;
    capacity: number;
    enrolledCount: number;
  }>;
  programmes: Array<{ id: number; name: string }>;
}

export default function AdminTraining() {
  const { selectedBranchId } = useAuth();
  const [data, setData] = useState<TrainingData | null>(null);
  const [name, setName] = useState('');
  const [programmeId, setProgrammeId] = useState(1);
  const [coachName, setCoachName] = useState('Coach Grace Wanjiku');
  const [scheduleDay, setScheduleDay] = useState('Mon, Thu & Sat');
  const [scheduleTime, setScheduleTime] = useState('4:30 PM (Mon/Thu) · 9:30 AM (Sat)');
  const [laneInfo, setLaneInfo] = useState('Lanes 1–2');

  const load = useCallback(async () => {
    const res = await authFetch('/api/admin/training');
    const d = await res.json();
    if (res.ok) setData(d);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await authFetch('/api/admin/training/groups', {
      method: 'POST',
      body: JSON.stringify({
        branchId: selectedBranchId || 1,
        programmeId,
        name,
        coachName,
        scheduleDay,
        scheduleTime,
        laneInfo,
        capacity: 12,
      }),
    });
    if (res.ok) {
      setName('');
      await load();
    }
  };

  const groups = (data?.groups ?? []).filter(
    (g) => !selectedBranchId || g.branchId === selectedBranchId,
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#0B1F3A] tracking-tight">
          Timetables &amp; Squad Groups
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Branch lane allocations, capacity caps, and coach assignments.
        </p>
      </div>

      <TrainingScheduleCard compact />

      <form
        onSubmit={handleCreate}
        className="rounded-2xl border border-slate-200 bg-white p-5 grid sm:grid-cols-2 lg:grid-cols-7 gap-3 items-end"
      >
        <input
          required
          placeholder="Group name (e.g. Orion Sirius)"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
        />
        <select
          value={programmeId}
          onChange={(e) => setProgrammeId(Number(e.target.value))}
          className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
        >
          {(data?.programmes ?? []).map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <input
          value={coachName}
          onChange={(e) => setCoachName(e.target.value)}
          placeholder="Coach"
          className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
        />
        <input
          value={scheduleDay}
          onChange={(e) => setScheduleDay(e.target.value)}
          placeholder="Days (3x weekly)"
          className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
        />
        <input
          value={scheduleTime}
          onChange={(e) => setScheduleTime(e.target.value)}
          placeholder="Times"
          className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
        />
        <input
          value={laneInfo}
          onChange={(e) => setLaneInfo(e.target.value)}
          placeholder="Lanes"
          className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
        />
        <button
          type="submit"
          className="rounded-lg bg-[#0B1F3A] py-2 px-4 text-xs font-semibold text-white"
        >
          Add Group
        </button>
      </form>

      <div className="grid md:grid-cols-2 gap-4">
        {groups.map((g) => (
          <div key={g.id} className="rounded-2xl border border-slate-200 bg-white p-5">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>{g.scheduleDay} · {g.scheduleTime}</span>
              <span className="font-mono-num font-semibold text-[#0284C7]">
                {g.enrolledCount} / {g.capacity} swimmers
              </span>
            </div>
            <h2 className="mt-1 font-display text-lg font-bold text-[#0B1F3A]">{g.name}</h2>
            <div className="mt-1 text-xs text-slate-600">
              {g.coachName} · {g.laneInfo}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
