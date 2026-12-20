-- Data model of the application (ticket #9, ADR 0001 § 6.1).
--
-- Rules shared by every synchronised table:
--   * the primary key is a UUID generated on the device, never by the server;
--   * rows are never physically deleted: `deleted_at` marks a logical deletion;
--   * `created_at`, `updated_at` and `server_version` are set by the server;
--   * a conflict never overwrites anything: the incoming version is kept in a
--     copy flagged by the four `conflict_*` columns.

-- Global change counter. Each write gives the row a new `server_version`;
-- devices pull "everything above the last version I have seen".
create sequence sync_version_seq as bigint;

create function set_sync_columns() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  new.server_version := nextval('sync_version_seq');
  return new;
end;
$$;

-- Adds the sync columns, their constraints, index and trigger to a table.
-- Used by every synchronised table so that they cannot drift apart.
create function add_sync_columns(target regclass) returns void
language plpgsql as $$
declare
  table_name text := (select relname from pg_class where oid = target);
begin
  execute format($sql$
    alter table %1$s
      add column created_at timestamptz not null default now(),
      add column updated_at timestamptz not null default now(),
      add column server_version bigint not null,
      add column deleted_at timestamptz,
      add column conflict_of uuid references %1$s (id),
      add column conflict_kind text,
      add column conflict_by uuid,
      add column conflict_at timestamptz,
      add constraint %2$I check (
        -- not in conflict
        (conflict_kind is null and conflict_of is null
          and conflict_by is null and conflict_at is null)
        -- conflict copy: the set-aside version of an edit, next to its original
        or (conflict_kind = 'edit' and conflict_of is not null
          and conflict_by is not null and conflict_at is not null)
        -- row kept despite a concurrent deletion
        or (conflict_kind = 'delete' and conflict_of is null
          and conflict_by is not null and conflict_at is not null)
      )
  $sql$, target, table_name || '_conflict_marker');

  execute format(
    'create index %I on %s (server_version)',
    table_name || '_server_version_idx', target
  );
  execute format(
    'create trigger %I before insert or update on %s
       for each row execute function set_sync_columns()',
    table_name || '_sync_columns', target
  );
end;
$$;

-- Dish categories, editable by the household.
create table categories (
  id uuid primary key,
  label text not null check (char_length(btrim(label)) between 1 and 120)
);
select add_sync_columns('categories');

create table dishes (
  id uuid primary key,
  name text not null check (char_length(btrim(name)) between 1 and 120)
);
select add_sync_columns('dishes');

-- Stores the shopping list is split into; `position` is the display order.
create table stores (
  id uuid primary key,
  label text not null check (char_length(btrim(label)) between 1 and 120),
  position double precision not null
);
select add_sync_columns('stores');

-- Foreign keys are deferred: a sync batch may insert rows in any order, as
-- long as the transaction ends consistent.

-- Many-to-many link between dishes and categories.
create table dish_categories (
  id uuid primary key,
  dish_id uuid not null references dishes (id) deferrable initially deferred,
  category_id uuid not null references categories (id) deferrable initially deferred
);
select add_sync_columns('dish_categories');
-- The identifier is derived from the pair on the device; this guards the rule.
create unique index dish_categories_natural_key
  on dish_categories (dish_id, category_id) where conflict_of is null;

-- Ingredients of a dish: ordered free text, with an optional default store.
create table dish_ingredients (
  id uuid primary key,
  dish_id uuid not null references dishes (id) deferrable initially deferred,
  label text not null check (char_length(btrim(label)) between 1 and 120),
  position double precision not null,
  default_store_id uuid references stores (id) deferrable initially deferred
);
select add_sync_columns('dish_ingredients');
create index dish_ingredients_dish_id_idx on dish_ingredients (dish_id);

-- One dish in one meal. A meal is the (date, slot) pair and has no row of its
-- own: it exists as soon as one dish is planned in it.
create table meal_dishes (
  id uuid primary key,
  date date not null,
  slot text not null check (slot in ('lunch', 'dinner')),
  dish_id uuid not null references dishes (id) deferrable initially deferred
);
select add_sync_columns('meal_dishes');
create unique index meal_dishes_natural_key
  on meal_dishes (date, slot, dish_id) where conflict_of is null;

-- Stored part of the shopping list. The list is computed from the planned
-- meals; a row exists only for a manual item, or for the state (checked,
-- moved to another store) of one ingredient of one planned dish.
create table shopping_items (
  id uuid primary key,
  kind text not null check (kind in ('planned', 'manual')),
  label text check (label is null or char_length(btrim(label)) between 1 and 120),
  meal_dish_id uuid references meal_dishes (id) deferrable initially deferred,
  dish_ingredient_id uuid references dish_ingredients (id) deferrable initially deferred,
  store_id uuid references stores (id) deferrable initially deferred,
  store_overridden boolean not null default false,
  checked boolean not null default false,
  checked_at timestamptz,
  constraint shopping_items_origin check (
    (kind = 'manual' and label is not null
      and meal_dish_id is null and dish_ingredient_id is null
      and not store_overridden)
    or (kind = 'planned' and label is null
      and meal_dish_id is not null and dish_ingredient_id is not null
      and (store_overridden or store_id is null))
  )
);
select add_sync_columns('shopping_items');
create unique index shopping_items_natural_key
  on shopping_items (meal_dish_id, dish_ingredient_id)
  where kind = 'planned' and conflict_of is null;
