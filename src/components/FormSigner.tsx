import React, { useMemo, useState } from 'react';
import { Loader2, ShieldCheck } from 'lucide-react';
import { FORM_TEMPLATES, ageOn, isVisible, validateFormData, type FormField, type FormTemplate, type FormType } from '../shared/formTemplates';
import { SignaturePad, type SignatureInputType } from './SignaturePad';

export type FormValues = Record<string, unknown>;

const inputCls = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-[#0B1F3A] focus:border-[#0284C7] focus:outline-none focus:ring-2 focus:ring-sky-200';

const Field: React.FC<{ field: FormField; value: unknown; readOnly?: boolean; onChange: (v: string) => void }> = ({ field, value, readOnly, onChange }) => {
  const id = `f-${field.key}`;
  const v = String(value ?? '');
  const label = (
    <label htmlFor={id} className="mb-1 block text-xs font-semibold text-slate-700">
      {field.label}
      {field.required && <span className="text-red-600"> *</span>}
    </label>
  );
  if (field.type === 'statement') {
    return <p className="rounded-lg bg-slate-50 p-3 text-sm leading-relaxed text-slate-700">{field.label}</p>;
  }
  if (field.type === 'yesno' || field.type === 'radio') {
    const opts = field.type === 'yesno' ? ['Yes', 'No'] : field.options ?? [];
    return (
      <fieldset className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2.5">
        <legend className="sr-only">{field.label}</legend>
        <span className="text-sm text-slate-800">{field.label}{field.required && <span className="text-red-600"> *</span>}</span>
        <span className="flex gap-2">
          {opts.map((o) => (
            <label key={o} className={`flex min-h-11 min-w-14 cursor-pointer items-center justify-center rounded-lg border px-4 text-sm font-semibold ${v === o ? 'border-[#0284C7] bg-sky-50 text-[#0369A1]' : 'border-slate-200 text-slate-600'}`}>
              <input type="radio" className="sr-only" name={field.key} checked={v === o} onChange={() => onChange(o)} />
              {o}
            </label>
          ))}
        </span>
      </fieldset>
    );
  }
  if (field.type === 'textarea') {
    return <div>{label}<textarea id={id} rows={3} value={v} onChange={(e) => onChange(e.target.value)} className={inputCls} /></div>;
  }
  if (field.type === 'select') {
    return (
      <div>{label}
        <select id={id} value={v} onChange={(e) => onChange(e.target.value)} className={inputCls}>
          <option value="">Select…</option>
          {/* An answer from an older version of the form stays selectable. */}
          {v && !(field.options ?? []).includes(v) && <option>{v}</option>}
          {(field.options ?? []).map((o) => <option key={o}>{o}</option>)}
        </select>
      </div>
    );
  }
  const htmlType = field.type === 'tel' ? 'tel' : field.type === 'email' ? 'email' : field.type === 'date' ? 'date' : 'text';
  return <div>{label}<input id={id} type={htmlType} value={v} readOnly={readOnly} onChange={(e) => onChange(e.target.value)} className={`${inputCls} ${readOnly ? 'bg-slate-100' : ''}`} autoComplete="off" /></div>;
};

export interface SignPayload {
  formType: FormType;
  swimmerId: number | null;
  data: FormValues;
  signerName: string;
  signerRole: 'parent' | 'guardian' | 'adult_swimmer';
  signatureImage: string;
  signatureInputType: SignatureInputType;
  presenceConfirmed: boolean;
  /** Consent agreement only: siblings this same signature also covers. */
  alsoSwimmerIds?: number[];
}

interface Props {
  template: FormTemplate;
  swimmer: { id: number; firstName: string; lastName: string; dob: string } | null;
  /** True when staff are capturing the form with the client present. */
  assisted?: boolean;
  initial?: FormValues;
  defaultSignerName?: string;
  /** Other under-18 swimmers who still need this same form. */
  siblings?: Array<{ id: number; firstName: string }>;
  /** Resolve with an error message to show, or null on success. */
  onSubmit: (payload: SignPayload) => Promise<string | null>;
  onCancel: () => void;
}

export const FormSigner: React.FC<Props> = ({ template, swimmer, assisted, initial, defaultSignerName, siblings = [], onSubmit, onCancel }) => {
  const [data, setData] = useState<FormValues>({ ...(initial ?? {}), __ack: template.declarations.map(() => false) });
  const [signerName, setSignerName] = useState(defaultSignerName ?? '');
  const age = swimmer ? ageOn(swimmer.dob) : null;
  const isAdult = age !== null && age >= 18;
  const [role, setRole] = useState<'parent' | 'guardian' | 'adult_swimmer'>(isAdult ? 'adult_swimmer' : initial && /^(legal guardian|grandparent|aunt|sibling|other)/i.test(String(initial['signerRelationship'] ?? initial['relationship'] ?? '')) ? 'guardian' : 'parent');
  const [sig, setSig] = useState<{ png: string | null; type: SignatureInputType }>({ png: null, type: 'unknown' });
  const [present, setPresent] = useState(false);
  const [also, setAlso] = useState<number[]>(() => (template.type === 'consent_agreement' ? siblings.map((s) => s.id) : []));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const set = (k: string, v: string) => setData((d) => ({ ...d, [k]: v }));
  const ack = (data['__ack'] as boolean[]) ?? [];
  const problems = useMemo(() => validateFormData(template, data), [template, data]);
  const ready = problems.length === 0 && signerName.trim().length >= 3 && !!sig.png && (!assisted || present);

  const submit = async () => {
    if (!ready || !sig.png) return;
    setBusy(true);
    setError(null);
    const msg = await onSubmit({
      formType: template.type,
      swimmerId: template.scope === 'swimmer' ? swimmer!.id : null,
      data,
      signerName: signerName.trim(),
      signerRole: role,
      signatureImage: sig.png,
      signatureInputType: sig.type,
      presenceConfirmed: present,
      ...(also.length > 0 ? { alsoSwimmerIds: also } : {}),
    });
    setBusy(false);
    if (msg) setError(msg);
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-xl font-bold text-[#0B1F3A]">{template.title}</h2>
        <p className="text-xs text-slate-500">
          Version {template.version}{swimmer ? ` · ${swimmer.firstName} ${swimmer.lastName}` : ' · Family account'}
        </p>
        {template.intro && <p className="mt-2 text-sm text-slate-600">{template.intro}</p>}
        {template.confidential && (
          <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800">
            <ShieldCheck className="h-3.5 w-3.5" /> Confidential: visible only to authorised staff
          </p>
        )}
      </div>

      {template.sections.map((section) => (
        <section key={section.title} className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
          <div>
            <h3 className="text-sm font-bold text-[#0B1F3A]">{section.title}</h3>
            {section.description && <p className="text-xs text-slate-500">{section.description}</p>}
            {section.fields.filter((f) => f.type === 'yesno' && f.required && !f.showIf).length >= 3 && (
              <button
                type="button"
                onClick={() => setData((d) => ({ ...d, ...Object.fromEntries(section.fields.filter((f) => f.type === 'yesno' && f.required && !f.showIf && !d[f.key]).map((f) => [f.key, 'No'])) }))}
                className="mt-2 min-h-11 rounded-lg border border-[#0284C7] px-4 text-xs font-semibold text-[#0284C7]"
              >
                None of these apply: answer No to the rest
              </button>
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {section.fields.filter((f) => isVisible(f, data)).map((f) => (
              <div key={f.key} className={f.type === 'textarea' || f.type === 'yesno' || f.type === 'statement' ? 'sm:col-span-2' : ''}>
                <Field field={f} value={data[f.key]} readOnly={f.key === 'programme' && Boolean(initial?.['programme'])} onChange={(v) => set(f.key, v)} />
              </div>
            ))}
          </div>
        </section>
      ))}

      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
        <h3 className="text-sm font-bold text-[#0B1F3A]">Declaration</h3>
        {template.declarations.map((text, i) => (
          <label key={i} className="flex cursor-pointer items-start gap-3 text-sm text-slate-700">
            <input
              type="checkbox"
              className="mt-1 h-4 w-4 shrink-0 accent-[#0284C7]"
              checked={ack[i] === true}
              onChange={(e) => setData((d) => ({ ...d, __ack: (d['__ack'] as boolean[]).map((x, j) => (j === i ? e.target.checked : x)) }))}
            />
            <span>{text}</span>
          </label>
        ))}
      </section>

      <section className="space-y-4 rounded-2xl border border-sky-200 bg-sky-50/40 p-4 sm:p-5">
        <h3 className="text-sm font-bold text-[#0B1F3A]">Sign</h3>
        <p className="text-xs text-slate-600">
          {swimmer
            ? age !== null && age < 18
              ? `${swimmer.firstName} is under 18, so a parent or legal guardian signs.`
              : `${swimmer.firstName} is 18 or over and signs their own form.`
            : 'A parent or legal guardian signs. An adult swimmer signs their own registration.'}
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="signer-name" className="mb-1 block text-xs font-semibold text-slate-700">Full name of signer *</label>
            <input id="signer-name" value={signerName} onChange={(e) => setSignerName(e.target.value)} className={inputCls} />
          </div>
          <div>
            <label htmlFor="signer-role" className="mb-1 block text-xs font-semibold text-slate-700">Signing as *</label>
            <select id="signer-role" value={role} onChange={(e) => setRole(e.target.value as typeof role)} className={inputCls}>
              {!isAdult && <option value="parent">Parent</option>}
              {!isAdult && <option value="guardian">Legal guardian</option>}
              {(isAdult || !swimmer) && <option value="adult_swimmer">Adult swimmer (self)</option>}
            </select>
          </div>
        </div>
        {template.type === 'consent_agreement' && siblings.length > 0 && !isAdult && (
          <fieldset className="rounded-lg border border-slate-200 bg-white p-3">
            <legend className="sr-only">Also sign for</legend>
            <p className="text-sm font-semibold text-[#0B1F3A]">This signature also covers</p>
            {siblings.map((s) => (
              <label key={s.id} className="flex min-h-11 items-center gap-3 text-sm text-slate-700">
                <input type="checkbox" className="h-5 w-5 accent-[#0284C7]" checked={also.includes(s.id)} onChange={(e) => setAlso((a) => (e.target.checked ? [...a, s.id] : a.filter((x) => x !== s.id)))} />
                {s.firstName}
              </label>
            ))}
          </fieldset>
        )}
        <SignaturePad onChange={(png, type) => setSig({ png, type })} disabled={busy} />
        {assisted && (
          <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <input type="checkbox" className="mt-1 h-4 w-4 accent-[#0284C7]" checked={present} onChange={(e) => setPresent(e.target.checked)} />
            <span>The signer was present with me and signed on this device. I did not sign on their behalf.</span>
          </label>
        )}
      </section>

      {!ready && (
        <p className="text-xs text-slate-500" role="status">
          {problems[0] ?? (signerName.trim().length < 3 ? 'Type the signer\'s full name.' : !sig.png ? 'Draw the signature above.' : assisted && !present ? 'Confirm the signer was present.' : '')}
        </p>
      )}
      {error && <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700" role="alert">{error}</p>}
      <div className="flex gap-3">
        <button type="button" onClick={onCancel} disabled={busy} className="rounded-xl border border-slate-300 px-5 py-3 text-sm font-semibold text-slate-700">Cancel</button>
        <button type="button" onClick={submit} disabled={!ready || busy} className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#0284C7] px-5 py-3 text-sm font-semibold text-white disabled:opacity-40">
          {busy && <Loader2 className="h-4 w-4 animate-spin" />} Sign &amp; submit
        </button>
      </div>
    </div>
  );
};

export { FORM_TEMPLATES };
