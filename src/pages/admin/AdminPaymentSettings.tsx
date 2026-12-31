import React, { useCallback, useEffect, useState } from 'react';
import { secondary } from '../../components/ui';
import { AlertTriangle, Check, ShieldCheck } from 'lucide-react';
import { authFetch } from '../../lib/firebase';
import { CHANNEL_TYPES, buildPaymentInstructions, channelLabel, validatePaymentChannel, type ChannelType } from '../../shared/paymentChannel';

interface Channel {
  id: number; branchId: number | null; channelType: ChannelType; shortcode: string; accountNumber: string; displayName: string; bankName: string; instructions: string; visible: boolean;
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
  const [name, setName] = useState('');
  const [bank, setBank] = useState('');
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
      const res = await authFetch('/api/admin/payment-channels', { method: 'POST', body: JSON.stringify({ branchId: scope || null, channelType: type, shortcode: code, accountNumber: account, displayName: name, bankName: bank }) });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Could not submit the change.');
      setNotice(data?.selfApprovalAllowed ? 'Submitted. Tap Activate below to make it live.' : 'Change submitted. It takes effect once a second approver activates it.');
      setCode(''); setAccount(''); setName(''); setBank('');
      load();
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not submit the change.'); }
    finally { setBusy(false); }
  };
  const decide = async (c: Channel, decision: 'approve' | 'reject') => {
    let reason = '';
    if (decision === 'reject') { reason = window.prompt('Reason for rejecting this change?') ?? ''; if (reason.trim().length < 3) return; }
    else if (!window.confirm(`Activate ${channelLabel(c.channelType)} ${c.shortcode}? It replaces the current ${channelLabel(c.channelType)} there, and families can pay to it straight away.`)) return;
    const res = await authFetch(`/api/admin/payment-channels/${c.id}/decide`, { method: 'POST', body: JSON.stringify({ decision, reason }) });
    const d = await res.json();
    if (!res.ok) setError(d.error || 'Could not record the decision.'); else { setError(null); setNotice(decision === 'approve' ? 'Activated. Parents now see the new payment details.' : 'Change rejected.'); }
    load();
  };

  const show = async (c: Channel, visible: boolean) => {
    if (!visible && data && data.channels.filter((x) => x.status === 'active' && x.visible).length === 1 && !window.confirm('This is the only payment method families can see. Hide it anyway?')) return;
    setError(null); setNotice(null);
    const res = await authFetch(`/api/admin/payment-channels/${c.id}/visibility`, { method: 'POST', body: JSON.stringify({ visible }) });
    if (!res.ok) setError((await res.json()).error || 'Not saved.'); else setNotice(visible ? 'Families can see it now.' : 'Hidden from families.');
    load();
  };

  if (!data) return <p className="text-sm text-slate-500">{error ?? 'Loading payment settings…'}</p>;
  const venueName = (id: number | null) => (id === null ? 'All venues (default)' : (data.branches.find((b) => b.id === id)?.name ?? `Venue ${id}`));
  const active = data.channels.filter((c) => c.status === 'active');
  const pending = data.channels.filter((c) => c.status === 'pending');
  const history = data.channels.filter((c) => c.status === 'retired' || c.status === 'rejected').slice(0, 8);
  const checked = validatePaymentChannel({ channelType: type, shortcode: code, accountNumber: account, displayName: name, bankName: bank });
  const previewOk = !!checked.value;
  const preview = checked.value ? buildPaymentInstructions(checked.value, 'OA-1042') : null;
  const field = 'mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0284C7] focus:outline-none';

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-xl font-bold text-[#0B1F3A]">Payment settings</h1>
        <p className="text-sm text-slate-600">How families pay Orion. Add as many as you use, then choose which ones families see. Pool charges and shop orders are not paid here.</p>
      </div>
      {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
      {notice && <p role="status" className="flex items-center gap-2 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800"><Check className="h-4 w-4" />{notice}</p>}

      <section className="grid gap-3 sm:grid-cols-2">
        {active.length === 0 && <p className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 sm:col-span-2"><AlertTriangle className="mr-1 inline h-4 w-4" />No payment method is active. Families see “payment details are being set up”. Add one below.</p>}
        {active.map((c) => (
          <div key={c.id} className={`rounded-2xl border bg-white p-4 ${c.visible ? 'border-emerald-200' : 'border-slate-200'}`}>
            <div className="flex items-center justify-between"><span className="text-xs font-semibold text-slate-500">{venueName(c.branchId)}</span><span className={`rounded px-2 py-0.5 text-[11px] font-semibold ${c.visible ? STATUS_STYLE['active'] : STATUS_STYLE['retired']}`}>{c.visible ? 'Families see this' : 'Hidden'}</span></div>
            <div className="mt-2 text-xs text-slate-500">{channelLabel(c.channelType)}</div>
            <div className="font-mono-num text-2xl font-bold text-[#0B1F3A]">{c.shortcode}</div>
            {c.channelType === 'paybill' && <div className="text-xs text-slate-500">Account number: {c.accountNumber || 'each family’s Orion code'}</div>}
            {(c.bankName || c.displayName) && <div className="text-xs text-slate-500">{[c.bankName, c.displayName].filter(Boolean).join(', ')}</div>}
            {(c.branchId !== null || data.canEditOrgDefault) && <button type="button" className={`${secondary} mt-3 w-full`} onClick={() => void show(c, !c.visible)}>{c.visible ? 'Hide from families' : 'Show to families'}</button>}
            <div className="mt-2 text-[11px] text-slate-500">Activated by {c.approvedByEmail || c.proposedByEmail}</div>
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
                    {blocked && <span className="text-xs text-amber-800">You proposed this, so the owner must activate it.</span>}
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
          <h2 className="font-display text-sm font-bold text-[#0B1F3A]">Add or change a payment method</h2>
          <label className="block text-xs font-semibold text-slate-600">Applies to
            <select className={field} value={scope} onChange={(e) => setScope(Number(e.target.value))}>
              {data.canEditOrgDefault && <option value={0}>All venues (default)</option>}
              {data.branches.map((b) => <option key={b.id} value={b.id}>{b.name} only</option>)}
            </select>
          </label>
          <fieldset><legend className="text-xs font-semibold text-slate-600">Method</legend>
            <div className="mt-1 grid grid-cols-2 gap-2">
              {CHANNEL_TYPES.map((t) => (
                <label key={t} className={`cursor-pointer rounded-lg border p-3 text-sm ${type === t ? 'border-[#0284C7] bg-sky-50 ring-1 ring-[#0284C7]' : 'border-slate-200'}`}>
                  <input type="radio" name="ch" className="sr-only" checked={type === t} onChange={() => { setType(t); setCode(''); }} />
                  <div className="font-semibold text-[#0B1F3A]">{channelLabel(t)}</div>
                  <div className="text-xs text-slate-500">{{ till: 'One till number.', paybill: 'Business and account number.', send_money: 'M-Pesa to a phone.', bank: 'Bank account.' }[t]}</div>
                </label>
              ))}
            </div>
          </fieldset>
          <label className="block text-xs font-semibold text-slate-600">{{ till: 'Till number', paybill: 'Business number', send_money: 'Phone number', bank: 'Account number' }[type]}
            <input className={field} inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, { till: 7, paybill: 7, send_money: 10, bank: 20 }[type]))} placeholder={type === 'send_money' ? '0712345678' : type === 'bank' ? '' : '5 to 7 digits'} required />
          </label>
          {type === 'bank' && <label className="block text-xs font-semibold text-slate-600">Bank and branch<input className={field} maxLength={80} value={bank} onChange={(e) => setBank(e.target.value)} required /></label>}
          {(type === 'bank' || type === 'send_money') && <label className="block text-xs font-semibold text-slate-600">Name it is registered to<input className={field} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} required /><span className="mt-1 block font-normal text-slate-500">Families check this name before they send money.</span></label>}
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
          ) : <p className="mt-2 rounded-xl border border-dashed border-slate-300 p-4 text-sm text-slate-500">Fill in the details to see what families will read.</p>}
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
