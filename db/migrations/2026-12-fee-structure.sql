-- Flat KES 3,500 per weekly session, same for every squad/branch (1-5 sessions a week).
-- Idempotent. Fresh databases get this from seed.ts. Existing invoices are NOT changed.
BEGIN;
-- Re-price existing packages by the sessions they include (sessions_included / 4 = weekly sessions).
UPDATE academy_packages
   SET price_kes = (sessions_included / 4) * 3500,
       name = (sessions_included / 4) || CASE WHEN sessions_included / 4 = 1 THEN ' session' ELSE ' sessions' END || ' / week'
 WHERE sessions_included % 4 = 0 AND sessions_included / 4 BETWEEN 1 AND 5;
-- Add any missing tier for every programme.
INSERT INTO academy_packages (programme_id, name, billing_cycle, price_kes, sessions_included)
SELECT p.id, n || CASE WHEN n = 1 THEN ' session' ELSE ' sessions' END || ' / week', 'Monthly', n * 3500, n * 4
  FROM academy_programmes p CROSS JOIN generate_series(1, 5) AS n
 WHERE NOT EXISTS (SELECT 1 FROM academy_packages k WHERE k.programme_id = p.id AND k.price_kes = n * 3500);
-- Programme default fee = its default weekly sessions x 3,500.
UPDATE academy_programmes SET monthly_fee_kes = sessions_per_week * 3500 WHERE sessions_per_week BETWEEN 1 AND 5;
COMMIT;
