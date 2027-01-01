import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { authFetch } from '../../lib/firebase';
import type { BillingRules } from '../../shared/billing';
import { DAY_ORDER, DAY_SHORT } from '../../lib/catalog';
import { Notice, chip, usePage } from '../../components/ui';
import type { Contact } from '../../shared/contact';
import { REMINDERS, type NotifySettings, type ReminderKey } from '../../shared/notifications';
import { MAX_TIER_SESSIONS, POOL_BASIS_LABEL, POOL_CHARGE_BASES, type PoolChargeBasis } from '../../shared/config';

interface Branch { id: number; code: string; name: string; location: string; poolSpec: string; active: boolean }
interface Charge { id: number; branchId: number; name: string; amountKes: number; basis: PoolChargeBasis; note: string; active: boolean }
interface Config {
  feeTiers: Array<{ sessionsPerWeek: number; monthlyFeeKes: number }>;
  settings: { recommendedSessionsPerWeek: number };
  billing: BillingRules;
  branches: Branch[];
  poolCharges: Charge[];
  can: { pricing: boolean; venues: boolean; poolCharges: boolean; catalog: boolean };
  scopeBranchId: number | null;
}

const inputBase = 'mt-1 rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0284C7] focus:outline-none';
const input = `${inputBase} w-full`;
const btn = 'rounded-lg bg-[#0284C7] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0B1F3A] disabled:opacity-50';
const ghost = 'rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50';
const TABS = ['Fees', 'Billing rules', 'Camps', 'Venues', 'Pool charges', 'Training times', 'Contact', 'Notifications'] as const;

