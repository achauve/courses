-- Ticket #275: a dish deleted because it was merged into another one names
-- that dish, and its meals show it. Nullable, without default: the rows of
-- the previous version have none, and its application, which knows nothing of
-- the column, never writes it. Only adding: after a rollback, its server
-- leaves the column out of what it inserts. A dish is only ever deleted
-- logically: the reference holds.
alter table dishes
  add column merged_into uuid references dishes (id)
    deferrable initially deferred;
