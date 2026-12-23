-- Ticket #179: the note of a meal ("6 personnes, invités"). Not a line of the
-- meal, unlike the free texts of meal_notes: see docs/data-model.md.
--
-- Only adding a table: the server of the previous version, after a rollback,
-- leaves it out, and refuses one by one the mutations that name it.
--
-- No unique index on the meal, nor any check of the identifier, drawn from
-- the date and the slot at the creation only: a note may change meal later.
create table meal_remarks (
  id uuid primary key,
  date date not null,
  slot text not null check (slot in ('lunch', 'dinner')),
  label text not null check (char_length(btrim(label)) between 1 and 120)
);
select add_sync_columns('meal_remarks');