export default function AdminSettings() {
  const [cfg, setCfg] = useState<Config | null>(null);
  const [tab, setTab] = useState<(typeof TABS)[number]>('Fees');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    const r = await authFetch('/api/admin/config');
    if (r.ok) setCfg(await r.json());
  }, []);
  useEffect(() => { load(); }, [load]);

  async function send(method: string, url: string, body: unknown, okText: string) {
    setMsg(null);
    const r = await authFetch(url, { method, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { setMsg({ ok: false, text: d.error || 'That change was not saved.' }); return false; }
    setMsg({ ok: true, text: okText });
    await load();
    return true;
  }

  if (!cfg) return <p className="text-sm text-slate-500">Loading settings…</p>;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-[#0B1F3A] tracking-tight">Settings</h1>
        <p className="mt-1 text-sm text-slate-600">Fees, billing rules, camps, venues, pool charges, training times, contact numbers and automatic notifications. Every change is recorded in the audit log.</p>
      </div>

      <div className="flex gap-1 overflow-x-auto border-b border-slate-200">
        {TABS.map((t) => (
          <button key={t} type="button" onClick={() => { setTab(t); setMsg(null); }}
            className={`whitespace-nowrap px-4 py-2 text-sm font-semibold ${tab === t ? 'border-b-2 border-[#0284C7] text-[#0B1F3A]' : 'text-slate-500 hover:text-slate-800'}`}>{t}</button>
        ))}
      </div>

      {msg && (
        <div role="status" className={`rounded-xl border px-4 py-3 text-xs font-medium ${msg.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-red-200 bg-red-50 text-red-700'}`}>{msg.text}</div>
      )}

      {tab === 'Fees' && <FeesTab cfg={cfg} send={send} />}
      {tab === 'Billing rules' && <RulesTab key="rules" cfg={cfg} send={send} />}
      {tab === 'Camps' && <CampsTab key="camps" cfg={cfg} send={send} />}
      {tab === 'Venues' && <VenuesTab cfg={cfg} send={send} />}
      {tab === 'Contact' && <ContactTab />}
      {tab === 'Notifications' && <NotificationsTab />}
      {tab === 'Pool charges' && <PoolTab cfg={cfg} send={send} />}
      {tab === 'Training times' && (
        <div className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-700 space-y-3">
          <p>Training days and times are the weekly <strong>slots</strong> for each venue and squad. The public site, the sign-up day picker and every calendar read from them, so changing a slot changes what families see.</p>
          <Link to="/admin/slots" className={`${btn} inline-block`}>Manage slots</Link>
          <p className="text-xs text-slate-500">The number of sessions we recommend per week is set under Fees.</p>
        </div>
      )}
    </div>
  );
}

type Send = (method: string, url: string, body: unknown, okText: string) => Promise<boolean>;

function FeesTab({ cfg, send }: { cfg: Config; send: Send }) {
  const init = Array.from({ length: MAX_TIER_SESSIONS }, (_, i) => {
    const n = i + 1;
    const f = cfg.feeTiers.find((t) => t.sessionsPerWeek === n);
    return { n, offered: !!f, fee: f ? String(f.monthlyFeeKes) : '' };
  });
  const [rows, setRows] = useState(init);
  const [rate, setRate] = useState('');
  const [part, setPart] = useState(String(cfg.billing.sessionRateKes));
  const [rec, setRec] = useState(String(cfg.settings.recommendedSessionsPerWeek));
  const locked = !cfg.can.pricing;

  const fill = () => {
    const r = Number(rate);
    if (!Number.isInteger(r) || r <= 0) return;
    setRows(rows.map((x) => (x.offered ? { ...x, fee: String(r * x.n) } : x)));
  };

  return (
    <div className="space-y-6">
      {locked && <p className="rounded-xl bg-amber-50 px-4 py-3 text-xs text-amber-800">Only an owner or general manager can change fees. You can view them here.</p>}
      <div className="rounded-2xl border border-slate-200 bg-white p-6">
        <h2 className="font-display text-lg font-bold text-[#0B1F3A]">Monthly training fees</h2>
        <p className="mt-1 text-xs text-slate-500">Sessions a week and the monthly price, applied to every squad and venue. Issued invoices never change; new billing runs and sign-ups use these prices.</p>
        <div className="mt-4 flex flex-wrap items-end gap-2">
          <label className="text-xs font-semibold text-slate-600">Fill all prices from one session price (KES)
            <input className={`${inputBase} w-36`} inputMode="numeric" value={rate} onChange={(e) => setRate(e.target.value.replace(/\D/g, ''))} disabled={locked} />
          </label>
          <button type="button" className={ghost} onClick={fill} disabled={locked}>Fill offered tiers (rate × sessions)</button>
        </div>
        <div className="mt-4 divide-y divide-slate-100">
          {rows.map((r, i) => (
            <div key={r.n} className="flex items-center gap-3 py-2.5">
              <label className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-sm font-medium text-slate-800 sm:w-44 sm:flex-none">
                <input type="checkbox" checked={r.offered} disabled={locked} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, offered: e.target.checked } : x)))} />
                {r.n} a week
              </label>
              <span className="text-xs text-slate-500">KES</span>
              <input aria-label={`Monthly fee for ${r.n} sessions`} className={`${inputBase} !mt-0 !w-24 sm:!w-36`} inputMode="numeric" disabled={locked || !r.offered}
                value={r.fee} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, fee: e.target.value.replace(/\D/g, '') } : x)))} />
              <span className="whitespace-nowrap text-xs text-slate-500">a month</span>
            </div>
          ))}
        </div>
        <button type="button" className={`${btn} mt-4`} disabled={locked}
          onClick={() => send('PUT', '/api/admin/config/fees', { tiers: rows.filter((r) => r.offered).map((r) => ({ sessionsPerWeek: r.n, monthlyFeeKes: Number(r.fee) })) }, 'Fees saved. They now apply to new sign-ups and billing runs.')}>
          Save fees
        </button>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-6">
        <h2 className="font-display text-lg font-bold text-[#0B1F3A]">Part months: price per session</h2>
        <p className="mt-1 text-sm text-slate-600">When training does not cover every week of a month, because it starts in the second, third or fourth week or stops early, the sessions are counted and each is charged this price. The total is never more than the monthly fee.</p>
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className="text-xs font-semibold text-slate-600">Price per session (KES)<input className={`${inputBase} block w-36`} inputMode="numeric" value={part} disabled={locked} onChange={(e) => setPart(e.target.value.replace(/\D/g, ''))} /></label>
          <button type="button" className={`${btn} min-h-11`} disabled={locked || !Number(part)} onClick={() => send('PUT', '/api/admin/config/billing-rules', { sessionRateKes: Number(part) }, 'Session price saved. It applies to new charges only.')}>Save session price</button>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-6">
        <h2 className="font-display text-lg font-bold text-[#0B1F3A]">Recommended sessions per week</h2>
        <p className="mt-1 text-xs text-slate-500">Shown to families as a recommendation. It is never a requirement.</p>
        <div className="mt-3 flex items-end gap-2">
          <select className={`${inputBase} !mt-0 w-24`} value={rec} onChange={(e) => setRec(e.target.value)} disabled={locked}>
            {Array.from({ length: MAX_TIER_SESSIONS }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}
          </select>
          <button type="button" className={btn} disabled={locked} onClick={() => send('PUT', '/api/admin/config/settings', { recommendedSessionsPerWeek: Number(rec) }, 'Recommendation saved.')}>Save</button>
        </div>
      </div>
    </div>
  );
}

