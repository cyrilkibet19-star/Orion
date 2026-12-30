/**
 * The club policy document. Admins edit and publish it from the app; this is the first draft.
 * Lines starting "- " are rules. "~ " marks a rule suggested for review: the mark is removed
 * before anything is saved or shown to families.
 */
import type { BillingRules } from './billing.ts';

export interface PolicySection { id: string; title: string; body: string }
export type PolicyFigures = Record<string, string>;
export const MAX_POLICY_SECTIONS = 30;

export function policyFigures(r: BillingRules, tiers: Array<{ sessionsPerWeek: number; monthlyFeeKes: number }>): PolicyFigures {
  const n = (x: number) => `KES ${x.toLocaleString('en-US')}`;
  return {
    session: n(r.sessionRateKes), upgradeDay: String(r.upgradeHalfFromDay), maxMonths: String(r.maxMonths), renewalDays: String(r.renewalNoticeDays),
    campWeek: n(r.campWeeklyKes), campWalkIn: n(r.campWalkInKes),
    tiers: tiers.map((t) => `${t.sessionsPerWeek} session${t.sessionsPerWeek === 1 ? '' : 's'} a week: ${n(t.monthlyFeeKes)} a month`).join('; '),
  };
}
export const fillFigures = (body: string, f: PolicyFigures) => body.replace(/\{\{(\w+)\}\}/g, (m, k: string) => f[k] ?? m);

