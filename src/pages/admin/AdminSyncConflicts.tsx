import React, { useCallback, useEffect, useState } from 'react';
import { authFetch } from '../../lib/firebase';

interface ConflictsData {
  conflicts: Array<{
    id: number;
    sessionId: number;
    swimmerId: number;
    status: string;
    recordedByName: string;
    adminOverrideStatus: string;
    adminOverrideReason: string;
    recordedAt: string;
  }>;
  resolvedHistory: Array<{
    id: number;
    swimmerId: number;
    status: string;
    conflictResolvedBy: string;
    conflictResolutionNote: string;
  }>;
  swimmers: Array<{ id: number; firstName: string; lastName: string }>;
  sessions: Array<{ id: number; sessionDate: string; topic: string }>;
}

export default function AdminSyncConflicts() {
  const [data, setData] = useState<ConflictsData | null>(null);
  const [reasons, setReasons] = useState<Record<number, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await authFetch('/api/admin/attendance/conflicts');
    const d = await res.json();
    if (res.ok) setData(d);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleResolve = async (id: number, resolution: 'accept_coach' | 'keep_admin') => {
    setError(null);
    setNotice(null);
    const res = await authFetch(`/api/admin/attendance/conflicts/${id}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ resolution, reason: reasons[id] ?? '' }),
    });
    const d = await res.json();
    if (!res.ok) {
      setError(d.error || 'Failed to resolve conflict');
      return;
    }
    setNotice(`Conflict resolved (${d.record.status}) and written to audit log.`);
    await load();
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#0B1F3A] tracking-tight">
          Offline Attendance Sync Conflict Queue
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Compares Coach offline IndexedDB entries against prior Admin overrides so conflicts are
          resolved explicitly with an audited reason.
        </p>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800">
          {notice}
        </div>
      )}

      {(data?.conflicts ?? []).length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          No unresolved attendance sync conflicts.
        </div>
      ) : (
        <div className="space-y-4">
          {data!.conflicts.map((c) => {
            const sw = data?.swimmers.find((s) => s.id === c.swimmerId);
            const sess = data?.sessions.find((s) => s.id === c.sessionId);
            return (
              <div key={c.id} className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span>
                    {sess?.sessionDate} · {sess?.topic}
                  </span>
                  <span className="font-semibold text-red-700">Sync Conflict Flagged</span>
                </div>
                <h2 className="font-display text-lg font-bold text-[#0B1F3A]">
                  {sw ? `${sw.firstName} ${sw.lastName}` : `Swimmer #${c.swimmerId}`}
                </h2>

                <div className="grid sm:grid-cols-2 gap-4 text-xs">
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <div className="text-slate-500">Coach Offline Entry ({c.recordedByName})</div>
                    <div className="mt-1 text-sm font-bold uppercase text-[#0B1F3A]">
                      {c.status}
                    </div>
                  </div>
                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
                    <div className="text-amber-800">Prior Admin Correction</div>
                    <div className="mt-1 text-sm font-bold uppercase text-amber-950">
                      {c.adminOverrideStatus}
                    </div>
                    <div className="mt-0.5 text-amber-900">{c.adminOverrideReason}</div>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row gap-2.5">
                  <input
                    value={reasons[c.id] ?? ''}
                    onChange={(e) => setReasons((p) => ({ ...p, [c.id]: e.target.value }))}
                    placeholder="Mandatory audited resolution reason..."
                    className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => handleResolve(c.id, 'accept_coach')}
                    className="rounded-lg bg-[#0B1F3A] px-4 py-2 text-xs font-semibold text-white"
                  >
                    Accept Coach Entry
                  </button>
                  <button
                    type="button"
                    onClick={() => handleResolve(c.id, 'keep_admin')}
                    className="rounded-lg bg-[#0284C7] px-4 py-2 text-xs font-semibold text-white"
                  >
                    Keep Admin Entry
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {(data?.resolvedHistory ?? []).length > 0 && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-2">
          <h3 className="font-display text-base font-bold text-[#0B1F3A]">Resolved Conflicts</h3>
          {data!.resolvedHistory.map((h) => {
            const sw = data?.swimmers.find((s) => s.id === h.swimmerId);
            return (
              <div key={h.id} className="text-xs text-slate-600 py-1 border-b border-slate-100">
                <strong>{sw ? `${sw.firstName} ${sw.lastName}` : `#${h.swimmerId}`}</strong> → Final:{' '}
                {h.status} · Resolved by {h.conflictResolvedBy} ({h.conflictResolutionNote})
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
