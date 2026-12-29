import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { authFetch } from '../../lib/firebase';
import { useLiveRefresh } from '../../lib/api';
import { useAuth } from '../../lib/authContext';
import { isApprovedAccount, isPlaced, swimmerStatusLabel } from '../../shared/onboarding';

interface Assessment {
  id: number; swimmerId: number; branchId: number; coachName: string; scheduledFor: string; status: string;
  waterConfidence: number; buoyancy: number; breathing: number; safety: number; observations: string; recommendedGroupId: number | null; waiverReason: string;
}
interface Swimmer { id: number; accountId: number; firstName: string; lastName: string; dob: string; enrolmentStatus: string; currentGroupId: number | null }
interface Data {
  assessments: Assessment[];
  swimmers: Swimmer[];
  groups: Array<{ id: number; branchId: number; programmeId: number; name: string; coachName: string; capacity: number; enrolledCount: number }>;
  branches: Array<{ id: number; name: string }>;
  accounts: Array<{ id: number; branchId: number; guardianName: string; onboardingStatus: string; preferredProgrammeId: number | null }>;
}

const WAIVER_REASONS = ['Known swimmer', 'Assessed at another club', 'Returning swimmer'];
const input = 'mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm';
const label = 'block text-xs font-semibold text-slate-700';

