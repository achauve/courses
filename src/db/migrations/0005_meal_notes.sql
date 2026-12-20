-- Ticket #53: a line of free text in a meal, next to its dishes
-- ("Restaurant", "Restes"). A table of its own rather than a label on
-- meal_dishes with an optional dish: see docs/data-model.md.
create table meal_notes (
  id uuid primary key,
  date date not null,
  slot text not null check (slot in ('lunch', 'dinner')),
  label text not null check (char_length(btrim(label)) between 1 and 120)
);
select add_sync_columns('meal_notes');
