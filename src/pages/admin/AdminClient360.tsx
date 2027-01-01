import { useLiveRefresh } from '../../lib/api';
import { MedicalEditor } from '../../components/MedicalEditor';
import { STAGE_LABEL, swimmerStatusLabel, type MedicalInput, type OnboardingStage } from '../../shared/onboarding';
import React, { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ExternalLink, Shield } from 'lucide-react';
import { authFetch } from '../../lib/firebase';
import { ClientAccess } from '../../components/ClientAccess';
import { useCapabilities } from '../../lib/authContext';
import { Absences } from '../../components/Absences';
import { PlanManager } from '../../components/TrainingDays';
import { Notice, card, chip, danger, digits, inputCls, kes, labelCls, primary, secondary, type Msg } from '../../components/ui';

interface Client360Data {
  account: {
    id: number;
    accountCode: string;
    guardianName: string;
    guardianPhone: string;
    guardianEmail: string;
    whatsappNumber: string;
    emergencyContactName: string;
    emergencyContactPhone: string;
    onboardingStatus: string;
    inactiveAt: string | null;
    activationRequestedAt: string | null;
  };
  stage: OnboardingStage;
  medicalUpdates: Array<{ swimmerId: number; updatedAt: string; updatedByEmail: string }>;
  swimmers: Array<{
    id: number;
    firstName: string;
    lastName: string;
    dob: string;
    gender: string;
    swimCloudUrl: string;
    assessedLevel: string;
    enrolmentStatus: string;
  }>;
  invoices: Array<{
    id: number;
    invoiceNumber: string;
    description: string;
    amountKes: number;
    paidKes: number;
    waivedKes: number;
    category: string;
    status: string;
  }>;
  balanceKes: number;
  creditKes: number;
  waivers: Array<{ id: number; amountKes: number; status: string }>;
  can: { plan: boolean; charge: boolean; waive: boolean };
}

