-- 1) Events become fully admin-managed (description + soft remove).
-- 2) Every squad runs at every active venue: adds any missing squad + its fee tiers per venue.
-- Idempotent; safe to run more than once.
BEGIN;
ALTER TABLE events_galas ADD COLUMN IF NOT EXISTS description text NOT NULL DEFAULT '';
ALTER TABLE events_galas ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true;

DO $$
DECLARE
  sq text; b record; tpl record; newid int;
BEGIN
  FOREACH sq IN ARRAY ARRAY['Rubber Ducks Foundation Squad','Development Squad','Constellation Performance Squad'] LOOP
    SELECT * INTO tpl FROM academy_programmes WHERE name = sq ORDER BY id LIMIT 1;
    IF NOT FOUND THEN CONTINUE; END IF;
    FOR b IN SELECT id FROM core_branches WHERE active LOOP
      IF NOT EXISTS (SELECT 1 FROM academy_programmes WHERE branch_id = b.id AND name = sq) THEN
        INSERT INTO academy_programmes (branch_id, name, level, age_range, description, monthly_fee_kes, sessions_per_week)
        VALUES (b.id, tpl.name, tpl.level, tpl.age_range, tpl.description, tpl.monthly_fee_kes, tpl.sessions_per_week)
        RETURNING id INTO newid;
        INSERT INTO academy_packages (programme_id, name, billing_cycle, price_kes, sessions_included, active)
        SELECT newid, name, billing_cycle, price_kes, sessions_included, active
        FROM academy_packages WHERE programme_id = tpl.id AND active;
      END IF;
    END LOOP;
  END LOOP;
END $$;
COMMIT;
