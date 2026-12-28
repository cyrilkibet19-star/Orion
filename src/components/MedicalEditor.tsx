import React, { useState } from 'react';
import { fieldCls, labelCls } from './SwimmerFields';
import type { MedicalInput } from '../shared/onboarding';

/** One editor for a swimmer's health details, used by the parent and by authorised staff. */
export const MedicalEditor: React.FC<{ initial: Partial<MedicalInput> | null; onSave: (m: MedicalInput) => Promise<string | null>; onCancel: () => void }> = ({ initial, onSave, onCancel }) => {
  const [m, setM] = useState<MedicalInput>({ allergies: '', conditions: '', medications: '', doctorName: '', doctorPhone: '', notes: '', ...pickFields(initial) });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const area = (k: keyof MedicalInput, label: string, hint: string) => (
    <label className={labelCls}>{label}
      <textarea rows={2} className={fieldCls} placeholder={hint} value={m[k]} onChange={(e) => setM({ ...m, [k]: e.target.value })} />
    </label>
  );
  const save = async () => {
    setBusy(true); setError(null);
    const msg = await onSave(m).catch(() => 'Could not save. Check your connection and try again.');
    setBusy(false);
    if (msg) setError(msg);
  };
  return (
    <div className="space-y-3">
      {area('allergies', 'Allergies', 'Write "None" if there are none')}
      {area('conditions', 'Medical conditions', 'Write "None" if there are none')}
      {area('medications', 'Medication', 'Name, dose and when it is needed, or "None"')}
      {area('notes', 'What should a coach do in an emergency? (optional)', '')}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={labelCls}>Doctor or clinic (optional)<input className={fieldCls} value={m.doctorName} onChange={(e) => setM({ ...m, doctorName: e.target.value })} /></label>
        <label className={labelCls}>Doctor phone (optional)<input type="tel" className={fieldCls} value={m.doctorPhone} onChange={(e) => setM({ ...m, doctorPhone: e.target.value })} /></label>
      </div>
      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <div className="flex gap-3">
        <button type="button" onClick={onCancel} className="min-h-12 rounded-xl border border-slate-300 bg-white px-5 text-sm font-semibold text-slate-700">Cancel</button>
        <button type="button" onClick={save} disabled={busy} className="min-h-12 flex-1 rounded-xl bg-[#0284C7] text-sm font-semibold text-white disabled:opacity-50">{busy ? 'Saving…' : 'Save health information'}</button>
      </div>
    </div>
  );
};

function pickFields(i: Partial<MedicalInput> | null): Partial<MedicalInput> {
  if (!i) return {};
  const { allergies, conditions, medications, doctorName, doctorPhone, notes } = i;
  return Object.fromEntries(Object.entries({ allergies, conditions, medications, doctorName, doctorPhone, notes }).filter(([, v]) => typeof v === 'string'));
}