const S = (id: string, title: string, lines: string): PolicySection => ({ id, title, body: lines.trim() });
export const POLICY_DRAFT: PolicySection[] = [
  S('about', 'About these policies', `
These are the rules for training with Orion Aquatics. They protect swimmers, keep sessions running well and make money matters clear. They apply to every swimmer, parent, guardian, coach, volunteer and visitor at an Orion session, camp, gala or trip.
- The parent or guardian who opens the account is responsible for it, and for making sure their swimmers understand these rules.
- An adult swimmer is responsible for their own account.
- The pools we use belong to their owners. Each pool's own rules apply as well as ours.
~ If a pool rule and an Orion rule differ, follow the stricter one.`),
  S('joining', 'Joining and your account', `
- Sign up in the app, or ask Orion staff to do it with you. Give true and complete details.
- All required documents must be signed before an account is approved.
- Orion places each swimmer in the squad that suits their ability, age and safety. An assessment may be needed first. The coach's decision on squad and lane is final.
- Joining fees include an Orion t-shirt for each new swimmer. You choose it from the t-shirts in the shop. It is handed over once your fees are cleared.
- Keep your phone number, email, emergency contact and your swimmer's health information up to date in the app.
~ Keep your sign-in private. Tell us straight away if you lose access or think someone else has used your account.`),
  S('training', 'Training days and attendance', `
- Pick each swimmer's training days in the app. Places are limited, and a place is yours once it shows on your account. Orion may confirm a pick or offer another time.
- You can swap days when there is space. Swapping the same number of days is free.
- Come on your own training days. If you need to come on a different day, ask first.
- Attendance is taken at every session for everyone in the water.
~ Arrive 10 minutes before the session, ready to swim. A swimmer who is more than 15 minutes late may be kept out of the water if they have missed the warm-up.
~ Collect children within 15 minutes of the end of the session.
~ Tell Orion before the session if your swimmer will be absent.
- Orion may change a time, coach, lane or venue when needed. We will tell you through the app.`),
  S('fees', 'Fees and payment', `
- Monthly training fees: {{tiers}}.
- When training does not cover every week of a month, the sessions are counted and charged at {{session}} each, up to the monthly fee.
- You can pay for 1 to {{maxMonths}} months at a time. We ask you to renew {{renewalDays}} days before your plan ends.
- Adding training days moves you to the higher package. Before day {{upgradeDay}} of the month you pay the full difference. From day {{upgradeDay}} you pay half of the difference for that month.
- Camps cost {{campWeek}} a week, or {{campWalkIn}} for each walk-in session, unless the camp notice says otherwise. Galas, trips, clinics, special sessions and private coaching are charged separately, and you see the price before you agree.
- Pay only through the payment methods shown in the app. Orion will never ask you to pay to a coach's personal number.
- Send us your payment confirmation in the app. A payment counts once Orion has verified it.
~ Training fees are due within 7 days of the charge. If a balance is more than 14 days late, we may pause training until it is paid. Talk to us early if you are having difficulty.
~ Check your balance and tell us about any mistake within 30 days.`),
  S('refunds', 'Missed sessions, cancellations and refunds', `
~ Sessions your swimmer misses are not refunded.
~ If you tell us at least 12 hours before, we will offer one make-up session a month when another session has space. It must be used in the same paid period.
~ If illness or injury keeps a swimmer out for two weeks or more, send a doctor's note. We will move the unused sessions to a later date.
- If Orion cancels a session, we offer a replacement session or credit on your account.
~ If lightning, bad weather or a pool fault stops a session after half of it has been done, it counts as a full session. If it is stopped earlier, it is replaced.
~ To stop training, tell us at least 14 days before your plan ends. Full months you have paid for and not started are refunded, or kept as credit if you prefer. A month that has started is not refunded.
~ Camp, gala and trip fees are refunded in full if you cancel at least 7 days before the start, less any costs already paid for you, such as entry fees or transport. Later cancellations are not refunded except on medical grounds.
~ Approved refunds are paid within 14 days to the number or account that made the payment.`),
  S('pool', 'Pool charges', `
- Pool charges are separate from Orion training fees. They are set by the pool and paid to the pool.
- Pay each day your swimmer trains, or pay upfront for a number of days from your subscription period.
- Always get a receipt. If you pay upfront, share the receipt with Orion straight away so we can keep track of the days you have left.
- When your paid days are finished, top up or pay each day.
- A pool may refuse entry when its charge has not been paid. Orion cannot refund pool charges.`),
  S('shop', 'Shop and kit', `
- Order in the app for a swimmer or for an adult. Orion calls you soon after to confirm the order and guide you on payment.
- Shop orders are paid separately from training fees. Nothing is delivered before it is paid for in full.
- A joining t-shirt is handed over when the swimmer's fees are cleared.
~ Check sizes before ordering. Unworn kit with its labels can be exchanged within 7 days. Printed or personalised kit can only be exchanged if it is faulty or we made a mistake.`),
  S('safety', 'Swimming safety', `
- Nobody enters the water before a coach says so, or without a coach or lifeguard on the poolside.
- Walk, do not run. Dive only where and when the coach allows it.
- Follow every instruction from coaches and lifeguards straight away.
- No breath-holding contests or long underwater swims. They can cause a blackout, even in strong swimmers.
~ At the first thunder or lightning everyone leaves the water. We wait 30 minutes after the last thunder before going back in.
~ Wear a proper swimsuit and a cap. Shower before swimming. No jewellery, chewing gum or glass on the poolside.
~ A parent or a named adult must stay at the venue while a child under 8 is training.
~ Orion is responsible for children from the start of their session to its end. Parents are responsible for them before and after, including in changing rooms and other pools.
- Every accident, injury or near miss must be reported to the coach the same day. Orion keeps a record.`),
  S('health', 'Health and medicine', `
- Tell us about any medical condition, allergy, injury or medicine that could affect swimming, and update it when it changes. This includes asthma, epilepsy, heart conditions and fainting.
- Swimmers who need an inhaler or an auto-injector must bring it to every session.
~ Stay away from the pool when unwell. After diarrhoea or vomiting, wait 48 hours after it stops. If a doctor says the cause is cryptosporidium, wait 14 days.
~ Do not swim with an open wound, an infectious skin condition or an eye infection.
~ After a head injury or a blackout, a swimmer returns only with a doctor's clearance.
- In an emergency we give first aid, call for medical help and contact you. Medical costs are paid by the family or its insurance.`),
  S('safeguarding', 'Child safeguarding', `
Every child has the right to swim in a safe place, free from abuse, bullying and pressure. A child's safety comes before results, reputation or money.
~ Coaches and volunteers are vetted before they work with children and agree to a code of conduct.
~ Coaches do not spend time alone with a child out of sight of others. Private coaching takes place in view of other adults.
~ Coaches do not message a child privately. Messages go to the parent, or to a group that includes a parent.
~ Adults do not share changing rooms with children who are not their own. Phones and cameras are never used in changing rooms, toilets or showers.
~ Coaches touch a swimmer only when it is needed to teach or keep them safe, and explain it first.
~ A child leaves only with a parent or an adult the parent has named to us.
- Tell Orion straight away if you are worried about a child or about how an adult behaves. We take every concern seriously, act quickly and share it only with people who need to know.
~ We report suspected abuse to the authorities. If a child is in danger, call the police on 999 or 112. Childline Kenya is free on 116.`),
  S('conduct', 'Conduct', `
- Swimmers respect coaches, teammates, officials and property, listen, and try their best.
- Parents support from the viewing area and leave coaching to the coach. Speak to the coach after the session, not during it.
- Coaches treat swimmers fairly, prepare their sessions and are good role models.
- Bullying, discrimination, violence, threats, abusive language and theft are not allowed, in person or online.
~ No smoking, vaping, alcohol or drugs at training or events.
~ Orion supports clean sport. Doping is never allowed. Check medicines and supplements before competing.
~ Breaking the rules normally leads to a warning, then a meeting with the family, then suspension or removal. Serious cases, or any risk to safety, can mean immediate suspension. Families are heard before a final decision.
~ When a swimmer is removed for serious misconduct, the current month is not refunded.`),
  S('events', 'Galas, camps and trips', `
- Coaches choose who competes and in which events, based on readiness, attendance and conduct.
- Register and pay by the date given. A place is confirmed when Orion confirms it.
- Camps train from Monday to Friday unless the camp notice says otherwise.
~ On trips, swimmers stay with the team and follow the team leader. Parents give written consent and emergency details before we travel.
~ Wear Orion team kit at galas and team events.`),
  S('photos', 'Photos and video', `
- We use photos or video of a child for publicity only if the parent has agreed. You can change your mind at any time and we will stop using them.
~ Coaches may film swimmers to improve technique. These videos are used only for coaching.
~ Parents may photograph their own child. Do not post pictures of other people's children without their parent's permission.`),
  S('privacy', 'Privacy', `
- We collect what we need to run training safely: contact details, swimmer details, health information, attendance, signed documents and payment records.
- We handle personal data under the Kenya Data Protection Act, 2019. For a child, we act with the consent of the parent or guardian.
- Only staff who need health information can open it, and each time it is opened is recorded.
- We do not sell personal data. We share it only with people who need it to provide the service, such as the pool or a gala organiser, in a medical emergency, or when the law requires it.
- You can ask to see, correct or delete your data. Some records, such as payments and signed documents, may have to be kept for legal reasons.
~ If you are not satisfied with our answer, you can complain to the Office of the Data Protection Commissioner.`),
  S('property', 'Belongings and damage', `
~ Look after your belongings. Orion is not responsible for items lost, stolen or damaged at the pool, unless it was our fault.
~ Lost property is kept for 30 days.
~ Families pay for damage their swimmer causes on purpose.`),
  S('complaints', 'Questions and complaints', `
- Speak to your coach first. If it is not solved, call or WhatsApp Orion on 0745 199 279 and ask for a manager.
~ We reply to a complaint within 2 working days and aim to settle it within 14 days.
- Nobody is treated badly for raising a concern in good faith.
- Report a child safety concern straight to a manager, not only to the coach.`),
  S('changes', 'Changes to these policies', `
- Orion may update these policies. You get a notice in the app each time, saying what changed.
~ We give at least 14 days' notice before a change that raises fees or reduces your rights. A change needed for safety or by law can start at once.
- A change in price does not alter charges already made.
- The newest version is always in the app, with its date and version number.
- These policies do not take away any right you have under the laws of Kenya.`),
];

