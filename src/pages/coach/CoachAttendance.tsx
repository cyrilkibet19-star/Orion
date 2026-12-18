import React, { useCallback, useEffect, useState } from 'react';
import { CloudDownload, RefreshCw, Wifi, WifiOff } from 'lucide-react';
import { authFetch } from '../../lib/firebase';
import { CalendarPanel } from '../../components/CalendarBoard';
import { useOnlineStatus } from '../../lib/pwa';
import {
  clearQueuedAttendance,
  enqueueAttendanceUpdate,
  getQueuedAttendance,
  loadOfflineRegisterBundle,
  saveOfflineRegisterBundle,
  type QueuedAttendanceItem,
} from '../../lib/offlineQueue';

interface CoachWorkspace {
  groups: Array<{
    id: number;
    name: string;
    coachName: string;
    scheduleDay: string;
    scheduleTime: string;
    laneInfo: string;
  }>;
  sessions: Array<{
    id: number;
    groupId: number;
    sessionDate: string;
    topic: string;
    coachName: string;
  }>;
  swimmers: Array<{
    id: number;
    firstName: string;
    lastName: string;
    currentGroupId: number | null;
    assessedLevel: string;
  }>;
  attendance: Array<{
    id: number;
    sessionId: number;
    swimmerId: number;
    status: string;
    syncConflictFlag: boolean;
  }>;
}

const ATTENDANCE_CHOICES: Array<'present' | 'absent' | 'excused' | 'late'> = [
  'present',
  'absent',
  'excused',
  'late',
];

