import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { authFetch } from '../../lib/firebase';
import { useLiveRefresh } from '../../lib/api';
import { PhoneAlerts } from '../../components/PhoneAlerts';

interface Item { id: number; subject: string; message: string; link: string; createdAt: string; unread: boolean }
export default function ParentNotifications() {
  const [data, setData] = useState<{ items: Item[]; pushKey: string | null } | null>(null);
  const [failed, setFailed] = useState(false);
  const [fresh, setFresh] = useState<Set<number>>(new Set()); // stays marked while this page is open
  const load = useCallback(async () => {
    try {
      const res = await authFetch('/api/parent/notifications');
      if (!res.ok) throw new Error();
      const d = await res.json();
      setData(d); setFailed(false);
      setFresh((old) => new Set([...old, ...(d.items as Item[]).filter((x) => x.unread).map((x) => x.id)]));
      if (d.unread > 0) await authFetch('/api/parent/notifications/seen', { method: 'POST' });
    } catch { setFailed(true); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useLiveRefresh(load);
  return (
    <div className="mx-auto max-w-xl space-y-4">
      <h1 className="font-display text-2xl font-bold tracking-tight text-[#0B1F3A]">Notifications</h1>
      {failed && <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Could not load your notifications. Check your connection.</p>}
      {!data && !failed && <div className="h-40 animate-pulse rounded-2xl bg-slate-200" />}
      {data && <PhoneAlerts pushKey={data.pushKey} />}
      {data?.items.length === 0 && <p className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-600">Nothing yet. Reminders and changes appear here.</p>}
      <ul className="space-y-2">
        {data?.items.map((n) => (
          <li key={n.id} className={`rounded-2xl border bg-white p-4 ${fresh.has(n.id) ? 'border-[#0284C7]' : 'border-slate-200'}`}>
            <p className="flex items-start justify-between gap-3 text-sm font-bold text-[#0B1F3A]">{n.subject}{fresh.has(n.id) && <span className="shrink-0 rounded-full bg-[#0284C7] px-2 py-0.5 text-[11px] text-white">New</span>}</p>
            <p className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-700">{n.message}</p>
            <div className="mt-1 flex items-center justify-between gap-3 text-xs text-slate-500"><span>{new Date(n.createdAt).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</span>{n.link && <Link to={n.link} className="inline-flex min-h-11 items-center px-2 text-sm font-semibold text-[#0284C7]">Open</Link>}</div>
          </li>
        ))}
      </ul>
    </div>
  );
}
