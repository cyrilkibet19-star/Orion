-- Second sign-in per client account, inactive accounts, confirmed emails, swimmers selected for galas, Polaris and Sirius. Only adds. Safe to run twice.
BEGIN;
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified boolean NOT NULL DEFAULT true;
ALTER TABLE crm_accounts ADD COLUMN IF NOT EXISTS last_seen_at timestamp NOT NULL DEFAULT now();
ALTER TABLE crm_accounts ADD COLUMN IF NOT EXISTS inactive_at timestamp;
ALTER TABLE crm_accounts ADD COLUMN IF NOT EXISTS status_before_inactive text NOT NULL DEFAULT '';
ALTER TABLE crm_accounts ADD COLUMN IF NOT EXISTS activation_requested_at timestamp;
CREATE TABLE IF NOT EXISTS crm_account_guardians (
  id serial PRIMARY KEY, account_id integer NOT NULL UNIQUE REFERENCES crm_accounts(id), user_id integer NOT NULL UNIQUE REFERENCES users(id),
  added_by_email text NOT NULL, created_at timestamp NOT NULL DEFAULT now());
ALTER TABLE events_galas ADD COLUMN IF NOT EXISTS eligible_swimmer_ids jsonb;
UPDATE training_groups SET name = 'Development I — Polaris' WHERE name = 'Development I — Rigel';
UPDATE training_groups SET name = 'Development II — Sirius' WHERE name = 'Development II — Rongai';
COMMIT;