export default function AdminClient360() {
  const { has } = useCapabilities();
  const { id } = useParams();
  const [data, setData] = useState<Client360Data | null>(null);
  const [medicalBySwimmer, setMedicalBySwimmer] = useState<Record<number, MedicalInput>>({});
  const [auditNotice, setAuditNotice] = useState<string | null>(null);

  const [editing, setEditing] = useState<number | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const load = useCallback(async () => {
    if (!id) return;
    const res = await authFetch(`/api/admin/clients/${id}`);
    const d = await res.json();
    if (res.ok) { setData(d); setLoadError(null); } else setLoadError(d.error ?? 'Could not load this family.');
  }, [id]);
  useEffect(() => { void load().catch(() => setLoadError('Could not load this family.')); }, [load]);
  useLiveRefresh(() => load().catch(() => {}));

  const handleFetchMedical = async (swimmerId: number) => {
    const res = await authFetch(`/api/admin/swimmers/${swimmerId}/medical`);
    const d = await res.json();
    if (res.ok && d.medical) {
      setMedicalBySwimmer((p) => ({ ...p, [swimmerId]: d.medical }));
      setAuditNotice('Your view of this health information was recorded in the audit log.');
    } else setAuditNotice(res.ok ? 'No health information is recorded for this swimmer yet.' : d.error ?? 'Could not open health information.');
  };

  if (!data?.account) {
    if (loadError) return <p className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{loadError}</p>;
    return <div className="h-48 rounded-2xl bg-slate-200 animate-pulse" />;
  }

  const acc = data.account;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <Link to="/admin/inbox" className="text-xs font-semibold text-[#0284C7]">
            ← Back to Inbox
          </Link>
          <h1 className="mt-1 font-display text-2xl font-bold text-[#0B1F3A] tracking-tight">
            {acc.guardianName} ({acc.accountCode})
          </h1>
          <p className="text-xs font-semibold text-[#0284C7]">{STAGE_LABEL[data.stage]}</p>
          <p className="text-xs text-slate-600">
            {acc.guardianPhone} · WhatsApp {acc.whatsappNumber} · Emergency:{' '}
            {acc.emergencyContactName} ({acc.emergencyContactPhone})
          </p>
        </div>
        <Link to={`/admin/clients/${acc.id}/documents`} className="rounded-xl bg-[#0284C7] px-4 py-2.5 text-xs font-semibold text-white">
          Signed documents
        </Link>
        {has('admin:insights') && <Link to={`/admin/swimmers?family=${acc.id}`} className="rounded-xl border border-[#0284C7] px-4 py-2.5 text-xs font-semibold text-[#0284C7]">Sessions and attendance</Link>}
      </div>

      {has('admin:account_approve') && ['inactive', 'approved', 'assessment', 'placed'].includes(data.stage) && <ActiveSwitch acc={acc} reload={load} />}
      <Money data={data} accountId={acc.id} reload={load} />
      {has('admin:client_access') && <ClientAccess accountId={acc.id} name={acc.guardianName} phone={acc.whatsappNumber || acc.guardianPhone} onChanged={() => void load()} />}

      {auditNotice && (
        <div className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-xs font-medium text-[#0B1F3A]">
          {auditNotice}
        </div>
      )}

      {data.can.plan && (
        <section className="space-y-3">
          <h2 className="font-display text-lg font-bold text-[#0B1F3A]">Training days and plan</h2>
          <PlanManager base={`/api/admin/accounts/${acc.id}`} staff onChanged={() => void load()} />
          <Absences base={`/api/admin/accounts/${acc.id}`} />
        </section>
      )}

      <div className="space-y-4">
        <h2 className="font-display text-lg font-bold text-[#0B1F3A]">Swimmers</h2>
        {data.swimmers.map((sw) => {
          const med = medicalBySwimmer[sw.id];
          return (
            <div key={sw.id} className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="font-display text-lg font-bold text-[#0B1F3A]">
                    {sw.firstName} {sw.lastName}
                  </h3>
                  <div className="text-xs text-slate-500">
                    DOB {sw.dob} · {sw.gender} · {sw.assessedLevel} · {swimmerStatusLabel(sw.enrolmentStatus)}
                  </div>
                  {(() => {
                    const u = data.medicalUpdates.find((x) => x.swimmerId === sw.id);
                    return u ? <div className="text-xs text-slate-500">Health information updated {new Date(u.updatedAt).toLocaleDateString()}{u.updatedByEmail ? ` by ${u.updatedByEmail}` : ''}</div> : null;
                  })()}
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  {sw.swimCloudUrl && (
                    <a
                      href={sw.swimCloudUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-[#0284C7]"
                    >
                      SwimCloud <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => handleFetchMedical(sw.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B1F3A] px-3 py-1.5 text-xs font-semibold text-white"
                  >
                    <Shield className="h-3.5 w-3.5 text-cyan-300" />
                    View health information
                  </button>
                </div>
              </div>

              {med && editing === sw.id && (
                <MedicalEditor initial={med} onCancel={() => setEditing(null)} onSave={async (v) => {
                  const res = await authFetch(`/api/admin/swimmers/${sw.id}/medical`, { method: 'PUT', body: JSON.stringify(v) });
                  const d = await res.json();
                  if (!res.ok) return d.error ?? 'Could not save.';
                  setMedicalBySwimmer((p) => ({ ...p, [sw.id]: d.medical }));
                  setEditing(null);
                  await load();
                  return null;
                }} />
              )}
              {med && editing !== sw.id && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 grid sm:grid-cols-3 gap-3 text-xs">
                  <div>
                    <div className="text-slate-500">Allergies</div>
                    <div className="font-semibold text-[#0B1F3A]">{med.allergies}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Conditions</div>
                    <div className="font-semibold text-[#0B1F3A]">{med.conditions}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Medications</div>
                    <div className="font-semibold text-[#0B1F3A]">{med.medications}</div>
                  </div>
                  <div className="sm:col-span-3 text-slate-600">
                    Physician: {med.doctorName || 'N/A'} ({med.doctorPhone || 'N/A'}) · {med.notes}
                  </div>
                  <button type="button" onClick={() => setEditing(sw.id)} className="min-h-11 rounded-lg border border-[#0284C7] bg-white px-4 text-xs font-semibold text-[#0284C7] sm:justify-self-start">Update</button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-5">
        <h2 className="font-display text-base font-bold text-[#0B1F3A]">Charges</h2>
        <div className="mt-3 divide-y divide-slate-100 text-xs">
          {data.invoices.map((inv) => (
            <div key={inv.id} className="py-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <strong className="font-mono-num">{inv.invoiceNumber}</strong> — {inv.description}
              </div>
              <div className="font-mono-num font-semibold">
                Paid KES {inv.paidKes.toLocaleString()} / {inv.amountKes.toLocaleString()} (
                {inv.status.replace(/_/g, ' ')}){inv.waivedKes > 0 && `, waived ${inv.waivedKes.toLocaleString()}`}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Turns the account off when a client leaves, and on again when they come back. */
const ActiveSwitch: React.FC<{ acc: Client360Data['account']; reload: () => Promise<void> }> = ({ acc, reload }) => {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  const off = acc.onboardingStatus === 'inactive';
  const flip = async () => {
    if (!off && !window.confirm(`Make ${acc.guardianName}'s account inactive? They cannot use the app, and their training places go to other families. Money and records stay.`)) return;
    setBusy(true); setMsg(null);
    try {
      const res = await authFetch(`/api/admin/accounts/${acc.id}/active`, { method: 'POST', body: JSON.stringify({ active: off }) });
      if (!res.ok) throw new Error((await res.json()).error || 'That was not saved.');
      setMsg({ ok: true, text: off ? 'Active again. The family has been told.' : 'This account is now inactive.' });
      await reload();
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : 'That was not saved.' }); }
    setBusy(false);
  };
  return (
    <section className={`${off ? card : ''} space-y-2`}>
      <Notice msg={msg} />
      {off && <p className="text-sm text-slate-700"><strong>Account inactive{acc.inactiveAt ? ` since ${new Date(acc.inactiveAt).toLocaleDateString()}` : ''}.</strong>{acc.activationRequestedAt ? ` The family asked to come back on ${new Date(acc.activationRequestedAt).toLocaleDateString()}.` : ''}</p>}
      <button type="button" disabled={busy} className={off ? primary : secondary} onClick={() => void flip()}>{off ? 'Activate account' : 'Make account inactive'}</button>
    </section>
  );
};

const HAND_CHARGES = ['private_coaching', 'other_charge'];

/** Balance, with the actions this person is allowed: add a charge, propose a waiver, cancel a hand-added charge. */
const Money: React.FC<{ data: Client360Data; accountId: number; reload: () => Promise<void> }> = ({ data, accountId, reload }) => {
  const [mode, setMode] = useState<'charge' | 'waive' | null>(null);
  const [kind, setKind] = useState('private_coaching');
  const [amount, setAmount] = useState('');
  const [words, setWords] = useState('');
  const [invoiceId, setInvoice] = useState(0);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  const open = (m: typeof mode) => { setMode(m); setAmount(''); setWords(''); setInvoice(0); setMsg(null); };
  const pending = data.waivers.find((w) => w.status === 'proposed');
  const unpaid = data.invoices.filter((i) => ['issued', 'partially_paid', 'overdue'].includes(i.status));
  const mine = unpaid.filter((i) => HAND_CHARGES.includes(i.category));
  const post = async (url: string, body: object, ok: string) => {
    setBusy(true); setMsg(null);
    try {
      const res = await authFetch(url, { method: 'POST', body: JSON.stringify(body) });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'That was not saved.');
      open(null); setMsg({ ok: true, text: ok }); await reload();
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : 'That was not saved.' }); }
    finally { setBusy(false); }
  };
  return (
    <section className={`${card} space-y-3`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><p className="text-xs text-slate-500">Balance</p><p className="font-mono-num text-2xl font-bold text-[#0B1F3A]">{kes(data.balanceKes)}</p>{data.creditKes > 0 && <p className="text-xs font-semibold text-emerald-700">Credit {kes(data.creditKes)}</p>}</div>
        {!mode && <div className="flex flex-wrap gap-2">
          {data.can.charge && <button type="button" className={primary} onClick={() => open('charge')}>Add a charge</button>}
          {data.can.waive && data.balanceKes > 0 && !pending && <button type="button" className={secondary} onClick={() => open('waive')}>Propose a waiver</button>}
        </div>}
      </div>
      {pending && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">A waiver of {kes(pending.amountKes)} is waiting for approval. <Link to="/admin/finance/waivers" className="font-semibold underline">Open waivers</Link></p>}
      <Notice msg={msg} />
      {mode === 'charge' && (
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void post(`/api/admin/accounts/${accountId}/charges`, { kind, description: words, amountKes: Number(amount) }, 'Added to the balance. The family can see it.'); }}>
          <div className="grid grid-cols-2 gap-2">{([['private_coaching', 'Private coaching'], ['other', 'Other charge']] as const).map(([k, t]) => <button key={k} type="button" aria-pressed={kind === k} className={chip(kind === k)} onClick={() => setKind(k)}>{t}</button>)}</div>
          <div className="grid gap-3 sm:grid-cols-[1fr_12rem]"><label className={labelCls}>What it is for (the family sees this)<input required minLength={3} maxLength={200} className={inputCls} value={words} placeholder={kind === 'private_coaching' ? 'Private coaching, 2 sessions with Coach Ann' : ''} onChange={(e) => setWords(e.target.value)} /></label>
            <label className={labelCls}>Amount (KES)<input required inputMode="numeric" className={inputCls} value={amount} onChange={(e) => setAmount(digits(e.target.value))} /></label></div>
          <div className="flex gap-2"><button type="button" className={secondary} onClick={() => open(null)}>Cancel</button><button type="submit" disabled={busy || !Number(amount)} className={`${primary} flex-1 sm:flex-none`}>Add to balance</button></div>
        </form>
      )}
      {mode === 'waive' && (
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void post(`/api/admin/accounts/${accountId}/waivers`, { amountKes: Number(amount), reason: words, invoiceId: invoiceId || undefined }, 'Waiver proposed. Another approver decides it.'); }}>
          <label className={labelCls}>Take it off<select className={inputCls} value={invoiceId} onChange={(e) => setInvoice(Number(e.target.value))}><option value={0}>The whole balance, oldest first</option>{unpaid.map((i) => <option key={i.id} value={i.id}>{i.description.slice(0, 60)} ({kes(i.amountKes - i.paidKes - i.waivedKes)})</option>)}</select></label>
          <div className="grid gap-3 sm:grid-cols-[1fr_12rem]"><label className={labelCls}>Reason (the family does not see this)<input required minLength={5} maxLength={500} className={inputCls} value={words} onChange={(e) => setWords(e.target.value)} /></label>
            <label className={labelCls}>Amount (KES)<input required inputMode="numeric" className={inputCls} value={amount} onChange={(e) => setAmount(digits(e.target.value))} /></label></div>
          <div className="flex gap-2"><button type="button" className={secondary} onClick={() => open(null)}>Cancel</button><button type="submit" disabled={busy || !Number(amount)} className={`${primary} flex-1 sm:flex-none`}>Propose waiver</button></div>
        </form>
      )}
      {!mode && data.can.charge && mine.map((i) => (
        <div key={i.id} className="flex items-center justify-between gap-3 border-t border-slate-100 pt-3 text-sm"><span>{i.description}<span className="block text-xs text-slate-500">{kes(i.amountKes)}</span></span>
          <button type="button" disabled={busy} className={danger} onClick={() => { const reason = window.prompt('Why is this charge being cancelled?'); if (reason) void post(`/api/admin/invoices/${i.id}/cancel`, { reason }, 'Charge cancelled.'); }}>Cancel charge</button></div>
      ))}
    </section>
  );
};
