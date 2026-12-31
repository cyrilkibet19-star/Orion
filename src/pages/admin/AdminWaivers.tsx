import React from 'react';
import { Link } from 'react-router-dom';
import { Notice, Title, card, kes, primary, secondary, usePage } from '../../components/ui';

interface W { id: number; accountId: number; guardianName: string; accountCode: string; amountKes: number; reason: string; status: string; proposedByEmail: string; decidedByEmail: string; createdAt: string; mine: boolean }
export default function AdminWaivers() {
  const { data, msg, busy, send } = usePage<{ waivers: W[]; canApprove: boolean; allowSelfApproval: boolean }>('/api/admin/finance/waivers');
  if (!data) return <><Notice msg={msg} /><div className="h-48 animate-pulse rounded-2xl bg-slate-200" /></>;
  const open = data.waivers.filter((w) => w.status === 'proposed');
  const done = data.waivers.filter((w) => w.status !== 'proposed');
  const decide = (w: W, approve: boolean) => send('POST', `/api/admin/finance/waivers/${w.id}/decide`, { approve }, approve ? `${kes(w.amountKes)} waived for ${w.guardianName}. Their balance is updated.` : 'Declined. The balance is unchanged.');
  return (
    <div className="space-y-5">
      <Title title="Balance waivers" text="Propose a waiver from a client's page, then approve it here. Staff cannot approve their own; Owner and Superadmin can." />
      <Notice msg={msg} />
      {open.length === 0 && <p className={`${card} text-sm text-slate-600`}>No waivers are waiting.</p>}
      {open.map((w) => (
        <article key={w.id} className={`${card} space-y-3`}>
          <div className="flex items-start justify-between gap-3"><div><Link to={`/admin/clients/${w.accountId}`} className="text-sm font-bold text-[#0284C7]">{w.guardianName} ({w.accountCode})</Link><p className="text-sm text-slate-700">{w.reason}</p><p className="text-xs text-slate-500">Proposed by {w.proposedByEmail}</p></div><span className="whitespace-nowrap font-mono-num text-lg font-bold text-[#0B1F3A]">{kes(w.amountKes)}</span></div>
          {data.canApprove && (w.mine && !data.allowSelfApproval
            ? <div className="flex flex-wrap items-center gap-3"><p className="flex-1 text-sm text-amber-800">You proposed this, so someone else approves it.</p><button type="button" disabled={busy} className={secondary} onClick={() => void decide(w, false)}>Withdraw</button></div>
            : <div className="flex gap-2"><button type="button" disabled={busy} className={secondary} onClick={() => void decide(w, false)}>Decline</button><button type="button" disabled={busy} className={`${primary} flex-1 sm:flex-none`} onClick={() => void decide(w, true)}>Approve waiver</button></div>)}
        </article>
      ))}
      {done.length > 0 && <section className={card}><h2 className="text-sm font-bold text-[#0B1F3A]">Decided</h2><ul className="mt-1 divide-y divide-slate-100 text-sm">{done.map((w) => <li key={w.id} className="flex justify-between gap-3 py-2.5"><span>{w.guardianName}<span className="block text-xs text-slate-500">{w.status} by {w.decidedByEmail}</span></span><span className="font-mono-num font-semibold">{kes(w.amountKes)}</span></li>)}</ul></section>}
    </div>
  );
}