type NumKey = { [K in keyof BillingRules]: BillingRules[K] extends number ? K : never }[keyof BillingRules];
const Num: React.FC<{ label: string; help?: string; value: string; disabled: boolean; onChange: (v: string) => void }> = ({ label, help, value, disabled, onChange }) => (
  <label className="block text-sm font-semibold text-[#0B1F3A]">{label}{help && <span className="block text-xs font-normal text-slate-500">{help}</span>}
    <input inputMode="numeric" className={`${inputBase} block min-h-11 w-40`} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value.replace(/\D/g, ''))} />
  </label>
);
function useRules(cfg: Config, keys: NumKey[]) {
  const [v, setV] = useState<Record<string, string>>(() => Object.fromEntries(keys.map((k) => [k, String(cfg.billing[k])])));
  return { v, set: (k: NumKey, x: string) => setV((p) => ({ ...p, [k]: x })), body: () => Object.fromEntries(keys.map((k) => [k, v[k] === '' ? null : Number(v[k])])) };
}

function RulesTab({ cfg, send }: { cfg: Config; send: Send }) {
  const { v, set, body } = useRules(cfg, ['upgradeHalfFromDay', 'maxMonths', 'renewalNoticeDays', 'recommendBelowPercent', 'specialRateKes', 'privateRateKes', 'depositPercent', 'balanceDueDays', 'rolloverMinPercent', 'inactiveMonths']);
  const [payFirst, setPayFirst] = useState(cfg.billing.requirePayment);
  const [approve, setApprove] = useState(cfg.billing.requireSlotApproval);
  const off = !cfg.can.pricing;
  const f = (k: NumKey, label: string, help?: string) => <Num label={label} help={help} value={v[k]!} disabled={off} onChange={(x) => set(k, x)} />;
  return (
    <div className="space-y-5 rounded-2xl border border-slate-200 bg-white p-4 sm:p-6">
      {off && <p className="rounded-xl bg-amber-50 px-4 py-3 text-xs text-amber-800">You can view these. Someone with permission to change fees can edit them.</p>}
      <div className="grid gap-5 sm:grid-cols-2">
        {f('upgradeHalfFromDay', 'Upgrades cost half from day', 'From this day of the month, only half of that month\'s extra fee is added.')}
        {f('maxMonths', 'Most months a client can pay for at once')}
        {f('depositPercent', 'Deposit to start training (%)', 'Of the total, when a family subscribes.')}
        {f('balanceDueDays', 'Days to pay the rest')}
        {f('rolloverMinPercent', 'Rollover needs at least (%)', 'Absences reported a day before, out of the month\'s sessions.')}
        {f('renewalNoticeDays', 'Ask to renew this many days before the end')}
        {f('inactiveMonths', 'Make an account inactive after (months)', 'With no training, payment or use of the app. 0 = never.')}
        {f('recommendBelowPercent', 'Recommend sessions filled below (%)')}
        {f('specialRateKes', 'Special session price (KES)', 'Per swimmer, per session.')}
        {f('privateRateKes', 'Private coaching price (KES)', 'Per swimmer, per session. 0 = not set, so coaches cannot schedule it.')}
      </div>
      <label className="flex min-h-11 items-start gap-3 text-sm text-slate-700"><input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-[#0284C7]" checked={approve} disabled={off} onChange={(e) => setApprove(e.target.checked)} /><span><span className="block font-semibold text-[#0B1F3A]">Staff confirm the days families pick</span>The place is held straight away. Staff confirm it, or move the swimmer, on Slot Picks.</span></label>
      <label className="flex min-h-11 items-start gap-3 text-sm text-slate-700"><input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-[#0284C7]" checked={payFirst} disabled={off} onChange={(e) => setPayFirst(e.target.checked)} /><span><span className="block font-semibold text-[#0B1F3A]">Only paid sessions can be attended</span>The register refuses a swimmer whose session is not paid for.</span></label>
      <button type="button" disabled={off} className={`${btn} min-h-11`} onClick={() => send('PUT', '/api/admin/config/billing-rules', { ...body(), requireSlotApproval: approve, requirePayment: payFirst }, 'Billing rules saved. Existing charges are unchanged.')}>Save billing rules</button>
    </div>
  );
}

function CampsTab({ cfg, send }: { cfg: Config; send: Send }) {
  const { v, set, body } = useRules(cfg, ['campWeeklyKes', 'campWalkInKes']);
  const [days, setDays] = useState(cfg.billing.campDays);
  const off = !cfg.can.pricing;
  return (
    <div className="space-y-5 rounded-2xl border border-slate-200 bg-white p-4 sm:p-6">
      <p className="text-sm text-slate-600">New camps start with these. Each camp's own prices, days, session times and venue are set on <Link to="/admin/events" className="font-semibold text-[#0284C7]">Events</Link>.</p>
      <div className="grid gap-5 sm:grid-cols-2">
        <Num label="Price per week (KES)" value={v['campWeeklyKes']!} disabled={off} onChange={(x) => set('campWeeklyKes', x)} />
        <Num label="Walk-in price per session (KES)" value={v['campWalkInKes']!} disabled={off} onChange={(x) => set('campWalkInKes', x)} />
      </div>
      <fieldset><legend className="text-sm font-semibold text-[#0B1F3A]">Training days</legend><div className="mt-1 grid grid-cols-4 gap-2 sm:grid-cols-7">{DAY_ORDER.map((d) => <button key={d} type="button" disabled={off} aria-pressed={days.includes(d)} className={chip(days.includes(d))} onClick={() => setDays(days.includes(d) ? days.filter((x) => x !== d) : [...days, d])}>{DAY_SHORT[d]}</button>)}</div></fieldset>
      <button type="button" disabled={off} className={`${btn} min-h-11`} onClick={() => send('PUT', '/api/admin/config/billing-rules', { ...body(), campDays: days }, 'Camp settings saved. They apply to new camps.')}>Save camp settings</button>
    </div>
  );
}

function VenuesTab({ cfg, send }: { cfg: Config; send: Send }) {
  const [form, setForm] = useState({ code: '', name: '', location: '', poolSpec: '' });
  const can = cfg.can.venues;
  return (
    <div className="space-y-6">
      {!can && <p className="rounded-xl bg-amber-50 px-4 py-3 text-xs text-amber-800">Only an owner or superadmin can add or change venues.</p>}
      <div className="space-y-3">
        {cfg.branches.map((b) => <VenueRow key={b.id} b={b} can={can} send={send} />)}
      </div>
      {can && (
        <form className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-6 sm:grid-cols-2"
          onSubmit={async (e) => { e.preventDefault(); if (await send('POST', '/api/admin/config/venues', form, 'Venue added with the standard squads and current fees.')) setForm({ code: '', name: '', location: '', poolSpec: '' }); }}>
          <h2 className="font-display text-lg font-bold text-[#0B1F3A] sm:col-span-2">Add a venue</h2>
          <label className="text-xs font-semibold text-slate-600">Code (e.g. NGONG)<input className={input} value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} maxLength={12} required /></label>
          <label className="text-xs font-semibold text-slate-600">Name<input className={input} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} maxLength={80} required /></label>
          <label className="text-xs font-semibold text-slate-600">Location<input className={input} value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} maxLength={160} required /></label>
          <label className="text-xs font-semibold text-slate-600">Pool description<input className={input} value={form.poolSpec} onChange={(e) => setForm({ ...form, poolSpec: e.target.value })} maxLength={200} required /></label>
          <div className="sm:col-span-2"><button className={btn} type="submit">Add venue</button></div>
        </form>
      )}
    </div>
  );
}

