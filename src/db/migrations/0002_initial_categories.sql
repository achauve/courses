-- Categories the household starts with. The identifiers are the deterministic
-- ones of INITIAL_CATEGORIES (src/lib/model/initial-data.ts); a unit test
-- checks that both lists stay identical.
insert into categories (id, label) values
  ('d55b12ae-9fa2-5eaf-a8ce-46d00bd05c8d', 'Rapide'),
  ('05646bcd-1220-5951-84eb-739e380ad586', 'Normal'),
  ('6b62d9e7-2179-5ae0-8bec-f51736bfac18', 'Long'),
  ('13dc479f-b873-56c0-8ef4-d0e9bc2d5613', 'Froid');
