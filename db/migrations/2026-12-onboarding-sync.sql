-- Onboarding simplification, admin-to-client sync, Paybill account number, targeted notices.
-- Additive and idempotent; safe to run more than once. No data is removed.
BEGIN;
ALTER TABLE crm_accounts ADD COLUMN IF NOT EXISTS guardian_relationship text NOT NULL DEFAULT '';
ALTER TABLE crm_accounts ADD COLUMN IF NOT EXISTS emergency_contact_relationship text NOT NULL DEFAULT '';
ALTER TABLE crm_accounts ADD COLUMN IF NOT EXISTS preferred_training_days jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE crm_swimmer_medical_info ADD COLUMN IF NOT EXISTS updated_by_email text NOT NULL DEFAULT '';
ALTER TABLE billing_payment_channels ADD COLUMN IF NOT EXISTS account_number text NOT NULL DEFAULT '';
ALTER TABLE comms_broadcasts ADD COLUMN IF NOT EXISTS target_id integer;
COMMIT;
