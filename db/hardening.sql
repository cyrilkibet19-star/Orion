-- ORION AQUATICS: database hardening. Safe to re-run. Back up first.
-- Apply:  psql "$DATABASE_URL" -f db/hardening.sql
BEGIN;

-- 1. The audit log is append-only.
CREATE OR REPLACE FUNCTION orion_block_audit_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'ops_audit_logs is append-only';
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_audit_no_update ON ops_audit_logs;
CREATE TRIGGER trg_audit_no_update
  BEFORE UPDATE OR DELETE ON ops_audit_logs
  FOR EACH ROW EXECUTE FUNCTION orion_block_audit_mutation();

-- 2. Issued invoices are immutable (amount, owner, number, month).
CREATE OR REPLACE FUNCTION orion_lock_issued_invoice() RETURNS trigger AS $$
BEGIN
  IF OLD.status <> 'draft' AND (
       NEW.amount_kes     IS DISTINCT FROM OLD.amount_kes OR
       NEW.account_id     IS DISTINCT FROM OLD.account_id OR
       NEW.invoice_number IS DISTINCT FROM OLD.invoice_number OR
       NEW.billing_month  IS DISTINCT FROM OLD.billing_month) THEN
    RAISE EXCEPTION 'Issued invoices are immutable. Use a credit note or a new invoice.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_invoice_lock ON billing_invoices;
CREATE TRIGGER trg_invoice_lock BEFORE UPDATE ON billing_invoices
  FOR EACH ROW EXECUTE FUNCTION orion_lock_issued_invoice();

-- 3. Money sanity checks.
ALTER TABLE billing_invoices DROP CONSTRAINT IF EXISTS chk_invoice_amounts;
ALTER TABLE billing_invoices ADD CONSTRAINT chk_invoice_amounts
  CHECK (amount_kes >= 0 AND paid_kes >= 0 AND waived_kes >= 0 AND paid_kes + waived_kes <= amount_kes);
ALTER TABLE billing_payment_submissions DROP CONSTRAINT IF EXISTS chk_submission_amount;
ALTER TABLE billing_payment_submissions ADD CONSTRAINT chk_submission_amount CHECK (amount_kes > 0);

-- 4. One live claim per M-Pesa reference (a rejected claim may be resubmitted).
-- If existing data already holds two live claims for one reference the index cannot be created. Resolve
-- them first (reject the duplicate claim in the admin console, or run:
--   UPDATE billing_payment_submissions SET status='rejected' WHERE id IN (<duplicate ids>);)
DO $$
DECLARE dups text;
BEGIN
  SELECT string_agg(mpesa_ref || ' (ids ' || ids || ')', '; ') INTO dups FROM (
    SELECT mpesa_ref, string_agg(id::text, ',' ORDER BY id) AS ids
    FROM billing_payment_submissions WHERE status <> 'rejected'
    GROUP BY mpesa_ref HAVING count(*) > 1) d;
  IF dups IS NOT NULL THEN
    RAISE EXCEPTION 'Duplicate live M-Pesa references must be resolved before hardening: %', dups;
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_active_mpesa_ref
  ON billing_payment_submissions (mpesa_ref) WHERE status <> 'rejected';

-- 5. Pool charges must never join to Orion receivables.
COMMENT ON TABLE billing_venue_fees IS
  'Informational venue charges paid directly to the venue. NEVER join to invoices, payments or revenue.';

-- 6. Signed documents are immutable once signed (content, signer and hash cannot change).
CREATE OR REPLACE FUNCTION orion_lock_signed_form() RETURNS trigger AS $$
BEGIN
  IF OLD.status = 'signed' AND (
       NEW.form_data_json  IS DISTINCT FROM OLD.form_data_json OR
       NEW.signature_image IS DISTINCT FROM OLD.signature_image OR
       NEW.content_hash    IS DISTINCT FROM OLD.content_hash OR
       NEW.signer_name     IS DISTINCT FROM OLD.signer_name) THEN
    RAISE EXCEPTION 'Signed forms are immutable. Submit a new version instead.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DO $$ BEGIN
  IF to_regclass('crm_signed_forms') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_signed_form_lock ON crm_signed_forms;
    CREATE TRIGGER trg_signed_form_lock BEFORE UPDATE ON crm_signed_forms
      FOR EACH ROW EXECUTE FUNCTION orion_lock_signed_form();
    CREATE INDEX IF NOT EXISTS idx_signed_forms_account ON crm_signed_forms (account_id, form_type);
  END IF;
