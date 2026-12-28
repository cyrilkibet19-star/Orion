// Single source of truth for Orion's digital forms. Imported by the server (validation, hashing)
// and by the screens (rendering), so a form can never be validated against different fields
// than the ones the signer saw.
import { RELATIONSHIPS } from './onboarding.ts';

export type FormType = 'registration' | 'medical' | 'consent_agreement';
export type FieldType =
  | 'text' | 'tel' | 'email' | 'date' | 'textarea' | 'select' | 'radio' | 'checkbox' | 'yesno' | 'statement';

export interface FormField {
  key: string;
  label: string;
  type: FieldType;
  required?: boolean;
  options?: string[];
  help?: string;
  /** Show (and require) this field only when another field has this value. */
  showIf?: { key: string; equals: string };
}
export interface FormSection { title: string; description?: string; fields: FormField[] }
export interface FormTemplate {
  type: FormType;
  version: string;
  title: string;
  /** account = one per family; swimmer = one per swimmer. */
  scope: 'account' | 'swimmer';
  confidential?: boolean;
  intro?: string;
  sections: FormSection[];
  /** Statements the signer must tick before signing. */
  declarations: string[];
}

/** Questions removed from newer versions. Still shown on forms that were signed when they existed. */
export const RETIRED_FIELD_LABELS: Record<string, string> = {
  idNumber: 'National ID / passport number',
  residentialArea: 'Residential area',
  postalAddress: 'Postal address',
};

