-- Deposits, sessions active only when paid, absences and rollovers.
-- Only adds. Safe to run twice. Run db/hardening.sql afterwards. Charges made before this stay active as they are.
BEGIN;
ALTER TABLE billing_invoices ADD COLUMN IF NOT EXISTS plan_json jsonb;
CREATE TABLE IF NOT EXISTS ops_absences (
  id serial PRIMARY KEY, swimmer_id integer NOT NULL REFERENCES crm_swimmers(id), slot_id integer NOT NULL REFERENCES ops_slots(id), branch_id integer NOT NULL REFERENCES core_branches(id),
  session_date text NOT NULL, month_sessions integer NOT NULL, status text NOT NULL DEFAULT 'active', by_staff boolean NOT NULL DEFAULT false, created_by_email text NOT NULL, created_at timestamp NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS ops_rollover_bookings (
  id serial PRIMARY KEY, swimmer_id integer NOT NULL REFERENCES crm_swimmers(id), slot_id integer NOT NULL REFERENCES ops_slots(id),
  session_date text NOT NULL, from_month text NOT NULL, status text NOT NULL DEFAULT 'active', created_by_email text NOT NULL, created_at timestamp NOT NULL DEFAULT now());
COMMIT;