function VenueRow({ b, can, send }: { b: Branch; can: boolean; send: Send }) {
  const [v, setV] = useState({ name: b.name, location: b.location, poolSpec: b.poolSpec });
  const dirty = v.name !== b.name || v.location !== b.location || v.poolSpec !== b.poolSpec;
  return (
    <div className={`rounded-2xl border bg-white p-5 ${b.active ? 'border-slate-200' : 'border-slate-200 opacity-70'}`}>
      <div className="flex items-center justify-between gap-3">
        <span className="font-mono-num text-xs font-bold text-slate-500">{b.code}</span>
        <span className={`text-xs font-semibold ${b.active ? 'text-emerald-700' : 'text-slate-500'}`}>{b.active ? 'Active' : 'Inactive'}</span>
      </div>
      <div className="mt-2 grid gap-3 sm:grid-cols-3">
        <label className="text-xs font-semibold text-slate-600">Name<input className={input} value={v.name} disabled={!can} onChange={(e) => setV({ ...v, name: e.target.value })} /></label>
        <label className="text-xs font-semibold text-slate-600">Location<input className={input} value={v.location} disabled={!can} onChange={(e) => setV({ ...v, location: e.target.value })} /></label>
        <label className="text-xs font-semibold text-slate-600">Pool<input className={input} value={v.poolSpec} disabled={!can} onChange={(e) => setV({ ...v, poolSpec: e.target.value })} /></label>
      </div>
      {can && (
        <div className="mt-3 flex gap-2">
          <button type="button" className={btn} disabled={!dirty} onClick={() => send('PATCH', `/api/admin/config/venues/${b.id}`, v, 'Venue updated.')}>Save</button>
          <button type="button" className={ghost}
            onClick={() => { if (b.active && !window.confirm(`Deactivate ${b.name}? It disappears from the public site and sign-up; existing records are kept.`)) return; send('PATCH', `/api/admin/config/venues/${b.id}`, { active: !b.active }, b.active ? 'Venue deactivated.' : 'Venue reactivated.'); }}>
            {b.active ? 'Deactivate' : 'Reactivate'}
          </button>
        </div>
      )}
    </div>
  );
}

