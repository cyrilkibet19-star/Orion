import React, { useState } from 'react';
import { FileText } from 'lucide-react';
import { apiUrl } from '../lib/api';
import { DAY_ORDER, DAY_SHORT, clock12 } from '../lib/catalog';
import { dateLabel } from '../shared/billing';
import { EVENT_TYPE_LABEL } from '../shared/config';

/** An event as families and visitors see it. */
export interface PublicEvent {
  id: number; branchId: number | null; title: string; eventType: string; eventDate: string; endDate: string | null; venue: string;
  eligibleProgrammes: string; minAge: number; maxAge: number; feeKes: number; feeLater: boolean; importantInfo: string; entriesClose: string | null; weeklyFeeKes: number | null; walkInFeeKes: number | null;
  trainingDays: number[]; transportNotes: string; description: string; flyerUrl: string;
  sessionsJson: Array<{ name: string; startTime: string; endTime: string; fullDates?: string[] }>;
  /** Galas: open to everyone in the age range, staff still choosing, or only the swimmers they selected. */
  entry?: 'all' | 'choosing' | 'selected';
  /** A gala over several days: the days still open to choose. */
  days?: string[];
  weeks?: Array<{ monday: string; dates: string[] }>;
}
type Shape = Pick<PublicEvent, 'eventType' | 'eventDate' | 'endDate' | 'venue' | 'feeKes' | 'feeLater' | 'weeklyFeeKes' | 'walkInFeeKes' | 'trainingDays'>;
const kes = (n: number) => `KES ${n.toLocaleString()}`;
export const eventWhen = (e: Shape) => (e.endDate && e.endDate !== e.eventDate ? `${dateLabel(e.eventDate)} to ${dateLabel(e.endDate)}` : dateLabel(e.eventDate));
/** "Mon to Fri" for a run of days, else each day. */
export function daysText(days: number[]): string {
  const d = DAY_ORDER.filter((x) => days.includes(x));
  const run = d.length > 2 && d.every((x, i) => i === 0 || DAY_ORDER.indexOf(x) === DAY_ORDER.indexOf(d[i - 1]!) + 1);
  return run ? `${DAY_SHORT[d[0]!]} to ${DAY_SHORT[d[d.length - 1]!]}` : d.map((x) => DAY_SHORT[x]).join(', ');
}
export const eventPrice = (e: Shape) => (e.eventType === 'camp' && e.weeklyFeeKes !== null ? `${kes(e.weeklyFeeKes)} a week, ${kes(e.walkInFeeKes ?? 0)} walk-in` : e.feeLater ? 'Charged per race' : e.feeKes === 0 ? 'Free' : kes(e.feeKes));
export const typeLabel = (t: string) => EVENT_TYPE_LABEL[t] ?? t;
export const sessionTime = (s: { name: string; startTime: string; endTime: string }) => `${s.name}, ${clock12(s.startTime)} to ${clock12(s.endTime)}`;

/** The uploaded flyer: the picture itself, or a button when it is a PDF. Opens full size. */
export const Flyer: React.FC<{ url: string; title: string }> = ({ url, title }) => {
  const [pdf, setPdf] = useState(false);
  if (!url) return null;
  const href = apiUrl(url);
  return pdf ? (
    <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-[#0284C7] px-4 text-sm font-semibold text-[#0284C7]"><FileText className="h-4 w-4" />Open the flyer</a>
  ) : (
    <a href={href} target="_blank" rel="noopener noreferrer" aria-label={`Open the flyer for ${title}`} className="block"><img src={href} alt={`Flyer for ${title}`} loading="lazy" onError={() => setPdf(true)} className="max-h-80 w-full rounded-xl border border-slate-200 bg-slate-50 object-contain" /></a>
  );
};