export default function AdminAssessments() {
  const { selectedBranchId } = useAuth();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [openRow, setOpenRow] = useState<{ id: number; mode: 'schedule' | 'waive' | 'place' } | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await authFetch('/api/admin/assessments');
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Could not load assessments.');
      setData(d);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load assessments.'); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useLiveRefresh(() => { if (!openRow) void load(); });

  const post = async (url: string, body: unknown, ok: (d: Record<string, string>) => string) => {
    setError(null); setNotice(null);
    try {
      const res = await authFetch(url, { method: 'POST', body: JSON.stringify(body) });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Could not save.');
      setNotice(ok(d));
      setOpenRow(null);
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save.'); }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  if (!data) return error ? <p className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</p> : <div className="h-48 animate-pulse rounded-2xl bg-slate-200" />;

  const rows = data.swimmers
    .map((s) => ({ s, acc: data.accounts.find((a) => a.id === s.accountId)!, a: data.assessments.find((x) => x.swimmerId === s.id && x.status !== 'approved' && x.status !== 'waived') ?? data.assessments.find((x) => x.swimmerId === s.id) }))
    .filter((r) => r.acc && !['draft', 'closed', 'rejected'].includes(r.acc.onboardingStatus) && (!selectedBranchId || r.acc.branchId === selectedBranchId));
  const todo = rows.filter((r) => !isPlaced(r.s.enrolmentStatus));
  const done = rows.filter((r) => isPlaced(r.s.enrolmentStatus));

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-[#0B1F3A]">Assessments and placement</h1>
        <p className="mt-1 text-sm text-slate-600">Book an assessment, place an assessed swimmer, or waive the assessment. The family sees each step on their dashboard.</p>
      </div>
      {error && <div role="alert" className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm font-medium text-red-800">{error}</div>}
      {notice && <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">{notice}</div>}

      {todo.length === 0 && <p className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-600">Every swimmer is placed.</p>}
      <div className="grid gap-4 lg:grid-cols-2">
        {todo.map(({ s, acc, a }) => {
          const approved = isApprovedAccount(acc.onboardingStatus);
          const assessed = a?.status === 'completed';
          const groups = data.groups.filter((g) => g.branchId === acc.branchId);
          const mode = openRow?.id === s.id ? openRow.mode : null;
          return (
            <article key={s.id} className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
              <div className="flex items-start justify-between gap-3">
                <div><h2 className="font-display text-lg font-bold text-[#0B1F3A]">{s.firstName} {s.lastName}</h2><p className="text-xs text-slate-500">{acc.guardianName} · born {s.dob}</p></div>
                <span className="shrink-0 rounded-full bg-sky-100 px-2.5 py-1 text-[11px] font-semibold text-sky-800">{swimmerStatusLabel(s.enrolmentStatus)}</span>
              </div>
              {a?.status === 'scheduled' && <p className="text-sm text-slate-700">{a.scheduledFor} at {data.branches.find((b) => b.id === a.branchId)?.name}, with {a.coachName}</p>}
              {assessed && <p className="text-sm text-slate-700"><span className="font-mono-num text-xs">Water {a!.waterConfidence}/5 · Buoyancy {a!.buoyancy}/5 · Breathing {a!.breathing}/5 · Safety {a!.safety}/5</span><span className="block text-xs text-slate-500">{a!.observations}</span></p>}
              {!approved && <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">The family account is not approved yet. <Link to="/admin/inbox" className="font-semibold underline">Approve it first</Link>, then place {s.firstName}.</p>}

              {!mode && (
                <div className="grid grid-cols-2 gap-2">
                  {!assessed && <button type="button" onClick={() => setOpenRow({ id: s.id, mode: 'schedule' })} className="min-h-12 rounded-xl bg-[#0B1F3A] px-3 text-sm font-semibold text-white">{a?.status === 'scheduled' ? 'Change booking' : 'Book assessment'}</button>}
                  {assessed
                    ? <button type="button" disabled={!approved} onClick={() => setOpenRow({ id: s.id, mode: 'place' })} className="col-span-2 min-h-12 rounded-xl bg-[#0284C7] px-3 text-sm font-semibold text-white disabled:opacity-40">Place in a group</button>
                    : <button type="button" disabled={!approved} onClick={() => setOpenRow({ id: s.id, mode: 'waive' })} className="min-h-12 rounded-xl border border-[#0284C7] px-3 text-sm font-semibold text-[#0284C7] disabled:opacity-40">Waive and place</button>}
                </div>
              )}
              {mode === 'schedule' && <ScheduleForm initial={a?.status === 'scheduled' ? a : null} coaches={[...new Set(groups.map((g) => g.coachName))]} branches={data.branches} homeBranch={acc.branchId} onCancel={() => setOpenRow(null)}
                onSave={(v) => post('/api/admin/assessments/schedule', { swimmerId: s.id, ...v }, () => `${s.firstName}'s assessment is booked for ${v.scheduledFor.replace('T', ' ')}. The family can see it.`)} />}
              {(mode === 'waive' || mode === 'place') && <PlaceForm waive={mode === 'waive'} name={s.firstName} groups={groups} suggested={a?.recommendedGroupId ?? groups.find((g) => g.programmeId === acc.preferredProgrammeId && g.enrolledCount < g.capacity)?.id ?? null} onCancel={() => setOpenRow(null)}
                onSave={(v) => post(`/api/admin/swimmers/${s.id}/place`, { ...v, waive: mode === 'waive' }, (d) => `${d['swimmerName']} is placed in ${d['groupName']}. The family can see it.`)} />}
            </article>
          );
        })}
      </div>

      {done.length > 0 && (
        <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
          <h2 className="font-display text-base font-bold text-[#0B1F3A]">Placed</h2>
          <ul className="mt-2 divide-y divide-slate-100 text-sm">
            {done.map(({ s, a }) => (
              <li key={s.id} className="flex flex-col gap-0.5 py-3 sm:flex-row sm:items-center sm:justify-between">
                <span className="font-semibold text-[#0B1F3A]">{s.firstName} {s.lastName}</span>
                <span className="text-xs text-slate-500">{data.groups.find((g) => g.id === s.currentGroupId)?.name ?? 'No group'}{a?.status === 'waived' && a.waiverReason ? ` · waived: ${a.waiverReason}` : ''}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

const Buttons: React.FC<{ onCancel: () => void; text: string; disabled: boolean }> = ({ onCancel, text, disabled }) => (
  <div className="flex gap-2">
    <button type="button" onClick={onCancel} className="min-h-12 rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700">Cancel</button>
    <button type="submit" disabled={disabled} className="min-h-12 flex-1 rounded-xl bg-[#0284C7] px-4 text-sm font-semibold text-white disabled:opacity-40">{text}</button>
  </div>
);

const ScheduleForm: React.FC<{ initial: Assessment | null; coaches: string[]; branches: Data['branches']; homeBranch: number; onCancel: () => void; onSave: (v: { coachName: string; scheduledFor: string; branchId: number }) => Promise<void> }> = ({ initial, coaches, branches, homeBranch, onCancel, onSave }) => {
  const [branchId, setBranch] = useState(initial?.branchId ?? homeBranch);
  const [coachName, setCoach] = useState(initial?.coachName ?? coaches[0] ?? '');
  const [when, setWhen] = useState(initial?.scheduledFor.replace(' ', 'T') ?? '');
  const [busy, setBusy] = useState(false);
  return (
    <form className="space-y-3 rounded-xl bg-slate-50 p-3" onSubmit={async (e) => { e.preventDefault(); setBusy(true); await onSave({ coachName, scheduledFor: when, branchId }); setBusy(false); }}>
      <label className={label}>Venue<select className={input} value={branchId} onChange={(e) => setBranch(Number(e.target.value))}>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
      <label className={label}>Date and time<input type="datetime-local" required className={input} value={when} onChange={(e) => setWhen(e.target.value)} /></label>
      <label className={label}>Coach<input required list="coach-names" className={input} value={coachName} onChange={(e) => setCoach(e.target.value)} /></label>
      <datalist id="coach-names">{coaches.map((c) => <option key={c} value={c} />)}</datalist>
      <Buttons onCancel={onCancel} text={busy ? 'Saving…' : 'Book assessment'} disabled={busy || !when || !coachName.trim()} />
    </form>
  );
};

const PlaceForm: React.FC<{ waive: boolean; name: string; groups: Data['groups']; suggested: number | null; onCancel: () => void; onSave: (v: { groupId: number; reason: string }) => Promise<void> }> = ({ waive, name, groups, suggested, onCancel, onSave }) => {
  const free = groups.filter((g) => g.enrolledCount < g.capacity);
  const [groupId, setGroup] = useState(free.find((g) => g.id === suggested)?.id ?? free[0]?.id ?? 0);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  if (groups.length === 0) return <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">This branch has no training groups yet. <Link className="font-semibold underline" to="/admin/training">Create one</Link> first.</p>;
  return (
    <form className="space-y-3 rounded-xl bg-slate-50 p-3" onSubmit={async (e) => { e.preventDefault(); setBusy(true); await onSave({ groupId, reason }); setBusy(false); }}>
      <label className={label}>Place {name} in
        <select className={input} value={groupId} onChange={(e) => setGroup(Number(e.target.value))}>
          {groups.map((g) => <option key={g.id} value={g.id} disabled={g.enrolledCount >= g.capacity}>{g.name} ({g.enrolledCount}/{g.capacity}{g.enrolledCount >= g.capacity ? ', full' : ''})</option>)}
        </select>
      </label>
      {waive && (
        <div>
          <label className={label}>Why is no assessment needed?<input required minLength={5} className={input} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
          <div className="mt-2 flex flex-wrap gap-2">{WAIVER_REASONS.map((r) => <button key={r} type="button" onClick={() => setReason(r)} className={`min-h-11 rounded-full border px-4 text-xs font-semibold ${reason === r ? 'border-[#0284C7] bg-sky-50 text-[#0369A1]' : 'border-slate-300 bg-white text-slate-600'}`}>{r}</button>)}</div>
        </div>
      )}
      <Buttons onCancel={onCancel} text={busy ? 'Saving…' : waive ? 'Waive and place' : 'Place swimmer'} disabled={busy || !groupId || (waive && reason.trim().length < 5)} />
    </form>
  );
};