function PoolTab({ cfg, send }: { cfg: Config; send: Send }) {
  const venues = cfg.branches.filter((b) => b.active && (cfg.scopeBranchId === null || b.id === cfg.scopeBranchId));
  const [form, setForm] = useState({ branchId: String(venues[0]?.id ?? ''), name: '', amountKes: '', basis: 'per_session' as PoolChargeBasis, note: '' });
  return (
    <div className="space-y-6">
      <p className="rounded-xl bg-sky-50 px-4 py-3 text-xs text-sky-900">Pool charges are paid directly to the venue. They are shown to families but are never part of Orion tuition balances.</p>
      {cfg.poolCharges.length === 0 && <p className="text-sm text-slate-500">No pool charges set yet.</p>}
      <div className="space-y-3">
        {cfg.poolCharges.map((c) => <ChargeRow key={c.id} c={c} venue={cfg.branches.find((b) => b.id === c.branchId)?.name ?? ''} send={send} />)}
      </div>
      {cfg.can.poolCharges && venues.length > 0 && (
        <form className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-6 sm:grid-cols-2"
          onSubmit={async (e) => { e.preventDefault(); if (await send('POST', '/api/admin/config/pool-charges', { ...form, branchId: Number(form.branchId), amountKes: Number(form.amountKes) }, 'Pool charge added.')) setForm({ ...form, name: '', amountKes: '', note: '' }); }}>
          <h2 className="font-display text-lg font-bold text-[#0B1F3A] sm:col-span-2">Add a pool charge</h2>
          <label className="text-xs font-semibold text-slate-600">Venue
            <select className={input} value={form.branchId} onChange={(e) => setForm({ ...form, branchId: e.target.value })}>{venues.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
          </label>
          <label className="text-xs font-semibold text-slate-600">Name (e.g. Pool entry)<input className={input} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} maxLength={80} required /></label>
          <label className="text-xs font-semibold text-slate-600">Amount (KES)<input className={input} inputMode="numeric" value={form.amountKes} onChange={(e) => setForm({ ...form, amountKes: e.target.value.replace(/\D/g, '') })} required /></label>
          <label className="text-xs font-semibold text-slate-600">Charged
            <select className={input} value={form.basis} onChange={(e) => setForm({ ...form, basis: e.target.value as PoolChargeBasis })}>{POOL_CHARGE_BASES.map((b) => <option key={b} value={b}>{POOL_BASIS_LABEL[b]}</option>)}</select>
          </label>
          <label className="text-xs font-semibold text-slate-600 sm:col-span-2">Note for families (optional)<input className={input} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} maxLength={300} /></label>
          <div className="sm:col-span-2"><button className={btn} type="submit">Add charge</button></div>
        </form>
      )}
    </div>
  );
}