END $$;

-- 7. Indexes for the most common admin queries.
CREATE INDEX IF NOT EXISTS idx_accounts_branch_status ON crm_accounts (branch_id, onboarding_status);
CREATE INDEX IF NOT EXISTS idx_swimmers_account ON crm_swimmers (account_id);
CREATE INDEX IF NOT EXISTS idx_invoices_account_status ON billing_invoices (account_id, status);
CREATE INDEX IF NOT EXISTS idx_invoices_branch_month ON billing_invoices (branch_id, billing_month, status);
CREATE INDEX IF NOT EXISTS idx_submissions_status_created ON billing_payment_submissions (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_submissions_account ON billing_payment_submissions (account_id);
CREATE INDEX IF NOT EXISTS idx_attendance_session ON training_attendance (session_id);
CREATE INDEX IF NOT EXISTS idx_audit_created ON ops_audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_memberships_user ON core_memberships (user_id);

-- 8. Payment channels: at most one ACTIVE and one PENDING channel per venue (NULL venue = organisation default).
--    COALESCE maps the organisation default to 0 so the uniqueness also covers it.
DO $$ BEGIN
  IF to_regclass('billing_payment_channels') IS NOT NULL THEN
    -- One of each kind (Till, Paybill, Send Money, bank) per venue, so families can be shown several.
    DROP INDEX IF EXISTS uq_payment_channel_active;
    DROP INDEX IF EXISTS uq_payment_channel_pending;
    CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_channel_active_type
      ON billing_payment_channels ((COALESCE(branch_id, 0)), channel_type) WHERE status = 'active';
    CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_channel_pending_type
      ON billing_payment_channels ((COALESCE(branch_id, 0)), channel_type) WHERE status = 'pending';
    ALTER TABLE billing_payment_channels DROP CONSTRAINT IF EXISTS chk_channel_type;
    ALTER TABLE billing_payment_channels ADD CONSTRAINT chk_channel_type CHECK (channel_type IN ('till','paybill','send_money','bank'));
    ALTER TABLE billing_payment_channels DROP CONSTRAINT IF EXISTS chk_channel_shortcode;
    ALTER TABLE billing_payment_channels ADD CONSTRAINT chk_channel_shortcode CHECK (
      CASE channel_type WHEN 'send_money' THEN shortcode ~ '^0[17][0-9]{8}$' WHEN 'bank' THEN shortcode ~ '^[0-9]{5,20}$' ELSE shortcode ~ '^[0-9]{5,7}$' END);
    ALTER TABLE billing_payment_channels DROP CONSTRAINT IF EXISTS chk_channel_status;
    ALTER TABLE billing_payment_channels ADD CONSTRAINT chk_channel_status CHECK (status IN ('pending','active','retired','rejected'));
  END IF;
END $$;

-- 9. Slots, bookings, attendance log and calendar: value checks and no double booking.
DO $$ BEGIN
  IF to_regclass('ops_slots') IS NOT NULL THEN
    ALTER TABLE ops_slots DROP CONSTRAINT IF EXISTS chk_slot_values;
    ALTER TABLE ops_slots ADD CONSTRAINT chk_slot_values CHECK (
      day_of_week BETWEEN 0 AND 6 AND capacity BETWEEN 1 AND 60 AND lane_from >= 1 AND lane_to >= lane_from
      AND start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND end_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
      AND end_time > start_time AND status IN ('active','paused','closed'));
    -- Lane clashes are rejected by the database as well as the API (race-proof). Times and dates are
    -- stored as text, so IMMUTABLE helper functions convert them for the exclusion constraint.
    CREATE EXTENSION IF NOT EXISTS btree_gist;
    CREATE OR REPLACE FUNCTION orion_slot_minutes(t text) RETURNS int LANGUAGE sql IMMUTABLE AS
      $f$ SELECT substr(t,1,2)::int * 60 + substr(t,4,2)::int $f$;
    CREATE OR REPLACE FUNCTION orion_slot_date(d text) RETURNS date LANGUAGE sql IMMUTABLE AS
      $f$ SELECT make_date(substr(d,1,4)::int, substr(d,6,2)::int, substr(d,9,2)::int) $f$;
    ALTER TABLE ops_slots DROP CONSTRAINT IF EXISTS ex_slot_lane_clash;
    ALTER TABLE ops_slots ADD CONSTRAINT ex_slot_lane_clash EXCLUDE USING gist (
      branch_id WITH =,
      day_of_week WITH =,
      int4range(orion_slot_minutes(start_time), orion_slot_minutes(end_time)) WITH &&,
      int4range(lane_from, lane_to, '[]') WITH &&,
      daterange(orion_slot_date(effective_from), COALESCE(orion_slot_date(effective_to), 'infinity'::date), '[]') WITH &&
    ) WHERE (status <> 'closed');
  END IF;
  IF to_regclass('ops_slot_bookings') IS NOT NULL THEN
    CREATE UNIQUE INDEX IF NOT EXISTS uq_slot_booking_active
      ON ops_slot_bookings (slot_id, swimmer_id) WHERE status IN ('booked','waitlist');
    ALTER TABLE ops_slot_bookings DROP CONSTRAINT IF EXISTS chk_booking_status;
    ALTER TABLE ops_slot_bookings ADD CONSTRAINT chk_booking_status CHECK (status IN ('booked','waitlist','cancelled'));
    CREATE INDEX IF NOT EXISTS idx_bookings_swimmer ON ops_slot_bookings (swimmer_id);
  END IF;
  IF to_regclass('ops_attendance_log') IS NOT NULL THEN
    ALTER TABLE ops_attendance_log DROP CONSTRAINT IF EXISTS chk_attendance_status;
    ALTER TABLE ops_attendance_log ADD CONSTRAINT chk_attendance_status CHECK (status IN ('present','late','absent','excused'));
    CREATE INDEX IF NOT EXISTS idx_attendance_log_date ON ops_attendance_log (branch_id, session_date DESC);
    CREATE INDEX IF NOT EXISTS idx_attendance_log_swimmer ON ops_attendance_log (swimmer_id, session_date DESC);
  END IF;
  IF to_regclass('ops_calendar_events') IS NOT NULL THEN
    ALTER TABLE ops_calendar_events DROP CONSTRAINT IF EXISTS chk_calendar_values;
    ALTER TABLE ops_calendar_events ADD CONSTRAINT chk_calendar_values CHECK (
      kind IN ('training','competition','assessment','camp','meeting','holiday','closure')
      AND audience IN ('everyone','staff') AND status IN ('active','cancelled') AND end_date >= start_date);
    CREATE INDEX IF NOT EXISTS idx_calendar_dates ON ops_calendar_events (start_date, end_date);
  END IF;
  IF to_regclass('billing_venue_rates') IS NOT NULL THEN
    ALTER TABLE billing_venue_rates DROP CONSTRAINT IF EXISTS chk_venue_rate_values;
    ALTER TABLE billing_venue_rates ADD CONSTRAINT chk_venue_rate_values CHECK (
      amount_kes >= 0 AND basis IN ('per_session','per_month','per_swimmer_month','once'));
    CREATE INDEX IF NOT EXISTS idx_venue_rates_branch ON billing_venue_rates (branch_id) WHERE active;
  END IF;
  IF to_regclass('academy_packages') IS NOT NULL THEN
    ALTER TABLE academy_packages DROP CONSTRAINT IF EXISTS chk_package_values;
    ALTER TABLE academy_packages ADD CONSTRAINT chk_package_values CHECK (price_kes > 0 AND sessions_included > 0);
  END IF;
  IF to_regclass('commerce_products') IS NOT NULL THEN
    ALTER TABLE commerce_products DROP CONSTRAINT IF EXISTS chk_product_price;
    ALTER TABLE commerce_products ADD CONSTRAINT chk_product_price CHECK (price_kes >= 0);
  END IF;
  IF to_regclass('users') IS NOT NULL THEN
    ALTER TABLE users DROP CONSTRAINT IF EXISTS chk_user_status;
    ALTER TABLE users ADD CONSTRAINT chk_user_status CHECK (status IN ('active','disabled','deleted'));
  END IF;
END $$;

-- 10. Plans, waivers, authority matrix, one-off sessions.
DO $$ BEGIN
  IF to_regclass('billing_subscriptions') IS NOT NULL THEN
    ALTER TABLE billing_subscriptions DROP CONSTRAINT IF EXISTS chk_subscription_values;
    ALTER TABLE billing_subscriptions ADD CONSTRAINT chk_subscription_values CHECK (
      sessions_per_week BETWEEN 1 AND 7 AND monthly_fee_kes > 0 AND end_date >= start_date AND status IN ('active','cancelled'));
    -- One swimmer can never hold two overlapping plans, so nobody is charged twice (race-proof).
    ALTER TABLE billing_subscriptions DROP CONSTRAINT IF EXISTS ex_subscription_overlap;
    ALTER TABLE billing_subscriptions ADD CONSTRAINT ex_subscription_overlap EXCLUDE USING gist (
      swimmer_id WITH =, daterange(orion_slot_date(start_date), orion_slot_date(end_date), '[]') WITH &&) WHERE (status = 'active');
    CREATE INDEX IF NOT EXISTS idx_subscriptions_account ON billing_subscriptions (account_id);
  END IF;
  IF to_regclass('billing_waivers') IS NOT NULL THEN
    ALTER TABLE billing_waivers DROP CONSTRAINT IF EXISTS chk_waiver_values;
    ALTER TABLE billing_waivers ADD CONSTRAINT chk_waiver_values CHECK (amount_kes > 0 AND status IN ('proposed','approved','rejected'));
  END IF;
  IF to_regclass('core_role_grants') IS NOT NULL THEN
    -- Unlimited access can never be granted through the matrix, and the superadmin and parent rows are fixed.
    ALTER TABLE core_role_grants DROP CONSTRAINT IF EXISTS chk_role_grant_values;
    ALTER TABLE core_role_grants ADD CONSTRAINT chk_role_grant_values CHECK (
      role IN ('coach','branch_finance_admin','general_manager','owner') AND capability NOT LIKE 'superadmin:%');
  END IF;
  ALTER TABLE ops_slots DROP CONSTRAINT IF EXISTS chk_slot_kind;
  ALTER TABLE ops_slots ADD CONSTRAINT chk_slot_kind CHECK (kind IN ('regular','special','private'));
  ALTER TABLE ops_slot_bookings DROP CONSTRAINT IF EXISTS chk_booking_confirmation;
  ALTER TABLE ops_slot_bookings ADD CONSTRAINT chk_booking_confirmation CHECK (confirmation IN ('awaiting','confirmed'));
END $$;

-- 11. Pool fee logs, shop orders.
DO $$ BEGIN
  IF to_regclass('pool_fee_logs') IS NOT NULL THEN
    ALTER TABLE pool_fee_logs DROP CONSTRAINT IF EXISTS chk_pool_fee_log;
    ALTER TABLE pool_fee_logs ADD CONSTRAINT chk_pool_fee_log CHECK (kind IN ('upfront','daily') AND days BETWEEN 1 AND 366 AND (kind = 'upfront' OR days = 1) AND (amount_kes IS NULL OR amount_kes >= 0));
    CREATE UNIQUE INDEX IF NOT EXISTS uq_pool_daily ON pool_fee_logs (swimmer_id, branch_id, start_date) WHERE kind = 'daily' AND voided_at IS NULL;
    -- A family may log the same receipt once per swimmer, never twice for one swimmer.
    CREATE UNIQUE INDEX IF NOT EXISTS uq_pool_reference ON pool_fee_logs (swimmer_id, upper(reference)) WHERE kind = 'upfront' AND reference <> '' AND voided_at IS NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'commerce_orders' AND column_name = 'kind') THEN
    ALTER TABLE commerce_orders DROP CONSTRAINT IF EXISTS chk_order_values;
    ALTER TABLE commerce_orders ADD CONSTRAINT chk_order_values CHECK (
      kind IN ('shop','joining') AND payment_status IN ('unpaid','paid') AND fulfilment_status IN ('pending','ready_for_collection','completed','cancelled'));
  END IF;
END $$;

-- 12. Absences and rollovers: once per swimmer and session.
DO $$ BEGIN
  IF to_regclass('ops_absences') IS NOT NULL THEN
    CREATE UNIQUE INDEX IF NOT EXISTS uq_absence ON ops_absences (swimmer_id, slot_id, session_date) WHERE status = 'active';
    ALTER TABLE ops_absences DROP CONSTRAINT IF EXISTS chk_absence;
    ALTER TABLE ops_absences ADD CONSTRAINT chk_absence CHECK (status IN ('active','withdrawn') AND month_sessions > 0);
  END IF;
  IF to_regclass('ops_rollover_bookings') IS NOT NULL THEN
    CREATE UNIQUE INDEX IF NOT EXISTS uq_rollover ON ops_rollover_bookings (swimmer_id, slot_id, session_date) WHERE status = 'active';
    ALTER TABLE ops_rollover_bookings DROP CONSTRAINT IF EXISTS chk_rollover;
    ALTER TABLE ops_rollover_bookings ADD CONSTRAINT chk_rollover CHECK (status IN ('active','cancelled'));
  END IF;
END $$;
COMMIT;
