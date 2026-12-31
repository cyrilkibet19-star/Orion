import { isEmail, isPhone } from './onboarding.ts';

export interface Contact { phone: string; whatsapp: string; email: string; hours: string }
export const DEFAULT_CONTACT: Contact = { phone: '0745 199 279', whatsapp: '0745 199 279', email: '', hours: '' };

export function validateContact(input: unknown): { ok: true; value: Contact } | { ok: false; error: string } {
  const b = (input ?? {}) as Record<string, unknown>;
  const s = (k: string, max: number) => (typeof b[k] === 'string' ? (b[k] as string).trim().slice(0, max) : '');
  const value = { phone: s('phone', 30), whatsapp: s('whatsapp', 30), email: s('email', 120), hours: s('hours', 120) };
  if (!isPhone(value.phone)) return { ok: false, error: 'Enter the phone number clients should call.' };
  if (value.whatsapp && !isPhone(value.whatsapp)) return { ok: false, error: 'Enter a valid WhatsApp number, or leave it empty.' };
  if (value.email && !isEmail(value.email)) return { ok: false, error: 'Enter a valid email, or leave it empty.' };
  return { ok: true, value };
}
/** Kenyan numbers in the form wa.me needs: 0712 345 678 -> 254712345678. */
export const waNumber = (p: string) => { const d = p.replace(/\D/g, ''); return /^0\d{9}$/.test(d) ? `254${d.slice(1)}` : d; };