function ChargeRow({ c, venue, send }: { c: Charge; venue: string; send: Send }) {
  const [amt, setAmt] = useState(String(c.amountKes));
  return (
    <div className={`flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 ${c.active ? '' : 'opacity-60'}`}>
      <div className="min-w-[10rem] flex-1">
        <div className="text-sm font-semibold text-[#0B1F3A]">{c.name}</div>
        <div className="text-xs text-slate-500">{venue} · {POOL_BASIS_LABEL[c.basis]}{c.note ? ` · ${c.note}` : ''}</div>
      </div>
      <span className="text-xs text-slate-500">KES</span>
      <input aria-label={`Amount for ${c.name}`} className={`${inputBase} !mt-0 w-28`} inputMode="numeric" value={amt} onChange={(e) => setAmt(e.target.value.replace(/\D/g, ''))} />
      <button type="button" className={btn} disabled={Number(amt) === c.amountKes} onClick={() => send('PATCH', `/api/admin/config/pool-charges/${c.id}`, { amountKes: Number(amt) }, 'Pool charge updated.')}>Save</button>
      <button type="button" className={ghost} onClick={() => send('PATCH', `/api/admin/config/pool-charges/${c.id}`, { active: !c.active }, c.active ? 'Pool charge hidden from families.' : 'Pool charge shown to families.')}>{c.active ? 'Remove' : 'Restore'}</button>
    </div>
  );
}

/** The numbers on every client dashboard. */
const ContactTab: React.FC = () => {
  const { data, msg, busy, send } = usePage<{ contact: Contact; canEdit: boolean }>('/api/admin/config/contact');
  const [edit, setEdit] = useState<Contact | null>(null);
  if (!data) return <Notice msg={msg} />;
  const c = edit ?? data.contact;
  const f = (k: keyof Contact, label: string, hint: string, type = 'text') => <label className="block text-sm font-semibold text-slate-700">{label}<input type={type} className={`${input} min-h-11`} disabled={!data.canEdit} maxLength={120} value={c[k]} onChange={(e) => setEdit({ ...c, [k]: e.target.value })} /><span className="mt-1 block text-xs font-normal text-slate-500">{hint}</span></label>;
  return (
    <form className="max-w-lg space-y-4 rounded-2xl border border-slate-200 bg-white p-5" onSubmit={async (e) => { e.preventDefault(); if (await send('PUT', '/api/admin/config/contact', c, 'Saved. Clients see the new details now.')) setEdit(null); }}>
      <Notice msg={msg} />
      {f('phone', 'Phone number', 'Shown on every client dashboard.', 'tel')}
      {f('whatsapp', 'WhatsApp number', 'Leave empty to hide the WhatsApp button.', 'tel')}
      {f('email', 'Email', 'Leave empty to hide it.', 'email')}
      {f('hours', 'When to call', 'For example: Monday to Saturday, 8 AM to 6 PM.')}
      <button type="submit" disabled={busy || !data.canEdit || !edit} className={`${btn} min-h-11`}>Save contact details</button>
    </form>
  );
};

