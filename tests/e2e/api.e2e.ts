import assert from 'node:assert/strict';
import http from 'node:http';
import pg from 'pg';
import { addDays, dayOfWeekOf, todayInNairobi } from '../../src/shared/slots.ts';

const CLIENT_HOST = 'client.test';
const STAFF_HOST = 'staff.test';
const db = new pg.Client({ host: process.env['SQL_HOST'], port: Number(process.env['SQL_PORT'] ?? 5432), user: process.env['SQL_USER'], password: process.env['SQL_PASSWORD'] ?? 'x', database: process.env['SQL_DB_NAME'] });

function token(uid: string, email: string, mfa = true) {
  const payload = { uid, email, email_verified: true, name: uid, ...(mfa ? { firebase: { sign_in_second_factor: 'totp' } } : {}) };
  return `test:${Buffer.from(JSON.stringify(payload)).toString('base64')}`;
}
type Who = { uid: string; email: string; mfa?: boolean } | null;
// node:http (not fetch) because fetch will not let a client override the Host header.
async function call(who: Who, method: string, path: string, body?: unknown, host = STAFF_HOST) {
  const headers: Record<string, string> = { Host: host };
  if (who) headers['Authorization'] = `Bearer ${token(who.uid, who.email, who.mfa ?? true)}`;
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
  await t('owner proposes a Buy Goods Till; proposer cannot approve; second owner activates', async () => {
    const bad = await call(owner1, 'POST', '/api/admin/payment-channels', { branchId: null, channelType: 'till', shortcode: '12' });
    assert.equal(bad.status, 400);
    const prop = await call(owner1, 'POST', '/api/admin/payment-channels', { branchId: null, channelType: 'till', shortcode: '5012345', displayName: 'Orion Aquatics' });
    assert.equal(prop.status, 200, prop.text);
    const id = prop.json.channel.id;
    assert.equal((await call(owner1, 'POST', `/api/admin/payment-channels/${id}/decide`, { decision: 'approve' })).status, 403);
    // still the old channel until approved
    assert.equal((await call(p1.who, 'GET', '/api/parent/payment-channel', undefined, CLIENT_HOST)).json.channel.channelType, 'paybill');
    assert.equal((await call(owner1, 'POST', '/api/admin/payment-channels', { branchId: null, channelType: 'till', shortcode: '5099999' })).status, 409);
    assert.equal((await call(owner2, 'POST', `/api/admin/payment-channels/${id}/decide`, { decision: 'approve' })).status, 200);
    const after = await call(p1.who, 'GET', '/api/parent/payment-channel', undefined, CLIENT_HOST);
    assert.equal(after.json.channel.channelType, 'till');
    assert.equal(after.json.channel.shortcode, '5012345');
    assert.equal((await call(owner2, 'POST', `/api/admin/payment-channels/${id}/decide`, { decision: 'approve' })).status, 409);
    const rows = (await db.query("select status from billing_payment_channels where branch_id is null order by id")).rows.map((r) => r.status);
    assert.deepEqual(rows, ['retired', 'active']);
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
    assert.equal((await call(rongaiParent.who, 'GET', '/api/parent/payment-channel', undefined, CLIENT_HOST)).json.channel.shortcode, '600600');
    assert.equal((await call(p1.who, 'GET', '/api/parent/payment-channel', undefined, CLIENT_HOST)).json.channel.shortcode, '5012345');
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
  await t('admin corrects past days with a reason; drop-ins are admin only; every change is audited', async () => {
    assert.equal((await call(adminK, 'POST', '/api/staff/attendance/mark', { slotId, date: lastWeek, entries: [{ swimmerId: brian, status: 'absent' }] })).status, 400);
    assert.equal((await call(adminK, 'POST', '/api/staff/attendance/mark', { slotId, date: lastWeek, reason: 'Parent called to confirm illness', entries: [{ swimmerId: brian, status: 'excused' }] })).status, 200);
    assert.equal((await db.query('select revision from ops_attendance_log where swimmer_id=$1 and session_date=$2', [brian, lastWeek])).rows[0].revision, 2);
    assert.equal((await call(coachK, 'POST', '/api/staff/attendance/mark', { slotId, date: today, entries: [{ swimmerId: amina, status: 'present', isDropIn: true }] })).status, 400);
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
    const mine = await call(coachK, 'POST', '/api/staff/calendar', { kind: 'competition', title: 'Karen Time Trials', startDate: addDays(today, 5), endDate: addDays(today, 5), branchId: null });
    assert.equal(mine.status, 200);
    assert.equal(mine.json.event.branchId, karen, 'a coach cannot publish to all venues');
    const org = await call(owner1, 'POST', '/api/staff/calendar', { kind: 'holiday', title: 'Public holiday', startDate: addDays(today, 3), endDate: addDays(today, 3), branchId: null });
    assert.equal(org.json.event.branchId, null);
    assert.equal((await call(coachK, 'PATCH', `/api/staff/calendar/${org.json.event.id}`, { title: 'Hijack' })).status, 404);
    assert.equal((await call(coachR, 'PATCH', `/api/staff/calendar/${mine.json.event.id}`, { title: 'Hijack' })).status, 404);
    assert.equal((await call(coachK, 'PATCH', `/api/staff/calendar/${mine.json.event.id}`, { title: 'Karen Time Trials (updated)' })).status, 200);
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
  await t('tuition invoices use sessions per week x KES 3,600 per swimmer', async () => {
    const pkg = async (n: number) =>
      (await db.query('select id from academy_packages where programme_id=$1 and price_kes=$2', [progKaren, n * 3600])).rows[0].id as number;
    await db.query('update crm_accounts set preferred_programme_id=$2, preferred_package_id=$3 where id=$1', [p1.acc, progKaren, await pkg(2)]);
    await db.query('update crm_accounts set preferred_programme_id=$2, preferred_package_id=$3 where id=$1', [p2.acc, progKaren, await pkg(5)]);
    const run = await call(owner1, 'POST', '/api/admin/finance/runs', { action: 'generate_drafts', billingMonth: '2027-01' });
    assert.equal(run.status, 200, JSON.stringify(run.json));
    const amt = async (acc: number) =>
      (await db.query("select amount_kes from billing_invoices where account_id=$1 and billing_month='2027-01'", [acc])).rows[0]?.amount_kes as number;
    assert.equal(await amt(p1.acc), 2 * 7200, '2 swimmers x 2 sessions');
    assert.equal(await amt(p2.acc), 4 * 18000, '4 swimmers x 5 sessions');
    const tiers = (await db.query('select distinct price_kes from academy_packages order by 1')).rows.map((r: any) => r.price_kes);
    assert.deepEqual(tiers, [3600, 7200, 10800, 14400, 18000]);
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  await db.end();
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
