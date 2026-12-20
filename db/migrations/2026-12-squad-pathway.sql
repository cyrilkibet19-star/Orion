-- Aligns existing databases with the three-squad pathway (Foundation / Development / Performance).
-- Idempotent; safe to run more than once. Fresh databases get these names from seed.ts.
BEGIN;
UPDATE academy_programmes SET name='Rubber Ducks Foundation Squad', level='Foundation',
  description='Water confidence, safety and fundamental swimming skills. The starting point of the Orion journey.'
  WHERE name IN ('Tadpoles Foundation','Rubber Ducks Foundation Squad');
UPDATE academy_programmes SET name='Development Squad', level='Development I & II',
  description='Technical mastery, stroke development and preparation for competitive swimming, across Development I and Development II.'
  WHERE name IN ('Orion Development Squad','Dolphins Stroke Clinic','Development Squad');
UPDATE academy_programmes SET name='Constellation Performance Squad', level='Performance',
  description='High-performance training, competitive excellence and long-term athlete development.'
  WHERE name IN ('Constellation Performance','Constellation Performance Squad');
UPDATE academy_packages SET name='Rubber Ducks 3x Weekly' WHERE name='Tadpoles 3x Weekly';
UPDATE academy_packages SET name='Development 3x Weekly' WHERE name='Orion Squad 3x Weekly';
UPDATE academy_packages SET name='Development Rongai 3x Weekly' WHERE name='Ongata Rongai 3x Weekly';
UPDATE training_groups SET name='Rubber Ducks (3x Weekly)' WHERE name='Tadpoles Alpha (3x Weekly)';
UPDATE training_groups SET name='Development I — Rigel' WHERE name='Orion Rigel Squad';
UPDATE training_groups SET name='Development II — Rongai' WHERE name='Rongai Dolphins Blue';
COMMIT;