interface NotifyData { settings: NotifySettings; renewalDays: number; canEdit: boolean; pushReady: boolean; phones: number; recent: Array<{ id: number; to: string; subject: string; createdAt: string }> }
/** The reminders Orion sends by itself. */
const NotificationsTab: React.FC = () => {
  const { data, msg, busy, send } = usePage<NotifyData>('/api/admin/config/notifications');
  const [edit, setEdit] = useState<NotifySettings | null>(null);
  if (!data) return <Notice msg={msg} />;
  const s = edit ?? data.settings;
  const days = (n: number) => `${n} day${n === 1 ? '' : 's'}`;
  const when: Record<ReminderKey, string> = {
    training: 'The evening before', event: 'The evening before', assessment: 'The evening before',
    payment: `${days(s.paymentDaysBefore)} before, and on the due date`, deposit: 'The day after subscribing, and 2 days later if still unpaid',
    renewal: `${days(data.renewalDays)} before the plan ends, and on its last day (the end of the month)`,
  };
  const time = (k: 'morning' | 'evening', label: string) => <label className="block text-sm font-semibold text-slate-700">{label}<input type="time" min="06:00" max="20:30" required className={`${input} min-h-11`} disabled={!data.canEdit} value={s[k]} onChange={(e) => setEdit({ ...s, [k]: e.target.value })} /></label>;
  return (
    <div className="max-w-lg space-y-4">
      <form className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5" onSubmit={async (e) => { e.preventDefault(); if (await send('PUT', '/api/admin/config/notifications', s, 'Saved.')) setEdit(null); }}>
        <Notice msg={msg} />
        <ul className="divide-y divide-slate-100">
          {REMINDERS.map((r) => (
            <li key={r.key}><label className="flex min-h-14 items-center justify-between gap-4 py-2 text-sm"><span><span className="block font-semibold text-[#0B1F3A]">{r.label}</span><span className="block text-xs text-slate-600">{when[r.key]}</span></span>
              <input type="checkbox" role="switch" className="h-6 w-6 shrink-0 accent-[#0284C7]" disabled={!data.canEdit} checked={!s.off.includes(r.key)} onChange={(e) => setEdit({ ...s, off: e.target.checked ? s.off.filter((k) => k !== r.key) : [...s.off, r.key] })} /></label></li>
          ))}
        </ul>
        <div className="grid grid-cols-2 gap-3">{time('morning', 'Payments and renewals at')}{time('evening', 'Reminders for tomorrow at')}</div>
        <label className="block text-sm font-semibold text-slate-700">Days before a payment is due<input inputMode="numeric" className={`${input} min-h-11`} disabled={!data.canEdit} value={s.paymentDaysBefore || ''} onChange={(e) => setEdit({ ...s, paymentDaysBefore: Number(e.target.value.replace(/\D/g, '')) })} /></label>
        <button type="submit" disabled={busy || !data.canEdit || !edit} className={`${btn} min-h-11`}>Save notifications</button>
      </form>
      <div className="space-y-2 rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-700">
        <p><strong>Sent straight away, always:</strong> training moved, cancelled or back on, pool closed, gala changed or cancelled, payments confirmed.</p>
        <p>{data.pushReady ? `Phone alerts are on for ${data.phones} client${data.phones === 1 ? '' : 's'}. Everyone sees notifications in the app.` : 'Phone alerts are not set up yet. Notifications show inside the app only.'}</p>
      </div>
      <div className="rounded-2xl border border-slate-200 bg-white p-5">
        <h2 className="text-sm font-bold text-[#0B1F3A]">Last reminders sent</h2>
        {data.recent.length === 0 && <p className="mt-1 text-sm text-slate-600">None yet.</p>}
        <ul className="divide-y divide-slate-100">{data.recent.map((n) => <li key={n.id} className="py-2 text-sm"><span className="font-semibold">{n.subject}</span><span className="block text-xs text-slate-600">{n.to}, {new Date(n.createdAt).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</span></li>)}</ul>
      </div>
    </div>
  );
};
