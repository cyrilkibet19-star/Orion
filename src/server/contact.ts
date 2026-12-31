import type { Express } from 'express';
import { eq, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { opsAuditLogs, orgSettings } from '../db/schema.ts';
import { DEFAULT_CONTACT, validateContact, type Contact } from '../shared/contact.ts';
import { can, route, type Deps } from './deps.ts';
import { HttpError } from './money.ts';

export async function loadContact(): Promise<Contact> {
  const row = (await db.select().from(orgSettings).where(eq(orgSettings.key, 'contact')))[0];
  const v = validateContact(row?.value ?? DEFAULT_CONTACT);
  return v.ok ? v.value : DEFAULT_CONTACT;
}
/** The numbers families call. Admins change them in Settings and every client screen follows. */
export function registerContactRoutes(app: Express, d: Deps) {
  route(app, 'get', '/api/parent/contact', 'Failed to load contact details.', async (_req, res) => { res.json({ contact: await loadContact() }); });
  route(app, 'get', '/api/admin/config/contact', 'Failed to load contact details.', async (req, res) => {
    const ctx = await d.requireAdmin(req, res);
    if (ctx) res.json({ contact: await loadContact(), canEdit: can(ctx.active, 'config:contact') });
  });
  route(app, 'put', '/api/admin/config/contact', 'Failed to save contact details.', async (req, res) => {
    const ctx = await d.requireAdmin(req, res, 'config:contact');
    if (!ctx) return;
    const before = await loadContact();
    const v = validateContact(req.body);
    if (!v.ok) throw new HttpError(400, v.error);
    await db.insert(orgSettings).values({ key: 'contact', value: v.value, updatedByEmail: ctx.user.email })
      .onConflictDoUpdate({ target: orgSettings.key, set: { value: v.value, updatedByEmail: ctx.user.email, updatedAt: sql`now()` } });
    await db.insert(opsAuditLogs).values(d.auditRow(req, ctx.user.email, 'CONTACT_UPDATED', 'org_settings', 'contact', `Phone ${before.phone} -> ${v.value.phone}; WhatsApp ${before.whatsapp || 'none'} -> ${v.value.whatsapp || 'none'}`));
    res.json({ ok: true, contact: v.value });
  });
}
