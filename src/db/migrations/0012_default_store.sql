-- Ticket #101: a default store for the household, where the planned dishes
-- without ingredient go in the shopping list. The list stays computed: the
-- choice is one value, not a write in every line.
--
-- A table of one row, of a fixed identifier (`householdSettingsId`): two
-- devices that choose at the same time write the same row, where the last
-- gesture wins. The previous version of the application leaves out a table
-- it does not know. Only adding: nothing it reads changes.
create table household_settings (
  id uuid primary key,
  default_store_id uuid references stores (id) deferrable initially deferred,
  default_store_chosen_at timestamptz
);
select add_sync_columns('household_settings');
create unique index household_settings_single_row
  on household_settings ((true)) where conflict_of is null;

-- A line of a dish without ingredient put in a store by hand, « Sans
-- magasin » included: `store_id` null then no longer means only « as
-- usual ». The lines of before were moved when they have a store, and
-- `store_id` alone says so: they keep false. The default stays, for the
-- server of the previous version after a rollback and for its devices,
-- whose creations leave the column out.
alter table shopping_dishes
  add column store_overridden boolean not null default false;