export const FORM_TEMPLATES: Record<FormType, FormTemplate> = {
  registration: {
    type: 'registration',
    version: '1.1',
    title: 'Client & Swimmer Registration Form',
    scope: 'account',
    sections: [
      {
        title: 'A. Parent / guardian / client details',
        fields: [
          { key: 'fullLegalName', label: 'Full legal name', type: 'text', required: true },
          { key: 'relationship', label: 'Relationship to swimmer', type: 'select', options: RELATIONSHIPS, required: true },
          { key: 'mobile', label: 'Mobile number', type: 'tel', required: true },
          { key: 'altPhone', label: 'Alternative telephone number', type: 'tel' },
          { key: 'email', label: 'Email address', type: 'email', required: true },
        ],
      },
      {
        title: 'B. Second parent / authorised guardian',
        description: 'Optional. Leave blank if not applicable.',
        fields: [
          { key: 'g2Name', label: 'Full name', type: 'text' },
          { key: 'g2Relationship', label: 'Relationship to swimmer', type: 'text' },
          { key: 'g2Mobile', label: 'Mobile number', type: 'tel' },
          { key: 'g2Email', label: 'Email address', type: 'email' },
          { key: 'g2Access', label: 'Does this person need independent access to the family account?', type: 'yesno' },
        ],
      },
      {
        title: 'C. Emergency contact',
        fields: [
          { key: 'ecName', label: 'Emergency contact name', type: 'text', required: true },
          { key: 'ecRelationship', label: 'Relationship to swimmer', type: 'select', options: RELATIONSHIPS, required: true },
          { key: 'ecPhone', label: 'Primary telephone number', type: 'tel', required: true },
          { key: 'ecAltPhone', label: 'Alternative telephone number', type: 'tel' },
          { key: 'ecFacility', label: 'Preferred medical facility (optional)', type: 'text' },
        ],
      },
      {
        title: 'D. Authorised collection',
        description:
          'People allowed to collect the swimmer. Any change must be communicated to ORION AQUATICS through an approved channel.',
        fields: [
          { key: 'collect1Name', label: 'Person 1: full name', type: 'text' },
          { key: 'collect1Relationship', label: 'Person 1: relationship', type: 'text' },
          { key: 'collect1Phone', label: 'Person 1: telephone', type: 'tel' },
          { key: 'collect2Name', label: 'Person 2: full name', type: 'text' },
          { key: 'collect2Relationship', label: 'Person 2: relationship', type: 'text' },
          { key: 'collect2Phone', label: 'Person 2: telephone', type: 'tel' },
        ],
      },
    ],
    declarations: [
      'I confirm the information in this form is accurate and complete to the best of my knowledge.',
      'I understand that submitting this form does not activate the account or guarantee admission to a programme, and that registration is subject to review and approval by ORION AQUATICS.',
      'I understand every new swimmer must complete an initial assessment before official lessons, unless an authorised exception is documented.',
      'I will tell ORION AQUATICS of material changes to the swimmer\'s health, emergency contacts or other relevant information.',
      'Registration is subject to the ORION AQUATICS Terms & Conditions and policies.',
    ],
  },

  medical: {
    type: 'medical',
    version: '1.0',
    title: 'Swimmer Medical & Health Disclosure Form',
    scope: 'swimmer',
    confidential: true,
    intro:
      'Confidential, restricted access. This form collects health information needed to support safe participation, supervision and emergency preparedness.',
    sections: [
      {
        title: 'A. Medical history',
        description: 'Does the swimmer have any of the following?',
        fields: [
          { key: 'mhAsthma', label: 'Asthma or breathing difficulties', type: 'yesno', required: true },
          { key: 'mhHeart', label: 'Heart condition', type: 'yesno', required: true },
          { key: 'mhSeizures', label: 'Seizures or epilepsy', type: 'yesno', required: true },
          { key: 'mhFainting', label: 'Fainting or loss of consciousness', type: 'yesno', required: true },
          { key: 'mhDiabetes', label: 'Diabetes or blood sugar condition', type: 'yesno', required: true },
          { key: 'mhAllergiesSevere', label: 'Severe allergies', type: 'yesno', required: true },
          { key: 'mhSkin', label: 'Skin conditions or infections', type: 'yesno', required: true },
          { key: 'mhSurgery', label: 'Recent surgery or serious injury', type: 'yesno', required: true },
          { key: 'mhMobility', label: 'Mobility or physical limitations', type: 'yesno', required: true },
          { key: 'mhOther', label: 'Other relevant medical condition', type: 'yesno', required: true },
          { key: 'mhDetails', label: 'Details for any "Yes" answer above', type: 'textarea' },
        ],
      },
      {
        title: 'B. Allergies',
        fields: [
          { key: 'hasAllergies', label: 'Does the swimmer have any known allergies?', type: 'yesno', required: true },
          { key: 'allergyFood', label: 'Food allergies', type: 'text', showIf: { key: 'hasAllergies', equals: 'Yes' } },
          { key: 'allergyMedication', label: 'Medication allergies', type: 'text', showIf: { key: 'hasAllergies', equals: 'Yes' } },
          { key: 'allergyOther', label: 'Other allergies', type: 'text', showIf: { key: 'hasAllergies', equals: 'Yes' } },
          { key: 'allergyReactions', label: 'Known reactions or symptoms', type: 'textarea', showIf: { key: 'hasAllergies', equals: 'Yes' } },
        ],
      },
      {
        title: 'C. Medication',
        description:
          'Medication is only administered or assisted with under a separately documented authorisation. Parents must supply any needed medication and clear written instructions.',
        fields: [
          { key: 'onMedication', label: 'Is the swimmer currently taking medication?', type: 'yesno', required: true },
          { key: 'medName', label: 'Medication name', type: 'text', required: true, showIf: { key: 'onMedication', equals: 'Yes' } },
          { key: 'medReason', label: 'Reason for medication', type: 'text', showIf: { key: 'onMedication', equals: 'Yes' } },
          { key: 'medDose', label: 'Dosage and frequency', type: 'text', showIf: { key: 'onMedication', equals: 'Yes' } },
          { key: 'medInstructions', label: 'Relevant instructions', type: 'textarea', showIf: { key: 'onMedication', equals: 'Yes' } },
          { key: 'medDuringSwim', label: 'Is medication required to be available during swimming activities?', type: 'yesno', showIf: { key: 'onMedication', equals: 'Yes' } },
        ],
      },
      {
        title: 'D. Swimming-related health information',
        description: 'Has the swimmer previously experienced any of the following?',
        fields: [
          { key: 'swBreathing', label: 'Difficulty breathing during physical activity', type: 'yesno', required: true },
          { key: 'swFainting', label: 'Fainting during physical activity', type: 'yesno', required: true },
          { key: 'swIncident', label: 'Serious water-related incident', type: 'yesno', required: true },
          { key: 'swChlorine', label: 'Severe reaction to chlorine or pool chemicals', type: 'yesno', required: true },
          { key: 'swRestriction', label: 'Medical restriction on physical activity', type: 'yesno', required: true },
          { key: 'swDetails', label: 'Details for any "Yes" answer', type: 'textarea' },
          { key: 'currentRestriction', label: 'Does the swimmer currently have any restriction that may affect participation?', type: 'yesno', required: true },
          { key: 'currentRestrictionDetails', label: 'Please explain', type: 'textarea', showIf: { key: 'currentRestriction', equals: 'Yes' } },
        ],
      },
      {
        title: 'E. Emergency information',
        fields: [
          { key: 'emName', label: 'Emergency contact name', type: 'text', required: true },
          { key: 'emRelationship', label: 'Relationship', type: 'select', options: RELATIONSHIPS, required: true },
          { key: 'emPhone', label: 'Telephone', type: 'tel', required: true },
          { key: 'emAltPhone', label: 'Alternative contact', type: 'tel' },
          { key: 'emFacility', label: 'Preferred hospital / medical facility', type: 'text' },
          { key: 'emInstructions', label: 'Additional emergency instructions', type: 'textarea' },
        ],
      },
    ],
    declarations: [
      'I declare that the information provided is accurate and complete to the best of my knowledge.',
      'I will promptly tell ORION AQUATICS of any significant change in the swimmer\'s medical condition, and provide updated instructions and any medication required during activities.',
      'I understand that failing to disclose relevant medical information may affect ORION AQUATICS\' ability to assess and manage participation risks.',
      'I authorise ORION AQUATICS to share relevant health information only with personnel who reasonably need it for the swimmer\'s safety, supervision or emergency response, subject to applicable privacy obligations.',
    ],
  },

  consent_agreement: {
    type: 'consent_agreement',
    version: '1.0',
    title: 'Parent / Guardian Consent & Participation Agreement',
    scope: 'swimmer',
    intro:
      'This agreement sets out the basis on which a swimmer participates in ORION AQUATICS programmes. Read it together with the Terms & Conditions, Swimming Safety Policy and Privacy Notice.',
    sections: [
      {
        title: 'Participation details',
        fields: [
          { key: 'programme', label: 'Programme', type: 'text', required: true },
          { key: 'signerRelationship', label: 'Your relationship to the swimmer', type: 'select', options: RELATIONSHIPS, required: true },
        ],
      },
      {
        title: 'Key terms',
        fields: [
          { key: 't1', type: 'statement', label: 'Consent: I am the parent or legal guardian with authority to consent (adult swimmers consent for themselves). Participation is subject to registration, assessment and placement.' },
          { key: 't2', type: 'statement', label: 'Assessment and placement: every new swimmer is assessed before the first official lesson unless an authorised exception is documented. ORION AQUATICS decides group and level from demonstrated ability and safety, and may move a swimmer between groups where reasonably necessary.' },
          { key: 't3', type: 'statement', label: 'Medical disclosure: the Medical & Health Disclosure Form is truthful, and I will report significant changes. ORION AQUATICS may request more information or temporarily restrict participation for legitimate safety concerns.' },
          { key: 't4', type: 'statement', label: 'Swimming risks: aquatic activities carry inherent risks. ORION AQUATICS will apply reasonable supervision and safety procedures. This does not waive legal rights or excuse negligence or duties that cannot lawfully be excluded.' },
          { key: 't5', type: 'statement', label: 'Emergencies: where I cannot be reached, I authorise reasonable steps to seek urgent medical help, read together with the separate Emergency Medical Authorisation.' },
          { key: 't6', type: 'statement', label: 'Photography and video: this agreement does not authorise use of the swimmer\'s image for public marketing. That is a separate, optional consent, and refusing it does not prevent participation.' },
          { key: 't7', type: 'statement', label: 'Pool charges: pool fees are paid directly to the venue before pool access and are separate from ORION AQUATICS coaching fees.' },
        ],
      },
    ],
    declarations: [
      'I have read and understood this agreement and consent to the swimmer\'s participation under its terms.',
      'I will provide accurate information, ensure punctual attendance and equipment, follow collection procedures for minors, and pay applicable fees on the agreed terms.',
      'I have been given access to the Client Terms & Conditions, Swimming Safety and Conduct Policy, Fees and Payment Policy, Attendance, Cancellation and Refund Policy, Child Safeguarding Policy and Privacy Notice.',
    ],
  },
};

