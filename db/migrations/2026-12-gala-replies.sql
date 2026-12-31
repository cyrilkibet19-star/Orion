-- Gala days, notes, important information, closing date, fees posted after entries, and "not coming" answers. Only adds. Safe to run twice.
BEGIN;
ALTER TABLE events_galas ADD COLUMN IF NOT EXISTS fee_later boolean NOT NULL DEFAULT false;
ALTER TABLE events_galas ADD COLUMN IF NOT EXISTS important_info text NOT NULL DEFAULT '';
ALTER TABLE events_galas ADD COLUMN IF NOT EXISTS entries_close text;
ALTER TABLE events_registrations ADD COLUMN IF NOT EXISTS note text NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS events_declines (
  id serial PRIMARY KEY, event_id integer NOT NULL REFERENCES events_galas(id), swimmer_id integer NOT NULL REFERENCES crm_swimmers(id),
  note text NOT NULL DEFAULT '', created_at timestamp NOT NULL DEFAULT now());
CREATE UNIQUE INDEX IF NOT EXISTS uq_event_decline ON events_declines (event_id, swimmer_id);
COMMIT;
