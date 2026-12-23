-- Ticket #159: an article of the list that comes from the menu (an
-- ingredient of a planned dish, or a dish without ingredient) taken out of
-- the list, for the meals planned at that moment, without touching the menu.
-- The mark is on the state of each occurrence; the last gesture wins against
-- the check and « pas urgent ».
--
-- Only adding, without a default: null says nothing of a mark, which is what
-- the creations of the previous version leave out. The server of the previous
-- version, after a rollback, refuses a mutation that names the two columns
-- and reads the rows without them: its devices show the article again.
alter table shopping_items
  add column removed boolean,
  add column removed_at timestamptz;
alter table shopping_dishes
  add column removed boolean,
  add column removed_at timestamptz;
