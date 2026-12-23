-- Ticket #164: the articles the household buys again and again, in the order
-- of the tour of the house, each with its store (null: « Sans magasin »).
-- They are not in the shopping list: they are added to it on demand.
--
-- Only adding a table: the server of the previous version, after a rollback,
-- leaves it out, and refuses one by one the mutations that name it.
--
-- No unique index on the label: two devices may, offline, rename one article
-- and create another to the same label. Both rows stay, for the household to
-- sort.
create table regular_items (
  id uuid primary key,
  label text not null check (char_length(btrim(label)) between 1 and 120),
  store_id uuid references stores (id) deferrable initially deferred,
  position double precision not null,
  position_chosen_at timestamptz not null
);
select add_sync_columns('regular_items');
