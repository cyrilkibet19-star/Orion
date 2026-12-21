import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { authFetch } from '../../lib/firebase';

interface Row {
  id: number; email: string; displayName: string; status: 'active' | 'invited' | 'disabled' | 'deleted';
  statusReason: string; createdAt: string; isSelf: boolean; activeRole: string | null; branchName: string | null;
  accountCode: string | null; onboardingStatus: string | null;
}
interface Branch { id: number; name: string; active: boolean }
type Dlg = { kind: 'role' | 'deactivate' | 'delete'; user: Row } | null;

const ROLE_LABEL: Record<string, string> = {
  parent: 'Parent', coach: 'Coach', branch_finance_admin: 'Branch finance admin',
  general_manager: 'General manager', owner: 'Owner', superadmin: 'Superadmin',
};
const STAFF_ROLES = ['coach', 'branch_finance_admin', 'general_manager', 'owner', 'superadmin'];
const ORG_WIDE = new Set(['general_manager', 'owner', 'superadmin']);
const STATUS_STYLE: Record<string, string> = {
  active: 'bg-emerald-50 text-emerald-700', invited: 'bg-sky-50 text-sky-700',
  disabled: 'bg-amber-50 text-amber-800', deleted: 'bg-slate-100 text-slate-500',
};
const field = 'mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0284C7] focus:outline-none';
const btn = 'rounded-lg bg-[#0284C7] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0B1F3A] disabled:opacity-50';
const ghost = 'rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50';
const danger = 'rounded-lg border border-red-300 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50';