export const REQUIRED_FORMS: FormType[] = ['registration', 'medical', 'consent_agreement'];

export function isVisible(field: FormField, data: Record<string, unknown>): boolean {
  return !field.showIf || String(data[field.showIf.key] ?? '') === field.showIf.equals;
}

/** Returns a list of human-readable problems; empty means the answers are complete. */
export function validateFormData(template: FormTemplate, data: Record<string, unknown>): string[] {
  const problems: string[] = [];
  for (const section of template.sections) {
    for (const f of section.fields) {
      if (f.type === 'statement' || !isVisible(f, data)) continue;
      const v = data[f.key];
      if (f.required && (v === undefined || v === null || String(v).trim() === '')) {
        problems.push(`"${f.label}" is required.`);
      }
    }
  }
  const ack = data['__ack'];
  if (!Array.isArray(ack) || ack.length !== template.declarations.length || !ack.every((x) => x === true)) {
    problems.push('Every declaration must be accepted before signing.');
  }
  return problems;
}

export function ageOn(dob: string, on = new Date()): number | null {
  const d = new Date(dob);
  if (Number.isNaN(d.getTime())) return null;
  let age = on.getFullYear() - d.getFullYear();
  const m = on.getMonth() - d.getMonth();
  if (m < 0 || (m === 0 && on.getDate() < d.getDate())) age--;
  return age;
}

