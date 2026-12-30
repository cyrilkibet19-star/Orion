import React, { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react';
import { PolicyDocument } from '../../components/PolicyText';
import { Notice, Title, card, chip, inputCls, labelCls, primary, secondary, usePage } from '../../components/ui';
import { fillFigures, type PolicySection } from '../../shared/policies';

interface Data {
  draft: PolicySection[]; draftSaved: boolean; figures: Record<string, string>; figuresChanged: boolean; reads: number;
  published: { version: number; publishedAt: string; publishedBy: string } | null;
  history: Array<{ version: number; publishedAt: string; by: string; changeNote: string }>;
}
const day = (d: string) => new Date(d).toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' });

export default function AdminPolicies() {
  const { data, msg, busy, send } = usePage<Data>('/api/admin/policies');
  const [edit, setEdit] = useState<PolicySection[] | null>(null);
  const [preview, setPreview] = useState(false);
  const [note, setNote] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => { if (data && !edit) setEdit(data.draft); }, [data, edit]);
  if (!data || !edit) return <><Notice msg={msg} />{!msg && <div className="h-64 animate-pulse rounded-2xl bg-slate-200" />}</>;
  const dirty = JSON.stringify(edit) !== JSON.stringify(data.draft);
  const set = (i: number, p: Partial<PolicySection>) => setEdit(edit.map((s, k) => (k === i ? { ...s, ...p } : s)));
  const move = (i: number, by: number) => { const n = [...edit]; const [s] = n.splice(i, 1); n.splice(i + by, 0, s!); setEdit(n); };
  const publish = async () => {
    if (!window.confirm(data.published ? 'Publish this version? Every family gets a notice.' : 'Publish the club policies? Every family can read them and gets a notice.')) return;
    if (await send('POST', '/api/admin/policies/publish', { sections: edit, changeNote: note }, (d) => `Version ${String(d['version'])} is published. Families have been notified.`)) { setNote(''); window.scrollTo({ top: 0 }); }
  };
  return (
    <div className="space-y-5">
      <Title title="Club policies" text={data.published ? `Version ${data.published.version}, published ${day(data.published.publishedAt)}. ${data.reads} famil${data.reads === 1 ? 'y has' : 'ies have'} confirmed reading it.` : 'Not published yet. Families cannot see this draft.'} />
      <Notice msg={msg} />
      {data.figuresChanged && <p className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">Fees in Settings have changed since the policies were published. Publish again so the prices families read are right.</p>}
      <div className="flex gap-2"><button type="button" aria-pressed={!preview} className={chip(!preview)} onClick={() => setPreview(false)}>Edit</button><button type="button" aria-pressed={preview} className={chip(preview)} onClick={() => setPreview(true)}>Preview</button></div>
      {preview ? <PolicyDocument sections={edit.map((s) => ({ ...s, body: fillFigures(s.body, data.figures) }))} /> : (
        <div className="space-y-2">
          <p className="text-xs text-slate-600">Start a line with "- " to make it a bullet. Words in double curly brackets, like {'{{session}}'}, are filled in with the prices from Settings.</p>
          {edit.map((s, i) => (
            <div key={s.id} className="rounded-xl border border-slate-200 bg-white">
              <button type="button" aria-expanded={open === s.id} onClick={() => setOpen(open === s.id ? null : s.id)} className="flex min-h-12 w-full items-center px-4 text-left text-sm font-bold text-[#0B1F3A]">{i + 1}. {s.title || 'New section'}</button>
              {open === s.id && (
                <div className="space-y-3 border-t border-slate-100 p-4">
                  <label className={labelCls}>Heading<input className={inputCls} maxLength={100} value={s.title} onChange={(e) => set(i, { title: e.target.value })} /></label>
                  <label className={labelCls}>Text<textarea className={inputCls} rows={14} maxLength={8000} value={s.body} onChange={(e) => set(i, { body: e.target.value })} /></label>
                  <div className="flex gap-2">
                    <button type="button" aria-label="Move up" disabled={i === 0} className={secondary} onClick={() => move(i, -1)}><ArrowUp className="h-4 w-4" /></button>
                    <button type="button" aria-label="Move down" disabled={i === edit.length - 1} className={secondary} onClick={() => move(i, 1)}><ArrowDown className="h-4 w-4" /></button>
                    <button type="button" aria-label="Delete section" disabled={edit.length === 1} className={`${secondary} text-red-700`} onClick={() => window.confirm(`Delete "${s.title}"?`) && setEdit(edit.filter((_, k) => k !== i))}><Trash2 className="h-4 w-4" /></button>
                  </div>
                </div>
              )}
            </div>
          ))}
          <button type="button" className={`${secondary} w-full`} onClick={() => { const id = `section-${Date.now().toString(36)}`; setEdit([...edit, { id, title: '', body: '' }]); setOpen(id); }}>Add a section</button>
        </div>
      )}
      <section className={`${card} space-y-3`}>
        {data.published && <label className={labelCls}>What changed? Families see this in their notice.<textarea className={inputCls} rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></label>}
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy || !dirty} className={secondary} onClick={() => void send('PUT', '/api/admin/policies/draft', { sections: edit }, 'Draft saved. Families cannot see it until you publish.')}>{dirty ? 'Save draft' : 'Draft saved'}</button>
          <button type="button" disabled={busy || (!!data.published && note.trim().length < 5)} className={primary} onClick={() => void publish()}>Publish and notify families</button>
        </div>
      </section>
      {data.history.length > 0 && <section><h2 className="font-display text-base font-bold text-[#0B1F3A]">Versions</h2><ul className="mt-2 space-y-1 text-sm text-slate-600">{data.history.map((h) => <li key={h.version}>Version {h.version}, {day(h.publishedAt)}, {h.by}{h.changeNote && `: ${h.changeNote}`}</li>)}</ul></section>}
    </div>
  );
}
