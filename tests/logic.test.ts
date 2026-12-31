import { validateFeeTiers, validateEvent, validateVenue, validatePoolCharge, validateProduct, validateSettings } from '../src/shared/config.ts';
import { activeSessions, dateIsActive, monthCover, rolloverCount } from '../src/shared/standing';
import { csvCell, sessionLines, tally } from '../src/shared/insights';
import { validateContact, waNumber } from '../src/shared/contact';
import { DEFAULT_NOTIFY, isTime } from '../src/shared/notifications';
import { mpesaCode } from '../src/shared/config';
import { ageOn } from '../src/shared/slots';
import { poolDays, poolLedger } from '../src/shared/poolFees';
import { POLICY_DRAFT, cleanDraft, fillFigures, policyFigures, validatePolicy } from '../src/shared/policies';
import { DEFAULT_BILLING_RULES, quoteCamp, quoteChange, quoteNewPlan, slotLevel, type QuoteContext, type QuoteResult } from '../src/shared/billing';
import { CAPABILITIES, grantProblem, isAllowed } from '../src/shared/authority';
import { ROLE_CAPABILITIES } from '../src/db/seed';
import { FEE_TIERS, monthlyFeeKes, SESSION_RATE_KES } from '../src/shared/fees.ts';
// Run with: npm run test:logic
import assert from 'node:assert/strict';
import { buildPaymentInstructions, validatePaymentChannel } from '../src/shared/paymentChannel.ts';
import {
  attendanceWindowError,
  bookingOutcome,
  findSlotConflicts,
  slotOccurrences,
  slotsConflict,
  swimmerClash,
  todayInNairobi,
  validateSlotInput,
  type SlotShape,
} from '../src/shared/slots.ts';
import { buildFeed, clampRange, validateCalendarEvent, type FeedInput } from '../src/shared/calendar.ts';

import { buildRobotsTxt, buildSitemap, cleanBaseUrl, renderIndexHtml } from '../src/shared/seo.ts';

import { broadcastReaches, medicalFromSwimmer, onboardingStage, overrideAppliesTo, validateMedical, validateSwimmer } from '../src/shared/onboarding.ts';
import { FORM_TEMPLATES, buildPrefill } from '../src/shared/formTemplates.ts';

