-- Gala fees are separate from Orion fees: an amount per swimmer, a number to pay to, and the family's payment message. Only adds. Safe to run twice.
BEGIN;
ALTER TABLE events_galas ADD COLUMN IF NOT EXISTS pay_phone text NOT NULL DEFAULT '';
ALTER TABLE events_registrations ADD COLUMN IF NOT EXISTS fee_kes integer;
ALTER TABLE events_registrations ADD COLUMN IF NOT EXISTS payment_message text NOT NULL DEFAULT '';
COMMIT;
