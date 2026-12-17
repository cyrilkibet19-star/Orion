import React, { useCallback, useEffect, useState } from 'react';
import { authFetch } from '../../lib/firebase';

interface AssessmentItem {
  id: number;
  swimmerId: number;
  coachName: string;
  scheduledFor: string;
  status: string;
  waterConfidence: number;
  buoyancy: number;
  breathing: number;
  bodyPosition: number;
  propulsion: number;
  strokeAbility: number;
  endurance: number;
  safety: number;
  observations: string;
  recommendedProgrammeId: number | null;
  recommendedGroupId: number | null;
}

interface Swimmer {
  id: number;
  firstName: string;
  lastName: string;
  dob: string;
}

interface Programme {
  id: number;
  name: string;
}

interface Group {
  id: number;
  name: string;
  programmeId: number;
}

const CRITERIA: Array<{ key: keyof AssessmentItem; label: string }> = [
  { key: 'waterConfidence', label: '1. Water Confidence' },
  { key: 'buoyancy', label: '2. Buoyancy & Float' },
  { key: 'breathing', label: '3. Rhythmic Breathing' },
  { key: 'bodyPosition', label: '4. Body Position & Streamline' },
  { key: 'propulsion', label: '5. Kick Propulsion' },
  { key: 'strokeAbility', label: '6. Stroke Ability' },
  { key: 'endurance', label: '7. Endurance & Pacing' },
  { key: 'safety', label: '8. Poolside & Deep-Water Safety' },
];

export default function CoachAssessments() {
  const [assessments, setAssessments] = useState<AssessmentItem[]>([]);
  const [swimmers, setSwimmers] = useState<Swimmer[]>([]);
  const [programmes, setProgrammes] = useState<Programme[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [scores, setScores] = useState<Record<string, number>>({
    waterConfidence: 4,
    buoyancy: 4,
    breathing: 3,
    bodyPosition: 4,
    propulsion: 4,
    strokeAbility: 3,
    endurance: 4,
    safety: 5,
  });
  const [observations, setObservations] = useState('');
  const [recProgId, setRecProgId] = useState<number>(1);
  const [recGroupId, setRecGroupId] = useState<number>(1);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await authFetch('/api/coach/workspace');
    const d = await res.json();
    if (res.ok) {
      setAssessments(d.assessments ?? []);
      setSwimmers(d.swimmers ?? []);
      setProgrammes(d.programmes ?? []);
      setGroups(d.groups ?? []);
      const pending = (d.assessments ?? []).find((a: AssessmentItem) => a.status === 'scheduled');
      if (pending && !selectedId) setSelectedId(pending.id);
      if (d.programmes?.[0]) setRecProgId(d.programmes[0].id);
      if (d.groups?.[0]) setRecGroupId(d.groups[0].id);
    }
  }, [selectedId]);

  useEffect(() => {
    load();
  }, [load]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedId) return;
    setNotice(null);
    const res = await authFetch('/api/coach/assessments', {
      method: 'POST',
      body: JSON.stringify({
        assessmentId: selectedId,
        ...scores,
        observations,
        recommendedProgrammeId: recProgId,
        recommendedGroupId: recGroupId,
      }),
    });
    if (res.ok) {
      setNotice('9-criteria assessment submitted for Head Coach placement approval.');
      setObservations('');
      await load();
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#0B1F3A] tracking-tight">
          9-Criteria Digital Assessment Form
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Score all 8 aquatic skills plus qualitative observations and recommended squad placement.
        </p>
      </div>

      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {notice}
        </div>
      )}

      <div className="grid lg:grid-cols-12 gap-6">
        <div className="lg:col-span-4 space-y-3">
          {assessments.map((a) => {
            const sw = swimmers.find((s) => s.id === a.swimmerId);
            const active = selectedId === a.id;
            return (
              <button
                key={a.id}
                type="button"
                onClick={() => setSelectedId(a.id)}
                className={`w-full rounded-xl border p-4 text-left transition-colors ${
                  active
                    ? 'border-[#0284C7] bg-[#0B1F3A] text-white'
                    : 'border-slate-200 bg-white text-slate-900'
                }`}
              >
                <div className={`text-xs ${active ? 'text-cyan-300' : 'text-slate-500'}`}>
                  {a.scheduledFor} · {a.status}
                </div>
                <div className="mt-1 font-semibold">
                  {sw ? `${sw.firstName} ${sw.lastName}` : `Swimmer #${a.swimmerId}`}
                </div>
                <div className={`mt-1 text-xs ${active ? 'text-slate-300' : 'text-slate-500'}`}>
                  {a.coachName}
                </div>
              </button>
            );
          })}
        </div>

        <form
          onSubmit={handleSubmit}
          className="lg:col-span-8 rounded-2xl border border-slate-200 bg-white p-6 space-y-5"
        >
          <h2 className="font-display text-lg font-bold text-[#0B1F3A]">
            Poolside Evaluation Rubric (1–5 Scale)
          </h2>

          <div className="grid sm:grid-cols-2 gap-4">
            {CRITERIA.map((c) => (
              <div key={c.key} className="rounded-xl border border-slate-200 p-3">
                <div className="flex items-center justify-between text-xs font-semibold text-[#0B1F3A]">
                  <span>{c.label}</span>
                  <span className="font-mono-num text-[#0284C7]">{scores[c.key] ?? 3} / 5</span>
                </div>
                <div className="mt-2 grid grid-cols-5 gap-1">
                  {[1, 2, 3, 4, 5].map((val) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setScores((p) => ({ ...p, [c.key]: val }))}
                      className={`h-9 rounded-lg text-xs font-mono-num font-semibold border ${
                        scores[c.key] === val
                          ? 'bg-[#0284C7] border-[#0284C7] text-white'
                          : 'bg-white border-slate-200 text-slate-600'
                      }`}
                    >
                      {val}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700">
              9. Coach Observations &amp; Stroke Notes
            </label>
            <textarea
              rows={3}
              required
              value={observations}
              onChange={(e) => setObservations(e.target.value)}
              placeholder="Summarize breathing symmetry, kick tempo, and lane readiness..."
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Recommended Programme
              </label>
              <select
                value={recProgId}
                onChange={(e) => setRecProgId(Number(e.target.value))}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                {programmes.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Recommended Squad / Group
              </label>
              <select
                value={recGroupId}
                onChange={(e) => setRecGroupId(Number(e.target.value))}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <button
            type="submit"
            disabled={!selectedId}
            className="w-full rounded-xl bg-[#0284C7] py-3 text-sm font-semibold text-white hover:bg-[#0369A1] disabled:opacity-40"
          >
            Submit Assessment (academy.rpc_submit_assessment)
          </button>
        </form>
      </div>
    </div>
  );
}