let passed = 0;
function check(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  ok  ${name}`);
  } catch (e) {
    console.error(`FAIL  ${name}\n`, e);
    process.exitCode = 1;
  }
}

// ---- payment channel ----
check('till with 6 digits is valid', () => {
  const r = validatePaymentChannel({ channelType: 'till', shortcode: '123456', displayName: 'Orion Aquatics' });
  assert.equal(r.errors.length, 0);
  assert.equal(r.value?.channelType, 'till');
});
check('shortcode must be 5-7 digits', () => {
  for (const bad of ['1234', '12345678', '12ab56', '', ' ']) {
    assert.ok(validatePaymentChannel({ channelType: 'till', shortcode: bad }).errors.length > 0, bad);
  }
});
check('unknown channel type is rejected', () => {
  assert.ok(validatePaymentChannel({ channelType: 'bank', shortcode: '123456' }).errors.length > 0);
});
check('till instructions carry no account reference', () => {
  const ins = buildPaymentInstructions({ channelType: 'till', shortcode: '123456', displayName: '', instructions: '' }, 'OA-1');
  assert.equal(ins.requiresAccountReference, false);
  assert.equal(ins.fields.length, 1);
  assert.ok(ins.steps.some((s) => s.includes('Buy Goods')));
});
check('paybill instructions include the account number', () => {
  const ins = buildPaymentInstructions({ channelType: 'paybill', shortcode: '522522', displayName: '', instructions: '' }, 'OA-1042');
  assert.equal(ins.requiresAccountReference, true);
  assert.ok(ins.fields.some((f) => f.value === 'OA-1042'));
});

// ---- slots ----
const base: SlotShape = { id: 1, branchId: 1, dayOfWeek: 1, startTime: '16:00', endTime: '17:00', laneFrom: 1, laneTo: 3, effectiveFrom: '2027-01-01', effectiveTo: null, status: 'active', capacity: 10 };
check('slot validation accepts a good slot', () => {
  assert.deepEqual(validateSlotInput({ ...base, title: 'Squad A' }), []);
});
check('slot validation rejects bad times, lanes, capacity', () => {
  assert.ok(validateSlotInput({ ...base, title: 'x', endTime: '15:00' }).length > 0);
  assert.ok(validateSlotInput({ ...base, title: 'Squad', laneFrom: 4, laneTo: 2 }).length > 0);
  assert.ok(validateSlotInput({ ...base, title: 'Squad', capacity: 0 }).length > 0);
  assert.ok(validateSlotInput({ ...base, title: 'Squad', startTime: '25:00' }).length > 0);
  assert.ok(validateSlotInput({ ...base, title: 'Squad', effectiveFrom: '2027-02-30' }).length > 0);
});
check('overlapping time + lanes at same venue conflict', () => {
  assert.equal(slotsConflict(base, { ...base, id: 2, startTime: '16:30', endTime: '17:30', laneFrom: 3, laneTo: 5 }), true);
});
check('different lanes, back-to-back times, other venue or other day do not conflict', () => {
  assert.equal(slotsConflict(base, { ...base, id: 2, laneFrom: 4, laneTo: 6 }), false);
  assert.equal(slotsConflict(base, { ...base, id: 2, startTime: '17:00', endTime: '18:00' }), false);
  assert.equal(slotsConflict(base, { ...base, id: 2, branchId: 2 }), false);
  assert.equal(slotsConflict(base, { ...base, id: 2, dayOfWeek: 2 }), false);
});
check('disjoint effective date ranges and closed slots do not conflict', () => {
  const a = { ...base, effectiveTo: '2027-03-31' };
  assert.equal(slotsConflict(a, { ...base, id: 2, effectiveFrom: '2027-04-01' }), false);
  assert.equal(slotsConflict(base, { ...base, id: 2, status: 'closed' }), false);
});
check('a swimmer clashes across venues and lanes when times overlap', () => {
  assert.equal(swimmerClash(base, { ...base, id: 2, branchId: 2, laneFrom: 9, laneTo: 9, startTime: '16:30', endTime: '17:30' }), true);
  assert.equal(swimmerClash(base, { ...base, id: 2, startTime: '17:00', endTime: '18:00' }), false);
});
check('findSlotConflicts ignores the slot being edited', () => {
  assert.equal(findSlotConflicts(base, [base]).length, 0);
});
check('slot occurrences are the matching weekday inside the range', () => {
  const occ = slotOccurrences({ ...base, id: 1 }, '2027-01-01', '2027-01-31');
  assert.deepEqual(occ.map((o) => o.date), ['2027-01-04', '2027-01-11', '2027-01-18', '2027-01-25']);
  assert.equal(slotOccurrences({ ...base, id: 1, status: 'paused' }, '2027-01-01', '2027-01-31').length, 0);
  assert.equal(slotOccurrences({ ...base, id: 1, effectiveTo: '2027-01-10' }, '2027-01-01', '2027-01-31').length, 1);
});
check('booking goes to the waitlist at capacity', () => {
  assert.equal(bookingOutcome(9, 10), 'booked');
  assert.equal(bookingOutcome(10, 10), 'waitlist');
});
check('Nairobi date rolls over at 21:00 UTC', () => {
  assert.equal(todayInNairobi(new Date('2027-01-10T20:59:00Z')), '2027-01-10');
  assert.equal(todayInNairobi(new Date('2027-01-10T21:00:00Z')), '2027-01-11');
});
check('attendance window rules', () => {
  const t = '2027-01-20';
  assert.match(attendanceWindowError({ role: 'coach', sessionDate: '2027-01-21', today: t, hasExisting: false }, false) ?? '', /future/);
  assert.equal(attendanceWindowError({ role: 'coach', sessionDate: t, today: t, hasExisting: true }, false), null);
  assert.match(attendanceWindowError({ role: 'coach', sessionDate: '2027-01-19', today: t, hasExisting: true }, false) ?? '', /closed/);
  assert.equal(attendanceWindowError({ role: 'coach', sessionDate: '2027-01-19', today: t, hasExisting: false }, false), null);
  assert.match(attendanceWindowError({ role: 'coach', sessionDate: '2027-01-10', today: t, hasExisting: false }, false) ?? '', /7 days/);
  assert.equal(attendanceWindowError({ role: 'owner', sessionDate: '2027-01-10', today: t, hasExisting: true }, true), null);
  assert.match(attendanceWindowError({ role: 'owner', sessionDate: '2027-02-10', today: t, hasExisting: false }, true) ?? '', /future/);
});

// ---- calendar ----
check('calendar event validation', () => {
  const ok = validateCalendarEvent({ kind: 'competition', title: 'County Gala', startDate: '2027-03-06', endDate: '2027-03-07' });
  assert.equal(ok.errors.length, 0);
  assert.equal(ok.value?.startTime, null);
  assert.ok(validateCalendarEvent({ kind: 'party', title: 'x', startDate: '2027-03-06' }).errors.length > 0);
  assert.ok(validateCalendarEvent({ kind: 'meeting', title: 'Staff', startDate: '2027-03-06', startTime: '09:00' }).errors.length > 0);
  assert.ok(validateCalendarEvent({ kind: 'meeting', title: 'Staff', startDate: '2027-03-06', endDate: '2027-03-01' }).errors.length > 0);
  assert.ok(validateCalendarEvent({ kind: 'meeting', title: 'Staff', startDate: '2027-03-06', endDate: '2027-09-01' }).errors.length > 0);
});
check('clampRange limits the window', () => {
  assert.equal(clampRange('2027-01-31', '2027-01-01'), null);
  assert.equal(clampRange('2027-01-01', '2028-01-01')?.to, '2027-04-03');
});

const feedBase: FeedInput = {
  from: '2027-01-01',
  to: '2027-01-31',
  events: [
    { id: 1, branchId: null, kind: 'competition', title: 'County Gala', description: '', startDate: '2027-01-09', endDate: '2027-01-10', startTime: null, endTime: null, venueNote: '', audience: 'everyone', status: 'active' },
    { id: 2, branchId: 1, kind: 'meeting', title: 'Coaches meeting', description: '', startDate: '2027-01-12', endDate: '2027-01-12', startTime: '09:00', endTime: '10:00', venueNote: '', audience: 'staff', status: 'active' },
    { id: 3, branchId: 1, kind: 'closure', title: 'Pool maintenance', description: '', startDate: '2027-01-11', endDate: '2027-01-11', startTime: null, endTime: null, venueNote: '', audience: 'everyone', status: 'active' },
    { id: 4, branchId: 2, kind: 'camp', title: 'Rongai camp', description: '', startDate: '2027-01-20', endDate: '2027-01-20', startTime: null, endTime: null, venueNote: '', audience: 'everyone', status: 'active' },
  ],
  slots: [{ ...base, id: 7, title: 'Squad A', coachName: 'Coach Wanjiru' }],
  galas: [{ id: 5, branchId: 1, title: 'Karen Open', eventType: 'gala', eventDate: '2027-01-24', venue: 'Kerarapon' }],
  branchNames: { 1: 'Karen', 2: 'Rongai' },
  viewer: { isStaff: false, branchScope: null, visibleBranchIds: [1], bookings: [{ slotId: 7, name: 'Amina', from: null, to: '2027-01-20' }], canEditAll: false },
};
check('multi-day events expand one entry per day', () => {
  const f = buildFeed(feedBase).filter((i) => i.source === 'event' && i.id === 1);
  assert.deepEqual(f.map((i) => i.date), ['2027-01-09', '2027-01-10']);
});
check('parents never see staff-only events or other venues', () => {
  const f = buildFeed(feedBase);
  assert.equal(f.some((i) => i.title === 'Coaches meeting'), false);
  assert.equal(f.some((i) => i.title === 'Rongai camp'), false);
  assert.equal(f.some((i) => i.title === 'County Gala'), true); // org-wide event
});
check('closure cancels that day of training and the booking is marked as theirs', () => {
  const f = buildFeed(feedBase).filter((i) => i.source === 'slot');
  const monday11 = f.find((i) => i.date === '2027-01-11');
  assert.equal(monday11?.cancelled, true);
  assert.equal(f.find((i) => i.date === '2027-01-18')?.cancelled, false);
  assert.ok(f.every((i) => i.mine));
  assert.ok(f.every((i) => i.date <= '2027-01-20' && i.description.includes('Amina')), 'only inside the plan, with the name');
  assert.equal(buildFeed({ ...feedBase, viewer: { ...feedBase.viewer, bookings: [] } }).some((i) => i.source === 'slot'), false, 'families see only their own picks');
});
check('galas appear as competitions', () => {
  const g = buildFeed(feedBase).find((i) => i.source === 'gala');
  assert.equal(g?.kind, 'competition');
});
check('staff see staff-only events; editing is limited to their venue', () => {
  const coach = buildFeed({ ...feedBase, viewer: { isStaff: true, branchScope: 1, visibleBranchIds: null, bookings: [], canEditAll: false } });
  assert.ok(coach.some((i) => i.title === 'Coaches meeting'));
  assert.equal(coach.find((i) => i.title === 'Coaches meeting')?.editable, true);
  assert.equal(coach.find((i) => i.title === 'Rongai camp')?.editable, false);
  assert.equal(coach.find((i) => i.title === 'County Gala')?.editable, false); // org-wide: org-wide roles only
  const admin = buildFeed({ ...feedBase, viewer: { isStaff: true, branchScope: null, visibleBranchIds: null, bookings: [], canEditAll: true } });
  assert.equal(admin.find((i) => i.title === 'County Gala')?.editable, true);
});
check('feed is sorted by date then time', () => {
  const f = buildFeed({ ...feedBase, viewer: { ...feedBase.viewer, isStaff: true, visibleBranchIds: null } });
  const keys = f.map((i) => `${i.date} ${i.startTime ?? '00:00'}`);
  assert.deepEqual(keys, [...keys].sort());
});


check('fee tiers: KES 3,600 per weekly session, 1-5 sessions, invalid rejected', () => {
  assert.deepEqual(FEE_TIERS.map((t) => t.monthlyFeeKes), [3600, 7200, 10800, 14400, 18000]);
  assert.equal(SESSION_RATE_KES, 3600);
  for (const bad of [0, 6, 2.5, -1]) assert.throws(() => monthlyFeeKes(bad));
});
check('config validation: fee tiers', () => {
  assert.equal(validateFeeTiers([{ sessionsPerWeek: 2, monthlyFeeKes: 7000 }, { sessionsPerWeek: 1, monthlyFeeKes: 3500 }]).ok, true);
  const ok = validateFeeTiers([{ sessionsPerWeek: 2, monthlyFeeKes: 7000 }, { sessionsPerWeek: 1, monthlyFeeKes: 3500 }]);
  assert.ok(ok.ok && ok.value[0]!.sessionsPerWeek === 1, 'sorted');
  for (const bad of [[], [{ sessionsPerWeek: 0, monthlyFeeKes: 1 }], [{ sessionsPerWeek: 8, monthlyFeeKes: 1 }], [{ sessionsPerWeek: 1, monthlyFeeKes: -1 }], [{ sessionsPerWeek: 1, monthlyFeeKes: 1.5 }], [{ sessionsPerWeek: 1, monthlyFeeKes: 1 }, { sessionsPerWeek: 1, monthlyFeeKes: 2 }], 'x', null])
    assert.equal(validateFeeTiers(bad).ok, false);
  assert.equal(validateSettings({ recommendedSessionsPerWeek: 3 }).ok, true);
  assert.equal(validateSettings({ recommendedSessionsPerWeek: 9 }).ok, false);
});
check('config validation: venue, pool charge, product', () => {
  assert.equal(validateVenue({ code: 'ngong', name: 'Ngong', location: 'Ngong Rd', poolSpec: '25m' }).ok, true);
  assert.equal(validateVenue({ code: '1x', name: 'Ngong', location: 'Ngong Rd', poolSpec: '25m' }).ok, false);
  assert.equal(validatePoolCharge({ name: 'Entry', amountKes: 500, basis: 'per_session' }).ok, true);
  assert.equal(validatePoolCharge({ name: 'Entry', amountKes: -1, basis: 'per_session' }).ok, false);
  assert.equal(validatePoolCharge({ name: 'Entry', amountKes: 5, basis: 'daily' }).ok, false);
  assert.equal(validatePoolCharge({ amountKes: 600 }, true).ok, true);
  const p = { sku: 'cap-1', name: 'Cap', category: 'Acc', description: '', priceKes: 900, imageUrl: '/assets/a.png', sizes: ['One size'] };
  assert.equal(validateProduct(p).ok, true);
  assert.equal(validateProduct({ ...p, imageUrl: 'javascript:alert(1)' }).ok, false);
  assert.equal(validateProduct({ ...p, imageUrl: 'http://insecure.example/x.png' }).ok, false);
  assert.equal(validateProduct({ ...p, sizes: ['S', 'S'] }).ok, false);
  assert.equal(validateProduct({ ...p, priceKes: 1.5 }).ok, false);
  assert.equal(validateProduct({ priceKes: 100 }, true).ok, true);
});

const SHELL = '<html><head><title>t</title><!--SEO_HEAD--></head><body><div id="root"></div><!--SEO_BODY--></body></html>';
check('seo: base URL accepts only http(s) origins', () => {
  assert.equal(cleanBaseUrl('https://orion.example/path?x=1'), 'https://orion.example');
  assert.equal(cleanBaseUrl('javascript:alert(1)'), null);
  assert.equal(cleanBaseUrl(undefined), null);
  assert.equal(cleanBaseUrl('not a url'), null);
});
check('seo: robots blocks private areas and points at the sitemap; staff host blocks everything', () => {
  const r = buildRobotsTxt('https://orion.example', true);
  for (const d of ['/admin', '/staff', '/superadmin', '/coach', '/parent', '/api/']) assert.ok(r.includes(`Disallow: ${d}`), d);
  assert.ok(r.includes('Sitemap: https://orion.example/sitemap.xml'));
  assert.equal(buildRobotsTxt('https://orion.example', false), 'User-agent: *\nDisallow: /\n');
});
check('seo: sitemap lists only public pages', () => {
  const x = buildSitemap('https://orion.example', '2026-12-26');
  assert.ok(x.includes('<loc>https://orion.example/</loc>'));
  assert.ok(!x.includes('/admin') && !x.includes('/parent'));
});
check('seo: landing gets canonical, description, structured data and a no-JS fallback', () => {
  const h = renderIndexHtml(SHELL, { base: 'https://orion.example', path: '/', indexable: true, branches: [{ name: 'Karen', location: 'Karen, Nairobi' }, { name: 'Ongata Rongai', location: 'Rongai' }] });
  assert.ok(h.includes('rel="canonical" href="https://orion.example/"'));
  assert.ok(h.includes('index, follow'));
  assert.ok(h.includes('application/ld+json') && h.includes('SportsActivityLocation'));
  assert.ok(h.includes('Karen and Ongata Rongai'));
  assert.ok(h.includes('<noscript><h1>'));
  assert.ok(!h.includes('<!--SEO'));
});
check('seo: private and unknown pages are noindex with no structured data; branch names cannot break out of the page', () => {
  for (const path of ['/admin/settings', '/parent', '/staff', '/nope']) {
    const h = renderIndexHtml(SHELL, { base: 'https://orion.example', path, indexable: true, branches: [] });
    assert.ok(h.includes('noindex, nofollow'), path);
    assert.ok(!h.includes('ld+json') && !h.includes('canonical'), path);
  }
  const evil = renderIndexHtml(SHELL, { base: null, path: '/', indexable: true, branches: [{ name: '</script><script>alert(1)</script>', location: 'x"><b>' }] });
  assert.ok(!evil.includes('</script><script>alert'));
  assert.ok(!evil.includes('<script>alert'));
  assert.ok(!evil.includes('"><b>'));
  const staff = renderIndexHtml(SHELL, { base: 'https://orion.example', path: '/', indexable: false, branches: [] });
  assert.ok(staff.includes('noindex'));
});

check('onboarding stage follows the account decision and every swimmer', () => {
  const sw = (...x: string[]) => x.map((enrolmentStatus) => ({ enrolmentStatus }));
  assert.equal(onboardingStage('draft', sw('pending')), 'draft');
  assert.equal(onboardingStage('pending_approval', sw('waived_placed')), 'submitted');
  assert.equal(onboardingStage('approved', sw('pending')), 'approved');
  assert.equal(onboardingStage('approved', sw('assessment_scheduled')), 'assessment');
  assert.equal(onboardingStage('approved', sw('waived_placed', 'pending')), 'assessment');
  assert.equal(onboardingStage('approved', sw('waived_placed', 'placed')), 'placed');
  assert.equal(onboardingStage('info_requested', []), 'info_requested');
});
check('swimmer health answer is never assumed', () => {
  const base = { firstName: 'A', lastName: 'B', dob: '2016-01-01', gender: 'F' };
  assert.equal(validateSwimmer(base).ok, false);
  assert.equal(validateSwimmer({ ...base, hasHealthInfo: true }).ok, false);
  assert.equal(validateSwimmer({ ...base, dob: '2016-02-31', hasHealthInfo: false }).ok, false);
  const no = validateSwimmer({ ...base, hasHealthInfo: false, allergies: 'left over' });
  assert.ok(no.ok && medicalFromSwimmer(no.value).allergies === 'None reported');
  const yes = validateSwimmer({ ...base, hasHealthInfo: true, conditions: 'Asthma' });
  assert.ok(yes.ok && medicalFromSwimmer(yes.value).conditions === 'Asthma');
  assert.equal(validateMedical({ allergies: '', conditions: 'x', medications: 'x' }).ok, false);
});
check('registration form no longer asks for residential area or national ID', () => {
  const keys = FORM_TEMPLATES.registration.sections.flatMap((x) => x.fields.map((f) => f.key));
  assert.ok(!keys.includes('idNumber') && !keys.includes('residentialArea'));
});
check('prefill: squad and relationship come from sign-up; a sibling\'s health answers are never copied', () => {
  const src = {
    account: { guardianName: 'P', guardianPhone: '0712', guardianEmail: 'p@x.co', guardianRelationship: 'Mother', emergencyContactName: 'E', emergencyContactPhone: '0733', emergencyContactRelationship: 'Aunt / Uncle' },
    programmeName: 'Development Squad', registration: null, siblingMedical: { mhAsthma: 'Yes', allergyFood: 'nuts', emName: 'E2', emFacility: 'Karen Hosp' }, previous: null, isAdult: false,
  };
  assert.deepEqual(buildPrefill('consent_agreement', src), { programme: 'Development Squad', signerRelationship: 'Mother' });
  const med = buildPrefill('medical', src);
  assert.equal(med['emName'], 'E2');
  assert.equal(med['emRelationship'], 'Aunt / Uncle');
  assert.ok(!('mhAsthma' in med) && !('allergyFood' in med));
});
check('till is one field; paybill can carry a fixed account number', () => {
  const till = validatePaymentChannel({ channelType: 'till', shortcode: '5012345', accountNumber: '99', displayName: 'X', instructions: 'Y' }).value!;
  assert.deepEqual(till, { channelType: 'till', shortcode: '5012345', accountNumber: '', bankName: '', displayName: '', instructions: '' });
  const pb = validatePaymentChannel({ channelType: 'paybill', shortcode: '522522', accountNumber: '1234567' }).value!;
  assert.equal(buildPaymentInstructions(pb, 'OA-1').fields[1]!.value, '1234567');
  assert.equal(buildPaymentInstructions({ ...pb, accountNumber: '' }, 'OA-1').fields[1]!.value, 'OA-1');
  assert.ok(validatePaymentChannel({ channelType: 'paybill', shortcode: '522522', accountNumber: '<b>' }).errors.length > 0);
});
check('discounts only count inside their dates; notices reach only their audience', () => {
  const o = { status: 'approved', effectiveFrom: '2026-12-01', effectiveTo: '2027-03-31' };
  assert.ok(overrideAppliesTo(o, '2026-12') && overrideAppliesTo(o, '2027-03'));
  assert.ok(!overrideAppliesTo(o, '2027-04') && !overrideAppliesTo({ ...o, status: 'proposed' }, '2026-12'));
  const fam = { accountId: 5, branchId: 1, programmeName: 'Dev', groupIds: [9] };
  const b = (targetScope: string, x = {}) => ({ branchId: null, targetScope, targetLabel: '', targetId: null, ...x });
  assert.ok(broadcastReaches(b('all'), fam) && !broadcastReaches(b('all', { branchId: 2 }), fam));
  assert.ok(broadcastReaches(b('group', { targetId: 9 }), fam) && !broadcastReaches(b('group'), fam));
  assert.ok(broadcastReaches(b('account', { targetId: 5 }), fam) && !broadcastReaches(b('account', { targetId: 6 }), fam));
});

// ---- plans ----
const mk = (id: number, dayOfWeek: number, startTime = '16:00', endTime = '17:00') => ({ id, branchId: 1, dayOfWeek, startTime, endTime, laneFrom: 1, laneTo: 1, effectiveFrom: '2026-01-01', effectiveTo: null, status: 'active' });
const TIERS = [1, 2, 3, 4, 5].map((n) => ({ sessionsPerWeek: n, monthlyFeeKes: 3600 * n }));
const plan = (today: string, over: Partial<QuoteContext> = {}): QuoteContext => ({ today, now: '08:00', rules: DEFAULT_BILLING_RULES, tiers: TIERS, isClosed: () => false, discountPercent: () => 0, ...over });
const total = (r: QuoteResult) => { assert.ok(r.ok, r.ok ? '' : r.error); return r.quote.totalKes; };
check('new client pays 900 for each session left this month, later months at the package price', () => {
  // January 2027: Mondays 4 11 18 25, Wednesdays 6 13 20 27.
  const s = [mk(1, 1), mk(2, 3)];
  assert.equal(total(quoteNewPlan(s, 1, '2027-01-18', plan('2027-01-18'))), 4 * 900);
  assert.equal(total(quoteNewPlan(s, 3, '2027-01-18', plan('2027-01-18'))), 4 * 900 + 2 * 7200);
  assert.equal(total(quoteNewPlan(s, 1, '2027-01-18', plan('2027-01-18', { now: '16:30' }))), 3 * 900, 'today has already started');
  assert.equal(total(quoteNewPlan(s, 1, '2027-01-18', plan('2027-01-18', { isClosed: (d) => d === '2027-01-20' }))), 3 * 900, 'closed days are not charged');
  assert.equal(total(quoteNewPlan([mk(1, 5)], 1, '2027-01-01', plan('2027-01-01'))), 3600, 'from the 1st: the month price');
  assert.equal(total(quoteNewPlan([mk(1, 6)], 1, '2027-01-02', plan('2027-01-02'))), 3600, 'five Saturdays never cost more than a month');
  const q = quoteNewPlan(s, 3, '2026-11-20', plan('2026-11-20'));
  assert.ok(q.ok && q.quote.endDate === '2027-01-31');
  const late = quoteNewPlan([mk(1, 1)], 1, '2027-01-26', plan('2027-01-26'));
  assert.ok(late.ok && late.quote.totalKes === 3600 && late.quote.endDate === '2027-02-28', 'no session left this month: the paid month is the next one');
  assert.ok(!quoteNewPlan(s, 4, '2027-01-18', plan('2027-01-18')).ok, 'at most 3 months');
  assert.ok(!quoteNewPlan([1, 2, 3, 4, 5, 6].map((d) => mk(d, d)), 1, '2027-01-18', plan('2027-01-18')).ok, 'no 6-session package');
});
check('sessions that start in week 2, 3 or 4 are counted, even for a client who joined before the month', () => {
  // February 2027: Mondays 1 8 15 22, Wednesdays 3 10 17 24.
  const from = (d: string, to: string | null = null) => [mk(1, 1), mk(2, 3)].map((s) => ({ ...s, effectiveFrom: d, effectiveTo: to }));
  const q = (s: ReturnType<typeof from>, months = 1, start = '2027-02-01', today = '2027-01-28') => quoteNewPlan(s, months, start, plan(today));
  assert.equal(total(q(from('2027-02-01'))), 7200, 'all four weeks');
  assert.equal(total(q(from('2027-02-08'))), 6 * 900, 'from week 2');
  assert.equal(total(q(from('2027-02-15'))), 4 * 900, 'from week 3');
  assert.equal(total(q(from('2027-02-22'))), 2 * 900, 'from week 4');
  assert.equal(total(q(from('2027-02-15'), 2)), 4 * 900 + 7200, 'then a full March');
  assert.equal(total(q(from('2027-02-15'), 1, '2027-01-28')), 4 * 900, 'nothing left in January: February is month one, still counted');
  assert.equal(total(q(from('2026-01-01', '2027-02-12'))), 4 * 900, 'sessions that stop early');
  assert.ok(!q(from('2026-01-01', '2027-02-12'), 2).ok, 'no month without sessions is sold');
  const rate = quoteNewPlan(from('2027-02-15'), 1, '2027-02-01', plan('2027-01-28', { rules: { ...DEFAULT_BILLING_RULES, sessionRateKes: 1000 } }));
  assert.equal(total(rate), 4000, 'the price from Settings');
  const running = [{ startDate: '2027-01-01', endDate: '2027-03-31', sessionsPerWeek: 2, monthlyFeeKes: 7200 }];
  const extra = { ...mk(3, 5), effectiveFrom: '2027-02-19' }; // Fridays 19 and 26
  assert.equal(total(quoteChange(running, [mk(1, 1), mk(2, 3), extra], [extra], plan('2027-02-03'))), 2 * 900 + 3600, 'an added day that starts late');
});
check('upgrade: full difference before the 15th, half from the 15th, full for later paid months', () => {
  const now = [{ startDate: '2027-02-01', endDate: '2027-03-31', sessionsPerWeek: 2, monthlyFeeKes: 7200 }];
  const s = [mk(1, 1), mk(2, 3), mk(3, 5)];
  assert.equal(total(quoteChange(now, s, [s[2]!], plan('2027-02-14'))), 3600 + 3600);
  assert.equal(total(quoteChange(now, s, [s[2]!], plan('2027-02-15'))), 1800 + 3600);
  assert.equal(total(quoteChange(now, s.slice(0, 2), [s[1]!], plan('2027-02-15'))), 0, 'swapping days is free');
  assert.equal(total(quoteChange(now, s.slice(0, 1), [], plan('2027-02-15'))), 0, 'fewer days is free');
  const joined = [{ startDate: '2027-01-18', endDate: '2027-01-31', sessionsPerWeek: 2, monthlyFeeKes: 7200 }];
  assert.equal(total(quoteChange(joined, s, [s[2]!], plan('2027-01-27'))), 900, 'joining month: never dearer than the one session left');
  assert.equal(total(quoteChange(now, s, [s[2]!], plan('2027-02-15', { discountPercent: () => 10 }))), 1620 + 3240);
});
check('slots under 90% full are recommended', () => {
  assert.deepEqual([slotLevel(8, 10, 90), slotLevel(9, 10, 90), slotLevel(10, 10, 90)], ['recommended', 'nearly_full', 'full']);
});
check('camps: weekly and walk-in prices, weekdays only', () => {
  const camp = { eventDate: '2027-04-05', endDate: '2027-04-18', trainingDays: [1, 2, 3, 4, 5], weeklyFeeKes: 5000, walkInFeeKes: 1500 };
  const p = (pick: object, today = '2027-04-01') => quoteCamp(camp, pick, today);
  const a = p({ weeks: ['2027-04-05', '2027-04-12'] });
  assert.ok(a.ok && a.totalKes === 10000 && a.dates.length === 10);
  const b = p({ weeks: ['2027-04-05'], dates: ['2027-04-13', '2027-04-06'] });
  assert.ok(b.ok && b.totalKes === 6500, 'a day inside a bought week is not charged again');
  assert.ok(!p({ dates: ['2027-04-10'] }).ok, 'no Saturday');
  const late = p({ weeks: ['2027-04-05'] }, '2027-04-08');
  assert.ok(late.ok && late.totalKes === 3000 && late.dates.length === 2, 'two days left cost two walk-ins');
});
check('events: branch and sessions only for camps and clinics; any event can have a venue', () => {
  const gala = validateEvent({ eventType: 'gala', title: 'County Gala', eventDate: '2027-04-10', endDate: '2027-04-11', feeKes: 1500, branchId: 3, venue: 'x', capacity: 40, sessionsJson: [1] });
  assert.ok(gala.ok && gala.value.venue === 'x' && gala.value.branchId === null && gala.value.capacity === null && gala.value.sessionsJson.length === 0);
  const session = { startTime: '09:00', endTime: '11:00', capacity: 20 };
  const camp = { eventType: 'camp', title: 'Easter camp', eventDate: '2027-04-05', endDate: '2027-04-18', branchId: 1, weeklyFeeKes: 5000, walkInFeeKes: 1500, trainingDays: [1, 2, 3, 4, 5], sessionsJson: [session, session, session] };
  assert.ok(validateEvent(camp).ok);
  assert.ok(!validateEvent({ ...camp, sessionsJson: [session, session, session, session] }).ok);
  assert.ok(!validateEvent({ ...camp, branchId: undefined }).ok);
  assert.ok(!validateEvent({ ...camp, flyerUrl: 'javascript:alert(1)' }).ok);
  assert.ok(!validateEvent({ ...camp, endDate: '2027-04-01' }).ok);
});
check('authority: only superadmin is unlimited, and approvals can never reach a coach', () => {
  const D = ROLE_CAPABILITIES;
  assert.ok(isAllowed('superadmin', 'finance:verify', D, { superadmin: { 'finance:verify': false } }));
  assert.ok(!isAllowed('owner', 'finance:verify', D, { owner: { 'finance:verify': false } }));
  assert.ok(isAllowed('owner', 'finance:verify', D, { owner: { 'finance:verify': false } }, { 'finance:verify': true }), 'a personal exception wins');
  assert.ok(!isAllowed('coach', 'finance:waiver_approve', D, { coach: { 'finance:waiver_approve': true } }, { 'finance:waiver_approve': true }), 'even if written straight to the database');
  assert.ok(grantProblem('coach', 'finance:verify', true) && grantProblem('superadmin', 'finance:verify', false) && grantProblem('owner', 'superadmin:all', true));
  assert.equal(grantProblem('coach', 'attendance:record', false), null);
  for (const [role, caps] of Object.entries(D)) if (role !== 'superadmin' && role !== 'parent') for (const cap of caps) {
    const def = CAPABILITIES.find((x) => x.key === cap);
    if (def) assert.ok(def.assignableTo.includes(role as 'coach'), `${role} default ${cap} must be assignable`);
    else assert.ok(cap.startsWith('coach:'), `${cap} is missing from the matrix`);
  }
});

// ---- pool days, payment methods, policies ----
check('pool days: one per date, only from the day paid, never below zero', () => {
  assert.equal(poolLedger([], ['2027-01-04']).left, 0);
  const l = poolLedger([{ startDate: '2027-01-05', days: 2 }], ['2027-01-04', '2027-01-06', '2027-01-06', '2027-01-08', '2027-01-11']);
  assert.deepEqual([l.left, l.usedDays, l.covered], [0, 2, ['2027-01-06', '2027-01-08']]);
  const later = poolLedger([{ startDate: '2027-01-05', days: 1 }, { startDate: '2027-02-01', days: 5 }], ['2027-01-06', '2027-01-08', '2027-02-02']);
  assert.deepEqual([later.left, later.covered], [4, ['2027-01-06', '2027-02-02']], 'a gap paid at the gate is not taken from the next top-up');
  const s = [mk(1, 1), mk(2, 1, '18:00', '19:00'), { ...mk(3, 3), startsOn: '2027-02-10' }];
  assert.deepEqual(poolDays(s, '2027-02-01', '2027-02-14', (d) => d === '2027-02-08'), ['2027-02-01', '2027-02-10']);
});
check('payment methods: phone and bank need a name; each has its own number format', () => {
  assert.ok(validatePaymentChannel({ channelType: 'send_money', shortcode: '0712345678' }).errors.length > 0);
  assert.ok(validatePaymentChannel({ channelType: 'send_money', shortcode: '12345', displayName: 'Orion' }).errors.length > 0);
  assert.equal(validatePaymentChannel({ channelType: 'send_money', shortcode: '0712345678', displayName: 'Orion' }).errors.length, 0);
  assert.ok(validatePaymentChannel({ channelType: 'bank', shortcode: '0110022003', displayName: 'Orion' }).errors.length > 0, 'bank name');
  const bank = validatePaymentChannel({ channelType: 'bank', shortcode: '0110022003', displayName: 'Orion Aquatics', bankName: 'KCB Karen' }).value!;
  assert.ok(buildPaymentInstructions(bank, 'OA-1').fields.some((f) => f.key === 'reference' && f.value === 'OA-1'));
  assert.ok(validatePaymentChannel({ channelType: 'crypto', shortcode: '1' }).errors.length > 0);
});
check('policy document: complete, no review marks, and ready to publish', () => {
  const f = policyFigures(DEFAULT_BILLING_RULES, TIERS);
  const text = cleanDraft().map((x) => `${x.title}\n${fillFigures(x.body, f)}`).join('\n');
  assert.ok(!/\{\{|^~/m.test(text) && text.includes('KES 900') && text.includes('5 sessions a week: KES 18,000'));
  assert.ok(POLICY_DRAFT.some((x) => /^~ /m.test(x.body)));
  assert.ok(validatePolicy(cleanDraft()).ok && !validatePolicy([]).ok && !validatePolicy([{ title: '', body: 'x' }]).ok);
});

check('paid sessions: nothing before the deposit, earliest months first, all active once settled', () => {
  const c = (settledKes: number, dueDate = '2027-01-15') => monthCover([{ amountKes: 21600, settledKes, dueDate, charge: { swimmerId: 1, months: [{ month: '2027-03', amountKes: 7200 }, { month: '2027-01', amountKes: 7200 }, { month: '2027-02', amountKes: 7200 }] } }], 1, 50, '2027-01-10');
  assert.deepEqual(['2027-01', '2027-02', '2027-03'].map((m) => activeSessions(8, c(10799).get(m))), [0, 0, 0], 'under 50%');
  assert.deepEqual(['2027-01', '2027-02', '2027-03'].map((m) => activeSessions(8, c(10800).get(m))), [8, 4, 0], 'half of three months');
  assert.deepEqual(['2027-01', '2027-02', '2027-03'].map((m) => activeSessions(8, c(21600).get(m))), [8, 8, 8]);
  assert.equal(activeSessions(5, c(10800).get('2027-02')), 3, 'a half-paid session counts while the rest is not late');
  assert.equal(activeSessions(5, c(10800, '2027-01-09').get('2027-02')), 2, 'and stops once it is');
  assert.equal(c(21600).get('2027-04'), undefined);
  assert.equal(monthCover([{ amountKes: 1, settledKes: 1, dueDate: '', charge: { swimmerId: 2, months: [] } }], 1, 50, '').size, 0, "another child's money");
  const days = ['2027-02-01', '2027-02-03', '2027-02-08', '2027-02-10'];
  const half = { chargedKes: 100, settledKes: 50, overdue: false };
  assert.deepEqual(days.map((d) => dateIsActive(d, days, half)), [true, true, false, false]);
  assert.ok(dateIsActive('2027-02-10', days, undefined), 'nothing charged for the month');
});
check('rollover: 40% or more of the month, or none at all', () => {
  assert.deepEqual([rolloverCount(3, 8, 40), rolloverCount(4, 8, 40), rolloverCount(2, 5, 40), rolloverCount(0, 0, 40)], [0, 4, 2, 0]);
});
check('policies carry the payment and absence rules, never an exception to them', () => {
  const text = cleanDraft().map((x) => fillFigures(x.body, policyFigures(DEFAULT_BILLING_RULES, TIERS))).join('\n');
  for (const must of ['deposit of 50%', 'within 14 days', 'does not give refunds', '40% or more', 'at least 4 must be', 'at least one day before']) assert.ok(text.includes(must), must);
  assert.ok(!/override|admin may|admins? can|without pay|exception/i.test(text));
});

check('swimmer numbers: signed up, attended, missed, extra; unmarked sessions do not hurt the rate', () => {
  const s = (date: string, slotId = 1) => ({ slotId, date });
  const lines = sessionLines([s('2027-01-04'), s('2027-01-06'), s('2027-01-08'), s('2027-01-11'), s('2027-01-13'), s('2027-01-20')],
    [{ ...s('2027-01-04'), status: 'present' }, { ...s('2027-01-06'), status: 'late' }, { ...s('2027-01-08'), status: 'absent' }, { ...s('2027-01-09', 7), status: 'present' }, { ...s('2027-01-10', 7), status: 'absent' }], [s('2027-01-13'), s('2027-01-04')], '2027-01-12');
  const t = tally(lines);
  assert.deepEqual([t.signedUp, t.attended, t.late, t.missed, t.reported, t.unmarked, t.upcoming, t.extra, t.rate], [6, 2, 1, 1, 1, 1, 1, 1, 67]);
  assert.equal(t.attended + t.missed + t.reported + t.unmarked + t.upcoming, t.signedUp, 'every signed-up session is in exactly one group');
  assert.equal(tally([]).rate, null);
});
check('spreadsheet cells cannot run as formulas', () => {
  assert.equal(csvCell('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`);
  assert.equal(csvCell('+254700'), '"\'+254700"');
  assert.deepEqual([csvCell(-500), csvCell(null), csvCell('Ann')], ['"-500"', '""', '"Ann"']);
});
check('contact details: a phone is required, the rest is optional', () => {
  assert.ok(!validateContact({}).ok && !validateContact({ phone: '0745199279', email: 'x' }).ok && !validateContact({ phone: '0745199279', whatsapp: 'abc' }).ok);
  assert.ok(validateContact({ phone: '0745 199 279' }).ok);
  assert.equal(waNumber('0745 199 279'), '254745199279');
});
check('age is counted on the first day of the meet', () => {
  assert.equal(ageOn('2014-12-20', '2026-01-17'), 11, 'still 11: birthday later in the year');
  assert.equal(ageOn('2017-01-17', '2026-01-17'), 9, 'a birthday on the first day counts');
  assert.equal(ageOn('2017-01-18', '2026-01-17'), 8);
});
check('the M-Pesa code is read from a payment message', () => {
  assert.equal(mpesaCode('TLU4K2X9QP Confirmed. Ksh1,800.00 sent to 0745199279'), 'TLU4K2X9QP');
  assert.equal(mpesaCode('Sent to 0745199279 for SATURDAYXX'), '', 'phone numbers and words are not codes');
});
check('reminders go out at their time, not at night, and not when switched off', () => {
  assert.equal(isTime(DEFAULT_NOTIFY, 'training', '17:59'), false);
  assert.equal(isTime(DEFAULT_NOTIFY, 'training', '18:00'), true);
  assert.equal(isTime(DEFAULT_NOTIFY, 'renewal', '20:59'), true, 'late, but still today');
  assert.equal(isTime(DEFAULT_NOTIFY, 'renewal', '21:00'), false);
  assert.equal(isTime({ ...DEFAULT_NOTIFY, off: ['renewal'] }, 'renewal', '10:00'), false);
});
console.log(`\n${passed} checks passed${process.exitCode ? ' (with failures)' : ''}`);
