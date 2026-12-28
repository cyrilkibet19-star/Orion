import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Check, ShieldCheck } from 'lucide-react';
import { authFetch } from '../../lib/firebase';
import { buildPaymentInstructions, channelLabel, type ChannelType } from '../../shared/paymentChannel';

interface Channel {
  id: number; branchId: number | null; channelType: ChannelType; shortcode: string; accountNumber: string; displayName: string; instructions: string;
  status: string; proposedByEmail: string; approvedByEmail: string; decisionReason: string; proposedAt: string; activatedAt: string | null;
}
interface Data {
  channels: Channel[]; branches: Array<{ id: number; name: string }>; canApprove: boolean; canEditOrgDefault: boolean; selfApprovalAllowed: boolean; me: string;
}

const STATUS_STYLE: Record<string, string> = {
  active: 'bg-emerald-100 text-emerald-800', pending: 'bg-amber-100 text-amber-800', retired: 'bg-slate-200 text-slate-600', rejected: 'bg-rose-100 text-rose-800',
};

export default function AdminPaymentSettings() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [scope, setScope] = useState(0);
  const [type, setType] = useState<ChannelType>('till');
  const [code, setCode] = useState('');
  const [account, setAccount] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await authFetch('/api/admin/payment-channels');
    const d = await res.json();
    if (!res.ok) return setError(d.error || 'Unable to load payment settings.');
    setData(d);
    setScope((s) => (s === 0 && !d.canEditOrgDefault ? (d.branches[0]?.id ?? 0) : s));
  }, []);
  useEffect(() => { load(); }, [load]);

  const propose = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null); setNotice(null);
    try {
      const res = await authFetch('/api/admin/payment-channels', { method: 'POST', body: JSON.stringify({ branchId: scope || null, channelType: type, shortcode: code, ...(type === 'paybill' ? { accountNumber: account } : {}) }) });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Could not submit the change.');
      setNotice(data?.selfApprovalAllowed ? 'Submitted. Press Activate below to make it live.' : 'Change submitted. It takes effect once a second approver activates it.');
      setCode(''); setAccount('');
      load();
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not submit the change.'); }
    finally { setBusy(false); }
  };
  const decide = async (c: Channel, decision: 'approve' | 'reject') => {
    let reason = '';
    if (decision === 'reject') { reason = window.prompt('Reason for rejecting this change?') ?? ''; if (reason.trim().length < 3) return; }
    else if (!window.confirm(`Activate ${channelLabel(c.channelType)} ${c.shortcode}? Parents will be told to pay here immediately.`)) return;
    const res = await authFetch(`/api/admin/payment-channels/${c.id}/decide`, { method: 'POST', body: JSON.stringify({ decision, reason }) });
    const d = await res.json();
    if (!res.ok) setError(d.error || 'Could not record the decision.'); else { setError(null); setNotice(decision === 'approve' ? 'Activated. Parents now see the new payment details.' : 'Change rejected.'); }
    load();
  };

  if (!data) return <p className="text-sm text-slate-500">{error ?? 'Loading payment settings…'}</p>;
  const venueName = (id: number | null) => (id === null ? 'All venues (default)' : (data.branches.find((b) => b.id === id)?.name ?? `Venue ${id}`));
  const active = data.channels.filter((c) => c.status === 'active');
  const pending = data.channels.filter((c) => c.status === 'pending');
  const history = data.channels.filter((c) => c.status === 'retired' || c.status === 'rejected').slice(0, 8);
  const previewOk = /^\d{5,7}$/.test(code.trim());
  const preview = previewOk ? buildPaymentInstructions({ channelType: type, shortcode: code.trim(), accountNumber: type === 'paybill' ? account.trim() : '', displayName: '', instructions: '' }, 'OA-1042') : null;
  const field = 'mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0284C7] focus:outline-none';

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-xl font-bold text-[#0B1F3A]">Payment settings</h1>
        <p className="text-sm text-slate-600">Where parents pay Orion tuition. Pool charges are paid at the venue and never appear here.</p>
      </div>
      {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
      {notice && <p role="status" className="flex items-center gap-2 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800"><Check className="h-4 w-4" />{notice}</p>}

      <section className="grid gap-3 sm:grid-cols-2">
        {active.length === 0 && <p className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 sm:col-span-2"><AlertTriangle className="mr-1 inline h-4 w-4" />No payment channel is active. Parents see “payment details are being set up”. Submit one below.</p>}
        {active.map((c) => (
          <div key={c.id} className="rounded-2xl border border-emerald-200 bg-white p-4">
            <div className="flex items-center justify-between"><span className="text-xs font-semibold text-slate-500">{venueName(c.branchId)}</span><span className={`rounded px-2 py-0.5 text-[11px] font-semibold ${STATUS_STYLE['active']}`}>Active</span></div>
            <div className="mt-2 text-xs text-slate-500">{channelLabel(c.channelType)}</div>
            <div className="font-mono-num text-2xl font-bold text-[#0B1F3A]">{c.shortcode}</div>
            {c.channelType === 'paybill' && <div className="text-xs text-slate-500">Account number: {c.accountNumber || 'each family’s Orion code'}</div>}
            <div className="mt-2 text-[11px] text-slate-400">Activated by {c.approvedByEmail || c.proposedByEmail}</div>
          </div>
        ))}
      </section>

      {pending.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-display text-sm font-bold text-[#0B1F3A]">Waiting for approval</h2>
          {pending.map((c) => {
            const mine = c.proposedByEmail.toLowerCase() === data.me.toLowerCase();
            const blocked = mine && !data.selfApprovalAllowed;
            return (
              <div key={c.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50/60 p-3">
                <div className="text-sm"><b>{channelLabel(c.channelType)} {c.shortcode}</b> for {venueName(c.branchId)}<div className="text-xs text-slate-500">Proposed by {c.proposedByEmail}</div></div>
                {data.canApprove ? (
                  <div className="flex items-center gap-2">
                    {blocked && <span className="text-xs text-amber-800">Another approver must activate this.</span>}
                    <button type="button" disabled={blocked} onClick={() => decide(c, 'approve')} className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40">Activate</button>
                    <button type="button" onClick={() => decide(c, 'reject')} className="rounded-lg border border-rose-300 px-3 py-1.5 text-xs font-semibold text-rose-700">Reject</button>
                  </div>
                ) : <span className="text-xs text-slate-500">Owner approval needed</span>}
              </div>
            );
          })}
        </section>
      )}

      <form onSubmit={propose} className="grid gap-5 rounded-2xl border border-slate-200 bg-white p-5 lg:grid-cols-2">
        <div className="space-y-3">
          <h2 className="font-display text-sm font-bold text-[#0B1F3A]">Change payment channel</h2>
          <label className="block text-xs font-semibold text-slate-600">Applies to
            <select className={field} value={scope} onChange={(e) => setScope(Number(e.target.value))}>
              {data.canEditOrgDefault && <option value={0}>All venues (default)</option>}
              {data.branches.map((b) => <option key={b.id} value={b.id}>{b.name} only</option>)}
            </select>
          </label>
          <fieldset><legend className="text-xs font-semibold text-slate-600">Channel</legend>
            <div className="mt-1 grid grid-cols-2 gap-2">
              {(['paybill', 'till'] as const).map((t) => (
                <label key={t} className={`cursor-pointer rounded-lg border p-3 text-sm ${type === t ? 'border-[#0284C7] bg-sky-50 ring-1 ring-[#0284C7]' : 'border-slate-200'}`}>
                  <input type="radio" name="ch" className="sr-only" checked={type === t} onChange={() => setType(t)} />
                  <div className="font-semibold text-[#0B1F3A]">{channelLabel(t)}</div>
                  <div className="text-xs text-slate-500">{t === 'till' ? 'One till number.' : 'Business number and account number.'}</div>
                </label>
              ))}
            </div>
          </fieldset>
          <label className="block text-xs font-semibold text-slate-600">{type === 'till' ? 'Till number' : 'Business number'}
            <input className={field} inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 7))} placeholder="5 to 7 digits" required />
          </label>
          {type === 'paybill' && (
            <label className="block text-xs font-semibold text-slate-600">Account number
              <input className={field} value={account} maxLength={20} onChange={(e) => setAccount(e.target.value)} placeholder="Blank = each family’s Orion code" />
              <span className="mt-1 block font-normal text-slate-500">Leave blank so payments match to families automatically. Fill it in only if your bank gives you one fixed account number.</span>
            </label>
          )}
          <button type="submit" disabled={busy || !previewOk} className="rounded-lg bg-[#0B1F3A] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-40">{busy ? 'Submitting…' : 'Submit for approval'}</button>
          <p className="flex items-start gap-1.5 text-xs text-slate-500"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#0284C7]" />Changing where money is paid is high risk, so {data.selfApprovalAllowed ? 'it is confirmed in a second step' : 'a second owner must activate it'}. Every step is audit-logged.</p>
        </div>
        <div>
          <h2 className="font-display text-sm font-bold text-[#0B1F3A]">What parents will see</h2>
          {preview ? (
            <div className="mt-2 space-y-3 rounded-xl bg-slate-50 p-4 text-sm">
              <div className="font-semibold text-[#0B1F3A]">{preview.title}</div>
              <div className="grid grid-cols-2 gap-2">{preview.fields.map((f) => <div key={f.key} className="rounded-lg border border-slate-200 bg-white p-2"><div className="text-[11px] text-slate-500">{f.label}</div><div className="font-mono-num font-bold">{f.value}</div></div>)}</div>
              <ol className="list-decimal space-y-1 pl-5 text-slate-700">{preview.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
              <p className="text-xs text-amber-800">{preview.note}</p>
            </div>
          ) : <p className="mt-2 rounded-xl border border-dashed border-slate-300 p-4 text-sm text-slate-500">Enter a 5 to 7 digit number to preview the parent instructions.</p>}
        </div>
      </form>

      {history.length > 0 && (
        <section><h2 className="mb-2 font-display text-sm font-bold text-[#0B1F3A]">History</h2>
          <ul className="space-y-1 text-sm">{history.map((c) => <li key={c.id} className="flex flex-wrap items-center gap-2 text-slate-600"><span className={`rounded px-2 py-0.5 text-[11px] font-semibold ${STATUS_STYLE[c.status]}`}>{c.status}</span>{channelLabel(c.channelType)} {c.shortcode} · {venueName(c.branchId)}{c.decisionReason ? ` · ${c.decisionReason}` : ''}</li>)}</ul>
        </section>
      )}
    </div>
  );
}