export default function CoachAttendance() {
  const browserOnline = useOnlineStatus();
  const [simulatedOffline, setSimulatedOffline] = useState(false);
  const isOnline = browserOnline && !simulatedOffline;

  const [workspace, setWorkspace] = useState<CoachWorkspace | null>(null);
  const [selectedSessionId, setSelectedSessionId] = useState<number>(1);
  const [downloadedAt, setDownloadedAt] = useState<string | null>(null);
  const [queue, setQueue] = useState<QueuedAttendanceItem[]>([]);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);

  const refreshQueue = useCallback(async () => {
    const q = await getQueuedAttendance();
    setQueue(q);
  }, []);

  const loadWorkspace = useCallback(async () => {
    try {
      const res = await authFetch('/api/coach/workspace');
      const data = (await res.json()) as CoachWorkspace;
      if (res.ok) {
        setWorkspace(data);
        if (data.sessions[0]) {
          setSelectedSessionId((prev) => prev || data.sessions[0]!.id);
        }
        const bundle = await saveOfflineRegisterBundle(data);
        setDownloadedAt(bundle.downloadedAt);
      }
    } catch {
      const cached = await loadOfflineRegisterBundle();
      if (cached) {
        setWorkspace(cached.payload as CoachWorkspace);
        setDownloadedAt(cached.downloadedAt);
      }
    }
  }, []);

  useEffect(() => {
    loadWorkspace();
    refreshQueue();
  }, [loadWorkspace, refreshQueue]);

  const handleDownloadRegisters = async () => {
    await loadWorkspace();
    setSyncMessage('Today’s session registers saved to IndexedDB for offline poolside use.');
  };

  const handleSyncQueue = useCallback(async () => {
    if (!isOnline || queue.length === 0) return;
    setSyncing(true);
    setSyncMessage(null);
    try {
      const res = await authFetch('/api/coach/attendance/sync', {
        method: 'POST',
        body: JSON.stringify({ records: queue }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Sync failed');
      await clearQueuedAttendance(queue.map((q) => q.clientUuid));
      await refreshQueue();
      await loadWorkspace();
      setSyncMessage(
        `Synced ${d.syncedCount} record(s). ${
          d.conflictCount > 0 ? `${d.conflictCount} conflict(s) flagged for Admin review.` : ''
        }`,
      );
    } catch (e) {
      setSyncMessage(e instanceof Error ? e.message : 'Sync failed');
    } finally {
      setSyncing(false);
    }
  }, [isOnline, queue, refreshQueue, loadWorkspace]);

  // Auto-sync when returning online
  useEffect(() => {
    if (isOnline && queue.length > 0) {
      handleSyncQueue();
    }
  }, [isOnline, queue.length, handleSyncQueue]);

  const handleMarkAttendance = async (
    swimmerId: number,
    swimmerName: string,
    status: 'present' | 'absent' | 'excused' | 'late',
  ) => {
    const item: QueuedAttendanceItem = {
      clientUuid: crypto.randomUUID(),
      sessionId: selectedSessionId,
      swimmerId,
      swimmerName,
      status,
      recordedAt: new Date().toISOString(),
    };

    if (!isOnline) {
      await enqueueAttendanceUpdate(item);
      await refreshQueue();
      setSyncMessage(`Queued offline (${swimmerName}: ${status}) in IndexedDB.`);
      return;
    }

    try {
      const res = await authFetch('/api/coach/attendance/sync', {
        method: 'POST',
        body: JSON.stringify({ records: [item] }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Failed to save attendance');
      await loadWorkspace();
      setSyncMessage(
        d.conflictCount > 0
          ? `Conflict detected for ${swimmerName} — sent to Admin Sync Conflict Queue.`
          : `Saved ${swimmerName} as ${status}.`,
      );
    } catch {
      await enqueueAttendanceUpdate(item);
      await refreshQueue();
      setSyncMessage('Network unreachable — queued locally in IndexedDB.');
    }
  };

  const activeSession = workspace?.sessions.find((s) => s.id === selectedSessionId);
  const activeGroup = workspace?.groups.find((g) => g.id === activeSession?.groupId);
  const roster = (workspace?.swimmers ?? []).filter(
    (s) => !activeGroup || s.currentGroupId === activeGroup.id || s.currentGroupId !== null,
  );

  return (
    <div className="space-y-6">
      <CalendarPanel fullPath="/coach/calendar" />

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#0B1F3A] tracking-tight">
            Poolside Attendance Register
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Offline-first coach register with client-generated UUIDs and IndexedDB sync queue.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setSimulatedOffline((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
              isOnline
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-amber-300 bg-amber-50 text-amber-900'
            }`}
          >
            {isOnline ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
            <span>{isOnline ? 'Online (Click to Test Offline)' : 'Poolside Offline Mode'}</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadRegisters}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-[#0B1F3A] hover:bg-slate-50"
          >
            <CloudDownload className="h-3.5 w-3.5 text-[#0284C7]" />
            Download Offline Pack
          </button>

          {queue.length > 0 && (
            <button
              type="button"
              disabled={!isOnline || syncing}
              onClick={handleSyncQueue}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0284C7] px-3 py-2 text-xs font-semibold text-white disabled:opacity-40"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
              Sync Queue ({queue.length})
            </button>
          )}
        </div>
      </div>

      {downloadedAt && (
        <div className="text-xs text-slate-500">
          Offline cache synced at {new Date(downloadedAt).toLocaleTimeString()} · Queued updates:{' '}
          <strong className="font-mono-num text-[#0B1F3A]">{queue.length}</strong>
        </div>
      )}

      {syncMessage && (
        <div className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-xs font-medium text-[#0B1F3A]">
          {syncMessage}
        </div>
      )}

      {/* Session Selector */}
      <div className="grid sm:grid-cols-3 gap-3">
        {(workspace?.sessions ?? []).map((sess) => {
          const grp = workspace?.groups.find((g) => g.id === sess.groupId);
          const active = sess.id === selectedSessionId;
          return (
            <button
              key={sess.id}
              type="button"
              onClick={() => setSelectedSessionId(sess.id)}
              className={`rounded-xl border p-4 text-left transition-colors ${
                active
                  ? 'border-[#0284C7] bg-[#0B1F3A] text-white'
                  : 'border-slate-200 bg-white text-slate-900 hover:border-slate-300'
              }`}
            >
              <div className={`text-xs ${active ? 'text-cyan-300' : 'text-slate-500'}`}>
                {grp?.name} · {grp?.scheduleTime}
              </div>
              <div className="mt-1 font-semibold text-sm">{sess.topic}</div>
              <div className={`mt-1 text-xs ${active ? 'text-slate-300' : 'text-slate-500'}`}>
                {grp?.laneInfo}
              </div>
            </button>
          );
        })}
      </div>

      {/* Swimmer Attendance List */}
      <div className="rounded-2xl border border-slate-200 bg-white divide-y divide-slate-100">
        {roster.map((sw) => {
          const queued = queue.find(
            (q) => q.sessionId === selectedSessionId && q.swimmerId === sw.id,
          );
          const saved = workspace?.attendance.find(
            (a) => a.sessionId === selectedSessionId && a.swimmerId === sw.id,
          );
          const currentStatus = queued?.status ?? saved?.status ?? '';

          return (
            <div
              key={sw.id}
              className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div>
                <div className="font-semibold text-sm text-[#0B1F3A]">
                  {sw.firstName} {sw.lastName}
                </div>
                <div className="text-xs text-slate-500">
                  {sw.assessedLevel}
                  {queued && ' · Queued in IndexedDB'}
                  {saved?.syncConflictFlag && ' · Sync conflict flagged'}
                </div>
              </div>

              <div className="grid grid-cols-4 gap-1.5">
                {ATTENDANCE_CHOICES.map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() =>
                      handleMarkAttendance(sw.id, `${sw.firstName} ${sw.lastName}`, st)
                    }
                    className={`min-h-[40px] rounded-lg px-3 py-1.5 text-xs font-semibold capitalize border transition-colors ${
                      currentStatus === st
                        ? st === 'present'
                          ? 'bg-emerald-600 border-emerald-600 text-white'
                          : st === 'absent'
                          ? 'bg-red-600 border-red-600 text-white'
                          : 'bg-[#0284C7] border-[#0284C7] text-white'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
