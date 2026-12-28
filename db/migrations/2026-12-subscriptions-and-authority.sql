-- Subscriptions, slot approval, waivers, credit, camps, uploads and the authority matrix.
-- Additive and idempotent; safe to run twice. Run it, then run db/hardening.sql again.
BEGIN;
ALTER TABLE crm_swimmers ADD COLUMN IF NOT EXISTS programme_id integer;
ALTER TABLE crm_swimmers ADD COLUMN IF NOT EXISTS plan_wish jsonb;
ALTER TABLE billing_invoices ADD COLUMN IF NOT EXISTS waived_kes integer NOT NULL DEFAULT 0;
ALTER TABLE billing_payment_submissions ADD COLUMN IF NOT EXISTS allocations_json jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE billing_payment_submissions ADD COLUMN IF NOT EXISTS credit_kes integer NOT NULL DEFAULT 0;
-- Payments verified before this version were applied to one invoice in full.
UPDATE billing_payment_submissions SET allocations_json = jsonb_build_array(jsonb_build_object('invoiceId', allocated_invoice_id, 'amountKes', amount_kes))
  WHERE status = 'verified' AND allocated_invoice_id IS NOT NULL AND allocations_json = '[]'::jsonb AND credit_kes = 0;
ALTER TABLE events_galas ALTER COLUMN branch_id DROP NOT NULL;
ALTER TABLE events_galas ALTER COLUMN capacity DROP NOT NULL;
ALTER TABLE events_galas ALTER COLUMN capacity DROP DEFAULT;
ALTER TABLE events_galas ALTER COLUMN venue SET DEFAULT '';
ALTER TABLE events_galas ADD COLUMN IF NOT EXISTS end_date text;
ALTER TABLE events_galas ADD COLUMN IF NOT EXISTS sessions_json jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE events_galas ADD COLUMN IF NOT EXISTS training_days jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE events_galas ADD COLUMN IF NOT EXISTS weekly_fee_kes integer;
ALTER TABLE events_galas ADD COLUMN IF NOT EXISTS walk_in_fee_kes integer;
ALTER TABLE events_galas ADD COLUMN IF NOT EXISTS flyer_url text NOT NULL DEFAULT '';
ALTER TABLE events_registrations ADD COLUMN IF NOT EXISTS session_name text NOT NULL DEFAULT '';
ALTER TABLE events_registrations ADD COLUMN IF NOT EXISTS dates_json jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE ops_slots ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'regular';
ALTER TABLE ops_slot_bookings ADD COLUMN IF NOT EXISTS confirmation text NOT NULL DEFAULT 'confirmed';
ALTER TABLE ops_slot_bookings ADD COLUMN IF NOT EXISTS starts_on text;
ALTER TABLE ops_slot_bookings ADD COLUMN IF NOT EXISTS ends_on text;
ALTER TABLE core_memberships ADD COLUMN IF NOT EXISTS grants jsonb NOT NULL DEFAULT '{}'::jsonb;
CREATE TABLE IF NOT EXISTS core_role_grants (
  id serial PRIMARY KEY, role text NOT NULL, capability text NOT NULL, granted boolean NOT NULL,
  updated_by_email text NOT NULL DEFAULT '', updated_at timestamp NOT NULL DEFAULT now());
CREATE UNIQUE INDEX IF NOT EXISTS uq_role_grant ON core_role_grants (role, capability);
CREATE TABLE IF NOT EXISTS billing_subscriptions (
  id serial PRIMARY KEY, account_id integer NOT NULL REFERENCES crm_accounts(id), swimmer_id integer NOT NULL REFERENCES crm_swimmers(id),
  sessions_per_week integer NOT NULL, monthly_fee_kes integer NOT NULL, start_date text NOT NULL, end_date text NOT NULL,
  status text NOT NULL DEFAULT 'active', renewal_notified_at timestamp, created_by_email text NOT NULL DEFAULT '', created_at timestamp NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS billing_waivers (
  id serial PRIMARY KEY, account_id integer NOT NULL REFERENCES crm_accounts(id), invoice_id integer REFERENCES billing_invoices(id),
  amount_kes integer NOT NULL, reason text NOT NULL, status text NOT NULL DEFAULT 'proposed', proposed_by_uid text NOT NULL, proposed_by_email text NOT NULL,
  decided_by_email text NOT NULL DEFAULT '', decided_at timestamp, allocations_json jsonb NOT NULL DEFAULT '[]'::jsonb, created_at timestamp NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS media_files (
  key text PRIMARY KEY, mime text NOT NULL, size_bytes integer NOT NULL, data_base64 text NOT NULL, uploaded_by_email text NOT NULL, created_at timestamp NOT NULL DEFAULT now());
COMMIT;
