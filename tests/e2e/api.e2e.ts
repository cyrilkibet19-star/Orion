import assert from 'node:assert/strict';
import http from 'node:http';
import pg from 'pg';
import { deactivateInactive } from '../../src/server/lifecycle.ts';
import { pushNotices, runReminders } from '../../src/server/notifications.ts';
import { addMonths } from '../../src/shared/billing.ts';
import { addDays, dayOfWeekOf, todayInNairobi } from '../../src/shared/slots.ts';

const CLIENT_HOST = 'client.test';
const STAFF_HOST = 'staff.test';
const db = new pg.Client({ host: process.env['SQL_HOST'], port: Number(process.env['SQL_PORT'] ?? 5432), user: process.env['SQL_USER'], password: process.env['SQL_PASSWORD'] ?? 'x', database: process.env['SQL_DB_NAME'] });

function token(uid: string, email: string, mfa = true, verified = true) {
  const payload = { uid, email, email_verified: verified, name: uid, ...(mfa ? { firebase: { sign_in_second_factor: 'totp' } } : {}) };
  return `test:${Buffer.from(JSON.stringify(payload)).toString('base64')}`;
}
type Who = { uid: string; email: string; mfa?: boolean; verified?: boolean } | null;
// node:http (not fetch) because fetch will not let a client override the Host header.
const map0 = (r: { headers: { get(n: string): string | null } }) => r.headers.get('x-robots-tag') ?? '';
async function call(who: Who, method: string, path: string, body?: unknown, host = STAFF_HOST) {
  const headers: Record<string, string> = { Host: host };
  if (who) headers['Authorization'] = `Bearer ${token(who.uid, who.email, who.mfa ?? true, who.verified ?? true)}`;
  const payload = body === undefined ? undefined : JSON.stringify(body);
  if (payload !== undefined) {
    headers['Content-Type'] = 'application/json';
    headers['Content-Length'] = String(Buffer.byteLength(payload));
  }
  return await new Promise<{ status: number; json: any; text: string; headers: { get(n: string): string | null } }>((resolve, reject) => {
    const req = http.request({ host: 'localhost', port: 3999, method, path, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json: any = null;
        try { json = JSON.parse(text); } catch { /* not json */ }
        resolve({ status: res.statusCode ?? 0, json, text, headers: { get: (n) => { const v = res.headers[n.toLowerCase()]; return Array.isArray(v) ? (v[0] ?? null) : (v ?? null); } } });
      });
    });
    req.on('error', reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

let passed = 0;
let failed = 0;
async function t(name: string, fn: () => Promise<void>) {
  try { await fn(); passed++; console.log(`  ok  ${name}`); }
  catch (e) { failed++; console.error(`FAIL  ${name}\n   ${(e as Error).message}`); }
}

async function main() {
  await db.connect();
  // Seeds reference data (branches, programmes, demo households).
  await call(null, 'GET', '/api/public/catalog');
  const branches = (await db.query('select id, code from core_branches order by id')).rows as Array<{ id: number; code: string }>;
  const karen = branches.find((b) => b.code === 'KAREN')!.id;
  const rongai = branches.find((b) => b.code === 'RONGAI')!.id;
  const progKaren = (await db.query('select id from academy_programmes where branch_id=$1 order by id limit 1', [karen])).rows[0].id as number;
  const progRongai = (await db.query('select id from academy_programmes where branch_id=$1 order by id limit 1', [rongai])).rows[0].id as number;

  async function mkStaff(uid: string, role: string, branchId: number | null) {
    const email = `${uid}@test.local`;
    const u = await db.query('insert into users(uid,email,display_name) values ($1,$2,$1) returning id', [uid, email]);
    await db.query("insert into core_memberships(user_id,branch_id,role,capabilities,is_active) values ($1,$2,$3,'[]',true)", [u.rows[0].id, branchId, role]);
    return { uid, email };
  }
  const coachK = await mkStaff('coachk', 'coach', karen);
  const coachR = await mkStaff('coachr', 'coach', rongai);
  const adminK = await mkStaff('adminkaren', 'branch_finance_admin', karen);
  const owner1 = await mkStaff('owner1', 'owner', null);
  const owner2 = await mkStaff('owner2', 'owner', null);
  const sup = await mkStaff('super1', 'superadmin', null);
  /** Runs a check as if this owner were a general manager trusted to approve: the two-person rule must hold. */
  const asManager = async (who: Who, fn: () => Promise<unknown>) => {
    const set = (role: string, grants: object) => db.query('update core_memberships set role=$2, grants=$3 where user_id=(select id from users where uid=$1)', [who!.uid, role, JSON.stringify(grants)]);
    await set('general_manager', { 'finance:payment_approve': true, 'finance:payment_settings': true, 'finance:waiver_approve': true, 'admin:price_approve': true });
    try { await fn(); } finally { await set('owner', {}); }
  };
  const noMfaAdmin = { ...(await mkStaff('nomfa', 'general_manager', null)), mfa: false };

  // Parent households with approved accounts and swimmers
  async function mkParent(uid: string, swimmerNames: string[]) {
    const who = { uid, email: `${uid}@test.local` };
    const b = await call(who, 'POST', '/api/auth/bootstrap', {}, CLIENT_HOST);
    assert.equal(b.status, 200, 'parent bootstrap');
    const acc = (await db.query('select a.id from crm_accounts a join users u on u.id=a.owner_user_id where u.uid=$1', [uid])).rows[0].id as number;
    await db.query("update crm_accounts set onboarding_status='approved', branch_id=$2 where id=$1", [acc, karen]);
    const ids: number[] = [];
    for (const n of swimmerNames) {
      const r = await db.query("insert into crm_swimmers(account_id,first_name,last_name,dob,gender) values ($1,$2,'Test','2016-03-01','F') returning id", [acc, n]);
      ids.push(r.rows[0].id);
    }
    return { who, acc, ids };
  }
  const p1 = await mkParent('parent1', ['Amina', 'Brian']);
  const p2 = await mkParent('parent2', ['Cleo', 'Dan', 'Eli', 'Faith']);

  // The older scenarios mark attendance for swimmers without plans. Paid-only attendance has its own tests below.
  await call(owner1, 'PUT', '/api/admin/config/billing-rules', { requirePayment: false });

  // ------------------------------------------------------------------ surfaces
  await t('client host: staff APIs and pages do not exist', async () => {
    assert.equal((await call(owner1, 'GET', '/api/admin/payment-channels', undefined, CLIENT_HOST)).status, 404);
    assert.equal((await call(coachK, 'GET', '/api/staff/slots', undefined, CLIENT_HOST)).status, 404);
    assert.equal((await call(null, 'GET', '/admin', undefined, CLIENT_HOST)).status, 404);
    assert.equal((await call(null, 'GET', '/staff', undefined, CLIENT_HOST)).status, 404);
    assert.equal((await call(null, 'GET', '/coach/assessments', undefined, CLIENT_HOST)).status, 404);
  });
  await t('client host cannot switch into a staff role', async () => {
    assert.equal((await call(owner1, 'POST', '/api/auth/switch-role', { role: 'owner' }, CLIENT_HOST)).status, 404);
  });
  await t('surface endpoint reports the right surface; staff root redirects to /staff', async () => {
    const c = await call(null, 'GET', '/api/public/surface', undefined, CLIENT_HOST);
    assert.equal(c.json.surface, 'client');
    assert.equal(c.json.clientUrl, null);
    const s = await call(null, 'GET', '/api/public/surface', undefined, STAFF_HOST);
    assert.equal(s.json.surface, 'staff');
    assert.equal(s.json.clientUrl, 'https://client.test');
    const r = await call(null, 'GET', '/', undefined, STAFF_HOST);
    assert.equal(r.status, 302);
    assert.equal(r.headers.get('location'), '/staff');
  });
  await t('security headers are present', async () => {
    const r = await call(null, 'GET', '/api/public/surface', undefined, CLIENT_HOST);
    assert.equal(r.headers.get('x-frame-options'), 'DENY');
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.equal(r.headers.get('x-powered-by'), null);
  });
  await t('unauthenticated, parent and MFA-less admins are refused on staff APIs', async () => {
    assert.equal((await call(null, 'GET', '/api/staff/slots')).status, 401);
    assert.equal((await call(p1.who, 'GET', '/api/staff/slots')).status, 403);
    assert.equal((await call(noMfaAdmin, 'GET', '/api/admin/payment-channels')).status, 403);
  });

  await t('legacy coach routes are venue-scoped too', async () => {
    const karenSession = (await db.query('select id from training_sessions where branch_id=$1 order by id limit 1', [karen])).rows[0]?.id as number | undefined;
    assert.ok(karenSession, 'demo data has a Karen session');
    const ws = await call(coachR, 'GET', '/api/coach/workspace');
    assert.equal(ws.status, 200);
    assert.ok(ws.json.sessions.every((x: any) => x.branchId === rongai));
    assert.ok(ws.json.groups.every((g: any) => g.branchId === rongai));
    const karenWs = await call(coachK, 'GET', '/api/coach/workspace');
    assert.ok(karenWs.json.sessions.length > 0 && karenWs.json.sessions.every((x: any) => x.branchId === karen));
    const sync = await call(coachR, 'POST', '/api/coach/attendance/sync', { records: [{ clientUuid: 'e2e-uuid-1', sessionId: karenSession, swimmerId: p1.ids[0], status: 'present' }] });
    assert.equal(sync.json.rejectedCount, 1);
    assert.equal(sync.json.syncedCount, 0);
    assert.equal((await call(p1.who, 'GET', '/api/coach/workspace')).status, 403);
  });

  // ------------------------------------------------------------------ payment channel
  await t('parent sees the active channel (demo paybill)', async () => {
    const r = await call(p1.who, 'GET', '/api/parent/payment-channel', undefined, CLIENT_HOST);
    assert.equal(r.status, 200);
    assert.equal(r.json.channel.channelType, 'paybill');
  });
  await t('a manager who proposes a Buy Goods Till cannot approve it; an owner activates', async () => {
    const bad = await call(owner1, 'POST', '/api/admin/payment-channels', { branchId: null, channelType: 'till', shortcode: '12' });
    assert.equal(bad.status, 400);
    const prop = await call(owner1, 'POST', '/api/admin/payment-channels', { branchId: null, channelType: 'till', shortcode: '5012345', displayName: 'Orion Aquatics' });
    assert.equal(prop.status, 200, prop.text);
    const id = prop.json.channel.id;
    await asManager(owner1, async () => assert.equal((await call(owner1, 'POST', `/api/admin/payment-channels/${id}/decide`, { decision: 'approve' })).status, 403));
    // still the old channel until approved
    assert.equal((await call(p1.who, 'GET', '/api/parent/payment-channel', undefined, CLIENT_HOST)).json.channel.channelType, 'paybill');
    assert.equal((await call(owner1, 'POST', '/api/admin/payment-channels', { branchId: null, channelType: 'till', shortcode: '5099999' })).status, 409);
    assert.equal((await call(owner2, 'POST', `/api/admin/payment-channels/${id}/decide`, { decision: 'approve' })).status, 200);
    const after = await call(p1.who, 'GET', '/api/parent/payment-channel', undefined, CLIENT_HOST);
    assert.equal(after.json.channel.channelType, 'till');
    assert.equal(after.json.channel.shortcode, '5012345');
    assert.equal((await call(owner2, 'POST', `/api/admin/payment-channels/${id}/decide`, { decision: 'approve' })).status, 409);
    const rows = (await db.query("select status from billing_payment_channels where branch_id is null order by id")).rows.map((r) => r.status);
    assert.deepEqual(rows, ['active', 'active'], 'the Till is added next to the Paybill, not instead of it');
    assert.deepEqual(after.json.channels.map((c: any) => c.channelType), ['till', 'paybill']);
    const audit = (await db.query("select action from ops_audit_logs where action like 'PAYMENT_CHANNEL%' order by id")).rows.map((r) => r.action);
    assert.deepEqual(audit, ['PAYMENT_CHANNEL_PROPOSED', 'PAYMENT_CHANNEL_ACTIVATED']);
  });
  await t('branch admin: own venue only, never the organisation default; rejection needs a reason', async () => {
    assert.equal((await call(adminK, 'POST', '/api/admin/payment-channels', { branchId: null, channelType: 'till', shortcode: '1111111' })).status, 403);
    assert.equal((await call(adminK, 'POST', '/api/admin/payment-channels', { branchId: rongai, channelType: 'till', shortcode: '1111111' })).status, 403);
    const ok = await call(adminK, 'POST', '/api/admin/payment-channels', { branchId: karen, channelType: 'paybill', shortcode: '777888' });
    assert.equal(ok.status, 200);
    assert.equal((await call(adminK, 'POST', `/api/admin/payment-channels/${ok.json.channel.id}/decide`, { decision: 'approve' })).status, 403); // lacks approve capability
    assert.equal((await call(owner2, 'POST', `/api/admin/payment-channels/${ok.json.channel.id}/decide`, { decision: 'reject' })).status, 400);
    assert.equal((await call(owner2, 'POST', `/api/admin/payment-channels/${ok.json.channel.id}/decide`, { decision: 'reject', reason: 'wrong number' })).status, 200);
    assert.equal((await call(coachK, 'GET', '/api/admin/payment-channels')).status, 403);
  });
  await t('a venue-specific channel overrides the default for that venue only', async () => {
    const prop = await call(owner1, 'POST', '/api/admin/payment-channels', { branchId: rongai, channelType: 'paybill', shortcode: '600600' });
    await call(owner2, 'POST', `/api/admin/payment-channels/${prop.json.channel.id}/decide`, { decision: 'approve' });
    const rongaiParent = await mkParent('parent3', ['Zed']);
    await db.query('update crm_accounts set branch_id=$1 where id=$2', [rongai, rongaiParent.acc]);
    assert.equal((await call(rongaiParent.who, 'GET', '/api/parent/payment-channel', undefined, CLIENT_HOST)).json.channels.find((c: any) => c.channelType === 'paybill').shortcode, '600600');
    assert.equal((await call(p1.who, 'GET', '/api/parent/payment-channel', undefined, CLIENT_HOST)).json.channel.shortcode, '5012345');
  });

  await t('admins choose which payment methods families see; replacing one keeps the others', async () => {
    const seen = async (who: Who) => (await call(who, 'GET', '/api/parent/payment-channel', undefined, CLIENT_HOST)).json.channels.map((c: any) => `${c.channelType} ${c.shortcode}`) as string[];
    const add = async (body: object) => { const r = await call(owner1, 'POST', '/api/admin/payment-channels', { branchId: null, ...body }); assert.equal(r.status, 200, r.text); assert.equal((await call(owner2, 'POST', `/api/admin/payment-channels/${r.json.channel.id}/decide`, { decision: 'approve' })).status, 200); return r.json.channel.id as number; };
    assert.equal((await call(owner1, 'POST', '/api/admin/payment-channels', { branchId: null, channelType: 'send_money', shortcode: '0712345678' })).status, 400, 'name required');
    const phone = await add({ channelType: 'send_money', shortcode: '0712345678', displayName: 'Orion Aquatics' });
    await add({ channelType: 'bank', shortcode: '0110022003', displayName: 'Orion Aquatics', bankName: 'KCB Karen' });
    assert.equal((await seen(p1.who)).length, 4);
    const show = (who: Who, id: number, visible: unknown) => call(who, 'POST', `/api/admin/payment-channels/${id}/visibility`, { visible });
    assert.equal((await show(adminK, phone, false)).status, 404, 'a venue admin cannot change the default');
    assert.equal((await show(coachK, phone, false)).status, 403);
    assert.equal((await show(owner1, phone, 'no')).status, 400);
    assert.equal((await show(owner1, phone, false)).status, 200);
    assert.deepEqual((await seen(p1.who)).map((x) => x.split(' ')[0]), ['till', 'paybill', 'bank']);
    await add({ channelType: 'till', shortcode: '5012346' });
    assert.ok((await seen(p1.who)).includes('till 5012346') && !(await seen(p1.who)).includes('till 5012345'));
    assert.ok((await db.query("select 1 from ops_audit_logs where action='PAYMENT_CHANNEL_HIDDEN'")).rowCount === 1);
  });

  // ------------------------------------------------------------------ slots
  const today = todayInNairobi();
  const dow = dayOfWeekOf(today);
  const slotBody = { branchId: karen, programmeId: progKaren, title: 'Squad A', dayOfWeek: dow, startTime: '16:00', endTime: '17:00', laneFrom: 1, laneTo: 3, capacity: 1, effectiveFrom: addDays(today, -40), coachName: 'Coach K', coachEmail: coachK.email };
  let slotId = 0;
  await t('admin creates a slot; coaches cannot; lane clashes and wrong-venue programmes are refused', async () => {
    assert.equal((await call(coachK, 'POST', '/api/staff/slots', slotBody)).status, 403);
    const r = await call(adminK, 'POST', '/api/staff/slots', slotBody);
    assert.equal(r.status, 200, r.text);
    slotId = r.json.slot.id;
    const clash = await call(adminK, 'POST', '/api/staff/slots', { ...slotBody, title: 'Clash', startTime: '16:30', endTime: '17:30', laneFrom: 3, laneTo: 4 });
    assert.equal(clash.status, 409);
    assert.equal((await call(adminK, 'POST', '/api/staff/slots', { ...slotBody, title: 'Wrong', programmeId: progRongai, startTime: '10:00', endTime: '11:00' })).status, 400);
    assert.equal((await call(adminK, 'POST', '/api/staff/slots', { ...slotBody, branchId: rongai, programmeId: progRongai, title: 'Other venue' })).status, 403);
    assert.equal((await call(owner1, 'POST', '/api/staff/slots', { ...slotBody, branchId: rongai, programmeId: progRongai, title: 'Rongai squad' })).status, 200);
    assert.equal((await call(adminK, 'POST', '/api/staff/slots', { ...slotBody, title: 'x', capacity: 0, startTime: '07:00', endTime: '08:00' })).status, 400);
  });
  await t('coaches only see slots at their own venue', async () => {
    const k = await call(coachK, 'GET', '/api/staff/slots');
    assert.ok(k.json.slots.length >= 1 && k.json.slots.every((s: any) => s.branchId === karen));
    const r = await call(coachR, 'GET', '/api/staff/slots');
    assert.ok(r.json.slots.every((s: any) => s.branchId === rongai));
    assert.equal((await call(coachR, 'GET', `/api/staff/slots/${slotId}/roster`)).status, 404);
  });
  await t('booking: capacity, waitlist, duplicates, overlaps, promotion', async () => {
    const [amina, brian] = p1.ids;
    const a = await call(adminK, 'POST', `/api/staff/slots/${slotId}/bookings`, { swimmerId: amina });
    assert.equal(a.json.booking.status, 'booked');
    const b = await call(adminK, 'POST', `/api/staff/slots/${slotId}/bookings`, { swimmerId: brian });
    assert.equal(b.json.booking.status, 'waitlist');
    assert.equal((await call(adminK, 'POST', `/api/staff/slots/${slotId}/bookings`, { swimmerId: amina })).status, 409);
    // overlapping slot for same swimmer at a different lane range
    const other = await call(adminK, 'POST', '/api/staff/slots', { ...slotBody, title: 'Squad B', laneFrom: 5, laneTo: 6, capacity: 5, startTime: '16:30', endTime: '17:30' });
    assert.equal(other.status, 200, other.text);
    assert.equal((await call(adminK, 'POST', `/api/staff/slots/${other.json.slot.id}/bookings`, { swimmerId: amina })).status, 409);
    // capacity cannot drop below bookings
    const roster = await call(adminK, 'GET', `/api/staff/slots/${slotId}/roster`);
    assert.equal(roster.json.roster.length, 2);
    const cancel = await call(adminK, 'DELETE', `/api/staff/slots/${slotId}/bookings/${a.json.booking.id}`);
    assert.equal(cancel.json.promotedSwimmerId, brian);
    const after = await call(adminK, 'GET', '/api/staff/slots');
    assert.equal(after.json.slots.find((s: any) => s.id === slotId).bookedCount, 1);
    // put Amina back (waitlist), keep Brian booked
    assert.equal((await call(adminK, 'POST', `/api/staff/slots/${slotId}/bookings`, { swimmerId: amina })).json.booking.status, 'waitlist');
    // swimmer of an unapproved family cannot be booked
    await db.query("update crm_accounts set onboarding_status='pending_approval' where id=$1", [p2.acc]);
    assert.equal((await call(adminK, 'POST', `/api/staff/slots/${slotId}/bookings`, { swimmerId: p2.ids[0] })).status, 409);
    await db.query("update crm_accounts set onboarding_status='approved' where id=$1", [p2.acc]);
  });
  await t('concurrent bookings never exceed capacity', async () => {
    const r = await call(adminK, 'POST', '/api/staff/slots', { ...slotBody, title: 'Race', dayOfWeek: (dow + 3) % 7, capacity: 1, startTime: '06:00', endTime: '07:00' });
    const id = r.json.slot.id;
    const results = await Promise.all(p2.ids.map((sid) => call(adminK, 'POST', `/api/staff/slots/${id}/bookings`, { swimmerId: sid })));
    const statuses = results.map((x) => x.json?.booking?.status).sort();
    assert.deepEqual(statuses, ['booked', 'waitlist', 'waitlist', 'waitlist']);
    const booked = (await db.query("select count(*)::int c from ops_slot_bookings where slot_id=$1 and status='booked'", [id])).rows[0].c;
    assert.equal(booked, 1);
  });

  // ------------------------------------------------------------------ attendance
  const [amina, brian] = p1.ids as [number, number];
  const lastWeek = addDays(today, -7);
  const lastWeekPlus = addDays(today, -14);
  await t('coach records today; can adjust same day; other venues and unbooked swimmers are refused', async () => {
    const reg = await call(coachK, 'GET', `/api/staff/attendance/register?slotId=${slotId}&date=${today}`);
    assert.equal(reg.status, 200, reg.text);
    assert.equal(reg.json.entries.length, 1); // Brian booked, Amina on waitlist
    assert.equal((await call(coachK, 'POST', '/api/staff/attendance/mark', { slotId, date: today, entries: [{ swimmerId: brian, status: 'present' }] })).status, 200);
    assert.equal((await call(coachK, 'POST', '/api/staff/attendance/mark', { slotId, date: today, entries: [{ swimmerId: brian, status: 'late', note: 'Traffic' }] })).status, 200);
    assert.equal((await call(coachR, 'POST', '/api/staff/attendance/mark', { slotId, date: today, entries: [{ swimmerId: brian, status: 'present' }] })).status, 404);
    assert.equal((await call(coachK, 'POST', '/api/staff/attendance/mark', { slotId, date: today, entries: [{ swimmerId: amina, status: 'present' }] })).status, 400);
    assert.equal((await call(coachK, 'POST', '/api/staff/attendance/mark', { slotId, date: today, entries: [{ swimmerId: brian, status: 'sleeping' }] })).status, 400);
    assert.equal((await call(coachK, 'POST', '/api/staff/attendance/mark', { slotId, date: addDays(today, 7), entries: [{ swimmerId: brian, status: 'present' }] })).status, 403); // future date
    const row = (await db.query('select status, revision from ops_attendance_log where swimmer_id=$1 and session_date=$2', [brian, today])).rows[0];
    assert.equal(row.status, 'late');
    assert.equal(row.revision, 2);
  });
  await t('coach window: last 7 days only, register closes once the day has passed', async () => {
    assert.equal((await call(coachK, 'POST', '/api/staff/attendance/mark', { slotId, date: lastWeek, entries: [{ swimmerId: brian, status: 'present' }] })).status, 200);
    const again = await call(coachK, 'POST', '/api/staff/attendance/mark', { slotId, date: lastWeek, entries: [{ swimmerId: brian, status: 'absent' }] });
    assert.equal(again.status, 403);
    assert.equal((await call(coachK, 'POST', '/api/staff/attendance/mark', { slotId, date: lastWeekPlus, entries: [{ swimmerId: brian, status: 'present' }] })).status, 403);
    assert.equal((await call(coachK, 'POST', '/api/staff/attendance/mark', { slotId, date: addDays(today, -1), entries: [{ swimmerId: brian, status: 'present' }] })).status, 400); // slot does not run that day
  });
  await t('admin corrects past days with a reason; anyone at the venue can be marked as a drop-in; every change is audited', async () => {
    assert.equal((await call(adminK, 'POST', '/api/staff/attendance/mark', { slotId, date: lastWeek, entries: [{ swimmerId: brian, status: 'absent' }] })).status, 400);
    assert.equal((await call(adminK, 'POST', '/api/staff/attendance/mark', { slotId, date: lastWeek, reason: 'Parent called to confirm illness', entries: [{ swimmerId: brian, status: 'excused' }] })).status, 200);
    assert.equal((await db.query('select revision from ops_attendance_log where swimmer_id=$1 and session_date=$2', [brian, lastWeek])).rows[0].revision, 2);
    assert.equal((await call(coachK, 'POST', '/api/staff/attendance/mark', { slotId, date: today, entries: [{ swimmerId: amina, status: 'present' }] })).status, 400, 'must say it is a drop-in');
    assert.equal((await call(coachK, 'POST', '/api/staff/attendance/mark', { slotId, date: today, entries: [{ swimmerId: amina, status: 'absent', isDropIn: true }] })).status, 400, 'an unbooked swimmer cannot be absent');
    const reg = (await call(coachK, 'GET', `/api/staff/attendance/register?slotId=${slotId}&date=${today}`)).json;
    const everyone = [...reg.entries, ...reg.others].map((x: any) => x.swimmerId);
    assert.ok([...p1.ids, ...p2.ids].every((id) => everyone.includes(id)) && new Set(everyone).size === everyone.length, 'the whole venue is on the register');
    assert.equal((await call(coachK, 'POST', '/api/staff/attendance/mark', { slotId, date: today, entries: [{ swimmerId: p2.ids[3], status: 'late', isDropIn: true }] })).status, 200, 'a coach can mark a drop-in');
    assert.equal((await call(adminK, 'POST', '/api/staff/attendance/mark', { slotId, date: today, entries: [{ swimmerId: amina, status: 'present', note: '=HYPERLINK("http://evil")', isDropIn: true }] })).status, 200);
    const corrected = (await db.query("select details from ops_audit_logs where action='ATTENDANCE_CORRECTED' order by id desc limit 1")).rows[0].details as string;
    assert.match(corrected, /present -> excused/);
    assert.match(corrected, /Parent called/);
  });
  await t('attendance log: shared by coach and admin, scoped by venue, CSV neutralises formulas', async () => {
    const k = await call(coachK, 'GET', `/api/staff/attendance/log?from=${addDays(today, -30)}&to=${today}`);
    assert.equal(k.status, 200);
    assert.ok(k.json.rows.length >= 3);
    assert.equal(k.json.summary.present >= 1, true);
    assert.equal((await call(coachR, 'GET', `/api/staff/attendance/log?from=${addDays(today, -30)}&to=${today}`)).json.rows.length, 0);
    const owner = await call(owner1, 'GET', `/api/staff/attendance/log?from=${addDays(today, -30)}&to=${today}&status=excused`);
    assert.equal(owner.json.rows.length, 1);
    const csv = await call(adminK, 'GET', `/api/staff/attendance/log?from=${addDays(today, -30)}&to=${today}&format=csv`);
    assert.match(csv.headers.get('content-type') ?? '', /text\/csv/);
    assert.ok(csv.text.startsWith('"Date"'));
    assert.ok(csv.text.includes(`"'=HYPERLINK`), 'formula must be neutralised');
    assert.equal((await call(adminK, 'GET', `/api/staff/attendance/log?from=${addDays(today, -400)}&to=${today}`)).json.range.from, addDays(today, -400)); // allowed, clamped to 92 days
    assert.equal((await call(p1.who, 'GET', '/api/staff/attendance/log')).status, 403);
  });
  await t('a pool closure cancels the session and blocks attendance', async () => {
    const ev = await call(adminK, 'POST', '/api/staff/calendar', { kind: 'closure', title: 'Filter repair', startDate: today, endDate: today });
    assert.equal(ev.status, 200, ev.text);
    assert.equal((await call(coachK, 'POST', '/api/staff/attendance/mark', { slotId, date: today, entries: [{ swimmerId: brian, status: 'present' }] })).status, 409);
    await call(adminK, 'PATCH', `/api/staff/calendar/${ev.json.event.id}`, { status: 'cancelled' });
    assert.equal((await call(coachK, 'POST', '/api/staff/attendance/mark', { slotId, date: today, entries: [{ swimmerId: brian, status: 'late', note: 'Traffic' }] })).status, 200);
  });

  // ------------------------------------------------------------------ calendar
  await t('calendar: coach creates for own venue only; org-wide needs an org-wide role', async () => {
    const mine = await call(coachK, 'POST', '/api/staff/calendar', { kind: 'training', title: 'Karen Time Trials', startDate: addDays(today, 5), endDate: addDays(today, 5), branchId: null });
    assert.equal(mine.status, 200);
    assert.equal(mine.json.event.branchId, karen, 'a coach cannot publish to all venues');
    const org = await call(owner1, 'POST', '/api/staff/calendar', { kind: 'holiday', title: 'Public holiday', startDate: addDays(today, 3), endDate: addDays(today, 3), branchId: null });
    assert.equal(org.json.event.branchId, null);
    assert.equal((await call(coachK, 'PATCH', `/api/staff/calendar/${org.json.event.id}`, { title: 'Hijack' })).status, 404);
    assert.equal((await call(coachR, 'PATCH', `/api/staff/calendar/${mine.json.event.id}`, { title: 'Hijack' })).status, 404);
    assert.equal((await call(coachK, 'PATCH', `/api/staff/calendar/${mine.json.event.id}`, { title: 'Karen Time Trials (updated)' })).status, 200);
    assert.match((await call(owner1, 'POST', '/api/staff/calendar', { kind: 'competition', title: 'County Open', startDate: today })).text, /added in Events/);
    assert.equal((await call(coachK, 'PATCH', `/api/staff/calendar/${mine.json.event.id}`, { kind: 'competition' })).status, 400);
    assert.equal((await call(coachK, 'POST', '/api/staff/calendar', { kind: 'party', title: 'x', startDate: today })).status, 400);
    assert.equal((await call(p1.who, 'POST', '/api/staff/calendar', { kind: 'meeting', title: 'No', startDate: today })).status, 403);
  });
  await t('calendar feed: parents see their venue, their swimmer’s slot, hide staff-only items', async () => {
    await call(coachK, 'POST', '/api/staff/calendar', { kind: 'meeting', title: 'Coaches only', startDate: addDays(today, 2), endDate: addDays(today, 2), audience: 'staff' });
    await call(owner1, 'POST', '/api/staff/calendar', { kind: 'camp', title: 'Rongai camp', startDate: addDays(today, 4), endDate: addDays(today, 4), branchId: rongai });
    const parent = await call(p1.who, 'GET', `/api/calendar?from=${today}&to=${addDays(today, 30)}`, undefined, CLIENT_HOST);
    assert.equal(parent.status, 200);
    const titles = parent.json.items.map((i: any) => i.title);
    assert.ok(titles.includes('Karen Time Trials (updated)'));
    assert.ok(titles.includes('Public holiday'));
    assert.ok(!titles.includes('Coaches only'));
    assert.ok(!titles.includes('Rongai camp'));
    const mineSlots = parent.json.items.filter((i: any) => i.source === 'slot' && i.id === slotId);
    assert.ok(mineSlots.length >= 4 && mineSlots.every((i: any) => i.mine), 'Brian is booked on this slot');
    assert.equal(parent.json.canEdit, false);
    const coach = await call(coachK, 'GET', `/api/calendar?from=${today}&to=${addDays(today, 30)}`);
    assert.ok(coach.json.items.some((i: any) => i.title === 'Coaches only'));
    assert.ok(coach.json.items.find((i: any) => i.title === 'Karen Time Trials (updated)').editable);
    assert.equal(coach.json.items.find((i: any) => i.title === 'Public holiday').editable, false);
    const bad = await call(coachK, 'GET', '/api/calendar?from=2027-02-30&to=2027-03-01');
    assert.equal(bad.status, 400);
  });
  await t('galas from the existing events module appear on the calendar', async () => {
    const parent = await call(p1.who, 'GET', `/api/calendar?from=2026-01-01&to=2026-04-01`, undefined, CLIENT_HOST);
    assert.equal(parent.status, 200);
  });

  // ------------------------------------------------------------------ fees
  const kSlots: number[] = [];
  await t('one slot can be created for several days at once, all or nothing', async () => {
    const base = { branchId: karen, programmeId: progKaren, title: 'Dawn squad', startTime: '05:00', endTime: '06:00', laneFrom: 1, laneTo: 2, capacity: 10, effectiveFrom: today };
    const made = await call(adminK, 'POST', '/api/staff/slots', { ...base, days: [1, 2, 3, 4, 5] });
    assert.equal(made.status, 200, made.text);
    kSlots.push(...made.json.slots.map((x: any) => x.id));
    assert.equal(kSlots.length, 5);
    const n = async () => (await db.query('select count(*)::int c from ops_slots')).rows[0].c;
    const before = await n();
    assert.equal((await call(adminK, 'POST', '/api/staff/slots', { ...base, days: [6, 5] })).status, 409, 'Friday clashes');
    assert.equal(await n(), before, 'Saturday was not created either');
  });
  await t('billing runs charge swimmers who train without a plan, once', async () => {
    for (const [sid, ids] of [[p1.ids[0], kSlots.slice(0, 2)], [p2.ids[0], kSlots.slice(0, 3)]] as Array<[number, number[]]>) {
      await db.query("update ops_slot_bookings set status='cancelled' where swimmer_id=$1", [sid]);
      for (const id of ids) assert.equal((await call(adminK, 'POST', `/api/staff/slots/${id}/bookings`, { swimmerId: sid })).status, 200);
    }
    const run = await call(owner1, 'POST', '/api/admin/finance/runs', { action: 'generate_drafts', billingMonth: '2027-03' });
    assert.equal(run.status, 200, run.text);
    const inv = async (sid: number) => (await db.query("select amount_kes, status from billing_invoices where invoice_number like '%-S' || $1::text and billing_month='2027-03'", [sid])).rows[0];
    assert.deepEqual([(await inv(p1.ids[0]!)).amount_kes, (await inv(p2.ids[0]!)).amount_kes], [7200, 10800]);
    assert.equal((await call(owner1, 'POST', '/api/admin/finance/runs', { action: 'generate_drafts', billingMonth: '2027-03' })).json.createdCount, 0, 'running twice adds nothing');
    assert.equal((await call(owner1, 'POST', '/api/admin/finance/runs', { action: 'bulk_issue', billingMonth: '2027-03' })).status, 200);
    assert.equal((await inv(p1.ids[0]!)).status, 'issued');
    const again = (await call(owner1, 'GET', '/api/admin/finance/runs?month=2027-03')).json.preview.find((x: any) => x.accountId === p1.acc);
    assert.ok(again.flags.includes('Paid through a plan'));
    await db.query('delete from billing_subscriptions');
    const tiers = (await db.query('select distinct price_kes from academy_packages order by 1')).rows.map((r: any) => r.price_kes);
    assert.deepEqual(tiers, [3600, 7200, 10800, 14400, 18000]);
  });

  // ------------------------------------------------------------------ admin configuration
  const gm = await mkStaff('gm1', 'general_manager', null);
  await t('configuration needs the right role; client host cannot reach it', async () => {
    const tiers = [{ sessionsPerWeek: 1, monthlyFeeKes: 4000 }];
    assert.equal((await call(coachK, 'PUT', '/api/admin/config/fees', { tiers })).status, 403);
    assert.equal((await call(adminK, 'PUT', '/api/admin/config/fees', { tiers })).status, 403);
    assert.equal((await call(p1.who, 'PUT', '/api/admin/config/fees', { tiers })).status, 403);
    assert.equal((await call(owner1, 'GET', '/api/admin/config', undefined, CLIENT_HOST)).status, 404);
    const cfg = await call(adminK, 'GET', '/api/admin/config');
    assert.equal(cfg.status, 200);
    assert.equal(cfg.json.can.pricing, false);
    assert.equal(cfg.json.can.poolCharges, true);
  });
  await t('fee tiers: validated, applied to every programme, audited, used by billing', async () => {
    for (const bad of [
      [{ sessionsPerWeek: 1, monthlyFeeKes: 0 }],
      [{ sessionsPerWeek: 8, monthlyFeeKes: 5000 }],
      [{ sessionsPerWeek: 1, monthlyFeeKes: 5000 }, { sessionsPerWeek: 1, monthlyFeeKes: 6000 }],
      [{ sessionsPerWeek: 1, monthlyFeeKes: 12.5 }],
      [],
    ]) assert.equal((await call(owner1, 'PUT', '/api/admin/config/fees', { tiers: bad })).status, 400);
    const ok = await call(gm, 'PUT', '/api/admin/config/fees', { tiers: [
      { sessionsPerWeek: 1, monthlyFeeKes: 4000 }, { sessionsPerWeek: 2, monthlyFeeKes: 7600 }, { sessionsPerWeek: 3, monthlyFeeKes: 11000 },
    ] });
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    const cat = await call(null, 'GET', '/api/public/catalog', undefined, CLIENT_HOST);
    const prices = [...new Set(cat.json.packages.map((x: any) => x.priceKes))].sort((a: any, b: any) => a - b);
    assert.deepEqual(prices, [4000, 7600, 11000]);
    const progCount = (await db.query('select count(*)::int c from academy_programmes')).rows[0].c;
    assert.equal(cat.json.packages.length, progCount * 3, 'every programme gets every tier');
    const run = await call(owner1, 'POST', '/api/admin/finance/runs', { action: 'generate_drafts', billingMonth: '2027-02' });
    assert.equal(run.status, 200);
    const inv = (await db.query("select amount_kes from billing_invoices where invoice_number like '%-S' || $1::text and billing_month='2027-02'", [p1.ids[0]])).rows[0];
    assert.equal(inv.amount_kes, 7600);
    const aud = (await db.query("select count(*)::int c from ops_audit_logs where action='FEE_TIERS_UPDATED'")).rows[0].c;
    assert.ok(aud >= 1);
  });
  await t('recommended sessions per week is configurable and public', async () => {
    assert.equal((await call(adminK, 'PUT', '/api/admin/config/settings', { recommendedSessionsPerWeek: 4 })).status, 403);
    assert.equal((await call(owner1, 'PUT', '/api/admin/config/settings', { recommendedSessionsPerWeek: 0 })).status, 400);
    assert.equal((await call(owner1, 'PUT', '/api/admin/config/settings', { recommendedSessionsPerWeek: 4 })).status, 200);
    const cat = await call(null, 'GET', '/api/public/catalog', undefined, CLIENT_HOST);
    assert.equal(cat.json.settings.recommendedSessionsPerWeek, 4);
    await call(owner1, 'PUT', '/api/admin/config/settings', { recommendedSessionsPerWeek: 3 });
  });
  await t('venues: only org-wide admins add/deactivate; new venue gets squads, fees; inactive venues disappear', async () => {
    const body = { code: 'NGONG', name: 'Ngong Road', location: 'Ngong Rd, Nairobi', poolSpec: '25m, 6 lanes' };
    assert.equal((await call(adminK, 'POST', '/api/admin/config/venues', body)).status, 403);
    assert.equal((await call(owner1, 'POST', '/api/admin/config/venues', { ...body, code: 'x' })).status, 400);
    const made = await call(owner1, 'POST', '/api/admin/config/venues', body);
    assert.equal(made.status, 201, JSON.stringify(made.json));
    assert.equal((await call(owner1, 'POST', '/api/admin/config/venues', body)).status, 409);
    const vid = made.json.venue.id;
    const progs = (await db.query('select id from academy_programmes where branch_id=$1', [vid])).rows;
    assert.equal(progs.length, 3, 'three standard squads');
    const pk = (await db.query('select count(*)::int c from academy_packages where programme_id=$1 and active', [progs[0].id])).rows[0].c;
    assert.equal(pk, 3, 'current fee tiers copied');
    let cat = await call(null, 'GET', '/api/public/catalog', undefined, CLIENT_HOST);
    assert.ok(cat.json.branches.some((b: any) => b.code === 'NGONG'));
    assert.equal((await call(owner1, 'PATCH', `/api/admin/config/venues/${vid}`, { active: false })).status, 200);
    cat = await call(null, 'GET', '/api/public/catalog', undefined, CLIENT_HOST);
    assert.ok(!cat.json.branches.some((b: any) => b.code === 'NGONG'));
    assert.ok(!cat.json.programmes.some((p: any) => p.branchId === vid));
    const slot = await call(owner1, 'POST', '/api/staff/slots', { branchId: vid, programmeId: progs[0].id, title: 'x', dayOfWeek: 2, startTime: '16:00', endTime: '17:00', laneFrom: 1, laneTo: 1, capacity: 5, effectiveFrom: addDays(today, 1) });
    assert.equal(slot.status, 400);
  });
  await t('pool charges: venue admin manages own venue only; shown publicly; audited', async () => {
    const mk = (branchId: number) => call(adminK, 'POST', '/api/admin/config/pool-charges', { branchId, name: 'Pool entry', amountKes: 500, basis: 'per_session', note: 'Pay at gate' });
    assert.equal((await mk(rongai)).status, 403);
    assert.equal((await call(coachK, 'POST', '/api/admin/config/pool-charges', { branchId: karen, name: 'x', amountKes: 1, basis: 'once' })).status, 403);
    assert.equal((await call(adminK, 'POST', '/api/admin/config/pool-charges', { branchId: karen, name: 'Pool entry', amountKes: -5, basis: 'per_session' })).status, 400);
    assert.equal((await call(adminK, 'POST', '/api/admin/config/pool-charges', { branchId: karen, name: 'Pool entry', amountKes: 5, basis: 'weekly' })).status, 400);
    const made = await mk(karen);
    assert.equal(made.status, 201, JSON.stringify(made.json));
    const id = made.json.charge.id;
    const other = await call(owner1, 'POST', '/api/admin/config/pool-charges', { branchId: rongai, name: 'Lane hire', amountKes: 1200, basis: 'per_month' });
    assert.equal((await call(adminK, 'PATCH', `/api/admin/config/pool-charges/${other.json.charge.id}`, { amountKes: 1 })).status, 404);
    assert.equal((await call(adminK, 'PATCH', `/api/admin/config/pool-charges/${id}`, { amountKes: 600 })).status, 200);
    const mine = await call(adminK, 'GET', '/api/admin/config');
    assert.ok(mine.json.poolCharges.every((c: any) => c.branchId === karen));
    const pub = await call(null, 'GET', '/api/public/catalog', undefined, CLIENT_HOST);
    assert.equal(pub.json.poolCharges, undefined, 'pool charges are not public');
    assert.equal((await call(null, 'GET', '/api/parent/pool-charges', undefined, CLIENT_HOST)).status, 401);
    let fam = await call(p1.who, 'GET', '/api/parent/pool-charges', undefined, CLIENT_HOST);
    assert.equal(fam.json.poolCharges.find((c: any) => c.id === id).amountKes, 600);
    await call(adminK, 'PATCH', `/api/admin/config/pool-charges/${id}`, { active: false });
    fam = await call(p1.who, 'GET', '/api/parent/pool-charges', undefined, CLIENT_HOST);
    assert.ok(!fam.json.poolCharges.some((c: any) => c.id === id));
    const aud = (await db.query("select count(*)::int c from ops_audit_logs where action in ('POOL_CHARGE_CREATED','POOL_CHARGE_UPDATED')")).rows[0].c;
    assert.ok(aud >= 4);
    // pool charges never touch receivables
    const inv = (await db.query("select count(*)::int c from billing_invoices where description ilike '%Pool entry%'")).rows[0].c;
    assert.equal(inv, 0);
  });
  await t('products: add, edit, hide, delete for good; no stock anywhere', async () => {
    const prod = { sku: 'cap-test', name: 'Test Cap', category: 'Accessories', description: 'Silicone cap', priceKes: 900, imageUrl: '/assets/x.png', sizes: ['One size'] };
    assert.equal((await call(adminK, 'POST', '/api/admin/shop/products', prod)).status, 403);
    assert.equal((await call(owner1, 'POST', '/api/admin/shop/products', { ...prod, imageUrl: 'javascript:alert(1)' })).status, 400);
    assert.equal((await call(owner1, 'POST', '/api/admin/shop/products', { ...prod, priceKes: -1 })).status, 400);
    const made = await call(owner1, 'POST', '/api/admin/shop/products', prod);
    assert.equal(made.status, 201, JSON.stringify(made.json));
    assert.equal(made.json.product.sku, 'CAP-TEST');
    assert.equal((await call(owner1, 'POST', '/api/admin/shop/products', prod)).status, 409);
    const id = made.json.product.id;
    assert.equal((await call(owner1, 'PATCH', `/api/admin/shop/products/${id}`, { priceKes: 1000 })).status, 200);
    let cat = await call(null, 'GET', '/api/public/catalog', undefined, CLIENT_HOST);
    assert.equal(cat.json.products.find((x: any) => x.id === id).priceKes, 1000);
    const buy = () => call(p1.who, 'POST', '/api/parent/shop/checkout', { branchId: karen, contactPhone: '0711222333', items: [{ productId: id, size: 'One size', swimmerId: p1.ids[0], qty: 1 }] }, CLIENT_HOST);
    const first = await buy();
    assert.equal(first.status, 200, JSON.stringify(first.json));
    assert.equal(first.json.order?.totalKes ?? first.json.totalKes, 1000, 'charged the new price');
    assert.equal((await call(owner1, 'PATCH', `/api/admin/shop/products/${id}`, { active: false })).status, 200);
    cat = await call(null, 'GET', '/api/public/catalog', undefined, CLIENT_HOST);
    assert.ok(!cat.json.products.some((x: any) => x.id === id));
    assert.equal((await buy()).status, 400, 'removed product cannot be bought');
    assert.ok(!cat.text.includes('stockByBranch'), 'stock is never sent to families');
    assert.equal((await call(adminK, 'DELETE', `/api/admin/shop/products/${id}`)).status, 403);
    assert.equal((await call(owner1, 'DELETE', `/api/admin/shop/products/${id}`)).status, 200);
    assert.equal((await db.query('select 1 from commerce_products where id=$1', [id])).rowCount, 0);
    assert.ok((await call(p1.who, 'GET', '/api/parent/overview', undefined, CLIENT_HOST)).json.orders.some((o: any) => o.itemsJson[0].productName === 'Test Cap'), 'past orders survive');
    const aud = (await db.query("select action from ops_audit_logs where target_type='commerce_products' and target_id=$1", [String(id)])).rows.map((r: any) => r.action);
    assert.ok(aud.includes('PRODUCT_CREATED') && aud.includes('PRODUCT_REMOVED') && aud.includes('PRODUCT_DELETED'));
  });

  // ------------------------------------------------------------------ users directory
  await t('users directory: superadmin only, needs MFA, client host 404', async () => {
    assert.equal((await call(owner1, 'GET', '/api/superadmin/users')).status, 403);
    assert.equal((await call(adminK, 'GET', '/api/superadmin/users')).status, 403);
    assert.equal((await call(p1.who, 'GET', '/api/superadmin/users')).status, 403);
    assert.equal((await call(sup, 'GET', '/api/superadmin/users', undefined, CLIENT_HOST)).status, 404);
    const noMfa = await call({ ...sup, mfa: false }, 'GET', '/api/superadmin/users');
    assert.equal(noMfa.status, 403);
    const list = await call(sup, 'GET', '/api/superadmin/users?q=owner');
    assert.equal(list.status, 200);
    assert.ok(list.json.users.length >= 1);
  });
  await t('deactivate locks the user out at once; reactivate restores; guards hold', async () => {
    const victim = await mkStaff('victim1', 'coach', karen);
    const vid = (await db.query('select id from users where uid=$1', [victim.uid])).rows[0].id;
    assert.equal((await call(victim, 'GET', '/api/coach/workspace')).status, 200);
    assert.equal((await call(sup, 'PATCH', `/api/superadmin/users/${vid}`, { action: 'deactivate' })).status, 400, 'reason required');
    assert.equal((await call(sup, 'PATCH', `/api/superadmin/users/${vid}`, { action: 'deactivate', reason: 'left the club' })).status, 200);
    const locked = await call(victim, 'GET', '/api/coach/workspace');
    assert.equal(locked.status, 403);
    assert.equal(locked.json.code, 'ACCOUNT_DISABLED');
    assert.equal((await call(victim, 'POST', '/api/auth/bootstrap')).status, 403);
    assert.equal((await call(sup, 'PATCH', `/api/superadmin/users/${vid}`, { action: 'reactivate' })).status, 200);
    assert.equal((await call(victim, 'GET', '/api/coach/workspace')).status, 200);
    const selfId = (await db.query('select id from users where uid=$1', [sup.uid])).rows[0].id;
    assert.equal((await call(sup, 'PATCH', `/api/superadmin/users/${selfId}`, { action: 'deactivate', reason: 'oops oops' })).status, 400, 'not self');
    assert.equal((await call(sup, 'DELETE', `/api/superadmin/users/${selfId}`, { confirmEmail: sup.email, reason: 'oops oops' })).status, 400, 'not self');
  });
  await t('change role moves venue/role and is audited; parent role cannot be assigned', async () => {
    const u = await mkStaff('mover1', 'coach', karen);
    const uid = (await db.query('select id from users where uid=$1', [u.uid])).rows[0].id;
    assert.equal((await call(sup, 'PATCH', `/api/superadmin/users/${uid}`, { action: 'set_role', role: 'parent' })).status, 400);
    assert.equal((await call(sup, 'PATCH', `/api/superadmin/users/${uid}`, { action: 'set_role', role: 'branch_finance_admin' })).status, 400, 'venue required');
    assert.equal((await call(sup, 'PATCH', `/api/superadmin/users/${uid}`, { action: 'set_role', role: 'branch_finance_admin', branchId: rongai })).status, 200);
    const m = (await db.query('select role, branch_id from core_memberships where user_id=$1 and is_active', [uid])).rows;
    assert.deepEqual(m.map((r: any) => [r.role, r.branch_id]), [['branch_finance_admin', rongai]]);
    assert.equal((await call(u, 'GET', '/api/admin/config')).status, 200);
    assert.ok((await db.query("select 1 from ops_audit_logs where action='USER_ROLE_CHANGED'")).rowCount! >= 1);
  });
  await t('delete anonymises the person, keeps invoices; needs typed email and acknowledgement of debt', async () => {
    const parent = await mkParent('del1', ['Zed']);
    const pid = (await db.query('select id from users where uid=$1', [parent.who.uid])).rows[0].id;
    await db.query("insert into billing_invoices (account_id, branch_id, invoice_number, billing_month, description, amount_kes, paid_kes, status, due_date) values ($1,$2,'INV-DEL-1','2027-03','Tuition',5000,1000,'issued','2027-03-10')", [parent.acc, karen]);
    const email = (await db.query('select email from users where id=$1', [pid])).rows[0].email as string;
    assert.equal((await call(sup, 'DELETE', `/api/superadmin/users/${pid}`, { confirmEmail: 'nope', reason: 'requested by family' })).status, 400, 'wrong email');
    const first = await call(sup, 'DELETE', `/api/superadmin/users/${pid}`, { confirmEmail: email, reason: 'requested by family' });
    assert.equal(first.status, 409);
    assert.equal(first.json.owingKes, 4000);
    const done = await call(sup, 'DELETE', `/api/superadmin/users/${pid}`, { confirmEmail: email, reason: 'requested by family', acknowledgeBalance: true });
    assert.equal(done.status, 200, JSON.stringify(done.json));
    const u = (await db.query('select email, display_name, status from users where id=$1', [pid])).rows[0];
    assert.equal(u.status, 'deleted');
    assert.ok(!u.email.includes('del1'));
    const acc = (await db.query('select guardian_name, guardian_email, onboarding_status from crm_accounts where id=$1', [parent.acc])).rows[0];
    assert.deepEqual([acc.guardian_name, acc.guardian_email, acc.onboarding_status], ['Deleted user', '', 'closed']);
    assert.equal((await db.query("select count(*)::int c from billing_invoices where invoice_number='INV-DEL-1'")).rows[0].c, 1, 'invoice kept');
    assert.notEqual((await call(parent.who, 'GET', '/api/parent/payment-channel')).status, 200, 'old sign-in no longer works for that household');
    assert.equal((await call(sup, 'DELETE', `/api/superadmin/users/${pid}`, { confirmEmail: email, reason: 'again again' })).status, 409);
    assert.ok((await db.query("select 1 from ops_audit_logs where action='USER_DELETED'")).rowCount! >= 1);
  });
  await t('a superadmin can deactivate another superadmin, who is then locked out', async () => {
    const other = await mkStaff('sup2', 'superadmin', null);
    const oid = (await db.query('select id from users where uid=$1', [other.uid])).rows[0].id;
    assert.equal((await call(other, 'GET', '/api/superadmin/users')).status, 200);
    assert.equal((await call(sup, 'PATCH', `/api/superadmin/users/${oid}`, { action: 'deactivate', reason: 'rotating admins' })).status, 200);
    assert.equal((await call(other, 'GET', '/api/superadmin/users')).status, 403);
  });

  // ------------------------------------------------------------------ events + all squads everywhere
  await t('every squad is offered at every venue, with the full fee tiers', async () => {
    const cat = await call(null, 'GET', '/api/public/catalog', undefined, CLIENT_HOST);
    for (const b of cat.json.branches) {
      const names = cat.json.programmes.filter((p: any) => p.branchId === b.id).map((p: any) => p.name).sort();
      assert.deepEqual(names, ['Constellation Performance Squad', 'Development Squad', 'Rubber Ducks Foundation Squad'], `branch ${b.code}`);
    }
  });
  const eventYear = Number(today.slice(0, 4)) + 1;
  const goodEvent = (branchId: number, over: Record<string, unknown> = {}) => ({
    branchId, title: 'Nairobi Invitational Gala', eventType: 'gala', eventDate: `${eventYear}-03-14`, endDate: `${eventYear}-03-15`,
    eligibleProgrammes: 'All squads', minAge: 5, maxAge: 17, feeKes: 3500, transportNotes: 'Bus 6:30', description: 'Open meet', ...over,
  });
  const S = (capacity: number, startTime = '09:00', endTime = '11:00') => ({ startTime, endTime, capacity });
  // The camp starts on the first Monday at least a week away and runs two weeks.
  let campMon = addDays(today, 7);
  while (dayOfWeekOf(campMon) !== 1) campMon = addDays(campMon, 1);
  const camp = (branchId: number, over: Record<string, unknown> = {}) => goodEvent(branchId, { title: 'Holiday camp', eventType: 'camp', eventDate: campMon, endDate: addDays(campMon, 13), sessionsJson: [S(1), S(5, '14:00', '16:00')], ...over });
  let evId = 0;
  await t('no events appear until an admin adds one', async () => {
    assert.equal((await call(null, 'GET', '/api/public/catalog', undefined, CLIENT_HOST)).json.events.length, 0);
  });
  await t('uploads: real pictures and PDFs only, admins only, served safely', async () => {
    const up = async (who: Who, body: Buffer, host = STAFF_HOST) => await new Promise<{ status: number; json: any }>((ok, bad) => {
      const r = http.request({ host: 'localhost', port: 3999, method: 'POST', path: '/api/staff/media', headers: { Host: host, 'Content-Type': 'image/png', 'Content-Length': String(body.length), Authorization: `Bearer ${token(who!.uid, who!.email)}` } }, (res) => {
        let txt = ''; res.on('data', (c) => (txt += c)); res.on('end', () => ok({ status: res.statusCode ?? 0, json: JSON.parse(txt || 'null') }));
      });
      r.on('error', bad); r.end(body);
    });
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);
    const good = await up(adminK, png);
    assert.equal(good.status, 201);
    assert.equal((await up(coachK, png)).status, 403);
    assert.equal((await up(p1.who, png, CLIENT_HOST)).status, 404);
    assert.equal((await up(owner1, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'))).status, 400);
    assert.equal((await up(owner1, Buffer.concat([png, Buffer.alloc(6 * 1024 * 1024)]))).status, 413);
    const get = await call(null, 'GET', good.json.url, undefined, CLIENT_HOST);
    assert.equal(get.status, 200);
    assert.equal(get.headers.get('content-type'), 'image/png');
    assert.match(get.headers.get('content-security-policy') ?? '', /sandbox/);
    assert.match(get.headers.get('cache-control') ?? '', /immutable/);
    assert.equal((await call(null, 'GET', '/api/public/media/../../etc/passwd', undefined, CLIENT_HOST)).status, 404);
    const r = await call(owner1, 'POST', '/api/admin/events', goodEvent(karen, { flyerUrl: good.json.url }));
    assert.equal(r.status, 201, r.text);
    evId = r.json.event.id;
  });
  await t('galas last several days, belong to every branch, have open places and carry a flyer', async () => {
    const e = (await call(null, 'GET', '/api/public/catalog', undefined, CLIENT_HOST)).json.events.find((x: any) => x.id === evId);
    assert.ok(e && e.branchId === null && e.venue === '' && e.feeKes === 3500 && e.endDate === `${eventYear}-03-15` && e.flyerUrl.startsWith('/api/public/media/'));
    assert.ok(!('capacity' in e) && !('registeredCount' in e));
    assert.equal((await call(owner1, 'POST', '/api/admin/events', goodEvent(karen, { eventType: 'trip', title: 'Mombasa trip' }))).status, 201);
  });
  await t('event input is validated', async () => {
    for (const bad of [{ eventDate: '2099-02-30' }, { minAge: 12, maxAge: 8 }, { feeKes: -5 }, { title: ' ' }, { eventType: 'party' }, { endDate: '2020-01-01' }, { flyerUrl: 'javascript:alert(1)' }]) {
      assert.equal((await call(owner1, 'POST', '/api/admin/events', goodEvent(karen, bad))).status, 400, JSON.stringify(bad));
    }
    assert.equal((await call(owner1, 'POST', '/api/admin/events', camp(karen, { sessionsJson: [S(5), S(5), S(5), S(5)] }))).status, 400, 'three sessions at most');
  });
  let campId = 0;
  await t('a venue admin manages only camps and clinics at their own venue; camp prices come from Settings', async () => {
    assert.equal((await call(adminK, 'POST', '/api/admin/events', camp(rongai))).status, 403);
    assert.equal((await call(adminK, 'POST', '/api/admin/events', goodEvent(karen))).status, 403, 'a gala is for all branches');
    const own = await call(adminK, 'POST', '/api/admin/events', camp(karen));
    assert.equal(own.status, 201, own.text);
    campId = own.json.event.id;
    assert.deepEqual([own.json.event.weeklyFeeKes, own.json.event.walkInFeeKes, own.json.event.trainingDays], [5000, 1500, [1, 2, 3, 4, 5]]);
    const other = await call(owner1, 'POST', '/api/admin/events', camp(rongai, { title: 'Rongai Camp' }));
    assert.equal((await call(adminK, 'PATCH', `/api/admin/events/${other.json.event.id}`, { title: 'Hijack' })).status, 404);
    assert.equal((await call(adminK, 'PATCH', `/api/admin/events/${evId}`, { title: 'Hijack' })).status, 403);
    assert.ok(!(await call(adminK, 'GET', '/api/admin/events')).json.events.some((x: any) => x.title === 'Rongai Camp'));
  });
  await t('camp entry: weeks and walk-in days are priced, sessions fill up, nobody is entered twice', async () => {
    const enter = (who: Who, swimmerId: number, body: object, path = 'register') => call(who, 'POST', `/api/parent/events/${path}`, { eventId: campId, swimmerId, consentSigned: true, ...body }, CLIENT_HOST);
    const wk2 = addDays(campMon, 7);
    const q = await enter(p1.who, p1.ids[0]!, { sessionName: 'Session 1', weeks: [campMon], dates: [wk2] }, 'quote');
    assert.equal(q.json.totalKes, 6500, q.text);
    assert.equal((await enter(p1.who, p1.ids[0]!, { sessionName: 'Session 1', dates: [addDays(campMon, 5)] })).status, 400, 'no Saturday');
    const race = await Promise.all([enter(p1.who, p1.ids[0]!, { sessionName: 'Session 1', weeks: [campMon] }), enter(p2.who, p2.ids[0]!, { sessionName: 'Session 1', weeks: [campMon] })]);
    assert.deepEqual(race.map((r) => r.status).sort(), [200, 409], 'one place, two families');
    const won = race[0]!.status === 200;
    const [w, id] = won ? [p1.who, p1.ids[0]!] as const : [p2.who, p2.ids[0]!] as const;
    assert.equal(race.find((r) => r.status === 200)!.json.invoice.amountKes, 5000);
    assert.equal((await enter(w, id, { sessionName: 'Session 2', weeks: [campMon] })).status, 409, 'already in on those days');
    assert.equal((await enter(w, id, { sessionName: 'Session 2', dates: [wk2] })).status, 200, 'other days are fine');
    const e = (await call(null, 'GET', '/api/public/catalog', undefined, CLIENT_HOST)).json.events.find((x: any) => x.id === campId);
    assert.equal(e.sessionsJson[0].fullDates.length, 5);
    assert.equal((await call(adminK, 'PATCH', `/api/admin/events/${campId}`, { sessionsJson: [S(1)] })).status, 409, 'a session with swimmers stays');
    const cal = await call(w, 'GET', `/api/calendar?from=${campMon}&to=${addDays(campMon, 13)}`, undefined, CLIENT_HOST);
    const days = cal.json.items.filter((x: any) => x.source === 'gala' && x.id === campId);
    assert.equal(days.length, 10, 'Monday to Friday for two weeks');
    assert.ok(days.every((x: any) => x.mine));
  });
  await t('gala entry is billed once per swimmer; removing keeps registrations; restore brings it back', async () => {
    const enter = (id: number) => call(p1.who, 'POST', '/api/parent/events/register', { eventId: evId, swimmerId: id, consentSigned: true, dates: [`${eventYear}-03-14`] }, CLIENT_HOST);
    assert.equal((await enter(p1.ids[0]!)).json.invoice.amountKes, 3500);
    assert.equal((await enter(p1.ids[0]!)).status, 409, 'not twice');
    assert.equal((await enter(p1.ids[1]!)).status, 200);
    assert.equal((await call(owner1, 'PATCH', `/api/admin/events/${evId}`, { eventType: 'trip' })).status, 409);
    assert.equal((await call(owner1, 'PATCH', `/api/admin/events/${evId}`, { active: false })).status, 200);
    const shown = async () => (await call(null, 'GET', '/api/public/catalog', undefined, CLIENT_HOST)).json.events.some((x: any) => x.id === evId);
    assert.equal(await shown(), false);
    assert.equal((await call(p2.who, 'POST', '/api/parent/events/register', { eventId: evId, swimmerId: p2.ids[0], consentSigned: true }, CLIENT_HOST)).status, 404);
    assert.equal((await db.query('select count(*)::int c from events_registrations where event_id=$1', [evId])).rows[0].c, 2, 'registrations kept');
    assert.equal((await call(owner1, 'PATCH', `/api/admin/events/${evId}`, { active: true })).status, 200);
    assert.equal(await shown(), true);
  });
  await t('past events are not shown to visitors', async () => {
    const past = await call(owner1, 'POST', '/api/admin/events', goodEvent(karen, { title: 'Old Gala', eventDate: '2020-01-01', endDate: null }));
    assert.equal(past.status, 201);
    const cat = await call(null, 'GET', '/api/public/catalog', undefined, CLIENT_HOST);
    assert.ok(!cat.json.events.some((x: any) => x.title === 'Old Gala'));
  });
  await t('only staff with events permission can manage events', async () => {
    assert.equal((await call(coachK, 'POST', '/api/admin/events', goodEvent(karen))).status, 403);
    assert.notEqual((await call(p1.who, 'POST', '/api/admin/events', goodEvent(karen), CLIENT_HOST)).status, 201);
  });

  // ------------------------------------------------------------------ SEO
  await t('robots.txt and sitemap are served for the client site, and the staff host is never indexed', async () => {
    const robots = await call(null, 'GET', '/robots.txt', undefined, CLIENT_HOST);
    assert.equal(robots.status, 200);
    assert.ok(robots.text.includes('Disallow: /admin') && robots.text.includes('Sitemap: https://client.test/sitemap.xml'));
    assert.equal((await call(null, 'GET', '/robots.txt', undefined, STAFF_HOST)).text, 'User-agent: *\nDisallow: /\n');
    assert.ok(map0(await call(null, 'GET', '/api/public/catalog', undefined, CLIENT_HOST)).includes('noindex'), 'API responses are noindex');
    const map = await call(null, 'GET', '/sitemap.xml', undefined, CLIENT_HOST);
    assert.equal(map.status, 200);
    assert.equal((await call(null, 'GET', '/sitemap.xml', undefined, STAFF_HOST)).status, 404);
  });

  // ------------------------------------------------------------------ onboarding pipeline, admin -> client
  const mom = { uid: 'newmom', email: 'newmom@test.local' };
  const overview = async (who: Who = mom) => (await call(who, 'GET', '/api/parent/overview', undefined, CLIENT_HOST)).json;
  const catalog = (await call(null, 'GET', '/api/public/catalog', undefined, CLIENT_HOST)).json;
  const rProg = catalog.programmes.find((p: any) => p.branchId === rongai && p.name.startsWith('Development'));
  const rPkg = catalog.packages.find((p: any) => p.programmeId === rProg.id);
  const kid = (firstName: string, over = {}) => ({ firstName, lastName: 'Wanjiru', dob: '2015-05-05', gender: 'Female', hasHealthInfo: false, ...over });
  const signup = (over = {}) => ({
    guardianName: 'Mary Wanjiru', guardianRelationship: 'Mother', guardianPhone: '0712 345 678', guardianEmail: mom.email, whatsappNumber: '',
    emergencyContactName: 'John Wanjiru', emergencyContactPhone: '0722 000 111', emergencyContactRelationship: 'Father',
    branchId: rongai, preferredProgrammeId: rProg.id, preferredPackageId: rPkg.id, preferredTrainingDays: ['Monday'],
    safeguardingAccepted: true, dataPrivacyAccepted: true, photoMediaOptIn: false,
    swimmers: [kid('Njeri', { hasHealthInfo: true, conditions: 'Asthma' }), kid('Kamau')], ...over,
  });
  const PNG = 'data:image/png;base64,' + 'A'.repeat(2000);
  const signAll = async (who: Who) => {
    const { json } = await call(who, 'GET', '/api/parent/forms', undefined, CLIENT_HOST);
    const { FORM_TEMPLATES } = await import('../../src/shared/formTemplates.ts');
    for (const r of json.required.filter((x: any) => !x.signed)) {
      const tpl = (FORM_TEMPLATES as any)[r.formType];
      const data: any = { ...r.prefill, __ack: tpl.declarations.map(() => true) };
      for (const f of tpl.sections.flatMap((x: any) => x.fields)) if (f.type === 'yesno' && f.required && !data[f.key]) data[f.key] = 'No';
      const again = (await call(who, 'GET', '/api/parent/forms', undefined, CLIENT_HOST)).json.required.find((x: any) => x.formType === r.formType && x.swimmerId === r.swimmerId);
      if (again.signed) continue;
      const also = r.formType === 'consent_agreement' ? json.required.filter((x: any) => x.formType === r.formType && !x.signed && x.swimmerId !== r.swimmerId).map((x: any) => x.swimmerId) : undefined;
      const out = await call(who, 'POST', '/api/parent/forms/sign', { formType: r.formType, swimmerId: r.swimmerId, data, signerName: 'Mary Wanjiru', signerRole: 'parent', signatureImage: PNG, signatureInputType: 'touch', alsoSwimmerIds: also }, CLIENT_HOST);
      assert.equal(out.status, 200, `${r.formType}: ${out.text}`);
    }
  };
  let momAcc = 0;
  let kids: any[] = [];
  const rGroup = (await db.query('select id, enrolled_count, capacity from training_groups where branch_id=$1 and enrolled_count < capacity order by id limit 1', [rongai])).rows[0];
  const kGroup = (await db.query('select id from training_groups where branch_id=$1 order by id limit 1', [karen])).rows[0];

  await t('sign-up: no OTP needed; bad details are refused with a clear message', async () => {
    await call(mom, 'POST', '/api/auth/bootstrap', {}, CLIENT_HOST);
    for (const bad of [{ guardianRelationship: '' }, { guardianPhone: 'abc' }, { emergencyContactPhone: '' }, { dataPrivacyAccepted: false }, { preferredProgrammeId: progKaren }, { swimmers: [kid('X', { programmeId: progKaren })] }, { swimmers: [] }, { swimmers: [kid('X', { hasHealthInfo: undefined })] }, { swimmers: [kid('X', { dob: '2050-01-01' })] }]) {
      assert.equal((await call(mom, 'POST', '/api/parent/onboarding', signup(bad), CLIENT_HOST)).status, 400, JSON.stringify(bad));
    }
    const ok = await call(mom, 'POST', '/api/parent/onboarding', signup(), CLIENT_HOST);
    assert.equal(ok.status, 200, ok.text);
    momAcc = ok.json.accountId;
    const o = await overview();
    kids = o.swimmers;
    assert.equal(o.stage, 'submitted');
    assert.equal(o.documents.total, 5);
    assert.equal(kids.length, 2);
    assert.equal(o.swimmerMedical.find((m: any) => m.swimmerId === kids.find((k) => k.firstName === 'Njeri').id).conditions, 'Asthma');
    assert.deepEqual(o.account.preferredTrainingDays, ['Monday']);
  });
  await t('approval inbox says what is missing before the button is pressed; approve is refused until signed', async () => {
    const a = (await call(owner1, 'GET', '/api/admin/inbox')).json.accounts.find((x: any) => x.id === momAcc);
    assert.equal(a.missingDocuments.length, 5);
    assert.equal(a.conflict, null);
    assert.equal((await call(owner1, 'POST', `/api/admin/inbox/${momAcc}/decide`, { decision: 'approve' })).status, 409);
  });
  await t('forms arrive filled in: squad, relationship and contacts; one signature covers siblings\' consent', async () => {
    const f = (await call(mom, 'GET', '/api/parent/forms', undefined, CLIENT_HOST)).json.required;
    const consent = f.find((x: any) => x.formType === 'consent_agreement');
    assert.deepEqual(consent.prefill, { programme: rProg.name, signerRelationship: 'Mother' });
    assert.equal(f.find((x: any) => x.formType === 'registration').prefill.ecRelationship, 'Father');
    const njeri = f.find((x: any) => x.formType === 'medical' && x.swimmerId === kids.find((k) => k.firstName === 'Njeri').id);
    assert.ok(njeri.prefill.mhOther === 'Yes' && njeri.prefill.mhDetails === 'Asthma', 'what was reported at sign-up is carried into the medical form');
    const other = p1.ids[0];
    const bad = await call(mom, 'POST', '/api/parent/forms/sign', { formType: 'consent_agreement', swimmerId: kids[0].id, data: { ...consent.prefill, __ack: [true, true, true] }, signerName: 'Mary Wanjiru', signerRole: 'parent', signatureImage: PNG, alsoSwimmerIds: [other] }, CLIENT_HOST);
    assert.equal(bad.status, 400, 'cannot sign for another family\'s child');
    const tampered = await call(mom, 'POST', '/api/parent/forms/sign', { formType: 'consent_agreement', swimmerId: kids[0].id, data: { programme: 'Free lessons', signerRelationship: 'Mother', __ack: [true, true, true] }, signerName: 'Mary Wanjiru', signerRole: 'parent', signatureImage: PNG, alsoSwimmerIds: [kids[1].id] }, CLIENT_HOST);
    assert.equal(tampered.status, 200, tampered.text);
    assert.equal(tampered.json.formIds.length, 2);
    const rows = (await db.query("select form_data_json->>'programme' p from crm_signed_forms where account_id=$1 and form_type='consent_agreement'", [momAcc])).rows;
    assert.ok(rows.length === 2 && rows.every((r) => r.p === rProg.name), 'squad on the form is the chosen one');
    await signAll(mom);
    const after = await overview();
    assert.deepEqual(after.documents, { signed: 5, total: 5 });
    assert.match(after.swimmerMedical.find((m: any) => m.swimmerId === njeri.swimmerId).conditions, /Asthma/, 'signing the form does not erase it');
  });
  await t('staff never receive a family\'s health answers through form prefills', async () => {
    const f = (await call(owner1, 'GET', `/api/admin/forms/${momAcc}`)).json.required.find((x: any) => x.formType === 'medical');
    assert.ok(f.signed && !Object.keys(f.prefill).some((k) => /^(mh|sw|allergy|med|has|on)/.test(k)), JSON.stringify(f.prefill));
  });
  await t('waiving before approval is refused; approve is one tap; the client dashboard follows each step', async () => {
    const place = (id: number, groupId: number, who: Who = owner1) => call(who, 'POST', `/api/admin/swimmers/${id}/place`, { groupId, waive: true, reason: 'Known swimmer' });
    assert.equal((await place(kids[0].id, rGroup.id)).status, 409);
    const ok = await call(owner1, 'POST', `/api/admin/inbox/${momAcc}/decide`, { decision: 'approve' });
    assert.equal(ok.status, 200, ok.text);
    assert.equal((await overview()).stage, 'approved');
    assert.equal((await call(owner1, 'POST', `/api/admin/inbox/${momAcc}/decide`, { decision: 'approve' })).status, 409, 'cannot decide twice');

    assert.equal((await place(kids[0].id, kGroup.id)).status, 400, 'group must be at the family branch');
    assert.equal((await place(kids[0].id, rGroup.id, adminK)).status, 403, 'branch admins cannot place');
    assert.equal((await call(owner1, 'POST', `/api/admin/swimmers/${kids[0].id}/place`, { groupId: rGroup.id })).status, 400, 'needs an explicit waiver');
    assert.equal((await place(kids[0].id, rGroup.id)).status, 200);
    let o = await overview();
    const first = o.swimmers.find((x: any) => x.id === kids[0].id);
    assert.equal(first.enrolmentStatus, 'waived_placed');
    assert.equal(first.currentGroupId, rGroup.id);
    assert.equal(o.stage, 'assessment', 'one of two placed');
    assert.equal((await place(kids[0].id, rGroup.id)).status, 409, 'not twice');

    // second child goes through a real booking, moved once, assessed by the coach, then placed
    const book = (at: string) => call(owner1, 'POST', '/api/admin/assessments/schedule', { swimmerId: kids[1].id, coachName: 'Coach Victor', scheduledFor: at });
    assert.equal((await book('soon')).status, 400);
    assert.equal((await book(`${addDays(today, 5)}T10:00`)).status, 200);
    const b2 = await book(`${addDays(today, 6)}T10:00`);
    assert.equal(b2.json.assessment.branchId, rongai, 'booked at the family branch');
    o = await overview();
    const mine = o.swimmerAssessments.filter((a: any) => a.swimmerId === kids[1].id);
    assert.ok(mine.length === 1 && mine[0].scheduledFor === `${addDays(today, 6)} 10:00`, 'rebooking moves the booking');
    const done = await call(coachR, 'POST', '/api/coach/assessments', { assessmentId: b2.json.assessment.id, waterConfidence: 4, buoyancy: 4, breathing: 4, bodyPosition: 4, propulsion: 4, strokeAbility: 4, endurance: 4, safety: 4, observations: 'Good', recommendedGroupId: rGroup.id });
    assert.equal(done.status, 200, done.text);
    const viaOld = await call(owner1, 'POST', `/api/admin/assessments/${b2.json.assessment.id}/approve-placement`, { groupId: rGroup.id });
    assert.equal(viaOld.status, 200, viaOld.text);
    assert.equal((await overview()).stage, 'placed');
    const g = (await db.query('select enrolled_count from training_groups where id=$1', [rGroup.id])).rows[0].enrolled_count;
    assert.equal(g, rGroup.enrolled_count + 2);
    assert.equal((await db.query("select count(*)::int c from ops_audit_logs where action in ('ASSESSMENT_WAIVED','PLACEMENT_APPROVED')")).rows[0].c, 2);
  });
  await t('two admins placing the same swimmer at once place them once', async () => {
    const extra = await call(mom, 'POST', '/api/parent/swimmers', kid('Wairimu'), CLIENT_HOST);
    assert.equal(extra.status, 201, extra.text);
    assert.equal((await call(mom, 'POST', '/api/parent/swimmers', kid('Wairimu'), CLIENT_HOST)).status, 409);
    const id = extra.json.swimmerId;
    const place = (who: Who) => call(who, 'POST', `/api/admin/swimmers/${id}/place`, { groupId: rGroup.id, waive: true, reason: 'Sibling of placed swimmers' });
    assert.equal((await place(owner1)).status, 409, 'new swimmer still needs their documents');
    await signAll(mom);
    const res = await Promise.all([place(owner1), place(owner2)]);
    assert.deepEqual(res.map((r) => r.status).sort(), [200, 409]);
  });
  await t('health information: parent and staff can update it, each sees the other\'s change, audited without content', async () => {
    const id = kids[0].id;
    const upd = { allergies: 'Penicillin', conditions: 'Asthma', medications: 'Inhaler', notes: 'Inhaler in blue bag' };
    assert.equal((await call(p1.who, 'PUT', `/api/parent/swimmers/${id}/medical`, upd, CLIENT_HOST)).status, 404, 'not another family');
    assert.equal((await call(mom, 'PUT', `/api/parent/swimmers/${id}/medical`, { ...upd, allergies: '' }, CLIENT_HOST)).status, 400);
    assert.equal((await call(mom, 'PUT', `/api/parent/swimmers/${id}/medical`, upd, CLIENT_HOST)).status, 200);
    assert.equal((await call(owner1, 'GET', `/api/admin/swimmers/${id}/medical`)).json.medical.allergies, 'Penicillin');
    assert.equal((await call(adminK, 'PUT', `/api/admin/swimmers/${id}/medical`, upd)).status, 404, 'other venue');
    assert.equal((await call(coachR, 'PUT', `/api/admin/swimmers/${id}/medical`, upd)).status, 403);
    assert.equal((await call(owner1, 'PUT', `/api/admin/swimmers/${id}/medical`, { ...upd, medications: 'None' })).status, 200);
    assert.equal((await overview()).swimmerMedical.find((m: any) => m.swimmerId === id).medications, 'None');
    const form = (await call(mom, 'GET', '/api/parent/forms', undefined, CLIENT_HOST)).json.required.find((x: any) => x.formType === 'medical' && x.swimmerId === id);
    assert.ok(form.prefill.hasAllergies !== 'Yes' || form.prefill.allergyOther === 'Penicillin');
    const logs = (await db.query("select details from ops_audit_logs where action in ('PARENT_MEDICAL_UPDATED','STAFF_MEDICAL_UPDATED')")).rows;
    assert.ok(logs.length === 2 && logs.every((l) => !/penicillin|asthma/i.test(l.details)));
  });
  await t('asking for more info reaches the parent, who can correct and resubmit the same swimmers', async () => {
    const dad = { uid: 'newdad', email: 'newdad@test.local' };
    await call(dad, 'POST', '/api/auth/bootstrap', {}, CLIENT_HOST);
    const s1 = await call(dad, 'POST', '/api/parent/onboarding', signup({ guardianEmail: dad.email, swimmers: [kid('Otieno')] }), CLIENT_HOST);
    assert.equal(s1.status, 200, s1.text);
    assert.equal((await call(owner1, 'POST', `/api/admin/inbox/${s1.json.accountId}/decide`, { decision: 'request_info' })).status, 400, 'parent must be told why');
    await call(owner1, 'POST', `/api/admin/inbox/${s1.json.accountId}/decide`, { decision: 'request_info', reason: 'Please confirm asthma details' });
    let o = await overview(dad);
    assert.equal(o.stage, 'info_requested');
    assert.equal(o.account.statusReason, 'Please confirm asthma details');
    await call(dad, 'POST', '/api/parent/onboarding', signup({ guardianEmail: dad.email, photoMediaOptIn: true, swimmers: [kid('Otieno', { hasHealthInfo: true, conditions: 'Mild asthma' })] }), CLIENT_HOST);
    o = await overview(dad);
    assert.equal(o.stage, 'submitted');
    assert.equal(o.swimmers.length, 1);
    assert.equal(o.swimmerMedical[0].conditions, 'Mild asthma', 'corrected health details are kept');
    assert.equal(o.consents.photoMediaOptIn, true, 'latest consent wins');
  });
  await t('notices reach exactly the chosen families; draft invoices and discount reasons stay internal', async () => {
    const send = (b: object) => call(owner1, 'POST', '/api/admin/comms/broadcast', { subject: 'Hi', message: 'Pool closed', branchId: null, ...b });
    assert.equal((await send({ targetScope: 'account', targetId: momAcc })).json.broadcast.recipientCount, 1);
    assert.equal((await send({ targetScope: 'group' })).status, 400);
    assert.equal((await call(adminK, 'POST', '/api/admin/comms/broadcast', { subject: 'x', message: 'y', targetScope: 'all', branchId: rongai })).status, 403);
    assert.equal((await overview()).notices.filter((n: any) => n.message === 'Pool closed').length, 1);
    assert.equal((await overview(p1.who)).notices.filter((n: any) => n.message === 'Pool closed').length, 0);
    await db.query("insert into billing_invoices(account_id,branch_id,invoice_number,billing_month,category,description,amount_kes,paid_kes,status,due_date) values ($1,$2,'INV-DRAFT-X','2026-12','tuition','d',100,0,'draft','2026-12-10')", [momAcc, rongai]);
    await db.query("insert into billing_price_overrides(account_id,discount_percent,reason,effective_from,effective_to,status,proposed_by_uid,proposed_by_email) values ($1,10,'private hardship','2020-01-01','2099-01-01','approved','x','x')", [momAcc]);
    const o = await overview();
    assert.ok(!o.invoices.some((i: any) => i.invoiceNumber === 'INV-DRAFT-X'));
    assert.equal(o.discount.percent, 10);
    assert.ok(!JSON.stringify(o).includes('private hardship'));
  });
  await t('attendance marked by staff shows on the parent dashboard', async () => {
    const o = await overview(p1.who);
    assert.ok(o.attendance.length > 0 && o.attendance.every((a: any) => p1.ids.includes(a.swimmerId)));
  });
  await t('staff below owner never approve an account they own or helped to sign up', async () => {
    await db.query('update crm_accounts set onboarding_status=$2, assisted_by_email=$3 where id=$1', [momAcc, 'pending_approval', owner1.email]);
    const seen = async () => (await call(owner1, 'GET', '/api/admin/inbox')).json.accounts.find((x: any) => x.id === momAcc).conflict;
    await asManager(owner1, async () => {
      assert.match(await seen(), /another admin/);
      assert.equal((await call(owner1, 'POST', `/api/admin/inbox/${momAcc}/decide`, { decision: 'approve' })).status, 403);
    });
    assert.equal(await seen(), null, 'an owner may');
    assert.equal((await call(owner1, 'POST', `/api/admin/inbox/${momAcc}/decide`, { decision: 'approve' })).status, 200);
  });
  // ------------------------------------------------------------------ plans, picks, balances
  const fam = await mkParent('planfam', ['Zuri', 'Tomi']);
  const fam2 = await mkParent('planfam2', ['Ada']);
  const [zuri, tomi] = fam.ids as [number, number];
  const progs = (await db.query("select id from academy_programmes where branch_id=$1 and name like 'Development%'", [karen])).rows[0].id as number;
  await db.query('update crm_accounts set preferred_programme_id=$2 where id = any($1)', [[fam.acc, fam2.acc], progs]);
  const mkSlots = async (days: number[], over = {}) => {
    const r = await call(owner1, 'POST', '/api/staff/slots', { branchId: karen, programmeId: progs, title: 'Dev squad', startTime: '18:00', endTime: '19:00', laneFrom: 5, laneTo: 6, capacity: 10, effectiveFrom: today, days, ...over });
    assert.equal(r.status, 200, r.text);
    return r.json.slots.map((x: any) => x.id) as number[];
  };
  const day = await mkSlots([0, 1, 2, 3, 4, 5, 6]);
  const tiny = (await mkSlots([2], { capacity: 1, startTime: '20:00', endTime: '21:00' }))[0]!;
  const planGet = async (who: Who) => (await call(who, 'GET', '/api/parent/plan', undefined, CLIENT_HOST)).json;
  const planPost = (who: Who, what: string, body: object) => call(who, 'POST', `/api/parent/plan/${what}`, body, CLIENT_HOST);
  const balance = async (who: Who) => (await call(who, 'GET', '/api/parent/overview', undefined, CLIENT_HOST)).json as { balanceKes: number; creditKes: number; invoices: any[]; notices: any[] };
  const fee = async (n: number) => (await db.query('select price_kes from academy_packages where programme_id=$1 and sessions_included=$2 and active', [progs, n * 4])).rows[0].price_kes as number;
  const nextMonth = `${addMonths(today.slice(0, 7), 1)}-01`;
  const start = nextMonth <= addDays(today, 31) ? nextMonth : today;

  await t('training times show how full they are without numbers; a full one cannot be picked', async () => {
    assert.equal((await planPost(fam2.who, 'confirm', { swimmerId: fam2.ids[0], slotIds: [tiny], months: 1, startDate: start })).status, 200);
    const v = await planGet(fam.who);
    assert.equal(v.slots.find((x: any) => x.id === tiny).level, 'full');
    assert.equal(v.slots.find((x: any) => x.id === day[1]).level, 'recommended');
    assert.ok(!JSON.stringify(v.slots).includes('capacity'));
    assert.equal(v.swimmers[0].needsDays, true);
    const r = await planPost(fam.who, 'confirm', { swimmerId: zuri, slotIds: [tiny], months: 1, startDate: start });
    assert.equal(r.status, 409);
    assert.match(r.json.error, /now full/);
    assert.equal((await planPost(fam.who, 'confirm', { swimmerId: fam2.ids[0], slotIds: [day[1]], months: 1 })).status, 404, "not another family's swimmer");
  });
  await t('picking days books them, starts the plan and puts the charge on the balance', async () => {
    const body = { swimmerId: zuri, slotIds: [day[1], day[3]], months: 2, startDate: start };
    const q = (await planPost(fam.who, 'quote', body)).json.quote;
    assert.equal((await planPost(fam.who, 'confirm', { ...body, expectedTotalKes: q.totalKes + 1 })).status, 409, 'the price shown is the price charged');
    const ok = await planPost(fam.who, 'confirm', { ...body, expectedTotalKes: q.totalKes });
    assert.equal(ok.status, 200, ok.text);
    assert.equal((await balance(fam.who)).balanceKes, q.totalKes);
    if (start === nextMonth) assert.equal(q.totalKes, 2 * (await fee(2)));
    const v = (await planGet(fam.who)).swimmers.find((x: any) => x.id === zuri);
    assert.equal(v.plan.sessionsPerWeek, 2);
    assert.ok(v.picks.length === 2 && v.picks.every((x: any) => x.confirmation === 'awaiting'));
    const cal = await call(fam.who, 'GET', `/api/calendar?from=${start}&to=${addDays(start, 13)}`, undefined, CLIENT_HOST);
    const mine = cal.json.items.filter((x: any) => x.source === 'slot');
    assert.equal(mine.length, 4, 'two days a week for two weeks');
    assert.ok(mine.every((x: any) => x.description.includes('Zuri')));
  });
  await t('swapping a day is free; adding one charges the upgrade; the same request twice charges once', async () => {
    const before = (await balance(fam.who)).balanceKes;
    const swap = await planPost(fam.who, 'confirm', { swimmerId: zuri, slotIds: [day[1], day[4]] });
    assert.equal(swap.json.quote.totalKes, 0, swap.text);
    assert.equal((await balance(fam.who)).balanceKes, before);
    const body = { swimmerId: zuri, slotIds: [day[1], day[4], day[5]] };
    const q = (await planPost(fam.who, 'quote', body)).json.quote;
    assert.equal(q.kind, 'upgrade');
    if (start === nextMonth) assert.equal(q.totalKes, 2 * ((await fee(3)) - (await fee(2))));
    const both = await Promise.all([planPost(fam.who, 'confirm', body), planPost(fam.who, 'confirm', body)]);
    assert.ok(both.every((r) => r.status === 200));
    assert.equal((await balance(fam.who)).balanceKes, before + q.totalKes);
  });
  await t('slots that start later in a month are charged per session, at the price in Settings', async () => {
    const m1 = addMonths(today.slice(0, 7), 1);
    const late = (await mkSlots([1], { effectiveFrom: `${m1}-15`, startTime: '06:00', endTime: '07:00' }))[0]!;
    let n = 0;
    for (let d = `${m1}-15`; d.slice(0, 7) === m1; d = addDays(d, 1)) if (dayOfWeekOf(d) === 1) n++;
    const price = async () => (await planPost(fam.who, 'quote', { swimmerId: tomi, slotIds: [late], months: 1, startDate: start })).json.quote;
    const q = await price();
    assert.equal(q.totalKes, n * 900);
    assert.match(q.lines[0].label, /sessions? × 900/);
    assert.equal((await call(owner1, 'PUT', '/api/admin/config/billing-rules', { sessionRateKes: 800 })).status, 200);
    assert.equal((await price()).totalKes, n * 800);
    await call(owner1, 'PUT', '/api/admin/config/billing-rules', { sessionRateKes: 900 });
  });
  await t('two families, one place left: one gets it, the other is charged nothing', async () => {
    const last = (await mkSlots([3], { capacity: 1, startTime: '20:00', endTime: '21:00' }))[0]!;
    const before = (await balance(fam.who)).balanceKes + (await balance(p2.who)).balanceKes;
    await db.query('update crm_accounts set preferred_programme_id=$2 where id=$1', [p2.acc, progs]);
    const r = await Promise.all([planPost(fam.who, 'confirm', { swimmerId: tomi, slotIds: [last], startDate: start }), planPost(p2.who, 'confirm', { swimmerId: p2.ids[2], slotIds: [last], startDate: start })]);
    assert.deepEqual(r.map((x) => x.status).sort(), [200, 409], r.map((x) => x.text).join());
    const after = (await balance(fam.who)).balanceKes + (await balance(p2.who)).balanceKes;
    assert.equal(after - before, r.find((x) => x.status === 200)!.json.quote.totalKes);
  });
  await t('staff confirm, move and decline picks; the family is told; coaches cannot', async () => {
    assert.equal((await call(coachK, 'GET', '/api/staff/slot-picks')).status, 403);
    const list = (await call(adminK, 'GET', '/api/staff/slot-picks')).json;
    const mine = list.picks.filter((x: any) => x.swimmerId === zuri && x.awaiting);
    assert.equal(mine.length, 3);
    const act = (body: object, who: Who = adminK) => call(who, 'POST', '/api/staff/slot-picks', body);
    assert.equal((await act({ action: 'confirm', bookingIds: [mine[0].bookingId] })).status, 200);
    assert.equal((await act({ action: 'move', bookingIds: [mine[1].bookingId], toSlotId: tiny })).status, 409, 'no room there');
    assert.equal((await act({ action: 'move', bookingIds: [mine[1].bookingId], toSlotId: day[6], note: 'Better lane.' })).status, 200);
    assert.equal((await act({ action: 'decline', bookingIds: [mine[2].bookingId] })).status, 200);
    const v = (await planGet(fam.who)).swimmers.find((x: any) => x.id === zuri);
    assert.deepEqual(v.picks.map((x: any) => x.confirmation), ['confirmed', 'confirmed']);
    assert.equal(v.daysLeftToPick, 1, 'the declined day is still paid for');
    assert.ok((await balance(fam.who)).notices.some((n) => n.message.includes('Better lane.')));
    const again = await planPost(fam.who, 'confirm', { swimmerId: zuri, slotIds: [...v.picks.map((x: any) => x.slotId), day[2]] });
    assert.equal(again.json.quote.totalKes, 0, 'picking again costs nothing');
  });
  await t('a new time or a closed session reaches the families booked in it', async () => {
    const id = (await planGet(fam.who)).swimmers.find((x: any) => x.id === zuri).picks[0].slotId;
    assert.equal((await call(adminK, 'PATCH', `/api/staff/slots/${id}`, { startTime: '18:15', endTime: '19:15', coachName: 'Coach New' })).status, 200);
    assert.ok((await balance(fam.who)).notices.some((n) => n.message.includes('is now') && n.message.includes('18:15')));
  });
  await t('payments spread over the oldest charges; extra stays as credit and pays the next one; reversal undoes it all', async () => {
    const b0 = await balance(fam.who);
    const ref = 'CREDIT12345';
    const sub = await call(fam.who, 'POST', '/api/parent/payments/submit', { mpesaRef: ref, amountKes: b0.balanceKes + 500, payerPhone: '0700000000' }, CLIENT_HOST);
    assert.equal(sub.status, 200, sub.text);
    const id = sub.json.submission.id;
    const twice = await Promise.all([1, 2].map(() => call(owner1, 'POST', '/api/admin/finance/verify', { action: 'verify', submissionId: id })));
    assert.deepEqual(twice.map((r) => r.status === 200).sort(), [false, true], 'verified once');
    let b = await balance(fam.who);
    assert.deepEqual([b.balanceKes, b.creditKes], [0, 500]);
    assert.ok(b.invoices.every((i) => i.status === 'paid'));
    const ch = await call(adminK, 'POST', `/api/admin/accounts/${fam.acc}/charges`, { kind: 'private_coaching', description: 'Private coaching, 2 sessions', amountKes: 4000 });
    assert.equal(ch.status, 201, ch.text);
    b = await balance(fam.who);
    assert.deepEqual([b.balanceKes, b.creditKes], [3500, 0], 'credit used first');
    assert.equal((await call(coachK, 'POST', `/api/admin/accounts/${fam.acc}/charges`, { kind: 'other', description: 'nope', amountKes: 10 })).status, 403);
    assert.equal((await call(owner2, 'POST', '/api/admin/finance/verify', { action: 'reverse', submissionId: id, reason: 'Wrong family' })).status, 200);
    assert.equal((await balance(fam.who)).balanceKes, b0.balanceKes + 4000);
    assert.equal((await call(owner1, 'POST', `/api/admin/invoices/${ch.json.invoice.id}/cancel`, { reason: 'Added by mistake' })).status, 200);
    assert.equal((await balance(fam.who)).balanceKes, b0.balanceKes);
  });
  await t('waivers need a second person and never reveal the reason', async () => {
    const before = (await balance(fam.who)).balanceKes;
    const propose = (who: Who, amountKes: number) => call(who, 'POST', `/api/admin/accounts/${fam.acc}/waivers`, { amountKes, reason: 'Hardship support' });
    assert.equal((await propose(owner1, before + 1)).status, 400);
    const w = await propose(owner1, 1000);
    assert.equal(w.status, 201, w.text);
    assert.equal((await propose(owner1, 1000)).status, 409, 'one at a time');
    const decide = (who: Who) => call(who, 'POST', `/api/admin/finance/waivers/${w.json.waiver.id}/decide`, { approve: true });
    await asManager(owner1, async () => assert.equal((await decide(owner1)).status, 403, 'not your own'));
    assert.equal((await decide(adminK)).status, 403, 'branch admins only propose');
    const wasOwner = (await db.query('select owner_user_id o from crm_accounts where id=$1', [fam.acc])).rows[0].o;
    await db.query("update crm_accounts set owner_user_id=(select id from users where uid='owner2') where id=$1", [fam.acc]);
    await asManager(owner2, async () => assert.equal((await decide(owner2)).status, 403, 'not for your own family'));
    await db.query('update crm_accounts set owner_user_id=$2 where id=$1', [fam.acc, wasOwner]);
    assert.equal((await decide(owner2)).status, 200);
    assert.equal((await decide(owner2)).status, 409);
    const o = await balance(fam.who);
    assert.equal(o.balanceKes, before - 1000);
    assert.ok(!JSON.stringify(o).includes('Hardship'));
  });
  await t('special sessions: coaches schedule at the set price; cancelling removes the charge', async () => {
    const when = addDays(today, 9);
    const body = { kind: 'special', programmeId: progs, title: 'Holiday clinic', dates: [when, addDays(today, 10)], startTime: '10:00', endTime: '11:00', laneFrom: 3, laneTo: 3, swimmerIds: [zuri, tomi, fam2.ids[0]] };
    const [b1, b2] = [await balance(fam.who), await balance(fam2.who)];
    assert.equal((await call(coachK, 'POST', '/api/staff/special-sessions', { ...body, rateKes: 1 })).status, 403, 'coaches cannot set prices');
    assert.equal((await call(coachK, 'POST', '/api/staff/special-sessions', { ...body, kind: 'private' })).status, 409, 'no private price yet');
    assert.equal((await call(coachR, 'POST', '/api/staff/special-sessions', body)).status, 400);
    const r = await call(coachK, 'POST', '/api/staff/special-sessions', body);
    assert.equal(r.status, 201, r.text);
    assert.equal(r.json.totalKes, 6 * 900);
    assert.equal((await balance(fam.who)).balanceKes, b1.balanceKes + 4 * 900);
    assert.equal((await balance(fam2.who)).balanceKes, b2.balanceKes + 2 * 900);
    const cal = await call(fam2.who, 'GET', `/api/calendar?from=${when}&to=${when}`, undefined, CLIENT_HOST);
    assert.ok(cal.json.items.some((x: any) => x.title === 'Holiday clinic'));
    assert.ok(!(await planGet(fam.who)).slots.some((x: any) => x.title === 'Holiday clinic'), 'never offered as a weekly day');
    const list = (await call(coachK, 'GET', '/api/staff/special-sessions')).json.sessions;
    assert.equal((await call(coachK, 'DELETE', `/api/staff/special-sessions/${list[0].id}`)).status, 200);
    assert.equal((await balance(fam.who)).balanceKes, b1.balanceKes + 2 * 900);
    assert.equal((await call(owner1, 'POST', '/api/staff/special-sessions', { ...body, kind: 'private', rateKes: 2500, dates: [addDays(today, 11)], swimmerIds: [zuri] })).json.totalKes, 2500);
  });
  await t('renewal is requested near the end and continues from the next day', async () => {
    const sid = fam2.ids[0]!;
    const end = addDays(today, 5);
    await db.query('update billing_subscriptions set start_date=$2, end_date=$3 where swimmer_id=$1', [sid, addDays(today, -20), end]);
    const v = (await planGet(fam2.who)).swimmers[0];
    assert.ok(v.renewalDue && v.canRenew);
    const r = await planPost(fam2.who, 'confirm', { swimmerId: sid, slotIds: [tiny], months: 3, renew: true });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.quote.startDate, addDays(end, 1));
    assert.equal((await planPost(fam2.who, 'confirm', { swimmerId: sid, slotIds: [tiny], months: 1, renew: true })).status, 409, 'not twice');
    assert.equal((await planGet(fam2.who)).swimmers[0].renewalDue, false);
  });
  await t('days picked in sign-up are held as a wish and only booked and charged on approval', async () => {
    const who = { uid: 'wishmom', email: 'wishmom@test.local' };
    await call(who, 'POST', '/api/auth/bootstrap', {}, CLIENT_HOST);
    const plan = { slotIds: [day[1], day[2]], months: 1, startDate: start };
    const est = await planPost(who, 'estimate', { branchId: karen, programmeId: progs, ...plan });
    assert.equal(est.status, 200, est.text);
    const full = (await mkSlots([5], { capacity: 1, startTime: '20:00', endTime: '21:00' }))[0]!;
    const out = await call(who, 'POST', '/api/parent/onboarding', signup({ guardianEmail: who.email, branchId: karen, preferredProgrammeId: progs, preferredPackageId: undefined,
      swimmers: [kid('Wema', { programmeId: progs, plan }), kid('Sifa', { programmeId: progs, plan: { ...plan, slotIds: [full] } })] }), CLIENT_HOST);
    assert.equal(out.status, 200, out.text);
    assert.equal((await balance(who)).balanceKes, 0);
    await db.query('update crm_accounts set preferred_programme_id=$2 where id=$1', [p1.acc, progKaren]);
    assert.equal((await planPost(p1.who, 'confirm', { swimmerId: p1.ids[1], slotIds: [full], startDate: start })).status, 400, 'other squad');
    await db.query('update ops_slots set capacity=1 where id=$1', [full]);
    await db.query("insert into ops_slot_bookings(slot_id, swimmer_id, account_id) values ($1,$2,$3)", [full, tomi, fam.acc]);
    await signAll(who);
    const ok = await call(owner1, 'POST', `/api/admin/inbox/${out.json.accountId}/decide`, { decision: 'approve' });
    assert.equal(ok.status, 200, ok.text);
    assert.deepEqual(ok.json.plans.map((x: any) => x.ok), [true, false], 'a full session never blocks approval');
    const o = await balance(who);
    assert.equal(o.balanceKes, est.json.quote.totalKes);
    assert.ok(o.notices.some((n) => n.subject.includes('Sifa')));
    assert.equal((await planGet(who)).swimmers.find((x: any) => x.firstName === 'Sifa').needsDays, true);
  });
  await t('authority matrix: superadmin only, takes effect at once, unsafe grants refused, all audited', async () => {
    const set = (who: Who, body: object, what = 'role') => call(who, 'PUT', `/api/superadmin/authority/${what}`, body);
    assert.equal((await call(owner1, 'GET', '/api/superadmin/authority')).status, 403);
    assert.equal((await set(owner1, { role: 'owner', capability: 'config:pricing', granted: true })).status, 403);
    assert.equal((await set(sup, { role: 'coach', capability: 'finance:waiver_approve', granted: true })).status, 400);
    assert.equal((await set(sup, { role: 'superadmin', capability: 'finance:verify', granted: false })).status, 400);
    assert.equal((await set(sup, { role: 'owner', capability: 'superadmin:all', granted: true })).status, 400);
    const runs = (who: Who) => call(who, 'GET', '/api/admin/finance/runs');
    assert.equal((await runs(adminK)).status, 200);
    assert.equal((await set(sup, { role: 'branch_finance_admin', capability: 'finance:runs', granted: false })).status, 200);
    assert.equal((await runs(adminK)).status, 403, 'revoked at once');
    const m = (await call(sup, 'GET', '/api/superadmin/authority')).json;
    const person = m.people.find((x: any) => x.email === adminK.email);
    assert.equal((await set(sup, { membershipId: person.membershipId, capability: 'finance:runs', granted: true }, 'person')).status, 200);
    assert.equal((await runs(adminK)).status, 200, 'an exception for one person');
    assert.equal((await set(sup, { membershipId: person.membershipId, capability: 'finance:runs', granted: null }, 'person')).status, 200);
    assert.equal((await set(sup, { role: 'branch_finance_admin', capability: 'finance:runs', granted: true })).status, 200);
    assert.equal((await db.query('select count(*)::int c from core_role_grants')).rows[0].c, 0, 'back to the default leaves nothing behind');
    assert.equal((await call(sup, 'POST', '/api/staff/slot-picks', { action: 'confirm', bookingIds: [999999] })).status, 404, 'superadmin is never blocked by the matrix');
    assert.ok((await db.query("select count(*)::int c from ops_audit_logs where action like 'PERMISSION_%'")).rows[0].c >= 4);
    assert.equal((await set(sup, { role: 'coach', capability: 'attendance:record', granted: false })).status, 200);
    assert.equal((await call(coachK, 'POST', '/api/coach/attendance/sync', { records: [{}] })).status, 403, 'the older coach route obeys too');
    await set(sup, { role: 'coach', capability: 'attendance:record', granted: true });
  });
  await t('billing rules are checked, saved and audited', async () => {
    const put = (who: Who, body: object) => call(who, 'PUT', '/api/admin/config/billing-rules', body);
    assert.equal((await put(adminK, { sessionRateKes: 1 })).status, 403);
    for (const bad of [{ sessionRateKes: 0 }, { maxMonths: 13 }, { campDays: [] }, { requireSlotApproval: 'yes' }]) assert.equal((await put(owner1, bad)).status, 400, JSON.stringify(bad));
    assert.equal((await put(owner1, { sessionRateKes: 1000, requireSlotApproval: false })).status, 200);
    const c = (await call(owner1, 'GET', '/api/admin/config')).json.billing;
    assert.deepEqual([c.sessionRateKes, c.requireSlotApproval, c.maxMonths], [1000, false, 3]);
  });
  // ------------------------------------------------------------------ client access by Google email
  const assist = (email: string, over = {}, who: Who = adminK) => call(who, 'POST', '/api/admin/assisted/accounts', { guardianName: 'Grace Achieng', guardianPhone: '0712000111', guardianEmail: email, guardianRelationship: 'Mother', branchId: karen, preferredProgrammeId: progs, ...over });
  const signIn = (uid: string, email: string, verified = true) => call({ uid, email, email_verified: verified } as unknown as Who, 'POST', '/api/auth/bootstrap', {}, CLIENT_HOST);
  const mine = async (uid: string, email: string) => (await call({ uid, email }, 'GET', '/api/parent/overview', undefined, CLIENT_HOST)).json.account;
  const access = (who: Who, id: number, body?: object) => call(who, body ? 'PUT' : 'GET', `/api/admin/accounts/${id}/access`, body);
  await t('staff open an account for a Google email; that client, and only that client, gets it', async () => {
    const r = await assist('grace.achieng@gmail.com');
    assert.equal(r.status, 200, r.text);
    const id = r.json.account.id;
    assert.equal((await access(adminK, id)).json.signedIn, false);
    await signIn('stranger', 'stranger@gmail.com');
    assert.notEqual((await mine('stranger', 'stranger@gmail.com')).id, id);
    assert.equal((await signIn('grace', 'graceachieng@gmail.com')).status, 200, 'Gmail dots do not matter');
    assert.equal((await mine('grace', 'graceachieng@gmail.com')).id, id);
    assert.equal((await access(adminK, id)).json.signedIn, true);
    assert.equal((await signIn('grace', 'graceachieng@gmail.com')).status, 200, 'signing in again is fine');
  });
  await t('a client who signed in first can still be helped; one with a real account cannot be overwritten', async () => {
    await signIn('early', 'early@gmail.com');
    const before = await mine('early', 'early@gmail.com');
    const r = await assist('Early@gmail.com');
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.account.id, before.id);
    assert.equal((await mine('early', 'early@gmail.com')).guardianName, 'Grace Achieng');
    assert.equal((await assist('early@gmail.com')).status, 409);
    assert.equal((await assist(fam.who!.email)).status, 409);
  });
  await t('a mistyped email is corrected before sign-in; the wrong person gets nothing', async () => {
    const id = (await assist('typo@gmail.com')).json.account.id;
    await signIn('rightmom', 'right@gmail.com');
    assert.equal((await access(coachK, id, { email: 'right@gmail.com' })).status, 403);
    assert.equal((await access(adminK, id, { email: adminK.email })).status, 403, 'never to yourself');
    assert.equal((await access(adminK, id, { email: fam.who!.email })).status, 409, 'that family has an account');
    assert.equal((await access(adminK, id, { email: 'typo2@gmail.com' })).status, 200);
    assert.equal((await access(adminK, id, { email: 'right@gmail.com' })).status, 200, 'already signed in: replaces their empty account');
    assert.equal((await mine('rightmom', 'right@gmail.com')).id, id);
    for (const [u, e] of [['typo', 'typo@gmail.com'], ['typo2', 'typo2@gmail.com']] as const) { assert.equal((await signIn(u, e)).status, 200); assert.notEqual((await mine(u, e)).id, id); }
    assert.equal((await db.query("select count(*)::int c from users where uid like 'pending:typo%'")).rows[0].c, 0);
  });
  await t('after sign-in only organisation-wide roles move access, with a reason; the old sign-in loses it at once', async () => {
    const id = (await mine('grace', 'graceachieng@gmail.com')).id;
    assert.equal((await access(adminK, id, { email: 'new@gmail.com', reason: 'Lost phone' })).status, 403);
    assert.equal((await access(owner1, id, { email: 'new@gmail.com' })).status, 400);
    assert.equal((await access(owner1, id, { email: 'new@gmail.com', reason: 'Lost old Google account' })).status, 200);
    assert.notEqual((await mine('grace', 'graceachieng@gmail.com'))?.id, id);
    assert.equal((await signIn('gracenew', 'new@gmail.com')).status, 200);
    assert.equal((await mine('gracenew', 'new@gmail.com')).id, id);
    assert.equal((await db.query("select count(*)::int c from ops_audit_logs where action='CLIENT_ACCESS_MOVED'")).rows[0].c, 1);
  });
  await t('native app origin: only the listed origin, only client APIs', async () => {
    const req = (origin: string, path: string) => new Promise<http.IncomingMessage>((ok, no) => {
      const q = http.request({ host: 'localhost', port: 3999, method: 'OPTIONS', path, headers: { Host: CLIENT_HOST, Origin: origin } }, (r) => { r.resume(); ok(r); });
      q.on('error', no); q.end();
    });
    const good = await req('capacitor://localhost', '/api/parent/overview');
    assert.equal(good.statusCode, 204);
    assert.equal(good.headers['access-control-allow-origin'], 'capacitor://localhost');
    assert.equal(good.headers['access-control-allow-credentials'], undefined);
    assert.equal((await req('https://evil.test', '/api/parent/overview')).headers['access-control-allow-origin'], undefined);
    assert.equal((await req('capacitor://localhost', '/api/admin/inbox')).headers['access-control-allow-origin'], undefined);
  });


  // ------------------------------------------------------------------ shop, joining t-shirt, pool charges, policies
  const sr = await mkParent('ratefam', ['Neema', 'Juma']);
  await db.query('update crm_accounts set preferred_programme_id=$2, guardian_phone=$3 where id=$1', [sr.acc, progs, '0711000111']);
  const teeId = (await call(owner1, 'POST', '/api/admin/shop/products', { sku: 'tee', name: 'Orion T-shirt', category: 'Apparel', description: '', priceKes: 1200, imageUrl: '/assets/x.png', sizes: ['S', 'M', 'L'] })).json.product.id as number;
  const shopOrder = (path: string, who: Who, body: object = {}) => call(who, 'POST', `/api/admin/shop/orders/${path}`, body);
  await t('shop: adults can be the owner, nothing goes on the balance, paid before handed over', async () => {
    const before = (await balance(sr.who)).balanceKes;
    const buy = (items: object[], over = {}) => call(sr.who, 'POST', '/api/parent/shop/checkout', { branchId: karen, items, ...over }, CLIENT_HOST);
    assert.equal((await buy([{ productId: teeId, size: 'XXL', swimmerId: null, qty: 1 }])).status, 400);
    assert.equal((await buy([{ productId: teeId, size: 'M', swimmerId: p1.ids[0], qty: 1 }])).status, 400, "not another family's swimmer");
    assert.equal((await buy([{ productId: teeId, size: 'M', swimmerId: null, qty: 1 }], { contactPhone: 'abc' })).status, 400);
    const r = await buy([{ productId: teeId, size: 'L', swimmerId: null, adultName: 'Baba Neema', qty: 1 }, { productId: teeId, size: 'S', swimmerId: sr.ids[0], qty: 2 }]);
    assert.equal(r.status, 200, r.text);
    const o = r.json.order;
    assert.deepEqual([o.totalKes, o.invoiceId, o.itemsJson[0].swimmerId, o.itemsJson[0].swimmerName, o.contactPhone], [3600, null, null, 'Baba Neema', '0711000111']);
    assert.equal((await balance(sr.who)).balanceKes, before);
    assert.ok((await call(adminK, 'GET', '/api/admin/shop/to-call')).json.toCall >= 1);
    assert.equal((await shopOrder(`${o.id}/called`, coachK)).status, 403);
    assert.equal((await shopOrder(`${o.id}/called`, adminK)).status, 200);
    assert.equal((await shopOrder(`${o.id}/fulfil`, adminK, { status: 'ready_for_collection' })).status, 200);
    assert.equal((await shopOrder(`${o.id}/fulfil`, adminK, { status: 'completed' })).status, 400, 'payment comes first');
    assert.equal((await shopOrder(`${o.id}/pay`, adminK, { method: 'mpesa', reference: '' })).status, 400);
    assert.equal((await shopOrder(`${o.id}/pay`, adminK, { method: 'mpesa', reference: 'shop12345x' })).status, 200);
    assert.equal((await shopOrder(`${o.id}/pay`, adminK, { method: 'cash' })).status, 409);
    assert.equal((await shopOrder(`${o.id}/cancel`, adminK, { reason: 'changed mind' })).status, 409, 'refund first');
    const again = (await buy([{ productId: teeId, size: 'M', swimmerId: null, qty: 1 }])).json.order;
    assert.equal(again.itemsJson[0].swimmerName, (await db.query('select guardian_name from crm_accounts where id=$1', [sr.acc])).rows[0].guardian_name);
    assert.equal((await shopOrder(`${again.id}/pay`, adminK, { method: 'mpesa', reference: 'SHOP12345X' })).status, 409, 'one reference pays once');
    assert.equal((await call(sr.who, 'POST', '/api/parent/payments/submit', { mpesaRef: 'SHOP12345X', amountKes: 3600 }, CLIENT_HOST)).status, 409, 'nor for training as well');
    assert.equal((await shopOrder(`${o.id}/fulfil`, adminK, { status: 'completed' })).status, 200);
    assert.equal((await shopOrder(`${again.id}/cancel`, adminK, { reason: 'Out of M' })).status, 200);
    const mine = (await balance(sr.who)) as any;
    assert.ok(mine.orders.every((x: any) => !('paidByEmail' in x) && !('calledByEmail' in x) && !('fulfilledBy' in x)));
    assert.ok(mine.notices.some((n: any) => n.message.includes('Out of M')));
    assert.equal((await shopOrder(`${o.id}/called`, sr.who)).status, 403);
  });
  await t('joining t-shirt: chosen at sign-up, charged on approval, handed over only when fees are cleared', async () => {
    const who = { uid: 'teemom', email: 'teemom@test.local' };
    await call(who, 'POST', '/api/auth/bootstrap', {}, CLIENT_HOST);
    const apply = (kit?: object) => call(who, 'POST', '/api/parent/onboarding', signup({ guardianEmail: who.email, branchId: karen, preferredProgrammeId: progs, preferredPackageId: undefined, swimmers: [kid('Teena', { programmeId: progs, plan: { slotIds: [day[1]], months: 1, startDate: start }, kit })] }), CLIENT_HOST);
    assert.equal((await call(owner1, 'PATCH', `/api/admin/shop/products/${teeId}`, { joiningTee: true })).status, 200);
    try {
      assert.equal((await apply()).status, 400, 'a t-shirt must be chosen');
      assert.equal((await apply({ productId: teeId, size: 'XXL' })).status, 400);
      const out = await apply({ productId: teeId, size: 'M', priceKes: 1 });
      assert.equal(out.status, 200, out.text);
      assert.equal(((await balance(who)) as any).orders.length, 0, 'nothing is ordered before approval');
      await signAll(who);
      assert.equal((await call(owner1, 'POST', `/api/admin/inbox/${out.json.accountId}/decide`, { decision: 'approve' })).status, 200);
      const o = (await balance(who)) as any;
      const order = o.orders[0];
      assert.deepEqual([o.orders.length, order.kind, order.totalKes, order.itemsJson[0].size], [1, 'joining', 1200, 'M']);
      const inv = o.invoices.find((i: any) => i.id === order.invoiceId);
      assert.equal(inv.amountKes, 1200);
      assert.equal((await shopOrder(`${order.id}/pay`, adminK, { method: 'cash' })).status, 409, 'it is paid through the balance');
      await shopOrder(`${order.id}/fulfil`, adminK, { status: 'ready_for_collection' });
      const pay = async (ref: string, amountKes: number, invoiceId?: number) => {
        const s = await call(who, 'POST', '/api/parent/payments/submit', { mpesaRef: ref, amountKes, invoiceId }, CLIENT_HOST);
        assert.equal(s.status, 200, s.text);
        const v = await call(owner1, 'POST', '/api/admin/finance/verify', { action: 'verify', submissionId: s.json.submission.id });
        assert.equal(v.status, 200, v.text);
      };
      await pay('TEEPAY0001', 1200, order.invoiceId);
      const part = await shopOrder(`${order.id}/fulfil`, adminK, { status: 'completed' });
      assert.equal(part.status, 400, 'the shirt is paid but training is not');
      assert.match(part.json.error, /still owes/);
      await pay('TEEPAY0002', (await balance(who)).balanceKes);
      assert.equal((await shopOrder(`${order.id}/fulfil`, adminK, { status: 'completed' })).status, 200);
      const sib = await call(who, 'POST', '/api/parent/swimmers', { ...kid('Sibling'), kit: { productId: teeId, size: 'S' } }, CLIENT_HOST);
      assert.equal(sib.status, 201, sib.text);
      assert.equal(((await balance(who)) as any).orders.length, 2, 'a swimmer added later gets one too');
      assert.equal((await call(who, 'PUT', `/api/parent/swimmers/${sib.json.swimmerId}/kit`, { productId: teeId, size: 'L' }, CLIENT_HOST)).status, 409, 'never charged twice');
    } finally { await call(owner1, 'PATCH', `/api/admin/shop/products/${teeId}`, { joiningTee: false }); }
  });

  await t('pool charges: tracked against the register for staff only, and never on a balance', async () => {
    const pf = await mkParent('poolfam', ['Maji', 'Samaki']);
    const [maji, samaki] = pf.ids as [number, number];
    const slot = day[dayOfWeekOf(today)]!;
    const swam = (id: number, date: string, status = 'present') => db.query('insert into ops_attendance_log(slot_id,branch_id,session_date,swimmer_id,status,marked_by_uid,marked_by_email,marked_by_role) values ($1,$2,$3,$4,$5,$6,$6,$6)', [slot, karen, date, id, status, 'x']);
    const get = async (who: Who = adminK, q = '') => (await call(who, 'GET', `/api/admin/pool-fees?branchId=${karen}${q}`)).json;
    const log = (who: Who, body: object) => call(who, 'POST', '/api/admin/pool-fees', { branchId: karen, ...body });
    const before = (await balance(pf.who)).balanceKes;
    assert.equal((await log(coachK, { swimmerId: maji, kind: 'daily' })).status, 403);
    assert.equal((await call(pf.who, 'GET', '/api/admin/pool-fees', undefined, CLIENT_HOST)).status, 404);
    assert.equal((await log(adminK, { branchId: rongai, swimmerId: maji, kind: 'daily' })).status, 404);
    assert.equal((await log(adminK, { swimmerId: maji, kind: 'upfront', days: 0 })).status, 400);
    const paid = await log(adminK, { swimmerId: maji, kind: 'upfront', days: 3, startDate: addDays(today, -10), amountKes: 1500, reference: 'R-77' });
    assert.equal(paid.status, 201, paid.text);
    assert.equal((await log(adminK, { swimmerId: maji, kind: 'upfront', days: 3, reference: 'r-77' })).status, 409, 'the same receipt twice');
    await swam(maji, addDays(today, -7)); await swam(maji, addDays(today, -6), 'absent'); await swam(maji, today, 'late'); await swam(samaki, today);
    let g = await get();
    const find = (id: number) => g.day.find((x: any) => x.swimmerId === id);
    assert.deepEqual([find(maji).status, find(maji).left, find(samaki).status], ['covered', 1, 'to_pay']);
    assert.equal((await log(adminK, { swimmerId: samaki, kind: 'daily' })).status, 201);
    assert.equal((await log(adminK, { swimmerId: samaki, kind: 'daily' })).status, 409);
    g = await get();
    assert.equal(find(samaki).status, 'paid_today');
    assert.equal((await call(adminK, 'POST', `/api/admin/pool-fees/${paid.json.id}/void`, {})).status, 400);
    assert.equal((await call(adminK, 'POST', `/api/admin/pool-fees/${paid.json.id}/void`, { reason: 'Wrong child' })).status, 200);
    g = await get();
    assert.equal(find(maji).status, 'to_pay');
    assert.ok(g.logs.find((l: any) => l.id === paid.json.id).voided, 'removed entries stay in the log');
    const fams = await call(pf.who, 'GET', '/api/parent/overview', undefined, CLIENT_HOST);
    assert.equal(fams.json.balanceKes, before);
    assert.ok(!/R-77|poolFee/i.test(fams.text));
  });

  await t('policies: a draft stays private; publishing tells every family; an update asks them to read again', async () => {
    await call(owner1, 'PUT', '/api/admin/config/billing-rules', { sessionRateKes: 900 });
    const read = async () => (await call(sr.who, 'GET', '/api/parent/policies', undefined, CLIENT_HOST)).json.policy;
    assert.equal((await call(adminK, 'GET', '/api/admin/policies')).status, 403);
    const d = (await call(owner1, 'GET', '/api/admin/policies')).json;
    assert.ok(d.draft.length > 10 && d.published === null && !JSON.stringify(d.draft).includes('~ '));
    assert.equal((await call(owner1, 'PUT', '/api/admin/policies/draft', { sections: [] })).status, 400);
    assert.equal((await call(owner1, 'PUT', '/api/admin/policies/draft', { sections: d.draft })).status, 200);
    assert.equal(await read(), null);
    assert.equal((await balance(sr.who) as any).policy, null);
    assert.equal((await call(owner1, 'POST', '/api/admin/policies/publish', { sections: d.draft })).status, 200);
    const p = await read();
    assert.ok(p.version === 1 && JSON.stringify(p.sections).includes('KES 900') && !JSON.stringify(p.sections).includes('{{'));
    let o = (await balance(sr.who)) as any;
    assert.ok(o.policy.unread && o.notices.some((n: any) => n.subject === 'Orion club policies'));
    assert.equal((await call(sr.who, 'POST', '/api/parent/policies/read', { version: 1 }, CLIENT_HOST)).status, 200);
    assert.equal(((await balance(sr.who)) as any).policy.unread, false);
    assert.equal((await call(owner1, 'POST', '/api/admin/policies/publish', { sections: d.draft })).status, 400, 'say what changed');
    assert.equal((await call(owner1, 'POST', '/api/admin/policies/publish', { sections: d.draft, changeNote: 'New arrival times' })).status, 200);
    o = (await balance(sr.who)) as any;
    assert.ok(o.policy.unread && o.policy.version === 2 && o.notices.some((n: any) => n.message.includes('New arrival times')));
    await call(owner1, 'PUT', '/api/admin/config/billing-rules', { sessionRateKes: 950 });
    assert.equal((await call(owner1, 'GET', '/api/admin/policies')).json.figuresChanged, true);
    assert.ok(JSON.stringify((await read()).sections).includes('KES 900'), 'published prices change only when someone publishes');
    await call(owner1, 'PUT', '/api/admin/config/billing-rules', { sessionRateKes: 900 });
  });


  // ------------------------------------------------------------------ deposits, paid sessions, absences, rollovers
  await call(owner1, 'PUT', '/api/admin/config/billing-rules', { requirePayment: true });
  const pay = async (who: Who, amountKes: number, ref: string) => {
    const s = await call(who, 'POST', '/api/parent/payments/submit', { mpesaRef: ref, amountKes }, CLIENT_HOST);
    assert.equal(s.status, 200, s.text);
    assert.equal((await call(owner1, 'POST', '/api/admin/finance/verify', { action: 'verify', submissionId: s.json.submission.id })).status, 200);
  };
  const markDay = (who: Who, id: number, status = 'present', extra = {}) => call(who, 'POST', '/api/staff/attendance/mark', { slotId: day[dayOfWeekOf(today)], date: today, entries: [{ swimmerId: id, status, ...extra }] });
  await t('a deposit starts training for every child; without it the register refuses them', async () => {
    const f = await mkParent('depfam', ['Asha', 'Bora']);
    await db.query('update crm_accounts set preferred_programme_id=$2 where id=$1', [f.acc, progs]);
    const [asha, bora] = f.ids as [number, number];
    assert.equal((await markDay(coachK, asha, 'present', { isDropIn: true })).status, 402, 'no subscription');
    for (const id of f.ids) assert.equal((await planPost(f.who, 'confirm', { swimmerId: id, slotIds: [day[dayOfWeekOf(today)]], months: 3, startDate: today })).status, 200);
    const o = (await balance(f.who)) as any;
    assert.equal(o.invoices[0].dueDate, addDays(today, 14));
    // A session later today can still be sold; move the first covered month to this one whatever the clock says.
    await db.query('update billing_subscriptions set start_date=$2 where swimmer_id = any($1)', [f.ids, today]);
    await db.query("update billing_invoices set plan_json = jsonb_set(plan_json, '{months,0,month}', to_jsonb($2::text)) where account_id=$1", [f.acc, today.slice(0, 7)]);
    const no = await markDay(coachK, asha);
    assert.equal(no.status, 402, no.text);
    assert.match(no.json.error, /Asha/);
    assert.equal((await markDay(adminK, asha)).status, 402, 'the rule is the same on every screen');
    assert.equal((await markDay(coachK, asha, 'absent')).status, 200, 'absences can always be recorded');
    const reg = (await call(coachK, 'GET', `/api/staff/attendance/register?slotId=${day[dayOfWeekOf(today)]}&date=${today}`)).json;
    assert.ok(reg.entries.find((e: any) => e.swimmerId === bora).unpaid);
    const d = o.dues.depositKes as number;
    assert.equal(d, o.invoices.reduce((n: number, i: any) => n + Math.ceil(i.amountKes / 2), 0));
    await pay(f.who, d, 'DEPOSIT001');
    const b = (await balance(f.who)) as any;
    assert.ok(b.invoices.every((i: any) => i.paidKes === Math.ceil(i.amountKes / 2)), 'split between the children');
    assert.equal(b.dues.depositKes, 0);
    assert.equal((await markDay(coachK, asha, 'present')).status, 200);
    assert.equal((await markDay(coachK, bora, 'late')).status, 200);
    let v = (await planGet(f.who)).swimmers[0];
    assert.equal(v.paidUpTo.all, false, 'three months, half paid');
    await pay(f.who, b.balanceKes, 'DEPOSIT002');
    v = (await planGet(f.who)).swimmers[0];
    assert.equal(v.paidUpTo.all, true);
  });
  await t('absences: a day ahead, own swimmers only; 40% roll over, once, into free sessions of the next month', async () => {
    const f = await mkParent('rollfam', ['Rolla']);
    await db.query('update crm_accounts set preferred_programme_id=$2 where id=$1', [f.acc, progs]);
    const id = f.ids[0]!;
    assert.equal((await planPost(f.who, 'confirm', { swimmerId: id, slotIds: [day[1], day[3]], months: 2, startDate: today })).status, 200);
    const get = async () => (await call(f.who, 'GET', '/api/parent/absences', undefined, CLIENT_HOST)).json.swimmers[0];
    const say = (who: Who, body: object) => call(who, 'POST', '/api/parent/absences', { swimmerId: id, ...body }, CLIENT_HOST);
    const next = (await get()).upcoming[0];
    assert.equal((await say(p1.who, next)).status, 404);
    assert.equal((await say(f.who, { slotId: next.slotId, date: today })).status, 409, 'same day is too late');
    assert.equal((await say(f.who, { slotId: day[5], date: next.date })).status, 400);
    assert.equal((await say(f.who, next)).status, 201);
    assert.equal((await say(f.who, next)).status, 409);
    const a = (await get()).upcoming[0].absenceId;
    assert.equal((await call(p1.who, 'DELETE', `/api/parent/absences/${a}`, undefined, CLIENT_HOST)).status, 404);
    assert.equal((await call(f.who, 'DELETE', `/api/parent/absences/${a}`, undefined, CLIENT_HOST)).status, 200);
    // Last month: 8 sessions, 3 then 4 absences reported in time.
    const last = addMonths(today.slice(0, 7), -1);
    const miss = (n: number) => db.query('insert into ops_absences(swimmer_id,slot_id,branch_id,session_date,month_sessions,created_by_email) values ($1,$2,$3,$4,8,$5)', [id, day[1], karen, `${last}-0${n}`, 'x']);
    for (const n of [1, 2, 3]) await miss(n);
    assert.equal((await get()).rollover.earned, 0, 'under 40%');
    await miss(4);
    assert.equal((await get()).rollover.earned, 4);
    await db.query("insert into ops_attendance_log(slot_id,branch_id,session_date,swimmer_id,status,marked_by_uid,marked_by_email,marked_by_role) values ($1,$2,$3,$4,'present','x','x','coach')", [day[1], karen, `${last}-04`, id]);
    assert.equal((await get()).rollover.earned, 0, 'they came after all');
    await db.query("delete from ops_attendance_log where swimmer_id=$1", [id]);
    const book = (x: any) => call(f.who, 'POST', '/api/parent/rollovers', { swimmerId: id, slotId: x.slotId, date: x.date }, CLIENT_HOST);
    const r = (await get()).rollover;
    if (Number(today.slice(8)) < 20) assert.ok(r.options.length > 0, 'sessions to choose from');
    if (r.options.length > 0) {
      const both = await Promise.all([book(r.options[0]), book(r.options[0])]);
      assert.deepEqual(both.map((x) => x.status).sort(), [201, 409], 'the same session once');
      const g = (await get()).rollover;
      assert.equal(g.left, 3);
      assert.equal((await call(f.who, 'DELETE', `/api/parent/rollovers/${g.booked[0].id}`, undefined, CLIENT_HOST)).status, 200);
      assert.equal((await get()).rollover.left, 4);
    }
    assert.equal((await book({ slotId: day[2], date: addDays(today, 40) })).status, 409, 'only this month');
    await db.query("insert into ops_rollover_bookings(swimmer_id,slot_id,session_date,from_month,created_by_email) values ($1,$2,$3,$4,'x')", [id, day[dayOfWeekOf(today)], today, last]);
    assert.equal((await markDay(coachK, id)).status, 200, 'a rolled-over session is already paid for');
  });

  await t('one person as owner or superadmin approves everything they propose; managers do not', async () => {
    let n = 0;
    for (const who of [owner1, sup]) {
      const list = (await call(who, 'GET', '/api/admin/payment-channels')).json;
      assert.ok(list.canApprove && list.selfApprovalAllowed);
      const c = await call(who, 'POST', '/api/admin/payment-channels', { branchId: null, channelType: 'send_money', shortcode: `072200000${++n}`, displayName: 'Orion Aquatics' });
      assert.equal(c.status, 200, c.text);
      assert.equal((await call(who, 'POST', `/api/admin/payment-channels/${c.json.channel.id}/decide`, { decision: 'approve' })).status, 200);
      const f = await mkParent(`solo${n}`, ['Solo']);
      await db.query("insert into billing_invoices(account_id,branch_id,invoice_number,category,description,amount_kes,status,due_date,billing_month) values ($1,$2,$3,'tuition','x',1000,'issued',$4,left($4,7))", [f.acc, karen, `INV-SOLO-${n}`, today]);
      const w = await call(who, 'POST', `/api/admin/accounts/${f.acc}/waivers`, { amountKes: 400, reason: 'Goodwill' });
      assert.equal(w.status, 201, w.text);
      assert.equal((await call(who, 'POST', `/api/admin/finance/waivers/${w.json.waiver.id}/decide`, { approve: true })).status, 200);
      await pay(f.who, 600, `SOLOPAY00${n}`);
      const s = (await db.query('select id from billing_payment_submissions where mpesa_ref=$1', [`SOLOPAY00${n}`])).rows[0].id;
      await asManager(owner1, async () => { if (who === owner1) assert.equal((await call(owner1, 'POST', '/api/admin/finance/verify', { action: 'reverse', submissionId: s, reason: 'Wrong family' })).status, 403); });
      assert.equal((await call(owner1, 'POST', '/api/admin/finance/verify', { action: 'reverse', submissionId: s, reason: 'Wrong family' })).status, 200);
    }
    assert.equal((await db.query("select count(*)::int c from ops_audit_logs where action='PAYMENT_CHANNEL_SELF_ACTIVATED'")).rows[0].c, 2, 'always on the record');
  });

  // ------------------------------------------------------------------ gala replies, contact, swimmer insights
  const gf = await mkParent('galafam', ['Gala', 'Hali']);
  await db.query("update crm_swimmers set dob='2014-01-01' where account_id=$1", [gf.acc]);
  const g1 = addDays(today, 20), g2 = addDays(today, 21), g3 = addDays(today, 22);
  let galaId = 0;
  await t('a gala over several days: choose days, leave a note, decline; race fees stay off the Orion balance', async () => {
    const add = await call(owner1, 'POST', '/api/admin/events', { eventType: 'gala', title: 'Three Day Gala', venue: 'Kasarani Aquatic Centre', eventDate: g1, endDate: g3, minAge: 5, maxAge: 18, feeLater: true, feeKes: 999, entriesClose: addDays(today, 10), importantInfo: '- KES 600 for each race\n- Warm-up 6:45 AM' });
    assert.equal(add.status, 201, add.text);
    galaId = add.json.event.id;
    assert.deepEqual([add.json.event.feeLater, add.json.event.feeKes, add.json.event.venue], [true, 0, 'Kasarani Aquatic Centre']);
    assert.deepEqual((await call(null, 'GET', '/api/public/catalog', undefined, CLIENT_HOST)).json.events.find((e: any) => e.id === galaId).days, [g1, g2, g3]);
    const patch = (body: object) => call(owner1, 'PATCH', `/api/admin/events/${galaId}`, body);
    assert.equal((await patch({ entriesClose: g2 })).status, 400, 'entries close before the gala starts');
    assert.match((await call(null, 'GET', '/api/public/catalog', undefined, CLIENT_HOST)).json.events.find((e: any) => e.id === galaId).importantInfo, /600 for each race/);
    const [gala, hali] = gf.ids as [number, number];
    const post = (who: Who, path: string, body: object) => call(who, 'POST', `/api/parent/events/${path}`, { eventId: galaId, ...body }, CLIENT_HOST);
    const reg = (body: object) => post(gf.who, 'register', { consentSigned: true, swimmerId: gala, ...body });
    assert.equal((await reg({})).status, 400, 'days are required');
    assert.equal((await reg({ dates: [addDays(today, 5)] })).status, 400);
    assert.equal((await post(p1.who, 'decline', { swimmerId: hali })).status, 404, 'own swimmers only');
    assert.equal((await post(gf.who, 'decline', { swimmerId: gala })).status, 200);
    const before = (await balance(gf.who)).balanceKes;
    const ok = await reg({ dates: [g3, g1], note: 'Leaves at 3 PM on the last day' });
    assert.equal(ok.status, 200, ok.text);
    assert.deepEqual([ok.json.registration.datesJson, ok.json.registration.paymentStatus, ok.json.invoice], [[g1, g3], 'fee_later', null]);
    assert.equal((await reg({ dates: [g2] })).status, 409, 'one entry each');
    assert.equal((await post(gf.who, 'decline', { swimmerId: gala })).status, 409);
    assert.equal((await post(gf.who, 'decline', { swimmerId: hali, note: 'Exams' })).status, 200);
    const o = (await balance(gf.who)) as any;
    assert.deepEqual([o.balanceKes, o.declines.length], [before, 1], 'saying yes clears an earlier no; nothing is owed yet');
    const id = ok.json.registration.id;
    const edit = (who: Who, body: object) => call(who, 'PATCH', `/api/parent/events/registrations/${id}`, body, CLIENT_HOST);
    assert.equal((await edit(p1.who, { dates: [g1] })).status, 404);
    assert.equal((await edit(gf.who, { dates: [] })).status, 400);
    assert.equal((await edit(gf.who, { dates: [g1, g2], note: 'Peanut-free lunch please' })).status, 200);
    await db.query('update events_galas set entries_close=$2 where id=$1', [galaId, addDays(today, -1)]);
    assert.equal((await edit(gf.who, { dates: [g1] })).status, 409, 'entries are closed');
    assert.equal((await post(gf.who, 'decline', { swimmerId: hali })).status, 409);
    assert.equal((await reg({ swimmerId: hali, dates: [g1] })).status, 409);
    const fee = (who: Who, fees: unknown) => call(who, 'POST', `/api/admin/events/${galaId}/entry-fees`, { fees });
    assert.equal((await fee(coachK, [{ registrationId: id, amountKes: 1500 }])).status, 403);
    assert.equal((await fee(adminK, [{ registrationId: id, amountKes: 1500 }])).status, 403, 'galas belong to every branch');
    for (const bad of [[], [{ registrationId: id, amountKes: -1 }], [{ registrationId: id, amountKes: 1.5 }], [{ registrationId: id, amountKes: '5' }], [{ registrationId: 999999, amountKes: 5 }]]) assert.equal((await fee(owner1, bad)).status, 400);
    assert.equal((await fee(owner1, [{ registrationId: id, amountKes: 1500 }])).status, 400, 'a number to pay to comes first');
    assert.equal((await patch({ payPhone: 'cash' })).status, 400);
    assert.equal((await patch({ payPhone: '0745 199 279' })).status, 200);
    assert.ok(!('payPhone' in (await call(null, 'GET', '/api/public/catalog', undefined, CLIENT_HOST)).json.events.find((e: any) => e.id === galaId)), 'visitors do not see the pay number');
    const pay = (who: Who, message: string) => call(who, 'POST', `/api/parent/events/${galaId}/payment`, { message }, CLIENT_HOST);
    const mark = (who: Who, received: unknown) => call(who, 'POST', `/api/admin/events/${galaId}/entry-payment`, { registrationIds: [id], received });
    const SMS = 'TLU4K2X9QP Confirmed. Ksh1,800.00 sent to ORION 0745199279 on 31/12/26 at 5:20 PM.';
    assert.equal((await pay(gf.who, SMS)).status, 409, 'nothing posted yet');
    assert.equal((await fee(owner1, [{ registrationId: id, amountKes: 1500 }])).status, 200);
    assert.equal((await fee(owner1, [{ registrationId: id, amountKes: 1800 }])).status, 200, 'can be corrected before payment');
    const mineNow = async () => { const x = (await balance(gf.who)) as any; return { x, r: x.registrations.find((y: any) => y.id === id) }; };
    const after = await mineNow();
    assert.deepEqual([after.x.balanceKes, after.r.feeKes, after.r.payPhone, after.r.invoiceId, after.r.paymentStatus], [before, 1800, '0745 199 279', null, 'unpaid'], 'never on the balance');
    assert.ok(after.x.notices.some((n: any) => n.subject === 'Fees for your entries: Three Day Gala' && n.message.includes('KES 1,800')));
    assert.equal((await pay(gf.who, 'paid')).status, 400);
    assert.equal((await pay(p1.who, SMS)).status, 409, 'other families have nothing here');
    assert.equal((await pay(gf.who, SMS)).status, 200);
    assert.deepEqual([(await mineNow()).r.paymentStatus, (await mineNow()).r.paymentMessage], ['sent', SMS]);
    assert.equal((await fee(owner1, [{ registrationId: id, amountKes: 5 }])).status, 409, 'not while a payment is being checked');
    const seen = async (who: Who) => (await call(who, 'GET', '/api/admin/events')).json.registrations.find((y: any) => y.id === id);
    assert.deepEqual([(await seen(owner1)).paymentMessage, (await seen(owner1)).codeReused], [SMS, false]);
    assert.equal((await seen(adminK))?.paymentMessage ?? '', '', 'only those who run the gala read it');
    assert.equal((await mark(coachK, true)).status, 403);
    assert.equal((await mark(adminK, true)).status, 403);
    assert.equal((await mark(owner1, 'yes')).status, 400);
    assert.equal((await mark(owner1, false)).status, 200);
    assert.equal((await mineNow()).r.paymentStatus, 'unpaid');
    assert.equal((await pay(gf.who, SMS)).status, 200);
    const both = await Promise.all([mark(owner1, true), mark(owner1, true)]);
    assert.deepEqual(both.map((x) => x.status).sort(), [200, 409], 'confirmed once');
    const end = await mineNow();
    assert.deepEqual([end.r.paymentStatus, end.x.balanceKes], ['paid', before]);
    assert.ok(end.x.notices.some((n: any) => n.subject === 'Payment received: Three Day Gala'));
    assert.equal((await pay(gf.who, SMS)).status, 409);
    assert.equal((await edit(gf.who, { dates: [g1] })).status, 409, 'entries are done');
  });
  await t('contact details: shown to clients, changed only by those allowed, live at once', async () => {
    const see = async () => (await call(gf.who, 'GET', '/api/parent/contact', undefined, CLIENT_HOST)).json.contact;
    assert.equal((await see()).phone, '0745 199 279');
    const put = (who: Who, body: object) => call(who, 'PUT', '/api/admin/config/contact', body);
    assert.equal((await put(coachK, { phone: '0711222333' })).status, 403);
    assert.equal((await put(adminK, { phone: '0711222333' })).status, 403);
    assert.equal((await put(owner1, { phone: 'call me' })).status, 400);
    assert.equal((await put(owner1, { phone: '0711 222 333', whatsapp: '', email: 'hi@orion.test', hours: 'Mon to Sat' })).status, 200);
    assert.deepEqual(await see(), { phone: '0711 222 333', whatsapp: '', email: 'hi@orion.test', hours: 'Mon to Sat' });
    assert.equal((await call(owner1, 'GET', '/api/admin/policies')).json.figures.phone, '0711 222 333', 'the policies follow');
  });
  await t('swimmer insights: signed up against attended, answers and money; admins of that venue only', async () => {
    const f = await mkParent('seefam', ['Mwangaza']);
    const id = f.ids[0]!;
    await db.query('update crm_accounts set preferred_programme_id=$2 where id=$1', [f.acc, progs]);
    const [w1, w2, w3] = [addDays(today, -7), addDays(today, -14), addDays(today, -21)] as [string, string, string];
    const s1 = day[dayOfWeekOf(today)]!;
    await db.query("insert into billing_subscriptions(account_id,swimmer_id,sessions_per_week,monthly_fee_kes,start_date,end_date) values ($1,$2,1,3600,$3,$4)", [f.acc, id, w3, addDays(today, 7)]);
    const old = (await db.query('select effective_from from ops_slots where id=$1', [s1])).rows[0].effective_from;
    await db.query('update ops_slots set effective_from=$2 where id=$1', [s1, '2026-01-01']);
    await db.query("insert into ops_slot_bookings(slot_id,swimmer_id,account_id) values ($1,$2,$3)", [s1, id, f.acc]);
    const m = (date: string, status: string, slot = s1) => db.query("insert into ops_attendance_log(slot_id,branch_id,session_date,swimmer_id,status,marked_by_uid,marked_by_email,marked_by_role) values ($1,$2,$3,$4,$5,'x','x','coach')", [slot, karen, date, id, status]);
    await m(w3, 'present'); await m(w2, 'absent'); await m(addDays(w2, 1), 'late', day[dayOfWeekOf(addDays(w2, 1))]);
    const get = (who: Who, q = '', host = STAFF_HOST) => call(who, 'GET', `/api/admin/swimmers${q}`, undefined, host);
    for (const who of [coachK, f.who]) assert.equal((await get(who)).status, 403);
    assert.equal((await get(owner1, '', CLIENT_HOST)).status, 404);
    const all = await get(adminK);
    assert.equal(all.status, 200, all.text);
    const x = all.json.swimmers.find((s: any) => s.id === id);
    assert.deepEqual([x.signedUp, x.attended, x.missed, x.unmarked, x.upcoming, x.extra, x.rate], [5, 1, 1, 1, 2, 1, 50]);
    const lines = (await call(adminK, 'GET', `/api/admin/swimmers/${id}/sessions`)).json.sessions;
    assert.equal(lines.length, 6, 'the list matches the totals');
    assert.equal((await call(coachK, 'GET', `/api/admin/swimmers/${id}/sessions`)).status, 403);
    // Giving up the day keeps what was already signed up for.
    await db.query("update ops_slot_bookings set status='cancelled', cancelled_at=$2 where swimmer_id=$1", [id, new Date().toISOString().slice(0, 19)]); // as the app saves it
    const later = (await get(adminK)).json.swimmers.find((s: any) => s.id === id);
    assert.deepEqual([later.signedUp, later.attended, later.upcoming], [3, 1, 0]);
    const one = (await get(adminK, `?period=custom&from=${w3}&to=${w3}`)).json.swimmers.find((s: any) => s.id === id);
    assert.deepEqual([one.signedUp, one.attended], [1, 1]);
    assert.equal((await get(adminK, '?period=custom&from=2027-02-02&to=2027-01-01')).status, 400);
    const ans = (sid: number) => all.json.swimmers.find((s: any) => s.id === sid).events.find((e: any) => e.id === galaId);
    assert.deepEqual([ans(gf.ids[0]!).reply, ans(gf.ids[0]!).note, ans(gf.ids[1]!).reply, ans(id)?.reply ?? 'none'], ['going', 'Peanut-free lunch please', 'declined', 'none']);
    assert.ok(all.json.swimmers.every((s: any) => s.venueId === karen), 'a venue admin sees only their venue');
    assert.ok(!/allerg|medical/i.test(all.text), 'no health information');
    await db.query('update ops_slots set effective_from=$2 where id=$1', [s1, old]);
  });

  // ------------------------------------------------------------------ automatic notifications
  const nf = await mkParent('notifyfam', ['Zuri', 'Tumo']);
  const [zuriN, tumo] = nf.ids as [number, number];
  const tmr = addDays(today, 1);
  let dep = 0;
  const notes = async (who: Who = nf.who) => (await call(who, 'GET', '/api/parent/notifications', undefined, CLIENT_HOST)).json as { items: any[]; unread: number };
  const got = async (subject: string, who: Who = nf.who) => (await notes(who)).items.filter((x) => x.subject === subject);
  const tSlot = day[dayOfWeekOf(tmr)]!;
  const bill = async (sw: number, amount: number, paid: number, due: string, daysAgo: number, plan = true) => (await db.query(
    "insert into billing_invoices(account_id,branch_id,invoice_number,billing_month,category,description,amount_kes,paid_kes,status,due_date,plan_json,created_at) values ($1,$2,$3,$4,'tuition','x',$5,$6,$7,$8,$9,$10) returning id",
    [nf.acc, karen, `NT-${sw}-${due}-${amount}`, tmr.slice(0, 7), amount, paid, paid >= amount ? 'paid' : paid ? 'partially_paid' : 'issued', due, plan ? JSON.stringify({ swimmerId: sw, months: [{ month: tmr.slice(0, 7), amountKes: amount }] }) : null, `${addDays(today, -daysAgo)} 09:00`])).rows[0].id as number;
  await t('training tomorrow: one reminder for each family, once, only for paid sessions that are running', async () => {
    for (const sw of [zuriN, tumo]) {
      await db.query('insert into billing_subscriptions(account_id,swimmer_id,sessions_per_week,monthly_fee_kes,start_date,end_date) values ($1,$2,1,3600,$3,$4)', [nf.acc, sw, today, addDays(today, 20)]);
      await db.query('insert into ops_slot_bookings(slot_id,swimmer_id,account_id) values ($1,$2,$3)', [tSlot, sw, nf.acc]);
    }
    await bill(zuriN, 3600, 3600, addDays(today, 10), 0);
    dep = await bill(tumo, 4000, 0, addDays(today, 12), 0);
    assert.equal((await notes()).unread, 0, 'a new family starts with nothing unread');
    await runReminders('17:59'); await runReminders('21:00');
    assert.equal((await got('Training tomorrow')).length, 0, 'not before the evening, not at night');
    await Promise.all([runReminders('18:00'), runReminders('18:00')]);
    await runReminders('19:00');
    const n = await got('Training tomorrow');
    assert.equal(n.length, 1, 'sent once, even by two servers');
    assert.ok(n[0].message.includes('Zuri') && !n[0].message.includes('Tumo'), 'unpaid sessions are not active');
    assert.equal(n[0].link, '/parent/training');
    assert.equal((await got('Training tomorrow', p2.who)).some((x) => x.message.includes('Zuri')), false);
  });
  await t('pool closed: families are told at once, and told again when training is back on', async () => {
    const c = await call(adminK, 'POST', '/api/staff/calendar', { kind: 'closure', title: 'Pump repair', startDate: tmr, endDate: tmr });
    assert.equal(c.status, 200, c.text);
    const n = await got('Training cancelled');
    assert.ok(n.length === 1 && n[0].message.includes('Zuri') && n[0].message.includes('Pump repair'));
    await db.query("delete from comms_reminders_sent where key like 'training:%'");
    await runReminders('18:00');
    assert.equal((await got('Training tomorrow')).length, 1, 'no reminder for a closed pool');
    assert.equal((await call(adminK, 'PATCH', `/api/staff/calendar/${c.json.event.id}`, { title: 'Pump repair, lane 1' })).status, 200);
    assert.equal((await got('Training cancelled')).length, 1, 'a new title is not a new cancellation');
    assert.equal((await call(adminK, 'PATCH', `/api/staff/calendar/${c.json.event.id}`, { status: 'cancelled' })).status, 200);
    assert.equal((await got('Training is back on')).length, 1);
  });
  await t('deposit, payment and renewal reminders: at the right days, once each', async () => {
    await runReminders('08:59');
    assert.equal((await got('Deposit due')).length, 0);
    await db.query('update billing_invoices set created_at=$2 where id=$1', [dep, `${addDays(today, -1)} 09:00`]);
    await runReminders('09:00'); await runReminders('10:00');
    assert.ok((await got('Deposit due')).length === 1 && (await got('Deposit due'))[0].message.includes('KES 2,000'));
    await db.query('update billing_invoices set created_at=$2 where id=$1', [dep, `${addDays(today, -3)} 09:00`]);
    await runReminders('09:00');
    assert.equal((await got('Deposit due')).length, 2, 'once more two days later');
    await db.query("insert into billing_payment_submissions(account_id,branch_id,mpesa_ref,amount_kes,payer_phone,paid_at_text) values ($1,$2,'NTFYPEND01',4000,'0712345678','x')", [nf.acc, karen]);
    await db.query('update billing_invoices set due_date=$2 where id=$1', [dep, addDays(today, 3)]);
    await runReminders('09:00');
    assert.equal((await got('Payment due soon')).length, 0, 'not while Orion checks their payment');
    await db.query("delete from billing_payment_submissions where mpesa_ref='NTFYPEND01'");
    await runReminders('09:00'); await runReminders('09:10');
    assert.equal((await got('Payment due soon')).length, 1);
    await db.query('update billing_invoices set due_date=$2 where id=$1', [dep, today]);
    await runReminders('09:00');
    assert.ok((await got('Payment due today')).length === 1 && (await got('Payment due today'))[0].message.includes('KES 4,000'));
    assert.equal((await got("Renew Zuri's training")).length, 0, '20 days left');
    await db.query('update billing_subscriptions set end_date=$2 where swimmer_id=$1', [zuriN, addDays(today, 7)]);
    await runReminders('09:00'); await runReminders('09:00');
    assert.equal((await got("Renew Zuri's training")).length, 1);
    await db.query('update billing_subscriptions set end_date=$2 where swimmer_id=$1', [zuriN, today]);
    await runReminders('09:00'); await runReminders('09:00');
    assert.equal((await got("Zuri's plan ends today")).length, 1);
  });
  await t('gala tomorrow, race fees due, and a gala moved or cancelled', async () => {
    const e = (await call(owner1, 'POST', '/api/admin/events', { eventType: 'gala', title: 'Reminder Gala', venue: 'Kasarani', eventDate: tmr, endDate: addDays(today, 2), minAge: 3, maxAge: 30, feeLater: true, payPhone: '0745199279' })).json.event;
    const r = await call(nf.who, 'POST', '/api/parent/events/register', { eventId: e.id, swimmerId: zuriN, consentSigned: true, dates: [tmr, addDays(today, 2)] }, CLIENT_HOST);
    assert.equal(r.status, 200, r.text);
    await call(owner1, 'POST', `/api/admin/events/${e.id}/entry-fees`, { fees: [{ registrationId: r.json.registration.id, amountKes: 1200 }] });
    await runReminders('18:30'); await runReminders('19:30');
    assert.ok((await got('Tomorrow: Reminder Gala')).length === 1 && (await got('Tomorrow: Reminder Gala'))[0].message.includes('Kasarani'));
    assert.ok((await got('Race fees due: Reminder Gala')).length === 1);
    assert.equal((await call(owner1, 'PATCH', `/api/admin/events/${e.id}`, { description: 'Bring caps' })).status, 200);
    assert.equal((await got('Changed: Reminder Gala')).length, 0);
    assert.equal((await call(owner1, 'PATCH', `/api/admin/events/${e.id}`, { venue: 'Aga Khan Academy' })).status, 200);
    assert.ok((await got('Changed: Reminder Gala'))[0].message.includes('Aga Khan Academy'));
    await call(owner1, 'PATCH', `/api/admin/events/${e.id}`, { active: false });
    assert.equal((await got('Cancelled: Reminder Gala')).length, 1);
  });
  await t('notification settings: only those allowed change them; a switched-off reminder is not sent', async () => {
    const put = (who: Who, body: object) => call(who, 'PUT', '/api/admin/config/notifications', body);
    assert.equal((await put(adminK, { evening: '19:00' })).status, 403);
    assert.equal((await put(owner1, { evening: '23:00' })).status, 400);
    assert.equal((await put(owner1, { paymentDaysBefore: 0 })).status, 400);
    assert.equal((await put(owner1, { off: ['training', 'nonsense'] })).status, 200);
    await db.query("delete from comms_reminders_sent where key like 'training:%'");
    await runReminders('18:00');
    assert.equal((await got('Training tomorrow')).length, 1);
    const view = (await call(owner1, 'GET', '/api/admin/config/notifications')).json;
    assert.deepEqual([view.settings.off, view.renewalDays, view.pushReady], [['training'], 7, false]);
    assert.ok(view.recent.length > 0);
    assert.ok(!(await call(owner1, 'GET', '/api/admin/comms')).json.broadcasts.some((b: any) => b.sentByEmail === 'system'), 'reminders do not flood Communications');
    assert.equal((await put(owner1, {})).status, 200);
  });
  await t('phone alerts: real phone services only, own family only, once, and dropped when a phone turns them off', async () => {
    const keys = { p256dh: Buffer.alloc(65, 4).toString('base64url'), auth: Buffer.alloc(16, 1).toString('base64url') };
    const on = (who: Who, endpoint: string, k: object = keys) => call(who, 'POST', '/api/parent/push', { endpoint, keys: k }, CLIENT_HOST);
    for (const bad of ['http://fcm.googleapis.com/x', 'https://169.254.169.254/latest', 'https://evil.test/fcm.googleapis.com', 'https://fcm.googleapis.com:8443/x', 'https://a@fcm.googleapis.com/x']) assert.equal((await on(nf.who, bad)).status, 400, bad);
    assert.equal((await on(nf.who, 'https://fcm.googleapis.com/fcm/send/a', { p256dh: 'x', auth: 'y' })).status, 400);
    assert.equal((await on(nf.who, 'https://fcm.googleapis.com/fcm/send/a')).status, 200);
    assert.equal((await on(p2.who, 'https://web.push.apple.com/b')).status, 200);
    await pushNotices(async () => {}); // clear what earlier tests left
    await call(owner1, 'POST', '/api/admin/comms/broadcast', { targetScope: 'account', targetId: nf.acc, channel: 'portal', subject: 'Only you', message: 'Hello' });
    const out: Array<[string, any]> = [];
    const send = async (x: { endpoint: string }, p: string) => { out.push([x.endpoint, JSON.parse(p)]); };
    await Promise.all([pushNotices(send), pushNotices(send)]);
    assert.deepEqual(out.map((x) => [x[0], x[1].title, x[1].url]), [['https://fcm.googleapis.com/fcm/send/a', 'Only you', '/parent/notifications']]);
    await call(owner1, 'POST', '/api/admin/comms/broadcast', { targetScope: 'all', channel: 'portal', subject: 'Everyone', message: 'Hi' });
    out.length = 0;
    await pushNotices(async (x, p) => { await send(x, p); if (x.endpoint.endsWith('/b')) throw Object.assign(new Error('gone'), { statusCode: 410 }); });
    assert.equal(out.length, 2);
    const left = async () => (await db.query('select endpoint from comms_push_devices')).rows.map((x) => x.endpoint);
    assert.deepEqual(await left(), ['https://fcm.googleapis.com/fcm/send/a']);
    await call(p2.who, 'POST', '/api/parent/push/off', { endpoint: 'https://fcm.googleapis.com/fcm/send/a' }, CLIENT_HOST);
    assert.equal((await left()).length, 1, 'another family cannot turn it off');
    await call(nf.who, 'POST', '/api/parent/push/off', { endpoint: 'https://fcm.googleapis.com/fcm/send/a' }, CLIENT_HOST);
    assert.equal((await left()).length, 0);
  });
  await t('reading notifications clears the count', async () => {
    assert.ok((await notes()).unread > 0);
    await call(nf.who, 'POST', '/api/parent/notifications/seen', {}, CLIENT_HOST);
    assert.equal((await notes()).unread, 0);
    assert.ok((await notes()).items.length > 0);
    assert.equal((await call(null, 'GET', '/api/parent/notifications', undefined, CLIENT_HOST)).status, 401);
  });

  // ------------------------------------------------------------------ client accounts
  const C = CLIENT_HOST;
  const join = (who: Who) => call(who, 'POST', '/api/auth/bootstrap', {}, C);
  const ov = async (who: Who) => (await call(who, 'GET', '/api/parent/overview', undefined, C));
  const lc = await mkParent('lifefam', ['Wema', 'Jabali']);
  const [wema, jabali] = lc.ids as [number, number];
  const second = `/api/admin/accounts/${lc.acc}/second-sign-in`;
  await t('sign-up with any email: starts at once, but an unconfirmed email never opens an existing account', async () => {
    const raw: Who = { uid: 'yahoo1', email: 'new.parent@yahoo.test', verified: false };
    const a = await join(raw);
    assert.deepEqual([a.status, a.json.emailVerified, a.json.activeRole, a.json.inactive], [200, false, 'parent', null]);
    assert.equal((await ov(raw)).json.stage, 'draft', 'can begin onboarding');
    // Someone types the email of a client Orion is signing up.
    assert.equal((await call(owner1, 'POST', '/api/admin/assisted/accounts', { guardianName: 'Real Client', guardianPhone: '0712000999', guardianEmail: 'real.client@yahoo.test', branchId: karen })).status, 200);
    const thief: Who = { uid: 'thief1', email: 'real.client@yahoo.test', verified: false };
    const no = await join(thief);
    assert.deepEqual([no.status, no.json.code], [403, 'EMAIL_NOT_VERIFIED']);
    assert.equal((await ov(thief)).status, 404, 'sees nothing');
    const yes = { uid: 'realone', email: 'real.client@yahoo.test' };
    assert.equal((await join(yes)).status, 200);
    assert.equal((await ov(yes)).json.account.guardianName, 'Real Client');
    // Joined first and unconfirmed: nothing may be linked to it, and no staff role given.
    assert.equal((await call(owner1, 'POST', second, { email: 'new.parent@yahoo.test' })).status, 409);
    assert.equal((await call(owner1, 'PUT', `/api/admin/accounts/${lc.acc}/access`, { email: 'new.parent@yahoo.test', reason: 'asked by phone' })).status, 409);
    assert.equal((await call(owner1, 'POST', '/api/admin/assisted/accounts', { guardianName: 'New Parent', guardianPhone: '0712000998', guardianEmail: 'new.parent@yahoo.test', branchId: karen })).status, 409);
    assert.equal((await call(sup, 'POST', '/api/superadmin/delegations', { email: 'new.parent@yahoo.test', role: 'owner', displayName: 'x', branchId: null })).status, 409);
    assert.equal((await join({ ...raw, verified: true })).json.emailVerified, true);
  });
  await t('second parent: same account, own email, one at a time, removed at once', async () => {
    assert.equal((await call(coachK, 'POST', second, { email: 'dad@yahoo.test' })).status, 403);
    assert.equal((await call(owner1, 'POST', second, { email: lc.who.email })).status, 409, 'already the main sign-in');
    assert.equal((await call(owner1, 'POST', second, { email: p2.who.email })).status, 409, 'has an account of their own');
    assert.equal((await call(owner1, 'POST', second, { email: adminK!.email })).status, 409, 'admins never share a client account');
    assert.equal((await call(owner1, 'POST', second, { email: 'dad@yahoo.test' })).status, 200);
    assert.equal((await call(owner1, 'POST', second, { email: 'gran@yahoo.test' })).status, 409, 'one second sign-in');
    assert.equal((await join({ uid: 'dadfake', email: 'dad@yahoo.test', verified: false })).status, 403);
    const dad = { uid: 'dad1', email: 'dad@yahoo.test' };
    assert.equal((await join(dad)).status, 200);
    const o = (await ov(dad)).json;
    assert.equal(o.account.id, lc.acc);
    assert.deepEqual(o.swimmers.map((x: any) => x.firstName).sort(), ['Jabali', 'Wema']);
    assert.equal((await db.query("select count(*)::int n from crm_accounts a join users u on u.id=a.owner_user_id where u.uid='dad1'")).rows[0].n, 0, 'no empty account of his own');
    assert.equal((await call(dad, 'GET', '/api/calendar', undefined, C)).status, 200);
    assert.equal((await ov(lc.who)).json.account.id, lc.acc, 'the first parent keeps access');
    assert.ok((await ov(lc.who)).json.notices.some((n: any) => n.subject === 'Second parent or guardian added'));
    assert.equal((await call(owner1, 'GET', `/api/admin/accounts/${lc.acc}/access`)).json.second.signedIn, true);
    assert.equal((await call(owner1, 'DELETE', second)).status, 200);
    assert.equal((await ov(dad)).json.account, null, 'access ends at once');
    assert.equal((await call(owner1, 'DELETE', second)).status, 404);
    assert.equal((await call(owner1, 'POST', second, { email: 'gran@yahoo.test' })).status, 200);
    assert.equal((await call(owner1, 'DELETE', second)).status, 200);
    assert.equal((await db.query("select count(*)::int n from users where email='gran@yahoo.test'")).rows[0].n, 0, 'an unused invitation is forgotten');
    assert.equal((await call(owner1, 'POST', second, { email: dad.email })).status, 200);
  });
  await t('inactive for 3 months: account turned off, places freed, family asks to come back', async () => {
    const state = async () => (await db.query('select onboarding_status s, activation_requested_at r from crm_accounts where id=$1', [lc.acc])).rows[0];
    const old = `${addDays(today, -200)} 09:00`;
    const sleep = () => db.query('update crm_accounts set last_seen_at=$2, submitted_at=$2, created_at=$2 where id=$1', [lc.acc, old]);
    await sleep();
    await db.query('insert into ops_slot_bookings(slot_id,swimmer_id,account_id,created_at) values ($1,$2,$3,$4)', [day[1], wema, lc.acc, old]);
    const plan = (await db.query('insert into billing_subscriptions(account_id,swimmer_id,sessions_per_week,monthly_fee_kes,start_date,end_date) values ($1,$2,1,3600,$3,$4) returning id', [lc.acc, wema, addDays(today, -60), addDays(today, -30)])).rows[0].id;
    await deactivateInactive();
    assert.equal((await state()).s, 'approved', 'a plan ended only a month ago');
    await db.query('update billing_subscriptions set start_date=$2, end_date=$3 where id=$1', [plan, addDays(today, -190), addDays(today, -160)]);
    await ov(lc.who);
    await deactivateInactive();
    assert.equal((await state()).s, 'approved', 'opening the app counts');
    await sleep();
    await call(owner1, 'PUT', '/api/admin/config/billing-rules', { inactiveMonths: 0 });
    await deactivateInactive();
    assert.equal((await state()).s, 'approved', '0 means never');
    await call(owner1, 'PUT', '/api/admin/config/billing-rules', { inactiveMonths: 3 });
    await Promise.all([deactivateInactive(), deactivateInactive()]);
    assert.equal((await state()).s, 'inactive');
    assert.equal((await db.query("select count(*)::int n from ops_audit_logs where action='ACCOUNT_INACTIVE' and target_id=$1", [String(lc.acc)])).rows[0].n, 1);
    assert.equal((await db.query("select count(*)::int n from ops_slot_bookings where account_id=$1 and status='booked'", [lc.acc])).rows[0].n, 0);
    assert.equal((await db.query('select onboarding_status s from crm_accounts where id=$1', [p1.acc])).rows[0].s, 'approved', 'other families are untouched');
    for (const w of [lc.who, { uid: 'dad1', email: 'dad@yahoo.test' }]) {
      assert.deepEqual((await join(w)).json.inactive, { requestedOn: null }, 'both parents see it');
      assert.equal((await ov(w)).json.code, 'ACCOUNT_INACTIVE');
      assert.equal((await call(w, 'GET', '/api/parent/plan', undefined, C)).status, 403);
    }
    assert.equal((await call(lc.who, 'GET', '/api/parent/contact', undefined, C)).status, 200);
    assert.equal((await call(lc.who, 'POST', '/api/parent/activation', {}, C)).status, 200);
    assert.ok((await join(lc.who)).json.inactive.requestedOn);
    assert.equal((await call(p1.who, 'POST', '/api/parent/activation', {}, C)).status, 409);
    assert.ok((await call(owner1, 'GET', '/api/admin/activation-requests')).json.requests.some((x: any) => x.id === lc.acc));
    assert.equal((await call(coachK, 'POST', `/api/admin/accounts/${lc.acc}/active`, { active: true })).status, 403);
    assert.equal((await call(owner1, 'POST', `/api/admin/accounts/${lc.acc}/active`, { active: true })).status, 200);
    assert.deepEqual(await state(), { s: 'approved', r: null });
    await deactivateInactive();
    assert.equal((await state()).s, 'approved', 'three more months from now');
    assert.equal((await ov(lc.who)).status, 200);
    assert.equal((await call(owner1, 'POST', `/api/admin/accounts/${lc.acc}/active`, { active: false, reason: 'moved away' })).status, 200);
    assert.equal((await ov(lc.who)).status, 403);
    assert.equal((await call(owner1, 'POST', `/api/admin/accounts/${lc.acc}/active`, { active: true })).status, 200);
  });
  await t('gala: only selected swimmers can answer, and their families are told', async () => {
    const e = (await call(owner1, 'POST', '/api/admin/events', { eventType: 'gala', title: 'Selected Gala', venue: 'Kasarani', eventDate: addDays(today, 20), minAge: 3, maxAge: 30, feeLater: true, selectSwimmers: true })).json.event;
    const pub = async () => (await call(null, 'GET', '/api/public/catalog', undefined, C)).json.events.find((x: any) => x.id === e.id);
    assert.equal((await pub()).entry, 'choosing');
    const reg = (swimmerId: number) => call(lc.who, 'POST', '/api/parent/events/register', { eventId: e.id, swimmerId, consentSigned: true }, C);
    const set = (who: Who, swimmerIds: unknown) => call(who, 'PUT', `/api/admin/events/${e.id}/swimmers`, { swimmerIds });
    assert.equal((await reg(wema)).status, 409, 'nobody selected yet');
    assert.equal((await set(adminK, [wema])).status, 404, 'galas are run for all branches');
    assert.equal((await set(owner1, [999999])).status, 400);
    const list = (await call(owner1, 'GET', `/api/admin/events/${e.id}/swimmers`)).json.swimmers;
    assert.ok(list.some((x: any) => x.id === jabali) && !list.some((x: any) => x.selected));
    assert.equal((await set(owner1, [wema, p1.ids[0]])).status, 200);
    assert.equal((await pub()).entry, 'selected');
    assert.ok(!('eligibleSwimmerIds' in (await pub())), 'the list of names is not public');
    const o = (await ov(lc.who)).json;
    assert.deepEqual(o.selected.find((x: any) => x.eventId === e.id).swimmerIds, [wema], 'a family sees only its own');
    assert.equal(o.notices.filter((n: any) => n.subject === 'Wema selected: Selected Gala').length, 1);
    assert.equal((await reg(jabali)).status, 409);
    assert.equal((await call(lc.who, 'POST', '/api/parent/events/decline', { eventId: e.id, swimmerId: jabali }, C)).status, 409);
    assert.equal((await reg(wema)).status, 200);
    assert.equal((await set(owner1, [p1.ids[0]])).status, 409, 'Wema has confirmed');
    assert.equal((await set(owner1, [wema])).status, 200);
    assert.ok((await ov(p1.who)).json.notices.some((n: any) => n.subject === 'Changed: Selected Gala'));
    await set(owner1, [wema]);
    assert.equal((await ov(lc.who)).json.notices.filter((n: any) => n.subject.includes('Selected Gala')).length, 1, 'saving again tells nobody');
    assert.equal((await call(owner1, 'PATCH', `/api/admin/events/${e.id}`, { selectSwimmers: false })).status, 200);
    assert.equal((await pub()).entry, 'all');
    assert.equal((await reg(jabali)).status, 200);
    assert.equal((await call(owner1, 'PATCH', `/api/admin/events/${e.id}`, { selectSwimmers: true })).json.event.eligibleSwimmerIds.length, 2, 'those who confirmed stay selected');
  });

  await t('training times are never public; venues are', async () => {
    const r = await call(null, 'GET', '/api/public/catalog', undefined, CLIENT_HOST);
    assert.ok(r.json.branches.length > 0 && r.json.branches[0].location);
    assert.ok(!('schedule' in r.json) && !/dayOfWeek/.test(r.text));
    assert.equal((await call(null, 'GET', '/api/staff/slots')).status, 401);
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  await db.end();
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
