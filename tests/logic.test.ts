import { validateFeeTiers, validateVenue, validatePoolCharge, validateProduct, validateSettings } from '../src/shared/config.ts';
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
  viewer: { isStaff: false, branchScope: null, visibleBranchIds: [1], bookedSlotIds: new Set([7]), canEditAll: false },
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
});
check('galas appear as competitions', () => {
  const g = buildFeed(feedBase).find((i) => i.source === 'gala');
  assert.equal(g?.kind, 'competition');
});
check('staff see staff-only events; editing is limited to their venue', () => {
  const coach = buildFeed({ ...feedBase, viewer: { isStaff: true, branchScope: 1, visibleBranchIds: null, bookedSlotIds: new Set(), canEditAll: false } });
  assert.ok(coach.some((i) => i.title === 'Coaches meeting'));
  assert.equal(coach.find((i) => i.title === 'Coaches meeting')?.editable, true);
  assert.equal(coach.find((i) => i.title === 'Rongai camp')?.editable, false);
  assert.equal(coach.find((i) => i.title === 'County Gala')?.editable, false); // org-wide: org-wide roles only
  const admin = buildFeed({ ...feedBase, viewer: { isStaff: true, branchScope: null, visibleBranchIds: null, bookedSlotIds: new Set(), canEditAll: true } });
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
  assert.deepEqual(till, { channelType: 'till', shortcode: '5012345', accountNumber: '', displayName: '', instructions: '' });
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
console.log(`\n${passed} checks passed${process.exitCode ? ' (with failures)' : ''}`);
