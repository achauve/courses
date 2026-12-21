-- Ticket #91: a planned dish without any ingredient shows in the shopping
-- list under its own name. The list stays computed; this table holds only
-- the state the household gives such a line (checked, moved to a store),
-- like `shopping_items` does for an ingredient of a planned dish.
--
-- A table of its own rather than a planned item without an ingredient: the
-- previous version of the application refuses such an item in a pull, and
-- would stop syncing, but leaves out a table it does not know. Only adding:
-- nothing the previous version reads changes.
create table shopping_dishes (
  id uuid primary key,
  meal_dish_id uuid not null references meal_dishes (id) deferrable initially deferred,
  -- The store it was moved to; null: no store, as a dish has none.
  store_id uuid references stores (id) deferrable initially deferred,
  checked boolean not null default false,
  checked_at timestamptz
);
select add_sync_columns('shopping_dishes');
create unique index shopping_dishes_natural_key
  on shopping_dishes (meal_dish_id) where conflict_of is null;
