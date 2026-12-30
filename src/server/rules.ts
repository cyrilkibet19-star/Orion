import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { orgSettings } from '../db/schema.ts';
import { DEFAULT_BILLING_RULES, validateBillingRules, type BillingRules } from '../shared/billing.ts';

export async function loadBillingRules(q: Pick<typeof db, 'select'> = db): Promise<BillingRules> {
  const row = (await q.select().from(orgSettings).where(eq(orgSettings.key, 'billing')))[0];
  const v = validateBillingRules(row?.value ?? {});
  return v.ok ? v.value : DEFAULT_BILLING_RULES;
}