/** Deterministic JSON (sorted keys) so the same content always hashes the same. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

export interface PrefillSource {
  account: {
    guardianName: string; guardianPhone: string; guardianEmail: string; guardianRelationship: string;
    emergencyContactName: string; emergencyContactPhone: string; emergencyContactRelationship: string;
  };
  programmeName: string;
  /** Latest signed registration form, if any. */
  registration: Record<string, unknown> | null;
  /** Latest signed medical form of a sibling: only its emergency section is reused, never health answers. */
  siblingMedical: Record<string, unknown> | null;
  /** This same form if it was signed before (an update starts from the previous answers). */
  previous: Record<string, unknown> | null;
  isAdult: boolean;
  /** Health details the family already gave (sign-up or a later update). Only passed to the family itself. */
  reported?: { allergies: string; conditions: string; medications: string } | null;
}

/** Fills in what the family already told us so nothing is typed twice. Health answers are never guessed. */
export function buildPrefill(type: FormType, src: PrefillSource): Record<string, string> {
  const a = src.account;
  const reg = src.registration ?? {};
  const pick = (...v: unknown[]) => String(v.find((x) => x !== undefined && x !== null && String(x).trim() !== '') ?? '');
  const relationship = src.isAdult ? 'Self (adult swimmer)' : pick(a.guardianRelationship, reg['relationship']);
  let out: Record<string, string> = {};
  if (type === 'registration') {
    out = {
      fullLegalName: a.guardianName, relationship: pick(a.guardianRelationship), mobile: a.guardianPhone, email: a.guardianEmail,
      ecName: a.emergencyContactName, ecPhone: a.emergencyContactPhone, ecRelationship: a.emergencyContactRelationship,
    };
  } else if (type === 'medical') {
    const sib = src.siblingMedical ?? {};
    out = {
      emName: pick(sib['emName'], reg['ecName'], a.emergencyContactName),
      emPhone: pick(sib['emPhone'], reg['ecPhone'], a.emergencyContactPhone),
      emRelationship: pick(sib['emRelationship'], reg['ecRelationship'], a.emergencyContactRelationship),
      emAltPhone: pick(sib['emAltPhone'], reg['ecAltPhone']),
      emFacility: pick(sib['emFacility'], reg['ecFacility']),
    };
  } else {
    out = { programme: src.programmeName, signerRelationship: relationship };
  }
  if (src.previous) {
    for (const [k, v] of Object.entries(src.previous)) if (!k.startsWith('__') && typeof v === 'string' && v) out[k] = v;
    if (type === 'consent_agreement' && src.programmeName) out['programme'] = src.programmeName;
  }
  // Something already reported can never be lost by skimming the form: it arrives answered "Yes".
  if (type === 'medical' && src.reported) {
    const told = (v: string) => (v && !/^none( reported)?\.?$/i.test(v.trim()) ? v.trim() : '');
    const { allergies, conditions, medications } = src.reported;
    if (told(allergies)) Object.assign(out, { hasAllergies: 'Yes', allergyOther: told(allergies) });
    if (told(conditions)) Object.assign(out, { mhOther: 'Yes', mhDetails: told(conditions) });
    if (told(medications)) Object.assign(out, { onMedication: 'Yes', medName: told(medications) });
  }
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v));
}