/** What is saved and shown: no review marks. */
export const cleanDraft = (): PolicySection[] => POLICY_DRAFT.map((s) => ({ ...s, body: s.body.replace(/^~ /gm, '- ') }));

export function validatePolicy(input: unknown): { ok: true; value: PolicySection[] } | { ok: false; error: string } {
  if (!Array.isArray(input) || input.length < 1 || input.length > MAX_POLICY_SECTIONS) return { ok: false, error: `Keep between 1 and ${MAX_POLICY_SECTIONS} sections.` };
  const out: PolicySection[] = [];
  for (const [i, raw] of input.entries()) {
    const r = (raw ?? {}) as Record<string, unknown>;
    const title = typeof r['title'] === 'string' ? r['title'].trim().slice(0, 100) : '';
    const body = typeof r['body'] === 'string' ? r['body'].trim().slice(0, 8000) : '';
    if (title.length < 2 || body.length < 5) return { ok: false, error: `Section ${i + 1} needs a title and some text.` };
    const id = typeof r['id'] === 'string' && /^[a-z0-9-]{1,40}$/.test(r['id']) && !out.some((x) => x.id === r['id']) ? r['id'] : `section-${i + 1}-${out.length}`;
    out.push({ id, title, body });
  }
  return { ok: true, value: out };
}
