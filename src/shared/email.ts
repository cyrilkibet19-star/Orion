export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** One Google account, one key: Gmail ignores dots and anything after +, so clients often type it differently. */
export function emailKey(email: string): string {
  const e = email.trim().toLowerCase();
  const at = e.lastIndexOf('@');
  const domain = e.slice(at + 1);
  if (at < 1 || (domain !== 'gmail.com' && domain !== 'googlemail.com')) return e;
  return `${e.slice(0, at).split('+')[0]!.replace(/\./g, '')}@gmail.com`;
}
