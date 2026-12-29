import React, { useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import type { CapabilityDef } from '../../shared/authority';
import { Notice, Title, card, chip, inputCls, labelCls, usePage } from '../../components/ui';

interface Person { membershipId: number; name: string; email: string; role: string; roleLabel: string; isActive: boolean; branchName: string; allowed: string[]; exceptions: Record<string, boolean> }
interface Data { capabilities: CapabilityDef[]; roles: Array<{ role: string; label: string; allowed: string[]; changed: string[] }>; people: Person[] }

const Switch: React.FC<{ on: boolean; disabled: boolean; label: string; onClick: () => void }> = ({ on, disabled, label, onClick }) => (
  <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={onClick} className="flex h-11 w-14 shrink-0 items-center justify-center disabled:opacity-40">
    <span className={`relative h-7 w-12 rounded-full ${on ? 'bg-emerald-600' : 'bg-slate-300'}`}><span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow ${on ? 'left-6' : 'left-1'}`} /></span>
  </button>
);

export default function SuperadminAuthority() {
  const { data, msg, busy, send } = usePage<Data>('/api/superadmin/authority');
  const [who, setWho] = useState<{ role: string } | { person: number }>({ role: 'coach' });
  if (!data) return <><Notice msg={msg} /><div className="h-48 animate-pulse rounded-2xl bg-slate-200" /></>;
  const person = 'person' in who ? data.people.find((p) => p.membershipId === who.person) : undefined;
  const role = data.roles.find((r) => r.role === (person?.role ?? ('role' in who ? who.role : 'coach')))!;
  const allowed = person ? person.allowed : role.allowed;
  const groups = [...new Set(data.capabilities.map((c) => c.group))];
  const name = person ? person.name : role.label;
  const toggle = (c: CapabilityDef, on: boolean) => {
    if (c.sensitive && !window.confirm(`${on ? 'Give' : 'Take away'} "${c.label}" ${on ? 'to' : 'from'} ${person ? name : `every ${name}`}? It takes effect straight away.`)) return;
    void (person ? send('PUT', '/api/superadmin/authority/person', { membershipId: person.membershipId, capability: c.key, granted: on }, `Saved for ${name}.`)
      : send('PUT', '/api/superadmin/authority/role', { role: role.role, capability: c.key, granted: on }, `Saved for every ${name}.`));
  };
  return (
    <div className="space-y-5">
      <Title title="Authority matrix" text="Decide what each role, or one person, can do. Changes work at once and are recorded." />
      <Notice msg={msg} />
      <p className="flex gap-2 rounded-xl border border-sky-200 bg-sky-50 p-3 text-sm text-[#0B1F3A]"><ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#0284C7]" />Only Superadmin has unlimited access, and that cannot be given here. Money approvals can never go to a coach, and nobody approves their own proposal.</p>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Role">{data.roles.map((r) => <button key={r.role} type="button" aria-pressed={!person && role.role === r.role} onClick={() => setWho({ role: r.role })} className={chip(!person && role.role === r.role)}>{r.label}</button>)}</div>
      <label className={labelCls}>Or one person
        <select className={`${inputCls} sm:max-w-md`} value={person?.membershipId ?? ''} onChange={(e) => setWho(e.target.value ? { person: Number(e.target.value) } : { role: role.role })}>
          <option value="">Nobody chosen, showing the whole role</option>
          {data.people.map((p) => <option key={p.membershipId} value={p.membershipId}>{p.name} ({p.roleLabel}, {p.branchName}){Object.keys(p.exceptions).length ? ' *' : ''}</option>)}
        </select>
      </label>
      {groups.map((g) => (
        <section key={g} className={card}>
          <h2 className="font-display text-base font-bold text-[#0B1F3A]">{g}</h2>
          <ul className="mt-1 divide-y divide-slate-100">
            {data.capabilities.filter((c) => c.group === g).map((c) => {
              const on = allowed.includes(c.key);
              const never = !on && !(c.assignableTo as string[]).includes(role.role);
              const special = person ? person.exceptions[c.key] !== undefined : role.changed.includes(c.key);
              return (
                <li key={c.key} className="flex items-center justify-between gap-3 py-1.5">
                  <span className="min-w-0 text-sm text-[#0B1F3A]">{c.label}
                    <span className="flex flex-wrap gap-x-3 text-xs">{c.sensitive && <span className="text-amber-700">Sensitive</span>}{never && <span className="text-slate-500">Not allowed for a {role.label}</span>}
                      {special && (person ? <button type="button" disabled={busy} className="font-semibold text-[#0284C7]" onClick={() => void send('PUT', '/api/superadmin/authority/person', { membershipId: person.membershipId, capability: c.key, granted: null }, `${name} follows the role again.`)}>Exception, undo</button> : <span className="font-semibold text-[#0284C7]">Changed from default</span>)}</span>
                  </span>
                  <Switch on={on} disabled={busy || never} label={`${c.label} for ${name}`} onClick={() => toggle(c, !on)} />
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
