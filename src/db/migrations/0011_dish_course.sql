-- Ticket #93: a dish is a starter, a main or a dessert (src/lib/model/courses.ts).
-- Every dish of before is a main. The default stays: the server of the
-- previous version, which knows nothing of the column, still inserts dishes
-- after a rollback; the code of today always writes it.
alter table dishes
  add column course text not null default 'main'
  check (course in ('starter', 'main', 'dessert'));
