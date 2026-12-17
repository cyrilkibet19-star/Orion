import React, { useCallback, useEffect, useState } from 'react';
import { authFetch } from '../../lib/firebase';

interface AssessmentsData {
  assessments: Array<{
    id: number;
    swimmerId: number;
    branchId: number;
    coachName: string;
    scheduledFor: string;
    status: string;
    waterConfidence: number;
    buoyancy: number;
    breathing: number;
    safety: number;
    observations: string;
    recommendedGroupId: number | null;
    waiverReason: string;
  }>;
  swimmers: Array<{
    id: number;
    firstName: string;
    lastName: string;
    enrolmentStatus: string;
  }>;
  groups: Array<{ id: number; name: string; laneInfo: string }>;
}

export default function AdminAssessments() {
  const [data, setData] = useState<AssessmentsData | null>(null);
  const [swimmerId, setSwimmerId] = useState<number>(3);
  const [coachName, setCoachName] = useState('Coach Grace Wanjiku');
  const [scheduledFor, setScheduledFor] = useState('2026-12-19 10:00');
  const [selectedGroups, setSelectedGroups] = useState<Record<number, number>>({});
  const [waivers, setWaivers] = useState<Record<number, string>>({});
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await authFetch('/api/admin/assessments');
    const d = (await res.json()) as AssessmentsData;
    if (res.ok) {
      setData(d);
      const unscheduled = d.swimmers.find((s) => s.enrolmentStatus === 'pending');
      if (unscheduled) setSwimmerId(unscheduled.id);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    setBannerError(null);
    setNotice(null);
    const res = await authFetch('/api/admin/assessments/schedule', {
      method: 'POST',
      body: JSON.stringify({ swimmerId, branchId: 1, coachName, scheduledFor }),
    });
    if (res.ok) {
      setNotice('Assessment scheduled and coach assigned.');
      await load();
    }
  };

  const handleApprovePlacement = async (assessmentId: number, defaultGroupId: number | null) => {
    setBannerError(null);
    setNotice(null);
    const groupId = selectedGroups[assessmentId] ?? defaultGroupId ?? data?.groups[0]?.id ?? 1;
    const waiverReason = waivers[assessmentId] ?? '';

    const res = await authFetch(`/api/admin/assessments/${assessmentId}/approve-placement`, {
      method: 'POST',
      body: JSON.stringify({ groupId, waiverReason }),
    });
    const d = await res.json();
    if (!res.ok) {
      setBannerError(d.error || 'Enrolment rejected by placement gate.');
      return;
    }
    setNotice(`Placement ${d.status} — swimmer enrolled into training group.`);
    await load();
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#0B1F3A] tracking-tight">
          Assessment Control Centre &amp; Placement Gating
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Schedule initial assessments and approve squad placements. Unassessed swimmers cannot be
          enrolled without an authorised waiver.
        </p>
      </div>

      {bannerError && (
        <div className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm font-medium text-red-800">
          {bannerError}
        </div>
      )}
      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
          {notice}
        </div>
      )}

      {/* Schedule Form */}
      <form
        onSubmit={handleSchedule}
        className="rounded-2xl border border-slate-200 bg-white p-5 grid sm:grid-cols-4 gap-3 items-end"
      >
        <div>
          <label className="block text-xs font-medium text-slate-700">Swimmer</label>
          <select
            value={swimmerId}
            onChange={(e) => setSwimmerId(Number(e.target.value))}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
          >
            {(data?.swimmers ?? []).map((s) => (
              <option key={s.id} value={s.id}>
                {s.firstName} {s.lastName} ({s.enrolmentStatus})
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700">Assigned Coach</label>
          <input
            value={coachName}
            onChange={(e) => setCoachName(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700">Date &amp; Time</label>
          <input
            value={scheduledFor}
            onChange={(e) => setScheduledFor(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono-num"
          />
        </div>
        <button
          type="submit"
          className="rounded-lg bg-[#0B1F3A] py-2.5 px-4 text-xs font-semibold text-white hover:bg-slate-900"
        >
          Schedule Assessment
        </button>
      </form>

      {/* Placement Queue */}
      <div className="space-y-4">
        {(data?.assessments ?? []).map((a) => {
          const sw = data?.swimmers.find((s) => s.id === a.swimmerId);
          return (
            <div key={a.id} className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <div className="text-xs text-slate-500">
                    {a.scheduledFor} · {a.coachName} · Status:{' '}
                    <strong className="uppercase text-[#0B1F3A]">{a.status}</strong>
                  </div>
                  <h2 className="mt-0.5 font-display text-lg font-bold text-[#0B1F3A]">
                    {sw ? `${sw.firstName} ${sw.lastName}` : `Swimmer #${a.swimmerId}`}
                  </h2>
                </div>
                {a.status !== 'scheduled' && (
                  <div className="font-mono-num text-xs text-slate-600">
                    Water {a.waterConfidence}/5 · Buoyancy {a.buoyancy}/5 · Breathing {a.breathing}
                    /5 · Safety {a.safety}/5
                  </div>
                )}
              </div>

              {a.observations && <p className="text-xs text-slate-600">{a.observations}</p>}

              {(a.status === 'completed' || a.status === 'scheduled') && (
                <div className="pt-3 border-t border-slate-100 grid sm:grid-cols-3 gap-3 items-center">
                  <select
                    value={selectedGroups[a.id] ?? a.recommendedGroupId ?? data?.groups[0]?.id ?? 1}
                    onChange={(e) =>
                      setSelectedGroups((p) => ({ ...p, [a.id]: Number(e.target.value) }))
                    }
                    className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  >
                    {(data?.groups ?? []).map((g) => (
                      <option key={g.id} value={g.id}>
                        Place into: {g.name}
                      </option>
                    ))}
                  </select>

                  <input
                    value={waivers[a.id] ?? ''}
                    onChange={(e) => setWaivers((p) => ({ ...p, [a.id]: e.target.value }))}
                    placeholder={
                      a.status === 'scheduled'
                        ? 'Authorised waiver reason (if unassessed)...'
                        : 'Optional head coach note...'
                    }
                    className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />

                  <button
                    type="button"
                    onClick={() => handleApprovePlacement(a.id, a.recommendedGroupId)}
                    className="rounded-lg bg-[#0284C7] py-2 px-4 text-xs font-semibold text-white hover:bg-[#0369A1]"
                  >
                    Approve &amp; Activate Enrolment
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
