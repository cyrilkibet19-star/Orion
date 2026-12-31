-- Automatic notifications: each reminder is sent once, notices can open a page, read marks, and phones that get alerts. Only adds. Safe to run twice.
BEGIN;
ALTER TABLE comms_broadcasts ADD COLUMN IF NOT EXISTS link text NOT NULL DEFAULT '';
ALTER TABLE comms_broadcasts ADD COLUMN IF NOT EXISTS pushed_at timestamp;
CREATE INDEX IF NOT EXISTS idx_broadcast_target ON comms_broadcasts (target_scope, target_id);
ALTER TABLE crm_accounts ADD COLUMN IF NOT EXISTS notices_seen_at timestamp NOT NULL DEFAULT now();
CREATE TABLE IF NOT EXISTS comms_reminders_sent (key text PRIMARY KEY, created_at timestamp NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS comms_push_devices (
  id serial PRIMARY KEY, user_id integer NOT NULL REFERENCES users(id), endpoint text NOT NULL UNIQUE,
  p256dh text NOT NULL, auth text NOT NULL, created_at timestamp NOT NULL DEFAULT now());
COMMIT;
