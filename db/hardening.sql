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
  CHECK (amount_kes >= 0 AND paid_kes >= 0 AND paid_kes <= amount_kes);
ALTER TABLE billing_payment_submissions DROP CONSTRAINT IF EXISTS chk_submission_amount;
ALTER TABLE billing_payment_submissions ADD CONSTRAINT chk_submission_amount CHECK (amount_kes > 0);

-- 4. One live claim per M-Pesa reference (a rejected claim may be resubmitted).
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
COMMIT;
