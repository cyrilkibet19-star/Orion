-- Joining t-shirt, shop payments, payment methods, pool fee tracking and policies.
-- Only adds. Safe to run twice. Run db/hardening.sql afterwards.
BEGIN;
ALTER TABLE crm_swimmers ADD COLUMN IF NOT EXISTS kit_wish jsonb;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'commerce_products' AND column_name = 'joining_tee') THEN
    ALTER TABLE commerce_products ADD COLUMN joining_tee boolean NOT NULL DEFAULT false;
    UPDATE commerce_products SET joining_tee = true WHERE name ~* 't[- ]?shirt';
  END IF;
END $$;
ALTER TABLE commerce_orders ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'shop';
ALTER TABLE commerce_orders ADD COLUMN IF NOT EXISTS contact_phone text NOT NULL DEFAULT '';
ALTER TABLE commerce_orders ADD COLUMN IF NOT EXISTS called_at timestamp;
ALTER TABLE commerce_orders ADD COLUMN IF NOT EXISTS called_by_email text NOT NULL DEFAULT '';
ALTER TABLE commerce_orders ADD COLUMN IF NOT EXISTS paid_method text NOT NULL DEFAULT '';
ALTER TABLE commerce_orders ADD COLUMN IF NOT EXISTS paid_ref text NOT NULL DEFAULT '';
ALTER TABLE commerce_orders ADD COLUMN IF NOT EXISTS paid_at timestamp;
ALTER TABLE commerce_orders ADD COLUMN IF NOT EXISTS paid_by_email text NOT NULL DEFAULT '';
ALTER TABLE billing_payment_channels ADD COLUMN IF NOT EXISTS visible boolean NOT NULL DEFAULT true;
ALTER TABLE billing_payment_channels ADD COLUMN IF NOT EXISTS bank_name text NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS pool_fee_logs (
  id serial PRIMARY KEY, swimmer_id integer NOT NULL REFERENCES crm_swimmers(id), branch_id integer NOT NULL REFERENCES core_branches(id),
  kind text NOT NULL, days integer NOT NULL DEFAULT 1, start_date text NOT NULL, amount_kes integer, reference text NOT NULL DEFAULT '', note text NOT NULL DEFAULT '',
  recorded_by_email text NOT NULL, created_at timestamp NOT NULL DEFAULT now(), voided_at timestamp, voided_by_email text NOT NULL DEFAULT '', void_reason text NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS policy_versions (
  id serial PRIMARY KEY, version integer NOT NULL CONSTRAINT policy_versions_version_unique UNIQUE, sections_json jsonb NOT NULL, figures_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  change_note text NOT NULL DEFAULT '', published_by_email text NOT NULL, published_at timestamp NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS policy_reads (
  id serial PRIMARY KEY, account_id integer NOT NULL REFERENCES crm_accounts(id), version integer NOT NULL, read_at timestamp NOT NULL DEFAULT now());
CREATE UNIQUE INDEX IF NOT EXISTS uq_policy_read ON policy_reads (account_id, version);
COMMIT;
