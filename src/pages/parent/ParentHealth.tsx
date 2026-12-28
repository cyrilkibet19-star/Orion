import React, { useCallback, useEffect, useState } from 'react';
import { HeartPulse } from 'lucide-react';
import { authFetch } from '../../lib/firebase';
import { useLiveRefresh } from '../../lib/api';
import { MedicalEditor } from '../../components/MedicalEditor';
import type { MedicalInput } from '../../shared/onboarding';

interface Data {
  swimmers: Array<{ id: number; firstName: string; lastName: string }>;
  swimmerMedical?: Array<MedicalInput & { swimmerId: number; updatedAt: string }>;
}

export default function ParentHealth() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      const res = await authFetch('/api/parent/overview');
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Could not load.');
      setData(d); setError(null);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load.'); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useLiveRefresh(() => { if (editing === null) void load(); });

  if (!data) return error ? <p className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</p> : <div className="h-48 animate-pulse rounded-2xl bg-slate-200" />;
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-[#0B1F3A]">Health information</h1>
        <p className="mt-1 text-sm text-slate-600">Update this whenever something changes. Authorised Orion staff see the new details straight away.</p>
      </div>
      {saved && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">{saved}'s health information is updated.</p>}
      {data.swimmers.length === 0 && <p className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600">Add your swimmers during sign-up first.</p>}
      {data.swimmers.map((s) => {
        const m = data.swimmerMedical?.find((x) => x.swimmerId === s.id) ?? null;
        return (
          <section key={s.id} className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className="flex items-center gap-2 font-display text-base font-bold text-[#0B1F3A]"><HeartPulse className="h-4 w-4 text-[#0284C7]" />{s.firstName} {s.lastName}</h2>
              {editing !== s.id && <button type="button" onClick={() => { setEditing(s.id); setSaved(null); }} className="min-h-11 rounded-lg border border-[#0284C7] px-4 text-xs font-semibold text-[#0284C7]">Update</button>}
            </div>
            {editing === s.id ? (
              <MedicalEditor initial={m} onCancel={() => setEditing(null)} onSave={async (v) => {
                const res = await authFetch(`/api/parent/swimmers/${s.id}/medical`, { method: 'PUT', body: JSON.stringify(v) });
                const d = await res.json();
                if (!res.ok) return d.error ?? 'Could not save.';
                setEditing(null); setSaved(s.firstName); await load();
                return null;
              }} />
            ) : m ? (
              <dl className="grid gap-3 text-sm sm:grid-cols-3">
                {([['Allergies', m.allergies], ['Conditions', m.conditions], ['Medication', m.medications]] as const).map(([k, v]) => <div key={k}><dt className="text-xs text-slate-500">{k}</dt><dd className="font-medium text-[#0B1F3A]">{v}</dd></div>)}
                {m.notes && <div className="sm:col-span-3"><dt className="text-xs text-slate-500">In an emergency</dt><dd className="font-medium text-[#0B1F3A]">{m.notes}</dd></div>}
                <p className="text-xs text-slate-500 sm:col-span-3">Last updated {new Date(m.updatedAt).toLocaleDateString()}</p>
              </dl>
            ) : <p className="text-sm text-amber-800">Nothing recorded yet. Please add it.</p>}
          </section>
        );
      })}
    </div>
  );
}
