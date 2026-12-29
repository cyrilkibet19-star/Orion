import React, { useCallback, useEffect, useState } from 'react';
import { authFetch } from '../lib/firebase';

/** Shared form styles for staff screens. All targets are at least 44px on phones. */
export const inputCls = 'mt-1 w-full min-h-11 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-[#0B1F3A] focus:border-[#0284C7] focus:outline-none disabled:bg-slate-50 disabled:text-slate-500';
export const labelCls = 'block text-xs font-semibold text-slate-700';
export const primary = 'min-h-11 rounded-lg bg-[#0284C7] px-4 text-sm font-semibold text-white disabled:opacity-40';
export const secondary = 'min-h-11 rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 disabled:opacity-40';
export const danger = 'min-h-11 rounded-lg border border-red-300 bg-white px-4 text-sm font-semibold text-red-700 disabled:opacity-40';
export const card = 'rounded-2xl border border-slate-200 bg-white p-4 sm:p-5';
export const chip = (on: boolean) => `min-h-11 rounded-lg border px-3 text-sm font-semibold disabled:opacity-40 ${on ? 'border-[#0284C7] bg-sky-50 text-[#0369A1]' : 'border-slate-300 bg-white text-slate-600'}`;
export const kes = (n: number) => `KES ${n.toLocaleString()}`;
export const digits = (v: string) => v.replace(/\D/g, '');

export const Title: React.FC<{ title: string; text?: string; children?: React.ReactNode }> = ({ title, text, children }) => (
  <div className="flex flex-wrap items-start justify-between gap-3">
    <div className="min-w-0"><h1 className="font-display text-2xl font-bold tracking-tight text-[#0B1F3A]">{title}</h1>{text && <p className="mt-1 text-sm text-slate-600">{text}</p>}</div>
    {children}
  </div>
);
export type Msg = { ok: boolean; text: string } | null;
export const Notice: React.FC<{ msg: Msg }> = ({ msg }) => msg && <p role={msg.ok ? 'status' : 'alert'} className={`rounded-xl border p-3 text-sm ${msg.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-red-200 bg-red-50 text-red-700'}`}>{msg.text}</p>;

/** Loads a staff page and sends its changes, with one place for messages. */
export function usePage<T>(url: string) {
  const [data, setData] = useState<T | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      const res = await authFetch(url);
      const d = await res.json();
      if (res.ok) setData(d); else setMsg({ ok: false, text: d.error || 'Could not load this page.' });
    } catch { setMsg({ ok: false, text: 'Could not load this page. Check your connection.' }); }
  }, [url]);
  useEffect(() => { void load(); }, [load]);
  const send = useCallback(async (method: string, to: string, body: unknown, done: string | ((d: Record<string, unknown>) => string)): Promise<boolean> => {
    setBusy(true); setMsg(null);
    try {
      const res = await authFetch(to, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'That change was not saved.');
      setMsg({ ok: true, text: typeof done === 'function' ? done(d) : done });
      await load();
      return true;
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : 'That change was not saved.' }); return false; }
    finally { setBusy(false); }
  }, [load]);
  return { data, msg, setMsg, busy, load, send };
}
