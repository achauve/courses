-- Ticket #124: a dish without ingredient may have a usual store, where it
-- goes in the shopping list unless moved there by hand; before the default
-- store of the household. Nullable, without default: the rows of the
-- previous version have none, and the application of the previous version,
-- which knows nothing of the column, never writes it. Only adding: after a
-- rollback, its server leaves the column out of what it inserts. A store is
-- only ever deleted logically: the reference holds.
alter table dishes
  add column default_store_id uuid references stores (id)
    deferrable initially deferred;