export default function SuperadminUsers() {
  const [rows, setRows] = useState<Row[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [total, setTotal] = useState(0);
  const [q, setQ] = useState('');
  const [role, setRole] = useState('');
  const [status, setStatus] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [dlg, setDlg] = useState<Dlg>(null);
  const [adding, setAdding] = useState(false);

  const load = useCallback(async () => {
    const qs = new URLSearchParams({ q, role, status });
    const r = await authFetch(`/api/superadmin/users?${qs}`);
    if (!r.ok) { setMsg({ ok: false, text: (await r.json().catch(() => ({}))).error || 'Could not load users.' }); return; }
    const d = await r.json();
    setRows(d.users); setBranches(d.branches); setTotal(d.total);
  }, [q, role, status]);
  useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t); }, [load]);

  async function call(method: string, url: string, body: unknown, ok: string): Promise<{ ok: boolean; data: any }> {
    setMsg(null);
    const r = await authFetch(url, { method, body: JSON.stringify(body) });
    const data = await r.json().catch(() => ({}));
    if (r.ok) {
      const idp = data.identityProvider === 'failed' ? ' Sign-in provider could not be updated; the account is still blocked here.' : '';
      setMsg({ ok: true, text: ok + idp });
      await load();
    }
    return { ok: r.ok, data };
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link to="/superadmin" className="text-xs font-semibold text-[#0284C7]">← Superadmin console</Link>
          <h1 className="mt-1 font-display text-2xl font-bold text-[#0B1F3A] tracking-tight">Users</h1>
          <p className="text-sm text-slate-600">Every account in the system. Each change is recorded in the audit log.</p>
        </div>
        <button type="button" className={btn} onClick={() => setAdding(!adding)}>{adding ? 'Close' : 'Add staff user'}</button>
      </div>

      {adding && <AddStaff branches={branches} onDone={async (ok, text) => { setMsg({ ok, text }); if (ok) { setAdding(false); await load(); } }} />}

      {msg && <div role="status" className={`rounded-xl border px-4 py-3 text-xs font-medium ${msg.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-red-200 bg-red-50 text-red-700'}`}>{msg.text}</div>}

      <div className="grid gap-3 sm:grid-cols-3">
        <input aria-label="Search users" className={field} placeholder="Search name, email or account code" value={q} onChange={(e) => setQ(e.target.value)} />
        <select aria-label="Filter by role" className={field} value={role} onChange={(e) => setRole(e.target.value)}>
          <option value="">All roles</option>
          {Object.entries(ROLE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select aria-label="Filter by status" className={field} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          <option value="active">Active</option><option value="invited">Invited</option>
          <option value="disabled">Deactivated</option><option value="deleted">Deleted</option>
        </select>
      </div>
      <p className="text-xs text-slate-500">{total} {total === 1 ? 'user' : 'users'}{total > rows.length ? ` (showing ${rows.length})` : ''}</p>

      <ul className="space-y-3">
        {rows.map((u) => (
          <li key={u.id} className={`rounded-2xl border border-slate-200 bg-white p-4 ${u.status === 'deleted' ? 'opacity-60' : ''}`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold text-[#0B1F3A]">{u.displayName || u.email} {u.isSelf && <span className="text-xs font-normal text-slate-500">(you)</span>}</div>
                <div className="truncate text-xs text-slate-500">{u.status === 'deleted' ? 'Anonymised' : u.email}{u.accountCode ? ` · ${u.accountCode}` : ''}</div>
                <div className="mt-2 flex flex-wrap gap-2 text-[11px] font-semibold">
                  {u.activeRole && <span className="rounded-full bg-slate-100 px-2.5 py-1 text-slate-700">{ROLE_LABEL[u.activeRole] ?? u.activeRole} · {u.branchName}</span>}
                  <span className={`rounded-full px-2.5 py-1 ${STATUS_STYLE[u.status]}`}>{u.status === 'disabled' ? 'Deactivated' : u.status[0]!.toUpperCase() + u.status.slice(1)}</span>
                </div>
                {u.status === 'disabled' && u.statusReason && <div className="mt-1 text-xs text-slate-500">Reason: {u.statusReason}</div>}
              </div>
              {u.status !== 'deleted' && !u.isSelf && (
                <div className="flex flex-wrap gap-2">
                  {u.status !== 'disabled' && <button type="button" className={ghost} onClick={() => setDlg({ kind: 'role', user: u })}>Change role</button>}
                  {u.status === 'disabled'
                    ? <button type="button" className={ghost} onClick={() => call('PATCH', `/api/superadmin/users/${u.id}`, { action: 'reactivate' }, `${u.email} reactivated.`)}>Reactivate</button>
                    : <button type="button" className={ghost} onClick={() => setDlg({ kind: 'deactivate', user: u })}>Deactivate</button>}
                  <button type="button" className={danger} onClick={() => setDlg({ kind: 'delete', user: u })}>Delete</button>
                </div>
              )}
            </div>
          </li>
        ))}
        {rows.length === 0 && <li className="text-sm text-slate-500">No users match.</li>}
      </ul>

      {dlg && <Dialog dlg={dlg} branches={branches} onClose={() => setDlg(null)} call={call} />}
    </div>
  );
}

function AddStaff({ branches, onDone }: { branches: Branch[]; onDone: (ok: boolean, text: string) => void }) {
  const [f, setF] = useState({ email: '', displayName: '', role: 'coach', branchId: '' });
  const needsVenue = !ORG_WIDE.has(f.role);
  return (
    <form className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-5 sm:grid-cols-2"
      onSubmit={async (e) => {
        e.preventDefault();
        const r = await authFetch('/api/superadmin/delegations', { method: 'POST', body: JSON.stringify({ email: f.email, displayName: f.displayName, role: f.role, branchId: needsVenue ? Number(f.branchId) : null }) });
        const d = await r.json().catch(() => ({}));
        onDone(r.ok, r.ok ? `${f.email} can now sign in with Google at /staff and will get the ${ROLE_LABEL[f.role]} role.` : d.error || 'Could not add user.');
      }}>
      <h2 className="font-display text-lg font-bold text-[#0B1F3A] sm:col-span-2">Add a staff user</h2>
      <label className="text-xs font-semibold text-slate-600">Google email<input className={field} type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
      <label className="text-xs font-semibold text-slate-600">Name<input className={field} value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} /></label>
      <label className="text-xs font-semibold text-slate-600">Role
        <select className={field} value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>{STAFF_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select>
      </label>
      {needsVenue && (
        <label className="text-xs font-semibold text-slate-600">Venue
          <select className={field} required value={f.branchId} onChange={(e) => setF({ ...f, branchId: e.target.value })}>
            <option value="">Choose…</option>{branches.filter((b) => b.active).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </label>
      )}
      <p className="text-xs text-slate-500 sm:col-span-2">Parents sign themselves up from the public site, or you can help one through admin-assisted onboarding.</p>
      <div className="sm:col-span-2"><button className={btn} type="submit">Add user</button></div>
    </form>
  );
}

function Dialog({ dlg, branches, onClose, call }: {
  dlg: NonNullable<Dlg>; branches: Branch[]; onClose: () => void;
  call: (m: string, u: string, b: unknown, ok: string) => Promise<{ ok: boolean; data: any }>;
}) {
  const u = dlg.user;
  const [reason, setReason] = useState('');
  const [role, setRole] = useState(u.activeRole && STAFF_ROLES.includes(u.activeRole) ? u.activeRole : 'coach');
  const [branchId, setBranchId] = useState('');
  const [confirm, setConfirm] = useState('');
  const [ack, setAck] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [owing, setOwing] = useState<number | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErr(null);
    let res;
    if (dlg.kind === 'deactivate') res = await call('PATCH', `/api/superadmin/users/${u.id}`, { action: 'deactivate', reason }, `${u.email} deactivated and signed out.`);
    else if (dlg.kind === 'role') res = await call('PATCH', `/api/superadmin/users/${u.id}`, { action: 'set_role', role, branchId: ORG_WIDE.has(role) ? null : Number(branchId) }, `${u.email} is now ${ROLE_LABEL[role]}.`);
    else res = await call('DELETE', `/api/superadmin/users/${u.id}`, { confirmEmail: confirm, reason, acknowledgeBalance: ack }, 'User deleted. Their invoices, signed forms and history are kept without personal details.');
    if (res.ok) onClose();
    else { setErr(res.data.error || 'Not saved.'); if (res.data.needsAcknowledgement) setOwing(res.data.owingKes); }
  }

  const title = dlg.kind === 'role' ? 'Change role' : dlg.kind === 'deactivate' ? 'Deactivate user' : 'Delete user';
  return (
    <div role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center">
      <form onSubmit={submit} className="w-full max-w-md space-y-3 rounded-2xl bg-white p-6 shadow-xl">
        <h2 className="font-display text-lg font-bold text-[#0B1F3A]">{title}</h2>
        <p className="text-xs text-slate-600">{u.displayName || u.email} · {u.email}</p>
        {dlg.kind === 'deactivate' && <p className="text-xs text-slate-600">They are signed out immediately and cannot use the system until reactivated. Nothing is deleted.</p>}
        {dlg.kind === 'delete' && <p className="rounded-lg bg-red-50 p-3 text-xs text-red-800">This removes the person: name, email, phone numbers and sign-in. Invoices, payments, signed forms, swimmers and the audit log are kept, without personal contact details. This cannot be undone.</p>}
        {dlg.kind === 'role' && (
          <>
            <label className="block text-xs font-semibold text-slate-600">Role
              <select className={field} value={role} onChange={(e) => setRole(e.target.value)}>{STAFF_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select>
            </label>
            {!ORG_WIDE.has(role) && (
              <label className="block text-xs font-semibold text-slate-600">Venue
                <select className={field} required value={branchId} onChange={(e) => setBranchId(e.target.value)}>
                  <option value="">Choose…</option>{branches.filter((b) => b.active).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </label>
            )}
          </>
        )}
        {dlg.kind !== 'role' && (
          <label className="block text-xs font-semibold text-slate-600">Reason
            <input className={field} required minLength={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
        )}
        {dlg.kind === 'delete' && (
          <>
            <label className="block text-xs font-semibold text-slate-600">Type <span className="font-mono-num">{u.email}</span> to confirm
              <input className={field} required value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" />
            </label>
            {owing !== null && (
              <label className="flex items-start gap-2 text-xs text-slate-700">
                <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="mt-0.5" />
                This family owes KES {owing.toLocaleString()}. Delete anyway; the invoices stay on record.
              </label>
            )}
          </>
        )}
        {err && <p role="alert" className="text-xs font-medium text-red-700">{err}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className={ghost} onClick={onClose}>Cancel</button>
          <button type="submit" className={dlg.kind === 'delete' ? 'rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700' : btn}>{title}</button>
        </div>
      </form>
    </div>
  );
}
