import React from 'react';

export interface SwimmerDraft {
  firstName: string;
  lastName: string;
  dob: string;
  gender: string;
  swimCloudUrl: string;
  /** null until the parent answers. Never assumed. */
  hasHealthInfo: boolean | null;
  allergies: string;
  conditions: string;
  medications: string;
  /** Squad and training days (sign-up wizard). 0 = not chosen. */
  programmeId?: number;
  slotIds?: number[];
  /** Joining t-shirt. */
  kit?: { productId: number; size: string } | null;
}

export const blankSwimmer = (lastName = ''): SwimmerDraft => ({
  firstName: '', lastName, dob: '', gender: '', swimCloudUrl: '', hasHealthInfo: null, allergies: '', conditions: '', medications: '',
});

export const fieldCls =
  'mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-[#0B1F3A] focus:border-[#0284C7] focus:outline-none focus:ring-2 focus:ring-sky-200';
export const labelCls = 'block text-xs font-semibold text-slate-700';

export const SwimmerFields: React.FC<{ value: SwimmerDraft; onChange: (patch: Partial<SwimmerDraft>) => void; idPrefix: string }> = ({ value: sw, onChange, idPrefix }) => {
  const who = sw.firstName.trim() || 'this swimmer';
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={labelCls}>First name
          <input className={fieldCls} value={sw.firstName} autoComplete="off" onChange={(e) => onChange({ firstName: e.target.value })} />
        </label>
        <label className={labelCls}>Last name
          <input className={fieldCls} value={sw.lastName} autoComplete="off" onChange={(e) => onChange({ lastName: e.target.value })} />
        </label>
        <label className={labelCls}>Date of birth
          <input type="date" className={fieldCls} value={sw.dob} max={new Date().toISOString().slice(0, 10)} onChange={(e) => onChange({ dob: e.target.value })} />
        </label>
        <label className={labelCls}>Gender
          <select className={fieldCls} value={sw.gender} onChange={(e) => onChange({ gender: e.target.value })}>
            <option value="">Select…</option>
            <option>Female</option>
            <option>Male</option>
          </select>
        </label>
      </div>

      <fieldset className="rounded-xl border border-slate-200 bg-white p-4">
        <legend className="sr-only">Health</legend>
        <p className="text-sm font-semibold text-[#0B1F3A]">Does {who} have any allergies, medical conditions or medication?</p>
        <p className="mt-0.5 text-xs text-slate-500">Helps our coaches keep {who} safe in the pool. Only authorised Orion staff can open it.</p>
        <div className="mt-3 grid grid-cols-2 gap-2">
          {([[false, 'No'], [true, 'Yes']] as const).map(([v, text]) => (
            <label key={text} className={`flex min-h-11 cursor-pointer items-center justify-center rounded-lg border text-sm font-semibold ${sw.hasHealthInfo === v ? 'border-[#0284C7] bg-sky-50 text-[#0369A1]' : 'border-slate-300 text-slate-600'}`}>
              <input type="radio" className="sr-only" name={`${idPrefix}-health`} checked={sw.hasHealthInfo === v} onChange={() => onChange({ hasHealthInfo: v })} />
              {text}
            </label>
          ))}
        </div>
        {sw.hasHealthInfo && (
          <div className="mt-3 grid gap-3">
            <label className={labelCls}>Allergies
              <input className={fieldCls} value={sw.allergies} placeholder="e.g. peanuts, penicillin" onChange={(e) => onChange({ allergies: e.target.value })} />
            </label>
            <label className={labelCls}>Medical conditions
              <input className={fieldCls} value={sw.conditions} placeholder="e.g. asthma" onChange={(e) => onChange({ conditions: e.target.value })} />
            </label>
            <label className={labelCls}>Medication
              <input className={fieldCls} value={sw.medications} placeholder="e.g. inhaler before exercise" onChange={(e) => onChange({ medications: e.target.value })} />
            </label>
          </div>
        )}
      </fieldset>
    </div>
  );
};
