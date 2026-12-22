-- Ticket #138: « pas urgent » in the shopping list, and the order of the
-- articles chosen by hand, remembered per store.
--
-- Only adding: the server of the previous version, after a rollback, reads
-- only the columns it knows and leaves out the tables it does not know, and
-- its devices too. They then show every article to buy, from A to Z.

-- The place of a label in a store (« Sans magasin »: no store), kept after
-- the list is done. Of a fixed identifier (`shoppingPlaceId`): two devices
-- that place the same label write the same row, where the last gesture wins.
-- Never deleted; a place of null is no place.
create table shopping_places (
  id uuid primary key,
  store_id uuid references stores (id) deferrable initially deferred,
  label_key text not null,
  position double precision,
  position_chosen_at timestamptz
);
select add_sync_columns('shopping_places');
-- « Sans magasin » counts as one store (`nulls not distinct` needs
-- Postgres 15).
create unique index shopping_places_natural_key
  on shopping_places (
    coalesce(store_id, '00000000-0000-0000-0000-000000000000'), label_key
  )
  where conflict_of is null;

-- The order of a store as a whole (`shoppingOrderId`): the places chosen
-- before `reset_at` no longer count (« Revenir à l'ordre alphabétique »).
create table shopping_orders (
  id uuid primary key,
  store_id uuid references stores (id) deferrable initially deferred,
  reset_at timestamptz,
  reset_chosen_at timestamptz
);
select add_sync_columns('shopping_orders');
create unique index shopping_orders_natural_key
  on shopping_orders (coalesce(store_id, '00000000-0000-0000-0000-000000000000'))
  where conflict_of is null;

-- « Pas urgent », on the state of each occurrence of an article, for this
-- list only. Without a default: null says nothing of a mark, which is what
-- the creations of the previous version leave out.
alter table shopping_items
  add column not_urgent boolean,
  add column not_urgent_at timestamptz;
alter table shopping_dishes
  add column not_urgent boolean,
  add column not_urgent_at timestamptz;
